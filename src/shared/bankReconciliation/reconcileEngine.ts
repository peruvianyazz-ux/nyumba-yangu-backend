import {
  makeJournalId,
  type CoaAccountPostable,
  type PostingJournalInput,
  type PostingLineInput,
} from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  computeLineTaxMinor,
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord } from '../types.ts';
import type {
  AutoMatchProposal,
  BankReconciliationRuleRow,
  BankStatementLineRecord,
  C2bPoolReconcileCandidate,
  LedgerReconcileCandidate,
  MatchScoreCandidate,
  ReconAccountCode,
  ReconJournalKind,
  UnreconciledItemsReport,
} from './types.ts';

export const BANK_CHARGES_FEE_CODE = '5270';
export const INTEREST_INCOME_CODE = '4120';

export class BankReconDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'BankReconDomainError';
    this.code = code;
    this.status = status;
  }
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function absDateDiffDays(dateA: string, dateB: string): number {
  if (!isIsoDate(dateA) || !isIsoDate(dateB)) return 999;
  const [y1, m1, d1] = dateA.split('-').map((n) => Number.parseInt(n, 10));
  const [y2, m2, d2] = dateB.split('-').map((n) => Number.parseInt(n, 10));
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.abs(Math.round((ms2 - ms1) / 86_400_000));
}

export function resolveEffectiveReconRule(
  rules: readonly BankReconciliationRuleRow[],
  ruleCode: string,
  asOfDate: string
): BankReconciliationRuleRow | null {
  const cleanDate = isIsoDate(asOfDate) ? asOfDate : new Date().toISOString().slice(0, 10);
  const matching = rules
    .filter(
      (r) =>
        r.rule_code === ruleCode &&
        (r.active === true || Number(r.active) !== 0) &&
        r.effective_from <= cleanDate &&
        (!r.effective_to || r.effective_to >= cleanDate)
    )
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return matching[0] || null;
}

export function resolveReconMatchingPolicy(
  rules: readonly BankReconciliationRuleRow[],
  asOfDate: string
): {
  date_window_days: number;
  auto_match_min_bps: number;
  fuzzy_name_min_bps: number;
  fee_expense_account: string;
  interest_income_account: string;
  fee_tax_ty_cd: string;
} {
  const winRule = resolveEffectiveReconRule(rules, 'RECON_DATE_WINDOW_DAYS', asOfDate);
  const minRule = resolveEffectiveReconRule(rules, 'RECON_AUTO_MATCH_MIN_BPS', asOfDate);
  const fuzzyRule = resolveEffectiveReconRule(rules, 'RECON_FUZZY_NAME_MIN_BPS', asOfDate);
  const feeRule = resolveEffectiveReconRule(rules, 'RECON_FEE_EXPENSE_ACCOUNT', asOfDate);
  const intRule = resolveEffectiveReconRule(rules, 'RECON_INTEREST_INCOME_ACCOUNT', asOfDate);
  const taxRule = resolveEffectiveReconRule(rules, 'RECON_FEE_TAX_TY_CD', asOfDate);

  if (!winRule || !minRule || !fuzzyRule) {
    throw new BankReconDomainError(
      'MISSING_RECON_RULES',
      'Effective-dated bank reconciliation rules are missing for this date. Run migrations or configure rules first.',
      400
    );
  }

  return {
    date_window_days: Math.max(0, Math.min(31, Math.trunc(Number(winRule.numeric_value)))),
    auto_match_min_bps: Math.max(5000, Math.min(10000, Math.trunc(Number(minRule.numeric_value)))),
    fuzzy_name_min_bps: Math.max(1000, Math.min(10000, Math.trunc(Number(fuzzyRule.numeric_value)))),
    fee_expense_account: String(feeRule?.text_value || feeRule?.numeric_value || BANK_CHARGES_FEE_CODE).trim(),
    interest_income_account: String(intRule?.text_value || intRule?.numeric_value || INTEREST_INCOME_CODE).trim(),
    fee_tax_ty_cd: String(taxRule?.text_value || 'D').trim().toUpperCase(),
  };
}

