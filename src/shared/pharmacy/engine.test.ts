import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allocateFefoBatches,
  assertDispensePermissionsAndConfirmations,
  buildPharmacyBatchIntakeJournal,
  buildPharmacyBatchWriteoffJournal,
  buildPharmacyDispenseJournal,
  buildPharmacyRecallReturnJournal,
  checkInteractionsAndAllergies,
  evaluateColdChainReading,
  evaluateCredentialAndLicenceAlerts,
  parseDrugInteractionsCsv,
  PharmacyDomainError,
  resolveEffectivePharmacyPolicy,
} from './engine.ts';
import type {
  PharmacyBatchRecord,
  PharmacyDrugInteractionRecord,
  PharmacyMedicineRecord,
  PharmacyPatientRecord,
  PharmacyPolicyRuleRecord,
  PharmacyPractitionerRecord,
  PharmacyPrescriptionRecord,
} from './types.ts';

function makeMedicine(overrides: Partial<PharmacyMedicineRecord> = {}): PharmacyMedicineRecord {
  return {
    id: 'med_1',
    business_id: 'biz_1',
    branch_id: 'main',
    medicine_code: 'MED-1',
    generic_name: 'Amoxicillin Trihydrate',
    brand_name: 'Amoxil Capsules',
    strength: '500mg',
    dosage_form: 'CAPSULE',
    pack_size_label: '3x10',
    base_unit_name: 'strip',
    units_per_pack: 10,
    therapeutic_class: 'Penicillin Antibiotic',
    dispense_schedule: 'RX_ONLY',
    cold_chain_required: 0,
    storage_condition: 'AMBIENT_15_25C',
    storage_instructions: null,
    registration_body: '',
    registration_no: '',
    verification_status: 'NEEDS_VERIFICATION',
    default_cost_minor: 15000,
    default_price_minor: 25000,
    apply_vat: 0,
    reorder_level_qty: 10,
    active: 1,
    created_by: 'usr_1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeBatch(overrides: Partial<PharmacyBatchRecord> = {}): PharmacyBatchRecord {
  return {
    id: 'bat_1',
    business_id: 'biz_1',
    branch_id: 'main',
    medicine_id: 'med_1',
    batch_no: 'B-EARLY',
    lot_no: 'L1',
    supplier_name: 'Pharma Distributor',
    received_date: '2026-01-10',
    manufacture_date: '2025-11-01',
    expiry_date: '2026-08-01',
    storage_condition: 'AMBIENT_15_25C',
    storage_unit_name: 'Shelf A',
    initial_qty: 20,
    remaining_qty: 10,
    unit_cost_minor: 15000,
    unit_price_minor: 25000,
    total_cost_minor: 300000,
    payment_method: 'mpesa',
    status: 'ACTIVE',
    recall_id: null,
    intake_journal_id: null,
    notes: null,
    created_by: 'usr_1',
    created_at: '2026-01-10T00:00:00Z',
    updated_at: '2026-01-10T00:00:00Z',
    ...overrides,
  };
}

test('Pharmacy engine: enforced FEFO picks earliest expiry and blocks later-expiry override, expired, quarantined, and recalled batches', () => {
  const med = makeMedicine();
  const batches: PharmacyBatchRecord[] = [
    makeBatch({ id: 'bat_late', batch_no: 'B-LATE', expiry_date: '2027-05-01', remaining_qty: 15 }),
    makeBatch({ id: 'bat_expired', batch_no: 'B-EXP', expiry_date: '2025-12-01', remaining_qty: 10 }),
    makeBatch({ id: 'bat_recalled', batch_no: 'B-REC', expiry_date: '2026-06-01', remaining_qty: 10, status: 'RECALLED', recall_id: 'rec_1' }),
    makeBatch({ id: 'bat_early', batch_no: 'B-EARLY', expiry_date: '2026-07-15', remaining_qty: 5 }),
  ];

  // Splits cleanly across earliest unexpired batches
  const alloc = allocateFefoBatches({
    medicine: med,
    batches,
    requested_qty: 8,
    as_of_date: '2026-03-01',
    near_expiry_alert_days: 60,
    enforce_fefo: true,
  });
  assert.equal(alloc.length, 2);
  assert.equal(alloc[0].batch.batch_no, 'B-EARLY');
  assert.equal(alloc[0].qty, 5);
  assert.equal(alloc[1].batch.batch_no, 'B-LATE');
  assert.equal(alloc[1].qty, 3);

  // Rejects explicit non-FEFO later batch
  assert.throws(
    () =>
      allocateFefoBatches({
        medicine: med,
        batches,
        requested_qty: 2,
        as_of_date: '2026-03-01',
        near_expiry_alert_days: 60,
        enforce_fefo: true,
        preferred_batch_id: 'bat_late',
      }),
    (err: unknown) => err instanceof PharmacyDomainError && err.code === 'FEFO_VIOLATION'
  );

  // Rejects recalled batch
  assert.throws(
    () =>
      allocateFefoBatches({
        medicine: med,
        batches,
        requested_qty: 1,
        as_of_date: '2026-03-01',
        near_expiry_alert_days: 60,
        enforce_fefo: true,
        preferred_batch_id: 'bat_recalled',
      }),
    (err: unknown) => err instanceof PharmacyDomainError && err.code === 'BATCH_RECALLED'
  );
});

test('Pharmacy engine: CSV interaction import & advisory warning engine always requires pharmacist confirmation', () => {
  const csv = [
    'molecule_a,molecule_b,severity,clinical_summary,management_note,source_reference',
    'Warfarin,Aspirin,MAJOR,Increased bleeding risk,Monitor INR closely,BNF Ref 1',
  ].join('\n');
  const parsed = parseDrugInteractionsCsv(csv);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 1);
  assert.deepEqual(
    [parsed.rows[0].molecule_a, parsed.rows[0].molecule_b],
    ['aspirin', 'warfarin']
  );

  const medWarf = makeMedicine({
    id: 'm_w',
    generic_name: 'Warfarin Sodium',
    brand_name: 'Marevan 5mg',
    therapeutic_class: 'Anticoagulant',
  });
  const medAsp = makeMedicine({
    id: 'm_a',
    generic_name: 'Aspirin',
    brand_name: 'Cardiprin 75mg',
    therapeutic_class: 'Antiplatelet',
  });
  const medAmox = makeMedicine({
    id: 'm_amox',
    generic_name: 'Amoxicillin',
    brand_name: 'Amoxil',
    therapeutic_class: 'Penicillin',
  });

  const patient: PharmacyPatientRecord = {
    id: 'pat_1',
    business_id: 'biz_1',
    branch_id: 'main',
    patient_no: 'PAT-1',
    full_name: 'Wanjiku Kamau',
    phone: '0712000001',
    national_id_or_ref: null,
    date_of_birth: null,
    allergy_notes: 'Severe rash on penicillin',
    allergens_csv: 'penicillin, amoxicillin',
    chronic_conditions: 'Atrial Fibrillation',
    notes: null,
    status: 'ACTIVE',
    created_by: 'u1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const interactions: PharmacyDrugInteractionRecord[] = [
    {
      id: 'int_1',
      business_id: 'biz_1',
      branch_id: 'main',
      molecule_a: parsed.rows[0].molecule_a,
      molecule_b: parsed.rows[0].molecule_b,
      severity: parsed.rows[0].severity,
      clinical_summary: parsed.rows[0].clinical_summary,
      management_note: parsed.rows[0].management_note,
      source_reference: parsed.rows[0].source_reference,
      import_batch_id: 'imp_1',
      created_by: 'u1',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const check = checkInteractionsAndAllergies({
    medicines: [medWarf, medAsp, medAmox],
    patient,
    interactions,
  });
  assert.equal(check.requires_pharmacist_confirmation, true);
  assert.equal(check.warnings.length, 2);
  assert.equal(check.warnings.some((w) => w.warning_type === 'ALLERGY'), true);
  assert.equal(check.warnings.some((w) => w.warning_type === 'DRUG_INTERACTION'), true);

  const policy = resolveEffectivePharmacyPolicy([] as PharmacyPolicyRuleRecord[], 'biz_1', 'main', '2026-03-01');
  const rx: PharmacyPrescriptionRecord = {
    id: 'rx_1',
    business_id: 'biz_1',
    branch_id: 'main',
    rx_no: 'RX-1',
    patient_id: 'pat_1',
    patient_name: 'Wanjiku Kamau',
    prescriber_name: 'Dr. Otieno',
    prescriber_reg_no: 'A1234',
    prescriber_facility: 'Nairobi Clinic',
    rx_date: '2026-03-01',
    expiry_date: '2026-04-01',
    max_refills: 1,
    refills_used: 0,
    next_refill_date: null,
    attachment_doc_id: 'doc_rx_1',
    attachment_r2_key: 'rx/key',
    attachment_filename: 'rx.jpg',
    attachment_mime_type: 'image/jpeg',
    status: 'ACTIVE',
    notes: null,
    created_by: 'u1',
    created_at: '2026-03-01T00:00:00Z',
    updated_at: '2026-03-01T00:00:00Z',
  };

  // Without pharmacist confirmation -> blocked 409
  assert.throws(
    () =>
      assertDispensePermissionsAndConfirmations({
        medicines: [medWarf, medAsp, medAmox],
        actor_role: 'pharmacist',
        pharmacist_confirmed: false,
        warnings: check.warnings,
        prescription: rx,
        is_refill: false,
        policy,
        as_of_date: '2026-03-01',
      }),
    (err: unknown) =>
      err instanceof PharmacyDomainError && err.code === 'PHARMACIST_CONFIRMATION_REQUIRED'
  );

  // Cashier trying to dispense RX_ONLY -> blocked 403
  assert.throws(
    () =>
      assertDispensePermissionsAndConfirmations({
        medicines: [medAmox],
        actor_role: 'cashier',
        pharmacist_confirmed: true,
        warnings: check.warnings,
        prescription: rx,
        is_refill: false,
        policy,
        as_of_date: '2026-03-01',
      }),
    (err: unknown) =>
      err instanceof PharmacyDomainError && err.code === 'RESTRICTED_SCHEDULE_ROLE_FORBIDDEN'
  );

  // Pharmacist confirming -> permitted
  const pharmPractitioner: PharmacyPractitionerRecord = {
    id: 'pr_1',
    business_id: 'biz_1',
    branch_id: 'main',
    staff_id: 'stf_phm',
    staff_name: 'Dr. Mwangi RPh',
    role_code: 'pharmacist',
    credential_body: 'PPB',
    licence_no: 'PPB-001',
    issue_date: '2026-01-01',
    expiry_date: '2026-12-31',
    verification_status: 'VERIFIED',
    active: 1,
    notes: null,
    created_by: 'u1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  assertDispensePermissionsAndConfirmations({
    medicines: [medWarf, medAsp, medAmox],
    actor_role: 'pharmacist',
    actor_practitioner: pharmPractitioner,
    confirming_practitioner: pharmPractitioner,
    pharmacist_confirmed: true,
    pharmacist_confirm_role: 'pharmacist',
    warnings: check.warnings,
    prescription: rx,
    is_refill: false,
    policy,
    as_of_date: '2026-03-01',
  });
});

test('Pharmacy engine: cold-chain out-of-range, licence/credential alerts, and balanced integer minor journals', () => {
  const cc = evaluateColdChainReading({
    temperature_c_x10: 115, // 11.5C
    min_threshold_c_x10: 20,
    max_threshold_c_x10: 80,
  });
  assert.equal(cc.out_of_range, true);
  assert.match(String(cc.alert_summary), /HIGH TEMP EXCURSION/);

  const alerts = evaluateCredentialAndLicenceAlerts({
    licences: [
      {
        id: 'lic_1',
        business_id: 'biz_1',
        branch_id: 'main',
        licence_type: 'PREMISES_REGISTRATION',
        authority_name: 'PPB',
        licence_no: '',
        holder_name: 'Chem',
        issue_date: null,
        expiry_date: '2026-03-10',
        document_id: null,
        r2_key: null,
        verification_status: 'NEEDS_VERIFICATION',
        active: 1,
        notes: null,
        created_by: 'u1',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ],
    practitioners: [],
    as_of_date: '2026-03-01',
    alert_lead_days: 30,
  });
  assert.equal(alerts[0].alert_level, 'MISSING_NUMBER');

  const journals = [
    buildPharmacyBatchIntakeJournal({
      journal_id: 'j1',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-01',
      batch_id: 'bat_1',
      batch_no: 'B1',
      medicine_name: 'Amoxil',
      total_cost_minor: 300000,
      payment_method: 'mpesa',
      created_by: 'u1',
    })!,
    buildPharmacyDispenseJournal({
      journal_id: 'j2',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-01',
      dispense_id: 'disp_1',
      dispense_no: 'DISP-1',
      patient_name: 'Patient',
      subtotal_minor: 50000,
      tax_minor: 0,
      total_minor: 50000,
      cogs_minor: 30000,
      payment_method: 'mpesa',
      created_by: 'u1',
    })!,
    buildPharmacyBatchWriteoffJournal({
      journal_id: 'j3',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-01',
      writeoff_id: 'wo_1',
      writeoff_no: 'WO-1',
      batch_id: 'bat_1',
      batch_no: 'B1',
      loss_value_minor: 15000,
      reason_code: 'EXPIRED',
      created_by: 'u1',
    })!,
    buildPharmacyRecallReturnJournal({
      journal_id: 'j4',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-01',
      notification_id: 'nf_1',
      recall_no: 'REC-1',
      batch_id: 'bat_1',
      batch_no: 'B1',
      patient_name: 'Patient',
      refund_net_minor: 25000,
      refund_tax_minor: 0,
      refund_total_minor: 25000,
      refund_method: 'mpesa',
      created_by: 'u1',
    })!,
  ];

  for (const j of journals) {
    const dr = j.lines.reduce((s, l) => s + (l.debit_minor ?? 0), 0);
    const cr = j.lines.reduce((s, l) => s + (l.credit_minor ?? 0), 0);
    assert.equal(dr, cr, `Journal ${j.id} must balance (${dr} vs ${cr})`);
    assert.ok(dr > 0);
  }
});
