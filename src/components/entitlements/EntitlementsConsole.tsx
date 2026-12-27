import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  CreditCard,
  Layers,
  Lock,
  Minus,
  PauseCircle,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  Sparkles,
  Tag,
} from 'lucide-react';
import {
  adminEnterGracePeriod,
  adminIssueRefund,
  adminSuspendSubscription,
  adminUpsertBillingRule,
  adminUpsertDiscount,
  adminUpsertPlan,
  adjustSubscriptionSeats,
  cancelSubscription,
  getEntitlementsCatalog,
  getMyEntitlements,
  getUsageSnapshot,
  listSubscriptionHistory,
  listSubscriptionInvoices,
  manageSubscriptionAddon,
  previewSubscriptionQuote,
  reactivateSubscription,
  refreshEntitlementsOfflineLicense,
  refreshUsageMeters,
  startEntitlementsTrial,
  subscribeOrChangePlan,
  type UsageSnapshotResponse,
} from '../../lib/entitlementsApi.ts';
import type { StaffActorHeadersInput } from '../../lib/v2Fetch.ts';
import type {
  BillingCycle,
  EvaluatedBusinessEntitlements,
  EvaluatedPlanCatalogItem,
  ResolvedTaxPolicy,
  SubscriptionAddonRow,
  SubscriptionHistoryRow,
  SubscriptionInvoiceLineRow,
  SubscriptionInvoiceRow,
  SubscriptionQuoteResult,
  SubscriptionRefundRow,
} from '../../shared/entitlements/types.ts';
import type {
  BusinessEntitlementSummary,
  SignedOfflineLicense,
} from '../../shared/types.ts';

interface EntitlementsConsoleProps {
  token: string;
  businessId: string;
  businessType: string;
  isAdmin: boolean;
  isOnline: boolean;
  isStoreApp: boolean;
  entitlements: BusinessEntitlementSummary;
  offlineLicense: SignedOfflineLicense | null;
  skuCount: number;
  staffHeaders?: StaffActorHeadersInput;
  onEntitlementsUpdated: (
    nextEntitlements: EvaluatedBusinessEntitlements,
    nextLicense?: SignedOfflineLicense | null
  ) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

function formatMinorKes(minor: number | null | undefined, currency = 'KES'): string {
  const val = Number(minor || 0) / 100;
  return `${currency} ${val.toLocaleString('en-KE', {
    minimumFractionDigits: val % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatStorageMb(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return 'Unlimited';
  const mb = Number(bytes) / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

function progressWidthClass(pct: number): string {
  if (pct <= 0) return 'w-0';
  if (pct <= 10) return 'w-1/12';
  if (pct <= 20) return 'w-2/12';
  if (pct <= 30) return 'w-3/12';
  if (pct <= 40) return 'w-4/12';
  if (pct <= 50) return 'w-6/12';
  if (pct <= 65) return 'w-8/12';
  if (pct <= 80) return 'w-9/12';
  if (pct <= 92) return 'w-11/12';
  return 'w-full';
}

function UsageBar({
  label,
  used,
  limit,
  formatValue,
}: {
  label: string;
  used: number;
  limit: number | null;
  formatValue?: (val: number) => string;
}) {
  const fmt = formatValue || ((n: number) => n.toLocaleString());
  const pct =
    limit === null
      ? 12
      : limit <= 0
        ? used > 0
          ? 100
          : 0
        : Math.min(100, Math.round((used / limit) * 100));
  const atLimit = limit !== null && used >= limit;
  const nearLimit = limit !== null && !atLimit && pct >= 80;
  const barWidth = progressWidthClass(limit === null ? 10 : pct);

  return (
    <div className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] p-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[#334155]">{label}</span>
        <span
          className={`font-mono tabular-nums font-semibold ${
            atLimit ? 'text-[#DC2626]' : nearLimit ? 'text-[#B45309]' : 'text-[#0F172A]'
          }`}
        >
          {fmt(used)} / {limit === null ? '∞' : fmt(limit)}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-[#F1F5F9] overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${barWidth} ${
            atLimit ? 'bg-[#DC2626]' : nearLimit ? 'bg-[#D97706]' : 'bg-[#0F5132]'
          }`}
        />
      </div>
    </div>
  );
}

