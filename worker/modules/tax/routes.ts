import { makeJournalId } from '../../../src/shared/accounting/posting.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  buildTaxAdjustmentOrProvisionJournalInput,
  buildTaxExceptionReport,
  buildTaxReturnNettingJournalInput,
  buildWithholdingTaxJournalInput,
  calculateCorporationTaxEstimate,
  calculateTaxDocument,
  calculateTurnoverTaxEstimate,
  prepareVatReturn,
  reconcileTaxLedgerVsEtims,
  resolveEffectiveJurisdiction,
  resolveEffectiveTaxRate,
  seedTaxCoaAccounts,
  type EtimsInvoiceReconcileRow,
  type JurisdictionRow,
  type LedgerTaxSourceRow,
  type PinnedTaxRuleSnapshot,
  type ProductTaxClassificationRow,
  type StoredTransactionTaxRecord,
  type TaxAdjustmentKind,
  type TaxCalculationMethod,
  type TaxCategoryRow,
  type TaxDirection,
  type TaxDocType,
  type TaxExemptionRow,
  type TaxExemptionType,
  type TaxFamily,
  type TaxLineInput,
  type TaxRateRow,
  type TaxRegistryBundle,
  type TaxSupplyType,
  type TaxVerificationStatus,
} from '../../../src/shared/tax/engine.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { postJournal } from '../accounting/posting.ts';
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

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

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function assertBranchBelongsToBusiness(
  ctx: BusinessContext,
  branchId: unknown
): string {
  return resolveTenantBranchId(ctx, branchId);
}

function requireIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const b =
    typeof body.idempotency_key === 'string'
      ? body.idempotency_key.trim().slice(0, 128)
      : '';
  if (!b) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
  }
  return b;
}

function makeTaxId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function parseMinor(rawMinor: unknown, rawKes?: unknown): number {
  if (rawMinor !== undefined && rawMinor !== null && rawMinor !== '') {
    const n = Number(rawMinor);
    if (!Number.isFinite(n)) return 0;
    return Math.trunc(n);
  }
  if (rawKes !== undefined && rawKes !== null && rawKes !== '') {
    const k = Number(rawKes);
    if (!Number.isFinite(k)) return 0;
    return Math.round(k * 100);
  }
  return 0;
}

async function execBatches(db: Env['DB'], stmts: D1Statement[]): Promise<void> {
  if (stmts.length === 0) return;
  for (let i = 0; i < stmts.length; i += 100) {
    const chunk = stmts.slice(i, i + 100);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

async function checkSyncIdempotency(
  db: Env['DB'],
  businessId: string,
  tableName: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare(
      `SELECT result_json FROM sync_idempotency
       WHERE business_id = ? AND idempotency_key = ? AND table_name = ?
       LIMIT 1`
    )
    .bind(businessId, idempotencyKey, tableName)
    .first<{ result_json: string | null }>()
    .catch(() => null);
  if (!row) return null;
  if (row.result_json) {
    try {
      return JSON.parse(row.result_json) as Record<string, unknown>;
    } catch {
      return { deduplicated: true };
    }
  }
  return { deduplicated: true };
}

function buildSyncIdempotencyStmt(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: Record<string, unknown>,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + 86_400;
  return db
    .prepare(
      `INSERT OR IGNORE INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)`
    )
    .bind(
      businessId,
      idempotencyKey,
      tableName,
      rowKey,
      JSON.stringify(result),
      nowIso,
      expiresAt
    );
}

export async function ensureTaxRegistrySeed(
  db: Env['DB'],
  businessId: string,
  nowIso: string
): Promise<void> {
  const existing = await db
    .prepare('SELECT id FROM jurisdictions WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);

  if (existing) return;

  const jurId = `jur_ke_${businessId}`;
  const stmts: D1Statement[] = [];

  for (const acc of seedTaxCoaAccounts(businessId)) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?)`
        )
        .bind(
          businessId,
          acc.account_code,
          acc.name,
          acc.account_type,
          acc.normal_side,
          acc.normal_balance || acc.normal_side,
          acc.parent_code || null,
          acc.level || 3,
          acc.subtype || 'tax',
          acc.vertical_tag || 'core',
          JSON.stringify(acc.tags || ['core', 'tax']),
          nowIso,
          nowIso
        )
    );
  }

  stmts.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO jurisdictions (
          id, business_id, code, name, country_code, currency, effective_from, effective_to,
          verification_status, active, note, created_at, updated_at
        ) VALUES (?, ?, 'KE-DEFAULT', 'Kenya National Tax Jurisdiction (Placeholder — Verify)',
          'KE', 'KES', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
          'Placeholder jurisdiction. Verify applicable statutory tax obligations before filing.', ?, ?)`
      )
      .bind(jurId, businessId, nowIso, nowIso)
  );

  const cats: Array<{
    key: string;
    code: string;
    name: string;
    family: TaxFamily;
    supply: TaxSupplyType;
    kra: 'A' | 'B' | 'C' | 'D' | 'E';
    claimable: number;
    compound: number;
    note: string;
  }> = [
    { key: 'vat_std', code: 'VAT_STANDARD', name: 'Standard VAT Supply (Verify Rate)', family: 'VAT', supply: 'STANDARD', kra: 'B', claimable: 1, compound: 0, note: 'Placeholder (0 bps). Verify statutory standard VAT rate.' },
    { key: 'vat_zero', code: 'VAT_ZERO', name: 'Zero-Rated VAT Supply', family: 'VAT', supply: 'ZERO_RATED', kra: 'C', claimable: 1, compound: 0, note: 'Placeholder (0 bps). Verify zero-rated schedule.' },
    { key: 'vat_exempt', code: 'VAT_EXEMPT', name: 'Exempt Supply (Input VAT Non-Claimable)', family: 'VAT', supply: 'EXEMPT', kra: 'A', claimable: 0, compound: 0, note: 'Placeholder (0 bps). Verify exempt schedule.' },
    { key: 'vat_non', code: 'VAT_NON_VAT', name: 'Non-VAT Supply (Out of Scope)', family: 'VAT', supply: 'NON_VAT', kra: 'D', claimable: 0, compound: 0, note: 'Placeholder (0 bps). Non-VAT scope.' },
    { key: 'wht', code: 'WHT_GENERAL', name: 'Withholding Tax (WHT — Verify Rate)', family: 'WHT', supply: 'NON_VAT', kra: 'D', claimable: 0, compound: 0, note: 'Placeholder (0 bps). Verify statutory WHT rate.' },
    { key: 'whvat', code: 'WHVAT_AGENT', name: 'Withholding VAT (WHVAT — Verify Rate)', family: 'WHVAT', supply: 'STANDARD', kra: 'B', claimable: 0, compound: 0, note: 'Placeholder (0 bps). Verify statutory WHVAT rate.' },
    { key: 'tot', code: 'TOT_REGIME', name: 'Turnover Tax (TOT — Verify Rate)', family: 'TOT', supply: 'NON_VAT', kra: 'D', claimable: 0, compound: 0, note: 'Placeholder (0 bps). Verify statutory TOT rate.' },
    { key: 'excise', code: 'EXCISE_DUTY', name: 'Excise Duty (Verify Rate / Specific Tariff)', family: 'EXCISE', supply: 'STANDARD', kra: 'B', claimable: 0, compound: 1, note: 'Placeholder (0 bps). Verify Excise Duty tariff.' },
    { key: 'corptax', code: 'CORP_TAX_EST', name: 'Corporation Tax Estimate (Verify Rate)', family: 'CORP_TAX', supply: 'NON_VAT', kra: 'D', claimable: 0, compound: 0, note: 'Placeholder (0 bps). Verify statutory corporate tax rate.' },
  ];

  for (const c of cats) {
    const catId = `tcat_${c.key}_${businessId}`;
    const rateId = `tr_${c.key}_${businessId}`;
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO tax_categories (
            id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd,
            is_input_claimable, verification_status, active, note, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
        )
        .bind(catId, businessId, jurId, c.code, c.name, c.family, c.supply, c.kra, c.claimable, c.note, nowIso, nowIso)
    );
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO tax_rates (
            id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps,
            specific_minor_per_unit, calculation_method, compound_on_excise, effective_from,
            effective_to, verification_status, active, note, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', ?, '2025-01-01', NULL,
            'NEEDS_VERIFICATION', 1, ?, 'seed:tax', ?, ?)`
        )
        .bind(rateId, businessId, jurId, catId, c.compound, c.note, nowIso, nowIso)
    );
  }

  await execBatches(db, stmts);
}

async function loadTaxRegistryBundle(
  db: Env['DB'],
  businessId: string
): Promise<TaxRegistryBundle> {
  const [jurRes, catRes, rateRes, clsRes, exRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, business_id, code, name, country_code, currency, effective_from, effective_to,
                verification_status, active, note
         FROM jurisdictions WHERE business_id = ? ORDER BY effective_from DESC LIMIT 100`
      )
      .bind(businessId)
      .all<JurisdictionRow>(),
    db
      .prepare(
        `SELECT id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd,
                is_input_claimable, verification_status, active, note
         FROM tax_categories WHERE business_id = ? ORDER BY tax_family ASC, code ASC LIMIT 100`
      )
      .bind(businessId)
      .all<TaxCategoryRow>(),
    db
      .prepare(
        `SELECT id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps,
                specific_minor_per_unit, calculation_method, compound_on_excise, effective_from,
                effective_to, verification_status, active, note
         FROM tax_rates WHERE business_id = ? ORDER BY effective_from DESC, updated_at DESC LIMIT 250`
      )
      .bind(businessId)
      .all<TaxRateRow>(),
    db
      .prepare(
        `SELECT id, business_id, branch_id, sku_id, product_code, product_name, jurisdiction_id,
                tax_category_id, excise_category_id, wht_category_id, hs_code, item_cls_cd,
                tax_inclusive, effective_from, effective_to, verification_status, active, note
         FROM product_tax_classification WHERE business_id = ? ORDER BY updated_at DESC LIMIT 250`
      )
      .bind(businessId)
      .all<ProductTaxClassificationRow>(),
    db
      .prepare(
        `SELECT id, business_id, branch_id, jurisdiction_id, exemption_type, subject_id,
                tax_category_id, certificate_ref, exemption_rate_bps, effective_from,
                effective_to, verification_status, active, note
         FROM exemptions WHERE business_id = ? ORDER BY effective_from DESC LIMIT 200`
      )
      .bind(businessId)
      .all<TaxExemptionRow>(),
  ]);

  return {
    jurisdictions: jurRes.results || [],
    tax_categories: catRes.results || [],
    tax_rates: rateRes.results || [],
    product_classifications: clsRes.results || [],
    exemptions: exRes.results || [],
  };
}

