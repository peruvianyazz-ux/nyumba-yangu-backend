import {
  buildAdjustingJournalInput,
  buildInterBranchJournalInputs,
  buildJournalFromRecurringTemplate,
  buildReversalPostingInput,
  buildSuspenseClearJournalInput,
  buildSuspenseJournalInput,
  computeAccountBalanceDrift,
  computeNextRecurringRunDate,
  INTER_BRANCH_DUE_FROM_CODE,
  INTER_BRANCH_DUE_TO_CODE,
  JournalPostingError,
  makeJournalId,
  prepareJournalPosting,
  seedExtendedAccountingCoa,
  SUSPENSE_CLEARING_CODE,
  type AccountingPeriodRecord,
  type AccountingPeriodStatus,
  type AggregatedLineBalanceRow,
  type CoaAccountPostable,
  type GlIntegrityReport,
  type JournalEntryKind,
  type PostingJournalInput,
  type PostingLineInput,
  type RecurringCadence,
  type RecurringJournalTemplateRecord,
  type StoredAccountBalanceRow,
  type StoredJournalHeaderRow,
  type StoredJournalLineRow,
  type ValidatedJournalPosting,
} from '../../../src/shared/accounting/posting.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import { kesToMinor, minorToKes } from '../../../src/shared/migration/normalizeVendorState.ts';
import type {
  CoaAccount,
  ErpCurrencyCode,
  ErpJournalSourceType,
  JournalEntryRecord,
} from '../../../src/shared/types.ts';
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
import {
  loadBusinessCoaWithRoles,
} from './coa.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import type { WorkerModule } from '../registry.ts';
import { enqueueAnalyticsAggregateJob } from '../analytics/aggregateJob.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

const MAX_D1_BATCH_STATEMENTS = 100;
const IDEMPOTENCY_TTL_SEC = 86_400;

async function executeD1Batches(
  db: Env['DB'],
  statements: D1Statement[]
): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += MAX_D1_BATCH_STATEMENTS) {
    const chunk = statements.slice(i, i + MAX_D1_BATCH_STATEMENTS);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const stmt of chunk) {
        await stmt.run();
      }
    }
  }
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

function assertBranchBelongsToBusiness(
  ctx: BusinessContext,
  branchId: string | undefined
): string {
  return resolveTenantBranchId(ctx, branchId);
}

function extractIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const bodyKey =
    typeof body.idempotency_key === 'string'
      ? body.idempotency_key.trim().slice(0, 128)
      : '';
  return bodyKey;
}

function rethrowAsGuardError(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof JournalPostingError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

export async function ensureBusinessCoa(
  db: Env['DB'],
  businessId: string
): Promise<CoaAccountPostable[]> {
  const { coa } = await loadBusinessCoaWithRoles(db, businessId);
  return coa;
}

export function buildPostingD1Statements(
  db: Env['DB'],
  validated: ValidatedJournalPosting,
  opts?: { recordSyncIdempotency?: boolean }
): D1Statement[] {
  const { entry, lines } = validated;
  const stmts: D1Statement[] = [
    db
      .prepare(
        `INSERT INTO journal_entries (
          id, business_id, legal_entity_id, branch_id, entry_date, period_ym,
          source_type, source_id, memo, currency, fx_rate,
          total_debit_kes, total_credit_kes, total_debit_minor, total_credit_minor,
          idempotency_key, entry_kind, reversed_journal_id, reversal_reason,
          is_suspense, parent_journal_id, template_id, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        entry.id,
        entry.business_id,
        entry.legal_entity_id || null,
        entry.branch_id || 'main',
        entry.entry_date,
        entry.period_ym,
        entry.source_type,
        entry.source_id || null,
        entry.memo,
        entry.currency || 'KES',
        entry.fx_rate || 1,
        entry.total_debit_kes,
        entry.total_credit_kes,
        validated.total_debit_minor,
        validated.total_credit_minor,
        validated.idempotency_key,
        validated.entry_kind,
        validated.reversed_journal_id || null,
        validated.reversal_reason || null,
        validated.is_suspense ? 1 : 0,
        validated.parent_journal_id || null,
        validated.template_id || null,
        entry.created_by || null,
        entry.created_at
      ),
  ];

  for (const ln of lines) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO journal_lines (
            id, journal_id, business_id, period_ym, branch_id, account_code,
            debit_kes, credit_kes, debit_minor, credit_minor, line_memo, dimension_tag
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          ln.line_id,
          entry.id,
          entry.business_id,
          entry.period_ym,
          ln.branch_id,
          ln.account_code,
          ln.debit_kes,
          ln.credit_kes,
          ln.debit_minor,
          ln.credit_minor,
          ln.line_memo || null,
          ln.dimension_tag || null
        )
    );

    stmts.push(
      db
        .prepare(
          `INSERT INTO account_balances (
            business_id, account_code, period_ym,
            debit_total, credit_total, net_balance,
            debit_total_minor, credit_total_minor, net_balance_minor, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, account_code, period_ym) DO UPDATE SET
            debit_total = ROUND(debit_total + excluded.debit_total, 2),
            credit_total = ROUND(credit_total + excluded.credit_total, 2),
            net_balance = ROUND(net_balance + excluded.net_balance, 2),
            debit_total_minor = (
              CASE
                WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                THEN COALESCE(debit_total_minor, 0)
                ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER)
              END
            ) + excluded.debit_total_minor,
            credit_total_minor = (
              CASE
                WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                THEN COALESCE(credit_total_minor, 0)
                ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER)
              END
            ) + excluded.credit_total_minor,
            net_balance_minor = (
              CASE
                WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                THEN COALESCE(net_balance_minor, 0)
                ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER)
              END
            ) + excluded.net_balance_minor,
            updated_at = excluded.updated_at`
        )
        .bind(
          entry.business_id,
          ln.account_code,
          entry.period_ym,
          ln.debit_kes,
          ln.credit_kes,
          ln.net_delta_kes,
          ln.debit_minor,
          ln.credit_minor,
          ln.net_delta_minor,
          entry.created_at
        )
    );
  }

  if (opts?.recordSyncIdempotency !== false) {
    const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO sync_idempotency (
            business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
          ) VALUES (?, ?, 'journal_entries', ?, 'applied', ?, ?, ?)`
        )
        .bind(
          entry.business_id,
          validated.idempotency_key,
          entry.id,
          JSON.stringify({ journal_id: entry.id, source_type: entry.source_type, source_id: entry.source_id }),
          entry.created_at,
          expiresAt
        )
    );
  }

  return stmts;
}

