import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  buildConsolidatedStatements,
  buildFxTransactionJournalInput,
  buildIntercompanyJournals,
  buildMonthEndRevaluationJournalInput,
  buildRealisedFxSettlementJournalInput,
  buildTreasuryLiquiditySchedule,
  convertMinorByMicros,
  normalizeCurrencyCode,
  parseRateToMicros,
  RATE_MICROS_SCALE,
  resolveEffectiveFxPolicy,
  resolveEffectiveFxRate,
  type EntityLedgerSlice,
  type FxPolicyRuleRecord,
  type FxPositionInput,
  type FxRateRecord,
  type FxRateType,
  type IntercompanyTxKind,
  type LegalEntityCurrencyConfig,
  type TreasuryAccountRecord,
  type TreasuryLiquidityItemInput,
  type VerificationStatus,
} from '../../../src/shared/treasuryFx/engine.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

const IDEMPOTENCY_TTL_SEC = 86_400;

function cleanText(val: unknown, maxLen = 160): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function cleanId(val: unknown, prefix: string): string {
  const raw = typeof val === 'string' ? val.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) : '';
  if (raw) return raw;
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new GuardError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
  throw new GuardError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

/** A legal entity referenced by a request must belong to the caller's business. */
async function assertEntityInBusiness(db: Env['DB'], businessId: string, entityId: string | null | undefined): Promise<void> {
  if (!entityId) return;
  const row = await db
    .prepare('SELECT id FROM legal_entities WHERE id = ? AND business_id = ? LIMIT 1')
    .bind(entityId, businessId)
    .first<{ id: string }>();
  if (!row) {
    throw new GuardError(404, 'ENTITY_NOT_FOUND', 'Legal entity not found for this business.');
  }
}

/**
 * Client-chosen ids are primary keys on their own (not scoped by business). An id that already exists,
 * in any business, must never reach the INSERT: reject it without saying whose it is.
 */
async function assertRecordIdFree(
  db: Env['DB'],
  table: 'legal_entities' | 'fx_rates' | 'fx_transactions' | 'fx_revaluations' | 'intercompany_transactions' | 'treasury_accounts' | 'treasury_liquidity_items',
  recordId: string,
  /** For upserts only: an id that already belongs to this same business may be updated. */
  allowOwnBusinessId?: string
): Promise<void> {
  const row = await db
    .prepare(`SELECT business_id FROM ${table} WHERE id = ? LIMIT 1`)
    .bind(recordId)
    .first<{ business_id: string }>();
  if (row && allowOwnBusinessId && row.business_id === allowOwnBusinessId) return;
  if (row) {
    throw new GuardError(409, 'ID_CONFLICT', 'A record with this id already exists.');
  }
}

/** A treasury account referenced by a request must belong to the caller's business. */
async function assertTreasuryAccountInBusiness(db: Env['DB'], businessId: string, accountId: string | null): Promise<void> {
  if (!accountId) return;
  const row = await db
    .prepare('SELECT id FROM treasury_accounts WHERE id = ? AND business_id = ? LIMIT 1')
    .bind(accountId, businessId)
    .first<{ id: string }>();
  if (!row) {
    throw new GuardError(404, 'TREASURY_ACCOUNT_NOT_FOUND', 'Treasury account not found for this business.');
  }
}

function extractIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const bodyKey = typeof body.idempotency_key === 'string' ? body.idempotency_key.trim().slice(0, 128) : '';
  if (!bodyKey) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header or idempotency_key is required.');
  }
  return bodyKey;
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ result_json: string }>()
    .catch(() => null);
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function buildIdempotencyStmt(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: unknown,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  return db
    .prepare(
      `INSERT INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
    )
    .bind(businessId, idempotencyKey, tableName, rowKey, JSON.stringify(result), nowIso, expiresAt);
}

async function runBatch(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += 100) {
    const chunk = statements.slice(i, i + 100);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

function mapEntityRow(r: Record<string, unknown>): LegalEntityCurrencyConfig {
  return {
    id: String(r.id || ''),
    organisation_id: String(r.organisation_id || ''),
    business_id: String(r.business_id || ''),
    legal_name: String(r.legal_name || ''),
    functional_currency: normalizeCurrencyCode(String(r.functional_currency || 'KES')),
    presentation_currency: normalizeCurrencyCode(String(r.presentation_currency || 'KES')),
    ownership_bps: Number(r.ownership_bps ?? 10_000),
    parent_entity_id: r.parent_entity_id ? String(r.parent_entity_id) : null,
    minority_interest_account_code: String(r.minority_interest_account_code || '3050'),
    translation_reserve_account_code: String(r.translation_reserve_account_code || '3060'),
    is_consolidated: Number(r.is_consolidated ?? 1) === 1,
    is_default: Number(r.is_default ?? 0) === 1,
  };
}

function mapRateRow(r: Record<string, unknown>): FxRateRecord {
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    base_currency: normalizeCurrencyCode(String(r.base_currency || 'USD')),
    quote_currency: normalizeCurrencyCode(String(r.quote_currency || 'KES')),
    rate_micros: Math.trunc(Number(r.rate_micros || 0)),
    rate_type: (String(r.rate_type || 'SPOT') as FxRateType) || 'SPOT',
    effective_from: String(r.effective_from || '2024-01-01'),
    effective_to: r.effective_to ? String(r.effective_to) : null,
    verification_status: (String(r.verification_status || 'NEEDS_VERIFICATION') as VerificationStatus),
    source_note: r.source_note ? String(r.source_note) : null,
  };
}

function mapPolicyRow(r: Record<string, unknown>): FxPolicyRuleRecord {
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    rule_key: String(r.rule_key || 'FX_DEFAULT_POLICY'),
    realised_gain_loss_account_code: String(r.realised_gain_loss_account_code || '4105'),
    unrealised_gain_loss_account_code: String(r.unrealised_gain_loss_account_code || '5285'),
    translation_reserve_account_code: String(r.translation_reserve_account_code || '3060'),
    intercompany_due_from_account_code: String(r.intercompany_due_from_account_code || '1195'),
    intercompany_due_to_account_code: String(r.intercompany_due_to_account_code || '2195'),
    minority_interest_account_code: String(r.minority_interest_account_code || '3050'),
    auto_reverse_revaluation: Number(r.auto_reverse_revaluation ?? 1) === 1,
    closing_translation_method: (String(r.closing_translation_method || 'CLOSING_RATE') as 'CLOSING_RATE' | 'TEMPORAL'),
    effective_from: String(r.effective_from || '2024-01-01'),
    effective_to: r.effective_to ? String(r.effective_to) : null,
    verification_status: (String(r.verification_status || 'NEEDS_VERIFICATION') as VerificationStatus),
  };
}

async function loadOverviewCore(db: Env['DB'], businessId: string, periodYm: string) {
  const [entitiesRes, branchesRes, ratesRes, policiesRes, fxTxRes, revalRes, icRes, treasuryAcctsRes, liqItemsRes, glCashRes, arRes, apRes] =
    await Promise.all([
      db
        .prepare(
          `SELECT id, organisation_id, business_id, legal_name, functional_currency, presentation_currency,
                  ownership_bps, parent_entity_id, minority_interest_account_code, translation_reserve_account_code,
                  is_consolidated, is_default
           FROM legal_entities
           WHERE business_id = ?
           ORDER BY is_default DESC, legal_name ASC
           LIMIT 30`
        )
        .bind(businessId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT id, legal_entity_id, code, name, is_default, active
           FROM branches
           WHERE business_id = ? AND active = 1
           ORDER BY is_default DESC, name ASC
           LIMIT 50`
        )
        .bind(businessId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT id, business_id, base_currency, quote_currency, rate_micros, rate_type,
                  effective_from, effective_to, verification_status, source_note
           FROM fx_rates
           WHERE business_id = ?
           ORDER BY effective_from DESC, base_currency ASC
           LIMIT 100`
        )
        .bind(businessId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT id, business_id, rule_key, realised_gain_loss_account_code, unrealised_gain_loss_account_code,
                  translation_reserve_account_code, intercompany_due_from_account_code, intercompany_due_to_account_code,
                  minority_interest_account_code, auto_reverse_revaluation, closing_translation_method,
                  effective_from, effective_to, verification_status
           FROM fx_policy_rules
           WHERE business_id = ?
           ORDER BY effective_from DESC
           LIMIT 20`
        )
        .bind(businessId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT * FROM fx_transactions
           WHERE business_id = ?
           ORDER BY tx_date DESC, created_at DESC
           LIMIT 50`
        )
        .bind(businessId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT * FROM fx_revaluations
           WHERE business_id = ?
           ORDER BY period_ym DESC, created_at DESC
           LIMIT 24`
        )
        .bind(businessId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT * FROM intercompany_transactions
           WHERE business_id = ?
           ORDER BY tx_date DESC, created_at DESC
           LIMIT 50`
        )
        .bind(businessId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT * FROM treasury_accounts
           WHERE business_id = ? AND active = 1
           ORDER BY is_primary DESC, account_code ASC
           LIMIT 50`
        )
        .bind(businessId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT * FROM treasury_liquidity_items
           WHERE business_id = ? AND status = 'PLANNED'
           ORDER BY due_date ASC
           LIMIT 100`
        )
        .bind(businessId)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT account_code,
                  COALESCE(SUM(
                    CASE
                      WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                      THEN COALESCE(net_balance_minor, 0)
                      ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER)
                    END
                  ), 0) AS bal_minor
           FROM account_balances
           WHERE business_id = ? AND period_ym <= ? AND account_code IN ('1010', '1020', '1030')
           GROUP BY account_code`
        )
        .bind(businessId, periodYm)
        .all<{ account_code: string; bal_minor: number }>(),
      db
        .prepare(
          `SELECT id, invoice_number AS doc_ref, due_date, currency, fx_rate,
                  balance_due_minor AS amount_minor
           FROM ar_invoices
           WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL') AND balance_due_minor > 0
           ORDER BY due_date ASC
           LIMIT 100`
        )
        .bind(businessId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
      db
        .prepare(
          `SELECT id, bill_number AS doc_ref, due_date, currency, fx_rate,
                  balance_due_minor AS amount_minor
           FROM ap_bills
           WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL') AND balance_due_minor > 0
           ORDER BY due_date ASC
           LIMIT 100`
        )
        .bind(businessId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
    ]);

  const entities = (entitiesRes.results || []).map(mapEntityRow);
  const defaultEntity = entities.find((e) => e.is_default) || entities[0] || null;
  const presentationCurrency = defaultEntity?.presentation_currency || 'KES';
  const rates = (ratesRes.results || []).map(mapRateRow);
  const policies = (policiesRes.results || []).map(mapPolicyRow);

  const glMap = new Map<string, number>();
  for (const row of glCashRes.results || []) {
    glMap.set(String(row.account_code), Math.trunc(Number(row.bal_minor || 0)));
  }

  let treasuryAccounts: TreasuryAccountRecord[] = (treasuryAcctsRes.results || []).map((r) => ({
    id: String(r.id),
    business_id: String(r.business_id),
    legal_entity_id: r.legal_entity_id ? String(r.legal_entity_id) : null,
    branch_id: String(r.branch_id || 'main'),
    account_code: String(r.account_code),
    account_name: String(r.account_name),
    institution_name: r.institution_name ? String(r.institution_name) : null,
    account_number_masked: r.account_number_masked ? String(r.account_number_masked) : null,
    account_kind: (String(r.account_kind) as TreasuryAccountRecord['account_kind']) || 'BANK',
    currency: normalizeCurrencyCode(String(r.currency || 'KES')),
    opening_balance_minor: Math.trunc(Number(r.opening_balance_minor || 0)),
    current_balance_minor: Math.trunc(Number(r.current_balance_minor || 0)),
    available_balance_minor: Math.trunc(Number(r.available_balance_minor || 0)),
    is_primary: Number(r.is_primary || 0) === 1,
    active: Number(r.active ?? 1) === 1,
    verification_status: (String(r.verification_status || 'NEEDS_VERIFICATION') as VerificationStatus),
  }));

  if (treasuryAccounts.length === 0) {
    treasuryAccounts = [
      {
        id: 'gl_1010',
        business_id: businessId,
        legal_entity_id: defaultEntity?.id || null,
        branch_id: 'main',
        account_code: '1010',
        account_name: 'Cash in Till & Drawer (GL 1010)',
        institution_name: 'Branch Cash Drawer',
        account_kind: 'CASH',
        currency: defaultEntity?.functional_currency || 'KES',
        opening_balance_minor: 0,
        current_balance_minor: glMap.get('1010') || 0,
        available_balance_minor: glMap.get('1010') || 0,
        is_primary: false,
        active: true,
        verification_status: 'NEEDS_VERIFICATION',
      },
      {
        id: 'gl_1020',
        business_id: businessId,
        legal_entity_id: defaultEntity?.id || null,
        branch_id: 'main',
        account_code: '1020',
        account_name: 'M-Pesa Till / Paybill Wallet (GL 1020)',
        institution_name: 'Safaricom M-Pesa',
        account_kind: 'MPESA',
        currency: defaultEntity?.functional_currency || 'KES',
        opening_balance_minor: 0,
        current_balance_minor: glMap.get('1020') || 0,
        available_balance_minor: glMap.get('1020') || 0,
        is_primary: true,
        active: true,
        verification_status: 'NEEDS_VERIFICATION',
      },
      {
        id: 'gl_1030',
        business_id: businessId,
        legal_entity_id: defaultEntity?.id || null,
        branch_id: 'main',
        account_code: '1030',
        account_name: 'Bank & PDQ Settlement Account (GL 1030)',
        institution_name: 'Operating Bank',
        account_kind: 'BANK',
        currency: defaultEntity?.functional_currency || 'KES',
        opening_balance_minor: 0,
        current_balance_minor: glMap.get('1030') || 0,
        available_balance_minor: glMap.get('1030') || 0,
        is_primary: false,
        active: true,
        verification_status: 'NEEDS_VERIFICATION',
      },
    ];
  }

  const liquidityItems: TreasuryLiquidityItemInput[] = [
    ...(liqItemsRes.results || []).map((r) => ({
      id: String(r.id),
      direction: (String(r.direction) as 'INFLOW' | 'OUTFLOW') || 'INFLOW',
      category: String(r.category || 'OTHER'),
      counterparty_name: String(r.counterparty_name || ''),
      due_date: String(r.due_date || new Date().toISOString().slice(0, 10)),
      currency: normalizeCurrencyCode(String(r.currency || presentationCurrency)),
      fx_rate_micros: Math.trunc(Number(r.fx_rate_micros || RATE_MICROS_SCALE)),
      amount_minor: Math.trunc(Number(r.amount_minor || 0)),
      functional_amount_minor: Math.trunc(Number(r.functional_amount_minor || 0)),
      source: 'PLANNED' as const,
    })),
    ...(arRes.results || []).map((r) => {
      const amt = Math.trunc(Number(r.amount_minor || 0));
      const micros = parseRateToMicros(Number(r.fx_rate || 1)) || RATE_MICROS_SCALE;
      return {
        id: `ar_${String(r.id)}`,
        direction: 'INFLOW' as const,
        category: 'AR_COLLECTION',
        counterparty_name: `AR ${String(r.doc_ref || r.id)}`,
        due_date: String(r.due_date || new Date().toISOString().slice(0, 10)),
        currency: normalizeCurrencyCode(String(r.currency || presentationCurrency)),
        fx_rate_micros: micros,
        amount_minor: amt,
        functional_amount_minor: convertMinorByMicros(amt, micros),
        source: 'AR_INVOICE' as const,
      };
    }),
    ...(apRes.results || []).map((r) => {
      const amt = Math.trunc(Number(r.amount_minor || 0));
      const micros = parseRateToMicros(Number(r.fx_rate || 1)) || RATE_MICROS_SCALE;
      return {
        id: `ap_${String(r.id)}`,
        direction: 'OUTFLOW' as const,
        category: 'AP_PAYMENT',
        counterparty_name: `AP ${String(r.doc_ref || r.id)}`,
        due_date: String(r.due_date || new Date().toISOString().slice(0, 10)),
        currency: normalizeCurrencyCode(String(r.currency || presentationCurrency)),
        fx_rate_micros: micros,
        amount_minor: amt,
        functional_amount_minor: convertMinorByMicros(amt, micros),
        source: 'AP_BILL' as const,
      };
    }),
  ];

  const todayIso = new Date().toISOString().slice(0, 10);
  const treasurySchedule = buildTreasuryLiquiditySchedule({
    asOfDate: todayIso,
    presentationCurrency,
    accounts: treasuryAccounts,
    liquidityItems,
    rates,
  });

  return {
    period_ym: periodYm,
    presentation_currency: presentationCurrency,
    entities,
    branches: branchesRes.results || [],
    rates,
    policies,
    active_policy: resolveEffectiveFxPolicy(policies, todayIso),
    fx_transactions: fxTxRes.results || [],
    revaluations: revalRes.results || [],
    intercompany_transactions: icRes.results || [],
    treasury: treasurySchedule,
  };
}

