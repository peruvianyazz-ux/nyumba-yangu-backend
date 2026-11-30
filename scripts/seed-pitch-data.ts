import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  buildBusinessPitchData,
  buildPersonalPitchData,
} from '../src/shared/pitchSeedData.ts';
import {
  diffChanges,
  stripStaticProducts,
  withStaticProducts,
} from '../src/shared/syncCore.ts';
import type { HouseholdData, VendorProfile } from '../src/shared/types.ts';

/**
 * Automated 50-record Pitch / Demo Data Seeder for BOTH Maze® Household & Maze® Business.
 * Zero hardcoded credentials; reads URL/username/password from CLI flags or env vars.
 */

function argValue(flag: string): string | undefined {
  const exact = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (exact) return exact.slice(flag.length + 1);
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function daysAgoIso(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function compressZ(value: unknown): string {
  const utf8 = Buffer.from(JSON.stringify(value), 'utf8');
  return `Z:${zlib.deflateSync(utf8, { level: 6 }).toString('base64')}`;
}

function decompressZ<T>(raw: string): T {
  if (!raw.startsWith('Z:')) return JSON.parse(raw) as T;
  const text = zlib.inflateSync(Buffer.from(raw.slice(2), 'base64')).toString('utf8');
  return JSON.parse(text) as T;
}

function sqlVal(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/\0/g, '').replace(/'/g, "''")}'`;
}

function generateD1SqlMode() {
  const username = (argValue('--username') || process.env.MAZE_USERNAME || '').trim();
  if (!username) {
    console.error('Pass --username=YOUR_USERNAME (e.g. --username=demo) for --mode=d1-sql');
    process.exit(1);
  }
  const vendorUsername = (argValue('--vendor-username') || username).trim();
  const portal = (argValue('--portal') || 'both').toLowerCase();
  const outRel = argValue('--out') || 'migrations/pitch_demo_seed.sql';
  const createDemo = hasFlag('--create-demo');
  const password = argValue('--password') || process.env.MAZE_PASSWORD || '';

  if (createDemo && password.length < 8) {
    console.error('When using --create-demo, pass --password=... (min 8 chars).');
    process.exit(1);
  }

  const lines: string[] = [
    '-- Maze® Automated 50-Record Pitch Demo Seed (Cloudflare D1 SQLite)',
    `-- Generated at ${new Date().toISOString()}`,
    `-- Target Personal User: ${username} | Target Business User: ${vendorUsername}`,
    '',
  ];

  const biz = buildBusinessPitchData();
  const personal = buildPersonalPitchData(username);
  const stamp = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);

  if (createDemo) {
    const uid = crypto.randomBytes(10).toString('hex');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto
      .pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from(salt, 'hex'), 200_000, 32, 'sha256')
      .toString('hex');
    lines.push(
      `INSERT OR IGNORE INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, pending_email, created, created_ts, previous_usernames) VALUES (${[
        sqlVal(uid),
        sqlVal(username),
        sqlVal(salt),
        200_000,
        sqlVal(hash),
        1,
        sqlVal('admin'),
        1,
        sqlVal(JSON.stringify(biz.vendorProfile)),
        1,
        sqlVal(`${username.toLowerCase().replace(/[^a-z0-9]/g, '')}@demo.local`),
        1,
        0,
        'NULL',
        sqlVal(daysAgoIso(0)),
        nowSec,
        sqlVal('[]'),
      ].join(', ')});`
    );
  }

  if (portal === 'both' || portal === 'personal') {
    const compactZ = compressZ(stripStaticProducts(personal));
    lines.push(
      `INSERT OR REPLACE INTO household_ledgers (uid, payload, rev, updated) SELECT uid, ${sqlVal(compactZ)}, 10, ${sqlVal(stamp)} FROM users WHERE username = ${sqlVal(username)} LIMIT 1;`
    );
    for (const m of biz.marketPrices) {
      lines.push(
        `INSERT OR REPLACE INTO market_prices (id, owner_uid, product, brand, qty, unit, store, price, display_name, date, anonymous, entry_type) SELECT ${sqlVal(m.id)}, uid, ${sqlVal(m.product)}, ${sqlVal(m.brand)}, ${m.qty}, ${sqlVal(m.unit)}, ${sqlVal(m.store)}, ${m.price}, ${m.anonymous ? sqlVal('Anonymous') : sqlVal(username)}, ${sqlVal(m.date)}, ${m.anonymous ? 1 : 0}, ${sqlVal(m.entry_type)} FROM users WHERE username = ${sqlVal(username)} LIMIT 1;`
      );
    }
    lines.push(`INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES ('market:rev', '${nowSec}', NULL);`);
  }

  if (portal === 'both' || portal === 'business') {
    lines.push(
      `UPDATE users SET vendor_profile = COALESCE(vendor_profile, ${sqlVal(JSON.stringify(biz.vendorProfile))}), msg_visible = 1, role = CASE WHEN admin = 1 THEN 'admin' ELSE 'vendor' END WHERE username = ${sqlVal(vendorUsername)};`
    );
    const vPayload = JSON.stringify({
      skus: biz.skus,
      restocks: biz.restocks,
      sales: biz.sales,
      pos_key_hash: null,
      pos_key_prefix: null,
      pos_last_sync: stamp,
      pos_events: [],
    });
    lines.push(
      `INSERT OR REPLACE INTO vendor_states (uid, payload, updated) SELECT uid, ${sqlVal(vPayload)}, ${sqlVal(stamp)} FROM users WHERE username = ${sqlVal(vendorUsername)} LIMIT 1;`
    );
    lines.push(
      `DELETE FROM vendor_listings WHERE vendor_uid IN (SELECT uid FROM users WHERE username = ${sqlVal(vendorUsername)});`
    );
    for (const sku of biz.skus) {
      lines.push(
        `INSERT OR REPLACE INTO vendor_listings (id, vendor_uid, vendor_username, shop_name, county, town, exact_location, contact_info, allow_message, product, brand, category, unit, price, units_remaining, updated) SELECT uid || ':' || ${sqlVal(sku.id)}, uid, username, ${sqlVal(biz.vendorProfile.shop_name)}, ${sqlVal(biz.vendorProfile.county)}, ${sqlVal(biz.vendorProfile.town)}, ${sqlVal(biz.vendorProfile.exact_location)}, ${sqlVal(biz.vendorProfile.contact_info)}, 1, ${sqlVal(sku.name)}, ${sqlVal(sku.brand ?? null)}, ${sqlVal(sku.category)}, ${sqlVal(sku.unit)}, ${sku.sell_price}, ${sku.units_remaining}, ${sqlVal(stamp)} FROM users WHERE username = ${sqlVal(vendorUsername)} LIMIT 1;`
      );
    }
    for (const ad of biz.ads) {
      lines.push(
        `INSERT OR REPLACE INTO ads (id, owner_uid, owner_username, shop_name, county, town, exact_location, contact_info, title, description, offer_policy, payment_method, link_url, image_url, status, active, amount_kes, mpesa_receipt, updated) SELECT ${sqlVal(ad.id)}, uid, username, ${sqlVal(ad.shop_name)}, ${sqlVal(ad.county)}, ${sqlVal(ad.town)}, ${sqlVal(ad.exact_location)}, ${sqlVal(ad.contact_info)}, ${sqlVal(ad.title)}, ${sqlVal(ad.description)}, ${sqlVal(ad.offer_policy)}, ${sqlVal(ad.payment_method)}, ${sqlVal(ad.link_url)}, '', 'published', 1, 100, ${sqlVal(ad.mpesa_receipt)}, ${sqlVal(stamp)} FROM users WHERE username = ${sqlVal(vendorUsername)} LIMIT 1;`
      );
    }
    lines.push(`INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES ('vendor:rev', '${nowSec}', NULL);`);
  }

  const outPath = path.resolve(process.cwd(), outRel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
  console.log(`Generated 50-record pitch seed SQL -> ${outRel}`);
  console.log(`Run on Cloudflare D1:\n  npx wrangler d1 execute maze-db --remote --file=./${outRel}`);
}

async function apiCall<T>(
  baseUrl: string,
  endpoint: string,
  method: 'GET' | 'POST',
  body?: unknown,
  token?: string | null,
  extraHeaders: Record<string, string> = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...extraHeaders,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(`${baseUrl.replace(/\/+$/, '')}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(`${method} ${endpoint} failed (${resp.status}): ${String(data.error || 'Unknown error')}`);
  }
  return data as T;
}

