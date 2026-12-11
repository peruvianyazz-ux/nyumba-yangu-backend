import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  PharmacyBatchRecord,
  PharmacyBatchStatus,
  PharmacyBatchWriteoffRecord,
  PharmacyCashMethod,
  PharmacyColdChainLogRecord,
  PharmacyDispenseLineRecord,
  PharmacyDispensePaymentMethod,
  PharmacyDispenseRecord,
  PharmacyDispenseSchedule,
  PharmacyDispenseWarning,
  PharmacyDrugInteractionRecord,
  PharmacyExpiryOrCredentialAlert,
  PharmacyIntakePaymentMethod,
  PharmacyInteractionSeverity,
  PharmacyLicenceRecord,
  PharmacyMedicineRecord,
  PharmacyPatientRecord,
  PharmacyPolicyRuleKey,
  PharmacyPolicyRuleRecord,
  PharmacyPractitionerRecord,
  PharmacyPrescriptionRecord,
  PharmacyRecallNotificationRecord,
  PharmacyRecallRecord,
  PharmacyReportsSummary,
  PharmacyVerificationStatus,
  ResolvedPharmacyPolicy,
} from './types.ts';

export class PharmacyDomainError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function minorToKesDisplay(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function diffDaysIso(earlierIso: string, laterIso: string): number {
  const a = Date.parse(`${earlierIso.slice(0, 10)}T00:00:00.000Z`);
  const b = Date.parse(`${laterIso.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function toPostingJournalInput(
  entry: JournalEntryRecord,
  sourceType: ErpJournalSourceType
): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id,
    entry_date: entry.entry_date,
    source_type: sourceType,
    source_id: entry.source_id || '',
    memo: entry.memo,
    currency: entry.currency,
    created_by: entry.created_by,
    lines: (entry.lines || []).map((l) => ({
      account_code: l.account_code,
      debit_minor: Math.round(Number(l.debit_kes || 0) * 100),
      credit_minor: Math.round(Number(l.credit_kes || 0) * 100),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  };
}

export function pharmacyCashAccountCode(method: PharmacyCashMethod): string {
  if (method === 'cash') return '1010';
  if (method === 'mpesa') return '1020';
  return '1030';
}

const DEFAULT_POLICY_STATUSES: Record<PharmacyPolicyRuleKey, PharmacyVerificationStatus> = {
  PHARMACY_DISPENSE_VAT_RATE_BPS: 'NEEDS_VERIFICATION',
  PHARMACY_DISPENSE_VAT_TAX_TY_CD: 'NEEDS_VERIFICATION',
  PHARMACY_NEAR_EXPIRY_ALERT_DAYS: 'NEEDS_VERIFICATION',
  PHARMACY_COLD_CHAIN_MIN_TEMP_C_X10: 'NEEDS_VERIFICATION',
  PHARMACY_COLD_CHAIN_MAX_TEMP_C_X10: 'NEEDS_VERIFICATION',
  PHARMACY_LICENCE_EXPIRY_ALERT_DAYS: 'NEEDS_VERIFICATION',
  PHARMACY_REQUIRE_PHARMACIST_FOR_RX: 'NEEDS_VERIFICATION',
  PHARMACY_REQUIRE_PHARMACIST_FOR_CONTROLLED: 'NEEDS_VERIFICATION',
  PHARMACY_ALLOW_CASHIER_OTC_ONLY: 'NEEDS_VERIFICATION',
  PHARMACY_REQUIRE_PRESCRIPTION_FOR_RX: 'NEEDS_VERIFICATION',
  PHARMACY_ENFORCE_FEFO_AT_CHECKOUT: 'NEEDS_VERIFICATION',
};

export function resolveEffectivePharmacyPolicy(
  rules: readonly PharmacyPolicyRuleRecord[],
  businessId: string,
  branchId = 'main',
  asOfDate = new Date().toISOString().slice(0, 10)
): ResolvedPharmacyPolicy {
  const cleanDate = asOfDate.slice(0, 10);
  const statuses: Record<PharmacyPolicyRuleKey, PharmacyVerificationStatus> = {
    ...DEFAULT_POLICY_STATUSES,
  };

  const pick = (key: PharmacyPolicyRuleKey): PharmacyPolicyRuleRecord | null => {
    const candidates = rules
      .filter((r) => {
        if (!r || Number(r.active ?? 1) === 0) return false;
        if (r.rule_key !== key) return false;
        if (r.business_id !== businessId) return false;
        if (r.branch_id !== branchId && r.branch_id !== 'main') return false;
        if (r.effective_from > cleanDate) return false;
        if (r.effective_to && r.effective_to < cleanDate) return false;
        return true;
      })
      .sort((a, b) => {
        const branchBiasA = a.branch_id === branchId ? 1 : 0;
        const branchBiasB = b.branch_id === branchId ? 1 : 0;
        if (branchBiasA !== branchBiasB) return branchBiasB - branchBiasA;
        if (a.effective_from !== b.effective_from) {
          return b.effective_from.localeCompare(a.effective_from);
        }
        return b.updated_at.localeCompare(a.updated_at);
      });
    return candidates[0] || null;
  };

  const intVal = (key: PharmacyPolicyRuleKey, fallback: number): number => {
    const row = pick(key);
    if (row) {
      statuses[key] = row.verification_status;
      return Math.trunc(Number(row.value_int || 0));
    }
    return fallback;
  };

  const textVal = (key: PharmacyPolicyRuleKey, fallback: string): string => {
    const row = pick(key);
    if (row) {
      statuses[key] = row.verification_status;
      return (row.text_value || fallback).trim() || fallback;
    }
    return fallback;
  };

  return {
    as_of_date: cleanDate,
    dispense_vat_rate_bps: Math.max(0, intVal('PHARMACY_DISPENSE_VAT_RATE_BPS', 0)),
    dispense_vat_tax_ty_cd: textVal('PHARMACY_DISPENSE_VAT_TAX_TY_CD', 'E'),
    near_expiry_alert_days: Math.max(1, intVal('PHARMACY_NEAR_EXPIRY_ALERT_DAYS', 60)),
    cold_chain_min_temp_c_x10: intVal('PHARMACY_COLD_CHAIN_MIN_TEMP_C_X10', 20),
    cold_chain_max_temp_c_x10: intVal('PHARMACY_COLD_CHAIN_MAX_TEMP_C_X10', 80),
    licence_expiry_alert_days: Math.max(1, intVal('PHARMACY_LICENCE_EXPIRY_ALERT_DAYS', 30)),
    require_pharmacist_for_rx: intVal('PHARMACY_REQUIRE_PHARMACIST_FOR_RX', 1) !== 0,
    require_pharmacist_for_controlled:
      intVal('PHARMACY_REQUIRE_PHARMACIST_FOR_CONTROLLED', 1) !== 0,
    allow_cashier_otc_only: intVal('PHARMACY_ALLOW_CASHIER_OTC_ONLY', 1) !== 0,
    require_prescription_for_rx: intVal('PHARMACY_REQUIRE_PRESCRIPTION_FOR_RX', 1) !== 0,
    enforce_fefo_at_checkout: intVal('PHARMACY_ENFORCE_FEFO_AT_CHECKOUT', 1) !== 0,
    rule_statuses: statuses,
  };
}

export function evaluatePharmacyBatchStatus(opts: {
  batch: Pick<PharmacyBatchRecord, 'expiry_date' | 'remaining_qty' | 'status' | 'recall_id'>;
  as_of_date: string;
  near_expiry_alert_days: number;
}): PharmacyBatchStatus {
  if (opts.batch.status === 'RECALLED' || opts.batch.recall_id) return 'RECALLED';
  if (opts.batch.status === 'QUARANTINED') return 'QUARANTINED';
  if (Number(opts.batch.remaining_qty || 0) <= 0) return 'EXHAUSTED';
  const daysLeft = diffDaysIso(opts.as_of_date, opts.batch.expiry_date);
  if (daysLeft < 0) return 'EXPIRED';
  if (daysLeft <= Math.max(1, opts.near_expiry_alert_days)) return 'NEAR_EXPIRY';
  return 'ACTIVE';
}

export interface FefoAllocationSlice {
  batch: PharmacyBatchRecord;
  qty: number;
}

export function allocateFefoBatches(opts: {
  medicine: PharmacyMedicineRecord;
  batches: readonly PharmacyBatchRecord[];
  requested_qty: number;
  as_of_date: string;
  near_expiry_alert_days: number;
  enforce_fefo: boolean;
  preferred_batch_id?: string | null;
}): FefoAllocationSlice[] {
  const reqQty = Math.trunc(Number(opts.requested_qty || 0));
  if (reqQty <= 0) {
    throw new PharmacyDomainError(400, 'INVALID_QTY', 'Dispense quantity must be a positive integer.');
  }

  const medBatches = opts.batches.filter((b) => b.medicine_id === opts.medicine.id);
  if (medBatches.length === 0) {
    throw new PharmacyDomainError(
      400,
      'NO_BATCH_STOCK',
      `No batches received for ${opts.medicine.brand_name} (${opts.medicine.generic_name}).`
    );
  }

  if (opts.preferred_batch_id) {
    const chosen = medBatches.find((b) => b.id === opts.preferred_batch_id);
    if (!chosen) {
      throw new PharmacyDomainError(404, 'BATCH_NOT_FOUND', 'Selected batch does not belong to this medicine.');
    }
    const chosenStatus = evaluatePharmacyBatchStatus({
      batch: chosen,
      as_of_date: opts.as_of_date,
      near_expiry_alert_days: opts.near_expiry_alert_days,
    });
    if (chosenStatus === 'RECALLED') {
      throw new PharmacyDomainError(409, 'BATCH_RECALLED', `Batch ${chosen.batch_no} is RECALLED and blocked.`);
    }
    if (chosenStatus === 'QUARANTINED') {
      throw new PharmacyDomainError(409, 'BATCH_QUARANTINED', `Batch ${chosen.batch_no} is QUARANTINED and blocked.`);
    }
    if (chosenStatus === 'EXPIRED') {
      throw new PharmacyDomainError(409, 'BATCH_EXPIRED', `Batch ${chosen.batch_no} expired on ${chosen.expiry_date}.`);
    }
    if (chosenStatus === 'EXHAUSTED' || chosen.remaining_qty <= 0) {
      throw new PharmacyDomainError(409, 'BATCH_EXHAUSTED', `Batch ${chosen.batch_no} has zero remaining stock.`);
    }
  }

  const eligible = medBatches
    .map((batch) => ({
      batch,
      computedStatus: evaluatePharmacyBatchStatus({
        batch,
        as_of_date: opts.as_of_date,
        near_expiry_alert_days: opts.near_expiry_alert_days,
      }),
    }))
    .filter((entry) => entry.computedStatus === 'ACTIVE' || entry.computedStatus === 'NEAR_EXPIRY')
    .sort((a, b) => {
      if (a.batch.expiry_date !== b.batch.expiry_date) {
        return a.batch.expiry_date.localeCompare(b.batch.expiry_date);
      }
      if (a.batch.received_date !== b.batch.received_date) {
        return a.batch.received_date.localeCompare(b.batch.received_date);
      }
      return a.batch.id.localeCompare(b.batch.id);
    });

  if (eligible.length === 0) {
    const hasRecalled = medBatches.some((b) => b.status === 'RECALLED' || Boolean(b.recall_id));
    if (hasRecalled) {
      throw new PharmacyDomainError(
        409,
        'BATCH_RECALLED',
        `All remaining batches of ${opts.medicine.brand_name} are recalled or blocked.`
      );
    }
    throw new PharmacyDomainError(
      409,
      'NO_DISPENSABLE_BATCH',
      `No active unexpired stock available for ${opts.medicine.brand_name} (${opts.medicine.generic_name}).`
    );
  }

  const earliestBatch = eligible[0].batch;
  if (opts.enforce_fefo && opts.preferred_batch_id && opts.preferred_batch_id !== earliestBatch.id) {
    const chosen = eligible.find((x) => x.batch.id === opts.preferred_batch_id)?.batch;
    if (chosen && chosen.expiry_date > earliestBatch.expiry_date) {
      throw new PharmacyDomainError(
        409,
        'FEFO_VIOLATION',
        `FEFO enforcement requires dispensing earliest-expiry batch ${earliestBatch.batch_no} (Exp ${earliestBatch.expiry_date}) before batch ${chosen.batch_no} (Exp ${chosen.expiry_date}).`
      );
    }
  }

  const totalAvail = eligible.reduce((s, x) => s + Math.max(0, x.batch.remaining_qty), 0);
  if (reqQty > totalAvail) {
    throw new PharmacyDomainError(
      409,
      'INSUFFICIENT_BATCH_STOCK',
      `Requested ${reqQty} of ${opts.medicine.brand_name} exceeds dispensable FEFO stock (${totalAvail}).`
    );
  }

  let remainingToAllocate = reqQty;
  const slices: FefoAllocationSlice[] = [];
  for (const { batch } of eligible) {
    if (remainingToAllocate <= 0) break;
    const take = Math.min(remainingToAllocate, Math.max(0, batch.remaining_qty));
    if (take > 0) {
      slices.push({ batch, qty: take });
      remainingToAllocate -= take;
    }
  }
  return slices;
}

export function normalizeMoleculeToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|kg|ml|l|iu|%|w\/v|w\/w)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function extractMoleculeTokens(medicine: Pick<PharmacyMedicineRecord, 'generic_name' | 'brand_name' | 'therapeutic_class'>): string[] {
  const parts = new Set<string>();
  const rawSources = [medicine.generic_name, medicine.brand_name];
  for (const src of rawSources) {
    if (!src) continue;
    const full = normalizeMoleculeToken(src);
    if (full) parts.add(full);
    for (const seg of src.split(/[\/+&,;()]+/)) {
      const norm = normalizeMoleculeToken(seg);
      if (norm && norm.length >= 3) parts.add(norm);
    }
  }
  if (medicine.therapeutic_class) {
    for (const seg of medicine.therapeutic_class.split(/[\/+,;]+/)) {
      const norm = normalizeMoleculeToken(seg);
      if (norm && norm.length >= 3) parts.add(norm);
    }
  }
  return Array.from(parts);
}

export function canonicalMoleculePair(a: string, b: string): [string, string] {
  const na = normalizeMoleculeToken(a);
  const nb = normalizeMoleculeToken(b);
  return na <= nb ? [na, nb] : [nb, na];
}

export interface ParsedInteractionCsvRow {
  molecule_a: string;
  molecule_b: string;
  severity: PharmacyInteractionSeverity;
  clinical_summary: string;
  management_note: string;
  source_reference: string;
}

export interface InteractionCsvParseResult {
  rows: ParsedInteractionCsvRow[];
  errors: string[];
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

const VALID_SEVERITIES = new Set<PharmacyInteractionSeverity>([
  'CONTRAINDICATED',
  'MAJOR',
  'MODERATE',
  'MINOR',
]);

export function parseDrugInteractionsCsv(csvText: string): InteractionCsvParseResult {
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { rows: [], errors: ['CSV input is empty.'] };
  }

  const firstCols = splitCsvLine(lines[0]).map((c) => c.toLowerCase().replace(/\s+/g, '_'));
  const hasHeader =
    firstCols.includes('molecule_a') ||
    firstCols.includes('drug_a') ||
    firstCols.includes('clinical_summary');

  const idx = {
    molecule_a: hasHeader ? Math.max(firstCols.indexOf('molecule_a'), firstCols.indexOf('drug_a')) : 0,
    molecule_b: hasHeader ? Math.max(firstCols.indexOf('molecule_b'), firstCols.indexOf('drug_b')) : 1,
    severity: hasHeader ? firstCols.indexOf('severity') : 2,
    clinical_summary: hasHeader
      ? Math.max(firstCols.indexOf('clinical_summary'), firstCols.indexOf('summary'), firstCols.indexOf('description'))
      : 3,
    management_note: hasHeader
      ? Math.max(firstCols.indexOf('management_note'), firstCols.indexOf('management'), firstCols.indexOf('action'))
      : 4,
    source_reference: hasHeader
      ? Math.max(firstCols.indexOf('source_reference'), firstCols.indexOf('source'), firstCols.indexOf('reference'))
      : 5,
  };

  const startRow = hasHeader ? 1 : 0;
  const rows: ParsedInteractionCsvRow[] = [];
  const errors: string[] = [];

  for (let i = startRow; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    const rawA = idx.molecule_a >= 0 ? cols[idx.molecule_a] || '' : '';
    const rawB = idx.molecule_b >= 0 ? cols[idx.molecule_b] || '' : '';
    const rawSev = (idx.severity >= 0 ? cols[idx.severity] || 'MODERATE' : 'MODERATE').toUpperCase();
    const summary = idx.clinical_summary >= 0 ? cols[idx.clinical_summary] || '' : '';
    const mgmt = idx.management_note >= 0 ? cols[idx.management_note] || '' : '';
    const source = idx.source_reference >= 0 ? cols[idx.source_reference] || '' : '';

    const [molA, molB] = canonicalMoleculePair(rawA, rawB);
    if (!molA || !molB) {
      errors.push(`Row ${i + 1}: missing molecule_a or molecule_b.`);
      continue;
    }
    if (molA === molB) {
      errors.push(`Row ${i + 1}: molecule_a and molecule_b cannot be identical (${molA}).`);
      continue;
    }
    if (!VALID_SEVERITIES.has(rawSev as PharmacyInteractionSeverity)) {
      errors.push(`Row ${i + 1}: invalid severity "${rawSev}" (use CONTRAINDICATED, MAJOR, MODERATE, MINOR).`);
      continue;
    }
    if (!summary.trim()) {
      errors.push(`Row ${i + 1}: missing clinical_summary.`);
      continue;
    }

    rows.push({
      molecule_a: molA,
      molecule_b: molB,
      severity: rawSev as PharmacyInteractionSeverity,
      clinical_summary: summary.trim(),
      management_note: mgmt.trim(),
      source_reference: source.trim(),
    });
  }

  return { rows, errors };
}

export function checkInteractionsAndAllergies(opts: {
  medicines: readonly PharmacyMedicineRecord[];
  patient: PharmacyPatientRecord | null;
  interactions: readonly PharmacyDrugInteractionRecord[];
}): {
  warnings: PharmacyDispenseWarning[];
  requires_pharmacist_confirmation: boolean;
} {
  const warnings: PharmacyDispenseWarning[] = [];

  // 1. Patient Allergy Check against allergens_csv + allergy_notes
  if (opts.patient) {
    const allergenTokens = new Set<string>();
    for (const part of `${opts.patient.allergens_csv || ''},${opts.patient.allergy_notes || ''}`.split(/[,;\n/|]+/)) {
      const clean = normalizeMoleculeToken(part);
      if (clean && clean.length >= 3) allergenTokens.add(clean);
    }

    if (allergenTokens.size > 0) {
      for (const med of opts.medicines) {
        const medTokens = extractMoleculeTokens(med);
        const matchedAllergens: string[] = [];
        for (const allergen of allergenTokens) {
          const hit = medTokens.some(
            (mt) => mt === allergen || mt.includes(allergen) || allergen.includes(mt)
          );
          if (hit) matchedAllergens.push(allergen);
        }
        if (matchedAllergens.length > 0) {
          warnings.push({
            warning_type: 'ALLERGY',
            severity: 'HIGH',
            title: `Allergy Alert: ${med.brand_name} (${med.generic_name})`,
            detail: `Patient "${opts.patient.full_name}" allergy record matches [${matchedAllergens.join(', ')}]. Notes: ${opts.patient.allergy_notes || opts.patient.allergens_csv}`,
            medicine_ids: [med.id],
          });
        }
      }
    }
  }

  // 2. Imported Drug-Drug Interaction Check (advisory only; table ships empty)
  if (opts.medicines.length >= 2 && opts.interactions.length > 0) {
    const seenPairs = new Set<string>();
    for (let i = 0; i < opts.medicines.length; i += 1) {
      for (let j = i + 1; j < opts.medicines.length; j += 1) {
        const med1 = opts.medicines[i];
        const med2 = opts.medicines[j];
        if (med1.id === med2.id) continue;
        const tokens1 = extractMoleculeTokens(med1);
        const tokens2 = extractMoleculeTokens(med2);

        for (const inter of opts.interactions) {
          const ia = normalizeMoleculeToken(inter.molecule_a);
          const ib = normalizeMoleculeToken(inter.molecule_b);
          const matchForward =
            tokens1.some((t) => t === ia || t.includes(ia)) &&
            tokens2.some((t) => t === ib || t.includes(ib));
          const matchReverse =
            tokens1.some((t) => t === ib || t.includes(ib)) &&
            tokens2.some((t) => t === ia || t.includes(ia));

          if (matchForward || matchReverse) {
            const pairKey = `${med1.id}::${med2.id}::${inter.id}`;
            if (seenPairs.has(pairKey)) continue;
            seenPairs.add(pairKey);
            warnings.push({
              warning_type: 'DRUG_INTERACTION',
              severity: inter.severity,
              title: `${inter.severity} Interaction: ${med1.generic_name} × ${med2.generic_name}`,
              detail: `${inter.clinical_summary}${inter.management_note ? ` · ${inter.management_note}` : ''}`,
              medicine_ids: [med1.id, med2.id],
              source_reference: inter.source_reference || undefined,
            });
          }
        }
      }
    }
  }

  return {
    warnings,
    requires_pharmacist_confirmation: warnings.length > 0,
  };
}

export function isPharmacistCapableRole(role: string): boolean {
  const norm = String(role || '').toLowerCase();
  return norm === 'pharmacist' || norm === 'owner' || norm === 'admin' || norm === 'manager';
}

export function isRxCapableRole(role: string): boolean {
  const norm = String(role || '').toLowerCase();
  return (
    norm === 'pharmacist' ||
    norm === 'pharm_tech' ||
    norm === 'owner' ||
    norm === 'admin' ||
    norm === 'manager'
  );
}

export function assertDispensePermissionsAndConfirmations(opts: {
  medicines: readonly PharmacyMedicineRecord[];
  actor_role: string;
  actor_practitioner?: PharmacyPractitionerRecord | null;
  confirming_practitioner?: PharmacyPractitionerRecord | null;
  pharmacist_confirmed: boolean;
  pharmacist_confirm_role?: string | null;
  warnings: readonly PharmacyDispenseWarning[];
  prescription: PharmacyPrescriptionRecord | null;
  is_refill: boolean;
  policy: ResolvedPharmacyPolicy;
  as_of_date: string;
}): void {
  const effectiveRole = opts.actor_practitioner?.role_code || opts.actor_role;

  // Validate practitioner credential isn't expired if linked
  if (
    opts.actor_practitioner &&
    opts.actor_practitioner.expiry_date &&
    diffDaysIso(opts.as_of_date, opts.actor_practitioner.expiry_date) < 0
  ) {
    const hasRestricted = opts.medicines.some((m) => m.dispense_schedule !== 'OTC');
    if (hasRestricted) {
      throw new PharmacyDomainError(
        403,
        'PRACTITIONER_CREDENTIAL_EXPIRED',
        `Practitioner credential for ${opts.actor_practitioner.staff_name} expired on ${opts.actor_practitioner.expiry_date} and cannot dispense scheduled medicines.`
      );
    }
  }

  const schedules = new Set<PharmacyDispenseSchedule>(opts.medicines.map((m) => m.dispense_schedule));
  const normRole = String(effectiveRole || '').toLowerCase();

  if (opts.policy.allow_cashier_otc_only && normRole === 'cashier') {
    for (const sched of schedules) {
      if (sched !== 'OTC') {
        throw new PharmacyDomainError(
          403,
          'RESTRICTED_SCHEDULE_ROLE_FORBIDDEN',
          `Role "cashier" may only dispense OTC items. Schedule "${sched}" requires pharmacist/credentialed staff.`
        );
      }
    }
  }

  if (normRole === 'accountant' || normRole === 'auditor') {
    throw new PharmacyDomainError(
      403,
      'DISPENSE_ROLE_FORBIDDEN',
      `Read-only role "${normRole}" cannot dispense medicines.`
    );
  }

  if (schedules.has('PHARMACY_ONLY') && !isRxCapableRole(normRole)) {
    throw new PharmacyDomainError(
      403,
      'PHARMACY_ONLY_ROLE_REQUIRED',
      `Pharmacy-only medicines require pharmacist, pharm_tech, manager, or owner role.`
    );
  }

  if (schedules.has('RX_ONLY') && opts.policy.require_pharmacist_for_rx && !isRxCapableRole(normRole)) {
    throw new PharmacyDomainError(
      403,
      'RX_ROLE_REQUIRED',
      `Prescription-only (RX_ONLY) medicines require pharmacist or credentialed dispensary staff.`
    );
  }

  if (
    schedules.has('CONTROLLED') &&
    opts.policy.require_pharmacist_for_controlled &&
    !isPharmacistCapableRole(normRole)
  ) {
    throw new PharmacyDomainError(
      403,
      'CONTROLLED_ROLE_REQUIRED',
      `Controlled medicines require an authorised pharmacist, manager, or owner.`
    );
  }

  if ((schedules.has('RX_ONLY') || schedules.has('CONTROLLED')) && opts.policy.require_prescription_for_rx) {
    if (!opts.prescription) {
      throw new PharmacyDomainError(
        400,
        'PRESCRIPTION_REQUIRED',
        'A valid prescription record is required to dispense RX_ONLY or CONTROLLED medicines.'
      );
    }
    if (opts.prescription.status === 'CANCELLED' || opts.prescription.status === 'EXPIRED') {
      throw new PharmacyDomainError(
        409,
        'PRESCRIPTION_NOT_ACTIVE',
        `Prescription ${opts.prescription.rx_no} is ${opts.prescription.status}.`
      );
    }
    if (
      opts.prescription.expiry_date &&
      diffDaysIso(opts.as_of_date, opts.prescription.expiry_date) < 0
    ) {
      throw new PharmacyDomainError(
        409,
        'PRESCRIPTION_EXPIRED',
        `Prescription ${opts.prescription.rx_no} expired on ${opts.prescription.expiry_date}.`
      );
    }
    if (opts.is_refill) {
      if (opts.prescription.refills_used >= opts.prescription.max_refills) {
        throw new PharmacyDomainError(
          409,
          'NO_REFILLS_REMAINING',
          `Prescription ${opts.prescription.rx_no} has no refills remaining (${opts.prescription.refills_used}/${opts.prescription.max_refills}).`
        );
      }
      if (
        opts.prescription.next_refill_date &&
        opts.as_of_date < opts.prescription.next_refill_date
      ) {
        throw new PharmacyDomainError(
          409,
          'REFILL_TOO_EARLY',
          `Next refill for ${opts.prescription.rx_no} is eligible from ${opts.prescription.next_refill_date}.`
        );
      }
    }
  }

  if (opts.warnings.length > 0) {
    if (!opts.pharmacist_confirmed) {
      throw new PharmacyDomainError(
        409,
        'PHARMACIST_CONFIRMATION_REQUIRED',
        'Allergy or drug-interaction warnings are present. Explicit pharmacist confirmation is required before dispensing.'
      );
    }
    const confirmRole =
      opts.confirming_practitioner?.role_code || opts.pharmacist_confirm_role || normRole;
    if (!isPharmacistCapableRole(confirmRole)) {
      throw new PharmacyDomainError(
        403,
        'PHARMACIST_CONFIRMATION_ROLE_INVALID',
        'Only a registered pharmacist, manager, or owner can confirm allergy/interaction warnings.'
      );
    }
    if (
      opts.confirming_practitioner?.expiry_date &&
      diffDaysIso(opts.as_of_date, opts.confirming_practitioner.expiry_date) < 0
    ) {
      throw new PharmacyDomainError(
        403,
        'CONFIRMING_PHARMACIST_LICENCE_EXPIRED',
        `Confirming pharmacist credential expired on ${opts.confirming_practitioner.expiry_date}.`
      );
    }
  }
}

export function evaluateColdChainReading(opts: {
  temperature_c_x10: number;
  min_threshold_c_x10: number;
  max_threshold_c_x10: number;
}): { out_of_range: boolean; alert_summary: string | null } {
  const temp = Math.round(opts.temperature_c_x10);
  const minT = Math.round(opts.min_threshold_c_x10);
  const maxT = Math.round(opts.max_threshold_c_x10);
  if (temp < minT) {
    return {
      out_of_range: true,
      alert_summary: `LOW TEMP ALERT: ${(temp / 10).toFixed(1)}°C is below minimum ${(minT / 10).toFixed(1)}°C`,
    };
  }
  if (temp > maxT) {
    return {
      out_of_range: true,
      alert_summary: `HIGH TEMP EXCURSION: ${(temp / 10).toFixed(1)}°C exceeds maximum ${(maxT / 10).toFixed(1)}°C`,
    };
  }
  return { out_of_range: false, alert_summary: null };
}

export function evaluateCredentialAndLicenceAlerts(opts: {
  licences: readonly PharmacyLicenceRecord[];
  practitioners: readonly PharmacyPractitionerRecord[];
  as_of_date: string;
  alert_lead_days: number;
}): PharmacyExpiryOrCredentialAlert[] {
  const alerts: PharmacyExpiryOrCredentialAlert[] = [];

  for (const lic of opts.licences) {
    if (Number(lic.active ?? 1) === 0) continue;
    const days = lic.expiry_date ? diffDaysIso(opts.as_of_date, lic.expiry_date) : null;
    if (!lic.licence_no.trim()) {
      alerts.push({
        id: lic.id,
        category: 'LICENCE',
        label: lic.licence_type,
        holder_or_authority: lic.authority_name || lic.holder_name || 'Premises Licence',
        licence_no: '',
        expiry_date: lic.expiry_date,
        days_remaining: days,
        alert_level: 'MISSING_NUMBER',
        verification_status: lic.verification_status,
      });
    } else if (days !== null && days < 0) {
      alerts.push({
        id: lic.id,
        category: 'LICENCE',
        label: lic.licence_type,
        holder_or_authority: lic.authority_name || lic.holder_name || 'Premises Licence',
        licence_no: lic.licence_no,
        expiry_date: lic.expiry_date,
        days_remaining: days,
        alert_level: 'EXPIRED',
        verification_status: lic.verification_status,
      });
    } else if (days !== null && days <= opts.alert_lead_days) {
      alerts.push({
        id: lic.id,
        category: 'LICENCE',
        label: lic.licence_type,
        holder_or_authority: lic.authority_name || lic.holder_name || 'Premises Licence',
        licence_no: lic.licence_no,
        expiry_date: lic.expiry_date,
        days_remaining: days,
        alert_level: 'EXPIRING_SOON',
        verification_status: lic.verification_status,
      });
    } else if (lic.verification_status === 'NEEDS_VERIFICATION') {
      alerts.push({
        id: lic.id,
        category: 'LICENCE',
        label: lic.licence_type,
        holder_or_authority: lic.authority_name || lic.holder_name || 'Premises Licence',
        licence_no: lic.licence_no,
        expiry_date: lic.expiry_date,
        days_remaining: days,
        alert_level: 'NEEDS_VERIFICATION',
        verification_status: lic.verification_status,
      });
    }
  }

  for (const pr of opts.practitioners) {
    if (Number(pr.active ?? 1) === 0) continue;
    const days = pr.expiry_date ? diffDaysIso(opts.as_of_date, pr.expiry_date) : null;
    const isClinicalRole = pr.role_code === 'pharmacist' || pr.role_code === 'pharm_tech';
    if (isClinicalRole && !pr.licence_no.trim()) {
      alerts.push({
        id: pr.id,
        category: 'PRACTITIONER',
        label: `${pr.staff_name} (${pr.role_code})`,
        holder_or_authority: pr.credential_body || 'Practice Credential',
        licence_no: '',
        expiry_date: pr.expiry_date,
        days_remaining: days,
        alert_level: 'MISSING_NUMBER',
        verification_status: pr.verification_status,
      });
    } else if (days !== null && days < 0) {
      alerts.push({
        id: pr.id,
        category: 'PRACTITIONER',
        label: `${pr.staff_name} (${pr.role_code})`,
        holder_or_authority: pr.credential_body || 'Practice Credential',
        licence_no: pr.licence_no,
        expiry_date: pr.expiry_date,
        days_remaining: days,
        alert_level: 'EXPIRED',
        verification_status: pr.verification_status,
      });
    } else if (days !== null && days <= opts.alert_lead_days) {
      alerts.push({
        id: pr.id,
        category: 'PRACTITIONER',
        label: `${pr.staff_name} (${pr.role_code})`,
        holder_or_authority: pr.credential_body || 'Practice Credential',
        licence_no: pr.licence_no,
        expiry_date: pr.expiry_date,
        days_remaining: days,
        alert_level: 'EXPIRING_SOON',
        verification_status: pr.verification_status,
      });
    } else if (isClinicalRole && pr.verification_status === 'NEEDS_VERIFICATION') {
      alerts.push({
        id: pr.id,
        category: 'PRACTITIONER',
        label: `${pr.staff_name} (${pr.role_code})`,
        holder_or_authority: pr.credential_body || 'Practice Credential',
        licence_no: pr.licence_no,
        expiry_date: pr.expiry_date,
        days_remaining: days,
        alert_level: 'NEEDS_VERIFICATION',
        verification_status: pr.verification_status,
      });
    }
  }

  return alerts;
}

export function buildPharmacyBatchIntakeJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  batch_id: string;
  batch_no: string;
  medicine_name: string;
  total_cost_minor: number;
  payment_method: PharmacyIntakePaymentMethod;
  supplier_name?: string;
  created_by: string;
}): PostingJournalInput | null {
  const cost = Math.max(0, Math.round(opts.total_cost_minor));
  if (cost <= 0) return null;
  const creditAccount =
    opts.payment_method === 'credit'
      ? '2010'
      : pharmacyCashAccountCode(opts.payment_method);

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PHARMACY_BATCH_INTAKE',
    source_id: opts.batch_id,
    memo: `Pharmacy batch intake ${opts.batch_no} · ${opts.medicine_name}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '1210',
        debit_kes: minorToKesDisplay(cost),
        credit_kes: 0,
        line_memo: `Receive drugs batch ${opts.batch_no} (${opts.medicine_name})`,
        dimension_tag: `batch:${opts.batch_id}`,
      },
      {
        account_code: creditAccount,
        debit_kes: 0,
        credit_kes: minorToKesDisplay(cost),
        line_memo:
          opts.payment_method === 'credit'
            ? `Wholesaler payable (${opts.supplier_name || 'Pharma Supplier'})`
            : `Paid wholesaler via ${opts.payment_method}`,
        dimension_tag: `batch:${opts.batch_id}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'PHARMACY_BATCH_INTAKE');
}

export function buildPharmacyDispenseJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  dispense_id: string;
  dispense_no: string;
  patient_name: string;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
  payment_method: PharmacyDispensePaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const total = Math.max(0, Math.round(opts.total_minor));
  const net = Math.max(0, Math.round(opts.subtotal_minor));
  const tax = Math.max(0, Math.round(opts.tax_minor));
  const cogs = Math.max(0, Math.round(opts.cogs_minor));
  if (total <= 0 && cogs <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [];

  if (total > 0) {
    lines.push({
      account_code:
        opts.payment_method === 'credit'
          ? '1100'
          : pharmacyCashAccountCode(opts.payment_method),
      debit_kes: minorToKesDisplay(total),
      credit_kes: 0,
      line_memo: `Dispensary ${opts.dispense_no} (${opts.patient_name})`,
      dimension_tag: `dispense:${opts.dispense_id}`,
    });
  }
  if (net > 0) {
    lines.push({
      account_code: '4025',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(net),
      line_memo: `Pharmacy dispensing revenue ${opts.dispense_no}`,
      dimension_tag: `dispense:${opts.dispense_id}`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(tax),
      line_memo: `Output VAT on dispensary sale ${opts.dispense_no}`,
      dimension_tag: `dispense:${opts.dispense_id}`,
    });
  }
  if (cogs > 0) {
    lines.push(
      {
        account_code: '5025',
        debit_kes: minorToKesDisplay(cogs),
        credit_kes: 0,
        line_memo: `COGS on FEFO dispensary ${opts.dispense_no}`,
        dimension_tag: `dispense:${opts.dispense_id}`,
      },
      {
        account_code: '1210',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(cogs),
        line_memo: `FEFO inventory issue ${opts.dispense_no}`,
        dimension_tag: `dispense:${opts.dispense_id}`,
      }
    );
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PHARMACY_DISPENSE_SALE',
    source_id: opts.dispense_id,
    memo: `Pharmacy dispense ${opts.dispense_no} · ${opts.patient_name}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'PHARMACY_DISPENSE_SALE');
}

export function buildPharmacyBatchWriteoffJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  writeoff_id: string;
  writeoff_no: string;
  batch_id: string;
  batch_no: string;
  loss_value_minor: number;
  reason_code: string;
  created_by: string;
}): PostingJournalInput | null {
  const loss = Math.max(0, Math.round(opts.loss_value_minor));
  if (loss <= 0) return null;
  const drAcct = opts.reason_code === 'EXPIRED' ? '5106' : '5105';
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PHARMACY_BATCH_WRITEOFF',
    source_id: opts.writeoff_id,
    memo: `Pharmacy batch write-off ${opts.writeoff_no} · ${opts.batch_no} (${opts.reason_code})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: drAcct,
        debit_kes: minorToKesDisplay(loss),
        credit_kes: 0,
        line_memo: `Write-off ${opts.batch_no} (${opts.reason_code})`,
        dimension_tag: `batch:${opts.batch_id}`,
      },
      {
        account_code: '1210',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(loss),
        line_memo: `Remove written-off drug batch ${opts.batch_no}`,
        dimension_tag: `batch:${opts.batch_id}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'PHARMACY_BATCH_WRITEOFF');
}

export function buildPharmacyRecallReturnJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  notification_id: string;
  recall_no: string;
  batch_id: string;
  batch_no: string;
  patient_name: string;
  refund_net_minor: number;
  refund_tax_minor: number;
  refund_total_minor: number;
  refund_method: PharmacyDispensePaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const total = Math.max(0, Math.round(opts.refund_total_minor));
  const net = Math.max(0, Math.round(opts.refund_net_minor));
  const tax = Math.max(0, Math.round(opts.refund_tax_minor));
  if (total <= 0) return null;

  const crAcct =
    opts.refund_method === 'credit'
      ? '1100'
      : pharmacyCashAccountCode(opts.refund_method);

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [];

  if (net > 0) {
    lines.push({
      account_code: '4025',
      debit_kes: minorToKesDisplay(net),
      credit_kes: 0,
      line_memo: `Recall return credit ${opts.recall_no} · ${opts.batch_no}`,
      dimension_tag: `batch:${opts.batch_id}`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: minorToKesDisplay(tax),
      credit_kes: 0,
      line_memo: `Reverse output VAT on recall ${opts.recall_no}`,
      dimension_tag: `batch:${opts.batch_id}`,
    });
  }
  lines.push({
    account_code: crAcct,
    debit_kes: 0,
    credit_kes: minorToKesDisplay(total),
    line_memo: `Recall refund to ${opts.patient_name} (${opts.refund_method})`,
    dimension_tag: `batch:${opts.batch_id}`,
  });

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PHARMACY_RECALL_RETURN',
    source_id: opts.notification_id,
    memo: `Recall return ${opts.recall_no} · ${opts.patient_name}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'PHARMACY_RECALL_RETURN');
}

export function computePharmacyReports(opts: {
  medicines: readonly PharmacyMedicineRecord[];
  batches: readonly PharmacyBatchRecord[];
  dispenses: readonly PharmacyDispenseRecord[];
  dispense_lines?: readonly PharmacyDispenseLineRecord[];
  cold_chain_logs: readonly PharmacyColdChainLogRecord[];
  recalls: readonly PharmacyRecallRecord[];
  recall_notifications: readonly PharmacyRecallNotificationRecord[];
  writeoffs: readonly PharmacyBatchWriteoffRecord[];
  interactions: readonly PharmacyDrugInteractionRecord[];
  credential_licence_alerts: readonly PharmacyExpiryOrCredentialAlert[];
  resolved_policy: ResolvedPharmacyPolicy;
}): PharmacyReportsSummary {
  const unverifiedMedicines = opts.medicines.filter(
    (m) => m.verification_status === 'NEEDS_VERIFICATION' || !m.registration_no.trim()
  ).length;
  const controlledCount = opts.medicines.filter(
    (m) => m.dispense_schedule === 'CONTROLLED'
  ).length;

  let activeBatches = 0;
  let nearExpiryBatches = 0;
  let expiredBatches = 0;
  let quarantinedBatches = 0;
  let recalledBatches = 0;
  let stockValueMinor = 0;

  for (const b of opts.batches) {
    if (b.status === 'ACTIVE') activeBatches += 1;
    if (b.status === 'NEAR_EXPIRY') nearExpiryBatches += 1;
    if (b.status === 'EXPIRED') expiredBatches += 1;
    if (b.status === 'QUARANTINED') quarantinedBatches += 1;
    if (b.status === 'RECALLED') recalledBatches += 1;
    if (b.status === 'ACTIVE' || b.status === 'NEAR_EXPIRY') {
      stockValueMinor += Math.max(0, b.remaining_qty) * Math.max(0, b.unit_cost_minor);
    }
  }

  const totalDispRev = opts.dispenses.reduce((s, d) => s + Number(d.total_minor || 0), 0);
  const writeoffLoss = opts.writeoffs.reduce((s, w) => s + Number(w.loss_value_minor || 0), 0);
  const coldChainUnack = opts.cold_chain_logs.filter(
    (l) => Number(l.out_of_range || 0) === 1 && Number(l.alert_acknowledged || 0) === 0
  ).length;
  const activeRecalls = opts.recalls.filter((r) => r.status === 'ACTIVE').length;
  const pendingRecallNotifs = opts.recall_notifications.filter(
    (n) => n.status === 'PENDING' || n.status === 'CONTACTED'
  ).length;
  const unverifiedPolicies = Object.values(opts.resolved_policy.rule_statuses).filter(
    (s) => s === 'NEEDS_VERIFICATION'
  ).length;

  return {
    medicines_count: opts.medicines.length,
    unverified_medicines_count: unverifiedMedicines,
    controlled_medicines_count: controlledCount,
    active_batches_count: activeBatches,
    near_expiry_batches_count: nearExpiryBatches,
    expired_batches_count: expiredBatches,
    quarantined_batches_count: quarantinedBatches,
    recalled_batches_count: recalledBatches,
    stock_value_minor: stockValueMinor,
    total_dispenses_count: opts.dispenses.length,
    total_dispense_revenue_minor: totalDispRev,
    writeoff_loss_minor: writeoffLoss,
    cold_chain_out_of_range_unack_count: coldChainUnack,
    active_recalls_count: activeRecalls,
    pending_recall_notifs_count: pendingRecallNotifs,
    interactions_count: opts.interactions.length,
    credential_or_licence_alerts_count: opts.credential_licence_alerts.length,
    unverified_policies_count: unverifiedPolicies,
  };
}
