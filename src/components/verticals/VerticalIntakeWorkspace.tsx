import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { t } from '../../lib/i18n';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  BatteryCharging,
  BedDouble,
  BookOpen,
  Building2,
  Bus,
  Calculator,
  Calendar,
  CalendarClock,
  Car,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Cpu,
  Download,
  FileSpreadsheet,
  Flame,
  Fuel,
  Gauge,
  Gem,
  GraduationCap,
  Grid3X3,
  Hammer,
  KeyRound,
  Layers,
  Package,
  Pill,
  Plus,
  Receipt,
  RefreshCw,
  Ruler,
  Scale,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Sprout,
  Sun,
  Tag,
  Ticket,
  Truck,
  Upload,
  Users,
  Utensils,
  Wifi,
  Wrench,
} from 'lucide-react';
import { fleetApi } from '../../lib/fleetApi.ts';
import {
  homeKitchenFurnitureApi,
  type HomeKitchenFurnitureBootstrapResponse,
} from '../../lib/homeKitchenFurnitureApi.ts';
import {
  schoolBookshopApi,
  type SchoolBookshopBootstrapResponse,
} from '../../lib/schoolBookshopApi.ts';
import {
  equipmentRentalApi,
  type EquipmentRentalBootstrapResponse,
} from '../../lib/equipmentRentalApi.ts';
import {
  realEstateApi,
  type RealEstateBootstrapResponse,
} from '../../lib/realEstateApi.ts';
import {
  computeRealEstateReports,
  kesToMinorInt as reKesToMinorInt,
  minorToKesDisplay as reMinorToKesDisplay,
} from '../../shared/realEstate/engine.ts';
import type {
  RealEstateListingMode,
  RealEstatePropertyType,
} from '../../shared/realEstate/types.ts';
import {
  computeEquipmentRentalReports,
  kesToMinorInt,
  resolveEffectiveRentalPolicy,
} from '../../shared/equipmentRental/engine.ts';
import {
  computeCurtainFabricRequirement,
  minorIntToKes,
  resolveEffectiveHlkfPolicy,
} from '../../shared/homeKitchenFurniture/engine.ts';
import { parseIsbnImportFile } from '../../shared/schoolBookshop/engine.ts';
import type { IsbnImportParseResult } from '../../shared/schoolBookshop/types.ts';
import type { BusinessVerticalConfig, BusinessVerticalId } from '../../shared/businessVerticals.ts';
import type { FleetFuelType, FleetVehicleClass, FleetVehicleRecord } from '../../shared/fleet/types.ts';
import type { VendorSku } from '../../shared/types.ts';
import { AgrovetInlineWorkbench } from '../agrovet/AgrovetInlineWorkbench.tsx';
import { PharmacyInlineWorkbench } from '../pharmacy/PharmacyInlineWorkbench.tsx';
import { EnergySolarInlineWorkbench } from '../energySolar/EnergySolarInlineWorkbench.tsx';
import { IspInlineWorkbench } from '../isp/IspInlineWorkbench.tsx';
import { getVerticalBlueprint, type VerticalErpModuleId } from './VerticalWorkspaceLauncher.tsx';

