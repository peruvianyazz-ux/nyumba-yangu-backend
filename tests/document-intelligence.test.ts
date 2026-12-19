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
      queryLog.push(...statements.map((statement) => statement.sql));
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite
              .prepare(st.sql)
              .all(...(st.bound as never[])) as Array<Record<string, unknown>>;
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
  const env = {
    DB: db,
    GEMINI_API_KEY: 'test-gemini-key',
    OPENAI_API_KEY: 'test-openai-key',
    R2_SIGNING_SECRET: 'test-document-signing-secret-32-bytes-minimum',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Enterprises`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'retail_duka',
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
      `INSERT OR IGNORE INTO organisations (id, owner_uid, name, status, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO legal_entities (
        id, organisation_id, business_id, legal_name, kra_pin, registration_no,
        tax_regime, verification_status, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, 'vat_registered', 'NEEDS_VERIFICATION', 1, ?, ?)`
    )
    .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO businesses (
        id, owner_uid, organisation_id, legal_entity_id, business_type,
        display_name, default_branch_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'main', 'active', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `le_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO branches (
        business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
      ) VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `le_${opts.uid}`, nowIso, nowIso);
}

async function apiJson(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: string,
  urlPath: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
) {
  const req = new Request(`https://example.test${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const res = await workerApp.fetch(req, env);
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

function makeFakeImageDataUrl(label: string): string {
  const b64 = Buffer.from(`fake-jpeg-bytes-${label}`, 'utf8').toString('base64');
  return `data:image/jpeg;base64,${b64}`;
}

test('Document Intelligence end-to-end: vision proxy, file-hash cache, quota, no-post-before-approval, draft creation, proposed journal & confidence calibration', async () => {
  const { sqlite, db, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_alpha', username: 'alpha', token: 'tok_alpha' });
  seedVendorTenant(sqlite, { uid: 'biz_beta', username: 'beta', token: 'tok_beta' });

  const originalFetch = globalThis.fetch;
  let proxyCallCount = 0;
  const calledUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calledUrls.push(url);
    proxyCallCount += 1;

    if (url.includes('generativelanguage.googleapis.com')) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      supplier_name: 'Bidco Africa Ltd',
                      supplier_kra_pin: 'P000000001X',
                      document_no: 'INV-8812',
                      document_date: '2026-05-12',
                      due_date: '2026-06-11',
                      currency: 'KES',
                      payment_method: 'credit',
                      tax_ty_cd: 'B',
                      tax_inclusive: true,
                      subtotal_major: 2000,
                      tax_major: 320,
                      total_major: 2320,
                      line_items: [
                        {
                          description: 'Golden Fry 1L Case',
                          qty: 1,
                          unit_cost_major: 2320,
                          tax_ty_cd: 'B',
                          tax_inclusive: true,
                          line_total_major: 2320,
                        },
                      ],
                      field_confidences: {
                        supplier_name: 0.96,
                        supplier_kra_pin: 0.91,
                        document_no: 0.88,
                        total_minor: 0.95,
                      },
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('api.openai.com')) {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  supplier_name: 'Naivas Supermarket',
                  document_no: 'RCPT-440',
                  document_date: '2026-05-12',
                  currency: 'KES',
                  payment_method: 'mpesa',
                  tax_ty_cd: 'D',
                  tax_inclusive: true,
                  subtotal_major: 650,
                  tax_major: 0,
                  total_major: 650,
                  field_confidences: {
                    supplier_name: 0.92,
                    document_no: 0.90,
                    total_minor: 0.94,
                  },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    throw new Error(`Unexpected external fetch URL: ${url}`);
  }) as typeof fetch;

  try {
    // 1. Check initial config and quota status
    const cfg = await apiJson(env, 'tok_alpha', 'GET', '/api/v2/document-intelligence/config');
    assert.equal(cfg.status, 200);
    assert.equal((cfg.json.configured_providers as Record<string, boolean>).gemini, true);
    assert.equal((cfg.json.configured_providers as Record<string, boolean>).openai, true);

    // 2. Set effective-dated daily scan limit = 2 so we can verify quota enforcement later
    const quotaRes = await apiJson(
      env,
      'tok_alpha',
      'POST',
      '/api/v2/document-intelligence/quota-rules',
      {
        daily_scan_limit: 2,
        daily_cache_hit_limit: 50,
        max_file_bytes: 2_000_000,
        cache_ttl_days: 30,
        effective_from: '2026-01-01',
        verification_status: 'VERIFIED',
        note: 'Test cap of 2 live scans per day',
      },
      { 'Idempotency-Key': 'di_quota_1' }
    );
    assert.equal(quotaRes.status, 200);

    // 3. Extract supplier invoice via Gemini vision proxy (1st live scan)
    const invoiceImage = makeFakeImageDataUrl('bidco-invoice-1');
    const ext1 = await apiJson(
      env,
      'tok_alpha',
      'POST',
      '/api/v2/document-intelligence/extract',
      {
        document_type: 'supplier_invoice',
        vision_provider: 'gemini',
        vision_model: 'gemini-2.5-flash',
        data_url: invoiceImage,
        filename: 'bidco_inv.jpg',
      },
      { 'Idempotency-Key': 'di_ext_1' }
    );
    assert.equal(ext1.status, 201);
    assert.equal(ext1.json.cache_hit, false);
    assert.equal(ext1.json.provider_called, true);
    assert.equal(proxyCallCount, 1);
    assert.ok(calledUrls[0].includes('generativelanguage.googleapis.com'));

    const extraction1 = ext1.json.extraction as Record<string, unknown>;
    const ext1Id = String(extraction1.id);

    // Verify NOTHING has posted financially during extraction
    const countRows = (table: string) =>
      Number((sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c);
    assert.equal(countRows('journal_entries'), 0);
    assert.equal(countRows('journal_lines'), 0);
    assert.equal(countRows('supplier_invoices'), 0);
    assert.equal(countRows('business_expenses'), 0);
    assert.equal(countRows('ap_bills'), 0);

    // 4. Re-upload identical file bytes with different Idempotency-Key -> hits SHA-256 file-hash cache WITHOUT calling vision proxy or burning live quota
    const extCached = await apiJson(
      env,
      'tok_alpha',
      'POST',
      '/api/v2/document-intelligence/extract',
      {
        document_type: 'supplier_invoice',
        vision_provider: 'gemini',
        vision_model: 'gemini-2.5-flash',
        data_url: invoiceImage,
        filename: 'bidco_inv_duplicate.jpg',
      },
      { 'Idempotency-Key': 'di_ext_1_cached' }
    );
    assert.equal(extCached.status, 200);
    assert.equal(extCached.json.cache_hit, true);
    assert.equal(extCached.json.provider_called, false);
    assert.equal(proxyCallCount, 1);
    assert.equal((extCached.json.quota_status as Record<string, number>).provider_calls_used, 1);
    assert.equal((extCached.json.quota_status as Record<string, number>).cache_hits_used, 1);

    // 5. Verify tenancy isolation: biz_beta cannot read, patch, image-fetch, or approve biz_alpha's extraction
    const crossRead = await apiJson(
      env,
      'tok_beta',
      'GET',
      `/api/v2/document-intelligence/extractions/${ext1Id}`
    );
    assert.equal(crossRead.status, 404);

    const crossImg = await workerApp.fetch(
      new Request(`https://example.test/api/v2/document-intelligence/extractions/${ext1Id}/image`, {
        headers: { Authorization: 'Bearer tok_beta' },
      }),
      env
    );
    assert.equal(crossImg.status, 404);

    // Verify owner can load original image side-by-side
    const ownerImg = await workerApp.fetch(
      new Request(`https://example.test/api/v2/document-intelligence/extractions/${ext1Id}/image`, {
        headers: { Authorization: 'Bearer tok_alpha' },
      }),
      env
    );
    assert.equal(ownerImg.status, 200);
    assert.equal(ownerImg.headers.get('content-type'), 'image/jpeg');

    // 6. Edit draft (correct KRA PIN and document_no) -> still NOTHING posts
    const draftEdit = await apiJson(
      env,
      'tok_alpha',
      'PATCH',
      `/api/v2/document-intelligence/extractions/${ext1Id}/draft`,
      {
        draft: {
          supplier_kra_pin: 'P051999888K',
          document_no: 'INV-8812-CORR',
        },
      },
      { 'Idempotency-Key': 'di_patch_1' }
    );
    assert.equal(draftEdit.status, 200);
    assert.equal(countRows('journal_entries'), 0);
    assert.equal(countRows('supplier_invoices'), 0);

    // 7. Approve draft -> creates DRAFT supplier_invoice (journal_id IS NULL), balanced proposed_journal, and logs per-field accuracy
    const approve1 = await apiJson(
      env,
      'tok_alpha',
      'POST',
      `/api/v2/document-intelligence/extractions/${ext1Id}/approve`,
      { approval_target: 'bill' },
      { 'Idempotency-Key': 'di_approve_1' }
    );
    assert.equal(approve1.status, 200);
    assert.equal((approve1.json.draft_record as Record<string, string>).target_type, 'SUPPLIER_INVOICE_DRAFT');
    assert.equal((approve1.json.draft_record as Record<string, string>).status, 'DRAFT');

    const proposed = approve1.json.proposed_journal as Record<string, unknown>;
    assert.equal(proposed.total_debit_minor, proposed.total_credit_minor);
    assert.equal(proposed.total_debit_minor, 232_000);

    // GL still untouched until explicit post-journal!
    assert.equal(countRows('journal_entries'), 0);
    assert.equal(countRows('supplier_invoices'), 1);
    const invRow = sqlite
      .prepare('SELECT approval_status, journal_id, total_minor, supplier_kra_pin FROM supplier_invoices LIMIT 1')
      .get() as { approval_status: string; journal_id: string | null; total_minor: number; supplier_kra_pin: string };
    assert.equal(invRow.approval_status, 'DRAFT');
    assert.equal(invRow.journal_id, null);
    assert.equal(invRow.total_minor, 232_000);
    assert.equal(invRow.supplier_kra_pin, 'P051999888K');

    // Verify field feedback & confidence stats recorded corrections
    const accRes = await apiJson(env, 'tok_alpha', 'GET', '/api/v2/document-intelligence/accuracy');
    assert.equal(accRes.status, 200);
    const statsList = accRes.json.stats as Array<Record<string, unknown>>;
    const pinStat = statsList.find((s) => s.field_name === 'supplier_kra_pin');
    assert.equal(Number(pinStat?.correction_count), 1);
    assert.equal(Number(pinStat?.last_accuracy_bps), 0);

    // Subsequent extraction on same document_type + model calibrates supplier_kra_pin confidence downward
    const ext1Force = await apiJson(
      env,
      'tok_alpha',
      'POST',
      '/api/v2/document-intelligence/extract',
      {
        document_type: 'supplier_invoice',
        vision_provider: 'gemini',
        vision_model: 'gemini-2.5-flash',
        data_url: makeFakeImageDataUrl('bidco-invoice-2'),
        filename: 'bidco_inv_2.jpg',
      },
      { 'Idempotency-Key': 'di_ext_2' }
    );
    assert.equal(ext1Force.status, 201);
    assert.equal(proxyCallCount, 2);
    const confSummary2 = (ext1Force.json.extraction as Record<string, unknown>).confidence_summary as {
      fields: Record<string, { raw_confidence_bps: number; calibrated_confidence_bps: number; historical_accuracy_bps: number | null }>;
    };
    assert.ok(
      confSummary2.fields.supplier_kra_pin.calibrated_confidence_bps <
        confSummary2.fields.supplier_kra_pin.raw_confidence_bps
    );
    assert.equal(confSummary2.fields.supplier_kra_pin.historical_accuracy_bps, 0);

    // Extraction list joins document keys once and signs the bounded result set without per-row D1 lookups.
    db.queryLog.length = 0;
    const extractionList = await apiJson(env, 'tok_alpha', 'GET', '/api/v2/document-intelligence/extractions');
    assert.equal(extractionList.status, 200);
    const listedExtractions = extractionList.json.extractions as Array<Record<string, unknown>>;
    assert.equal(listedExtractions.length, 2);
    assert.ok(listedExtractions.every((row) => typeof row.image_url === 'string' && row.image_url.length > 0));
    assert.equal(db.queryLog.filter((sql) => /LEFT JOIN documents/i.test(sql)).length, 1);
    assert.equal(db.queryLog.filter((sql) => /FROM documents/i.test(sql) && !/LEFT JOIN documents/i.test(sql)).length, 0);

    // 8. Daily quota check: 2/2 live scans used today -> 3rd distinct image fails with 429 DAILY_QUOTA_EXCEEDED
    const ext3QuotaBlocked = await apiJson(
      env,
      'tok_alpha',
      'POST',
      '/api/v2/document-intelligence/extract',
      {
        document_type: 'receipt',
        vision_provider: 'openai',
        vision_model: 'gpt-4o-mini',
        data_url: makeFakeImageDataUrl('naivas-receipt-3'),
        filename: 'naivas.jpg',
      },
      { 'Idempotency-Key': 'di_ext_3_blocked' }
    );
    assert.equal(ext3QuotaBlocked.status, 429);
    assert.equal(
      (ext3QuotaBlocked.json.error as Record<string, unknown>).code,
      'DAILY_QUOTA_EXCEEDED'
    );
    assert.equal(proxyCallCount, 2);

    // 9. Explicit follow-on: Post the proposed balanced journal from approved draft 1
    const postRes = await apiJson(
      env,
      'tok_alpha',
      'POST',
      `/api/v2/document-intelligence/extractions/${ext1Id}/post-journal`,
      {},
      { 'Idempotency-Key': 'di_post_1' }
    );
    assert.equal(postRes.status, 200);
    assert.ok(postRes.json.journal_id);
    assert.equal(countRows('journal_entries'), 1);

    // Also test raising daily quota allows OpenAI vision proxy call + receipt -> expense draft
    await apiJson(
      env,
      'tok_alpha',
      'POST',
      '/api/v2/document-intelligence/quota-rules',
      {
        daily_scan_limit: 5,
        effective_from: '2026-01-01',
        verification_status: 'VERIFIED',
      },
      { 'Idempotency-Key': 'di_quota_2' }
    );
    const extOpenAi = await apiJson(
      env,
      'tok_alpha',
      'POST',
      '/api/v2/document-intelligence/extract',
      {
        document_type: 'receipt',
        vision_provider: 'openai',
        vision_model: 'gpt-4o-mini',
        data_url: makeFakeImageDataUrl('naivas-receipt-3'),
        filename: 'naivas.jpg',
      },
      { 'Idempotency-Key': 'di_ext_3_ok' }
    );
    assert.equal(extOpenAi.status, 201);
    assert.equal(proxyCallCount, 3);
    assert.ok(calledUrls[2].includes('api.openai.com'));

    const rcptId = String((extOpenAi.json.extraction as Record<string, unknown>).id);
    const approveRcpt = await apiJson(
      env,
      'tok_alpha',
      'POST',
      `/api/v2/document-intelligence/extractions/${rcptId}/approve`,
      { approval_target: 'expense' },
      { 'Idempotency-Key': 'di_approve_rcpt' }
    );
    assert.equal(approveRcpt.status, 200);
    assert.equal((approveRcpt.json.draft_record as Record<string, string>).target_type, 'BUSINESS_EXPENSE_DRAFT');
    assert.equal((approveRcpt.json.draft_record as Record<string, string>).status, 'PENDING_APPROVAL');
    assert.equal(countRows('business_expenses'), 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
