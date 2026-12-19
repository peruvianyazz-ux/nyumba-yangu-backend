import {
  WorkflowEngineError,
  type WorkflowApproverType,
  type WorkflowDefinitionRecord,
  type WorkflowInstanceRecord,
  type WorkflowStepEventRecord,
  type WorkflowStepRecord,
} from '../../../src/shared/workflows/engine.ts';
import { GuardError, jsonResponse, requireBusiness, requirePermission } from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  extractIdempotencyKey,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';
import {
  ensureDefaultWorkflowsSeeded,
  escalateDueWorkflowsD1,
  startWorkflowInstanceD1,
} from './service.ts';

const VALID_APPROVER_TYPES = new Set<WorkflowApproverType>(['ROLE', 'USER', 'ANY_CHECKER']);

export const workflowsModule: WorkerModule = {
  name: 'workflows',
  register(router) {
    router.get('/api/v2/workflows/definitions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      await ensureDefaultWorkflowsSeeded(env.DB, businessId, effectiveActorUid(ctx));

      const [defsRes, stepsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM workflow_definitions
           WHERE business_id = ?
           ORDER BY active DESC, effective_from DESC, created_at DESC
           LIMIT 50`
        )
          .bind(businessId)
          .all<WorkflowDefinitionRecord>(),
        env.DB.prepare(
          `SELECT * FROM workflow_steps
           WHERE business_id = ?
           ORDER BY workflow_id ASC, step_no ASC
           LIMIT 200`
        )
          .bind(businessId)
          .all<WorkflowStepRecord>(),
      ]);

      const stepsByWf = new Map<string, WorkflowStepRecord[]>();
      for (const s of stepsRes.results || []) {
        const list = stepsByWf.get(s.workflow_id) || [];
        list.push(s);
        stepsByWf.set(s.workflow_id, list);
      }

      const definitions = (defsRes.results || []).map((d) => ({
        ...d,
        steps: stepsByWf.get(d.id) || [],
      }));

      return jsonResponse({
        ok: true,
        business_id: businessId,
        definitions,
      });
    });

    router.post('/api/v2/workflows/definitions', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const clientIdempotencyKey = requireIdempotencyKey(request, body);

      const workflowCode = cleanText(body.workflow_code, 64)?.toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
      const name = cleanText(body.name, 140);
      const entityType = cleanText(body.entity_type, 64);
      const actionType = cleanText(body.action_type, 64) || 'WORKFLOW_APPROVAL';
      if (!workflowCode || !name || !entityType) {
        throw new GuardError(
          400,
          'MISSING_FIELDS',
          'workflow_code, name, and entity_type are required.'
        );
      }

      const rawSteps = Array.isArray(body.steps) ? body.steps : [];
      if (rawSteps.length === 0 || rawSteps.length > 10) {
        throw new GuardError(
          400,
          'INVALID_STEPS',
          'Provide between 1 and 10 ordered workflow steps.'
        );
      }

      const branchId = cleanText(body.branch_id, 48) || '*';
      if (branchId !== '*') resolveBranchId(ctx, branchId);
      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new GuardError(400, 'INVALID_DATE', 'effective_from must be YYYY-MM-DD.');
      }
      if (effectiveTo && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveTo)) {
        throw new GuardError(400, 'INVALID_DATE', 'effective_to must be YYYY-MM-DD.');
      }

      const idempotencyKey = `${branchId}:workflows:definitions:${clientIdempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const workflowId = cleanText(body.id, 64) || nextId('wf');
      const existingWorkflow = await env.DB.prepare(
        'SELECT business_id, workflow_code FROM workflow_definitions WHERE id = ? LIMIT 1'
      ).bind(workflowId).first<{ business_id: string; workflow_code: string }>();
      if (existingWorkflow && existingWorkflow.business_id !== businessId) {
        throw new GuardError(409, 'WORKFLOW_ID_CONFLICT', 'Workflow ID already belongs to another business.');
      }
      if (existingWorkflow && existingWorkflow.workflow_code !== workflowCode) {
        throw new GuardError(409, 'WORKFLOW_IDENTITY_CONFLICT', 'Workflow ID is already assigned to a different workflow code.');
      }
      const workflowCodeConflict = await env.DB.prepare(
        'SELECT id FROM workflow_definitions WHERE business_id = ? AND workflow_code = ? AND effective_from = ? LIMIT 1'
      ).bind(businessId, workflowCode, effectiveFrom).first<{ id: string }>();
      if (workflowCodeConflict && workflowCodeConflict.id !== workflowId) {
        throw new GuardError(409, 'WORKFLOW_CODE_CONFLICT', 'Workflow code already exists for this business and effective date.');
      }
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === false || body.active === 0 ? 0 : 1;

      const parsedSteps: WorkflowStepRecord[] = rawSteps.map((raw, idx) => {
        const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const stepNo = Math.max(1, Math.trunc(Number(s.step_no || idx + 1)));
        const stepName = cleanText(s.step_name, 120) || `Step ${stepNo}`;
        const appTypeRaw = String(s.approver_type || 'ROLE').trim().toUpperCase() as WorkflowApproverType;
        if (!VALID_APPROVER_TYPES.has(appTypeRaw)) {
          throw new GuardError(
            400,
            'INVALID_APPROVER_TYPE',
            'approver_type must be ROLE, USER, or ANY_CHECKER.'
          );
        }
        const approverRole = cleanText(s.approver_role, 32)?.toLowerCase() || null;
        const approverUid = cleanText(s.approver_uid, 64) || null;
        if (appTypeRaw === 'ROLE' && !approverRole) {
          throw new GuardError(400, 'MISSING_APPROVER_ROLE', `Step ${stepNo} requires approver_role.`);
        }
        if (appTypeRaw === 'USER' && !approverUid) {
          throw new GuardError(400, 'MISSING_APPROVER_UID', `Step ${stepNo} requires approver_uid.`);
        }

        return {
          id: cleanText(s.id, 64) || nextId('wfs'),
          workflow_id: workflowId,
          business_id: businessId,
          step_no: stepNo,
          step_name: stepName,
          approver_type: appTypeRaw,
          approver_role: approverRole,
          approver_uid: approverUid,
          required_approvals: Math.max(1, Math.min(5, Math.trunc(Number(s.required_approvals || 1)))),
          escalate_after_days: Math.max(0, Math.min(90, Math.trunc(Number(s.escalate_after_days ?? 3)))),
          escalate_to_role: cleanText(s.escalate_to_role, 32)?.toLowerCase() || 'owner',
          escalate_to_uid: cleanText(s.escalate_to_uid, 64) || null,
          notify_on_escalate: s.notify_on_escalate === false || s.notify_on_escalate === 0 ? 0 : 1,
          created_at: nowIso,
          updated_at: nowIso,
        };
      });

      const seenStepNumbers = new Set<number>();
      for (const step of parsedSteps) {
        if (seenStepNumbers.has(step.step_no)) {
          throw new GuardError(400, 'DUPLICATE_STEP_NUMBER', 'Workflow step numbers must be unique.');
        }
        seenStepNumbers.add(step.step_no);
      }
      const stepIds = [...new Set(parsedSteps.map((step) => step.id))];
      const stepIdClause = stepIds.map(() => '?').join(', ');
      const existingStepsRes = await env.DB.prepare(
        `SELECT id, business_id, workflow_id FROM workflow_steps
         WHERE business_id = ? AND id IN (${stepIdClause})
         UNION ALL
         SELECT id, business_id, workflow_id FROM workflow_steps
         WHERE business_id != ? AND id IN (${stepIdClause})`
      )
        .bind(businessId, ...stepIds, businessId, ...stepIds)
        .all<{ id: string; business_id: string; workflow_id: string }>();
      const existingStepsById = new Map(
        (existingStepsRes.results || []).map((step) => [step.id, step])
      );
      for (const step of parsedSteps) {
        const existingStep = existingStepsById.get(step.id);
        if (existingStep && (existingStep.business_id !== businessId || existingStep.workflow_id !== workflowId)) {
          throw new GuardError(409, 'WORKFLOW_STEP_ID_CONFLICT', 'Workflow step ID already belongs to another workflow or business.');
        }
      }

      const defRecord: WorkflowDefinitionRecord = {
        id: workflowId,
        business_id: businessId,
        branch_id: branchId,
        workflow_code: workflowCode,
        name,
        entity_type: entityType,
        action_type: actionType,
        description: cleanText(body.description, 240),
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        active,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO workflow_definitions (
            id, business_id, branch_id, workflow_code, name, entity_type, action_type,
            description, effective_from, effective_to, verification_status, active,
            created_by, idempotency_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            name = excluded.name,
            entity_type = excluded.entity_type,
            action_type = excluded.action_type,
            description = excluded.description,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            updated_at = excluded.updated_at
          WHERE workflow_definitions.business_id = excluded.business_id`
        ).bind(
          defRecord.id,
          defRecord.business_id,
          defRecord.branch_id,
          defRecord.workflow_code,
          defRecord.name,
          defRecord.entity_type,
          defRecord.action_type,
          defRecord.description ?? null,
          defRecord.effective_from,
          defRecord.effective_to ?? null,
          defRecord.verification_status,
          active,
          actorUid,
          idempotencyKey,
          nowIso,
          nowIso
        ),
        env.DB.prepare('DELETE FROM workflow_steps WHERE business_id = ? AND workflow_id = ?').bind(
          businessId,
          workflowId
        ),
      ];

      for (const s of parsedSteps) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO workflow_steps (
              id, workflow_id, business_id, step_no, step_name, approver_type,
              approver_role, approver_uid, required_approvals, escalate_after_days,
              escalate_to_role, escalate_to_uid, notify_on_escalate, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            s.id,
            s.workflow_id,
            s.business_id,
            s.step_no,
            s.step_name,
            s.approver_type,
            s.approver_role ?? null,
            s.approver_uid ?? null,
            s.required_approvals,
            s.escalate_after_days,
            s.escalate_to_role ?? null,
            s.escalate_to_uid ?? null,
            s.notify_on_escalate ? 1 : 0,
            nowIso,
            nowIso
          )
        );
      }

      const responsePayload = {
        ok: true,
        business_id: businessId,
        definition: { ...defRecord, steps: parsedSteps },
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'workflow_definitions',
          defRecord.id,
          responsePayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        eventType: 'WORKFLOW_DEFINITION_SAVED',
        entityType: 'workflow_definition',
        entityId: defRecord.id,
        actorUid,
        actorRole: ctx.role,
        payload: { workflow_code: workflowCode, step_count: parsedSteps.length },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    router.get('/api/v2/workflows/instances', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const statusFilter = cleanText(url.searchParams.get('status'), 24)?.toUpperCase() || '';

      const instRes =
        statusFilter && ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(statusFilter)
          ? await env.DB.prepare(
              `SELECT * FROM workflow_instances
               WHERE business_id = ? AND status = ?
               ORDER BY created_at DESC
               LIMIT 50`
            )
              .bind(businessId, statusFilter)
              .all<WorkflowInstanceRecord>()
          : await env.DB.prepare(
              `SELECT * FROM workflow_instances
               WHERE business_id = ?
               ORDER BY CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END, created_at DESC
               LIMIT 50`
            )
              .bind(businessId)
              .all<WorkflowInstanceRecord>();

      const instances = instRes.results || [];
      const eventsRes = await env.DB.prepare(
        `SELECT * FROM workflow_step_events
         WHERE business_id = ?
         ORDER BY created_at DESC
         LIMIT 100`
      )
        .bind(businessId)
        .all<WorkflowStepEventRecord>();

      const eventsByInst = new Map<string, WorkflowStepEventRecord[]>();
      for (const ev of eventsRes.results || []) {
        const arr = eventsByInst.get(ev.instance_id) || [];
        arr.push(ev);
        eventsByInst.set(ev.instance_id, arr);
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        instances: instances.map((inst) => ({
          ...inst,
          events: (eventsByInst.get(inst.id) || []).slice().reverse(),
        })),
      });
    });

    router.post('/api/v2/workflows/instances', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = `${branchId}:workflows:instances:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const entityType = cleanText(body.entity_type, 64);
      const entityId = cleanText(body.entity_id, 64) || nextId('ent');
      const actionType = cleanText(body.action_type, 64) || 'WORKFLOW_APPROVAL';
      const summary = cleanText(body.summary, 200);
      if (!entityType || !summary) {
        throw new GuardError(400, 'MISSING_FIELDS', 'entity_type and summary are required.');
      }

      const nowIso = cleanText(body.now_iso, 40) || new Date().toISOString();
      const started = await startWorkflowInstanceD1({
        db: env.DB,
        businessId,
        branchId,
        entityType,
        entityId,
        actionType,
        workflowCode: cleanText(body.workflow_code, 64),
        summary,
        amountMinor: Math.max(0, Math.round(Number(body.amount_minor || 0))),
        payload:
          body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
            ? (body.payload as Record<string, unknown>)
            : undefined,
        actorUid: effectiveActorUid(ctx),
        actorName: ctx.username,
        actorRole: ctx.role,
        idempotencyKey,
        nowIso,
        requireConfigured: true,
      }).catch((err) => {
        if (err instanceof WorkflowEngineError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      });

      const responsePayload = {
        ok: true,
        business_id: businessId,
        instance: started!.instance,
        approval: started!.approval,
        step: started!.step,
      };
      await env.DB.prepare(
        `INSERT INTO sync_idempotency (
          business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
        ) VALUES (?, ?, 'workflow_instances', ?, 'applied', ?, ?, ?)
        ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
          result_json = excluded.result_json, expires_at = excluded.expires_at`
      )
        .bind(
          businessId,
          idempotencyKey,
          started!.instance.id,
          JSON.stringify(responsePayload),
          nowIso,
          Math.floor(Date.now() / 1000) + 86_400
        )
        .run();

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/workflows/escalate-due', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'purchases.approve');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = extractIdempotencyKey(request, body);
      const idempotencyKey = rawIdempotencyKey
        ? `${businessId}:workflows:escalate-due:${rawIdempotencyKey}`
        : '';
      if (idempotencyKey) {
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const nowIso = cleanText(body.as_of_iso, 40) || new Date().toISOString();
      const result = await escalateDueWorkflowsD1({
        db: env.DB,
        businessId,
        actorUid: effectiveActorUid(ctx),
        actorRole: ctx.role,
        nowIso,
        limit: Number(body.limit || 25),
      });

      const responsePayload = {
        ok: true,
        business_id: businessId,
        as_of_iso: nowIso,
        ...result,
      };

      if (idempotencyKey) {
        await buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'workflow_instances',
          `esc_${nowIso.slice(0, 10)}`,
          responsePayload,
          nowIso
        ).run();
      }

      return jsonResponse(responsePayload);
    });
  },
};
