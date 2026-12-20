// Session policy (step 2): idle timeouts by risk tier, and business device session length.
// Owner rules (20 Dec 2026): high-risk roles lock after 30 minutes of inactivity; normal accounts
// after 1 hour. A business account stays signed in on a device for 30 days by default. An IT admin
// may set 24 hours, 1 week, 30 days or 90 days.

export type RiskTier = 'high' | 'normal';

/** Roles that get the 30-minute idle limit. Owner to confirm the list. */
export const HIGH_RISK_ROLES: ReadonlySet<string> = new Set(['owner', 'manager', 'accountant', 'it_admin']);

export const IDLE_LIMIT_SECONDS: Readonly<Record<RiskTier, number>> = {
  high: 30 * 60,
  normal: 60 * 60,
};

/** Hours a business device session may last. */
export const DEVICE_SESSION_HOURS = [24, 7 * 24, 30 * 24, 90 * 24] as const;
export const DEFAULT_DEVICE_SESSION_HOURS = 30 * 24;

/** Activity is recorded at most once per this many seconds, so each busy session writes rarely. */
export const ACTIVITY_TOUCH_SECONDS = 60;

export function riskTierForRole(role: string): RiskTier {
  return HIGH_RISK_ROLES.has(role) ? 'high' : 'normal';
}

export function isDeviceSessionHours(value: unknown): value is (typeof DEVICE_SESSION_HOURS)[number] {
  return typeof value === 'number' && (DEVICE_SESSION_HOURS as readonly number[]).includes(value);
}

export function deviceSessionExpiresAt(nowSec: number, hours: number): number {
  return nowSec + hours * 3600;
}

/**
 * Extra WHERE clause for session lookups. Add it to a query on `sessions s` and bind nowSec once more.
 * A session with no recorded activity (created before migration 0096) is not treated as idle.
 */
export const SESSION_IDLE_CLAUSE =
  `AND (s.last_active_sec IS NULL OR s.last_active_sec > ? - CASE WHEN s.risk_tier = 'high' THEN ${IDLE_LIMIT_SECONDS.high} ELSE ${IDLE_LIMIT_SECONDS.normal} END)`;

interface TouchDb {
  prepare(sql: string): {
    bind(...values: unknown[]): { run(): Promise<unknown> };
  };
}

// Per-database record of when each session was last written, so a busy session does not issue an
// UPDATE on every request. Keyed weakly by the database handle; cleared if it grows very large.
const lastTouchByDb = new WeakMap<object, Map<string, number>>();
const MAX_TRACKED_SESSIONS = 5000;

/** Records activity for an authenticated request, at most once per ACTIVITY_TOUCH_SECONDS. Never fails the request. */
export async function touchSessionActivity(db: TouchDb, digest: string, nowSec: number): Promise<void> {
  let touches = lastTouchByDb.get(db);
  if (!touches) {
    touches = new Map<string, number>();
    lastTouchByDb.set(db, touches);
  }
  const last = touches.get(digest);
  if (last !== undefined && nowSec - last < ACTIVITY_TOUCH_SECONDS) return;
  if (touches.size >= MAX_TRACKED_SESSIONS) touches.clear();
  touches.set(digest, nowSec);
  try {
    await db
      .prepare('UPDATE sessions SET last_active_sec = ? WHERE digest = ? AND (last_active_sec IS NULL OR last_active_sec <= ?)')
      .bind(nowSec, digest, nowSec - ACTIVITY_TOUCH_SECONDS)
      .run();
  } catch {
    // Activity bookkeeping must not break the request.
  }
}
