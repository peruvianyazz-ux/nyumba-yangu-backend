import { isAssignableRole } from '../../../src/shared/orgRbac/assignableRoles.ts';
import { normalizeBusinessVerticalId } from '../../../src/shared/businessVerticals.ts';
import { resolveSecretWithKvFallback } from '../../../src/shared/runtimeEnv.ts';
import {
  assertFeatureGateEntitled,
  assertMeteredQuota,
  assertModuleEntitled,
  buildPlanCatalogItems,
  buildPlatformSubscriptionJournalInput,
  buildPlatformSubscriptionRefundJournalInput,
  buildTenantSubscriptionJournalInput,
  buildTenantSubscriptionRefundJournalInput,
  computeSubscriptionQuote,
  EntitlementError,
  evaluateBusinessEntitlementsPure,
  isoDateFromMs,
  isRowActiveFlag,
  listEffectiveAddons,
  resolveEffectiveAddon,
  resolveEffectiveBillingRule,
  resolveEffectivePlan,
  resolveEffectiveTaxPolicy,
} from '../../../src/shared/entitlements/engine.ts';
import type {
  BillingCycle,
  BusinessSubscriptionAddonRow,
  BusinessSubscriptionRow,
  BusinessUsageMetersRow,
  EntitlementMetricKey,
  EvaluatedBusinessEntitlements,
  EvaluatedPlanCatalogItem,
  PlanEntitlementRow,
  PlanVerticalSkuCapRow,
  ResolvedTaxPolicy,
  SubscriptionAddonRow,
  SubscriptionBillingRuleRow,
  SubscriptionDiscountRow,
  SubscriptionHistoryEventType,
  SubscriptionHistoryRow,
  SubscriptionInvoiceLineRow,
  SubscriptionInvoiceRow,
  SubscriptionPlanRow,
  SubscriptionQuoteResult,
  SubscriptionRefundRow,
  TaxRateRuleRow,
} from '../../../src/shared/entitlements/types.ts';
import type { CoaAccountPostable } from '../../../src/shared/accounting/posting.ts';
import { seedAdminSaasChartOfAccounts } from '../../../src/shared/erpAccounting.ts';
import { signOfflineLicense } from '../../../src/shared/offlineLicense.ts';
import {
  computeDowngradeStaffTransition,
  DAY_MS,
  DEFAULT_OFFLINE_GRACE_DAYS,
} from '../../../src/shared/subscriptionEntitlements.ts';
import type {
  BusinessFeatureGates,
  EtimsBillingSource,
  SignedOfflineLicense,
  SubscriptionTierId,
  VendorStaffMember,
  VendorSubscriptionOverride,
} from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  resolvePlatformTargetBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  resolveBranchId,
  resolveBusinessId,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';

export interface LoadedEntitlementsCatalog {
  plans: SubscriptionPlanRow[];
  planEntitlements: PlanEntitlementRow[];
  verticalCaps: PlanVerticalSkuCapRow[];
  addonsCatalog: SubscriptionAddonRow[];
  billingRules: SubscriptionBillingRuleRow[];
  taxRateRules: TaxRateRuleRow[];
}

const CATALOG_TTL_MS = 60_000;
const catalogCache = new WeakMap<Env['DB'], { at: number; value: Promise<LoadedEntitlementsCatalog> }>();

/** Call after changing plans, caps, add-ons, billing or tax rules. Other isolates catch up within the TTL. */
export function forgetEntitlementsCatalog(db: Env['DB']): void {
  catalogCache.delete(db);
}

/** Plan tables are a few hundred rows that almost never change, and most requests need them. */
export function loadEntitlementsCatalog(db: Env['DB']): Promise<LoadedEntitlementsCatalog> {
  const cached = catalogCache.get(db);
  if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.value;
  const value = readEntitlementsCatalog(db);
  catalogCache.set(db, { at: Date.now(), value });
  value.then(
    // A failed or empty read is not worth keeping.
    (catalog) => {
      if (catalog.plans.length === 0 || catalog.planEntitlements.length === 0) catalogCache.delete(db);
    },
    () => catalogCache.delete(db)
  );
  return value;
}

async function readEntitlementsCatalog(db: Env['DB']): Promise<LoadedEntitlementsCatalog> {
  const [plansRes, entRes, vertRes, addonsRes, rulesRes, taxRes] = await Promise.all([
    db
      .prepare('SELECT * FROM subscription_plans WHERE active = 1 ORDER BY tier_rank ASC, effective_from DESC LIMIT 100')
      .all<SubscriptionPlanRow>()
      .catch(() => ({ results: [] as SubscriptionPlanRow[] })),
    db
      .prepare('SELECT * FROM plan_entitlements WHERE active = 1 ORDER BY effective_from DESC LIMIT 500')
      .all<PlanEntitlementRow>()
      .catch(() => ({ results: [] as PlanEntitlementRow[] })),
    db
      .prepare('SELECT * FROM plan_vertical_sku_caps WHERE active = 1 ORDER BY effective_from DESC LIMIT 500')
      .all<PlanVerticalSkuCapRow>()
      .catch(() => ({ results: [] as PlanVerticalSkuCapRow[] })),
    db
      .prepare('SELECT * FROM subscription_addons WHERE active = 1 ORDER BY effective_from DESC LIMIT 100')
      .all<SubscriptionAddonRow>()
      .catch(() => ({ results: [] as SubscriptionAddonRow[] })),
    db
      .prepare('SELECT * FROM subscription_billing_rules WHERE active = 1 ORDER BY effective_from DESC LIMIT 100')
      .all<SubscriptionBillingRuleRow>()
      .catch(() => ({ results: [] as SubscriptionBillingRuleRow[] })),
    db
      .prepare('SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status, note, updated_at FROM tax_rate_rules ORDER BY effective_from DESC LIMIT 100')
      .all<TaxRateRuleRow>()
      .catch(() => ({ results: [] as TaxRateRuleRow[] })),
  ]);

  return {
    plans: plansRes.results || [],
    planEntitlements: entRes.results || [],
    verticalCaps: vertRes.results || [],
    addonsCatalog: addonsRes.results || [],
    billingRules: rulesRes.results || [],
    taxRateRules: taxRes.results || [],
  };
}

interface UserMetaRow {
  uid: string;
  username: string;
  admin: number;
  vendor_profile: string | null;
}

interface LegacyEtimsRow {
  etims_enabled: number;
  etims_expires_at: string | null;
  etims_source: string | null;
  etims_override_reason?: string | null;
  override_reason?: string | null;
}

interface LegacyQuotaSnapshotRow {
  uid: string;
  sku_count: number;
  staff_count: number;
  manager_count: number;
  paid_until: string | null;
}

function parseVendorProfileJson(raw: string | null | undefined): {
  business_type?: string | null;
  growth_trial_started_at?: string | null;
  growth_trial_ends_at?: string | null;
} {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      return {
        business_type: typeof parsed.business_type === 'string' ? parsed.business_type : null,
        growth_trial_started_at:
          typeof parsed.growth_trial_started_at === 'string' ? parsed.growth_trial_started_at : null,
        growth_trial_ends_at:
          typeof parsed.growth_trial_ends_at === 'string' ? parsed.growth_trial_ends_at : null,
      };
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

async function resolveWorkerLicenseSecret(env: Env): Promise<string> {
  const kvKey = 'sys:license_hmac_key';
  return resolveSecretWithKvFallback({
    chain: [
      { name: 'MAZE_LICENSE_SECRET', value: env.MAZE_LICENSE_SECRET },
      { name: 'DARAJA_KEK_SECRET', value: env.DARAJA_KEK_SECRET },
      { name: 'ETIMS_KEK_SECRET', value: env.ETIMS_KEK_SECRET },
    ],
    missingLabel: 'MAZE_LICENSE_SECRET',
    input: env,
    readExisting: async () => {
      const existing = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return existing?.v;
    },
    generateAndStore: async () => {
      const arr = new Uint8Array(32);
      crypto.getRandomValues(arr);
      const generated = [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
      await env.DB.prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(kvKey, generated)
        .run()
        .catch(() => undefined);
      const reRead = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return reRead?.v || generated;
    },
  });
}

export interface LegacyVendorStateSnapshot {
  skus?: unknown[];
  /** Set when products live in their own table; the list above is then empty. */
  rows_store?: boolean;
  product_count?: number;
  license?: SignedOfflineLicense | null;
  subscription_tier?: SubscriptionTierId;
  subscription_billing?: 'monthly' | 'annual';
  subscription_paid_until?: string | null;
  subscription_override?: VendorSubscriptionOverride | null;
  etims_enabled?: boolean;
  etims_expires_at?: string | null;
  etims_source?: EtimsBillingSource;
  etims_override_reason?: string | null;
}

function legacyProductCount(state: Partial<LegacyVendorStateSnapshot> | null | undefined): number {
  if (state?.rows_store) return Number(state.product_count) || 0;
  return Array.isArray(state?.skus) ? state!.skus!.length : 0;
}

function parseLegacyStateDoc(payload: string | null | undefined): Partial<LegacyVendorStateSnapshot> | null {
  if (!payload) return null;
  try {
    return JSON.parse(payload) as Partial<LegacyVendorStateSnapshot>;
  } catch {
    return null;
  }
}

export async function ensureTenantAndPlatformBillingCoa(
  db: Env['DB'],
  businessId: string
): Promise<{
  tenantCoa: CoaAccountPostable[];
  platformCoa: CoaAccountPostable[];
}> {
  let tenantCoa = await ensureBusinessCoa(db, businessId);
  const tenantCodes = new Set(tenantCoa.map((c) => c.account_code));
  const nowIso = new Date().toISOString();

  if (!tenantCodes.has('5232')) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, normal_balance,
          parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
        ) VALUES (?, '5232', 'POS & ERP Subscription Expense', 'EXPENSE', 'DEBIT', 'DEBIT', '5205', 3, 'operating_expense', 'core', '["core","saas","subscription"]', 1, 1, 1, ?, ?)`
      )
      .bind(businessId, nowIso, nowIso)
      .run()
      .catch(() => undefined);
    tenantCoa = await ensureBusinessCoa(db, businessId);
  }

  const platRes = await db
    .prepare(
      `SELECT business_id, account_code, name, account_type, normal_side, is_postable, active
       FROM coa_accounts
       WHERE business_id = '__platform_admin__' AND active = 1
       LIMIT 100`
    )
    .all<CoaAccountPostable>()
    .catch(() => ({ results: [] as CoaAccountPostable[] }));

  let platformCoa = platRes.results || [];
  if (platformCoa.length < 6) {
    const seeded = seedAdminSaasChartOfAccounts('__platform_admin__');
    await runBatches(
      db,
      seeded.map((a) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO coa_accounts (
              business_id, account_code, name, account_type, normal_side, normal_balance,
              parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?)`
          )
          .bind(
            '__platform_admin__',
            a.account_code,
            a.name,
            a.account_type,
            a.normal_side,
            a.normal_balance || a.normal_side,
            a.parent_code ?? null,
            a.level ?? 3,
            a.subtype || null,
            a.vertical_tag || 'admin_saas',
            JSON.stringify(a.tags || ['admin_saas']),
            nowIso,
            nowIso
          )
      )
    ).catch(() => undefined);
    const reloaded = await db
      .prepare(
        `SELECT business_id, account_code, name, account_type, normal_side, is_postable, active
         FROM coa_accounts
         WHERE business_id = '__platform_admin__' AND active = 1
         LIMIT 100`
      )
      .all<CoaAccountPostable>()
      .catch(() => ({ results: [] as CoaAccountPostable[] }));
    platformCoa = reloaded.results || [];
  }

  return { tenantCoa, platformCoa };
}

