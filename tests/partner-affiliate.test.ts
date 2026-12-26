import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { runScheduledJobsBatch } from '../worker/modules/jobs/scheduled.ts';
import { enqueueDuePartnerFeedSyncJobs } from '../worker/modules/partnerAffiliate/jobs.ts';
import { buildPartnerFeedItemIdempotencyKeys, syncPartnerImagesToR2 } from '../worker/modules/partnerAffiliate/service.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}


test('partner feed item idempotency keys hash the full scoped request identity', async () => {
  const prefix = 'X'.repeat(100);
  const requestKeyA = `${prefix}${'A'.repeat(28)}`;
  const requestKeyB = `${prefix}${'B'.repeat(28)}`;
  const keysA = await buildPartnerFeedItemIdempotencyKeys(
    'partner_1', 'business_1', 'main', requestKeyA, 'SAME-EXTERNAL-ITEM'
  );
  const keysAReplay = await buildPartnerFeedItemIdempotencyKeys(
    'partner_1', 'business_1', 'main', requestKeyA, 'SAME-EXTERNAL-ITEM'
  );
  const keysB = await buildPartnerFeedItemIdempotencyKeys(
    'partner_1', 'business_1', 'main', requestKeyB, 'SAME-EXTERNAL-ITEM'
  );
  const otherPartner = await buildPartnerFeedItemIdempotencyKeys(
    'partner_2', 'business_1', 'main', requestKeyA, 'SAME-EXTERNAL-ITEM'
  );

  assert.deepEqual(keysAReplay, keysA, 'same request and item must produce stable keys');
  assert.notEqual(keysA.listing, keysB.listing, 'different long request keys with a shared prefix must remain distinct');
  assert.notEqual(keysA.listing, otherPartner.listing, 'partner scope must be part of the item key');
  assert.equal(new Set(Object.values(keysA)).size, 3, 'seller, listing and moderation keys must be namespaced');
  assert.ok(Object.values(keysA).every((key) => key.length <= 128));
});

function createMockR2Bucket() {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    objects,
    async put(key: string, value: ArrayBuffer | Uint8Array | string, opts?: { httpMetadata?: { contentType?: string } }) {
      const bytes =
        typeof value === 'string'
          ? new TextEncoder().encode(value)
          : value instanceof Uint8Array
            ? value
            : new Uint8Array(value);
      objects.set(key, {
        bytes,
        contentType: opts?.httpMetadata?.contentType || 'application/octet-stream',
      });
    },
    async get(key: string) {
      const found = objects.get(key);
      if (!found) return null;
      return {
        body: found.bytes,
        httpMetadata: { contentType: found.contentType },
        async arrayBuffer() {
          return found.bytes.buffer.slice(
            found.bytes.byteOffset,
            found.bytes.byteOffset + found.bytes.byteLength
          );
        },
      };
    },
  };
}

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const r2 = createMockR2Bucket();
  const env = {
    DB: db,
    VAULT_R2: r2,
    R2_SIGNING_SECRET: 'test_partner_hmac_secret_32_bytes_ok',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env, r2, db };
}

function seedAccount(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; role?: 'consumer' | 'vendor' | 'admin' }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const isAdmin = role === 'admin' ? 1 : 0;
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Mart`,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
    branch_ids: ['main'],
  });
  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', ?, ?, 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      isAdmin,
      role,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );
  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'test-suite', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  if (role !== 'consumer') {
    sqlite
      .prepare(
        `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(`org_${opts.uid}`, opts.uid, `${opts.username} Org`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.username} Ltd`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, ?, ?)`
      )
      .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, `${opts.username} Mart`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
      )
      .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
  }
}

