import { buildStatementsFromBalances, periodYmFromDate } from '../erpAccounting.ts';
import type { CoaAccountPostable, PostingJournalInput, PostingLineInput } from '../accounting/posting.ts';
import type { CoaAccount, ErpCurrencyCode, ErpFullStatements, ErpStatementAccountLine } from '../types.ts';

export const RATE_MICROS_SCALE = 1_000_000;
export const OWNERSHIP_BPS_FULL = 10_000;

export type FxRateType = 'SPOT' | 'CLOSING' | 'AVERAGE';
export type VerificationStatus = 'NEEDS_VERIFICATION' | 'VERIFIED';

export interface LegalEntityCurrencyConfig {
  id: string;
  organisation_id: string;
  business_id: string;
  legal_name: string;
  functional_currency: string;
  presentation_currency: string;
  ownership_bps: number;
  parent_entity_id: string | null;
  minority_interest_account_code: string;
  translation_reserve_account_code: string;
  is_consolidated: boolean;
  is_default: boolean;
}

export interface FxRateRecord {
  id: string;
  business_id: string;
  base_currency: string;
  quote_currency: string;
  rate_micros: number;
  rate_type: FxRateType;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  source_note?: string | null;
}

export interface FxPolicyRuleRecord {
  id: string;
  business_id: string;
  rule_key: string;
  realised_gain_loss_account_code: string;
  unrealised_gain_loss_account_code: string;
  translation_reserve_account_code: string;
  intercompany_due_from_account_code: string;
  intercompany_due_to_account_code: string;
  minority_interest_account_code: string;
  auto_reverse_revaluation: boolean;
  closing_translation_method: 'CLOSING_RATE' | 'TEMPORAL';
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
}

export interface FxPositionInput {
  account_code: string;
  account_type: 'ASSET' | 'LIABILITY';
  normal_side: 'DEBIT' | 'CREDIT';
  currency: string;
  foreign_balance_minor: number;
  carrying_functional_minor: number;
  closing_rate_micros: number;
}

export interface FxRevaluationComputedLine {
  account_code: string;
  currency: string;
  closing_rate_micros: number;
  foreign_balance_minor: number;
  carrying_functional_minor: number;
  revalued_functional_minor: number;
  unrealised_delta_minor: number;
}

export interface TreasuryAccountRecord {
  id: string;
  business_id: string;
  legal_entity_id: string | null;
  branch_id: string;
  account_code: string;
  account_name: string;
  institution_name?: string | null;
  account_number_masked?: string | null;
  account_kind: 'CASH' | 'MPESA' | 'BANK' | 'FX_WALLET';
  currency: string;
  opening_balance_minor: number;
  current_balance_minor: number;
  available_balance_minor: number;
  is_primary: boolean;
  active: boolean;
  verification_status: VerificationStatus;
}

export interface TreasuryLiquidityItemInput {
  id: string;
  direction: 'INFLOW' | 'OUTFLOW';
  category: string;
  counterparty_name: string;
  due_date: string;
  currency: string;
  fx_rate_micros: number;
  amount_minor: number;
  functional_amount_minor: number;
  source: 'PLANNED' | 'AR_INVOICE' | 'AP_BILL';
}

export interface TreasuryAccountPositionRow {
  account: TreasuryAccountRecord;
  fx_rate_micros: number;
  presentation_balance_minor: number;
  presentation_available_minor: number;
}

export interface TreasuryCurrencyExposureRow {
  currency: string;
  account_count: number;
  total_foreign_minor: number;
  total_presentation_minor: number;
}

export interface LiquidityBucketRow {
  bucket_key: '0_7D' | '8_14D' | '15_30D' | '31_60D' | '61_90D';
  label: string;
  opening_cash_minor: number;
  inflows_minor: number;
  outflows_minor: number;
  net_cash_flow_minor: number;
  projected_closing_cash_minor: number;
  item_count: number;
}

export interface TreasuryLiquidityScheduleResult {
  as_of_date: string;
  presentation_currency: string;
  total_cash_presentation_minor: number;
  total_available_presentation_minor: number;
  positions_by_account: TreasuryAccountPositionRow[];
  positions_by_currency: TreasuryCurrencyExposureRow[];
  liquidity_buckets: LiquidityBucketRow[];
  upcoming_items: Array<TreasuryLiquidityItemInput & { days_until_due: number; presentation_amount_minor: number }>;
}

export type IntercompanyTxKind =
  | 'FUND_TRANSFER'
  | 'REVENUE_RECHARGE'
  | 'EXPENSE_RECHARGE'
  | 'INVENTORY_TRANSFER';

export interface EntityLedgerSlice {
  entity: LegalEntityCurrencyConfig;
  branch_ids: string[];
  balances: Array<{
    account_code: string;
    period_ym: string;
    debit_total_minor: number;
    credit_total_minor: number;
    net_balance_minor: number;
  }>;
  intercompany_eliminated_minor?: number;
}

export interface ConsolidatedEntityBreakdown {
  entity_id: string;
  legal_name: string;
  functional_currency: string;
  presentation_currency: string;
  closing_rate_micros: number;
  average_rate_micros: number;
  ownership_bps: number;
  minority_bps: number;
  revenue_presentation_minor: number;
  cogs_presentation_minor: number;
  expenses_presentation_minor: number;
  net_profit_presentation_minor: number;
  minority_profit_minor: number;
  parent_profit_minor: number;
  assets_presentation_minor: number;
  liabilities_presentation_minor: number;
  equity_presentation_minor: number;
  minority_equity_minor: number;
  parent_equity_minor: number;
  translation_reserve_minor: number;
}

