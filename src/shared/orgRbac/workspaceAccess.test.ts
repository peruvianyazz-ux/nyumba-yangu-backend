import assert from 'node:assert/strict';
import test from 'node:test';
import { canOpenBusinessTab } from './workspaceAccess.ts';
const grants = (...keys: string[]) => (key: string) => keys.includes(key);

test('IT Admin is confined to the device operations workspace', () => {
  const has = grants('devices.read', 'devices.register');
  assert.equal(canOpenBusinessTab('it_admin', true, 'it_admin', has), true);
  for (const tab of ['sales', 'purchases', 'inventory', 'market', 'b2b_inbox', 'summary', 'erp', 'more'] as const) {
    assert.equal(canOpenBusinessTab('it_admin', true, tab, has), false, tab);
  }
});

test('finance roles receive only the finance workspace, not the general sales workspace', () => {
  const has = grants('reports.view', 'sales.read');
  for (const role of ['accountant', 'auditor']) {
    assert.equal(canOpenBusinessTab(role, true, 'erp', has), true);
    assert.equal(canOpenBusinessTab(role, true, 'summary', has), true);
    assert.equal(canOpenBusinessTab(role, true, 'sales', has), false);
    assert.equal(canOpenBusinessTab(role, true, 'inventory', has), false);
    assert.equal(canOpenBusinessTab(role, true, 'more', has), false);
  }
});

test('unresolved staff identity denies every workspace until the verified role arrives', () => {
  for (const role of ['it_admin', 'cashier', 'accountant', 'owner']) {
    for (const tab of ['sales', 'erp', 'it_admin', 'more'] as const) {
      assert.equal(canOpenBusinessTab(role, false, tab, grants('devices.read', 'sales.read', 'reports.view')), false);
    }
  }
});

test('ordinary role workspaces remain permission-gated and cannot open the IT workspace', () => {
  assert.equal(canOpenBusinessTab('branch_manager', true, 'sales', grants('sales.read')), true);
  assert.equal(canOpenBusinessTab('branch_manager', true, 'inventory', grants('sales.read')), false);
  assert.equal(canOpenBusinessTab('owner', true, 'it_admin', grants('devices.read')), false);
});