async function callApi(
  env: Parameters<typeof workerApp.fetch>[1],
  method: string,
  urlPath: string,
  opts?: { token?: string; body?: unknown; headers?: Record<string, string> }
) {
  const headers: Record<string, string> = { ...(opts?.headers || {}) };
  if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts?.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const req = new Request(`https://maze.local${urlPath}`, {
    method,
    headers,
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, json };
}

test('Partner & Affiliate platform end-to-end: onboarding, CSV/JSON/XML feeds, R2 image sync, live/stale stock, signed clicks, postback attribution, ERP accruals/reversals, monthly reconciliation, and tenancy', async () => {
  const { sqlite, env, r2, db } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'biz_a', username: 'biza', token: 'tok_a', role: 'vendor' });
  seedAccount(sqlite, { uid: 'biz_b', username: 'bizb', token: 'tok_b', role: 'vendor' });

  const nowIso = new Date().toISOString();
  // Seed a canonical catalog item so feeds can match GTIN 6901234567890
  sqlite
    .prepare(
      `INSERT INTO canonical_catalog (
        id, name, standard_name, canonical_key, department, category, brand,
        unit, unit_of_measure, specs, ref_price, ref_price_minor, barcode, gtin,
        verification_status, status, created_at, updated_at
      ) VALUES (
        'canon_a15', 'Samsung Galaxy A15 128GB', 'Samsung Galaxy A15 128GB',
        'samsung_galaxy_a15_128gb', 'Electronics', 'Smartphones', 'Samsung',
        'unit', 'unit', '128GB', 25000, 2500000, '6901234567890', '6901234567890',
        'VERIFIED', 'ACTIVE', ?, ?
      )`
    )
    .run(nowIso, nowIso);

  // 1. Check seeded effective-dated partner rules (marked NEEDS_VERIFICATION)
  const rulesRes = await callApi(env, 'GET', '/api/v2/partners/rules', { token: 'tok_a' });
  assert.equal(rulesRes.status, 200);
  const rulesList = rulesRes.json.rules as Array<{ verification_status: string; rule_key: string }>;
  assert.ok(rulesList.length >= 5);
  assert.ok(rulesList.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Partner Onboarding + Idempotency + Cross-tenant Isolation
  const createPartnerPayload = {
    partner_code: 'NairobiHub',
    name: 'Nairobi Electronics Hub',
    listing_type: 'partner',
    status: 'ACTIVE',
    feed_format: 'JSON',
    feed_url: 'https://feeds.example.com/nairobihub.json',
    sync_interval_minutes: 30,
    freshness_ttl_minutes: 60,
    retention_window_days: 14,
    deep_link_base_url: 'https://nairobihub.example.com/p',
    postback_secret: 'whsec_partner_a_123',
    settlement_channel: 'mpesa',
    idempotency_key: 'idem_create_partner_1',
  };
  const pCreate1 = await callApi(env, 'POST', '/api/v2/partners', {
    token: 'tok_a',
    body: createPartnerPayload,
  });
  assert.equal(pCreate1.status, 201);
  const partnerA = pCreate1.json.partner as { id: string; partner_code: string };
  assert.equal(partnerA.partner_code, 'NAIROBIHUB');

  // Replay with same idempotency key does not duplicate
  const pCreateReplay = await callApi(env, 'POST', '/api/v2/partners', {
    token: 'tok_a',
    body: createPartnerPayload,
  });
  assert.equal(pCreateReplay.status, 200);
  assert.equal((pCreateReplay.json.partner as { id: string }).id, partnerA.id);

  // Create affiliate-type partner as well
  const pAffRes = await callApi(env, 'POST', '/api/v2/partners', {
    token: 'tok_a',
    body: {
      partner_code: 'AFF_DEALS',
      name: 'Affiliate Deals Portal',
      listing_type: 'affiliate',
      status: 'ACTIVE',
      feed_format: 'JSON',
      freshness_ttl_minutes: 60,
      retention_window_days: 7,
      deep_link_base_url: 'https://deals.example.com/go',
      settlement_channel: 'bank',
      idempotency_key: 'idem_create_aff_1',
    },
  });
  assert.equal(pAffRes.status, 201);
  const partnerAff = pAffRes.json.partner as { id: string };

  const partnerBRes = await callApi(env, 'POST', '/api/v2/partners', {
    token: 'tok_b',
    body: {
      partner_code: 'BIZB_SHOP',
      name: 'Business B Partner',
      listing_type: 'partner',
      status: 'ACTIVE',
      feed_format: 'JSON',
      deep_link_base_url: 'https://bizb.example.com/go',
      settlement_channel: 'bank',
      idempotency_key: 'idem_create_partner_b',
    },
  });
  assert.equal(partnerBRes.status, 201);
  const partnerB = partnerBRes.json.partner as { id: string };

  // Tenancy isolation: biz_b cannot read biz_a business_id or access partnerA
  const crossTenantList = await callApi(env, 'GET', '/api/v2/partners?business_id=biz_a', {
    token: 'tok_b',
  });
  assert.equal(crossTenantList.status, 403);
  const crossTenantRuns = await callApi(env, 'GET', `/api/v2/partners/${partnerA.id}/feeds/runs`, {
    token: 'tok_b',
  });
  assert.equal(crossTenantRuns.status, 404);

  // 3. Commission Schedules (Wildcard + Category Override)
  const schedDefault = await callApi(env, 'POST', '/api/v2/partners/schedules', {
    token: 'tok_a',
    body: {
      partner_id: partnerA.id,
      category: '*',
      rate_bps: 400,
      fixed_fee_minor: 5000,
      effective_from: '2025-01-01',
      idempotency_key: 'idem_sched_default',
    },
  });
  assert.equal(schedDefault.status, 201);

  const schedElec = await callApi(env, 'POST', '/api/v2/partners/schedules', {
    token: 'tok_a',
    body: {
      partner_id: partnerA.id,
      category: 'Electronics',
      rate_bps: 750,
      fixed_fee_minor: 10000,
      effective_from: '2025-01-01',
      idempotency_key: 'idem_sched_elec',
    },
  });
  assert.equal(schedElec.status, 201);

  // 4. Catalogue Feed Imports: CSV, JSON, and XML + Canonical Mapping + XXE Rejection
  const csvFeed = [
    'sku,gtin,title,brand,category,unit,price,stock,url,image_url',
    'SKU-A15,6901234567890,"Samsung Galaxy A15 128GB",Samsung,Electronics,unit,24999.00,15,https://nairobihub.example.com/a15,https://cdn.example.com/a15.jpg',
    'SKU-NEW-99,,"BrandX Solar Lantern 10W",BrandX,Energy,unit,3500.00,8,https://nairobihub.example.com/lantern,',
  ].join('\n');

  const csvImport = await callApi(env, 'POST', `/api/v2/partners/${partnerA.id}/feeds/import`, {
    token: 'tok_a',
    body: { format: 'CSV', payload: csvFeed, idempotency_key: 'idem_feed_csv_1' },
  });
  assert.equal(csvImport.status, 201);
  assert.equal(csvImport.json.imported_rows, 2);
  assert.equal(csvImport.json.matched_canonical, 1);
  assert.equal(csvImport.json.queued_moderation, 1);
  assert.equal(csvImport.json.images_queued, 1);

  // Verify commerce_network_listings keeps platform_controlled_stock = 0 for partner items
  const netListing = sqlite
    .prepare(
      `SELECT canonical_id, listing_type, platform_controlled_stock, stock_control_mode, reported_available_qty
       FROM commerce_network_listings WHERE business_id = 'biz_a' AND seller_identifier = 'SKU-A15'`
    )
    .get() as {
      canonical_id: string;
      listing_type: string;
      platform_controlled_stock: number;
      stock_control_mode: string;
      reported_available_qty: number;
    };
  assert.equal(netListing.canonical_id, 'canon_a15');
  assert.equal(netListing.listing_type, 'partner');
  assert.equal(netListing.platform_controlled_stock, 0);
  assert.equal(netListing.stock_control_mode, 'PARTNER_EXTERNAL_UNCONTROLLED');
  assert.equal(netListing.reported_available_qty, 15);

  // Verify unmatched SKU went to canonical_moderation_queue
  const modRow = sqlite
    .prepare(
      `SELECT seller_identifier, status FROM canonical_moderation_queue WHERE business_id = 'biz_a' AND seller_identifier = 'SKU-NEW-99'`
    )
    .get() as { seller_identifier: string; status: string };
  assert.equal(modRow.status, 'PENDING');

  // XML Feed update (updates stock to 22 and price to 24500.00)
  const xmlFeed = `<?xml version="1.0" encoding="UTF-8"?>
  <catalog>
    <item>
      <id>SKU-A15</id>
      <gtin>6901234567890</gtin>
      <title>Samsung Galaxy A15 128GB</title>
      <brand>Samsung</brand>
      <category>Electronics</category>
      <unit>unit</unit>
      <price>24500.00</price>
      <stock>22</stock>
      <url>https://nairobihub.example.com/a15</url>
      <image_url>https://cdn.example.com/a15.jpg</image_url>
    </item>
  </catalog>`;
  const xmlImport = await callApi(env, 'POST', `/api/v2/partners/${partnerA.id}/feeds/import`, {
    token: 'tok_a',
    body: { format: 'XML', payload: xmlFeed, idempotency_key: 'idem_feed_xml_1' },
  });
  assert.equal(xmlImport.status, 201);
  assert.equal(xmlImport.json.imported_rows, 1);

  // XXE / <!DOCTYPE> must be rejected safely
  const badXml = `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><catalog><item><id>X</id><title>&xxe;</title><price>100</price></item></catalog>`;
  const xxeRes = await callApi(env, 'POST', `/api/v2/partners/${partnerA.id}/feeds/import`, {
    token: 'tok_a',
    body: { format: 'XML', payload: badXml, idempotency_key: 'idem_feed_xxe_1' },
  });
  assert.equal(xxeRes.status, 400);
  assert.equal((xxeRes.json.error as { code: string }).code, 'UNSAFE_XML_FEED');

  // JSON Feed for affiliate partner (must never claim live stock)
  const affJson = JSON.stringify([
    {
      sku: 'AFF-A15',
      gtin: '6901234567890',
      title: 'Samsung Galaxy A15 128GB',
      category: 'Electronics',
      price: 25200,
      stock: 50,
      url: 'https://deals.example.com/a15',
    },
  ]);
  const affImport = await callApi(env, 'POST', `/api/v2/partners/${partnerAff.id}/feeds/import`, {
    token: 'tok_a',
    body: { format: 'JSON', payload: affJson, idempotency_key: 'idem_feed_aff_json' },
  });
  assert.equal(affImport.status, 201);

  // 5. Live vs Stale Stock Verification
  const freshCatalog = await callApi(env, 'GET', `/api/v2/partners/catalog?partner_id=${partnerA.id}`, {
    token: 'tok_a',
  });
  assert.equal(freshCatalog.status, 200);
  const freshItems = freshCatalog.json.items as Array<{
    id: string;
    external_item_id: string;
    reported_stock_qty: number;
    stock_is_live: boolean;
    freshness_status: string;
  }>;
  const freshA15 = freshItems.find((i) => i.external_item_id === 'SKU-A15')!;
  assert.equal(freshA15.reported_stock_qty, 22);
  assert.equal(freshA15.stock_is_live, true);
  assert.equal(freshA15.freshness_status, 'LIVE');

  // 2 hours later (past 60-minute TTL): partner stock must NOT show as live
  const twoHoursLaterIso = new Date(Date.now() + 120 * 60_000).toISOString();
  const staleCatalog = await callApi(
    env,
    'GET',
    `/api/v2/partners/catalog?partner_id=${partnerA.id}&as_of_iso=${encodeURIComponent(twoHoursLaterIso)}`,
    { token: 'tok_a' }
  );
  assert.equal(staleCatalog.status, 200);
  const staleA15 = (staleCatalog.json.items as typeof freshItems).find(
    (i) => i.external_item_id === 'SKU-A15'
  )!;
  assert.equal(staleA15.stock_is_live, false);
  assert.equal(staleA15.freshness_status, 'STALE');

  // Affiliate items never show live stock even right after sync
  const affCatalog = await callApi(env, 'GET', `/api/v2/partners/catalog?partner_id=${partnerAff.id}`, {
    token: 'tok_a',
  });
  const affItem = (affCatalog.json.items as typeof freshItems)[0];
  assert.equal(affItem.stock_is_live, false);
  assert.equal(affItem.freshness_status, 'AFFILIATE_UNTRACKED');

  // 6. Scheduled Price/Stock Sync Job + R2 Image Sync Job (mocking external HTTP fetch safely)
  const origFetch = globalThis.fetch;
  try {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === 'https://feeds.example.com/nairobihub.json') {
        return new Response(
          JSON.stringify({
            items: [
              {
                sku: 'SKU-A15',
                gtin: '6901234567890',
                title: 'Samsung Galaxy A15 128GB',
                brand: 'Samsung',
                category: 'Electronics',
                price: 23999,
                stock: 19,
                url: 'https://nairobihub.example.com/a15',
                image_url: 'https://cdn.example.com/a15.jpg',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr === 'https://cdn.example.com/a15.jpg') {
        return new Response(fakeJpeg, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    // Force partnerA's last_feed_sync_at 2 hours ago so enqueueDuePartnerFeedSyncJobs schedules it
    sqlite
      .prepare('UPDATE partners SET last_feed_sync_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 120 * 60_000).toISOString(), partnerA.id);

    const dueStmts = await enqueueDuePartnerFeedSyncJobs(env.DB, new Date().toISOString());
    assert.ok(dueStmts.length >= 1, 'Expected partnerA to be queued for scheduled feed sync');
    await (env.DB as unknown as { batch: (s: unknown[]) => Promise<unknown> }).batch(dueStmts);

    // Run queued partner_image_sync + partner_feed_sync jobs via scheduled batch runner
    const jobBatchRes = await runScheduledJobsBatch(env, { maxJobs: 10 });
    assert.ok(jobBatchRes.claimed >= 2);
    assert.ok(jobBatchRes.completed >= 2);
    assert.equal(jobBatchRes.retried, 0);
    assert.equal(jobBatchRes.dead_lettered, 0);

    // Verify image synced to R2 & canonical_media, and feed job updated stock to 19 / 2399900 minor
    const syncedRow = sqlite
      .prepare(
        `SELECT price_minor, reported_stock_qty, image_sync_status, r2_key, canonical_media_id
         FROM partner_catalog_items WHERE business_id = 'biz_a' AND partner_id = ? AND external_item_id = 'SKU-A15'`
      )
      .get(partnerA.id) as {
        price_minor: number;
        reported_stock_qty: number;
        image_sync_status: string;
        r2_key: string | null;
        canonical_media_id: string | null;
      };
    assert.equal(syncedRow.price_minor, 2399900);
    assert.equal(syncedRow.reported_stock_qty, 19);
    assert.equal(syncedRow.image_sync_status, 'SYNCED');
    assert.ok(syncedRow.r2_key && r2.objects.has(syncedRow.r2_key));
    assert.ok(syncedRow.canonical_media_id);

    const canonicalMediaBefore = sqlite.prepare(
      'SELECT media_id, business_id, content_hash, r2_key FROM canonical_media WHERE canonical_id = ?'
    ).get('canon_a15') as {
      media_id: string; business_id: string; content_hash: string; r2_key: string;
    };
    assert.equal(canonicalMediaBefore.business_id, 'biz_a');

    // A bounded multi-image job should resolve all canonical media with one read.
    const batchImageItemIds = ['biza_image_batch_1', 'biza_image_batch_2', 'biza_image_batch_3'];
    for (let i = 0; i < batchImageItemIds.length; i += 1) {
      sqlite.prepare(
        `INSERT INTO partner_catalog_items (
           id, business_id, branch_id, partner_id, external_item_id, gtin, title,
           brand, category, unit, price_minor, currency, reported_stock_qty,
           external_url, image_source_url, canonical_id, mapping_status,
           feed_synced_at, status, created_at, updated_at
         ) VALUES (?, 'biz_a', 'main', ?, ?, '6901234567890',
                   'Samsung Galaxy A15 128GB', 'Samsung', 'Electronics', 'unit',
                   2399900, 'KES', 10, 'https://nairobihub.example.com/a15',
                   'https://cdn.example.com/a15.jpg', 'canon_a15', 'MATCHED',
                   ?, 'ACTIVE', ?, ?)`
      ).run(batchImageItemIds[i], partnerA.id, `SKU-BATCH-${i + 1}`, nowIso, nowIso, nowIso);
    }
    db.queryLog.length = 0;
    const batchImageSync = await syncPartnerImagesToR2({
      env,
      businessId: 'biz_a',
      branchId: 'main',
      partnerId: partnerA.id,
      itemIds: batchImageItemIds,
      maxImages: 5,
      allowCanonicalMediaWrite: true,
      actorUid: 'test:partner_image_batch',
      nowIso,
    });
    assert.equal(batchImageSync.processed, 3);
    assert.equal(batchImageSync.synced, 3);
    const canonicalMediaReadQueries = db.queryLog.filter((sql) =>
      /SELECT canonical_id, media_id, business_id\s+FROM canonical_media\s+WHERE business_id = \? AND canonical_id IN/i.test(sql)
    );
    assert.equal(canonicalMediaReadQueries.length, 1);
    assert.equal(
      db.queryLog.filter((sql) => /SELECT media_id, business_id FROM canonical_media WHERE canonical_id = \?/i.test(sql)).length,
      0,
      'Existing canonical media must not be re-read once per partner image.'
    );

    const partnerBItemId = 'bizb_item_a15';
    sqlite.prepare(
      `INSERT INTO partner_catalog_items (
         id, business_id, branch_id, partner_id, external_item_id, gtin, title,
         brand, category, unit, price_minor, currency, reported_stock_qty,
         external_url, image_source_url, canonical_id, mapping_status,
         feed_synced_at, status, created_at, updated_at
       ) VALUES (?, 'biz_b', 'main', ?, 'SKU-B15', '6901234567890',
                 'Samsung Galaxy A15 128GB', 'Samsung', 'Electronics', 'unit',
                 2399900, 'KES', 10, 'https://bizb.example.com/a15',
                 'https://cdn.example.com/a15.jpg', 'canon_a15', 'MATCHED',
                 ?, 'ACTIVE', ?, ?)`
    ).run(partnerBItemId, partnerB.id, nowIso, nowIso, nowIso);

    const partnerBImageSync = await callApi(env, 'POST', `/api/v2/partners/${partnerB.id}/images/sync`, {
      token: 'tok_b',
      body: { item_ids: [partnerBItemId] },
    });
    assert.equal(partnerBImageSync.status, 200);
    const partnerBImage = sqlite.prepare(
      'SELECT image_sync_status, r2_key, canonical_media_id FROM partner_catalog_items WHERE id = ?'
    ).get(partnerBItemId) as {
      image_sync_status: string; r2_key: string | null; canonical_media_id: string | null;
    };
    assert.equal(partnerBImage.image_sync_status, 'SYNCED');
    assert.ok(partnerBImage.r2_key && r2.objects.has(partnerBImage.r2_key));
    assert.equal(partnerBImage.canonical_media_id, null);

    const canonicalMediaAfter = sqlite.prepare(
      'SELECT media_id, business_id, content_hash, r2_key FROM canonical_media WHERE canonical_id = ?'
    ).get('canon_a15') as {
      media_id: string; business_id: string; content_hash: string; r2_key: string;
    };
    assert.deepEqual(canonicalMediaAfter, canonicalMediaBefore);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 7. Deep Link & HMAC-Signed Click Tracking
  const signClickRes = await callApi(env, 'POST', '/api/v2/partners/clicks/sign', {
    token: 'tok_a',
    body: {
      partner_id: partnerA.id,
      partner_item_id: freshA15.id,
      referral_tag: 'REF_KILIMALL_01',
      utm_campaign: 'flash_sale',
    },
  });
  assert.equal(signClickRes.status, 201);
  const click = signClickRes.json.click as {
    id: string;
    click_token: string;
    deep_link_url: string;
  };
  assert.ok(click.deep_link_url.includes('maze_click='));
  assert.ok(click.deep_link_url.includes('maze_ref=NAIROBIHUB'));

  // Public signed click verification endpoint
  const verifyClickRes = await callApi(
    env,
    'GET',
    `/api/v2/partners/c/${encodeURIComponent(click.click_token)}`
  );
  assert.equal(verifyClickRes.status, 200);
  assert.equal(verifyClickRes.json.signature_verified, true);
  assert.equal(verifyClickRes.json.within_retention_window, true);

  // Tampered click token must be rejected
  const tamperedRes = await callApi(env, 'GET', '/api/v2/partners/c/eyJmb28iOiJiYXIifQ.deadbeef');
  assert.equal(tamperedRes.status, 403);

  // 8. Conversion Postback (authenticated by X-Partner-Secret) + Attribution + Balanced Accrual Journal
  const postbackRes = await callApi(env, 'POST', '/api/v2/partners/postback', {
    headers: { 'X-Partner-Secret': 'whsec_partner_a_123' },
    body: {
      partner_id: partnerA.id,
      external_order_id: 'ORD-EXT-101',
      order_total_minor: 200000, // KES 2,000.00 -> Electronics 7.5% (15,000) + fixed KES 100 (10,000) = 25,000 minor
      category: 'Electronics',
      click_token: click.click_token,
      idempotency_key: 'idem_pb_101',
    },
  });
  assert.equal(postbackRes.status, 201);
  const conv101 = postbackRes.json.conversion as {
    id: string;
    click_id: string | null;
    attributed_by: string;
    gross_commission_minor: number;
    net_commission_minor: number;
    accrual_journal_id: string | null;
  };
  assert.equal(conv101.click_id, click.id);
  assert.equal(conv101.attributed_by, 'SIGNED_CLICK_WINDOW');
  assert.equal(conv101.gross_commission_minor, 25000);
  assert.ok(conv101.accrual_journal_id);

  // Verify accrual journal lines balance (Dr 1100 Receivables / Cr 4045 Affiliate Revenue = 25000)
  const accLines = sqlite
    .prepare(
      `SELECT account_code, debit_minor, credit_minor FROM journal_lines WHERE journal_id = ? ORDER BY account_code ASC`
    )
    .all(conv101.accrual_journal_id) as Array<{ account_code: string; debit_minor: number; credit_minor: number }>;
  assert.equal(accLines.length, 2);
  assert.deepEqual(
    accLines.map((l) => [l.account_code, l.debit_minor, l.credit_minor]),
    [
      ['1100', 25000, 0],
      ['4045', 0, 25000],
    ]
  );

  // Retention window expiry test: conversion 30 days after click (retention is 14 days) is NOT attributed
  const expiredConvDate = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const expiredPb = await callApi(env, 'POST', '/api/v2/partners/postback', {
    headers: { 'X-Partner-Secret': 'whsec_partner_a_123' },
    body: {
      partner_id: partnerA.id,
      external_order_id: 'ORD-EXT-EXPIRED',
      order_total_minor: 100000,
      category: 'General',
      click_token: click.click_token,
      converted_at: expiredConvDate,
      idempotency_key: 'idem_pb_expired',
    },
  });
  assert.equal(expiredPb.status, 201);
  const convExpired = expiredPb.json.conversion as { click_id: string | null; attributed_by: string };
  assert.equal(convExpired.click_id, null);
  assert.equal(convExpired.attributed_by, 'DIRECT_PARTNER');

  // 9. Returns & Cancellation Reversal (Partial + Full Reversal with Balanced Reversal Journal)
  const partialRev = await callApi(env, 'POST', `/api/v2/partners/conversions/${conv101.id}/reverse`, {
    token: 'tok_a',
    body: {
      reverse_commission_minor: 10000,
      reason: 'Partial item return',
      idempotency_key: 'idem_rev_part_1',
    },
  });
  assert.equal(partialRev.status, 200);
  const revConv1 = partialRev.json.conversion as {
    status: string;
    net_commission_minor: number;
    reversed_commission_minor: number;
  };
  assert.equal(revConv1.status, 'PARTIAL_REVERSED');
  assert.equal(revConv1.reversed_commission_minor, 10000);
  assert.equal(revConv1.net_commission_minor, 15000);

  const fullRev = await callApi(env, 'POST', `/api/v2/partners/conversions/${conv101.id}/reverse`, {
    token: 'tok_a',
    body: {
      reason: 'Order cancelled',
      idempotency_key: 'idem_rev_full_1',
    },
  });
  assert.equal(fullRev.status, 200);
  const revConv2 = fullRev.json.conversion as {
    status: string;
    net_commission_minor: number;
    reversed_commission_minor: number;
    reversal_journal_id: string | null;
  };
  assert.equal(revConv2.status, 'REVERSED');
  assert.equal(revConv2.net_commission_minor, 0);
  assert.equal(revConv2.reversed_commission_minor, 25000);
  assert.ok(revConv2.reversal_journal_id);

  // Verify the second reversal journal is balanced Dr 4045 / Cr 1100 for remaining 15000 minor
  const revLines = sqlite
    .prepare(
      `SELECT account_code, debit_minor, credit_minor FROM journal_lines WHERE journal_id = ? ORDER BY account_code ASC`
    )
    .all(revConv2.reversal_journal_id) as Array<{ account_code: string; debit_minor: number; credit_minor: number }>;
  assert.deepEqual(
    revLines.map((l) => [l.account_code, l.debit_minor, l.credit_minor]),
    [
      ['1100', 0, 15000],
      ['4045', 15000, 0],
    ]
  );

  // 10. Manual Conversion Report Import + Monthly Affiliate Statement Reconciliation + Receipt Settlement
  const periodYm = nowIso.slice(0, 7);
  const reportCsv = [
    'external_order_id,order_total_minor,commission_minor,category,status,converted_at',
    `ORD-RPT-201,100000,9000,General,APPROVED,${nowIso}`,
    `ORD-RPT-202,200000,15000,Electronics,APPROVED,${nowIso}`,
  ].join('\n');
  db.queryLog.length = 0;
  const impConvRes = await callApi(env, 'POST', `/api/v2/partners/${partnerA.id}/conversions/import`, {
    token: 'tok_a',
    body: { format: 'CSV', payload: reportCsv, idempotency_key: 'idem_imp_conv_csv' },
  });
  assert.equal(impConvRes.status, 201);
  assert.equal(impConvRes.json.created_count, 2);
  const sharedImportReads = [
    ['partner_rules', /FROM partner_rules/i],
    ['partner_commission_schedules', /FROM partner_commission_schedules/i],
    ['tax_rate_rules', /FROM tax_rate_rules/i],
    ['partner_clicks', /FROM partner_clicks/i],
  ] as const;
  for (const [label, pattern] of sharedImportReads) {
    assert.equal(
      db.queryLog.filter((sql) => pattern.test(sql)).length,
      1,
      `Expected one shared ${label} read for the two-row import.`
    );
  }

  // Monthly statement against partner statement CSV:
  // ORD-RPT-201 matches 9000, ORD-RPT-202 differs (14000 vs 15000), ORD-PARTNER-ONLY missing in Maze
  const stmtCsv = [
    'external_order_id,order_total_minor,commission_minor,status,converted_at',
    `ORD-RPT-201,100000,9000,APPROVED,${nowIso}`,
    `ORD-RPT-202,200000,14000,APPROVED,${nowIso}`,
    `ORD-PARTNER-ONLY,50000,2500,APPROVED,${nowIso}`,
  ].join('\n');
  const reconRes = await callApi(env, 'POST', `/api/v2/partners/${partnerA.id}/reconciliations/import`, {
    token: 'tok_a',
    body: {
      period_ym: periodYm,
      statement_ref: `STMT_${periodYm}_HUB`,
      format: 'CSV',
      payload: stmtCsv,
      idempotency_key: 'idem_recon_1',
    },
  });
  assert.equal(reconRes.status, 201);
  const recon = reconRes.json.reconciliation as {
    id: string;
    status: string;
    matched_count: number;
    variance_count: number;
    unmatched_partner_count: number;
    statement_commission_minor: number;
  };
  assert.equal(recon.status, 'DISPUTED');
  assert.equal(recon.matched_count, 1);
  assert.equal(recon.variance_count, 1);
  assert.equal(recon.unmatched_partner_count, 1);
  assert.equal(recon.statement_commission_minor, 25500);

  // Settle reconciliation via M-Pesa -> posts Dr 1020 / Cr 1100 balanced receipt journal
  const settleRes = await callApi(env, 'POST', `/api/v2/partners/reconciliations/${recon.id}/settle`, {
    token: 'tok_a',
    body: {
      settlement_channel: 'mpesa',
      settlement_reference: 'QWE987XYZ',
      amount_minor: 23000,
      idempotency_key: 'idem_settle_1',
    },
  });
  assert.equal(settleRes.status, 200);
  const settledRecon = settleRes.json.reconciliation as {
    status: string;
    settled_amount_minor: number;
    receipt_journal_id: string | null;
  };
  assert.equal(settledRecon.status, 'SETTLED');
  assert.equal(settledRecon.settled_amount_minor, 23000);
  assert.ok(settledRecon.receipt_journal_id);

  const rcptLines = sqlite
    .prepare(
      `SELECT account_code, debit_minor, credit_minor FROM journal_lines WHERE journal_id = ? ORDER BY account_code ASC`
    )
    .all(settledRecon.receipt_journal_id) as Array<{ account_code: string; debit_minor: number; credit_minor: number }>;
  assert.deepEqual(
    rcptLines.map((l) => [l.account_code, l.debit_minor, l.credit_minor]),
    [
      ['1020', 23000, 0],
      ['1100', 0, 23000],
    ]
  );

  // 11. Partner Performance Report
  const perfRes = await callApi(env, 'GET', '/api/v2/partners/reports/performance', {
    token: 'tok_a',
  });
  assert.equal(perfRes.status, 200);
  const report = perfRes.json.report as {
    total_clicks: number;
    total_conversions: number;
    total_net_commission_minor: number;
    partners: Array<{
      partner_code: string;
      r2_synced_images_count: number;
      clicks_count: number;
      conversions_count: number;
      net_commission_minor: number;
      settled_commission_minor: number;
    }>;
  };
  assert.equal(report.total_clicks, 1);
  assert.equal(report.total_conversions, 4);
  const hubPerf = report.partners.find((p) => p.partner_code === 'NAIROBIHUB')!;
  assert.equal(hubPerf.r2_synced_images_count, 4); // One original image plus the three-image batch below.
  assert.equal(hubPerf.clicks_count, 1);
  assert.equal(hubPerf.conversions_count, 4);
  assert.equal(hubPerf.net_commission_minor, 33000); // 9000 (ORD-EXT-EXPIRED) + 9000 + 15000 (ORD-EXT-101 reversed to 0)
  assert.equal(hubPerf.settled_commission_minor, 24000);

  const cancellationReport = [
    'external_order_id,order_total_minor,commission_minor,category,status,converted_at,notes',
    `ORD-RPT-201,100000,0,General,RETURNED,${nowIso},Customer return`,
    `ORD-RPT-202,200000,0,Electronics,CANCELLED,${nowIso},Order cancelled`,
  ].join('\n');
  const cancellationImport = await callApi(env, 'POST', `/api/v2/partners/${partnerA.id}/conversions/import`, {
    token: 'tok_a',
    body: { format: 'CSV', payload: cancellationReport, idempotency_key: 'idem_imp_conv_cancel' },
  });
  assert.equal(cancellationImport.status, 201);
  assert.equal(cancellationImport.json.reversed_count, 2);
  const cancelledConversions = sqlite
    .prepare(`SELECT external_order_id, status FROM partner_conversions WHERE partner_id = ? AND external_order_id IN (?, ?) ORDER BY external_order_id`)
    .all(partnerA.id, 'ORD-RPT-201', 'ORD-RPT-202') as Array<{ external_order_id: string; status: string }>;
  assert.deepEqual(cancelledConversions.map((row) => ({ ...row })), [
    { external_order_id: 'ORD-RPT-201', status: 'REVERSED' },
    { external_order_id: 'ORD-RPT-202', status: 'REVERSED' },
  ]);
  const repeatedCancellationImport = await callApi(env, 'POST', `/api/v2/partners/${partnerA.id}/conversions/import`, {
    token: 'tok_a',
    body: { format: 'CSV', payload: cancellationReport, idempotency_key: 'idem_imp_conv_cancel_replay' },
  });
  assert.equal(repeatedCancellationImport.status, 201);
  assert.equal(repeatedCancellationImport.json.reversed_count, 0);


  sqlite.close();
});


test('Partner & Affiliate resource authorization isolates branch-owned partners, schedules, conversions and settlements', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  try {
    seedAccount(sqlite, { uid: 'biz_partner_branch', username: 'partnerbranch', token: 'tok_partner_branch' });
    const nowIso = new Date().toISOString();
    sqlite.prepare(`
      INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, 'branch_b', ?, 'BR-B', 'Branch B', 0, 1, ?, ?)
    `).run('biz_partner_branch', 'ent_biz_partner_branch', nowIso, nowIso);
    const vendorProfileRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
      .get('biz_partner_branch') as { vendor_profile: string };
    const vendorProfile = JSON.parse(vendorProfileRow.vendor_profile) as Record<string, unknown>;
    vendorProfile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(vendorProfile), 'biz_partner_branch');

    const partnerBody = (branchId: string, code: string) => ({
      branch_id: branchId,
      partner_code: code,
      name: code,
      listing_type: 'partner',
      status: 'ACTIVE',
      feed_format: 'CSV',
      deep_link_base_url: 'https://partner.example.com/go',
      settlement_channel: 'bank',
      idempotency_key: 'shared-partner-create',
    });
    const mainPartnerRes = await callApi(env, 'POST', '/api/v2/partners', {
      token: 'tok_partner_branch', body: partnerBody('main', 'MAIN_PARTNER'),
    });
    const branchBPartnerRes = await callApi(env, 'POST', '/api/v2/partners', {
      token: 'tok_partner_branch', body: partnerBody('branch_b', 'BRANCH_B_PARTNER'),
    });
    assert.equal(mainPartnerRes.status, 201, JSON.stringify(mainPartnerRes.json));
    assert.equal(branchBPartnerRes.status, 201, JSON.stringify(branchBPartnerRes.json));
    const mainPartner = mainPartnerRes.json.partner as { id: string; branch_id: string };
    const branchBPartner = branchBPartnerRes.json.partner as { id: string; branch_id: string };
    assert.notEqual(mainPartner.id, branchBPartner.id);
    assert.equal(mainPartner.branch_id, 'main');
    assert.equal(branchBPartner.branch_id, 'branch_b');

    const mainRule = await callApi(env, 'POST', '/api/v2/partners/rules', {
      token: 'tok_partner_branch',
      body: {
        branch_id: 'main', rule_key: 'PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES',
        value_int: 60, effective_from: '2026-12-01', idempotency_key: 'shared-partner-rule',
      },
    });
    const branchBRule = await callApi(env, 'POST', '/api/v2/partners/rules', {
      token: 'tok_partner_branch',
      body: {
        branch_id: 'branch_b', rule_key: 'PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES',
        value_int: 180, effective_from: '2026-12-01', idempotency_key: 'shared-partner-rule',
      },
    });
    assert.equal(mainRule.status, 201, JSON.stringify(mainRule.json));
    assert.equal(branchBRule.status, 201, JSON.stringify(branchBRule.json));
    const ruleRows = sqlite.prepare(
      'SELECT branch_id, value_int FROM partner_rules WHERE business_id = ? AND rule_key = ? ORDER BY branch_id'
    ).all('biz_partner_branch', 'PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES') as Array<{ branch_id: string; value_int: number }>;
    assert.deepEqual(ruleRows.map((row) => ({ ...row })), [
      { branch_id: 'branch_b', value_int: 180 },
      { branch_id: 'main', value_int: 60 },
    ]);
    const mainRulesRead = await callApi(env, 'GET', '/api/v2/partners/rules?branch_id=main', {
      token: 'tok_partner_branch',
    });
    const branchBRulesRead = await callApi(env, 'GET', '/api/v2/partners/rules?branch_id=branch_b', {
      token: 'tok_partner_branch',
    });
    assert.equal(mainRulesRead.status, 200);
    assert.equal(branchBRulesRead.status, 200);
    assert.equal((mainRulesRead.json.config as { default_freshness_ttl_minutes: number }).default_freshness_ttl_minutes, 60);
    assert.equal((branchBRulesRead.json.config as { default_freshness_ttl_minutes: number }).default_freshness_ttl_minutes, 180);

    const wrongSchedule = await callApi(env, 'POST', '/api/v2/partners/schedules', {
      token: 'tok_partner_branch',
      body: {
        branch_id: 'main', partner_id: branchBPartner.id, category: '*', rate_bps: 500,
        effective_from: '2026-12-01', idempotency_key: 'wrong-branch-schedule',
      },
    });
    assert.equal(wrongSchedule.status, 409);
    const mainSchedule = await callApi(env, 'POST', '/api/v2/partners/schedules', {
      token: 'tok_partner_branch',
      body: {
        branch_id: 'main', partner_id: mainPartner.id, category: '*', rate_bps: 500,
        effective_from: '2026-12-01', idempotency_key: 'main-branch-schedule',
      },
    });
    const branchBSchedule = await callApi(env, 'POST', '/api/v2/partners/schedules', {
      token: 'tok_partner_branch',
      body: {
        branch_id: 'branch_b', partner_id: branchBPartner.id, category: '*', rate_bps: 500,
        effective_from: '2026-12-01', idempotency_key: 'branch-b-schedule',
      },
    });
    assert.equal(mainSchedule.status, 201, JSON.stringify(mainSchedule.json));
    assert.equal(branchBSchedule.status, 201, JSON.stringify(branchBSchedule.json));

    const patchBranchB = await callApi(env, 'PATCH', `/api/v2/partners/${branchBPartner.id}`, {
      token: 'tok_partner_branch',
      body: { name: 'Branch B Partner Updated', idempotency_key: 'patch-branch-b' },
    });
    assert.equal(patchBranchB.status, 200, JSON.stringify(patchBranchB.json));
    const branchAfterPatch = sqlite.prepare(
      'SELECT branch_id, name FROM partners WHERE id = ? AND business_id = ?'
    ).get(branchBPartner.id, 'biz_partner_branch') as { branch_id: string; name: string };
    assert.equal(branchAfterPatch.branch_id, 'branch_b');
    assert.equal(branchAfterPatch.name, 'Branch B Partner Updated');

    const wrongFeedImport = await callApi(env, 'POST', `/api/v2/partners/${branchBPartner.id}/feeds/import`, {
      token: 'tok_partner_branch',
      body: { branch_id: 'main', format: 'CSV', payload: 'sku,title\nX,Test', idempotency_key: 'wrong-feed-branch' },
    });
    assert.equal(wrongFeedImport.status, 409);
    const wrongEnqueue = await callApi(env, 'POST', `/api/v2/partners/${branchBPartner.id}/feeds/enqueue-sync`, {
      token: 'tok_partner_branch', body: { branch_id: 'main', idempotency_key: 'wrong-enqueue-branch' },
    });
    assert.equal(wrongEnqueue.status, 409);
    const wrongImages = await callApi(env, 'POST', `/api/v2/partners/${branchBPartner.id}/images/sync`, {
      token: 'tok_partner_branch', body: { branch_id: 'main' },
    });
    assert.equal(wrongImages.status, 409);
    const wrongClick = await callApi(env, 'POST', '/api/v2/partners/clicks/sign', {
      token: 'tok_partner_branch',
      body: { branch_id: 'main', partner_id: branchBPartner.id, target_url: 'https://partner.example.com/item' },
    });
    assert.equal(wrongClick.status, 409);

    const wrongPostback = await callApi(env, 'POST', '/api/v2/partners/postback', {
      token: 'tok_partner_branch',
      body: {
        branch_id: 'main', partner_id: branchBPartner.id, external_order_id: 'WRONG-BRANCH-ORDER',
        order_total_minor: 100000, idempotency_key: 'wrong-postback-branch',
      },
    });
    assert.equal(wrongPostback.status, 409);

    const reportCsv = (orderId: string) => [
      'external_order_id,order_total_minor,commission_minor,category,status,converted_at',
      `${orderId},100000,5000,General,APPROVED,${nowIso}`,
    ].join('\n');
    const mainImport = await callApi(env, 'POST', `/api/v2/partners/${mainPartner.id}/conversions/import`, {
      token: 'tok_partner_branch',
      body: { branch_id: 'main', format: 'CSV', payload: reportCsv('MAIN-ORDER'), idempotency_key: 'shared-conversion-import' },
    });
    const branchBImport = await callApi(env, 'POST', `/api/v2/partners/${branchBPartner.id}/conversions/import`, {
      token: 'tok_partner_branch',
      body: { branch_id: 'branch_b', format: 'CSV', payload: reportCsv('BRANCH-B-ORDER'), idempotency_key: 'shared-conversion-import' },
    });
    assert.equal(mainImport.status, 201, JSON.stringify(mainImport.json));
    assert.equal(branchBImport.status, 201, JSON.stringify(branchBImport.json));
    const branchBConversion = sqlite.prepare(
      'SELECT id FROM partner_conversions WHERE business_id = ? AND partner_id = ? AND branch_id = ? LIMIT 1'
    ).get('biz_partner_branch', branchBPartner.id, 'branch_b') as { id: string };

    const wrongConversionImport = await callApi(env, 'POST', `/api/v2/partners/${branchBPartner.id}/conversions/import`, {
      token: 'tok_partner_branch',
      body: { branch_id: 'main', format: 'CSV', payload: reportCsv('FOREIGN-ORDER'), idempotency_key: 'wrong-conversion-branch' },
    });
    assert.equal(wrongConversionImport.status, 409);
    const wrongReverse = await callApi(env, 'POST', `/api/v2/partners/conversions/${branchBConversion.id}/reverse`, {
      token: 'tok_partner_branch',
      body: { branch_id: 'main', reason: 'Must not reverse another branch.', idempotency_key: 'wrong-reverse-branch' },
    });
    assert.equal(wrongReverse.status, 404);
    const branchBReverse = await callApi(env, 'POST', `/api/v2/partners/conversions/${branchBConversion.id}/reverse`, {
      token: 'tok_partner_branch',
      body: { branch_id: 'branch_b', reason: 'Branch B return.', idempotency_key: 'shared-reverse-key' },
    });
    assert.equal(branchBReverse.status, 200, JSON.stringify(branchBReverse.json));

    const wrongReconImport = await callApi(env, 'POST', `/api/v2/partners/${branchBPartner.id}/reconciliations/import`, {
      token: 'tok_partner_branch',
      body: { branch_id: 'main', period_ym: nowIso.slice(0, 7), format: 'CSV', payload: reportCsv('BRANCH-B-ORDER'), idempotency_key: 'wrong-recon-branch' },
    });
    assert.equal(wrongReconImport.status, 409);
    const reconCsv = [
      'external_order_id,order_total_minor,commission_minor,status,converted_at',
      `BRANCH-B-ORDER,100000,5000,APPROVED,${nowIso}`,
    ].join('\n');
    const reconImport = await callApi(env, 'POST', `/api/v2/partners/${branchBPartner.id}/reconciliations/import`, {
      token: 'tok_partner_branch',
      body: {
        branch_id: 'branch_b', period_ym: nowIso.slice(0, 7), statement_ref: 'BRANCH-B-STMT',
        format: 'CSV', payload: reconCsv, idempotency_key: 'branch-b-recon-import',
      },
    });
    assert.equal(reconImport.status, 201, JSON.stringify(reconImport.json));
    const recon = reconImport.json.reconciliation as { id: string };
    const wrongSettle = await callApi(env, 'POST', `/api/v2/partners/reconciliations/${recon.id}/settle`, {
      token: 'tok_partner_branch',
      body: { branch_id: 'main', amount_minor: 5000, idempotency_key: 'wrong-settle-branch' },
    });
    assert.equal(wrongSettle.status, 404);
    const branchBSettle = await callApi(env, 'POST', `/api/v2/partners/reconciliations/${recon.id}/settle`, {
      token: 'tok_partner_branch',
      body: { branch_id: 'branch_b', amount_minor: 5000, settlement_channel: 'bank', idempotency_key: 'branch-b-settle' },
    });
    assert.equal(branchBSettle.status, 200, JSON.stringify(branchBSettle.json));

  } finally {
    sqlite.close();
  }
});

test('Partner image feed batches bounded image-sync job enqueues', async () => {
  const { sqlite, env, db } = createMigratedTestEnv();
  try {
    seedAccount(sqlite, { uid: 'biz_partner_image_batch', username: 'partnerimagebatch', token: 'tok_partner_image_batch' });
    const nowIso = new Date().toISOString();
    sqlite.prepare(
      `INSERT INTO canonical_catalog (
        id, name, standard_name, canonical_key, department, category, brand,
        unit, unit_of_measure, specs, ref_price, ref_price_minor, barcode, gtin,
        verification_status, status, created_at, updated_at
      ) VALUES (
        'canon_partner_image_batch', 'Synthetic Partner Image Batch', 'Synthetic Partner Image Batch',
        'synthetic_partner_image_batch', 'Accessories', 'Accessories', 'BatchBrand',
        'unit', 'unit', 'test', 10, 1000, '4006381333931', '4006381333931',
        'VERIFIED', 'ACTIVE', ?, ?
      )`
    ).run(nowIso, nowIso);

    const partnerRes = await callApi(env, 'POST', '/api/v2/partners', {
      token: 'tok_partner_image_batch',
      body: {
        partner_code: 'IMAGE_BATCH_PARTNER',
        name: 'Image Batch Partner',
        listing_type: 'partner',
        status: 'ACTIVE',
        feed_format: 'CSV',
        deep_link_base_url: 'https://partner.example.com/go',
        settlement_channel: 'bank',
        idempotency_key: 'create-image-batch-partner',
      },
    });
    assert.equal(partnerRes.status, 201, JSON.stringify(partnerRes.json));
    const partner = partnerRes.json.partner as { id: string };

    const multiImageFeed = [
      'sku,gtin,title,brand,category,unit,price,stock,url,image_url',
      ...Array.from({ length: 11 }, (_, index) => {
        const n = index + 1;
        return `BATCH-IMG-${n},4006381333931,Synthetic Partner Image ${n},BatchBrand,Accessories,unit,1000,5,https://partner.example.com/batch-${n},https://cdn.example.com/batch-${n}.jpg`;
      }),
    ].join('\n');
    const batchesBeforeImageImport = db.getTelemetry().batchesExecuted;
    const imageImport = await callApi(env, 'POST', `/api/v2/partners/${partner.id}/feeds/import`, {
      token: 'tok_partner_image_batch',
      body: { format: 'CSV', payload: multiImageFeed, idempotency_key: 'X'.repeat(100) + 'A'.repeat(28) },
    });
    assert.equal(imageImport.status, 201, JSON.stringify(imageImport.json));
    assert.equal(imageImport.json.matched_canonical, 11);
    const listingIdempotency = sqlite.prepare(
      `SELECT COUNT(*) AS total, COUNT(DISTINCT idempotency_key) AS distinct_keys
       FROM commerce_network_listings WHERE business_id = ? AND partner_code = ?`
    ).get('biz_partner_image_batch', 'IMAGE_BATCH_PARTNER') as { total: number; distinct_keys: number };
    assert.equal(listingIdempotency.total, 11);
    assert.equal(listingIdempotency.distinct_keys, 11, 'each listing must retain a unique idempotency key');
    const sellerMappingIdempotency = sqlite.prepare(
      `SELECT COUNT(*) AS total, COUNT(DISTINCT idempotency_key) AS distinct_keys,
              MAX(length(idempotency_key)) AS max_key_length
       FROM canonical_seller_mappings WHERE business_id = ? AND partner_code = ?`
    ).get('biz_partner_image_batch', 'IMAGE_BATCH_PARTNER') as {
      total: number; distinct_keys: number; max_key_length: number;
    };
    assert.equal(sellerMappingIdempotency.total, 11);
    assert.equal(sellerMappingIdempotency.distinct_keys, 11, 'each seller mapping must retain a unique key with a 128-character request key');
    assert.ok(sellerMappingIdempotency.max_key_length <= 128);
    const listingKeyLength = sqlite.prepare(
      `SELECT MAX(length(idempotency_key)) AS max_key_length
       FROM commerce_network_listings WHERE business_id = ? AND partner_code = ?`
    ).get('biz_partner_image_batch', 'IMAGE_BATCH_PARTNER') as { max_key_length: number };
    assert.ok(listingKeyLength.max_key_length <= 128);
    assert.equal(imageImport.json.queued_moderation, 0);
    assert.equal(imageImport.json.images_queued, 11);
    const imageJobIds = imageImport.json.image_sync_job_ids as string[];
    assert.equal(imageJobIds.length, 3, 'eleven images should retain three five-item-bounded image jobs');
    assert.equal(
      db.getTelemetry().batchesExecuted - batchesBeforeImageImport,
      2,
      'one feed persistence batch plus one bounded image-job enqueue batch should serve the import'
    );
    const persistedImageJobs = sqlite.prepare(
      `SELECT id, payload FROM jobs WHERE id IN (${imageJobIds.map(() => '?').join(', ')})`
    ).all(...imageJobIds) as Array<{ id: string; payload: string }>;
    assert.equal(persistedImageJobs.length, 3);
    assert.equal(
      persistedImageJobs.reduce((total, job) => total + (JSON.parse(job.payload) as { item_ids: string[] }).item_ids.length, 0),
      11
    );

    const unmatchedFeed = [
      'sku,gtin,title,brand,category,unit,price,stock,url,image_url',
      'UNMATCHED-1,,Unique Unmatched Item Alpha,UnknownBrand,Novelty,unit,500,2,https://partner.example.com/unmatched-1,',
      'UNMATCHED-2,,Unique Unmatched Item Beta,UnknownBrand,Novelty,unit,600,3,https://partner.example.com/unmatched-2,',
    ].join('\n');
    const unmatchedImport = await callApi(env, 'POST', `/api/v2/partners/${partner.id}/feeds/import`, {
      token: 'tok_partner_image_batch',
      body: { format: 'CSV', payload: unmatchedFeed, idempotency_key: 'U'.repeat(128) },
    });
    assert.equal(unmatchedImport.status, 201, JSON.stringify(unmatchedImport.json));
    assert.equal(unmatchedImport.json.queued_moderation, 2);
    const moderationIdempotency = sqlite.prepare(
      `SELECT COUNT(*) AS total, COUNT(DISTINCT idempotency_key) AS distinct_keys
       FROM canonical_moderation_queue WHERE business_id = ? AND partner_code = ?`
    ).get('biz_partner_image_batch', 'IMAGE_BATCH_PARTNER') as { total: number; distinct_keys: number };
    assert.equal(moderationIdempotency.total, 2);
    assert.equal(moderationIdempotency.distinct_keys, 2, 'each moderation item must retain a unique idempotency key');
    const moderationKeyLength = sqlite.prepare(
      `SELECT MAX(length(idempotency_key)) AS max_key_length
       FROM canonical_moderation_queue WHERE business_id = ? AND partner_code = ?`
    ).get('biz_partner_image_batch', 'IMAGE_BATCH_PARTNER') as { max_key_length: number };
    assert.ok(moderationKeyLength.max_key_length <= 128);
  } finally {
    sqlite.close();
  }
});
