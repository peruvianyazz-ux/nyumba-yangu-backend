/**
 * What each request ran and what it cost. Only names, outcomes, timings and token counts are
 * kept: never what was asked, answered, looked up or passed to a tool.
 */
import type { Env } from '../../index.ts';
import type { AiUsage } from './provider.ts';

export const KEEP_DAYS = 90;

export interface IotaEvent {
  kind: 'model' | 'tool';
  name: string;
  ok: boolean;
  /** A short code such as http_429, never a message. */
  error?: string;
  latency_ms: number;
  usage?: AiUsage;
}

/** One insert per request. A failure to log never fails the answer. */
export async function writeEvents(
  db: Env['DB'],
  request: { id: string; uid: string; mode: string },
  events: IotaEvent[]
): Promise<void> {
  if (!events.length) return;
  try {
    await db
      .prepare(
        `INSERT INTO iota_events (created, request_id, uid, mode, kind, name, ok, error, latency_ms, input_tokens, output_tokens, thought_tokens)
         SELECT ?1, ?2, ?3, ?4, json_extract(value, '$.kind'), json_extract(value, '$.name'), json_extract(value, '$.ok'),
                json_extract(value, '$.error'), json_extract(value, '$.latency_ms'), json_extract(value, '$.usage.input'),
                json_extract(value, '$.usage.output'), json_extract(value, '$.usage.thought')
         FROM json_each(?5)`
      )
      .bind(Math.floor(Date.now() / 1000), request.id, request.uid, request.mode, JSON.stringify(events))
      .run();
  } catch {
    console.warn('[iota] usage log could not be written');
  }
}

export async function usageSummary(db: Env['DB'], days: number) {
  const res = await db
    .prepare(
      `SELECT kind, name, mode, COUNT(*) AS calls, SUM(1 - ok) AS errors, CAST(AVG(latency_ms) AS INTEGER) AS avg_ms,
              MAX(latency_ms) AS max_ms, COALESCE(SUM(input_tokens), 0) AS input_tokens,
              COALESCE(SUM(output_tokens), 0) AS output_tokens, COALESCE(SUM(thought_tokens), 0) AS thought_tokens
       FROM iota_events WHERE created >= ? GROUP BY kind, name, mode ORDER BY calls DESC LIMIT 100`
    )
    .bind(Math.floor(Date.now() / 1000) - days * 86_400)
    .all();
  return res.results || [];
}

export async function purgeOldEvents(db: Env['DB']): Promise<void> {
  await db
    .prepare('DELETE FROM iota_events WHERE created < ?')
    .bind(Math.floor(Date.now() / 1000) - KEEP_DAYS * 86_400)
    .run();
}
