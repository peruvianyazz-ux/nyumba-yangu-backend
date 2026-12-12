import { ApiHttpError } from './api.ts';
import { v2Request } from './v2Fetch.ts';
import {
  buildPersonalFinanceBalancedEntry,
  categoriseTransaction,
  computeNextBillDueDate,
  learnRuleFromMerchantCategory,
  WALLET_COA_CODE_MAP,
} from '../shared/personalFinance/engine.ts';
import { periodYmFromDate } from '../shared/erpAccounting.ts';
import type {
  BillCadence,
  CategoryRule,
  CategoryRuleMatchType,
  DebtAccount,
  DebtPayment,
  DebtType,
  EffectiveFinanceRule,
  GoalContribution,
  HouseholdRole,
  PersonalFinanceRuleKey,
  PersonalFinanceWorkspaceSnapshot,
  PersonalHousehold,
  PersonalHouseholdMember,
  PersonalTransaction,
  PersonalWallet,
  RecurringBill,
  SavingsGoal,
  SharedBudget,
  WalletType,
} from '../shared/personalFinance/types.ts';

function uidKey(uid: string): string {
  return `maze:pf:v1:${uid}`;
}

function localId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function defaultSeedEffectiveRules(nowIso: string): EffectiveFinanceRule[] {
  return [
    {
      id: 'pf_rule_anom_z_default',
      household_id: '__default__',
      rule_key: 'ANOMALY_Z_THRESHOLD_BPS',
      value_int: 20000,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Default spending anomaly threshold (2.00x = 20000 bps).',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'pf_rule_anom_min_hist_default',
      household_id: '__default__',
      rule_key: 'ANOMALY_MIN_HISTORY_COUNT',
      value_int: 3,
      unit: 'count',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Minimum historical entries before raising anomaly alerts.',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'pf_rule_rec_tol_default',
      household_id: '__default__',
      rule_key: 'RECURRING_AMOUNT_TOLERANCE_BPS',
      value_int: 1500,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Tolerance band (15.00%) for detecting recurring payments.',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'pf_rule_forecast_days_default',
      household_id: '__default__',
      rule_key: 'FORECAST_LOOKBACK_DAYS',
      value_int: 90,
      unit: 'days',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Lookback window (days) for monthly spending forecast & overrun model.',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'pf_rule_budget_warn_default',
      household_id: '__default__',
      rule_key: 'BUDGET_ALERT_DEFAULT_BPS',
      value_int: 8000,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Default budget watch threshold (80.00%).',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'pf_rule_inflation_span_default',
      household_id: '__default__',
      rule_key: 'INFLATION_MIN_SPAN_DAYS',
      value_int: 14,
      unit: 'days',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Minimum days between baseline and latest unit price for personal inflation.',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];
}

interface LocalStoreBundle {
  active_household_id: string;
  households: PersonalHousehold[];
  by_household: Record<
    string,
    Omit<PersonalFinanceWorkspaceSnapshot, 'household' | 'households'>
  >;
}

function createInitialLocalBundle(uid: string, username: string): LocalStoreBundle {
  const nowIso = new Date().toISOString();
  const hhId = `hh_${uid}`;
  const household: PersonalHousehold = {
    id: hhId,
    name: `${username}'s Household`,
    owner_uid: uid,
    currency: 'KES',
    coa_business_id: `pf_${hhId}`,
    my_role: 'owner',
    created_at: nowIso,
    updated_at: nowIso,
  };
  return {
    active_household_id: hhId,
    households: [household],
    by_household: {
      [hhId]: {
        members: [
          {
            household_id: hhId,
            member_uid: uid,
            username,
            role: 'owner',
            invited_by: uid,
            active: 1,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ],
        wallets: [
          {
            id: `w_${uid}_cash`,
            household_id: hhId,
            owner_uid: uid,
            name: 'Cash Wallet',
            wallet_type: 'cash',
            provider_name: 'Cash in Hand',
            account_ref: null,
            currency: 'KES',
            coa_account_code: '1010',
            opening_balance_minor: 0,
            current_balance_minor: 0,
            active: 1,
            created_at: nowIso,
            updated_at: nowIso,
          },
          {
            id: `w_${uid}_mpesa`,
            household_id: hhId,
            owner_uid: uid,
            name: 'M-Pesa Wallet',
            wallet_type: 'mpesa',
            provider_name: 'Safaricom M-Pesa',
            account_ref: null,
            currency: 'KES',
            coa_account_code: '1020',
            opening_balance_minor: 0,
            current_balance_minor: 0,
            active: 1,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ],
        transactions: [],
        rules: [],
        bills: [],
        goals: [],
        goal_contributions: [],
        debts: [],
        debt_payments: [],
        budgets: [],
        effective_rules: defaultSeedEffectiveRules(nowIso),
      },
    },
  };
}

function loadLocalBundle(uid: string, username: string): LocalStoreBundle {
  if (typeof localStorage === 'undefined') {
    return createInitialLocalBundle(uid, username);
  }
  try {
    const raw = localStorage.getItem(uidKey(uid));
    if (raw) {
      const parsed = JSON.parse(raw) as LocalStoreBundle;
      if (parsed && Array.isArray(parsed.households) && parsed.by_household) {
        return parsed;
      }
    }
  } catch {
    // fall through to fresh bundle
  }
  const fresh = createInitialLocalBundle(uid, username);
  saveLocalBundle(uid, fresh);
  return fresh;
}

function saveLocalBundle(uid: string, bundle: LocalStoreBundle): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(uidKey(uid), JSON.stringify(bundle));
  } catch {
    // ignore quota errors
  }
}

function snapshotFromBundle(
  bundle: LocalStoreBundle,
  householdId?: string | null
): PersonalFinanceWorkspaceSnapshot {
  const hhId =
    (householdId && bundle.by_household[householdId] ? householdId : null) ||
    bundle.active_household_id ||
    bundle.households[0].id;
  const household =
    bundle.households.find((h) => h.id === hhId) || bundle.households[0];
  const data = bundle.by_household[household.id] || createInitialLocalBundle(household.owner_uid, 'User').by_household[`hh_${household.owner_uid}`];
  return {
    household,
    households: bundle.households,
    ...data,
  };
}

function shouldUseLocalFallback(err: unknown): boolean {
  if (err instanceof ApiHttpError) {
    return (
      err.status === 501 ||
      err.status === 404 ||
      err.status === 0 ||
      err.code === 'NOT_IMPLEMENTED' ||
      err.code === 'NETWORK_ERROR'
    );
  }
  return false;
}

export interface PfClientSession {
  token: string;
  uid: string;
  username: string;
}

export async function fetchPersonalFinanceWorkspace(
  session: PfClientSession,
  householdId?: string | null
): Promise<{ snapshot: PersonalFinanceWorkspaceSnapshot; mode: 'worker' | 'local' }> {
  const qs = householdId ? `?household_id=${encodeURIComponent(householdId)}` : '';
  try {
    const res = await v2Request<{ ok: boolean } & PersonalFinanceWorkspaceSnapshot>({
      method: 'GET',
      path: `/api/v2/personal-finance/workspace${qs}`,
      token: session.token,
    });
    const snapshot: PersonalFinanceWorkspaceSnapshot = {
      household: res.household,
      households: res.households,
      members: res.members,
      wallets: res.wallets,
      transactions: res.transactions,
      rules: res.rules,
      bills: res.bills,
      goals: res.goals,
      goal_contributions: res.goal_contributions,
      debts: res.debts,
      debt_payments: res.debt_payments,
      budgets: res.budgets,
      effective_rules: res.effective_rules,
    };
    return { snapshot, mode: 'worker' };
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    return { snapshot: snapshotFromBundle(bundle, householdId), mode: 'local' };
  }
}

export async function createPersonalHousehold(
  session: PfClientSession,
  name: string
): Promise<PersonalHousehold> {
  try {
    const res = await v2Request<{ ok: boolean; household: PersonalHousehold }>({
      method: 'POST',
      path: '/api/v2/personal-finance/households',
      token: session.token,
      idempotencyPrefix: 'pf_hh',
      body: { name },
    });
    return res.household;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const nowIso = new Date().toISOString();
    const id = localId('hh');
    const hh: PersonalHousehold = {
      id,
      name: name.trim(),
      owner_uid: session.uid,
      currency: 'KES',
      coa_business_id: `pf_${id}`,
      my_role: 'owner',
      created_at: nowIso,
      updated_at: nowIso,
    };
    bundle.households.push(hh);
    bundle.by_household[id] = {
      members: [
        {
          household_id: id,
          member_uid: session.uid,
          username: session.username,
          role: 'owner',
          invited_by: session.uid,
          active: 1,
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      wallets: [
        {
          id: localId('w'),
          household_id: id,
          owner_uid: session.uid,
          name: 'Household Cash',
          wallet_type: 'cash',
          provider_name: 'Cash',
          account_ref: null,
          currency: 'KES',
          coa_account_code: '1010',
          opening_balance_minor: 0,
          current_balance_minor: 0,
          active: 1,
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      transactions: [],
      rules: [],
      bills: [],
      goals: [],
      goal_contributions: [],
      debts: [],
      debt_payments: [],
      budgets: [],
      effective_rules: defaultSeedEffectiveRules(nowIso),
    };
    bundle.active_household_id = id;
    saveLocalBundle(session.uid, bundle);
    return hh;
  }
}

export async function upsertHouseholdMember(
  session: PfClientSession,
  input: { household_id: string; username: string; role: HouseholdRole; active?: boolean }
): Promise<PersonalHouseholdMember> {
  try {
    const res = await v2Request<{ ok: boolean; member: PersonalHouseholdMember }>({
      method: 'POST',
      path: '/api/v2/personal-finance/households/members',
      token: session.token,
      idempotencyPrefix: 'pf_mem',
      body: input,
    });
    return res.member;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const nowIso = new Date().toISOString();
    const existingIdx = data.members.findIndex(
      (m) => m.username.toLowerCase() === input.username.trim().toLowerCase()
    );
    const member: PersonalHouseholdMember = {
      household_id: input.household_id,
      member_uid: existingIdx >= 0 ? data.members[existingIdx].member_uid : localId('u'),
      username: input.username.trim(),
      role: input.role,
      invited_by: session.uid,
      active: input.active === false ? 0 : 1,
      created_at: existingIdx >= 0 ? data.members[existingIdx].created_at : nowIso,
      updated_at: nowIso,
    };
    if (existingIdx >= 0) {
      if (input.active === false) data.members.splice(existingIdx, 1);
      else data.members[existingIdx] = member;
    } else if (input.active !== false) {
      data.members.push(member);
    }
    saveLocalBundle(session.uid, bundle);
    return member;
  }
}

export async function upsertPersonalWallet(
  session: PfClientSession,
  input: {
    id?: string;
    household_id: string;
    name: string;
    wallet_type: WalletType;
    provider_name?: string;
    account_ref?: string;
    opening_balance_minor?: number;
  }
): Promise<PersonalWallet> {
  try {
    const res = await v2Request<{ ok: boolean; wallet: PersonalWallet }>({
      method: 'POST',
      path: '/api/v2/personal-finance/wallets',
      token: session.token,
      idempotencyPrefix: 'pf_wal',
      body: input,
    });
    return res.wallet;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const nowIso = new Date().toISOString();
    const openMinor = Math.max(0, Math.round(input.opening_balance_minor || 0));
    const wallet: PersonalWallet = {
      id: input.id || localId('w'),
      household_id: input.household_id,
      owner_uid: session.uid,
      name: input.name.trim(),
      wallet_type: input.wallet_type,
      provider_name: input.provider_name?.trim() || null,
      account_ref: input.account_ref?.trim() || null,
      currency: 'KES',
      coa_account_code: WALLET_COA_CODE_MAP[input.wallet_type],
      opening_balance_minor: openMinor,
      current_balance_minor: openMinor,
      active: 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const idx = data.wallets.findIndex((w) => w.id === wallet.id);
    if (idx >= 0) {
      data.wallets[idx] = { ...data.wallets[idx], name: wallet.name, wallet_type: wallet.wallet_type, provider_name: wallet.provider_name, account_ref: wallet.account_ref, updated_at: nowIso };
    } else {
      data.wallets.push(wallet);
    }
    saveLocalBundle(session.uid, bundle);
    return wallet;
  }
}

export async function recordPersonalTransaction(
  session: PfClientSession,
  input: {
    household_id: string;
    kind: 'income' | 'expense' | 'transfer';
    wallet_id: string;
    counterparty_wallet_id?: string | null;
    amount_minor: number;
    tx_date: string;
    category?: string | null;
    merchant_or_source: string;
    item_name?: string | null;
    quantity?: number;
    unit_of_measure?: string | null;
    unit_price_minor?: number | null;
    notes?: string | null;
    learn_rule?: boolean;
  }
): Promise<PersonalTransaction> {
  try {
    const res = await v2Request<{ ok: boolean; transaction: PersonalTransaction }>({
      method: 'POST',
      path: '/api/v2/personal-finance/transactions',
      token: session.token,
      idempotencyPrefix: 'pf_tx',
      body: input,
    });
    return res.transaction;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const hh = bundle.households.find((h) => h.id === input.household_id)!;
    const wallet = data.wallets.find((w) => w.id === input.wallet_id);
    if (!wallet) throw new Error('Wallet not found');
    const dest = input.counterparty_wallet_id
      ? data.wallets.find((w) => w.id === input.counterparty_wallet_id) || null
      : null;

    const nowIso = new Date().toISOString();
    const txId = localId('pftx');
    const journalId = localId('j_pf');
    let category = 'Wallet Transfer';
    let catSource: PersonalTransaction['categorization_source'] = 'manual';
    let ruleId: string | null = null;

    if (input.kind !== 'transfer') {
      const guess = categoriseTransaction({
        merchant_or_source: input.merchant_or_source,
        item_name: input.item_name,
        notes: input.notes,
        kind: input.kind,
        rules: data.rules,
      });
      if (input.category && input.category !== 'Auto') {
        category = input.category;
        catSource = 'manual';
      } else {
        category = guess.category;
        catSource = guess.source;
        ruleId = guess.rule_id;
      }

      if (input.learn_rule !== false && input.category && input.category !== 'Auto') {
        const patch = learnRuleFromMerchantCategory({
          existingRules: data.rules,
          merchant_or_source: input.merchant_or_source,
          tx_kind: input.kind,
          chosen_category: category,
          was_override: guess.category !== category,
        });
        if (patch) {
          if (patch.matchedRuleId) {
            const existingRule = data.rules.find((r) => r.id === patch.matchedRuleId);
            if (existingRule) {
              existingRule.category = patch.category;
              existingRule.priority = patch.priority;
              existingRule.confidence_hits = patch.confidence_hits;
              existingRule.learned_from_corrections = patch.learned_from_corrections;
              existingRule.last_used_at = nowIso;
              existingRule.updated_at = nowIso;
            }
          } else {
            data.rules.unshift({
              id: localId('pfrule'),
              household_id: input.household_id,
              owner_uid: session.uid,
              pattern: patch.pattern,
              match_type: patch.match_type,
              tx_kind: patch.tx_kind,
              category: patch.category,
              priority: patch.priority,
              confidence_hits: patch.confidence_hits,
              learned_from_corrections: patch.learned_from_corrections,
              active: 1,
              last_used_at: nowIso,
              created_at: nowIso,
              updated_at: nowIso,
            });
          }
        }
      }
    }

    // Enforce balanced double-entry journal even in offline/local mode
    buildPersonalFinanceBalancedEntry({
      journalId,
      coaBusinessId: hh.coa_business_id,
      txId,
      txDate: input.tx_date,
      kind: input.kind,
      amountMinor: input.amount_minor,
      wallet,
      counterpartyWallet: dest,
      category,
      merchantOrSource: input.merchant_or_source,
      actorUid: session.uid,
      createdAt: nowIso,
    });

    if (input.kind === 'income') {
      wallet.current_balance_minor += input.amount_minor;
    } else if (input.kind === 'expense') {
      wallet.current_balance_minor -= input.amount_minor;
    } else if (input.kind === 'transfer' && dest) {
      wallet.current_balance_minor -= input.amount_minor;
      dest.current_balance_minor += input.amount_minor;
    }

    const tx: PersonalTransaction = {
      id: txId,
      household_id: input.household_id,
      created_by_uid: session.uid,
      created_by_username: session.username,
      kind: input.kind,
      wallet_id: input.wallet_id,
      counterparty_wallet_id: input.counterparty_wallet_id || null,
      amount_minor: input.amount_minor,
      tx_date: input.tx_date,
      period_ym: periodYmFromDate(input.tx_date),
      category,
      merchant_or_source: input.merchant_or_source.trim(),
      item_name: input.item_name?.trim() || null,
      quantity: input.quantity && input.quantity > 0 ? input.quantity : 1,
      unit_of_measure: input.unit_of_measure?.trim() || null,
      unit_price_minor:
        input.unit_price_minor ??
        (input.item_name
          ? Math.round(input.amount_minor / Math.max(0.01, input.quantity || 1))
          : null),
      notes: input.notes?.trim() || null,
      categorization_source: catSource,
      rule_id: ruleId,
      journal_id: journalId,
      source_purchase_id: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    data.transactions.unshift(tx);
    saveLocalBundle(session.uid, bundle);
    return tx;
  }
}

export async function upsertCategoryRule(
  session: PfClientSession,
  input: {
    id?: string;
    household_id: string;
    pattern: string;
    match_type?: CategoryRuleMatchType;
    tx_kind?: 'expense' | 'income' | 'any';
    category: string;
    priority?: number;
    active?: boolean;
  }
): Promise<CategoryRule> {
  try {
    const res = await v2Request<{ ok: boolean; rule: CategoryRule }>({
      method: 'POST',
      path: '/api/v2/personal-finance/rules',
      token: session.token,
      idempotencyPrefix: 'pf_rule',
      body: input,
    });
    return res.rule;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const nowIso = new Date().toISOString();
    const rule: CategoryRule = {
      id: input.id || localId('pfrule'),
      household_id: input.household_id,
      owner_uid: session.uid,
      pattern: input.pattern.trim(),
      match_type: input.match_type || 'contains',
      tx_kind: input.tx_kind || 'expense',
      category: input.category,
      priority: input.priority ?? 120,
      confidence_hits: 1,
      learned_from_corrections: 0,
      active: input.active === false ? 0 : 1,
      last_used_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const idx = data.rules.findIndex((r) => r.id === rule.id);
    if (idx >= 0) {
      if (input.active === false) data.rules.splice(idx, 1);
      else data.rules[idx] = rule;
    } else if (input.active !== false) {
      data.rules.unshift(rule);
    }
    saveLocalBundle(session.uid, bundle);
    return rule;
  }
}

export async function upsertRecurringBill(
  session: PfClientSession,
  input: {
    id?: string;
    household_id: string;
    title: string;
    kind?: 'bill' | 'subscription' | 'income';
    category: string;
    merchant_or_source: string;
    amount_minor: number;
    cadence: BillCadence;
    next_due_date: string;
    reminder_days_before?: number;
    wallet_id?: string | null;
    detected_from_history?: boolean;
    status?: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  }
): Promise<RecurringBill> {
  try {
    const res = await v2Request<{ ok: boolean; bill: RecurringBill }>({
      method: 'POST',
      path: '/api/v2/personal-finance/bills',
      token: session.token,
      idempotencyPrefix: 'pf_bill',
      body: input,
    });
    return res.bill;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const nowIso = new Date().toISOString();
    const bill: RecurringBill = {
      id: input.id || localId('pfbill'),
      household_id: input.household_id,
      owner_uid: session.uid,
      title: input.title.trim(),
      kind: input.kind || 'bill',
      category: input.category,
      merchant_or_source: input.merchant_or_source.trim(),
      amount_minor: input.amount_minor,
      cadence: input.cadence,
      next_due_date: input.next_due_date,
      reminder_days_before: input.reminder_days_before ?? 3,
      wallet_id: input.wallet_id || null,
      last_paid_date: null,
      detected_from_history: input.detected_from_history ? 1 : 0,
      status: input.status || 'ACTIVE',
      created_at: nowIso,
      updated_at: nowIso,
    };
    const idx = data.bills.findIndex((b) => b.id === bill.id);
    if (idx >= 0) data.bills[idx] = bill;
    else data.bills.push(bill);
    saveLocalBundle(session.uid, bundle);
    return bill;
  }
}

export async function payRecurringBill(
  session: PfClientSession,
  input: {
    bill_id: string;
    household_id: string;
    wallet_id: string;
    amount_minor?: number;
    tx_date?: string;
  }
): Promise<RecurringBill> {
  try {
    const res = await v2Request<{ ok: boolean; bill: RecurringBill }>({
      method: 'POST',
      path: `/api/v2/personal-finance/bills/${encodeURIComponent(input.bill_id)}/pay`,
      token: session.token,
      idempotencyPrefix: 'pf_bpay',
      body: input,
    });
    return res.bill;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const hh = bundle.households.find((h) => h.id === input.household_id)!;
    const bill = data.bills.find((b) => b.id === input.bill_id);
    const wallet = data.wallets.find((w) => w.id === input.wallet_id);
    if (!bill || !wallet) throw new Error('Bill or wallet not found');
    const amountMinor = input.amount_minor ?? bill.amount_minor;
    const paidDate = input.tx_date || new Date().toISOString().slice(0, 10);
    const nextDue = computeNextBillDueDate(bill.next_due_date || paidDate, bill.cadence);
    const nowIso = new Date().toISOString();
    const txId = localId('pftx');
    const journalId = localId('j_pf');
    const kind = bill.kind === 'income' ? 'income' : 'bill_payment';

    buildPersonalFinanceBalancedEntry({
      journalId,
      coaBusinessId: hh.coa_business_id,
      txId,
      txDate: paidDate,
      kind,
      amountMinor,
      wallet,
      category: bill.category,
      merchantOrSource: bill.merchant_or_source || bill.title,
      actorUid: session.uid,
      createdAt: nowIso,
    });

    wallet.current_balance_minor += kind === 'income' ? amountMinor : -amountMinor;
    bill.last_paid_date = paidDate;
    bill.next_due_date = nextDue;
    bill.updated_at = nowIso;
    data.transactions.unshift({
      id: txId,
      household_id: input.household_id,
      created_by_uid: session.uid,
      created_by_username: session.username,
      kind,
      wallet_id: wallet.id,
      counterparty_wallet_id: null,
      amount_minor: amountMinor,
      tx_date: paidDate,
      period_ym: periodYmFromDate(paidDate),
      category: bill.category,
      merchant_or_source: bill.merchant_or_source || bill.title,
      item_name: bill.title,
      quantity: 1,
      unit_of_measure: 'cycle',
      unit_price_minor: amountMinor,
      notes: `Recurring bill payment (${bill.cadence})`,
      categorization_source: 'manual',
      rule_id: null,
      journal_id: journalId,
      source_purchase_id: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    saveLocalBundle(session.uid, bundle);
    return bill;
  }
}

export async function upsertSavingsGoal(
  session: PfClientSession,
  input: {
    id?: string;
    household_id: string;
    title: string;
    target_minor: number;
    current_minor?: number;
    target_date?: string | null;
    monthly_target_minor?: number;
    linked_wallet_id?: string | null;
  }
): Promise<SavingsGoal> {
  try {
    const res = await v2Request<{ ok: boolean; goal: SavingsGoal }>({
      method: 'POST',
      path: '/api/v2/personal-finance/goals',
      token: session.token,
      idempotencyPrefix: 'pf_goal',
      body: input,
    });
    return res.goal;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const nowIso = new Date().toISOString();
    const cur = Math.max(0, input.current_minor ?? 0);
    const goal: SavingsGoal = {
      id: input.id || localId('pfgoal'),
      household_id: input.household_id,
      owner_uid: session.uid,
      title: input.title.trim(),
      target_minor: input.target_minor,
      current_minor: cur,
      target_date: input.target_date || null,
      monthly_target_minor: input.monthly_target_minor || 0,
      linked_wallet_id: input.linked_wallet_id || null,
      status: cur >= input.target_minor ? 'COMPLETED' : 'ACTIVE',
      created_at: nowIso,
      updated_at: nowIso,
    };
    const idx = data.goals.findIndex((g) => g.id === goal.id);
    if (idx >= 0) data.goals[idx] = { ...data.goals[idx], ...goal, current_minor: data.goals[idx].current_minor };
    else data.goals.unshift(goal);
    saveLocalBundle(session.uid, bundle);
    return goal;
  }
}

export async function contributeSavingsGoal(
  session: PfClientSession,
  input: {
    goal_id: string;
    household_id: string;
    wallet_id: string;
    amount_minor: number;
    direction?: 'CONTRIBUTE' | 'WITHDRAW';
    tx_date?: string;
    notes?: string;
  }
): Promise<SavingsGoal> {
  try {
    const res = await v2Request<{ ok: boolean; goal: SavingsGoal }>({
      method: 'POST',
      path: `/api/v2/personal-finance/goals/${encodeURIComponent(input.goal_id)}/contribute`,
      token: session.token,
      idempotencyPrefix: 'pf_gcon',
      body: input,
    });
    return res.goal;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const hh = bundle.households.find((h) => h.id === input.household_id)!;
    const goal = data.goals.find((g) => g.id === input.goal_id);
    const wallet = data.wallets.find((w) => w.id === input.wallet_id);
    if (!goal || !wallet) throw new Error('Goal or wallet not found');
    const dir = input.direction === 'WITHDRAW' ? 'WITHDRAW' : 'CONTRIBUTE';
    const txDate = input.tx_date || new Date().toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();
    const contribId = localId('pfgc');
    const journalId = localId('j_pf');

    buildPersonalFinanceBalancedEntry({
      journalId,
      coaBusinessId: hh.coa_business_id,
      txId: contribId,
      txDate,
      kind: dir === 'CONTRIBUTE' ? 'goal_contribution' : 'goal_withdrawal',
      amountMinor: input.amount_minor,
      wallet,
      category: 'Savings & Chamas',
      merchantOrSource: goal.title,
      actorUid: session.uid,
      createdAt: nowIso,
    });

    goal.current_minor =
      dir === 'CONTRIBUTE'
        ? goal.current_minor + input.amount_minor
        : Math.max(0, goal.current_minor - input.amount_minor);
    goal.status = goal.current_minor >= goal.target_minor ? 'COMPLETED' : 'ACTIVE';
    goal.updated_at = nowIso;
    wallet.current_balance_minor += dir === 'CONTRIBUTE' ? -input.amount_minor : input.amount_minor;
    const contrib: GoalContribution = {
      id: contribId,
      household_id: input.household_id,
      goal_id: goal.id,
      wallet_id: wallet.id,
      amount_minor: input.amount_minor,
      tx_date: txDate,
      direction: dir,
      notes: input.notes || null,
      journal_id: journalId,
      created_by_uid: session.uid,
      created_at: nowIso,
    };
    data.goal_contributions.unshift(contrib);
    saveLocalBundle(session.uid, bundle);
    return goal;
  }
}

export async function upsertDebtAccount(
  session: PfClientSession,
  input: {
    id?: string;
    household_id: string;
    lender: string;
    title: string;
    debt_type: DebtType;
    principal_minor: number;
    balance_minor?: number;
    apr_bps: number;
    min_payment_minor: number;
    due_day_of_month?: number;
    linked_wallet_id?: string | null;
  }
): Promise<DebtAccount> {
  try {
    const res = await v2Request<{ ok: boolean; debt: DebtAccount }>({
      method: 'POST',
      path: '/api/v2/personal-finance/debts',
      token: session.token,
      idempotencyPrefix: 'pf_debt',
      body: input,
    });
    return res.debt;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const nowIso = new Date().toISOString();
    const bal = input.balance_minor ?? input.principal_minor;
    const debt: DebtAccount = {
      id: input.id || localId('pfdebt'),
      household_id: input.household_id,
      owner_uid: session.uid,
      lender: input.lender.trim(),
      title: input.title.trim(),
      debt_type: input.debt_type,
      principal_minor: input.principal_minor,
      balance_minor: bal,
      apr_bps: input.apr_bps,
      min_payment_minor: input.min_payment_minor,
      due_day_of_month: input.due_day_of_month ?? 5,
      linked_wallet_id: input.linked_wallet_id || null,
      status: bal === 0 ? 'PAID_OFF' : 'ACTIVE',
      created_at: nowIso,
      updated_at: nowIso,
    };
    const idx = data.debts.findIndex((d) => d.id === debt.id);
    if (idx >= 0) data.debts[idx] = { ...data.debts[idx], ...debt };
    else data.debts.unshift(debt);
    saveLocalBundle(session.uid, bundle);
    return debt;
  }
}

export async function payDebtAccount(
  session: PfClientSession,
  input: {
    debt_id: string;
    household_id: string;
    wallet_id: string;
    amount_minor: number;
    interest_minor?: number;
    tx_date?: string;
    notes?: string;
  }
): Promise<DebtAccount> {
  try {
    const res = await v2Request<{ ok: boolean; debt: DebtAccount }>({
      method: 'POST',
      path: `/api/v2/personal-finance/debts/${encodeURIComponent(input.debt_id)}/pay`,
      token: session.token,
      idempotencyPrefix: 'pf_dpay',
      body: input,
    });
    return res.debt;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const hh = bundle.households.find((h) => h.id === input.household_id)!;
    const debt = data.debts.find((d) => d.id === input.debt_id);
    const wallet = data.wallets.find((w) => w.id === input.wallet_id);
    if (!debt || !wallet) throw new Error('Debt or wallet not found');

    const defaultInterest = Math.min(
      input.amount_minor,
      Math.round((debt.balance_minor * debt.apr_bps) / (10_000 * 12))
    );
    const interest = Math.min(input.amount_minor, input.interest_minor ?? defaultInterest);
    const principal = Math.min(debt.balance_minor, Math.max(0, input.amount_minor - interest));
    const adjInterest = input.amount_minor - principal;
    const txDate = input.tx_date || new Date().toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();
    const payId = localId('pfdp');
    const txId = localId('pftx');
    const journalId = localId('j_pf');

    buildPersonalFinanceBalancedEntry({
      journalId,
      coaBusinessId: hh.coa_business_id,
      txId: payId,
      txDate,
      kind: 'debt_payment',
      amountMinor: input.amount_minor,
      wallet,
      category: 'Debt Service',
      merchantOrSource: `${debt.lender} · ${debt.title}`,
      principalMinor: principal,
      interestMinor: adjInterest,
      actorUid: session.uid,
      createdAt: nowIso,
    });

    debt.balance_minor = Math.max(0, debt.balance_minor - principal);
    debt.status = debt.balance_minor === 0 ? 'PAID_OFF' : 'ACTIVE';
    debt.updated_at = nowIso;
    wallet.current_balance_minor -= input.amount_minor;
    const payRow: DebtPayment = {
      id: payId,
      household_id: input.household_id,
      debt_id: debt.id,
      wallet_id: wallet.id,
      amount_minor: input.amount_minor,
      principal_minor: principal,
      interest_minor: adjInterest,
      tx_date: txDate,
      notes: input.notes || null,
      journal_id: journalId,
      created_by_uid: session.uid,
      created_at: nowIso,
    };
    data.debt_payments.unshift(payRow);
    data.transactions.unshift({
      id: txId,
      household_id: input.household_id,
      created_by_uid: session.uid,
      created_by_username: session.username,
      kind: 'debt_payment',
      wallet_id: wallet.id,
      counterparty_wallet_id: null,
      amount_minor: input.amount_minor,
      tx_date: txDate,
      period_ym: periodYmFromDate(txDate),
      category: 'Debt Service',
      merchant_or_source: debt.lender,
      item_name: debt.title,
      quantity: 1,
      unit_of_measure: 'payment',
      unit_price_minor: input.amount_minor,
      notes: input.notes || `Principal ${principal} / Interest ${adjInterest}`,
      categorization_source: 'manual',
      rule_id: null,
      journal_id: journalId,
      source_purchase_id: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    saveLocalBundle(session.uid, bundle);
    return debt;
  }
}

export async function upsertSharedBudget(
  session: PfClientSession,
  input: {
    household_id: string;
    category: string;
    period_ym: string;
    limit_minor: number;
    alert_threshold_bps?: number;
    rollover_enabled?: boolean;
    notes?: string;
  }
): Promise<SharedBudget> {
  try {
    const res = await v2Request<{ ok: boolean; budget: SharedBudget }>({
      method: 'POST',
      path: '/api/v2/personal-finance/budgets',
      token: session.token,
      idempotencyPrefix: 'pf_bud',
      body: input,
    });
    return res.budget;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const nowIso = new Date().toISOString();
    const idx = data.budgets.findIndex(
      (b) => b.category === input.category && b.period_ym === input.period_ym
    );
    const budget: SharedBudget = {
      id: idx >= 0 ? data.budgets[idx].id : localId('pfbud'),
      household_id: input.household_id,
      owner_uid: session.uid,
      category: input.category,
      period_ym: input.period_ym,
      limit_minor: input.limit_minor,
      alert_threshold_bps: input.alert_threshold_bps ?? 8000,
      rollover_enabled: input.rollover_enabled ? 1 : 0,
      notes: input.notes || null,
      created_by_uid: session.uid,
      created_at: idx >= 0 ? data.budgets[idx].created_at : nowIso,
      updated_at: nowIso,
    };
    if (idx >= 0) data.budgets[idx] = budget;
    else data.budgets.push(budget);
    saveLocalBundle(session.uid, bundle);
    return budget;
  }
}

export async function upsertEffectiveFinanceRule(
  session: PfClientSession,
  input: {
    household_id: string;
    rule_key: PersonalFinanceRuleKey;
    value_int: number;
    unit: string;
    effective_from: string;
    effective_to?: string | null;
    verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
    notes?: string;
  }
): Promise<EffectiveFinanceRule> {
  try {
    const res = await v2Request<{ ok: boolean; rule: EffectiveFinanceRule }>({
      method: 'POST',
      path: '/api/v2/personal-finance/effective-rules',
      token: session.token,
      idempotencyPrefix: 'pf_erul',
      body: input,
    });
    return res.rule;
  } catch (err) {
    if (!shouldUseLocalFallback(err)) throw err;
    const bundle = loadLocalBundle(session.uid, session.username);
    const data = bundle.by_household[input.household_id];
    const nowIso = new Date().toISOString();
    const idx = data.effective_rules.findIndex(
      (r) =>
        r.household_id === input.household_id &&
        r.rule_key === input.rule_key &&
        r.effective_from === input.effective_from
    );
    const rule: EffectiveFinanceRule = {
      id: idx >= 0 ? data.effective_rules[idx].id : localId('pfer'),
      household_id: input.household_id,
      rule_key: input.rule_key,
      value_int: input.value_int,
      unit: input.unit,
      effective_from: input.effective_from,
      effective_to: input.effective_to || null,
      verification_status: input.verification_status,
      notes: input.notes || null,
      updated_by: session.uid,
      created_at: idx >= 0 ? data.effective_rules[idx].created_at : nowIso,
      updated_at: nowIso,
    };
    if (idx >= 0) data.effective_rules[idx] = rule;
    else data.effective_rules.unshift(rule);
    saveLocalBundle(session.uid, bundle);
    return rule;
  }
}
