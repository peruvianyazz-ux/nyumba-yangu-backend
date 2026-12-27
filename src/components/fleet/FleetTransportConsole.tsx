import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bus,
  CheckCircle2,
  ClipboardList,
  Compass,
  Download,
  Fuel,
  Gauge,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  Ticket,
  TrendingUp,
  UploadCloud,
  UserCheck,
  Wifi,
  WifiOff,
  Wrench,
  XCircle,
} from 'lucide-react';
import { fleetApi } from '../../lib/fleetApi.ts';
import {
  applySyncBatchResultsToQueue,
  buildProvisionalOfflineTicket,
  enqueueOfflineTicket,
  loadFleetWorkspaceSnapshot,
  loadOfflineTicketQueue,
  removeOfflineQueuedTicket,
  saveFleetWorkspaceSnapshot,
} from '../../lib/fleetOfflineCache.ts';
import {
  computeTyreCostPerKm,
  parseSeatLayout,
  resolveStageFareMinor,
} from '../../shared/fleet/engine.ts';
import type {
  FleetBootstrapResponse,
  FleetCommissionType,
  FleetFareBand,
  FleetFuelType,
  FleetPaymentMethod,
  FleetPayoutMethod,
  FleetPolicyRuleKey,
  FleetTripDirection,
  FleetTripStatus,
  FleetTyreStatus,
  FleetVehicleClass,
  FleetVerificationStatus,
  OfflinePendingTicket,
} from '../../shared/fleet/types.ts';
import { CURATED_KENYA_ROUTES } from '../../shared/kenyaTransportRoutes.ts';

interface FleetTransportConsoleProps {
  sessionToken: string;
  businessUid: string;
  isReadOnlyRole?: boolean;
  initialSubTab?: FleetSubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp: () => void;
}

export type FleetSubTab =
  | 'ticketing'
  | 'routes_fares'
  | 'fleet_drivers'
  | 'fuel_maint_tyres'
  | 'commissions_reports';

