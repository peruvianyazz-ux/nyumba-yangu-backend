import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ERP_WORKSPACE_GROUPS, findGroupForWorkspace } from '../src/components/erp/erpWorkspaceGroups.ts';
import { ERP_WORKSPACE_COMMANDS, searchErpWorkspaceCommands } from '../src/lib/globalSearch.ts';
import { SectionGroup } from '../src/components/ui/SectionGroup.tsx';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ERP_PANEL_PATH = path.join(ROOT, 'src', 'components', 'BusinessErpPanel.tsx');

function extractTypeIds(source: string): string[] {
  const match = source.match(/type ErpWorkspaceTab\s*=([\s\S]*?);/);
  assert.ok(match, 'ErpWorkspaceTab union type must exist in BusinessErpPanel.tsx');
  return Array.from(match[1].matchAll(/'([a-z0-9_]+)'/g), (m) => m[1]);
}

function extractWorkspaceTabIds(source: string): string[] {
  const start = source.indexOf('export const WORKSPACE_TABS:');
  const end = source.indexOf('];', start);
  assert.ok(start !== -1 && end !== -1, 'WORKSPACE_TABS array must exist in BusinessErpPanel.tsx');
  const block = source.slice(start, end);
  return Array.from(block.matchAll(/\bid:\s*'([a-z0-9_]+)'/g), (m) => m[1]);
}

test('ErpWorkspaceTab type ids and rendered WORKSPACE_TABS ids match exactly', () => {
  const source = fs.readFileSync(ERP_PANEL_PATH, 'utf8');
  const typeIds = extractTypeIds(source);
  const tabIds = extractWorkspaceTabIds(source);

  assert.equal(typeIds.length, 49, `Expected 49 ErpWorkspaceTab ids, got ${typeIds.length}`);
  assert.deepEqual(
    new Set(tabIds),
    new Set(typeIds),
    'WORKSPACE_TABS ids must match ErpWorkspaceTab union type exactly'
  );
  assert.equal(tabIds.length, typeIds.length, 'No duplicate workspace tab ids');
});

test('every ErpWorkspaceTab id appears in exactly one ERP_WORKSPACE_GROUPS group', () => {
  const source = fs.readFileSync(ERP_PANEL_PATH, 'utf8');
  const typeIds = extractTypeIds(source);

  const seen = new Map<string, string>();
  for (const group of ERP_WORKSPACE_GROUPS) {
    for (const id of group.workspaces) {
      assert.ok(!seen.has(id), `Duplicate workspace id '${id}' in groups '${seen.get(id)}' and '${group.id}'`);
      seen.set(id, group.id);
    }
  }

  assert.deepEqual(
    new Set(seen.keys()),
    new Set(typeIds),
    'ERP_WORKSPACE_GROUPS must cover every ErpWorkspaceTab id with no missing or extra ids'
  );
});

test('Ctrl/Cmd+K palette lists every ERP workspace and respects business portal access', () => {
  const source = fs.readFileSync(ERP_PANEL_PATH, 'utf8');
  const typeIds = extractTypeIds(source);

  const commandTargets = new Set(ERP_WORKSPACE_COMMANDS.map((cmd) => cmd.target));
  for (const id of typeIds) {
    assert.ok(commandTargets.has(`business:erp:${id}`), `Missing Ctrl/Cmd+K entry for '${id}'`);
  }

  assert.ok(searchErpWorkspaceCommands('payroll', ['business']).some((c) => c.target === 'business:erp:payroll'));
  assert.equal(searchErpWorkspaceCommands('payroll', ['consumer']).length, 0);
});

test('SectionGroup renders active group open and inactive groups collapsed', () => {
  const activeGroup = findGroupForWorkspace('payroll');
  assert.equal(activeGroup, 'people_customers');

  const openHtml = renderToStaticMarkup(
    React.createElement(
      SectionGroup,
      { id: 'erp-group-people_customers', title: 'People and customers', count: 5, open: true },
      React.createElement('span', null, 'Payroll')
    )
  );
  assert.match(openHtml, /aria-expanded="true"/);
  assert.match(openHtml, /Payroll/);

  const closedHtml = renderToStaticMarkup(
    React.createElement(
      SectionGroup,
      { id: 'erp-group-insights', title: 'Insights', count: 3, open: false },
      React.createElement('span', null, 'Analytics')
    )
  );
  assert.match(closedHtml, /aria-expanded="false"/);
  assert.doesNotMatch(closedHtml, /Analytics/);
});
