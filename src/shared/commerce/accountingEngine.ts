import { buildBalancedJournalEntry, periodYmFromDate } from '../erpAccounting.ts';
import type { PostingJournalInput, PostingLineInput } from '../accounting/posting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type { ErpCurrencyCode, ErpJournalSourceType } from '../types.ts';
import { asIntMinor } from './pricingEngine.ts';

export const COMMERCE_ACCOUNTS = {
  CASH: '1010',
  MPESA: '1020',
  BANK: '1030',
  AR: '1100',
  INVENTORY: '1300',
  VAN_STOCK: '1330',
  VAT_OUTPUT: '2100',
  COMMISSIONS_PAYABLE: '2215',
  LOYALTY_GIFT_LIABILITY: '2320',
  LAYAWAY_DEPOSIT_LIABILITY: '2330',
  SALES_REVENUE: '4010',
  SALES_RETURNS: '4030',
  PROMO_DISCOUNT_CONTRA: '4035',
  INVENTORY_OVERAGE_INCOME: '4130',
  COGS: '5010',
  SHRINKAGE: '5105',
  COMMISSION_EXPENSE: '5215',
  LOYALTY_EXPENSE: '5265',
} as const;

export function resolveCommerceTenderAccount(paymentMethod: string): string {
  const pm = String(paymentMethod || 'cash').trim().toLowerCase();
  if (pm === 'mpesa' || pm === 'm-pesa' || pm === 'wallet') return COMMERCE_ACCOUNTS.MPESA;
  if (pm === 'bank' || pm === 'card' || pm === 'pdq' || pm === 'eft') return COMMERCE_ACCOUNTS.BANK;
  if (pm === 'credit' || pm === 'ar' || pm === 'invoice') return COMMERCE_ACCOUNTS.AR;
  return COMMERCE_ACCOUNTS.CASH;
}

function assertJournalViaErpEngine(input: PostingJournalInput): PostingJournalInput {
  // Always route through the canonical shared balancing assertion in erpAccounting.ts
  const linesForAssertion = input.lines.map((l) => ({
    account_code: l.account_code,
    debit_kes: l.debit_minor ? minorToKes(l.debit_minor) : Number(l.debit_kes || 0),
    credit_kes: l.credit_minor ? minorToKes(l.credit_minor) : Number(l.credit_kes || 0),
    ...(l.line_memo ? { line_memo: l.line_memo } : {}),
    ...(l.dimension_tag ? { dimension_tag: l.dimension_tag } : {}),
  }));
  buildBalancedJournalEntry({
    id: input.id || `chk_${input.source_id}`,
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    currency: (input.currency || 'KES') as ErpCurrencyCode,
    fx_rate: input.fx_rate ?? 1,
    created_by: input.created_by,
    created_at: input.created_at || new Date().toISOString(),
    lines: linesForAssertion,
  });
  // Verify integer minor balance strictly
  const sumD = input.lines.reduce((s, l) => s + asIntMinor(l.debit_minor), 0);
  const sumC = input.lines.reduce((s, l) => s + asIntMinor(l.credit_minor), 0);
  if (sumD !== sumC || sumD <= 0) {
    throw new Error(
      `Integer minor journal mismatch (${input.source_type}): debit=${sumD} credit=${sumC}`
    );
  }
  return input;
}