function assertAccountingPeriodRowOpen(
  row: Pick<AccountingPeriodRecord, 'period_ym' | 'status'> | null,
  cleanPeriod: string,
  opts?: { allowAdjustingInSoftLock?: boolean; entryKind?: JournalEntryKind }
): void {
  if (!row || row.period_ym !== cleanPeriod) return;
  if (row.status === 'LOCKED') {
    throw new GuardError(
      423,
      'PERIOD_LOCKED',
      \`Accounting period \${cleanPeriod} is LOCKED and rejects new postings.\`
    );
  }
  if (
    row.status === 'SOFT_LOCKED' &&
    !(
      opts?.allowAdjustingInSoftLock &&
      (opts.entryKind === 'ADJUSTING' || opts.entryKind === 'REVERSAL')
    )
  ) {
    throw new GuardError(
      423,
      'PERIOD_LOCKED',
      \`Accounting period \${cleanPeriod} is SOFT_LOCKED; only authorized adjusting or reversal entries may post.\`
    );
  }
}

export async function assertAccountingPeriodOpen(
  db: Env['DB'],
  businessId: string,
  periodYm: string,
  opts?: { allowAdjustingInSoftLock?: boolean; entryKind?: JournalEntryKind }
): Promise<void> {
  const cleanPeriod = String(periodYm || '').trim();
  if (!/^\d{4}-\d{2}$/.test(cleanPeriod)) {
    throw new GuardError(400, 'INVALID_PERIOD', \`Invalid accounting period '\${periodYm}'.\`);
  }
  let row: AccountingPeriodRecord | null = null;
  try {
    row = await db
      .prepare(
        \`SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
         FROM accounting_periods
         WHERE business_id = ? AND period_ym = ?
         LIMIT 1\`
      )
      .bind(businessId, cleanPeriod)
      .first<AccountingPeriodRecord>();
  } catch {
    return;
  }
  assertAccountingPeriodRowOpen(row, cleanPeriod, opts);
}

export async function createAccountingPeriodGuard(
  db: Env['DB'],
  businessId: string,
  periodYms: string[],
  opts?: { allowAdjustingInSoftLock?: boolean; entryKind?: JournalEntryKind }
): Promise<{ assertOpen(periodYm: string): Promise<void> }> {
  const uniquePeriods = [...new Set(
    periodYms
      .map((period) => String(period || '').trim())
      .filter((period) => /^\d{4}-\d{2}$/.test(period))
  )];
  const statusByPeriod = new Map<string, Pick<AccountingPeriodRecord, 'period_ym' | 'status'>>();
  const fallbackPeriods = new Set<string>();

  for (let offset = 0; offset < uniquePeriods.length; offset += 80) {
    const chunk = uniquePeriods.slice(offset, offset + 80);
    try {
      const placeholders = chunk.map(() => '?').join(', ');
      const result = await db
        .prepare(
          \`SELECT period_ym, status FROM accounting_periods
           WHERE business_id = ? AND period_ym IN (\${placeholders})\`
        )
        .bind(businessId, ...chunk)
        .all<Pick<AccountingPeriodRecord, 'period_ym' | 'status'>>();
      for (const row of result.results || []) {
        statusByPeriod.set(row.period_ym, row);
      }
    } catch {
      // Preserve the existing fail-open single-period check for this chunk only.
      for (const period of chunk) fallbackPeriods.add(period);
    }
  }

  return {
    async assertOpen(periodYm: string): Promise<void> {
      const cleanPeriod = String(periodYm || '').trim();
      if (!/^\d{4}-\d{2}$/.test(cleanPeriod)) {
        throw new GuardError(400, 'INVALID_PERIOD', \`Invalid accounting period '\${periodYm}'.\`);
      }
      if (fallbackPeriods.has(cleanPeriod) || !uniquePeriods.includes(cleanPeriod)) {
        await assertAccountingPeriodOpen(db, businessId, cleanPeriod, opts);
        return;
      }
      assertAccountingPeriodRowOpen(statusByPeriod.get(cleanPeriod) || null, cleanPeriod, opts);
    },
  };
}

export async function findExistingJournalId(
  db: Env['DB'],
  entry: Pick<JournalEntryRecord, 'id' | 'business_id' | 'source_type' | 'source_id'> & {
    idempotency_key?: string;
  }
): Promise<string | null> {
  const idemKey = entry.idempotency_key || entry.id;
  if (entry.source_id && entry.source_type !== 'MANUAL') {
    try {
      const row = await db
        .prepare(
          `SELECT id FROM journal_entries
           WHERE business_id = ?
             AND (id = ? OR idempotency_key = ? OR (source_type = ? AND source_id = ?))
           LIMIT 1`
        )
        .bind(entry.business_id, entry.id, idemKey, entry.source_type, entry.source_id)
        .first<{ id: string }>();
      if (row?.id) return row.id;
    } catch {
      const row = await db
        .prepare(
          `SELECT id FROM journal_entries
           WHERE business_id = ? AND (id = ? OR (source_type = ? AND source_id = ?))
           LIMIT 1`
        )
        .bind(entry.business_id, entry.id, entry.source_type, entry.source_id)
        .first<{ id: string }>()
        .catch(() => null);
      if (row?.id) return row.id;
    }
    return null;
  }
  try {
    const row = await db
      .prepare(
        `SELECT id FROM journal_entries
         WHERE business_id = ? AND (id = ? OR idempotency_key = ?)
         LIMIT 1`
      )
      .bind(entry.business_id, entry.id, idemKey)
      .first<{ id: string }>();
    return row?.id ?? null;
  } catch {
    const row = await db
      .prepare(
        `SELECT id FROM journal_entries
         WHERE business_id = ? AND id = ?
         LIMIT 1`
      )
      .bind(entry.business_id, entry.id)
      .first<{ id: string }>()
      .catch(() => null);
    return row?.id ?? null;
  }
}

export async function findExistingJournalIds(
  db: Env['DB'],
  entries: Array<
    Pick<JournalEntryRecord, 'id' | 'business_id' | 'source_type' | 'source_id'> & {
      idempotency_key?: string;
    }
  >
): Promise<Set<string>> {
  const found = new Set<string>();
  const groups = new Map<string, typeof entries>();

  for (const entry of entries) {
    const sourceType =
      entry.source_id && entry.source_type !== 'MANUAL' ? entry.source_type : '';
    const key = `${entry.business_id}\u0000${sourceType}`;
    const group = groups.get(key) || [];
    group.push(entry);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    for (let offset = 0; offset < group.length; offset += 25) {
      const chunk = group.slice(offset, offset + 25);
      const businessId = chunk[0].business_id;
      const ids = [...new Set(chunk.map((entry) => entry.id))];
      const idempotencyKeys = [...new Set(
        chunk.map((entry) => entry.idempotency_key || entry.id)
      )];
      const sourceType =
        chunk[0].source_id && chunk[0].source_type !== 'MANUAL'
          ? chunk[0].source_type
          : '';
      const sourceIds = sourceType
        ? [...new Set(
            chunk
              .filter((entry) => entry.source_id && entry.source_type === sourceType)
              .map((entry) => entry.source_id as string)
          )]
        : [];
      const idClause = `id IN (${ids.map(() => '?').join(', ')})`;
      const idempotencyClause = `idempotency_key IN (${idempotencyKeys.map(() => '?').join(', ')})`;
      const sourceClause = sourceType
        ? ` OR (source_type = ? AND source_id IN (${sourceIds.map(() => '?').join(', ')}))`
        : '';
      const selectColumns = sourceType
        ? 'id, idempotency_key, source_type, source_id'
        : 'id, idempotency_key';
      type ExistingJournalLookupRow = {
        id: string;
        idempotency_key?: string | null;
        source_type?: string | null;
        source_id?: string | null;
      };
      let rows: ExistingJournalLookupRow[] = [];

      try {
        const result = await db
          .prepare(
            `SELECT ${selectColumns} FROM journal_entries
             WHERE business_id = ? AND (${idClause} OR ${idempotencyClause}${sourceClause})`
          )
          .bind(
            businessId,
            ...ids,
            ...idempotencyKeys,
            ...(sourceType ? [sourceType, ...sourceIds] : [])
          )
          .all<ExistingJournalLookupRow>();
        rows = result.results || [];
      } catch {
        try {
          const fallbackColumns = sourceType ? 'id, source_type, source_id' : 'id';
          const fallbackSourceClause = sourceType
            ? ` OR (source_type = ? AND source_id IN (${sourceIds.map(() => '?').join(', ')}))`
            : '';
          const result = await db
            .prepare(
              `SELECT ${fallbackColumns} FROM journal_entries
               WHERE business_id = ? AND (${idClause}${fallbackSourceClause})`
            )
            .bind(
              businessId,
              ...ids,
              ...(sourceType ? [sourceType, ...sourceIds] : [])
            )
            .all<ExistingJournalLookupRow>();
          rows = result.results || [];
        } catch {
          // Match findExistingJournalId's legacy behavior: unavailable lookup
          // columns/tables do not block the underlying posting attempt.
          continue;
        }
      }

      for (const entry of chunk) {
        const idemKey = entry.idempotency_key || entry.id;
        if (
          rows.some(
            (row) =>
              row.id === entry.id ||
              row.idempotency_key === idemKey ||
              Boolean(
                entry.source_id &&
                  entry.source_type !== 'MANUAL' &&
                  row.source_type === entry.source_type &&
                  row.source_id === entry.source_id
              )
          )
        ) {
          found.add(entry.id);
        }
      }
    }
  }

  return found;
}

export function prepareBalancedJournalRecordStatements(
  db: Env['DB'],
  entry: JournalEntryRecord & { idempotency_key?: string; entry_kind?: JournalEntryKind },
  coaOrMap:
    | readonly Pick<CoaAccount, 'account_code' | 'normal_side'>[]
    | Map<string, Pick<CoaAccount, 'account_code' | 'normal_side'>>
): {
  statements: D1Statement[];
  total_debit_minor: number;
  total_credit_minor: number;
  period_ym: string;
} {
  const coaByCode =
    coaOrMap instanceof Map
      ? coaOrMap
      : new Map(coaOrMap.map((c) => [String(c.account_code).trim(), c]));

  const rawLines = Array.isArray(entry.lines) ? entry.lines : [];
  const normalized: Array<{
    account_code: string;
    branch_id: string;
    debit_minor: number;
    credit_minor: number;
    debit_kes: number;
    credit_kes: number;
    net_delta_minor: number;
    net_delta_kes: number;
    line_memo: string | null;
    dimension_tag: string | null;
  }> = [];

  const defaultBranch = String(entry.branch_id || 'main').trim() || 'main';
  let totalDebitMinor = 0;
  let totalCreditMinor = 0;

  for (const raw of rawLines) {
    const accountCode = String(raw.account_code || '').trim();
    if (!accountCode) continue;
    const rawAny = raw as unknown as Record<string, unknown>;
    const debitMinor =
      typeof rawAny.debit_minor === 'number' && Number.isInteger(rawAny.debit_minor)
        ? Number(rawAny.debit_minor)
        : kesToMinor(Number(raw.debit_kes || 0));
    const creditMinor =
      typeof rawAny.credit_minor === 'number' && Number.isInteger(rawAny.credit_minor)
        ? Number(rawAny.credit_minor)
        : kesToMinor(Number(raw.credit_kes || 0));

    if (!Number.isFinite(debitMinor) || !Number.isFinite(creditMinor) || debitMinor < 0 || creditMinor < 0) {
      throw new JournalPostingError(
        'UNBALANCED_JOURNAL',
        `Invalid negative or non-finite amount on account '${accountCode}'.`,
        400
      );
    }
    if (debitMinor === 0 && creditMinor === 0) continue;
    if (debitMinor > 0 && creditMinor > 0) {
      throw new JournalPostingError(
        'UNBALANCED_JOURNAL',
        `Line for account '${accountCode}' cannot have both non-zero debit and credit.`,
        400
      );
    }

    const acct = coaByCode.get(accountCode);
    const debitNormal = acct ? acct.normal_side === 'DEBIT' : true;
    const netDeltaMinor = debitNormal ? debitMinor - creditMinor : creditMinor - debitMinor;
    const lineBranch =
      typeof rawAny.branch_id === 'string' && rawAny.branch_id.trim()
        ? rawAny.branch_id.trim()
        : defaultBranch;

    totalDebitMinor += debitMinor;
    totalCreditMinor += creditMinor;

    normalized.push({
      account_code: accountCode,
      branch_id: lineBranch,
      debit_minor: debitMinor,
      credit_minor: creditMinor,
      debit_kes: minorToKes(debitMinor),
      credit_kes: minorToKes(creditMinor),
      net_delta_minor: netDeltaMinor,
      net_delta_kes: minorToKes(netDeltaMinor),
      line_memo: raw.line_memo ? String(raw.line_memo).slice(0, 140) : null,
      dimension_tag: raw.dimension_tag ? String(raw.dimension_tag).slice(0, 80) : null,
    });
  }

  if (normalized.length < 2) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Double-entry journal requires at least two non-zero lines.',
      400
    );
  }
  if (totalDebitMinor <= 0 || totalDebitMinor !== totalCreditMinor) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      `Unbalanced journal entry: debits (${totalDebitMinor} minor) != credits (${totalCreditMinor} minor).`,
      400
    );
  }

  const periodYm = entry.period_ym || periodYmFromDate(entry.entry_date);
  const totalDebitKes = minorToKes(totalDebitMinor);
  const totalCreditKes = minorToKes(totalCreditMinor);
  const idempotencyKey = entry.idempotency_key || entry.id;
  const entryKind: JournalEntryKind = entry.entry_kind || 'STANDARD';

  const stmts: D1Statement[] = [
    db
      .prepare(
        `INSERT OR IGNORE INTO journal_entries (
          id, business_id, legal_entity_id, branch_id, entry_date, period_ym,
          source_type, source_id, memo, currency, fx_rate,
          total_debit_kes, total_credit_kes, total_debit_minor, total_credit_minor,
          idempotency_key, entry_kind, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        entry.id,
        entry.business_id,
        entry.legal_entity_id || null,
        defaultBranch,
        entry.entry_date,
        periodYm,
        entry.source_type,
        entry.source_id || null,
        entry.memo,
        entry.currency || 'KES',
        entry.fx_rate || 1,
        totalDebitKes,
        totalCreditKes,
        totalDebitMinor,
        totalCreditMinor,
        idempotencyKey,
        entryKind,
        entry.created_by || null,
        entry.created_at
      ),
  ];

  for (let i = 0; i < normalized.length; i += 1) {
    const ln = normalized[i];
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO journal_lines (
            id, journal_id, business_id, period_ym, branch_id, account_code,
            debit_kes, credit_kes, debit_minor, credit_minor, line_memo, dimension_tag
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          `${entry.id}_l${i + 1}`,
          entry.id,
          entry.business_id,
          periodYm,
          ln.branch_id,
          ln.account_code,
          ln.debit_kes,
          ln.credit_kes,
          ln.debit_minor,
          ln.credit_minor,
          ln.line_memo,
          ln.dimension_tag
        )
    );
    stmts.push(
      db
        .prepare(
          `INSERT INTO account_balances (
            business_id, account_code, period_ym,
            debit_total, credit_total, net_balance,
            debit_total_minor, credit_total_minor, net_balance_minor, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, account_code, period_ym) DO UPDATE SET
            debit_total = ROUND(debit_total + excluded.debit_total, 2),
            credit_total = ROUND(credit_total + excluded.credit_total, 2),
            net_balance = ROUND(net_balance + excluded.net_balance, 2),
            debit_total_minor = (
              CASE
                WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                THEN COALESCE(debit_total_minor, 0)
                ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER)
              END
            ) + excluded.debit_total_minor,
            credit_total_minor = (
              CASE
                WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                THEN COALESCE(credit_total_minor, 0)
                ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER)
              END
            ) + excluded.credit_total_minor,
            net_balance_minor = (
              CASE
                WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                THEN COALESCE(net_balance_minor, 0)
                ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER)
              END
            ) + excluded.net_balance_minor,
            updated_at = excluded.updated_at`
        )
        .bind(
          entry.business_id,
          ln.account_code,
          periodYm,
          ln.debit_kes,
          ln.credit_kes,
          ln.net_delta_kes,
          ln.debit_minor,
          ln.credit_minor,
          ln.net_delta_minor,
          entry.created_at
        )
    );
  }

  return {
    statements: stmts,
    total_debit_minor: totalDebitMinor,
    total_credit_minor: totalCreditMinor,
    period_ym: periodYm,
  };
}

