// Supervisor approval at the till: off until a business turns it on, single use, five minutes, one terminal.
import { CORE_ROLES } from '../../../src/shared/orgRegistry/roles.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import type { Env } from '../../index.ts';

/** Only the actions a route enforces today. No switch is offered for something nothing checks. */
export const TILL_ACTIONS = ['line_void', 'credit_note', 'cash_drop', 'price_override'] as const;
export type TillAction = (typeof TILL_ACTIONS)[number];
export const isTillAction = (value: unknown): value is TillAction => TILL_ACTIONS.includes(value as TillAction);

export const GRANT_SECONDS = 300;
const APPROVER_ROLES = ['owner', 'admin', 'manager', 'branch_manager', 'operations_manager', 'supervisor'];

export function canApprove(role: string, amountMinor: number): boolean {
  if (!APPROVER_ROLES.includes(role)) return false;
  if (role === 'owner' || role === 'admin') return true;
  const limit = CORE_ROLES.find((r) => r.id === (role === 'manager' ? 'branch_manager' : role))?.approvalLimitMinor;
  return limit === 'unlimited' || (typeof limit === 'number' && amountMinor <= limit);
}

type Db = Env['DB'];

export async function ensureApprovalTables(db: Db): Promise<void> {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS approval_grants (business_id TEXT NOT NULL, id TEXT NOT NULL, branch_id TEXT NOT NULL DEFAULT 'main',
     action TEXT NOT NULL, terminal_id TEXT, requester_staff_id TEXT NOT NULL, approver_staff_id TEXT NOT NULL,
     expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL, amount_minor INTEGER, PRIMARY KEY (business_id, id))`
  ).run();
  await db.prepare('ALTER TABLE approval_grants ADD COLUMN amount_minor INTEGER').run().catch(() => undefined);
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS approval_settings (business_id TEXT NOT NULL, action TEXT NOT NULL, required INTEGER NOT NULL DEFAULT 0,
     above_minor INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (business_id, action))`
  ).run();
}

export async function listApprovalSettings(db: Db, businessId: string) {
  await ensureApprovalTables(db);
  const rows = await db.prepare('SELECT action, required, above_minor FROM approval_settings WHERE business_id = ?')
    .bind(businessId).all<{ action: string; required: number; above_minor: number }>();
  return TILL_ACTIONS.map((action) => {
    const row = rows.results.find((r) => r.action === action);
    return { action, required: Boolean(row?.required), above_minor: Number(row?.above_minor || 0) };
  });
}

export async function saveApprovalSetting(db: Db, businessId: string, action: TillAction, required: boolean, aboveMinor: number) {
  await ensureApprovalTables(db);
  await db.prepare(
    `INSERT INTO approval_settings (business_id, action, required, above_minor, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(business_id, action) DO UPDATE SET required = excluded.required, above_minor = excluded.above_minor, updated_at = excluded.updated_at`
  ).bind(businessId, action, required ? 1 : 0, aboveMinor, new Date().toISOString()).run();
}

