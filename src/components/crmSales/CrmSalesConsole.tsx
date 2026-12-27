import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  CreditCard,
  FileSpreadsheet,
  Gift,
  LifeBuoy,
  Plus,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  applyCustomerDeposit,
  assignSupportTicket,
  completeLayaway,
  convertLeadToCustomer,
  convertOrderToInvoice,
  convertQuotationToInvoice,
  convertQuotationToOrder,
  createCrmLead,
  createCrmOpportunity,
  createCustomerContract,
  createCustomerDeposit,
  createLayaway,
  createSalesQuotation,
  createSupportTicket,
  earnLoyaltyPoints,
  enrollLoyaltyCustomer,
  getCrmSalesBootstrap,
  getCustomerFullProfile,
  getSupportTicketDetail,
  invoiceContractSchedule,
  issueGiftCard,
  payLayawayInstallment,
  redeemGiftCard,
  redeemLoyaltyPoints,
  refundCustomerDeposit,
  renewCustomerContract,
  resolveSupportTicket,
  respondSupportTicket,
  topupGiftCard,
  updateCrmLeadStage,
  updateCrmOpportunityStage,
  updateQuotationStatus,
  upsertCrmPolicyRule,
  upsertLoyaltyRule,
  upsertSlaPolicy,
} from '../../lib/crmSalesApi.ts';
import { upsertArCustomer } from '../../lib/customerLedgerApi.ts';
import type {
  ContractBillingFrequency,
  CrmLeadRecord,
  CrmOpportunityRecord,
  CrmPolicyRuleRow,
  CustomerContractRecord,
  CustomerDepositRecord,
  CustomerFullProfile,
  GiftCardRecord,
  LayawayPlanRecord,
  LeadStage,
  LoyaltyAccountRecord,
  LoyaltyRuleRow,
  LoyaltyTransactionRecord,
  OpportunityStage,
  SalesOrderRecord,
  SalesQuotationRecord,
  SupportSlaPolicyRow,
  SupportTicketCommentRecord,
  SupportTicketPriority,
  SupportTicketRecord,
} from '../../shared/crmSales/types.ts';
import type { ArCustomerRecord, ArInvoiceRecord } from '../../shared/customerLedger/types.ts';

interface CrmSalesConsoleProps {
  sessionToken: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type CrmSubTab =
  | 'customer_360'
  | 'quotes_orders'
  | 'leads_pipeline'
  | 'contracts'
  | 'loyalty_gifts'
  | 'layaway_deposits'
  | 'tickets';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function offsetIso(days: number): string {
  const dt = new Date();
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function fmtMinor(minor: number | null | undefined): string {
  const kes = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${kes.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function kesToMinorInt(val: string): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
}

export const CrmSalesConsole: React.FC<CrmSalesConsoleProps> = ({
  sessionToken,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<CrmSubTab>('customer_360');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [customers, setCustomers] = useState<ArCustomerRecord[]>([]);
  const [openInvoices, setOpenInvoices] = useState<ArInvoiceRecord[]>([]);
  const [leads, setLeads] = useState<CrmLeadRecord[]>([]);
  const [opportunities, setOpportunities] = useState<CrmOpportunityRecord[]>([]);
  const [quotations, setQuotations] = useState<SalesQuotationRecord[]>([]);
  const [orders, setOrders] = useState<SalesOrderRecord[]>([]);
  const [contracts, setContracts] = useState<CustomerContractRecord[]>([]);
  const [loyaltyAccounts, setLoyaltyAccounts] = useState<LoyaltyAccountRecord[]>([]);
  const [loyaltyTransactions, setLoyaltyTransactions] = useState<LoyaltyTransactionRecord[]>([]);
  const [giftCards, setGiftCards] = useState<GiftCardRecord[]>([]);
  const [layaways, setLayaways] = useState<LayawayPlanRecord[]>([]);
  const [deposits, setDeposits] = useState<CustomerDepositRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);

  const [policyRules, setPolicyRules] = useState<CrmPolicyRuleRow[]>([]);
  const [loyaltyRules, setLoyaltyRules] = useState<LoyaltyRuleRow[]>([]);
  const [slaPolicies, setSlaPolicies] = useState<SupportSlaPolicyRow[]>([]);

  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerProfile, setCustomerProfile] = useState<CustomerFullProfile | null>(null);

  // Quick Customer Form
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustLimitKes, setNewCustLimitKes] = useState('50000');
  const [newCustEnrollLoyalty, setNewCustEnrollLoyalty] = useState(true);

  // Quotation Form
  const [qtCustomerId, setQtCustomerId] = useState('');
  const [qtDesc, setQtDesc] = useState('');
  const [qtQty, setQtQty] = useState('1');
  const [qtPriceKes, setQtPriceKes] = useState('');
  const [qtTaxTy, setQtTaxTy] = useState('B');

  // Lead & Opportunity Form
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadValKes, setLeadValKes] = useState('25000');
  const [oppCustId, setOppCustId] = useState('');
  const [oppTitle, setOppTitle] = useState('');
  const [oppValKes, setOppValKes] = useState('45000');

  // Contract Form
  const [ctrCustId, setCtrCustId] = useState('');
  const [ctrTitle, setCtrTitle] = useState('');
  const [ctrFreq, setCtrFreq] = useState<ContractBillingFrequency>('MONTHLY');
  const [ctrTotalKes, setCtrTotalKes] = useState('120000');
  const [ctrStart, setCtrStart] = useState(() => todayIso());
  const [ctrEnd, setCtrEnd] = useState(() => offsetIso(365));

  // Loyalty & Gift Card Forms
  const [loyCustId, setLoyCustId] = useState('');
  const [loySpendKes, setLoySpendKes] = useState('5000');
  const [loyRedeemPts, setLoyRedeemPts] = useState('10');
  const [loyInvoiceId, setLoyInvoiceId] = useState('');
  const [loyRuleEditOpen, setLoyRuleEditOpen] = useState(false);
  const [loyRuleEarnPts, setLoyRuleEarnPts] = useState('1');
  const [loyRuleEarnKes, setLoyRuleEarnKes] = useState('100');
  const [loyRuleRedeemKes, setLoyRuleRedeemKes] = useState('1');
  const [loyRuleMinPts, setLoyRuleMinPts] = useState('10');
  const [loyRuleMaxPct, setLoyRuleMaxPct] = useState('50');
  const [loyEnrollOpen, setLoyEnrollOpen] = useState(false);
  const [loyEnrollName, setLoyEnrollName] = useState('');
  const [loyEnrollPhone, setLoyEnrollPhone] = useState('');
  const [loyEnrollEmail, setLoyEnrollEmail] = useState('');

  const [gcCustId, setGcCustId] = useState('');
  const [gcAmountKes, setGcAmountKes] = useState('2500');
  const [gcMethod, setGcMethod] = useState('mpesa');

  // Layaway & Deposit Forms
  const [layCustId, setLayCustId] = useState('');
  const [layTotalKes, setLayTotalKes] = useState('30000');
  const [layDepKes, setLayDepKes] = useState('6000');
  const [layDue, setLayDue] = useState(() => offsetIso(60));
  const [depCustId, setDepCustId] = useState('');
  const [depAmtKes, setDepAmtKes] = useState('5000');
  const [depMethod, setDepMethod] = useState('mpesa');

  // Support Ticket Form & Detail
  const [tktCustId, setTktCustId] = useState('');
  const [tktSubject, setTktSubject] = useState('');
  const [tktPriority, setTktPriority] = useState<SupportTicketPriority>('MEDIUM');
  const [tktDesc, setTktDesc] = useState('');
  const [activeTicketId, setActiveTicketId] = useState('');
  const [ticketComments, setTicketComments] = useState<SupportTicketCommentRecord[]>([]);
  const [replyBody, setReplyBody] = useState('');
  const [showPolicyPanel, setShowPolicyPanel] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getCrmSalesBootstrap(sessionToken);
      const custList = data.customers || [];
      const invList = data.invoices || [];
      const loyRuleList = data.loyalty_rules || [];

