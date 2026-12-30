/**
 * Token and spend limits. Usage is kept as one running total per account and period, so checking a
 * limit reads a few rows however long the history is. uid '' holds the platform total.
 */
import type { IotaAllowance } from '../../../src/shared/iota.ts';
import type { Env } from '../../index.ts';
import type { AiUsage } from './provider.ts';

type Db = Env['DB'];

export interface Limits {
  daily_tokens: number;
  monthly_usd: number;
  platform_monthly_usd: number;
}

const setting = (env: object, key: string, fallback: number) => {
  const value = Number(String((env as Record<string, unknown>)[key] || '').trim() || NaN);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

export const defaultLimits = (env: object): Limits => ({
  daily_tokens: setting(env, 'IOTA_DAILY_TOKENS', 200_000),
  monthly_usd: setting(env, 'IOTA_MONTHLY_USD', 2),
  platform_monthly_usd: setting(env, 'IOTA_PLATFORM_MONTHLY_USD', 50),
});

export function periods(now = Date.now()) {
  const day = new Date(now + 3 * 3600_000).toISOString().slice(0, 10);
  return { day: `d:${day}`, month: `m:${day.slice(0, 7)}` };
}

export async function readBudget(db: Db, env: object, uid: string) {
  const { day, month } = periods();
  const [rows, own] = await Promise.all([
    db
      .prepare(
        `SELECT uid, period, input_tokens + output_tokens AS tokens, cost_micros FROM iota_usage
         WHERE uid IN (?, '') AND period IN (?, ?)`
      )
      .bind(uid, day, month)
      .all<{ uid: string; period: string; tokens: number; cost_micros: number }>(),
    db
      .prepare('SELECT daily_tokens, monthly_cost_micros FROM iota_limits WHERE uid = ?')
      .bind(uid)
      .first<{ daily_tokens: number | null; monthly_cost_micros: number | null }>(),
  ]);
  const used = (who: string, period: string) => (rows.results || []).find((r) => r.uid === who && r.period === period);
  const defaults = defaultLimits(env);
  const limit = {
    tokens: own?.daily_tokens ?? defaults.daily_tokens,
    cost: own?.monthly_cost_micros ?? Math.round(defaults.monthly_usd * 1e6),
    platform: Math.round(defaults.platform_monthly_usd * 1e6),
  };
  const spent = {
    tokens: used(uid, day)?.tokens ?? 0,
    cost: used(uid, month)?.cost_micros ?? 0,
    platform: used('', month)?.cost_micros ?? 0,
  };
  const percent = (value: number, max: number) => (max <= 0 ? 100 : Math.min(100, Math.floor((value / max) * 100)));
  return {
    /** Why no model call may be made now, or null. */
    refusal(): string | null {
      if (limit.tokens <= 0 || limit.cost <= 0) return 'Iota is switched off for this account.';
      if (spent.platform >= limit.platform) return 'Iota is unavailable for the rest of this month.';
      if (spent.cost >= limit.cost) return 'This account has used its Iota allowance for this month.';
      if (spent.tokens >= limit.tokens) return 'This account has used its Iota allowance for today.';
      return null;
    },
    allowance(): IotaAllowance {
      return { day_percent: percent(spent.tokens, limit.tokens), month_percent: percent(spent.cost, limit.cost) };
    },
    /** Adds one model call to the totals. */
    async charge(usage: AiUsage, price: { input: number; output: number }): Promise<void> {
      const output = usage.output + usage.thought;
      // Dollars per million tokens is the same number as millionths of a dollar per token.
      const cost = Math.ceil(usage.input * price.input + output * price.output);
      spent.tokens += usage.input + output;
      spent.cost += cost;
      spent.platform += cost;
      await db
        .prepare(
          `INSERT INTO iota_usage (uid, period, requests, input_tokens, output_tokens, cost_micros)
           VALUES (?1, ?2, 1, ?4, ?5, ?6), (?1, ?3, 1, ?4, ?5, ?6), ('', ?3, 1, ?4, ?5, ?6)
           ON CONFLICT (uid, period) DO UPDATE SET
             requests = requests + 1,
             input_tokens = input_tokens + excluded.input_tokens,
             output_tokens = output_tokens + excluded.output_tokens,
             cost_micros = cost_micros + excluded.cost_micros`
        )
        .bind(uid, day, month, usage.input, output, cost)
        .run();
    },
  };
}

/** A generous guess for a call whose provider reported nothing, so it is never free. */
export const estimateTokens = (value: unknown) => Math.ceil(JSON.stringify(value ?? '').length / 3);

export async function adminUsage(db: Db, env: object) {
  const { month, day } = periods();
  const [total, accounts] = await Promise.all([
    db
      .prepare("SELECT requests, input_tokens + output_tokens AS tokens, cost_micros FROM iota_usage WHERE uid = '' AND period = ?")
      .bind(month)
      .first<{ requests: number; tokens: number; cost_micros: number }>(),
    db
      .prepare(
        `SELECT a.uid, u.username, COALESCE(m.requests, 0) AS requests, COALESCE(m.cost_micros, 0) AS cost_micros,
                COALESCE(d.input_tokens + d.output_tokens, 0) AS tokens_today, l.daily_tokens, l.monthly_cost_micros
         FROM (SELECT uid FROM (SELECT uid FROM iota_usage WHERE period = ?1 AND uid != '' ORDER BY cost_micros DESC LIMIT 50)
               UNION SELECT uid FROM iota_limits) a
         LEFT JOIN users u ON u.uid = a.uid
         LEFT JOIN iota_usage m ON m.uid = a.uid AND m.period = ?1
         LEFT JOIN iota_usage d ON d.uid = a.uid AND d.period = ?2
         LEFT JOIN iota_limits l ON l.uid = a.uid
         ORDER BY cost_micros DESC LIMIT 100`
      )
      .bind(month, day)
      .all<{
        uid: string;
        username: string | null;
        requests: number;
        cost_micros: number;
        tokens_today: number;
        daily_tokens: number | null;
        monthly_cost_micros: number | null;
      }>(),
  ]);
  return {
    defaults: defaultLimits(env),
    month: { requests: total?.requests ?? 0, tokens: total?.tokens ?? 0, cost_usd: (total?.cost_micros ?? 0) / 1e6 },
    accounts: (accounts.results || []).map((row) => ({
      uid: row.uid,
      username: row.username || row.uid,
      requests: row.requests,
      tokens_today: row.tokens_today,
      cost_usd: row.cost_micros / 1e6,
      daily_tokens: row.daily_tokens,
      monthly_usd: row.monthly_cost_micros === null ? null : row.monthly_cost_micros / 1e6,
    })),
  };
}

/** Sets or clears one account's own limits. Returns false when there is no such account. */
export async function setLimits(
  db: Db,
  admin: string,
  account: string,
  limits: { daily_tokens: number | null; monthly_usd: number | null }
): Promise<boolean> {
  const user = await db
    .prepare('SELECT uid FROM users WHERE uid = ?1 OR username = ?1 LIMIT 1')
    .bind(account)
    .first<{ uid: string }>();
  if (!user) return false;
  if (limits.daily_tokens === null && limits.monthly_usd === null) {
    await db.prepare('DELETE FROM iota_limits WHERE uid = ?').bind(user.uid).run();
    return true;
  }
  await db
    .prepare(
      `INSERT INTO iota_limits (uid, daily_tokens, monthly_cost_micros, updated, updated_by) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (uid) DO UPDATE SET daily_tokens = excluded.daily_tokens,
         monthly_cost_micros = excluded.monthly_cost_micros, updated = excluded.updated, updated_by = excluded.updated_by`
    )
    .bind(
      user.uid,
      limits.daily_tokens,
      limits.monthly_usd === null ? null : Math.round(limits.monthly_usd * 1e6),
      Math.floor(Date.now() / 1000),
      admin
    )
    .run();
  return true;
}
