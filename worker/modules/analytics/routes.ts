import { isBranchBoundRole } from '../../../src/shared/orgRbac/assignableRoles.ts';
import {
  AnalyticsDomainError,
  normalizeScopes,
} from '../../../src/shared/analytics/engine.ts';
import type {
  AnalyticsApiKeyRecord,
  AnalyticsScope,
  CalendarRuleEventType,
  DailyCashSummaryRow,
  DailyCategorySummaryRow,
  DailySkuBranchSummaryRow,
  ForecastCalendarRuleRecord,
  ForecastRecord,
  ModelRegistryRecord,
  SkuStockSnapshot,
} from '../../../src/shared/analytics/types.ts';
import { assertTestAccountEnabledForAuth, assertTestAccountProductionActivated } from '../../../src/shared/testAccounts.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  resolvePlatformTargetBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import {
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBusinessId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  buildIdempotencyStatement,
} from '../_shared/operationsCommon.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import type { WorkerModule } from '../registry.ts';
import {
  applyPendingAnalyticsForBusiness,
  ingestForecastsAndModel,
} from './aggregateJob.ts';

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateAnalyticsSecretToken(): {
  plaintext: string;
  prefix: string;
} {
  const randBytes = new Uint8Array(24);
  crypto.getRandomValues(randBytes);
  const hex = [...randBytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  const prefix = `mza_${hex.slice(0, 8)}`;
  const plaintext = `${prefix}_${hex.slice(8)}`;
  return { plaintext, prefix };
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

function clampDateRange(
  fromRaw: string | null,
  toRaw: string | null,
  maxDays = 90
): { fromDate: string; toDate: string } {
  const today = todayIsoDate();
  const toDate =
    toRaw && /^\d{4}-\d{2}-\d{2}$/.test(toRaw.trim()) ? toRaw.trim() : today;
  const defaultFrom = addDaysIso(toDate, -29);
  let fromDate =
    fromRaw && /^\d{4}-\d{2}-\d{2}$/.test(fromRaw.trim())
      ? fromRaw.trim()
      : defaultFrom;
  if (fromDate > toDate) {
    fromDate = toDate;
  }
  const diffDays = Math.round(
    (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000
  );
  if (diffDays > maxDays) {
    fromDate = addDaysIso(toDate, -maxDays);
  }
  return { fromDate, toDate };
}

interface AnalyticsApiKeyDbRow {
  id: string;
  business_id: string;
  branch_id: string | null;
  name: string;
  key_prefix: string;
  scopes_json: string;
  active: number;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_by: string;
  created_at: string;
}

function isAnalyticsBranchRestricted(ctx: BusinessContext): boolean {
  const activeAssignments = ctx.assignments.filter((assignment) => assignment.active);
  return (
    isBranchBoundRole(ctx.role) ||
    (activeAssignments.length > 0 && !activeAssignments.some((assignment) => assignment.scope_type !== 'branch'))
  );
}

function resolveAnalyticsBranchScope(
  ctx: BusinessContext,
  requestedBranchId?: string | null
): string {
  const requested = typeof requestedBranchId === 'string' && requestedBranchId.trim()
    ? requestedBranchId.trim()
    : undefined;
  if (requested) return resolveConsolidatedOrBranchScope(ctx, requested);

  if (isAnalyticsBranchRestricted(ctx)) {
    const branchIds: string[] = Array.from(
      new Set(
        ctx.assignments
          .filter((assignment) => assignment.active && assignment.scope_type === 'branch')
          .map((assignment) => typeof assignment.scope_id === 'string' ? assignment.scope_id : '')
          .filter((branchId) => branchId.length > 0)
      )
    );
    if (branchIds.length === 1) return resolveConsolidatedOrBranchScope(ctx, branchIds[0]);
  }

  return resolveConsolidatedOrBranchScope(ctx, undefined);
}

interface ResolvedAnalyticsPrincipal {
  kind: 'api_key' | 'session';
  businessId: string;
  branchId: string | null;
  isConsolidated: boolean;
  actorUid: string;
  isAdmin: boolean;
  ctx?: BusinessContext;
}

function extractScopedApiKey(request: Request): string | null {
  const xKey = (request.headers.get('x-analytics-key') || '').trim();
  if (xKey) return xKey;
  const auth = (request.headers.get('authorization') || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token.startsWith('mza_')) {
      return token;
    }
  }
  return null;
}

async function resolveAnalyticsPrincipal(
  request: Request,
  env: Env,
  opts: {
    requiredScope: AnalyticsScope;
    requestedBusinessId?: unknown;
    requestedBranchId?: string | null;
  }
): Promise<ResolvedAnalyticsPrincipal> {
  const apiKey = extractScopedApiKey(request);
  if (apiKey) {
    const keyHash = await sha256Hex(apiKey);
    const keyRow = await env.DB.prepare(
      `SELECT id, business_id, branch_id, name, key_prefix, scopes_json,
              active, last_used_at, expires_at, revoked_at, created_by, created_at
       FROM analytics_api_keys
       WHERE key_hash = ?
       LIMIT 1`
    )
      .bind(keyHash)
      .first<AnalyticsApiKeyDbRow>();

    if (!keyRow) {
      throw new GuardError(401, 'INVALID_ANALYTICS_KEY', 'Invalid analytics API key.');
    }
    assertTestAccountEnabledForAuth(keyRow.business_id, env);
    assertTestAccountEnabledForAuth(keyRow.created_by, env);
    await assertTestAccountProductionActivated(keyRow.business_id, env.DB, env);
    await assertTestAccountProductionActivated(keyRow.created_by, env.DB, env);
    if (!keyRow.active || keyRow.revoked_at) {
      throw new GuardError(403, 'REVOKED_ANALYTICS_KEY', 'Analytics API key has been revoked.');
    }
    if (keyRow.expires_at && Date.parse(keyRow.expires_at) <= Date.now()) {
      throw new GuardError(403, 'EXPIRED_ANALYTICS_KEY', 'Analytics API key has expired.');
    }

    let scopes: string[] = [];
    try {
      const parsed = JSON.parse(keyRow.scopes_json);
      if (Array.isArray(parsed)) scopes = parsed.map(String);
    } catch {
      scopes = [];
    }
    if (!scopes.includes(opts.requiredScope)) {
      throw new GuardError(
        403,
        'INSUFFICIENT_SCOPE',
        `Analytics API key lacks scope '${opts.requiredScope}'.`
      );
    }

    const reqBiz =
      typeof opts.requestedBusinessId === 'string'
        ? opts.requestedBusinessId.trim()
        : '';
    let resolvedBiz = keyRow.business_id;
    if (keyRow.business_id === '*') {
      if (!reqBiz) {
        throw new GuardError(
          400,
          'MISSING_BUSINESS_ID',
          'business_id is required when authenticating with a platform-wide analytics key.'
        );
      }
      resolvedBiz = reqBiz;
    } else if (reqBiz && reqBiz !== keyRow.business_id) {
      throw new GuardError(
        403,
        'FORBIDDEN',
        'Tenancy violation: API key is scoped to a different business.'
      );
    }
    assertTestAccountEnabledForAuth(resolvedBiz, env);
    await assertTestAccountProductionActivated(resolvedBiz, env.DB, env);

    const reqBranch =
      typeof opts.requestedBranchId === 'string' && opts.requestedBranchId.trim()
        ? opts.requestedBranchId.trim().slice(0, 48)
        : null;
    if (keyRow.branch_id && reqBranch && reqBranch !== keyRow.branch_id) {
      throw new GuardError(
        403,
        'FORBIDDEN',
        `API key is scoped to branch '${keyRow.branch_id}'.`
      );
    }
    const effectiveKeyBranch = keyRow.branch_id || reqBranch;
    if (effectiveKeyBranch) {
      const branch = await env.DB.prepare(
        'SELECT id FROM branches WHERE business_id = ? AND id = ? AND active = 1 LIMIT 1'
      )
        .bind(resolvedBiz, effectiveKeyBranch)
        .first<{ id: string }>();
      if (!branch) {
        throw new GuardError(404, 'BRANCH_NOT_FOUND', 'Requested analytics branch was not found for this business.');
      }
    }

    await env.DB.prepare('UPDATE analytics_api_keys SET last_used_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), keyRow.id)
      .run()
      .catch(() => undefined);

    return {
      kind: 'api_key',
      businessId: resolvedBiz,
      branchId: keyRow.branch_id || reqBranch,
      isConsolidated: !keyRow.branch_id,
      actorUid: `apikey:${keyRow.id}`,
      isAdmin: keyRow.business_id === '*',
    };
  }

  const ctx = await requireBusiness(request, env);
  const businessId = resolveBusinessId(ctx, opts.requestedBusinessId);
  const branchRestricted = isAnalyticsBranchRestricted(ctx);
  const branchScope = resolveAnalyticsBranchScope(ctx, opts.requestedBranchId);
  const reqBranch = branchScope === '__consolidated__' ? null : branchScope;

  if (opts.requiredScope === 'analytics:read') {
    requirePermission(ctx, 'reports.view', reqBranch || undefined);
  } else if (ctx.role !== 'owner' && !ctx.is_platform_admin) {
    throw new GuardError(
      403,
      'FORBIDDEN',
      'Only Business Owners or Platform Admins can ingest analytics models or manage API keys.'
    );
  }

  return {
    kind: 'session',
    businessId,
    branchId: reqBranch,
    isConsolidated: !branchRestricted,
    actorUid: effectiveActorUid(ctx),
    isAdmin: ctx.is_platform_admin,
    ctx,
  };
}

function mapApiKeyRow(r: AnalyticsApiKeyDbRow): AnalyticsApiKeyRecord {
  let scopes: AnalyticsScope[] = ['analytics:read'];
  try {
    const parsed = JSON.parse(r.scopes_json);
    scopes = normalizeScopes(parsed);
  } catch {
    scopes = ['analytics:read'];
  }
  return {
    id: r.id,
    business_id: r.business_id,
    branch_id: r.branch_id,
    name: r.name,
    key_prefix: r.key_prefix,
    scopes,
    active: Boolean(r.active),
    last_used_at: r.last_used_at,
    expires_at: r.expires_at,
    revoked_at: r.revoked_at,
    created_by: r.created_by,
    created_at: r.created_at,
  };
}

export const analyticsModule: WorkerModule = {
  name: 'analytics',
  register(router) {
    // 1. Cheap bounded read of incremental aggregate tables (never scans raw receipts)
    async function scopeAnalyticsIdempotencyKey(
      rawKey: string,
      idempotencyBusinessId: string,
      resourceBusinessId: string,
      branchId: string | null,
      operation: string,
      resourceId = ''
    ): Promise<string> {
      return sha256Hex(
        `${idempotencyBusinessId}:${resourceBusinessId}:${branchId ?? '__consolidated__'}:${operation}:${resourceId}:${rawKey}`
      );
    }

  router.get('/api/v2/analytics/aggregates', async ({ request, env, url }) => {
      const principal = await resolveAnalyticsPrincipal(request, env, {
        requiredScope: 'analytics:read',
        requestedBusinessId: url.searchParams.get('business_id'),
        requestedBranchId: url.searchParams.get('branch_id'),
      });
      const { fromDate, toDate } = clampDateRange(
        url.searchParams.get('from_date'),
        url.searchParams.get('to_date'),
        90
      );
      const limit = Math.max(
        1,
        Math.min(500, Math.trunc(Number(url.searchParams.get('limit') || 300)))
      );
      const branchId = principal.branchId;
      const includeStock = url.searchParams.get('include_stock') === '1';

      const skuSql = branchId
        ? `SELECT * FROM daily_sku_branch_summary
           WHERE business_id = ? AND branch_id = ? AND business_date BETWEEN ? AND ?
           ORDER BY business_date DESC, revenue_minor DESC
           LIMIT ?`
        : `SELECT * FROM daily_sku_branch_summary
           WHERE business_id = ? AND business_date BETWEEN ? AND ?
           ORDER BY business_date DESC, revenue_minor DESC
           LIMIT ?`;

      const catSql = branchId
        ? `SELECT * FROM daily_category_summary
           WHERE business_id = ? AND branch_id = ? AND business_date BETWEEN ? AND ?
           ORDER BY business_date DESC, revenue_minor DESC
           LIMIT ?`
        : `SELECT * FROM daily_category_summary
           WHERE business_id = ? AND business_date BETWEEN ? AND ?
           ORDER BY business_date DESC, revenue_minor DESC
           LIMIT ?`;

      const cashSql = branchId
        ? `SELECT * FROM daily_cash_summary
           WHERE business_id = ? AND branch_id = ? AND business_date BETWEEN ? AND ?
           ORDER BY business_date DESC
           LIMIT ?`
        : `SELECT * FROM daily_cash_summary
           WHERE business_id = ? AND business_date BETWEEN ? AND ?
           ORDER BY business_date DESC
           LIMIT ?`;

      const skuQuery = branchId
        ? env.DB.prepare(skuSql).bind(principal.businessId, branchId, fromDate, toDate, limit)
        : env.DB.prepare(skuSql).bind(principal.businessId, fromDate, toDate, limit);
      const catQuery = branchId
        ? env.DB.prepare(catSql).bind(principal.businessId, branchId, fromDate, toDate, limit)
        : env.DB.prepare(catSql).bind(principal.businessId, fromDate, toDate, limit);
      const cashQuery = branchId
        ? env.DB.prepare(cashSql).bind(principal.businessId, branchId, fromDate, toDate, limit)
        : env.DB.prepare(cashSql).bind(principal.businessId, fromDate, toDate, limit);

      const stockQuery = includeStock
        ? (branchId
            ? env.DB.prepare(
                `SELECT sl.sku_id, k.name AS sku_name, k.category, sl.branch_id,
                        sl.qty AS qty_on_hand, sl.reorder_level
                 FROM vendor_stock_levels sl
                 LEFT JOIN vendor_skus k ON k.business_id = sl.business_id AND k.id = sl.sku_id
                 WHERE sl.business_id = ? AND sl.branch_id = ? AND sl.deleted_at IS NULL
                 ORDER BY sl.updated_at DESC
                 LIMIT 300`
              )
                .bind(principal.businessId, branchId)
            : env.DB.prepare(
                `SELECT sl.sku_id, k.name AS sku_name, k.category, sl.branch_id,
                        sl.qty AS qty_on_hand, sl.reorder_level
                 FROM vendor_stock_levels sl
                 LEFT JOIN vendor_skus k ON k.business_id = sl.business_id AND k.id = sl.sku_id
                 WHERE sl.business_id = ? AND sl.deleted_at IS NULL
                 ORDER BY sl.updated_at DESC
                 LIMIT 300`
              ).bind(principal.businessId)
          )
            .all<SkuStockSnapshot>()
            .catch(() => ({ results: [] as SkuStockSnapshot[] }))
        : Promise.resolve({ results: [] as SkuStockSnapshot[] });

      const [skuRes, catRes, cashRes, stockRes] = await Promise.all([
        skuQuery.all<DailySkuBranchSummaryRow>(),
        catQuery.all<DailyCategorySummaryRow>(),
        cashQuery.all<DailyCashSummaryRow>(),
        stockQuery,
      ]);

      return jsonResponse({
        ok: true,
        business_id: principal.businessId,
        branch_id: branchId,
        from_date: fromDate,
        to_date: toDate,
        daily_sku_branch_summary: skuRes.results || [],
        daily_category_summary: catRes.results || [],
        daily_cash_summary: cashRes.results || [],
        ...(includeStock ? { stock_levels: stockRes.results || [] } : {}),
      });
    });

    // 2. Bounded read of probabilistic forecasts & model registry
    router.get('/api/v2/analytics/forecasts', async ({ request, env, url }) => {
      const principal = await resolveAnalyticsPrincipal(request, env, {
        requiredScope: 'analytics:read',
        requestedBusinessId: url.searchParams.get('business_id'),
        requestedBranchId: url.searchParams.get('branch_id'),
      });
      const entityType = cleanText(url.searchParams.get('entity_type'), 24);
      const granularity = cleanText(url.searchParams.get('granularity'), 16);
      const horizonRaw = url.searchParams.get('horizon');
      const horizon =
        horizonRaw && Number.isFinite(Number(horizonRaw))
          ? Math.trunc(Number(horizonRaw))
          : null;
      const limit = Math.max(
        1,
        Math.min(250, Math.trunc(Number(url.searchParams.get('limit') || 200)))
      );

      const clauses: string[] = [];
      const bindings: unknown[] = [principal.businessId];
      if (principal.branchId) {
        clauses.push('f.branch_id = ?');
        bindings.push(principal.branchId);
      }
      if (entityType) {
        clauses.push('f.entity_type = ?');
        bindings.push(entityType);
      }
      if (granularity && ['day', 'week', 'month'].includes(granularity)) {
        clauses.push('f.granularity = ?');
        bindings.push(granularity);
      }

      const [forecasts, modelsRes] = await Promise.all([
        (async (): Promise<ForecastRecord[]> => {
          if (horizon && horizon > 0) {
            const sliced = await env.DB.prepare(
              `SELECT * FROM (
                 SELECT f.*,
                        ROW_NUMBER() OVER (
                          PARTITION BY f.business_id, f.branch_id, f.entity_type,
                                       f.entity_id, f.granularity, f.model_version
                          ORDER BY f.forecast_date ASC
                        ) AS forecast_slice_rank
                 FROM forecasts f
                 WHERE f.business_id = ?
                   ${clauses.length ? `AND ${clauses.join(' AND ')}` : ''}
                   AND f.horizon = (
                     SELECT MAX(f2.horizon)
                     FROM forecasts f2
                     WHERE f2.business_id = f.business_id
                       AND f2.branch_id = f.branch_id
                       AND f2.entity_type = f.entity_type
                       AND f2.entity_id = f.entity_id
                       AND f2.granularity = f.granularity
                       AND f2.model_version = f.model_version
                   )
               )
               WHERE forecast_slice_rank <= ?
               ORDER BY generated_at DESC, horizon ASC, forecast_date ASC
               LIMIT ?`
            )
              .bind(...bindings, horizon, limit)
              .all<ForecastRecord & { forecast_slice_rank: number }>();
            return (sliced.results || []).map(({ forecast_slice_rank: _rank, ...row }) => ({
              ...row,
              horizon,
            }));
          }

          const allForecasts = await env.DB.prepare(
            `SELECT f.* FROM forecasts f
             WHERE f.business_id = ?
               ${clauses.length ? `AND ${clauses.join(' AND ')}` : ''}
             ORDER BY f.generated_at DESC, f.horizon ASC, f.forecast_date ASC
             LIMIT ?`
          )
            .bind(...bindings, limit)
            .all<ForecastRecord>();
          return allForecasts.results || [];
        })(),
        env.DB.prepare(
          `SELECT * FROM model_registry
           WHERE business_id IN (?, '*')
           ORDER BY created_at DESC
           LIMIT 30`
        )
          .bind(principal.businessId)
          .all<ModelRegistryRecord>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: principal.businessId,
        forecasts,
        models: modelsRes.results || [],
      });
    });

    // 3. List registered ML models
    router.get('/api/v2/analytics/models', async ({ request, env, url }) => {
      const principal = await resolveAnalyticsPrincipal(request, env, {
        requiredScope: 'analytics:read',
        requestedBusinessId: url.searchParams.get('business_id'),
        requestedBranchId: url.searchParams.get('branch_id'),
      });
      const res = await env.DB.prepare(
        `SELECT * FROM model_registry
         WHERE business_id IN (?, '*')
         ORDER BY created_at DESC
         LIMIT 50`
      )
        .bind(principal.businessId)
        .all<ModelRegistryRecord>();

      return jsonResponse({
        ok: true,
        business_id: principal.businessId,
        models: res.results || [],
      });
    });

    // 4. External Python pipeline / Admin ingest endpoint (strictly idempotent & bounded)
    router.post('/api/v2/analytics/ingest', async ({ request, env }) => {
      const body = await readJsonBody(request);
      const principal = await resolveAnalyticsPrincipal(request, env, {
        requiredScope: 'analytics:ingest',
        requestedBusinessId: body.business_id,
        requestedBranchId: cleanText(body.branch_id, 48),
      });
      const defaultBranchId = principal.branchId || cleanText(body.branch_id, 48) || 'main';
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = await scopeAnalyticsIdempotencyKey(rawIdempotencyKey, principal.businessId, principal.businessId, defaultBranchId, 'ingest');
      const replay = await checkIdempotencyReplay(
        env.DB,
        principal.businessId,
        idempotencyKey
      );
      if (replay) return jsonResponse(replay);

      const forecastsRaw = Array.isArray(body.forecasts) ? body.forecasts : [];
      const modelRaw =
        body.model && typeof body.model === 'object' && !Array.isArray(body.model)
          ? (body.model as Record<string, unknown>)
          : null;

      if (!modelRaw && forecastsRaw.length === 0) {
        throw new GuardError(
          400,
          'EMPTY_INGEST',
          'Provide at least a model registry entry or non-empty forecasts array.'
        );
      }
      if (principal.branchId) {
        if (modelRaw && !principal.isConsolidated) {
          throw new GuardError(
            403,
            'CONSOLIDATED_SCOPE_REQUIRED',
            'Business-wide model registry updates require consolidated analytics scope.'
          );
        }
        const hasForeignForecast = forecastsRaw.some((value) => {
          if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
          const rowBranchId = cleanText((value as Record<string, unknown>).branch_id, 48);
          return Boolean(rowBranchId && rowBranchId !== principal.branchId);
        });
        if (hasForeignForecast) {
          throw new GuardError(
            403,
            'BRANCH_SCOPE_MISMATCH',
            'A branch-scoped analytics principal cannot ingest forecasts for another branch.'
          );
        }
      }

      if (body.async_job === true) {
        const bus = new D1JobBus(env.DB);
        const queued = await bus.enqueue({
          business_id: principal.businessId,
          branch_id: defaultBranchId,
          type: 'forecast_ingest',
          payload: {
            source: 'api_ingest',
            model: modelRaw,
            forecasts: forecastsRaw,
          },
          idempotency_key: idempotencyKey,
        });
        return jsonResponse(
          {
            ok: true,
            queued: true,
            deduplicated: queued.deduplicated,
            job: queued.job,
          },
          202
        );
      }

      try {
        const result = await ingestForecastsAndModel(env.DB, {
          businessId: principal.businessId,
          defaultBranchId,
          actorUid: principal.actorUid,
          modelRaw,
          forecastsRaw,
          idempotencyKey,
          nowIso: new Date().toISOString(),
        });
        return jsonResponse(result, 201);
      } catch (err) {
        if (err instanceof AnalyticsDomainError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        rethrowDomainError(err);
      }
    });

    // 5. Incremental aggregate catch-up / job drain (bounded, idempotent)
    router.post('/api/v2/analytics/refresh', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      if (!['admin', 'owner', 'manager', 'accountant'].includes(ctx.role)) {
        throw new GuardError(403, 'FORBIDDEN', 'Read-only or cashier roles cannot run aggregate refresh.');
      }
      const analyticsScope = resolveAnalyticsBranchScope(ctx, undefined);
      if (analyticsScope !== '__consolidated__' && !ctx.is_platform_admin) {
        throw new GuardError(
          403,
          'CONSOLIDATED_SCOPE_REQUIRED',
          'Aggregate refresh is business-wide and requires consolidated analytics scope.'
        );
      }
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = await scopeAnalyticsIdempotencyKey(rawIdempotencyKey, businessId, businessId, null, 'refresh');
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const { fromDate, toDate } = clampDateRange(
        typeof body.from_date === 'string' ? body.from_date : null,
        typeof body.to_date === 'string' ? body.to_date : null,
        31
      );
      const nowIso = new Date().toISOString();
      const stats = await applyPendingAnalyticsForBusiness(env.DB, {
        businessId,
        fromDate,
        toDate,
        nowIso,
      });

      const result = {
        ok: true,
        business_id: businessId,
        from_date: fromDate,
        to_date: toDate,
        ...stats,
        refreshed_at: nowIso,
      };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'daily_sku_branch_summary',
          businessId,
          result,
          nowIso
        ),
      ]);
      return jsonResponse(result);
    });

    // 6. Scoped API Key Management (Owner / Admin only)
    router.get('/api/v2/analytics/api-keys', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      if (ctx.role !== 'owner' && !ctx.is_platform_admin) {
        throw new GuardError(403, 'FORBIDDEN', 'Only Business Owners or Admins can view analytics API keys.');
      }
      const includePlatform =
        ctx.is_platform_admin && url.searchParams.get('scope') === 'all';
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = ctx.is_platform_admin
        ? '__consolidated__'
        : resolveAnalyticsBranchScope(ctx, url.searchParams.get('branch_id') || undefined);

      const res = includePlatform
        ? await env.DB.prepare(
            `SELECT id, business_id, branch_id, name, key_prefix, scopes_json,
                    active, last_used_at, expires_at, revoked_at, created_by, created_at
             FROM analytics_api_keys
             ORDER BY created_at DESC
             LIMIT 100`
          ).all<AnalyticsApiKeyDbRow>()
        : branchScope === '__consolidated__'
          ? await env.DB.prepare(
              `SELECT id, business_id, branch_id, name, key_prefix, scopes_json,
                      active, last_used_at, expires_at, revoked_at, created_by, created_at
               FROM analytics_api_keys
               WHERE business_id = ?
               ORDER BY created_at DESC
               LIMIT 50`
            )
              .bind(businessId)
              .all<AnalyticsApiKeyDbRow>()
          : await env.DB.prepare(
              `SELECT id, business_id, branch_id, name, key_prefix, scopes_json,
                      active, last_used_at, expires_at, revoked_at, created_by, created_at
               FROM analytics_api_keys
               WHERE business_id = ? AND branch_id = ?
               ORDER BY created_at DESC
               LIMIT 50`
            )
              .bind(businessId, branchScope)
              .all<AnalyticsApiKeyDbRow>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        api_keys: (res.results || []).map(mapApiKeyRow),
      });
    });

    router.post('/api/v2/analytics/api-keys', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      if (ctx.role !== 'owner' && !ctx.is_platform_admin) {
        throw new GuardError(403, 'FORBIDDEN', 'Only Business Owners or Admins can create analytics API keys.');
      }
      const body = await readJsonBody(request);
      const requestedBiz = cleanText(body.business_id, 96);
      let targetBusinessId: string;
      if (requestedBiz === '*') {
        if (!ctx.is_platform_admin) {
          throw new GuardError(403, 'FORBIDDEN', 'Only Platform Admins can issue platform-wide (*) analytics keys.');
        }
        targetBusinessId = '*';
      } else {
        targetBusinessId = ctx.is_platform_admin
          ? resolvePlatformTargetBusinessId(ctx, requestedBiz)
          : resolveBusinessId(ctx, requestedBiz);
      }

      const requestedBranchId = cleanText(body.branch_id, 48);
      const branchScope =
        ctx.is_platform_admin || targetBusinessId === '*'
          ? '__consolidated__'
          : resolveAnalyticsBranchScope(ctx, requestedBranchId || undefined);
      const branchId =
        targetBusinessId === '*' || branchScope === '__consolidated__' ? null : branchScope;
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = await scopeAnalyticsIdempotencyKey(rawIdempotencyKey, ctx.business_id, targetBusinessId, branchId, 'api-key:create');
      const replay = await checkIdempotencyReplay(env.DB, ctx.business_id, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const name = cleanText(body.name, 80);
      if (!name) {
        throw new GuardError(400, 'MISSING_KEY_NAME', 'name is required for the analytics API key.');
      }

      const scopes = normalizeScopes(body.scopes);
      const expiresDays =
        body.expires_in_days !== undefined && body.expires_in_days !== null && body.expires_in_days !== ''
          ? Math.max(1, Math.min(730, Math.trunc(Number(body.expires_in_days))))
          : 180;
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + expiresDays * 86_400_000).toISOString();

      const { plaintext, prefix } = generateAnalyticsSecretToken();
      const keyHash = await sha256Hex(plaintext);
      const keyId = nextId('mzak');

      const record: AnalyticsApiKeyRecord = {
        id: keyId,
        business_id: targetBusinessId,
        branch_id: branchId,
        name,
        key_prefix: prefix,
        scopes,
        active: true,
        last_used_at: null,
        expires_at: expiresAt,
        revoked_at: null,
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
      };

      const result = {
        ok: true,
        api_key: record,
        plaintext_token: plaintext,
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO analytics_api_keys (
              id, business_id, branch_id, name, key_prefix, key_hash, scopes_json,
              active, last_used_at, expires_at, revoked_at, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, NULL, ?, ?)`
          )
          .bind(
            keyId,
            targetBusinessId,
            branchId,
            name,
            prefix,
            keyHash,
            JSON.stringify(scopes),
            expiresAt,
            record.created_by,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          ctx.business_id,
          idempotencyKey,
          'analytics_api_keys',
          keyId,
          { ok: true, api_key: record, deduplicated: true },
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    router.post('/api/v2/analytics/api-keys/:id/revoke', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      if (ctx.role !== 'owner' && !ctx.is_platform_admin) {
        throw new GuardError(403, 'FORBIDDEN', 'Only Business Owners or Admins can revoke analytics API keys.');
      }
      const body = await readJsonBody(request);
      const keyId = cleanText(params.id, 64);
      if (!keyId) {
        throw new GuardError(400, 'MISSING_KEY_ID', 'API key id is required.');
      }
      const existing = await env.DB.prepare(
        'SELECT id, business_id, branch_id FROM analytics_api_keys WHERE id = ? LIMIT 1'
      )
        .bind(keyId)
        .first<{ id: string; business_id: string; branch_id: string | null }>();

      if (!existing) {
        throw new GuardError(404, 'API_KEY_NOT_FOUND', 'Analytics API key not found.');
      }
      if (!ctx.is_platform_admin && existing.business_id !== ctx.business_id) {
        throw new GuardError(403, 'FORBIDDEN', 'Tenancy violation: cannot revoke another business key.');
      }
      const revokeUrl = new URL(request.url);
      const requestedBranchId = cleanText(body.branch_id, 48) || revokeUrl.searchParams.get('branch_id');
      const branchScope = ctx.is_platform_admin
        ? '__consolidated__'
        : resolveAnalyticsBranchScope(ctx, requestedBranchId || undefined);
      if (branchScope !== '__consolidated__' && existing.branch_id !== branchScope) {
        throw new GuardError(404, 'API_KEY_NOT_FOUND', 'Analytics API key not found in the active branch scope.');
      }
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = await scopeAnalyticsIdempotencyKey(rawIdempotencyKey, ctx.business_id, existing.business_id, existing.branch_id, 'api-key:revoke', keyId);
      const replay = await checkIdempotencyReplay(env.DB, ctx.business_id, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const nowIso = new Date().toISOString();
      const result = {
        ok: true,
        id: keyId,
        revoked_at: nowIso,
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `UPDATE analytics_api_keys
             SET active = 0, revoked_at = COALESCE(revoked_at, ?)
             WHERE id = ? AND business_id = ? AND branch_id IS ?`
          )
          .bind(nowIso, keyId, existing.business_id, existing.branch_id),
        buildIdempotencyStatement(
          env.DB,
          ctx.business_id,
          idempotencyKey,
          'analytics_api_keys',
          keyId,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result);
    });

    // 7. Effective-dated Kenyan public holiday, school term & month-end calendar rules (bounded read + idempotent write)
    router.get('/api/v2/analytics/calendar-rules', async ({ request, env, url }) => {
      const principal = await resolveAnalyticsPrincipal(request, env, {
        requiredScope: 'analytics:read',
        requestedBusinessId: url.searchParams.get('business_id'),
        requestedBranchId: url.searchParams.get('branch_id'),
      });
      const eventType = cleanText(url.searchParams.get('event_type'), 24);
      const clauses = ["business_id IN (?, '*')", 'active = 1'];
      const bindings: unknown[] = [principal.businessId];
      if (principal.branchId) {
        clauses.push("branch_id IN (?, '*')");
        bindings.push(principal.branchId);
      }
      if (eventType && ['public_holiday', 'school_term', 'month_end'].includes(eventType)) {
        clauses.push('event_type = ?');
        bindings.push(eventType);
      }

      const res = await env.DB.prepare(
        `SELECT id, business_id, branch_id, event_type, name, effective_from, effective_to,
                weight, verification_status, active, notes, created_by, created_at, updated_at
         FROM forecast_calendar_rules
         WHERE ${clauses.join(' AND ')}
         ORDER BY effective_from ASC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<{
          id: string;
          business_id: string;
          branch_id: string;
          event_type: CalendarRuleEventType;
          name: string;
          effective_from: string;
          effective_to: string | null;
          weight: number;
          verification_status: 'NEEDS_VERIFICATION' | 'VERIFIED';
          active: number;
          notes: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        }>()
        .catch(() => ({ results: [] }));

      const calendarRules: ForecastCalendarRuleRecord[] = (res.results || []).map((r) => ({
        ...r,
        active: Boolean(r.active),
      }));

      return jsonResponse({
        ok: true,
        business_id: principal.businessId,
        calendar_rules: calendarRules,
      });
    });

    router.post('/api/v2/analytics/calendar-rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      if (ctx.role !== 'owner' && !ctx.is_platform_admin) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          'Only Business Owners or Platform Admins can manage forecast calendar rules.'
        );
      }
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranchId = cleanText(body.branch_id, 48);
      const branchScope = resolveConsolidatedOrBranchScope(
        ctx,
        requestedBranchId && requestedBranchId !== '*' ? requestedBranchId : undefined
      );
      if (requestedBranchId === '*' && branchScope !== '__consolidated__') {
        throw new GuardError(
          403,
          'CONSOLIDATED_SCOPE_REQUIRED',
          'Only consolidated analytics scope can create a business-wide calendar rule.'
        );
      }
      const branchId =
        requestedBranchId === '*' || branchScope === '__consolidated__' ? '*' : branchScope;
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = await scopeAnalyticsIdempotencyKey(rawIdempotencyKey, ctx.business_id, businessId, branchId, 'calendar-rule:create');
      const replay = await checkIdempotencyReplay(env.DB, ctx.business_id, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventType = cleanText(body.event_type, 24) as CalendarRuleEventType;
      if (!['public_holiday', 'school_term', 'month_end'].includes(eventType)) {
        throw new GuardError(
          400,
          'INVALID_EVENT_TYPE',
          'event_type must be public_holiday, school_term, or month_end.'
        );
      }
      const name = cleanText(body.name, 120);
      if (!name) {
        throw new GuardError(400, 'MISSING_RULE_NAME', 'name is required.');
      }
      const effectiveFrom = cleanText(body.effective_from, 10);
      if (!effectiveFrom || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new GuardError(400, 'INVALID_DATE', 'effective_from must be YYYY-MM-DD.');
      }
      const effectiveToRaw = cleanText(body.effective_to, 10);
      const effectiveTo = effectiveToRaw
        ? /^\d{4}-\d{2}-\d{2}$/.test(effectiveToRaw)
          ? effectiveToRaw
          : (() => {
              throw new GuardError(400, 'INVALID_DATE', 'effective_to must be YYYY-MM-DD.');
            })()
        : effectiveFrom;
      if (effectiveTo < effectiveFrom) {
        throw new GuardError(
          400,
          'INVALID_DATE_RANGE',
          'effective_to cannot be before effective_from.'
        );
      }

      const verificationStatus =
        String(body.verification_status || 'NEEDS_VERIFICATION').toUpperCase() === 'VERIFIED'
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';
      const weight =
        body.weight !== undefined && Number.isFinite(Number(body.weight))
          ? Math.max(0.1, Math.min(5, Number(body.weight)))
          : 1.0;
      const notes = cleanText(body.notes, 240) || null;
      const nowIso = new Date().toISOString();
      const ruleId = nextId('fcal');
      const actorUid = effectiveActorUid(ctx);

      const rule: ForecastCalendarRuleRecord = {
        id: ruleId,
        business_id: businessId,
        branch_id: branchId,
        event_type: eventType,
        name,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        weight,
        verification_status: verificationStatus,
        active: true,
        notes,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, rule };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO forecast_calendar_rules (
              id, business_id, branch_id, event_type, name, effective_from, effective_to,
              weight, verification_status, active, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
          )
          .bind(
            rule.id,
            rule.business_id,
            rule.branch_id,
            rule.event_type,
            rule.name,
            rule.effective_from,
            rule.effective_to,
            rule.weight,
            rule.verification_status,
            rule.notes,
            actorUid,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          ctx.business_id,
          idempotencyKey,
          'forecast_calendar_rules',
          rule.id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });
  },
};
