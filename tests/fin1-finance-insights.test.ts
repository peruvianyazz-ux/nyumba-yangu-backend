import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FinanceInsightsScreen,
  canViewFinanceInsights,
  type FinanceInsightsData,
} from '../src/components/erp/FinanceInsightsScreen';
import type { PermissionEvaluationContext } from '../src/shared/orgRbac/permissions';

const ACCOUNTANT_CTX: PermissionEvaluationContext = {
  uid: 'u-accountant',
  organisation_id: 'org-1',
  legal_entity_id: 'ent-1',
  role: 'accountant',
  business_id: 'biz-1',
  branch_ids: ['main'],
  assignments: [
    {
      id: 'a-1',
      business_id: 'biz-1',
      subject_uid: 'u-1',
      subject_type: 'user',
      staff_id: null,
      role_id: 'accountant',
      scope_type: 'business',
      scope_id: 'biz-1',
      active: true,
      permissions: ['reports.view', 'accounting.read'],
    },
  ],
};

const CASHIER_CTX: PermissionEvaluationContext = {
  uid: 'u-cashier',
  organisation_id: 'org-1',
  legal_entity_id: 'ent-1',
  role: 'cashier',
  business_id: 'biz-1',
  branch_ids: ['main'],
  assignments: [
    {
      id: 'a-2',
      business_id: 'biz-1',
      subject_uid: 'u-2',
      subject_type: 'user',
      staff_id: null,
      role_id: 'cashier',
      scope_type: 'business',
      scope_id: 'biz-1',
      active: true,
      permissions: ['reports.view', 'accounting.read'],
    },
  ],
};

const IT_ADMIN_CTX: PermissionEvaluationContext = {
  uid: 'u-it_admin',
  organisation_id: 'org-1',
  legal_entity_id: 'ent-1',
  role: 'it_admin',
  business_id: 'biz-1',
  branch_ids: ['main'],
  assignments: [
    {
      id: 'a-3',
      business_id: 'biz-1',
      subject_uid: 'u-3',
      subject_type: 'user',
      staff_id: null,
      role_id: 'it_admin',
      scope_type: 'business',
      scope_id: 'biz-1',
      active: true,
      permissions: ['reports.view', 'accounting.read'],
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

test('role gating allows reports.view + finance.read and blocks cashier and it_admin', () => {
  assert.equal(canViewFinanceInsights(ACCOUNTANT_CTX), true);
  assert.equal(canViewFinanceInsights(CASHIER_CTX), false);
  assert.equal(canViewFinanceInsights(IT_ADMIN_CTX), false);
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
      permissionContext: ACCOUNTANT_CTX,
      data: null,
    })
  );
  assert.match(emptyHtml, /No finance insights data is available/);

  const errorHtml = renderToStaticMarkup(
    React.createElement(FinanceInsightsScreen, {
      permissionContext: ACCOUNTANT_CTX,
      error: 'Failed to load reporting summary.',
    })
  );
  assert.match(errorHtml, /Failed to load reporting summary\./);
});
