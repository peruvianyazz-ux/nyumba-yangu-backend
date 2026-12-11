import { normalizeBusinessVerticalId } from '../businessVerticals.ts';
import {
  COMPLIANCE_DISCLAIMER,
  COMPLIANCE_PACK_CODES,
  type ApplicabilityDecision,
  type ComplianceActorRole,
  type ComplianceApplicabilityCriteria,
  type ComplianceApplicabilityStatus,
  type ComplianceBusinessProfile,
  type ComplianceChecklistItem,
  type ComplianceChecklistTemplateItem,
  type ComplianceDashboardSummary,
  type ComplianceEvidenceDocument,
  type ComplianceEvidenceRequirementDef,
  type ComplianceLegalEntityType,
  type ComplianceLicenceStatus,
  type CompliancePackCode,
  type CompliancePackRecord,
  type ComplianceRequiredFieldDef,
  type ComplianceRoleCapabilities,
  type ComplianceValidationIssue,
  type ComplianceValidationRuleSpec,
  type ExpiringLicenceAlert,
  type OpenComplianceItemAlert,
  type RegulatoryRuleRow,
} from './types.ts';

export const STATUTORY_FINANCE_PACKS: readonly CompliancePackCode[] = [
  'KRA',
  'NSSF',
  'SHIF',
  'HOUSING_LEVY',
];

