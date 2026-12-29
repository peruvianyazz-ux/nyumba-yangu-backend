import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applyStocktakeToBlob, loadBlobSkus } from '../worker/modules/warehouse/blobStock.ts';
import test from 'node:test';
import {
  ConflictError,
  fingerprint,
  HouseholdStore,
  KvClient,
  USER_RECORD_PREFIX,
  type StoredUserRecord,
} from '../server/storage.ts';
import {
  assertBalancedJournalLines,
  buildJournalForPosSalesBatch,
} from '../src/shared/erpAccounting.ts';
import { BUSINESS_VERTICALS } from '../src/shared/businessVerticals.ts';
import { decodeZ, encodeZ } from '../src/lib/compress.ts';
import workerApp from '../worker/index.ts';
import { syncRows, type RowPage, type RowsMarker } from '../src/lib/rowSync.ts';

class MemoryKvClient implements KvClient {
  isRemote = false;
  private readonly data = new Map<string, string>();
  private readonly counters = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  async getMany(keys: string[]): Promise<Array<string | null>> {
    return keys.map((k) => (this.data.has(k) ? (this.data.get(k) as string) : null));
  }
  async saveIfUnchanged(key: string, expectedFingerprint: string, nextRaw: string): Promise<void> {
    const cur = this.data.has(key) ? (this.data.get(key) as string) : null;
    if (fingerprint(cur) !== expectedFingerprint) {
      throw new ConflictError('Concurrent modification');
    }
    this.data.set(key, nextRaw);
  }
  async countFailure(key: string, _windowSeconds: number): Promise<number> {
    const next = (this.counters.get(key) || 0) + 1;
    this.counters.set(key, next);
    return next;
  }
  async secondsLeft(_key: string): Promise<number> {
    return 0;
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
  async set(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
  async setEx(key: string, value: string, _ttlSeconds: number): Promise<void> {
    this.data.set(key, value);
  }
  async bump(key: string): Promise<number> {
    const next = (this.counters.get(key) || 0) + 1;
    this.counters.set(key, next);
    return next;
  }
}

function makeVendorUser(overrides: Partial<StoredUserRecord>): StoredUserRecord {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    uid: 'usr_test',
    username: 'shop_test',
    salt: 's',
    iterations: 100000,
    hash: 'h',
    admin: false,
    role: 'vendor',
    msg_visible: true,
    approved: true,
    email: 'shop@example.com',
    email_verified: true,
    pending: false,
    pending_email: null,
    created: now,
    created_ts: 1767225600,
    ...overrides,
  };
}

function updateSeedVendorState(
  sqlite: DatabaseSync,
  uid: string,
  mutate: (state: Record<string, unknown>) => void
): void {
  const row = sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get(uid) as { payload: string };
  const state = decodeZ<Record<string, unknown>>(row.payload);
  mutate(state);
  sqlite.prepare('UPDATE vendor_states SET payload = ? WHERE uid = ?').run(encodeZ(state), uid);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}


function boundOrEmpty(vals: unknown[]): unknown[] {
  return Array.isArray(vals) ? vals : [];
}

function createMigratedWorkerEnv(opts?: { dropGovernanceTables?: boolean }) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  if (opts?.dropGovernanceTables) {
    sqlite.exec('DROP TABLE IF EXISTS audit_events;');
    sqlite.exec('DROP TABLE IF EXISTS approvals;');
    sqlite.exec('DROP TABLE IF EXISTS business_rules;');
  }
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedWorkerVendor(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    pricesTaxInclusive?: boolean;
    businessType?: string;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const bizType = opts.businessType || 'Shopping';
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Mart`,
    county: 'Nairobi',
    town: 'Westlands',
    exact_location: 'Parklands Rd',
    business_type: bizType,
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [
      {
        id: `sku_${opts.uid}_1`,
        name: 'Item 100',
        category: bizType,
        unit: 'unit',
        cost_price: 50,
        sell_price: 100,
        units_remaining: 40,
        reorder_level: 5,
        published: true,
        tax_ty_cd: 'B',
        updated: nowIso,
      },
      {
        id: `sku_${opts.uid}_2`,
        name: 'Item 33',
        category: bizType,
        unit: 'unit',
        cost_price: 15,
        sell_price: 33.33,
        units_remaining: 40,
        reorder_level: 5,
        published: true,
        tax_ty_cd: 'B',
        updated: nowIso,
      },
    ],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
    etims_config: {
      mode: 'disabled',
      tax_regime: 'vat_registered',
      tin: '',
      bhf_id: '00',
      dvc_srl_no: '',
      env: 'sandbox',
      has_cmc_key: false,
      vscu_endpoint_url: 'http://127.0.0.1:8088',
      default_tax_ty_cd: 'B',
      prices_tax_inclusive: opts.pricesTaxInclusive !== false,
      catering_or_levy_pct: 0,
      auto_fiscalize_pos: false,
      last_invc_no: 0,
      last_synced_at: null,
    },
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
       VALUES (?, ?, ?, ?, 'pos-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, 'dual', 1)`
    )
    .run(opts.uid, statePayload, nowIso);
}


