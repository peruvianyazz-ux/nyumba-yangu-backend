import {
  buildProjectBillingJournalInput,
  buildProjectCostJournalInput,
  buildProjectWipCloseJournalInput,
  computeProjectProfitability,
  type ProjectBillingType,
  type ProjectBudgetCategory,
  type ProjectBudgetLineRecord,
  type ProjectCostEntryRecord,
  type ProjectMilestoneRecord,
  type ProjectRecord,
} from '../../../src/shared/projects/projectEngine.ts';
import {
  readRuleAccountCode,
  readRuleBps,
} from '../../../src/shared/engineSwitches.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  assertEngineEnabled,
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  getEffectiveRule,
  issueSkuStockForOperation,
  loadOperationsRules,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  resolveLegalEntityId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';

function genProjCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

export const projectsModule: WorkerModule = {
  name: 'projects',
  register(router) {
    // 1. Rules (GET / POST)
    router.get('/api/v2/projects/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = branchScope === '__consolidated__' ? resolveBranchId(ctx, undefined) : branchScope;
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchId);
      const allRules = await loadOperationsRules(env.DB, businessId, 'PROJECTS');
      const rules = allRules.filter((rule) =>
        branchScope === '__consolidated__' || !rule.branch_id || rule.branch_id === branchScope
      );
      const asOf = todayIsoDate();
      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchScope,
        rules,
        effective: {
          project_overhead_rate_bps: readRuleBps(
            getEffectiveRule(rules, businessId, branchId, 'PROJECTS', 'PROJECT_OVERHEAD_RATE_BPS', asOf),
            0
          ),
          project_budget_alert_bps: readRuleBps(
            getEffectiveRule(rules, businessId, branchId, 'PROJECTS', 'PROJECT_BUDGET_ALERT_BPS', asOf),
            9000
          ),
          wip_account_code: readRuleAccountCode(
            getEffectiveRule(rules, businessId, branchId, 'PROJECTS', 'PROJECT_WIP_ACCOUNT_CODE', asOf),
            '1345'
          ),
          cogs_account_code: readRuleAccountCode(
            getEffectiveRule(rules, businessId, branchId, 'PROJECTS', 'PROJECT_COGS_ACCOUNT_CODE', asOf),
            '5010'
          ),
          revenue_account_code: readRuleAccountCode(
            getEffectiveRule(rules, businessId, branchId, 'PROJECTS', 'PROJECT_REVENUE_ACCOUNT_CODE', asOf),
            '4020'
          ),
        },
      });
    });

    router.post('/api/v2/projects/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const idempotencyKey = `${branchId}:projects:rules:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleCode = String(body.rule_code || '').trim().toUpperCase().slice(0, 64);
      if (!ruleCode) throw new GuardError(400, 'INVALID_RULE', 'rule_code is required.');
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const id = nextId('oer');
      const result = { ok: true, id, rule_code: ruleCode, verification_status: verStatus };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO operations_engine_rules (
              id, business_id, branch_id, domain, rule_code, rule_value_text,
              rule_value_bps, rule_value_minor, effective_from, effective_to,
              verification_status, description, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, 'PROJECTS', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, domain, rule_code, effective_from) DO UPDATE SET
              rule_value_text = excluded.rule_value_text,
              rule_value_bps = excluded.rule_value_bps,
              rule_value_minor = excluded.rule_value_minor,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              description = excluded.description,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            ruleCode,
            cleanText(body.rule_value_text, 120),
            body.rule_value_bps !== undefined && body.rule_value_bps !== null
              ? Math.trunc(Number(body.rule_value_bps))
              : null,
            body.rule_value_minor !== undefined && body.rule_value_minor !== null
              ? Math.trunc(Number(body.rule_value_minor))
              : null,
            effectiveFrom,
            cleanText(body.effective_to, 16),
            verStatus,
            cleanText(body.description, 240),
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'operations_engine_rules',
          id,
          result,
          nowIso
        ),
      ]);
      return jsonResponse(result, 201);
    });

    // 2. Projects List & Profitability Overview
    router.get('/api/v2/projects', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const status = cleanText(url.searchParams.get('status'), 32);
      const projectClauses = ['business_id = ?'];
      const projectBinds: unknown[] = [businessId];
      if (branchScope !== '__consolidated__') {
        projectClauses.push('branch_id = ?');
        projectBinds.push(branchScope);
      }
      if (status) {
        projectClauses.push('status = ?');
        projectBinds.push(status);
      }
      const projRes = await env.DB
        .prepare(`SELECT * FROM projects WHERE ${projectClauses.join(' AND ')} ORDER BY updated_at DESC LIMIT 80`)
        .bind(...projectBinds)
        .all<ProjectRecord>();

      const projects = projRes.results || [];
      const rules = await loadOperationsRules(env.DB, businessId, 'PROJECTS');

      if (projects.length > 0) {
        const projectIds = projects.map((project) => project.id);
        const placeholders = projectIds.map(() => '?').join(', ');
        const [bgtRes, msRes, costRes] = await Promise.all([
          env.DB
            .prepare(`SELECT * FROM project_budget_lines WHERE business_id = ? AND project_id IN (${placeholders}) LIMIT 400`)
            .bind(businessId, ...projectIds)
            .all<ProjectBudgetLineRecord>(),
          env.DB
            .prepare(`SELECT * FROM project_milestones WHERE business_id = ? AND project_id IN (${placeholders}) ORDER BY seq_no ASC LIMIT 400`)
            .bind(businessId, ...projectIds)
            .all<ProjectMilestoneRecord>(),
          env.DB
            .prepare(`SELECT * FROM project_cost_entries WHERE business_id = ? AND project_id IN (${placeholders}) ORDER BY entry_date DESC LIMIT 400`)
            .bind(businessId, ...projectIds)
            .all<ProjectCostEntryRecord>(),
        ]);
        const bgtMap = new Map<string, ProjectBudgetLineRecord[]>();
        for (const b of bgtRes.results || []) {
          const arr = bgtMap.get(b.project_id) || [];
          arr.push(b);
          bgtMap.set(b.project_id, arr);
        }
        const msMap = new Map<string, ProjectMilestoneRecord[]>();
        for (const m of msRes.results || []) {
          const arr = msMap.get(m.project_id) || [];
          arr.push(m);
          msMap.set(m.project_id, arr);
        }
        const costMap = new Map<string, ProjectCostEntryRecord[]>();
        for (const c of costRes.results || []) {
          const arr = costMap.get(c.project_id) || [];
          arr.push(c);
          costMap.set(c.project_id, arr);
        }

        const enriched = projects.map((p) => {
          const milestones = msMap.get(p.id) || [];
          const alertBps = readRuleBps(
            getEffectiveRule(rules, businessId, p.branch_id, 'PROJECTS', 'PROJECT_BUDGET_ALERT_BPS', todayIsoDate()),
            9000
          );
          return {
            ...p,
            budget_lines: bgtMap.get(p.id) || [],
            milestones,
            cost_entries: costMap.get(p.id) || [],
            profitability: computeProjectProfitability({
              project: p,
              milestones,
              budget_alert_bps: alertBps,
            }),
          };
        });
        return jsonResponse({ ok: true, business_id: businessId, projects: enriched });
      }

      return jsonResponse({ ok: true, business_id: businessId, projects: [] });
    });

    router.get('/api/v2/projects/:id/profitability', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const project = await env.DB
        .prepare('SELECT * FROM projects WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<ProjectRecord>();
      if (!project) throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      const projectBranchId = resolveBranchId(ctx, project.branch_id);
      requirePermission(ctx, 'reports.view', projectBranchId);
      const [msRes, rules] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM project_milestones WHERE business_id = ? AND project_id = ? ORDER BY seq_no ASC LIMIT 100')
          .bind(businessId, params.id)
          .all<ProjectMilestoneRecord>(),
        loadOperationsRules(env.DB, businessId, 'PROJECTS'),
      ]);
      const alertBps = readRuleBps(
        getEffectiveRule(rules, businessId, project.branch_id, 'PROJECTS', 'PROJECT_BUDGET_ALERT_BPS', todayIsoDate()),
        9000
      );
      const profitability = computeProjectProfitability({
        project,
        milestones: msRes.results || [],
        budget_alert_bps: alertBps,
      });
      return jsonResponse({ ok: true, profitability });
    });

    // 3. Create Project (with optional initial budget lines + milestones)
    router.post('/api/v2/projects', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const startDate = cleanText(body.start_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, branchId, 'PROJECTS', startDate);

      const idempotencyKey = `${branchId}:projects:create:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const name = cleanText(body.name, 140);
      if (!name) throw new GuardError(400, 'MISSING_PROJECT_NAME', 'Project name is required.');

      const projectId = nextId('prj');
      const projectCode = cleanText(body.project_code, 40) || genProjCode('PRJ');
      const billingType = (cleanText(body.billing_type, 32) || 'MILESTONE') as ProjectBillingType;
      const contractRevMinor = Math.max(0, Math.trunc(Number(body.contract_revenue_minor || 0)));
      let bMat = Math.max(0, Math.trunc(Number(body.budget_material_minor || 0)));
      let bLab = Math.max(0, Math.trunc(Number(body.budget_labour_minor || 0)));
      let bSub = Math.max(0, Math.trunc(Number(body.budget_subcontract_minor || 0)));
      let bOh = Math.max(0, Math.trunc(Number(body.budget_overhead_minor || 0)));
      let bOther = 0;

      const rawBudgetLines = Array.isArray(body.budget_lines) ? body.budget_lines : [];
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];

      if (rawBudgetLines.length > 0) {
        let sumMat = 0;
        let sumLab = 0;
        let sumSub = 0;
        let sumOh = 0;
        for (let i = 0; i < rawBudgetLines.length; i += 1) {
          const obj = rawBudgetLines[i] as Record<string, unknown>;
          const cat = String(obj.category || 'MATERIAL').trim().toUpperCase() as ProjectBudgetCategory;
          const desc = cleanText(obj.description, 160) || `${cat} budget item`;
          const qtyMilli = Math.max(1, Math.trunc(Number(obj.budgeted_qty_milli || 1000)));
          const unitCost = Math.max(0, Math.trunc(Number(obj.budgeted_unit_cost_minor || 0)));
          const amtMinor =
            obj.budgeted_amount_minor !== undefined && obj.budgeted_amount_minor !== null
              ? Math.max(0, Math.trunc(Number(obj.budgeted_amount_minor)))
              : Math.round((qtyMilli * unitCost) / 1000);
          if (cat === 'MATERIAL') sumMat += amtMinor;
          else if (cat === 'LABOUR') sumLab += amtMinor;
          else if (cat === 'SUBCONTRACT') sumSub += amtMinor;
          else if (cat === 'OVERHEAD') sumOh += amtMinor;
          else bOther += amtMinor;

          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO project_budget_lines (
                  id, project_id, business_id, category, description, sku_id,
                  budgeted_qty_milli, budgeted_unit_cost_minor, budgeted_amount_minor,
                  notes, created_by, idempotency_key, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                nextId('pbl'),
                projectId,
                businessId,
                cat,
                desc,
                cleanText(obj.sku_id, 64),
                qtyMilli,
                unitCost,
                amtMinor,
                cleanText(obj.notes, 200),
                actor,
                `${idempotencyKey}:bl:${i}`,
                nowIso,
                nowIso
              )
          );
        }
        if (bMat === 0) bMat = sumMat;
        if (bLab === 0) bLab = sumLab;
        if (bSub === 0) bSub = sumSub;
        if (bOh === 0) bOh = sumOh;
      }

      const bTotal = bMat + bLab + bSub + bOh + bOther;
      const rules = await loadOperationsRules(env.DB, businessId, 'PROJECTS');
      const wipAcct =
        cleanText(body.wip_account_code, 16) ||
        readRuleAccountCode(
          getEffectiveRule(rules, businessId, branchId, 'PROJECTS', 'PROJECT_WIP_ACCOUNT_CODE', startDate),
          '1345'
        );
      const cogsAcct =
        cleanText(body.cogs_account_code, 16) ||
        readRuleAccountCode(
          getEffectiveRule(rules, businessId, branchId, 'PROJECTS', 'PROJECT_COGS_ACCOUNT_CODE', startDate),
          '5010'
        );
      const revAcct =
        cleanText(body.revenue_account_code, 16) ||
        readRuleAccountCode(
          getEffectiveRule(rules, businessId, branchId, 'PROJECTS', 'PROJECT_REVENUE_ACCOUNT_CODE', startDate),
          '4020'
        );

      stmts.unshift(
        env.DB
          .prepare(
            `INSERT INTO projects (
              id, business_id, legal_entity_id, branch_id, project_code, name,
              customer_id, customer_name, cost_centre_id, vertical_tag, billing_type,
              status, start_date, target_end_date, contract_revenue_minor,
              budget_material_minor, budget_labour_minor, budget_subcontract_minor,
              budget_overhead_minor, budget_total_cost_minor,
              wip_account_code, cogs_account_code, revenue_account_code,
              manager_staff_id, notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            projectId,
            businessId,
            resolveLegalEntityId(ctx, branchId),
            branchId,
            projectCode,
            name,
            cleanText(body.customer_id, 64),
            cleanText(body.customer_name, 120),
            cleanText(body.cost_centre_id, 64),
            cleanText(body.vertical_tag, 64),
            billingType,
            startDate,
            cleanText(body.target_end_date, 16),
            contractRevMinor,
            bMat,
            bLab,
            bSub,
            bOh,
            bTotal,
            wipAcct,
            cogsAcct,
            revAcct,
            cleanText(body.manager_staff_id, 64),
            cleanText(body.notes, 240),
            actor,
            idempotencyKey,
            nowIso,
            nowIso
          )
      );

      const rawMilestones = Array.isArray(body.milestones) ? body.milestones : [];
      for (let i = 0; i < rawMilestones.length; i += 1) {
        const ms = rawMilestones[i] as Record<string, unknown>;
        const title = cleanText(ms.title, 140);
        if (!title) continue;
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO project_milestones (
                id, project_id, business_id, seq_no, title, description,
                due_date, completion_pct_bps, billing_amount_minor, status,
                notes, created_by, idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'PENDING', ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('pms'),
              projectId,
              businessId,
              Math.max(1, Math.trunc(Number(ms.seq_no || i + 1))),
              title,
              cleanText(ms.description, 200),
              cleanText(ms.due_date, 16),
              Math.max(0, Math.trunc(Number(ms.billing_amount_minor || 0))),
              cleanText(ms.notes, 200),
              actor,
              `${idempotencyKey}:ms:${i}`,
              nowIso,
              nowIso
            )
        );
      }

      const result = {
        ok: true,
        project: {
          id: projectId,
          project_code: projectCode,
          name,
          status: 'ACTIVE',
          contract_revenue_minor: contractRevMinor,
          budget_total_cost_minor: bTotal,
        },
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'projects', projectId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        actorUid: actor,
        actorRole: ctx.role,
        eventType: 'projects.project.created',
        entityType: 'project',
        entityId: projectId,
        payload: result.project,
        createdAt: nowIso,
      });
      return jsonResponse(result, 201);
    });

    // 4. Add Milestone (POST) & Complete/Bill Milestone (POST)
    router.post('/api/v2/projects/:id/milestones', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const clientIdempotencyKey = requireIdempotencyKey(request, body);
      const project = await env.DB
        .prepare('SELECT * FROM projects WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<ProjectRecord>();
      if (!project) throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      const projectBranchId = resolveBranchId(ctx, project.branch_id);
      requirePermission(ctx, 'ledger.post', projectBranchId);
      const idempotencyKey = `${project.branch_id}:projects:${project.id}:milestones:${clientIdempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      await assertEngineEnabled(env.DB, businessId, project.branch_id, 'PROJECTS', todayIsoDate());

      const title = cleanText(body.title, 140);
      if (!title) throw new GuardError(400, 'MISSING_TITLE', 'Milestone title is required.');

      const msId = nextId('pms');
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const billingMinor = Math.max(0, Math.trunc(Number(body.billing_amount_minor || 0)));
      const result = {
        ok: true,
        milestone: {
          id: msId,
          project_id: project.id,
          title,
          billing_amount_minor: billingMinor,
          status: 'PENDING',
        },
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO project_milestones (
              id, project_id, business_id, seq_no, title, description,
              due_date, completion_pct_bps, billing_amount_minor, status,
              notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'PENDING', ?, ?, ?, ?, ?)`
          )
          .bind(
            msId,
            project.id,
            businessId,
            Math.max(1, Math.trunc(Number(body.seq_no || 1))),
            title,
            cleanText(body.description, 200),
            cleanText(body.due_date, 16),
            billingMinor,
            cleanText(body.notes, 200),
            actor,
            idempotencyKey,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'project_milestones', msId, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/projects/:id/milestones/:milestoneId/bill', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const clientIdempotencyKey = requireIdempotencyKey(request, body);
      const [project, milestone] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM projects WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, params.id)
          .first<ProjectRecord>(),
        env.DB
          .prepare('SELECT * FROM project_milestones WHERE business_id = ? AND project_id = ? AND id = ? LIMIT 1')
          .bind(businessId, params.id, params.milestoneId)
          .first<ProjectMilestoneRecord>(),
      ]);
      if (!project) throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      if (!milestone) throw new GuardError(404, 'MILESTONE_NOT_FOUND', 'Milestone not found.');
      const projectBranchId = resolveBranchId(ctx, project.branch_id);
      requirePermission(ctx, 'ledger.post', projectBranchId);
      const idempotencyKey = `${project.branch_id}:projects:${project.id}:milestone:${milestone.id}:bill:${clientIdempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (milestone.status === 'BILLED') {
        throw new GuardError(409, 'ALREADY_BILLED', 'Milestone is already billed.');
      }

      const billingDate = cleanText(body.billing_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, project.branch_id, 'PROJECTS', billingDate);

      const amountMinor =
        body.billing_amount_minor !== undefined && body.billing_amount_minor !== null
          ? Math.trunc(Number(body.billing_amount_minor))
          : Math.trunc(Number(milestone.billing_amount_minor || 0));
      if (amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'Milestone billing amount must be > 0.');
      }

      const rules = await loadOperationsRules(env.DB, businessId, 'PROJECTS');
      const arAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, project.branch_id, 'PROJECTS', 'PROJECT_AR_ACCOUNT_CODE', billingDate),
        '1100'
      );
      const revAcct =
        project.revenue_account_code ||
        readRuleAccountCode(
          getEffectiveRule(rules, businessId, project.branch_id, 'PROJECTS', 'PROJECT_REVENUE_ACCOUNT_CODE', billingDate),
          '4020'
        );

      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];
      let journalId: string;

      try {
        const plan = buildProjectBillingJournalInput({
          business_id: businessId,
          legal_entity_id: project.legal_entity_id,
          branch_id: project.branch_id,
          project_id: project.id,
          project_code: project.project_code,
          entry_date: billingDate,
          amount_minor: amountMinor,
          ar_account_code: arAcct,
          revenue_account_code: revAcct,
          memo: `Milestone billed: ${milestone.title}`,
          created_by: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          plan.journal_input,
          `${idempotencyKey}:pbil`
        );
        journalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      stmts.push(
        env.DB
          .prepare(
            `UPDATE project_milestones
             SET status = 'BILLED',
                 completion_pct_bps = 10000,
                 billing_amount_minor = ?,
                 completed_at = COALESCE(completed_at, ?),
                 billed_at = ?,
                 invoice_journal_id = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(amountMinor, nowIso, nowIso, journalId, nowIso, businessId, milestone.id),
        env.DB
          .prepare(
            `INSERT INTO project_cost_entries (
              id, project_id, business_id, branch_id, milestone_id, entry_type,
              entry_date, period_ym, qty_milli, hours_milli, unit_cost_minor, amount_minor,
              billable, description, journal_id, created_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, 'REVENUE_BILLING', ?, ?, 1000, 0, ?, ?, 1, ?, ?, ?, ?, ?)`
          )
          .bind(
            nextId('pce'),
            project.id,
            businessId,
            project.branch_id,
            milestone.id,
            billingDate,
            periodYmFromDate(billingDate),
            amountMinor,
            amountMinor,
            `Milestone billed: ${milestone.title}`,
            journalId,
            actor,
            `${idempotencyKey}:pce_bill`,
            nowIso
          ),
        env.DB
          .prepare(
            `UPDATE projects
             SET billed_revenue_minor = billed_revenue_minor + ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(amountMinor, nowIso, businessId, project.id)
      );

      const result = {
        ok: true,
        project_id: project.id,
        milestone_id: milestone.id,
        status: 'BILLED',
        billed_amount_minor: amountMinor,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'project_milestones', milestone.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 5. Record Project Cost (MATERIAL issues inventory + WIP, LABOUR/SUBCONTRACT/OVERHEAD -> WIP)
    router.post('/api/v2/projects/:id/costs', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const clientIdempotencyKey = requireIdempotencyKey(request, body);
      const project = await env.DB
        .prepare('SELECT * FROM projects WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<ProjectRecord>();
      if (!project) throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      const projectBranchId = resolveBranchId(ctx, project.branch_id);
      requirePermission(ctx, 'ledger.post', projectBranchId);
      const idempotencyKey = `${project.branch_id}:projects:${project.id}:costs:${clientIdempotencyKey}`;
      const milestoneId = cleanText(body.milestone_id, 64);
      if (milestoneId) {
        const milestone = await env.DB
          .prepare('SELECT id FROM project_milestones WHERE business_id = ? AND project_id = ? AND id = ? LIMIT 1')
          .bind(businessId, project.id, milestoneId)
          .first<{ id: string }>();
        if (!milestone) throw new GuardError(404, 'MILESTONE_NOT_FOUND', 'Milestone not found.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (project.status === 'CLOSED' || project.status === 'CANCELLED') {
        throw new GuardError(409, 'INVALID_PROJECT_STATUS', `Cannot post costs to ${project.status} project.`);
      }

      const entryDate = cleanText(body.entry_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, project.branch_id, 'PROJECTS', entryDate);

      const entryType = String(body.entry_type || '').trim().toUpperCase() as
        | 'MATERIAL'
        | 'LABOUR'
        | 'SUBCONTRACT'
        | 'OVERHEAD';
      if (
        entryType !== 'MATERIAL' &&
        entryType !== 'LABOUR' &&
        entryType !== 'SUBCONTRACT' &&
        entryType !== 'OVERHEAD'
      ) {
        throw new GuardError(400, 'INVALID_COST_TYPE', 'entry_type must be MATERIAL, LABOUR, SUBCONTRACT, or OVERHEAD.');
      }

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const skuId = cleanText(body.sku_id, 64);
      const qtyMilli = Math.max(1, Math.trunc(Number(body.qty_milli || 1000)));
      const hoursMilli = Math.max(0, Math.trunc(Number(body.hours_milli || 0)));
      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];

      let baseAmountMinor = Math.trunc(Number(body.amount_minor || 0));
      let unitCostMinor = Math.max(0, Math.trunc(Number(body.unit_cost_minor || 0)));

      if (entryType === 'MATERIAL' && skuId) {
        const qty = qtyMilli / 1000;
        try {
          const issued = await issueSkuStockForOperation(env.DB, {
            businessId,
            branchId: project.branch_id,
            warehouseId,
            skuId,
            qty,
            issueDate: entryDate,
            issueId: project.id,
            actorUid: actor,
            nowIso,
          });
          baseAmountMinor = issued.total_cost_minor;
          unitCostMinor = issued.unit_cost_minor;
          stmts.push(...issued.persist_statements);
        } catch (err) {
          rethrowDomainError(err);
        }
      } else if (entryType === 'LABOUR' && baseAmountMinor <= 0 && hoursMilli > 0 && unitCostMinor > 0) {
        baseAmountMinor = Math.round((hoursMilli * unitCostMinor) / 1000);
      }

      if (baseAmountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'Cost amount must be > 0.');
      }

      const rules = await loadOperationsRules(env.DB, businessId, 'PROJECTS');
      const ohRateBps =
        entryType === 'LABOUR'
          ? readRuleBps(
              getEffectiveRule(rules, businessId, project.branch_id, 'PROJECTS', 'PROJECT_OVERHEAD_RATE_BPS', entryDate),
              0
            )
          : 0;
      const autoOhMinor =
        entryType === 'LABOUR' && body.apply_overhead !== false
          ? Math.round((baseAmountMinor * ohRateBps) / 10_000)
          : 0;

      const wipAcct =
        project.wip_account_code ||
        readRuleAccountCode(
          getEffectiveRule(rules, businessId, project.branch_id, 'PROJECTS', 'PROJECT_WIP_ACCOUNT_CODE', entryDate),
          '1345'
        );
      const labClearAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, project.branch_id, 'PROJECTS', 'PROJECT_LABOUR_CLEARING_CODE', entryDate),
        '2250'
      );
      const description =
        cleanText(body.description, 160) ||
        `${entryType} cost for ${project.project_code}`;

      let journalId: string;
      try {
        const plan = buildProjectCostJournalInput({
          business_id: businessId,
          legal_entity_id: project.legal_entity_id,
          branch_id: project.branch_id,
          project_id: project.id,
          project_code: project.project_code,
          entry_type: entryType,
          entry_date: entryDate,
          amount_minor: baseAmountMinor,
          overhead_minor: autoOhMinor,
          wip_account_code: wipAcct,
          labour_clearing_code: labClearAcct,
          description,
          created_by: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          plan.journal_input,
          `${idempotencyKey}:pcst`
        );
        journalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      const entryId = nextId('pce');
      const periodYm = periodYmFromDate(entryDate);
      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO project_cost_entries (
              id, project_id, business_id, branch_id, warehouse_id, milestone_id,
              entry_type, entry_date, period_ym, sku_id, staff_id, worker_name,
              supplier_name, qty_milli, hours_milli, unit_cost_minor, amount_minor,
              billable, description, journal_id, created_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            entryId,
            project.id,
            businessId,
            project.branch_id,
            warehouseId,
            cleanText(body.milestone_id, 64),
            entryType,
            entryDate,
            periodYm,
            skuId,
            cleanText(body.staff_id, 64),
            cleanText(body.worker_name, 100),
            cleanText(body.supplier_name, 100),
            qtyMilli,
            hoursMilli,
            unitCostMinor,
            baseAmountMinor,
            body.billable === false ? 0 : 1,
            description,
            journalId,
            actor,
            `${idempotencyKey}:pce_row`,
            nowIso
          )
      );

      if (autoOhMinor > 0) {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO project_cost_entries (
                id, project_id, business_id, branch_id, warehouse_id, milestone_id,
                entry_type, entry_date, period_ym, qty_milli, hours_milli,
                unit_cost_minor, amount_minor, billable, description, journal_id,
                created_by, idempotency_key, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'OVERHEAD', ?, ?, 1000, 0, ?, ?, 1, ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('pce'),
              project.id,
              businessId,
              project.branch_id,
              warehouseId,
              cleanText(body.milestone_id, 64),
              entryDate,
              periodYm,
              autoOhMinor,
              autoOhMinor,
              `Auto overhead burden (${ohRateBps} bps on labour)`,
              journalId,
              actor,
              `${idempotencyKey}:pce_oh`,
              nowIso
            )
        );
      }

      const matDelta = entryType === 'MATERIAL' ? baseAmountMinor : 0;
      const labDelta = entryType === 'LABOUR' ? baseAmountMinor : 0;
      const subDelta = entryType === 'SUBCONTRACT' ? baseAmountMinor : 0;
      const ohDelta = (entryType === 'OVERHEAD' ? baseAmountMinor : 0) + autoOhMinor;
      const wipDelta = baseAmountMinor + autoOhMinor;

      stmts.push(
        env.DB
          .prepare(
            `UPDATE projects
             SET actual_material_minor = actual_material_minor + ?,
                 actual_labour_minor = actual_labour_minor + ?,
                 actual_subcontract_minor = actual_subcontract_minor + ?,
                 actual_overhead_minor = actual_overhead_minor + ?,
                 actual_wip_minor = actual_wip_minor + ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(matDelta, labDelta, subDelta, ohDelta, wipDelta, nowIso, businessId, project.id)
      );

      const result = {
        ok: true,
        project_id: project.id,
        entry_id: entryId,
        entry_type: entryType,
        amount_minor: baseAmountMinor,
        overhead_minor: autoOhMinor,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'project_cost_entries', entryId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: project.branch_id,
        actorUid: actor,
        actorRole: ctx.role,
        eventType: 'projects.cost.recorded',
        entityType: 'project',
        entityId: project.id,
        payload: result,
        createdAt: nowIso,
      });
      return jsonResponse(result, 201);
    });

    // 6. Recognize Project WIP to COGS / Close Project (Dr 5010 / Cr 1345)
    router.post('/api/v2/projects/:id/recognize-cogs', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const clientIdempotencyKey = requireIdempotencyKey(request, body);
      const project = await env.DB
        .prepare('SELECT * FROM projects WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<ProjectRecord>();
      if (!project) throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      const projectBranchId = resolveBranchId(ctx, project.branch_id);
      requirePermission(ctx, 'ledger.post', projectBranchId);
      const idempotencyKey = `${project.branch_id}:projects:${project.id}:recognize-cogs:${clientIdempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const entryDate = cleanText(body.entry_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, project.branch_id, 'PROJECTS', entryDate);

      const wipAvail = Math.max(0, Math.trunc(Number(project.actual_wip_minor || 0)));
      const amountMinor =
        body.amount_minor !== undefined && body.amount_minor !== null
          ? Math.trunc(Number(body.amount_minor))
          : wipAvail;
      if (amountMinor <= 0 || amountMinor > wipAvail) {
        throw new GuardError(
          400,
          'INVALID_WIP_AMOUNT',
          `Recognition amount (${amountMinor}) must be between 1 and available WIP (${wipAvail}).`
        );
      }

      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];
      let journalId: string;

      try {
        const plan = buildProjectWipCloseJournalInput({
          business_id: businessId,
          legal_entity_id: project.legal_entity_id,
          branch_id: project.branch_id,
          project_id: project.id,
          project_code: project.project_code,
          entry_date: entryDate,
          amount_minor: amountMinor,
          cogs_account_code: project.cogs_account_code,
          wip_account_code: project.wip_account_code,
          memo: cleanText(body.memo, 160) || undefined,
          created_by: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          plan.journal_input,
          `${idempotencyKey}:pwip`
        );
        journalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      const closeProject = Boolean(body.close_project);
      const nextStatus = closeProject ? 'COMPLETED' : project.status;

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO project_cost_entries (
              id, project_id, business_id, branch_id, entry_type, entry_date, period_ym,
              qty_milli, hours_milli, unit_cost_minor, amount_minor, billable,
              description, journal_id, created_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, 'WIP_CLOSE', ?, ?, 1000, 0, ?, ?, 0, ?, ?, ?, ?, ?)`
          )
          .bind(
            nextId('pce'),
            project.id,
            businessId,
            project.branch_id,
            entryDate,
            periodYmFromDate(entryDate),
            amountMinor,
            amountMinor,
            'Recognize project WIP to COGS',
            journalId,
            actor,
            `${idempotencyKey}:pce_wip`,
            nowIso
          ),
        env.DB
          .prepare(
            `UPDATE projects
             SET actual_wip_minor = actual_wip_minor - ?,
                 actual_cogs_minor = actual_cogs_minor + ?,
                 status = ?,
                 actual_end_date = CASE WHEN ? = 'COMPLETED' THEN ? ELSE actual_end_date END,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(
            amountMinor,
            amountMinor,
            nextStatus,
            nextStatus,
            entryDate,
            nowIso,
            businessId,
            project.id
          )
      );

      const result = {
        ok: true,
        project_id: project.id,
        recognized_cogs_minor: amountMinor,
        remaining_wip_minor: wipAvail - amountMinor,
        status: nextStatus,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'projects', project.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });
  },
};