function tokenizeName(raw: string): string[] {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => (t.length > 4 && t.endsWith('s') ? t.slice(0, -1) : t))
    .filter(
      (t) =>
        t.length >= 2 &&
        !/^(mpesa|m-pesa|paybill|till|from|to|paid|kes|ksh|bank|eft|rtgs|pesalink|charge|fee|receipt|payment|transfer|deposit|withdrawal|pos|sale|invoice|settlement|cheque|chq|ref|ltd|limited)$/.test(
          t
        )
    );
}

function bigrams(s: string): string[] {
  const clean = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (clean.length < 2) return clean ? [clean] : [];
  const out: string[] = [];
  for (let i = 0; i < clean.length - 1; i += 1) {
    out.push(clean.slice(i, i + 2));
  }
  return out;
}

/**
 * Lightweight token + bigram fuzzy similarity scaled to integer 0..10000 basis points.
 */
export function computeFuzzyNameScoreBps(a: string | null | undefined, b: string | null | undefined): number {
  const cleanA = String(a || '').trim().toLowerCase();
  const cleanB = String(b || '').trim().toLowerCase();
  if (!cleanA || !cleanB) return 0;
  if (cleanA === cleanB) return 10000;

  const tokensA = new Set(tokenizeName(cleanA));
  const tokensB = new Set(tokenizeName(cleanB));
  let tokenScoreBps = 0;
  if (tokensA.size > 0 && tokensB.size > 0) {
    let overlap = 0;
    for (const t of tokensA) {
      if (tokensB.has(t)) overlap += 1;
    }
    const union = tokensA.size + tokensB.size - overlap;
    if (union > 0) {
      tokenScoreBps = Math.round((overlap * 10000) / union);
    }
  }

  const bgA = bigrams(cleanA);
  const bgB = bigrams(cleanB);
  let diceBps = 0;
  if (bgA.length > 0 && bgB.length > 0) {
    const countsB = new Map<string, number>();
    for (const g of bgB) countsB.set(g, (countsB.get(g) || 0) + 1);
    let matches = 0;
    for (const g of bgA) {
      const c = countsB.get(g) || 0;
      if (c > 0) {
        matches += 1;
        countsB.set(g, c - 1);
      }
    }
    diceBps = Math.round((2 * matches * 10000) / (bgA.length + bgB.length));
  }

  return Math.max(0, Math.min(10000, Math.round(tokenScoreBps * 0.6 + diceBps * 0.4)));
}

function containsExactRef(ref: string | null | undefined, haystack: string | null | undefined): boolean {
  const cleanRef = String(ref || '').trim().toUpperCase();
  if (cleanRef.length < 4) return false;
  const target = String(haystack || '').trim().toUpperCase();
  if (!target) return false;
  if (target === cleanRef) return true;
  return target.includes(cleanRef);
}

export function scoreLedgerCandidate(opts: {
  line: Pick<BankStatementLineRecord, 'tx_date' | 'direction' | 'amount_minor' | 'external_ref' | 'counterparty_name' | 'description' | 'account_code'>;
  candidate: LedgerReconcileCandidate;
  dateWindowDays: number;
  fuzzyNameMinBps: number;
}): MatchScoreCandidate | null {
  const { line, candidate } = opts;
  if (candidate.account_code !== line.account_code) return null;
  if (candidate.direction !== line.direction) return null;
  if (candidate.amount_minor !== line.amount_minor) return null;

  const dateDiff = absDateDiffDays(line.tx_date, candidate.entry_date);
  const exactRef =
    containsExactRef(line.external_ref, candidate.source_id) ||
    containsExactRef(line.external_ref, candidate.memo) ||
    containsExactRef(line.external_ref, candidate.line_memo);

  if (!exactRef && dateDiff > opts.dateWindowDays) {
    return null;
  }

  const stmtName = line.counterparty_name || line.description;
  const glText = `${candidate.memo} ${candidate.line_memo || ''}`.trim();
  const fuzzyBps = computeFuzzyNameScoreBps(stmtName, glText);

  let confidenceBps = 0;
  const reasons: string[] = [];

  if (exactRef) {
    confidenceBps = dateDiff <= opts.dateWindowDays ? 9950 : 9400;
    reasons.push(`Exact reference ${line.external_ref}`);
    if (fuzzyBps >= opts.fuzzyNameMinBps) {
      confidenceBps = Math.min(10000, confidenceBps + 50);
    }
  } else {
    // Amount matches within date window: base 7000 + date proximity (up to +1200) + fuzzy name (up to +1800)
    const dateProximityBps =
      opts.dateWindowDays === 0
        ? 1200
        : Math.round(((opts.dateWindowDays - dateDiff) * 1200) / Math.max(1, opts.dateWindowDays));
    const fuzzyBonusBps = Math.round((fuzzyBps * 1800) / 10000);
    confidenceBps = 7000 + dateProximityBps + fuzzyBonusBps;
    reasons.push(`Exact amount within ${dateDiff}d`);
    if (fuzzyBps >= opts.fuzzyNameMinBps) {
      reasons.push(`Fuzzy match ${Math.round(fuzzyBps / 100)}%`);
    }
  }

  return {
    target_type: 'JOURNAL_LINE',
    target_id: candidate.journal_line_id,
    journal_id: candidate.journal_id,
    confidence_bps: Math.min(10000, confidenceBps),
    exact_ref_match: exactRef,
    date_diff_days: dateDiff,
    fuzzy_name_bps: fuzzyBps,
    reason: reasons.join(' · '),
  };
}