async function seedPersonalViaApi(baseUrl: string, username: string, password: string) {
  const session = await apiCall<{ token: string; username: string }>(baseUrl, '/api/sign-in', 'POST', {
    username,
    password,
    remember: true,
    web_cookie: false,
  });

  const syncPull = await apiCall<{ rev: number; data?: Partial<HouseholdData>; data_z?: string }>(
    baseUrl,
    '/api/sync',
    'POST',
    { changes: [], compressed: true, rev: null, policies_updated: '' },
    session.token
  );
  const current = withStaticProducts(
    typeof syncPull.data_z === 'string'
      ? decompressZ<Partial<HouseholdData>>(syncPull.data_z)
      : syncPull.data
  );

  const pitch = buildPersonalPitchData(session.username);
  const mergedMonths = { ...current.months };
  for (const [mKey, mVal] of Object.entries(pitch.months)) {
    const prevHabitDays = mergedMonths[mKey]?.habit_days || {};
    const nextHabitDays: Record<string, number[]> = { ...prevHabitDays };
    for (const [h, days] of Object.entries(mVal.habit_days)) {
      nextHabitDays[h] = Array.from(new Set([...(nextHabitDays[h] || []), ...days])).sort((a, b) => a - b);
    }
    mergedMonths[mKey] = { ...(mergedMonths[mKey] || {}), habit_days: nextHabitDays };
  }

  const mergeUniqueById = <T extends { id: string }>(existing: T[], incoming: T[]) => {
    const ids = new Set(existing.map((e) => e.id));
    return [...incoming.filter((i) => !ids.has(i.id)), ...existing];
  };

  const target: HouseholdData = {
    ...current,
    custom_categories: Array.from(new Set([...(current.custom_categories || []), ...(pitch.custom_categories || [])])),
    custom_cadences: Array.from(new Set([...(current.custom_cadences || []), ...(pitch.custom_cadences || [])])),
    months: mergedMonths,
    purchases: mergeUniqueById(current.purchases, pitch.purchases),
    subscriptions: mergeUniqueById(current.subscriptions || [], pitch.subscriptions || []),
    plans: mergeUniqueById(current.plans || [], pitch.plans || []),
    shopping_items: mergeUniqueById(current.shopping_items, pitch.shopping_items),
    trips: mergeUniqueById(current.trips, pitch.trips),
  };

  const changes = diffChanges(current, target);
  if (changes.length > 0) {
    await apiCall(
      baseUrl,
      '/api/sync',
      'POST',
      { changes_z: compressZ(changes), compressed: true, rev: syncPull.rev, policies_updated: '' },
      session.token
    );
  }

  const biz = buildBusinessPitchData();
  for (const m of biz.marketPrices) {
    await apiCall(baseUrl, '/api/market/prices', 'POST', m, session.token);
  }
}