export const EntitlementsConsole: React.FC<EntitlementsConsoleProps> = ({
  token,
  businessId,
  businessType,
  isAdmin,
  isOnline,
  isStoreApp,
  entitlements,
  offlineLicense,
  skuCount,
  staffHeaders,
  onEntitlementsUpdated,
  onNotify,
}) => {
  const ctx = useMemo(
    () => ({ token, staffHeaders, businessId }),
    [token, staffHeaders, businessId]
  );

  const workerEnt =
    'evaluated_by' in entitlements && entitlements.evaluated_by === 'cloudflare_worker'
      ? (entitlements as EvaluatedBusinessEntitlements)
      : null;

  const [subTab, setSubTab] = useState<'plans' | 'addons' | 'invoices' | 'admin'>('plans');
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [plans, setPlans] = useState<EvaluatedPlanCatalogItem[]>([]);
  const [addonsCatalog, setAddonsCatalog] = useState<SubscriptionAddonRow[]>([]);
  const [taxPolicy, setTaxPolicy] = useState<ResolvedTaxPolicy | null>(null);
  const [usageSnapshot, setUsageSnapshot] = useState<UsageSnapshotResponse | null>(null);
  const [invoices, setInvoices] = useState<SubscriptionInvoiceRow[]>([]);
  const [invoiceLines, setInvoiceLines] = useState<SubscriptionInvoiceLineRow[]>([]);
  const [refunds, setRefunds] = useState<SubscriptionRefundRow[]>([]);
  const [history, setHistory] = useState<SubscriptionHistoryRow[]>([]);

  // Quote / Checkout Builder State
  const [targetPlanCode, setTargetPlanCode] = useState<string>(
    workerEnt?.plan_code || entitlements.effective_tier || 'growth'
  );
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(
    workerEnt?.billing_cycle || entitlements.billing || 'monthly'
  );
  const [extraBranches, setExtraBranches] = useState<number>(workerEnt?.purchased_branches ?? 0);
  const [extraTerminals, setExtraTerminals] = useState<number>(
    workerEnt?.purchased_terminals ?? 0
  );
  const [extraEmployees, setExtraEmployees] = useState<number>(
    workerEnt?.purchased_employees ?? 0
  );
  const [selectedAddons, setSelectedAddons] = useState<Record<string, number>>({});
  const [discountCode, setDiscountCode] = useState<string>(workerEnt?.discount_code || '');
  const [applyCreditBalance, setApplyCreditBalance] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<string>('mpesa_stk');
  const [externalRef, setExternalRef] = useState<string>('');
  const [quote, setQuote] = useState<SubscriptionQuoteResult | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  // Cancel inline confirm
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelImmediate, setCancelImmediate] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  // Admin Policy Form State
  const [adminPlanCode, setAdminPlanCode] = useState('growth');
  const [adminMonthlyMinor, setAdminMonthlyMinor] = useState('250000');
  const [adminAnnualMinor, setAdminAnnualMinor] = useState('2500000');
  const [adminBranchMonthlyMinor, setAdminBranchMonthlyMinor] = useState('50000');
  const [adminTermMonthlyMinor, setAdminTermMonthlyMinor] = useState('25000');
  const [adminEmpMonthlyMinor, setAdminEmpMonthlyMinor] = useState('15000');
  const [adminSkuCap, setAdminSkuCap] = useState('2500');
  const [adminTaxApplicable, setAdminTaxApplicable] = useState(false);
  const [adminDiscountCode, setAdminDiscountCode] = useState('');
  const [adminDiscountBps, setAdminDiscountBps] = useState('2000');
  const [adminDiscountMaxRedemptions, setAdminDiscountMaxRedemptions] = useState('50');
  const [adminRefundInvoiceId, setAdminRefundInvoiceId] = useState('');
  const [adminRefundMinor, setAdminRefundMinor] = useState('');
  const [adminRefundReason, setAdminRefundReason] = useState('');
  const [adminActionReason, setAdminActionReason] = useState('');

  const loadAll = useCallback(async () => {
    if (!isOnline || !token) return;
    setLoading(true);
    try {
      const [catRes, meRes, usageRes, invRes, histRes] = await Promise.all([
        getEntitlementsCatalog(ctx, { business_type: businessType }),
        getMyEntitlements(ctx),
        getUsageSnapshot(ctx).catch(() => null),
        listSubscriptionInvoices(ctx, 30).catch(() => null),
        listSubscriptionHistory(ctx, 50).catch(() => null),
      ]);
      if (catRes.ok) {
        setPlans(catRes.plans || []);
        setAddonsCatalog(catRes.addons || []);
        setTaxPolicy(catRes.tax_policy || null);
      }
      if (meRes.ok && meRes.entitlements) {
        onEntitlementsUpdated(meRes.entitlements);
        setTargetPlanCode((prev) => prev || meRes.entitlements.plan_code);
        setExtraBranches(meRes.entitlements.purchased_branches || 0);
        setExtraTerminals(meRes.entitlements.purchased_terminals || 0);
        setExtraEmployees(meRes.entitlements.purchased_employees || 0);
      }
      if (usageRes?.ok) setUsageSnapshot(usageRes);
      if (invRes?.ok) {
        const invList = invRes.invoices || [];
        setInvoices(invList);
        const flatLines = invList.flatMap((inv) => inv.lines || []);
        setInvoiceLines(flatLines.length > 0 ? flatLines : invRes.lines || []);
        setRefunds(invRes.refunds || []);
      }
      if (histRes?.ok) setHistory(histRes.history || []);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load subscription entitlements',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [businessType, ctx, isOnline, onEntitlementsUpdated, onNotify, token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Fetch live proration / tax / discount quote whenever selection changes
  useEffect(() => {
    if (!isOnline || !token || plans.length === 0) return;
    let active = true;
    setQuoteLoading(true);
    const addonInputs = Object.entries(selectedAddons)
      .filter(([, qty]) => qty > 0)
      .map(([addon_code, quantity]) => ({ addon_code, quantity }));

    previewSubscriptionQuote(ctx, {
      plan_code: targetPlanCode,
      billing_cycle: billingCycle,
      extra_branches: extraBranches,
      extra_terminals: extraTerminals,
      extra_employees: extraEmployees,
      addons: addonInputs,
      discount_code: discountCode.trim() || null,
      apply_credit_balance: applyCreditBalance,
    })
      .then((res) => {
        if (active && res.ok) setQuote(res.quote);
      })
      .catch(() => {
        if (active) setQuote(null);
      })
      .finally(() => {
        if (active) setQuoteLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    applyCreditBalance,
    billingCycle,
    ctx,
    discountCode,
    extraBranches,
    extraEmployees,
    extraTerminals,
    isOnline,
    plans.length,
    selectedAddons,
    targetPlanCode,
    token,
  ]);

  // Populate admin form when selected admin plan changes
  useEffect(() => {
    const found = plans.find((p) => p.plan_code === adminPlanCode);
    if (!found) return;
    setAdminMonthlyMinor(String(found.monthly_price_minor));
    setAdminAnnualMinor(String(found.annual_price_minor));
    setAdminBranchMonthlyMinor(String(found.per_branch_monthly_minor));
    setAdminTermMonthlyMinor(String(found.per_terminal_monthly_minor));
    setAdminEmpMonthlyMinor(String(found.per_employee_monthly_minor));
    setAdminSkuCap(found.allowances.max_skus === null ? '' : String(found.allowances.max_skus));
  }, [adminPlanCode, plans]);

  useEffect(() => {
    if (taxPolicy) {
      setAdminTaxApplicable(taxPolicy.applicable);
    }
  }, [taxPolicy]);

  const activeAddonsByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of workerEnt?.active_addons || []) {
      if (a.status === 'ACTIVE' || a.status === 'GRACE_PERIOD') {
        map.set(a.addon_code, a.quantity);
      }
    }
    return map;
  }, [workerEnt?.active_addons]);

  const handleStartTrial = async (planCode = 'growth') => {
    setBusyAction('trial');
    try {
      const res = await startEntitlementsTrial(ctx, { plan_code: planCode });
      onEntitlementsUpdated(res.entitlements, res.license);
      onNotify(`30-day ${planCode.toUpperCase()} trial activated`);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to start trial', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckoutSubscription = async () => {
    setBusyAction('subscribe');
    try {
      const addonInputs = Object.entries(selectedAddons)
        .filter(([, qty]) => qty > 0)
        .map(([addon_code, quantity]) => ({ addon_code, quantity }));
      const res = await subscribeOrChangePlan(ctx, {
        plan_code: targetPlanCode,
        billing_cycle: billingCycle,
        extra_branches: extraBranches,
        extra_terminals: extraTerminals,
        extra_employees: extraEmployees,
        addons: addonInputs,
        discount_code: discountCode.trim() || null,
        payment_method: paymentMethod,
        external_ref: externalRef.trim() || undefined,
        apply_credit_balance: applyCreditBalance,
      });
      onEntitlementsUpdated(res.entitlements, res.license);
      const pausedCount = res.staff_transition?.pausedIds.length || 0;
      const restoredCount = res.staff_transition?.restoredIds.length || 0;
      const staffNote =
        pausedCount > 0
          ? ` (${pausedCount} excess staff paused non-destructively)`
          : restoredCount > 0
            ? ` (${restoredCount} paused staff restored)`
            : '';
      onNotify(`Updated plan to ${res.entitlements.plan_label}${staffNote}`);
      setExternalRef('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Subscription checkout failed', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdjustSeatsOnly = async () => {
    setBusyAction('seats');
    try {
      const res = await adjustSubscriptionSeats(ctx, {
        extra_branches: extraBranches,
        extra_terminals: extraTerminals,
        extra_employees: extraEmployees,
        payment_method: paymentMethod,
        external_ref: externalRef.trim() || undefined,
        apply_credit_balance: applyCreditBalance,
      });
      onEntitlementsUpdated(res.entitlements, res.license);
      onNotify('Seat allowances updated with mid-cycle proration');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to adjust seats', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAddon = async (addon: SubscriptionAddonRow, action: 'activate' | 'cancel') => {
    setBusyAction(`addon:${addon.addon_code}`);
    try {
      const qty = Math.max(1, selectedAddons[addon.addon_code] ?? 1);
      const res = await manageSubscriptionAddon(ctx, {
        action,
        addon_code: addon.addon_code,
        quantity: qty,
        billing_cycle: billingCycle,
        payment_method: paymentMethod,
      });
      onEntitlementsUpdated(res.entitlements, res.license);
      onNotify(
        action === 'activate'
          ? `${addon.name} activated`
          : `${addon.name} cancelled`
      );
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Add-on update failed', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshUsage = async () => {
    setBusyAction('usage_refresh');
    try {
      const res = await refreshUsageMeters(ctx);
      onEntitlementsUpdated(res.entitlements);
      onNotify('Usage meters synchronized');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Usage sync failed', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshOfflineLicense = async () => {
    setBusyAction('license');
    try {
      const res = await refreshEntitlementsOfflineLicense(ctx);
      onEntitlementsUpdated(res.entitlements, res.license);
      onNotify('Signed offline grace licence refreshed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Offline licence refresh failed', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelPlan = async () => {
    setBusyAction('cancel');
    try {
      const res = await cancelSubscription(ctx, {
        immediate: cancelImmediate,
        reason: cancelReason.trim() || 'Cancelled via subscription console',
      });
      onEntitlementsUpdated(res.entitlements, res.license);
      setCancelConfirmOpen(false);
      onNotify(
        cancelImmediate
          ? 'Subscription downgraded to Free immediately (existing SKUs kept sellable)'
          : 'Auto-renewal cancelled at end of current billing period'
      );
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cancellation failed', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReactivate = async () => {
    setBusyAction('reactivate');
    try {
      const res = await reactivateSubscription(ctx, {
        plan_code: targetPlanCode !== 'free' ? targetPlanCode : undefined,
        billing_cycle: billingCycle,
        payment_method: paymentMethod,
      });
      onEntitlementsUpdated(res.entitlements, res.license);
      const restoredCount = res.staff_transition?.restoredIds.length || 0;
      onNotify(
        `Subscription reactivated${
          restoredCount > 0 ? ` (${restoredCount} staff restored)` : ''
        }`
      );
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reactivation failed', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdminSavePlan = async () => {
    const found = plans.find((p) => p.plan_code === adminPlanCode);
    if (!found) return;
    setBusyAction('admin_plan');
    try {
      await adminUpsertPlan(ctx, {
        plan_code: found.plan_code,
        label: found.label,
        tagline: found.tagline,
        tier_rank: found.tier_rank,
        monthly_price_minor: Math.max(0, Math.trunc(Number(adminMonthlyMinor || 0))),
        annual_price_minor: Math.max(0, Math.trunc(Number(adminAnnualMinor || 0))),
        per_branch_monthly_minor: Math.max(0, Math.trunc(Number(adminBranchMonthlyMinor || 0))),
        per_branch_annual_minor: Math.max(0, Math.trunc(Number(adminBranchMonthlyMinor || 0) * 10)),
        per_terminal_monthly_minor: Math.max(0, Math.trunc(Number(adminTermMonthlyMinor || 0))),
        per_terminal_annual_minor: Math.max(0, Math.trunc(Number(adminTermMonthlyMinor || 0) * 10)),
        per_employee_monthly_minor: Math.max(0, Math.trunc(Number(adminEmpMonthlyMinor || 0))),
        per_employee_annual_minor: Math.max(0, Math.trunc(Number(adminEmpMonthlyMinor || 0) * 10)),
        trial_days: found.trial_days,
        grace_days: found.grace_days,
        offline_grace_days: found.offline_grace_days,
        verification_status: 'VERIFIED',
        vertical_caps: adminSkuCap.trim()
          ? [{ business_type: businessType, max_skus: Math.max(0, Math.trunc(Number(adminSkuCap))) }]
          : [],
      });
      onNotify(`Saved effective-dated pricing for ${found.label} without code deploy`);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update plan pricing', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdminToggleTax = async (applicable: boolean) => {
    setBusyAction('admin_tax');
    try {
      await adminUpsertBillingRule(ctx, {
        rule_key: 'SUBSCRIPTION_TAX_APPLICABLE_FLAG',
        value_int: applicable ? 1 : 0,
        value_text: applicable ? '1' : '0',
        verification_status: 'VERIFIED',
        notes: 'Updated from Subscription Admin Policy Console',
      });
      setAdminTaxApplicable(applicable);
      onNotify(`Subscription tax rule set to ${applicable ? 'APPLICABLE' : 'EXEMPT'}`);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update billing rule', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdminCreateDiscount = async () => {
    const cleanCode = adminDiscountCode.trim().toUpperCase();
    if (!cleanCode) return;
    setBusyAction('admin_discount');
    try {
      await adminUpsertDiscount(ctx, {
        code: cleanCode,
        name: `Promo ${cleanCode}`,
        discount_type: 'percentage',
        discount_bps: Math.max(100, Math.min(10000, Math.trunc(Number(adminDiscountBps || 1000)))),
        max_redemptions: adminDiscountMaxRedemptions.trim()
          ? Math.max(1, Math.trunc(Number(adminDiscountMaxRedemptions)))
          : null,
        active: true,
      });
      onNotify(`Created promo code ${cleanCode}`);
      setAdminDiscountCode('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create discount code', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdminLifecycleAction = async (mode: 'grace' | 'suspend') => {
    setBusyAction(`admin_${mode}`);
    try {
      if (mode === 'grace') {
        const res = await adminEnterGracePeriod(ctx, {
          business_id: businessId,
          grace_days: 5,
          reason: adminActionReason.trim() || 'Admin grace extension',
        });
        onEntitlementsUpdated(res.entitlements);
        onNotify('Account placed in 5-day grace period');
      } else {
        const res = await adminSuspendSubscription(ctx, {
          business_id: businessId,
          reason: adminActionReason.trim() || 'Administrative suspension',
        });
        onEntitlementsUpdated(res.entitlements, null);
        onNotify('Subscription suspended and offline grace revoked');
      }
      setAdminActionReason('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Admin lifecycle action failed', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdminRefund = async () => {
    if (!adminRefundInvoiceId.trim()) return;
    setBusyAction('admin_refund');
    try {
      const amountMinor = Math.max(1, Math.trunc(Number(adminRefundMinor || 0)));
      await adminIssueRefund(ctx, {
        business_id: businessId,
        invoice_id: adminRefundInvoiceId.trim(),
        amount_minor: amountMinor,
        reason: adminRefundReason.trim() || 'Billing refund',
      });
      onNotify('Refund issued with balanced GL reversal journals');
      setAdminRefundInvoiceId('');
      setAdminRefundMinor('');
      setAdminRefundReason('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Refund failed', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const currentStatus = workerEnt?.status || (entitlements.on_growth_trial ? 'TRIAL' : 'ACTIVE');

  return (
    <div className="pt-3 border-t border-[#E2E8F0] space-y-4">
      {isStoreApp && (
        <div className="rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
          Manage plan billing on Maze® Web, then tap Refresh Offline Licence below.
        </div>
      )}

      {/* Status Header & Action Strip */}
      <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#0F172A]">
              {workerEnt?.plan_label || entitlements.effective_tier.toUpperCase()}
            </span>
            <span
              className={`px-2 py-0.5 rounded-[4px] text-[10px] font-semibold uppercase border ${
                currentStatus === 'ACTIVE' || currentStatus === 'TRIAL'
                  ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]'
                  : currentStatus === 'GRACE_PERIOD'
                    ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                    : currentStatus === 'SUSPENDED'
                      ? 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
                      : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#475569]'
              }`}
            >
              {currentStatus.replace(/_/g, ' ')}
            </span>
            {workerEnt?.cancel_at_period_end && (
              <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-semibold bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E]">
                Cancels at period end
              </span>
            )}
            {(workerEnt?.credit_balance_minor || 0) > 0 && (
              <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-mono font-semibold bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132]">
                Credit: {formatMinorKes(workerEnt?.credit_balance_minor)}
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#64748B] font-mono">
            Evaluated by Worker · Offline grace{' '}
            {offlineLicense
              ? `until ${new Date(
                  offlineLicense.payload.expires_at_ms +
                    offlineLicense.payload.grace_days * 86_400_000
                )
                  .toISOString()
                  .slice(0, 10)}`
              : 'not cached'}
            {entitlements.paused_staff_count > 0 &&
              ` · ${entitlements.paused_staff_count} staff paused by downgrade`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!isStoreApp &&
            workerEnt?.plan_code === 'free' &&
            !workerEnt.trial_started_at &&
            !entitlements.exempt && (
              <button
                type="button"
                disabled={busyAction !== null || !isOnline}
                onClick={() => void handleStartTrial('growth')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[11px] font-semibold disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Start 30-Day Growth Trial
              </button>
            )}
          {(currentStatus === 'SUSPENDED' ||
            currentStatus === 'CANCELLED' ||
            currentStatus === 'DOWNGRADED' ||
            currentStatus === 'GRACE_PERIOD') &&
            !isStoreApp && (
              <button
                type="button"
                disabled={busyAction !== null || !isOnline}
                onClick={() => void handleReactivate()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[11px] font-semibold disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reactivate
              </button>
            )}
          <button
            type="button"
            disabled={busyAction !== null || !isOnline}
            onClick={() => void handleRefreshUsage()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[#334155] text-[11px] font-semibold hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${busyAction === 'usage_refresh' ? 'animate-spin' : ''}`}
            />
            Sync Meters
          </button>
          <button
            type="button"
            disabled={busyAction !== null || !isOnline}
            onClick={() => void handleRefreshOfflineLicense()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[#334155] text-[11px] font-semibold hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            <Lock className="w-3.5 h-3.5" />
            Offline Licence
          </button>
          {!isStoreApp &&
            workerEnt &&
            workerEnt.plan_code !== 'free' &&
            currentStatus !== 'CANCELLED' &&
            !entitlements.exempt && (
              <button
                type="button"
                disabled={busyAction !== null || !isOnline}
                onClick={() => setCancelConfirmOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#FECACA] bg-[#FFFFFF] text-[#DC2626] text-[11px] font-semibold hover:bg-[#FEF2F2] disabled:opacity-50"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                Cancel
              </button>
            )}
        </div>
      </div>

      {cancelConfirmOpen && (
        <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2]/60 p-3.5 space-y-2.5 text-xs">
          <p className="font-semibold text-[#991B1B]">
            Cancel Subscription (Non-Destructive: all existing SKUs stay active &amp; sellable)
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={!cancelImmediate}
                onChange={() => setCancelImmediate(false)}
              />
              <span>Cancel at period end (keep access until expiry)</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={cancelImmediate}
                onChange={() => setCancelImmediate(true)}
              />
              <span>Cancel immediately &amp; downgrade to Free</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Optional reason..."
              className="flex-1 min-w-[200px] rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleCancelPlan()}
              className="px-3 py-1.5 rounded-[6px] bg-[#DC2626] text-white font-semibold"
            >
              Confirm Cancellation
            </button>
            <button
              type="button"
              onClick={() => setCancelConfirmOpen(false)}
              className="px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[#334155] font-semibold"
            >
              Keep Plan
            </button>
          </div>
        </div>
      )}

      {/* Metered Usage Bars */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <UsageBar
          label="Catalog SKUs"
          used={usageSnapshot?.usage.skus_used ?? workerEnt?.sku_count ?? skuCount}
          limit={usageSnapshot?.limits.max_skus ?? entitlements.max_skus}
        />
        <UsageBar
          label="Branches"
          used={usageSnapshot?.usage.branches_used ?? workerEnt?.branches_used ?? 1}
          limit={usageSnapshot?.limits.max_branches ?? entitlements.max_branches}
        />
        <UsageBar
          label="Terminals"
          used={usageSnapshot?.usage.terminals_used ?? workerEnt?.terminals_used ?? 1}
          limit={usageSnapshot?.limits.max_terminals ?? entitlements.max_tills}
        />
        <UsageBar
          label="Employees"
          used={
            usageSnapshot?.usage.employees_used ??
            workerEnt?.employees_used ??
            entitlements.active_cashier_count
          }
          limit={usageSnapshot?.limits.max_employees ?? entitlements.max_users}
        />
        <UsageBar
          label="Managers"
          used={
            usageSnapshot?.usage.managers_used ??
            workerEnt?.managers_used ??
            entitlements.active_manager_count
          }
          limit={usageSnapshot?.limits.max_managers ?? entitlements.max_managers}
        />
        <UsageBar
          label="R2 / Storage"
          used={usageSnapshot?.usage.storage_bytes_used ?? workerEnt?.storage_bytes_used ?? 0}
          limit={
            usageSnapshot?.limits.storage_bytes_limit !== undefined
              ? usageSnapshot.limits.storage_bytes_limit
              : workerEnt?.storage_bytes_limit ?? null
          }
          formatValue={formatStorageMb}
        />
      </div>

      {/* Console Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E2E8F0] pb-2">
        {(
          [
            ['plans', 'Plans & Seats', Award],
            ['addons', 'Add-On Modules', Layers],
            ['invoices', `Invoices & History (${invoices.length})`, Receipt],
            ...(isAdmin ? [['admin', 'Admin Pricing & Policy', Settings] as const] : []),
          ] as Array<[typeof subTab, string, React.ComponentType<{ className?: string }>]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-xs font-semibold transition-colors ${
              subTab === id
                ? 'bg-[#0F5132] text-white'
                : 'border border-[#E2E8F0] bg-[#FFFFFF] text-[#334155] hover:bg-[#F8FAFC]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
        {loading && <span className="text-[11px] text-[#64748B] ml-2">Syncing catalog...</span>}
      </div>

      {subTab === 'plans' && (
        <div className="space-y-4">
          {/* Cycle Toggle & Plan Cards */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[#475569]">
              Data-driven plans resolved effective-dated in D1 · Vertical:{' '}
              <strong className="text-[#0F172A]">{businessType}</strong>
            </p>
            <div className="inline-flex rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`px-3 py-1 rounded-[4px] font-semibold ${
                  billingCycle === 'monthly'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('annual')}
                className={`px-3 py-1 rounded-[4px] font-semibold ${
                  billingCycle === 'annual'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Annual (Save ~17%)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {plans.map((plan) => {
              const isSelected = targetPlanCode === plan.plan_code;
              const isCurrent = (workerEnt?.plan_code || entitlements.effective_tier) === plan.plan_code;
              const baseMinor =
                billingCycle === 'annual' ? plan.annual_price_minor : plan.monthly_price_minor;
              return (
                <button
                  key={plan.plan_code}
                  type="button"
                  onClick={() => setTargetPlanCode(plan.plan_code)}
                  className={`text-left rounded-[8px] border p-3 text-xs flex flex-col justify-between gap-2 transition-colors ${
                    isSelected
                      ? 'border-[#0F5132] bg-[#ECFDF5]/70 ring-1 ring-[#0F5132]'
                      : isCurrent
                        ? 'border-[#94A3B8] bg-[#F8FAFC]'
                        : 'border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#CBD5E1]'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[#0F172A]">{plan.label}</span>
                      {isCurrent && (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#0F5132] text-white text-[9.5px] font-semibold">
                          Current
                        </span>
                      )}
                    </div>
                    <p className="font-mono font-semibold text-[#0F5132] tabular-nums text-xs">
                      {baseMinor === 0
                        ? 'Free'
                        : `${formatMinorKes(baseMinor, plan.billing_currency)}/${
                            billingCycle === 'annual' ? 'yr' : 'mo'
                          }`}
                    </p>
                    <p className="text-[11px] text-[#64748B] leading-snug">
                      {plan.allowances.max_skus === null
                        ? 'Unlimited'
                        : plan.allowances.max_skus.toLocaleString()}{' '}
                      SKUs · {plan.allowances.included_branches ?? '∞'} br ·{' '}
                      {plan.allowances.included_terminals ?? '∞'} tills ·{' '}
                      {plan.allowances.included_employees ?? '∞'} staff
                    </p>
                    <p className="text-[10.5px] text-[#64748B]">
                      Storage: {formatStorageMb(plan.allowances.storage_bytes)}
                    </p>
                  </div>
                  <div className="text-[10px] font-mono text-[#64748B] pt-1 border-t border-[#F1F5F9]">
                    +Branch{' '}
                    {formatMinorKes(
                      billingCycle === 'annual'
                        ? plan.per_branch_annual_minor
                        : plan.per_branch_monthly_minor
                    )}
                    {' · '}+Staff{' '}
                    {formatMinorKes(
                      billingCycle === 'annual'
                        ? plan.per_employee_annual_minor
                        : plan.per_employee_monthly_minor
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Seat Steppers + Proration Quote Checkout */}
          {!isStoreApp && (
            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="space-y-3">
                <p className="font-semibold text-[#0F172A]">
                  Extra Seat Allowances &amp; Promo Code
                </p>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['Extra Branches', extraBranches, setExtraBranches],
                      ['Extra Terminals', extraTerminals, setExtraTerminals],
                      ['Extra Staff', extraEmployees, setExtraEmployees],
                    ] as Array<
                      [string, number, React.Dispatch<React.SetStateAction<number>>]
                    >
                  ).map(([lbl, val, setter]) => (
                    <div
                      key={lbl}
                      className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] p-2 space-y-1"
                    >
                      <span className="text-[10.5px] font-semibold text-[#64748B] block">
                        {lbl}
                      </span>
                      <div className="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => setter((v) => Math.max(0, v - 1))}
                          className="p-1 rounded-[4px] border border-[#E2E8F0] hover:bg-[#F8FAFC]"
                          aria-label={`Decrease ${lbl}`}
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="font-mono font-semibold text-sm tabular-nums">{val}</span>
                        <button
                          type="button"
                          onClick={() => setter((v) => v + 1)}
                          className="p-1 rounded-[4px] border border-[#E2E8F0] hover:bg-[#F8FAFC]"
                          aria-label={`Increase ${lbl}`}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="relative">
                    <Tag className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={discountCode}
                      onChange={(e) => setDiscountCode(e.target.value.toUpperCase())}
                      placeholder="Promo code (e.g. FOUNDER20)"
                      className="w-full rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] pl-8 pr-2.5 py-2 text-xs font-mono"
                    />
                  </div>
                  <MazeSelect
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    aria-label="Subscription payment method"
                    className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-2 text-xs font-semibold"
                  >
                    <option value="mpesa_stk">M-Pesa STK Push</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="card">Card / PDQ</option>
                    <option value="cash">Cash Settlement</option>
                  </MazeSelect>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                  <input
                    type="text"
                    value={externalRef}
                    onChange={(e) => setExternalRef(e.target.value)}
                    placeholder="Payment ref / M-Pesa receipt (optional)"
                    className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-2 text-xs font-mono"
                  />
                  <label className="inline-flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyCreditBalance}
                      onChange={(e) => setApplyCreditBalance(e.target.checked)}
                    />
                    <span>Apply account credit balance automatically</span>
                  </label>
                </div>
              </div>

              {/* Live Server Proration Breakdown */}
              <div className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0F172A]">
                      Quote Preview ({targetPlanCode.toUpperCase()} · {billingCycle})
                    </span>
                    {quoteLoading && (
                      <span className="text-[10.5px] text-[#64748B]">Calculating...</span>
                    )}
                  </div>

                  {quote ? (
                    <div className="space-y-1 text-[11px]">
                      {quote.lines.map((line, idx) => (
                        <div
                          key={`${line.item_code}-${idx}`}
                          className="flex items-center justify-between gap-2 text-[#334155]"
                        >
                          <span className="truncate">{line.description}</span>
                          <span
                            className={`font-mono tabular-nums font-semibold ${
                              line.amount_minor < 0 ? 'text-[#0F5132]' : 'text-[#0F172A]'
                            }`}
                          >
                            {formatMinorKes(line.amount_minor, quote.currency)}
                          </span>
                        </div>
                      ))}
                      <div className="pt-2 border-t border-[#E2E8F0] flex items-center justify-between text-xs font-semibold text-[#0F172A]">
                        <span>
                          Total Due Today
                          {quote.tax_policy.applicable
                            ? ` (incl. ${(quote.tax_policy.rate_bps / 100).toFixed(0)}% ${quote.tax_policy.tax_ty_cd})`
                            : ' (Tax Exempt Rule)'}
                        </span>
                        <span className="font-mono text-sm text-[#0F5132] tabular-nums">
                          {formatMinorKes(quote.total_due_minor, quote.currency)}
                        </span>
                      </div>
                      {quote.proration.is_prorated && (
                        <p className="text-[10.5px] text-[#64748B]">
                          Mid-cycle proration factor:{' '}
                          {(quote.proration.proration_factor_bps / 100).toFixed(2)}% remaining ·
                          Unused credit {formatMinorKes(quote.proration.unused_credit_minor)}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#64748B]">
                      Select a plan and billing cycle to compute exact proration and DB tax.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {workerEnt && workerEnt.plan_code === targetPlanCode && targetPlanCode !== 'free' && (
                    <button
                      type="button"
                      disabled={busyAction !== null || !isOnline}
                      onClick={() => void handleAdjustSeatsOnly()}
                      className="px-3 py-2 rounded-[6px] border border-[#0F5132] text-[#0F5132] hover:bg-[#ECFDF5] font-semibold text-xs disabled:opacity-50"
                    >
                      {busyAction === 'seats' ? 'Updating...' : 'Apply Seat Proration'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAction !== null || !isOnline}
                    onClick={() => void handleCheckoutSubscription()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold text-xs disabled:opacity-50"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    {busyAction === 'subscribe'
                      ? 'Processing...'
                      : quote?.is_downgrade
                        ? 'Downgrade Non-Destructively'
                        : quote?.is_upgrade
                          ? 'Upgrade With Proration'
                          : 'Confirm Subscription'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'addons' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {addonsCatalog.map((addon) => {
            const activeQty = activeAddonsByCode.get(addon.addon_code) || 0;
            const isActive = activeQty > 0;
            const priceMinor =
              billingCycle === 'annual' ? addon.annual_price_minor : addon.monthly_price_minor;
            const selectedQty = selectedAddons[addon.addon_code] ?? Math.max(1, activeQty);

            return (
              <div
                key={addon.addon_code}
                className={`rounded-[8px] border p-3.5 flex flex-col justify-between gap-3 ${
                  isActive
                    ? 'border-[#0F5132] bg-[#ECFDF5]/40'
                    : 'border-[#E2E8F0] bg-[#FFFFFF]'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0F172A]">{addon.name}</span>
                    {isActive && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#0F5132] text-white text-[10px] font-semibold">
                        <CheckCircle2 className="w-3 h-3" />
                        Active ({activeQty}x)
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#64748B]">{addon.description}</p>
                  <p className="font-mono font-semibold text-[#0F5132] tabular-nums">
                    {formatMinorKes(priceMinor)}/{billingCycle === 'annual' ? 'yr' : 'mo'}
                    {addon.billing_unit === 'per_unit' ? ' per pack' : ''}
                  </p>
                </div>

                {!isStoreApp && (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F1F5F9]">
                    {addon.billing_unit === 'per_unit' ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedAddons((prev) => ({
                              ...prev,
                              [addon.addon_code]: Math.max(1, selectedQty - 1),
                            }))
                          }
                          className="p-1 rounded-[4px] border border-[#E2E8F0]"
                          aria-label={`Decrease ${addon.name}`}
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="font-mono font-semibold w-5 text-center">
                          {selectedQty}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedAddons((prev) => ({
                              ...prev,
                              [addon.addon_code]: selectedQty + 1,
                            }))
                          }
                          className="p-1 rounded-[4px] border border-[#E2E8F0]"
                          aria-label={`Increase ${addon.name}`}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <span className="text-[10.5px] font-mono text-[#64748B]">
                        {addon.addon_code}
                      </span>
                    )}

                    <div className="flex items-center gap-1.5">
                      {isActive && (
                        <button
                          type="button"
                          disabled={busyAction !== null || !isOnline}
                          onClick={() => void handleToggleAddon(addon, 'cancel')}
                          className="px-2.5 py-1.5 rounded-[6px] border border-[#FECACA] text-[#DC2626] font-semibold"
                        >
                          Remove
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyAction !== null || !isOnline}
                        onClick={() => void handleToggleAddon(addon, 'activate')}
                        className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold disabled:opacity-50"
                      >
                        {busyAction === `addon:${addon.addon_code}`
                          ? 'Saving...'
                          : isActive
                            ? 'Update'
                            : 'Activate'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {subTab === 'invoices' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5 space-y-2.5">
            <p className="font-semibold text-[#0F172A]">
              Subscription Invoices &amp; Refunds ({invoices.length})
            </p>
            {invoices.length === 0 ? (
              <p className="text-[11px] text-[#64748B]">No subscription invoices recorded yet.</p>
            ) : (
              <div className="divide-y divide-[#F1F5F9] max-h-72 overflow-y-auto">
                {invoices.map((inv) => {
                  const lines = invoiceLines.filter((l) => l.invoice_id === inv.id);
                  return (
                    <div key={inv.id} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#0F172A]">
                          {inv.invoice_no} · {inv.plan_code.toUpperCase()} ({inv.invoice_type})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-[4px] text-[10px] font-semibold uppercase ${
                            inv.status === 'PAID'
                              ? 'bg-[#ECFDF5] text-[#0F5132]'
                              : inv.status === 'REFUNDED' || inv.status === 'PARTIALLY_REFUNDED'
                                ? 'bg-[#FFFBEB] text-[#B45309]'
                                : 'bg-[#F1F5F9] text-[#475569]'
                          }`}
                        >
                          {inv.status}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[#475569] font-mono tabular-nums">
                        <span>
                          {inv.created_at.slice(0, 10)} · {inv.payment_method}
                          {inv.discount_code ? ` · ${inv.discount_code}` : ''}
                        </span>
                        <span className="font-semibold text-[#0F172A]">
                          {formatMinorKes(inv.total_minor, inv.currency)}
                          {inv.refunded_minor > 0
                            ? ` (Refunded ${formatMinorKes(inv.refunded_minor)})`
                            : ''}
                        </span>
                      </div>
                      {lines.length > 0 && (
                        <p className="text-[10.5px] text-[#64748B]">
                          {lines.map((l) => `${l.description}: ${formatMinorKes(l.amount_minor)}`).join(' · ')}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {refunds.length > 0 && (
              <div className="pt-2 border-t border-[#E2E8F0] space-y-1">
                <p className="text-[11px] font-semibold text-[#64748B]">Refund Ledger</p>
                {refunds.map((ref) => (
                  <div
                    key={ref.id}
                    className="flex items-center justify-between text-[11px] text-[#334155] font-mono"
                  >
                    <span>
                      {ref.created_at.slice(0, 10)} · {ref.reason}
                    </span>
                    <span className="text-[#DC2626] font-semibold">
                      -{formatMinorKes(ref.amount_minor)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5 space-y-2.5">
            <p className="font-semibold text-[#0F172A]">
              Full Subscription Lifecycle History ({history.length})
            </p>
            {history.length === 0 ? (
              <p className="text-[11px] text-[#64748B]">No lifecycle events recorded yet.</p>
            ) : (
              <div className="divide-y divide-[#F1F5F9] max-h-72 overflow-y-auto">
                {history.map((evt) => (
                  <div key={evt.id} className="py-2 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#0F172A]">
                        {evt.event_type.replace(/_/g, ' ')}{' '}
                        <span className="font-mono text-[10.5px] text-[#0F5132]">
                          {evt.previous_plan_code ? `${evt.previous_plan_code} -> ` : ''}
                          {evt.plan_code}
                        </span>
                      </p>
                      <p className="text-[10.5px] text-[#64748B]">
                        {evt.reason || `${evt.status_before || '—'} -> ${evt.status_after || '—'}`}
                      </p>
                    </div>
                    <div className="text-right font-mono text-[10.5px] shrink-0">
                      {evt.delta_minor !== 0 && (
                        <p className="font-semibold text-[#0F172A] tabular-nums">
                          {formatMinorKes(evt.delta_minor)}
                        </p>
                      )}
                      <p className="text-[#64748B]">{evt.created_at.slice(0, 10)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'admin' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          {/* Dynamic Plan Pricing & Vertical Cap Editor */}
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5 space-y-3">
            <p className="font-semibold text-[#0F172A]">
              Effective-Dated Plan Pricing (Minor Units / Cents)
            </p>
            <div className="grid grid-cols-2 gap-2">
              <MazeSelect
                value={adminPlanCode}
                onChange={(e) => setAdminPlanCode(e.target.value)}
                aria-label="Admin select plan to edit"
                className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 font-semibold"
              >
                {plans.map((p) => (
                  <option key={p.plan_code} value={p.plan_code}>
                    {p.label} ({p.plan_code})
                  </option>
                ))}
              </MazeSelect>
              <input
                type="number"
                value={adminSkuCap}
                onChange={(e) => setAdminSkuCap(e.target.value)}
                placeholder={`SKU cap for ${businessType}`}
                className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5 font-mono"
              />
              <label className="space-y-1">
                <span className="text-[10.5px] text-[#64748B]">Monthly Price (minor)</span>
                <input
                  type="number"
                  value={adminMonthlyMinor}
                  onChange={(e) => setAdminMonthlyMinor(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10.5px] text-[#64748B]">Annual Price (minor)</span>
                <input
                  type="number"
                  value={adminAnnualMinor}
                  onChange={(e) => setAdminAnnualMinor(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10.5px] text-[#64748B]">Per Branch / mo (minor)</span>
                <input
                  type="number"
                  value={adminBranchMonthlyMinor}
                  onChange={(e) => setAdminBranchMonthlyMinor(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10.5px] text-[#64748B]">Per Terminal / mo (minor)</span>
                <input
                  type="number"
                  value={adminTermMonthlyMinor}
                  onChange={(e) => setAdminTermMonthlyMinor(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5 font-mono"
                />
              </label>
              <label className="space-y-1 col-span-2">
                <span className="text-[10.5px] text-[#64748B]">Per Employee / mo (minor)</span>
                <input
                  type="number"
                  value={adminEmpMonthlyMinor}
                  onChange={(e) => setAdminEmpMonthlyMinor(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5 font-mono"
                />
              </label>
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleAdminSavePlan()}
              className="px-3.5 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
            >
              Save Effective-Dated Plan
            </button>
          </div>

          {/* Admin Policy, Discounts, Suspension & Refunds */}
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#F1F5F9]">
              <div>
                <p className="font-semibold text-[#0F172A]">Subscription Tax Rule (DB Driven)</p>
                <p className="text-[10.5px] text-[#64748B]">
                  {taxPolicy?.tax_ty_cd || 'A'} ·{' '}
                  {((taxPolicy?.rate_bps || 0) / 100).toFixed(0)}% ·{' '}
                  {taxPolicy?.verification_status || 'NEEDS_VERIFICATION'}
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleAdminToggleTax(!adminTaxApplicable)}
                className={`px-3 py-1.5 rounded-[6px] font-semibold ${
                  adminTaxApplicable
                    ? 'bg-[#0F5132] text-white'
                    : 'border border-[#E2E8F0] text-[#334155]'
                }`}
              >
                {adminTaxApplicable ? 'VAT Applicable (Click to Exempt)' : 'Tax Exempt (Enable VAT)'}
              </button>
            </div>

            <div className="space-y-1.5">
              <p className="font-semibold text-[#0F172A]">Create Promo Discount Code</p>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  value={adminDiscountCode}
                  onChange={(e) => setAdminDiscountCode(e.target.value.toUpperCase())}
                  placeholder="CODE20"
                  className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5 font-mono"
                />
                <input
                  type="number"
                  value={adminDiscountBps}
                  onChange={(e) => setAdminDiscountBps(e.target.value)}
                  placeholder="bps (2000=20%)"
                  className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5 font-mono"
                />
                <button
                  type="button"
                  disabled={busyAction !== null || !adminDiscountCode.trim()}
                  onClick={() => void handleAdminCreateDiscount()}
                  className="px-2.5 py-1.5 rounded-[6px] bg-[#0F172A] text-white font-semibold disabled:opacity-50"
                >
                  Save Promo
                </button>
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-[#F1F5F9]">
              <p className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-[#B45309]" />
                Grace / Suspend / Refund Controls
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={adminActionReason}
                  onChange={(e) => setAdminActionReason(e.target.value)}
                  placeholder="Grace / suspension reason..."
                  className="flex-1 rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5"
                />
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleAdminLifecycleAction('grace')}
                  className="px-2.5 py-1.5 rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] font-semibold"
                >
                  Enter Grace
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleAdminLifecycleAction('suspend')}
                  className="px-2.5 py-1.5 rounded-[6px] bg-[#DC2626] text-white font-semibold"
                >
                  Suspend
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <MazeSelect
                  value={adminRefundInvoiceId}
                  onChange={(e) => setAdminRefundInvoiceId(e.target.value)}
                  aria-label="Invoice to refund"
                  className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1.5 font-mono"
                >
                  <option value="">Select invoice...</option>
                  {invoices
                    .filter((i) => i.total_minor > i.refunded_minor)
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.invoice_no} ({formatMinorKes(i.total_minor - i.refunded_minor)})
                      </option>
                    ))}
                </MazeSelect>
                <input
                  type="number"
                  value={adminRefundMinor}
                  onChange={(e) => setAdminRefundMinor(e.target.value)}
                  placeholder="Refund minor cents"
                  className="rounded-[6px] border border-[#E2E8F0] px-2 py-1.5 font-mono"
                />
                <button
                  type="button"
                  disabled={busyAction !== null || !adminRefundInvoiceId}
                  onClick={() => void handleAdminRefund()}
                  className="px-2.5 py-1.5 rounded-[6px] border border-[#FECACA] text-[#DC2626] font-semibold disabled:opacity-50"
                >
                  Issue Refund
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
