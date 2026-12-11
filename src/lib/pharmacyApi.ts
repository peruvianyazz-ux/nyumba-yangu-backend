import { getStoredToken, resolveApiUrl } from './api.ts';
import type {
  PharmacyBatchRecord,
  PharmacyBatchStatus,
  PharmacyBatchWriteoffRecord,
  PharmacyBootstrapPayload,
  PharmacyColdChainLogRecord,
  PharmacyDispensePaymentMethod,
  PharmacyDispenseRecord,
  PharmacyDispenseSchedule,
  PharmacyDispenseWarning,
  PharmacyDosageForm,
  PharmacyIntakePaymentMethod,
  PharmacyLicenceRecord,
  PharmacyMedicineRecord,
  PharmacyPatientRecord,
  PharmacyPolicyRuleKey,
  PharmacyPolicyRuleRecord,
  PharmacyPractitionerRecord,
  PharmacyPractitionerRoleCode,
  PharmacyPrescriptionRecord,
  PharmacyRecallNotificationRecord,
  PharmacyRecallNotifStatus,
  PharmacyRecallRecord,
  PharmacyStorageCondition,
  PharmacyVerificationStatus,
  PharmacyWriteoffReason,
} from '../shared/pharmacy/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function pharmacyRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'phm'
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix);
  }

  const res = await fetch(resolveApiUrl(path), {
    method,
    headers,
    credentials: 'include',
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(text || `Pharmacy request failed (${res.status})`);
  }
  if (!res.ok) {
    const nestedErr =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { message?: unknown }).message
        : undefined;
    throw new Error(
      typeof nestedErr === 'string'
        ? nestedErr
        : typeof parsed.message === 'string'
          ? parsed.message
          : `Pharmacy request failed (${res.status})`
    );
  }
  return parsed as T;
}

export interface DispensePreviewResponse {
  ok: boolean;
  allocations: Array<{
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
  }>;
  warnings: PharmacyDispenseWarning[];
  requires_pharmacist_confirmation: boolean;
}

