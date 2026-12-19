import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import { signHotspotWebhookPayload } from '../src/shared/isp/engine.ts';
import workerApp from '../worker/index.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const queryLog: string[] = [];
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
      queryLog.push(sql);
      return wrapStmt(sql, []);
    },
    getQueryLog() {
      return [...queryLog];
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
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as { changes?: number };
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
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedIspTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Fibre`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'ISPs',
    tax_regime: 'non_vat',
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
      `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'ISPs', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main NOC', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function apiCall(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  idemKey?: string | null
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (idemKey !== null) {
      headers['Idempotency-Key'] = idemKey || `idem_${crypto.randomUUID()}`;
    }
  }
  const res = await workerApp.fetch(
    new Request(`https://maze.local${pathname}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    }),
    env
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

test('E2E ISP & Fibre ERP: plans, subscribers, CPE serials, deferred billing, signed hotspot webhooks, SLA tickets, outage credits, utilisation & tenancy', async () => {
  const { sqlite, db, env } = createMigratedTestEnv();
  const tokenA = 'tok_isp_tenant_a';
  const tokenB = 'tok_isp_tenant_b';
  seedIspTenant(sqlite, { uid: 'biz_isp_a', username: 'nyati_fibre', token: tokenA });
  seedIspTenant(sqlite, { uid: 'biz_isp_b', username: 'coast_wisp', token: tokenB });

  // 1. Bootstrap verifies all effective-dated rules default to NEEDS_VERIFICATION
  const boot1 = await apiCall(env, tokenA, 'GET', '/api/v2/isp/bootstrap');
  assert.equal(boot1.status, 200);
  const resolved1 = boot1.data.resolved_policy as {
    has_unverified_rules: boolean;
    has_unverified_tax_rules: boolean;
    deferred_revenue_account_code: string;
  };
  assert.equal(resolved1.has_unverified_rules, true);
  assert.equal(resolved1.has_unverified_tax_rules, true);
  assert.equal(resolved1.deferred_revenue_account_code, '2300');

  // Missing Idempotency-Key returns 400
  const missingIdem = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/isp/plans',
    { name: 'Fibre 20M', recurring_fee_minor: 250_000 },
    null
  );
  assert.equal(missingIdem.status, 400);

  // 2. Create Plan (idempotent) & Subscribers (one ACTIVE, one later CHURNED)
  const planRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/isp/plans',
    {
      plan_code: 'FIB50',
      name: 'Home Fibre 50 Mbps',
      connection_type: 'FIBER',
      download_mbps: 50,
      upload_mbps: 50,
      burst_mbps: 75,
      fup_gb: 0,
      billing_cycle_days: 30,
      recurring_fee_minor: 432_000, // KES 4,320.00
      installation_fee_minor: 300_000, // KES 3,000.00
      sla_response_mins: 45,
      sla_resolution_hours: 12,
    },
    'idem_isp_plan_1'
  );
  assert.equal(planRes.status, 201);
  const planId = (planRes.data.plan as { id: string }).id;

  const planReplay = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/isp/plans',
    { plan_code: 'FIB50', name: 'Home Fibre 50 Mbps' },
    'idem_isp_plan_1'
  );
  assert.equal(planReplay.status, 200);
  assert.equal(planReplay.data.idempotent_replay, true);

  const sub1Res = await apiCall(env, tokenA, 'POST', '/api/v2/isp/subscribers', {
    account_no: 'NYT-1001',
    full_name: 'Wanjiku Kamau',
    phone: '+254711222333',
    plan_id: planId,
    pppoe_username: 'wanjiku.k',
    estate_zone: 'Kilimani',
    installation_address: 'Argwings Kodhek Rd, Apt 4B',
    status: 'ACTIVE',
  });
  assert.equal(sub1Res.status, 201);
  const sub1Id = (sub1Res.data.subscriber as { id: string }).id;

  const sub2Res = await apiCall(env, tokenA, 'POST', '/api/v2/isp/subscribers', {
    account_no: 'NYT-1002',
    full_name: 'Brian Ochieng',
    plan_id: planId,
    estate_zone: 'Kilimani',
    status: 'ACTIVE',
  });
  assert.equal(sub2Res.status, 201);
  const sub2Id = (sub2Res.data.subscriber as { id: string }).id;

  // 3. CPE Router/ONT Inventory: Stock In -> Assign -> Return to stock
  const cpeRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/cpe', {
    serial_no: 'HWTC881122',
    mac_address: 'AA:BB:CC:11:22:33',
    device_type: 'ONT',
    vendor_model: 'Huawei HG8145V5',
    unit_cost_minor: 350_000,
    post_stock_journal: true,
  });
  assert.equal(cpeRes.status, 201);
  assert.ok(cpeRes.data.journal_id);
  const cpeId = (cpeRes.data.cpe as { id: string }).id;

  const assignRes = await apiCall(env, tokenA, 'POST', `/api/v2/isp/cpe/${cpeId}/assign`, {
    subscriber_id: sub1Id,
    notes: 'Spliced on ODP-12',
  });
  assert.equal(assignRes.status, 200);
  assert.equal((assignRes.data.cpe as { status: string }).status, 'ASSIGNED');
  assert.ok(assignRes.data.journal_id);

  // Return to stock reverses CPE COGS (DR 1215 / CR 5025)
  const cpe2Res = await apiCall(env, tokenA, 'POST', '/api/v2/isp/cpe', {
    serial_no: 'MKTC771100',
    device_type: 'ROUTER',
    vendor_model: 'MikroTik hAP ax2',
    unit_cost_minor: 250_000,
  });
  assert.equal(cpe2Res.status, 201);
  const cpe2Id = (cpe2Res.data.cpe as { id: string }).id;
  await apiCall(env, tokenA, 'POST', `/api/v2/isp/cpe/${cpe2Id}/assign`, { subscriber_id: sub2Id });
  const returnRes = await apiCall(env, tokenA, 'POST', `/api/v2/isp/cpe/${cpe2Id}/status`, {
    status: 'IN_STOCK',
    notes: 'Recovered from subscriber',
  });
  assert.equal(returnRes.status, 200);
  assert.equal((returnRes.data.cpe as { status: string }).status, 'IN_STOCK');
  assert.ok(returnRes.data.journal_id);

  // 4. Recurring & Installation Billing with Deferred Revenue Schedule + Release + Payment
  const invRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/billing/generate', {
    subscriber_id: sub1Id,
    issue_date: '2026-06-01',
    due_date: '2026-06-08',
    period_ym: '2026-06',
    include_installation: true,
    include_recurring: true,
    defer_revenue: true,
    period_count: 3,
  });
  assert.equal(invRes.status, 201);
  const invId = (invRes.data.invoice as { id: string }).id;
  const schedId = String(invRes.data.deferred_schedule_id);
  assert.ok(schedId);
  assert.equal((invRes.data.invoice as { total_minor: number }).total_minor, 732_000);

  // Release periods due by 2026-06-15 (line 1 = 2026-06-01, line 2 = 2026-06-11)
  const releaseQueryStart = db.getQueryLog().length;
  const relRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/deferred/release', {
    as_of_date: '2026-06-15',
    schedule_id: schedId,
  });
  assert.equal(relRes.status, 200);
  assert.equal(relRes.data.released_lines_count, 2);
  assert.equal(relRes.data.released_minor, 288_000);
  const releaseQueries = db.getQueryLog().slice(releaseQueryStart);
  const coaReads = releaseQueries.filter((sql) =>
    /SELECT business_id, account_code, name, account_type, normal_side/i.test(sql) &&
    /FROM coa_accounts\\s+WHERE business_id = \\?/i.test(sql)
  );
  const periodReads = releaseQueries.filter((sql) =>
    /FROM accounting_periods\\s+WHERE business_id = \\? AND period_ym = \\?/i.test(sql)
  );
  const duplicateReads = releaseQueries.filter((sql) =>
    /SELECT idempotency_key FROM journal_entries\\s+WHERE business_id = \\? AND idempotency_key IN/i.test(sql)
  );
  assert.equal(coaReads.length, 1, 'deferred release should load the business chart once for all journals');
  assert.equal(periodReads.length, 1, 'deferred release should load the shared accounting period once');
  assert.equal(duplicateReads.length, 1, 'deferred release should check all journal idempotency keys in one bulk read');

  // Partial payment (leaves open AR balance for outage credit application)
  const payRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/payments', {
    invoice_id: invId,
    amount_minor: 500_000,
    payment_method: 'mpesa',
    payment_reference: 'UJK82910AZ',
    payment_date: '2026-06-03',
  });
  assert.equal(payRes.status, 201);
  assert.ok(payRes.data.journal_id);

  // 5. Vendor-Agnostic Hotspot Webhooks (SSRF protection + HMAC signing) & Vouchers
  const badWebhook = await apiCall(env, tokenA, 'POST', '/api/v2/isp/webhooks/config', {
    endpoint_name: 'Local Router',
    webhook_url: 'http://192.168.88.1/provision',
    target_protocol: 'MIKROTIK_BRIDGE',
  });
  assert.equal(badWebhook.status, 400);

  const signingSecret = 'whsec_test_mikrotik_bridge_9988';
  const goodWebhook = await apiCall(env, tokenA, 'POST', '/api/v2/isp/webhooks/config', {
    endpoint_name: 'Kilimani RADIUS Bridge',
    webhook_url: 'https://radius-bridge.example.com/hooks/maze',
    target_protocol: 'RADIUS_BRIDGE',
    signing_secret: signingSecret,
  });
  assert.equal(goodWebhook.status, 200);
  assert.ok(!('signing_secret_value' in (goodWebhook.data.webhook as Record<string, unknown>)));

  const voucherBatch = await apiCall(env, tokenA, 'POST', '/api/v2/isp/vouchers/generate', {
    quantity: 3,
    profile_name: '2HR-HOTSPOT',
    duration_minutes: 120,
    data_cap_mb: 2048,
    price_minor: 5_000, // KES 50 each
    payment_method: 'mpesa',
    deliver_live: false,
  });
  assert.equal(voucherBatch.status, 201);
  const vouchers = voucherBatch.data.vouchers as Array<{ id: string; voucher_code: string }>;
  assert.equal(vouchers.length, 3);
  assert.ok(voucherBatch.data.journal_id);
  const delivery = voucherBatch.data.webhook_delivery as {
    payload_json: string;
    signature_header: string;
    timestamp_iso: string;
    delivery_status: string;
  };
  assert.equal(delivery.delivery_status, 'SIGNED_READY');
  const expectedSig = await signHotspotWebhookPayload(
    signingSecret,
    delivery.timestamp_iso,
    delivery.payload_json
  );
  assert.equal(delivery.signature_header, expectedSig);

  const actVoucher = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/isp/vouchers/${vouchers[0].id}/status`,
    { status: 'ACTIVE' }
  );
  assert.equal(actVoucher.status, 200);
  assert.equal((actVoucher.data.voucher as { status: string }).status, 'ACTIVE');

  const suspendHook = await apiCall(env, tokenA, 'POST', '/api/v2/isp/webhooks/dispatch', {
    event_type: 'subscriber.suspend',
    data: { account_no: 'NYT-1002', pppoe_username: 'nyt-1002' },
    deliver_live: false,
  });
  assert.equal(suspendHook.status, 201);

  // 6. Service Ticket SLA lifecycle
  const tktRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/tickets', {
    subscriber_id: sub1Id,
    category: 'LOS_RED_LIGHT',
    priority: 'HIGH',
    subject: 'Blinking LOS LED on Huawei ONT',
  });
  assert.equal(tktRes.status, 201);
  const tktId = (tktRes.data.ticket as { id: string }).id;

  const tktUpdate = await apiCall(env, tokenA, 'POST', '/api/v2/isp/tickets', {
    id: tktId,
    status: 'RESOLVED',
    resolution_notes: 'Re-terminated APC connector at fat box',
  });
  assert.equal(tktUpdate.status, 200);
  assert.equal((tktUpdate.data.ticket as { status: string }).status, 'RESOLVED');

  // 7. Outage Logging with Automatic Customer Credit Calculation
  const outageRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/outages', {
    node_zone: 'Kilimani',
    title: 'Kilimani OLT Metro Cut',
    root_cause: 'Roadworks trenching damaged 24-core feeder',
    started_at: '2026-06-12T08:00:00.000Z',
    ended_at: '2026-06-12T10:00:00.000Z',
    duration_minutes: 120,
  });
  assert.equal(outageRes.status, 201);
  assert.ok(outageRes.data.journal_id);
  const credits = outageRes.data.credits as Array<{
    subscriber_id: string;
    credit_minor: number;
    status: string;
    invoice_id: string | null;
  }>;
  assert.equal(credits.length, 2); // sub1 (applied to open invoice) + sub2 (issued credit)
  const sub1Credit = credits.find((c) => c.subscriber_id === sub1Id);
  assert.equal(sub1Credit?.status, 'APPLIED_INVOICE');
  assert.equal(sub1Credit?.credit_minor, 1200); // (432,000 * 120) / 43,200 = 1,200

  // 8. Network Utilisation Inputs, Churn update & Reports summary
  const utilRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/utilisation', {
    recorded_date: '2026-06-15',
    pop_node: 'Kilimani-POP-01',
    capacity_mbps: 1000,
    peak_throughput_mbps: 820,
    avg_throughput_mbps: 450,
    active_sessions: 95,
    upstream_bandwidth_cost_minor: 200_000,
    tower_opex_minor: 50_000,
  });
  assert.equal(utilRes.status, 201);

  const churnRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/subscribers', {
    id: sub2Id,
    status: 'CHURNED',
    churn_reason: 'Relocated outside coverage',
  });
  assert.equal(churnRes.status, 200);

  // Verify policy rule update works
  const polRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/policies', {
    rule_key: 'ISP_VAT_RATE_BPS',
    value_int: 1600,
    effective_from: '2026-01-01',
    verification_status: 'VERIFIED',
    notes: 'Verified Kenyan VAT 16%',
  });
  assert.equal(polRes.status, 200);
  assert.equal((polRes.data.resolved_policy as { isp_vat_rate_bps: number }).isp_vat_rate_bps, 1600);

  const bootFinal = await apiCall(env, tokenA, 'GET', '/api/v2/isp/bootstrap');
  assert.equal(bootFinal.status, 200);
  const reports = bootFinal.data.reports as {
    active_subscribers: number;
    churned_subscribers: number;
    churn_rate_pct: number;
    arpu_minor: number;
    cost_per_subscriber_minor: number;
    overall_peak_utilisation_pct: number;
    total_deferred_liability_minor: number;
    total_recognized_revenue_minor: number;
  };
  assert.equal(reports.active_subscribers, 1);
  assert.equal(reports.churned_subscribers, 1);
  assert.equal(reports.churn_rate_pct, 50);
  assert.equal(reports.overall_peak_utilisation_pct, 82);
  assert.equal(reports.total_recognized_revenue_minor, 288_000);
  assert.equal(reports.total_deferred_liability_minor, 144_000);
  assert.ok(reports.arpu_minor > 0);
  assert.ok(reports.cost_per_subscriber_minor > 0);

  // 9. Verify EVERY GL journal entry posted for biz_isp_a is strictly balanced
  const unbalanced = sqlite
    .prepare(
      `SELECT journal_id, SUM(debit_minor) AS dr, SUM(credit_minor) AS cr
       FROM journal_lines WHERE business_id = ?
       GROUP BY journal_id HAVING dr != cr`
    )
    .all('biz_isp_a') as Array<unknown>;
  assert.equal(unbalanced.length, 0);

  // 10. Strict Tenancy Isolation: Tenant B sees 0 Tenant A rows and gets 404 on cross-tenant mutation
  const bootB = await apiCall(env, tokenB, 'GET', '/api/v2/isp/bootstrap');
  assert.equal(bootB.status, 200);
  assert.equal((bootB.data.plans as unknown[]).length, 0);
  assert.equal((bootB.data.subscribers as unknown[]).length, 0);

  const crossAssign = await apiCall(env, tokenB, 'POST', `/api/v2/isp/cpe/${cpeId}/assign`, {
    subscriber_id: sub1Id,
  });
  assert.equal(crossAssign.status, 404);
});

