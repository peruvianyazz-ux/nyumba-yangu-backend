import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { runScheduledJobsBatch } from '../worker/modules/jobs/scheduled.ts';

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
    clearQueryLog() {
      queryLog.length = 0;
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

function seedTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Properties`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Kilimani',
    business_type: 'Real Estate',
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
       VALUES (?, ?, ?, ?, 'Real Estate', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Agency', 1, 1, ?, ?)`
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

test('E2E Real Estate ERP: listings-only enforcement, leases/deposits, scheduled rent jobs, meters, service charges, maintenance, arrears, landlord payout, tax & tenancy', async () => {
  const { sqlite, db, env } = createMigratedTestEnv();
  const tokenA = 'tok_re_tenant_a';
  const tokenB = 'tok_re_tenant_b';
  seedTenant(sqlite, { uid: 'biz_re_a', username: 'kilimani_estates', token: tokenA });
  seedTenant(sqlite, { uid: 'biz_re_b', username: 'mombasa_homes', token: tokenB });

  // 1. Bootstrap verifies all effective-dated rules default to NEEDS_VERIFICATION
  const boot1 = await apiCall(env, tokenA, 'GET', '/api/v2/real-estate/bootstrap?period_ym=2026-06&as_of_date=2026-06-20');
  assert.equal(boot1.status, 200);
  const bootPolicy = boot1.data.policy as {
    has_unverified_tax_rules: boolean;
    deposit_liability_account_code: string;
  };
  assert.equal(bootPolicy.has_unverified_tax_rules, true);
  assert.equal(bootPolicy.deposit_liability_account_code, '2310');

  // Missing Idempotency-Key on POST returns 400
  const missingIdem = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/real-estate/landlords',
    { full_name: 'Missing Key Landlord' },
    null
  );
  assert.equal(missingIdem.status, 400);

  // 2. Register Landlord, Managed Property, Sale-Only Listing Property & Units
  const llRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/real-estate/landlords',
    {
      full_name: 'Grace Njeri',
      phone: '+254700111222',
      payout_method: 'bank',
      payout_account: 'KCB 110220330',
      default_commission_bps: 1000,
    },
    'idem_ll_1'
  );
  assert.equal(llRes.status, 201);
  const landlordId = (llRes.data.landlord as { id: string }).id;

  // Idempotency replay returns cached result
  const llReplay = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/real-estate/landlords',
    { full_name: 'Grace Njeri' },
    'idem_ll_1'
  );
  assert.equal(llReplay.status, 200);
  assert.equal(llReplay.data.idempotent_replay, true);

  const propRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/properties', {
    landlord_id: landlordId,
    name: 'Kilimani Apartments',
    property_type: 'RESIDENTIAL',
    listing_mode: 'MANAGED_RENTAL',
    county: 'Nairobi',
    town: 'Kilimani',
    market_value_minor: 2_400_000_000,
    default_agent_commission_bps: 1000,
  });
  assert.equal(propRes.status, 201);
  const propId = (propRes.data.property as { id: string }).id;

  // Sale-only property listing: must NOT post conveyancing journals and must stay listing only
  const salePropRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/properties', {
    name: 'Lavington 1/2 Acre Sale Listing',
    property_type: 'LAND',
    listing_mode: 'SALE_LISTING_ONLY',
    asking_price_minor: 5_000_000_000,
    listing_status: 'FOR_SALE',
  });
  assert.equal(salePropRes.status, 201);
  assert.ok(String(salePropRes.data.listings_only_notice || '').toLowerCase().includes('listings only'));
  const salePropId = (salePropRes.data.property as { id: string }).id;

  const saleUnitRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/units', {
    property_id: salePropId,
    unit_name: 'Plot Parcel 7B',
    unit_type: 'PLOT',
    occupancy_status: 'LISTING_ONLY',
    listing_price_minor: 5_000_000_000,
  });
  assert.equal(saleUnitRes.status, 201);
  const saleUnitId = (saleUnitRes.data.unit as { id: string }).id;

  const u1Res = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/units', {
    property_id: propId,
    unit_name: 'Unit B1',
    unit_type: 'APARTMENT',
    area_sqft: 1000,
    bedrooms: 2,
    monthly_rent_minor: 5_000_000, // KES 50,000
    service_charge_minor: 300_000, // KES 3,000
    deposit_required_minor: 5_000_000,
    meter_water_no: 'WTR-B1',
    meter_power_no: 'KPLC-B1',
  });
  assert.equal(u1Res.status, 201);
  const u1Id = (u1Res.data.unit as { id: string }).id;

  const u2Res = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/units', {
    property_id: propId,
    unit_name: 'Unit B2',
    unit_type: 'APARTMENT',
    area_sqft: 1500,
    bedrooms: 3,
    monthly_rent_minor: 6_500_000,
    service_charge_minor: 450_000,
    deposit_required_minor: 6_500_000,
  });
  assert.equal(u2Res.status, 201);
  const u2Id = (u2Res.data.unit as { id: string }).id;

  // Verify zero journals posted from creating sale-only listings
  const journalsAfterListings = sqlite
    .prepare('SELECT COUNT(*) AS cnt FROM journal_entries WHERE business_id = ?')
    .get('biz_re_a') as { cnt: number };
  assert.equal(journalsAfterListings.cnt, 0);

  // 3. Create Tenants & Enforce Listing-Only Lease Block + Lease Overlap Block + Deposit Liability 2310
  const ten1Res = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/tenants', {
    full_name: 'David Omondi',
    phone: '+254722100200',
    email: 'david@example.com',
  });
  assert.equal(ten1Res.status, 201);
  const ten1Id = (ten1Res.data.tenant as { id: string }).id;

  // Attempting to lease a SALE_LISTING_ONLY unit MUST fail with LISTING_ONLY_NO_LEASE
  const blockedLease = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/leases', {
    unit_id: saleUnitId,
    tenant_id: ten1Id,
    start_date: '2026-06-01',
    end_date: '2027-05-31',
    billing_day: 5,
  });
  assert.equal(blockedLease.status, 400);
  assert.equal((blockedLease.data.error as { code: string }).code, 'LISTING_ONLY_NO_LEASE');

  // Create active lease on Unit B1 with initial security deposit held (2310)
  const lease1Res = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/leases', {
    unit_id: u1Id,
    tenant_id: ten1Id,
    start_date: '2026-06-01',
    end_date: '2027-05-31',
    billing_day: 5,
    monthly_rent_minor: 5_000_000,
    service_charge_minor: 300_000,
    deposit_required_minor: 5_000_000,
    initial_deposit_paid_minor: 5_000_000,
    deposit_payment_method: 'mpesa',
    deposit_reference: 'QAZ123DEP',
  });
  assert.equal(lease1Res.status, 201);
  const lease1Id = String(lease1Res.data.lease_id);
  assert.equal(lease1Res.data.deposit_held_minor, 5_000_000);
  assert.ok(lease1Res.data.deposit_journal_id);

  // Overlapping lease on same unit MUST fail
  const overlapRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/leases', {
    unit_id: u1Id,
    tenant_id: ten1Id,
    start_date: '2026-08-01',
    end_date: '2027-07-31',
    billing_day: 5,
  });
  assert.equal(overlapRes.status, 409);

  // Confirm GL Liability 2310 credited 5,000,000
  const depGl = sqlite
    .prepare(`SELECT credit_minor FROM journal_lines WHERE business_id = ? AND account_code = '2310'`)
    .all('biz_re_a') as Array<{ credit_minor: number }>;
  assert.ok(depGl.some((r) => r.credit_minor === 5_000_000));

  // 4. Automated Monthly Rent Invoicing via Scheduled Jobs Table (`real_estate_rent_invoicing`)
  const schedSummary = await runScheduledJobsBatch(env, {
    nowIso: '2026-06-05T02:00:00.000Z',
    workerId: 'test_re_sched',
  });
  assert.ok(schedSummary.completed >= 1);

  const schedJobs = sqlite
    .prepare(
      `SELECT id, status, payload FROM jobs WHERE business_id = ? AND type = 'real_estate_rent_invoicing'`
    )
    .all('biz_re_a') as Array<{ id: string; status: string; payload: string }>;
  assert.equal(schedJobs.length, 1);
  assert.equal(schedJobs[0].status, 'completed');

  const rentInvoices = sqlite
    .prepare(
      `SELECT id, total_minor, balance_minor, source FROM re_invoices
       WHERE business_id = ? AND lease_id = ? AND period_ym = '2026-06' AND invoice_kind = 'RENT'`
    )
    .all('biz_re_a', lease1Id) as Array<{ id: string; total_minor: number; balance_minor: number; source: string }>;
  assert.equal(rentInvoices.length, 1);
  assert.equal(rentInvoices[0].total_minor, 5_300_000); // 50k rent + 3k service charge
  assert.equal(rentInvoices[0].source, 'JOB_AUTO');
  const rentInvoiceId = rentInvoices[0].id;

  // Triggering manual rent job endpoint for same period does not duplicate invoice
  const manualJobRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/jobs/rent-invoicing', {
    period_ym: '2026-06',
    issue_date: '2026-06-06',
    respect_billing_day: true,
    run_now: true,
  });
  assert.equal(manualJobRes.status, 201);
  const summary2 = manualJobRes.data.summary as { invoiced_count: number };
  assert.equal(summary2.invoiced_count, 0);

  // 5. Utility Billing from Meter Reading (DR 1100 / CR 4026)
  const meterRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/meters', {
    unit_id: u1Id,
    utility_type: 'WATER',
    meter_no: 'WTR-B1',
    period_ym: '2026-06',
    reading_date: '2026-06-15',
    previous_reading: 100,
    current_reading: 120,
    rate_per_unit_minor: 15_000, // 20 m3 * 150 = KES 3,000 (300,000 minor)
    bill_now: true,
  });
  assert.equal(meterRes.status, 201);
  assert.equal(meterRes.data.consumption_units, 20);
  assert.equal(meterRes.data.total_charge_minor, 300_000);
  assert.ok(meterRes.data.invoice_id);

  // 6. Service Charge Pool Allocation across active-lease units (AREA_SQFT)
  const ten2Res = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/tenants', {
    full_name: 'Mary Akinyi',
    phone: '+254733200300',
  });
  assert.equal(ten2Res.status, 201);
  const ten2Id = (ten2Res.data.tenant as { id: string }).id;
  const lease2Res = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/leases', {
    unit_id: u2Id,
    tenant_id: ten2Id,
    start_date: '2026-06-01',
    end_date: '2027-05-31',
    billing_day: 5,
    monthly_rent_minor: 6_500_000,
    service_charge_minor: 450_000,
    deposit_required_minor: 6_500_000,
  });
  assert.equal(lease2Res.status, 201);

  db.clearQueryLog();
  const scRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/service-charges/allocate', {
    property_id: propId,
    period_ym: '2026-06',
    issue_date: '2026-06-16',
    description: 'Estate Security & Generator Fuel Pool',
    allocation_method: 'AREA_SQFT',
    total_pool_minor: 1_000_000, // KES 10,000 across 1000 + 1500 sqft -> 400k (B1), 600k (B2)
  });
  assert.equal(scRes.status, 201);
  const serviceChargeSql = db.getQueryLog();
  const periodReads = serviceChargeSql.filter((sql: string) =>
    /FROM accounting_periods\\s+WHERE business_id = \\?/i.test(sql)
  );
  const journalIdempotencyReads = serviceChargeSql.filter((sql: string) =>
    /FROM journal_entries\\s+WHERE business_id = \\? AND idempotency_key/i.test(sql)
  );
  assert.equal(periodReads.length, 1, 'multiple service-charge journals should share one accounting-period read');
  assert.equal(journalIdempotencyReads.length, 1, 'multiple service-charge journals should share one duplicate-key read');
  assert.equal(scRes.data.allocated_units_count, 2);
  assert.equal((scRes.data.invoice_ids as string[]).length, 2);

  // 7. Partial Rent Payment + Apply Deposit to Arrears + Arrears Reminder Job
  const payRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/payments', {
    invoice_id: rentInvoiceId,
    amount_minor: 4_500_000,
    payment_method: 'mpesa',
    payment_reference: 'MPE887766',
    payment_date: '2026-06-08',
  });
  assert.equal(payRes.status, 201);
  assert.equal(payRes.data.balance_minor, 800_000);

  // Apply KES 5,000 (500,000 minor) from deposit held toward rent invoice arrears -> balance drops to 300,000
  const depApply = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/deposits', {
    lease_id: lease1Id,
    movement_type: 'APPLY_TO_INVOICE',
    amount_minor: 500_000,
    invoice_id: rentInvoiceId,
    entry_date: '2026-06-18',
    notes: 'Partial deposit offset',
  });
  assert.equal(depApply.status, 201);
  assert.equal(depApply.data.deposit_held_minor, 4_500_000);

  // Queue Arrears Reminder (SMS -> notify_sms in jobs table)
  const remRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/arrears/remind', {
    invoice_id: rentInvoiceId,
    channel: 'SMS',
  });
  assert.equal(remRes.status, 201);
  assert.ok(remRes.data.job_id);
  const smsJob = sqlite
    .prepare(`SELECT type, status FROM jobs WHERE business_id = ? AND id = ?`)
    .get('biz_re_a', String(remRes.data.job_id)) as { type: string; status: string } | undefined;
  assert.equal(smsJob?.type, 'notify_sms');

  // 8. Maintenance Request (Completed -> DR 5235 + Tenant Recovery Invoice)
  const mntRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/maintenance', {
    property_id: propId,
    unit_id: u1Id,
    lease_id: lease1Id,
    title: 'Replace gate lock & plumbing trap',
    category: 'PLUMBING',
    priority: 'HIGH',
    reported_date: '2026-06-14',
    completed_date: '2026-06-15',
    vendor_name: 'Nairobi Plumbers Ltd',
    estimated_cost_minor: 400_000,
    actual_cost_minor: 400_000,
    charge_to: 'LANDLORD',
    payment_method: 'mpesa',
    status: 'COMPLETED',
  });
  assert.equal(mntRes.status, 201);
  assert.ok(mntRes.data.journal_id);

  // 9. Landlord Statement with Agent Commission (4028) & Remittance Settlement (2210 -> 1030)
  const stmtRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/landlord-statements', {
    property_id: propId,
    landlord_id: landlordId,
    period_ym: '2026-06',
    entry_date: '2026-06-25',
    commission_bps: 1000, // 10%
  });
  assert.equal(stmtRes.status, 201);
  assert.ok((stmtRes.data.gross_rent_collected_minor as number) > 0);
  assert.ok((stmtRes.data.agent_commission_minor as number) > 0);
  assert.ok((stmtRes.data.net_payable_minor as number) > 0);
  const stmtId = String(stmtRes.data.statement_id);

  const settleRes = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/real-estate/landlord-statements/${stmtId}/settle`,
    {
      settlement_method: 'bank',
      settlement_reference: 'RTGS-LL-0626',
      settlement_date: '2026-06-26',
    }
  );
  assert.equal(settleRes.status, 200);
  assert.equal(settleRes.data.status, 'SETTLED');
  assert.ok(settleRes.data.settlement_journal_id);

  // 10. Configurable Rental Income Tax: initially NEEDS_VERIFICATION (0 bps => zero ledger posting),
  // then verify effective-dated rate in DB and post balanced tax assessment (DR 5245 / CR 2130)
  const unverifiedTax = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/tax/assess', {
    period_ym: '2026-06',
    entry_date: '2026-06-28',
    post_to_ledger: true,
  });
  assert.equal(unverifiedTax.status, 201);
  assert.equal(unverifiedTax.data.posted_to_ledger, false);
  assert.equal(
    (unverifiedTax.data.calculation as { verification_status: string }).verification_status,
    'NEEDS_VERIFICATION'
  );

  // User verifies effective-dated policy rules in DB
  for (const rule of [
    { rule_key: 'RENTAL_TAX_RESIDENTIAL_BPS', value_int: 750 },
    { rule_key: 'RENTAL_TAX_COMMERCIAL_BPS', value_int: 0 },
    { rule_key: 'RENTAL_TAX_ANNUAL_MIN_MINOR', value_int: 28_800_000 },
    { rule_key: 'RENTAL_TAX_ANNUAL_MAX_MINOR', value_int: 1_500_000_000 },
  ]) {
    const pRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/policies', {
      rule_key: rule.rule_key,
      value_int: rule.value_int,
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
      notes: 'Verified by landlord accountant',
    });
    assert.equal(pRes.status, 200);
  }

  const verifiedTax = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/tax/assess', {
    period_ym: '2026-06',
    entry_date: '2026-06-28',
    post_to_ledger: true,
  });
  assert.equal(verifiedTax.status, 201);
  assert.equal(verifiedTax.data.posted_to_ledger, true);
  assert.ok(verifiedTax.data.journal_id);
  const taxCalc = verifiedTax.data.calculation as {
    verification_status: string;
    total_tax_minor: number;
  };
  assert.equal(taxCalc.verification_status, 'VERIFIED');
  assert.equal(taxCalc.total_tax_minor, 375_000); // 7.5% of 5,000,000 residential rent

  // 11. Refund remaining deposit & Terminate lease -> unit reverts to VACANT
  const refundRes = await apiCall(env, tokenA, 'POST', '/api/v2/real-estate/deposits', {
    lease_id: lease1Id,
    movement_type: 'REFUND',
    amount_minor: 4_500_000,
    payment_method: 'bank',
    reference: 'EFT-REF-01',
    entry_date: '2026-06-30',
  });
  assert.equal(refundRes.status, 201);
  assert.equal(refundRes.data.deposit_held_minor, 0);

  const termRes = await apiCall(env, tokenA, 'POST', `/api/v2/real-estate/leases/${lease1Id}/terminate`, {
    status: 'TERMINATED',
  });
  assert.equal(termRes.status, 200);
  const unitAfterTerm = sqlite
    .prepare('SELECT occupancy_status FROM re_units WHERE id = ?')
    .get(u1Id) as { occupancy_status: string } | undefined;
  assert.equal(unitAfterTerm?.occupancy_status, 'VACANT');

  // 12. Verify EVERY GL journal entry posted for biz_re_a is strictly balanced
  const unbalanced = sqlite
    .prepare(
      `SELECT journal_id, SUM(debit_minor) AS dr, SUM(credit_minor) AS cr
       FROM journal_lines WHERE business_id = ?
       GROUP BY journal_id HAVING dr != cr`
    )
    .all('biz_re_a') as Array<unknown>;
  assert.equal(unbalanced.length, 0);

  // 13. Tenancy Isolation: Tenant B sees zero Tenant A rows and cannot mutate Tenant A's unit/lease
  const bootB = await apiCall(env, tokenB, 'GET', '/api/v2/real-estate/bootstrap');
  assert.equal(bootB.status, 200);
  assert.equal((bootB.data.properties as unknown[]).length, 0);
  assert.equal((bootB.data.leases as unknown[]).length, 0);

  const crossTenantUnit = await apiCall(env, tokenB, 'POST', '/api/v2/real-estate/units', {
    property_id: propId,
    unit_name: 'Hijack Unit',
  });
  assert.equal(crossTenantUnit.status, 404);
});
