import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const queryLog: string[] = [];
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
    queryLog,
    prepare(sql: string) {
      queryLog.push(sql);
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
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as { changes?: number };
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
  const r2Objects = new Map<string, Uint8Array>();
  const mockR2 = {
    async put(key: string, val: ArrayBuffer | Uint8Array) {
      const bytes = val instanceof Uint8Array ? val : new Uint8Array(val);
      r2Objects.set(key, bytes);
    },
    async get(key: string) {
      const found = r2Objects.get(key);
      if (!found) return null;
      return {
        body: found,
        httpMetadata: { contentType: 'application/octet-stream' },
        async arrayBuffer() {
          return found.buffer.slice(found.byteOffset, found.byteOffset + found.byteLength);
        },
      };
    },
  };
  const env = {
    DB: db,
    VAULT_R2: mockR2,
    R2_SIGNING_SECRET: 'test-pharmacy-signing-secret',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env, r2Objects, queryLog: db.queryLog };
}

function seedBookshopTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Bookshop`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'School & Bookshop',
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
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'School & Bookshop', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Bookshop', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function apiCall(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  opts?: { idemKey?: string | null; staffId?: string; staffRole?: string }
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (opts?.staffId) headers['x-staff-id'] = opts.staffId;
  if (opts?.staffRole) headers['x-staff-role'] = opts.staffRole;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (opts?.idemKey !== null) {
      headers['Idempotency-Key'] = opts?.idemKey || `idem_${crypto.randomUUID()}`;
    }
  }
  await signStaffHeaders(env, headers);
  const req = new Request(`https://maze.local${pathname}`, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}


