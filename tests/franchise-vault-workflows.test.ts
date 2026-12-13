import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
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
      const row = sqlite.prepare(sql).get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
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
            const rows = sqlite.prepare(st.sql).all(...(boundArgs(st.bound) as never[])) as Array<
              Record<string, unknown>
            >;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(boundArgs(st.bound) as never[])) as {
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

function boundArgs(bound: unknown[]): unknown[] {
  return bound;
}

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  const migDir = path.join(process.cwd(), 'migrations');
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
  }
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} HQ`,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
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

  const shopName = `${opts.username} HQ`;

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
       VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function callApi(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    token: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
    staffId?: string;
    staffRole?: string;
  }
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (opts.staffId) headers['x-staff-id'] = opts.staffId;
  if (opts.staffRole) headers['x-staff-role'] = opts.staffRole;
  if (opts.method === 'POST' || opts.method === 'PATCH') {
    headers['Content-Type'] = 'application/json';
  }
  const req = new Request(`https://worker.test${opts.path}`, {
    method: opts.method,
    headers,
    body: opts.method === 'GET' ? undefined : JSON.stringify(opts.body ?? {}),
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

test('Document & Contract Vault built on documents table with expiry reminders and tenant isolation', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_vlt_1', username: 'vault_owner', token: 'tok_vlt_1' });
  seedVendorTenant(sqlite, { uid: 'biz_vlt_2', username: 'other_owner', token: 'tok_vlt_2' });

  const uploadRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/vault-contracts',
    token: 'tok_vlt_1',
    idempotencyKey: 'vlt_up_1',
    body: {
      title: 'Westlands Franchise Lease Agreement',
      vault_category: 'FRANCHISE_AGREEMENT',
      counterparty_name: 'Rift Franchise Partners Ltd',
      contract_ref: 'FRN-CTR-2026-01',
      effective_date: '2026-01-01',
      expiry_date: '2026-12-20',
      reminder_days_before: 30,
      content_text: 'Master franchise agreement terms.',
    },
  });
  assert.equal(uploadRes.status, 200);
  const doc = uploadRes.json.document as Record<string, unknown>;
  assert.ok(doc?.id);
  assert.equal(doc.vault_category, 'FRANCHISE_AGREEMENT');
  assert.equal(doc.expiry_date, '2026-12-20');

  // Verify row is stored directly in `documents` table
  const dbRow = sqlite
    .prepare('SELECT id, business_id, vault_category, expiry_date FROM documents WHERE id = ?')
    .get(String(doc.id)) as Record<string, unknown>;
  assert.equal(dbRow.business_id, 'biz_vlt_1');
  assert.equal(dbRow.vault_category, 'FRANCHISE_AGREEMENT');

  // Run expiry check as of 2026-12-01 (19 days before 2026-12-20 -> within 30-day window)
  const remCheck = await callApi(env, {
    method: 'POST',
    path: '/api/v2/vault-contracts/check-expiry',
    token: 'tok_vlt_1',
    idempotencyKey: 'vlt_chk_1',
    body: { as_of_date: '2026-12-01' },
  });
  assert.equal(remCheck.status, 200);
  assert.equal(remCheck.json.reminders_generated, 1);
  const reminders = remCheck.json.reminders as Array<Record<string, unknown>>;
  assert.equal(reminders[0].days_remaining, 19);

  // Acknowledge reminder
  const ackRes = await callApi(env, {
    method: 'POST',
    path: `/api/v2/vault-contracts/reminders/${reminders[0].id}/ack`,
    token: 'tok_vlt_1',
    idempotencyKey: 'vlt_ack_1',
    body: { status: 'ACKNOWLEDGED' },
  });
  assert.equal(ackRes.status, 200);
  assert.equal(ackRes.json.status, 'ACKNOWLEDGED');

  // Cross-tenant isolation check
  const crossGet = await callApi(env, {
    method: 'GET',
    path: '/api/v2/vault-contracts?business_id=biz_vlt_1',
    token: 'tok_vlt_2',
  });
  assert.equal(crossGet.status, 403);
});

