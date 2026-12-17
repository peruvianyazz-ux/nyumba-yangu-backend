import { makeJournalId } from '../../../src/shared/accounting/posting.ts';
import {
  allocateFefoBatches,
  assertDispensePermissionsAndConfirmations,
  buildPharmacyBatchIntakeJournal,
  buildPharmacyBatchWriteoffJournal,
  buildPharmacyDispenseJournal,
  buildPharmacyRecallReturnJournal,
  checkInteractionsAndAllergies,
  computePharmacyReports,
  evaluateColdChainReading,
  evaluateCredentialAndLicenceAlerts,
  evaluatePharmacyBatchStatus,
  parseDrugInteractionsCsv,
  PharmacyDomainError,
  resolveEffectivePharmacyPolicy,
} from '../../../src/shared/pharmacy/engine.ts';
import type {
  PharmacyBatchRecord,
  PharmacyBatchStatus,
  PharmacyBatchWriteoffRecord,
  PharmacyColdChainLogRecord,
  PharmacyControlledRegisterRecord,
  PharmacyDispenseLineRecord,
  PharmacyDispensePaymentMethod,
  PharmacyDispenseRecord,
  PharmacyDispenseSchedule,
  PharmacyDosageForm,
  PharmacyDrugInteractionRecord,
  PharmacyIntakePaymentMethod,
  PharmacyLicenceRecord,
  PharmacyMedicineRecord,
  PharmacyPatientRecord,
  PharmacyPolicyRuleKey,
  PharmacyPolicyRuleRecord,
  PharmacyPractitionerRecord,
  PharmacyPractitionerRoleCode,
  PharmacyPrescriptionItemRecord,
  PharmacyPrescriptionRecord,
  PharmacyRecallNotificationRecord,
  PharmacyRecallNotifStatus,
  PharmacyRecallRecord,
  PharmacyStorageCondition,
  PharmacyVerificationStatus,
  PharmacyWriteoffReason,
} from '../../../src/shared/pharmacy/types.ts';
import { base64ToBytes } from '../../../src/shared/storage/service.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import { WorkerStorageService } from '../storage/service.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

function scopePharmacyIdempotencyKey(operation: string, branchId: string, rawKey: string): string {
  const scope = cleanText(branchId, 64) || 'main';
  return `pharmacy:${operation}:${scope}:${rawKey}`;
}

function genCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

function handleDomainError(err: unknown): never {
  if (err instanceof PharmacyDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
}

const VALID_DOSAGE_FORMS = new Set<PharmacyDosageForm>([
  'TABLET',
  'CAPSULE',
  'SYRUP_SUSPENSION',
  'INJECTION',
  'CREAM_OINTMENT',
  'DROPS',
  'INHALER',
  'SUPPOSITORY',
  'POWDER_SACHET',
  'MEDICAL_DEVICE',
  'SUPPLEMENT',
  'OTHER',
]);

const VALID_SCHEDULES = new Set<PharmacyDispenseSchedule>([
  'OTC',
  'PHARMACY_ONLY',
  'RX_ONLY',
  'CONTROLLED',
]);

const VALID_STORAGE = new Set<PharmacyStorageCondition>([
  'AMBIENT_15_25C',
  'COOL_8_15C',
  'COLD_CHAIN_2_8C',
  'FROZEN_BELOW_0C',
  'CONTROLLED_SAFE',
]);

const VALID_PRACTITIONER_ROLES = new Set<PharmacyPractitionerRoleCode>([
  'pharmacist',
  'pharm_tech',
  'cashier',
  'manager',
  'owner',
]);

const VALID_INTAKE_METHODS = new Set<PharmacyIntakePaymentMethod>([
  'cash',
  'mpesa',
  'bank',
  'credit',
]);

const VALID_DISPENSE_METHODS = new Set<PharmacyDispensePaymentMethod>([
  'cash',
  'mpesa',
  'bank',
  'credit',
]);

const VALID_WRITEOFF_REASONS = new Set<PharmacyWriteoffReason>([
  'EXPIRED',
  'DAMAGED',
  'RECALLED_DISPOSAL',
  'COLD_CHAIN_FAILURE',
]);

const VALID_RECALL_NOTIF_STATUS = new Set<PharmacyRecallNotifStatus>([
  'PENDING',
  'CONTACTED',
  'RETURNED_REPLACED',
  'UNREACHABLE',
]);

const VALID_POLICY_KEYS = new Set<PharmacyPolicyRuleKey>([
  'PHARMACY_DISPENSE_VAT_RATE_BPS',
  'PHARMACY_DISPENSE_VAT_TAX_TY_CD',
  'PHARMACY_NEAR_EXPIRY_ALERT_DAYS',
  'PHARMACY_COLD_CHAIN_MIN_TEMP_C_X10',
  'PHARMACY_COLD_CHAIN_MAX_TEMP_C_X10',
  'PHARMACY_LICENCE_EXPIRY_ALERT_DAYS',
  'PHARMACY_REQUIRE_PHARMACIST_FOR_RX',
  'PHARMACY_REQUIRE_PHARMACIST_FOR_CONTROLLED',
  'PHARMACY_ALLOW_CASHIER_OTC_ONLY',
  'PHARMACY_REQUIRE_PRESCRIPTION_FOR_RX',
  'PHARMACY_ENFORCE_FEFO_AT_CHECKOUT',
]);

async function ensurePharmacyCoaAndPolicySeeds(
  db: Env['DB'],
  businessId: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  const accts: Array<[string, string, string, string, string, string]> = [
    ['1210', 'Controlled & Batch-Tracked Drugs Inventory', 'ASSET', 'DEBIT', 'inventory', 'pharmacy'],
    ['4025', 'Dispensing, Consultation & Clinic Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'pharmacy'],
    ['5025', 'Pharmacy Dispensary COGS', 'EXPENSE', 'DEBIT', 'cogs', 'pharmacy'],
    ['5106', 'Near-Expiry Write-Off Reserve', 'EXPENSE', 'DEBIT', 'cogs', 'pharmacy'],
    ['5105', 'Batch Expiry, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', 'cogs', 'core'],
  ];

  const stmts: D1Statement[] = accts.map(([code, name, acctType, side, subtype, verticalTag]) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?)`
      )
      .bind(businessId, code, name, acctType, side, subtype, verticalTag, nowIso)
  );

  stmts.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO coa_system_roles (
          business_id, role_key, account_code, verification_status, updated_at
        ) VALUES (?, 'pharmacy_inventory', '1210', 'NEEDS_VERIFICATION', ?)`
      )
      .bind(businessId, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO coa_system_roles (
          business_id, role_key, account_code, verification_status, updated_at
        ) VALUES (?, 'pharmacy_revenue', '4025', 'NEEDS_VERIFICATION', ?)`
      )
      .bind(businessId, nowIso)
  );

  const policySeeds: Array<[PharmacyPolicyRuleKey, number, string | null, string]> = [
    [
      'PHARMACY_DISPENSE_VAT_RATE_BPS',
      0,
      null,
      'Effective-dated dispensary VAT rate in bps; pharmacy must verify applicable KRA schedule per medicine',
    ],
    [
      'PHARMACY_DISPENSE_VAT_TAX_TY_CD',
      0,
      'E',
      'Effective-dated KRA eTIMS tax type code; verify before OSCU submission',
    ],
    [
      'PHARMACY_NEAR_EXPIRY_ALERT_DAYS',
      60,
      null,
      'Lead days before expiry to flag near-expiry medicine batches',
    ],
    [
      'PHARMACY_COLD_CHAIN_MIN_TEMP_C_X10',
      20,
      null,
      'Minimum cold-chain temperature x10 (20 = 2.0C); verify refrigerator SOP threshold',
    ],
    [
      'PHARMACY_COLD_CHAIN_MAX_TEMP_C_X10',
      80,
      null,
      'Maximum cold-chain temperature x10 (80 = 8.0C); verify refrigerator SOP threshold',
    ],
    [
      'PHARMACY_LICENCE_EXPIRY_ALERT_DAYS',
      30,
      null,
      'Days before premises licence or practitioner credential expiry to raise alert',
    ],
    [
      'PHARMACY_REQUIRE_PHARMACIST_FOR_RX',
      1,
      null,
      'Require credentialed pharmacist/pharm_tech or manager/owner role to dispense RX_ONLY medicines',
    ],
    [
      'PHARMACY_REQUIRE_PHARMACIST_FOR_CONTROLLED',
      1,
      null,
      'Require credentialed pharmacist or owner/manager sign-off for CONTROLLED medicines',
    ],
    [
      'PHARMACY_ALLOW_CASHIER_OTC_ONLY',
      1,
      null,
      'Restrict cashier role to OTC items only when enabled',
    ],
    [
      'PHARMACY_REQUIRE_PRESCRIPTION_FOR_RX',
      1,
      null,
      'Require prescription record reference when dispensing RX_ONLY or CONTROLLED medicines',
    ],
    [
      'PHARMACY_ENFORCE_FEFO_AT_CHECKOUT',
      1,
      null,
      'Enforce First-Expired First-Out batch allocation at dispensary checkout',
    ],
  ];

  for (const [ruleKey, valInt, textVal, note] of policySeeds) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO pharmacy_policy_rules (
            id, business_id, branch_id, rule_key, value_int, text_value, effective_from,
            effective_to, verification_status, active, notes, updated_by, created_at, updated_at
          ) VALUES (?, ?, 'main', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, 'system_seed', ?, ?)`
        )
        .bind(
          `phmpol_${businessId}_${ruleKey.toLowerCase()}`,
          businessId,
          ruleKey,
          valInt,
          textVal,
          note,
          nowIso,
          nowIso
        )
    );
  }

  await runBatches(db, stmts);
}

async function loadPoliciesAndResolve(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  asOfDate: string
) {
  let res = await db
    .prepare(
      `SELECT * FROM pharmacy_policy_rules
       WHERE business_id = ? AND branch_id IN (?, 'main') AND active = 1
       ORDER BY effective_from DESC, updated_at DESC
       LIMIT 120`
    )
    .bind(businessId, branchId)
    .all<PharmacyPolicyRuleRecord>();
  let policyRules = res.results || [];
  if (policyRules.length === 0) {
    await ensurePharmacyCoaAndPolicySeeds(db, businessId);
    res = await db
      .prepare(
        `SELECT * FROM pharmacy_policy_rules
         WHERE business_id = ? AND branch_id IN (?, 'main') AND active = 1
         ORDER BY effective_from DESC, updated_at DESC
         LIMIT 120`
      )
      .bind(businessId, branchId)
      .all<PharmacyPolicyRuleRecord>();
    policyRules = res.results || [];
  }
  const resolvedPolicy = resolveEffectivePharmacyPolicy(
    policyRules,
    businessId,
    branchId,
    asOfDate
  );
  return { policyRules, resolvedPolicy };
}

function decodeAttachmentBytes(opts: {
  dataUrl?: string;
  base64?: string;
  mimeType?: string;
}): { bytes: Uint8Array; mimeType: string } | null {
  if (opts.dataUrl && opts.dataUrl.startsWith('data:')) {
    const match = opts.dataUrl.match(/^data:([^;,]+);base64,(.+)$/i);
    if (!match) {
      throw new GuardError(400, 'INVALID_DATA_URL', 'Attachment data_url is malformed.');
    }
    return {
      mimeType: match[1],
      bytes: base64ToBytes(match[2]),
    };
  }
  if (opts.base64 && opts.base64.trim()) {
    return {
      mimeType: opts.mimeType || 'application/octet-stream',
      bytes: base64ToBytes(opts.base64.trim()),
    };
  }
  return null;
}

