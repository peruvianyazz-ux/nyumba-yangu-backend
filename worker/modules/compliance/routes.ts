import { resolveAccountCodeByRole, resolveSystemRolesMap } from '../../../src/shared/accounting/coaTemplates.ts';
import {
  canRoleEditPack,
  evaluateComplianceApplicability,
  evaluatePackValidation,
  isIsoDateString,
  parseRuleChecklistTemplate,
  resolveComplianceRoleCapabilities,
  resolveEffectiveRegulatoryRules,
  safeJsonParse,
  summarizeComplianceDashboard,
} from '../../../src/shared/compliance/engine.ts';
import {
  DEFAULT_REGULATORY_RULE_TEMPLATES,
  buildSeedHistoryEntry,
} from '../../../src/shared/compliance/seedTemplates.ts';
import {
  COMPLIANCE_DISCLAIMER,
  COMPLIANCE_PACK_CODES,
  type ComplianceBusinessProfile,
  type ComplianceChecklistItem,
  type ComplianceChecklistStatus,
  type ComplianceDueCadence,
  type ComplianceEvidenceDocument,
  type ComplianceLegalEntityType,
  type ComplianceLicenceStatus,
  type CompliancePackCode,
  type CompliancePackRecord,
  type ComplianceRuleHistoryEntry,
  type ComplianceVerificationStatus,
  type RegulatoryRuleHistoryRow,
  type RegulatoryRuleRow,
} from '../../../src/shared/compliance/types.ts';
import { minorToKes } from '../../../src/shared/migration/normalizeVendorState.ts';
import { base64ToBytes } from '../../../src/shared/storage/service.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  type BusinessContext,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import { WorkerStorageService } from '../storage/service.ts';
import type { WorkerModule } from '../registry.ts';

const VALID_PACK_SET = new Set<CompliancePackCode>(COMPLIANCE_PACK_CODES);
const VALID_LEGAL_ENTITIES = new Set<ComplianceLegalEntityType>([
  'SOLE_PROPRIETOR',
  'PARTNERSHIP',
  'LIMITED_COMPANY',
  'SACCO_COOP',
  'NGO_TRUST',
  'UNREGISTERED_INFORMAL',
]);
const VALID_LICENCE_STATUSES = new Set<ComplianceLicenceStatus>([
  'NOT_REGISTERED',
  'APPLICATION_PENDING',
  'ACTIVE',
  'EXPIRING_SOON',
  'EXPIRED',
  'SUSPENDED',
  'EXEMPT',
  'NOT_REQUIRED',
]);
const VALID_CADENCES = new Set<ComplianceDueCadence>([
  'NEEDS_VERIFICATION',
  'MONTHLY',
  'QUARTERLY',
  'ANNUAL',
  'BIENNIAL',
  'ONE_OFF',
  'EVENT_DRIVEN',
]);
const VALID_CHECKLIST_STATUSES = new Set<ComplianceChecklistStatus>([
  'OPEN',
  'IN_PROGRESS',
  'SUBMITTED',
  'EXEMPT',
  'BLOCKED',
]);

function requireComplianceAccess(ctx: BusinessContext) {
  const caps = resolveComplianceRoleCapabilities(ctx.role);
  if (!caps.can_access_dashboard) {
    throw new GuardError(
      403,
      'FORBIDDEN',
      'POS cashiers cannot access Compliance & Regulatory Registry.'
    );
  }
  return caps;
}

function assertIsoDateOrNull(val: unknown, fieldName: string): string | null {
  if (val === null || val === undefined || val === '') return null;
  const clean = String(val).trim().slice(0, 10);
  if (!isIsoDateString(clean)) {
    throw new GuardError(400, 'INVALID_DATE', `${fieldName} must be YYYY-MM-DD.`);
  }
  return clean;
}

function parseBoundedInt(raw: unknown, fieldName: string, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new GuardError(400, 'INVALID_NUMBER', `${fieldName} must be a valid integer.`);
  }
  const int = Math.trunc(num);
  if (int < min || int > max) {
    throw new GuardError(400, 'OUT_OF_RANGE', `${fieldName} must be between ${min} and ${max}.`);
  }
  return int;
}

function normalizePackCode(raw: unknown): CompliancePackCode {
  const code = String(raw || '').trim().toUpperCase() as CompliancePackCode;
  if (!VALID_PACK_SET.has(code)) {
    throw new GuardError(400, 'INVALID_PACK_CODE', `Unsupported regulatory pack '${String(raw || '')}'.`);
  }
  return code;
}

