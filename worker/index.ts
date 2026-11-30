import {
  applyChanges,
  defaultPolicies,
  emptyHouseholdData,
  LISTS,
  MARKET_MAX_ENTRIES,
  normalizeAd,
  normalizeMarketEntry,
  normalizePolicies,
  SEP,
  stripStaticProducts,
  withStaticProducts,
} from '../src/shared/syncCore.ts';
import type {
  AdminAccountSummary,
  ChatMessage,
  HouseholdData,
  MarketPriceEntry,
  Policies,
  SponsoredAd,
  SyncChange,
  VendorListing,
  VendorProfile,
} from '../src/shared/types.ts';

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DB: D1Database;
  ASSETS?: AssetsBinding;
  BREVO_API_KEY?: string;
  RESEND_API_KEY?: string;
  SMTP_FROM?: string;
  APP_TIMEZONE?: string;
}

const TOKEN_DAYS = 30;
const RESEND_COOLDOWN = 30;
const SESSION_COOKIE = 'maze_session';

const VALID_KINDS = new Set([
  'products',
  'purchases',
  'subscriptions',
  'plans',
  'shopping_items',
  'trips',
  'habits',
  'custom_categories',
  'custom_cadences',
  'habit_day',
  'month_field',
]);

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPasswordWeb(password: string, saltHex: string, iterations = 100_000): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBytes = new Uint8Array((saltHex.match(/.{2}/g) || []).map((b) => parseInt(b, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.get('cookie') || '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function extractToken(req: Request): string | null {
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim() || null;
  }
  return parseCookies(req)[SESSION_COOKIE] || null;
}

async function sendEmailEdge(env: Env, toEmail: string, subject: string, textBody: string): Promise<void> {
  if (env.BREVO_API_KEY) {
    const fromEmail = env.SMTP_FROM || 'mazeverif@gmail.com';
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'Maze', email: fromEmail },
        to: [{ email: toEmail }],
        subject,
        textContent: textBody,
      }),
    });
    if (!resp.ok) throw new Error('Could not deliver verification email via Brevo');
    return;
  }
  if (env.RESEND_API_KEY) {
    const fromEmail = env.SMTP_FROM || 'onboarding@resend.dev';
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: fromEmail, to: [toEmail], subject, text: textBody }),
    });
    if (!resp.ok) throw new Error('Could not deliver verification email via Resend');
    return;
  }
  console.log(`[maze-worker-mail] To=${toEmail} | ${subject}: ${textBody}`);
}

interface DbUserRow {
  uid: string;
  username: string;
  salt: string;
  iterations: number;
  hash: string;
  admin: number;
  role: 'consumer' | 'vendor' | 'admin';
  msg_visible: number;
  vendor_profile: string | null;
  approved: number;
  email: string | null;
  email_verified: number;
  pending: number;
  pending_email: string | null;
  created: string;
}

async function sessionUser(req: Request, env: Env): Promise<{ user: DbUserRow; token: string } | null> {
  const token = extractToken(req);
  if (!token) return null;
  const digest = await sha256Hex(token);
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    'SELECT u.* FROM sessions s JOIN users u ON s.uid = u.uid WHERE s.digest = ? AND s.expires > ? AND u.pending = 0'
  )
    .bind(digest, nowSec)
    .first<DbUserRow>();
  if (!row) return null;
  return { user: row, token };
}

