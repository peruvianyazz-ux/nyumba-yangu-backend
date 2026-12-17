import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function boundOrEmpty(vals: unknown[]): unknown[] {
  return Array.isArray(vals) ? vals : [];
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
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(boundOrEmpty(st.bound) as never[])) as {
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

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; shopName: string; branches?: string[] }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const branches = opts.branches || ['main'];
  const vendorProfile = JSON.stringify({
    shop_name: opts.shopName,
    county: 'Nairobi',
    town: 'Nairobi',
    exact_location: 'CBD',
    business_type: 'Supermarket & Grocery',
    tax_regime: 'vat_registered',
    branch_ids: branches,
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
      `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, opts.shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, opts.shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Supermarket & Grocery', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, opts.shopName, nowIso, nowIso);

  for (const br of branches) {
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        opts.uid,
        br,
        `ent_${opts.uid}`,
        br.toUpperCase(),
        `${opts.shopName} ${br}`,
        br === 'main' ? 1 : 0,
        nowIso,
        nowIso
      );
  }
}

function seedBranchStaff(
  sqlite: DatabaseSync,
  opts: {
    businessId: string;
    staffId: string;
    role: 'cashier' | 'manager' | 'accountant' | 'auditor';
    branchId: string;
  }
) {
  seedTestStaff(sqlite, {
    businessId: opts.businessId,
    staffId: opts.staffId,
    role: opts.role,
  });
  sqlite
    .prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = ? WHERE business_id = ? AND staff_id = ?")
    .run(opts.branchId, opts.businessId, opts.staffId);
}

async function reqJson(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    token?: string | null;
    staffId?: string;
    staffRole?: string;
    staffHeaders?: Record<string, string>;
    method?: string;
    path: string;
    body?: unknown;
    idem?: string;
  }
) {
  const method = opts.method || 'GET';
  const baseHeaders: Record<string, string> = {
    ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    ...(opts.staffId ? { 'x-staff-id': opts.staffId } : {}),
    ...(opts.staffRole ? { 'x-staff-role': opts.staffRole } : {}),
    ...(opts.staffHeaders || {}),
    ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(method !== 'GET' ? { 'Idempotency-Key': opts.idem || `idem_${Math.random().toString(36).slice(2)}` } : {}),
  };
  const signedHeaders =
    opts.staffId && !baseHeaders['x-staff-token'] ? await signStaffHeaders(env, baseHeaders) : baseHeaders;
  const res = await workerApp.fetch(
    new Request(`https://example.workers.dev${opts.path}`, {
      method,
      headers: signedHeaders,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    }),
    env
  );
  const text = await res.text();
  let data: Record<string, any> = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = {};
  }
  return { status: res.status, text, data };
}

function assertNotDeniedLeak(text: string, forbiddenMarker: string) {
  assert.equal(text.includes(forbiddenMarker), false, `Response leaked forbidden marker '${forbiddenMarker}'`);
}