interface VerticalIntakeWorkspaceProps {
  vertical: BusinessVerticalConfig;
  sessionToken: string;
  businessUid: string;
  skus: VendorSku[];
  onOpenErpModule: (erpTab: VerticalErpModuleId, subTab?: string) => void;
  onOpenItemModelModal: (skuId?: string, tab?: 'units' | 'variants' | 'batches' | 'serials') => void;
  onOpenQuickSku: () => void;
  onOpenDirectRestock: () => void;
  onOpenB2bReceive: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const TRANSPORT_VEHICLE_PRESETS: Array<{
  key: string;
  vehicleClass: FleetVehicleClass;
  label: string;
  defaultSeats: number;
  example: string;
}> = [
  { key: 'CAR_SEDAN', vehicleClass: 'SHUTTLE_7', label: 'Car / Sedan / Executive Cab (4 Seats)', defaultSeats: 4, example: 'Toyota Fielder / Axio' },
  { key: 'SUV_CRUISER', vehicleClass: 'SHUTTLE_7', label: 'SUV / 4x4 Tour Cruiser (7 Seats)', defaultSeats: 7, example: 'Toyota Noah / Land Cruiser' },
  { key: 'SHUTTLE_11', vehicleClass: 'SHUTTLE_11', label: '11-Seater Executive Shuttle', defaultSeats: 11, example: 'Toyota Hiace Executive' },
  { key: 'MATATU_14', vehicleClass: 'MATATU_14', label: '14-Seater Matatu / PSV Van', defaultSeats: 14, example: 'Toyota Hiace Shark' },
  { key: 'MINIBUS_33', vehicleClass: 'MINIBUS_33', label: '33-Seater Minibus / Coaster', defaultSeats: 33, example: 'Isuzu NQR' },
  { key: 'COACH_45', vehicleClass: 'COACH_45', label: '45-Seater Highway Coach', defaultSeats: 45, example: 'Scania / Isuzu Bus' },
  { key: 'TRUCK_LORRY', vehicleClass: 'VAN_CARGO', label: 'Pickup / Cargo Van / Lorry Truck', defaultSeats: 3, example: 'Isuzu FRR / Hilux' },
  { key: 'EQUIPMENT', vehicleClass: 'VAN_CARGO', label: 'Transport Equipment (Trailer / Forklift / Crane)', defaultSeats: 1, example: 'Flatbed Trailer / 3T Forklift' },
  { key: 'BODA', vehicleClass: 'BODA', label: 'Boda / Motorcycle / Tuk-Tuk', defaultSeats: 2, example: 'Boxer BM150 / TVS' },
];

interface VerticalDomainCard {
  id: string;
  title: string;
  badge: string;
  description: string;
  actionLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  onAction: () => void;
}

export const VerticalIntakeWorkspace: React.FC<VerticalIntakeWorkspaceProps> = ({
  vertical,
  sessionToken,
  skus,
  onOpenErpModule,
  onOpenItemModelModal,
  onOpenQuickSku,
  onOpenDirectRestock,
  onOpenB2bReceive,
  onNotify,
}) => {
  const blueprint = useMemo(() => getVerticalBlueprint(vertical.id), [vertical.id]);
  const [selectedSkuId, setSelectedSkuId] = useState<string>(() => skus[0]?.id || '');

  useEffect(() => {
    if (!selectedSkuId && skus[0]?.id) {
      setSelectedSkuId(skus[0].id);
    }
  }, [selectedSkuId, skus]);

  // Fleet & Equipment registration state (for Travelling & Transport, Energy, Wholesalers, Events)
  const isFleetPrimary = vertical.id === 'Travelling & Transport';
  const [fleetVehicles, setFleetVehicles] = useState<FleetVehicleRecord[]>([]);
  const [fleetLoading, setFleetLoading] = useState(false);
  const [presetKey, setPresetKey] = useState('CAR_SEDAN');
  const [regPlate, setRegPlate] = useState('');
  const [makeModel, setMakeModel] = useState('');
  const [modelYear, setModelYear] = useState('2021');
  const [seatCapacity, setSeatCapacity] = useState('4');
  const [fuelType, setFuelType] = useState<FleetFuelType>('PETROL');
  const [odometerKm, setOdometerKm] = useState('0');
  const [insuranceExpiry, setInsuranceExpiry] = useState('');
  const [vehicleSaving, setVehicleSaving] = useState(false);

  const loadFleetVehicles = useCallback(async () => {
    if (!sessionToken || !isFleetPrimary) return;
    setFleetLoading(true);
    try {
      const res = await fleetApi.getBootstrap(sessionToken);
      setFleetVehicles(res.vehicles || []);
    } catch {
      // Non-blocking: user may still be setting up fleet tables or offline
    } finally {
      setFleetLoading(false);
    }
  }, [isFleetPrimary, sessionToken]);

  useEffect(() => {
    if (isFleetPrimary) {
      void loadFleetVehicles();
    }
  }, [isFleetPrimary, loadFleetVehicles]);

  // Home & Linen, Kitchen & Furniture live workbench state
  const isHlkfPrimary =
    vertical.id === 'Home Accessories' ||
    vertical.id === 'Kitchen' ||
    vertical.id === 'Furniture';
  const [hlkfData, setHlkfData] = useState<HomeKitchenFurnitureBootstrapResponse | null>(null);
  const [hlkfLoading, setHlkfLoading] = useState(false);
  const [estWinWidthCm, setEstWinWidthCm] = useState('240');
  const [estWinDropCm, setEstWinDropCm] = useState('260');
  const [estFullness, setEstFullness] = useState('2.2');
  const [estPanels, setEstPanels] = useState('2');
  const [estFabricWidthCm, setEstFabricWidthCm] = useState('150');

  const loadHlkfWorkbench = useCallback(async () => {
    if (!sessionToken || !isHlkfPrimary) return;
    setHlkfLoading(true);
    try {
      const res = await homeKitchenFurnitureApi.bootstrap(sessionToken);
      setHlkfData(res);
    } catch {
      // Non-blocking while offline or before provisioning
    } finally {
      setHlkfLoading(false);
    }
  }, [isHlkfPrimary, sessionToken]);

  useEffect(() => {
    if (isHlkfPrimary) {
      void loadHlkfWorkbench();
    }
  }, [isHlkfPrimary, loadHlkfWorkbench]);

  // School & Bookshop live workbench state (ISBN import file, CBC lists, consignment, bulk school quotes)
  const isSchoolPrimary = vertical.id === 'School';
  const [schoolData, setSchoolData] = useState<SchoolBookshopBootstrapResponse | null>(null);
  const [schoolLoading, setSchoolLoading] = useState(false);
  const [quickImportFileName, setQuickImportFileName] = useState('');
  const [quickImportPreview, setQuickImportPreview] = useState<IsbnImportParseResult | null>(null);
  const [quickImporting, setQuickImporting] = useState(false);

  const loadSchoolWorkbench = useCallback(async () => {
    if (!sessionToken || !isSchoolPrimary) return;
    setSchoolLoading(true);
    try {
      const res = await schoolBookshopApi.bootstrap(sessionToken);
      setSchoolData(res);
    } catch {
      // Non-blocking while offline or before provisioning
    } finally {
      setSchoolLoading(false);
    }
  }, [isSchoolPrimary, sessionToken]);

  useEffect(() => {
    if (isSchoolPrimary) {
      void loadSchoolWorkbench();
    }
  }, [isSchoolPrimary, loadSchoolWorkbench]);

  // Tools & Equipment Rental live workbench state (for Utilities & Tools)
  const isToolsRentalPrimary = vertical.id === 'Utilities & Tools';
  const [rentalData, setRentalData] = useState<EquipmentRentalBootstrapResponse | null>(null);
  const [rentalLoading, setRentalLoading] = useState(false);
  const [qToolName, setQToolName] = useState('');
  const [qToolSerial, setQToolSerial] = useState('');
  const [qToolCategory, setQToolCategory] = useState('Power Tools');
  const [qToolDailyKes, setQToolDailyKes] = useState('1800');
  const [qToolDepositKes, setQToolDepositKes] = useState('5000');
  const [qToolSaving, setQToolSaving] = useState(false);

  // Real Estate live workbench state
  const isRealEstatePrimary = vertical.id === 'Real Estate';
  const [reData, setReData] = useState<RealEstateBootstrapResponse | null>(null);
  const [reLoading, setReLoading] = useState(false);
  const [qPropName, setQPropName] = useState('');
  const [qPropTown, setQPropTown] = useState('');
  const [qPropType, setQPropType] = useState<RealEstatePropertyType>('RESIDENTIAL');
  const [qPropMode, setQPropMode] = useState<RealEstateListingMode>('MANAGED_RENTAL');
  const [qPropValueKes, setQPropValueKes] = useState('');
  const [qPropSaving, setQPropSaving] = useState(false);

  const loadRealEstateWorkbench = useCallback(async () => {
    if (!sessionToken || !isRealEstatePrimary) return;
    setReLoading(true);
    try {
      const res = await realEstateApi.bootstrap(sessionToken);
      setReData(res);
    } catch {
      // Non-blocking while offline or before provisioning
    } finally {
      setReLoading(false);
    }
  }, [isRealEstatePrimary, sessionToken]);

  useEffect(() => {
    if (isRealEstatePrimary) {
      void loadRealEstateWorkbench();
    }
  }, [isRealEstatePrimary, loadRealEstateWorkbench]);

  const reReports = useMemo(() => {
    if (!reData) return null;
    return computeRealEstateReports({
      properties: reData.properties,
      units: reData.units,
      tenants: reData.tenants,
      leases: reData.leases,
      invoices: reData.invoices,
      payments: reData.payments,
      maintenance: reData.maintenance_requests,
      policy: reData.policy,
      as_of_date: reData.as_of_date,
      period_ym: reData.period_ym,
    });
  }, [reData]);

  const handleQuickSaveProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qPropName.trim()) {
      onNotify('Enter property or listing name.', 'err');
      return;
    }
    const valMinor = reKesToMinorInt(Number(qPropValueKes || 0));
    setQPropSaving(true);
    try {
      const res = await realEstateApi.upsertProperty(
        {
          name: qPropName.trim(),
          town: qPropTown.trim() || undefined,
          property_type: qPropType,
          listing_mode: qPropMode,
          market_value_minor: qPropMode === 'SALE_LISTING_ONLY' ? 0 : valMinor,
          asking_price_minor: qPropMode === 'SALE_LISTING_ONLY' ? valMinor : 0,
          listing_status: qPropMode === 'SALE_LISTING_ONLY' ? 'FOR_SALE' : 'NONE',
        },
        sessionToken
      );
      onNotify(
        res.listings_only_notice || `Saved ${res.property.name} (${res.property.property_code}).`,
        'ok'
      );
      setQPropName('');
      setQPropTown('');
      setQPropValueKes('');
      await loadRealEstateWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save property.', 'err');
    } finally {
      setQPropSaving(false);
    }
  };

  const loadToolsRentalWorkbench = useCallback(async () => {
    if (!sessionToken || !isToolsRentalPrimary) return;
    setRentalLoading(true);
    try {
      const res = await equipmentRentalApi.bootstrap(sessionToken);
      setRentalData(res);
    } catch {
      // Non-blocking while offline or before provisioning
    } finally {
      setRentalLoading(false);
    }
  }, [isToolsRentalPrimary, sessionToken]);

  useEffect(() => {
    if (isToolsRentalPrimary) {
      void loadToolsRentalWorkbench();
    }
  }, [isToolsRentalPrimary, loadToolsRentalWorkbench]);

  const rentalReports = useMemo(() => {
    if (!rentalData) return null;
    const today = new Date().toISOString().slice(0, 10);
    const start = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    const leadRule = resolveEffectiveRentalPolicy(rentalData.policies, {
      branch_id: 'main',
      rule_key: 'MAINTENANCE_ALERT_LEAD_HOURS',
      as_of_date: today,
    });
    return computeEquipmentRentalReports({
      equipment: rentalData.equipment,
      contracts: rentalData.contracts,
      consumables: rentalData.consumables,
      maintenance_logs: rentalData.maintenance_logs,
      fixed_assets: rentalData.fixed_assets,
      lead_hours: leadRule?.value_int ?? 25,
      window_start_date: start,
      window_end_date: today,
    });
  }, [rentalData]);

  const handleQuickRegisterTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qToolName.trim() || !qToolSerial.trim()) {
      onNotify('Enter tool name and serial number.', 'err');
      return;
    }
    const dailyMinor = kesToMinorInt(Number(qToolDailyKes || 0));
    setQToolSaving(true);
    try {
      await equipmentRentalApi.saveEquipment(sessionToken, {
        name: qToolName.trim(),
        serial_no: qToolSerial.trim().toUpperCase(),
        category: qToolCategory,
        hourly_rate_minor: Math.round(dailyMinor / 5),
        daily_rate_minor: dailyMinor,
        weekly_rate_minor: dailyMinor * 5,
        deposit_minor: kesToMinorInt(Number(qToolDepositKes || 0)),
        meter_unit: 'HOURS',
        maintenance_interval_meter: 100,
        maintenance_interval_days: 90,
      });
      onNotify(`Registered ${qToolName.trim()} (${qToolSerial.trim().toUpperCase()}) for rental.`, 'ok');
      setQToolName('');
      setQToolSerial('');
      await loadToolsRentalWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to register rental tool.', 'err');
    } finally {
      setQToolSaving(false);
    }
  };

  const handleQuickIsbnFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseIsbnImportFile({ filename: file.name, content: text });
      setQuickImportFileName(file.name);
      setQuickImportPreview(parsed);
      if (parsed.valid_rows.length === 0) {
        onNotify(
          `Parsed ${file.name}: 0 valid ISBN rows (${parsed.errors.length} validation errors).`,
          'err'
        );
      } else {
        onNotify(
          `Parsed ${parsed.valid_rows.length} valid ISBN rows from ${file.name} (${parsed.errors.length} skipped).`,
          'ok'
        );
      }
    } catch {
      onNotify('Unable to read the selected ISBN import file.', 'err');
    } finally {
      e.target.value = '';
    }
  };

  const handleQuickIsbnImportCommit = async () => {
    if (!sessionToken || !quickImportPreview || quickImportPreview.valid_rows.length === 0) return;
    setQuickImporting(true);
    try {
      const res = await schoolBookshopApi.importIsbnBatch(sessionToken, {
        branch_id: 'main',
        filename: quickImportFileName || 'isbn_import.csv',
        file_format: quickImportPreview.file_format,
        total_rows: quickImportPreview.total_rows,
        skipped_rows: quickImportPreview.errors.length,
        rows: quickImportPreview.valid_rows,
      });
      onNotify(
        `Imported ${res.imported_count} ISBN entries from ${quickImportFileName}.`,
        'ok'
      );
      setQuickImportPreview(null);
      setQuickImportFileName('');
      await loadSchoolWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to commit ISBN import.', 'err');
    } finally {
      setQuickImporting(false);
    }
  };

  const downloadIsbnHeaderTemplate = () => {
    const headerOnly =
      'isbn_13,title,publisher,author,edition,publication_year,academic_level,cbc_grade,subject,unit_cost_kes,sell_price_kes,stock_qty,reorder_level,is_consignment,term_demand_marker,obsolescence_status,superseded_by_isbn\n';
    const blob = new Blob([headerOnly], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'maze_isbn_import_template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const curtainEstimate = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const hemRule = hlkfData
      ? resolveEffectiveHlkfPolicy(hlkfData.policies, {
          branch_id: 'main',
          rule_key: 'CURTAIN_HEM_ALLOWANCE_CM',
          as_of_date: today,
        })
      : null;
    const hemCm = hemRule ? hemRule.value_int : 20;
    return computeCurtainFabricRequirement({
      window_width_cm: Math.max(20, Number(estWinWidthCm || 240)),
      window_drop_cm: Math.max(20, Number(estWinDropCm || 260)),
      fullness_ratio_bps: Math.round(Math.max(1, Number(estFullness || 2)) * 10_000),
      hem_allowance_cm: hemCm,
      panels_count: Math.max(1, Math.round(Number(estPanels || 2))),
      fabric_width_cm: Math.max(50, Number(estFabricWidthCm || 150)),
    });
  }, [estFabricWidthCm, estFullness, estPanels, estWinDropCm, estWinWidthCm, hlkfData]);

  const handlePresetChange = (nextKey: string) => {
    setPresetKey(nextKey);
    const match = TRANSPORT_VEHICLE_PRESETS.find((p) => p.key === nextKey);
    if (match) {
      setSeatCapacity(String(match.defaultSeats));
      if (nextKey === 'TRUCK_LORRY' || nextKey === 'MINIBUS_33' || nextKey === 'COACH_45' || nextKey === 'MATATU_14') {
        setFuelType('DIESEL');
      } else {
        setFuelType('PETROL');
      }
    }
  };

  const handleRegisterVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    const plate = regPlate.trim().toUpperCase();
    const preset = TRANSPORT_VEHICLE_PRESETS.find((p) => p.key === presetKey) || TRANSPORT_VEHICLE_PRESETS[0];
    if (!plate) {
      onNotify('Enter registration plate or equipment serial tag (e.g. KDK 420B or EQ-FLT-01).', 'err');
      return;
    }
    setVehicleSaving(true);
    try {
      const res = await fleetApi.saveVehicle(sessionToken, {
        reg_plate: plate,
        vehicle_class: preset.vehicleClass,
        make_model: makeModel.trim() || preset.example,
        model_year: modelYear ? Number(modelYear) : null,
        seat_capacity: Math.max(1, Number(seatCapacity || preset.defaultSeats)),
        fuel_type: fuelType,
        current_odometer_km: Math.max(0, Number(odometerKm || 0)),
        insurance_expiry_date: insuranceExpiry || undefined,
        notes: `Registered via ${preset.label}`,
      });
      setFleetVehicles((prev) => [res.vehicle, ...prev.filter((v) => v.id !== res.vehicle.id)]);
      setRegPlate('');
      setMakeModel('');
      onNotify(`Registered ${res.vehicle.reg_plate} (${res.vehicle.make_model}) into your fleet.`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to register vehicle/equipment.', 'err');
    } finally {
      setVehicleSaving(false);
    }
  };

  const cards = useMemo<VerticalDomainCard[]>(() => {
    const vId: BusinessVerticalId = vertical.id;
    const openGrid = () =>
      selectedSkuId ? onOpenItemModelModal(selectedSkuId, 'variants') : onOpenQuickSku();
    const openBatches = () =>
      selectedSkuId ? onOpenItemModelModal(selectedSkuId, 'batches') : onOpenQuickSku();
    const openSerials = () =>
      selectedSkuId ? onOpenItemModelModal(selectedSkuId, 'serials') : onOpenQuickSku();
    const openUnits = () =>
      selectedSkuId ? onOpenItemModelModal(selectedSkuId, 'units') : onOpenQuickSku();

    switch (vId) {
      case 'Clothes & Shoes':
        return [
          {
            id: 'cs_matrix',
            title: '2D Size × Colour Bulk Grid',
            badge: 'Variant Matrix',
            description: 'Enter quantities, barcodes, and price overrides across shoe/garment sizes (S–XXL, EU 36–46) × colours in one grid.',
            actionLabel: 'Open Size × Colour Matrix',
            icon: Grid3X3,
            onAction: () => onOpenErpModule('apparel_fashion', 'grid'),
          },
          {
            id: 'cs_col',
            title: 'Style Drops, Seasons & Markdowns',
            badge: 'Merchandising',
            description: 'Group collections by season drop, schedule automatic percentage or fixed-price clearance markdowns, and track sell-through by size.',
            actionLabel: 'Manage Collections & Promos',
            icon: Tag,
            onAction: () => onOpenErpModule('apparel_fashion', 'collections'),
          },
          {
            id: 'cs_sku_grid',
            title: 'Edit SKU Matrix Directly',
            badge: 'Catalog Model',
            description: 'Open the 2D variant matrix inside your catalog item editor to fill cell-by-cell stock quantities.',
            actionLabel: 'Edit SKU Matrix Cells',
            icon: Layers,
            onAction: openGrid,
          },
          {
            id: 'cs_custom',
            title: 'Alterations, Fitting & Layaways',
            badge: 'Bespoke',
            description: 'Capture customer measurements, collect retainers into Deferred Deposits (2320), and hold reserved sizes across branches.',
            actionLabel: 'Open Bespoke & Holds',
            icon: Scissors,
            onAction: () => onOpenErpModule('apparel_fashion', 'bespoke'),
          },
        ];

      case 'Fashion':
        return [
          {
            id: 'fa_gem',
            title: 'Precious Metals, Gems & R2 Certs',
            badge: 'Jewellery Vault',
            description: 'Record karat purity, precious-metal grams, gemstone carat/cut/clarity, hallmarks, and upload GIA/assay PDF certificates to R2.',
            actionLabel: 'Open Jewellery Specs & Certs',
            icon: Gem,
            onAction: () => onOpenErpModule('apparel_fashion', 'jewellery'),
          },
          {
            id: 'fa_bespoke',
            title: 'Bespoke Couture & Jewellery Repairs',
            badge: 'Workshop',
            description: 'Take chest/ring/bridal measurements with 50% deposits, track metal weight in/out on repairs, and settle balances directly to GL.',
            actionLabel: 'Bespoke Orders & Repairs',
            icon: Wrench,
            onAction: () => onOpenErpModule('apparel_fashion', 'bespoke'),
          },
          {
            id: 'fa_val',
            title: 'Insurance Valuations & Client Holds',
            badge: 'Risk & Custody',
            description: 'Maintain item-level replacement valuations, policy expiry reminders, VIP reserve holds, and fitting retainers.',
            actionLabel: 'Valuations & Reservations',
            icon: Award,
            onAction: () => onOpenErpModule('apparel_fashion', 'holds'),
          },
          {
            id: 'fa_ctrl',
            title: 'High-Value Approval Controls & Size Reports',
            badge: 'Dual Control',
            description: 'Require supervisor sign-off (segregation of duties) on luxury stock adjustments and audit size/collection sell-through.',
            actionLabel: 'Controls & Sell-Through',
            icon: ShieldCheck,
            onAction: () => onOpenErpModule('apparel_fashion', 'controls'),
          },
        ];

      case 'Building & Construction':
        return [
          {
            id: 'hw_units',
            title: 'Length, Area, Weight & Bundle Units',
            badge: 'Timber / Steel / Pipes',
            description: 'Configure per-metre, sqm, sheet, bag, and tonne conversions plus cutting offcuts and scrap tracking.',
            actionLabel: 'Open Units & Conversions',
            icon: Ruler,
            onAction: openUnits,
          },
          {
            id: 'hw_boq',
            title: 'BOQ Takeoffs & Contractor Credit',
            badge: 'Hardware ERP',
            description: 'Convert Bills of Quantities into staged deliveries, stock holds, contractor credit accounts, and project margin logs.',
            actionLabel: 'Open Hardware & BOQ Desk',
            icon: ClipboardCheck,
            onAction: () => onOpenErpModule('hardware', 'contractors_boq'),
          },
          {
            id: 'hw_cut',
            title: 'Cutting & Offcut Yield Tracker',
            badge: 'Yard Operations',
            description: 'Track timber, glass, Mabati roofing sheets, and steel bar cuts while booking usable offcuts back to yard stock.',
            actionLabel: 'Open Cutting & Offcuts',
            icon: Scissors,
            onAction: () => onOpenErpModule('hardware', 'cutting_offcuts'),
          },
        ];

      case 'Electronics':
        return [
          {
            id: 'el_imei',
            title: 'Register Phone / Laptop Serials & IMEIs',
            badge: 'Luhn IMEI Check',
            description: 'Receive new devices with individual IMEI/serial numbers, supplier invoice mapping, and automatic warranty activation.',
            actionLabel: 'Capture Serials / IMEIs',
            icon: Cpu,
            onAction: openSerials,
          },
          {
            id: 'el_rep',
            title: 'Device Repair Bench & Diagnostics',
            badge: 'Tech Service',
            description: 'Log customer phone/laptop intake, fault notes, spare-parts issue, technician labour billing, and QA sign-off.',
            actionLabel: 'Open Repair & Warranty Desk',
            icon: Wrench,
            onAction: () => onOpenErpModule('warranty'),
          },
          {
            id: 'el_ref',
            title: 'Refurbished Grading & Supplier RMA',
            badge: 'Grade A / B / C',
            description: 'Grade ex-UK/refurbished stock, verify accessory compatibility, and claim manufacturer replacements.',
            actionLabel: 'Refurb & RMA Claims',
            icon: ShieldCheck,
            onAction: () => onOpenErpModule('warranty'),
          },
        ];

      case 'Utilities & Tools':
        return [
          {
            id: 'ut_reg',
            title: 'Serialized Tool & Equipment Register',
            badge: 'Hour / Day / Week',
            description: 'Register power tools, generators, compactors & scaffolding with serial numbers, H/D/W hire rates, hour meters & Fixed Asset depreciation links.',
            actionLabel: 'Open Equipment Register',
            icon: Hammer,
            onAction: () => onOpenErpModule('equipment_rental', 'register'),
          },
          {
            id: 'ut_cnt',
            title: 'Rental Contracts, Deposits (2310) & Returns',
            badge: 'Escrow & Inspections',
            description: 'Book or check out gear, hold customer deposits in liability 2310, sell blades/PPE alongside, inspect returns & settle damage or late fees.',
            actionLabel: 'Open Contracts & Returns',
            icon: ClipboardCheck,
            onAction: () => onOpenErpModule('equipment_rental', 'contracts'),
          },
          {
            id: 'ut_cal',
            title: '14-Day Fleet Availability Calendar',
            badge: 'Booking Matrix',
            description: 'Spot open vs active-out vs scheduled-maintenance windows across every serialized tool before promising site delivery.',
            actionLabel: 'Open Availability Calendar',
            icon: Calendar,
            onAction: () => onOpenErpModule('equipment_rental', 'calendar'),
          },
          {
            id: 'ut_srv',
            title: 'Preventive Service, Meters & Yield Reports',
            badge: 'GL 5235 & Yield',
            description: 'Track hour-meter service intervals, workshop repair costs (5235), tool utilisation %, net rental yield & customer warranty claims.',
            actionLabel: 'Open Maintenance & Yield',
            icon: Wrench,
            onAction: () => onOpenErpModule('equipment_rental', 'maintenance'),
          },
        ];

      case 'Food':
        return [
          {
            id: 'fd_kds',
            title: 'Kitchen Display (KDS) & Table Service',
            badge: 'Live Kitchen',
            description: 'Route dine-in, takeaway, and delivery orders to kitchen prep stations, split table bills, and track prep times.',
            actionLabel: 'Open Food & Cafe KDS',
            icon: Utensils,
            onAction: () => onOpenErpModule('food'),
          },
          {
            id: 'fd_bom',
            title: 'Ingredient Intake, Recipes & Auto-Deduction',
            badge: 'Recipe BOM',
            description: 'Log market/butchery ingredients and link dish recipes so every plate sold deducts exact grams/litres from kitchen stock.',
            actionLabel: 'Log Ingredients / Recipes',
            icon: Layers,
            onAction: onOpenDirectRestock,
          },
        ];

      case 'Groceries':
        return [
          {
            id: 'gr_farm',
            title: 'Farm Intake Batches & Quality Grades',
            badge: 'Fresh Supply',
            description: t('vocab.intakeMarketDesc'),
            actionLabel: 'Open Produce & Scale Desk',
            icon: Scale,
            onAction: () => onOpenErpModule('produce'),
          },
          {
            id: 'gr_exp',
            title: 'Per-Kg Pricing & Spoilage Write-Offs',
            badge: 'Wastage 5105',
            description: 'Track perishable batch expiry dates and post balanced shrinkage/spoilage journals directly to account 5105.',
            actionLabel: 'Inspect Perishable Batches',
            icon: Activity,
            onAction: openBatches,
          },
        ];

      case 'Pharmacy & Chemists':
        return [
          {
            id: 'ph_pos',
            title: 'Dispensary Checkout (Enforced FEFO & Warnings)',
            badge: 'FEFO + Pharmacist Sign-off',
            description: 'Enforce First-Expired First-Out batch allocation, allergy & CSV interaction warnings requiring pharmacist confirmation, and role restrictions.',
            actionLabel: 'Open Dispensary POS',
            icon: Pill,
            onAction: () => onOpenErpModule('pharmacy', 'dispensary_pos'),
          },
          {
            id: 'ph_rx',
            title: 'Patients, Allergies, Rx (R2) & Refills',
            badge: 'Clinical Records',
            description: 'Store patient allergy notes, capture prescriptions with R2 attachments, manage refill allowances, and audit controlled drugs.',
            actionLabel: 'Open Patients & Rx',
            icon: ShieldCheck,
            onAction: () => onOpenErpModule('pharmacy', 'prescriptions_patients'),
          },
          {
            id: 'ph_cc',
            title: 'Cold Chain, Recalls & Credential Alerts',
            badge: 'PPB Compliance',
            description: 'Log refrigerator temperatures with out-of-range alerts, trace batch recalls by patient, and track staff/premises licence expiries.',
            actionLabel: 'Open Cold Chain & Recalls',
            icon: ShieldAlert,
            onAction: () => onOpenErpModule('pharmacy', 'cold_chain_recalls'),
          },
        ];

      case 'Agrovet & Farm':
        return [
          {
            id: 'ag_bat',
            title: 'Inputs, Seed/Fertiliser Specs & Batch Lots',
            badge: 'Batch Traceability',
            description: 'Log agricultural products with user-supplied registration/restriction flags, storage conditions, FEFO expiry & lot intake.',
            actionLabel: 'Open Inputs & Batches',
            icon: Sprout,
            onAction: () => onOpenErpModule('agrovet', 'products_batches'),
          },
          {
            id: 'ag_rec',
            title: 'Recall Locks & Affected Customer List',
            badge: 'Recall Safety',
            description: 'Block recalled batches from POS sales, automatically identify all buyers from the batch, and process recall return refunds.',
            actionLabel: 'Open Recalls & Trace',
            icon: ShieldAlert,
            onAction: () => onOpenErpModule('agrovet', 'recalls'),
          },
          {
            id: 'ag_frm',
            title: 'Farmers & Harvest-Date Seasonal Credit',
            badge: 'Harvest Credit',
            description: 'Manage farmer acreage, crop seasons, expected harvest dates on 1125 receivables, and post-harvest settlements.',
            actionLabel: 'Open Farmers & Credit',
            icon: Users,
            onAction: () => onOpenErpModule('agrovet', 'farmers_credit'),
          },
          {
            id: 'ag_dem',
            title: 'Planting-Cycle Seasonal Demand Forecast',
            badge: 'Long & Short Rains',
            description: 'Project Long Rains (MAM), Short Rains (OND), and Dry Irrigation restock shortfalls using farmer acreage & planting plans.',
            actionLabel: 'Open Planting Demand',
            icon: Calendar,
            onAction: () => onOpenErpModule('agrovet', 'seasonal_demand'),
          },
        ];

      case 'Services':
        return [
          {
            id: 'sv_book',
            title: 'Appointments, Chairs & Staff Commissions',
            badge: 'Service Ops',
            description: 'Manage stylist/technician calendars, collect booking deposits, sell service packages, and settle commissions.',
            actionLabel: 'Open Salon & Services Desk',
            icon: CalendarClock,
            onAction: () => onOpenErpModule('salon'),
          },
          {
            id: 'sv_kit',
            title: 'Back-Bar Consumables & Salon Supplies',
            badge: 'Consumables',
            description: 'Log shampoos, braids, oils, and clinic consumables without mixing service revenue with retail shelf items.',
            actionLabel: 'Log Consumables Intake',
            icon: Scissors,
            onAction: onOpenDirectRestock,
          },
        ];

      case 'Real Estate':
        return [
          {
            id: 're_props',
            title: 'Property Register, Units & Sale-Only Listings',
            badge: 'Portfolio & Listings',
            description: 'Register managed rental blocks & spaces or keep properties marked for sale strictly as non-ledger listings.',
            actionLabel: 'Properties & Listings',
            icon: Building2,
            onAction: () => onOpenErpModule('real_estate', 'properties'),
          },
          {
            id: 're_leases',
            title: 'Tenants, Leases & Security Deposits (2310)',
            badge: 'Leasing & Liability',
            description: 'Onboard tenants, prevent overlapping leases, hold security deposits in 2310, and apply or refund on exit.',
            actionLabel: 'Leases & Deposits',
            icon: KeyRound,
            onAction: () => onOpenErpModule('real_estate', 'leases'),
          },
          {
            id: 're_billing',
            title: 'Monthly Rent Jobs, Meter Utilities & Arrears',
            badge: 'Automated Billing',
            description: 'Run automated monthly rent invoicing jobs, bill water/power meter readings, allocate service charges & queue arrears reminders.',
            actionLabel: 'Rent Jobs & Meters',
            icon: Gauge,
            onAction: () => onOpenErpModule('real_estate', 'billing'),
          },
          {
            id: 're_reports',
            title: 'Landlords, Maintenance, NOI, Yield & Rental Tax',
            badge: 'NOI & Compliance',
            description: 'Dispatch maintenance orders, remit landlord statements net of commission, and view NOI, rental yield, occupancy & tax rules.',
            actionLabel: 'NOI, Yield & Tax',
            icon: BarChart3,
            onAction: () => onOpenErpModule('real_estate', 'reports_tax'),
          },
        ];

      case 'ISPs':
        return [
          {
            id: 'isp_sub',
            title: 'Bandwidth Plans, Subscribers & Deferred Billing (2300)',
            badge: 'ISP ERP Core',
            description: 'Manage PPPoE/fiber subscriber contracts, recurring billing with deferred revenue schedules, and installation fees.',
            actionLabel: 'Open Plans & Subscribers',
            icon: Wifi,
            onAction: () => onOpenErpModule('isp', 'subscribers'),
          },
          {
            id: 'isp_cpe',
            title: 'ONT / Router Serial & MAC Inventory',
            badge: 'CPE Hardware',
            description: 'Track Huawei, MikroTik & TP-Link router/ONT serial numbers assigned to subscribers and fault returns.',
            actionLabel: 'Open CPE Serial Registry',
            icon: Cpu,
            onAction: () => onOpenErpModule('isp', 'cpe_inventory'),
          },
          {
            id: 'isp_hs',
            title: 'Hotspot Vouchers & MikroTik/RADIUS Webhooks',
            badge: 'HMAC Provisioning',
            description: 'Issue hotspot voucher batches and dispatch signed vendor-neutral webhooks without router vendor lock-in.',
            actionLabel: 'Open Hotspot & Webhooks',
            icon: KeyRound,
            onAction: () => onOpenErpModule('isp', 'hotspot_webhooks'),
          },
          {
            id: 'isp_sla',
            title: 'SLA Service Tickets, Outages & ARPU Reports',
            badge: 'NOC & Analytics',
            description: 'Monitor SLA timers, log outages with automatic customer credits, and inspect ARPU, churn & POP utilisation.',
            actionLabel: 'Open SLA, Outages & Reports',
            icon: BarChart3,
            onAction: () => onOpenErpModule('isp', 'tickets_outages'),
          },
        ];

      case 'Energy':
        return [
          {
            id: 'en_sol',
            title: 'Solar BOM Quotations & Installation Projects',
            badge: 'Solar EPC',
            description: 'Build component BOMs (panels Wp, inverters kVA, batteries kWh), convert to projects with labour logs & progress billing.',
            actionLabel: 'Open BOM Quotes & Projects',
            icon: Sun,
            onAction: () => onOpenErpModule('energy_solar', 'quotes_projects'),
          },
          {
            id: 'en_payg',
            title: 'PAYG Instalments, Arrears & Unlock Tokens',
            badge: 'Solar PAYG',
            description: 'Originate solar credit plans (1120), run automated grace/lockout arrears scans, and generate unlock tokens on collection.',
            actionLabel: 'Open PAYG & Arrears',
            icon: BatteryCharging,
            onAction: () => onOpenErpModule('energy_solar', 'payg_arrears'),
          },
          {
            id: 'en_lpg',
            title: 'LPG Cylinder Deposits (2310) & Fuel Pump Shifts',
            badge: 'LPG & Forecourt',
            description: 'Track full/empty cylinders with refundable deposit liabilities (2310) and reconcile nozzle opening/closing meter shifts.',
            actionLabel: 'Open LPG & Fuel Pumps',
            icon: Fuel,
            onAction: () => onOpenErpModule('energy_solar', 'lpg_fuel'),
          },
          {
            id: 'en_lcoe',
            title: 'Payback Period, ROI & LCOE Calculator',
            badge: 'Financial Tool',
            description: 'Model 25-year solar generation, degradation, battery replacement & tariff escalation with editable client-side assumptions.',
            actionLabel: 'Open LCOE & ROI Tool',
            icon: Calculator,
            onAction: () => onOpenErpModule('energy_solar', 'calculators'),
          },
        ];

      case 'Wholesalers & Distributors':
        return [
          {
            id: 'wh_tiers',
            title: 'Tiered Carton Pricing, Reps & Van Routes',
            badge: 'Distribution',
            description: 'Set wholesale/distributor price tiers, dispatch van sales loadouts, and reconcile field rep collections.',
            actionLabel: 'Open Wholesale & Van Desk',
            icon: Truck,
            onAction: () => onOpenErpModule('commerce'),
          },
          {
            id: 'wh_pack',
            title: 'Case → Pack → Unit Conversions',
            badge: 'Bulk Receiving',
            description: 'Configure carton-to-piece stock multipliers so factory deliveries break down accurately into counter sales.',
            actionLabel: 'Configure Carton Units',
            icon: Package,
            onAction: openUnits,
          },
        ];

      case 'Furniture':
        return [
          {
            id: 'fu_job',
            title: 'Custom Manufacturing (BOM · WIP · Job Costing)',
            badge: 'Workshop Pipeline',
            description: 'Configure timber/material, finishes & upholstery swatches, advance workshop stages, and post WIP journals.',
            actionLabel: 'Open Workshop Pipeline',
            icon: Hammer,
            onAction: () => onOpenErpModule('home_kitchen_furniture', 'furniture_workshop'),
          },
          {
            id: 'fu_del',
            title: 'Delivery, Installation & Structural Warranty',
            badge: 'Dispatch & Care',
            description: 'Schedule installer crews & vehicles, record POD handover, trigger variance posting, and issue warranty cover.',
            actionLabel: 'Open Delivery & Warranty',
            icon: Truck,
            onAction: () => onOpenErpModule('home_kitchen_furniture', 'furniture_delivery_warranty'),
          },
          {
            id: 'fu_var',
            title: 'Custom Profitability & Manufacturing Variances',
            badge: 'Cost Intelligence',
            description: 'Compare quoted vs actual material, carpentry labour, and overhead variances across every bespoke job.',
            actionLabel: 'Open Variance Reports',
            icon: BarChart3,
            onAction: () => onOpenErpModule('home_kitchen_furniture', 'reports_policies'),
          },
        ];

      case 'Events & Planners':
        return [
          {
            id: 'ev_bgt',
            title: 'Event Production Budgets, Gear & Crew',
            badge: 'Production',
            description: 'Cost tent, sound, stage, decor, and crew expenses per event and compare quoted vs actual event profit.',
            actionLabel: 'Open Event Budgets Desk',
            icon: Ticket,
            onAction: () => onOpenErpModule('projects'),
          },
          {
            id: 'ev_ser',
            title: 'Serialized Sound, Lighting & Hire Gear',
            badge: 'Rental Gear',
            description: 'Track speakers, trusses, generators, and cameras checked out to crews by serial tag.',
            actionLabel: 'Track Gear Serials',
            icon: Layers,
            onAction: openSerials,
          },
        ];

      case 'Home Accessories':
        return [
          {
            id: 'ha_roll',
            title: 'Fabric Rolls, Metre Cuts & Offcut Yield',
            badge: 'Rolls & Metres',
            description: 'Sell curtain/upholstery fabric by roll or metre, log offcut remnants back into inventory, and track cut yield %.',
            actionLabel: 'Open Rolls & Offcuts',
            icon: Scissors,
            onAction: () => onOpenErpModule('home_kitchen_furniture', 'rolls_offcuts'),
          },
          {
            id: 'ha_bed',
            title: 'Bedding Size Sets & Custom Curtain Orders',
            badge: 'Bespoke Orders',
            description: 'Track 3x6–7x7 bedding sets (thread count & GSM) and custom measured orders with deposits & final journals.',
            actionLabel: 'Open Bedding & Orders',
            icon: BedDouble,
            onAction: () => onOpenErpModule('home_kitchen_furniture', 'bedding_orders'),
          },
          {
            id: 'ha_grid',
            title: 'Finish × Colour Variants & Decor Drops',
            badge: 'Collections',
            description: 'Organise ceramic, linen, lighting, and decor collections by finish/colour matrix and seasonal markdown pricing.',
            actionLabel: 'Open Finish Grid & Drops',
            icon: Grid3X3,
            onAction: () => onOpenErpModule('apparel_fashion', 'grid'),
          },
        ];

      case 'Kitchen':
        return [
          {
            id: 'kt_sets',
            title: 'Kitchen Sets, Component Stock & Costing',
            badge: 'Set Assembly',
            description: 'Manage cookware, knife, and dinnerware sets with component cost rollup, loose vs set margin, and instant assembly.',
            actionLabel: 'Open Kitchen Sets',
            icon: Utensils,
            onAction: () => onOpenErpModule('home_kitchen_furniture', 'kitchen_sets'),
          },
          {
            id: 'kt_brk',
            title: 'Breakage, Replacements & Supplier Claims',
            badge: 'Loss Control',
            description: 'Log chipped/cracked items from sets, replenish from loose stock or open supplier credit claims with GL posting.',
            actionLabel: 'Open Breakage Desk',
            icon: AlertTriangle,
            onAction: () => onOpenErpModule('home_kitchen_furniture', 'kitchen_breakage'),
          },
          {
            id: 'kt_ser',
            title: 'Kitchen Appliance Serials & Warranties',
            badge: 'Appliances',
            description: 'Track blenders, cookers, ovens, and commercial catering machines with customer warranty registration.',
            actionLabel: 'Open Appliance Warranties',
            icon: ShieldCheck,
            onAction: () => onOpenErpModule('warranty'),
          },
        ];

      case 'School':
        return [
          {
            id: 'sc_isbn',
            title: 'ISBN Import File & CBC Academic Catalogue',
            badge: 'File Import Only',
            description:
              'Import publisher CSV/TSV/JSON files with validated ISBN-10/ISBN-13, publisher, author, edition, and Kenyan CBC grade levels (PP1–Grade 12 & University).',
            actionLabel: 'Open ISBN Catalogue',
            icon: BookOpen,
            onAction: () => onOpenErpModule('school_bookshop', 'isbn_catalogue'),
          },
          {
            id: 'sc_course',
            title: 'Course & Class-Based Booklists',
            badge: 'CBC & Courses',
            description:
              'Build class, grade, or college course book & stationery lists, spot obsolete editions before ordering, and convert lists into bulk school quotes in 1 click.',
            actionLabel: 'Open Class Booklists',
            icon: GraduationCap,
            onAction: () => onOpenErpModule('school_bookshop', 'course_catalogues'),
          },
          {
            id: 'sc_stationery',
            title: 'Stationery Stock & Term-Pack Inventory',
            badge: 'Packs & Units',
            description:
              'Manage exercise books, geometrical sets, scientific calculators, and art supplies with pack-size conversions, reorder alerts, and term demand tags.',
            actionLabel: 'Open Stationery Stock',
            icon: Package,
            onAction: () => onOpenErpModule('school_bookshop', 'stationery_stock'),
          },
          {
            id: 'sc_consign',
            title: 'Publisher Consignment Stock & Settlements',
            badge: 'GL 2015 Payable',
            description:
              'Receive publisher consignment batches without tying up cash, log consignment sales & returns, and settle publisher payable (2015) cleanly.',
            actionLabel: 'Open Consignment Desk',
            icon: Truck,
            onAction: () => onOpenErpModule('school_bookshop', 'consignment'),
          },
          {
            id: 'sc_orders',
            title: 'Bulk School Quotations & Institutional Orders',
            badge: 'Quotes & Deposits',
            description:
              'Issue formal school & county tenders/quotes, collect term deposits to Customer Deposits (2310), fulfill stock, and post balanced GL journals.',
            actionLabel: 'Open Bulk School Orders',
            icon: FileSpreadsheet,
            onAction: () => onOpenErpModule('school_bookshop', 'school_orders'),
          },
          {
            id: 'sc_term',
            title: 'Term Peak Demand & Edition Obsolescence',
            badge: 'Terms & GL 5105',
            description:
              'Plan Term 1 / Term 2 / Term 3 demand peaks via effective-dated multipliers, flag superseded editions, link replacement ISBNs, and post GL write-downs (5105).',
            actionLabel: 'Open Term & Obsolescence',
            icon: Calendar,
            onAction: () => onOpenErpModule('school_bookshop', 'term_obsolescence'),
          },
          {
            id: 'sc_grid',
            title: 'Uniform Size × House Colour Matrix',
            badge: 'Schoolwear',
            description:
              'Manage uniform sizes across shirts, sweaters, blazers, and PE kits in a single 2D size × colour matrix.',
            actionLabel: 'Open Uniform Size Matrix',
            icon: Grid3X3,
            onAction: () => onOpenErpModule('apparel_fashion', 'grid'),
          },
        ];

      case 'Shopping':
      default:
        return [
          {
            id: 'sh_com',
            title: 'Promo Pricing, Loyalty & Margins',
            badge: 'Retail Ops',
            description: 'Launch weekend promos, customer loyalty points, layaways, and category margin reports.',
            actionLabel: 'Open Retail Commerce',
            icon: Tag,
            onAction: () => onOpenErpModule('commerce'),
          },
          {
            id: 'sh_bat',
            title: 'Pack Splits & Expiry Batch Controls',
            badge: 'Shelf Stock',
            description: 'Configure carton-to-unit splits and expiry dates for dairy, bakery, and FMCG shelves.',
            actionLabel: 'Configure SKU Units & Batches',
            icon: Package,
            onAction: openUnits,
          },
        ];
    }
  }, [onOpenDirectRestock, onOpenErpModule, onOpenItemModelModal, onOpenQuickSku, selectedSkuId, vertical.id]);

  return (
    <div className="space-y-4">
      {/* Vertical Workspace Summary */}
      <section className="bento-glass p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] font-bold text-[#0F5132]">
                {vertical.shortLabel}
              </span>
              <h2 className="text-lg font-bold text-slate-900">{blueprint.deskTitle}</h2>
            </div>
            <p className="text-xs text-slate-600 max-w-3xl">{blueprint.deskSubtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenErpModule(blueprint.primaryErpTab, blueprint.shortcuts[0]?.subTab)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Open Full {vertical.gridLabel} ERP Console</span>
            </button>
            <button
              type="button"
              onClick={onOpenDirectRestock}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>
                {vertical.purchaseMode === 'fleet'
                  ? 'Trip / Fuel Log'
                  : vertical.id === 'Real Estate'
                    ? 'Property Opex / Intake'
                    : vertical.id === 'ISPs'
                      ? 'Backhaul / Tower Opex'
                      : 'Direct Expense / Intake'}
              </span>
            </button>
          </div>
        </div>

        {/* Dedicated Fleet, Car, Vehicle & Equipment Registration for Travelling & Transport */}
        {isFleetPrimary && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#0F5132]">
                  <Car className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Register Cars, PSVs, Trucks &amp; Transport Equipment
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Add sedans, 4x4 tour cruisers, matatus, coaches, cargo trucks, trailers, forklifts, or boda fleets directly to your active register.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadFleetVehicles()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`w-3 h-3 ${fleetLoading ? 'animate-spin' : ''}`} />
                Sync Fleet ({fleetVehicles.length})
              </button>
            </div>

            <form onSubmit={handleRegisterVehicle} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Asset / Vehicle Type *
                </label>
                <MazeSelect
                  value={presetKey}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-900"
                >
                  {TRANSPORT_VEHICLE_PRESETS.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Plate / Equipment Tag *
                </label>
                <input
                  type="text"
                  required
                  value={regPlate}
                  onChange={(e) => setRegPlate(e.target.value.toUpperCase())}
                  placeholder="e.g. KDK 420B or EQ-TRL-01"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Make, Model &amp; Spec
                </label>
                <input
                  type="text"
                  value={makeModel}
                  onChange={(e) => setMakeModel(e.target.value)}
                  placeholder={
                    TRANSPORT_VEHICLE_PRESETS.find((p) => p.key === presetKey)?.example ||
                    'e.g. Toyota Fielder / Flatbed'
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Seats / Cap</label>
                  <input
                    type="number"
                    min="1"
                    value={seatCapacity}
                    onChange={(e) => setSeatCapacity(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Fuel</label>
                  <MazeSelect
                    value={fuelType}
                    onChange={(e) => setFuelType(e.target.value as FleetFuelType)}
                    className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="PETROL">Petrol</option>
                    <option value="DIESEL">Diesel</option>
                    <option value="HYBRID">Hybrid</option>
                    <option value="ELECTRIC">Electric</option>
                  </MazeSelect>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Year</label>
                <input
                  type="number"
                  min="1980"
                  max="2035"
                  value={modelYear}
                  onChange={(e) => setModelYear(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Odometer (km)</label>
                <input
                  type="number"
                  min="0"
                  value={odometerKm}
                  onChange={(e) => setOdometerKm(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Insurance Expiry</label>
                <input
                  type="date"
                  value={insuranceExpiry}
                  onChange={(e) => setInsuranceExpiry(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={vehicleSaving}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-60 text-white font-bold min-h-[38px]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{vehicleSaving ? 'Saving...' : 'Register Vehicle / Asset'}</span>
                </button>
              </div>
            </form>

            {fleetVehicles.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Registered Vehicles &amp; Equipment ({fleetVehicles.length})
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {fleetVehicles.slice(0, 6).map((v) => (
                    <div
                      key={v.id}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-mono font-bold text-slate-900 truncate">{v.reg_plate}</p>
                        <p className="text-[11px] text-slate-600 truncate">
                          {v.make_model} · {v.seat_capacity} seats · {v.fuel_type}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        {v.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200">
              <button
                type="button"
                onClick={() => onOpenErpModule('fleet', 'ticketing')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                <Ticket className="w-3.5 h-3.5" />
                Seat-Map Ticketing POS
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('fleet', 'routes_fares')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <Compass className="w-3.5 h-3.5" />
                Routes &amp; Variable Fares
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('fleet', 'fuel_maint_tyres')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <Fuel className="w-3.5 h-3.5" />
                Fuel, Tyres &amp; Garage Service
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('fleet', 'fleet_drivers')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <Bus className="w-3.5 h-3.5" />
                Drivers, Crew &amp; NTSA Alerts
              </button>
            </div>
          </div>
        )}

        {/* Dedicated Home & Linen Inline Workbench (Rolls, Offcuts, Yield Estimator & Custom Orders) */}
        {vertical.id === 'Home Accessories' && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#0F5132]">
                  <Scissors className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Home &amp; Linen Desk — Rolls, Offcuts, Bedding Sets &amp; Custom Orders
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Calculate curtain fabric metres live, monitor roll/offcut yield, and manage 3x6–7x7 bedding sets &amp; deposits.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadHlkfWorkbench()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`w-3 h-3 ${hlkfLoading ? 'animate-spin' : ''}`} />
                Sync Linen Desk
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Active Rolls / Offcuts</p>
                <p className="text-base font-bold text-slate-900 font-mono">
                  {hlkfData?.rolls.filter((r) => r.status === 'ACTIVE').length ?? 0} rolls ·{' '}
                  {hlkfData?.rolls.filter((r) => r.status === 'OFFCUT').length ?? 0} offcuts
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Stock Metres On Floor</p>
                <p className="text-base font-bold text-[#0F5132] font-mono">
                  {((hlkfData?.rolls.reduce((s, r) => s + r.remaining_length_cm, 0) ?? 0) / 100).toFixed(1)} m
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Bedding Size Sets</p>
                <p className="text-base font-bold text-slate-900 font-mono">
                  {hlkfData?.bedding_sets.length ?? 0} sets ({hlkfData?.bedding_sets.reduce((s, b) => s + b.stock_qty, 0) ?? 0} units)
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Custom Linen Orders</p>
                <p className="text-base font-bold text-slate-900 font-mono">
                  {hlkfData?.linen_orders.filter((o) => o.status !== 'CANCELLED' && o.status !== 'COMPLETED').length ?? 0} active
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 inline-flex items-center gap-1.5">
                  <Ruler className="w-3.5 h-3.5 text-[#0F5132]" />
                  Live Curtain Metre &amp; Yield Calculator
                </span>
                <span className="text-[11px] font-mono font-bold text-[#0F5132]">
                  Need {(curtainEstimate.required_metres_milli / 1000).toFixed(2)} m · {curtainEstimate.drops_needed} drops @{' '}
                  {curtainEstimate.cut_length_per_drop_cm} cm · Yield {(curtainEstimate.estimated_yield_bps / 100).toFixed(1)}%
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <label className="block">
                  <span className="block text-[10px] font-semibold text-slate-500 mb-0.5">Window Width (cm)</span>
                  <input
                    type="number"
                    min="40"
                    value={estWinWidthCm}
                    onChange={(e) => setEstWinWidthCm(e.target.value)}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] font-semibold text-slate-500 mb-0.5">Window Drop (cm)</span>
                  <input
                    type="number"
                    min="40"
                    value={estWinDropCm}
                    onChange={(e) => setEstWinDropCm(e.target.value)}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] font-semibold text-slate-500 mb-0.5">Fullness (×)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    max="3.5"
                    value={estFullness}
                    onChange={(e) => setEstFullness(e.target.value)}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] font-semibold text-slate-500 mb-0.5">Panels</span>
                  <input
                    type="number"
                    min="1"
                    max="8"
                    value={estPanels}
                    onChange={(e) => setEstPanels(e.target.value)}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] font-semibold text-slate-500 mb-0.5">Fabric Width (cm)</span>
                  <input
                    type="number"
                    min="60"
                    value={estFabricWidthCm}
                    onChange={(e) => setEstFabricWidthCm(e.target.value)}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-emerald-200/70">
              <button
                type="button"
                onClick={() => onOpenErpModule('home_kitchen_furniture', 'rolls_offcuts')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                <Scissors className="w-3.5 h-3.5" />
                Cut Roll &amp; Track Offcuts
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('home_kitchen_furniture', 'bedding_orders')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <BedDouble className="w-3.5 h-3.5" />
                Bedding Sets &amp; Custom Orders
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('home_kitchen_furniture', 'reports_policies')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Custom-Order Profitability
              </button>
            </div>
          </div>
        )}

        {/* Dedicated Kitchen Inline Workbench (Sets Component Costing, Assembly & Breakage) */}
        {vertical.id === 'Kitchen' && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-800">
                  <Utensils className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Kitchen Sets &amp; Breakage Control — Component Costing &amp; Claims
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Check buildable set stock vs loose cookware pieces, monitor component bottlenecks, and resolve breakages.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadHlkfWorkbench()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`w-3 h-3 ${hlkfLoading ? 'animate-spin' : ''}`} />
                Sync Kitchen Desk
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Defined Kitchen Sets</p>
                <p className="text-base font-bold text-slate-900 font-mono">
                  {hlkfData?.kitchen_sets.length ?? 0} sets
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Assembled Ready</p>
                <p className="text-base font-bold text-[#0F5132] font-mono">
                  {hlkfData?.kitchen_sets.reduce((s, k) => s + k.assembled_stock_qty, 0) ?? 0} boxed
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Buildable From Loose</p>
                <p className="text-base font-bold text-slate-900 font-mono">
                  {hlkfData?.kitchen_sets.reduce((s, k) => s + (k.buildable_sets ?? 0), 0) ?? 0} sets
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Breakage Loss Logged</p>
                <p className="text-base font-bold text-rose-700 font-mono">
                  KES {minorIntToKes(hlkfData?.breakage_logs.reduce((s, b) => s + b.total_cost_minor, 0) ?? 0).toLocaleString('en-KE')}
                </p>
              </div>
            </div>

            {(hlkfData?.kitchen_sets.length ?? 0) > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {hlkfData!.kitchen_sets.slice(0, 4).map((ks) => (
                  <div key={ks.id} className="rounded-lg border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{ks.name}</p>
                      <p className="text-[11px] text-slate-600 truncate">
                        Cost KES {minorIntToKes(ks.total_component_cost_minor).toLocaleString('en-KE')} · Set Price KES {minorIntToKes(ks.set_sell_price_minor).toLocaleString('en-KE')}
                        {ks.bottleneck_component ? ` · Bottleneck: ${ks.bottleneck_component}` : ''}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-[#0F5132] font-mono text-[10px] font-bold shrink-0">
                      {ks.assembled_stock_qty} ready / +{ks.buildable_sets ?? 0} buildable
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-amber-200/70">
              <button
                type="button"
                onClick={() => onOpenErpModule('home_kitchen_furniture', 'kitchen_sets')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                <Utensils className="w-3.5 h-3.5" />
                Manage Sets &amp; Assemble Stock
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('home_kitchen_furniture', 'kitchen_breakage')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                Log Breakage &amp; Replacement
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('warranty')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Appliance Serial Warranties
              </button>
            </div>
          </div>
        )}

        {/* Dedicated Furniture Inline Workbench (Custom BOM/WIP, Stages, Delivery & Warranties) */}
        {vertical.id === 'Furniture' && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/85 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center">
                  <Hammer className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Bespoke Furniture Workshop — BOM, WIP, Stages, Delivery &amp; Warranty
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Track timber, finish &amp; upholstery builds across 9 production stages with live WIP balances, installation crews &amp; structural warranties.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadHlkfWorkbench()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`w-3 h-3 ${hlkfLoading ? 'animate-spin' : ''}`} />
                Sync Workshop
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Active Custom Builds</p>
                <p className="text-base font-bold text-slate-900 font-mono">
                  {hlkfData?.furniture_orders.filter((o) => o.stage !== 'INSTALLED_COMPLETED' && o.stage !== 'CANCELLED').length ?? 0} jobs
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Workshop WIP Balance</p>
                <p className="text-base font-bold text-[#0F5132] font-mono">
                  KES {minorIntToKes(
                    hlkfData?.furniture_orders
                      .filter((o) => o.stage !== 'INSTALLED_COMPLETED' && o.stage !== 'CANCELLED')
                      .reduce((s, o) => s + o.actual_material_minor + o.actual_labour_minor + o.actual_overhead_minor, 0) ?? 0
                  ).toLocaleString('en-KE')}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Scheduled Deliveries</p>
                <p className="text-base font-bold text-slate-900 font-mono">
                  {hlkfData?.furniture_orders.filter((o) => o.stage === 'DELIVERY_SCHEDULED').length ?? 0} dispatches
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Installed &amp; Warranted</p>
                <p className="text-base font-bold text-slate-900 font-mono">
                  {hlkfData?.furniture_orders.filter((o) => o.stage === 'INSTALLED_COMPLETED').length ?? 0} pieces
                </p>
              </div>
            </div>

            {(hlkfData?.furniture_orders.length ?? 0) > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {hlkfData!.furniture_orders.slice(0, 4).map((fo) => (
                  <div key={fo.id} className="rounded-lg border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {fo.order_no} · {fo.piece_name}
                      </p>
                      <p className="text-[11px] text-slate-600 truncate">
                        {fo.customer_name} · {fo.primary_material} / {fo.finish_option}
                        {fo.upholstery_option ? ` · ${fo.upholstery_option}` : ''}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[10px] font-bold shrink-0">
                      {fo.stage.replace(/_/g, ' ')}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200">
              <button
                type="button"
                onClick={() => onOpenErpModule('home_kitchen_furniture', 'furniture_workshop')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                <Hammer className="w-3.5 h-3.5" />
                Workshop BOM, Stages &amp; Costing
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('home_kitchen_furniture', 'furniture_delivery_warranty')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <Truck className="w-3.5 h-3.5" />
                Delivery, Installation &amp; Warranty
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('home_kitchen_furniture', 'reports_policies')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Profitability &amp; Cost Variances
              </button>
            </div>
          </div>
        )}

        {/* Dedicated School & Bookshop Inline Workbench (ISBN File Import, CBC Booklists, Consignment & Bulk Quotes) */}
        {isSchoolPrimary && (
          <div className="rounded-xl border border-blue-200 bg-blue-50/45 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#1D4ED8] text-white flex items-center justify-center">
                  <BookOpen className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    School &amp; Bookshop Desk — ISBN File Import, CBC Booklists, Consignment &amp; Bulk Orders
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    ISBN entries are loaded strictly from verified CSV/TSV/JSON import files (zero scraped or invented titles). Track class catalogues, stationery packs, publisher consignment settlements &amp; term obsolescence.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadSchoolWorkbench()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3 h-3 ${schoolLoading ? 'animate-spin' : ''}`} />
                Sync Bookshop
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Imported ISBNs</p>
                <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
                  {schoolData?.isbn_catalogue.length ?? 0} titles
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Class Booklists</p>
                <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
                  {schoolData?.course_catalogues.length ?? 0} lists
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Stationery SKUs</p>
                <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
                  {schoolData?.stationery_items.length ?? 0} items
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Consignment Payable</p>
                <p className="text-base font-bold text-[#1D4ED8] font-mono tabular-nums">
                  KES {minorIntToKes(
                    schoolData?.report.consignment_summary.publisher_payable_due_minor ?? 0
                  ).toLocaleString('en-KE')}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">School Orders/Quotes</p>
                <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
                  {schoolData?.school_orders.length ?? 0} orders
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Obsolescence Alerts</p>
                <p className="text-base font-bold text-amber-700 font-mono tabular-nums">
                  {schoolData?.isbn_catalogue.filter((i) => i.obsolescence_status !== 'CURRENT').length ?? 0} flagged
                </p>
              </div>
            </div>

            {/* Quick ISBN Import File Strip (File-Only Import, Header-Only Template) */}
            <div className="rounded-lg border border-blue-200/80 bg-white p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    Quick ISBN File Import (.csv, .tsv, .json)
                  </p>
                  <p className="text-[11px] text-slate-600">
                    Validates ISBN-10/ISBN-13 check digits, publisher, author, edition &amp; CBC academic level strictly from your file.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={downloadIsbnHeaderTemplate}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Header Template (CSV)
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" />
                    Select ISBN File
                    <input
                      type="file"
                      accept=".csv,.tsv,.txt,.json"
                      onChange={(e) => void handleQuickIsbnFilePick(e)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {quickImportPreview && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <p className="font-bold text-slate-900">
                      {quickImportFileName} · {quickImportPreview.valid_rows.length} valid rows ·{' '}
                      <span className={quickImportPreview.errors.length > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                        {quickImportPreview.errors.length} errors
                      </span>
                    </p>
                    {quickImportPreview.errors[0] && (
                      <p className="text-[11px] text-rose-700">
                        Row {quickImportPreview.errors[0].row_number}: {quickImportPreview.errors[0].reason}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setQuickImportPreview(null);
                        setQuickImportFileName('');
                      }}
                      className="px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold text-slate-700"
                    >
                      Clear
                    </button>
                    {quickImportPreview.valid_rows.length > 0 && (
                      <button
                        type="button"
                        disabled={quickImporting}
                        onClick={() => void handleQuickIsbnImportCommit()}
                        className="px-3 py-1 rounded bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap"
                      >
                        {quickImporting ? 'Importing...' : `Commit ${quickImportPreview.valid_rows.length} ISBNs`}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-blue-200/70">
              <button
                type="button"
                onClick={() => onOpenErpModule('school_bookshop', 'isbn_catalogue')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" />
                ISBN Catalogue
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('school_bookshop', 'course_catalogues')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
              >
                <GraduationCap className="w-3.5 h-3.5" />
                CBC &amp; Class Booklists
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('school_bookshop', 'stationery_stock')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
              >
                <Package className="w-3.5 h-3.5" />
                Stationery Stock
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('school_bookshop', 'consignment')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
              >
                <Truck className="w-3.5 h-3.5" />
                Consignment &amp; Settlements
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('school_bookshop', 'school_orders')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Bulk School Orders
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('school_bookshop', 'term_obsolescence')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
              >
                <Calendar className="w-3.5 h-3.5" />
                Term Demand &amp; Obsolescence
              </button>
            </div>
          </div>
        )}

        {/* Dedicated Real Estate Property, Lease, Billing & NOI Inline Workbench */}
        {isRealEstatePrimary && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#0F5132] text-white flex items-center justify-center">
                  <Building2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-stone-900">
                    Real Estate Management Desk — Properties, Leases, Rent Jobs &amp; NOI
                  </h3>
                  <p className="text-[11px] text-stone-600">
                    Track occupancy, liability deposits (2310), arrears &amp; lease expiry alerts; sale-only properties stay listings without conveyancing ledger postings.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadRealEstateWorkbench()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-[11px] font-semibold text-stone-700 hover:bg-stone-50"
              >
                <RefreshCw className={`w-3 h-3 ${reLoading ? 'animate-spin' : ''}`} />
                Sync Portfolio ({reData?.properties.length ?? 0} properties · {reData?.units.length ?? 0} units)
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-lg border border-stone-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-stone-500">Portfolio Occupancy</p>
                <p className="text-base font-bold text-stone-900 font-mono">
                  {reReports?.totals.occupancy_rate_pct ?? 0}% ({reReports?.totals.occupied_units_count ?? 0}/
                  {reReports?.totals.rentable_units_count ?? 0} units)
                </p>
              </div>
              <div className="rounded-lg border border-stone-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-stone-500">Deposits Held (2310)</p>
                <p className="text-base font-bold text-[#0F5132] font-mono">
                  KES {reMinorToKesDisplay(reReports?.totals.deposits_held_minor ?? 0).toLocaleString('en-KE')}
                </p>
              </div>
              <div className="rounded-lg border border-stone-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-stone-500">Open Arrears / Overdue</p>
                <p className="text-base font-bold text-amber-800 font-mono">
                  KES {reMinorToKesDisplay(reReports?.totals.total_arrears_minor ?? 0).toLocaleString('en-KE')}
                </p>
              </div>
              <div className="rounded-lg border border-stone-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-stone-500">Lease Expiry &amp; NOI</p>
                <p className="text-base font-bold text-rose-700 font-mono">
                  {(reReports?.totals.expiring_leases_count ?? 0) + (reReports?.totals.expired_leases_count ?? 0)} expiry ·{' '}
                  {reReports?.totals.net_rental_yield_pct ?? 0}% yield
                </p>
                <p className="text-[10px] text-stone-500 font-mono">
                  {reData?.rent_jobs?.[0]
                    ? `Rent job: ${reData.rent_jobs[0].status}`
                    : `${reReports?.totals.open_maintenance_count ?? 0} open maint`}
                </p>
              </div>
            </div>

            {reData?.policy.has_unverified_tax_rules && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                <span>
                  Rental income tax rules are marked <strong>NEEDS_VERIFICATION</strong>. Review &amp; verify KRA effective-dated rates under <strong>NOI, Yield &amp; Tax</strong> before posting statutory tax journals.
                </span>
              </div>
            )}

            <form onSubmit={handleQuickSaveProperty} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
              <input
                type="text"
                required
                value={qPropName}
                onChange={(e) => setQPropName(e.target.value)}
                placeholder="Property / Listing Name *"
                className="lg:col-span-2 px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
              />
              <input
                type="text"
                value={qPropTown}
                onChange={(e) => setQPropTown(e.target.value)}
                placeholder="Town / Estate"
                className="px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
              />
              <MazeSelect
                value={qPropType}
                onChange={(e) => setQPropType(e.target.value as RealEstatePropertyType)}
                className="px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
              >
                <option value="RESIDENTIAL">Residential</option>
                <option value="COMMERCIAL">Commercial</option>
                <option value="MIXED_USE">Mixed Use</option>
                <option value="LAND">Land / Plot</option>
                <option value="SHORT_STAY">Short Stay</option>
              </MazeSelect>
              <MazeSelect
                value={qPropMode}
                onChange={(e) => setQPropMode(e.target.value as RealEstateListingMode)}
                className="px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
              >
                <option value="MANAGED_RENTAL">Managed Rental</option>
                <option value="SALE_LISTING_ONLY">Sale Listing Only</option>
                <option value="MIXED">Mixed Rental + Listing</option>
              </MazeSelect>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min="0"
                  value={qPropValueKes}
                  onChange={(e) => setQPropValueKes(e.target.value)}
                  placeholder={qPropMode === 'SALE_LISTING_ONLY' ? 'Ask KES' : 'Val KES'}
                  className="w-full min-w-0 px-2 py-2 rounded-lg border border-stone-300 bg-white font-mono"
                />
                <button
                  type="submit"
                  disabled={qPropSaving}
                  className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-bold shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{qPropSaving ? '...' : 'Add'}</span>
                </button>
              </div>
            </form>

            {/* Live Property Portfolio Snapshot: Vacant Units Ready to Lease + Arrears / Expiry Watch */}
            {reData && (reData.units.length > 0 || (reReports?.arrears.length ?? 0) > 0 || (reReports?.lease_expiry_alerts.length ?? 0) > 0) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-stone-200 bg-white p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-stone-900">
                      Vacant Units Ready to Lease ({reData.units.filter((u) => u.occupancy_status === 'VACANT').length})
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenErpModule('real_estate', 'occupancy_board')}
                      className="text-[11px] font-bold text-[#0F5132] hover:underline"
                    >
                      Open Unit Board
                    </button>
                  </div>
                  <div className="divide-y divide-stone-100">
                    {reData.units
                      .filter((u) => u.occupancy_status === 'VACANT')
                      .slice(0, 4)
                      .map((u) => {
                        const prop = reData.properties.find((p) => p.id === u.property_id);
                        return (
                          <div key={u.id} className="py-1.5 flex items-center justify-between gap-2">
                            <span className="truncate text-stone-800">
                              <strong>{u.unit_name}</strong> · {prop?.name || 'Property'}
                            </span>
                            <span className="font-mono font-semibold text-amber-800 shrink-0 tabular-nums">
                              KES {reMinorToKesDisplay(u.monthly_rent_minor).toLocaleString('en-KE')}/mo
                            </span>
                          </div>
                        );
                      })}
                    {reData.units.filter((u) => u.occupancy_status === 'VACANT').length === 0 && (
                      <p className="text-[11px] text-emerald-700 py-1">
                        100% of rentable units are currently occupied or reserved.
                      </p>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-stone-200 bg-white p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-stone-900">
                      Arrears &amp; Lease Expiry Watch
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenErpModule('real_estate', 'billing')}
                      className="text-[11px] font-bold text-[#0F5132] hover:underline"
                    >
                      Collect / Remind
                    </button>
                  </div>
                  <div className="divide-y divide-stone-100">
                    {(reReports?.arrears || []).slice(0, 2).map((a) => (
                      <div key={a.invoice_id} className="py-1.5 flex items-center justify-between gap-2">
                        <span className="truncate text-stone-800">
                          <strong>{a.tenant_name}</strong> · {a.unit_name}
                        </span>
                        <span className="font-mono font-bold text-rose-700 shrink-0 tabular-nums">
                          KES {reMinorToKesDisplay(a.balance_minor).toLocaleString('en-KE')} ({a.days_overdue}d)
                        </span>
                      </div>
                    ))}
                    {(reReports?.lease_expiry_alerts || []).slice(0, 2).map((al) => (
                      <div key={al.lease_id} className="py-1.5 flex items-center justify-between gap-2">
                        <span className="truncate text-stone-800">
                          Lease ends {al.end_date}: <strong>{al.tenant_name}</strong>
                        </span>
                        <span className="font-mono font-semibold text-amber-800 shrink-0">
                          {al.days_remaining <= 0 ? 'EXPIRED' : `${al.days_remaining}d left`}
                        </span>
                      </div>
                    ))}
                    {(reReports?.arrears.length ?? 0) === 0 && (reReports?.lease_expiry_alerts.length ?? 0) === 0 && (
                      <p className="text-[11px] text-slate-500 py-1">
                        No open rent arrears or upcoming lease expiries in window.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-emerald-200/70">
              <button
                type="button"
                onClick={() => onOpenErpModule('real_estate', 'occupancy_board')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0B3D26]"
              >
                <Grid3X3 className="w-3.5 h-3.5" />
                Occupancy &amp; Unit Board
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('real_estate', 'properties')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-800 text-xs font-semibold hover:bg-stone-50"
              >
                <Building2 className="w-3.5 h-3.5" />
                Properties, Units &amp; Listings
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('real_estate', 'leases')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-800 text-xs font-semibold hover:bg-stone-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Tenants, Leases &amp; Deposits
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('real_estate', 'billing')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-800 text-xs font-semibold hover:bg-stone-50"
              >
                <Gauge className="w-3.5 h-3.5" />
                Rent Jobs, Meters &amp; Arrears
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('real_estate', 'maintenance_landlords')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-800 text-xs font-semibold hover:bg-stone-50"
              >
                <Wrench className="w-3.5 h-3.5" />
                Maintenance &amp; Landlords
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('real_estate', 'reports_tax')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-800 text-xs font-semibold hover:bg-stone-50"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                NOI, Yield, Occupancy &amp; Tax
              </button>
            </div>
          </div>
        )}

        {/* Dedicated ISP & Fibre Inline Workbench (Subscribers, Deferred 2300, CPE Serials, SLA & POP Load) */}
        {vertical.id === 'ISPs' && (
          <IspInlineWorkbench
            sessionToken={sessionToken}
            onOpenErpModule={onOpenErpModule}
            onNotify={onNotify}
          />
        )}

        {/* Dedicated Energy, Solar, PAYG, LPG & Forecourt Inline Workbench */}
        {vertical.id === 'Energy' && (
          <EnergySolarInlineWorkbench
            sessionToken={sessionToken}
            onOpenErpModule={onOpenErpModule}
            onNotify={onNotify}
          />
        )}

        {/* Dedicated Agrovet & Farm Inputs Inline Workbench */}
        {vertical.id === 'Agrovet & Farm' && (
          <AgrovetInlineWorkbench
            sessionToken={sessionToken}
            onOpenErpModule={onOpenErpModule}
            onNotify={onNotify}
          />
        )}

        {/* Dedicated Pharmacy & Chemists Inline Workbench */}
        {vertical.id === 'Pharmacy & Chemists' && (
          <PharmacyInlineWorkbench
            sessionToken={sessionToken}
            onOpenErpModule={onOpenErpModule}
            onNotify={onNotify}
          />
        )}

        {/* Dedicated Tools & Equipment Rental Inline Workbench (Utilities & Tools Custom Experience) */}
        {isToolsRentalPrimary && (
          <div className="rounded-xl border border-[#FDBA74] bg-orange-50/45 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#C2410C] text-white flex items-center justify-center">
                  <Hammer className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-stone-900">
                    Tools &amp; Equipment Rental Workshop — Serials, H/D/W Rates, Deposits &amp; Service
                  </h3>
                  <p className="text-[11px] text-stone-600">
                    Register serialized hire assets, monitor live deposits held (2310) &amp; meter service alerts, and launch contracts or calendars in 1 click.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadToolsRentalWorkbench()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-[11px] font-semibold text-stone-700 hover:bg-stone-50"
              >
                <RefreshCw className={`w-3 h-3 ${rentalLoading ? 'animate-spin' : ''}`} />
                Sync Rental Fleet ({rentalData?.equipment.length ?? 0})
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-lg border border-stone-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-stone-500">Fleet Out / Ready</p>
                <p className="text-base font-bold text-stone-900 font-mono">
                  {rentalReports?.totals.rented_out_count ?? 0} out · {rentalReports?.totals.available_count ?? 0} ready
                </p>
              </div>
              <div className="rounded-lg border border-stone-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-stone-500">Deposits Held (2310)</p>
                <p className="text-base font-bold text-[#C2410C] font-mono">
                  KES {minorIntToKes(rentalReports?.totals.active_deposits_held_minor ?? 0).toLocaleString('en-KE')}
                </p>
              </div>
              <div className="rounded-lg border border-stone-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-stone-500">30d Utilisation &amp; Yield</p>
                <p className="text-base font-bold text-[#0F5132] font-mono">
                  {rentalReports?.totals.avg_utilisation_pct ?? 0}% util · {rentalReports?.totals.fleet_net_yield_pct ?? 0}% yield
                </p>
              </div>
              <div className="rounded-lg border border-stone-200 bg-white p-2.5">
                <p className="text-[10px] font-bold uppercase text-stone-500">Service Meter Alerts</p>
                <p className="text-base font-bold text-rose-700 font-mono">
                  {rentalReports?.totals.overdue_maintenance_count ?? 0} overdue · {rentalReports?.totals.due_soon_maintenance_count ?? 0} soon
                </p>
              </div>
            </div>

            <form onSubmit={handleQuickRegisterTool} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
              <input
                type="text"
                required
                value={qToolName}
                onChange={(e) => setQToolName(e.target.value)}
                placeholder="Tool / Machine Name *"
                className="lg:col-span-2 px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
              />
              <input
                type="text"
                required
                value={qToolSerial}
                onChange={(e) => setQToolSerial(e.target.value.toUpperCase())}
                placeholder="Serial No *"
                className="px-2.5 py-2 rounded-lg border border-stone-300 bg-white font-mono uppercase"
              />
              <MazeSelect
                value={qToolCategory}
                onChange={(e) => setQToolCategory(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
              >
                <option value="Power Tools">Power Tools</option>
                <option value="Generators & Power">Generators &amp; Power</option>
                <option value="Compressors & Welding">Compressors &amp; Welding</option>
                <option value="Concrete & Compaction">Concrete &amp; Compaction</option>
                <option value="Scaffolding & Ladders">Scaffolding &amp; Ladders</option>
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <input
                  type="number"
                  min="0"
                  value={qToolDailyKes}
                  onChange={(e) => setQToolDailyKes(e.target.value)}
                  placeholder="Day KES"
                  title="Daily rate KES"
                  className="px-2 py-2 rounded-lg border border-stone-300 bg-white font-mono"
                />
                <input
                  type="number"
                  min="0"
                  value={qToolDepositKes}
                  onChange={(e) => setQToolDepositKes(e.target.value)}
                  placeholder="Dep KES"
                  title="Deposit KES"
                  className="px-2 py-2 rounded-lg border border-stone-300 bg-white font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={qToolSaving}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] disabled:opacity-50 text-white font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{qToolSaving ? 'Adding...' : 'Quick Add Tool'}</span>
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#FDBA74]/60">
              <button
                type="button"
                onClick={() => onOpenErpModule('equipment_rental', 'register')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#292524] text-white text-xs font-semibold hover:bg-stone-800"
              >
                <Hammer className="w-3.5 h-3.5" />
                Equipment Register &amp; Assets
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('equipment_rental', 'calendar')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-800 text-xs font-semibold hover:bg-stone-50"
              >
                <Calendar className="w-3.5 h-3.5" />
                Availability Calendar
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('equipment_rental', 'contracts')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-800 text-xs font-semibold hover:bg-stone-50"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                Contracts, Deposits &amp; Returns
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('equipment_rental', 'maintenance')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-800 text-xs font-semibold hover:bg-stone-50"
              >
                <Wrench className="w-3.5 h-3.5" />
                Maintenance &amp; Meters
              </button>
              <button
                type="button"
                onClick={() => onOpenErpModule('equipment_rental', 'reports')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-800 text-xs font-semibold hover:bg-stone-50"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Utilisation &amp; Yield Reports
              </button>
            </div>
          </div>
        )}

        {/* Quick Catalog Item Selector for Variant Matrix / Units / Batches / Serials */}
        {!isFleetPrimary && !isRealEstatePrimary && vertical.id !== 'ISPs' && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/75 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
              <span className="font-bold text-slate-800">Active Item Model:</span>
              {skus.length > 0 ? (
                <MazeSelect
                  aria-label="Select catalog item for item model tools"
                  value={selectedSkuId}
                  onChange={(e) => setSelectedSkuId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-900 max-w-xs"
                >
                  {skus.slice(0, 60).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.sku_code || s.id.slice(0, 6)})
                    </option>
                  ))}
                </MazeSelect>
              ) : (
                <span className="text-slate-500">Add a catalog item first to configure variants, batches, or serials.</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenQuickSku}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 font-semibold text-slate-800"
              >
                + New {vertical.fields.nameLabel}
              </button>
              <button
                type="button"
                onClick={onOpenB2bReceive}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 font-semibold text-slate-700"
              >
                B2B Stock Verify
              </button>
            </div>
          </div>
        )}

        {/* Tailored Feature Cards for Active Business Type */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {cards.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.id}
                className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3 hover:border-[#0F5132]/50 transition-colors"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#0F5132] shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <h3 className="text-sm font-bold text-slate-900">{card.title}</h3>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold uppercase tracking-wide text-slate-600">
                      {card.badge}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{card.description}</p>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={card.onAction}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold transition-colors"
                  >
                    <span>{card.actionLabel}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