test('Generic table-driven workflow engine integrates with Prompt 8 approvals inbox and escalates after SLA days', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_wf_1', username: 'wf_owner', token: 'tok_wf_1' });
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run('stf_req_1', 'biz_wf_1', 'Requester Cashier', 'cashier', new Date().toISOString());
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run('stf_mgr_1', 'biz_wf_1', 'Workflow Manager', 'manager', new Date().toISOString());

  // Configure custom 2-step workflow purely in tables (no code change)
  const defRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/workflows/definitions',
    token: 'tok_wf_1',
    idempotencyKey: 'wf_def_custom_1',
    body: {
      workflow_code: 'VENDOR_ONBOARDING_FLOW',
      name: 'Vendor Onboarding Sign-Off',
      entity_type: 'vendor_onboarding',
      action_type: 'VENDOR_ACTIVATE',
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
      steps: [
        {
          step_no: 1,
          step_name: 'Finance Compliance Check',
          approver_type: 'ROLE',
          approver_role: 'accountant',
          escalate_after_days: 2,
          escalate_to_role: 'manager',
        },
        {
          step_no: 2,
          step_name: 'Owner Final Approval',
          approver_type: 'ROLE',
          approver_role: 'owner',
          escalate_after_days: 5,
          escalate_to_role: 'admin',
        },
      ],
    },
  });
  assert.equal(defRes.status, 200);

  // Staff member ('requester_cashier') starts workflow instance
  const startRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/workflows/instances',
    token: 'tok_wf_1',
    staffId: 'stf_req_1',
    staffRole: 'cashier',
    idempotencyKey: 'wf_inst_1',
    body: {
      workflow_code: 'VENDOR_ONBOARDING_FLOW',
      entity_type: 'vendor_onboarding',
      entity_id: 'sup_kenya_01',
      action_type: 'VENDOR_ACTIVATE',
      summary: 'Activate Nairobi Dairy Suppliers',
      amount_minor: 2500000,
      now_iso: '2026-12-01T08:00:00.000Z',
    },
  });
  assert.equal(startRes.status, 200);
  const inst = startRes.json.instance as Record<string, unknown>;
  const step1Apr = startRes.json.approval as Record<string, unknown>;
  assert.equal(inst.current_step_no, 1);
  assert.equal(step1Apr.assigned_role, 'accountant');

  // Verify Prompt 8 approvals inbox lists Step 1
  const inboxRes = await callApi(env, {
    method: 'GET',
    path: '/api/v2/business/approvals?status=PENDING',
    token: 'tok_wf_1',
  });
  assert.equal(inboxRes.status, 200);
  const approvals = inboxRes.json.approvals as Array<Record<string, unknown>>;
  assert.ok(approvals.some((a) => a.id === step1Apr.id && a.assigned_role === 'accountant'));

  // Escalate after 3 days (> 2-day SLA) -> reassigns Step 1 to 'manager'
  const escRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/workflows/escalate-due',
    token: 'tok_wf_1',
    idempotencyKey: 'wf_esc_1',
    body: { as_of_iso: '2026-12-04T09:00:00.000Z' },
  });
  assert.equal(escRes.status, 200);
  assert.equal(escRes.json.escalated_count, 1);
  const escList = escRes.json.escalated as Array<Record<string, unknown>>;
  assert.equal(escList[0].assigned_role, 'manager');
  assert.equal(escList[0].escalation_level, 1);

  // Manager approves Step 1 via Prompt 8 inbox decide route -> advances to Step 2 ('owner')
  const dec1Res = await callApi(env, {
    method: 'POST',
    path: `/api/v2/business/approvals/${step1Apr.id}/decide`,
    token: 'tok_wf_1',
    staffId: 'stf_mgr_1',
    staffRole: 'manager',
    idempotencyKey: 'wf_dec_1',
    body: { decision: 'APPROVE', note: 'Compliance docs verified' },
  });
  assert.equal(dec1Res.status, 200);
  const step2Apr = dec1Res.json.next_approval as Record<string, unknown>;
  assert.ok(step2Apr?.id);
  assert.equal(step2Apr.workflow_step_no, 2);
  assert.equal(step2Apr.assigned_role, 'owner');

  // Owner approves Step 2 via Prompt 8 inbox -> completes workflow APPROVED
  const dec2Res = await callApi(env, {
    method: 'POST',
    path: `/api/v2/business/approvals/${step2Apr.id}/decide`,
    token: 'tok_wf_1',
    idempotencyKey: 'wf_dec_2',
    body: { decision: 'APPROVE', note: 'Approved for onboarding' },
  });
  assert.equal(dec2Res.status, 200);
  const finalInst = dec2Res.json.workflow_instance as Record<string, unknown>;
  assert.equal(finalInst.status, 'APPROVED');
});