async function resolveOrUploadAttachment(opts: {
  env: Env;
  businessId: string;
  branchId: string;
  uploadedBy: string;
  linkedEntity: string;
  docId?: string | null;
  r2Key?: string | null;
  filename?: string | null;
  mimeType?: string | null;
  dataUrl?: string;
  base64?: string;
  nowIso: string;
}): Promise<{
  docId: string | null;
  r2Key: string | null;
  filename: string | null;
  mimeType: string | null;
}> {
  const decoded = decodeAttachmentBytes({
    dataUrl: opts.dataUrl,
    base64: opts.base64,
    mimeType: opts.mimeType || undefined,
  });
  if (decoded) {
    const storage = new WorkerStorageService(opts.env);
    const stored = await storage.put({
      businessId: opts.businessId,
      branchId: opts.branchId,
      kind: 'uploaded_document',
      bytes: decoded.bytes,
      mimeType: decoded.mimeType,
      uploadedBy: opts.uploadedBy,
      linkedEntity: opts.linkedEntity,
      filename: opts.filename || 'attachment',
      skipQuotaCheck: true,
      nowIso: opts.nowIso,
    });
    return {
      docId: stored.document.id,
      r2Key: stored.document.r2_key,
      filename: stored.document.filename,
      mimeType: stored.document.mime_type,
    };
  }

  if (opts.docId) {
    const existing = await opts.env.DB.prepare(
      `SELECT id, r2_key, filename, mime_type
       FROM documents
       WHERE id = ? AND business_id = ? AND branch_id = ?
       LIMIT 1`
    )
      .bind(opts.docId, opts.businessId, opts.branchId)
      .first<{ id: string; r2_key: string; filename: string | null; mime_type: string }>();
    if (!existing) {
      throw new GuardError(
        404,
        'ATTACHMENT_DOCUMENT_NOT_FOUND',
        'Referenced R2 document does not belong to this business.'
      );
    }
    return {
      docId: existing.id,
      r2Key: existing.r2_key,
      filename: existing.filename || opts.filename || null,
      mimeType: existing.mime_type || opts.mimeType || null,
    };
  }

  return {
    docId: null,
    r2Key: opts.r2Key ? cleanText(opts.r2Key, 240) : null,
    filename: opts.filename ? cleanText(opts.filename, 120) : null,
    mimeType: opts.mimeType ? cleanText(opts.mimeType, 80) : null,
  };
}

