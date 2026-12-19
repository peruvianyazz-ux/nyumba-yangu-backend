import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import {
  evaluateOfflineLicenseState,
  verifyOfflineLicenseSignature,
} from '../src/shared/offlineLicense.ts';
import type { SignedOfflineLicense } from '../src/shared/types.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function boundOrEmpty(bound: unknown[]): unknown[] {
  return Array.isArray(bound) ? bound : [];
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
      const row = sqlite.prepare(sql).get(...(bound as never[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<
        Record<string, unknown>
      >;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    queryLog,
    prepare(sql: string) {
      queryLog.push(sql);
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{
        success: boolean;
        results?: unknown[];
        meta?: { changes?: number };
      }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
              Record<string, unknown>
            >;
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

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    MAZE_LICENSE_SECRET: 'test_maze_license_hmac_secret_32_ok',
    R2_SIGNING_SECRET: 'test_r2_signing_secret_32_ok',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env, queryLog: db.queryLog };
}

function seedAccount(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    role?: 'consumer' | 'vendor' | 'admin';
    businessType?: string;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const isAdmin = role === 'admin' ? 1 : 0;
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Store`,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: opts.businessType || 'Retail & Wholesale',
    branch_ids: ['main'],
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', ?, ?, 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      isAdmin,
      role,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'entitlements-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  if (role !== 'consumer') {
    sqlite
      .prepare(
        `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(`org_${opts.uid}`, opts.uid, `${opts.username} Org`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.username} Ltd`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, default_branch_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'main', 'ACTIVE', ?, ?)`
      )
      .run(
        opts.uid,
        opts.uid,
        `org_${opts.uid}`,
        `le_${opts.uid}`,
        opts.businessType || 'Retail & Wholesale',
        `${opts.username} Store`,
        nowIso,
        nowIso
      );
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
      )
      .run(opts.uid, `le_${opts.uid}`, nowIso, nowIso);
  }
}

async function reqJson<T = Record<string, unknown>>(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: string,
  urlPath: string,
  body?: Record<string, unknown>,
  idemKey?: string
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    if (idemKey) headers['Idempotency-Key'] = idemKey;
  }
  const req = new Request(`https://maze.local${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, data };
}

function assertJournalBalanced(sqlite: DatabaseSync, journalId: string) {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(debit_minor), 0) AS debits, COALESCE(SUM(credit_minor), 0) AS credits
       FROM journal_lines WHERE journal_id = ?`
    )
    .get(journalId) as { debits: number; credits: number };
  assert.ok(row.debits > 0, `Expected positive debits for journal ${journalId}`);
  assert.equal(row.debits, row.credits, `Journal ${journalId} is unbalanced`);
}