      setCustomers(custList);
      setOpenInvoices(invList.filter((i) => i.status === 'OPEN' || i.status === 'PARTIAL'));
      setLeads(data.leads || []);
      setOpportunities(data.opportunities || []);
      setQuotations(data.quotations || []);
      setOrders(data.orders || []);
      setContracts(data.contracts || []);
      setLoyaltyAccounts(data.loyalty_accounts || []);
      setLoyaltyTransactions(data.loyalty_transactions || []);
      setGiftCards(data.gift_cards || []);
      setLayaways(data.layaways || []);
      setDeposits(data.deposits || []);
      setTickets(data.tickets || []);
      setPolicyRules(data.policy_rules || []);
      setLoyaltyRules(loyRuleList);
      const activeRule = loyRuleList.find((r) => Number(r.active) !== 0) || loyRuleList[0];
      if (activeRule) {
        setLoyRuleEarnPts(String(activeRule.earn_points_per_unit));
        setLoyRuleEarnKes(String(Math.max(1, Math.round(activeRule.earn_unit_minor / 100))));
        setLoyRuleRedeemKes(String((activeRule.redeem_minor_per_point / 100).toFixed(2)));
        setLoyRuleMinPts(String(activeRule.min_redeem_points));
        setLoyRuleMaxPct(String(Math.round(activeRule.max_redeem_bps / 100)));
      }
      setSlaPolicies(data.sla_policies || []);

      if (custList.length > 0) {
        const firstId = custList[0].id;
        setSelectedCustomerId((prev) => prev || firstId);
        setQtCustomerId((prev) => prev || firstId);
        setOppCustId((prev) => prev || firstId);
        setCtrCustId((prev) => prev || firstId);
        setLoyCustId((prev) => prev || firstId);
        setGcCustId((prev) => prev || firstId);
        setLayCustId((prev) => prev || firstId);
        setDepCustId((prev) => prev || firstId);
        setTktCustId((prev) => prev || firstId);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load CRM & Sales data', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadSelectedProfile = useCallback(
    async (customerId: string) => {
      if (!customerId) {
        setCustomerProfile(null);
        return;
      }
      try {
        const prof = await getCustomerFullProfile(customerId, sessionToken);
        setCustomerProfile(prof);
      } catch {
        setCustomerProfile(null);
      }
    },
    [sessionToken]
  );

  useEffect(() => {
    if (selectedCustomerId) {
      void loadSelectedProfile(selectedCustomerId);
    }
  }, [selectedCustomerId, loadSelectedProfile]);

  useEffect(() => {
    if (!activeTicketId) {
      setTicketComments([]);
      return;
    }
    void getSupportTicketDetail(activeTicketId, sessionToken)
      .then((res) => setTicketComments(res.comments || []))
      .catch(() => setTicketComments([]));
  }, [activeTicketId, sessionToken]);

  const runAction = async (fn: () => Promise<void>, successMsg: string, refreshErp = false) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await fn();
      onNotify(successMsg, 'ok');
      await loadAll();
      if (selectedCustomerId) await loadSelectedProfile(selectedCustomerId);
      if (refreshErp && onRefreshErp) onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const tabs: ReadonlyArray<{ id: CrmSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'customer_360', label: 'Customer 360', icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'quotes_orders', label: 'Quotes & Orders', icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
    { id: 'leads_pipeline', label: 'Leads & Pipeline', icon: <TrendingUp className="w-3.5 h-3.5" /> },
    { id: 'contracts', label: 'Contracts', icon: <Clock className="w-3.5 h-3.5" /> },
    { id: 'loyalty_gifts', label: 'Loyalty & Gift Cards', icon: <Gift className="w-3.5 h-3.5" /> },
    { id: 'layaway_deposits', label: 'Layaway & Deposits', icon: <CreditCard className="w-3.5 h-3.5" /> },
    { id: 'tickets', label: 'Support & SLAs', icon: <LifeBuoy className="w-3.5 h-3.5" /> },
  ];

  const unverifiedCount =
    policyRules.filter((r) => r.verification_status === 'NEEDS_VERIFICATION').length +
    loyaltyRules.filter((r) => r.verification_status === 'NEEDS_VERIFICATION').length +
    slaPolicies.filter((p) => p.verification_status === 'NEEDS_VERIFICATION').length;

