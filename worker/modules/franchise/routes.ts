import {
  buildConsolidatedFranchiseReport,
  buildFranchiseRoyaltyIssueJournal,
  buildFranchiseRoyaltySettlementJournal,
  computeRoyaltyInvoiceFromSchedules,
  FranchiseDomainError,
  resolveEffectiveFeeSchedules,
  type FranchiseBillingCycle,
  type FranchiseeRecord,
  type FranchiseFeeCycle,
  type FranchiseFeeScheduleRecord,
  type FranchiseFeeType,
  type FranchiseNetworkRecord,
  type FranchiseRoyaltyInvoiceLineRecord,
  type FranchiseRoyaltyInvoiceRecord,
} from '../../../src/shared/franchise/engine.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import type { Env } from '../../index.ts';
import { GuardError, jsonResponse, requireBusiness, requirePermission } from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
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
import { ensureBusinessCoa } from '../accounting/posting.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import { startWorkflowInstanceD1 } from '../workflows/service.ts';
import type { WorkerModule } from '../registry.ts';

const VALID_FEE_TYPES = new Set<FranchiseFeeType>([
  'ROYALTY_PCT_REVENUE',
  'MARKETING_FUND_PCT',
  'FIXED_MONTHLY_FEE',
  'INITIAL_FRANCHISE_FEE',
  'TECH_FEE',
]);
const VALID_CYCLES = new Set<FranchiseBillingCycle>(['WEEKLY', 'MONTHLY', 'QUARTERLY']);
const VALID_FEE_CYCLES = new Set<FranchiseFeeCycle>(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'ONE_TIME']);

async function ensureFranchiseCoaAndSeed(
  db: Env['DB'],
  businessId: string,
  actorUid: string,
  seedDefaults = true
): Promise<void> {
  // Seed standard COA first so custom franchise accounts do not prevent core template seeding
  await ensureBusinessCoa(db, businessId).catch(() => undefined);

  const nowIso = new Date().toISOString();
  const coaRows: Array<[string, string, string, string, string, string, string]> = [
    ['1130', 'Franchise Royalties & Fees Receivable', 'ASSET', 'DEBIT', '1100', 'franchise_receivable', '["core","franchise","receivable"]'],
    ['2160', 'Franchise Royalties & Fees Payable', 'LIABILITY', 'CREDIT', '2000', 'franchise_payable', '["core","franchise","payable"]'],
    ['4035', 'Franchise Royalty & Fee Revenue', 'REVENUE', 'CREDIT', '4000', 'franchise_revenue', '["core","franchise","revenue"]'],
    ['5239', 'Franchise Royalty & Brand Fund Expense', 'EXPENSE', 'DEBIT', '5205', 'franchise_expense', '["core","franchise","expense"]'],
  ];
  await runBatches(
    db,
    coaRows.map(([code, name, acctType, side, parentCode, subtype, tagsJson]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'core', ?, 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, tagsJson, nowIso, nowIso)
    )
  ).catch(() => undefined);

  if (!seedDefaults) return;

  // Ensure default network exists if none configured yet
  const existingNet = await db
    .prepare('SELECT id FROM franchise_networks WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  if (!existingNet) {
    const netId = `fnet_${businessId}`.slice(0, 64);
    await runBatches(db, [
      db
        .prepare(
          `INSERT OR IGNORE INTO franchise_networks (
            id, business_id, network_code, name, brand_name, base_currency,
            default_billing_cycle, settlement_terms_days, status, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, 'MAIN-NET', 'Primary Franchise Network', NULL, 'KES', 'MONTHLY', 14, 'ACTIVE',
                    'Default franchise network (verify commercial schedules)', ?, ?, ?)`
        )
        .bind(netId, businessId, actorUid, nowIso, nowIso),
      db
        .prepare(
          `INSERT OR IGNORE INTO franchise_fee_schedules (
            id, business_id, network_id, franchisee_id, schedule_code, name, fee_type,
            rate_bps, fixed_amount_minor, min_fee_minor, tax_ty_cd, billing_cycle,
            revenue_account_code, receivable_account_code, effective_from, effective_to,
            verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, NULL, 'ROYALTY_STD', 'Standard Franchise Royalty (% Gross Sales — Verify)',
                    'ROYALTY_PCT_REVENUE', 0, 0, 0, 'B', 'MONTHLY', '4035', '1130',
                    '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1,
                    'Placeholder 0 bps schedule. Set contractual royalty bps and mark VERIFIED.', ?, ?, ?)`
        )
        .bind(`fsched_roy_${businessId}`.slice(0, 64), businessId, netId, actorUid, nowIso, nowIso),
      db
        .prepare(
          `INSERT OR IGNORE INTO franchise_fee_schedules (
            id, business_id, network_id, franchisee_id, schedule_code, name, fee_type,
            rate_bps, fixed_amount_minor, min_fee_minor, tax_ty_cd, billing_cycle,
            revenue_account_code, receivable_account_code, effective_from, effective_to,
            verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, NULL, 'MKT_FUND', 'National Brand & Marketing Fund (% — Verify)',
                    'MARKETING_FUND_PCT', 0, 0, 0, 'B', 'MONTHLY', '4035', '1130',
                    '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1,
                    'Placeholder 0 bps schedule. Set contractual brand fund bps and mark VERIFIED.', ?, ?, ?)`
        )
        .bind(`fsched_mkt_${businessId}`.slice(0, 64), businessId, netId, actorUid, nowIso, nowIso),
    ]).catch(() => undefined);
  }
}

