import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  Building2,
  Bus,
  CalendarClock,
  Car,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Cpu,
  Flame,
  Fuel,
  Gem,
  Grid3X3,
  Hammer,
  Layers,
  Package,
  Pill,
  Plus,
  Receipt,
  RefreshCw,
  Ruler,
  Scale,
  Scissors,
  ShieldCheck,
  Sparkles,
  Tag,
  Ticket,
  Truck,
  Utensils,
  Wifi,
  Wrench,
} from 'lucide-react';
import { fleetApi } from '../../lib/fleetApi.ts';
import type { BusinessVerticalConfig, BusinessVerticalId } from '../../shared/businessVerticals.ts';
import type { FleetFuelType, FleetVehicleClass, FleetVehicleRecord } from '../../shared/fleet/types.ts';
import type { VendorSku } from '../../shared/types.ts';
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
            id: 'ut_ser',
            title: 'Serialized Power Tools & Hire Assets',
            badge: 'Rental & Sales',
            description: 'Assign serial numbers to grinders, generators, and drills for both outright sales and daily equipment hire.',
            actionLabel: 'Manage Tool Serials',
            icon: Hammer,
            onAction: openSerials,
          },
          {
            id: 'ut_srv',
            title: 'Tool Calibration & Repair Workshop',
            badge: 'Service Bench',
            description: 'Track spare parts consumed during tool servicing, labour fees, and manufacturer warranty claims.',
            actionLabel: 'Open Service & Warranty',
            icon: Wrench,
            onAction: () => onOpenErpModule('warranty'),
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
            description: 'Receive crates and sacks from farmers or Wakulima/Marikiti brokers by Grade 1/2, harvest batch, and freshness window.',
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
            id: 'ph_batch',
            title: 'FEFO Batch & Expiry Intake (Box → Strip)',
            badge: 'Dispensary Control',
            description: 'Record manufacturer batch numbers, expiry dates, and pack-split ratios (box to blister strip to tablet) on every delivery.',
            actionLabel: 'Enter Batch / Expiry Stock',
            icon: Pill,
            onAction: openBatches,
          },
          {
            id: 'ph_fefo',
            title: 'Near-Expiry Quarantine & Margin Desk',
            badge: 'PPB Compliance',
            description: 'Identify expiring drugs early, quarantine expired lots, and audit dispensary gross margin.',
            actionLabel: 'Open Batch & Expiry Desk',
            icon: ShieldCheck,
            onAction: () => onOpenErpModule('produce'),
          },
        ];

      case 'Agrovet & Farm':
        return [
          {
            id: 'ag_bat',
            title: 'Vaccine / Feed Batch & Withdrawal Log',
            badge: 'FEFO Batches',
            description: 'Track veterinary medicine expiry batches, 50kg sack-to-kg splits, and cold-chain storage notes.',
            actionLabel: 'Open Batch & Scale Desk',
            icon: Package,
            onAction: openBatches,
          },
          {
            id: 'ag_tiers',
            title: 'Agrodealer Credit & Bulk Price Tiers',
            badge: 'Dealer Pricing',
            description: 'Manage seasonal farm cooperative price levels, bulk discounts, and credit accounts.',
            actionLabel: 'Open Dealer Commerce',
            icon: Tag,
            onAction: () => onOpenErpModule('commerce'),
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
            icon: Sparkles,
            onAction: onOpenDirectRestock,
          },
        ];

      case 'Real Estate':
        return [
          {
            id: 're_prj',
            title: 'Property Units, Renovations & Projects',
            badge: 'Site Costing',
            description: 'Track apartment/commercial blocks, renovation material costs, contractor milestones, and project margins.',
            actionLabel: 'Open Property Projects',
            icon: Building2,
            onAction: () => onOpenErpModule('projects'),
          },
          {
            id: 're_lease',
            title: 'Tenancy Contracts & Monthly Rent Billing',
            badge: 'Leases & Assets',
            description: 'Register properties as Fixed Assets/Leases and bill recurring monthly rent + service-charge invoices.',
            actionLabel: 'Properties & Leases',
            icon: Receipt,
            onAction: () => onOpenErpModule('fixed_assets'),
          },
        ];

      case 'ISPs':
        return [
          {
            id: 'isp_sub',
            title: 'Fiber Plans, Billing & Support Tickets',
            badge: 'Subscriber CRM',
            description: 'Manage PPPOE/hotspot customer contracts, monthly recurring billing, and installation support tickets.',
            actionLabel: 'Open Subscriber Plans & CRM',
            icon: Wifi,
            onAction: () => onOpenErpModule('crm_sales'),
          },
          {
            id: 'isp_cpe',
            title: 'ONT / Router Serial & MAC Intake',
            badge: 'CPE Hardware',
            description: 'Track Mikrotik/TP-Link/Huawei router serial numbers issued to client installations and warranty claims.',
            actionLabel: 'Register CPE Serials',
            icon: Cpu,
            onAction: openSerials,
          },
        ];

      case 'Energy':
        return [
          {
            id: 'en_sol',
            title: 'Solar Inverter / Battery Serials & Warranties',
            badge: 'Clean Energy',
            description: 'Record inverter, solar panel, and lithium battery serial numbers with multi-year manufacturer warranty tracking.',
            actionLabel: 'Open Solar Serials & Claims',
            icon: Flame,
            onAction: () => onOpenErpModule('warranty'),
          },
          {
            id: 'en_flt',
            title: 'Cylinder Delivery Trucks, Routes & Fuel',
            badge: 'Fleet Logistics',
            description: 'Register LPG cylinder delivery vans/motorbikes, track driver routes, fuel costs, and vehicle servicing.',
            actionLabel: 'Open Delivery Fleet Desk',
            icon: Truck,
            onAction: () => onOpenErpModule('fleet', 'fleet_drivers'),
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
            title: 'Custom Workshop Builds & Timber Costing',
            badge: 'Workshop Jobs',
            description: 'Track sofa, bed, and cabinetry orders from customer deposit through timber/fabric costing to delivery.',
            actionLabel: 'Open Workshop Projects',
            icon: Hammer,
            onAction: () => onOpenErpModule('projects'),
          },
          {
            id: 'fu_lay',
            title: 'Showroom Quotes, Deposits & Layaways',
            badge: 'Sales & Holds',
            description: 'Issue customer quotes, collect installment deposits, and schedule showroom dispatches.',
            actionLabel: 'Open Quotes & Layaways',
            icon: Receipt,
            onAction: () => onOpenErpModule('crm_sales'),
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
            id: 'ha_grid',
            title: 'Finish × Colour Variants & Decor Drops',
            badge: 'Collections',
            description: 'Organise ceramic, linen, lighting, and decor collections by finish/colour matrix and seasonal promo pricing.',
            actionLabel: 'Open Finish Grid & Drops',
            icon: Grid3X3,
            onAction: () => onOpenErpModule('apparel_fashion', 'grid'),
          },
          {
            id: 'ha_md',
            title: 'Markdown Scheduling & Gift Holds',
            badge: 'Showroom',
            description: 'Schedule end-of-season markdowns and hold reserved sets for bridal or home-staging clients.',
            actionLabel: 'Open Markdowns & Holds',
            icon: Tag,
            onAction: () => onOpenErpModule('apparel_fashion', 'collections'),
          },
        ];

      case 'Kitchen':
        return [
          {
            id: 'kt_ser',
            title: 'Kitchen Appliance Serials & Warranties',
            badge: 'Appliances',
            description: 'Track blenders, cookers, ovens, and commercial catering machines with customer warranty registration.',
            actionLabel: 'Open Appliance Warranties',
            icon: ShieldCheck,
            onAction: () => onOpenErpModule('warranty'),
          },
          {
            id: 'kt_bulk',
            title: 'Hospitality Bulk Tiers & Gift Bundles',
            badge: 'Commercial Sales',
            description: 'Run hotel/restaurant bulk tiers and multi-piece cookware bundles.',
            actionLabel: 'Open Pricing & Promos',
            icon: Utensils,
            onAction: () => onOpenErpModule('commerce'),
          },
        ];

      case 'School':
        return [
          {
            id: 'sc_grid',
            title: 'Uniform Size × House Colour Matrix',
            badge: 'Schoolwear',
            description: 'Manage uniform sizes across shirts, sweaters, blazers, and PE kits in a single 2D size × colour matrix.',
            actionLabel: 'Open Uniform Size Matrix',
            icon: Grid3X3,
            onAction: () => onOpenErpModule('apparel_fashion', 'grid'),
          },
          {
            id: 'sc_book',
            title: 'Term Booklist Bundles & Parent Layaways',
            badge: 'Back-to-School',
            description: 'Prepare school booklist quotes, parent installment holds, and term-opening promotions.',
            actionLabel: 'Open Promos & Layaways',
            icon: ClipboardCheck,
            onAction: () => onOpenErpModule('commerce'),
          },
        ];

      case 'Shopping':
      default:
        return [
          {
            id: 'sh_com',
            title: 'Promo Pricing, Loyalty & Margin Engine',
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
      {/* Vertical Hero Strip */}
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
              <span>{vertical.purchaseMode === 'fleet' ? 'Trip / Fuel Log' : 'Direct Expense / Intake'}</span>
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
                <select
                  value={presetKey}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-900"
                >
                  {TRANSPORT_VEHICLE_PRESETS.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                </select>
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
              <div className="grid grid-cols-2 gap-2">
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
                  <select
                    value={fuelType}
                    onChange={(e) => setFuelType(e.target.value as FleetFuelType)}
                    className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="PETROL">Petrol</option>
                    <option value="DIESEL">Diesel</option>
                    <option value="HYBRID">Hybrid</option>
                    <option value="ELECTRIC">Electric</option>
                  </select>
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

        {/* Quick Catalog Item Selector for Variant Matrix / Units / Batches / Serials */}
        {!isFleetPrimary && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/75 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
              <span className="font-bold text-slate-800">Active Item Model:</span>
              {skus.length > 0 ? (
                <select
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
                </select>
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
