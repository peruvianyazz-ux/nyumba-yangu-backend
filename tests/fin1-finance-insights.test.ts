import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FinanceInsightsScreen,
  canViewFinanceInsights,
  mapErpSummaryToFinanceInsights,
  type FinanceInsightsData,
} from '../src/components/erp/FinanceInsightsScreen.tsx';
import {
  CANONICAL_ROLE_PERMISSIONS,
  type PermissionEvaluationContext,
} from '../src/shared/orgRbac/permissions.ts';
import type { BusinessErpSummaryResponse } from '../src/shared/types.ts';

function makeContext(role: string): PermissionEvaluationContext {
  const perms =
    CANONICAL_ROLE_PERMISSIONS[role as keyof typeof CANONICAL_ROLE_PERMISSIONS] ?? [];
  return {
    uid: `u-${role}`,
    business_id: 'biz-1',
    organisation_id: '',
    legal_entity_id: '',
    branch_ids: ['main'],
    role,
    assignments: [
      {
        id: `a-${role}`,
        business_id: 'biz-1',
        subject_uid: `u-${role}`,
        subject_type: 'user',
        staff_id: null,
        role_id: role,
        scope_type: 'business',
        scope_id: 'biz-1',
        active: true,
        permissions: [...perms],
      },
    ],
  };
}

const OWNER_CTX = makeContext('owner');
const ACCOUNTANT_CTX = makeContext('accountant');
const CASHIER_CTX = makeContext('cashier');
const IT_ADMIN_CTX: PermissionEvaluationContext = {
  ...makeContext('it_admin'),
  assignments: [
    {
      id: 'a-it',
      business_id: 'biz-1',
      subject_uid: 'u-it',
      subject_type: 'user',
      staff_id: null,
      role_id: 'it_admin',
      scope_type: 'business',
      scope_id: 'biz-1',
      active: true,
      permissions: ['reports.view', 'ledger.post'],
    },
  ],
};

const SYNTHETIC_DATA: FinanceInsightsData = {
  kpis: [
    { id: 'revenue', label: 'Revenue', amountKsh: 420000, changePct: 8.4, sparkline: [300, 350, 420] },
    { id: 'gross_margin', label: 'Gross Margin', amountKsh: 168000, changePct: 3.1, sparkline: [140, 155, 168] },
    { id: 'expenses', label: 'Expenses', amountKsh: 252000, changePct: -2.0, sparkline: [260, 255, 252] },
    { id: 'net', label: 'Net', amountKsh: 112000, changePct: 12.5, sparkline: [90, 100, 112] },
    { id: 'cash_position', label: 'Cash Position', amountKsh: 540000, changePct: 4.2, sparkline: [500, 520, 540] },
  ],
  monthlyRevenueVsExpenses: [
    { label: 'Jan', primary: 200000, secondary: 120000 },
    { label: 'Feb', primary: 220000, secondary: 132000 },
  ],
  cashFlowTrend: [
    { label: 'W1', value: 110000 },
    { label: 'W2', value: 145000 },
  ],
  marginByBranch: [
    { label: 'Main', primary: 112000 },
    { label: 'West', primary: 56000 },
  ],
  ageing: [
    { label: 'Receivables', current: 80000, days30: 25000, days60: 10000, days90Plus: 5000 },
    { label: 'Payables', current: 60000, days30: 15000, days60: 5000, days90Plus: 0 },
  ],
  tillVarianceAndShrinkage: [
    { branch: 'Main', tillVarianceKsh: 0, shrinkageKsh: 1200, status: 'ok' },
    { branch: 'West', tillVarianceKsh: -450, shrinkageKsh: 3100, status: 'watch' },
  ],
};

test('role gating allows owner and accountant, and blocks cashier and it_admin', () => {
  assert.equal(canViewFinanceInsights(OWNER_CTX), true);
  assert.equal(canViewFinanceInsights(ACCOUNTANT_CTX), true);
  assert.equal(canViewFinanceInsights(CASHIER_CTX), false);
  assert.equal(canViewFinanceInsights(IT_ADMIN_CTX), false);

  const cashierHtml = renderToStaticMarkup(
    React.createElement(FinanceInsightsScreen, {
      permissionContext: CASHIER_CTX,
      data: SYNTHETIC_DATA,
    })
  );
  assert.match(cashierHtml, /restricted to roles with reports\.view and finance permissions/);

  const itAdminHtml = renderToStaticMarkup(
    React.createElement(FinanceInsightsScreen, {
      permissionContext: IT_ADMIN_CTX,
      data: SYNTHETIC_DATA,
    })
  );
  assert.match(itAdminHtml, /restricted to roles with reports\.view and finance permissions/);
});