export function buildCommerceSaleJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  order_id: string;
  order_no: string;
  order_date: string;
  payment_method: string;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  promo_and_coupon_minor: number;
  loyalty_redeem_minor: number;
  gift_card_applied_minor: number;
  layaway_applied_minor: number;
  cash_settled_minor: number;
  cogs_minor: number;
  actor_uid?: string;
}): PostingJournalInput {
  const taxableMinor = Math.max(0, asIntMinor(opts.taxable_minor));
  const taxMinor = Math.max(0, asIntMinor(opts.tax_minor));
  const totalMinor = Math.max(0, asIntMinor(opts.total_minor));
  const cashSettled = Math.max(0, asIntMinor(opts.cash_settled_minor));
  const loyaltyRedeem = Math.max(0, asIntMinor(opts.loyalty_redeem_minor));
  const giftApplied = Math.max(0, asIntMinor(opts.gift_card_applied_minor));
  const layawayApplied = Math.max(0, asIntMinor(opts.layaway_applied_minor));
  const cogsMinor = Math.max(0, asIntMinor(opts.cogs_minor));

  const promoGross = Math.max(0, asIntMinor(opts.promo_and_coupon_minor));
  const promoExVat =
    promoGross > 0 && totalMinor > 0
      ? Math.round((promoGross * taxableMinor) / totalMinor)
      : promoGross;

  const lines: PostingLineInput[] = [];
  const tenderAccount = resolveCommerceTenderAccount(opts.payment_method);

  if (cashSettled > 0) {
    lines.push({
      account_code: tenderAccount,
      debit_minor: cashSettled,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Settlement (${opts.payment_method}) for ${opts.order_no}`,
    });
  }
  if (loyaltyRedeem > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.LOYALTY_GIFT_LIABILITY,
      debit_minor: loyaltyRedeem,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Loyalty points redeemed on ${opts.order_no}`,
    });
  }
  if (giftApplied > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.LOYALTY_GIFT_LIABILITY,
      debit_minor: giftApplied,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Gift card redeemed on ${opts.order_no}`,
    });
  }
  if (layawayApplied > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.LAYAWAY_DEPOSIT_LIABILITY,
      debit_minor: layawayApplied,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Layaway / deposit applied on ${opts.order_no}`,
    });
  }
  if (promoExVat > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.PROMO_DISCOUNT_CONTRA,
      debit_minor: promoExVat,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Promotions & coupons discount on ${opts.order_no}`,
    });
  }

  const grossSalesCredit = taxableMinor + promoExVat;
  if (grossSalesCredit > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.SALES_REVENUE,
      debit_minor: 0,
      credit_minor: grossSalesCredit,
      branch_id: opts.branch_id,
      line_memo: `Merchandise sales revenue (${opts.order_no})`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.VAT_OUTPUT,
      debit_minor: 0,
      credit_minor: taxMinor,
      branch_id: opts.branch_id,
      line_memo: `Output VAT on ${opts.order_no}`,
    });
  }

  if (cogsMinor > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.COGS,
      debit_minor: cogsMinor,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `COGS on ${opts.order_no}`,
    });
    lines.push({
      account_code: COMMERCE_ACCOUNTS.INVENTORY,
      debit_minor: 0,
      credit_minor: cogsMinor,
      branch_id: opts.branch_id,
      line_memo: `Inventory issued for ${opts.order_no}`,
    });
  }

  return assertJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.order_date,
    source_type: 'COMMERCE_SALE',
    source_id: opts.order_id,
    memo: `Commerce order ${opts.order_no} (${periodYmFromDate(opts.order_date)})`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines,
  });
}

export function buildCommerceReturnExchangeJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  return_id: string;
  return_no: string;
  return_kind: 'RETURN' | 'EXCHANGE';
  return_date: string;
  refund_method: string;
  reason_code: string;
  shrinkage_account_code: string;
  return_subtotal_minor: number;
  return_tax_minor: number;
  return_total_minor: number;
  restock_cost_minor: number;
  shrinkage_cost_minor: number;
  exchange_subtotal_minor: number;
  exchange_tax_minor: number;
  exchange_total_minor: number;
  exchange_cogs_minor: number;
  actor_uid?: string;
}): PostingJournalInput {
  const lines: PostingLineInput[] = [];
  const retSub = Math.max(0, asIntMinor(opts.return_subtotal_minor));
  const retTax = Math.max(0, asIntMinor(opts.return_tax_minor));
  const retTotal = Math.max(0, asIntMinor(opts.return_total_minor));
  const restockCost = Math.max(0, asIntMinor(opts.restock_cost_minor));
  const shrinkCost = Math.max(0, asIntMinor(opts.shrinkage_cost_minor));

  const exSub = Math.max(0, asIntMinor(opts.exchange_subtotal_minor));
  const exTax = Math.max(0, asIntMinor(opts.exchange_tax_minor));
  const exTotal = Math.max(0, asIntMinor(opts.exchange_total_minor));
  const exCogs = Math.max(0, asIntMinor(opts.exchange_cogs_minor));

  if (retSub > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.SALES_RETURNS,
      debit_minor: retSub,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Return (${opts.reason_code}) ${opts.return_no}`,
    });
  }
  if (retTax > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.VAT_OUTPUT,
      debit_minor: retTax,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `VAT reversal on ${opts.return_no}`,
    });
  }

  if (exSub > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.SALES_REVENUE,
      debit_minor: 0,
      credit_minor: exSub,
      branch_id: opts.branch_id,
      line_memo: `Replacement exchange revenue on ${opts.return_no}`,
    });
  }
  if (exTax > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.VAT_OUTPUT,
      debit_minor: 0,
      credit_minor: exTax,
      branch_id: opts.branch_id,
      line_memo: `Exchange output VAT on ${opts.return_no}`,
    });
  }

  const tenderAccount = resolveCommerceTenderAccount(opts.refund_method);
  const netDiff = retTotal - exTotal;
  if (netDiff > 0) {
    lines.push({
      account_code: tenderAccount,
      debit_minor: 0,
      credit_minor: netDiff,
      branch_id: opts.branch_id,
      line_memo: `Net customer refund (${opts.refund_method}) for ${opts.return_no}`,
    });
  } else if (netDiff < 0) {
    lines.push({
      account_code: tenderAccount,
      debit_minor: Math.abs(netDiff),
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Net exchange top-up (${opts.refund_method}) for ${opts.return_no}`,
    });
  }

  const totalRetCost = restockCost + shrinkCost;
  if (restockCost > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.INVENTORY,
      debit_minor: restockCost,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Restocked returned goods (${opts.return_no})`,
    });
  }
  if (shrinkCost > 0) {
    lines.push({
      account_code: opts.shrinkage_account_code || COMMERCE_ACCOUNTS.SHRINKAGE,
      debit_minor: shrinkCost,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Non-restockable write-off (${opts.reason_code})`,
    });
  }
  if (totalRetCost > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.COGS,
      debit_minor: 0,
      credit_minor: totalRetCost,
      branch_id: opts.branch_id,
      line_memo: `COGS reversal on return (${opts.return_no})`,
    });
  }

  if (exCogs > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.COGS,
      debit_minor: exCogs,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Replacement stock COGS (${opts.return_no})`,
    });
    lines.push({
      account_code: COMMERCE_ACCOUNTS.INVENTORY,
      debit_minor: 0,
      credit_minor: exCogs,
      branch_id: opts.branch_id,
      line_memo: `Replacement stock issued (${opts.return_no})`,
    });
  }

  const sourceType: ErpJournalSourceType =
    opts.return_kind === 'EXCHANGE' ? 'COMMERCE_EXCHANGE' : 'COMMERCE_RETURN';

  return assertJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.return_date,
    source_type: sourceType,
    source_id: opts.return_id,
    memo: `${opts.return_kind} ${opts.return_no} (${opts.reason_code})`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines,
  });
}

