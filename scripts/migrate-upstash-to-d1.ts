import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Exports all accounts, PBKDF2 password hashes, active sessions, household ledgers,
 * vendor states/listings, POS keys, market prices, sponsored ads, chat threads, and
 * policies from Upstash Redis (or local .maze-local-kv fallback) into an idempotent
 * Cloudflare D1 SQL file (migrations/upstash_seed.sql).
 *
 * Usage:
 *   npx tsx scripts/migrate-upstash-to-d1.ts [--out=migrations/upstash_seed.sql] [--prefix=]
 *
 * Then execute against Cloudflare D1:
 *   npx wrangler d1 execute maze_db --remote --file=./migrations/upstash_seed.sql
 */

function argValue(flag: string): string | undefined {
  const exact = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (exact) return exact.slice(flag.length + 1);
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

function decompressValue<T = unknown>(raw: string | null | undefined): T | null {
  if (raw === null || raw === undefined) return null;
  const text = raw.startsWith('Z:')
    ? zlib.inflateSync(Buffer.from(raw.slice(2), 'base64')).toString('utf8')
    : raw;
  return JSON.parse(text) as T;
}

function sqlVal(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') {
    return Number.isFinite(v) ? String(v) : 'NULL';
  }
  if (typeof v === 'boolean') return v ? '1' : '0';
  const cleaned = String(v).replace(/\0/g, '').replace(/'/g, "''");
  return `'${cleaned}'`;
}

async function upstashGet(url: string, token: string, key: string): Promise<string | null> {
  const resp = await fetch(url.replace(/\/+$/, ''), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(['GET', key]),
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new Error(`Upstash REST error (${resp.status}) while reading "${key}"`);
  }
  const body = (await resp.json()) as { result?: unknown; error?: string };
  if (body.error) {
    throw new Error(`Upstash error for "${key}": ${body.error}`);
  }
  return body.result === null || body.result === undefined ? null : String(body.result);
}

interface StoredUser {
  uid?: string;
  username: string;
  salt: string;
  iterations?: number;
  hash: string;
  admin?: boolean;
  role?: 'consumer' | 'vendor' | 'admin';
  msg_visible?: boolean;
  vendor_profile?: Record<string, unknown> | null;
  approved?: boolean;
  email?: string | null;
  email_verified?: boolean;
  pending?: boolean;
  pending_email?: string | null;
  created?: string;
  created_ts?: number;
  previous_usernames?: string[];
}

interface StoredToken {
  id?: string;
  user: string;
  expires: number;
  device_label?: string;
  created?: string;
  last_seen?: string;
}

interface AuthDoc {
  users?: StoredUser[];
  tokens?: Record<string, StoredToken>;
}

async function main() {
  const redisUrl =
    argValue('--redis-url') ||
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    '';
  const redisToken =
    argValue('--redis-token') ||
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    '';

  if (!redisUrl || !redisToken) {
    console.error(
      'Missing Upstash credentials. Set UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_URL & KV_REST_API_TOKEN) in .env.'
    );
    process.exit(1);
  }

  const keyPrefix = argValue('--prefix') ?? process.env.HOUSEHOLD_KEY_PREFIX ?? '';
  const outRel = argValue('--out') || 'migrations/upstash_seed.sql';
  const outPath = path.resolve(process.cwd(), outRel);
  const k = (suffix: string) => `${keyPrefix}${suffix}`;

  console.log(`Reading Upstash Redis (prefix="${keyPrefix || '(none)'}")...`);

  const usersRaw = await upstashGet(redisUrl, redisToken, k('hh:users'));
  if (!usersRaw) {
    console.error(`No "${k('hh:users')}" key found in Upstash Redis. Aborting empty export.`);
    process.exit(1);
  }
  const authDoc = decompressValue<AuthDoc>(usersRaw) || {};
  const users = Array.isArray(authDoc.users) ? authDoc.users : [];
  const tokens = authDoc.tokens && typeof authDoc.tokens === 'object' ? authDoc.tokens : {};

  const lines: string[] = [
    '-- Auto-generated Upstash Redis -> Cloudflare D1 Migration',
    `-- Exported at ${new Date().toISOString()}`,
    '',
  ];

  const uidByUsername = new Map<string, string>();
  const nowSec = Math.floor(Date.now() / 1000);
  const peerThreadIds = new Set<string>();

  for (const u of users) {
    const uid =
      u.uid ||
      Buffer.from(String(u.username || '').toLowerCase(), 'utf8').toString('hex').slice(0, 20);
    uidByUsername.set(u.username.toLowerCase(), uid);

    const role = u.role || (u.admin ? 'admin' : 'consumer');
    lines.push(
      `INSERT OR REPLACE INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, pending_email, created, created_ts, previous_usernames) VALUES (${[
        sqlVal(uid),
        sqlVal(u.username),
        sqlVal(u.salt),
        sqlVal(u.iterations || 200_000),
        sqlVal(u.hash),
        sqlVal(Boolean(u.admin)),
        sqlVal(role),
        sqlVal(u.msg_visible !== undefined ? Boolean(u.msg_visible) : role === 'vendor'),
        sqlVal(u.vendor_profile ? JSON.stringify(u.vendor_profile) : null),
        sqlVal(u.approved !== false),
        sqlVal(u.email ?? null),
        sqlVal(Boolean(u.email_verified)),
        sqlVal(Boolean(u.pending)),
        sqlVal(u.pending_email ?? null),
        sqlVal(u.created || new Date().toISOString().slice(0, 10)),
        sqlVal(u.created_ts || nowSec),
        sqlVal(JSON.stringify(u.previous_usernames || [])),
      ].join(', ')});`
    );

    // Household ledger + rev
    const [dataRaw, revRaw, msgRaw, peerListRaw, vendorStateRaw] = await Promise.all([
      upstashGet(redisUrl, redisToken, k(`hh:data:${uid}`)),
      upstashGet(redisUrl, redisToken, k(`hh:rev:${uid}`)),
      upstashGet(redisUrl, redisToken, k(`hh:msg:${uid}`)),
      upstashGet(redisUrl, redisToken, k(`hh:peerlist:${uid}`)),
      upstashGet(redisUrl, redisToken, k(`vendor:state:${uid}`)),
    ]);

    if (dataRaw) {
      const rev = revRaw ? Number.parseInt(revRaw, 10) || 1 : 1;
      lines.push(
        `INSERT OR REPLACE INTO household_ledgers (uid, payload, rev, updated) VALUES (${[
          sqlVal(uid),
          sqlVal(dataRaw),
          sqlVal(rev),
          sqlVal(new Date().toISOString()),
        ].join(', ')});`
      );
    }

    if (msgRaw) {
      const msgDoc = decompressValue<{ messages?: unknown[] }>(msgRaw);
      const msgs = Array.isArray(msgDoc?.messages) ? msgDoc.messages : [];
      lines.push(
        `INSERT OR REPLACE INTO chat_threads (thread_id, kind, participants, messages, updated) VALUES (${[
          sqlVal(uid),
          sqlVal('support'),
          sqlVal(JSON.stringify([uid])),
          sqlVal(JSON.stringify(msgs)),
          sqlVal(new Date().toISOString()),
        ].join(', ')});`
      );
    }

    if (peerListRaw) {
      const peerIds = decompressValue<string[]>(peerListRaw);
      if (Array.isArray(peerIds)) {
        for (const pid of peerIds) peerThreadIds.add(pid);
      }
    }

    if (vendorStateRaw) {
      const vState = decompressValue<{
        pos_key_hash?: string | null;
        pos_key_prefix?: string | null;
        pos_events?: Array<{
          id: string;
          event_id: string;
          type: string;
          sku_ref: string;
          qty: number;
          status: string;
          message: string;
          created: string;
        }>;
      }>(vendorStateRaw);
      lines.push(
        `INSERT OR REPLACE INTO vendor_states (uid, payload, updated) VALUES (${[
          sqlVal(uid),
          sqlVal(JSON.stringify(vState || {})),
          sqlVal(new Date().toISOString()),
        ].join(', ')});`
      );
      if (vState?.pos_key_hash && vState?.pos_key_prefix) {
        lines.push(
          `INSERT OR REPLACE INTO pos_keys (key_hash, uid, key_prefix, created) VALUES (${[
            sqlVal(vState.pos_key_hash),
            sqlVal(uid),
            sqlVal(vState.pos_key_prefix),
            sqlVal(new Date().toISOString()),
          ].join(', ')});`
        );
      }
      if (Array.isArray(vState?.pos_events)) {
        for (const ev of vState.pos_events) {
          lines.push(
            `INSERT OR IGNORE INTO pos_sync_events (id, uid, event_id, type, sku_ref, qty, status, message, created) VALUES (${[
              sqlVal(ev.id),
              sqlVal(uid),
              sqlVal(ev.event_id),
              sqlVal(ev.type),
              sqlVal(ev.sku_ref),
              sqlVal(ev.qty),
              sqlVal(ev.status),
              sqlVal(ev.message),
              sqlVal(ev.created),
            ].join(', ')});`
          );
        }
      }
    }
  }

  // Active Sessions
  for (const [digest, t] of Object.entries(tokens)) {
    if (!t || t.expires <= nowSec) continue;
    const uid = uidByUsername.get(String(t.user || '').toLowerCase());
    if (!uid) continue;
    lines.push(
      `INSERT OR REPLACE INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (${[
        sqlVal(digest),
        sqlVal(t.id || digest.slice(0, 12)),
        sqlVal(uid),
        sqlVal(t.expires),
        sqlVal(t.device_label || 'Migrated Session'),
        sqlVal(t.created || new Date().toISOString()),
        sqlVal(t.last_seen || t.created || new Date().toISOString()),
      ].join(', ')});`
    );
  }

  // Peer chat threads
  for (const pid of peerThreadIds) {
    const raw = await upstashGet(redisUrl, redisToken, k(`hh:msg:${pid}`));
    if (!raw) continue;
    const doc = decompressValue<{ messages?: unknown[] }>(raw);
    const msgs = Array.isArray(doc?.messages) ? doc.messages : [];
    const parts = pid.split(':').slice(1);
    lines.push(
      `INSERT OR REPLACE INTO chat_threads (thread_id, kind, participants, messages, updated) VALUES (${[
        sqlVal(pid),
        sqlVal('peer'),
        sqlVal(JSON.stringify(parts)),
        sqlVal(JSON.stringify(msgs)),
        sqlVal(new Date().toISOString()),
      ].join(', ')});`
    );
  }

  // Global Market Prices, Ads, Vendor Listings, Policies
  const [pricesRaw, marketRevRaw, adsRaw, vendorListingsRaw, vendorRevRaw, policiesRaw] =
    await Promise.all([
      upstashGet(redisUrl, redisToken, k('market:prices')),
      upstashGet(redisUrl, redisToken, k('market:rev')),
      upstashGet(redisUrl, redisToken, k('market:ads')),
      upstashGet(redisUrl, redisToken, k('vendor:listings')),
      upstashGet(redisUrl, redisToken, k('vendor:rev')),
      upstashGet(redisUrl, redisToken, k('app:policies')),
    ]);

  const pricesDoc = pricesRaw ? decompressValue<{ entries?: Array<Record<string, unknown>> }>(pricesRaw) : null;
  for (const p of pricesDoc?.entries || []) {
    lines.push(
      `INSERT OR REPLACE INTO market_prices (id, owner_uid, product, brand, qty, unit, store, price, display_name, date, anonymous, entry_type) VALUES (${[
        sqlVal(p.id),
        sqlVal(p.owner_uid ?? null),
        sqlVal(p.product),
        sqlVal(p.brand ?? ''),
        sqlVal(Number(p.qty || 1)),
        sqlVal(p.unit || 'unit(s)'),
        sqlVal(p.store),
        sqlVal(Number(p.price || 0)),
        sqlVal(p.display_name || 'Member'),
        sqlVal(p.date || new Date().toISOString().slice(0, 10)),
        sqlVal(Boolean(p.anonymous)),
        sqlVal(p.entry_type || 'purchase'),
      ].join(', ')});`
    );
  }

  const adsDoc = adsRaw ? decompressValue<{ ads?: Array<Record<string, unknown>> }>(adsRaw) : null;
  for (const a of adsDoc?.ads || []) {
    lines.push(
      `INSERT OR REPLACE INTO sponsored_ads (id, owner_uid, title, description, sponsor, link_url, image_url, active, status, updated) VALUES (${[
        sqlVal(a.id),
        sqlVal(a.owner_uid ?? null),
        sqlVal(a.title),
        sqlVal(a.description),
        sqlVal(a.sponsor),
        sqlVal(a.link_url ?? ''),
        sqlVal(a.image_url ?? ''),
        sqlVal(Boolean(a.active)),
        sqlVal(a.status || (a.active ? 'active' : 'paused')),
        sqlVal(a.updated || new Date().toISOString()),
      ].join(', ')});`
    );
  }

  const vDoc = vendorListingsRaw
    ? decompressValue<{ listings?: Array<Record<string, unknown>> }>(vendorListingsRaw)
    : null;
  for (const l of vDoc?.listings || []) {
    lines.push(
      `INSERT OR REPLACE INTO vendor_listings (id, vendor_uid, vendor_username, shop_name, county, town, exact_location, contact_info, allow_message, product, brand, category, unit, price, units_remaining, updated) VALUES (${[
        sqlVal(l.id),
        sqlVal(l.vendor_uid),
        sqlVal(l.vendor_username),
        sqlVal(l.shop_name),
        sqlVal(l.county),
        sqlVal(l.town),
        sqlVal(l.exact_location),
        sqlVal(l.contact_info ?? null),
        sqlVal(Boolean(l.allow_message)),
        sqlVal(l.product),
        sqlVal(l.brand ?? null),
        sqlVal(l.category || 'General'),
        sqlVal(l.unit || 'unit(s)'),
        sqlVal(Number(l.price || 0)),
        sqlVal(Number(l.units_remaining || 0)),
        sqlVal(l.updated || new Date().toISOString()),
      ].join(', ')});`
    );
  }

  if (marketRevRaw) {
    lines.push(
      `INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES ('market:rev', ${sqlVal(marketRevRaw)}, NULL);`
    );
  }
  if (vendorRevRaw) {
    lines.push(
      `INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES ('vendor:rev', ${sqlVal(vendorRevRaw)}, NULL);`
    );
  }
  if (policiesRaw) {
    lines.push(
      `INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES ('policies', ${sqlVal(policiesRaw)}, NULL);`
    );
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');

  console.log(`Done! Exported ${users.length} account(s) -> ${outRel}`);
  console.log(`Next step:\n  npx wrangler d1 execute maze_db --remote --file=./${outRel}`);
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
