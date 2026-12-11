import React from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  BatteryCharging,
  BookOpen,
  Building2,
  Bus,
  Calculator,
  Calendar,
  CalendarClock,
  Car,
  ClipboardCheck,
  Compass,
  Cpu,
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
  MapPin,
  Megaphone,
  Package,
  Pill,
  QrCode,
  Receipt,
  Ruler,
  Scale,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sprout,
  Sun,
  Tag,
  Ticket,
  Truck,
  Users,
  Utensils,
  Wifi,
  Wrench,
} from 'lucide-react';
import type { BusinessVerticalId, BusinessVerticalTheme } from '../../shared/businessVerticals.ts';

export type VerticalErpModuleId =
  | 'apparel_fashion'
  | 'fleet'
  | 'hardware'
  | 'warranty'
  | 'food'
  | 'produce'
  | 'salon'
  | 'commerce'
  | 'projects'
  | 'fixed_assets'
  | 'crm_sales'
  | 'home_kitchen_furniture'
  | 'school_bookshop'
  | 'events_planners'
  | 'equipment_rental'
  | 'real_estate'
  | 'isp'
  | 'energy_solar'
  | 'agrovet'
  | 'pharmacy';

export interface VerticalShortcutLink {
  id: string;
  label: string;
  shortLabel: string;
  erpTab: VerticalErpModuleId;
  subTab?: string;
  icon: React.ComponentType<{ className?: string }>;
}

export interface VerticalWorkspaceBlueprint {
  verticalId: BusinessVerticalId;
  primaryErpTab: VerticalErpModuleId;
  deskTitle: string;
  deskSubtitle: string;
  moreTileTitle: string;
  compactLabel: string;
  primaryIcon: React.ComponentType<{ className?: string }>;
  intakeTabLabel: string;
  shortcuts: VerticalShortcutLink[];
}