test('Entitlements & Subscription Engine: DB-driven plans, per-seat pricing, proration, discounts, tax rules, balanced journals & lifecycle', async () => {
  const { sqlite, env, queryLog } = createMigratedTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_alpha',
    username: 'alphamart',
    token: 'tok_alpha_1',
    role: 'vendor',
    businessType: 'Retail & Wholesale',
  });
  seedAccount(sqlite, {
    uid: 'biz_beta',
    username: 'betapharm',
    token: 'tok_beta_1',
    role: 'vendor',
    businessType: 'Pharmacy & Chemists',
  });
  seedAccount(sqlite, {
    uid: 'adm_platform',
    username: 'maze_admin',
    token: 'tok_admin_1',
    role: 'admin',
  });

  // Seed 4 staff for biz_alpha (1 owner, 1 manager, 2 cashiers) to test non-destructive downgrade pausing/restoration
  const nowIso = new Date().toISOString();
  const staffRows = [
    ['stf_owner', 'Owner', 'owner', 1, 'active'],
    ['stf_mgr', 'Manager', 'manager', 1, 'active'],
    ['stf_c1', 'Cashier 1', 'cashier', 1, 'active'],
    ['stf_c2', 'Cashier 2', 'cashier', 1, 'active'],
  ] as const;
  for (const [sid, name, srole, active, status] of staffRows) {
    sqlite
      .prepare(
        `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
         VALUES (?, 'biz_alpha', ?, ?, 'salt', 'hash', ?, ?, ?)`
      )
      .run(sid, name, srole, active, status, nowIso);
  }

  // 1. Worker is single authority & Pharmacy free tier resolves vertical cap (150) from D1
  const betaMe = await reqJson<{
    ok: boolean;
    entitlements: {
      evaluated_by: string;
      effective_tier: string;
      max_skus: number;
      modules: Record<string, boolean>;
    };
  }>(env, 'tok_beta_1', 'GET', '/api/v2/entitlements/me');
  assert.equal(betaMe.status, 200);
  assert.equal(betaMe.data.entitlements.evaluated_by, 'cloudflare_worker');
  assert.equal(betaMe.data.entitlements.effective_tier, 'free');
  assert.equal(betaMe.data.entitlements.max_skus, 150);
  assert.equal(betaMe.data.entitlements.modules.pos, true);
  assert.equal(betaMe.data.entitlements.modules.accounting, false);

  // Tenancy guard: biz_alpha cannot inspect or mutate biz_beta
  const crossCheck = await reqJson(env, 'tok_alpha_1', 'GET', '/api/v2/entitlements/me?business_id=biz_beta');
  assert.equal(crossCheck.status, 403);

  // 2. Admin changes pricing, seat fee & Pharmacy SKU cap in D1 WITHOUT code changes
  const adminPlanRes = await reqJson<{ ok: boolean }>(
    env,
    'tok_admin_1',
    'POST',
    '/api/v2/admin/entitlements/plans',
    {
      plan_code: 'starter',
      label: 'Starter Updated',
      tier_rank: 1,
      monthly_price_minor: 120000, // KES 1,200.00
      annual_price_minor: 1200000,
      per_branch_monthly_minor: 40000,
      per_branch_annual_minor: 400000,
      per_terminal_monthly_minor: 20000,
      per_terminal_annual_minor: 200000,
      per_employee_monthly_minor: 10000,
      per_employee_annual_minor: 100000,
      vertical_caps: [{ business_type: 'Pharmacy & Chemists', max_skus: 900 }],
    },
    'adm-plan-1'
  );
  assert.equal(adminPlanRes.status, 201);

  const betaCatalogAfter = await reqJson<{
    ok: boolean;
    plans: Array<{
      plan_code: string;
      monthly_price_minor: number;
      per_terminal_monthly_minor: number;
      allowances: { max_skus: number | null };
    }>;
  }>(env, 'tok_beta_1', 'GET', '/api/v2/entitlements/catalog');
  assert.equal(betaCatalogAfter.status, 200);
  const starterCat = betaCatalogAfter.data.plans.find((p) => p.plan_code === 'starter')!;
  assert.equal(starterCat.monthly_price_minor, 120000);
  assert.equal(starterCat.per_terminal_monthly_minor, 20000);
  assert.equal(starterCat.allowances.max_skus, 900);

  // 3. Create promo code & enable effective-dated VAT (tax_rate_rules 'A' = 1600 bps)
  const discRes = await reqJson<{ ok: boolean }>(
    env,
    'tok_admin_1',
    'POST',
    '/api/v2/admin/entitlements/discounts',
    {
      code: 'LAUNCH25',
      name: 'Launch 25% Off',
      discount_type: 'percentage',
      discount_bps: 2500,
      max_redemptions: 1,
    },
    'adm-disc-1'
  );
  assert.equal(discRes.status, 201);

  const taxOnRes = await reqJson<{ ok: boolean }>(
    env,
    'tok_admin_1',
    'POST',
    '/api/v2/admin/entitlements/tax-rules',
    {
      rule_key: 'SUBSCRIPTION_TAX_APPLICABLE_FLAG',
      value_int: 1,
      value_text: '1',
      verification_status: 'VERIFIED',
    },
    'adm-tax-on'
  );
  assert.equal(taxOnRes.status, 201);

  // 4. Trial start for biz_alpha unlocks Growth modules cleanly
  const trialRes = await reqJson<{
    ok: boolean;
    entitlements: { status: string; effective_tier: string; modules: Record<string, boolean> };
    license: SignedOfflineLicense;
  }>(env, 'tok_alpha_1', 'POST', '/api/v2/entitlements/trial/start', { plan_code: 'growth' }, 'alpha-trial-1');
  assert.equal(trialRes.status, 201);
  assert.equal(trialRes.data.entitlements.status, 'TRIAL');
  assert.equal(trialRes.data.entitlements.effective_tier, 'growth');
  assert.equal(trialRes.data.entitlements.modules.accounting, true);
  assert.ok(trialRes.data.license.sig.length > 10);

  // 5. Subscribe to Starter + 1 extra branch + 1 extra terminal + promo code LAUNCH25 with DB VAT (16%)
  // Starter: 120,000 + 1 branch (40,000) + 1 terminal (20,000) = 180,000 minor
  // Discount 25% = 45,000 -> net = 135,000; Tax 16% = 21,600; total = 156,600 minor
  const subStarter = await reqJson<{
    ok: boolean;
    invoice: {
      id: string;
      subtotal_minor: number;
      discount_minor: number;
      tax_minor: number;
      total_minor: number;
      tenant_journal_id: string;
      platform_journal_id: string;
    };
    entitlements: {
      plan_code: string;
      max_branches: number;
      max_tills: number;
    };
  }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/subscribe',
    {
      plan_code: 'starter',
      billing_cycle: 'monthly',
      extra_branches: 1,
      extra_terminals: 1,
      discount_code: 'LAUNCH25',
      payment_method: 'mpesa_stk',
      external_ref: 'MPESA12345',
    },
    'alpha-sub-starter'
  );
  assert.equal(subStarter.status, 201);
  assert.equal(subStarter.data.invoice.subtotal_minor, 180000);
  assert.equal(subStarter.data.invoice.discount_minor, 45000);
  assert.equal(subStarter.data.invoice.tax_minor, 21600);
  assert.equal(subStarter.data.invoice.total_minor, 156600);
  assert.equal(subStarter.data.entitlements.plan_code, 'starter');
  assert.equal(subStarter.data.entitlements.max_branches, 2); // 1 included + 1 extra
  assert.equal(subStarter.data.entitlements.max_tills, 4); // 3 included + 1 extra
  assertJournalBalanced(sqlite, subStarter.data.invoice.tenant_journal_id);
  assertJournalBalanced(sqlite, subStarter.data.invoice.platform_journal_id);

  // Promo max_redemptions=1: second user biz_beta gets DISCOUNTPASS rejection when redeeming LAUNCH25
  const betaQuote = await reqJson<{ ok: boolean; error?: { code: string } }>(
    env,
    'tok_beta_1',
    'POST',
    '/api/v2/entitlements/quote',
    { plan_code: 'starter', billing_cycle: 'monthly', discount_code: 'LAUNCH25' }
  );
  assert.equal(betaQuote.status, 400);
  assert.equal(betaQuote.data.error?.code, 'DISCOUNT_MAX_REDEMPTIONS');

  // 6. Mid-cycle add-on activation (kra_etims + extra_storage_10gb x2) & seat adjustment proration
  const addonEtims = await reqJson<{
    ok: boolean;
    entitlements: { etims_enabled: boolean; feature_gates: { etims: boolean } };
  }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/addons',
    { action: 'activate', addon_code: 'kra_etims', billing_cycle: 'monthly' },
    'alpha-addon-etims'
  );
  assert.equal(addonEtims.status, 200);
  assert.equal(addonEtims.data.entitlements.etims_enabled, true);

  const storageBefore = (await reqJson<{ entitlements: { storage_bytes_limit: number } }>(
    env,
    'tok_alpha_1',
    'GET',
    '/api/v2/entitlements/me'
  )).data.entitlements.storage_bytes_limit;

  const addonStorage = await reqJson<{
    ok: boolean;
    entitlements: { storage_bytes_limit: number };
  }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/addons',
    { action: 'activate', addon_code: 'extra_storage_10gb', quantity: 2 },
    'alpha-addon-stor'
  );
  assert.equal(addonStorage.status, 200);
  assert.equal(
    addonStorage.data.entitlements.storage_bytes_limit,
    storageBefore + 2 * 10 * 1024 * 1024 * 1024
  );

  // Mid-cycle seat upgrade (+1 extra employee)
  const seatAdj = await reqJson<{
    ok: boolean;
    quote: { is_prorated?: boolean; proration: { is_prorated: boolean }; total_due_minor: number };
    entitlements: { purchased_employees: number; max_users: number };
  }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/seats',
    { extra_branches: 1, extra_terminals: 1, extra_employees: 1 },
    'alpha-seat-1'
  );
  assert.equal(seatAdj.status, 200);
  assert.equal(seatAdj.data.quote.proration.is_prorated, true);
  assert.equal(seatAdj.data.entitlements.purchased_employees, 1);
  assert.equal(seatAdj.data.entitlements.max_users, 6); // Starter includes 5 + 1 extra

  // 7. Mid-cycle upgrade to Business with proration credit & balanced journals
  const upgradeBiz = await reqJson<{
    ok: boolean;
    quote: {
      is_upgrade: boolean;
      proration: { is_prorated: boolean; unused_credit_minor: number };
    };
    invoice: { id: string; total_minor: number; tenant_journal_id: string; platform_journal_id: string };
    entitlements: { plan_code: string; modules: Record<string, boolean> };
  }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/subscribe',
    {
      plan_code: 'business',
      billing_cycle: 'monthly',
      extra_branches: 0,
      extra_terminals: 0,
      extra_employees: 0,
    },
    'alpha-upg-biz'
  );
  assert.equal(upgradeBiz.status, 201);
  assert.equal(upgradeBiz.data.quote.is_upgrade, true);
  assert.equal(upgradeBiz.data.quote.proration.is_prorated, true);
  assert.ok(upgradeBiz.data.quote.proration.unused_credit_minor > 0);
  assert.equal(upgradeBiz.data.entitlements.plan_code, 'business');
  assert.equal(upgradeBiz.data.entitlements.modules.payroll_hr, true);
  assertJournalBalanced(sqlite, upgradeBiz.data.invoice.tenant_journal_id);
  assertJournalBalanced(sqlite, upgradeBiz.data.invoice.platform_journal_id);

  // 8. Usage metering + idempotency + quota 402 enforcement
  const meter1 = await reqJson<{ ok: boolean; new_value: number }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/usage/meter',
    { metric_key: 'skus_used', delta: 5, source: 'catalog_add' },
    'alpha-mtr-1'
  );
  assert.equal(meter1.status, 200);
  assert.equal(meter1.data.new_value, 5);
  // Idempotent replay does NOT double-increment
  const meterReplay = await reqJson<{ ok: boolean; new_value: number }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/usage/meter',
    { metric_key: 'skus_used', delta: 5, source: 'catalog_add' },
    'alpha-mtr-1'
  );
  assert.equal(meterReplay.status, 200);
  assert.equal(meterReplay.data.new_value, 5);

  // Exceeding Free vertical SKU cap (150) triggers 402 QUOTA_EXCEEDED for beta after check
  const checkOver = await reqJson<{ ok: boolean; allowed: boolean; error?: { code: string } }>(
    env,
    'tok_beta_1',
    'POST',
    '/api/v2/entitlements/check',
    { metric_key: 'skus_used', projected_total: 151 }
  );
  assert.equal(checkOver.status, 402);
  assert.equal(checkOver.data.error?.code, 'QUOTA_EXCEEDED');

  // 9. Non-destructive downgrade to Free pauses excess cashiers/managers without deleting SKUs
  // Also insert an active SKU in vendor_skus to prove existing SKUs remain intact
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, branch_id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, published, updated_at
      ) VALUES ('biz_alpha', 'sku_keep_1', 'main', 'MF2KG', 'Maize Flour 2kg', 'Retail & Wholesale', 'pcs', 15000, 20000, 1, ?)`
    )
    .run(nowIso);

  const downgradeQueryStart = queryLog.length;
  const downRes = await reqJson<{
    ok: boolean;
    entitlements: {
      plan_code: string;
      credit_balance_minor: number;
      paused_staff_count: number;
    };
    staff_transition: { pausedIds: string[]; restoredIds: string[] };
  }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/subscribe',
    { plan_code: 'free', billing_cycle: 'monthly' },
    'alpha-down-free'
  );
  assert.equal(downRes.status, 201);
  assert.equal(downRes.data.entitlements.plan_code, 'free');
  assert.ok(downRes.data.entitlements.credit_balance_minor > 0);
  assert.ok(downRes.data.staff_transition.pausedIds.length >= 2);
  const downgradeStaffUpdates = queryLog
    .slice(downgradeQueryStart)
    .filter((sql) => /^\s*UPDATE shop_staff\s+SET active =/i.test(sql));
  assert.equal(downgradeStaffUpdates.length, 1, 'downgrade should group paused staff into one bounded UPDATE');
  assert.match(downgradeStaffUpdates[0], /id IN \(/i);
  const keptSku = sqlite
    .prepare("SELECT published, deleted_at FROM vendor_skus WHERE id = 'sku_keep_1'")
    .get() as { published: number; deleted_at: string | null };
  assert.equal(keptSku.published, 1);
  assert.equal(keptSku.deleted_at, null);

  // Re-subscribing to Growth automatically uses credit balance & restores paused staff
  const restoreQueryStart = queryLog.length;
  const upRestore = await reqJson<{
    ok: boolean;
    invoice: { applied_credit_balance_minor: number };
    staff_transition: { restoredIds: string[] };
  }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/subscribe',
    { plan_code: 'growth', billing_cycle: 'monthly', apply_credit_balance: true },
    'alpha-up-restore'
  );
  assert.equal(upRestore.status, 201);
  assert.ok(upRestore.data.invoice.applied_credit_balance_minor > 0);
  assert.ok(upRestore.data.staff_transition.restoredIds.length >= 2);
  const restoreStaffUpdates = queryLog
    .slice(restoreQueryStart)
    .filter((sql) => /^\s*UPDATE shop_staff\s+SET active =/i.test(sql));
  assert.equal(restoreStaffUpdates.length, 1, 'recovery should group restored staff into one bounded UPDATE');
  assert.match(restoreStaffUpdates[0], /id IN \(/i);

  // 10. Grace -> Suspension (403 for non-admin, 200 for admin) -> Reactivation -> Cancellation & Refund
  const nonAdminSusp = await reqJson(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/suspend',
    { business_id: 'biz_alpha', reason: 'Nope' },
    'alpha-susp-try'
  );
  assert.equal(nonAdminSusp.status, 403);

  const graceRes = await reqJson<{ ok: boolean; entitlements: { status: string } }>(
    env,
    'tok_admin_1',
    'POST',
    '/api/v2/entitlements/grace',
    { business_id: 'biz_alpha', grace_days: 4 },
    'adm-grace-1'
  );
  assert.equal(graceRes.status, 200);
  assert.equal(graceRes.data.entitlements.status, 'GRACE_PERIOD');

  const suspRes = await reqJson<{
    ok: boolean;
    entitlements: { status: string; is_suspended: boolean; modules: Record<string, boolean> };
    license: SignedOfflineLicense;
  }>(
    env,
    'tok_admin_1',
    'POST',
    '/api/v2/entitlements/suspend',
    { business_id: 'biz_alpha', reason: 'Chargeback review' },
    'adm-susp-1'
  );
  assert.equal(suspRes.status, 200);
  assert.equal(suspRes.data.entitlements.status, 'SUSPENDED');
  assert.equal(suspRes.data.entitlements.is_suspended, true);
  assert.equal(suspRes.data.entitlements.modules.pos, false);
  assert.equal(suspRes.data.license.payload.grace_days, 0);
  const suspLicenseEval = evaluateOfflineLicenseState({
    license: suspRes.data.license,
    signatureValid: true,
    nowMs: Date.now(),
  });
  assert.equal(suspLicenseEval.allowed, false);

  // Refreshing offline license while suspended returns 402
  const licSusp = await reqJson(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/offline-license/refresh',
    {},
    'alpha-lic-susp'
  );
  assert.equal(licSusp.status, 402);

  // Reactivate & verify signed offline grace license passes HMAC verification + rejects backward clock tamper
  const reactRes = await reqJson<{
    ok: boolean;
    entitlements: { status: string; is_suspended: boolean };
    license: SignedOfflineLicense;
  }>(env, 'tok_alpha_1', 'POST', '/api/v2/entitlements/reactivate', {}, 'alpha-react-1');
  assert.equal(reactRes.status, 200);
  assert.equal(reactRes.data.entitlements.status, 'ACTIVE');
  assert.equal(reactRes.data.entitlements.is_suspended, false);

  const verifiedSig = await verifyOfflineLicenseSignature(
    reactRes.data.license,
    'test_maze_license_hmac_secret_32_ok'
  );
  assert.equal(verifiedSig, true);

  const tamperedClockState = evaluateOfflineLicenseState({
    license: reactRes.data.license,
    signatureValid: verifiedSig,
    nowMs: Date.now() - 10 * 86_400_000,
    lastSeenMs: Date.now(),
  });
  assert.equal(tamperedClockState.status, 'clock_tampered');
  assert.equal(tamperedClockState.allowed, false);

  // Partial refund with proportional tax & balanced GL reversal journals
  const refundRes = await reqJson<{
    ok: boolean;
    refund: { amount_minor: number; tax_minor: number; net_minor: number; tenant_journal_id: string; platform_journal_id: string };
    invoice: { status: string };
  }>(
    env,
    'tok_admin_1',
    'POST',
    '/api/v2/entitlements/refund',
    {
      business_id: 'biz_alpha',
      invoice_id: subStarter.data.invoice.id,
      amount_minor: 50000,
      reason: 'Goodwill partial credit',
    },
    'adm-ref-1'
  );
  assert.equal(refundRes.status, 201);
  assert.equal(refundRes.data.invoice.status, 'PARTIALLY_REFUNDED');
  assert.equal(refundRes.data.refund.net_minor + refundRes.data.refund.tax_minor, 50000);
  assertJournalBalanced(sqlite, refundRes.data.refund.tenant_journal_id);
  assertJournalBalanced(sqlite, refundRes.data.refund.platform_journal_id);

  // Cancel at period end preserves active access, then full history is recorded
  const cancelRes = await reqJson<{
    ok: boolean;
    entitlements: { cancel_at_period_end: boolean; modules: Record<string, boolean> };
  }>(
    env,
    'tok_alpha_1',
    'POST',
    '/api/v2/entitlements/cancel',
    { immediate: false, reason: 'Switching next cycle' },
    'alpha-cancel-end'
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.data.entitlements.cancel_at_period_end, true);
  assert.equal(cancelRes.data.entitlements.modules.pos, true);

  const histRes = await reqJson<{
    ok: boolean;
    history: Array<{ event_type: string }>;
  }>(env, 'tok_alpha_1', 'GET', '/api/v2/entitlements/history');
  assert.equal(histRes.status, 200);
  const eventTypes = new Set(histRes.data.history.map((h) => h.event_type));
  for (const expected of [
    'TRIAL_STARTED',
    'UPGRADED',
    'DOWNGRADED',
    'ADDON_ACTIVATED',
    'GRACE_ENTERED',
    'SUSPENDED',
    'REACTIVATED',
    'REFUNDED',
    'CANCELLED',
  ]) {
    assert.ok(eventTypes.has(expected), `Expected history event ${expected}`);
  }
});


test('admin deep summary bulk-hydrates missing vendor quota snapshots', async () => {
  const { sqlite, env, queryLog } = createMigratedTestEnv();
  const nowIso = new Date().toISOString();
  const vendorUids = ['summary_vendor_a', 'summary_vendor_b', 'summary_vendor_c'];
  try {
    seedAccount(sqlite, {
      uid: 'summary_admin',
      username: 'summaryadmin',
      token: 'summary_admin_token',
      role: 'admin',
    });
    for (let i = 0; i < vendorUids.length; i += 1) {
      const uid = vendorUids[i];
      seedAccount(sqlite, { uid, username: `summaryvendor${i + 1}`, token: `summary_vendor_token_${i + 1}` });
      sqlite.prepare(
        'INSERT INTO vendor_states (uid, payload, updated) VALUES (?, ?, ?)'
      ).run(
        uid,
        JSON.stringify({
          skus: [{ id: `sku_${uid}` }],
          subscription_tier: 'free',
          subscription_billing: 'monthly',
          subscription_paid_until: null,
        }),
        nowIso
      );
      sqlite.prepare(
        `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
         VALUES (?, ?, ?, 'manager', 'salt', 'hash', 1, 'active', ?),
                (?, ?, ?, 'cashier', 'salt', 'hash', 1, 'active', ?)`
      ).run(
        `mgr_${uid}`, uid, `Manager ${uid}`, nowIso,
        `cash_${uid}`, uid, `Cashier ${uid}`, nowIso
      );
      sqlite.prepare('DELETE FROM vendor_quota_snapshot WHERE uid = ?').run(uid);
    }

    const before = queryLog.length;
    const response = await reqJson<{ ok?: boolean }>(
      env,
      'summary_admin_token',
      'GET',
      '/api/admin/deep-summary'
    );
    assert.equal(response.status, 200);

    const summaryQueries = queryLog.slice(before);
    assert.equal(
      summaryQueries.filter((sql) => /FROM vendor_states\s+WHERE uid IN/i.test(sql)).length,
      1,
      'Missing vendor states should be hydrated with one bounded read.'
    );
    assert.equal(
      summaryQueries.filter((sql) => /FROM shop_staff\s+WHERE shop_uid IN/i.test(sql)).length,
      1,
      'Missing staff counts should be hydrated with one grouped aggregate.'
    );
    assert.equal(
      summaryQueries.filter((sql) => /FROM vendor_states\s+WHERE uid = \?/i.test(sql)).length,
      0,
      'The normal path must not load vendor state once per vendor.'
    );
    assert.equal(
      summaryQueries.filter((sql) => /FROM shop_staff\s+WHERE shop_uid = \?/i.test(sql)).length,
      0,
      'The normal path must not load staff rows once per vendor.'
    );
    const snapshots = sqlite.prepare(
      `SELECT uid, sku_count, staff_count, manager_count
       FROM vendor_quota_snapshot WHERE uid IN (?, ?, ?) ORDER BY uid`
    ).all(...vendorUids) as Array<{
      uid: string; sku_count: number; staff_count: number; manager_count: number;
    }>;
    assert.equal(snapshots.length, 3);
    assert.ok(snapshots.every((row) => row.sku_count === 1));
    assert.ok(snapshots.every((row) => row.staff_count === 2));
    assert.ok(snapshots.every((row) => row.manager_count === 1));
  } finally {
    sqlite.close();
  }
});


test('legacy subscription activation groups staff downgrade status writes', async () => {
  const { sqlite, env, queryLog } = createMigratedTestEnv();
  const token = 'legacy_staff_group_token';
  const uid = 'legacy_staff_group_biz';
  const nowIso = new Date().toISOString();
  try {
    seedAccount(sqlite, { uid, username: 'legacy_staff_group_shop', token });
    for (let i = 0; i < 20; i += 1) {
      sqlite.prepare(
        `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
         VALUES (?, ?, ?, 'cashier', 'salt', 'hash', 1, 'active', ?)`
      ).run(`legacy_staff_${i + 1}`, uid, `Cashier ${i + 1}`, nowIso);
    }

    const before = queryLog.length;
    const response = await reqJson<{
      ok?: boolean;
      pending?: boolean;
    }>(
      env,
      token,
      'POST',
      '/api/business/subscription/checkout',
      { tier: 'free', billing: 'monthly', method: 'cash' }
    );
    assert.equal(response.status, 200);
    assert.equal(response.json.pending, false);

    const updates = queryLog.slice(before);
    const groupedUpdates = updates.filter((sql) =>
      /UPDATE shop_staff\s+SET active = \?, status = \?\s+WHERE shop_uid = \? AND id IN/i.test(sql)
    );
    assert.equal(groupedUpdates.length, 1);
    assert.equal(
      updates.filter((sql) => /UPDATE shop_staff SET active = [01], status = '[^']+' WHERE id = \? AND shop_uid = \?/i.test(sql)).length,
      0,
      'Normal downgrade should not issue one staff update per person.'
    );
    const paused = sqlite.prepare(
      "SELECT COUNT(*) AS cnt FROM shop_staff WHERE shop_uid = ? AND active = 0 AND status = 'paused_by_downgrade'"
    ).get(uid) as { cnt: number };
    assert.ok(paused.cnt > 0);
  } finally {
    sqlite.close();
  }
});

