import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

function routeCount(text: string): number {
  return [...text.matchAll(/router\.(?:get|post|put|patch|delete)\(/g)].length;
}

test('04B-7 tax, eTIMS, compliance and fraud handlers retain tenant and branch resource guards', () => {
  const tax = source('../worker/modules/tax/routes.ts');
  const etims = source('../worker/modules/etims/routes.ts');
  const compliance = source('../worker/modules/compliance/routes.ts');
  const fraud = source('../worker/modules/fraud/routes.ts');

  assert.equal(routeCount(tax), 14, 'tax route inventory changed; review every route');
  assert.equal(routeCount(etims), 12, 'eTIMS route inventory changed; review every route');
  assert.equal(routeCount(compliance), 11, 'compliance route inventory changed; review every route');
  assert.equal(routeCount(fraud), 9, 'fraud route inventory changed; review every route');

  // Tax direct identifiers and related SKU/category references remain tenant-qualified.
  assert.match(tax, /WHERE business_id = \? AND id = \? LIMIT 1/);
  assert.match(tax, /FROM vendor_skus WHERE business_id = \? AND id = \? LIMIT 1/);
  assert.match(tax, /FROM tax_categories WHERE business_id = \? AND id = \? LIMIT 1/);

  assert.match(tax, /SELECT business_id, branch_id FROM exemptions WHERE id = \\? LIMIT 1/);
  assert.match(tax, /WHERE exemptions.business_id = excluded.business_id/);
  assert.match(tax, /requirePermission\\(ctx, 'ledger\\.post', skuRow\\.branch_id\\)/);
  assert.match(tax, /SELECT id, branch_id FROM ar_customers WHERE business_id = \\? AND id = \\? LIMIT 1/);

  // eTIMS transitions and reverse-invoice inputs remain tied to the active business.
  assert.match(etims, /WHERE id = \? AND business_id = \?/);
  assert.match(etims, /WHERE id = \? AND business_id = \? AND deleted_at IS NULL/);
  assert.match(etims, /WHERE business_id = \? AND branch_id = \? AND sku_id = \?/);

  assert.match(etims, /FROM vendor_sales[\\s\\S]*WHERE business_id = \\? AND branch_id = \\? AND id = \\? AND deleted_at IS NULL/);
  assert.match(etims, /FROM journal_entries WHERE business_id = \\? AND branch_id = \\? AND id = \\?/);
  assert.match(etims, /WHERE s.business_id = \\? AND s.branch_id = \\?/);

  // Compliance direct-ID actions authorize the stored branch, not a client-supplied branch.
  assert.ok((compliance.match(/requirePermission\(ctx, 'reports\.view', existing\.branch_id\)/g) || []).length >= 2);
  assert.match(compliance, /requirePermission\(ctx, 'reports\.view', pack\.branch_id\)/);
  assert.match(compliance, /requirePermission\(ctx, 'reports\.view', row\.branch_id\)/);
  assert.match(
    compliance,
    /WHERE business_id = \? AND branch_id = \? AND pack_id = \? AND id = \?/
  );

  // POS audit events have no branch column; branch scope is derived from the owning shift.
  assert.match(
    fraud,
    /JOIN register_shifts rs ON rs\.tenant_id = pae\.tenant_id AND rs\.id = pae\.shift_id/
  );
  assert.match(fraud, /WHERE pae\.tenant_id = \? AND rs\.branch_id = \? AND pae\.created_at >= \?/);
  assert.match(fraud, /Fraud alert branch is outside the requested branch scope/);
  assert.match(fraud, /Fraud evidence branch does not match its alert branch/);
  assert.match(fraud, /WHERE business_id = \? AND branch_id = \?/);
});
