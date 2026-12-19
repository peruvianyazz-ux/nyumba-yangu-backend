import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditEvent,
  type AuditEventRecord,
} from '../../../src/shared/governance/auditChain.ts';
import type { ApprovalRecord } from '../../../src/shared/governance/approvals.ts';
import {
  buildDefaultSeedBusinessRules,
  evaluateBusinessRules,
  type BusinessRuleRow,
  type RuleEvaluationOutcome,
  type RuleFlow,
} from '../../../src/shared/rules.ts';
import type { RuntimeEnvironmentInput } from '../../../src/shared/runtimeEnv.ts';
import type { Env } from '../../index.ts';
import { ensureModuleSchemaReady } from '../_shared/schemaReadiness.ts';

export interface WorkerRuleEnforceContext {
  db: Env['DB'];
  businessId: string;
  branchId?: string;
  flow: RuleFlow | string;
  asOfDate?: string;
  actorUid: string;
  actorName?: string | null;
  actorRole?: string | null;
  metrics: Record<string, number>;
  entityType: string;
  entityId: string;
  summary: string;
  amountMinor?: number;
  payload?: Record<string, unknown>;
  approvalId?: string | null;
  /** Reuse a request-scoped rules snapshot when a workflow evaluates multiple flows. */
  rules?: readonly BusinessRuleRow[];
}

export interface WorkerRuleEnforceResult {
  allowed: boolean;
  status?: number;
  code?: string;
  message?: string;
  outcome: RuleEvaluationOutcome;
  approval?: ApprovalRecord;
  audit_event?: AuditEventRecord;
}

function nextGovId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

