import { periodYmFromDate, seedChartOfAccountsForBusiness } from '../../../src/shared/erpAccounting.ts';
import {
  ApprovalRuleError,
  assertExpenseNotSelfApproved,
  assertSupplierInvoicePayable,
  buildJournalForApprovedExpense,
  buildJournalForSupplierInvoiceApproval,
  buildJournalForSupplierInvoicePayment,
  computeEffectiveMinorTaxBreakdown,
  validateAndApplyApprovalDecision,
  type ApprovalRecord,
  type BusinessExpenseRecord,
  type SupplierInvoiceRecord,
} from '../../../src/shared/governance/approvals.ts';
import {
  GENESIS_AUDIT_HASH,
  verifyAuditEventChain,
  type AuditEventRecord,
} from '../../../src/shared/governance/auditChain.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  evaluateBusinessRules,
  type BusinessRuleRow,
  type RuleAction,
  type RuleOperator,
} from '../../../src/shared/rules.ts';
import type { CoaAccount, JournalEntryRecord } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  assertAccountingPeriodOpen,
  findExistingJournalId,
  prepareBalancedJournalRecordStatements,
} from '../accounting/posting.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import type { WorkerModule } from '../registry.ts';
import {
  appendAuditEventD1,
  enforceRules,
  ensureBusinessRulesSeeded,
} from './enforce.ts';
import {
  assertWorkflowStepActorEligible,
  WorkflowEngineError,
} from '../../../src/shared/workflows/engine.ts';
import { advanceWorkflowOnApprovalDecision } from '../workflows/service.ts';

const IDEMPOTENCY_TTL_SEC = 86_400;
const VALID_OPS = new Set<RuleOperator>(['gt', 'gte', 'lt', 'lte', 'eq', 'neq']);
const VALID_ACTIONS = new Set<RuleAction>(['require_approval', 'block', 'flag']);

type D1Statement = ReturnType<Env['DB']['prepare']>;

function nextId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function cleanText(val: unknown, maxLen = 140): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function cleanId(val: unknown, maxLen = 64): string {
  return String(val || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, maxLen);
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function effectiveActorUid(ctx: BusinessContext): string {
  return ctx.staff_id || ctx.uid;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new GuardError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
  throw new GuardError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
}

function extractIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string | null {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const bodyKey =
    typeof body.idempotency_key === 'string'
      ? body.idempotency_key.trim().slice(0, 128)
      : '';
  return bodyKey || null;
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string | null
): Promise<Record<string, unknown> | null> {
  if (!idempotencyKey) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ result_json: string }>();
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function buildIdempotencyStatement(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: unknown,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  return db
    .prepare(
      `INSERT INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
    )
    .bind(
      businessId,
      idempotencyKey,
      tableName,
      rowKey,
      'applied',
      JSON.stringify(result),
      nowIso,
      expiresAt
    );
}

async function runBatch(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  if (typeof db.batch === 'function') {
    await db.batch(statements);
    return;
  }
  for (const s of statements) await s.run();
}

async function ensureBusinessCoa(
  db: Env['DB'],
  businessId: string
): Promise<Map<string, CoaAccount>> {
  const existing = await db
    .prepare('SELECT account_code, normal_side FROM coa_accounts WHERE business_id = ? LIMIT 200')
    .bind(businessId)
    .all<CoaAccount>();
  const rows = existing.results || [];
  if (rows.length > 0) {
    return new Map(rows.map((c) => [c.account_code, c]));
  }
  const seeded = seedChartOfAccountsForBusiness(businessId, null);
  const stamp = new Date().toISOString();
  const stmts = seeded.map((a) =>
    db
      .prepare(
        'INSERT OR IGNORE INTO coa_accounts (business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        a.business_id,
        a.account_code,
        a.name,
        a.account_type,
        a.normal_side,
        a.subtype || null,
        a.vertical_tag || null,
        1,
        1,
        stamp
      )
  );
  await runBatch(db, stmts);
  return new Map(seeded.map((c) => [c.account_code, c]));
}

async function appendJournalStatements(
  db: Env['DB'],
  entry: JournalEntryRecord,
  coaByCode: Map<string, CoaAccount>,
  stmts: D1Statement[]
): Promise<boolean> {
  const existingId = await findExistingJournalId(db, entry);
  if (existingId) return false;
  const periodYm = entry.period_ym || periodYmFromDate(entry.entry_date);
  await assertAccountingPeriodOpen(db, entry.business_id, periodYm);
  const prepared = prepareBalancedJournalRecordStatements(db, entry, coaByCode);
  stmts.push(...prepared.statements);
  return true;
}

async function loadTaxRateRules(db: Env['DB']): Promise<TaxRateRuleRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
         FROM tax_rate_rules
         ORDER BY effective_from DESC
         LIMIT 50`
      )
      .all<TaxRateRuleRow>();
    return res.results || [];
  } catch {
    return [];
  }
}