export async function refreshBusinessUsageMeters(
  db: Env['DB'],
  businessId: string
): Promise<BusinessUsageMetersRow> {
  const nowIso = new Date().toISOString();
  const ym = nowIso.slice(0, 7);

  const [skuCountRow, branchCountRow, termCountRow, staffRowsRes, storageRow, stateRow, existingMeter] =
    await Promise.all([
      db
        .prepare('SELECT COUNT(*) AS cnt FROM vendor_skus WHERE business_id = ?')
        .bind(businessId)
        .first<{ cnt: number }>()
        .catch(() => null),
      db
        .prepare('SELECT COUNT(*) AS cnt FROM branches WHERE business_id = ? AND active = 1')
        .bind(businessId)
        .first<{ cnt: number }>()
        .catch(() => null),
      db
        .prepare('SELECT COUNT(*) AS cnt FROM terminals WHERE business_id = ? AND active = 1')
        .bind(businessId)
        .first<{ cnt: number }>()
        .catch(() => null),
      db
        .prepare('SELECT role, active FROM shop_staff WHERE shop_uid = ? LIMIT 200')
        .bind(businessId)
        .all<{ role: string; active: number }>()
        .catch(() => ({ results: [] as { role: string; active: number }[] })),
      db
        .prepare('SELECT used_bytes FROM tenant_storage_usage WHERE business_id = ? LIMIT 1')
        .bind(businessId)
        .first<{ used_bytes: number }>()
        .catch(() => null),
      db
        .prepare('SELECT payload FROM vendor_states WHERE uid = ? LIMIT 1')
        .bind(businessId)
        .first<{ payload: string }>()
        .catch(() => null),
      db
        .prepare('SELECT * FROM business_usage_meters WHERE business_id = ? LIMIT 1')
        .bind(businessId)
        .first<BusinessUsageMetersRow>()
        .catch(() => null),
    ]);

  const legacyState = parseLegacyStateDoc(stateRow?.payload);
  const legacySkuLen = legacyProductCount(legacyState);
  const skusUsed = Math.max(Number(skuCountRow?.cnt || 0), legacySkuLen);
  const branchesUsed = Math.max(1, Number(branchCountRow?.cnt || 0));
  const terminalsUsed = Math.max(1, Number(termCountRow?.cnt || 0));

  const staffList = staffRowsRes.results || [];
  const activeStaff = staffList.filter((s) => Number(s.active) !== 0);
  const managersUsed = activeStaff.filter((s) => s.role === 'manager').length;
  const employeesUsed = Math.max(
    1,
    activeStaff.filter((s) => s.role !== 'manager').length || 0
  );
  const storageBytesUsed = Math.max(0, Number(storageRow?.used_bytes || 0));
  const etimsSubmissionsMonth =
    existingMeter?.etims_period_ym === ym ? Math.max(0, Number(existingMeter.etims_submissions_month || 0)) : 0;

  const row: BusinessUsageMetersRow = {
    business_id: businessId,
    branch_id: existingMeter?.branch_id || 'main',
    skus_used: skusUsed,
    branches_used: branchesUsed,
    terminals_used: terminalsUsed,
    employees_used: employeesUsed,
    managers_used: managersUsed,
    storage_bytes_used: storageBytesUsed,
    etims_submissions_month: etimsSubmissionsMonth,
    etims_period_ym: ym,
    last_metered_at: nowIso,
    updated_at: nowIso,
  };

  await db
    .prepare(
      `INSERT INTO business_usage_meters (
        business_id, branch_id, skus_used, branches_used, terminals_used,
        employees_used, managers_used, storage_bytes_used,
        etims_submissions_month, etims_period_ym, last_metered_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id) DO UPDATE SET
        skus_used = excluded.skus_used,
        branches_used = excluded.branches_used,
        terminals_used = excluded.terminals_used,
        employees_used = excluded.employees_used,
        managers_used = excluded.managers_used,
        storage_bytes_used = excluded.storage_bytes_used,
        etims_submissions_month = excluded.etims_submissions_month,
        etims_period_ym = excluded.etims_period_ym,
        last_metered_at = excluded.last_metered_at,
        updated_at = excluded.updated_at`
    )
    .bind(
      row.business_id,
      row.branch_id,
      row.skus_used,
      row.branches_used,
      row.terminals_used,
      row.employees_used,
      row.managers_used,
      row.storage_bytes_used,
      row.etims_submissions_month,
      row.etims_period_ym,
      row.last_metered_at,
      row.updated_at
    )
    .run()
    .catch(() => undefined);

  return row;
}

export async function evaluateBusinessEntitlementsFromWorker(
  db: Env['DB'],
  businessId: string,
  opts?: {
    username?: string | null;
    admin?: boolean | number | null;
    vendorProfileRaw?: string | null;
    legacyState?: LegacyVendorStateSnapshot | null;
    staffRows?: VendorStaffMember[];
    catalog?: LoadedEntitlementsCatalog;
    nowMs?: number;
  }
): Promise<EvaluatedBusinessEntitlements> {
  const nowMs = opts?.nowMs ?? Date.now();

  const [
    catalog,
    userRow,
    subRow,
    addonsRes,
    meterRow,
    overrideRow,
    etimsRow,
    quotaRow,
    staffRes,
    legacyStateRow,
  ] = await Promise.all([
    opts?.catalog ? Promise.resolve(opts.catalog) : loadEntitlementsCatalog(db),
    opts?.username !== undefined
      ? Promise.resolve<UserMetaRow>({
          uid: businessId,
          username: opts.username || businessId,
          admin: opts.admin ? 1 : 0,
          vendor_profile: opts.vendorProfileRaw ?? null,
        })
      : db
          .prepare('SELECT uid, username, admin, vendor_profile FROM users WHERE uid = ? LIMIT 1')
          .bind(businessId)
          .first<UserMetaRow>()
          .catch(() => null),
    db
      .prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
      .bind(businessId)
      .first<BusinessSubscriptionRow>()
      .catch(() => null),
    db
      .prepare('SELECT * FROM business_subscription_addons WHERE business_id = ? LIMIT 50')
      .bind(businessId)
      .all<BusinessSubscriptionAddonRow>()
      .catch(() => ({ results: [] as BusinessSubscriptionAddonRow[] })),
    db
      .prepare('SELECT * FROM business_usage_meters WHERE business_id = ? LIMIT 1')
      .bind(businessId)
      .first<BusinessUsageMetersRow>()
      .catch(() => null),
    db
      .prepare('SELECT * FROM vendor_subscription_overrides WHERE uid = ? LIMIT 1')
      .bind(businessId)
      .first<VendorSubscriptionOverride>()
      .catch(() => null),
    db
      .prepare('SELECT * FROM vendor_etims_billing WHERE uid = ? LIMIT 1')
      .bind(businessId)
      .first<LegacyEtimsRow>()
      .catch(() => null),
    db
      .prepare('SELECT uid, sku_count, staff_count, manager_count, paid_until FROM vendor_quota_snapshot WHERE uid = ? LIMIT 1')
      .bind(businessId)
      .first<LegacyQuotaSnapshotRow>()
      .catch(() => null),
    opts?.staffRows
      ? Promise.resolve({ results: opts.staffRows })
      : db
          .prepare('SELECT id, shop_uid, name, role, active, status, created FROM shop_staff WHERE shop_uid = ? LIMIT 200')
          .bind(businessId)
          .all<{ id: string; shop_uid: string; name: string; role: string; active: number; status?: string; created: string }>()
          .catch(() => ({ results: [] as { id: string; shop_uid: string; name: string; role: string; active: number; status?: string; created: string }[] })),
    opts?.legacyState
      ? Promise.resolve(null)
      : db
          .prepare('SELECT payload FROM vendor_states WHERE uid = ? LIMIT 1')
          .bind(businessId)
          .first<{ payload: string }>()
          .catch(() => null),
  ]);

  const prof = parseVendorProfileJson(userRow?.vendor_profile ?? opts?.vendorProfileRaw);
  const legacyState = opts?.legacyState ?? parseLegacyStateDoc(legacyStateRow?.payload);

  const mappedStaff: Array<Pick<VendorStaffMember, 'id' | 'role' | 'active' | 'status'>> =
    (opts?.staffRows || (staffRes.results || [])).map((s) => ({
      id: s.id,
      role: (isAssignableRole(s.role)
        ? s.role
        : 'cashier') as VendorStaffMember['role'],
      active: Boolean(typeof s.active === 'boolean' ? s.active : Number(s.active) !== 0),
      status: s.status === 'paused_by_downgrade' ? 'paused_by_downgrade' : 'active',
    }));

  const resolvedMeter: BusinessUsageMetersRow | null = meterRow || {
    business_id: businessId,
    branch_id: 'main',
    skus_used: Math.max(
      Number(quotaRow?.sku_count || 0),
      legacyProductCount(legacyState)
    ),
    branches_used: 1,
    terminals_used: 1,
    employees_used: Math.max(1, Number(quotaRow?.staff_count || 1)),
    managers_used: Math.max(0, Number(quotaRow?.manager_count || 0)),
    storage_bytes_used: 0,
    etims_submissions_month: 0,
    etims_period_ym: isoDateFromMs(nowMs).slice(0, 7),
    last_metered_at: new Date(nowMs).toISOString(),
    updated_at: new Date(nowMs).toISOString(),
  };

  const legacyPaidUntil =
    quotaRow?.paid_until ||
    legacyState?.subscription_paid_until ||
    (legacyState?.license?.payload?.tier === legacyState?.subscription_tier &&
    Number.isFinite(legacyState?.license?.payload?.expires_at_ms)
      ? new Date(Number(legacyState!.license!.payload.expires_at_ms)).toISOString()
      : null);

  return evaluateBusinessEntitlementsPure({
    businessId,
    username: userRow?.username ?? opts?.username,
    admin: Boolean(userRow?.admin ?? opts?.admin),
    businessType: prof.business_type,
    subscription: subRow,
    plans: catalog.plans,
    planEntitlements: catalog.planEntitlements,
    verticalCaps: catalog.verticalCaps,
    addonsCatalog: catalog.addonsCatalog,
    businessAddons: addonsRes.results || [],
    billingRules: catalog.billingRules,
    usageMeters: resolvedMeter,
    override: overrideRow || legacyState?.subscription_override || null,
    legacyTier: legacyState?.subscription_tier,
    legacyBilling: legacyState?.subscription_billing,
    legacyPaidUntil,
    legacyTrialStartedAt: prof.growth_trial_started_at || null,
    legacyTrialEndsAt: prof.growth_trial_ends_at || null,
    legacyEtimsEnabled: etimsRow ? Boolean(etimsRow.etims_enabled) : legacyState?.etims_enabled,
    legacyEtimsExpiresAt: etimsRow?.etims_expires_at ?? legacyState?.etims_expires_at ?? null,
    legacyEtimsSource: etimsRow?.etims_source ?? legacyState?.etims_source ?? null,
    legacyEtimsOverrideReason:
      etimsRow?.etims_override_reason ??
      etimsRow?.override_reason ??
      legacyState?.etims_override_reason ??
      null,
    staff: mappedStaff,
    nowMs,
  });
}

