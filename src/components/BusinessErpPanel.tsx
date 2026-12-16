import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Camera,
  ChevronDown,
  Wallet,
  Package,
  ShieldCheck,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  LayoutGrid,
  Lock,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { scrollToTarget } from '../lib/scrollToTarget.ts';
import { ChartOfAccountsPanel } from './accounting/ChartOfAccountsPanel.tsx';
import { AccountingCloseConsole } from './accountingClose/AccountingCloseConsole.tsx';
import { BankReconciliationConsole } from './bankReconciliation/BankReconciliationConsole.tsx';
import { BudgetsAndCapitalConsole } from './budgets/BudgetsAndCapitalConsole.tsx';
import { CostAccountingConsole } from './costAccounting/CostAccountingConsole.tsx';
import { CommerceEngineConsole } from './commerce/CommerceEngineConsole.tsx';
import { AdMarketplaceConsole } from './adMarketplace/AdMarketplaceConsole.tsx';
import { CrmSalesConsole } from './crmSales/CrmSalesConsole.tsx';
import { CustomerLedgerConsole } from './customerLedger/CustomerLedgerConsole.tsx';
import { FixedAssetsConsole } from './fixedAssets/FixedAssetsConsole.tsx';
import { FulfillmentConsole } from './fulfillment/FulfillmentConsole.tsx';
import { InventoryValuationConsole } from './inventory/InventoryValuationConsole.tsx';
import { InventoryScienceConsole } from './inventoryScience/InventoryScienceConsole.tsx';
import { BomProductionConsole } from './manufacturing/BomProductionConsole.tsx';
import { PayrollHrConsole } from './payroll/PayrollHrConsole.tsx';
import { ProcurementConsole } from './procurement/ProcurementConsole.tsx';
import { ProjectsConsole } from './projects/ProjectsConsole.tsx';
import { ReportingPolicyRatiosConsole } from './reporting/ReportingPolicyRatiosConsole.tsx';
import { SupplierLedgerConsole } from './supplierLedger/SupplierLedgerConsole.tsx';
import { TaxComplianceConsole } from './tax/TaxComplianceConsole.tsx';
import { ComplianceDashboardConsole } from './compliance/ComplianceDashboardConsole.tsx';
import { AnalyticsConsole } from './analytics/AnalyticsConsole.tsx';
import type { ComplianceStaffHeaders } from '../lib/complianceApi.ts';
import { TreasuryFxConsole } from './treasuryFx/TreasuryFxConsole.tsx';
import { CashRunwayExtensionPanel } from './cashFlow/CashRunwayExtensionPanel.tsx';
import { RiskEngineConsole } from './risk/RiskEngineConsole.tsx';
import { SimulationLabConsole } from './simulationLab/SimulationLabConsole.tsx';
import { FraudAnomalyConsole } from './fraud/FraudAnomalyConsole.tsx';
import { BusinessHealthConsole } from './businessHealth/BusinessHealthConsole.tsx';
import { ModelGovernanceConsole } from './modelGovernance/ModelGovernanceConsole.tsx';
import {
  AboutNumberTrigger,
  AboutThisNumberDrawer,
} from './modelGovernance/AboutThisNumberDrawer.tsx';
import { useGovernedFigures } from './modelGovernance/useGovernedFigures.ts';
import type {
  AboutThisNumberPayload,
  UpsertFigureProvenanceInput,
} from '../shared/modelGovernance/types.ts';
import { WarehouseOperationsConsole } from './warehouse/WarehouseOperationsConsole.tsx';
import { FranchiseConsole } from './franchise/FranchiseConsole.tsx';
import { DocumentVaultConsole } from './vault/DocumentVaultConsole.tsx';
import { DocumentIntelligenceConsole } from './documentIntelligence/DocumentIntelligenceConsole.tsx';
import { WorkflowDesignerPanel } from './workflows/WorkflowDesignerPanel.tsx';
import { ProduceGroceriesConsole } from './produce/ProduceGroceriesConsole.tsx';
import { FoodCafeConsole } from './food/FoodCafeConsole.tsx';
import { SalonServicesConsole } from './salon/SalonServicesConsole.tsx';
import { FleetTransportConsole, type FleetSubTab } from './fleet/FleetTransportConsole.tsx';
import { BuildingHardwareConsole, type HardwareSubTab } from './hardware/BuildingHardwareConsole.tsx';
import { WarrantyServiceConsole } from './warranty/WarrantyServiceConsole.tsx';
import {
  ApparelFashionConsole,
  type ApparelConsoleSubTab,
} from './apparelFashion/ApparelFashionConsole.tsx';
import {
  HomeKitchenFurnitureConsole,
  type HlkfSubTab,
} from './homeKitchenFurniture/HomeKitchenFurnitureConsole.tsx';
import {
  SchoolBookshopConsole,
  type SchoolBookshopSubTab,
} from './schoolBookshop/SchoolBookshopConsole.tsx';
import {
  EventsErpConsole,
  type EventsErpSubTab,
} from './eventsErp/EventsErpConsole.tsx';
import {
  EquipmentRentalConsole,
  type EquipmentRentalSubTab,
} from './equipmentRental/EquipmentRentalConsole.tsx';
import {
  RealEstateConsole,
  type RealEstateSubTab,
} from './realEstate/RealEstateConsole.tsx';
import {
  IspFibreConsole,
  type IspConsoleSubTab,
} from './isp/IspFibreConsole.tsx';
import {
  EnergySolarConsole,
  type EnergySolarSubTab,
} from './energySolar/EnergySolarConsole.tsx';
import {
  AgrovetConsole,
  type AgrovetSubTab,
} from './agrovet/AgrovetConsole.tsx';
import {
  PharmacyConsole,
  type PharmacySubTab,
} from './pharmacy/PharmacyConsole.tsx';
import {
  VerticalErpQuickStrip,
  getVerticalBlueprint,
  type VerticalErpModuleId,
} from './verticals/VerticalWorkspaceLauncher.tsx';
import {
  exportBankLoanReadinessDossierPdf,
  exportErpExcelWorkbook,
  exportErpPdfStatement,
} from '../lib/erpExports.ts';
import {
  compressMediaForStorageMode,
  compressProductPhotoHd,
  MAX_PRODUCT_PHOTO_DATA_URL_CHARS,
} from '../lib/imageCompression.ts';
import { CameraPhotoModal } from './CameraPhotoModal.tsx';
import { resolveRenderableMediaUrl } from './ProductThumbnail.tsx';
import { loadClosedErpPeriodCache, saveClosedErpPeriodCache } from '../lib/localCache.ts';
import {
  computeCashRunwayForecast,
  DEFAULT_FX_RATES_TO_KES,
  parseAndReconcileMpesaCsv,
  periodYmFromDate,
} from '../shared/erpAccounting.ts';
import { normalizeBusinessVerticalId } from '../shared/businessVerticals.ts';
import { normalizeStoreSlug } from '../shared/marketplaceErpCore.ts';
import type {
  BusinessAffiliateRoiResponse,
  BusinessErpSummaryResponse,
  ErpCurrencyCode,
  ErpJournalSourceType,
  JournalLineInput,
  MediaStorageMode,
  MpesaCsvRow,
  VendorProfile,
  VendorSale,
  VendorSku,
} from '../shared/types.ts';

interface BusinessErpPanelProps {
  sessionToken: string;
  businessUid: string;
  shopName: string;
  kraPin?: string;
  county?: string;
  town?: string;
  businessType?: string;
  sales: VendorSale[];
  skus?: VendorSku[];
  profile: VendorProfile;
  isStoreApp: boolean;
  isReadOnlyRole?: boolean;
  actorRole?: string;
  staffHeaders?: ComplianceStaffHeaders;
  mediaStorageMode?: MediaStorageMode;
  requestedHardwareLink?: { subTab?: HardwareSubTab; nonce: number } | null;
  requestedVerticalLink?: {
    erpTab: VerticalErpModuleId;
    subTab?: string;
    nonce: number;
  } | null;
  requestedComplianceLink?: { nonce: number } | null;
  onUpdateProfile: (patch: Partial<VendorProfile>) => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onOpenUpgradeTab?: () => void;
}

type StatementTab = 'pnl' | 'balance_sheet' | 'cash_flow' | 'trial_balance';
type ErpWorkspaceTab =
  | 'statements'
  | 'close'
  | 'receivables'
  | 'crm_sales'
  | 'commerce'
  | 'ad_marketplace'
  | 'payables'
  | 'bank_recon'
  | 'inventory_valuation'
  | 'inventory_science'
  | 'warehouse'
  | 'fulfillment'
  | 'manufacturing'
  | 'procurement'
  | 'fixed_assets'
  | 'tax'
  | 'compliance_registry'
  | 'payroll'
  | 'treasury_fx'
  | 'reporting_ratios'
  | 'business_health'
  | 'budgets_capital'
  | 'analytics'
  | 'risk_engine'
  | 'simulation_lab'
  | 'model_governance'
  | 'fraud_detection'
  | 'projects'
  | 'cost_accounting'
  | 'franchise'
  | 'document_vault'
  | 'document_intelligence'
  | 'workflows'
  | 'produce'
  | 'food'
  | 'salon'
  | 'fleet'
  | 'hardware'
  | 'warranty'
  | 'apparel_fashion'
  | 'home_kitchen_furniture'
  | 'school_bookshop'
  | 'events_planners'
  | 'equipment_rental'
  | 'real_estate'
  | 'isp'
  | 'energy_solar'
  | 'agrovet'
  | 'pharmacy';

type ErpCategoryId = 'overview' | 'ledgers' | 'operations' | 'compliance' | 'planning';
type ErpRoleView = 'owner' | 'accountant' | 'inventory' | 'sales' | 'auditor';
type ErpWidgetId =
  | 'snapshot'
  | 'kra_tax_jar'
  | 'vertical_kpis'
  | 'statements'
  | 'mpesa_recon'
  | 'cash_runway'
  | 'ecl_aging'
  | 'fixed_assets'
  | 'coa'
  | 'storefront_roi';