export async function postJournal(
  db: Env['DB'],
  entryInput: PostingJournalInput,
  idempotencyKey: string,
  opts?: {
    allowAdjustingInSoftLock?: boolean;
    extraStatements?: D1Statement[];
    coa?: readonly CoaAccountPostable[];
  }
): Promise<ValidatedJournalPosting> {
  const cleanKey = String(idempotencyKey || '').trim().slice(0, 128);
  if (!cleanKey) {
    throw new JournalPostingError(
      'MISSING_IDEMPOTENCY_KEY',
      'Idempotency key is required to post a journal.',
      400
    );
  }

  const businessId = String(entryInput.business_id || '').trim();
  const periodYm = periodYmFromDate(entryInput.entry_date);

  const [coa, periodRow, dupJournalRow] = await Promise.all([
    opts?.coa ? Promise.resolve([...opts.coa]) : ensureBusinessCoa(db, businessId),
    db
      .prepare(
        `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
         FROM accounting_periods
         WHERE business_id = ? AND period_ym = ?
         LIMIT 1`
      )
      .bind(businessId, periodYm)
      .first<AccountingPeriodRecord>()
      .catch(() => null),
    db
      .prepare(
        `SELECT id FROM journal_entries
         WHERE business_id = ? AND idempotency_key = ?
         LIMIT 1`
      )
      .bind(businessId, cleanKey)
      .first<{ id: string }>()
      .catch(() => null),
  ]);

  const validated = prepareJournalPosting({
    input: entryInput,
    idempotencyKey: cleanKey,
    coa,
    period: periodRow,
    duplicateKeyExists: Boolean(dupJournalRow),
    allowAdjustingInSoftLock: opts?.allowAdjustingInSoftLock,
  });

  const stmts = [
    ...buildPostingD1Statements(db, validated),
    ...(opts?.extraStatements || []),
  ];

  // Single atomic D1 batch writing journal_entries, journal_lines, and account_balances
  if (typeof db.batch === 'function' && stmts.length <= MAX_D1_BATCH_STATEMENTS) {
    await db.batch(stmts);
  } else {
    await executeD1Batches(db, stmts);
  }

  return validated;
}

