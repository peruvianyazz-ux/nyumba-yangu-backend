import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import workerApp from '../worker/index.ts';
import { runScheduledJobsBatch } from '../worker/modules/jobs/scheduled.ts';

function createMockD1(sqlite: DatabaseSync) {
  function makeBound(sql: string, params: unknown[]) {
    const args = params as never[];
    return {
      async first<T>() {
        return (sqlite.prepare(sql).get(...args) as T) ?? null;
      },
      async all<T>() {
        return { results: sqlite.prepare(sql).all(...args) as T[], success: true };
      },
      async run() {
        const res = sqlite.prepare(sql).run(...args);
        return {
          success: true,
          meta: {
            changes: Number(res.changes ?? 0),
            last_row_id: Number(res.lastInsertRowid ?? 0),
          },
        };
      },
    };
  }

  return {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return makeBound(sql, params);
        },
        async first<T>() {
          return (sqlite.prepare(sql).get() as T) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(sql).all() as T[], success: true };
        },
        async run() {
          const res = sqlite.prepare(sql).run();
          return {
            success: true,
            meta: {
              changes: Number(res.changes ?? 0),
              last_row_id: Number(res.lastInsertRowid ?? 0),
            },
          };
        },
      };
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      const results = [];
      for (const stmt of statements) {
        results.push(await stmt.run());
      }
      return results;
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 1 };
    },
  };
}

function loadMigrationsUpTo(sqlite: DatabaseSync, maxPrefix: string): void {
  const migDir = path.resolve(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql') && f <= `${maxPrefix}~`)
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
  }
}