export const VERTICAL_BLUEPRINTS: Record<BusinessVerticalId, VerticalWorkspaceBlueprint> = {
  'Clothes & Shoes': {
    verticalId: 'Clothes & Shoes',
    primaryErpTab: 'apparel_fashion',
    deskTitle: 'Apparel & Footwear Size Matrix Desk',
    deskSubtitle:
      '2D Size×Colour bulk grids, style & season drops, multi-branch stock, markdown schedules, size sell-through & bespoke orders.',
    moreTileTitle: 'Size Grid, Collections & Markdowns',
    compactLabel: 'Size Grid',
    primaryIcon: Grid3X3,
    intakeTabLabel: 'Size Grid & Stock Intake',
    shortcuts: [
      { id: 'cs_grid', label: 'Size × Colour Bulk Grid', shortLabel: 'Size × Colour Grid', erpTab: 'apparel_fashion', subTab: 'grid', icon: Grid3X3 },
      { id: 'cs_col', label: 'Collections & Markdowns', shortLabel: 'Collections & Promos', erpTab: 'apparel_fashion', subTab: 'collections', icon: Tag },
      { id: 'cs_bespoke', label: 'Custom Alterations & Deposits', shortLabel: 'Custom Orders', erpTab: 'apparel_fashion', subTab: 'bespoke', icon: Scissors },
      { id: 'cs_holds', label: 'Branch Holds & Layaways', shortLabel: 'Layaway Holds', erpTab: 'apparel_fashion', subTab: 'holds', icon: ClipboardCheck },
      { id: 'cs_report', label: 'Size Sell-Through Report', shortLabel: 'Sell-Through Report', erpTab: 'apparel_fashion', subTab: 'controls', icon: BarChart3 },
    ],
  },
  Fashion: {
    verticalId: 'Fashion',
    primaryErpTab: 'apparel_fashion',
    deskTitle: 'Fashion, Couture & Jewellery Vault Desk',
    deskSubtitle:
      'Gemstone & precious-metal specs, R2 authenticity certs, custom measurement orders, jewellery repairs, insurance valuations & high-value approvals.',
    moreTileTitle: 'Jewellery Vault, Bespoke & R2 Certs',
    compactLabel: 'Jewellery Vault',
    primaryIcon: Gem,
    intakeTabLabel: 'Vault, Bespoke & Intake',
    shortcuts: [
      { id: 'fj_specs', label: 'Precious Metal, Gem & R2 Certs', shortLabel: 'Specs & R2 Certs', erpTab: 'apparel_fashion', subTab: 'jewellery', icon: Gem },
      { id: 'fj_bespoke', label: 'Custom Orders & Repairs', shortLabel: 'Bespoke & Repairs', erpTab: 'apparel_fashion', subTab: 'bespoke', icon: Wrench },
      { id: 'fj_holds', label: 'Customer Holds & Insurance', shortLabel: 'Valuations & Holds', erpTab: 'apparel_fashion', subTab: 'holds', icon: Award },
      { id: 'fj_ctrl', label: 'High-Value Stock Approvals', shortLabel: 'High-Value Controls', erpTab: 'apparel_fashion', subTab: 'controls', icon: ShieldCheck },
      { id: 'fj_grid', label: 'Size × Finish Matrix & Branches', shortLabel: 'Size Grid & Branches', erpTab: 'apparel_fashion', subTab: 'grid', icon: Grid3X3 },
    ],
  },
  'Travelling & Transport': {
    verticalId: 'Travelling & Transport',
    primaryErpTab: 'fleet',
    deskTitle: 'Fleet, Cars, Equipment & SACCO Routes Desk',
    deskSubtitle:
      'Register cars, vans, matatus, coaches, lorries & transport equipment, manage routes/stages, offline seat-map ticketing, fuel, tyres & driver commissions.',
    moreTileTitle: 'Vehicles, Routes & Ticketing',
    compactLabel: 'Fleet & Tickets',
    primaryIcon: Bus,
    intakeTabLabel: 'Fleet, Cars & Equipment',
    shortcuts: [
      { id: 'tr_veh', label: 'Register Cars, Buses & Equipment', shortLabel: 'Register Vehicles', erpTab: 'fleet', subTab: 'fleet_drivers', icon: Car },
      { id: 'tr_tkt', label: 'Seat-Map POS & Offline Tickets', shortLabel: 'Seat Ticketing', erpTab: 'fleet', subTab: 'ticketing', icon: Ticket },
      { id: 'tr_rt', label: 'Routes, Stages & Variable Fares', shortLabel: 'Routes & Fares', erpTab: 'fleet', subTab: 'routes_fares', icon: Compass },
      { id: 'tr_fuel', label: 'Fuel Logs, Tyres & Garage Maint', shortLabel: 'Fuel & Maintenance', erpTab: 'fleet', subTab: 'fuel_maint_tyres', icon: Fuel },
      { id: 'tr_com', label: 'Driver Commissions & Route P&L', shortLabel: 'Commissions & P&L', erpTab: 'fleet', subTab: 'commissions_reports', icon: BarChart3 },
    ],
  },
  'Building & Construction': {
    verticalId: 'Building & Construction',
    primaryErpTab: 'hardware',
    deskTitle: 'Hardware, BOQ & Contractor Desk',
    deskSubtitle:
      'Length/area/volume/weight pricing, cutting & offcuts, contractor credit, BOQs, quotes, stock holds, deliveries & progress billing.',
    moreTileTitle: 'BOQ, Cutting & Contractors',
    compactLabel: 'BOQ & Cutting',
    primaryIcon: Ruler,
    intakeTabLabel: 'Hardware & Yard Intake',
    shortcuts: [
      { id: 'hw_units', label: 'Units (m/sqm/kg)', shortLabel: 'Units (m/sqm/kg)', erpTab: 'hardware', subTab: 'items_units', icon: Ruler },
      { id: 'hw_cut', label: 'Cutting & Offcuts', shortLabel: 'Cutting & Offcuts', erpTab: 'hardware', subTab: 'cutting_offcuts', icon: Scissors },
      { id: 'hw_boq', label: 'BOQ & Contractors', shortLabel: 'BOQ & Contractors', erpTab: 'hardware', subTab: 'contractors_boq', icon: ClipboardCheck },
      { id: 'hw_del', label: 'Quotes & Delivery', shortLabel: 'Quotes & Delivery', erpTab: 'hardware', subTab: 'quotes_deliveries', icon: Truck },
      { id: 'hw_prog', label: 'Progress & Margin', shortLabel: 'Progress & Margin', erpTab: 'hardware', subTab: 'billing_profit', icon: BarChart3 },
    ],
  },
  Electronics: {
    verticalId: 'Electronics',
    primaryErpTab: 'warranty',
    deskTitle: 'Serial/IMEI, Warranty & Repair Bench Desk',
    deskSubtitle:
      'Register IMEI/serial inventory, issue warranties, grade refurbished devices (Grade A/B/C), run tech repairs & file supplier RMA claims.',
    moreTileTitle: 'IMEI, Warranty & Repairs',
    compactLabel: 'IMEI & Repairs',
    primaryIcon: Cpu,
    intakeTabLabel: 'Serial / IMEI Intake',
    shortcuts: [
      { id: 'el_ser', label: 'Serial / IMEI Registry', shortLabel: 'Serial / IMEI', erpTab: 'warranty', subTab: 'serials', icon: Cpu },
      { id: 'el_rep', label: 'Device Repair Bench', shortLabel: 'Repair Bench', erpTab: 'warranty', subTab: 'repairs', icon: Wrench },
      { id: 'el_ref', label: 'Refurb Grading & Claims', shortLabel: 'Refurb & RMA', erpTab: 'warranty', subTab: 'refurb', icon: ShieldCheck },
    ],
  },
  'Utilities & Tools': {
    verticalId: 'Utilities & Tools',
    primaryErpTab: 'equipment_rental',
    deskTitle: 'Tools, Serialized Equipment Rental & Maintenance Desk',
    deskSubtitle:
      'Manage serialized power tools & site plant, hour/day/week hire rates, availability calendar, liability deposits (2310), return inspections, consumables, meter maintenance, fixed-asset depreciation & yield reports.',
    moreTileTitle: 'Equipment Hire, Serials & Yield',
    compactLabel: 'Tools & Rental',
    primaryIcon: Hammer,
    intakeTabLabel: 'Rental Fleet & Tools',
    shortcuts: [
      { id: 'ut_reg', label: 'Equipment Register & Serials', shortLabel: 'Equipment Register', erpTab: 'equipment_rental', subTab: 'register', icon: Hammer },
      { id: 'ut_cal', label: '14-Day Availability Calendar', shortLabel: 'Availability Calendar', erpTab: 'equipment_rental', subTab: 'calendar', icon: Calendar },
      { id: 'ut_cnt', label: 'Contracts, Deposits & Returns', shortLabel: 'Contracts & Returns', erpTab: 'equipment_rental', subTab: 'contracts', icon: ClipboardCheck },
      { id: 'ut_mnt', label: 'Maintenance & Meter Alerts', shortLabel: 'Maintenance & Meters', erpTab: 'equipment_rental', subTab: 'maintenance', icon: Wrench },
      { id: 'ut_rep', label: 'Utilisation, Yield & Policies', shortLabel: 'Yield & Utilisation', erpTab: 'equipment_rental', subTab: 'reports', icon: BarChart3 },
    ],
  },
  Food: {
    verticalId: 'Food',
    primaryErpTab: 'food',
    deskTitle: 'Kitchen KDS, Recipes & Table Service Desk',
    deskSubtitle:
      'Manage recipe BOMs with auto ingredient deduction, dine-in tables, split bills, kitchen display tickets & daily menu engineering.',
    moreTileTitle: 'Kitchen KDS, Recipes & Tables',
    compactLabel: 'Kitchen & Tables',
    primaryIcon: Utensils,
    intakeTabLabel: 'Ingredients & Prep',
    shortcuts: [
      { id: 'fd_kds', label: 'Kitchen Display & Orders', shortLabel: 'Kitchen KDS', erpTab: 'food', icon: Utensils },
      { id: 'fd_rec', label: 'Recipes BOM & Prep Cost', shortLabel: 'Recipes & Margin', erpTab: 'food', icon: Layers },
    ],
  },
  Groceries: {
    verticalId: 'Groceries',
    primaryErpTab: 'produce',
    deskTitle: 'Fresh Produce Scale, Farm Intake & Spoilage Desk',
    deskSubtitle:
      'Per-kg weighing scale checkout, quality grades, farm/broker intake batches, shelf freshness & wastage (5105) tracking.',
    moreTileTitle: 'Weighing Scale & Fresh Batches',
    compactLabel: 'Scale & Fresh',
    primaryIcon: Scale,
    intakeTabLabel: 'Farm Batch & Scale',
    shortcuts: [
      { id: 'gr_sc', label: 'Weighing Scale & Grades', shortLabel: 'Scale & Grades', erpTab: 'produce', icon: Scale },
      { id: 'gr_sp', label: 'Freshness & Spoilage Log', shortLabel: 'Freshness & Loss', erpTab: 'produce', icon: Activity },
    ],
  },
  Services: {
    verticalId: 'Services',
    primaryErpTab: 'salon',
    deskTitle: 'Bookings, Chair Calendar & Commissions Desk',
    deskSubtitle:
      'Manage appointments, staff schedules, client deposits, service packages, stylist commissions & back-bar consumable usage.',
    moreTileTitle: 'Bookings, Chairs & Commissions',
    compactLabel: 'Bookings & Chairs',
    primaryIcon: Scissors,
    intakeTabLabel: 'Consumables & Kits',
    shortcuts: [
      { id: 'sv_cal', label: 'Bookings & Staff Calendar', shortLabel: 'Appointments', erpTab: 'salon', icon: CalendarClock },
      { id: 'sv_com', label: 'Packages & Commissions', shortLabel: 'Commissions', erpTab: 'salon', icon: Award },
    ],
  },
  'Real Estate': {
    verticalId: 'Real Estate',
    primaryErpTab: 'real_estate',
    deskTitle: 'Property Register, Leases, Utilities & NOI Desk',
    deskSubtitle:
      'Manage properties & units, sale-only listings, leases & deposits (2310), automated monthly rent jobs, meter utilities, service charge allocation, maintenance, arrears reminders, landlord statements & NOI/yield/tax.',
    moreTileTitle: 'Properties, Leases & NOI',
    compactLabel: 'Real Estate ERP',
    primaryIcon: Building2,
    intakeTabLabel: 'Properties, Leases & Meters',
    shortcuts: [
      { id: 're_board', label: 'Visual Occupancy & Unit Board', shortLabel: 'Occupancy Board', erpTab: 'real_estate', subTab: 'occupancy_board', icon: Grid3X3 },
      { id: 're_prop', label: 'Properties, Units & Listings', shortLabel: 'Properties & Listings', erpTab: 'real_estate', subTab: 'properties', icon: Building2 },
      { id: 're_lease', label: 'Tenants, Leases & Deposits (2310)', shortLabel: 'Leases & Deposits', erpTab: 'real_estate', subTab: 'leases', icon: KeyRound },
      { id: 're_bill', label: 'Rent Jobs, Meters & Arrears', shortLabel: 'Billing & Meters', erpTab: 'real_estate', subTab: 'billing', icon: Gauge },
      { id: 're_mnt', label: 'Maintenance & Landlord Remit', shortLabel: 'Maint & Landlords', erpTab: 'real_estate', subTab: 'maintenance_landlords', icon: Wrench },
      { id: 're_rep', label: 'NOI, Yield, Occupancy & Tax', shortLabel: 'NOI, Yield & Tax', erpTab: 'real_estate', subTab: 'reports_tax', icon: BarChart3 },
    ],
  },
  ISPs: {
    verticalId: 'ISPs',
    primaryErpTab: 'isp',
    deskTitle: 'ISP & Fibre Subscribers, Deferred Billing, CPE & Network Desk',
    deskSubtitle:
      'Manage bandwidth plans, subscriber PPPoE/estate records, recurring & install billing with deferred revenue (2300), ONT serials, hotspot webhooks, SLA tickets, outages & ARPU/utilisation.',
    moreTileTitle: 'Subscribers, Deferred Billing & CPE',
    compactLabel: 'ISP & Fibre ERP',
    primaryIcon: Wifi,
    intakeTabLabel: 'Subscribers, CPE & Links',
    shortcuts: [
      { id: 'isp_board', label: 'Zone & Subscriber NOC Board', shortLabel: 'Zone NOC Board', erpTab: 'isp', subTab: 'noc_board', icon: Grid3X3 },
      { id: 'isp_sub', label: 'Plans & Subscribers', shortLabel: 'Plans & Subs', erpTab: 'isp', subTab: 'subscribers', icon: Wifi },
      { id: 'isp_bill', label: 'Recurring & Deferred Billing (2300)', shortLabel: 'Billing & Deferral', erpTab: 'isp', subTab: 'billing_deferred', icon: Receipt },
      { id: 'isp_cpe', label: 'Router / ONT Serial Stock', shortLabel: 'ONT & Routers', erpTab: 'isp', subTab: 'cpe_inventory', icon: Cpu },
      { id: 'isp_hs', label: 'Hotspot & MikroTik/RADIUS Webhooks', shortLabel: 'Hotspot & Webhooks', erpTab: 'isp', subTab: 'hotspot_webhooks', icon: KeyRound },
      { id: 'isp_tkt', label: 'SLA Tickets & Outages', shortLabel: 'SLA & Outages', erpTab: 'isp', subTab: 'tickets_outages', icon: AlertTriangle },
      { id: 'isp_rep', label: 'ARPU, Utilisation & Tax', shortLabel: 'ARPU & Tax', erpTab: 'isp', subTab: 'reports_policies', icon: BarChart3 },
    ],
  },
  Energy: {
    verticalId: 'Energy',
    primaryErpTab: 'energy_solar',
    deskTitle: 'Solar BOM, PAYG, LPG Deposits & Forecourt Desk',
    deskSubtitle:
      'Build solar system BOM quotations, manage installation milestones & labour, track equipment warranties & O&M contracts, automate PAYG arrears/lockouts, track LPG cylinder deposits (2310), reconcile fuel pumps & run Payback/ROI/LCOE.',
    moreTileTitle: 'Solar BOM, PAYG, LPG & Forecourt',
    compactLabel: 'Energy & Solar ERP',
    primaryIcon: Sun,
    intakeTabLabel: 'Solar, PAYG, LPG & Forecourt',
    shortcuts: [
      { id: 'en_quotes', label: 'Solar BOM Quotes & Install Projects', shortLabel: 'BOM & Projects', erpTab: 'energy_solar', subTab: 'quotes_projects', icon: Sun },
      { id: 'en_equip', label: 'Equipment Warranties & O&M Contracts', shortLabel: 'Warranties & O&M', erpTab: 'energy_solar', subTab: 'equipment_maintenance', icon: Wrench },
      { id: 'en_payg', label: 'PAYG Plans, Arrears & Unlock Tokens', shortLabel: 'PAYG & Arrears', erpTab: 'energy_solar', subTab: 'payg_arrears', icon: BatteryCharging },
      { id: 'en_lpg_fuel', label: 'LPG Deposits (2310) & Fuel Pump Shifts', shortLabel: 'LPG & Fuel Shifts', erpTab: 'energy_solar', subTab: 'lpg_fuel', icon: Fuel },
      { id: 'en_lcoe', label: 'Payback, ROI & LCOE Calculator', shortLabel: 'ROI & LCOE', erpTab: 'energy_solar', subTab: 'calculators', icon: Calculator },
      { id: 'en_comp', label: 'EPRA/KEBS Licences & Policy Rules', shortLabel: 'Compliance & Rules', erpTab: 'energy_solar', subTab: 'overview_licences', icon: ShieldCheck },
      { id: 'en_flt', label: 'Delivery Trucks & Fuel Logistics', shortLabel: 'Delivery Fleet', erpTab: 'fleet', subTab: 'fleet_drivers', icon: Truck },
    ],
  },
  'Wholesalers & Distributors': {
    verticalId: 'Wholesalers & Distributors',
    primaryErpTab: 'commerce',
    deskTitle: 'Wholesale Tiers, Van Routes & Field Reps Desk',
    deskSubtitle:
      'Manage distributor price lists, volume discounts, sales rep commissions, van loadouts & margin analytics.',
    moreTileTitle: 'Price Tiers & Van Routes',
    compactLabel: 'Tiers & Routes',
    primaryIcon: Truck,
    intakeTabLabel: 'Depot & Bulk Intake',
    shortcuts: [
      { id: 'wh_com', label: 'Price Tiers, Reps & Van Routes', shortLabel: 'Tiers & Van Routes', erpTab: 'commerce', icon: Truck },
      { id: 'wh_flt', label: 'Distribution Fleet & Fuel', shortLabel: 'Trucks & Fuel', erpTab: 'fleet', subTab: 'fleet_drivers', icon: Fuel },
    ],
  },
  'Agrovet & Farm': {
    verticalId: 'Agrovet & Farm',
    primaryErpTab: 'agrovet',
    deskTitle: 'Agrovet Batch Traceability, Recalls & Harvest Credit Desk',
    deskSubtitle:
      'Manage seed & fertiliser specs, user-supplied registration/restricted flags, batch expiry & recalls, farmer harvest credit & seasonal demand.',
    moreTileTitle: 'Agrovet Batches & Recalls',
    compactLabel: 'Agrovet & Farm',
    primaryIcon: Sprout,
    intakeTabLabel: 'Batch, Recall & Harvest Desk',
    shortcuts: [
      { id: 'ag_bat', label: 'Inputs, Batch Lots & Expiry (1210)', shortLabel: 'Inputs & Batches', erpTab: 'agrovet', subTab: 'products_batches', icon: Package },
      { id: 'ag_sal', label: 'Batch-to-Customer Sales Traceability', shortLabel: 'Trace Sales', erpTab: 'agrovet', subTab: 'sales_traceability', icon: Sprout },
      { id: 'ag_rec', label: 'Recall Locks & Affected Customer List', shortLabel: 'Recalls', erpTab: 'agrovet', subTab: 'recalls', icon: ShieldAlert },
      { id: 'ag_frm', label: 'Farmers & Harvest-Date Credit (1125)', shortLabel: 'Harvest Credit', erpTab: 'agrovet', subTab: 'farmers_credit', icon: Users },
      { id: 'ag_dem', label: 'Seasonal Planting-Cycle Demand', shortLabel: 'Planting Demand', erpTab: 'agrovet', subTab: 'seasonal_demand', icon: Calendar },
      { id: 'ag_pol', label: 'Tax, Expiry & Credit Policies', shortLabel: 'Policies', erpTab: 'agrovet', subTab: 'policies', icon: ShieldCheck },
      { id: 'ag_com', label: 'Agrodealer Bulk Price Tiers', shortLabel: 'Dealer Tiers', erpTab: 'commerce', icon: Tag },
    ],
  },
  'Pharmacy & Chemists': {
    verticalId: 'Pharmacy & Chemists',
    primaryErpTab: 'pharmacy',
    deskTitle: 'Pharmacy Dispensary, FEFO Batches & Pharmacovigilance Desk',
    deskSubtitle:
      'Enforced FEFO batch dispensing, R2 prescriptions & refills, allergy/interaction warnings with pharmacist sign-off, controlled register, cold-chain alerts, recalls & staff/premises licences.',
    moreTileTitle: 'Dispensary FEFO, Rx & Controlled',
    compactLabel: 'Pharmacy Dispensary',
    primaryIcon: Pill,
    intakeTabLabel: 'Dispensary, FEFO & Cold Chain',
    shortcuts: [
      { id: 'ph_pos', label: 'Dispensary Checkout (FEFO)', shortLabel: 'Dispensary POS', erpTab: 'pharmacy', subTab: 'dispensary_pos', icon: Pill },
      { id: 'ph_med', label: 'Medicine Master & Batches', shortLabel: 'Medicines & Batches', erpTab: 'pharmacy', subTab: 'medicines_batches', icon: Package },
      { id: 'ph_rx', label: 'Patients, Allergies & Rx (R2)', shortLabel: 'Patients & Rx (R2)', erpTab: 'pharmacy', subTab: 'prescriptions_patients', icon: ClipboardCheck },
      { id: 'ph_ctrl', label: 'Controlled Medicine Register', shortLabel: 'Controlled Register', erpTab: 'pharmacy', subTab: 'controlled_register', icon: ShieldCheck },
      { id: 'ph_int', label: 'Interactions CSV Import', shortLabel: 'Interactions CSV', erpTab: 'pharmacy', subTab: 'interactions_csv', icon: ShieldAlert },
      { id: 'ph_cc', label: 'Cold Chain & Batch Recalls', shortLabel: 'Cold Chain & Recalls', erpTab: 'pharmacy', subTab: 'cold_chain_recalls', icon: AlertTriangle },
      { id: 'ph_lic', label: 'Licences, Staff & Rules', shortLabel: 'Licences & Staff', erpTab: 'pharmacy', subTab: 'credentials_policies', icon: KeyRound },
    ],
  },
  Furniture: {
    verticalId: 'Furniture',
    primaryErpTab: 'home_kitchen_furniture',
    deskTitle: 'Furniture Custom Manufacturing, BOM & Installation Desk',
    deskSubtitle:
      'Build custom furniture via timber/upholstery BOM & WIP (1345), track production stages, schedule installations, activate warranties & report variances.',
    moreTileTitle: 'Custom Builds, BOM & Warranties',
    compactLabel: 'Custom Builds',
    primaryIcon: Hammer,
    intakeTabLabel: 'Workshop & Custom Builds',
    shortcuts: [
      { id: 'fu_wrk', label: 'Custom Builds, BOM & Stages', shortLabel: 'Workshop & BOM', erpTab: 'home_kitchen_furniture', subTab: 'furniture_workshop', icon: Hammer },
      { id: 'fu_del', label: 'Delivery, Install & Warranties', shortLabel: 'Delivery & Warranty', erpTab: 'home_kitchen_furniture', subTab: 'furniture_delivery_warranty', icon: Truck },
      { id: 'fu_var', label: 'Order Profit & Mfg Variances', shortLabel: 'Profit & Variances', erpTab: 'home_kitchen_furniture', subTab: 'reports_policies', icon: BarChart3 },
      { id: 'fu_prj', label: 'Job Costing Projects', shortLabel: 'Job Costing', erpTab: 'projects', icon: Layers },
    ],
  },
  'Events & Planners': {
    verticalId: 'Events & Planners',
    primaryErpTab: 'events_planners',
    deskTitle: 'Events, Ticketing, Deferred Revenue & QR Gate Desk',
    deskSubtitle:
      'Manage venue capacities & budgets, timed ticket sale windows, deferred ticket revenue (2300), offline QR gate check-ins, VIP guest lists, sponsors, production vendors, promo boosts & P&L.',
    moreTileTitle: 'Events, Tickets, QR Gate & Sponsors',
    compactLabel: 'Events Studio',
    primaryIcon: Ticket,
    intakeTabLabel: 'Events, Gear & QR Gate',
    shortcuts: [
      { id: 'ev_ovw', label: 'Events & Deferred Revenue', shortLabel: 'Events & Deferral', erpTab: 'events_planners', subTab: 'overview', icon: Calendar },
      { id: 'ev_tkt', label: 'Ticket Tiers, Windows & Refunds', shortLabel: 'Tickets & Refunds', erpTab: 'events_planners', subTab: 'tickets', icon: Ticket },
      { id: 'ev_qr', label: 'Offline QR Gate & Guest List', shortLabel: 'QR Gate & Guests', erpTab: 'events_planners', subTab: 'checkin_guests', icon: QrCode },
      { id: 'ev_spn', label: 'Sponsors & Production Vendors', shortLabel: 'Sponsors & Vendors', erpTab: 'events_planners', subTab: 'sponsors_vendors', icon: Award },
      { id: 'ev_bdg', label: 'Event Budgets & Expenses', shortLabel: 'Budget & Expenses', erpTab: 'events_planners', subTab: 'budget_expenses', icon: Receipt },
      { id: 'ev_prm', label: 'Promo Campaigns & Consumer Boost', shortLabel: 'Promos & Boost', erpTab: 'events_planners', subTab: 'promotions', icon: Megaphone },
      { id: 'ev_rep', label: 'Profitability, Velocity & Variance', shortLabel: 'Reports & Policies', erpTab: 'events_planners', subTab: 'reports_policies', icon: BarChart3 },
    ],
  },
  'Home Accessories': {
    verticalId: 'Home Accessories',
    primaryErpTab: 'home_kitchen_furniture',
    deskTitle: 'Home & Linen: Rolls, Offcuts, Bedding & Custom Curtains',
    deskSubtitle:
      'Sell curtain/fabric items by roll or metre with offcut yield tracking, 3x6–7x7 bedding sets, window-measured custom orders & deposit profitability.',
    moreTileTitle: 'Rolls, Offcuts & Bedding Sets',
    compactLabel: 'Rolls & Bedding',
    primaryIcon: Scissors,
    intakeTabLabel: 'Rolls, Bedding & Curtains',
    shortcuts: [
      { id: 'ha_roll', label: 'Fabric Rolls & Offcut Yield', shortLabel: 'Rolls & Offcuts', erpTab: 'home_kitchen_furniture', subTab: 'rolls_offcuts', icon: Scissors },
      { id: 'ha_bed', label: 'Bedding Sets & Custom Curtains', shortLabel: 'Bedding & Curtains', erpTab: 'home_kitchen_furniture', subTab: 'bedding_orders', icon: Ruler },
      { id: 'ha_rep', label: 'Custom Order Profitability', shortLabel: 'Order Profitability', erpTab: 'home_kitchen_furniture', subTab: 'reports_policies', icon: BarChart3 },
      { id: 'ha_grid', label: 'Finish × Colour Grid', shortLabel: 'Finish Grid', erpTab: 'apparel_fashion', subTab: 'grid', icon: Grid3X3 },
    ],
  },
  Kitchen: {
    verticalId: 'Kitchen',
    primaryErpTab: 'home_kitchen_furniture',
    deskTitle: 'Kitchen Sets, Component Costing & Breakage Desk',
    deskSubtitle:
      'Manage kitchen sets with component-level stock & costing rollups, assemble/unpack sets, track breakage write-offs/claims & hospitality price tiers.',
    moreTileTitle: 'Kitchen Sets & Breakage Log',
    compactLabel: 'Sets & Breakage',
    primaryIcon: Utensils,
    intakeTabLabel: 'Sets, Components & Breakage',
    shortcuts: [
      { id: 'kt_sets', label: 'Component Sets & Assembly', shortLabel: 'Sets & Costing', erpTab: 'home_kitchen_furniture', subTab: 'kitchen_sets', icon: Utensils },
      { id: 'kt_brk', label: 'Breakage & Supplier Claims', shortLabel: 'Breakage Tracker', erpTab: 'home_kitchen_furniture', subTab: 'kitchen_breakage', icon: ShieldCheck },
      { id: 'kt_rep', label: 'Costing & Policy Rules', shortLabel: 'Reports & Policies', erpTab: 'home_kitchen_furniture', subTab: 'reports_policies', icon: BarChart3 },
      { id: 'kt_com', label: 'Catering Bulk Tiers', shortLabel: 'Bulk Tiers', erpTab: 'commerce', icon: Tag },
    ],
  },
  School: {
    verticalId: 'School',
    primaryErpTab: 'school_bookshop',
    deskTitle: 'School & Bookshop — CBC ISBNs, Class Catalogues, Consignment & Bulk Quotes',
    deskSubtitle:
      'Import publisher ISBNs (CSV/TSV/JSON only), map CBC grade & course booklists, track stationery & term-peak demand, settle publisher consignment stock, flag obsolete editions & issue bulk school quotes.',
    moreTileTitle: 'ISBNs, Course Lists & Consignment',
    compactLabel: 'Booklists & ISBN',
    primaryIcon: BookOpen,
    intakeTabLabel: 'ISBNs, Class Lists & Term Stock',
    shortcuts: [
      { id: 'sc_isbn', label: 'ISBN File Import & CBC Catalogue', shortLabel: 'ISBN Catalogue', erpTab: 'school_bookshop', subTab: 'isbn_catalogue', icon: BookOpen },
      { id: 'sc_course', label: 'Course & Class Booklists', shortLabel: 'Class Booklists', erpTab: 'school_bookshop', subTab: 'course_catalogues', icon: GraduationCap },
      { id: 'sc_stat', label: 'Stationery & Pack Stock', shortLabel: 'Stationery Stock', erpTab: 'school_bookshop', subTab: 'stationery_stock', icon: Package },
      { id: 'sc_consign', label: 'Consignment & Publisher Settlements', shortLabel: 'Consignment', erpTab: 'school_bookshop', subTab: 'consignment', icon: Truck },
      { id: 'sc_orders', label: 'Bulk School Quotes & Orders', shortLabel: 'School Orders', erpTab: 'school_bookshop', subTab: 'school_orders', icon: FileSpreadsheet },
      { id: 'sc_term', label: 'Term Demand & Edition Obsolescence', shortLabel: 'Term & Obsolescence', erpTab: 'school_bookshop', subTab: 'term_obsolescence', icon: Calendar },
      { id: 'sc_grid', label: 'Uniform Size × House Matrix', shortLabel: 'Uniform Grid', erpTab: 'apparel_fashion', subTab: 'grid', icon: Grid3X3 },
    ],
  },
  Shopping: {
    verticalId: 'Shopping',
    primaryErpTab: 'commerce',
    deskTitle: 'Retail Promotions, Loyalty & Multi-Branch Desk',
    deskSubtitle:
      'Run promo pricing, loyalty & layaways, multi-branch stock transfers & retail margin reports.',
    moreTileTitle: 'Promotions, Loyalty & Margin',
    compactLabel: 'Promos & Margin',
    primaryIcon: ShoppingBag,
    intakeTabLabel: 'Stock & Promo Intake',
    shortcuts: [
      { id: 'sh_com', label: 'Promos, Loyalty & Margin', shortLabel: 'Promos & Loyalty', erpTab: 'commerce', icon: Tag },
      { id: 'sh_crm', label: 'Customer 360 & Layaways', shortLabel: 'Customer 360', erpTab: 'crm_sales', icon: ClipboardCheck },
    ],
  },
};

