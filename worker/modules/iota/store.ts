/** Conversation history, pending actions and rate limits. Every read is scoped to one owner_key. */
import type { IotaAction, IotaConversation, IotaMessage, IotaMode, IotaStatus } from '../../../src/shared/iota.ts';
import type { Env } from '../../index.ts';

type Db = Env['DB'];

const ACTION_TTL_SEC = 3600;
/** Messages of earlier turns sent back to the model. */
export const HISTORY_LINES = 12;
/** What is kept: per person, per chat, and for how long after the last message. */
export const MAX_CONVERSATIONS = 30;
export const MAX_MESSAGES = 100;
export const KEEP_DAYS = 90;

export async function listConversations(db: Db, owner: string): Promise<IotaStatus['conversations']> {
  const res = await db
    .prepare('SELECT id, title, mode, updated FROM iota_conversations WHERE owner_key = ? ORDER BY updated DESC, rowid DESC LIMIT ?')
    .bind(owner, MAX_CONVERSATIONS)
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
    .prepare('SELECT id, summary, details, status, expires_at FROM iota_actions WHERE conversation_id = ? AND owner_key = ?')
    .bind(id, owner)
    .all<Omit<IotaAction, 'details'> & { details: string | null; expires_at: number }>();
  const now = Math.floor(Date.now() / 1000);
  return {
    id,
    mode,
    messages: await recentMessages(db, id, MAX_MESSAGES),
    actions: (actions.results || []).map(({ expires_at, details, ...action }) => ({
      ...action,
      details: details ? (JSON.parse(details) as IotaAction['details']) : [],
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
  await db
    .prepare(
      `DELETE FROM iota_messages WHERE conversation_id = ?1 AND id <=
         (SELECT id FROM iota_messages WHERE conversation_id = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)`
    )
    .bind(turn.id, MAX_MESSAGES)
    .run();
}

async function deleteMany(db: Db, owner: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const list = JSON.stringify(ids);
  await db.prepare('DELETE FROM iota_messages WHERE conversation_id IN (SELECT value FROM json_each(?))').bind(list).run();
  await db
    .prepare('DELETE FROM iota_actions WHERE owner_key = ? AND conversation_id IN (SELECT value FROM json_each(?))')
    .bind(owner, list)
    .run();
  await db
    .prepare('DELETE FROM iota_conversations WHERE owner_key = ? AND id IN (SELECT value FROM json_each(?))')
    .bind(owner, list)
    .run();
}

const idsFrom = async (db: Db, owner: string, skip: number) =>
  (
    (
      await db
        .prepare('SELECT id FROM iota_conversations WHERE owner_key = ? ORDER BY updated DESC, rowid DESC LIMIT -1 OFFSET ?')
        .bind(owner, skip)
        .all<{ id: string }>()
    ).results || []
  ).map((row) => row.id);

/** Drops the oldest chats beyond what is kept. */
export async function pruneConversations(db: Db, owner: string): Promise<void> {
  await deleteMany(db, owner, await idsFrom(db, owner, MAX_CONVERSATIONS));
}

export async function deleteAllConversations(db: Db, owner: string): Promise<void> {
  await deleteMany(db, owner, await idsFrom(db, owner, 0));
}

/** Run by the scheduled job: chats nobody has continued, and old daily totals. */
export async function purgeOldHistory(db: Db, now = Date.now()): Promise<void> {
  const cutoff = Math.floor(now / 1000) - KEEP_DAYS * 86_400;
  const stale = 'SELECT id FROM iota_conversations WHERE updated < ?';
  await db.prepare(`DELETE FROM iota_messages WHERE conversation_id IN (${stale})`).bind(cutoff).run();
  await db.prepare(`DELETE FROM iota_actions WHERE conversation_id IN (${stale})`).bind(cutoff).run();
  await db.prepare('DELETE FROM iota_conversations WHERE updated < ?').bind(cutoff).run();
  const day = new Date(now - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  await db.prepare("DELETE FROM iota_usage WHERE period >= 'd:' AND period < ?").bind(`d:${day}`).run();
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
  action: {
    conversation: string;
    uid: string;
    owner: string;
    kind: string;
    args: unknown;
    summary: string;
    details: IotaAction['details'];
  }
): Promise<IotaAction> {
  const id = `ia_${crypto.randomUUID()}`;
  await db
    .prepare(
      `INSERT INTO iota_actions (id, conversation_id, uid, owner_key, kind, args, summary, details, status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .bind(
      id,
      action.conversation,
      action.uid,
      action.owner,
      action.kind,
      JSON.stringify(action.args),
      action.summary,
      JSON.stringify(action.details),
      Math.floor(Date.now() / 1000) + ACTION_TTL_SEC
    )
    .run();
  return { id, summary: action.summary, details: action.details, status: 'pending' };
}

export async function pendingAction(db: Db, owner: string, id: string) {
  return db
    .prepare("SELECT kind, args, summary FROM iota_actions WHERE id = ? AND owner_key = ? AND status = 'pending' AND expires_at > ?")
    .bind(id, owner, Math.floor(Date.now() / 1000))
    .first<{ kind: string; args: string; summary: string }>();
}

/** Takes a pending action exactly once, so two taps cannot run it twice. */
export async function claimAction(db: Db, owner: string, id: string, status: 'done' | 'cancelled') {
  return db
    .prepare(
      `UPDATE iota_actions SET status = ?1, decided = ?4 WHERE id = ?2 AND owner_key = ?3 AND status = 'pending' AND expires_at > ?4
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
