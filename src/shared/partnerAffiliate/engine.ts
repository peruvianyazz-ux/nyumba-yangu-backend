import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { CoaAccountPostable, PostingJournalInput } from '../accounting/posting.ts';
import {
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord } from '../types.ts';
import { evaluatePartnerStockFreshness, validateSafeExternalUrl } from './feedParsers.ts';
import type {
  ParsedConversionReportRow,
  PartnerCatalogItemRecord,
  PartnerClickRecord,
  PartnerCommissionScheduleRecord,
  PartnerConversionRecord,
  PartnerPerformanceRow,
  PartnerPerformanceSummary,
  PartnerReconciliationLineRecord,
  PartnerRecord,
  PartnerRuleKey,
  PartnerRuleRecord,
  PartnerSettlementChannel,
  ResolvedPartnerConfig,
  SignedClickTokenPayload,
} from './types.ts';

export const AFFILIATE_RECEIVABLES_ACCOUNT_CODE = '1100';
export const AFFILIATE_REVENUE_ACCOUNT_CODE = '4045';
export const AFFILIATE_VAT_OUTPUT_ACCOUNT_CODE = '2100';

export type PartnerCoaAccountLike = Pick<
  CoaAccountPostable,
  'account_code' | 'active' | 'is_postable' | 'system_role'
>;

export function resolveAffiliateSettlementAccountCode(
  channel: PartnerSettlementChannel,
  coa?: readonly PartnerCoaAccountLike[]
): string {
  const defaultCode = channel === 'cash' ? '1010' : channel === 'bank' ? '1030' : '1020';
  if (!coa || coa.length === 0) return defaultCode;
  const isPostable = (a: PartnerCoaAccountLike) =>
    Boolean(a.active) && a.is_postable !== false && a.is_postable !== 0;
  const byRole = coa.find((a) => isPostable(a) && a.system_role === channel);
  if (byRole) return byRole.account_code;
  const exact = coa.find((a) => isPostable(a) && a.account_code === defaultCode);
  return exact ? exact.account_code : defaultCode;
}

function isEffectiveWindow(
  effectiveFrom: string,
  effectiveTo: string | null | undefined,
  asOfDate: string
): boolean {
  if (effectiveFrom && effectiveFrom > asOfDate) return false;
  if (effectiveTo && effectiveTo < asOfDate) return false;
  return true;
}

