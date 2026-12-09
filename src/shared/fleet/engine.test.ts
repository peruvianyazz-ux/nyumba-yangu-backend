import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFleetCommissionAccrualJournalInput,
  buildFleetCommissionPayoutJournalInput,
  buildFleetFuelJournalInput,
  buildFleetServiceJournalInput,
  buildFleetStageLevyJournalInput,
  buildFleetTicketJournalInput,
  buildFleetTicketVoidJournalInput,
  computeComplianceAlerts,
  computeDriverCommissionMinor,
  computeFleetAnalyticsReport,
  computeFuelEfficiencyMetrics,
  computeTaxSplitMinor,
  computeTyreCostPerKm,
  generateSeatLayout,
  resolveEffectiveDriverCommissionRule,
  resolveEffectiveFleetPolicy,
  resolveEffectiveFleetTaxRule,
  resolveStageFareMinor,
} from './engine.ts';
import type {
  FleetCommissionEntryRecord,
  FleetCommissionRuleRecord,
  FleetDriverRecord,
  FleetFareTableRecord,
  FleetFuelLogRecord,
  FleetMaintenanceScheduleRecord,
  FleetPolicyRuleRecord,
  FleetRouteRecord,
  FleetRouteStopRecord,
  FleetServiceLogRecord,
  FleetTaxRuleRecord,
  FleetTicketRecord,
  FleetTripRecord,
  FleetTyreRecord,
  FleetVehicleRecord,
} from './types.ts';

test('seat map layout generator builds standard 14-seater matatu and 33-seater minibus layouts', () => {
  const matatu = generateSeatLayout(14, 'MATATU_14');
  assert.equal(matatu.seat_numbers.length, 14);
  assert.deepEqual(matatu.seat_numbers.slice(0, 3), ['1', '2', '3']);
  assert.ok(matatu.cells.some((c) => c.kind === 'DRIVER'));
  assert.ok(matatu.cells.some((c) => c.kind === 'DOOR'));

  const minibus = generateSeatLayout(33, 'MINIBUS_33');
  assert.equal(minibus.seat_numbers.length, 33);
  assert.equal(minibus.cols, 5);
});

