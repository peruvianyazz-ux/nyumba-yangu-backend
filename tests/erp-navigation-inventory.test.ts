import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUSINESS_APP_PATH = path.join(ROOT, 'src', 'components', 'BusinessApp.tsx');

const EXPECTED_READONLY_FINANCE_TABS = ['erp', 'summary'];
const EXPECTED_STANDARD_TABS = [
  'purchases',
  'inventory',
  'sales',
  'market',
  'b2b_inbox',
  'summary',
  'erp',
  'more',
];

test('BusinessApp preserves all reachable tab ids per role-visible set', () => {
  const source = fs.readFileSync(BUSINESS_APP_PATH, 'utf8');

  for (const tabId of EXPECTED_READONLY_FINANCE_TABS) {
    assert.ok(
      source.includes(`'${tabId}'`),
      `Read-only finance tab '${tabId}' must remain reachable in BusinessApp.tsx`
    );
  }

  for (const tabId of EXPECTED_STANDARD_TABS) {
    assert.ok(
      source.includes(`'${tabId}'`),
      `Standard business tab '${tabId}' must remain reachable in BusinessApp.tsx`
    );
  }
});