export function resolveEffectivePartnerRule(
  rules: readonly PartnerRuleRecord[],
  ruleKey: PartnerRuleKey,
  opts?: { business_id?: string; branch_id?: string; as_of_date?: string }
): PartnerRuleRecord | null {
  const bizId = opts?.business_id || '*';
  const branchId = opts?.branch_id || '*';
  const asOf = (opts?.as_of_date || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const candidates = rules
    .filter(
      (r) =>
        Number(r.active ?? 1) === 1 &&
        r.rule_key === ruleKey &&
        (r.business_id === bizId || r.business_id === '*') &&
        (r.branch_id === branchId || r.branch_id === '*') &&
        isEffectiveWindow(r.effective_from, r.effective_to, asOf)
    )
    .sort((a, b) => {
      const aScore = (a.business_id === bizId ? 2 : 0) + (a.branch_id === branchId ? 1 : 0);
      const bScore = (b.business_id === bizId ? 2 : 0) + (b.branch_id === branchId ? 1 : 0);
      if (aScore !== bScore) return bScore - aScore;
      return b.effective_from.localeCompare(a.effective_from);
    });

  return candidates[0] || null;
}

export function resolveEffectivePartnerRulesConfig(
  rules: readonly PartnerRuleRecord[],
  opts?: { business_id?: string; branch_id?: string; as_of_date?: string }
): ResolvedPartnerConfig {
  const ttlRule = resolveEffectivePartnerRule(rules, 'PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES', opts);
  const retRule = resolveEffectivePartnerRule(rules, 'AFFILIATE_DEFAULT_RETENTION_DAYS', opts);
  const taxRule = resolveEffectivePartnerRule(rules, 'PARTNER_COMMISSION_TAX_APPLICABLE', opts);
  const syncCapRule = resolveEffectivePartnerRule(rules, 'PARTNER_SYNC_MAX_ITEMS_PER_RUN', opts);
  const imgCapRule = resolveEffectivePartnerRule(rules, 'PARTNER_IMAGE_SYNC_MAX_PER_RUN', opts);

  const matched = [ttlRule, retRule, taxRule, syncCapRule, imgCapRule].filter(
    (r): r is PartnerRuleRecord => Boolean(r)
  );
  const anyNeedsVerification =
    matched.length === 0 || matched.some((r) => r.verification_status === 'NEEDS_VERIFICATION');

  return {
    default_freshness_ttl_minutes: ttlRule ? Math.max(1, ttlRule.value_int) : 180,
    default_retention_window_days: retRule ? Math.max(1, retRule.value_int) : 30,
    commission_tax_applicable: taxRule ? taxRule.value_int === 1 : false,
    sync_max_items_per_run: syncCapRule ? Math.max(1, Math.min(200, syncCapRule.value_int)) : 50,
    image_sync_max_per_run: imgCapRule ? Math.max(1, Math.min(20, imgCapRule.value_int)) : 5,
    verification_status: anyNeedsVerification ? 'NEEDS_VERIFICATION' : 'VERIFIED',
    resolved_from_db: matched.length > 0,
  };
}

export function resolveEffectivePartnerCommissionSchedule(
  schedules: readonly PartnerCommissionScheduleRecord[],
  opts: { partner_id: string; category?: string | null; as_of_date?: string }
): PartnerCommissionScheduleRecord | null {
  const asOf = (opts.as_of_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const cleanCat = String(opts.category || '*').trim().toLowerCase() || '*';

  const candidates = schedules
    .filter((s) => {
      if (Number(s.active ?? 1) !== 1) return false;
      if (s.partner_id !== opts.partner_id) return false;
      const schedCat = String(s.category || '*').trim().toLowerCase() || '*';
      if (schedCat !== '*' && schedCat !== cleanCat) return false;
      return isEffectiveWindow(s.effective_from, s.effective_to, asOf);
    })
    .sort((a, b) => {
      const aExact = String(a.category || '*').trim().toLowerCase() === cleanCat && cleanCat !== '*' ? 1 : 0;
      const bExact = String(b.category || '*').trim().toLowerCase() === cleanCat && cleanCat !== '*' ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      if ((a.priority ?? 100) !== (b.priority ?? 100)) {
        return (a.priority ?? 100) - (b.priority ?? 100);
      }
      return b.effective_from.localeCompare(a.effective_from);
    });

  return candidates[0] || null;
}

export function calculatePartnerCommissionMinor(opts: {
  orderTotalMinor: number;
  schedule: PartnerCommissionScheduleRecord | null;
  taxApplicable: boolean;
  taxRules?: readonly TaxRateRuleRow[];
  taxTyCd?: string;
  asOfDate: string;
}): {
  schedule_id: string | null;
  rate_bps: number;
  fixed_fee_minor: number;
  gross_commission_minor: number;
  tax_rate_bps: number;
  tax_minor: number;
  total_receivable_minor: number;
} {
  const orderTotalMinor = Math.max(0, Math.round(Number(opts.orderTotalMinor || 0)));
  const rateBps = opts.schedule ? Math.max(0, Math.min(10_000, Math.round(opts.schedule.rate_bps))) : 0;
  const fixedFeeMinor = opts.schedule ? Math.max(0, Math.round(opts.schedule.fixed_fee_minor || 0)) : 0;
  const pctMinor = Math.round((orderTotalMinor * rateBps) / 10_000);
  const grossCommissionMinor = pctMinor + fixedFeeMinor;

  let taxRateBps = 0;
  let taxMinor = 0;
  if (opts.taxApplicable && grossCommissionMinor > 0 && opts.taxRules && opts.taxRules.length > 0) {
    const taxRule = resolveEffectiveTaxRule([...opts.taxRules], opts.taxTyCd || 'B', opts.asOfDate);
    if (taxRule && taxRule.rate_bps > 0) {
      taxRateBps = Math.round(taxRule.rate_bps);
      taxMinor = Math.round((grossCommissionMinor * taxRateBps) / 10_000);
    }
  }

  return {
    schedule_id: opts.schedule?.id ?? null,
    rate_bps: rateBps,
    fixed_fee_minor: fixedFeeMinor,
    gross_commission_minor: grossCommissionMinor,
    tax_rate_bps: taxRateBps,
    tax_minor: taxMinor,
    total_receivable_minor: grossCommissionMinor + taxMinor,
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  const cleanA = String(a || '').trim().toLowerCase();
  const cleanB = String(b || '').trim().toLowerCase();
  if (!cleanA || cleanA.length !== cleanB.length) return false;
  let diff = 0;
  for (let i = 0; i < cleanA.length; i += 1) {
    diff |= cleanA.charCodeAt(i) ^ cleanB.charCodeAt(i);
  }
  return diff === 0;
}

export async function signClickPayload(
  payload: SignedClickTokenPayload,
  secret: string
): Promise<{ click_token: string; signature_hex: string; payload_b64: string }> {
  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signatureHex = await hmacSha256Hex(secret, payloadB64);
  const clickToken = `${payloadB64}.${signatureHex.slice(0, 32)}`;
  return {
    click_token: clickToken,
    signature_hex: signatureHex,
    payload_b64: payloadB64,
  };
}

export async function verifySignedClickToken(
  clickToken: string,
  secret: string
): Promise<{ valid: boolean; payload: SignedClickTokenPayload | null; signature_hex: string }> {
  const parts = String(clickToken || '').trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, payload: null, signature_hex: '' };
  }
  const [payloadB64, sigPrefix] = parts;
  const expectedFull = await hmacSha256Hex(secret, payloadB64);
  const expectedPrefix = expectedFull.slice(0, 32);
  if (!constantTimeEqualHex(sigPrefix, expectedPrefix)) {
    return { valid: false, payload: null, signature_hex: expectedFull };
  }
  try {
    const jsonText = new TextDecoder().decode(base64UrlToBytes(payloadB64));
    const parsed = JSON.parse(jsonText) as SignedClickTokenPayload;
    if (!parsed || typeof parsed !== 'object' || !parsed.click_id || !parsed.partner_id) {
      return { valid: false, payload: null, signature_hex: expectedFull };
    }
    return { valid: true, payload: parsed, signature_hex: expectedFull };
  } catch {
    return { valid: false, payload: null, signature_hex: expectedFull };
  }
}

export function buildPartnerDeepLink(opts: {
  targetUrl: string;
  partnerCode: string;
  clickToken: string;
  referralTag?: string | null;
  utmSource?: string | null;
  utmCampaign?: string | null;
}): string {
  const safeTarget = validateSafeExternalUrl(opts.targetUrl);
  if (!safeTarget) {
    throw new Error('Invalid or unsafe target URL for partner deep link.');
  }
  const url = new URL(safeTarget);
  url.searchParams.set('maze_ref', opts.partnerCode);
  url.searchParams.set('maze_click', opts.clickToken);
  if (opts.referralTag) url.searchParams.set('ref_tag', opts.referralTag);
  url.searchParams.set('utm_source', opts.utmSource || 'maze_partner');
  if (opts.utmCampaign) url.searchParams.set('utm_campaign', opts.utmCampaign);
  return url.toString();
}

export function attributeConversionToClick(opts: {
  clicks: readonly PartnerClickRecord[];
  businessId: string;
  partnerId: string;
  convertedAtIso: string;
  retentionWindowDays: number;
  clickToken?: string | null;
  referralTag?: string | null;
  shopperHash?: string | null;
}): {
  matched_click: PartnerClickRecord | null;
  attributed_by: PartnerConversionRecord['attributed_by'];
  expired_click_found: boolean;
} {
  const convertedMs = Date.parse(opts.convertedAtIso);
  if (!Number.isFinite(convertedMs)) {
    return { matched_click: null, attributed_by: 'DIRECT_PARTNER', expired_click_found: false };
  }
  const retentionMs = Math.max(1, Math.round(opts.retentionWindowDays || 30)) * 86_400_000;

  const isWithinRetention = (c: PartnerClickRecord): boolean => {
    if (c.business_id !== opts.businessId || c.partner_id !== opts.partnerId) return false;
    if (Number(c.signature_verified) !== 1) return false;
    const clickMs = Date.parse(c.clicked_at);
    const expMs = Date.parse(c.expires_at);
    if (!Number.isFinite(clickMs) || convertedMs < clickMs) return false;
    const effectiveEndMs = Number.isFinite(expMs) ? Math.min(expMs, clickMs + retentionMs) : clickMs + retentionMs;
    return convertedMs <= effectiveEndMs;
  };

  if (opts.clickToken) {
    const exact = opts.clicks.find(
      (c) => c.click_token === opts.clickToken && c.business_id === opts.businessId && c.partner_id === opts.partnerId
    );
    if (exact) {
      if (isWithinRetention(exact)) {
        return { matched_click: exact, attributed_by: 'SIGNED_CLICK_WINDOW', expired_click_found: false };
      }
      return { matched_click: null, attributed_by: 'DIRECT_PARTNER', expired_click_found: true };
    }
  }

  const scoped = opts.clicks
    .filter((c) => c.business_id === opts.businessId && c.partner_id === opts.partnerId)
    .sort((a, b) => b.clicked_at.localeCompare(a.clicked_at));

  if (opts.referralTag) {
    const tagMatch = scoped.find((c) => c.referral_tag === opts.referralTag && isWithinRetention(c));
    if (tagMatch) {
      return { matched_click: tagMatch, attributed_by: 'REFERRAL_TAG', expired_click_found: false };
    }
  }

  if (opts.shopperHash) {
    const shopperMatch = scoped.find((c) => c.shopper_hash === opts.shopperHash && isWithinRetention(c));
    if (shopperMatch) {
      return { matched_click: shopperMatch, attributed_by: 'SIGNED_CLICK_WINDOW', expired_click_found: false };
    }
  }

  return { matched_click: null, attributed_by: 'DIRECT_PARTNER', expired_click_found: false };
}

export function computePartnerConversionReversal(opts: {
  conversion: PartnerConversionRecord;
  reverseCommissionMinor?: number | null;
  reverseTaxMinor?: number | null;
}): {
  reverse_commission_minor: number;
  reverse_tax_minor: number;
  new_reversed_commission_minor: number;
  new_reversed_tax_minor: number;
  new_net_commission_minor: number;
  next_status: 'REVERSED' | 'PARTIAL_REVERSED';
} {
  const remainingComm = Math.max(
    0,
    Math.round(opts.conversion.gross_commission_minor - opts.conversion.reversed_commission_minor)
  );
  const remainingTax = Math.max(
    0,
    Math.round(opts.conversion.tax_minor - opts.conversion.reversed_tax_minor)
  );

  const reqComm =
    opts.reverseCommissionMinor !== undefined && opts.reverseCommissionMinor !== null
      ? Math.max(0, Math.min(remainingComm, Math.round(opts.reverseCommissionMinor)))
      : remainingComm;

  let reqTax: number;
  if (opts.reverseTaxMinor !== undefined && opts.reverseTaxMinor !== null) {
    reqTax = Math.max(0, Math.min(remainingTax, Math.round(opts.reverseTaxMinor)));
  } else if (remainingComm > 0 && remainingTax > 0) {
    reqTax =
      reqComm === remainingComm
        ? remainingTax
        : Math.min(remainingTax, Math.round((remainingTax * reqComm) / remainingComm));
  } else {
    reqTax = 0;
  }

  const newRevComm = opts.conversion.reversed_commission_minor + reqComm;
  const newRevTax = opts.conversion.reversed_tax_minor + reqTax;
  const newNet = Math.max(0, opts.conversion.gross_commission_minor - newRevComm);
  const nextStatus: 'REVERSED' | 'PARTIAL_REVERSED' =
    newRevComm >= opts.conversion.gross_commission_minor ? 'REVERSED' : 'PARTIAL_REVERSED';

  return {
    reverse_commission_minor: reqComm,
    reverse_tax_minor: reqTax,
    new_reversed_commission_minor: newRevComm,
    new_reversed_tax_minor: newRevTax,
    new_net_commission_minor: newNet,
    next_status: nextStatus,
  };
}

export function reconcilePartnerStatement(opts: {
  reconciliationId: string;
  businessId: string;
  partnerId: string;
  mazeConversions: readonly PartnerConversionRecord[];
  statementLines: readonly ParsedConversionReportRow[];
  nowIso: string;
}): {
  lines: PartnerReconciliationLineRecord[];
  maze_conversion_count: number;
  statement_line_count: number;
  matched_count: number;
  unmatched_maze_count: number;
  unmatched_partner_count: number;
  variance_count: number;
  maze_commission_minor: number;
  statement_commission_minor: number;
  variance_minor: number;
  status: 'RECONCILED' | 'DISPUTED';
} {
  const mazeMap = new Map<string, PartnerConversionRecord>();
  for (const c of opts.mazeConversions) {
    mazeMap.set(c.external_order_id, c);
  }
  const stmtMap = new Map<string, ParsedConversionReportRow>();
  for (const s of opts.statementLines) {
    stmtMap.set(s.external_order_id, s);
  }

  const allOrderIds = Array.from(new Set([...mazeMap.keys(), ...stmtMap.keys()])).sort();
  const lines: PartnerReconciliationLineRecord[] = [];
  let matchedCount = 0;
  let unmatchedMazeCount = 0;
  let unmatchedPartnerCount = 0;
  let varianceCount = 0;
  let mazeTotalMinor = 0;
  let stmtTotalMinor = 0;

  for (let i = 0; i < allOrderIds.length; i += 1) {
    const orderId = allOrderIds[i];
    const maze = mazeMap.get(orderId) || null;
    const stmt = stmtMap.get(orderId) || null;

    const mazeComm = maze ? Math.max(0, maze.net_commission_minor) : 0;
    const stmtIsReversed = stmt ? stmt.status === 'CANCELLED' || stmt.status === 'RETURNED' : false;
    const stmtComm = stmt ? (stmtIsReversed ? 0 : Math.max(0, Number(stmt.commission_minor ?? 0))) : 0;
    const variance = stmtComm - mazeComm;

    mazeTotalMinor += mazeComm;
    stmtTotalMinor += stmtComm;

    let matchStatus: PartnerReconciliationLineRecord['match_status'];
    if (maze && !stmt) {
      matchStatus = 'MISSING_IN_STATEMENT';
      unmatchedMazeCount += 1;
    } else if (!maze && stmt) {
      matchStatus = 'MISSING_IN_MAZE';
      unmatchedPartnerCount += 1;
    } else if (maze && stmt && stmtIsReversed && maze.status !== 'REVERSED' && mazeComm > 0) {
      matchStatus = 'REVERSED_MISMATCH';
      varianceCount += 1;
    } else if (variance !== 0) {
      matchStatus = 'AMOUNT_VARIANCE';
      varianceCount += 1;
    } else {
      matchStatus = 'MATCHED';
      matchedCount += 1;
    }

    lines.push({
      id: `${opts.reconciliationId}_ln_${i + 1}`,
      reconciliation_id: opts.reconciliationId,
      business_id: opts.businessId,
      partner_id: opts.partnerId,
      external_order_id: orderId,
      conversion_id: maze?.id ?? null,
      maze_commission_minor: mazeComm,
      statement_commission_minor: stmtComm,
      variance_minor: variance,
      match_status: matchStatus,
      partner_status: stmt?.status ?? null,
      notes: stmt?.notes ?? null,
      created_at: opts.nowIso,
    });
  }

  const totalVariance = stmtTotalMinor - mazeTotalMinor;
  const hasDiscrepancies =
    unmatchedMazeCount > 0 || unmatchedPartnerCount > 0 || varianceCount > 0 || totalVariance !== 0;

  return {
    lines,
    maze_conversion_count: opts.mazeConversions.length,
    statement_line_count: opts.statementLines.length,
    matched_count: matchedCount,
    unmatched_maze_count: unmatchedMazeCount,
    unmatched_partner_count: unmatchedPartnerCount,
    variance_count: varianceCount,
    maze_commission_minor: mazeTotalMinor,
    statement_commission_minor: stmtTotalMinor,
    variance_minor: totalVariance,
    status: hasDiscrepancies ? 'DISPUTED' : 'RECONCILED',
  };
}

/**
 * Builds balanced ERP accrual journal using existing affiliate billing accounts:
 *   Dr 1100 Affiliate Commission Receivables
 *   Cr 4045 Affiliate Commission Revenue
 *   Cr 2100 Output VAT Payable (when effective tax applies)
 * Validated through both src/shared/erpAccounting.ts (buildBalancedJournalEntry)
 * and PostingJournalInput for prepareJournalPosting.
 */
export function buildPartnerAccrualJournalData(opts: {
  journalId: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  partnerCode: string;
  conversionId: string;
  externalOrderId: string;
  entryDate: string;
  grossCommissionMinor: number;
  taxMinor: number;
  idempotencyKey: string;
  createdBy: string;
  createdAt: string;
}): {
  postingInput: PostingJournalInput;
  erpEntry: JournalEntryRecord;
} | null {
  const grossMinor = Math.max(0, Math.round(opts.grossCommissionMinor));
  const taxMinor = Math.max(0, Math.round(opts.taxMinor));
  const receivableMinor = grossMinor + taxMinor;
  if (receivableMinor <= 0) return null;

  const lines = [
    {
      account_code: AFFILIATE_RECEIVABLES_ACCOUNT_CODE,
      debit_minor: receivableMinor,
      credit_minor: 0,
      line_memo: `Affiliate commission receivable (${opts.partnerCode} · ${opts.externalOrderId})`,
      dimension_tag: opts.branchId,
    },
    ...(grossMinor > 0
      ? [
          {
            account_code: AFFILIATE_REVENUE_ACCOUNT_CODE,
            debit_minor: 0,
            credit_minor: grossMinor,
            line_memo: `Affiliate commission revenue (${opts.partnerCode})`,
            dimension_tag: opts.branchId,
          },
        ]
      : []),
    ...(taxMinor > 0
      ? [
          {
            account_code: AFFILIATE_VAT_OUTPUT_ACCOUNT_CODE,
            debit_minor: 0,
            credit_minor: taxMinor,
            line_memo: `Output VAT on affiliate commission (${opts.partnerCode})`,
            dimension_tag: opts.branchId,
          },
        ]
      : []),
  ];

  const erpEntry = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'AFFILIATE',
    source_id: opts.conversionId,
    memo: `Partner affiliate accrual · ${opts.partnerCode} (${opts.externalOrderId})`,
    lines: lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(l.debit_minor),
      credit_kes: minorToKes(l.credit_minor),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  });

  const postingInput: PostingJournalInput = {
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'AFFILIATE',
    source_id: opts.conversionId,
    memo: erpEntry.memo,
    lines,
    entry_kind: 'STANDARD',
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  };

  return { postingInput, erpEntry };
}

