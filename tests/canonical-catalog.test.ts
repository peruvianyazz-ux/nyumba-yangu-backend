import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';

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
      const row = sqlite.prepare(sql).get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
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
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
              Record<string, unknown>
            >;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(st.bound as never[])) as {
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

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedAccount(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; isAdmin?: boolean }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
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
      opts.isAdmin ? 1 : 0,
      opts.isAdmin ? 'admin' : 'vendor',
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

async function callApi(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    token?: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (opts.method !== 'GET') headers['Content-Type'] = 'application/json';
  const req = new Request(`https://worker.test${opts.path}`, {
    method: opts.method,
    headers,
    body: opts.method === 'GET' ? undefined : JSON.stringify(opts.body ?? {}),
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

test('Canonical Product Catalogue network: schema, aliases/synonyms, seller mapping, moderation queue & 3 listing types', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'admin_1', username: 'platform_admin', token: 'tok_admin', isAdmin: true });
  seedAccount(sqlite, { uid: 'biz_seller_1', username: 'mwea_mart', token: 'tok_seller_1' });
  seedAccount(sqlite, { uid: 'biz_partner_2', username: 'partner_dist', token: 'tok_partner_2' });

  // 1) Seeded regulatory classes are effective-dated & NEEDS_VERIFICATION
  const regRes = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/regulatory-classes',
  });
  assert.equal(regRes.status, 200);
  const regClasses = regRes.json.regulatory_classes as Array<Record<string, unknown>>;
  assert.ok(regClasses.some((r) => r.class_code === 'GENERAL_FOOD_BEVERAGE'));
  assert.ok(regClasses.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2) Non-admin vendor cannot curate global canonical catalog (403)
  const forbiddenCurate = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/items',
    token: 'tok_seller_1',
    idempotencyKey: 'idem_forb_1',
    body: { standard_name: 'Unauthorized Item' },
  });
  assert.equal(forbiddenCurate.status, 403);

  // 3) Admin creates formal canonical item with GTIN, manufacturer, packaging hierarchy, images, provenance
  const createCanon = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/items',
    token: 'tok_admin',
    idempotencyKey: 'idem_canon_pishori',
    body: {
      standard_name: 'Pishori Rice',
      gtin: '6161100140011',
      brand: 'Mwea Millers',
      manufacturer: 'Mwea Cooperative Millers',
      department: 'Pantry & Kitchen',
      category: 'Grains & Cereals',
      unit_of_measure: 'kg',
      regulatory_class_code: 'GENERAL_FOOD_BEVERAGE',
      ref_price_minor: 24000,
      attributes: { variety: 'Pishori', origin: 'Kirinyaga' },
      packaging_hierarchy: [
        { level_name: '1kg Retail Bag', uom: 'kg', qty_in_base: 1, gtin: '6161100140011' },
        { level_name: '25kg Sack', uom: 'sack', qty_in_base: 25 },
      ],
      images: [{ url: '/assets/event-backdrop.webp', alt: 'Pishori Rice', role: 'primary' }],
      source_provenance: { source_system: 'ke_gs1_import', source_ref: 'BATCH-2026-01' },
    },
  });
  assert.equal(createCanon.status, 201);
  const canonItem = createCanon.json.item as Record<string, unknown>;
  const canonId = String(canonItem.id);
  assert.equal(canonItem.gtin, '6161100140011');
  assert.equal(canonItem.manufacturer, 'Mwea Cooperative Millers');
  assert.equal(canonItem.regulatory_class_code, 'GENERAL_FOOD_BEVERAGE');
  assert.equal(canonItem.ref_price_minor, 24000);

  // 4) Both "rice pishori" and "pishori rice" and "mchele pishori" resolve to the same canonical product
  const resOrderA = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/resolve?q=rice+pishori',
  });
  const resOrderB = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/resolve?q=pishori+rice',
  });
  const resSwahili = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/resolve?q=mchele+pishori',
  });
  assert.equal(resOrderA.status, 200);
  assert.equal((resOrderA.json.canonical_item as Record<string, unknown>).id, canonId);
  assert.equal((resOrderB.json.canonical_item as Record<string, unknown>).id, canonId);
  assert.equal((resSwahili.json.canonical_item as Record<string, unknown>).id, canonId);

  // 5) Seller submits item with own SKU & original description -> auto-maps & preserves original_description
  const sellerMapRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/seller-mappings',
    token: 'tok_seller_1',
    idempotencyKey: 'idem_map_1',
    body: {
      listing_type: 'direct_vendor',
      seller_identifier_type: 'SKU_CODE',
      seller_identifier: 'MWEA-RICE-001',
      original_description: 'Rice Pishori Kirinyaga Special Pack',
      original_brand: 'Mwea Millers',
      original_unit: 'kg',
      gtin: '6161100140011',
      unit_price_minor: 23500,
    },
  });
  assert.equal(sellerMapRes.status, 201);
  assert.equal(sellerMapRes.json.status, 'MAPPED');
  const savedMapping = sellerMapRes.json.mapping as Record<string, unknown>;
  assert.equal(savedMapping.canonical_id, canonId);
  assert.equal(savedMapping.original_description, 'Rice Pishori Kirinyaga Special Pack');

  // Idempotency replay returns same mapping
  const sellerMapReplay = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/seller-mappings',
    token: 'tok_seller_1',
    idempotencyKey: 'idem_map_1',
    body: {
      listing_type: 'direct_vendor',
      seller_identifier_type: 'SKU_CODE',
      seller_identifier: 'MWEA-RICE-001',
      original_description: 'Changed text ignored on replay',
    },
  });
  assert.equal(
    (sellerMapReplay.json.mapping as Record<string, unknown>).original_description,
    'Rice Pishori Kirinyaga Special Pack'
  );

  // 6) Partner submits unmatched item -> enters moderation queue with suggested matches & preserved original_description
  const partnerQueueRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/seller-mappings',
    token: 'tok_partner_2',
    idempotencyKey: 'idem_map_partner_unmatched',
    body: {
      listing_type: 'partner',
      partner_code: 'partner_dist_ke',
      seller_identifier_type: 'PARTNER_ITEM_ID',
      seller_identifier: 'PRT-RICE-882',
      original_description: 'Kirinyaga Golden Pishori Long Grain Select',
      original_unit: 'kg',
      unit_price_minor: 25500,
    },
  });
  assert.equal(partnerQueueRes.status, 202);
  assert.equal(partnerQueueRes.json.status, 'QUEUED_FOR_MODERATION');
  const queueItem = partnerQueueRes.json.queue_item as Record<string, unknown>;
  const queueId = String(queueItem.id);
  assert.equal(queueItem.original_description, 'Kirinyaga Golden Pishori Long Grain Select');
  const suggestions = queueItem.suggested_matches as Array<Record<string, unknown>>;
  assert.ok(suggestions.length >= 1);
  assert.equal(suggestions[0].canonical_id, canonId);

  // Cross-tenant isolation: seller_1 cannot read partner_2's moderation queue
  const crossTenantQueue = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/moderation-queue?business_id=biz_partner_2',
    token: 'tok_seller_1',
  });
  assert.equal(crossTenantQueue.status, 403);

  // Non-admin cannot resolve moderation queue (403)
  const forbiddenResolve = await callApi(env, {
    method: 'POST',
    path: `/api/v2/canonical-catalog/moderation-queue/${queueId}/resolve`,
    token: 'tok_partner_2',
    idempotencyKey: 'idem_res_forb',
    body: { action: 'APPROVE_LINK', canonical_id: canonId },
  });
  assert.equal(forbiddenResolve.status, 403);

  // Admin approves & links queued item, preserving partner original description & creating alias
  const approveRes = await callApi(env, {
    method: 'POST',
    path: `/api/v2/canonical-catalog/moderation-queue/${queueId}/resolve`,
    token: 'tok_admin',
    idempotencyKey: 'idem_res_approve',
    body: {
      action: 'APPROVE_LINK',
      canonical_id: canonId,
      create_alias: true,
      resolution_note: 'Verified Kirinyaga Pishori match',
    },
  });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.json.status, 'APPROVED_LINKED');
  assert.equal(approveRes.json.preserved_original_description, 'Kirinyaga Golden Pishori Long Grain Select');

  const canonicalItemsRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/items?q=Kirinyaga',
    token: 'tok_seller_1',
  });
  assert.equal(canonicalItemsRead.status, 200);
  assert.ok((canonicalItemsRead.json.items as Array<Record<string, unknown>>).some((item) => item.id === canonId));

  const canonicalAliasesRead = await callApi(env, {
    method: 'GET',
    path: `/api/v2/canonical-catalog/aliases?canonical_id=${encodeURIComponent(canonId)}`,
    token: 'tok_seller_1',
  });
  assert.equal(canonicalAliasesRead.status, 200);
  assert.ok((canonicalAliasesRead.json.aliases as Array<Record<string, unknown>>).some((alias) => alias.canonical_id === canonId));

  const canonicalSynonymsRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/synonyms',
    token: 'tok_seller_1',
  });
  assert.equal(canonicalSynonymsRead.status, 200);
  assert.ok((canonicalSynonymsRead.json.synonyms as Array<Record<string, unknown>>).some((synonym) => synonym.source_term === 'mchele'));

  // Branch-limited owner sees only the assigned branch's moderation queue items.
  const branchQueueRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/moderation-queue?status=ALL',
    token: 'tok_seller_1',
  });
  assert.equal(branchQueueRead.status, 200);
  const branchQueue = branchQueueRead.json.queue as Array<Record<string, unknown>>;
  assert.ok(branchQueue.some((item) => item.id === 'queue_seller_branch_b'));
  assert.ok(!branchQueue.some((item) => item.id === 'queue_seller_main'));

  // Verify the newly approved alias resolves automatically now
  const resolvedByApprovedAlias = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/resolve?q=Kirinyaga+Golden+Pishori+Long+Grain+Select',
  });
  assert.equal(
    (resolvedByApprovedAlias.json.canonical_item as Record<string, unknown>).id,
    canonId
  );

  // 7) Three listing types: direct_vendor, partner, affiliate — partner & affiliate NEVER present platform-controlled inventory
  const directListing = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/listings',
    token: 'tok_seller_1',
    idempotencyKey: 'idem_lst_direct',
    body: {
      canonical_id: canonId,
      seller_mapping_id: savedMapping.id,
      listing_type: 'direct_vendor',
      seller_identifier: 'MWEA-RICE-001',
      seller_description: 'Rice Pishori Kirinyaga Special Pack',
      shop_name: 'Mwea Direct Store',
      price_minor: 23500,
      reported_available_qty: 30,
    },
  });
  assert.equal(directListing.status, 201);
  assert.equal((directListing.json.listing as Record<string, unknown>).platform_controlled_stock, true);

  const partnerListing = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/listings',
    token: 'tok_partner_2',
    idempotencyKey: 'idem_lst_partner',
    body: {
      canonical_id: canonId,
      listing_type: 'partner',
      partner_code: 'partner_dist_ke',
      seller_identifier: 'PRT-RICE-882',
      seller_description: 'Kirinyaga Golden Pishori Long Grain Select',
      shop_name: 'Partner Wholesale Network',
      price_minor: 22900,
      reported_available_qty: 100,
      external_offer_url: 'https://partner.example.co.ke/offers/prt-rice-882',
    },
  });
  assert.equal(partnerListing.status, 201);
  const pOffer = partnerListing.json.listing as Record<string, unknown>;
  assert.equal(pOffer.platform_controlled_stock, false);
  assert.equal(pOffer.can_reserve_platform_stock, false);
  assert.equal(pOffer.stock_control_mode, 'PARTNER_EXTERNAL_UNCONTROLLED');

  const affiliateListing = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/listings',
    token: 'tok_partner_2',
    idempotencyKey: 'idem_lst_aff',
    body: {
      canonical_id: canonId,
      listing_type: 'affiliate',
      partner_code: 'aff_supermarket',
      seller_identifier: 'AFF-991',
      seller_description: 'Supermarket Pishori 1kg Deal',
      shop_name: 'National Retail Partner',
      price_minor: 24500,
      reported_available_qty: 500,
      external_offer_url: 'https://affiliate.example.co.ke/pishori-deal',
    },
  });
  assert.equal(affiliateListing.status, 201);
  const aOffer = affiliateListing.json.listing as Record<string, unknown>;
  assert.equal(aOffer.platform_controlled_stock, false);
  assert.equal(aOffer.can_reserve_platform_stock, false);
  assert.equal(aOffer.reported_available_qty, null);
  assert.equal(aOffer.stock_control_mode, 'AFFILIATE_REFERRAL_NO_INVENTORY');

  // Fetch grouped consumer offers and assert platform_controlled_offers_count === 1 (only direct_vendor)
  const offersRes = await callApi(env, {
    method: 'GET',
    path: `/api/v2/canonical-catalog/offers?canonical_id=${encodeURIComponent(canonId)}`,
  });
  assert.equal(offersRes.status, 200);
  const summary = offersRes.json.summary as Record<string, number>;
  assert.equal(summary.total_offers, 3);
  assert.equal(summary.direct_vendor_count, 1);
  assert.equal(summary.partner_count, 1);
  assert.equal(summary.affiliate_count, 1);
  assert.equal(summary.platform_controlled_offers_count, 1);

  // Verify SQLite CHECK constraint forbids inserting a partner or affiliate row with platform_controlled_stock = 1
  assert.throws(() => {
    sqlite
      .prepare(
        `INSERT INTO commerce_network_listings (
          id, business_id, branch_id, canonical_id, listing_type, seller_identifier, seller_description,
          shop_name, price_minor, platform_controlled_stock, stock_control_mode, disclosure_text, created_at, updated_at
        ) VALUES ('bad_1', 'biz_partner_2', 'main', ?, 'affiliate', 'X', 'X', 'X', 1000, 1, 'AFFILIATE_REFERRAL_NO_INVENTORY', 'X', '2026-01-01', '2026-01-01')`
      )
      .run(canonId);
  });
  // Branch-scoped price rules and observations must not replay or mutate Main.
  const mainPriceRule = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/rules',
    token: 'tok_seller_1',
    idempotencyKey: 'shared-price-rule-key',
    body: {
      branch_id: 'main',
      rule_key: 'FRESHNESS_LIVE_MAX_HOURS',
      value_int: 24,
      unit: 'hours',
      effective_from: '2026-01-01',
    },
  });
  assert.equal(mainPriceRule.status, 201);

  const mainObservation = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/observations',
    token: 'tok_seller_1',
    idempotencyKey: 'shared-price-observation-key',
    body: {
      branch_id: 'main',
      canonical_id: canonId,
      listing_id: (directListing.json.listing as Record<string, unknown>).id,
      listing_type: 'direct_vendor',
      price_minor: 23000,
      availability_status: 'IN_STOCK',
      source_kind: 'LISTING_UPDATE',
    },
  });
  assert.equal(mainObservation.status, 201);

  // Branch isolation: the same raw idempotency key must not replay a mapping
  // or listing from Main into Branch B.
  const nowIso = new Date().toISOString();
  sqlite.prepare(
    `INSERT INTO branches (
       business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
     ) VALUES ('biz_seller_1', 'branch_b', 'ent_biz_seller_1', 'BR-B', 'Branch B', 0, 1, ?, ?)`
  ).run(nowIso, nowIso);
  const sellerUser = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
    .get('biz_seller_1') as { vendor_profile: string };
  const sellerProfile = JSON.parse(sellerUser.vendor_profile) as Record<string, unknown>;
  sellerProfile.branch_ids = ['main', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
    .run(JSON.stringify(sellerProfile), 'biz_seller_1');
  const nowBranchQueue = new Date().toISOString();
  sqlite.prepare(
    `INSERT INTO canonical_moderation_queue (
       id, business_id, branch_id, listing_type, seller_identifier_type,
       seller_identifier, original_description, status, created_at, updated_at
     ) VALUES
       ('queue_seller_main', 'biz_seller_1', 'main', 'direct_vendor', 'SKU_CODE',
        'MAIN-QUEUE-ITEM', 'Main branch queue item', 'PENDING', ?, ?),
       ('queue_seller_branch_b', 'biz_seller_1', 'branch_b', 'direct_vendor', 'SKU_CODE',
        'BRANCH-B-QUEUE-ITEM', 'Branch B queue item', 'PENDING', ?, ?)`
  ).run(nowBranchQueue, nowBranchQueue, nowBranchQueue, nowBranchQueue);
  sqlite.prepare(
    `INSERT INTO role_assignments (
       id, business_id, subject_uid, subject_type, staff_id, role_id,
       scope_type, scope_id, active, created_by, created_at, updated_at
     ) VALUES ('ra_catalog_branch_owner', 'biz_seller_1', 'biz_seller_1', 'user', NULL,
               'owner', 'branch', 'branch_b', 1, 'biz_seller_1', ?, ?)`
  ).run(nowIso, nowIso);

  const aliasCreate = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/aliases',
    token: 'tok_admin',
    idempotencyKey: 'canonical-alias-a15',
    body: {
      canonical_id: canonId,
      alias_text: 'Samsung Galaxy A15',
      source_kind: 'CURATED',
      verification_status: 'VERIFIED',
      active: true,
    },
  });
  assert.equal(aliasCreate.status, 201);

  const synonymCreate = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/synonyms',
    token: 'tok_admin',
    idempotencyKey: 'canonical-synonym-a15',
    body: {
      synonym_type: 'PHRASE',
      source_term: 'galaxy a15',
      target_term: 'samsung galaxy a15',
      verification_status: 'VERIFIED',
      active: true,
    },
  });
  assert.equal(synonymCreate.status, 201);

  const canonicalItemsRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/items?q=samsung%20galaxy%20a15',
    token: 'tok_seller_1',
  });
  assert.equal(canonicalItemsRead.status, 200);
  const canonicalItems = canonicalItemsRead.json.items as Array<Record<string, unknown>>;
  assert.ok(canonicalItems.some((item) => item.id === canonId));

  const canonicalAliasesRead = await callApi(env, {
    method: 'GET',
    path: `/api/v2/canonical-catalog/aliases?canonical_id=${canonId}`,
    token: 'tok_seller_1',
  });
  assert.equal(canonicalAliasesRead.status, 200);
  const canonicalAliases = canonicalAliasesRead.json.aliases as Array<Record<string, unknown>>;
  assert.ok(canonicalAliases.some((alias) => alias.alias_text === 'Samsung Galaxy A15'));

  const canonicalSynonymsRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/synonyms',
    token: 'tok_seller_1',
  });
  assert.equal(canonicalSynonymsRead.status, 200);
  const canonicalSynonyms = canonicalSynonymsRead.json.synonyms as Array<Record<string, unknown>>;
  assert.ok(canonicalSynonyms.some((synonym) => synonym.source_term === 'galaxy a15'));

  const denyOtherBranchCanonicalRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/items?branch_id=main',
    token: 'tok_seller_1',
  });
  assert.equal(denyOtherBranchCanonicalRead.status, 403);

  const branchMappingRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/seller-mappings',
    token: 'tok_seller_1',
    idempotencyKey: 'idem_map_1',
    body: {
      branch_id: 'branch_b',
      listing_type: 'direct_vendor',
      seller_identifier_type: 'SKU_CODE',
      seller_identifier: 'MWEA-RICE-BRANCH-B',
      original_description: 'Branch B Pishori Rice',
      original_brand: 'Mwea Millers',
      original_unit: 'kg',
      gtin: '6161100140011',
      unit_price_minor: 23600,
    },
  });
  assert.equal(branchMappingRes.status, 201);
  const branchMapping = branchMappingRes.json.mapping as Record<string, unknown>;
  assert.equal(branchMapping.branch_id, 'branch_b');
  assert.notEqual(branchMapping.id, savedMapping.id);

  const branchListingRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/listings',
    token: 'tok_seller_1',
    idempotencyKey: 'idem_lst_direct',
    body: {
      branch_id: 'branch_b',
      canonical_id: canonId,
      seller_mapping_id: branchMapping.id,
      listing_type: 'direct_vendor',
      seller_identifier: 'MWEA-RICE-BRANCH-B',
      seller_description: 'Branch B Pishori Rice',
      shop_name: 'Mwea Branch B Store',
      price_minor: 23600,
      reported_available_qty: 18,
    },
  });
  assert.equal(branchListingRes.status, 201);
  const branchListing = branchListingRes.json.listing as Record<string, unknown>;
  assert.equal(branchListing.branch_id, 'branch_b');
  assert.notEqual(branchListing.id, (directListing.json.listing as Record<string, unknown>).id);

  const branchPriceRule = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/rules',
    token: 'tok_seller_1',
    idempotencyKey: 'shared-price-rule-key',
    body: {
      branch_id: 'branch_b',
      rule_key: 'FRESHNESS_LIVE_MAX_HOURS',
      value_int: 18,
      unit: 'hours',
      effective_from: '2026-01-01',
    },
  });
  assert.equal(branchPriceRule.status, 201);
  const priceRuleRows = sqlite.prepare(
    `SELECT branch_id, value_int FROM price_intelligence_rules
     WHERE business_id = 'biz_seller_1' AND rule_key = 'FRESHNESS_LIVE_MAX_HOURS'
       AND effective_from = '2026-01-01' ORDER BY branch_id`
  ).all() as Array<{ branch_id: string; value_int: number }>;
  assert.deepEqual(
    priceRuleRows.map((row) => [row.branch_id, Number(row.value_int)]),
    [['branch_b', 18], ['main', 24]]
  );

  const branchObservation = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/observations',
    token: 'tok_seller_1',
    idempotencyKey: 'shared-price-observation-key',
    body: {
      branch_id: 'branch_b',
      canonical_id: canonId,
      listing_id: branchListing.id,
      listing_type: 'direct_vendor',
      price_minor: 22800,
      availability_status: 'IN_STOCK',
      source_kind: 'LISTING_UPDATE',
    },
  });
  assert.equal(branchObservation.status, 201);
  const branchObservationRow = sqlite.prepare(
    `SELECT branch_id, listing_id FROM canonical_price_history
     WHERE id = ? LIMIT 1`
  ).get(String((branchObservation.json.observation as Record<string, unknown>).id)) as {
    branch_id: string; listing_id: string;
  };
  assert.equal(branchObservationRow.branch_id, 'branch_b');
  assert.equal(branchObservationRow.listing_id, branchListing.id);

  const denyMainListingObservation = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/observations',
    token: 'tok_seller_1',
    idempotencyKey: 'cross-branch-observation-denied',
    body: {
      canonical_id: canonId,
      listing_id: (directListing.json.listing as Record<string, unknown>).id,
      listing_type: 'direct_vendor',
      price_minor: 22500,
      availability_status: 'IN_STOCK',
      source_kind: 'LISTING_UPDATE',
    },
  });
  assert.equal(denyMainListingObservation.status, 403);

  const denyGlobalPriceRule = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/rules',
    token: 'tok_seller_1',
    idempotencyKey: 'branch-global-price-rule-denied',
    body: {
      branch_id: '*',
      rule_key: 'FRESHNESS_LIVE_MAX_HOURS',
      value_int: 12,
      unit: 'hours',
      effective_from: '2026-01-01',
    },
  });
  assert.equal(denyGlobalPriceRule.status, 403);

  const branchMappingsRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/seller-mappings',
    token: 'tok_seller_1',
  });
  assert.equal(branchMappingsRead.status, 200);
  const branchMappings = branchMappingsRead.json.mappings as Array<Record<string, unknown>>;
  assert.equal(branchMappings.length, 1);
  assert.equal(branchMappings[0].branch_id, 'branch_b');
  assert.equal(branchMappings[0].seller_identifier, 'MWEA-RICE-BRANCH-B');

  const branchListingsRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/canonical-catalog/listings',
    token: 'tok_seller_1',
  });
  assert.equal(branchListingsRead.status, 200);
  const branchListings = branchListingsRead.json.listings as Array<Record<string, unknown>>;
  assert.equal(branchListings.length, 1);
  assert.equal(branchListings[0].branch_id, 'branch_b');

  const denyMainMappingUpdate = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/seller-mappings',
    token: 'tok_seller_1',
    idempotencyKey: 'cross-branch-mapping-update',
    body: {
      listing_type: 'direct_vendor',
      seller_identifier_type: 'SKU_CODE',
      seller_identifier: 'MWEA-RICE-001',
      original_description: 'Attempt to change Main mapping',
      gtin: '6161100140011',
    },
  });
  assert.equal(denyMainMappingUpdate.status, 403);

  const denyMainMappingLink = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/listings',
    token: 'tok_seller_1',
    idempotencyKey: 'cross-branch-mapping-link',
    body: {
      canonical_id: canonId,
      seller_mapping_id: savedMapping.id,
      listing_type: 'direct_vendor',
      seller_identifier: 'MWEA-RICE-BRANCH-B',
      seller_description: 'Cross-branch mapping link attempt',
      price_minor: 23600,
    },
  });
  assert.equal(denyMainMappingLink.status, 403);

  const denyMainListingUpdate = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/listings',
    token: 'tok_seller_1',
    idempotencyKey: 'cross-branch-listing-update',
    body: {
      id: (directListing.json.listing as Record<string, unknown>).id,
      canonical_id: canonId,
      seller_mapping_id: branchMapping.id,
      listing_type: 'direct_vendor',
      seller_identifier: 'MWEA-RICE-BRANCH-B',
      seller_description: 'Attempt to modify Main listing',
      price_minor: 23600,
    },
  });
  assert.equal(denyMainListingUpdate.status, 403);

  const secondCanonRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/items',
    token: 'tok_admin',
    idempotencyKey: 'idem_canon_unga',
    body: {
      standard_name: 'Sifted Maize Flour',
      gtin: '6161100140099',
      brand: 'Millers Choice',
      manufacturer: 'Millers Choice Kenya',
      department: 'Pantry & Kitchen',
      category: 'Flour & Baking',
      unit_of_measure: 'kg',
      regulatory_class_code: 'GENERAL_FOOD_BEVERAGE',
      ref_price_minor: 18000,
      attributes: { grain: 'maize', type: 'sifted' },
    },
  });
  assert.equal(secondCanonRes.status, 201);
  const secondCanonId = String((secondCanonRes.json.item as Record<string, unknown>).id);

  const sellerCannotEditGlobalSubstitutes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/substitutes',
    token: 'tok_seller_1',
    idempotencyKey: 'seller-global-substitute-denied',
    body: {
      canonical_id: canonId,
      substitute_canonical_id: secondCanonId,
      relation_type: 'ALTERNATIVE_BRAND',
    },
  });
  assert.equal(sellerCannotEditGlobalSubstitutes.status, 403);

  const adminSubstitute = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/substitutes',
    token: 'tok_admin',
    idempotencyKey: 'admin-global-substitute',
    body: {
      canonical_id: canonId,
      substitute_canonical_id: secondCanonId,
      relation_type: 'ALTERNATIVE_BRAND',
      unit_conversion_factor_milli: 1000,
      similarity_bps: 9000,
      bidirectional: true,
      verification_status: 'VERIFIED',
      reason: 'Equivalent pantry staple',
    },
  });
  assert.equal(adminSubstitute.status, 201);

  // Consumer price alerts are private to the authenticated session owner.
  const sellerAlertRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/alerts',
    token: 'tok_seller_1',
    idempotencyKey: 'shared-alert-create-key',
    body: {
      canonical_id: canonId,
      product_name_snapshot: 'Pishori Rice',
      alert_type: 'TARGET_PRICE',
      target_price_minor: 21000,
      channel: 'in_app',
    },
  });
  assert.equal(sellerAlertRes.status, 201);
  const sellerAlert = sellerAlertRes.json.alert as Record<string, unknown>;

  const partnerAlertRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/alerts',
    token: 'tok_partner_1',
    idempotencyKey: 'shared-alert-create-key',
    body: {
      canonical_id: canonId,
      product_name_snapshot: 'Pishori Rice',
      alert_type: 'TARGET_PRICE',
      target_price_minor: 19000,
      channel: 'in_app',
    },
  });
  assert.equal(partnerAlertRes.status, 201);
  const partnerAlert = partnerAlertRes.json.alert as Record<string, unknown>;
  assert.notEqual(sellerAlert.id, partnerAlert.id);

  const sellerAlertsRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/price-intelligence/alerts',
    token: 'tok_seller_1',
  });
  assert.equal(sellerAlertsRead.status, 200);
  const sellerAlerts = sellerAlertsRead.json.alerts as Array<Record<string, unknown>>;
  assert.equal(sellerAlerts.length, 1);
  assert.equal(sellerAlerts[0].id, sellerAlert.id);

  const partnerAlertsRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/price-intelligence/alerts',
    token: 'tok_partner_1',
  });
  assert.equal(partnerAlertsRead.status, 200);
  const partnerAlerts = partnerAlertsRead.json.alerts as Array<Record<string, unknown>>;
  assert.equal(partnerAlerts.length, 1);
  assert.equal(partnerAlerts[0].id, partnerAlert.id);

  const foreignAlertUpdate = await callApi(env, {
    method: 'PATCH',
    path: `/api/v2/price-intelligence/alerts/${String(sellerAlert.id)}`,
    token: 'tok_partner_1',
    idempotencyKey: 'foreign-alert-update',
    body: { status: 'PAUSED' },
  });
  assert.equal(foreignAlertUpdate.status, 404);

  const alertTriggerObservation = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/observations',
    token: 'tok_seller_1',
    idempotencyKey: 'alert-eval-trigger-price',
    body: {
      branch_id: 'branch_b',
      canonical_id: canonId,
      listing_id: branchListing.id,
      listing_type: 'direct_vendor',
      price_minor: 18000,
      availability_status: 'IN_STOCK',
      source_kind: 'LISTING_UPDATE',
    },
  });
  assert.equal(alertTriggerObservation.status, 201);

  const partnerEvaluation = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/alerts/evaluate',
    token: 'tok_partner_1',
    body: { canonical_id: canonId, owner_uid: 'biz_seller_1' },
  });
  assert.equal(partnerEvaluation.status, 200);
  const partnerEvalJson = partnerEvaluation.json;
  const partnerTriggers = partnerEvalJson.triggers as Array<Record<string, unknown>>;
  assert.ok(partnerTriggers.some((trigger) => trigger.alert_id === partnerAlert.id));
  assert.ok(!partnerTriggers.some((trigger) => trigger.alert_id === sellerAlert.id));

  const sellerEvaluation = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/alerts/evaluate',
    token: 'tok_seller_1',
    body: { canonical_id: canonId, owner_uid: 'biz_partner_1' },
  });
  assert.equal(sellerEvaluation.status, 200);
  const sellerEvalJson = sellerEvaluation.json;
  const sellerTriggers = sellerEvalJson.triggers as Array<Record<string, unknown>>;
  assert.ok(sellerTriggers.some((trigger) => trigger.alert_id === sellerAlert.id));
  assert.ok(!sellerTriggers.some((trigger) => trigger.alert_id === partnerAlert.id));
  const sellerDeliveryId = String(sellerTriggers[0].delivery_id);

  const ownAlertUpdate = await callApi(env, {
    method: 'PATCH',
    path: `/api/v2/price-intelligence/alerts/${String(sellerAlert.id)}`,
    token: 'tok_seller_1',
    idempotencyKey: 'own-alert-update',
    body: { status: 'PAUSED' },
  });
  assert.equal(ownAlertUpdate.status, 200);

  const foreignDeliveryRead = await callApi(env, {
    method: 'POST',
    path: `/api/v2/price-intelligence/alerts/deliveries/${sellerDeliveryId}/read`,
    token: 'tok_partner_1',
    body: {},
  });
  assert.equal(foreignDeliveryRead.status, 200);
  const unreadAfterForeignRead = sqlite.prepare(
    'SELECT read_at FROM price_alert_deliveries WHERE id = ?'
  ).get(sellerDeliveryId) as { read_at: string | null };
  assert.equal(unreadAfterForeignRead.read_at, null);

  const ownDeliveryRead = await callApi(env, {
    method: 'POST',
    path: `/api/v2/price-intelligence/alerts/deliveries/${sellerDeliveryId}/read`,
    token: 'tok_seller_1',
    body: {},
  });
  assert.equal(ownDeliveryRead.status, 200);
  const readAfterOwnerRead = sqlite.prepare(
    'SELECT read_at FROM price_alert_deliveries WHERE id = ?'
  ).get(sellerDeliveryId) as { read_at: string | null };
  assert.ok(readAfterOwnerRead.read_at);

});