export interface ConsolidatedStatementResult {
  period_ym: string;
  presentation_currency: string;
  entity_count: number;
  branch_count: number;
  entities: ConsolidatedEntityBreakdown[];
  statements_minor: {
    revenue_minor: number;
    cogs_minor: number;
    gross_profit_minor: number;
    operating_expenses_minor: number;
    net_profit_minor: number;
    minority_interest_profit_minor: number;
    parent_attributable_profit_minor: number;
    total_assets_minor: number;
    total_liabilities_minor: number;
    total_equity_before_nci_minor: number;
    minority_interest_equity_minor: number;
    parent_attributable_equity_minor: number;
    translation_reserve_oci_minor: number;
    intercompany_eliminations_minor: number;
    trial_balance_debits_minor: number;
    trial_balance_credits_minor: number;
  };
  statements: ErpFullStatements;
  lines: ErpStatementAccountLine[];
}

export function normalizeCurrencyCode(code: string | undefined | null, fallback = 'KES'): string {
  const clean = String(code || fallback).trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
  return clean || fallback;
}

export function toErpCurrencyCode(code: string | undefined | null): ErpCurrencyCode {
  const norm = normalizeCurrencyCode(code, 'KES');
  if (norm === 'KES' || norm === 'USD' || norm === 'EUR' || norm === 'UGX' || norm === 'TZS') {
    return norm;
  }
  return 'KES';
}

export function parseRateToMicros(rate: number | string): number {
  const num = Number(rate);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * RATE_MICROS_SCALE);
}

export function microsToRate(micros: number): number {
  return Math.round((Number(micros || 0) / RATE_MICROS_SCALE) * 1_000_000) / 1_000_000;
}

export function convertMinorByMicros(amountMinor: number, rateMicros: number): number {
  const cleanAmt = Math.trunc(Number(amountMinor || 0));
  const cleanRate = Math.trunc(Number(rateMicros || 0));
  if (cleanAmt === 0 || cleanRate <= 0) return 0;
  if (cleanRate === RATE_MICROS_SCALE) return cleanAmt;
  return Math.round((cleanAmt * cleanRate) / RATE_MICROS_SCALE);
}

export function invertRateMicros(rateMicros: number): number {
  if (!Number.isFinite(rateMicros) || rateMicros <= 0) return 0;
  return Math.round((RATE_MICROS_SCALE * RATE_MICROS_SCALE) / rateMicros);
}

export function resolveEffectiveFxRate(opts: {
  rates: readonly FxRateRecord[];
  fromCurrency: string;
  toCurrency: string;
  asOfDate: string;
  rateType?: FxRateType;
}): { rate_micros: number; inverted: boolean; row: FxRateRecord | null } | null {
  const from = normalizeCurrencyCode(opts.fromCurrency);
  const to = normalizeCurrencyCode(opts.toCurrency);
  if (from === to) {
    return { rate_micros: RATE_MICROS_SCALE, inverted: false, row: null };
  }
  const asOf = String(opts.asOfDate || '').slice(0, 10);
  const preferredType = opts.rateType;

  const isEffective = (r: FxRateRecord): boolean => {
    if (r.rate_micros <= 0) return false;
    if (r.effective_from > asOf) return false;
    if (r.effective_to && r.effective_to < asOf) return false;
    return true;
  };

  const sortLatest = (a: FxRateRecord, b: FxRateRecord): number => {
    if (preferredType) {
      const aMatch = a.rate_type === preferredType ? 1 : 0;
      const bMatch = b.rate_type === preferredType ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    const aVer = a.verification_status === 'VERIFIED' ? 1 : 0;
    const bVer = b.verification_status === 'VERIFIED' ? 1 : 0;
    if (aVer !== bVer) return bVer - aVer;
    return b.effective_from.localeCompare(a.effective_from);
  };

  const direct = opts.rates
    .filter((r) => normalizeCurrencyCode(r.base_currency) === from && normalizeCurrencyCode(r.quote_currency) === to && isEffective(r))
    .sort(sortLatest);
  if (direct.length > 0) {
    return { rate_micros: direct[0].rate_micros, inverted: false, row: direct[0] };
  }

  const inverse = opts.rates
    .filter((r) => normalizeCurrencyCode(r.base_currency) === to && normalizeCurrencyCode(r.quote_currency) === from && isEffective(r))
    .sort(sortLatest);
  if (inverse.length > 0) {
    const inv = invertRateMicros(inverse[0].rate_micros);
    if (inv > 0) {
      return { rate_micros: inv, inverted: true, row: inverse[0] };
    }
  }

  // Triangulate via KES if both currencies are quoted against KES
  if (from !== 'KES' && to !== 'KES') {
    const leg1 = resolveEffectiveFxRate({ ...opts, fromCurrency: from, toCurrency: 'KES' });
    const leg2 = resolveEffectiveFxRate({ ...opts, fromCurrency: 'KES', toCurrency: to });
    if (leg1 && leg2 && leg1.rate_micros > 0 && leg2.rate_micros > 0) {
      const cross = Math.round((leg1.rate_micros * leg2.rate_micros) / RATE_MICROS_SCALE);
      if (cross > 0) {
        return { rate_micros: cross, inverted: false, row: leg1.row || leg2.row };
      }
    }
  }

  return null;
}

export function resolveEffectiveFxPolicy(
  rules: readonly FxPolicyRuleRecord[],
  asOfDate: string
): FxPolicyRuleRecord {
  const asOf = String(asOfDate || '').slice(0, 10);
  const eligible = rules
    .filter((r) => r.effective_from <= asOf && (!r.effective_to || r.effective_to >= asOf))
    .sort((a, b) => {
      const aVer = a.verification_status === 'VERIFIED' ? 1 : 0;
      const bVer = b.verification_status === 'VERIFIED' ? 1 : 0;
      if (aVer !== bVer) return bVer - aVer;
      return b.effective_from.localeCompare(a.effective_from);
    });

  if (eligible.length > 0) return eligible[0];

  return {
    id: 'fxpol_fallback',
    business_id: '',
    rule_key: 'FX_DEFAULT_POLICY',
    realised_gain_loss_account_code: '4105',
    unrealised_gain_loss_account_code: '5285',
    translation_reserve_account_code: '3060',
    intercompany_due_from_account_code: '1195',
    intercompany_due_to_account_code: '2195',
    minority_interest_account_code: '3050',
    auto_reverse_revaluation: true,
    closing_translation_method: 'CLOSING_RATE',
    effective_from: '2024-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  };
}

export function buildFxTransactionJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  source_id: string;
  memo: string;
  trans_currency: string;
  rate_micros: number;
  lines: Array<{
    account_code: string;
    trans_debit_minor: number;
    trans_credit_minor: number;
    line_memo?: string;
  }>;
  created_by?: string;
}): {
  journalInput: PostingJournalInput;
  trans_total_minor: number;
  functional_total_minor: number;
} {
  if (!Number.isInteger(opts.rate_micros) || opts.rate_micros <= 0) {
    throw new Error('Stored FX rate_micros must be a positive integer.');
  }

  let transDebitTotal = 0;
  let transCreditTotal = 0;
  let funcDebitTotal = 0;
  let funcCreditTotal = 0;

  const builtLines: PostingLineInput[] = opts.lines.map((ln) => {
    const td = Math.trunc(Number(ln.trans_debit_minor || 0));
    const tc = Math.trunc(Number(ln.trans_credit_minor || 0));
    if (td < 0 || tc < 0 || (td === 0 && tc === 0)) {
      throw new Error(`Invalid transaction FX line amounts for account ${ln.account_code}.`);
    }
    transDebitTotal += td;
    transCreditTotal += tc;
    const fd = convertMinorByMicros(td, opts.rate_micros);
    const fc = convertMinorByMicros(tc, opts.rate_micros);
    funcDebitTotal += fd;
    funcCreditTotal += fc;
    return {
      account_code: ln.account_code,
      debit_minor: fd,
      credit_minor: fc,
      branch_id: opts.branch_id,
      line_memo: ln.line_memo,
      dimension_tag: `cur:${normalizeCurrencyCode(opts.trans_currency)}@micros:${opts.rate_micros}`,
    };
  });

  if (transDebitTotal !== transCreditTotal || transDebitTotal <= 0) {
    throw new Error(
      `Transaction currency lines are unbalanced: debit=${transDebitTotal}, credit=${transCreditTotal}.`
    );
  }

  // Adjust 1-minor rounding drift on the final matching functional side so GL remains strictly balanced
  const funcDrift = funcDebitTotal - funcCreditTotal;
  if (funcDrift !== 0 && builtLines.length > 0) {
    for (let i = builtLines.length - 1; i >= 0; i -= 1) {
      const ln = builtLines[i];
      if (funcDrift > 0 && (ln.credit_minor || 0) > 0) {
        ln.credit_minor = (ln.credit_minor || 0) + funcDrift;
        funcCreditTotal += funcDrift;
        break;
      }
      if (funcDrift < 0 && (ln.debit_minor || 0) > 0) {
        ln.debit_minor = (ln.debit_minor || 0) + Math.abs(funcDrift);
        funcDebitTotal += Math.abs(funcDrift);
        break;
      }
    }
  }

  const journalInput: PostingJournalInput = {
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'MANUAL',
    source_id: opts.source_id,
    memo: `${opts.memo} [${normalizeCurrencyCode(opts.trans_currency)} @ ${microsToRate(opts.rate_micros)}]`,
    currency: toErpCurrencyCode(opts.trans_currency),
    fx_rate: microsToRate(opts.rate_micros),
    entry_kind: 'STANDARD',
    created_by: opts.created_by,
    lines: builtLines,
  };

  return {
    journalInput,
    trans_total_minor: transDebitTotal,
    functional_total_minor: funcDebitTotal,
  };
}

