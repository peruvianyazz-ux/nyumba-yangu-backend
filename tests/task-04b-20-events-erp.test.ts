import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: hash('maze-task-04b-20-events-erp-test'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, businessId: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: 'Events ERP Isolation Test',
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'Events Planner',
    tax_regime: 'vat_registered',
    branch_ids: ['main', 'branch_b'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const state = JSON.stringify({
    skus: [], sales: [], restocks: [], dispatches: [],
    subscription_tier: 'enterprise', subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`)
    .run(businessId, businessId, profile, `${businessId}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'events-erp-test', ?, ?)`)
    .run(hash(token), `session_${businessId}`, businessId, nowSec + 86_400, now, now);
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'dual', 1)`).run(businessId, state, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, 'Events ERP Isolation Test', ?, ?)`).run(`org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, 'Events ERP Isolation Test', 1, ?, ?)`)
    .run(`entity_${businessId}`, `org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Events Planner', 'Events ERP Isolation Test', 'ACTIVE', ?, ?)`)
    .run(businessId, businessId, `org_${businessId}`, `entity_${businessId}`, now, now);
  for (const [index, branchId] of ['main', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`)
      .run(businessId, branchId, `entity_${businessId}`, branchId.toUpperCase(), branchId, index === 0 ? 1 : 0, now, now);
  }
  seedEventRows(sqlite, businessId, now);
}

function seedEventRows(sqlite: DatabaseSync, businessId: string, now: string) {
  for (const branchId of ['main', 'branch_b']) {
    const suffix = branchId === 'main' ? 'main' : 'b';
    const eventId = `event_${suffix}`;
    const categoryId = `category_${suffix}`;
    const orderId = `order_${suffix}`;
    const ticketId = `ticket_${suffix}`;
    sqlite.prepare(`INSERT INTO erp_events (
      id, business_id, branch_id, event_code, title, venue, event_date,
      capacity, budget_minor, status, idempotency_key, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'Test venue', '2027-06-01', 100, 100000, 'PUBLISHED', ?, 'seed', ?, ?)`)
      .run(eventId, businessId, branchId, `EVT-${suffix}`, `Event ${suffix}`, `event-seed-${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO event_ticket_categories (
      id, business_id, branch_id, event_id, code, name, price_minor, capacity,
      sale_window_start, sale_window_end, idempotency_key, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 10000, 100, '2026-01-01', '2027-05-31', ?, ?, ?)`)
      .run(categoryId, businessId, branchId, eventId, `TKT-${suffix}`, `Category ${suffix}`, `category-seed-${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO event_ticket_orders (
      id, business_id, branch_id, event_id, category_id, order_no, buyer_name,
      qty, unit_price_minor, order_date, idempotency_key, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'Test buyer', 1, 10000, '2026-12-17', ?, 'seed', ?, ?)`)
      .run(orderId, businessId, branchId, eventId, categoryId, `ORD-${suffix}`, `order-seed-${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO event_qr_tickets (
      id, business_id, branch_id, event_id, category_id, order_id,
      ticket_code, qr_token, holder_name, issued_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Test attendee', ?, ?)`)
      .run(ticketId, businessId, branchId, eventId, categoryId, orderId, `CODE-${suffix}`, `QR-${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO event_sponsors (
      id, business_id, branch_id, event_id, sponsor_name, idempotency_key,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'seed', ?, ?)`)
      .run(`sponsor_${suffix}`, businessId, branchId, eventId, `Sponsor ${suffix}`, `sponsor-seed-${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO event_vendors (
      id, business_id, branch_id, event_id, vendor_name, idempotency_key,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'seed', ?, ?)`)
      .run(`vendor_${suffix}`, businessId, branchId, eventId, `Vendor ${suffix}`, `vendor-seed-${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO event_budget_lines (
      id, business_id, branch_id, event_id, category, line_name, planned_minor,
      idempotency_key, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'Operations', 'Base budget', 10000, ?, 'seed', ?, ?)`)
      .run(`budget_${suffix}`, businessId, branchId, eventId, `budget-seed-${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO event_expenses (
      id, business_id, branch_id, event_id, category, description, expense_date,
      net_minor, total_minor, payment_method, payment_status, status,
      idempotency_key, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'Operations', 'Test expense', '2026-12-17',
      5000, 5000, 'credit', 'UNPAID', 'POSTED', ?, 'seed', ?, ?)`)
      .run(`expense_${suffix}`, businessId, branchId, eventId, `expense-seed-${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO event_promo_campaigns (
      id, business_id, branch_id, event_id, campaign_name, idempotency_key,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'seed', ?, ?)`)
      .run(`campaign_${suffix}`, businessId, branchId, eventId, `Campaign ${suffix}`, `campaign-seed-${suffix}`, now, now);
  }
}

async function call(
  env: TestEnv,
  token: string,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  staffId?: string,
  idempotencyKey?: string
) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (staffId) {
    headers['x-staff-id'] = staffId;
    Object.assign(headers, await signStaffHeaders(env, headers));
  }
  const response = await workerApp.fetch(new Request(`https://maze-events-erp.test${path}`, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
  }), env);
  const raw = await response.text();
  return { status: response.status, data: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('Events ERP bootstrap filters branch views and allows consolidated owner view', async () => {
  const { sqlite, env } = setup();
  const businessId = 'biz_events_erp_20';
  const token = 'events-erp-owner-token';
  seedBusiness(sqlite, businessId, token);

  try {
    const branchBootstrap = await call(env, token, 'GET', '/api/v2/events-erp/bootstrap?branch_id=main');
    assert.equal(branchBootstrap.status, 200);
    const branchEvents = branchBootstrap.data.events as Array<{ id: string; branch_id: string }>;
    assert.deepEqual(branchEvents.map((event) => event.id), ['event_main']);
    assert.deepEqual(branchEvents.map((event) => event.branch_id), ['main']);

    const ownerBootstrap = await call(env, token, 'GET', '/api/v2/events-erp/bootstrap');
    assert.equal(ownerBootstrap.status, 200);
    const events = ownerBootstrap.data.events as Array<{ id: string; branch_id: string }>;
    assert.deepEqual(events.map((event) => event.id).sort(), ['event_b', 'event_main']);
    assert.deepEqual(events.map((event) => event.branch_id).sort(), ['branch_b', 'main']);
  } finally {
    sqlite.close();
  }
});

test('Events ERP rejects cross-branch event, category, ticket, sponsor, vendor, expense and refund references before writes', async () => {
  const { sqlite, env } = setup();
  const businessId = 'biz_events_erp_20b';
  const token = 'events-erp-owner-token-b';
  seedBusiness(sqlite, businessId, token);

  try {
    const categoryCreate = await call(env, token, 'POST', '/api/v2/events-erp/ticket-categories', {
      branch_id: 'main', event_id: 'event_b', code: 'NEW', name: 'Foreign category',
      price_minor: 1000, capacity: 10, sale_window_start: '2026-12-17', sale_window_end: '2027-05-31',
    }, undefined, 'events-foreign-category');
    assert.equal(categoryCreate.status, 403);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM event_ticket_categories WHERE business_id = ?')
      .get(businessId) as { n: number }).n, 2);

    const orderCreate = await call(env, token, 'POST', '/api/v2/events-erp/orders', {
      branch_id: 'main', event_id: 'event_main', category_id: 'category_b',
      buyer_name: 'Foreign category buyer', qty: 1, payment_method: 'cash',
    }, undefined, 'events-foreign-category-order');
    assert.equal(orderCreate.status, 403);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM event_ticket_orders WHERE business_id = ?')
      .get(businessId) as { n: number }).n, 2);

    const checkin = await call(env, token, 'POST', '/api/v2/events-erp/checkin/sync', {
      branch_id: 'main', event_id: 'event_b', scan_input: 'CODE-b',
    }, undefined, 'events-foreign-checkin');
    assert.equal(checkin.status, 403);
    assert.equal((sqlite.prepare('SELECT status FROM event_qr_tickets WHERE id = ?')
      .get('ticket_b') as { status: string }).status, 'VALID');

    const sponsorCollect = await call(env, token, 'POST', '/api/v2/events-erp/sponsors/sponsor_b/collect', {
      branch_id: 'main', amount_minor: 1000, payment_method: 'cash',
    }, undefined, 'events-foreign-sponsor');
    assert.equal(sponsorCollect.status, 403);
    assert.equal((sqlite.prepare('SELECT collected_minor FROM event_sponsors WHERE id = ?')
      .get('sponsor_b') as { collected_minor: number }).collected_minor, 0);

    const vendorPay = await call(env, token, 'POST', '/api/v2/events-erp/vendors/vendor_b/pay', {
      branch_id: 'main', amount_minor: 1000, payment_method: 'cash',
    }, undefined, 'events-foreign-vendor');
    assert.equal(vendorPay.status, 403);
    assert.equal((sqlite.prepare('SELECT paid_minor FROM event_vendors WHERE id = ?')
      .get('vendor_b') as { paid_minor: number }).paid_minor, 0);

    const expenseSettle = await call(env, token, 'POST', '/api/v2/events-erp/expenses/expense_b/settle', {
      branch_id: 'main', amount_minor: 1000, payment_method: 'cash',
    }, undefined, 'events-foreign-expense');
    assert.equal(expenseSettle.status, 403);
    assert.equal((sqlite.prepare('SELECT payment_status FROM event_expenses WHERE id = ?')
      .get('expense_b') as { payment_status: string }).payment_status, 'UNPAID');

    const refund = await call(env, token, 'POST', '/api/v2/events-erp/refunds', {
      branch_id: 'main', order_id: 'order_b', ticket_id: 'ticket_b', reason: 'Foreign branch refund',
    }, undefined, 'events-foreign-refund');
    assert.equal(refund.status, 403);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM event_refunds WHERE business_id = ?')
      .get(businessId) as { n: number }).n, 0);
    assert.equal((sqlite.prepare('SELECT status FROM event_qr_tickets WHERE id = ?')
      .get('ticket_b') as { status: string }).status, 'VALID');
  } finally {
    sqlite.close();
  }
});

