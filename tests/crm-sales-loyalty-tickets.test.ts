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
            const info = sqlite.prepare(st.sql).run(...(boundOrEmpty(st.bound) as never[])) as { changes?: number };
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
  const shopName = `${opts.username} Traders`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Nairobi CBD',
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
       VALUES (?, ?, ?, ?, 'retail_duka', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function apiJson(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  urlPath: string,
  init?: {
    method?: string;
    body?: unknown;
    idempotencyKey?: string;
    extraHeaders?: Record<string, string>;
  }
) {
  const method = init?.method || 'GET';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.idempotencyKey ? { 'Idempotency-Key': init.idempotencyKey } : {}),
    ...(init?.extraHeaders || {}),
  };
  const res = await workerApp.fetch(
    new Request(`https://example.workers.dev${urlPath}`, {
      method,
      headers,
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
    env
  );
  const data = (await res.json()) as Record<string, any>;
  return { status: res.status, data };
}

function assertJournalBalanced(sqlite: DatabaseSync, businessId: string, journalId: string) {
  const row = sqlite
    .prepare(
      `SELECT SUM(debit_minor) AS dr, SUM(credit_minor) AS cr, COUNT(*) AS cnt
       FROM journal_lines
       WHERE business_id = ? AND journal_id = ?`
    )
    .get(businessId, journalId) as { dr: number; cr: number; cnt: number } | undefined;
  assert.ok(row && row.cnt >= 2, `Expected >=2 journal lines for ${journalId}`);
  assert.ok(row.dr > 0, `Expected positive debits for ${journalId}`);
  assert.equal(row.dr, row.cr, `Journal ${journalId} out of balance: dr=${row.dr}, cr=${row.cr}`);
  return row;
}

test('CRM, quotes/orders->AR invoices, contracts, loyalty, gift cards, layaway/deposits, support SLAs & Customer 360', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_crm_a', username: 'owner_a', token: 'tok_crm_a' });
  seedVendorTenant(sqlite, { uid: 'biz_crm_b', username: 'owner_b', token: 'tok_crm_b' });

  // 1. Rules default seeding carries NEEDS_VERIFICATION
  const polRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/rules');
  assert.equal(polRes.status, 200);
  assert.ok(Array.isArray(polRes.data.rules) && polRes.data.rules.length >= 5);
  assert.ok(polRes.data.rules.every((r: any) => r.verification_status === 'NEEDS_VERIFICATION'));

  const loyRuleRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/loyalty/rules');
  assert.equal(loyRuleRes.status, 200);
  assert.equal(loyRuleRes.data.rules[0].verification_status, 'NEEDS_VERIFICATION');

  const slaRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/tickets/sla-policies');
  assert.equal(slaRes.status, 200);
  assert.equal(slaRes.data.policies.length, 4);
  assert.ok(slaRes.data.policies.every((p: any) => p.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Leads & Opportunities -> Convert Lead to AR Customer + Opportunity
  const leadCreate = await apiJson(env, 'tok_crm_a', '/api/v2/crm/leads', {
    method: 'POST',
    idempotencyKey: 'k_lead_1',
    body: {
      name: 'Wanjiku Kamau',
      company: 'Kibo Groceries Ltd',
      phone: '+254712345678',
      email: 'wanjiku@kibogroceries.co.ke',
      expected_value_minor: 5800000,
    },
  });
  assert.equal(leadCreate.status, 201);
  const leadId = leadCreate.data.lead.id as string;

  const leadStage = await apiJson(env, 'tok_crm_a', `/api/v2/crm/leads/${leadId}/stage`, {
    method: 'POST',
    idempotencyKey: 'k_lead_stage_1',
    body: { stage: 'QUALIFIED' },
  });
  assert.equal(leadStage.status, 200);
  assert.equal(leadStage.data.lead.stage, 'QUALIFIED');

  const convCust = await apiJson(env, 'tok_crm_a', `/api/v2/crm/leads/${leadId}/convert-customer`, {
    method: 'POST',
    idempotencyKey: 'k_lead_conv_1',
    body: {
      credit_limit_minor: 10000000,
      payment_terms_days: 30,
      create_opportunity: true,
      opportunity_title: 'Annual Dry Goods Supply',
    },
  });
  assert.equal(convCust.status, 201);
  const customerId = convCust.data.customer.id as string;
  const oppId = convCust.data.opportunity.id as string;
  assert.ok(customerId);
  assert.ok(oppId);

  // 3. Quotation -> Convert to Sales Order -> Convert to AR Invoice (+ Idempotency Replay)
  const quoteRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/quotations', {
    method: 'POST',
    idempotencyKey: 'k_quote_1',
    body: {
      customer_id: customerId,
      opportunity_id: oppId,
      quote_date: '2026-12-01',
      status: 'SENT',
      lines: [
        {
          description: 'Maize Flour 2kg Bale',
          qty: 10,
          unit_price_minor: 200000, // 2,000 KES VAT-inclusive -> 20,000 KES total = 2,000,000 minor
          tax_ty_cd: 'B',
          tax_inclusive: true,
        },
      ],
    },
  });
  assert.equal(quoteRes.status, 201);
  const quoteId = quoteRes.data.quotation.id as string;
  assert.equal(quoteRes.data.quotation.total_minor, 2000000);

  const ordConvRes = await apiJson(env, 'tok_crm_a', `/api/v2/crm/quotations/${quoteId}/convert-order`, {
    method: 'POST',
    idempotencyKey: 'k_q_to_ord_1',
    body: { order_date: '2026-12-02' },
  });
  assert.equal(ordConvRes.status, 201);
  const orderId = ordConvRes.data.order.id as string;

  const invConvRes = await apiJson(env, 'tok_crm_a', `/api/v2/crm/orders/${orderId}/convert-invoice`, {
    method: 'POST',
    idempotencyKey: 'k_ord_to_inv_1',
    body: { invoice_date: '2026-12-03' },
  });
  assert.equal(invConvRes.status, 201);
  const quoteInvoiceId = invConvRes.data.invoice.id as string;
  assert.equal(invConvRes.data.invoice.source_kind, 'AR_INVOICE');
  assert.equal(invConvRes.data.invoice.total_minor, 2000000);
  assertJournalBalanced(sqlite, 'biz_crm_a', invConvRes.data.journal_id);

  // Idempotent replay check
  const invConvReplay = await apiJson(env, 'tok_crm_a', `/api/v2/crm/orders/${orderId}/convert-invoice`, {
    method: 'POST',
    idempotencyKey: 'k_ord_to_inv_1',
    body: { invoice_date: '2026-12-03' },
  });
  assert.equal(invConvReplay.status, 200);
  assert.equal(invConvReplay.data.idempotent_replay, true);
  assert.equal(invConvReplay.data.invoice.id, quoteInvoiceId);

  // 4. Customer Contract -> Schedule Billing -> Renewal
  const ctrRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/contracts', {
    method: 'POST',
    idempotencyKey: 'k_ctr_1',
    body: {
      customer_id: customerId,
      title: 'Cold Chain Maintenance SLA',
      start_date: '2026-01-01',
      end_date: '2026-12-31',
      billing_frequency: 'QUARTERLY',
      total_value_minor: 1200000,
    },
  });
  assert.equal(ctrRes.status, 201);
  const contractId = ctrRes.data.contract.id as string;
  assert.equal(ctrRes.data.contract.schedules.length, 4);
  const firstScheduleId = ctrRes.data.contract.schedules[0].id as string;

  const billSchRes = await apiJson(
    env,
    'tok_crm_a',
    `/api/v2/crm/contracts/${contractId}/schedules/${firstScheduleId}/invoice`,
    {
      method: 'POST',
      idempotencyKey: 'k_ctr_bill_1',
      body: { invoice_date: '2026-01-05' },
    }
  );
  assert.equal(billSchRes.status, 201);
  assert.equal(billSchRes.data.invoice.total_minor, 300000);
  assertJournalBalanced(sqlite, 'biz_crm_a', billSchRes.data.journal_id);

  const renewRes = await apiJson(env, 'tok_crm_a', `/api/v2/crm/contracts/${contractId}/renew`, {
    method: 'POST',
    idempotencyKey: 'k_ctr_renew_1',
    body: { term_months: 12, total_value_minor: 1200000 },
  });
  assert.equal(renewRes.status, 200);
  assert.equal(renewRes.data.added_schedules.length, 4);
  assert.equal(renewRes.data.contract.total_value_minor, 2400000);

  // 5. Loyalty Earn & Redeem onto open AR Invoice
  const earnRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/loyalty/earn', {
    method: 'POST',
    idempotencyKey: 'k_loy_earn_1',
    body: {
      customer_id: customerId,
      spend_minor: 2000000, // default 1 pt per 10,000 minor -> 200 pts * 100 minor = 20,000 minor
      entry_date: '2026-12-03',
    },
  });
  assert.equal(earnRes.status, 201);
  assert.equal(earnRes.data.account.points_balance, 200);
  assertJournalBalanced(sqlite, 'biz_crm_a', earnRes.data.journal_id);

  const redeemLoyRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/loyalty/redeem', {
    method: 'POST',
    idempotencyKey: 'k_loy_red_1',
    body: {
      customer_id: customerId,
      points: 100, // 10,000 minor off quoteInvoiceId
      invoice_id: quoteInvoiceId,
      entry_date: '2026-12-04',
    },
  });
  assert.equal(redeemLoyRes.status, 201);
  assert.equal(redeemLoyRes.data.account.points_balance, 100);
  assert.equal(redeemLoyRes.data.invoice.paid_minor, 10000);
  assert.equal(redeemLoyRes.data.invoice.balance_minor, 1990000);
  assertJournalBalanced(sqlite, 'biz_crm_a', redeemLoyRes.data.journal_id);

  // 6. Gift Cards: Issue, Topup, Direct Tax-Split Redeem + Invoice Settlement Redeem
  const gcIssueRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/gift-cards', {
    method: 'POST',
    idempotencyKey: 'k_gc_iss_1',
    body: {
      customer_id: customerId,
      initial_balance_minor: 500000,
      issued_date: '2026-12-04',
      payment_method: 'mpesa',
    },
  });
  assert.equal(gcIssueRes.status, 201);
  const giftCardId = gcIssueRes.data.gift_card.id as string;
  assertJournalBalanced(sqlite, 'biz_crm_a', gcIssueRes.data.journal_id);

  const gcTopupRes = await apiJson(env, 'tok_crm_a', `/api/v2/crm/gift-cards/${giftCardId}/topup`, {
    method: 'POST',
    idempotencyKey: 'k_gc_top_1',
    body: { amount_minor: 100000, entry_date: '2026-12-04', payment_method: 'cash' },
  });
  assert.equal(gcTopupRes.status, 201);
  assert.equal(gcTopupRes.data.gift_card.current_balance_minor, 600000);
  assertJournalBalanced(sqlite, 'biz_crm_a', gcTopupRes.data.journal_id);

  const gcDirectRedeem = await apiJson(env, 'tok_crm_a', `/api/v2/crm/gift-cards/${giftCardId}/redeem`, {
    method: 'POST',
    idempotencyKey: 'k_gc_red_direct_1',
    body: { amount_minor: 116000, tax_ty_cd: 'B', entry_date: '2026-12-04' },
  });
  assert.equal(gcDirectRedeem.status, 201);
  assert.equal(gcDirectRedeem.data.gift_card.current_balance_minor, 484000);
  const directLines = assertJournalBalanced(sqlite, 'biz_crm_a', gcDirectRedeem.data.journal_id);
  assert.equal(directLines.cnt, 3, 'Direct gift card sale posts DR 2320, CR 4010, CR 2100 VAT');

  const gcInvRedeem = await apiJson(env, 'tok_crm_a', `/api/v2/crm/gift-cards/${giftCardId}/redeem`, {
    method: 'POST',
    idempotencyKey: 'k_gc_red_inv_1',
    body: { amount_minor: 200000, invoice_id: quoteInvoiceId, entry_date: '2026-12-04' },
  });
  assert.equal(gcInvRedeem.status, 201);
  assert.equal(gcInvRedeem.data.invoice.balance_minor, 1790000);
  assertJournalBalanced(sqlite, 'biz_crm_a', gcInvRedeem.data.journal_id);

  // 7. Layaway & Customer Deposits (Min deposit validation, Installment, Complete -> Invoice + Auto Apply, Standalone Deposit + Refund)
  const badLayaway = await apiJson(env, 'tok_crm_a', '/api/v2/crm/layaways', {
    method: 'POST',
    idempotencyKey: 'k_lay_bad_1',
    body: {
      customer_id: customerId,
      total_minor: 1000000,
      initial_deposit_minor: 50000, // 5% < 20% default min
      start_date: '2026-12-01',
      due_date: '2026-12-30',
    },
  });
  assert.equal(badLayaway.status, 400);
  assert.equal(badLayaway.data.error?.code, 'BELOW_MIN_DEPOSIT');

  const layRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/layaways', {
    method: 'POST',
    idempotencyKey: 'k_lay_ok_1',
    body: {
      customer_id: customerId,
      total_minor: 1000000,
      initial_deposit_minor: 400000,
      start_date: '2026-12-01',
      due_date: '2026-12-30',
    },
  });
  assert.equal(layRes.status, 201);
  const layawayId = layRes.data.layaway.id as string;
  assert.equal(layRes.data.layaway.balance_minor, 600000);
  assertJournalBalanced(sqlite, 'biz_crm_a', layRes.data.journal_id);

  const layPayRes = await apiJson(env, 'tok_crm_a', `/api/v2/crm/layaways/${layawayId}/payments`, {
    method: 'POST',
    idempotencyKey: 'k_lay_pay_1',
    body: { amount_minor: 600000, deposit_date: '2026-12-05', payment_method: 'mpesa' },
  });
  assert.equal(layPayRes.status, 201);
  assert.equal(layPayRes.data.layaway.balance_minor, 0);
  assertJournalBalanced(sqlite, 'biz_crm_a', layPayRes.data.journal_id);

  const layCompRes = await apiJson(env, 'tok_crm_a', `/api/v2/crm/layaways/${layawayId}/complete`, {
    method: 'POST',
    idempotencyKey: 'k_lay_comp_1',
    body: { invoice_date: '2026-12-05' },
  });
  assert.equal(layCompRes.status, 201);
  assert.equal(layCompRes.data.layaway.status, 'COMPLETED');
  assert.equal(layCompRes.data.invoice.status, 'PAID');
  assert.equal(layCompRes.data.invoice.balance_minor, 0);
  assertJournalBalanced(sqlite, 'biz_crm_a', layCompRes.data.invoice_journal_id);
  for (const jId of layCompRes.data.apply_journal_ids as string[]) {
    assertJournalBalanced(sqlite, 'biz_crm_a', jId);
  }

  // Standalone deposit -> Refund with fee
  const depRes = await apiJson(env, 'tok_crm_a', '/api/v2/crm/deposits', {
    method: 'POST',
    idempotencyKey: 'k_dep_1',
    body: { customer_id: customerId, amount_minor: 250000, deposit_date: '2026-12-05' },
  });
  assert.equal(depRes.status, 201);
  const depositId = depRes.data.deposit.id as string;
  assertJournalBalanced(sqlite, 'biz_crm_a', depRes.data.journal_id);

  const depRefundRes = await apiJson(env, 'tok_crm_a', `/api/v2/crm/deposits/${depositId}/refund`, {
    method: 'POST',
    idempotencyKey: 'k_dep_ref_1',
    body: { refund_date: '2026-12-06', forfeit_fee_minor: 25000 },
  });
  assert.equal(depRefundRes.status, 200);
  assert.equal(depRefundRes.data.refunded_cash_minor, 225000);
  assert.equal(depRefundRes.data.deposit.status, 'REFUNDED');
  assertJournalBalanced(sqlite, 'biz_crm_a', depRefundRes.data.journal_id);

  // 8. Support Tickets, SLAs, Assignment, Respond & Resolve with Breach Tracking
  const tktCreate = await apiJson(env, 'tok_crm_a', '/api/v2/crm/tickets', {
    method: 'POST',
    idempotencyKey: 'k_tkt_1',
    body: {
      customer_id: customerId,
      subject: 'Cold storage delivery delay',
      priority: 'URGENT', // default SLA: 15 min response, 240 min resolution
      created_at: '2026-12-05T08:00:00.000Z',
    },
  });
  assert.equal(tktCreate.status, 201);
  const ticketId = tktCreate.data.ticket.id as string;
  assert.equal(tktCreate.data.ticket.first_response_due_at, '2026-12-05T08:15:00.000Z');
  assert.equal(tktCreate.data.ticket.resolution_due_at, '2026-12-05T12:00:00.000Z');

  const tktAssign = await apiJson(env, 'tok_crm_a', `/api/v2/crm/tickets/${ticketId}/assign`, {
    method: 'POST',
    idempotencyKey: 'k_tkt_assign_1',
    body: { assigned_to_uid: 'staff_grace', assigned_to_name: 'Grace Wambui' },
  });
  assert.equal(tktAssign.status, 200);
  assert.equal(tktAssign.data.ticket.status, 'IN_PROGRESS');

  // Respond at 08:25 (past 08:15 due -> response breach = 1)
  const tktRespond = await apiJson(env, 'tok_crm_a', `/api/v2/crm/tickets/${ticketId}/respond`, {
    method: 'POST',
    idempotencyKey: 'k_tkt_resp_1',
    body: {
      body: 'Driver dispatched and en route.',
      responded_at: '2026-12-05T08:25:00.000Z',
    },
  });
  assert.equal(tktRespond.status, 201);
  assert.equal(tktRespond.data.ticket.sla_response_breached, 1);

  // Resolve at 09:40 (before 10:00 due -> resolution breach = 0)
  const tktResolve = await apiJson(env, 'tok_crm_a', `/api/v2/crm/tickets/${ticketId}/resolve`, {
    method: 'POST',
    idempotencyKey: 'k_tkt_res_1',
    body: {
      resolution_summary: 'Delivered in good condition',
      resolved_at: '2026-12-05T09:40:00.000Z',
    },
  });
  assert.equal(tktResolve.status, 200);
  assert.equal(tktResolve.data.ticket.status, 'RESOLVED');
  assert.equal(tktResolve.data.ticket.sla_response_breached, 1);
  assert.equal(tktResolve.data.ticket.sla_resolution_breached, 0);

  // 9. Customer 360 Profile aggregates all modules
  const profRes = await apiJson(env, 'tok_crm_a', `/api/v2/crm/customers/${customerId}/profile`);
  assert.equal(profRes.status, 200);
  const profile = profRes.data.profile;
  assert.equal(profile.customer.id, customerId);
  assert.equal(profile.summary.loyalty_points_balance, 100);
  assert.equal(profile.summary.active_gift_card_balance_minor, 284000);
  assert.equal(profile.summary.active_contracts_count, 1);
  assert.ok(profile.timeline.length >= 10, 'Customer 360 timeline should aggregate cross-module events');

  // 10. Cross-tenant isolation: Tenant B cannot read Tenant A records or pass business_id override
  const crossTenantOverride = await apiJson(
    env,
    'tok_crm_b',
    `/api/v2/crm/customers/${customerId}/profile?business_id=biz_crm_a`
  );
  assert.equal(crossTenantOverride.status, 403);

  const crossTenantRead = await apiJson(env, 'tok_crm_b', `/api/v2/crm/tickets/${ticketId}`);
  assert.equal(crossTenantRead.status, 404);

  // 11. Loyalty Rule Ownership & max_redeem_bps=0 Enforcement
  const aRuleId = loyRuleRes.data.rules[0].id as string;
  const crossTenantRuleOverwrite = await apiJson(env, 'tok_crm_b', '/api/v2/crm/loyalty/rules', {
    method: 'POST',
    idempotencyKey: 'k_loy_rule_hijack',
    body: {
      id: aRuleId,
      rule_name: 'Hijacked Rule',
      earn_points_per_unit: 99,
      earn_unit_minor: 100,
    },
  });
  assert.equal(crossTenantRuleOverwrite.status, 403);

  const zeroCapRule = await apiJson(env, 'tok_crm_a', '/api/v2/crm/loyalty/rules', {
    method: 'POST',
    idempotencyKey: 'k_loy_rule_zero_cap',
    body: {
      id: aRuleId,
      rule_name: 'Zero Cap Verification Rule',
      earn_points_per_unit: 1,
      earn_unit_minor: 10000,
      redeem_minor_per_point: 100,
      min_redeem_points: 1,
      max_redeem_bps: 0,
      points_expiry_days: 365,
      effective_from: '2025-01-01',
    },
  });
  assert.equal(zeroCapRule.status, 201);

  const blockedZeroCapRedeem = await apiJson(env, 'tok_crm_a', '/api/v2/crm/loyalty/redeem', {
    method: 'POST',
    idempotencyKey: 'k_loy_red_zero_cap',
    body: {
      customer_id: customerId,
      points: 10,
      invoice_id: quoteInvoiceId,
      entry_date: '2026-12-04',
    },
  });
  assert.equal(blockedZeroCapRedeem.status, 409);
  assert.equal(blockedZeroCapRedeem.data.error?.code, 'EXCEEDS_LOYALTY_CAP');
});