const ERP_CATEGORIES: ReadonlyArray<{ id: ErpCategoryId; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: 'Overview', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
  { id: 'operations', label: 'Stock & Assets', icon: <Package className="h-3.5 w-3.5" /> },
  { id: 'ledgers', label: 'Ledgers & Cash', icon: <Wallet className="h-3.5 w-3.5" /> },
  { id: 'compliance', label: 'Tax & Payroll', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
  { id: 'planning', label: 'Budgets & FX', icon: <SlidersHorizontal className="h-3.5 w-3.5" /> },
];

const WORKSPACE_TABS: ReadonlyArray<{
  id: ErpWorkspaceTab;
  label: string;
  shortLabel: string;
  category: ErpCategoryId;
  description: string;
}> = [
  {
    id: 'statements',
    label: 'Overview & Statements',
    shortLabel: 'Statements',
    category: 'overview',
    description: 'Financial statements, KPIs, tax jar & custom widgets',
  },
  {
    id: 'reporting_ratios',
    label: 'Policies & Ratios',
    shortLabel: 'Ratios',
    category: 'overview',
    description: 'Accounting policies, liquidity & profitability ratios',
  },
  {
    id: 'business_health',
    label: 'Health Score & Benchmarks',
    shortLabel: 'Health Index',
    category: 'overview',
    description: '8-pillar business health score, commentary & anonymised peer benchmarks',
  },
  {
    id: 'receivables',
    label: 'Customer Ledger (AR)',
    shortLabel: 'Receivables',
    category: 'ledgers',
    description: 'Customer invoices, credit balances & collections',
  },
  {
    id: 'crm_sales',
    label: 'CRM, Sales & Loyalty',
    shortLabel: 'CRM & Sales',
    category: 'ledgers',
    description: 'Customer 360, quotes/orders, contracts, loyalty, gift cards, layaway & tickets',
  },
  {
    id: 'commerce',
    label: 'Retail & Wholesale Commerce',
    shortLabel: 'Commerce',
    category: 'ledgers',
    description: 'Price levels, promos, loyalty/layaway checkout, returns, reps, van routes & margin reports',
  },
  {
    id: 'ad_marketplace',
    label: 'Ad & Promo Marketplace',
    shortLabel: 'Ads & Promos',
    category: 'ledgers',
    description: 'Sponsored products, banners, geo promos, CPC/CPM/CPA billing, M-Pesa ad wallet, ROAS & paid events',
  },
  {
    id: 'payables',
    label: 'Supplier Ledger (AP)',
    shortLabel: 'Payables',
    category: 'ledgers',
    description: 'Supplier bills, GRNs & vendor payments',
  },
  {
    id: 'bank_recon',
    label: 'Bank & M-Pesa Recon',
    shortLabel: 'Bank Recon',
    category: 'ledgers',
    description: 'Match Till, Paybill & bank statement lines',
  },
  {
    id: 'document_intelligence',
    label: 'Document Intelligence (OCR)',
    shortLabel: 'Doc AI Scan',
    category: 'ledgers',
    description: 'Scan invoices, receipts, delivery notes & bank statements into editable drafts',
  },
  {
    id: 'close',
    label: 'Period Close',
    shortLabel: 'Period Close',
    category: 'ledgers',
    description: 'Month-end close checklist & accrual provisions',
  },
  {
    id: 'inventory_valuation',
    label: 'Inventory Valuation',
    shortLabel: 'Valuation',
    category: 'operations',
    description: 'FIFO / Weighted Average stock cost & write-downs',
  },
  {
    id: 'inventory_science',
    label: 'Inventory Science',
    shortLabel: 'Inv. Science',
    category: 'operations',
    description: 'EOQ, safety stock, ROP, stockout/excess probabilities, turnover, DIO, expiry, shrinkage & draft POs',
  },
  {
    id: 'warehouse',
    label: 'Warehouse & Stocktake',
    shortLabel: 'Warehouse',
    category: 'operations',
    description: 'Inter-branch transfers & physical cycle counts',
  },
  {
    id: 'fulfillment',
    label: 'Fulfillment & Dispatch',
    shortLabel: 'Fulfillment',
    category: 'operations',
    description: 'Pick lists, pack lists, delivery notes & dispatch tracking',
  },
  {
    id: 'manufacturing',
    label: 'BOM & Production',
    shortLabel: 'BOM & Prod',
    category: 'operations',
    description: 'Bill of materials, production WIP orders & cost variances',
  },
  {
    id: 'produce',
    label: 'Groceries & Produce',
    shortLabel: 'Produce & Scale',
    category: 'operations',
    description: 'Weighing scale, per-kg pricing, grades, farm sourcing, freshness, wastage (5105) & market feed',
  },
  {
    id: 'food',
    label: 'Food & Cafe Kitchen',
    shortLabel: 'Food & Cafe',
    category: 'operations',
    description: 'Recipes (BOM), auto ingredient deduction, tables, split bills, KDS, reservations, daily menu & engineering',
  },
  {
    id: 'salon',
    label: 'Salon & Professional Services',
    shortLabel: 'Salon & Services',
    category: 'operations',
    description: 'Service catalogue, bookings, staff calendars, deposits, packages, commissions, consumables & profitability',
  },
  {
    id: 'fleet',
    label: 'Fleet, Routes & Ticketing',
    shortLabel: 'Fleet & Routes',
    category: 'operations',
    description: 'Vehicles, drivers, expiry alerts, fuel, tyres, maintenance, SACCO fares, offline seat-map ticketing & route profitability',
  },
  {
    id: 'hardware',
    label: 'Building, Hardware & Contractors',
    shortLabel: 'Hardware & BOQ',
    category: 'operations',
    description: 'Length/area/volume/weight pricing, cutting & offcuts, contractor credit, BOQs, quotes, stock holds, deliveries, supplier quotes & project margin',
  },
  {
    id: 'warranty',
    label: 'Warranty, Serials & Repairs',
    shortLabel: 'Warranty & Repairs',
    category: 'operations',
    description: 'Serial/IMEI capture, warranty registrations, accessory compatibility, repairs, refurb grading, replacements, supplier claims & provisions',
  },
  {
    id: 'apparel_fashion',
    label: 'Apparel, Fashion & Jewellery',
    shortLabel: 'Size Grid & Jewellery',
    category: 'operations',
    description: '2D Size×Colour bulk grids, style/season collections, markdown schedules, multi-location stock, precious-metal/gem specs, R2 certificates, custom orders, repairs, reservations & high-value approvals',
  },
  {
    id: 'home_kitchen_furniture',
    label: 'Home, Linen, Kitchen & Furniture',
    shortLabel: 'Home · Kitchen · Furniture',
    category: 'operations',
    description: 'Fabric roll/metre cutting & offcuts, bedding sets, custom curtain orders, kitchen sets & breakage tracking, custom furniture BOM/WIP/job costing, delivery & warranty, and profitability/variance reports',
  },
  {
    id: 'school_bookshop',
    label: 'School & Bookshop ERP',
    shortLabel: 'School & Bookshop',
    category: 'operations',
    description: 'ISBN file import catalogue (CBC levels), course & class booklists, stationery stock, publisher consignment & settlements, bulk school quotes & orders, term demand markers & edition obsolescence write-downs',
  },
  {
    id: 'events_planners',
    label: 'Events & Planners ERP',
    shortLabel: 'Events & Planners',
    category: 'operations',
    description: 'Event venues, capacity & budgets, timed ticket sale windows, deferred ticket revenue (2300), offline QR gate & guest list, sponsors, production vendors, refunds, consumer app boosts & P&L',
  },
  {
    id: 'equipment_rental',
    label: 'Tools & Equipment Rental',
    shortLabel: 'Tools & Rental',
    category: 'operations',
    description: 'Serialized tools & equipment register, hour/day/week rates, availability calendar, deposit liabilities (2310), contracts, return inspections, consumables, meter maintenance, fixed-asset depreciation & yield reports',
  },
  {
    id: 'real_estate',
    label: 'Real Estate & Property Mgmt',
    shortLabel: 'Real Estate',
    category: 'operations',
    description: 'Property & unit register, sale-only listings, tenants, leases, deposit liabilities (2310), automated rent jobs, meter utilities, service charge allocation, maintenance, arrears reminders, landlord statements & NOI/yield/tax',
  },
  {
    id: 'isp',
    label: 'ISP & Fibre Operations',
    shortLabel: 'ISP & Fibre',
    category: 'operations',
    description: 'Subscriber records, bandwidth plans, recurring & installation billing with deferred revenue schedules (2300), ONT/router serial tracking, vendor-neutral hotspot webhooks, SLA tickets, outage auto-credits & ARPU/churn/utilisation reports',
  },
  {
    id: 'energy_solar',
    label: 'Energy, Solar & Forecourt',
    shortLabel: 'Energy & Solar',
    category: 'operations',
    description: 'Solar BOM quotations, installation projects & labour WIP, equipment & warranty registers, O&M contracts, PAYG arrears/lockouts, LPG cylinder deposits (2310), fuel pump shift reconciliation, LCOE/ROI calculators & EPRA/KEBS compliance',
  },
  {
    id: 'agrovet',
    label: 'Agrovet & Farm Inputs',
    shortLabel: 'Agrovet & Farm',
    category: 'operations',
    description: 'Agricultural product catalogue with user-supplied registration/restriction flags, seed & fertiliser specs, batch & expiry tracking (1210), batch-to-customer traceability, recall customer lists & block rules, farmer harvest credit (1125) & seasonal planting demand',
  },
  {
    id: 'pharmacy',
    label: 'Pharmacy & Chemists',
    shortLabel: 'Pharmacy',
    category: 'operations',
    description: 'Medicine master, enforced FEFO batch checkout, R2 prescriptions & refills, named staff dispensing, controlled medicine register, role restrictions, CSV drug interactions, allergy warnings requiring pharmacist sign-off, cold-chain logs, recalls & licence alerts',
  },
  {
    id: 'procurement',
    label: 'Procurement & 3-Way Match',
    shortLabel: 'Procurement',
    category: 'operations',
    description: 'PRs, approval-gated POs, GRNs, 3-way matching & supplier scores',
  },
  {
    id: 'fixed_assets',
    label: 'Fixed Assets & Leases',
    shortLabel: 'Assets',
    category: 'operations',
    description: 'PPE register, depreciation schedules & leases',
  },
  {
    id: 'tax',
    label: 'Tax Registry & VAT',
    shortLabel: 'Tax & VAT',
    category: 'compliance',
    description: 'KRA VAT returns, WHT, TOT & eTIMS compliance',
  },
  {
    id: 'compliance_registry',
    label: 'Compliance & Licences',
    shortLabel: 'Compliance',
    category: 'compliance',
    description: 'Kenya regulatory rules registry, applicability engine, 11 authority packs, checklists & evidence upload',
  },
  {
    id: 'fraud_detection',
    label: 'Fraud & Anomaly Inbox',
    shortLabel: 'Fraud Inbox',
    category: 'compliance',
    description: 'Statistical & rule-based fraud detectors, ranked alert inbox, status triage & audit evidence packs',
  },
  {
    id: 'payroll',
    label: 'Payroll & HR',
    shortLabel: 'Payroll',
    category: 'compliance',
    description: 'Staff salaries, PAYE, NSSF, SHA & housing levy',
  },
  {
    id: 'budgets_capital',
    label: 'Budgets & Capital',
    shortLabel: 'Budgets',
    category: 'planning',
    description: 'Department budgets vs actuals & capex appraisal',
  },
  {
    id: 'analytics',
    label: 'Analytics & Forecasts',
    shortLabel: 'Analytics',
    category: 'planning',
    description: 'Incremental SKU/category/cash rollups, ML quantile forecasts (p10/p50/p90) & scoped API keys',
  },
  {
    id: 'risk_engine',
    label: 'Risk Engine (Mgmt Est.)',
    shortLabel: 'Risk Engine',
    category: 'planning',
    description: 'PD×LGD×EAD credit loss, CaR, solvency, RaR, supplier HHI, FX, VaR/CVaR & editable stress tests',
  },
  {
    id: 'simulation_lab',
    label: 'Simulation Lab & Digital Twin',
    shortLabel: 'Simulation Lab',
    category: 'planning',
    description: 'Seeded Monte Carlo (5,000 runs), What-If lab & configurable 7-pillar Business Digital Twin',
  },
  {
    id: 'model_governance',
    label: 'Model Governance & Explainability',
    shortLabel: 'Model Gov',
    category: 'planning',
    description: 'Provenance, confidence intervals, monthly backtesting, automatic baseline fallback & override log',
  },
  {
    id: 'projects',
    label: 'Projects & Profitability',
    shortLabel: 'Projects',
    category: 'planning',
    description: 'Project budgets, milestones, labour & material costs & margin',
  },
  {
    id: 'cost_accounting',
    label: 'Cost & Profitability',
    shortLabel: 'Costing',
    category: 'planning',
    description: 'Cost centers, SKU margins & break-even analysis',
  },
  {
    id: 'treasury_fx',
    label: 'Treasury & FX',
    shortLabel: 'Treasury',
    category: 'planning',
    description: 'Multi-currency revaluation & intercompany balances',
  },
  {
    id: 'franchise',
    label: 'Franchise & Royalties',
    shortLabel: 'Franchise',
    category: 'planning',
    description: 'Franchisor, franchisees, royalty schedules, invoices & consolidated reports',
  },
  {
    id: 'document_vault',
    label: 'Contract & Expiry Vault',
    shortLabel: 'Contract Vault',
    category: 'compliance',
    description: 'Encrypted document & contract vault with expiry reminders',
  },
  {
    id: 'workflows',
    label: 'Workflows & Escalation',
    shortLabel: 'Workflows',
    category: 'compliance',
    description: 'Table-driven multi-step approval workflows & SLA escalations',
  },
];

const ERP_WIDGET_CATALOG: ReadonlyArray<{
  id: ErpWidgetId;
  label: string;
  description: string;
  tier: 'starter' | 'growth' | 'enterprise';
}> = [
  { id: 'snapshot', label: 'Executive Snapshot', description: '7-day revenue, profit, cash flow & net worth', tier: 'starter' },
  { id: 'kra_tax_jar', label: 'KRA Tax Jar', description: 'Output VAT, input VAT & monthly tax due', tier: 'growth' },
  { id: 'vertical_kpis', label: 'Industry KPIs', description: 'Sector metrics tailored to your shop type', tier: 'growth' },
  { id: 'statements', label: 'Financial Statements', description: 'P&L, Balance Sheet, Cash Flow & Trial Balance', tier: 'growth' },
  { id: 'mpesa_recon', label: 'M-Pesa CSV Reconciler', description: 'Compare Till/Paybill CSV against POS sales', tier: 'growth' },
  { id: 'cash_runway', label: '90-Day Cash Runway', description: 'Cash forecast, sensitivity slider & loan dossier', tier: 'enterprise' },
  { id: 'ecl_aging', label: 'Credit Loss Aging', description: 'Customer credit loss buckets & net receivables', tier: 'enterprise' },
  { id: 'fixed_assets', label: 'Fixed Asset Register', description: 'Equipment cost, depreciation & book value', tier: 'enterprise' },
  { id: 'coa', label: 'Chart of Accounts', description: 'Ledger accounts, hierarchy & system roles', tier: 'starter' },
  { id: 'storefront_roi', label: 'Mall Storefront & Affiliate ROI', description: 'Store link, local delivery & promo attribution', tier: 'starter' },
];

const ERP_ROLE_PRESETS: Record<
  ErpRoleView,
  {
    label: string;
    shortLabel: string;
    defaultTab: ErpWorkspaceTab;
    defaultWidgets: ErpWidgetId[];
  }
> = {
  owner: {
    label: 'Owner / Executive',
    shortLabel: 'Owner',
    defaultTab: 'statements',
    defaultWidgets: ['snapshot', 'kra_tax_jar', 'statements', 'cash_runway', 'storefront_roi'],
  },
  accountant: {
    label: 'Accountant & Tax',
    shortLabel: 'Accountant',
    defaultTab: 'statements',
    defaultWidgets: ['snapshot', 'kra_tax_jar', 'statements', 'mpesa_recon', 'ecl_aging', 'fixed_assets', 'coa'],
  },
  inventory: {
    label: 'Store & Inventory',
    shortLabel: 'Inventory',
    defaultTab: 'inventory_valuation',
    defaultWidgets: ['snapshot', 'vertical_kpis', 'fixed_assets'],
  },
  sales: {
    label: 'Sales & POS',
    shortLabel: 'Sales',
    defaultTab: 'receivables',
    defaultWidgets: ['snapshot', 'mpesa_recon', 'storefront_roi'],
  },
  auditor: {
    label: 'Auditor (Read-Only)',
    shortLabel: 'Auditor',
    defaultTab: 'statements',
    defaultWidgets: ['snapshot', 'kra_tax_jar', 'statements', 'ecl_aging', 'coa'],
  },
};

const VALID_WIDGET_IDS = new Set<ErpWidgetId>(ERP_WIDGET_CATALOG.map((w) => w.id));

function loadStoredRoleView(businessUid: string, isReadOnlyRole: boolean): ErpRoleView {
  if (isReadOnlyRole) return 'auditor';
  try {
    const raw = localStorage.getItem(`maze_erp_role_${businessUid}`);
    if (raw && raw in ERP_ROLE_PRESETS) {
      return raw as ErpRoleView;
    }
  } catch {
    // ignore storage errors
  }
  return 'owner';
}

function loadStoredWidgets(businessUid: string, role: ErpRoleView): ErpWidgetId[] {
  try {
    const raw = localStorage.getItem(`maze_erp_widgets_${businessUid}_${role}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const clean = parsed.filter((id): id is ErpWidgetId => VALID_WIDGET_IDS.has(id));
        if (clean.length > 0) return clean;
      }
    }
  } catch {
    // ignore storage errors
  }
  return [...ERP_ROLE_PRESETS[role].defaultWidgets];
}

const CURRENCIES: ErpCurrencyCode[] = ['KES', 'USD', 'EUR', 'UGX', 'TZS'];

function fmtMoneyCur(amountKes: number, currency: ErpCurrencyCode): string {
  const rate = DEFAULT_FX_RATES_TO_KES[currency] || 1;
  const converted = rate > 0 ? Number(amountKes || 0) / rate : Number(amountKes || 0);
  return `${currency} ${converted.toLocaleString(undefined, {
    minimumFractionDigits: currency === 'KES' ? 0 : 2,
    maximumFractionDigits: currency === 'KES' ? 0 : 2,
  })}`;
}

export const BusinessErpPanel: React.FC<BusinessErpPanelProps> = ({
  sessionToken,
  businessUid,
  shopName,
  kraPin,
  county,
  town,
  businessType,
  sales,
  skus = [],
  profile,
  isStoreApp,
  isReadOnlyRole = false,
  actorRole = 'owner',
  staffHeaders,
  mediaStorageMode = 'd1_inline_webp',
  requestedHardwareLink = null,
  requestedVerticalLink = null,
  requestedComplianceLink = null,
  onUpdateProfile,
  onNotify,
  onOpenUpgradeTab,
}) => {
  const [roleView, setRoleView] = useState<ErpRoleView>(() =>
    loadStoredRoleView(businessUid, isReadOnlyRole)
  );
  const [visibleWidgets, setVisibleWidgets] = useState<ErpWidgetId[]>(() =>
    loadStoredWidgets(businessUid, loadStoredRoleView(businessUid, isReadOnlyRole))
  );
  const [modulesDrawerOpen, setModulesDrawerOpen] = useState(false);
  const [widgetsDrawerOpen, setWidgetsDrawerOpen] = useState(false);
  const [moduleFilterQuery, setModuleFilterQuery] = useState('');

  const [periodYm, setPeriodYm] = useState<string>(() => periodYmFromDate());
  const [currency, setCurrency] = useState<ErpCurrencyCode>('KES');
  const normalizedVertical = useMemo(
    () => normalizeBusinessVerticalId(businessType),
    [businessType]
  );
  const verticalBlueprint = useMemo(
    () => getVerticalBlueprint(normalizedVertical),
    [normalizedVertical]
  );
  const [workspaceTab, setWorkspaceTab] = useState<ErpWorkspaceTab>(() =>
    requestedComplianceLink
      ? 'compliance_registry'
      : requestedVerticalLink
        ? requestedVerticalLink.erpTab
        : requestedHardwareLink
          ? 'hardware'
          : ERP_ROLE_PRESETS[loadStoredRoleView(businessUid, isReadOnlyRole)].defaultTab
  );
  const [hardwareSubTabReq, setHardwareSubTabReq] = useState<{
    subTab: HardwareSubTab | null;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'hardware'
        ? (requestedVerticalLink.subTab as HardwareSubTab | undefined) || null
        : requestedHardwareLink?.subTab || null,
    nonce: requestedVerticalLink?.nonce || requestedHardwareLink?.nonce || 0,
  }));
  const [apparelSubTabReq, setApparelSubTabReq] = useState<{
    subTab: ApparelConsoleSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'apparel_fashion'
        ? (requestedVerticalLink.subTab as ApparelConsoleSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [fleetSubTabReq, setFleetSubTabReq] = useState<{
    subTab: FleetSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'fleet'
        ? (requestedVerticalLink.subTab as FleetSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [hlkfSubTabReq, setHlkfSubTabReq] = useState<{
    subTab: HlkfSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'home_kitchen_furniture'
        ? (requestedVerticalLink.subTab as HlkfSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [schoolBookshopSubTabReq, setSchoolBookshopSubTabReq] = useState<{
    subTab: SchoolBookshopSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'school_bookshop'
        ? (requestedVerticalLink.subTab as SchoolBookshopSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [eventsPlannersSubTabReq, setEventsPlannersSubTabReq] = useState<{
    subTab: EventsErpSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'events_planners'
        ? (requestedVerticalLink.subTab as EventsErpSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [equipmentRentalSubTabReq, setEquipmentRentalSubTabReq] = useState<{
    subTab: EquipmentRentalSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'equipment_rental'
        ? (requestedVerticalLink.subTab as EquipmentRentalSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [realEstateSubTabReq, setRealEstateSubTabReq] = useState<{
    subTab: RealEstateSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'real_estate'
        ? (requestedVerticalLink.subTab as RealEstateSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [ispSubTabReq, setIspSubTabReq] = useState<{
    subTab: IspConsoleSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'isp'
        ? (requestedVerticalLink.subTab as IspConsoleSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [energySolarSubTabReq, setEnergySolarSubTabReq] = useState<{
    subTab: EnergySolarSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'energy_solar'
        ? (requestedVerticalLink.subTab as EnergySolarSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [agrovetSubTabReq, setAgrovetSubTabReq] = useState<{
    subTab: AgrovetSubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'agrovet'
        ? (requestedVerticalLink.subTab as AgrovetSubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [pharmacySubTabReq, setPharmacySubTabReq] = useState<{
    subTab: PharmacySubTab | undefined;
    nonce: number;
  }>(() => ({
    subTab:
      requestedVerticalLink?.erpTab === 'pharmacy'
        ? (requestedVerticalLink.subTab as PharmacySubTab | undefined)
        : undefined,
    nonce: requestedVerticalLink?.nonce || 0,
  }));
  const [statementTab, setStatementTab] = useState<StatementTab>('pnl');

  useEffect(() => {
    if (requestedHardwareLink?.nonce) {
      setWorkspaceTab('hardware');
      setHardwareSubTabReq({
        subTab: requestedHardwareLink.subTab || null,
        nonce: requestedHardwareLink.nonce,
      });
    }
  }, [requestedHardwareLink]);

  useEffect(() => {
    if (requestedComplianceLink?.nonce) {
      setWorkspaceTab('compliance_registry');
    }
  }, [requestedComplianceLink]);

  useEffect(() => {
    if (!requestedVerticalLink?.nonce) return;
    setWorkspaceTab(requestedVerticalLink.erpTab);
    if (requestedVerticalLink.erpTab === 'hardware') {
      setHardwareSubTabReq({
        subTab: (requestedVerticalLink.subTab as HardwareSubTab | undefined) || null,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'apparel_fashion') {
      setApparelSubTabReq({
        subTab: requestedVerticalLink.subTab as ApparelConsoleSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'fleet') {
      setFleetSubTabReq({
        subTab: requestedVerticalLink.subTab as FleetSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'home_kitchen_furniture') {
      setHlkfSubTabReq({
        subTab: requestedVerticalLink.subTab as HlkfSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'school_bookshop') {
      setSchoolBookshopSubTabReq({
        subTab: requestedVerticalLink.subTab as SchoolBookshopSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'events_planners') {
      setEventsPlannersSubTabReq({
        subTab: requestedVerticalLink.subTab as EventsErpSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'equipment_rental') {
      setEquipmentRentalSubTabReq({
        subTab: requestedVerticalLink.subTab as EquipmentRentalSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'real_estate') {
      setRealEstateSubTabReq({
        subTab: requestedVerticalLink.subTab as RealEstateSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'isp') {
      setIspSubTabReq({
        subTab: requestedVerticalLink.subTab as IspConsoleSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'energy_solar') {
      setEnergySolarSubTabReq({
        subTab: requestedVerticalLink.subTab as EnergySolarSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'agrovet') {
      setAgrovetSubTabReq({
        subTab: requestedVerticalLink.subTab as AgrovetSubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    } else if (requestedVerticalLink.erpTab === 'pharmacy') {
      setPharmacySubTabReq({
        subTab: requestedVerticalLink.subTab as PharmacySubTab | undefined,
        nonce: requestedVerticalLink.nonce,
      });
    }
  }, [requestedVerticalLink]);

  const activeModuleMeta = useMemo(
    () => WORKSPACE_TABS.find((t) => t.id === workspaceTab) || WORKSPACE_TABS[0],
    [workspaceTab]
  );
  const [activeCategory, setActiveCategory] = useState<ErpCategoryId>(
    () => activeModuleMeta.category
  );
  const [collapsedCategories, setCollapsedCategories] = useState<Partial<Record<ErpCategoryId, boolean>>>({});

  useEffect(() => {
    setActiveCategory(activeModuleMeta.category);
  }, [activeModuleMeta.category]);

  const selectWorkspaceModule = useCallback(
    (nextTab: ErpWorkspaceTab, categoryOverride?: ErpCategoryId) => {
      const mod = WORKSPACE_TABS.find((t) => t.id === nextTab);
      const targetCategory = categoryOverride || mod?.category;
      if (targetCategory) {
        setActiveCategory(targetCategory);
        setCollapsedCategories((current) => ({ ...current, [targetCategory]: false }));
      }
      setWorkspaceTab(nextTab);
      scrollToTarget('erp-workspace-stage');
    },
    []
  );

  const handleChangeRoleView = (nextRole: ErpRoleView) => {
    setRoleView(nextRole);
    try {
      localStorage.setItem(`maze_erp_role_${businessUid}`, nextRole);
    } catch {
      // ignore
    }
    const nextWidgets = loadStoredWidgets(businessUid, nextRole);
    setVisibleWidgets(nextWidgets);
    setWorkspaceTab(ERP_ROLE_PRESETS[nextRole].defaultTab);
    scrollToTarget('erp-workspace-stage');
  };

  const toggleWidget = (widgetId: ErpWidgetId) => {
    setVisibleWidgets((prev) => {
      const exists = prev.includes(widgetId);
      const next = exists ? prev.filter((id) => id !== widgetId) : [...prev, widgetId];
      try {
        localStorage.setItem(`maze_erp_widgets_${businessUid}_${roleView}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const applyWidgetPreset = (next: ErpWidgetId[]) => {
    setVisibleWidgets(next);
    try {
      localStorage.setItem(`maze_erp_widgets_${businessUid}_${roleView}`, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const isWidgetVisible = (id: ErpWidgetId) => visibleWidgets.includes(id);

  const [erp, setErp] = useState<BusinessErpSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cachedLabel, setCachedLabel] = useState('');

  // Client M-Pesa CSV Reconciliation
  const [csvResult, setCsvResult] = useState<{
    rows: MpesaCsvRow[];
    matched_count: number;
    unmatched_count: number;
    discrepancy_count: number;
    total_paid_in_kes: number;
    total_withdrawn_kes: number;
  } | null>(null);

  // Runway stress-test slider (%)
  const [stressInflowPct, setStressInflowPct] = useState(0);

  // Manual / Payroll / FX Journal Modal
  const [journalModalOpen, setJournalModalOpen] = useState(false);
  const [jDate, setJDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [jSource, setJSource] = useState<'MANUAL' | 'PAYROLL' | 'EXPENSE' | 'FX_REVAL'>('MANUAL');
  const [jMemo, setJMemo] = useState('');
  const [jCurrency, setJCurrency] = useState<ErpCurrencyCode>('KES');
  const [jLines, setJLines] = useState<Array<{ account_code: string; debit: string; credit: string; memo: string }>>([
    { account_code: '5230', debit: '', credit: '', memo: '' },
    { account_code: '1010', debit: '', credit: '', memo: '' },
  ]);
  const [jSaving, setJSaving] = useState(false);

  // Fixed Asset Modal
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [aName, setAName] = useState('');
  const [aCategory, setACategory] = useState('Equipment & Machinery');
  const [aDate, setADate] = useState(() => new Date().toISOString().slice(0, 10));
  const [aCost, setACost] = useState('');
  const [aSalvage, setASalvage] = useState('0');
  const [aMonths, setAMonths] = useState('48');
  const [aFunding, setAFunding] = useState<'1010' | '1030' | '3010'>('1030');
  const [aSaving, setASaving] = useState(false);
  const [depBusy, setDepBusy] = useState(false);

  // Affiliate & Storefront Profile
  const [roi, setRoi] = useState<BusinessAffiliateRoiResponse | null>(null);
  const [affOptIn, setAffOptIn] = useState(Boolean(profile.affiliate_opt_in));
  const [affRate, setAffRate] = useState(String(profile.affiliate_commission_rate ?? 5));
  const [storeSlug, setStoreSlug] = useState(
    profile.store_slug || normalizeStoreSlug(profile.shop_name || shopName, businessUid)
  );
  const [localDelivery, setLocalDelivery] = useState(Boolean(profile.local_delivery_enabled));
  const [deliveryFee, setDeliveryFee] = useState(String(profile.local_delivery_fee_kes ?? 150));
  const [bannerUrl, setBannerUrl] = useState(profile.banner_image_url || '');
  const [affSaving, setAffSaving] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);

  useEffect(() => {
    setAffOptIn(Boolean(profile.affiliate_opt_in));
    setAffRate(String(profile.affiliate_commission_rate ?? 5));
    setStoreSlug(
      profile.store_slug || normalizeStoreSlug(profile.shop_name || shopName, businessUid)
    );
    setLocalDelivery(Boolean(profile.local_delivery_enabled));
    setDeliveryFee(String(profile.local_delivery_fee_kes ?? 150));
    setBannerUrl(profile.banner_image_url || '');
  }, [profile, shopName, businessUid]);

  const loadErp = useCallback(
    async (forceNetwork = false) => {
      setLoading(true);
      setError('');
      setCachedLabel('');
      try {
        const currentYm = periodYmFromDate();
        if (!forceNetwork && periodYm < currentYm) {
          const cached = await loadClosedErpPeriodCache<BusinessErpSummaryResponse>(
            businessUid,
            periodYm
          );
          if (cached?.isClosed && cached.payload) {
            setErp(cached.payload);
            setCachedLabel(`Closed period cached offline (${cached.cachedAt.slice(0, 10)})`);
            setLoading(false);
            return;
          }
        }
        const data = await api.getBusinessErpSummary(sessionToken, periodYm);
        setErp(data);
        await saveClosedErpPeriodCache(businessUid, periodYm, data).catch(() => undefined);
      } catch (err) {
        const cached = await loadClosedErpPeriodCache<BusinessErpSummaryResponse>(
          businessUid,
          periodYm
        );
        if (cached?.payload) {
          setErp(cached.payload);
          setCachedLabel('Loaded from IndexedDB offline cache');
        } else {
          setError(err instanceof Error ? err.message : 'Unable to load ERP statements.');
        }
      } finally {
        setLoading(false);
      }
    },
    [businessUid, periodYm, sessionToken]
  );

  const loadAffiliateRoi = useCallback(async () => {
    try {
      const res = await api.getBusinessAffiliateRoi(sessionToken);
      setRoi(res);
    } catch {
      // Optional non-blocking section
    }
  }, [sessionToken]);

  useEffect(() => {
    void loadErp(false);
    void loadAffiliateRoi();
  }, [loadErp, loadAffiliateRoi]);

  const handleMpesaCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = parseAndReconcileMpesaCsv(text, sales);
      setCsvResult(result);
      onNotify(
        `Reconciled ${result.rows.length} M-Pesa statement rows (${result.matched_count} matched)`,
        'ok'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not parse M-Pesa CSV', 'err');
    } finally {
      e.target.value = '';
    }
  };

  const journalTotals = useMemo(() => {
    const dr = jLines.reduce((s, l) => s + Math.max(0, Number(l.debit || 0)), 0);
    const cr = jLines.reduce((s, l) => s + Math.max(0, Number(l.credit || 0)), 0);
    const fx = DEFAULT_FX_RATES_TO_KES[jCurrency] || 1;
    return {
      debit: Math.round(dr * 100) / 100,
      credit: Math.round(cr * 100) / 100,
      balanced: dr > 0 && Math.abs(dr - cr) <= 0.05,
      fxRate: fx,
    };
  }, [jLines, jCurrency]);

  const handleSubmitJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    if (!journalTotals.balanced) {
      onNotify('Debits must equal Credits before posting a journal entry.', 'err');
      return;
    }
    setJSaving(true);
    try {
      const lines: JournalLineInput[] = jLines
        .filter((l) => Number(l.debit || 0) > 0 || Number(l.credit || 0) > 0)
        .map((l) => ({
          account_code: l.account_code,
          debit_kes: Math.round(Math.max(0, Number(l.debit || 0)) * journalTotals.fxRate * 100) / 100,
          credit_kes: Math.round(Math.max(0, Number(l.credit || 0)) * journalTotals.fxRate * 100) / 100,
          ...(l.memo.trim() ? { line_memo: l.memo.trim() } : {}),
        }));
      await api.postManualErpJournal(sessionToken, {
        entry_date: jDate,
        source_type: jSource as Extract<ErpJournalSourceType, 'MANUAL' | 'PAYROLL' | 'EXPENSE' | 'FX_REVAL'>,
        memo: jMemo.trim() || `${jSource} adjustment`,
        currency: jCurrency,
        fx_rate: journalTotals.fxRate,
        lines,
      });
      setJournalModalOpen(false);
      setJMemo('');
      onNotify('Balanced journal entry posted to ledger', 'ok');
      await loadErp(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to post journal entry', 'err');
    } finally {
      setJSaving(false);
    }
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setASaving(true);
    try {
      await api.createFixedAsset(sessionToken, {
        name: aName.trim(),
        asset_category: aCategory,
        purchase_date: aDate,
        cost_kes: Math.max(1, Number(aCost || 0)),
        salvage_value_kes: Math.max(0, Number(aSalvage || 0)),
        useful_life_months: Math.max(1, Math.round(Number(aMonths || 48))),
        funding_account: aFunding,
      });
      setAssetModalOpen(false);
      setAName('');
      setACost('');
      onNotify('Fixed asset capitalized onto Balance Sheet', 'ok');
      await loadErp(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save fixed asset', 'err');
    } finally {
      setASaving(false);
    }
  };

  const handleRunDepreciation = async () => {
    if (isReadOnlyRole) return;
    setDepBusy(true);
    try {
      const res = await api.runMonthlyDepreciation(sessionToken, periodYm);
      onNotify(
        res.posted_count > 0
          ? `Posted depreciation for ${res.posted_count} asset(s): ${fmtMoneyCur(res.total_depreciation_kes, currency)}`
          : 'All eligible assets are already depreciated for this period',
        'ok'
      );
      await loadErp(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Depreciation run failed', 'err');
    } finally {
      setDepBusy(false);
    }
  };

  const [bannerCameraOpen, setBannerCameraOpen] = useState(false);

  const uploadStoreBannerFile = async (file: File) => {
    try {
      const compressed = await compressMediaForStorageMode(file, 'banner', mediaStorageMode);
      const shortHash = (compressed.sha256 || '').slice(0, 12);
      const canonId = shortHash
        ? `store_banner_${businessUid}_${shortHash}`.slice(0, 80)
        : `store_banner_${businessUid}_${Date.now().toString(36)}`.slice(0, 80);
      let finalUrl = compressed.dataUrl;
      try {
        const uploaded = await api.uploadMedia(sessionToken, {
          kind: 'banner',
          data_url: compressed.dataUrl,
          canonical_id: canonId,
          width: compressed.width,
          height: compressed.height,
        });
        if (uploaded?.url) finalUrl = uploaded.url;
      } catch {
        if (finalUrl.length > MAX_PRODUCT_PHOTO_DATA_URL_CHARS) {
          const compact = await compressProductPhotoHd(file, { maxEdge: 600 });
          finalUrl = compact.dataUrl;
        }
      }
      setBannerUrl(finalUrl);
      onNotify(
        `Store banner compressed (${Math.max(1, Math.round(compressed.bytes / 1024))} KB) — click Save Settings`,
        'ok'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Banner upload failed', 'err');
    }
  };

  const handleUploadStoreBanner = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await uploadStoreBannerFile(file);
  };

  const handleSaveAffiliateStorefront = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setAffSaving(true);
    try {
      const cleanSlug = normalizeStoreSlug(storeSlug, shopName, businessUid);
      await onUpdateProfile({
        affiliate_opt_in: affOptIn,
        affiliate_commission_rate: Math.max(0, Math.min(35, Number(affRate || 5))),
        store_slug: cleanSlug,
        local_delivery_enabled: localDelivery,
        local_delivery_fee_kes: Math.max(0, Number(deliveryFee || 0)),
        banner_image_url: bannerUrl.trim(),
      });
      setStoreSlug(cleanSlug);
      onNotify('Storefront & Affiliate settings saved', 'ok');
      await loadAffiliateRoi();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update settings', 'err');
    } finally {
      setAffSaving(false);
    }
  };

  const projectedRunway = useMemo(() => {
    if (!erp) return null;
    const adjInflow = Math.max(
      0,
      erp.runway_90d.avg_daily_inflow_kes * (1 + stressInflowPct / 100)
    );
    return computeCashRunwayForecast({
      startingCashKes: erp.runway_90d.starting_cash_kes,
      avgDailyRevenueKes: adjInflow,
      avgDailyOutflowKes: erp.runway_90d.avg_daily_outflow_kes,
      monthlyBreakEvenTargetKes: erp.starter_taste.monthly_break_even_revenue_kes,
    });
  }, [erp, stressInflowPct]);

  const runwayChartPoints = useMemo(() => {
    if (!projectedRunway?.series.length) return '';
    const vals = projectedRunway.series.map((d) => d.projected_cash_kes);
    const min = Math.min(0, ...vals);
    const max = Math.max(100, ...vals);
    const span = Math.max(1, max - min);
    return projectedRunway.series
      .map((d, idx) => {
        const x = (idx / Math.max(1, projectedRunway.series.length - 1)) * 560;
        const y = 110 - ((d.projected_cash_kes - min) / span) * 95;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [projectedRunway]);

  const calcDate = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const erpGovernedFigures = useMemo<UpsertFigureProvenanceInput[]>(() => {
    if (!erp) return [];
    const winStart = `${periodYm}-01`;
    const items: UpsertFigureProvenanceInput[] = [
      {
        figure_key: `erp_7d_revenue_${periodYm}`,
        figure_label: '7-Day Rolling Revenue',
        domain: 'forecast',
        branch_id: '__consolidated__',
        point_value_text: fmtMoneyCur(erp.starter_taste.rolling_7d_revenue_kes, currency),
        point_value_minor: Math.round(erp.starter_taste.rolling_7d_revenue_kes * 100),
        unit: currency,
        data_provenance: { sources: ['erp_journals', 'sales'], period_ym: periodYm },
        model_id: 'rolling_ledger_summary_v1',
        model_version: 'erp_summary_v1',
        baseline_model_id: 'rolling_7d_sales_baseline_v1',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { gross_margin_pct: erp.starter_taste.monthly_gross_margin_pct },
        known_limitations: ['Aggregates posted ledger sales over the trailing 7 days.'],
        inputs: [
          {
            name: '7-Day COGS & Opex',
            value_text: fmtMoneyCur(erp.starter_taste.rolling_7d_cogs_and_expenses_kes, currency),
            role: 'cost',
          },
        ],
      },
      {
        figure_key: `erp_7d_net_profit_${periodYm}`,
        figure_label: '7-Day Rolling Net Profit',
        domain: 'forecast',
        branch_id: '__consolidated__',
        point_value_text: fmtMoneyCur(erp.starter_taste.rolling_7d_net_profit_kes, currency),
        point_value_minor: Math.round(erp.starter_taste.rolling_7d_net_profit_kes * 100),
        unit: currency,
        data_provenance: { sources: ['erp_journals', 'sales', 'expenses'], period_ym: periodYm },
        model_id: 'rolling_ledger_summary_v1',
        model_version: 'erp_summary_v1',
        baseline_model_id: 'rolling_7d_sales_baseline_v1',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { gross_margin_pct: erp.starter_taste.monthly_gross_margin_pct },
        known_limitations: ['Excludes unposted draft accruals not yet journaled.'],
        inputs: [
          { name: '7-Day Revenue', value_text: fmtMoneyCur(erp.starter_taste.rolling_7d_revenue_kes, currency), role: 'revenue' },
          { name: 'Monthly Gross Margin', value_text: `${erp.starter_taste.monthly_gross_margin_pct}%`, role: 'margin' },
        ],
      },
      {
        figure_key: `erp_7d_cash_flow_${periodYm}`,
        figure_label: '7-Day Net Cash Flow',
        domain: 'cash_flow',
        branch_id: '__consolidated__',
        point_value_text: fmtMoneyCur(erp.starter_taste.rolling_7d_net_cash_flow_kes, currency),
        point_value_minor: Math.round(erp.starter_taste.rolling_7d_net_cash_flow_kes * 100),
        unit: currency,
        data_provenance: { sources: ['erp_journals', 'mpesa_reconciliation'], period_ym: periodYm },
        model_id: 'rolling_ledger_summary_v1',
        model_version: 'erp_summary_v1',
        baseline_model_id: 'linear_net_burn_runway_v1',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { period_ym: periodYm },
        known_limitations: ['Derived from posted cash, till & bank account movements.'],
        inputs: [
          { name: 'Cash In', value_text: fmtMoneyCur(erp.starter_taste.rolling_7d_cash_in_kes, currency), role: 'inflow' },
          { name: 'Cash Out', value_text: fmtMoneyCur(erp.starter_taste.rolling_7d_cash_out_kes, currency), role: 'outflow' },
        ],
      },
      {
        figure_key: `erp_live_net_worth_${periodYm}`,
        figure_label: 'Live Net Worth (Equity)',
        domain: 'business_health',
        branch_id: '__consolidated__',
        point_value_text: fmtMoneyCur(erp.starter_taste.live_net_worth_kes, currency),
        point_value_minor: Math.round(erp.starter_taste.live_net_worth_kes * 100),
        unit: currency,
        data_provenance: { sources: ['erp_journals', 'balance_sheet'], period_ym: periodYm },
        model_id: 'double_entry_trial_balance_v1',
        model_version: 'erp_summary_v1',
        baseline_model_id: 'double_entry_trial_balance_v1',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { break_even_progress_pct: erp.starter_taste.monthly_break_even_progress_pct },
        known_limitations: ['Reflects double-entry asset minus liability balances as of today.'],
        inputs: [
          { name: 'Break-Even Progress', value_text: `${erp.starter_taste.monthly_break_even_progress_pct}%`, role: 'progress' },
        ],
      },
      {
        figure_key: `erp_ecl_aging_net_${periodYm}`,
        figure_label: 'Net Realizable Receivables (ECL Aging)',
        domain: 'risk',
        branch_id: '__consolidated__',
        point_value_text: fmtMoneyCur(erp.ecl_aging.total_net_kes, currency),
        point_value_minor: Math.round(erp.ecl_aging.total_net_kes * 100),
        unit: currency,
        data_provenance: { sources: ['customer_credit_ledger', 'erp_ecl_buckets'], period_ym: periodYm },
        model_id: 'ifrs9_aging_ecl_v1',
        model_version: 'erp_ecl_v1',
        baseline_model_id: 'flat_writeoff_baseline_v1',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { bucket_count: erp.ecl_aging.buckets.length },
        known_limitations: ['Provision matrix uses ageing bucket rates applied to open credit invoices.'],
        inputs: erp.ecl_aging.buckets.map((b) => ({
          name: `${b.bucket}d (${b.ecl_rate_pct}%)`,
          value_text: `Gross ${fmtMoneyCur(b.gross_receivable_kes, currency)} · ECL ${fmtMoneyCur(b.ecl_allowance_kes, currency)}`,
          role: 'bucket',
        })),
      },
    ];
    if (projectedRunway) {
      items.push({
        figure_key: `erp_cash_runway_90d_${periodYm}`,
        figure_label: '90-Day Cash Runway Projection',
        domain: 'cash_flow',
        branch_id: '__consolidated__',
        point_value_text:
          projectedRunway.runway_days === null
            ? 'Cash-flow positive'
            : `${projectedRunway.runway_days} days`,
        unit: 'days',
        data_provenance: {
          sources: ['erp_journals', 'cash_runway_forecast'],
          period_ym: periodYm,
          stress_inflow_pct: stressInflowPct,
        },
        model_id: 'linear_net_burn_runway_v1',
        model_version: 'erp_runway_v1',
        baseline_model_id: 'linear_net_burn_runway_v1',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { stress_inflow_pct: stressInflowPct },
        known_limitations: ['Deterministic linear trajectory adjusted by interactive revenue sensitivity slider.'],
        inputs: [
          { name: 'Starting Cash', value_text: fmtMoneyCur(projectedRunway.starting_cash_kes, currency), role: 'initial_cash' },
          { name: 'Avg Daily Inflow', value_text: fmtMoneyCur(projectedRunway.avg_daily_inflow_kes, currency), role: 'inflow' },
          { name: 'Avg Daily Outflow', value_text: fmtMoneyCur(projectedRunway.avg_daily_outflow_kes, currency), role: 'outflow' },
        ],
      });
    }
    return items;
  }, [calcDate, currency, erp, periodYm, projectedRunway, stressInflowPct]);

  const { openAbout, drawerProps } = useGovernedFigures(
    { sessionToken, businessUid, staffHeaders, isReadOnlyRole, onNotify },
    erpGovernedFigures
  );

  const accessLevel = erp?.access_level || 'preview';
  const showGrowthFeatures =
    accessLevel === 'growth_statements' || accessLevel === 'enterprise_actuarial';
  const showEnterpriseFeatures = accessLevel === 'enterprise_actuarial';
  const storeShareUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/store/${storeSlug}` : `/store/${storeSlug}`;

  const categoryModules = useMemo(() => {
    const filtered = WORKSPACE_TABS.filter((t) => t.category === activeCategory);
    const preferred = verticalBlueprint.primaryErpTab;
    return [...filtered].sort((a, b) => (a.id === preferred ? -1 : b.id === preferred ? 1 : 0));
  }, [activeCategory, verticalBlueprint.primaryErpTab]);

  const CORE_OPERATIONS_MOBILE_IDS = useMemo(
    () =>
      new Set<ErpWorkspaceTab>([
        verticalBlueprint.primaryErpTab as ErpWorkspaceTab,
        workspaceTab,
        'inventory_valuation',
        'warehouse',
        'fulfillment',
        'procurement',
        'fixed_assets',
      ]),
    [verticalBlueprint.primaryErpTab, workspaceTab]
  );

  const mobileCategoryModules = useMemo(() => {
    if (activeCategory !== 'operations') return categoryModules;
    return categoryModules.filter((m) => CORE_OPERATIONS_MOBILE_IDS.has(m.id));
  }, [activeCategory, categoryModules, CORE_OPERATIONS_MOBILE_IDS]);

  const hiddenOperationsCount =
    activeCategory === 'operations'
      ? Math.max(0, categoryModules.length - mobileCategoryModules.length)
      : 0;

  const filteredDrawerModules = useMemo(() => {
    const q = moduleFilterQuery.trim().toLowerCase();
    if (!q) return WORKSPACE_TABS;
    return WORKSPACE_TABS.filter(
      (m) =>
        m.label.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
    );
  }, [moduleFilterQuery]);

  return (
    <div className="max-w-[1400px] w-full mx-auto space-y-4 sm:space-y-5">
      {/* ERP Workspace Toolbar */}
      <div className="relative z-10 rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5 sm:p-4 space-y-3 shadow-xs">
        {/* Title, Breadcrumb & Period Controls */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-[5px] bg-[#0F5132]/10 text-[#0F5132] text-[10px] font-bold uppercase tracking-wider">
                ERP
              </span>
              <h2 className="text-base sm:text-lg font-bold tracking-tight text-[#0F172A] truncate">
                {activeModuleMeta.label}
              </h2>
              {isReadOnlyRole && (
                <span className="px-2 py-0.5 rounded-[4px] bg-[#F1F5F9] border border-[#E2E8F0] text-[10px] font-semibold text-[#64748B]">
                  Read-Only
                </span>
              )}
              {cachedLabel && (
                <span className="px-2 py-0.5 rounded-[4px] bg-[#FFF7ED] border border-[#FED7AA] text-[10px] font-semibold text-[#C2410C]">
                  Offline Cache
                </span>
              )}
            </div>
            <p className="text-xs text-[#64748B] truncate mt-0.5">
              Accounting &amp; Operations · {ERP_CATEGORIES.find((c) => c.id === activeCategory)?.label || 'Workspace'} · {ERP_ROLE_PRESETS[roleView].label}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
            <input
              type="month"
              aria-label="Accounting Period"
              value={periodYm}
              onChange={(e) => setPeriodYm(e.target.value)}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#E2E8F0] text-xs font-sans font-semibold bg-[#F8FAFC] text-[#0F172A] min-h-[38px] min-w-[176px] sm:min-w-[162px] flex-1 sm:flex-initial focus:outline-none focus:border-[#0F5132]"
            />
            <select
              aria-label="Display Currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as ErpCurrencyCode)}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#E2E8F0] text-xs font-bold bg-[#F8FAFC] text-[#0F172A] min-h-[38px] shrink-0"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadErp(true)}
              aria-label="Refresh ERP"
              className="px-3 py-1.5 rounded-[7px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] inline-flex items-center gap-1.5 min-h-[38px] whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            {showGrowthFeatures && !isReadOnlyRole && (
              <button
                type="button"
                onClick={() => setJournalModalOpen(true)}
                className="px-3.5 py-1.5 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold inline-flex items-center gap-1.5 min-h-[38px] shadow-xs whitespace-nowrap shrink-0 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Journal
              </button>
            )}
          </div>
        </div>

        {/* Always-Visible Role Filter + Mobile Drawer Trigger & Category Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#E2E8F0]">
          <div className="flex flex-wrap items-center gap-2 min-w-0 w-full sm:w-auto">
            <select
              aria-label="ERP Role View"
              value={roleView}
              disabled={isReadOnlyRole}
              onChange={(e) => handleChangeRoleView(e.target.value as ErpRoleView)}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] min-h-[38px] min-w-[130px] max-w-full sm:max-w-[190px] flex-1 sm:flex-initial truncate disabled:opacity-75"
            >
              {Object.entries(ERP_ROLE_PRESETS).map(([key, preset]) => (
                <option key={key} value={key}>
                  Role: {preset.shortLabel}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setModulesDrawerOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] min-h-[38px] whitespace-nowrap shrink-0"
            >
              <LayoutGrid className="w-3.5 h-3.5 text-[#0F5132]" />
              <span>Modules</span>
            </button>

            {(() => {
              const PrimaryIcon = verticalBlueprint.primaryIcon;
              const targetTab = verticalBlueprint.primaryErpTab;
              return (
                <button
                  type="button"
                  onClick={() => selectWorkspaceModule(targetTab)}
                  title={verticalBlueprint.moreTileTitle}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] border text-xs font-semibold min-h-[38px] whitespace-nowrap shrink-0 transition-colors ${
                    workspaceTab === targetTab
                      ? 'bg-[#ECFDF5] border-[#0F5132] text-[#0F5132]'
                      : 'bg-[#FFFFFF] border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A]'
                  }`}
                >
                  <PrimaryIcon className="w-3.5 h-3.5 text-[#0F5132] shrink-0" />
                  <span>{verticalBlueprint.compactLabel}</span>
                </button>
              );
            })()}

            {workspaceTab === 'statements' && (
              <button
                type="button"
                onClick={() => setWidgetsDrawerOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-xs font-semibold text-[#0F5132] min-h-[38px] whitespace-nowrap shrink-0 transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Widgets ({visibleWidgets.length})</span>
              </button>
            )}
          </div>

          {/* Mobile 5 Category Tabs — wraps neatly without horizontal clipping */}
          <div className="lg:hidden grid grid-cols-2 sm:grid-cols-3 gap-1.5 w-full pt-0.5">
            {ERP_CATEGORIES.map((cat) => {
              const isCatActive = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(cat.id);
                    const firstInCat = WORKSPACE_TABS.find((t) => t.category === cat.id);
                    if (firstInCat && activeModuleMeta.category !== cat.id) {
                      selectWorkspaceModule(firstInCat.id, cat.id);
                    } else {
                      scrollToTarget('erp-workspace-stage');
                    }
                  }}
                  className={`px-2.5 py-2 rounded-[8px] text-xs font-semibold text-center truncate min-w-0 transition-colors ${
                    isCatActive
                      ? 'bg-[#0F172A] text-white shadow-xs'
                      : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:text-[#0F172A]'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile Sub-Tabs for Active Category — clean grid with zero cut-off text */}
        <nav
          aria-label="Category Modules"
          className="lg:hidden grid grid-cols-2 sm:grid-cols-3 gap-1.5 pt-1"
        >
          {mobileCategoryModules.map((wt) => (
            <button
              key={wt.id}
              type="button"
              onClick={() => selectWorkspaceModule(wt.id)}
              className={`px-2.5 py-2 rounded-[8px] border text-xs font-semibold text-center truncate min-w-0 transition-colors ${
                workspaceTab === wt.id
                  ? 'bg-[#ECFDF5] border-[#0F5132] text-[#0F5132]'
                  : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {wt.shortLabel}
            </button>
          ))}
          {hiddenOperationsCount > 0 && (
            <button
              type="button"
              onClick={() => setModulesDrawerOpen(true)}
              className="px-2.5 py-2 rounded-[8px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-[#334155] hover:border-[#0F5132] hover:text-[#0F5132] text-xs font-semibold text-center truncate min-w-0 transition-colors"
            >
              +{hiddenOperationsCount} More
            </button>
          )}
        </nav>
      </div>

      {/* Desktop 2-Column Enterprise Layout: Persistent Left Rail + Main Module Stage */}
      <div className="lg:grid lg:grid-cols-[248px_1fr] lg:gap-5 items-start">
        <aside
          aria-label="ERP Workspace Navigation"
          className="hidden lg:flex flex-col sticky top-20 rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-2.5 space-y-3 max-h-[calc(100vh-6rem)] overflow-y-auto shadow-xs"
        >
          {(() => {
            const PrimaryIcon = verticalBlueprint.primaryIcon;
            const targetTab = verticalBlueprint.primaryErpTab;
            const active = workspaceTab === targetTab;
            return (
              <button
                type="button"
                onClick={() => selectWorkspaceModule(targetTab)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[8px] border text-left text-xs font-bold transition-all ${
                  active
                    ? 'bg-[#ECFDF5] border-[#0F5132] text-[#0F5132]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A] hover:border-[#0F5132]/50'
                }`}
              >
                <PrimaryIcon className="w-4 h-4 text-[#0F5132] shrink-0" />
                <div className="min-w-0 flex-1">
                  <span className="block truncate">{verticalBlueprint.moreTileTitle}</span>
                  <span className="block text-[10px] font-medium text-[#64748B] truncate">
                    Industry Specialty
                  </span>
                </div>
              </button>
            );
          })()}

          {ERP_CATEGORIES.map((cat) => {
            const mods = WORKSPACE_TABS.filter((t) => t.category === cat.id);
            return (
              <div key={cat.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => setCollapsedCategories((current) => ({ ...current, [cat.id]: !current[cat.id] }))}
                  aria-expanded={!collapsedCategories[cat.id]}
                  aria-controls={`erp-category-${cat.id}`}
                  title={collapsedCategories[cat.id] ? `Expand ${cat.label}` : `Collapse ${cat.label}`}
                  className="group flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[10px] font-bold uppercase tracking-wider text-[#64748B] transition-colors hover:bg-[#F8FAFC] hover:text-[#334155]"
                >
                  <span className="text-[#64748B]">{cat.icon}</span>
                  <span>{cat.label}</span>
                  <span className="ml-auto font-mono tabular-nums text-[9px] text-[#94A3B8]">{mods.length}</span>
                  <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${collapsedCategories[cat.id] ? '-rotate-90' : ''}`} />
                </button>
                {!collapsedCategories[cat.id] && (
                <div id={`erp-category-${cat.id}`} className="space-y-0.5">
                  {mods.map((mod) => {
                    const active = workspaceTab === mod.id;
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => selectWorkspaceModule(mod.id, cat.id)}
                        title={mod.description}
                        aria-label={`${mod.label}. ${mod.description}`}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[7px] text-xs font-semibold text-left transition-colors ${
                          active
                            ? 'bg-[#ECFDF5] text-[#0F5132] font-bold'
                            : 'text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                        }`}
                      >
                        <span className="truncate">{mod.shortLabel}</span>
                        {active && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0F5132] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
                )}
              </div>
            );
          })}
        </aside>

        <div id="erp-workspace-stage" className="min-w-0 space-y-4 sm:space-y-5">
      {workspaceTab === 'close' && (
        <AccountingCloseConsole
          sessionToken={sessionToken}
          periodYm={periodYm}
          coa={erp?.coa || []}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'receivables' && (
        <CustomerLedgerConsole
          sessionToken={sessionToken}
          shopName={shopName}
          kraPin={kraPin}
          coa={erp?.coa || []}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'crm_sales' && (
        <CrmSalesConsole
          sessionToken={sessionToken}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'commerce' && (
        <CommerceEngineConsole
          sessionToken={sessionToken}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'ad_marketplace' && (
        <AdMarketplaceConsole
          sessionToken={sessionToken}
          shopName={shopName}
          county={county}
          town={town}
          businessType={businessType}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          staffHeaders={staffHeaders}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'payables' && (
        <SupplierLedgerConsole
          sessionToken={sessionToken}
          coa={erp?.coa || []}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'bank_recon' && (
        <BankReconciliationConsole
          sessionToken={sessionToken}
          periodYm={periodYm}
          coa={erp?.coa || []}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'inventory_valuation' && (
        <InventoryValuationConsole
          sessionToken={sessionToken}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'inventory_science' && (
        <InventoryScienceConsole
          sessionToken={sessionToken}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
          onOpenProcurement={() => selectWorkspaceModule('procurement')}
        />
      )}

      {workspaceTab === 'warehouse' && (
        <WarehouseOperationsConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={(msg, tone) => onNotify(msg, tone === 'error' ? 'err' : 'ok')}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'fulfillment' && (
        <FulfillmentConsole
          sessionToken={sessionToken}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'manufacturing' && (
        <BomProductionConsole
          sessionToken={sessionToken}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'produce' && (
        <ProduceGroceriesConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          skus={skus}
          county={county}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'food' && (
        <FoodCafeConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'salon' && (
        <SalonServicesConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'fleet' && (
        <FleetTransportConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={fleetSubTabReq.subTab}
          requestedNonce={fleetSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'hardware' && (
        <BuildingHardwareConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          requestedSubTab={hardwareSubTabReq.subTab}
          requestNonce={hardwareSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'warranty' && (
        <WarrantyServiceConsole
          sessionToken={sessionToken}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'apparel_fashion' && (
        <ApparelFashionConsole
          sessionToken={sessionToken}
          currentActorUid={businessUid}
          verticalName={normalizedVertical}
          initialSubTab={apparelSubTabReq.subTab}
          requestedNonce={apparelSubTabReq.nonce}
          onNotify={onNotify}
        />
      )}

      {workspaceTab === 'home_kitchen_furniture' && (
        <HomeKitchenFurnitureConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          verticalName={normalizedVertical}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={hlkfSubTabReq.subTab}
          requestedNonce={hlkfSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'school_bookshop' && (
        <SchoolBookshopConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={schoolBookshopSubTabReq.subTab}
          requestedNonce={schoolBookshopSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'events_planners' && (
        <EventsErpConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          shopName={shopName}
          county={county}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={eventsPlannersSubTabReq.subTab}
          requestedNonce={eventsPlannersSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'equipment_rental' && (
        <EquipmentRentalConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          shopName={shopName}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={equipmentRentalSubTabReq.subTab}
          requestedNonce={equipmentRentalSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
          onOpenFixedAssets={() => setWorkspaceTab('fixed_assets')}
        />
      )}

      {workspaceTab === 'real_estate' && (
        <RealEstateConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          shopName={shopName}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={realEstateSubTabReq.subTab}
          requestedNonce={realEstateSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'isp' && (
        <IspFibreConsole
          sessionToken={sessionToken}
          shopName={shopName}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={ispSubTabReq.subTab}
          requestedNonce={ispSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'energy_solar' && (
        <EnergySolarConsole
          sessionToken={sessionToken}
          shopName={shopName}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={energySolarSubTabReq.subTab}
          requestedNonce={energySolarSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'agrovet' && (
        <AgrovetConsole
          sessionToken={sessionToken}
          shopName={shopName}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={agrovetSubTabReq.subTab}
          requestedNonce={agrovetSubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'pharmacy' && (
        <PharmacyConsole
          sessionToken={sessionToken}
          shopName={shopName}
          isReadOnlyRole={isReadOnlyRole}
          initialSubTab={pharmacySubTabReq.subTab}
          requestedNonce={pharmacySubTabReq.nonce}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'procurement' && (
        <ProcurementConsole
          sessionToken={sessionToken}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'fixed_assets' && (
        <FixedAssetsConsole
          sessionToken={sessionToken}
          shopName={shopName}
          periodYm={periodYm}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'tax' && (
        <TaxComplianceConsole
          sessionToken={sessionToken}
          shopName={shopName}
          periodYm={periodYm}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'compliance_registry' && (
        <ComplianceDashboardConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          shopName={shopName}
          county={county}
          town={town}
          businessType={normalizedVertical}
          actorRole={actorRole}
          staffHeaders={staffHeaders}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'payroll' && (
        <PayrollHrConsole
          sessionToken={sessionToken}
          shopName={shopName}
          periodYm={periodYm}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'treasury_fx' && (
        <TreasuryFxConsole
          sessionToken={sessionToken}
          shopName={shopName}
          periodYm={periodYm}
          coa={erp?.coa || []}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'reporting_ratios' && (
        <ReportingPolicyRatiosConsole
          sessionToken={sessionToken}
          shopName={shopName}
          periodYm={periodYm}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'business_health' && (
        <BusinessHealthConsole
          sessionToken={sessionToken}
          shopName={shopName}
          periodYm={periodYm}
          businessType={businessType}
          county={county}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
        />
      )}

      {workspaceTab === 'budgets_capital' && (
        <BudgetsAndCapitalConsole
          sessionToken={sessionToken}
          periodYm={periodYm}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'analytics' && (
        <AnalyticsConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          shopName={shopName}
          actorRole={actorRole}
          staffHeaders={staffHeaders}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
        />
      )}

      {workspaceTab === 'risk_engine' && (
        <RiskEngineConsole
          sessionToken={sessionToken}
          shopName={shopName}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'simulation_lab' && (
        <SimulationLabConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          shopName={shopName}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
        />
      )}

      {workspaceTab === 'model_governance' && (
        <ModelGovernanceConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          shopName={shopName}
          actorRole={actorRole}
          staffHeaders={staffHeaders}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
        />
      )}

      {workspaceTab === 'fraud_detection' && (
        <FraudAnomalyConsole
          sessionToken={sessionToken}
          businessUid={businessUid}
          shopName={shopName}
          sales={sales}
          actorUid={businessUid}
          staffHeaders={staffHeaders}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
        />
      )}

      {workspaceTab === 'projects' && (
        <ProjectsConsole
          sessionToken={sessionToken}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'cost_accounting' && (
        <CostAccountingConsole
          sessionToken={sessionToken}
          periodYm={periodYm}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'franchise' && (
        <FranchiseConsole
          sessionToken={sessionToken}
          periodYm={periodYm}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'document_vault' && (
        <DocumentVaultConsole
          sessionToken={sessionToken}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
        />
      )}

      {workspaceTab === 'document_intelligence' && (
        <DocumentIntelligenceConsole
          sessionToken={sessionToken}
          coa={erp?.coa || []}
          staffHeaders={staffHeaders}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={() => void loadErp(true)}
        />
      )}

      {workspaceTab === 'workflows' && (
        <WorkflowDesignerPanel
          sessionToken={sessionToken}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
        />
      )}

      {workspaceTab === 'statements' && (
        loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            Computing double-entry balances and statements...
          </div>
        ) : error || !erp ? (
        <div className="rounded-xl border border-red-200 bg-white p-8 text-center space-y-3">
          <p className="text-sm font-medium text-red-700">{error || 'Unable to load ERP data'}</p>
          <button
            type="button"
            onClick={() => void loadErp(true)}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          <VerticalErpQuickStrip
            verticalId={normalizedVertical}
            onSelectErpModule={(erpTab, subTab) => {
              selectWorkspaceModule(erpTab);
              if (erpTab === 'hardware') {
                setHardwareSubTabReq((prev) => ({
                  subTab: (subTab as HardwareSubTab | undefined) || null,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'apparel_fashion') {
                setApparelSubTabReq((prev) => ({
                  subTab: subTab as ApparelConsoleSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'fleet') {
                setFleetSubTabReq((prev) => ({
                  subTab: subTab as FleetSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'home_kitchen_furniture') {
                setHlkfSubTabReq((prev) => ({
                  subTab: subTab as HlkfSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'school_bookshop') {
                setSchoolBookshopSubTabReq((prev) => ({
                  subTab: subTab as SchoolBookshopSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'events_planners') {
                setEventsPlannersSubTabReq((prev) => ({
                  subTab: subTab as EventsErpSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'equipment_rental') {
                setEquipmentRentalSubTabReq((prev) => ({
                  subTab: subTab as EquipmentRentalSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'real_estate') {
                setRealEstateSubTabReq((prev) => ({
                  subTab: subTab as RealEstateSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'isp') {
                setIspSubTabReq((prev) => ({
                  subTab: subTab as IspConsoleSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'energy_solar') {
                setEnergySolarSubTabReq((prev) => ({
                  subTab: subTab as EnergySolarSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'agrovet') {
                setAgrovetSubTabReq((prev) => ({
                  subTab: subTab as AgrovetSubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              } else if (erpTab === 'pharmacy') {
                setPharmacySubTabReq((prev) => ({
                  subTab: subTab as PharmacySubTab | undefined,
                  nonce: prev.nonce + 1,
                }));
              }
            }}
          />

          {/* ---------------- FREE TIER PREVIEW GATE ---------------- */}
          {accessLevel === 'preview' && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Starter Plan &amp; Higher</span>
                  </div>
                  <h3 className="text-lg font-bold text-slate-900">
                    Unlock Live IFRS Double-Entry Accounting &amp; Cash Flow
                  </h3>
                  <p className="text-sm text-slate-600 max-w-2xl">
                    Every POS sale, restock, credit repayment, and KRA eTIMS credit note is already
                    posting automatically to your ledger. Upgrade to Starter for 7-day rolling P&amp;L
                    and break-even tracking, or Growth/Business for full statutory statements, M-Pesa
                    CSV auto-reconciliation, and Bank Loan Dossiers.
                  </p>
                </div>
                {isStoreApp ? (
                  <p className="text-xs font-medium text-slate-600 max-w-xs">
                    Manage your Maze® Business plan on your Maze® Web dashboard to unlock live ERP
                    statements.
                  </p>
                ) : (
                  onOpenUpgradeTab && (
                    <button
                      type="button"
                      onClick={onOpenUpgradeTab}
                      className="px-4 py-2.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold shrink-0"
                    >
                      Compare Business Plans
                    </button>
                  )
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 select-none opacity-65 blur-[2px] pointer-events-none">
                <div className="rounded-lg border border-slate-200 p-4">
                  <p className="text-xs text-slate-500">Period Net Profit</p>
                  <p className="text-lg font-mono font-bold text-slate-900 mt-1">
                    {fmtMoneyCur(erp.statements.profit_and_loss.net_profit_kes, currency)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-4">
                  <p className="text-xs text-slate-500">Closing Cash &amp; M-Pesa</p>
                  <p className="text-lg font-mono font-bold text-slate-900 mt-1">
                    {fmtMoneyCur(erp.statements.cash_flow.closing_cash_and_mpesa_kes, currency)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-4">
                  <p className="text-xs text-slate-500">Owner Net Worth</p>
                  <p className="text-lg font-mono font-bold text-slate-900 mt-1">
                    {fmtMoneyCur(erp.statements.balance_sheet.total_equity_kes, currency)}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* ---------------- STARTER TASTE & KPI SUMMARY ---------------- */}
          {accessLevel !== 'preview' && isWidgetVisible('snapshot') && (
            <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {accessLevel === 'starter_taste'
                      ? '7-Day Rolling P&L & Monthly Break-Even'
                      : 'Executive Financial Snapshot'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    7-day rolling liquidity, live net worth, and break-even pace
                  </p>
                </div>
                {accessLevel === 'starter_taste' && (
                  <span className="text-xs text-slate-500">
                    {isStoreApp
                      ? 'Full statements available via Maze® Web Growth plan'
                      : 'Upgrade to Growth for full P&L, Balance Sheet & KRA Tax Jar'}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-lg border border-slate-200 p-4">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs text-slate-500">7-Day Rolling Revenue</p>
                    <AboutNumberTrigger
                      compact
                      onClick={() => {
                        const fig = erpGovernedFigures.find((g) => g.figure_key === `erp_7d_revenue_${periodYm}`);
                        if (fig) openAbout(fig as AboutThisNumberPayload);
                      }}
                    />
                  </div>
                  <p className="text-xl font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {fmtMoneyCur(erp.starter_taste.rolling_7d_revenue_kes, currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    Costs: {fmtMoneyCur(erp.starter_taste.rolling_7d_cogs_and_expenses_kes, currency)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-4">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs text-slate-500">7-Day Net Profit</p>
                    <AboutNumberTrigger
                      compact
                      onClick={() => {
                        const fig = erpGovernedFigures.find((g) => g.figure_key === `erp_7d_net_profit_${periodYm}`);
                        if (fig) openAbout(fig as AboutThisNumberPayload);
                      }}
                    />
                  </div>
                  <p className="text-xl font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {fmtMoneyCur(erp.starter_taste.rolling_7d_net_profit_kes, currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    Gross Margin {erp.starter_taste.monthly_gross_margin_pct}%
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-4">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs text-slate-500">7-Day Net Cash Flow</p>
                    <AboutNumberTrigger
                      compact
                      onClick={() => {
                        const fig = erpGovernedFigures.find((g) => g.figure_key === `erp_7d_cash_flow_${periodYm}`);
                        if (fig) openAbout(fig as AboutThisNumberPayload);
                      }}
                    />
                  </div>
                  <p className="text-xl font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {fmtMoneyCur(erp.starter_taste.rolling_7d_net_cash_flow_kes, currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    In {fmtMoneyCur(erp.starter_taste.rolling_7d_cash_in_kes, currency)} · Out{' '}
                    {fmtMoneyCur(erp.starter_taste.rolling_7d_cash_out_kes, currency)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-4">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs text-slate-500">Live Net Worth</p>
                    <AboutNumberTrigger
                      compact
                      onClick={() => {
                        const fig = erpGovernedFigures.find((g) => g.figure_key === `erp_live_net_worth_${periodYm}`);
                        if (fig) openAbout(fig as AboutThisNumberPayload);
                      }}
                    />
                  </div>
                  <p className="text-xl font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {fmtMoneyCur(erp.starter_taste.live_net_worth_kes, currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    Assets minus Liabilities
                  </p>
                </div>
              </div>

              {/* Monthly Break-Even Gauge */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700">
                    Monthly Break-Even Progress ({erp.starter_taste.monthly_break_even_progress_pct}%)
                  </span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    {fmtMoneyCur(erp.starter_taste.monthly_current_revenue_kes, currency)} / Target{' '}
                    {fmtMoneyCur(erp.starter_taste.monthly_break_even_revenue_kes, currency)}
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-[#2EAB48] transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(2, erp.starter_taste.monthly_break_even_progress_pct)
                      )}%`,
                    }}
                  />
                </div>
              </div>
            </section>
          )}

          {/* ---------------- GROWTH+ STATEMENTS, KRA TAX JAR & CSV RECONCILER ---------------- */}
          {showGrowthFeatures && (
            <>
              {/* KRA Tax Jar + Vertical Specific KPIs */}
              {(isWidgetVisible('kra_tax_jar') || isWidgetVisible('vertical_kpis')) && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                  {isWidgetVisible('kra_tax_jar') && (
                    <section
                      className={`${
                        isWidgetVisible('vertical_kpis') ? 'lg:col-span-5' : 'lg:col-span-12'
                      } rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3`}
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-[#0F172A]">KRA Tax Jar</h3>
                        <span className="text-xs font-mono text-[#64748B]">
                          Due {erp.statements.kra_tax_jar.due_date_label}
                        </span>
                      </div>
                      <div className="space-y-2 text-xs tabular-nums">
                        <div className="flex justify-between py-1 border-b border-slate-100">
                          <span className="text-slate-600">Tax Regime</span>
                          <span className="font-semibold text-slate-900 uppercase">
                            {erp.statements.kra_tax_jar.tax_regime.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-slate-100">
                          <span className="text-slate-600">Output VAT Collected (2100)</span>
                          <span className="font-mono text-slate-900">
                            {fmtMoneyCur(erp.statements.kra_tax_jar.output_vat_kes, currency)}
                          </span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-slate-100">
                          <span className="text-slate-600">Claimable Input VAT (1350)</span>
                          <span className="font-mono text-slate-900">
                            {fmtMoneyCur(erp.statements.kra_tax_jar.input_vat_kes, currency)}
                          </span>
                        </div>
                        <div className="flex justify-between py-1.5 font-bold text-slate-900 text-sm">
                          <span>
                            {erp.statements.kra_tax_jar.tax_regime === 'turnover_tax'
                              ? 'TOT 1.5% Payable'
                              : 'Net VAT Payable'}
                          </span>
                          <span className="font-mono">
                            {fmtMoneyCur(
                              erp.statements.kra_tax_jar.tax_regime === 'turnover_tax'
                                ? erp.statements.kra_tax_jar.tot_15_pct_payable_kes
                                : erp.statements.kra_tax_jar.net_vat_payable_kes,
                              currency
                            )}
                          </span>
                        </div>
                      </div>
                    </section>
                  )}

                  {isWidgetVisible('vertical_kpis') && (
                    <section
                      className={`${
                        isWidgetVisible('kra_tax_jar') ? 'lg:col-span-7' : 'lg:col-span-12'
                      } rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3`}
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-[#0F172A]">
                          Industry KPIs · {erp.business_type}
                        </h3>
                        <span className="text-xs text-[#64748B]">Live metrics</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {erp.vertical_kpis.map((kpi) => (
                          <div key={kpi.id} className="rounded-[6px] border border-[#E2E8F0] p-3.5">
                            <p className="text-xs text-[#64748B]">{kpi.label}</p>
                            <p className="text-lg font-mono font-bold text-[#0F172A] mt-1 tabular-nums">
                              {kpi.value}
                            </p>
                            <p className="text-[11px] text-[#64748B] mt-0.5">{kpi.subtitle}</p>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              )}

              {/* Financial Statements Tabs & Tables */}
              {isWidgetVisible('statements') && (
              <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
                    {(
                      [
                        { id: 'pnl', label: 'Profit & Loss' },
                        { id: 'balance_sheet', label: 'Balance Sheet' },
                        { id: 'cash_flow', label: 'Cash Flow' },
                        { id: 'trial_balance', label: 'Trial Balance' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setStatementTab(t.id)}
                        className={`px-2.5 py-1.5 rounded-md text-xs font-semibold text-center truncate min-w-0 transition-colors ${
                          statementTab === t.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        exportErpPdfStatement({
                          shopName,
                          kraPin,
                          businessType,
                          statementType: statementTab,
                          erp,
                          currency,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Export PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => exportErpExcelWorkbook({ shopName, erp })}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Export .xlsx
                    </button>
                  </div>
                </div>

                <div className="p-5 overflow-x-auto">
                  {statementTab === 'pnl' && (
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                          <th className="py-2.5 text-left font-bold">Account</th>
                          <th className="py-2.5 text-right font-bold">Amount ({currency})</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {erp.statements.profit_and_loss.revenue_lines.map((l) => (
                          <tr key={l.account_code} className="hover:bg-[#F8FAFC] transition-colors">
                            <td className="py-2 text-slate-800">
                              <span className="font-mono text-slate-500 mr-2">{l.account_code}</span>
                              {l.name}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums text-slate-900">
                              {fmtMoneyCur(l.balance, currency)}
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-slate-50 font-semibold">
                          <td className="py-2 text-slate-900">Total Revenue</td>
                          <td className="py-2 text-right font-mono tabular-nums text-slate-900">
                            {fmtMoneyCur(erp.statements.profit_and_loss.total_revenue_kes, currency)}
                          </td>
                        </tr>
                        {erp.statements.profit_and_loss.cogs_lines.map((l) => (
                          <tr key={l.account_code} className="hover:bg-[#F8FAFC] transition-colors">
                            <td className="py-2 text-slate-800">
                              <span className="font-mono text-slate-500 mr-2">{l.account_code}</span>
                              {l.name}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums text-slate-700">
                              -{fmtMoneyCur(l.balance, currency)}
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-slate-50 font-semibold">
                          <td className="py-2 text-slate-900">Gross Profit</td>
                          <td className="py-2 text-right font-mono tabular-nums text-slate-900">
                            {fmtMoneyCur(erp.statements.profit_and_loss.gross_profit_kes, currency)}
                          </td>
                        </tr>
                        {erp.statements.profit_and_loss.expense_lines.map((l) => (
                          <tr key={l.account_code} className="hover:bg-[#F8FAFC] transition-colors">
                            <td className="py-2 text-slate-800">
                              <span className="font-mono text-slate-500 mr-2">{l.account_code}</span>
                              {l.name}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums text-slate-700">
                              -{fmtMoneyCur(l.balance, currency)}
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-emerald-50 font-bold text-sm">
                          <td className="py-2.5 text-emerald-950">Net Profit / (Loss)</td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-emerald-950">
                            {fmtMoneyCur(erp.statements.profit_and_loss.net_profit_kes, currency)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  )}

                  {statementTab === 'balance_sheet' && (
                    <div className="w-full min-w-0 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 text-left font-semibold">Account</th>
                          <th className="py-2 text-right font-semibold">Balance ({currency})</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {erp.statements.balance_sheet.asset_lines.map((l) => (
                          <tr key={l.account_code}>
                            <td className="py-2 text-slate-800">
                              <span className="font-mono text-slate-500 mr-2">{l.account_code}</span>
                              {l.name}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums">
                              {fmtMoneyCur(l.balance, currency)}
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-slate-50 font-bold">
                          <td className="py-2">Total Assets</td>
                          <td className="py-2 text-right font-mono tabular-nums">
                            {fmtMoneyCur(erp.statements.balance_sheet.total_assets_kes, currency)}
                          </td>
                        </tr>
                        {erp.statements.balance_sheet.liability_lines.map((l) => (
                          <tr key={l.account_code}>
                            <td className="py-2 text-slate-800">
                              <span className="font-mono text-slate-500 mr-2">{l.account_code}</span>
                              {l.name}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums">
                              {fmtMoneyCur(l.balance, currency)}
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-slate-50 font-semibold">
                          <td className="py-2">Total Liabilities</td>
                          <td className="py-2 text-right font-mono tabular-nums">
                            {fmtMoneyCur(
                              erp.statements.balance_sheet.total_liabilities_kes,
                              currency
                            )}
                          </td>
                        </tr>
                        {erp.statements.balance_sheet.equity_lines.map((l) => (
                          <tr key={l.account_code}>
                            <td className="py-2 text-slate-800">
                              <span className="font-mono text-slate-500 mr-2">{l.account_code}</span>
                              {l.name}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums">
                              {fmtMoneyCur(l.balance, currency)}
                            </td>
                          </tr>
                        ))}
                        <tr>
                          <td className="py-2 text-slate-800">
                            <span className="font-mono text-slate-500 mr-2">3099</span>
                            Current &amp; Retained Earnings
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums">
                            {fmtMoneyCur(
                              erp.statements.balance_sheet.retained_current_earnings_kes,
                              currency
                            )}
                          </td>
                        </tr>
                        <tr className="bg-slate-50 font-bold">
                          <td className="py-2">
                            Total Equity ·{' '}
                            {erp.statements.balance_sheet.balanced ? 'Balanced' : 'Check Needed'}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums">
                            {fmtMoneyCur(erp.statements.balance_sheet.total_equity_kes, currency)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                    </div>
                  )}

                  {statementTab === 'cash_flow' && (
                    <div className="w-full min-w-0 overflow-x-auto">
                    <table className="w-full text-xs">
                      <tbody className="divide-y divide-slate-100">
                        <tr>
                          <td className="py-2.5 text-slate-700">Operating Cash Inflows</td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-emerald-700">
                            {fmtMoneyCur(erp.statements.cash_flow.operating_inflows_kes, currency)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 text-slate-700">Operating Cash Outflows</td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-red-700">
                            -{fmtMoneyCur(erp.statements.cash_flow.operating_outflows_kes, currency)}
                          </td>
                        </tr>
                        <tr className="bg-slate-50 font-semibold">
                          <td className="py-2.5">Net Operating Cash Flow</td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {fmtMoneyCur(erp.statements.cash_flow.net_operating_cash_kes, currency)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 text-slate-700">
                            Investing Cash Flow (PPE / Fixed Assets)
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {fmtMoneyCur(erp.statements.cash_flow.investing_cash_kes, currency)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 text-slate-700">
                            Financing Cash Flow (Owner Capital / Drawings)
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {fmtMoneyCur(erp.statements.cash_flow.financing_cash_kes, currency)}
                          </td>
                        </tr>
                        <tr className="bg-emerald-50 font-bold text-sm">
                          <td className="py-2.5 text-emerald-950">
                            Closing Cash, Till &amp; M-Pesa Wallet Balance
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-emerald-950">
                            {fmtMoneyCur(
                              erp.statements.cash_flow.closing_cash_and_mpesa_kes,
                              currency
                            )}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                    </div>
                  )}

                  {statementTab === 'trial_balance' && (
                    <div className="w-full min-w-0 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 text-left font-semibold">Code</th>
                          <th className="py-2 text-left font-semibold">Account</th>
                          <th className="py-2 text-right font-semibold">Debit</th>
                          <th className="py-2 text-right font-semibold">Credit</th>
                          <th className="py-2 text-right font-semibold">Net Balance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {erp.statements.trial_balance.lines.map((l) => (
                          <tr key={l.account_code}>
                            <td className="py-2 font-mono text-slate-500">{l.account_code}</td>
                            <td className="py-2 text-slate-800">{l.name}</td>
                            <td className="py-2 text-right font-mono tabular-nums">
                              {fmtMoneyCur(l.debit_total, currency)}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums">
                              {fmtMoneyCur(l.credit_total, currency)}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums font-semibold">
                              {fmtMoneyCur(l.balance, currency)}
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-slate-50 font-bold">
                          <td colSpan={2} className="py-2.5 text-slate-900">
                            Totals ({erp.statements.trial_balance.balanced ? 'Balanced' : 'Out of Balance'})
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {fmtMoneyCur(erp.statements.trial_balance.total_debits_kes, currency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {fmtMoneyCur(erp.statements.trial_balance.total_credits_kes, currency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">—</td>
                        </tr>
                      </tbody>
                    </table>
                    </div>
                  )}
                </div>
              </section>
              )}

              {/* Client-Side M-Pesa CSV Statement Reconciler */}
              {isWidgetVisible('mpesa_recon') && (
              <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      M-Pesa Till / Paybill CSV Auto-Reconciler
                    </h3>
                    <p className="text-xs text-slate-500">
                      Runs 100% locally in your browser against your POS receipts (0 server cost)
                    </p>
                  </div>
                  <label className="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Upload M-Pesa Statement (.csv)
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleMpesaCsvFile}
                      className="hidden"
                    />
                  </label>
                </div>

                {csvResult && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                      <div className="rounded-lg border border-slate-200 p-3">
                        <p className="text-slate-500">Matched Receipts</p>
                        <p className="text-base font-mono font-bold text-emerald-700">
                          {csvResult.matched_count}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3">
                        <p className="text-slate-500">Unmatched POS</p>
                        <p className="text-base font-mono font-bold text-amber-700">
                          {csvResult.unmatched_count}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3">
                        <p className="text-slate-500">Amount Discrepancies</p>
                        <p className="text-base font-mono font-bold text-red-700">
                          {csvResult.discrepancy_count}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3">
                        <p className="text-slate-500">Total Paid In</p>
                        <p className="text-base font-mono font-bold text-slate-900">
                          {fmtMoneyCur(csvResult.total_paid_in_kes, currency)}
                        </p>
                      </div>
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <th className="py-2 px-3 text-left font-semibold">Receipt No</th>
                            <th className="py-2 px-3 text-left font-semibold">Details</th>
                            <th className="py-2 px-3 text-right font-semibold">Paid In</th>
                            <th className="py-2 px-3 text-left font-semibold">Reconcile Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {csvResult.rows.slice(0, 25).map((r, i) => (
                            <tr key={`${r.receipt_no}_${i}`}>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                                {r.receipt_no}
                              </td>
                              <td className="py-2 px-3 text-slate-600 truncate max-w-[240px]">
                                {r.details || r.completion_time || '—'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">
                                {fmtMoneyCur(r.paid_in || r.withdrawn, currency)}
                              </td>
                              <td className="py-2 px-3 font-medium">
                                <span
                                  className={
                                    r.status === 'MATCHED'
                                      ? 'text-emerald-700'
                                      : r.status === 'DISCREPANCY'
                                        ? 'text-red-700'
                                        : 'text-amber-700'
                                  }
                                >
                                  {r.status.replace(/_/g, ' ')}
                                  {r.discrepancy_kes
                                    ? ` (${r.discrepancy_kes > 0 ? '+' : ''}${r.discrepancy_kes})`
                                    : ''}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </section>
              )}
            </>
          )}

          {/* ---------------- ENTERPRISE ACTUARIAL SUITE ---------------- */}
          {showEnterpriseFeatures && projectedRunway && (
            <>
              {(isWidgetVisible('cash_runway') || isWidgetVisible('ecl_aging')) && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                {/* 90-Day Cash Runway Projection */}
                {isWidgetVisible('cash_runway') && (
                <section
                  className={`${
                    isWidgetVisible('ecl_aging') ? 'lg:col-span-7' : 'lg:col-span-12'
                  } rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-900">
                          90-Day Cash Runway Projection
                        </h3>
                        <AboutNumberTrigger
                          compact
                          onClick={() => {
                            const fig = erpGovernedFigures.find((g) => g.figure_key === `erp_cash_runway_90d_${periodYm}`);
                            if (fig) openAbout(fig as AboutThisNumberPayload);
                          }}
                        />
                      </div>
                      <p className="text-xs text-slate-500">
                        {projectedRunway.runway_days === null
                          ? 'Cash-flow positive at current trajectory'
                          : `Estimated ${projectedRunway.runway_days} days runway`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        exportBankLoanReadinessDossierPdf({
                          shopName,
                          kraPin,
                          county,
                          town,
                          businessType,
                          erp,
                        })
                      }
                      className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Landmark className="w-3.5 h-3.5" />
                      Bank / SACCO Loan Dossier PDF
                    </button>
                  </div>

                  <div className="flex items-center gap-3 text-xs">
                    <label className="text-slate-600 whitespace-nowrap">
                      Revenue Sensitivity ({stressInflowPct >= 0 ? '+' : ''}
                      {stressInflowPct}%):
                    </label>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={5}
                      value={stressInflowPct}
                      onChange={(e) => setStressInflowPct(Number(e.target.value))}
                      className="flex-1"
                    />
                  </div>

                  {runwayChartPoints && (
                    <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                      <svg
                        viewBox="0 0 560 120"
                        className="w-full h-32"
                        role="img"
                        aria-label="90-Day Cash Runway Curve"
                      >
                        <polyline
                          fill="none"
                          stroke="#2EAB48"
                          strokeWidth="2.5"
                          points={runwayChartPoints}
                        />
                      </svg>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-3 text-xs tabular-nums">
                    <div>
                      <p className="text-slate-500">Starting Cash</p>
                      <p className="font-mono font-bold text-slate-900">
                        {fmtMoneyCur(projectedRunway.starting_cash_kes, currency)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Avg Daily Inflow</p>
                      <p className="font-mono font-bold text-emerald-700">
                        {fmtMoneyCur(projectedRunway.avg_daily_inflow_kes, currency)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Avg Daily Outflow</p>
                      <p className="font-mono font-bold text-slate-900">
                        {fmtMoneyCur(projectedRunway.avg_daily_outflow_kes, currency)}
                      </p>
                    </div>
                  </div>

                  <CashRunwayExtensionPanel
                    sessionToken={sessionToken}
                    businessUid={businessUid}
                    currency={currency}
                    fallbackStartingCashMinor={Math.round(projectedRunway.starting_cash_kes * 100)}
                    fallbackDailyInflowMinor={Math.round(projectedRunway.avg_daily_inflow_kes * 100)}
                    fallbackDailyOutflowMinor={Math.round(projectedRunway.avg_daily_outflow_kes * 100)}
                    isReadOnlyRole={isReadOnlyRole}
                    onNotify={onNotify}
                    onRefreshErp={() => void loadErp()}
                  />
                </section>
                )}

                {/* Credit Loss Aging Table */}
                {isWidgetVisible('ecl_aging') && (
                <section
                  className={`${
                    isWidgetVisible('cash_runway') ? 'lg:col-span-5' : 'lg:col-span-12'
                  } rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900">
                        Customer Credit Expected Credit Loss (ECL Aging)
                      </h3>
                      <AboutNumberTrigger
                        compact
                        onClick={() => {
                          const fig = erpGovernedFigures.find((g) => g.figure_key === `erp_ecl_aging_net_${periodYm}`);
                          if (fig) openAbout(fig as AboutThisNumberPayload);
                        }}
                      />
                    </div>
                    <p className="text-xs text-slate-500">
                      Net realizable receivables:{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {fmtMoneyCur(erp.ecl_aging.total_net_kes, currency)}
                      </span>
                    </p>
                  </div>
                  <div className="w-full min-w-0 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 text-left font-semibold">Bucket</th>
                        <th className="py-1.5 text-right font-semibold">Inv</th>
                        <th className="py-1.5 text-right font-semibold">Gross</th>
                        <th className="py-1.5 text-right font-semibold">ECL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {erp.ecl_aging.buckets.map((b) => (
                        <tr key={b.bucket}>
                          <td className="py-2 font-mono text-slate-700">
                            {b.bucket}d ({b.ecl_rate_pct}%)
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums">
                            {b.invoice_count}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums">
                            {fmtMoneyCur(b.gross_receivable_kes, currency)}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums text-amber-700">
                            {fmtMoneyCur(b.ecl_allowance_kes, currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </section>
                )}
              </div>
              )}

              {/* Fixed Asset Register & Straight-Line Depreciation */}
              {isWidgetVisible('fixed_assets') && (
              <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Fixed Asset Register &amp; Monthly Depreciation
                    </h3>
                    <p className="text-xs text-slate-500">
                      Tracks PPE cost, accumulated depreciation (1510), and net book value
                    </p>
                  </div>
                  {!isReadOnlyRole && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={depBusy}
                        onClick={() => void handleRunDepreciation()}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                      >
                        {depBusy ? 'Posting...' : `Run ${periodYm} Depreciation`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAssetModalOpen(true)}
                        className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Capitalize Asset
                      </button>
                    </div>
                  )}
                </div>

                {erp.fixed_assets.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">
                    No fixed assets capitalized yet. Add equipment, vehicles, or computers to
                    automate monthly depreciation entries.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 text-left font-semibold">Asset</th>
                          <th className="py-2 text-left font-semibold">Category</th>
                          <th className="py-2 text-right font-semibold">Cost</th>
                          <th className="py-2 text-right font-semibold">Accum Dep</th>
                          <th className="py-2 text-right font-semibold">Net Book Value</th>
                          <th className="py-2 text-left font-semibold pl-4">Last Period</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {erp.fixed_assets.map((asset) => (
                          <tr key={asset.id}>
                            <td className="py-2 font-medium text-slate-900">{asset.name}</td>
                            <td className="py-2 text-slate-500">{asset.asset_category}</td>
                            <td className="py-2 text-right font-mono tabular-nums">
                              {fmtMoneyCur(asset.cost_kes, currency)}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums text-amber-700">
                              {fmtMoneyCur(asset.accumulated_dep_kes, currency)}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums font-semibold">
                              {fmtMoneyCur(
                                Math.max(0, asset.cost_kes - asset.accumulated_dep_kes),
                                currency
                              )}
                            </td>
                            <td className="py-2 font-mono text-slate-500 pl-4">
                              {asset.last_depreciated_ym || 'Pending'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
              )}
            </>
          )}

          {/* ---------------- CHART OF ACCOUNTS, HIERARCHY & SYSTEM ROLES ---------------- */}
          {isWidgetVisible('coa') && (
            <ChartOfAccountsPanel
              sessionToken={sessionToken}
              businessType={erp.business_type || businessType}
              isReadOnlyRole={isReadOnlyRole}
              onNotify={onNotify}
              onCoaChanged={() => void loadErp(true)}
            />
          )}

          {/* ---------------- STOREFRONT & AFFILIATE ROI ATTRIBUTION ---------------- */}
          {isWidgetVisible('storefront_roi') && (
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Maze® Mall Storefront &amp; Affiliate ROI Proof
                </h3>
                <p className="text-xs text-slate-500">
                  Configure your public `/store/:slug` mini-page, local rider delivery, and
                  pay-per-verified-sale affiliate commission
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(storeShareUrl).catch(() => {});
                  setCopiedSlug(true);
                  onNotify('Shareable storefront URL copied', 'ok');
                  window.setTimeout(() => setCopiedSlug(false), 2000);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
              >
                {copiedSlug ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSlug ? 'Copied URL' : `/store/${storeSlug}`}
              </button>
            </div>

            <form onSubmit={handleSaveAffiliateStorefront} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">Store Slug</label>
                <input
                  type="text"
                  disabled={isReadOnlyRole}
                  value={storeSlug}
                  onChange={(e) => setStoreSlug(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono"
                />
              </div>
              <div className="md:col-span-3">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer mb-2">
                  <input
                    type="checkbox"
                    disabled={isReadOnlyRole}
                    checked={affOptIn}
                    onChange={(e) => setAffOptIn(e.target.checked)}
                    className="rounded border-slate-300 text-[#2EAB48]"
                  />
                  Enable Affiliate Promos
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Commission %</span>
                  <input
                    type="number"
                    min="0"
                    max="35"
                    step="0.5"
                    disabled={isReadOnlyRole || !affOptIn}
                    value={affRate}
                    onChange={(e) => setAffRate(e.target.value)}
                    className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                </div>
              </div>
              <div className="md:col-span-3">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer mb-2">
                  <input
                    type="checkbox"
                    disabled={isReadOnlyRole}
                    checked={localDelivery}
                    onChange={(e) => setLocalDelivery(e.target.checked)}
                    className="rounded border-slate-300 text-[#2EAB48]"
                  />
                  Offer Local Rider Delivery
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Flat Fee KES</span>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    disabled={isReadOnlyRole || !localDelivery}
                    value={deliveryFee}
                    onChange={(e) => setDeliveryFee(e.target.value)}
                    className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                </div>
              </div>
              <div className="md:col-span-3 flex flex-wrap items-center gap-2">
                {!isReadOnlyRole && (
                  <>
                    <label className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer inline-flex items-center gap-1">
                      <Upload className="w-3.5 h-3.5" />
                      Banner
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadStoreBanner}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setBannerCameraOpen(true)}
                      className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#0F5132]" />
                      Take Photo
                    </button>
                    {bannerUrl && (
                      <button
                        type="button"
                        onClick={() => setBannerUrl('')}
                        title="Remove storefront banner"
                        aria-label="Remove storefront banner"
                        className="p-2 rounded-lg border border-slate-200 hover:bg-red-50 text-slate-500 hover:text-[#D92B2B]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={affSaving}
                      className="flex-1 px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold min-h-[38px]"
                    >
                      {affSaving ? 'Saving...' : 'Save Settings'}
                    </button>
                  </>
                )}
              </div>
              {resolveRenderableMediaUrl(bannerUrl) && (
                <div className="md:col-span-12 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 h-28 sm:h-32">
                  <img
                    src={resolveRenderableMediaUrl(bannerUrl)!}
                    alt="Storefront banner preview"
                    className="w-full h-full object-cover crisp-studio-img"
                    referrerPolicy="no-referrer"
                  />
                </div>
              )}
            </form>
            <CameraPhotoModal
              open={bannerCameraOpen}
              title="Take Storefront Banner Photo"
              subtitle="Capture a wide storefront photo for Maze Mall"
              onClose={() => setBannerCameraOpen(false)}
              onCapture={uploadStoreBannerFile}
            />

            {roi && (
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="text-slate-500">Claims &amp; Orders</p>
                    <p className="text-base font-mono font-bold text-slate-900">
                      {roi.summary.total_claims_and_orders} ({roi.summary.redeemed_and_paid_count} paid)
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="text-slate-500">Verified Attributed GMV</p>
                    <p className="text-base font-mono font-bold text-emerald-700">
                      {fmtMoneyCur(roi.summary.attributed_gmv_kes, currency)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="text-slate-500">Affiliate Commission</p>
                    <p className="text-base font-mono font-bold text-slate-900">
                      {fmtMoneyCur(roi.summary.total_commission_owed_kes, currency)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="text-slate-500">Verified ROI Multiple</p>
                    <p className="text-base font-mono font-bold text-slate-900">
                      {roi.summary.estimated_roi_multiple}x
                    </p>
                  </div>
                </div>

                {roi.attributions.length > 0 && (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <th className="py-2 px-3 text-left font-semibold">Code</th>
                          <th className="py-2 px-3 text-left font-semibold">Item / Promo</th>
                          <th className="py-2 px-3 text-left font-semibold">Status</th>
                          <th className="py-2 px-3 text-right font-semibold">Order Total</th>
                          <th className="py-2 px-3 text-right font-semibold">Commission</th>
                          <th className="py-2 px-3 text-left font-semibold pl-3">KRA Rcpt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {roi.attributions.slice(0, 15).map((att) => (
                          <tr key={att.id}>
                            <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                              {att.code}
                            </td>
                            <td className="py-2 px-3 text-slate-700 truncate max-w-[200px]">
                              {att.sku_name || att.promo_title || att.code_type}
                            </td>
                            <td className="py-2 px-3 font-medium">
                              <span
                                className={
                                  att.status === 'REDEEMED_AND_PAID'
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }
                              >
                                {att.status}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {fmtMoneyCur(att.order_total_kes, currency)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {fmtMoneyCur(att.commission_amount_kes, currency)}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-500 pl-3">
                              {att.kra_rcpt_no || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
          )}

          {/* Quick Add/Customize Widgets Footer */}
          <div className="rounded-[8px] border border-dashed border-[#CBD5E1] bg-[#FFFFFF] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#0F172A]">
                Showing {visibleWidgets.length} of {ERP_WIDGET_CATALOG.length} widgets for {ERP_ROLE_PRESETS[roleView].label}
              </p>
              <p className="text-[11px] text-[#64748B]">
                Add or hide sections to keep your workspace focused on your role.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWidgetsDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold shrink-0 transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Customize Widgets
            </button>
          </div>
        </>
        )
      )}
        </div>
      </div>

      {/* ---------------- ALL ERP MODULES SLIDE-OVER DRAWER ---------------- */}
      {modulesDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45" onClick={() => setModulesDrawerOpen(false)}>
          <aside
            aria-label="All ERP Modules"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#FFFFFF] h-full border-l border-[#E2E8F0] flex flex-col"
          >
            <div className="px-4 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#0F172A]">ERP Modules</h3>
                <p className="text-[11px] text-[#64748B]">Switch view or filter by module</p>
              </div>
              <button
                type="button"
                onClick={() => setModulesDrawerOpen(false)}
                className="p-1.5 rounded-[6px] border border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A]"
                aria-label="Close modules drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 border-b border-[#E2E8F0] space-y-2.5 bg-[#F5F5F4]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={moduleFilterQuery}
                  onChange={(e) => setModuleFilterQuery(e.target.value)}
                  placeholder="Filter modules (e.g. VAT, Payroll, Stock)..."
                  className="w-full pl-8 pr-8 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-xs text-[#0F172A] focus:outline-none focus:border-[#0F5132]"
                />
                {moduleFilterQuery && (
                  <button
                    type="button"
                    onClick={() => setModuleFilterQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(ERP_ROLE_PRESETS).map(([key, preset]) => {
                  const active = roleView === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={isReadOnlyRole && key !== 'auditor'}
                      onClick={() => {
                        handleChangeRoleView(key as ErpRoleView);
                        setModulesDrawerOpen(false);
                      }}
                      className={`px-2.5 py-1 rounded-[6px] border text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                        active
                          ? 'bg-[#0F172A] border-[#0F172A] text-white'
                          : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#0F172A] hover:bg-[#ECFDF5]'
                      }`}
                    >
                      {preset.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
              {filteredDrawerModules.map((mod) => {
                const active = workspaceTab === mod.id;
                const catLabel = ERP_CATEGORIES.find((c) => c.id === mod.category)?.label || '';
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => {
                      selectWorkspaceModule(mod.id);
                      setModulesDrawerOpen(false);
                    }}
                    className={`w-full text-left rounded-[6px] border p-3 transition-colors flex items-start justify-between gap-2 ${
                      active
                        ? 'bg-[#ECFDF5] border-[#0F5132]'
                        : 'bg-[#FFFFFF] border-[#E2E8F0] hover:border-[#0F5132]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-bold text-[#0F172A]">{mod.label}</p>
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#F5F5F4] text-[10px] font-medium text-[#64748B]">
                          {catLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5">{mod.description}</p>
                    </div>
                    {active && <Check className="w-4 h-4 text-[#0F5132] shrink-0 mt-0.5" />}
                  </button>
                );
              })}
              {filteredDrawerModules.length === 0 && (
                <p className="text-xs text-[#64748B] text-center py-8">
                  No modules match "{moduleFilterQuery}".
                </p>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ---------------- CUSTOMIZE WIDGETS SLIDE-OVER DRAWER ---------------- */}
      {widgetsDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45" onClick={() => setWidgetsDrawerOpen(false)}>
          <aside
            aria-label="Customize ERP Widgets"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#FFFFFF] h-full border-l border-[#E2E8F0] flex flex-col"
          >
            <div className="px-4 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#0F172A]">Customize Widgets</h3>
                <p className="text-[11px] text-[#64748B]">
                  {ERP_ROLE_PRESETS[roleView].label} · {visibleWidgets.length} active
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWidgetsDrawerOpen(false)}
                className="p-1.5 rounded-[6px] border border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A]"
                aria-label="Close widgets drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-3.5 py-2.5 border-b border-[#E2E8F0] bg-[#F5F5F4] flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => applyWidgetPreset([...ERP_ROLE_PRESETS[roleView].defaultWidgets])}
                className="px-2.5 py-1 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[11px] font-semibold text-[#0F172A] hover:bg-[#ECFDF5]"
              >
                Reset to Role Defaults
              </button>
              <button
                type="button"
                onClick={() => applyWidgetPreset(ERP_WIDGET_CATALOG.map((w) => w.id))}
                className="px-2.5 py-1 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[11px] font-semibold text-[#0F172A] hover:bg-[#ECFDF5]"
              >
                Show All
              </button>
              <button
                type="button"
                onClick={() => applyWidgetPreset(['snapshot', 'statements'])}
                className="px-2.5 py-1 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[11px] font-semibold text-[#0F172A] hover:bg-[#ECFDF5]"
              >
                Minimal View
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
              {ERP_WIDGET_CATALOG.map((w) => {
                const checked = isWidgetVisible(w.id);
                const lockedByPlan =
                  (w.tier === 'growth' && !showGrowthFeatures) ||
                  (w.tier === 'enterprise' && !showEnterpriseFeatures);
                return (
                  <label
                    key={w.id}
                    className={`flex items-start justify-between gap-3 rounded-[6px] border p-3 cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#ECFDF5] border-[#0F5132]'
                        : 'bg-[#FFFFFF] border-[#E2E8F0] hover:border-[#0F5132]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleWidget(w.id)}
                        className="mt-0.5 rounded border-[#CBD5E1] text-[#0F5132]"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#0F172A]">{w.label}</p>
                        <p className="text-[11px] text-[#64748B] mt-0.5">{w.description}</p>
                      </div>
                    </div>
                    {lockedByPlan && (
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-[#FFF7ED] border border-[#FED7AA] text-[#C2410C] text-[10px] font-semibold shrink-0">
                        {w.tier === 'enterprise' ? 'Business' : 'Growth'}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>

            <div className="p-3.5 border-t border-[#E2E8F0] flex justify-end">
              <button
                type="button"
                onClick={() => setWidgetsDrawerOpen(false)}
                className="px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* ---------------- MANUAL JOURNAL MODAL ---------------- */}
      {journalModalOpen && erp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Post Balanced Double-Entry Journal
              </h3>
              <button
                type="button"
                onClick={() => setJournalModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitJournal} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Date</label>
                  <input
                    type="date"
                    value={jDate}
                    onChange={(e) => setJDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Type</label>
                  <select
                    value={jSource}
                    onChange={(e) =>
                      setJSource(e.target.value as 'MANUAL' | 'PAYROLL' | 'EXPENSE' | 'FX_REVAL')
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    <option value="MANUAL">Manual Adjustment</option>
                    <option value="PAYROLL">Payroll &amp; Staff Wages</option>
                    <option value="EXPENSE">Operating Expense (Rent / Utilities)</option>
                    <option value="FX_REVAL">FX Revaluation</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Currency</label>
                  <select
                    value={jCurrency}
                    onChange={(e) => setJCurrency(e.target.value as ErpCurrencyCode)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c} (1 = {DEFAULT_FX_RATES_TO_KES[c]} KES)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Memo *</label>
                <input
                  type="text"
                  required
                  value={jMemo}
                  onChange={(e) => setJMemo(e.target.value)}
                  placeholder="e.g. Monthly shop rent & Kenya Power bill"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              <div className="space-y-2 max-h-60 overflow-y-auto">
                {jLines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={line.account_code}
                      onChange={(e) =>
                        setJLines((prev) =>
                          prev.map((row, rIdx) =>
                            rIdx === idx ? { ...row, account_code: e.target.value } : row
                          )
                        )
                      }
                      className="col-span-6 px-2.5 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                    >
                      {erp.coa
                        .filter((acct) => acct.active && acct.is_postable !== false)
                        .map((acct) => (
                          <option key={acct.account_code} value={acct.account_code}>
                            {acct.account_code} · {acct.name}
                          </option>
                        ))}
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Debit"
                      value={line.debit}
                      onChange={(e) =>
                        setJLines((prev) =>
                          prev.map((row, rIdx) =>
                            rIdx === idx ? { ...row, debit: e.target.value, credit: '' } : row
                          )
                        )
                      }
                      className="col-span-3 px-2.5 py-2 rounded-lg border border-slate-200 text-xs font-mono text-right"
                    />
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Credit"
                      value={line.credit}
                      onChange={(e) =>
                        setJLines((prev) =>
                          prev.map((row, rIdx) =>
                            rIdx === idx ? { ...row, credit: e.target.value, debit: '' } : row
                          )
                        )
                      }
                      className="col-span-3 px-2.5 py-2 rounded-lg border border-slate-200 text-xs font-mono text-right"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setJLines((prev) => [
                      ...prev,
                      { account_code: '1010', debit: '', credit: '', memo: '' },
                    ])
                  }
                  className="text-slate-700 font-semibold hover:underline"
                >
                  + Add Line
                </button>
                <span className="font-mono tabular-nums">
                  Debits: {journalTotals.debit.toLocaleString()} · Credits:{' '}
                  {journalTotals.credit.toLocaleString()} ·{' '}
                  <strong className={journalTotals.balanced ? 'text-emerald-700' : 'text-red-700'}>
                    {journalTotals.balanced ? 'Balanced' : 'Unbalanced'}
                  </strong>
                </span>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setJournalModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!journalTotals.balanced || jSaving}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {jSaving ? 'Posting...' : 'Post Balanced Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ---------------- CAPITALIZE FIXED ASSET MODAL ---------------- */}
      {assetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Capitalize Fixed Asset (PPE)</h3>
              <button
                type="button"
                onClick={() => setAssetModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateAsset} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-600 mb-1">Asset Name *</label>
                <input
                  type="text"
                  required
                  value={aName}
                  onChange={(e) => setAName(e.target.value)}
                  placeholder="e.g. Cold Room Freezer / Delivery Van"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Category</label>
                  <input
                    type="text"
                    value={aCategory}
                    onChange={(e) => setACategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Purchase Date</label>
                  <input
                    type="date"
                    value={aDate}
                    onChange={(e) => setADate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Cost (KES) *</label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={aCost}
                    onChange={(e) => setACost(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Salvage (KES)</label>
                  <input
                    type="number"
                    min="0"
                    value={aSalvage}
                    onChange={(e) => setASalvage(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Life (Months)</label>
                  <input
                    type="number"
                    min="1"
                    value={aMonths}
                    onChange={(e) => setAMonths(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Funding Source</label>
                <select
                  value={aFunding}
                  onChange={(e) => setAFunding(e.target.value as '1010' | '1030' | '3010')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="1030">Bank / PDQ Settlement (1030)</option>
                  <option value="1010">Cash in Till (1010)</option>
                  <option value="3010">Owner Capital Contribution (3010)</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssetModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={aSaving}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  {aSaving ? 'Saving...' : 'Capitalize Asset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <AboutThisNumberDrawer {...drawerProps} />
    </div>
  );
};