test('ISP & Fibre branch isolation protects plans, subscribers, billing, CPE, deferred revenue, vouchers, webhooks, tickets, outages and reports', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const token = 'tok_isp_branch_scope';
  try {
    seedIspTenant(sqlite, { uid: 'biz_isp_branch', username: 'branchfibre', token });
    const user = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get('biz_isp_branch') as { vendor_profile: string };
    const profile = JSON.parse(user.vendor_profile) as Record<string, unknown>;
    profile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(profile), 'biz_isp_branch');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, 'branch_b', ?, 'B', 'Branch B NOC', 0, 1, ?, ?)`)
      .run('biz_isp_branch', 'ent_biz_isp_branch', now, now);

    seedTestStaff(sqlite, { businessId: 'biz_isp_branch', staffId: 'stf_isp_main', role: 'manager' });
    sqlite.prepare(`UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main'
      WHERE business_id = ? AND staff_id = ?`).run('biz_isp_branch', 'stf_isp_main');

    const planBRes = await apiCall(env, token, 'POST', '/api/v2/isp/plans', {
      branch_id: 'branch_b', plan_code: 'B50', name: 'Branch B Fibre 50',
      connection_type: 'FIBER', download_mbps: 50, upload_mbps: 50,
      recurring_fee_minor: 432000, billing_cycle_days: 30,
    }, 'isp-branch-b-plan');
    assert.equal(planBRes.status, 201);
    const planB = (planBRes.data.plan as { id: string }).id;

    const subBRes = await apiCall(env, token, 'POST', '/api/v2/isp/subscribers', {
      branch_id: 'branch_b', account_no: 'BRB-1001', full_name: 'Branch B Subscriber',
      plan_id: planB, estate_zone: 'Branch B', status: 'ACTIVE',
    }, 'isp-branch-b-subscriber');
    assert.equal(subBRes.status, 201);
    const subB = (subBRes.data.subscriber as { id: string }).id;

    const cpeBRes = await apiCall(env, token, 'POST', '/api/v2/isp/cpe', {
      branch_id: 'branch_b', serial_no: 'BRB-CPE-001', vendor_model: 'Branch B ONT',
      device_type: 'ONT', unit_cost_minor: 0,
    }, 'isp-branch-b-cpe');
    assert.equal(cpeBRes.status, 201);
    const cpeB = (cpeBRes.data.cpe as { id: string }).id;
    const assignBRes = await apiCall(env, token, 'POST', `/api/v2/isp/cpe/${cpeB}/assign`, {
      branch_id: 'branch_b', subscriber_id: subB,
    }, 'isp-branch-b-cpe-assign');
    assert.equal(assignBRes.status, 200);

    const invoiceBRes = await apiCall(env, token, 'POST', '/api/v2/isp/billing/generate', {
      branch_id: 'branch_b', subscriber_id: subB, issue_date: '2026-12-17',
      due_date: '2026-12-24', period_ym: '2026-12',
      include_recurring: true, defer_revenue: true, period_count: 2,
    }, 'isp-branch-b-invoice');
    assert.equal(invoiceBRes.status, 201);
    const invoiceB = (invoiceBRes.data.invoice as { id: string; balance_minor: number }).id;
    const scheduleB = String(invoiceBRes.data.deferred_schedule_id);

    const webhookBRes = await apiCall(env, token, 'POST', '/api/v2/isp/webhooks/config', {
      branch_id: 'branch_b', endpoint_name: 'Branch B RADIUS',
      webhook_url: 'https://radius-branch-b.example.com/hooks',
      target_protocol: 'RADIUS_BRIDGE', signing_secret: 'whsec_branch_b_secret',
    }, 'isp-branch-b-webhook');
    assert.equal(webhookBRes.status, 200);
    const webhookB = (webhookBRes.data.webhook as { id: string }).id;

    const voucherBRes = await apiCall(env, token, 'POST', '/api/v2/isp/vouchers/generate', {
      branch_id: 'branch_b', quantity: 1, profile_name: 'B-1HR',
      duration_minutes: 60, price_minor: 5000, plan_id: planB, webhook_id: webhookB,
    }, 'isp-branch-b-voucher');
    assert.equal(voucherBRes.status, 201);
    const voucherB = ((voucherBRes.data.vouchers as Array<{ id: string }>)[0]).id;

    const ticketBRes = await apiCall(env, token, 'POST', '/api/v2/isp/tickets', {
      branch_id: 'branch_b', subscriber_id: subB, subject: 'Branch B connectivity fault',
      category: 'SLOW_SPEED', priority: 'HIGH',
    }, 'isp-branch-b-ticket');
    assert.equal(ticketBRes.status, 201);
    const ticketB = (ticketBRes.data.ticket as { id: string }).id;

    const planMainRes = await apiCall(env, token, 'POST', '/api/v2/isp/plans', {
      branch_id: 'main', plan_code: 'M50', name: 'Main Fibre 50',
      connection_type: 'FIBER', download_mbps: 50, upload_mbps: 50,
      recurring_fee_minor: 432000, billing_cycle_days: 30,
    }, 'isp-main-plan');
    assert.equal(planMainRes.status, 201);
    const planMain = (planMainRes.data.plan as { id: string }).id;

    const subMainRes = await apiCall(env, token, 'POST', '/api/v2/isp/subscribers', {
      branch_id: 'main', account_no: 'MAIN-1001', full_name: 'Main Branch Subscriber',
      plan_id: planMain, estate_zone: 'Main', status: 'ACTIVE',
    }, 'isp-main-subscriber');
    assert.equal(subMainRes.status, 201);
    const subMain = (subMainRes.data.subscriber as { id: string }).id;

    const invoiceMainRes = await apiCall(env, token, 'POST', '/api/v2/isp/billing/generate', {
      branch_id: 'main', subscriber_id: subMain, issue_date: '2026-12-17',
      due_date: '2026-12-24', period_ym: '2026-12', include_recurring: true,
    }, 'isp-main-invoice');
    assert.equal(invoiceMainRes.status, 201);

    const staffCall = async (method: 'GET' | 'POST', path: string, body?: unknown, key = crypto.randomUUID()) => {
      const headers = await signStaffHeaders(env, {
        Authorization: `Bearer ${token}`,
        'x-staff-id': 'stf_isp_main',
        ...(method === 'POST' ? {
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        } : {}),
      });
      const res = await workerApp.fetch(new Request(`https://maze.local${path}`, {
        method, headers, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      }), env);
      return { status: res.status, data: await res.json().catch(() => ({})) as Record<string, unknown> };
    };

    const bootstrapMain = await staffCall('GET', '/api/v2/isp/bootstrap?branch_id=main');
    assert.equal(bootstrapMain.status, 200);
    assert.deepEqual(new Set((bootstrapMain.data.plans as Array<{ id: string }>).map(x => x.id)), new Set([planMain, planB]));
    assert.deepEqual((bootstrapMain.data.subscribers as Array<{ id: string }>).map(x => x.id), [subMain]);
    assert.equal((bootstrapMain.data.cpe_inventory as Array<{ id: string }>).some(x => x.id === cpeB), false);
    assert.equal((bootstrapMain.data.invoices as Array<{ id: string }>).some(x => x.id === invoiceB), false);
    assert.equal((bootstrapMain.data.vouchers as Array<{ id: string }>).some(x => x.id === voucherB), false);
    assert.equal((bootstrapMain.data.tickets as Array<{ id: string }>).some(x => x.id === ticketB), false);

    const foreignSubscriberUpdate = await staffCall('POST', '/api/v2/isp/subscribers', {
      branch_id: 'main', id: subB, status: 'SUSPENDED',
    });
    assert.equal(foreignSubscriberUpdate.status, 403);

    const foreignBilling = await staffCall('POST', '/api/v2/isp/billing/generate', {
      branch_id: 'main', subscriber_id: subB,
    });
    assert.equal(foreignBilling.status, 404);

    const foreignCpeAssign = await staffCall('POST', `/api/v2/isp/cpe/${cpeB}/assign`, {
      branch_id: 'main', subscriber_id: subB,
    });
    assert.equal(foreignCpeAssign.status, 403);

    const foreignCpeStatus = await staffCall('POST', `/api/v2/isp/cpe/${cpeB}/status`, {
      branch_id: 'main', status: 'RETIRED',
    });
    assert.equal(foreignCpeStatus.status, 403);

    const foreignPayment = await staffCall('POST', '/api/v2/isp/payments', {
      branch_id: 'main', invoice_id: invoiceB, amount_minor: 100,
    });
    assert.equal(foreignPayment.status, 404);

    const foreignVoucherStatus = await staffCall('POST', `/api/v2/isp/vouchers/${voucherB}/status`, {
      branch_id: 'main', status: 'REVOKED',
    });
    assert.equal(foreignVoucherStatus.status, 404);

    const foreignWebhookDispatch = await staffCall('POST', '/api/v2/isp/webhooks/dispatch', {
      branch_id: 'main', webhook_id: webhookB, event_type: 'subscriber.suspend',
    });
    assert.equal(foreignWebhookDispatch.status, 404);

    const foreignTicketUpdate = await staffCall('POST', '/api/v2/isp/tickets', {
      branch_id: 'main', id: ticketB, status: 'CLOSED',
    });
    assert.equal(foreignTicketUpdate.status, 404);

    const releaseMain = await staffCall('POST', '/api/v2/isp/deferred/release', {
      branch_id: 'main', as_of_date: '2027-01-31',
    });
    assert.equal(releaseMain.status, 200);
    assert.equal((sqlite.prepare(`SELECT COUNT(*) AS count FROM isp_deferred_schedule_lines
      WHERE business_id = ? AND branch_id = 'branch_b' AND schedule_id = ? AND status = 'PENDING'`)
      .get('biz_isp_branch', scheduleB) as { count: number }).count, 2);

    const outageMain = await staffCall('POST', '/api/v2/isp/outages', {
      branch_id: 'main', node_zone: 'ALL', title: 'Main Branch outage',
      started_at: '2026-12-17T08:00:00.000Z', ended_at: '2026-12-17T10:00:00.000Z',
      duration_minutes: 120,
    });
    assert.equal(outageMain.status, 201);
    const outageCredits = outageMain.data.credits as Array<{ subscriber_id: string; invoice_id: string | null }>;
    assert.equal(outageCredits.length, 1);
    assert.equal(outageCredits[0].subscriber_id, subMain);
    const branchBInvoiceAfter = sqlite.prepare('SELECT balance_minor FROM isp_invoices WHERE business_id = ? AND id = ?')
      .get('biz_isp_branch', invoiceB) as { balance_minor: number };
    assert.equal(branchBInvoiceAfter.balance_minor, 432000);

    const utilMain = await staffCall('POST', '/api/v2/isp/utilisation', {
      branch_id: 'main', recorded_date: '2026-12-17', pop_node: 'Main-POP',
      capacity_mbps: 1000, peak_throughput_mbps: 500,
    });
    assert.equal(utilMain.status, 201);

    const policyMain = await apiCall(env, token, 'POST', '/api/v2/isp/policies', {
      branch_id: 'main', rule_key: 'DEFAULT_SLA_RESPONSE_MINS', value_int: 30,
    }, 'isp-main-policy');
    assert.equal(policyMain.status, 200);
    const branchBPolicyCount = (sqlite.prepare(`SELECT COUNT(*) AS count FROM isp_policy_rules
      WHERE business_id = ? AND branch_id = 'branch_b'`).get('biz_isp_branch') as { count: number }).count;
    assert.equal(branchBPolicyCount, 0);
  } finally {
    sqlite.close();
  }
});
