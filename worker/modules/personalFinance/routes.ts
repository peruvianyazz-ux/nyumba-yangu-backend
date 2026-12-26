import { SESSION_IDLE_CLAUSE, touchSessionActivity } from '../_shared/sessionPolicy.ts';
import { firstWithSessionScope } from '../_shared/sessionScope.ts';
import {
  buildPersonalFinanceJournalInput,
  categoriseTransaction,
  computeNextBillDueDate,
  learnRuleFromMerchantCategory,
  PF_OPENING_EQUITY_CODE,
  seedPersonalFinanceCoa,
  WALLET_COA_CODE_MAP,
} from '../../../src/shared/personalFinance/engine.ts';
import type {
  BillCadence,
  CategoryRule,
  CategoryRuleMatchType,
  DebtAccount,
  DebtPayment,
  DebtType,
  EffectiveFinanceRule,
  GoalContribution,
  HouseholdRole,
  PersonalFinanceRuleKey,
  PersonalHousehold,
  PersonalHouseholdMember,
  PersonalTransaction,
  PersonalWallet,
  RecurringBill,
  SavingsGoal,
  SharedBudget,
  WalletType,
} from '../../../src/shared/personalFinance/types.ts';
import type { CoaAccountPostable } from '../../../src/shared/accounting/posting.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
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

const VALID_WALLET_TYPES = new Set<WalletType>(['cash', 'mpesa', 'bank', 'sacco']);
const VALID_ROLES = new Set<HouseholdRole>(['owner', 'admin', 'editor', 'contributor', 'viewer']);
const VALID_CADENCES = new Set<BillCadence>(['WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']);
const VALID_DEBT_TYPES = new Set<DebtType>([
  'loan',
  'sacco',
  'mobile_loan',
  'credit_card',
  'chama',
  'informal',
]);
const VALID_RULE_KEYS = new Set<PersonalFinanceRuleKey>([
  'ANOMALY_Z_THRESHOLD_BPS',
  'ANOMALY_MIN_HISTORY_COUNT',
  'RECURRING_AMOUNT_TOLERANCE_BPS',
  'FORECAST_LOOKBACK_DAYS',
  'BUDGET_ALERT_DEFAULT_BPS',
  'INFLATION_MIN_SPAN_DAYS',
]);

interface ConsumerSessionUser {
  uid: string;
  username: string;
  role: string;
  admin: number;
}

interface PersonalFinanceContext {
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

async function resolvePersonalFinanceContext(
  request: Request,
  env: Env,
  requestedHouseholdId?: unknown
): Promise<PersonalFinanceContext> {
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
      'Tenancy violation: you are not a member of this household budget.'
    );
  }

  return {
    user,
    household,
    memberRole: membership.role,
  };
}