export async function reverseJournal(
  db: Env['DB'],
  opts: {
    businessId: string;
    journalId: string;
    reason: string;
    reversalDate?: string;
    actorUid: string;
    idempotencyKey: string;
    allowAdjustingInSoftLock?: boolean;
  }
): Promise<{
  original_journal_id: string;
  reversal: ValidatedJournalPosting;
}> {
  const cleanKey = String(opts.idempotencyKey || '').trim().slice(0, 128);
  if (!cleanKey) {
    throw new JournalPostingError(
      'MISSING_IDEMPOTENCY_KEY',
      'Idempotency key is required to reverse a journal.',
      400
    );
  }

  const [original, linesRes] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM journal_entries
         WHERE business_id = ? AND id = ?
         LIMIT 1`
      )
      .bind(opts.businessId, opts.journalId)
      .first<StoredJournalHeaderRow>(),
    db
      .prepare(
        `SELECT * FROM journal_lines
         WHERE business_id = ? AND journal_id = ?
         ORDER BY id ASC
         LIMIT 100`
      )
      .bind(opts.businessId, opts.journalId)
      .all<StoredJournalLineRow>(),
  ]);

  if (!original) {
    throw new GuardError(404, 'JOURNAL_NOT_FOUND', `Journal ${opts.journalId} not found.`);
  }

  const reversalInput = buildReversalPostingInput({
    original,
    originalLines: linesRes.results || [],
    reason: opts.reason,
    reversalDate: opts.reversalDate || new Date().toISOString().slice(0, 10),
    createdBy: opts.actorUid,
  });

  const linkOriginalStmt = db
    .prepare(
      `UPDATE journal_entries
       SET reversed_by_journal_id = ?,
           reversal_reason = ?
       WHERE id = ? AND business_id = ? AND reversed_by_journal_id IS NULL`
    )
    .bind(
      reversalInput.id!,
      String(opts.reason).trim().slice(0, 200),
      original.id,
      opts.businessId
    );

  const reversal = await postJournal(db, reversalInput, cleanKey, {
    allowAdjustingInSoftLock: opts.allowAdjustingInSoftLock,
    extraStatements: [linkOriginalStmt],
  });

  return {
    original_journal_id: original.id,
    reversal,
  };
}

export async function postInterBranchJournal(
  db: Env['DB'],
  opts: {
    businessId: string;
    legalEntityId?: string;
    transferId: string;
    entryDate: string;
    fromBranchId: string;
    toBranchId: string;
    fromAccountCode: string;
    toAccountCode: string;
    amountMinor: number;
    dueFromAccountCode?: string;
    dueToAccountCode?: string;
    memo?: string;
    actorUid: string;
    idempotencyKey: string;
  }
): Promise<{
  from_journal: ValidatedJournalPosting;
  to_journal: ValidatedJournalPosting;
}> {
  const cleanKey = String(opts.idempotencyKey || '').trim().slice(0, 120);
  if (!cleanKey) {
    throw new JournalPostingError(
      'MISSING_IDEMPOTENCY_KEY',
      'Idempotency key is required for inter-branch journals.',
      400
    );
  }

  const periodYm = periodYmFromDate(opts.entryDate);
  const fromKey = `${cleanKey}:from`;
  const toKey = `${cleanKey}:to`;

  const [{ coa, system_roles }, periodRow, dupRow] = await Promise.all([
    loadBusinessCoaWithRoles(db, opts.businessId),
    db
      .prepare(
        `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
         FROM accounting_periods
         WHERE business_id = ? AND period_ym = ?
         LIMIT 1`
      )
      .bind(opts.businessId, periodYm)
      .first<AccountingPeriodRecord>()
      .catch(() => null),
    db
      .prepare(
        `SELECT id FROM journal_entries
         WHERE business_id = ? AND idempotency_key IN (?, ?, ?)
         LIMIT 1`
      )
      .bind(opts.businessId, cleanKey, fromKey, toKey)
      .first<{ id: string }>()
      .catch(() => null),
  ]);

  const { fromBranchEntry, toBranchEntry } = buildInterBranchJournalInputs({
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    transfer_id: opts.transferId,
    entry_date: opts.entryDate,
    from_branch_id: opts.fromBranchId,
    to_branch_id: opts.toBranchId,
    from_account_code: opts.fromAccountCode,
    to_account_code: opts.toAccountCode,
    amount_minor: opts.amountMinor,
    due_from_account_code: opts.dueFromAccountCode,
    due_to_account_code: opts.dueToAccountCode,
    memo: opts.memo,
    created_by: opts.actorUid,
    systemRoles: system_roles,
    coa,
  });

  if (dupRow) {
    throw new JournalPostingError(
      'DUPLICATE_IDEMPOTENCY_KEY',
      `Duplicate inter-branch idempotency key '${cleanKey}'.`,
      409
    );
  }

  const fromValidated = prepareJournalPosting({
    input: fromBranchEntry,
    idempotencyKey: fromKey,
    coa,
    period: periodRow,
    duplicateKeyExists: false,
  });

  const toValidated = prepareJournalPosting({
    input: toBranchEntry,
    idempotencyKey: toKey,
    coa,
    period: periodRow,
    duplicateKeyExists: false,
  });

  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  const outerIdemStmt = db
    .prepare(
      `INSERT OR IGNORE INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, 'journal_entries', ?, 'applied', ?, ?, ?)`
    )
    .bind(
      opts.businessId,
      cleanKey,
      `${fromValidated.entry.id},${toValidated.entry.id}`,
      JSON.stringify({
        from_journal_id: fromValidated.entry.id,
        to_journal_id: toValidated.entry.id,
      }),
      fromValidated.entry.created_at,
      expiresAt
    );

  const stmts = [
    ...buildPostingD1Statements(db, fromValidated, { recordSyncIdempotency: false }),
    ...buildPostingD1Statements(db, toValidated, { recordSyncIdempotency: false }),
    outerIdemStmt,
  ];
  await executeD1Batches(db, stmts);

  return {
    from_journal: fromValidated,
    to_journal: toValidated,
  };
}

export async function clearSuspenseJournal(
  db: Env['DB'],
  opts: {
    businessId: string;
    suspenseJournalId: string;
    allocations: Array<{
      account_code: string;
      amount_minor: number;
      line_memo?: string;
      branch_id?: string;
    }>;
    clearDate: string;
    memo?: string;
    suspenseAccountCode?: string;
    actorUid: string;
    idempotencyKey: string;
  }
): Promise<{
  suspense_journal_id: string;
  clearing_journal: ValidatedJournalPosting;
}> {
  const cleanKey = String(opts.idempotencyKey || '').trim().slice(0, 128);
  if (!cleanKey) {
    throw new JournalPostingError(
      'MISSING_IDEMPOTENCY_KEY',
      'Idempotency key is required to clear a suspense journal.',
      400
    );
  }

  const [coaWithRoles, suspenseEntry, linesRes] = await Promise.all([
    loadBusinessCoaWithRoles(db, opts.businessId),
    db
      .prepare(
        `SELECT * FROM journal_entries
         WHERE business_id = ? AND id = ?
         LIMIT 1`
      )
      .bind(opts.businessId, opts.suspenseJournalId)
      .first<StoredJournalHeaderRow>(),
    db
      .prepare(
        `SELECT * FROM journal_lines
         WHERE business_id = ? AND journal_id = ?
         ORDER BY id ASC
         LIMIT 100`
      )
      .bind(opts.businessId, opts.suspenseJournalId)
      .all<StoredJournalLineRow>(),
  ]);

  if (!suspenseEntry) {
    throw new GuardError(
      404,
      'JOURNAL_NOT_FOUND',
      `Suspense journal ${opts.suspenseJournalId} not found.`
    );
  }

  const clearInput = buildSuspenseClearJournalInput({
    suspenseEntry,
    suspenseLines: linesRes.results || [],
    allocations: opts.allocations,
    clearDate: opts.clearDate,
    memo: opts.memo,
    suspenseAccountCode: opts.suspenseAccountCode,
    createdBy: opts.actorUid,
    systemRoles: coaWithRoles.system_roles,
    coa: coaWithRoles.coa,
  });

  const markClearedStmt = db
    .prepare(
      `UPDATE journal_entries
       SET suspense_cleared_by_journal_id = ?
       WHERE id = ? AND business_id = ? AND suspense_cleared_by_journal_id IS NULL`
    )
    .bind(clearInput.id!, suspenseEntry.id, opts.businessId);

  const clearingJournal = await postJournal(db, clearInput, cleanKey, {
    extraStatements: [markClearedStmt],
  });

  return {
    suspense_journal_id: suspenseEntry.id,
    clearing_journal: clearingJournal,
  };
}

export async function runGlIntegrityCheck(
  db: Env['DB'],
  opts: {
    businessId: string;
    periodYm?: string | null;
    repair?: boolean;
    actorUid?: string;
    nowIso?: string;
  }
): Promise<{
  run_id: string;
  business_id: string;
  period_ym: string | null;
  status: 'OK' | 'DRIFT_DETECTED' | 'REPAIRED';
  repaired: boolean;
  report: GlIntegrityReport;
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const periodYm =
    opts.periodYm && /^\d{4}-\d{2}$/.test(opts.periodYm) ? opts.periodYm : null;

  const [coa, lineAggRes, balRes, unbalancedRes] = await Promise.all([
    ensureBusinessCoa(db, opts.businessId),
    periodYm
      ? db
          .prepare(
            `SELECT account_code, period_ym,
                    COALESCE(SUM(CASE WHEN COALESCE(debit_minor, 0) != 0 OR COALESCE(credit_minor, 0) != 0 THEN COALESCE(debit_minor, 0) ELSE CAST(ROUND(COALESCE(debit_kes, 0) * 100) AS INTEGER) END), 0) AS line_debit_minor,
                    COALESCE(SUM(CASE WHEN COALESCE(debit_minor, 0) != 0 OR COALESCE(credit_minor, 0) != 0 THEN COALESCE(credit_minor, 0) ELSE CAST(ROUND(COALESCE(credit_kes, 0) * 100) AS INTEGER) END), 0) AS line_credit_minor,
                    COUNT(*) AS line_count
             FROM journal_lines
             WHERE business_id = ? AND period_ym = ?
             GROUP BY account_code, period_ym
             LIMIT 500`
          )
          .bind(opts.businessId, periodYm)
          .all<AggregatedLineBalanceRow>()
      : db
          .prepare(
            `SELECT account_code, period_ym,
                    COALESCE(SUM(CASE WHEN COALESCE(debit_minor, 0) != 0 OR COALESCE(credit_minor, 0) != 0 THEN COALESCE(debit_minor, 0) ELSE CAST(ROUND(COALESCE(debit_kes, 0) * 100) AS INTEGER) END), 0) AS line_debit_minor,
                    COALESCE(SUM(CASE WHEN COALESCE(debit_minor, 0) != 0 OR COALESCE(credit_minor, 0) != 0 THEN COALESCE(credit_minor, 0) ELSE CAST(ROUND(COALESCE(credit_kes, 0) * 100) AS INTEGER) END), 0) AS line_credit_minor,
                    COUNT(*) AS line_count
             FROM journal_lines
             WHERE business_id = ?
             GROUP BY account_code, period_ym
             LIMIT 500`
          )
          .bind(opts.businessId)
          .all<AggregatedLineBalanceRow>(),
    periodYm
      ? db
          .prepare(
            `SELECT business_id, account_code, period_ym, debit_total, credit_total, net_balance,
                    debit_total_minor, credit_total_minor, net_balance_minor
             FROM account_balances
             WHERE business_id = ? AND period_ym = ?
             LIMIT 500`
          )
          .bind(opts.businessId, periodYm)
          .all<StoredAccountBalanceRow>()
      : db
          .prepare(
            `SELECT business_id, account_code, period_ym, debit_total, credit_total, net_balance,
                    debit_total_minor, credit_total_minor, net_balance_minor
             FROM account_balances
             WHERE business_id = ?
             LIMIT 500`
          )
          .bind(opts.businessId)
          .all<StoredAccountBalanceRow>(),
    periodYm
      ? db
          .prepare(
            `SELECT id FROM journal_entries
             WHERE business_id = ? AND period_ym = ?
               AND ABS(
                 (CASE WHEN total_debit_minor > 0 OR total_credit_minor > 0 THEN total_debit_minor ELSE CAST(ROUND(total_debit_kes * 100) AS INTEGER) END) -
                 (CASE WHEN total_debit_minor > 0 OR total_credit_minor > 0 THEN total_credit_minor ELSE CAST(ROUND(total_credit_kes * 100) AS INTEGER) END)
               ) > 0
             LIMIT 50`
          )
          .bind(opts.businessId, periodYm)
          .all<{ id: string }>()
      : db
          .prepare(
            `SELECT id FROM journal_entries
             WHERE business_id = ?
               AND ABS(
                 (CASE WHEN total_debit_minor > 0 OR total_credit_minor > 0 THEN total_debit_minor ELSE CAST(ROUND(total_debit_kes * 100) AS INTEGER) END) -
                 (CASE WHEN total_debit_minor > 0 OR total_credit_minor > 0 THEN total_credit_minor ELSE CAST(ROUND(total_credit_kes * 100) AS INTEGER) END)
               ) > 0
             LIMIT 50`
          )
          .bind(opts.businessId)
          .all<{ id: string }>(),
  ]);

  const report = computeAccountBalanceDrift({
    coa,
    lineTotals: lineAggRes.results || [],
    storedBalances: balRes.results || [],
    unbalancedJournalIds: (unbalancedRes.results || []).map((r) => r.id),
  });

  const stmts: D1Statement[] = [];
  let repaired = false;

  if (opts.repair && report.drifts.length > 0) {
    repaired = true;
    for (const drift of report.drifts) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO account_balances (
              business_id, account_code, period_ym,
              debit_total, credit_total, net_balance,
              debit_total_minor, credit_total_minor, net_balance_minor, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, account_code, period_ym) DO UPDATE SET
              debit_total = excluded.debit_total,
              credit_total = excluded.credit_total,
              net_balance = excluded.net_balance,
              debit_total_minor = excluded.debit_total_minor,
              credit_total_minor = excluded.credit_total_minor,
              net_balance_minor = excluded.net_balance_minor,
              updated_at = excluded.updated_at`
          )
          .bind(
            opts.businessId,
            drift.account_code,
            drift.period_ym,
            drift.expected_debit_minor / 100,
            drift.expected_credit_minor / 100,
            drift.expected_net_minor / 100,
            drift.expected_debit_minor,
            drift.expected_credit_minor,
            drift.expected_net_minor,
            nowIso
          )
      );
    }
  }

  const runId = makeJournalId('glchk');
  const finalStatus: 'OK' | 'DRIFT_DETECTED' | 'REPAIRED' =
    report.status === 'OK' ? 'OK' : repaired ? 'REPAIRED' : 'DRIFT_DETECTED';

  stmts.push(
    db
      .prepare(
        `INSERT INTO gl_integrity_runs (
          id, business_id, period_ym, status, checked_accounts, drift_count,
          unbalanced_journals_count, total_drift_minor, report_json, repaired,
          checked_by, checked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        runId,
        opts.businessId,
        periodYm,
        finalStatus,
        report.checked_accounts,
        report.drift_count,
        report.unbalanced_journals_count,
        report.total_drift_minor,
        JSON.stringify(report),
        repaired ? 1 : 0,
        opts.actorUid || 'system',
        nowIso
      )
  );

  await executeD1Batches(db, stmts);

  return {
    run_id: runId,
    business_id: opts.businessId,
    period_ym: periodYm,
    status: finalStatus,
    repaired,
    report,
  };
}

export async function runRecurringTemplatePosting(
  db: Env['DB'],
  opts: {
    businessId: string;
    templateId: string;
    runDate: string;
    idempotencyKey: string;
    actorUid?: string;
    nowIso?: string;
  }
): Promise<{
  journal: ValidatedJournalPosting;
  next_run_date: string;
  template_id: string;
}> {
  const tpl = await db
    .prepare(
      `SELECT * FROM recurring_journal_templates
       WHERE business_id = ? AND id = ?
       LIMIT 1`
    )
    .bind(opts.businessId, opts.templateId)
    .first<RecurringJournalTemplateRecord>();

  if (!tpl) {
    throw new GuardError(
      404,
      'RECURRING_TEMPLATE_NOT_FOUND',
      `Recurring journal template ${opts.templateId} not found.`
    );
  }
  if (!tpl.active) {
    throw new GuardError(
      409,
      'RECURRING_TEMPLATE_INACTIVE',
      `Recurring journal template ${opts.templateId} is paused.`
    );
  }

  const runDate = opts.runDate || tpl.next_run_date;
  const journalInput = buildJournalFromRecurringTemplate({
    template: tpl,
    runDate,
    createdBy: opts.actorUid || 'job:recurring_journal',
    createdAt: opts.nowIso || new Date().toISOString(),
  });
  const nextRunDate = computeNextRecurringRunDate(
    runDate,
    tpl.cadence,
    Number(tpl.day_of_month || 1)
  );
  const nowIso = opts.nowIso || new Date().toISOString();

  const updateTplStmt = db
    .prepare(
      `UPDATE recurring_journal_templates
       SET last_run_date = ?, next_run_date = ?, updated_at = ?
       WHERE business_id = ? AND id = ?`
    )
    .bind(runDate, nextRunDate, nowIso, opts.businessId, tpl.id);

  const journal = await postJournal(db, journalInput, opts.idempotencyKey, {
    extraStatements: [updateTplStmt],
  });

  return {
    journal,
    next_run_date: nextRunDate,
    template_id: tpl.id,
  };
}

async function resolveSourceDocument(
  db: Env['DB'],
  businessId: string,
  journal: StoredJournalHeaderRow
): Promise<{
  source_type: string;
  source_id: string | null;
  document_kind: string;
  document: Record<string, unknown> | null;
  lines?: Record<string, unknown>[];
}> {
  const sourceType = journal.source_type;
  const sourceId = journal.source_id || null;
  if (!sourceId) {
    return {
      source_type: sourceType,
      source_id: null,
      document_kind: 'none',
      document: null,
    };
  }

  if (sourceType === 'POS_SALE' || sourceType === 'CREDIT_NOTE' || sourceType === 'DENI_PAYMENT') {
    const [sale, saleLines] = await Promise.all([
      db
        .prepare('SELECT * FROM vendor_sales WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, sourceId)
        .first<Record<string, unknown>>()
        .catch(() => null),
      db
        .prepare('SELECT * FROM vendor_sale_lines WHERE business_id = ? AND sale_id = ? LIMIT 50')
        .bind(businessId, sourceId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
    ]);
    if (sale) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'vendor_sale',
        document: sale,
        lines: saleLines.results || [],
      };
    }
  }

  if (sourceType === 'RESTOCK') {
    const [restock, restockLines] = await Promise.all([
      db
        .prepare('SELECT * FROM vendor_restocks WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, sourceId)
        .first<Record<string, unknown>>()
        .catch(() => null),
      db
        .prepare('SELECT * FROM vendor_restock_lines WHERE business_id = ? AND restock_id = ? LIMIT 50')
        .bind(businessId, sourceId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
    ]);
    if (restock) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'vendor_restock',
        document: restock,
        lines: restockLines.results || [],
      };
    }
    const supInv = await db
      .prepare('SELECT * FROM supplier_invoices WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(businessId, sourceId)
      .first<Record<string, unknown>>()
      .catch(() => null);
    if (supInv) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'supplier_invoice',
        document: supInv,
      };
    }
  }

  if (sourceType === 'EXPENSE') {
    const [exp, supInv] = await Promise.all([
      db
        .prepare('SELECT * FROM business_expenses WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, sourceId)
        .first<Record<string, unknown>>()
        .catch(() => null),
      db
        .prepare('SELECT * FROM supplier_invoices WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, sourceId)
        .first<Record<string, unknown>>()
        .catch(() => null),
    ]);
    if (exp) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'business_expense',
        document: exp,
      };
    }
    if (supInv) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'supplier_invoice',
        document: supInv,
      };
    }
  }

  if (sourceType === 'DEPRECIATION') {
    const asset = await db
      .prepare('SELECT * FROM fixed_assets WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(businessId, sourceId)
      .first<Record<string, unknown>>()
      .catch(() => null);
    if (asset) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'fixed_asset',
        document: asset,
      };
    }
  }

  if (sourceType === 'AFFILIATE') {
    const attr = await db
      .prepare('SELECT * FROM affiliate_attributions WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(businessId, sourceId)
      .first<Record<string, unknown>>()
      .catch(() => null);
    if (attr) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'affiliate_attribution',
        document: attr,
      };
    }
  }

  if (sourceType === 'REVERSAL' || sourceType === 'SUSPENSE_CLEAR') {
    const refJournal = await db
      .prepare('SELECT * FROM journal_entries WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(businessId, sourceId)
      .first<Record<string, unknown>>()
      .catch(() => null);
    if (refJournal) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'journal_entry',
        document: refJournal,
      };
    }
  }

  if (sourceType === 'RECURRING' && journal.template_id) {
    const tpl = await db
      .prepare('SELECT * FROM recurring_journal_templates WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(businessId, journal.template_id)
      .first<Record<string, unknown>>()
      .catch(() => null);
    if (tpl) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'recurring_template',
        document: tpl,
      };
    }
  }

  return {
    source_type: sourceType,
    source_id: sourceId,
    document_kind: 'source_reference',
    document: {
      source_type: sourceType,
      source_id: sourceId,
      entry_kind: journal.entry_kind || 'STANDARD',
      parent_journal_id: journal.parent_journal_id || null,
    },
  };
}

export const accountingPostingModule: WorkerModule = {
  name: 'accounting_posting',
  register(router) {
    // COA list & upsert
    router.get('/api/v2/accounting/coa', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const coa = await ensureBusinessCoa(env.DB, businessId);
      return jsonResponse({ ok: true, business_id: businessId, coa });
    });

    router.post('/api/v2/accounting/coa', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);
      if (!idempotencyKey) {
        throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
      }

      const accountCode = String(body.account_code || '').trim().slice(0, 16);
      const name = String(body.name || '').trim().slice(0, 100);
      const accountType = String(body.account_type || '').trim().toUpperCase();
      const normalSide = String(body.normal_side || '').trim().toUpperCase();
      if (
        !accountCode ||
        !name ||
        !['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'].includes(accountType) ||
        !['DEBIT', 'CREDIT'].includes(normalSide)
      ) {
        throw new GuardError(
          400,
          'INVALID_ACCOUNT',
          'account_code, name, account_type, and normal_side are required.'
        );
      }

      const active = body.active === false || body.active === 0 ? 0 : 1;
      const isPostable = body.is_postable === false || body.is_postable === 0 ? 0 : 1;
      const parentCode =
        typeof body.parent_code === 'string' && body.parent_code.trim()
          ? body.parent_code.trim().slice(0, 16)
          : null;
      const level =
        typeof body.level === 'number' && Number.isFinite(body.level)
          ? Math.max(1, Math.min(5, Math.trunc(body.level)))
          : isPostable
            ? 3
            : 2;
      const tagsList = Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12)
        : [];
      const systemRole =
        typeof body.system_role === 'string' && body.system_role.trim()
          ? body.system_role.trim().slice(0, 48)
          : null;
      const nowIso = new Date().toISOString();

      await env.DB.prepare(
        `INSERT INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, normal_balance,
          parent_code, level, subtype, vertical_tag, tags, system_role,
          is_system, active, is_postable, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
        ON CONFLICT(business_id, account_code) DO UPDATE SET
          name = excluded.name,
          account_type = excluded.account_type,
          normal_side = excluded.normal_side,
          normal_balance = excluded.normal_balance,
          parent_code = COALESCE(excluded.parent_code, coa_accounts.parent_code),
          level = COALESCE(excluded.level, coa_accounts.level),
          subtype = excluded.subtype,
          tags = excluded.tags,
          system_role = COALESCE(excluded.system_role, coa_accounts.system_role),
          active = excluded.active,
          is_postable = excluded.is_postable,
          updated_at = excluded.updated_at`
      )
        .bind(
          businessId,
          accountCode,
          name,
          accountType,
          normalSide,
          normalSide,
          parentCode,
          level,
          typeof body.subtype === 'string' ? body.subtype.trim().slice(0, 48) : null,
          typeof body.vertical_tag === 'string' ? body.vertical_tag.trim().slice(0, 48) : null,
          JSON.stringify(tagsList),
          systemRole,
          active,
          isPostable,
          nowIso,
          nowIso
        )
        .run();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        account: {
          business_id: businessId,
          account_code: accountCode,
          name,
          account_type: accountType,
          normal_side: normalSide,
          normal_balance: normalSide,
          parent_code: parentCode,
          level,
          tags: tagsList,
          system_role: systemRole,
          active: Boolean(active),
          is_postable: Boolean(isPostable),
        },
      });
    });

    // Accounting periods & locks
    router.get('/api/v2/accounting/periods', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB.prepare(
        `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
         FROM accounting_periods
         WHERE business_id = ?
         ORDER BY period_ym DESC
         LIMIT 60`
      )
        .bind(businessId)
        .all<AccountingPeriodRecord>();

      return jsonResponse({ ok: true, business_id: businessId, periods: res.results || [] });
    });

    router.post('/api/v2/accounting/periods/lock', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);
      if (!idempotencyKey) {
        throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
      }

      const periodYm = String(body.period_ym || '').trim();
      if (!/^\d{4}-\d{2}$/.test(periodYm)) {
        throw new GuardError(400, 'INVALID_PERIOD', 'period_ym must be YYYY-MM.');
      }
      const status = String(body.status || 'LOCKED').trim().toUpperCase() as AccountingPeriodStatus;
      if (!['OPEN', 'SOFT_LOCKED', 'LOCKED'].includes(status)) {
        throw new GuardError(400, 'INVALID_PERIOD_STATUS', 'status must be OPEN, SOFT_LOCKED, or LOCKED.');
      }

      const nowIso = new Date().toISOString();
      const lockedBy = status === 'OPEN' ? null : ctx.staff_id || ctx.uid;
      const lockedAt = status === 'OPEN' ? null : nowIso;
      const lockReason =
        typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim().slice(0, 200)
          : null;

      await env.DB.prepare(
        `INSERT INTO accounting_periods (
          business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, period_ym) DO UPDATE SET
          status = excluded.status,
          locked_by = excluded.locked_by,
          locked_at = excluded.locked_at,
          lock_reason = excluded.lock_reason,
          updated_at = excluded.updated_at`
      )
        .bind(businessId, periodYm, status, lockedBy, lockedAt, lockReason, nowIso)
        .run();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period: {
          business_id: businessId,
          period_ym: periodYm,
          status,
          locked_by: lockedBy,
          locked_at: lockedAt,
          lock_reason: lockReason,
          updated_at: nowIso,
        },
      });
    });

    // Requirement (1)-(4): Post standard, adjusting, or suspense journal
    router.post('/api/v2/accounting/journals', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(
        ctx,
        typeof body.branch_id === 'string' ? body.branch_id : undefined
      );
      requirePermission(ctx, 'ledger.post', branchId);

      const idempotencyKey = extractIdempotencyKey(request, body);
      const entryKind =
        body.entry_kind === 'ADJUSTING' || body.entry_kind === 'SUSPENSE'
          ? body.entry_kind
          : 'STANDARD';

      const entryDate =
        typeof body.entry_date === 'string' && body.entry_date.trim()
          ? body.entry_date.trim().slice(0, 10)
          : new Date().toISOString().slice(0, 10);

      const actorUid = ctx.staff_id || ctx.uid;
      let input: PostingJournalInput;

      try {
        if (entryKind === 'SUSPENSE' && !Array.isArray(body.lines)) {
          const { coa, system_roles } = await loadBusinessCoaWithRoles(env.DB, businessId);
          input = buildSuspenseJournalInput({
            business_id: businessId,
            legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branch_id: branchId,
            entry_date: entryDate,
            source_type: (body.source_type as ErpJournalSourceType) || 'MANUAL',
            source_id: String(body.source_id || ''),
            cash_or_counterpart_account: String(
              body.counterpart_account_code || system_roles.mpesa || '1020'
            ),
            suspense_account_code:
              typeof body.suspense_account_code === 'string'
                ? body.suspense_account_code
                : undefined,
            direction: body.direction === 'OUTFLOW' ? 'OUTFLOW' : 'INFLOW',
            amount_minor: Number(body.amount_minor || 0),
            memo: String(body.memo || 'Unclassified suspense entry'),
            created_by: actorUid,
            systemRoles: system_roles,
            coa,
          });
        } else if (entryKind === 'ADJUSTING') {
          input = buildAdjustingJournalInput({
            business_id: businessId,
            legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branch_id: branchId,
            entry_date: entryDate,
            adjustment_id: String(body.source_id || makeJournalId('adj')),
            source_type:
              body.source_type === 'DEPRECIATION' ||
              body.source_type === 'FX_REVAL' ||
              body.source_type === 'MANUAL'
                ? body.source_type
                : 'ADJUSTMENT',
            memo: String(body.memo || 'Period adjusting journal'),
            currency: (body.currency as ErpCurrencyCode) || 'KES',
            fx_rate: typeof body.fx_rate === 'number' ? body.fx_rate : 1,
            created_by: actorUid,
            lines: Array.isArray(body.lines) ? (body.lines as PostingLineInput[]) : [],
          });
        } else {
          input = {
            business_id: businessId,
            legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branch_id: branchId,
            entry_date: entryDate,
            source_type: (body.source_type as ErpJournalSourceType) || 'MANUAL',
            source_id: String(body.source_id || ''),
            memo: String(body.memo || ''),
            currency: (body.currency as ErpCurrencyCode) || 'KES',
            fx_rate: typeof body.fx_rate === 'number' ? body.fx_rate : 1,
            entry_kind: entryKind,
            is_suspense: Boolean(body.is_suspense),
            created_by: actorUid,
            lines: Array.isArray(body.lines) ? (body.lines as PostingLineInput[]) : [],
          };
        }

        const allowSoftLock =
          Boolean(body.allow_soft_lock_override) &&
          ['admin', 'owner', 'accountant'].includes(ctx.role);

        const posted = await postJournal(env.DB, input, idempotencyKey, {
          allowAdjustingInSoftLock: allowSoftLock,
        });
        if (Array.isArray(posted.lines)) {
          let cashIn = 0;
          let cashOut = 0;
          let mpesaIn = 0;
          let mpesaOut = 0;
          let bankIn = 0;
          let bankOut = 0;
          for (const ln of posted.lines) {
            const dr = Number(ln.debit_minor || 0);
            const cr = Number(ln.credit_minor || 0);
            if (ln.account_code === '1010') {
              cashIn += dr;
              cashOut += cr;
            } else if (ln.account_code === '1020') {
              mpesaIn += dr;
              mpesaOut += cr;
            } else if (ln.account_code === '1030') {
              bankIn += dr;
              bankOut += cr;
            }
          }
          if (cashIn + cashOut + mpesaIn + mpesaOut + bankIn + bankOut > 0) {
            await enqueueAnalyticsAggregateJob(env.DB, {
              event_type: 'CASH_JOURNAL_POSTED',
              event_id: posted.entry.id,
              business_id: businessId,
              branch_id: branchId,
              business_date: entryDate,
              cash: {
                cash_in_minor: cashIn,
                cash_out_minor: cashOut,
                mpesa_in_minor: mpesaIn,
                mpesa_out_minor: mpesaOut,
                bank_in_minor: bankIn,
                bank_out_minor: bankOut,
              },
            });
          }
        }
        return jsonResponse({ ok: true, business_id: businessId, posted }, 201);
      } catch (err) {
        rethrowAsGuardError(err);
      }
    });

    // Requirement (3): Reverse a posted journal
    router.post('/api/v2/accounting/journals/:id/reverse', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const journalId = String(params.id || '').trim();
      const idempotencyKey = extractIdempotencyKey(request, body);
      const reason = String(body.reason || '').trim();

      try {
        const res = await reverseJournal(env.DB, {
          businessId,
          journalId,
          reason,
          reversalDate:
            typeof body.reversal_date === 'string' && body.reversal_date.trim()
              ? body.reversal_date.trim().slice(0, 10)
              : undefined,
          actorUid: ctx.staff_id || ctx.uid,
          idempotencyKey,
          allowAdjustingInSoftLock: ['admin', 'owner', 'accountant'].includes(ctx.role),
        });
        return jsonResponse({ ok: true, business_id: businessId, ...res }, 201);
      } catch (err) {
        rethrowAsGuardError(err);
      }
    });

    // Requirement (4): Inter-branch journal creating paired Due-From and Due-To lines
    router.post('/api/v2/accounting/journals/inter-branch', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const fromBranchId = assertBranchBelongsToBusiness(
        ctx,
        typeof body.from_branch_id === 'string' ? body.from_branch_id : undefined
      );
      const toBranchId = assertBranchBelongsToBusiness(
        ctx,
        typeof body.to_branch_id === 'string' ? body.to_branch_id : undefined
      );
      requirePermission(ctx, 'ledger.post', fromBranchId);
      requirePermission(ctx, 'ledger.post', toBranchId);

      const idempotencyKey = extractIdempotencyKey(request, body);
      const entryDate =
        typeof body.entry_date === 'string' && body.entry_date.trim()
          ? body.entry_date.trim().slice(0, 10)
          : new Date().toISOString().slice(0, 10);

      try {
        const res = await postInterBranchJournal(env.DB, {
          businessId,
          legalEntityId: ctx.legal_entity_id,
          transferId: String(body.transfer_id || body.source_id || ''),
          entryDate,
          fromBranchId,
          toBranchId,
          fromAccountCode: String(body.from_account_code || '1010'),
          toAccountCode: String(body.to_account_code || '1010'),
          amountMinor: Number(body.amount_minor || 0),
          dueFromAccountCode:
            typeof body.due_from_account_code === 'string'
              ? body.due_from_account_code
              : undefined,
          dueToAccountCode:
            typeof body.due_to_account_code === 'string'
              ? body.due_to_account_code
              : undefined,
          memo: typeof body.memo === 'string' ? body.memo : undefined,
          actorUid: ctx.staff_id || ctx.uid,
          idempotencyKey,
        });
        return jsonResponse({ ok: true, business_id: businessId, ...res }, 201);
      } catch (err) {
        rethrowAsGuardError(err);
      }
    });

    // Requirement (4): Suspense account listing & clearance
    router.get('/api/v2/accounting/suspense', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const includeCleared = url.searchParams.get('include_cleared') === 'true';

      const rows = includeCleared
        ? await env.DB.prepare(
            `SELECT * FROM journal_entries
             WHERE business_id = ? AND is_suspense = 1
             ORDER BY entry_date DESC, created_at DESC
             LIMIT 50`
          )
            .bind(businessId)
            .all<StoredJournalHeaderRow>()
        : await env.DB.prepare(
            `SELECT * FROM journal_entries
             WHERE business_id = ? AND is_suspense = 1
               AND suspense_cleared_by_journal_id IS NULL
               AND reversed_by_journal_id IS NULL
             ORDER BY entry_date DESC, created_at DESC
             LIMIT 50`
          )
            .bind(businessId)
            .all<StoredJournalHeaderRow>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        suspense_journals: rows.results || [],
      });
    });

    router.post(
      '/api/v2/accounting/journals/:id/clear-suspense',
      async ({ request, env, params }) => {
        const ctx = await requireBusiness(request, env);
        requirePermission(ctx, 'ledger.post');
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const suspenseJournalId = String(params.id || '').trim();
        const idempotencyKey = extractIdempotencyKey(request, body);
        const clearDate =
          typeof body.clear_date === 'string' && body.clear_date.trim()
            ? body.clear_date.trim().slice(0, 10)
            : new Date().toISOString().slice(0, 10);

        const allocations = Array.isArray(body.allocations)
          ? (body.allocations as Array<{
              account_code: string;
              amount_minor: number;
              line_memo?: string;
              branch_id?: string;
            }>)
          : [];

        try {
          const res = await clearSuspenseJournal(env.DB, {
            businessId,
            suspenseJournalId,
            allocations,
            clearDate,
            memo: typeof body.memo === 'string' ? body.memo : undefined,
            suspenseAccountCode:
              typeof body.suspense_account_code === 'string'
                ? body.suspense_account_code
                : undefined,
            actorUid: ctx.staff_id || ctx.uid,
            idempotencyKey,
          });
          return jsonResponse({ ok: true, business_id: businessId, ...res }, 201);
        } catch (err) {
          rethrowAsGuardError(err);
        }
      }
    );

    // Requirement (4): Recurring journal templates + scheduling through jobs table
    router.get('/api/v2/accounting/recurring', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB.prepare(
        `SELECT * FROM recurring_journal_templates
         WHERE business_id = ?
         ORDER BY active DESC, next_run_date ASC
         LIMIT 50`
      )
        .bind(businessId)
        .all<RecurringJournalTemplateRecord>();
      return jsonResponse({ ok: true, business_id: businessId, templates: res.results || [] });
    });

    router.post('/api/v2/accounting/recurring', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(
        ctx,
        typeof body.branch_id === 'string' ? body.branch_id : undefined
      );
      requirePermission(ctx, 'ledger.post', branchId);

      const idempotencyKey = extractIdempotencyKey(request, body);
      if (!idempotencyKey) {
        throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
      }

      const name = String(body.name || '').trim().slice(0, 100);
      const memo = String(body.memo || name).trim().slice(0, 180);
      const cadence = String(body.cadence || 'monthly').trim().toLowerCase() as RecurringCadence;
      if (!['daily', 'weekly', 'monthly', 'quarterly'].includes(cadence)) {
        throw new GuardError(400, 'INVALID_CADENCE', 'cadence must be daily, weekly, monthly, or quarterly.');
      }
      const nextRunDate = String(body.next_run_date || '').trim().slice(0, 10);
      const lines = Array.isArray(body.lines) ? (body.lines as PostingLineInput[]) : [];
      const templateId =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 64)
          : makeJournalId('rtpl');
      const nowIso = new Date().toISOString();

      try {
        const coa = await ensureBusinessCoa(env.DB, businessId);
        // Validate template lines upfront using prepareJournalPosting
        prepareJournalPosting({
          input: {
            business_id: businessId,
            branch_id: branchId,
            entry_date: nextRunDate,
            source_type: (body.source_type as ErpJournalSourceType) || 'RECURRING',
            source_id: `${templateId}:validate`,
            memo,
            currency: (body.currency as ErpCurrencyCode) || 'KES',
            fx_rate: typeof body.fx_rate === 'number' ? body.fx_rate : 1,
            entry_kind: 'RECURRING',
            lines,
          },
          idempotencyKey: `tpl_val_${idempotencyKey}`,
          coa,
        });

        const dayOfMonth = Math.max(
          1,
          Math.min(31, Math.trunc(Number(body.day_of_month || Number(nextRunDate.slice(8, 10)) || 1)))
        );
        const verificationStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
        const active = body.active === false || body.active === 0 ? 0 : 1;

        await env.DB.prepare(
          `INSERT INTO recurring_journal_templates (
            id, business_id, legal_entity_id, branch_id, name, source_type, memo,
            currency, fx_rate, lines_json, cadence, day_of_month, next_run_date,
            active, verification_status, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            memo = excluded.memo,
            lines_json = excluded.lines_json,
            cadence = excluded.cadence,
            day_of_month = excluded.day_of_month,
            next_run_date = excluded.next_run_date,
            active = excluded.active,
            verification_status = excluded.verification_status,
            updated_at = excluded.updated_at`
        )
          .bind(
            templateId,
            businessId,
            ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branchId,
            name || 'Recurring Journal',
            (body.source_type as ErpJournalSourceType) || 'RECURRING',
            memo || 'Recurring Journal',
            (body.currency as ErpCurrencyCode) || 'KES',
            typeof body.fx_rate === 'number' && body.fx_rate > 0 ? body.fx_rate : 1,
            JSON.stringify(lines),
            cadence,
            dayOfMonth,
            nextRunDate,
            active,
            verificationStatus,
            ctx.staff_id || ctx.uid,
            nowIso,
            nowIso
          )
          .run();

        let scheduledJob = null;
        if (active && body.schedule_now !== false) {
          const bus = new D1JobBus(env.DB);
          const enqueued = await bus.enqueue({
            business_id: businessId,
            branch_id: branchId,
            type: 'recurring_journal',
            payload: { template_id: templateId, run_date: nextRunDate },
            idempotency_key: `rec:${templateId}:${nextRunDate}`,
            run_at: `${nextRunDate}T06:00:00.000Z`,
          });
          scheduledJob = enqueued.job;
        }

        return jsonResponse(
          {
            ok: true,
            business_id: businessId,
            template_id: templateId,
            scheduled_job: scheduledJob,
          },
          201
        );
      } catch (err) {
        rethrowAsGuardError(err);
      }
    });

    router.post('/api/v2/accounting/recurring/:id/schedule', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const templateId = String(params.id || '').trim();
      const tpl = await env.DB.prepare(
        'SELECT * FROM recurring_journal_templates WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, templateId)
        .first<RecurringJournalTemplateRecord>();
      if (!tpl) {
        throw new GuardError(404, 'RECURRING_TEMPLATE_NOT_FOUND', 'Recurring template not found.');
      }

      const runDate =
        typeof body.run_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.run_date)
          ? body.run_date
          : tpl.next_run_date;
      const bus = new D1JobBus(env.DB);
      const enqueued = await bus.enqueue({
        business_id: businessId,
        branch_id: tpl.branch_id || 'main',
        type: 'recurring_journal',
        payload: { template_id: tpl.id, run_date: runDate },
        idempotency_key: extractIdempotencyKey(request, body) || `rec:${tpl.id}:${runDate}`,
        run_at:
          typeof body.run_at === 'string' && body.run_at.trim()
            ? body.run_at.trim()
            : `${runDate}T06:00:00.000Z`,
      });
      return jsonResponse({
        ok: true,
        business_id: businessId,
        job: enqueued.job,
        deduplicated: enqueued.deduplicated,
      });
    });

    // Requirement (5): GL Drill-down API: Account -> Period -> Journals -> Source Document
    router.get('/api/v2/accounting/gl/accounts', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = url.searchParams.get('period_ym')?.trim() || '';

      const [coa, balRes] = await Promise.all([
        ensureBusinessCoa(env.DB, businessId),
        periodYm && /^\d{4}-\d{2}$/.test(periodYm)
          ? env.DB.prepare(
              `SELECT account_code, period_ym,
                      CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN ROUND(COALESCE(debit_total_minor, 0) / 100.0, 2) ELSE COALESCE(debit_total, 0) END AS debit_total,
                      CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN ROUND(COALESCE(credit_total_minor, 0) / 100.0, 2) ELSE COALESCE(credit_total, 0) END AS credit_total,
                      CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN ROUND(COALESCE(net_balance_minor, 0) / 100.0, 2) ELSE COALESCE(net_balance, 0) END AS net_balance,
                      CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(debit_total_minor, 0) ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER) END AS debit_total_minor,
                      CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(credit_total_minor, 0) ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER) END AS credit_total_minor,
                      CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(net_balance_minor, 0) ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER) END AS net_balance_minor
               FROM account_balances
               WHERE business_id = ? AND period_ym = ?
               LIMIT 250`
            )
              .bind(businessId, periodYm)
              .all<StoredAccountBalanceRow>()
          : env.DB.prepare(
              `SELECT account_code,
                      ROUND(COALESCE(SUM(CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(debit_total_minor, 0) ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER) END), 0) / 100.0, 2) AS debit_total,
                      ROUND(COALESCE(SUM(CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(credit_total_minor, 0) ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER) END), 0) / 100.0, 2) AS credit_total,
                      ROUND(COALESCE(SUM(CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(net_balance_minor, 0) ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER) END), 0) / 100.0, 2) AS net_balance,
                      COALESCE(SUM(CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(debit_total_minor, 0) ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER) END), 0) AS debit_total_minor,
                      COALESCE(SUM(CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(credit_total_minor, 0) ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER) END), 0) AS credit_total_minor,
                      COALESCE(SUM(CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(net_balance_minor, 0) ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER) END), 0) AS net_balance_minor
               FROM account_balances
               WHERE business_id = ?
               GROUP BY account_code
               LIMIT 250`
            )
              .bind(businessId)
              .all<StoredAccountBalanceRow>(),
      ]);

      const balByAcct = new Map<string, StoredAccountBalanceRow>();
      for (const b of balRes.results || []) {
        balByAcct.set(b.account_code, b);
      }

      const accounts = coa.map((acct) => {
        const b = balByAcct.get(acct.account_code);
        return {
          ...acct,
          debit_total: Number(b?.debit_total || 0),
          credit_total: Number(b?.credit_total || 0),
          net_balance: Number(b?.net_balance || 0),
          debit_total_minor: Number(b?.debit_total_minor || 0),
          credit_total_minor: Number(b?.credit_total_minor || 0),
          net_balance_minor: Number(b?.net_balance_minor || 0),
        };
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm || 'ALL',
        accounts,
      });
    });

    router.get(
      '/api/v2/accounting/gl/accounts/:accountCode/periods',
      async ({ request, env, params }) => {
        const ctx = await requireBusiness(request, env);
        requirePermission(ctx, 'reports.view');
        const businessId = resolveBusinessId(
          ctx,
          new URL(request.url).searchParams.get('business_id')
        );
        const accountCode = String(params.accountCode || '').trim();
        const [coa, balRes, periodLockRes] = await Promise.all([
          ensureBusinessCoa(env.DB, businessId),
          env.DB.prepare(
            `SELECT ab.account_code, ab.period_ym,
                    CASE WHEN COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0 OR COALESCE(ab.net_balance_minor, 0) != 0 THEN ROUND(COALESCE(ab.debit_total_minor, 0) / 100.0, 2) ELSE COALESCE(ab.debit_total, 0) END AS debit_total,
                    CASE WHEN COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0 OR COALESCE(ab.net_balance_minor, 0) != 0 THEN ROUND(COALESCE(ab.credit_total_minor, 0) / 100.0, 2) ELSE COALESCE(ab.credit_total, 0) END AS credit_total,
                    CASE WHEN COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0 OR COALESCE(ab.net_balance_minor, 0) != 0 THEN ROUND(COALESCE(ab.net_balance_minor, 0) / 100.0, 2) ELSE COALESCE(ab.net_balance, 0) END AS net_balance,
                    CASE WHEN COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0 OR COALESCE(ab.net_balance_minor, 0) != 0 THEN COALESCE(ab.debit_total_minor, 0) ELSE CAST(ROUND(COALESCE(ab.debit_total, 0) * 100) AS INTEGER) END AS debit_total_minor,
                    CASE WHEN COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0 OR COALESCE(ab.net_balance_minor, 0) != 0 THEN COALESCE(ab.credit_total_minor, 0) ELSE CAST(ROUND(COALESCE(ab.credit_total, 0) * 100) AS INTEGER) END AS credit_total_minor,
                    CASE WHEN COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0 OR COALESCE(ab.net_balance_minor, 0) != 0 THEN COALESCE(ab.net_balance_minor, 0) ELSE CAST(ROUND(COALESCE(ab.net_balance, 0) * 100) AS INTEGER) END AS net_balance_minor,
                    ab.updated_at
             FROM account_balances ab
             WHERE ab.business_id = ? AND ab.account_code = ?
             ORDER BY ab.period_ym DESC
             LIMIT 36`
          )
            .bind(businessId, accountCode)
            .all<StoredAccountBalanceRow & { updated_at?: string }>(),
          env.DB.prepare(
            `SELECT period_ym, status FROM accounting_periods
             WHERE business_id = ?
             ORDER BY period_ym DESC
             LIMIT 36`
          )
            .bind(businessId)
            .all<{ period_ym: string; status: AccountingPeriodStatus }>(),
        ]);

        const account = coa.find((a) => a.account_code === accountCode);
        if (!account) {
          throw new GuardError(404, 'UNKNOWN_ACCOUNT', `Account '${accountCode}' not found.`);
        }
        const lockMap = new Map(
          (periodLockRes.results || []).map((p) => [p.period_ym, p.status])
        );

        const periods = (balRes.results || []).map((row) => ({
          ...row,
          period_status: lockMap.get(row.period_ym) || 'OPEN',
        }));

        return jsonResponse({
          ok: true,
          business_id: businessId,
          account,
          periods,
        });
      }
    );

    router.get(
      '/api/v2/accounting/gl/accounts/:accountCode/periods/:periodYm/journals',
      async ({ request, env, url, params }) => {
        const ctx = await requireBusiness(request, env);
        requirePermission(ctx, 'reports.view');
        const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
        const accountCode = String(params.accountCode || '').trim();
        const periodYm = String(params.periodYm || '').trim();
        if (!/^\d{4}-\d{2}$/.test(periodYm)) {
          throw new GuardError(400, 'INVALID_PERIOD', 'periodYm must be YYYY-MM.');
        }

        const limit = Math.max(
          1,
          Math.min(100, Math.trunc(Number(url.searchParams.get('limit') || 50)))
        );
        const offset = Math.max(0, Math.trunc(Number(url.searchParams.get('offset') || 0)));

        const res = await env.DB.prepare(
          `SELECT jl.id AS line_id, jl.journal_id, jl.branch_id AS line_branch_id,
                  CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN ROUND(COALESCE(jl.debit_minor, 0) / 100.0, 2) ELSE COALESCE(jl.debit_kes, 0) END AS debit_kes,
                  CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN ROUND(COALESCE(jl.credit_minor, 0) / 100.0, 2) ELSE COALESCE(jl.credit_kes, 0) END AS credit_kes,
                  CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN COALESCE(jl.debit_minor, 0) ELSE CAST(ROUND(COALESCE(jl.debit_kes, 0) * 100) AS INTEGER) END AS debit_minor,
                  CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN COALESCE(jl.credit_minor, 0) ELSE CAST(ROUND(COALESCE(jl.credit_kes, 0) * 100) AS INTEGER) END AS credit_minor,
                  jl.line_memo, jl.dimension_tag,
                  je.entry_date, je.period_ym, je.source_type, je.source_id, je.memo,
                  je.entry_kind, je.reversed_journal_id, je.reversed_by_journal_id,
                  je.is_suspense, je.suspense_cleared_by_journal_id, je.parent_journal_id,
                  je.created_by, je.created_at
           FROM journal_lines jl
           JOIN journal_entries je ON je.id = jl.journal_id AND je.business_id = jl.business_id
           WHERE jl.business_id = ? AND jl.account_code = ? AND jl.period_ym = ?
           ORDER BY je.entry_date DESC, je.created_at DESC, jl.id ASC
           LIMIT ? OFFSET ?`
        )
          .bind(businessId, accountCode, periodYm, limit, offset)
          .all<Record<string, unknown>>();

        const rows = res.results || [];
        return jsonResponse({
          ok: true,
          business_id: businessId,
          account_code: accountCode,
          period_ym: periodYm,
          count: rows.length,
          has_more: rows.length === limit,
          journals: rows,
        });
      }
    );

    router.get('/api/v2/accounting/gl/journals/:journalId', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const journalId = String(params.journalId || '').trim();

      const [journal, linesRes] = await Promise.all([
        env.DB.prepare(
          'SELECT * FROM journal_entries WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, journalId)
          .first<StoredJournalHeaderRow>(),
        env.DB.prepare(
          `SELECT jl.*, ca.name AS account_name, ca.account_type, ca.normal_side
           FROM journal_lines jl
           LEFT JOIN coa_accounts ca
             ON ca.business_id = jl.business_id AND ca.account_code = jl.account_code
           WHERE jl.business_id = ? AND jl.journal_id = ?
           ORDER BY jl.id ASC
           LIMIT 100`
        )
          .bind(businessId, journalId)
          .all<Record<string, unknown>>(),
      ]);

      if (!journal) {
        throw new GuardError(404, 'JOURNAL_NOT_FOUND', `Journal ${journalId} not found.`);
      }

      const sourceDocument = await resolveSourceDocument(env.DB, businessId, journal);
      return jsonResponse({
        ok: true,
        business_id: businessId,
        journal,
        lines: linesRes.results || [],
        source_document: sourceDocument,
      });
    });

    // Requirement (6): GL Integrity check & drift reports
    router.post('/api/v2/accounting/integrity/check', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);
      if (!idempotencyKey) {
        throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
      }

      const periodYm =
        typeof body.period_ym === 'string' && /^\d{4}-\d{2}$/.test(body.period_ym)
          ? body.period_ym
          : null;
      const repair = Boolean(body.repair);

      if (body.async_job === true) {
        const bus = new D1JobBus(env.DB);
        const enqueued = await bus.enqueue({
          business_id: businessId,
          branch_id: ctx.branch_ids[0] || 'main',
          type: 'gl_integrity_check',
          payload: { period_ym: periodYm, repair },
          idempotency_key: idempotencyKey,
        });
        return jsonResponse({
          ok: true,
          business_id: businessId,
          queued: true,
          job: enqueued.job,
          deduplicated: enqueued.deduplicated,
        });
      }

      const result = await runGlIntegrityCheck(env.DB, {
        businessId,
        periodYm,
        repair,
        actorUid: ctx.staff_id || ctx.uid,
      });

      return jsonResponse({ ok: true, ...result });
    });

    router.get('/api/v2/accounting/integrity/runs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB.prepare(
        `SELECT id, business_id, period_ym, status, checked_accounts, drift_count,
                unbalanced_journals_count, total_drift_minor, report_json, repaired,
                checked_by, checked_at
         FROM gl_integrity_runs
         WHERE business_id = ?
         ORDER BY checked_at DESC
         LIMIT 20`
      )
        .bind(businessId)
        .all<Record<string, unknown>>();
      return jsonResponse({ ok: true, business_id: businessId, runs: res.results || [] });
    });
  },
};