async function seedAuthenticatedAdminBusiness(sqlite: DatabaseSync) {
  const nowSec = Math.floor(Date.now() / 1000);
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      'INSERT INTO users (uid, username, salt, hash, role, admin, pending, approved, created, created_ts, vendor_profile) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      'biz_1',
      'admin',
      'salt',
      'hash',
      'vendor',
      1,
      0,
      1,
      nowIso,
      nowSec,
      JSON.stringify({ shop_name: 'Kileleshwa Fresh Mart', business_type: 'Retail Shop' })
    );

  const rawToken = 'tok_erp_bootstrap_test';
  const digestBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawToken));
  const digest = [...new Uint8Array(digestBuf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  sqlite
    .prepare(
      'INSERT INTO sessions (id, digest, uid, device_label, created, last_seen, expires) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run('sess_1', digest, 'biz_1', 'test-browser', nowIso, nowIso, nowSec + 7200);

  return rawToken;
}

describe('Worker ERP & Customer Ledger unmigrated D1 bootstrap', () => {
  it('bootstraps an unmigrated (0001-only) D1 database for Customer Ledger (AR) and all /api/v2/* ERP modules', async () => {
    const sqlite = new DatabaseSync(':memory:');
    loadMigrationsUpTo(sqlite, '0001_init.sql');
    const token = await seedAuthenticatedAdminBusiness(sqlite);
    const db = createMockD1(sqlite);
    const env = { DB: db, CORS_ORIGINS: '*' } as unknown as Parameters<typeof workerApp.fetch>[1];

    // Concurrent mount calls matching CustomerLedgerConsole.loadAll()
    const arEndpoints = [
      '/api/v2/ar/customers',
      '/api/v2/ar/invoices',
      '/api/v2/ar/receipts',
      '/api/v2/ar/notes',
      '/api/v2/ar/write-offs',
      '/api/v2/ar/ageing',
      '/api/v2/ar/dunning/rules',
      '/api/v2/ar/dunning/logs',
    ];
    const arResponses = await Promise.all(
      arEndpoints.map((ep) =>
        workerApp.fetch(
          new Request(`https://worker.test${ep}`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
          env
        )
      )
    );
    for (let i = 0; i < arEndpoints.length; i += 1) {
      assert.equal(
        arResponses[i].status,
        200,
        `${arEndpoints[i]} should return 200 on unmigrated D1`
      );
    }

    // End-to-end AR flow: register customer -> credit invoice -> receipt allocation -> credit note -> ageing & statement
    const custRes = await workerApp.fetch(
      new Request('https://worker.test/api/v2/ar/customers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'ar_cust_boot_1',
        },
        body: JSON.stringify({
          name: 'Nairobi Wholesale Buyers Ltd',
          phone: '254700111222',
          credit_limit_minor: 1000000,
          payment_terms_days: 30,
        }),
      }),
      env
      );
    assert.equal(custRes.status, 201);
    const custJson = (await custRes.json()) as { customer: { id: string } };
    const customerId = custJson.customer.id;

    const invRes = await workerApp.fetch(
      new Request('https://worker.test/api/v2/ar/invoices', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'ar_inv_boot_1',
        },
        body: JSON.stringify({
          customer_id: customerId,
          invoice_date: '2026-12-09',
          due_date: '2027-01-08',
          lines: [
            {
              description: 'Bulk Cooking Oil 20L',
              qty: 2,
              unit_price_minor: 250000,
              tax_ty_cd: 'B',
              tax_inclusive: true,
            },
          ],
        }),
      }),
      env
      );
    assert.equal(invRes.status, 201);
    const invJson = (await invRes.json()) as { invoice: { id: string } };

    const rcptRes = await workerApp.fetch(
      new Request('https://worker.test/api/v2/ar/receipts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'ar_rcpt_boot_1',
        },
        body: JSON.stringify({
          customer_id: customerId,
          receipt_date: '2026-12-09',
          payment_method: 'mpesa',
          payment_reference: 'UJK999TEST',
          amount_minor: 200000,
          allocations: [{ invoice_id: invJson.invoice.id, amount_minor: 200000 }],
        }),
      }),
      env
      );
    assert.equal(rcptRes.status, 201);

    const stmtRes = await workerApp.fetch(
      new Request(`https://worker.test/api/v2/ar/customers/${customerId}/statement`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
      );
    assert.equal(stmtRes.status, 200);
    const stmtJson = (await stmtRes.json()) as { statement: { closing_balance_minor: number } };
    assert.equal(stmtJson.statement.closing_balance_minor, 300000);

    // Verify all other ERP v2 modules respond 200 without missing-table 500s
    const erpModuleEndpoints = [
      '/api/v2/ap/suppliers',
      '/api/v2/ap/bills',
      '/api/v2/ap/payments',
      '/api/v2/ap/ageing',
      '/api/v2/bank-reconciliation/summary',
      '/api/v2/accounting/close/overview',
      '/api/v2/accounting/coa',
      '/api/v2/inventory/valuation',
      '/api/v2/warehouse/transfers',
      '/api/v2/fixed-assets/overview',
      '/api/v2/tax/overview',
      '/api/v2/etims/submissions',
      '/api/v2/payroll/overview',
      '/api/v2/treasury-fx/overview',
      '/api/v2/reporting/policies',
      '/api/v2/reporting/statements',
      '/api/v2/budgets/meta',
      '/api/v2/budgets',
      '/api/v2/cost-accounting/meta',
      '/api/v2/cost-accounting/profitability',
      '/api/v2/procurement/purchase-orders',
      '/api/v2/crm/leads',
      '/api/v2/commerce/price-levels',
      '/api/v2/produce/bootstrap',
      '/api/v2/food/bootstrap',
      '/api/v2/salon/bootstrap',
      '/api/v2/franchise/overview',
      '/api/v2/vault-contracts',
      '/api/v2/workflows/definitions',
      '/api/v2/projects',
      '/api/v2/manufacturing/boms',
      '/api/v2/fulfillment/rules',
      '/api/v2/business/org/structure',
      '/api/v2/business/rbac/roles',
      '/api/v2/business/audit/events',
      '/api/v2/business/rules',
      '/api/v2/business/approvals',
      '/api/v2/jobs',
    ];
    for (const ep of erpModuleEndpoints) {
      const r = await workerApp.fetch(
        new Request(`https://worker.test${ep}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        env
        );
      assert.equal(r.status, 200, `${ep} returned ${r.status}`);
    }
  });

  it('upgrades partially migrated (0001..0019) D1 cleanly across legacy ERP summary and Customer Ledger', async () => {
    const sqlite = new DatabaseSync(':memory:');
    loadMigrationsUpTo(sqlite, '0019_erp_marketplace_affiliate.sql');
    const token = await seedAuthenticatedAdminBusiness(sqlite);
    const db = createMockD1(sqlite);
    const env = { DB: db, CORS_ORIGINS: '*' } as unknown as Parameters<typeof workerApp.fetch>[1];

    const summaryRes = await workerApp.fetch(
      new Request('https://worker.test/api/business/erp/summary?period_ym=2026-12', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
      );
    assert.equal(summaryRes.status, 200);

    const arRes = await workerApp.fetch(
      new Request('https://worker.test/api/v2/ar/customers', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
      );
    assert.equal(arRes.status, 200);
  });

  it('preserves existing data (including jobs rows) on fully migrated (0001..0051) D1 and runs scheduled jobs cleanly', async () => {
    const sqlite = new DatabaseSync(':memory:');
    loadMigrationsUpTo(sqlite, '0051_salon_services.sql');
    const token = await seedAuthenticatedAdminBusiness(sqlite);
    const nowIso = new Date().toISOString();
    sqlite
      .prepare(
        `INSERT INTO jobs (
          id, business_id, branch_id, type, payload, status, attempts, max_attempts,
          next_run_at, idempotency_key, created_at, updated_at
        ) VALUES (?, ?, 'main', 'report_generate', '{}', 'completed', 1, 5, ?, 'keep_me', ?, ?)`
      )
      .run('job_preserve_1', 'biz_1', nowIso, nowIso, nowIso);

    const db = createMockD1(sqlite);
    const env = { DB: db, CORS_ORIGINS: '*' } as unknown as Parameters<typeof workerApp.fetch>[1];

    const custRes = await workerApp.fetch(
      new Request('https://worker.test/api/v2/ar/customers', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
      );
    assert.equal(custRes.status, 200);

    const keptJob = sqlite
      .prepare('SELECT id FROM jobs WHERE id = ?')
      .get('job_preserve_1') as { id: string } | undefined;
    assert.equal(keptJob?.id, 'job_preserve_1');

    const schedRes = await runScheduledJobsBatch(env as Parameters<typeof runScheduledJobsBatch>[0], {
      maxJobs: 2,
      forceNightlyIntegrity: false,
    });
    assert.equal(typeof schedRes.claimed, 'number');
  });
});
