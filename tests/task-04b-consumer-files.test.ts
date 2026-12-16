import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const wrap = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) { return wrap(sql, values); },
    async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      return (column ? row[column] ?? null : { ...row }) as T;
    },
    async all<T = Record<string, unknown>>() {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((row) => ({ ...row }) as T) };
    },
    async run() {
      const result = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(result.changes ?? 0) } };
    },
  });
  return {
    prepare(sql: string) { return wrap(sql); },
    async batch(statements: ReturnType<typeof wrap>[]) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) {
          const select = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(statement.sql) || /\bRETURNING\b/i.test(statement.sql);
          if (select) {
            const rows = sqlite.prepare(statement.sql).all(...(statement.bound as never[]));
            results.push({ success: true, results: rows });
          } else {
            const result = sqlite.prepare(statement.sql).run(...(statement.bound as never[])) as { changes?: number };
            results.push({ success: true, meta: { changes: Number(result.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function createEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedConsumer(sqlite: DatabaseSync, uid: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'consumer', 1, NULL, 1, ?, 1, 0, ?, ?)`).run(
    uid, uid, `${uid}@example.test`, now, nowSec
  );
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, '04b-files', ?, ?)`).run(sha256Hex(token), `s_${uid}`, uid, nowSec + 3600, now, now);
}

async function requestBinary(
  env: Parameters<typeof workerApp.fetch>[1], token: string, method: string,
  path: string, body?: Uint8Array
) {
  return workerApp.fetch(new Request(`https://maze.test${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
    body: body as BodyInit | undefined,
  }), env);
}

async function requestMedia(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  canonicalId: string,
  bytes: Uint8Array
) {
  const dataUrl = `data:image/webp;base64,${Buffer.from(bytes).toString('base64')}`;
  return workerApp.fetch(new Request('https://maze.test/api/media/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data_url: dataUrl, canonical_id: canonicalId, width: 1, height: 1 }),
  }), env);
}

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

test('encrypted vault file IDs cannot be overwritten, read, or deleted by another user', async () => {
  const { sqlite, env } = createEnv();
  seedConsumer(sqlite, 'consumer_alice', 'token_alice');
  seedConsumer(sqlite, 'consumer_bob', 'token_bob');
  const fileId = 'file_collision_01';
  const original = new Uint8Array(96).fill(17);
  const alicePut = await requestBinary(env, 'token_alice', 'PUT', `/api/vault/files/${fileId}`, original);
  assert.equal(alicePut.status, 200);

  const bobPut = await requestBinary(env, 'token_bob', 'PUT', `/api/vault/files/${fileId}`, new Uint8Array(96).fill(29));
  assert.equal(bobPut.status, 404);
  const stored = sqlite.prepare('SELECT user_id, size_bytes FROM encrypted_files WHERE file_id = ?').get(fileId) as
    | { user_id: string; size_bytes: number }
    | undefined;
  assert.equal(stored?.user_id, 'consumer_alice');
  assert.equal(stored?.size_bytes, 96);

  const bobGet = await requestBinary(env, 'token_bob', 'GET', `/api/vault/files/${fileId}`);
  assert.equal(bobGet.status, 404);
  assert.notDeepEqual(new Uint8Array(await bobGet.arrayBuffer()), original, 'a foreign user must never receive the stored file bytes');
  const bobDelete = await requestBinary(env, 'token_bob', 'DELETE', `/api/vault/files/${fileId}`);
  assert.equal(bobDelete.status, 200);
  assert.equal(
    (sqlite.prepare('SELECT user_id FROM encrypted_files WHERE file_id = ?').get(fileId) as { user_id: string }).user_id,
    'consumer_alice'
  );

  const aliceGet = await requestBinary(env, 'token_alice', 'GET', `/api/vault/files/${fileId}`);
  assert.equal(aliceGet.status, 200);
  assert.deepEqual(new Uint8Array(await aliceGet.arrayBuffer()), original);

  const bobList = await requestBinary(env, 'token_bob', 'GET', '/api/vault/files');
  assert.equal(bobList.status, 200);
  const bobListBody = await bobList.json() as { files: Array<{ file_id: string }> };
  assert.equal(bobListBody.files.some((file) => file.file_id === fileId), false);
});

test('canonical media IDs cannot be overwritten by another authenticated account', async () => {
  const { sqlite, env } = createEnv();
  seedConsumer(sqlite, 'media_alice', 'media_token_alice');
  seedConsumer(sqlite, 'media_bob', 'media_token_bob');

  const first = await requestMedia(env, 'media_token_alice', 'shared-media-id', new Uint8Array([1, 2, 3]));
  assert.equal(first.status, 200);
  const before = sqlite.prepare(
    'SELECT uploaded_by, content_hash, inline_fallback FROM canonical_media WHERE canonical_id = ?'
  ).get('shared-media-id') as { uploaded_by: string; content_hash: string; inline_fallback: string };
  assert.equal(before.uploaded_by, 'media_alice');

  const collision = await requestMedia(env, 'media_token_bob', 'shared-media-id', new Uint8Array([4, 5, 6]));
  assert.equal(collision.status, 409);
  const after = sqlite.prepare(
    'SELECT uploaded_by, content_hash, inline_fallback FROM canonical_media WHERE canonical_id = ?'
  ).get('shared-media-id') as { uploaded_by: string; content_hash: string; inline_fallback: string };
  assert.deepEqual(after, before);
});

test('04B-8 consumer, planner, storage, document intelligence and vault routes retain resource scope guards', () => {
  const personal = source('../worker/modules/personalFinance/routes.ts');
  const planner = source('../worker/modules/planner/routes.ts');
  const storage = source('../worker/modules/storage/routes.ts');
  const storageService = source('../worker/modules/storage/service.ts');
  const documentIntel = source('../worker/modules/documentIntelligence/routes.ts');
  const vault = source('../worker/modules/vault/routes.ts');
  const policies = source('../worker/modules/_shared/routePolicies.ts');

  const count = (text: string, prefix: string) =>
    [...text.matchAll(/router\.(?:get|post|put|patch|delete)\(\s*'([^']+)'/g)]
      .filter((match) => match[1].startsWith(prefix)).length;

  assert.equal(count(personal, '/api/v2/personal-finance/'), 14);
  assert.equal(count(planner, '/api/v2/planner/'), 8);
  assert.equal(count(storage, '/api/v2/storage/'), 10); // includes the public signed-download route
  assert.equal(count(documentIntel, '/api/v2/document-intelligence/'), 11);
  assert.equal(count(vault, '/api/v2/vault-contracts'), 5);
  assert.equal(count(storage, '/api/vault/files'), 4);
  assert.equal(count(storage, '/api/media/upload'), 1);

  assert.match(personal, /WHERE household_id = \? AND member_uid = \? AND active = 1/);
  assert.match(personal, /WHERE pf_category_rules\.household_id = excluded\.household_id/);
  assert.match(personal, /WHERE pf_recurring_bills\.household_id = excluded\.household_id/);
  assert.match(personal, /WHERE pf_savings_goals\.household_id = excluded\.household_id/);
  assert.match(personal, /WHERE pf_debts\.household_id = excluded\.household_id/);
  assert.match(personal, /SELECT id FROM pf_wallets WHERE household_id = \? AND id = \? LIMIT 1/);
  assert.match(planner, /WHERE household_id = \? AND member_uid = \? AND active = 1/);
  assert.match(storageService, /WHERE id = \? AND business_id = \?/);
  assert.match(storage, /ON CONFLICT\(file_id\) DO UPDATE[\s\S]*WHERE encrypted_files\.user_id = excluded\.user_id/);
  assert.match(storage, /WHERE business_id = \? AND branch_id = \? AND id = \? AND deleted_at IS NULL/);
  assert.match(storage, /canonical_media\.uploaded_by = excluded\.uploaded_by/);
  assert.match(documentIntel, /AND branch_id = \?[\s\S]*AND file_hash = \?/);
  assert.match(documentIntel, /requirePermission\(ctx, 'reports\.view', row\.branch_id\)/);
  assert.match(documentIntel, /WHERE doc_intel_quota_rules\.business_id = excluded\.business_id/);
  assert.match(documentIntel, /SELECT business_id FROM doc_intel_quota_rules WHERE id = \? LIMIT 1/);
  assert.match(policies, /POST \/api\/v2\/document-intelligence\/quota-rules[^\n]*branchScope":"consolidated"/);
  assert.match(documentIntel, /Document intelligence configuration is business-wide and requires consolidated access/);
  assert.match(policies, /GET \/api\/v2\/document-intelligence\/config[^\n]*branchScope":"consolidated"/);
  assert.match(documentIntel, /Document intelligence accuracy data is business-wide and requires consolidated access/);
  assert.match(policies, /GET \/api\/v2\/document-intelligence\/accuracy[^\n]*branchScope":"consolidated"/);
  assert.match(policies, /GET \/api\/v2\/storage\/documents[^\n]*branchScope":"consolidated"/);
  assert.match(policies, /GET \/api\/v2\/document-intelligence\/extractions[^\n]*branchScope":"consolidated"/);
  assert.match(policies, /GET \/api\/v2\/vault-contracts[^\n]*branchScope":"consolidated"/);
  assert.match(policies, /POST \/api\/v2\/vault-contracts\/check-expiry[^\n]*branchScope":"consolidated"/);
  assert.match(vault, /requirePermission\(ctx, 'purchases\.create', existing\.branch_id\)/);
  assert.match(vault, /requirePermission\(ctx, 'purchases\.create', reminder\.branch_id\)/);
  assert.match(vault, /const ownerUid = actorUid/);
  assert.match(vault, /linkedEntity: `vault:\$\{vaultCategory\.toLowerCase\(\)\}`/);
});
