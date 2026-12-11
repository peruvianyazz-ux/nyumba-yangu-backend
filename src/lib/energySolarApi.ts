import { getStoredToken, resolveApiUrl } from './api.ts';
import type {
  EnergyEquipmentRecord,
  EnergyEquipmentType,
  EnergyFuelPumpRecord,
  EnergyFuelShiftReconRecord,
  EnergyInstallLabourLogRecord,
  EnergyInstallMilestoneRecord,
  EnergyInstallProjectRecord,
  EnergyLcoeScenarioRecord,
  EnergyLicenceCategory,
  EnergyLpgCylinderRecord,
  EnergyLpgTransactionRecord,
  EnergyMaintenanceContractRecord,
  EnergyMaintenanceFrequency,
  EnergyMaintenanceVisitRecord,
  EnergyPaygInstallmentRecord,
  EnergyPaygPaymentRecord,
  EnergyPaygPlanRecord,
  EnergyPaymentMethod,
  EnergyPolicyRuleKey,
  EnergyPolicyRuleRecord,
  EnergyPolicyVerificationStatus,
  EnergyRegulatorAuthority,
  EnergyRegulatorLicenceRecord,
  EnergySolarBootstrapPayload,
  EnergyVisitPaymentMethod,
  EnergyWarrantyClaimRecord,
  EnergyWarrantyResolutionType,
  FuelGrade,
  LpgSizeKg,
  LpgTransactionType,
  LpgValveType,
  ResolvedEnergyPolicy,
  SolarQuoteBomLineInput,
  SolarQuoteBomLineRecord,
  SolarQuoteRecord,
  SolarSystemType,
} from '../shared/energySolar/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function energyRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'energy'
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
    throw new Error(text || `Energy & Solar request failed (${res.status})`);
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
          : `Energy & Solar request failed (${res.status})`
    );
  }
  return parsed as T;
}