test('Events ERP idempotency keys are operation- and branch-scoped and all 19 routes have gateway policies', async () => {
  const { sqlite, env } = setup();
  const businessId = 'biz_events_erp_20c';
  const token = 'events-erp-owner-token-c';
  seedBusiness(sqlite, businessId, token);

  try {
    const mainCreate = await call(env, token, 'POST', '/api/v2/events-erp/budget-lines', {
      branch_id: 'main', event_id: 'event_main', category: 'Operations',
      line_name: 'Main branch line', planned_minor: 2500,
    }, undefined, 'events-same-branch-idempotency');
    const branchCreate = await call(env, token, 'POST', '/api/v2/events-erp/budget-lines', {
      branch_id: 'branch_b', event_id: 'event_b', category: 'Operations',
      line_name: 'Branch B line', planned_minor: 2500,
    }, undefined, 'events-same-branch-idempotency');
    assert.equal(mainCreate.status, 201);
    assert.equal(branchCreate.status, 201);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM event_budget_lines WHERE business_id = ?')
      .get(businessId) as { n: number }).n, 4);

    const replay = await call(env, token, 'POST', '/api/v2/events-erp/budget-lines', {
      branch_id: 'main', event_id: 'event_main', category: 'Operations',
      line_name: 'Main branch line', planned_minor: 2500,
    }, undefined, 'events-same-branch-idempotency');
    assert.equal(replay.status, 200);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM event_budget_lines WHERE business_id = ?')
      .get(businessId) as { n: number }).n, 4);
  } finally {
    sqlite.close();
  }
});

