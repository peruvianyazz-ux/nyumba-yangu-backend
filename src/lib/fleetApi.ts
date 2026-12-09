import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  FleetBoardingStatus,
  FleetBootstrapResponse,
  FleetCommissionRuleRecord,
  FleetCommissionType,
  FleetDriverRecord,
  FleetDriverStatus,
  FleetFareBand,
  FleetFareTableRecord,
  FleetFuelLogRecord,
  FleetFuelType,
  FleetMaintenanceScheduleRecord,
  FleetOfflineBatchSyncResult,
  FleetPaymentMethod,
  FleetPayoutMethod,
  FleetPolicyRuleKey,
  FleetPolicyRuleRecord,
  FleetRouteRecord,
  FleetRouteStopRecord,
  FleetServiceLogRecord,
  FleetTaxRuleRecord,
  FleetTicketRecord,
  FleetTripDirection,
  FleetTripRecord,
  FleetTripStatus,
  FleetTyreRecord,
  FleetTyreStatus,
  FleetVehicleClass,
  FleetVehicleRecord,
  FleetVehicleStatus,
  FleetVerificationStatus,
} from '../shared/fleet/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function fleetRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'flt'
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
    parsed = {};
  }

  if (!res.ok) {
    const errObj =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { code?: string; message?: string })
        : null;
    const message =
      errObj?.message ||
      (typeof parsed.error === 'string' ? parsed.error : '') ||
      `Request failed (${res.status})`;
    throw new ApiHttpError(
      res.status,
      message,
      errObj?.code || (typeof parsed.code === 'string' ? parsed.code : undefined)
    );
  }

  return parsed as T;
}

