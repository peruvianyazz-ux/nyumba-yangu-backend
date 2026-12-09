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
  init?: { method?: string; body?: unknown; idempotencyKey?: string }
) {
  const method = init?.method || 'GET';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.idempotencyKey ? { 'Idempotency-Key': init.idempotencyKey } : {}),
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