export const governanceModule: WorkerModule = {
  name: 'governance',
  register(router) {
    // 1. Audit Events (append-only hash chain) + Verify Endpoint
    router.get('/api/v2/business/audit/events', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchParam = cleanText(url.searchParams.get('branch_id'), 48);
      const branchFilter = branchParam ? resolveTenantBranchId(ctx, branchParam) : undefined;
      requirePermission(ctx, 'reports.view', branchFilter);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const limitRaw = Number(url.searchParams.get('limit') || 50);
      const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.trunc(limitRaw))) : 50;
      const beforeSeqRaw = url.searchParams.get('before_seq');
      const beforeSeq = beforeSeqRaw ? Number(beforeSeqRaw) : null;

      let sql = `SELECT id, business_id, branch_id, seq, event_type, entity_type, entity_id,
                        actor_uid, actor_role, payload_json, prev_hash, event_hash, created_at
                 FROM audit_events
                 WHERE business_id = ?`;
      const binds: unknown[] = [businessId];
      if (branchFilter) {
        sql += ' AND branch_id = ?';
        binds.push(branchFilter);
      }
      if (beforeSeq && Number.isInteger(beforeSeq) && beforeSeq > 0) {
        sql += ' AND seq < ?';
        binds.push(beforeSeq);
      }
      sql += ' ORDER BY seq DESC LIMIT ?';
      binds.push(limit + 1);

      const res = await env.DB.prepare(sql).bind(...binds).all<AuditEventRecord>();

      const rows = res.results || [];
      const hasMore = rows.length > limit;
      const events = hasMore ? rows.slice(0, limit) : rows;
      const nextBeforeSeq = hasMore && events.length > 0 ? events[events.length - 1].seq : null;

      return jsonResponse({
        ok: true,
        business_id: businessId,
        events,
        has_more: hasMore,
        next_before_seq: nextBeforeSeq,
      });
    });

    router.get('/api/v2/business/audit/verify', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const sinceSeqRaw = Number(url.searchParams.get('since_seq') || 1);
      const sinceSeq =
        Number.isInteger(sinceSeqRaw) && sinceSeqRaw >= 1 ? sinceSeqRaw : 1;
      const limitRaw = Number(url.searchParams.get('limit') || 200);
      const limit = Number.isFinite(limitRaw)
        ? Math.min(200, Math.max(1, Math.trunc(limitRaw)))
        : 200;

      let expectedPrevHash = GENESIS_AUDIT_HASH;
      if (sinceSeq > 1) {
        const prevRow = await env.DB.prepare(
          `SELECT seq, event_hash
           FROM audit_events
           WHERE business_id = ? AND seq = ?
           LIMIT 1`
        )
          .bind(businessId, sinceSeq - 1)
          .first<{ seq: number; event_hash: string }>();
        if (!prevRow) {
          return jsonResponse({
            ok: true,
            business_id: businessId,
            valid: false,
            checked_count: 0,
            last_verified_seq: sinceSeq - 1,
            has_more: false,
            next_cursor_seq: null,
            first_broken_link: {
              seq: sinceSeq,
              id: '',
              reason: 'SEQ_GAP',
              expected_seq: sinceSeq - 1,
              expected_prev_hash: GENESIS_AUDIT_HASH,
              actual_prev_hash: '',
              actual_hash: '',
            },
          });
        }
        expectedPrevHash = prevRow.event_hash;
      }

      const res = await env.DB.prepare(
        `SELECT id, business_id, branch_id, seq, event_type, entity_type, entity_id,
                actor_uid, actor_role, payload_json, prev_hash, event_hash, created_at
         FROM audit_events
         WHERE business_id = ? AND seq >= ?
         ORDER BY seq ASC
         LIMIT ?`
      )
        .bind(businessId, sinceSeq, limit + 1)
        .all<AuditEventRecord>();

      const allRows = res.results || [];
      const hasMore = allRows.length > limit;
      const pageRows = hasMore ? allRows.slice(0, limit) : allRows;

      const verify = await verifyAuditEventChain(pageRows, {
        expectedStartSeq: sinceSeq,
        expectedPrevHash,
      });

      const nextCursorSeq =
        verify.valid && hasMore && pageRows.length > 0
          ? pageRows[pageRows.length - 1].seq + 1
          : null;

      return jsonResponse({
        ok: true,
        business_id: businessId,
        ...verify,
        has_more: verify.valid ? hasMore : false,
        next_cursor_seq: nextCursorSeq,
      });
    });

    // 2. Business Rules CRUD & Evaluation
    router.get('/api/v2/business/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchParam = cleanText(url.searchParams.get('branch_id'), 48);
      const branchFilter = branchParam ? resolveTenantBranchId(ctx, branchParam) : undefined;
      requirePermission(ctx, 'sales.read', branchFilter);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const allRules = await ensureBusinessRulesSeeded(env.DB, businessId);
      const rules = branchFilter
        ? allRules.filter((r) => r.branch_id === '*' || r.branch_id === branchFilter)
        : allRules;
      return jsonResponse({
        ok: true,
        business_id: businessId,
        rules,
      });
    });

    router.post('/api/v2/business/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawBranch = cleanText(body.branch_id, 48);
      const branchId =
        rawBranch && rawBranch !== '*'
          ? resolveTenantBranchId(ctx, rawBranch)
          : '*';
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const flow = cleanText(body.flow, 48);
      const name = cleanText(body.name, 140);
      const metric = cleanText(body.metric, 64);
      const op = String(body.op || '').trim().toLowerCase() as RuleOperator;
      const action = String(body.action || '').trim().toLowerCase() as RuleAction;
      const threshold = Number(body.threshold);

      if (!flow || !name || !metric) {
        throw new GuardError(400, 'MISSING_FIELDS', 'flow, name, and metric are required.');
      }
      if (!VALID_OPS.has(op)) {
        throw new GuardError(400, 'INVALID_OPERATOR', 'op must be one of gt, gte, lt, lte, eq, neq.');
      }
      if (!VALID_ACTIONS.has(action)) {
        throw new GuardError(
          400,
          'INVALID_ACTION',
          'action must be require_approval, block, or flag.'
        );
      }
      if (!Number.isFinite(threshold)) {
        throw new GuardError(400, 'INVALID_THRESHOLD', 'threshold must be a finite integer.');
      }

      const requiredApprovals = Math.max(
        1,
        Math.min(5, Math.trunc(Number(body.required_approvals || 1)))
      );
      const effectiveFromRaw = cleanText(body.effective_from, 10) || new Date().toISOString().slice(0, 10);
      const effectiveToRaw = cleanText(body.effective_to, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFromRaw)) {
        throw new GuardError(400, 'INVALID_DATE', 'effective_from must be YYYY-MM-DD.');
      }
      if (effectiveToRaw && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveToRaw)) {
        throw new GuardError(400, 'INVALID_DATE', 'effective_to must be YYYY-MM-DD.');
      }

      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const note = cleanText(body.note, 200);
      const nowIso = new Date().toISOString();
      const explicitRuleId = cleanId(body.id, 64);
      if (explicitRuleId) {
        const existingRule = await env.DB.prepare(
          'SELECT id, business_id, branch_id FROM business_rules WHERE id = ? LIMIT 1'
        )
          .bind(explicitRuleId)
          .first<{ id: string; business_id: string; branch_id: string }>();
        if (existingRule) {
          if (existingRule.business_id !== businessId) {
            throw new GuardError(404, 'RULE_NOT_FOUND', 'Business rule not found.');
          }
          if (existingRule.branch_id && existingRule.branch_id !== '*') {
            const existingBranch = resolveTenantBranchId(ctx, existingRule.branch_id);
            requirePermission(ctx, 'branches.manage', existingBranch);
            if (branchId !== '*' && existingBranch !== branchId) {
              throw new GuardError(403, 'FORBIDDEN', 'Cannot reassign rule to another branch.');
            }
          }
        }
      }
      const ruleId =
        explicitRuleId ||
        `rule_${cleanId(flow, 16)}_${Date.now().toString(36)}`;

      const rule: BusinessRuleRow = {
        id: ruleId,
        business_id: businessId,
        branch_id: branchId,
        flow,
        name,
        metric,
        op,
        threshold: Math.round(threshold),
        action,
        required_approvals: requiredApprovals,
        effective_from: effectiveFromRaw,
        effective_to: effectiveToRaw,
        verification_status: verificationStatus,
        active,
        note,
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO business_rules (
            id, business_id, branch_id, flow, name, metric, op, threshold, action,
            required_approvals, effective_from, effective_to, verification_status, active,
            note, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            flow = excluded.flow,
            name = excluded.name,
            metric = excluded.metric,
            op = excluded.op,
            threshold = excluded.threshold,
            action = excluded.action,
            required_approvals = excluded.required_approvals,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at
          WHERE business_rules.business_id = excluded.business_id`
        ).bind(
          rule.id,
          rule.business_id,
          rule.branch_id,
          rule.flow,
          rule.name,
          rule.metric,
          rule.op,
          rule.threshold,
          rule.action,
          rule.required_approvals,
          rule.effective_from,
          rule.effective_to,
          rule.verification_status,
          rule.active ? 1 : 0,
          rule.note ?? null,
          rule.created_by ?? ctx.uid,
          nowIso,
          nowIso
        ),
      ];

      const responsePayload = {
        ok: true,
        business_id: businessId,
        rule,
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'business_rules',
            rule.id,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        eventType: 'RULE_UPSERTED',
        entityType: 'business_rule',
        entityId: rule.id,
        actorUid: effectiveActorUid(ctx),
        actorRole: ctx.role,
        payload: rule,
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/business/rules/evaluate', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);

      const flow = cleanText(body.flow, 48);
      if (!flow) {
        throw new GuardError(400, 'MISSING_FLOW', 'flow is required.');
      }
      const asOfDate =
        cleanText(body.as_of_date, 10) || new Date().toISOString().slice(0, 10);
      const rawMetrics =
        body.metrics && typeof body.metrics === 'object' && !Array.isArray(body.metrics)
          ? (body.metrics as Record<string, unknown>)
          : {};
      const metrics: Record<string, number> = {};
      for (const [k, v] of Object.entries(rawMetrics)) {
        const num = Number(v);
        if (Number.isFinite(num)) metrics[k] = num;
      }

      const mode = body.mode === 'enforce' ? 'enforce' : 'preview';
      if (mode === 'preview') {
        const rules = await ensureBusinessRulesSeeded(env.DB, businessId);
        const outcome = evaluateBusinessRules(rules, {
          business_id: businessId,
          branch_id: branchId,
          flow,
          as_of_date: asOfDate,
          actor_uid: effectiveActorUid(ctx),
          metrics,
        });
        return jsonResponse({
          ok: true,
          business_id: businessId,
          allowed: !outcome.blocked && !outcome.requires_approval,
          outcome,
        });
      }

      const result = await enforceRules({
        db: env.DB,
        businessId,
        branchId,
        flow,
        asOfDate,
        actorUid: effectiveActorUid(ctx),
        actorName: ctx.username,
        actorRole: ctx.role,
        metrics,
        entityType: cleanText(body.entity_type, 48) || flow,
        entityId: cleanText(body.entity_id, 64) || nextId('ent'),
        summary: cleanText(body.summary, 200) || `Rule check for ${flow}`,
        amountMinor: Math.max(0, Math.round(Number(body.amount_minor || 0))),
        payload:
          body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
            ? (body.payload as Record<string, unknown>)
            : undefined,
        approvalId: cleanText(body.approval_id, 64),
      });

      if (!result.allowed) {
        return jsonResponse(
          {
            ok: false,
            error: { code: result.code || 'RULE_BLOCKED', message: result.message || 'Blocked' },
            code: result.code,
            approval: result.approval || null,
            outcome: result.outcome,
          },
          result.status || 409
        );
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        allowed: true,
        outcome: result.outcome,
        approval: result.approval || null,
      });
    });

    // 3. Maker-Checker Approvals Inbox & Decision
    router.get('/api/v2/business/approvals', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchParam = cleanText(url.searchParams.get('branch_id'), 48);
      const branchFilter = branchParam ? resolveTenantBranchId(ctx, branchParam) : undefined;
      requirePermission(ctx, 'reports.view', branchFilter);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const statusFilter = cleanText(url.searchParams.get('status'), 24)?.toUpperCase() || '';

      let sql = 'SELECT * FROM approvals WHERE business_id = ?';
      const binds: unknown[] = [businessId];
      if (branchFilter) {
        sql += ' AND branch_id = ?';
        binds.push(branchFilter);
      }
      if (
        statusFilter &&
        (statusFilter === 'PENDING' ||
          statusFilter === 'APPROVED' ||
          statusFilter === 'REJECTED' ||
          statusFilter === 'CANCELLED')
      ) {
        sql += ' AND status = ? ORDER BY created_at DESC LIMIT 100';
        binds.push(statusFilter);
      } else {
        sql += " ORDER BY CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 100";
      }
      const res = await env.DB.prepare(sql).bind(...binds).all<ApprovalRecord>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        actor_uid: effectiveActorUid(ctx),
        approvals: res.results || [],
      });
    });

    router.post('/api/v2/business/approvals', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const entityType = cleanText(body.entity_type, 48);
      const entityId = cleanText(body.entity_id, 64) || nextId('ent');
      const actionType = cleanText(body.action_type, 48) || 'MANUAL_APPROVAL';
      const summary = cleanText(body.summary, 200);
      if (!entityType || !summary) {
        throw new GuardError(400, 'MISSING_FIELDS', 'entity_type and summary are required.');
      }

      const ruleId = cleanText(body.rule_id, 64);
      if (ruleId) {
        const ruleRow = await env.DB.prepare(
          'SELECT id, branch_id FROM business_rules WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, ruleId)
          .first<{ id: string; branch_id: string }>();
        if (!ruleRow) {
          throw new GuardError(404, 'RULE_NOT_FOUND', 'Referenced business rule not found.');
        }
        if (ruleRow.branch_id && ruleRow.branch_id !== '*' && ruleRow.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Referenced business rule belongs to a different branch.');
        }
      }

      const amountMinor = Math.max(0, Math.round(Number(body.amount_minor || 0)));
      const requiredApprovals = Math.max(
        1,
        Math.min(5, Math.trunc(Number(body.required_approvals || 1)))
      );
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const approval: ApprovalRecord = {
        id: nextId('apr'),
        business_id: businessId,
        branch_id: branchId,
        entity_type: entityType,
        entity_id: entityId,
        action_type: actionType,
        rule_id: ruleId,
        summary,
        amount_minor: amountMinor,
        payload_json: JSON.stringify(body.payload ?? {}),
        requested_by_uid: actorUid,
        requested_by_name: cleanText(body.requested_by_name, 80) || ctx.username,
        required_approvals: requiredApprovals,
        approvals_json: '[]',
        status: 'PENDING',
        decided_by_uid: null,
        decided_at: null,
        decision_note: null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO approvals (
            id, business_id, branch_id, entity_type, entity_id, action_type, rule_id,
            summary, amount_minor, payload_json, requested_by_uid, requested_by_name,
            required_approvals, approvals_json, status, decided_by_uid, decided_at,
            decision_note, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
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
        ),
      ];

      const responsePayload = {
        ok: true,
        business_id: businessId,
        approval,
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'approvals',
            approval.id,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'APPROVAL_REQUESTED',
        entityType: approval.entity_type,
        entityId: approval.entity_id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          approval_id: approval.id,
          action_type: approval.action_type,
          amount_minor: approval.amount_minor,
          required_approvals: approval.required_approvals,
        },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/business/approvals/:id/decide', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = body.branch_id
        ? resolveTenantBranchId(ctx, body.branch_id)
        : undefined;
      requirePermission(ctx, 'purchases.approve', requestedBranch);
      const approvalId = cleanText(params.id, 64);
      if (!approvalId) {
        throw new GuardError(400, 'MISSING_APPROVAL_ID', 'Approval id is required.');
      }

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const decisionRaw = String(body.decision || '').trim().toUpperCase();
      if (decisionRaw !== 'APPROVE' && decisionRaw !== 'REJECT') {
        throw new GuardError(400, 'INVALID_DECISION', 'decision must be APPROVE or REJECT.');
      }

      const approval = await env.DB.prepare(
        'SELECT * FROM approvals WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, approvalId)
        .first<ApprovalRecord>();
      if (!approval) {
        throw new GuardError(404, 'APPROVAL_NOT_FOUND', 'Approval request not found.');
      }
      if (requestedBranch && approval.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Approval belongs to a different branch.');
      }
      const approvalBranch = resolveTenantBranchId(ctx, approval.branch_id);
      requirePermission(ctx, 'purchases.approve', approvalBranch);

      const actorUid = effectiveActorUid(ctx);
      const actorName = cleanText(body.approver_name, 80) || ctx.username;
      const nowIso = new Date().toISOString();
      const note = cleanText(body.note, 200);

      // Enforce business_rules expense self-approval check before transition
      if (approval.entity_type === 'expense' && decisionRaw === 'APPROVE') {
        const selfApprovalMetric = actorUid === approval.requested_by_uid ? 1 : 0;
        const ruleRes = await enforceRules({
          db: env.DB,
          businessId,
          branchId: approval.branch_id,
          flow: 'expense',
          asOfDate: nowIso.slice(0, 10),
          actorUid,
          actorName,
          actorRole: ctx.role,
          metrics: { expense_self_approval: selfApprovalMetric },
          entityType: 'expense',
          entityId: approval.entity_id,
          summary: approval.summary,
          amountMinor: approval.amount_minor,
        });
        if (!ruleRes.allowed) {
          throw new GuardError(
            ruleRes.status || 403,
            ruleRes.code || 'SELF_APPROVAL_FORBIDDEN',
            ruleRes.message || 'Expenses cannot be self-approved.'
          );
        }
      }

      if (approval.workflow_instance_id) {
        try {
          assertWorkflowStepActorEligible({
            approval,
            actorUid,
            actorRole: ctx.role,
          });
        } catch (err) {
          if (err instanceof WorkflowEngineError) {
            throw new GuardError(err.status, err.code, err.message);
          }
          throw err;
        }
      }

      let transition: ReturnType<typeof validateAndApplyApprovalDecision>;
      try {
        transition = validateAndApplyApprovalDecision({
          approval,
          approver_uid: actorUid,
          approver_name: actorName,
          approver_role: ctx.role,
          decision: decisionRaw,
          note,
          decided_at: nowIso,
        });
      } catch (err) {
        if (err instanceof ApprovalRuleError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `UPDATE approvals
           SET approvals_json = ?, status = ?, decided_by_uid = ?, decided_at = ?,
               decision_note = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(
          transition.approvalsJson,
          transition.nextStatus,
          transition.completed ? actorUid : approval.decided_by_uid ?? null,
          transition.completed ? nowIso : approval.decided_at ?? null,
          note ?? approval.decision_note ?? null,
          nowIso,
          businessId,
          approval.id
        ),
      ];

      let postedJournalId: string | null = null;
      if (transition.nextStatus === 'APPROVED') {
        if (approval.entity_type === 'supplier_invoice') {
          const inv = await env.DB.prepare(
            'SELECT * FROM supplier_invoices WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, approval.entity_id)
            .first<SupplierInvoiceRecord>();
          if (inv) {
            if (inv.branch_id !== approval.branch_id) {
              throw new GuardError(403, 'FORBIDDEN', 'Supplier invoice belongs to a different branch.');
            }
            const jId = `j_supinv_${inv.id}`;
            const journal = buildJournalForSupplierInvoiceApproval({
              journalId: jId,
              invoice: inv,
              createdBy: actorUid,
              createdAt: nowIso,
            });
            if (journal) {
              const coaByCode = await ensureBusinessCoa(env.DB, businessId);
              await appendJournalStatements(env.DB, journal, coaByCode, stmts);
              postedJournalId = journal.id;
            }
            stmts.push(
              env.DB.prepare(
                `UPDATE supplier_invoices
                 SET approval_status = 'APPROVED', journal_id = COALESCE(journal_id, ?), updated_at = ?
                 WHERE business_id = ? AND branch_id = ? AND id = ?`
              ).bind(postedJournalId, nowIso, businessId, approval.branch_id, inv.id)
            );
          }
        } else if (approval.entity_type === 'expense') {
          const exp = await env.DB.prepare(
            'SELECT * FROM business_expenses WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, approval.entity_id)
            .first<BusinessExpenseRecord>();
          if (exp) {
            if (exp.branch_id !== approval.branch_id) {
              throw new GuardError(403, 'FORBIDDEN', 'Business expense belongs to a different branch.');
            }
            assertExpenseNotSelfApproved(exp.submitted_by_uid, actorUid);
            const jId = `j_exp_${exp.id}`;
            const journal = buildJournalForApprovedExpense({
              journalId: jId,
              expense: exp,
              createdBy: actorUid,
              createdAt: nowIso,
            });
            if (journal) {
              const coaByCode = await ensureBusinessCoa(env.DB, businessId);
              await appendJournalStatements(env.DB, journal, coaByCode, stmts);
              postedJournalId = journal.id;
            }
            stmts.push(
              env.DB.prepare(
                `UPDATE business_expenses
                 SET approval_status = 'APPROVED', approved_by_uid = ?, journal_id = ?, updated_at = ?
                 WHERE business_id = ? AND branch_id = ? AND id = ?`
              ).bind(actorUid, postedJournalId, nowIso, businessId, approval.branch_id, exp.id)
            );
          }
        }
      } else if (transition.nextStatus === 'REJECTED') {
        if (approval.entity_type === 'supplier_invoice') {
          stmts.push(
            env.DB.prepare(
              `UPDATE supplier_invoices
               SET approval_status = 'REJECTED', updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(nowIso, businessId, approval.branch_id, approval.entity_id)
          );
        } else if (approval.entity_type === 'expense') {
          stmts.push(
            env.DB.prepare(
              `UPDATE business_expenses
               SET approval_status = 'REJECTED', updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(nowIso, businessId, approval.branch_id, approval.entity_id)
          );
        }
      }

      const workflowAdvance =
        approval.workflow_instance_id &&
        (transition.nextStatus === 'APPROVED' || transition.nextStatus === 'REJECTED')
          ? await advanceWorkflowOnApprovalDecision({
              db: env.DB,
              businessId,
              approval,
              nextApprovalStatus: transition.nextStatus,
              actorUid,
              actorRole: ctx.role,
              note,
              nowIso,
            })
          : null;
      if (workflowAdvance && workflowAdvance.statements.length > 0) {
        stmts.push(...workflowAdvance.statements);
      }

      const updatedApproval: ApprovalRecord = {
        ...approval,
        approvals_json: transition.approvalsJson,
        status: transition.nextStatus,
        decided_by_uid: transition.completed ? actorUid : approval.decided_by_uid ?? null,
        decided_at: transition.completed ? nowIso : approval.decided_at ?? null,
        decision_note: note ?? approval.decision_note ?? null,
        updated_at: nowIso,
      };

      const responsePayload = {
        ok: true,
        business_id: businessId,
        approval: updatedApproval,
        signatures: transition.signatures,
        posted_journal_id: postedJournalId,
        workflow_instance: workflowAdvance?.instance || null,
        next_approval: workflowAdvance?.nextApproval || null,
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'approvals',
            approval.id,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: approval.branch_id,
        eventType: 'APPROVAL_DECIDED',
        entityType: approval.entity_type,
        entityId: approval.entity_id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          approval_id: approval.id,
          decision: decisionRaw,
          next_status: transition.nextStatus,
          signatures_count: transition.signatures.length,
          required_approvals: approval.required_approvals,
          posted_journal_id: postedJournalId,
        },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    // 4. Supplier Invoices (unpayable until approved)
    router.get('/api/v2/business/supplier-invoices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchParam = cleanText(url.searchParams.get('branch_id'), 48);
      const branchFilter = branchParam ? resolveTenantBranchId(ctx, branchParam) : undefined;
      requirePermission(ctx, 'reports.view', branchFilter);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = branchFilter
        ? await env.DB.prepare(
            `SELECT * FROM supplier_invoices
             WHERE business_id = ? AND branch_id = ?
             ORDER BY created_at DESC
             LIMIT 100`
          )
            .bind(businessId, branchFilter)
            .all<SupplierInvoiceRecord>()
        : await env.DB.prepare(
            `SELECT * FROM supplier_invoices
             WHERE business_id = ?
             ORDER BY created_at DESC
             LIMIT 100`
          )
            .bind(businessId)
            .all<SupplierInvoiceRecord>();
      return jsonResponse({
        ok: true,
        business_id: businessId,
        invoices: res.results || [],
      });
    });

    router.post('/api/v2/business/supplier-invoices', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const invoiceNo = cleanText(body.invoice_no, 48);
      const supplierName = cleanText(body.supplier_name, 100);
      const totalMinor = Math.max(0, Math.round(Number(body.total_minor || 0)));
      if (!invoiceNo || !supplierName || totalMinor <= 0) {
        throw new GuardError(
          400,
          'MISSING_FIELDS',
          'invoice_no, supplier_name, and positive total_minor are required.'
        );
      }

      const poId = cleanText(body.po_id, 64);
      if (poId) {
        const po = await env.DB.prepare(
          'SELECT id, branch_id FROM purchase_orders WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, poId)
          .first<{ id: string; branch_id: string }>();
        if (!po) {
          throw new GuardError(404, 'PO_NOT_FOUND', 'Purchase order not found.');
        }
        if (po.branch_id && po.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Purchase order belongs to a different branch.');
        }
      }

      const invoiceDate =
        cleanText(body.invoice_date, 10) || new Date().toISOString().slice(0, 10);
      const taxTyCd = cleanText(body.tax_ty_cd, 4)?.toUpperCase() || 'B';
      const taxRules = await loadTaxRateRules(env.DB);
      const taxCalc = computeEffectiveMinorTaxBreakdown({
        totalMinor,
        taxRules,
        taxTyCd,
        asOfDate: invoiceDate,
        taxInclusive: body.tax_inclusive !== false,
      });

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const invoiceId = nextId('sinv');
      const approvalId = nextId('apr');

      const invoice: SupplierInvoiceRecord = {
        id: invoiceId,
        business_id: businessId,
        legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
        branch_id: branchId,
        po_id: poId,
        invoice_no: invoiceNo,
        supplier_name: supplierName,
        supplier_kra_pin: cleanText(body.supplier_kra_pin, 20)?.toUpperCase() || null,
        invoice_date: invoiceDate,
        due_date: cleanText(body.due_date, 10),
        subtotal_minor: taxCalc.subtotalMinor,
        tax_minor: taxCalc.taxMinor,
        total_minor: taxCalc.totalMinor,
        tax_ty_cd: taxTyCd,
        approval_status: 'PENDING_APPROVAL',
        approval_id: approvalId,
        payment_status: 'UNPAID',
        paid_minor: 0,
        payment_method: null,
        payment_reference: null,
        paid_at: null,
        journal_id: null,
        created_by_uid: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO supplier_invoices (
            id, business_id, legal_entity_id, branch_id, po_id, invoice_no, supplier_name,
            supplier_kra_pin, invoice_date, due_date, subtotal_minor, tax_minor, total_minor,
            tax_ty_cd, approval_status, approval_id, payment_status, paid_minor,
            created_by_uid, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          invoice.id,
          invoice.business_id,
          invoice.legal_entity_id ?? null,
          invoice.branch_id,
          invoice.po_id ?? null,
          invoice.invoice_no,
          invoice.supplier_name,
          invoice.supplier_kra_pin ?? null,
          invoice.invoice_date,
          invoice.due_date ?? null,
          invoice.subtotal_minor,
          invoice.tax_minor,
          invoice.total_minor,
          invoice.tax_ty_cd,
          invoice.approval_status,
          approvalId,
          invoice.payment_status,
          0,
          actorUid,
          nowIso,
          nowIso
        ),
        env.DB.prepare(
          `INSERT INTO approvals (
            id, business_id, branch_id, entity_type, entity_id, action_type, rule_id,
            summary, amount_minor, payload_json, requested_by_uid, requested_by_name,
            required_approvals, approvals_json, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          approvalId,
          businessId,
          branchId,
          'supplier_invoice',
          invoice.id,
          'SUPPLIER_INVOICE_APPROVAL',
          null,
          `Supplier Invoice ${invoice.invoice_no} · ${invoice.supplier_name}`,
          invoice.total_minor,
          JSON.stringify({ invoice_id: invoice.id, invoice_no: invoice.invoice_no, total_minor: invoice.total_minor }),
          actorUid,
          ctx.username,
          1,
          '[]',
          'PENDING',
          nowIso,
          nowIso
        ),
      ];

      const responsePayload = {
        ok: true,
        business_id: businessId,
        invoice,
        approval_id: approvalId,
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'supplier_invoices',
            invoice.id,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'SUPPLIER_INVOICE_CREATED',
        entityType: 'supplier_invoice',
        entityId: invoice.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          invoice_no: invoice.invoice_no,
          total_minor: invoice.total_minor,
          approval_id: approvalId,
        },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/business/supplier-invoices/:id/pay', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = body.branch_id
        ? resolveTenantBranchId(ctx, body.branch_id)
        : undefined;
      requirePermission(ctx, 'ledger.post', requestedBranch);
      const invoiceId = cleanText(params.id, 64);
      if (!invoiceId) {
        throw new GuardError(400, 'MISSING_INVOICE_ID', 'Supplier invoice id is required.');
      }

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const invoice = await env.DB.prepare(
        'SELECT * FROM supplier_invoices WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, invoiceId)
        .first<SupplierInvoiceRecord>();
      if (!invoice) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Supplier invoice not found.');
      }
      if (requestedBranch && invoice.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Supplier invoice belongs to a different branch.');
      }
      const invoiceBranch = resolveTenantBranchId(ctx, invoice.branch_id);
      requirePermission(ctx, 'ledger.post', invoiceBranch);

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const unapprovedFlag = invoice.approval_status === 'APPROVED' ? 0 : 1;

      const ruleRes = await enforceRules({
        db: env.DB,
        businessId,
        branchId: invoice.branch_id,
        flow: 'supplier_invoice_payment',
        asOfDate: nowIso.slice(0, 10),
        actorUid,
        actorName: ctx.username,
        actorRole: ctx.role,
        metrics: {
          supplier_invoice_unapproved: unapprovedFlag,
          invoice_total_minor: invoice.total_minor,
        },
        entityType: 'supplier_invoice',
        entityId: invoice.id,
        summary: `Pay Supplier Invoice ${invoice.invoice_no}`,
        amountMinor: invoice.total_minor,
      });

      if (!ruleRes.allowed) {
        throw new GuardError(
          ruleRes.status || 403,
          ruleRes.code || 'SUPPLIER_INVOICE_UNAPPROVED',
          ruleRes.message || 'Supplier invoice is unpayable until approved.'
        );
      }

      try {
        assertSupplierInvoicePayable(invoice);
      } catch (err) {
        if (err instanceof ApprovalRuleError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }

      const pmRaw = String(body.payment_method || 'mpesa').trim().toLowerCase();
      const paymentMethod: 'cash' | 'mpesa' | 'bank_transfer' | 'card' | 'wallet_qr' =
        pmRaw === 'cash' ||
        pmRaw === 'bank_transfer' ||
        pmRaw === 'card' ||
        pmRaw === 'wallet_qr'
          ? pmRaw
          : 'mpesa';
      const paymentRef = cleanText(body.payment_reference, 64)?.toUpperCase() || null;
      const payDate = cleanText(body.paid_date, 10) || nowIso.slice(0, 10);

      const jId = `j_suppay_${invoice.id}`;
      const journal = buildJournalForSupplierInvoicePayment({
        journalId: jId,
        invoice,
        paymentMethod,
        paidMinor: invoice.total_minor,
        entryDate: payDate,
        createdBy: actorUid,
        createdAt: nowIso,
      });

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `UPDATE supplier_invoices
           SET payment_status = 'PAID', paid_minor = ?, payment_method = ?,
               payment_reference = ?, paid_at = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(
          invoice.total_minor,
          paymentMethod,
          paymentRef,
          nowIso,
          nowIso,
          businessId,
          invoice.id
        ),
      ];
      if (journal) {
        const coaByCode = await ensureBusinessCoa(env.DB, businessId);
        await appendJournalStatements(env.DB, journal, coaByCode, stmts);
      }

      const updatedInvoice: SupplierInvoiceRecord = {
        ...invoice,
        payment_status: 'PAID',
        paid_minor: invoice.total_minor,
        payment_method: paymentMethod,
        payment_reference: paymentRef,
        paid_at: nowIso,
        updated_at: nowIso,
      };
      const responsePayload = {
        ok: true,
        business_id: businessId,
        invoice: updatedInvoice,
        journal_id: journal?.id || null,
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'supplier_invoices',
            invoice.id,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: invoice.branch_id,
        eventType: 'SUPPLIER_INVOICE_PAID',
        entityType: 'supplier_invoice',
        entityId: invoice.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          invoice_no: invoice.invoice_no,
          paid_minor: invoice.total_minor,
          payment_method: paymentMethod,
          journal_id: journal?.id || null,
        },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    // 5. Business Expenses (no self-approved expenses)
    router.get('/api/v2/business/expenses', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchParam = cleanText(url.searchParams.get('branch_id'), 48);
      const branchFilter = branchParam ? resolveTenantBranchId(ctx, branchParam) : undefined;
      requirePermission(ctx, 'reports.view', branchFilter);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = branchFilter
        ? await env.DB.prepare(
            `SELECT * FROM business_expenses
             WHERE business_id = ? AND branch_id = ?
             ORDER BY expense_date DESC, created_at DESC
             LIMIT 100`
          )
            .bind(businessId, branchFilter)
            .all<BusinessExpenseRecord>()
        : await env.DB.prepare(
            `SELECT * FROM business_expenses
             WHERE business_id = ?
             ORDER BY expense_date DESC, created_at DESC
             LIMIT 100`
          )
            .bind(businessId)
            .all<BusinessExpenseRecord>();
      return jsonResponse({
        ok: true,
        business_id: businessId,
        expenses: res.results || [],
      });
    });

    router.post('/api/v2/business/expenses', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const title = cleanText(body.title, 140);
      const totalMinor = Math.max(0, Math.round(Number(body.total_minor || 0)));
      if (!title || totalMinor <= 0) {
        throw new GuardError(
          400,
          'MISSING_FIELDS',
          'title and positive total_minor are required.'
        );
      }

      const expenseDate =
        cleanText(body.expense_date, 10) || new Date().toISOString().slice(0, 10);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      if (body.auto_approve === true) {
        const ruleRes = await enforceRules({
          db: env.DB,
          businessId,
          branchId,
          flow: 'expense',
          asOfDate: expenseDate,
          actorUid,
          actorName: ctx.username,
          actorRole: ctx.role,
          metrics: { expense_self_approval: 1, expense_total_minor: totalMinor },
          entityType: 'expense',
          entityId: 'draft_expense',
          summary: `Self-approval blocked: ${title}`,
          amountMinor: totalMinor,
        });
        if (!ruleRes.allowed) {
          throw new GuardError(
            ruleRes.status || 403,
            ruleRes.code || 'SELF_APPROVAL_FORBIDDEN',
            ruleRes.message || 'Expenses cannot be self-approved.'
          );
        }
        throw new GuardError(
          403,
          'SELF_APPROVAL_FORBIDDEN',
          'Expenses cannot be self-approved.'
        );
      }

      const taxTyCd = cleanText(body.tax_ty_cd, 4)?.toUpperCase() || 'D';
      const taxRules = await loadTaxRateRules(env.DB);
      const taxCalc = computeEffectiveMinorTaxBreakdown({
        totalMinor,
        taxRules,
        taxTyCd,
        asOfDate: expenseDate,
        taxInclusive: body.tax_inclusive !== false,
      });

      const expenseId = nextId('exp');
      const approvalId = nextId('apr');
      const categoryCode = cleanText(body.category_code, 16) || '5230';
      const paymentMethod = cleanText(body.payment_method, 24) || 'cash';

      const expense: BusinessExpenseRecord = {
        id: expenseId,
        business_id: businessId,
        legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
        branch_id: branchId,
        expense_date: expenseDate,
        category_code: categoryCode,
        title,
        payee_name: cleanText(body.payee_name, 100),
        payment_method: paymentMethod,
        subtotal_minor: taxCalc.subtotalMinor,
        tax_minor: taxCalc.taxMinor,
        total_minor: taxCalc.totalMinor,
        tax_ty_cd: taxTyCd,
        approval_status: 'PENDING_APPROVAL',
        approval_id: approvalId,
        submitted_by_uid: actorUid,
        approved_by_uid: null,
        journal_id: null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO business_expenses (
            id, business_id, legal_entity_id, branch_id, expense_date, category_code,
            title, payee_name, payment_method, subtotal_minor, tax_minor, total_minor,
            tax_ty_cd, approval_status, approval_id, submitted_by_uid, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          expense.id,
          expense.business_id,
          expense.legal_entity_id ?? null,
          expense.branch_id,
          expense.expense_date,
          expense.category_code,
          expense.title,
          expense.payee_name ?? null,
          expense.payment_method,
          expense.subtotal_minor,
          expense.tax_minor,
          expense.total_minor,
          expense.tax_ty_cd,
          expense.approval_status,
          approvalId,
          actorUid,
          nowIso,
          nowIso
        ),
        env.DB.prepare(
          `INSERT INTO approvals (
            id, business_id, branch_id, entity_type, entity_id, action_type, rule_id,
            summary, amount_minor, payload_json, requested_by_uid, requested_by_name,
            required_approvals, approvals_json, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          approvalId,
          businessId,
          branchId,
          'expense',
          expense.id,
          'EXPENSE_APPROVAL',
          null,
          `Expense: ${expense.title}`,
          expense.total_minor,
          JSON.stringify({ expense_id: expense.id, category_code: expense.category_code, total_minor: expense.total_minor }),
          actorUid,
          ctx.username,
          1,
          '[]',
          'PENDING',
          nowIso,
          nowIso
        ),
      ];

      const responsePayload = {
        ok: true,
        business_id: businessId,
        expense,
        approval_id: approvalId,
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'business_expenses',
            expense.id,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'EXPENSE_SUBMITTED',
        entityType: 'expense',
        entityId: expense.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          title: expense.title,
          total_minor: expense.total_minor,
          approval_id: approvalId,
        },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    // 6. Stock Adjustment Rule Hook Endpoint
    router.post('/api/v2/business/stock-adjustments', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const skuId = cleanText(body.sku_id, 64);
      const deltaUnits = Number(body.delta_units);
      if (!skuId || !Number.isFinite(deltaUnits) || deltaUnits === 0) {
        throw new GuardError(400, 'INVALID_ADJUSTMENT', 'sku_id and non-zero delta_units are required.');
      }

      const skuRow = await env.DB.prepare(
        'SELECT id, branch_id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1'
      )
        .bind(businessId, skuId)
        .first<{ id: string; branch_id: string }>();
      if (!skuRow) {
        throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found.');
      }

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      if (warehouseId !== 'default') {
        const whRow = await env.DB.prepare(
          'SELECT id, branch_id FROM warehouses WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, warehouseId)
          .first<{ id: string; branch_id: string }>();
        if (!whRow) {
          throw new GuardError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found.');
        }
        if (whRow.branch_id && whRow.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Warehouse belongs to a different branch.');
        }
      }

      const absUnits = Math.abs(deltaUnits);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const reason = cleanText(body.reason, 160) || 'Manual stock adjustment';

      const ruleRes = await enforceRules({
        db: env.DB,
        businessId,
        branchId,
        flow: 'stock_adjustment',
        asOfDate: nowIso.slice(0, 10),
        actorUid,
        actorName: ctx.username,
        actorRole: ctx.role,
        metrics: {
          stock_adjust_abs_units: absUnits,
          stock_adjust_delta_units: deltaUnits,
        },
        entityType: 'stock_adjustment',
        entityId: skuId,
        summary: `Stock adjustment ${deltaUnits > 0 ? '+' : ''}${deltaUnits} on ${skuId} (${reason})`,
        amountMinor: 0,
        payload: { sku_id: skuId, warehouse_id: warehouseId, delta_units: deltaUnits, reason },
        approvalId: cleanText(body.approval_id, 64),
      });

      if (!ruleRes.allowed) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: ruleRes.code || 'APPROVAL_REQUIRED',
              message: ruleRes.message || 'Stock adjustment requires approval.',
            },
            code: ruleRes.code,
            approval: ruleRes.approval || null,
            outcome: ruleRes.outcome,
          },
          ruleRes.status || 409
        );
      }

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `UPDATE vendor_stock_levels
           SET qty = MAX(0, qty + ?), rev = rev + 1, updated_at = ?
           WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
        ).bind(deltaUnits, nowIso, businessId, skuId, branchId, warehouseId),
      ];

      const responsePayload = {
        ok: true,
        business_id: businessId,
        sku_id: skuId,
        branch_id: branchId,
        warehouse_id: warehouseId,
        delta_units: deltaUnits,
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'vendor_stock_levels',
            `${skuId}:${branchId}:${warehouseId}`,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'STOCK_ADJUSTED',
        entityType: 'stock_adjustment',
        entityId: skuId,
        actorUid,
        actorRole: ctx.role,
        payload: { sku_id: skuId, warehouse_id: warehouseId, delta_units: deltaUnits, reason },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });
  },
};
