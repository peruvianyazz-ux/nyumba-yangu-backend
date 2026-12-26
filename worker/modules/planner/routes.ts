import { SESSION_IDLE_CLAUSE, touchSessionActivity } from '../_shared/sessionPolicy.ts';
import { firstWithSessionScope } from '../_shared/sessionScope.ts';
import type { CoaAccountPostable } from '../../../src/shared/accounting/posting.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  PF_EXPENSE_ACCOUNT_CODE,
  seedPersonalFinanceCoa,
  WALLET_COA_CODE_MAP,
} from '../../../src/shared/personalFinance/engine.ts';
import type {
  HouseholdRole,
  PersonalHousehold,
  PersonalTransaction,
  PersonalWallet,
  SharedBudget,
} from '../../../src/shared/personalFinance/types.ts';
import {
  computeLineTotalMinor,
  computeNextScheduleDate,
  computeProjectPlanRollup,
  mapPlanTypeToLedgerCategory,
  PLAN_ITEM_STATUSES,
  PLAN_RECURRENCE_CADENCES,
  PROJECT_PLAN_TYPES,
  resolveEffectivePlannerPolicy,
} from '../../../src/shared/planner/engine.ts';
import type {
  HouseholdProjectPlan,
  HouseholdProjectPlanItem,
  PlanItemPurchaseStatus,
  PlannerEffectiveRuleKey,
  PlanRecurrenceCadence,
  ProjectPlanEffectiveRule,
  ProjectPlanStatus,
  ProjectPlanType,
} from '../../../src/shared/planner/types.ts';
import type { TransportMode } from '../../../src/shared/types.ts';
import { assertTestAccountEnabledForAuth, assertTestAccountProductionActivated } from '../../../src/shared/testAccounts.ts';
import type { Env } from '../../index.ts';
import { postJournal } from '../accounting/posting.ts';
import { GuardError, jsonResponse } from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  checkIdempotencyReplay,
  cleanText,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

const SESSION_COOKIE = 'maze_session';

const VALID_PLAN_TYPES = new Set<ProjectPlanType>(PROJECT_PLAN_TYPES);
const VALID_ITEM_STATUSES = new Set<PlanItemPurchaseStatus>(PLAN_ITEM_STATUSES);
const VALID_CADENCES = new Set<PlanRecurrenceCadence>(PLAN_RECURRENCE_CADENCES);
const VALID_PLAN_STATUSES = new Set<ProjectPlanStatus>([
  'DRAFT',
  'ACTIVE',
  'IN_PROGRESS',
  'COMPLETED',
  'ARCHIVED',
]);
const VALID_TRANSPORT_MODES = new Set<TransportMode>([
  'walk',
  'bodaboda',
  'matatu',
  'bus',
  'sgr',
  'taxi',
  'car',
]);
const VALID_RULE_KEYS = new Set<PlannerEffectiveRuleKey>([
  'BUDGET_WATCH_THRESHOLD_BPS',
  'BUDGET_OVERRUN_ALERT_BPS',
  'TRANSPORT_CONTINGENCY_BPS',
  'TERM_RECURRENCE_DAYS',
]);

interface ConsumerSessionUser {
  uid: string;
  username: string;
  role: string;
  admin: number;
}

interface PlannerContext {
  user: ConsumerSessionUser;
  household: PersonalHousehold;
  memberRole: HouseholdRole;
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.get('cookie') || '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function extractSessionToken(req: Request): { token: string | null; viaCookie: boolean } {
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const val = auth.slice(7).trim();
    if (val) return { token: val, viaCookie: false };
  }
  const cookieToken = parseCookies(req)[SESSION_COOKIE];
  if (cookieToken) return { token: cookieToken, viaCookie: true };
  return { token: null, viaCookie: false };
}

function assertCsrfIfCookie(req: Request, viaCookie: boolean): void {
  if (!viaCookie || req.method === 'GET' || req.method === 'HEAD') return;
  if (req.headers.get('x-requested-with')) return;
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (origin && host) {
    try {
      if (new URL(origin).host === host) return;
    } catch {
      // fall through
    }
  }
  throw new GuardError(403, 'CSRF_BLOCKED', 'Cross-site request blocked');
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function requireConsumerSession(
  request: Request,
  env: Env
): Promise<ConsumerSessionUser> {
  const { token, viaCookie } = extractSessionToken(request);
  if (!token) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }
  assertCsrfIfCookie(request, viaCookie);

  const digest = await sha256Hex(token);
  const nowSec = Math.floor(Date.now() / 1000);
  const user = await firstWithSessionScope<ConsumerSessionUser & { pending?: number; approved?: number; session_scope?: string }>(env.DB, `SELECT u.uid, u.username, u.role, u.admin, u.pending, u.approved, s.scope AS session_scope
     FROM sessions s
     JOIN users u ON s.uid = u.uid
     WHERE s.digest = ? AND s.expires > ? ${SESSION_IDLE_CLAUSE}
     LIMIT 1`, [digest, nowSec, nowSec]);

  if (!user) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }
  if (user.session_scope === 'signin') {
    throw new GuardError(403, 'SIGNIN_REQUIRED', 'Sign in with your role to continue.');
  }
  assertTestAccountEnabledForAuth(user.uid, env);
  await assertTestAccountProductionActivated(user.uid, env.DB, env);
  await touchSessionActivity(env.DB, digest, nowSec);
  if (user.pending || user.approved === 0) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }
  return { uid: user.uid, username: user.username, role: user.role, admin: user.admin };
}