async function ensureComplianceRulesAndProfileSeed(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  nowIso: string
): Promise<void> {
  const existingRule = await db
    .prepare('SELECT id FROM regulatory_rules WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);

  const stmts: D1Statement[] = [];

  if (!existingRule?.id) {
    const historyJson = JSON.stringify(buildSeedHistoryEntry(nowIso));
    for (const tpl of DEFAULT_REGULATORY_RULE_TEMPLATES) {
      const ruleId = `reg_${businessId}_${tpl.pack_code.toLowerCase()}_v1`;
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO regulatory_rules (
              id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
              effective_from, expiry_date, version, is_active, verification_status,
              due_cadence, due_day_of_month, lead_alert_days, fee_minor,
              required_data_json, validation_rule_json, evidence_required_json,
              applicability_criteria_json, checklist_template_json, update_history_json,
              notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'NEEDS_VERIFICATION', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            ruleId,
            businessId,
            tpl.pack_code,
            tpl.identifier,
            tpl.title,
            tpl.authority,
            tpl.jurisdiction,
            tpl.industry,
            tpl.effective_from,
            tpl.expiry_date,
            tpl.version,
            tpl.due_cadence,
            tpl.due_day_of_month,
            tpl.lead_alert_days,
            tpl.fee_minor,
            JSON.stringify(tpl.required_data),
            JSON.stringify(tpl.validation_rule),
            JSON.stringify(tpl.evidence_required),
            JSON.stringify(tpl.applicability_criteria),
            JSON.stringify(tpl.checklist_template),
            historyJson,
            tpl.notes,
            nowIso,
            nowIso
          )
      );
    }
  }

  const existingProfile = await db
    .prepare(
      'SELECT business_id FROM compliance_business_profiles WHERE business_id = ? AND branch_id = ? LIMIT 1'
    )
    .bind(businessId, branchId)
    .first<{ business_id: string }>()
    .catch(() => null);

  if (!existingProfile?.business_id) {
    const biz = await db
      .prepare(
        `SELECT b.business_type AS business_type, br.county AS county, br.town AS town
         FROM businesses b
         LEFT JOIN branches br ON br.business_id = b.id AND br.id = ?
         WHERE b.id = ?
         LIMIT 1`
      )
      .bind(branchId, businessId)
      .first<{ business_type: string | null; county: string | null; town: string | null }>()
      .catch(() => null);
    const vertical = cleanText(biz?.business_type, 80) || 'Shopping';
    const county = cleanText(biz?.county, 80) || '';
    const town = cleanText(biz?.town, 80) || '';

    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO compliance_business_profiles (
            business_id, branch_id, business_vertical, county, town, legal_entity_type,
            employee_count, handles_personal_data, operates_delivery_fleet,
            sells_agrochemicals_or_pesticides, handles_energy_or_fuel_lpg,
            operates_isp_or_telecom, handles_pharmaceuticals, updated_by_uid, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'SOLE_PROPRIETOR', 0, 1, ?, ?, ?, ?, ?, NULL, ?)`
        )
        .bind(
          businessId,
          branchId,
          vertical,
          county,
          town,
          vertical === 'Travelling & Transport' ? 1 : 0,
          vertical === 'Agrovet & Farm' ? 1 : 0,
          vertical === 'Energy' ? 1 : 0,
          vertical === 'ISPs' ? 1 : 0,
          vertical === 'Pharmacy & Chemists' ? 1 : 0,
          nowIso
        )
    );
  }

  if (stmts.length > 0) {
    await runBatches(db, stmts);
  }
}

async function syncCompliancePacksAndChecklists(params: {
  db: Env['DB'];
  businessId: string;
  branchId: string;
  asOfDate: string;
  nowIso: string;
}): Promise<{
  profile: ComplianceBusinessProfile;
  allRules: RegulatoryRuleRow[];
  effectiveRules: RegulatoryRuleRow[];
  packs: CompliancePackRecord[];
  checklistItems: ComplianceChecklistItem[];
  evidenceDocuments: ComplianceEvidenceDocument[];
}> {
  const { db, businessId, branchId, asOfDate, nowIso } = params;

  const [profileRow, rulesRes, packsRes, checklistRes, evidenceRes] = await Promise.all([
    db
      .prepare(
        'SELECT * FROM compliance_business_profiles WHERE business_id = ? AND branch_id = ? LIMIT 1'
      )
      .bind(businessId, branchId)
      .first<ComplianceBusinessProfile>(),
    db
      .prepare(
        `SELECT * FROM regulatory_rules
         WHERE business_id = ?
         ORDER BY pack_code ASC, effective_from DESC, version DESC
         LIMIT 150`
      )
      .bind(businessId)
      .all<RegulatoryRuleRow>(),
    db
      .prepare(
        `SELECT * FROM compliance_packs
         WHERE business_id = ? AND branch_id = ?
         ORDER BY pack_code ASC
         LIMIT 50`
      )
      .bind(businessId, branchId)
      .all<CompliancePackRecord>(),
    db
      .prepare(
        `SELECT * FROM compliance_checklist_items
         WHERE business_id = ? AND branch_id = ?
         ORDER BY pack_code ASC, due_date ASC, created_at ASC
         LIMIT 250`
      )
      .bind(businessId, branchId)
      .all<ComplianceChecklistItem>(),
    db
      .prepare(
        `SELECT * FROM compliance_evidence_documents
         WHERE business_id = ? AND branch_id = ?
         ORDER BY created_at DESC
         LIMIT 200`
      )
      .bind(businessId, branchId)
      .all<ComplianceEvidenceDocument>(),
  ]);

  const profile: ComplianceBusinessProfile = profileRow || {
    business_id: businessId,
    branch_id: branchId,
    business_vertical: 'Shopping',
    county: '',
    town: '',
    legal_entity_type: 'SOLE_PROPRIETOR',
    employee_count: 0,
    handles_personal_data: 1,
    operates_delivery_fleet: 0,
    sells_agrochemicals_or_pesticides: 0,
    handles_energy_or_fuel_lpg: 0,
    operates_isp_or_telecom: 0,
    handles_pharmaceuticals: 0,
    updated_at: nowIso,
  };

  const allRules = rulesRes.results || [];
  const effectiveRules = resolveEffectiveRegulatoryRules(allRules, asOfDate);
  const existingPacksByCode = new Map<CompliancePackCode, CompliancePackRecord>(
    (packsRes.results || []).map((p) => [p.pack_code, p])
  );
  const existingChecklistKeys = new Set<string>(
    (checklistRes.results || []).map((c) => `${c.pack_code}::${c.item_key}`)
  );
  const evidenceCountByPack = new Map<CompliancePackCode, number>();
  for (const ev of evidenceRes.results || []) {
    evidenceCountByPack.set(ev.pack_code, (evidenceCountByPack.get(ev.pack_code) || 0) + 1);
  }

  const decisions = evaluateComplianceApplicability(effectiveRules, {
    profile,
    existingPacksByCode,
    asOfDate,
  });

  const effectiveByCode = new Map<CompliancePackCode, RegulatoryRuleRow>(
    effectiveRules.map((r) => [r.pack_code, r])
  );

  const stmts: D1Statement[] = [];
  let mutated = false;

  for (const dec of decisions) {
    const rule = effectiveByCode.get(dec.pack_code);
    if (!rule) continue;
    const existing = existingPacksByCode.get(dec.pack_code);
    const packId = existing?.id || `cpack_${businessId}_${branchId}_${dec.pack_code.toLowerCase()}`;
    const evidenceCount = evidenceCountByPack.get(dec.pack_code) || 0;

    const candidatePack = {
      applicability_status: dec.status,
      licence_status: existing?.licence_status || 'NOT_REGISTERED',
      registration_no: existing?.registration_no ?? null,
      issued_date: existing?.issued_date ?? null,
      expiry_date: existing?.expiry_date ?? null,
      declared_data_json: existing?.declared_data_json || '{}',
    };
    const val = evaluatePackValidation({
      rule,
      pack: candidatePack,
      evidenceCount,
      asOfDate,
    });
    const issuesJson = JSON.stringify(val.issues);
    const reasonText = dec.reasons.join(' ').slice(0, 500);

    if (!existing) {
      mutated = true;
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO compliance_packs (
              id, business_id, branch_id, pack_code, rule_id, rule_identifier, rule_version,
              authority, applicability_status, applicability_reason, licence_status,
              registration_no, issued_date, expiry_date, next_due_date,
              declared_fee_minor, fee_journal_id, declared_data_json,
              validation_passed, validation_issues_json, verification_status,
              owner_notes, last_evaluated_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NOT_REGISTERED', NULL, NULL, NULL, NULL, 0, NULL, '{}', ?, ?, ?, NULL, ?, ?, ?)`
          )
          .bind(
            packId,
            businessId,
            branchId,
            dec.pack_code,
            rule.id,
            rule.identifier,
            rule.version,
            rule.authority,
            dec.status,
            reasonText,
            val.passed ? 1 : 0,
            issuesJson,
            rule.verification_status,
            nowIso,
            nowIso,
            nowIso
          )
      );
    } else if (
      existing.rule_id !== rule.id ||
      existing.rule_version !== rule.version ||
      existing.applicability_status !== dec.status ||
      existing.validation_passed !== (val.passed ? 1 : 0) ||
      existing.validation_issues_json !== issuesJson ||
      existing.verification_status !== rule.verification_status
    ) {
      mutated = true;
      stmts.push(
        db
          .prepare(
            `UPDATE compliance_packs
             SET rule_id = ?, rule_identifier = ?, rule_version = ?, authority = ?,
                 applicability_status = ?, applicability_reason = ?,
                 validation_passed = ?, validation_issues_json = ?,
                 verification_status = ?, last_evaluated_at = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(
            rule.id,
            rule.identifier,
            rule.version,
            rule.authority,
            dec.status,
            reasonText,
            val.passed ? 1 : 0,
            issuesJson,
            rule.verification_status,
            nowIso,
            nowIso,
            businessId,
            existing.id
          )
      );
    }

    const templateItems = parseRuleChecklistTemplate(rule);
    for (const tplItem of templateItems) {
      const ckKey = `${dec.pack_code}::${tplItem.item_key}`;
      if (existingChecklistKeys.has(ckKey)) continue;
      existingChecklistKeys.add(ckKey);
      mutated = true;
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO compliance_checklist_items (
              id, business_id, branch_id, pack_id, pack_code, item_key, title, description,
              status, due_date, completed_at, completed_by_uid, completed_by_name,
              evidence_document_id, verification_status, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', NULL, NULL, NULL, NULL, NULL, ?, NULL, ?, ?)`
          )
          .bind(
            nextId('cck'),
            businessId,
            branchId,
            packId,
            dec.pack_code,
            tplItem.item_key,
            tplItem.title,
            tplItem.description,
            rule.verification_status,
            nowIso,
            nowIso
          )
      );
    }
  }

  if (stmts.length > 0) {
    await runBatches(db, stmts);
  }

  const finalPacks = mutated
    ? (
        await db
          .prepare(
            `SELECT * FROM compliance_packs
             WHERE business_id = ? AND branch_id = ?
             ORDER BY pack_code ASC
             LIMIT 50`
          )
          .bind(businessId, branchId)
          .all<CompliancePackRecord>()
      ).results || []
    : packsRes.results || [];

  const finalChecklists = mutated
    ? (
        await db
          .prepare(
            `SELECT * FROM compliance_checklist_items
             WHERE business_id = ? AND branch_id = ?
             ORDER BY pack_code ASC, due_date ASC, created_at ASC
             LIMIT 250`
          )
          .bind(businessId, branchId)
          .all<ComplianceChecklistItem>()
      ).results || []
    : checklistRes.results || [];

  return {
    profile,
    allRules,
    effectiveRules,
    packs: finalPacks,
    checklistItems: finalChecklists,
    evidenceDocuments: evidenceRes.results || [],
  };
}

