import type { ApprovalRecord, ApprovalStatus } from '../../../src/shared/governance/approvals.ts';
import {
  computeEscalationDueAt,
  computeStepEscalationTransition,
  resolveEffectiveWorkflowDefinition,
  WorkflowEngineError,
  type WorkflowDefinitionRecord,
  type WorkflowInstanceRecord,
  type WorkflowStepRecord,
} from '../../../src/shared/workflows/engine.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import {
  nextId,
  runBatches,
  type D1Statement,
} from '../_shared/operationsCommon.ts';

export async function ensureDefaultWorkflowsSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid = 'system'
): Promise<void> {
  const existing = await db
    .prepare('SELECT id FROM workflow_definitions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  if (existing) return;

  const nowIso = new Date().toISOString();
  const wfFrInvId = `wf_frinv_${businessId}`;
  const wfVaultId = `wf_vault_${businessId}`;
  const stmts: D1Statement[] = [
    db
      .prepare(
        `INSERT OR IGNORE INTO workflow_definitions (
          id, business_id, branch_id, workflow_code, name, entity_type, action_type,
          description, effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', 'FRANCHISE_INVOICE_RELEASE', 'Franchise Royalty Invoice Release (2-Step)',
                  'franchise_royalty_invoice', 'FRANCHISE_INVOICE_ISSUE',
                  'Editable table-driven workflow: Accountant review then Owner release with multi-day escalation.',
                  '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
      )
      .bind(wfFrInvId, businessId, actorUid, nowIso, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO workflow_steps (
          id, workflow_id, business_id, step_no, step_name, approver_type, approver_role,
          required_approvals, escalate_after_days, escalate_to_role, notify_on_escalate, created_at, updated_at
        ) VALUES (?, ?, ?, 1, 'Finance Review (Royalty Calculation)', 'ROLE', 'accountant', 1, 3, 'manager', 1, ?, ?)`
      )
      .bind(`wfs_frinv_1_${businessId}`, wfFrInvId, businessId, nowIso, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO workflow_steps (
          id, workflow_id, business_id, step_no, step_name, approver_type, approver_role,
          required_approvals, escalate_after_days, escalate_to_role, notify_on_escalate, created_at, updated_at
        ) VALUES (?, ?, ?, 2, 'Franchisor Executive Sign-Off', 'ROLE', 'owner', 1, 5, 'admin', 1, ?, ?)`
      )
      .bind(`wfs_frinv_2_${businessId}`, wfFrInvId, businessId, nowIso, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO workflow_definitions (
          id, business_id, branch_id, workflow_code, name, entity_type, action_type,
          description, effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', 'CONTRACT_RENEWAL_APPROVAL', 'Contract & Lease Renewal Sign-Off',
                  'vault_document', 'CONTRACT_RENEWAL',
                  'Editable table-driven workflow for contract renewals or compliance filings.',
                  '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
      )
      .bind(wfVaultId, businessId, actorUid, nowIso, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO workflow_steps (
          id, workflow_id, business_id, step_no, step_name, approver_type, approver_role,
          required_approvals, escalate_after_days, escalate_to_role, notify_on_escalate, created_at, updated_at
        ) VALUES (?, ?, ?, 1, 'Operations Manager Review', 'ROLE', 'manager', 1, 2, 'owner', 1, ?, ?)`
      )
      .bind(`wfs_vault_1_${businessId}`, wfVaultId, businessId, nowIso, nowIso),
  ];
  await runBatches(db, stmts);
}

export async function startWorkflowInstanceD1(opts: {
  db: Env['DB'];
  businessId: string;
  branchId: string;
  entityType: string;
  entityId: string;
  actionType: string;
  workflowCode?: string | null;
  summary: string;
  amountMinor: number;
  payload?: Record<string, unknown>;
  actorUid: string;
  actorName?: string | null;
  actorRole?: string | null;
  idempotencyKey: string;
  nowIso?: string;
  requireConfigured?: boolean;
}): Promise<{
  instance: WorkflowInstanceRecord;
  approval: ApprovalRecord;
  step: WorkflowStepRecord;
} | null> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const asOfDate = nowIso.slice(0, 10);
  await ensureDefaultWorkflowsSeeded(opts.db, opts.businessId, opts.actorUid);

  const existingByIdem = await opts.db
    .prepare(
      'SELECT * FROM workflow_instances WHERE business_id = ? AND idempotency_key = ? LIMIT 1'
    )
    .bind(opts.businessId, opts.idempotencyKey)
    .first<WorkflowInstanceRecord>();

  if (existingByIdem) {
    const [existingApr, existingStep] = await Promise.all([
      existingByIdem.current_approval_id
        ? opts.db
            .prepare('SELECT * FROM approvals WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(opts.businessId, existingByIdem.current_approval_id)
            .first<ApprovalRecord>()
        : Promise.resolve(null),
      opts.db
        .prepare(
          'SELECT * FROM workflow_steps WHERE business_id = ? AND workflow_id = ? AND step_no = ? LIMIT 1'
        )
        .bind(opts.businessId, existingByIdem.workflow_id, existingByIdem.current_step_no)
        .first<WorkflowStepRecord>(),
    ]);
    if (existingApr && existingStep) {
      return { instance: existingByIdem, approval: existingApr, step: existingStep };
    }
  }

  const defsRes = await opts.db
    .prepare(
      `SELECT * FROM workflow_definitions
       WHERE business_id = ? AND active = 1
       ORDER BY effective_from DESC
       LIMIT 60`
    )
    .bind(opts.businessId)
    .all<WorkflowDefinitionRecord>();

  const matchedDef = resolveEffectiveWorkflowDefinition(defsRes.results || [], {
    branchId: opts.branchId,
    entityType: opts.entityType,
    actionType: opts.actionType,
    workflowCode: opts.workflowCode,
    asOfDate,
  });

  if (!matchedDef) {
    if (opts.requireConfigured) {
      throw new WorkflowEngineError(
        'WORKFLOW_NOT_FOUND',
        `No active effective-dated workflow found for ${opts.entityType}/${opts.actionType}.`,
        404
      );
    }
    return null;
  }

  const stepsRes = await opts.db
    .prepare(
      `SELECT * FROM workflow_steps
       WHERE business_id = ? AND workflow_id = ?
       ORDER BY step_no ASC
       LIMIT 20`
    )
    .bind(opts.businessId, matchedDef.id)
    .all<WorkflowStepRecord>();
  const steps = stepsRes.results || [];
  if (steps.length === 0) {
    throw new WorkflowEngineError(
      'WORKFLOW_NO_STEPS',
      `Workflow '${matchedDef.workflow_code}' has no configured steps.`,
      400
    );
  }

  const firstStep = steps[0];
  const instanceId = nextId('wfi');
  const approvalId = nextId('apr');
  const escalationDueAt = computeEscalationDueAt(nowIso, firstStep.escalate_after_days);
  const payloadJson = JSON.stringify({
    ...(opts.payload || {}),
    workflow_id: matchedDef.id,
    workflow_code: matchedDef.workflow_code,
    step_no: firstStep.step_no,
    step_name: firstStep.step_name,
    total_steps: steps.length,
  });

  const instance: WorkflowInstanceRecord = {
    id: instanceId,
    business_id: opts.businessId,
    branch_id: opts.branchId,
    workflow_id: matchedDef.id,
    workflow_code: matchedDef.workflow_code,
    entity_type: opts.entityType,
    entity_id: opts.entityId,
    action_type: opts.actionType,
    summary: opts.summary,
    amount_minor: Math.max(0, Math.round(Number(opts.amountMinor || 0))),
    payload_json: payloadJson,
    current_step_no: firstStep.step_no,
    total_steps: steps.length,
    current_approval_id: approvalId,
    status: 'PENDING',
    requested_by_uid: opts.actorUid,
    requested_by_name: opts.actorName ?? null,
    step_started_at: nowIso,
    escalation_due_at: escalationDueAt,
    escalated_count: 0,
    completed_at: null,
    idempotency_key: opts.idempotencyKey,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const approval: ApprovalRecord = {
    id: approvalId,
    business_id: opts.businessId,
    branch_id: opts.branchId,
    entity_type: opts.entityType,
    entity_id: opts.entityId,
    action_type: opts.actionType,
    rule_id: matchedDef.id,
    summary: `[Step ${firstStep.step_no}/${steps.length}: ${firstStep.step_name}] ${opts.summary}`,
    amount_minor: instance.amount_minor,
    payload_json: payloadJson,
    requested_by_uid: opts.actorUid,
    requested_by_name: opts.actorName ?? null,
    required_approvals: Math.max(1, Number(firstStep.required_approvals || 1)),
    approvals_json: '[]',
    status: 'PENDING',
    decided_by_uid: null,
    decided_at: null,
    decision_note: null,
    workflow_instance_id: instance.id,
    workflow_step_no: firstStep.step_no,
    assigned_role: firstStep.approver_role ?? null,
    assigned_uid: firstStep.approver_uid ?? null,
    escalation_due_at: escalationDueAt,
    escalated_at: null,
    escalation_level: 0,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const stmts: D1Statement[] = [
    opts.db
      .prepare(
        `INSERT INTO workflow_instances (
          id, business_id, branch_id, workflow_id, workflow_code, entity_type, entity_id,
          action_type, summary, amount_minor, payload_json, current_step_no, total_steps,
          current_approval_id, status, requested_by_uid, requested_by_name, step_started_at,
          escalation_due_at, escalated_count, completed_at, idempotency_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, 0, NULL, ?, ?, ?)`
      )
      .bind(
        instance.id,
        instance.business_id,
        instance.branch_id,
        instance.workflow_id,
        instance.workflow_code,
        instance.entity_type,
        instance.entity_id,
        instance.action_type,
        instance.summary,
        instance.amount_minor,
        instance.payload_json,
        instance.current_step_no,
        instance.total_steps,
        approval.id,
        instance.requested_by_uid,
        instance.requested_by_name ?? null,
        instance.step_started_at,
        instance.escalation_due_at ?? null,
        instance.idempotency_key,
        nowIso,
        nowIso
      ),
    opts.db
      .prepare(
        `INSERT INTO approvals (
          id, business_id, branch_id, entity_type, entity_id, action_type, rule_id,
          summary, amount_minor, payload_json, requested_by_uid, requested_by_name,
          required_approvals, approvals_json, status,
          workflow_instance_id, workflow_step_no, assigned_role, assigned_uid,
          escalation_due_at, escalated_at, escalation_level, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'PENDING', ?, ?, ?, ?, ?, NULL, 0, ?, ?)`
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
        instance.id,
        firstStep.step_no,
        firstStep.approver_role ?? null,
        firstStep.approver_uid ?? null,
        escalationDueAt,
        nowIso,
        nowIso
      ),
    opts.db
      .prepare(
        `INSERT INTO workflow_step_events (
          id, business_id, instance_id, step_no, event_type, approval_id,
          actor_uid, actor_role, assigned_to_role, assigned_to_uid, note, created_at
        ) VALUES (?, ?, ?, ?, 'STARTED', ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        nextId('wfe'),
        opts.businessId,
        instance.id,
        firstStep.step_no,
        approval.id,
        opts.actorUid,
        opts.actorRole ?? null,
        firstStep.approver_role ?? null,
        firstStep.approver_uid ?? null,
        `Workflow '${matchedDef.name}' started at Step ${firstStep.step_no}/${steps.length}`,
        nowIso
      ),
  ];

  await runBatches(opts.db, stmts);
  await appendAuditEventD1(opts.db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    eventType: 'WORKFLOW_STARTED',
    entityType: opts.entityType,
    entityId: opts.entityId,
    actorUid: opts.actorUid,
    actorRole: opts.actorRole,
    payload: {
      workflow_instance_id: instance.id,
      workflow_code: matchedDef.workflow_code,
      step_no: firstStep.step_no,
      approval_id: approval.id,
    },
    createdAt: nowIso,
  });

  return { instance, approval, step: firstStep };
}

export async function advanceWorkflowOnApprovalDecision(opts: {
  db: Env['DB'];
  businessId: string;
  approval: ApprovalRecord;
  nextApprovalStatus: ApprovalStatus;
  actorUid: string;
  actorRole?: string | null;
  note?: string | null;
  nowIso: string;
}): Promise<{
  handled: boolean;
  finalApproved: boolean;
  finalRejected: boolean;
  nextApproval: ApprovalRecord | null;
  instance: WorkflowInstanceRecord | null;
  statements: D1Statement[];
}> {
  const instanceId = opts.approval.workflow_instance_id;
  if (!instanceId || (opts.nextApprovalStatus !== 'APPROVED' && opts.nextApprovalStatus !== 'REJECTED')) {
    return {
      handled: false,
      finalApproved: opts.nextApprovalStatus === 'APPROVED',
      finalRejected: opts.nextApprovalStatus === 'REJECTED',
      nextApproval: null,
      instance: null,
      statements: [],
    };
  }

  const instance = await opts.db
    .prepare('SELECT * FROM workflow_instances WHERE business_id = ? AND id = ? LIMIT 1')
    .bind(opts.businessId, instanceId)
    .first<WorkflowInstanceRecord>();

  if (!instance || instance.status !== 'PENDING') {
    return {
      handled: false,
      finalApproved: opts.nextApprovalStatus === 'APPROVED',
      finalRejected: opts.nextApprovalStatus === 'REJECTED',
      nextApproval: null,
      instance: instance || null,
      statements: [],
    };
  }

  const stmts: D1Statement[] = [];
  const stepNo = Number(opts.approval.workflow_step_no || instance.current_step_no || 1);

  if (opts.nextApprovalStatus === 'REJECTED') {
    stmts.push(
      opts.db
        .prepare(
          `UPDATE workflow_instances
           SET status = 'REJECTED', completed_at = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        )
        .bind(opts.nowIso, opts.nowIso, opts.businessId, instance.id),
      opts.db
        .prepare(
          `INSERT INTO workflow_step_events (
            id, business_id, instance_id, step_no, event_type, approval_id,
            actor_uid, actor_role, note, created_at
          ) VALUES (?, ?, ?, ?, 'STEP_REJECTED', ?, ?, ?, ?, ?)`
        )
        .bind(
          nextId('wfe'),
          opts.businessId,
          instance.id,
          stepNo,
          opts.approval.id,
          opts.actorUid,
          opts.actorRole ?? null,
          opts.note ?? 'Step rejected',
          opts.nowIso
        )
    );
    if (instance.entity_type === 'franchise_royalty_invoice') {
      stmts.push(
        opts.db
          .prepare(
            `UPDATE franchise_royalty_invoices
             SET status = 'REJECTED', updated_at = ?
             WHERE business_id = ? AND id = ? AND status = 'PENDING_APPROVAL'`
          )
          .bind(opts.nowIso, opts.businessId, instance.entity_id)
      );
    }

    return {
      handled: true,
      finalApproved: false,
      finalRejected: true,
      nextApproval: null,
      instance: {
        ...instance,
        status: 'REJECTED',
        completed_at: opts.nowIso,
        updated_at: opts.nowIso,
      },
      statements: stmts,
    };
  }

  // Step approved: record step approval event and check for next step
  stmts.push(
    opts.db
      .prepare(
        `INSERT INTO workflow_step_events (
          id, business_id, instance_id, step_no, event_type, approval_id,
          actor_uid, actor_role, note, created_at
        ) VALUES (?, ?, ?, ?, 'STEP_APPROVED', ?, ?, ?, ?, ?)`
      )
      .bind(
        nextId('wfe'),
        opts.businessId,
        instance.id,
        stepNo,
        opts.approval.id,
        opts.actorUid,
        opts.actorRole ?? null,
        opts.note ?? `Step ${stepNo} approved`,
        opts.nowIso
      )
  );

  const nextStep = await opts.db
    .prepare(
      `SELECT * FROM workflow_steps
       WHERE business_id = ? AND workflow_id = ? AND step_no > ?
       ORDER BY step_no ASC
       LIMIT 1`
    )
    .bind(opts.businessId, instance.workflow_id, stepNo)
    .first<WorkflowStepRecord>();

  if (!nextStep) {
    stmts.push(
      opts.db
        .prepare(
          `UPDATE workflow_instances
           SET status = 'APPROVED', completed_at = ?, escalation_due_at = NULL, updated_at = ?
           WHERE business_id = ? AND id = ?`
        )
        .bind(opts.nowIso, opts.nowIso, opts.businessId, instance.id),
      opts.db
        .prepare(
          `INSERT INTO workflow_step_events (
            id, business_id, instance_id, step_no, event_type, approval_id,
            actor_uid, actor_role, note, created_at
          ) VALUES (?, ?, ?, ?, 'COMPLETED', ?, ?, ?, 'All workflow steps approved.', ?)`
        )
        .bind(
          nextId('wfe'),
          opts.businessId,
          instance.id,
          stepNo,
          opts.approval.id,
          opts.actorUid,
          opts.actorRole ?? null,
          opts.nowIso
        )
    );
    if (instance.entity_type === 'franchise_royalty_invoice') {
      stmts.push(
        opts.db
          .prepare(
            `UPDATE franchise_royalty_invoices
             SET status = 'APPROVED', updated_at = ?
             WHERE business_id = ? AND id = ? AND status = 'PENDING_APPROVAL'`
          )
          .bind(opts.nowIso, opts.businessId, instance.entity_id)
      );
    }

    return {
      handled: true,
      finalApproved: true,
      finalRejected: false,
      nextApproval: null,
      instance: {
        ...instance,
        status: 'APPROVED',
        completed_at: opts.nowIso,
        escalation_due_at: null,
        updated_at: opts.nowIso,
      },
      statements: stmts,
    };
  }

  // Advance to next step and create next Approval Inbox item
  const nextApprovalId = nextId('apr');
  const nextEscalationDue = computeEscalationDueAt(opts.nowIso, nextStep.escalate_after_days);
  const nextSummary = `[Step ${nextStep.step_no}/${instance.total_steps}: ${nextStep.step_name}] ${instance.summary}`;
  const nextApproval: ApprovalRecord = {
    id: nextApprovalId,
    business_id: opts.businessId,
    branch_id: instance.branch_id,
    entity_type: instance.entity_type,
    entity_id: instance.entity_id,
    action_type: instance.action_type,
    rule_id: instance.workflow_id,
    summary: nextSummary,
    amount_minor: instance.amount_minor,
    payload_json: instance.payload_json,
    requested_by_uid: instance.requested_by_uid,
    requested_by_name: instance.requested_by_name ?? null,
    required_approvals: Math.max(1, Number(nextStep.required_approvals || 1)),
    approvals_json: '[]',
    status: 'PENDING',
    decided_by_uid: null,
    decided_at: null,
    decision_note: null,
    workflow_instance_id: instance.id,
    workflow_step_no: nextStep.step_no,
    assigned_role: nextStep.approver_role ?? null,
    assigned_uid: nextStep.approver_uid ?? null,
    escalation_due_at: nextEscalationDue,
    escalated_at: null,
    escalation_level: 0,
    created_at: opts.nowIso,
    updated_at: opts.nowIso,
  };

  stmts.push(
    opts.db
      .prepare(
        `INSERT INTO approvals (
          id, business_id, branch_id, entity_type, entity_id, action_type, rule_id,
          summary, amount_minor, payload_json, requested_by_uid, requested_by_name,
          required_approvals, approvals_json, status,
          workflow_instance_id, workflow_step_no, assigned_role, assigned_uid,
          escalation_due_at, escalated_at, escalation_level, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'PENDING', ?, ?, ?, ?, ?, NULL, 0, ?, ?)`
      )
      .bind(
        nextApproval.id,
        nextApproval.business_id,
        nextApproval.branch_id,
        nextApproval.entity_type,
        nextApproval.entity_id,
        nextApproval.action_type,
        nextApproval.rule_id ?? null,
        nextApproval.summary,
        nextApproval.amount_minor,
        nextApproval.payload_json,
        nextApproval.requested_by_uid,
        nextApproval.requested_by_name ?? null,
        nextApproval.required_approvals,
        instance.id,
        nextStep.step_no,
        nextStep.approver_role ?? null,
        nextStep.approver_uid ?? null,
        nextEscalationDue,
        opts.nowIso,
        opts.nowIso
      ),
    opts.db
      .prepare(
        `UPDATE workflow_instances
         SET current_step_no = ?, current_approval_id = ?, step_started_at = ?,
             escalation_due_at = ?, updated_at = ?
         WHERE business_id = ? AND id = ?`
      )
      .bind(
        nextStep.step_no,
        nextApproval.id,
        opts.nowIso,
        nextEscalationDue,
        opts.nowIso,
        opts.businessId,
        instance.id
      ),
    opts.db
      .prepare(
        `INSERT INTO workflow_step_events (
          id, business_id, instance_id, step_no, event_type, approval_id,
          actor_uid, actor_role, assigned_to_role, assigned_to_uid, note, created_at
        ) VALUES (?, ?, ?, ?, 'STEP_ADVANCED', ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        nextId('wfe'),
        opts.businessId,
        instance.id,
        nextStep.step_no,
        nextApproval.id,
        opts.actorUid,
        opts.actorRole ?? null,
        nextStep.approver_role ?? null,
        nextStep.approver_uid ?? null,
        `Advanced to Step ${nextStep.step_no}/${instance.total_steps}: ${nextStep.step_name}`,
        opts.nowIso
      )
  );

  return {
    handled: true,
    finalApproved: false,
    finalRejected: false,
    nextApproval,
    instance: {
      ...instance,
      current_step_no: nextStep.step_no,
      current_approval_id: nextApproval.id,
      step_started_at: opts.nowIso,
      escalation_due_at: nextEscalationDue,
      updated_at: opts.nowIso,
    },
    statements: stmts,
  };
}

export async function escalateDueWorkflowsD1(opts: {
  db: Env['DB'];
  businessId?: string | null;
  actorUid: string;
  actorRole?: string | null;
  nowIso?: string;
  limit?: number;
}): Promise<{
  checked_count: number;
  escalated_count: number;
  escalated: Array<{
    instance_id: string;
    approval_id: string;
    step_no: number;
    assigned_role: string | null;
    assigned_uid: string | null;
    escalation_level: number;
  }>;
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const limit = Math.max(1, Math.min(25, Math.trunc(Number(opts.limit || 25))));

  const dueRes = opts.businessId
    ? await opts.db
        .prepare(
          `SELECT * FROM workflow_instances
           WHERE business_id = ?
             AND status = 'PENDING'
             AND escalation_due_at IS NOT NULL
             AND escalation_due_at <= ?
           ORDER BY escalation_due_at ASC
           LIMIT ?`
        )
        .bind(opts.businessId, nowIso, limit)
        .all<WorkflowInstanceRecord>()
    : await opts.db
        .prepare(
          `SELECT * FROM workflow_instances
           WHERE status = 'PENDING'
             AND escalation_due_at IS NOT NULL
             AND escalation_due_at <= ?
           ORDER BY escalation_due_at ASC
           LIMIT ?`
        )
        .bind(nowIso, limit)
        .all<WorkflowInstanceRecord>();

  const instances = (dueRes.results || []).filter((inst) => Boolean(inst.current_approval_id));
  const escalated: Array<{
    instance_id: string;
    approval_id: string;
    step_no: number;
    assigned_role: string | null;
    assigned_uid: string | null;
    escalation_level: number;
  }> = [];
  if (instances.length === 0) {
    return { checked_count: dueRes.results?.length || 0, escalated_count: 0, escalated };
  }

  // Load every referenced approval and workflow step in bounded set queries.
  // This replaces two D1 round-trips per workflow instance with two total reads.
  const approvalGroups = new Map<string, string[]>();
  const stepKeys = new Map<string, { businessId: string; workflowId: string; stepNo: number }>();
  for (const inst of instances) {
    const approvalIds = approvalGroups.get(inst.business_id) || [];
    if (!approvalIds.includes(inst.current_approval_id!)) approvalIds.push(inst.current_approval_id!);
    approvalGroups.set(inst.business_id, approvalIds);
    const key = JSON.stringify([inst.business_id, inst.workflow_id, inst.current_step_no]);
    stepKeys.set(key, {
      businessId: inst.business_id,
      workflowId: inst.workflow_id,
      stepNo: inst.current_step_no,
    });
  }

  const approvalClauses: string[] = [];
  const approvalBindings: string[] = [];
  for (const [businessId, ids] of approvalGroups) {
    approvalClauses.push(`(business_id = ? AND id IN (${ids.map(() => '?').join(', ')}))`);
    approvalBindings.push(businessId, ...ids);
  }
  const approvalRes = await opts.db
    .prepare(`SELECT * FROM approvals WHERE ${approvalClauses.join(' OR ')}`)
    .bind(...approvalBindings)
    .all<ApprovalRecord>();
  const approvalByKey = new Map(
    (approvalRes.results || []).map((approval) => [
      JSON.stringify([approval.business_id, approval.id]),
      approval,
    ])
  );

  const stepClauses: string[] = [];
  const stepBindings: Array<string | number> = [];
  for (const step of stepKeys.values()) {
    stepClauses.push('(business_id = ? AND workflow_id = ? AND step_no = ?)');
    stepBindings.push(step.businessId, step.workflowId, step.stepNo);
  }
  const stepRes = await opts.db
    .prepare(`SELECT * FROM workflow_steps WHERE ${stepClauses.join(' OR ')}`)
    .bind(...stepBindings)
    .all<WorkflowStepRecord>();
  const stepByKey = new Map(
    (stepRes.results || []).map((step) => [
      JSON.stringify([step.business_id, step.workflow_id, step.step_no]),
      step,
    ])
  );

  const writeStatements: D1Statement[] = [];
  const auditEvents: Array<{
    instance: WorkflowInstanceRecord;
    approval: ApprovalRecord;
    transition: ReturnType<typeof computeStepEscalationTransition>;
  }> = [];

  for (const inst of instances) {
    const approval = approvalByKey.get(JSON.stringify([inst.business_id, inst.current_approval_id]));
    const step = stepByKey.get(JSON.stringify([inst.business_id, inst.workflow_id, inst.current_step_no]));
    if (!approval || !step) continue;

    const transition = computeStepEscalationTransition({ instance: inst, step, approval, nowIso });
    if (!transition.shouldEscalate) continue;

    writeStatements.push(
      opts.db
        .prepare(
          `UPDATE approvals
           SET assigned_role = ?, assigned_uid = ?, escalation_level = ?,
               escalated_at = ?, escalation_due_at = ?,
               summary = CASE WHEN summary LIKE '[ESCALATED%' THEN summary ELSE '[ESCALATED L' || ? || '] ' || summary END,
               updated_at = ?
           WHERE business_id = ? AND id = ? AND status = 'PENDING'`
        )
        .bind(
          transition.nextAssignedRole, transition.nextAssignedUid, transition.nextEscalationLevel,
          nowIso, transition.nextEscalationDueAt, transition.nextEscalationLevel, nowIso,
          inst.business_id, approval.id
        ),
      opts.db
        .prepare(
          `UPDATE workflow_instances
           SET escalated_count = escalated_count + 1,
               escalation_due_at = ?,
               updated_at = ?
           WHERE business_id = ? AND id = ? AND status = 'PENDING'`
        )
        .bind(transition.nextEscalationDueAt, nowIso, inst.business_id, inst.id),
      opts.db
        .prepare(
          `INSERT INTO workflow_step_events (
            id, business_id, instance_id, step_no, event_type, approval_id,
            actor_uid, actor_role, assigned_to_role, assigned_to_uid, note, created_at
          ) VALUES (?, ?, ?, ?, 'ESCALATED', ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          nextId('wfe'), inst.business_id, inst.id, inst.current_step_no, approval.id,
          opts.actorUid, opts.actorRole ?? null, transition.nextAssignedRole,
          transition.nextAssignedUid, transition.reasonNote, nowIso
        )
    );
    auditEvents.push({ instance: inst, approval, transition });
  }

  // At most 25 instances × 3 statements = 75 statements, within D1 batch limits.
  if (writeStatements.length > 0) await runBatches(opts.db, writeStatements);

  for (const { instance: inst, approval, transition } of auditEvents) {
    await appendAuditEventD1(opts.db, {
      businessId: inst.business_id,
      branchId: inst.branch_id,
      eventType: 'WORKFLOW_ESCALATED',
      entityType: inst.entity_type,
      entityId: inst.entity_id,
      actorUid: opts.actorUid,
      actorRole: opts.actorRole,
      payload: {
        workflow_instance_id: inst.id,
        approval_id: approval.id,
        step_no: inst.current_step_no,
        escalation_level: transition.nextEscalationLevel,
        assigned_role: transition.nextAssignedRole,
        assigned_uid: transition.nextAssignedUid,
      },
      createdAt: nowIso,
    });

    escalated.push({
      instance_id: inst.id,
      approval_id: approval.id,
      step_no: inst.current_step_no,
      assigned_role: transition.nextAssignedRole,
      assigned_uid: transition.nextAssignedUid,
      escalation_level: transition.nextEscalationLevel,
    });
  }

  return {
    checked_count: dueRes.results?.length || 0,
    escalated_count: escalated.length,
    escalated,
  };
}): Promise<{
  checked_count: number;
  escalated_count: number;
  escalated: Array<{
    instance_id: string;
    approval_id: string;
    step_no: number;
    assigned_role: string | null;
    assigned_uid: string | null;
    escalation_level: number;
  }>;
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const limit = Math.max(1, Math.min(25, Math.trunc(Number(opts.limit || 25))));

  const dueRes = opts.businessId
    ? await opts.db
        .prepare(
          `SELECT * FROM workflow_instances
           WHERE business_id = ?
             AND status = 'PENDING'
             AND escalation_due_at IS NOT NULL
             AND escalation_due_at <= ?
           ORDER BY escalation_due_at ASC
           LIMIT ?`
        )
        .bind(opts.businessId, nowIso, limit)
        .all<WorkflowInstanceRecord>()
    : await opts.db
        .prepare(
          `SELECT * FROM workflow_instances
           WHERE status = 'PENDING'
             AND escalation_due_at IS NOT NULL
             AND escalation_due_at <= ?
           ORDER BY escalation_due_at ASC
           LIMIT ?`
        )
        .bind(nowIso, limit)
        .all<WorkflowInstanceRecord>();

  const instances = dueRes.results || [];
  const escalated: Array<{
    instance_id: string;
    approval_id: string;
    step_no: number;
    assigned_role: string | null;
    assigned_uid: string | null;
    escalation_level: number;
  }> = [];

  for (const inst of instances) {
    if (!inst.current_approval_id) continue;
    const [approval, step] = await Promise.all([
      opts.db
        .prepare('SELECT * FROM approvals WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(inst.business_id, inst.current_approval_id)
        .first<ApprovalRecord>(),
      opts.db
        .prepare(
          'SELECT * FROM workflow_steps WHERE business_id = ? AND workflow_id = ? AND step_no = ? LIMIT 1'
        )
        .bind(inst.business_id, inst.workflow_id, inst.current_step_no)
        .first<WorkflowStepRecord>(),
    ]);
    if (!approval || !step) continue;

    const transition = computeStepEscalationTransition({
      instance: inst,
      step,
      approval,
      nowIso,
    });
    if (!transition.shouldEscalate) continue;

    const stmts: D1Statement[] = [
      opts.db
        .prepare(
          `UPDATE approvals
           SET assigned_role = ?, assigned_uid = ?, escalation_level = ?,
               escalated_at = ?, escalation_due_at = ?,
               summary = CASE WHEN summary LIKE '[ESCALATED%' THEN summary ELSE '[ESCALATED L' || ? || '] ' || summary END,
               updated_at = ?
           WHERE business_id = ? AND id = ? AND status = 'PENDING'`
        )
        .bind(
          transition.nextAssignedRole,
          transition.nextAssignedUid,
          transition.nextEscalationLevel,
          nowIso,
          transition.nextEscalationDueAt,
          transition.nextEscalationLevel,
          nowIso,
          inst.business_id,
          approval.id
        ),
      opts.db
        .prepare(
          `UPDATE workflow_instances
           SET escalated_count = escalated_count + 1,
               escalation_due_at = ?,
               updated_at = ?
           WHERE business_id = ? AND id = ? AND status = 'PENDING'`
        )
        .bind(transition.nextEscalationDueAt, nowIso, inst.business_id, inst.id),
      opts.db
        .prepare(
          `INSERT INTO workflow_step_events (
            id, business_id, instance_id, step_no, event_type, approval_id,
            actor_uid, actor_role, assigned_to_role, assigned_to_uid, note, created_at
          ) VALUES (?, ?, ?, ?, 'ESCALATED', ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          nextId('wfe'),
          inst.business_id,
          inst.id,
          inst.current_step_no,
          approval.id,
          opts.actorUid,
          opts.actorRole ?? null,
          transition.nextAssignedRole,
          transition.nextAssignedUid,
          transition.reasonNote,
          nowIso
        ),
    ];

    await runBatches(opts.db, stmts);
    await appendAuditEventD1(opts.db, {
      businessId: inst.business_id,
      branchId: inst.branch_id,
      eventType: 'WORKFLOW_ESCALATED',
      entityType: inst.entity_type,
      entityId: inst.entity_id,
      actorUid: opts.actorUid,
      actorRole: opts.actorRole,
      payload: {
        workflow_instance_id: inst.id,
        approval_id: approval.id,
        step_no: inst.current_step_no,
        escalation_level: transition.nextEscalationLevel,
        assigned_role: transition.nextAssignedRole,
        assigned_uid: transition.nextAssignedUid,
      },
      createdAt: nowIso,
    });

    escalated.push({
      instance_id: inst.id,
      approval_id: approval.id,
      step_no: inst.current_step_no,
      assigned_role: transition.nextAssignedRole,
      assigned_uid: transition.nextAssignedUid,
      escalation_level: transition.nextEscalationLevel,
    });
  }

  return {
    checked_count: instances.length,
    escalated_count: escalated.length,
    escalated,
  };
}