export const treasuryFxModule: WorkerModule = {
  name: 'treasury_fx',
  register(router) {
    router.get('/api/v2/treasury-fx/overview', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = periodYmFromDate(url.searchParams.get('period_ym') || undefined);
      await ensureBusinessCoa(env.DB, businessId);
      const data = await loadOverviewCore(env.DB, businessId, periodYm);
      return jsonResponse({ ok: true, ...data });
    });

    router.post('/api/v2/treasury-fx/entities/currency', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

      const entityId = cleanText(body.entity_id, 64);
      const legalName = cleanText(body.legal_name, 120);
      const funcCur = normalizeCurrencyCode(cleanText(body.functional_currency, 6), 'KES');
      const presCur = normalizeCurrencyCode(cleanText(body.presentation_currency, 6), 'KES');
      const ownershipBps = Math.max(0, Math.min(10_000, Math.trunc(Number(body.ownership_bps ?? 10_000))));
      const parentEntityId = cleanText(body.parent_entity_id, 64);
      if (parentEntityId) {
        if (entityId && parentEntityId === entityId) {
          throw new GuardError(400, 'INVALID_PARENT_ENTITY', 'A legal entity cannot be its own parent.');
        }
        await assertEntityInBusiness(env.DB, businessId, parentEntityId);
      }
      const isConsolidated = body.is_consolidated === false || body.is_consolidated === 0 ? 0 : 1;
      const nowIso = new Date().toISOString();

      let targetId = entityId;
      if (targetId) {
        const existing = await env.DB
          .prepare('SELECT id FROM legal_entities WHERE id = ? AND business_id = ? LIMIT 1')
          .bind(targetId, businessId)
          .first<{ id: string }>();
        if (!existing) {
          throw new GuardError(404, 'ENTITY_NOT_FOUND', 'Legal entity not found for this business.');
        }
        const result = { entity_id: targetId, functional_currency: funcCur, presentation_currency: presCur, ownership_bps: ownershipBps };
        await runBatch(env.DB, [
          env.DB
            .prepare(
              `UPDATE legal_entities
               SET functional_currency = ?, presentation_currency = ?, ownership_bps = ?,
                   parent_entity_id = ?, is_consolidated = ?, updated_at = ?
               WHERE id = ? AND business_id = ?`
            )
            .bind(funcCur, presCur, ownershipBps, parentEntityId, isConsolidated, nowIso, targetId, businessId),
          buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'legal_entities', targetId, result, nowIso),
        ]);
        return jsonResponse({ ok: true, ...result });
      }

      if (!legalName) {
        throw new GuardError(400, 'MISSING_LEGAL_NAME', 'legal_name is required when creating a legal entity.');
      }

      const orgRow = await env.DB
        .prepare('SELECT organisation_id FROM businesses WHERE id = ? LIMIT 1')
        .bind(businessId)
        .first<{ organisation_id: string }>();

      targetId = cleanId(body.id, 'ent');
      await assertRecordIdFree(env.DB, 'legal_entities', targetId);
      const result = { entity_id: targetId, legal_name: legalName, functional_currency: funcCur, presentation_currency: presCur, ownership_bps: ownershipBps };

      await runBatch(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO legal_entities (
              id, organisation_id, business_id, legal_name, verification_status, is_default,
              functional_currency, presentation_currency, ownership_bps, parent_entity_id,
              minority_interest_account_code, translation_reserve_account_code, is_consolidated,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'NEEDS_VERIFICATION', 0, ?, ?, ?, ?, '3050', '3060', ?, ?, ?)`
          )
          .bind(
            targetId,
            orgRow?.organisation_id || `org_${businessId}`,
            businessId,
            legalName,
            funcCur,
            presCur,
            ownershipBps,
            parentEntityId,
            isConsolidated,
            nowIso,
            nowIso
          ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'legal_entities', targetId, result, nowIso),
      ]);

      return jsonResponse({ ok: true, ...result }, 201);
    });

    router.post('/api/v2/treasury-fx/rates', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

      const baseCurrency = normalizeCurrencyCode(cleanText(body.base_currency, 6), 'USD');
      const quoteCurrency = normalizeCurrencyCode(cleanText(body.quote_currency, 6), 'KES');
      if (baseCurrency === quoteCurrency) {
        throw new GuardError(400, 'INVALID_PAIR', 'Base and quote currencies must differ.');
      }

      const rateMicros =
        Number.isInteger(Number(body.rate_micros)) && Number(body.rate_micros) > 0
          ? Math.trunc(Number(body.rate_micros))
          : parseRateToMicros(Number(body.rate || 0));
      if (rateMicros <= 0) {
        throw new GuardError(400, 'INVALID_RATE', 'Exchange rate must be greater than zero.');
      }

      const rateType = (cleanText(body.rate_type, 16)?.toUpperCase() as FxRateType) || 'SPOT';
      if (!['SPOT', 'CLOSING', 'AVERAGE'].includes(rateType)) {
        throw new GuardError(400, 'INVALID_RATE_TYPE', 'rate_type must be SPOT, CLOSING, or AVERAGE.');
      }
      const effectiveFrom = cleanText(body.effective_from, 16) || new Date().toISOString().slice(0, 10);
      const effectiveTo = cleanText(body.effective_to, 16);
      const verificationStatus: VerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const sourceNote = cleanText(body.source_note, 200);
      const rateId = cleanId(body.id, 'fxr');
      await assertRecordIdFree(env.DB, 'fx_rates', rateId);
      const nowIso = new Date().toISOString();

      const result = {
        id: rateId,
        base_currency: baseCurrency,
        quote_currency: quoteCurrency,
        rate_micros: rateMicros,
        rate_type: rateType,
        effective_from: effectiveFrom,
        verification_status: verificationStatus,
      };

      await runBatch(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fx_rates (
              id, business_id, base_currency, quote_currency, rate_micros, rate_type,
              effective_from, effective_to, verification_status, source_note, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            rateId,
            businessId,
            baseCurrency,
            quoteCurrency,
            rateMicros,
            rateType,
            effectiveFrom,
            effectiveTo,
            verificationStatus,
            sourceNote,
            ctx.uid,
            nowIso,
            nowIso
          ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'fx_rates', rateId, result, nowIso),
      ]);

      return jsonResponse({ ok: true, rate: result }, 201);
    });

    router.post('/api/v2/treasury-fx/transactions/fx-journal', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

      const mode = cleanText(body.mode, 32) === 'FX_SETTLEMENT' ? 'FX_SETTLEMENT' : 'FX_JOURNAL';
      const entryDate = cleanText(body.entry_date, 16) || new Date().toISOString().slice(0, 10);
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      const entityId = cleanText(body.legal_entity_id, 48) || ctx.legal_entity_id || undefined;
      await assertEntityInBusiness(env.DB, businessId, entityId);
      const transCurrency = normalizeCurrencyCode(cleanText(body.trans_currency, 6), 'USD');
      const functionalCurrency = normalizeCurrencyCode(cleanText(body.functional_currency, 6), 'KES');
      const nowIso = new Date().toISOString();

      const coa = await ensureBusinessCoa(env.DB, businessId);
      const [ratesRes, policiesRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM fx_rates WHERE business_id = ? LIMIT 100').bind(businessId).all<Record<string, unknown>>(),
        env.DB.prepare('SELECT * FROM fx_policy_rules WHERE business_id = ? LIMIT 20').bind(businessId).all<Record<string, unknown>>(),
      ]);
      const rates = (ratesRes.results || []).map(mapRateRow);
      const policy = resolveEffectiveFxPolicy((policiesRes.results || []).map(mapPolicyRow), entryDate);

      if (mode === 'FX_SETTLEMENT') {
        const direction =
          body.settlement_direction === 'PAYABLE_PAYMENT' ? 'PAYABLE_PAYMENT' : 'RECEIVABLE_COLLECTION';
        const transAmountMinor = Math.trunc(Number(body.trans_amount_minor || 0));
        const bookedRateMicros =
          Number.isInteger(Number(body.booked_rate_micros)) && Number(body.booked_rate_micros) > 0
            ? Math.trunc(Number(body.booked_rate_micros))
            : parseRateToMicros(Number(body.booked_rate || 0));
        const settledRateMicrosInput =
          Number.isInteger(Number(body.settled_rate_micros)) && Number(body.settled_rate_micros) > 0
            ? Math.trunc(Number(body.settled_rate_micros))
            : parseRateToMicros(Number(body.settled_rate || 0));
        const resolvedSpot = resolveEffectiveFxRate({
          rates,
          fromCurrency: transCurrency,
          toCurrency: functionalCurrency,
          asOfDate: entryDate,
          rateType: 'SPOT',
        });
        const settledRateMicros = settledRateMicrosInput > 0 ? settledRateMicrosInput : (resolvedSpot?.rate_micros || 0);

        if (bookedRateMicros <= 0 || settledRateMicros <= 0) {
          throw new GuardError(400, 'MISSING_FX_RATE', 'Valid booked and settlement FX rates are required.');
        }

        const cashAccountCode = cleanText(body.cash_account_code, 16) || '1030';
        const counterpartyAccountCode =
          cleanText(body.counterparty_account_code, 16) ||
          (direction === 'RECEIVABLE_COLLECTION' ? '1100' : '2010');
        const fxAccountCode = policy.realised_gain_loss_account_code || '4105';
        const txId = cleanId(body.id, 'fxs');
        await assertRecordIdFree(env.DB, 'fx_transactions', txId);
        const sourceRef = cleanText(body.source_ref, 80) || txId;

        const settlement = buildRealisedFxSettlementJournalInput({
          business_id: businessId,
          legal_entity_id: entityId,
          branch_id: branchId,
          entry_date: entryDate,
          source_id: txId,
          settlement_direction: direction,
          trans_currency: transCurrency,
          trans_amount_minor: transAmountMinor,
          booked_rate_micros: bookedRateMicros,
          settled_rate_micros: settledRateMicros,
          cash_account_code: cashAccountCode,
          counterparty_account_code: counterpartyAccountCode,
          realised_fx_account_code: fxAccountCode,
          memo: cleanText(body.memo, 160) || `FX Settlement ${sourceRef} (${transCurrency})`,
          created_by: ctx.uid,
        });

        const fxTxStmt = env.DB
          .prepare(
            `INSERT INTO fx_transactions (
              id, business_id, legal_entity_id, branch_id, period_ym, tx_date, tx_type, source_ref,
              trans_currency, functional_currency, booked_rate_micros, settled_rate_micros,
              trans_amount_minor, booked_functional_minor, settled_functional_minor, realised_fx_delta_minor,
              settlement_account_code, counterparty_account_code, fx_account_code, journal_id,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'FX_SETTLEMENT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            txId,
            businessId,
            entityId || null,
            branchId,
            periodYmFromDate(entryDate),
            entryDate,
            sourceRef,
            transCurrency,
            functionalCurrency,
            bookedRateMicros,
            settledRateMicros,
            transAmountMinor,
            settlement.booked_functional_minor,
            settlement.settled_functional_minor,
            settlement.realised_delta_minor,
            cashAccountCode,
            counterpartyAccountCode,
            fxAccountCode,
            '__PENDING__',
            idempotencyKey,
            ctx.uid,
            nowIso
          );

        const posted = await postJournal(env.DB, settlement.journalInput, `${idempotencyKey}:je`, {
          coa,
          extraStatements: [fxTxStmt],
        });

        await runBatch(env.DB, [
          env.DB
            .prepare(
              `UPDATE fx_transactions SET journal_id = ? WHERE id = ? AND business_id = ?`
            )
            .bind(posted.entry.id, txId, businessId),
          env.DB
            .prepare(
              `UPDATE journal_entries
               SET trans_currency = ?, functional_currency = ?, fx_rate_micros = ?, trans_total_minor = ?
               WHERE id = ? AND business_id = ?`
            )
            .bind(transCurrency, functionalCurrency, settledRateMicros, transAmountMinor, posted.entry.id, businessId),
          buildIdempotencyStmt(
            env.DB,
            businessId,
            idempotencyKey,
            'fx_transactions',
            txId,
            {
              tx_id: txId,
              journal_id: posted.entry.id,
              realised_delta_minor: settlement.realised_delta_minor,
            },
            nowIso
          ),
        ]);

        return jsonResponse({
          ok: true,
          tx_id: txId,
          journal_id: posted.entry.id,
          booked_functional_minor: settlement.booked_functional_minor,
          settled_functional_minor: settlement.settled_functional_minor,
          realised_delta_minor: settlement.realised_delta_minor,
        }, 201);
      }

      // Standard FX_JOURNAL with stored rate
      const explicitRateMicros =
        Number.isInteger(Number(body.fx_rate_micros)) && Number(body.fx_rate_micros) > 0
          ? Math.trunc(Number(body.fx_rate_micros))
          : parseRateToMicros(Number(body.fx_rate || 0));
      const resolved = resolveEffectiveFxRate({
        rates,
        fromCurrency: transCurrency,
        toCurrency: functionalCurrency,
        asOfDate: entryDate,
        rateType: 'SPOT',
      });
      const rateMicros = explicitRateMicros > 0 ? explicitRateMicros : (resolved?.rate_micros || 0);
      if (rateMicros <= 0) {
        throw new GuardError(400, 'MISSING_FX_RATE', `No effective FX rate found for ${transCurrency}/${functionalCurrency}.`);
      }

      const rawLines = Array.isArray(body.lines) ? (body.lines as Array<Record<string, unknown>>) : [];
      if (rawLines.length < 2) {
        throw new GuardError(400, 'INVALID_LINES', 'At least 2 balanced journal lines are required.');
      }

      const txId = cleanId(body.id, 'fxj');
      await assertRecordIdFree(env.DB, 'fx_transactions', txId);
      const sourceRef = cleanText(body.source_ref, 80) || txId;
      const built = buildFxTransactionJournalInput({
        business_id: businessId,
        legal_entity_id: entityId,
        branch_id: branchId,
        entry_date: entryDate,
        source_id: txId,
        memo: cleanText(body.memo, 160) || `FX Journal ${sourceRef}`,
        trans_currency: transCurrency,
        rate_micros: rateMicros,
        lines: rawLines.map((l) => ({
          account_code: String(l.account_code || '').trim(),
          trans_debit_minor: Math.trunc(Number(l.trans_debit_minor || 0)),
          trans_credit_minor: Math.trunc(Number(l.trans_credit_minor || 0)),
          line_memo: cleanText(l.line_memo, 120) || undefined,
        })),
        created_by: ctx.uid,
      });

      const posted = await postJournal(env.DB, built.journalInput, `${idempotencyKey}:je`, { coa });

      await runBatch(env.DB, [
        env.DB
          .prepare(
            `UPDATE journal_entries
             SET trans_currency = ?, functional_currency = ?, fx_rate_micros = ?, trans_total_minor = ?
             WHERE id = ? AND business_id = ?`
          )
          .bind(transCurrency, functionalCurrency, rateMicros, built.trans_total_minor, posted.entry.id, businessId),
        env.DB
          .prepare(
            `INSERT INTO fx_transactions (
              id, business_id, legal_entity_id, branch_id, period_ym, tx_date, tx_type, source_ref,
              trans_currency, functional_currency, booked_rate_micros, settled_rate_micros,
              trans_amount_minor, booked_functional_minor, settled_functional_minor, realised_fx_delta_minor,
              journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'FX_JOURNAL', ?, ?, ?, ?, NULL, ?, ?, ?, 0, ?, ?, ?, ?)`
          )
          .bind(
            txId,
            businessId,
            entityId || null,
            branchId,
            periodYmFromDate(entryDate),
            entryDate,
            sourceRef,
            transCurrency,
            functionalCurrency,
            rateMicros,
            built.trans_total_minor,
            built.functional_total_minor,
            built.functional_total_minor,
            posted.entry.id,
            idempotencyKey,
            ctx.uid,
            nowIso
          ),
        buildIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'fx_transactions',
          txId,
          { tx_id: txId, journal_id: posted.entry.id, functional_total_minor: built.functional_total_minor },
          nowIso
        ),
      ]);

      return jsonResponse({
        ok: true,
        tx_id: txId,
        journal_id: posted.entry.id,
        trans_total_minor: built.trans_total_minor,
        functional_total_minor: built.functional_total_minor,
      }, 201);
    });

    router.post('/api/v2/treasury-fx/revalue', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

      const asOfDate = cleanText(body.as_of_date, 16) || new Date().toISOString().slice(0, 10);
      const periodYm = periodYmFromDate(cleanText(body.period_ym, 10) || asOfDate);
      const entityId = cleanText(body.legal_entity_id, 48) || ctx.legal_entity_id || undefined;
      await assertEntityInBusiness(env.DB, businessId, entityId);
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      const functionalCurrency = normalizeCurrencyCode(cleanText(body.functional_currency, 6), 'KES');
      const nowIso = new Date().toISOString();

      const [coa, ratesRes, policiesRes] = await Promise.all([
        ensureBusinessCoa(env.DB, businessId),
        env.DB.prepare('SELECT * FROM fx_rates WHERE business_id = ? LIMIT 100').bind(businessId).all<Record<string, unknown>>(),
        env.DB.prepare('SELECT * FROM fx_policy_rules WHERE business_id = ? LIMIT 20').bind(businessId).all<Record<string, unknown>>(),
      ]);

      const rates = (ratesRes.results || []).map(mapRateRow);
      const policy = resolveEffectiveFxPolicy((policiesRes.results || []).map(mapPolicyRow), asOfDate);
      const coaByCode = new Map(coa.map((c) => [c.account_code, c]));

      const rawPositions = Array.isArray(body.positions) ? (body.positions as Array<Record<string, unknown>>) : [];
      const positions: FxPositionInput[] = [];

      for (const p of rawPositions) {
        const accountCode = String(p.account_code || '').trim();
        const acct = coaByCode.get(accountCode);
        if (!acct || (acct.account_type !== 'ASSET' && acct.account_type !== 'LIABILITY')) {
          throw new GuardError(400, 'INVALID_REVAL_ACCOUNT', `Account ${accountCode} must be an active Asset or Liability.`);
        }
        const cur = normalizeCurrencyCode(String(p.currency || ''), 'USD');
        if (cur === functionalCurrency) continue;

        const explicitClose =
          Number.isInteger(Number(p.closing_rate_micros)) && Number(p.closing_rate_micros) > 0
            ? Math.trunc(Number(p.closing_rate_micros))
            : parseRateToMicros(Number(p.closing_rate || 0));
        const resolvedClose = resolveEffectiveFxRate({
          rates,
          fromCurrency: cur,
          toCurrency: functionalCurrency,
          asOfDate,
          rateType: 'CLOSING',
        });
        const closingRateMicros = explicitClose > 0 ? explicitClose : (resolvedClose?.rate_micros || 0);
        if (closingRateMicros <= 0) {
          throw new GuardError(400, 'MISSING_CLOSING_RATE', `Missing closing FX rate for ${cur}/${functionalCurrency}.`);
        }

        positions.push({
          account_code: accountCode,
          account_type: acct.account_type,
          normal_side: acct.normal_side,
          currency: cur,
          foreign_balance_minor: Math.trunc(Number(p.foreign_balance_minor || 0)),
          carrying_functional_minor: Math.trunc(Number(p.carrying_functional_minor || 0)),
          closing_rate_micros: closingRateMicros,
        });
      }

      if (positions.length === 0) {
        throw new GuardError(400, 'NO_FX_POSITIONS', 'Provide at least one foreign-currency monetary position to revalue.');
      }

      const revalId = cleanId(body.id, 'fxrv');
      await assertRecordIdFree(env.DB, 'fx_revaluations', revalId);
      const reval = buildMonthEndRevaluationJournalInput({
        business_id: businessId,
        legal_entity_id: entityId,
        branch_id: branchId,
        as_of_date: asOfDate,
        source_id: revalId,
        positions,
        unrealised_fx_account_code: policy.unrealised_gain_loss_account_code || '5285',
        created_by: ctx.uid,
      });

      if (!reval.journalInput) {
        return jsonResponse({
          ok: true,
          revaluation_id: null,
          total_unrealised_delta_minor: 0,
          message: 'No unrealised FX revaluation delta detected.',
        });
      }

      const posted = await postJournal(env.DB, reval.journalInput, `${idempotencyKey}:je`, {
        coa,
        allowAdjustingInSoftLock: true,
      });

      const lineStmts: D1Statement[] = reval.computed_lines.map((ln) =>
        env.DB
          .prepare(
            `INSERT INTO fx_revaluation_lines (
              id, revaluation_id, business_id, account_code, currency, closing_rate_micros,
              foreign_balance_minor, carrying_functional_minor, revalued_functional_minor, unrealised_delta_minor
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            cleanId(undefined, 'fxrvl'),
            revalId,
            businessId,
            ln.account_code,
            ln.currency,
            ln.closing_rate_micros,
            ln.foreign_balance_minor,
            ln.carrying_functional_minor,
            ln.revalued_functional_minor,
            ln.unrealised_delta_minor
          )
      );

      const result = {
        revaluation_id: revalId,
        journal_id: posted.entry.id,
        total_unrealised_delta_minor: reval.total_unrealised_delta_minor,
      };

      await runBatch(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fx_revaluations (
              id, business_id, legal_entity_id, branch_id, period_ym, as_of_date, functional_currency,
              total_unrealised_delta_minor, journal_id, status, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED', ?, ?, ?)`
          )
          .bind(
            revalId,
            businessId,
            entityId || null,
            branchId,
            periodYm,
            asOfDate,
            functionalCurrency,
            reval.total_unrealised_delta_minor,
            posted.entry.id,
            idempotencyKey,
            ctx.uid,
            nowIso
          ),
        ...lineStmts,
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'fx_revaluations', revalId, result, nowIso),
      ]);

      return jsonResponse({ ok: true, ...result, lines: reval.computed_lines }, 201);
    });

    router.post('/api/v2/treasury-fx/intercompany', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

      const txDate = cleanText(body.tx_date, 16) || new Date().toISOString().slice(0, 10);
      const periodYm = periodYmFromDate(txDate);
      const sourceEntityId = cleanText(body.source_entity_id, 64);
      const targetEntityId = cleanText(body.target_entity_id, 64);
      if (!sourceEntityId || !targetEntityId) {
        throw new GuardError(400, 'MISSING_ENTITIES', 'source_entity_id and target_entity_id are required.');
      }

      await assertEntityInBusiness(env.DB, businessId, sourceEntityId);
      await assertEntityInBusiness(env.DB, businessId, targetEntityId);
      const sourceBranchId = resolveTenantBranchId(ctx, body.source_branch_id);
      const targetBranchId = resolveTenantBranchId(ctx, body.target_branch_id);
      const txKind = (cleanText(body.tx_kind, 32)?.toUpperCase() as IntercompanyTxKind) || 'FUND_TRANSFER';
      const description = cleanText(body.description, 180) || 'Intercompany transaction';
      const transCurrency = normalizeCurrencyCode(cleanText(body.trans_currency, 6), 'KES');
      const transAmountMinor = Math.trunc(Number(body.trans_amount_minor || 0));
      const postElimination = body.post_elimination !== false;
      const nowIso = new Date().toISOString();

      const [coa, ratesRes, policiesRes, orgRow] = await Promise.all([
        ensureBusinessCoa(env.DB, businessId),
        env.DB.prepare('SELECT * FROM fx_rates WHERE business_id = ? LIMIT 100').bind(businessId).all<Record<string, unknown>>(),
        env.DB.prepare('SELECT * FROM fx_policy_rules WHERE business_id = ? LIMIT 20').bind(businessId).all<Record<string, unknown>>(),
        env.DB.prepare('SELECT organisation_id FROM businesses WHERE id = ? LIMIT 1').bind(businessId).first<{ organisation_id: string }>(),
      ]);

      const rates = (ratesRes.results || []).map(mapRateRow);
      const policy = resolveEffectiveFxPolicy((policiesRes.results || []).map(mapPolicyRow), txDate);

      const explicitMicros =
        Number.isInteger(Number(body.fx_rate_micros)) && Number(body.fx_rate_micros) > 0
          ? Math.trunc(Number(body.fx_rate_micros))
          : parseRateToMicros(Number(body.fx_rate || 0));
      const resolvedRate = resolveEffectiveFxRate({
        rates,
        fromCurrency: transCurrency,
        toCurrency: 'KES',
        asOfDate: txDate,
        rateType: 'SPOT',
      });
      const rateMicros = explicitMicros > 0 ? explicitMicros : (resolvedRate?.rate_micros || 0);
      if (rateMicros <= 0) {
        throw new GuardError(400, 'MISSING_FX_RATE', `Missing effective FX rate for ${transCurrency}/KES.`);
      }

      const icId = cleanId(body.id, 'ic');
      await assertRecordIdFree(env.DB, 'intercompany_transactions', icId);
      const built = buildIntercompanyJournals({
        business_id: businessId,
        source_entity_id: sourceEntityId,
        target_entity_id: targetEntityId,
        source_branch_id: sourceBranchId,
        target_branch_id: targetBranchId,
        entry_date: txDate,
        source_id: icId,
        tx_kind: txKind,
        description,
        trans_currency: transCurrency,
        fx_rate_micros: rateMicros,
        trans_amount_minor: transAmountMinor,
        due_from_account_code: policy.intercompany_due_from_account_code || '1195',
        due_to_account_code: policy.intercompany_due_to_account_code || '2195',
        created_by: ctx.uid,
      });

      const srcPosted = await postJournal(env.DB, built.sourceJournal, `${idempotencyKey}:src`, { coa });
      const mirPosted = await postJournal(env.DB, built.mirrorJournal, `${idempotencyKey}:mir`, { coa });
      let elimJournalId: string | null = null;
      if (postElimination) {
        const elmPosted = await postJournal(env.DB, built.eliminationJournal, `${idempotencyKey}:elim`, {
          coa,
          allowAdjustingInSoftLock: true,
        });
        elimJournalId = elmPosted.entry.id;
      }

      const result = {
        id: icId,
        functional_amount_minor: built.functional_amount_minor,
        source_journal_id: srcPosted.entry.id,
        mirror_journal_id: mirPosted.entry.id,
        elimination_journal_id: elimJournalId,
        status: elimJournalId ? 'ELIMINATED' : 'MIRROR_POSTED',
      };

      await runBatch(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO intercompany_transactions (
              id, business_id, organisation_id, period_ym, tx_date,
              source_entity_id, target_entity_id, source_branch_id, target_branch_id,
              tx_kind, description, trans_currency, fx_rate_micros, trans_amount_minor, functional_amount_minor,
              source_journal_id, mirror_journal_id, elimination_journal_id, status,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            icId,
            businessId,
            orgRow?.organisation_id || ctx.organisation_id || null,
            periodYm,
            txDate,
            sourceEntityId,
            targetEntityId,
            sourceBranchId,
            targetBranchId,
            txKind,
            description,
            transCurrency,
            rateMicros,
            transAmountMinor,
            built.functional_amount_minor,
            srcPosted.entry.id,
            mirPosted.entry.id,
            elimJournalId,
            result.status,
            idempotencyKey,
            ctx.uid,
            nowIso,
            nowIso
          ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'intercompany_transactions', icId, result, nowIso),
      ]);

      return jsonResponse({ ok: true, intercompany: result }, 201);
    });

    router.get('/api/v2/treasury-fx/consolidated', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = periodYmFromDate(url.searchParams.get('period_ym') || undefined);
      const coa = await ensureBusinessCoa(env.DB, businessId);

      const [entitiesRes, branchesRes, ratesRes, entityBalancesRes, icElimRes] = await Promise.all([
        env.DB
          .prepare(
            `SELECT id, organisation_id, business_id, legal_name, functional_currency, presentation_currency,
                    ownership_bps, parent_entity_id, minority_interest_account_code, translation_reserve_account_code,
                    is_consolidated, is_default
             FROM legal_entities
             WHERE business_id = ?
             ORDER BY is_default DESC, legal_name ASC
             LIMIT 30`
          )
          .bind(businessId)
          .all<Record<string, unknown>>(),
        env.DB
          .prepare('SELECT id, legal_entity_id FROM branches WHERE business_id = ? AND active = 1 LIMIT 50')
          .bind(businessId)
          .all<{ id: string; legal_entity_id: string }>(),
        env.DB
          .prepare('SELECT * FROM fx_rates WHERE business_id = ? LIMIT 100')
          .bind(businessId)
          .all<Record<string, unknown>>(),
        env.DB
          .prepare(
            `SELECT COALESCE(NULLIF(je.legal_entity_id, ''), '__DEFAULT__') AS entity_id,
                    jl.period_ym,
                    jl.account_code,
                    COALESCE(SUM(CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN COALESCE(jl.debit_minor, 0) ELSE CAST(ROUND(COALESCE(jl.debit_kes, 0) * 100) AS INTEGER) END), 0) AS debit_total_minor,
                    COALESCE(SUM(CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN COALESCE(jl.credit_minor, 0) ELSE CAST(ROUND(COALESCE(jl.credit_kes, 0) * 100) AS INTEGER) END), 0) AS credit_total_minor
             FROM journal_lines jl
             JOIN journal_entries je ON je.id = jl.journal_id AND je.business_id = jl.business_id
             WHERE jl.business_id = ? AND jl.period_ym <= ?
             GROUP BY COALESCE(NULLIF(je.legal_entity_id, ''), '__DEFAULT__'), jl.period_ym, jl.account_code
             LIMIT 1000`
          )
          .bind(businessId, periodYm)
          .all<{
            entity_id: string;
            period_ym: string;
            account_code: string;
            debit_total_minor: number;
            credit_total_minor: number;
          }>(),
        env.DB
          .prepare(
            `SELECT COALESCE(SUM(functional_amount_minor), 0) AS total_elim
             FROM intercompany_transactions
             WHERE business_id = ? AND period_ym <= ? AND status = 'ELIMINATED'`
          )
          .bind(businessId, periodYm)
          .first<{ total_elim: number }>(),
      ]);

      const entities = (entitiesRes.results || []).map(mapEntityRow);
      const defaultEntity = entities.find((e) => e.is_default) || entities[0] || {
        id: `ent_${businessId}`,
        organisation_id: ctx.organisation_id || `org_${businessId}`,
        business_id: businessId,
        legal_name: 'Primary Legal Entity',
        functional_currency: 'KES',
        presentation_currency: 'KES',
        ownership_bps: 10_000,
        parent_entity_id: null,
        minority_interest_account_code: '3050',
        translation_reserve_account_code: '3060',
        is_consolidated: true,
        is_default: true,
      };
      if (entities.length === 0) entities.push(defaultEntity);

      const presCurrency =
        normalizeCurrencyCode(url.searchParams.get('presentation_currency'), '') ||
        defaultEntity.presentation_currency ||
        'KES';

      const branchesByEntity = new Map<string, string[]>();
      for (const b of branchesRes.results || []) {
        const eid = b.legal_entity_id || defaultEntity.id;
        const arr = branchesByEntity.get(eid) || [];
        arr.push(b.id);
        branchesByEntity.set(eid, arr);
      }

      const balByEntity = new Map<string, EntityLedgerSlice['balances']>();
      for (const row of entityBalancesRes.results || []) {
        const eid = row.entity_id === '__DEFAULT__' ? defaultEntity.id : row.entity_id;
        const arr = balByEntity.get(eid) || [];
        const d = Math.trunc(Number(row.debit_total_minor || 0));
        const c = Math.trunc(Number(row.credit_total_minor || 0));
        arr.push({
          account_code: row.account_code,
          period_ym: row.period_ym,
          debit_total_minor: d,
          credit_total_minor: c,
          net_balance_minor: d - c,
        });
        balByEntity.set(eid, arr);
      }

      const slices: EntityLedgerSlice[] = entities.map((entity) => ({
        entity,
        branch_ids: branchesByEntity.get(entity.id) || ['main'],
        balances: balByEntity.get(entity.id) || [],
      }));

      const consolidated = buildConsolidatedStatements({
        periodYm,
        presentationCurrency: presCurrency,
        coa,
        entitySlices: slices,
        rates: (ratesRes.results || []).map(mapRateRow),
        intercompanyEliminatedTotalMinor: Math.trunc(Number(icElimRes?.total_elim || 0)),
      });

      return jsonResponse({ ok: true, consolidated });
    });

    router.post('/api/v2/treasury-fx/treasury/accounts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

      const acctId = cleanId(body.id, 'trac');
      await assertRecordIdFree(env.DB, 'treasury_accounts', acctId, businessId);
      const accountName = cleanText(body.account_name, 120);
      if (!accountName) {
        throw new GuardError(400, 'MISSING_ACCOUNT_NAME', 'account_name is required.');
      }

      const accountCode = cleanText(body.account_code, 16) || '1030';
      const accountKind = (cleanText(body.account_kind, 16)?.toUpperCase() as TreasuryAccountRecord['account_kind']) || 'BANK';
      const currency = normalizeCurrencyCode(cleanText(body.currency, 6), 'KES');
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      const entityId = cleanText(body.legal_entity_id, 48) || ctx.legal_entity_id || null;
      await assertEntityInBusiness(env.DB, businessId, entityId);
      const currentBalanceMinor = Math.trunc(Number(body.current_balance_minor || 0));
      const availableBalanceMinor =
        body.available_balance_minor !== undefined
          ? Math.trunc(Number(body.available_balance_minor || 0))
          : currentBalanceMinor;
      const verificationStatus: VerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();

      const result = {
        id: acctId,
        account_name: accountName,
        account_code: accountCode,
        account_kind: accountKind,
        currency,
        current_balance_minor: currentBalanceMinor,
        available_balance_minor: availableBalanceMinor,
      };

      await runBatch(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO treasury_accounts (
              id, business_id, legal_entity_id, branch_id, account_code, account_name,
              institution_name, account_number_masked, account_kind, currency,
              opening_balance_minor, current_balance_minor, available_balance_minor,
              is_primary, active, verification_status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              account_name = excluded.account_name,
              institution_name = excluded.institution_name,
              current_balance_minor = excluded.current_balance_minor,
              available_balance_minor = excluded.available_balance_minor,
              verification_status = excluded.verification_status,
              updated_at = excluded.updated_at
            WHERE treasury_accounts.business_id = excluded.business_id`
          )
          .bind(
            acctId,
            businessId,
            entityId,
            branchId,
            accountCode,
            accountName,
            cleanText(body.institution_name, 100),
            cleanText(body.account_number_masked, 32),
            accountKind,
            currency,
            currentBalanceMinor,
            currentBalanceMinor,
            availableBalanceMinor,
            body.is_primary ? 1 : 0,
            verificationStatus,
            nowIso,
            nowIso
          ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'treasury_accounts', acctId, result, nowIso),
      ]);

      return jsonResponse({ ok: true, account: result }, 201);
    });

    router.post('/api/v2/treasury-fx/treasury/liquidity-items', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, idempotent_replay: true, ...replay });

      const itemId = cleanId(body.id, 'trliq');
      await assertRecordIdFree(env.DB, 'treasury_liquidity_items', itemId);
      const liquidityEntityId = cleanText(body.legal_entity_id, 48) || ctx.legal_entity_id || null;
      await assertEntityInBusiness(env.DB, businessId, liquidityEntityId);
      const liquidityBranchId = resolveTenantBranchId(ctx, body.branch_id);
      const liquidityAccountId = cleanText(body.treasury_account_id, 48);
      await assertTreasuryAccountInBusiness(env.DB, businessId, liquidityAccountId);
      const direction = body.direction === 'OUTFLOW' ? 'OUTFLOW' : 'INFLOW';
      const category = cleanText(body.category, 32)?.toUpperCase() || 'OTHER';
      const counterpartyName = cleanText(body.counterparty_name, 120) || 'Scheduled Item';
      const dueDate = cleanText(body.due_date, 16) || new Date().toISOString().slice(0, 10);
      const currency = normalizeCurrencyCode(cleanText(body.currency, 6), 'KES');
      const amountMinor = Math.max(0, Math.trunc(Number(body.amount_minor || 0)));
      const nowIso = new Date().toISOString();

      const ratesRes = await env.DB
        .prepare('SELECT * FROM fx_rates WHERE business_id = ? LIMIT 100')
        .bind(businessId)
        .all<Record<string, unknown>>();
      const rates = (ratesRes.results || []).map(mapRateRow);
      const explicitMicros =
        Number.isInteger(Number(body.fx_rate_micros)) && Number(body.fx_rate_micros) > 0
          ? Math.trunc(Number(body.fx_rate_micros))
          : parseRateToMicros(Number(body.fx_rate || 0));
      const resolved = resolveEffectiveFxRate({
        rates,
        fromCurrency: currency,
        toCurrency: 'KES',
        asOfDate: dueDate,
        rateType: 'SPOT',
      });
      const rateMicros = explicitMicros > 0 ? explicitMicros : (resolved?.rate_micros || RATE_MICROS_SCALE);
      const functionalAmountMinor = convertMinorByMicros(amountMinor, rateMicros);

      const result = {
        id: itemId,
        direction,
        category,
        counterparty_name: counterpartyName,
        due_date: dueDate,
        currency,
        amount_minor: amountMinor,
        functional_amount_minor: functionalAmountMinor,
      };

      await runBatch(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO treasury_liquidity_items (
              id, business_id, legal_entity_id, branch_id, treasury_account_id,
              direction, category, counterparty_name, due_date, currency,
              fx_rate_micros, amount_minor, functional_amount_minor, status,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PLANNED', ?, ?, ?, ?)`
          )
          .bind(
            itemId,
            businessId,
            liquidityEntityId,
            liquidityBranchId,
            liquidityAccountId,
            direction,
            category,
            counterpartyName,
            dueDate,
            currency,
            rateMicros,
            amountMinor,
            functionalAmountMinor,
            idempotencyKey,
            ctx.uid,
            nowIso,
            nowIso
          ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'treasury_liquidity_items', itemId, result, nowIso),
      ]);

      return jsonResponse({ ok: true, item: result }, 201);
    });
  },
};