test('compliance alerts flag expired and due-soon vehicle, driver, and maintenance items', () => {
  const policies: FleetPolicyRuleRecord[] = [
    {
      id: 'p1',
      business_id: 'biz_1',
      branch_id: '*',
      rule_key: 'INSURANCE_ALERT_DAYS',
      value_int: 30,
      unit: 'days',
      effective_from: '2025-01-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
    {
      id: 'p2',
      business_id: 'biz_1',
      branch_id: '*',
      rule_key: 'SERVICE_ALERT_KM',
      value_int: 500,
      unit: 'km',
      effective_from: '2025-01-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
  ];
  const vehicles: FleetVehicleRecord[] = [
    {
      id: 'veh_1',
      business_id: 'biz_1',
      branch_id: 'main',
      reg_plate: 'TEST-101A',
      vehicle_class: 'MATATU_14',
      make_model: 'Toyota Hiace',
      seat_capacity: 14,
      seat_layout_json: '{}',
      fuel_type: 'DIESEL',
      tank_capacity_litres: 65,
      current_odometer_km: 124_700,
      target_efficiency_x100: 900,
      insurance_expiry_date: '2025-05-01', // expired relative to 2025-05-10
      ntsa_inspection_expiry_date: '2025-05-25', // due soon (15d)
      tlb_psv_expiry_date: '2025-12-01', // ok
      status: 'ACTIVE',
      verification_status: 'VERIFIED',
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
  ];
  const drivers: FleetDriverRecord[] = [
    {
      id: 'drv_1',
      business_id: 'biz_1',
      branch_id: 'main',
      driver_code: 'DRV-01',
      full_name: 'Peter Kamau',
      licence_expiry_date: '2025-05-20', // due soon (10d)
      psv_badge_expiry_date: '2025-04-30', // expired
      default_commission_bps: 1000,
      status: 'ACTIVE',
      verification_status: 'VERIFIED',
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
  ];
  const schedules: FleetMaintenanceScheduleRecord[] = [
    {
      id: 'sched_1',
      business_id: 'biz_1',
      branch_id: 'main',
      vehicle_id: 'veh_1',
      service_type: 'Oil & Filter Service',
      interval_km: 5000,
      interval_days: 90,
      last_service_km: 120_000,
      next_due_km: 125_000, // 300 km remaining <= 500 km alert
      next_due_date: '2025-06-30',
      est_cost_minor: 850_000,
      active: 1,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
  ];

  const alerts = computeComplianceAlerts({
    business_id: 'biz_1',
    branch_id: 'main',
    as_of_date: '2025-05-10',
    vehicles,
    drivers,
    schedules,
    policies,
  });

  assert.equal(alerts.filter((a) => a.severity === 'EXPIRED').length, 2);
  assert.equal(alerts.filter((a) => a.severity === 'DUE_SOON').length, 3);
  assert.equal(alerts[0].severity, 'EXPIRED');
});

test('fuel efficiency, tyre cost per km, effective-dated fare resolution & Kenya corridor fallback', () => {
  const fuelMetrics = computeFuelEfficiencyMetrics({
    prev_odometer_km: 100_000,
    odometer_km: 100_450,
    litres_milli: 50_000, // 50.000 L
    total_cost_minor: 900_000, // KES 9,000
    full_tank: true,
  });
  assert.equal(fuelMetrics.distance_km, 450);
  assert.equal(fuelMetrics.efficiency_x100, 900); // 9.00 km/L
  assert.equal(fuelMetrics.cost_per_km_minor, 2000); // KES 20.00/km

  const tyre: FleetTyreRecord = {
    id: 'tyr_1',
    business_id: 'biz_1',
    branch_id: 'main',
    vehicle_id: 'veh_1',
    serial_no: 'MICH-991',
    brand_size: '215/75R16',
    wheel_position: 'REAR_LEFT',
    install_date: '2025-01-01',
    install_odometer_km: 100_000,
    current_odometer_km: 120_000,
    tread_depth_mm_x10: 85,
    expected_life_km: 60_000,
    purchase_cost_minor: 2_400_000, // KES 24,000
    retread_count: 0,
    status: 'IN_SERVICE',
    payment_method: 'bank',
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
  };
  const tyreMetrics = computeTyreCostPerKm(tyre, 124_000);
  assert.equal(tyreMetrics.km_run, 24_000);
  assert.equal(tyreMetrics.cost_per_km_minor, 100); // KES 1.00/km
  assert.equal(tyreMetrics.remaining_life_km, 36_000);

  const route: FleetRouteRecord = {
    id: 'rt_nakuru',
    business_id: 'biz_1',
    branch_id: 'main',
    route_code: 'NBO-NKR',
    curated_corridor_id: 'rt-nbo-nakuru',
    name: 'Nairobi CBD -> Nakuru',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Nakuru',
    destination_town: 'Nakuru',
    mode: 'matatu',
    distance_km: 158,
    est_duration_mins: 165,
    base_fare_minor: 60_000, // KES 600
    parcel_base_fare_minor: 30_000,
    active: 1,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
  };
  const stops: FleetRouteStopRecord[] = [
    {
      id: 'st_nbo',
      business_id: 'biz_1',
      route_id: 'rt_nakuru',
      stop_order: 1,
      stage_name: 'Nairobi CBD',
      distance_from_origin_km: 0,
      cumulative_mins: 0,
      boarding_allowed: 1,
      alighting_allowed: 0,
      created_at: '2025-01-01T00:00:00Z',
    },
    {
      id: 'st_naivasha',
      business_id: 'biz_1',
      route_id: 'rt_nakuru',
      stop_order: 2,
      stage_name: 'Naivasha',
      distance_from_origin_km: 90,
      cumulative_mins: 95,
      boarding_allowed: 1,
      alighting_allowed: 1,
      created_at: '2025-01-01T00:00:00Z',
    },
    {
      id: 'st_nkr',
      business_id: 'biz_1',
      route_id: 'rt_nakuru',
      stop_order: 3,
      stage_name: 'Nakuru',
      distance_from_origin_km: 158,
      cumulative_mins: 165,
      boarding_allowed: 0,
      alighting_allowed: 1,
      created_at: '2025-01-01T00:00:00Z',
    },
  ];
  const fareTables: FleetFareTableRecord[] = [
    {
      id: 'ft_peak',
      business_id: 'biz_1',
      branch_id: '*',
      route_id: 'rt_nakuru',
      origin_stop_id: 'st_nbo',
      destination_stop_id: 'st_nkr',
      vehicle_class: 'MATATU_14',
      fare_band: 'PEAK',
      fare_minor: 80_000,
      min_fare_minor: 70_000,
      max_fare_minor: 90_000,
      effective_from: '2025-05-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2025-05-01T00:00:00Z',
      updated_at: '2025-05-01T00:00:00Z',
    },
  ];

  const exactPeak = resolveStageFareMinor({
    business_id: 'biz_1',
    branch_id: 'main',
    fare_tables: fareTables,
    route,
    stops,
    origin_stop_id: 'st_nbo',
    destination_stop_id: 'st_nkr',
    vehicle_class: 'MATATU_14',
    fare_band: 'PEAK',
    as_of_date: '2025-05-10',
  });
  assert.equal(exactPeak.fare_minor, 80_000);
  assert.equal(exactPeak.source, 'FARE_TABLE');

  // Intermediate stop fallback proportional to distance (90/158 * 60000 = 34177 -> 34200)
  const intermediate = resolveStageFareMinor({
    business_id: 'biz_1',
    branch_id: 'main',
    fare_tables: fareTables,
    route,
    stops,
    origin_stop_id: 'st_nbo',
    destination_stop_id: 'st_naivasha',
    vehicle_class: 'MATATU_14',
    fare_band: 'STANDARD',
    as_of_date: '2025-05-10',
  });
  assert.equal(intermediate.source, 'ROUTE_STAGE_PROP');
  assert.ok(intermediate.fare_minor > 30_000 && intermediate.fare_minor < 40_000);

  // Corridor fallback when base_fare_minor = 0
  const corridorFallback = resolveStageFareMinor({
    business_id: 'biz_1',
    branch_id: 'main',
    fare_tables: [],
    route: { ...route, base_fare_minor: 0 },
    vehicle_class: 'MATATU_14',
    fare_band: 'STANDARD',
    as_of_date: '2025-05-10',
  });
  assert.equal(corridorFallback.source, 'KENYA_CORRIDOR');
  assert.ok(corridorFallback.fare_minor > 0);
});

test('balanced double-entry journals validate through erpAccounting for every fleet event', () => {
  const ticketJ = buildFleetTicketJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-05-10',
    ticketId: 'tkt_1',
    ticketNo: 'TKT-250510-01',
    fareBand: 'PARCEL',
    paymentMethod: 'mpesa',
    grossFareMinor: 116_000,
    netFareMinor: 100_000,
    taxMinor: 16_000,
  });
  assert.equal(ticketJ.journal_entry.total_debit_kes, 1160);
  assert.equal(ticketJ.journal_entry.total_credit_kes, 1160);
  assert.equal(ticketJ.journal_input.lines[1].account_code, '4025');

  const voidJ = buildFleetTicketVoidJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-05-10',
    ticketId: 'tkt_1',
    ticketNo: 'TKT-250510-01',
    paymentMethod: 'mpesa',
    grossFareMinor: 116_000,
    netFareMinor: 100_000,
    taxMinor: 16_000,
  });
  assert.equal(voidJ.journal_entry.total_debit_kes, 1160);
  assert.equal(voidJ.journal_entry.total_credit_kes, 1160);

  const fuelJ = buildFleetFuelJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-05-10',
    fuelLogId: 'fuel_1',
    regPlate: 'TEST-101A',
    paymentMethod: 'cash',
    totalCostMinor: 580_000,
    taxMinor: 80_000,
    vatEligible: true,
  });
  assert.equal(fuelJ.journal_entry.total_debit_kes, 5800);
  assert.equal(fuelJ.journal_entry.total_credit_kes, 5800);

  const svcJ = buildFleetServiceJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-05-10',
    serviceLogId: 'svc_1',
    regPlate: 'TEST-101A',
    serviceType: 'Brake Pads & Oil',
    paymentMethod: 'bank',
    totalCostMinor: 1_200_000,
    taxMinor: 0,
    vatEligible: false,
  });
  assert.equal(svcJ.journal_entry.total_debit_kes, 12000);
  assert.equal(svcJ.journal_entry.total_credit_kes, 12000);

  const levyJ = buildFleetStageLevyJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-05-10',
    tripId: 'trp_1',
    tripNo: 'TRP-001',
    stageLevyMinor: 50_000,
    otherExpenseMinor: 20_000,
    paymentMethod: 'cash',
  });
  assert.equal(levyJ.journal_entry.total_debit_kes, 700);
  assert.equal(levyJ.journal_entry.total_credit_kes, 700);

  const commAccrJ = buildFleetCommissionAccrualJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-05-10',
    commissionEntryId: 'ce_1',
    tripId: 'trp_1',
    driverName: 'Peter Kamau',
    commissionMinor: 80_000,
  });
  assert.equal(commAccrJ.journal_entry.total_debit_kes, 800);
  assert.equal(commAccrJ.journal_entry.total_credit_kes, 800);

  const commPayJ = buildFleetCommissionPayoutJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-05-10',
    payoutRefId: 'pay_1',
    driverName: 'Peter Kamau',
    payoutMinor: 80_000,
    paymentMethod: 'mpesa',
  });
  assert.equal(commPayJ.journal_entry.total_debit_kes, 800);
  assert.equal(commPayJ.journal_entry.total_credit_kes, 800);
});