export function scoreC2bPoolCandidate(opts: {
  line: Pick<BankStatementLineRecord, 'tx_date' | 'direction' | 'amount_minor' | 'external_ref' | 'counterparty_name' | 'description' | 'account_code'>;
  c2b: C2bPoolReconcileCandidate;
  dateWindowDays: number;
  fuzzyNameMinBps: number;
}): MatchScoreCandidate | null {
  const { line, c2b } = opts;
  if (line.account_code !== '1020') return null;
  if (line.direction !== 'CREDIT') return null;
  if (c2b.amount_minor !== line.amount_minor) return null;

  const dateDiff = absDateDiffDays(line.tx_date, c2b.trans_date);
  const exactRef =
    containsExactRef(line.external_ref, c2b.trans_id) ||
    containsExactRef(line.external_ref, c2b.bill_ref);

  if (!exactRef && dateDiff > opts.dateWindowDays) {
    return null;
  }

  const stmtName = line.counterparty_name || line.description;
  const c2bText = `${c2b.payer_name || ''} ${c2b.bill_ref || ''}`.trim();
  const fuzzyBps = computeFuzzyNameScoreBps(stmtName, c2bText);

  let confidenceBps = 0;
  const reasons: string[] = [];
  if (exactRef) {
    confidenceBps = dateDiff <= opts.dateWindowDays ? 9950 : 9450;
    reasons.push(`Exact C2B TransID ${c2b.trans_id}`);
  } else {
    const dateProximityBps =
      opts.dateWindowDays === 0
        ? 1200
        : Math.round(((opts.dateWindowDays - dateDiff) * 1200) / Math.max(1, opts.dateWindowDays));
    const fuzzyBonusBps = Math.round((fuzzyBps * 1800) / 10000);
    confidenceBps = 7000 + dateProximityBps + fuzzyBonusBps;
    reasons.push(`C2B Pool amount within ${dateDiff}d`);
    if (fuzzyBps >= opts.fuzzyNameMinBps) {
      reasons.push(`Payer fuzzy ${Math.round(fuzzyBps / 100)}%`);
    }
  }

  return {
    target_type: 'C2B_POOL',
    target_id: c2b.trans_id,
    c2b_trans_id: c2b.trans_id,
    confidence_bps: Math.min(10000, confidenceBps),
    exact_ref_match: exactRef,
    date_diff_days: dateDiff,
    fuzzy_name_bps: fuzzyBps,
    reason: reasons.join(' · '),
  };
}