export function buildCommissionAccrualJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  commission_id: string;
  rep_name: string;
  entry_date: string;
  commission_minor: number;
  source_ref: string;
  actor_uid?: string;
}): PostingJournalInput {
  const amt = Math.max(0, asIntMinor(opts.commission_minor));
  return assertJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'COMMISSION_ACCRUAL',
    source_id: opts.commission_id,
    memo: `Commission accrual for ${opts.rep_name} (${opts.source_ref})`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines: [
      {
        account_code: COMMERCE_ACCOUNTS.COMMISSION_EXPENSE,
        debit_minor: amt,
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: `Sales rep commission (${opts.rep_name})`,
      },
      {
        account_code: COMMERCE_ACCOUNTS.COMMISSIONS_PAYABLE,
        debit_minor: 0,
        credit_minor: amt,
        branch_id: opts.branch_id,
        line_memo: `Commission payable (${opts.rep_name})`,
      },
    ],
  });
}

export function buildCommissionPayoutJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  commission_id: string;
  rep_name: string;
  paid_date: string;
  payment_method: string;
  commission_minor: number;
  actor_uid?: string;
}): PostingJournalInput {
  const amt = Math.max(0, asIntMinor(opts.commission_minor));
  const tenderAccount = resolveCommerceTenderAccount(opts.payment_method);
  return assertJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.paid_date,
    source_type: 'COMMISSION_PAYOUT',
    source_id: opts.commission_id,
    memo: `Commission payout to ${opts.rep_name} via ${opts.payment_method}`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines: [
      {
        account_code: COMMERCE_ACCOUNTS.COMMISSIONS_PAYABLE,
        debit_minor: amt,
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: `Settle commission payable (${opts.rep_name})`,
      },
      {
        account_code: tenderAccount,
        debit_minor: 0,
        credit_minor: amt,
        branch_id: opts.branch_id,
        line_memo: `Commission disbursement (${opts.payment_method})`,
      },
    ],
  });
}