async function seedBusinessViaApi(baseUrl: string, username: string, password: string) {
  const session = await apiCall<{ token: string; uid: string; admin: boolean; role: string; vendor_profile?: VendorProfile | null }>(
    baseUrl,
    '/api/sign-in',
    'POST',
    { username, password, remember: true, web_cookie: false }
  );

  const biz = buildBusinessPitchData();
  if (!session.vendor_profile?.county || !session.vendor_profile?.town || !session.vendor_profile?.exact_location) {
    await apiCall(
      baseUrl,
      '/api/profile/settings',
      'POST',
      { enable_vendor: true, msg_visible: true, vendor_profile: biz.vendorProfile },
      session.token
    );
  }

  await apiCall(baseUrl, '/api/business/skus/bulk', 'POST', { upserts: biz.skus, delete_ids: [] }, session.token);
  await apiCall(
    baseUrl,
    '/api/business/restocks',
    'POST',
    { items: biz.restocks },
    session.token
  );
  await apiCall(
    baseUrl,
    '/api/business/sales',
    'POST',
    { items: biz.sales.slice(0, 35) },
    session.token
  );

  const posKeyRes = await apiCall<{ api_key: string }>(baseUrl, '/api/business/pos/key', 'POST', {}, session.token);
  await apiCall(
    baseUrl,
    '/api/business/pos/sync',
    'POST',
    {
      events: biz.sales.slice(35, 50).map((s, i) => ({
        event_id: `pitch-pos-${Date.now()}-${i + 1}`,
        type: 'sale',
        sku_code: biz.skus[35 + i].sku_code,
        qty: s.qty,
        unit_price: s.unit_price,
        date: s.date,
      })),
    },
    null,
    { 'x-store-key': posKeyRes.api_key }
  );

  for (const ad of biz.ads) {
    if (session.admin) {
      await apiCall(baseUrl, '/api/admin/ads', 'POST', { action: 'save', ad: { ...ad, owner_uid: session.uid } }, session.token);
    } else {
      await apiCall(baseUrl, '/api/business/ads', 'POST', ad, session.token);
    }
  }
}

async function main() {
  const mode = (argValue('--mode') || 'api').toLowerCase();
  if (mode === 'd1-sql') {
    generateD1SqlMode();
    return;
  }

  const baseUrl = (argValue('--url') || process.env.MAZE_URL || 'http://localhost:3000').trim();
  const username = (argValue('--username') || process.env.MAZE_USERNAME || '').trim();
  const password = argValue('--password') || process.env.MAZE_PASSWORD || '';
  const vendorUsername = (argValue('--vendor-username') || username).trim();
  const vendorPassword = argValue('--vendor-password') || password;
  const portal = (argValue('--portal') || 'both').toLowerCase();

  if (!username || !password) {
    console.error(
      'Missing credentials. Usage:\n  npx tsx scripts/seed-pitch-data.ts --mode=api --url=https://YOUR_SITE --username=USER --password=PASS'
    );
    process.exit(1);
  }

  if (portal === 'both' || portal === 'personal') {
    await seedPersonalViaApi(baseUrl, username, password);
  }
  if (portal === 'both' || portal === 'business') {
    await seedBusinessViaApi(baseUrl, vendorUsername, vendorPassword);
  }
  console.log('Pitch seed complete! Refresh your browser or tap Sync.');
}

main().catch((err) => {
  console.error('Pitch seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