const STATUTORY_FINANCE_PACK_SET = new Set<CompliancePackCode>(STATUTORY_FINANCE_PACKS);

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export function diffDaysIso(fromDate: string, toDate: string): number {
  const fromMs = Date.parse(`${fromDate.slice(0, 10)}T00:00:00Z`);
  const toMs = Date.parse(`${toDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function isIsoDateString(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

/**
 * Resolves role-based access capabilities for the Compliance Engine.
 * - cashier: no access (locked to POS)
 * - auditor: read-only audit inspection across all packs, rules, history, and evidence
 * - accountant: full edit/checklist/evidence on statutory tax & payroll packs (KRA, NSSF, SHIF, HOUSING_LEVY),
 *               read-only visibility on sector/county operational packs
 * - owner / manager / admin: full access across all packs, profile, evidence, rule versions & verification
 */
export function resolveComplianceRoleCapabilities(
  rawRole: string | null | undefined
): ComplianceRoleCapabilities {
  const normalized = String(rawRole || 'owner').trim().toLowerCase() as ComplianceActorRole;
  const actorRole: ComplianceActorRole =
    normalized === 'admin' ||
    normalized === 'owner' ||
    normalized === 'manager' ||
    normalized === 'accountant' ||
    normalized === 'auditor' ||
    normalized === 'cashier'
      ? normalized
      : 'owner';

  if (actorRole === 'cashier') {
    return {
      actor_role: 'cashier',
      can_access_dashboard: false,
      can_edit_profile: false,
      can_manage_all_packs: false,
      can_edit_statutory_packs_only: false,
      can_upload_evidence: false,
      can_verify_rules: false,
      can_create_rule_versions: false,
      can_post_fee_journals: false,
      read_only: true,
      allowed_edit_packs: [],
      access_summary: 'POS Cashier — Compliance & Regulatory Registry is restricted.',
    };
  }

  if (actorRole === 'auditor') {
    return {
      actor_role: 'auditor',
      can_access_dashboard: true,
      can_edit_profile: false,
      can_manage_all_packs: false,
      can_edit_statutory_packs_only: false,
      can_upload_evidence: false,
      can_verify_rules: false,
      can_create_rule_versions: false,
      can_post_fee_journals: false,
      read_only: true,
      allowed_edit_packs: [],
      access_summary:
        'Auditor (Read-Only) — Inspect regulatory rules, update history, checklists, and evidence files.',
    };
  }

  if (actorRole === 'accountant') {
    return {
      actor_role: 'accountant',
      can_access_dashboard: true,
      can_edit_profile: false,
      can_manage_all_packs: false,
      can_edit_statutory_packs_only: true,
      can_upload_evidence: true,
      can_verify_rules: false,
      can_create_rule_versions: false,
      can_post_fee_journals: true,
      read_only: false,
      allowed_edit_packs: [...STATUTORY_FINANCE_PACKS],
      access_summary:
        'Accountant & Statutory — Manage KRA, NSSF, SHIF & Housing Levy packs, checklists, evidence & fee journals; read-only on sector/county permits.',
    };
  }

  return {
    actor_role: actorRole,
    can_access_dashboard: true,
    can_edit_profile: true,
    can_manage_all_packs: true,
    can_edit_statutory_packs_only: false,
    can_upload_evidence: true,
    can_verify_rules: true,
    can_create_rule_versions: true,
    can_post_fee_journals: true,
    read_only: false,
    allowed_edit_packs: [...COMPLIANCE_PACK_CODES],
    access_summary:
      actorRole === 'admin'
        ? 'Platform Admin — Full inspection, rule versioning, and verification across regulatory packs.'
        : 'Owner / Manager — Full compliance profile, all 11 regulatory packs, document upload, rule versioning, and verification.',
  };
}

export function canRoleEditPack(
  capabilities: ComplianceRoleCapabilities,
  packCode: CompliancePackCode
): boolean {
  if (capabilities.read_only) return false;
  if (capabilities.can_manage_all_packs) return true;
  if (capabilities.can_edit_statutory_packs_only) {
    return STATUTORY_FINANCE_PACK_SET.has(packCode);
  }
  return false;
}

/**
 * Selects the currently effective regulatory rule row per pack_code on `asOfDate`.
 * Rules are strictly database rows with effective_from and optional expiry_date.
 */
export function resolveEffectiveRegulatoryRules(
  rules: readonly RegulatoryRuleRow[],
  asOfDate: string
): RegulatoryRuleRow[] {
  const cleanDate = isIsoDateString(asOfDate) ? asOfDate : new Date().toISOString().slice(0, 10);
  const byPack = new Map<CompliancePackCode, RegulatoryRuleRow[]>();

  for (const rule of rules) {
    if (Number(rule.is_active ?? 1) !== 1) continue;
    if (rule.effective_from && rule.effective_from > cleanDate) continue;
    if (rule.expiry_date && rule.expiry_date < cleanDate) continue;
    const list = byPack.get(rule.pack_code) || [];
    list.push(rule);
    byPack.set(rule.pack_code, list);
  }

  const chosen: RegulatoryRuleRow[] = [];
  for (const packCode of COMPLIANCE_PACK_CODES) {
    const candidates = byPack.get(packCode) || [];
    if (candidates.length === 0) continue;
    candidates.sort((a, b) => {
      if (b.effective_from !== a.effective_from) {
        return b.effective_from.localeCompare(a.effective_from);
      }
      return Number(b.version || 1) - Number(a.version || 1);
    });
    chosen.push(candidates[0]);
  }
  return chosen;
}

export function parseRuleCriteria(rule: RegulatoryRuleRow): ComplianceApplicabilityCriteria {
  return safeJsonParse<ComplianceApplicabilityCriteria>(rule.applicability_criteria_json, {
    industries: ['*'],
    counties: ['*'],
    legal_entity_types: ['*'],
    licence_statuses: ['*'],
  });
}

export function parseRuleRequiredFields(rule: RegulatoryRuleRow): ComplianceRequiredFieldDef[] {
  return safeJsonParse<ComplianceRequiredFieldDef[]>(rule.required_data_json, []);
}

export function parseRuleEvidenceRequired(
  rule: RegulatoryRuleRow
): ComplianceEvidenceRequirementDef[] {
  return safeJsonParse<ComplianceEvidenceRequirementDef[]>(rule.evidence_required_json, []);
}

export function parseRuleValidationSpec(
  rule: RegulatoryRuleRow
): ComplianceValidationRuleSpec {
  return safeJsonParse<ComplianceValidationRuleSpec>(rule.validation_rule_json, {
    mode: 'ALL_OF',
    rules: [],
  });
}

export function parseRuleChecklistTemplate(
  rule: RegulatoryRuleRow
): ComplianceChecklistTemplateItem[] {
  return safeJsonParse<ComplianceChecklistTemplateItem[]>(rule.checklist_template_json, []);
}

function normalizeCountyToken(val: string | null | undefined): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+county$/i, '')
    .trim();
}

export interface ApplicabilityEvalContext {
  profile: ComplianceBusinessProfile;
  existingPacksByCode?: ReadonlyMap<CompliancePackCode, CompliancePackRecord>;
  asOfDate: string;
}

/**
 * Pure compliance applicability engine:
 * Decides which packs apply from business vertical, county, legal entity, and licence status,
 * reading criteria strictly from effective-dated `regulatory_rules` database rows.
 */
export function evaluateComplianceApplicability(
  effectiveRules: readonly RegulatoryRuleRow[],
  ctx: ApplicabilityEvalContext
): ApplicabilityDecision[] {
  const { profile, existingPacksByCode, asOfDate } = ctx;
  const vertical = normalizeBusinessVerticalId(profile.business_vertical);
  const countyToken = normalizeCountyToken(profile.county);
  const entityType: ComplianceLegalEntityType = profile.legal_entity_type || 'SOLE_PROPRIETOR';
  const decisions: ApplicabilityDecision[] = [];

  for (const rule of effectiveRules) {
    const criteria = parseRuleCriteria(rule);
    const existingPack = existingPacksByCode?.get(rule.pack_code);
    const licenceStatus: ComplianceLicenceStatus = existingPack?.licence_status || 'NOT_REGISTERED';
    const reasons: string[] = [];

    // 1. Vertical / industry match
    const industries = Array.isArray(criteria.industries) ? criteria.industries : ['*'];
    const conditionalIndustries = Array.isArray(criteria.conditional_industries)
      ? criteria.conditional_industries
      : [];
    const directVerticalMatch = industries.includes('*') || industries.includes(vertical);
    const conditionalVerticalMatch = conditionalIndustries.includes(vertical);
    const activityVerticalOverride =
      (rule.pack_code === 'PCPB' && Number(profile.sells_agrochemicals_or_pesticides || 0) === 1) ||
      (rule.pack_code === 'EPRA' && Number(profile.handles_energy_or_fuel_lpg || 0) === 1) ||
      (rule.pack_code === 'CA' && Number(profile.operates_isp_or_telecom || 0) === 1) ||
      (rule.pack_code === 'PPB' && Number(profile.handles_pharmaceuticals || 0) === 1) ||
      (rule.pack_code === 'NTSA' && Number(profile.operates_delivery_fleet || 0) === 1) ||
      (rule.pack_code === 'ODPC' && Number(profile.handles_personal_data || 0) === 1);

    const verticalMatched =
      directVerticalMatch || conditionalVerticalMatch || activityVerticalOverride;
    if (directVerticalMatch) {
      reasons.push(`Vertical '${vertical}' matches rule industry scope.`);
    } else if (activityVerticalOverride) {
      reasons.push(`Business activity profile flag triggers ${rule.pack_code} applicability.`);
    } else if (conditionalVerticalMatch) {
      reasons.push(
        `Vertical '${vertical}' is conditionally in scope if handling regulated goods/services.`
      );
    } else {
      reasons.push(`Vertical '${vertical}' is outside rule industry scope (${industries.join(', ')}).`);
    }

    // 2. County match
    const allowedCounties = Array.isArray(criteria.counties) ? criteria.counties : ['*'];
    const countyMatched =
      allowedCounties.includes('*') ||
      (Boolean(countyToken) &&
        allowedCounties.some((c) => normalizeCountyToken(c) === countyToken));

    if (!countyMatched) {
      reasons.push(
        countyToken
          ? `County '${profile.county}' is outside rule jurisdiction (${allowedCounties.join(', ')}).`
          : 'Business county is not configured; county-specific rule match pending.'
      );
    } else if (rule.pack_code === 'COUNTY_PERMIT') {
      reasons.push(
        profile.county?.trim()
          ? `County permit scoped to ${profile.county.trim()} County.`
          : 'County permit applies across Kenyan counties — set your county in business profile.'
      );
    }

    // 3. Legal entity match
    const allowedEntities = Array.isArray(criteria.legal_entity_types)
      ? (criteria.legal_entity_types as string[])
      : ['*'];
    const entityMatched =
      allowedEntities.includes('*') || allowedEntities.includes(entityType);

    if (!entityMatched) {
      reasons.push(
        `Legal entity '${entityType}' is outside rule entity filter (${allowedEntities.join(', ')}).`
      );
    } else {
      reasons.push(`Legal entity '${entityType}' is included in rule criteria.`);
    }

    // Employee / operational condition check
    let employeeConditionSatisfied = true;
    let employeeConditionalOnly = false;
    if (criteria.requires_employees) {
      if (Number(profile.employee_count || 0) > 0) {
        reasons.push(`Business reports ${profile.employee_count} staff member(s).`);
      } else if (entityType === 'LIMITED_COMPANY' || entityType === 'SACCO_COOP' || entityType === 'NGO_TRUST') {
        employeeConditionalOnly = true;
        reasons.push(
          '0 employees recorded — employer statutory obligations may still apply if directors/staff are paid.'
        );
      } else {
        employeeConditionSatisfied = false;
        reasons.push('No employees recorded (0 staff); statutory payroll pack not triggered.');
      }
    }

    // 4. Licence status match & exemption handling
    const allowedStatuses = Array.isArray(criteria.licence_statuses)
      ? (criteria.licence_statuses as string[])
      : ['*'];
    const statusMatched =
      allowedStatuses.includes('*') || allowedStatuses.includes(licenceStatus);

    let status: ComplianceApplicabilityStatus = 'APPLICABLE';
    if (licenceStatus === 'EXEMPT' || licenceStatus === 'NOT_REQUIRED') {
      status = 'EXEMPT';
      reasons.push(`Marked as ${licenceStatus} on business compliance record.`);
    } else if (!verticalMatched || !countyMatched || !entityMatched || !employeeConditionSatisfied) {
      status = 'NOT_APPLICABLE';
    } else if (!statusMatched) {
      status = 'NOT_APPLICABLE';
      reasons.push(`Licence status '${licenceStatus}' does not trigger active rule.`);
    } else if (
      (conditionalVerticalMatch && !directVerticalMatch && !activityVerticalOverride) ||
      employeeConditionalOnly ||
      (rule.pack_code === 'COUNTY_PERMIT' && !profile.county?.trim())
    ) {
      status = 'CONDITIONAL';
    } else {
      status = 'APPLICABLE';
    }

    if (existingPack?.expiry_date && existingPack.expiry_date < asOfDate && status === 'APPLICABLE') {
      reasons.push(`Recorded licence expired on ${existingPack.expiry_date}.`);
    }

    decisions.push({
      pack_code: rule.pack_code,
      rule_id: rule.id,
      rule_identifier: rule.identifier,
      rule_version: Number(rule.version || 1),
      authority: rule.authority,
      jurisdiction: rule.jurisdiction,
      industry: rule.industry,
      applicable: status === 'APPLICABLE' || status === 'CONDITIONAL',
      status,
      reasons,
      matched_factors: {
        vertical: verticalMatched,
        county: countyMatched,
        legal_entity: entityMatched,
        licence_status: statusMatched,
      },
      verification_status: rule.verification_status,
    });
  }

  return decisions;
}

/**
 * Evaluates a pack's `validation_rule_json`, `required_data_json`, and evidence count
 * against the business's declared values and uploaded documents.
 */
export function evaluatePackValidation(params: {
  rule: RegulatoryRuleRow;
  pack: Pick<
    CompliancePackRecord,
    | 'applicability_status'
    | 'licence_status'
    | 'registration_no'
    | 'issued_date'
    | 'expiry_date'
    | 'declared_data_json'
  >;
  evidenceCount: number;
  asOfDate: string;
}): { passed: boolean; issues: ComplianceValidationIssue[] } {
  const { rule, pack, evidenceCount, asOfDate } = params;
  const issues: ComplianceValidationIssue[] = [];

  if (
    pack.applicability_status === 'NOT_APPLICABLE' ||
    pack.applicability_status === 'EXEMPT' ||
    pack.licence_status === 'NOT_REQUIRED' ||
    pack.licence_status === 'EXEMPT'
  ) {
    return { passed: true, issues: [] };
  }

  const declared = safeJsonParse<Record<string, unknown>>(pack.declared_data_json, {});
  const fieldLookup = (fieldName: string): unknown => {
    if (fieldName === 'registration_no' || fieldName === 'registration_number') {
      return pack.registration_no ?? declared[fieldName];
    }
    if (fieldName === 'issued_date') return pack.issued_date ?? declared.issued_date;
    if (fieldName === 'expiry_date') return pack.expiry_date ?? declared.expiry_date;
    if (fieldName === 'licence_status') return pack.licence_status;
    return declared[fieldName];
  };

  if (rule.verification_status === 'NEEDS_VERIFICATION') {
    issues.push({
      code: 'RULE_NEEDS_VERIFICATION',
      severity: 'warning',
      message: `Rule ${rule.identifier} is marked NEEDS_VERIFICATION — confirm authority thresholds, fees, and due dates before relying on it.`,
    });
  }

  const requiredFields = parseRuleRequiredFields(rule);
  for (const f of requiredFields) {
    if (!f.required) continue;
    const val = fieldLookup(f.key);
    const missing =
      val === undefined || val === null || (typeof val === 'string' && val.trim() === '');
    if (missing) {
      issues.push({
        code: `MISSING_FIELD_${f.key.toUpperCase()}`,
        severity: 'error',
        message: `${f.label} is not yet recorded.`,
      });
    }
  }

  const spec = parseRuleValidationSpec(rule);
  const atomicResults: ComplianceValidationIssue[][] = [];

  for (const atomic of spec.rules || []) {
    const subIssues: ComplianceValidationIssue[] = [];
    if (atomic.kind === 'REQUIRED_FIELDS') {
      for (const f of atomic.fields) {
        const val = fieldLookup(f);
        if (val === undefined || val === null || (typeof val === 'string' && val.trim() === '')) {
          subIssues.push({
            code: `VAL_REQUIRED_${f.toUpperCase()}`,
            severity: 'error',
            message: atomic.message || `Missing required compliance field '${f}'.`,
          });
        }
      }
    } else if (atomic.kind === 'REGEX_MATCH') {
      const val = String(fieldLookup(atomic.field) ?? '').trim();
      if (val) {
        try {
          const re = new RegExp(atomic.pattern);
          if (!re.test(val)) {
            subIssues.push({
              code: `VAL_FORMAT_${atomic.field.toUpperCase()}`,
              severity: 'error',
              message: atomic.message || `Field '${atomic.field}' does not match expected format.`,
            });
          }
        } catch {
          // Invalid user regex should not crash worker
        }
      }
    } else if (atomic.kind === 'EXPIRY_NOT_PASSED') {
      const exp = String(fieldLookup(atomic.field || 'expiry_date') ?? '').trim();
      if (exp && isIsoDateString(exp) && exp < asOfDate) {
        subIssues.push({
          code: 'VAL_EXPIRED',
          severity: 'error',
          message: atomic.message || `Recorded expiry date (${exp}) has passed.`,
        });
      }
    } else if (atomic.kind === 'MIN_EVIDENCE') {
      if (evidenceCount < Math.max(1, Number(atomic.count || 1))) {
        subIssues.push({
          code: 'VAL_MISSING_EVIDENCE',
          severity: 'error',
          message:
            atomic.message ||
            `Upload at least ${Math.max(1, Number(atomic.count || 1))} supporting evidence document(s).`,
        });
      }
    } else if (atomic.kind === 'LICENCE_STATUS_NOT_IN') {
      if (atomic.disallowed.includes(pack.licence_status)) {
        subIssues.push({
          code: 'VAL_LICENCE_STATUS',
          severity: 'error',
          message:
            atomic.message || `Current licence status '${pack.licence_status}' requires attention.`,
        });
      }
    }
    atomicResults.push(subIssues);
  }

  if (spec.mode === 'ANY_OF') {
    const anyPassed = atomicResults.some((arr) => arr.length === 0);
    if (!anyPassed) {
      for (const arr of atomicResults) {
        for (const iss of arr) {
          if (!issues.some((e) => e.code === iss.code)) issues.push(iss);
        }
      }
    }
  } else {
    for (const arr of atomicResults) {
      for (const iss of arr) {
        if (!issues.some((e) => e.code === iss.code)) issues.push(iss);
      }
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return {
    passed: !hasErrors,
    issues,
  };
}

export function summarizeComplianceDashboard(params: {
  asOfDate: string;
  rules: readonly RegulatoryRuleRow[];
  decisions: readonly ApplicabilityDecision[];
  packs: readonly CompliancePackRecord[];
  checklistItems: readonly ComplianceChecklistItem[];
  evidenceDocuments: readonly ComplianceEvidenceDocument[];
}): ComplianceDashboardSummary {
  const { asOfDate, rules, decisions, packs, checklistItems, evidenceDocuments } = params;
  const rulesById = new Map<string, RegulatoryRuleRow>(rules.map((r) => [r.id, r]));
  const activePackIds = new Set<string>();
  const expiringLicences: ExpiringLicenceAlert[] = [];

  for (const pack of packs) {
    if (
      pack.applicability_status === 'APPLICABLE' ||
      pack.applicability_status === 'CONDITIONAL'
    ) {
      activePackIds.add(pack.id);
    } else {
      continue;
    }

    if (pack.expiry_date && isIsoDateString(pack.expiry_date)) {
      const rule = rulesById.get(pack.rule_id);
      const leadDays = Math.max(1, Math.min(365, Number(rule?.lead_alert_days ?? 30)));
      const daysRemaining = diffDaysIso(asOfDate, pack.expiry_date);
      if (daysRemaining < 0 || pack.licence_status === 'EXPIRED') {
        expiringLicences.push({
          pack_id: pack.id,
          pack_code: pack.pack_code,
          authority: pack.authority,
          registration_no: pack.registration_no,
          licence_status: pack.licence_status,
          expiry_date: pack.expiry_date,
          days_remaining: daysRemaining,
          alert_level: 'EXPIRED',
          branch_id: pack.branch_id,
          verification_status: pack.verification_status,
        });
      } else if (daysRemaining <= leadDays || pack.licence_status === 'EXPIRING_SOON') {
        expiringLicences.push({
          pack_id: pack.id,
          pack_code: pack.pack_code,
          authority: pack.authority,
          registration_no: pack.registration_no,
          licence_status: pack.licence_status,
          expiry_date: pack.expiry_date,
          days_remaining: daysRemaining,
          alert_level: 'EXPIRING_SOON',
          branch_id: pack.branch_id,
          verification_status: pack.verification_status,
        });
      }
    }
  }

  expiringLicences.sort((a, b) => a.days_remaining - b.days_remaining);

  const openItems: OpenComplianceItemAlert[] = [];
  for (const item of checklistItems) {
    if (!activePackIds.has(item.pack_id)) continue;
    if (item.status === 'SUBMITTED' || item.status === 'EXEMPT') continue;
    const dueDays =
      item.due_date && isIsoDateString(item.due_date)
        ? diffDaysIso(asOfDate, item.due_date)
        : null;
    openItems.push({
      checklist_id: item.id,
      pack_id: item.pack_id,
      pack_code: item.pack_code,
      title: item.title,
      status: item.status,
      due_date: item.due_date,
      overdue: dueDays !== null && dueDays < 0,
      days_until_due: dueDays,
      verification_status: item.verification_status,
    });
  }

  openItems.sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    if (a.due_date && b.due_date) return a.due_date.localeCompare(b.due_date);
    if (a.due_date) return -1;
    if (b.due_date) return 1;
    return a.pack_code.localeCompare(b.pack_code);
  });

  const applicablePacksCount = decisions.filter((d) => d.status === 'APPLICABLE').length;
  const conditionalPacksCount = decisions.filter((d) => d.status === 'CONDITIONAL').length;
  const exemptOrNaCount = decisions.filter(
    (d) => d.status === 'EXEMPT' || d.status === 'NOT_APPLICABLE'
  ).length;
  const activeRules = rules.filter((r) => Number(r.is_active ?? 1) === 1);
  const needsVerificationCount = activeRules.filter(
    (r) => r.verification_status === 'NEEDS_VERIFICATION'
  ).length;
  const verifiedRulesCount = activeRules.filter(
    (r) => r.verification_status === 'VERIFIED'
  ).length;

  return {
    as_of_date: asOfDate,
    disclaimer: COMPLIANCE_DISCLAIMER,
    total_packs_evaluated: decisions.length,
    applicable_packs_count: applicablePacksCount,
    conditional_packs_count: conditionalPacksCount,
    exempt_or_not_applicable_count: exemptOrNaCount,
    needs_verification_rules_count: needsVerificationCount,
    verified_rules_count: verifiedRulesCount,
    expiring_licences_count: expiringLicences.filter((e) => e.alert_level === 'EXPIRING_SOON')
      .length,
    expired_licences_count: expiringLicences.filter((e) => e.alert_level === 'EXPIRED').length,
    open_checklist_items_count: openItems.length,
    overdue_checklist_items_count: openItems.filter((i) => i.overdue).length,
    evidence_documents_count: evidenceDocuments.length,
    expiring_licences: expiringLicences,
    open_items: openItems,
  };
}