  return (
    <div className="space-y-4">
      <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#0F172A]">
              CRM, Commercial Pipeline, Loyalty &amp; Support
            </h3>
            <p className="text-xs text-[#64748B]">
              Unified customer records across quotations, orders, contracts, loyalty, gift cards, layaways, and SLAs
            </p>
          </div>
          <div className="flex items-center gap-2">
            {unverifiedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowPolicyPanel((v) => !v)}
                className="px-2.5 py-1.5 rounded-[6px] border border-[#F59E0B] bg-[#FFFBEB] text-[11px] font-semibold text-[#B45309] inline-flex items-center gap-1"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {unverifiedCount} Policy Defaults (Needs Verification)
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadAll()}
              className="px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F5F5F4] text-xs font-semibold text-[#0F172A] inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-1.5 pt-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[6px] border text-xs font-semibold min-w-0 transition-colors ${
                subTab === t.id
                  ? 'bg-[#ECFDF5] border-[#0F5132] text-[#0F5132]'
                  : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <span className="shrink-0">{t.icon}</span>
              <span className="truncate">{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {showPolicyPanel && (
        <div className="rounded-[8px] border border-[#FCD34D] bg-[#FFFBEB] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-[#92400E]">
              Effective-Dated Commercial, Loyalty &amp; SLA Rules (Verify before live commercial lock)
            </h4>
            <button
              type="button"
              onClick={() => setShowPolicyPanel(false)}
              className="text-xs font-semibold text-[#92400E]"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="rounded bg-white border border-amber-200 p-3 space-y-1.5">
              <p className="font-bold text-slate-900">Commercial Rules</p>
              {policyRules.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2">
                  <span className="truncate text-slate-700">
                    {r.rule_key}: {r.value_int} {r.unit}
                  </span>
                  {r.verification_status === 'NEEDS_VERIFICATION' && !isReadOnlyRole && (
                    <Allow need="ledger.post"><button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          () =>
                            upsertCrmPolicyRule(
                              {
                                id: r.id,
                                rule_key: r.rule_key,
                                value_int: r.value_int,
                                effective_from: r.effective_from,
                                verification_status: 'VERIFIED',
                              },
                              sessionToken
                            ).then(() => undefined),
                          `${r.rule_key} marked VERIFIED`
                        )
                      }
                      className="px-2 py-0.5 rounded bg-emerald-700 text-white text-[10px] font-semibold"
                    >
                      Verify
                    </button></Allow>
                  )}
                </div>
              ))}
            </div>
            <div className="rounded bg-white border border-amber-200 p-3 space-y-1.5">
              <p className="font-bold text-slate-900">Loyalty Rules</p>
              {loyaltyRules.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2">
                  <span className="truncate text-slate-700">
                    {r.earn_points_per_unit} pt / {fmtMinor(r.earn_unit_minor)} (1 pt = {fmtMinor(r.redeem_minor_per_point)})
                  </span>
                  {r.verification_status === 'NEEDS_VERIFICATION' && !isReadOnlyRole && (
                    <Allow need="ledger.post"><button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          () =>
                            upsertLoyaltyRule(
                              { ...r, verification_status: 'VERIFIED' },
                              sessionToken
                            ).then(() => undefined),
                          'Loyalty rule verified'
                        )
                      }
                      className="px-2 py-0.5 rounded bg-emerald-700 text-white text-[10px] font-semibold"
                    >
                      Verify
                    </button></Allow>
                  )}
                </div>
              ))}
            </div>
            <div className="rounded bg-white border border-amber-200 p-3 space-y-1.5">
              <p className="font-bold text-slate-900">Support SLA Policies</p>
              {slaPolicies.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2">
                  <span className="truncate text-slate-700">
                    {p.priority}: {p.first_response_minutes}m / {p.resolution_minutes}m
                  </span>
                  {p.verification_status === 'NEEDS_VERIFICATION' && !isReadOnlyRole && (
                    <Allow need="ledger.post"><button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          () =>
                            upsertSlaPolicy(
                              { ...p, verification_status: 'VERIFIED' },
                              sessionToken
                            ).then(() => undefined),
                          `${p.priority} SLA verified`
                        )
                      }
                      className="px-2 py-0.5 rounded bg-emerald-700 text-white text-[10px] font-semibold"
                    >
                      Verify
                    </button></Allow>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 1: CUSTOMER 360 ---------------- */}
      {subTab === 'customer_360' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
              <label className="block text-xs font-bold text-[#0F172A]">
                Select Customer Record
              </label>
              <MazeSelect
                value={selectedCustomerId}
                onChange={(e) => setSelectedCustomerId(e.target.value)}
                className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] text-xs bg-white"
              >
                <option value="">-- Choose Customer --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ''}
                  </option>
                ))}
              </MazeSelect>

              {!isReadOnlyRole && (
                <Allow need="sales.create"><form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newCustName.trim()) return;
                    void runAction(
                      async () => {
                        const created = await upsertArCustomer(
                          {
                            name: newCustName.trim(),
                            phone: newCustPhone.trim() || undefined,
                            credit_limit_minor: kesToMinorInt(newCustLimitKes),
                          },
                          sessionToken
                        );
                        if (newCustEnrollLoyalty) {
                          await enrollLoyaltyCustomer({ customer_id: created.id }, sessionToken);
                        }
                        setNewCustName('');
                        setNewCustPhone('');
                        setSelectedCustomerId(created.id);
                      },
                      newCustEnrollLoyalty
                        ? 'Customer saved & enrolled for loyalty points'
                        : 'Customer record saved'
                    );
                  }}
                  className="pt-3 border-t border-[#E2E8F0] space-y-2"
                >
                  <p className="text-xs font-bold text-[#0F172A]">Quick Add Customer</p>
                  <input
                    type="text"
                    placeholder="Customer / Business Name"
                    value={newCustName}
                    onChange={(e) => setNewCustName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E2E8F0] text-xs"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Phone (07...)"
                      value={newCustPhone}
                      onChange={(e) => setNewCustPhone(e.target.value)}
                      className="px-2.5 py-1.5 rounded border border-[#E2E8F0] text-xs"
                    />
                    <input
                      type="number"
                      placeholder="Credit Limit KES"
                      value={newCustLimitKes}
                      onChange={(e) => setNewCustLimitKes(e.target.value)}
                      className="px-2.5 py-1.5 rounded border border-[#E2E8F0] text-xs"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-[#475569] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newCustEnrollLoyalty}
                      onChange={(e) => setNewCustEnrollLoyalty(e.target.checked)}
                    />
                    Enroll for loyalty points
                  </label>
                  <button
                    type="submit"
                    disabled={busy || !newCustName.trim()}
                    className="w-full py-1.5 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    Save Customer
                  </button>
                </form></Allow>
              )}
            </div>

            <div className="lg:col-span-2 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-4">
              {customerProfile ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
                    <div>
                      <h4 className="text-sm font-bold text-[#0F172A]">
                        {customerProfile.customer.name}
                      </h4>
                      <p className="text-xs text-[#64748B]">
                        {customerProfile.customer.phone || 'No phone'} · Terms {customerProfile.customer.payment_terms_days}d · Status {customerProfile.customer.status}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded bg-[#ECFDF5] text-[#0F5132] text-xs font-bold">
                      {customerProfile.summary.loyalty_points_balance} Loyalty Pts
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div className="rounded border border-[#E2E8F0] p-2.5">
                      <p className="text-[#64748B]">Open AR Balance</p>
                      <p className="font-mono font-bold text-[#0F172A]">
                        {fmtMinor(customerProfile.summary.open_ar_balance_minor)}
                      </p>
                    </div>
                    <div className="rounded border border-[#E2E8F0] p-2.5">
                      <p className="text-[#64748B]">Held Deposits</p>
                      <p className="font-mono font-bold text-[#0F172A]">
                        {fmtMinor(customerProfile.summary.held_deposits_minor)}
                      </p>
                    </div>
                    <div className="rounded border border-[#E2E8F0] p-2.5">
                      <p className="text-[#64748B]">Gift Cards Bal</p>
                      <p className="font-mono font-bold text-[#0F172A]">
                        {fmtMinor(customerProfile.summary.active_gift_card_balance_minor)}
                      </p>
                    </div>
                    <div className="rounded border border-[#E2E8F0] p-2.5">
                      <p className="text-[#64748B]">Layaway Bal</p>
                      <p className="font-mono font-bold text-[#0F172A]">
                        {fmtMinor(customerProfile.summary.active_layaway_balance_minor)}
                      </p>
                    </div>
                  </div>

                  <div>
                    <h5 className="text-xs font-bold text-[#0F172A] mb-2">
                      Full Chronological History ({customerProfile.timeline.length})
                    </h5>
                    <div className="max-h-72 overflow-y-auto border border-[#E2E8F0] rounded">
                      <div className="w-full min-w-0 overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-[#F8FAFC] text-[#64748B]">
                          <tr>
                            <th className="text-left p-2">Date</th>
                            <th className="text-left p-2">Type</th>
                            <th className="text-left p-2">Reference</th>
                            <th className="text-left p-2">Summary</th>
                            <th className="text-right p-2">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {customerProfile.timeline.map((item) => (
                            <tr key={`${item.kind}_${item.id}`} className="border-t border-[#E2E8F0]">
                              <td className="p-2 font-mono whitespace-nowrap">
                                {item.timestamp.slice(0, 10)}
                              </td>
                              <td className="p-2 font-semibold">{item.kind}</td>
                              <td className="p-2 font-mono">{item.reference}</td>
                              <td className="p-2">
                                {item.summary} · <span className="text-[#64748B]">{item.status}</span>
                              </td>
                              <td className="p-2 text-right font-mono">
                                {item.amount_minor !== undefined ? fmtMinor(item.amount_minor) : '—'}
                              </td>
                            </tr>
                          ))}
                          {customerProfile.timeline.length === 0 && (
                            <tr>
                              <td colSpan={5} className="p-4 text-center text-[#64748B]">
                                No activity recorded yet for this customer.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#64748B]">
                  Select or create a customer to view their 360° ledger, commercial, loyalty, and support timeline.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 2: QUOTES & ORDERS ---------------- */}
      {subTab === 'quotes_orders' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <Allow need="sales.create"><form
              onSubmit={(e) => {
                e.preventDefault();
                if (!qtCustomerId || !qtDesc.trim()) return;
                void runAction(
                  async () => {
                    await createSalesQuotation(
                      {
                        customer_id: qtCustomerId,
                        status: 'SENT',
                        lines: [
                          {
                            description: qtDesc.trim(),
                            qty: Math.max(0.01, Number(qtQty || 1)),
                            unit_price_minor: kesToMinorInt(qtPriceKes),
                            tax_ty_cd: qtTaxTy,
                            tax_inclusive: true,
                          },
                        ],
                      },
                      sessionToken
                    );
                    setQtDesc('');
                    setQtPriceKes('');
                  },
                  'Quotation created'
                );
              }}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end"
            >
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Customer</label>
                <MazeSelect
                  value={qtCustomerId}
                  onChange={(e) => setQtCustomerId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Item / Scope</label>
                <input
                  type="text"
                  placeholder="Product or service description"
                  value={qtDesc}
                  onChange={(e) => setQtDesc(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Unit KES</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    placeholder="Qty"
                    value={qtQty}
                    onChange={(e) => setQtQty(e.target.value)}
                    className="w-16 px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                  />
                  <input
                    type="number"
                    placeholder="Price"
                    value={qtPriceKes}
                    onChange={(e) => setQtPriceKes(e.target.value)}
                    className="w-full px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                  />
                  <MazeSelect
                    value={qtTaxTy}
                    onChange={(e) => setQtTaxTy(e.target.value)}
                    className="px-1.5 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                  >
                    <option value="B">VAT 16%</option>
                    <option value="A">Exempt</option>
                    <option value="C">Zero</option>
                  </MazeSelect>
                </div>
              </div>
              <button
                type="submit"
                disabled={busy || !qtCustomerId || !qtDesc.trim()}
                className="py-1.5 px-3 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" /> New Quote
              </button>
            </form></Allow>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-2">
              <h4 className="text-xs font-bold text-[#0F172A]">Quotations ({quotations.length})</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] text-[#64748B]">
                    <tr>
                      <th className="text-left p-2">Quote #</th>
                      <th className="text-left p-2">Customer</th>
                      <th className="text-right p-2">Total</th>
                      <th className="text-left p-2">Status</th>
                      <th className="text-right p-2">Convert</th>
                    </tr>
                  </thead>
                  <tbody>
                    {quotations.map((q) => (
                      <tr key={q.id} className="border-t border-[#E2E8F0]">
                        <td className="p-2 font-mono">{q.quote_no}</td>
                        <td className="p-2">{q.customer_name || q.customer_id}</td>
                        <td className="p-2 text-right font-mono">{fmtMinor(q.total_minor)}</td>
                        <td className="p-2 font-semibold">{q.status}</td>
                        <td className="p-2 text-right space-x-1 whitespace-nowrap">
                          {!isReadOnlyRole &&
                            (q.status === 'DRAFT' || q.status === 'SENT' || q.status === 'ACCEPTED') && (
                              <>
                                {q.status !== 'ACCEPTED' && (
                                  <Allow need="sales.create"><button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(
                                        () => updateQuotationStatus(q.id, 'ACCEPTED', sessionToken).then(() => undefined),
                                        'Quote accepted'
                                      )
                                    }
                                    className="px-2 py-0.5 rounded border border-[#E2E8F0] text-[11px]"
                                  >
                                    Accept
                                  </button></Allow>
                                )}
                                <Allow need="sales.create"><button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(
                                      () => convertQuotationToOrder(q.id, sessionToken).then(() => undefined),
                                      'Converted quotation to Sales Order'
                                    )
                                  }
                                  className="px-2 py-0.5 rounded bg-[#0F172A] text-white text-[11px]"
                                >
                                  -&gt; Order
                                </button></Allow>
                                <Allow need="ledger.post"><button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(
                                      () => convertQuotationToInvoice(q.id, sessionToken).then(() => undefined),
                                      'Converted quotation to AR Invoice & posted GL',
                                      true
                                    )
                                  }
                                  className="px-2 py-0.5 rounded bg-[#0F5132] text-white text-[11px]"
                                >
                                  -&gt; Invoice
                                </button></Allow>
                              </>
                            )}
                        </td>
                      </tr>
                    ))}
                    {quotations.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-4 text-center text-[#64748B]">
                          No quotations yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-2">
              <h4 className="text-xs font-bold text-[#0F172A]">Sales Orders ({orders.length})</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] text-[#64748B]">
                    <tr>
                      <th className="text-left p-2">Order #</th>
                      <th className="text-left p-2">Customer</th>
                      <th className="text-right p-2">Total</th>
                      <th className="text-left p-2">Status</th>
                      <th className="text-right p-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((o) => (
                      <tr key={o.id} className="border-t border-[#E2E8F0]">
                        <td className="p-2 font-mono">{o.order_no}</td>
                        <td className="p-2">{o.customer_name || o.customer_id}</td>
                        <td className="p-2 text-right font-mono">{fmtMinor(o.total_minor)}</td>
                        <td className="p-2 font-semibold">{o.status}</td>
                        <td className="p-2 text-right">
                          {!isReadOnlyRole && !o.converted_invoice_id && o.status !== 'CANCELLED' && (
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () => convertOrderToInvoice(o.id, sessionToken).then(() => undefined),
                                  'Order invoiced & posted to GL',
                                  true
                                )
                              }
                              className="px-2 py-0.5 rounded bg-[#0F5132] text-white text-[11px]"
                            >
                              -&gt; AR Invoice
                            </button></Allow>
                          )}
                        </td>
                      </tr>
                    ))}
                    {orders.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-4 text-center text-[#64748B]">
                          No sales orders yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 3: LEADS & PIPELINE ---------------- */}
      {subTab === 'leads_pipeline' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold text-[#0F172A]">Leads ({leads.length})</h4>
            {!isReadOnlyRole && (
              <Allow need="sales.create"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!leadName.trim()) return;
                  void runAction(
                    async () => {
                      await createCrmLead(
                        {
                          name: leadName.trim(),
                          phone: leadPhone.trim() || undefined,
                          expected_value_minor: kesToMinorInt(leadValKes),
                        },
                        sessionToken
                      );
                      setLeadName('');
                      setLeadPhone('');
                    },
                    'Lead saved'
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2"
              >
                <input
                  type="text"
                  placeholder="Lead Name"
                  value={leadName}
                  onChange={(e) => setLeadName(e.target.value)}
                  className="sm:col-span-2 px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
                <input
                  type="text"
                  placeholder="Phone"
                  value={leadPhone}
                  onChange={(e) => setLeadPhone(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
                <button
                  type="submit"
                  disabled={busy || !leadName.trim()}
                  className="px-2 py-1.5 rounded bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Add Lead
                </button>
              </form></Allow>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] text-[#64748B]">
                  <tr>
                    <th className="text-left p-2">Lead</th>
                    <th className="text-left p-2">Stage</th>
                    <th className="text-right p-2">Est. Value</th>
                    <th className="text-right p-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((l) => (
                    <tr key={l.id} className="border-t border-[#E2E8F0]">
                      <td className="p-2">
                        <div className="font-semibold">{l.name}</div>
                        <div className="text-[11px] text-[#64748B]">{l.phone || l.email || '—'}</div>
                      </td>
                      <td className="p-2">
                        <MazeSelect
                          disabled={isReadOnlyRole || busy}
                          value={l.stage}
                          onChange={(e) =>
                            void runAction(
                              () =>
                                updateCrmLeadStage(
                                  l.id,
                                  { stage: e.target.value as LeadStage },
                                  sessionToken
                                ).then(() => undefined),
                              'Lead stage updated'
                            )
                          }
                          className="px-1.5 py-1 rounded border border-[#E2E8F0] text-[11px] bg-white"
                        >
                          {(['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'WON', 'LOST'] as LeadStage[]).map(
                            (st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            )
                          )}
                        </MazeSelect>
                      </td>
                      <td className="p-2 text-right font-mono">{fmtMinor(l.expected_value_minor)}</td>
                      <td className="p-2 text-right">
                        {!isReadOnlyRole && !l.converted_customer_id && (
                          <Allow need="sales.create"><button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () =>
                                  convertLeadToCustomer(
                                    l.id,
                                    { create_opportunity: true, opportunity_title: `${l.name} Deal` },
                                    sessionToken
                                  ).then(() => undefined),
                                'Lead converted to Customer & Opportunity'
                              )
                            }
                            className="px-2 py-0.5 rounded bg-[#0F172A] text-white text-[11px] inline-flex items-center gap-1"
                          >
                            <UserCheck className="w-3 h-3" /> Convert
                          </button></Allow>
                        )}
                        {l.converted_customer_id && (
                          <span className="text-[11px] text-emerald-700 font-semibold">Converted</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold text-[#0F172A]">
              Sales Opportunities ({opportunities.length})
            </h4>
            {!isReadOnlyRole && (
              <Allow need="sales.create"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!oppCustId || !oppTitle.trim()) return;
                  void runAction(
                    async () => {
                      await createCrmOpportunity(
                        {
                          customer_id: oppCustId,
                          title: oppTitle.trim(),
                          expected_value_minor: kesToMinorInt(oppValKes),
                        },
                        sessionToken
                      );
                      setOppTitle('');
                    },
                    'Opportunity added'
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2"
              >
                <MazeSelect
                  value={oppCustId}
                  onChange={(e) => setOppCustId(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="text"
                  placeholder="Deal Title"
                  value={oppTitle}
                  onChange={(e) => setOppTitle(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
                <input
                  type="number"
                  placeholder="Value KES"
                  value={oppValKes}
                  onChange={(e) => setOppValKes(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
                <button
                  type="submit"
                  disabled={busy || !oppCustId || !oppTitle.trim()}
                  className="px-2 py-1.5 rounded bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Add Deal
                </button>
              </form></Allow>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] text-[#64748B]">
                  <tr>
                    <th className="text-left p-2">Deal</th>
                    <th className="text-left p-2">Customer</th>
                    <th className="text-left p-2">Stage</th>
                    <th className="text-right p-2">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {opportunities.map((o) => (
                    <tr key={o.id} className="border-t border-[#E2E8F0]">
                      <td className="p-2 font-semibold">{o.title}</td>
                      <td className="p-2">{o.customer_name || o.customer_id}</td>
                      <td className="p-2">
                        <MazeSelect
                          disabled={isReadOnlyRole || busy}
                          value={o.stage}
                          onChange={(e) =>
                            void runAction(
                              () =>
                                updateCrmOpportunityStage(
                                  o.id,
                                  { stage: e.target.value as OpportunityStage },
                                  sessionToken
                                ).then(() => undefined),
                              'Opportunity stage updated'
                            )
                          }
                          className="px-1.5 py-1 rounded border border-[#E2E8F0] text-[11px] bg-white"
                        >
                          {(
                            [
                              'DISCOVERY',
                              'QUALIFICATION',
                              'PROPOSAL',
                              'NEGOTIATION',
                              'WON',
                              'LOST',
                            ] as OpportunityStage[]
                          ).map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </MazeSelect>
                      </td>
                      <td className="p-2 text-right font-mono">{fmtMinor(o.expected_value_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 4: CONTRACTS ---------------- */}
      {subTab === 'contracts' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <Allow need="sales.create"><form
              onSubmit={(e) => {
                e.preventDefault();
                if (!ctrCustId || !ctrTitle.trim()) return;
                void runAction(
                  async () => {
                    await createCustomerContract(
                      {
                        customer_id: ctrCustId,
                        title: ctrTitle.trim(),
                        billing_frequency: ctrFreq,
                        start_date: ctrStart,
                        end_date: ctrEnd,
                        total_value_minor: kesToMinorInt(ctrTotalKes),
                      },
                      sessionToken
                    );
                    setCtrTitle('');
                  },
                  'Contract & billing schedule created'
                );
              }}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Customer</label>
                <MazeSelect
                  value={ctrCustId}
                  onChange={(e) => setCtrCustId(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Title</label>
                <input
                  type="text"
                  placeholder="Annual SLA / Retainer"
                  value={ctrTitle}
                  onChange={(e) => setCtrTitle(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Billing</label>
                <MazeSelect
                  value={ctrFreq}
                  onChange={(e) => setCtrFreq(e.target.value as ContractBillingFrequency)}
                  className="w-full px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  <option value="MONTHLY">MONTHLY</option>
                  <option value="QUARTERLY">QUARTERLY</option>
                  <option value="ANNUAL">ANNUAL</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Start / End</label>
                <div className="flex gap-1">
                  <input
                    type="date"
                    value={ctrStart}
                    onChange={(e) => setCtrStart(e.target.value)}
                    className="w-1/2 px-1.5 py-1.5 rounded border border-[#E2E8F0] text-[11px]"
                  />
                  <input
                    type="date"
                    value={ctrEnd}
                    onChange={(e) => setCtrEnd(e.target.value)}
                    className="w-1/2 px-1.5 py-1.5 rounded border border-[#E2E8F0] text-[11px]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Total KES</label>
                <input
                  type="number"
                  value={ctrTotalKes}
                  onChange={(e) => setCtrTotalKes(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !ctrCustId || !ctrTitle.trim()}
                className="py-1.5 px-3 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
              >
                Create Contract
              </button>
            </form></Allow>
          )}

          <div className="space-y-3">
            {contracts.map((c) => (
              <div key={c.id} className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-bold text-[#0F5132]">{c.contract_no}</span>{' '}
                    <span className="text-sm font-bold text-[#0F172A]">{c.title}</span>
                    <p className="text-xs text-[#64748B]">
                      {c.customer_name || c.customer_id} · {c.billing_frequency} · Renewal {c.renewal_date} · Total {fmtMinor(c.total_value_minor)}
                    </p>
                  </div>
                  {!isReadOnlyRole && (
                    <Allow need="sales.create"><button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          () => renewCustomerContract(c.id, { term_months: 12 }, sessionToken).then(() => undefined),
                          'Contract renewed for next term'
                        )
                      }
                      className="px-2.5 py-1 rounded border border-[#E2E8F0] text-xs font-semibold hover:bg-[#F5F5F4]"
                    >
                      Renew +12m
                    </button></Allow>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F8FAFC] text-[#64748B]">
                      <tr>
                        <th className="text-left p-2">#</th>
                        <th className="text-left p-2">Due Date</th>
                        <th className="text-right p-2">Amount</th>
                        <th className="text-left p-2">Status</th>
                        <th className="text-right p-2">Billing</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(c.schedules || []).slice(0, 12).map((sch) => (
                        <tr key={sch.id} className="border-t border-[#E2E8F0]">
                          <td className="p-2">{sch.installment_no}</td>
                          <td className="p-2 font-mono">{sch.due_date}</td>
                          <td className="p-2 text-right font-mono">{fmtMinor(sch.amount_minor)}</td>
                          <td className="p-2 font-semibold">{sch.status}</td>
                          <td className="p-2 text-right">
                            {!isReadOnlyRole && sch.status === 'PENDING' && (
                              <Allow need="ledger.post"><button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () =>
                                      invoiceContractSchedule(c.id, sch.id, sessionToken).then(
                                        () => undefined
                                      ),
                                    'Installment invoiced & posted to GL',
                                    true
                                  )
                                }
                                className="px-2 py-0.5 rounded bg-[#0F5132] text-white text-[11px]"
                              >
                                Bill Invoice
                              </button></Allow>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ---------------- TAB 5: LOYALTY & GIFT CARDS ---------------- */}
      {subTab === 'loyalty_gifts' && (() => {
        const activeRule = loyaltyRules.find((r) => Number(r.active) !== 0) || loyaltyRules[0] || null;
        const selectedAcct = loyaltyAccounts.find((a) => a.customer_id === loyCustId) || null;
        const parsedSpendMinor = kesToMinorInt(loySpendKes);
        const parsedRedeemPts = Math.trunc(Number(loyRedeemPts || 0));
        const validRedeemPts = Number.isFinite(parsedRedeemPts) && parsedRedeemPts > 0;
        return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
                <Award className="w-4 h-4 text-[#0F5132]" /> Loyalty Points
              </h4>
              {!isReadOnlyRole && (
                <button
                  type="button"
                  onClick={() => setLoyRuleEditOpen((v) => !v)}
                  className="text-[11px] font-semibold text-[#0F5132] hover:underline"
                >
                  {loyRuleEditOpen ? 'Hide Policy' : 'Configure Rule'}
                </button>
              )}
            </div>

            {activeRule && (
              <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-[11px] text-[#475569] flex flex-wrap items-center justify-between gap-2">
                <span>
                  Earn: <strong>{activeRule.earn_points_per_unit} pt</strong> / {fmtMinor(activeRule.earn_unit_minor)}
                  {' · '}Value: <strong>1 pt = {fmtMinor(activeRule.redeem_minor_per_point)}</strong>
                </span>
                <span>
                  Min {activeRule.min_redeem_points} pts · Cap {Math.round(activeRule.max_redeem_bps / 100)}%
                </span>
              </div>
            )}

            {loyRuleEditOpen && !isReadOnlyRole && (
              <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 space-y-2 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <div>
                    <label className="block text-[10px] text-[#64748B] mb-0.5">Earn Pts</label>
                    <input
                      type="number"
                      min="0"
                      value={loyRuleEarnPts}
                      onChange={(e) => setLoyRuleEarnPts(e.target.value)}
                      className="w-full px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#64748B] mb-0.5">Per Spend KES</label>
                    <input
                      type="number"
                      min="1"
                      value={loyRuleEarnKes}
                      onChange={(e) => setLoyRuleEarnKes(e.target.value)}
                      className="w-full px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#64748B] mb-0.5">1 Pt Value KES</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={loyRuleRedeemKes}
                      onChange={(e) => setLoyRuleRedeemKes(e.target.value)}
                      className="w-full px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#64748B] mb-0.5">Min Redeem Pts</label>
                    <input
                      type="number"
                      min="0"
                      value={loyRuleMinPts}
                      onChange={(e) => setLoyRuleMinPts(e.target.value)}
                      className="w-full px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#64748B] mb-0.5">Max Invoice %</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={loyRuleMaxPct}
                      onChange={(e) => setLoyRuleMaxPct(e.target.value)}
                      className="w-full px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        () =>
                          upsertLoyaltyRule(
                            {
                              id: activeRule?.id,
                              rule_name: activeRule?.rule_name || 'Standard Loyalty Policy',
                              earn_points_per_unit: Math.max(0, Math.trunc(Number(loyRuleEarnPts || 0))),
                              earn_unit_minor: Math.max(100, kesToMinorInt(loyRuleEarnKes)),
                              redeem_minor_per_point: Math.max(0, kesToMinorInt(loyRuleRedeemKes)),
                              min_redeem_points: Math.max(0, Math.trunc(Number(loyRuleMinPts || 0))),
                              max_redeem_bps: Math.max(
                                0,
                                Math.min(10000, Math.round(Number(loyRuleMaxPct || 0) * 100))
                              ),
                              points_expiry_days: activeRule?.points_expiry_days ?? 365,
                              effective_from: activeRule?.effective_from || todayIso(),
                              verification_status: 'VERIFIED',
                              active: 1,
                            },
                            sessionToken
                          ).then(() => {
                            setLoyRuleEditOpen(false);
                          }),
                        'Loyalty rule saved & verified'
                      )
                    }
                    className="px-3 py-1 rounded bg-[#0F5132] text-white text-[11px] font-semibold"
                  >
                    Save Policy
                  </button></Allow>
                </div>
              </div>
            )}

            {!isReadOnlyRole && (
              <div className="space-y-2 border-b border-[#E2E8F0] pb-3">
                <div className="flex items-center gap-2">
                  <MazeSelect
                    value={loyCustId}
                    onChange={(e) => {
                      setLoyCustId(e.target.value);
                      setLoyInvoiceId('');
                    }}
                    className="flex-1 px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </MazeSelect>
                  <span className="text-[11px] font-mono font-semibold text-[#0F5132] whitespace-nowrap">
                    Bal: {selectedAcct ? selectedAcct.points_balance : 0} pts
                  </span>
                  <button
                    type="button"
                    onClick={() => setLoyEnrollOpen((v) => !v)}
                    className="px-2 py-1 rounded border border-[#BCE6C6] bg-[#ECF9F0] text-[#0F5132] text-[11px] font-semibold whitespace-nowrap"
                  >
                    {loyEnrollOpen ? 'Close' : '+ New Customer'}
                  </button>
                </div>
                {loyEnrollOpen && (
                  <div className="rounded border border-[#BCE6C6] bg-[#F8FAFC] p-2 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        placeholder="Customer Name *"
                        value={loyEnrollName}
                        onChange={(e) => setLoyEnrollName(e.target.value)}
                        className="px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs"
                      />
                      <input
                        type="tel"
                        placeholder="Phone (07...)"
                        value={loyEnrollPhone}
                        onChange={(e) => setLoyEnrollPhone(e.target.value)}
                        className="px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs"
                      />
                      <input
                        type="email"
                        placeholder="Email (optional)"
                        value={loyEnrollEmail}
                        onChange={(e) => setLoyEnrollEmail(e.target.value)}
                        className="px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs"
                      />
                    </div>
                    <div className="flex justify-end">
                      <Allow need="sales.create"><button
                        type="button"
                        disabled={busy || !loyEnrollName.trim()}
                        onClick={() =>
                          void runAction(async () => {
                            const res = await enrollLoyaltyCustomer(
                              {
                                name: loyEnrollName.trim(),
                                phone: loyEnrollPhone.trim() || undefined,
                                email: loyEnrollEmail.trim() || undefined,
                              },
                              sessionToken
                            );
                            setLoyCustId(res.customer.id);
                            setLoyEnrollName('');
                            setLoyEnrollPhone('');
                            setLoyEnrollEmail('');
                            setLoyEnrollOpen(false);
                          }, 'Customer added & enrolled for loyalty points')
                        }
                        className="px-3 py-1 rounded bg-[#0F5132] text-white text-[11px] font-semibold disabled:opacity-50"
                      >
                        Add &amp; Enroll Customer
                      </button></Allow>
                    </div>
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="1"
                    placeholder="Spend KES"
                    value={loySpendKes}
                    onChange={(e) => setLoySpendKes(e.target.value)}
                    className="w-1/2 px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                  />
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy || !loyCustId || parsedSpendMinor <= 0}
                    onClick={() =>
                      void runAction(
                        () =>
                          earnLoyaltyPoints(
                            { customer_id: loyCustId, spend_minor: parsedSpendMinor },
                            sessionToken
                          ).then(() => undefined),
                        'Loyalty points earned & accrued in GL',
                        true
                      )
                    }
                    className="w-1/2 px-2 py-1.5 rounded bg-[#0F5132] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    Earn Points
                  </button></Allow>
                </div>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="1"
                    placeholder="Points"
                    value={loyRedeemPts}
                    onChange={(e) => setLoyRedeemPts(e.target.value)}
                    className="w-24 px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                  />
                  <MazeSelect
                    value={loyInvoiceId}
                    onChange={(e) => setLoyInvoiceId(e.target.value)}
                    className="flex-1 px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                  >
                    <option value="">Direct Credit / Revenue</option>
                    {openInvoices
                      .filter((inv) => inv.customer_id === loyCustId)
                      .map((inv) => (
                        <option key={inv.id} value={inv.id}>
                          {inv.invoice_no} ({fmtMinor(inv.balance_minor)})
                        </option>
                      ))}
                  </MazeSelect>
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy || !loyCustId || !validRedeemPts}
                    onClick={() =>
                      void runAction(
                        () =>
                          redeemLoyaltyPoints(
                            {
                              customer_id: loyCustId,
                              points: parsedRedeemPts,
                              invoice_id: loyInvoiceId || undefined,
                            },
                            sessionToken
                          ).then(() => undefined),
                        'Loyalty points redeemed & posted to GL',
                        true
                      )
                    }
                    className="px-3 py-1.5 rounded bg-[#0F172A] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    Redeem
                  </button></Allow>
                </div>
              </div>
            )}
            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[#64748B]">
                <tr>
                  <th className="text-left p-2">Customer</th>
                  <th className="text-right p-2">Balance Pts</th>
                  <th className="text-right p-2">Earned / Redeemed</th>
                </tr>
              </thead>
              <tbody>
                {loyaltyAccounts.map((a) => (
                  <tr key={a.customer_id} className="border-t border-[#E2E8F0]">
                    <td className="p-2 font-semibold">{a.customer_name || a.customer_id}</td>
                    <td className="p-2 text-right font-mono font-bold text-[#0F5132]">
                      {a.points_balance}
                    </td>
                    <td className="p-2 text-right font-mono text-[#64748B]">
                      {a.lifetime_earned} / {a.lifetime_redeemed}
                    </td>
                  </tr>
                ))}
                {loyaltyAccounts.length === 0 && (
                  <tr>
                    <td colSpan={3} className="p-3 text-center text-[#64748B]">
                      No loyalty balances yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>

            {loyaltyTransactions.length > 0 && (
              <div className="border-t border-[#E2E8F0] pt-2 space-y-1">
                <p className="text-[11px] font-semibold text-[#64748B]">Recent Point Activity</p>
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {loyaltyTransactions.slice(0, 12).map((tx) => (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between text-[11px] px-2 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0]"
                    >
                      <div className="truncate pr-2">
                        <span className="font-semibold text-[#0F172A]">
                          {tx.customer_name || tx.customer_id}
                        </span>{' '}
                        <span className="text-[#64748B]">· {tx.note || tx.txn_type}</span>
                      </div>
                      <span
                        className={`font-mono font-semibold shrink-0 ${
                          tx.points_delta >= 0 ? 'text-[#0F5132]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {tx.points_delta > 0 ? `+${tx.points_delta}` : tx.points_delta} pts
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
              <Gift className="w-4 h-4 text-[#0F5132]" /> Gift Cards
            </h4>
            {!isReadOnlyRole && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 border-b border-[#E2E8F0] pb-3">
                <MazeSelect
                  value={gcCustId}
                  onChange={(e) => setGcCustId(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  <option value="">Walk-In / Unassigned</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="number"
                  placeholder="Amount KES"
                  value={gcAmountKes}
                  onChange={(e) => setGcAmountKes(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
                <MazeSelect
                  value={gcMethod}
                  onChange={(e) => setGcMethod(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank/Card</option>
                </MazeSelect>
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () =>
                        issueGiftCard(
                          {
                            customer_id: gcCustId || undefined,
                            initial_balance_minor: kesToMinorInt(gcAmountKes),
                            payment_method: gcMethod,
                          },
                          sessionToken
                        ).then(() => undefined),
                      'Gift card issued & liability posted to GL',
                      true
                    )
                  }
                  className="px-2 py-1.5 rounded bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Issue Card
                </button></Allow>
              </div>
            )}
            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[#64748B]">
                <tr>
                  <th className="text-left p-2">Code</th>
                  <th className="text-left p-2">Holder</th>
                  <th className="text-right p-2">Balance</th>
                  <th className="text-right p-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {giftCards.map((g) => (
                  <tr key={g.id} className="border-t border-[#E2E8F0]">
                    <td className="p-2 font-mono font-semibold">{g.card_code}</td>
                    <td className="p-2">{g.customer_name || 'Bearer'}</td>
                    <td className="p-2 text-right font-mono">{fmtMinor(g.current_balance_minor)}</td>
                    <td className="p-2 text-right space-x-1">
                      {!isReadOnlyRole && g.status === 'ACTIVE' && (
                        <>
                          <Allow need="ledger.post"><button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () =>
                                  topupGiftCard(
                                    g.id,
                                    { amount_minor: 50_000, payment_method: gcMethod },
                                    sessionToken
                                  ).then(() => undefined),
                                'Topped up KES 500',
                                true
                              )
                            }
                            className="px-2 py-0.5 rounded border border-[#E2E8F0] text-[11px]"
                          >
                            +500
                          </button></Allow>
                          <Allow need="ledger.post"><button
                            type="button"
                            disabled={busy || g.current_balance_minor <= 0}
                            onClick={() =>
                              void runAction(
                                () =>
                                  redeemGiftCard(
                                    g.id,
                                    { amount_minor: Math.min(g.current_balance_minor, 50_000) },
                                    sessionToken
                                  ).then(() => undefined),
                                'Redeemed up to KES 500 from gift card',
                                true
                              )
                            }
                            className="px-2 py-0.5 rounded bg-[#0F172A] text-white text-[11px]"
                          >
                            Redeem
                          </button></Allow>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
        );
      })()}

      {/* ---------------- TAB 6: LAYAWAY & DEPOSITS ---------------- */}
      {subTab === 'layaway_deposits' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold text-[#0F172A]">Layaway Plans ({layaways.length})</h4>
            {!isReadOnlyRole && (
              <Allow need="ledger.post"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!layCustId) return;
                  void runAction(
                    () =>
                      createLayaway(
                        {
                          customer_id: layCustId,
                          total_minor: kesToMinorInt(layTotalKes),
                          initial_deposit_minor: kesToMinorInt(layDepKes),
                          due_date: layDue,
                          payment_method: depMethod,
                        },
                        sessionToken
                      ).then(() => undefined),
                    'Layaway plan created & deposit posted',
                    true
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 border-b border-[#E2E8F0] pb-3"
              >
                <MazeSelect
                  value={layCustId}
                  onChange={(e) => setLayCustId(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="number"
                  placeholder="Total KES"
                  value={layTotalKes}
                  onChange={(e) => setLayTotalKes(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
                <input
                  type="number"
                  placeholder="Init Dep KES"
                  value={layDepKes}
                  onChange={(e) => setLayDepKes(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
                <button
                  type="submit"
                  disabled={busy || !layCustId}
                  className="px-2 py-1.5 rounded bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Start Layaway
                </button>
              </form></Allow>
            )}
            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[#64748B]">
                <tr>
                  <th className="text-left p-2">Plan</th>
                  <th className="text-right p-2">Paid / Total</th>
                  <th className="text-left p-2">Status</th>
                  <th className="text-right p-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {layaways.map((l) => (
                  <tr key={l.id} className="border-t border-[#E2E8F0]">
                    <td className="p-2">
                      <div className="font-mono font-semibold">{l.plan_no}</div>
                      <div className="text-[11px] text-[#64748B]">{l.customer_name || l.customer_id}</div>
                    </td>
                    <td className="p-2 text-right font-mono">
                      {fmtMinor(l.deposit_paid_minor)} / {fmtMinor(l.total_minor)}
                    </td>
                    <td className="p-2 font-semibold">{l.status}</td>
                    <td className="p-2 text-right space-x-1">
                      {!isReadOnlyRole && l.status === 'ACTIVE' && (
                        <>
                          {l.balance_minor > 0 && (
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () =>
                                    payLayawayInstallment(
                                      l.id,
                                      { amount_minor: l.balance_minor, payment_method: depMethod },
                                      sessionToken
                                    ).then(() => undefined),
                                  'Layaway balance paid into deposit liability',
                                  true
                                )
                              }
                              className="px-2 py-0.5 rounded border border-[#E2E8F0] text-[11px]"
                            >
                              Pay Bal
                            </button></Allow>
                          )}
                          <Allow need="ledger.post"><button
                            type="button"
                            disabled={busy || l.balance_minor > 0}
                            onClick={() =>
                              void runAction(
                                () => completeLayaway(l.id, {}, sessionToken).then(() => undefined),
                                'Layaway completed, invoiced & deposits applied in GL',
                                true
                              )
                            }
                            className="px-2 py-0.5 rounded bg-[#0F5132] text-white text-[11px] disabled:opacity-40"
                          >
                            Complete
                          </button></Allow>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>

          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold text-[#0F172A]">Customer Deposits ({deposits.length})</h4>
            {!isReadOnlyRole && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 border-b border-[#E2E8F0] pb-3">
                <MazeSelect
                  value={depCustId}
                  onChange={(e) => setDepCustId(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="number"
                  placeholder="Amount KES"
                  value={depAmtKes}
                  onChange={(e) => setDepAmtKes(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
                <MazeSelect
                  value={depMethod}
                  onChange={(e) => setDepMethod(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank</option>
                </MazeSelect>
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || !depCustId}
                  onClick={() =>
                    void runAction(
                      () =>
                        createCustomerDeposit(
                          {
                            customer_id: depCustId,
                            amount_minor: kesToMinorInt(depAmtKes),
                            payment_method: depMethod,
                          },
                          sessionToken
                        ).then(() => undefined),
                      'Customer deposit posted to GL (2330)',
                      true
                    )
                  }
                  className="px-2 py-1.5 rounded bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Record Deposit
                </button></Allow>
              </div>
            )}
            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[#64748B]">
                <tr>
                  <th className="text-left p-2">Receipt</th>
                  <th className="text-right p-2">Unapplied</th>
                  <th className="text-left p-2">Status</th>
                  <th className="text-right p-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {deposits.map((d) => {
                  const matchInv = openInvoices.find((inv) => inv.customer_id === d.customer_id);
                  return (
                    <tr key={d.id} className="border-t border-[#E2E8F0]">
                      <td className="p-2">
                        <div className="font-mono font-semibold">{d.receipt_no}</div>
                        <div className="text-[11px] text-[#64748B]">{d.customer_name || d.customer_id}</div>
                      </td>
                      <td className="p-2 text-right font-mono">{fmtMinor(d.unapplied_minor)}</td>
                      <td className="p-2 font-semibold">{d.status}</td>
                      <td className="p-2 text-right space-x-1">
                        {!isReadOnlyRole && d.unapplied_minor > 0 && (
                          <>
                            {matchInv && (
                              <Allow need="ledger.post"><button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () =>
                                      applyCustomerDeposit(
                                        d.id,
                                        { invoice_id: matchInv.id },
                                        sessionToken
                                      ).then(() => undefined),
                                    `Applied deposit to ${matchInv.invoice_no}`,
                                    true
                                  )
                                }
                                className="px-2 py-0.5 rounded bg-[#0F5132] text-white text-[11px]"
                              >
                                Apply Inv
                              </button></Allow>
                            )}
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () => refundCustomerDeposit(d.id, {}, sessionToken).then(() => undefined),
                                  'Deposit refunded & reversed in GL',
                                  true
                                )
                              }
                              className="px-2 py-0.5 rounded border border-[#E2E8F0] text-[11px]"
                            >
                              Refund
                            </button></Allow>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 7: SUPPORT TICKETS & SLAS ---------------- */}
      {subTab === 'tickets' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold text-[#0F172A]">Support Tickets ({tickets.length})</h4>
            {!isReadOnlyRole && (
              <Allow need="sales.create"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!tktCustId || !tktSubject.trim()) return;
                  void runAction(
                    async () => {
                      const created = await createSupportTicket(
                        {
                          customer_id: tktCustId,
                          subject: tktSubject.trim(),
                          description: tktDesc.trim() || tktSubject.trim(),
                          priority: tktPriority,
                        },
                        sessionToken
                      );
                      setTktSubject('');
                      setTktDesc('');
                      setActiveTicketId(created.id);
                    },
                    'Support ticket created with SLA deadlines'
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2 border-b border-[#E2E8F0] pb-3"
              >
                <MazeSelect
                  value={tktCustId}
                  onChange={(e) => setTktCustId(e.target.value)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="text"
                  placeholder="Ticket subject"
                  value={tktSubject}
                  onChange={(e) => setTktSubject(e.target.value)}
                  className="sm:col-span-2 px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                />
                <MazeSelect
                  value={tktPriority}
                  onChange={(e) => setTktPriority(e.target.value as SupportTicketPriority)}
                  className="px-2 py-1.5 rounded border border-[#E2E8F0] text-xs bg-white"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="URGENT">URGENT</option>
                </MazeSelect>
                <button
                  type="submit"
                  disabled={busy || !tktCustId || !tktSubject.trim()}
                  className="px-2 py-1.5 rounded bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Open Ticket
                </button>
              </form></Allow>
            )}

            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[#64748B]">
                <tr>
                  <th className="text-left p-2">Ticket #</th>
                  <th className="text-left p-2">Customer / Subject</th>
                  <th className="text-left p-2">Priority</th>
                  <th className="text-left p-2">Status / SLA</th>
                  <th className="text-right p-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => {
                  const breached = Boolean(t.sla_response_breached || t.sla_resolution_breached);
                  return (
                    <tr
                      key={t.id}
                      onClick={() => setActiveTicketId(t.id)}
                      className={`border-t border-[#E2E8F0] cursor-pointer ${
                        activeTicketId === t.id ? 'bg-[#F8FAFC]' : ''
                      }`}
                    >
                      <td className="p-2 font-mono">{t.ticket_no}</td>
                      <td className="p-2">
                        <div className="font-semibold">{t.subject}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {t.customer_name || t.customer_id}
                          {t.assigned_to_name ? ` · Assigned: ${t.assigned_to_name}` : ''}
                        </div>
                      </td>
                      <td className="p-2 font-semibold">{t.priority}</td>
                      <td className="p-2">
                        <div>{t.status}</div>
                        <div className={`text-[10px] ${breached ? 'text-red-700 font-bold' : 'text-[#64748B]'}`}>
                          {breached ? 'SLA BREACHED' : `Due ${t.resolution_due_at.slice(0, 16).replace('T', ' ')}`}
                        </div>
                      </td>
                      <td className="p-2 text-right space-x-1" onClick={(e) => e.stopPropagation()}>
                        {!isReadOnlyRole && t.status !== 'RESOLVED' && t.status !== 'CLOSED' && (
                          <>
                            {!t.assigned_to_uid && (
                              <Allow need="sales.create"><button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () => assignSupportTicket(t.id, {}, sessionToken).then(() => undefined),
                                    'Ticket assigned to you'
                                  )
                                }
                                className="px-2 py-0.5 rounded border border-[#E2E8F0] text-[11px]"
                              >
                                Assign Me
                              </button></Allow>
                            )}
                            <Allow need="sales.create"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () =>
                                    resolveSupportTicket(
                                      t.id,
                                      { resolution_summary: 'Resolved by team', status: 'RESOLVED' },
                                      sessionToken
                                    ).then(() => undefined),
                                  'Ticket resolved'
                                )
                              }
                              className="px-2 py-0.5 rounded bg-[#0F5132] text-white text-[11px] inline-flex items-center gap-0.5"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Resolve
                            </button></Allow>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>

          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold text-[#0F172A]">Ticket Thread &amp; SLA Log</h4>
            {activeTicketId ? (
              <>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {ticketComments.map((c) => (
                    <div key={c.id} className="rounded border border-[#E2E8F0] p-2 text-xs">
                      <div className="flex justify-between text-[11px] text-[#64748B]">
                        <span className="font-semibold text-[#0F172A]">
                          {c.author_name || c.author_uid}
                        </span>
                        <span>{c.created_at.slice(0, 16).replace('T', ' ')}</span>
                      </div>
                      <p className="mt-1 text-[#0F172A]">{c.body}</p>
                    </div>
                  ))}
                  {ticketComments.length === 0 && (
                    <p className="text-xs text-[#64748B]">No responses logged yet.</p>
                  )}
                </div>
                {!isReadOnlyRole && (
                  <Allow need="sales.create"><form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!replyBody.trim()) return;
                      void runAction(
                        async () => {
                          await respondSupportTicket(
                            activeTicketId,
                            { body: replyBody.trim() },
                            sessionToken
                          );
                          setReplyBody('');
                          const detail = await getSupportTicketDetail(activeTicketId, sessionToken);
                          setTicketComments(detail.comments || []);
                        },
                        'Ticket response logged'
                      );
                    }}
                    className="space-y-2 pt-2 border-t border-[#E2E8F0]"
                  >
                    <textarea
                      rows={2}
                      placeholder="Write customer response..."
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      className="w-full px-2 py-1.5 rounded border border-[#E2E8F0] text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy || !replyBody.trim()}
                      className="w-full py-1.5 rounded bg-[#0F172A] text-white text-xs font-semibold"
                    >
                      Send Response
                    </button>
                  </form></Allow>
                )}
              </>
            ) : (
              <p className="text-xs text-[#64748B]">Select a ticket to view comments and log SLA responses.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