async function loadTaxRateRules(db: Env['DB']): Promise<TaxRateRuleRow[]> {
  const res = await db
    .prepare(
      `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
       FROM tax_rate_rules
       ORDER BY effective_from DESC
       LIMIT 50`
    )
    .all<TaxRateRuleRow>()
    .catch(() => ({ results: [] as TaxRateRuleRow[] }));
  return res.results || [];
}

function addDaysIso(dateStr: string, days: number): string {
  const ms = Date.parse(`${dateStr.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return dateStr;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

export const franchiseModule: WorkerModule = {
  name: 'franchise',
  register(router) {
    router.get('/api/v2/franchise/overview', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      await ensureFranchiseCoaAndSeed(env.DB, businessId, effectiveActorUid(ctx));

      const [netsRes, frRes, schedRes, invRes, linesRes] = await Promise.all([
        env.DB.prepare(
          'SELECT * FROM franchise_networks WHERE business_id = ? ORDER BY created_at DESC LIMIT 30'
        )
          .bind(businessId)
          .all<FranchiseNetworkRecord>(),
        env.DB.prepare(
          'SELECT * FROM franchisees WHERE business_id = ? ORDER BY created_at DESC LIMIT 100'
        )
          .bind(businessId)
          .all<FranchiseeRecord>(),
        env.DB.prepare(
          'SELECT * FROM franchise_fee_schedules WHERE business_id = ? ORDER BY effective_from DESC, created_at DESC LIMIT 100'
        )
          .bind(businessId)
          .all<FranchiseFeeScheduleRecord>(),
        env.DB.prepare(
          'SELECT * FROM franchise_royalty_invoices WHERE business_id = ? ORDER BY invoice_date DESC, created_at DESC LIMIT 100'
        )
          .bind(businessId)
          .all<FranchiseRoyaltyInvoiceRecord>(),
        env.DB.prepare(
          'SELECT * FROM franchise_royalty_invoice_lines WHERE business_id = ? ORDER BY created_at DESC LIMIT 200'
        )
          .bind(businessId)
          .all<FranchiseRoyaltyInvoiceLineRecord>(),
      ]);

      const linesByInv = new Map<string, FranchiseRoyaltyInvoiceLineRecord[]>();
      for (const ln of linesRes.results || []) {
        const list = linesByInv.get(ln.invoice_id) || [];
        list.push(ln);
        linesByInv.set(ln.invoice_id, list);
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        networks: netsRes.results || [],
        franchisees: frRes.results || [],
        schedules: schedRes.results || [],
        invoices: (invRes.results || []).map((inv) => ({
          ...inv,
          lines: linesByInv.get(inv.id) || [],
        })),
      });
    });

    router.post('/api/v2/franchise/networks', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = `${businessId}:franchise:networks:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const networkCode =
        cleanText(body.network_code, 40)?.toUpperCase().replace(/[^A-Z0-9_-]/g, '_') || 'MAIN-NET';
      const name = cleanText(body.name, 140);
      if (!name) {
        throw new GuardError(400, 'MISSING_NAME', 'Franchisor network name is required.');
      }
      const cycleRaw = String(body.default_billing_cycle || 'MONTHLY').trim().toUpperCase() as FranchiseBillingCycle;
      const cycle: FranchiseBillingCycle = VALID_CYCLES.has(cycleRaw) ? cycleRaw : 'MONTHLY';
      const termsDays = Math.max(1, Math.min(90, Math.trunc(Number(body.settlement_terms_days || 14))));
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const networkId = cleanText(body.id, 64) || nextId('fnet');
      const existingNetwork = await env.DB
        .prepare('SELECT business_id FROM franchise_networks WHERE id = ? LIMIT 1')
        .bind(networkId)
        .first<{ business_id: string }>();
      if (existingNetwork && existingNetwork.business_id !== businessId) {
        throw new GuardError(409, 'NETWORK_ID_CONFLICT', 'Network ID already belongs to another business.');
      }

      const network: FranchiseNetworkRecord = {
        id: networkId,
        business_id: businessId,
        network_code: networkCode,
        name,
        brand_name: cleanText(body.brand_name, 120),
        base_currency: cleanText(body.base_currency, 8)?.toUpperCase() || 'KES',
        default_billing_cycle: cycle,
        settlement_terms_days: termsDays,
        status:
          body.status === 'PAUSED' || body.status === 'ARCHIVED' ? body.status : 'ACTIVE',
        notes: cleanText(body.notes, 240),
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const responsePayload = { ok: true, business_id: businessId, network };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO franchise_networks (
            id, business_id, network_code, name, brand_name, base_currency,
            default_billing_cycle, settlement_terms_days, status, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            network_code = excluded.network_code,
            name = excluded.name,
            brand_name = excluded.brand_name,
            default_billing_cycle = excluded.default_billing_cycle,
            settlement_terms_days = excluded.settlement_terms_days,
            status = excluded.status,
            notes = excluded.notes,
            updated_at = excluded.updated_at
          WHERE franchise_networks.business_id = excluded.business_id`
        ).bind(
          network.id,
          network.business_id,
          network.network_code,
          network.name,
          network.brand_name ?? null,
          network.base_currency,
          network.default_billing_cycle,
          network.settlement_terms_days,
          network.status,
          network.notes ?? null,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'franchise_networks', network.id, responsePayload, nowIso),
      ]);

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/franchise/franchisees', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const idempotencyKey = `${branchId}:franchise:franchisees:${requireIdempotencyKey(request, body)}`;

      const franchiseeCode =
        cleanText(body.franchisee_code, 48)?.toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
      const franchiseeName = cleanText(body.franchisee_name, 140);
      if (!franchiseeCode || !franchiseeName) {
        throw new GuardError(
          400,
          'MISSING_FIELDS',
          'franchisee_code and franchisee_name are required.'
        );
      }

      let networkId = cleanText(body.network_id, 64);
      if (!networkId) {
        const defaultNet = await env.DB.prepare(
          'SELECT id FROM franchise_networks WHERE business_id = ? ORDER BY created_at ASC LIMIT 1'
        )
          .bind(businessId)
          .first<{ id: string }>();
        networkId = defaultNet?.id || null;
      } else {
        const net = await env.DB.prepare(
          'SELECT id FROM franchise_networks WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, networkId)
          .first<{ id: string }>();
        if (!net) throw new GuardError(404, 'NETWORK_NOT_FOUND', 'Franchise network not found.');
      }
      if (!networkId) {
        throw new GuardError(404, 'NETWORK_NOT_FOUND', 'Create a franchisor network first.');
      }

      const contractDocumentId = cleanText(body.contract_document_id, 64);
      if (contractDocumentId) {
        const doc = await env.DB.prepare(
          'SELECT id, branch_id FROM documents WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, contractDocumentId)
          .first<{ id: string; branch_id?: string | null }>();
        if (!doc) {
          throw new GuardError(
            404,
            'CONTRACT_DOCUMENT_NOT_FOUND',
            'Linked contract document does not exist for this business.'
          );
        }
        if (doc.branch_id && doc.branch_id !== branchId) {
          throw new GuardError(404, 'CONTRACT_DOCUMENT_NOT_FOUND', 'Contract document is not available in this branch.');
        }
      }

      const franchiseeId = cleanText(body.id, 64) || nextId('frn');
      const existingFranchisee = await env.DB
        .prepare('SELECT business_id, branch_id, franchisee_code FROM franchisees WHERE id = ? LIMIT 1')
        .bind(franchiseeId)
        .first<{ business_id: string; branch_id: string; franchisee_code: string }>();
      if (existingFranchisee && existingFranchisee.business_id !== businessId) {
        throw new GuardError(409, 'FRANCHISEE_ID_CONFLICT', 'Franchisee ID already belongs to another business.');
      }
      if (existingFranchisee && existingFranchisee.branch_id !== branchId) {
        throw new GuardError(409, 'FRANCHISEE_BRANCH_CONFLICT', 'Franchisee ID already belongs to another branch.');
      }
      if (existingFranchisee && existingFranchisee.franchisee_code !== franchiseeCode) {
        throw new GuardError(409, 'FRANCHISEE_CODE_CONFLICT', 'Franchisee ID is already assigned to a different code.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const statusRaw = String(body.status || 'ACTIVE').trim().toUpperCase();
      const status: FranchiseeRecord['status'] =
        statusRaw === 'ONBOARDING' || statusRaw === 'SUSPENDED' || statusRaw === 'TERMINATED'
          ? statusRaw
          : 'ACTIVE';

      const franchisee: FranchiseeRecord = {
        id: franchiseeId,
        business_id: businessId,
        network_id: networkId,
        branch_id: branchId,
        franchisee_code: franchiseeCode,
        franchisee_name: franchiseeName,
        franchisee_business_id: cleanText(body.franchisee_business_id, 80),
        territory: cleanText(body.territory, 100),
        contact_name: cleanText(body.contact_name, 100),
        contact_phone: cleanText(body.contact_phone, 32),
        contact_email: cleanText(body.contact_email, 120),
        kra_pin: cleanText(body.kra_pin, 24)?.toUpperCase() || null,
        contract_document_id: contractDocumentId,
        opening_date: cleanText(body.opening_date, 10) || todayIsoDate(),
        status,
        notes: cleanText(body.notes, 240),
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const responsePayload = { ok: true, business_id: businessId, franchisee };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO franchisees (
            id, business_id, network_id, branch_id, franchisee_code, franchisee_name,
            franchisee_business_id, territory, contact_name, contact_phone, contact_email,
            kra_pin, contract_document_id, opening_date, status, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            network_id = excluded.network_id,
            branch_id = excluded.branch_id,
            franchisee_name = excluded.franchisee_name,
            franchisee_business_id = excluded.franchisee_business_id,
            territory = excluded.territory,
            contact_name = excluded.contact_name,
            contact_phone = excluded.contact_phone,
            contact_email = excluded.contact_email,
            kra_pin = excluded.kra_pin,
            contract_document_id = excluded.contract_document_id,
            status = excluded.status,
            notes = excluded.notes,
            updated_at = excluded.updated_at
          WHERE franchisees.business_id = excluded.business_id`
        ).bind(
          franchisee.id,
          franchisee.business_id,
          franchisee.network_id,
          franchisee.branch_id,
          franchisee.franchisee_code,
          franchisee.franchisee_name,
          franchisee.franchisee_business_id ?? null,
          franchisee.territory ?? null,
          franchisee.contact_name ?? null,
          franchisee.contact_phone ?? null,
          franchisee.contact_email ?? null,
          franchisee.kra_pin ?? null,
          franchisee.contract_document_id ?? null,
          franchisee.opening_date ?? null,
          franchisee.status,
          franchisee.notes ?? null,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'franchisees', franchisee.id, responsePayload, nowIso),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'FRANCHISEE_UPSERTED',
        entityType: 'franchisee',
        entityId: franchisee.id,
        actorUid,
        actorRole: ctx.role,
        payload: { franchisee_code: franchisee.franchisee_code, status: franchisee.status },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/franchise/fee-schedules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = `${businessId}:franchise:fee-schedules:${requireIdempotencyKey(request, body)}`;

      const scheduleCode =
        cleanText(body.schedule_code, 48)?.toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
      const name = cleanText(body.name, 140);
      const feeType = String(body.fee_type || 'ROYALTY_PCT_REVENUE').trim().toUpperCase() as FranchiseFeeType;
      if (!scheduleCode || !name || !VALID_FEE_TYPES.has(feeType)) {
        throw new GuardError(
          400,
          'INVALID_SCHEDULE',
          'schedule_code, name, and valid fee_type are required.'
        );
      }

      let networkId = cleanText(body.network_id, 64);
      if (!networkId) {
        let net = await env.DB.prepare(
          'SELECT id FROM franchise_networks WHERE business_id = ? ORDER BY created_at ASC LIMIT 1'
        )
          .bind(businessId)
          .first<{ id: string }>();
        if (!net) {
          await ensureFranchiseCoaAndSeed(env.DB, businessId, effectiveActorUid(ctx));
          net = await env.DB.prepare(
            'SELECT id FROM franchise_networks WHERE business_id = ? ORDER BY created_at ASC LIMIT 1'
          )
            .bind(businessId)
            .first<{ id: string }>();
        }
        networkId = net?.id || null;
      }
      if (!networkId) throw new GuardError(404, 'NETWORK_NOT_FOUND', 'Franchise network not found.');
      const network = await env.DB.prepare(
        'SELECT id FROM franchise_networks WHERE business_id = ? AND id = ? LIMIT 1'
      ).bind(businessId, networkId).first<{ id: string }>();
      if (!network) throw new GuardError(404, 'NETWORK_NOT_FOUND', 'Franchise network not found.');

      const franchiseeId = cleanText(body.franchisee_id, 64);
      if (franchiseeId) {
        const fr = await env.DB.prepare(
          'SELECT id, network_id FROM franchisees WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, franchiseeId)
          .first<{ id: string; network_id: string }>();
        if (!fr) throw new GuardError(404, 'FRANCHISEE_NOT_FOUND', 'Franchisee not found.');
        if (fr.network_id !== networkId) {
          throw new GuardError(409, 'FRANCHISEE_NETWORK_MISMATCH', 'Franchisee does not belong to the selected network.');
        }
      }
      const scheduleId = cleanText(body.id, 64);
      if (scheduleId) {
        const existingSchedule = await env.DB.prepare(
          'SELECT business_id, network_id, schedule_code FROM franchise_fee_schedules WHERE id = ? LIMIT 1'
        ).bind(scheduleId).first<{ business_id: string; network_id: string; schedule_code: string }>();
        if (existingSchedule && existingSchedule.business_id !== businessId) {
          throw new GuardError(409, 'FEE_SCHEDULE_ID_CONFLICT', 'Fee schedule ID already belongs to another business.');
        }
        if (existingSchedule && existingSchedule.network_id !== networkId) {
          throw new GuardError(409, 'FEE_SCHEDULE_NETWORK_CONFLICT', 'Fee schedule ID is already assigned to a different network.');
        }
        if (existingSchedule && existingSchedule.schedule_code !== scheduleCode) {
          throw new GuardError(409, 'FEE_SCHEDULE_CODE_CONFLICT', 'Fee schedule ID is already assigned to a different schedule code.');
        }
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new GuardError(400, 'INVALID_DATE', 'effective_from must be YYYY-MM-DD.');
      }
      if (effectiveTo && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveTo)) {
        throw new GuardError(400, 'INVALID_DATE', 'effective_to must be YYYY-MM-DD.');
      }

      const cycleRaw = String(body.billing_cycle || 'MONTHLY').trim().toUpperCase() as FranchiseFeeCycle;
      const billingCycle: FranchiseFeeCycle = VALID_FEE_CYCLES.has(cycleRaw) ? cycleRaw : 'MONTHLY';
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const schedId = cleanText(body.id, 64) || nextId('fsched');

      const schedule: FranchiseFeeScheduleRecord = {
        id: schedId,
        business_id: businessId,
        network_id: networkId,
        franchisee_id: franchiseeId,
        schedule_code: scheduleCode,
        name,
        fee_type: feeType,
        rate_bps: Math.max(0, Math.min(10_000, Math.trunc(Number(body.rate_bps || 0)))),
        fixed_amount_minor: Math.max(0, Math.round(Number(body.fixed_amount_minor || 0))),
        min_fee_minor: Math.max(0, Math.round(Number(body.min_fee_minor || 0))),
        tax_ty_cd: cleanText(body.tax_ty_cd, 4)?.toUpperCase() || 'B',
        billing_cycle: billingCycle,
        revenue_account_code: cleanText(body.revenue_account_code, 16) || '4035',
        receivable_account_code: cleanText(body.receivable_account_code, 16) || '1130',
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
        active: body.active === false || body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 240),
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const responsePayload = { ok: true, business_id: businessId, schedule };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO franchise_fee_schedules (
            id, business_id, network_id, franchisee_id, schedule_code, name, fee_type,
            rate_bps, fixed_amount_minor, min_fee_minor, tax_ty_cd, billing_cycle,
            revenue_account_code, receivable_account_code, effective_from, effective_to,
            verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            franchisee_id = excluded.franchisee_id,
            name = excluded.name,
            fee_type = excluded.fee_type,
            rate_bps = excluded.rate_bps,
            fixed_amount_minor = excluded.fixed_amount_minor,
            min_fee_minor = excluded.min_fee_minor,
            tax_ty_cd = excluded.tax_ty_cd,
            billing_cycle = excluded.billing_cycle,
            revenue_account_code = excluded.revenue_account_code,
            receivable_account_code = excluded.receivable_account_code,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at
          WHERE franchise_fee_schedules.business_id = excluded.business_id`
        ).bind(
          schedule.id,
          schedule.business_id,
          schedule.network_id,
          schedule.franchisee_id ?? null,
          schedule.schedule_code,
          schedule.name,
          schedule.fee_type,
          schedule.rate_bps,
          schedule.fixed_amount_minor,
          schedule.min_fee_minor,
          schedule.tax_ty_cd,
          schedule.billing_cycle,
          schedule.revenue_account_code,
          schedule.receivable_account_code,
          schedule.effective_from,
          schedule.effective_to ?? null,
          schedule.verification_status,
          schedule.active ? 1 : 0,
          schedule.notes ?? null,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'franchise_fee_schedules', schedule.id, responsePayload, nowIso),
      ]);

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/franchise/invoices/generate', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const clientIdempotencyKey = requireIdempotencyKey(request, body);

      const franchiseeId = cleanText(body.franchisee_id, 64);
      if (!franchiseeId) {
        throw new GuardError(400, 'MISSING_FRANCHISEE', 'franchisee_id is required.');
      }
      const franchisee = await env.DB.prepare(
        'SELECT * FROM franchisees WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, franchiseeId)
        .first<FranchiseeRecord>();
      if (!franchisee) {
        throw new GuardError(404, 'FRANCHISEE_NOT_FOUND', 'Franchisee not found.');
      }
      const branchId = resolveBranchId(ctx, franchisee.branch_id);
      if (body.branch_id !== undefined && body.branch_id !== null && String(body.branch_id).trim()) {
        const requestedBranchId = resolveBranchId(ctx, body.branch_id);
        if (requestedBranchId !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Invoice branch must match the franchisee branch.');
        }
      }
      requirePermission(ctx, 'purchases.create', branchId);
      const idempotencyKey = `${branchId}:franchise:invoice-generate:${franchisee.id}:${clientIdempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const network = await env.DB.prepare(
        'SELECT * FROM franchise_networks WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, franchisee.network_id)
        .first<FranchiseNetworkRecord>();
      if (!network) {
        throw new GuardError(404, 'NETWORK_NOT_FOUND', 'Franchisee network not found.');
      }

      const invoiceDate = cleanText(body.invoice_date, 10) || todayIsoDate();
      const periodYm = cleanText(body.period_ym, 7) || invoiceDate.slice(0, 7);
      const dueDate =
        cleanText(body.due_date, 10) ||
        addDaysIso(invoiceDate, Number(network?.settlement_terms_days || 14));
      const reportedSalesMinor = Math.max(0, Math.round(Number(body.reported_sales_minor || 0)));

      const [schedRes, taxRules] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM franchise_fee_schedules
           WHERE business_id = ? AND network_id = ? AND active = 1
           ORDER BY effective_from DESC
           LIMIT 50`
        )
          .bind(businessId, franchisee.network_id)
          .all<FranchiseFeeScheduleRecord>(),
        loadTaxRateRules(env.DB),
      ]);

      const feeTypesFilter = Array.isArray(body.fee_types)
        ? body.fee_types.map((t) => String(t).toUpperCase() as FranchiseFeeType)
        : undefined;

      const applicableSchedules = resolveEffectiveFeeSchedules(schedRes.results || [], {
        networkId: franchisee.network_id,
        franchiseeId: franchisee.id,
        asOfDate: invoiceDate,
        feeTypes: feeTypesFilter,
      });

      let computed;
      try {
        computed = computeRoyaltyInvoiceFromSchedules({
          schedules: applicableSchedules,
          reportedSalesMinor,
          taxRules,
          asOfDate: invoiceDate,
          taxTyCd: cleanText(body.tax_ty_cd, 4)?.toUpperCase() || undefined,
        });
      } catch (err) {
        if (err instanceof FranchiseDomainError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const invoiceId = nextId('finv');
      const invoiceNo =
        cleanText(body.invoice_no, 48) ||
        `FRN-${periodYm.replace('-', '')}-${invoiceId.slice(-5).toUpperCase()}`;
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const submitForApproval = body.submit_for_approval === true;

      const invoice: FranchiseRoyaltyInvoiceRecord = {
        id: invoiceId,
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        network_id: franchisee.network_id,
        franchisee_id: franchisee.id,
        invoice_no: invoiceNo,
        period_ym: periodYm,
        invoice_date: invoiceDate,
        due_date: dueDate,
        reported_sales_minor: computed.reported_sales_minor,
        subtotal_minor: computed.subtotal_minor,
        tax_minor: computed.tax_minor,
        total_minor: computed.total_minor,
        paid_minor: 0,
        tax_ty_cd: computed.tax_ty_cd,
        tax_rate_bps: computed.tax_rate_bps,
        tax_rule_id: computed.tax_rule_id,
        status: submitForApproval ? 'PENDING_APPROVAL' : 'DRAFT',
        approval_id: null,
        workflow_instance_id: null,
        issue_journal_id: null,
        payment_journal_id: null,
        payment_method: null,
        payment_reference: null,
        paid_at: null,
        notes: cleanText(body.notes, 240),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const invoiceLines: FranchiseRoyaltyInvoiceLineRecord[] = computed.lines.map((ln) => ({
        id: nextId('finvl'),
        invoice_id: invoice.id,
        business_id: businessId,
        schedule_id: ln.schedule_id,
        fee_type: ln.fee_type,
        description: ln.description,
        basis_minor: ln.basis_minor,
        rate_bps: ln.rate_bps,
        fixed_amount_minor: ln.fixed_amount_minor,
        amount_minor: ln.amount_minor,
        tax_minor: ln.tax_minor,
        total_minor: ln.total_minor,
        revenue_account_code: ln.revenue_account_code,
        rule_verification_status: ln.rule_verification_status,
        created_at: nowIso,
      }));

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO franchise_royalty_invoices (
            id, business_id, legal_entity_id, branch_id, network_id, franchisee_id,
            invoice_no, period_ym, invoice_date, due_date, reported_sales_minor,
            subtotal_minor, tax_minor, total_minor, paid_minor, tax_ty_cd, tax_rate_bps,
            tax_rule_id, status, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          invoice.id,
          invoice.business_id,
          invoice.legal_entity_id ?? null,
          invoice.branch_id,
          invoice.network_id,
          invoice.franchisee_id,
          invoice.invoice_no,
          invoice.period_ym,
          invoice.invoice_date,
          invoice.due_date ?? null,
          invoice.reported_sales_minor,
          invoice.subtotal_minor,
          invoice.tax_minor,
          invoice.total_minor,
          invoice.tax_ty_cd,
          invoice.tax_rate_bps,
          invoice.tax_rule_id ?? null,
          invoice.status,
          invoice.notes ?? null,
          invoice.idempotency_key,
          actorUid,
          nowIso,
          nowIso
        ),
        ...invoiceLines.map((ln) =>
          env.DB.prepare(
            `INSERT INTO franchise_royalty_invoice_lines (
              id, invoice_id, business_id, schedule_id, fee_type, description,
              basis_minor, rate_bps, fixed_amount_minor, amount_minor, tax_minor,
              total_minor, revenue_account_code, rule_verification_status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            ln.id,
            ln.invoice_id,
            ln.business_id,
            ln.schedule_id ?? null,
            ln.fee_type,
            ln.description,
            ln.basis_minor,
            ln.rate_bps,
            ln.fixed_amount_minor,
            ln.amount_minor,
            ln.tax_minor,
            ln.total_minor,
            ln.revenue_account_code,
            ln.rule_verification_status,
            nowIso
          )
        ),
      ];

      await runBatches(env.DB, stmts);

      let startedWorkflow = null;
      if (submitForApproval) {
        startedWorkflow = await startWorkflowInstanceD1({
          db: env.DB,
          businessId,
          branchId,
          entityType: 'franchise_royalty_invoice',
          entityId: invoice.id,
          actionType: 'FRANCHISE_INVOICE_ISSUE',
          workflowCode: cleanText(body.workflow_code, 64),
          summary: `Release Royalty Invoice ${invoice.invoice_no} for ${franchisee.franchisee_name} (${periodYm})`,
          amountMinor: invoice.total_minor,
          payload: {
            invoice_id: invoice.id,
            invoice_no: invoice.invoice_no,
            franchisee_id: franchisee.id,
          },
          actorUid,
          actorName: ctx.username,
          actorRole: ctx.role,
          idempotencyKey: `wf_${idempotencyKey}`,
          nowIso,
        });
        if (startedWorkflow) {
          invoice.approval_id = startedWorkflow.approval.id;
          invoice.workflow_instance_id = startedWorkflow.instance.id;
          await env.DB.prepare(
            `UPDATE franchise_royalty_invoices
             SET approval_id = ?, workflow_instance_id = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
            .bind(startedWorkflow.approval.id, startedWorkflow.instance.id, nowIso, businessId, invoice.id)
            .run();
        } else {
          invoice.status = 'DRAFT';
          await env.DB.prepare(
            `UPDATE franchise_royalty_invoices SET status = 'DRAFT', updated_at = ? WHERE business_id = ? AND id = ?`
          )
            .bind(nowIso, businessId, invoice.id)
            .run();
        }
      }

      const responsePayload = {
        ok: true,
        business_id: businessId,
        invoice,
        lines: invoiceLines,
        workflow: startedWorkflow
          ? { instance: startedWorkflow.instance, approval: startedWorkflow.approval }
          : null,
      };
      await buildIdempotencyStatement(
        env.DB,
        businessId,
        idempotencyKey,
        'franchise_royalty_invoices',
        invoice.id,
        responsePayload,
        nowIso
      ).run();

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'FRANCHISE_INVOICE_GENERATED',
        entityType: 'franchise_royalty_invoice',
        entityId: invoice.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          invoice_no: invoice.invoice_no,
          total_minor: invoice.total_minor,
          status: invoice.status,
        },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/franchise/invoices/:id/issue', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const invoiceId = cleanText(params.id, 64);
      if (!invoiceId) throw new GuardError(400, 'MISSING_INVOICE_ID', 'Invoice id is required.');
      const clientIdempotencyKey = requireIdempotencyKey(request, body);

      const invoice = await env.DB.prepare(
        'SELECT * FROM franchise_royalty_invoices WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, invoiceId)
        .first<FranchiseRoyaltyInvoiceRecord>();
      if (!invoice) throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Franchise invoice not found.');
      const branchId = resolveBranchId(ctx, invoice.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const franchisee = await env.DB.prepare(
        'SELECT * FROM franchisees WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, invoice.franchisee_id)
        .first<FranchiseeRecord>();
      if (!franchisee) throw new GuardError(404, 'FRANCHISEE_NOT_FOUND', 'Invoice franchisee not found.');
      if (franchisee.branch_id !== invoice.branch_id || franchisee.network_id !== invoice.network_id) {
        throw new GuardError(409, 'INVOICE_PARENT_MISMATCH', 'Invoice franchisee does not match its stored branch and network.');
      }
      const idempotencyKey = `${branchId}:franchise:invoice:${invoice.id}:issue:${clientIdempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      await ensureFranchiseCoaAndSeed(env.DB, businessId, effectiveActorUid(ctx), false);
      if (invoice.status === 'PENDING_APPROVAL') {
        throw new GuardError(
          409,
          'WORKFLOW_APPROVAL_PENDING',
          'Franchise royalty invoice is awaiting workflow approval before issuance.'
        );
      }
      if (invoice.status === 'REJECTED' || invoice.status === 'VOID') {
        throw new GuardError(409, 'INVOICE_NOT_ISSUABLE', `Cannot issue invoice in status ${invoice.status}.`);
      }
      if (invoice.status === 'ISSUED' || invoice.status === 'PARTIAL' || invoice.status === 'PAID') {
        return jsonResponse({ ok: true, business_id: businessId, invoice, journal_id: invoice.issue_journal_id });
      }

      const linesRes = await env.DB.prepare(
        'SELECT * FROM franchise_royalty_invoice_lines WHERE business_id = ? AND invoice_id = ? LIMIT 50'
      )
        .bind(businessId, invoice.id)
        .all<FranchiseRoyaltyInvoiceLineRecord>();

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const journalBuilt = buildFranchiseRoyaltyIssueJournal({
        journalId: `j_frinv_${invoice.id}`,
        invoice,
        lines: linesRes.results || [],
        franchiseeName: franchisee?.franchisee_name || invoice.franchisee_id,
        createdBy: actorUid,
        createdAt: nowIso,
      });

      const stmts: D1Statement[] = [];
      let postedJournalId: string | null = null;
      if (journalBuilt) {
        try {
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            journalBuilt.postingInput,
            `frinv_issue:${invoice.id}`
          );
          postedJournalId = posted.journal_id;
          stmts.push(...posted.statements);
        } catch (err) {
          rethrowDomainError(err);
        }
      }

      stmts.push(
        env.DB.prepare(
          `UPDATE franchise_royalty_invoices
           SET status = 'ISSUED', issue_journal_id = COALESCE(issue_journal_id, ?), updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(postedJournalId, nowIso, businessId, invoice.id)
      );

      const updatedInvoice: FranchiseRoyaltyInvoiceRecord = {
        ...invoice,
        status: 'ISSUED',
        issue_journal_id: postedJournalId,
        updated_at: nowIso,
      };
      const responsePayload = {
        ok: true,
        business_id: businessId,
        invoice: updatedInvoice,
        journal_id: postedJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'franchise_royalty_invoices', invoice.id, responsePayload, nowIso)
      );
      await runBatches(env.DB, stmts);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: invoice.branch_id,
        eventType: 'FRANCHISE_INVOICE_ISSUED',
        entityType: 'franchise_royalty_invoice',
        entityId: invoice.id,
        actorUid,
        actorRole: ctx.role,
        payload: { invoice_no: invoice.invoice_no, journal_id: postedJournalId, total_minor: invoice.total_minor },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/franchise/invoices/:id/pay', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const invoiceId = cleanText(params.id, 64);
      if (!invoiceId) throw new GuardError(400, 'MISSING_INVOICE_ID', 'Invoice id is required.');
      const clientIdempotencyKey = requireIdempotencyKey(request, body);

      const invoice = await env.DB.prepare(
        'SELECT * FROM franchise_royalty_invoices WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, invoiceId)
        .first<FranchiseRoyaltyInvoiceRecord>();
      if (!invoice) throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Franchise invoice not found.');
      const branchId = resolveBranchId(ctx, invoice.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const franchisee = await env.DB.prepare(
        'SELECT * FROM franchisees WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, invoice.franchisee_id)
        .first<FranchiseeRecord>();
      if (!franchisee) throw new GuardError(404, 'FRANCHISEE_NOT_FOUND', 'Invoice franchisee not found.');
      if (franchisee.branch_id !== invoice.branch_id || franchisee.network_id !== invoice.network_id) {
        throw new GuardError(409, 'INVOICE_PARENT_MISMATCH', 'Invoice franchisee does not match its stored branch and network.');
      }
      const idempotencyKey = `${branchId}:franchise:invoice:${invoice.id}:pay:${clientIdempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      await ensureFranchiseCoaAndSeed(env.DB, businessId, effectiveActorUid(ctx), false);
      if (invoice.status !== 'ISSUED' && invoice.status !== 'PARTIAL') {
        throw new GuardError(
          409,
          'INVOICE_NOT_SETTLEABLE',
          `Franchise invoice must be ISSUED or PARTIAL before settlement (current: ${invoice.status}).`
        );
      }

      const remainingMinor = Math.max(0, invoice.total_minor - invoice.paid_minor);
      const requestedMinor = body.paid_minor !== undefined
        ? Math.max(0, Math.round(Number(body.paid_minor)))
        : remainingMinor;
      if (requestedMinor <= 0 || requestedMinor > remainingMinor) {
        throw new GuardError(
          400,
          'INVALID_PAYMENT_AMOUNT',
          `Payment amount (${requestedMinor}) must be between 1 and outstanding balance (${remainingMinor}).`
        );
      }

      const pmRaw = String(body.payment_method || 'bank_transfer').trim().toLowerCase();
      const paymentMethod: 'cash' | 'mpesa' | 'bank_transfer' | 'card' | 'wallet_qr' =
        pmRaw === 'cash' || pmRaw === 'mpesa' || pmRaw === 'card' || pmRaw === 'wallet_qr'
          ? pmRaw
          : 'bank_transfer';
      const paymentRef = cleanText(body.payment_reference, 64)?.toUpperCase() || null;
      const entryDate = cleanText(body.paid_date, 10) || todayIsoDate();
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      const newPaidMinor = invoice.paid_minor + requestedMinor;
      const nextStatus: FranchiseRoyaltyInvoiceRecord['status'] =
        newPaidMinor >= invoice.total_minor ? 'PAID' : 'PARTIAL';

      const settlementBuilt = buildFranchiseRoyaltySettlementJournal({
        journalId: nextId('j_frpay'),
        invoice,
        franchiseeName: franchisee?.franchisee_name || invoice.franchisee_id,
        paidMinor: requestedMinor,
        paymentMethod,
        entryDate,
        createdBy: actorUid,
        createdAt: nowIso,
      });

      const stmts: D1Statement[] = [];
      let paymentJournalId: string | null = null;
      if (settlementBuilt) {
        try {
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            settlementBuilt.postingInput,
            `frinv_pay:${invoice.id}:${idempotencyKey}`
          );
          paymentJournalId = posted.journal_id;
          stmts.push(...posted.statements);
        } catch (err) {
          rethrowDomainError(err);
        }
      }

      stmts.push(
        env.DB.prepare(
          `UPDATE franchise_royalty_invoices
           SET paid_minor = ?, status = ?, payment_journal_id = COALESCE(?, payment_journal_id),
               payment_method = ?, payment_reference = ?, paid_at = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(
          newPaidMinor,
          nextStatus,
          paymentJournalId,
          paymentMethod,
          paymentRef,
          nowIso,
          nowIso,
          businessId,
          invoice.id
        )
      );

      const updatedInvoice: FranchiseRoyaltyInvoiceRecord = {
        ...invoice,
        paid_minor: newPaidMinor,
        status: nextStatus,
        payment_journal_id: paymentJournalId || invoice.payment_journal_id,
        payment_method: paymentMethod,
        payment_reference: paymentRef,
        paid_at: nowIso,
        updated_at: nowIso,
      };
      const responsePayload = {
        ok: true,
        business_id: businessId,
        invoice: updatedInvoice,
        journal_id: paymentJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'franchise_royalty_invoices', invoice.id, responsePayload, nowIso)
      );
      await runBatches(env.DB, stmts);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: invoice.branch_id,
        eventType: 'FRANCHISE_INVOICE_PAID',
        entityType: 'franchise_royalty_invoice',
        entityId: invoice.id,
        actorUid,
        actorRole: ctx.role,
        payload: { invoice_no: invoice.invoice_no, paid_minor: requestedMinor, status: nextStatus, journal_id: paymentJournalId },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    router.get('/api/v2/franchise/reports/consolidated', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = cleanText(url.searchParams.get('period_ym'), 7) || null;
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();

      const [frRes, invRes] = await Promise.all([
        env.DB.prepare(
          'SELECT * FROM franchisees WHERE business_id = ? ORDER BY franchisee_name ASC LIMIT 100'
        )
          .bind(businessId)
          .all<FranchiseeRecord>(),
        periodYm
          ? env.DB.prepare(
              'SELECT * FROM franchise_royalty_invoices WHERE business_id = ? AND period_ym = ? LIMIT 200'
            )
              .bind(businessId, periodYm)
              .all<FranchiseRoyaltyInvoiceRecord>()
          : env.DB.prepare(
              'SELECT * FROM franchise_royalty_invoices WHERE business_id = ? ORDER BY invoice_date DESC LIMIT 200'
            )
              .bind(businessId)
              .all<FranchiseRoyaltyInvoiceRecord>(),
      ]);

      const report = buildConsolidatedFranchiseReport({
        franchisees: frRes.results || [],
        invoices: invRes.results || [],
        periodYm,
        asOfDate,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        report,
      });
    });
  },
};
