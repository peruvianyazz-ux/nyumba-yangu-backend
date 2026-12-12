import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleFraudWorkerMessage } from '../src/fraud/worker.ts';
import {
  buildAuditEvidencePack,
  buildDefaultSeedFraudRules,
  detectAfterHoursActivity,
  detectCashVarianceTrends,
  detectDiscountAbuse,
  detectDuplicateSupplierInvoicesAndSuppliers,
  detectRoundNumberPatterns,
  detectSuddenMarginDropsBySku,
  detectSuspiciousOrBackdatedJournals,
  detectUnusualStockAdjustments,
  detectVoidAndRefundSpikes,
  resolveFraudThresholdPolicy,
  runAllFraudDetectors,
} from '../src/shared/fraud/detectors.ts';
import type {
  FraudAlertRecord,
  FraudDatasetInput,
  FraudDetectorRuleRecord,
  FraudEvidencePack,
  FraudScanResult,
} from '../src/shared/fraud/types.ts';
import workerApp from '../worker/index.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite
              .prepare(st.sql)
              .all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as {
              changes?: number;
            };
            results.push({ success: true, meta: { changes: Number(info?.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  const migDir = path.join(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
    sqlite.exec(sql);
  }
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Stores`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'retail_duka',
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, vendorProfile, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'test-suite', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, 'dual', 1)`
    )
    .run(opts.uid, statePayload, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO organisations (id, owner_uid, name, status, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO legal_entities (
        id, organisation_id, business_id, legal_name, kra_pin, registration_no,
        tax_regime, verification_status, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, 'vat_registered', 'NEEDS_VERIFICATION', 1, ?, ?)`
    )
    .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO businesses (
        id, owner_uid, organisation_id, legal_entity_id, business_type,
        display_name, default_branch_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'main', 'active', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `le_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO branches (
        business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
      ) VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `le_${opts.uid}`, nowIso, nowIso);
}

function buildEmptyDataset(): FraudDatasetInput {
  return {
    business_id: 'biz_fraud_unit',
    branch_id: 'main',
    as_of_date: '2026-04-30',
    lookback_days: 30,
    timezone_offset_minutes: 180,
    sales: [],
    pos_audit_events: [],
    shifts: [],
    stock_adjustments: [],
    supplier_invoices: [],
    suppliers: [],
    journals: [],
    expenses: [],
    sku_daily_metrics: [],
  };
}

test('Pure Fraud & Anomaly Detectors cover all 9 domains and support adjustable thresholds', () => {
  const seedRules = buildDefaultSeedFraudRules('biz_fraud_unit', 'owner_1');
  assert.ok(seedRules.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));
  const policy = resolveFraudThresholdPolicy(seedRules, {
    business_id: 'biz_fraud_unit',
    branch_id: 'main',
    as_of_date: '2026-04-30',
  });

  // 1. Void & refund spikes per cashier
  const voidRefundDs = buildEmptyDataset();
  for (let i = 0; i < 12; i += 1) {
    voidRefundDs.sales.push({
      id: `s_good1_${i}`,
      branch_id: 'main',
      receipt_no: `RCP-G1-${i}`,
      sale_date: '2026-04-15',
      created_at: '2026-04-15T10:15:00Z',
      rcpt_ty_cd: 'S',
      payment_method: 'cash',
      discount_amount_minor: 0,
      total_minor: 120_500,
      profit_minor: 30_000,
      cashier_id: 'cashier_peer1',
      cashier_name: 'Alice',
    });
    voidRefundDs.sales.push({
      id: `s_good2_${i}`,
      branch_id: 'main',
      receipt_no: `RCP-G2-${i}`,
      sale_date: '2026-04-15',
      created_at: '2026-04-15T11:15:00Z',
      rcpt_ty_cd: 'S',
      payment_method: 'mpesa',
      discount_amount_minor: 0,
      total_minor: 85_500,
      profit_minor: 20_000,
      cashier_id: 'cashier_peer2',
      cashier_name: 'Bob',
    });
    voidRefundDs.sales.push({
      id: `s_good3_${i}`,
      branch_id: 'main',
      receipt_no: `RCP-G3-${i}`,
      sale_date: '2026-04-15',
      created_at: '2026-04-15T12:15:00Z',
      rcpt_ty_cd: 'S',
      payment_method: 'cash',
      discount_amount_minor: 0,
      total_minor: 95_000,
      profit_minor: 25_000,
      cashier_id: 'cashier_peer3',
      cashier_name: 'Carol',
    });
  }
  for (let i = 0; i < 6; i += 1) {
    voidRefundDs.sales.push({
      id: `s_suspect_${i}`,
      branch_id: 'main',
      receipt_no: `RCP-BAD-${i}`,
      sale_date: '2026-04-16',
      created_at: '2026-04-16T10:00:00Z',
      rcpt_ty_cd: i < 4 ? 'R' : 'S',
      payment_method: 'cash',
      discount_amount_minor: 0,
      total_minor: 150_000,
      profit_minor: 0,
      cashier_id: 'cashier_suspect',
      cashier_name: 'Dennis',
    });
    voidRefundDs.pos_audit_events.push({
      id: `pa_void_${i}`,
      branch_id: 'main',
      shift_id: 'sh_1',
      event_type: 'SALE_VOIDED',
      original_amount_minor: 150_000,
      adjusted_amount_minor: 0,
      delta_amount_minor: -150_000,
      receipt_no: `RCP-BAD-${i}`,
      reason: 'Customer left',
      staff_id: 'cashier_suspect',
      staff_name: 'Dennis',
      created_at: '2026-04-16T10:05:00Z',
    });
  }
  const spikeAlerts = detectVoidAndRefundSpikes(voidRefundDs, policy);
  assert.ok(spikeAlerts.length >= 1);
  assert.equal(spikeAlerts[0].detector_key, 'VOID_REFUND_SPIKE');
  assert.equal(spikeAlerts[0].subject_id, 'cashier_suspect');
  assert.ok(spikeAlerts[0].evidence.length >= 4);

  // 2. Discount abuse + adjustable threshold
  const discDs = buildEmptyDataset();
  discDs.sales.push({
    id: 's_disc_1',
    branch_id: 'main',
    receipt_no: 'RCP-DISC-1',
    sale_date: '2026-04-18',
    created_at: '2026-04-18T11:00:00Z',
    rcpt_ty_cd: 'S',
    payment_method: 'cash',
    discount_amount_minor: 350_000, // 35% of 1,000,000 gross
    total_minor: 650_000,
    profit_minor: 50_000,
    cashier_id: 'cashier_disc',
    cashier_name: 'Eve',
  });
  const discAlertsDefault = detectDiscountAbuse(discDs, policy);
  assert.equal(discAlertsDefault.length, 1);
  assert.equal(discAlertsDefault[0].detector_key, 'DISCOUNT_ABUSE');

  const relaxedDiscRules = seedRules.map((r) =>
    r.rule_key === 'DISCOUNT_ABUSE_BPS' ? { ...r, value_int: 4500 } : r
  );
  const relaxedDiscPolicy = resolveFraudThresholdPolicy(relaxedDiscRules, {
    business_id: 'biz_fraud_unit',
    branch_id: 'main',
    as_of_date: '2026-04-30',
  });
  assert.equal(detectDiscountAbuse(discDs, relaxedDiscPolicy).length, 0);

  // 3. Cash variance trends (consecutive short shifts)
  const shiftDs = buildEmptyDataset();
  shiftDs.shifts.push(
    {
      id: 'sh_1',
      branch_id: 'main',
      register_name: 'Counter 1',
      z_report_seq: 'Z-001',
      status: 'CLOSED',
      opened_by_id: 'c_short',
      opened_by_name: 'Frank',
      closed_by_id: 'c_short',
      closed_by_name: 'Frank',
      opened_at: '2026-04-10T06:00:00Z',
      closed_at: '2026-04-10T17:00:00Z',
      expected_cash_minor: 2_000_000,
      declared_cash_minor: 1_920_000,
      cash_variance_minor: -80_000,
    },
    {
      id: 'sh_2',
      branch_id: 'main',
      register_name: 'Counter 1',
      z_report_seq: 'Z-002',
      status: 'CLOSED',
      opened_by_id: 'c_short',
      opened_by_name: 'Frank',
      closed_by_id: 'c_short',
      closed_by_name: 'Frank',
      opened_at: '2026-04-11T06:00:00Z',
      closed_at: '2026-04-11T17:00:00Z',
      expected_cash_minor: 2_500_000,
      declared_cash_minor: 2_400_000,
      cash_variance_minor: -100_000,
    },
    {
      id: 'sh_3',
      branch_id: 'main',
      register_name: 'Counter 1',
      z_report_seq: 'Z-003',
      status: 'CLOSED',
      opened_by_id: 'c_short',
      opened_by_name: 'Frank',
      closed_by_id: 'c_short',
      closed_by_name: 'Frank',
      opened_at: '2026-04-12T06:00:00Z',
      closed_at: '2026-04-12T17:00:00Z',
      expected_cash_minor: 3_000_000,
      declared_cash_minor: 2_850_000,
      cash_variance_minor: -150_000,
    }
  );
  const cashAlerts = detectCashVarianceTrends(shiftDs, policy);
  assert.ok(cashAlerts.some((a) => a.detector_key === 'CASH_VARIANCE_TREND'));
  assert.ok(cashAlerts[0].exposure_minor >= 330_000);

  // 4. Unusual stock adjustments
  const stockDs = buildEmptyDataset();
  stockDs.stock_adjustments.push(
    { id: 'sa1', branch_id: 'main', sku_id: 'sku_norm1', sku_name: 'Sugar', source: 'inventory_movement', movement_type: 'ADJUSTMENT', movement_date: '2026-04-10', qty_delta: -1, unit_cost_minor: 15_000, total_value_minor: 15_000, created_at: '2026-04-10T10:00:00Z' },
    { id: 'sa2', branch_id: 'main', sku_id: 'sku_norm2', sku_name: 'Rice', source: 'inventory_movement', movement_type: 'ADJUSTMENT', movement_date: '2026-04-11', qty_delta: -2, unit_cost_minor: 20_000, total_value_minor: 40_000, created_at: '2026-04-11T10:00:00Z' },
    { id: 'sa3', branch_id: 'main', sku_id: 'sku_norm3', sku_name: 'Salt', source: 'inventory_movement', movement_type: 'ADJUSTMENT', movement_date: '2026-04-12', qty_delta: 1, unit_cost_minor: 5_000, total_value_minor: 5_000, created_at: '2026-04-12T10:00:00Z' },
    { id: 'sa4', branch_id: 'main', sku_id: 'sku_norm4', sku_name: 'Oil', source: 'inventory_movement', movement_type: 'ADJUSTMENT', movement_date: '2026-04-13', qty_delta: -2, unit_cost_minor: 25_000, total_value_minor: 50_000, created_at: '2026-04-13T10:00:00Z' },
    { id: 'sa5', branch_id: 'main', sku_id: 'sku_big', sku_name: 'Laptop Pro', source: 'stocktake_line', movement_type: 'STOCKTAKE_VARIANCE', movement_date: '2026-04-14', qty_delta: -5, unit_cost_minor: 500_000, total_value_minor: 2_500_000, created_at: '2026-04-14T10:00:00Z' }
  );
  const stockAlerts = detectUnusualStockAdjustments(stockDs, policy);
  assert.equal(stockAlerts.length, 1);
  assert.equal(stockAlerts[0].subject_id, 'sku_big');

  // 5. Duplicate supplier invoices & duplicate suppliers
  const dupDs = buildEmptyDataset();
  dupDs.supplier_invoices.push(
    {
      id: 'ap_1',
      branch_id: 'main',
      source: 'ap_bill',
      supplier_id: 'sup_a',
      supplier_name: 'Mombasa Millers Ltd',
      invoice_no: 'INV-2026/009',
      invoice_date: '2026-04-12',
      total_minor: 450_000,
      status: 'OPEN',
      created_at: '2026-04-12T08:00:00Z',
    },
    {
      id: 'ap_2',
      branch_id: 'main',
      source: 'supplier_invoice',
      supplier_id: 'sup_a',
      supplier_name: 'Mombasa Millers Ltd',
      invoice_no: 'INV2026009',
      invoice_date: '2026-04-14',
      total_minor: 450_000,
      status: 'PENDING_APPROVAL',
      created_at: '2026-04-14T08:00:00Z',
    }
  );
  dupDs.suppliers.push(
    {
      id: 'sup_1',
      branch_id: 'main',
      name: 'Rift Valley Wholesalers Ltd',
      phone: '+254712345678',
      kra_pin: 'P051111111A',
      status: 'ACTIVE',
      created_at: '2026-03-01T08:00:00Z',
    },
    {
      id: 'sup_2',
      branch_id: 'main',
      name: 'Rift Valley Wholesaler Ltd',
      phone: '0712345678',
      kra_pin: 'P051111111A',
      status: 'ACTIVE',
      created_at: '2026-04-01T08:00:00Z',
    }
  );
  const dupAlerts = detectDuplicateSupplierInvoicesAndSuppliers(dupDs, policy);
  assert.ok(dupAlerts.some((a) => a.detector_key === 'DUPLICATE_SUPPLIER_INVOICE'));
  assert.ok(dupAlerts.some((a) => a.detector_key === 'DUPLICATE_SUPPLIER'));

  // 6. Suspicious or backdated journals
  const jrnDs = buildEmptyDataset();
  jrnDs.journals.push({
    id: 'jrn_backdated',
    branch_id: 'main',
    entry_date: '2026-03-20',
    period_ym: '2026-03',
    source_type: 'MANUAL',
    memo: 'Month-end manual reclassification',
    total_debit_minor: 1_500_000,
    total_credit_minor: 1_500_000,
    is_suspense: 1,
    created_by: 'acct_1',
    created_at: '2026-04-20T09:00:00Z',
  });
  const jrnAlerts = detectSuspiciousOrBackdatedJournals(jrnDs, policy);
  assert.equal(jrnAlerts.length, 1);
  assert.equal(jrnAlerts[0].detector_key, 'SUSPICIOUS_BACKDATED_JOURNAL');

  // 7. After-hours activity (EAT 02:30 EAT = 23:30 UTC previous day)
  const ahDs = buildEmptyDataset();
  ahDs.sales.push({
    id: 's_night_1',
    branch_id: 'main',
    receipt_no: 'RCP-NGT-1',
    sale_date: '2026-04-20',
    created_at: '2026-04-19T23:30:00Z', // 02:30 EAT (outside 06:00-22:00)
    rcpt_ty_cd: 'R',
    payment_method: 'cash',
    discount_amount_minor: 0,
    total_minor: 800_000,
    profit_minor: 0,
    cashier_id: 'night_actor',
    cashier_name: 'Night Cashier',
  });
  const ahAlerts = detectAfterHoursActivity(ahDs, policy);
  assert.equal(ahAlerts.length, 1);
  assert.equal(ahAlerts[0].detector_key, 'AFTER_HOURS_ACTIVITY');

  // 8. Round-number patterns (e.g. 6/6 expenses at exact KES 1,000 multiples)
  const rndDs = buildEmptyDataset();
  for (let i = 0; i < 6; i += 1) {
    rndDs.expenses.push({
      id: `exp_rnd_${i}`,
      branch_id: 'main',
      expense_date: `2026-04-1${i}`,
      title: `Petty transport ${i}`,
      payee_name: 'Rider',
      total_minor: (i + 1) * 200_000, // KES 2,000 .. 12,000 exact round thousands
      approval_status: 'APPROVED',
      submitted_by_uid: 'staff_round',
      created_at: `2026-04-1${i}T12:00:00Z`,
    });
  }
  const rndAlerts = detectRoundNumberPatterns(rndDs, policy);
  assert.equal(rndAlerts.length, 1);
  assert.equal(rndAlerts[0].detector_key, 'ROUND_NUMBER_PATTERN');

  // 9. Sudden margin drop by SKU
  const mgnDs = buildEmptyDataset();
  for (let i = 1; i <= 6; i += 1) {
    mgnDs.sku_daily_metrics.push({
      branch_id: 'main',
      business_date: `2026-04-0${i}`,
      sku_id: 'sku_cement',
      sku_name: 'Cement 50kg',
      category: 'Hardware',
      qty_sold: 20,
      revenue_minor: 1_000_000,
      cogs_minor: 650_000,
      gross_profit_minor: 350_000, // 35% margin
    });
  }
  for (let i = 25; i <= 27; i += 1) {
    mgnDs.sku_daily_metrics.push({
      branch_id: 'main',
      business_date: `2026-04-${i}`,
      sku_id: 'sku_cement',
      sku_name: 'Cement 50kg',
      category: 'Hardware',
      qty_sold: 20,
      revenue_minor: 1_000_000,
      cogs_minor: 920_000,
      gross_profit_minor: 80_000, // 8% margin -> 2700 bps sudden drop!
    });
  }
  const mgnAlerts = detectSuddenMarginDropsBySku(mgnDs, policy);
  assert.equal(mgnAlerts.length, 1);
  assert.equal(mgnAlerts[0].detector_key, 'SUDDEN_SKU_MARGIN_DROP');

  // Combined ranked output & Web Worker handler parity
  const combinedDs: FraudDatasetInput = {
    ...buildEmptyDataset(),
    sales: [...voidRefundDs.sales, ...discDs.sales, ...ahDs.sales],
    pos_audit_events: voidRefundDs.pos_audit_events,
    shifts: shiftDs.shifts,
    stock_adjustments: stockDs.stock_adjustments,
    supplier_invoices: dupDs.supplier_invoices,
    suppliers: dupDs.suppliers,
    journals: jrnDs.journals,
    expenses: rndDs.expenses,
    sku_daily_metrics: mgnDs.sku_daily_metrics,
  };

  const scan = runAllFraudDetectors(combinedDs, seedRules);
  assert.ok(scan.alerts.length >= 9);
  for (let i = 1; i < scan.alerts.length; i += 1) {
    assert.ok(scan.alerts[i - 1].risk_score >= scan.alerts[i].risk_score);
  }

  const wkRes = handleFraudWorkerMessage({
    id: 'msg_fraud_1',
    type: 'RUN_FRAUD_SCAN',
    dataset: combinedDs,
    rules: seedRules,
  });
  assert.equal(wkRes.ok, true);
  if (wkRes.ok) {
    assert.equal(wkRes.result.alerts.length, scan.alerts.length);
  }
});

test('Fraud Worker endpoints enforce tenancy, idempotency, ranked inbox, status workflow, and evidence packs', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_fd_a', username: 'fraud_a', token: 'tok_fd_a' });
  seedVendorTenant(sqlite, { uid: 'biz_fd_b', username: 'fraud_b', token: 'tok_fd_b' });

  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  // Seed a suspicious 40% discount sale + 3 consecutive short shifts + duplicate AP suppliers
  sqlite
    .prepare(
      `INSERT INTO vendor_sales (
        business_id, id, branch_id, receipt_no, sale_date, created_at,
        rcpt_ty_cd, payment_method, discount_amount_minor, total_minor, profit_minor,
        cashier_id, cashier_name, updated_at
      ) VALUES ('biz_fd_a', 'sale_ab1', 'main', 'RCP-AB-1', ?, ?, 'S', 'cash', 400000, 600000, 50000, 'c_1', 'Grace', ?)`
    )
    .run(today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO ap_suppliers (
        id, business_id, branch_id, name, phone, kra_pin, status, created_at, updated_at
      ) VALUES
        ('sup_a1', 'biz_fd_a', 'main', 'Nairobi Supply Ltd', '+254700111222', 'P059999999X', 'ACTIVE', ?, ?),
        ('sup_a2', 'biz_fd_a', 'main', 'Nairobi Supplies Limited', '0700111222', 'P059999999X', 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO register_shifts (
        id, tenant_id, branch_id, register_name, z_report_seq, status,
        opened_by_id, opened_by_name, closed_by_id, closed_by_name,
        opened_at, closed_at, opening_float_kes, expected_cash_kes, declared_cash_kes, cash_variance_kes
      ) VALUES
        ('sh_a1', 'biz_fd_a', 'main', 'Counter 1', 'Z-101', 'CLOSED', 'c_1', 'Grace', 'c_1', 'Grace', ?, ?, 1000, 20000, 19200, -800),
        ('sh_a2', 'biz_fd_a', 'main', 'Counter 1', 'Z-102', 'CLOSED', 'c_1', 'Grace', 'c_1', 'Grace', ?, ?, 1000, 20000, 19100, -900),
        ('sh_a3', 'biz_fd_a', 'main', 'Counter 1', 'Z-103', 'CLOSED', 'c_1', 'Grace', 'c_1', 'Grace', ?, ?, 1000, 20000, 18800, -1200)`
    )
    .run(nowIso, nowIso, nowIso, nowIso, nowIso, nowIso);

  // 1. GET rules seeds 19 NEEDS_VERIFICATION rules
  const rulesRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/fraud/rules', {
      headers: { Authorization: 'Bearer tok_fd_a' },
    }),
    env
  );
  assert.equal(rulesRes.status, 200);
  const rulesJson = (await rulesRes.json()) as { rules: FraudDetectorRuleRecord[] };
  assert.equal(rulesJson.rules.length, 19);
  assert.ok(rulesJson.rules.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2. POST rule requires Idempotency-Key and persists update + audit trail
  const missingIdem = await workerApp.fetch(
    new Request('http://localhost/api/v2/fraud/rules', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_fd_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ rule_key: 'DISCOUNT_ABUSE_BPS', value_int: 1500 }),
    }),
    env
  );
  assert.equal(missingIdem.status, 400);

  const updateRuleRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/fraud/rules', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_fd_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'fdr_rule_1',
      },
      body: JSON.stringify({
        rule_key: 'DISCOUNT_ABUSE_BPS',
        value_int: 1500,
        effective_from: '2025-01-01',
        verification_status: 'VERIFIED',
      }),
    }),
    env
  );
  assert.equal(updateRuleRes.status, 200);

  // 3. Cross-tenant isolation -> 403
  const crossRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/fraud/inputs?business_id=biz_fd_a', {
      headers: { Authorization: 'Bearer tok_fd_b' },
    }),
    env
  );
  assert.equal(crossRes.status, 403);

  // 4. Bounded inputs -> Web Worker scan -> POST /runs
  const inputsRes = await workerApp.fetch(
    new Request(`http://localhost/api/v2/fraud/inputs?as_of_date=${today}&lookback_days=30`, {
      headers: { Authorization: 'Bearer tok_fd_a' },
    }),
    env
  );
  assert.equal(inputsRes.status, 200);
  const inputsJson = (await inputsRes.json()) as {
    dataset: FraudDatasetInput;
    rules: FraudDetectorRuleRecord[];
  };
  assert.equal(inputsJson.dataset.sales.length, 1);
  assert.equal(inputsJson.dataset.shifts.length, 3);
  assert.equal(inputsJson.dataset.suppliers.length, 2);

  const scanRes = handleFraudWorkerMessage({
    id: 'scan_int_1',
    type: 'RUN_FRAUD_SCAN',
    dataset: inputsJson.dataset,
    rules: inputsJson.rules,
  });
  assert.equal(scanRes.ok, true);
  if (!scanRes.ok) return;
  const result: FraudScanResult = scanRes.result;
  assert.ok(result.alerts.length >= 3);

  const persistRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/fraud/runs', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_fd_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'fd_scan_1',
      },
      body: JSON.stringify({
        branch_id: result.branch_id,
        as_of_date: result.as_of_date,
        lookback_days: result.lookback_days,
        alerts: result.alerts,
        summary: result.summary,
      }),
    }),
    env
  );
  assert.equal(persistRes.status, 201);
  const persistJson = (await persistRes.json()) as {
    alerts_upserted: number;
    alerts: FraudAlertRecord[];
  };
  assert.ok(persistJson.alerts_upserted >= 3);

  // Idempotency replay returns 200 without duplicating rows
  const replayRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/fraud/runs', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_fd_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'fd_scan_1',
      },
      body: JSON.stringify({
        branch_id: result.branch_id,
        as_of_date: result.as_of_date,
        lookback_days: result.lookback_days,
        alerts: result.alerts,
        summary: result.summary,
      }),
    }),
    env
  );
  assert.equal(replayRes.status, 200);

  // 5. Ranked alert inbox + alert detail + tenant B cannot read tenant A's alert
  const inboxRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/fraud/alerts', {
      headers: { Authorization: 'Bearer tok_fd_a' },
    }),
    env
  );
  assert.equal(inboxRes.status, 200);
  const inboxJson = (await inboxRes.json()) as {
    alerts: FraudAlertRecord[];
    counts_by_status: Record<string, number>;
    open_exposure_minor: number;
  };
  assert.ok(inboxJson.alerts.length >= 3);
  for (let i = 1; i < inboxJson.alerts.length; i += 1) {
    assert.ok(inboxJson.alerts[i - 1].risk_score >= inboxJson.alerts[i].risk_score);
  }
  assert.equal(inboxJson.counts_by_status.open, inboxJson.alerts.length);

  const topAlert = inboxJson.alerts[0];
  const crossAlertRes = await workerApp.fetch(
    new Request(`http://localhost/api/v2/fraud/alerts/${topAlert.id}`, {
      headers: { Authorization: 'Bearer tok_fd_b' },
    }),
    env
  );
  assert.equal(crossAlertRes.status, 404);

  const detailRes = await workerApp.fetch(
    new Request(`http://localhost/api/v2/fraud/alerts/${topAlert.id}`, {
      headers: { Authorization: 'Bearer tok_fd_a' },
    }),
    env
  );
  assert.equal(detailRes.status, 200);
  const detailJson = (await detailRes.json()) as {
    alert: FraudAlertRecord;
    evidence: Array<{ id: string }>;
  };
  assert.ok(detailJson.evidence.length >= 1);

  // 6. Status workflow: open -> reviewed -> confirmed & dismissed, preserved on re-scan
  const reviewRes = await workerApp.fetch(
    new Request(`http://localhost/api/v2/fraud/alerts/${topAlert.id}/status`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_fd_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'fd_status_1',
      },
      body: JSON.stringify({
        status: 'confirmed',
        resolution_note: 'Confirmed with supervisor on Z-report',
      }),
    }),
    env
  );
  assert.equal(reviewRes.status, 200);
  const reviewJson = (await reviewRes.json()) as { alert: FraudAlertRecord };
  assert.equal(reviewJson.alert.status, 'confirmed');
  assert.equal(reviewJson.alert.resolution_note, 'Confirmed with supervisor on Z-report');

  // Re-scan should NOT overwrite 'confirmed' back to 'open'
  const rescanRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/fraud/runs', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_fd_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'fd_scan_2',
      },
      body: JSON.stringify({
        branch_id: result.branch_id,
        as_of_date: result.as_of_date,
        lookback_days: result.lookback_days,
        alerts: result.alerts,
        summary: result.summary,
      }),
    }),
    env
  );
  assert.equal(rescanRes.status, 201);

  const checkPreserved = await workerApp.fetch(
    new Request(`http://localhost/api/v2/fraud/alerts/${topAlert.id}`, {
      headers: { Authorization: 'Bearer tok_fd_a' },
    }),
    env
  );
  const preservedJson = (await checkPreserved.json()) as { alert: FraudAlertRecord };
  assert.equal(preservedJson.alert.status, 'confirmed');

  // 7. Audit Evidence Pack export endpoint & pure builder
  const packRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/fraud/evidence-pack', {
      headers: { Authorization: 'Bearer tok_fd_a' },
    }),
    env
  );
  assert.equal(packRes.status, 200);
  const packJson = (await packRes.json()) as { pack: FraudEvidencePack };
  assert.equal(packJson.pack.pack_version, '1.0');
  assert.equal(packJson.pack.alert_count, inboxJson.alerts.length);
  assert.ok(packJson.pack.alerts.every((entry) => entry.evidence.length > 0));

  const rebuiltPack = buildAuditEvidencePack({
    businessId: 'biz_fd_a',
    branchId: '__consolidated__',
    exportedBy: 'biz_fd_a',
    policy: packJson.pack.policy_snapshot,
    alerts: packJson.pack.alerts,
  });
  assert.equal(rebuiltPack.alert_count, packJson.pack.alert_count);
});