test('Franchise management: effective-dated royalty schedules, workflow-gated invoice issuance, balanced GL journals & consolidated report', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_frn_1', username: 'franchisor_hq', token: 'tok_frn_1' });
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run('stf_ops_1', 'biz_frn_1', 'Ops Manager', 'manager', new Date().toISOString());
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run('stf_acc_1', 'biz_frn_1', 'Franchise Accountant', 'accountant', new Date().toISOString());

  // Seed default overview first
  const ovRes = await callApi(env, {
    method: 'GET',
    path: '/api/v2/franchise/overview',
    token: 'tok_frn_1',
  });
  assert.equal(ovRes.status, 200);
  const networks = ovRes.json.networks as Array<Record<string, unknown>>;
  const networkId = String(networks[0].id);

  // Seeded default schedules are NEEDS_VERIFICATION and 0 bps
  const seededSchedules = ovRes.json.schedules as Array<Record<string, unknown>>;
  assert.ok(seededSchedules.every((s) => s.verification_status === 'NEEDS_VERIFICATION'));

  // Configure verified effective-dated royalty (6% = 600 bps) & marketing fund (2% = 200 bps)
  const sched1 = await callApi(env, {
    method: 'POST',
    path: '/api/v2/franchise/fee-schedules',
    token: 'tok_frn_1',
    idempotencyKey: 'fsched_1',
    body: {
      id: `fsched_roy_biz_frn_1`,
      network_id: networkId,
      schedule_code: 'ROYALTY_STD',
      name: 'Standard Franchise Royalty (6%)',
      fee_type: 'ROYALTY_PCT_REVENUE',
      rate_bps: 600,
      tax_ty_cd: 'B',
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
    },
  });
  assert.equal(sched1.status, 200);

  const sched2 = await callApi(env, {
    method: 'POST',
    path: '/api/v2/franchise/fee-schedules',
    token: 'tok_frn_1',
    idempotencyKey: 'fsched_2',
    body: {
      id: `fsched_mkt_biz_frn_1`,
      network_id: networkId,
      schedule_code: 'MKT_FUND',
      name: 'National Marketing Fund (2%)',
      fee_type: 'MARKETING_FUND_PCT',
      rate_bps: 200,
      tax_ty_cd: 'B',
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
    },
  });
  assert.equal(sched2.status, 200);

  // Add Franchisee
  const frRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/franchise/franchisees',
    token: 'tok_frn_1',
    idempotencyKey: 'frn_add_1',
    body: {
      network_id: networkId,
      franchisee_code: 'MSA-CBD-01',
      franchisee_name: 'Mombasa CBD Franchise Outlet',
      territory: 'Mombasa CBD',
    },
  });
  assert.equal(frRes.status, 200);
  const franchisee = frRes.json.franchisee as Record<string, unknown>;

  // Staff generates royalty invoice routed via 2-step workflow (FRANCHISE_INVOICE_RELEASE)
  // Reported sales: KES 1,000,000.00 = 100,000,000 minor
  // Royalty 6% = 6,000,000 minor; Marketing 2% = 2,000,000 minor; Subtotal = 8,000,000 minor
  // Tax B (16% = 1600 bps from DB tax_rate_rules) = 1,280,000 minor -> Total = 9,280,000 minor
  const genRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/franchise/invoices/generate',
    token: 'tok_frn_1',
    staffId: 'stf_ops_1',
    staffRole: 'manager',
    idempotencyKey: 'finv_gen_1',
    body: {
      franchisee_id: franchisee.id,
      period_ym: '2026-12',
      invoice_date: '2026-12-08',
      reported_sales_minor: 100_000_000,
      submit_for_approval: true,
    },
  });
  assert.equal(genRes.status, 200);
  const inv = genRes.json.invoice as Record<string, unknown>;
  assert.equal(inv.subtotal_minor, 8_000_000);
  assert.equal(inv.tax_minor, 1_280_000);
  assert.equal(inv.total_minor, 9_280_000);
  assert.equal(inv.status, 'PENDING_APPROVAL');

  // Issuing before workflow approval finishes must be blocked
  const blockedIssue = await callApi(env, {
    method: 'POST',
    path: `/api/v2/franchise/invoices/${inv.id}/issue`,
    token: 'tok_frn_1',
    idempotencyKey: 'fiss_block_1',
  });
  assert.equal(blockedIssue.status, 409);

  // Approve Step 1 (accountant) and Step 2 (owner) via Prompt 8 inbox
  const wfData = genRes.json.workflow as { approval: { id: string } };
  const apr1Decide = await callApi(env, {
    method: 'POST',
    path: `/api/v2/business/approvals/${wfData.approval.id}/decide`,
    token: 'tok_frn_1',
    staffId: 'stf_acc_1',
    staffRole: 'accountant',
    idempotencyKey: 'fapr_1',
    body: { decision: 'APPROVE' },
  });
  assert.equal(apr1Decide.status, 200);
  const step2Apr = apr1Decide.json.next_approval as { id: string };

  const apr2Decide = await callApi(env, {
    method: 'POST',
    path: `/api/v2/business/approvals/${step2Apr.id}/decide`,
    token: 'tok_frn_1',
    idempotencyKey: 'fapr_2',
    body: { decision: 'APPROVE' },
  });
  assert.equal(apr2Decide.status, 200);

  // Now issue invoice -> posts balanced journal in minor units via erpAccounting
  const issueRes = await callApi(env, {
    method: 'POST',
    path: `/api/v2/franchise/invoices/${inv.id}/issue`,
    token: 'tok_frn_1',
    idempotencyKey: 'fiss_ok_1',
  });
  assert.equal(issueRes.status, 200);
  const issueJournalId = String(issueRes.json.journal_id);
  const jeRow = sqlite
    .prepare('SELECT total_debit_minor, total_credit_minor, source_type FROM journal_entries WHERE id = ?')
    .get(issueJournalId) as Record<string, unknown>;
  assert.equal(jeRow.source_type, 'FRANCHISE_ROYALTY');
  assert.equal(jeRow.total_debit_minor, 9_280_000);
  assert.equal(jeRow.total_credit_minor, 9_280_000);

  // Idempotency replay check on issue
  const issueReplay = await callApi(env, {
    method: 'POST',
    path: `/api/v2/franchise/invoices/${inv.id}/issue`,
    token: 'tok_frn_1',
    idempotencyKey: 'fiss_ok_1',
  });
  assert.equal(issueReplay.status, 200);
  assert.equal(issueReplay.json.idempotent_replay, true);

  // Settle invoice via bank_transfer -> posts balanced settlement journal
  const payRes = await callApi(env, {
    method: 'POST',
    path: `/api/v2/franchise/invoices/${inv.id}/pay`,
    token: 'tok_frn_1',
    idempotencyKey: 'fpay_1',
    body: { payment_method: 'bank_transfer', payment_reference: 'EFT-99012', paid_date: '2026-12-08' },
  });
  assert.equal(payRes.status, 200);
  assert.equal((payRes.json.invoice as Record<string, unknown>).status, 'PAID');
  const payJe = sqlite
    .prepare('SELECT total_debit_minor, total_credit_minor FROM journal_entries WHERE id = ?')
    .get(String(payRes.json.journal_id)) as Record<string, unknown>;
  assert.equal(payJe.total_debit_minor, 9_280_000);
  assert.equal(payJe.total_credit_minor, 9_280_000);

  // Consolidated franchise report
  const repRes = await callApi(env, {
    method: 'GET',
    path: '/api/v2/franchise/reports/consolidated?period_ym=2026-12&as_of_date=2026-12-08',
    token: 'tok_frn_1',
  });
  assert.equal(repRes.status, 200);
  const report = repRes.json.report as {
    totals: Record<string, number>;
    by_franchisee: Array<Record<string, unknown>>;
  };
  assert.equal(report.totals.reported_sales_minor, 100_000_000);
  assert.equal(report.totals.billed_total_minor, 9_280_000);
  assert.equal(report.totals.collected_minor, 9_280_000);
  assert.equal(report.totals.outstanding_minor, 0);
  assert.equal(report.totals.collection_rate_bps, 10_000);
});
