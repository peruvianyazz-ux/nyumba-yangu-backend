import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applyNodeCommercePromotionsToListings, handleNodeCommerceRoute } from '../server/commerceStore.ts';
import type { KvClient } from '../server/storage.ts';
import type { VendorListing, VendorSku } from '../src/shared/types.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as {
              changes?: number;
            };
            results.push({ success: true, meta: { changes: Number(info?.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function createMigratedWorkerEnv() {
  const sqlite = new DatabaseSync(':memory:');
  const migDir = path.join(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
  }
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedVendor(sqlite: DatabaseSync, opts: { uid: string; username: string; token: string; shopName: string }) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vendorProfile = JSON.stringify({
    shop_name: opts.shopName,
    county: 'Nairobi',
    town: 'Westlands',
    exact_location: 'Sarit Centre',
    business_type: 'Supermarket & Grocery',
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, vendorProfile, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'test-suite', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, 'dual', 1)`
    )
    .run(opts.uid, statePayload, nowIso);

  sqlite
    .prepare(
      `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, opts.shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, opts.shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Supermarket & Grocery', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, opts.shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function workerJson(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string | null,
  urlPath: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string> }
) {
  const res = await workerApp.fetch(
    new Request(`https://example.workers.dev${urlPath}`, {
      method: init?.method || 'GET',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers || {}),
      },
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
    env
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, headers: res.headers, data };
}

test('Worker CORS preflight allows Commerce v2 headers (Idempotency-Key, X-Staff-Role, X-Business-Id)', async () => {
  const { env } = createMigratedWorkerEnv();
  const res = await workerApp.fetch(
    new Request('https://example.workers.dev/api/v2/commerce/promotions', {
      method: 'OPTIONS',
      headers: { Origin: 'https://maze.example' },
    }),
    env
  );
  assert.equal(res.status, 204);
  const allowHeaders = (res.headers.get('Access-Control-Allow-Headers') || '').toLowerCase();
  assert.ok(allowHeaders.includes('idempotency-key'), 'Missing Idempotency-Key header in CORS');
  assert.ok(allowHeaders.includes('x-staff-role'), 'Missing X-Staff-Role header in CORS');
  assert.ok(allowHeaders.includes('x-business-id'), 'Missing X-Business-Id header in CORS');
});

test('Worker SKU promo persistence, single-SKU save clearing, and Mall storefront display', async () => {
  const { sqlite, env } = createMigratedWorkerEnv();
  seedVendor(sqlite, {
    uid: 'biz_promo_1',
    username: 'kileleshwa_mart',
    token: 'tok_promo_1',
    shopName: 'Kileleshwa Fresh Mart',
  });

  // Save two SKUs initially; one with a 25% promo offer
  const save1 = await workerJson(env, 'tok_promo_1', '/api/business/skus/bulk', {
    method: 'POST',
    body: {
      upserts: [
        {
          id: 'sku_milk',
          name: 'Brookside Fresh Milk 500ml',
          category: 'Pantry & Kitchen',
          unit: 'pcs',
          cost_price: 55,
          sell_price: 80,
          promo_price: 60,
          promo_label: "Today's Deal",
          promo_discount_pct: 25,
          promo_ends_at: '2029-12-31',
          units_remaining: 30,
          reorder_level: 5,
          published: true,
        },
        {
          id: 'sku_bread',
          name: 'Supa Loaf 400g',
          category: 'Pantry & Kitchen',
          unit: 'pcs',
          cost_price: 45,
          sell_price: 65,
          units_remaining: 20,
          reorder_level: 4,
          published: true,
        },
      ],
      delete_ids: [],
    },
  });
  assert.equal(save1.status, 200);
  assert.ok(Array.isArray(save1.data.skus) && save1.data.skus.length === 2);

  // Storefront Mall API must show the promo price, discount %, label, and flash_deals entry
  const sf1 = await workerJson(env, null, '/api/marketplace/storefront');
  assert.equal(sf1.status, 200);
  const milkSf1 = sf1.data.listings.find((l: Record<string, any>) => l.id === 'biz_promo_1:sku_milk');
  assert.ok(milkSf1, 'Expected Milk SKU on storefront');
  assert.equal(milkSf1.price, 80);
  assert.equal(milkSf1.promo_price, 60);
  assert.equal(milkSf1.promo_discount_pct, 25);
  assert.equal(milkSf1.promo_label, "Today's Deal");
  assert.ok(
    sf1.data.flash_deals.some((d: Record<string, any>) => d.id === 'biz_promo_1:sku_milk'),
    'Expected discounted SKU in flash_deals'
  );

  // Store Mini-Page (/api/marketplace/store/:slug) must also expose promo details
  const storeSlug = sf1.data.stores[0].store_slug as string;
  const mini1 = await workerJson(env, null, `/api/marketplace/store/${storeSlug}`);
  assert.equal(mini1.status, 200);
  const milkMini1 = mini1.data.listings.find((l: Record<string, any>) => l.id === 'biz_promo_1:sku_milk');
  assert.equal(milkMini1.promo_price, 60);
  assert.equal(milkMini1.promo_discount_pct, 25);

  // Single-SKU independent save updating Bread with a promo must NOT disturb Milk, and clearing Milk promo clears cleanly
  const singleSaveBread = await workerJson(env, 'tok_promo_1', '/api/business/skus/bulk', {
    method: 'POST',
    body: {
      upserts: [
        {
          id: 'sku_bread',
          name: 'Supa Loaf 400g',
          category: 'Pantry & Kitchen',
          unit: 'pcs',
          cost_price: 45,
          sell_price: 65,
          promo_price: 52,
          promo_label: 'Bakery Saver',
          promo_discount_pct: 20,
          units_remaining: 20,
          reorder_level: 4,
          published: true,
        },
      ],
      delete_ids: [],
    },
  });
  assert.equal(singleSaveBread.status, 200);

  const sf2 = await workerJson(env, null, '/api/marketplace/storefront');
  const breadSf2 = sf2.data.listings.find((l: Record<string, any>) => l.id === 'biz_promo_1:sku_bread');
  const milkSf2 = sf2.data.listings.find((l: Record<string, any>) => l.id === 'biz_promo_1:sku_milk');
  assert.equal(breadSf2.promo_price, 52);
  assert.equal(breadSf2.promo_label, 'Bakery Saver');
  assert.equal(milkSf2.promo_price, 60);

  // Clear Milk promo cleanly via single-SKU save
  const clearMilk = await workerJson(env, 'tok_promo_1', '/api/business/skus/bulk', {
    method: 'POST',
    body: {
      upserts: [
        {
          id: 'sku_milk',
          name: 'Brookside Fresh Milk 500ml',
          category: 'Pantry & Kitchen',
          unit: 'pcs',
          cost_price: 55,
          sell_price: 80,
          units_remaining: 30,
          reorder_level: 5,
          published: true,
        },
      ],
      delete_ids: [],
    },
  });
  assert.equal(clearMilk.status, 200);
  const sf3 = await workerJson(env, null, '/api/marketplace/storefront');
  const milkSf3 = sf3.data.listings.find((l: Record<string, any>) => l.id === 'biz_promo_1:sku_milk');
  assert.equal(milkSf3.promo_price, undefined);
});

test('Worker Commerce v2 promotions overlay onto Mall & Toggle hides/restores them cleanly', async () => {
  const { sqlite, env } = createMigratedWorkerEnv();
  seedVendor(sqlite, {
    uid: 'biz_promo_2',
    username: 'lavington_grocers',
    token: 'tok_promo_2',
    shopName: 'Lavington Valley Grocers',
  });

  await workerJson(env, 'tok_promo_2', '/api/business/skus/bulk', {
    method: 'POST',
    body: {
      upserts: [
        {
          id: 'sku_oil',
          name: 'Fresh Fri Cooking Oil 2L',
          category: 'Pantry & Kitchen',
          unit: 'pcs',
          cost_price: 380,
          sell_price: 500,
          units_remaining: 18,
          reorder_level: 4,
          published: true,
        },
      ],
      delete_ids: [],
    },
  });

  const today = new Date().toISOString().slice(0, 10);
  const nextMonth = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  // Create active 20% commerce promotion scoped to SKU
  const promoRes = await workerJson(env, 'tok_promo_2', '/api/v2/commerce/promotions', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'cpromo_oil_1' },
    body: {
      promo_code: 'FRI20',
      name: '20% Off Cooking Oil',
      promo_type: 'PCT_BPS',
      scope_type: 'SKU',
      scope_ref: 'sku_oil',
      discount_bps: 2000,
      start_date: today,
      end_date: nextMonth,
    },
  });
  assert.equal(promoRes.status, 201);
  const promoId = promoRes.data.promotion.id as string;

  const sfActive = await workerJson(env, null, '/api/marketplace/storefront');
  const oilActive = sfActive.data.listings.find((l: Record<string, any>) => l.id === 'biz_promo_2:sku_oil');
  assert.equal(oilActive.price, 500);
  assert.equal(oilActive.promo_price, 400);
  assert.equal(oilActive.promo_discount_pct, 20);
  assert.equal(oilActive.promo_label, '20% Off Cooking Oil');

  // Toggle promotion paused
  const toggleOff = await workerJson(env, 'tok_promo_2', '/api/v2/commerce/promotions/toggle', {
    method: 'POST',
    body: { id: promoId, active: false },
  });
  assert.equal(toggleOff.status, 200);
  assert.equal(toggleOff.data.active, 0);

  const sfPaused = await workerJson(env, null, '/api/marketplace/storefront');
  const oilPaused = sfPaused.data.listings.find((l: Record<string, any>) => l.id === 'biz_promo_2:sku_oil');
  assert.equal(oilPaused.promo_price, undefined);
});

test('Node Express Commerce Store saves & toggles promotions and overlays them on VendorListing[]', async () => {
  const mem = new Map<string, string>();
  const kv: KvClient = {
    isRemote: false,
    async get(k: string) {
      return mem.get(k) ?? null;
    },
    async getMany(keys: string[]) {
      return keys.map((k) => mem.get(k) ?? null);
    },
    async set(k: string, v: string) {
      mem.set(k, v);
    },
    async saveIfUnchanged(k: string, _expectedFingerprint: string, v: string) {
      mem.set(k, v);
    },
    async countFailure() {
      return 1;
    },
    async secondsLeft() {
      return 0;
    },
    async delete(k: string) {
      mem.delete(k);
    },
    async setEx(k: string, v: string) {
      mem.set(k, v);
    },
    async bump() {
      return 1;
    },
  };

  const skus: VendorSku[] = [
    {
      id: 'sku_tea',
      sku_code: 'TEA-250',
      name: 'Ketepa Pride Tea 250g',
      category: 'Pantry & Kitchen',
      unit: 'pcs',
      cost_price: 140,
      sell_price: 200,
      units_remaining: 25,
      reorder_level: 5,
      published: true,
      updated: new Date().toISOString(),
    },
  ];

  const today = new Date().toISOString().slice(0, 10);
  const nextMonth = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);

  const created = await handleNodeCommerceRoute({
    method: 'POST',
    path: '/api/v2/commerce/promotions',
    query: {},
    body: {
      promo_code: 'TEA15',
      name: '15% Off Chai',
      promo_type: 'PCT_BPS',
      scope_type: 'ALL',
      discount_bps: 1500,
      start_date: today,
      end_date: nextMonth,
    },
    businessId: 'node_biz_1',
    kv,
    skus,
  });
  assert.equal(created.status, 201);
  const promoId = (created.payload as { promotion: { id: string } }).promotion.id;

  const baseListings: VendorListing[] = [
    {
      id: 'node_biz_1:sku_tea',
      vendor_uid: 'node_biz_1',
      vendor_username: 'node_shop',
      shop_name: 'Node Highland Mart',
      county: 'Nyeri',
      town: 'Nyeri Town',
      exact_location: 'Kimathi Way',
      product: 'Ketepa Pride Tea 250g',
      category: 'Pantry & Kitchen',
      unit: 'pcs',
      price: 200,
      units_remaining: 25,
      allow_message: true,
      updated: new Date().toISOString(),
    },
  ];

  const overlaid = await applyNodeCommercePromotionsToListings(kv, baseListings);
  assert.equal(overlaid[0].price, 200);
  assert.equal(overlaid[0].promo_price, 170);
  assert.equal(overlaid[0].promo_discount_pct, 15);
  assert.equal(overlaid[0].promo_label, '15% Off Chai');

  const toggled = await handleNodeCommerceRoute({
    method: 'POST',
    path: '/api/v2/commerce/promotions/toggle',
    query: {},
    body: { id: promoId, active: false },
    businessId: 'node_biz_1',
    kv,
    skus,
  });
  assert.equal(toggled.status, 200);

  const afterPause = await applyNodeCommercePromotionsToListings(kv, baseListings);
  assert.equal(afterPause[0].promo_price, undefined);
});