test('Events ERP route source keeps resource checks ahead of replay and branch-filters offline check-in', () => {
  const source = readFileSync('worker/modules/eventsErp/routes.ts', 'utf8');
  const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');
  const expected = [
    'GET /api/v2/events-erp/bootstrap',
    'POST /api/v2/events-erp/policies',
    'POST /api/v2/events-erp/events',
    'POST /api/v2/events-erp/ticket-categories',
    'POST /api/v2/events-erp/orders',
    'POST /api/v2/events-erp/events/:id/recognize-revenue',
    'GET /api/v2/events-erp/events/:id/checkin-manifest',
    'POST /api/v2/events-erp/checkin/sync',
    'POST /api/v2/events-erp/guests',
    'POST /api/v2/events-erp/sponsors',
    'POST /api/v2/events-erp/sponsors/:id/collect',
    'POST /api/v2/events-erp/vendors',
    'POST /api/v2/events-erp/vendors/:id/pay',
    'POST /api/v2/events-erp/budget-lines',
    'POST /api/v2/events-erp/expenses',
    'POST /api/v2/events-erp/expenses/:id/settle',
    'POST /api/v2/events-erp/refunds',
    'POST /api/v2/events-erp/campaigns',
    'POST /api/v2/events-erp/campaigns/:id/link-boost',
  ];
  for (const route of expected) {
    assert.ok(policies.includes(`"${route}"`), `missing gateway policy: ${route}`);
    const policyLine = policies.split('\n').find((line) => line.includes(`"${route}"`));
    assert.ok(policyLine?.includes('"branchScope":"none"'), `branch scope must be resolved by the resource handler: ${route}`);
    assert.ok(source.includes(route.slice(route.indexOf('/api/v2/'))), `missing handler: ${route}`);
    if (route.startsWith('POST ')) {
      const routePath = route.slice(route.indexOf('/api/v2/'));
      const start = source.indexOf(`router.post('${routePath}'`);
      const next = source.indexOf('\n    router.', start + 20);
      const handler = source.slice(start, next < 0 ? source.length : next);
      const resourceCheck = routePath.endsWith('/checkin/sync')
        ? handler.indexOf('const eventRows =')
        : handler.indexOf('assertEventsResourceBranch');
      const replayCheck = handler.indexOf('checkIdempotencyReplay');
      assert.ok(resourceCheck >= 0 && replayCheck > resourceCheck, `resource validation must precede replay: ${route}`);
      assert.ok(handler.includes('scopeEventsIdempotencyKey(branchId,'), `idempotency must be branch and operation scoped: ${route}`);
      assert.match(handler, /requirePermission\(ctx, [^;]+, branchId\)/, `branch permission must be enforced in handler: ${route}`);
    }
  }
  assert.ok(policies.includes('"GET /api/v2/events-erp/bootstrap": {"kind":"business","permission":"reports.view","branchScope":"none"}'));
  assert.equal(source.split('scopeEventsIdempotencyKey(branchId,').length - 1, 18);
  assert.ok(source.includes('ROW_NUMBER() OVER (PARTITION BY ticket.event_id)'));
  assert.ok(source.includes('event_row_no <= 1000'));
  assert.ok(source.includes('ticket.event_id IN ('));
  assert.ok(source.includes('assertEventsResourceBranch(env.DB, businessId, \'event_ticket_orders\''));
  assert.ok(source.includes('assertEventsResourceBranch(env.DB, businessId, \'event_promo_campaigns\''));
});


