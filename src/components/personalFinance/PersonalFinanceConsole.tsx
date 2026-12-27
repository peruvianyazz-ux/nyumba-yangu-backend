import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Landmark,
  Layers,
  PiggyBank,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Sparkles,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { PersonalFinanceWorkerClient } from '../../personalFinance/client.ts';
import {
  categoriseTransaction,
  kesToMinorInt,
  minorIntToKes,
  PERSONAL_FINANCE_EXPENSE_CATEGORIES,
  PERSONAL_FINANCE_INCOME_CATEGORIES,
} from '../../shared/personalFinance/engine.ts';
import type {
  BillCadence,
  CategoryRuleMatchType,
  DebtType,
  HouseholdRole,
  PersonalFinanceInsightsResult,
  PersonalFinanceRuleKey,
  PersonalFinanceWorkspaceSnapshot,
  PersonalTransactionKind,
  WalletType,
} from '../../shared/personalFinance/types.ts';
import type { HouseholdData, SessionInfo } from '../../shared/types.ts';
import {
  contributeSavingsGoal,
  createPersonalHousehold,
  fetchPersonalFinanceWorkspace,
  payDebtAccount,
  payRecurringBill,
  recordPersonalTransaction,
  upsertCategoryRule,
  upsertDebtAccount,
  upsertEffectiveFinanceRule,
  upsertHouseholdMember,
  upsertPersonalWallet,
  upsertRecurringBill,
  upsertSavingsGoal,
  upsertSharedBudget,
} from '../../lib/personalFinanceApi.ts';
import {
  exportPersonalFinanceExcel,
  exportPersonalFinancePdf,
} from '../../lib/personalFinanceExports.ts';

type PfSubTab =
  | 'overview'
  | 'wallets'
  | 'budgets'
  | 'bills'
  | 'goals_debts'
  | 'inflation_rules';

interface Props {
  session: SessionInfo;
  householdData: HouseholdData;
  onNotify: (msg: string) => void;
}

const SUB_TABS: Array<{ id: PfSubTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'wallets', label: 'Wallets & Cashflow' },
  { id: 'budgets', label: 'Budgets & Household' },
  { id: 'bills', label: 'Bills & Reminders' },
  { id: 'goals_debts', label: 'Goals & Debts' },
  { id: 'inflation_rules', label: 'Inflation & Rules' },
];

const WALLET_LABELS: Record<WalletType, string> = {
  cash: 'Cash',
  mpesa: 'M-Pesa',
  bank: 'Bank',
  sacco: 'SACCO',
};

const DEBT_TYPE_LABELS: Record<DebtType, string> = {
  loan: 'Bank / Personal Loan',
  sacco: 'SACCO Loan',
  mobile_loan: 'Mobile Loan',
  credit_card: 'Credit Card',
  chama: 'Chama Loan',
  informal: 'Informal Debt',
};