test('School & Bookshop: branch isolation, operation-scoped replay, linked ownership and consolidated ISBN controls', async () => {
  const { sqlite, env, queryLog } = createMigratedTestEnv();
  try {
    seedBookshopTenant(sqlite, { uid: 'biz_school_authz', username: 'schoolshop', token: 'tok_school_authz' });
    const user = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get('biz_school_authz') as { vendor_profile: string };
    const profile = JSON.parse(user.vendor_profile) as Record<string, unknown>;
    profile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(profile), 'biz_school_authz');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, 'branch_b', ?, 'B', 'Branch B Bookshop', 0, 1, ?, ?)`)
      .run('biz_school_authz', 'ent_biz_school_authz', now, now);

    const policyB = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/policies', {
      branch_id: 'branch_b', id: 'policy_branch_b', rule_key: 'SCHOOL_ORDER_MIN_DEPOSIT_BPS', value_int: 3500,
    }, { idemKey: 'policy-branch-b' });
    assert.equal(policyB.status, 201);
    const policyIdCollision = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/policies', {
      branch_id: 'main', id: 'policy_branch_b', rule_key: 'SCHOOL_ORDER_MIN_DEPOSIT_BPS', value_int: 1000,
    }, { idemKey: 'policy-cross-branch-id' });
    assert.equal(policyIdCollision.status, 409);

    sqlite.prepare(`INSERT INTO bookshop_isbn_catalogue (
      id, business_id, branch_id, isbn_13, title, publisher, author, edition,
      academic_level, created_at, updated_at
    ) VALUES (?, ?, 'main', ?, ?, ?, ?, ?, 'GENERAL_REFERENCE', ?, ?)`).run(
      'isbn_shared_school', 'biz_school_authz', '9780306406157', 'Shared Reference Book',
      'Shared Publisher', 'Shared Author', '1st', now, now
    );

    const mainItem = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/stationery', {
      branch_id: 'main', name: 'Main Exercise Book', item_code: 'MAIN-EX-01',
      category: 'EXERCISE_BOOKS', stock_qty: 12, unit_cost_minor: 100, sell_price_minor: 150,
    }, { idemKey: 'same-stationery-key' });
    assert.equal(mainItem.status, 201);
    const mainItemTwo = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/stationery', {
      branch_id: 'main', id: 'main_item_two', name: 'Main Drawing Book', item_code: 'MAIN-DR-02',
      category: 'LAB_ART', stock_qty: 3, unit_cost_minor: 120, sell_price_minor: 180,
    }, { idemKey: 'main-item-two' });
    assert.equal(mainItemTwo.status, 201);

    const branchBItem = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/stationery', {
      branch_id: 'branch_b', name: 'Branch B Exercise Book', item_code: 'B-EX-01',
      category: 'EXERCISE_BOOKS', stock_qty: 7, unit_cost_minor: 100, sell_price_minor: 150,
    }, { idemKey: 'same-stationery-key' });
    assert.equal(branchBItem.status, 201);
    const mainItemId = (mainItem.json.item as { id: string }).id;
    const branchBItemId = (branchBItem.json.item as { id: string }).id;
    assert.notEqual(mainItemId, branchBItemId);

    const foreignIdReuse = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/stationery', {
      branch_id: 'main', id: branchBItemId, name: 'Attempted Main Overwrite',
      item_code: 'MAIN-HIJACK', category: 'OTHER', stock_qty: 999,
    }, { idemKey: 'stationery-cross-branch-id' });
    assert.equal(foreignIdReuse.status, 409);
    const storedBranchBItem = sqlite.prepare(
      'SELECT branch_id, name, stock_qty FROM bookshop_stationery_items WHERE business_id = ? AND id = ?'
    ).get('biz_school_authz', branchBItemId) as { branch_id: string; name: string; stock_qty: number };
    assert.equal(storedBranchBItem.branch_id, 'branch_b');
    assert.equal(storedBranchBItem.name, 'Branch B Exercise Book');
    assert.equal(storedBranchBItem.stock_qty, 7);

    const mainBootstrap = await apiCall(env, 'tok_school_authz', 'GET', '/api/v2/school-bookshop/bootstrap?branch_id=main');
    assert.equal(mainBootstrap.status, 200);
    const mainItems = mainBootstrap.json.stationery_items as Array<{ id: string }>;
    assert.deepEqual(mainItems.map((item) => item.id).sort(), [mainItemId, 'main_item_two'].sort());
    const branchBBootstrap = await apiCall(env, 'tok_school_authz', 'GET', '/api/v2/school-bookshop/bootstrap?branch_id=branch_b');
    assert.equal(branchBBootstrap.status, 200);
    const branchBItems = branchBBootstrap.json.stationery_items as Array<{ id: string }>;
    assert.deepEqual(branchBItems.map((item) => item.id), [branchBItemId]);

    const courseB = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/courses', {
      branch_id: 'branch_b', id: 'course_branch_b', catalogue_code: 'CBC-B',
      title: 'Branch B CBC List', class_or_course_name: 'Grade 4', items: [],
    }, { idemKey: 'course-branch-b' });
    assert.equal(courseB.status, 201);

    const beforeCourseItemValidation = queryLog.length;
    const batchCourse = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/courses', {
      branch_id: 'main',
      id: 'course_main_batch_validation',
      catalogue_code: 'CBC-MAIN-BATCH',
      title: 'Main Branch Batch List',
      class_or_course_name: 'Grade 5',
      items: [
        { item_kind: 'STATIONERY', item_label: 'Exercise book', stationery_item_id: mainItemId },
        { item_kind: 'STATIONERY', item_label: 'Drawing book', stationery_item_id: 'main_item_two' },
        { item_kind: 'ISBN_BOOK', item_label: 'Reference book', isbn_entry_id: 'isbn_shared_school' },
        { item_kind: 'STATIONERY', item_label: 'Exercise book duplicate', stationery_item_id: mainItemId },
      ],
    }, { idemKey: 'course-main-batch-validation' });
    assert.equal(batchCourse.status, 201);
    const courseItemQueries = queryLog.slice(beforeCourseItemValidation);
    assert.equal(
      courseItemQueries.filter((sql) => /FROM bookshop_stationery_items\s+WHERE business_id = \? AND branch_id = \?\s+AND id IN/i.test(sql)).length,
      1,
      'Stationery ownership for all course items should use one bounded branch-scoped lookup.'
    );
    assert.equal(
      courseItemQueries.filter((sql) => /FROM bookshop_isbn_catalogue\s+WHERE business_id = \?\s+AND id IN/i.test(sql)).length,
      1,
      'ISBN ownership for all course items should use one bounded business-scoped lookup.'
    );
    assert.equal(
      courseItemQueries.filter((sql) => /FROM bookshop_stationery_items\s+WHERE business_id = \? AND branch_id = \? AND id = \?/i.test(sql)).length,
      0,
      'The normal course path must not issue one stationery lookup per item.'
    );
    assert.equal(
      courseItemQueries.filter((sql) => /FROM bookshop_isbn_catalogue\s+WHERE business_id = \? AND id = \?/i.test(sql)).length,
      0,
      'The normal course path must not issue one ISBN lookup per item.'
    );

    const foreignCourseItem = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/courses', {
      branch_id: 'main', id: 'course_main_bad', catalogue_code: 'CBC-MAIN-BAD',
      title: 'Invalid Main List', class_or_course_name: 'Grade 4',
      items: [{ item_kind: 'STATIONERY', item_label: 'Foreign exercise book', stationery_item_id: branchBItemId }],
    }, { idemKey: 'course-foreign-stationery' });
    assert.equal(foreignCourseItem.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM bookshop_course_catalogues WHERE business_id = ? AND id = ?')
      .get('biz_school_authz', 'course_main_bad') as { count: number }).count, 0);

    const foreignCatalogueOrder = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/school-orders', {
      branch_id: 'main', school_name: 'Main Branch School', catalogue_id: 'course_branch_b',
      lines: [{ item_kind: 'ISBN_BOOK', description: 'CBC book', qty_ordered: 1, unit_price_minor: 1000, unit_cost_minor: 500 }],
    }, { idemKey: 'order-foreign-course' });
    assert.equal(foreignCatalogueOrder.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM bookshop_school_orders WHERE business_id = ?')
      .get('biz_school_authz') as { count: number }).count, 0);

    const mainConsignmentBatch = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/consignment/batches', {
      branch_id: 'main',
      isbn_entry_id: 'isbn_shared_school',
      isbn_13: '9780306406157',
      publisher_name: 'Main Branch Publisher',
      book_title: 'Main Branch Reference Book',
      qty_received: 5,
      retail_unit_price_minor: 1000,
      publisher_unit_cost_minor: 800,
    }, { idemKey: 'consignment-main-batch-validation' });
    assert.equal(mainConsignmentBatch.status, 201);
    const mainConsignmentBatchId = (mainConsignmentBatch.json.batch as { id: string }).id;

    const beforeSchoolOrderValidation = queryLog.length;
    const batchSchoolOrder = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/school-orders', {
      branch_id: 'main',
      school_name: 'Main Branch Batch School',
      lines: [
        { item_kind: 'STATIONERY', description: 'Exercise book', stationery_item_id: mainItemId, qty_ordered: 1, unit_price_minor: 150, unit_cost_minor: 100 },
        { item_kind: 'STATIONERY', description: 'Drawing book', stationery_item_id: 'main_item_two', qty_ordered: 1, unit_price_minor: 180, unit_cost_minor: 120 },
        { item_kind: 'ISBN_BOOK', description: 'Reference book', isbn_entry_id: 'isbn_shared_school', qty_ordered: 1, unit_price_minor: 1000, unit_cost_minor: 500 },
        { item_kind: 'ISBN_BOOK', description: 'Consignment reference', isbn_entry_id: 'isbn_shared_school', consignment_batch_id: mainConsignmentBatchId, is_consignment: true, qty_ordered: 1, unit_price_minor: 1000, unit_cost_minor: 800 },
        { item_kind: 'STATIONERY', description: 'Exercise book repeat', stationery_item_id: mainItemId, qty_ordered: 1, unit_price_minor: 150, unit_cost_minor: 100 },
      ],
    }, { idemKey: 'order-main-batch-validation' });
    assert.equal(batchSchoolOrder.status, 201);
    const schoolOrderQueries = queryLog.slice(beforeSchoolOrderValidation);
    assert.equal(schoolOrderQueries.filter((sql) => /FROM bookshop_stationery_items\s+WHERE business_id = \? AND branch_id = \?\s+AND id IN/i.test(sql)).length, 1);
    assert.equal(schoolOrderQueries.filter((sql) => /FROM bookshop_isbn_catalogue\s+WHERE business_id = \?\s+AND id IN/i.test(sql)).length, 1);
    assert.equal(schoolOrderQueries.filter((sql) => /FROM bookshop_consignment_batches\s+WHERE business_id = \? AND branch_id = \?\s+AND id IN/i.test(sql)).length, 1);
    assert.equal(schoolOrderQueries.filter((sql) => /FROM bookshop_consignment_batches\s+WHERE business_id = \? AND branch_id = \? AND id = \?/i.test(sql)).length, 0);
    assert.equal(schoolOrderQueries.filter((sql) => /FROM bookshop_stationery_items\s+WHERE business_id = \? AND branch_id = \? AND id = \?/i.test(sql)).length, 0);
    assert.equal(schoolOrderQueries.filter((sql) => /FROM bookshop_isbn_catalogue\s+WHERE business_id = \? AND id = \?/i.test(sql)).length, 0);
    const batchSchoolOrderId = (batchSchoolOrder.json.order as { id: string }).id;

    const beforeFulfillmentValidation = queryLog.length;
    const batchSchoolFulfillment = await apiCall(
      env,
      'tok_school_authz',
      'POST',
      `/api/v2/school-bookshop/school-orders/${batchSchoolOrderId}/fulfill`,
      {},
      { idemKey: 'order-main-batch-fulfill' }
    );
    assert.equal(batchSchoolFulfillment.status, 201);
    const fulfillmentQueries = queryLog.slice(beforeFulfillmentValidation);
    assert.equal(fulfillmentQueries.filter((sql) => /FROM bookshop_stationery_items\s+WHERE business_id = \? AND branch_id = \?\s+AND id IN/i.test(sql)).length, 1);
    assert.equal(fulfillmentQueries.filter((sql) => /FROM bookshop_isbn_catalogue\s+WHERE business_id = \?\s+AND id IN/i.test(sql)).length, 1);
    assert.equal(fulfillmentQueries.filter((sql) => /FROM bookshop_consignment_batches\s+WHERE business_id = \? AND branch_id = \?\s+AND id IN/i.test(sql)).length, 1);
    assert.equal(fulfillmentQueries.filter((sql) => /FROM bookshop_consignment_batches\s+WHERE business_id = \? AND branch_id = \? AND id = \?/i.test(sql)).length, 0);
    assert.equal(fulfillmentQueries.filter((sql) => /FROM bookshop_stationery_items\s+WHERE business_id = \? AND branch_id = \? AND id = \?/i.test(sql)).length, 0);
    assert.equal(fulfillmentQueries.filter((sql) => /FROM bookshop_isbn_catalogue\s+WHERE business_id = \? AND id = \?/i.test(sql)).length, 0);

    const orderB = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/school-orders', {
      branch_id: 'branch_b', school_name: 'Branch B School',
      lines: [{ item_kind: 'ISBN_BOOK', description: 'CBC reader', qty_ordered: 1, unit_price_minor: 1000, unit_cost_minor: 500 }],
    }, { idemKey: 'order-branch-b' });
    assert.equal(orderB.status, 201);
    const orderBId = (orderB.json.order as { id: string }).id;

    const consignmentB = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/consignment/batches', {
      branch_id: 'branch_b', isbn_13: '9780306406157', publisher_name: 'Branch B Publisher',
      book_title: 'Branch B Reference Book', qty_received: 5, retail_unit_price_minor: 1000,
      publisher_unit_cost_minor: 800,
    }, { idemKey: 'consignment-branch-b' });
    assert.equal(consignmentB.status, 201);
    const batchBId = (consignmentB.json.batch as { id: string }).id;

    seedTestStaff(sqlite, { businessId: 'biz_school_authz', staffId: 'stf_school_main', role: 'manager' });
    seedTestStaff(sqlite, { businessId: 'biz_school_authz', staffId: 'stf_school_accountant', role: 'accountant' });
    sqlite.prepare(`UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main'
      WHERE business_id = ? AND staff_id IN (?, ?)`).run('biz_school_authz', 'stf_school_main', 'stf_school_accountant');

    const staffBootstrap = await apiCall(env, 'tok_school_authz', 'GET',
      '/api/v2/school-bookshop/bootstrap?branch_id=main', undefined,
      { staffId: 'stf_school_main', staffRole: 'manager' });
    assert.equal(staffBootstrap.status, 200);
    const staffMainAdjustment = await apiCall(env, 'tok_school_authz', 'POST',
      `/api/v2/school-bookshop/stationery/${mainItemId}/adjust`,
      { delta_qty: 1 }, { idemKey: 'same-direct-resource-key', staffId: 'stf_school_main', staffRole: 'manager' });
    assert.equal(staffMainAdjustment.status, 200);
    const staffMainAdjustmentTwo = await apiCall(env, 'tok_school_authz', 'POST',
      '/api/v2/school-bookshop/stationery/main_item_two/adjust',
      { delta_qty: 2 }, { idemKey: 'same-direct-resource-key', staffId: 'stf_school_main', staffRole: 'manager' });
    assert.equal(staffMainAdjustmentTwo.status, 200);
    assert.equal((sqlite.prepare('SELECT stock_qty FROM bookshop_stationery_items WHERE business_id = ? AND id = ?')
      .get('biz_school_authz', 'main_item_two') as { stock_qty: number }).stock_qty, 5);

    const foreignIsbnEntry = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/isbn/entry', {
      id: 'isbn_shared_school', stock_qty: 100,
    }, { idemKey: 'branch-isbn-entry', staffId: 'stf_school_main', staffRole: 'manager' });
    assert.equal(foreignIsbnEntry.status, 403);

    const foreignIsbnWritedown = await apiCall(env, 'tok_school_authz', 'POST',
      '/api/v2/school-bookshop/isbn/isbn_shared_school/obsolescence-writedown',
      { qty: 1 }, { idemKey: 'branch-isbn-writedown', staffId: 'stf_school_accountant', staffRole: 'accountant' });
    assert.equal(foreignIsbnWritedown.status, 403);

    const foreignStationeryAdjustment = await apiCall(env, 'tok_school_authz', 'POST',
      `/api/v2/school-bookshop/stationery/${branchBItemId}/adjust`,
      { delta_qty: 1 }, { idemKey: 'foreign-stationery-adjust', staffId: 'stf_school_main', staffRole: 'manager' });
    assert.equal(foreignStationeryAdjustment.status, 403);

    const foreignConsignmentSale = await apiCall(env, 'tok_school_authz', 'POST',
      `/api/v2/school-bookshop/consignment/batches/${batchBId}/sale-return`,
      { event_type: 'SALE', qty: 1 }, { idemKey: 'foreign-consignment-sale', staffId: 'stf_school_accountant', staffRole: 'accountant' });
    assert.equal(foreignConsignmentSale.status, 403);

    const foreignConsignmentSettlement = await apiCall(env, 'tok_school_authz', 'POST',
      '/api/v2/school-bookshop/consignment/settlements',
      { batch_id: batchBId }, { idemKey: 'foreign-consignment-settlement', staffId: 'stf_school_accountant', staffRole: 'accountant' });
    assert.equal(foreignConsignmentSettlement.status, 403);

    const foreignDeposit = await apiCall(env, 'tok_school_authz', 'POST',
      `/api/v2/school-bookshop/school-orders/${orderBId}/deposit`,
      { deposit_minor: 100 }, { idemKey: 'foreign-order-deposit', staffId: 'stf_school_accountant', staffRole: 'accountant' });
    assert.equal(foreignDeposit.status, 403);

    const foreignFulfillment = await apiCall(env, 'tok_school_authz', 'POST',
      `/api/v2/school-bookshop/school-orders/${orderBId}/fulfill`,
      {}, { idemKey: 'foreign-order-fulfill', staffId: 'stf_school_accountant', staffRole: 'accountant' });
    assert.equal(foreignFulfillment.status, 403);

    const foreignIsbnImport = await apiCall(env, 'tok_school_authz', 'POST', '/api/v2/school-bookshop/isbn/import', {
      filename: 'branch-import.csv', rows: [{ isbn_13: '9780306406157', title: 'Book', publisher: 'Pub', author: 'Author', edition: '1' }],
    }, { idemKey: 'branch-isbn-import', staffId: 'stf_school_main', staffRole: 'manager' });
    assert.equal(foreignIsbnImport.status, 403);

    assert.equal((sqlite.prepare('SELECT stock_qty FROM bookshop_stationery_items WHERE business_id = ? AND id = ?')
      .get('biz_school_authz', branchBItemId) as { stock_qty: number }).stock_qty, 7);
    assert.equal((sqlite.prepare('SELECT status FROM bookshop_school_orders WHERE business_id = ? AND id = ?')
      .get('biz_school_authz', orderBId) as { status: string }).status, 'QUOTATION');
    assert.equal((sqlite.prepare('SELECT qty_sold FROM bookshop_consignment_batches WHERE business_id = ? AND id = ?')
      .get('biz_school_authz', batchBId) as { qty_sold: number }).qty_sold, 0);
  } finally {
    sqlite.close();
  }
});
