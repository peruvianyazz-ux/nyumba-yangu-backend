export interface ErpNavCategory {
  id: string;
  label: string;
  tabs: Array<{
    id: string;
    label: string;
    shortcut?: string;
  }>;
}

export const ERP_NAV_CATEGORIES: ErpNavCategory[] = [
  {
    id: 'sell',
    label: 'Sell',
    tabs: [
      { id: 'sales', label: 'Sales & POS' },
      { id: 'market', label: 'Vendor Market' },
      { id: 'b2b_inbox', label: 'Incoming B2B Orders' },
    ],
  },
  {
    id: 'stock_supply',
    label: 'Stock & Supply',
    tabs: [
      { id: 'inventory', label: 'Inventory' },
      { id: 'purchases', label: 'Purchases & Stock-In' },
    ],
  },
  {
    id: 'money_tax',
    label: 'Money & Tax',
    tabs: [{ id: 'erp', label: 'Accounting & ERP' }],
  },
  {
    id: 'insights',
    label: 'Insights',
    tabs: [
      { id: 'summary', label: 'Summary' },
      { id: 'finance_insights', label: 'Finance insights' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    tabs: [{ id: 'more', label: 'More & Settings' }],
  },
];