test('FinanceInsightsScreen renders KPIs, charts, table fallbacks matching plotted numbers, and empty/error states', () => {
  const html = renderToStaticMarkup(
    React.createElement(FinanceInsightsScreen, {
      permissionContext: ACCOUNTANT_CTX,
      data: SYNTHETIC_DATA,
    })
  );
  assert.match(html, /Finance insights/);
  assert.match(html, /420,000/);
  assert.match(html, /<td>Jan<\/td><td>200000<\/td><td>120000<\/td>/);
  assert.match(html, /<td>Main<\/td><td>112000<\/td>/);
  assert.match(html, /Balanced/);
  assert.match(html, /Watch/);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(FinanceInsightsScreen, {
      permissionContext: OWNER_CTX,
      data: null,
    })
  );
  assert.match(emptyHtml, /No finance insights data is available/);

  const errorHtml = renderToStaticMarkup(
    React.createElement(FinanceInsightsScreen, {
      permissionContext: OWNER_CTX,
      error: 'Failed to load reporting summary.',
    })
  );
  assert.match(errorHtml, /Failed to load reporting summary\./);
});

test('mapErpSummaryToFinanceInsights maps /api/business/erp/summary fields and leaves unsupported widgets empty', () => {
  const erpStub = {
    ok: true,
    period_ym: '2026-12',
    business_type: 'Shopping',
    access_level: 'growth_statements',
    coa: [],
    balances: [],
    starter_taste: {
      rolling_7d_revenue_kes: 75000,
      rolling_7d_cogs_and_expenses_kes: 40000,
      rolling_7d_net_profit_kes: 35000,
      rolling_7d_cash_in_kes: 70000,
      rolling_7d_cash_out_kes: 35000,
      rolling_7d_net_cash_flow_kes: 35000,
      live_net_worth_kes: 500000,
      monthly_fixed_overhead_kes: 20000,
      monthly_gross_margin_pct: 42.5,
      monthly_break_even_revenue_kes: 100000,
      monthly_current_revenue_kes: 300000,
      monthly_break_even_progress_pct: 100,
    },
    statements: {
      period_ym: '2026-12',
      profit_and_loss: {
        revenue_lines: [],
        cogs_lines: [],
        expense_lines: [],
        total_revenue_kes: 300000,
        total_cogs_kes: 170000,
        gross_profit_kes: 130000,
        total_operating_expenses_kes: 50000,
        net_profit_kes: 80000,
      },
      balance_sheet: {
        asset_lines: [],
        liability_lines: [],
        equity_lines: [],
        total_assets_kes: 0,
        total_liabilities_kes: 0,
        total_equity_kes: 0,
      },
      cash_flow: {
        operating_cash_flow_kes: 0,
        investing_cash_flow_kes: 0,
        financing_cash_flow_kes: 0,
        net_cash_change_kes: 0,
        closing_cash_kes: 0,
      },
      trial_balance: [],
    },
    vertical_kpis: [],
    ecl_aging: {
      buckets: [
        { bucket: '0-30', ecl_rate_pct: 1, invoice_count: 2, gross_receivable_kes: 40000, ecl_allowance_kes: 400, net_realizable_kes: 39600 },
        { bucket: '31-60', ecl_rate_pct: 5, invoice_count: 1, gross_receivable_kes: 10000, ecl_allowance_kes: 500, net_realizable_kes: 9500 },
      ],
      total_gross_kes: 50000,
      total_ecl_kes: 900,
      total_net_kes: 49100,
    },
    fixed_assets: [],
    runway_90d: {
      starting_cash_kes: 250000,
      avg_daily_inflow_kes: 10000,
      avg_daily_outflow_kes: 6000,
      runway_days: null,
      break_even_days_to_target: null,
      series: [
        { day: 1, date: '2026-12-01', projected_cash_kes: 254000, projected_cum_revenue_kes: 10000, projected_cum_cost_kes: 6000 },
      ],
    },
    recent_journals: [],
  } as unknown as BusinessErpSummaryResponse;

  const mapped = mapErpSummaryToFinanceInsights(erpStub);
  assert.ok(mapped);
  assert.equal(mapped.kpis.find((k) => k.id === 'revenue')?.amountKsh, 300000);
  assert.equal(mapped.ageing[0]?.current, 40000);
  assert.equal(mapped.ageing[0]?.days30, 10000);
  assert.deepEqual(mapped.marginByBranch, []);
  assert.deepEqual(mapped.tillVarianceAndShrinkage, []);
});