test('multi-vendor marketplace checkout prefetches vendor users and states in bounded queries', async () => {
  const { sqlite, db, env } = createMigratedWorkerEnv();
  (env as unknown as { DARAJA_KEK_SECRET: string }).DARAJA_KEK_SECRET = 'test_daraja_kek_secret_32_bytes_long';
  try {
    seedWorkerVendor(sqlite, { uid: 'checkout_vendor_a', username: 'checkouta', token: 'checkout_token_a' });
    seedWorkerVendor(sqlite, { uid: 'checkout_vendor_b', username: 'checkoutb', token: 'checkout_token_b' });
    seedWorkerVendor(sqlite, { uid: 'checkout_vendor_c', username: 'checkoutc', token: 'checkout_token_c' });

    const before = db.getQueryLog().length;
    const response = await workerApp.fetch(
      new Request('https://maze.test/api/marketplace/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          shopper_name: 'Checkout Test',
          shopper_phone: '0712345678',
          groups: [
            { business_id: 'checkout_vendor_a', items: [{ sku_id: 'sku_checkout_vendor_a_1', qty: 1 }] },
            { business_id: 'checkout_vendor_b', items: [{ sku_id: 'sku_checkout_vendor_b_1', qty: 2 }] },
            { business_id: 'checkout_vendor_c', items: [{ sku_id: 'sku_checkout_vendor_c_1', qty: 1 }] },
          ],
        }),
      }),
      env
    );
    const payload = await response.json() as { orders?: Array<{ business_id: string }> };
    assert.equal(response.status, 200);
    assert.equal(payload.orders?.length, 3);
    assert.deepEqual(
      payload.orders?.map((order) => order.business_id).sort(),
      ['checkout_vendor_a', 'checkout_vendor_b', 'checkout_vendor_c']
    );

    const checkoutQueries = db.getQueryLog().slice(before);
    assert.equal(
      checkoutQueries.filter((sql) => /FROM users\s+WHERE pending = 0 AND uid IN/i.test(sql)).length,
      1,
      'Vendor user records should be fetched once for this bounded checkout.'
    );
    assert.equal(
      checkoutQueries.filter((sql) => /FROM vendor_states WHERE uid IN/i.test(sql)).length,
      1,
      'Vendor state snapshots should be fetched once for this bounded checkout.'
    );
    assert.equal(
      checkoutQueries.filter((sql) => /FROM vendor_states WHERE uid = \?/i.test(sql)).length,
      0,
      'Checkout must not fall back to one vendor-state read per group on the normal path.'
    );
  } finally {
    sqlite.close();
  }
});

test('assertBalancedJournalLines resolves 1-5 cent drift even when final lines are COGS/Inventory or commission liability', () => {
  const negativeDiffWithCogs = assertBalancedJournalLines([
    { account_code: '1010', debit_kes: 100.0, credit_kes: 0, line_memo: 'POS Cash tender' },
    { account_code: '4010', debit_kes: 0, credit_kes: 84.01, line_memo: 'Receipt MZ-1' },
    { account_code: '2100', debit_kes: 0, credit_kes: 16.0, line_memo: 'Output VAT (KRA eTIMS)' },
    { account_code: '5010', debit_kes: 50.0, credit_kes: 0, line_memo: 'COGS recognized' },
    { account_code: '1300', debit_kes: 0, credit_kes: 50.0, line_memo: 'Inventory relieved (WAC)' },
  ]);
  assert.equal(negativeDiffWithCogs.totalDebit, 150.01);
  assert.equal(negativeDiffWithCogs.totalCredit, 150.01);
  const invLine1 = negativeDiffWithCogs.cleanLines.find((l) => l.account_code === '1300');
  assert.equal(invLine1?.credit_kes, 50.0);

  const positiveDiffWithCogs = assertBalancedJournalLines([
    { account_code: '1010', debit_kes: 100.02, credit_kes: 0, line_memo: 'POS Cash tender' },
    { account_code: '4010', debit_kes: 0, credit_kes: 84.0, line_memo: 'Receipt MZ-2' },
    { account_code: '2100', debit_kes: 0, credit_kes: 16.0, line_memo: 'Output VAT (KRA eTIMS)' },
    { account_code: '5010', debit_kes: 50.0, credit_kes: 0, line_memo: 'COGS recognized' },
    { account_code: '1300', debit_kes: 0, credit_kes: 50.0, line_memo: 'Inventory relieved (WAC)' },
  ]);
  assert.equal(positiveDiffWithCogs.totalDebit, 150.02);
  assert.equal(positiveDiffWithCogs.totalCredit, 150.02);
  const invLine2 = positiveDiffWithCogs.cleanLines.find((l) => l.account_code === '1300');
  assert.equal(invLine2?.credit_kes, 50.0);
});

test('buildJournalForPosSalesBatch balances split-payment overpay tolerances and fractional multi-line splits', () => {
  const entry = buildJournalForPosSalesBatch({
    journalId: 'j_split_overpay',
    businessId: 'biz_1',
    businessType: 'Shopping',
    entryDate: '2026-05-10',
    receiptId: 'rcpt_split_1',
    receiptNo: 'MZ-SPLIT-1',
    sales: [
      {
        id: 'ln_1',
        sku_id: 'sku_1',
        sku_name: 'Item A',
        qty: 1,
        unit_price: 33.33,
        cost_price: 20,
        total: 33.33,
        profit: 13.33,
        channel: 'manual',
        date: '2026-05-10',
        payment_method: 'split',
        cash_amount: 10.01,
        mpesa_amount: 24.33,
        paid: true,
        tax_amount: 4.6,
      },
      {
        id: 'ln_2',
        sku_id: 'sku_2',
        sku_name: 'Item B',
        qty: 2,
        unit_price: 33.34,
        cost_price: 20,
        total: 66.68,
        profit: 26.68,
        channel: 'manual',
        date: '2026-05-10',
        payment_method: 'split',
        cash_amount: 20.01,
        mpesa_amount: 47.68,
        paid: true,
        tax_amount: 9.2,
      },
    ],
  });
  assert.ok(entry);
  assert.equal(entry.total_debit_kes, entry.total_credit_kes);
  assert.equal(entry.total_debit_kes, 160.01);
});