export const fleetApi = {
  getBootstrap(token?: string | null, asOfDate?: string): Promise<FleetBootstrapResponse> {
    const qs = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : '';
    return fleetRequest<FleetBootstrapResponse>('GET', `/api/v2/fleet/bootstrap${qs}`, token);
  },

  savePolicyRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      rule_key: FleetPolicyRuleKey;
      value_int: number;
      value_text?: string | null;
      unit?: string;
      effective_from: string;
      verification_status?: FleetVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; policy: FleetPolicyRuleRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/policies', token, payload, 'flt_pol');
  },

  saveTaxRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      tax_code: string;
      label: string;
      rate_bps: number;
      tax_inclusive?: boolean;
      output_account_code?: string;
      effective_from: string;
      verification_status?: FleetVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; tax_rule: FleetTaxRuleRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/tax-rules', token, payload, 'flt_tax');
  },

  saveVehicle(
    token: string | null | undefined,
    payload: {
      id?: string;
      reg_plate: string;
      vehicle_class: FleetVehicleClass;
      make_model: string;
      model_year?: number | null;
      seat_capacity: number;
      fuel_type: FleetFuelType;
      tank_capacity_litres?: number;
      current_odometer_km: number;
      target_efficiency_x100?: number;
      insurance_provider?: string;
      insurance_policy_no?: string;
      insurance_expiry_date?: string;
      ntsa_inspection_expiry_date?: string;
      tlb_psv_expiry_date?: string;
      speed_governor_expiry_date?: string;
      default_route_id?: string;
      status?: FleetVehicleStatus;
      verification_status?: FleetVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; vehicle: FleetVehicleRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/vehicles', token, payload, 'flt_veh');
  },

  saveDriver(
    token: string | null | undefined,
    payload: {
      id?: string;
      driver_code?: string;
      full_name: string;
      phone?: string;
      national_id_ref?: string;
      licence_no?: string;
      licence_class?: string;
      licence_expiry_date?: string;
      psv_badge_no?: string;
      psv_badge_expiry_date?: string;
      assigned_vehicle_id?: string;
      default_commission_bps?: number;
      status?: FleetDriverStatus;
      verification_status?: FleetVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; driver: FleetDriverRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/drivers', token, payload, 'flt_drv');
  },

  saveMaintenanceSchedule(
    token: string | null | undefined,
    payload: {
      id?: string;
      vehicle_id: string;
      service_type: string;
      interval_km: number;
      interval_days: number;
      last_service_km?: number;
      last_service_date?: string;
      next_due_km?: number;
      next_due_date?: string;
      est_cost_minor?: number;
      notes?: string;
    }
  ): Promise<{ ok: boolean; schedule: FleetMaintenanceScheduleRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/maintenance-schedules', token, payload, 'flt_msched');
  },

  recordServiceLog(
    token: string | null | undefined,
    payload: {
      vehicle_id: string;
      schedule_id?: string;
      service_date: string;
      odometer_km: number;
      service_type: string;
      vendor_name?: string;
      parts_cost_minor: number;
      labour_cost_minor: number;
      tax_minor?: number;
      total_cost_minor?: number;
      vat_eligible?: boolean;
      payment_method: FleetPaymentMethod;
      notes?: string;
    }
  ): Promise<{ ok: boolean; service_log: FleetServiceLogRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/service-logs', token, payload, 'flt_svc');
  },

  saveTyre(
    token: string | null | undefined,
    payload: {
      id?: string;
      vehicle_id: string;
      serial_no: string;
      brand_size: string;
      wheel_position: string;
      install_date: string;
      install_odometer_km: number;
      current_odometer_km: number;
      tread_depth_mm_x10: number;
      expected_life_km: number;
      purchase_cost_minor: number;
      retread_count?: number;
      status: FleetTyreStatus;
      payment_method?: FleetPaymentMethod;
      retired_date?: string;
      notes?: string;
    }
  ): Promise<{ ok: boolean; tyre: FleetTyreRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/tyres', token, payload, 'flt_tyr');
  },

  recordFuelLog(
    token: string | null | undefined,
    payload: {
      vehicle_id: string;
      driver_id?: string;
      trip_id?: string;
      fill_date: string;
      station_name?: string;
      fuel_type?: FleetFuelType;
      litres_milli: number;
      unit_price_minor?: number;
      tax_minor?: number;
      total_cost_minor: number;
      vat_eligible?: boolean;
      odometer_km: number;
      prev_odometer_km?: number;
      full_tank?: boolean;
      payment_method: FleetPaymentMethod;
      notes?: string;
    }
  ): Promise<{ ok: boolean; fuel_log: FleetFuelLogRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/fuel-logs', token, payload, 'flt_fuel');
  },

  saveRoute(
    token: string | null | undefined,
    payload: {
      id?: string;
      route_code?: string;
      curated_corridor_id?: string;
      name: string;
      origin_county: string;
      origin_town: string;
      destination_county: string;
      destination_town: string;
      mode: string;
      distance_km: number;
      est_duration_mins: number;
      base_fare_minor: number;
      parcel_base_fare_minor?: number;
      stops?: Array<{
        id?: string;
        stop_order: number;
        stage_name: string;
        county?: string;
        town?: string;
        distance_from_origin_km: number;
        cumulative_mins: number;
        boarding_allowed?: boolean;
        alighting_allowed?: boolean;
      }>;
      notes?: string;
    }
  ): Promise<{ ok: boolean; route: FleetRouteRecord; stops: FleetRouteStopRecord[] }> {
    return fleetRequest('POST', '/api/v2/fleet/routes', token, payload, 'flt_rt');
  },

  importKenyaCorridors(
    token: string | null | undefined,
    corridorIds: string[]
  ): Promise<{ ok: boolean; imported_count: number; routes: FleetRouteRecord[] }> {
    return fleetRequest(
      'POST',
      '/api/v2/fleet/routes/import-corridors',
      token,
      { corridor_ids: corridorIds },
      'flt_imp'
    );
  },

  saveFareRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      route_id: string;
      origin_stop_id: string;
      destination_stop_id: string;
      vehicle_class: string;
      fare_band: FleetFareBand;
      fare_minor: number;
      min_fare_minor?: number;
      max_fare_minor?: number;
      tax_code?: string;
      effective_from: string;
      verification_status?: FleetVerificationStatus;
    }
  ): Promise<{ ok: boolean; fare_rule: FleetFareTableRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/fare-tables', token, payload, 'flt_fare');
  },

  createTrip(
    token: string | null | undefined,
    payload: {
      route_id: string;
      vehicle_id: string;
      driver_id?: string;
      trip_date: string;
      departure_time: string;
      eta_time?: string;
      direction?: FleetTripDirection;
      fare_band?: FleetFareBand;
      start_odometer_km?: number;
      stage_levy_minor?: number;
      notes?: string;
    }
  ): Promise<{ ok: boolean; trip: FleetTripRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/trips', token, payload, 'flt_trp');
  },

  updateTripStatus(
    token: string | null | undefined,
    payload: {
      trip_id: string;
      status: FleetTripStatus;
      start_odometer_km?: number;
      end_odometer_km?: number;
      stage_levy_minor?: number;
      other_expense_minor?: number;
      payment_method?: FleetPaymentMethod;
    }
  ): Promise<{ ok: boolean; trip: FleetTripRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/trips/status', token, payload, 'flt_trps');
  },

  issueTicket(
    token: string | null | undefined,
    payload: {
      trip_id: string;
      ticket_uuid?: string;
      origin_stop_id?: string;
      destination_stop_id?: string;
      origin_stage_name?: string;
      destination_stage_name?: string;
      seat_no: string;
      passenger_name: string;
      passenger_phone?: string;
      next_of_kin_name?: string;
      next_of_kin_phone?: string;
      fare_band?: FleetFareBand;
      gross_fare_minor?: number;
      tax_code?: string;
      payment_method: FleetPaymentMethod;
      payment_ref?: string;
      issued_offline?: boolean;
    }
  ): Promise<{ ok: boolean; ticket: FleetTicketRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/tickets', token, payload, 'flt_tkt');
  },

  syncOfflineTicketBatch(
    token: string | null | undefined,
    tickets: Array<Record<string, unknown>>
  ): Promise<{
    ok: boolean;
    synced_count: number;
    conflict_count: number;
    failed_count: number;
    results: FleetOfflineBatchSyncResult[];
  }> {
    return fleetRequest(
      'POST',
      '/api/v2/fleet/tickets/sync-batch',
      token,
      { tickets },
      'flt_sync'
    );
  },

  updateBoardingStatus(
    token: string | null | undefined,
    payload: { ticket_id: string; boarding_status: Exclude<FleetBoardingStatus, 'VOID'> }
  ): Promise<{ ok: boolean; ticket: FleetTicketRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/tickets/boarding', token, payload, 'flt_brd');
  },

  voidTicket(
    token: string | null | undefined,
    payload: { ticket_id: string; void_reason?: string; void_date?: string }
  ): Promise<{ ok: boolean; ticket: FleetTicketRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/tickets/void', token, payload, 'flt_void');
  },

  saveCommissionRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      driver_id: string;
      route_id: string;
      commission_type: FleetCommissionType;
      rate_bps: number;
      flat_minor: number;
      effective_from: string;
      verification_status?: FleetVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; commission_rule: FleetCommissionRuleRecord }> {
    return fleetRequest('POST', '/api/v2/fleet/commission-rules', token, payload, 'flt_cr');
  },

  payoutDriverCommissions(
    token: string | null | undefined,
    payload: { driver_id: string; payment_method: FleetPayoutMethod; payout_date?: string }
  ): Promise<{
    ok: boolean;
    driver_id: string;
    driver_name: string;
    entries_paid: number;
    payout_minor: number;
    journal_id: string;
  }> {
    return fleetRequest('POST', '/api/v2/fleet/commissions/payout', token, payload, 'flt_pay');
  },
};
