import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { signHotspotWebhookPayload } from '../src/shared/isp/engine.ts';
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
  const { sqlite, env } = createMigratedTestEnv();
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
  const relRes = await apiCall(env, tokenA, 'POST', '/api/v2/isp/deferred/release', {
    as_of_date: '2026-06-15',
    schedule_id: schedId,
  });
  assert.equal(relRes.status, 200);
  assert.equal(relRes.data.released_lines_count, 2);
  assert.equal(relRes.data.released_minor, 288_000);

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