test('HouseholdStore.recordVendorSales succeeds for split overpay and tax-exclusive pricing across verticals', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);

  for (let i = 0; i < BUSINESS_VERTICALS.length; i += 1) {
    const vertical = BUSINESS_VERTICALS[i];
    const uid = `usr_pos_${i}`;
    const user = makeVendorUser({
      uid,
      username: `shop_${i}`,
      vendor_profile: {
        shop_name: `Shop ${i}`,
        county: 'Nairobi',
        town: 'CBD',
        exact_location: 'Stall 1',
        business_type: vertical.id,
      },
    });
    await kv.set(USER_RECORD_PREFIX + uid, JSON.stringify(user));

    const restock = await store.recordVendorRestocks(user, [
      {
        item_name: `SKU ${vertical.id}`,
        category: vertical.id,
        unit: 'unit',
        qty: 20,
        unit_cost: 50,
        sell_price: 100,
        add_to_skus: true,
        tax_ty_cd: 'B',
      },
    ]);
    const sku = restock.skus[0];

    // +1 KES split overpay tolerance (cash 40 + mpesa 61 on 100 total)
    const splitSale = await store.recordVendorSales(
      user,
      [
        {
          sku_id: sku.id,
          qty: 1,
          unit_price: 100,
          payment_method: 'split',
          cash_amount: 40,
          mpesa_amount: 61,
        },
      ],
      '2026-05-10'
    );
    assert.equal(splitSale.sales[0].total, 100);
  }

  // Tax-exclusive pricing (prices_tax_inclusive: false) with split tender = 116 on unit_price 100
  const taxExUser = makeVendorUser({
    uid: 'usr_tax_ex',
    username: 'tax_ex_shop',
    vendor_profile: {
      shop_name: 'TaxEx Shop',
      county: 'Nairobi',
      town: 'CBD',
      exact_location: 'Stall 9',
      business_type: 'Shopping',
    },
  });
  await kv.set(USER_RECORD_PREFIX + taxExUser.uid, JSON.stringify(taxExUser));
  await store.saveEtimsConfig(taxExUser, {
    mode: 'disabled',
    tax_regime: 'vat_registered',
    default_tax_ty_cd: 'B',
    prices_tax_inclusive: false,
  });
  const taxExRestock = await store.recordVendorRestocks(taxExUser, [
    {
      item_name: 'Exclusive Milk',
      category: 'Shopping',
      unit: 'pack',
      qty: 10,
      unit_cost: 70,
      sell_price: 100,
      add_to_skus: true,
      tax_ty_cd: 'B',
    },
  ]);
  const taxExSale = await store.recordVendorSales(
    taxExUser,
    [
      {
        sku_id: taxExRestock.skus[0].id,
        qty: 1,
        unit_price: 100,
        payment_method: 'split',
        cash_amount: 16,
        mpesa_amount: 100,
      },
    ],
    '2026-05-10'
  );
  assert.equal(taxExSale.sales[0].total, 116);
  assert.equal(taxExSale.sales[0].tax_amount, 16);
});