function formatSessionReply(u: DbUserRow, token: string) {
  let profile: VendorProfile | null = null;
  if (u.vendor_profile) {
    try {
      profile = JSON.parse(u.vendor_profile) as VendorProfile;
    } catch {
      profile = null;
    }
  }
  return {
    token,
    username: u.username,
    uid: u.uid,
    admin: Boolean(u.admin),
    role: u.role || (u.admin ? 'admin' : 'consumer'),
    email: u.email,
    msg_visible: Boolean(u.msg_visible),
    vendor_profile: profile,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (!pathname.startsWith('/api/')) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Maze Edge Worker active', { status: 200 });
    }

    try {
      if (pathname === '/api/ping' && request.method === 'GET') {
        return json({ ok: true, edge: 'cloudflare-d1' });
      }

      if (pathname === '/api/policies' && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ?')
          .bind('policies')
          .first<{ v: string }>();
        const policies: Policies = row ? { ...defaultPolicies(), ...JSON.parse(row.v) } : defaultPolicies();
        return json({ policies });
      }

      if (pathname === '/api/session' && request.method === 'GET') {
        const auth = await sessionUser(request, env);
        if (!auth) return json({ error: 'Not signed in' }, 401);
        return json(formatSessionReply(auth.user, auth.token));
      }

      const body =
        request.method === 'POST' || request.method === 'DELETE'
          ? ((await request.json().catch(() => ({}))) as Record<string, unknown>)
          : {};

      if (pathname === '/api/sign-in' && request.method === 'POST') {
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?')
          .bind(username)
          .first<DbUserRow>();
        if (!user) return json({ error: 'Wrong username or password.' }, 401);
        const h = await hashPasswordWeb(password, user.salt, user.iterations || 100_000);
        if (h !== user.hash) return json({ error: 'Wrong username or password.' }, 401);
        if (user.pending) return json({ error: 'Verify your email to finish creating your account.', code: 'unverified' }, 403);

        const token = randomHex(24);
        const digest = await sha256Hex(token);
        const nowSec = Math.floor(Date.now() / 1000);
        const stamp = new Date().toISOString();
        await env.DB.prepare(
          'INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(digest, digest.slice(0, 12), user.uid, nowSec + TOKEN_DAYS * 86_400, 'Web / Edge Device', stamp, stamp)
          .run();

        return json(formatSessionReply(user, token), 200, {
          'Set-Cookie': `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
        });
      }

      if (pathname === '/api/signup' && request.method === 'POST') {
        const username = String(body.username || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const role = body.role === 'vendor' ? 'vendor' : 'consumer';
        if (username.length < 2 || password.length < 8 || !email.includes('@')) {
          return json({ error: 'Enter valid username, email, and password (min 8 chars)' }, 400);
        }
        const existing = await env.DB.prepare('SELECT uid FROM users WHERE username = ? OR email = ?')
          .bind(username, email)
          .first();
        if (existing) return json({ error: 'Username or email already exists' }, 400);

        const countRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM users').first<{ cnt: number }>();
        const isFirst = !countRow || countRow.cnt === 0;
        const uid = randomHex(10);
        const salt = randomHex(16);
        const hash = await hashPasswordWeb(password, salt, 100_000);
        const now = new Date().toISOString();
        const nowSec = Math.floor(Date.now() / 1000);
        const vProfile = body.vendor_profile ? JSON.stringify(body.vendor_profile) : null;

        await env.DB.prepare(
          'INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, pending_email, created, created_ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, 0, 1, ?, ?, ?)'
        )
          .bind(uid, username, salt, 100_000, hash, isFirst ? 1 : 0, isFirst ? 'admin' : role, role === 'vendor' ? 1 : 0, vProfile, email, now.slice(0, 10), nowSec)
          .run();

        const code = String(Math.floor(100_000 + Math.random() * 900_000));
        await env.DB.prepare('INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES (?, ?, ?)')
          .bind(`otp:${uid}`, await sha256Hex(`${uid}:${email}:${code}`), nowSec + 900)
          .run();
        await sendEmailEdge(env, email, 'Maze Verification Code', `Your Maze 6-digit verification code is: ${code}`);
        return json({ pending: true, email, cooldown: RESEND_COOLDOWN });
      }

      if (pathname === '/api/verify-email' && request.method === 'POST') {
        const username = String(body.username || '').trim();
        const code = String(body.code || '').replace(/\D+/g, '');
        const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?')
          .bind(username)
          .first<DbUserRow>();
        if (!user || !user.pending_email) return json({ error: 'No pending verification' }, 400);
        const otpRow = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ?')
          .bind(`otp:${user.uid}`)
          .first<{ v: string }>();
        if (!otpRow || otpRow.v !== (await sha256Hex(`${user.uid}:${user.pending_email}:${code}`))) {
          return json({ error: 'Invalid or expired code' }, 400);
        }
        await env.DB.prepare('UPDATE users SET email = ?, email_verified = 1, pending = 0, pending_email = NULL WHERE uid = ?')
          .bind(user.pending_email, user.uid)
          .run();
        await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(`otp:${user.uid}`).run();

        const token = randomHex(24);
        const digest = await sha256Hex(token);
        const nowSec = Math.floor(Date.now() / 1000);
        const stamp = new Date().toISOString();
        await env.DB.prepare(
          'INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(digest, digest.slice(0, 12), user.uid, nowSec + TOKEN_DAYS * 86_400, 'Web / Edge Device', stamp, stamp)
          .run();
        const refreshed = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(user.uid).first<DbUserRow>();
        return json(formatSessionReply(refreshed || user, token));
      }

      if (pathname === '/api/sync' && request.method === 'POST') {
        const auth = await sessionUser(request, env);
        if (!auth) return json({ error: 'Please sign in again' }, 401);
        const changes = Array.isArray(body.changes) ? (body.changes as SyncChange[]) : [];
        for (const ch of changes) {
          if (!VALID_KINDS.has(ch.kind)) return json({ error: 'Invalid change kind' }, 400);
          if (ch.kind in LISTS && ch.new && typeof ch.new === 'object') {
            const idField = LISTS[ch.kind as keyof typeof LISTS];
            const val = (ch.new as Record<string, unknown>)[idField];
            if (typeof val !== 'string') return json({ error: 'Invalid record key' }, 400);
          }
          if (ch.kind === 'habit_day' && ch.new === true && ch.key.split(SEP).length !== 3) {
            return json({ error: 'Invalid habit_day key' }, 400);
          }
        }
        const row = await env.DB.prepare('SELECT payload, rev FROM household_ledgers WHERE uid = ?')
          .bind(auth.user.uid)
          .first<{ payload: string; rev: number }>();
        const hydrated: HouseholdData = row
          ? withStaticProducts(JSON.parse(row.payload))
          : emptyHouseholdData();
        const { data: merged, conflicts } = applyChanges(hydrated, changes);
        const nextRev = (row?.rev || 0) + 1;
        await env.DB.prepare(
          'INSERT OR REPLACE INTO household_ledgers (uid, payload, rev, updated) VALUES (?, ?, ?, ?)'
        )
          .bind(auth.user.uid, JSON.stringify(stripStaticProducts(merged)), nextRev, new Date().toISOString())
          .run();
        return json({ changed: true, rev: nextRev, data: merged, policies: defaultPolicies(), conflicts });
      }

      if (pathname === '/api/admin/accounts' && request.method === 'POST') {
        const auth = await sessionUser(request, env);
        if (!auth || !auth.user.admin) return json({ error: 'Not allowed' }, 403);
        // Strictly select ONLY non-sensitive identity fields (usernames & emails)
        const rows = await env.DB.prepare(
          'SELECT uid, username, email, email_verified, admin, role, created FROM users WHERE pending = 0 ORDER BY username ASC'
        ).all<AdminAccountSummary>();
        return json({ accounts: rows.results });
      }

      if (pathname === '/api/market/prices' && request.method === 'POST') {
        const auth = await sessionUser(request, env);
        if (!auth) return json({ error: 'Please sign in again' }, 401);
        if (body.action === 'fetch') {
          const prices = await env.DB.prepare('SELECT * FROM market_prices ORDER BY date DESC LIMIT ?')
            .bind(MARKET_MAX_ENTRIES)
            .all<MarketPriceEntry>();
          const ads = await env.DB.prepare('SELECT * FROM sponsored_ads WHERE active = 1 ORDER BY updated DESC')
            .all<SponsoredAd>();
          return json({ changed: true, rev: 1, prices: prices.results, ads: ads.results });
        }
        const entry = normalizeMarketEntry(body, auth.user.username, randomHex(5), new Date().toISOString().slice(0, 10), auth.user.uid);
        await env.DB.prepare(
          'INSERT INTO market_prices (id, owner_uid, product, brand, qty, unit, store, price, display_name, date, anonymous, entry_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(entry.id, auth.user.uid, entry.product, entry.brand || '', entry.qty, entry.unit, entry.store, entry.price, entry.display_name, entry.date, entry.anonymous ? 1 : 0, entry.entry_type || 'purchase')
          .run();
        return json({ ok: true, entry, rev: Date.now() });
      }

      if (pathname === '/api/market/vendors' && request.method === 'GET') {
        const auth = await sessionUser(request, env);
        if (!auth) return json({ error: 'Please sign in again' }, 401);
        const rows = await env.DB.prepare('SELECT * FROM vendor_listings ORDER BY updated DESC LIMIT 500')
          .all<VendorListing>();
        return json({ changed: true, rev: Date.now(), listings: rows.results });
      }

      if (pathname === '/api/admin/ads' && request.method === 'POST') {
        const auth = await sessionUser(request, env);
        if (!auth || !auth.user.admin) return json({ error: 'Not allowed' }, 403);
        const ad = normalizeAd(body, String(body.id || randomHex(5)), new Date().toISOString());
        await env.DB.prepare(
          'INSERT OR REPLACE INTO sponsored_ads (id, owner_uid, title, description, sponsor, link_url, image_url, active, status, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(ad.id, ad.owner_uid || auth.user.uid, ad.title, ad.description, ad.sponsor, ad.link_url, ad.image_url, ad.active ? 1 : 0, ad.status || 'active', ad.updated)
          .run();
        const ads = await env.DB.prepare('SELECT * FROM sponsored_ads ORDER BY updated DESC').all<SponsoredAd>();
        return json({ ads: ads.results, rev: Date.now() });
      }

      if (pathname === '/api/messages/thread' && request.method === 'POST') {
        const auth = await sessionUser(request, env);
        if (!auth) return json({ error: 'Please sign in again' }, 401);
        const tid = String(body.thread || auth.user.uid);
        const row = await env.DB.prepare('SELECT messages FROM chat_threads WHERE thread_id = ?')
          .bind(tid)
          .first<{ messages: string }>();
        const messages: ChatMessage[] = row ? JSON.parse(row.messages) : [];
        return json({ uid: tid, thread_id: tid, username: auth.user.username, messages });
      }

      return json({ error: 'Not found' }, 404);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Server error' }, 500);
    }
  },
};