/**
 * Builds balanced reversal journal on return/cancellation:
 *   Dr 4045 Affiliate Commission Revenue
 *   Dr 2100 Output VAT Payable (if tax was accrued)
 *   Cr 1100 Affiliate Commission Receivables
 */
export function buildPartnerReversalJournalData(opts: {
  journalId: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  partnerCode: string;
  conversionId: string;
  externalOrderId: string;
  reversedJournalId?: string | null;
  reason: string;
  entryDate: string;
  reverseCommissionMinor: number;
  reverseTaxMinor: number;
  idempotencyKey: string;
  createdBy: string;
  createdAt: string;
}): {
  postingInput: PostingJournalInput;
  erpEntry: JournalEntryRecord;
} | null {
  const revComm = Math.max(0, Math.round(opts.reverseCommissionMinor));
  const revTax = Math.max(0, Math.round(opts.reverseTaxMinor));
  const totalCredit = revComm + revTax;
  if (totalCredit <= 0) return null;

  const lines = [
    ...(revComm > 0
      ? [
          {
            account_code: AFFILIATE_REVENUE_ACCOUNT_CODE,
            debit_minor: revComm,
            credit_minor: 0,
            line_memo: `Commission reversal (${opts.partnerCode} · ${opts.externalOrderId})`,
            dimension_tag: opts.branchId,
          },
        ]
      : []),
    ...(revTax > 0
      ? [
          {
            account_code: AFFILIATE_VAT_OUTPUT_ACCOUNT_CODE,
            debit_minor: revTax,
            credit_minor: 0,
            line_memo: `VAT reversal on cancelled commission (${opts.externalOrderId})`,
            dimension_tag: opts.branchId,
          },
        ]
      : []),
    {
      account_code: AFFILIATE_RECEIVABLES_ACCOUNT_CODE,
      debit_minor: 0,
      credit_minor: totalCredit,
      line_memo: `Receivable reversal (${opts.reason})`,
      dimension_tag: opts.branchId,
    },
  ];

  const erpEntry = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'AFFILIATE',
    source_id: opts.conversionId,
    memo: `Partner commission reversal · ${opts.partnerCode} (${opts.externalOrderId}): ${opts.reason}`,
    lines: lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(l.debit_minor),
      credit_kes: minorToKes(l.credit_minor),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  });

  const postingInput: PostingJournalInput = {
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'AFFILIATE',
    source_id: opts.conversionId,
    memo: erpEntry.memo,
    lines,
    entry_kind: 'REVERSAL',
    reversed_journal_id: opts.reversedJournalId ?? undefined,
    reversal_reason: opts.reason,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  };

  return { postingInput, erpEntry };
}