export function runAutoMatch(opts: {
  statementLines: readonly BankStatementLineRecord[];
  ledgerCandidates: readonly LedgerReconcileCandidate[];
  c2bPoolCandidates: readonly C2bPoolReconcileCandidate[];
  rules: readonly BankReconciliationRuleRow[];
  asOfDate: string;
}): {
  proposals: AutoMatchProposal[];
  ambiguous_line_ids: string[];
  policy_used: ReturnType<typeof resolveReconMatchingPolicy>;
} {
  const policy = resolveReconMatchingPolicy(opts.rules, opts.asOfDate);
  const usedJournalLineIds = new Set<string>(
    opts.ledgerCandidates.filter((c) => c.already_matched).map((c) => c.journal_line_id)
  );
  const usedC2bIds = new Set<string>();
  const proposals: AutoMatchProposal[] = [];
  const ambiguousIds: string[] = [];

  const unmatchedLines = opts.statementLines.filter((l) => l.match_status === 'UNMATCHED');

  for (const line of unmatchedLines) {
    const scored: MatchScoreCandidate[] = [];

    for (const gl of opts.ledgerCandidates) {
      if (usedJournalLineIds.has(gl.journal_line_id)) continue;
      const s = scoreLedgerCandidate({
        line,
        candidate: gl,
        dateWindowDays: policy.date_window_days,
        fuzzyNameMinBps: policy.fuzzy_name_min_bps,
      });
      if (s && s.confidence_bps >= policy.auto_match_min_bps) {
        scored.push(s);
      }
    }

    for (const c2b of opts.c2bPoolCandidates) {
      if (c2b.status !== 'UNCLAIMED' || usedC2bIds.has(c2b.trans_id)) continue;
      const s = scoreC2bPoolCandidate({
        line,
        c2b,
        dateWindowDays: policy.date_window_days,
        fuzzyNameMinBps: policy.fuzzy_name_min_bps,
      });
      if (s && s.confidence_bps >= policy.auto_match_min_bps) {
        scored.push(s);
      }
    }

    if (scored.length === 0) continue;

    scored.sort((a, b) => {
      if (b.confidence_bps !== a.confidence_bps) return b.confidence_bps - a.confidence_bps;
      if (a.exact_ref_match !== b.exact_ref_match) return a.exact_ref_match ? -1 : 1;
      return a.date_diff_days - b.date_diff_days;
    });

    const top = scored[0];
    const second = scored[1];
    // Prevent ambiguous auto-match when two distinct targets tie at identical confidence without exact reference
    if (second && second.confidence_bps === top.confidence_bps && !top.exact_ref_match) {
      ambiguousIds.push(line.id);
      continue;
    }

    if (top.target_type === 'JOURNAL_LINE') {
      usedJournalLineIds.add(top.target_id);
    } else if (top.c2b_trans_id) {
      usedC2bIds.add(top.c2b_trans_id);
    }

    proposals.push({
      statement_line_id: line.id,
      best_match: top,
    });
  }

  return {
    proposals,
    ambiguous_line_ids: ambiguousIds,
    policy_used: policy,
  };
}