function rethrowEntitlementError(err: unknown): never {
  if (err instanceof EntitlementError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

export async function requireEntitlementModule(
  db: Env['DB'],
  businessId: string,
  moduleKey: string
): Promise<EvaluatedBusinessEntitlements> {
  const ent = await evaluateBusinessEntitlementsFromWorker(db, businessId);
  try {
    assertModuleEntitled(ent, moduleKey);
  } catch (err) {
    rethrowEntitlementError(err);
  }
  return ent;
}

export async function requireEntitlementGate(
  db: Env['DB'],
  businessId: string,
  gateKey: keyof BusinessFeatureGates
): Promise<EvaluatedBusinessEntitlements> {
  const ent = await evaluateBusinessEntitlementsFromWorker(db, businessId);
  try {
    assertFeatureGateEntitled(ent, gateKey);
  } catch (err) {
    rethrowEntitlementError(err);
  }
  return ent;
}

export async function requireEntitlementQuota(
  db: Env['DB'],
  businessId: string,
  metricKey: EntitlementMetricKey,
  projectedTotal: number
): Promise<EvaluatedBusinessEntitlements> {
  const ent = await evaluateBusinessEntitlementsFromWorker(db, businessId);
  try {
    assertMeteredQuota(ent, metricKey, projectedTotal);
  } catch (err) {
    rethrowEntitlementError(err);
  }
  return ent;
}

function buildHistoryStmt(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    eventType: SubscriptionHistoryEventType;
    planCode: string;
    previousPlanCode?: string | null;
    statusBefore?: string | null;
    statusAfter?: string | null;
    deltaMinor?: number;
    invoiceId?: string | null;
    refundId?: string | null;
    journalId?: string | null;
    beforeObj?: unknown;
    afterObj?: unknown;
    reason?: string | null;
    actorUid?: string | null;
    idempotencyKey?: string | null;
    nowIso: string;
  }
): D1Statement {
  const id = nextId('subhist');
  return db
    .prepare(
      `INSERT INTO subscription_history (
        id, business_id, branch_id, event_type, plan_code, previous_plan_code,
        status_before, status_after, delta_minor, invoice_id, refund_id, journal_id,
        before_json, after_json, reason, actor_uid, idempotency_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      opts.businessId,
      opts.branchId,
      opts.eventType,
      opts.planCode,
      opts.previousPlanCode ?? null,
      opts.statusBefore ?? null,
      opts.statusAfter ?? null,
      Math.trunc(opts.deltaMinor || 0),
      opts.invoiceId ?? null,
      opts.refundId ?? null,
      opts.journalId ?? null,
      opts.beforeObj !== undefined ? JSON.stringify(opts.beforeObj) : null,
      opts.afterObj !== undefined ? JSON.stringify(opts.afterObj) : null,
      opts.reason ?? null,
      opts.actorUid ?? null,
      opts.idempotencyKey ?? null,
      opts.nowIso
    );
}

async function syncDowngradeAndLegacySnapshots(
  db: Env['DB'],
  businessId: string,
  entitlements: EvaluatedBusinessEntitlements,
  actorUid: string,
  nowIso: string
): Promise<{ pausedIds: string[]; restoredIds: string[] }> {
  const staffRes = await db
    .prepare('SELECT id, shop_uid, name, role, active, status, created FROM shop_staff WHERE shop_uid = ? LIMIT 200')
    .bind(businessId)
    .all<{
      id: string;
      shop_uid: string;
      name: string;
      role: string;
      active: number;
      status?: string;
      created: string;
    }>()
    .catch(() => ({ results: [] }));

  const mapped: Array<Pick<VendorStaffMember, 'id' | 'role' | 'active' | 'status'>> = (
    staffRes.results || []
  ).map((s) => ({
    id: s.id,
    role: (isAssignableRole(s.role)
      ? s.role
      : 'cashier') as VendorStaffMember['role'],
    active: Number(s.active) !== 0,
    status: s.status === 'paused_by_downgrade' ? 'paused_by_downgrade' : 'active',
  }));

  const transition = computeDowngradeStaffTransition({
    staff: mapped,
    entitlements,
  });

  const stmts: D1Statement[] = [];
  // The staff roster is capped at 200 rows. Group status transitions into bounded
  // tenant-scoped UPDATEs instead of preparing one statement per changed employee.
  // 80 IDs + shop_uid stays safely below D1's 100-bind statement limit.
  const appendStaffStatusUpdates = (
    staffIds: readonly string[],
    active: 0 | 1,
    status: 'paused_by_downgrade' | 'active'
  ) => {
    for (let offset = 0; offset < staffIds.length; offset += 80) {
      const chunk = staffIds.slice(offset, offset + 80);
      if (chunk.length === 0) continue;
      stmts.push(
        db
          .prepare(
            `UPDATE shop_staff
             SET active = ${active}, status = '${status}'
             WHERE shop_uid = ? AND id IN (${chunk.map(() => '?').join(', ')})`
          )
          .bind(businessId, ...chunk)
      );
    }
  };
  appendStaffStatusUpdates(transition.pausedIds, 0, 'paused_by_downgrade');
  appendStaffStatusUpdates(transition.restoredIds, 1, 'active');

  if (transition.pausedIds.length > 0) {
    stmts.push(
      buildHistoryStmt(db, {
        businessId,
        branchId: 'main',
        eventType: 'STAFF_PAUSED_BY_DOWNGRADE',
        planCode: entitlements.plan_code,
        afterObj: { paused_staff_ids: transition.pausedIds },
        reason: `Non-destructive downgrade paused ${transition.pausedIds.length} staff seat(s).`,
        actorUid,
        nowIso,
      })
    );
  }
  if (transition.restoredIds.length > 0) {
    stmts.push(
      buildHistoryStmt(db, {
        businessId,
        branchId: 'main',
        eventType: 'STAFF_RESTORED',
        planCode: entitlements.plan_code,
        afterObj: { restored_staff_ids: transition.restoredIds },
        reason: `Restored ${transition.restoredIds.length} staff seat(s) after entitlement recovery.`,
        actorUid,
        nowIso,
      })
    );
  }

  // Sync legacy vendor_quota_snapshot & vendor_etims_billing so existing queries remain consistent
  stmts.push(
    db
      .prepare(
        `INSERT INTO vendor_quota_snapshot (uid, sku_count, staff_count, manager_count, paid_until, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET
           sku_count = excluded.sku_count,
           staff_count = excluded.staff_count,
           manager_count = excluded.manager_count,
           paid_until = excluded.paid_until,
           updated_at = excluded.updated_at`
      )
      .bind(
        businessId,
        entitlements.sku_count,
        entitlements.active_cashier_count,
        entitlements.active_manager_count,
        entitlements.paid_until,
        nowIso
      )
  );

  // Sync legacy vendor_states JSON metadata if row exists (never invent a new row)
  const vsRow = await db
    .prepare('SELECT payload FROM vendor_states WHERE uid = ? LIMIT 1')
    .bind(businessId)
    .first<{ payload: string }>()
    .catch(() => null);
  if (vsRow?.payload) {
    try {
      const parsed = JSON.parse(vsRow.payload) as Record<string, unknown>;
      parsed.subscription_tier = entitlements.stored_tier;
      parsed.subscription_billing = entitlements.billing_cycle;
      parsed.subscription_paid_until = entitlements.paid_until;
      parsed.etims_enabled = entitlements.etims_enabled;
      parsed.etims_expires_at = entitlements.etims_expires_at;
      parsed.etims_source = entitlements.etims_source;
      if (transition.pausedIds.length > 0 || transition.restoredIds.length > 0) {
        parsed.staff_paused_by_downgrade = transition.pausedIds.length;
      }
      stmts.push(
        db
          .prepare('UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ?')
          .bind(JSON.stringify(parsed), nowIso, businessId)
      );
    } catch {
      // ignore invalid legacy JSON
    }
  }

  await runBatches(db, stmts);

  try {
    await db
      .prepare(
        `INSERT INTO vendor_etims_billing (uid, etims_enabled, etims_expires_at, etims_source, etims_override_reason, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET
           etims_enabled = excluded.etims_enabled,
           etims_expires_at = excluded.etims_expires_at,
           etims_source = excluded.etims_source,
           etims_override_reason = excluded.etims_override_reason,
           updated_at = excluded.updated_at`
      )
      .bind(
        businessId,
        entitlements.etims_enabled ? 1 : 0,
        entitlements.etims_expires_at,
        entitlements.etims_source,
        entitlements.etims_override_reason,
        nowIso
      )
      .run();
  } catch {
    await db
      .prepare(
        `INSERT INTO vendor_etims_billing (uid, etims_enabled, etims_expires_at, etims_source, override_reason, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET
           etims_enabled = excluded.etims_enabled,
           etims_expires_at = excluded.etims_expires_at,
           etims_source = excluded.etims_source,
           override_reason = excluded.override_reason,
           updated_at = excluded.updated_at`
      )
      .bind(
        businessId,
        entitlements.etims_enabled ? 1 : 0,
        entitlements.etims_expires_at,
        entitlements.etims_source,
        entitlements.etims_override_reason,
        nowIso
      )
      .run()
      .catch(() => undefined);
  }

  return { pausedIds: transition.pausedIds, restoredIds: transition.restoredIds };
}

export async function issueSignedOfflineLicenseFromEntitlements(
  env: Env,
  businessId: string,
  entitlements: EvaluatedBusinessEntitlements,
  opts?: { forceRevoke?: boolean; recordHistory?: boolean; actorUid?: string }
): Promise<SignedOfflineLicense> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const secret = await resolveWorkerLicenseSecret(env);

  const isRevoked = Boolean(opts?.forceRevoke || entitlements.is_suspended);
  const periodEndMs = entitlements.paid_until ? Date.parse(entitlements.paid_until) : NaN;
  const trialEndMs = entitlements.trial_ends_at ? Date.parse(entitlements.trial_ends_at) : NaN;
  const defaultExpiryMs =
    nowMs + (entitlements.billing_cycle === 'annual' ? 365 : 30) * DAY_MS;

  const expiresAtMs = isRevoked
    ? nowMs - 1000
    : Number.isFinite(periodEndMs) && periodEndMs > nowMs
      ? periodEndMs
      : Number.isFinite(trialEndMs) && trialEndMs > nowMs
        ? trialEndMs
        : defaultExpiryMs;

  const graceDays = isRevoked
    ? 0
    : Math.max(0, Math.trunc(Number(entitlements.offline_grace_days ?? DEFAULT_OFFLINE_GRACE_DAYS)));

  const tier: SubscriptionTierId = isRevoked ? 'free' : entitlements.effective_tier;
  const maxTills = isRevoked ? 1 : entitlements.max_tills ?? 9999;
  const maxBranches = isRevoked ? 1 : entitlements.max_branches ?? 9999;

  const license = await signOfflineLicense(
    {
      v: 1,
      uid: businessId,
      tier,
      max_tills: maxTills,
      max_branches: maxBranches,
      issued_at_ms: nowMs,
      expires_at_ms: expiresAtMs,
      grace_days: graceDays,
    },
    secret
  );

  const licenseJson = JSON.stringify(license);
  try {
    await env.DB.prepare(
      `INSERT INTO business_licenses (
        uid, tier_id, billing, issued_at_ms, expires_at_ms, grace_days, license_token, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(uid) DO UPDATE SET
        tier_id = excluded.tier_id,
        billing = excluded.billing,
        issued_at_ms = excluded.issued_at_ms,
        expires_at_ms = excluded.expires_at_ms,
        grace_days = excluded.grace_days,
        license_token = excluded.license_token,
        updated_at = excluded.updated_at`
    )
      .bind(
        businessId,
        tier,
        entitlements.billing_cycle,
        license.payload.issued_at_ms,
        license.payload.expires_at_ms,
        license.payload.grace_days,
        licenseJson,
        nowIso
      )
      .run();
  } catch {
    await env.DB.prepare(
      `INSERT INTO business_licenses (
        uid, tier, billing_cycle, signed_license_json, expires_at_ms, grace_days, updated
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(uid) DO UPDATE SET
        tier = excluded.tier,
        billing_cycle = excluded.billing_cycle,
        signed_license_json = excluded.signed_license_json,
        expires_at_ms = excluded.expires_at_ms,
        grace_days = excluded.grace_days,
        updated = excluded.updated`
    )
      .bind(
        businessId,
        tier,
        entitlements.billing_cycle,
        licenseJson,
        license.payload.expires_at_ms,
        license.payload.grace_days,
        nowIso
      )
      .run()
      .catch(() => undefined);
  }

  if (opts?.recordHistory) {
    await runBatches(env.DB, [
      buildHistoryStmt(env.DB, {
        businessId,
        branchId: 'main',
        eventType: 'LICENSE_REFRESHED',
        planCode: entitlements.plan_code,
        afterObj: {
          tier,
          max_tills: maxTills,
          max_branches: maxBranches,
          expires_at_ms: expiresAtMs,
          grace_days: graceDays,
          revoked: isRevoked,
        },
        reason: isRevoked
          ? 'Offline license revoked due to suspension.'
          : 'Signed offline grace license refreshed.',
        actorUid: opts.actorUid || businessId,
        nowIso,
      }),
    ]);
  }

  return license;
}

export async function getCatalogForBusiness(
  db: Env['DB'],
  businessType?: string | null,
  asOfDate = todayIsoDate()
): Promise<{
  as_of_date: string;
  business_type: string;
  plans: EvaluatedPlanCatalogItem[];
  addons: SubscriptionAddonRow[];
  tax_policy: ResolvedTaxPolicy;
  billing_rules: SubscriptionBillingRuleRow[];
  tax_rate_rules: TaxRateRuleRow[];
}> {
  const catalog = await loadEntitlementsCatalog(db);
  const resolvedBusinessType = normalizeBusinessVerticalId(businessType);
  return {
    as_of_date: asOfDate,
    business_type: resolvedBusinessType,
    plans: buildPlanCatalogItems({
      plans: catalog.plans,
      planEntitlements: catalog.planEntitlements,
      verticalCaps: catalog.verticalCaps,
      businessType: resolvedBusinessType,
      asOfDate,
    }),
    addons: listEffectiveAddons(catalog.addonsCatalog, asOfDate),
    tax_policy: resolveEffectiveTaxPolicy({
      billingRules: catalog.billingRules,
      taxRateRules: catalog.taxRateRules,
      asOfDate,
    }),
    billing_rules: catalog.billingRules,
    tax_rate_rules: catalog.taxRateRules,
  };
}

export async function previewSubscriptionQuoteForBusiness(
  db: Env['DB'],
  businessId: string,
  body: Record<string, unknown>
): Promise<SubscriptionQuoteResult> {
  const nowMs = typeof body.now_ms === 'number' && Number.isFinite(body.now_ms) ? body.now_ms : Date.now();
  const asOfDate = isoDateFromMs(nowMs);
  const catalog = await loadEntitlementsCatalog(db);

  const subRow = await db
    .prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<BusinessSubscriptionRow>()
    .catch(() => null);

  const targetPlanCode = String(body.plan_code || subRow?.plan_code || 'starter')
    .trim()
    .toLowerCase();
  const targetPlan = resolveEffectivePlan(catalog.plans, targetPlanCode, asOfDate);
  if (!targetPlan) {
    throw new GuardError(404, 'PLAN_NOT_FOUND', `Subscription plan '${targetPlanCode}' does not exist.`);
  }

  const currentPlan = subRow ? resolveEffectivePlan(catalog.plans, subRow.plan_code, asOfDate) : null;
  const billingCycle: BillingCycle =
    body.billing_cycle === 'annual' || (!body.billing_cycle && subRow?.billing_cycle === 'annual')
      ? 'annual'
      : 'monthly';

  const extraBranches =
    body.extra_branches !== undefined
      ? Math.max(0, Math.trunc(Number(body.extra_branches)))
      : subRow?.purchased_branches || 0;
  const extraTerminals =
    body.extra_terminals !== undefined
      ? Math.max(0, Math.trunc(Number(body.extra_terminals)))
      : subRow?.purchased_terminals || 0;
  const extraEmployees =
    body.extra_employees !== undefined
      ? Math.max(0, Math.trunc(Number(body.extra_employees)))
      : subRow?.purchased_employees || 0;

  const addonItems: Array<{ addon: SubscriptionAddonRow; quantity: number }> = [];
  if (Array.isArray(body.addons)) {
    for (const raw of body.addons) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const code = String(item.addon_code || '').trim().toLowerCase();
      if (!code) continue;
      const addonSpec = resolveEffectiveAddon(catalog.addonsCatalog, code, asOfDate);
      if (!addonSpec) {
        throw new GuardError(404, 'ADDON_NOT_FOUND', `Add-on '${code}' does not exist.`);
      }
      if (targetPlan.tier_rank < addonSpec.min_plan_rank) {
        throw new GuardError(
          400,
          'ADDON_PLAN_INELIGIBLE',
          `Add-on '${addonSpec.name}' requires plan rank >= ${addonSpec.min_plan_rank}.`
        );
      }
      const qty = Math.max(1, Math.trunc(Number(item.quantity || 1)));
      addonItems.push({ addon: addonSpec, quantity: qty });
    }
  }

  const actionRaw = String(body.action || 'subscribe').trim().toLowerCase();
  const action: 'subscribe' | 'upgrade' | 'downgrade' | 'renew' | 'seats' | 'addon' | 'reactivate' =
    actionRaw === 'upgrade' ||
    actionRaw === 'downgrade' ||
    actionRaw === 'renew' ||
    actionRaw === 'seats' ||
    actionRaw === 'addon' ||
    actionRaw === 'reactivate'
      ? actionRaw
      : 'subscribe';

  const explicitDiscountCode = cleanText(body.discount_code, 64)?.toUpperCase() || null;
  const fallbackSubDiscount =
    body.discount_code === undefined &&
    action === 'renew' &&
    subRow?.discount_code &&
    (subRow.discount_cycles_remaining === null || subRow.discount_cycles_remaining > 0)
      ? cleanText(subRow.discount_code, 64)?.toUpperCase() || null
      : null;
  const rawDiscountCode = explicitDiscountCode || fallbackSubDiscount;
  let discountRow: SubscriptionDiscountRow | null = null;
  if (rawDiscountCode) {
    discountRow = await db
      .prepare('SELECT * FROM subscription_discounts WHERE UPPER(code) = ? LIMIT 1')
      .bind(rawDiscountCode)
      .first<SubscriptionDiscountRow>()
      .catch(() => null);
    if (!discountRow && explicitDiscountCode) {
      throw new GuardError(404, 'DISCOUNT_NOT_FOUND', `Discount code '${rawDiscountCode}' was not found.`);
    }
    if (discountRow && !explicitDiscountCode) {
      if (
        !isRowActiveFlag(discountRow.active) ||
        (discountRow.max_redemptions !== null &&
          discountRow.max_redemptions !== undefined &&
          discountRow.redemptions_count >= discountRow.max_redemptions)
      ) {
        discountRow = null;
      }
    }
  }

  const overrideRow = await db
    .prepare('SELECT * FROM vendor_subscription_overrides WHERE uid = ? LIMIT 1')
    .bind(businessId)
    .first<VendorSubscriptionOverride>()
    .catch(() => null);

  try {
    return computeSubscriptionQuote({
      businessId,
      currentSubscription: subRow,
      currentPlan,
      targetPlan,
      billingCycle,
      extraBranches,
      extraTerminals,
      extraEmployees,
      addons: addonItems,
      discount: discountRow,
      overrideDiscountPct: overrideRow?.discount_pct || 0,
      billingRules: catalog.billingRules,
      taxRateRules: catalog.taxRateRules,
      prorate: body.prorate !== false,
      applyCreditBalance: body.apply_credit_balance !== false,
      action,
      nowMs,
    });
  } catch (err) {
    rethrowEntitlementError(err);
  }
}

export async function startTrialForBusiness(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
): Promise<{
  ok: boolean;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
}> {
  const businessId = resolveBusinessId(ctx, body.business_id);
  const branchId = resolveBranchId(ctx, body.branch_id);
  const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
  if (replay) return replay as { ok: boolean; entitlements: EvaluatedBusinessEntitlements; license: SignedOfflineLicense };

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const asOfDate = isoDateFromMs(nowMs);
  const catalog = await loadEntitlementsCatalog(env.DB);
  const targetTrialPlanCode = String(body.trial_plan_code || body.plan_code || 'growth').trim().toLowerCase();
  const targetPlan = resolveEffectivePlan(catalog.plans, targetTrialPlanCode, asOfDate);
  if (!targetPlan || targetPlan.plan_code === 'free') {
    throw new GuardError(400, 'INVALID_TRIAL_PLAN', 'Trial must target a paid plan tier.');
  }

  const [existingSub, userRow] = await Promise.all([
    env.DB.prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
      .bind(businessId)
      .first<BusinessSubscriptionRow>()
      .catch(() => null),
    env.DB.prepare('SELECT vendor_profile FROM users WHERE uid = ? LIMIT 1')
      .bind(businessId)
      .first<{ vendor_profile: string | null }>()
      .catch(() => null),
  ]);

  const prof = parseVendorProfileJson(userRow?.vendor_profile);
  if (existingSub?.trial_started_at || prof.growth_trial_started_at) {
    throw new GuardError(409, 'TRIAL_ALREADY_USED', 'Free trial has already been used for this business.');
  }
  if (existingSub?.status === 'SUSPENDED') {
    throw new GuardError(402, 'SUBSCRIPTION_SUSPENDED', 'Suspended accounts cannot start a trial.');
  }

  const ruleDays = resolveEffectiveBillingRule(catalog.billingRules, 'DEFAULT_TRIAL_DAYS', asOfDate)?.value_int;
  const trialDays = Math.max(1, Math.trunc(Number(body.trial_days || targetPlan.trial_days || ruleDays || 30)));
  const trialEndsIso = new Date(nowMs + trialDays * DAY_MS).toISOString();

  const stmts: D1Statement[] = [
    env.DB.prepare(
      `INSERT INTO business_subscriptions (
        business_id, branch_id, plan_code, status, billing_cycle,
        purchased_branches, purchased_terminals, purchased_employees,
        trial_started_at, trial_ends_at, trial_plan_code,
        last_evaluated_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'TRIAL', 'monthly', 0, 0, 0, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id) DO UPDATE SET
        status = 'TRIAL',
        trial_started_at = excluded.trial_started_at,
        trial_ends_at = excluded.trial_ends_at,
        trial_plan_code = excluded.trial_plan_code,
        last_evaluated_at = excluded.last_evaluated_at,
        updated_at = excluded.updated_at`
    ).bind(
      businessId,
      branchId,
      existingSub?.plan_code || 'free',
      nowIso,
      trialEndsIso,
      targetPlan.plan_code,
      nowIso,
      nowIso,
      nowIso
    ),
    buildHistoryStmt(env.DB, {
      businessId,
      branchId,
      eventType: 'TRIAL_STARTED',
      planCode: targetPlan.plan_code,
      previousPlanCode: existingSub?.plan_code || 'free',
      statusBefore: existingSub?.status || 'ACTIVE',
      statusAfter: 'TRIAL',
      afterObj: { trial_days: trialDays, trial_ends_at: trialEndsIso, trial_plan_code: targetPlan.plan_code },
      reason: `${trialDays}-day ${targetPlan.label} trial started`,
      actorUid: effectiveActorUid(ctx),
      idempotencyKey,
      nowIso,
    }),
  ];

  if (userRow) {
    let vpObj: Record<string, unknown> = {};
    try {
      if (userRow.vendor_profile) vpObj = JSON.parse(userRow.vendor_profile) as Record<string, unknown>;
    } catch {
      vpObj = {};
    }
    vpObj.growth_trial_started_at = nowIso;
    vpObj.growth_trial_ends_at = trialEndsIso;
    stmts.push(
      env.DB.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?').bind(
        JSON.stringify(vpObj),
        businessId
      )
    );
  }

  await runBatches(env.DB, stmts);

  const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId, { nowMs });
  await syncDowngradeAndLegacySnapshots(env.DB, businessId, entitlements, effectiveActorUid(ctx), nowIso);
  const license = await issueSignedOfflineLicenseFromEntitlements(env, businessId, entitlements);

  const result = { ok: true, entitlements, license };
  await runBatches(env.DB, [
    buildIdempotencyStatement(
      env.DB,
      businessId,
      idempotencyKey,
      'business_subscriptions',
      businessId,
      result,
      nowIso
    ),
  ]);
  return result;
}

async function persistInvoiceAndPostJournals(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    quote: SubscriptionQuoteResult;
    paymentMethod: string;
    externalRef: string | null;
    isAddonOnly?: boolean;
    notes: string | null;
    actorUid: string;
    idempotencyKey: string;
    nowIso: string;
  }
): Promise<{
  invoice: SubscriptionInvoiceRow;
  lines: SubscriptionInvoiceLineRow[];
  tenantJournalId: string | null;
  platformJournalId: string | null;
}> {
  const invoiceId = nextId('subinv');
  const invoiceNo = `SUB-${opts.nowIso.slice(0, 10).replace(/-/g, '')}-${invoiceId.slice(-6).toUpperCase()}`;
  const entryDate = opts.nowIso.slice(0, 10);

  const invoice: SubscriptionInvoiceRow = {
    id: invoiceId,
    business_id: opts.businessId,
    branch_id: opts.branchId,
    invoice_no: invoiceNo,
    invoice_type: opts.quote.invoice_type,
    status: 'PAID',
    plan_code: opts.quote.target_plan_code,
    billing_cycle: opts.quote.billing_cycle,
    currency: opts.quote.currency,
    subtotal_minor: opts.quote.subtotal_minor,
    proration_credit_minor: opts.quote.proration_credit_minor,
    discount_minor: opts.quote.discount_minor,
    tax_minor: opts.quote.tax_minor,
    total_minor: opts.quote.total_due_minor,
    refunded_minor: 0,
    applied_credit_balance_minor: opts.quote.applied_credit_balance_minor,
    tax_rule_id: opts.quote.tax_policy.tax_rule_id,
    tax_rate_bps: opts.quote.tax_policy.rate_bps,
    discount_code: opts.quote.discount_code,
    payment_method: opts.paymentMethod,
    external_ref: opts.externalRef,
    period_start: opts.quote.period_start,
    period_end: opts.quote.period_end,
    tenant_journal_id: null,
    platform_journal_id: null,
    idempotency_key: opts.idempotencyKey,
    notes: opts.notes,
    paid_at: opts.nowIso,
    created_by: opts.actorUid,
    created_at: opts.nowIso,
    updated_at: opts.nowIso,
  };

  let tenantJournalId: string | null = null;
  let platformJournalId: string | null = null;

  if (invoice.total_minor > 0) {
    const { tenantCoa, platformCoa } = await ensureTenantAndPlatformBillingCoa(db, opts.businessId);
    const tenantInput = buildTenantSubscriptionJournalInput({
      businessId: opts.businessId,
      branchId: opts.branchId,
      invoice,
      entryDate,
      actorUid: opts.actorUid,
    });
    const platformInput = buildPlatformSubscriptionJournalInput({
      invoice,
      isAddonOnly: opts.isAddonOnly,
      entryDate,
      actorUid: opts.actorUid,
    });

    if (tenantInput) {
      const postedTenant = await postJournal(db, tenantInput, `${opts.idempotencyKey}:tenant_gl`, {
        coa: tenantCoa,
      });
      tenantJournalId = postedTenant.entry.id;
    }
    if (platformInput) {
      const postedPlat = await postJournal(db, platformInput, `${opts.idempotencyKey}:plat_gl`, {
        coa: platformCoa,
      });
      platformJournalId = postedPlat.entry.id;
    }
  }

  invoice.tenant_journal_id = tenantJournalId;
  invoice.platform_journal_id = platformJournalId;

  const lineRows: SubscriptionInvoiceLineRow[] = opts.quote.lines.map((ln) => ({
    id: nextId('subln'),
    invoice_id: invoice.id,
    business_id: opts.businessId,
    line_type: ln.line_type,
    item_code: ln.item_code,
    description: ln.description,
    quantity: ln.quantity,
    unit_price_minor: ln.unit_price_minor,
    proration_factor_bps: ln.proration_factor_bps,
    amount_minor: ln.amount_minor,
    created_at: opts.nowIso,
  }));

  const stmts: D1Statement[] = [
    db
      .prepare(
        `INSERT INTO subscription_invoices (
          id, business_id, branch_id, invoice_no, invoice_type, status, plan_code, billing_cycle,
          currency, subtotal_minor, proration_credit_minor, discount_minor, tax_minor, total_minor,
          refunded_minor, applied_credit_balance_minor, tax_rule_id, tax_rate_bps, discount_code,
          payment_method, external_ref, period_start, period_end,
          tenant_journal_id, platform_journal_id, idempotency_key, notes,
          paid_at, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        invoice.id,
        invoice.business_id,
        invoice.branch_id,
        invoice.invoice_no,
        invoice.invoice_type,
        invoice.status,
        invoice.plan_code,
        invoice.billing_cycle,
        invoice.currency,
        invoice.subtotal_minor,
        invoice.proration_credit_minor,
        invoice.discount_minor,
        invoice.tax_minor,
        invoice.total_minor,
        invoice.applied_credit_balance_minor,
        invoice.tax_rule_id,
        invoice.tax_rate_bps,
        invoice.discount_code,
        invoice.payment_method,
        invoice.external_ref,
        invoice.period_start,
        invoice.period_end,
        invoice.tenant_journal_id,
        invoice.platform_journal_id,
        invoice.idempotency_key,
        invoice.notes,
        invoice.paid_at,
        invoice.created_by,
        invoice.created_at,
        invoice.updated_at
      ),
  ];

  for (const ln of lineRows) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO subscription_invoice_lines (
            id, invoice_id, business_id, line_type, item_code, description,
            quantity, unit_price_minor, proration_factor_bps, amount_minor, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          ln.id,
          ln.invoice_id,
          ln.business_id,
          ln.line_type,
          ln.item_code,
          ln.description,
          ln.quantity,
          ln.unit_price_minor,
          ln.proration_factor_bps,
          ln.amount_minor,
          ln.created_at
        )
    );
  }

  if (invoice.discount_code && invoice.discount_minor > 0 && invoice.discount_code !== 'OVERRIDE_DISCOUNT') {
    const disc = await db
      .prepare('SELECT id FROM subscription_discounts WHERE UPPER(code) = ? LIMIT 1')
      .bind(invoice.discount_code.toUpperCase())
      .first<{ id: string }>()
      .catch(() => null);
    if (disc) {
      stmts.push(
        db
          .prepare('UPDATE subscription_discounts SET redemptions_count = redemptions_count + 1, updated_at = ? WHERE id = ?')
          .bind(opts.nowIso, disc.id),
        db
          .prepare(
            `INSERT INTO business_discount_redemptions (
              id, business_id, branch_id, discount_id, discount_code, invoice_id,
              applied_amount_minor, redeemed_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            nextId('discred'),
            opts.businessId,
            opts.branchId,
            disc.id,
            invoice.discount_code,
            invoice.id,
            invoice.discount_minor,
            opts.actorUid,
            opts.nowIso
          )
      );
    }
  }

  await runBatches(db, stmts);
  return { invoice, lines: lineRows, tenantJournalId, platformJournalId };
}

export async function subscribeOrChangePlanForBusiness(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
): Promise<{
  ok: boolean;
  quote: SubscriptionQuoteResult;
  invoice: SubscriptionInvoiceRow | null;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
  staff_transition: { pausedIds: string[]; restoredIds: string[] };
}> {
  const businessId = resolveBusinessId(ctx, body.business_id);
  const branchId = resolveBranchId(ctx, body.branch_id);
  const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
  if (replay) {
    return replay as {
      ok: boolean;
      quote: SubscriptionQuoteResult;
      invoice: SubscriptionInvoiceRow | null;
      entitlements: EvaluatedBusinessEntitlements;
      license: SignedOfflineLicense;
      staff_transition: { pausedIds: string[]; restoredIds: string[] };
    };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const actorUid = effectiveActorUid(ctx);
  const existingSub = await env.DB.prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<BusinessSubscriptionRow>()
    .catch(() => null);

  if (existingSub?.status === 'SUSPENDED' && body.action !== 'reactivate') {
    throw new GuardError(
      402,
      'SUBSCRIPTION_SUSPENDED',
      'Subscription is suspended. Use the reactivate endpoint first.'
    );
  }

  const quote = await previewSubscriptionQuoteForBusiness(env.DB, businessId, body);
  const paymentMethod = cleanText(body.payment_method, 32) || 'mpesa_stk';
  const externalRef = cleanText(body.external_ref, 64);
  const notes = cleanText(body.notes, 240);

  const shouldCreateInvoice =
    quote.total_due_minor > 0 ||
    quote.applied_credit_balance_minor > 0 ||
    quote.proration_credit_minor > 0 ||
    quote.discount_minor > 0 ||
    quote.target_plan_code !== 'free';

  const persistedInv = shouldCreateInvoice
    ? await persistInvoiceAndPostJournals(env.DB, {
        businessId,
        branchId,
        quote,
        paymentMethod,
        externalRef,
        notes,
        actorUid,
        idempotencyKey,
        nowIso,
      })
    : null;

  const isFreePlan = quote.target_plan_code === 'free';
  const nextStatus = 'ACTIVE';
  const prevPlan = existingSub?.plan_code || 'free';
  const eventType: SubscriptionHistoryEventType =
    quote.invoice_type === 'RENEWAL'
      ? 'RENEWED'
      : quote.is_upgrade
        ? 'UPGRADED'
        : quote.is_downgrade || isFreePlan
          ? 'DOWNGRADED'
          : quote.invoice_type === 'SEAT_CHANGE'
            ? 'SEATS_ADJUSTED'
            : 'SUBSCRIBED';

  const stmts: D1Statement[] = [
    env.DB.prepare(
      `INSERT INTO business_subscriptions (
        business_id, branch_id, plan_code, status, billing_cycle,
        purchased_branches, purchased_terminals, purchased_employees,
        current_period_start, current_period_end, grace_ends_at,
        suspended_at, suspension_reason, suspended_by,
        cancelled_at, cancel_at_period_end, cancellation_reason,
        discount_code, credit_balance_minor, auto_renew, last_invoice_id,
        last_evaluated_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, 0, NULL, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id) DO UPDATE SET
        branch_id = excluded.branch_id,
        plan_code = excluded.plan_code,
        status = excluded.status,
        billing_cycle = excluded.billing_cycle,
        purchased_branches = excluded.purchased_branches,
        purchased_terminals = excluded.purchased_terminals,
        purchased_employees = excluded.purchased_employees,
        current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end,
        grace_ends_at = NULL,
        suspended_at = NULL,
        suspension_reason = NULL,
        suspended_by = NULL,
        cancelled_at = NULL,
        cancel_at_period_end = 0,
        cancellation_reason = NULL,
        discount_code = COALESCE(excluded.discount_code, business_subscriptions.discount_code),
        credit_balance_minor = excluded.credit_balance_minor,
        auto_renew = excluded.auto_renew,
        last_invoice_id = COALESCE(excluded.last_invoice_id, business_subscriptions.last_invoice_id),
        last_evaluated_at = excluded.last_evaluated_at,
        updated_at = excluded.updated_at`
    ).bind(
      businessId,
      branchId,
      quote.target_plan_code,
      nextStatus,
      quote.billing_cycle,
      isFreePlan ? 0 : quote.extra_branches,
      isFreePlan ? 0 : quote.extra_terminals,
      isFreePlan ? 0 : quote.extra_employees,
      isFreePlan ? null : quote.period_start,
      isFreePlan ? null : quote.period_end,
      quote.discount_code,
      quote.credit_balance_remaining_minor,
      body.auto_renew === false || body.auto_renew === 0 ? 0 : 1,
      persistedInv?.invoice.id || null,
      nowIso,
      nowIso,
      nowIso
    ),
    buildHistoryStmt(env.DB, {
      businessId,
      branchId,
      eventType,
      planCode: quote.target_plan_code,
      previousPlanCode: prevPlan,
      statusBefore: existingSub?.status || 'ACTIVE',
      statusAfter: nextStatus,
      deltaMinor: quote.total_due_minor,
      invoiceId: persistedInv?.invoice.id || null,
      journalId: persistedInv?.tenantJournalId || null,
      beforeObj: existingSub || null,
      afterObj: {
        plan_code: quote.target_plan_code,
        billing_cycle: quote.billing_cycle,
        extra_branches: quote.extra_branches,
        extra_terminals: quote.extra_terminals,
        extra_employees: quote.extra_employees,
        credit_balance_minor: quote.credit_balance_remaining_minor,
      },
      reason: notes || `${eventType} to ${quote.target_plan_label}`,
      actorUid,
      idempotencyKey,
      nowIso,
    }),
  ];

  // Activate any bundled add-ons passed in request
  if (quote.addons.length > 0) {
    for (const a of quote.addons) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO business_subscription_addons (
            id, business_id, branch_id, addon_code, quantity, status, source,
            billing_cycle, unit_price_minor, started_at, expires_at, cancelled_at,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', 'addon_paid', ?, ?, ?, ?, NULL, ?, ?)
          ON CONFLICT(business_id, addon_code) DO UPDATE SET
            quantity = excluded.quantity,
            status = 'ACTIVE',
            source = 'addon_paid',
            billing_cycle = excluded.billing_cycle,
            unit_price_minor = excluded.unit_price_minor,
            expires_at = excluded.expires_at,
            cancelled_at = NULL,
            updated_at = excluded.updated_at`
        ).bind(
          nextId('subad'),
          businessId,
          branchId,
          a.addon_code,
          a.quantity,
          quote.billing_cycle,
          Math.trunc(a.amount_minor / Math.max(1, a.quantity)),
          nowIso,
          quote.period_end,
          nowIso,
          nowIso
        )
      );
    }
  }

  await runBatches(env.DB, stmts);

  const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId, { nowMs });
  const staffTransition = await syncDowngradeAndLegacySnapshots(
    env.DB,
    businessId,
    entitlements,
    actorUid,
    nowIso
  );
  const license = await issueSignedOfflineLicenseFromEntitlements(env, businessId, entitlements);

  const result = {
    ok: true,
    quote,
    invoice: persistedInv?.invoice || null,
    entitlements,
    license,
    staff_transition: staffTransition,
  };
  await runBatches(env.DB, [
    buildIdempotencyStatement(
      env.DB,
      businessId,
      idempotencyKey,
      'business_subscriptions',
      businessId,
      result,
      nowIso
    ),
  ]);
  return result;
}

export async function adjustSeatsForBusiness(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
) {
  const businessId = resolveBusinessId(ctx, body.business_id);
  const existingSub = await env.DB.prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<BusinessSubscriptionRow>()
    .catch(() => null);

  return subscribeOrChangePlanForBusiness(
    ctx,
    env,
    {
      ...body,
      plan_code: body.plan_code || existingSub?.plan_code || 'starter',
      billing_cycle: body.billing_cycle || existingSub?.billing_cycle || 'monthly',
      action: 'seats',
      prorate: body.prorate !== false,
    },
    idempotencyKey
  );
}

export async function manageAddonForBusiness(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
): Promise<{
  ok: boolean;
  addon_code: string;
  action: 'activate' | 'cancel';
  invoice: SubscriptionInvoiceRow | null;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
}> {
  const businessId = resolveBusinessId(ctx, body.business_id);
  const branchId = resolveBranchId(ctx, body.branch_id);
  const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
  if (replay) {
    return replay as {
      ok: boolean;
      addon_code: string;
      action: 'activate' | 'cancel';
      invoice: SubscriptionInvoiceRow | null;
      entitlements: EvaluatedBusinessEntitlements;
      license: SignedOfflineLicense;
    };
  }

  const addonCode = String(body.addon_code || '').trim().toLowerCase();
  if (!addonCode) {
    throw new GuardError(400, 'INVALID_ADDON', 'addon_code is required.');
  }
  const action: 'activate' | 'cancel' = body.action === 'cancel' ? 'cancel' : 'activate';
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const actorUid = effectiveActorUid(ctx);
  const catalog = await loadEntitlementsCatalog(env.DB);
  const addonSpec = resolveEffectiveAddon(catalog.addonsCatalog, addonCode, isoDateFromMs(nowMs));
  if (!addonSpec && action === 'activate') {
    throw new GuardError(404, 'ADDON_NOT_FOUND', `Add-on '${addonCode}' not found.`);
  }

  const existingSub = await env.DB.prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<BusinessSubscriptionRow>()
    .catch(() => null);

  if (existingSub?.status === 'SUSPENDED') {
    throw new GuardError(402, 'SUBSCRIPTION_SUSPENDED', 'Suspended accounts cannot modify add-ons.');
  }

  let invoice: SubscriptionInvoiceRow | null = null;
  if (action === 'cancel') {
    await runBatches(env.DB, [
      env.DB.prepare(
        `UPDATE business_subscription_addons
         SET status = 'CANCELLED', cancelled_at = ?, updated_at = ?
         WHERE business_id = ? AND addon_code = ?`
      ).bind(nowIso, nowIso, businessId, addonCode),
      buildHistoryStmt(env.DB, {
        businessId,
        branchId,
        eventType: 'ADDON_CANCELLED',
        planCode: existingSub?.plan_code || 'free',
        afterObj: { addon_code: addonCode },
        reason: cleanText(body.reason, 200) || `Cancelled add-on ${addonCode}`,
        actorUid,
        idempotencyKey,
        nowIso,
      }),
    ]);
  } else {
    const qty = Math.max(1, Math.trunc(Number(body.quantity || 1)));
    const billingCycle: BillingCycle =
      body.billing_cycle === 'annual' || (!body.billing_cycle && existingSub?.billing_cycle === 'annual')
        ? 'annual'
        : 'monthly';
    const currentPlanCode = existingSub?.plan_code || 'free';
    const currentPlan =
      resolveEffectivePlan(catalog.plans, currentPlanCode, isoDateFromMs(nowMs)) ||
      resolveEffectivePlan(catalog.plans, 'free', isoDateFromMs(nowMs))!;

    if (currentPlan.tier_rank < addonSpec!.min_plan_rank) {
      throw new GuardError(
        400,
        'ADDON_PLAN_INELIGIBLE',
        `Add-on '${addonSpec!.name}' requires a higher base plan.`
      );
    }

    const quote = await previewSubscriptionQuoteForBusiness(env.DB, businessId, {
      ...body,
      plan_code: currentPlan.plan_code,
      billing_cycle: billingCycle,
      addons: [{ addon_code: addonCode, quantity: qty }],
      action: 'addon',
      prorate: body.prorate !== false,
    });

    const isOverride = body.source === 'admin_override' && ctx.role === 'admin';
    if (!isOverride && (quote.total_due_minor > 0 || quote.applied_credit_balance_minor > 0)) {
      const persisted = await persistInvoiceAndPostJournals(env.DB, {
        businessId,
        branchId,
        quote,
        paymentMethod: cleanText(body.payment_method, 32) || 'mpesa_stk',
        externalRef: cleanText(body.external_ref, 64),
        isAddonOnly: true,
        notes: cleanText(body.notes, 200) || `Add-on: ${addonSpec!.name}`,
        actorUid,
        idempotencyKey,
        nowIso,
      });
      invoice = persisted.invoice;
    }

    const expiresIso = cleanText(body.expires_at, 40) || quote.period_end;
    const unitMinor =
      billingCycle === 'annual' ? addonSpec!.annual_price_minor : addonSpec!.monthly_price_minor;

    await runBatches(env.DB, [
      env.DB.prepare(
        `INSERT INTO business_subscription_addons (
          id, business_id, branch_id, addon_code, quantity, status, source,
          billing_cycle, unit_price_minor, started_at, expires_at, cancelled_at,
          override_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, NULL, ?, ?, ?)
        ON CONFLICT(business_id, addon_code) DO UPDATE SET
          quantity = excluded.quantity,
          status = 'ACTIVE',
          source = excluded.source,
          billing_cycle = excluded.billing_cycle,
          unit_price_minor = excluded.unit_price_minor,
          expires_at = excluded.expires_at,
          cancelled_at = NULL,
          override_reason = excluded.override_reason,
          updated_at = excluded.updated_at`
      ).bind(
        nextId('subad'),
        businessId,
        branchId,
        addonCode,
        qty,
        isOverride ? 'admin_override' : 'addon_paid',
        billingCycle,
        isOverride ? 0 : unitMinor,
        nowIso,
        expiresIso,
        isOverride ? cleanText(body.reason, 200) : null,
        nowIso,
        nowIso
      ),
      buildHistoryStmt(env.DB, {
        businessId,
        branchId,
        eventType: 'ADDON_ACTIVATED',
        planCode: currentPlan.plan_code,
        deltaMinor: invoice?.total_minor || 0,
        invoiceId: invoice?.id || null,
        journalId: invoice?.tenant_journal_id || null,
        afterObj: { addon_code: addonCode, quantity: qty, expires_at: expiresIso },
        reason: cleanText(body.reason, 200) || `Activated add-on ${addonSpec!.name}`,
        actorUid,
        idempotencyKey,
        nowIso,
      }),
    ]);
  }

  const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId, { nowMs });
  await syncDowngradeAndLegacySnapshots(env.DB, businessId, entitlements, actorUid, nowIso);
  const license = await issueSignedOfflineLicenseFromEntitlements(env, businessId, entitlements);

  const result = { ok: true, addon_code: addonCode, action, invoice, entitlements, license };
  await runBatches(env.DB, [
    buildIdempotencyStatement(
      env.DB,
      businessId,
      idempotencyKey,
      'business_subscription_addons',
      `${businessId}:${addonCode}`,
      result,
      nowIso
    ),
  ]);
  return result;
}

export async function enterGracePeriodForBusiness(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
): Promise<{
  ok: boolean;
  business_id: string;
  grace_ends_at: string;
  entitlements: EvaluatedBusinessEntitlements;
}> {
  const businessId = resolvePlatformTargetBusinessId(ctx, body.business_id);
  const branchId = cleanText(body.branch_id, 48) || 'main';
  const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
  if (replay) return replay as { ok: boolean; business_id: string; grace_ends_at: string; entitlements: EvaluatedBusinessEntitlements };

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const existingSub = await env.DB.prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<BusinessSubscriptionRow>()
    .catch(() => null);

  if (!existingSub || existingSub.plan_code === 'free') {
    throw new GuardError(400, 'NO_PAID_SUBSCRIPTION', 'Cannot enter grace period on free tier without an active plan.');
  }
  const graceDays = Math.max(1, Math.trunc(Number(body.grace_days || 3)));
  const graceEndsIso = new Date(nowMs + graceDays * DAY_MS).toISOString();

  await runBatches(env.DB, [
    env.DB.prepare(
      `UPDATE business_subscriptions
       SET status = 'GRACE_PERIOD', current_period_end = ?, grace_ends_at = ?, updated_at = ?
       WHERE business_id = ?`
    ).bind(nowIso, graceEndsIso, nowIso, businessId),
    buildHistoryStmt(env.DB, {
      businessId,
      branchId,
      eventType: 'GRACE_ENTERED',
      planCode: existingSub.plan_code,
      statusBefore: existingSub.status,
      statusAfter: 'GRACE_PERIOD',
      afterObj: { grace_days: graceDays, grace_ends_at: graceEndsIso },
      reason: cleanText(body.reason, 200) || `Grace period started (${graceDays} day(s))`,
      actorUid: effectiveActorUid(ctx),
      idempotencyKey,
      nowIso,
    }),
  ]);

  const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId, { nowMs });
  const result = { ok: true, business_id: businessId, grace_ends_at: graceEndsIso, entitlements };
  await runBatches(env.DB, [
    buildIdempotencyStatement(
      env.DB,
      businessId,
      idempotencyKey,
      'business_subscriptions',
      businessId,
      result,
      nowIso
    ),
  ]);
  return result;
}

export async function suspendSubscriptionForBusiness(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
): Promise<{
  ok: boolean;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
}> {
  const businessId = resolvePlatformTargetBusinessId(ctx, body.business_id);
  const branchId = cleanText(body.branch_id, 48) || 'main';
  const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
  if (replay) {
    return replay as { ok: boolean; entitlements: EvaluatedBusinessEntitlements; license: SignedOfflineLicense };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const actorUid = effectiveActorUid(ctx);
  const reason = cleanText(body.reason, 240) || 'Subscription suspended';

  const existingSub = await env.DB.prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<BusinessSubscriptionRow>()
    .catch(() => null);

  await runBatches(env.DB, [
    env.DB.prepare(
      `INSERT INTO business_subscriptions (
        business_id, branch_id, plan_code, status, billing_cycle,
        purchased_branches, purchased_terminals, purchased_employees,
        suspended_at, suspension_reason, suspended_by, last_evaluated_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'SUSPENDED', ?, 0, 0, 0, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id) DO UPDATE SET
        status = 'SUSPENDED',
        suspended_at = excluded.suspended_at,
        suspension_reason = excluded.suspension_reason,
        suspended_by = excluded.suspended_by,
        last_evaluated_at = excluded.last_evaluated_at,
        updated_at = excluded.updated_at`
    ).bind(
      businessId,
      branchId,
      existingSub?.plan_code || 'free',
      existingSub?.billing_cycle || 'monthly',
      nowIso,
      reason,
      actorUid,
      nowIso,
      nowIso,
      nowIso
    ),
    env.DB.prepare(
      `UPDATE business_subscription_addons SET status = 'SUSPENDED', updated_at = ?
       WHERE business_id = ? AND status IN ('ACTIVE', 'GRACE_PERIOD')`
    ).bind(nowIso, businessId),
    buildHistoryStmt(env.DB, {
      businessId,
      branchId,
      eventType: 'SUSPENDED',
      planCode: existingSub?.plan_code || 'free',
      statusBefore: existingSub?.status || 'ACTIVE',
      statusAfter: 'SUSPENDED',
      reason,
      actorUid,
      idempotencyKey,
      nowIso,
    }),
  ]);

  const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId, { nowMs });
  await syncDowngradeAndLegacySnapshots(env.DB, businessId, entitlements, actorUid, nowIso);
  const license = await issueSignedOfflineLicenseFromEntitlements(env, businessId, entitlements, {
    forceRevoke: true,
  });

  const result = { ok: true, entitlements, license };
  await runBatches(env.DB, [
    buildIdempotencyStatement(
      env.DB,
      businessId,
      idempotencyKey,
      'business_subscriptions',
      businessId,
      result,
      nowIso
    ),
  ]);
  return result;
}

export async function reactivateSubscriptionForBusiness(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
): Promise<{
  ok: boolean;
  invoice: SubscriptionInvoiceRow | null;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
  staff_transition: { pausedIds: string[]; restoredIds: string[] };
}> {
  const businessId = resolveBusinessId(ctx, body.business_id);
  const branchId = resolveBranchId(ctx, body.branch_id);
  const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
  if (replay) {
    return replay as {
      ok: boolean;
      invoice: SubscriptionInvoiceRow | null;
      entitlements: EvaluatedBusinessEntitlements;
      license: SignedOfflineLicense;
      staff_transition: { pausedIds: string[]; restoredIds: string[] };
    };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const actorUid = effectiveActorUid(ctx);
  const existingSub = await env.DB.prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<BusinessSubscriptionRow>()
    .catch(() => null);

  if (!existingSub) {
    throw new GuardError(404, 'SUBSCRIPTION_NOT_FOUND', 'No subscription record found to reactivate.');
  }

  const targetPlanCode = String(body.plan_code || existingSub.plan_code || 'starter')
    .trim()
    .toLowerCase();
  const periodValid = Boolean(
    existingSub.current_period_end && Date.parse(existingSub.current_period_end) > nowMs
  );

  let invoice: SubscriptionInvoiceRow | null = null;
  let nextPeriodStart = existingSub.current_period_start;
  let nextPeriodEnd = existingSub.current_period_end;
  let nextCredit = existingSub.credit_balance_minor;

  if (targetPlanCode !== 'free' && (!periodValid || body.renew === true)) {
    const quote = await previewSubscriptionQuoteForBusiness(env.DB, businessId, {
      ...body,
      plan_code: targetPlanCode,
      billing_cycle: body.billing_cycle || existingSub.billing_cycle,
      action: 'reactivate',
      prorate: false,
    });
    if (quote.total_due_minor > 0 || quote.applied_credit_balance_minor > 0) {
      const persisted = await persistInvoiceAndPostJournals(env.DB, {
        businessId,
        branchId,
        quote,
        paymentMethod: cleanText(body.payment_method, 32) || 'mpesa_stk',
        externalRef: cleanText(body.external_ref, 64),
        notes: cleanText(body.notes, 200) || 'Subscription reactivation',
        actorUid,
        idempotencyKey,
        nowIso,
      });
      invoice = persisted.invoice;
    }
    nextPeriodStart = quote.period_start;
    nextPeriodEnd = quote.period_end;
    nextCredit = quote.credit_balance_remaining_minor;
  }

  await runBatches(env.DB, [
    env.DB.prepare(
      `UPDATE business_subscriptions
       SET plan_code = ?, status = 'ACTIVE',
           current_period_start = ?, current_period_end = ?,
           grace_ends_at = NULL, suspended_at = NULL, suspension_reason = NULL, suspended_by = NULL,
           cancelled_at = NULL, cancel_at_period_end = 0, cancellation_reason = NULL,
           credit_balance_minor = ?, last_invoice_id = COALESCE(?, last_invoice_id),
           last_evaluated_at = ?, updated_at = ?
       WHERE business_id = ?`
    ).bind(
      targetPlanCode,
      nextPeriodStart,
      nextPeriodEnd,
      nextCredit,
      invoice?.id || null,
      nowIso,
      nowIso,
      businessId
    ),
    env.DB.prepare(
      `UPDATE business_subscription_addons SET status = 'ACTIVE', updated_at = ?
       WHERE business_id = ? AND status = 'SUSPENDED' AND (expires_at IS NULL OR expires_at > ?)`
    ).bind(nowIso, businessId, nowIso),
    buildHistoryStmt(env.DB, {
      businessId,
      branchId,
      eventType: 'REACTIVATED',
      planCode: targetPlanCode,
      previousPlanCode: existingSub.plan_code,
      statusBefore: existingSub.status,
      statusAfter: 'ACTIVE',
      deltaMinor: invoice?.total_minor || 0,
      invoiceId: invoice?.id || null,
      journalId: invoice?.tenant_journal_id || null,
      reason: cleanText(body.reason, 200) || 'Subscription reactivated',
      actorUid,
      idempotencyKey,
      nowIso,
    }),
  ]);

  const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId, { nowMs });
  const staffTransition = await syncDowngradeAndLegacySnapshots(
    env.DB,
    businessId,
    entitlements,
    actorUid,
    nowIso
  );
  const license = await issueSignedOfflineLicenseFromEntitlements(env, businessId, entitlements);

  const result = { ok: true, invoice, entitlements, license, staff_transition: staffTransition };
  await runBatches(env.DB, [
    buildIdempotencyStatement(
      env.DB,
      businessId,
      idempotencyKey,
      'business_subscriptions',
      businessId,
      result,
      nowIso
    ),
  ]);
  return result;
}

export async function cancelSubscriptionForBusiness(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
): Promise<{
  ok: boolean;
  immediate: boolean;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
  staff_transition: { pausedIds: string[]; restoredIds: string[] };
}> {
  const businessId = resolveBusinessId(ctx, body.business_id);
  const branchId = resolveBranchId(ctx, body.branch_id);
  const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
  if (replay) {
    return replay as {
      ok: boolean;
      immediate: boolean;
      entitlements: EvaluatedBusinessEntitlements;
      license: SignedOfflineLicense;
      staff_transition: { pausedIds: string[]; restoredIds: string[] };
    };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const actorUid = effectiveActorUid(ctx);
  const immediate = Boolean(body.immediate);
  const reason = cleanText(body.reason, 240) || 'Cancelled by merchant';

  const existingSub = await env.DB.prepare('SELECT * FROM business_subscriptions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<BusinessSubscriptionRow>()
    .catch(() => null);

  if (!existingSub) {
    throw new GuardError(404, 'SUBSCRIPTION_NOT_FOUND', 'No subscription found for business.');
  }

  const stmts: D1Statement[] = [];
  if (immediate) {
    stmts.push(
      env.DB.prepare(
        `UPDATE business_subscriptions
         SET plan_code = 'free', status = 'CANCELLED',
             purchased_branches = 0, purchased_terminals = 0, purchased_employees = 0,
             current_period_end = ?, cancelled_at = ?, cancel_at_period_end = 0,
             cancellation_reason = ?, auto_renew = 0, last_evaluated_at = ?, updated_at = ?
         WHERE business_id = ?`
      ).bind(nowIso, nowIso, reason, nowIso, nowIso, businessId),
      env.DB.prepare(
        `UPDATE business_subscription_addons
         SET status = 'CANCELLED', cancelled_at = ?, updated_at = ?
         WHERE business_id = ? AND status IN ('ACTIVE', 'GRACE_PERIOD')`
      ).bind(nowIso, nowIso, businessId)
    );
  } else {
    stmts.push(
      env.DB.prepare(
        `UPDATE business_subscriptions
         SET status = 'CANCELLED', cancelled_at = ?, cancel_at_period_end = 1,
             cancellation_reason = ?, auto_renew = 0, last_evaluated_at = ?, updated_at = ?
         WHERE business_id = ?`
      ).bind(nowIso, reason, nowIso, nowIso, businessId)
    );
  }

  stmts.push(
    buildHistoryStmt(env.DB, {
      businessId,
      branchId,
      eventType: 'CANCELLED',
      planCode: immediate ? 'free' : existingSub.plan_code,
      previousPlanCode: existingSub.plan_code,
      statusBefore: existingSub.status,
      statusAfter: 'CANCELLED',
      afterObj: { immediate, cancel_at_period_end: !immediate },
      reason,
      actorUid,
      idempotencyKey,
      nowIso,
    })
  );

  await runBatches(env.DB, stmts);

  const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId, { nowMs });
  const staffTransition = await syncDowngradeAndLegacySnapshots(
    env.DB,
    businessId,
    entitlements,
    actorUid,
    nowIso
  );
  const license = await issueSignedOfflineLicenseFromEntitlements(env, businessId, entitlements);

  const result = { ok: true, immediate, entitlements, license, staff_transition: staffTransition };
  await runBatches(env.DB, [
    buildIdempotencyStatement(
      env.DB,
      businessId,
      idempotencyKey,
      'business_subscriptions',
      businessId,
      result,
      nowIso
    ),
  ]);
  return result;
}

export async function issueRefundForInvoice(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
): Promise<{
  ok: boolean;
  refund: SubscriptionRefundRow;
  invoice: SubscriptionInvoiceRow;
  invoice_status: string;
}> {
  const businessId = resolvePlatformTargetBusinessId(ctx, body.business_id);
  const branchId = cleanText(body.branch_id, 48) || 'main';
  const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
  if (replay) return replay as { ok: boolean; refund: SubscriptionRefundRow; invoice: SubscriptionInvoiceRow; invoice_status: string };

  const invoiceId = cleanText(body.invoice_id, 64);
  if (!invoiceId) {
    throw new GuardError(400, 'INVALID_INVOICE_ID', 'invoice_id is required.');
  }

  const invoice = await env.DB.prepare(
    'SELECT * FROM subscription_invoices WHERE id = ? AND business_id = ? LIMIT 1'
  )
    .bind(invoiceId, businessId)
    .first<SubscriptionInvoiceRow>()
    .catch(() => null);

  if (!invoice) {
    throw new GuardError(404, 'INVOICE_NOT_FOUND', `Invoice '${invoiceId}' not found.`);
  }
  if (invoice.status !== 'PAID' && invoice.status !== 'PARTIALLY_REFUNDED') {
    throw new GuardError(400, 'INVOICE_NOT_REFUNDABLE', `Invoice status '${invoice.status}' cannot be refunded.`);
  }

  const refundableMinor = Math.max(0, invoice.total_minor - invoice.refunded_minor);
  const requestedMinor =
    body.amount_minor !== undefined
      ? Math.trunc(Number(body.amount_minor))
      : refundableMinor;

  if (!Number.isFinite(requestedMinor) || requestedMinor <= 0) {
    throw new GuardError(400, 'INVALID_REFUND_AMOUNT', 'amount_minor must be a positive integer.');
  }
  if (requestedMinor > refundableMinor) {
    throw new GuardError(
      400,
      'REFUND_EXCEEDS_PAID',
      `Requested refund (${requestedMinor} minor) exceeds refundable balance (${refundableMinor} minor).`
    );
  }

  const reason = cleanText(body.reason, 240) || 'Subscription refund';
  const refundMethod = cleanText(body.refund_method, 32) || 'mpesa_b2c';
  const externalRef = cleanText(body.external_ref, 64);
  const nowIso = new Date().toISOString();
  const entryDate = nowIso.slice(0, 10);
  const actorUid = effectiveActorUid(ctx);
  const refundId = nextId('subref');

  // Proportional tax reversal matching invoice tax fraction
  const taxMinor =
    invoice.tax_minor > 0 && invoice.total_minor > 0
      ? Math.min(
          requestedMinor,
          requestedMinor === refundableMinor
            ? Math.max(0, invoice.tax_minor - Math.round((invoice.refunded_minor * invoice.tax_minor) / invoice.total_minor))
            : Math.round((requestedMinor * invoice.tax_minor) / invoice.total_minor)
        )
      : 0;
  const netMinor = requestedMinor - taxMinor;

  const { tenantCoa, platformCoa } = await ensureTenantAndPlatformBillingCoa(env.DB, businessId);
  const tenantInput = buildTenantSubscriptionRefundJournalInput({
    businessId,
    branchId,
    refundId,
    invoiceNo: invoice.invoice_no,
    amountMinor: requestedMinor,
    taxMinor,
    refundMethod,
    reason,
    entryDate,
    actorUid,
  });
  const platformInput = buildPlatformSubscriptionRefundJournalInput({
    businessId,
    refundId,
    invoiceNo: invoice.invoice_no,
    amountMinor: requestedMinor,
    taxMinor,
    refundMethod,
    reason,
    isAddonOnly: invoice.invoice_type === 'ADDON_PURCHASE',
    entryDate,
    actorUid,
  });

  let tenantJournalId: string | null = null;
  let platformJournalId: string | null = null;

  if (tenantInput) {
    const postedTenant = await postJournal(env.DB, tenantInput, `${idempotencyKey}:tenant_ref`, {
      coa: tenantCoa,
      allowAdjustingInSoftLock: true,
    });
    tenantJournalId = postedTenant.entry.id;
  }
  if (platformInput) {
    const postedPlat = await postJournal(env.DB, platformInput, `${idempotencyKey}:plat_ref`, {
      coa: platformCoa,
      allowAdjustingInSoftLock: true,
    });
    platformJournalId = postedPlat.entry.id;
  }

  const nextRefundedTotal = invoice.refunded_minor + requestedMinor;
  const nextInvoiceStatus =
    nextRefundedTotal >= invoice.total_minor ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

  const refundRow: SubscriptionRefundRow = {
    id: refundId,
    business_id: businessId,
    branch_id: branchId,
    invoice_id: invoice.id,
    amount_minor: requestedMinor,
    tax_minor: taxMinor,
    net_minor: netMinor,
    refund_method: refundMethod,
    external_ref: externalRef,
    reason,
    status: 'COMPLETED',
    tenant_journal_id: tenantJournalId,
    platform_journal_id: platformJournalId,
    idempotency_key: idempotencyKey,
    created_by: actorUid,
    created_at: nowIso,
  };

  await runBatches(env.DB, [
    env.DB.prepare(
      `INSERT INTO subscription_refunds (
        id, business_id, branch_id, invoice_id, amount_minor, tax_minor, net_minor,
        refund_method, external_ref, reason, status,
        tenant_journal_id, platform_journal_id, idempotency_key, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?, ?)`
    ).bind(
      refundRow.id,
      refundRow.business_id,
      refundRow.branch_id,
      refundRow.invoice_id,
      refundRow.amount_minor,
      refundRow.tax_minor,
      refundRow.net_minor,
      refundRow.refund_method,
      refundRow.external_ref,
      refundRow.reason,
      refundRow.tenant_journal_id,
      refundRow.platform_journal_id,
      refundRow.idempotency_key,
      refundRow.created_by,
      refundRow.created_at
    ),
    env.DB.prepare(
      `UPDATE subscription_invoices
       SET refunded_minor = ?, status = ?, updated_at = ?
       WHERE id = ? AND business_id = ?`
    ).bind(nextRefundedTotal, nextInvoiceStatus, nowIso, invoice.id, businessId),
    buildHistoryStmt(env.DB, {
      businessId,
      branchId,
      eventType: 'REFUNDED',
      planCode: invoice.plan_code,
      deltaMinor: -requestedMinor,
      invoiceId: invoice.id,
      refundId: refundRow.id,
      journalId: tenantJournalId,
      afterObj: {
        refunded_minor: requestedMinor,
        total_refunded_minor: nextRefundedTotal,
        invoice_status: nextInvoiceStatus,
      },
      reason,
      actorUid,
      idempotencyKey,
      nowIso,
    }),
  ]);

  const updatedInvoice: SubscriptionInvoiceRow = {
    ...invoice,
    refunded_minor: nextRefundedTotal,
    status: nextInvoiceStatus,
    updated_at: nowIso,
  };

  const result = { ok: true, refund: refundRow, invoice: updatedInvoice, invoice_status: nextInvoiceStatus };
  await runBatches(env.DB, [
    buildIdempotencyStatement(
      env.DB,
      businessId,
      idempotencyKey,
      'subscription_refunds',
      refundRow.id,
      result,
      nowIso
    ),
  ]);
  return result;
}

export async function recordUsageMeterDelta(
  ctx: BusinessContext,
  env: Env,
  body: Record<string, unknown>,
  idempotencyKey: string
): Promise<{
  ok: boolean;
  metric_key: EntitlementMetricKey;
  new_value: number;
  meters: BusinessUsageMetersRow;
}> {
  const businessId = resolveBusinessId(ctx, body.business_id);
  const branchId = resolveBranchId(ctx, body.branch_id);
  const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
  if (replay) {
    return replay as {
      ok: boolean;
      metric_key: EntitlementMetricKey;
      new_value: number;
      meters: BusinessUsageMetersRow;
    };
  }

  const metricKey = String(body.metric_key || '').trim() as EntitlementMetricKey;
  const allowedMetrics: EntitlementMetricKey[] = [
    'skus_used',
    'branches_used',
    'terminals_used',
    'employees_used',
    'managers_used',
    'storage_bytes_used',
    'etims_submissions_month',
  ];
  if (!allowedMetrics.includes(metricKey)) {
    throw new GuardError(400, 'INVALID_METRIC_KEY', `Unsupported metric_key '${metricKey}'.`);
  }

  const delta = Math.trunc(Number(body.delta || 0));
  const nowIso = new Date().toISOString();
  const ym = nowIso.slice(0, 7);

  let current = await env.DB.prepare('SELECT * FROM business_usage_meters WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<BusinessUsageMetersRow>()
    .catch(() => null);
  if (!current) {
    current = await refreshBusinessUsageMeters(env.DB, businessId);
  }

  const currentVal =
    metricKey === 'etims_submissions_month' && current.etims_period_ym !== ym
      ? 0
      : Number(current[metricKey] || 0);
  const nextVal = Math.max(0, currentVal + delta);

  if (delta > 0 && body.enforce !== false) {
    await requireEntitlementQuota(env.DB, businessId, metricKey, nextVal);
  }

  const updated: BusinessUsageMetersRow = {
    ...current,
    [metricKey]: nextVal,
    etims_period_ym: metricKey === 'etims_submissions_month' ? ym : current.etims_period_ym,
    last_metered_at: nowIso,
    updated_at: nowIso,
  };

  await runBatches(env.DB, [
    env.DB.prepare(
      `INSERT INTO business_usage_meters (
        business_id, branch_id, skus_used, branches_used, terminals_used,
        employees_used, managers_used, storage_bytes_used,
        etims_submissions_month, etims_period_ym, last_metered_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id) DO UPDATE SET
        skus_used = excluded.skus_used,
        branches_used = excluded.branches_used,
        terminals_used = excluded.terminals_used,
        employees_used = excluded.employees_used,
        managers_used = excluded.managers_used,
        storage_bytes_used = excluded.storage_bytes_used,
        etims_submissions_month = excluded.etims_submissions_month,
        etims_period_ym = excluded.etims_period_ym,
        last_metered_at = excluded.last_metered_at,
        updated_at = excluded.updated_at`
    ).bind(
      updated.business_id,
      branchId,
      updated.skus_used,
      updated.branches_used,
      updated.terminals_used,
      updated.employees_used,
      updated.managers_used,
      updated.storage_bytes_used,
      updated.etims_submissions_month,
      updated.etims_period_ym,
      updated.last_metered_at,
      updated.updated_at
    ),
    env.DB.prepare(
      `INSERT INTO usage_meter_events (
        id, business_id, branch_id, metric_key, delta, new_value, source, idempotency_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      nextId('umev'),
      businessId,
      branchId,
      metricKey,
      delta,
      nextVal,
      cleanText(body.source, 64) || 'api_meter',
      idempotencyKey,
      nowIso
    ),
  ]);

  const result = { ok: true, metric_key: metricKey, new_value: nextVal, meters: updated };
  await runBatches(env.DB, [
    buildIdempotencyStatement(
      env.DB,
      businessId,
      idempotencyKey,
      'business_usage_meters',
      businessId,
      result,
      nowIso
    ),
  ]);
  return result;
}

export async function listInvoicesAndRefunds(
  db: Env['DB'],
  businessId: string,
  limit = 50
): Promise<{
  invoices: Array<SubscriptionInvoiceRow & { lines: SubscriptionInvoiceLineRow[] }>;
  refunds: SubscriptionRefundRow[];
}> {
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const [invRes, linesRes, refRes] = await Promise.all([
    db
      .prepare('SELECT * FROM subscription_invoices WHERE business_id = ? ORDER BY created_at DESC LIMIT ?')
      .bind(businessId, safeLimit)
      .all<SubscriptionInvoiceRow>()
      .catch(() => ({ results: [] as SubscriptionInvoiceRow[] })),
    db
      .prepare('SELECT * FROM subscription_invoice_lines WHERE business_id = ? ORDER BY created_at DESC LIMIT 300')
      .bind(businessId)
      .all<SubscriptionInvoiceLineRow>()
      .catch(() => ({ results: [] as SubscriptionInvoiceLineRow[] })),
    db
      .prepare('SELECT * FROM subscription_refunds WHERE business_id = ? ORDER BY created_at DESC LIMIT ?')
      .bind(businessId, safeLimit)
      .all<SubscriptionRefundRow>()
      .catch(() => ({ results: [] as SubscriptionRefundRow[] })),
  ]);

  const lineMap = new Map<string, SubscriptionInvoiceLineRow[]>();
  for (const ln of linesRes.results || []) {
    const arr = lineMap.get(ln.invoice_id) || [];
    arr.push(ln);
    lineMap.set(ln.invoice_id, arr);
  }

  return {
    invoices: (invRes.results || []).map((inv) => ({
      ...inv,
      lines: lineMap.get(inv.id) || [],
    })),
    refunds: refRes.results || [],
  };
}

export async function listSubscriptionHistory(
  db: Env['DB'],
  businessId: string,
  limit = 100
): Promise<SubscriptionHistoryRow[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const res = await db
    .prepare('SELECT * FROM subscription_history WHERE business_id = ? ORDER BY created_at DESC LIMIT ?')
    .bind(businessId, safeLimit)
    .all<SubscriptionHistoryRow>()
    .catch(() => ({ results: [] as SubscriptionHistoryRow[] }));
  return res.results || [];
}