function LandmarkStubIcon({ className }: { className?: string }) {
  return <MapPin className={className} />;
}

export function getVerticalBlueprint(verticalId: BusinessVerticalId): VerticalWorkspaceBlueprint {
  return VERTICAL_BLUEPRINTS[verticalId] || VERTICAL_BLUEPRINTS.Shopping;
}

export const VerticalQuickAccessBar: React.FC<{
  verticalId: BusinessVerticalId;
  compact?: boolean;
  onOpenErpModule: (erpTab: VerticalErpModuleId, subTab?: string) => void;
}> = ({ verticalId, compact = false, onOpenErpModule }) => {
  const bp = getVerticalBlueprint(verticalId);
  return (
    <section
      aria-label={`${verticalId} specialized tools`}
      className={
        compact
          ? 'rounded-2xl border border-slate-300/80 bg-slate-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800'
          : 'bg-[#FFFFFF] border border-[#E5E7EB] rounded-[8px] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3'
      }
    >
      <div className="min-w-0 space-y-0.5">
        <p className="text-xs font-semibold text-[#111827]">{bp.deskTitle}</p>
        <p className="text-xs text-[#6B7280]">{bp.deskSubtitle}</p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-1.5 w-full lg:w-auto">
        {bp.shortcuts.map((link, idx) => {
          const Icon = link.icon;
          return (
            <button
              key={link.id}
              type="button"
              onClick={() => onOpenErpModule(link.erpTab, link.subTab)}
              className={
                idx === 0
                  ? 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[8px] bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937] transition-colors min-w-0'
                  : 'inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] text-xs font-semibold hover:bg-[#F6F6F4] transition-colors min-w-0'
              }
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{link.shortLabel}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
};

export const VerticalMoreGridCard: React.FC<{
  verticalId: BusinessVerticalId;
  theme: BusinessVerticalTheme;
  onOpenErpModule: (erpTab: VerticalErpModuleId, subTab?: string) => void;
}> = ({ verticalId, theme, onOpenErpModule }) => {
  const bp = getVerticalBlueprint(verticalId);
  const Icon = bp.primaryIcon;
  return (
    <button
      type="button"
      onClick={() => onOpenErpModule(bp.primaryErpTab, bp.shortcuts[0]?.subTab)}
      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
    >
      <div
        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
        style={{
          background: theme.tintBgCss,
          borderColor: theme.tintBorderCss,
        }}
      >
        <Icon className="w-4 h-4" />
      </div>
      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
        {bp.moreTileTitle}
      </span>
    </button>
  );
};

export const VerticalErpQuickStrip: React.FC<{
  verticalId: BusinessVerticalId;
  onSelectErpModule: (erpTab: VerticalErpModuleId, subTab?: string) => void;
}> = ({ verticalId, onSelectErpModule }) => {
  const bp = getVerticalBlueprint(verticalId);
  return (
    <section
      aria-label={`${verticalId} ERP workspace shortcuts`}
      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
    >
      <div className="min-w-0 space-y-0.5">
        <h3 className="text-sm font-bold text-[#0F172A]">{bp.deskTitle}</h3>
        <p className="text-xs text-[#64748B]">{bp.deskSubtitle}</p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-1.5 w-full lg:w-auto">
        {bp.shortcuts.map((link) => {
          const Icon = link.icon;
          return (
            <button
              key={link.id}
              type="button"
              onClick={() => onSelectErpModule(link.erpTab, link.subTab)}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#ECFDF5] hover:border-[#0F5132] text-xs font-semibold text-[#0F172A] hover:text-[#0F5132] transition-colors min-w-0"
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{link.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
};
