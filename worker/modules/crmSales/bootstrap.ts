import {
  buildDefaultCrmPolicyRules,
  buildDefaultLoyaltyRule,
  buildDefaultSlaPolicies,
  evaluateTicketSlaBreaches,
} from '../../../src/shared/crmSales/engine.ts';
import type {
  ContractPaymentScheduleRecord,
  CrmLeadRecord,
  CrmOpportunityRecord,
  CrmPolicyRuleRow,
  CustomerContractRecord,
  CustomerDepositRecord,
  GiftCardRecord,
  LayawayPlanRecord,
  LoyaltyAccountRecord,
  LoyaltyRuleRow,
  LoyaltyTransactionRecord,
  SalesOrderRecord,
  SalesQuotationRecord,
  SupportSlaPolicyRow,
  SupportTicketRecord,
} from '../../../src/shared/crmSales/types.ts';
import type { ArCustomerRecord, ArInvoiceRecord } from '../../../src/shared/customerLedger/types.ts';
import type { Env } from '../../index.ts';
import {
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { runBatches } from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

function resolveBusinessId(ctx: BusinessContext, requested: string | null): string {
  return resolveTenantBusinessId(ctx, requested);
}

function cleanIntMinor(val: unknown): number {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.trunc(n);
}

export const crmSalesBootstrapModule: WorkerModule = {
  name: 'crm_sales_bootstrap',
  register(router) {
    router.get('/api/v2/crm-sales/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(
        ctx,
        url.searchParams.get('branch_id')
      );
      requirePermission(
        ctx,
        'sales.read',
        branchScope === '__consolidated__' ? undefined : branchScope
      );
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      const nowIso = new Date().toISOString();

      const stmts = [
        env.DB.prepare(
          'SELECT * FROM ar_customers WHERE business_id = ? ORDER BY name ASC LIMIT 200'
        ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT customer_id, COALESCE(SUM(balance_minor), 0) AS open_minor
               FROM ar_invoices
               WHERE business_id = ? AND branch_id = ? AND status IN ('OPEN', 'PARTIAL')
               GROUP BY customer_id
               LIMIT 200`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT customer_id, COALESCE(SUM(balance_minor), 0) AS open_minor
               FROM ar_invoices
               WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL')
               GROUP BY customer_id
               LIMIT 200`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT i.*, c.name AS customer_name
               FROM ar_invoices i
               LEFT JOIN ar_customers c ON c.business_id = i.business_id AND c.id = i.customer_id
               WHERE i.business_id = ? AND i.branch_id = ?
               ORDER BY i.invoice_date DESC, i.created_at DESC
               LIMIT 150`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT i.*, c.name AS customer_name
               FROM ar_invoices i
               LEFT JOIN ar_customers c ON c.business_id = i.business_id AND c.id = i.customer_id
               WHERE i.business_id = ?
               ORDER BY i.invoice_date DESC, i.created_at DESC
               LIMIT 150`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              'SELECT * FROM crm_leads WHERE business_id = ? AND branch_id = ? ORDER BY updated_at DESC LIMIT 100'
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              'SELECT * FROM crm_leads WHERE business_id = ? ORDER BY updated_at DESC LIMIT 100'
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT o.*, c.name AS customer_name
               FROM crm_opportunities o
               LEFT JOIN ar_customers c ON c.business_id = o.business_id AND c.id = o.customer_id
               WHERE o.business_id = ? AND o.branch_id = ?
               ORDER BY o.updated_at DESC
               LIMIT 100`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT o.*, c.name AS customer_name
               FROM crm_opportunities o
               LEFT JOIN ar_customers c ON c.business_id = o.business_id AND c.id = o.customer_id
               WHERE o.business_id = ?
               ORDER BY o.updated_at DESC
               LIMIT 100`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT q.*, c.name AS customer_name
               FROM sales_quotations q
               LEFT JOIN ar_customers c ON c.business_id = q.business_id AND c.id = q.customer_id
               WHERE q.business_id = ? AND q.branch_id = ?
               ORDER BY q.quote_date DESC, q.created_at DESC
               LIMIT 100`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT q.*, c.name AS customer_name
               FROM sales_quotations q
               LEFT JOIN ar_customers c ON c.business_id = q.business_id AND c.id = q.customer_id
               WHERE q.business_id = ?
               ORDER BY q.quote_date DESC, q.created_at DESC
               LIMIT 100`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT o.*, c.name AS customer_name
               FROM sales_orders o
               LEFT JOIN ar_customers c ON c.business_id = o.business_id AND c.id = o.customer_id
               WHERE o.business_id = ? AND o.branch_id = ?
               ORDER BY o.order_date DESC, o.created_at DESC
               LIMIT 100`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT o.*, c.name AS customer_name
               FROM sales_orders o
               LEFT JOIN ar_customers c ON c.business_id = o.business_id AND c.id = o.customer_id
               WHERE o.business_id = ?
               ORDER BY o.order_date DESC, o.created_at DESC
               LIMIT 100`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT ct.*, c.name AS customer_name
               FROM customer_contracts ct
               LEFT JOIN ar_customers c ON c.business_id = ct.business_id AND c.id = ct.customer_id
               WHERE ct.business_id = ? AND ct.branch_id = ?
               ORDER BY ct.renewal_date ASC
               LIMIT 100`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT ct.*, c.name AS customer_name
               FROM customer_contracts ct
               LEFT JOIN ar_customers c ON c.business_id = ct.business_id AND c.id = ct.customer_id
               WHERE ct.business_id = ?
               ORDER BY ct.renewal_date ASC
               LIMIT 100`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT s.* FROM contract_payment_schedules s
               INNER JOIN customer_contracts ct ON ct.business_id = s.business_id AND ct.id = s.contract_id
               WHERE s.business_id = ? AND ct.branch_id = ?
               ORDER BY s.due_date ASC, s.installment_no ASC
               LIMIT 300`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT * FROM contract_payment_schedules
               WHERE business_id = ?
               ORDER BY due_date ASC, installment_no ASC
               LIMIT 300`
            ).bind(businessId),
        env.DB.prepare(
          `SELECT la.*, c.name AS customer_name
           FROM loyalty_accounts la
           LEFT JOIN ar_customers c ON c.business_id = la.business_id AND c.id = la.customer_id
           WHERE la.business_id = ?
           ORDER BY la.points_balance DESC, la.updated_at DESC
           LIMIT 100`
        ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT lt.*, c.name AS customer_name
               FROM loyalty_transactions lt
               LEFT JOIN ar_customers c ON c.business_id = lt.business_id AND c.id = lt.customer_id
               WHERE lt.business_id = ? AND lt.branch_id = ?
               ORDER BY lt.created_at DESC
               LIMIT 100`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT lt.*, c.name AS customer_name
               FROM loyalty_transactions lt
               LEFT JOIN ar_customers c ON c.business_id = lt.business_id AND c.id = lt.customer_id
               WHERE lt.business_id = ?
               ORDER BY lt.created_at DESC
               LIMIT 100`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT g.*, c.name AS customer_name
               FROM gift_cards g
               LEFT JOIN ar_customers c ON c.business_id = g.business_id AND c.id = g.customer_id
               WHERE g.business_id = ? AND g.branch_id = ?
               ORDER BY g.created_at DESC
               LIMIT 100`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT g.*, c.name AS customer_name
               FROM gift_cards g
               LEFT JOIN ar_customers c ON c.business_id = g.business_id AND c.id = g.customer_id
               WHERE g.business_id = ?
               ORDER BY g.created_at DESC
               LIMIT 100`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT l.*, c.name AS customer_name
               FROM layaway_plans l
               LEFT JOIN ar_customers c ON c.business_id = l.business_id AND c.id = l.customer_id
               WHERE l.business_id = ? AND l.branch_id = ?
               ORDER BY l.due_date ASC
               LIMIT 100`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT l.*, c.name AS customer_name
               FROM layaway_plans l
               LEFT JOIN ar_customers c ON c.business_id = l.business_id AND c.id = l.customer_id
               WHERE l.business_id = ?
               ORDER BY l.due_date ASC
               LIMIT 100`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT d.*, c.name AS customer_name
               FROM customer_deposits d
               LEFT JOIN ar_customers c ON c.business_id = d.business_id AND c.id = d.customer_id
               WHERE d.business_id = ? AND d.branch_id = ?
               ORDER BY d.deposit_date DESC, d.created_at DESC
               LIMIT 100`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT d.*, c.name AS customer_name
               FROM customer_deposits d
               LEFT JOIN ar_customers c ON c.business_id = d.business_id AND c.id = d.customer_id
               WHERE d.business_id = ?
               ORDER BY d.deposit_date DESC, d.created_at DESC
               LIMIT 100`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT t.*, c.name AS customer_name
               FROM support_tickets t
               LEFT JOIN ar_customers c ON c.business_id = t.business_id AND c.id = t.customer_id
               WHERE t.business_id = ? AND t.branch_id = ?
               ORDER BY t.updated_at DESC
               LIMIT 100`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT t.*, c.name AS customer_name
               FROM support_tickets t
               LEFT JOIN ar_customers c ON c.business_id = t.business_id AND c.id = t.customer_id
               WHERE t.business_id = ?
               ORDER BY t.updated_at DESC
               LIMIT 100`
            ).bind(businessId),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT * FROM crm_policy_rules
               WHERE business_id = ? AND branch_id IN (?, '*')
               ORDER BY rule_key ASC, effective_from DESC
               LIMIT 60`
            ).bind(businessId, branchScope)
          : env.DB.prepare(
              `SELECT * FROM crm_policy_rules
               WHERE business_id = ?
               ORDER BY rule_key ASC, effective_from DESC
               LIMIT 60`
            ).bind(businessId),
        env.DB.prepare(
          `SELECT * FROM loyalty_rules
           WHERE business_id = ?
           ORDER BY effective_from DESC
           LIMIT 25`
        ).bind(businessId),
        env.DB.prepare(
          `SELECT * FROM support_sla_policies
           WHERE business_id = ?
           ORDER BY effective_from DESC, first_response_minutes ASC
           LIMIT 40`
        ).bind(businessId),
      ];

      const batchResults =
        typeof env.DB.batch === 'function'
          ? await env.DB.batch(stmts)
          : await Promise.all(stmts.map((s) => s.all()));

      const rawCustomers = ((batchResults[0] as { results?: ArCustomerRecord[] }).results || []);
      const balRows = ((batchResults[1] as { results?: Array<{ customer_id: string; open_minor: number }> }).results || []);
      const invoices = ((batchResults[2] as { results?: ArInvoiceRecord[] }).results || []);
      const leads = ((batchResults[3] as { results?: CrmLeadRecord[] }).results || []);
      const opportunities = ((batchResults[4] as { results?: CrmOpportunityRecord[] }).results || []);
      const quotations = ((batchResults[5] as { results?: SalesQuotationRecord[] }).results || []);
      const orders = ((batchResults[6] as { results?: SalesOrderRecord[] }).results || []);
      const rawContracts = ((batchResults[7] as { results?: CustomerContractRecord[] }).results || []);
      const schedules = ((batchResults[8] as { results?: ContractPaymentScheduleRecord[] }).results || []);
      const loyaltyAccounts = ((batchResults[9] as { results?: LoyaltyAccountRecord[] }).results || []);
      const loyaltyTransactions = ((batchResults[10] as { results?: LoyaltyTransactionRecord[] }).results || []);
      const giftCards = ((batchResults[11] as { results?: GiftCardRecord[] }).results || []);
      const layaways = ((batchResults[12] as { results?: LayawayPlanRecord[] }).results || []);
      const deposits = ((batchResults[13] as { results?: CustomerDepositRecord[] }).results || []);
      const rawTickets = ((batchResults[14] as { results?: SupportTicketRecord[] }).results || []);
      let policyRules = ((batchResults[15] as { results?: CrmPolicyRuleRow[] }).results || []);
      let loyaltyRules = ((batchResults[16] as { results?: LoyaltyRuleRow[] }).results || []);
      let slaPolicies = ((batchResults[17] as { results?: SupportSlaPolicyRow[] }).results || []);

      // Lazily seed empty rules in one batch if first boot for this business
      const seedStmts: ReturnType<Env['DB']['prepare']>[] = [];
      if (policyRules.length === 0) {
        const seeds = buildDefaultCrmPolicyRules(businessId, nowIso, ctx.uid);
        policyRules = seeds;
        for (const r of seeds) {
          seedStmts.push(
            env.DB.prepare(
              `INSERT OR IGNORE INTO crm_policy_rules (
                id, business_id, branch_id, rule_key, value_int, unit, effective_from, effective_to,
                verification_status, active, note, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              r.id,
              r.business_id,
              r.branch_id,
              r.rule_key,
              r.value_int,
              r.unit,
              r.effective_from,
              r.effective_to,
              r.verification_status,
              r.active ? 1 : 0,
              r.note ?? null,
              r.created_by ?? null,
              r.created_at,
              r.updated_at
            )
          );
        }
      }
      if (loyaltyRules.length === 0) {
        const seed = buildDefaultLoyaltyRule(businessId);
        loyaltyRules = [seed];
        seedStmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO loyalty_rules (
              id, business_id, rule_name, earn_points_per_unit, earn_unit_minor, redeem_minor_per_point,
              min_redeem_points, max_redeem_bps, points_expiry_days, effective_from, effective_to,
              verification_status, active, note, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            seed.id,
            seed.business_id,
            seed.rule_name,
            seed.earn_points_per_unit,
            seed.earn_unit_minor,
            seed.redeem_minor_per_point,
            seed.min_redeem_points,
            seed.max_redeem_bps,
            seed.points_expiry_days,
            seed.effective_from,
            seed.effective_to,
            seed.verification_status,
            1,
            seed.note ?? null,
            seed.updated_at
          )
        );
      }
      if (slaPolicies.length === 0) {
        const seeds = buildDefaultSlaPolicies(businessId);
        slaPolicies = seeds;
        for (const s of seeds) {
          seedStmts.push(
            env.DB.prepare(
              `INSERT OR IGNORE INTO support_sla_policies (
                id, business_id, priority, first_response_minutes, resolution_minutes,
                effective_from, effective_to, verification_status, active, note, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              s.id,
              s.business_id,
              s.priority,
              s.first_response_minutes,
              s.resolution_minutes,
              s.effective_from,
              s.effective_to,
              s.verification_status,
              1,
              s.note ?? null,
              s.updated_at
            )
          );
        }
      }
      if (seedStmts.length > 0) {
        await runBatches(env.DB, seedStmts).catch(() => undefined);
      }

      const balMap = new Map<string, number>();
      for (const b of balRows) {
        balMap.set(b.customer_id, Math.max(0, cleanIntMinor(b.open_minor)));
      }
      const customers = rawCustomers.map((c) => {
        const openMinor = balMap.get(c.id) || 0;
        const limitMinor = Math.max(0, cleanIntMinor(c.credit_limit_minor));
        const enforced =
          c.credit_limit_enforced === true || Number(c.credit_limit_enforced) !== 0;
        return {
          ...c,
          open_balance_minor: openMinor,
          available_credit_minor: enforced ? Math.max(0, limitMinor - openMinor) : null,
        };
      });

      const byContract = new Map<string, ContractPaymentScheduleRecord[]>();
      for (const s of schedules) {
        const list = byContract.get(s.contract_id) || [];
        list.push(s);
        byContract.set(s.contract_id, list);
      }
      const contracts = rawContracts.map((c) => ({
        ...c,
        schedules: byContract.get(c.id) || [],
      }));

      const tickets = rawTickets.map((t) => ({
        ...t,
        ...evaluateTicketSlaBreaches(t, nowIso),
      }));

      return jsonResponse({
        ok: true,
        business_id: businessId,
        customers,
        invoices,
        leads,
        opportunities,
        quotations,
        orders,
        contracts,
        loyalty_accounts: loyaltyAccounts,
        loyalty_transactions: loyaltyTransactions,
        gift_cards: giftCards,
        layaways,
        deposits,
        tickets,
        policy_rules: policyRules,
        loyalty_rules: loyaltyRules,
        sla_policies: slaPolicies,
      });
    });
  },
};
