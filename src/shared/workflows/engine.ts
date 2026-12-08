import type { ApprovalRecord } from '../governance/approvals.ts';

export type WorkflowApproverType = 'ROLE' | 'USER' | 'ANY_CHECKER';
export type WorkflowInstanceStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type WorkflowVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export interface WorkflowDefinitionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  workflow_code: string;
  name: string;
  entity_type: string;
  action_type: string;
  description?: string | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: WorkflowVerificationStatus;
  active: number | boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface WorkflowStepRecord {
  id: string;
  workflow_id: string;
  business_id: string;
  step_no: number;
  step_name: string;
  approver_type: WorkflowApproverType;
  approver_role?: string | null;
  approver_uid?: string | null;
  required_approvals: number;
  escalate_after_days: number;
  escalate_to_role?: string | null;
  escalate_to_uid?: string | null;
  notify_on_escalate: number | boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkflowInstanceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  workflow_id: string;
  workflow_code: string;
  entity_type: string;
  entity_id: string;
  action_type: string;
  summary: string;
  amount_minor: number;
  payload_json: string;
  current_step_no: number;
  total_steps: number;
  current_approval_id?: string | null;
  status: WorkflowInstanceStatus;
  requested_by_uid: string;
  requested_by_name?: string | null;
  step_started_at: string;
  escalation_due_at?: string | null;
  escalated_count: number;
  completed_at?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface WorkflowStepEventRecord {
  id: string;
  business_id: string;
  instance_id: string;
  step_no: number;
  event_type:
    | 'STARTED'
    | 'STEP_APPROVED'
    | 'STEP_REJECTED'
    | 'STEP_ADVANCED'
    | 'ESCALATED'
    | 'COMPLETED'
    | 'CANCELLED';
  approval_id?: string | null;
  actor_uid: string;
  actor_role?: string | null;
  assigned_to_role?: string | null;
  assigned_to_uid?: string | null;
  note?: string | null;
  created_at: string;
}

export class WorkflowEngineError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'WorkflowEngineError';
    this.code = code;
    this.status = status;
  }
}

export function computeEscalationDueAt(startedAtIso: string, escalateAfterDays: number): string | null {
  const days = Math.trunc(Number(escalateAfterDays || 0));
  if (!Number.isFinite(days) || days <= 0) return null;
  const startMs = Date.parse(startedAtIso);
  if (!Number.isFinite(startMs)) return null;
  return new Date(startMs + days * 86_400_000).toISOString();
}

export function resolveEffectiveWorkflowDefinition(
  definitions: readonly WorkflowDefinitionRecord[],
  opts: {
    branchId: string;
    entityType: string;
    actionType?: string | null;
    workflowCode?: string | null;
    asOfDate: string;
  }
): WorkflowDefinitionRecord | null {
  const asOf = opts.asOfDate.slice(0, 10);
  const candidates = definitions.filter((def) => {
    if (!(def.active === true || def.active === 1)) return false;
    if (opts.workflowCode && def.workflow_code !== opts.workflowCode) return false;
    if (def.entity_type !== opts.entityType) return false;
    if (opts.actionType && def.action_type !== opts.actionType) return false;
    if (def.branch_id !== '*' && def.branch_id !== opts.branchId) return false;
    if (def.effective_from > asOf) return false;
    if (def.effective_to && def.effective_to < asOf) return false;
    return true;
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const aSpec = a.branch_id === '*' ? 0 : 1;
    const bSpec = b.branch_id === '*' ? 0 : 1;
    if (aSpec !== bSpec) return bSpec - aSpec;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

export function assertWorkflowStepActorEligible(opts: {
  approval: ApprovalRecord;
  actorUid: string;
  actorRole: string;
}): void {
  const { approval, actorUid, actorRole } = opts;
  const normalizedActorRole = (actorRole || '').trim().toLowerCase();

  // Admin or owner can intervene only if escalated or explicitly assigned, OR owner overrides except maker-checker self-approval guard is always enforced in validateAndApplyApprovalDecision.
  const assignedUid = approval.assigned_uid?.trim() || null;
  const assignedRole = approval.assigned_role?.trim().toLowerCase() || null;

  if (assignedUid && assignedUid !== actorUid && normalizedActorRole !== 'admin') {
    throw new WorkflowEngineError(
      'WORKFLOW_APPROVER_MISMATCH',
      `This workflow step is assigned to user '${assignedUid}'.`,
      403
    );
  }
  if (
    !assignedUid &&
    assignedRole &&
    assignedRole !== normalizedActorRole &&
    normalizedActorRole !== 'admin' &&
    !(normalizedActorRole === 'owner' && assignedRole !== 'admin')
  ) {
    throw new WorkflowEngineError(
      'WORKFLOW_ROLE_MISMATCH',
      `This workflow step requires role '${assignedRole}' (current role: '${normalizedActorRole}').`,
      403
    );
  }
}

export function computeStepEscalationTransition(opts: {
  instance: WorkflowInstanceRecord;
  step: WorkflowStepRecord;
  approval: ApprovalRecord;
  nowIso: string;
}): {
  shouldEscalate: boolean;
  nextAssignedRole: string | null;
  nextAssignedUid: string | null;
  nextEscalationLevel: number;
  nextEscalationDueAt: string | null;
  reasonNote: string;
} {
  if (opts.instance.status !== 'PENDING' || opts.approval.status !== 'PENDING') {
    return {
      shouldEscalate: false,
      nextAssignedRole: opts.approval.assigned_role ?? null,
      nextAssignedUid: opts.approval.assigned_uid ?? null,
      nextEscalationLevel: Number(opts.approval.escalation_level || 0),
      nextEscalationDueAt: null,
      reasonNote: 'Not pending.',
    };
  }
  const dueAt = opts.approval.escalation_due_at || opts.instance.escalation_due_at;
  if (!dueAt || dueAt > opts.nowIso) {
    return {
      shouldEscalate: false,
      nextAssignedRole: opts.approval.assigned_role ?? null,
      nextAssignedUid: opts.approval.assigned_uid ?? null,
      nextEscalationLevel: Number(opts.approval.escalation_level || 0),
      nextEscalationDueAt: dueAt || null,
      reasonNote: 'Not yet due for escalation.',
    };
  }

  const nextLevel = Number(opts.approval.escalation_level || 0) + 1;
  const targetRole = opts.step.escalate_to_role || 'owner';
  const targetUid = opts.step.escalate_to_uid || null;
  const nextDue = computeEscalationDueAt(opts.nowIso, Math.max(1, opts.step.escalate_after_days || 1));

  return {
    shouldEscalate: true,
    nextAssignedRole: targetRole,
    nextAssignedUid: targetUid,
    nextEscalationLevel: nextLevel,
    nextEscalationDueAt: nextDue,
    reasonNote: `Escalated after ${opts.step.escalate_after_days} day(s) SLA to ${
      targetUid ? `user ${targetUid}` : `role ${targetRole}`
    }.`,
  };
}
