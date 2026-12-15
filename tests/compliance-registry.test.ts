import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import {
  evaluateComplianceApplicability,
  resolveEffectiveRegulatoryRules,
} from '../src/shared/compliance/engine.ts';
import {
  DEFAULT_REGULATORY_RULE_TEMPLATES,
  buildSeedHistoryEntry,
} from '../src/shared/compliance/seedTemplates.ts';
import { signStaffHeaders } from './helpers/staffHeaders.ts';
import {
  COMPLIANCE_DISCLAIMER,
  COMPLIANCE_PACK_CODES,
  type ComplianceBusinessProfile,
  type RegulatoryRuleRow,
} from '../src/shared/compliance/types.ts';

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
        httpMetadata: { contentType: 'application/pdf' },
        async arrayBuffer() {
          return found.buffer.slice(found.byteOffset, found.byteOffset + found.byteLength);
        },
      };
    },
  };
  const env = {
    DB: db,
    VAULT_R2: mockR2,
    R2_SIGNING_SECRET: 'test-compliance-signing-secret',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env, r2Objects };
}

function seedTenant(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    businessType: string;
    county: string;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Shop`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: opts.county,
    town: 'Central',
    business_type: opts.businessType,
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
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, opts.businessType, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, county, town, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', ?, ?, 'Central', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, shopName, opts.county, nowIso, nowIso);
}

async function apiReq(
  env: Parameters<typeof workerApp.fetch>[1],
  method: string,
  urlPath: string,
  token: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    ...extraHeaders,
  };
  if (method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
    if (!headers['Idempotency-Key']) {
      headers['Idempotency-Key'] = `idem_${crypto.randomUUID()}`;
    }
  }
  await signStaffHeaders(env, headers);
  const req = new Request(`https://maze.local${urlPath}`, {
    method,
    headers,
    body: method !== 'GET' && method !== 'HEAD' ? JSON.stringify(body ?? {}) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

function buildRuleRowsFromTemplates(businessId: string): RegulatoryRuleRow[] {
  const nowIso = '2025-01-01T00:00:00.000Z';
  const hist = JSON.stringify(buildSeedHistoryEntry(nowIso));
  return DEFAULT_REGULATORY_RULE_TEMPLATES.map((t) => ({
    id: `reg_${businessId}_${t.pack_code.toLowerCase()}_v1`,
    business_id: businessId,
    pack_code: t.pack_code,
    identifier: t.identifier,
    title: t.title,
    authority: t.authority,
    jurisdiction: t.jurisdiction,
    industry: t.industry,
    effective_from: t.effective_from,
    expiry_date: t.expiry_date,
    version: t.version,
    is_active: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: t.due_cadence,
    due_day_of_month: t.due_day_of_month,
    lead_alert_days: t.lead_alert_days,
    fee_minor: t.fee_minor,
    required_data_json: JSON.stringify(t.required_data),
    validation_rule_json: JSON.stringify(t.validation_rule),
    evidence_required_json: JSON.stringify(t.evidence_required),
    applicability_criteria_json: JSON.stringify(t.applicability_criteria),
    checklist_template_json: JSON.stringify(t.checklist_template),
    update_history_json: hist,
    notes: t.notes,
    created_at: nowIso,
    updated_at: nowIso,
  }));
}

test('pure applicability engine evaluates vertical, county, legal entity and staff across all 11 packs', () => {
  const rules = buildRuleRowsFromTemplates('biz_pure');
  const effective = resolveEffectiveRegulatoryRules(rules, '2026-06-15');
  assert.equal(effective.length, COMPLIANCE_PACK_CODES.length);

  const pharmacyProfile: ComplianceBusinessProfile = {
    business_id: 'biz_pure',
    branch_id: 'main',
    business_vertical: 'Pharmacy & Chemists',
    county: 'Nairobi',
    town: 'Westlands',
    legal_entity_type: 'LIMITED_COMPANY',
    employee_count: 6,
    handles_personal_data: 1,
    operates_delivery_fleet: 0,
    sells_agrochemicals_or_pesticides: 0,
    handles_energy_or_fuel_lpg: 0,
    operates_isp_or_telecom: 0,
    handles_pharmaceuticals: 1,
    updated_at: '2026-06-15T00:00:00Z',
  };

  const pharmaDecisions = evaluateComplianceApplicability(effective, {
    profile: pharmacyProfile,
    asOfDate: '2026-06-15',
  });
  const byCode = new Map(pharmaDecisions.map((d) => [d.pack_code, d]));

  assert.equal(byCode.get('KRA')?.status, 'APPLICABLE');
  assert.equal(byCode.get('ODPC')?.status, 'APPLICABLE');
  assert.equal(byCode.get('NSSF')?.status, 'APPLICABLE');
  assert.equal(byCode.get('SHIF')?.status, 'APPLICABLE');
  assert.equal(byCode.get('HOUSING_LEVY')?.status, 'APPLICABLE');
  assert.equal(byCode.get('PPB')?.status, 'APPLICABLE');
  assert.equal(byCode.get('COUNTY_PERMIT')?.status, 'APPLICABLE');
  assert.equal(byCode.get('PCPB')?.status, 'NOT_APPLICABLE');
  assert.equal(byCode.get('CA')?.status, 'NOT_APPLICABLE');
  assert.equal(byCode.get('EPRA')?.status, 'NOT_APPLICABLE');
  assert.equal(byCode.get('NTSA')?.status, 'NOT_APPLICABLE');

  const agroSoleTrader: ComplianceBusinessProfile = {
    ...pharmacyProfile,
    business_vertical: 'Agrovet & Farm',
    county: 'Nakuru',
    legal_entity_type: 'SOLE_PROPRIETOR',
    employee_count: 0,
    handles_pharmaceuticals: 0,
    sells_agrochemicals_or_pesticides: 1,
  };
  const agroDecisions = evaluateComplianceApplicability(effective, {
    profile: agroSoleTrader,
    asOfDate: '2026-06-15',
  });
  const agroByCode = new Map(agroDecisions.map((d) => [d.pack_code, d]));
  assert.equal(agroByCode.get('PCPB')?.status, 'APPLICABLE');
  assert.equal(agroByCode.get('NSSF')?.status, 'NOT_APPLICABLE');
  assert.equal(agroByCode.get('SHIF')?.status, 'NOT_APPLICABLE');
  assert.equal(agroByCode.get('HOUSING_LEVY')?.status, 'NOT_APPLICABLE');
  assert.equal(agroByCode.get('PPB')?.status, 'CONDITIONAL');
});

test('worker compliance endpoints seed NEEDS_VERIFICATION packs, enforce verification/versioning, upload evidence, post balanced GL fee, and block unauthorized roles/tenants', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedTenant(sqlite, {
    uid: 'biz_comp_a',
    username: 'kcare',
    token: 'tok_comp_a',
    businessType: 'Pharmacy & Chemists',
    county: 'Nairobi',
  });
  seedTenant(sqlite, {
    uid: 'biz_comp_b',
    username: 'otherbiz',
    token: 'tok_comp_b',
    businessType: 'Shopping',
    county: 'Mombasa',
  });

  // Seed real staff identities; authorization derives roles from these rows, not role headers.
  const createdAt = new Date().toISOString();
  const seedComplianceStaff = (id: string, name: string, role: string) => {
    sqlite.prepare(
      "INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created) VALUES (?, ?, ?, ?, 'test-salt', 'test-hash', 1, 'active', ?)"
    ).run(id, 'biz_comp_a', name, role, createdAt);
  };
  seedComplianceStaff('stf_comp_cashier', 'Compliance Cashier', 'cashier');
  seedComplianceStaff('stf_comp_auditor', 'Compliance Auditor', 'auditor');
  seedComplianceStaff('stf_comp_accountant', 'Compliance Accountant', 'accountant');

  // 1. Overview seeds 11 NEEDS_VERIFICATION rules with zero invented fees/due dates and non-compliance disclaimer
  const ovRes = await apiReq(
    env,
    'GET',
    '/api/v2/compliance/overview?as_of_date=2026-06-01',
    'tok_comp_a'
  );
  assert.equal(ovRes.status, 200);
  assert.equal(ovRes.json.disclaimer, COMPLIANCE_DISCLAIMER);
  const rules = ovRes.json.rules as RegulatoryRuleRow[];
  assert.equal(rules.length, 11);
  for (const r of rules) {
    assert.equal(r.verification_status, 'NEEDS_VERIFICATION');
    assert.equal(r.fee_minor, 0);
    assert.equal(r.due_day_of_month, null);
  }

  // 2. Cashier blocked (403); Auditor read-only (200 GET, 403 mutation); Accountant restricted to statutory packs
  const cashierRes = await apiReq(env, 'GET', '/api/v2/compliance/overview', 'tok_comp_a', undefined, {
    'x-staff-id': 'stf_comp_cashier',
  });
  assert.equal(cashierRes.status, 403);

  const auditorGet = await apiReq(env, 'GET', '/api/v2/compliance/overview', 'tok_comp_a', undefined, {
    'x-staff-id': 'stf_comp_auditor',
  });
  assert.equal(auditorGet.status, 200);

  const packs = ovRes.json.packs as Array<{ id: string; pack_code: string }>;
  const kraPack = packs.find((p) => p.pack_code === 'KRA')!;
  const countyPack = packs.find((p) => p.pack_code === 'COUNTY_PERMIT')!;
  const ppbPack = packs.find((p) => p.pack_code === 'PPB')!;

  const auditorMut = await apiReq(
    env,
    'PUT',
    `/api/v2/compliance/packs/${countyPack.id}`,
    'tok_comp_a',
    { licence_status: 'ACTIVE' },
    { 'x-staff-id': 'stf_comp_auditor' }
  );
  assert.equal(auditorMut.status, 403);

  const acctCountyMut = await apiReq(
    env,
    'PUT',
    `/api/v2/compliance/packs/${countyPack.id}`,
    'tok_comp_a',
    { licence_status: 'ACTIVE' },
    { 'x-staff-id': 'stf_comp_accountant' }
  );
  assert.equal(acctCountyMut.status, 403);

  const acctKraMut = await apiReq(
    env,
    'PUT',
    `/api/v2/compliance/packs/${kraPack.id}`,
    'tok_comp_a',
    {
      licence_status: 'ACTIVE',
      registration_no: 'P000123456Z',
      declared_data: { tax_obligation_scope: 'VAT, PAYE, Income Tax' },
    },
    { 'x-staff-id': 'stf_comp_accountant' }
  );
  assert.equal(acctKraMut.status, 200);

  // Cross-tenant isolation
  const crossTenant = await apiReq(
    env,
    'GET',
    '/api/v2/compliance/overview?business_id=biz_comp_a',
    'tok_comp_b'
  );
  assert.equal(crossTenant.status, 403);

  const todayStr = new Date().toISOString().slice(0, 10);
  const expiryPlus19 = new Date(Date.now() + 19 * 86_400_000).toISOString().slice(0, 10);
  const issuedStr = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

  // 3. Owner updates PPB pack with expiring date & fee journal posting + idempotency replay
  const feeIdemKey = 'ppb_fee_idem_001';
  const ppbSave = await apiReq(
    env,
    'PUT',
    `/api/v2/compliance/packs/${ppbPack.id}`,
    'tok_comp_a',
    {
      licence_status: 'ACTIVE',
      registration_no: 'PPB-PR-9988',
      issued_date: issuedStr,
      expiry_date: expiryPlus19,
      declared_fee_minor: 1500000,
      declared_data: { superintendent_licence_no: 'PPB-SUP-1122' },
      record_fee_payment: true,
      funding_account: '1030',
    },
    { 'Idempotency-Key': feeIdemKey }
  );
  assert.equal(ppbSave.status, 200);
  assert.ok(ppbSave.json.fee_journal_id);

  // Verify balanced journal in D1
  const jEntry = sqlite
    .prepare('SELECT total_debit_minor, total_credit_minor FROM journal_entries WHERE id = ?')
    .get(String(ppbSave.json.fee_journal_id)) as {
    total_debit_minor: number;
    total_credit_minor: number;
  };
  assert.equal(jEntry.total_debit_minor, 1500000);
  assert.equal(jEntry.total_credit_minor, 1500000);

  // Replay returns idempotent_replay without creating duplicate journal
  const ppbReplay = await apiReq(
    env,
    'PUT',
    `/api/v2/compliance/packs/${ppbPack.id}`,
    'tok_comp_a',
    { licence_status: 'ACTIVE' },
    { 'Idempotency-Key': feeIdemKey }
  );
  assert.equal(ppbReplay.status, 200);
  assert.equal(ppbReplay.json.idempotent_replay, true);

  // 4. Upload evidence document and check expiring alert on dashboard
  const evRes = await apiReq(env, 'POST', '/api/v2/compliance/evidence', 'tok_comp_a', {
    pack_id: ppbPack.id,
    evidence_code: 'PPB_PREMISES_LICENCE',
    title: 'PPB Premises Certificate',
    filename: 'ppb-cert.txt',
    content_base64: Buffer.from('PPB Certificate Copy').toString('base64'),
  });
  assert.equal(evRes.status, 200);
  assert.equal(evRes.json.validation_passed, true);
  assert.ok(String(evRes.json.signed_url).includes('/api/v2/storage/'));

  const ovAfter = await apiReq(
    env,
    'GET',
    `/api/v2/compliance/overview?as_of_date=${todayStr}`,
    'tok_comp_a'
  );
  const dashboard = ovAfter.json.dashboard as {
    expiring_licences_count: number;
    expiring_licences: Array<{ pack_code: string; days_remaining: number; alert_level: string }>;
  };
  assert.equal(dashboard.expiring_licences_count, 1);
  assert.equal(dashboard.expiring_licences[0].pack_code, 'PPB');
  assert.equal(dashboard.expiring_licences[0].days_remaining, 19);
  assert.equal(dashboard.expiring_licences[0].alert_level, 'EXPIRING_SOON');

  // 5. Rule Verification & Versioning + Update History
  const ppbRule = rules.find((r) => r.pack_code === 'PPB')!;
  const verifyRes = await apiReq(
    env,
    'POST',
    `/api/v2/compliance/rules/${ppbRule.id}/verify`,
    'tok_comp_a',
    {
      verification_status: 'VERIFIED',
      due_cadence: 'ANNUAL',
      due_day_of_month: 31,
      fee_minor: 1500000,
      change_note: 'Confirmed with PPB portal schedule',
    }
  );
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.json.verification_status, 'VERIFIED');

  const newVerRes = await apiReq(env, 'POST', '/api/v2/compliance/rules', 'tok_comp_a', {
    pack_code: 'PPB',
    identifier: ppbRule.identifier,
    title: 'PPB Licensing Pack 2026 Revision',
    authority: ppbRule.authority,
    jurisdiction: ppbRule.jurisdiction,
    industry: ppbRule.industry,
    effective_from: '2026-07-01',
    due_cadence: 'ANNUAL',
    verification_status: 'NEEDS_VERIFICATION',
    change_note: 'Mid-year rule amendment pending confirmation',
  });
  assert.equal(newVerRes.status, 200);
  assert.equal(newVerRes.json.version, 2);

  const histRes = await apiReq(
    env,
    'GET',
    `/api/v2/compliance/rules/${String(newVerRes.json.rule_id)}/history`,
    'tok_comp_a'
  );
  assert.equal(histRes.status, 200);
  assert.ok(Array.isArray(histRes.json.history_rows));
  assert.equal((histRes.json.history_rows as unknown[]).length, 1);
});