export function buildVanLoadJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  load_id: string;
  load_no: string;
  load_date: string;
  loaded_cost_minor: number;
  actor_uid?: string;
}): PostingJournalInput {
  const amt = Math.max(0, asIntMinor(opts.loaded_cost_minor));
  return assertJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.load_date,
    source_type: 'VAN_LOAD',
    source_id: opts.load_id,
    memo: `Van stock load ${opts.load_no}`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines: [
      {
        account_code: COMMERCE_ACCOUNTS.VAN_STOCK,
        debit_minor: amt,
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: `Stock issued to van ${opts.load_no}`,
      },
      {
        account_code: COMMERCE_ACCOUNTS.INVENTORY,
        debit_minor: 0,
        credit_minor: amt,
        branch_id: opts.branch_id,
        line_memo: `Warehouse inventory transferred to van ${opts.load_no}`,
      },
    ],
  });
}

export function buildVanSaleJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  sale_id: string;
  sale_no: string;
  load_no: string;
  sale_date: string;
  payment_method: string;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
  actor_uid?: string;
}): PostingJournalInput {
  const taxable = Math.max(0, asIntMinor(opts.taxable_minor));
  const tax = Math.max(0, asIntMinor(opts.tax_minor));
  const total = Math.max(0, asIntMinor(opts.total_minor));
  const cogs = Math.max(0, asIntMinor(opts.cogs_minor));
  const tenderAccount = resolveCommerceTenderAccount(opts.payment_method);

  const lines: PostingLineInput[] = [];
  if (total > 0) {
    lines.push({
      account_code: tenderAccount,
      debit_minor: total,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Van sale ${opts.sale_no} (${opts.payment_method})`,
    });
  }
  if (taxable > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.SALES_REVENUE,
      debit_minor: 0,
      credit_minor: taxable,
      branch_id: opts.branch_id,
      line_memo: `Van route revenue (${opts.load_no})`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.VAT_OUTPUT,
      debit_minor: 0,
      credit_minor: tax,
      branch_id: opts.branch_id,
      line_memo: `Van sale output VAT (${opts.sale_no})`,
    });
  }
  if (cogs > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.COGS,
      debit_minor: cogs,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Van sale COGS (${opts.sale_no})`,
    });
    lines.push({
      account_code: COMMERCE_ACCOUNTS.VAN_STOCK,
      debit_minor: 0,
      credit_minor: cogs,
      branch_id: opts.branch_id,
      line_memo: `Relief of van route stock (${opts.load_no})`,
    });
  }

  return assertJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.sale_date,
    source_type: 'VAN_SALE',
    source_id: opts.sale_id,
    memo: `Van sale ${opts.sale_no} on ${opts.load_no}`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines,
  });
}

