import { normalizeStatementMatrix, StatementNormalizeError } from '../../../src/shared/bankReconciliation/normalizer.ts';
import {
  BankReconDomainError,
  buildFeeOrInterestJournalInput,
  buildUnreconciledReport,
  computePeriodSignoffMetrics,
  runAutoMatch,
} from '../../../src/shared/bankReconciliation/reconcileEngine.ts';
import type {
  BankReconciliationRuleRow,
  BankReconciliationSignoffRecord,
  BankStatementLineRecord,
  C2bPoolReconcileCandidate,
  LedgerReconcileCandidate,
  NormalizedStatementLineInput,
  ReconAccountCode,
  ReconJournalKind,
  StatementFormat,
} from '../../../src/shared/bankReconciliation/types.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import { kesToMinor, type TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  type BusinessContext,
} from '../_shared/guards.ts';
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

const MAX_D1_BATCH = 100;
const MAX_IMPORT_ROWS_PER_REQUEST = 250;
const IDEMPOTENCY_TTL_SEC = 86_400;

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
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
  const clean = typeof requested === 'string' ? requested.trim() : '';
  if (ctx.role !== 'admin') {
    if (clean && clean !== ctx.business_id) {
      throw new GuardError(
        403,
        'FORBIDDEN',
        'Tenancy violation: cannot access bank reconciliation for another business.'
      );
    }
    return ctx.business_id;
  }
  return clean || ctx.business_id;
}

function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  const clean =
    typeof requested === 'string' && requested.trim()
      ? requested.trim().slice(0, 48)
      : ctx.branch_ids[0] || 'main';
  if (
    ctx.role !== 'admin' &&
    clean !== 'main' &&
    ctx.branch_ids.length > 0 &&
    !ctx.branch_ids.includes(clean)
  ) {
    throw new GuardError(403, 'FORBIDDEN', `Branch '${clean}' does not belong to this business.`);
  }
  return clean;
}

function resolveAccountCode(raw: unknown): ReconAccountCode {
  const clean = String(raw || '1020').trim();
  if (clean === '1020' || clean === '1030') return clean;
  throw new GuardError(400, 'INVALID_ACCOUNT_CODE', 'account_code must be 1020 (M-Pesa) or 1030 (Bank).');
}

function resolvePeriodYm(raw: unknown): string {
  const clean = String(raw || '').trim();
  if (/^\d{4}-\d{2}$/.test(clean)) return clean;
  return new Date().toISOString().slice(0, 7);
}

function lastDayOfPeriod(periodYm: string): string {
  const [y, m] = periodYm.split('-').map((n) => Number.parseInt(n, 10));
  if (!y || !m) return new Date().toISOString().slice(0, 10);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function requireIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  const key = hdr || (typeof body.idempotency_key === 'string' ? body.idempotency_key.trim().slice(0, 128) : '');
  if (!key) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
  }
  return key;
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