export const energySolarApi = {
  bootstrap(token?: string | null): Promise<EnergySolarBootstrapPayload> {
    return energyRequest<EnergySolarBootstrapPayload>(
      'GET',
      '/api/v2/energy-solar/bootstrap',
      token
    );
  },

  createQuote(
    payload: {
      customer_name: string;
      customer_phone?: string;
      customer_email?: string;
      site_location?: string;
      system_type: SolarSystemType;
      bom_lines: SolarQuoteBomLineInput[];
      labour_minor?: number;
      discount_minor?: number;
      apply_vat?: boolean;
      vat_rate_bps?: number;
      valid_until?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; quote: SolarQuoteRecord; bom_lines: SolarQuoteBomLineRecord[] }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/quotes',
      token,
      payload,
      'en_quote'
    );
  },

  convertQuoteToProject(
    quoteId: string,
    payload: {
      project_name?: string;
      lead_technician?: string;
      start_date?: string;
      target_completion_date?: string;
      epra_cert_ref?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    project: EnergyInstallProjectRecord;
    milestones: EnergyInstallMilestoneRecord[];
  }> {
    return energyRequest(
      'POST',
      `/api/v2/energy-solar/quotes/${encodeURIComponent(quoteId)}/convert-to-project`,
      token,
      payload,
      'en_conv'
    );
  },

  createProject(
    payload: {
      project_name: string;
      customer_name: string;
      customer_phone?: string;
      site_location?: string;
      lead_technician?: string;
      system_kwp?: number;
      contract_value_minor: number;
      materials_cost_minor?: number;
      start_date?: string;
      target_completion_date?: string;
      epra_cert_ref?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; project: EnergyInstallProjectRecord }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/projects',
      token,
      payload,
      'en_proj'
    );
  },

  addProjectMilestone(
    projectId: string,
    payload: {
      title: string;
      billing_pct_bps?: number;
      amount_minor: number;
      apply_vat?: boolean;
      target_date?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; milestone: EnergyInstallMilestoneRecord }> {
    return energyRequest(
      'POST',
      `/api/v2/energy-solar/projects/${encodeURIComponent(projectId)}/milestones`,
      token,
      payload,
      'en_ms'
    );
  },

  logProjectLabour(
    projectId: string,
    payload: {
      technician_name: string;
      task_description?: string;
      work_date?: string;
      hours: number;
      hourly_rate_minor: number;
      paid_cash?: boolean;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    labour_log: EnergyInstallLabourLogRecord;
    journal_id: string | null;
  }> {
    return energyRequest(
      'POST',
      `/api/v2/energy-solar/projects/${encodeURIComponent(projectId)}/labour`,
      token,
      payload,
      'en_lab'
    );
  },

  billProjectMilestone(
    projectId: string,
    milestoneId: string,
    payload: {
      completed_date?: string;
      wip_cost_release_minor?: number;
      mark_commissioned?: boolean;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    milestone_id: string;
    billed_total_minor: number;
    journal_id: string | null;
  }> {
    return energyRequest(
      'POST',
      `/api/v2/energy-solar/projects/${encodeURIComponent(projectId)}/milestones/${encodeURIComponent(milestoneId)}/bill`,
      token,
      payload,
      'en_bill'
    );
  },

  registerEquipment(
    payload: {
      serial_no: string;
      equipment_type: EnergyEquipmentType;
      brand_model: string;
      rated_spec?: string;
      project_id?: string;
      customer_name?: string;
      customer_phone?: string;
      purchase_date?: string;
      commission_date?: string;
      warranty_months?: number;
      supplier_name?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; equipment: EnergyEquipmentRecord }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/equipment',
      token,
      payload,
      'en_equip'
    );
  },

  fileWarrantyClaim(
    equipmentId: string,
    payload: {
      issue_summary: string;
      claim_date?: string;
      resolution_type?: EnergyWarrantyResolutionType;
      replacement_serial_no?: string;
      claim_cost_minor?: number;
      use_warranty_reserve?: boolean;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; claim: EnergyWarrantyClaimRecord; journal_id: string | null }> {
    return energyRequest(
      'POST',
      `/api/v2/energy-solar/equipment/${encodeURIComponent(equipmentId)}/claims`,
      token,
      payload,
      'en_claim'
    );
  },

  createMaintenanceContract(
    payload: {
      site_name: string;
      customer_name: string;
      customer_phone?: string;
      project_id?: string;
      frequency: EnergyMaintenanceFrequency;
      fee_minor: number;
      apply_vat?: boolean;
      sla_response_hours?: number;
      start_date?: string;
      end_date?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; contract: EnergyMaintenanceContractRecord }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/maintenance',
      token,
      payload,
      'en_maint'
    );
  },

  logMaintenanceVisit(
    contractId: string,
    payload: {
      visit_date?: string;
      technician_name: string;
      findings: string;
      kwh_generation_check?: string;
      payment_method?: EnergyVisitPaymentMethod;
      billed_minor?: number;
      tax_minor?: number;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    visit: EnergyMaintenanceVisitRecord;
    journal_id: string | null;
  }> {
    return energyRequest(
      'POST',
      `/api/v2/energy-solar/maintenance/${encodeURIComponent(contractId)}/visits`,
      token,
      payload,
      'en_visit'
    );
  },

  createPaygPlan(
    payload: {
      customer_name: string;
      customer_phone?: string;
      equipment_serial?: string;
      device_lock_id?: string;
      principal_minor: number;
      deposit_minor?: number;
      cost_minor?: number;
      installment_count: number;
      interval_days?: number;
      deposit_method?: EnergyPaymentMethod;
      start_date?: string;
      grace_days?: number;
      lockout_days?: number;
      late_fee_bps?: number;
      apply_vat?: boolean;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    plan: EnergyPaygPlanRecord;
    installments: EnergyPaygInstallmentRecord[];
    journal_id: string | null;
  }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/payg/plans',
      token,
      payload,
      'en_payg'
    );
  },

  recordPaygPayment(
    payload: {
      plan_id: string;
      amount_minor: number;
      payment_method: EnergyPaymentMethod;
      payment_reference?: string;
      payment_date?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    payment: EnergyPaygPaymentRecord;
    new_balance_minor: number;
    lock_status: string;
    generated_token_code: string;
    journal_id: string | null;
  }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/payg/payments',
      token,
      payload,
      'en_ppay'
    );
  },

  evaluatePaygArrears(
    payload: { as_of_date?: string },
    token?: string | null
  ): Promise<{
    ok: boolean;
    as_of_date: string;
    evaluated_plans_count: number;
    updated_plans_count: number;
    newly_locked_count: number;
    warning_count: number;
    late_fee_total_minor: number;
  }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/payg/evaluate-arrears',
      token,
      payload,
      'en_arrear'
    );
  },

  saveLpgCylinder(
    payload: {
      brand_name: string;
      size_kg: LpgSizeKg;
      valve_type?: LpgValveType;
      full_qty: number;
      empty_qty: number;
      defective_qty?: number;
      deposit_per_cylinder_minor: number;
      refill_price_minor: number;
      refill_cost_minor: number;
      kebs_cert_ref?: string;
      verification_status?: EnergyPolicyVerificationStatus;
    },
    token?: string | null
  ): Promise<{ ok: boolean; cylinder: EnergyLpgCylinderRecord }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/lpg/cylinders',
      token,
      payload,
      'en_lpgc'
    );
  },

  recordLpgTransaction(
    payload: {
      cylinder_id: string;
      tx_type: LpgTransactionType;
      qty: number;
      customer_name?: string;
      customer_phone?: string;
      unit_deposit_minor?: number;
      include_gas?: boolean;
      apply_vat?: boolean;
      payment_method: EnergyPaymentMethod;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    transaction: EnergyLpgTransactionRecord;
    new_deposit_liability_minor: number;
    journal_id: string | null;
  }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/lpg/transactions',
      token,
      payload,
      'en_lpgtx'
    );
  },

  saveFuelPump(
    payload: {
      pump_code: string;
      nozzle_code: string;
      fuel_grade: FuelGrade;
      tank_name?: string;
      current_meter_litres: number;
      unit_price_minor: number;
      cost_price_minor: number;
      epra_calibration_cert?: string;
      verification_status?: EnergyPolicyVerificationStatus;
    },
    token?: string | null
  ): Promise<{ ok: boolean; pump: EnergyFuelPumpRecord }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/fuel/pumps',
      token,
      payload,
      'en_pump'
    );
  },

  reconcileFuelShift(
    payload: {
      pump_id: string;
      shift_date?: string;
      attendant_name: string;
      opening_meter_litres?: number;
      closing_meter_litres: number;
      test_return_litres?: number;
      unit_price_minor?: number;
      cost_price_minor?: number;
      cash_collected_minor: number;
      mpesa_collected_minor: number;
      card_collected_minor: number;
      credit_collected_minor: number;
      apply_vat?: boolean;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    reconciliation: EnergyFuelShiftReconRecord;
    journal_id: string | null;
  }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/fuel/reconcile',
      token,
      payload,
      'en_recon'
    );
  },

  saveLcoeScenario(
    payload: {
      scenario_name: string;
      system_kwp_x100: number;
      capex_minor: number;
      annual_opex_minor: number;
      replacement_minor: number;
      replacement_year: number;
      annual_yield_kwh: number;
      degradation_bps: number;
      discount_rate_bps: number;
      project_life_years: number;
      grid_tariff_minor_per_kwh: number;
      grid_escalation_bps: number;
      computed_payback_years_x100: number;
      computed_roi_pct_bps: number;
      computed_lcoe_minor_per_kwh: number;
      computed_npv_minor: number;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; scenario: EnergyLcoeScenarioRecord }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/lcoe-scenarios',
      token,
      payload,
      'en_lcoe'
    );
  },

  saveLicence(
    payload: {
      authority: EnergyRegulatorAuthority;
      licence_category: EnergyLicenceCategory;
      licence_number?: string;
      holder_name: string;
      issued_date?: string;
      expiry_date?: string;
      verification_status?: EnergyPolicyVerificationStatus;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; licence: EnergyRegulatorLicenceRecord }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/licences',
      token,
      payload,
      'en_lic'
    );
  },

  savePolicyRule(
    payload: {
      rule_key: EnergyPolicyRuleKey;
      value_int: number;
      text_value?: string | null;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: EnergyPolicyVerificationStatus;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    resolved_policy: ResolvedEnergyPolicy;
    policies: EnergyPolicyRuleRecord[];
  }> {
    return energyRequest(
      'POST',
      '/api/v2/energy-solar/policies',
      token,
      payload,
      'en_pol'
    );
  },
};