function assertRoleAtLeast(
  ctx: PersonalFinanceContext,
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

export const personalFinanceModule: WorkerModule = {
  name: 'personal_finance',
  register(router) {
    // 1. Bounded workspace read (no heavy compute inside Cloudflare Worker)
    router.get('/api/v2/personal-finance/workspace', async ({ request, env }) => {
      try {
        const ctx = await resolvePersonalFinanceContext(request, env);
        const hhId = ctx.household.id;

        const [
          householdsRes,
          membersRes,
          walletsRes,
          txRes,
          rulesRes,
          billsRes,
          goalsRes,
          goalContribRes,
          debtsRes,
          debtPayRes,
          budgetsRes,
          effRulesRes,
        ] = await Promise.all([
          env.DB.prepare(
            `SELECT h.*, m.role AS my_role
             FROM pf_household_members m
             JOIN pf_households h ON h.id = m.household_id
             WHERE m.member_uid = ? AND m.active = 1
             ORDER BY h.created_at ASC
             LIMIT 20`
          )
            .bind(ctx.user.uid)
            .all<PersonalHousehold>(),
          env.DB.prepare(
            `SELECT * FROM pf_household_members
             WHERE household_id = ? AND active = 1
             ORDER BY created_at ASC
             LIMIT 50`
          )
            .bind(hhId)
            .all<PersonalHouseholdMember>(),
          env.DB.prepare(
            `SELECT * FROM pf_wallets
             WHERE household_id = ? AND active = 1
             ORDER BY created_at ASC
             LIMIT 50`
          )
            .bind(hhId)
            .all<PersonalWallet>(),
          env.DB.prepare(
            `SELECT * FROM pf_transactions
             WHERE household_id = ?
             ORDER BY tx_date DESC, created_at DESC
             LIMIT 250`
          )
            .bind(hhId)
            .all<PersonalTransaction>(),
          env.DB.prepare(
            `SELECT * FROM pf_category_rules
             WHERE household_id = ? AND active = 1
             ORDER BY priority DESC, confidence_hits DESC
             LIMIT 150`
          )
            .bind(hhId)
            .all<CategoryRule>(),
          env.DB.prepare(
            `SELECT * FROM pf_recurring_bills
             WHERE household_id = ? AND status != 'ARCHIVED'
             ORDER BY next_due_date ASC
             LIMIT 100`
          )
            .bind(hhId)
            .all<RecurringBill>(),
          env.DB.prepare(
            `SELECT * FROM pf_savings_goals
             WHERE household_id = ?
             ORDER BY updated_at DESC
             LIMIT 50`
          )
            .bind(hhId)
            .all<SavingsGoal>(),
          env.DB.prepare(
            `SELECT * FROM pf_goal_contributions
             WHERE household_id = ?
             ORDER BY tx_date DESC, created_at DESC
             LIMIT 100`
          )
            .bind(hhId)
            .all<GoalContribution>(),
          env.DB.prepare(
            `SELECT * FROM pf_debts
             WHERE household_id = ?
             ORDER BY balance_minor DESC, created_at DESC
             LIMIT 50`
          )
            .bind(hhId)
            .all<DebtAccount>(),
          env.DB.prepare(
            `SELECT * FROM pf_debt_payments
             WHERE household_id = ?
             ORDER BY tx_date DESC, created_at DESC
             LIMIT 100`
          )
            .bind(hhId)
            .all<DebtPayment>(),
          env.DB.prepare(
            `SELECT * FROM pf_shared_budgets
             WHERE household_id = ?
             ORDER BY period_ym DESC, category ASC
             LIMIT 100`
          )
            .bind(hhId)
            .all<SharedBudget>(),
          env.DB.prepare(
            `SELECT * FROM pf_effective_rules
             WHERE household_id IN (?, '__default__')
             ORDER BY effective_from DESC
             LIMIT 100`
          )
            .bind(hhId)
            .all<EffectiveFinanceRule>(),
        ]);

        return jsonResponse({
          ok: true,
          household: { ...ctx.household, my_role: ctx.memberRole },
          households: householdsRes.results || [{ ...ctx.household, my_role: ctx.memberRole }],
          members: membersRes.results || [],
          wallets: walletsRes.results || [],
          transactions: txRes.results || [],
          rules: rulesRes.results || [],
          bills: billsRes.results || [],
          goals: goalsRes.results || [],
          goal_contributions: goalContribRes.results || [],
          debts: debtsRes.results || [],
          debt_payments: debtPayRes.results || [],
          budgets: budgetsRes.results || [],
          effective_rules: effRulesRes.results || [],
        });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 2. Create additional shared household
    router.post('/api/v2/personal-finance/households', async ({ request, env }) => {
      try {
        const user = await requireConsumerSession(request, env);
        const body = await readJsonBody(request);
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, user.uid, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const name = cleanText(body.name, 80);
        if (!name) {
          throw new GuardError(400, 'INVALID_NAME', 'Household name is required.');
        }

        const countRow = await env.DB.prepare(
          'SELECT COUNT(*) AS cnt FROM pf_households WHERE owner_uid = ?'
        )
          .bind(user.uid)
          .first<{ cnt: number }>();
        if (Number(countRow?.cnt || 0) >= 10) {
          throw new GuardError(400, 'LIMIT_REACHED', 'Maximum of 10 owned households allowed.');
        }

        const nowIso = new Date().toISOString();
        const householdId = nextId('hh');
        const coaBusinessId = `pf_${householdId}`;
        const resultPayload = {
          household: {
            id: householdId,
            name,
            owner_uid: user.uid,
            currency: 'KES',
            coa_business_id: coaBusinessId,
            my_role: 'owner' as HouseholdRole,
            created_at: nowIso,
            updated_at: nowIso,
          },
        };

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO pf_households (id, name, owner_uid, currency, coa_business_id, created_at, updated_at)
             VALUES (?, ?, ?, 'KES', ?, ?, ?)`
          ).bind(householdId, name, user.uid, coaBusinessId, nowIso, nowIso),
          env.DB.prepare(
            `INSERT INTO pf_household_members (household_id, member_uid, username, role, invited_by, active, created_at, updated_at)
             VALUES (?, ?, ?, 'owner', ?, 1, ?, ?)`
          ).bind(householdId, user.uid, user.username, user.uid, nowIso, nowIso),
          env.DB.prepare(
            `INSERT INTO pf_wallets (
              id, household_id, owner_uid, name, wallet_type, provider_name, account_ref,
              currency, coa_account_code, opening_balance_minor, current_balance_minor,
              active, created_at, updated_at
            ) VALUES (?, ?, ?, 'Household Cash', 'cash', 'Cash', NULL, 'KES', '1010', 0, 0, 1, ?, ?)`
          ).bind(nextId('w'), householdId, user.uid, nowIso, nowIso),
          buildIdempotencyStatement(
            env.DB,
            user.uid,
            idemKey,
            'pf_households',
            householdId,
            resultPayload,
            nowIso
          ),
        ]);
        await ensurePersonalFinanceCoa(env.DB, coaBusinessId);

        return jsonResponse({ ok: true, ...resultPayload }, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 3. Manage shared household members & roles (owner/admin only)
    router.post('/api/v2/personal-finance/households/members', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin'], 'manage household members');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const targetUsername = cleanText(body.username, 64);
        const targetUidInput = cleanText(body.member_uid, 96);
        const roleRaw = cleanText(body.role, 24) as HouseholdRole | null;
        const active = body.active === false || body.active === 0 ? 0 : 1;

        if (!roleRaw || !VALID_ROLES.has(roleRaw)) {
          throw new GuardError(400, 'INVALID_ROLE', 'Invalid household member role.');
        }
        if (!targetUsername && !targetUidInput) {
          throw new GuardError(400, 'MISSING_USER', 'username or member_uid is required.');
        }

        const userRow = targetUidInput
          ? await env.DB.prepare('SELECT uid, username FROM users WHERE uid = ? LIMIT 1')
              .bind(targetUidInput)
              .first<{ uid: string; username: string }>()
          : await env.DB.prepare('SELECT uid, username FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1')
              .bind(targetUsername!)
              .first<{ uid: string; username: string }>();

        if (!userRow) {
          throw new GuardError(404, 'USER_NOT_FOUND', 'User account not found.');
        }
        if (userRow.uid === ctx.household.owner_uid && (roleRaw !== 'owner' || active === 0)) {
          throw new GuardError(409, 'CANNOT_REMOVE_OWNER', 'Household owner cannot be demoted or removed.');
        }

        const nowIso = new Date().toISOString();
        const member: PersonalHouseholdMember = {
          household_id: ctx.household.id,
          member_uid: userRow.uid,
          username: userRow.username,
          role: roleRaw,
          invited_by: ctx.user.uid,
          active,
          created_at: nowIso,
          updated_at: nowIso,
        };

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO pf_household_members (
              household_id, member_uid, username, role, invited_by, active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(household_id, member_uid) DO UPDATE SET
              username = excluded.username,
              role = excluded.role,
              active = excluded.active,
              updated_at = excluded.updated_at`
          ).bind(
            ctx.household.id,
            userRow.uid,
            userRow.username,
            roleRaw,
            ctx.user.uid,
            active,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_household_members',
            `${ctx.household.id}:${userRow.uid}`,
            { member },
            nowIso
          ),
        ]);

        return jsonResponse({ ok: true, member });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 4. Create / update wallet (cash, mpesa, bank, sacco)
    router.post('/api/v2/personal-finance/wallets', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor'], 'manage wallets');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const walletType = cleanText(body.wallet_type, 16) as WalletType | null;
        const name = cleanText(body.name, 80);
        if (!walletType || !VALID_WALLET_TYPES.has(walletType)) {
          throw new GuardError(400, 'INVALID_WALLET_TYPE', 'wallet_type must be cash, mpesa, bank, or sacco.');
        }
        if (!name) {
          throw new GuardError(400, 'INVALID_NAME', 'Wallet name is required.');
        }

        const openingMinor = parseMinor(body.opening_balance_minor ?? 0, 'opening_balance_minor', {
          allowZero: true,
        });
        const providerName = cleanText(body.provider_name, 80);
        const accountRef = cleanText(body.account_ref, 64);
        const requestedId = cleanText(body.id, 64);
        const nowIso = new Date().toISOString();
        const coaCode = WALLET_COA_CODE_MAP[walletType];

        if (requestedId) {
          const existing = await env.DB.prepare(
            'SELECT * FROM pf_wallets WHERE id = ? AND household_id = ? LIMIT 1'
          )
            .bind(requestedId, ctx.household.id)
            .first<PersonalWallet>();
          if (!existing) {
            throw new GuardError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
          }
          const active = body.active === false || body.active === 0 ? 0 : 1;
          await runBatches(env.DB, [
            env.DB.prepare(
              `UPDATE pf_wallets
               SET name = ?, wallet_type = ?, provider_name = ?, account_ref = ?,
                   coa_account_code = ?, active = ?, updated_at = ?
               WHERE id = ? AND household_id = ?`
            ).bind(name, walletType, providerName, accountRef, coaCode, active, nowIso, requestedId, ctx.household.id),
            buildIdempotencyStatement(
              env.DB,
              ctx.household.id,
              idemKey,
              'pf_wallets',
              requestedId,
              { wallet_id: requestedId },
              nowIso
            ),
          ]);
          const updated = await env.DB.prepare('SELECT * FROM pf_wallets WHERE id = ? LIMIT 1')
            .bind(requestedId)
            .first<PersonalWallet>();
          return jsonResponse({ ok: true, wallet: updated });
        }

        const walletId = nextId('w');
        const wallet: PersonalWallet = {
          id: walletId,
          household_id: ctx.household.id,
          owner_uid: ctx.user.uid,
          name,
          wallet_type: walletType,
          provider_name: providerName,
          account_ref: accountRef,
          currency: ctx.household.currency || 'KES',
          coa_account_code: coaCode,
          opening_balance_minor: openingMinor,
          current_balance_minor: openingMinor,
          active: 1,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const extraStmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO pf_wallets (
              id, household_id, owner_uid, name, wallet_type, provider_name, account_ref,
              currency, coa_account_code, opening_balance_minor, current_balance_minor,
              active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
          ).bind(
            walletId,
            ctx.household.id,
            ctx.user.uid,
            name,
            walletType,
            providerName,
            accountRef,
            wallet.currency,
            coaCode,
            openingMinor,
            openingMinor,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_wallets',
            walletId,
            { wallet },
            nowIso
          ),
        ];

        if (openingMinor > 0) {
          const coa = await ensurePersonalFinanceCoa(env.DB, ctx.household.coa_business_id);
          await postJournal(
            env.DB,
            {
              id: nextId('j_pf'),
              business_id: ctx.household.coa_business_id,
              branch_id: 'main',
              entry_date: todayIsoDate(),
              source_type: 'EQUITY',
              source_id: walletId,
              memo: `Opening balance · ${name}`,
              currency: 'KES',
              fx_rate: 1,
              created_by: ctx.user.uid,
              created_at: nowIso,
              lines: [
                {
                  account_code: coaCode,
                  debit_minor: openingMinor,
                  credit_minor: 0,
                  line_memo: `Opening balance (${name})`,
                  dimension_tag: `pf:wallet:${walletId}`.slice(0, 80),
                },
                {
                  account_code: PF_OPENING_EQUITY_CODE,
                  debit_minor: 0,
                  credit_minor: openingMinor,
                  line_memo: 'Household opening net worth',
                  dimension_tag: `pf:wallet:${walletId}`.slice(0, 80),
                },
              ],
            },
            `${idemKey}:open`,
            { coa, extraStatements: extraStmts }
          );
        } else {
          await runBatches(env.DB, extraStmts);
        }

        return jsonResponse({ ok: true, wallet }, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 5. Record income / expense / transfer with auto-categorisation, learned rule, and balanced GL journal
    router.post('/api/v2/personal-finance/transactions', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor', 'contributor'], 'record transactions');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const kind = cleanText(body.kind, 24) as PersonalTransaction['kind'] | null;
        if (!kind || (kind !== 'income' && kind !== 'expense' && kind !== 'transfer')) {
          throw new GuardError(400, 'INVALID_KIND', 'kind must be income, expense, or transfer.');
        }

        const walletId = cleanText(body.wallet_id, 64);
        const counterpartyWalletId = cleanText(body.counterparty_wallet_id, 64);
        if (!walletId) {
          throw new GuardError(400, 'MISSING_WALLET', 'wallet_id is required.');
        }
        if (kind === 'transfer' && (!counterpartyWalletId || counterpartyWalletId === walletId)) {
          throw new GuardError(
            400,
            'INVALID_TRANSFER',
            'Transfer requires a distinct counterparty_wallet_id.'
          );
        }

        const amountMinor = parseMinor(body.amount_minor, 'amount_minor');
        const txDate = cleanText(body.tx_date, 10) || todayIsoDate();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(txDate)) {
          throw new GuardError(400, 'INVALID_DATE', 'tx_date must be YYYY-MM-DD.');
        }

        const merchantOrSource =
          cleanText(body.merchant_or_source, 100) ||
          (kind === 'transfer' ? 'Wallet Transfer' : kind === 'income' ? 'Income' : 'Expense');
        const itemName = cleanText(body.item_name, 100);
        const quantity = Number.isFinite(Number(body.quantity)) && Number(body.quantity) > 0 ? Number(body.quantity) : 1;
        const unitOfMeasure = cleanText(body.unit_of_measure, 24);
        const unitPriceMinor =
          body.unit_price_minor !== undefined && body.unit_price_minor !== null && Number(body.unit_price_minor) > 0
            ? parseMinor(body.unit_price_minor, 'unit_price_minor')
            : itemName
              ? Math.max(1, Math.round(amountMinor / quantity))
              : null;
        const notes = cleanText(body.notes, 240);
        const sourcePurchaseId = cleanText(body.source_purchase_id, 96);

        const [wallet, destWallet, rulesRes, coa] = await Promise.all([
          env.DB.prepare(
            'SELECT * FROM pf_wallets WHERE id = ? AND household_id = ? AND active = 1 LIMIT 1'
          )
            .bind(walletId, ctx.household.id)
            .first<PersonalWallet>(),
          counterpartyWalletId
            ? env.DB.prepare(
                'SELECT * FROM pf_wallets WHERE id = ? AND household_id = ? AND active = 1 LIMIT 1'
              )
                .bind(counterpartyWalletId, ctx.household.id)
                .first<PersonalWallet>()
            : Promise.resolve(null),
          env.DB.prepare(
            'SELECT * FROM pf_category_rules WHERE household_id = ? AND active = 1 LIMIT 150'
          )
            .bind(ctx.household.id)
            .all<CategoryRule>(),
          ensurePersonalFinanceCoa(env.DB, ctx.household.coa_business_id),
        ]);

        if (!wallet) {
          throw new GuardError(404, 'WALLET_NOT_FOUND', 'Source wallet not found in household.');
        }
        if (kind === 'transfer' && !destWallet) {
          throw new GuardError(404, 'WALLET_NOT_FOUND', 'Destination wallet not found in household.');
        }

        const rules = rulesRes.results || [];
        const explicitCategory = cleanText(body.category, 64);
        let resolvedCategory = 'Wallet Transfer';
        let catSource: PersonalTransaction['categorization_source'] = 'manual';
        let matchedRuleId: string | null = null;

        if (kind !== 'transfer') {
          const autoGuess = categoriseTransaction({
            merchant_or_source: merchantOrSource,
            item_name: itemName,
            notes,
            kind,
            rules,
            explicit_category: null,
          });
          if (explicitCategory && explicitCategory !== 'Auto') {
            resolvedCategory = explicitCategory;
            catSource = sourcePurchaseId ? 'import' : 'manual';
          } else {
            resolvedCategory = autoGuess.category;
            catSource = autoGuess.source;
            matchedRuleId = autoGuess.rule_id;
          }
        }

        const nowIso = new Date().toISOString();
        const txId = nextId('pftx');
        const journalId = nextId('j_pf');
        const periodYm = periodYmFromDate(txDate);

        const journalInput = buildPersonalFinanceJournalInput({
          journalId,
          coaBusinessId: ctx.household.coa_business_id,
          txId,
          txDate,
          kind,
          amountMinor,
          wallet,
          counterpartyWallet: destWallet,
          category: resolvedCategory,
          merchantOrSource,
          actorUid: ctx.user.uid,
          createdAt: nowIso,
        });

        const txRecord: PersonalTransaction = {
          id: txId,
          household_id: ctx.household.id,
          created_by_uid: ctx.user.uid,
          created_by_username: ctx.user.username,
          kind,
          wallet_id: walletId,
          counterparty_wallet_id: counterpartyWalletId,
          amount_minor: amountMinor,
          tx_date: txDate,
          period_ym: periodYm,
          category: resolvedCategory,
          merchant_or_source: merchantOrSource,
          item_name: itemName,
          quantity,
          unit_of_measure: unitOfMeasure,
          unit_price_minor: unitPriceMinor,
          notes,
          categorization_source: catSource,
          rule_id: matchedRuleId,
          journal_id: journalId,
          source_purchase_id: sourcePurchaseId,
          idempotency_key: idemKey,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const stmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO pf_transactions (
              id, household_id, created_by_uid, created_by_username, kind, wallet_id,
              counterparty_wallet_id, amount_minor, tx_date, period_ym, category,
              merchant_or_source, item_name, quantity, unit_of_measure, unit_price_minor,
              notes, categorization_source, rule_id, journal_id, source_purchase_id,
              idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            txRecord.id,
            txRecord.household_id,
            txRecord.created_by_uid,
            txRecord.created_by_username || null,
            txRecord.kind,
            txRecord.wallet_id,
            txRecord.counterparty_wallet_id || null,
            txRecord.amount_minor,
            txRecord.tx_date,
            txRecord.period_ym,
            txRecord.category,
            txRecord.merchant_or_source,
            txRecord.item_name || null,
            txRecord.quantity,
            txRecord.unit_of_measure || null,
            txRecord.unit_price_minor ?? null,
            txRecord.notes || null,
            txRecord.categorization_source,
            txRecord.rule_id || null,
            txRecord.journal_id || null,
            txRecord.source_purchase_id || null,
            idemKey,
            nowIso,
            nowIso
          ),
        ];

        // Update wallet balance(s)
        if (kind === 'income') {
          stmts.push(
            env.DB.prepare(
              'UPDATE pf_wallets SET current_balance_minor = current_balance_minor + ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(amountMinor, nowIso, walletId, ctx.household.id)
          );
        } else if (kind === 'expense') {
          stmts.push(
            env.DB.prepare(
              'UPDATE pf_wallets SET current_balance_minor = current_balance_minor - ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(amountMinor, nowIso, walletId, ctx.household.id)
          );
        } else if (kind === 'transfer' && destWallet) {
          stmts.push(
            env.DB.prepare(
              'UPDATE pf_wallets SET current_balance_minor = current_balance_minor - ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(amountMinor, nowIso, walletId, ctx.household.id),
            env.DB.prepare(
              'UPDATE pf_wallets SET current_balance_minor = current_balance_minor + ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(amountMinor, nowIso, destWallet.id, ctx.household.id)
          );
        }

        // Learn or reinforce categorization rule
        if (kind !== 'transfer' && body.learn_rule !== false && explicitCategory && explicitCategory !== 'Auto') {
          const autoGuess = categoriseTransaction({
            merchant_or_source: merchantOrSource,
            item_name: itemName,
            notes,
            kind,
            rules,
          });
          const rulePatch = learnRuleFromMerchantCategory({
            existingRules: rules,
            merchant_or_source: merchantOrSource,
            tx_kind: kind,
            chosen_category: resolvedCategory,
            was_override: autoGuess.category !== resolvedCategory,
          });
          if (rulePatch) {
            if (rulePatch.matchedRuleId) {
              stmts.push(
                env.DB.prepare(
                  `UPDATE pf_category_rules
                   SET category = ?, priority = ?, confidence_hits = ?, learned_from_corrections = ?,
                       last_used_at = ?, updated_at = ?
                   WHERE id = ? AND household_id = ?`
                ).bind(
                  rulePatch.category,
                  rulePatch.priority,
                  rulePatch.confidence_hits,
                  rulePatch.learned_from_corrections,
                  nowIso,
                  nowIso,
                  rulePatch.matchedRuleId,
                  ctx.household.id
                )
              );
            } else {
              stmts.push(
                env.DB.prepare(
                  `INSERT INTO pf_category_rules (
                    id, household_id, owner_uid, pattern, match_type, tx_kind, category,
                    priority, confidence_hits, learned_from_corrections, active, last_used_at,
                    created_at, updated_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
                ).bind(
                  nextId('pfrule'),
                  ctx.household.id,
                  ctx.user.uid,
                  rulePatch.pattern,
                  rulePatch.match_type,
                  rulePatch.tx_kind,
                  rulePatch.category,
                  rulePatch.priority,
                  rulePatch.confidence_hits,
                  rulePatch.learned_from_corrections,
                  nowIso,
                  nowIso,
                  nowIso
                )
              );
            }
          }
        } else if (matchedRuleId) {
          stmts.push(
            env.DB.prepare(
              'UPDATE pf_category_rules SET confidence_hits = confidence_hits + 1, last_used_at = ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(nowIso, nowIso, matchedRuleId, ctx.household.id)
          );
        }

        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_transactions',
            txRecord.id,
            { transaction: txRecord },
            nowIso
          )
        );

        await postJournal(env.DB, journalInput, `${idemKey}:j`, {
          coa,
          extraStatements: stmts,
        });

        return jsonResponse({ ok: true, transaction: txRecord }, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 6. Create/update/toggle categorization rule
    router.post('/api/v2/personal-finance/rules', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor'], 'manage categorization rules');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const pattern = cleanText(body.pattern, 80);
        const category = cleanText(body.category, 64);
        const matchType = (cleanText(body.match_type, 20) || 'contains') as CategoryRuleMatchType;
        const txKind = (cleanText(body.tx_kind, 16) || 'expense') as CategoryRule['tx_kind'];
        const active = body.active === false || body.active === 0 ? 0 : 1;
        const priority = Number.isInteger(Number(body.priority)) ? Number(body.priority) : 120;
        const id = cleanText(body.id, 64) || nextId('pfrule');

        if (!pattern || !category) {
          throw new GuardError(400, 'INVALID_RULE', 'pattern and category are required.');
        }
        const existingRule = await env.DB.prepare(
          'SELECT household_id FROM pf_category_rules WHERE id = ? LIMIT 1'
        )
          .bind(id)
          .first<{ household_id: string }>();
        if (existingRule && existingRule.household_id !== ctx.household.id) {
          throw new GuardError(404, 'RULE_NOT_FOUND', 'Categorization rule not found for this household.');
        }

        const nowIso = new Date().toISOString();
        const rule: CategoryRule = {
          id,
          household_id: ctx.household.id,
          owner_uid: ctx.user.uid,
          pattern,
          match_type:
            matchType === 'exact' || matchType === 'starts_with' ? matchType : 'contains',
          tx_kind: txKind === 'income' || txKind === 'any' ? txKind : 'expense',
          category,
          priority,
          confidence_hits: 1,
          learned_from_corrections: 0,
          active,
          last_used_at: nowIso,
          created_at: nowIso,
          updated_at: nowIso,
        };

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO pf_category_rules (
              id, household_id, owner_uid, pattern, match_type, tx_kind, category,
              priority, confidence_hits, learned_from_corrections, active, last_used_at,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              pattern = excluded.pattern,
              match_type = excluded.match_type,
              tx_kind = excluded.tx_kind,
              category = excluded.category,
              priority = excluded.priority,
              active = excluded.active,
              updated_at = excluded.updated_at
            WHERE pf_category_rules.household_id = excluded.household_id`
          ).bind(
            rule.id,
            rule.household_id,
            rule.owner_uid,
            rule.pattern,
            rule.match_type,
            rule.tx_kind,
            rule.category,
            rule.priority,
            active,
            nowIso,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_category_rules',
            rule.id,
            { rule },
            nowIso
          ),
        ]);

        return jsonResponse({ ok: true, rule });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 7. Create/update recurring bill + pay bill
    router.post('/api/v2/personal-finance/bills', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor'], 'manage recurring bills');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const title = cleanText(body.title, 90);
        const category = cleanText(body.category, 64) || 'Utilities & Airtime';
        const merchant = cleanText(body.merchant_or_source, 90) || title;
        const amountMinor = parseMinor(body.amount_minor, 'amount_minor');
        const cadence = (cleanText(body.cadence, 16) || 'MONTHLY').toUpperCase() as BillCadence;
        const nextDueDate = cleanText(body.next_due_date, 10) || todayIsoDate();
        const kind = (cleanText(body.kind, 16) || 'bill') as RecurringBill['kind'];
        const reminderDays = Math.max(1, Math.min(30, Number(body.reminder_days_before || 3)));
        const walletId = cleanText(body.wallet_id, 64);
        const detected = body.detected_from_history ? 1 : 0;
        const status = (cleanText(body.status, 16) || 'ACTIVE') as RecurringBill['status'];

        if (!title || !merchant || !VALID_CADENCES.has(cadence)) {
          throw new GuardError(400, 'INVALID_BILL', 'Valid title and cadence are required.');
        }

        const nowIso = new Date().toISOString();
        const billId = cleanText(body.id, 64) || nextId('pfbill');
        if (walletId) {
          const wallet = await env.DB.prepare(
            'SELECT id FROM pf_wallets WHERE household_id = ? AND id = ? LIMIT 1'
          )
            .bind(ctx.household.id, walletId)
            .first<{ id: string }>();
          if (!wallet) throw new GuardError(404, 'WALLET_NOT_FOUND', 'Bill wallet does not belong to this household.');
        }
        const existingBill = await env.DB.prepare(
          'SELECT household_id FROM pf_recurring_bills WHERE id = ? LIMIT 1'
        )
          .bind(billId)
          .first<{ household_id: string }>();
        if (existingBill && existingBill.household_id !== ctx.household.id) {
          throw new GuardError(404, 'BILL_NOT_FOUND', 'Recurring bill not found for this household.');
        }
        const bill: RecurringBill = {
          id: billId,
          household_id: ctx.household.id,
          owner_uid: ctx.user.uid,
          title,
          kind: kind === 'subscription' || kind === 'income' ? kind : 'bill',
          category,
          merchant_or_source: merchant,
          amount_minor: amountMinor,
          cadence,
          next_due_date: nextDueDate,
          reminder_days_before: reminderDays,
          wallet_id: walletId,
          last_paid_date: null,
          detected_from_history: detected,
          status: status === 'PAUSED' || status === 'ARCHIVED' ? status : 'ACTIVE',
          created_at: nowIso,
          updated_at: nowIso,
        };

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO pf_recurring_bills (
              id, household_id, owner_uid, title, kind, category, merchant_or_source,
              amount_minor, cadence, next_due_date, reminder_days_before, wallet_id,
              last_paid_date, detected_from_history, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title,
              category = excluded.category,
              merchant_or_source = excluded.merchant_or_source,
              amount_minor = excluded.amount_minor,
              cadence = excluded.cadence,
              next_due_date = excluded.next_due_date,
              reminder_days_before = excluded.reminder_days_before,
              wallet_id = excluded.wallet_id,
              status = excluded.status,
              updated_at = excluded.updated_at
            WHERE pf_recurring_bills.household_id = excluded.household_id`
          ).bind(
            bill.id,
            bill.household_id,
            bill.owner_uid,
            bill.title,
            bill.kind,
            bill.category,
            bill.merchant_or_source,
            bill.amount_minor,
            bill.cadence,
            bill.next_due_date,
            bill.reminder_days_before,
            bill.wallet_id || null,
            detected,
            bill.status,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_recurring_bills',
            bill.id,
            { bill },
            nowIso
          ),
        ]);

        return jsonResponse({ ok: true, bill }, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    router.post('/api/v2/personal-finance/bills/:id/pay', async ({ request, env, params }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor', 'contributor'], 'pay recurring bills');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const bill = await env.DB.prepare(
          'SELECT * FROM pf_recurring_bills WHERE id = ? AND household_id = ? LIMIT 1'
        )
          .bind(params.id, ctx.household.id)
          .first<RecurringBill>();
        if (!bill) {
          throw new GuardError(404, 'BILL_NOT_FOUND', 'Recurring bill not found.');
        }

        const walletId = cleanText(body.wallet_id, 64) || bill.wallet_id;
        if (!walletId) {
          throw new GuardError(400, 'MISSING_WALLET', 'wallet_id is required to pay bill.');
        }

        const wallet = await env.DB.prepare(
          'SELECT * FROM pf_wallets WHERE id = ? AND household_id = ? AND active = 1 LIMIT 1'
        )
          .bind(walletId, ctx.household.id)
          .first<PersonalWallet>();
        if (!wallet) {
          throw new GuardError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
        }

        const amountMinor =
          body.amount_minor !== undefined ? parseMinor(body.amount_minor, 'amount_minor') : bill.amount_minor;
        const paidDate = cleanText(body.tx_date, 10) || todayIsoDate();
        const nextDue = computeNextBillDueDate(bill.next_due_date || paidDate, bill.cadence);
        const nowIso = new Date().toISOString();
        const txId = nextId('pftx');
        const journalId = nextId('j_pf');
        const txKind = bill.kind === 'income' ? 'income' : 'bill_payment';

        const coa = await ensurePersonalFinanceCoa(env.DB, ctx.household.coa_business_id);
        const journalInput = buildPersonalFinanceJournalInput({
          journalId,
          coaBusinessId: ctx.household.coa_business_id,
          txId,
          txDate: paidDate,
          kind: txKind,
          amountMinor,
          wallet,
          category: bill.category,
          merchantOrSource: bill.merchant_or_source || bill.title,
          actorUid: ctx.user.uid,
          createdAt: nowIso,
        });

        const balanceDelta = txKind === 'income' ? amountMinor : -amountMinor;
        const txRecord: PersonalTransaction = {
          id: txId,
          household_id: ctx.household.id,
          created_by_uid: ctx.user.uid,
          created_by_username: ctx.user.username,
          kind: txKind,
          wallet_id: wallet.id,
          counterparty_wallet_id: null,
          amount_minor: amountMinor,
          tx_date: paidDate,
          period_ym: periodYmFromDate(paidDate),
          category: bill.category,
          merchant_or_source: bill.merchant_or_source || bill.title,
          item_name: bill.title,
          quantity: 1,
          unit_of_measure: 'cycle',
          unit_price_minor: amountMinor,
          notes: `Recurring bill payment (${bill.cadence})`,
          categorization_source: 'manual',
          rule_id: null,
          journal_id: journalId,
          source_purchase_id: null,
          idempotency_key: idemKey,
          created_at: nowIso,
          updated_at: nowIso,
        };

        await postJournal(env.DB, journalInput, `${idemKey}:j`, {
          coa,
          extraStatements: [
            env.DB.prepare(
              `INSERT INTO pf_transactions (
                id, household_id, created_by_uid, created_by_username, kind, wallet_id,
                counterparty_wallet_id, amount_minor, tx_date, period_ym, category,
                merchant_or_source, item_name, quantity, unit_of_measure, unit_price_minor,
                notes, categorization_source, rule_id, journal_id, source_purchase_id,
                idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 1, 'cycle', ?, ?, 'manual', NULL, ?, NULL, ?, ?, ?)`
            ).bind(
              txRecord.id,
              txRecord.household_id,
              txRecord.created_by_uid,
              txRecord.created_by_username || null,
              txRecord.kind,
              txRecord.wallet_id,
              txRecord.amount_minor,
              txRecord.tx_date,
              txRecord.period_ym,
              txRecord.category,
              txRecord.merchant_or_source,
              txRecord.item_name,
              txRecord.unit_price_minor,
              txRecord.notes,
              journalId,
              idemKey,
              nowIso,
              nowIso
            ),
            env.DB.prepare(
              'UPDATE pf_wallets SET current_balance_minor = current_balance_minor + ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(balanceDelta, nowIso, wallet.id, ctx.household.id),
            env.DB.prepare(
              'UPDATE pf_recurring_bills SET last_paid_date = ?, next_due_date = ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(paidDate, nextDue, nowIso, bill.id, ctx.household.id),
            buildIdempotencyStatement(
              env.DB,
              ctx.household.id,
              idemKey,
              'pf_recurring_bills',
              bill.id,
              { bill_id: bill.id, next_due_date: nextDue, transaction: txRecord },
              nowIso
            ),
          ],
        });

        return jsonResponse({
          ok: true,
          bill: { ...bill, last_paid_date: paidDate, next_due_date: nextDue, updated_at: nowIso },
          transaction: txRecord,
        });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 8. Savings goals & contributions
    router.post('/api/v2/personal-finance/goals', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor'], 'manage savings goals');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const title = cleanText(body.title, 90);
        if (!title) throw new GuardError(400, 'INVALID_TITLE', 'Goal title is required.');
        const targetMinor = parseMinor(body.target_minor, 'target_minor');
        const currentMinor = parseMinor(body.current_minor ?? 0, 'current_minor', { allowZero: true });
        const monthlyTargetMinor = parseMinor(
          body.monthly_target_minor ?? 0,
          'monthly_target_minor',
          { allowZero: true }
        );
        const targetDate = cleanText(body.target_date, 10);
        const linkedWalletId = cleanText(body.linked_wallet_id, 64);
        const goalId = cleanText(body.id, 64) || nextId('pfgoal');
        if (linkedWalletId) {
          const wallet = await env.DB.prepare(
            'SELECT id FROM pf_wallets WHERE household_id = ? AND id = ? LIMIT 1'
          )
            .bind(ctx.household.id, linkedWalletId)
            .first<{ id: string }>();
          if (!wallet) throw new GuardError(404, 'WALLET_NOT_FOUND', 'Goal wallet does not belong to this household.');
        }
        const existingGoal = await env.DB.prepare(
          'SELECT household_id FROM pf_savings_goals WHERE id = ? LIMIT 1'
        )
          .bind(goalId)
          .first<{ household_id: string }>();
        if (existingGoal && existingGoal.household_id !== ctx.household.id) {
          throw new GuardError(404, 'GOAL_NOT_FOUND', 'Savings goal not found for this household.');
        }
        const nowIso = new Date().toISOString();

        const goal: SavingsGoal = {
          id: goalId,
          household_id: ctx.household.id,
          owner_uid: ctx.user.uid,
          title,
          target_minor: targetMinor,
          current_minor: currentMinor,
          target_date: targetDate,
          monthly_target_minor: monthlyTargetMinor,
          linked_wallet_id: linkedWalletId,
          status: currentMinor >= targetMinor ? 'COMPLETED' : 'ACTIVE',
          created_at: nowIso,
          updated_at: nowIso,
        };

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO pf_savings_goals (
              id, household_id, owner_uid, title, target_minor, current_minor,
              target_date, monthly_target_minor, linked_wallet_id, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title,
              target_minor = excluded.target_minor,
              target_date = excluded.target_date,
              monthly_target_minor = excluded.monthly_target_minor,
              linked_wallet_id = excluded.linked_wallet_id,
              updated_at = excluded.updated_at
            WHERE pf_savings_goals.household_id = excluded.household_id`
          ).bind(
            goal.id,
            goal.household_id,
            goal.owner_uid,
            goal.title,
            goal.target_minor,
            goal.current_minor,
            goal.target_date || null,
            goal.monthly_target_minor,
            goal.linked_wallet_id || null,
            goal.status,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_savings_goals',
            goal.id,
            { goal },
            nowIso
          ),
        ]);

        return jsonResponse({ ok: true, goal }, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    router.post('/api/v2/personal-finance/goals/:id/contribute', async ({ request, env, params }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor', 'contributor'], 'contribute to goals');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const goal = await env.DB.prepare(
          'SELECT * FROM pf_savings_goals WHERE id = ? AND household_id = ? LIMIT 1'
        )
          .bind(params.id, ctx.household.id)
          .first<SavingsGoal>();
        if (!goal) throw new GuardError(404, 'GOAL_NOT_FOUND', 'Savings goal not found.');

        const walletId = cleanText(body.wallet_id, 64) || goal.linked_wallet_id;
        if (!walletId) throw new GuardError(400, 'MISSING_WALLET', 'wallet_id is required.');

        const wallet = await env.DB.prepare(
          'SELECT * FROM pf_wallets WHERE id = ? AND household_id = ? AND active = 1 LIMIT 1'
        )
          .bind(walletId, ctx.household.id)
          .first<PersonalWallet>();
        if (!wallet) throw new GuardError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');

        const direction =
          cleanText(body.direction, 16)?.toUpperCase() === 'WITHDRAW' ? 'WITHDRAW' : 'CONTRIBUTE';
        const amountMinor = parseMinor(body.amount_minor, 'amount_minor');
        if (direction === 'WITHDRAW' && amountMinor > goal.current_minor) {
          throw new GuardError(
            409,
            'INSUFFICIENT_GOAL_BALANCE',
            'Withdrawal exceeds saved goal balance.'
          );
        }

        const txDate = cleanText(body.tx_date, 10) || todayIsoDate();
        const notes = cleanText(body.notes, 200);
        const nowIso = new Date().toISOString();
        const contribId = nextId('pfgc');
        const journalId = nextId('j_pf');
        const nextGoalMinor =
          direction === 'CONTRIBUTE'
            ? goal.current_minor + amountMinor
            : goal.current_minor - amountMinor;
        const nextStatus = nextGoalMinor >= goal.target_minor ? 'COMPLETED' : 'ACTIVE';
        const walletDelta = direction === 'CONTRIBUTE' ? -amountMinor : amountMinor;

        const coa = await ensurePersonalFinanceCoa(env.DB, ctx.household.coa_business_id);
        const journalInput = buildPersonalFinanceJournalInput({
          journalId,
          coaBusinessId: ctx.household.coa_business_id,
          txId: contribId,
          txDate,
          kind: direction === 'CONTRIBUTE' ? 'goal_contribution' : 'goal_withdrawal',
          amountMinor,
          wallet,
          category: 'Savings & Chamas',
          merchantOrSource: goal.title,
          actorUid: ctx.user.uid,
          createdAt: nowIso,
        });

        const contribution: GoalContribution = {
          id: contribId,
          household_id: ctx.household.id,
          goal_id: goal.id,
          wallet_id: wallet.id,
          amount_minor: amountMinor,
          tx_date: txDate,
          direction,
          notes,
          journal_id: journalId,
          created_by_uid: ctx.user.uid,
          created_at: nowIso,
        };

        await postJournal(env.DB, journalInput, `${idemKey}:j`, {
          coa,
          extraStatements: [
            env.DB.prepare(
              `INSERT INTO pf_goal_contributions (
                id, household_id, goal_id, wallet_id, amount_minor, tx_date,
                direction, notes, journal_id, idempotency_key, created_by_uid, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              contribId,
              ctx.household.id,
              goal.id,
              wallet.id,
              amountMinor,
              txDate,
              direction,
              notes,
              journalId,
              idemKey,
              ctx.user.uid,
              nowIso
            ),
            env.DB.prepare(
              'UPDATE pf_savings_goals SET current_minor = ?, status = ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(nextGoalMinor, nextStatus, nowIso, goal.id, ctx.household.id),
            env.DB.prepare(
              'UPDATE pf_wallets SET current_balance_minor = current_balance_minor + ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(walletDelta, nowIso, wallet.id, ctx.household.id),
            buildIdempotencyStatement(
              env.DB,
              ctx.household.id,
              idemKey,
              'pf_goal_contributions',
              contribId,
              { contribution, current_minor: nextGoalMinor },
              nowIso
            ),
          ],
        });

        return jsonResponse({
          ok: true,
          contribution,
          goal: { ...goal, current_minor: nextGoalMinor, status: nextStatus, updated_at: nowIso },
        });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 9. Debt accounts & payments
    router.post('/api/v2/personal-finance/debts', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor'], 'manage debts');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const lender = cleanText(body.lender, 80);
        const title = cleanText(body.title, 90) || lender;
        const debtType = (cleanText(body.debt_type, 24) || 'loan') as DebtType;
        if (!lender || !title || !VALID_DEBT_TYPES.has(debtType)) {
          throw new GuardError(400, 'INVALID_DEBT', 'Valid lender, title, and debt_type required.');
        }

        const principalMinor = parseMinor(body.principal_minor, 'principal_minor');
        const balanceMinor = parseMinor(body.balance_minor ?? principalMinor, 'balance_minor', {
          allowZero: true,
        });
        const aprBps = Math.max(0, Math.min(50_000, Math.trunc(Number(body.apr_bps || 0))));
        const minPaymentMinor = parseMinor(body.min_payment_minor ?? 0, 'min_payment_minor', {
          allowZero: true,
        });
        const dueDay = Math.max(1, Math.min(31, Math.trunc(Number(body.due_day_of_month || 5))));
        const linkedWalletId = cleanText(body.linked_wallet_id, 64);
        const debtId = cleanText(body.id, 64) || nextId('pfdebt');
        if (linkedWalletId) {
          const wallet = await env.DB.prepare(
            'SELECT id FROM pf_wallets WHERE household_id = ? AND id = ? LIMIT 1'
          )
            .bind(ctx.household.id, linkedWalletId)
            .first<{ id: string }>();
          if (!wallet) throw new GuardError(404, 'WALLET_NOT_FOUND', 'Debt wallet does not belong to this household.');
        }
        const existingDebt = await env.DB.prepare(
          'SELECT household_id FROM pf_debts WHERE id = ? LIMIT 1'
        )
          .bind(debtId)
          .first<{ household_id: string }>();
        if (existingDebt && existingDebt.household_id !== ctx.household.id) {
          throw new GuardError(404, 'DEBT_NOT_FOUND', 'Debt not found for this household.');
        }
        const nowIso = new Date().toISOString();

        const debt: DebtAccount = {
          id: debtId,
          household_id: ctx.household.id,
          owner_uid: ctx.user.uid,
          lender,
          title,
          debt_type: debtType,
          principal_minor: principalMinor,
          balance_minor: balanceMinor,
          apr_bps: aprBps,
          min_payment_minor: minPaymentMinor,
          due_day_of_month: dueDay,
          linked_wallet_id: linkedWalletId,
          status: balanceMinor === 0 ? 'PAID_OFF' : 'ACTIVE',
          created_at: nowIso,
          updated_at: nowIso,
        };

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO pf_debts (
              id, household_id, owner_uid, lender, title, debt_type, principal_minor,
              balance_minor, apr_bps, min_payment_minor, due_day_of_month, linked_wallet_id,
              status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              lender = excluded.lender,
              title = excluded.title,
              debt_type = excluded.debt_type,
              apr_bps = excluded.apr_bps,
              min_payment_minor = excluded.min_payment_minor,
              due_day_of_month = excluded.due_day_of_month,
              linked_wallet_id = excluded.linked_wallet_id,
              updated_at = excluded.updated_at
            WHERE pf_debts.household_id = excluded.household_id`
          ).bind(
            debt.id,
            debt.household_id,
            debt.owner_uid,
            debt.lender,
            debt.title,
            debt.debt_type,
            debt.principal_minor,
            debt.balance_minor,
            debt.apr_bps,
            debt.min_payment_minor,
            debt.due_day_of_month,
            debt.linked_wallet_id || null,
            debt.status,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_debts',
            debt.id,
            { debt },
            nowIso
          ),
        ]);

        return jsonResponse({ ok: true, debt }, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    router.post('/api/v2/personal-finance/debts/:id/pay', async ({ request, env, params }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor', 'contributor'], 'record debt payments');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const debt = await env.DB.prepare(
          'SELECT * FROM pf_debts WHERE id = ? AND household_id = ? LIMIT 1'
        )
          .bind(params.id, ctx.household.id)
          .first<DebtAccount>();
        if (!debt) throw new GuardError(404, 'DEBT_NOT_FOUND', 'Debt account not found.');

        const walletId = cleanText(body.wallet_id, 64) || debt.linked_wallet_id;
        if (!walletId) throw new GuardError(400, 'MISSING_WALLET', 'wallet_id is required.');

        const wallet = await env.DB.prepare(
          'SELECT * FROM pf_wallets WHERE id = ? AND household_id = ? AND active = 1 LIMIT 1'
        )
          .bind(walletId, ctx.household.id)
          .first<PersonalWallet>();
        if (!wallet) throw new GuardError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');

        const amountMinor = parseMinor(body.amount_minor, 'amount_minor');
        const defaultInterest = Math.min(
          amountMinor,
          Math.round((debt.balance_minor * debt.apr_bps) / (10_000 * 12))
        );
        const rawInterest =
          body.interest_minor !== undefined && body.interest_minor !== null
            ? parseMinor(body.interest_minor, 'interest_minor', { allowZero: true })
            : defaultInterest;
        const interestMinor = Math.min(amountMinor, rawInterest);
        const principalMinor = Math.min(debt.balance_minor, Math.max(0, amountMinor - interestMinor));
        const adjustedInterestMinor = amountMinor - principalMinor;
        const nextBalance = Math.max(0, debt.balance_minor - principalMinor);
        const nextStatus = nextBalance === 0 ? 'PAID_OFF' : 'ACTIVE';

        const txDate = cleanText(body.tx_date, 10) || todayIsoDate();
        const notes = cleanText(body.notes, 200);
        const nowIso = new Date().toISOString();
        const payId = nextId('pfdp');
        const txId = nextId('pftx');
        const journalId = nextId('j_pf');

        const coa = await ensurePersonalFinanceCoa(env.DB, ctx.household.coa_business_id);
        const journalInput = buildPersonalFinanceJournalInput({
          journalId,
          coaBusinessId: ctx.household.coa_business_id,
          txId: payId,
          txDate,
          kind: 'debt_payment',
          amountMinor,
          wallet,
          category: 'Debt Service',
          merchantOrSource: `${debt.lender} · ${debt.title}`,
          principalMinor,
          interestMinor: adjustedInterestMinor,
          actorUid: ctx.user.uid,
          createdAt: nowIso,
        });

        const payment: DebtPayment = {
          id: payId,
          household_id: ctx.household.id,
          debt_id: debt.id,
          wallet_id: wallet.id,
          amount_minor: amountMinor,
          principal_minor: principalMinor,
          interest_minor: adjustedInterestMinor,
          tx_date: txDate,
          notes,
          journal_id: journalId,
          created_by_uid: ctx.user.uid,
          created_at: nowIso,
        };

        await postJournal(env.DB, journalInput, `${idemKey}:j`, {
          coa,
          extraStatements: [
            env.DB.prepare(
              `INSERT INTO pf_debt_payments (
                id, household_id, debt_id, wallet_id, amount_minor, principal_minor,
                interest_minor, tx_date, notes, journal_id, idempotency_key, created_by_uid, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              payId,
              ctx.household.id,
              debt.id,
              wallet.id,
              amountMinor,
              principalMinor,
              adjustedInterestMinor,
              txDate,
              notes,
              journalId,
              idemKey,
              ctx.user.uid,
              nowIso
            ),
            env.DB.prepare(
              `INSERT INTO pf_transactions (
                id, household_id, created_by_uid, created_by_username, kind, wallet_id,
                counterparty_wallet_id, amount_minor, tx_date, period_ym, category,
                merchant_or_source, item_name, quantity, unit_of_measure, unit_price_minor,
                notes, categorization_source, rule_id, journal_id, source_purchase_id,
                idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 'debt_payment', ?, NULL, ?, ?, ?, 'Debt Service', ?, ?, 1, 'payment', ?, ?, 'manual', NULL, ?, NULL, ?, ?, ?)`
            ).bind(
              txId,
              ctx.household.id,
              ctx.user.uid,
              ctx.user.username,
              wallet.id,
              amountMinor,
              txDate,
              periodYmFromDate(txDate),
              debt.lender,
              debt.title,
              amountMinor,
              notes || `Principal ${principalMinor} / Interest ${adjustedInterestMinor}`,
              journalId,
              `${idemKey}:tx`,
              nowIso,
              nowIso
            ),
            env.DB.prepare(
              'UPDATE pf_debts SET balance_minor = ?, status = ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(nextBalance, nextStatus, nowIso, debt.id, ctx.household.id),
            env.DB.prepare(
              'UPDATE pf_wallets SET current_balance_minor = current_balance_minor - ?, updated_at = ? WHERE id = ? AND household_id = ?'
            ).bind(amountMinor, nowIso, wallet.id, ctx.household.id),
            buildIdempotencyStatement(
              env.DB,
              ctx.household.id,
              idemKey,
              'pf_debt_payments',
              payId,
              { payment, balance_minor: nextBalance },
              nowIso
            ),
          ],
        });

        return jsonResponse({
          ok: true,
          payment,
          debt: { ...debt, balance_minor: nextBalance, status: nextStatus, updated_at: nowIso },
        });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 10. Shared household budgets
    router.post('/api/v2/personal-finance/budgets', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin', 'editor'], 'manage shared household budgets');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const category = cleanText(body.category, 64);
        const periodYm = cleanText(body.period_ym, 7) || todayIsoDate().slice(0, 7);
        if (!category || !/^\d{4}-\d{2}$/.test(periodYm)) {
          throw new GuardError(400, 'INVALID_BUDGET', 'Valid category and period_ym (YYYY-MM) required.');
        }

        const limitMinor = parseMinor(body.limit_minor, 'limit_minor', { allowZero: true });
        const alertBps = Math.max(
          1000,
          Math.min(10000, Math.trunc(Number(body.alert_threshold_bps ?? 8000)))
        );
        const rollover = body.rollover_enabled ? 1 : 0;
        const notes = cleanText(body.notes, 200);
        const nowIso = new Date().toISOString();
        const budgetId = cleanText(body.id, 64) || nextId('pfbud');

        const budget: SharedBudget = {
          id: budgetId,
          household_id: ctx.household.id,
          owner_uid: ctx.user.uid,
          category,
          period_ym: periodYm,
          limit_minor: limitMinor,
          alert_threshold_bps: alertBps,
          rollover_enabled: rollover,
          notes,
          created_by_uid: ctx.user.uid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO pf_shared_budgets (
              id, household_id, owner_uid, category, period_ym, limit_minor,
              alert_threshold_bps, rollover_enabled, notes, created_by_uid, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(household_id, category, period_ym) DO UPDATE SET
              limit_minor = excluded.limit_minor,
              alert_threshold_bps = excluded.alert_threshold_bps,
              rollover_enabled = excluded.rollover_enabled,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          ).bind(
            budget.id,
            budget.household_id,
            budget.owner_uid,
            budget.category,
            budget.period_ym,
            budget.limit_minor,
            budget.alert_threshold_bps,
            rollover,
            notes,
            ctx.user.uid,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_shared_budgets',
            `${budget.household_id}:${budget.category}:${budget.period_ym}`,
            { budget },
            nowIso
          ),
        ]);

        const saved = await env.DB.prepare(
          'SELECT * FROM pf_shared_budgets WHERE household_id = ? AND category = ? AND period_ym = ? LIMIT 1'
        )
          .bind(ctx.household.id, category, periodYm)
          .first<SharedBudget>();

        return jsonResponse({ ok: true, budget: saved || budget });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 11. Upsert / verify effective-dated policy rules
    router.post('/api/v2/personal-finance/effective-rules', async ({ request, env }) => {
      try {
        const body = await readJsonBody(request);
        const ctx = await resolvePersonalFinanceContext(request, env, body.household_id);
        assertRoleAtLeast(ctx, ['owner', 'admin'], 'configure household policy rules');
        const idemKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, ctx.household.id, idemKey);
        if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

        const ruleKey = cleanText(body.rule_key, 48) as PersonalFinanceRuleKey | null;
        if (!ruleKey || !VALID_RULE_KEYS.has(ruleKey)) {
          throw new GuardError(400, 'INVALID_RULE_KEY', 'Invalid effective rule key.');
        }
        const valueInt = Math.trunc(Number(body.value_int));
        if (!Number.isInteger(valueInt) || valueInt < 0) {
          throw new GuardError(400, 'INVALID_VALUE', 'value_int must be a non-negative integer.');
        }
        const unit = cleanText(body.unit, 24) || 'bps';
        const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
        const effectiveTo = cleanText(body.effective_to, 10);
        const verificationStatus =
          cleanText(body.verification_status, 24) === 'VERIFIED'
            ? 'VERIFIED'
            : 'NEEDS_VERIFICATION';
        const notes = cleanText(body.notes, 200);
        const nowIso = new Date().toISOString();
        const ruleId = nextId('pfer');

        const rule: EffectiveFinanceRule = {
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

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO pf_effective_rules (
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
            ctx.user.uid,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            ctx.household.id,
            idemKey,
            'pf_effective_rules',
            `${rule.household_id}:${rule.rule_key}:${rule.effective_from}`,
            { rule },
            nowIso
          ),
        ]);

        return jsonResponse({ ok: true, rule });
      } catch (err) {
        rethrowDomainError(err);
      }
    });
  },
};