/**
 * Builds balanced partner settlement receipt journal:
 *   Dr 1010/1020/1030 Cash / M-Pesa / Bank
 *   Cr 1100 Affiliate Commission Receivables
 */
export function buildPartnerReceiptJournalData(opts: {
  journalId: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  partnerCode: string;
  reconciliationId: string;
  periodYm: string;
  settlementChannel: PartnerSettlementChannel;
  settlementReference: string;
  entryDate: string;
  amountMinor: number;
  coa?: readonly PartnerCoaAccountLike[];
  idempotencyKey: string;
  createdBy: string;
  createdAt: string;
}): {
  postingInput: PostingJournalInput;
  erpEntry: JournalEntryRecord;
} | null {
  const amt = Math.max(0, Math.round(opts.amountMinor));
  if (amt <= 0) return null;

  const cashAcct = resolveAffiliateSettlementAccountCode(opts.settlementChannel, opts.coa);
  const lines = [
    {
      account_code: cashAcct,
      debit_minor: amt,
      credit_minor: 0,
      line_memo: `Affiliate commission receipt (${opts.partnerCode} · ${opts.settlementReference})`,
      dimension_tag: opts.branchId,
    },
    {
      account_code: AFFILIATE_RECEIVABLES_ACCOUNT_CODE,
      debit_minor: 0,
      credit_minor: amt,
      line_memo: `Clear affiliate receivable (${opts.partnerCode} · ${opts.periodYm})`,
      dimension_tag: opts.branchId,
    },
  ];

  const erpEntry = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'AFFILIATE',
    source_id: opts.reconciliationId,
    memo: `Partner settlement receipt · ${opts.partnerCode} (${opts.periodYm}) ref ${opts.settlementReference}`,
    lines: lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(l.debit_minor),
      credit_kes: minorToKes(l.credit_minor),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  });

  const postingInput: PostingJournalInput = {
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'AFFILIATE',
    source_id: opts.reconciliationId,
    memo: erpEntry.memo,
    lines,
    entry_kind: 'STANDARD',
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  };

  return { postingInput, erpEntry };
}