test('Worker POST /api/business/sales handles split overpay, tax-exclusive split, and unmigrated governance tables cleanly', async () => {
  const { sqlite, db, env } = createMigratedWorkerEnv({ dropGovernanceTables: true });
  const tokA = 'tok_pos_worker_a';
  seedWorkerVendor(sqlite, {
    uid: 'biz_pos_a',
    username: 'worker_shop_a',
    token: tokA,
    pricesTaxInclusive: true,
    businessType: 'Services',
  });
  updateSeedVendorState(sqlite, 'biz_pos_a', (state) => {
    state.daraja_config = { shortcode: '174379', store_shortcode: '174379', env: 'sandbox' };
    state.mpesa_c2b_pool = [{
      trans_id: 'C2BPOSA1001', short_code: '174379', amount: 102,
      status: 'UNCLAIMED', received_at: new Date().toISOString(),
    }];
  });

  // 1. Split overpay (+2 KES tolerance) + Services commission reserve on DB without 0024 governance tables
  const vendorStateReadCount = () =>
    db.getQueryLog().filter((sql) =>
      /^\s*SELECT\s+payload,\s*updated\s+FROM\s+vendor_states\s+WHERE\s+uid\s*=\s*\?/i.test(sql)
    ).length;
  const readsBeforeSale = vendorStateReadCount();
  const queryLogBeforeSale = db.getQueryLog().length;
  const resSplit = await workerApp.fetch(
    new Request('https://example.workers.dev/api/business/sales', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        date: '2026-05-10',
        items: [
          {
            sku_id: 'sku_biz_pos_a_1',
            qty: 1,
            unit_price: 100,
            catalog_unit_price: 110,
            payment_method: 'split',
            cash_amount: 0,
            mpesa_amount: 102,
            c2b_trans_id: 'C2BPOSA1001',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(resSplit.status, 200);
  assert.equal(vendorStateReadCount() - readsBeforeSale, 1, 'POS sale should reuse its initial vendor-state snapshot for the CAS commit');
  const saleQueries = db.getQueryLog().slice(queryLogBeforeSale);
  assert.equal(
    saleQueries.filter((sql) => /SELECT COUNT.* AS cnt FROM business_rules WHERE business_id = \?/i.test(sql)).length,
    1,
    'discount and sale governance should seed/check business rules once per request'
  );
  assert.equal(
    saleQueries.filter((sql) => /SELECT id, business_id, branch_id, flow, name, metric, op, threshold, action/i.test(sql)).length,
    1,
    'discount and sale governance should share one business-rule snapshot'
  );
  assert.equal(
    saleQueries.some((sql) => /FROM vendor_subscription_overrides WHERE uid = \?/i.test(sql)),
    false,
    'non-credit POS sales must not load subscription overrides'
  );
  assert.equal(
    saleQueries.some((sql) => /FROM shop_staff WHERE shop_uid = \? ORDER BY created ASC/i.test(sql)),
    false,
    'non-credit POS sales must not load the full staff roster for credit entitlement checks'
  );
  const splitJson = (await resSplit.json()) as { sales: Array<{ total: number }> };
  assert.equal(splitJson.sales.length, 1);

  const journalCounts = sqlite
    .prepare('SELECT total_debit_minor, total_credit_minor FROM journal_entries WHERE business_id = ?')
    .all('biz_pos_a') as Array<{ total_debit_minor: number; total_credit_minor: number }>;
  assert.equal(journalCounts.length, 1);
  assert.equal(journalCounts[0].total_debit_minor, journalCounts[0].total_credit_minor);

  // 2. Tax-exclusive pricing (prices_tax_inclusive: false) with split tender
  const tokB = 'tok_pos_worker_b';
  seedWorkerVendor(sqlite, {
    uid: 'biz_pos_b',
    username: 'worker_shop_b',
    token: tokB,
    pricesTaxInclusive: false,
    businessType: 'Shopping',
  });
  updateSeedVendorState(sqlite, 'biz_pos_b', (state) => {
    state.daraja_config = { shortcode: '174379', store_shortcode: '174379', env: 'sandbox' };
    state.mpesa_c2b_pool = [{
      trans_id: 'C2BPOSB1001', short_code: '174379', amount: 100,
      status: 'UNCLAIMED', received_at: new Date().toISOString(),
    }];
  });

  const resTaxEx = await workerApp.fetch(
    new Request('https://example.workers.dev/api/business/sales', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        date: '2026-05-10',
        items: [
          {
            sku_id: 'sku_biz_pos_b_1',
            qty: 1,
            unit_price: 100,
            payment_method: 'split',
            cash_amount: 16,
            mpesa_amount: 100,
            c2b_trans_id: 'C2BPOSB1001',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(resTaxEx.status, 200);
  const taxExJson = (await resTaxEx.json()) as { sales: Array<{ total: number; tax_amount: number }> };
  assert.equal(taxExJson.sales[0].total, 116);
  assert.equal(taxExJson.sales[0].tax_amount, 16);

  const taxExJournals = sqlite
    .prepare('SELECT total_debit_minor, total_credit_minor FROM journal_entries WHERE business_id = ?')
    .all('biz_pos_b') as Array<{ total_debit_minor: number; total_credit_minor: number }>;
  assert.equal(taxExJournals.length, 1);
  assert.equal(taxExJournals[0].total_debit_minor, 16600);
  assert.equal(taxExJournals[0].total_credit_minor, 16600);
});

test('POS receipts require a successful matching payment record and reject unconfirmed bank transfers', async () => {
  const { sqlite, env } = createMigratedWorkerEnv();
  try {
    const token = 'tok_pos_payment_integrity';
    seedWorkerVendor(sqlite, {
      uid: 'biz_pos_payment_integrity',
      username: 'payment_integrity_shop',
      token,
    });
    const stamp = new Date().toISOString();
    updateSeedVendorState(sqlite, 'biz_pos_payment_integrity', (state) => {
      state.daraja_config = { shortcode: '174379', store_shortcode: '174379', env: 'sandbox' };
      state.pos_stk_attempts = [
        { checkout_request_id: 'STK_PENDING', owner_uid: 'biz_pos_payment_integrity', amount: 100, reference: 'POS', status: 'pending', created: stamp, updated: stamp },
        { checkout_request_id: 'STK_FAILED', owner_uid: 'biz_pos_payment_integrity', amount: 100, reference: 'POS', status: 'failed', created: stamp, updated: stamp },
        { checkout_request_id: 'STK_WRONG_AMOUNT', owner_uid: 'biz_pos_payment_integrity', amount: 99, reference: 'POS', status: 'completed', mpesa_receipt: 'QWE1234567', created: stamp, updated: stamp },
        { checkout_request_id: 'STK_SUCCESS', owner_uid: 'biz_pos_payment_integrity', amount: 100, reference: 'POS', status: 'completed', mpesa_receipt: 'QWE7654321', created: stamp, updated: stamp },
      ];
      state.pos_card_attempts = [
        { attempt_id: 'CARD_PENDING', owner_uid: 'biz_pos_payment_integrity', mode: 'ECR_CLOUD', status: 'PENDING', amount: 100, kraPaymentCode: '04', updated: stamp },
        { attempt_id: 'CARD_WRONG_AMOUNT', owner_uid: 'biz_pos_payment_integrity', mode: 'ECR_CLOUD', status: 'APPROVED', amount: 99, kraPaymentCode: '04', updated: stamp },
        { attempt_id: 'CARD_SUCCESS', owner_uid: 'biz_pos_payment_integrity', mode: 'ECR_CLOUD', status: 'APPROVED', amount: 100, kraPaymentCode: '04', updated: stamp },
      ];
      state.mpesa_c2b_pool = [
        { trans_id: 'C2B_WRONG_AMOUNT', short_code: '174379', amount: 95, status: 'UNCLAIMED', received_at: stamp },
        { trans_id: 'C2B_WRONG_SHORTCODE', short_code: '999999', amount: 100, status: 'UNCLAIMED', received_at: stamp },
        { trans_id: 'C2B_ALREADY_USED', short_code: '174379', amount: 100, status: 'CLAIMED', received_at: stamp, claimed_receipt_id: 'rcpt_existing' },
      ];
    });

    const postSale = async (item: Record<string, unknown>) => workerApp.fetch(
      new Request('https://example.workers.dev/api/business/sales', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: '2026-12-20', items: [{ sku_id: 'sku_biz_pos_payment_integrity_1', qty: 1, unit_price: 100, ...item }] }),
      }),
      env
    );

    for (const checkoutId of ['STK_PENDING', 'STK_FAILED', 'STK_WRONG_AMOUNT']) {
      const receipt = checkoutId === 'STK_WRONG_AMOUNT' ? 'QWE1234567' : undefined;
      const response = await postSale({
        payment_method: 'mpesa',
        stk_checkout_request_id: checkoutId,
        ...(receipt ? { payment_reference: receipt } : {}),
      });
      assert.equal(response.status, 409, `${checkoutId} must not issue a receipt`);
    }
    const stateAfterRejected = decodeZ<{ sales: unknown[]; skus: Array<{ units_remaining: number }> }>(
      (sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get('biz_pos_payment_integrity') as { payload: string }).payload
    );
    assert.equal(stateAfterRejected.sales.length, 0);
    assert.equal(stateAfterRejected.skus[0].units_remaining, 40);

    const c2bWrongAmount = await postSale({
      payment_method: 'mpesa',
      c2b_trans_id: 'C2B_WRONG_AMOUNT',
    });
    assert.equal(c2bWrongAmount.status, 409);
    const c2bAlreadyUsed = await postSale({
      payment_method: 'mpesa',
      c2b_trans_id: 'C2B_ALREADY_USED',
    });
    assert.equal(c2bAlreadyUsed.status, 409);
    const c2bWrongShortcode = await postSale({
      payment_method: 'mpesa',
      c2b_trans_id: 'C2B_WRONG_SHORTCODE',
    });
    assert.equal(c2bWrongShortcode.status, 409);

    const validStk = await postSale({
      payment_method: 'mpesa',
      stk_checkout_request_id: 'STK_SUCCESS',
      payment_reference: 'QWE7654321',
    });
    assert.equal(validStk.status, 200);
    const reusedStkAttempt = await postSale({
      payment_method: 'mpesa',
      stk_checkout_request_id: 'STK_SUCCESS',
      payment_reference: 'QWE7654321',
    });
    assert.equal(reusedStkAttempt.status, 409);

    const cardPending = await postSale({ payment_method: 'card', card_attempt_id: 'CARD_PENDING' });
    assert.equal(cardPending.status, 409);
    const cardWrongAmount = await postSale({ payment_method: 'card', card_attempt_id: 'CARD_WRONG_AMOUNT' });
    assert.equal(cardWrongAmount.status, 409);
    const cardApproved = await postSale({ payment_method: 'card', card_attempt_id: 'CARD_SUCCESS' });
    assert.equal(cardApproved.status, 200);
    const reusedCardAttempt = await postSale({ payment_method: 'card', card_attempt_id: 'CARD_SUCCESS' });
    assert.equal(reusedCardAttempt.status, 409);

    const bankSale = await postSale({
      payment_method: 'bank_transfer',
      payment_reference: 'BANKREF123',
      bank_rail: 'PesaLink',
      settlement_status: 'verified',
    });
    assert.equal(bankSale.status, 200);
    const cashWithoutTender = await postSale({ payment_method: 'cash', cash_amount: 0 });
    assert.equal(cashWithoutTender.status, 400);
    const paidCreditFlag = await postSale({
      payment_method: 'credit',
      paid: true,
      customer_name: 'Test Customer',
      credit_due_date: '2026-12-31',
    });
    assert.equal(paidCreditFlag.status, 409);
    const unpaidCredit = await postSale({
      payment_method: 'credit',
      paid: false,
      customer_name: 'Test Customer',
      credit_due_date: '2026-12-31',
    });
    assert.equal(unpaidCredit.status, 200);
    const stateAfterBankSale = decodeZ<{ sales: Array<{ payment_reference?: string; paid?: boolean; settlement_status?: string }> }>(
      (sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get('biz_pos_payment_integrity') as { payload: string }).payload
    );
    const bankSaleRecord = stateAfterBankSale.sales.find((sale) => sale.payment_reference === 'BANKREF123');
    assert.ok(bankSaleRecord, 'bank sale should be recorded for reconciliation');
    assert.equal(bankSaleRecord.paid, false);
    assert.equal(bankSaleRecord.settlement_status, 'pending_clearance');
  } finally {
    sqlite.close();
  }
});

test('legacy fixed-asset depreciation shares journal idempotency and period reads across assets', async () => {
  const { sqlite, db, env } = createMigratedWorkerEnv();
  const token = 'legacy_depreciation_token';
  try {
    seedWorkerVendor(sqlite, {
      uid: 'legacy_depreciation_biz',
      username: 'legacy_depreciation_shop',
      token,
      businessType: 'Shopping',
    });
    const nowIso = new Date().toISOString();
    for (const id of ['legacy_asset_a', 'legacy_asset_b', 'legacy_asset_c']) {
      sqlite.prepare(
        `INSERT INTO fixed_assets (
           id, business_id, name, asset_category, purchase_date, cost_kes,
           salvage_value_kes, useful_life_months, accumulated_dep_kes,
           last_depreciated_ym, status, created_at, updated_at
         ) VALUES (?, 'legacy_depreciation_biz', ?, 'Equipment', '2025-01-01',
                   1200, 0, 12, 0, NULL, 'ACTIVE', ?, ?)`
      ).run(id, id, nowIso, nowIso);
    }

    const before = db.getQueryLog().length;
    const response = await workerApp.fetch(
      new Request('https://example.workers.dev/api/business/erp/depreciate', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ period_ym: '2026-12' }),
      }),
      env
    );
    const payload = await response.json() as {
      posted_count?: number;
      total_depreciation_kes?: number;
    };
    assert.equal(response.status, 200);
    assert.equal(payload.posted_count, 3);
    assert.equal(payload.total_depreciation_kes, 300);

    const queries = db.getQueryLog().slice(before);
    assert.equal(
      queries.filter((sql) => /FROM journal_entries/i.test(sql)).length,
      3,
      'Journal idempotency must be checked freshly for each asset to protect concurrent posting.'
    );
    assert.equal(
      queries.filter((sql) => /FROM accounting_periods/i.test(sql)).length,
      1,
      'The accounting period should be read once and reused across all assets.'
    );
    const updatedAssets = sqlite.prepare(
      'SELECT id, accumulated_dep_kes, last_depreciated_ym FROM fixed_assets WHERE business_id = ? ORDER BY id'
    ).all('legacy_depreciation_biz') as Array<{
      id: string; accumulated_dep_kes: number; last_depreciated_ym: string;
    }>;
    assert.equal(updatedAssets.length, 3);
    assert.ok(updatedAssets.every((asset) => asset.accumulated_dep_kes === 100));
    assert.ok(updatedAssets.every((asset) => asset.last_depreciated_ym === '2026-12'));
  } finally {
    sqlite.close();
  }
});


function moveToRowStore(sqlite: DatabaseSync, uid: string, extraProducts = 0) {
  let skus: Array<Record<string, unknown>> = [];
  updateSeedVendorState(sqlite, uid, (state) => {
    skus = state.skus as Array<Record<string, unknown>>;
    state.skus = [];
    state.rows_store = true;
    state.product_count = skus.length + extraProducts;
    state.code_seq = 0;
  });
  const insert = sqlite.prepare(
    'INSERT INTO biz_products (business_id, id, sku_code, stock, doc) VALUES (?, ?, ?, ?, ?)'
  );
  skus.forEach((sku, i) => insert.run(uid, String(sku.id), `SKU-${i}`, Number(sku.units_remaining), JSON.stringify(sku)));
  for (const sku of skus) {
    sqlite
      .prepare('UPDATE biz_products SET name_key = ? WHERE business_id = ? AND id = ?')
      .run(String(sku.name).toLowerCase(), uid, String(sku.id));
  }
  for (let i = 0; i < extraProducts; i += 1) {
    const id = `bulk_${i}`;
    insert.run(uid, id, `BULK-${i}`, 5, JSON.stringify({ id, name: id, category: 'Inventory', unit: 'pc', sell_price: 10, cost_price: 5, reorder_level: 1, published: false }));
  }
}

test('a row-store business checks out without loading or returning its catalogue', async () => {
  const { sqlite, db, env } = createMigratedWorkerEnv();
  try {
    const uid = 'rows_vendor';
    seedWorkerVendor(sqlite, { uid, username: 'rowsvendor', token: 'rows_token' });
    moveToRowStore(sqlite, uid, 500);
    const call = async (path: string, body: unknown) => {
      const response = await workerApp.fetch(
        new Request(`https://maze.test${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer rows_token' },
          body: JSON.stringify(body),
        }),
        env
      );
      return { status: response.status, body: (await response.json()) as Record<string, any> };
    };
    const sell = (saleUuid: string, ids: string[]) =>
      call('/api/business/sales', {
        items: ids.map((sku_id) => ({
          sku_id,
          qty: 1,
          payment_method: 'cash',
          sale_uuid: saleUuid,
          receipt_id: `r_${saleUuid}`,
        })),
      });
    const state = () =>
      decodeZ<Record<string, any>>(
        (sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get(uid) as { payload: string }).payload
      );
    const stock = (id: string) =>
      (sqlite.prepare('SELECT stock FROM biz_products WHERE business_id = ? AND id = ?').get(uid, id) as { stock: number })
        .stock;
    const first = `sku_${uid}_1`;

    const sold = await sell('s1', [first]);
    assert.equal(sold.status, 200, JSON.stringify(sold.body));
    assert.equal(sold.body.delta, true);
    assert.equal(sold.body.skus.length, 1);
    assert.equal(sold.body.sales.length, 1);
    assert.equal(stock(first), 39);
    assert.equal(stock('bulk_499'), 5);
    assert.deepEqual([state().skus.length, state().sales.length, state().rows_store], [0, 0, true]);

    const replay = await sell('s1', [first]);
    assert.equal(replay.body.idempotent_replay, true, JSON.stringify(replay.body));
    assert.equal(stock(first), 39);

    const trips = async (saleUuid: string, ids: string[]) => {
      const before = db.getQueryLog().length;
      assert.equal((await sell(saleUuid, ids)).status, 200);
      // Marketplace listings are one row per published product sold, sent together in one batch.
      return db.getQueryLog().slice(before).filter((sql) => !/vendor_listings/.test(sql)).length;
    };
    await trips('warm', [first]);
    const small = await trips('s2', ['bulk_0']);
    const large = await trips('s3', Array.from({ length: 50 }, (_, i) => `bulk_${i + 1}`));
    // Selling 50 different products must not read or write any more than selling one.
    assert.equal(large, small);

    const ok = async (path: string, body: unknown) => {
      const response = await call(path, body);
      assert.equal(response.status, 200, `${path} ${JSON.stringify(response.body)}`);
      return response.body;
    };
    const saleRows = () =>
      (sqlite.prepare('SELECT COUNT(*) AS n FROM biz_sales WHERE business_id = ?').get(uid) as { n: number }).n;

    // Voiding gives the stock back and removes only that line.
    const lines = saleRows();
    const voided = await ok('/api/business/sales/manage', { action: 'delete', id: sold.body.sales[0].id });
    assert.deepEqual([voided.delta, voided.removed_sale_ids, voided.skus.length], [true, [sold.body.sales[0].id], 1]);
    assert.equal(saleRows(), lines - 1);
    assert.equal(stock(first), 38 + 1);

    // A shift: open, sell, close. The close counts that shift's sales and nothing else.
    await ok('/api/business/shifts/open', { opening_float_kes: 500, register_name: 'Counter 1' });
    await ok('/api/business/sales', {
      items: [{ sku_id: first, qty: 2, payment_method: 'cash', sale_uuid: 'in_shift', receipt_id: 'r_in_shift' }],
    });
    await ok('/api/business/shifts/close', { declared_cash_kes: 700 });
    // The counter reply is blind, so the figures are read from the saved report.
    const shift = sqlite
      .prepare('SELECT expected_cash_kes, cash_variance_kes, z_report_snapshot_json AS report FROM register_shifts WHERE tenant_id = ?')
      .get(uid) as { expected_cash_kes: number; cash_variance_kes: number; report: string };
    assert.deepEqual([shift.expected_cash_kes, shift.cash_variance_kes], [700, 0]);
    assert.equal(JSON.parse(shift.report).shift_summary.saleCount, 1);
    assert.deepEqual([state().skus.length, state().sales.length, state().rows_store], [0, 0, true]);

    // Adding, renaming and removing products touches only those products.
    const product = (id: string) =>
      sqlite.prepare('SELECT sku_code, stock, rev, doc FROM biz_products WHERE business_id = ? AND id = ?').get(uid, id) as
        | { sku_code: string; stock: number; rev: number; doc: string }
        | undefined;
    const total = () => state().product_count as number;
    const added = await ok('/api/business/skus/bulk', {
      upserts: [{ name: 'Fresh Item', sell_price: 20, cost_price: 10, units_remaining: 4 }],
    });
    assert.deepEqual([added.delta, added.skus.length, total()], [true, 1, 503]);
    const freshId = added.skus[0].id as string;
    assert.match(product(freshId)!.sku_code, /-\d+$/);
    const freshCode = product(freshId)!.sku_code;

    // A second product asking for a code in use is given its own.
    const clash = await ok('/api/business/skus/bulk', {
      upserts: [{ name: 'Copycat', sku_code: freshCode, sell_price: 1, cost_price: 1, units_remaining: 1 }],
    });
    assert.notEqual(clash.skus[0].sku_code, freshCode);
    assert.equal(product(freshId)!.sku_code, freshCode);

    // Saving an unchanged product writes nothing to it.
    const revBefore = product(freshId)!.rev;
    const same = await ok('/api/business/skus/bulk', { upserts: [added.skus[0]] });
    assert.deepEqual([same.skus.length, product(freshId)!.rev], [0, revBefore]);

    const edited = await ok('/api/business/skus/bulk', {
      upserts: [{ ...added.skus[0], sell_price: 25 }],
      delete_ids: [clash.skus[0].id],
    });
    assert.deepEqual([edited.skus[0].sell_price, edited.removed_sku_ids, total()], [25, [clash.skus[0].id], 503]);
    assert.equal(product(clash.skus[0].id), undefined);

    // Receiving stock finds the product by name; an unknown name creates one.
    const received = await ok('/api/business/restocks', {
      items: [
        { item_name: 'fresh item', qty: 6, unit_cost: 12 },
        { item_name: 'Brand New', qty: 2, unit_cost: 5 },
      ],
    });
    assert.deepEqual([received.delta, received.skus.length, total()], [true, 2, 504]);
    assert.equal(product(freshId)!.stock, 10);
    const line = received.restocks.find((r: { item_name: string }) => r.item_name === 'fresh item');
    await ok('/api/business/restocks/manage', { action: 'delete', id: line.id });
    assert.equal(product(freshId)!.stock, 4);

    // A till's offline batch, and its retry.
    const batch = { batch_id: 'bat_1', lines: [{ s: 'bulk_100', q: 2, p: 10, m: 'c' }] };
    const batched = await ok('/api/business/sales/batch', batch);
    assert.deepEqual([batched.delta, batched.applied_lines, stock('bulk_100')], [true, 1, 3]);
    await ok('/api/business/sales/batch', batch);
    assert.equal(stock('bulk_100'), 3);

    // A till file names products by code.
    const key = (await ok('/api/business/pos/key', {})).api_key as string;
    const synced = await workerApp.fetch(
      new Request('https://maze.test/api/business/pos/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-store-key': key },
        body: JSON.stringify({ events: [{ event_id: 'e1', type: 'sale', sku_code: 'bulk-101', qty: 1 }] }),
      }),
      env
    );
    assert.equal(((await synced.json()) as { applied: number }).applied, 1);
    assert.equal(stock('bulk_101'), 4);

    // A refund gives the stock back once, and a second one for the same receipt is refused.
    const toRefund = batched.sales[0] as { id: string };
    const credit = await ok('/api/business/etims/credit-note', { sale_id: toRefund.id, rfd_rsn_cd: '01' });
    assert.deepEqual([credit.delta, stock('bulk_100')], [true, 5]);
    const twice = await call('/api/business/etims/credit-note', { sale_id: toRefund.id, rfd_rsn_cd: '01' });
    assert.equal(twice.status, 409, JSON.stringify(twice.body));
    assert.equal(stock('bulk_100'), 5);

    // Receiving a supplier order adds to the product it names.
    const order = await ok('/api/business/b2b-restock-orders', {
      supplier_name: 'Wholesaler',
      items: [{ sku_id: 'bulk_102', item_name: 'bulk_102', ordered_qty: 3, unit_cost: 5 }],
    });
    assert.equal(order.delta, true);
    const goodsIn = await ok('/api/business/b2b-restock-orders/receive', {
      order_id: order.order.id,
      confirm_all: true,
    });
    assert.deepEqual([goodsIn.delta, stock('bulk_102')], [true, 8]);
    assert.deepEqual([state().skus.length, state().sales.length, state().rows_store], [0, 0, true]);
  } finally {
    sqlite.close();
  }
});

test('a device reads a row-store catalogue once, then only what changed', async () => {
  const { sqlite, env } = createMigratedWorkerEnv();
  try {
    const uid = 'sync_vendor';
    seedWorkerVendor(sqlite, { uid, username: 'syncvendor', token: 'sync_token' });
    moveToRowStore(sqlite, uid, 2300);
    const send = async (method: string, path: string, body?: unknown) => {
      const response = await workerApp.fetch(
        new Request(`https://maze.test${path}`, {
          method,
          headers: { 'content-type': 'application/json', authorization: 'Bearer sync_token' },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
        env
      );
      const json = (await response.json()) as Record<string, any>;
      assert.equal(response.status, 200, `${path} ${JSON.stringify(json)}`);
      return json;
    };
    let pages: RowPage[] = [];
    const refresh = async () => {
      const state = await send('GET', '/api/business/state');
      assert.deepEqual([state.skus, state.sales], [[], []]);
      pages = [];
      return syncRows(state.rows as RowsMarker, async (position) => {
        const query = new URLSearchParams({ p: JSON.stringify(position.p), d: JSON.stringify(position.d) });
        if (position.s) query.set('s', JSON.stringify(position.s));
        const page = (await send('GET', `/api/business/rows?${query}`)) as unknown as RowPage;
        pages.push(page);
        return page;
      });
    };
    const first = `sku_${uid}_1`;

    const full = await refresh();
    const total = full.skus.length;
    assert.ok(total > 2300);
    assert.equal(pages.length, 3);

    // Nothing changed, so nothing is asked for.
    assert.equal((await refresh()).skus.length, total);
    assert.equal(pages.length, 0);

    const sold = await send('POST', '/api/business/sales', {
      items: [{ sku_id: first, qty: 1, payment_method: 'cash', sale_uuid: 'y1', receipt_id: 'r_y1' }],
    });
    const afterSale = await refresh();
    assert.deepEqual(pages.map((page) => [page.products.length, page.sales.length]), [[1, 1]]);
    assert.equal(afterSale.skus.find((sku) => sku.id === first)!.units_remaining, 39);
    assert.equal(afterSale.sales[0]!.id, sold.sales[0].id);

    await send('POST', '/api/business/sales/manage', { action: 'delete', id: sold.sales[0].id });
    await send('POST', '/api/business/skus/bulk', { upserts: [], delete_ids: ['bulk_7'] });
    const afterRemoval = await refresh();
    assert.equal(afterRemoval.sales.length, full.sales.length);
    assert.equal(afterRemoval.skus.length, total - 1);
    assert.ok(!afterRemoval.skus.some((sku) => sku.id === 'bulk_7'));

    // Saving the shop profile rebuilds listings from the rows, not from the empty record.
    const listings = () =>
      (sqlite.prepare('SELECT COUNT(*) AS n FROM vendor_listings WHERE vendor_uid = ?').get(uid) as { n: number }).n;
    await send('POST', '/api/profile/settings', {
      msg_visible: true,
      vendor_profile: {
        shop_name: 'syncvendor Mart',
        county: 'Nairobi',
        town: 'Westlands',
        exact_location: 'Parklands Rd',
        business_type: 'Shopping',
      },
    });
    assert.ok(listings() > 0, 'listings were dropped');
  } finally {
    sqlite.close();
  }
});

test('a stock count on a row-store business corrects the product rows once', async () => {
  const { sqlite, db } = createMigratedWorkerEnv();
  try {
    const uid = 'rows_count';
    seedWorkerVendor(sqlite, { uid, username: 'rowscount', token: 'rows_count_token' });
    moveToRowStore(sqlite, uid, 3);
    const d1 = db as unknown as Parameters<typeof loadBlobSkus>[0];
    const listed = await loadBlobSkus(d1, uid, 'main', 'default', ['bulk_1']);
    assert.deepEqual(listed?.map((sku) => [sku.id, sku.units_remaining]), [['bulk_1', 5]]);
    for (let i = 0; i < 2; i += 1) {
      await applyStocktakeToBlob(d1, uid, 'session_1', [{ sku_id: 'bulk_1', qty_delta: -2 }], '2026-12-29T10:00:00Z');
    }
    const row = sqlite.prepare('SELECT stock FROM biz_products WHERE business_id = ? AND id = ?').get(uid, 'bulk_1');
    assert.equal((row as { stock: number }).stock, 3);
  } finally {
    sqlite.close();
  }
});

test('a business moves to the row store and back with nothing lost', async () => {
  const { sqlite, env } = createMigratedWorkerEnv();
  try {
    const uid = 'mover';
    seedWorkerVendor(sqlite, { uid, username: 'mover', token: 'mover_token' });
    seedWorkerVendor(sqlite, { uid: 'root', username: 'root', token: 'root_token' });
    sqlite.prepare('UPDATE users SET admin = 1 WHERE uid = ?').run('root');
    // Enough products to need several insert chunks.
    updateSeedVendorState(sqlite, uid, (state) => {
      const skus = state.skus as Array<Record<string, unknown>>;
      for (let i = 0; i < 6000; i += 1) {
        skus.push({ ...skus[0], id: `many_${i}`, sku_code: '', name: `Item ${i}`, published: false });
      }
    });
    const record = () =>
      decodeZ<Record<string, any>>(
        (sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get(uid) as { payload: string }).payload
      );
    const count = (table: string) =>
      (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE business_id = ?`).get(uid) as { n: number }).n;
    const call = async (token: string, path: string, body: unknown, extra: Record<string, unknown> = {}) => {
      const response = await workerApp.fetch(
        new Request(`https://maze.test${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        }),
        { ...env, ...extra }
      );
      return { status: response.status, body: (await response.json()) as Record<string, any> };
    };
    const admin = (action: string, extra?: Record<string, unknown>) =>
      call('root_token', '/api/admin/row-store', { uid, action }, extra);
    const total = record().skus.length as number;

    assert.equal((await call('mover_token', '/api/admin/row-store', { uid, action: 'move' })).status, 403);
    // Moving is off unless the deployment says otherwise.
    assert.equal((await admin('move')).status, 409);
    const moved = await admin('move', { ROW_STORE_MOVES: 'on' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual([count('biz_products'), record().skus.length, record().product_count], [total, 0, total]);
    assert.equal((await admin('move', { ROW_STORE_MOVES: 'on' })).status, 409);

    // A sale works on the moved data.
    const sold = await call('mover_token', '/api/business/sales', {
      items: [{ sku_id: 'many_5999', qty: 1, payment_method: 'cash', sale_uuid: 'after', receipt_id: 'r_after' }],
    });
    assert.equal(sold.status, 200, JSON.stringify(sold.body));

    const back = await admin('undo');
    assert.equal(back.status, 200, JSON.stringify(back.body));
    const restored = record();
    assert.deepEqual(
      [restored.skus.length, restored.sales.length, restored.rows_store, count('biz_products'), count('biz_sales')],
      [total, 1, undefined, 0, 0]
    );
    const codes = new Set(restored.skus.map((sku: { sku_code: string }) => sku.sku_code.toLowerCase()));
    assert.equal(codes.size, total);
  } finally {
    sqlite.close();
  }
});