function parseEtimsPayloadTotals(
  payloadRaw: string,
  createdStr: string
): { salesDate: string; totTaxblMinor: number; totTaxMinor: number; totAmtMinor: number } {
  try {
    const p = JSON.parse(payloadRaw || '{}') as Record<string, unknown>;
    const rawSalesDt = String(p.salesDt || '').replace(/[^0-9]/g, '');
    const salesDate =
      rawSalesDt.length >= 8
        ? `${rawSalesDt.slice(0, 4)}-${rawSalesDt.slice(4, 6)}-${rawSalesDt.slice(6, 8)}`
        : String(createdStr || '').slice(0, 10);
    return {
      salesDate,
      totTaxblMinor: Math.round(Number(p.totTaxblAmt || 0) * 100),
      totTaxMinor: Math.round(Number(p.totTaxAmt || 0) * 100),
      totAmtMinor: Math.round(Number(p.totAmt || 0) * 100),
    };
  } catch {
    return {
      salesDate: String(createdStr || '').slice(0, 10),
      totTaxblMinor: 0,
      totTaxMinor: 0,
      totAmtMinor: 0,
    };
  }
}

async function computePeriodReconciliationData(
  db: Env['DB'],
  businessId: string,
  periodYm: string
) {
  const periodPrefix = `${periodYm}%`;
  const etimsCompactPrefix = `${periodYm.replace('-', '')}%`;

  const [txRecRes, salesRes, etimsRes] = await Promise.all([
    db
      .prepare(
        `SELECT source_id, tx_date, doc_type, taxable_minor, tax_minor, total_minor,
                rule_version, etims_invc_no, journal_id
         FROM transaction_tax_records
         WHERE business_id = ? AND period_ym = ? AND direction = 'OUTPUT'
         ORDER BY tx_date DESC LIMIT 300`
      )
      .bind(businessId, periodYm)
      .all<LedgerTaxSourceRow>(),
    db
      .prepare(
        `SELECT id, receipt_no, sale_date, rcpt_ty_cd, taxable_amount_minor, tax_amount_minor,
                total_minor, tax_rule_version, etims_json
         FROM vendor_sales
         WHERE business_id = ? AND sale_date LIKE ? AND deleted_at IS NULL
         ORDER BY sale_date DESC LIMIT 300`
      )
      .bind(businessId, periodPrefix)
      .all<{
        id: string;
        receipt_no: string | null;
        sale_date: string;
        rcpt_ty_cd: string;
        taxable_amount_minor: number;
        tax_amount_minor: number;
        total_minor: number;
        tax_rule_version: string | null;
        etims_json: string | null;
      }>(),
    db
      .prepare(
        `SELECT receipt_id, invc_no, rcpt_ty_cd, status, payload_json, created
         FROM etims_queue
         WHERE uid = ? AND (created LIKE ? OR payload_json LIKE ?)
         ORDER BY created DESC LIMIT 300`
      )
      .bind(businessId, periodPrefix, `%${etimsCompactPrefix}%`)
      .all<{
        receipt_id: string;
        invc_no: number;
        rcpt_ty_cd: string;
        status: string;
        payload_json: string;
        created: string;
      }>(),
  ]);

  const ledgerBySource = new Map<string, LedgerTaxSourceRow>();
  for (const r of txRecRes.results || []) {
    const existing = ledgerBySource.get(r.source_id);
    if (existing) {
      existing.taxable_minor += Number(r.taxable_minor || 0);
      existing.tax_minor += Number(r.tax_minor || 0);
      existing.total_minor += Number(r.total_minor || 0);
    } else {
      ledgerBySource.set(r.source_id, {
        source_id: r.source_id,
        receipt_no: r.source_id,
        tx_date: r.tx_date,
        doc_type: r.doc_type,
        taxable_minor: Number(r.taxable_minor || 0),
        tax_minor: Number(r.tax_minor || 0),
        total_minor: Number(r.total_minor || 0),
        rule_version: r.rule_version,
        etims_invc_no: r.etims_invc_no,
        journal_id: r.journal_id,
      });
    }
  }

  for (const s of salesRes.results || []) {
    if (ledgerBySource.has(s.id)) continue;
    let invcNo: string | null = null;
    if (s.etims_json) {
      try {
        const parsed = JSON.parse(s.etims_json) as { invcNo?: unknown };
        if (parsed.invcNo !== undefined && parsed.invcNo !== null) {
          invcNo = String(parsed.invcNo);
        }
      } catch {
        // Ignore malformed etims_json
      }
    }
    ledgerBySource.set(s.id, {
      source_id: s.id,
      receipt_no: s.receipt_no || s.id,
      tx_date: String(s.sale_date || '').slice(0, 10),
      doc_type: s.rcpt_ty_cd === 'R' ? 'CREDIT_NOTE' : 'POS_SALE',
      taxable_minor: Number(s.taxable_amount_minor || 0),
      tax_minor: Number(s.tax_amount_minor || 0),
      total_minor: Number(s.total_minor || 0),
      rule_version: s.tax_rule_version,
      etims_invc_no: invcNo,
      journal_id: null,
    });
  }

  const etimsRows: EtimsInvoiceReconcileRow[] = [];
  for (const e of etimsRes.results || []) {
    const totals = parseEtimsPayloadTotals(e.payload_json, e.created);
    if (!totals.salesDate.startsWith(periodYm)) continue;
    etimsRows.push({
      receipt_id: e.receipt_id,
      invc_no: e.invc_no,
      rcpt_ty_cd: e.rcpt_ty_cd,
      status: e.status,
      sales_date: totals.salesDate,
      tot_taxbl_minor: totals.totTaxblMinor,
      tot_tax_minor: totals.totTaxMinor,
      tot_amt_minor: totals.totAmtMinor,
    });
  }

  return reconcileTaxLedgerVsEtims({
    periodYm,
    ledgerRows: Array.from(ledgerBySource.values()),
    etimsRows,
  });
}