export const pharmacyModule: WorkerModule = {
  name: 'pharmacy',
  register(router) {
    router.get('/api/v2/pharmacy/bootstrap', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'sales.read');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const asOfDate =
        cleanText(ctx.url.searchParams.get('as_of_date'), 20) || todayIsoDate();

      const [
        { policyRules, resolvedPolicy },
        medicinesRes,
        batchesRes,
        patientsRes,
        practitionersRes,
        licencesRes,
        prescriptionsRes,
        rxItemsRes,
        dispensesRes,
        dispenseLinesRes,
        controlledRes,
        interactionsRes,
        coldChainRes,
        recallsRes,
        recallNotifsRes,
        writeoffsRes,
      ] = await Promise.all([
        loadPoliciesAndResolve(ctx.env.DB, businessId, branchId, asOfDate),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_medicines
           WHERE business_id = ? AND active = 1
           ORDER BY generic_name ASC, brand_name ASC
           LIMIT 250`
        )
          .bind(businessId)
          .all<PharmacyMedicineRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_batches
           WHERE business_id = ? AND branch_id = ?
           ORDER BY expiry_date ASC, received_date ASC
           LIMIT 300`
        )
          .bind(businessId, branchId)
          .all<PharmacyBatchRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_patients
           WHERE business_id = ? AND branch_id = ?
           ORDER BY full_name ASC
           LIMIT 200`
        )
          .bind(businessId, branchId)
          .all<PharmacyPatientRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_practitioners
           WHERE business_id = ?
           ORDER BY staff_name ASC
           LIMIT 100`
        )
          .bind(businessId)
          .all<PharmacyPractitionerRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_licences
           WHERE business_id = ? AND branch_id = ?
           ORDER BY expiry_date ASC
           LIMIT 50`
        )
          .bind(businessId, branchId)
          .all<PharmacyLicenceRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_prescriptions
           WHERE business_id = ? AND branch_id = ?
           ORDER BY rx_date DESC, created_at DESC
           LIMIT 150`
        )
          .bind(businessId, branchId)
          .all<PharmacyPrescriptionRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_prescription_items
           WHERE business_id = ? AND branch_id = ?
           ORDER BY created_at ASC
           LIMIT 400`
        )
          .bind(businessId, branchId)
          .all<PharmacyPrescriptionItemRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_dispense_records
           WHERE business_id = ? AND branch_id = ?
           ORDER BY dispense_date DESC, created_at DESC
           LIMIT 150`
        )
          .bind(businessId, branchId)
          .all<PharmacyDispenseRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_dispense_lines
           WHERE business_id = ? AND branch_id = ?
           ORDER BY created_at DESC
           LIMIT 400`
        )
          .bind(businessId, branchId)
          .all<PharmacyDispenseLineRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_controlled_register
           WHERE business_id = ? AND branch_id = ?
           ORDER BY created_at DESC
           LIMIT 200`
        )
          .bind(businessId, branchId)
          .all<PharmacyControlledRegisterRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_drug_interactions
           WHERE business_id = ?
           ORDER BY severity ASC, molecule_a ASC
           LIMIT 300`
        )
          .bind(businessId)
          .all<PharmacyDrugInteractionRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_cold_chain_logs
           WHERE business_id = ? AND branch_id = ?
           ORDER BY recorded_at DESC, created_at DESC
           LIMIT 150`
        )
          .bind(businessId, branchId)
          .all<PharmacyColdChainLogRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_recalls
           WHERE business_id = ? AND branch_id = ?
           ORDER BY recall_date DESC, created_at DESC
           LIMIT 100`
        )
          .bind(businessId, branchId)
          .all<PharmacyRecallRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_recall_notifications
           WHERE business_id = ? AND branch_id = ?
           ORDER BY updated_at DESC
           LIMIT 250`
        )
          .bind(businessId, branchId)
          .all<PharmacyRecallNotificationRecord>(),
        ctx.env.DB.prepare(
          `SELECT * FROM pharmacy_batch_writeoffs
           WHERE business_id = ? AND branch_id = ?
           ORDER BY writeoff_date DESC, created_at DESC
           LIMIT 100`
        )
          .bind(businessId, branchId)
          .all<PharmacyBatchWriteoffRecord>(),
      ]);

      const batches = (batchesRes.results || []).map((b) => ({
        ...b,
        status: evaluatePharmacyBatchStatus({
          batch: b,
          as_of_date: asOfDate,
          near_expiry_alert_days: resolvedPolicy.near_expiry_alert_days,
        }),
      }));

      const rxItemsByRx = new Map<string, PharmacyPrescriptionItemRecord[]>();
      for (const item of rxItemsRes.results || []) {
        const list = rxItemsByRx.get(item.prescription_id) || [];
        list.push(item);
        rxItemsByRx.set(item.prescription_id, list);
      }
      const prescriptions = (prescriptionsRes.results || []).map((rx) => ({
        ...rx,
        items: rxItemsByRx.get(rx.id) || [],
      }));

      const dispLinesByDisp = new Map<string, PharmacyDispenseLineRecord[]>();
      for (const line of dispenseLinesRes.results || []) {
        const list = dispLinesByDisp.get(line.dispense_id) || [];
        list.push(line);
        dispLinesByDisp.set(line.dispense_id, list);
      }
      const dispenses = (dispensesRes.results || []).map((d) => ({
        ...d,
        lines: dispLinesByDisp.get(d.id) || [],
      }));

      const medicines = medicinesRes.results || [];
      const practitioners = practitionersRes.results || [];
      const licences = licencesRes.results || [];
      const interactions = interactionsRes.results || [];
      const coldChainLogs = coldChainRes.results || [];
      const recalls = recallsRes.results || [];
      const recallNotifs = recallNotifsRes.results || [];
      const writeoffs = writeoffsRes.results || [];

      const credentialAlerts = evaluateCredentialAndLicenceAlerts({
        licences,
        practitioners,
        as_of_date: asOfDate,
        alert_lead_days: resolvedPolicy.licence_expiry_alert_days,
      });

      const summary = computePharmacyReports({
        medicines,
        batches,
        dispenses,
        cold_chain_logs: coldChainLogs,
        recalls,
        recall_notifications: recallNotifs,
        writeoffs,
        interactions,
        credential_licence_alerts: credentialAlerts,
        resolved_policy: resolvedPolicy,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        policy_rules: policyRules,
        resolved_policy: resolvedPolicy,
        medicines,
        batches,
        patients: patientsRes.results || [],
        practitioners,
        licences,
        prescriptions,
        dispenses,
        controlled_register: controlledRes.results || [],
        interactions,
        cold_chain_logs: coldChainLogs,
        recalls,
        recall_notifications: recallNotifs,
        writeoffs,
        credential_licence_alerts: credentialAlerts,
        summary,
      });
    });

    router.post('/api/v2/pharmacy/policies', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'branches.manage');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as {
        id?: string;
        rule_key?: PharmacyPolicyRuleKey;
        value_int?: number;
        text_value?: string | null;
        effective_from?: string;
        effective_to?: string | null;
        verification_status?: PharmacyVerificationStatus;
        notes?: string;
      };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('policy', branchId, idempotencyKey);

      const ruleKey = String(body.rule_key || '') as PharmacyPolicyRuleKey;
      if (!VALID_POLICY_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_POLICY_KEY', 'Unsupported pharmacy policy rule key.');
      }

      const nowIso = new Date().toISOString();
      const ruleId = cleanText(body.id, 64) || nextId('phmpol');
      const existingRule = body.id
        ? await ctx.env.DB.prepare(
            'SELECT id, branch_id FROM pharmacy_policy_rules WHERE id = ? AND business_id = ? LIMIT 1'
          ).bind(ruleId, businessId).first<{ id: string; branch_id: string }>()
        : null;
      if (existingRule && existingRule.branch_id !== branchId) {
        throw new GuardError(404, 'POLICY_NOT_FOUND', 'Policy rule not found in this branch.');
      }
      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const effectiveFrom = cleanText(body.effective_from, 20) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 20) || null;
      const valueInt = Math.trunc(Number(body.value_int ?? 0));
      const textValue = body.text_value !== undefined && body.text_value !== null ? cleanText(body.text_value, 40) : null;
      const verifStatus: PharmacyVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const notes = cleanText(body.notes, 300) || null;

      const row: PharmacyPolicyRuleRecord = {
        id: ruleId,
        business_id: businessId,
        branch_id: branchId,
        rule_key: ruleKey,
        value_int: valueInt,
        text_value: textValue,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verifStatus,
        active: 1,
        notes,
        updated_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const resp = { ok: true, policy: row };

      await runBatches(ctx.env.DB, [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_policy_rules (
            id, business_id, branch_id, rule_key, value_int, text_value,
            effective_from, effective_to, verification_status, active,
            notes, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            value_int = excluded.value_int,
            text_value = excluded.text_value,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            notes = excluded.notes,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          row.id,
          row.business_id,
          row.branch_id,
          row.rule_key,
          row.value_int,
          row.text_value,
          row.effective_from,
          row.effective_to,
          row.verification_status,
          row.notes,
          row.updated_by,
          row.created_at,
          row.updated_at
        ),
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_policy_rules',
          row.id,
          resp,
          nowIso
        ),
      ]);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/medicines', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'inventory.adjust');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as Partial<PharmacyMedicineRecord>;
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('medicine-catalogue', '*', idempotencyKey);

      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const genericName = cleanText(body.generic_name, 180);
      const brandName = cleanText(body.brand_name, 180);
      if (!genericName || !brandName) {
        throw new GuardError(
          400,
          'MEDICINE_NAMES_REQUIRED',
          'Both generic_name and brand_name are required.'
        );
      }

      const dosageForm = VALID_DOSAGE_FORMS.has(body.dosage_form as PharmacyDosageForm)
        ? (body.dosage_form as PharmacyDosageForm)
        : 'TABLET';
      const schedule = VALID_SCHEDULES.has(body.dispense_schedule as PharmacyDispenseSchedule)
        ? (body.dispense_schedule as PharmacyDispenseSchedule)
        : 'OTC';
      const storageCondition = VALID_STORAGE.has(
        body.storage_condition as PharmacyStorageCondition
      )
        ? (body.storage_condition as PharmacyStorageCondition)
        : 'AMBIENT_15_25C';

      const regBody = cleanText(body.registration_body, 80) ?? '';
      const regNo = cleanText(body.registration_no, 80) ?? '';
      const verifStatus: PharmacyVerificationStatus =
        regNo && body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

      const nowIso = new Date().toISOString();
      const medId = cleanText(body.id, 64) || nextId('phmed');
      const medCode = cleanText(body.medicine_code, 48) || genCode('MED');

      const record: PharmacyMedicineRecord = {
        id: medId,
        business_id: businessId,
        branch_id: branchId,
        medicine_code: medCode,
        generic_name: genericName,
        brand_name: brandName,
        strength: cleanText(body.strength, 80) ?? '',
        dosage_form: dosageForm,
        pack_size_label: cleanText(body.pack_size_label, 64) || '1x10',
        base_unit_name: cleanText(body.base_unit_name, 32) || 'unit',
        units_per_pack: Math.max(1, Math.trunc(Number(body.units_per_pack || 1))),
        therapeutic_class: cleanText(body.therapeutic_class, 120) ?? '',
        dispense_schedule: schedule,
        cold_chain_required:
          body.cold_chain_required || storageCondition === 'COLD_CHAIN_2_8C' ? 1 : 0,
        storage_condition: storageCondition,
        storage_instructions: cleanText(body.storage_instructions, 200) || null,
        registration_body: regBody,
        registration_no: regNo,
        verification_status: verifStatus,
        default_cost_minor: Math.max(0, Math.round(Number(body.default_cost_minor || 0))),
        default_price_minor: Math.max(0, Math.round(Number(body.default_price_minor || 0))),
        apply_vat: body.apply_vat ? 1 : 0,
        reorder_level_qty: Math.max(0, Math.trunc(Number(body.reorder_level_qty ?? 10))),
        active: 1,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const resp = { ok: true, medicine: record };

      await runBatches(ctx.env.DB, [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_medicines (
            id, business_id, branch_id, medicine_code, generic_name, brand_name,
            strength, dosage_form, pack_size_label, base_unit_name, units_per_pack,
            therapeutic_class, dispense_schedule, cold_chain_required, storage_condition,
            storage_instructions, registration_body, registration_no, verification_status,
            default_cost_minor, default_price_minor, apply_vat, reorder_level_qty, active,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            generic_name = excluded.generic_name,
            brand_name = excluded.brand_name,
            strength = excluded.strength,
            dosage_form = excluded.dosage_form,
            pack_size_label = excluded.pack_size_label,
            base_unit_name = excluded.base_unit_name,
            units_per_pack = excluded.units_per_pack,
            therapeutic_class = excluded.therapeutic_class,
            dispense_schedule = excluded.dispense_schedule,
            cold_chain_required = excluded.cold_chain_required,
            storage_condition = excluded.storage_condition,
            storage_instructions = excluded.storage_instructions,
            registration_body = excluded.registration_body,
            registration_no = excluded.registration_no,
            verification_status = excluded.verification_status,
            default_cost_minor = excluded.default_cost_minor,
            default_price_minor = excluded.default_price_minor,
            apply_vat = excluded.apply_vat,
            reorder_level_qty = excluded.reorder_level_qty,
            updated_at = excluded.updated_at`
        ).bind(
          record.id,
          record.business_id,
          record.branch_id,
          record.medicine_code,
          record.generic_name,
          record.brand_name,
          record.strength,
          record.dosage_form,
          record.pack_size_label,
          record.base_unit_name,
          record.units_per_pack,
          record.therapeutic_class,
          record.dispense_schedule,
          record.cold_chain_required,
          record.storage_condition,
          record.storage_instructions,
          record.registration_body,
          record.registration_no,
          record.verification_status,
          record.default_cost_minor,
          record.default_price_minor,
          record.apply_vat,
          record.reorder_level_qty,
          scopedIdem,
          record.created_by,
          record.created_at,
          record.updated_at
        ),
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_medicines',
          record.id,
          resp,
          nowIso
        ),
      ]);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/batches', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'inventory.adjust');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as {
        medicine_id?: string;
        batch_no?: string;
        lot_no?: string;
        supplier_name?: string;
        received_date?: string;
        manufacture_date?: string;
        expiry_date?: string;
        storage_condition?: PharmacyStorageCondition;
        storage_unit_name?: string;
        initial_qty?: number;
        unit_cost_minor?: number;
        unit_price_minor?: number;
        payment_method?: PharmacyIntakePaymentMethod;
        notes?: string;
      };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('batch-create', branchId, idempotencyKey);

      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const medicineId = cleanText(body.medicine_id, 64);
      const batchNo = cleanText(body.batch_no, 80);
      const expiryDate = cleanText(body.expiry_date, 20);
      const initialQty = Math.trunc(Number(body.initial_qty || 0));
      if (!medicineId || !batchNo || !expiryDate || initialQty <= 0) {
        throw new GuardError(
          400,
          'INVALID_BATCH_INPUT',
          'medicine_id, batch_no, expiry_date, and positive initial_qty are required.'
        );
      }

      const med = await ctx.env.DB.prepare(
        'SELECT * FROM pharmacy_medicines WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(medicineId, businessId)
        .first<PharmacyMedicineRecord>();
      if (!med) {
        throw new GuardError(404, 'MEDICINE_NOT_FOUND', 'Medicine not found for this business.');
      }

      const receivedDate = cleanText(body.received_date, 20) || todayIsoDate();
      const { resolvedPolicy } = await loadPoliciesAndResolve(
        ctx.env.DB,
        businessId,
        branchId,
        receivedDate
      );

      const unitCostMinor = Math.max(
        0,
        Math.round(Number(body.unit_cost_minor ?? med.default_cost_minor ?? 0))
      );
      const unitPriceMinor = Math.max(
        0,
        Math.round(Number(body.unit_price_minor ?? med.default_price_minor ?? 0))
      );
      const totalCostMinor = unitCostMinor * initialQty;
      const paymentMethod = VALID_INTAKE_METHODS.has(
        body.payment_method as PharmacyIntakePaymentMethod
      )
        ? (body.payment_method as PharmacyIntakePaymentMethod)
        : 'mpesa';
      const storageCondition = VALID_STORAGE.has(
        body.storage_condition as PharmacyStorageCondition
      )
        ? (body.storage_condition as PharmacyStorageCondition)
        : med.storage_condition;

      const batchId = nextId('phbat');
      const nowIso = new Date().toISOString();
      const status = evaluatePharmacyBatchStatus({
        batch: {
          expiry_date: expiryDate,
          remaining_qty: initialQty,
          status: 'ACTIVE',
          recall_id: null,
        },
        as_of_date: receivedDate,
        near_expiry_alert_days: resolvedPolicy.near_expiry_alert_days,
      });

      const journalId = totalCostMinor > 0 ? makeJournalId('phmbat') : null;
      const batch: PharmacyBatchRecord = {
        id: batchId,
        business_id: businessId,
        branch_id: branchId,
        medicine_id: med.id,
        batch_no: batchNo,
        lot_no: cleanText(body.lot_no, 80) ?? '',
        supplier_name: cleanText(body.supplier_name, 120) || null,
        received_date: receivedDate,
        manufacture_date: cleanText(body.manufacture_date, 20) || null,
        expiry_date: expiryDate,
        storage_condition: storageCondition,
        storage_unit_name: cleanText(body.storage_unit_name, 80) || 'Main Dispensary Shelf',
        initial_qty: initialQty,
        remaining_qty: initialQty,
        unit_cost_minor: unitCostMinor,
        unit_price_minor: unitPriceMinor,
        total_cost_minor: totalCostMinor,
        payment_method: paymentMethod,
        status,
        recall_id: null,
        intake_journal_id: journalId,
        notes: cleanText(body.notes, 300) || null,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_batches (
            id, business_id, branch_id, medicine_id, batch_no, lot_no, supplier_name,
            received_date, manufacture_date, expiry_date, storage_condition, storage_unit_name,
            initial_qty, remaining_qty, unit_cost_minor, unit_price_minor, total_cost_minor,
            payment_method, status, recall_id, intake_journal_id, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`
        ).bind(
          batch.id,
          batch.business_id,
          batch.branch_id,
          batch.medicine_id,
          batch.batch_no,
          batch.lot_no,
          batch.supplier_name,
          batch.received_date,
          batch.manufacture_date,
          batch.expiry_date,
          batch.storage_condition,
          batch.storage_unit_name,
          batch.initial_qty,
          batch.remaining_qty,
          batch.unit_cost_minor,
          batch.unit_price_minor,
          batch.total_cost_minor,
          batch.payment_method,
          batch.status,
          batch.intake_journal_id,
          batch.notes,
          scopedIdem,
          batch.created_by,
          batch.created_at,
          batch.updated_at
        ),
      ];

      if (med.dispense_schedule === 'CONTROLLED') {
        const prevCtrlRow = await ctx.env.DB.prepare(
          `SELECT COALESCE(SUM(remaining_qty), 0) AS total_bal
           FROM pharmacy_batches
           WHERE business_id = ? AND branch_id = ? AND medicine_id = ?`
        )
          .bind(businessId, branchId, med.id)
          .first<{ total_bal: number }>();
        const newBal = Math.max(0, Number(prevCtrlRow?.total_bal || 0)) + initialQty;
        stmts.push(
          ctx.env.DB.prepare(
            `INSERT INTO pharmacy_controlled_register (
              id, business_id, branch_id, entry_no, entry_date, medicine_id, batch_id, batch_no,
              transaction_type, qty_delta, balance_after, patient_id, patient_name, prescriber_name,
              prescription_no, dispensed_by_staff_id, dispensed_by_staff_name, verified_by_pharmacist,
              ref_id, notes, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RECEIPT', ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            nextId('phctrl'),
            businessId,
            branchId,
            genCode('CTRL'),
            receivedDate,
            med.id,
            batch.id,
            batch.batch_no,
            initialQty,
            newBal,
            biz.staff_id || actorUid,
            biz.username || actorUid,
            biz.username || actorUid,
            batch.id,
            `Received batch ${batch.batch_no} from ${batch.supplier_name || 'Wholesaler'}`,
            `${scopedIdem}:ctrl_rx`,
            nowIso
          )
        );
      }

      if (journalId) {
        const journalInput = buildPharmacyBatchIntakeJournal({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          entry_date: receivedDate,
          batch_id: batch.id,
          batch_no: batch.batch_no,
          medicine_name: `${med.brand_name} (${med.generic_name})`,
          total_cost_minor: totalCostMinor,
          payment_method: paymentMethod,
          supplier_name: batch.supplier_name || undefined,
          created_by: actorUid,
        });
        if (journalInput) {
          const jRes = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `${scopedIdem}:j`
          );
          stmts.push(...jRes.statements);
        }
      }

      const resp = { ok: true, batch, journal_id: journalId };
      stmts.push(
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_batches',
          batch.id,
          resp,
          nowIso
        )
      );
      await runBatches(ctx.env.DB, stmts);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/batches/:id/status', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'inventory.adjust');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const batchId = cleanText(ctx.params.id, 64);
      const body = (await readJsonBody(ctx.request)) as { status?: 'QUARANTINED' | 'ACTIVE' };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey(`batch-status:${batchId}`, branchId, idempotencyKey);

      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const batch = await ctx.env.DB.prepare(
        'SELECT * FROM pharmacy_batches WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
      )
        .bind(batchId, businessId, branchId)
        .first<PharmacyBatchRecord>();
      if (!batch) {
        throw new GuardError(404, 'BATCH_NOT_FOUND', 'Batch not found.');
      }
      if (batch.status === 'RECALLED' || batch.recall_id) {
        throw new GuardError(
          409,
          'RECALLED_BATCH_LOCKED',
          `Recalled batch ${batch.batch_no} cannot be reactivated.`
        );
      }

      let nextStatus: PharmacyBatchStatus = 'QUARANTINED';
      if (body.status === 'ACTIVE') {
        const { resolvedPolicy } = await loadPoliciesAndResolve(
          ctx.env.DB,
          businessId,
          branchId,
          todayIsoDate()
        );
        nextStatus = evaluatePharmacyBatchStatus({
          batch: { ...batch, status: 'ACTIVE' },
          as_of_date: todayIsoDate(),
          near_expiry_alert_days: resolvedPolicy.near_expiry_alert_days,
        });
      }

      const nowIso = new Date().toISOString();
      const resp = { ok: true, batch_id: batch.id, status: nextStatus };

      await runBatches(ctx.env.DB, [
        ctx.env.DB.prepare(
          'UPDATE pharmacy_batches SET status = ?, updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ?'
        ).bind(nextStatus, nowIso, batch.id, businessId, branchId),
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_batches',
          batch.id,
          resp,
          nowIso
        ),
      ]);

      return jsonResponse(resp);
    });

    router.post('/api/v2/pharmacy/batches/:id/writeoff', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'inventory.adjust');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const batchId = cleanText(ctx.params.id, 64);
      const body = (await readJsonBody(ctx.request)) as {
        qty?: number;
        reason_code?: PharmacyWriteoffReason;
        writeoff_date?: string;
        notes?: string;
      };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey(`batch-writeoff:${batchId}`, branchId, idempotencyKey);

      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const batch = await ctx.env.DB.prepare(
        'SELECT * FROM pharmacy_batches WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
      )
        .bind(batchId, businessId, branchId)
        .first<PharmacyBatchRecord>();
      if (!batch) {
        throw new GuardError(404, 'BATCH_NOT_FOUND', 'Batch not found.');
      }

      const med = await ctx.env.DB.prepare(
        'SELECT * FROM pharmacy_medicines WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(batch.medicine_id, businessId)
        .first<PharmacyMedicineRecord>();

      const qty = Math.trunc(Number(body.qty || 0));
      if (qty <= 0 || qty > batch.remaining_qty) {
        throw new GuardError(
          400,
          'INVALID_WRITEOFF_QTY',
          `Write-off quantity must be between 1 and ${batch.remaining_qty}.`
        );
      }

      const reason = VALID_WRITEOFF_REASONS.has(body.reason_code as PharmacyWriteoffReason)
        ? (body.reason_code as PharmacyWriteoffReason)
        : 'EXPIRED';
      const writeoffDate = cleanText(body.writeoff_date, 20) || todayIsoDate();
      const lossValueMinor = qty * Math.max(0, Number(batch.unit_cost_minor || 0));
      const newRemaining = batch.remaining_qty - qty;
      const nextStatus: PharmacyBatchStatus =
        newRemaining <= 0 && batch.status !== 'RECALLED' ? 'EXHAUSTED' : batch.status;

      const writeoffId = nextId('phmwo');
      const writeoffNo = genCode('PHMWO');
      const journalId = lossValueMinor > 0 ? makeJournalId('phmwo') : null;
      const nowIso = new Date().toISOString();

      const writeoff: PharmacyBatchWriteoffRecord = {
        id: writeoffId,
        business_id: businessId,
        branch_id: branchId,
        writeoff_no: writeoffNo,
        batch_id: batch.id,
        medicine_id: batch.medicine_id,
        writeoff_date: writeoffDate,
        qty,
        unit_cost_minor: batch.unit_cost_minor,
        loss_value_minor: lossValueMinor,
        reason_code: reason,
        journal_id: journalId,
        notes: cleanText(body.notes, 300) || null,
        created_by: actorUid,
        created_at: nowIso,
      };

      const stmts: D1Statement[] = [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_batch_writeoffs (
            id, business_id, branch_id, writeoff_no, batch_id, medicine_id,
            writeoff_date, qty, unit_cost_minor, loss_value_minor, reason_code,
            journal_id, notes, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          writeoff.id,
          writeoff.business_id,
          writeoff.branch_id,
          writeoff.writeoff_no,
          writeoff.batch_id,
          writeoff.medicine_id,
          writeoff.writeoff_date,
          writeoff.qty,
          writeoff.unit_cost_minor,
          writeoff.loss_value_minor,
          writeoff.reason_code,
          writeoff.journal_id,
          writeoff.notes,
          scopedIdem,
          writeoff.created_by,
          writeoff.created_at
        ),
        ctx.env.DB.prepare(
          'UPDATE pharmacy_batches SET remaining_qty = ?, status = ?, updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ?'
        ).bind(newRemaining, nextStatus, nowIso, batch.id, businessId, branchId),
      ];

      if (med?.dispense_schedule === 'CONTROLLED') {
        const ctrlSumRow = await ctx.env.DB.prepare(
          `SELECT COALESCE(SUM(remaining_qty), 0) AS total_bal
           FROM pharmacy_batches
           WHERE business_id = ? AND branch_id = ? AND medicine_id = ?`
        )
          .bind(businessId, branchId, med.id)
          .first<{ total_bal: number }>();
        const balAfter = Math.max(0, Number(ctrlSumRow?.total_bal || 0) - qty);
        stmts.push(
          ctx.env.DB.prepare(
            `INSERT INTO pharmacy_controlled_register (
              id, business_id, branch_id, entry_no, entry_date, medicine_id, batch_id, batch_no,
              transaction_type, qty_delta, balance_after, patient_id, patient_name, prescriber_name,
              prescription_no, dispensed_by_staff_id, dispensed_by_staff_name, verified_by_pharmacist,
              ref_id, notes, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'WRITEOFF', ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            nextId('phctrl'),
            businessId,
            branchId,
            genCode('CTRL'),
            writeoffDate,
            med.id,
            batch.id,
            batch.batch_no,
            -qty,
            balAfter,
            biz.staff_id || actorUid,
            biz.username || actorUid,
            biz.username || actorUid,
            writeoff.id,
            `Write-off (${reason}): ${writeoff.notes || batch.batch_no}`,
            `${scopedIdem}:ctrl_wo`,
            nowIso
          )
        );
      }

      if (journalId) {
        const journalInput = buildPharmacyBatchWriteoffJournal({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          entry_date: writeoffDate,
          writeoff_id: writeoff.id,
          writeoff_no: writeoff.writeoff_no,
          batch_id: batch.id,
          batch_no: batch.batch_no,
          loss_value_minor: lossValueMinor,
          reason_code: reason,
          created_by: actorUid,
        });
        if (journalInput) {
          const jRes = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `${scopedIdem}:j`
          );
          stmts.push(...jRes.statements);
        }
      }

      const resp = {
        ok: true,
        writeoff,
        new_remaining_qty: newRemaining,
        next_status: nextStatus,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_batch_writeoffs',
          writeoff.id,
          resp,
          nowIso
        )
      );

      await runBatches(ctx.env.DB, stmts);
      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/patients', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'sales.create');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as Partial<PharmacyPatientRecord>;
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('patient', branchId, idempotencyKey);

      const fullName = cleanText(body.full_name, 140);
      if (!fullName) {
        throw new GuardError(400, 'PATIENT_NAME_REQUIRED', 'Patient full_name is required.');
      }

      const patientId = cleanText(body.id, 64);
      if (patientId) {
        const existingPatient = await ctx.env.DB.prepare(
          'SELECT id, branch_id FROM pharmacy_patients WHERE id = ? AND business_id = ? LIMIT 1'
        ).bind(patientId, businessId).first<{ id: string; branch_id: string }>();
        if (existingPatient && existingPatient.branch_id !== branchId) {
          throw new GuardError(404, 'PATIENT_NOT_FOUND', 'Patient record not found in this branch.');
        }
      }
      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const nowIso = new Date().toISOString();
      const patient: PharmacyPatientRecord = {
        id: patientId || nextId('phmpat'),
        business_id: businessId,
        branch_id: branchId,
        patient_no: cleanText(body.patient_no, 40) || genCode('PAT'),
        full_name: fullName,
        phone: cleanText(body.phone, 40) || null,
        national_id_or_ref: cleanText(body.national_id_or_ref, 60) || null,
        date_of_birth: cleanText(body.date_of_birth, 20) || null,
        allergy_notes: cleanText(body.allergy_notes, 500) ?? '',
        allergens_csv: cleanText(body.allergens_csv, 300) ?? '',
        chronic_conditions: cleanText(body.chronic_conditions, 300) ?? '',
        notes: cleanText(body.notes, 300) || null,
        status: body.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const resp = { ok: true, patient };
      await runBatches(ctx.env.DB, [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_patients (
            id, business_id, branch_id, patient_no, full_name, phone,
            national_id_or_ref, date_of_birth, allergy_notes, allergens_csv,
            chronic_conditions, notes, status, idempotency_key, created_by,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            full_name = excluded.full_name,
            phone = excluded.phone,
            national_id_or_ref = excluded.national_id_or_ref,
            date_of_birth = excluded.date_of_birth,
            allergy_notes = excluded.allergy_notes,
            allergens_csv = excluded.allergens_csv,
            chronic_conditions = excluded.chronic_conditions,
            notes = excluded.notes,
            status = excluded.status,
            updated_at = excluded.updated_at`
        ).bind(
          patient.id,
          patient.business_id,
          patient.branch_id,
          patient.patient_no,
          patient.full_name,
          patient.phone,
          patient.national_id_or_ref,
          patient.date_of_birth,
          patient.allergy_notes,
          patient.allergens_csv,
          patient.chronic_conditions,
          patient.notes,
          patient.status,
          scopedIdem,
          patient.created_by,
          patient.created_at,
          patient.updated_at
        ),
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_patients',
          patient.id,
          resp,
          nowIso
        ),
      ]);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/practitioners', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'staff.manage');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as Partial<PharmacyPractitionerRecord>;
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('practitioner-catalogue', '*', idempotencyKey);

      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const staffId = cleanText(body.staff_id, 64) || nextId('stf');
      const staffName = cleanText(body.staff_name, 120);
      if (!staffName) {
        throw new GuardError(400, 'STAFF_NAME_REQUIRED', 'Practitioner staff_name is required.');
      }

      const roleCode = VALID_PRACTITIONER_ROLES.has(
        body.role_code as PharmacyPractitionerRoleCode
      )
        ? (body.role_code as PharmacyPractitionerRoleCode)
        : 'pharmacist';
      const licenceNo = cleanText(body.licence_no, 80) ?? '';
      const verifStatus: PharmacyVerificationStatus =
        licenceNo && body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();

      const practitioner: PharmacyPractitionerRecord = {
        id: cleanText(body.id, 64) || nextId('phmpr'),
        business_id: businessId,
        branch_id: branchId,
        staff_id: staffId,
        staff_name: staffName,
        role_code: roleCode,
        credential_body: cleanText(body.credential_body, 100) ?? '',
        licence_no: licenceNo,
        issue_date: cleanText(body.issue_date, 20) || null,
        expiry_date: cleanText(body.expiry_date, 20) || null,
        verification_status: verifStatus,
        active: body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 300) || null,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const resp = { ok: true, practitioner };
      await runBatches(ctx.env.DB, [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_practitioners (
            id, business_id, branch_id, staff_id, staff_name, role_code,
            credential_body, licence_no, issue_date, expiry_date,
            verification_status, active, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, staff_id) DO UPDATE SET
            staff_name = excluded.staff_name,
            role_code = excluded.role_code,
            credential_body = excluded.credential_body,
            licence_no = excluded.licence_no,
            issue_date = excluded.issue_date,
            expiry_date = excluded.expiry_date,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          practitioner.id,
          practitioner.business_id,
          practitioner.branch_id,
          practitioner.staff_id,
          practitioner.staff_name,
          practitioner.role_code,
          practitioner.credential_body,
          practitioner.licence_no,
          practitioner.issue_date,
          practitioner.expiry_date,
          practitioner.verification_status,
          practitioner.active,
          practitioner.notes,
          scopedIdem,
          practitioner.created_by,
          practitioner.created_at,
          practitioner.updated_at
        ),
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_practitioners',
          practitioner.id,
          resp,
          nowIso
        ),
      ]);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/licences', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'branches.manage');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as Partial<PharmacyLicenceRecord> & {
        attachment_data_url?: string;
        attachment_base64?: string;
        attachment_filename?: string;
        attachment_mime_type?: string;
      };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('licence', branchId, idempotencyKey);

      const licId = cleanText(body.id, 64) || nextId('phmlic');
      if (body.id) {
        const existingLicence = await ctx.env.DB.prepare(
          'SELECT id, branch_id FROM pharmacy_licences WHERE id = ? AND business_id = ? LIMIT 1'
        ).bind(licId, businessId).first<{ id: string; branch_id: string }>();
        if (existingLicence && existingLicence.branch_id !== branchId) {
          throw new GuardError(404, 'LICENCE_NOT_FOUND', 'Licence not found in this branch.');
        }
      }
      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const nowIso = new Date().toISOString();
      const licenceNo = cleanText(body.licence_no, 80) ?? '';
      const verifStatus: PharmacyVerificationStatus =
        licenceNo && body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

      const attached = await resolveOrUploadAttachment({
        env: ctx.env,
        businessId,
        branchId,
        uploadedBy: actorUid,
        linkedEntity: `pharmacy_licence:${licId}`,
        docId: body.document_id,
        r2Key: body.r2_key,
        filename: body.attachment_filename,
        mimeType: body.attachment_mime_type,
        dataUrl: body.attachment_data_url,
        base64: body.attachment_base64,
        nowIso,
      });

      const licence: PharmacyLicenceRecord = {
        id: licId,
        business_id: businessId,
        branch_id: branchId,
        licence_type: cleanText(body.licence_type, 80) || 'PREMISES_REGISTRATION',
        authority_name: cleanText(body.authority_name, 120) ?? '',
        licence_no: licenceNo,
        holder_name: cleanText(body.holder_name, 120) ?? '',
        issue_date: cleanText(body.issue_date, 20) || null,
        expiry_date: cleanText(body.expiry_date, 20) || null,
        document_id: attached.docId,
        r2_key: attached.r2Key,
        verification_status: verifStatus,
        active: body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 300) || null,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const resp = { ok: true, licence };
      await runBatches(ctx.env.DB, [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_licences (
            id, business_id, branch_id, licence_type, authority_name, licence_no,
            holder_name, issue_date, expiry_date, document_id, r2_key,
            verification_status, active, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            licence_type = excluded.licence_type,
            authority_name = excluded.authority_name,
            licence_no = excluded.licence_no,
            holder_name = excluded.holder_name,
            issue_date = excluded.issue_date,
            expiry_date = excluded.expiry_date,
            document_id = COALESCE(excluded.document_id, pharmacy_licences.document_id),
            r2_key = COALESCE(excluded.r2_key, pharmacy_licences.r2_key),
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          licence.id,
          licence.business_id,
          licence.branch_id,
          licence.licence_type,
          licence.authority_name,
          licence.licence_no,
          licence.holder_name,
          licence.issue_date,
          licence.expiry_date,
          licence.document_id,
          licence.r2_key,
          licence.verification_status,
          licence.active,
          licence.notes,
          scopedIdem,
          licence.created_by,
          licence.created_at,
          licence.updated_at
        ),
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_licences',
          licence.id,
          resp,
          nowIso
        ),
      ]);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/prescriptions', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'sales.create');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as {
        rx_no?: string;
        patient_id?: string;
        prescriber_name?: string;
        prescriber_reg_no?: string;
        prescriber_facility?: string;
        rx_date?: string;
        expiry_date?: string | null;
        max_refills?: number;
        next_refill_date?: string | null;
        attachment_doc_id?: string | null;
        attachment_r2_key?: string | null;
        attachment_filename?: string | null;
        attachment_mime_type?: string | null;
        attachment_data_url?: string;
        attachment_base64?: string;
        notes?: string;
        items?: Array<{
          medicine_id: string;
          prescribed_qty: number;
          dosage_instructions?: string;
        }>;
      };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('prescription', branchId, idempotencyKey);

      const patientId = cleanText(body.patient_id, 64);
      const prescriberName = cleanText(body.prescriber_name, 140);
      if (!patientId || !prescriberName) {
        throw new GuardError(
          400,
          'RX_FIELDS_REQUIRED',
          'patient_id and prescriber_name are required.'
        );
      }

      const patient = await ctx.env.DB.prepare(
        'SELECT * FROM pharmacy_patients WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
      )
        .bind(patientId, businessId, branchId)
        .first<PharmacyPatientRecord>();
      if (!patient) {
        throw new GuardError(404, 'PATIENT_NOT_FOUND', 'Patient record not found.');
      }

      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        throw new GuardError(400, 'RX_ITEMS_REQUIRED', 'Include at least one medicine line on the prescription.');
      }

      const medRowsRes = await ctx.env.DB.prepare(
        'SELECT id FROM pharmacy_medicines WHERE business_id = ? AND active = 1 LIMIT 300'
      )
        .bind(businessId)
        .all<{ id: string }>();
      const validMedIds = new Set((medRowsRes.results || []).map((m) => m.id));
      for (const it of rawItems) {
        if (!validMedIds.has(it.medicine_id) || Math.trunc(Number(it.prescribed_qty || 0)) <= 0) {
          throw new GuardError(
            400,
            'INVALID_RX_ITEM',
            `Invalid medicine_id or prescribed_qty on prescription line (${it.medicine_id}).`
          );
        }
      }

      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const nowIso = new Date().toISOString();
      const rxId = nextId('phmrx');
      const rxNo = cleanText(body.rx_no, 48) || genCode('RX');
      const rxDate = cleanText(body.rx_date, 20) || todayIsoDate();

      const attached = await resolveOrUploadAttachment({
        env: ctx.env,
        businessId,
        branchId,
        uploadedBy: actorUid,
        linkedEntity: `pharmacy_rx:${rxId}`,
        docId: body.attachment_doc_id,
        r2Key: body.attachment_r2_key,
        filename: body.attachment_filename,
        mimeType: body.attachment_mime_type,
        dataUrl: body.attachment_data_url,
        base64: body.attachment_base64,
        nowIso,
      });

      const items: PharmacyPrescriptionItemRecord[] = rawItems.map((it) => ({
        id: nextId('phmrxi'),
        business_id: businessId,
        branch_id: branchId,
        prescription_id: rxId,
        medicine_id: it.medicine_id,
        prescribed_qty: Math.trunc(Number(it.prescribed_qty)),
        dispensed_qty: 0,
        dosage_instructions: cleanText(it.dosage_instructions, 200) ?? '',
        created_at: nowIso,
        updated_at: nowIso,
      }));

      const rx: PharmacyPrescriptionRecord = {
        id: rxId,
        business_id: businessId,
        branch_id: branchId,
        rx_no: rxNo,
        patient_id: patient.id,
        patient_name: patient.full_name,
        prescriber_name: prescriberName,
        prescriber_reg_no: cleanText(body.prescriber_reg_no, 80) ?? '',
        prescriber_facility: cleanText(body.prescriber_facility, 140) ?? '',
        rx_date: rxDate,
        expiry_date: cleanText(body.expiry_date, 20) || null,
        max_refills: Math.max(0, Math.trunc(Number(body.max_refills || 0))),
        refills_used: 0,
        next_refill_date: cleanText(body.next_refill_date, 20) || null,
        attachment_doc_id: attached.docId,
        attachment_r2_key: attached.r2Key,
        attachment_filename: attached.filename,
        attachment_mime_type: attached.mimeType,
        status: 'ACTIVE',
        notes: cleanText(body.notes, 300) || null,
        items,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_prescriptions (
            id, business_id, branch_id, rx_no, patient_id, patient_name,
            prescriber_name, prescriber_reg_no, prescriber_facility, rx_date,
            expiry_date, max_refills, refills_used, next_refill_date,
            attachment_doc_id, attachment_r2_key, attachment_filename, attachment_mime_type,
            status, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
        ).bind(
          rx.id,
          rx.business_id,
          rx.branch_id,
          rx.rx_no,
          rx.patient_id,
          rx.patient_name,
          rx.prescriber_name,
          rx.prescriber_reg_no,
          rx.prescriber_facility,
          rx.rx_date,
          rx.expiry_date,
          rx.max_refills,
          rx.next_refill_date,
          rx.attachment_doc_id,
          rx.attachment_r2_key,
          rx.attachment_filename,
          rx.attachment_mime_type,
          rx.notes,
          scopedIdem,
          rx.created_by,
          rx.created_at,
          rx.updated_at
        ),
        ...items.map((item) =>
          ctx.env.DB.prepare(
            `INSERT INTO pharmacy_prescription_items (
              id, business_id, branch_id, prescription_id, medicine_id,
              prescribed_qty, dispensed_qty, dosage_instructions, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
          ).bind(
            item.id,
            item.business_id,
            item.branch_id,
            item.prescription_id,
            item.medicine_id,
            item.prescribed_qty,
            item.dosage_instructions,
            item.created_at,
            item.updated_at
          )
        ),
      ];

      const resp = { ok: true, prescription: rx };
      stmts.push(
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_prescriptions',
          rx.id,
          resp,
          nowIso
        )
      );
      await runBatches(ctx.env.DB, stmts);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/interactions/import-csv', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'inventory.adjust');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as { csv_text?: string };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('interactions-catalogue', '*', idempotencyKey);

      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const parsed = parseDrugInteractionsCsv(String(body.csv_text || ''));
      if (parsed.rows.length === 0) {
        throw new GuardError(
          400,
          'INTERACTION_CSV_INVALID',
          parsed.errors[0] || 'No valid interaction rows found in CSV.'
        );
      }

      const nowIso = new Date().toISOString();
      const importBatchId = nextId('phmint');
      const stmts: D1Statement[] = parsed.rows.map((r, idx) =>
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_drug_interactions (
            id, business_id, branch_id, molecule_a, molecule_b, severity,
            clinical_summary, management_note, source_reference, import_batch_id,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, molecule_a, molecule_b) DO UPDATE SET
            severity = excluded.severity,
            clinical_summary = excluded.clinical_summary,
            management_note = excluded.management_note,
            source_reference = excluded.source_reference,
            import_batch_id = excluded.import_batch_id,
            updated_at = excluded.updated_at`
        ).bind(
          nextId('phint'),
          businessId,
          branchId,
          r.molecule_a,
          r.molecule_b,
          r.severity,
          r.clinical_summary,
          r.management_note,
          r.source_reference,
          importBatchId,
          `${scopedIdem}:${idx}`,
          actorUid,
          nowIso,
          nowIso
        )
      );

      const resp = {
        ok: true,
        imported_count: parsed.rows.length,
        error_count: parsed.errors.length,
        errors: parsed.errors.slice(0, 20),
        import_batch_id: importBatchId,
      };
      stmts.push(
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_drug_interactions',
          importBatchId,
          resp,
          nowIso
        )
      );

      await runBatches(ctx.env.DB, stmts);
      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/dispense/preview', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'sales.read');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const body = (await readJsonBody(ctx.request)) as {
        patient_id?: string | null;
        dispense_date?: string;
        items?: Array<{
          medicine_id: string;
          qty: number;
          preferred_batch_id?: string | null;
        }>;
      };

      const dispenseDate = cleanText(body.dispense_date, 20) || todayIsoDate();
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        return jsonResponse({
          ok: true,
          allocations: [],
          warnings: [],
          requires_pharmacist_confirmation: false,
        });
      }

      const [{ resolvedPolicy }, medsRes, batchesRes, interactionsRes, patientRow] =
        await Promise.all([
          loadPoliciesAndResolve(ctx.env.DB, businessId, branchId, dispenseDate),
          ctx.env.DB.prepare(
            'SELECT * FROM pharmacy_medicines WHERE business_id = ? AND active = 1 LIMIT 300'
          )
            .bind(businessId)
            .all<PharmacyMedicineRecord>(),
          ctx.env.DB.prepare(
            'SELECT * FROM pharmacy_batches WHERE business_id = ? AND branch_id = ? ORDER BY expiry_date ASC LIMIT 300'
          )
            .bind(businessId, branchId)
            .all<PharmacyBatchRecord>(),
          ctx.env.DB.prepare(
            'SELECT * FROM pharmacy_drug_interactions WHERE business_id = ? LIMIT 300'
          )
            .bind(businessId)
            .all<PharmacyDrugInteractionRecord>(),
          body.patient_id
            ? ctx.env.DB.prepare(
                'SELECT * FROM pharmacy_patients WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
              )
                .bind(body.patient_id, businessId, branchId)
                .first<PharmacyPatientRecord>()
            : Promise.resolve(null),
        ]);

      if (body.patient_id && !patientRow) {
        throw new GuardError(404, 'PATIENT_NOT_FOUND', 'Patient record not found.');
      }

      const medMap = new Map((medsRes.results || []).map((m) => [m.id, m]));
      const allBatches = batchesRes.results || [];
      const cartMeds: PharmacyMedicineRecord[] = [];
      const allocations: Array<{
        medicine_id: string;
        generic_name: string;
        brand_name: string;
        dispense_schedule: PharmacyDispenseSchedule;
        slices: Array<{
          batch_id: string;
          batch_no: string;
          lot_no: string;
          expiry_date: string;
          qty: number;
          unit_price_minor: number;
        }>;
      }> = [];

      try {
        for (const item of rawItems) {
          const med = medMap.get(item.medicine_id);
          if (!med) {
            throw new PharmacyDomainError(404, 'MEDICINE_NOT_FOUND', `Medicine ${item.medicine_id} not found.`);
          }
          cartMeds.push(med);
          const slices = allocateFefoBatches({
            medicine: med,
            batches: allBatches,
            requested_qty: item.qty,
            as_of_date: dispenseDate,
            near_expiry_alert_days: resolvedPolicy.near_expiry_alert_days,
            enforce_fefo: resolvedPolicy.enforce_fefo_at_checkout,
            preferred_batch_id: item.preferred_batch_id,
          });
          allocations.push({
            medicine_id: med.id,
            generic_name: med.generic_name,
            brand_name: med.brand_name,
            dispense_schedule: med.dispense_schedule,
            slices: slices.map((s) => ({
              batch_id: s.batch.id,
              batch_no: s.batch.batch_no,
              lot_no: s.batch.lot_no,
              expiry_date: s.batch.expiry_date,
              qty: s.qty,
              unit_price_minor: s.batch.unit_price_minor || med.default_price_minor,
            })),
          });
        }
      } catch (err) {
        handleDomainError(err);
      }

      const check = checkInteractionsAndAllergies({
        medicines: cartMeds,
        patient: patientRow || null,
        interactions: interactionsRes.results || [],
      });

      return jsonResponse({
        ok: true,
        allocations,
        warnings: check.warnings,
        requires_pharmacist_confirmation: check.requires_pharmacist_confirmation,
      });
    });

    router.post('/api/v2/pharmacy/dispense', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'sales.create');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as {
        patient_id?: string | null;
        patient_name?: string;
        patient_phone?: string;
        prescription_id?: string | null;
        is_refill?: boolean;
        next_refill_date?: string | null;
        dispense_date?: string;
        payment_method?: PharmacyDispensePaymentMethod;
        dispensed_by_staff_id?: string;
        dispensed_by_staff_name?: string;
        pharmacist_confirmed?: boolean;
        pharmacist_confirm_staff_id?: string;
        pharmacist_confirm_by?: string;
        pharmacist_confirm_note?: string;
        notes?: string;
        items?: Array<{
          medicine_id: string;
          qty: number;
          unit_price_minor?: number;
          preferred_batch_id?: string | null;
        }>;
      };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('dispense', branchId, idempotencyKey);

      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        throw new GuardError(400, 'EMPTY_DISPENSE_CART', 'Add at least one medicine to dispense.');
      }

      const dispenseDate = cleanText(body.dispense_date, 20) || todayIsoDate();
      const paymentMethod = VALID_DISPENSE_METHODS.has(
        body.payment_method as PharmacyDispensePaymentMethod
      )
        ? (body.payment_method as PharmacyDispensePaymentMethod)
        : 'mpesa';

      const [
        { resolvedPolicy },
        medsRes,
        batchesRes,
        practitionersRes,
        interactionsRes,
        patientRow,
        rxRow,
      ] = await Promise.all([
        loadPoliciesAndResolve(ctx.env.DB, businessId, branchId, dispenseDate),
        ctx.env.DB.prepare(
          'SELECT * FROM pharmacy_medicines WHERE business_id = ? AND active = 1 LIMIT 300'
        )
          .bind(businessId)
          .all<PharmacyMedicineRecord>(),
        ctx.env.DB.prepare(
          'SELECT * FROM pharmacy_batches WHERE business_id = ? AND branch_id = ? ORDER BY expiry_date ASC, received_date ASC LIMIT 300'
        )
          .bind(businessId, branchId)
          .all<PharmacyBatchRecord>(),
        ctx.env.DB.prepare(
          'SELECT * FROM pharmacy_practitioners WHERE business_id = ? AND active = 1 LIMIT 100'
        )
          .bind(businessId)
          .all<PharmacyPractitionerRecord>(),
        ctx.env.DB.prepare(
          'SELECT * FROM pharmacy_drug_interactions WHERE business_id = ? LIMIT 300'
        )
          .bind(businessId)
          .all<PharmacyDrugInteractionRecord>(),
        body.patient_id
          ? ctx.env.DB.prepare(
              'SELECT * FROM pharmacy_patients WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
            )
              .bind(body.patient_id, businessId, branchId)
              .first<PharmacyPatientRecord>()
          : Promise.resolve(null),
        body.prescription_id
          ? ctx.env.DB.prepare(
              'SELECT * FROM pharmacy_prescriptions WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
            )
              .bind(body.prescription_id, businessId, branchId)
              .first<PharmacyPrescriptionRecord>()
          : Promise.resolve(null),
      ]);

      if (body.patient_id && !patientRow) {
        throw new GuardError(404, 'PATIENT_NOT_FOUND', 'Patient record not found.');
      }
      if (body.prescription_id && !rxRow) {
        throw new GuardError(404, 'PRESCRIPTION_NOT_FOUND', 'Prescription not found.');
      }

      const medMap = new Map((medsRes.results || []).map((m) => [m.id, m]));
      const practitioners = practitionersRes.results || [];
      const staffIdLookup = cleanText(body.dispensed_by_staff_id, 64) || biz.staff_id || actorUid;
      const actorPractitioner =
        practitioners.find((p) => p.staff_id === staffIdLookup || p.id === staffIdLookup) || null;
      const confirmStaffLookup = cleanText(body.pharmacist_confirm_staff_id, 64);
      const confirmPractitioner = confirmStaffLookup
        ? practitioners.find(
            (p) => p.staff_id === confirmStaffLookup || p.id === confirmStaffLookup
          ) || null
        : actorPractitioner;

      // Enforce session-role restriction strictly first (prevent cashier spoofing)
      const sessionRole = String(biz.role || '').toLowerCase();
      const effectiveRole =
        sessionRole === 'cashier' || sessionRole === 'accountant' || sessionRole === 'auditor'
          ? sessionRole
          : actorPractitioner?.role_code || sessionRole;
      const confirmRole =
        sessionRole === 'cashier' || sessionRole === 'accountant' || sessionRole === 'auditor'
          ? sessionRole
          : confirmPractitioner?.role_code || sessionRole;

      const cartMedicines: PharmacyMedicineRecord[] = [];
      for (const it of rawItems) {
        const med = medMap.get(it.medicine_id);
        if (!med) {
          throw new GuardError(404, 'MEDICINE_NOT_FOUND', `Medicine ${it.medicine_id} not found.`);
        }
        cartMedicines.push(med);
      }

      const warningResult = checkInteractionsAndAllergies({
        medicines: cartMedicines,
        patient: patientRow || null,
        interactions: interactionsRes.results || [],
      });

      const isRefill = Boolean(body.is_refill);
      try {
        assertDispensePermissionsAndConfirmations({
          medicines: cartMedicines,
          actor_role: effectiveRole,
          actor_practitioner:
            sessionRole === 'cashier' ? null : actorPractitioner,
          confirming_practitioner:
            sessionRole === 'cashier' ? null : confirmPractitioner,
          pharmacist_confirmed: Boolean(body.pharmacist_confirmed),
          pharmacist_confirm_role: confirmRole,
          warnings: warningResult.warnings,
          prescription: rxRow || null,
          is_refill: isRefill,
          policy: resolvedPolicy,
          as_of_date: dispenseDate,
        });
      } catch (err) {
        handleDomainError(err);
      }

      // Allocate FEFO batches cleanly
      const allBatches = (batchesRes.results || []).map((b) => ({ ...b }));
      const nowIso = new Date().toISOString();
      const dispenseId = nextId('phmdisp');
      const dispenseNo = genCode('DISP');
      const lines: PharmacyDispenseLineRecord[] = [];
      const mutatedBatches = new Map<string, PharmacyBatchRecord>();
      let subtotalMinor = 0;
      let taxMinor = 0;
      let cogsMinor = 0;

      try {
        for (const item of rawItems) {
          const med = medMap.get(item.medicine_id)!;
          const slices = allocateFefoBatches({
            medicine: med,
            batches: allBatches,
            requested_qty: item.qty,
            as_of_date: dispenseDate,
            near_expiry_alert_days: resolvedPolicy.near_expiry_alert_days,
            enforce_fefo: resolvedPolicy.enforce_fefo_at_checkout,
            preferred_batch_id: item.preferred_batch_id,
          });

          for (const slice of slices) {
            const unitPriceMinor = Math.max(
              0,
              Math.round(
                Number(
                  item.unit_price_minor ??
                    slice.batch.unit_price_minor ??
                    med.default_price_minor ??
                    0
                )
              )
            );
            const lineSub = unitPriceMinor * slice.qty;
            const lineTax =
              Number(med.apply_vat || 0) === 1 && resolvedPolicy.dispense_vat_rate_bps > 0
                ? Math.round((lineSub * resolvedPolicy.dispense_vat_rate_bps) / 10000)
                : 0;
            const lineTotal = lineSub + lineTax;
            const lineCogs = Math.max(0, slice.batch.unit_cost_minor) * slice.qty;

            subtotalMinor += lineSub;
            taxMinor += lineTax;
            cogsMinor += lineCogs;

            slice.batch.remaining_qty = Math.max(0, slice.batch.remaining_qty - slice.qty);
            slice.batch.status =
              slice.batch.remaining_qty <= 0
                ? 'EXHAUSTED'
                : evaluatePharmacyBatchStatus({
                    batch: slice.batch,
                    as_of_date: dispenseDate,
                    near_expiry_alert_days: resolvedPolicy.near_expiry_alert_days,
                  });
            mutatedBatches.set(slice.batch.id, slice.batch);

            lines.push({
              id: nextId('phmdln'),
              business_id: businessId,
              branch_id: branchId,
              dispense_id: dispenseId,
              medicine_id: med.id,
              generic_name: med.generic_name,
              brand_name: med.brand_name,
              batch_id: slice.batch.id,
              batch_no: slice.batch.batch_no,
              lot_no: slice.batch.lot_no,
              expiry_date: slice.batch.expiry_date,
              qty: slice.qty,
              unit_price_minor: unitPriceMinor,
              unit_cost_minor: slice.batch.unit_cost_minor,
              line_subtotal_minor: lineSub,
              line_tax_minor: lineTax,
              line_total_minor: lineTotal,
              cogs_minor: lineCogs,
              created_at: nowIso,
            });
          }
        }
      } catch (err) {
        handleDomainError(err);
      }

      const totalMinor = subtotalMinor + taxMinor;
      const patientName =
        patientRow?.full_name || cleanText(body.patient_name, 140) || 'Walk-in Patient';
      const patientPhone =
        patientRow?.phone || cleanText(body.patient_phone, 40) || null;
      const dispensedByStaffName =
        actorPractitioner?.staff_name ||
        cleanText(body.dispensed_by_staff_name, 120) ||
        biz.username ||
        actorUid;
      const confirmBy = warningResult.requires_pharmacist_confirmation
        ? confirmPractitioner?.staff_name ||
          cleanText(body.pharmacist_confirm_by, 120) ||
          dispensedByStaffName
        : null;

      const refillNumber = rxRow
        ? isRefill
          ? rxRow.refills_used + 1
          : rxRow.refills_used
        : 0;
      const journalId = totalMinor > 0 || cogsMinor > 0 ? makeJournalId('phmdsp') : null;

      const record: PharmacyDispenseRecord = {
        id: dispenseId,
        business_id: businessId,
        branch_id: branchId,
        dispense_no: dispenseNo,
        dispense_date: dispenseDate,
        patient_id: patientRow?.id || null,
        patient_name: patientName,
        patient_phone: patientPhone,
        prescription_id: rxRow?.id || null,
        prescription_no: rxRow?.rx_no || null,
        is_refill: isRefill ? 1 : 0,
        refill_number: refillNumber,
        dispensed_by_staff_id: actorPractitioner?.staff_id || staffIdLookup,
        dispensed_by_staff_name: dispensedByStaffName,
        dispensed_by_role: effectiveRole,
        pharmacist_confirmed: body.pharmacist_confirmed ? 1 : 0,
        pharmacist_confirm_staff_id: warningResult.requires_pharmacist_confirmation
          ? confirmPractitioner?.staff_id || staffIdLookup
          : null,
        pharmacist_confirm_by: confirmBy,
        pharmacist_confirm_note: cleanText(body.pharmacist_confirm_note, 300) || null,
        warnings_snapshot_json: JSON.stringify(warningResult.warnings),
        payment_method: paymentMethod,
        subtotal_minor: subtotalMinor,
        tax_minor: taxMinor,
        total_minor: totalMinor,
        cogs_minor: cogsMinor,
        journal_id: journalId,
        notes: cleanText(body.notes, 300) || null,
        lines,
        created_by: actorUid,
        created_at: nowIso,
      };

      const stmts: D1Statement[] = [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_dispense_records (
            id, business_id, branch_id, dispense_no, dispense_date, patient_id, patient_name,
            patient_phone, prescription_id, prescription_no, is_refill, refill_number,
            dispensed_by_staff_id, dispensed_by_staff_name, dispensed_by_role,
            pharmacist_confirmed, pharmacist_confirm_staff_id, pharmacist_confirm_by,
            pharmacist_confirm_note, warnings_snapshot_json, payment_method,
            subtotal_minor, tax_minor, total_minor, cogs_minor, journal_id, notes,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          record.id,
          record.business_id,
          record.branch_id,
          record.dispense_no,
          record.dispense_date,
          record.patient_id,
          record.patient_name,
          record.patient_phone,
          record.prescription_id,
          record.prescription_no,
          record.is_refill,
          record.refill_number,
          record.dispensed_by_staff_id,
          record.dispensed_by_staff_name,
          record.dispensed_by_role,
          record.pharmacist_confirmed,
          record.pharmacist_confirm_staff_id,
          record.pharmacist_confirm_by,
          record.pharmacist_confirm_note,
          record.warnings_snapshot_json,
          record.payment_method,
          record.subtotal_minor,
          record.tax_minor,
          record.total_minor,
          record.cogs_minor,
          record.journal_id,
          record.notes,
          scopedIdem,
          record.created_by,
          record.created_at
        ),
        ...lines.map((line) =>
          ctx.env.DB.prepare(
            `INSERT INTO pharmacy_dispense_lines (
              id, business_id, branch_id, dispense_id, medicine_id, generic_name,
              brand_name, batch_id, batch_no, lot_no, expiry_date, qty,
              unit_price_minor, unit_cost_minor, line_subtotal_minor,
              line_tax_minor, line_total_minor, cogs_minor, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            line.id,
            line.business_id,
            line.branch_id,
            line.dispense_id,
            line.medicine_id,
            line.generic_name,
            line.brand_name,
            line.batch_id,
            line.batch_no,
            line.lot_no,
            line.expiry_date,
            line.qty,
            line.unit_price_minor,
            line.unit_cost_minor,
            line.line_subtotal_minor,
            line.line_tax_minor,
            line.line_total_minor,
            line.cogs_minor,
            line.created_at
          )
        ),
        ...Array.from(mutatedBatches.values()).map((bat) =>
          ctx.env.DB.prepare(
            'UPDATE pharmacy_batches SET remaining_qty = ?, status = ?, updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ?'
          ).bind(bat.remaining_qty, bat.status, nowIso, bat.id, businessId, branchId)
        ),
      ];

      // Controlled medicine register entries (one per controlled slice)
      const runningBalByMed = new Map<string, number>();
      for (const bat of allBatches) {
        runningBalByMed.set(
          bat.medicine_id,
          (runningBalByMed.get(bat.medicine_id) || 0) + Math.max(0, bat.remaining_qty)
        );
      }

      lines.forEach((line, idx) => {
        const med = medMap.get(line.medicine_id);
        if (med?.dispense_schedule === 'CONTROLLED') {
          const balAfter = Math.max(0, runningBalByMed.get(med.id) || 0);
          stmts.push(
            ctx.env.DB.prepare(
              `INSERT INTO pharmacy_controlled_register (
                id, business_id, branch_id, entry_no, entry_date, medicine_id, batch_id, batch_no,
                transaction_type, qty_delta, balance_after, patient_id, patient_name, prescriber_name,
                prescription_no, dispensed_by_staff_id, dispensed_by_staff_name, verified_by_pharmacist,
                ref_id, notes, idempotency_key, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DISPENSE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('phctrl'),
              businessId,
              branchId,
              genCode('CTRL'),
              dispenseDate,
              med.id,
              line.batch_id,
              line.batch_no,
              -line.qty,
              balAfter,
              record.patient_id,
              record.patient_name,
              rxRow?.prescriber_name || null,
              rxRow?.rx_no || null,
              record.dispensed_by_staff_id,
              record.dispensed_by_staff_name,
              record.pharmacist_confirm_by || record.dispensed_by_staff_name,
              record.id,
              `Dispensed ${record.dispense_no} (${line.qty} units)`,
              `${scopedIdem}:ctrl:${idx}`,
              nowIso
            )
          );
        }
      });

      // Update Prescription dispensed qty & refill counter
      if (rxRow) {
        const qtyByMed = new Map<string, number>();
        for (const l of lines) {
          qtyByMed.set(l.medicine_id, (qtyByMed.get(l.medicine_id) || 0) + l.qty);
        }
        for (const [medId, addQty] of qtyByMed.entries()) {
          stmts.push(
            ctx.env.DB.prepare(
              `UPDATE pharmacy_prescription_items
               SET dispensed_qty = dispensed_qty + ?, updated_at = ?
               WHERE prescription_id = ? AND business_id = ? AND branch_id = ? AND medicine_id = ?`
            ).bind(addQty, nowIso, rxRow.id, businessId, branchId, medId)
          );
        }
        const nextStatus =
          isRefill && rxRow.refills_used + 1 >= rxRow.max_refills
            ? 'COMPLETED'
            : rxRow.max_refills > 0
              ? 'PARTIAL'
              : 'COMPLETED';
        stmts.push(
          ctx.env.DB.prepare(
            `UPDATE pharmacy_prescriptions
             SET refills_used = ?, next_refill_date = COALESCE(?, next_refill_date), status = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(
            refillNumber,
            cleanText(body.next_refill_date, 20) || null,
            nextStatus,
            nowIso,
            rxRow.id,
            businessId,
            branchId
          )
        );
      }

      if (journalId) {
        const journalInput = buildPharmacyDispenseJournal({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          entry_date: dispenseDate,
          dispense_id: record.id,
          dispense_no: record.dispense_no,
          patient_name: record.patient_name,
          subtotal_minor: record.subtotal_minor,
          tax_minor: record.tax_minor,
          total_minor: record.total_minor,
          cogs_minor: record.cogs_minor,
          payment_method: record.payment_method,
          created_by: actorUid,
        });
        if (journalInput) {
          const jRes = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `${scopedIdem}:j`
          );
          stmts.push(...jRes.statements);
        }
      }

      await appendAuditEventD1(ctx.env.DB, {
        businessId,
        branchId,
        eventType: 'pharmacy.dispense',
        entityType: 'pharmacy_dispense_records',
        entityId: record.id,
        actorUid,
        actorRole: biz.role,
        payload: {
          dispense_no: record.dispense_no,
          dispensed_by_staff_name: record.dispensed_by_staff_name,
          warnings_count: warningResult.warnings.length,
          pharmacist_confirmed: Boolean(record.pharmacist_confirmed),
          total_minor: record.total_minor,
        },
        createdAt: nowIso,
      });

      const resp = {
        ok: true,
        dispense: record,
        warnings: warningResult.warnings,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_dispense_records',
          record.id,
          resp,
          nowIso
        )
      );
      await runBatches(ctx.env.DB, stmts);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/cold-chain', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'inventory.adjust');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as {
        storage_unit_name?: string;
        recorded_at?: string;
        temperature_c_x10?: number;
        temperature_c?: number;
        quarantine_affected_on_excursion?: boolean;
        notes?: string;
      };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey('cold-chain', branchId, idempotencyKey);

      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const storageUnit = cleanText(body.storage_unit_name, 100) || 'Vaccine & Insulin Fridge 1';
      const tempX10 =
        body.temperature_c_x10 !== undefined
          ? Math.round(Number(body.temperature_c_x10))
          : Math.round(Number(body.temperature_c ?? 5) * 10);
      const recordedAt = cleanText(body.recorded_at, 40) || new Date().toISOString();
      const { resolvedPolicy } = await loadPoliciesAndResolve(
        ctx.env.DB,
        businessId,
        branchId,
        recordedAt.slice(0, 10)
      );

      const evalRes = evaluateColdChainReading({
        temperature_c_x10: tempX10,
        min_threshold_c_x10: resolvedPolicy.cold_chain_min_temp_c_x10,
        max_threshold_c_x10: resolvedPolicy.cold_chain_max_temp_c_x10,
      });

      const coldBatchesRes = await ctx.env.DB.prepare(
        `SELECT id FROM pharmacy_batches
         WHERE business_id = ? AND branch_id = ? AND storage_condition = 'COLD_CHAIN_2_8C'
           AND remaining_qty > 0 AND status IN ('ACTIVE', 'NEAR_EXPIRY')
         LIMIT 100`
      )
        .bind(businessId, branchId)
        .all<{ id: string }>();
      const affectedBatchIds = evalRes.out_of_range
        ? (coldBatchesRes.results || []).map((b) => b.id)
        : [];

      const nowIso = new Date().toISOString();
      const log: PharmacyColdChainLogRecord = {
        id: nextId('phmcc'),
        business_id: businessId,
        branch_id: branchId,
        storage_unit_name: storageUnit,
        recorded_at: recordedAt,
        temperature_c_x10: tempX10,
        min_threshold_c_x10: resolvedPolicy.cold_chain_min_temp_c_x10,
        max_threshold_c_x10: resolvedPolicy.cold_chain_max_temp_c_x10,
        out_of_range: evalRes.out_of_range ? 1 : 0,
        alert_acknowledged: 0,
        acknowledged_by: null,
        acknowledged_at: null,
        corrective_action: null,
        affected_batch_ids_json: JSON.stringify(affectedBatchIds),
        recorded_by_staff_id: biz.staff_id || actorUid,
        recorded_by_name: biz.username || actorUid,
        notes: cleanText(body.notes, 300) || evalRes.alert_summary,
        created_at: nowIso,
      };

      const stmts: D1Statement[] = [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_cold_chain_logs (
            id, business_id, branch_id, storage_unit_name, recorded_at,
            temperature_c_x10, min_threshold_c_x10, max_threshold_c_x10,
            out_of_range, alert_acknowledged, acknowledged_by, acknowledged_at,
            corrective_action, affected_batch_ids_json, recorded_by_staff_id,
            recorded_by_name, notes, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?)`
        ).bind(
          log.id,
          log.business_id,
          log.branch_id,
          log.storage_unit_name,
          log.recorded_at,
          log.temperature_c_x10,
          log.min_threshold_c_x10,
          log.max_threshold_c_x10,
          log.out_of_range,
          log.affected_batch_ids_json,
          log.recorded_by_staff_id,
          log.recorded_by_name,
          log.notes,
          scopedIdem,
          log.created_at
        ),
      ];

      if (evalRes.out_of_range && body.quarantine_affected_on_excursion) {
        for (const bId of affectedBatchIds) {
          stmts.push(
            ctx.env.DB.prepare(
              `UPDATE pharmacy_batches
               SET status = 'QUARANTINED', updated_at = ?
               WHERE id = ? AND business_id = ? AND branch_id = ? AND status != 'RECALLED'`
            ).bind(nowIso, bId, businessId, branchId)
          );
        }
      }

      const resp = {
        ok: true,
        log,
        alert_summary: evalRes.alert_summary,
        affected_batch_ids: affectedBatchIds,
      };
      stmts.push(
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_cold_chain_logs',
          log.id,
          resp,
          nowIso
        )
      );
      await runBatches(ctx.env.DB, stmts);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/cold-chain/:id/ack', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'inventory.adjust');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const logId = cleanText(ctx.params.id, 64);
      if (!logId) {
        throw new GuardError(400, 'COLD_CHAIN_LOG_ID_REQUIRED', 'Cold-chain log ID is required.');
      }
      const body = (await readJsonBody(ctx.request)) as { corrective_action?: string };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey(`cold-chain-ack:${logId}`, branchId, idempotencyKey);

      const nowIso = new Date().toISOString();
      const action = cleanText(body.corrective_action, 300) || 'Verified cold chain and checked stock.';
      const log = await ctx.env.DB.prepare(
        'SELECT id FROM pharmacy_cold_chain_logs WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
      ).bind(logId, businessId, branchId).first<{ id: string }>();
      if (!log) {
        throw new GuardError(404, 'COLD_CHAIN_LOG_NOT_FOUND', 'Cold-chain log not found.');
      }
      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const ackBy = biz.username || actorUid;

      const resp = {
        ok: true,
        log_id: logId,
        alert_acknowledged: 1,
        acknowledged_by: ackBy,
        corrective_action: action,
      };

      await runBatches(ctx.env.DB, [
        ctx.env.DB.prepare(
          `UPDATE pharmacy_cold_chain_logs
           SET alert_acknowledged = 1, acknowledged_by = ?, acknowledged_at = ?, corrective_action = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(ackBy, nowIso, action, logId, businessId, branchId),
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_cold_chain_logs',
          logId,
          resp,
          nowIso
        ),
      ]);

      return jsonResponse(resp);
    });

    router.post('/api/v2/pharmacy/recalls', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'inventory.adjust');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const body = (await readJsonBody(ctx.request)) as {
        batch_id?: string;
        recall_reason?: string;
        recall_source?: string;
        recall_date?: string;
        notes?: string;
      };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      
      const batchId = cleanText(body.batch_id, 64);
      const scopedIdem = scopePharmacyIdempotencyKey(`recall-create:${batchId || 'missing'}`, branchId, idempotencyKey);
      const reason = cleanText(body.recall_reason, 300);
      if (!batchId || !reason) {
        throw new GuardError(400, 'RECALL_FIELDS_REQUIRED', 'batch_id and recall_reason are required.');
      }

      const batch = await ctx.env.DB.prepare(
        'SELECT * FROM pharmacy_batches WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
      )
        .bind(batchId, businessId, branchId)
        .first<PharmacyBatchRecord>();
      if (!batch) {
        throw new GuardError(404, 'BATCH_NOT_FOUND', 'Batch not found.');
      }
      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);


      const linesRes = await ctx.env.DB.prepare(
        `SELECT dl.id AS line_id, dl.dispense_id, dl.qty,
                dr.patient_id, dr.patient_name, dr.patient_phone
         FROM pharmacy_dispense_lines dl
         JOIN pharmacy_dispense_records dr
           ON dr.id = dl.dispense_id AND dr.business_id = dl.business_id AND dr.branch_id = dl.branch_id
         WHERE dl.business_id = ? AND dl.branch_id = ? AND dl.batch_id = ?
         ORDER BY dl.created_at DESC
         LIMIT 250`
      )
        .bind(businessId, branchId, batch.id)
        .all<{
          line_id: string;
          dispense_id: string;
          qty: number;
          patient_id: string | null;
          patient_name: string;
          patient_phone: string | null;
        }>();

      const affectedLines = linesRes.results || [];
      const affectedQty = affectedLines.reduce((s, r) => s + Math.max(0, Number(r.qty || 0)), 0);
      const nowIso = new Date().toISOString();
      const recallId = nextId('phmrec');
      const recallNo = genCode('PREC');

      const notifications: PharmacyRecallNotificationRecord[] = affectedLines.map((ln) => ({
        id: nextId('phmrnf'),
        business_id: businessId,
        branch_id: branchId,
        recall_id: recallId,
        dispense_id: ln.dispense_id,
        dispense_line_id: ln.line_id,
        patient_id: ln.patient_id,
        patient_name: ln.patient_name,
        patient_phone: ln.patient_phone,
        qty_dispensed: Number(ln.qty || 0),
        returned_qty: 0,
        refund_minor: 0,
        status: 'PENDING',
        return_journal_id: null,
        notes: null,
        updated_at: nowIso,
      }));

      const recall: PharmacyRecallRecord = {
        id: recallId,
        business_id: businessId,
        branch_id: branchId,
        recall_no: recallNo,
        batch_id: batch.id,
        medicine_id: batch.medicine_id,
        batch_no: batch.batch_no,
        recall_date: cleanText(body.recall_date, 20) || todayIsoDate(),
        recall_source: cleanText(body.recall_source, 80) || 'SUPPLIER_NOTICE',
        recall_reason: reason,
        affected_patients_count: notifications.length,
        affected_qty: affectedQty,
        status: 'ACTIVE',
        notes: cleanText(body.notes, 300) || null,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        ctx.env.DB.prepare(
          `INSERT INTO pharmacy_recalls (
            id, business_id, branch_id, recall_no, batch_id, medicine_id, batch_no,
            recall_date, recall_source, recall_reason, affected_patients_count,
            affected_qty, status, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
        ).bind(
          recall.id,
          recall.business_id,
          recall.branch_id,
          recall.recall_no,
          recall.batch_id,
          recall.medicine_id,
          recall.batch_no,
          recall.recall_date,
          recall.recall_source,
          recall.recall_reason,
          recall.affected_patients_count,
          recall.affected_qty,
          recall.notes,
          scopedIdem,
          recall.created_by,
          recall.created_at,
          recall.updated_at
        ),
        ctx.env.DB.prepare(
          `UPDATE pharmacy_batches
           SET status = 'RECALLED', recall_id = ?, updated_at = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(recall.id, nowIso, batch.id, businessId, branchId),
        ...notifications.map((n) =>
          ctx.env.DB.prepare(
            `INSERT INTO pharmacy_recall_notifications (
              id, business_id, branch_id, recall_id, dispense_id, dispense_line_id,
              patient_id, patient_name, patient_phone, qty_dispensed, returned_qty,
              refund_minor, status, return_journal_id, notes, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'PENDING', NULL, NULL, ?)`
          ).bind(
            n.id,
            n.business_id,
            n.branch_id,
            n.recall_id,
            n.dispense_id,
            n.dispense_line_id,
            n.patient_id,
            n.patient_name,
            n.patient_phone,
            n.qty_dispensed,
            n.updated_at
          )
        ),
      ];

      const resp = {
        ok: true,
        recall,
        affected_notifications: notifications,
        batch_status: 'RECALLED' as PharmacyBatchStatus,
      };
      stmts.push(
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_recalls',
          recall.id,
          resp,
          nowIso
        )
      );
      await runBatches(ctx.env.DB, stmts);

      return jsonResponse(resp, 201);
    });

    router.post('/api/v2/pharmacy/recalls/:id/notifications/:notifId', async (ctx) => {
      const biz = await requireBusiness(ctx.request, ctx.env);
      requirePermission(biz, 'inventory.adjust');
      const businessId = resolveBusinessId(biz, ctx.url);
      const branchId = resolveBranchId(biz, ctx.url.searchParams.get('branch_id'));
      const actorUid = effectiveActorUid(biz);
      const recallId = cleanText(ctx.params.id, 64);
      const notifId = cleanText(ctx.params.notifId, 64);
      const body = (await readJsonBody(ctx.request)) as {
        status?: PharmacyRecallNotifStatus;
        returned_qty?: number;
        refund_minor?: number;
        refund_method?: PharmacyDispensePaymentMethod;
        refund_date?: string;
        resolve_recall?: boolean;
        notes?: string;
      };
      const idempotencyKey = requireIdempotencyKey(ctx.request, body);
      const scopedIdem = scopePharmacyIdempotencyKey(`recall-notification:${recallId}:${notifId}`, branchId, idempotencyKey);

      const [recall, notif] = await Promise.all([
        ctx.env.DB.prepare(
          'SELECT * FROM pharmacy_recalls WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
        )
          .bind(recallId, businessId, branchId)
          .first<PharmacyRecallRecord>(),
        ctx.env.DB.prepare(
          'SELECT * FROM pharmacy_recall_notifications WHERE id = ? AND recall_id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
        )
          .bind(notifId, recallId, businessId, branchId)
          .first<PharmacyRecallNotificationRecord>(),
      ]);

      if (!recall || !notif) {
        throw new GuardError(404, 'RECALL_NOTIF_NOT_FOUND', 'Recall notification not found.');
      }
      const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);


      const nextStatus = VALID_RECALL_NOTIF_STATUS.has(body.status as PharmacyRecallNotifStatus)
        ? (body.status as PharmacyRecallNotifStatus)
        : 'CONTACTED';
      const returnedQty = Math.min(
        notif.qty_dispensed,
        Math.max(0, Math.trunc(Number(body.returned_qty ?? notif.returned_qty ?? 0)))
      );
      const refundMinor = Math.max(0, Math.round(Number(body.refund_minor ?? 0)));
      const refundMethod = VALID_DISPENSE_METHODS.has(
        body.refund_method as PharmacyDispensePaymentMethod
      )
        ? (body.refund_method as PharmacyDispensePaymentMethod)
        : 'mpesa';
      const refundDate = cleanText(body.refund_date, 20) || todayIsoDate();
      const nowIso = new Date().toISOString();

      let returnJournalId: string | null = notif.return_journal_id;
      const stmts: D1Statement[] = [];

      if (refundMinor > 0 && !notif.return_journal_id) {
        returnJournalId = makeJournalId('phmret');
        const journalInput = buildPharmacyRecallReturnJournal({
          journal_id: returnJournalId,
          business_id: businessId,
          branch_id: branchId,
          entry_date: refundDate,
          notification_id: notif.id,
          recall_no: recall.recall_no,
          batch_id: recall.batch_id,
          batch_no: recall.batch_no,
          patient_name: notif.patient_name,
          refund_net_minor: refundMinor,
          refund_tax_minor: 0,
          refund_total_minor: refundMinor,
          refund_method: refundMethod,
          created_by: actorUid,
        });
        if (journalInput) {
          const jRes = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `${scopedIdem}:j`
          );
          stmts.push(...jRes.statements);
        }
      }

      stmts.push(
        ctx.env.DB.prepare(
          `UPDATE pharmacy_recall_notifications
           SET status = ?, returned_qty = ?, refund_minor = ?,
               return_journal_id = ?, notes = ?, updated_at = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(
          nextStatus,
          returnedQty,
          refundMinor,
          returnJournalId,
          cleanText(body.notes, 300) || notif.notes,
          nowIso,
          notif.id,
          businessId,
          branchId
        )
      );

      if (body.resolve_recall) {
        stmts.push(
          ctx.env.DB.prepare(
            `UPDATE pharmacy_recalls SET status = 'RESOLVED', updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(nowIso, recall.id, businessId, branchId)
        );
      }

      const resp = {
        ok: true,
        notification_id: notif.id,
        status: nextStatus,
        returned_qty: returnedQty,
        refund_minor: refundMinor,
        return_journal_id: returnJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(
          ctx.env.DB,
          businessId,
          scopedIdem,
          'pharmacy_recall_notifications',
          notif.id,
          resp,
          nowIso
        )
      );
      await runBatches(ctx.env.DB, stmts);

      return jsonResponse(resp);
    });
  },
};