export const pharmacyApi = {
  bootstrap(token?: string | null): Promise<PharmacyBootstrapPayload> {
    return pharmacyRequest<PharmacyBootstrapPayload>(
      'GET',
      '/api/v2/pharmacy/bootstrap',
      token
    );
  },

  saveMedicine(
    payload: {
      id?: string;
      medicine_code?: string;
      generic_name: string;
      brand_name: string;
      strength?: string;
      dosage_form?: PharmacyDosageForm;
      pack_size_label?: string;
      base_unit_name?: string;
      units_per_pack?: number;
      therapeutic_class?: string;
      dispense_schedule?: PharmacyDispenseSchedule;
      cold_chain_required?: boolean;
      storage_condition?: PharmacyStorageCondition;
      storage_instructions?: string;
      registration_body?: string;
      registration_no?: string;
      verification_status?: PharmacyVerificationStatus;
      default_cost_minor?: number;
      default_price_minor?: number;
      apply_vat?: boolean;
      reorder_level_qty?: number;
    },
    token?: string | null
  ): Promise<{ ok: boolean; medicine: PharmacyMedicineRecord }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/medicines', token, payload, 'phmed');
  },

  receiveBatch(
    payload: {
      medicine_id: string;
      batch_no: string;
      lot_no?: string;
      supplier_name?: string;
      received_date?: string;
      manufacture_date?: string;
      expiry_date: string;
      storage_condition?: PharmacyStorageCondition;
      storage_unit_name?: string;
      initial_qty: number;
      unit_cost_minor: number;
      unit_price_minor: number;
      payment_method?: PharmacyIntakePaymentMethod;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; batch: PharmacyBatchRecord; journal_id: string | null }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/batches', token, payload, 'phbat');
  },

  setBatchStatus(
    batchId: string,
    payload: { status: 'QUARANTINED' | 'ACTIVE' },
    token?: string | null
  ): Promise<{ ok: boolean; batch_id: string; status: PharmacyBatchStatus }> {
    return pharmacyRequest(
      'POST',
      `/api/v2/pharmacy/batches/${encodeURIComponent(batchId)}/status`,
      token,
      payload,
      'phbst'
    );
  },

  writeOffBatch(
    batchId: string,
    payload: {
      qty: number;
      reason_code: PharmacyWriteoffReason;
      writeoff_date?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    writeoff: PharmacyBatchWriteoffRecord;
    new_remaining_qty: number;
    next_status: PharmacyBatchStatus;
    journal_id: string | null;
  }> {
    return pharmacyRequest(
      'POST',
      `/api/v2/pharmacy/batches/${encodeURIComponent(batchId)}/writeoff`,
      token,
      payload,
      'phwo'
    );
  },

  savePatient(
    payload: {
      id?: string;
      patient_no?: string;
      full_name: string;
      phone?: string;
      national_id_or_ref?: string;
      date_of_birth?: string;
      allergy_notes?: string;
      allergens_csv?: string;
      chronic_conditions?: string;
      notes?: string;
      status?: 'ACTIVE' | 'INACTIVE';
    },
    token?: string | null
  ): Promise<{ ok: boolean; patient: PharmacyPatientRecord }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/patients', token, payload, 'phpat');
  },

  savePractitioner(
    payload: {
      id?: string;
      staff_id?: string;
      staff_name: string;
      role_code: PharmacyPractitionerRoleCode;
      credential_body?: string;
      licence_no?: string;
      issue_date?: string;
      expiry_date?: string;
      verification_status?: PharmacyVerificationStatus;
      active?: number;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; practitioner: PharmacyPractitionerRecord }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/practitioners', token, payload, 'phpr');
  },

  saveLicence(
    payload: {
      id?: string;
      licence_type: string;
      authority_name?: string;
      licence_no?: string;
      holder_name?: string;
      issue_date?: string;
      expiry_date?: string;
      document_id?: string | null;
      r2_key?: string | null;
      attachment_data_url?: string;
      attachment_filename?: string;
      verification_status?: PharmacyVerificationStatus;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; licence: PharmacyLicenceRecord }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/licences', token, payload, 'phlic');
  },

  savePrescription(
    payload: {
      rx_no?: string;
      patient_id: string;
      prescriber_name: string;
      prescriber_reg_no?: string;
      prescriber_facility?: string;
      rx_date?: string;
      expiry_date?: string;
      max_refills?: number;
      next_refill_date?: string;
      attachment_doc_id?: string | null;
      attachment_r2_key?: string | null;
      attachment_filename?: string;
      attachment_mime_type?: string;
      attachment_data_url?: string;
      attachment_base64?: string;
      notes?: string;
      items: Array<{
        medicine_id: string;
        prescribed_qty: number;
        dosage_instructions?: string;
      }>;
    },
    token?: string | null
  ): Promise<{ ok: boolean; prescription: PharmacyPrescriptionRecord }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/prescriptions', token, payload, 'phrx');
  },

  importInteractionsCsv(
    payload: { csv_text: string },
    token?: string | null
  ): Promise<{
    ok: boolean;
    imported_count: number;
    error_count: number;
    errors: string[];
    import_batch_id: string;
  }> {
    return pharmacyRequest(
      'POST',
      '/api/v2/pharmacy/interactions/import-csv',
      token,
      payload,
      'phint'
    );
  },

  previewDispense(
    payload: {
      patient_id?: string | null;
      dispense_date?: string;
      items: Array<{
        medicine_id: string;
        qty: number;
        preferred_batch_id?: string | null;
      }>;
    },
    token?: string | null
  ): Promise<DispensePreviewResponse> {
    return pharmacyRequest(
      'POST',
      '/api/v2/pharmacy/dispense/preview',
      token,
      payload,
      'phprv'
    );
  },

  dispense(
    payload: {
      patient_id?: string | null;
      patient_name?: string;
      patient_phone?: string;
      prescription_id?: string | null;
      is_refill?: boolean;
      next_refill_date?: string;
      dispense_date?: string;
      payment_method: PharmacyDispensePaymentMethod;
      dispensed_by_staff_id?: string;
      dispensed_by_staff_name?: string;
      pharmacist_confirmed?: boolean;
      pharmacist_confirm_staff_id?: string;
      pharmacist_confirm_by?: string;
      pharmacist_confirm_note?: string;
      notes?: string;
      items: Array<{
        medicine_id: string;
        qty: number;
        unit_price_minor?: number;
        preferred_batch_id?: string | null;
      }>;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    dispense: PharmacyDispenseRecord;
    warnings: PharmacyDispenseWarning[];
    journal_id: string | null;
  }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/dispense', token, payload, 'phdsp');
  },

  logColdChain(
    payload: {
      storage_unit_name: string;
      recorded_at?: string;
      temperature_c?: number;
      temperature_c_x10?: number;
      quarantine_affected_on_excursion?: boolean;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    log: PharmacyColdChainLogRecord;
    alert_summary: string | null;
    affected_batch_ids: string[];
  }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/cold-chain', token, payload, 'phcc');
  },

  ackColdChain(
    logId: string,
    payload: { corrective_action: string },
    token?: string | null
  ): Promise<{ ok: boolean; log_id: string; alert_acknowledged: number }> {
    return pharmacyRequest(
      'POST',
      `/api/v2/pharmacy/cold-chain/${encodeURIComponent(logId)}/ack`,
      token,
      payload,
      'phccak'
    );
  },

  initiateRecall(
    payload: {
      batch_id: string;
      recall_reason: string;
      recall_source?: string;
      recall_date?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    recall: PharmacyRecallRecord;
    affected_notifications: PharmacyRecallNotificationRecord[];
    batch_status: PharmacyBatchStatus;
  }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/recalls', token, payload, 'phrec');
  },

  updateRecallNotification(
    recallId: string,
    notifId: string,
    payload: {
      status: PharmacyRecallNotifStatus;
      returned_qty?: number;
      refund_minor?: number;
      refund_method?: PharmacyDispensePaymentMethod;
      refund_date?: string;
      resolve_recall?: boolean;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    notification_id: string;
    status: PharmacyRecallNotifStatus;
    returned_qty: number;
    refund_minor: number;
    return_journal_id: string | null;
  }> {
    return pharmacyRequest(
      'POST',
      `/api/v2/pharmacy/recalls/${encodeURIComponent(recallId)}/notifications/${encodeURIComponent(notifId)}`,
      token,
      payload,
      'phrnf'
    );
  },

  savePolicy(
    payload: {
      id?: string;
      rule_key: PharmacyPolicyRuleKey;
      value_int: number;
      text_value?: string | null;
      effective_from: string;
      effective_to?: string | null;
      verification_status: PharmacyVerificationStatus;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; policy: PharmacyPolicyRuleRecord }> {
    return pharmacyRequest('POST', '/api/v2/pharmacy/policies', token, payload, 'phpol');
  },
};