function fmtMoney(minor: number, currency = 'KES'): string {
  const val = minorIntToKes(minor);
  return `${currency} ${val.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function currentYm(): string {
  return new Date().toISOString().slice(0, 7);
}

function walletIcon(type: WalletType) {
  if (type === 'mpesa') return <Smartphone className="w-4 h-4 text-emerald-700 shrink-0" />;
  if (type === 'bank') return <Building2 className="w-4 h-4 text-slate-700 shrink-0" />;
  if (type === 'sacco') return <Landmark className="w-4 h-4 text-amber-700 shrink-0" />;
  return <Wallet className="w-4 h-4 text-slate-700 shrink-0" />;
}

export const PersonalFinanceConsole: React.FC<Props> = ({
  session,
  householdData,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<PfSubTab>('overview');
  const [selectedHouseholdId, setSelectedHouseholdId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<PersonalFinanceWorkspaceSnapshot | null>(null);
  const [insights, setInsights] = useState<PersonalFinanceInsightsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [computing, setComputing] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Worker client for heavy math (Monte Carlo overrun, forecast, anomaly, inflation, debt sims)
  const workerRef = useRef<PersonalFinanceWorkerClient | null>(null);

  // Household creation / member state
  const [showNewHousehold, setShowNewHousehold] = useState(false);
  const [newHouseholdName, setNewHouseholdName] = useState('');
  const [memberUsername, setMemberUsername] = useState('');
  const [memberRole, setMemberRole] = useState<HouseholdRole>('contributor');

  // Add wallet state
  const [walletName, setWalletName] = useState('');
  const [walletType, setWalletType] = useState<WalletType>('mpesa');
  const [walletProvider, setWalletProvider] = useState('');
  const [walletRef, setWalletRef] = useState('');
  const [walletOpeningKes, setWalletOpeningKes] = useState('');

  // Record transaction state
  const [txKind, setTxKind] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [txWalletId, setTxWalletId] = useState('');
  const [txDestWalletId, setTxDestWalletId] = useState('');
  const [txAmountKes, setTxAmountKes] = useState('');
  const [txDate, setTxDate] = useState(todayIso);
  const [txMerchant, setTxMerchant] = useState('');
  const [txCategory, setTxCategory] = useState('Auto');
  const [txItemName, setTxItemName] = useState('');
  const [txQty, setTxQty] = useState('1');
  const [txUnit, setTxUnit] = useState('');
  const [txNotes, setTxNotes] = useState('');
  const [txLearnRule, setTxLearnRule] = useState(true);

  // Ledger filters
  const [txSearch, setTxSearch] = useState('');
  const [txKindFilter, setTxKindFilter] = useState<'all' | PersonalTransactionKind>('all');

  // Shared budget state
  const [budgetPeriodYm, setBudgetPeriodYm] = useState(currentYm);
  const [budgetCategory, setBudgetCategory] = useState<string>(PERSONAL_FINANCE_EXPENSE_CATEGORIES[0]);
  const [budgetLimitKes, setBudgetLimitKes] = useState('');
  const [budgetThresholdPct, setBudgetThresholdPct] = useState('80');
  const [budgetNotes, setBudgetNotes] = useState('');

  // Recurring bill state
  const [billTitle, setBillTitle] = useState('');
  const [billKind, setBillKind] = useState<'bill' | 'subscription' | 'income'>('bill');
  const [billCategory, setBillCategory] = useState<string>('Utilities & Airtime');
  const [billMerchant, setBillMerchant] = useState('');
  const [billAmountKes, setBillAmountKes] = useState('');
  const [billCadence, setBillCadence] = useState<BillCadence>('MONTHLY');
  const [billDueDate, setBillDueDate] = useState(todayIso);
  const [billReminderDays, setBillReminderDays] = useState('3');
  const [billWalletId, setBillWalletId] = useState('');
  const [payingBillId, setPayingBillId] = useState<string | null>(null);
  const [payBillWalletId, setPayBillWalletId] = useState('');

  // Savings goal state
  const [goalTitle, setGoalTitle] = useState('');
  const [goalTargetKes, setGoalTargetKes] = useState('');
  const [goalMonthlyKes, setGoalMonthlyKes] = useState('');
  const [goalTargetDate, setGoalTargetDate] = useState('');
  const [contribGoalId, setContribGoalId] = useState('');
  const [contribWalletId, setContribWalletId] = useState('');
  const [contribAmountKes, setContribAmountKes] = useState('');
  const [contribDirection, setContribDirection] = useState<'CONTRIBUTE' | 'WITHDRAW'>('CONTRIBUTE');

  // Debt state
  const [debtLender, setDebtLender] = useState('');
  const [debtTitle, setDebtTitle] = useState('');
  const [debtType, setDebtType] = useState<DebtType>('mobile_loan');
  const [debtPrincipalKes, setDebtPrincipalKes] = useState('');
  const [debtAprPct, setDebtAprPct] = useState('14');
  const [debtMinPayKes, setDebtMinPayKes] = useState('');
  const [debtDueDay, setDebtDueDay] = useState('5');
  const [payDebtId, setPayDebtId] = useState('');
  const [payDebtWalletId, setPayDebtWalletId] = useState('');
  const [payDebtAmountKes, setPayDebtAmountKes] = useState('');
  const [extraDebtMonthlyKes, setExtraDebtMonthlyKes] = useState('0');
  const [payoffStrategyView, setPayoffStrategyView] = useState<'avalanche' | 'snowball'>('avalanche');

  // Categorisation rules state
  const [rulePattern, setRulePattern] = useState('');
  const [ruleMatchType, setRuleMatchType] = useState<CategoryRuleMatchType>('contains');
  const [ruleKind, setRuleKind] = useState<'expense' | 'income' | 'any'>('expense');
  const [ruleCategory, setRuleCategory] = useState<string>(PERSONAL_FINANCE_EXPENSE_CATEGORIES[0]);

  // Effective-dated policy rule state
  const [effRuleKey, setEffRuleKey] = useState<PersonalFinanceRuleKey>('ANOMALY_Z_THRESHOLD_BPS');
  const [effRuleValue, setEffRuleValue] = useState('20000');
  const [effRuleFrom, setEffRuleFrom] = useState(todayIso);
  const [effRuleStatus, setEffRuleStatus] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>('VERIFIED');
  const [effRuleNotes, setEffRuleNotes] = useState('');

  const pfSession = useMemo(
    () => ({
      token: session.token,
      uid: session.uid,
      username: session.username,
    }),
    [session.token, session.uid, session.username]
  );

  const reloadWorkspace = useCallback(
    async (hhId?: string | null) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetchPersonalFinanceWorkspace(pfSession, hhId ?? selectedHouseholdId);
        setSnapshot(res.snapshot);
        setSelectedHouseholdId(res.snapshot.household.id);
        const firstWalletId = res.snapshot.wallets[0]?.id || '';
        const secondWalletId = res.snapshot.wallets[1]?.id || firstWalletId;
        setTxWalletId((cur) =>
          cur && res.snapshot.wallets.some((w) => w.id === cur) ? cur : firstWalletId
        );
        setTxDestWalletId((cur) =>
          cur && res.snapshot.wallets.some((w) => w.id === cur) ? cur : secondWalletId
        );
        setBillWalletId((cur) =>
          cur && res.snapshot.wallets.some((w) => w.id === cur) ? cur : firstWalletId
        );
        setPayBillWalletId((cur) =>
          cur && res.snapshot.wallets.some((w) => w.id === cur) ? cur : firstWalletId
        );
        setContribWalletId((cur) =>
          cur && res.snapshot.wallets.some((w) => w.id === cur) ? cur : firstWalletId
        );
        setPayDebtWalletId((cur) =>
          cur && res.snapshot.wallets.some((w) => w.id === cur) ? cur : firstWalletId
        );
        if (res.snapshot.goals.length > 0) {
          setContribGoalId((cur) =>
            cur && res.snapshot.goals.some((g) => g.id === cur) ? cur : res.snapshot.goals[0].id
          );
        }
        const activeDebts = res.snapshot.debts.filter((d) => d.status === 'ACTIVE');
        if (activeDebts.length > 0) {
          setPayDebtId((cur) =>
            cur && activeDebts.some((d) => d.id === cur) ? cur : activeDebts[0].id
          );
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load personal finance workspace');
      } finally {
        setLoading(false);
      }
    },
    [pfSession, selectedHouseholdId]
  );

  useEffect(() => {
    void reloadWorkspace(null);
  }, [session.uid]);

  useEffect(() => {
    const client = new PersonalFinanceWorkerClient();
    workerRef.current = client;
    return () => {
      client.dispose();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!snapshot || !workerRef.current) return;
    let cancelled = false;
    setComputing(true);
    const extraMinor = kesToMinorInt(Number(extraDebtMonthlyKes || 0));
    workerRef.current
      .compute({
        household_id: snapshot.household.id,
        as_of_date: todayIso(),
        transactions: snapshot.transactions,
        purchases: householdData.purchases || [],
        subscriptions: householdData.subscriptions || [],
        bills: snapshot.bills,
        budgets: snapshot.budgets,
        debts: snapshot.debts,
        effective_rules: snapshot.effective_rules,
        extra_debt_monthly_minor: Math.max(0, extraMinor),
        monte_carlo_trials: 800,
      })
      .then((res) => {
        if (!cancelled) {
          setInsights(res);
          setComputing(false);
        }
      })
      .catch(() => {
        if (!cancelled) setComputing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [snapshot, householdData.purchases, householdData.subscriptions, extraDebtMonthlyKes]);

  const myRole: HouseholdRole = snapshot?.household.my_role || 'owner';
  const canContribute = myRole !== 'viewer';
  const canEditBudgetsAndBills =
    myRole === 'owner' || myRole === 'admin' || myRole === 'editor';
  const canManageMembersAndRules = myRole === 'owner' || myRole === 'admin';
  const currency = snapshot?.household.currency || 'KES';

  // Live categorisation preview for transaction entry
  const liveGuess = useMemo(() => {
    if (!snapshot || txKind === 'transfer') return null;
    return categoriseTransaction({
      merchant_or_source: txMerchant,
      item_name: txItemName,
      notes: txNotes,
      kind: txKind,
      rules: snapshot.rules,
    });
  }, [snapshot, txKind, txMerchant, txItemName, txNotes]);

  const totalLiquidMinor = useMemo(
    () => (snapshot?.wallets || []).reduce((s, w) => s + w.current_balance_minor, 0),
    [snapshot]
  );
  const totalGoalsMinor = useMemo(
    () => (snapshot?.goals || []).reduce((s, g) => s + g.current_minor, 0),
    [snapshot]
  );
  const totalDebtMinor = useMemo(
    () =>
      (snapshot?.debts || [])
        .filter((d) => d.status === 'ACTIVE')
        .reduce((s, d) => s + d.balance_minor, 0),
    [snapshot]
  );
  const netWorthMinor = totalLiquidMinor + totalGoalsMinor - totalDebtMinor;

  const filteredTransactions = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return (snapshot?.transactions || []).filter((t) => {
      if (txKindFilter !== 'all' && t.kind !== txKindFilter) return false;
      if (!q) return true;
      return (
        t.merchant_or_source.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        (t.item_name || '').toLowerCase().includes(q) ||
        (t.notes || '').toLowerCase().includes(q)
      );
    });
  }, [snapshot, txSearch, txKindFilter]);

  const walletMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of snapshot?.wallets || []) m.set(w.id, w.name);
    return m;
  }, [snapshot]);

  const runMutation = async (fn: () => Promise<void>, successMsg: string) => {
    setBusyAction(true);
    setErrorMsg(null);
    try {
      await fn();
      await reloadWorkspace(snapshot?.household.id);
      onNotify(successMsg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateHousehold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHouseholdName.trim()) return;
    setBusyAction(true);
    try {
      const hh = await createPersonalHousehold(pfSession, newHouseholdName.trim());
      setNewHouseholdName('');
      setShowNewHousehold(false);
      await reloadWorkspace(hh.id);
      onNotify(`Household "${hh.name}" created`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create household');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAddWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || !walletName.trim()) return;
    await runMutation(async () => {
      await upsertPersonalWallet(pfSession, {
        household_id: snapshot.household.id,
        name: walletName.trim(),
        wallet_type: walletType,
        provider_name: walletProvider.trim() || undefined,
        account_ref: walletRef.trim() || undefined,
        opening_balance_minor: kesToMinorInt(Number(walletOpeningKes || 0)),
      });
      setWalletName('');
      setWalletProvider('');
      setWalletRef('');
      setWalletOpeningKes('');
    }, 'Wallet added with balanced opening journal');
  };

  const handleRecordTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || !txWalletId) return;
    const amountMinor = kesToMinorInt(Number(txAmountKes || 0));
    if (amountMinor <= 0) {
      setErrorMsg('Enter an amount greater than 0.');
      return;
    }
    if (txKind === 'transfer' && (!txDestWalletId || txDestWalletId === txWalletId)) {
      setErrorMsg('Select a different destination wallet for transfer.');
      return;
    }
    const qtyNum = Number(txQty || 1);
    const validQty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
    await runMutation(async () => {
      await recordPersonalTransaction(pfSession, {
        household_id: snapshot.household.id,
        kind: txKind,
        wallet_id: txWalletId,
        counterparty_wallet_id: txKind === 'transfer' ? txDestWalletId : null,
        amount_minor: amountMinor,
        tx_date: txDate || todayIso(),
        category: txKind === 'transfer' ? 'Wallet Transfer' : txCategory,
        merchant_or_source: txMerchant.trim() || (txKind === 'transfer' ? 'Internal Transfer' : 'Manual Entry'),
        item_name: txItemName.trim() || null,
        quantity: validQty,
        unit_of_measure: txUnit.trim() || null,
        unit_price_minor: txItemName.trim() ? Math.round(amountMinor / validQty) : null,
        notes: txNotes.trim() || null,
        learn_rule: txLearnRule,
      });
      setTxAmountKes('');
      setTxMerchant('');
      setTxItemName('');
      setTxQty('1');
      setTxUnit('');
      setTxNotes('');
      setTxCategory('Auto');
    }, 'Transaction posted to ledger');
  };

  const handleUpsertBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot) return;
    const limitMinor = kesToMinorInt(Number(budgetLimitKes || 0));
    if (limitMinor <= 0) {
      setErrorMsg('Budget limit must be greater than 0.');
      return;
    }
    await runMutation(async () => {
      await upsertSharedBudget(pfSession, {
        household_id: snapshot.household.id,
        category: budgetCategory,
        period_ym: budgetPeriodYm,
        limit_minor: limitMinor,
        alert_threshold_bps: Math.max(1000, Math.min(10000, Math.round(Number(budgetThresholdPct || 80) * 100))),
        notes: budgetNotes.trim() || undefined,
      });
      setBudgetLimitKes('');
      setBudgetNotes('');
    }, `Budget saved for ${budgetCategory}`);
  };

  const handleUpsertMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || !memberUsername.trim()) return;
    await runMutation(async () => {
      await upsertHouseholdMember(pfSession, {
        household_id: snapshot.household.id,
        username: memberUsername.trim(),
        role: memberRole,
        active: true,
      });
      setMemberUsername('');
    }, 'Household member role updated');
  };

  const handleAddBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || !billTitle.trim()) return;
    const amountMinor = kesToMinorInt(Number(billAmountKes || 0));
    if (amountMinor <= 0) {
      setErrorMsg('Bill amount must be positive.');
      return;
    }
    await runMutation(async () => {
      await upsertRecurringBill(pfSession, {
        household_id: snapshot.household.id,
        title: billTitle.trim(),
        kind: billKind,
        category: billCategory,
        merchant_or_source: billMerchant.trim() || billTitle.trim(),
        amount_minor: amountMinor,
        cadence: billCadence,
        next_due_date: billDueDate || todayIso(),
        reminder_days_before: Math.max(0, Math.min(30, Number(billReminderDays || 3))),
        wallet_id: billWalletId || null,
      });
      setBillTitle('');
      setBillMerchant('');
      setBillAmountKes('');
    }, 'Recurring bill schedule saved');
  };

  const handleTrackDetectedRecurring = async (item: NonNullable<PersonalFinanceInsightsResult['detected_recurring']>[number]) => {
    if (!snapshot || !canEditBudgetsAndBills) return;
    await runMutation(async () => {
      await upsertRecurringBill(pfSession, {
        household_id: snapshot.household.id,
        title: item.merchant_or_source,
        kind: 'bill',
        category: item.category,
        merchant_or_source: item.merchant_or_source,
        amount_minor: item.avg_amount_minor,
        cadence: item.cadence,
        next_due_date: item.next_expected_date,
        reminder_days_before: 3,
        wallet_id: snapshot.wallets[0]?.id || null,
        detected_from_history: true,
      });
    }, `Added "${item.merchant_or_source}" to recurring bills`);
  };

  const handlePayBill = async (billId: string) => {
    if (!snapshot || !payBillWalletId) return;
    await runMutation(async () => {
      await payRecurringBill(pfSession, {
        bill_id: billId,
        household_id: snapshot.household.id,
        wallet_id: payBillWalletId,
        tx_date: todayIso(),
      });
      setPayingBillId(null);
    }, 'Bill payment posted and next due date advanced');
  };

  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || !goalTitle.trim()) return;
    const targetMinor = kesToMinorInt(Number(goalTargetKes || 0));
    if (targetMinor <= 0) {
      setErrorMsg('Savings goal target must be positive.');
      return;
    }
    await runMutation(async () => {
      await upsertSavingsGoal(pfSession, {
        household_id: snapshot.household.id,
        title: goalTitle.trim(),
        target_minor: targetMinor,
        monthly_target_minor: kesToMinorInt(Number(goalMonthlyKes || 0)),
        target_date: goalTargetDate || null,
        linked_wallet_id: snapshot.wallets[0]?.id || null,
      });
      setGoalTitle('');
      setGoalTargetKes('');
      setGoalMonthlyKes('');
      setGoalTargetDate('');
    }, 'Savings goal created');
  };

  const handleGoalContribute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || !contribGoalId || !contribWalletId) return;
    const amountMinor = kesToMinorInt(Number(contribAmountKes || 0));
    if (amountMinor <= 0) {
      setErrorMsg('Contribution amount must be positive.');
      return;
    }
    await runMutation(async () => {
      await contributeSavingsGoal(pfSession, {
        goal_id: contribGoalId,
        household_id: snapshot.household.id,
        wallet_id: contribWalletId,
        amount_minor: amountMinor,
        direction: contribDirection,
        tx_date: todayIso(),
      });
      setContribAmountKes('');
    }, contribDirection === 'CONTRIBUTE' ? 'Goal contribution posted' : 'Goal withdrawal posted');
  };

  const handleAddDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || !debtTitle.trim() || !debtLender.trim()) return;
    const principalMinor = kesToMinorInt(Number(debtPrincipalKes || 0));
    const minPayMinor = kesToMinorInt(Number(debtMinPayKes || 0));
    if (principalMinor <= 0) {
      setErrorMsg('Debt balance must be positive.');
      return;
    }
    await runMutation(async () => {
      await upsertDebtAccount(pfSession, {
        household_id: snapshot.household.id,
        lender: debtLender.trim(),
        title: debtTitle.trim(),
        debt_type: debtType,
        principal_minor: principalMinor,
        balance_minor: principalMinor,
        apr_bps: Math.max(0, Math.round(Number(debtAprPct || 0) * 100)),
        min_payment_minor: Math.max(100, minPayMinor),
        due_day_of_month: Math.max(1, Math.min(28, Number(debtDueDay || 5))),
      });
      setDebtLender('');
      setDebtTitle('');
      setDebtPrincipalKes('');
      setDebtMinPayKes('');
    }, 'Debt account added');
  };

  const handlePayDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || !payDebtId || !payDebtWalletId) return;
    const amountMinor = kesToMinorInt(Number(payDebtAmountKes || 0));
    if (amountMinor <= 0) {
      setErrorMsg('Debt payment amount must be positive.');
      return;
    }
    await runMutation(async () => {
      await payDebtAccount(pfSession, {
        debt_id: payDebtId,
        household_id: snapshot.household.id,
        wallet_id: payDebtWalletId,
        amount_minor: amountMinor,
        tx_date: todayIso(),
      });
      setPayDebtAmountKes('');
    }, 'Debt payment split (principal + interest) posted');
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || !rulePattern.trim()) return;
    await runMutation(async () => {
      await upsertCategoryRule(pfSession, {
        household_id: snapshot.household.id,
        pattern: rulePattern.trim(),
        match_type: ruleMatchType,
        tx_kind: ruleKind,
        category: ruleCategory,
        priority: 130,
      });
      setRulePattern('');
    }, 'Categorisation rule saved');
  };

  const handleSaveEffectiveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot) return;
    const unitMap: Record<PersonalFinanceRuleKey, string> = {
      ANOMALY_Z_THRESHOLD_BPS: 'bps',
      ANOMALY_MIN_HISTORY_COUNT: 'count',
      RECURRING_AMOUNT_TOLERANCE_BPS: 'bps',
      FORECAST_LOOKBACK_DAYS: 'days',
      BUDGET_ALERT_DEFAULT_BPS: 'bps',
      INFLATION_MIN_SPAN_DAYS: 'days',
    };
    await runMutation(async () => {
      await upsertEffectiveFinanceRule(pfSession, {
        household_id: snapshot.household.id,
        rule_key: effRuleKey,
        value_int: Math.max(1, Math.round(Number(effRuleValue || 1))),
        unit: unitMap[effRuleKey],
        effective_from: effRuleFrom || todayIso(),
        verification_status: effRuleStatus,
        notes: effRuleNotes.trim() || undefined,
      });
      setEffRuleNotes('');
    }, 'Effective-dated policy rule saved');
  };

  if (loading && !snapshot) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center space-y-2">
        <RefreshCw className="w-5 h-5 animate-spin text-slate-500 mx-auto" />
        <p className="text-sm font-medium text-slate-600">
          Loading personal finance ledger and forecast engine...
        </p>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="bg-white border border-red-200 rounded-lg p-6 space-y-3">
        <p className="text-sm font-semibold text-red-700">
          {errorMsg || 'Unable to load personal finance workspace.'}
        </p>
        <button
          type="button"
          onClick={() => void reloadWorkspace(null)}
          className="px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  const activeProjection =
    payoffStrategyView === 'avalanche' ? insights?.debt_avalanche : insights?.debt_snowball;

  return (
    <div className="space-y-4 pb-8">
      {/* Header Control Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-slate-900">
                Personal &amp; Household Finance
              </h1>
              <span className="text-xs font-medium text-slate-500">
                · Role: <strong className="text-slate-800 uppercase">{myRole}</strong>
                {computing ? ' · Computing forecast...' : ''}
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Manual-entry multi-wallet ledger, double-entry journals, shared household budgets, Monte Carlo overrun alerts &amp; personal inflation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <MazeSelect
              aria-label="Active household"
              value={snapshot.household.id}
              onChange={(e) => void reloadWorkspace(e.target.value)}
              className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-800"
            >
              {snapshot.households.map((hh) => (
                <option key={hh.id} value={hh.id}>
                  {hh.name} ({hh.my_role || 'owner'})
                </option>
              ))}
            </MazeSelect>

            <button
              type="button"
              onClick={() => setShowNewHousehold((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Household</span>
            </button>

            <button
              type="button"
              onClick={() => {
                exportPersonalFinancePdf({
                  snapshot,
                  insights,
                  username: session.username,
                });
                onNotify('Personal finance PDF exported');
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#E03A26]" />
              <span>Export PDF</span>
            </button>

            <button
              type="button"
              onClick={() => {
                exportPersonalFinanceExcel({
                  snapshot,
                  insights,
                  username: session.username,
                });
                onNotify('Personal finance Excel workbook exported');
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
        </div>

        {showNewHousehold && (
          <form
            onSubmit={handleCreateHousehold}
            className="pt-3 border-t border-slate-200 flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              value={newHouseholdName}
              onChange={(e) => setNewHouseholdName(e.target.value)}
              placeholder="Household name (e.g. Kamau Family Budget)"
              required
              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-900"
            />
            <button
              type="submit"
              disabled={busyAction}
              className="px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
            >
              Create
            </button>
          </form>
        )}

        {errorMsg && (
          <div className="px-3 py-2 rounded-md border border-red-200 bg-red-50 text-xs font-medium text-red-800 flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="font-semibold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {!canContribute && (
          <div className="px-3 py-2 rounded-md border border-amber-200 bg-amber-50 text-xs font-medium text-amber-900">
            You have <strong>viewer</strong> access on this household. Editing and recording transactions require contributor or higher role.
          </div>
        )}

        {/* Navigation Sub-Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-slate-100">
          {SUB_TABS.map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Net Worth
          </p>
          <p className="text-base font-bold text-slate-900 tabular-nums mt-1">
            {fmtMoney(netWorthMinor, currency)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            Wallets {fmtMoney(totalLiquidMinor, currency)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            MTD Income vs Spend
          </p>
          <p className="text-base font-bold text-emerald-700 tabular-nums mt-1">
            +{fmtMoney(insights?.forecast.month_to_date_income_minor || 0, currency)}
          </p>
          <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
            Spend -{fmtMoney(insights?.forecast.month_to_date_spend_minor || 0, currency)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Projected Month-End (P50)
          </p>
          <p className="text-base font-bold text-slate-900 tabular-nums mt-1">
            {fmtMoney(insights?.forecast.projected_p50_minor || 0, currency)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            Overrun risk {(insights?.forecast.overall_overrun_probability_pct || 0).toFixed(1)}%
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Goals &amp; Debt
          </p>
          <p className="text-base font-bold text-slate-900 tabular-nums mt-1">
            {fmtMoney(totalGoalsMinor, currency)} saved
          </p>
          <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
            Debt {fmtMoney(totalDebtMinor, currency)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5 col-span-2 lg:col-span-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Personal Inflation
          </p>
          <p
            className={`text-base font-bold tabular-nums mt-1 ${
              (insights?.inflation.overall_inflation_pct || 0) > 0
                ? 'text-[#E03A26]'
                : 'text-emerald-700'
            }`}
          >
            {(insights?.inflation.overall_inflation_pct || 0) >= 0 ? '+' : ''}
            {(insights?.inflation.overall_inflation_pct || 0).toFixed(2)}%
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {insights?.inflation.tracked_items_count || 0} basket item(s)
          </p>
        </div>
      </div>

      {/* OVERVIEW SUB-TAB */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 7 cols: Budget Overrun + 3-Month Forecast + Anomalies */}
          <div className="lg:col-span-7 space-y-4">
            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-[#E03A26]" />
                  <span>Budget Overrun Probability ({insights?.forecast.period_ym || currentYm()})</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setSubTab('budgets')}
                  className="text-xs font-semibold text-[#0F5132] hover:underline"
                >
                  Manage Budgets
                </button>
              </div>

              {!insights || insights.forecast.budget_statuses.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  No shared monthly budgets configured yet. Add category budgets to enable Monte Carlo overrun probabilities.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {insights.forecast.budget_statuses.map((b) => {
                    const barColor =
                      b.status === 'EXCEEDED' || b.status === 'AT_RISK'
                        ? 'bg-[#E03A26]'
                        : b.status === 'WATCH'
                          ? 'bg-amber-500'
                          : 'bg-[#0F5132]';
                    const fillPct = Math.min(100, Math.round(b.utilization_pct));
                    return (
                      <div key={b.budget_id} className="py-2.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-900">{b.category}</span>
                          <span className="font-mono tabular-nums text-slate-700">
                            {fmtMoney(b.spent_minor, currency)} / {fmtMoney(b.limit_minor, currency)}
                            {' · '}
                            <strong
                              className={
                                b.overrun_probability_pct >= 50
                                  ? 'text-[#E03A26]'
                                  : b.overrun_probability_pct >= 25
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }
                            >
                              {b.overrun_probability_pct.toFixed(1)}% overrun ({b.status})
                            </strong>
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-sm bg-slate-100 overflow-hidden">
                          <div className={`h-full ${barColor}`} style={{ width: `${fillPct}%` }} />
                        </div>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          Projected EOM P50 {fmtMoney(b.p50_minor, currency)} · P90 {fmtMoney(b.p90_minor, currency)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">
                Monthly Spending Forecast (Next 3 Months)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-1.5 pr-3 font-semibold">Month</th>
                      <th className="py-1.5 pr-3 font-semibold text-right">Projected Spend</th>
                      <th className="py-1.5 pr-3 font-semibold text-right">P10 – P90 Band</th>
                      <th className="py-1.5 font-semibold text-right">Baseline Income</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {(insights?.forecast.next_3_months || []).map((m) => (
                      <tr key={m.period_ym}>
                        <td className="py-2 pr-3 font-mono font-semibold text-slate-800">
                          {m.period_ym}
                        </td>
                        <td className="py-2 pr-3 text-right font-semibold text-slate-900">
                          {fmtMoney(m.projected_spend_minor, currency)}
                        </td>
                        <td className="py-2 pr-3 text-right text-slate-600">
                          {fmtMoney(m.p10_minor, currency)} – {fmtMoney(m.p90_minor, currency)}
                        </td>
                        <td className="py-2 text-right font-semibold text-emerald-700">
                          {fmtMoney(m.projected_income_minor, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>Spending Anomaly Alerts</span>
                </h2>
                {insights?.policy.has_unverified_rules && (
                  <button
                    type="button"
                    onClick={() => setSubTab('inflation_rules')}
                    className="text-[11px] font-semibold text-amber-800 hover:underline"
                  >
                    Default rules pending verification
                  </button>
                )}
              </div>

              {!insights || insights.anomalies.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  No abnormal spending spikes detected in the active lookback window.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {insights.anomalies.slice(0, 6).map((a) => (
                    <div key={a.id} className="py-2 flex items-start justify-between gap-3 text-xs">
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-semibold text-slate-900 truncate">
                          {a.merchant_or_source} · {a.category}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {a.tx_date} · {a.reason}
                        </p>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <p className="font-bold text-[#E03A26]">
                          {fmtMoney(a.amount_minor, currency)}
                        </p>
                        <p className="text-[11px] font-semibold text-slate-600">
                          {a.severity} ({a.deviation_ratio.toFixed(1)}x)
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Right 5 cols: Reminders + Detected Recurring + Quick Log CTA */}
          <div className="lg:col-span-5 space-y-4">
            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Bell className="w-4 h-4 text-[#E03A26]" />
                  <span>Upcoming &amp; Overdue Bill Reminders</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setSubTab('bills')}
                  className="text-xs font-semibold text-[#0F5132] hover:underline"
                >
                  Open Bills
                </button>
              </div>
              {!insights || insights.bill_reminders.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  No recurring bills scheduled. Add rent, utilities, SACCO or subscriptions in Bills.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {insights.bill_reminders.slice(0, 6).map((rem) => (
                    <div key={rem.bill_id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{rem.title}</p>
                        <p className="text-[11px] text-slate-500">
                          Due {rem.next_due_date} · {rem.status_band.replace('_', ' ')} (
                          {rem.days_until_due < 0
                            ? `${Math.abs(rem.days_until_due)}d overdue`
                            : rem.days_until_due === 0
                              ? 'today'
                              : `in ${rem.days_until_due}d`}
                          )
                        </p>
                      </div>
                      <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                        {fmtMoney(rem.amount_minor, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <CalendarClock className="w-4 h-4 text-slate-700" />
                <span>Auto-Detected Recurring Payments</span>
              </h2>
              {!insights || insights.detected_recurring.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  Record 2+ cycles of a regular bill or purchase to auto-detect cadence and expected renewal dates.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {insights.detected_recurring.slice(0, 5).map((rec) => (
                    <div key={rec.signature} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{rec.merchant_or_source}</p>
                        <p className="text-[11px] text-slate-500">
                          {rec.cadence} · Next {rec.next_expected_date} · {rec.occurrences}x · {rec.confidence_pct}% conf
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          {fmtMoney(rec.avg_amount_minor, currency)}
                        </span>
                        {!rec.already_tracked && canEditBudgetsAndBills && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => void handleTrackDetectedRecurring(rec)}
                            className="px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold whitespace-nowrap"
                          >
                            Track Bill
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
              <h2 className="text-sm font-bold text-slate-900">Wallets Snapshot</h2>
              <div className="divide-y divide-slate-100">
                {snapshot.wallets.map((w) => (
                  <div key={w.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      {walletIcon(w.wallet_type)}
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{w.name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {WALLET_LABELS[w.wallet_type]}
                          {w.provider_name ? ` · ${w.provider_name}` : ''}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                      {fmtMoney(w.current_balance_minor, currency)}
                    </span>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setSubTab('wallets')}
                className="w-full py-1.5 rounded-md border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800"
              >
                Record Income / Expense / Transfer
              </button>
            </section>
          </div>
        </div>
      )}

      {/* WALLETS & CASHFLOW SUB-TAB */}
      {subTab === 'wallets' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Wallets List & Create Form */}
            <div className="lg:col-span-5 space-y-4">
              <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Wallets &amp; Accounts</h2>
                <div className="divide-y divide-slate-100">
                  {snapshot.wallets.map((w) => (
                    <div key={w.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {walletIcon(w.wallet_type)}
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 truncate">{w.name}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {WALLET_LABELS[w.wallet_type]} · COA {w.coa_account_code}
                            {w.provider_name ? ` · ${w.provider_name}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-mono font-bold text-slate-900 tabular-nums shrink-0">
                        {fmtMoney(w.current_balance_minor, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {canEditBudgetsAndBills && (
                <form
                  onSubmit={handleAddWallet}
                  className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
                >
                  <h3 className="text-sm font-bold text-slate-900">Add Wallet / Account</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <input
                      type="text"
                      value={walletName}
                      onChange={(e) => setWalletName(e.target.value)}
                      placeholder="Wallet name (e.g. Stima SACCO)"
                      required
                      className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                    />
                    <MazeSelect
                      value={walletType}
                      onChange={(e) => setWalletType(e.target.value as WalletType)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      <option value="cash">Cash</option>
                      <option value="mpesa">M-Pesa</option>
                      <option value="bank">Bank Account</option>
                      <option value="sacco">SACCO / Chama</option>
                    </MazeSelect>
                    <input
                      type="text"
                      value={walletProvider}
                      onChange={(e) => setWalletProvider(e.target.value)}
                      placeholder="Provider (e.g. Safaricom, Equity)"
                      className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={walletOpeningKes}
                      onChange={(e) => setWalletOpeningKes(e.target.value)}
                      placeholder="Opening balance (KES)"
                      className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                    />
                    <input
                      type="text"
                      value={walletRef}
                      onChange={(e) => setWalletRef(e.target.value)}
                      placeholder="Account / Till ref (optional)"
                      className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction}
                    className="px-3.5 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    Create Wallet
                  </button>
                </form>
              )}
            </div>

            {/* Record Cashflow Event */}
            <div className="lg:col-span-7">
              <form
                onSubmit={handleRecordTx}
                className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900">
                    Record Manual Entry
                  </h2>
                  <div className="flex items-center gap-1">
                    {(['expense', 'income', 'transfer'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => {
                          setTxKind(k);
                          setTxCategory('Auto');
                        }}
                        className={`px-2.5 py-1 rounded text-xs font-semibold capitalize whitespace-nowrap ${
                          txKind === k
                            ? 'bg-[#E03A26] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {txKind === 'transfer' ? 'From Wallet' : 'Wallet'}
                    </label>
                    <MazeSelect
                      value={txWalletId}
                      onChange={(e) => setTxWalletId(e.target.value)}
                      required
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      {snapshot.wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({fmtMoney(w.current_balance_minor, currency)})
                        </option>
                      ))}
                    </MazeSelect>
                  </div>

                  {txKind === 'transfer' ? (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Destination Wallet
                      </label>
                      <MazeSelect
                        value={txDestWalletId}
                        onChange={(e) => setTxDestWalletId(e.target.value)}
                        required
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                      >
                        {snapshot.wallets.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} ({WALLET_LABELS[w.wallet_type]})
                          </option>
                        ))}
                      </MazeSelect>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {txKind === 'income' ? 'Income Source' : 'Merchant / Payee'}
                      </label>
                      <input
                        type="text"
                        value={txMerchant}
                        onChange={(e) => setTxMerchant(e.target.value)}
                        placeholder={
                          txKind === 'income'
                            ? 'e.g. Acme Payroll, Freelance Client'
                            : 'e.g. Naivas, KPLC, Shell'
                        }
                        required
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Amount ({currency})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={txAmountKes}
                      onChange={(e) => setTxAmountKes(e.target.value)}
                      placeholder="0.00"
                      required
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Date
                    </label>
                    <input
                      type="date"
                      value={txDate}
                      onChange={(e) => setTxDate(e.target.value)}
                      required
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                    />
                  </div>

                  {txKind !== 'transfer' && (
                    <div className="sm:col-span-2">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-slate-600">
                          Category
                        </label>
                        {liveGuess && (
                          <span className="text-[11px] text-slate-500">
                            Suggested: <strong className="text-slate-800">{liveGuess.category}</strong> ({liveGuess.source.replace('_', ' ')})
                          </span>
                        )}
                      </div>
                      <MazeSelect
                        value={txCategory}
                        onChange={(e) => setTxCategory(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                      >
                        <option value="Auto">
                          Auto-categorise ({liveGuess?.category || 'Smart Rule'})
                        </option>
                        {(txKind === 'income'
                          ? PERSONAL_FINANCE_INCOME_CATEGORIES
                          : PERSONAL_FINANCE_EXPENSE_CATEGORIES
                        ).map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </MazeSelect>
                    </div>
                  )}

                  {txKind === 'expense' && (
                    <>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Item Name (for Personal Inflation)
                        </label>
                        <input
                          type="text"
                          value={txItemName}
                          onChange={(e) => setTxItemName(e.target.value)}
                          placeholder="e.g. Cooking Oil 2L, Petrol"
                          className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Qty
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={txQty}
                            onChange={(e) => setTxQty(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Unit
                          </label>
                          <input
                            type="text"
                            value={txUnit}
                            onChange={(e) => setTxUnit(e.target.value)}
                            placeholder="kg / L / pcs"
                            className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  <div className="sm:col-span-2">
                    <input
                      type="text"
                      value={txNotes}
                      onChange={(e) => setTxNotes(e.target.value)}
                      placeholder="Optional memo / receipt reference"
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                    />
                  </div>
                </div>

                {txKind !== 'transfer' && txCategory !== 'Auto' && (
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={txLearnRule}
                      onChange={(e) => setTxLearnRule(e.target.checked)}
                    />
                    <span>Learn merchant rule for future entries from "{txMerchant || 'this payee'}"</span>
                  </label>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={busyAction || !canContribute}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>Post Balanced Entry</span>
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Transaction Ledger Table */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                Transaction &amp; Journal Ledger ({filteredTransactions.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={txSearch}
                    onChange={(e) => setTxSearch(e.target.value)}
                    placeholder="Filter merchant, category, item..."
                    className="pl-7 pr-2.5 py-1 rounded border border-slate-300 text-xs text-slate-900"
                  />
                </div>
                <MazeSelect
                  value={txKindFilter}
                  onChange={(e) => setTxKindFilter(e.target.value as 'all' | PersonalTransactionKind)}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white text-xs text-slate-800"
                >
                  <option value="all">All Types</option>
                  <option value="expense">Expense</option>
                  <option value="income">Income</option>
                  <option value="transfer">Transfer</option>
                  <option value="bill_payment">Bill Payment</option>
                  <option value="debt_payment">Debt Payment</option>
                </MazeSelect>
              </div>
            </div>

            {filteredTransactions.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No personal finance transactions match your filter.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-1.5 pr-3 font-semibold">Date</th>
                      <th className="py-1.5 pr-3 font-semibold">Type</th>
                      <th className="py-1.5 pr-3 font-semibold">Merchant / Source</th>
                      <th className="py-1.5 pr-3 font-semibold">Category &amp; Rule</th>
                      <th className="py-1.5 pr-3 font-semibold">Wallet</th>
                      <th className="py-1.5 font-semibold text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredTransactions.slice(0, 60).map((tx) => {
                      const isIn = tx.kind === 'income' || tx.kind === 'goal_withdrawal';
                      return (
                        <tr key={tx.id}>
                          <td className="py-2 pr-3 font-mono text-slate-600 whitespace-nowrap">
                            {tx.tx_date}
                          </td>
                          <td className="py-2 pr-3 uppercase font-semibold text-slate-700 whitespace-nowrap">
                            {tx.kind.replace('_', ' ')}
                          </td>
                          <td className="py-2 pr-3 text-slate-900 font-medium">
                            {tx.merchant_or_source}
                            {tx.item_name ? (
                              <span className="text-slate-500">
                                {' · '}
                                {tx.item_name} ({tx.quantity} {tx.unit_of_measure || 'unit'})
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2 pr-3 text-slate-700">
                            {tx.category}
                            <span className="text-[11px] text-slate-400">
                              {' · '}
                              {tx.categorization_source.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-slate-600 whitespace-nowrap">
                            {walletMap.get(tx.wallet_id) || tx.wallet_id}
                            {tx.counterparty_wallet_id
                              ? ` -> ${walletMap.get(tx.counterparty_wallet_id) || tx.counterparty_wallet_id}`
                              : ''}
                          </td>
                          <td
                            className={`py-2 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                              isIn ? 'text-emerald-700' : 'text-slate-900'
                            }`}
                          >
                            {isIn ? '+' : '-'}
                            {fmtMoney(tx.amount_minor, currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* BUDGETS & HOUSEHOLD SUB-TAB */}
      {subTab === 'budgets' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-4">
            {canEditBudgetsAndBills && (
              <form
                onSubmit={handleUpsertBudget}
                className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
              >
                <h2 className="text-sm font-bold text-slate-900">
                  Set Shared Monthly Budget
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <MazeSelect
                    value={budgetCategory}
                    onChange={(e) => setBudgetCategory(e.target.value)}
                    className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                  >
                    {PERSONAL_FINANCE_EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="month"
                    value={budgetPeriodYm}
                    onChange={(e) => setBudgetPeriodYm(e.target.value)}
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                  />
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={budgetLimitKes}
                    onChange={(e) => setBudgetLimitKes(e.target.value)}
                    placeholder={`Monthly limit (${currency})`}
                    required
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                  <input
                    type="number"
                    min="10"
                    max="100"
                    value={budgetThresholdPct}
                    onChange={(e) => setBudgetThresholdPct(e.target.value)}
                    placeholder="Alert threshold %"
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                  <input
                    type="text"
                    value={budgetNotes}
                    onChange={(e) => setBudgetNotes(e.target.value)}
                    placeholder="Household notes (optional)"
                    className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="px-3.5 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Save Budget
                </button>
              </form>
            )}

            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">
                Active Shared Budgets &amp; Monte Carlo Overrun Analysis
              </h2>
              {!insights || insights.forecast.budget_statuses.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No budgets set for {currentYm()} yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {insights.forecast.budget_statuses.map((b) => (
                    <div key={b.budget_id} className="py-2.5 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{b.category}</span>
                        <span className="font-mono tabular-nums text-slate-800">
                          {fmtMoney(b.spent_minor, currency)} / {fmtMoney(b.limit_minor, currency)} ({b.utilization_pct.toFixed(1)}%)
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 tabular-nums">
                        Overrun probability: <strong>{b.overrun_probability_pct.toFixed(1)}%</strong> · P10 {fmtMoney(b.p10_minor, currency)} · P50 {fmtMoney(b.p50_minor, currency)} · P90 {fmtMoney(b.p90_minor, currency)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-slate-700" />
                <span>Household Members &amp; Roles</span>
              </h2>
              <p className="text-[11px] text-slate-500">
                Roles control access: <strong>owner</strong> &amp; <strong>admin</strong> manage members/rules, <strong>editor</strong> configures budgets/bills/wallets, <strong>contributor</strong> logs transactions/payments, <strong>viewer</strong> is read-only.
              </p>
              <div className="divide-y divide-slate-100">
                {snapshot.members.map((m) => (
                  <div key={m.member_uid} className="py-2 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">@{m.username}</span>
                    <span className="font-mono uppercase text-[11px] font-bold text-slate-700">
                      {m.role}
                    </span>
                  </div>
                ))}
              </div>

              {canManageMembersAndRules && (
                <form
                  onSubmit={handleUpsertMember}
                  className="pt-3 border-t border-slate-200 space-y-2 text-xs"
                >
                  <p className="font-semibold text-slate-800">Add or Update Member Role</p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={memberUsername}
                      onChange={(e) => setMemberUsername(e.target.value)}
                      placeholder="Registered username"
                      required
                      className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                    />
                    <MazeSelect
                      value={memberRole}
                      onChange={(e) => setMemberRole(e.target.value as HouseholdRole)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      <option value="viewer">viewer</option>
                      <option value="contributor">contributor</option>
                      <option value="editor">editor</option>
                      <option value="admin">admin</option>
                    </MazeSelect>
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction}
                    className="px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    Save Member Role
                  </button>
                </form>
              )}
            </section>
          </div>
        </div>
      )}

      {/* BILLS & REMINDERS SUB-TAB */}
      {subTab === 'bills' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-4">
            {canEditBudgetsAndBills && (
              <form
                onSubmit={handleAddBill}
                className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
              >
                <h2 className="text-sm font-bold text-slate-900">
                  Add Recurring Bill or Reminder
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <input
                    type="text"
                    value={billTitle}
                    onChange={(e) => setBillTitle(e.target.value)}
                    placeholder="Title (e.g. Monthly Rent, Zuku Fibre)"
                    required
                    className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                  />
                  <MazeSelect
                    value={billKind}
                    onChange={(e) => setBillKind(e.target.value as 'bill' | 'subscription' | 'income')}
                    className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                  >
                    <option value="bill">Recurring Bill</option>
                    <option value="subscription">Subscription</option>
                    <option value="income">Recurring Income</option>
                  </MazeSelect>
                  <MazeSelect
                    value={billCadence}
                    onChange={(e) => setBillCadence(e.target.value as BillCadence)}
                    className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                  >
                    <option value="WEEKLY">Weekly</option>
                    <option value="BIWEEKLY">Biweekly</option>
                    <option value="MONTHLY">Monthly</option>
                    <option value="QUARTERLY">Quarterly</option>
                    <option value="YEARLY">Yearly</option>
                  </MazeSelect>
                  <MazeSelect
                    value={billCategory}
                    onChange={(e) => setBillCategory(e.target.value)}
                    className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                  >
                    {(billKind === 'income'
                      ? PERSONAL_FINANCE_INCOME_CATEGORIES
                      : PERSONAL_FINANCE_EXPENSE_CATEGORIES
                    ).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={billAmountKes}
                    onChange={(e) => setBillAmountKes(e.target.value)}
                    placeholder={`Amount (${currency})`}
                    required
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                  <input
                    type="date"
                    value={billDueDate}
                    onChange={(e) => setBillDueDate(e.target.value)}
                    required
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                  />
                  <input
                    type="number"
                    min="0"
                    max="30"
                    value={billReminderDays}
                    onChange={(e) => setBillReminderDays(e.target.value)}
                    placeholder="Remind days before"
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                  <input
                    type="text"
                    value={billMerchant}
                    onChange={(e) => setBillMerchant(e.target.value)}
                    placeholder="Merchant / Payee"
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                  />
                  <MazeSelect
                    value={billWalletId}
                    onChange={(e) => setBillWalletId(e.target.value)}
                    className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                  >
                    {snapshot.wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="px-3.5 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Save Schedule
                </button>
              </form>
            )}

            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Detected Recurring Payments
              </h3>
              {!insights || insights.detected_recurring.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No recurring patterns detected yet from ledger or household purchases.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {insights.detected_recurring.map((rec) => (
                    <div key={rec.signature} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{rec.merchant_or_source}</p>
                        <p className="text-[11px] text-slate-500">
                          {rec.cadence} · Avg {fmtMoney(rec.avg_amount_minor, currency)} · {rec.occurrences}x · Next {rec.next_expected_date}
                        </p>
                      </div>
                      {rec.already_tracked ? (
                        <span className="text-[11px] font-semibold text-emerald-700 shrink-0">
                          Tracked
                        </span>
                      ) : canEditBudgetsAndBills ? (
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleTrackDetectedRecurring(rec)}
                          className="px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold shrink-0"
                        >
                          Add Bill
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="lg:col-span-7">
            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">
                Active Bills &amp; Reminders ({snapshot.bills.length})
              </h2>
              {snapshot.bills.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  No bills scheduled yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {snapshot.bills.map((b) => {
                    const rem = insights?.bill_reminders.find((r) => r.bill_id === b.id);
                    const isPaying = payingBillId === b.id;
                    return (
                      <div key={b.id} className="py-2.5 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900">{b.title}</p>
                            <p className="text-[11px] text-slate-500">
                              {b.cadence} · {b.category} · Due {b.next_due_date}
                              {rem ? ` · ${rem.status_band.replace('_', ' ')}` : ''}
                              {b.last_paid_date ? ` · Last paid ${b.last_paid_date}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-bold text-slate-900 tabular-nums">
                              {fmtMoney(b.amount_minor, currency)}
                            </span>
                            {canContribute && (
                              <button
                                type="button"
                                onClick={() => setPayingBillId(isPaying ? null : b.id)}
                                className="px-2.5 py-1 rounded bg-[#0F5132] text-white text-[11px] font-semibold"
                              >
                                {b.kind === 'income' ? 'Record Receipt' : 'Mark Paid'}
                              </button>
                            )}
                          </div>
                        </div>

                        {isPaying && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <MazeSelect
                              value={payBillWalletId}
                              onChange={(e) => setPayBillWalletId(e.target.value)}
                              className="px-2.5 py-1 rounded border border-slate-300 bg-white text-xs text-slate-900"
                            >
                              {snapshot.wallets.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.name} ({fmtMoney(w.current_balance_minor, currency)})
                                </option>
                              ))}
                            </MazeSelect>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handlePayBill(b.id)}
                              className="px-3 py-1 rounded bg-slate-900 text-white text-xs font-semibold"
                            >
                              Confirm &amp; Advance Schedule
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* GOALS & DEBTS SUB-TAB */}
      {subTab === 'goals_debts' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 6 cols: Savings Goals */}
          <div className="lg:col-span-6 space-y-4">
            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <PiggyBank className="w-4 h-4 text-[#0F5132]" />
                <span>Savings Goals ({snapshot.goals.length})</span>
              </h2>
              {snapshot.goals.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No savings goals yet. Add an emergency fund, school fees or land/deposit goal below.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {snapshot.goals.map((g) => {
                    const pct =
                      g.target_minor > 0
                        ? Math.min(100, Math.round((g.current_minor / g.target_minor) * 100))
                        : 0;
                    return (
                      <div key={g.id} className="py-2.5 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">{g.title}</span>
                          <span className="font-mono tabular-nums text-slate-800">
                            {fmtMoney(g.current_minor, currency)} / {fmtMoney(g.target_minor, currency)} ({pct}%)
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-sm bg-slate-100 overflow-hidden">
                          <div className="h-full bg-[#0F5132]" style={{ width: `${pct}%` }} />
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Status: {g.status}
                          {g.target_date ? ` · Target ${g.target_date}` : ''}
                          {g.monthly_target_minor > 0
                            ? ` · Monthly target ${fmtMoney(g.monthly_target_minor, currency)}`
                            : ''}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}

              {canContribute && snapshot.goals.length > 0 && (
                <form
                  onSubmit={handleGoalContribute}
                  className="pt-3 border-t border-slate-200 space-y-2 text-xs"
                >
                  <p className="font-semibold text-slate-800">Transfer To / From Savings Goal</p>
                  <div className="grid grid-cols-2 gap-2">
                    <MazeSelect
                      value={contribGoalId}
                      onChange={(e) => setContribGoalId(e.target.value)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      {snapshot.goals.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.title}
                        </option>
                      ))}
                    </MazeSelect>
                    <MazeSelect
                      value={contribWalletId}
                      onChange={(e) => setContribWalletId(e.target.value)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      {snapshot.wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      value={contribAmountKes}
                      onChange={(e) => setContribAmountKes(e.target.value)}
                      placeholder={`Amount (${currency})`}
                      required
                      className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                    />
                    <MazeSelect
                      value={contribDirection}
                      onChange={(e) =>
                        setContribDirection(e.target.value as 'CONTRIBUTE' | 'WITHDRAW')
                      }
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      <option value="CONTRIBUTE">Contribute</option>
                      <option value="WITHDRAW">Withdraw</option>
                    </MazeSelect>
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction}
                    className="px-3 py-1.5 rounded bg-[#0F5132] text-white text-xs font-semibold"
                  >
                    Post Goal Transfer
                  </button>
                </form>
              )}
            </section>

            {canEditBudgetsAndBills && (
              <form
                onSubmit={handleAddGoal}
                className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 text-xs"
              >
                <h3 className="text-sm font-bold text-slate-900">Create Savings Goal</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={goalTitle}
                    onChange={(e) => setGoalTitle(e.target.value)}
                    placeholder="Goal title (e.g. Emergency Fund)"
                    required
                    className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                  />
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={goalTargetKes}
                    onChange={(e) => setGoalTargetKes(e.target.value)}
                    placeholder={`Target amount (${currency})`}
                    required
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={goalMonthlyKes}
                    onChange={(e) => setGoalMonthlyKes(e.target.value)}
                    placeholder="Monthly target (optional)"
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                  <input
                    type="date"
                    value={goalTargetDate}
                    onChange={(e) => setGoalTargetDate(e.target.value)}
                    className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="px-3.5 py-1.5 rounded bg-slate-900 text-white text-xs font-semibold"
                >
                  Save Goal
                </button>
              </form>
            )}
          </div>

          {/* Right 6 cols: Debts & Payoff Projections */}
          <div className="lg:col-span-6 space-y-4">
            <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-[#E03A26]" />
                  <span>Debt Payoff Projections</span>
                </h2>
                <div className="flex items-center gap-1">
                  {(['avalanche', 'snowball'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setPayoffStrategyView(st)}
                      className={`px-2.5 py-1 rounded text-xs font-semibold capitalize ${
                        payoffStrategyView === st
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200 rounded p-2.5">
                <span className="text-slate-700 font-medium">
                  Extra Monthly Accelerator ({currency}):
                </span>
                <input
                  type="number"
                  min="0"
                  step="100"
                  value={extraDebtMonthlyKes}
                  onChange={(e) => setExtraDebtMonthlyKes(e.target.value)}
                  className="w-28 px-2 py-1 rounded border border-slate-300 bg-white text-slate-900 tabular-nums text-right font-semibold"
                />
              </div>

              {insights && insights.debt_avalanche.per_debt.length > 0 ? (
                <div className="space-y-2 text-xs">
                  <div className="grid grid-cols-2 gap-2 tabular-nums">
                    <div className="border border-slate-200 rounded p-2.5">
                      <p className="text-[11px] font-semibold text-slate-500 uppercase">
                        Avalanche (Highest APR)
                      </p>
                      <p className="font-bold text-slate-900 mt-0.5">
                        {insights.debt_avalanche.months_to_debt_free} months · Free {insights.debt_avalanche.payoff_date}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Total interest {fmtMoney(insights.debt_avalanche.total_interest_minor, currency)}
                      </p>
                    </div>
                    <div className="border border-slate-200 rounded p-2.5">
                      <p className="text-[11px] font-semibold text-slate-500 uppercase">
                        Snowball (Smallest Balance)
                      </p>
                      <p className="font-bold text-slate-900 mt-0.5">
                        {insights.debt_snowball.months_to_debt_free} months · Free {insights.debt_snowball.payoff_date}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Total interest {fmtMoney(insights.debt_snowball.total_interest_minor, currency)}
                      </p>
                    </div>
                  </div>

                  {activeProjection && (
                    <div className="divide-y divide-slate-100">
                      {activeProjection.per_debt.map((d) => (
                        <div key={d.debt_id} className="py-2 flex items-center justify-between gap-2 tabular-nums">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">
                              {d.lender} · {d.title}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {(d.apr_bps / 100).toFixed(2)}% APR · Min {fmtMoney(d.min_payment_minor, currency)}/mo · {d.months_to_payoff} mo ({d.payoff_date})
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono font-bold text-slate-900">
                              {fmtMoney(d.starting_balance_minor, currency)}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Int {fmtMoney(d.total_interest_minor, currency)}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No active debts tracked. Add loans, mobile credit or SACCO loans to compare Avalanche vs Snowball payoff dates.
                </p>
              )}

              {canContribute && snapshot.debts.some((d) => d.status === 'ACTIVE') && (
                <form
                  onSubmit={handlePayDebt}
                  className="pt-3 border-t border-slate-200 space-y-2 text-xs"
                >
                  <p className="font-semibold text-slate-800">Record Debt Payment</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <MazeSelect
                      value={payDebtId}
                      onChange={(e) => setPayDebtId(e.target.value)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      {snapshot.debts
                        .filter((d) => d.status === 'ACTIVE')
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.lender} · {d.title}
                          </option>
                        ))}
                    </MazeSelect>
                    <MazeSelect
                      value={payDebtWalletId}
                      onChange={(e) => setPayDebtWalletId(e.target.value)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      {snapshot.wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      value={payDebtAmountKes}
                      onChange={(e) => setPayDebtAmountKes(e.target.value)}
                      placeholder={`Payment (${currency})`}
                      required
                      className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction}
                    className="px-3 py-1.5 rounded bg-[#0F5132] text-white text-xs font-semibold"
                  >
                    Post Debt Payment
                  </button>
                </form>
              )}
            </section>

            {canEditBudgetsAndBills && (
              <form
                onSubmit={handleAddDebt}
                className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 text-xs"
              >
                <h3 className="text-sm font-bold text-slate-900">Add Debt / Loan</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={debtLender}
                    onChange={(e) => setDebtLender(e.target.value)}
                    placeholder="Lender (e.g. M-Shwari, Stima SACCO)"
                    required
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                  />
                  <input
                    type="text"
                    value={debtTitle}
                    onChange={(e) => setDebtTitle(e.target.value)}
                    placeholder="Loan name (e.g. Development Loan)"
                    required
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                  />
                  <MazeSelect
                    value={debtType}
                    onChange={(e) => setDebtType(e.target.value as DebtType)}
                    className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                  >
                    {Object.entries(DEBT_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={debtPrincipalKes}
                    onChange={(e) => setDebtPrincipalKes(e.target.value)}
                    placeholder={`Current balance (${currency})`}
                    required
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={debtAprPct}
                    onChange={(e) => setDebtAprPct(e.target.value)}
                    placeholder="Annual APR (%)"
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={debtMinPayKes}
                    onChange={(e) => setDebtMinPayKes(e.target.value)}
                    placeholder={`Min monthly payment (${currency})`}
                    required
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                  <input
                    type="number"
                    min="1"
                    max="28"
                    value={debtDueDay}
                    onChange={(e) => setDebtDueDay(e.target.value)}
                    placeholder="Due day (1-28)"
                    className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="px-3.5 py-1.5 rounded bg-slate-900 text-white text-xs font-semibold"
                >
                  Add Debt Account
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* INFLATION & RULES SUB-TAB */}
      {subTab === 'inflation_rules' && (
        <div className="space-y-4">
          {/* Personal Inflation */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Personal Inflation Tracking (From Your Purchases &amp; Receipts)
                </h2>
                <p className="text-xs text-slate-500">
                  Compares earliest vs latest unit price for recurring items across your household purchases and personal ledger.
                </p>
              </div>
              <span
                className={`text-sm font-mono font-bold tabular-nums ${
                  (insights?.inflation.overall_inflation_pct || 0) > 0
                    ? 'text-[#E03A26]'
                    : 'text-emerald-700'
                }`}
              >
                Basket CPI: {(insights?.inflation.overall_inflation_pct || 0) >= 0 ? '+' : ''}
                {(insights?.inflation.overall_inflation_pct || 0).toFixed(2)}%
              </span>
            </div>

            {!insights || insights.inflation.items.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Log at least two purchases of the same item separated by{' '}
                {insights?.policy.inflation_min_span_days ?? 14}+ days (with item name &amp; quantity) to compute your personal inflation basket.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-1.5 pr-3 font-semibold">Item (Unit)</th>
                      <th className="py-1.5 pr-3 font-semibold text-right">Baseline Unit Price</th>
                      <th className="py-1.5 pr-3 font-semibold text-right">Latest Unit Price</th>
                      <th className="py-1.5 pr-3 font-semibold text-right">Personal Change</th>
                      <th className="py-1.5 font-semibold text-right">Observations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {insights.inflation.items.map((it) => (
                      <tr key={it.item_key}>
                        <td className="py-2 pr-3 font-semibold text-slate-900">
                          {it.label} ({it.unit})
                        </td>
                        <td className="py-2 pr-3 text-right text-slate-600">
                          {fmtMoney(it.baseline_unit_price_minor, currency)} · {it.baseline_date}
                        </td>
                        <td className="py-2 pr-3 text-right text-slate-900 font-medium">
                          {fmtMoney(it.latest_unit_price_minor, currency)} · {it.latest_date}
                        </td>
                        <td
                          className={`py-2 pr-3 text-right font-mono font-bold ${
                            it.price_change_pct > 0 ? 'text-[#E03A26]' : 'text-emerald-700'
                          }`}
                        >
                          {it.price_change_pct >= 0 ? '+' : ''}
                          {it.price_change_pct.toFixed(2)}%
                        </td>
                        <td className="py-2 text-right text-slate-600">{it.observations}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Learned Categorisation Rules */}
            <div className="lg:col-span-6">
              <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-slate-700" />
                  <span>Learned Categorisation Rules ({snapshot.rules.length})</span>
                </h2>
                {snapshot.rules.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Override a transaction category once or add a merchant pattern below to train auto-categorisation.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {snapshot.rules.map((r) => (
                      <div key={r.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            "{r.pattern}" ({r.match_type}, {r.tx_kind}) {'->'} {r.category}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Hits: {r.confidence_hits} · Corrections: {r.learned_from_corrections} · Priority {r.priority}
                          </p>
                        </div>
                        {canContribute && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() =>
                              void runMutation(async () => {
                                await upsertCategoryRule(pfSession, {
                                  id: r.id,
                                  household_id: snapshot.household.id,
                                  pattern: r.pattern,
                                  match_type: r.match_type,
                                  tx_kind: r.tx_kind,
                                  category: r.category,
                                  active: false,
                                });
                              }, 'Rule removed')
                            }
                            className="text-[11px] font-semibold text-red-700 hover:underline shrink-0"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {canContribute && (
                  <form
                    onSubmit={handleAddRule}
                    className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs"
                  >
                    <input
                      type="text"
                      value={rulePattern}
                      onChange={(e) => setRulePattern(e.target.value)}
                      placeholder="Merchant keyword (e.g. Quickmart)"
                      required
                      className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                    />
                    <MazeSelect
                      value={ruleCategory}
                      onChange={(e) => setRuleCategory(e.target.value)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      {[...PERSONAL_FINANCE_EXPENSE_CATEGORIES, ...PERSONAL_FINANCE_INCOME_CATEGORIES].map(
                        (c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        )
                      )}
                    </MazeSelect>
                    <MazeSelect
                      value={ruleMatchType}
                      onChange={(e) => setRuleMatchType(e.target.value as CategoryRuleMatchType)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      <option value="contains">contains</option>
                      <option value="starts_with">starts_with</option>
                      <option value="exact">exact</option>
                    </MazeSelect>
                    <MazeSelect
                      value={ruleKind}
                      onChange={(e) => setRuleKind(e.target.value as 'expense' | 'income' | 'any')}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      <option value="expense">expense</option>
                      <option value="income">income</option>
                      <option value="any">any</option>
                    </MazeSelect>
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="sm:col-span-2 px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
                    >
                      Add Categorisation Rule
                    </button>
                  </form>
                )}
              </section>
            </div>

            {/* Effective-Dated Database Policy Rules */}
            <div className="lg:col-span-6">
              <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-amber-700" />
                  <span>Effective-Dated Analytics Policy Rules</span>
                </h2>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {snapshot.effective_rules.map((r) => (
                    <div key={r.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-slate-900 truncate">
                          {r.rule_key}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Scope: {r.household_id === '__default__' ? 'System Default' : 'Household'} · Effective {r.effective_from}
                          {r.notes ? ` · ${r.notes}` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono font-bold text-slate-900 tabular-nums">
                          {r.value_int} {r.unit}
                        </p>
                        <p
                          className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                            r.verification_status === 'VERIFIED'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {r.verification_status === 'VERIFIED' && (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                          {r.verification_status}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                {canManageMembersAndRules && (
                  <form
                    onSubmit={handleSaveEffectiveRule}
                    className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs"
                  >
                    <MazeSelect
                      value={effRuleKey}
                      onChange={(e) => setEffRuleKey(e.target.value as PersonalFinanceRuleKey)}
                      className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900 font-mono"
                    >
                      <option value="ANOMALY_Z_THRESHOLD_BPS">ANOMALY_Z_THRESHOLD_BPS</option>
                      <option value="ANOMALY_MIN_HISTORY_COUNT">ANOMALY_MIN_HISTORY_COUNT</option>
                      <option value="RECURRING_AMOUNT_TOLERANCE_BPS">RECURRING_AMOUNT_TOLERANCE_BPS</option>
                      <option value="FORECAST_LOOKBACK_DAYS">FORECAST_LOOKBACK_DAYS</option>
                      <option value="BUDGET_ALERT_DEFAULT_BPS">BUDGET_ALERT_DEFAULT_BPS</option>
                      <option value="INFLATION_MIN_SPAN_DAYS">INFLATION_MIN_SPAN_DAYS</option>
                    </MazeSelect>
                    <input
                      type="number"
                      min="1"
                      value={effRuleValue}
                      onChange={(e) => setEffRuleValue(e.target.value)}
                      placeholder="Integer value (bps/days/count)"
                      required
                      className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 tabular-nums"
                    />
                    <input
                      type="date"
                      value={effRuleFrom}
                      onChange={(e) => setEffRuleFrom(e.target.value)}
                      required
                      className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                    />
                    <MazeSelect
                      value={effRuleStatus}
                      onChange={(e) =>
                        setEffRuleStatus(e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION')
                      }
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900"
                    >
                      <option value="VERIFIED">VERIFIED</option>
                      <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                    </MazeSelect>
                    <input
                      type="text"
                      value={effRuleNotes}
                      onChange={(e) => setEffRuleNotes(e.target.value)}
                      placeholder="Rule rationale (optional)"
                      className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="sm:col-span-2 px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
                    >
                      Save Effective-Dated Rule
                    </button>
                  </form>
                )}
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
