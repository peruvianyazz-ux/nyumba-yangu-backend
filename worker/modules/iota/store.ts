/** Conversation history, pending actions and rate limits. Every read is scoped to one owner_key. */
import type { IotaAction, IotaConversation, IotaMessage, IotaMode, IotaStatus } from '../../../src/shared/iota.ts';
import type { Env } from '../../index.ts';

type Db = Env['DB'];

const ACTION_TTL_SEC = 3600;
/** Messages of earlier turns sent back to the model. */
export const HISTORY_LINES = 12;

export async function listConversations(db: Db, owner: string): Promise<IotaStatus['conversations']> {
  const res = await db
    .prepare('SELECT id, title, mode, updated FROM iota_conversations WHERE owner_key = ? ORDER BY updated DESC LIMIT 20')
    .bind(owner)
    .all<IotaStatus['conversations'][number]>();
  return res.results || [];
}

export async function conversationMode(db: Db, owner: string, id: string): Promise<IotaMode | null> {
  const row = await db
    .prepare('SELECT mode FROM iota_conversations WHERE id = ? AND owner_key = ?')
    .bind(id, owner)
    .first<{ mode: IotaMode }>();
  return row?.mode ?? null;
}

export async function recentMessages(db: Db, id: string, limit: number): Promise<IotaMessage[]> {
  const res = await db
    .prepare('SELECT role, text FROM iota_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?')
    .bind(id, limit)
    .all<IotaMessage>();
  return (res.results || []).reverse();
}

export async function loadConversation(db: Db, owner: string, id: string): Promise<IotaConversation | null> {
  const mode = await conversationMode(db, owner, id);
  if (!mode) return null;
  const actions = await db
    .prepare('SELECT id, summary, status, expires_at FROM iota_actions WHERE conversation_id = ? AND owner_key = ?')
    .bind(id, owner)
    .all<IotaAction & { expires_at: number }>();
  const now = Math.floor(Date.now() / 1000);
  return {
    id,
    mode,
    messages: await recentMessages(db, id, 100),
    actions: (actions.results || []).map(({ expires_at, ...action }) => ({
      ...action,
      status: action.status === 'pending' && expires_at <= now ? 'expired' : action.status,
    })),
  };
}

export async function saveTurn(
  db: Db,
  turn: { id: string; uid: string; owner: string; mode: IotaMode; message: string; reply: string }
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO iota_conversations (id, uid, owner_key, mode, title, updated) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET updated = excluded.updated`
    )
    .bind(turn.id, turn.uid, turn.owner, turn.mode, turn.message.slice(0, 60), now)
    .run();
  for (const [role, text] of [
    ['user', turn.message],
    ['assistant', turn.reply],
  ] as const) {
    await db
      .prepare('INSERT INTO iota_messages (conversation_id, uid, role, text, created) VALUES (?, ?, ?, ?, ?)')
      .bind(turn.id, turn.uid, role, text, now)
      .run();
  }
}

export async function deleteConversation(db: Db, owner: string, id: string): Promise<boolean> {
  if (!(await conversationMode(db, owner, id))) return false;
  await db.prepare('DELETE FROM iota_messages WHERE conversation_id = ?').bind(id).run();
  await db.prepare('DELETE FROM iota_actions WHERE conversation_id = ? AND owner_key = ?').bind(id, owner).run();
  await db.prepare('DELETE FROM iota_conversations WHERE id = ? AND owner_key = ?').bind(id, owner).run();
  return true;
}

export async function createAction(
  db: Db,
  action: { conversation: string; uid: string; owner: string; kind: string; args: unknown; summary: string }
): Promise<IotaAction> {
  const id = `ia_${crypto.randomUUID()}`;
  await db
    .prepare(
      `INSERT INTO iota_actions (id, conversation_id, uid, owner_key, kind, args, summary, status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .bind(
      id,
      action.conversation,
      action.uid,
      action.owner,
      action.kind,
      JSON.stringify(action.args),
      action.summary,
      Math.floor(Date.now() / 1000) + ACTION_TTL_SEC
    )
    .run();
  return { id, summary: action.summary, status: 'pending' };
}

/** Takes a pending action exactly once, so two taps cannot run it twice. */
export async function claimAction(db: Db, owner: string, id: string, status: 'done' | 'cancelled') {
  return db
    .prepare(
      `UPDATE iota_actions SET status = ? WHERE id = ? AND owner_key = ? AND status = 'pending' AND expires_at > ?
       RETURNING kind, args, summary`
    )
    .bind(status, id, owner, Math.floor(Date.now() / 1000))
    .first<{ kind: string; args: string; summary: string }>();
}

export async function markActionFailed(db: Db, id: string): Promise<void> {
  await db.prepare("UPDATE iota_actions SET status = 'failed' WHERE id = ?").bind(id).run();
}

export interface Limit {
  key: string;
  max: number;
  windowSec: number;
}

/** Counts this request against each limit in turn; returns seconds to wait, or 0 when allowed. */
export async function takeRateLimit(db: Db, limits: Limit[]): Promise<number> {
  const now = Math.floor(Date.now() / 1000);
  for (const limit of limits) {
    const row = await db
      .prepare(
        `INSERT INTO kv_store (k, v, expires_at) VALUES (?1, '1', ?2)
         ON CONFLICT (k) DO UPDATE SET
           v = CASE WHEN kv_store.expires_at <= ?3 THEN '1' ELSE CAST(CAST(kv_store.v AS INTEGER) + 1 AS TEXT) END,
           expires_at = CASE WHEN kv_store.expires_at <= ?3 THEN ?2 ELSE kv_store.expires_at END
         RETURNING v, expires_at`
      )
      .bind(`rl:iota:${limit.key}`, now + limit.windowSec, now)
      .first<{ v: string; expires_at: number }>();
    if (row && Number(row.v) > limit.max) return Math.max(1, row.expires_at - now);
  }
  return 0;
}
