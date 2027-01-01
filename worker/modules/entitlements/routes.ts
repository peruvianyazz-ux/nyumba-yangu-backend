import {
  assertFeatureGateEntitled,
  assertMeteredQuota,
  assertModuleEntitled,
} from '../../../src/shared/entitlements/engine.ts';
import type {
  EntitlementMetricKey,
  SubscriptionDiscountRow,
} from '../../../src/shared/entitlements/types.ts';
import type { BusinessFeatureGates } from '../../../src/shared/types.ts';
import {
  assertPlatformAdmin,
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  type BusinessContext,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBusinessId,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';
import {
  adjustSeatsForBusiness,
  cancelSubscriptionForBusiness,
  enterGracePeriodForBusiness,
  evaluateBusinessEntitlementsFromWorker,
  getCatalogForBusiness,
  issueRefundForInvoice,
  issueSignedOfflineLicenseFromEntitlements,
  listInvoicesAndRefunds,
  listSubscriptionHistory,
  manageAddonForBusiness,
  previewSubscriptionQuoteForBusiness,
  reactivateSubscriptionForBusiness,
  recordUsageMeterDelta,
  refreshBusinessUsageMeters,
  startTrialForBusiness,
  subscribeOrChangePlanForBusiness,
  suspendSubscriptionForBusiness,
  forgetEntitlementsCatalog,
} from './service.ts';

function requireAdminRole(ctx: BusinessContext): void {
  assertPlatformAdmin(ctx);
}

export const entitlementsModule: WorkerModule = {
  name: 'entitlements',
  register(router) {
    // Public-to-business catalog of effective-dated plans, per-unit prices, add-ons, and tax policy
    router.get('/api/v2/entitlements/catalog', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 16) || todayIsoDate();
      let businessType = cleanText(url.searchParams.get('business_type'), 64);
      if (!businessType) {
        const uRow = await env.DB.prepare('SELECT vendor_profile FROM users WHERE uid = ? LIMIT 1')
          .bind(businessId)
          .first<{ vendor_profile: string | null }>()
          .catch(() => null);
        if (uRow?.vendor_profile) {
          try {
            const parsed = JSON.parse(uRow.vendor_profile) as { business_type?: string };
            if (parsed.business_type) businessType = parsed.business_type;
          } catch {
            // ignore
          }
        }
      }
      const catalog = await getCatalogForBusiness(env.DB, businessType, asOfDate);
      return jsonResponse({
        ok: true,
        business_id: businessId,
        ...catalog,
      });
    });

    // Single authoritative Worker entitlement evaluation endpoint
    router.get('/api/v2/entitlements/me', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const nowMsParam = url.searchParams.get('now_ms');
      const nowMs =
        nowMsParam && ctx.is_platform_admin && Number.isFinite(Number(nowMsParam))
          ? Number(nowMsParam)
          : undefined;
      const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId, {
        nowMs,
      });
      return jsonResponse({
        ok: true,
        business_id: businessId,
        entitlements,
      });
    });

    // Single-point check for module, feature gate, or metered quota
    router.post('/api/v2/entitlements/check', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId);

      const moduleKey = cleanText(body.module, 64);
      const gateKey = cleanText(body.gate, 64) as keyof BusinessFeatureGates | null;
      const metricKey = cleanText(body.metric_key, 64) as EntitlementMetricKey | null;
      const projectedTotal =
        body.projected_total !== undefined ? Number(body.projected_total) : undefined;

      try {
        if (moduleKey) assertModuleEntitled(entitlements, moduleKey);
        if (gateKey) assertFeatureGateEntitled(entitlements, gateKey);
        if (metricKey && projectedTotal !== undefined) {
          assertMeteredQuota(entitlements, metricKey, projectedTotal);
        }
      } catch (err) {
        if (err instanceof Error && 'status' in err && 'code' in err) {
          const typed = err as { status: number; code: string; message: string; details?: unknown };
          return jsonResponse(
            {
              ok: false,
              allowed: false,
              error: { code: typed.code, message: typed.message },
              details: typed.details || {},
              entitlements,
            },
            typed.status
          );
        }
        throw err;
      }

      return jsonResponse({
        ok: true,
        allowed: true,
        business_id: businessId,
        plan_code: entitlements.plan_code,
        status: entitlements.status,
      });
    });

    // Usage metering snapshot & O(1) refresh / delta metering
    router.get('/api/v2/entitlements/usage', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const [entitlements, eventsRes] = await Promise.all([
        evaluateBusinessEntitlementsFromWorker(env.DB, businessId),
        env.DB.prepare(
          'SELECT * FROM usage_meter_events WHERE business_id = ? ORDER BY created_at DESC LIMIT 50'
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
      ]);
      return jsonResponse({
        ok: true,
        business_id: businessId,
        usage: {
          skus_used: entitlements.sku_count,
          branches_used: entitlements.branches_used,
          terminals_used: entitlements.terminals_used,
          employees_used: entitlements.employees_used,
          managers_used: entitlements.managers_used,
          storage_bytes_used: entitlements.storage_bytes_used,
          etims_submissions_month: entitlements.etims_submissions_month,
        },
        limits: {
          max_skus: entitlements.max_skus,
          max_branches: entitlements.max_branches,
          max_terminals: entitlements.max_tills,
          max_employees: entitlements.max_users,
          max_managers: entitlements.max_managers,
          storage_bytes_limit: entitlements.storage_bytes_limit,
        },
        events: (eventsRes.results || []).map((e) => ({
          ...e,
          after_value: Number(e.new_value ?? 0),
          reference_id: (e.idempotency_key as string | null) ?? null,
        })),
      });
    });

    router.post('/api/v2/entitlements/usage/refresh', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const meters = await refreshBusinessUsageMeters(env.DB, businessId);
      const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId);
      return jsonResponse({ ok: true, business_id: businessId, meters, entitlements });
    });

    router.post('/api/v2/entitlements/usage/meter', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await recordUsageMeterDelta(ctx, env, body, idempotencyKey);
      return jsonResponse(res);
    });

    // Live proration, seat, add-on, discount & DB tax quote preview
    router.post('/api/v2/entitlements/quote', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const quote = await previewSubscriptionQuoteForBusiness(env.DB, businessId, body);
      return jsonResponse({ ok: true, business_id: businessId, quote });
    });

    // Trial start
    router.post('/api/v2/entitlements/trial/start', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await startTrialForBusiness(ctx, env, body, idempotencyKey);
      return jsonResponse(res, 201);
    });

    // Subscribe / Upgrade / Downgrade / Renew
    router.post('/api/v2/entitlements/subscribe', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await subscribeOrChangePlanForBusiness(ctx, env, body, idempotencyKey);
      return jsonResponse(res, 201);
    });

    // Per-branch, per-terminal, per-employee seat adjustment with proration
    router.post('/api/v2/entitlements/seats', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await adjustSeatsForBusiness(ctx, env, body, idempotencyKey);
      return jsonResponse(res, 200);
    });

    // Modular add-on activate / cancel
    router.post('/api/v2/entitlements/addons', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await manageAddonForBusiness(ctx, env, body, idempotencyKey);
      return jsonResponse(res, 200);
    });

    // Grace period entry (admin)
    router.post('/api/v2/entitlements/grace', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requireAdminRole(ctx);
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await enterGracePeriodForBusiness(ctx, env, body, idempotencyKey);
      return jsonResponse(res, 200);
    });

    // Suspension (admin)
    router.post('/api/v2/entitlements/suspend', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requireAdminRole(ctx);
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await suspendSubscriptionForBusiness(ctx, env, body, idempotencyKey);
      return jsonResponse(res, 200);
    });

    // Reactivation (owner or admin)
    router.post('/api/v2/entitlements/reactivate', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await reactivateSubscriptionForBusiness(ctx, env, body, idempotencyKey);
      return jsonResponse(res, 200);
    });

    // Cancellation (immediate or cancel_at_period_end)
    router.post('/api/v2/entitlements/cancel', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await cancelSubscriptionForBusiness(ctx, env, body, idempotencyKey);
      return jsonResponse(res, 200);
    });

    // Refunds with balanced reversal journals (admin)
    router.post('/api/v2/entitlements/refund', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requireAdminRole(ctx);
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const res = await issueRefundForInvoice(ctx, env, body, idempotencyKey);
      return jsonResponse(res, 201);
    });

    // Offline grace license refresh from Worker-evaluated entitlements
    router.post('/api/v2/entitlements/offline-license/refresh', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const entitlements = await evaluateBusinessEntitlementsFromWorker(env.DB, businessId);
      if (entitlements.is_suspended) {
        throw new GuardError(
          402,
          'SUBSCRIPTION_SUSPENDED',
          'Cannot issue active offline license while subscription is suspended.'
        );
      }
      const license = await issueSignedOfflineLicenseFromEntitlements(env, businessId, entitlements, {
        recordHistory: true,
        actorUid: effectiveActorUid(ctx),
      });
      return jsonResponse({
        ok: true,
        business_id: businessId,
        license,
        entitlements,
        server_now_ms: Date.now(),
      });
    });

    // Invoices, refunds & full subscription history
    router.get('/api/v2/entitlements/invoices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const limit = Number(url.searchParams.get('limit') || 50);
      const data = await listInvoicesAndRefunds(env.DB, businessId, limit);
      return jsonResponse({ ok: true, business_id: businessId, ...data });
    });

    router.get('/api/v2/entitlements/history', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const limit = Number(url.searchParams.get('limit') || 100);
      const history = await listSubscriptionHistory(env.DB, businessId, limit);
      return jsonResponse({ ok: true, business_id: businessId, history });
    });

    router.get('/api/v2/entitlements/discounts', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB.prepare(
        `SELECT * FROM subscription_discounts
         WHERE active = 1 AND (business_id = '*' OR business_id = ?)
         ORDER BY valid_from DESC LIMIT 50`
      )
        .bind(businessId)
        .all<SubscriptionDiscountRow>()
        .catch(() => ({ results: [] as SubscriptionDiscountRow[] }));
      return jsonResponse({ ok: true, business_id: businessId, discounts: res.results || [] });
    });

    // ========================
    // ADMIN CATALOG & POLICY MANAGEMENT (effective-dated DB edits without code changes)
    // ========================

    router.post('/api/v2/admin/entitlements/plans', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requireAdminRole(ctx);
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, '__platform_admin__', idempotencyKey);
      if (replay) return jsonResponse(replay);

      const planCode = String(body.plan_code || '').trim().toLowerCase();
      if (!planCode) {
        throw new GuardError(400, 'INVALID_PLAN_CODE', 'plan_code is required.');
      }
      const label = cleanText(body.label, 80) || planCode.toUpperCase();
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      const nowIso = new Date().toISOString();
      const planId = nextId('plan');

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO subscription_plans (
            id, plan_code, label, tagline, tier_rank, billing_currency,
            monthly_price_minor, annual_price_minor,
            per_branch_monthly_minor, per_branch_annual_minor,
            per_terminal_monthly_minor, per_terminal_annual_minor,
            per_employee_monthly_minor, per_employee_annual_minor,
            trial_days, grace_days, offline_grace_days, sync_interval_min,
            is_public, effective_from, effective_to, verification_status, active,
            notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(plan_code, effective_from) DO UPDATE SET
            label = excluded.label,
            tagline = excluded.tagline,
            tier_rank = excluded.tier_rank,
            monthly_price_minor = excluded.monthly_price_minor,
            annual_price_minor = excluded.annual_price_minor,
            per_branch_monthly_minor = excluded.per_branch_monthly_minor,
            per_branch_annual_minor = excluded.per_branch_annual_minor,
            per_terminal_monthly_minor = excluded.per_terminal_monthly_minor,
            per_terminal_annual_minor = excluded.per_terminal_annual_minor,
            per_employee_monthly_minor = excluded.per_employee_monthly_minor,
            per_employee_annual_minor = excluded.per_employee_annual_minor,
            trial_days = excluded.trial_days,
            grace_days = excluded.grace_days,
            offline_grace_days = excluded.offline_grace_days,
            sync_interval_min = excluded.sync_interval_min,
            is_public = excluded.is_public,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          planId,
          planCode,
          label,
          cleanText(body.tagline, 180),
          Math.max(0, Math.trunc(Number(body.tier_rank ?? 0))),
          cleanText(body.billing_currency, 8) || 'KES',
          Math.max(0, Math.trunc(Number(body.monthly_price_minor ?? 0))),
          Math.max(0, Math.trunc(Number(body.annual_price_minor ?? 0))),
          Math.max(0, Math.trunc(Number(body.per_branch_monthly_minor ?? 0))),
          Math.max(0, Math.trunc(Number(body.per_branch_annual_minor ?? 0))),
          Math.max(0, Math.trunc(Number(body.per_terminal_monthly_minor ?? 0))),
          Math.max(0, Math.trunc(Number(body.per_terminal_annual_minor ?? 0))),
          Math.max(0, Math.trunc(Number(body.per_employee_monthly_minor ?? 0))),
          Math.max(0, Math.trunc(Number(body.per_employee_annual_minor ?? 0))),
          Math.max(0, Math.trunc(Number(body.trial_days ?? 30))),
          Math.max(0, Math.trunc(Number(body.grace_days ?? 3))),
          Math.max(0, Math.trunc(Number(body.offline_grace_days ?? 3))),
          Math.max(1, Math.trunc(Number(body.sync_interval_min ?? 60))),
          body.is_public === false || body.is_public === 0 ? 0 : 1,
          effectiveFrom,
          effectiveTo,
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          body.active === false || body.active === 0 ? 0 : 1,
          cleanText(body.notes, 240),
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
      ];

      if (Array.isArray(body.entitlements)) {
        for (const raw of body.entitlements) {
          if (!raw || typeof raw !== 'object') continue;
          const e = raw as Record<string, unknown>;
          const key = cleanText(e.entitlement_key, 80);
          if (!key) continue;
          const valueType =
            e.value_type === 'boolean' || e.value_type === 'string' || e.value_type === 'json'
              ? e.value_type
              : 'limit';
          const boolVal =
            valueType === 'boolean' ? (e.bool_value === false || e.bool_value === 0 ? 0 : 1) : null;
          const limitVal =
            valueType === 'limit'
              ? e.limit_value === null || e.limit_value === undefined
                ? null
                : Math.max(0, Math.trunc(Number(e.limit_value)))
              : null;
          const textVal =
            valueType === 'string' || valueType === 'json'
              ? cleanText(e.text_value, 1000)
              : null;
          const entEffectiveFrom = cleanText(e.effective_from, 16) || effectiveFrom;
          stmts.push(
            env.DB.prepare(
              `INSERT INTO plan_entitlements (
                id, plan_code, entitlement_key, value_type, bool_value, limit_value, text_value,
                effective_from, effective_to, active, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
              ON CONFLICT(plan_code, entitlement_key, effective_from) DO UPDATE SET
                value_type = excluded.value_type,
                bool_value = excluded.bool_value,
                limit_value = excluded.limit_value,
                text_value = excluded.text_value,
                effective_to = excluded.effective_to,
                active = 1,
                updated_at = excluded.updated_at`
            ).bind(
              nextId('pe'),
              planCode,
              key,
              valueType,
              boolVal,
              limitVal,
              textVal,
              entEffectiveFrom,
              cleanText(e.effective_to, 16),
              nowIso
            )
          );
        }
      }

      if (Array.isArray(body.vertical_caps)) {
        for (const raw of body.vertical_caps) {
          if (!raw || typeof raw !== 'object') continue;
          const vc = raw as Record<string, unknown>;
          const btype = cleanText(vc.business_type, 80);
          if (!btype) continue;
          const vcFrom = cleanText(vc.effective_from, 16) || effectiveFrom;
          const cap =
            vc.max_skus === null || vc.max_skus === undefined
              ? null
              : Math.max(0, Math.trunc(Number(vc.max_skus)));
          stmts.push(
            env.DB.prepare(
              `INSERT INTO plan_vertical_sku_caps (
                id, plan_code, business_type, max_skus, effective_from, effective_to, active, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)
              ON CONFLICT(plan_code, business_type, effective_from) DO UPDATE SET
                max_skus = excluded.max_skus,
                effective_to = excluded.effective_to,
                active = 1,
                updated_at = excluded.updated_at`
            ).bind(
              nextId('pvsc'),
              planCode,
              btype,
              cap,
              vcFrom,
              cleanText(vc.effective_to, 16),
              nowIso
            )
          );
        }
      }

      const result = { ok: true, plan_code: planCode, effective_from: effectiveFrom };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          '__platform_admin__',
          idempotencyKey,
          'subscription_plans',
          planCode,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);
      forgetEntitlementsCatalog(env.DB);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/admin/entitlements/addons', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requireAdminRole(ctx);
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, '__platform_admin__', idempotencyKey);
      if (replay) return jsonResponse(replay);

      const addonCode = String(body.addon_code || '').trim().toLowerCase();
      if (!addonCode) {
        throw new GuardError(400, 'INVALID_ADDON_CODE', 'addon_code is required.');
      }
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const nowIso = new Date().toISOString();
      const grantsJson =
        body.grants && typeof body.grants === 'object'
          ? JSON.stringify(body.grants)
          : cleanText(body.grants_json, 2000) || '{}';

      const result = { ok: true, addon_code: addonCode, effective_from: effectiveFrom };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO subscription_addons (
            id, addon_code, name, description, billing_unit,
            monthly_price_minor, annual_price_minor, grants_json, min_plan_rank,
            effective_from, effective_to, verification_status, active, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(addon_code, effective_from) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            billing_unit = excluded.billing_unit,
            monthly_price_minor = excluded.monthly_price_minor,
            annual_price_minor = excluded.annual_price_minor,
            grants_json = excluded.grants_json,
            min_plan_rank = excluded.min_plan_rank,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            updated_at = excluded.updated_at`
        ).bind(
          nextId('addon'),
          addonCode,
          cleanText(body.name, 100) || addonCode,
          cleanText(body.description, 240),
          body.billing_unit === 'per_unit' ? 'per_unit' : 'flat',
          Math.max(0, Math.trunc(Number(body.monthly_price_minor ?? 0))),
          Math.max(0, Math.trunc(Number(body.annual_price_minor ?? 0))),
          grantsJson,
          Math.max(0, Math.trunc(Number(body.min_plan_rank ?? 0))),
          effectiveFrom,
          cleanText(body.effective_to, 16),
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          body.active === false || body.active === 0 ? 0 : 1,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          '__platform_admin__',
          idempotencyKey,
          'subscription_addons',
          addonCode,
          result,
          nowIso
        ),
      ]);
      forgetEntitlementsCatalog(env.DB);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/admin/entitlements/discounts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requireAdminRole(ctx);
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, '__platform_admin__', idempotencyKey);
      if (replay) return jsonResponse(replay);

      const code = String(body.code || '').trim().toUpperCase();
      if (!code) {
        throw new GuardError(400, 'INVALID_DISCOUNT_CODE', 'Discount code is required.');
      }
      const nowIso = new Date().toISOString();
      const validFrom = cleanText(body.valid_from, 16) || todayIsoDate();
      const discountType = body.discount_type === 'fixed_minor' ? 'fixed_minor' : 'percentage';
      const applicablePlansJson = Array.isArray(body.applicable_plans)
        ? JSON.stringify(body.applicable_plans)
        : cleanText(body.applicable_plans_json, 400);

      const id = nextId('disc');
      const result = { ok: true, id, code, discount_type: discountType };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO subscription_discounts (
            id, code, business_id, name, discount_type, discount_bps, discount_minor,
            duration_cycles, max_redemptions, redemptions_count, applicable_plans_json,
            valid_from, valid_to, active, verification_status, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(code) DO UPDATE SET
            business_id = excluded.business_id,
            name = excluded.name,
            discount_type = excluded.discount_type,
            discount_bps = excluded.discount_bps,
            discount_minor = excluded.discount_minor,
            duration_cycles = excluded.duration_cycles,
            max_redemptions = excluded.max_redemptions,
            applicable_plans_json = excluded.applicable_plans_json,
            valid_from = excluded.valid_from,
            valid_to = excluded.valid_to,
            active = excluded.active,
            verification_status = excluded.verification_status,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          code,
          cleanText(body.business_id, 64) || '*',
          cleanText(body.name, 100) || code,
          discountType,
          Math.max(0, Math.min(10000, Math.trunc(Number(body.discount_bps ?? 0)))),
          Math.max(0, Math.trunc(Number(body.discount_minor ?? 0))),
          body.duration_cycles !== undefined && body.duration_cycles !== null
            ? Math.max(1, Math.trunc(Number(body.duration_cycles)))
            : null,
          body.max_redemptions !== undefined && body.max_redemptions !== null
            ? Math.max(1, Math.trunc(Number(body.max_redemptions)))
            : null,
          applicablePlansJson,
          validFrom,
          cleanText(body.valid_to, 16),
          body.active === false || body.active === 0 ? 0 : 1,
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          '__platform_admin__',
          idempotencyKey,
          'subscription_discounts',
          code,
          result,
          nowIso
        ),
      ]);
      forgetEntitlementsCatalog(env.DB);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/admin/entitlements/tax-rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requireAdminRole(ctx);
      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, '__platform_admin__', idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleKey = cleanText(body.rule_key, 64);
      if (!ruleKey) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'rule_key is required.');
      }
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const nowIso = new Date().toISOString();
      const valInt =
        body.value_int !== undefined && body.value_int !== null
          ? Math.trunc(Number(body.value_int))
          : null;
      const valText =
        cleanText(body.value_text, 64) ?? (valInt !== null ? String(valInt) : null);

      const result = { ok: true, rule_key: ruleKey, effective_from: effectiveFrom, value_int: valInt, value_text: valText };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO subscription_billing_rules (
            id, rule_key, value_int, value_text, effective_from, effective_to,
            verification_status, active, notes, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
            value_text = excluded.value_text,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = 1,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          nextId('sbr'),
          ruleKey,
          valInt,
          valText,
          effectiveFrom,
          cleanText(body.effective_to, 16),
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          cleanText(body.notes, 240),
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          '__platform_admin__',
          idempotencyKey,
          'subscription_billing_rules',
          ruleKey,
          result,
          nowIso
        ),
      ]);
      forgetEntitlementsCatalog(env.DB);
      return jsonResponse(result, 201);
    });
  },
};
