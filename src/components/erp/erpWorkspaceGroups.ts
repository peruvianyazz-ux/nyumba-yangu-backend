export type ErpWorkspaceGroupId =
  | 'money_tax'
  | 'stock_supply'
  | 'people_customers'
  | 'risk_control'
  | 'industry_tools'
  | 'insights';

export interface ErpWorkspaceGroup {
  id: ErpWorkspaceGroupId;
  label: string;
  workspaces: readonly string[];
}

export const ERP_WORKSPACE_GROUPS: readonly ErpWorkspaceGroup[] = [
  {
    id: 'money_tax',
    label: 'Money and tax',
    workspaces: [
      'statements',
      'tax',
      'payables',
      'receivables',
      'close',
      'reporting_ratios',
      'budgets_capital',
      'treasury_fx',
      'fixed_assets',
      'cost_accounting',
      'bank_recon',
      'projects',
    ],
  },
  {
    id: 'stock_supply',
    label: 'Stock and supply',
    workspaces: [
      'procurement',
      'warehouse',
      'inventory_valuation',
      'inventory_science',
      'manufacturing',
      'fulfillment',
    ],
  },
  {
    id: 'people_customers',
    label: 'People and customers',
    workspaces: [
      'payroll',
      'crm_sales',
      'commerce',
      'ad_marketplace',
      'franchise',
    ],
  },
  {
    id: 'risk_control',
    label: 'Risk and control',
    workspaces: [
      'risk_engine',
      'fraud_detection',
      'compliance_registry',
      'model_governance',
      'workflows',
      'document_vault',
      'document_intelligence',
    ],
  },
  {
    id: 'industry_tools',
    label: 'Industry tools',
    workspaces: [
      'produce',
      'food',
      'salon',
      'fleet',
      'hardware',
      'warranty',
      'apparel_fashion',
      'home_kitchen_furniture',
      'school_bookshop',
      'events_planners',
      'equipment_rental',
      'real_estate',
      'isp',
      'energy_solar',
      'agrovet',
      'pharmacy',
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    workspaces: [
      'analytics',
      'business_health',
      'finance_insights',
      'simulation_lab',
    ],
  },
] as const;

export function findGroupForWorkspace(workspaceId: string): ErpWorkspaceGroupId {
  const found = ERP_WORKSPACE_GROUPS.find((g) => g.workspaces.includes(workspaceId));
  return found ? found.id : 'money_tax';
}