export async function createGrant(db: Db, input: {
  businessId: string; branchId: string; action: TillAction; terminalId: string; amountMinor: number;
  requesterStaffId: string; approverStaffId: string; approverRole: string;
}) {
  await ensureApprovalTables(db);
  const id = `apg_${crypto.randomUUID()}`;
  const now = Date.now();
  const expiresAt = new Date(now + GRANT_SECONDS * 1000).toISOString();
  await db.prepare(
    `INSERT INTO approval_grants (business_id, id, branch_id, action, terminal_id, requester_staff_id, approver_staff_id, expires_at, created_at, amount_minor)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(input.businessId, id, input.branchId, input.action, input.terminalId, input.requesterStaffId, input.approverStaffId,
    expiresAt, new Date(now).toISOString(), input.amountMinor).run();
  await audit(db, 'approval.granted', id, input.approverStaffId, input.approverRole, input);
  return { id, expires_at: expiresAt };
}

export type ApprovalRefusal = { error: string; code: 'APPROVAL_REQUIRED'; action: TillAction; amount_minor: number };

/**
 * Null when the action may go ahead. A grant is used up here, just before the write: if the write
 * then fails, the supervisor approves again (fails closed). The owner, and approvers within their
 * own limit, need no grant.
 */
export async function checkTillApproval(db: Db, input: {
  businessId: string; action: TillAction; staffId?: string | null; role: string; amountMinor: number;
  terminalId: unknown; grantId: unknown;
}): Promise<ApprovalRefusal | null> {
  if (!input.staffId || canApprove(input.role, input.amountMinor)) return null;
  let setting: { required: number; above_minor: number } | null;
  try {
    setting = await db.prepare('SELECT required, above_minor FROM approval_settings WHERE business_id = ? AND action = ?')
      .bind(input.businessId, input.action).first<{ required: number; above_minor: number }>();
  } catch (err) {
    // No table yet means nobody has turned approvals on.
    if (/no such table/i.test(String((err as Error).message))) return null;
    throw err;
  }
  if (!setting?.required || input.amountMinor <= Number(setting.above_minor)) return null;

  const grantId = typeof input.grantId === 'string' ? input.grantId.trim() : '';
  const terminalId = typeof input.terminalId === 'string' ? input.terminalId.trim() : '';
  if (grantId && terminalId) {
    const now = new Date().toISOString();
    const used = await db.prepare(
      `UPDATE approval_grants SET used_at = ? WHERE business_id = ? AND id = ? AND action = ? AND requester_staff_id = ?
       AND terminal_id = ? AND used_at IS NULL AND expires_at > ? AND amount_minor >= ?`
    ).bind(now, input.businessId, grantId, input.action, input.staffId, terminalId, now, input.amountMinor).run();
    if (Number(used.meta?.changes) === 1) {
      const grant = await db.prepare('SELECT approver_staff_id FROM approval_grants WHERE business_id = ? AND id = ?')
        .bind(input.businessId, grantId).first<{ approver_staff_id: string }>();
      await audit(db, 'approval.used', grantId, input.staffId, input.role, {
        ...input, requesterStaffId: input.staffId, approverStaffId: grant?.approver_staff_id,
      });
      return null;
    }
  }
  return { error: 'A supervisor needs to approve this.', code: 'APPROVAL_REQUIRED', action: input.action, amount_minor: input.amountMinor };
}

async function audit(db: Db, eventType: string, grantId: string, actorUid: string, actorRole: string, input: {
  businessId: string; action: string; amountMinor: number; terminalId: unknown; requesterStaffId?: string; approverStaffId?: string;
}) {
  await appendAuditEventD1(db, {
    businessId: input.businessId,
    eventType,
    entityType: 'approval_grant',
    entityId: grantId,
    actorUid,
    actorRole,
    payload: {
      action: input.action, amount_minor: input.amountMinor, terminal_id: String(input.terminalId || ''),
      cashier_staff_id: input.requesterStaffId || null, approver_staff_id: input.approverStaffId || null,
    },
  });
}

/**
 * How far below list price a cart goes, in minor units. List price is the lowest price the business
 * itself set for the item: shelf, promo, a pack's price per base unit, or a variant's price.
 */
export async function belowListMinor(
  db: Db,
  businessId: string,
  lines: { skuId: string; qty: number; unitPrice: number; sellPrice: number; promoPrice?: number }[]
): Promise<number> {
  const cheaper = lines.filter((l) => l.unitPrice < l.sellPrice - 0.001);
  if (cheaper.length === 0) return 0;
  const ids = [...new Set(cheaper.map((l) => l.skuId))].slice(0, 90);
  const marks = ids.map(() => '?').join(', ');
  const floors = new Map<string, number>();
  for (const sql of [
    `SELECT sku_id, sell_price_minor / 100.0 / to_base_factor AS price FROM item_unit_conversions
     WHERE business_id = ? AND sku_id IN (${marks}) AND active = 1 AND sell_price_minor > 0 AND to_base_factor > 0`,
    `SELECT sku_id, price_override_minor / 100.0 AS price FROM item_variants
     WHERE business_id = ? AND sku_id IN (${marks}) AND active = 1 AND price_override_minor > 0`,
  ]) {
    try {
      const rows = await db.prepare(sql).bind(businessId, ...ids).all<{ sku_id: string; price: number }>();
      for (const row of rows.results) floors.set(row.sku_id, Math.min(floors.get(row.sku_id) ?? Infinity, Number(row.price)));
    } catch (err) {
      if (!/no such table/i.test(String((err as Error).message))) throw err;
    }
  }
  return cheaper.reduce((total, l) => {
    const promo = l.promoPrice && l.promoPrice > 0 ? l.promoPrice : Infinity;
    const floor = Math.min(l.sellPrice, promo, floors.get(l.skuId) ?? Infinity);
    return total + Math.max(0, Math.round((floor - l.unitPrice) * l.qty * 100));
  }, 0);
}
