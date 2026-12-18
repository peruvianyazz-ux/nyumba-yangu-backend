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

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; vertical?: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vertical = opts.vertical || 'Pharmacy & Chemists';
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} HQ`,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: vertical,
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

  const shopName = `${opts.username} HQ`;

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
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, vertical, shopName, nowIso, nowIso);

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
    method: 'GET' | 'POST';
    path: string;
    token: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (opts.method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }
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

test('Configurable Item Model endpoints: profiles, conversions, variants, FEFO, serial/IMEI, rentals & tenancy', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_im_1', username: 'im_owner_1', token: 'tok_im_1' });
  seedVendorTenant(sqlite, { uid: 'biz_im_2', username: 'im_owner_2', token: 'tok_im_2' });

  // 1) Initial catalog fetch lazily seeds NEEDS_VERIFICATION policy rows
  const initCatalog = await callApi(env, {
    method: 'GET',
    path: '/api/v2/item-model/catalog?vertical_id=Pharmacy+%26+Chemists',
    token: 'tok_im_1',
  });
  assert.equal(initCatalog.status, 200);
  const policies = initCatalog.json.policies as Array<Record<string, unknown>>;
  assert.ok(policies.length >= 3);
  assert.ok(policies.every((p) => p.verification_status === 'NEEDS_VERIFICATION'));

  // 2) Cross-tenant isolation check
  const crossTenant = await callApi(env, {
    method: 'GET',
    path: '/api/v2/item-model/catalog?business_id=biz_im_1',
    token: 'tok_im_2',
  });
  assert.equal(crossTenant.status, 403);

  // 3) Idempotency key required on POST mutations
  const missingIdem = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/profile',
    token: 'tok_im_1',
    body: { sku_id: 'sku_paracetamol', stock_dimension: 'UNIT', base_unit: 'tablet' },
  });
  assert.equal(missingIdem.status, 400);

  // 4) Save item profile + idempotency replay
  const profRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/profile',
    token: 'tok_im_1',
    idempotencyKey: 'idem_prof_1',
    body: {
      sku_id: 'sku_paracetamol',
      stock_dimension: 'UNIT',
      base_unit: 'tablet',
      picking_policy: 'FEFO',
      shelf_life_days: 730,
      min_sell_remaining_days: 7,
      track_batches: true,
      track_variants: true,
    },
  });
  assert.equal(profRes.status, 200);
  const profReplay = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/profile',
    token: 'tok_im_1',
    idempotencyKey: 'idem_prof_1',
    body: { sku_id: 'sku_paracetamol', stock_dimension: 'WEIGHT' },
  });
  assert.equal(profReplay.status, 200);
  assert.equal((profReplay.json.profile as Record<string, unknown>).stock_dimension, 'UNIT');

  // 5) Save multi-level packaging hierarchy (tablet -> strip -> box)
  const convRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/conversions',
    token: 'tok_im_1',
    idempotencyKey: 'idem_conv_1',
    body: {
      sku_id: 'sku_paracetamol',
      base_unit: 'tablet',
      conversions: [
        { unit_code: 'tablet', unit_label: 'Tablet', parent_unit_code: null, units_per_parent: 1, sell_price_kes: 5 },
        { unit_code: 'strip', unit_label: 'Strip (10)', parent_unit_code: 'tablet', units_per_parent: 10, sell_price_kes: 45, is_default_pos: true },
        { unit_code: 'box', unit_label: 'Box (100)', parent_unit_code: 'strip', units_per_parent: 10, sell_price_kes: 400 },
      ],
    },
  });
  assert.equal(convRes.status, 200);
  const savedConvs = convRes.json.conversions as Array<Record<string, unknown>>;
  assert.equal(savedConvs.find((c) => c.unit_code === 'box')?.to_base_factor, 100);

  // 6) Generate variant matrix
  const varRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/variants',
    token: 'tok_im_1',
    idempotencyKey: 'idem_var_1',
    body: {
      sku_id: 'sku_shoe',
      sku_code: 'RUNX',
      matrix: {
        sizes: ['40', '41'],
        colours: ['Black', 'Blue'],
        styles: ['Pro'],
        seasons: ['AW26'],
        default_stock_qty: 10,
      },
    },
  });
  assert.equal(varRes.status, 200);
  assert.equal((varRes.json.variants as unknown[]).length, 4);

  // 7) Register batches (expired, near-expiry, fresh) and execute FEFO pick commit
  const bExpired = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/batches',
    token: 'tok_im_1',
    idempotencyKey: 'idem_bat_exp',
    body: {
      sku_id: 'sku_paracetamol',
      batch_no: 'BAT-EXP',
      mfg_date: '2025-01-01',
      shelf_life_days: 90,
      qty_on_hand: 20,
      unit_cost_kes: 3,
    },
  });
  assert.equal(bExpired.status, 201);

  const bNear = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/batches',
    token: 'tok_im_1',
    idempotencyKey: 'idem_bat_near',
    body: {
      sku_id: 'sku_paracetamol',
      batch_no: 'BAT-SOON',
      expiry_date: '2026-07-01',
      qty_on_hand: 15,
      unit_cost_kes: 3.5,
    },
  });
  assert.equal(bNear.status, 201);

  const bLater = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/batches',
    token: 'tok_im_1',
    idempotencyKey: 'idem_bat_later',
    body: {
      sku_id: 'sku_paracetamol',
      batch_no: 'BAT-DEC',
      expiry_date: '2026-12-31',
      qty_on_hand: 50,
      unit_cost_kes: 4,
    },
  });
  assert.equal(bLater.status, 201);

  const fefoCommit = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/fefo-pick',
    token: 'tok_im_1',
    idempotencyKey: 'idem_fefo_commit',
    body: {
      sku_id: 'sku_paracetamol',
      qty: 20,
      as_of_date: '2026-06-15',
      commit: true,
    },
  });
  assert.equal(fefoCommit.status, 200);
  const alloc = fefoCommit.json.allocation as {
    allocated_qty: number;
    skipped_expired_qty: number;
    allocations: Array<{ batch_no: string; qty_allocated: number }>;
  };
  assert.equal(alloc.skipped_expired_qty, 20);
  assert.equal(alloc.allocated_qty, 20);
  assert.equal(alloc.allocations[0].batch_no, 'BAT-SOON');
  assert.equal(alloc.allocations[0].qty_allocated, 15);
  assert.equal(alloc.allocations[1].batch_no, 'BAT-DEC');
  assert.equal(alloc.allocations[1].qty_allocated, 5);

  const nearRow = sqlite
    .prepare(`SELECT qty_on_hand, status FROM item_batches WHERE business_id = 'biz_im_1' AND batch_no = 'BAT-SOON'`)
    .get() as Record<string, unknown>;
  assert.equal(nearRow.qty_on_hand, 0);
  assert.equal(nearRow.status, 'EXHAUSTED');

  // 8) Serial & IMEI validation + duplicate IMEI guard (409)
  const badImei = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/serials',
    token: 'tok_im_1',
    idempotencyKey: 'idem_ser_bad',
    body: {
      sku_id: 'sku_phone',
      serial_no: 'SN-BAD-1',
      imei_1: '356938035643808',
    },
  });
  assert.equal(badImei.status, 400);

  const goodSerial = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/serials',
    token: 'tok_im_1',
    idempotencyKey: 'idem_ser_ok',
    body: {
      sku_id: 'sku_generator',
      serial_no: 'GEN-001',
      imei_1: '356938035643809',
      asset_tag: 'ASSET-GEN-001',
    },
  });
  assert.equal(goodSerial.status, 201);
  const serialId = String(((goodSerial.json.serials as Array<Record<string, unknown>>)[0] || {}).id);

  const bulkSerials = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/serials',
    token: 'tok_im_1',
    idempotencyKey: 'idem_ser_bulk_20',
    body: {
      sku_id: 'sku_generator',
      serials: Array.from({ length: 20 }, (_, index) => ({
        serial_no: `GEN-BULK-${String(index + 1).padStart(3, '0')}`,
      })),
    },
  });
  assert.equal(bulkSerials.status, 201);
  assert.equal((bulkSerials.json.serials as Array<Record<string, unknown>>).length, 20);
  const bulkSerialCount = sqlite.prepare(
    `SELECT COUNT(*) AS count FROM item_serial_units
     WHERE business_id = 'biz_im_1' AND serial_no LIKE 'GEN-BULK-%'`
  ).get() as { count: number };
  assert.equal(bulkSerialCount.count, 20);

  const dupImei = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/serials',
    token: 'tok_im_1',
    idempotencyKey: 'idem_ser_dup',
    body: {
      sku_id: 'sku_generator',
      serial_no: 'GEN-002',
      imei_1: '356938035643809',
    },
  });
  assert.equal(dupImei.status, 409);

  // 9) Rental asset issue & return posts balanced journals and updates asset status
  const issueRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/rentals',
    token: 'tok_im_1',
    idempotencyKey: 'idem_rent_issue',
    body: {
      action: 'issue',
      sku_id: 'sku_generator',
      serial_unit_id: serialId,
      customer_name: 'Nairobi Events Ltd',
      rate_unit: 'day',
      rate_kes: 3000,
      periods_billed: 2,
      deposit_kes: 5000,
      payment_method: 'mpesa',
      entry_date: '2026-06-15',
    },
  });
  assert.equal(issueRes.status, 201);
  const contract = issueRes.json.contract as Record<string, unknown>;
  assert.ok(contract.journal_id);
  assert.equal(contract.total_charge_minor, 600_000);
  assert.equal(contract.deposit_minor, 500_000);

  const rentedSerial = sqlite
    .prepare(`SELECT status, rental_contract_id FROM item_serial_units WHERE id = ?`)
    .get(serialId) as Record<string, unknown>;
  assert.equal(rentedSerial.status, 'RENTED_OUT');
  assert.equal(rentedSerial.rental_contract_id, contract.id);

  const returnRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/item-model/rentals',
    token: 'tok_im_1',
    idempotencyKey: 'idem_rent_return',
    body: {
      action: 'return',
      contract_id: contract.id,
      damage_fee_kes: 1000,
      entry_date: '2026-06-18',
    },
  });
  assert.equal(returnRes.status, 200);
  const retContract = returnRes.json.contract as Record<string, unknown>;
  assert.equal(retContract.status, 'RETURNED');
  assert.equal(retContract.deposit_refund_minor, 400_000);
  assert.ok(retContract.return_journal_id);

  const returnedSerial = sqlite
    .prepare(`SELECT status, rental_contract_id FROM item_serial_units WHERE id = ?`)
    .get(serialId) as Record<string, unknown>;
  assert.equal(returnedSerial.status, 'IN_STOCK');
  assert.equal(returnedSerial.rental_contract_id, null);

  // Verify every posted journal in DB is strictly balanced in integer minor units
  const journalSums = sqlite
    .prepare(
      `SELECT journal_id, SUM(debit_minor) AS debits, SUM(credit_minor) AS credits
       FROM journal_lines WHERE business_id = 'biz_im_1'
       GROUP BY journal_id`
    )
    .all() as Array<{ journal_id: string; debits: number; credits: number }>;
  assert.equal(journalSums.length, 2);
  for (const row of journalSums) {
    assert.ok(row.debits > 0);
    assert.equal(row.debits, row.credits);
  }
});