export function aggregatePartnerPerformance(opts: {
  partners: readonly PartnerRecord[];
  catalogItems: readonly PartnerCatalogItemRecord[];
  clicks: readonly PartnerClickRecord[];
  conversions: readonly PartnerConversionRecord[];
  config: ResolvedPartnerConfig;
  nowIso: string;
}): PartnerPerformanceSummary {
  const rows: PartnerPerformanceRow[] = [];

  for (const p of opts.partners) {
    const items = opts.catalogItems.filter((i) => i.partner_id === p.id);
    const pClicks = opts.clicks.filter((c) => c.partner_id === p.id);
    const pConvs = opts.conversions.filter((c) => c.partner_id === p.id);

    const ttl = p.freshness_ttl_minutes || opts.config.default_freshness_ttl_minutes;
    let liveCount = 0;
    let staleCount = 0;
    let mappedCount = 0;
    let r2SyncedCount = 0;

    for (const item of items) {
      const f = evaluatePartnerStockFreshness({
        syncedAtIso: item.feed_synced_at,
        nowIso: opts.nowIso,
        freshnessTtlMinutes: ttl,
        reportedStockQty: item.reported_stock_qty,
        listingType: p.listing_type,
      });
      if (f.stock_is_live) liveCount += 1;
      else staleCount += 1;
      if (item.mapping_status === 'MATCHED' && item.canonical_id) mappedCount += 1;
      if (item.image_sync_status === 'SYNCED') r2SyncedCount += 1;
    }

    const partnerFeedFresh = evaluatePartnerStockFreshness({
      syncedAtIso: p.last_feed_sync_at,
      nowIso: opts.nowIso,
      freshnessTtlMinutes: ttl,
      listingType: p.listing_type,
    }).stock_is_live;

    let gmvMinor = 0;
    let grossMinor = 0;
    let revMinor = 0;
    let netMinor = 0;
    let settledMinor = 0;
    let reversedCount = 0;

    for (const conv of pConvs) {
      if (conv.status === 'REVERSED') reversedCount += 1;
      gmvMinor += Math.max(0, conv.order_total_minor);
      grossMinor += Math.max(0, conv.gross_commission_minor);
      revMinor += Math.max(0, conv.reversed_commission_minor);
      netMinor += Math.max(0, conv.net_commission_minor);
      if (conv.status === 'SETTLED') {
        settledMinor += Math.max(0, conv.net_commission_minor);
      }
    }

    const activeConvs = pConvs.filter((c) => c.status !== 'REVERSED').length;
    const convRateBps =
      pClicks.length > 0 ? Math.min(10_000, Math.round((activeConvs * 10_000) / pClicks.length)) : 0;

    rows.push({
      partner_id: p.id,
      partner_code: p.partner_code,
      partner_name: p.name,
      listing_type: p.listing_type,
      status: p.status,
      catalog_items_count: items.length,
      live_stock_items_count: liveCount,
      stale_stock_items_count: staleCount,
      mapped_canonical_count: mappedCount,
      r2_synced_images_count: r2SyncedCount,
      clicks_count: pClicks.length,
      conversions_count: pConvs.length,
      reversed_count: reversedCount,
      conversion_rate_bps: convRateBps,
      gmv_minor: gmvMinor,
      gross_commission_minor: grossMinor,
      reversed_commission_minor: revMinor,
      net_commission_minor: netMinor,
      settled_commission_minor: settledMinor,
      receivable_balance_minor: Math.max(0, netMinor - settledMinor),
      last_feed_sync_at: p.last_feed_sync_at,
      feed_is_fresh: partnerFeedFresh,
    });
  }

  const totalClicks = rows.reduce((s, r) => s + r.clicks_count, 0);
  const totalConvs = rows.reduce((s, r) => s + r.conversions_count, 0);
  const totalActiveConvs = opts.conversions.filter((c) => c.status !== 'REVERSED').length;
  const totalGross = rows.reduce((s, r) => s + r.gross_commission_minor, 0);
  const totalRev = rows.reduce((s, r) => s + r.reversed_commission_minor, 0);
  const totalNet = rows.reduce((s, r) => s + r.net_commission_minor, 0);
  const totalSettled = rows.reduce((s, r) => s + r.settled_commission_minor, 0);

  return {
    total_partners: rows.length,
    active_partners: rows.filter((r) => r.status === 'ACTIVE').length,
    total_clicks: totalClicks,
    total_conversions: totalConvs,
    conversion_rate_bps:
      totalClicks > 0 ? Math.min(10_000, Math.round((totalActiveConvs * 10_000) / totalClicks)) : 0,
    total_gmv_minor: rows.reduce((s, r) => s + r.gmv_minor, 0),
    total_gross_commission_minor: totalGross,
    total_reversed_commission_minor: totalRev,
    total_net_commission_minor: totalNet,
    total_settled_commission_minor: totalSettled,
    total_receivable_balance_minor: Math.max(0, totalNet - totalSettled),
    partners: rows,
  };
}
