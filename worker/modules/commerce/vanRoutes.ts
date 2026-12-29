import {
  buildCommissionPayoutJournalInput,
  buildVanLoadJournalInput,
  buildVanReconcileJournalInput,
  buildVanReturnJournalInput,
  buildVanSaleJournalInput,
} from '../../../src/shared/commerce/accountingEngine.ts';
import {
  asIntMinor,
  priceCommerceOrderLines,
  resolveEffectivePriceLevel,
} from '../../../src/shared/commerce/pricingEngine.ts';
import type {
  CommerceOrderLineInput,
  CommissionEntryRecord,
  CommissionRuleRecord,
  SalesRepRecord,
  SalesTerritoryRecord,
  VanLoadLineRecord,
  VanLoadRecord,
  VanRouteRecord,
  VanSaleRecord,
} from '../../../src/shared/commerce/types.ts';
import type { KraTaxTypeCode } from '../../../src/shared/types.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  issueSkuStockForOperations,
  nextId,
  readJsonBody,
  receiveSkuStockForOperationsBatch,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  resolveLegalEntityId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import { assertPosCreditLimitAllowed } from '../customerLedger/routes.ts';
import type { ModuleRouter } from '../registry.ts';
import { ensureCommerceCoaAccounts } from './consumerPublish.ts';
import {
  buildArInvoiceInsertStatement,
  cleanInt,
  cleanIsoDate,
  cleanNum,
  loadActiveSkusMap,
  loadPricingContext,
  makeDocNo,
  prepareRepCommissionAccrual,
} from './helpers.ts';