export function buildFeeOrInterestJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  statement_line: Pick<
    BankStatementLineRecord,
    'id' | 'account_code' | 'tx_date' | 'direction' | 'amount_minor' | 'description' | 'external_ref'
  >;
  kind: ReconJournalKind;
  coa: readonly CoaAccountPostable[];
  rules: readonly BankReconciliationRuleRow[];
  taxRules: readonly TaxRateRuleRow[];
  counterpart_account_code?: string;
  tax_ty_cd?: string;
  memo_override?: string;
  created_by: string;
  created_at?: string;
}): {
  postingInput: PostingJournalInput;
  erpPreview: JournalEntryRecord;
  net_minor: number;
  tax_minor: number;
  total_minor: number;
} {
  const { statement_line } = opts;
  const amountMinor = Math.trunc(Number(statement_line.amount_minor || 0));
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new BankReconDomainError('INVALID_AMOUNT', 'Statement line amount must be a positive integer in minor units.');
  }

  const policy = resolveReconMatchingPolicy(opts.rules, statement_line.tx_date);
  const coaByCode = new Map(opts.coa.map((c) => [c.account_code, c]));
  const isPostableActive = (code: string): boolean => {
    const acct = coaByCode.get(code);
    if (!acct) return false;
    const active = acct.active === true || Number(acct.active) !== 0;
    const postable = acct.is_postable === undefined || acct.is_postable === true || Number(acct.is_postable) !== 0;
    return active && postable;
  };

  if (!isPostableActive(statement_line.account_code)) {
    throw new BankReconDomainError(
      'INVALID_BANK_ACCOUNT',
      `Account '${statement_line.account_code}' is not active/postable in Chart of Accounts.`
    );
  }

  let postingLines: PostingLineInput[] = [];
  let netMinor = amountMinor;
  let taxMinor = 0;

  if (opts.kind === 'BANK_FEE') {
    if (statement_line.direction !== 'DEBIT') {
      throw new BankReconDomainError(
        'DIRECTION_MISMATCH',
        'Bank/M-Pesa fee journals can only be created from DEBIT (money-out) statement lines.'
      );
    }
    const feeAccount = (opts.counterpart_account_code || policy.fee_expense_account || BANK_CHARGES_FEE_CODE).trim();
    if (!isPostableActive(feeAccount)) {
      throw new BankReconDomainError(
        'INVALID_COUNTERPART_ACCOUNT',
        `Fee expense account '${feeAccount}' is not an active postable COA account.`
      );
    }

    const taxCode = (opts.tax_ty_cd || policy.fee_tax_ty_cd || 'D').trim().toUpperCase();
    const taxRule = resolveEffectiveTaxRule([...opts.taxRules], taxCode, statement_line.tx_date);
    if (taxRule && taxRule.rate_bps > 0) {
      const taxSplit = computeLineTaxMinor({
        qty: 1,
        unitPriceMinor: amountMinor,
        rateBps: taxRule.rate_bps,
        taxInclusive: true,
      });
      netMinor = taxSplit.taxableMinor;
      taxMinor = taxSplit.taxMinor;
    }

    postingLines = [
      {
        account_code: feeAccount,
        debit_minor: netMinor,
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: `Bank/M-Pesa fee (${statement_line.external_ref || statement_line.id})`,
      },
    ];
    if (taxMinor > 0 && isPostableActive('1350')) {
      postingLines.push({
        account_code: '1350',
        debit_minor: taxMinor,
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: `Input tax/excise (${taxCode}) on fee`,
      });
    } else if (taxMinor > 0) {
      // Fallback: keep full charge on fee expense account if 1350 is absent
      postingLines[0].debit_minor = amountMinor;
      netMinor = amountMinor;
      taxMinor = 0;
    }
    postingLines.push({
      account_code: statement_line.account_code,
      debit_minor: 0,
      credit_minor: amountMinor,
      branch_id: opts.branch_id,
      line_memo: statement_line.description.slice(0, 120),
    });
  } else {
    if (statement_line.direction !== 'CREDIT') {
      throw new BankReconDomainError(
        'DIRECTION_MISMATCH',
        'Interest income journals can only be created from CREDIT (money-in) statement lines.'
      );
    }
    const interestAccount = (opts.counterpart_account_code || policy.interest_income_account || INTEREST_INCOME_CODE).trim();
    if (!isPostableActive(interestAccount)) {
      throw new BankReconDomainError(
        'INVALID_COUNTERPART_ACCOUNT',
        `Interest income account '${interestAccount}' is not an active postable COA account.`
      );
    }
    postingLines = [
      {
        account_code: statement_line.account_code,
        debit_minor: amountMinor,
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: statement_line.description.slice(0, 120),
      },
      {
        account_code: interestAccount,
        debit_minor: 0,
        credit_minor: amountMinor,
        branch_id: opts.branch_id,
        line_memo: `Interest earned (${statement_line.external_ref || statement_line.id})`,
      },
    ];
  }

  const journalId = makeJournalId(opts.kind === 'BANK_FEE' ? 'bfee' : 'bint');
  const memo = (
    opts.memo_override ||
    `${opts.kind === 'BANK_FEE' ? 'Bank/M-Pesa fee' : 'Interest income'}: ${statement_line.description}`
  ).slice(0, 200);
  const sourceType = opts.kind === 'BANK_FEE' ? 'EXPENSE' : 'ADJUSTMENT';
  const createdAt = opts.created_at || new Date().toISOString();

  // Build balanced journal via erpAccounting engine
  const erpPreview = buildBalancedJournalEntry({
    id: journalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: statement_line.tx_date,
    source_type: sourceType,
    source_id: statement_line.id,
    memo,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    created_at: createdAt,
    lines: postingLines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(l.debit_minor || 0),
      credit_kes: minorToKes(l.credit_minor || 0),
      line_memo: l.line_memo,
    })),
  });

  const postingInput: PostingJournalInput = {
    id: journalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: statement_line.tx_date,
    source_type: sourceType,
    source_id: statement_line.id,
    memo,
    currency: 'KES',
    fx_rate: 1,
    entry_kind: 'STANDARD',
    created_by: opts.created_by,
    created_at: createdAt,
    lines: postingLines,
  };

  return {
    postingInput,
    erpPreview,
    net_minor: netMinor,
    tax_minor: taxMinor,
    total_minor: amountMinor,
  };
}