export async function ensureGovernanceTables(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  await ensureModuleSchemaReady(db, env, {
    moduleName: 'governance',
    requiredTables: ['audit_events', 'approvals', 'business_rules'],
    requiredColumns: [{ table: 'approvals', columns: ['workflow_instance_id'] }],
    localBootstrap: async (targetDb) => {
      const ddls = [
        `CREATE TABLE IF NOT EXISTS audit_events (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          branch_id TEXT NOT NULL DEFAULT 'main',
          seq INTEGER NOT NULL,
          event_type TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          actor_uid TEXT NOT NULL,
          actor_role TEXT,
          payload_json TEXT NOT NULL,
          prev_hash TEXT NOT NULL,
          event_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE (business_id, seq)
        )`,
        'CREATE INDEX IF NOT EXISTS idx_audit_events_biz_seq ON audit_events (business_id, seq ASC)',
        'CREATE INDEX IF NOT EXISTS idx_audit_events_biz_created ON audit_events (business_id, created_at DESC)',
        `CREATE TABLE IF NOT EXISTS approvals (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          branch_id TEXT NOT NULL DEFAULT 'main',
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          action_type TEXT NOT NULL,
          rule_id TEXT,
          summary TEXT NOT NULL,
          amount_minor INTEGER NOT NULL DEFAULT 0,
          payload_json TEXT NOT NULL,
          requested_by_uid TEXT NOT NULL,
          requested_by_name TEXT,
          required_approvals INTEGER NOT NULL DEFAULT 1,
          approvals_json TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'PENDING',
          decided_by_uid TEXT,
          decided_at TEXT,
          decision_note TEXT,
          workflow_instance_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        'CREATE INDEX IF NOT EXISTS idx_approvals_biz_status ON approvals (business_id, status, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_approvals_biz_entity ON approvals (business_id, entity_type, entity_id)',
        `CREATE TABLE IF NOT EXISTS business_rules (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          branch_id TEXT NOT NULL DEFAULT '*',
          flow TEXT NOT NULL,
          name TEXT NOT NULL,
          metric TEXT NOT NULL,
          op TEXT NOT NULL,
          threshold INTEGER NOT NULL,
          action TEXT NOT NULL,
          required_approvals INTEGER NOT NULL DEFAULT 1,
          effective_from TEXT NOT NULL,
          effective_to TEXT,
          verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION',
          active INTEGER NOT NULL DEFAULT 1,
          note TEXT,
          created_by TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        'CREATE INDEX IF NOT EXISTS idx_business_rules_biz_flow ON business_rules (business_id, flow, active, effective_from DESC)',
      ];
      if (typeof targetDb.batch === 'function') {
        await targetDb.batch(ddls.map((sql) => targetDb.prepare(sql)));
      } else {
        for (const sql of ddls) {
          await targetDb.prepare(sql).run();
        }
      }
    },
  });
}


export interface AuditEventAppendInput {
  businessId: string;
  branchId?: string;
  eventType: string;
  entityType: string;
  entityId: string;
  actorUid: string;
  actorRole?: string | null;
  payload: unknown;
  createdAt?: string;
}

/**
 * Append a bounded set of hash-chained events with one tail read per business
 * and one atomic D1 batch. A UNIQUE(business_id, seq) race retries the whole
 * chain from the newly observed tail; no partial chain is committed.
 */
export async function appendAuditEventsD1(
  db: Env['DB'],
  inputs: AuditEventAppendInput[],
  extraStatements: ReturnType<Env['DB']['prepare']>[] = []
): Promise<AuditEventRecord[]> {
  if (inputs.length === 0) {
    if (extraStatements.length === 0) return [];
    if (extraStatements.length > 100) {
      throw new Error('Audit event batch exceeds the D1 atomic batch limit.');
    }
    if (typeof db.batch === 'function') await db.batch(extraStatements);
    else for (const statement of extraStatements) await statement.run();
    return [];
  }
  if (inputs.length + extraStatements.length > 100) {
    throw new Error('Audit event batch exceeds the D1 atomic batch limit.');
  }
  if (extraStatements.length > 0 && typeof db.batch !== 'function') {
    throw new Error('Atomic D1 batch support is required when appending audit events with domain writes.');
  }
  await ensureGovernanceTables(db);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const businessIds = [...new Set(inputs.map((input) => input.businessId))];
    const tailRes = await db.prepare(
      `SELECT audit_row.business_id, audit_row.seq, audit_row.event_hash
       FROM audit_events audit_row
       JOIN (
         SELECT business_id, MAX(seq) AS seq
         FROM audit_events
         WHERE business_id IN (${businessIds.map(() => '?').join(', ')})
         GROUP BY business_id
       ) latest
         ON latest.business_id = audit_row.business_id
        AND latest.seq = audit_row.seq`
    ).bind(...businessIds).all<{ business_id: string; seq: number; event_hash: string }>();
    const chainState = new Map<string, { seq: number; hash: string }>();
    for (const tail of tailRes.results || []) {
      chainState.set(tail.business_id, { seq: Number(tail.seq || 0), hash: tail.event_hash });
    }
    const events: AuditEventRecord[] = [];
    for (const input of inputs) {
      const state = chainState.get(input.businessId) || { seq: 0, hash: GENESIS_AUDIT_HASH };
      const event = await buildChainedAuditEvent({
        id: nextGovId('aud'),
        business_id: input.businessId,
        branch_id: input.branchId,
        seq: state.seq + 1,
        event_type: input.eventType,
        entity_type: input.entityType,
        entity_id: input.entityId,
        actor_uid: input.actorUid,
        actor_role: input.actorRole,
        payload: input.payload,
        prev_hash: state.hash,
        created_at: input.createdAt,
      });
      chainState.set(input.businessId, { seq: event.seq, hash: event.event_hash });
      events.push(event);
    }

    const statements = [
      ...extraStatements,
      ...events.map((event) =>
        db.prepare(
          `INSERT INTO audit_events (
            id, business_id, branch_id, seq, event_type, entity_type, entity_id,
            actor_uid, actor_role, payload_json, prev_hash, event_hash, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          event.id, event.business_id, event.branch_id, event.seq, event.event_type,
          event.entity_type, event.entity_id, event.actor_uid, event.actor_role ?? null,
          event.payload_json, event.prev_hash, event.event_hash, event.created_at
        )
      ),
    ];

    try {
      if (typeof db.batch === 'function') {
        await db.batch(statements);
      } else {
        for (const statement of statements) await statement.run();
      }
      return events;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (attempt < 2 && /UNIQUE constraint failed/i.test(message)) continue;
      throw err;
    }
  }
  throw new Error('Failed to append audit event batch after retry');
}

export async function appendAuditEventD1(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId?: string;
    eventType: string;
    entityType: string;
    entityId: string;
    actorUid: string;
    actorRole?: string | null;
    payload: unknown;
    createdAt?: string;
  }
): Promise<AuditEventRecord> {
  await ensureGovernanceTables(db);
  const branchId = (opts.branchId || 'main').trim() || 'main';
  const createdAt = opts.createdAt || new Date().toISOString();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const tail = await db
      .prepare(
        `SELECT seq, event_hash
         FROM audit_events
         WHERE business_id = ?
         ORDER BY seq DESC
         LIMIT 1`
      )
      .bind(opts.businessId)
      .first<{ seq: number; event_hash: string }>();

    const nextSeq = Number(tail?.seq || 0) + 1;
    const prevHash = tail?.event_hash || GENESIS_AUDIT_HASH;
    const event = await buildChainedAuditEvent({
      id: nextGovId('aud'),
      business_id: opts.businessId,
      branch_id: branchId,
      seq: nextSeq,
      event_type: opts.eventType,
      entity_type: opts.entityType,
      entity_id: opts.entityId,
      actor_uid: opts.actorUid,
      actor_role: opts.actorRole ?? null,
      payload: opts.payload,
      prev_hash: prevHash,
      created_at: createdAt,
    });

    try {
      await db
        .prepare(
          `INSERT INTO audit_events (
            id, business_id, branch_id, seq, event_type, entity_type, entity_id,
            actor_uid, actor_role, payload_json, prev_hash, event_hash, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          event.id,
          event.business_id,
          event.branch_id,
          event.seq,
          event.event_type,
          event.entity_type,
          event.entity_id,
          event.actor_uid,
          event.actor_role ?? null,
          event.payload_json,
          event.prev_hash,
          event.event_hash,
          event.created_at
        )
        .run();
      return event;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < 2 && /UNIQUE constraint failed/i.test(msg)) {
        continue;
      }
      throw err;
    }
  }
  throw new Error('Failed to append audit_events link after retry');
}

export async function ensureBusinessRulesSeeded(
  db: Env['DB'],
  businessId: string
): Promise<BusinessRuleRow[]> {
  await ensureGovernanceTables(db);
  const existingCount = await db
    .prepare('SELECT COUNT(*) AS cnt FROM business_rules WHERE business_id = ?')
    .bind(businessId)
    .first<{ cnt: number }>();

  if (Number(existingCount?.cnt || 0) === 0) {
    const nowIso = new Date().toISOString();
    const seeds = buildDefaultSeedBusinessRules(businessId, nowIso);
    const stmts = seeds.map((r) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO business_rules (
            id, business_id, branch_id, flow, name, metric, op, threshold, action,
            required_approvals, effective_from, effective_to, verification_status, active,
            note, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          r.id,
          r.business_id,
          r.branch_id,
          r.flow,
          r.name,
          r.metric,
          r.op,
          r.threshold,
          r.action,
          r.required_approvals,
          r.effective_from,
          r.effective_to,
          r.verification_status,
          r.active ? 1 : 0,
          r.note ?? null,
          r.created_by ?? businessId,
          r.created_at || nowIso,
          r.updated_at || nowIso
        )
    );
    if (typeof db.batch === 'function') {
      await db.batch(stmts);
    } else {
      for (const s of stmts) await s.run();
    }
  }

  const res = await db
    .prepare(
      `SELECT id, business_id, branch_id, flow, name, metric, op, threshold, action,
              required_approvals, effective_from, effective_to, verification_status,
              active, note, created_by, created_at, updated_at
       FROM business_rules
       WHERE business_id = ?
       ORDER BY flow ASC, effective_from DESC, id ASC
       LIMIT 100`
    )
    .bind(businessId)
    .all<BusinessRuleRow>();

  return res.results || [];
}

export async function enforceRules(
  ctx: WorkerRuleEnforceContext
): Promise<WorkerRuleEnforceResult> {
  const branchId = (ctx.branchId || 'main').trim() || 'main';
  const asOfDate = (ctx.asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const rules = ctx.rules ?? await ensureBusinessRulesSeeded(ctx.db, ctx.businessId);

  const outcome = evaluateBusinessRules(rules, {
    business_id: ctx.businessId,
    branch_id: branchId,
    flow: ctx.flow,
    as_of_date: asOfDate,
    actor_uid: ctx.actorUid,
    metrics: ctx.metrics,
    entity_type: ctx.entityType,
    entity_id: ctx.entityId,
    summary: ctx.summary,
    amount_minor: ctx.amountMinor,
  });

  if (outcome.blocked) {
    const auditEvent = await appendAuditEventD1(ctx.db, {
      businessId: ctx.businessId,
      branchId,
      eventType: 'RULE_BLOCKED',
      entityType: ctx.entityType,
      entityId: ctx.entityId,
      actorUid: ctx.actorUid,
      actorRole: ctx.actorRole,
      payload: {
        flow: ctx.flow,
        metrics: ctx.metrics,
        rule: outcome.blocking_rule,
        summary: ctx.summary,
      },
    });
    return {
      allowed: false,
      status: 403,
      code: 'RULE_BLOCKED',
      message: outcome.reason || 'Blocked by business governance rule.',
      outcome,
      audit_event: auditEvent,
    };
  }

  if (outcome.requires_approval) {
    const cleanApprovalId = typeof ctx.approvalId === 'string' ? ctx.approvalId.trim() : '';
    if (cleanApprovalId) {
      const existing = await ctx.db
        .prepare(
          `SELECT * FROM approvals
           WHERE business_id = ? AND id = ?
           LIMIT 1`
        )
        .bind(ctx.businessId, cleanApprovalId)
        .first<ApprovalRecord>();

      if (existing && existing.entity_type === ctx.entityType) {
        if (existing.branch_id && existing.branch_id !== branchId) {
          return {
            allowed: false,
            status: 403,
            code: 'FORBIDDEN',
            message: 'Approval belongs to a different branch.',
            outcome,
            approval: existing,
          };
        }
        if (existing.status === 'APPROVED') {
          const auditEvent = await appendAuditEventD1(ctx.db, {
            businessId: ctx.businessId,
            branchId,
            eventType: 'RULE_APPROVAL_CONSUMED',
            entityType: ctx.entityType,
            entityId: ctx.entityId,
            actorUid: ctx.actorUid,
            actorRole: ctx.actorRole,
            payload: {
              approval_id: existing.id,
              flow: ctx.flow,
              metrics: ctx.metrics,
            },
          });
          return {
            allowed: true,
            outcome,
            approval: existing,
            audit_event: auditEvent,
          };
        }
        if (existing.status === 'PENDING') {
          return {
            allowed: false,
            status: 409,
            code: 'APPROVAL_PENDING',
            message: `Approval ${existing.id} is pending (${existing.required_approvals} required).`,
            outcome,
            approval: existing,
          };
        }
        if (existing.status === 'REJECTED') {
          return {
            allowed: false,
            status: 403,
            code: 'APPROVAL_REJECTED',
            message: `Approval ${existing.id} was rejected and cannot proceed.`,
            outcome,
            approval: existing,
          };
        }
      }
    }

    const nowIso = new Date().toISOString();
    const approval: ApprovalRecord = {
      id: nextGovId('apr'),
      business_id: ctx.businessId,
      branch_id: branchId,
      entity_type: ctx.entityType,
      entity_id: ctx.entityId,
      action_type: String(ctx.flow).toUpperCase(),
      rule_id: outcome.approval_rule?.rule_id || null,
      summary: ctx.summary.slice(0, 200),
      amount_minor: Math.max(0, Math.round(Number(ctx.amountMinor || 0))),
      payload_json: JSON.stringify({
        flow: ctx.flow,
        metrics: ctx.metrics,
        ...(ctx.payload || {}),
      }),
      requested_by_uid: ctx.actorUid,
      requested_by_name: ctx.actorName || ctx.actorUid,
      required_approvals: Math.max(1, outcome.required_approvals),
      approvals_json: '[]',
      status: 'PENDING',
      decided_by_uid: null,
      decided_at: null,
      decision_note: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    await ctx.db
      .prepare(
        `INSERT INTO approvals (
          id, business_id, branch_id, entity_type, entity_id, action_type, rule_id,
          summary, amount_minor, payload_json, requested_by_uid, requested_by_name,
          required_approvals, approvals_json, status, decided_by_uid, decided_at,
          decision_note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        approval.id,
        approval.business_id,
        approval.branch_id,
        approval.entity_type,
        approval.entity_id,
        approval.action_type,
        approval.rule_id ?? null,
        approval.summary,
        approval.amount_minor,
        approval.payload_json,
        approval.requested_by_uid,
        approval.requested_by_name ?? null,
        approval.required_approvals,
        approval.approvals_json,
        approval.status,
        null,
        null,
        null,
        approval.created_at,
        approval.updated_at
      )
      .run();

    const auditEvent = await appendAuditEventD1(ctx.db, {
      businessId: ctx.businessId,
      branchId,
      eventType: 'APPROVAL_REQUESTED',
      entityType: ctx.entityType,
      entityId: ctx.entityId,
      actorUid: ctx.actorUid,
      actorRole: ctx.actorRole,
      payload: {
        approval_id: approval.id,
        flow: ctx.flow,
        required_approvals: approval.required_approvals,
        rule_id: approval.rule_id,
        amount_minor: approval.amount_minor,
      },
      createdAt: nowIso,
    });

    return {
      allowed: false,
      status: 409,
      code: 'APPROVAL_REQUIRED',
      message: `Sent to Approvals Inbox (${approval.id}): ${outcome.reason || 'Approval required'}`,
      outcome,
      approval,
      audit_event: auditEvent,
    };
  }

  if (outcome.flagged) {
    const auditEvent = await appendAuditEventD1(ctx.db, {
      businessId: ctx.businessId,
      branchId,
      eventType: 'RULE_FLAGGED',
      entityType: ctx.entityType,
      entityId: ctx.entityId,
      actorUid: ctx.actorUid,
      actorRole: ctx.actorRole,
      payload: {
        flow: ctx.flow,
        metrics: ctx.metrics,
        flagged_rules: outcome.flagged_rules,
        summary: ctx.summary,
      },
    });
    return {
      allowed: true,
      outcome,
      audit_event: auditEvent,
    };
  }

  return {
    allowed: true,
    outcome,
  };
}