test('driver commission rules and analytics reports (cost/km, cost/pax, load factor, empty seats, profitability)', () => {
  const rules: FleetCommissionRuleRecord[] = [
    {
      id: 'cr_driver_route',
      business_id: 'biz_1',
      branch_id: '*',
      driver_id: 'drv_1',
      route_id: 'rt_1',
      commission_type: 'PERCENT_BPS',
      rate_bps: 1200, // 12%
      flat_minor: 0,
      effective_from: '2025-01-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
  ];
  const resolved = resolveEffectiveDriverCommissionRule(rules, {
    business_id: 'biz_1',
    branch_id: 'main',
    driver_id: 'drv_1',
    route_id: 'rt_1',
    as_of_date: '2025-05-10',
  });
  const comm = computeDriverCommissionMinor({ base_fare_minor: 100_000, rule: resolved });
  assert.equal(comm.commission_minor, 12_000);

  const report = computeFleetAnalyticsReport({
    as_of_date: '2025-05-10',
    vehicles: [
      {
        id: 'veh_1',
        business_id: 'biz_1',
        branch_id: 'main',
        reg_plate: 'TEST-101A',
        vehicle_class: 'MATATU_14',
        make_model: 'Hiace',
        seat_capacity: 14,
        seat_layout_json: '{}',
        fuel_type: 'DIESEL',
        tank_capacity_litres: 65,
        current_odometer_km: 100_200,
        target_efficiency_x100: 900,
        status: 'ACTIVE',
        verification_status: 'VERIFIED',
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      },
    ],
    routes: [
      {
        id: 'rt_1',
        business_id: 'biz_1',
        branch_id: 'main',
        route_code: 'NBO-THK',
        name: 'Nairobi -> Thika',
        origin_county: 'Nairobi',
        origin_town: 'Nairobi CBD',
        destination_county: 'Kiambu',
        destination_town: 'Thika',
        mode: 'matatu',
        distance_km: 45,
        est_duration_mins: 65,
        base_fare_minor: 15_000,
        parcel_base_fare_minor: 0,
        active: 1,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      },
    ],
    trips: [
      {
        id: 'trp_1',
        business_id: 'biz_1',
        branch_id: 'main',
        trip_no: 'TRP-1',
        route_id: 'rt_1',
        vehicle_id: 'veh_1',
        driver_id: 'drv_1',
        trip_date: '2025-05-10',
        departure_time: '08:00',
        direction: 'OUTBOUND',
        fare_band: 'STANDARD',
        seats_total: 14,
        seat_map_json: '{}',
        start_odometer_km: 100_000,
        end_odometer_km: 100_045,
        stage_levy_minor: 20_000,
        other_expense_minor: 0,
        status: 'COMPLETED',
        created_at: '2025-05-10T00:00:00Z',
        updated_at: '2025-05-10T00:00:00Z',
      },
    ],
    tickets: Array.from({ length: 10 }).map((_, idx) => ({
      id: `tkt_${idx}`,
      business_id: 'biz_1',
      branch_id: 'main',
      trip_id: 'trp_1',
      ticket_no: `T-${idx}`,
      ticket_uuid: `uuid-${idx}`,
      route_id: 'rt_1',
      vehicle_id: 'veh_1',
      origin_stage_name: 'Nairobi CBD',
      destination_stage_name: 'Thika',
      seat_no: String(idx + 1),
      passenger_name: `Pax ${idx + 1}`,
      fare_band: 'STANDARD',
      gross_fare_minor: 15_000,
      tax_minor: 0,
      net_fare_minor: 15_000,
      payment_method: 'mpesa',
      boarding_status: 'BOARDED',
      issued_offline: 0,
      issued_at: '2025-05-10T07:50:00Z',
      created_at: '2025-05-10T07:50:00Z',
      updated_at: '2025-05-10T07:50:00Z',
    })),
    fuel_logs: [
      {
        id: 'fl_1',
        business_id: 'biz_1',
        branch_id: 'main',
        vehicle_id: 'veh_1',
        fill_date: '2025-05-10',
        fuel_type: 'DIESEL',
        litres_milli: 5_000,
        unit_price_minor: 18_000,
        tax_minor: 0,
        total_cost_minor: 90_000,
        vat_eligible: 0,
        odometer_km: 100_045,
        prev_odometer_km: 100_000,
        distance_km: 45,
        efficiency_x100: 900,
        cost_per_km_minor: 2_000,
        full_tank: 1,
        payment_method: 'mpesa',
        created_at: '2025-05-10T10:00:00Z',
      },
    ],
    service_logs: [] as FleetServiceLogRecord[],
    tyres: [],
    commission_entries: [
      {
        id: 'ce_1',
        business_id: 'biz_1',
        branch_id: 'main',
        driver_id: 'drv_1',
        driver_name: 'Peter Kamau',
        trip_id: 'trp_1',
        entry_date: '2025-05-10',
        gross_fare_minor: 150_000,
        commission_bps: 1200,
        commission_minor: 18_000,
        status: 'ACCRUED',
        created_at: '2025-05-10T08:00:00Z',
      },
    ] as FleetCommissionEntryRecord[],
    alerts: [],
    policies: [],
    tax_rules: [],
    commission_rules: rules,
  });

  // 10 / 14 seats sold = 7143 bps (~71.43%)
  assert.equal(report.total_tickets_sold, 10);
  assert.equal(report.total_empty_seats, 4);
  assert.equal(report.overall_load_factor_bps, 7143);
  assert.equal(report.est_empty_seat_opportunity_minor, 60_000); // 4 * 15,000
  // Operating costs = 90,000 fuel + 20,000 levy + 18,000 comm = 128,000
  assert.equal(report.total_operating_cost_minor, 128_000);
  assert.equal(report.fleet_net_profit_minor, 22_000); // 150,000 - 128,000
  assert.equal(report.cost_per_passenger_minor, 12_800); // 128,000 / 10
  assert.equal(report.cost_per_km_minor, Math.round(128_000 / 45));
  assert.equal(report.by_route[0].empty_seats, 4);
  assert.equal(report.empty_seat_trips[0].trip_no, 'TRP-1');

  // Verify tax & policy resolvers work cleanly
  const split = computeTaxSplitMinor({ amount_minor: 116_000, rate_bps: 1600, tax_inclusive: true });
  assert.equal(split.net_minor, 100_000);
  assert.equal(split.tax_minor, 16_000);

  const policy = resolveEffectiveFleetPolicy([], {
    business_id: 'biz_1',
    branch_id: 'main',
    rule_key: 'INSURANCE_ALERT_DAYS',
    as_of_date: '2025-05-10',
    fallback_int: 30,
  });
  assert.equal(policy.value_int, 30);

  const taxRule: FleetTaxRuleRecord = {
    id: 'tr1',
    business_id: 'biz_1',
    branch_id: '*',
    tax_code: 'PARCEL',
    label: 'Parcel VAT',
    rate_bps: 1600,
    tax_inclusive: 1,
    output_account_code: '2100',
    effective_from: '2025-01-01',
    verification_status: 'VERIFIED',
    active: 1,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
  };
  assert.equal(
    resolveEffectiveFleetTaxRule([taxRule], {
      business_id: 'biz_1',
      branch_id: 'main',
      tax_code: 'PARCEL',
      as_of_date: '2025-05-10',
    })?.rate_bps,
    1600
  );
});