export function buildUnreconciledReport(opts: {
  business_id: string;
  account_code: ReconAccountCode;
  period_ym: string;
  statement_lines: readonly BankStatementLineRecord[];
  ledger_candidates: readonly LedgerReconcileCandidate[];
  c2b_pool: readonly C2bPoolReconcileCandidate[];
}): UnreconciledItemsReport {
  const matchedJournalLineIds = new Set<string>(
    opts.statement_lines
      .filter((l) => l.matched_journal_line_id)
      .map((l) => String(l.matched_journal_line_id))
  );
  const matchedC2bIds = new Set<string>(
    opts.statement_lines
      .filter((l) => l.matched_c2b_trans_id)
      .map((l) => String(l.matched_c2b_trans_id))
  );

  const unreconciledStmt = opts.statement_lines.filter((l) => l.match_status === 'UNMATCHED');
  const unmatchedGl = opts.ledger_candidates.filter(
    (g) => !g.already_matched && !matchedJournalLineIds.has(g.journal_line_id)
  );
  const unclaimedC2b =
    opts.account_code === '1020'
      ? opts.c2b_pool.filter((c) => c.status === 'UNCLAIMED' && !matchedC2bIds.has(c.trans_id))
      : [];

  let stmtCr = 0;
  let stmtDr = 0;
  for (const l of unreconciledStmt) {
    if (l.direction === 'CREDIT') stmtCr += l.amount_minor;
    else stmtDr += l.amount_minor;
  }

  let glDr = 0;
  let glCr = 0;
  for (const g of unmatchedGl) {
    if (g.direction === 'CREDIT') glDr += g.amount_minor; // statement CREDIT == asset GL DEBIT
    else glCr += g.amount_minor;
  }

  let c2bMinor = 0;
  for (const c of unclaimedC2b) {
    c2bMinor += c.amount_minor;
  }

  return {
    business_id: opts.business_id,
    account_code: opts.account_code,
    period_ym: opts.period_ym,
    unreconciled_statement_lines: unreconciledStmt,
    unmatched_gl_candidates: unmatchedGl,
    unclaimed_c2b_pool: unclaimedC2b,
    totals: {
      statement_unmatched_credit_minor: stmtCr,
      statement_unmatched_debit_minor: stmtDr,
      statement_unmatched_net_minor: stmtCr - stmtDr,
      gl_unmatched_debit_minor: glDr,
      gl_unmatched_credit_minor: glCr,
      gl_unmatched_net_minor: glDr - glCr,
      c2b_unclaimed_count: unclaimedC2b.length,
      c2b_unclaimed_minor: c2bMinor,
    },
  };
}

export function computePeriodSignoffMetrics(opts: {
  statement_closing_minor: number;
  gl_closing_minor: number;
  report: UnreconciledItemsReport;
}): {
  statement_closing_minor: number;
  gl_closing_minor: number;
  unreconciled_statement_count: number;
  unreconciled_statement_net_minor: number;
  unclaimed_c2b_count: number;
  unclaimed_c2b_minor: number;
  variance_minor: number;
} {
  const stmtClose = Math.trunc(Number(opts.statement_closing_minor || 0));
  const glClose = Math.trunc(Number(opts.gl_closing_minor || 0));
  return {
    statement_closing_minor: stmtClose,
    gl_closing_minor: glClose,
    unreconciled_statement_count: opts.report.unreconciled_statement_lines.length,
    unreconciled_statement_net_minor: opts.report.totals.statement_unmatched_net_minor,
    unclaimed_c2b_count: opts.report.totals.c2b_unclaimed_count,
    unclaimed_c2b_minor: opts.report.totals.c2b_unclaimed_minor,
    variance_minor: stmtClose - glClose,
  };
}