function buildIdempotencyStatement(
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

async function runBatches(db: Env['DB'], stmts: D1Statement[]): Promise<void> {
  if (stmts.length === 0) return;
  for (let i = 0; i < stmts.length; i += MAX_D1_BATCH) {
    const chunk = stmts.slice(i, i + MAX_D1_BATCH);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

function rethrowReconError(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof BankReconDomainError || err instanceof StatementNormalizeError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

async function ensureReconRules(
  db: Env['DB'],
  businessId: string
): Promise<BankReconciliationRuleRow[]> {
  const res = await db
    .prepare(
      `SELECT id, business_id, rule_code, rule_name, numeric_value, text_value,
              effective_from, effective_to, verification_status, active, note, updated_at
       FROM bank_reconciliation_rules
       WHERE business_id = ? AND active = 1
       ORDER BY effective_from DESC
       LIMIT 60`
    )
    .bind(businessId)
    .all<BankReconciliationRuleRow>()
    .catch(() => ({ results: [] as BankReconciliationRuleRow[] }));

  const existing = res.results || [];
  if (existing.length > 0) return existing;

  const nowIso = new Date().toISOString();
  const seeds: Array<{
    id: string;
    code: string;
    name: string;
    num: number;
    text: string;
    note: string;
  }> = [
    {
      id: `brr_win_${businessId}`,
      code: 'RECON_DATE_WINDOW_DAYS',
      name: 'Date Window (+/- Days) for Statement vs Ledger Matching',
      num: 3,
      text: '3',
      note: 'Maximum posting date lag in days between statement date and GL entry date.',
    },
    {
      id: `brr_min_${businessId}`,
      code: 'RECON_AUTO_MATCH_MIN_BPS',
      name: 'Minimum Confidence Score (bps) Required for Auto-Match',
      num: 8500,
      text: '85%',
      note: 'Confidence threshold (0-10000 bps) required before auto-matching statement lines.',
    },
    {
      id: `brr_fuz_${businessId}`,
      code: 'RECON_FUZZY_NAME_MIN_BPS',
      name: 'Minimum Fuzzy Name Similarity (bps) for Counterparty Boost',
      num: 5500,
      text: '55%',
      note: 'Minimum fuzzy counterparty/narrative similarity score (bps) for amount+date matches.',
    },
    {
      id: `brr_fee_${businessId}`,
      code: 'RECON_FEE_EXPENSE_ACCOUNT',
      name: 'Default Expense Account Code for Unmatched Bank/M-Pesa Fees',
      num: 5270,
      text: '5270',
      note: 'COA code debited on one-click fee journal creation.',
    },
    {
      id: `brr_int_${businessId}`,
      code: 'RECON_INTEREST_INCOME_ACCOUNT',
      name: 'Default Revenue Account Code for Unmatched Bank/M-Pesa Interest',
      num: 4120,
      text: '4120',
      note: 'COA code credited on one-click interest income journal creation.',
    },
    {
      id: `brr_tax_${businessId}`,
      code: 'RECON_FEE_TAX_TY_CD',
      name: 'Tax Type Code Applied to Bank/M-Pesa Fee Journals',
      num: 0,
      text: 'D',
      note: 'Looks up effective-dated tax_rate_rules; D = non-VATable / verify excise treatment.',
    },
  ];

  await runBatches(
    db,
    seeds.map((s) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO bank_reconciliation_rules (
            id, business_id, rule_code, rule_name, numeric_value, text_value,
            effective_from, effective_to, verification_status, active, note, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?)`
        )
        .bind(s.id, businessId, s.code, s.name, s.num, s.text, s.note, nowIso)
    )
  );

  return seeds.map((s) => ({
    id: s.id,
    business_id: businessId,
    rule_code: s.code,
    rule_name: s.name,
    numeric_value: s.num,
    text_value: s.text,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
    note: s.note,
    updated_at: nowIso,
  }));
}

interface RawJoinedGlRow {
  journal_line_id: string;
  journal_id: string;
  entry_date: string;
  period_ym: string;
  branch_id: string | null;
  account_code: string;
  source_type: string;
  source_id: string | null;
  memo: string;
  line_memo: string | null;
  debit_minor: number;
  credit_minor: number;
  debit_kes: number;
  credit_kes: number;
}

interface RawC2bPoolRow {
  trans_id: string;
  short_code: string;
  amount: number;
  bill_ref: string | null;
  payer_name: string | null;
  msisdn: string | null;
  trans_time: string | null;
  status: string;
  claimed_receipt_id: string | null;
  received_at: string;
}

async function fetchReconWorkspaceData(
  db: Env['DB'],
  businessId: string,
  accountCode: ReconAccountCode,
  periodYm: string
): Promise<{
  rules: BankReconciliationRuleRow[];
  statement_lines: BankStatementLineRecord[];
  ledger_candidates: LedgerReconcileCandidate[];
  c2b_pool: C2bPoolReconcileCandidate[];
  gl_closing_minor: number;
  signoff: BankReconciliationSignoffRecord | null;
}> {
  const [rules, stmtRes, glRes, balRow, c2bRes, signoffRow] = await Promise.all([
    ensureReconRules(db, businessId),
    db
      .prepare(
        `SELECT * FROM bank_statement_lines
         WHERE business_id = ? AND account_code = ? AND period_ym = ?
         ORDER BY tx_date DESC, line_no ASC
         LIMIT 250`
      )
      .bind(businessId, accountCode, periodYm)
      .all<BankStatementLineRecord>()
      .catch(() => ({ results: [] as BankStatementLineRecord[] })),
    db
      .prepare(
        `SELECT jl.id AS journal_line_id, jl.journal_id, je.entry_date, je.period_ym,
                COALESCE(jl.branch_id, je.branch_id, 'main') AS branch_id,
                jl.account_code, je.source_type, je.source_id, je.memo, jl.line_memo,
                COALESCE(jl.debit_minor, 0) AS debit_minor,
                COALESCE(jl.credit_minor, 0) AS credit_minor,
                COALESCE(jl.debit_kes, 0) AS debit_kes,
                COALESCE(jl.credit_kes, 0) AS credit_kes
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.journal_id AND je.business_id = jl.business_id
         WHERE jl.business_id = ? AND jl.account_code = ? AND jl.period_ym = ?
           AND je.reversed_by_journal_id IS NULL
         ORDER BY je.entry_date DESC, jl.id ASC
         LIMIT 300`
      )
      .bind(businessId, accountCode, periodYm)
      .all<RawJoinedGlRow>()
      .catch(() => ({ results: [] as RawJoinedGlRow[] })),
    db
      .prepare(
        `SELECT COALESCE(SUM(
           CASE
             WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
             THEN COALESCE(net_balance_minor, 0)
             ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER)
           END
         ), 0) AS closing_minor
         FROM account_balances
         WHERE business_id = ? AND account_code = ? AND period_ym <= ?`
      )
      .bind(businessId, accountCode, periodYm)
      .first<{ closing_minor: number }>()
      .catch(() => ({ closing_minor: 0 })),
    accountCode === '1020'
      ? db
          .prepare(
            `SELECT trans_id, short_code, amount, bill_ref, payer_name, msisdn, trans_time,
                    status, claimed_receipt_id, received_at
             FROM mpesa_c2b_pool
             WHERE uid = ?
             ORDER BY received_at DESC
             LIMIT 150`
          )
          .bind(businessId)
          .all<RawC2bPoolRow>()
          .catch(() => ({ results: [] as RawC2bPoolRow[] }))
      : Promise.resolve({ results: [] as RawC2bPoolRow[] }),
    db
      .prepare(
        `SELECT * FROM bank_reconciliation_signoffs
         WHERE business_id = ? AND account_code = ? AND period_ym = ?
         LIMIT 1`
      )
      .bind(businessId, accountCode, periodYm)
      .first<BankReconciliationSignoffRecord>()
      .catch(() => null),
  ]);

  const statementLines = stmtRes.results || [];
  const matchedGlIds = new Set<string>(
    statementLines.filter((l) => l.matched_journal_line_id).map((l) => String(l.matched_journal_line_id))
  );

  const ledgerCandidates: LedgerReconcileCandidate[] = (glRes.results || []).map((row) => {
    const drMinor = row.debit_minor > 0 ? row.debit_minor : kesToMinor(row.debit_kes);
    const crMinor = row.credit_minor > 0 ? row.credit_minor : kesToMinor(row.credit_kes);
    const isDebit = drMinor >= crMinor;
    return {
      journal_line_id: row.journal_line_id,
      journal_id: row.journal_id,
      entry_date: row.entry_date,
      period_ym: row.period_ym,
      branch_id: row.branch_id || 'main',
      account_code: accountCode,
      source_type: row.source_type,
      source_id: row.source_id,
      memo: row.memo,
      line_memo: row.line_memo,
      direction: isDebit ? 'CREDIT' : 'DEBIT',
      amount_minor: isDebit ? drMinor : crMinor,
      already_matched: matchedGlIds.has(row.journal_line_id),
    };
  });

  const c2bPool: C2bPoolReconcileCandidate[] = (c2bRes.results || []).map((c) => {
    const rawDate = String(c.trans_time || c.received_at || '').trim();
    const transDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
      ? rawDate.slice(0, 10)
      : String(c.received_at || '').slice(0, 10);
    return {
      trans_id: c.trans_id,
      short_code: c.short_code,
      amount_minor: kesToMinor(Number(c.amount || 0)),
      bill_ref: c.bill_ref,
      payer_name: c.payer_name,
      msisdn: c.msisdn,
      trans_date: transDate,
      received_at: c.received_at,
      status: c.status === 'CLAIMED' ? 'CLAIMED' : 'UNCLAIMED',
      claimed_receipt_id: c.claimed_receipt_id,
    };
  });

  return {
    rules,
    statement_lines: statementLines,
    ledger_candidates: ledgerCandidates,
    c2b_pool: c2bPool,
    gl_closing_minor: Math.trunc(Number(balRow?.closing_minor || 0)),
    signoff: signoffRow,
  };
}

export const bankReconciliationModule: WorkerModule = {
  name: 'bankReconciliation',

  register(router) {
    // 1. Workspace summary (statement lines, GL candidates, C2B pool, rules, sign-off)
    router.get('/api/v2/bank-reconciliation/summary', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      requirePermission(ctx, 'reports.view');

      const accountCode = resolveAccountCode(url.searchParams.get('account_code'));
      const periodYm = resolvePeriodYm(url.searchParams.get('period_ym'));

      const data = await fetchReconWorkspaceData(env.DB, businessId, accountCode, periodYm);
      const report = buildUnreconciledReport({
        business_id: businessId,
        account_code: accountCode,
        period_ym: periodYm,
        statement_lines: data.statement_lines,
        ledger_candidates: data.ledger_candidates,
        c2b_pool: data.c2b_pool,
      });

      const importsRes = await env.DB.prepare(
        `SELECT * FROM bank_statement_imports
         WHERE business_id = ? AND account_code = ?
         ORDER BY created_at DESC
         LIMIT 20`
      )
        .bind(businessId, accountCode)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] }));

      return jsonResponse({
        ok: true,
        business_id: businessId,
        account_code: accountCode,
        period_ym: periodYm,
        gl_closing_minor: data.gl_closing_minor,
        rules: data.rules,
        statement_lines: data.statement_lines,
        ledger_candidates: data.ledger_candidates,
        c2b_pool: data.c2b_pool,
        unreconciled_report: report,
        signoff: data.signoff,
        recent_imports: importsRes.results || [],
      });
    });

    // 2. Import normalized CSV / Excel statement lines into bank_statement_lines
    router.post('/api/v2/bank-reconciliation/import', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, deduplicated: true });
      }

      const accountCode = resolveAccountCode(body.account_code);
      const fileName = String(body.file_name || 'statement.csv').trim().slice(0, 120) || 'statement.csv';
      const fileHash = String(body.file_hash || idempotencyKey).trim().slice(0, 128);
      const formatOverride = (String(body.statement_format || 'AUTO').trim().toUpperCase()) as StatementFormat | 'AUTO';

      let normalizedLines: NormalizedStatementLineInput[] = [];
      let detectedFormat: StatementFormat =
        formatOverride === 'AUTO'
          ? accountCode === '1020'
            ? 'MPESA_TILL_CSV'
            : 'KENYA_BANK_CSV'
          : formatOverride;

      try {
        if (Array.isArray(body.matrix)) {
          const matrix = body.matrix
            .slice(0, MAX_IMPORT_ROWS_PER_REQUEST + 25)
            .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : []));
          const batch = normalizeStatementMatrix({
            rows: matrix,
            accountCode,
            formatOverride,
            fileName,
          });
          normalizedLines = batch.lines;
          detectedFormat = batch.format;
        } else if (Array.isArray(body.lines)) {
          if (body.lines.length === 0 || body.lines.length > MAX_IMPORT_ROWS_PER_REQUEST) {
            throw new GuardError(
              400,
              'INVALID_BATCH_SIZE',
              `Send between 1 and ${MAX_IMPORT_ROWS_PER_REQUEST} statement lines per import batch.`
            );
          }
          normalizedLines = (body.lines as Array<Record<string, unknown>>).map((raw, idx) => {
            const amountMinor = Math.trunc(Number(raw.amount_minor || 0));
            const txDate = String(raw.tx_date || '').trim().slice(0, 10);
            const direction = raw.direction === 'DEBIT' ? 'DEBIT' : 'CREDIT';
            if (!/^\d{4}-\d{2}-\d{2}$/.test(txDate) || !Number.isInteger(amountMinor) || amountMinor <= 0) {
              throw new GuardError(400, 'INVALID_LINE', `Statement line #${idx + 1} has invalid date or amount_minor.`);
            }
            const desc = String(raw.description || '').trim().slice(0, 220) || 'Statement line';
            const extRef = typeof raw.external_ref === 'string' && raw.external_ref.trim() ? raw.external_ref.trim().slice(0, 64) : null;
            const fp = String(raw.line_fingerprint || `${accountCode}:${txDate}:${direction}:${amountMinor}:${extRef || idx}`).slice(0, 96);
            return {
              line_no: Math.trunc(Number(raw.line_no || idx + 1)),
              tx_date: txDate,
              period_ym: periodYmFromDate(txDate),
              value_date: typeof raw.value_date === 'string' ? raw.value_date.slice(0, 10) : txDate,
              external_ref: extRef,
              counterparty_name:
                typeof raw.counterparty_name === 'string' && raw.counterparty_name.trim()
                  ? raw.counterparty_name.trim().slice(0, 120)
                  : null,
              description: desc,
              direction,
              amount_minor: amountMinor,
              running_balance_minor:
                raw.running_balance_minor !== undefined && raw.running_balance_minor !== null
                  ? Math.trunc(Number(raw.running_balance_minor))
                  : null,
              line_fingerprint: fp,
              raw_json: typeof raw.raw_json === 'string' ? raw.raw_json.slice(0, 500) : null,
            };
          });
        } else {
          throw new GuardError(400, 'MISSING_LINES', 'Provide normalized lines or a parsed statement matrix.');
        }
      } catch (err) {
        rethrowReconError(err);
      }

      if (normalizedLines.length > MAX_IMPORT_ROWS_PER_REQUEST) {
        throw new GuardError(
          400,
          'BATCH_TOO_LARGE',
          `Maximum ${MAX_IMPORT_ROWS_PER_REQUEST} rows per import call; split larger statements into chunks.`
        );
      }

      await ensureBusinessCoa(env.DB, businessId);
      const importId = makeId('bimp');
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;

      const fingerprints = normalizedLines.map((l) => l.line_fingerprint);
      const existingFps = new Set<string>();
      for (let i = 0; i < fingerprints.length; i += 80) {
        const chunk = fingerprints.slice(i, i + 80);
        const ph = chunk.map(() => '?').join(', ');
        const fpRes = await env.DB.prepare(
          `SELECT line_fingerprint FROM bank_statement_lines
           WHERE business_id = ? AND account_code = ? AND line_fingerprint IN (${ph})`
        )
          .bind(businessId, accountCode, ...chunk)
          .all<{ line_fingerprint: string }>()
          .catch(() => ({ results: [] as Array<{ line_fingerprint: string }> }));
        for (const r of fpRes.results || []) existingFps.add(r.line_fingerprint);
      }

      const toInsert = normalizedLines.filter((l) => !existingFps.has(l.line_fingerprint));
      const skippedDupCount = normalizedLines.length - toInsert.length;

      const resultPayload = {
        ok: true,
        import_id: importId,
        business_id: businessId,
        account_code: accountCode,
        statement_format: detectedFormat,
        row_count: normalizedLines.length,
        inserted_count: toInsert.length,
        skipped_duplicate_count: skippedDupCount,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO bank_statement_imports (
            id, business_id, branch_id, account_code, statement_format, file_name,
            file_hash, row_count, inserted_count, skipped_duplicate_count,
            idempotency_key, imported_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          importId,
          businessId,
          branchId,
          accountCode,
          detectedFormat,
          fileName,
          fileHash,
          normalizedLines.length,
          toInsert.length,
          skippedDupCount,
          idempotencyKey,
          actorUid,
          nowIso
        ),
      ];

      for (const ln of toInsert) {
        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO bank_statement_lines (
              id, business_id, branch_id, import_id, account_code, statement_format,
              line_no, tx_date, period_ym, value_date, external_ref, counterparty_name,
              description, direction, amount_minor, running_balance_minor,
              line_fingerprint, match_status, match_confidence_bps, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNMATCHED', 0, ?, ?)`
          ).bind(
            makeId('bsl'),
            businessId,
            branchId,
            importId,
            accountCode,
            detectedFormat,
            ln.line_no,
            ln.tx_date,
            ln.period_ym,
            ln.value_date || ln.tx_date,
            ln.external_ref || null,
            ln.counterparty_name || null,
            ln.description,
            ln.direction,
            ln.amount_minor,
            ln.running_balance_minor ?? null,
            ln.line_fingerprint,
            nowIso,
            nowIso
          )
        );
      }

      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'bank_statement_imports',
          importId,
          resultPayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(resultPayload, 201);
    });

    // 3. Auto-match unmatched lines against GL (1020/1030) and C2B unclaimed pool
    router.post('/api/v2/bank-reconciliation/auto-match', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requirePermission(ctx, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, deduplicated: true });
      }

      const accountCode = resolveAccountCode(body.account_code);
      const periodYm = resolvePeriodYm(body.period_ym);
      const claimMatchedC2b = Boolean(body.claim_c2b_pool);
      const data = await fetchReconWorkspaceData(env.DB, businessId, accountCode, periodYm);

      let autoResult: ReturnType<typeof runAutoMatch>;
      try {
        autoResult = runAutoMatch({
          statementLines: data.statement_lines,
          ledgerCandidates: data.ledger_candidates,
          c2bPoolCandidates: data.c2b_pool,
          rules: data.rules,
          asOfDate: lastDayOfPeriod(periodYm),
        });
      } catch (err) {
        rethrowReconError(err);
      }

      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const stmts: D1Statement[] = [];

      for (const prop of autoResult.proposals) {
        const m = prop.best_match;
        stmts.push(
          env.DB.prepare(
            `UPDATE bank_statement_lines
             SET match_status = 'AUTO_MATCHED',
                 matched_target_type = ?,
                 matched_journal_id = ?,
                 matched_journal_line_id = ?,
                 matched_c2b_trans_id = ?,
                 match_confidence_bps = ?,
                 match_reason = ?,
                 matched_by = ?,
                 matched_at = ?,
                 updated_at = ?
             WHERE id = ? AND business_id = ? AND match_status = 'UNMATCHED'`
          ).bind(
            m.target_type,
            m.journal_id || null,
            m.target_type === 'JOURNAL_LINE' ? m.target_id : null,
            m.c2b_trans_id || null,
            m.confidence_bps,
            m.reason.slice(0, 180),
            actorUid,
            nowIso,
            nowIso,
            prop.statement_line_id,
            businessId
          )
        );

        if (claimMatchedC2b && m.target_type === 'C2B_POOL' && m.c2b_trans_id) {
          stmts.push(
            env.DB.prepare(
              `UPDATE mpesa_c2b_pool
               SET status = 'CLAIMED',
                   claimed_receipt_id = COALESCE(claimed_receipt_id, ?)
               WHERE uid = ? AND trans_id = ? AND status = 'UNCLAIMED'`
            ).bind(`RECON:${prop.statement_line_id}`, businessId, m.c2b_trans_id)
          );
        }
      }

      const resultPayload = {
        ok: true,
        business_id: businessId,
        account_code: accountCode,
        period_ym: periodYm,
        matched_count: autoResult.proposals.length,
        ambiguous_count: autoResult.ambiguous_line_ids.length,
        proposals: autoResult.proposals,
      };

      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'bank_statement_lines',
          `${accountCode}:${periodYm}`,
          resultPayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(resultPayload);
    });

    // 4. Manual match against a GL journal line or C2B unclaimed pool entry
    router.post('/api/v2/bank-reconciliation/manual-match', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requirePermission(ctx, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, deduplicated: true });
      }

      const lineId = String(body.statement_line_id || '').trim();
      const targetType = String(body.target_type || '').trim().toUpperCase();
      if (!lineId || (targetType !== 'JOURNAL_LINE' && targetType !== 'C2B_POOL')) {
        throw new GuardError(
          400,
          'INVALID_MATCH_REQUEST',
          'Provide statement_line_id and target_type (JOURNAL_LINE or C2B_POOL).'
        );
      }

      const stmtLine = await env.DB.prepare(
        `SELECT * FROM bank_statement_lines WHERE id = ? AND business_id = ? LIMIT 1`
      )
        .bind(lineId, businessId)
        .first<BankStatementLineRecord>();

      if (!stmtLine) {
        throw new GuardError(404, 'LINE_NOT_FOUND', 'Statement line not found.');
      }
      if (stmtLine.match_status !== 'UNMATCHED') {
        throw new GuardError(409, 'ALREADY_MATCHED', `Statement line is already ${stmtLine.match_status}.`);
      }

      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const note = typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 180)
        : 'Manual reconciliation match';

      const stmts: D1Statement[] = [];
      let matchedJournalId: string | null = null;
      let matchedJournalLineId: string | null = null;
      let matchedC2bTransId: string | null = null;

      if (targetType === 'JOURNAL_LINE') {
        const journalLineId = String(body.journal_line_id || '').trim();
        if (!journalLineId) {
          throw new GuardError(400, 'MISSING_TARGET', 'journal_line_id is required.');
        }
        const glRow = await env.DB.prepare(
          `SELECT id, journal_id, account_code FROM journal_lines
           WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(journalLineId, businessId)
          .first<{ id: string; journal_id: string; account_code: string }>();

        if (!glRow) {
          throw new GuardError(404, 'GL_LINE_NOT_FOUND', 'Target journal line not found.');
        }
        if (glRow.account_code !== stmtLine.account_code) {
          throw new GuardError(
            400,
            'ACCOUNT_MISMATCH',
            `Journal line belongs to account ${glRow.account_code}, expected ${stmtLine.account_code}.`
          );
        }
        const alreadyUsed = await env.DB.prepare(
          `SELECT id FROM bank_statement_lines
           WHERE business_id = ? AND matched_journal_line_id = ? LIMIT 1`
        )
          .bind(businessId, journalLineId)
          .first<{ id: string }>();
        if (alreadyUsed) {
          throw new GuardError(409, 'GL_LINE_ALREADY_MATCHED', 'Target journal line is already matched.');
        }
        matchedJournalId = glRow.journal_id;
        matchedJournalLineId = glRow.id;
      } else {
        if (stmtLine.account_code !== '1020') {
          throw new GuardError(400, 'C2B_ONLY_1020', 'M-Pesa C2B pool matches apply only to account 1020.');
        }
        const transId = String(body.c2b_trans_id || '').trim();
        if (!transId) {
          throw new GuardError(400, 'MISSING_TARGET', 'c2b_trans_id is required.');
        }
        const c2bRow = await env.DB.prepare(
          `SELECT trans_id, status FROM mpesa_c2b_pool WHERE uid = ? AND trans_id = ? LIMIT 1`
        )
          .bind(businessId, transId)
          .first<{ trans_id: string; status: string }>();
        if (!c2bRow) {
          throw new GuardError(404, 'C2B_NOT_FOUND', 'M-Pesa C2B pool item not found.');
        }
        matchedC2bTransId = c2bRow.trans_id;
        if (body.claim_c2b_pool !== false && c2bRow.status === 'UNCLAIMED') {
          stmts.push(
            env.DB.prepare(
              `UPDATE mpesa_c2b_pool
               SET status = 'CLAIMED',
                   claimed_receipt_id = COALESCE(claimed_receipt_id, ?)
               WHERE uid = ? AND trans_id = ? AND status = 'UNCLAIMED'`
            ).bind(`RECON:${stmtLine.id}`, businessId, transId)
          );
        }
      }

      stmts.push(
        env.DB.prepare(
          `UPDATE bank_statement_lines
           SET match_status = 'MANUAL_MATCHED',
               matched_target_type = ?,
               matched_journal_id = ?,
               matched_journal_line_id = ?,
               matched_c2b_trans_id = ?,
               match_confidence_bps = 10000,
               match_reason = ?,
               matched_by = ?,
               matched_at = ?,
               updated_at = ?
           WHERE id = ? AND business_id = ?`
        ).bind(
          targetType,
          matchedJournalId,
          matchedJournalLineId,
          matchedC2bTransId,
          note,
          actorUid,
          nowIso,
          nowIso,
          stmtLine.id,
          businessId
        )
      );

      const resultPayload = {
        ok: true,
        statement_line_id: stmtLine.id,
        match_status: 'MANUAL_MATCHED',
        matched_target_type: targetType,
        matched_journal_id: matchedJournalId,
        matched_journal_line_id: matchedJournalLineId,
        matched_c2b_trans_id: matchedC2bTransId,
      };

      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'bank_statement_lines',
          stmtLine.id,
          resultPayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(resultPayload);
    });

    // 5. Unmatch a statement line (excluding JOURNAL_CREATED which must be reversed in GL)
    router.post('/api/v2/bank-reconciliation/unmatch', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requirePermission(ctx, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const lineId = String(body.statement_line_id || '').trim();
      if (!lineId) throw new GuardError(400, 'MISSING_LINE_ID', 'statement_line_id is required.');

      const stmtLine = await env.DB.prepare(
        `SELECT * FROM bank_statement_lines WHERE id = ? AND business_id = ? LIMIT 1`
      )
        .bind(lineId, businessId)
        .first<BankStatementLineRecord>();

      if (!stmtLine) throw new GuardError(404, 'LINE_NOT_FOUND', 'Statement line not found.');
      if (stmtLine.match_status === 'JOURNAL_CREATED') {
        throw new GuardError(
          409,
          'JOURNAL_CREATED_LOCKED',
          'Statement line posted a GL journal; reverse the journal in Accounting Close instead.'
        );
      }

      const nowIso = new Date().toISOString();
      const resultPayload = { ok: true, statement_line_id: stmtLine.id, match_status: 'UNMATCHED' };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE bank_statement_lines
           SET match_status = 'UNMATCHED',
               matched_target_type = NULL,
               matched_journal_id = NULL,
               matched_journal_line_id = NULL,
               matched_c2b_trans_id = NULL,
               match_confidence_bps = 0,
               match_reason = NULL,
               matched_by = NULL,
               matched_at = NULL,
               updated_at = ?
           WHERE id = ? AND business_id = ?`
        ).bind(nowIso, stmtLine.id, businessId),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'bank_statement_lines',
          stmtLine.id,
          resultPayload,
          nowIso
        ),
      ]);

      return jsonResponse(resultPayload);
    });

    // 6. One-click creation of missing Fee (5270) or Interest (4120) journal from an unmatched statement line
    router.post('/api/v2/bank-reconciliation/create-journal', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, deduplicated: true });
      }

      const lineId = String(body.statement_line_id || '').trim();
      const kind = String(body.kind || '').trim().toUpperCase() as ReconJournalKind;
      if (!lineId || (kind !== 'BANK_FEE' && kind !== 'BANK_INTEREST')) {
        throw new GuardError(
          400,
          'INVALID_JOURNAL_KIND',
          'Provide statement_line_id and kind (BANK_FEE or BANK_INTEREST).'
        );
      }

      const stmtLine = await env.DB.prepare(
        `SELECT * FROM bank_statement_lines WHERE id = ? AND business_id = ? LIMIT 1`
      )
        .bind(lineId, businessId)
        .first<BankStatementLineRecord>();

      if (!stmtLine) throw new GuardError(404, 'LINE_NOT_FOUND', 'Statement line not found.');
      if (stmtLine.match_status !== 'UNMATCHED') {
        throw new GuardError(409, 'ALREADY_MATCHED', `Statement line is already ${stmtLine.match_status}.`);
      }

      const [coa, rules, taxRes] = await Promise.all([
        ensureBusinessCoa(env.DB, businessId),
        ensureReconRules(env.DB, businessId),
        env.DB.prepare(
          `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
           FROM tax_rate_rules
           ORDER BY effective_from DESC
           LIMIT 50`
        )
          .all<TaxRateRuleRow>()
          .catch(() => ({ results: [] as TaxRateRuleRow[] })),
      ]);

      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      let built: ReturnType<typeof buildFeeOrInterestJournalInput>;
      try {
        built = buildFeeOrInterestJournalInput({
          business_id: businessId,
          legal_entity_id: ctx.legal_entity_id,
          branch_id: stmtLine.branch_id || branchId,
          statement_line: stmtLine,
          kind,
          coa,
          rules,
          taxRules: taxRes.results || [],
          counterpart_account_code:
            typeof body.counterpart_account_code === 'string' && body.counterpart_account_code.trim()
              ? body.counterpart_account_code.trim()
              : undefined,
          tax_ty_cd:
            typeof body.tax_ty_cd === 'string' && body.tax_ty_cd.trim()
              ? body.tax_ty_cd.trim()
              : undefined,
          memo_override:
            typeof body.memo === 'string' && body.memo.trim() ? body.memo.trim() : undefined,
          created_by: actorUid,
          created_at: nowIso,
        });
      } catch (err) {
        rethrowReconError(err);
      }

      const bankLineIdx = built.postingInput.lines.findIndex(
        (l) => l.account_code === stmtLine.account_code
      );
      const bankLineId =
        bankLineIdx >= 0
          ? `${built.postingInput.id!}_l${bankLineIdx + 1}`
          : `${built.postingInput.id!}_l1`;

      const updateLineStmt = env.DB.prepare(
        `UPDATE bank_statement_lines
         SET match_status = 'JOURNAL_CREATED',
             matched_target_type = 'GENERATED_JOURNAL',
             matched_journal_id = ?,
             matched_journal_line_id = ?,
             match_confidence_bps = 10000,
             match_reason = ?,
             matched_by = ?,
             matched_at = ?,
             updated_at = ?
         WHERE id = ? AND business_id = ? AND match_status = 'UNMATCHED'`
      ).bind(
        built.postingInput.id!,
        bankLineId,
        `One-click ${kind} journal (${built.postingInput.id!})`,
        actorUid,
        nowIso,
        nowIso,
        stmtLine.id,
        businessId
      );

      const resultPayload = {
        ok: true,
        statement_line_id: stmtLine.id,
        journal_id: built.postingInput.id!,
        kind,
        net_minor: built.net_minor,
        tax_minor: built.tax_minor,
        total_minor: built.total_minor,
      };

      const posted = await postJournal(env.DB, built.postingInput, idempotencyKey, {
        coa,
        extraStatements: [
          updateLineStmt,
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'bank_statement_lines',
            stmtLine.id,
            resultPayload,
            nowIso
          ),
        ],
      });

      return jsonResponse({ ...resultPayload, posted_entry: posted.entry }, 201);
    });

    // 7. Unreconciled Items Report
    router.get('/api/v2/bank-reconciliation/unreconciled-report', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      requirePermission(ctx, 'reports.view');

      const accountCode = resolveAccountCode(url.searchParams.get('account_code'));
      const periodYm = resolvePeriodYm(url.searchParams.get('period_ym'));
      const data = await fetchReconWorkspaceData(env.DB, businessId, accountCode, periodYm);
      const report = buildUnreconciledReport({
        business_id: businessId,
        account_code: accountCode,
        period_ym: periodYm,
        statement_lines: data.statement_lines,
        ledger_candidates: data.ledger_candidates,
        c2b_pool: data.c2b_pool,
      });

      return jsonResponse({
        ok: true,
        gl_closing_minor: data.gl_closing_minor,
        signoff: data.signoff,
        report,
      });
    });

    // 8. Period Reconciliation Sign-Off
    router.post('/api/v2/bank-reconciliation/sign-off', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, deduplicated: true });
      }

      const accountCode = resolveAccountCode(body.account_code);
      const periodYm = resolvePeriodYm(body.period_ym);
      const status = body.status === 'REOPENED' ? 'REOPENED' : 'SIGNED_OFF';
      const stmtOpeningMinor = Math.trunc(Number(body.statement_opening_minor || 0));
      const stmtClosingMinor = Math.trunc(Number(body.statement_closing_minor || 0));
      const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 300) : null;

      const data = await fetchReconWorkspaceData(env.DB, businessId, accountCode, periodYm);
      const report = buildUnreconciledReport({
        business_id: businessId,
        account_code: accountCode,
        period_ym: periodYm,
        statement_lines: data.statement_lines,
        ledger_candidates: data.ledger_candidates,
        c2b_pool: data.c2b_pool,
      });
      const metrics = computePeriodSignoffMetrics({
        statement_closing_minor: stmtClosingMinor,
        gl_closing_minor: data.gl_closing_minor,
        report,
      });

      const signoffId = data.signoff?.id || makeId('bsign');
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;

      const signoffRecord: BankReconciliationSignoffRecord = {
        id: signoffId,
        business_id: businessId,
        branch_id: branchId,
        account_code: accountCode,
        period_ym: periodYm,
        statement_opening_minor: stmtOpeningMinor,
        statement_closing_minor: metrics.statement_closing_minor,
        gl_closing_minor: metrics.gl_closing_minor,
        unreconciled_statement_count: metrics.unreconciled_statement_count,
        unreconciled_statement_net_minor: metrics.unreconciled_statement_net_minor,
        unclaimed_c2b_count: metrics.unclaimed_c2b_count,
        unclaimed_c2b_minor: metrics.unclaimed_c2b_minor,
        variance_minor: metrics.variance_minor,
        status,
        notes,
        idempotency_key: idempotencyKey,
        signed_off_by: actorUid,
        signed_off_at: nowIso,
        updated_at: nowIso,
      };

      const resultPayload = { ok: true, signoff: signoffRecord };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO bank_reconciliation_signoffs (
            id, business_id, branch_id, account_code, period_ym,
            statement_opening_minor, statement_closing_minor, gl_closing_minor,
            unreconciled_statement_count, unreconciled_statement_net_minor,
            unclaimed_c2b_count, unclaimed_c2b_minor, variance_minor,
            status, notes, idempotency_key, signed_off_by, signed_off_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, account_code, period_ym) DO UPDATE SET
            statement_opening_minor = excluded.statement_opening_minor,
            statement_closing_minor = excluded.statement_closing_minor,
            gl_closing_minor = excluded.gl_closing_minor,
            unreconciled_statement_count = excluded.unreconciled_statement_count,
            unreconciled_statement_net_minor = excluded.unreconciled_statement_net_minor,
            unclaimed_c2b_count = excluded.unclaimed_c2b_count,
            unclaimed_c2b_minor = excluded.unclaimed_c2b_minor,
            variance_minor = excluded.variance_minor,
            status = excluded.status,
            notes = excluded.notes,
            idempotency_key = excluded.idempotency_key,
            signed_off_by = excluded.signed_off_by,
            signed_off_at = excluded.signed_off_at,
            updated_at = excluded.updated_at`
        ).bind(
          signoffRecord.id,
          signoffRecord.business_id,
          signoffRecord.branch_id,
          signoffRecord.account_code,
          signoffRecord.period_ym,
          signoffRecord.statement_opening_minor,
          signoffRecord.statement_closing_minor,
          signoffRecord.gl_closing_minor,
          signoffRecord.unreconciled_statement_count,
          signoffRecord.unreconciled_statement_net_minor,
          signoffRecord.unclaimed_c2b_count,
          signoffRecord.unclaimed_c2b_minor,
          signoffRecord.variance_minor,
          signoffRecord.status,
          signoffRecord.notes || null,
          signoffRecord.idempotency_key,
          signoffRecord.signed_off_by,
          signoffRecord.signed_off_at,
          signoffRecord.updated_at
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'bank_reconciliation_signoffs',
          signoffRecord.id,
          resultPayload,
          nowIso
        ),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: status === 'SIGNED_OFF' ? 'BANK_RECON_SIGNED_OFF' : 'BANK_RECON_REOPENED',
        entityType: 'bank_reconciliation_signoff',
        entityId: signoffRecord.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          account_code: accountCode,
          period_ym: periodYm,
          variance_minor: metrics.variance_minor,
          unreconciled_statement_count: metrics.unreconciled_statement_count,
        },
      }).catch(() => undefined);

      return jsonResponse(resultPayload);
    });

    // 9. Verify / update effective-dated reconciliation rules
    router.post('/api/v2/bank-reconciliation/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requirePermission(ctx, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const ruleCode = String(body.rule_code || '').trim();
      const ruleName = String(body.rule_name || ruleCode).trim().slice(0, 120);
      const numericValue = Math.trunc(Number(body.numeric_value || 0));
      const textValue = typeof body.text_value === 'string' ? body.text_value.trim().slice(0, 64) : null;
      const effectiveFrom = String(body.effective_from || new Date().toISOString().slice(0, 10)).trim().slice(0, 10);
      const verificationStatus = body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

      if (!ruleCode || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new GuardError(400, 'INVALID_RULE', 'Provide rule_code and effective_from (YYYY-MM-DD).');
      }

      const ruleId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : makeId('brr');
      const nowIso = new Date().toISOString();
      const resultPayload = {
        ok: true,
        rule: {
          id: ruleId,
          business_id: businessId,
          rule_code: ruleCode,
          rule_name: ruleName,
          numeric_value: numericValue,
          text_value: textValue,
          effective_from: effectiveFrom,
          effective_to: typeof body.effective_to === 'string' ? body.effective_to.slice(0, 10) : null,
          verification_status: verificationStatus,
          active: 1,
          note: typeof body.note === 'string' ? body.note.slice(0, 200) : null,
          updated_at: nowIso,
        },
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO bank_reconciliation_rules (
            id, business_id, rule_code, rule_name, numeric_value, text_value,
            effective_from, effective_to, verification_status, active, note, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            rule_name = excluded.rule_name,
            numeric_value = excluded.numeric_value,
            text_value = excluded.text_value,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            note = excluded.note,
            updated_at = excluded.updated_at`
        ).bind(
          ruleId,
          businessId,
          ruleCode,
          ruleName,
          numericValue,
          textValue,
          effectiveFrom,
          resultPayload.rule.effective_to,
          verificationStatus,
          resultPayload.rule.note,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'bank_reconciliation_rules',
          ruleId,
          resultPayload,
          nowIso
        ),
      ]);

      return jsonResponse(resultPayload);
    });
  },
};