const fmtKes = (minor: number): string =>
  `KES ${(Math.round(Number(minor || 0)) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtPct = (bps: number): string => `${(Number(bps || 0) / 100).toFixed(1)}%`;
const todayIso = () => new Date().toISOString().slice(0, 10);

const VEHICLE_CLASSES: Array<{
  key: string;
  id: FleetVehicleClass;
  label: string;
  defaultSeats: number;
  defaultMakeExample: string;
}> = [
  { key: 'CAR_SEDAN', id: 'SHUTTLE_7', label: 'Car / Sedan / Executive Cab (4-Seater)', defaultSeats: 4, defaultMakeExample: 'Toyota Fielder / Axio' },
  { key: 'SUV_CRUISER', id: 'SHUTTLE_7', label: 'SUV / 4x4 Tour Cruiser (7-Seater)', defaultSeats: 7, defaultMakeExample: 'Toyota Noah / Land Cruiser' },
  { key: 'SHUTTLE_11', id: 'SHUTTLE_11', label: '11-Seater Executive Shuttle', defaultSeats: 11, defaultMakeExample: 'Toyota Hiace Executive' },
  { key: 'MATATU_14', id: 'MATATU_14', label: '14-Seater Matatu / PSV Van', defaultSeats: 14, defaultMakeExample: 'Toyota Hiace Shark' },
  { key: 'MINIBUS_33', id: 'MINIBUS_33', label: '33-Seater Minibus / Coaster', defaultSeats: 33, defaultMakeExample: 'Isuzu NQR 33-Seater' },
  { key: 'COACH_45', id: 'COACH_45', label: '45-Seater Highway Coach', defaultSeats: 45, defaultMakeExample: 'Scania / Isuzu Bus' },
  { key: 'TRUCK_LORRY', id: 'VAN_CARGO', label: 'Pickup / Cargo Van / Lorry Truck', defaultSeats: 3, defaultMakeExample: 'Isuzu FRR / Toyota Hilux' },
  { key: 'EQUIPMENT', id: 'VAN_CARGO', label: 'Transport Equipment (Trailer / Forklift / Loader)', defaultSeats: 1, defaultMakeExample: 'Flatbed Trailer / 3T Forklift' },
  { key: 'BODA', id: 'BODA', label: 'Boda / Motorcycle / Tuk-Tuk', defaultSeats: 2, defaultMakeExample: 'Boxer BM150 / TVS' },
];

const FARE_BANDS: FleetFareBand[] = [
  'STANDARD',
  'PEAK',
  'OFF_PEAK',
  'WEEKEND',
  'HOLIDAY',
  'PARCEL',
];

const WHEEL_POSITIONS = [
  'FRONT_LEFT',
  'FRONT_RIGHT',
  'REAR_LEFT',
  'REAR_RIGHT',
  'REAR_LEFT_INNER',
  'REAR_RIGHT_INNER',
  'SPARE',
];

export const FleetTransportConsole: React.FC<FleetTransportConsoleProps> = ({
  sessionToken,
  businessUid,
  isReadOnlyRole = false,
  initialSubTab = 'ticketing',
  requestedNonce,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<FleetSubTab>(initialSubTab);
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>('MATATU_14');

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab, requestedNonce]);
  const [data, setData] = useState<FleetBootstrapResponse | null>(() =>
    loadFleetWorkspaceSnapshot(businessUid)
  );
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offlineMode, setOfflineMode] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [offlineQueue, setOfflineQueue] = useState<OfflinePendingTicket[]>(() =>
    loadOfflineTicketQueue(businessUid)
  );

  // Ticketing & Trip State
  const [selectedTripId, setSelectedTripId] = useState<string>('');
  const [selectedSeatNo, setSelectedSeatNo] = useState<string>('');
  const [tktOriginStopId, setTktOriginStopId] = useState<string>('');
  const [tktDestStopId, setTktDestStopId] = useState<string>('');
  const [tktFareBand, setTktFareBand] = useState<FleetFareBand>('STANDARD');
  const [tktFareKes, setTktFareKes] = useState<string>('');
  const [tktPaxName, setTktPaxName] = useState('');
  const [tktPaxPhone, setTktPaxPhone] = useState('');
  const [tktNokName, setTktNokName] = useState('');
  const [tktNokPhone, setTktNokPhone] = useState('');
  const [tktPayMethod, setTktPayMethod] = useState<FleetPaymentMethod>('mpesa');
  const [tktPayRef, setTktPayRef] = useState('');

  // Quick Trip Form
  const [trpRouteId, setTrpRouteId] = useState('');
  const [trpVehicleId, setTrpVehicleId] = useState('');
  const [trpDriverId, setTrpDriverId] = useState('');
  const [trpDate, setTrpDate] = useState(todayIso);
  const [trpDepTime, setTrpDepTime] = useState('08:00');
  const [trpDir, setTrpDir] = useState<FleetTripDirection>('OUTBOUND');
  const [trpBand, setTrpBand] = useState<FleetFareBand>('STANDARD');
  const [trpLevyKes, setTrpLevyKes] = useState('0');
  const [tripEndOdoInput, setTripEndOdoInput] = useState<Record<string, string>>({});
  const [tripLevyInput, setTripLevyInput] = useState<Record<string, string>>({});

  // Routes & Fare Tables State
  const [corridorSearch, setCorridorSearch] = useState('');
  const [selectedCorridors, setSelectedCorridors] = useState<string[]>([]);
  const [rtCode, setRtCode] = useState('');
  const [rtName, setRtName] = useState('');
  const [rtOrigCounty, setRtOrigCounty] = useState('Nairobi');
  const [rtOrigTown, setRtOrigTown] = useState('Nairobi CBD');
  const [rtDestCounty, setRtDestCounty] = useState('Nakuru');
  const [rtDestTown, setRtDestTown] = useState('Nakuru');
  const [rtDistKm, setRtDistKm] = useState('158');
  const [rtDurMins, setRtDurMins] = useState('165');
  const [rtBaseFareKes, setRtBaseFareKes] = useState('600');
  const [rtStopsDraft, setRtStopsDraft] = useState<
    Array<{ stage_name: string; distance_from_origin_km: string; cumulative_mins: string }>
  >([
    { stage_name: 'Nairobi CBD', distance_from_origin_km: '0', cumulative_mins: '0' },
    { stage_name: 'Naivasha', distance_from_origin_km: '90', cumulative_mins: '95' },
    { stage_name: 'Nakuru', distance_from_origin_km: '158', cumulative_mins: '165' },
  ]);

  const [ftRouteId, setFtRouteId] = useState('');
  const [ftOrigStopId, setFtOrigStopId] = useState('*');
  const [ftDestStopId, setFtDestStopId] = useState('*');
  const [ftVehClass, setFtVehClass] = useState('*');
  const [ftBand, setFtBand] = useState<FleetFareBand>('PEAK');
  const [ftFareKes, setFtFareKes] = useState('700');
  const [ftEffFrom, setFtEffFrom] = useState(todayIso);

  // Vehicle & Driver Forms
  const [vehPlate, setVehPlate] = useState('');
  const [vehClass, setVehClass] = useState<FleetVehicleClass>('MATATU_14');
  const [vehMakeModel, setVehMakeModel] = useState('Toyota Hiace');
  const [vehSeats, setVehSeats] = useState('14');
  const [vehFuel, setVehFuel] = useState<FleetFuelType>('DIESEL');
  const [vehOdo, setVehOdo] = useState('0');
  const [vehInsProvider, setVehInsProvider] = useState('');
  const [vehInsExpiry, setVehInsExpiry] = useState('');
  const [vehNtsaExpiry, setVehNtsaExpiry] = useState('');
  const [vehTlbExpiry, setVehTlbExpiry] = useState('');
  const [vehGovExpiry, setVehGovExpiry] = useState('');

  const [drvCode, setDrvCode] = useState('');
  const [drvName, setDrvName] = useState('');
  const [drvPhone, setDrvPhone] = useState('');
  const [drvLicNo, setDrvLicNo] = useState('');
  const [drvLicClass, setDrvLicClass] = useState('ABCE');
  const [drvLicExpiry, setDrvLicExpiry] = useState('');
  const [drvPsvNo, setDrvPsvNo] = useState('');
  const [drvPsvExpiry, setDrvPsvExpiry] = useState('');
  const [drvVehId, setDrvVehId] = useState('');
  const [drvCommPct, setDrvCommPct] = useState('10');

  // Fuel, Maintenance, Tyre Forms
  const [fuelVehId, setFuelVehId] = useState('');
  const [fuelDate, setFuelDate] = useState(todayIso);
  const [fuelStation, setFuelStation] = useState('');
  const [fuelLitres, setFuelLitres] = useState('40');
  const [fuelCostKes, setFuelCostKes] = useState('7200');
  const [fuelOdo, setFuelOdo] = useState('');
  const [fuelFullTank, setFuelFullTank] = useState(true);
  const [fuelVatElig, setFuelVatElig] = useState(false);
  const [fuelPayMethod, setFuelPayMethod] = useState<FleetPaymentMethod>('mpesa');

  const [mschVehId, setMschVehId] = useState('');
  const [mschType, setMschType] = useState('Engine Oil & Filter Service');
  const [mschIntKm, setMschIntKm] = useState('5000');
  const [mschIntDays, setMschIntDays] = useState('90');
  const [mschEstKes, setMschEstKes] = useState('8500');

  const [svcVehId, setSvcVehId] = useState('');
  const [svcSchedId, setSvcSchedId] = useState('');
  const [svcDate, setSvcDate] = useState(todayIso);
  const [svcOdo, setSvcOdo] = useState('');
  const [svcType, setSvcType] = useState('Routine Service');
  const [svcVendor, setSvcVendor] = useState('');
  const [svcPartsKes, setSvcPartsKes] = useState('5000');
  const [svcLabourKes, setSvcLabourKes] = useState('2000');
  const [svcPayMethod, setSvcPayMethod] = useState<FleetPaymentMethod>('cash');

  const [tyrVehId, setTyrVehId] = useState('');
  const [tyrSerial, setTyrSerial] = useState('');
  const [tyrBrandSize, setTyrBrandSize] = useState('215/75R16');
  const [tyrPos, setTyrPos] = useState('FRONT_LEFT');
  const [tyrInstOdo, setTyrInstOdo] = useState('');
  const [tyrTreadMm, setTyrTreadMm] = useState('10.0');
  const [tyrExpKm, setTyrExpKm] = useState('60000');
  const [tyrCostKes, setTyrCostKes] = useState('18000');
  const [tyrPayMethod, setTyrPayMethod] = useState<FleetPaymentMethod>('bank');

  // Commission Rules & Payout State
  const [crDriverId, setCrDriverId] = useState('*');
  const [crRouteId, setCrRouteId] = useState('*');
  const [crType, setCrType] = useState<FleetCommissionType>('PERCENT_BPS');
  const [crValue, setCrValue] = useState('10');
  const [crEffFrom, setCrEffFrom] = useState(todayIso);
  const [payoutMethod, setPayoutMethod] = useState<FleetPayoutMethod>('mpesa');

  useEffect(() => {
    setOfflineQueue(loadOfflineTicketQueue(businessUid));
    const snap = loadFleetWorkspaceSnapshot(businessUid);
    if (snap) setData(snap);
  }, [businessUid]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setOfflineMode(false);
    const onOffline = () => setOfflineMode(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fleetApi.getBootstrap(sessionToken);
      setData(res);
      saveFleetWorkspaceSnapshot(businessUid, res);
      if (!selectedTripId && res.trips.length > 0) {
        const preferred =
          res.trips.find((t) => t.status === 'BOARDING' || t.status === 'SCHEDULED') ||
          res.trips[0];
        setSelectedTripId(preferred.id);
      }
      if (!trpRouteId && res.routes.length > 0) setTrpRouteId(res.routes[0].id);
      if (!trpVehicleId && res.vehicles.length > 0) setTrpVehicleId(res.vehicles[0].id);
      if (!ftRouteId && res.routes.length > 0) setFtRouteId(res.routes[0].id);
      if (!fuelVehId && res.vehicles.length > 0) setFuelVehId(res.vehicles[0].id);
      if (!mschVehId && res.vehicles.length > 0) setMschVehId(res.vehicles[0].id);
      if (!svcVehId && res.vehicles.length > 0) setSvcVehId(res.vehicles[0].id);
      if (!tyrVehId && res.vehicles.length > 0) setTyrVehId(res.vehicles[0].id);
    } catch (err) {
      const cached = loadFleetWorkspaceSnapshot(businessUid);
      if (cached) {
        setData(cached);
        setOfflineMode(true);
        onNotify('Loaded cached fleet workspace for offline ticketing.', 'ok');
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to load fleet module.', 'err');
      }
    } finally {
      setLoading(false);
    }
  }, [
    businessUid,
    ftRouteId,
    fuelVehId,
    mschVehId,
    onNotify,
    selectedTripId,
    sessionToken,
    svcVehId,
    trpRouteId,
    trpVehicleId,
    tyrVehId,
  ]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const activeTrip = useMemo(
    () => data?.trips.find((t) => t.id === selectedTripId) || data?.trips[0] || null,
    [data, selectedTripId]
  );

  const activeTripRoute = useMemo(
    () => (activeTrip && data?.routes.find((r) => r.id === activeTrip.route_id)) || null,
    [activeTrip, data]
  );

  const activeTripVehicle = useMemo(
    () => (activeTrip && data?.vehicles.find((v) => v.id === activeTrip.vehicle_id)) || null,
    [activeTrip, data]
  );

  const activeTripStops = useMemo(() => {
    if (!activeTrip || !data) return [];
    return data.route_stops
      .filter((s) => s.route_id === activeTrip.route_id)
      .sort((a, b) => a.stop_order - b.stop_order);
  }, [activeTrip, data]);

  useEffect(() => {
    if (activeTripStops.length >= 2) {
      setTktOriginStopId((prev) =>
        activeTripStops.some((s) => s.id === prev) ? prev : activeTripStops[0].id
      );
      setTktDestStopId((prev) =>
        activeTripStops.some((s) => s.id === prev)
          ? prev
          : activeTripStops[activeTripStops.length - 1].id
      );
    }
    if (activeTrip) {
      setTktFareBand(activeTrip.fare_band);
    }
  }, [activeTrip, activeTripStops]);

  const resolvedStageFare = useMemo(() => {
    if (!data || !activeTrip || !activeTripRoute) {
      return { fare_minor: 0, source: 'NONE' as const };
    }
    return resolveStageFareMinor({
      business_id: businessUid,
      branch_id: activeTrip.branch_id || 'main',
      fare_tables: data.fare_tables,
      route: activeTripRoute,
      stops: activeTripStops,
      origin_stop_id: tktOriginStopId || null,
      destination_stop_id: tktDestStopId || null,
      vehicle_class: activeTripVehicle?.vehicle_class || 'MATATU_14',
      fare_band: tktFareBand,
      as_of_date: activeTrip.trip_date || todayIso(),
    });
  }, [
    activeTrip,
    activeTripRoute,
    activeTripStops,
    activeTripVehicle,
    businessUid,
    data,
    tktDestStopId,
    tktFareBand,
    tktOriginStopId,
  ]);

  useEffect(() => {
    if (resolvedStageFare.fare_minor > 0) {
      setTktFareKes(String(Math.round(resolvedStageFare.fare_minor / 100)));
    }
  }, [resolvedStageFare.fare_minor]);

  const activeTripTickets = useMemo(() => {
    if (!activeTrip || !data) return [];
    return data.tickets.filter((t) => t.trip_id === activeTrip.id && t.boarding_status !== 'VOID');
  }, [activeTrip, data]);

  const activeTripOfflineTickets = useMemo(() => {
    if (!activeTrip) return [];
    return offlineQueue.filter((t) => t.trip_id === activeTrip.id);
  }, [activeTrip, offlineQueue]);

  const seatOccupancyMap = useMemo(() => {
    const map = new Map<
      string,
      { status: 'BOOKED' | 'BOARDED' | 'ALIGHTED' | 'NO_SHOW' | 'OFFLINE'; label: string }
    >();
    for (const t of activeTripTickets) {
      map.set(t.seat_no, {
        status: t.boarding_status === 'VOID' ? 'BOOKED' : t.boarding_status,
        label: t.passenger_name,
      });
    }
    for (const o of activeTripOfflineTickets) {
      if (!map.has(o.seat_no)) {
        map.set(o.seat_no, { status: 'OFFLINE', label: `${o.passenger_name} (Offline)` });
      }
    }
    return map;
  }, [activeTripOfflineTickets, activeTripTickets]);

  const activeSeatLayout = useMemo(() => {
    if (!activeTrip) return parseSeatLayout(null, 14, 'MATATU_14');
    return parseSeatLayout(
      activeTrip.seat_map_json,
      activeTrip.seats_total,
      activeTripVehicle?.vehicle_class
    );
  }, [activeTrip, activeTripVehicle]);

  const handleSyncOfflineQueue = async () => {
    if (isReadOnlyRole || offlineQueue.length === 0) return;
    setBusy(true);
    try {
      const payload = offlineQueue.map((q) => ({
        ticket_uuid: q.ticket_uuid,
        trip_id: q.trip_id,
        origin_stop_id: q.origin_stop_id,
        destination_stop_id: q.destination_stop_id,
        origin_stage_name: q.origin_stage_name,
        destination_stage_name: q.destination_stage_name,
        seat_no: q.seat_no,
        passenger_name: q.passenger_name,
        passenger_phone: q.passenger_phone,
        next_of_kin_name: q.next_of_kin_name,
        next_of_kin_phone: q.next_of_kin_phone,
        fare_band: q.fare_band,
        gross_fare_minor: q.gross_fare_minor,
        tax_code: q.tax_code,
        payment_method: q.payment_method,
        payment_ref: q.payment_ref,
        issued_at: q.issued_at,
      }));
      const res = await fleetApi.syncOfflineTicketBatch(sessionToken, payload);
      const remaining = applySyncBatchResultsToQueue(businessUid, res.results);
      setOfflineQueue(remaining);
      onNotify(
        `Synced ${res.synced_count} offline ticket(s)${
          res.conflict_count > 0 ? ` · ${res.conflict_count} seat conflict(s)` : ''
        }.`,
        res.conflict_count > 0 ? 'err' : 'ok'
      );
      await loadWorkspace();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Offline sync failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTrip || !data || isReadOnlyRole) return;
    if (!selectedSeatNo) {
      onNotify('Select an available seat on the seat map first.', 'err');
      return;
    }
    if (!tktPaxName.trim()) {
      onNotify('Passenger name is required.', 'err');
      return;
    }
    if (seatOccupancyMap.has(selectedSeatNo)) {
      onNotify(`Seat ${selectedSeatNo} is already taken.`, 'err');
      return;
    }
    const fareMinor = Math.round(Number(tktFareKes || 0) * 100);
    if (fareMinor <= 0) {
      onNotify('Enter a valid fare amount in KES.', 'err');
      return;
    }

    const origStop = activeTripStops.find((s) => s.id === tktOriginStopId);
    const destStop = activeTripStops.find((s) => s.id === tktDestStopId);

    // Offline queuing path
    if (offlineMode || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      const queued = buildProvisionalOfflineTicket({
        businessUid,
        workspace: data,
        tripId: activeTrip.id,
        seatNo: selectedSeatNo,
        originStopId: tktOriginStopId || null,
        destinationStopId: tktDestStopId || null,
        originStageName: origStop?.stage_name || activeTripRoute?.origin_town,
        destinationStageName: destStop?.stage_name || activeTripRoute?.destination_town,
        fareBand: tktFareBand,
        overrideGrossFareMinor: fareMinor,
        passengerName: tktPaxName,
        passengerPhone: tktPaxPhone,
        nextOfKinName: tktNokName,
        nextOfKinPhone: tktNokPhone,
        paymentMethod: tktPayMethod,
        paymentRef: tktPayRef,
      });
      const updated = enqueueOfflineTicket(businessUid, queued);
      setOfflineQueue(updated);
      setSelectedSeatNo('');
      setTktPaxName('');
      setTktPaxPhone('');
      setTktNokName('');
      setTktNokPhone('');
      setTktPayRef('');
      onNotify(
        `Offline ticket ${queued.provisional_ticket_no} queued locally for Seat ${queued.seat_no}.`,
        'ok'
      );
      return;
    }

    setBusy(true);
    try {
      const res = await fleetApi.issueTicket(sessionToken, {
        trip_id: activeTrip.id,
        origin_stop_id: tktOriginStopId || undefined,
        destination_stop_id: tktDestStopId || undefined,
        origin_stage_name: origStop?.stage_name || activeTripRoute?.origin_town,
        destination_stage_name: destStop?.stage_name || activeTripRoute?.destination_town,
        seat_no: selectedSeatNo,
        passenger_name: tktPaxName.trim(),
        passenger_phone: tktPaxPhone.trim() || undefined,
        next_of_kin_name: tktNokName.trim() || undefined,
        next_of_kin_phone: tktNokPhone.trim() || undefined,
        fare_band: tktFareBand,
        gross_fare_minor: fareMinor,
        payment_method: tktPayMethod,
        payment_ref: tktPayRef.trim() || undefined,
      });
      onNotify(`Issued ticket ${res.ticket.ticket_no} for Seat ${res.ticket.seat_no}.`, 'ok');
      setSelectedSeatNo('');
      setTktPaxName('');
      setTktPaxPhone('');
      setTktNokName('');
      setTktNokPhone('');
      setTktPayRef('');
      await loadWorkspace();
      onRefreshErp();
    } catch (err) {
      // Network failure fallback -> queue offline cleanly
      if (err instanceof TypeError || (err instanceof Error && /fetch|network/i.test(err.message))) {
        const queued = buildProvisionalOfflineTicket({
          businessUid,
          workspace: data,
          tripId: activeTrip.id,
          seatNo: selectedSeatNo,
          originStopId: tktOriginStopId || null,
          destinationStopId: tktDestStopId || null,
          originStageName: origStop?.stage_name || activeTripRoute?.origin_town,
          destinationStageName: destStop?.stage_name || activeTripRoute?.destination_town,
          fareBand: tktFareBand,
          overrideGrossFareMinor: fareMinor,
          passengerName: tktPaxName,
          passengerPhone: tktPaxPhone,
          nextOfKinName: tktNokName,
          nextOfKinPhone: tktNokPhone,
          paymentMethod: tktPayMethod,
          paymentRef: tktPayRef,
        });
        setOfflineQueue(enqueueOfflineTicket(businessUid, queued));
        setOfflineMode(true);
        setSelectedSeatNo('');
        setTktPaxName('');
        onNotify(
          `Network unreachable — ticket ${queued.provisional_ticket_no} saved offline for sync.`,
          'ok'
        );
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to issue ticket.', 'err');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportManifestCsv = () => {
    if (!activeTrip) return;
    const rows = [
      [
        'Seat',
        'Ticket No',
        'Status',
        'Passenger',
        'Phone',
        'Next of Kin',
        'NOK Phone',
        'From',
        'To',
        'Fare KES',
        'Payment',
      ],
      ...activeTripTickets.map((t) => [
        t.seat_no,
        t.ticket_no,
        t.boarding_status,
        t.passenger_name,
        t.passenger_phone || '',
        t.next_of_kin_name || '',
        t.next_of_kin_phone || '',
        t.origin_stage_name,
        t.destination_stage_name,
        (t.gross_fare_minor / 100).toFixed(2),
        t.payment_method,
      ]),
      ...activeTripOfflineTickets.map((o) => [
        o.seat_no,
        o.provisional_ticket_no,
        `OFFLINE_${o.sync_status}`,
        o.passenger_name,
        o.passenger_phone || '',
        o.next_of_kin_name || '',
        o.next_of_kin_phone || '',
        o.origin_stage_name,
        o.destination_stage_name,
        (o.gross_fare_minor / 100).toFixed(2),
        o.payment_method,
      ]),
    ];
    const csv = rows
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `manifest-${activeTrip.trip_no}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const filteredCorridors = useMemo(() => {
    const q = corridorSearch.trim().toLowerCase();
    if (!q) return CURATED_KENYA_ROUTES.slice(0, 12);
    return CURATED_KENYA_ROUTES.filter((r) =>
      `${r.origin_town} ${r.origin_county} ${r.destination_town} ${r.destination_county} ${r.operator_hint || ''}`
        .toLowerCase()
        .includes(q)
    ).slice(0, 18);
  }, [corridorSearch]);

  const accruedByDriver = useMemo(() => {
    const map = new Map<
      string,
      { driver_id: string; driver_name: string; accrued_minor: number; entries_count: number }
    >();
    for (const c of data?.commission_entries || []) {
      if (c.status !== 'ACCRUED') continue;
      const cur = map.get(c.driver_id) || {
        driver_id: c.driver_id,
        driver_name: c.driver_name,
        accrued_minor: 0,
        entries_count: 0,
      };
      cur.accrued_minor += Number(c.commission_minor || 0);
      cur.entries_count += 1;
      map.set(c.driver_id, cur);
    }
    return Array.from(map.values());
  }, [data]);

  const report = data?.report;

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
            <Bus className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Fleet, SACCO Routes &amp; Offline Ticketing
            </h2>
            <p className="text-xs text-slate-500">
              PSV registers, compliance expiry alerts, tyres &amp; fuel efficiency, stage fares,
              seat maps, offline manifests &amp; route profitability
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOfflineMode((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${
              offlineMode
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {offlineMode ? <WifiOff className="w-3.5 h-3.5" /> : <Wifi className="w-3.5 h-3.5" />}
            {offlineMode ? 'Offline Queue Mode' : 'Online Sync'}
          </button>

          {offlineQueue.length > 0 && (
            <Allow need="sales.create"><button
              type="button"
              disabled={busy || isReadOnlyRole}
              onClick={() => void handleSyncOfflineQueue()}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              Sync Offline ({offlineQueue.length})
            </button></Allow>
          )}

          <button
            type="button"
            onClick={() => void loadWorkspace()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Compliance & Rule Verification Strip */}
      {data && (data.alerts.length > 0 || (report?.unverified_rules_count || 0) > 0) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-amber-900">
            {(report?.alerts_expired_count || 0) > 0 && (
              <span className="inline-flex items-center gap-1 font-bold text-red-700">
                <ShieldAlert className="w-4 h-4" />
                {report?.alerts_expired_count} Expired Compliance/Service Item(s)
              </span>
            )}
            {(report?.alerts_due_soon_count || 0) > 0 && (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                <AlertTriangle className="w-4 h-4" />
                {report?.alerts_due_soon_count} Due Soon
              </span>
            )}
            {(report?.unverified_rules_count || 0) > 0 && (
              <span className="text-amber-800">
                {report?.unverified_rules_count} policy/tax/commission rule(s) marked{' '}
                <strong>NEEDS_VERIFICATION</strong>.
              </span>
            )}
          </div>
          <div className="flex gap-2">
            {data.alerts.length > 0 && (
              <button
                type="button"
                onClick={() => setSubTab('fleet_drivers')}
                className="font-semibold text-amber-900 underline"
              >
                Review Alerts
              </button>
            )}
            {(report?.unverified_rules_count || 0) > 0 && (
              <button
                type="button"
                onClick={() => setSubTab('commissions_reports')}
                className="font-semibold text-amber-900 underline"
              >
                Verify Rules
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {(
          [
            { id: 'ticketing', label: 'Ticketing & Seat Map', icon: Ticket },
            { id: 'routes_fares', label: 'Routes & Variable Fares', icon: MapPin },
            { id: 'fleet_drivers', label: 'Vehicles, Drivers & Alerts', icon: Bus },
            { id: 'fuel_maint_tyres', label: 'Fuel, Maintenance & Tyres', icon: Wrench },
            { id: 'commissions_reports', label: 'Commissions & Reports', icon: TrendingUp },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border ${
              subTab === id
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: TICKETING, TRIP SCHEDULING, SEAT MAP & MANIFEST */}
      {subTab === 'ticketing' && (
        <div className="space-y-4">
          {/* Quick Trip Scheduler */}
          {!isReadOnlyRole && (
            <Allow need="sales.create"><form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!trpRouteId || !trpVehicleId) {
                  onNotify('Select both a route and a vehicle to schedule a trip.', 'err');
                  return;
                }
                setBusy(true);
                try {
                  const res = await fleetApi.createTrip(sessionToken, {
                    route_id: trpRouteId,
                    vehicle_id: trpVehicleId,
                    driver_id: trpDriverId || undefined,
                    trip_date: trpDate,
                    departure_time: trpDepTime,
                    direction: trpDir,
                    fare_band: trpBand,
                    stage_levy_minor: Math.round(Number(trpLevyKes || 0) * 100),
                  });
                  setSelectedTripId(res.trip.id);
                  onNotify(`Scheduled trip ${res.trip.trip_no}.`, 'ok');
                  await loadWorkspace();
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Failed to schedule trip.', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Schedule Trip / Dispatch
                </h3>
                <span className="text-[11px] text-slate-500">
                  Trips inherit vehicle seat map &amp; corridor stage fares
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
                <MazeSelect
                  value={trpRouteId}
                  onChange={(e) => setTrpRouteId(e.target.value)}
                  className="col-span-2 px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  required
                >
                  <option value="">Select Route...</option>
                  {(data?.routes || []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.route_code} · {r.name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={trpVehicleId}
                  onChange={(e) => setTrpVehicleId(e.target.value)}
                  className="col-span-2 px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  required
                >
                  <option value="">Select Vehicle...</option>
                  {(data?.vehicles || [])
                    .filter((v) => v.status !== 'RETIRED')
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.reg_plate} ({v.seat_capacity} seats)
                      </option>
                    ))}
                </MazeSelect>
                <MazeSelect
                  value={trpDriverId}
                  onChange={(e) => setTrpDriverId(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Driver (optional)</option>
                  {(data?.drivers || [])
                    .filter((d) => d.status === 'ACTIVE')
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.full_name}
                      </option>
                    ))}
                </MazeSelect>
                <input
                  type="date"
                  value={trpDate}
                  onChange={(e) => setTrpDate(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="time"
                  value={trpDepTime}
                  onChange={(e) => setTrpDepTime(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <div className="flex gap-1">
                  <MazeSelect
                    value={trpBand}
                    onChange={(e) => setTrpBand(e.target.value as FleetFareBand)}
                    className="w-full px-2 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {FARE_BANDS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </MazeSelect>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold whitespace-nowrap inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <MazeSelect
                  value={trpDir}
                  onChange={(e) => setTrpDir(e.target.value as FleetTripDirection)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="OUTBOUND">OUTBOUND</option>
                  <option value="RETURN">RETURN</option>
                </MazeSelect>
                <input
                  type="number"
                  min="0"
                  placeholder="Stage Levy KES"
                  value={trpLevyKes}
                  onChange={(e) => setTrpLevyKes(e.target.value)}
                  className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                />
              </div>
            </form></Allow>
          )}

          {/* Active Trip Selector + Seat Map + Counter */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Trip Picker & Visual Seat Map */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">Active Trip</label>
                <MazeSelect
                  value={activeTrip?.id || ''}
                  onChange={(e) => {
                    setSelectedTripId(e.target.value);
                    setSelectedSeatNo('');
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white font-medium"
                >
                  {(data?.trips || []).length === 0 && <option value="">No trips scheduled</option>}
                  {(data?.trips || []).map((tr) => {
                    const rt = data?.routes.find((r) => r.id === tr.route_id);
                    const vh = data?.vehicles.find((v) => v.id === tr.vehicle_id);
                    return (
                      <option key={tr.id} value={tr.id}>
                        {tr.trip_no} · {rt?.name || tr.route_id} · {vh?.reg_plate || ''} ({tr.trip_date}{' '}
                        {tr.departure_time}) [{tr.status}]
                      </option>
                    );
                  })}
                </MazeSelect>
              </div>

              {activeTrip && (
                <>
                  {/* Trip Status Bar */}
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-bold text-slate-900">
                        {seatOccupancyMap.size} / {activeTrip.seats_total} seats sold
                      </span>
                      <span className="ml-2 text-slate-500">
                        ({activeTrip.fare_band} · {activeTrip.status})
                      </span>
                    </div>
                    {!isReadOnlyRole && activeTrip.status !== 'COMPLETED' && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(['BOARDING', 'DEPARTED', 'COMPLETED'] as FleetTripStatus[]).map((st) => (
                          <Allow key={st} need="sales.create"><button
                            key={st}
                            type="button"
                            disabled={busy || activeTrip.status === st}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                const endOdoVal = tripEndOdoInput[activeTrip.id]
                                  ? Number(tripEndOdoInput[activeTrip.id])
                                  : undefined;
                                const levyValMinor = tripLevyInput[activeTrip.id]
                                  ? Math.round(Number(tripLevyInput[activeTrip.id]) * 100)
                                  : undefined;
                                await fleetApi.updateTripStatus(sessionToken, {
                                  trip_id: activeTrip.id,
                                  status: st,
                                  end_odometer_km: endOdoVal,
                                  stage_levy_minor: levyValMinor,
                                });
                                onNotify(`Trip ${activeTrip.trip_no} marked ${st}.`, 'ok');
                                await loadWorkspace();
                                onRefreshErp();
                              } catch (err) {
                                onNotify(
                                  err instanceof Error ? err.message : 'Status update failed.',
                                  'err'
                                );
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold disabled:opacity-40"
                          >
                            {st}
                          </button></Allow>
                        ))}
                      </div>
                    )}
                  </div>

                  {!isReadOnlyRole && activeTrip.status !== 'COMPLETED' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <input
                        type="number"
                        placeholder={`End Odometer (${activeTrip.start_odometer_km || 0}+ km)`}
                        value={tripEndOdoInput[activeTrip.id] || ''}
                        onChange={(e) =>
                          setTripEndOdoInput((p) => ({ ...p, [activeTrip.id]: e.target.value }))
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                      />
                      <input
                        type="number"
                        placeholder={`Stage Levy (cur: ${Math.round(
                          activeTrip.stage_levy_minor / 100
                        )} KES)`}
                        value={tripLevyInput[activeTrip.id] || ''}
                        onChange={(e) =>
                          setTripLevyInput((p) => ({ ...p, [activeTrip.id]: e.target.value }))
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                      />
                    </div>
                  )}

                  {/* Visual Seat Map Grid */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] text-slate-600">
                      <span className="font-bold text-slate-800">
                        Seat Map ({activeSeatLayout.template})
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded bg-white border border-slate-300 inline-block" />{' '}
                          Open
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded bg-slate-900 inline-block" /> Sold
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded bg-amber-500 inline-block" /> Offline
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded bg-emerald-600 inline-block" /> Selected
                        </span>
                      </div>
                    </div>

                    <div
                      className="grid gap-1.5"
                      style={{
                        gridTemplateColumns: `repeat(${activeSeatLayout.cols}, minmax(0, 1fr))`,
                      }}
                    >
                      {activeSeatLayout.cells.map((cell, idx) => {
                        if (cell.kind === 'AISLE') {
                          return <div key={`aisle-${idx}`} className="h-10" />;
                        }
                        if (cell.kind === 'DRIVER' || cell.kind === 'DOOR') {
                          return (
                            <div
                              key={`${cell.kind}-${idx}`}
                              className="h-10 rounded-lg border border-dashed border-slate-300 bg-slate-200/70 flex items-center justify-center text-[10px] font-bold text-slate-600"
                            >
                              {cell.label || cell.kind}
                            </div>
                          );
                        }
                        const seatNo = cell.seat_no || '';
                        const occ = seatOccupancyMap.get(seatNo);
                        const isSelected = selectedSeatNo === seatNo;
                        return (
                          <button
                            key={`seat-${seatNo}-${idx}`}
                            type="button"
                            disabled={Boolean(occ)}
                            title={occ ? `${seatNo}: ${occ.label}` : `Select Seat ${seatNo}`}
                            onClick={() => setSelectedSeatNo(seatNo)}
                            className={`h-10 rounded-lg border text-xs font-bold transition flex flex-col items-center justify-center leading-tight ${
                              occ?.status === 'OFFLINE'
                                ? 'bg-amber-500 border-amber-600 text-white cursor-not-allowed'
                                : occ
                                  ? 'bg-slate-900 border-slate-900 text-white cursor-not-allowed'
                                  : isSelected
                                    ? 'bg-emerald-600 border-emerald-700 text-white ring-2 ring-emerald-200'
                                    : 'bg-white border-slate-300 text-slate-800 hover:border-slate-900'
                            }`}
                          >
                            <span>{seatNo}</span>
                            {occ && (
                              <span className="text-[9px] font-normal truncate max-w-[90%]">
                                {occ.label.split(' ')[0]}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Right: Ticket Sale Counter */}
            <Allow need="sales.create"><form
              onSubmit={handleIssueTicket}
              className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Issue Passenger / Parcel Ticket
                </h3>
                <span className="text-xs font-mono font-bold text-slate-900">
                  {selectedSeatNo ? `Seat #${selectedSeatNo} selected` : 'Pick a seat on the map'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Boarding Stage</label>
                  <MazeSelect
                    value={tktOriginStopId}
                    onChange={(e) => setTktOriginStopId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">{activeTripRoute?.origin_town || 'Origin'}</option>
                    {activeTripStops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.stop_order}. {s.stage_name} ({s.distance_from_origin_km} km)
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Alighting Stage</label>
                  <MazeSelect
                    value={tktDestStopId}
                    onChange={(e) => setTktDestStopId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">{activeTripRoute?.destination_town || 'Destination'}</option>
                    {activeTripStops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.stop_order}. {s.stage_name} ({s.distance_from_origin_km} km)
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Fare Band</label>
                  <MazeSelect
                    value={tktFareBand}
                    onChange={(e) => setTktFareBand(e.target.value as FleetFareBand)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {FARE_BANDS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Passenger Name *</label>
                  <input
                    type="text"
                    required
                    value={tktPaxName}
                    onChange={(e) => setTktPaxName(e.target.value)}
                    placeholder="Full name"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Passenger Phone</label>
                  <input
                    type="text"
                    value={tktPaxPhone}
                    onChange={(e) => setTktPaxPhone(e.target.value)}
                    placeholder="07xx xxx xxx"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">
                    Next of Kin (NTSA Manifest)
                  </label>
                  <input
                    type="text"
                    value={tktNokName}
                    onChange={(e) => setTktNokName(e.target.value)}
                    placeholder="Contact name"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Next of Kin Phone</label>
                  <input
                    type="text"
                    value={tktNokPhone}
                    onChange={(e) => setTktNokPhone(e.target.value)}
                    placeholder="07xx xxx xxx"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">
                    Fare (KES){' '}
                    <span className="text-[10px] text-slate-400">[{resolvedStageFare.source}]</span>
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={tktFareKes}
                    onChange={(e) => setTktFareKes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Payment Method</label>
                  <MazeSelect
                    value={tktPayMethod}
                    onChange={(e) => setTktPayMethod(e.target.value as FleetPaymentMethod)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="mpesa">M-Pesa</option>
                    <option value="cash">Cash</option>
                    <option value="bank">Bank / Card</option>
                    <option value="credit">Corporate Credit</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">M-Pesa / Ref Code</label>
                  <input
                    type="text"
                    value={tktPayRef}
                    onChange={(e) => setTktPayRef(e.target.value)}
                    placeholder="Optional receipt code"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <p className="text-[11px] text-slate-500">
                  {offlineMode
                    ? 'Offline Mode ON: ticket saves to device queue & locks seat locally.'
                    : 'Online Mode: posts balanced double-entry journal & driver commission automatically.'}
                </p>
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole || !activeTrip || !selectedSeatNo}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Ticket className="w-3.5 h-3.5" />
                  {offlineMode ? 'Save Offline Ticket' : 'Issue Ticket'}
                </button>
              </div>
            </form></Allow>
          </div>

          {/* Passenger Manifest */}
          {activeTrip && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-slate-700" />
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                    Passenger Manifest · {activeTrip.trip_no}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={handleExportManifestCsv}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Manifest CSV
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-2">Seat</th>
                      <th className="py-2 pr-2">Ticket #</th>
                      <th className="py-2 pr-2">Passenger</th>
                      <th className="py-2 pr-2">Stages</th>
                      <th className="py-2 pr-2">Next of Kin</th>
                      <th className="py-2 pr-2 text-right">Fare</th>
                      <th className="py-2 pr-2">Status</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeTripTickets.map((t) => (
                      <tr key={t.id}>
                        <td className="py-2 pr-2 font-mono font-bold">{t.seat_no}</td>
                        <td className="py-2 pr-2 font-mono">
                          {t.ticket_no}
                          {t.issued_offline === 1 && (
                            <span className="ml-1 text-[10px] text-amber-700 font-sans">
                              (Synced)
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-2">
                          <div className="font-semibold text-slate-900">{t.passenger_name}</div>
                          {t.passenger_phone && (
                            <div className="text-[11px] text-slate-500 font-mono">
                              {t.passenger_phone}
                            </div>
                          )}
                        </td>
                        <td className="py-2 pr-2 text-slate-600">
                          {t.origin_stage_name} → {t.destination_stage_name}
                        </td>
                        <td className="py-2 pr-2 text-slate-600">
                          {t.next_of_kin_name || '—'}{' '}
                          {t.next_of_kin_phone ? `(${t.next_of_kin_phone})` : ''}
                        </td>
                        <td className="py-2 pr-2 text-right font-mono font-semibold">
                          {fmtKes(t.gross_fare_minor)}
                        </td>
                        <td className="py-2 pr-2">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold text-[11px]">
                            {t.boarding_status}
                          </span>
                        </td>
                        <td className="py-2 text-right space-x-1 whitespace-nowrap">
                          {!isReadOnlyRole && (
                            <>
                              {t.boarding_status !== 'BOARDED' && (
                                <Allow need="sales.create"><button
                                  type="button"
                                  onClick={async () => {
                                    setBusy(true);
                                    try {
                                      await fleetApi.updateBoardingStatus(sessionToken, {
                                        ticket_id: t.id,
                                        boarding_status: 'BOARDED',
                                      });
                                      await loadWorkspace();
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                  className="px-2 py-1 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50 text-[11px] font-semibold"
                                >
                                  Board
                                </button></Allow>
                              )}
                              <Allow need="sales.void"><button
                                type="button"
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    await fleetApi.voidTicket(sessionToken, {
                                      ticket_id: t.id,
                                      void_reason: 'Passenger cancellation',
                                    });
                                    onNotify(`Voided ticket ${t.ticket_no}.`, 'ok');
                                    await loadWorkspace();
                                    onRefreshErp();
                                  } catch (err) {
                                    onNotify(
                                      err instanceof Error ? err.message : 'Void failed.',
                                      'err'
                                    );
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="px-2 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold"
                              >
                                Void
                              </button></Allow>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}

                    {activeTripOfflineTickets.map((o) => (
                      <tr key={o.ticket_uuid} className="bg-amber-50/40">
                        <td className="py-2 pr-2 font-mono font-bold">{o.seat_no}</td>
                        <td className="py-2 pr-2 font-mono">{o.provisional_ticket_no}</td>
                        <td className="py-2 pr-2">
                          <div className="font-semibold text-slate-900">{o.passenger_name}</div>
                          {o.passenger_phone && (
                            <div className="text-[11px] text-slate-500 font-mono">
                              {o.passenger_phone}
                            </div>
                          )}
                        </td>
                        <td className="py-2 pr-2 text-slate-600">
                          {o.origin_stage_name} → {o.destination_stage_name}
                        </td>
                        <td className="py-2 pr-2 text-slate-600">{o.next_of_kin_name || '—'}</td>
                        <td className="py-2 pr-2 text-right font-mono font-semibold">
                          {fmtKes(o.gross_fare_minor)}
                        </td>
                        <td className="py-2 pr-2">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                              o.sync_status === 'CONFLICT'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            OFFLINE · {o.sync_status}
                          </span>
                          {o.sync_error && (
                            <div className="text-[10px] text-red-700 mt-0.5">{o.sync_error}</div>
                          )}
                        </td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setOfflineQueue(removeOfflineQueuedTicket(businessUid, o.ticket_uuid));
                            }}
                            className="px-2 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 text-[11px] font-semibold"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}

                    {activeTripTickets.length === 0 && activeTripOfflineTickets.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-slate-400">
                          No tickets issued yet for this trip. Select a seat above to sell a ticket.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ROUTES, STOPS & VARIABLE FARE TABLES */}
      {subTab === 'routes_fares' && (
        <div className="space-y-4">
          {/* Curated Kenyan SACCO Corridor Importer */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-emerald-700" />
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Import Existing Kenyan SACCO Corridors
                </h3>
              </div>
              <Allow need="branches.manage"><button
                type="button"
                disabled={busy || isReadOnlyRole || selectedCorridors.length === 0}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await fleetApi.importKenyaCorridors(sessionToken, selectedCorridors);
                    onNotify(`Imported ${res.imported_count} Kenyan corridor route(s).`, 'ok');
                    setSelectedCorridors([]);
                    await loadWorkspace();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Import failed.', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-40"
              >
                Import Selected ({selectedCorridors.length})
              </button></Allow>
            </div>
            <input
              type="text"
              value={corridorSearch}
              onChange={(e) => setCorridorSearch(e.target.value)}
              placeholder="Search Kenyan routes (e.g. Nakuru, Thika, Eldoret, Mombasa, Westlands...)"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto">
              {filteredCorridors.map((c) => {
                const picked = selectedCorridors.includes(c.id);
                return (
                  <label
                    key={c.id}
                    className={`p-2.5 rounded-lg border text-xs cursor-pointer flex items-start gap-2 ${
                      picked ? 'border-slate-900 bg-slate-50' : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={picked}
                      onChange={() =>
                        setSelectedCorridors((prev) =>
                          prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                        )
                      }
                      className="mt-0.5"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">
                        {c.origin_town} → {c.destination_town}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {c.distance_km} km · KES {c.fare_min_kes}–{c.fare_max_kes} (typ.{' '}
                        {c.fare_typical_kes})
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Custom Route & Stops Builder */}
            {!isReadOnlyRole && (
              <Allow need="branches.manage"><form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    await fleetApi.saveRoute(sessionToken, {
                      route_code: rtCode || undefined,
                      name: rtName || `${rtOrigTown} → ${rtDestTown}`,
                      origin_county: rtOrigCounty,
                      origin_town: rtOrigTown,
                      destination_county: rtDestCounty,
                      destination_town: rtDestTown,
                      mode: 'matatu',
                      distance_km: Number(rtDistKm || 0),
                      est_duration_mins: Number(rtDurMins || 0),
                      base_fare_minor: Math.round(Number(rtBaseFareKes || 0) * 100),
                      stops: rtStopsDraft.map((s, idx) => ({
                        stop_order: idx + 1,
                        stage_name: s.stage_name,
                        distance_from_origin_km: Number(s.distance_from_origin_km || 0),
                        cumulative_mins: Number(s.cumulative_mins || 0),
                      })),
                    });
                    onNotify('Route and fare stages saved.', 'ok');
                    await loadWorkspace();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Failed to save route.', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
              >
                <h3 className="font-bold text-slate-900 uppercase tracking-wide">
                  Create Route &amp; Fare Stages
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Route Code (e.g. NBO-NKR)"
                    value={rtCode}
                    onChange={(e) => setRtCode(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Route Name"
                    value={rtName}
                    onChange={(e) => setRtName(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Origin Town"
                    value={rtOrigTown}
                    onChange={(e) => setRtOrigTown(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Destination Town"
                    value={rtDestTown}
                    onChange={(e) => setRtDestTown(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    type="number"
                    placeholder="Distance km"
                    value={rtDistKm}
                    onChange={(e) => setRtDistKm(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    placeholder="Base Fare KES"
                    value={rtBaseFareKes}
                    onChange={(e) => setRtBaseFareKes(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">Ordered Stages</span>
                    <button
                      type="button"
                      onClick={() =>
                        setRtStopsDraft((p) => [
                          ...p,
                          { stage_name: '', distance_from_origin_km: '0', cumulative_mins: '0' },
                        ])
                      }
                      className="text-slate-700 font-semibold hover:underline"
                    >
                      + Add Stage
                    </button>
                  </div>
                  {rtStopsDraft.map((st, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5">
                      <input
                        type="text"
                        placeholder={`Stage ${idx + 1}`}
                        value={st.stage_name}
                        onChange={(e) =>
                          setRtStopsDraft((p) =>
                            p.map((r, i) => (i === idx ? { ...r, stage_name: e.target.value } : r))
                          )
                        }
                        className="col-span-6 px-2.5 py-1.5 rounded-lg border border-slate-200"
                      />
                      <input
                        type="number"
                        placeholder="km"
                        value={st.distance_from_origin_km}
                        onChange={(e) =>
                          setRtStopsDraft((p) =>
                            p.map((r, i) =>
                              i === idx ? { ...r, distance_from_origin_km: e.target.value } : r
                            )
                          )
                        }
                        className="col-span-3 px-2 py-1.5 rounded-lg border border-slate-200 font-mono"
                      />
                      <input
                        type="number"
                        placeholder="mins"
                        value={st.cumulative_mins}
                        onChange={(e) =>
                          setRtStopsDraft((p) =>
                            p.map((r, i) =>
                              i === idx ? { ...r, cumulative_mins: e.target.value } : r
                            )
                          )
                        }
                        className="col-span-3 px-2 py-1.5 rounded-lg border border-slate-200 font-mono"
                      />
                    </div>
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Save Route &amp; Stages
                </button>
              </form></Allow>
            )}

            {/* Variable Effective-Dated Fare Rule Form */}
            {!isReadOnlyRole && (
              <Allow need="branches.manage"><form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!ftRouteId) return;
                  setBusy(true);
                  try {
                    await fleetApi.saveFareRule(sessionToken, {
                      route_id: ftRouteId,
                      origin_stop_id: ftOrigStopId || '*',
                      destination_stop_id: ftDestStopId || '*',
                      vehicle_class: ftVehClass || '*',
                      fare_band: ftBand,
                      fare_minor: Math.round(Number(ftFareKes || 0) * 100),
                      effective_from: ftEffFrom,
                      verification_status: 'VERIFIED',
                    });
                    onNotify('Variable fare rule saved.', 'ok');
                    await loadWorkspace();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Failed to save fare.', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
              >
                <h3 className="font-bold text-slate-900 uppercase tracking-wide">
                  Variable Effective-Dated Fare Table
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <MazeSelect
                    value={ftRouteId}
                    onChange={(e) => setFtRouteId(e.target.value)}
                    className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 bg-white"
                    required
                  >
                    <option value="">Select Route...</option>
                    {(data?.routes || []).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </MazeSelect>
                  <MazeSelect
                    value={ftOrigStopId}
                    onChange={(e) => setFtOrigStopId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="*">Any Origin Stage (*)</option>
                    {(data?.route_stops || [])
                      .filter((s) => s.route_id === ftRouteId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.stop_order}. {s.stage_name}
                        </option>
                      ))}
                  </MazeSelect>
                  <MazeSelect
                    value={ftDestStopId}
                    onChange={(e) => setFtDestStopId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="*">Any Dest Stage (*)</option>
                    {(data?.route_stops || [])
                      .filter((s) => s.route_id === ftRouteId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.stop_order}. {s.stage_name}
                        </option>
                      ))}
                  </MazeSelect>
                  <MazeSelect
                    value={ftVehClass}
                    onChange={(e) => setFtVehClass(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="*">All Vehicle Classes (*)</option>
                    {VEHICLE_CLASSES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </MazeSelect>
                  <MazeSelect
                    value={ftBand}
                    onChange={(e) => setFtBand(e.target.value as FleetFareBand)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {FARE_BANDS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    min="0"
                    placeholder="Fare KES"
                    value={ftFareKes}
                    onChange={(e) => setFtFareKes(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="date"
                    value={ftEffFrom}
                    onChange={(e) => setFtEffFrom(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Save Fare Rule
                </button>
              </form></Allow>
            )}
          </div>

          {/* Configured Routes & Variable Fares List */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Active Routes &amp; Fare Rules ({data?.routes.length || 0} routes,{' '}
              {data?.fare_tables.length || 0} variable fares)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {(data?.routes || []).map((r) => {
                const stops = (data?.route_stops || []).filter((s) => s.route_id === r.id);
                const fares = (data?.fare_tables || []).filter((f) => f.route_id === r.id);
                return (
                  <div key={r.id} className="p-3 rounded-lg border border-slate-200 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">
                        {r.route_code} · {r.name}
                      </span>
                      <span className="font-mono font-semibold text-emerald-700">
                        Base {fmtKes(r.base_fare_minor)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Stages: {stops.map((s) => `${s.stage_name} (${s.distance_from_origin_km}km)`).join(' → ')}
                    </div>
                    {fares.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {fares.map((f) => (
                          <span
                            key={f.id}
                            className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]"
                          >
                            {f.fare_band} · {f.vehicle_class}: {fmtKes(f.fare_minor)} (eff{' '}
                            {f.effective_from})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: VEHICLES, DRIVERS & COMPLIANCE EXPIRY ALERTS */}
      {subTab === 'fleet_drivers' && (
        <div className="space-y-4">
          {/* Compliance & Expiry Alerts */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-amber-600" />
              Insurance, NTSA, TLB/PSV, Licence &amp; Service Alerts ({data?.alerts.length || 0})
            </h3>
            <div className="space-y-1.5">
              {(data?.alerts || []).map((al) => (
                <div
                  key={al.id}
                  className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between ${
                    al.severity === 'EXPIRED'
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <span>{al.message}</span>
                  <span className="font-mono font-bold uppercase text-[11px]">{al.severity}</span>
                </div>
              ))}
              {(data?.alerts || []).length === 0 && (
                <p className="text-xs text-slate-500 py-2">
                  All registered vehicle policies, NTSA/TLB inspections, and driver licences are
                  within threshold.
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Add Vehicle */}
            {!isReadOnlyRole && (
              <Allow need="inventory.adjust"><form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    await fleetApi.saveVehicle(sessionToken, {
                      reg_plate: vehPlate,
                      vehicle_class: vehClass,
                      make_model: vehMakeModel,
                      seat_capacity: Number(vehSeats || 14),
                      fuel_type: vehFuel,
                      current_odometer_km: Number(vehOdo || 0),
                      insurance_provider: vehInsProvider || undefined,
                      insurance_expiry_date: vehInsExpiry || undefined,
                      ntsa_inspection_expiry_date: vehNtsaExpiry || undefined,
                      tlb_psv_expiry_date: vehTlbExpiry || undefined,
                      speed_governor_expiry_date: vehGovExpiry || undefined,
                      verification_status: 'VERIFIED',
                    });
                    onNotify(`Saved vehicle ${vehPlate.toUpperCase()}.`, 'ok');
                    setVehPlate('');
                    await loadWorkspace();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Failed to save vehicle.', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs"
              >
                <h3 className="font-bold text-slate-900 uppercase tracking-wide">
                  Register Vehicle, Car, Truck or Equipment
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Number Plate / Asset Code *"
                    value={vehPlate}
                    onChange={(e) => setVehPlate(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono uppercase"
                  />
                  <MazeSelect
                    value={selectedPresetKey}
                    onChange={(e) => {
                      const key = e.target.value;
                      setSelectedPresetKey(key);
                      const spec = VEHICLE_CLASSES.find((c) => c.key === key);
                      if (spec) {
                        setVehClass(spec.id);
                        setVehSeats(String(spec.defaultSeats));
                      }
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {VEHICLE_CLASSES.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="text"
                    required
                    placeholder={
                      VEHICLE_CLASSES.find((c) => c.key === selectedPresetKey)?.defaultMakeExample ||
                      'Make, Model & Equipment Type'
                    }
                    value={vehMakeModel}
                    onChange={(e) => setVehMakeModel(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      min="1"
                      placeholder="Seats"
                      value={vehSeats}
                      onChange={(e) => setVehSeats(e.target.value)}
                      className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                    <input
                      type="number"
                      min="0"
                      placeholder="Odo km"
                      value={vehOdo}
                      onChange={(e) => setVehOdo(e.target.value)}
                      className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <MazeSelect
                    value={vehFuel}
                    onChange={(e) => setVehFuel(e.target.value as FleetFuelType)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="DIESEL">DIESEL</option>
                    <option value="PETROL">PETROL</option>
                    <option value="ELECTRIC">ELECTRIC</option>
                    <option value="HYBRID">HYBRID</option>
                  </MazeSelect>
                  <input
                    type="text"
                    placeholder="Insurance Provider"
                    value={vehInsProvider}
                    onChange={(e) => setVehInsProvider(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <div>
                    <label className="text-[10px] text-slate-500">Insurance Expiry</label>
                    <input
                      type="date"
                      value={vehInsExpiry}
                      onChange={(e) => setVehInsExpiry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500">NTSA Inspection Expiry</label>
                    <input
                      type="date"
                      value={vehNtsaExpiry}
                      onChange={(e) => setVehNtsaExpiry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500">TLB / PSV Licence Expiry</label>
                    <input
                      type="date"
                      value={vehTlbExpiry}
                      onChange={(e) => setVehTlbExpiry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500">Speed Governor Expiry</label>
                    <input
                      type="date"
                      value={vehGovExpiry}
                      onChange={(e) => setVehGovExpiry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Save Vehicle
                </button>
              </form></Allow>
            )}

            {/* Add Driver */}
            {!isReadOnlyRole && (
              <Allow need="staff.manage"><form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    await fleetApi.saveDriver(sessionToken, {
                      driver_code: drvCode || undefined,
                      full_name: drvName,
                      phone: drvPhone || undefined,
                      licence_no: drvLicNo || undefined,
                      licence_class: drvLicClass || undefined,
                      licence_expiry_date: drvLicExpiry || undefined,
                      psv_badge_no: drvPsvNo || undefined,
                      psv_badge_expiry_date: drvPsvExpiry || undefined,
                      assigned_vehicle_id: drvVehId || undefined,
                      default_commission_bps: Math.round(Number(drvCommPct || 0) * 100),
                      verification_status: 'VERIFIED',
                    });
                    onNotify(`Saved driver ${drvName}.`, 'ok');
                    setDrvName('');
                    setDrvPhone('');
                    setDrvLicNo('');
                    setDrvPsvNo('');
                    await loadWorkspace();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Failed to save driver.', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs"
              >
                <h3 className="font-bold text-slate-900 uppercase tracking-wide">
                  Register Driver
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Full Name *"
                    value={drvName}
                    onChange={(e) => setDrvName(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    type="text"
                    placeholder="Phone"
                    value={drvPhone}
                    onChange={(e) => setDrvPhone(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Driver Code (auto)"
                    value={drvCode}
                    onChange={(e) => setDrvCode(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    placeholder="Default Commission %"
                    value={drvCommPct}
                    onChange={(e) => setDrvCommPct(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Driving Licence No."
                    value={drvLicNo}
                    onChange={(e) => setDrvLicNo(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Licence Class (e.g. ABCE)"
                    value={drvLicClass}
                    onChange={(e) => setDrvLicClass(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <div>
                    <label className="text-[10px] text-slate-500">Licence Expiry</label>
                    <input
                      type="date"
                      value={drvLicExpiry}
                      onChange={(e) => setDrvLicExpiry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500">PSV Badge Expiry</label>
                    <input
                      type="date"
                      value={drvPsvExpiry}
                      onChange={(e) => setDrvPsvExpiry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="PSV Badge No."
                    value={drvPsvNo}
                    onChange={(e) => setDrvPsvNo(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <MazeSelect
                    value={drvVehId}
                    onChange={(e) => setDrvVehId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Assigned Vehicle (optional)</option>
                    {(data?.vehicles || []).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.reg_plate}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Save Driver
                </button>
              </form></Allow>
            )}
          </div>

          {/* Fleet & Driver Directory Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
              <h3 className="font-bold text-slate-900 uppercase tracking-wide mb-2">
                Fleet Vehicles ({data?.vehicles.length || 0})
              </h3>
              <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-2">Plate</th>
                    <th className="py-1.5 pr-2">Model / Class</th>
                    <th className="py-1.5 pr-2 text-right">Odometer</th>
                    <th className="py-1.5">Expiries</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.vehicles || []).map((v) => (
                    <tr key={v.id}>
                      <td className="py-2 pr-2 font-mono font-bold text-slate-900">
                        {v.reg_plate}
                      </td>
                      <td className="py-2 pr-2">
                        <div>{v.make_model}</div>
                        <div className="text-[11px] text-slate-500">
                          {v.seat_capacity} seats · {v.fuel_type}
                        </div>
                      </td>
                      <td className="py-2 pr-2 text-right font-mono">
                        {v.current_odometer_km.toLocaleString()} km
                      </td>
                      <td className="py-2 text-[11px] text-slate-600 font-mono">
                        INS: {v.insurance_expiry_date || '—'} · NTSA:{' '}
                        {v.ntsa_inspection_expiry_date || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
              <h3 className="font-bold text-slate-900 uppercase tracking-wide mb-2">
                Drivers ({data?.drivers.length || 0})
              </h3>
              <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-2">Driver</th>
                    <th className="py-1.5 pr-2">Licence / PSV</th>
                    <th className="py-1.5 text-right">Comm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.drivers || []).map((d) => (
                    <tr key={d.id}>
                      <td className="py-2 pr-2">
                        <div className="font-semibold text-slate-900">{d.full_name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {d.driver_code} {d.phone ? `· ${d.phone}` : ''}
                        </div>
                      </td>
                      <td className="py-2 pr-2 text-[11px] font-mono text-slate-600">
                        DL: {d.licence_expiry_date || '—'} · PSV: {d.psv_badge_expiry_date || '—'}
                      </td>
                      <td className="py-2 text-right font-mono font-semibold">
                        {fmtPct(d.default_commission_bps)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: FUEL, MAINTENANCE SCHEDULES, SERVICE HISTORY & TYRE TRACKING */}
      {subTab === 'fuel_maint_tyres' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Fuel Log Form */}
            {!isReadOnlyRole && (
              <Allow need="inventory.adjust"><form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!fuelVehId) return;
                  setBusy(true);
                  try {
                    const res = await fleetApi.recordFuelLog(sessionToken, {
                      vehicle_id: fuelVehId,
                      fill_date: fuelDate,
                      station_name: fuelStation || undefined,
                      litres_milli: Math.round(Number(fuelLitres || 0) * 1000),
                      total_cost_minor: Math.round(Number(fuelCostKes || 0) * 100),
                      odometer_km: Number(fuelOdo || 0),
                      full_tank: fuelFullTank,
                      vat_eligible: fuelVatElig,
                      payment_method: fuelPayMethod,
                    });
                    onNotify(
                      `Logged fuel fill · ${(res.fuel_log.efficiency_x100 / 100).toFixed(2)} km/L.`,
                      'ok'
                    );
                    await loadWorkspace();
                    onRefreshErp();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Fuel log failed.', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
              >
                <h3 className="font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                  <Fuel className="w-4 h-4 text-emerald-700" />
                  Record Fuel Fill
                </h3>
                <MazeSelect
                  value={fuelVehId}
                  onChange={(e) => setFuelVehId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  required
                >
                  {(data?.vehicles || []).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.reg_plate} ({v.current_odometer_km} km)
                    </option>
                  ))}
                </MazeSelect>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={fuelDate}
                    onChange={(e) => setFuelDate(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    required
                    placeholder="Odometer km *"
                    value={fuelOdo}
                    onChange={(e) => setFuelOdo(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    step="0.1"
                    required
                    placeholder="Litres *"
                    value={fuelLitres}
                    onChange={(e) => setFuelLitres(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    required
                    placeholder="Total Cost KES *"
                    value={fuelCostKes}
                    onChange={(e) => setFuelCostKes(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Station (e.g. Rubis)"
                    value={fuelStation}
                    onChange={(e) => setFuelStation(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                  <MazeSelect
                    value={fuelPayMethod}
                    onChange={(e) => setFuelPayMethod(e.target.value as FleetPaymentMethod)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="mpesa">M-Pesa</option>
                    <option value="cash">Cash</option>
                    <option value="bank">Bank / Card</option>
                    <option value="credit">Fuel Card / AP</option>
                  </MazeSelect>
                </div>
                <div className="flex items-center gap-4 text-[11px]">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={fuelFullTank}
                      onChange={(e) => setFuelFullTank(e.target.checked)}
                    />
                    Full tank (compute km/L)
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={fuelVatElig}
                      onChange={(e) => setFuelVatElig(e.target.checked)}
                    />
                    VAT Invoice
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Post Fuel Log
                </button>
              </form></Allow>
            )}

            {/* Service Log & Maintenance Schedule */}
            {!isReadOnlyRole && (
              <Allow need="inventory.adjust"><form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!svcVehId) return;
                  setBusy(true);
                  try {
                    await fleetApi.recordServiceLog(sessionToken, {
                      vehicle_id: svcVehId,
                      schedule_id: svcSchedId || undefined,
                      service_date: svcDate,
                      odometer_km: Number(svcOdo || 0),
                      service_type: svcType,
                      vendor_name: svcVendor || undefined,
                      parts_cost_minor: Math.round(Number(svcPartsKes || 0) * 100),
                      labour_cost_minor: Math.round(Number(svcLabourKes || 0) * 100),
                      payment_method: svcPayMethod,
                    });
                    onNotify('Service log recorded and posted to ledger.', 'ok');
                    await loadWorkspace();
                    onRefreshErp();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Service log failed.', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
              >
                <h3 className="font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                  <Wrench className="w-4 h-4 text-slate-700" />
                  Record Maintenance Service
                </h3>
                <MazeSelect
                  value={svcVehId}
                  onChange={(e) => setSvcVehId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  required
                >
                  {(data?.vehicles || []).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.reg_plate}
                    </option>
                  ))}
                </MazeSelect>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <MazeSelect
                    value={svcSchedId}
                    onChange={(e) => setSvcSchedId(e.target.value)}
                    className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Unscheduled / Ad-hoc repair</option>
                    {(data?.maintenance_schedules || [])
                      .filter((s) => s.vehicle_id === svcVehId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.service_type} (due {s.next_due_km} km)
                        </option>
                      ))}
                  </MazeSelect>
                  <input
                    type="text"
                    required
                    placeholder="Service Type"
                    value={svcType}
                    onChange={(e) => setSvcType(e.target.value)}
                    className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    type="date"
                    value={svcDate}
                    onChange={(e) => setSvcDate(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    placeholder="Odometer km"
                    value={svcOdo}
                    onChange={(e) => setSvcOdo(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    placeholder="Parts KES"
                    value={svcPartsKes}
                    onChange={(e) => setSvcPartsKes(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    placeholder="Labour KES"
                    value={svcLabourKes}
                    onChange={(e) => setSvcLabourKes(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Garage / Vendor"
                    value={svcVendor}
                    onChange={(e) => setSvcVendor(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                  <MazeSelect
                    value={svcPayMethod}
                    onChange={(e) => setSvcPayMethod(e.target.value as FleetPaymentMethod)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="cash">Cash</option>
                    <option value="mpesa">M-Pesa</option>
                    <option value="bank">Bank</option>
                    <option value="credit">Garage Credit (AP)</option>
                  </MazeSelect>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Log Service &amp; Post Expense
                </button>
              </form></Allow>
            )}

            {/* Tyre Register Form */}
            {!isReadOnlyRole && (
              <Allow need="inventory.adjust"><form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!tyrVehId) return;
                  setBusy(true);
                  try {
                    await fleetApi.saveTyre(sessionToken, {
                      vehicle_id: tyrVehId,
                      serial_no: tyrSerial,
                      brand_size: tyrBrandSize,
                      wheel_position: tyrPos,
                      install_date: todayIso(),
                      install_odometer_km: Number(tyrInstOdo || 0),
                      current_odometer_km: Number(tyrInstOdo || 0),
                      tread_depth_mm_x10: Math.round(Number(tyrTreadMm || 10) * 10),
                      expected_life_km: Number(tyrExpKm || 60000),
                      purchase_cost_minor: Math.round(Number(tyrCostKes || 0) * 100),
                      status: 'IN_SERVICE',
                      payment_method: tyrPayMethod,
                    });
                    onNotify(`Registered tyre ${tyrSerial.toUpperCase()}.`, 'ok');
                    setTyrSerial('');
                    await loadWorkspace();
                    onRefreshErp();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Tyre save failed.', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
              >
                <h3 className="font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                  <Gauge className="w-4 h-4 text-slate-700" />
                  Track Tyre Fitment
                </h3>
                <MazeSelect
                  value={tyrVehId}
                  onChange={(e) => setTyrVehId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  required
                >
                  {(data?.vehicles || []).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.reg_plate}
                    </option>
                  ))}
                </MazeSelect>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Serial No *"
                    value={tyrSerial}
                    onChange={(e) => setTyrSerial(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono uppercase"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Size (215/75R16)"
                    value={tyrBrandSize}
                    onChange={(e) => setTyrBrandSize(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                  <MazeSelect
                    value={tyrPos}
                    onChange={(e) => setTyrPos(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {WHEEL_POSITIONS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    placeholder="Install Odo km"
                    value={tyrInstOdo}
                    onChange={(e) => setTyrInstOdo(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    step="0.5"
                    placeholder="Tread (mm)"
                    value={tyrTreadMm}
                    onChange={(e) => setTyrTreadMm(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    placeholder="Expected Life km"
                    value={tyrExpKm}
                    onChange={(e) => setTyrExpKm(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    placeholder="Purchase Cost KES"
                    value={tyrCostKes}
                    onChange={(e) => setTyrCostKes(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <MazeSelect
                    value={tyrPayMethod}
                    onChange={(e) => setTyrPayMethod(e.target.value as FleetPaymentMethod)}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="bank">Bank / Card</option>
                    <option value="mpesa">M-Pesa</option>
                    <option value="cash">Cash</option>
                    <option value="credit">AP Credit</option>
                  </MazeSelect>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Register Tyre
                </button>
              </form></Allow>
            )}
          </div>

          {/* Maintenance Schedule Creator */}
          {!isReadOnlyRole && (
            <Allow need="inventory.adjust"><form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!mschVehId) return;
                setBusy(true);
                try {
                  await fleetApi.saveMaintenanceSchedule(sessionToken, {
                    vehicle_id: mschVehId,
                    service_type: mschType,
                    interval_km: Number(mschIntKm || 5000),
                    interval_days: Number(mschIntDays || 90),
                    est_cost_minor: Math.round(Number(mschEstKes || 0) * 100),
                  });
                  onNotify('Maintenance schedule saved.', 'ok');
                  await loadWorkspace();
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Schedule failed.', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-center gap-2"
            >
              <span className="font-bold text-slate-900 mr-2">New Service Schedule:</span>
              <MazeSelect
                value={mschVehId}
                onChange={(e) => setMschVehId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                {(data?.vehicles || []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.reg_plate}
                  </option>
                ))}
              </MazeSelect>
              <input
                type="text"
                value={mschType}
                onChange={(e) => setMschType(e.target.value)}
                placeholder="Service Type"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200"
              />
              <input
                type="number"
                value={mschIntKm}
                onChange={(e) => setMschIntKm(e.target.value)}
                placeholder="Interval km"
                className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="number"
                value={mschIntDays}
                onChange={(e) => setMschIntDays(e.target.value)}
                placeholder="Interval days"
                className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="number"
                value={mschEstKes}
                onChange={(e) => setMschEstKes(e.target.value)}
                placeholder="Est KES"
                className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold"
              >
                Add Schedule
              </button>
            </form></Allow>
          )}

          {/* Fuel Logs & Tyre Lifecycle Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
              <h3 className="font-bold text-slate-900 uppercase tracking-wide mb-2">
                Fuel Logs &amp; Efficiency ({data?.fuel_logs.length || 0})
              </h3>
              <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-2">Date / Plate</th>
                    <th className="py-1.5 pr-2 text-right">Litres</th>
                    <th className="py-1.5 pr-2 text-right">Distance</th>
                    <th className="py-1.5 pr-2 text-right">km/L</th>
                    <th className="py-1.5 text-right">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.fuel_logs || []).slice(0, 20).map((f) => {
                    const v = data?.vehicles.find((vh) => vh.id === f.vehicle_id);
                    return (
                      <tr key={f.id}>
                        <td className="py-2 pr-2">
                          <div className="font-mono font-bold">{v?.reg_plate || f.vehicle_id}</div>
                          <div className="text-[11px] text-slate-500">{f.fill_date}</div>
                        </td>
                        <td className="py-2 pr-2 text-right font-mono">
                          {(f.litres_milli / 1000).toFixed(1)} L
                        </td>
                        <td className="py-2 pr-2 text-right font-mono">{f.distance_km} km</td>
                        <td className="py-2 pr-2 text-right font-mono font-bold text-emerald-700">
                          {f.efficiency_x100 > 0
                            ? `${(f.efficiency_x100 / 100).toFixed(2)}`
                            : '—'}
                        </td>
                        <td className="py-2 text-right font-mono">{fmtKes(f.total_cost_minor)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
              <h3 className="font-bold text-slate-900 uppercase tracking-wide mb-2">
                Tyre Tracking ({data?.tyres.length || 0})
              </h3>
              <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-2">Serial / Pos</th>
                    <th className="py-1.5 pr-2 text-right">Run km</th>
                    <th className="py-1.5 pr-2 text-right">KES/km</th>
                    <th className="py-1.5 text-right">Status / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.tyres || []).map((t) => {
                    const veh = data?.vehicles.find((v) => v.id === t.vehicle_id);
                    const stats = computeTyreCostPerKm(t, veh?.current_odometer_km);
                    return (
                      <tr key={t.id}>
                        <td className="py-2 pr-2">
                          <div className="font-mono font-bold">
                            {t.serial_no} · {veh?.reg_plate || ''}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {t.wheel_position} · {t.brand_size} ({(t.tread_depth_mm_x10 / 10).toFixed(1)}mm)
                          </div>
                        </td>
                        <td className="py-2 pr-2 text-right font-mono">
                          {stats.km_run.toLocaleString()} km
                        </td>
                        <td className="py-2 pr-2 text-right font-mono">
                          {fmtKes(stats.cost_per_km_minor)}
                        </td>
                        <td className="py-2 text-right space-x-1">
                          <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold text-[10px]">
                            {t.status}
                          </span>
                          {!isReadOnlyRole && t.status !== 'RETIRED' && (
                            <Allow need="inventory.adjust"><button
                              type="button"
                              onClick={async () => {
                                setBusy(true);
                                try {
                                  const nextStatus: FleetTyreStatus =
                                    t.status === 'IN_SERVICE' ? 'RETREADING' : 'IN_SERVICE';
                                  await fleetApi.saveTyre(sessionToken, {
                                    ...t,
                                    status: nextStatus,
                                    retread_count:
                                      nextStatus === 'RETREADING'
                                        ? t.retread_count + 1
                                        : t.retread_count,
                                    notes: t.notes || undefined,
                                    retired_date: t.retired_date || undefined,
                                  });
                                  await loadWorkspace();
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-50 text-[10px] font-semibold"
                            >
                              {t.status === 'IN_SERVICE' ? 'Retread' : 'Refit'}
                            </button></Allow>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: DRIVER COMMISSIONS, POLICY/TAX VERIFICATION & PROFITABILITY REPORTS */}
      {subTab === 'commissions_reports' && report && (
        <div className="space-y-4 text-xs">
          {/* Executive Fleet KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">Load Factor</div>
              <div className="text-lg font-bold font-mono text-slate-900">
                {fmtPct(report.overall_load_factor_bps)}
              </div>
              <div className="text-[11px] text-slate-500">
                {report.total_tickets_sold} / {report.total_seats_offered} seats
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">Cost per km</div>
              <div className="text-lg font-bold font-mono text-slate-900">
                {fmtKes(report.cost_per_km_minor)}
              </div>
              <div className="text-[11px] text-slate-500">
                {report.total_distance_km.toLocaleString()} km total
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">Cost per Passenger</div>
              <div className="text-lg font-bold font-mono text-slate-900">
                {fmtKes(report.cost_per_passenger_minor)}
              </div>
              <div className="text-[11px] text-slate-500">
                {report.total_tickets_sold} passengers
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">Empty-Seat Loss Est.</div>
              <div className="text-lg font-bold font-mono text-amber-700">
                {fmtKes(report.est_empty_seat_opportunity_minor)}
              </div>
              <div className="text-[11px] text-slate-500">
                {report.total_empty_seats} empty seats
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">Fuel Efficiency</div>
              <div className="text-lg font-bold font-mono text-slate-900">
                {(report.fleet_avg_km_per_l_x100 / 100).toFixed(2)} km/L
              </div>
              <div className="text-[11px] text-slate-500">
                Fuel: {fmtKes(report.total_fuel_cost_minor)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">Fleet Net Profit</div>
              <div
                className={`text-lg font-bold font-mono ${
                  report.fleet_net_profit_minor >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {fmtKes(report.fleet_net_profit_minor)}
              </div>
              <div className="text-[11px] text-slate-500">
                Rev: {fmtKes(report.net_ticket_revenue_minor)}
              </div>
            </div>
          </div>

          {/* Route Profitability & Empty Seat Analysis */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
            <h3 className="font-bold text-slate-900 uppercase tracking-wide mb-2">
              Route Profitability &amp; Empty-Seat Analysis
            </h3>
            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-1.5 pr-2">Route</th>
                  <th className="py-1.5 pr-2 text-right">Trips</th>
                  <th className="py-1.5 pr-2 text-right">Load Factor</th>
                  <th className="py-1.5 pr-2 text-right">Empty Seats (Est Opp)</th>
                  <th className="py-1.5 pr-2 text-right">Net Revenue</th>
                  <th className="py-1.5 pr-2 text-right">Operating Cost</th>
                  <th className="py-1.5 text-right">Net Profit (Margin)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.by_route.map((rr) => (
                  <tr key={rr.route_id}>
                    <td className="py-2 pr-2 font-semibold text-slate-900">{rr.route_name}</td>
                    <td className="py-2 pr-2 text-right font-mono">{rr.trips_count}</td>
                    <td className="py-2 pr-2 text-right font-mono">
                      {fmtPct(rr.load_factor_bps)} ({rr.seats_sold}/{rr.seats_offered})
                    </td>
                    <td className="py-2 pr-2 text-right font-mono text-amber-700">
                      {rr.empty_seats} ({fmtKes(rr.est_empty_seat_opportunity_minor)})
                    </td>
                    <td className="py-2 pr-2 text-right font-mono">{fmtKes(rr.net_revenue_minor)}</td>
                    <td className="py-2 pr-2 text-right font-mono">{fmtKes(rr.total_cost_minor)}</td>
                    <td
                      className={`py-2 text-right font-mono font-bold ${
                        rr.net_profit_minor >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {fmtKes(rr.net_profit_minor)} ({fmtPct(rr.margin_bps)})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>

          {/* Vehicle Cost/km & Cost/Passenger Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
            <h3 className="font-bold text-slate-900 uppercase tracking-wide mb-2">
              Vehicle Efficiency, Cost per km &amp; Cost per Passenger
            </h3>
            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-1.5 pr-2">Vehicle</th>
                  <th className="py-1.5 pr-2 text-right">Distance</th>
                  <th className="py-1.5 pr-2 text-right">km/L</th>
                  <th className="py-1.5 pr-2 text-right">Load Factor</th>
                  <th className="py-1.5 pr-2 text-right">Cost / km</th>
                  <th className="py-1.5 pr-2 text-right">Cost / Pax</th>
                  <th className="py-1.5 text-right">Net Contribution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.by_vehicle.map((vr) => (
                  <tr key={vr.vehicle_id}>
                    <td className="py-2 pr-2 font-mono font-bold text-slate-900">{vr.reg_plate}</td>
                    <td className="py-2 pr-2 text-right font-mono">
                      {vr.total_km.toLocaleString()} km
                    </td>
                    <td className="py-2 pr-2 text-right font-mono">
                      {(vr.avg_efficiency_x100 / 100).toFixed(2)}
                    </td>
                    <td className="py-2 pr-2 text-right font-mono">
                      {fmtPct(vr.load_factor_bps)}
                    </td>
                    <td className="py-2 pr-2 text-right font-mono">
                      {fmtKes(vr.cost_per_km_minor)}
                    </td>
                    <td className="py-2 pr-2 text-right font-mono">
                      {fmtKes(vr.cost_per_passenger_minor)}
                    </td>
                    <td
                      className={`py-2 text-right font-mono font-bold ${
                        vr.net_contribution_minor >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {fmtKes(vr.net_contribution_minor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>

          {/* Driver Commissions & Payout Desk */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                  <UserCheck className="w-4 h-4 text-slate-700" />
                  Driver Commission Payouts
                </h3>
                <MazeSelect
                  value={payoutMethod}
                  onChange={(e) => setPayoutMethod(e.target.value as FleetPayoutMethod)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="mpesa">Pay via M-Pesa</option>
                  <option value="cash">Pay via Cash</option>
                  <option value="bank">Pay via Bank</option>
                </MazeSelect>
              </div>
              <div className="space-y-2">
                {accruedByDriver.map((d) => (
                  <div
                    key={d.driver_id}
                    className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">{d.driver_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {d.entries_count} accrued entry(ies)
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">
                        {fmtKes(d.accrued_minor)}
                      </span>
                      {!isReadOnlyRole && (
                        <Allow need="ledger.post"><button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              const res = await fleetApi.payoutDriverCommissions(sessionToken, {
                                driver_id: d.driver_id,
                                payment_method: payoutMethod,
                              });
                              onNotify(
                                `Paid ${fmtKes(res.payout_minor)} to ${res.driver_name}.`,
                                'ok'
                              );
                              await loadWorkspace();
                              onRefreshErp();
                            } catch (err) {
                              onNotify(
                                err instanceof Error ? err.message : 'Payout failed.',
                                'err'
                              );
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-3 py-1 rounded-lg bg-[#2EAB48] text-white font-semibold"
                        >
                          Pay Out
                        </button></Allow>
                      )}
                    </div>
                  </div>
                ))}
                {accruedByDriver.length === 0 && (
                  <p className="text-slate-400 py-2">No unpaid accrued driver commissions.</p>
                )}
              </div>

              {!isReadOnlyRole && (
                <Allow need="staff.manage"><form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBusy(true);
                    try {
                      await fleetApi.saveCommissionRule(sessionToken, {
                        driver_id: crDriverId,
                        route_id: crRouteId,
                        commission_type: crType,
                        rate_bps:
                          crType === 'PERCENT_BPS' ? Math.round(Number(crValue || 0) * 100) : 0,
                        flat_minor:
                          crType !== 'PERCENT_BPS' ? Math.round(Number(crValue || 0) * 100) : 0,
                        effective_from: crEffFrom,
                        verification_status: 'VERIFIED',
                      });
                      onNotify('Driver commission rule saved.', 'ok');
                      await loadWorkspace();
                    } catch (err) {
                      onNotify(
                        err instanceof Error ? err.message : 'Failed to save commission rule.',
                        'err'
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2"
                >
                  <MazeSelect
                    value={crDriverId}
                    onChange={(e) => setCrDriverId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="*">All Drivers (*)</option>
                    {(data?.drivers || []).map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.full_name}
                      </option>
                    ))}
                  </MazeSelect>
                  <MazeSelect
                    value={crRouteId}
                    onChange={(e) => setCrRouteId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="*">All Routes (*)</option>
                    {(data?.routes || []).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </MazeSelect>
                  <MazeSelect
                    value={crType}
                    onChange={(e) => setCrType(e.target.value as FleetCommissionType)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="PERCENT_BPS">Percent (% of fare)</option>
                    <option value="FLAT_PER_SEAT_MINOR">Flat KES / Seat</option>
                    <option value="FLAT_PER_TRIP_MINOR">Flat KES / Trip</option>
                  </MazeSelect>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      step="0.5"
                      value={crValue}
                      onChange={(e) => setCrValue(e.target.value)}
                      placeholder={crType === 'PERCENT_BPS' ? '%' : 'KES'}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold whitespace-nowrap"
                    >
                      Save Rule
                    </button>
                  </div>
                </form></Allow>
              )}
            </div>

            {/* Effective-Dated Policy & Tax Rules Verification */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="font-bold text-slate-900 uppercase tracking-wide">
                Effective-Dated Policy &amp; Tax Rules (Verification Registry)
              </h3>
              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                {(data?.tax_rules || []).map((tr) => (
                  <div
                    key={tr.id}
                    className="p-2 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">
                        TAX · {tr.tax_code} ({(tr.rate_bps / 100).toFixed(2)}%)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {tr.label} · eff {tr.effective_from}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold text-[10px] ${
                          tr.verification_status === 'VERIFIED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {tr.verification_status}
                      </span>
                      {!isReadOnlyRole && tr.verification_status === 'NEEDS_VERIFICATION' && (
                        <Allow need="branches.manage"><button
                          type="button"
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await fleetApi.saveTaxRule(sessionToken, {
                                id: tr.id,
                                tax_code: tr.tax_code,
                                label: tr.label,
                                rate_bps: tr.rate_bps,
                                tax_inclusive: tr.tax_inclusive === 1,
                                output_account_code: tr.output_account_code,
                                effective_from: tr.effective_from,
                                verification_status: 'VERIFIED',
                              });
                              onNotify(`Verified ${tr.tax_code}.`, 'ok');
                              await loadWorkspace();
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-2 py-0.5 rounded border border-emerald-300 text-emerald-700 font-semibold text-[10px]"
                        >
                          Verify
                        </button></Allow>
                      )}
                    </div>
                  </div>
                ))}

                {(data?.policies || []).map((pol) => (
                  <div
                    key={pol.id}
                    className="p-2 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">
                        {pol.rule_key}:{' '}
                        <span className="font-mono">
                          {pol.value_text || `${pol.value_int} ${pol.unit}`}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {pol.notes || `Effective ${pol.effective_from}`}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold text-[10px] ${
                          pol.verification_status === 'VERIFIED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {pol.verification_status}
                      </span>
                      {!isReadOnlyRole && pol.verification_status === 'NEEDS_VERIFICATION' && (
                        <Allow need="branches.manage"><button
                          type="button"
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await fleetApi.savePolicyRule(sessionToken, {
                                id: pol.id,
                                rule_key: pol.rule_key as FleetPolicyRuleKey,
                                value_int: pol.value_int,
                                value_text: pol.value_text ?? undefined,
                                unit: pol.unit,
                                effective_from: pol.effective_from,
                                verification_status: 'VERIFIED' as FleetVerificationStatus,
                                notes: pol.notes || undefined,
                              });
                              onNotify(`Verified ${pol.rule_key}.`, 'ok');
                              await loadWorkspace();
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-2 py-0.5 rounded border border-emerald-300 text-emerald-700 font-semibold text-[10px]"
                        >
                          Verify
                        </button></Allow>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