test('Cashier can add and enroll a new loyalty customer and earn points via POS sales & commerce orders', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_loy_a', username: 'loy_shop_a', token: 'tok_loy_a' });
  seedVendorTenant(sqlite, { uid: 'biz_loy_b', username: 'loy_shop_b', token: 'tok_loy_b' });

  const nowIso = new Date().toISOString();
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const seedPayloadWithSku = (bizUid: string) =>
    JSON.stringify({
      skus: [
        {
          id: `sku_${bizUid}_1`,
          name: 'Cooking Oil 1L',
          category: 'Shopping',
          unit: 'bottle',
          cost_price: 180,
          sell_price: 250,
          units_remaining: 50,
          reorder_level: 5,
          published: true,
          tax_ty_cd: 'B',
          updated: nowIso,
        },
      ],
      sales: [],
      restocks: [],
      dispatches: [],
      subscription_tier: 'enterprise',
      subscription_billing: 'monthly',
      subscription_paid_until: paidUntil,
      etims_config: {
        mode: 'disabled',
        tax_regime: 'vat_registered',
        tin: '',
        bhf_id: '00',
        dvc_srl_no: '',
        env: 'sandbox',
        has_cmc_key: false,
        vscu_endpoint_url: 'http://127.0.0.1:8088',
        default_tax_ty_cd: 'B',
        prices_tax_inclusive: true,
        catering_or_levy_pct: 0,
        auto_fiscalize_pos: false,
        last_invc_no: 0,
        last_synced_at: null,
      },
    });
  sqlite
    .prepare('UPDATE vendor_states SET payload = ? WHERE uid = ?')
    .run(seedPayloadWithSku('biz_loy_a'), 'biz_loy_a');
  sqlite
    .prepare('UPDATE vendor_states SET payload = ? WHERE uid = ?')
    .run(seedPayloadWithSku('biz_loy_b'), 'biz_loy_b');

  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run('staff_cashier_1', 'biz_loy_a', 'Cashier Loyalty', 'cashier', new Date().toISOString());

  const cashierHeaders = {
    'x-staff-id': 'staff_cashier_1',
    'x-staff-role': 'cashier',
  };

  // 1. Validation: missing name & customer_id returns 400 MISSING_NAME
  const missingNameRes = await apiJson(env, 'tok_loy_a', '/api/v2/crm/loyalty/enroll', {
    method: 'POST',
    idempotencyKey: 'k_cashier_enroll_bad',
    extraHeaders: cashierHeaders,
    body: { phone: '0722111222' },
  });
  assert.equal(missingNameRes.status, 400);
  assert.equal(missingNameRes.data.error?.code, 'MISSING_NAME');

  // 2. Cashier enrolls a brand-new loyalty customer (credit_limit_minor must be forced to 0 for cashier)
  const enrollRes = await apiJson(env, 'tok_loy_a', '/api/v2/crm/loyalty/enroll', {
    method: 'POST',
    idempotencyKey: 'k_cashier_enroll_1',
    extraHeaders: cashierHeaders,
    body: {
      name: 'Amina Otieno',
      phone: '0722111222',
      email: 'amina@example.com',
      credit_limit_minor: 5000000,
    },
  });
  assert.equal(enrollRes.status, 201);
  assert.equal(enrollRes.data.ok, true);
  assert.equal(enrollRes.data.customer_created, true);
  assert.equal(enrollRes.data.already_enrolled, false);
  assert.equal(enrollRes.data.customer.name, 'Amina Otieno');
  assert.equal(enrollRes.data.customer.phone, '0722111222');
  assert.equal(enrollRes.data.customer.credit_limit_minor, 0);
  assert.equal(enrollRes.data.account.points_balance, 0);
  assert.equal(enrollRes.data.account.tier_code, 'STANDARD');
  assert.ok(enrollRes.data.active_rule);

  const enrolledCustomerId = enrollRes.data.customer.id as string;

  // 3. Re-enrolling same phone with a new idempotency key reuses existing customer & account (no duplicate)
  const duplicateEnrollRes = await apiJson(env, 'tok_loy_a', '/api/v2/crm/loyalty/enroll', {
    method: 'POST',
    idempotencyKey: 'k_cashier_enroll_2',
    extraHeaders: cashierHeaders,
    body: {
      name: 'Amina Otieno',
      phone: '0722111222',
    },
  });
  assert.equal(duplicateEnrollRes.status, 201);
  assert.equal(duplicateEnrollRes.data.customer_created, false);
  assert.equal(duplicateEnrollRes.data.already_enrolled, true);
  assert.equal(duplicateEnrollRes.data.customer.id, enrolledCustomerId);

  const custCountRow = sqlite
    .prepare('SELECT COUNT(*) AS cnt FROM ar_customers WHERE business_id = ? AND phone = ?')
    .get('biz_loy_a', '0722111222') as { cnt: number };
  assert.equal(custCountRow.cnt, 1);

  // 4. Cashier RBAC: can read loyalty accounts (sales.read), blocked from arbitrary manual earn (ledger.post)
  const listAccountsRes = await apiJson(env, 'tok_loy_a', '/api/v2/crm/loyalty/accounts', {
    extraHeaders: cashierHeaders,
  });
  assert.equal(listAccountsRes.status, 200);
  assert.ok(
    (listAccountsRes.data.accounts as Array<{ customer_id: string }>).some(
      (a) => a.customer_id === enrolledCustomerId
    )
  );

  const blockedManualEarn = await apiJson(env, 'tok_loy_a', '/api/v2/crm/loyalty/earn', {
    method: 'POST',
    idempotencyKey: 'k_cashier_manual_earn_blocked',
    extraHeaders: cashierHeaders,
    body: {
      customer_id: enrolledCustomerId,
      spend_minor: 500000,
    },
  });
  assert.equal(blockedManualEarn.status, 403);

  // 5. Cashier completes a POS sale for the newly enrolled loyalty customer -> awards points + balanced GL journal
  const posSaleRes = await apiJson(env, 'tok_loy_a', '/api/business/sales', {
    method: 'POST',
    extraHeaders: cashierHeaders,
    body: {
      date: '2026-12-06',
      loyalty_customer_id: enrolledCustomerId,
      items: [
        {
          sku_id: 'sku_biz_loy_a_1',
          qty: 2,
          unit_price: 250, // 500 KES = 50,000 minor -> default 1 pt per 10,000 minor = 5 pts
          payment_method: 'cash',
        },
      ],
    },
  });
  assert.equal(posSaleRes.status, 200);
  assert.equal(posSaleRes.data.loyalty_customer_id, enrolledCustomerId);
  assert.equal(posSaleRes.data.loyalty_earned_points, 5);
  assert.equal(posSaleRes.data.loyalty_points_balance, 5);

  const loyTxnRow = sqlite
    .prepare(
      `SELECT points_delta, journal_id, reference_type, reference_id
       FROM loyalty_transactions
       WHERE business_id = ? AND customer_id = ? AND txn_type = 'EARN'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get('biz_loy_a', enrolledCustomerId) as {
    points_delta: number;
    journal_id: string | null;
    reference_type: string;
    reference_id: string;
  };
  assert.equal(loyTxnRow.points_delta, 5);
  assert.equal(loyTxnRow.reference_type, 'POS_SALE');
  assert.equal(loyTxnRow.reference_id, posSaleRes.data.receipt_id);
  assert.ok(loyTxnRow.journal_id);
  assertJournalBalanced(sqlite, 'biz_loy_a', loyTxnRow.journal_id);

  // 6. V2 sync mode: vendor_sales row + /api/v2/crm/loyalty/award-sale (with cashier role + non-double-awarding)
  const v2ReceiptId = 'rcpt_v2_loy_1';
  const v2SaleUuid = 'uuid_v2_loy_1';
  sqlite
    .prepare(
      `INSERT INTO vendor_sales (
        business_id, id, legal_entity_id, branch_id, receipt_no, sale_uuid, channel, sale_date,
        created_at, rcpt_ty_cd, payment_method, total_minor, profit_minor, paid, rev, updated_at
      ) VALUES (?, ?, ?, 'main', 'MZ-V2-001', ?, 'pos', '2026-12-06', ?, 'S', 'cash', 30000, 9000, 1, 1, ?)`
    )
    .run('biz_loy_a', v2ReceiptId, 'ent_biz_loy_a', v2SaleUuid, nowIso, nowIso);

  const awardV2SaleRes = await apiJson(env, 'tok_loy_a', '/api/v2/crm/loyalty/award-sale', {
    method: 'POST',
    idempotencyKey: 'k_cashier_award_v2_sale_1',
    extraHeaders: cashierHeaders,
    body: {
      customer_id: enrolledCustomerId,
      sale_id: v2ReceiptId,
      sale_uuid: v2SaleUuid,
    },
  });
  assert.equal(awardV2SaleRes.status, 201);
  assert.equal(awardV2SaleRes.data.earned_points, 3); // 30,000 minor = 3 pts
  assert.equal(awardV2SaleRes.data.points_balance, 8);

  const awardV2SaleNoDouble = await apiJson(env, 'tok_loy_a', '/api/v2/crm/loyalty/award-sale', {
    method: 'POST',
    idempotencyKey: 'k_cashier_award_v2_sale_2_diff_key',
    extraHeaders: cashierHeaders,
    body: {
      customer_id: enrolledCustomerId,
      sale_id: v2ReceiptId,
    },
  });
  assert.equal(awardV2SaleNoDouble.status, 201);
  assert.equal(awardV2SaleNoDouble.data.earned_points, 3);
  assert.equal(awardV2SaleNoDouble.data.points_balance, 8);

  // 7. Commerce order completed by cashier also awards points to enrolled customer
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, tax_ty_cd, published, updated_at
      ) VALUES ('biz_loy_a', 'sku_biz_loy_a_1', 'OIL-1L', 'Cooking Oil 1L', 'Shopping', 'bottle', 18000, 20000, 'B', 1, ?)`
    )
    .run(nowIso);
  sqlite
    .prepare(
      `INSERT INTO vendor_stock_levels (business_id, sku_id, warehouse_id, qty, updated_at)
       VALUES ('biz_loy_a', 'sku_biz_loy_a_1', 'default', 50, ?)`
    )
    .run(nowIso);
  sqlite
    .prepare(
      `INSERT INTO inventory_cost_layers (
        id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
        receipt_date, source_type, source_id, unit_cost_minor,
        original_qty, remaining_qty, remaining_value_minor, status,
        created_at, updated_at
      ) VALUES ('icl_loy_oil', 'biz_loy_a', 'main', 'default', 'sku_biz_loy_a_1', 'Shopping', 'FIFO', '2026-01-01', 'OPENING_BALANCE', 'open_oil', 18000, 50, 50, 900000, 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso);

  const orderRes = await apiJson(env, 'tok_loy_a', '/api/v2/commerce/orders', {
    method: 'POST',
    idempotencyKey: 'k_cashier_ord_loy_1',
    extraHeaders: cashierHeaders,
    body: {
      customer_id: enrolledCustomerId,
      channel: 'RETAIL',
      order_date: '2026-12-06',
      payment_method: 'cash',
      lines: [
        {
          sku_id: 'sku_biz_loy_a_1',
          qty: 1, // 20,000 minor = 2 pts
        },
      ],
    },
  });
  assert.equal(orderRes.status, 201);
  assert.equal(orderRes.data.order.loyalty_earned_points, 2);

  const finalAcctRow = sqlite
    .prepare(
      `SELECT points_balance, lifetime_earned
       FROM loyalty_accounts
       WHERE business_id = ? AND customer_id = ?`
    )
    .get('biz_loy_a', enrolledCustomerId) as { points_balance: number; lifetime_earned: number };
  assert.equal(finalAcctRow.points_balance, 10);
  assert.equal(finalAcctRow.lifetime_earned, 10);

  // 8. Cross-tenant isolation: Tenant B cannot enroll into Tenant A or use Tenant A's loyalty_customer_id
  const crossEnroll = await apiJson(env, 'tok_loy_b', '/api/v2/crm/loyalty/enroll', {
    method: 'POST',
    idempotencyKey: 'k_cross_enroll_1',
    body: {
      business_id: 'biz_loy_a',
      name: 'Intruder Customer',
    },
  });
  assert.equal(crossEnroll.status, 403);

  const crossPosSale = await apiJson(env, 'tok_loy_b', '/api/business/sales', {
    method: 'POST',
    body: {
      date: '2026-12-06',
      loyalty_customer_id: enrolledCustomerId,
      items: [
        {
          sku_id: 'sku_biz_loy_b_1',
          qty: 1,
          unit_price: 250,
          payment_method: 'cash',
        },
      ],
    },
  });
  assert.equal(crossPosSale.status, 404);
});