async function ensurePersonalFinanceCoa(
  db: Env['DB'],
  coaBusinessId: string
): Promise<CoaAccountPostable[]> {
  const existing = await db
    .prepare(
      `SELECT business_id, account_code, name, account_type, normal_side, subtype, vertical_tag,
              is_system, active, COALESCE(is_postable, 1) AS is_postable
       FROM coa_accounts
       WHERE business_id = ?
       LIMIT 100`
    )
    .bind(coaBusinessId)
    .all<CoaAccountPostable>()
    .catch(() => ({ results: [] as CoaAccountPostable[] }));

  const seeded = seedPersonalFinanceCoa(coaBusinessId);
  const haveCodes = new Set((existing.results || []).map((a) => a.account_code));
  const missing = seeded.filter((a) => !haveCodes.has(a.account_code));

  if (missing.length > 0) {
    const nowIso = new Date().toISOString();
    const stmts: D1Statement[] = missing.map((acct) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side,
            subtype, vertical_tag, is_system, active, is_postable, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?)`
        )
        .bind(
          coaBusinessId,
          acct.account_code,
          acct.name,
          acct.account_type,
          acct.normal_side,
          acct.subtype || null,
          acct.vertical_tag || 'personal_finance',
          nowIso
        )
    );
    await runBatches(db, stmts);
    return seeded.map((a) => ({ ...a, is_system: 1, active: 1, is_postable: 1 }));
  }

  return (existing.results || []).map((a) => ({
    ...a,
    normal_balance: a.normal_side,
    level: 3,
    tags: ['personal_finance'],
  }));
}

async function ensureDefaultHouseholdAndWallets(
  db: Env['DB'],
  user: ConsumerSessionUser
): Promise<PersonalHousehold> {
  const existingMember = await db
    .prepare(
      `SELECT h.*
       FROM pf_household_members m
       JOIN pf_households h ON h.id = m.household_id
       WHERE m.member_uid = ? AND m.active = 1
       ORDER BY CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END, m.created_at ASC
       LIMIT 1`
    )
    .bind(user.uid)
    .first<PersonalHousehold>();

  if (existingMember) {
    return existingMember;
  }

  const nowIso = new Date().toISOString();
  const householdId = `hh_${user.uid}`;
  const coaBusinessId = `pf_${householdId}`;
  const houseName = `${user.username}'s Household`.slice(0, 80);

  const stmts: D1Statement[] = [
    db
      .prepare(
        `INSERT OR IGNORE INTO pf_households (
          id, name, owner_uid, currency, coa_business_id, created_at, updated_at
        ) VALUES (?, ?, ?, 'KES', ?, ?, ?)`
      )
      .bind(householdId, houseName, user.uid, coaBusinessId, nowIso, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO pf_household_members (
          household_id, member_uid, username, role, invited_by, active, created_at, updated_at
        ) VALUES (?, ?, ?, 'owner', ?, 1, ?, ?)`
      )
      .bind(householdId, user.uid, user.username, user.uid, nowIso, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO pf_wallets (
          id, household_id, owner_uid, name, wallet_type, provider_name, account_ref,
          currency, coa_account_code, opening_balance_minor, current_balance_minor,
          active, created_at, updated_at
        ) VALUES (?, ?, ?, 'Cash Wallet', 'cash', 'Cash in Hand', NULL, 'KES', '1010', 0, 0, 1, ?, ?)`
      )
      .bind(`w_${user.uid}_cash`, householdId, user.uid, nowIso, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO pf_wallets (
          id, household_id, owner_uid, name, wallet_type, provider_name, account_ref,
          currency, coa_account_code, opening_balance_minor, current_balance_minor,
          active, created_at, updated_at
        ) VALUES (?, ?, ?, 'M-Pesa Wallet', 'mpesa', 'Safaricom M-Pesa', NULL, 'KES', '1020', 0, 0, 1, ?, ?)`
      )
      .bind(`w_${user.uid}_mpesa`, householdId, user.uid, nowIso, nowIso),
  ];

  await runBatches(db, stmts);
  await ensurePersonalFinanceCoa(db, coaBusinessId);

  const created = await db
    .prepare('SELECT * FROM pf_households WHERE id = ? LIMIT 1')
    .bind(householdId)
    .first<PersonalHousehold>();
  return (
    created || {
      id: householdId,
      name: houseName,
      owner_uid: user.uid,
      currency: 'KES',
      coa_business_id: coaBusinessId,
      created_at: nowIso,
      updated_at: nowIso,
    }
  );
}

async function resolvePlannerContext(
  request: Request,
  env: Env,
  requestedHouseholdId?: unknown
): Promise<PlannerContext> {
  const user = await requireConsumerSession(request, env);
  const url = new URL(request.url);
  const cleanRequested =
    cleanText(requestedHouseholdId, 96) ||
    cleanText(url.searchParams.get('household_id'), 96) ||
    cleanText(request.headers.get('x-household-id'), 96);

  if (!cleanRequested) {
    const household = await ensureDefaultHouseholdAndWallets(env.DB, user);
    const membership = await env.DB.prepare(
      `SELECT role FROM pf_household_members
       WHERE household_id = ? AND member_uid = ? AND active = 1
       LIMIT 1`
    )
      .bind(household.id, user.uid)
      .first<{ role: HouseholdRole }>();

    return {
      user,
      household,
      memberRole: membership?.role || (household.owner_uid === user.uid ? 'owner' : 'contributor'),
    };
  }

  const household = await env.DB.prepare(
    'SELECT * FROM pf_households WHERE id = ? LIMIT 1'
  )
    .bind(cleanRequested)
    .first<PersonalHousehold>();

  if (!household) {
    throw new GuardError(404, 'HOUSEHOLD_NOT_FOUND', `Household '${cleanRequested}' not found.`);
  }

  const membership = await env.DB.prepare(
    `SELECT role FROM pf_household_members
     WHERE household_id = ? AND member_uid = ? AND active = 1
     LIMIT 1`
  )
    .bind(household.id, user.uid)
    .first<{ role: HouseholdRole }>();

  if (!membership) {
    throw new GuardError(
      403,
      'FORBIDDEN',
      'Tenancy violation: you are not a member of this household planner.'
    );
  }

  return {
    user,
    household,
    memberRole: membership.role,
  };
}

function assertRoleAtLeast(
  ctx: PlannerContext,
  allowed: readonly HouseholdRole[],
  action: string
): void {
  if (!allowed.includes(ctx.memberRole)) {
    throw new GuardError(
      403,
      'FORBIDDEN',
      `Role '${ctx.memberRole}' is not permitted to ${action}.`
    );
  }
}

function parseMinor(raw: unknown, field: string, opts?: { allowZero?: boolean }): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new GuardError(400, 'INVALID_AMOUNT', `${field} must be an integer minor-unit amount.`);
  }
  if (opts?.allowZero ? n < 0 : n <= 0) {
    throw new GuardError(
      400,
      'INVALID_AMOUNT',
      opts?.allowZero ? `${field} cannot be negative.` : `${field} must be greater than zero.`
    );
  }
  if (n > 100_000_000_000) {
    throw new GuardError(400, 'INVALID_AMOUNT', `${field} exceeds maximum bound.`);
  }
  return n;
}

function parsePositiveQty(raw: unknown, fallback = 1): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const q = Number(raw);
  if (!Number.isFinite(q) || q <= 0 || q > 1_000_000) {
    throw new GuardError(400, 'INVALID_QUANTITY', 'quantity must be between 0 and 1,000,000.');
  }
  return Math.round(q * 1000) / 1000;
}

function buildUpdatePlanRollupStatement(
  db: Env['DB'],
  plan: HouseholdProjectPlan,
  items: readonly HouseholdProjectPlanItem[],
  nowIso: string
): { statement: D1Statement; updatedPlan: HouseholdProjectPlan } {
  const rollup = computeProjectPlanRollup({ plan, items });
  const nextStatus = rollup.suggested_status;
  const completedAt =
    nextStatus === 'COMPLETED' ? plan.completed_at || nowIso : null;

  const updatedPlan: HouseholdProjectPlan = {
    ...plan,
    status: nextStatus,
    estimated_items_minor: rollup.estimated_items_minor,
    actual_items_minor: rollup.actual_items_minor,
    estimated_total_minor: rollup.estimated_total_minor,
    actual_total_minor: rollup.actual_total_minor,
    item_count: rollup.active_item_count,
    purchased_count: rollup.purchased_count,
    completion_bps: rollup.completion_bps,
    completed_at: completedAt,
    updated_at: nowIso,
  };

  const statement = db
    .prepare(
      `UPDATE pf_project_plans
       SET status = ?,
           estimated_items_minor = ?,
           actual_items_minor = ?,
           estimated_total_minor = ?,
           actual_total_minor = ?,
           item_count = ?,
           purchased_count = ?,
           completion_bps = ?,
           completed_at = ?,
           updated_at = ?
       WHERE id = ? AND household_id = ?`
    )
    .bind(
      updatedPlan.status,
      updatedPlan.estimated_items_minor,
      updatedPlan.actual_items_minor,
      updatedPlan.estimated_total_minor,
      updatedPlan.actual_total_minor,
      updatedPlan.item_count,
      updatedPlan.purchased_count,
      updatedPlan.completion_bps,
      updatedPlan.completed_at,
      nowIso,
      plan.id,
      plan.household_id
    );

  return { statement, updatedPlan };
}

export const plannerModule: WorkerModule = {
  name: 'planner',
  register(router) {
    // 1. Load complete Household Project Plans workspace
    router.get('/api/v2/planner/plans', async ({ request, env, url }) => {
      try {
        const ctx = await resolvePlannerContext(request, env);
        const includeArchived = url.searchParams.get('include_archived') === '1';

        const [plansRes, itemsRes, rulesRes, walletsRes, budgetsRes, txRes] =
          await Promise.all([
            includeArchived
              ? env.DB.prepare(
                  `SELECT * FROM pf_project_plans
                   WHERE household_id = ?
                   ORDER BY updated_at DESC
                   LIMIT 100`
                )
                  .bind(ctx.household.id)
                  .all<HouseholdProjectPlan>()
              : env.DB.prepare(
                  `SELECT * FROM pf_project_plans
                   WHERE household_id = ? AND status != 'ARCHIVED'
                   ORDER BY updated_at DESC
                   LIMIT 100`
                )
                  .bind(ctx.household.id)
                  .all<HouseholdProjectPlan>(),
            env.DB.prepare(
              `SELECT * FROM pf_project_plan_items
               WHERE household_id = ?
               ORDER BY sort_order ASC, created_at ASC
               LIMIT 1000`
            )
              .bind(ctx.household.id)
              .all<HouseholdProjectPlanItem>(),
            env.DB.prepare(
              `SELECT * FROM pf_project_plan_rules
               WHERE household_id IN (?, '__default__')
               ORDER BY effective_from DESC
               LIMIT 60`
            )
              .bind(ctx.household.id)
              .all<ProjectPlanEffectiveRule>(),
            env.DB.prepare(
              `SELECT * FROM pf_wallets
               WHERE household_id = ? AND active = 1
               ORDER BY created_at ASC
               LIMIT 50`
            )
              .bind(ctx.household.id)
              .all<PersonalWallet>(),
            env.DB.prepare(
              `SELECT * FROM pf_shared_budgets
               WHERE household_id = ?
               ORDER BY period_ym DESC, category ASC
               LIMIT 120`
            )
              .bind(ctx.household.id)
              .all<SharedBudget>(),
            env.DB.prepare(
              `SELECT * FROM pf_transactions
               WHERE household_id = ?
               ORDER BY tx_date DESC, created_at DESC
               LIMIT 250`
            )
              .bind(ctx.household.id)
              .all<
                PersonalTransaction & {
                  project_plan_id?: string | null;
                  project_plan_item_id?: string | null;
                }
              >(),
          ]);

        return jsonResponse({
          ok: true,
          household: { ...ctx.household, my_role: ctx.memberRole },
          member_role: ctx.memberRole,
          plans: plansRes.results || [],
          items: itemsRes.results || [],
          effective_rules: rulesRes.results || [],
          wallets: walletsRes.results || [],
          shared_budgets: budgetsRes.results || [],
          transactions: txRes.results || [],
        });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 2. Create or update a Household Project Plan (and auto-sync Shared Budget)
    router.post('/api/v2/planner/plans', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePlannerContext(request, env, body.household_id);
        assertRoleAtLeast(
          ctx,
          ['owner', 'admin', 'editor', 'contributor'],
          'create or update household project plans'
        );
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const title = cleanText(body.title, 120);
        if (!title) {
          throw new GuardError(400, 'INVALID_TITLE', 'Plan title is required.');
        }

        const planType = cleanText(body.plan_type, 40) as ProjectPlanType | null;
        if (!planType || !VALID_PLAN_TYPES.has(planType)) {
          throw new GuardError(400, 'INVALID_PLAN_TYPE', 'Unsupported project plan_type.');
        }

        const budgetLimitMinor =
          body.budget_limit_minor !== undefined && body.budget_limit_minor !== null
            ? parseMinor(body.budget_limit_minor, 'budget_limit_minor', { allowZero: true })
            : 0;
        const transportEstMinor =
          body.transport_est_minor !== undefined && body.transport_est_minor !== null
            ? parseMinor(body.transport_est_minor, 'transport_est_minor', { allowZero: true })
            : 0;
        const transportActualMinorInput =
          body.transport_actual_minor !== undefined && body.transport_actual_minor !== null
            ? parseMinor(body.transport_actual_minor, 'transport_actual_minor', { allowZero: true })
            : null;

        const targetDate = cleanText(body.target_date, 10) || todayIsoDate();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
          throw new GuardError(400, 'INVALID_DATE', 'target_date must be YYYY-MM-DD.');
        }

        const cadenceRaw = (cleanText(body.recurrence_cadence, 24) || 'NONE') as PlanRecurrenceCadence;
        if (!VALID_CADENCES.has(cadenceRaw)) {
          throw new GuardError(400, 'INVALID_CADENCE', 'Unsupported recurrence_cadence.');
        }
        const intervalDays =
          body.recurrence_interval_days !== undefined && body.recurrence_interval_days !== null
            ? Math.max(1, Math.min(365, Math.round(Number(body.recurrence_interval_days) || 0)))
            : null;

        const budgetCategory =
          cleanText(body.budget_category, 64) || mapPlanTypeToLedgerCategory(planType);
        const budgetPeriodYm =
          cleanText(body.budget_period_ym, 7) || periodYmFromDate(targetDate);
        if (!/^\d{4}-\d{2}$/.test(budgetPeriodYm)) {
          throw new GuardError(400, 'INVALID_PERIOD', 'budget_period_ym must be YYYY-MM.');
        }

        const autoReconcile = body.auto_reconcile_budget !== false ? 1 : 0;
        const linkedWalletId = cleanText(body.linked_wallet_id, 64);
        const originCounty = cleanText(body.origin_county, 64);
        const originTown = cleanText(body.origin_town, 64);
        const destinationCounty = cleanText(body.destination_county, 64);
        const destinationTown = cleanText(body.destination_town, 64);
        const transportModeRaw = cleanText(body.transport_mode, 24) as TransportMode | null;
        const transportMode =
          transportModeRaw && VALID_TRANSPORT_MODES.has(transportModeRaw)
            ? transportModeRaw
            : 'matatu';
        const roundTrip = body.round_trip === false || body.round_trip === 0 ? 0 : 1;
        const notes = cleanText(body.notes, 400);

        const requestedId = cleanText(body.id, 64);
        const nowIso = new Date().toISOString();

        const [existingPlan, rulesRes] = await Promise.all([
          requestedId
            ? env.DB.prepare(
                'SELECT * FROM pf_project_plans WHERE id = ? AND household_id = ? LIMIT 1'
              )
                .bind(requestedId, ctx.household.id)
                .first<HouseholdProjectPlan>()
            : Promise.resolve(null),
          env.DB.prepare(
            `SELECT * FROM pf_project_plan_rules
             WHERE household_id IN (?, '__default__')
             LIMIT 60`
          )
            .bind(ctx.household.id)
            .all<ProjectPlanEffectiveRule>(),
        ]);

        if (requestedId && !existingPlan) {
          throw new GuardError(
            404,
            'PLAN_NOT_FOUND',
            `Project plan '${requestedId}' was not found in this household.`
          );
        }

        if (linkedWalletId) {
          const wRow = await env.DB.prepare(
            'SELECT id FROM pf_wallets WHERE id = ? AND household_id = ? AND active = 1 LIMIT 1'
          )
            .bind(linkedWalletId, ctx.household.id)
            .first<{ id: string }>();
          if (!wRow) {
            throw new GuardError(404, 'WALLET_NOT_FOUND', 'Linked wallet not found in household.');
          }
        }

        const policy = resolveEffectivePlannerPolicy(rulesRes.results || [], targetDate);
        const explicitNextRun = cleanText(body.next_run_date, 10);
        const computedNextRun =
          cadenceRaw === 'NONE'
            ? null
            : explicitNextRun && /^\d{4}-\d{2}-\d{2}$/.test(explicitNextRun)
              ? explicitNextRun
              : computeNextScheduleDate(
                  targetDate,
                  cadenceRaw,
                  policy.term_recurrence_days,
                  intervalDays
                );

        const statusInput = cleanText(body.status, 24) as ProjectPlanStatus | null;
        const safeStatus: ProjectPlanStatus =
          statusInput && VALID_PLAN_STATUSES.has(statusInput)
            ? statusInput
            : existingPlan?.status || 'ACTIVE';

        const planId = existingPlan?.id || nextId('pplan');
        const stmts: D1Statement[] = [];
        const createdStarterItems: HouseholdProjectPlanItem[] = [];

        let currentItems: HouseholdProjectPlanItem[] = [];
        if (existingPlan) {
          const itemsRes = await env.DB.prepare(
            `SELECT * FROM pf_project_plan_items
             WHERE household_id = ? AND plan_id = ?
             ORDER BY sort_order ASC, created_at ASC
             LIMIT 500`
          )
            .bind(ctx.household.id, planId)
            .all<HouseholdProjectPlanItem>();
          currentItems = itemsRes.results || [];
        } else if (Array.isArray(body.starter_items) && body.starter_items.length > 0) {
          const capped = body.starter_items.slice(0, 50);
          capped.forEach((rawItem, idx) => {
            if (!rawItem || typeof rawItem !== 'object') return;
            const r = rawItem as Record<string, unknown>;
            const productName = cleanText(r.product_name, 120);
            if (!productName) return;
            const qty = parsePositiveQty(r.quantity, 1);
            const estUnit =
              r.est_unit_price_minor !== undefined && r.est_unit_price_minor !== null
                ? parseMinor(r.est_unit_price_minor, 'est_unit_price_minor', { allowZero: true })
                : 0;
            const estLine = computeLineTotalMinor(qty, estUnit);
            const itemObj: HouseholdProjectPlanItem = {
              id: nextId('pitem'),
              household_id: ctx.household.id,
              plan_id: planId,
              product_name: productName,
              brand: cleanText(r.brand, 64),
              category: cleanText(r.category, 64),
              quantity: qty,
              unit: cleanText(r.unit, 24) || 'unit(s)',
              est_unit_price_minor: estUnit,
              actual_unit_price_minor: null,
              est_line_total_minor: estLine,
              actual_line_total_minor: 0,
              preferred_vendor: cleanText(r.preferred_vendor, 100),
              vendor_listing_id: cleanText(r.vendor_listing_id, 64),
              purchase_status: 'pending',
              purchased_date: null,
              linked_tx_id: null,
              linked_journal_id: null,
              linked_purchase_id: null,
              notes: cleanText(r.notes, 240),
              sort_order: idx,
              created_at: nowIso,
              updated_at: nowIso,
            };
            createdStarterItems.push(itemObj);
            currentItems.push(itemObj);
            stmts.push(
              env.DB.prepare(
                `INSERT INTO pf_project_plan_items (
                  id, household_id, plan_id, product_name, brand, category, quantity, unit,
                  est_unit_price_minor, actual_unit_price_minor, est_line_total_minor,
                  actual_line_total_minor, preferred_vendor, vendor_listing_id, purchase_status,
                  purchased_date, linked_tx_id, linked_journal_id, linked_purchase_id,
                  notes, sort_order, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, ?, 'pending', NULL, NULL, NULL, NULL, ?, ?, ?, ?)`
              ).bind(
                itemObj.id,
                itemObj.household_id,
                itemObj.plan_id,
                itemObj.product_name,
                itemObj.brand || null,
                itemObj.category || null,
                itemObj.quantity,
                itemObj.unit,
                itemObj.est_unit_price_minor,
                itemObj.est_line_total_minor,
                itemObj.preferred_vendor || null,
                itemObj.vendor_listing_id || null,
                itemObj.notes || null,
                itemObj.sort_order,
                nowIso,
                nowIso
              )
            );
          });
        }

        const draftPlan: HouseholdProjectPlan = {
          id: planId,
          household_id: ctx.household.id,
          owner_uid: existingPlan?.owner_uid || ctx.user.uid,
          title,
          plan_type: planType,
          status: safeStatus,
          budget_limit_minor: budgetLimitMinor,
          transport_est_minor: transportEstMinor,
          transport_actual_minor:
            transportActualMinorInput !== null
              ? transportActualMinorInput
              : existingPlan?.transport_actual_minor || 0,
          estimated_items_minor: existingPlan?.estimated_items_minor || 0,
          actual_items_minor: existingPlan?.actual_items_minor || 0,
          estimated_total_minor: existingPlan?.estimated_total_minor || 0,
          actual_total_minor: existingPlan?.actual_total_minor || 0,
          item_count: currentItems.length,
          purchased_count: existingPlan?.purchased_count || 0,
          completion_bps: existingPlan?.completion_bps || 0,
          budget_category: budgetCategory,
          budget_period_ym: budgetPeriodYm,
          auto_reconcile_budget: autoReconcile,
          linked_wallet_id: linkedWalletId,
          target_date: targetDate,
          recurrence_cadence: cadenceRaw,
          recurrence_interval_days: intervalDays,
          next_run_date: computedNextRun,
          last_generated_at: existingPlan?.last_generated_at || null,
          parent_plan_id: existingPlan?.parent_plan_id || null,
          origin_county: originCounty,
          origin_town: originTown,
          destination_county: destinationCounty,
          destination_town: destinationTown,
          transport_mode: transportMode,
          round_trip: roundTrip,
          notes,
          completed_at: existingPlan?.completed_at || null,
          created_at: existingPlan?.created_at || nowIso,
          updated_at: nowIso,
        };

        const rollup = computeProjectPlanRollup({ plan: draftPlan, items: currentItems, policy });
        const finalPlan: HouseholdProjectPlan = {
          ...draftPlan,
          status: safeStatus === 'ARCHIVED' || safeStatus === 'DRAFT' ? safeStatus : rollup.suggested_status,
          estimated_items_minor: rollup.estimated_items_minor,
          actual_items_minor: rollup.actual_items_minor,
          estimated_total_minor: rollup.estimated_total_minor,
          actual_total_minor: rollup.actual_total_minor,
          item_count: rollup.active_item_count,
          purchased_count: rollup.purchased_count,
          completion_bps: rollup.completion_bps,
          completed_at:
            rollup.suggested_status === 'COMPLETED' ? draftPlan.completed_at || nowIso : null,
        };

        if (existingPlan) {
          stmts.push(
            env.DB.prepare(
              `UPDATE pf_project_plans
               SET title = ?, plan_type = ?, status = ?, budget_limit_minor = ?,
                   transport_est_minor = ?, transport_actual_minor = ?,
                   estimated_items_minor = ?, actual_items_minor = ?,
                   estimated_total_minor = ?, actual_total_minor = ?,
                   item_count = ?, purchased_count = ?, completion_bps = ?,
                   budget_category = ?, budget_period_ym = ?, auto_reconcile_budget = ?,
                   linked_wallet_id = ?, target_date = ?, recurrence_cadence = ?,
                   recurrence_interval_days = ?, next_run_date = ?,
                   origin_county = ?, origin_town = ?, destination_county = ?, destination_town = ?,
                   transport_mode = ?, round_trip = ?, notes = ?, completed_at = ?, updated_at = ?
               WHERE id = ? AND household_id = ?`
            ).bind(
              finalPlan.title,
              finalPlan.plan_type,
              finalPlan.status,
              finalPlan.budget_limit_minor,
              finalPlan.transport_est_minor,
              finalPlan.transport_actual_minor,
              finalPlan.estimated_items_minor,
              finalPlan.actual_items_minor,
              finalPlan.estimated_total_minor,
              finalPlan.actual_total_minor,
              finalPlan.item_count,
              finalPlan.purchased_count,
              finalPlan.completion_bps,
              finalPlan.budget_category,
              finalPlan.budget_period_ym,
              autoReconcile,
              finalPlan.linked_wallet_id || null,
              finalPlan.target_date || null,
              finalPlan.recurrence_cadence,
              finalPlan.recurrence_interval_days || null,
              finalPlan.next_run_date || null,
              finalPlan.origin_county || null,
              finalPlan.origin_town || null,
              finalPlan.destination_county || null,
              finalPlan.destination_town || null,
              finalPlan.transport_mode || 'matatu',
              roundTrip,
              finalPlan.notes || null,
              finalPlan.completed_at || null,
              nowIso,
              planId,
              ctx.household.id
            )
          );
        } else {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO pf_project_plans (
                id, household_id, owner_uid, title, plan_type, status,
                budget_limit_minor, transport_est_minor, transport_actual_minor,
                estimated_items_minor, actual_items_minor, estimated_total_minor, actual_total_minor,
                item_count, purchased_count, completion_bps,
                budget_category, budget_period_ym, auto_reconcile_budget,
                linked_wallet_id, target_date, recurrence_cadence, recurrence_interval_days,
                next_run_date, last_generated_at, parent_plan_id,
                origin_county, origin_town, destination_county, destination_town,
                transport_mode, round_trip, notes, completed_at, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              finalPlan.id,
              finalPlan.household_id,
              finalPlan.owner_uid,
              finalPlan.title,
              finalPlan.plan_type,
              finalPlan.status,
              finalPlan.budget_limit_minor,
              finalPlan.transport_est_minor,
              finalPlan.transport_actual_minor,
              finalPlan.estimated_items_minor,
              finalPlan.actual_items_minor,
              finalPlan.estimated_total_minor,
              finalPlan.actual_total_minor,
              finalPlan.item_count,
              finalPlan.purchased_count,
              finalPlan.completion_bps,
              finalPlan.budget_category,
              finalPlan.budget_period_ym,
              autoReconcile,
              finalPlan.linked_wallet_id || null,
              finalPlan.target_date || null,
              finalPlan.recurrence_cadence,
              finalPlan.recurrence_interval_days || null,
              finalPlan.next_run_date || null,
              finalPlan.origin_county || null,
              finalPlan.origin_town || null,
              finalPlan.destination_county || null,
              finalPlan.destination_town || null,
              finalPlan.transport_mode || 'matatu',
              roundTrip,
              finalPlan.notes || null,
              finalPlan.completed_at || null,
              nowIso,
              nowIso
            )
          );
        }

        let syncedBudget: SharedBudget | null = null;
        if (autoReconcile === 1 && budgetLimitMinor > 0) {
          const existingBudget = await env.DB.prepare(
            `SELECT * FROM pf_shared_budgets
             WHERE household_id = ? AND category = ? AND period_ym = ?
             LIMIT 1`
          )
            .bind(ctx.household.id, budgetCategory, budgetPeriodYm)
            .first<SharedBudget>();

          const newLimit = existingBudget
            ? Math.max(Number(existingBudget.limit_minor || 0), budgetLimitMinor)
            : budgetLimitMinor;
          const budgetId = existingBudget?.id || nextId('pfbud');
          stmts.push(
            env.DB.prepare(
              `INSERT INTO pf_shared_budgets (
                id, household_id, owner_uid, category, period_ym, limit_minor,
                alert_threshold_bps, rollover_enabled, notes, created_by_uid, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
              ON CONFLICT(household_id, category, period_ym) DO UPDATE SET
                limit_minor = CASE
                  WHEN pf_shared_budgets.limit_minor < excluded.limit_minor THEN excluded.limit_minor
                  ELSE pf_shared_budgets.limit_minor
                END,
                updated_at = excluded.updated_at`
            ).bind(
              budgetId,
              ctx.household.id,
              ctx.user.uid,
              budgetCategory,
              budgetPeriodYm,
              newLimit,
              policy.budget_watch_threshold_bps,
              `Auto-linked from household plan: ${finalPlan.title}`.slice(0, 240),
              ctx.user.uid,
              existingBudget?.created_at || nowIso,
              nowIso
            )
          );
          syncedBudget = {
            id: budgetId,
            household_id: ctx.household.id,
            owner_uid: existingBudget?.owner_uid || ctx.user.uid,
            category: budgetCategory,
            period_ym: budgetPeriodYm,
            limit_minor: newLimit,
            alert_threshold_bps:
              existingBudget?.alert_threshold_bps ?? policy.budget_watch_threshold_bps,
            rollover_enabled: existingBudget?.rollover_enabled ?? 0,
            notes:
              existingBudget?.notes ||
              `Auto-linked from household plan: ${finalPlan.title}`.slice(0, 240),
            created_by_uid: existingBudget?.created_by_uid || ctx.user.uid,
            created_at: existingBudget?.created_at || nowIso,
            updated_at: nowIso,
          };
        }

        const resultPayload = {
          plan: finalPlan,
          created_items: createdStarterItems,
          shared_budget: syncedBudget,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_project_plans',
            planId,
            resultPayload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);

        return jsonResponse({ ok: true, ...resultPayload }, existingPlan ? 200 : 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 3. Delete or Archive a Project Plan
    router.delete('/api/v2/planner/plans/:id', async ({ request, env, params, url }) => {
      try {
        const ctx = await resolvePlannerContext(request, env);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor'], 'delete household project plans');
        const idemKey = requireIdempotencyKey(request, {});

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const planId = cleanText(params.id, 64);
        if (!planId) {
          throw new GuardError(400, 'INVALID_ID', 'Plan ID is required.');
        }

        const existingPlan = await env.DB.prepare(
          'SELECT * FROM pf_project_plans WHERE id = ? AND household_id = ? LIMIT 1'
        )
          .bind(planId, ctx.household.id)
          .first<HouseholdProjectPlan>();
        if (!existingPlan) {
          throw new GuardError(404, 'PLAN_NOT_FOUND', 'Project plan not found in household.');
        }

        const linkedTx = await env.DB.prepare(
          `SELECT id FROM pf_transactions
           WHERE household_id = ? AND project_plan_id = ?
           LIMIT 1`
        )
          .bind(ctx.household.id, planId)
          .first<{ id: string }>();

        const forceArchive = url.searchParams.get('archive') === '1' || Boolean(linkedTx);
        const nowIso = new Date().toISOString();
        const resultPayload = {
          plan_id: planId,
          archived: forceArchive,
          deleted: !forceArchive,
        };

        const stmts: D1Statement[] = forceArchive
          ? [
              env.DB.prepare(
                `UPDATE pf_project_plans
                 SET status = 'ARCHIVED', updated_at = ?
                 WHERE id = ? AND household_id = ?`
              ).bind(nowIso, planId, ctx.household.id),
            ]
          : [
              env.DB.prepare(
                'DELETE FROM pf_project_plan_items WHERE plan_id = ? AND household_id = ?'
              ).bind(planId, ctx.household.id),
              env.DB.prepare(
                'DELETE FROM pf_project_plans WHERE id = ? AND household_id = ?'
              ).bind(planId, ctx.household.id),
            ];

        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_project_plans',
            planId,
            resultPayload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);

        return jsonResponse({ ok: true, ...resultPayload });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 4. Add or update items inside a Household Project Plan (recomputes rollup)
    router.post('/api/v2/planner/plans/:id/items', async ({ request, env, params }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePlannerContext(request, env, body.household_id);
        assertRoleAtLeast(
          ctx,
          ['owner', 'admin', 'editor', 'contributor'],
          'manage project plan items'
        );
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const planId = cleanText(params.id, 64);
        if (!planId) {
          throw new GuardError(400, 'INVALID_ID', 'Plan ID is required.');
        }

        const [plan, existingItemsRes] = await Promise.all([
          env.DB.prepare(
            'SELECT * FROM pf_project_plans WHERE id = ? AND household_id = ? LIMIT 1'
          )
            .bind(planId, ctx.household.id)
            .first<HouseholdProjectPlan>(),
          env.DB.prepare(
            `SELECT * FROM pf_project_plan_items
             WHERE plan_id = ? AND household_id = ?
             ORDER BY sort_order ASC, created_at ASC
             LIMIT 500`
          )
            .bind(planId, ctx.household.id)
            .all<HouseholdProjectPlanItem>(),
        ]);

        if (!plan) {
          throw new GuardError(404, 'PLAN_NOT_FOUND', 'Project plan not found in household.');
        }

        const rawInputs = Array.isArray(body.items)
          ? (body.items as unknown[]).slice(0, 50)
          : [body];
        if (rawInputs.length === 0) {
          throw new GuardError(400, 'MISSING_ITEMS', 'At least one item payload is required.');
        }

        const existingMap = new Map<string, HouseholdProjectPlanItem>(
          (existingItemsRes.results || []).map((it) => [it.id, it])
        );
        const nowIso = new Date().toISOString();
        const stmts: D1Statement[] = [];
        const savedItems: HouseholdProjectPlanItem[] = [];

        for (let idx = 0; idx < rawInputs.length; idx += 1) {
          const raw = rawInputs[idx];
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
          const r = raw as Record<string, unknown>;
          const requestedItemId = cleanText(r.id, 64);
          const existing = requestedItemId ? existingMap.get(requestedItemId) : undefined;
          if (requestedItemId && !existing) {
            throw new GuardError(
              404,
              'ITEM_NOT_FOUND',
              `Item '${requestedItemId}' not found in this plan.`
            );
          }

          const productName = cleanText(r.product_name, 120) || existing?.product_name;
          if (!productName) {
            throw new GuardError(400, 'INVALID_PRODUCT', 'product_name is required.');
          }

          const qty = parsePositiveQty(r.quantity, existing?.quantity ?? 1);
          const estUnitMinor =
            r.est_unit_price_minor !== undefined && r.est_unit_price_minor !== null
              ? parseMinor(r.est_unit_price_minor, 'est_unit_price_minor', { allowZero: true })
              : existing?.est_unit_price_minor ?? 0;

          const actualUnitMinor =
            r.actual_unit_price_minor === null
              ? null
              : r.actual_unit_price_minor !== undefined
                ? parseMinor(r.actual_unit_price_minor, 'actual_unit_price_minor', {
                    allowZero: true,
                  })
                : existing?.actual_unit_price_minor ?? null;

          const statusRaw = (cleanText(r.purchase_status, 24) ||
            existing?.purchase_status ||
            'pending') as PlanItemPurchaseStatus;
          if (!VALID_ITEM_STATUSES.has(statusRaw)) {
            throw new GuardError(400, 'INVALID_STATUS', 'Unsupported purchase_status.');
          }

          const estLineTotalMinor = computeLineTotalMinor(qty, estUnitMinor);
          const actualLineTotalMinor =
            actualUnitMinor !== null
              ? computeLineTotalMinor(qty, actualUnitMinor)
              : statusRaw === 'purchased'
                ? estLineTotalMinor
                : existing?.actual_line_total_minor || 0;

          const itemId = existing?.id || nextId('pitem');
          const purchasedDate =
            statusRaw === 'purchased'
              ? existing?.purchased_date || todayIsoDate()
              : statusRaw === 'pending' || statusRaw === 'shortlisted'
                ? null
                : existing?.purchased_date || null;

          const saved: HouseholdProjectPlanItem = {
            id: itemId,
            household_id: ctx.household.id,
            plan_id: planId,
            product_name: productName,
            brand:
              r.brand !== undefined ? cleanText(r.brand, 64) : existing?.brand || null,
            category:
              r.category !== undefined ? cleanText(r.category, 64) : existing?.category || null,
            quantity: qty,
            unit: cleanText(r.unit, 24) || existing?.unit || 'unit(s)',
            est_unit_price_minor: estUnitMinor,
            actual_unit_price_minor: actualUnitMinor,
            est_line_total_minor: estLineTotalMinor,
            actual_line_total_minor: actualLineTotalMinor,
            preferred_vendor:
              r.preferred_vendor !== undefined
                ? cleanText(r.preferred_vendor, 100)
                : existing?.preferred_vendor || null,
            vendor_listing_id:
              r.vendor_listing_id !== undefined
                ? cleanText(r.vendor_listing_id, 64)
                : existing?.vendor_listing_id || null,
            purchase_status: statusRaw,
            purchased_date: purchasedDate,
            linked_tx_id: existing?.linked_tx_id || null,
            linked_journal_id: existing?.linked_journal_id || null,
            linked_purchase_id: existing?.linked_purchase_id || null,
            notes: r.notes !== undefined ? cleanText(r.notes, 240) : existing?.notes || null,
            sort_order:
              r.sort_order !== undefined && Number.isFinite(Number(r.sort_order))
                ? Math.round(Number(r.sort_order))
                : existing?.sort_order ?? existingMap.size + idx,
            created_at: existing?.created_at || nowIso,
            updated_at: nowIso,
          };

          savedItems.push(saved);
          existingMap.set(saved.id, saved);

          if (existing) {
            stmts.push(
              env.DB.prepare(
                `UPDATE pf_project_plan_items
                 SET product_name = ?, brand = ?, category = ?, quantity = ?, unit = ?,
                     est_unit_price_minor = ?, actual_unit_price_minor = ?,
                     est_line_total_minor = ?, actual_line_total_minor = ?,
                     preferred_vendor = ?, vendor_listing_id = ?, purchase_status = ?,
                     purchased_date = ?, notes = ?, sort_order = ?, updated_at = ?
                 WHERE id = ? AND plan_id = ? AND household_id = ?`
              ).bind(
                saved.product_name,
                saved.brand || null,
                saved.category || null,
                saved.quantity,
                saved.unit,
                saved.est_unit_price_minor,
                saved.actual_unit_price_minor ?? null,
                saved.est_line_total_minor,
                saved.actual_line_total_minor,
                saved.preferred_vendor || null,
                saved.vendor_listing_id || null,
                saved.purchase_status,
                saved.purchased_date || null,
                saved.notes || null,
                saved.sort_order,
                nowIso,
                saved.id,
                planId,
                ctx.household.id
              )
            );
          } else {
            stmts.push(
              env.DB.prepare(
                `INSERT INTO pf_project_plan_items (
                  id, household_id, plan_id, product_name, brand, category, quantity, unit,
                  est_unit_price_minor, actual_unit_price_minor, est_line_total_minor,
                  actual_line_total_minor, preferred_vendor, vendor_listing_id, purchase_status,
                  purchased_date, linked_tx_id, linked_journal_id, linked_purchase_id,
                  notes, sort_order, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?)`
              ).bind(
                saved.id,
                saved.household_id,
                saved.plan_id,
                saved.product_name,
                saved.brand || null,
                saved.category || null,
                saved.quantity,
                saved.unit,
                saved.est_unit_price_minor,
                saved.actual_unit_price_minor ?? null,
                saved.est_line_total_minor,
                saved.actual_line_total_minor,
                saved.preferred_vendor || null,
                saved.vendor_listing_id || null,
                saved.purchase_status,
                saved.purchased_date || null,
                saved.notes || null,
                saved.sort_order,
                nowIso,
                nowIso
              )
            );
          }
        }

        const allItems = [...existingMap.values()].sort((a, b) => a.sort_order - b.sort_order);
        const { statement: planRollupStmt, updatedPlan } = buildUpdatePlanRollupStatement(
          env.DB,
          plan,
          allItems,
          nowIso
        );
        stmts.push(planRollupStmt);

        const resultPayload = {
          plan: updatedPlan,
          saved_items: savedItems,
          items: allItems,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_project_plan_items',
            planId,
            resultPayload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);

        return jsonResponse({ ok: true, ...resultPayload });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 5. Delete an item from a project plan and recompute plan totals
    router.delete(
      '/api/v2/planner/plans/:id/items/:itemId',
      async ({ request, env, params }) => {
        try {
          const ctx = await resolvePlannerContext(request, env);
          assertRoleAtLeast(ctx, ['owner', 'admin', 'editor'], 'delete project plan items');
          const idemKey = requireIdempotencyKey(request, {});

          const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
          if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

          const planId = cleanText(params.id, 64);
          const itemId = cleanText(params.itemId, 64);
          if (!planId || !itemId) {
            throw new GuardError(400, 'INVALID_ID', 'Plan ID and item ID are required.');
          }

          const [plan, itemsRes] = await Promise.all([
            env.DB.prepare(
              'SELECT * FROM pf_project_plans WHERE id = ? AND household_id = ? LIMIT 1'
            )
              .bind(planId, ctx.household.id)
              .first<HouseholdProjectPlan>(),
            env.DB.prepare(
              `SELECT * FROM pf_project_plan_items
               WHERE plan_id = ? AND household_id = ?
               ORDER BY sort_order ASC, created_at ASC
               LIMIT 500`
            )
              .bind(planId, ctx.household.id)
              .all<HouseholdProjectPlanItem>(),
          ]);

          if (!plan) {
            throw new GuardError(404, 'PLAN_NOT_FOUND', 'Project plan not found in household.');
          }

          const existingItems = itemsRes.results || [];
          if (!existingItems.some((it) => it.id === itemId)) {
            throw new GuardError(404, 'ITEM_NOT_FOUND', 'Plan item not found.');
          }

          const remainingItems = existingItems.filter((it) => it.id !== itemId);
          const nowIso = new Date().toISOString();
          const { statement: planRollupStmt, updatedPlan } = buildUpdatePlanRollupStatement(
            env.DB,
            plan,
            remainingItems,
            nowIso
          );

          const resultPayload = {
            deleted_item_id: itemId,
            plan: updatedPlan,
            items: remainingItems,
          };
          await runBatches(env.DB, [
            env.DB.prepare(
              'DELETE FROM pf_project_plan_items WHERE id = ? AND plan_id = ? AND household_id = ?'
            ).bind(itemId, planId, ctx.household.id),
            planRollupStmt,
            buildIdempotencyStatement(
              env.DB,
              ctx.household.id,
              idemKey,
              'pf_project_plan_items',
              itemId,
              resultPayload,
              nowIso
            ),
          ]);

          return jsonResponse({ ok: true, ...resultPayload });
        } catch (err) {
          rethrowDomainError(err);
        }
      }
    );

    // 6. Record actual purchase(s) & transport spend -> reconcile automatically to Expense Ledger + GL + Shared Budget
    router.post('/api/v2/planner/plans/:id/record-purchase', async ({ request, env, params }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePlannerContext(request, env, body.household_id);
        assertRoleAtLeast(
          ctx,
          ['owner', 'admin', 'editor', 'contributor'],
          'record project plan purchases'
        );
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const planId = cleanText(params.id, 64);
        const walletId = cleanText(body.wallet_id, 64);
        if (!planId || !walletId) {
          throw new GuardError(400, 'MISSING_FIELDS', 'plan id and wallet_id are required.');
        }

        const txDate = cleanText(body.tx_date, 10) || todayIsoDate();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(txDate)) {
          throw new GuardError(400, 'INVALID_DATE', 'tx_date must be YYYY-MM-DD.');
        }

        const rawItems = Array.isArray(body.items) ? (body.items as unknown[]).slice(0, 50) : [];
        const hasTransportActual =
          body.transport_actual_minor !== undefined && body.transport_actual_minor !== null;
        const transportActualMinor = hasTransportActual
          ? parseMinor(body.transport_actual_minor, 'transport_actual_minor', { allowZero: true })
          : null;

        if (rawItems.length === 0 && transportActualMinor === null) {
          throw new GuardError(
            400,
            'MISSING_PURCHASE_LINES',
            'Select at least one item or transport spend to record.'
          );
        }

        const [plan, wallet, itemsRes, coa] = await Promise.all([
          env.DB.prepare(
            'SELECT * FROM pf_project_plans WHERE id = ? AND household_id = ? LIMIT 1'
          )
            .bind(planId, ctx.household.id)
            .first<HouseholdProjectPlan>(),
          env.DB.prepare(
            'SELECT * FROM pf_wallets WHERE id = ? AND household_id = ? AND active = 1 LIMIT 1'
          )
            .bind(walletId, ctx.household.id)
            .first<PersonalWallet>(),
          env.DB.prepare(
            `SELECT * FROM pf_project_plan_items
             WHERE plan_id = ? AND household_id = ?
             ORDER BY sort_order ASC, created_at ASC
             LIMIT 500`
          )
            .bind(planId, ctx.household.id)
            .all<HouseholdProjectPlanItem>(),
          ensurePersonalFinanceCoa(env.DB, ctx.household.coa_business_id),
        ]);

        if (!plan) {
          throw new GuardError(404, 'PLAN_NOT_FOUND', 'Project plan not found in household.');
        }
        if (!wallet) {
          throw new GuardError(404, 'WALLET_NOT_FOUND', 'Wallet not found in household.');
        }

        const itemsMap = new Map<string, HouseholdProjectPlanItem>(
          (itemsRes.results || []).map((it) => [it.id, it])
        );
        const merchantOverride = cleanText(body.merchant_override, 100);
        const batchNotes = cleanText(body.notes, 240);
        const nowIso = new Date().toISOString();
        const periodYm = periodYmFromDate(txDate);
        const journalId = nextId('j_pfp');

        const createdTxs: Array<
          PersonalTransaction & {
            project_plan_id?: string | null;
            project_plan_item_id?: string | null;
          }
        > = [];
        const journalDebitLines: Array<{
          account_code: string;
          debit_minor: number;
          credit_minor: number;
          line_memo: string;
          dimension_tag: string;
        }> = [];
        const extraStmts: D1Statement[] = [];
        let totalDebitMinor = 0;

        for (const rawEntry of rawItems) {
          if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) continue;
          const entry = rawEntry as Record<string, unknown>;
          const itemId = cleanText(entry.item_id, 64);
          if (!itemId) continue;
          const existingItem = itemsMap.get(itemId);
          if (!existingItem) {
            throw new GuardError(404, 'ITEM_NOT_FOUND', `Plan item '${itemId}' not found.`);
          }

          const qty = parsePositiveQty(entry.quantity, existingItem.quantity || 1);
          const actualUnitMinor = parseMinor(
            entry.actual_unit_price_minor ?? existingItem.est_unit_price_minor ?? 0,
            'actual_unit_price_minor',
            { allowZero: true }
          );
          const actualLineMinor = computeLineTotalMinor(qty, actualUnitMinor);
          const vendorName =
            cleanText(entry.preferred_vendor, 100) ||
            merchantOverride ||
            existingItem.preferred_vendor ||
            plan.title;
          const itemNotes =
            entry.notes !== undefined ? cleanText(entry.notes, 240) : existingItem.notes || null;
          const markStatus: PlanItemPurchaseStatus =
            entry.mark_status === 'ordered' ? 'ordered' : 'purchased';

          const alreadyLinked = Boolean(existingItem.linked_tx_id);
          let linkedTxId = existingItem.linked_tx_id || null;
          let linkedJournalId = existingItem.linked_journal_id || null;
          let linkedPurchaseId = existingItem.linked_purchase_id || null;

          if (actualLineMinor > 0 && !alreadyLinked) {
            const txId = nextId('pftx');
            const purchaseBridgeId = `pplan_${planId}_${itemId}`;
            linkedTxId = txId;
            linkedJournalId = journalId;
            linkedPurchaseId = purchaseBridgeId;

            const txRow: PersonalTransaction & {
              project_plan_id?: string | null;
              project_plan_item_id?: string | null;
            } = {
              id: txId,
              household_id: ctx.household.id,
              created_by_uid: ctx.user.uid,
              created_by_username: ctx.user.username,
              kind: 'expense',
              wallet_id: wallet.id,
              counterparty_wallet_id: null,
              amount_minor: actualLineMinor,
              tx_date: txDate,
              period_ym: periodYm,
              category: plan.budget_category,
              merchant_or_source: vendorName,
              item_name: existingItem.product_name,
              quantity: qty,
              unit_of_measure: existingItem.unit || 'unit(s)',
              unit_price_minor: actualUnitMinor > 0 ? actualUnitMinor : actualLineMinor,
              notes: itemNotes || batchNotes || `Project plan: ${plan.title}`.slice(0, 240),
              categorization_source: 'import',
              rule_id: null,
              journal_id: journalId,
              source_purchase_id: purchaseBridgeId,
              idempotency_key: `${idemKey}:${itemId}`,
              project_plan_id: plan.id,
              project_plan_item_id: existingItem.id,
              created_at: nowIso,
              updated_at: nowIso,
            };
            createdTxs.push(txRow);
            totalDebitMinor += actualLineMinor;

            journalDebitLines.push({
              account_code: PF_EXPENSE_ACCOUNT_CODE,
              debit_minor: actualLineMinor,
              credit_minor: 0,
              line_memo: `${plan.budget_category} · ${existingItem.product_name} (${vendorName})`.slice(
                0,
                160
              ),
              dimension_tag: `pf:plan:${plan.id}`.slice(0, 80),
            });

            extraStmts.push(
              env.DB.prepare(
                `INSERT INTO pf_transactions (
                  id, household_id, created_by_uid, created_by_username, kind,
                  wallet_id, counterparty_wallet_id, amount_minor, tx_date, period_ym,
                  category, merchant_or_source, item_name, quantity, unit_of_measure,
                  unit_price_minor, notes, categorization_source, rule_id, journal_id,
                  source_purchase_id, idempotency_key, project_plan_id, project_plan_item_id,
                  created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'expense', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', NULL, ?, ?, ?, ?, ?, ?, ?)`
              ).bind(
                txRow.id,
                txRow.household_id,
                txRow.created_by_uid,
                txRow.created_by_username || null,
                txRow.wallet_id,
                txRow.amount_minor,
                txRow.tx_date,
                txRow.period_ym,
                txRow.category,
                txRow.merchant_or_source,
                txRow.item_name || null,
                txRow.quantity,
                txRow.unit_of_measure || null,
                txRow.unit_price_minor ?? null,
                txRow.notes || null,
                txRow.journal_id || null,
                txRow.source_purchase_id || null,
                txRow.idempotency_key || null,
                plan.id,
                existingItem.id,
                nowIso,
                nowIso
              )
            );
          }

          const updatedItem: HouseholdProjectPlanItem = {
            ...existingItem,
            quantity: qty,
            actual_unit_price_minor: actualUnitMinor,
            actual_line_total_minor: actualLineMinor,
            preferred_vendor: cleanText(entry.preferred_vendor, 100) || existingItem.preferred_vendor || null,
            purchase_status: markStatus,
            purchased_date: markStatus === 'purchased' ? txDate : existingItem.purchased_date || null,
            linked_tx_id: linkedTxId,
            linked_journal_id: linkedJournalId,
            linked_purchase_id: linkedPurchaseId,
            notes: itemNotes,
            updated_at: nowIso,
          };
          itemsMap.set(itemId, updatedItem);

          extraStmts.push(
            env.DB.prepare(
              `UPDATE pf_project_plan_items
               SET quantity = ?,
                   actual_unit_price_minor = ?,
                   actual_line_total_minor = ?,
                   preferred_vendor = ?,
                   purchase_status = ?,
                   purchased_date = ?,
                   linked_tx_id = ?,
                   linked_journal_id = ?,
                   linked_purchase_id = ?,
                   notes = ?,
                   updated_at = ?
               WHERE id = ? AND plan_id = ? AND household_id = ?`
            ).bind(
              updatedItem.quantity,
              updatedItem.actual_unit_price_minor ?? null,
              updatedItem.actual_line_total_minor,
              updatedItem.preferred_vendor || null,
              updatedItem.purchase_status,
              updatedItem.purchased_date || null,
              updatedItem.linked_tx_id || null,
              updatedItem.linked_journal_id || null,
              updatedItem.linked_purchase_id || null,
              updatedItem.notes || null,
              nowIso,
              itemId,
              planId,
              ctx.household.id
            )
          );
        }

        // Handle transport actual spend delta if provided
        let nextTransportActual = Math.max(0, Math.trunc(plan.transport_actual_minor || 0));
        if (transportActualMinor !== null) {
          const transportDelta = transportActualMinor - nextTransportActual;
          nextTransportActual = transportActualMinor;
          if (transportDelta > 0) {
            const transportTxId = nextId('pftx');
            const transportBridge = `pplan_tr_${planId}_${transportTxId}`;
            const txRow: PersonalTransaction & {
              project_plan_id?: string | null;
              project_plan_item_id?: string | null;
            } = {
              id: transportTxId,
              household_id: ctx.household.id,
              created_by_uid: ctx.user.uid,
              created_by_username: ctx.user.username,
              kind: 'expense',
              wallet_id: wallet.id,
              counterparty_wallet_id: null,
              amount_minor: transportDelta,
              tx_date: txDate,
              period_ym: periodYm,
              category: plan.budget_category,
              merchant_or_source: merchantOverride || `${plan.title} Transport`,
              item_name: 'Project Transport & Delivery',
              quantity: 1,
              unit_of_measure: 'trip',
              unit_price_minor: transportDelta,
              notes: batchNotes || `Transport for ${plan.title}`.slice(0, 240),
              categorization_source: 'import',
              rule_id: null,
              journal_id: journalId,
              source_purchase_id: transportBridge,
              idempotency_key: `${idemKey}:transport`,
              project_plan_id: plan.id,
              project_plan_item_id: null,
              created_at: nowIso,
              updated_at: nowIso,
            };
            createdTxs.push(txRow);
            totalDebitMinor += transportDelta;

            journalDebitLines.push({
              account_code: PF_EXPENSE_ACCOUNT_CODE,
              debit_minor: transportDelta,
              credit_minor: 0,
              line_memo: `Transport · ${plan.title}`.slice(0, 160),
              dimension_tag: `pf:plan:${plan.id}:transport`.slice(0, 80),
            });

            extraStmts.push(
              env.DB.prepare(
                `INSERT INTO pf_transactions (
                  id, household_id, created_by_uid, created_by_username, kind,
                  wallet_id, counterparty_wallet_id, amount_minor, tx_date, period_ym,
                  category, merchant_or_source, item_name, quantity, unit_of_measure,
                  unit_price_minor, notes, categorization_source, rule_id, journal_id,
                  source_purchase_id, idempotency_key, project_plan_id, project_plan_item_id,
                  created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'expense', ?, NULL, ?, ?, ?, ?, ?, ?, 1, 'trip', ?, ?, 'import', NULL, ?, ?, ?, ?, NULL, ?, ?)`
              ).bind(
                txRow.id,
                txRow.household_id,
                txRow.created_by_uid,
                txRow.created_by_username || null,
                txRow.wallet_id,
                txRow.amount_minor,
                txRow.tx_date,
                txRow.period_ym,
                txRow.category,
                txRow.merchant_or_source,
                txRow.item_name || null,
                txRow.unit_price_minor ?? null,
                txRow.notes || null,
                txRow.journal_id || null,
                txRow.source_purchase_id || null,
                txRow.idempotency_key || null,
                plan.id,
                nowIso,
                nowIso
              )
            );
          }
        }

        const allItems = [...itemsMap.values()].sort((a, b) => a.sort_order - b.sort_order);
        const planWithTransport: HouseholdProjectPlan = {
          ...plan,
          transport_actual_minor: nextTransportActual,
        };
        const { updatedPlan } = buildUpdatePlanRollupStatement(
          env.DB,
          planWithTransport,
          allItems,
          nowIso
        );

        extraStmts.push(
          env.DB.prepare(
            `UPDATE pf_project_plans
             SET transport_actual_minor = ?,
                 status = ?,
                 estimated_items_minor = ?,
                 actual_items_minor = ?,
                 estimated_total_minor = ?,
                 actual_total_minor = ?,
                 item_count = ?,
                 purchased_count = ?,
                 completion_bps = ?,
                 completed_at = ?,
                 updated_at = ?
             WHERE id = ? AND household_id = ?`
          ).bind(
            updatedPlan.transport_actual_minor,
            updatedPlan.status,
            updatedPlan.estimated_items_minor,
            updatedPlan.actual_items_minor,
            updatedPlan.estimated_total_minor,
            updatedPlan.actual_total_minor,
            updatedPlan.item_count,
            updatedPlan.purchased_count,
            updatedPlan.completion_bps,
            updatedPlan.completed_at,
            nowIso,
            plan.id,
            ctx.household.id
          )
        );

        const nextWalletBalance = wallet.current_balance_minor - totalDebitMinor;
        if (totalDebitMinor > 0) {
          extraStmts.push(
            env.DB.prepare(
              `UPDATE pf_wallets
               SET current_balance_minor = current_balance_minor - ?, updated_at = ?
               WHERE id = ? AND household_id = ?`
            ).bind(totalDebitMinor, nowIso, wallet.id, ctx.household.id)
          );
        }

        let syncedBudget: SharedBudget | null = null;
        if (body.reconcile_shared_budget !== false && updatedPlan.auto_reconcile_budget) {
          const existingBudget = await env.DB.prepare(
            `SELECT * FROM pf_shared_budgets
             WHERE household_id = ? AND category = ? AND period_ym = ?
             LIMIT 1`
          )
            .bind(ctx.household.id, updatedPlan.budget_category, periodYm)
            .first<SharedBudget>();

          if (existingBudget) {
            syncedBudget = existingBudget;
          } else if (updatedPlan.budget_limit_minor > 0) {
            const budgetId = nextId('pfbud');
            extraStmts.push(
              env.DB.prepare(
                `INSERT OR IGNORE INTO pf_shared_budgets (
                  id, household_id, owner_uid, category, period_ym, limit_minor,
                  alert_threshold_bps, rollover_enabled, notes, created_by_uid, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 8000, 0, ?, ?, ?, ?)`
              ).bind(
                budgetId,
                ctx.household.id,
                ctx.user.uid,
                updatedPlan.budget_category,
                periodYm,
                updatedPlan.budget_limit_minor,
                `Auto-linked from household plan: ${updatedPlan.title}`.slice(0, 240),
                ctx.user.uid,
                nowIso,
                nowIso
              )
            );
            syncedBudget = {
              id: budgetId,
              household_id: ctx.household.id,
              owner_uid: ctx.user.uid,
              category: updatedPlan.budget_category,
              period_ym: periodYm,
              limit_minor: updatedPlan.budget_limit_minor,
              alert_threshold_bps: 8000,
              rollover_enabled: 0,
              notes: `Auto-linked from household plan: ${updatedPlan.title}`.slice(0, 240),
              created_by_uid: ctx.user.uid,
              created_at: nowIso,
              updated_at: nowIso,
            };
          }
        }

        const updatedWallet: PersonalWallet = {
          ...wallet,
          current_balance_minor: nextWalletBalance,
          updated_at: nowIso,
        };

        const resultPayload = {
          plan: updatedPlan,
          items: allItems,
          created_transactions: createdTxs,
          wallet: updatedWallet,
          shared_budget: syncedBudget,
        };

        extraStmts.push(
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_project_plans',
            plan.id,
            resultPayload,
            nowIso
          )
        );

        if (totalDebitMinor > 0) {
          const walletCode =
            wallet.coa_account_code || WALLET_COA_CODE_MAP[wallet.wallet_type] || '1010';
          await postJournal(
            env.DB,
            {
              id: journalId,
              business_id: ctx.household.coa_business_id,
              branch_id: 'main',
              entry_date: txDate,
              source_type: 'EXPENSE',
              source_id: plan.id,
              memo: `Plan Purchase · ${plan.title} (${createdTxs.length} line(s))`.slice(0, 200),
              currency: 'KES',
              fx_rate: 1,
              created_by: ctx.user.uid,
              created_at: nowIso,
              lines: [
                ...journalDebitLines,
                {
                  account_code: walletCode,
                  debit_minor: 0,
                  credit_minor: totalDebitMinor,
                  line_memo: `Paid from ${wallet.name}`,
                  dimension_tag: `pf:plan:${plan.id}`.slice(0, 80),
                },
              ],
            },
            idemKey,
            { coa, extraStatements: extraStmts }
          );
        } else {
          await runBatches(env.DB, extraStmts);
        }

        return jsonResponse({ ok: true, ...resultPayload }, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 7. Generate next recurring cycle for a recurring household plan
    router.post('/api/v2/planner/plans/:id/recurrence', async ({ request, env, params }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePlannerContext(request, env, body.household_id);
        assertRoleAtLeast(
          ctx,
          ['owner', 'admin', 'editor', 'contributor'],
          'generate recurring household plans'
        );
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const planId = cleanText(params.id, 64);
        if (!planId) {
          throw new GuardError(400, 'INVALID_ID', 'Plan ID is required.');
        }

        const [plan, itemsRes, rulesRes] = await Promise.all([
          env.DB.prepare(
            'SELECT * FROM pf_project_plans WHERE id = ? AND household_id = ? LIMIT 1'
          )
            .bind(planId, ctx.household.id)
            .first<HouseholdProjectPlan>(),
          env.DB.prepare(
            `SELECT * FROM pf_project_plan_items
             WHERE plan_id = ? AND household_id = ? AND purchase_status != 'skipped'
             ORDER BY sort_order ASC, created_at ASC
             LIMIT 500`
          )
            .bind(planId, ctx.household.id)
            .all<HouseholdProjectPlanItem>(),
          env.DB.prepare(
            `SELECT * FROM pf_project_plan_rules
             WHERE household_id IN (?, '__default__')
             LIMIT 60`
          )
            .bind(ctx.household.id)
            .all<ProjectPlanEffectiveRule>(),
        ]);

        if (!plan) {
          throw new GuardError(404, 'PLAN_NOT_FOUND', 'Project plan not found in household.');
        }
        if (plan.recurrence_cadence === 'NONE') {
          throw new GuardError(
            400,
            'NOT_RECURRING',
            'Set a recurring schedule on this plan before generating the next cycle.'
          );
        }

        const policy = resolveEffectivePlannerPolicy(rulesRes.results || []);
        const scheduledDate =
          cleanText(body.target_date, 10) ||
          plan.next_run_date ||
          computeNextScheduleDate(
            plan.target_date || todayIsoDate(),
            plan.recurrence_cadence,
            policy.term_recurrence_days,
            plan.recurrence_interval_days
          ) ||
          todayIsoDate();

        const followingRunDate = computeNextScheduleDate(
          scheduledDate,
          plan.recurrence_cadence,
          policy.term_recurrence_days,
          plan.recurrence_interval_days
        );

        const nowIso = new Date().toISOString();
        const nextPlanId = nextId('pplan');
        const sourceItems = itemsRes.results || [];
        const clonedItems: HouseholdProjectPlanItem[] = [];
        const stmts: D1Statement[] = [];

        let estItemsMinor = 0;
        for (let idx = 0; idx < sourceItems.length; idx += 1) {
          const src = sourceItems[idx];
          const estLine = computeLineTotalMinor(src.quantity, src.est_unit_price_minor);
          estItemsMinor += estLine;
          const cloned: HouseholdProjectPlanItem = {
            id: nextId('pitem'),
            household_id: ctx.household.id,
            plan_id: nextPlanId,
            product_name: src.product_name,
            brand: src.brand || null,
            category: src.category || null,
            quantity: src.quantity,
            unit: src.unit,
            est_unit_price_minor: src.est_unit_price_minor,
            actual_unit_price_minor: null,
            est_line_total_minor: estLine,
            actual_line_total_minor: 0,
            preferred_vendor: src.preferred_vendor || null,
            vendor_listing_id: src.vendor_listing_id || null,
            purchase_status: 'pending',
            purchased_date: null,
            linked_tx_id: null,
            linked_journal_id: null,
            linked_purchase_id: null,
            notes: src.notes || null,
            sort_order: src.sort_order ?? idx,
            created_at: nowIso,
            updated_at: nowIso,
          };
          clonedItems.push(cloned);
          stmts.push(
            env.DB.prepare(
              `INSERT INTO pf_project_plan_items (
                id, household_id, plan_id, product_name, brand, category, quantity, unit,
                est_unit_price_minor, actual_unit_price_minor, est_line_total_minor,
                actual_line_total_minor, preferred_vendor, vendor_listing_id, purchase_status,
                purchased_date, linked_tx_id, linked_journal_id, linked_purchase_id,
                notes, sort_order, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, ?, 'pending', NULL, NULL, NULL, NULL, ?, ?, ?, ?)`
            ).bind(
              cloned.id,
              cloned.household_id,
              cloned.plan_id,
              cloned.product_name,
              cloned.brand || null,
              cloned.category || null,
              cloned.quantity,
              cloned.unit,
              cloned.est_unit_price_minor,
              cloned.est_line_total_minor,
              cloned.preferred_vendor || null,
              cloned.vendor_listing_id || null,
              cloned.notes || null,
              cloned.sort_order,
              nowIso,
              nowIso
            )
          );
        }

        const nextPeriodYm = periodYmFromDate(scheduledDate);
        const estTotalMinor = estItemsMinor + Math.max(0, plan.transport_est_minor || 0);
        const newPlan: HouseholdProjectPlan = {
          ...plan,
          id: nextPlanId,
          owner_uid: ctx.user.uid,
          title: plan.title,
          status: 'ACTIVE',
          transport_actual_minor: 0,
          estimated_items_minor: estItemsMinor,
          actual_items_minor: 0,
          estimated_total_minor: estTotalMinor,
          actual_total_minor: 0,
          item_count: clonedItems.length,
          purchased_count: 0,
          completion_bps: 0,
          budget_period_ym: nextPeriodYm,
          target_date: scheduledDate,
          next_run_date: followingRunDate,
          last_generated_at: null,
          parent_plan_id: plan.id,
          completed_at: null,
          created_at: nowIso,
          updated_at: nowIso,
        };

        stmts.push(
          env.DB.prepare(
            `INSERT INTO pf_project_plans (
              id, household_id, owner_uid, title, plan_type, status,
              budget_limit_minor, transport_est_minor, transport_actual_minor,
              estimated_items_minor, actual_items_minor, estimated_total_minor, actual_total_minor,
              item_count, purchased_count, completion_bps,
              budget_category, budget_period_ym, auto_reconcile_budget,
              linked_wallet_id, target_date, recurrence_cadence, recurrence_interval_days,
              next_run_date, last_generated_at, parent_plan_id,
              origin_county, origin_town, destination_county, destination_town,
              transport_mode, round_trip, notes, completed_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, 0, ?, 0, ?, 0, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
          ).bind(
            newPlan.id,
            newPlan.household_id,
            newPlan.owner_uid,
            newPlan.title,
            newPlan.plan_type,
            newPlan.budget_limit_minor,
            newPlan.transport_est_minor,
            newPlan.estimated_items_minor,
            newPlan.estimated_total_minor,
            newPlan.item_count,
            newPlan.budget_category,
            newPlan.budget_period_ym,
            newPlan.auto_reconcile_budget ? 1 : 0,
            newPlan.linked_wallet_id || null,
            newPlan.target_date || null,
            newPlan.recurrence_cadence,
            newPlan.recurrence_interval_days || null,
            newPlan.next_run_date || null,
            newPlan.parent_plan_id || null,
            newPlan.origin_county || null,
            newPlan.origin_town || null,
            newPlan.destination_county || null,
            newPlan.destination_town || null,
            newPlan.transport_mode || 'matatu',
            newPlan.round_trip ? 1 : 0,
            newPlan.notes || null,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `UPDATE pf_project_plans
             SET next_run_date = ?, last_generated_at = ?, updated_at = ?
             WHERE id = ? AND household_id = ?`
          ).bind(followingRunDate, nowIso, nowIso, plan.id, ctx.household.id)
        );

        const updatedParent: HouseholdProjectPlan = {
          ...plan,
          next_run_date: followingRunDate,
          last_generated_at: nowIso,
          updated_at: nowIso,
        };

        const resultPayload = {
          plan: newPlan,
          items: clonedItems,
          parent_plan: updatedParent,
        };

        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_project_plans',
            nextPlanId,
            resultPayload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);

        return jsonResponse({ ok: true, ...resultPayload }, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 8. Configure effective-dated planner threshold rules (owner/admin)
    router.post('/api/v2/planner/effective-rules', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePlannerContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin'], 'configure household planner policy rules');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const ruleKey = cleanText(body.rule_key, 48) as PlannerEffectiveRuleKey | null;
        if (!ruleKey || !VALID_RULE_KEYS.has(ruleKey)) {
          throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported planner rule_key.');
        }

        const valueInt = Number(body.value_int);
        if (!Number.isFinite(valueInt) || !Number.isInteger(valueInt) || valueInt < 0) {
          throw new GuardError(400, 'INVALID_VALUE', 'value_int must be a non-negative integer.');
        }

        const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
          throw new GuardError(400, 'INVALID_DATE', 'effective_from must be YYYY-MM-DD.');
        }
        const effectiveTo = cleanText(body.effective_to, 10);
        const verificationStatus =
          cleanText(body.verification_status, 24) === 'VERIFIED'
            ? 'VERIFIED'
            : 'NEEDS_VERIFICATION';
        const unit =
          cleanText(body.unit, 16) ||
          (ruleKey === 'TERM_RECURRENCE_DAYS' ? 'days' : 'bps');
        const notes = cleanText(body.notes, 240);
        const nowIso = new Date().toISOString();
        const ruleId = nextId('pplan_rule');

        const rule: ProjectPlanEffectiveRule = {
          id: ruleId,
          household_id: ctx.household.id,
          rule_key: ruleKey,
          value_int: valueInt,
          unit,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verificationStatus,
          notes,
          updated_by: ctx.user.uid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const resultPayload = { rule };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO pf_project_plan_rules (
              id, household_id, rule_key, value_int, unit, effective_from, effective_to,
              verification_status, notes, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(household_id, rule_key, effective_from) DO UPDATE SET
              value_int = excluded.value_int,
              unit = excluded.unit,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`
          ).bind(
            rule.id,
            rule.household_id,
            rule.rule_key,
            rule.value_int,
            rule.unit,
            rule.effective_from,
            rule.effective_to || null,
            rule.verification_status,
            rule.notes || null,
            rule.updated_by || null,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_project_plan_rules',
            rule.id,
            resultPayload,
            nowIso
          ),
        ]);

        return jsonResponse({ ok: true, ...resultPayload });
      } catch (err) {
        rethrowDomainError(err);
      }
    });
  },
};