export function buildVanReturnJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  load_id: string;
  load_no: string;
  return_date: string;
  good_return_cost_minor: number;
  damaged_cost_minor: number;
  actor_uid?: string;
}): PostingJournalInput {
  const goodCost = Math.max(0, asIntMinor(opts.good_return_cost_minor));
  const dmgCost = Math.max(0, asIntMinor(opts.damaged_cost_minor));
  const total = goodCost + dmgCost;
  const lines: PostingLineInput[] = [];
  if (goodCost > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.INVENTORY,
      debit_minor: goodCost,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Unsold van stock returned (${opts.load_no})`,
    });
  }
  if (dmgCost > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.SHRINKAGE,
      debit_minor: dmgCost,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Damaged van stock written off (${opts.load_no})`,
    });
  }
  lines.push({
    account_code: COMMERCE_ACCOUNTS.VAN_STOCK,
    debit_minor: 0,
    credit_minor: total,
    branch_id: opts.branch_id,
    line_memo: `Clear returned van stock (${opts.load_no})`,
  });

  return assertJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.return_date,
    source_type: 'VAN_RETURN',
    source_id: opts.load_id,
    memo: `Van stock return ${opts.load_no}`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines,
  });
}

export function buildVanReconcileJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  load_id: string;
  load_no: string;
  reconcile_date: string;
  cash_variance_minor: number; // remitted - expected (negative = shortage, positive = overage)
  stock_variance_cost_minor: number; // >0 = missing stock cost
  actor_uid?: string;
}): PostingJournalInput | null {
  const cashVar = asIntMinor(opts.cash_variance_minor);
  const stockVar = Math.max(0, asIntMinor(opts.stock_variance_cost_minor));
  const lines: PostingLineInput[] = [];

  if (cashVar < 0) {
    const short = Math.abs(cashVar);
    lines.push({
      account_code: COMMERCE_ACCOUNTS.SHRINKAGE,
      debit_minor: short,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Van route cash shortage (${opts.load_no})`,
    });
    lines.push({
      account_code: COMMERCE_ACCOUNTS.CASH,
      debit_minor: 0,
      credit_minor: short,
      branch_id: opts.branch_id,
      line_memo: `Van route cash variance offset (${opts.load_no})`,
    });
  } else if (cashVar > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.CASH,
      debit_minor: cashVar,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Van route cash overage (${opts.load_no})`,
    });
    lines.push({
      account_code: COMMERCE_ACCOUNTS.INVENTORY_OVERAGE_INCOME,
      debit_minor: 0,
      credit_minor: cashVar,
      branch_id: opts.branch_id,
      line_memo: `Van route cash overage income (${opts.load_no})`,
    });
  }

  if (stockVar > 0) {
    lines.push({
      account_code: COMMERCE_ACCOUNTS.SHRINKAGE,
      debit_minor: stockVar,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `Van route stock shortage (${opts.load_no})`,
    });
    lines.push({
      account_code: COMMERCE_ACCOUNTS.VAN_STOCK,
      debit_minor: 0,
      credit_minor: stockVar,
      branch_id: opts.branch_id,
      line_memo: `Clear missing van stock (${opts.load_no})`,
    });
  }

  if (lines.length === 0) return null;

  return assertJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.reconcile_date,
    source_type: 'VAN_RECONCILE',
    source_id: opts.load_id,
    memo: `Van route reconciliation ${opts.load_no}`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines,
  });
}