export function registerCommerceVanAndRepRoutes(router: ModuleRouter): void {
  // ---------- Sales Territories ----------
  router.get('/api/v2/commerce/territories', async ({ request, env, url }) => {
    const ctx = await requireBusiness(request, env);
    const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
    const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), {
      allowStar: true,
    });
    requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
    const res =
      branchScope === '__consolidated__'
        ? await env.DB.prepare(
            `SELECT * FROM commerce_sales_territories
             WHERE business_id = ?
             ORDER BY name ASC
             LIMIT 100`
          )
            .bind(businessId)
            .all<SalesTerritoryRecord>()
        : await env.DB.prepare(
            `SELECT * FROM commerce_sales_territories
             WHERE business_id = ? AND branch_id IN (?, 'main', '*')
             ORDER BY name ASC
             LIMIT 100`
          )
            .bind(businessId, branchScope)
            .all<SalesTerritoryRecord>();
    return jsonResponse({ ok: true, business_id: businessId, territories: res.results || [] });
  });

  router.post('/api/v2/commerce/territories', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const body = await readJsonBody(request);
    const businessId = resolveBusinessId(ctx, body.business_id);
    const branchId = resolveBranchId(ctx, body.branch_id);
    requirePermission(ctx, 'branches.manage', branchId);
    const idempotencyKey = requireIdempotencyKey(request, body);
    const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
    if (replay) return jsonResponse(replay);

    const code = String(body.territory_code || '').trim().toUpperCase().slice(0, 32);
    const name = cleanText(body.name, 100);
    if (!code || !name) {
      throw new GuardError(400, 'INVALID_TERRITORY', 'territory_code and name are required.');
    }

    const territoryIdInput = cleanText(body.id, 64);
    const conflictRes = await env.DB.prepare(
      'SELECT id, branch_id FROM commerce_sales_territories WHERE business_id = ? AND (territory_code = ? OR id = ?) LIMIT 5'
    )
      .bind(businessId, code, territoryIdInput || '__none__')
      .all<{ id: string; branch_id: string }>();
    for (const existing of conflictRes.results || []) {
      if (existing.branch_id !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Sales territory belongs to another branch.');
      }
    }

    const id = territoryIdInput || nextId('terr');
    const nowIso = new Date().toISOString();
    const territory: SalesTerritoryRecord = {
      id,
      business_id: businessId,
      branch_id: branchId,
      territory_code: code,
      name,
      county: cleanText(body.county, 64),
      region: cleanText(body.region, 64),
      active: body.active === false || body.active === 0 ? 0 : 1,
    };
    const result = { ok: true, territory };

    await runBatches(env.DB, [
      env.DB.prepare(
        `INSERT INTO commerce_sales_territories (
          id, business_id, branch_id, territory_code, name, county, region, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, territory_code) DO UPDATE SET
          name = excluded.name,
          county = excluded.county,
          region = excluded.region,
          active = excluded.active,
          updated_at = excluded.updated_at
        WHERE commerce_sales_territories.branch_id = excluded.branch_id`
      ).bind(
        territory.id,
        businessId,
        branchId,
        territory.territory_code,
        territory.name,
        territory.county,
        territory.region,
        territory.active,
        nowIso,
        nowIso
      ),
      buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_sales_territories', territory.id, result, nowIso),
    ]);

    return jsonResponse(result, 201);
  });

  // ---------- Sales Representatives ----------
  router.get('/api/v2/commerce/reps', async ({ request, env, url }) => {
    const ctx = await requireBusiness(request, env);
    const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
    const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), {
      allowStar: true,
    });
    requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
    const res =
      branchScope === '__consolidated__'
        ? await env.DB.prepare(
            `SELECT * FROM commerce_sales_reps
             WHERE business_id = ?
             ORDER BY full_name ASC
             LIMIT 150`
          )
            .bind(businessId)
            .all<SalesRepRecord>()
        : await env.DB.prepare(
            `SELECT * FROM commerce_sales_reps
             WHERE business_id = ? AND branch_id IN (?, 'main', '*')
             ORDER BY full_name ASC
             LIMIT 150`
          )
            .bind(businessId, branchScope)
            .all<SalesRepRecord>();
    return jsonResponse({ ok: true, business_id: businessId, reps: res.results || [] });
  });

  router.post('/api/v2/commerce/reps', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const body = await readJsonBody(request);
    const businessId = resolveBusinessId(ctx, body.business_id);
    const branchId = resolveBranchId(ctx, body.branch_id);
    requirePermission(ctx, 'branches.manage', branchId);
    const idempotencyKey = requireIdempotencyKey(request, body);
    const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
    if (replay) return jsonResponse(replay);

    const repCode = String(body.rep_code || '').trim().toUpperCase().slice(0, 32);
    const fullName = cleanText(body.full_name, 100);
    if (!repCode || !fullName) {
      throw new GuardError(400, 'INVALID_REP', 'rep_code and full_name are required.');
    }

    const territoryId = cleanText(body.territory_id, 64);
    const defaultPriceLevelId = cleanText(body.default_price_level_id, 64);
    const staffUid = cleanText(body.staff_uid, 80);

    if (territoryId) {
      const terr = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_sales_territories WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, territoryId)
        .first<{ id: string; branch_id: string }>();
      if (!terr) throw new GuardError(404, 'TERRITORY_NOT_FOUND', 'Sales territory not found.');
      if (terr.branch_id !== branchId && terr.branch_id !== 'main' && terr.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Sales territory belongs to another branch.');
      }
    }
    if (defaultPriceLevelId) {
      const lvl = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND (id = ? OR UPPER(level_code) = UPPER(?)) LIMIT 1'
      )
        .bind(businessId, defaultPriceLevelId, defaultPriceLevelId)
        .first<{ id: string; branch_id: string }>();
      if (!lvl) throw new GuardError(404, 'PRICE_LEVEL_NOT_FOUND', 'Default price level not found.');
      if (lvl.branch_id !== branchId && lvl.branch_id !== 'main' && lvl.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Default price level belongs to another branch.');
      }
    }
    if (staffUid) {
      const [staffRow, bizOwnerRow, roleRow] = await Promise.all([
        env.DB.prepare('SELECT id FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1')
          .bind(businessId, staffUid)
          .first<{ id: string }>(),
        env.DB.prepare('SELECT id FROM businesses WHERE id = ? AND owner_uid = ? LIMIT 1')
          .bind(businessId, staffUid)
          .first<{ id: string }>(),
        env.DB.prepare(
          'SELECT id FROM role_assignments WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?) LIMIT 1'
        )
          .bind(businessId, staffUid, staffUid)
          .first<{ id: string }>(),
      ]);
      if (!staffRow && !bizOwnerRow && !roleRow) {
        throw new GuardError(404, 'STAFF_NOT_FOUND', 'Referenced staff user does not belong to this business.');
      }
    }

    const repIdInput = cleanText(body.id, 64);
    const conflictRes = await env.DB.prepare(
      'SELECT id, branch_id FROM commerce_sales_reps WHERE business_id = ? AND (rep_code = ? OR id = ?) LIMIT 5'
    )
      .bind(businessId, repCode, repIdInput || '__none__')
      .all<{ id: string; branch_id: string }>();
    for (const existing of conflictRes.results || []) {
      if (existing.branch_id !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Sales rep belongs to another branch.');
      }
    }

    const rep: SalesRepRecord = {
      id: repIdInput || nextId('rep'),
      business_id: businessId,
      branch_id: branchId,
      rep_code: repCode,
      staff_uid: staffUid,
      full_name: fullName,
      phone: cleanText(body.phone, 32),
      territory_id: territoryId,
      default_price_level_id: defaultPriceLevelId,
      active: body.active === false || body.active === 0 ? 0 : 1,
    };
    const nowIso = new Date().toISOString();
    const result = { ok: true, rep };

    await runBatches(env.DB, [
      env.DB.prepare(
        `INSERT INTO commerce_sales_reps (
          id, business_id, branch_id, rep_code, staff_uid, full_name, phone,
          territory_id, default_price_level_id, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, rep_code) DO UPDATE SET
          staff_uid = excluded.staff_uid,
          full_name = excluded.full_name,
          phone = excluded.phone,
          territory_id = excluded.territory_id,
          default_price_level_id = excluded.default_price_level_id,
          active = excluded.active,
          updated_at = excluded.updated_at
        WHERE commerce_sales_reps.branch_id = excluded.branch_id`
      ).bind(
        rep.id,
        businessId,
        branchId,
        rep.rep_code,
        rep.staff_uid,
        rep.full_name,
        rep.phone,
        rep.territory_id,
        rep.default_price_level_id,
        rep.active,
        nowIso,
        nowIso
      ),
      buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_sales_reps', rep.id, result, nowIso),
    ]);

    return jsonResponse(result, 201);
  });

  // ---------- Commission Rules & Entries ----------
  router.get('/api/v2/commerce/commission-rules', async ({ request, env, url }) => {
    const ctx = await requireBusiness(request, env);
    const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
    const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), {
      allowStar: true,
    });
    requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
    const res =
      branchScope === '__consolidated__'
        ? await env.DB.prepare(
            `SELECT * FROM commerce_commission_rules
             WHERE business_id = ?
             ORDER BY effective_from DESC
             LIMIT 100`
          )
            .bind(businessId)
            .all<CommissionRuleRecord>()
        : await env.DB.prepare(
            `SELECT * FROM commerce_commission_rules
             WHERE business_id = ? AND branch_id IN (?, 'main', '*')
             ORDER BY effective_from DESC
             LIMIT 100`
          )
            .bind(businessId, branchScope)
            .all<CommissionRuleRecord>();
    return jsonResponse({ ok: true, business_id: businessId, rules: res.results || [] });
  });

  router.post('/api/v2/commerce/commission-rules', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const body = await readJsonBody(request);
    const businessId = resolveBusinessId(ctx, body.business_id);
    const branchId = resolveBranchId(ctx, body.branch_id);
    requirePermission(ctx, 'branches.manage', branchId);
    const idempotencyKey = requireIdempotencyKey(request, body);
    const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
    if (replay) return jsonResponse(replay);

    const ruleName = cleanText(body.rule_name, 120);
    const rateBps = cleanInt(body.rate_bps, 0);
    if (!ruleName || rateBps < 0 || rateBps > 10000) {
      throw new GuardError(400, 'INVALID_COMMISSION_RULE', 'rule_name and valid rate_bps (0..10000) are required.');
    }
    const repId = cleanText(body.rep_id, 64);
    const territoryId = cleanText(body.territory_id, 64);
    const priceLevelId = cleanText(body.price_level_id, 64);

    if (repId) {
      const rep = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_sales_reps WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, repId)
        .first<{ id: string; branch_id: string }>();
      if (!rep) throw new GuardError(404, 'REP_NOT_FOUND', 'Sales rep not found.');
      if (rep.branch_id !== branchId && rep.branch_id !== 'main' && rep.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Sales rep belongs to another branch.');
      }
    }
    if (territoryId) {
      const terr = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_sales_territories WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, territoryId)
        .first<{ id: string; branch_id: string }>();
      if (!terr) throw new GuardError(404, 'TERRITORY_NOT_FOUND', 'Sales territory not found.');
      if (terr.branch_id !== branchId && terr.branch_id !== 'main' && terr.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Sales territory belongs to another branch.');
      }
    }
    if (priceLevelId) {
      const lvl = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND (id = ? OR UPPER(level_code) = UPPER(?)) LIMIT 1'
      )
        .bind(businessId, priceLevelId, priceLevelId)
        .first<{ id: string; branch_id: string }>();
      if (!lvl) throw new GuardError(404, 'PRICE_LEVEL_NOT_FOUND', 'Price level not found.');
      if (lvl.branch_id !== branchId && lvl.branch_id !== 'main' && lvl.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Price level belongs to another branch.');
      }
    }

    const ruleIdInput = cleanText(body.id, 64);
    if (ruleIdInput) {
      const existing = await env.DB.prepare(
        'SELECT branch_id FROM commerce_commission_rules WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, ruleIdInput)
        .first<{ branch_id: string }>();
      if (existing && existing.branch_id !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Commission rule belongs to another branch.');
      }
    }

    const basis = body.basis === 'GROSS_MARGIN' ? 'GROSS_MARGIN' : 'NET_SALES';
    const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
    const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, effectiveFrom) : null;
    const verStatus = body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
    const id = ruleIdInput || nextId('crule');
    const nowIso = new Date().toISOString();

    const rule: CommissionRuleRecord = {
      id,
      business_id: businessId,
      branch_id: branchId,
      rule_name: ruleName,
      rep_id: repId,
      territory_id: territoryId,
      price_level_id: priceLevelId,
      category: cleanText(body.category, 64),
      rate_bps: rateBps,
      basis,
      min_margin_bps: Math.max(0, cleanInt(body.min_margin_bps, 0)),
      effective_from: effectiveFrom,
      effective_to: effectiveTo,
      verification_status: verStatus,
      active: body.active === false || body.active === 0 ? 0 : 1,
      notes: cleanText(body.notes, 200),
    };
    const result = { ok: true, rule };

    await runBatches(env.DB, [
      env.DB.prepare(
        `INSERT INTO commerce_commission_rules (
          id, business_id, branch_id, rule_name, rep_id, territory_id, price_level_id,
          category, rate_bps, basis, min_margin_bps, effective_from, effective_to,
          verification_status, active, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, id) DO UPDATE SET
          rule_name = excluded.rule_name,
          rate_bps = excluded.rate_bps,
          basis = excluded.basis,
          min_margin_bps = excluded.min_margin_bps,
          effective_to = excluded.effective_to,
          verification_status = excluded.verification_status,
          active = excluded.active,
          updated_at = excluded.updated_at
        WHERE commerce_commission_rules.branch_id = excluded.branch_id`
      ).bind(
        rule.id,
        businessId,
        branchId,
        rule.rule_name,
        rule.rep_id,
        rule.territory_id,
        rule.price_level_id,
        rule.category,
        rule.rate_bps,
        rule.basis,
        rule.min_margin_bps,
        rule.effective_from,
        rule.effective_to,
        rule.verification_status,
        rule.active,
        rule.notes,
        effectiveActorUid(ctx),
        nowIso,
        nowIso
      ),
      buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_commission_rules', rule.id, result, nowIso),
    ]);

    return jsonResponse(result, 201);
  });

  router.get('/api/v2/commerce/commissions', async ({ request, env, url }) => {
    const ctx = await requireBusiness(request, env);
    const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
    const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
    requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
    const statusFilter = cleanText(url.searchParams.get('status'), 24);
    const res =
      branchScope === '__consolidated__'
        ? statusFilter
          ? await env.DB.prepare(
              `SELECT * FROM commerce_commission_entries
               WHERE business_id = ? AND status = ?
               ORDER BY order_date DESC, created_at DESC
               LIMIT 150`
            )
              .bind(businessId, statusFilter)
              .all<CommissionEntryRecord>()
          : await env.DB.prepare(
              `SELECT * FROM commerce_commission_entries
               WHERE business_id = ?
               ORDER BY order_date DESC, created_at DESC
               LIMIT 150`
            )
              .bind(businessId)
              .all<CommissionEntryRecord>()
        : statusFilter
          ? await env.DB.prepare(
              `SELECT * FROM commerce_commission_entries
               WHERE business_id = ? AND branch_id = ? AND status = ?
               ORDER BY order_date DESC, created_at DESC
               LIMIT 150`
            )
              .bind(businessId, branchScope, statusFilter)
              .all<CommissionEntryRecord>()
          : await env.DB.prepare(
              `SELECT * FROM commerce_commission_entries
               WHERE business_id = ? AND branch_id = ?
               ORDER BY order_date DESC, created_at DESC
               LIMIT 150`
            )
              .bind(businessId, branchScope)
              .all<CommissionEntryRecord>();
    return jsonResponse({ ok: true, business_id: businessId, commissions: res.results || [] });
  });

  router.post('/api/v2/commerce/commissions/:id/pay', async ({ request, env, params }) => {
    const ctx = await requireBusiness(request, env);
    const body = await readJsonBody(request);
    const businessId = resolveBusinessId(ctx, body.business_id);
    const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
    requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
    const idempotencyKey = requireIdempotencyKey(request, body);
    const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
    if (replay) return jsonResponse(replay);

    const entry = await env.DB.prepare(
      `SELECT * FROM commerce_commission_entries
       WHERE business_id = ? AND id = ?
       LIMIT 1`
    )
      .bind(businessId, params.id)
      .first<CommissionEntryRecord>();
    if (!entry) throw new GuardError(404, 'NOT_FOUND', 'Commission entry not found.');
    const branchId = resolveBranchId(ctx, entry.branch_id);
    if (body.branch_id !== undefined && resolveBranchId(ctx, body.branch_id) !== branchId) {
      throw new GuardError(403, 'FORBIDDEN', 'Commission entry belongs to another branch.');
    }
    if (entry.status !== 'ACCRUED') {
      throw new GuardError(409, 'INVALID_STATUS', `Commission entry is already ${entry.status}.`);
    }

    await ensureCommerceCoaAccounts(env.DB, businessId);
    const repRow = await env.DB.prepare(
      'SELECT full_name FROM commerce_sales_reps WHERE business_id = ? AND id = ? LIMIT 1'
    )
      .bind(businessId, entry.rep_id)
      .first<{ full_name: string }>();

    const paidDate = cleanIsoDate(body.paid_date, todayIsoDate());
    const paymentMethod = cleanText(body.payment_method, 24) || 'mpesa';
    const paymentRef = cleanText(body.payment_reference, 80);
    const legalEntityId = resolveLegalEntityId(ctx, branchId);
    const nowIso = new Date().toISOString();

    const journalInput = buildCommissionPayoutJournalInput({
      business_id: businessId,
      legal_entity_id: legalEntityId,
      branch_id: branchId,
      commission_id: entry.id,
      rep_name: repRow?.full_name || entry.rep_id,
      paid_date: paidDate,
      payment_method: paymentMethod,
      commission_minor: entry.commission_minor,
      actor_uid: effectiveActorUid(ctx),
    });

    try {
      const built = await buildJournalStatementsForBusiness(
        env.DB,
        businessId,
        journalInput,
        idempotencyKey
      );
      const result = {
        ok: true,
        commission_id: entry.id,
        status: 'PAID',
        payout_journal_id: built.journal_id,
      };
      await runBatches(env.DB, [
        ...built.statements,
        env.DB.prepare(
          `UPDATE commerce_commission_entries
           SET status = 'PAID', payout_journal_id = ?, paid_at = ?, payment_method = ?,
               payment_reference = ?, updated_at = ?
           WHERE business_id = ? AND id = ? AND branch_id = ?`
        ).bind(built.journal_id, paidDate, paymentMethod, paymentRef, nowIso, businessId, entry.id, entry.branch_id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_commission_entries', entry.id, result, nowIso),
      ]);
      return jsonResponse(result);
    } catch (err) {
      rethrowDomainError(err);
    }
  });

  // ---------- Van Sales & Route Accounting ----------
  router.get('/api/v2/commerce/van-routes', async ({ request, env, url }) => {
    const ctx = await requireBusiness(request, env);
    const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
    const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), {
      allowStar: true,
    });
    requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
    const res =
      branchScope === '__consolidated__'
        ? await env.DB.prepare(
            `SELECT * FROM commerce_van_routes
             WHERE business_id = ?
             ORDER BY name ASC
             LIMIT 100`
          )
            .bind(businessId)
            .all<VanRouteRecord>()
        : await env.DB.prepare(
            `SELECT * FROM commerce_van_routes
             WHERE business_id = ? AND branch_id IN (?, 'main', '*')
             ORDER BY name ASC
             LIMIT 100`
          )
            .bind(businessId, branchScope)
            .all<VanRouteRecord>();
    return jsonResponse({ ok: true, business_id: businessId, routes: res.results || [] });
  });

  router.post('/api/v2/commerce/van-routes', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const body = await readJsonBody(request);
    const businessId = resolveBusinessId(ctx, body.business_id);
    const branchId = resolveBranchId(ctx, body.branch_id);
    requirePermission(ctx, 'branches.manage', branchId);
    const idempotencyKey = requireIdempotencyKey(request, body);
    const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
    if (replay) return jsonResponse(replay);

    const routeCode = String(body.route_code || '').trim().toUpperCase().slice(0, 32);
    const name = cleanText(body.name, 100);
    if (!routeCode || !name) {
      throw new GuardError(400, 'INVALID_ROUTE', 'route_code and name are required.');
    }

    const territoryId = cleanText(body.territory_id, 64);
    const repId = cleanText(body.rep_id, 64);
    if (territoryId) {
      const terr = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_sales_territories WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, territoryId)
        .first<{ id: string; branch_id: string }>();
      if (!terr) throw new GuardError(404, 'TERRITORY_NOT_FOUND', 'Sales territory not found.');
      if (terr.branch_id !== branchId && terr.branch_id !== 'main' && terr.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Sales territory belongs to another branch.');
      }
    }
    if (repId) {
      const rep = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_sales_reps WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, repId)
        .first<{ id: string; branch_id: string }>();
      if (!rep) throw new GuardError(404, 'REP_NOT_FOUND', 'Sales rep not found.');
      if (rep.branch_id !== branchId && rep.branch_id !== 'main' && rep.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Sales rep belongs to another branch.');
      }
    }

    const routeIdInput = cleanText(body.id, 64);
    const conflictRes = await env.DB.prepare(
      'SELECT id, branch_id FROM commerce_van_routes WHERE business_id = ? AND (route_code = ? OR id = ?) LIMIT 5'
    )
      .bind(businessId, routeCode, routeIdInput || '__none__')
      .all<{ id: string; branch_id: string }>();
    for (const existing of conflictRes.results || []) {
      if (existing.branch_id !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Van route belongs to another branch.');
      }
    }

    const route: VanRouteRecord = {
      id: routeIdInput || nextId('vroute'),
      business_id: businessId,
      branch_id: branchId,
      route_code: routeCode,
      name,
      vehicle_plate: cleanText(body.vehicle_plate, 24),
      territory_id: territoryId,
      rep_id: repId,
      active: body.active === false || body.active === 0 ? 0 : 1,
    };
    const nowIso = new Date().toISOString();
    const result = { ok: true, route };

    await runBatches(env.DB, [
      env.DB.prepare(
        `INSERT INTO commerce_van_routes (
          id, business_id, branch_id, route_code, name, vehicle_plate,
          territory_id, rep_id, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, route_code) DO UPDATE SET
          name = excluded.name,
          vehicle_plate = excluded.vehicle_plate,
          territory_id = excluded.territory_id,
          rep_id = excluded.rep_id,
          active = excluded.active,
          updated_at = excluded.updated_at
        WHERE commerce_van_routes.branch_id = excluded.branch_id`
      ).bind(
        route.id,
        businessId,
        branchId,
        route.route_code,
        route.name,
        route.vehicle_plate,
        route.territory_id,
        route.rep_id,
        route.active,
        nowIso,
        nowIso
      ),
      buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_van_routes', route.id, result, nowIso),
    ]);

    return jsonResponse(result, 201);
  });

  router.get('/api/v2/commerce/van-loads', async ({ request, env, url }) => {
    const ctx = await requireBusiness(request, env);
    const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
    const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
    requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);

    const [loadsRes, linesRes, salesRes] =
      branchScope === '__consolidated__'
        ? await Promise.all([
            env.DB.prepare(
              `SELECT * FROM commerce_van_loads
               WHERE business_id = ?
               ORDER BY load_date DESC, created_at DESC
               LIMIT 60`
            )
              .bind(businessId)
              .all<VanLoadRecord>(),
            env.DB.prepare(
              `SELECT l.* FROM commerce_van_load_lines l
               INNER JOIN commerce_van_loads v ON v.business_id = l.business_id AND v.id = l.load_id
               WHERE l.business_id = ?
               ORDER BY v.load_date DESC, l.line_no ASC
               LIMIT 300`
            )
              .bind(businessId)
              .all<VanLoadLineRecord>(),
            env.DB.prepare(
              `SELECT * FROM commerce_van_sales
               WHERE business_id = ?
               ORDER BY sale_date DESC, created_at DESC
               LIMIT 100`
            )
              .bind(businessId)
              .all<VanSaleRecord>(),
          ])
        : await Promise.all([
            env.DB.prepare(
              `SELECT * FROM commerce_van_loads
               WHERE business_id = ? AND branch_id = ?
               ORDER BY load_date DESC, created_at DESC
               LIMIT 60`
            )
              .bind(businessId, branchScope)
              .all<VanLoadRecord>(),
            env.DB.prepare(
              `SELECT l.* FROM commerce_van_load_lines l
               INNER JOIN commerce_van_loads v ON v.business_id = l.business_id AND v.id = l.load_id
               WHERE l.business_id = ? AND v.branch_id = ?
               ORDER BY v.load_date DESC, l.line_no ASC
               LIMIT 300`
            )
              .bind(businessId, branchScope)
              .all<VanLoadLineRecord>(),
            env.DB.prepare(
              `SELECT * FROM commerce_van_sales
               WHERE business_id = ? AND branch_id = ?
               ORDER BY sale_date DESC, created_at DESC
               LIMIT 100`
            )
              .bind(businessId, branchScope)
              .all<VanSaleRecord>(),
          ]);

    const linesByLoad = new Map<string, VanLoadLineRecord[]>();
    for (const ln of linesRes.results || []) {
      const arr = linesByLoad.get(ln.load_id) || [];
      arr.push(ln);
      linesByLoad.set(ln.load_id, arr);
    }
    const loads = (loadsRes.results || []).map((ld) => ({
      ...ld,
      lines: linesByLoad.get(ld.id) || [],
    }));

    return jsonResponse({
      ok: true,
      business_id: businessId,
      loads,
      van_sales: salesRes.results || [],
    });
  });

  // Van Step 1: LOAD stock onto van (Dr 1330 Van Stock / Cr 1300 Inventory)
  router.post('/api/v2/commerce/van-loads', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const body = await readJsonBody(request);
    const businessId = resolveBusinessId(ctx, body.business_id);
    const branchId = resolveBranchId(ctx, body.branch_id);
    requirePermission(ctx, 'sales.create', branchId);
    const warehouseId = cleanText(body.warehouse_id, 64) || 'default';
    const idempotencyKey = requireIdempotencyKey(request, body);
    const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
    if (replay) return jsonResponse(replay);

    const routeId = cleanText(body.route_id, 64);
    const repId = cleanText(body.rep_id, 64);
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (!routeId || !repId || rawLines.length === 0) {
      throw new GuardError(400, 'INVALID_VAN_LOAD', 'route_id, rep_id, and at least one load line are required.');
    }

    const routeRow = await env.DB.prepare(
      'SELECT id, branch_id, territory_id FROM commerce_van_routes WHERE business_id = ? AND id = ? LIMIT 1'
    )
      .bind(businessId, routeId)
      .first<{ id: string; branch_id: string; territory_id: string | null }>();
    if (!routeRow) throw new GuardError(404, 'ROUTE_NOT_FOUND', 'Van route not found.');
    if (routeRow.branch_id !== branchId && routeRow.branch_id !== 'main' && routeRow.branch_id !== '*') {
      throw new GuardError(403, 'FORBIDDEN', 'Van route belongs to another branch.');
    }

    const repRow = await env.DB.prepare(
      'SELECT id, branch_id FROM commerce_sales_reps WHERE business_id = ? AND id = ? LIMIT 1'
    )
      .bind(businessId, repId)
      .first<{ id: string; branch_id: string }>();
    if (!repRow) throw new GuardError(404, 'REP_NOT_FOUND', 'Sales rep not found.');
    if (repRow.branch_id !== branchId && repRow.branch_id !== 'main' && repRow.branch_id !== '*') {
      throw new GuardError(403, 'FORBIDDEN', 'Sales rep belongs to another branch.');
    }

    const territoryInput = cleanText(body.territory_id, 64);
    if (territoryInput) {
      const terrRow = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_sales_territories WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, territoryInput)
        .first<{ id: string; branch_id: string }>();
      if (!terrRow) throw new GuardError(404, 'TERRITORY_NOT_FOUND', 'Sales territory not found.');
      if (terrRow.branch_id !== branchId && terrRow.branch_id !== 'main' && terrRow.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Sales territory belongs to another branch.');
      }
    }

    const loadDate = cleanIsoDate(body.load_date, todayIsoDate());
    const actorUid = effectiveActorUid(ctx);
    const legalEntityId = resolveLegalEntityId(ctx, branchId);
    const nowIso = new Date().toISOString();
    const loadId = nextId('vload');
    const loadNo = cleanText(body.load_no, 40) || makeDocNo('VL');

    await ensureCommerceCoaAccounts(env.DB, businessId);
    const skuIds = rawLines
      .map((l) => (l && typeof l === 'object' ? String((l as Record<string, unknown>).sku_id || '') : ''))
      .filter(Boolean);
    const skuMap = await loadActiveSkusMap(env.DB, businessId, skuIds);

    const stmts: D1Statement[] = [];
    const loadLines: VanLoadLineRecord[] = [];
    let totalLoadedCost = 0;

    try {
      const validatedLines = rawLines.map((raw, index) => {
        const line = raw as Record<string, unknown>;
        const skuId = cleanText(line.sku_id, 64);
        const qty = cleanNum(line.qty, 0);
        if (!skuId || qty <= 0) {
          throw new GuardError(400, 'INVALID_LINE', 'Each van load line requires sku_id and qty > 0.');
        }
        const sku = skuMap.get(skuId);
        if (!sku) {
          throw new GuardError(404, 'SKU_NOT_FOUND', `SKU '${skuId}' not found.`);
        }
        return { raw: line, skuId, qty, sku, lineNo: index + 1 };
      });

      const issueBatch = await issueSkuStockForOperations(env.DB, {
        businessId,
        branchId,
        warehouseId,
        issueDate: loadDate,
        actorUid,
        nowIso,
        operations: validatedLines.map((line) => ({
          skuId: line.skuId,
          qty: line.qty,
          issueId: `${loadId}_l${line.lineNo}`,
        })),
      });
      stmts.push(...issueBatch.persist_statements);

      for (let i = 0; i < validatedLines.length; i += 1) {
        const { raw, skuId, qty, sku, lineNo } = validatedLines[i];
        const issueRes = issueBatch.results[i];
        if (!issueRes) throw new Error(`Missing valuation result for van load SKU ${skuId}.`);
        const lineCost = Math.max(0, issueRes.total_cost_minor);
        totalLoadedCost += lineCost;
        const unitPriceMinor =
          raw.unit_price_minor !== undefined
            ? Math.max(0, cleanInt(raw.unit_price_minor, 0))
            : Math.max(0, cleanInt(sku.sell_price_minor, 0));

        const lineRec: VanLoadLineRecord = {
          id: nextId('vll'),
          business_id: businessId,
          load_id: loadId,
          line_no: lineNo,
          sku_id: skuId,
          sku_name: sku.name,
          category: sku.category,
          loaded_qty: qty,
          sold_qty: 0,
          returned_qty: 0,
          damaged_qty: 0,
          variance_qty: 0,
          unit_cost_minor: issueRes.unit_cost_minor,
          loaded_cost_minor: lineCost,
          unit_price_minor: unitPriceMinor,
        };
        loadLines.push(lineRec);

        stmts.push(
          env.DB.prepare(
            `INSERT INTO commerce_van_load_lines (
              id, business_id, load_id, line_no, sku_id, sku_name, category,
              loaded_qty, sold_qty, returned_qty, damaged_qty, variance_qty,
              unit_cost_minor, loaded_cost_minor, unit_price_minor
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)`
          ).bind(
            lineRec.id,
            businessId,
            loadId,
            lineRec.line_no,
            lineRec.sku_id,
            lineRec.sku_name,
            lineRec.category,
            lineRec.loaded_qty,
            lineRec.unit_cost_minor,
            lineRec.loaded_cost_minor,
            lineRec.unit_price_minor
          )
        );
      }

      let loadJournalId: string | null = null;
      if (totalLoadedCost > 0) {
        const journalInput = buildVanLoadJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          load_id: loadId,
          load_no: loadNo,
          load_date: loadDate,
          loaded_cost_minor: totalLoadedCost,
          actor_uid: actorUid,
        });
        const built = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          journalInput,
          `${idempotencyKey}:vload`
        );
        loadJournalId = built.journal_id;
        stmts.push(...built.statements);
      }

      const loadRecord: VanLoadRecord = {
        id: loadId,
        business_id: businessId,
        branch_id: branchId,
        warehouse_id: warehouseId,
        load_no: loadNo,
        route_id: routeId,
        rep_id: repId,
        territory_id: cleanText(body.territory_id, 64) || routeRow?.territory_id || null,
        load_date: loadDate,
        status: 'LOADED',
        loaded_cost_minor: totalLoadedCost,
        sold_revenue_minor: 0,
        sold_cogs_minor: 0,
        cash_expected_minor: 0,
        cash_remitted_minor: 0,
        cash_variance_minor: 0,
        stock_variance_minor: 0,
        load_journal_id: loadJournalId,
        notes: cleanText(body.notes, 200),
        lines: loadLines,
      };
      const result = { ok: true, load: loadRecord };

      stmts.push(
        env.DB.prepare(
          `INSERT INTO commerce_van_loads (
            id, business_id, branch_id, warehouse_id, load_no, route_id, rep_id, territory_id,
            load_date, status, loaded_cost_minor, load_journal_id, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'LOADED', ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          loadId,
          businessId,
          branchId,
          warehouseId,
          loadNo,
          routeId,
          repId,
          loadRecord.territory_id,
          loadDate,
          totalLoadedCost,
          loadJournalId,
          loadRecord.notes,
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_van_loads', loadId, result, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    } catch (err) {
      rethrowDomainError(err);
    }
  });

  // Van Step 2: SELL from loaded van stock (Dr Tender / AR, Cr Revenue & VAT, Dr COGS / Cr 1330 Van Stock)
  router.post('/api/v2/commerce/van-loads/:id/sell', async ({ request, env, params }) => {
    const ctx = await requireBusiness(request, env);
    const body = await readJsonBody(request);
    const businessId = resolveBusinessId(ctx, body.business_id);
    const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
    requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
    const idempotencyKey = requireIdempotencyKey(request, body);
    const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
    if (replay) return jsonResponse(replay);

    const load = await env.DB.prepare(
      'SELECT * FROM commerce_van_loads WHERE business_id = ? AND id = ? LIMIT 1'
    )
      .bind(businessId, params.id)
      .first<VanLoadRecord>();
    if (!load) throw new GuardError(404, 'NOT_FOUND', 'Van load not found.');
    const loadBranchId = resolveBranchId(ctx, load.branch_id);
    if (body.branch_id !== undefined && resolveBranchId(ctx, body.branch_id) !== loadBranchId) {
      throw new GuardError(403, 'FORBIDDEN', 'Van load belongs to another branch.');
    }
    if (load.status === 'RETURNED' || load.status === 'RECONCILED') {
      throw new GuardError(409, 'INVALID_STATUS', `Cannot record van sales on ${load.status} load.`);
    }

    const linesRes = await env.DB.prepare(
      'SELECT * FROM commerce_van_load_lines WHERE business_id = ? AND load_id = ? ORDER BY line_no ASC LIMIT 100'
    )
      .bind(businessId, load.id)
      .all<VanLoadLineRecord>();
    const loadLineBySku = new Map((linesRes.results || []).map((ln) => [ln.sku_id, ln]));

    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (rawLines.length === 0) {
      throw new GuardError(400, 'INVALID_LINES', 'At least one van sale line is required.');
    }

    const saleDate = cleanIsoDate(body.sale_date, todayIsoDate());
    const customerId = cleanText(body.customer_id, 64);
    const customerName = cleanText(body.customer_name, 100);
    const paymentMethod = (cleanText(body.payment_method, 24) || 'cash').toLowerCase();
    const priceLevelId = cleanText(body.price_level_id, 64);
    const couponCode = cleanText(body.coupon_code, 40);
    const actorUid = effectiveActorUid(ctx);
    const legalEntityId = resolveLegalEntityId(ctx, load.branch_id);
    const nowIso = new Date().toISOString();

    if (customerId) {
      const cust = await env.DB.prepare(
        'SELECT id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, customerId)
        .first<{ id: string }>();
      if (!cust) throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'AR customer not found.');
    }
    if (priceLevelId) {
      const lvl = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND (id = ? OR UPPER(level_code) = UPPER(?)) LIMIT 1'
      )
        .bind(businessId, priceLevelId, priceLevelId)
        .first<{ id: string; branch_id: string }>();
      if (!lvl) throw new GuardError(404, 'PRICE_LEVEL_NOT_FOUND', 'Price level not found.');
      if (lvl.branch_id !== load.branch_id && lvl.branch_id !== 'main' && lvl.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Price level belongs to another branch.');
      }
    }

    await ensureCommerceCoaAccounts(env.DB, businessId);
    const pricingCtx = await loadPricingContext(env.DB, {
      businessId,
      branchId: load.branch_id,
      asOfDate: saleDate,
      customerId,
      couponCode,
    });
    if (
      pricingCtx.coupon &&
      pricingCtx.coupon.branch_id !== load.branch_id &&
      pricingCtx.coupon.branch_id !== 'main' &&
      pricingCtx.coupon.branch_id !== '*'
    ) {
      throw new GuardError(403, 'FORBIDDEN', 'Coupon belongs to another branch.');
    }
    const effectiveLevel = resolveEffectivePriceLevel(pricingCtx.priceLevels, {
      business_id: businessId,
      price_level_id: priceLevelId || pricingCtx.customerProfile?.price_level_id || null,
      as_of_date: saleDate,
    });

    const quoteInputs: CommerceOrderLineInput[] = [];
    const stmts: D1Statement[] = [];

    for (const raw of rawLines as Array<Record<string, unknown>>) {
      const skuId = cleanText(raw.sku_id, 64);
      const qty = cleanNum(raw.qty, 0);
      if (!skuId || qty <= 0) {
        throw new GuardError(400, 'INVALID_LINE', 'Each van sale line requires sku_id and qty > 0.');
      }
      const vanLine = loadLineBySku.get(skuId);
      if (!vanLine) {
        throw new GuardError(400, 'SKU_NOT_ON_VAN', `SKU '${skuId}' was not loaded on van ${load.load_no}.`);
      }
      const remainingOnVan =
        Number(vanLine.loaded_qty) -
        Number(vanLine.sold_qty) -
        Number(vanLine.returned_qty) -
        Number(vanLine.damaged_qty);
      if (qty > remainingOnVan + 1e-6) {
        throw new GuardError(
          409,
          'INSUFFICIENT_VAN_STOCK',
          `Insufficient van stock for ${vanLine.sku_name}: remaining ${remainingOnVan}, requested ${qty}.`
        );
      }
      quoteInputs.push({
        sku_id: skuId,
        sku_name: vanLine.sku_name,
        category: vanLine.category,
        qty,
        base_sell_price_minor: vanLine.unit_price_minor,
        unit_cost_minor: vanLine.unit_cost_minor,
        tax_ty_cd: (cleanText(raw.tax_ty_cd, 4) as KraTaxTypeCode) || 'B',
        tax_inclusive: raw.tax_inclusive !== false,
        manual_unit_price_minor:
          raw.manual_unit_price_minor !== undefined ? cleanInt(raw.manual_unit_price_minor) : undefined,
      });

      stmts.push(
        env.DB.prepare(
          'UPDATE commerce_van_load_lines SET sold_qty = sold_qty + ? WHERE business_id = ? AND id = ?'
        ).bind(qty, businessId, vanLine.id)
      );
    }

    const quote = priceCommerceOrderLines({
      business_id: businessId,
      as_of_date: saleDate,
      lines: quoteInputs,
      price_level: effectiveLevel,
      sku_tiers: pricingCtx.skuTiers,
      customer_profile: pricingCtx.customerProfile,
      customer_prices: pricingCtx.customerPrices,
      promotions: pricingCtx.promotions,
      coupon: pricingCtx.coupon,
      customer_coupon_redemptions: pricingCtx.customerCouponRedemptions,
      max_line_discount_bps: pricingCtx.maxDiscountBps,
      promo_stack_allowed: pricingCtx.promoStackAllowed,
    });

    try {
      let creditCustTermsDays = pricingCtx.customerProfile?.payment_terms_days ?? 30;
      if (paymentMethod === 'credit') {
        const creditCheck = await assertPosCreditLimitAllowed(env.DB, {
          businessId,
          branchId: load.branch_id,
          customerId,
          customerName,
          newCreditAmountMinor: quote.total_minor,
          asOfDate: saleDate,
          actorUid,
          throwOnBlock: true,
        });
        if (creditCheck.customer?.payment_terms_days !== undefined) {
          creditCustTermsDays = creditCheck.customer.payment_terms_days;
        }
      }

      const saleId = nextId('vsale');
      const saleNo = makeDocNo('VS');
      const saleJournalInput = buildVanSaleJournalInput({
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: load.branch_id,
        sale_id: saleId,
        sale_no: saleNo,
        load_no: load.load_no,
        sale_date: saleDate,
        payment_method: paymentMethod,
        taxable_minor: quote.taxable_minor,
        tax_minor: quote.tax_minor,
        total_minor: quote.total_minor,
        cogs_minor: quote.cogs_minor,
        actor_uid: actorUid,
      });
      const builtSaleJournal = await buildJournalStatementsForBusiness(
        env.DB,
        businessId,
        saleJournalInput,
        `${idempotencyKey}:vsale`
      );
      stmts.push(...builtSaleJournal.statements);

      let arInvoiceId: string | null = null;
      if (paymentMethod === 'credit' && customerId) {
        arInvoiceId = nextId('ari');
        stmts.push(
          buildArInvoiceInsertStatement(env.DB, {
            businessId,
            legalEntityId,
            branchId: load.branch_id,
            customerId,
            invoiceId: arInvoiceId,
            invoiceNo: makeDocNo('VIN'),
            invoiceDate: saleDate,
            termsDays: creditCustTermsDays,
            subtotalMinor: quote.taxable_minor,
            taxMinor: quote.tax_minor,
            totalMinor: quote.total_minor,
            sourceSaleId: saleId,
            journalId: builtSaleJournal.journal_id,
            idempotencyKey: `${idempotencyKey}:ar`,
            notes: `Van route credit sale ${saleNo}`,
            actorUid,
            nowIso,
          })
        );
      }

      const commAccrual = await prepareRepCommissionAccrual(env.DB, {
        businessId,
        legalEntityId,
        branchId: load.branch_id,
        repId: load.rep_id,
        territoryId: load.territory_id,
        priceLevelId: effectiveLevel?.id || null,
        sourceType: 'VAN_SALE',
        sourceId: saleId,
        sourceRef: saleNo,
        orderDate: saleDate,
        netSalesMinor: quote.taxable_minor,
        grossMarginMinor: quote.gross_margin_minor,
        actorUid,
        idempotencyKey,
        nowIso,
      });
      stmts.push(...commAccrual.statements);

      const cashReceivedMinor =
        paymentMethod === 'cash'
          ? body.cash_received_minor !== undefined
            ? asIntMinor(body.cash_received_minor)
            : quote.total_minor
          : 0;
      const discountMinor =
        quote.tier_discount_minor + quote.promo_discount_minor + quote.coupon_discount_minor;

      stmts.push(
        env.DB.prepare(
          `INSERT INTO commerce_van_sales (
            id, business_id, branch_id, load_id, sale_no, sale_date, customer_id, customer_name,
            payment_method, subtotal_minor, discount_minor, tax_minor, total_minor, cogs_minor,
            cash_received_minor, journal_id, ar_invoice_id, commission_id, lines_json,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          saleId,
          businessId,
          load.branch_id,
          load.id,
          saleNo,
          saleDate,
          customerId,
          customerName,
          paymentMethod,
          quote.taxable_minor,
          discountMinor,
          quote.tax_minor,
          quote.total_minor,
          quote.cogs_minor,
          cashReceivedMinor,
          builtSaleJournal.journal_id,
          arInvoiceId,
          commAccrual.commissionId,
          JSON.stringify(quote.lines),
          idempotencyKey,
          actorUid,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE commerce_van_loads
           SET status = 'SELLING',
               sold_revenue_minor = sold_revenue_minor + ?,
               sold_cogs_minor = sold_cogs_minor + ?,
               cash_expected_minor = cash_expected_minor + ?,
               updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(quote.total_minor, quote.cogs_minor, cashReceivedMinor, nowIso, businessId, load.id)
      );

      const saleRec: VanSaleRecord = {
        id: saleId,
        business_id: businessId,
        branch_id: load.branch_id,
        load_id: load.id,
        sale_no: saleNo,
        sale_date: saleDate,
        customer_id: customerId,
        customer_name: customerName,
        payment_method: paymentMethod,
        subtotal_minor: quote.taxable_minor,
        discount_minor: discountMinor,
        tax_minor: quote.tax_minor,
        total_minor: quote.total_minor,
        cogs_minor: quote.cogs_minor,
        cash_received_minor: cashReceivedMinor,
        journal_id: builtSaleJournal.journal_id,
        ar_invoice_id: arInvoiceId,
        commission_id: commAccrual.commissionId,
      };
      const result = { ok: true, sale: saleRec, quote };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_van_sales', saleId, result, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    } catch (err) {
      rethrowDomainError(err);
    }
  });

  // Van Step 3: RETURN unsold / damaged stock back to warehouse
  router.post('/api/v2/commerce/van-loads/:id/return', async ({ request, env, params }) => {
    const ctx = await requireBusiness(request, env);
    const body = await readJsonBody(request);
    const businessId = resolveBusinessId(ctx, body.business_id);
    const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
    requirePermission(ctx, 'inventory.adjust', branchScope === '__consolidated__' ? undefined : branchScope);
    const idempotencyKey = requireIdempotencyKey(request, body);
    const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
    if (replay) return jsonResponse(replay);

    const load = await env.DB.prepare(
      'SELECT * FROM commerce_van_loads WHERE business_id = ? AND id = ? LIMIT 1'
    )
      .bind(businessId, params.id)
      .first<VanLoadRecord>();
    if (!load) throw new GuardError(404, 'NOT_FOUND', 'Van load not found.');
    const loadBranchId = resolveBranchId(ctx, load.branch_id);
    if (body.branch_id !== undefined && resolveBranchId(ctx, body.branch_id) !== loadBranchId) {
      throw new GuardError(403, 'FORBIDDEN', 'Van load belongs to another branch.');
    }
    if (load.status === 'RECONCILED') {
      throw new GuardError(409, 'INVALID_STATUS', 'Van load is already RECONCILED.');
    }

    const linesRes = await env.DB.prepare(
      'SELECT * FROM commerce_van_load_lines WHERE business_id = ? AND load_id = ? ORDER BY line_no ASC LIMIT 100'
    )
      .bind(businessId, load.id)
      .all<VanLoadLineRecord>();
    const loadLineBySku = new Map((linesRes.results || []).map((ln) => [ln.sku_id, ln]));

    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    const returnDate = cleanIsoDate(body.return_date, todayIsoDate());
    const actorUid = effectiveActorUid(ctx);
    const legalEntityId = resolveLegalEntityId(ctx, load.branch_id);
    const nowIso = new Date().toISOString();

    await ensureCommerceCoaAccounts(env.DB, businessId);
    const stmts: D1Statement[] = [];
    const returnReceipts: Array<{
      skuId: string;
      qty: number;
      unitCostMinor: number;
      receiptId: string;
      sourceType: 'VAN_RETURN';
    }> = [];
    let goodCostMinor = 0;
    let damagedCostMinor = 0;

    try {
      for (const raw of rawLines as Array<Record<string, unknown>>) {
        const skuId = cleanText(raw.sku_id, 64);
        const goodQty = Math.max(0, cleanNum(raw.returned_qty, 0));
        const dmgQty = Math.max(0, cleanNum(raw.damaged_qty, 0));
        if (!skuId || (goodQty <= 0 && dmgQty <= 0)) continue;
        const vanLine = loadLineBySku.get(skuId);
        if (!vanLine) {
          throw new GuardError(400, 'SKU_NOT_ON_VAN', `SKU '${skuId}' not on van load ${load.load_no}.`);
        }
        const remaining =
          Number(vanLine.loaded_qty) -
          Number(vanLine.sold_qty) -
          Number(vanLine.returned_qty) -
          Number(vanLine.damaged_qty);
        if (goodQty + dmgQty > remaining + 1e-6) {
          throw new GuardError(409, 'OVER_RETURN', `Return qty exceeds remaining stock on van for ${vanLine.sku_name}.`);
        }

        if (goodQty > 0) {
          returnReceipts.push({
            skuId,
            qty: goodQty,
            unitCostMinor: Number(vanLine.unit_cost_minor || 0),
            receiptId: `${load.id}_ret_${skuId}`,
            sourceType: 'VAN_RETURN',
          });
          goodCostMinor += Math.round(goodQty * vanLine.unit_cost_minor);
        }
        if (dmgQty > 0) {
          damagedCostMinor += Math.round(dmgQty * vanLine.unit_cost_minor);
        }

        stmts.push(
          env.DB.prepare(
            `UPDATE commerce_van_load_lines
             SET returned_qty = returned_qty + ?, damaged_qty = damaged_qty + ?
             WHERE business_id = ? AND id = ?`
          ).bind(goodQty, dmgQty, businessId, vanLine.id)
        );
        loadLineBySku.set(skuId, {
          ...vanLine,
          returned_qty: Number(vanLine.returned_qty || 0) + goodQty,
          damaged_qty: Number(vanLine.damaged_qty || 0) + dmgQty,
        });
      }

      if (returnReceipts.length > 0) {
        const received = await receiveSkuStockForOperationsBatch(env.DB, {
          businessId,
          branchId: load.branch_id,
          warehouseId: load.warehouse_id,
          receiptDate: returnDate,
          actorUid,
          nowIso,
          receipts: returnReceipts,
        });
        stmts.push(...received.persist_statements);
      }

      let returnJournalId: string | null = null;
      if (goodCostMinor + damagedCostMinor > 0) {
        const jInput = buildVanReturnJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: load.branch_id,
          load_id: load.id,
          load_no: load.load_no,
          return_date: returnDate,
          good_return_cost_minor: goodCostMinor,
          damaged_cost_minor: damagedCostMinor,
          actor_uid: actorUid,
        });
        const built = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `${idempotencyKey}:vret`
        );
        returnJournalId = built.journal_id;
        stmts.push(...built.statements);
      }

      const result = {
        ok: true,
        load_id: load.id,
        status: 'RETURNED',
        good_return_cost_minor: goodCostMinor,
        damaged_cost_minor: damagedCostMinor,
        return_journal_id: returnJournalId,
      };

      stmts.push(
        env.DB.prepare(
          `UPDATE commerce_van_loads
           SET status = 'RETURNED', return_journal_id = COALESCE(?, return_journal_id), updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(returnJournalId, nowIso, businessId, load.id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_van_loads', load.id, result, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    } catch (err) {
      rethrowDomainError(err);
    }
  });

  // Van Step 4: RECONCILE route cash & stock variance (Dr 5105 / Cr 1010/1330 or Dr 1010 / Cr 4130)
  router.post('/api/v2/commerce/van-loads/:id/reconcile', async ({ request, env, params }) => {
    const ctx = await requireBusiness(request, env);
    const body = await readJsonBody(request);
    const businessId = resolveBusinessId(ctx, body.business_id);
    const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
    requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
    const idempotencyKey = requireIdempotencyKey(request, body);
    const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
    if (replay) return jsonResponse(replay);

    const load = await env.DB.prepare(
      'SELECT * FROM commerce_van_loads WHERE business_id = ? AND id = ? LIMIT 1'
    )
      .bind(businessId, params.id)
      .first<VanLoadRecord>();
    if (!load) throw new GuardError(404, 'NOT_FOUND', 'Van load not found.');
    const loadBranchId = resolveBranchId(ctx, load.branch_id);
    if (body.branch_id !== undefined && resolveBranchId(ctx, body.branch_id) !== loadBranchId) {
      throw new GuardError(403, 'FORBIDDEN', 'Van load belongs to another branch.');
    }
    if (load.status === 'RECONCILED') {
      throw new GuardError(409, 'ALREADY_RECONCILED', 'Van load is already reconciled.');
    }

    const linesRes = await env.DB.prepare(
      'SELECT * FROM commerce_van_load_lines WHERE business_id = ? AND load_id = ? ORDER BY line_no ASC LIMIT 100'
    )
      .bind(businessId, load.id)
      .all<VanLoadLineRecord>();

    const reconcileDate = cleanIsoDate(body.reconcile_date, todayIsoDate());
    const cashRemittedMinor =
      body.cash_remitted_minor !== undefined
        ? Math.max(0, cleanInt(body.cash_remitted_minor, 0))
        : load.cash_expected_minor;
    const cashVarianceMinor = cashRemittedMinor - Number(load.cash_expected_minor || 0);
    const actorUid = effectiveActorUid(ctx);
    const legalEntityId = resolveLegalEntityId(ctx, load.branch_id);
    const nowIso = new Date().toISOString();

    await ensureCommerceCoaAccounts(env.DB, businessId);
    const stmts: D1Statement[] = [];
    let stockVarianceCostMinor = 0;

    for (const ln of linesRes.results || []) {
      const unaccountedQty = Math.max(
        0,
        Number(ln.loaded_qty) -
          Number(ln.sold_qty) -
          Number(ln.returned_qty) -
          Number(ln.damaged_qty)
      );
      if (unaccountedQty > 1e-6) {
        stockVarianceCostMinor += Math.round(unaccountedQty * ln.unit_cost_minor);
        stmts.push(
          env.DB.prepare(
            'UPDATE commerce_van_load_lines SET variance_qty = ? WHERE business_id = ? AND id = ?'
          ).bind(unaccountedQty, businessId, ln.id)
        );
      }
    }

    try {
      let reconcileJournalId: string | null = null;
      const jInput = buildVanReconcileJournalInput({
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: load.branch_id,
        load_id: load.id,
        load_no: load.load_no,
        reconcile_date: reconcileDate,
        cash_variance_minor: cashVarianceMinor,
        stock_variance_cost_minor: stockVarianceCostMinor,
        actor_uid: actorUid,
      });

      if (jInput) {
        const built = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `${idempotencyKey}:vrec`
        );
        reconcileJournalId = built.journal_id;
        stmts.push(...built.statements);
      }

      const result = {
        ok: true,
        load_id: load.id,
        status: 'RECONCILED',
        cash_expected_minor: load.cash_expected_minor,
        cash_remitted_minor: cashRemittedMinor,
        cash_variance_minor: cashVarianceMinor,
        stock_variance_minor: stockVarianceCostMinor,
        reconcile_journal_id: reconcileJournalId,
      };

      stmts.push(
        env.DB.prepare(
          `UPDATE commerce_van_loads
           SET status = 'RECONCILED',
               cash_remitted_minor = ?,
               cash_variance_minor = ?,
               stock_variance_minor = ?,
               reconcile_journal_id = ?,
               reconciled_at = ?,
               updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(
          cashRemittedMinor,
          cashVarianceMinor,
          stockVarianceCostMinor,
          reconcileJournalId,
          nowIso,
          nowIso,
          businessId,
          load.id
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_van_loads', load.id, result, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    } catch (err) {
      rethrowDomainError(err);
    }
  });
}