export const complianceModule: WorkerModule = {
  name: 'compliance',
  register(router) {
    router.get('/api/v2/compliance/overview', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const capabilities = requireComplianceAccess(ctx);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      const asOfDate =
        assertIsoDateOrNull(url.searchParams.get('as_of_date'), 'as_of_date') || todayIsoDate();
      const nowIso = new Date().toISOString();

      await ensureComplianceRulesAndProfileSeed(env.DB, businessId, branchId, nowIso);
      const synced = await syncCompliancePacksAndChecklists({
        db: env.DB,
        businessId,
        branchId,
        asOfDate,
        nowIso,
      });

      const packsByCode = new Map(synced.packs.map((p) => [p.pack_code, p]));
      const decisions = evaluateComplianceApplicability(synced.effectiveRules, {
        profile: synced.profile,
        existingPacksByCode: packsByCode,
        asOfDate,
      });

      const dashboard = summarizeComplianceDashboard({
        asOfDate,
        rules: synced.allRules,
        decisions,
        packs: synced.packs,
        checklistItems: synced.checklistItems,
        evidenceDocuments: synced.evidenceDocuments,
      });

      const branchesRes = await env.DB.prepare(
        `SELECT id, name, county, town, is_default AS is_hq FROM branches WHERE business_id = ? AND active = 1 ORDER BY is_default DESC, name ASC LIMIT 30`
      )
        .bind(businessId)
        .all<{ id: string; name: string; county: string | null; town: string | null; is_hq: number }>()
        .catch(() => ({ results: [] }));

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        disclaimer: COMPLIANCE_DISCLAIMER,
        actor_capabilities: capabilities,
        profile: synced.profile,
        branches: branchesRes.results || [],
        rules: synced.allRules,
        effective_rules: synced.effectiveRules,
        decisions,
        packs: synced.packs,
        checklist_items: synced.checklistItems,
        evidence_documents: synced.evidenceDocuments,
        dashboard,
      });
    });

    router.get('/api/v2/compliance/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const capabilities = requireComplianceAccess(ctx);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const packFilter = cleanText(url.searchParams.get('pack_code'), 24)?.toUpperCase();
      const nowIso = new Date().toISOString();

      await ensureComplianceRulesAndProfileSeed(env.DB, businessId, 'main', nowIso);

      const sql = packFilter
        ? `SELECT * FROM regulatory_rules WHERE business_id = ? AND pack_code = ? ORDER BY effective_from DESC, version DESC LIMIT 100`
        : `SELECT * FROM regulatory_rules WHERE business_id = ? ORDER BY pack_code ASC, effective_from DESC, version DESC LIMIT 150`;
      const res = packFilter
        ? await env.DB.prepare(sql).bind(businessId, packFilter).all<RegulatoryRuleRow>()
        : await env.DB.prepare(sql).bind(businessId).all<RegulatoryRuleRow>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        actor_capabilities: capabilities,
        rules: res.results || [],
      });
    });

    router.get('/api/v2/compliance/rules/:id/history', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      requireComplianceAccess(ctx);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const ruleId = cleanText(params.id, 80);
      if (!ruleId) {
        throw new GuardError(400, 'MISSING_RULE_ID', 'Rule ID is required.');
      }

      const [rule, historyRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM regulatory_rules WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, ruleId)
          .first<RegulatoryRuleRow>(),
        env.DB.prepare(
          `SELECT * FROM regulatory_rule_history
           WHERE business_id = ? AND rule_id = ?
           ORDER BY created_at DESC, version DESC
           LIMIT 100`
        )
          .bind(businessId, ruleId)
          .all<RegulatoryRuleHistoryRow>(),
      ]);

      if (!rule) {
        throw new GuardError(404, 'RULE_NOT_FOUND', 'Regulatory rule not found.');
      }

      return jsonResponse({
        ok: true,
        rule,
        inline_history: safeJsonParse<ComplianceRuleHistoryEntry[]>(rule.update_history_json, []),
        history_rows: historyRes.results || [],
      });
    });

    router.post('/api/v2/compliance/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const capabilities = requireComplianceAccess(ctx);
      if (!capabilities.can_create_rule_versions) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          'Only owners, managers, or platform admins may create or revise regulatory rules.'
        );
      }

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const packCode = normalizePackCode(body.pack_code);
      const identifier = cleanText(body.identifier, 64);
      const title = cleanText(body.title, 180);
      const authority = cleanText(body.authority, 160);
      const jurisdiction = cleanText(body.jurisdiction, 120) || 'Kenya (National)';
      const industry = cleanText(body.industry, 120) || 'All Business Verticals';
      const effectiveFrom =
        assertIsoDateOrNull(body.effective_from, 'effective_from') || todayIsoDate();
      const expiryDate = assertIsoDateOrNull(body.expiry_date, 'expiry_date');
      if (expiryDate && expiryDate < effectiveFrom) {
        throw new GuardError(
          400,
          'INVALID_DATE_RANGE',
          'expiry_date cannot be earlier than effective_from.'
        );
      }
      if (!identifier || !title || !authority) {
        throw new GuardError(
          400,
          'MISSING_RULE_FIELDS',
          'identifier, title, and authority are required.'
        );
      }

      const dueCadenceRaw = String(body.due_cadence || 'NEEDS_VERIFICATION').trim().toUpperCase() as ComplianceDueCadence;
      const dueCadence: ComplianceDueCadence = VALID_CADENCES.has(dueCadenceRaw)
        ? dueCadenceRaw
        : 'NEEDS_VERIFICATION';
      const dueDay =
        body.due_day_of_month !== undefined &&
        body.due_day_of_month !== null &&
        body.due_day_of_month !== ''
          ? parseBoundedInt(body.due_day_of_month, 'due_day_of_month', 1, 31)
          : null;
      const leadAlertDays =
        body.lead_alert_days !== undefined
          ? parseBoundedInt(body.lead_alert_days, 'lead_alert_days', 1, 365)
          : 30;
      const feeMinor =
        body.fee_minor !== undefined && body.fee_minor !== null && body.fee_minor !== ''
          ? parseBoundedInt(body.fee_minor, 'fee_minor', 0, 500_000_000)
          : 0;

      const verStatusRaw = String(body.verification_status || 'NEEDS_VERIFICATION')
        .trim()
        .toUpperCase();
      const verificationStatus: ComplianceVerificationStatus =
        verStatusRaw === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

      const latestExisting = await env.DB.prepare(
        `SELECT * FROM regulatory_rules
         WHERE business_id = ? AND identifier = ?
         ORDER BY version DESC
         LIMIT 1`
      )
        .bind(businessId, identifier)
        .first<RegulatoryRuleRow>();

      const nextVersion = latestExisting ? Number(latestExisting.version || 1) + 1 : 1;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const actorName = ctx.username || actorUid;

      const requiredDataJson = JSON.stringify(
        Array.isArray(body.required_data)
          ? body.required_data
          : safeJsonParse(latestExisting?.required_data_json, [])
      );
      const validationRuleJson = JSON.stringify(
        body.validation_rule && typeof body.validation_rule === 'object'
          ? body.validation_rule
          : safeJsonParse(latestExisting?.validation_rule_json, { mode: 'ALL_OF', rules: [] })
      );
      const evidenceRequiredJson = JSON.stringify(
        Array.isArray(body.evidence_required)
          ? body.evidence_required
          : safeJsonParse(latestExisting?.evidence_required_json, [])
      );
      const applicabilityCriteriaJson = JSON.stringify(
        body.applicability_criteria && typeof body.applicability_criteria === 'object'
          ? body.applicability_criteria
          : safeJsonParse(latestExisting?.applicability_criteria_json, {
              industries: ['*'],
              counties: ['*'],
              legal_entity_types: ['*'],
              licence_statuses: ['*'],
            })
      );
      const checklistTemplateJson = JSON.stringify(
        Array.isArray(body.checklist_template)
          ? body.checklist_template
          : safeJsonParse(latestExisting?.checklist_template_json, [])
      );

      const prevHistory = safeJsonParse<ComplianceRuleHistoryEntry[]>(
        latestExisting?.update_history_json,
        []
      );
      const newEntry: ComplianceRuleHistoryEntry = {
        version: nextVersion,
        action: latestExisting ? 'NEW_VERSION' : 'CREATED',
        actor_uid: actorUid,
        actor_name: actorName,
        actor_role: ctx.role,
        at: nowIso,
        note: cleanText(body.change_note, 280) || `Rule v${nextVersion} saved (${verificationStatus}).`,
      };
      const updateHistoryJson = JSON.stringify([...prevHistory, newEntry]);

      const ruleId = nextId('reg');
      const notes = cleanText(body.notes, 400);
      const stmts: D1Statement[] = [];

      if (latestExisting && body.deactivate_previous !== false) {
        stmts.push(
          env.DB.prepare(
            `UPDATE regulatory_rules SET is_active = 0, updated_at = ? WHERE business_id = ? AND id = ?`
          ).bind(nowIso, businessId, latestExisting.id)
        );
      }

      stmts.push(
        env.DB.prepare(
          `INSERT INTO regulatory_rules (
            id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
            effective_from, expiry_date, version, is_active, verification_status,
            verified_by_uid, verified_by_name, verified_at,
            due_cadence, due_day_of_month, lead_alert_days, fee_minor,
            required_data_json, validation_rule_json, evidence_required_json,
            applicability_criteria_json, checklist_template_json, update_history_json,
            notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          ruleId,
          businessId,
          packCode,
          identifier,
          title,
          authority,
          jurisdiction,
          industry,
          effectiveFrom,
          expiryDate,
          nextVersion,
          verificationStatus,
          verificationStatus === 'VERIFIED' ? actorUid : null,
          verificationStatus === 'VERIFIED' ? actorName : null,
          verificationStatus === 'VERIFIED' ? nowIso : null,
          dueCadence,
          dueDay,
          leadAlertDays,
          feeMinor,
          requiredDataJson,
          validationRuleJson,
          evidenceRequiredJson,
          applicabilityCriteriaJson,
          checklistTemplateJson,
          updateHistoryJson,
          notes,
          nowIso,
          nowIso
        )
      );

      stmts.push(
        env.DB.prepare(
          `INSERT INTO regulatory_rule_history (
            id, business_id, rule_id, identifier, version, action,
            actor_uid, actor_name, actor_role, change_summary, snapshot_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          nextId('rhist'),
          businessId,
          ruleId,
          identifier,
          nextVersion,
          newEntry.action,
          actorUid,
          actorName,
          ctx.role,
          newEntry.note,
          JSON.stringify({
            pack_code: packCode,
            effective_from: effectiveFrom,
            expiry_date: expiryDate,
            due_cadence: dueCadence,
            due_day_of_month: dueDay,
            fee_minor: feeMinor,
            verification_status: verificationStatus,
          }),
          nowIso
        )
      );

      const responsePayload = {
        ok: true,
        rule_id: ruleId,
        identifier,
        version: nextVersion,
        verification_status: verificationStatus,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'regulatory_rules',
          ruleId,
          responsePayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);

      await appendAuditEventD1(env.DB, {
        businessId,
        actorUid,
        actorRole: ctx.role,
        eventType: 'COMPLIANCE_RULE_VERSION_CREATED',
        entityType: 'regulatory_rule',
        entityId: ruleId,
        payload: {
          identifier,
          version: nextVersion,
          pack_code: packCode,
          verification_status: verificationStatus,
          actor_name: actorName,
        },
      }).catch(() => {});

      const createdRule = await env.DB.prepare(
        'SELECT * FROM regulatory_rules WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, ruleId)
        .first<RegulatoryRuleRow>();

      return jsonResponse({ ...responsePayload, rule: createdRule });
    });

    router.post('/api/v2/compliance/rules/:id/verify', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const capabilities = requireComplianceAccess(ctx);
      if (!capabilities.can_verify_rules) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          'Only owners, managers, or platform admins may confirm and verify regulatory rules.'
        );
      }

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const ruleId = cleanText(params.id, 80);
      if (!ruleId) throw new GuardError(400, 'MISSING_RULE_ID', 'Rule ID is required.');

      const existing = await env.DB.prepare(
        'SELECT * FROM regulatory_rules WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, ruleId)
        .first<RegulatoryRuleRow>();
      if (!existing) {
        throw new GuardError(404, 'RULE_NOT_FOUND', 'Regulatory rule not found.');
      }

      const targetStatusRaw = String(body.verification_status || 'VERIFIED')
        .trim()
        .toUpperCase();
      const targetStatus: ComplianceVerificationStatus =
        targetStatusRaw === 'NEEDS_VERIFICATION' ? 'NEEDS_VERIFICATION' : 'VERIFIED';

      const dueCadenceRaw = body.due_cadence
        ? (String(body.due_cadence).trim().toUpperCase() as ComplianceDueCadence)
        : existing.due_cadence;
      const dueCadence: ComplianceDueCadence = VALID_CADENCES.has(dueCadenceRaw)
        ? dueCadenceRaw
        : existing.due_cadence;
      const dueDay =
        body.due_day_of_month !== undefined
          ? body.due_day_of_month === null || body.due_day_of_month === ''
            ? null
            : parseBoundedInt(body.due_day_of_month, 'due_day_of_month', 1, 31)
          : existing.due_day_of_month;
      const feeMinor =
        body.fee_minor !== undefined
          ? parseBoundedInt(body.fee_minor, 'fee_minor', 0, 500_000_000)
          : existing.fee_minor;
      const effectiveFrom =
        body.effective_from !== undefined
          ? assertIsoDateOrNull(body.effective_from, 'effective_from') || existing.effective_from
          : existing.effective_from;
      const expiryDate =
        body.expiry_date !== undefined
          ? assertIsoDateOrNull(body.expiry_date, 'expiry_date')
          : existing.expiry_date;
      const notes =
        body.notes !== undefined ? cleanText(body.notes, 400) : existing.notes;

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const actorName = ctx.username || actorUid;
      const action =
        targetStatus === 'VERIFIED' ? 'VERIFIED' : 'REVERTED_TO_NEEDS_VERIFICATION';
      const note =
        cleanText(body.change_note, 280) ||
        (targetStatus === 'VERIFIED'
          ? 'Rule verified and confirmed by authorized user.'
          : 'Rule reverted to NEEDS_VERIFICATION.');

      const history = safeJsonParse<ComplianceRuleHistoryEntry[]>(existing.update_history_json, []);
      history.push({
        version: existing.version,
        action,
        actor_uid: actorUid,
        actor_name: actorName,
        actor_role: ctx.role,
        at: nowIso,
        note,
      });

      const responsePayload = {
        ok: true,
        rule_id: existing.id,
        verification_status: targetStatus,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE regulatory_rules
           SET verification_status = ?,
               verified_by_uid = ?,
               verified_by_name = ?,
               verified_at = ?,
               due_cadence = ?,
               due_day_of_month = ?,
               fee_minor = ?,
               effective_from = ?,
               expiry_date = ?,
               notes = ?,
               update_history_json = ?,
               updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(
          targetStatus,
          targetStatus === 'VERIFIED' ? actorUid : null,
          targetStatus === 'VERIFIED' ? actorName : null,
          targetStatus === 'VERIFIED' ? nowIso : null,
          dueCadence,
          dueDay,
          feeMinor,
          effectiveFrom,
          expiryDate,
          notes,
          JSON.stringify(history),
          nowIso,
          businessId,
          existing.id
        ),
        env.DB.prepare(
          `UPDATE compliance_packs
           SET verification_status = ?, updated_at = ?
           WHERE business_id = ? AND rule_id = ?`
        ).bind(targetStatus, nowIso, businessId, existing.id),
        env.DB.prepare(
          `UPDATE compliance_checklist_items
           SET verification_status = ?, updated_at = ?
           WHERE business_id = ? AND pack_code = ?`
        ).bind(targetStatus, nowIso, businessId, existing.pack_code),
        env.DB.prepare(
          `INSERT INTO regulatory_rule_history (
            id, business_id, rule_id, identifier, version, action,
            actor_uid, actor_name, actor_role, change_summary, snapshot_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          nextId('rhist'),
          businessId,
          existing.id,
          existing.identifier,
          existing.version,
          action,
          actorUid,
          actorName,
          ctx.role,
          note,
          JSON.stringify({
            verification_status: targetStatus,
            due_cadence: dueCadence,
            due_day_of_month: dueDay,
            fee_minor: feeMinor,
          }),
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'regulatory_rules',
          existing.id,
          responsePayload,
          nowIso
        ),
      ]);

      const updatedRule = await env.DB.prepare(
        'SELECT * FROM regulatory_rules WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, existing.id)
        .first<RegulatoryRuleRow>();

      return jsonResponse({ ...responsePayload, rule: updatedRule });
    });

    router.put('/api/v2/compliance/profile', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const capabilities = requireComplianceAccess(ctx);
      if (!capabilities.can_edit_profile) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          'Only owners, managers, or platform admins may update the business compliance profile.'
        );
      }

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'reports.view', branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const nowIso = new Date().toISOString();
      const asOfDate = assertIsoDateOrNull(body.as_of_date, 'as_of_date') || nowIso.slice(0, 10);
      await ensureComplianceRulesAndProfileSeed(env.DB, businessId, branchId, nowIso);

      const entityRaw = String(body.legal_entity_type || 'SOLE_PROPRIETOR')
        .trim()
        .toUpperCase() as ComplianceLegalEntityType;
      if (!VALID_LEGAL_ENTITIES.has(entityRaw)) {
        throw new GuardError(400, 'INVALID_LEGAL_ENTITY', `Unsupported legal_entity_type '${entityRaw}'.`);
      }

      const vertical = cleanText(body.business_vertical, 80) || 'Shopping';
      const county = cleanText(body.county, 80) || '';
      const town = cleanText(body.town, 80) || '';
      const employeeCount = parseBoundedInt(body.employee_count ?? 0, 'employee_count', 0, 50_000);
      const actorUid = effectiveActorUid(ctx);

      const boolInt = (v: unknown, fallback = 0) =>
        v === true || v === 1 || v === '1' ? 1 : v === false || v === 0 || v === '0' ? 0 : fallback;

      await env.DB.prepare(
        `INSERT INTO compliance_business_profiles (
          business_id, branch_id, business_vertical, county, town, legal_entity_type,
          employee_count, handles_personal_data, operates_delivery_fleet,
          sells_agrochemicals_or_pesticides, handles_energy_or_fuel_lpg,
          operates_isp_or_telecom, handles_pharmaceuticals, updated_by_uid, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, branch_id) DO UPDATE SET
          business_vertical = excluded.business_vertical,
          county = excluded.county,
          town = excluded.town,
          legal_entity_type = excluded.legal_entity_type,
          employee_count = excluded.employee_count,
          handles_personal_data = excluded.handles_personal_data,
          operates_delivery_fleet = excluded.operates_delivery_fleet,
          sells_agrochemicals_or_pesticides = excluded.sells_agrochemicals_or_pesticides,
          handles_energy_or_fuel_lpg = excluded.handles_energy_or_fuel_lpg,
          operates_isp_or_telecom = excluded.operates_isp_or_telecom,
          handles_pharmaceuticals = excluded.handles_pharmaceuticals,
          updated_by_uid = excluded.updated_by_uid,
          updated_at = excluded.updated_at`
      )
        .bind(
          businessId,
          branchId,
          vertical,
          county,
          town,
          entityRaw,
          employeeCount,
          boolInt(body.handles_personal_data, 1),
          boolInt(body.operates_delivery_fleet, 0),
          boolInt(body.sells_agrochemicals_or_pesticides, 0),
          boolInt(body.handles_energy_or_fuel_lpg, 0),
          boolInt(body.operates_isp_or_telecom, 0),
          boolInt(body.handles_pharmaceuticals, 0),
          actorUid,
          nowIso
        )
        .run();

      const synced = await syncCompliancePacksAndChecklists({
        db: env.DB,
        businessId,
        branchId,
        asOfDate,
        nowIso,
      });

      const responsePayload = {
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        profile: synced.profile,
        packs: synced.packs,
      };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'compliance_business_profiles',
          `${businessId}:${branchId}`,
          responsePayload,
          nowIso
        ),
      ]);

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/compliance/evaluate', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const capabilities = requireComplianceAccess(ctx);
      if (capabilities.read_only) {
        throw new GuardError(403, 'FORBIDDEN', 'Read-only roles cannot trigger state mutations.');
      }

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'reports.view', branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const nowIso = new Date().toISOString();
      const asOfDate = assertIsoDateOrNull(body.as_of_date, 'as_of_date') || nowIso.slice(0, 10);
      await ensureComplianceRulesAndProfileSeed(env.DB, businessId, branchId, nowIso);
      const synced = await syncCompliancePacksAndChecklists({
        db: env.DB,
        businessId,
        branchId,
        asOfDate,
        nowIso,
      });

      const responsePayload = {
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        evaluated_at: nowIso,
        packs_count: synced.packs.length,
      };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'compliance_packs',
          `${businessId}:${branchId}`,
          responsePayload,
          nowIso
        ),
      ]);
      return jsonResponse({ ...responsePayload, packs: synced.packs });
    });

    router.put('/api/v2/compliance/packs/:id', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const capabilities = requireComplianceAccess(ctx);

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const packId = cleanText(params.id, 96);
      if (!packId) throw new GuardError(400, 'MISSING_PACK_ID', 'Compliance pack ID is required.');

      const existing = await env.DB.prepare(
        'SELECT * FROM compliance_packs WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, packId)
        .first<CompliancePackRecord>();
      if (!existing) {
        throw new GuardError(404, 'PACK_NOT_FOUND', 'Compliance pack not found.');
      }
      requirePermission(ctx, 'reports.view', existing.branch_id);
      const scopedIdempotencyKey = `${existing.branch_id}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      if (!canRoleEditPack(capabilities, existing.pack_code)) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          `Role '${ctx.role}' cannot modify compliance pack '${existing.pack_code}'.`
        );
      }

      const licenceStatusRaw = body.licence_status
        ? (String(body.licence_status).trim().toUpperCase() as ComplianceLicenceStatus)
        : existing.licence_status;
      if (!VALID_LICENCE_STATUSES.has(licenceStatusRaw)) {
        throw new GuardError(400, 'INVALID_LICENCE_STATUS', `Invalid licence_status '${licenceStatusRaw}'.`);
      }

      const registrationNo =
        body.registration_no !== undefined
          ? cleanText(body.registration_no, 100)
          : existing.registration_no;
      const issuedDate =
        body.issued_date !== undefined
          ? assertIsoDateOrNull(body.issued_date, 'issued_date')
          : existing.issued_date;
      const expiryDate =
        body.expiry_date !== undefined
          ? assertIsoDateOrNull(body.expiry_date, 'expiry_date')
          : existing.expiry_date;
      const nextDueDate =
        body.next_due_date !== undefined
          ? assertIsoDateOrNull(body.next_due_date, 'next_due_date')
          : existing.next_due_date;
      const ownerNotes =
        body.owner_notes !== undefined ? cleanText(body.owner_notes, 400) : existing.owner_notes;

      const declaredFeeMinor =
        body.declared_fee_minor !== undefined &&
        body.declared_fee_minor !== null &&
        body.declared_fee_minor !== ''
          ? parseBoundedInt(body.declared_fee_minor, 'declared_fee_minor', 0, 500_000_000)
          : existing.declared_fee_minor;

      const declaredDataJson =
        body.declared_data && typeof body.declared_data === 'object'
          ? JSON.stringify(body.declared_data)
          : existing.declared_data_json;

      const [rule, evidenceRow] = await Promise.all([
        env.DB.prepare('SELECT * FROM regulatory_rules WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, existing.rule_id)
          .first<RegulatoryRuleRow>(),
        env.DB.prepare(
          'SELECT COUNT(*) AS cnt FROM compliance_evidence_documents WHERE business_id = ? AND pack_id = ?'
        )
          .bind(businessId, existing.id)
          .first<{ cnt: number }>(),
      ]);

      const nowIso = new Date().toISOString();
      const asOfDate = nowIso.slice(0, 10);
      const val = rule
        ? evaluatePackValidation({
            rule,
            pack: {
              applicability_status: existing.applicability_status,
              licence_status: licenceStatusRaw,
              registration_no: registrationNo,
              issued_date: issuedDate,
              expiry_date: expiryDate,
              declared_data_json: declaredDataJson,
            },
            evidenceCount: Number(evidenceRow?.cnt || 0),
            asOfDate,
          })
        : { passed: false, issues: [] };

      let feeJournalId = existing.fee_journal_id;
      if (body.record_fee_payment === true && declaredFeeMinor > 0 && !feeJournalId) {
        if (!capabilities.can_post_fee_journals) {
          throw new GuardError(403, 'FORBIDDEN', 'Role cannot post accounting journals.');
        }
        requirePermission(ctx, 'ledger.post');
        const coa = await ensureBusinessCoa(env.DB, businessId);
        const rolesMap = resolveSystemRolesMap({ coa });
        const expenseCode = resolveAccountCodeByRole(rolesMap, 'operating_expense');
        const fundingRole =
          body.funding_account === '1010'
            ? 'cash'
            : body.funding_account === '1020'
              ? 'mpesa'
              : 'bank';
        const fundingCode = resolveAccountCodeByRole(rolesMap, fundingRole);
        const feeKes = minorToKes(declaredFeeMinor);
        const posted = await postJournal(
          env.DB,
          {
            business_id: businessId,
            branch_id: existing.branch_id,
            entry_date: issuedDate || asOfDate,
            source_type: 'EXPENSE',
            source_id: existing.id,
            memo: `Regulatory fee (${existing.pack_code}${registrationNo ? ` · ${registrationNo}` : ''})`,
            created_by: effectiveActorUid(ctx),
            lines: [
              {
                account_code: expenseCode,
                debit_kes: feeKes,
                credit_kes: 0,
                line_memo: `${existing.authority} statutory/permit fee`,
              },
              {
                account_code: fundingCode,
                debit_kes: 0,
                credit_kes: feeKes,
                line_memo: `Paid ${existing.pack_code} fee`,
              },
            ],
          },
          `comp_fee_${idempotencyKey}`,
          { coa }
        );
        feeJournalId = posted.entry.id;
      }

      const responsePayload = {
        ok: true,
        pack_id: existing.id,
        fee_journal_id: feeJournalId,
        validation_passed: val.passed,
        validation_issues: val.issues,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE compliance_packs
           SET licence_status = ?, registration_no = ?, issued_date = ?, expiry_date = ?,
               next_due_date = ?, declared_fee_minor = ?, fee_journal_id = ?,
               declared_data_json = ?, validation_passed = ?, validation_issues_json = ?,
               owner_notes = ?, last_evaluated_at = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(
          licenceStatusRaw,
          registrationNo,
          issuedDate,
          expiryDate,
          nextDueDate,
          declaredFeeMinor,
          feeJournalId,
          declaredDataJson,
          val.passed ? 1 : 0,
          JSON.stringify(val.issues),
          ownerNotes,
          nowIso,
          nowIso,
          businessId,
          existing.id
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'compliance_packs',
          existing.id,
          responsePayload,
          nowIso
        ),
      ]);

      const updatedPack = await env.DB.prepare(
        'SELECT * FROM compliance_packs WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, existing.id)
        .first<CompliancePackRecord>();

      return jsonResponse({ ...responsePayload, pack: updatedPack });
    });

    router.post('/api/v2/compliance/checklist/:id', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const capabilities = requireComplianceAccess(ctx);

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const itemId = cleanText(params.id, 96);
      if (!itemId) throw new GuardError(400, 'MISSING_ITEM_ID', 'Checklist item ID is required.');

      const existing = await env.DB.prepare(
        'SELECT * FROM compliance_checklist_items WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, itemId)
        .first<ComplianceChecklistItem>();
      if (!existing) {
        throw new GuardError(404, 'CHECKLIST_ITEM_NOT_FOUND', 'Checklist item not found.');
      }
      requirePermission(ctx, 'reports.view', existing.branch_id);
      const parentPack = await env.DB.prepare(
        'SELECT id FROM compliance_packs WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, existing.branch_id, existing.pack_id)
        .first<{ id: string }>();
      if (!parentPack) {
        throw new GuardError(404, 'COMPLIANCE_PACK_NOT_FOUND', 'Checklist parent pack does not belong to this business and branch.');
      }
      const scopedIdempotencyKey = `${existing.branch_id}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      if (!canRoleEditPack(capabilities, existing.pack_code)) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          `Role '${ctx.role}' cannot update checklist items for '${existing.pack_code}'.`
        );
      }

      const statusRaw = body.status
        ? (String(body.status).trim().toUpperCase() as ComplianceChecklistStatus)
        : existing.status;
      if (!VALID_CHECKLIST_STATUSES.has(statusRaw)) {
        throw new GuardError(400, 'INVALID_STATUS', `Invalid checklist status '${statusRaw}'.`);
      }

      const dueDate =
        body.due_date !== undefined
          ? assertIsoDateOrNull(body.due_date, 'due_date')
          : existing.due_date;
      const notes = body.notes !== undefined ? cleanText(body.notes, 400) : existing.notes;
      const evidenceDocId =
        body.evidence_document_id !== undefined
          ? cleanText(body.evidence_document_id, 96)
          : existing.evidence_document_id;
      if (evidenceDocId) {
        const evidenceDocument = await env.DB.prepare(
          'SELECT id FROM documents WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, existing.branch_id, evidenceDocId)
          .first<{ id: string }>();
        if (!evidenceDocument) {
          throw new GuardError(404, 'EVIDENCE_DOCUMENT_NOT_FOUND', 'Evidence document does not belong to this business and branch.');
        }
      }

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const actorName = ctx.username || actorUid;
      const completedAt =
        statusRaw === 'SUBMITTED' ? existing.completed_at || nowIso : null;

      const responsePayload = {
        ok: true,
        checklist_id: existing.id,
        status: statusRaw,
        due_date: dueDate,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE compliance_checklist_items
           SET status = ?, due_date = ?, completed_at = ?,
               completed_by_uid = ?, completed_by_name = ?,
               evidence_document_id = ?, notes = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(
          statusRaw,
          dueDate,
          completedAt,
          statusRaw === 'SUBMITTED' ? actorUid : null,
          statusRaw === 'SUBMITTED' ? actorName : null,
          evidenceDocId,
          notes,
          nowIso,
          businessId,
          existing.id
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'compliance_checklist_items',
          existing.id,
          responsePayload,
          nowIso
        ),
      ]);

      const updatedItem = await env.DB.prepare(
        'SELECT * FROM compliance_checklist_items WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, existing.id)
        .first<ComplianceChecklistItem>();

      return jsonResponse({ ...responsePayload, item: updatedItem });
    });

    router.post('/api/v2/compliance/evidence', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const capabilities = requireComplianceAccess(ctx);
      if (!capabilities.can_upload_evidence) {
        throw new GuardError(403, 'FORBIDDEN', 'Role cannot upload compliance evidence documents.');
      }

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const packId = cleanText(body.pack_id, 96);
      if (!packId) throw new GuardError(400, 'MISSING_PACK_ID', 'pack_id is required.');

      const pack = await env.DB.prepare(
        'SELECT * FROM compliance_packs WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, packId)
        .first<CompliancePackRecord>();
      if (!pack) throw new GuardError(404, 'PACK_NOT_FOUND', 'Compliance pack not found.');
      requirePermission(ctx, 'reports.view', pack.branch_id);
      const scopedIdempotencyKey = `${pack.branch_id}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      if (!canRoleEditPack(capabilities, pack.pack_code)) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          `Role '${ctx.role}' cannot upload evidence for '${pack.pack_code}'.`
        );
      }

      const title = cleanText(body.title, 160);
      const filename =
        cleanText(body.filename, 140) ||
        (title ? `${title.replace(/\s+/g, '_')}.txt` : `${pack.pack_code.toLowerCase()}_evidence.txt`);
      if (!title) {
        throw new GuardError(400, 'MISSING_TITLE', 'Evidence document title is required.');
      }

      const evidenceCode = cleanText(body.evidence_code, 64) || 'SUPPORTING_DOC';
      const issuedDate = assertIsoDateOrNull(body.issued_date, 'issued_date');
      const expiryDate = assertIsoDateOrNull(body.expiry_date, 'expiry_date');
      const checklistItemId = cleanText(body.checklist_item_id, 96);
      const notes = cleanText(body.notes, 300);
      if (checklistItemId) {
        const checklistItem = await env.DB.prepare(
          `SELECT id FROM compliance_checklist_items
           WHERE business_id = ? AND branch_id = ? AND pack_id = ? AND id = ?
           LIMIT 1`
        )
          .bind(businessId, pack.branch_id, pack.id, checklistItemId)
          .first<{ id: string }>();
        if (!checklistItem) {
          throw new GuardError(404, 'CHECKLIST_ITEM_NOT_FOUND', 'Checklist item does not belong to this compliance pack and branch.');
        }
      }

      let bytes: Uint8Array;
      let mimeType = cleanText(body.mime_type, 80) || 'application/octet-stream';
      if (typeof body.content_base64 === 'string' && body.content_base64.trim()) {
        bytes = base64ToBytes(body.content_base64.trim());
      } else {
        const fallbackText =
          typeof body.content_text === 'string' && body.content_text.trim()
            ? body.content_text
            : `Compliance Evidence: ${title}\nAuthority Pack: ${pack.pack_code}\nIssued: ${issuedDate || 'N/A'}\nExpiry: ${expiryDate || 'N/A'}`;
        bytes = new TextEncoder().encode(fallbackText);
        mimeType = 'text/plain; charset=utf-8';
      }

      if (bytes.byteLength > 5 * 1024 * 1024) {
        throw new GuardError(413, 'FILE_TOO_LARGE', 'Evidence upload exceeds 5 MB limit.');
      }

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const actorName = ctx.username || actorUid;
      const storage = new WorkerStorageService(env);
      const stored = await storage.put({
        businessId,
        branchId: pack.branch_id,
        kind: 'uploaded_document',
        bytes,
        mimeType,
        uploadedBy: actorUid,
        linkedEntity: `compliance:${pack.pack_code}`,
        filename,
        nowIso,
      });

      const evidenceId = nextId('cevid');
      const [rule, cntRow] = await Promise.all([
        env.DB.prepare('SELECT * FROM regulatory_rules WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, pack.rule_id)
          .first<RegulatoryRuleRow>(),
        env.DB.prepare(
          'SELECT COUNT(*) AS cnt FROM compliance_evidence_documents WHERE business_id = ? AND pack_id = ?'
        )
          .bind(businessId, pack.id)
          .first<{ cnt: number }>(),
      ]);

      const nextEvidenceCount = Number(cntRow?.cnt || 0) + 1;
      const val = rule
        ? evaluatePackValidation({
            rule,
            pack: {
              applicability_status: pack.applicability_status,
              licence_status: pack.licence_status,
              registration_no: pack.registration_no,
              issued_date: pack.issued_date,
              expiry_date: pack.expiry_date,
              declared_data_json: pack.declared_data_json,
            },
            evidenceCount: nextEvidenceCount,
            asOfDate: nowIso.slice(0, 10),
          })
        : { passed: false, issues: [] };

      const signed = await storage.createSignedUrl({
        businessId,
        documentId: stored.document.id,
        expiresInSec: 3600,
      });

      const responsePayload = {
        ok: true,
        evidence_id: evidenceId,
        document_id: stored.document.id,
        signed_url: signed.url,
        validation_passed: val.passed,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO compliance_evidence_documents (
            id, business_id, branch_id, pack_id, pack_code, checklist_item_id,
            document_id, evidence_code, title, filename, mime_type, size_bytes,
            issued_date, expiry_date, verification_status, uploaded_by_uid, uploaded_by_name,
            notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          evidenceId,
          businessId,
          pack.branch_id,
          pack.id,
          pack.pack_code,
          checklistItemId,
          stored.document.id,
          evidenceCode,
          title,
          filename,
          mimeType,
          bytes.byteLength,
          issuedDate,
          expiryDate,
          pack.verification_status,
          actorUid,
          actorName,
          notes,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE compliance_packs
           SET validation_passed = ?, validation_issues_json = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(val.passed ? 1 : 0, JSON.stringify(val.issues), nowIso, businessId, pack.id),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'compliance_evidence_documents',
          evidenceId,
          responsePayload,
          nowIso
        ),
      ];

      if (checklistItemId) {
        stmts.push(
          env.DB.prepare(
            `UPDATE compliance_checklist_items
             SET evidence_document_id = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(stored.document.id, nowIso, businessId, checklistItemId)
        );
      }

      await runBatches(env.DB, stmts);

      const evidenceRow = await env.DB.prepare(
        'SELECT * FROM compliance_evidence_documents WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, evidenceId)
        .first<ComplianceEvidenceDocument>();

      return jsonResponse({ ...responsePayload, evidence: evidenceRow });
    });

    router.get('/api/v2/compliance/evidence/:id/url', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      requireComplianceAccess(ctx);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const evidenceId = cleanText(params.id, 96);
      if (!evidenceId) throw new GuardError(400, 'MISSING_ID', 'Evidence ID is required.');

      const row = await env.DB.prepare(
        'SELECT * FROM compliance_evidence_documents WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, evidenceId)
        .first<ComplianceEvidenceDocument>();
      if (!row) {
        throw new GuardError(404, 'EVIDENCE_NOT_FOUND', 'Compliance evidence document not found.');
      }
      requirePermission(ctx, 'reports.view', row.branch_id);
      const parentPack = await env.DB.prepare(
        'SELECT id FROM compliance_packs WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, row.branch_id, row.pack_id)
        .first<{ id: string }>();
      if (!parentPack) {
        throw new GuardError(404, 'COMPLIANCE_PACK_NOT_FOUND', 'Evidence parent pack does not belong to this business and branch.');
      }
      const evidenceDocument = await env.DB.prepare(
        'SELECT id FROM documents WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, row.branch_id, row.document_id)
        .first<{ id: string }>();
      if (!evidenceDocument) {
        throw new GuardError(404, 'EVIDENCE_DOCUMENT_NOT_FOUND', 'Evidence document does not belong to this business and branch.');
      }

      const storage = new WorkerStorageService(env);
      const signed = await storage.createSignedUrl({
        businessId,
        documentId: row.document_id,
        expiresInSec: 3600,
      });

      return jsonResponse({
        ok: true,
        evidence_id: row.id,
        document_id: row.document_id,
        signed_url: signed.url,
        expires_at: signed.expires_at,
      });
    });
  },
};