function setupCrmFixtures() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  seedVendorTenant(sqlite, {
    uid: 'biz_a',
    username: 'alpha_crm',
    token: 'tok_a',
    shopName: 'Alpha CRM',
    branches: ['main', 'br_west', 'br_cbd'],
  });
  seedVendorTenant(sqlite, {
    uid: 'biz_b',
    username: 'beta_crm',
    token: 'tok_b',
    shopName: 'Beta SECRET-B CRM',
    branches: ['main'],
  });

  seedBranchStaff(sqlite, {
    businessId: 'biz_a',
    staffId: 'stf_west',
    role: 'manager',
    branchId: 'br_west',
  });
  seedBranchStaff(sqlite, {
    businessId: 'biz_a',
    staffId: 'stf_cbd',
    role: 'manager',
    branchId: 'br_cbd',
  });
  seedBranchStaff(sqlite, {
    businessId: 'biz_a',
    staffId: 'stf_west_cashier',
    role: 'cashier',
    branchId: 'br_west',
  });
  seedBranchStaff(sqlite, {
    businessId: 'biz_a',
    staffId: 'stf_west_auditor',
    role: 'auditor',
    branchId: 'br_west',
  });

  // Customers (business-wide AR customer directory per tenant)
  sqlite
    .prepare(
      `INSERT INTO ar_customers (
        id, business_id, branch_id, name, phone, email, credit_limit_minor,
        credit_limit_enforced, payment_terms_days, receivable_account_code, status, rev, created_at, updated_at
      ) VALUES
        ('cust_a_1', 'biz_a', 'br_west', 'Alpha Customer One', '+254700000101', 'c1@alpha.test', 5000000, 1, 30, '1100', 'ACTIVE', 1, ?, ?),
        ('cust_a_2', 'biz_a', 'br_cbd', 'Alpha Customer Two', '+254700000102', 'c2@alpha.test', 5000000, 1, 30, '1100', 'ACTIVE', 1, ?, ?),
        ('cust_b_1', 'biz_b', 'main', 'SECRET-B Customer', '+254700000201', 'cb@beta.test', 5000000, 1, 30, '1100', 'ACTIVE', 1, ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso, nowIso, nowIso);

  // Open AR invoices in br_west, br_cbd, and biz_b
  sqlite
    .prepare(
      `INSERT INTO ar_invoices (
        id, business_id, branch_id, invoice_no, customer_id, invoice_date, due_date,
        status, currency, subtotal_minor, tax_minor, total_minor, paid_minor, balance_minor,
        receivable_account_code, idempotency_key, created_by, created_at, updated_at
      ) VALUES
        ('inv_a_west', 'biz_a', 'br_west', 'INV-AW-1', 'cust_a_1', ?, ?, 'OPEN', 'KES', 1000000, 160000, 1160000, 0, 1160000, '1100', 'ik_inv_aw', 'biz_a', ?, ?),
        ('inv_a_cbd', 'biz_a', 'br_cbd', 'INV-AC-1', 'cust_a_1', ?, ?, 'OPEN', 'KES', 1000000, 160000, 1160000, 0, 1160000, '1100', 'ik_inv_ac', 'biz_a', ?, ?),
        ('inv_b_1', 'biz_b', 'main', 'SECRET-B-INV-1', 'cust_b_1', ?, ?, 'OPEN', 'KES', 1000000, 160000, 1160000, 0, 1160000, '1100', 'ik_inv_b1', 'biz_b', ?, ?)`
    )
    .run(today, today, nowIso, nowIso, today, today, nowIso, nowIso, today, today, nowIso, nowIso);

  // POS sales in vendor_sales across br_west, br_cbd, and biz_b
  sqlite
    .prepare(
      `INSERT INTO vendor_sales (
        business_id, id, legal_entity_id, branch_id, receipt_no, sale_uuid, channel, sale_date,
        created_at, rcpt_ty_cd, payment_method, total_minor, profit_minor, paid, rev, updated_at
      ) VALUES
        ('biz_a', 'sale_a_west', 'ent_biz_a', 'br_west', 'RCPT-AW-1', 'uuid_aw_1', 'pos', ?, ?, 'S', 'cash', 50000, 15000, 1, 1, ?),
        ('biz_a', 'sale_a_cbd', 'ent_biz_a', 'br_cbd', 'RCPT-AC-1', 'uuid_ac_1', 'pos', ?, ?, 'S', 'cash', 60000, 18000, 1, 1, ?),
        ('biz_b', 'sale_b_1', 'ent_biz_b', 'main', 'SECRET-B-RCPT', 'uuid_b_1', 'pos', ?, ?, 'S', 'cash', 70000, 20000, 1, 1, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso, today, nowIso, nowIso);

  // CRM policy rules (CBD branch rule + Beta rule for PK overwrite checks)
  sqlite
    .prepare(
      `INSERT INTO crm_policy_rules (
        id, business_id, branch_id, rule_key, value_int, unit, effective_from, effective_to,
        verification_status, active, note, created_by, created_at, updated_at
      ) VALUES
        ('crmpol_a_cbd', 'biz_a', 'br_cbd', 'QUOTE_DEFAULT_VALID_DAYS', 21, 'days', '2026-01-01', NULL, 'VERIFIED', 1, 'SECRET-CBD-RULE', 'biz_a', ?, ?),
        ('crmpol_b_1', 'biz_b', '*', 'QUOTE_DEFAULT_VALID_DAYS', 30, 'days', '2026-01-01', NULL, 'VERIFIED', 1, 'SECRET-B-RULE', 'biz_b', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  // Loyalty rules & accounts & transactions
  sqlite
    .prepare(
      `INSERT INTO loyalty_rules (
        id, business_id, rule_name, earn_points_per_unit, earn_unit_minor, redeem_minor_per_point,
        min_redeem_points, max_redeem_bps, points_expiry_days, effective_from, effective_to,
        verification_status, active, note, updated_at
      ) VALUES
        ('loyrule_b_1', 'biz_b', 'SECRET-B Loyalty Rule', 2, 5000, 100, 5, 5000, 365, '2026-01-01', NULL, 'VERIFIED', 1, 'SECRET-B', ?)`
    )
    .run(nowIso);

  sqlite
    .prepare(
      `INSERT INTO loyalty_accounts (
        business_id, customer_id, points_balance, lifetime_earned, lifetime_redeemed, tier_code, updated_at
      ) VALUES
        ('biz_a', 'cust_a_1', 500, 500, 0, 'STANDARD', ?),
        ('biz_b', 'cust_b_1', 900, 900, 0, 'GOLD', ?)`
    )
    .run(nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO loyalty_transactions (
        id, business_id, branch_id, customer_id, txn_type, points_delta, monetary_value_minor,
        reference_type, reference_id, journal_id, expires_at, note, idempotency_key, created_by, created_at
      ) VALUES
        ('loytxn_a_cbd', 'biz_a', 'br_cbd', 'cust_a_1', 'EARN', 50, 5000, 'MANUAL', NULL, NULL, NULL, 'SECRET-CBD-LOY', 'ik_loy_cbd', 'biz_a', ?),
        ('loytxn_b_1', 'biz_b', 'main', 'cust_b_1', 'EARN', 90, 9000, 'MANUAL', NULL, NULL, NULL, 'SECRET-B-LOY', 'ik_loy_b', 'biz_b', ?)`
    )
    .run(nowIso, nowIso);

  // Leads across br_west, br_cbd, biz_b
  sqlite
    .prepare(
      `INSERT INTO crm_leads (
        id, business_id, branch_id, customer_id, name, phone, email, company, source, stage,
        expected_value_minor, probability_bps, notes, idempotency_key, created_by, created_at, updated_at
      ) VALUES
        ('lead_a_west', 'biz_a', 'br_west', NULL, 'West Lead', '+254711000001', 'west@alpha.test', 'West Co', 'REFERRAL', 'NEW', 100000, 2000, 'West note', 'ik_lw', 'biz_a', ?, ?),
        ('lead_a_cbd', 'biz_a', 'br_cbd', NULL, 'SECRET-CBD Lead', '+254711000002', 'cbd@alpha.test', 'CBD Co', 'REFERRAL', 'NEW', 200000, 2000, 'CBD note', 'ik_lc', 'biz_a', ?, ?),
        ('lead_b_1', 'biz_b', 'main', NULL, 'SECRET-B Lead', '+254711000003', 'b@beta.test', 'Beta Co', 'REFERRAL', 'NEW', 300000, 2000, 'Beta note', 'ik_lb', 'biz_b', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso, nowIso, nowIso);

  // Opportunities across br_west, br_cbd, biz_b
  sqlite
    .prepare(
      `INSERT INTO crm_opportunities (
        id, business_id, branch_id, lead_id, customer_id, title, stage,
        expected_value_minor, probability_bps, expected_close_date, notes, idempotency_key, created_by, created_at, updated_at
      ) VALUES
        ('opp_a_west', 'biz_a', 'br_west', NULL, 'cust_a_1', 'West Opp', 'DISCOVERY', 250000, 3000, ?, 'West opp', 'ik_ow', 'biz_a', ?, ?),
        ('opp_a_cbd', 'biz_a', 'br_cbd', NULL, 'cust_a_1', 'SECRET-CBD Opp', 'DISCOVERY', 350000, 3000, ?, 'CBD opp', 'ik_oc', 'biz_a', ?, ?),
        ('opp_b_1', 'biz_b', 'main', NULL, 'cust_b_1', 'SECRET-B Opp', 'DISCOVERY', 450000, 3000, ?, 'Beta opp', 'ik_ob', 'biz_b', ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso, today, nowIso, nowIso);

  // Quotations + lines across br_west, br_cbd, biz_b
  sqlite
    .prepare(
      `INSERT INTO sales_quotations (
        id, business_id, branch_id, quote_no, customer_id, opportunity_id, quote_date, valid_until,
        status, currency, subtotal_minor, tax_minor, total_minor, notes, idempotency_key, created_by, created_at, updated_at
      ) VALUES
        ('quote_a_west', 'biz_a', 'br_west', 'QT-AW-1', 'cust_a_1', 'opp_a_west', ?, ?, 'SENT', 'KES', 100000, 16000, 116000, 'West quote', 'ik_qw', 'biz_a', ?, ?),
        ('quote_a_cbd', 'biz_a', 'br_cbd', 'SECRET-CBD-QT', 'cust_a_1', 'opp_a_cbd', ?, ?, 'SENT', 'KES', 100000, 16000, 116000, 'CBD quote', 'ik_qc', 'biz_a', ?, ?),
        ('quote_b_1', 'biz_b', 'main', 'SECRET-B-QT', 'cust_b_1', 'opp_b_1', ?, ?, 'SENT', 'KES', 100000, 16000, 116000, 'Beta quote', 'ik_qb', 'biz_b', ?, ?)`
    )
    .run(today, today, nowIso, nowIso, today, today, nowIso, nowIso, today, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO sales_quotation_lines (
        id, business_id, quotation_id, branch_id, line_no, description, qty, unit_price_minor,
        tax_ty_cd, tax_inclusive, rate_bps, taxable_minor, tax_minor, total_minor
      ) VALUES
        ('qln_aw_1', 'biz_a', 'quote_a_west', 'br_west', 1, 'West Service', 1, 116000, 'B', 1, 1600, 100000, 16000, 116000),
        ('qln_ac_1', 'biz_a', 'quote_a_cbd', 'br_cbd', 1, 'CBD Service', 1, 116000, 'B', 1, 1600, 100000, 16000, 116000),
        ('qln_b_1', 'biz_b', 'quote_b_1', 'main', 1, 'Beta Service', 1, 116000, 'B', 1, 1600, 100000, 16000, 116000)`
    )
    .run();

  // Sales Orders + lines across br_west, br_cbd, biz_b
  sqlite
    .prepare(
      `INSERT INTO sales_orders (
        id, business_id, branch_id, order_no, customer_id, quotation_id, order_date, expected_date,
        status, currency, subtotal_minor, tax_minor, total_minor, invoiced_minor, deposit_applied_minor,
        notes, idempotency_key, created_by, created_at, updated_at
      ) VALUES
        ('ord_a_west', 'biz_a', 'br_west', 'SO-AW-1', 'cust_a_1', NULL, ?, ?, 'CONFIRMED', 'KES', 100000, 16000, 116000, 0, 0, 'West order', 'ik_sow', 'biz_a', ?, ?),
        ('ord_a_cbd', 'biz_a', 'br_cbd', 'SECRET-CBD-SO', 'cust_a_1', NULL, ?, ?, 'CONFIRMED', 'KES', 100000, 16000, 116000, 0, 0, 'CBD order', 'ik_soc', 'biz_a', ?, ?),
        ('ord_b_1', 'biz_b', 'main', 'SECRET-B-SO', 'cust_b_1', NULL, ?, ?, 'CONFIRMED', 'KES', 100000, 16000, 116000, 0, 0, 'Beta order', 'ik_sob', 'biz_b', ?, ?)`
    )
    .run(today, today, nowIso, nowIso, today, today, nowIso, nowIso, today, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO sales_order_lines (
        id, business_id, order_id, branch_id, line_no, description, qty, unit_price_minor,
        tax_ty_cd, tax_inclusive, rate_bps, taxable_minor, tax_minor, total_minor
      ) VALUES
        ('soln_aw_1', 'biz_a', 'ord_a_west', 'br_west', 1, 'West Order Item', 1, 116000, 'B', 1, 1600, 100000, 16000, 116000),
        ('soln_ac_1', 'biz_a', 'ord_a_cbd', 'br_cbd', 1, 'CBD Order Item', 1, 116000, 'B', 1, 1600, 100000, 16000, 116000),
        ('soln_b_1', 'biz_b', 'ord_b_1', 'main', 1, 'Beta Order Item', 1, 116000, 'B', 1, 1600, 100000, 16000, 116000)`
    )
    .run();

  // Contracts & schedules across br_west, br_cbd, biz_b
  sqlite
    .prepare(
      `INSERT INTO customer_contracts (
        id, business_id, branch_id, customer_id, contract_no, title, contract_type,
        start_date, end_date, renewal_date, auto_renew, billing_frequency, total_value_minor,
        recurring_amount_minor, status, notes, idempotency_key, created_by, created_at, updated_at
      ) VALUES
        ('ctr_a_west', 'biz_a', 'br_west', 'cust_a_1', 'CTR-AW-1', 'West Contract', 'SERVICE', ?, ?, ?, 0, 'ANNUAL', 300000, 300000, 'ACTIVE', 'West ctr', 'ik_ctrw', 'biz_a', ?, ?),
        ('ctr_a_cbd', 'biz_a', 'br_cbd', 'cust_a_1', 'SECRET-CBD-CTR', 'SECRET-CBD Contract', 'SERVICE', ?, ?, ?, 0, 'ANNUAL', 400000, 400000, 'ACTIVE', 'CBD ctr', 'ik_ctrc', 'biz_a', ?, ?),
        ('ctr_b_1', 'biz_b', 'main', 'cust_b_1', 'SECRET-B-CTR', 'SECRET-B Contract', 'SERVICE', ?, ?, ?, 0, 'ANNUAL', 500000, 500000, 'ACTIVE', 'Beta ctr', 'ik_ctrb', 'biz_b', ?, ?)`
    )
    .run(today, today, today, nowIso, nowIso, today, today, today, nowIso, nowIso, today, today, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO contract_payment_schedules (
        id, business_id, contract_id, installment_no, due_date, amount_minor, status, invoice_id, paid_at, notes
      ) VALUES
        ('sched_a_west', 'biz_a', 'ctr_a_west', 1, ?, 300000, 'PENDING', NULL, NULL, 'West sched'),
        ('sched_a_cbd', 'biz_a', 'ctr_a_cbd', 1, ?, 400000, 'PENDING', NULL, NULL, 'SECRET-CBD-SCHED'),
        ('sched_b_1', 'biz_b', 'ctr_b_1', 1, ?, 500000, 'PENDING', NULL, NULL, 'SECRET-B-SCHED')`
    )
    .run(today, today, today);

  // Gift cards across br_west, br_cbd, biz_b
  sqlite
    .prepare(
      `INSERT INTO gift_cards (
        id, business_id, branch_id, card_code, customer_id, initial_balance_minor, current_balance_minor,
        currency, issued_date, expiry_date, status, idempotency_key, notes, created_by, created_at, updated_at
      ) VALUES
        ('gc_a_west', 'biz_a', 'br_west', 'GC-AW-1', 'cust_a_1', 200000, 200000, 'KES', ?, '2028-01-01', 'ACTIVE', 'ik_gcw', 'West gc', 'biz_a', ?, ?),
        ('gc_a_cbd', 'biz_a', 'br_cbd', 'SECRET-CBD-GC', 'cust_a_1', 200000, 200000, 'KES', ?, '2028-01-01', 'ACTIVE', 'ik_gcc', 'CBD gc', 'biz_a', ?, ?),
        ('gc_b_1', 'biz_b', 'main', 'SECRET-B-GC', 'cust_b_1', 200000, 200000, 'KES', ?, '2028-01-01', 'ACTIVE', 'ik_gcb', 'Beta gc', 'biz_b', ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso, today, nowIso, nowIso);

  // Layaway plans across br_west, br_cbd, biz_b
  sqlite
    .prepare(
      `INSERT INTO layaway_plans (
        id, business_id, branch_id, plan_no, customer_id, order_id, total_minor, deposit_paid_minor,
        balance_minor, due_date, status, notes, idempotency_key, created_by, created_at, updated_at
      ) VALUES
        ('lay_a_west', 'biz_a', 'br_west', 'LAY-AW-1', 'cust_a_1', NULL, 500000, 500000, 0, '2027-06-01', 'ACTIVE', 'West lay', 'ik_layw', 'biz_a', ?, ?),
        ('lay_a_cbd', 'biz_a', 'br_cbd', 'SECRET-CBD-LAY', 'cust_a_1', NULL, 500000, 250000, 250000, '2027-06-01', 'ACTIVE', 'CBD lay', 'ik_layc', 'biz_a', ?, ?),
        ('lay_b_1', 'biz_b', 'main', 'SECRET-B-LAY', 'cust_b_1', NULL, 500000, 250000, 250000, '2027-06-01', 'ACTIVE', 'Beta lay', 'ik_layb', 'biz_b', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso, nowIso, nowIso);

  // Customer deposits across br_west, br_cbd, biz_b
  sqlite
    .prepare(
      `INSERT INTO customer_deposits (
        id, business_id, branch_id, customer_id, layaway_id, order_id, receipt_no, deposit_date,
        payment_method, amount_minor, applied_minor, unapplied_minor, status, idempotency_key,
        notes, created_by, created_at, updated_at
      ) VALUES
        ('dep_a_west', 'biz_a', 'br_west', 'cust_a_1', NULL, NULL, 'DEP-AW-1', ?, 'mpesa', 150000, 0, 150000, 'HELD', 'ik_depw', 'West dep', 'biz_a', ?, ?),
        ('dep_a_cbd', 'biz_a', 'br_cbd', 'cust_a_1', NULL, NULL, 'SECRET-CBD-DEP', ?, 'mpesa', 150000, 0, 150000, 'HELD', 'ik_depc', 'CBD dep', 'biz_a', ?, ?),
        ('dep_b_1', 'biz_b', 'main', 'cust_b_1', NULL, NULL, 'SECRET-B-DEP', ?, 'mpesa', 150000, 0, 150000, 'HELD', 'ik_depb', 'Beta dep', 'biz_b', ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso, today, nowIso, nowIso);

  // SLA policies + support tickets across br_west, br_cbd, biz_b
  sqlite
    .prepare(
      `INSERT INTO support_sla_policies (
        id, business_id, priority, first_response_minutes, resolution_minutes, effective_from,
        effective_to, verification_status, active, note, updated_at
      ) VALUES
        ('sla_b_1', 'biz_b', 'HIGH', 30, 120, '2026-01-01', NULL, 'VERIFIED', 1, 'SECRET-B-SLA', ?)`
    )
    .run(nowIso);

  sqlite
    .prepare(
      `INSERT INTO support_tickets (
        id, business_id, branch_id, ticket_no, customer_id, subject, description, category,
        priority, status, first_response_due_at, resolution_due_at, idempotency_key,
        created_by, created_at, updated_at
      ) VALUES
        ('tkt_a_west', 'biz_a', 'br_west', 'TKT-AW-1', 'cust_a_1', 'West Ticket', 'West issue', 'GENERAL', 'MEDIUM', 'OPEN', '2027-01-01T10:00:00.000Z', '2027-01-02T10:00:00.000Z', 'ik_tktw', 'biz_a', ?, ?),
        ('tkt_a_cbd', 'biz_a', 'br_cbd', 'SECRET-CBD-TKT', 'cust_a_1', 'SECRET-CBD Ticket', 'CBD issue', 'GENERAL', 'MEDIUM', 'OPEN', '2027-01-01T10:00:00.000Z', '2027-01-02T10:00:00.000Z', 'ik_tktc', 'biz_a', ?, ?),
        ('tkt_b_1', 'biz_b', 'main', 'SECRET-B-TKT', 'cust_b_1', 'SECRET-B Ticket', 'Beta issue', 'GENERAL', 'MEDIUM', 'OPEN', '2027-01-01T10:00:00.000Z', '2027-01-02T10:00:00.000Z', 'ik_tktb', 'biz_b', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso, nowIso, nowIso);

  return { sqlite, env, today, nowIso };
}

test('TASK 04B-6 (CRM): Rules, Leads, Opportunities, Quotations, Orders & Contracts tenant/branch authz', async () => {
  const { sqlite, env, today } = setupCrmFixtures();

  // Unsigned staff headers rejected (401 STAFF_TOKEN_REQUIRED)
  const unsigned = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: { 'x-staff-id': 'stf_west', 'x-staff-role': 'manager' },
    path: '/api/v2/crm/leads',
  });
  assert.equal(unsigned.status, 401);
  assert.equal(unsigned.data.error?.code, 'STAFF_TOKEN_REQUIRED');

  // 1-2: GET/POST /api/v2/crm/rules
  const rulesWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/rules',
  });
  assert.equal(rulesWest.status, 200);
  assertNotDeniedLeak(rulesWest.text, 'SECRET-CBD-RULE');
  assertNotDeniedLeak(rulesWest.text, 'SECRET-B-RULE');

  const rulesWestCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/rules?branch_id=br_cbd',
  });
  assert.equal(rulesWestCrossBranch.status, 403);

  const rulesWestStar = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/rules?branch_id=*',
  });
  assert.equal(rulesWestStar.status, 403);

  const ruleCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/rules',
    body: {
      rule_key: 'QUOTE_DEFAULT_VALID_DAYS',
      value_int: 10,
      effective_from: '2026-02-01',
    },
  });
  assert.equal(ruleCreateWest.status, 201);
  assert.equal(ruleCreateWest.data.rule.branch_id, 'br_west');

  const rulePkCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/rules',
    body: {
      id: 'crmpol_b_1',
      rule_key: 'QUOTE_DEFAULT_VALID_DAYS',
      value_int: 99,
      effective_from: '2026-02-01',
    },
  });
  assert.equal(rulePkCrossTenant.status, 403);

  const rulePkCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/rules',
    body: {
      id: 'crmpol_a_cbd',
      rule_key: 'QUOTE_DEFAULT_VALID_DAYS',
      value_int: 99,
      effective_from: '2026-02-01',
    },
  });
  assert.equal(rulePkCrossBranch.status, 403);
  const cbdRuleCheck = sqlite
    .prepare('SELECT value_int FROM crm_policy_rules WHERE id = ?')
    .get('crmpol_a_cbd') as { value_int: number };
  assert.equal(cbdRuleCheck.value_int, 21);

  // 3-6: Leads (GET, POST, POST :id/stage, POST :id/convert-customer)
  const leadsWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/leads',
  });
  assert.equal(leadsWest.status, 200);
  assert.ok(leadsWest.data.leads.some((l: any) => l.id === 'lead_a_west'));
  assertNotDeniedLeak(leadsWest.text, 'SECRET-CBD Lead');
  assertNotDeniedLeak(leadsWest.text, 'SECRET-B Lead');

  const leadsOwnerConsolidated = await reqJson(env, {
    token: 'tok_a',
    path: '/api/v2/crm/leads?branch_id=__consolidated__',
  });
  assert.equal(leadsOwnerConsolidated.status, 200);
  assert.ok(leadsOwnerConsolidated.data.leads.some((l: any) => l.id === 'lead_a_cbd'));
  assertNotDeniedLeak(leadsOwnerConsolidated.text, 'SECRET-B Lead');

  const leadsWestConsolidatedDenied = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/leads?branch_id=__consolidated__',
  });
  assert.equal(leadsWestConsolidatedDenied.status, 403);

  const leadCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/leads',
    body: { name: 'West Prospect', customer_id: 'cust_a_1', expected_value_minor: 50000 },
  });
  assert.equal(leadCreateWest.status, 201);
  assert.equal(leadCreateWest.data.lead.branch_id, 'br_west');

  const leadCreateForeignCust = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/leads',
    body: { name: 'Intruder Lead', customer_id: 'cust_b_1' },
  });
  assert.equal(leadCreateForeignCust.status, 404);

  const leadCreateCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/leads',
    body: { name: 'Cross Branch Lead', branch_id: 'br_cbd' },
  });
  assert.equal(leadCreateCrossBranch.status, 403);

  const leadStageWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/leads/lead_a_west/stage',
    body: { stage: 'QUALIFIED' },
  });
  assert.equal(leadStageWest.status, 200);
  assert.equal(leadStageWest.data.lead.stage, 'QUALIFIED');

  const leadStageCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/leads/lead_a_cbd/stage',
    body: { stage: 'WON' },
  });
  assert.equal(leadStageCrossBranch.status, 403);

  const leadStageCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/leads/lead_b_1/stage',
    body: { stage: 'WON' },
  });
  assert.equal(leadStageCrossTenant.status, 404);

  // Auditor denied write before replay
  const leadStageAuditor = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west_auditor',
    staffRole: 'auditor',
    method: 'POST',
    path: '/api/v2/crm/leads/lead_a_west/stage',
    body: { stage: 'LOST' },
  });
  assert.equal(leadStageAuditor.status, 403);

  const leadConvertWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/leads/lead_a_west/convert-customer',
    body: { create_opportunity: true, opportunity_title: 'Converted West Opp' },
  });
  assert.equal(leadConvertWest.status, 201);
  assert.equal(leadConvertWest.data.opportunity.branch_id, 'br_west');

  const leadConvertCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/leads/lead_a_cbd/convert-customer',
    body: {},
  });
  assert.equal(leadConvertCrossBranch.status, 403);

  const leadConvertCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/leads/lead_b_1/convert-customer',
    body: {},
  });
  assert.equal(leadConvertCrossTenant.status, 404);

  // 7-9: Opportunities (GET, POST, POST :id/stage)
  const oppsWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/opportunities',
  });
  assert.equal(oppsWest.status, 200);
  assertNotDeniedLeak(oppsWest.text, 'SECRET-CBD Opp');
  assertNotDeniedLeak(oppsWest.text, 'SECRET-B Opp');

  const oppCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/opportunities',
    body: { customer_id: 'cust_a_1', title: 'West Expansion', expected_value_minor: 300000 },
  });
  assert.equal(oppCreateWest.status, 201);

  const oppForeignCust = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/opportunities',
    body: { customer_id: 'cust_b_1', title: 'Cross Tenant Opp' },
  });
  assert.equal(oppForeignCust.status, 404);

  const oppCrossBranchLead = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/opportunities',
    body: { customer_id: 'cust_a_1', lead_id: 'lead_a_cbd', title: 'Wrong Branch Lead Opp' },
  });
  assert.equal(oppCrossBranchLead.status, 403);

  const oppCrossBranchQuote = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/opportunities',
    body: { customer_id: 'cust_a_1', quotation_id: 'quote_a_cbd', title: 'Wrong Branch Quote Opp' },
  });
  assert.equal(oppCrossBranchQuote.status, 403);

  const oppStageWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/opportunities/opp_a_west/stage',
    body: { stage: 'PROPOSAL' },
  });
  assert.equal(oppStageWest.status, 200);

  const oppStageCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/opportunities/opp_a_cbd/stage',
    body: { stage: 'WON' },
  });
  assert.equal(oppStageCrossBranch.status, 403);

  const oppStageCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/opportunities/opp_b_1/stage',
    body: { stage: 'WON' },
  });
  assert.equal(oppStageCrossTenant.status, 404);

  // 10-14: Quotations (GET, POST, :id/status, :id/convert-order, :id/convert-invoice)
  const quotesWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/quotations',
  });
  assert.equal(quotesWest.status, 200);
  assertNotDeniedLeak(quotesWest.text, 'SECRET-CBD-QT');
  assertNotDeniedLeak(quotesWest.text, 'SECRET-B-QT');

  const quoteCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations',
    body: {
      customer_id: 'cust_a_1',
      opportunity_id: 'opp_a_west',
      quote_date: today,
      status: 'SENT',
      lines: [{ description: 'West Supply', qty: 1, unit_price_minor: 116000, tax_ty_cd: 'B', tax_inclusive: true }],
    },
  });
  assert.equal(quoteCreateWest.status, 201);
  const newWestQuoteId = quoteCreateWest.data.quotation.id as string;

  const quoteCreateCrossBranchOpp = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations',
    body: {
      customer_id: 'cust_a_1',
      opportunity_id: 'opp_a_cbd',
      lines: [{ description: 'Bad', qty: 1, unit_price_minor: 10000 }],
    },
  });
  assert.equal(quoteCreateCrossBranchOpp.status, 403);

  const quoteCreateForeignCust = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations',
    body: {
      customer_id: 'cust_b_1',
      lines: [{ description: 'Bad', qty: 1, unit_price_minor: 10000 }],
    },
  });
  assert.equal(quoteCreateForeignCust.status, 404);

  const quoteStatusWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: `/api/v2/crm/quotations/${newWestQuoteId}/status`,
    body: { status: 'ACCEPTED' },
  });
  assert.equal(quoteStatusWest.status, 200);

  const quoteStatusCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations/quote_a_cbd/status',
    body: { status: 'ACCEPTED' },
  });
  assert.equal(quoteStatusCrossBranch.status, 403);

  const quoteStatusCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations/quote_b_1/status',
    body: { status: 'ACCEPTED' },
  });
  assert.equal(quoteStatusCrossTenant.status, 404);

  const quoteConvOrderWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: `/api/v2/crm/quotations/${newWestQuoteId}/convert-order`,
    body: { order_date: today },
  });
  assert.equal(quoteConvOrderWest.status, 201);
  assert.equal(quoteConvOrderWest.data.order.branch_id, 'br_west');

  const quoteConvOrderCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations/quote_a_cbd/convert-order',
    body: {},
  });
  assert.equal(quoteConvOrderCrossBranch.status, 403);

  const quoteConvOrderCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations/quote_b_1/convert-order',
    body: {},
  });
  assert.equal(quoteConvOrderCrossTenant.status, 404);

  const quoteConvInvWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations/quote_a_west/convert-invoice',
    body: { invoice_date: today },
  });
  assert.equal(quoteConvInvWest.status, 201);
  assert.equal(quoteConvInvWest.data.invoice.branch_id, 'br_west');

  const quoteConvInvCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations/quote_a_cbd/convert-invoice',
    body: {},
  });
  assert.equal(quoteConvInvCrossBranch.status, 403);

  const quoteConvInvCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/quotations/quote_b_1/convert-invoice',
    body: {},
  });
  assert.equal(quoteConvInvCrossTenant.status, 404);

  // 15-17: Orders (GET, POST, POST :id/convert-invoice)
  const ordersWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/orders',
  });
  assert.equal(ordersWest.status, 200);
  assertNotDeniedLeak(ordersWest.text, 'SECRET-CBD-SO');
  assertNotDeniedLeak(ordersWest.text, 'SECRET-B-SO');

  const orderCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/orders',
    body: {
      customer_id: 'cust_a_1',
      order_date: today,
      lines: [{ description: 'Direct Order', qty: 1, unit_price_minor: 58000, tax_ty_cd: 'B', tax_inclusive: true }],
    },
  });
  assert.equal(orderCreateWest.status, 201);

  const orderCreateCrossBranchQuote = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/orders',
    body: {
      customer_id: 'cust_a_1',
      quotation_id: 'quote_a_cbd',
      lines: [{ description: 'Bad Order', qty: 1, unit_price_minor: 58000 }],
    },
  });
  assert.equal(orderCreateCrossBranchQuote.status, 403);

  const orderCreateForeignCust = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/orders',
    body: {
      customer_id: 'cust_b_1',
      lines: [{ description: 'Bad Order', qty: 1, unit_price_minor: 58000 }],
    },
  });
  assert.equal(orderCreateForeignCust.status, 404);

  const orderConvInvWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/orders/ord_a_west/convert-invoice',
    body: { invoice_date: today },
  });
  assert.equal(orderConvInvWest.status, 201);
  assert.equal(orderConvInvWest.data.invoice.branch_id, 'br_west');

  const orderConvInvCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/orders/ord_a_cbd/convert-invoice',
    body: {},
  });
  assert.equal(orderConvInvCrossBranch.status, 403);

  const orderConvInvCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/orders/ord_b_1/convert-invoice',
    body: {},
  });
  assert.equal(orderConvInvCrossTenant.status, 404);

  // 18-21: Contracts (GET, POST, POST :id/schedules/:scheduleId/invoice, POST :id/renew)
  const contractsWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/contracts',
  });
  assert.equal(contractsWest.status, 200);
  assertNotDeniedLeak(contractsWest.text, 'SECRET-CBD Contract');
  assertNotDeniedLeak(contractsWest.text, 'SECRET-CBD-SCHED');
  assertNotDeniedLeak(contractsWest.text, 'SECRET-B Contract');

  const contractCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/contracts',
    body: {
      customer_id: 'cust_a_1',
      title: 'West Maintenance',
      start_date: '2026-01-01',
      end_date: '2026-12-31',
      billing_frequency: 'ANNUAL',
      total_value_minor: 200000,
    },
  });
  assert.equal(contractCreateWest.status, 201);

  const contractCreateForeignCust = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/contracts',
    body: {
      customer_id: 'cust_b_1',
      title: 'Foreign Contract',
      total_value_minor: 200000,
    },
  });
  assert.equal(contractCreateForeignCust.status, 404);

  const schedBillWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/contracts/ctr_a_west/schedules/sched_a_west/invoice',
    body: { invoice_date: today },
  });
  assert.equal(schedBillWest.status, 201);

  const schedBillCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/contracts/ctr_a_cbd/schedules/sched_a_cbd/invoice',
    body: {},
  });
  assert.equal(schedBillCrossBranch.status, 403);

  const schedBillCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/contracts/ctr_b_1/schedules/sched_b_1/invoice',
    body: {},
  });
  assert.equal(schedBillCrossTenant.status, 404);

  const contractRenewWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/contracts/ctr_a_west/renew',
    body: { term_months: 12, total_value_minor: 300000 },
  });
  assert.equal(contractRenewWest.status, 200);

  const contractRenewCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/contracts/ctr_a_cbd/renew',
    body: { term_months: 12 },
  });
  assert.equal(contractRenewCrossBranch.status, 403);

  const contractRenewCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/contracts/ctr_b_1/renew',
    body: { term_months: 12 },
  });
  assert.equal(contractRenewCrossTenant.status, 404);

  // Verify Beta records untouched in SQLite
  const bLead = sqlite.prepare('SELECT stage FROM crm_leads WHERE id = ?').get('lead_b_1') as { stage: string };
  assert.equal(bLead.stage, 'NEW');
  const cbdOrder = sqlite.prepare('SELECT status FROM sales_orders WHERE id = ?').get('ord_a_cbd') as { status: string };
  assert.equal(cbdOrder.status, 'CONFIRMED');
});

test('TASK 04B-6 (CRM): Loyalty, Gift Cards, Layaways, Deposits, Support Tickets, Profile & Bootstrap authz', async () => {
  const { sqlite, env, today } = setupCrmFixtures();

  // 22-23: GET/POST /api/v2/crm/loyalty/rules
  const loyRulesWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/loyalty/rules',
  });
  assert.equal(loyRulesWest.status, 200);
  assertNotDeniedLeak(loyRulesWest.text, 'SECRET-B Loyalty Rule');

  const loyRuleCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/rules',
    body: {
      rule_name: 'Alpha Loyalty 2026',
      earn_points_per_unit: 1,
      earn_unit_minor: 10000,
      redeem_minor_per_point: 100,
      effective_from: '2026-01-01',
    },
  });
  assert.equal(loyRuleCreateWest.status, 201);

  const loyRulePkCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/rules',
    body: { id: 'loyrule_b_1', rule_name: 'Hijacked Rule' },
  });
  assert.equal(loyRulePkCrossTenant.status, 403);
  const bLoyRule = sqlite
    .prepare('SELECT rule_name FROM loyalty_rules WHERE id = ?')
    .get('loyrule_b_1') as { rule_name: string };
  assert.equal(bLoyRule.rule_name, 'SECRET-B Loyalty Rule');

  // 24-29: Loyalty Accounts, Enroll, Award-Sale, Transactions, Earn, Redeem
  const loyAcctsWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/loyalty/accounts',
  });
  assert.equal(loyAcctsWest.status, 200);
  assertNotDeniedLeak(loyAcctsWest.text, 'cust_b_1');

  const loyAcctsCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/loyalty/accounts?branch_id=br_cbd',
  });
  assert.equal(loyAcctsCrossBranch.status, 403);

  const loyEnrollWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west_cashier',
    staffRole: 'cashier',
    method: 'POST',
    path: '/api/v2/crm/loyalty/enroll',
    body: { name: 'West Loyalty New', phone: '+254799000111' },
  });
  assert.equal(loyEnrollWest.status, 201);
  assert.equal(loyEnrollWest.data.customer.branch_id, 'br_west');

  const loyEnrollCrossTenantCust = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/enroll',
    body: { customer_id: 'cust_b_1' },
  });
  assert.equal(loyEnrollCrossTenantCust.status, 404);

  const loyEnrollCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/enroll',
    body: { name: 'Bad Branch', branch_id: 'br_cbd' },
  });
  assert.equal(loyEnrollCrossBranch.status, 403);

  const loyAwardWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west_cashier',
    staffRole: 'cashier',
    method: 'POST',
    path: '/api/v2/crm/loyalty/award-sale',
    body: { customer_id: 'cust_a_1', sale_id: 'sale_a_west' },
  });
  assert.equal(loyAwardWest.status, 201);

  const loyAwardCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/award-sale',
    body: { customer_id: 'cust_a_1', sale_id: 'sale_a_cbd' },
  });
  assert.equal(loyAwardCrossBranch.status, 403);

  const loyAwardCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/award-sale',
    body: { customer_id: 'cust_a_1', sale_id: 'sale_b_1' },
  });
  assert.equal(loyAwardCrossTenant.status, 404);

  const loyTxnsWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/loyalty/transactions',
  });
  assert.equal(loyTxnsWest.status, 200);
  assertNotDeniedLeak(loyTxnsWest.text, 'SECRET-CBD-LOY');
  assertNotDeniedLeak(loyTxnsWest.text, 'SECRET-B-LOY');

  // Cashier blocked from manual ledger.post earn
  const loyEarnCashierDenied = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west_cashier',
    staffRole: 'cashier',
    method: 'POST',
    path: '/api/v2/crm/loyalty/earn',
    body: { customer_id: 'cust_a_1', spend_minor: 50000 },
  });
  assert.equal(loyEarnCashierDenied.status, 403);

  const loyEarnWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/earn',
    body: { customer_id: 'cust_a_1', spend_minor: 50000, entry_date: today },
  });
  assert.equal(loyEarnWest.status, 201);

  const loyEarnForeignCust = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/earn',
    body: { customer_id: 'cust_b_1', spend_minor: 50000 },
  });
  assert.equal(loyEarnForeignCust.status, 404);

  const loyRedeemWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/redeem',
    body: { customer_id: 'cust_a_1', points: 50, invoice_id: 'inv_a_west', entry_date: today },
  });
  assert.equal(loyRedeemWest.status, 201);

  const loyRedeemCrossBranchInv = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/redeem',
    body: { customer_id: 'cust_a_1', points: 20, invoice_id: 'inv_a_cbd', entry_date: today },
  });
  assert.equal(loyRedeemCrossBranchInv.status, 403);

  const loyRedeemCrossTenantInv = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/loyalty/redeem',
    body: { customer_id: 'cust_a_1', points: 20, invoice_id: 'inv_b_1', entry_date: today },
  });
  assert.equal(loyRedeemCrossTenantInv.status, 404);

  // 30-33: Gift Cards (GET, POST, POST :id/topup, POST :id/redeem)
  const gcListWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/gift-cards',
  });
  assert.equal(gcListWest.status, 200);
  assertNotDeniedLeak(gcListWest.text, 'SECRET-CBD-GC');
  assertNotDeniedLeak(gcListWest.text, 'SECRET-B-GC');

  const gcIssueWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/gift-cards',
    body: { customer_id: 'cust_a_1', initial_balance_minor: 100000, issued_date: today, payment_method: 'cash' },
  });
  assert.equal(gcIssueWest.status, 201);

  const gcIssueForeignCust = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/gift-cards',
    body: { customer_id: 'cust_b_1', initial_balance_minor: 100000 },
  });
  assert.equal(gcIssueForeignCust.status, 404);

  const gcTopupWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/gift-cards/gc_a_west/topup',
    body: { amount_minor: 50000, entry_date: today, payment_method: 'cash' },
  });
  assert.equal(gcTopupWest.status, 201);

  const gcTopupCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/gift-cards/gc_a_cbd/topup',
    body: { amount_minor: 50000 },
  });
  assert.equal(gcTopupCrossBranch.status, 403);

  const gcTopupCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/gift-cards/gc_b_1/topup',
    body: { amount_minor: 50000 },
  });
  assert.equal(gcTopupCrossTenant.status, 404);

  const gcRedeemWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/gift-cards/gc_a_west/redeem',
    body: { amount_minor: 50000, invoice_id: 'inv_a_west', entry_date: today },
  });
  assert.equal(gcRedeemWest.status, 201);

  const gcRedeemCrossBranchInv = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/gift-cards/gc_a_west/redeem',
    body: { amount_minor: 20000, invoice_id: 'inv_a_cbd', entry_date: today },
  });
  assert.equal(gcRedeemCrossBranchInv.status, 403);

  const gcRedeemCrossBranchCard = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/gift-cards/gc_a_cbd/redeem',
    body: { amount_minor: 20000, entry_date: today },
  });
  assert.equal(gcRedeemCrossBranchCard.status, 403);

  const gcRedeemCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/gift-cards/gc_b_1/redeem',
    body: { amount_minor: 20000 },
  });
  assert.equal(gcRedeemCrossTenant.status, 404);

  // 34-37: Layaways (GET, POST, POST :id/payments, POST :id/complete)
  const layListWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/layaways',
  });
  assert.equal(layListWest.status, 200);
  assertNotDeniedLeak(layListWest.text, 'SECRET-CBD-LAY');
  assertNotDeniedLeak(layListWest.text, 'SECRET-B-LAY');

  const layCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/layaways',
    body: {
      customer_id: 'cust_a_1',
      total_minor: 200000,
      initial_deposit_minor: 100000,
      start_date: today,
      due_date: '2027-06-01',
    },
  });
  assert.equal(layCreateWest.status, 201);
  const newLayWestId = layCreateWest.data.layaway.id as string;

  const layCreateCrossBranchOrder = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/layaways',
    body: {
      customer_id: 'cust_a_1',
      order_id: 'ord_a_cbd',
      total_minor: 200000,
      initial_deposit_minor: 100000,
      start_date: today,
      due_date: '2027-06-01',
    },
  });
  assert.equal(layCreateCrossBranchOrder.status, 403);

  const layPayWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: `/api/v2/crm/layaways/${newLayWestId}/payments`,
    body: { amount_minor: 100000, deposit_date: today, payment_method: 'cash' },
  });
  assert.equal(layPayWest.status, 201);

  const layPayCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/layaways/lay_a_cbd/payments',
    body: { amount_minor: 50000 },
  });
  assert.equal(layPayCrossBranch.status, 403);

  const layPayCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/layaways/lay_b_1/payments',
    body: { amount_minor: 50000 },
  });
  assert.equal(layPayCrossTenant.status, 404);

  const layCompWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/layaways/lay_a_west/complete',
    body: { invoice_date: today },
  });
  assert.equal(layCompWest.status, 201);

  const layCompCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/layaways/lay_a_cbd/complete',
    body: {},
  });
  assert.equal(layCompCrossBranch.status, 403);

  const layCompCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/layaways/lay_b_1/complete',
    body: {},
  });
  assert.equal(layCompCrossTenant.status, 404);

  // 38-41: Deposits (GET, POST, POST :id/apply, POST :id/refund)
  const depListWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/deposits',
  });
  assert.equal(depListWest.status, 200);
  assertNotDeniedLeak(depListWest.text, 'SECRET-CBD-DEP');
  assertNotDeniedLeak(depListWest.text, 'SECRET-B-DEP');

  const depCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/deposits',
    body: { customer_id: 'cust_a_1', amount_minor: 100000, deposit_date: today, payment_method: 'cash' },
  });
  assert.equal(depCreateWest.status, 201);
  const newDepWestId = depCreateWest.data.deposit.id as string;

  const depCreateCrossBranchOrder = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/deposits',
    body: { customer_id: 'cust_a_1', order_id: 'ord_a_cbd', amount_minor: 50000 },
  });
  assert.equal(depCreateCrossBranchOrder.status, 403);

  const depApplyWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/deposits/dep_a_west/apply',
    body: { invoice_id: 'inv_a_west', amount_minor: 50000, apply_date: today },
  });
  assert.equal(depApplyWest.status, 200);

  const depApplyCrossBranchInv = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/deposits/dep_a_west/apply',
    body: { invoice_id: 'inv_a_cbd', amount_minor: 50000 },
  });
  assert.equal(depApplyCrossBranchInv.status, 403);

  const depApplyCrossBranchDep = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/deposits/dep_a_cbd/apply',
    body: { invoice_id: 'inv_a_west', amount_minor: 50000 },
  });
  assert.equal(depApplyCrossBranchDep.status, 403);

  const depApplyCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/deposits/dep_b_1/apply',
    body: { invoice_id: 'inv_a_west', amount_minor: 50000 },
  });
  assert.equal(depApplyCrossTenant.status, 404);

  const depRefundWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: `/api/v2/crm/deposits/${newDepWestId}/refund`,
    body: { refund_date: today, payment_method: 'cash' },
  });
  assert.equal(depRefundWest.status, 200);

  const depRefundCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/deposits/dep_a_cbd/refund',
    body: {},
  });
  assert.equal(depRefundCrossBranch.status, 403);

  const depRefundCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/deposits/dep_b_1/refund',
    body: {},
  });
  assert.equal(depRefundCrossTenant.status, 404);

  // 42-49: Support SLA Policies & Tickets
  const slaListWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/tickets/sla-policies',
  });
  assert.equal(slaListWest.status, 200);
  assertNotDeniedLeak(slaListWest.text, 'SECRET-B-SLA');

  const slaCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/sla-policies',
    body: { priority: 'HIGH', first_response_minutes: 45, resolution_minutes: 360 },
  });
  assert.equal(slaCreateWest.status, 201);

  const slaPkCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/sla-policies',
    body: { id: 'sla_b_1', priority: 'HIGH', first_response_minutes: 999, resolution_minutes: 9999 },
  });
  assert.equal(slaPkCrossTenant.status, 403);
  const bSlaCheck = sqlite
    .prepare('SELECT note FROM support_sla_policies WHERE id = ?')
    .get('sla_b_1') as { note: string };
  assert.equal(bSlaCheck.note, 'SECRET-B-SLA');

  const tktListWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/tickets',
  });
  assert.equal(tktListWest.status, 200);
  assertNotDeniedLeak(tktListWest.text, 'SECRET-CBD-TKT');
  assertNotDeniedLeak(tktListWest.text, 'SECRET-B-TKT');

  const tktDetailWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/tickets/tkt_a_west',
  });
  assert.equal(tktDetailWest.status, 200);

  const tktDetailCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/tickets/tkt_a_cbd',
  });
  assert.equal(tktDetailCrossBranch.status, 403);
  assertNotDeniedLeak(tktDetailCrossBranch.text, 'SECRET-CBD-TKT');

  const tktDetailCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/tickets/tkt_b_1',
  });
  assert.equal(tktDetailCrossTenant.status, 404);
  assertNotDeniedLeak(tktDetailCrossTenant.text, 'SECRET-B-TKT');

  const tktCreateWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west_cashier',
    staffRole: 'cashier',
    method: 'POST',
    path: '/api/v2/crm/tickets',
    body: { customer_id: 'cust_a_1', subject: 'West Delivery Question', priority: 'MEDIUM' },
  });
  assert.equal(tktCreateWest.status, 201);
  assert.equal(tktCreateWest.data.ticket.branch_id, 'br_west');

  const tktCreateForeignCust = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets',
    body: { customer_id: 'cust_b_1', subject: 'Foreign Ticket' },
  });
  assert.equal(tktCreateForeignCust.status, 404);

  const tktAssignWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/tkt_a_west/assign',
    body: { assigned_to_uid: 'stf_west', assigned_to_name: 'West Manager' },
  });
  assert.equal(tktAssignWest.status, 200);

  const tktAssignCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/tkt_a_cbd/assign',
    body: {},
  });
  assert.equal(tktAssignCrossBranch.status, 403);

  const tktAssignCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/tkt_b_1/assign',
    body: {},
  });
  assert.equal(tktAssignCrossTenant.status, 404);

  const tktRespondWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/tkt_a_west/respond',
    body: { body: 'Following up on your order.' },
  });
  assert.equal(tktRespondWest.status, 201);

  const tktRespondCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/tkt_a_cbd/respond',
    body: { body: 'Cross branch hijack' },
  });
  assert.equal(tktRespondCrossBranch.status, 403);

  const tktRespondCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/tkt_b_1/respond',
    body: { body: 'Cross tenant hijack' },
  });
  assert.equal(tktRespondCrossTenant.status, 404);

  const tktResolveWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/tkt_a_west/resolve',
    body: { resolution_summary: 'Resolved at West' },
  });
  assert.equal(tktResolveWest.status, 200);

  const tktResolveCrossBranch = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/tkt_a_cbd/resolve',
    body: { resolution_summary: 'Cross branch resolve' },
  });
  assert.equal(tktResolveCrossBranch.status, 403);

  const tktResolveCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    method: 'POST',
    path: '/api/v2/crm/tickets/tkt_b_1/resolve',
    body: { resolution_summary: 'Cross tenant resolve' },
  });
  assert.equal(tktResolveCrossTenant.status, 404);

  // 50: GET /api/v2/crm/customers/:id/profile (branch-restricted sees only br_west records; owner sees consolidated; cross-tenant 404)
  const profWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/customers/cust_a_1/profile',
  });
  assert.equal(profWest.status, 200);
  assert.equal(profWest.data.profile.customer.id, 'cust_a_1');
  assertNotDeniedLeak(profWest.text, 'SECRET-CBD');
  assertNotDeniedLeak(profWest.text, 'SECRET-B');

  const profWestCrossBranchDenied = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/customers/cust_a_1/profile?branch_id=br_cbd',
  });
  assert.equal(profWestCrossBranchDenied.status, 403);

  const profOwnerConsolidated = await reqJson(env, {
    token: 'tok_a',
    path: '/api/v2/crm/customers/cust_a_1/profile?branch_id=__consolidated__',
  });
  assert.equal(profOwnerConsolidated.status, 200);
  assert.ok(profOwnerConsolidated.data.profile.tickets.some((t: any) => t.id === 'tkt_a_cbd'));
  assertNotDeniedLeak(profOwnerConsolidated.text, 'SECRET-B');

  const profCrossTenant = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm/customers/cust_b_1/profile',
  });
  assert.equal(profCrossTenant.status, 404);
  assertNotDeniedLeak(profCrossTenant.text, 'SECRET-B');

  // 51: GET /api/v2/crm-sales/bootstrap
  const bootWest = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm-sales/bootstrap',
  });
  assert.equal(bootWest.status, 200);
  assertNotDeniedLeak(bootWest.text, 'SECRET-CBD');
  assertNotDeniedLeak(bootWest.text, 'SECRET-B');

  const bootWestCrossBranchDenied = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm-sales/bootstrap?branch_id=br_cbd',
  });
  assert.equal(bootWestCrossBranchDenied.status, 403);

  const bootWestConsolidatedDenied = await reqJson(env, {
    token: 'tok_a',
    staffId: 'stf_west',
    staffRole: 'manager',
    path: '/api/v2/crm-sales/bootstrap?branch_id=__consolidated__',
  });
  assert.equal(bootWestConsolidatedDenied.status, 403);

  const bootOwnerConsolidated = await reqJson(env, {
    token: 'tok_a',
    path: '/api/v2/crm-sales/bootstrap?branch_id=__consolidated__',
  });
  assert.equal(bootOwnerConsolidated.status, 200);
  assert.ok(bootOwnerConsolidated.data.tickets.some((t: any) => t.id === 'tkt_a_cbd'));
  assertNotDeniedLeak(bootOwnerConsolidated.text, 'SECRET-B');

  const bootCrossTenantBizDenied = await reqJson(env, {
    token: 'tok_a',
    path: '/api/v2/crm-sales/bootstrap?business_id=biz_b',
  });
  assert.equal(bootCrossTenantBizDenied.status, 403);

  // Final DB integrity check: cross-tenant/cross-branch targets stayed unmodified
  const bTicket = sqlite.prepare('SELECT status FROM support_tickets WHERE id = ?').get('tkt_b_1') as { status: string };
  assert.equal(bTicket.status, 'OPEN');
  const cbdDeposit = sqlite.prepare('SELECT status, unapplied_minor FROM customer_deposits WHERE id = ?').get('dep_a_cbd') as {
    status: string;
    unapplied_minor: number;
  };
  assert.equal(cbdDeposit.status, 'HELD');
  assert.equal(cbdDeposit.unapplied_minor, 150000);
});

// ---------------------------------------------------------------------------
// 04B-6b: same-ID collision tests. Every CRM table uses a composite (business_id, id)
// primary key, so two businesses can legitimately hold the same id. A write that
// filters by id alone would then change the other business's row. Each case clones
// Alpha's rows into Beta under the SAME ids, replays one Alpha write, and requires
// Beta's data to stay byte-identical.
// ---------------------------------------------------------------------------
const COLLISION_TABLES = [
  'ar_customers',
  'ar_invoices',
  'crm_leads',
  'crm_opportunities',
  'sales_quotations',
  'sales_quotation_lines',
  'sales_orders',
  'sales_order_lines',
  'customer_contracts',
  'contract_payment_schedules',
  'gift_cards',
  'layaway_plans',
  'customer_deposits',
  'support_tickets',
] as const;

const UNIQUE_TEXT_COLUMN = /(_no|_key|code|number)$/;

function cloneAlphaIntoBeta(sqlite: DatabaseSync): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const table of COLLISION_TABLES) {
    const cols = (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
    const rows = sqlite.prepare(`SELECT * FROM ${table} WHERE business_id = 'biz_a'`).all() as Array<Record<string, unknown>>;
    let inserted = 0;
    for (const row of rows) {
      const copy: Record<string, unknown> = { ...row, business_id: 'biz_b' };
      for (const c of cols) {
        if (UNIQUE_TEXT_COLUMN.test(c) && typeof copy[c] === 'string') copy[c] = `${copy[c]}-B`;
      }
      const info = sqlite
        .prepare(
          `INSERT OR IGNORE INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
        )
        .run(...(cols.map((c) => copy[c] ?? null) as never[])) as { changes?: number };
      inserted += Number(info.changes ?? 0);
    }
    counts[table] = inserted;
    assert.equal(inserted, rows.length, `could not clone every ${table} row into Beta (${inserted}/${rows.length})`);
  }
  return counts;
}

function snapshotBeta(sqlite: DatabaseSync): string {
  const out: Record<string, unknown> = {};
  for (const table of [...COLLISION_TABLES, 'loyalty_accounts', 'loyalty_transactions', 'support_sla_policies']) {
    out[table] = sqlite.prepare(`SELECT * FROM ${table} WHERE business_id = 'biz_b' ORDER BY rowid`).all();
  }
  return JSON.stringify(out);
}

const COLLISION_CASES: Array<{ name: string; path: string; body: Record<string, unknown>; pre?: string[] }> = [
  { name: 'lead stage', path: '/api/v2/crm/leads/lead_a_west/stage', body: { stage: 'QUALIFIED' } },
  {
    name: 'lead convert',
    path: '/api/v2/crm/leads/lead_a_west/convert-customer',
    body: { create_opportunity: true, opportunity_title: 'Converted West Opp' },
  },
  { name: 'opportunity stage', path: '/api/v2/crm/opportunities/opp_a_west/stage', body: { stage: 'PROPOSAL' } },
  { name: 'quotation status', path: '/api/v2/crm/quotations/quote_a_west/status', body: { status: 'ACCEPTED' } },
  { name: 'quotation to order', path: '/api/v2/crm/quotations/quote_a_west/convert-order', body: { order_date: '__today__' } },
  { name: 'quotation to invoice', path: '/api/v2/crm/quotations/quote_a_west/convert-invoice', body: { invoice_date: '__today__' } },
  { name: 'order to invoice', path: '/api/v2/crm/orders/ord_a_west/convert-invoice', body: { invoice_date: '__today__' } },
  {
    name: 'contract schedule invoice',
    path: '/api/v2/crm/contracts/ctr_a_west/schedules/sched_a_west/invoice',
    body: { invoice_date: '__today__' },
  },
  { name: 'contract renew', path: '/api/v2/crm/contracts/ctr_a_west/renew', body: { term_months: 12, total_value_minor: 300000 } },
  {
    name: 'gift card top-up',
    path: '/api/v2/crm/gift-cards/gc_a_west/topup',
    body: { amount_minor: 50000, entry_date: '__today__', payment_method: 'cash' },
  },
  {
    name: 'gift card redeem',
    path: '/api/v2/crm/gift-cards/gc_a_west/redeem',
    body: { amount_minor: 50000, invoice_id: 'inv_a_west', entry_date: '__today__' },
  },
  {
    name: 'layaway payment',
    path: '/api/v2/crm/layaways/lay_a_west/payments',
    body: { amount_minor: 100000, deposit_date: '__today__', payment_method: 'cash' },
  },
  { name: 'layaway complete', path: '/api/v2/crm/layaways/lay_a_west/complete', body: { invoice_date: '__today__' } },
  {
    name: 'deposit apply',
    path: '/api/v2/crm/deposits/dep_a_west/apply',
    body: { invoice_id: 'inv_a_west', amount_minor: 50000, apply_date: '__today__' },
  },
  {
    name: 'deposit refund',
    path: '/api/v2/crm/deposits/dep_a_west/refund',
    body: { refund_date: '__today__', payment_method: 'cash' },
  },
  {
    name: 'ticket assign',
    path: '/api/v2/crm/tickets/tkt_a_west/assign',
    body: { assigned_to_uid: 'stf_west', assigned_to_name: 'West Manager' },
  },
  { name: 'ticket respond', path: '/api/v2/crm/tickets/tkt_a_west/respond', body: { body: 'Following up on your order.' } },
  { name: 'ticket resolve', path: '/api/v2/crm/tickets/tkt_a_west/resolve', body: { resolution_summary: 'Resolved at West' } },
  {
    name: 'quotation create linking own opportunity',
    path: '/api/v2/crm/quotations',
    body: {
      customer_id: 'cust_a_1',
      opportunity_id: 'opp_a_west',
      quote_date: '__today__',
      lines: [{ description: 'Ref', qty: 1, unit_price_minor: 58000, tax_ty_cd: 'B', tax_inclusive: true }],
    },
  },
  {
    name: 'loyalty redeem against invoice',
    path: '/api/v2/crm/loyalty/redeem',
    body: { customer_id: 'cust_a_1', points: 50, invoice_id: 'inv_a_west', entry_date: '__today__' },
  },
  {
    name: 'order to invoice with source quotation',
    path: '/api/v2/crm/orders/ord_a_west/convert-invoice',
    body: { invoice_date: '__today__' },
    pre: ["UPDATE sales_orders SET quotation_id = 'quote_a_west' WHERE business_id = 'biz_a' AND id = 'ord_a_west'"],
  },
  {
    name: 'deposit refund tied to layaway',
    path: '/api/v2/crm/deposits/dep_a_west/refund',
    body: { refund_date: '__today__', payment_method: 'cash' },
    pre: ["UPDATE customer_deposits SET layaway_id = 'lay_a_west' WHERE business_id = 'biz_a' AND id = 'dep_a_west'"],
  },
  {
    name: 'layaway complete with held deposit',
    path: '/api/v2/crm/layaways/lay_a_west/complete',
    body: { invoice_date: '__today__' },
    pre: ["UPDATE customer_deposits SET layaway_id = 'lay_a_west' WHERE business_id = 'biz_a' AND id = 'dep_a_west'"],
  },
];

for (const c of COLLISION_CASES) {
  test(`TASK 04B-6b (CRM): same-id collision leaves the other business untouched: ${c.name}`, async () => {
    const { sqlite, env, today } = setupCrmFixtures();
    if (c.name === 'layaway payment') {
      // The seeded layaway is fully paid; give it an open balance so a payment is valid.
      sqlite
        .prepare("UPDATE layaway_plans SET deposit_paid_minor = 0, balance_minor = total_minor WHERE business_id = 'biz_a' AND id = 'lay_a_west'")
        .run();
    }
    for (const stmt of c.pre || []) sqlite.prepare(stmt).run();
    cloneAlphaIntoBeta(sqlite);
    const before = snapshotBeta(sqlite);
    const body = JSON.parse(JSON.stringify(c.body).replaceAll('__today__', today));
    const res = await reqJson(env, {
      token: 'tok_a',
      staffId: 'stf_west',
      staffRole: 'manager',
      method: 'POST',
      path: c.path,
      body,
    });
    assert.ok(res.status >= 200 && res.status < 300, `Alpha request must succeed so the check is meaningful, got ${res.status}: ${res.text.slice(0, 200)}`);
    assert.equal(snapshotBeta(sqlite), before, 'Beta data changed after an Alpha write on the same id');
  });
}

// 04B-6b (part 2): body ids that point at ANOTHER business's rows must be refused, never
// read or linked. Each case first proves the request is valid with an own id (positive
// control), then swaps in an id that exists only in Beta.
const FOREIGN_REF_CASES: Array<{
  name: string;
  path: string;
  table: string;
  base: Record<string, unknown>;
  field: string;
  own: string;
  foreign: string;
}> = [
  {
    name: 'opportunity from foreign lead',
    path: '/api/v2/crm/opportunities',
    table: 'crm_opportunities',
    base: { customer_id: 'cust_a_1', title: 'Ref Opp', expected_value_minor: 1000 },
    field: 'lead_id',
    own: 'lead_a_west',
    foreign: 'lead_b_1',
  },
  {
    name: 'quotation from foreign opportunity',
    path: '/api/v2/crm/quotations',
    table: 'sales_quotations',
    base: {
      customer_id: 'cust_a_1',
      quote_date: '__today__',
      lines: [{ description: 'Ref', qty: 1, unit_price_minor: 58000, tax_ty_cd: 'B', tax_inclusive: true }],
    },
    field: 'opportunity_id',
    own: 'opp_a_west',
    foreign: 'opp_b_1',
  },
  {
    name: 'order from foreign quotation',
    path: '/api/v2/crm/orders',
    table: 'sales_orders',
    base: {
      customer_id: 'cust_a_1',
      order_date: '__today__',
      lines: [{ description: 'Ref', qty: 1, unit_price_minor: 58000, tax_ty_cd: 'B', tax_inclusive: true }],
    },
    field: 'quotation_id',
    own: 'quote_a_west',
    foreign: 'quote_b_1',
  },
  {
    name: 'layaway from foreign order',
    path: '/api/v2/crm/layaways',
    table: 'layaway_plans',
    base: { customer_id: 'cust_a_1', total_minor: 200000, initial_deposit_minor: 100000, due_date: '2027-06-01' },
    field: 'order_id',
    own: 'ord_a_west',
    foreign: 'ord_b_1',
  },
  {
    name: 'deposit linked to foreign layaway',
    path: '/api/v2/crm/deposits',
    table: 'customer_deposits',
    base: { customer_id: 'cust_a_1', amount_minor: 100000, deposit_date: '__today__', payment_method: 'cash' },
    field: 'layaway_id',
    own: 'lay_a_west',
    foreign: 'lay_b_1',
  },
  {
    name: 'deposit linked to foreign order',
    path: '/api/v2/crm/deposits',
    table: 'customer_deposits',
    base: { customer_id: 'cust_a_1', amount_minor: 100000, deposit_date: '__today__', payment_method: 'cash' },
    field: 'order_id',
    own: 'ord_a_west',
    foreign: 'ord_b_1',
  },
  {
    name: 'gift card redeemed against foreign invoice',
    path: '/api/v2/crm/gift-cards/gc_a_west/redeem',
    table: 'gift_cards',
    base: { amount_minor: 50000, entry_date: '__today__' },
    field: 'invoice_id',
    own: 'inv_a_west',
    foreign: 'inv_b_1',
  },
  {
    name: 'deposit applied to foreign invoice',
    path: '/api/v2/crm/deposits/dep_a_west/apply',
    table: 'customer_deposits',
    base: { amount_minor: 50000, apply_date: '__today__' },
    field: 'invoice_id',
    own: 'inv_a_west',
    foreign: 'inv_b_1',
  },
];

for (const c of FOREIGN_REF_CASES) {
  test(`TASK 04B-6b (CRM): foreign reference refused: ${c.name}`, async () => {
    const send = async (ref: string) => {
      const fx = setupCrmFixtures();
      const body = JSON.parse(JSON.stringify({ ...c.base, [c.field]: ref }).replaceAll('__today__', fx.today));
      const countBefore = (fx.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${c.table}`).get() as { n: number }).n;
      const res = await reqJson(fx.env, {
        token: 'tok_a',
        staffId: 'stf_west',
        staffRole: 'manager',
        method: 'POST',
        path: c.path,
        body,
      });
      const countAfter = (fx.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${c.table}`).get() as { n: number }).n;
      return { res, countBefore, countAfter, fx };
    };
    const control = await send(c.own);
    assert.ok(control.res.status >= 200 && control.res.status < 300, `positive control failed (${control.res.status}): ${control.res.text.slice(0, 200)}`);
    const foreign = await send(c.foreign);
    assert.ok(foreign.res.status >= 400 && foreign.res.status < 500, `foreign id was accepted (${foreign.res.status})`);
    assert.equal(foreign.countAfter, foreign.countBefore, 'a row was created from a foreign reference');
    assertNotDeniedLeak(foreign.res.text, 'SECRET-B');
  });
}
