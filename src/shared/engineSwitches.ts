export type ReusableEngineKey = 'FULFILLMENT' | 'BOM_PRODUCTION' | 'PROJECTS';

export type EngineVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export interface EngineFeatureSwitchRecord {
  id: string;
  business_id: string;
  branch_id: string;
  engine_key: ReusableEngineKey;
  vertical_id?: string | null;
  enabled: number | boolean;
  effective_from: string;
  effective_to?: string | null;
  verification_status: EngineVerificationStatus;
  config_json?: string | null;
  notes?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OperationsEngineRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  domain: ReusableEngineKey;
  rule_code: string;
  rule_value_text?: string | null;
  rule_value_bps?: number | null;
  rule_value_minor?: number | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: EngineVerificationStatus;
  description?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedEngineState {
  engine_key: ReusableEngineKey;
  enabled: boolean;
  vertical_id: string | null;
  effective_from: string | null;
  verification_status: EngineVerificationStatus;
  config: Record<string, unknown>;
  source: 'branch_row' | 'main_row' | 'default_unconfigured';
}

export function isIsoDateEffective(
  asOfDate: string,
  effectiveFrom: string,
  effectiveTo?: string | null
): boolean {
  const cleanAsOf = String(asOfDate || '').slice(0, 10);
  const cleanFrom = String(effectiveFrom || '').slice(0, 10);
  if (!cleanAsOf || !cleanFrom) return false;
  if (cleanAsOf < cleanFrom) return false;
  if (effectiveTo && String(effectiveTo).trim()) {
    const cleanTo = String(effectiveTo).slice(0, 10);
    if (cleanAsOf > cleanTo) return false;
  }
  return true;
}

function parseSwitchConfig(raw: string | null | undefined): Record<string, unknown> {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed config JSON
  }
  return {};
}

export function resolveEffectiveEngineSwitch(
  rows: readonly EngineFeatureSwitchRecord[],
  opts: {
    business_id: string;
    branch_id?: string;
    engine_key: ReusableEngineKey;
    as_of_date: string;
  }
): ResolvedEngineState {
  const branchId = (opts.branch_id || 'main').trim() || 'main';
  const matching = rows.filter(
    (r) =>
      r.business_id === opts.business_id &&
      r.engine_key === opts.engine_key &&
      isIsoDateEffective(opts.as_of_date, r.effective_from, r.effective_to)
  );

  const branchRows = matching
    .filter((r) => r.branch_id === branchId)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  const mainRows = matching
    .filter((r) => r.branch_id === 'main')
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));

  const picked = branchRows[0] || mainRows[0];
  if (!picked) {
    return {
      engine_key: opts.engine_key,
      enabled: true,
      vertical_id: null,
      effective_from: null,
      verification_status: 'NEEDS_VERIFICATION',
      config: {},
      source: 'default_unconfigured',
    };
  }

  return {
    engine_key: opts.engine_key,
    enabled: Boolean(Number(picked.enabled)),
    vertical_id: picked.vertical_id ?? null,
    effective_from: picked.effective_from,
    verification_status: picked.verification_status,
    config: parseSwitchConfig(picked.config_json),
    source: branchRows[0] ? 'branch_row' : 'main_row',
  };
}

export function resolveEffectiveOperationsRule(
  rows: readonly OperationsEngineRuleRecord[],
  opts: {
    business_id: string;
    branch_id?: string;
    domain: ReusableEngineKey;
    rule_code: string;
    as_of_date: string;
  }
): OperationsEngineRuleRecord | null {
  const branchId = (opts.branch_id || 'main').trim() || 'main';
  const matching = rows.filter(
    (r) =>
      r.business_id === opts.business_id &&
      r.domain === opts.domain &&
      r.rule_code === opts.rule_code &&
      isIsoDateEffective(opts.as_of_date, r.effective_from, r.effective_to)
  );

  const branchRows = matching
    .filter((r) => r.branch_id === branchId)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  if (branchRows[0]) return branchRows[0];

  const mainRows = matching
    .filter((r) => r.branch_id === 'main')
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return mainRows[0] || null;
}

export function readRuleBoolean(
  rule: OperationsEngineRuleRecord | null,
  fallback = false
): boolean {
  if (!rule) return fallback;
  if (typeof rule.rule_value_text === 'string' && rule.rule_value_text.trim() !== '') {
    const clean = rule.rule_value_text.trim().toLowerCase();
    return clean === '1' || clean === 'true' || clean === 'yes';
  }
  if (typeof rule.rule_value_bps === 'number') {
    return rule.rule_value_bps > 0;
  }
  return fallback;
}

export function readRuleBps(
  rule: OperationsEngineRuleRecord | null,
  fallback = 0
): number {
  if (!rule || rule.rule_value_bps === null || rule.rule_value_bps === undefined) {
    return fallback;
  }
  return Math.trunc(Number(rule.rule_value_bps));
}

export function readRuleAccountCode(
  rule: OperationsEngineRuleRecord | null,
  fallbackCode: string
): string {
  const txt = typeof rule?.rule_value_text === 'string' ? rule.rule_value_text.trim() : '';
  return txt || fallbackCode;
}