/**
 * Computes Realised FX gain/loss on settlement of an open foreign-currency item
 * (e.g. RECEIVABLE collection or PAYABLE settlement) and builds a balanced journal.
 * Positive realised_delta_minor always means FX GAIN; negative means FX LOSS.
 */
export function buildRealisedFxSettlementJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  source_id: string;
  settlement_direction: 'RECEIVABLE_COLLECTION' | 'PAYABLE_PAYMENT';
  trans_currency: string;
  trans_amount_minor: number;
  booked_rate_micros: number;
  settled_rate_micros: number;
  cash_account_code: string;
  counterparty_account_code: string;
  realised_fx_account_code: string;
  memo?: string;
  created_by?: string;
}): {
  booked_functional_minor: number;
  settled_functional_minor: number;
  realised_delta_minor: number;
  journalInput: PostingJournalInput;
} {
  const transAmt = Math.trunc(Number(opts.trans_amount_minor || 0));
  if (transAmt <= 0) {
    throw new Error('Settlement transaction amount must be positive.');
  }
  const bookedMinor = convertMinorByMicros(transAmt, opts.booked_rate_micros);
  const settledMinor = convertMinorByMicros(transAmt, opts.settled_rate_micros);
  const cur = normalizeCurrencyCode(opts.trans_currency);

  let realisedDeltaMinor = 0;
  const lines: PostingLineInput[] = [];

  if (opts.settlement_direction === 'RECEIVABLE_COLLECTION') {
    // Collected cash at settledMinor, clear AR at bookedMinor.
    // If settled > booked => FX Gain (Credit FX); if settled < booked => FX Loss (Debit FX).
    realisedDeltaMinor = settledMinor - bookedMinor;
    lines.push({
      account_code: opts.cash_account_code,
      debit_minor: settledMinor,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `FX settlement receipt ${cur} ${(transAmt / 100).toFixed(2)} @ ${microsToRate(opts.settled_rate_micros)}`,
    });
    lines.push({
      account_code: opts.counterparty_account_code,
      debit_minor: 0,
      credit_minor: bookedMinor,
      branch_id: opts.branch_id,
      line_memo: `Clear receivable booked @ ${microsToRate(opts.booked_rate_micros)}`,
    });
    if (realisedDeltaMinor > 0) {
      lines.push({
        account_code: opts.realised_fx_account_code,
        debit_minor: 0,
        credit_minor: realisedDeltaMinor,
        branch_id: opts.branch_id,
        line_memo: 'Realised FX Gain on receivable settlement',
      });
    } else if (realisedDeltaMinor < 0) {
      lines.push({
        account_code: opts.realised_fx_account_code,
        debit_minor: Math.abs(realisedDeltaMinor),
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: 'Realised FX Loss on receivable settlement',
      });
    }
  } else {
    // Payable payment: clear AP at bookedMinor, pay cash at settledMinor.
    // If settled < booked => FX Gain (Credit FX); if settled > booked => FX Loss (Debit FX).
    realisedDeltaMinor = bookedMinor - settledMinor;
    lines.push({
      account_code: opts.counterparty_account_code,
      debit_minor: bookedMinor,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Settle payable booked @ ${microsToRate(opts.booked_rate_micros)}`,
    });
    lines.push({
      account_code: opts.cash_account_code,
      debit_minor: 0,
      credit_minor: settledMinor,
      branch_id: opts.branch_id,
      line_memo: `FX payment ${cur} ${(transAmt / 100).toFixed(2)} @ ${microsToRate(opts.settled_rate_micros)}`,
    });
    if (realisedDeltaMinor > 0) {
      lines.push({
        account_code: opts.realised_fx_account_code,
        debit_minor: 0,
        credit_minor: realisedDeltaMinor,
        branch_id: opts.branch_id,
        line_memo: 'Realised FX Gain on payable settlement',
      });
    } else if (realisedDeltaMinor < 0) {
      lines.push({
        account_code: opts.realised_fx_account_code,
        debit_minor: Math.abs(realisedDeltaMinor),
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: 'Realised FX Loss on payable settlement',
      });
    }
  }

  return {
    booked_functional_minor: bookedMinor,
    settled_functional_minor: settledMinor,
    realised_delta_minor: realisedDeltaMinor,
    journalInput: {
      business_id: opts.business_id,
      legal_entity_id: opts.legal_entity_id,
      branch_id: opts.branch_id || 'main',
      entry_date: opts.entry_date,
      source_type: 'FX_REALISED',
      source_id: opts.source_id,
      memo: opts.memo || `Realised FX settlement (${cur})`,
      currency: toErpCurrencyCode(cur),
      fx_rate: microsToRate(opts.settled_rate_micros),
      entry_kind: 'STANDARD',
      created_by: opts.created_by,
      lines,
    },
  };
}

/**
 * Month-end unrealised FX revaluation across open foreign monetary positions.
 * For ASSET (debit normal): positive delta = gain (Dr Asset, Cr Unrealised FX).
 * For LIABILITY (credit normal): revalued > carrying means liability grew => loss (Dr Unrealised FX, Cr Liability).
 */
export function computeMonthEndRevaluation(positions: readonly FxPositionInput[]): {
  lines: FxRevaluationComputedLine[];
  total_unrealised_delta_minor: number;
} {
  const lines: FxRevaluationComputedLine[] = [];
  let totalDelta = 0;

  for (const pos of positions) {
    const foreignMinor = Math.trunc(Number(pos.foreign_balance_minor || 0));
    const carryingMinor = Math.trunc(Number(pos.carrying_functional_minor || 0));
    const revaluedMinor = convertMinorByMicros(foreignMinor, pos.closing_rate_micros);

    // Gain/Loss sign from P&L perspective:
    // Asset: revalued - carrying (>0 is gain)
    // Liability: carrying - revalued (>0 is gain because liability shrank)
    const rawDiff = revaluedMinor - carryingMinor;
    const pnlDelta = pos.account_type === 'ASSET' ? rawDiff : -rawDiff;
    totalDelta += pnlDelta;

    lines.push({
      account_code: pos.account_code,
      currency: normalizeCurrencyCode(pos.currency),
      closing_rate_micros: pos.closing_rate_micros,
      foreign_balance_minor: foreignMinor,
      carrying_functional_minor: carryingMinor,
      revalued_functional_minor: revaluedMinor,
      unrealised_delta_minor: pnlDelta,
    });
  }

  return {
    lines,
    total_unrealised_delta_minor: totalDelta,
  };
}

export function buildMonthEndRevaluationJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  as_of_date: string;
  source_id: string;
  positions: readonly FxPositionInput[];
  unrealised_fx_account_code: string;
  created_by?: string;
}): {
  computed_lines: FxRevaluationComputedLine[];
  total_unrealised_delta_minor: number;
  journalInput: PostingJournalInput | null;
} {
  const { lines, total_unrealised_delta_minor } = computeMonthEndRevaluation(opts.positions);
  const journalLines: PostingLineInput[] = [];

  for (const line of lines) {
    if (line.unrealised_delta_minor === 0) continue;
    const pos = opts.positions.find(
      (p) => p.account_code === line.account_code && normalizeCurrencyCode(p.currency) === line.currency
    );
    const absDelta = Math.abs(line.unrealised_delta_minor);
    const isAsset = pos?.account_type === 'ASSET';

    if (isAsset) {
      if (line.unrealised_delta_minor > 0) {
        journalLines.push({
          account_code: line.account_code,
          debit_minor: absDelta,
          credit_minor: 0,
          branch_id: opts.branch_id,
          line_memo: `Month-end FX reval gain (${line.currency} @ ${microsToRate(line.closing_rate_micros)})`,
        });
        journalLines.push({
          account_code: opts.unrealised_fx_account_code,
          debit_minor: 0,
          credit_minor: absDelta,
          branch_id: opts.branch_id,
          line_memo: `Unrealised FX gain on ${line.account_code}`,
        });
      } else {
        journalLines.push({
          account_code: opts.unrealised_fx_account_code,
          debit_minor: absDelta,
          credit_minor: 0,
          branch_id: opts.branch_id,
          line_memo: `Unrealised FX loss on ${line.account_code}`,
        });
        journalLines.push({
          account_code: line.account_code,
          debit_minor: 0,
          credit_minor: absDelta,
          branch_id: opts.branch_id,
          line_memo: `Month-end FX reval loss (${line.currency} @ ${microsToRate(line.closing_rate_micros)})`,
        });
      }
    } else {
      // Liability: pnlDelta > 0 means liability shrank => Dr Liability, Cr Unrealised FX
      if (line.unrealised_delta_minor > 0) {
        journalLines.push({
          account_code: line.account_code,
          debit_minor: absDelta,
          credit_minor: 0,
          branch_id: opts.branch_id,
          line_memo: `Month-end FX liability reval gain (${line.currency})`,
        });
        journalLines.push({
          account_code: opts.unrealised_fx_account_code,
          debit_minor: 0,
          credit_minor: absDelta,
          branch_id: opts.branch_id,
          line_memo: `Unrealised FX gain on ${line.account_code}`,
        });
      } else {
        journalLines.push({
          account_code: opts.unrealised_fx_account_code,
          debit_minor: absDelta,
          credit_minor: 0,
          branch_id: opts.branch_id,
          line_memo: `Unrealised FX loss on ${line.account_code}`,
        });
        journalLines.push({
          account_code: line.account_code,
          debit_minor: 0,
          credit_minor: absDelta,
          branch_id: opts.branch_id,
          line_memo: `Month-end FX liability reval loss (${line.currency})`,
        });
      }
    }
  }

  if (journalLines.length === 0) {
    return {
      computed_lines: lines,
      total_unrealised_delta_minor: 0,
      journalInput: null,
    };
  }

  return {
    computed_lines: lines,
    total_unrealised_delta_minor,
    journalInput: {
      business_id: opts.business_id,
      legal_entity_id: opts.legal_entity_id,
      branch_id: opts.branch_id || 'main',
      entry_date: opts.as_of_date,
      source_type: 'FX_REVAL',
      source_id: opts.source_id,
      memo: `Month-end unrealised FX revaluation as of ${opts.as_of_date}`,
      currency: 'KES',
      fx_rate: 1,
      entry_kind: 'ADJUSTING',
      created_by: opts.created_by,
      lines: journalLines,
    },
  };
}

/**
 * Generates automatic Source Entity, Mirror Target Entity, and Consolidation Elimination journals
 * for an intercompany transaction.
 */
export function buildIntercompanyJournals(opts: {
  business_id: string;
  source_entity_id: string;
  target_entity_id: string;
  source_branch_id?: string;
  target_branch_id?: string;
  entry_date: string;
  source_id: string;
  tx_kind: IntercompanyTxKind;
  description: string;
  trans_currency: string;
  fx_rate_micros: number;
  trans_amount_minor: number;
  due_from_account_code?: string;
  due_to_account_code?: string;
  cash_account_code?: string;
  revenue_account_code?: string;
  expense_account_code?: string;
  inventory_account_code?: string;
  created_by?: string;
}): {
  functional_amount_minor: number;
  sourceJournal: PostingJournalInput;
  mirrorJournal: PostingJournalInput;
  eliminationJournal: PostingJournalInput;
} {
  if (opts.source_entity_id === opts.target_entity_id && (opts.source_branch_id || 'main') === (opts.target_branch_id || 'main')) {
    throw new Error('Source and target entity/branch must differ for an intercompany transaction.');
  }
  const transMinor = Math.trunc(Number(opts.trans_amount_minor || 0));
  if (transMinor <= 0) {
    throw new Error('Intercompany transaction amount must be positive.');
  }
  const functionalMinor = convertMinorByMicros(transMinor, opts.fx_rate_micros);
  if (functionalMinor <= 0) {
    throw new Error('Converted functional amount must be positive.');
  }

  const dueFromCode = opts.due_from_account_code || '1195';
  const dueToCode = opts.due_to_account_code || '2195';
  const cashCode = opts.cash_account_code || '1030';
  const revCode = opts.revenue_account_code || '4020';
  const expCode = opts.expense_account_code || '5230';
  const invCode = opts.inventory_account_code || '1300';

  const cur = toErpCurrencyCode(opts.trans_currency);
  const rateFloat = microsToRate(opts.fx_rate_micros);
  const srcBranch = opts.source_branch_id || 'main';
  const dstBranch = opts.target_branch_id || 'main';
  const tag = `ic:${opts.source_entity_id}->${opts.target_entity_id}`;

  let sourceCreditAccount = cashCode;
  let targetDebitAccount = cashCode;
  let hasPnlRecharge = false;

  if (opts.tx_kind === 'REVENUE_RECHARGE' || opts.tx_kind === 'EXPENSE_RECHARGE') {
    sourceCreditAccount = revCode;
    targetDebitAccount = expCode;
    hasPnlRecharge = true;
  } else if (opts.tx_kind === 'INVENTORY_TRANSFER') {
    sourceCreditAccount = invCode;
    targetDebitAccount = invCode;
  }

  const sourceJournal: PostingJournalInput = {
    business_id: opts.business_id,
    legal_entity_id: opts.source_entity_id,
    branch_id: srcBranch,
    entry_date: opts.entry_date,
    source_type: 'INTERCOMPANY',
    source_id: `${opts.source_id}:src`,
    memo: `[IC Source] ${opts.description}`,
    currency: cur,
    fx_rate: rateFloat,
    entry_kind: 'INTER_BRANCH',
    created_by: opts.created_by,
    lines: [
      {
        account_code: dueFromCode,
        debit_minor: functionalMinor,
        credit_minor: 0,
        branch_id: srcBranch,
        line_memo: `Due from ${opts.target_entity_id}`,
        dimension_tag: tag,
      },
      {
        account_code: sourceCreditAccount,
        debit_minor: 0,
        credit_minor: functionalMinor,
        branch_id: srcBranch,
        line_memo: opts.description,
        dimension_tag: tag,
      },
    ],
  };

  const mirrorJournal: PostingJournalInput = {
    business_id: opts.business_id,
    legal_entity_id: opts.target_entity_id,
    branch_id: dstBranch,
    entry_date: opts.entry_date,
    source_type: 'INTERCOMPANY',
    source_id: `${opts.source_id}:mirror`,
    memo: `[IC Mirror] ${opts.description}`,
    currency: cur,
    fx_rate: rateFloat,
    entry_kind: 'INTER_BRANCH',
    created_by: opts.created_by,
    lines: [
      {
        account_code: targetDebitAccount,
        debit_minor: functionalMinor,
        credit_minor: 0,
        branch_id: dstBranch,
        line_memo: opts.description,
        dimension_tag: tag,
      },
      {
        account_code: dueToCode,
        debit_minor: 0,
        credit_minor: functionalMinor,
        branch_id: dstBranch,
        line_memo: `Due to ${opts.source_entity_id}`,
        dimension_tag: tag,
      },
    ],
  };

  const elimLines: PostingLineInput[] = [
    {
      account_code: dueToCode,
      debit_minor: functionalMinor,
      credit_minor: 0,
      branch_id: dstBranch,
      line_memo: `Eliminate Intercompany Due-To (${opts.target_entity_id})`,
      dimension_tag: `${tag}:elim`,
    },
    {
      account_code: dueFromCode,
      debit_minor: 0,
      credit_minor: functionalMinor,
      branch_id: srcBranch,
      line_memo: `Eliminate Intercompany Due-From (${opts.source_entity_id})`,
      dimension_tag: `${tag}:elim`,
    },
  ];

  if (hasPnlRecharge) {
    elimLines.push({
      account_code: revCode,
      debit_minor: functionalMinor,
      credit_minor: 0,
      branch_id: srcBranch,
      line_memo: 'Eliminate Intercompany Recharge Revenue',
      dimension_tag: `${tag}:elim`,
    });
    elimLines.push({
      account_code: expCode,
      debit_minor: 0,
      credit_minor: functionalMinor,
      branch_id: dstBranch,
      line_memo: 'Eliminate Intercompany Recharge Expense',
      dimension_tag: `${tag}:elim`,
    });
  }

  const eliminationJournal: PostingJournalInput = {
    business_id: opts.business_id,
    legal_entity_id: opts.source_entity_id,
    branch_id: srcBranch,
    entry_date: opts.entry_date,
    source_type: 'CONSOLIDATION_ELIM',
    source_id: `${opts.source_id}:elim`,
    memo: `[IC Elimination] ${opts.description}`,
    currency: cur,
    fx_rate: rateFloat,
    entry_kind: 'ADJUSTING',
    created_by: opts.created_by,
    lines: elimLines,
  };

  return {
    functional_amount_minor: functionalMinor,
    sourceJournal,
    mirrorJournal,
    eliminationJournal,
  };
}

/**
 * Builds consolidated P&L, Balance Sheet, Trial Balance across legal entities & branches,
 * translating each entity from functional_currency -> group presentation_currency,
 * incorporating eliminations, and computing Minority Interest (NCI) profit and equity.
 */
export function buildConsolidatedStatements(opts: {
  periodYm: string;
  presentationCurrency: string;
  coa: readonly CoaAccountPostable[];
  entitySlices: readonly EntityLedgerSlice[];
  rates: readonly FxRateRecord[];
  intercompanyEliminatedTotalMinor?: number;
  taxRegime?: string;
}): ConsolidatedStatementResult {
  const presCurrency = normalizeCurrencyCode(opts.presentationCurrency, 'KES');
  const asOfDate = `${opts.periodYm}-28`;

  const coaNormalized: CoaAccount[] = opts.coa.map((c) => ({
    ...c,
    is_system: Boolean(c.is_system),
    active: Boolean(c.active),
    is_postable: c.is_postable !== undefined ? Boolean(c.is_postable) : true,
  }));
  const coaByCode = new Map(coaNormalized.map((c) => [c.account_code, c]));

  const consolidatedRollups = new Map<string, { debit_minor: number; credit_minor: number; net_minor: number }>();
  const entityBreakdowns: ConsolidatedEntityBreakdown[] = [];
  const branchSet = new Set<string>();

  let totalMinorityProfitMinor = 0;
  let totalMinorityEquityMinor = 0;
  let totalTranslationReserveMinor = 0;

  for (const slice of opts.entitySlices) {
    if (!slice.entity.is_consolidated) continue;
    for (const b of slice.branch_ids) branchSet.add(b);

    const funcCur = normalizeCurrencyCode(slice.entity.functional_currency, 'KES');
    const closingRateRes = resolveEffectiveFxRate({
      rates: opts.rates,
      fromCurrency: funcCur,
      toCurrency: presCurrency,
      asOfDate,
      rateType: 'CLOSING',
    });
    const avgRateRes = resolveEffectiveFxRate({
      rates: opts.rates,
      fromCurrency: funcCur,
      toCurrency: presCurrency,
      asOfDate,
      rateType: 'AVERAGE',
    });

    const closingRateMicros = closingRateRes?.rate_micros || RATE_MICROS_SCALE;
    const avgRateMicros = avgRateRes?.rate_micros || closingRateMicros;

    let eRevMinor = 0;
    let eCogsMinor = 0;
    let eExpMinor = 0;
    let eAssetsMinor = 0;
    let eLiabMinor = 0;
    let eEquityMinor = 0;
    let ePnlAtClosingMinor = 0;

    for (const bal of slice.balances) {
      const acct = coaByCode.get(bal.account_code);
      if (!acct || acct.is_postable === false) continue;

      const isPnl = acct.account_type === 'REVENUE' || acct.account_type === 'EXPENSE';
      const rateMicros = isPnl ? avgRateMicros : closingRateMicros;

      const tDebit = convertMinorByMicros(bal.debit_total_minor, rateMicros);
      const tCredit = convertMinorByMicros(bal.credit_total_minor, rateMicros);
      const tNet = acct.normal_side === 'DEBIT' ? tDebit - tCredit : tCredit - tDebit;

      // Accumulate into consolidated period ledger
      if (bal.period_ym <= opts.periodYm) {
        const key = `${bal.period_ym}::${bal.account_code}`;
        const cur = consolidatedRollups.get(key) || { debit_minor: 0, credit_minor: 0, net_minor: 0 };
        cur.debit_minor += tDebit;
        cur.credit_minor += tCredit;
        cur.net_minor += tNet;
        consolidatedRollups.set(key, cur);
      }

      if (bal.period_ym === opts.periodYm) {
        if (acct.account_type === 'REVENUE') {
          const revPeriod = convertMinorByMicros(bal.credit_total_minor - bal.debit_total_minor, avgRateMicros);
          const revClosing = convertMinorByMicros(bal.credit_total_minor - bal.debit_total_minor, closingRateMicros);
          eRevMinor += revPeriod;
          ePnlAtClosingMinor += revClosing;
        } else if (acct.account_type === 'EXPENSE') {
          const expPeriod = convertMinorByMicros(bal.debit_total_minor - bal.credit_total_minor, avgRateMicros);
          const expClosing = convertMinorByMicros(bal.debit_total_minor - bal.credit_total_minor, closingRateMicros);
          if (acct.subtype === 'cogs') {
            eCogsMinor += expPeriod;
          } else {
            eExpMinor += expPeriod;
          }
          ePnlAtClosingMinor -= expClosing;
        }
      }

      if (bal.period_ym <= opts.periodYm) {
        if (acct.account_type === 'ASSET') {
          const signed = acct.normal_side === 'CREDIT' ? -(tDebit - tCredit) : tDebit - tCredit;
          eAssetsMinor += signed;
        } else if (acct.account_type === 'LIABILITY') {
          eLiabMinor += tCredit - tDebit;
        } else if (acct.account_type === 'EQUITY') {
          const signed = acct.normal_side === 'DEBIT' ? -(tDebit - tCredit) : tCredit - tDebit;
          eEquityMinor += signed;
        }
      }
    }

    const netProfitMinor = eRevMinor - eCogsMinor - eExpMinor;
    // Translation reserve difference between P&L at average rate vs closing rate
    const translationDiffMinor = ePnlAtClosingMinor - netProfitMinor;
    totalTranslationReserveMinor += translationDiffMinor;

    // Include current-period profit in total entity equity for NCI split
    const totalEntityEquityMinor = eEquityMinor + netProfitMinor;

    const ownershipBps = Math.max(0, Math.min(OWNERSHIP_BPS_FULL, Math.trunc(slice.entity.ownership_bps || OWNERSHIP_BPS_FULL)));
    const minorityBps = OWNERSHIP_BPS_FULL - ownershipBps;

    const minorityProfitMinor = Math.round((netProfitMinor * minorityBps) / OWNERSHIP_BPS_FULL);
    const parentProfitMinor = netProfitMinor - minorityProfitMinor;
    const minorityEquityMinor = Math.round((totalEntityEquityMinor * minorityBps) / OWNERSHIP_BPS_FULL);
    const parentEquityMinor = totalEntityEquityMinor - minorityEquityMinor;

    totalMinorityProfitMinor += minorityProfitMinor;
    totalMinorityEquityMinor += minorityEquityMinor;

    entityBreakdowns.push({
      entity_id: slice.entity.id,
      legal_name: slice.entity.legal_name,
      functional_currency: funcCur,
      presentation_currency: presCurrency,
      closing_rate_micros: closingRateMicros,
      average_rate_micros: avgRateMicros,
      ownership_bps: ownershipBps,
      minority_bps: minorityBps,
      revenue_presentation_minor: eRevMinor,
      cogs_presentation_minor: eCogsMinor,
      expenses_presentation_minor: eExpMinor,
      net_profit_presentation_minor: netProfitMinor,
      minority_profit_minor: minorityProfitMinor,
      parent_profit_minor: parentProfitMinor,
      assets_presentation_minor: eAssetsMinor,
      liabilities_presentation_minor: eLiabMinor,
      equity_presentation_minor: totalEntityEquityMinor,
      minority_equity_minor: minorityEquityMinor,
      parent_equity_minor: parentEquityMinor,
      translation_reserve_minor: translationDiffMinor,
    });
  }

  const rollupRecords = [...consolidatedRollups.entries()].map(([key, val]) => {
    const [period_ym, account_code] = key.split('::');
    return {
      business_id: 'consolidated',
      account_code,
      period_ym,
      debit_total: val.debit_minor / 100,
      credit_total: val.credit_minor / 100,
      net_balance: val.net_minor / 100,
    };
  });

  const statements = buildStatementsFromBalances({
    coa: coaNormalized,
    balances: rollupRecords,
    periodYm: opts.periodYm,
    taxRegime: opts.taxRegime,
  });

  const revMinor = Math.round(statements.profit_and_loss.total_revenue_kes * 100);
  const cogsMinor = Math.round(statements.profit_and_loss.total_cogs_kes * 100);
  const grossProfitMinor = Math.round(statements.profit_and_loss.gross_profit_kes * 100);
  const opexMinor = Math.round(statements.profit_and_loss.total_operating_expenses_kes * 100);
  const netProfitMinor = Math.round(statements.profit_and_loss.net_profit_kes * 100);
  const assetsMinor = Math.round(statements.balance_sheet.total_assets_kes * 100);
  const liabMinor = Math.round(statements.balance_sheet.total_liabilities_kes * 100);
  const equityMinor = Math.round(statements.balance_sheet.total_equity_kes * 100);

  return {
    period_ym: opts.periodYm,
    presentation_currency: presCurrency,
    entity_count: entityBreakdowns.length,
    branch_count: branchSet.size,
    entities: entityBreakdowns,
    statements_minor: {
      revenue_minor: revMinor,
      cogs_minor: cogsMinor,
      gross_profit_minor: grossProfitMinor,
      operating_expenses_minor: opexMinor,
      net_profit_minor: netProfitMinor,
      minority_interest_profit_minor: totalMinorityProfitMinor,
      parent_attributable_profit_minor: netProfitMinor - totalMinorityProfitMinor,
      total_assets_minor: assetsMinor,
      total_liabilities_minor: liabMinor,
      total_equity_before_nci_minor: equityMinor,
      minority_interest_equity_minor: totalMinorityEquityMinor,
      parent_attributable_equity_minor: equityMinor - totalMinorityEquityMinor,
      translation_reserve_oci_minor: totalTranslationReserveMinor,
      intercompany_eliminations_minor: Math.trunc(opts.intercompanyEliminatedTotalMinor || 0),
      trial_balance_debits_minor: Math.round(statements.trial_balance.total_debits_kes * 100),
      trial_balance_credits_minor: Math.round(statements.trial_balance.total_credits_kes * 100),
    },
    statements,
    lines: statements.trial_balance.lines,
  };
}

function diffDaysIso(fromDate: string, toDate: string): number {
  const a = Date.parse(`${fromDate.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export function buildTreasuryLiquiditySchedule(opts: {
  asOfDate: string;
  presentationCurrency: string;
  accounts: readonly TreasuryAccountRecord[];
  liquidityItems: readonly TreasuryLiquidityItemInput[];
  rates: readonly FxRateRecord[];
}): TreasuryLiquidityScheduleResult {
  const presCurrency = normalizeCurrencyCode(opts.presentationCurrency, 'KES');
  const asOf = String(opts.asOfDate || periodYmFromDate()).slice(0, 10);

  const positionsByAccount: TreasuryAccountPositionRow[] = [];
  const currencyMap = new Map<string, TreasuryCurrencyExposureRow>();

  let totalCashMinor = 0;
  let totalAvailMinor = 0;

  for (const acct of opts.accounts) {
    if (!acct.active) continue;
    const cur = normalizeCurrencyCode(acct.currency, presCurrency);
    const rateRes = resolveEffectiveFxRate({
      rates: opts.rates,
      fromCurrency: cur,
      toCurrency: presCurrency,
      asOfDate: asOf,
      rateType: 'SPOT',
    });
    const rateMicros = rateRes?.rate_micros || (cur === presCurrency ? RATE_MICROS_SCALE : 0);
    const presBal = rateMicros > 0 ? convertMinorByMicros(acct.current_balance_minor, rateMicros) : 0;
    const presAvail = rateMicros > 0 ? convertMinorByMicros(acct.available_balance_minor, rateMicros) : 0;

    totalCashMinor += presBal;
    totalAvailMinor += presAvail;

    positionsByAccount.push({
      account: acct,
      fx_rate_micros: rateMicros,
      presentation_balance_minor: presBal,
      presentation_available_minor: presAvail,
    });

    const exp = currencyMap.get(cur) || {
      currency: cur,
      account_count: 0,
      total_foreign_minor: 0,
      total_presentation_minor: 0,
    };
    exp.account_count += 1;
    exp.total_foreign_minor += acct.current_balance_minor;
    exp.total_presentation_minor += presBal;
    currencyMap.set(cur, exp);
  }

  const bucketDefs: Array<{ key: LiquidityBucketRow['bucket_key']; label: string; min: number; max: number }> = [
    { key: '0_7D', label: '0 - 7 Days (Immediate)', min: -9999, max: 7 },
    { key: '8_14D', label: '8 - 14 Days', min: 8, max: 14 },
    { key: '15_30D', label: '15 - 30 Days', min: 15, max: 30 },
    { key: '31_60D', label: '31 - 60 Days', min: 31, max: 60 },
    { key: '61_90D', label: '61 - 90 Days', min: 61, max: 90 },
  ];

  const bucketAgg = new Map<
    LiquidityBucketRow['bucket_key'],
    { inflows: number; outflows: number; count: number }
  >();
  for (const b of bucketDefs) {
    bucketAgg.set(b.key, { inflows: 0, outflows: 0, count: 0 });
  }

  const upcomingItems: TreasuryLiquidityScheduleResult['upcoming_items'] = [];

  for (const item of opts.liquidityItems) {
    const days = diffDaysIso(asOf, item.due_date);
    if (days > 90) continue;
    const cur = normalizeCurrencyCode(item.currency, presCurrency);
    const rateRes = resolveEffectiveFxRate({
      rates: opts.rates,
      fromCurrency: cur,
      toCurrency: presCurrency,
      asOfDate: asOf,
      rateType: 'SPOT',
    });
    const rateMicros = rateRes?.rate_micros || item.fx_rate_micros || (cur === presCurrency ? RATE_MICROS_SCALE : 0);
    const presAmount =
      rateMicros > 0
        ? convertMinorByMicros(item.amount_minor, rateMicros)
        : item.functional_amount_minor;

    upcomingItems.push({
      ...item,
      days_until_due: days,
      presentation_amount_minor: presAmount,
    });

    const matchedBucket = bucketDefs.find((b) => days >= b.min && days <= b.max);
    if (matchedBucket) {
      const agg = bucketAgg.get(matchedBucket.key)!;
      if (item.direction === 'INFLOW') agg.inflows += presAmount;
      else agg.outflows += presAmount;
      agg.count += 1;
    }
  }

  let runningCash = totalCashMinor;
  const liquidityBuckets: LiquidityBucketRow[] = bucketDefs.map((b) => {
    const agg = bucketAgg.get(b.key)!;
    const net = agg.inflows - agg.outflows;
    const opening = runningCash;
    const closing = opening + net;
    runningCash = closing;
    return {
      bucket_key: b.key,
      label: b.label,
      opening_cash_minor: opening,
      inflows_minor: agg.inflows,
      outflows_minor: agg.outflows,
      net_cash_flow_minor: net,
      projected_closing_cash_minor: closing,
      item_count: agg.count,
    };
  });

  upcomingItems.sort((a, b) => a.due_date.localeCompare(b.due_date));

  return {
    as_of_date: asOf,
    presentation_currency: presCurrency,
    total_cash_presentation_minor: totalCashMinor,
    total_available_presentation_minor: totalAvailMinor,
    positions_by_account: positionsByAccount,
    positions_by_currency: [...currencyMap.values()].sort(
      (a, b) => b.total_presentation_minor - a.total_presentation_minor
    ),
    liquidity_buckets: liquidityBuckets,
    upcoming_items: upcomingItems,
  };
}