export const taxModule: WorkerModule = {
  name: 'tax',
  register(router) {
    router.get('/api/v2/tax/overview', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm =
        (url.searchParams.get('period_ym') || '').trim().slice(0, 7) ||
        periodYmFromDate();
      const nowIso = new Date().toISOString();

      await ensureTaxRegistrySeed(env.DB, businessId, nowIso);

      const [registry, skusRes, txRes, returnsRes, reconRes] = await Promise.all([
        loadTaxRegistryBundle(env.DB, businessId),
        env.DB.prepare(
          `SELECT id, sku_code, name, category, unit, sell_price_minor, tax_ty_cd, item_cls_cd
           FROM vendor_skus
           WHERE business_id = ? AND deleted_at IS NULL
           ORDER BY name ASC LIMIT 250`
        )
          .bind(businessId)
          .all<{
            id: string;
            sku_code: string;
            name: string;
            category: string;
            unit: string;
            sell_price_minor: number;
            tax_ty_cd: string | null;
            item_cls_cd: string | null;
          }>(),
        env.DB.prepare(
          `SELECT * FROM transaction_tax_records
           WHERE business_id = ? AND period_ym = ?
           ORDER BY tx_date DESC, created_at DESC LIMIT 300`
        )
          .bind(businessId, periodYm)
          .all<StoredTransactionTaxRecord>(),
        env.DB.prepare(
          `SELECT id, business_id, branch_id, jurisdiction_id, period_ym, start_date, end_date,
                  standard_output_taxable_minor, standard_output_vat_minor, zero_rated_sales_minor,
                  exempt_sales_minor, non_vat_sales_minor, credit_note_tax_adj_minor,
                  debit_note_tax_adj_minor, input_vat_claimable_minor, input_vat_non_claimable_minor,
                  whvat_credit_minor, excise_total_minor, wht_total_minor, turnover_tax_minor,
                  corp_tax_estimate_minor, net_vat_payable_minor, net_vat_credit_carryforward_minor,
                  status, journal_id, created_at, updated_at
           FROM vat_returns WHERE business_id = ? ORDER BY period_ym DESC, created_at DESC LIMIT 36`
        )
          .bind(businessId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT id, period_ym, matched_count, ledger_only_count, etims_only_count,
                  mismatch_count, failed_etims_count, ledger_output_vat_minor,
                  etims_output_vat_minor, variance_minor, created_at
           FROM tax_reconciliation_runs WHERE business_id = ? ORDER BY created_at DESC LIMIT 24`
        )
          .bind(businessId)
          .all<Record<string, unknown>>(),
      ]);

      const defaultJur = resolveEffectiveJurisdiction(registry.jurisdictions, {
        businessId,
        asOfDate: nowIso.slice(0, 10),
      });
      const records = txRes.results || [];
      const vatPreview = prepareVatReturn({
        periodYm,
        jurisdictionId: defaultJur?.id || registry.jurisdictions[0]?.id || '',
        records,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        jurisdictions: registry.jurisdictions,
        tax_categories: registry.tax_categories,
        tax_rates: registry.tax_rates,
        product_classifications: registry.product_classifications,
        exemptions: registry.exemptions,
        skus: skusRes.results || [],
        vat_preview: vatPreview,
        vat_returns: returnsRes.results || [],
        reconciliation_runs: reconRes.results || [],
        recent_transactions: records.slice(0, 50),
      });
    });

    router.post('/api/v2/tax/jurisdictions', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'jurisdictions', idemKey);
      if (dup) return jsonResponse({ ok: true, business_id: businessId, deduplicated: true, ...dup });

      const code = String(body.code || '').trim().toUpperCase().slice(0, 32);
      const name = String(body.name || '').trim().slice(0, 120);
      const effectiveFrom = String(body.effective_from || '').trim().slice(0, 10);
      if (!code || !name || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new GuardError(400, 'INVALID_JURISDICTION', 'code, name, and effective_from (YYYY-MM-DD) are required.');
      }
      const effectiveTo =
        typeof body.effective_to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_to.trim())
          ? body.effective_to.trim()
          : null;
      const countryCode = String(body.country_code || 'KE').trim().toUpperCase().slice(0, 8) || 'KE';
      const currency = String(body.currency || 'KES').trim().toUpperCase().slice(0, 8) || 'KES';
      const verificationStatus: TaxVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null;
      const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 64) : makeTaxId('jur');
      const nowIso = new Date().toISOString();

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO jurisdictions (
            id, business_id, code, name, country_code, currency, effective_from, effective_to,
            verification_status, active, note, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, code, effective_from) DO UPDATE SET
            name = excluded.name,
            country_code = excluded.country_code,
            currency = excluded.currency,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at`
        ).bind(id, businessId, code, name, countryCode, currency, effectiveFrom, effectiveTo, verificationStatus, active, note, nowIso, nowIso),
        buildSyncIdempotencyStmt(env.DB, businessId, idemKey, 'jurisdictions', id, { jurisdiction_id: id }, nowIso),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, jurisdiction_id: id }, 201);
    });

    router.post('/api/v2/tax/categories', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'tax_categories', idemKey);
      if (dup) return jsonResponse({ ok: true, business_id: businessId, deduplicated: true, ...dup });

      const jurisdictionId = String(body.jurisdiction_id || '').trim();
      const code = String(body.code || '').trim().toUpperCase().slice(0, 40);
      const name = String(body.name || '').trim().slice(0, 120);
      const taxFamily = String(body.tax_family || 'VAT').trim().toUpperCase() as TaxFamily;
      const supplyType = String(body.supply_type || 'STANDARD').trim().toUpperCase() as TaxSupplyType;
      const kraCode = String(body.kra_tax_ty_cd || 'B').trim().toUpperCase();
      if (
        !jurisdictionId ||
        !code ||
        !name ||
        !['VAT', 'WHT', 'WHVAT', 'TOT', 'EXCISE', 'CORP_TAX'].includes(taxFamily) ||
        !['STANDARD', 'ZERO_RATED', 'EXEMPT', 'NON_VAT'].includes(supplyType) ||
        !['A', 'B', 'C', 'D', 'E'].includes(kraCode)
      ) {
        throw new GuardError(400, 'INVALID_TAX_CATEGORY', 'Valid jurisdiction_id, code, name, tax_family, supply_type, and kra_tax_ty_cd are required.');
      }

      const jurRow = await env.DB.prepare('SELECT id FROM jurisdictions WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, jurisdictionId)
        .first<{ id: string }>();
      if (!jurRow) {
        throw new GuardError(404, 'JURISDICTION_NOT_FOUND', 'Jurisdiction does not belong to this business.');
      }

      const isInputClaimable = body.is_input_claimable === false || body.is_input_claimable === 0 ? 0 : 1;
      const verificationStatus: TaxVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null;
      const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 64) : makeTaxId('tcat');
      const nowIso = new Date().toISOString();

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO tax_categories (
            id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd,
            is_input_claimable, verification_status, active, note, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, code) DO UPDATE SET
            jurisdiction_id = excluded.jurisdiction_id,
            name = excluded.name,
            tax_family = excluded.tax_family,
            supply_type = excluded.supply_type,
            kra_tax_ty_cd = excluded.kra_tax_ty_cd,
            is_input_claimable = excluded.is_input_claimable,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at`
        ).bind(id, businessId, jurisdictionId, code, name, taxFamily, supplyType, kraCode, isInputClaimable, verificationStatus, active, note, nowIso, nowIso),
        buildSyncIdempotencyStmt(env.DB, businessId, idemKey, 'tax_categories', id, { tax_category_id: id }, nowIso),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, tax_category_id: id }, 201);
    });

    router.post('/api/v2/tax/rates', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'tax_rates', idemKey);
      if (dup) return jsonResponse({ ok: true, business_id: businessId, deduplicated: true, ...dup });

      const jurisdictionId = String(body.jurisdiction_id || '').trim();
      const taxCategoryId = String(body.tax_category_id || '').trim();
      const effectiveFrom = String(body.effective_from || '').trim().slice(0, 10);
      if (!jurisdictionId || !taxCategoryId || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new GuardError(400, 'INVALID_TAX_RATE', 'jurisdiction_id, tax_category_id, and effective_from (YYYY-MM-DD) are required.');
      }

      const catRow = await env.DB.prepare(
        'SELECT id, jurisdiction_id FROM tax_categories WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, taxCategoryId)
        .first<{ id: string; jurisdiction_id: string }>();
      if (!catRow || catRow.jurisdiction_id !== jurisdictionId) {
        throw new GuardError(404, 'TAX_CATEGORY_NOT_FOUND', 'Tax category does not match jurisdiction for this business.');
      }

      const rateBps = Math.max(0, Math.trunc(Number(body.rate_bps ?? 0)));
      const specificMinor = Math.max(0, Math.trunc(Number(body.specific_minor_per_unit ?? 0)));
      const calcMethod = String(body.calculation_method || 'PERCENTAGE').trim().toUpperCase() as TaxCalculationMethod;
      if (!['PERCENTAGE', 'SPECIFIC_PER_UNIT', 'COMPOUND'].includes(calcMethod)) {
        throw new GuardError(400, 'INVALID_CALCULATION_METHOD', 'calculation_method must be PERCENTAGE, SPECIFIC_PER_UNIT, or COMPOUND.');
      }
      const compoundOnExcise = body.compound_on_excise ? 1 : 0;
      const effectiveTo =
        typeof body.effective_to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_to.trim())
          ? body.effective_to.trim()
          : null;
      const verificationStatus: TaxVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null;
      const nowIso = new Date().toISOString();
      const requestedId = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 64) : '';
      let rateId = requestedId || makeTaxId('tr');
      let ruleVersion =
        typeof body.rule_version === 'string' && body.rule_version.trim()
          ? body.rule_version.trim().slice(0, 64)
          : `v_${effectiveFrom}_${Date.now().toString(36)}`;

      const stmts: D1Statement[] = [];

      if (requestedId) {
        const [existingRate, usedTx] = await Promise.all([
          env.DB.prepare('SELECT * FROM tax_rates WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, requestedId)
            .first<TaxRateRow>(),
          env.DB.prepare(
            'SELECT id FROM transaction_tax_records WHERE business_id = ? AND tax_rate_id = ? LIMIT 1'
          )
            .bind(businessId, requestedId)
            .first<{ id: string }>(),
        ]);

        // Preserve historical rule_version intact whenever transactions already reference it
        const rateParamsChanged =
          existingRate &&
          (Number(existingRate.rate_bps) !== rateBps ||
            Number(existingRate.specific_minor_per_unit) !== specificMinor ||
            existingRate.calculation_method !== calcMethod ||
            Boolean(existingRate.compound_on_excise) !== Boolean(compoundOnExcise) ||
            existingRate.effective_from !== effectiveFrom);

        if (existingRate && usedTx && rateParamsChanged) {
          const dayBefore = new Date(Date.parse(`${effectiveFrom}T00:00:00Z`) - 86_400_000)
            .toISOString()
            .slice(0, 10);
          const closeDate = dayBefore >= existingRate.effective_from ? dayBefore : existingRate.effective_from;
          stmts.push(
            env.DB.prepare(
              `UPDATE tax_rates SET effective_to = ?, updated_at = ? WHERE business_id = ? AND id = ?`
            ).bind(closeDate, nowIso, businessId, existingRate.id)
          );
          rateId = makeTaxId('tr');
          if (ruleVersion === existingRate.rule_version) {
            ruleVersion = `v_${effectiveFrom}_${Date.now().toString(36)}`;
          }
          stmts.push(
            env.DB.prepare(
              `INSERT INTO tax_rates (
                id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps,
                specific_minor_per_unit, calculation_method, compound_on_excise, effective_from,
                effective_to, verification_status, active, note, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              rateId,
              businessId,
              jurisdictionId,
              taxCategoryId,
              ruleVersion,
              rateBps,
              specificMinor,
              calcMethod,
              compoundOnExcise,
              effectiveFrom,
              effectiveTo,
              verificationStatus,
              active,
              note,
              ctx.staff_id || ctx.uid,
              nowIso,
              nowIso
            )
          );
        } else if (existingRate) {
          stmts.push(
            env.DB.prepare(
              `UPDATE tax_rates SET
                rate_bps = ?, specific_minor_per_unit = ?, calculation_method = ?,
                compound_on_excise = ?, effective_from = ?, effective_to = ?,
                verification_status = ?, active = ?, note = ?, rule_version = ?, updated_at = ?
               WHERE business_id = ? AND id = ?`
            ).bind(
              rateBps,
              specificMinor,
              calcMethod,
              compoundOnExcise,
              effectiveFrom,
              effectiveTo,
              verificationStatus,
              active,
              note,
              ruleVersion,
              nowIso,
              businessId,
              existingRate.id
            )
          );
          rateId = existingRate.id;
        }
      }

      if (stmts.length === 0) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO tax_rates (
              id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps,
              specific_minor_per_unit, calculation_method, compound_on_excise, effective_from,
              effective_to, verification_status, active, note, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, tax_category_id, rule_version) DO UPDATE SET
              rate_bps = excluded.rate_bps,
              specific_minor_per_unit = excluded.specific_minor_per_unit,
              calculation_method = excluded.calculation_method,
              compound_on_excise = excluded.compound_on_excise,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = excluded.active,
              note = excluded.note,
              updated_at = excluded.updated_at`
          ).bind(
            rateId,
            businessId,
            jurisdictionId,
            taxCategoryId,
            ruleVersion,
            rateBps,
            specificMinor,
            calcMethod,
            compoundOnExcise,
            effectiveFrom,
            effectiveTo,
            verificationStatus,
            active,
            note,
            ctx.staff_id || ctx.uid,
            nowIso,
            nowIso
          )
        );
      }

      stmts.push(
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idemKey,
          'tax_rates',
          rateId,
          { tax_rate_id: rateId, rule_version: ruleVersion },
          nowIso
        )
      );
      await execBatches(env.DB, stmts);

      return jsonResponse({ ok: true, business_id: businessId, tax_rate_id: rateId, rule_version: ruleVersion }, 201);
    });

    router.post('/api/v2/tax/classifications', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idemKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const dup = await checkSyncIdempotency(env.DB, businessId, 'product_tax_classification', idemKey);
      if (dup) return jsonResponse({ ok: true, business_id: businessId, deduplicated: true, ...dup });

      const skuId = String(body.sku_id || '').trim();
      const jurisdictionId = String(body.jurisdiction_id || '').trim();
      const taxCategoryId = String(body.tax_category_id || '').trim();
      const effectiveFrom = String(body.effective_from || '').trim().slice(0, 10);

      if (!skuId || !jurisdictionId || !taxCategoryId || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new GuardError(
          400,
          'INVALID_CLASSIFICATION',
          'sku_id, jurisdiction_id, tax_category_id, and effective_from (YYYY-MM-DD) are required. Classification must be per product.'
        );
      }

      const [skuRow, catRow] = await Promise.all([
        env.DB.prepare('SELECT id, branch_id, sku_code, name, item_cls_cd FROM vendor_skus WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, skuId)
          .first<{ id: string; branch_id: string; sku_code: string; name: string; item_cls_cd: string | null }>(),
        env.DB.prepare('SELECT id, jurisdiction_id FROM tax_categories WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, taxCategoryId)
          .first<{ id: string; jurisdiction_id: string }>(),
      ]);

      if (!skuRow) {
        throw new GuardError(404, 'SKU_NOT_FOUND', `Product '${skuId}' not found for this business.`);
      }
      if (skuRow.branch_id !== branchId) {
        throw new GuardError(404, 'SKU_NOT_FOUND', 'Product does not belong to this business and branch.');
      }
      requirePermission(ctx, 'ledger.post', skuRow.branch_id);
      if (!catRow || catRow.jurisdiction_id !== jurisdictionId) {
        throw new GuardError(404, 'TAX_CATEGORY_NOT_FOUND', 'Tax category not found under selected jurisdiction.');
      }

      const exciseCategoryId =
        typeof body.excise_category_id === 'string' && body.excise_category_id.trim()
          ? body.excise_category_id.trim()
          : null;
      const whtCategoryId =
        typeof body.wht_category_id === 'string' && body.wht_category_id.trim()
          ? body.wht_category_id.trim()
          : null;
      const hsCode = typeof body.hs_code === 'string' && body.hs_code.trim() ? body.hs_code.trim().slice(0, 32) : null;
      const itemClsCd =
        typeof body.item_cls_cd === 'string' && body.item_cls_cd.trim()
          ? body.item_cls_cd.trim().slice(0, 32)
          : skuRow.item_cls_cd;
      const taxInclusive = body.tax_inclusive === false || body.tax_inclusive === 0 ? 0 : 1;
      const effectiveTo =
        typeof body.effective_to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_to.trim())
          ? body.effective_to.trim()
          : null;
      const verificationStatus: TaxVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null;
      const id = makeTaxId('ptc');
      const nowIso = new Date().toISOString();

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO product_tax_classification (
            id, business_id, branch_id, sku_id, product_code, product_name, jurisdiction_id,
            tax_category_id, excise_category_id, wht_category_id, hs_code, item_cls_cd,
            tax_inclusive, effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, sku_id, jurisdiction_id, effective_from) DO UPDATE SET
            tax_category_id = excluded.tax_category_id,
            excise_category_id = excluded.excise_category_id,
            wht_category_id = excluded.wht_category_id,
            hs_code = excluded.hs_code,
            item_cls_cd = excluded.item_cls_cd,
            tax_inclusive = excluded.tax_inclusive,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          businessId,
          branchId,
          skuId,
          skuRow.sku_code,
          skuRow.name,
          jurisdictionId,
          taxCategoryId,
          exciseCategoryId,
          whtCategoryId,
          hsCode,
          itemClsCd,
          taxInclusive,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          active,
          note,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        ),
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idemKey,
          'product_tax_classification',
          id,
          { classification_id: id, sku_id: skuId },
          nowIso
        ),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, classification_id: id, sku_id: skuId }, 201);
    });

    router.post('/api/v2/tax/exemptions', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idemKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const dup = await checkSyncIdempotency(env.DB, businessId, 'exemptions', idemKey);
      if (dup) return jsonResponse({ ok: true, business_id: businessId, deduplicated: true, ...dup });

      const jurisdictionId = String(body.jurisdiction_id || '').trim();
      const exemptionType = String(body.exemption_type || '').trim().toUpperCase() as TaxExemptionType;
      const subjectId = String(body.subject_id || '').trim().slice(0, 96);
      const effectiveFrom = String(body.effective_from || '').trim().slice(0, 10);
      if (
        !jurisdictionId ||
        !['CUSTOMER', 'PRODUCT', 'CERTIFICATE', 'TRANSACTION'].includes(exemptionType) ||
        !subjectId ||
        !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)
      ) {
        throw new GuardError(400, 'INVALID_EXEMPTION', 'jurisdiction_id, exemption_type, subject_id, and effective_from are required.');
      }

      const taxCategoryId =
        typeof body.tax_category_id === 'string' && body.tax_category_id.trim()
          ? body.tax_category_id.trim()
          : null;
      const jurisdiction = await env.DB.prepare(
        'SELECT id FROM jurisdictions WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, jurisdictionId)
        .first<{ id: string }>();
      if (!jurisdiction) {
        throw new GuardError(404, 'JURISDICTION_NOT_FOUND', 'Jurisdiction does not belong to this business.');
      }
      if (taxCategoryId) {
        const category = await env.DB.prepare(
          'SELECT id FROM tax_categories WHERE business_id = ? AND id = ? AND jurisdiction_id = ? LIMIT 1'
        )
          .bind(businessId, taxCategoryId, jurisdictionId)
          .first<{ id: string }>();
        if (!category) {
          throw new GuardError(404, 'TAX_CATEGORY_NOT_FOUND', 'Tax category does not belong to this business and jurisdiction.');
        }
      }
      if (exemptionType === 'CUSTOMER') {
        const customer = await env.DB.prepare(
          'SELECT id, branch_id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, subjectId)
          .first<{ id: string; branch_id: string }>();
        if (!customer || customer.branch_id !== branchId) {
          throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'Customer does not belong to this business and branch.');
        }
        requirePermission(ctx, 'ledger.post', customer.branch_id);
      } else if (exemptionType === 'PRODUCT' || exemptionType === 'TRANSACTION') {
        if (!(exemptionType === 'TRANSACTION' && subjectId === '*')) {
          const sku = await env.DB.prepare(
            'SELECT id, branch_id FROM vendor_skus WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, subjectId)
            .first<{ id: string; branch_id: string }>();
          if (!sku || sku.branch_id !== branchId) {
            throw new GuardError(404, 'SKU_NOT_FOUND', 'Exemption product does not belong to this business and branch.');
          }
          requirePermission(ctx, 'ledger.post', sku.branch_id);
        }
      }
      const certificateRef =
        typeof body.certificate_ref === 'string' && body.certificate_ref.trim()
          ? body.certificate_ref.trim().slice(0, 64)
          : null;
      if (exemptionType === 'CERTIFICATE' && !certificateRef) {
        throw new GuardError(400, 'MISSING_CERTIFICATE', 'certificate_ref is required for certificate exemptions.');
      }
      const exemptionRateBps = Math.max(0, Math.trunc(Number(body.exemption_rate_bps ?? 0)));
      const effectiveTo =
        typeof body.effective_to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_to.trim())
          ? body.effective_to.trim()
          : null;
      const verificationStatus: TaxVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null;
      const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 64) : makeTaxId('ex');
      const nowIso = new Date().toISOString();
      const existingExemption = await env.DB.prepare(
        'SELECT business_id, branch_id FROM exemptions WHERE id = ? LIMIT 1'
      )
        .bind(id)
        .first<{ business_id: string; branch_id: string }>();
      if (
        existingExemption &&
        (existingExemption.business_id !== businessId || existingExemption.branch_id !== branchId)
      ) {
        throw new GuardError(404, 'EXEMPTION_NOT_FOUND', 'Tax exemption not found for this business and branch.');
      }

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO exemptions (
            id, business_id, branch_id, jurisdiction_id, exemption_type, subject_id,
            tax_category_id, certificate_ref, exemption_rate_bps, effective_from, effective_to,
            verification_status, active, note, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            exemption_type = excluded.exemption_type,
            subject_id = excluded.subject_id,
            tax_category_id = excluded.tax_category_id,
            certificate_ref = excluded.certificate_ref,
            exemption_rate_bps = excluded.exemption_rate_bps,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at
          WHERE exemptions.business_id = excluded.business_id
            AND exemptions.branch_id = excluded.branch_id`
        ).bind(
          id,
          businessId,
          branchId,
          jurisdictionId,
          exemptionType,
          subjectId,
          taxCategoryId,
          certificateRef,
          exemptionRateBps,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          active,
          note,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        ),
        buildSyncIdempotencyStmt(env.DB, businessId, idemKey, 'exemptions', id, { exemption_id: id }, nowIso),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, exemption_id: id }, 201);
    });

    router.post('/api/v2/tax/calculate', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      const commit = Boolean(body.commit);
      const postLedger = Boolean(body.post_journal);
      requirePermission(ctx, commit || postLedger ? 'ledger.post' : 'reports.view', branchId);

      const nowIso = new Date().toISOString();
      const asOfDate =
        typeof body.tx_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.tx_date.trim())
          ? body.tx_date.trim()
          : nowIso.slice(0, 10);
      const direction: TaxDirection = body.direction === 'INPUT' ? 'INPUT' : 'OUTPUT';
      const adjustmentKind: TaxAdjustmentKind =
        body.adjustment_kind === 'CREDIT_NOTE' || body.adjustment_kind === 'DEBIT_NOTE'
          ? body.adjustment_kind
          : 'NONE';
      const docType: TaxDocType =
        adjustmentKind === 'CREDIT_NOTE'
          ? 'CREDIT_NOTE'
          : adjustmentKind === 'DEBIT_NOTE'
            ? 'DEBIT_NOTE'
            : typeof body.doc_type === 'string' &&
                ['POS_SALE', 'INVOICE', 'BILL', 'CREDIT_NOTE', 'DEBIT_NOTE', 'RESTOCK', 'WHT_WITHHOLDING', 'TAX_ADJUSTMENT'].includes(
                  body.doc_type
                )
              ? (body.doc_type as TaxDocType)
              : direction === 'INPUT'
                ? 'BILL'
                : 'INVOICE';

      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (rawLines.length === 0 || rawLines.length > 100) {
        throw new GuardError(400, 'INVALID_LINES', 'Provide between 1 and 100 line items.');
      }

      const idemKey = commit || postLedger ? `${branchId}:${requireIdempotencyKey(request, body)}` : '';
      if (commit && idemKey) {
        const dup = await checkSyncIdempotency(env.DB, businessId, 'transaction_tax_records', idemKey);
        if (dup) return jsonResponse({ ok: true, business_id: businessId, deduplicated: true, ...dup });
      }

      // Preserve historical rule_version if referencing an original transaction (e.g. Credit/Debit Note)
      const refSourceId =
        typeof body.reference_source_id === 'string' && body.reference_source_id.trim()
          ? body.reference_source_id.trim()
          : null;
      const pinnedBySku = new Map<string, PinnedTaxRuleSnapshot>();
      if (refSourceId) {
        const refRows = await env.DB.prepare(
          `SELECT sku_id, snapshot_json FROM transaction_tax_records
           WHERE business_id = ? AND source_id = ? LIMIT 100`
        )
          .bind(businessId, refSourceId)
          .all<{ sku_id: string | null; snapshot_json: string }>();
        for (const r of refRows.results || []) {
          if (!r.sku_id) continue;
          try {
            pinnedBySku.set(r.sku_id, JSON.parse(r.snapshot_json) as PinnedTaxRuleSnapshot);
          } catch {
            // Ignore malformed snapshot
          }
        }
      }

      const registry = await loadTaxRegistryBundle(env.DB, businessId);
      const lines: TaxLineInput[] = rawLines.map((raw, idx) => {
        const l = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const skuId = String(l.sku_id || '').trim();
        if (!skuId) {
          throw new GuardError(400, 'MISSING_SKU_ID', `Line ${idx + 1} requires sku_id (per-product tax classification).`);
        }
        return {
          line_id: typeof l.line_id === 'string' ? l.line_id : `line_${idx + 1}`,
          sku_id: skuId,
          sku_name: typeof l.sku_name === 'string' ? l.sku_name : undefined,
          qty: Number(l.qty ?? 1),
          unit_price_minor: parseMinor(l.unit_price_minor, l.unit_price_kes),
          discount_minor: parseMinor(l.discount_minor, l.discount_kes),
          tax_inclusive: typeof l.tax_inclusive === 'boolean' ? l.tax_inclusive : undefined,
          direction,
          adjustment_kind: adjustmentKind,
          customer_id: typeof body.counterparty_id === 'string' ? body.counterparty_id : null,
          certificate_ref: typeof body.certificate_ref === 'string' ? body.certificate_ref : null,
          apply_wht: Boolean(l.apply_wht ?? body.apply_wht),
          apply_whvat: Boolean(l.apply_whvat ?? body.apply_whvat),
          pinned_snapshot:
            (l.pinned_snapshot as PinnedTaxRuleSnapshot | undefined) || pinnedBySku.get(skuId) || null,
        };
      });

      const result = calculateTaxDocument({
        registry,
        businessId,
        branchId,
        asOfDate,
        jurisdictionId: typeof body.jurisdiction_id === 'string' ? body.jurisdiction_id : null,
        customerId: typeof body.counterparty_id === 'string' ? body.counterparty_id : null,
        certificateRef: typeof body.certificate_ref === 'string' ? body.certificate_ref : null,
        direction,
        adjustmentKind,
        lines,
      });

      if (!commit) {
        return jsonResponse({ ok: true, business_id: businessId, committed: false, calculation: result });
      }

      const sourceType = String(body.source_type || docType).trim().slice(0, 48);
      const sourceId = String(body.source_id || makeTaxId('tx')).trim().slice(0, 80);
      const periodYm = periodYmFromDate(asOfDate);
      const counterpartyId =
        typeof body.counterparty_id === 'string' && body.counterparty_id.trim()
          ? body.counterparty_id.trim().slice(0, 64)
          : null;
      const counterpartyPin =
        typeof body.counterparty_pin === 'string' && body.counterparty_pin.trim()
          ? body.counterparty_pin.trim().toUpperCase().slice(0, 24)
          : null;
      const etimsInvcNo =
        typeof body.etims_invc_no === 'string' && body.etims_invc_no.trim()
          ? body.etims_invc_no.trim().slice(0, 48)
          : null;

      let journalId: string | null = null;
      if (postLedger) {
        const actor = ctx.staff_id || ctx.uid;
        if (adjustmentKind === 'CREDIT_NOTE' || adjustmentKind === 'DEBIT_NOTE') {
          const jInput = buildTaxAdjustmentOrProvisionJournalInput({
            journalId: makeJournalId('jrn'),
            businessId,
            legalEntityId: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branchId,
            entryDate: asOfDate,
            sourceId,
            kind: adjustmentKind === 'CREDIT_NOTE' ? 'TAX_CREDIT_NOTE' : 'TAX_DEBIT_NOTE',
            taxableMinor: result.taxable_minor,
            taxMinor: result.vat_minor,
            counterpartAccountCode:
              typeof body.counterpart_account_code === 'string'
                ? body.counterpart_account_code
                : undefined,
            createdBy: actor,
          });
          const posted = await postJournal(env.DB, jInput, `${idemKey}:tax_adj`);
          journalId = posted.entry.id;
        } else if (result.wht_minor > 0 || result.whvat_minor > 0) {
          const jInput = buildWithholdingTaxJournalInput({
            journalId: makeJournalId('jrn'),
            businessId,
            legalEntityId: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branchId,
            entryDate: asOfDate,
            sourceId,
            role: direction === 'INPUT' ? 'WITHHELD_FROM_SUPPLIER' : 'SUFFERED_FROM_CUSTOMER',
            whtMinor: result.wht_minor,
            whvatMinor: result.whvat_minor,
            counterpartAccountCode:
              typeof body.counterpart_account_code === 'string'
                ? body.counterpart_account_code
                : undefined,
            createdBy: actor,
          });
          const posted = await postJournal(env.DB, jInput, `${idemKey}:wht`);
          journalId = posted.entry.id;
        } else if (result.excise_duty_minor > 0) {
          const jInput = buildTaxAdjustmentOrProvisionJournalInput({
            journalId: makeJournalId('jrn'),
            businessId,
            legalEntityId: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branchId,
            entryDate: asOfDate,
            sourceId,
            kind: 'EXCISE_DUTY',
            taxMinor: result.excise_duty_minor,
            createdBy: actor,
          });
          const posted = await postJournal(env.DB, jInput, `${idemKey}:excise`);
          journalId = posted.entry.id;
        }
      }

      const stmts: D1Statement[] = [];
      const recordIds: string[] = [];
      for (let i = 0; i < result.lines.length; i += 1) {
        const ln = result.lines[i];
        const recId = makeTaxId('txr');
        recordIds.push(recId);
        const lineIdem = `${idemKey}:ln:${i}`;
        stmts.push(
          env.DB.prepare(
            `INSERT INTO transaction_tax_records (
              id, business_id, branch_id, tx_date, period_ym, direction, doc_type,
              source_type, source_id, line_id, sku_id, counterparty_id, counterparty_pin,
              etims_invc_no, jurisdiction_id, tax_category_id, tax_rate_id, classification_id,
              exemption_id, rule_version, supply_type, tax_inclusive, rate_bps, excise_rate_bps,
              taxable_minor, tax_minor, claimable_input_vat_minor, non_claimable_input_vat_minor,
              excise_minor, wht_minor, whvat_minor, total_minor, verification_status,
              snapshot_json, journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            recId,
            businessId,
            branchId,
            asOfDate,
            periodYm,
            ln.direction,
            docType,
            sourceType,
            sourceId,
            ln.line_id,
            ln.sku_id,
            counterpartyId,
            counterpartyPin,
            etimsInvcNo,
            ln.snapshot.jurisdiction_id,
            ln.snapshot.tax_category_id,
            ln.snapshot.tax_rate_id,
            ln.snapshot.classification_id,
            ln.snapshot.exemption_id,
            ln.rule_version,
            ln.supply_type,
            ln.snapshot.tax_inclusive ? 1 : 0,
            ln.rate_bps,
            ln.excise_rate_bps,
            ln.taxable_minor,
            ln.vat_minor,
            ln.claimable_input_vat_minor,
            ln.non_claimable_input_vat_minor,
            ln.excise_duty_minor,
            ln.wht_minor,
            ln.whvat_minor,
            ln.total_minor,
            ln.verification_status,
            JSON.stringify(ln.snapshot),
            journalId,
            lineIdem,
            ctx.staff_id || ctx.uid,
            nowIso
          )
        );
      }

      stmts.push(
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idemKey,
          'transaction_tax_records',
          sourceId,
          { source_id: sourceId, record_ids: recordIds, journal_id: journalId },
          nowIso
        )
      );
      await execBatches(env.DB, stmts);

      return jsonResponse(
        {
          ok: true,
          business_id: businessId,
          committed: true,
          source_id: sourceId,
          record_ids: recordIds,
          journal_id: journalId,
          calculation: result,
        },
        201
      );
    });

    router.get('/api/v2/tax/transactions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = (url.searchParams.get('period_ym') || '').trim().slice(0, 7);

      const res = periodYm
        ? await env.DB.prepare(
            `SELECT * FROM transaction_tax_records
             WHERE business_id = ? AND period_ym = ?
             ORDER BY tx_date DESC, created_at DESC LIMIT 200`
          )
            .bind(businessId, periodYm)
            .all<StoredTransactionTaxRecord>()
        : await env.DB.prepare(
            `SELECT * FROM transaction_tax_records
             WHERE business_id = ?
             ORDER BY tx_date DESC, created_at DESC LIMIT 200`
          )
            .bind(businessId)
            .all<StoredTransactionTaxRecord>();

      return jsonResponse({ ok: true, business_id: businessId, transactions: res.results || [] });
    });

    router.post('/api/v2/tax/vat-returns/prepare', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idemKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'vat_returns', idemKey);
      if (dup) return jsonResponse({ ok: true, business_id: businessId, deduplicated: true, ...dup });

      const periodYm = String(body.period_ym || periodYmFromDate()).trim().slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(periodYm)) {
        throw new GuardError(400, 'INVALID_PERIOD', 'period_ym must be YYYY-MM.');
      }

      const nowIso = new Date().toISOString();
      await ensureTaxRegistrySeed(env.DB, businessId, nowIso);
      const registry = await loadTaxRegistryBundle(env.DB, businessId);
      const jur = resolveEffectiveJurisdiction(registry.jurisdictions, {
        businessId,
        jurisdictionId: typeof body.jurisdiction_id === 'string' ? body.jurisdiction_id : null,
        asOfDate: `${periodYm}-01`,
      });
      const jurisdictionId = jur?.id || registry.jurisdictions[0]?.id || `jur_ke_${businessId}`;

      const txRes = await env.DB.prepare(
        `SELECT * FROM transaction_tax_records
         WHERE business_id = ? AND period_ym = ?
         ORDER BY tx_date ASC LIMIT 500`
      )
        .bind(businessId, periodYm)
        .all<StoredTransactionTaxRecord>();

      const summary = prepareVatReturn({
        periodYm,
        jurisdictionId,
        records: txRes.results || [],
        priorCreditCarryforwardMinor: parseMinor(
          body.prior_credit_carryforward_minor,
          body.prior_credit_carryforward_kes
        ),
      });

      const totRate =
        (() => {
          const cat = registry.tax_categories.find(
            (c) => c.business_id === businessId && c.jurisdiction_id === jurisdictionId && c.tax_family === 'TOT'
          );
          return cat
            ? resolveEffectiveTaxRate(registry.tax_rates, {
                businessId,
                jurisdictionId,
                taxCategoryId: cat.id,
                asOfDate: `${periodYm}-01`,
              })
            : null;
        })();

      const totEstimate = calculateTurnoverTaxEstimate({
        grossTurnoverMinor:
          summary.standard_output_taxable_minor +
          summary.zero_rated_sales_minor +
          summary.exempt_sales_minor +
          summary.non_vat_sales_minor,
        totRateRule: totRate,
      });

      const returnId = makeTaxId('vatr');
      const status = body.status === 'REVIEWED' || body.status === 'FILED' ? body.status : 'DRAFT';

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO vat_returns (
            id, business_id, branch_id, jurisdiction_id, period_ym, start_date, end_date,
            standard_output_taxable_minor, standard_output_vat_minor, zero_rated_sales_minor,
            exempt_sales_minor, non_vat_sales_minor, credit_note_tax_adj_minor,
            debit_note_tax_adj_minor, input_vat_claimable_minor, input_vat_non_claimable_minor,
            whvat_credit_minor, excise_total_minor, wht_total_minor, turnover_tax_minor,
            corp_tax_estimate_minor, net_vat_payable_minor, net_vat_credit_carryforward_minor,
            status, journal_id, report_json, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
        ).bind(
          returnId,
          businessId,
          branchId,
          jurisdictionId,
          periodYm,
          summary.start_date,
          summary.end_date,
          summary.standard_output_taxable_minor,
          summary.standard_output_vat_minor,
          summary.zero_rated_sales_minor,
          summary.exempt_sales_minor,
          summary.non_vat_sales_minor,
          summary.credit_note_tax_adj_minor,
          summary.debit_note_tax_adj_minor,
          summary.input_vat_claimable_minor,
          summary.input_vat_non_claimable_minor,
          summary.whvat_credit_minor,
          summary.excise_total_minor,
          summary.wht_total_minor,
          totEstimate.turnover_tax_minor,
          parseMinor(body.corp_tax_estimate_minor),
          summary.net_vat_payable_minor,
          summary.net_vat_credit_carryforward_minor,
          status,
          JSON.stringify({ summary, tot_estimate: totEstimate }),
          idemKey,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        ),
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idemKey,
          'vat_returns',
          returnId,
          { vat_return_id: returnId, period_ym: periodYm },
          nowIso
        ),
      ]);

      return jsonResponse(
        {
          ok: true,
          business_id: businessId,
          vat_return_id: returnId,
          summary,
          tot_estimate: totEstimate,
        },
        201
      );
    });

    router.post('/api/v2/tax/vat-returns/:id/post', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const vatReturnId = String(params.id || '').trim();
      const idemKey = requireIdempotencyKey(request, body);

      const vr = await env.DB.prepare(
        `SELECT * FROM vat_returns WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, vatReturnId)
        .first<{
          id: string;
          branch_id: string;
          period_ym: string;
          end_date: string;
          standard_output_vat_minor: number;
          debit_note_tax_adj_minor: number;
          credit_note_tax_adj_minor: number;
          input_vat_claimable_minor: number;
          whvat_credit_minor: number;
          status: string;
          journal_id: string | null;
        }>();

      if (!vr) {
        throw new GuardError(404, 'VAT_RETURN_NOT_FOUND', `VAT return '${vatReturnId}' not found.`);
      }
      if (vr.status === 'POSTED' && vr.journal_id) {
        return jsonResponse({ ok: true, business_id: businessId, deduplicated: true, journal_id: vr.journal_id });
      }

      const netOutVat = Math.max(
        0,
        Number(vr.standard_output_vat_minor || 0) +
          Number(vr.debit_note_tax_adj_minor || 0) -
          Number(vr.credit_note_tax_adj_minor || 0)
      );
      const inVat = Math.max(0, Number(vr.input_vat_claimable_minor || 0));
      const whvat = Math.max(0, Number(vr.whvat_credit_minor || 0));
      if (netOutVat === 0 && inVat === 0 && whvat === 0) {
        throw new GuardError(400, 'ZERO_VAT_RETURN', 'Cannot post a VAT return with zero Output VAT, Input VAT, and WHVAT credits.');
      }

      const entryDate =
        typeof body.entry_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.entry_date.trim())
          ? body.entry_date.trim()
          : vr.end_date;

      const jInput = buildTaxReturnNettingJournalInput({
        journalId: makeJournalId('jrn'),
        businessId,
        legalEntityId: ctx.branch_legal_entity_map[vr.branch_id] || ctx.legal_entity_id,
        branchId: vr.branch_id,
        entryDate,
        vatReturnId: vr.id,
        periodYm: vr.period_ym,
        netOutputVatMinor: netOutVat,
        claimableInputVatMinor: inVat,
        whvatCreditMinor: whvat,
        createdBy: ctx.staff_id || ctx.uid,
      });

      const nowIso = new Date().toISOString();
      const updateStmt = env.DB.prepare(
        `UPDATE vat_returns SET status = 'POSTED', journal_id = ?, updated_at = ? WHERE business_id = ? AND id = ?`
      ).bind(jInput.id!, nowIso, businessId, vr.id);

      const posted = await postJournal(env.DB, jInput, idemKey, {
        extraStatements: [updateStmt],
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        vat_return_id: vr.id,
        journal_id: posted.entry.id,
      });
    });

    router.get('/api/v2/tax/reconciliation', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm =
        (url.searchParams.get('period_ym') || '').trim().slice(0, 7) ||
        periodYmFromDate();

      const report = await computePeriodReconciliationData(env.DB, businessId, periodYm);
      return jsonResponse({ ok: true, business_id: businessId, report });
    });

    router.post('/api/v2/tax/reconciliation', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idemKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'tax_reconciliation_runs', idemKey);
      if (dup) return jsonResponse({ ok: true, business_id: businessId, deduplicated: true, ...dup });

      const periodYm = String(body.period_ym || periodYmFromDate()).trim().slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(periodYm)) {
        throw new GuardError(400, 'INVALID_PERIOD', 'period_ym must be YYYY-MM.');
      }

      const report = await computePeriodReconciliationData(env.DB, businessId, periodYm);
      const runId = makeTaxId('trecon');
      const nowIso = new Date().toISOString();

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO tax_reconciliation_runs (
            id, business_id, branch_id, period_ym, matched_count, ledger_only_count,
            etims_only_count, mismatch_count, failed_etims_count, ledger_output_vat_minor,
            etims_output_vat_minor, variance_minor, report_json, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          runId,
          businessId,
          branchId,
          periodYm,
          report.matched_count,
          report.ledger_only_count,
          report.etims_only_count,
          report.mismatch_count,
          report.failed_etims_count,
          report.ledger_output_vat_minor,
          report.etims_output_vat_minor,
          report.variance_minor,
          JSON.stringify(report),
          idemKey,
          ctx.staff_id || ctx.uid,
          nowIso
        ),
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idemKey,
          'tax_reconciliation_runs',
          runId,
          { run_id: runId, period_ym: periodYm },
          nowIso
        ),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, run_id: runId, report }, 201);
    });

    router.get('/api/v2/tax/exceptions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm =
        (url.searchParams.get('period_ym') || '').trim().slice(0, 7) ||
        periodYmFromDate();
      const asOfDate =
        (url.searchParams.get('as_of_date') || '').trim().slice(0, 10) ||
        new Date().toISOString().slice(0, 10);

      const [skusRes, clsRes, exRes, txRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, sku_code, name FROM vendor_skus
           WHERE business_id = ? AND deleted_at IS NULL LIMIT 250`
        )
          .bind(businessId)
          .all<{ id: string; sku_code: string | null; name: string }>(),
        env.DB.prepare(
          `SELECT * FROM product_tax_classification WHERE business_id = ? LIMIT 300`
        )
          .bind(businessId)
          .all<ProductTaxClassificationRow>(),
        env.DB.prepare(`SELECT * FROM exemptions WHERE business_id = ? LIMIT 200`)
          .bind(businessId)
          .all<TaxExemptionRow>(),
        env.DB.prepare(
          `SELECT * FROM transaction_tax_records WHERE business_id = ? AND period_ym = ? LIMIT 300`
        )
          .bind(businessId, periodYm)
          .all<StoredTransactionTaxRecord>(),
      ]);

      const report = buildTaxExceptionReport({
        periodYm,
        asOfDate,
        skus: skusRes.results || [],
        classifications: clsRes.results || [],
        exemptions: exRes.results || [],
        records: txRes.results || [],
      });

      return jsonResponse({ ok: true, business_id: businessId, report });
    });

    router.post('/api/v2/tax/estimates', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      const postLedger = Boolean(body.post_journal);
      requirePermission(ctx, postLedger ? 'ledger.post' : 'reports.view', branchId);

      const kind = body.tax_family === 'CORP_TAX' ? 'CORP_TAX' : 'TOT';
      const asOfDate =
        typeof body.as_of_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.as_of_date.trim())
          ? body.as_of_date.trim()
          : new Date().toISOString().slice(0, 10);

      const registry = await loadTaxRegistryBundle(env.DB, businessId);
      const jur = resolveEffectiveJurisdiction(registry.jurisdictions, {
        businessId,
        jurisdictionId: typeof body.jurisdiction_id === 'string' ? body.jurisdiction_id : null,
        asOfDate,
      });
      const jurisdictionId = jur?.id || registry.jurisdictions[0]?.id || `jur_ke_${businessId}`;
      const cat = registry.tax_categories.find(
        (c) => c.business_id === businessId && c.jurisdiction_id === jurisdictionId && c.tax_family === kind
      );
      const rateRule = cat
        ? resolveEffectiveTaxRate(registry.tax_rates, {
            businessId,
            jurisdictionId,
            taxCategoryId: cat.id,
            asOfDate,
          })
        : null;

      let estimate: Record<string, unknown>;
      let taxMinor = 0;

      if (kind === 'TOT') {
        const res = calculateTurnoverTaxEstimate({
          grossTurnoverMinor: parseMinor(body.gross_turnover_minor, body.gross_turnover_kes),
          exemptTurnoverMinor: parseMinor(body.exempt_turnover_minor, body.exempt_turnover_kes),
          totRateRule: rateRule,
        });
        taxMinor = res.turnover_tax_minor;
        estimate = res;
      } else {
        const res = calculateCorporationTaxEstimate({
          accountingProfitMinor: parseMinor(body.accounting_profit_minor, body.accounting_profit_kes),
          nonDeductibleExpensesMinor: parseMinor(body.non_deductible_expenses_minor),
          capitalAllowancesMinor: parseMinor(body.capital_allowances_minor),
          taxLossBroughtForwardMinor: parseMinor(body.tax_loss_brought_forward_minor),
          installmentTaxPaidMinor: parseMinor(body.installment_tax_paid_minor),
          corpTaxRateRule: rateRule,
        });
        taxMinor = res.net_corp_tax_payable_minor;
        estimate = res;
      }

      let journalId: string | null = null;
      if (postLedger) {
        const idemKey = requireIdempotencyKey(request, body);
        if (taxMinor <= 0) {
          throw new GuardError(400, 'ZERO_TAX_ESTIMATE', 'Tax estimate must be > 0 minor units to post a provision journal.');
        }
        const jInput = buildTaxAdjustmentOrProvisionJournalInput({
          journalId: makeJournalId('jrn'),
          businessId,
          legalEntityId: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
          branchId,
          entryDate: asOfDate,
          sourceId: makeTaxId(kind === 'TOT' ? 'tot' : 'ctax'),
          kind: kind === 'TOT' ? 'TURNOVER_TAX' : 'CORP_TAX',
          taxMinor,
          createdBy: ctx.staff_id || ctx.uid,
        });
        const posted = await postJournal(env.DB, jInput, idemKey);
        journalId = posted.entry.id;
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        tax_family: kind,
        as_of_date: asOfDate,
        estimate,
        journal_id: journalId,
      });
    });
  },
};
