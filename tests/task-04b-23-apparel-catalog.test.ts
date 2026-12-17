import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: hash('maze-task-04b-23-apparel-catalog-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, id: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: id,
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'retail_duka',
    branch_ids: ['branch_a', 'branch_b'],
  });
  sqlite.prepare(`INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(id, id, profile, `${id}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, 'test', ?, ?)`).run(hash(token), `session_${id}`, id, nowSec + 3600, now, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(`org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`).run(`entity_${id}`, `org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`).run(id, id, `org_${id}`, `entity_${id}`, id, now, now);
  for (const [i, branch] of ['branch_a', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(id, branch, `entity_${id}`, branch, branch, i === 0 ? 1 : 0, now, now);
  }
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'tables', 1)`).run(id, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now);
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string) {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a' WHERE id = ? AND business_id = ?").run(`ra_${businessId}_${staffId}`, businessId);
}

async function call(env: TestEnv, token: string, method: string, path: string, body?: Record<string, unknown>, staffId?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-23.test${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('apparel-fashion catalog, markdowns, valuations, and bootstrap are branch-isolated', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_apparel_scope', 'token_apparel_scope');
    const now = new Date().toISOString();
    for (const [branchId, suffix, price] of [['branch_a', 'a', 10000], ['branch_b', 'b', 20000]] as const) {
      sqlite.prepare(`INSERT INTO vendor_skus (business_id, id, branch_id, sku_code, name, category, unit, sell_price_minor, cost_price_minor, updated_at) VALUES (?, ?, ?, ?, ?, 'Jewellery', 'piece', ?, 5000, ?)`)
        .run('biz_apparel_scope', `sku_${suffix}`, branchId, `SKU-${suffix.toUpperCase()}`, `Item ${suffix}`, price, now);
    }

    const collectionA = await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/collections', {
      id: 'fashion_collection_a', branch_id: 'branch_a', collection_code: 'COL-A', name: 'Branch A Collection', year: 2026, idempotency_key: 'same-collection-key',
    });
    assert.equal(collectionA.status, 201);
    const collectionB = await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/collections', {
      id: 'fashion_collection_b', branch_id: 'branch_b', collection_code: 'COL-B', name: 'Branch B Collection', year: 2026, idempotency_key: 'same-collection-key',
    });
    assert.equal(collectionB.status, 201);
    assert.equal((collectionB.json.collection as {id:string}).id, 'fashion_collection_b');

    const gridA = await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/variants/bulk-grid', {
      branch_id: 'branch_a', sku_id: 'sku_a', cells: [{ size: 'M', colour: 'Black', qty: 5 }], idempotency_key: 'same-grid-key',
    });
    assert.equal(gridA.status, 201);
    const gridB = await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/variants/bulk-grid', {
      branch_id: 'branch_b', sku_id: 'sku_b', cells: [{ size: 'M', colour: 'Gold', qty: 7 }], idempotency_key: 'same-grid-key',
    });
    assert.equal(gridB.status, 201);
    const variantA = (gridA.json.variants as Array<{id:string}>)[0].id;
    const variantB = (gridB.json.variants as Array<{id:string}>)[0].id;

    const markdownA = await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/markdowns', {
      id: 'fashion_markdown_a', branch_id: 'branch_a', rule_name: 'A markdown', scope_type: 'VARIANT',
      variant_id: variantA, markdown_type: 'PERCENT_BPS', discount_bps: 1000, effective_from: '2026-12-17',
      idempotency_key: 'same-markdown-key',
    });
    assert.equal(markdownA.status, 201);
    const markdownB = await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/markdowns', {
      id: 'fashion_markdown_b', branch_id: 'branch_b', rule_name: 'B markdown', scope_type: 'VARIANT',
      variant_id: variantB, markdown_type: 'PERCENT_BPS', discount_bps: 1500, effective_from: '2026-12-17',
      idempotency_key: 'same-markdown-key',
    });
    assert.equal(markdownB.status, 201);
    const globalMarkdown = await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/markdowns', {
      id: 'fashion_markdown_global', rule_name: 'Global category markdown', scope_type: 'CATEGORY',
      category_name: 'Jewellery', markdown_type: 'PERCENT_BPS', discount_bps: 500, effective_from: '2026-12-17',
      idempotency_key: 'global-markdown',
    });
    assert.equal(globalMarkdown.status, 201);

    assert.equal((await call(env, 'token_apparel_scope', 'POST', `/api/v2/apparel-fashion/markdowns/${'fashion_markdown_a'}/apply`, {
      idempotency_key: 'apply-markdown-a',
    })).status, 200);
    const priceA = sqlite.prepare('SELECT price_override_minor FROM item_variants WHERE business_id = ? AND id = ?').get('biz_apparel_scope', variantA) as {price_override_minor:number|null};
    const priceB = sqlite.prepare('SELECT price_override_minor FROM item_variants WHERE business_id = ? AND id = ?').get('biz_apparel_scope', variantB) as {price_override_minor:number|null};
    assert.equal(priceA.price_override_minor, 9000);
    assert.equal(priceB.price_override_minor, null);

    for (const [branchId, suffix, variantId] of [['branch_a', 'a', variantA], ['branch_b', 'b', variantB]] as const) {
      assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/specs', {
        id: `fashion_spec_${suffix}`, branch_id: branchId, sku_id: `sku_${suffix}`, variant_id: variantId,
        material_type: 'GOLD', metal_type: 'GOLD', precious_metal_weight_grams: 2.5,
        appraised_value_minor: 50000, idempotency_key: `spec-${suffix}`,
      })).status, 201);
      assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/valuations', {
        id: `fashion_valuation_${suffix}`, branch_id: branchId, sku_id: `sku_${suffix}`, variant_id: variantId,
        appraised_value_minor: 50000, insured_value_minor: 60000, valuation_date: '2026-12-17',
        idempotency_key: `valuation-${suffix}`,
      })).status, 201);
      assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/policies', {
        id: `fashion_policy_${suffix}`, branch_id: branchId, rule_key: 'HIGH_VALUE_ADJUSTMENT_THRESHOLD_MINOR',
        value_int: 100000, effective_from: '2026-01-01', idempotency_key: `policy-${suffix}`,
      })).status, 201);
    }

    seedBranchManager(sqlite, 'biz_apparel_scope', 'staff_apparel_branch_a');
    const docsBefore = (sqlite.prepare('SELECT COUNT(*) AS n FROM documents WHERE business_id = ?').get('biz_apparel_scope') as {n:number}).n;
    const deniedDocumentUpload = await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/documents/upload', {
      branch_id: 'branch_b', filename: 'foreign-certificate.pdf', mime_type: 'application/pdf',
      content_base64: 'aGVsbG8=', idempotency_key: 'foreign-document-upload',
    }, 'staff_apparel_branch_a');
    assert.equal(deniedDocumentUpload.status, 403);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM documents WHERE business_id = ?').get('biz_apparel_scope') as {n:number}).n, docsBefore);

    const bootstrap = await call(env, 'token_apparel_scope', 'GET', '/api/v2/apparel-fashion/bootstrap', undefined, 'staff_apparel_branch_a');
    assert.equal(bootstrap.status, 200);
    assert.deepEqual((bootstrap.json.collections as Array<{id:string}>).map((row) => row.id).sort(), ['fashion_collection_a', 'fashion_collection_b']);
    const visibleMarkdowns = (bootstrap.json.markdowns as Array<{id:string}>).map((row) => row.id);
    assert.ok(visibleMarkdowns.includes('fashion_markdown_a'));
    assert.ok(visibleMarkdowns.includes('fashion_markdown_global'));
    assert.equal(visibleMarkdowns.includes('fashion_markdown_b'), false);
    assert.deepEqual((bootstrap.json.jewellery_specs as Array<{id:string}>).map((row) => row.id), ['fashion_spec_a']);
    assert.deepEqual((bootstrap.json.valuations as Array<{id:string}>).map((row) => row.id), ['fashion_valuation_a']);
    const visiblePolicies = bootstrap.json.policies as Array<{id:string}>;
    assert.ok(visiblePolicies.some((row) => row.id === 'fashion_policy_a'));
    assert.equal(visiblePolicies.some((row) => row.id === 'fashion_policy_b'), false);
    assert.deepEqual((bootstrap.json.branches as Array<{id:string}>).map((row) => row.id), ['branch_a']);
    assert.deepEqual((bootstrap.json.variants as Array<{id:string}>).map((row) => row.id), [variantA]);
    const skus = bootstrap.json.skus as Array<{id:string;total_stock_qty:number}>;
    assert.equal(skus.find((row) => row.id === 'sku_a')?.total_stock_qty, 5);
    assert.equal(skus.find((row) => row.id === 'sku_b')?.total_stock_qty, 0);

    assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/markdowns/fashion_markdown_b/apply', {
      idempotency_key: 'apply-foreign-markdown',
    }, 'staff_apparel_branch_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/markdowns/fashion_markdown_global/apply', {
      idempotency_key: 'apply-global-markdown',
    }, 'staff_apparel_branch_a')).status, 200);
    const branchBPriceAfterGlobalApply = sqlite.prepare('SELECT price_override_minor FROM item_variants WHERE business_id = ? AND id = ?').get('biz_apparel_scope', variantB) as {price_override_minor:number|null};
    assert.equal(branchBPriceAfterGlobalApply.price_override_minor, null);
    assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/collections', {
      id: 'fashion_collection_b', branch_id: 'branch_a', collection_code: 'COL-FOREIGN', name: 'Overwrite',
      year: 2026, idempotency_key: 'foreign-collection-id',
    }, 'staff_apparel_branch_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/specs', {
      id: 'fashion_spec_foreign', branch_id: 'branch_a', sku_id: 'sku_a', variant_id: variantB,
      material_type: 'GOLD', idempotency_key: 'foreign-spec-variant',
    }, 'staff_apparel_branch_a')).status, 404);
    assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/valuations', {
      id: 'fashion_valuation_b', branch_id: 'branch_a', sku_id: 'sku_a', appraised_value_minor: 1000,
      idempotency_key: 'foreign-valuation-id',
    }, 'staff_apparel_branch_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/policies', {
      id: 'fashion_policy_b', branch_id: 'branch_a', rule_key: 'HIGH_VALUE_ADJUSTMENT_THRESHOLD_MINOR',
      value_int: 999999, idempotency_key: 'foreign-policy-id',
    }, 'staff_apparel_branch_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_scope', 'POST', '/api/v2/apparel-fashion/markdowns', {
      branch_id: '*', rule_name: 'Branch global attempt', scope_type: 'CATEGORY', category_name: 'Jewellery',
      discount_bps: 200, idempotency_key: 'branch-global-markdown',
    }, 'staff_apparel_branch_a')).status, 403);
  } finally {
    sqlite.close();
  }
});