test('Events ERP deferred-revenue preflight batches parent-branch and schedule validation', () => {
  const source = readFileSync('worker/modules/eventsErp/routes.ts', 'utf8');
  const marker = "router.post('/api/v2/events-erp/events/:id/recognize-revenue'";
  const start = source.indexOf(marker);
  assert.notEqual(start, -1);
  const next = source.indexOf('\n    router.', start + marker.length);
  const handler = source.slice(start, next < 0 ? source.length : next);

  assert.ok(handler.includes('LEFT JOIN event_ticket_categories'));
  assert.ok(handler.includes('LEFT JOIN event_promo_campaigns'));
  assert.ok(handler.includes('accounting_schedules'));
  assert.ok(handler.includes('id IN ('));
  assert.ok(handler.includes('preflightScheduleIds'));
  assert.equal(
    handler.includes("await assertEventsResourceBranch(env.DB, businessId, 'event_ticket_orders'"),
    false,
    'per-order recursive branch lookups must not return'
  );
  assert.equal(
    handler.includes("await assertEventsResourceBranch(env.DB, businessId, 'event_sponsors'"),
    false,
    'per-sponsor recursive branch lookups must not return'
  );
  assert.ok(handler.includes('scheduleIds: eventScheduleIds'));
  assert.equal(
    (handler.match(/releaseDueAccountingSchedules\(/g) || []).length,
    1,
    'event revenue recognition must prefetch all selected schedules in one bounded bulk call'
  );
});
