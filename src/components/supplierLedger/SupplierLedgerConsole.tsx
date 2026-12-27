import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Landmark,
  Layers,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Truck,
} from 'lucide-react';
import { governanceApi } from '../../lib/governanceApi.ts';
import {
  createApB2cIntent,
  createApBill,
  createApCreditNote,
  createApPayment,
  getApAgeingReport,
  getApSupplierStatement,
  listApB2cIntents,
  listApBills,
  listApCreditNotes,
  listApPayments,
  listApSuppliers,
  upsertApSupplier,
} from '../../lib/supplierLedgerApi.ts';
import type { ApprovalRecord } from '../../shared/governance/approvals.ts';
import type {
  ApAgeingReport,
  ApB2cDestinationType,
  ApBillLineInput,
  ApBillRecord,
  ApCreditNoteRecord,
  ApMpesaB2cIntentRecord,
  ApPaymentAllocationInput,
  ApPaymentRecord,
  ApSupplierRecord,
  ApSupplierStatement,
  ApSupplierStatus,
} from '../../shared/supplierLedger/types.ts';
import type { CoaAccount } from '../../shared/types.ts';

interface SupplierLedgerConsoleProps {
  sessionToken: string;
  coa: CoaAccount[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type ApTab = 'suppliers' | 'bills' | 'payments' | 'credit_notes' | 'ageing' | 'statement';

interface BillLineDraft {
  description: string;
  qty: string;
  unit_cost_kes: string;
  tax_ty_cd: string;
  tax_inclusive: boolean;
  account_code: string;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function offsetIso(baseIso: string, days: number): string {
  const dt = new Date(`${baseIso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return baseIso;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function fmtMinorKes(minor: number | null | undefined): string {
  const kes = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${kes.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function kesStrToMinor(val: string): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

export const SupplierLedgerConsole: React.FC<SupplierLedgerConsoleProps> = ({
  sessionToken,
  coa,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<ApTab>('suppliers');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [suppliers, setSuppliers] = useState<ApSupplierRecord[]>([]);
  const [bills, setBills] = useState<ApBillRecord[]>([]);
  const [payments, setPayments] = useState<ApPaymentRecord[]>([]);
  const [creditNotes, setCreditNotes] = useState<ApCreditNoteRecord[]>([]);
  const [b2cIntents, setB2cIntents] = useState<ApMpesaB2cIntentRecord[]>([]);
  const [apApprovals, setApApprovals] = useState<ApprovalRecord[]>([]);
  const [ageing, setAgeing] = useState<ApAgeingReport | null>(null);
  const [statement, setStatement] = useState<ApSupplierStatement | null>(null);

  // Supplier form
  const [editSupplierId, setEditSupplierId] = useState('');
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supKraPin, setSupKraPin] = useState('');
  const [supPaybill, setSupPaybill] = useState('');
  const [supTill, setSupTill] = useState('');
  const [supAccountNo, setSupAccountNo] = useState('');
  const [supPayableAcct, setSupPayableAcct] = useState('2010');
  const [supTermsDays, setSupTermsDays] = useState('30');
  const [supDiscDays, setSupDiscDays] = useState('10');
  const [supDiscPct, setSupDiscPct] = useState('2');
  const [supStatus, setSupStatus] = useState<ApSupplierStatus>('ACTIVE');

  // Bill form
  const [billSupplierId, setBillSupplierId] = useState('');
  const [billNo, setBillNo] = useState('');
  const [billDate, setBillDate] = useState(() => todayIso());
  const [billDueDate, setBillDueDate] = useState(() => offsetIso(todayIso(), 30));
  const [billDiscDays, setBillDiscDays] = useState('');
  const [billDiscPct, setBillDiscPct] = useState('');
  const [billExpenseAcct, setBillExpenseAcct] = useState('1300');
  const [billLines, setBillLines] = useState<BillLineDraft[]>([
    {
      description: 'Stock / Supplier Inventory',
      qty: '1',
      unit_cost_kes: '',
      tax_ty_cd: 'B',
      tax_inclusive: true,
      account_code: '1300',
    },
  ]);

  // Payment form (single + batch + rules approval + M-Pesa B2C stub)
  const [payDate, setPayDate] = useState(() => todayIso());
  const [payMethod, setPayMethod] = useState('mpesa_b2c');
  const [payRef, setPayRef] = useState('');
  const [payApprovalId, setPayApprovalId] = useState('');
  const [b2cDestType, setB2cDestType] = useState<ApB2cDestinationType>('PHONE_MSISDN');
  const [b2cDestValue, setB2cDestValue] = useState('');
  const [selectedBills, setSelectedBills] = useState<
    Record<string, { selected: boolean; cashKes: string; applyEarlyDisc: boolean }>
  >({});

  // Standalone M-Pesa B2C intent stub form
  const [stubSupplierId, setStubSupplierId] = useState('');
  const [stubDestType, setStubDestType] = useState<ApB2cDestinationType>('PHONE_MSISDN');
  const [stubDestValue, setStubDestValue] = useState('');
  const [stubAcctRef, setStubAcctRef] = useState('');
  const [stubAmountKes, setStubAmountKes] = useState('');
  const [stubReason, setStubReason] = useState('');

  // Credit Note form
  const [cnSupplierId, setCnSupplierId] = useState('');
  const [cnBillId, setCnBillId] = useState('');
  const [cnDate, setCnDate] = useState(() => todayIso());
  const [cnAmountKes, setCnAmountKes] = useState('');
  const [cnTaxTyCd, setCnTaxTyCd] = useState('B');
  const [cnTaxInclusive, setCnTaxInclusive] = useState(true);
  const [cnCreditAcct, setCnCreditAcct] = useState('1300');
  const [cnReason, setCnReason] = useState('');

  // Ageing & Statement filters
  const [ageingDate, setAgeingDate] = useState(() => todayIso());
  const [stmtSupplierId, setStmtSupplierId] = useState('');
  const [stmtFrom, setStmtFrom] = useState(() => `${todayIso().slice(0, 7)}-01`);
  const [stmtTo, setStmtTo] = useState(() => todayIso());

  const payableAccounts = useMemo(
    () =>
      coa.filter(
        (a) =>
          a.active &&
          a.account_type === 'LIABILITY' &&
          (a.subtype === 'payable' || a.account_code === '2010')
      ),
    [coa]
  );

  const assetOrExpenseAccounts = useMemo(
    () =>
      coa.filter(
        (a) =>
          a.active &&
          (a.account_type === 'EXPENSE' || a.account_code === '1300' || a.account_code === '1500')
      ),
    [coa]
  );

  const openBills = useMemo(
    () => bills.filter((b) => b.status === 'OPEN' || b.status === 'PARTIAL'),
    [bills]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [supList, billList, payData, cnList, intentList, ageingRep, apprRes] = await Promise.all([
        listApSuppliers(sessionToken),
        listApBills(undefined, sessionToken),
        listApPayments(undefined, sessionToken),
        listApCreditNotes(sessionToken),
        listApB2cIntents(sessionToken),
        getApAgeingReport(ageingDate, sessionToken),
        governanceApi.listApprovals('ALL', sessionToken).catch(() => ({ approvals: [] as ApprovalRecord[] })),
      ]);
      setSuppliers(supList);
      setBills(billList);
      setPayments(payData.payments);
      setCreditNotes(cnList);
      setB2cIntents(intentList);
      setAgeing(ageingRep);
      setApApprovals(
        (apprRes.approvals || []).filter(
          (a) => a.entity_type === 'ap_payment' || a.entity_type === 'ap_mpesa_b2c_intent'
        )
      );
      if (!billSupplierId && supList.length > 0) setBillSupplierId(supList[0].id);
      if (!cnSupplierId && supList.length > 0) setCnSupplierId(supList[0].id);
      if (!stmtSupplierId && supList.length > 0) setStmtSupplierId(supList[0].id);
      if (!stubSupplierId && supList.length > 0) setStubSupplierId(supList[0].id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load supplier ledger.', 'err');
    } finally {
      setLoading(false);
    }
  }, [ageingDate, billSupplierId, cnSupplierId, onNotify, sessionToken, stmtSupplierId, stubSupplierId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const discBps = Math.max(0, Math.round(Number(supDiscPct || 0) * 100));
      await upsertApSupplier(
        {
          id: editSupplierId || undefined,
          name: supName,
          phone: supPhone || undefined,
          email: supEmail || undefined,
          kra_pin: supKraPin || undefined,
          mpesa_paybill: supPaybill || undefined,
          mpesa_till: supTill || undefined,
          mpesa_account_no: supAccountNo || undefined,
          payable_account_code: supPayableAcct || '2010',
          payment_terms_days: Number(supTermsDays || 30),
          early_discount_days: Number(supDiscDays || 0),
          early_discount_bps: discBps,
          status: supStatus,
        },
        sessionToken
      );
      onNotify(editSupplierId ? 'Supplier updated' : 'Supplier created', 'ok');
      setEditSupplierId('');
      setSupName('');
      setSupPhone('');
      setSupEmail('');
      setSupKraPin('');
      setSupPaybill('');
      setSupTill('');
      setSupAccountNo('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save supplier', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const lines: ApBillLineInput[] = billLines.map((l) => ({
        description: l.description,
        qty: Number(l.qty || 1),
        unit_cost_minor: kesStrToMinor(l.unit_cost_kes),
        tax_ty_cd: l.tax_ty_cd,
        tax_inclusive: l.tax_inclusive,
        account_code: l.account_code || billExpenseAcct,
      }));
      const res = await createApBill(
        {
          supplier_id: billSupplierId,
          bill_no: billNo,
          bill_date: billDate,
          due_date: billDueDate || undefined,
          early_discount_days: billDiscDays ? Number(billDiscDays) : undefined,
          discount_bps: billDiscPct ? Math.round(Number(billDiscPct) * 100) : undefined,
          expense_or_asset_account_code: billExpenseAcct,
          lines,
        },
        sessionToken
      );
      onNotify(`Supplier bill ${res.bill.bill_no} posted (${res.journal_id})`, 'ok');
      setBillNo('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post supplier bill', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    const allocations: ApPaymentAllocationInput[] = [];
    for (const bill of openBills) {
      const sel = selectedBills[bill.id];
      if (!sel?.selected) continue;
      if (sel.applyEarlyDisc) {
        allocations.push({
          bill_id: bill.id,
          apply_early_discount: true,
        });
      } else {
        const cashMinor = kesStrToMinor(sel.cashKes);
        allocations.push({
          bill_id: bill.id,
          cash_paid_minor: cashMinor > 0 ? cashMinor : bill.balance_minor,
        });
      }
    }
    if (allocations.length === 0) {
      onNotify('Select at least one open bill to pay.', 'err');
      return;
    }

    setBusy(true);
    try {
      const res = await createApPayment(
        {
          payment_date: payDate,
          payment_method: payMethod,
          payment_reference: payRef || undefined,
          approval_id: payApprovalId || undefined,
          record_b2c_intent: payMethod === 'mpesa_b2c',
          b2c_destination_type: b2cDestType,
          b2c_destination_value: b2cDestValue || undefined,
          allocations,
        },
        sessionToken
      );
      onNotify(
        `AP payment ${res.payment.payment_no} posted (${res.journal_id})${
          res.b2c_intent ? ' + M-Pesa B2C intent recorded' : ''
        }`,
        'ok'
      );
      setSelectedBills({});
      setPayApprovalId('');
      setPayRef('');
      await loadAll();
      onRefreshErp?.();
    } catch (err: unknown) {
      const maybeApprovalErr = err as Error & { code?: string; approval?: ApprovalRecord };
      if (maybeApprovalErr.approval?.id) {
        setPayApprovalId(maybeApprovalErr.approval.id);
      }
      onNotify(
        err instanceof Error ? err.message : 'Payment requires rules-engine approval',
        'err'
      );
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleDecideApproval = async (approvalId: string, decision: 'APPROVE' | 'REJECT') => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await governanceApi.decideApproval(approvalId, { decision }, sessionToken);
      if (decision === 'APPROVE') {
        setPayApprovalId(approvalId);
      }
      onNotify(`Approval ${approvalId} ${decision === 'APPROVE' ? 'approved' : 'rejected'}`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to decide approval', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordB2cIntent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await createApB2cIntent(
        {
          supplier_id: stubSupplierId || undefined,
          approval_id: payApprovalId || undefined,
          destination_type: stubDestType,
          destination_value: stubDestValue,
          account_reference: stubAcctRef || undefined,
          amount_minor: kesStrToMinor(stubAmountKes),
          reason: stubReason || 'M-Pesa B2C Supplier Payout Intent',
        },
        sessionToken
      );
      onNotify(`M-Pesa B2C intent ${res.intent.id} recorded (stub only)`, 'ok');
      setStubDestValue('');
      setStubAmountKes('');
      await loadAll();
    } catch (err: unknown) {
      const maybeApprovalErr = err as Error & { approval?: ApprovalRecord };
      if (maybeApprovalErr.approval?.id) {
        setPayApprovalId(maybeApprovalErr.approval.id);
      }
      onNotify(err instanceof Error ? err.message : 'Unable to record B2C intent', 'err');
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCreditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await createApCreditNote(
        {
          supplier_id: cnSupplierId,
          bill_id: cnBillId || undefined,
          note_date: cnDate,
          credit_account_code: cnCreditAcct,
          tax_ty_cd: cnTaxTyCd,
          tax_inclusive: cnTaxInclusive,
          amount_minor: kesStrToMinor(cnAmountKes),
          reason: cnReason,
        },
        sessionToken
      );
      onNotify(`Supplier credit note ${res.credit_note.note_no} posted (${res.journal_id})`, 'ok');
      setCnAmountKes('');
      setCnReason('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post supplier credit note', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadStatement = async () => {
    if (!stmtSupplierId) return;
    setBusy(true);
    try {
      const stmt = await getApSupplierStatement(
        stmtSupplierId,
        { from_date: stmtFrom, to_date: stmtTo, as_of_date: ageingDate },
        sessionToken
      );
      setStatement(stmt);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load supplier statement', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Truck className="w-4 h-4 text-slate-700" />
            Accounts Payable &amp; Supplier Ledger (AP)
          </h3>
          <p className="text-xs text-slate-500">
            Duplicate-protected supplier bills, credit terms &amp; early-payment discounts, approval-gated batch payments, M-Pesa B2C intent stub, credit notes, ageing &amp; statements
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh AP
        </button>
      </div>

      {/* Summary KPI strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="text-slate-500 font-medium">Total Payables</div>
          <div className="text-base font-bold text-slate-900 font-mono mt-0.5">
            {fmtMinorKes(ageing?.totals.total_outstanding_minor || 0)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="text-slate-500 font-medium">Current (Not Due)</div>
          <div className="text-base font-bold text-emerald-700 font-mono mt-0.5">
            {fmtMinorKes(ageing?.totals.current_minor || 0)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="text-slate-500 font-medium">Overdue (1–60d)</div>
          <div className="text-base font-bold text-amber-700 font-mono mt-0.5">
            {fmtMinorKes(
              (ageing?.totals.days_0_30_minor || 0) + (ageing?.totals.days_31_60_minor || 0)
            )}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="text-slate-500 font-medium">Overdue (61+d)</div>
          <div className="text-base font-bold text-rose-700 font-mono mt-0.5">
            {fmtMinorKes(
              (ageing?.totals.days_61_90_minor || 0) + (ageing?.totals.days_90_plus_minor || 0)
            )}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2 text-xs">
        {(
          [
            ['suppliers', 'Suppliers'],
            ['bills', `Bills (${openBills.length} open)`],
            ['payments', `Payments & Batch (${apApprovals.filter((a) => a.status === 'PENDING').length} pending)`],
            ['credit_notes', 'Credit Notes'],
            ['ageing', 'AP Ageing'],
            ['statement', 'Supplier Statement'],
          ] as Array<[ApTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 rounded-lg font-semibold transition ${
              tab === key
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* SUPPLIERS TAB */}
      {tab === 'suppliers' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          <Allow need="purchases.create"><form onSubmit={handleSaveSupplier} className="rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="font-bold text-slate-800">
              {editSupplierId ? 'Edit Supplier' : 'Add Supplier'}
            </div>
            <input
              type="text"
              required
              placeholder="Supplier Name *"
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Phone (07...)"
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200"
              />
              <input
                type="text"
                placeholder="KRA PIN"
                value={supKraPin}
                onChange={(e) => setSupKraPin(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                placeholder="Paybill"
                value={supPaybill}
                onChange={(e) => setSupPaybill(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="text"
                placeholder="Till"
                value={supTill}
                onChange={(e) => setSupTill(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="text"
                placeholder="Acct Ref"
                value={supAccountNo}
                onChange={(e) => setSupAccountNo(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Net Days</label>
                <input
                  type="number"
                  min="0"
                  value={supTermsDays}
                  onChange={(e) => setSupTermsDays(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Disc Days</label>
                <input
                  type="number"
                  min="0"
                  value={supDiscDays}
                  onChange={(e) => setSupDiscDays(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Disc %</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={supDiscPct}
                  onChange={(e) => setSupDiscPct(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MazeSelect
                value={supPayableAcct}
                onChange={(e) => setSupPayableAcct(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                {payableAccounts.map((a) => (
                  <option key={a.account_code} value={a.account_code}>
                    {a.account_code} · {a.name}
                  </option>
                ))}
                {payableAccounts.length === 0 && <option value="2010">2010 · Accounts Payable</option>}
              </MazeSelect>
              <MazeSelect
                value={supStatus}
                onChange={(e) => setSupStatus(e.target.value as ApSupplierStatus)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="ON_HOLD">ON_HOLD</option>
                <option value="BLOCKED">BLOCKED</option>
              </MazeSelect>
            </div>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="w-full py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
            >
              {busy ? 'Saving...' : editSupplierId ? 'Update Supplier' : 'Save Supplier'}
            </button>
          </form></Allow>

          <div className="lg:col-span-2 overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase">
                <tr>
                  <th className="p-2.5">Supplier</th>
                  <th className="p-2.5">Terms</th>
                  <th className="p-2.5">M-Pesa</th>
                  <th className="p-2.5 text-right">Open Balance</th>
                  <th className="p-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => {
                      setEditSupplierId(s.id);
                      setSupName(s.name);
                      setSupPhone(s.phone || '');
                      setSupEmail(s.email || '');
                      setSupKraPin(s.kra_pin || '');
                      setSupPaybill(s.mpesa_paybill || '');
                      setSupTill(s.mpesa_till || '');
                      setSupAccountNo(s.mpesa_account_no || '');
                      setSupPayableAcct(s.payable_account_code || '2010');
                      setSupTermsDays(String(s.payment_terms_days));
                      setSupDiscDays(String(s.early_discount_days));
                      setSupDiscPct(String((s.early_discount_bps || 0) / 100));
                      setSupStatus(s.status);
                    }}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="p-2.5 font-semibold text-slate-900">
                      {s.name}
                      {s.kra_pin && <div className="text-[11px] text-slate-500 font-mono">{s.kra_pin}</div>}
                    </td>
                    <td className="p-2.5 font-mono">
                      Net {s.payment_terms_days}d
                      {s.early_discount_bps > 0 && (
                        <div className="text-[11px] text-emerald-700">
                          {(s.early_discount_bps / 100).toFixed(1)}%/{s.early_discount_days}d
                        </div>
                      )}
                    </td>
                    <td className="p-2.5 font-mono text-[11px] text-slate-600">
                      {s.mpesa_paybill ? `Paybill ${s.mpesa_paybill}` : s.mpesa_till ? `Till ${s.mpesa_till}` : s.phone || '—'}
                    </td>
                    <td className="p-2.5 text-right font-mono font-bold text-slate-900">
                      {fmtMinorKes(s.open_balance_minor || 0)}
                    </td>
                    <td className="p-2.5">
                      <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold text-[11px]">
                        {s.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {suppliers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-slate-400">
                      No suppliers added yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* BILLS TAB */}
      {tab === 'bills' && (
        <div className="space-y-4 text-xs">
          <Allow need="ledger.post"><form onSubmit={handleCreateBill} className="rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="font-bold text-slate-800">Post Supplier Bill (with Duplicate Detection)</div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <MazeSelect
                required
                value={billSupplierId}
                onChange={(e) => setBillSupplierId(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="">Select Supplier *</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </MazeSelect>
              <input
                type="text"
                required
                placeholder="Supplier Bill Ref (e.g. INV-1001) *"
                value={billNo}
                onChange={(e) => setBillNo(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="date"
                value={billDate}
                onChange={(e) => {
                  setBillDate(e.target.value);
                  setBillDueDate(offsetIso(e.target.value, 30));
                }}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="date"
                value={billDueDate}
                onChange={(e) => setBillDueDate(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <MazeSelect
                value={billExpenseAcct}
                onChange={(e) => setBillExpenseAcct(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                {assetOrExpenseAccounts.map((a) => (
                  <option key={a.account_code} value={a.account_code}>
                    {a.account_code} · {a.name}
                  </option>
                ))}
              </MazeSelect>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input
                type="number"
                placeholder="Override Disc Days"
                value={billDiscDays}
                onChange={(e) => setBillDiscDays(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="number"
                step="0.1"
                placeholder="Override Disc %"
                value={billDiscPct}
                onChange={(e) => setBillDiscPct(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
              />
            </div>

            {billLines.map((ln, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  type="text"
                  required
                  placeholder="Line description"
                  value={ln.description}
                  onChange={(e) =>
                    setBillLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row))
                    )
                  }
                  className="col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200"
                />
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={ln.qty}
                  onChange={(e) =>
                    setBillLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, qty: e.target.value } : row))
                    )
                  }
                  className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  placeholder="Unit Cost (KES)"
                  value={ln.unit_cost_kes}
                  onChange={(e) =>
                    setBillLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, unit_cost_kes: e.target.value } : row))
                    )
                  }
                  className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 font-mono"
                />
                <MazeSelect
                  value={ln.tax_ty_cd}
                  onChange={(e) =>
                    setBillLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, tax_ty_cd: e.target.value } : row))
                    )
                  }
                  className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="B">VAT B (16%)</option>
                  <option value="C">Zero Rated (C)</option>
                  <option value="D">Exempt (D)</option>
                </MazeSelect>
                <label className="col-span-1 flex items-center gap-1 text-[11px]">
                  <input
                    type="checkbox"
                    checked={ln.tax_inclusive}
                    onChange={(e) =>
                      setBillLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, tax_inclusive: e.target.checked } : row))
                      )
                    }
                  />
                  Incl
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setBillLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))
                  }
                  className="col-span-1 p-1.5 text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() =>
                  setBillLines((prev) => [
                    ...prev,
                    {
                      description: '',
                      qty: '1',
                      unit_cost_kes: '',
                      tax_ty_cd: 'B',
                      tax_inclusive: true,
                      account_code: billExpenseAcct,
                    },
                  ])
                }
                className="px-2.5 py-1 rounded border border-slate-200 text-slate-700 inline-flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Add Line
              </button>
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
              >
                {busy ? 'Posting...' : 'Post Supplier Bill'}
              </button>
            </div>
          </form></Allow>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase">
                <tr>
                  <th className="p-2.5">Bill Ref</th>
                  <th className="p-2.5">Supplier</th>
                  <th className="p-2.5">Bill / Due</th>
                  <th className="p-2.5">Early Disc</th>
                  <th className="p-2.5 text-right">Total</th>
                  <th className="p-2.5 text-right">Balance</th>
                  <th className="p-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bills.map((b) => (
                  <tr key={b.id}>
                    <td className="p-2.5 font-mono font-semibold">{b.bill_no}</td>
                    <td className="p-2.5">{b.supplier_name || b.supplier_id}</td>
                    <td className="p-2.5 font-mono text-[11px]">
                      {b.bill_date} → {b.due_date}
                    </td>
                    <td className="p-2.5 font-mono text-[11px] text-emerald-700">
                      {b.discount_bps > 0 && b.discount_due_date
                        ? `${fmtMinorKes(b.max_discount_minor)} by ${b.discount_due_date}`
                        : '—'}
                    </td>
                    <td className="p-2.5 text-right font-mono">{fmtMinorKes(b.total_minor)}</td>
                    <td className="p-2.5 text-right font-mono font-bold">
                      {fmtMinorKes(b.balance_minor)}
                    </td>
                    <td className="p-2.5">
                      <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold text-[11px]">
                        {b.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PAYMENTS & BATCH + RULES APPROVAL + M-PESA B2C STUB TAB */}
      {tab === 'payments' && (
        <div className="space-y-4 text-xs">
          {/* Rules-Engine Pending Approvals for AP Payments */}
          {apApprovals.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
              <div className="font-bold text-amber-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                AP Payment Governance Approvals (Rules Engine)
              </div>
              <div className="space-y-1.5">
                {apApprovals.slice(0, 8).map((apr) => (
                  <div
                    key={apr.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-white rounded border border-amber-200 px-3 py-2"
                  >
                    <div>
                      <span className="font-mono font-semibold">{apr.id}</span> · {apr.summary} ·{' '}
                      <span className="font-mono font-bold">{fmtMinorKes(apr.amount_minor)}</span>{' '}
                      <span className="ml-1 px-1.5 py-0.5 rounded bg-slate-100 font-semibold text-[10px]">
                        {apr.status}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {apr.status === 'PENDING' && !isReadOnlyRole && (
                        <>
                          <Allow need="purchases.approve"><button
                            type="button"
                            onClick={() => void handleDecideApproval(apr.id, 'APPROVE')}
                            className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold"
                          >
                            Approve
                          </button></Allow>
                          <Allow need="purchases.approve"><button
                            type="button"
                            onClick={() => void handleDecideApproval(apr.id, 'REJECT')}
                            className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold"
                          >
                            Reject
                          </button></Allow>
                        </>
                      )}
                      {apr.status === 'APPROVED' && (
                        <Allow need="ledger.post"><button
                          type="button"
                          onClick={() => setPayApprovalId(apr.id)}
                          className="px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 font-semibold"
                        >
                          Use Approval ID
                        </button></Allow>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <Allow need="ledger.post"><form onSubmit={handleSubmitPayment} className="rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="font-bold text-slate-800 flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-slate-700" />
              Single or Batch Bill Payment (Approval-Gated + Early-Payment Discount)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <MazeSelect
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="mpesa_b2c">M-Pesa B2C (Stub Intent)</option>
                <option value="bank_transfer">Bank Transfer / EFT (1030)</option>
                <option value="mpesa">M-Pesa Paybill/Till (1020)</option>
                <option value="cash">Cash in Till (1010)</option>
              </MazeSelect>
              <input
                type="text"
                placeholder="Payment Ref / Cheque"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="text"
                placeholder="Approved ID (apr_...)"
                value={payApprovalId}
                onChange={(e) => setPayApprovalId(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              {payMethod === 'mpesa_b2c' && (
                <div className="flex gap-1">
                  <MazeSelect
                    value={b2cDestType}
                    onChange={(e) => setB2cDestType(e.target.value as ApB2cDestinationType)}
                    className="px-2 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="PHONE_MSISDN">Phone</option>
                    <option value="PAYBILL">Paybill</option>
                    <option value="TILL">Till</option>
                  </MazeSelect>
                  <input
                    type="text"
                    placeholder="B2C Dest"
                    value={b2cDestValue}
                    onChange={(e) => setB2cDestValue(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              )}
            </div>

            <div className="overflow-x-auto rounded border border-slate-200">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase">
                  <tr>
                    <th className="p-2">Select</th>
                    <th className="p-2">Bill</th>
                    <th className="p-2">Supplier</th>
                    <th className="p-2 text-right">Open Balance</th>
                    <th className="p-2">Early Discount</th>
                    <th className="p-2">Pay Amount (KES)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {openBills.map((b) => {
                    const row = selectedBills[b.id] || {
                      selected: false,
                      cashKes: String((b.balance_minor || 0) / 100),
                      applyEarlyDisc: Boolean(
                        b.discount_bps > 0 && b.discount_due_date && payDate <= b.discount_due_date
                      ),
                    };
                    const discEligible = Boolean(
                      b.discount_bps > 0 && b.discount_due_date && payDate <= b.discount_due_date
                    );
                    return (
                      <tr key={b.id}>
                        <td className="p-2">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) =>
                              setSelectedBills((prev) => ({
                                ...prev,
                                [b.id]: { ...row, selected: e.target.checked },
                              }))
                            }
                          />
                        </td>
                        <td className="p-2 font-mono font-semibold">{b.bill_no}</td>
                        <td className="p-2">{b.supplier_name || b.supplier_id}</td>
                        <td className="p-2 text-right font-mono">{fmtMinorKes(b.balance_minor)}</td>
                        <td className="p-2">
                          {discEligible ? (
                            <label className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <input
                                type="checkbox"
                                checked={row.applyEarlyDisc}
                                onChange={(e) =>
                                  setSelectedBills((prev) => ({
                                    ...prev,
                                    [b.id]: { ...row, applyEarlyDisc: e.target.checked },
                                  }))
                                }
                              />
                              Take {fmtMinorKes(b.max_discount_minor - b.discount_taken_minor)}
                            </label>
                          ) : (
                            <span className="text-slate-400">Not eligible</span>
                          )}
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            step="0.01"
                            disabled={row.applyEarlyDisc}
                            value={row.cashKes}
                            onChange={(e) =>
                              setSelectedBills((prev) => ({
                                ...prev,
                                [b.id]: { ...row, cashKes: e.target.value },
                              }))
                            }
                            className="w-28 px-2 py-1 rounded border border-slate-200 font-mono disabled:bg-slate-100"
                          />
                        </td>
                      </tr>
                    );
                  })}
                  {openBills.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-4 text-center text-slate-400">
                        No open bills available for payment.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {payApprovalId ? 'Execute Approved Payment' : 'Request Approval / Pay Selected Bills'}
              </button>
            </div>
          </form></Allow>

          {/* Standalone M-Pesa B2C Intent Stub */}
          <Allow need="ledger.post"><form onSubmit={handleRecordB2cIntent} className="rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="font-bold text-slate-800 flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-emerald-700" />
              M-Pesa B2C Supplier Payout Intent Stub (Records Intent Only — No Live Transfer)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
              <MazeSelect
                value={stubSupplierId}
                onChange={(e) => setStubSupplierId(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="">Supplier (Optional)</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={stubDestType}
                onChange={(e) => setStubDestType(e.target.value as ApB2cDestinationType)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="PHONE_MSISDN">MSISDN Phone</option>
                <option value="PAYBILL">Paybill</option>
                <option value="TILL">Till</option>
              </MazeSelect>
              <input
                type="text"
                required
                placeholder="Destination Number *"
                value={stubDestValue}
                onChange={(e) => setStubDestValue(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="text"
                placeholder="Account Ref"
                value={stubAcctRef}
                onChange={(e) => setStubAcctRef(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="number"
                required
                min="1"
                step="0.01"
                placeholder="Amount (KES) *"
                value={stubAmountKes}
                onChange={(e) => setStubAmountKes(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="px-3 py-2 rounded-lg bg-emerald-700 text-white font-semibold disabled:opacity-50"
              >
                Record B2C Intent
              </button>
            </div>
            {b2cIntents.length > 0 && (
              <div className="space-y-1 text-[11px]">
                {b2cIntents.slice(0, 6).map((intent) => (
                  <div
                    key={intent.id}
                    className="flex flex-wrap justify-between gap-2 rounded bg-slate-50 border border-slate-200 px-3 py-1.5"
                  >
                    <span className="font-mono">
                      {intent.id} · {intent.destination_type} {intent.destination_value} ·{' '}
                      {fmtMinorKes(intent.amount_minor)}
                    </span>
                    <span className="text-emerald-700 font-semibold">{intent.status}</span>
                  </div>
                ))}
              </div>
            )}
          </form></Allow>

          {/* Payment History */}
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase">
                <tr>
                  <th className="p-2.5">Payment #</th>
                  <th className="p-2.5">Date</th>
                  <th className="p-2.5">Supplier / Batch</th>
                  <th className="p-2.5">Method</th>
                  <th className="p-2.5 text-right">Cash Paid</th>
                  <th className="p-2.5 text-right">Early Disc</th>
                  <th className="p-2.5 text-right">Settled Gross</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="p-2.5 font-mono font-semibold">{p.payment_no}</td>
                    <td className="p-2.5 font-mono">{p.payment_date}</td>
                    <td className="p-2.5">
                      {p.supplier_name || p.supplier_id || 'Multi-Supplier Batch'}
                      {p.is_batch ? (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-semibold">
                          BATCH
                        </span>
                      ) : null}
                    </td>
                    <td className="p-2.5 font-mono">{p.payment_method}</td>
                    <td className="p-2.5 text-right font-mono">{fmtMinorKes(p.cash_paid_minor)}</td>
                    <td className="p-2.5 text-right font-mono text-emerald-700">
                      {fmtMinorKes(p.discount_taken_minor)}
                    </td>
                    <td className="p-2.5 text-right font-mono font-bold">
                      {fmtMinorKes(p.settled_gross_minor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CREDIT NOTES TAB */}
      {tab === 'credit_notes' && (
        <div className="space-y-4 text-xs">
          <Allow need="ledger.post"><form onSubmit={handleCreateCreditNote} className="rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="font-bold text-slate-800">Record Supplier Credit Note</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <MazeSelect
                required
                value={cnSupplierId}
                onChange={(e) => setCnSupplierId(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="">Select Supplier *</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={cnBillId}
                onChange={(e) => setCnBillId(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="">Optional: Apply to Bill</option>
                {openBills
                  .filter((b) => !cnSupplierId || b.supplier_id === cnSupplierId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bill_no} (Bal {fmtMinorKes(b.balance_minor)})
                    </option>
                  ))}
              </MazeSelect>
              <input
                type="date"
                value={cnDate}
                onChange={(e) => setCnDate(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                placeholder="Amount (KES) *"
                value={cnAmountKes}
                onChange={(e) => setCnAmountKes(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
              <MazeSelect
                value={cnCreditAcct}
                onChange={(e) => setCnCreditAcct(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                {assetOrExpenseAccounts.map((a) => (
                  <option key={a.account_code} value={a.account_code}>
                    {a.account_code} · {a.name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={cnTaxTyCd}
                onChange={(e) => setCnTaxTyCd(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="B">VAT B (16%)</option>
                <option value="C">Zero Rated (C)</option>
                <option value="D">Exempt (D)</option>
              </MazeSelect>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cnTaxInclusive}
                  onChange={(e) => setCnTaxInclusive(e.target.checked)}
                />
                Tax Inclusive
              </label>
              <input
                type="text"
                required
                placeholder="Reason (e.g. Damaged stock return) *"
                value={cnReason}
                onChange={(e) => setCnReason(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
              >
                {busy ? 'Posting...' : 'Post Credit Note'}
              </button>
            </div>
          </form></Allow>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase">
                <tr>
                  <th className="p-2.5">Note #</th>
                  <th className="p-2.5">Date</th>
                  <th className="p-2.5">Supplier</th>
                  <th className="p-2.5">Reason</th>
                  <th className="p-2.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {creditNotes.map((n) => (
                  <tr key={n.id}>
                    <td className="p-2.5 font-mono font-semibold">{n.note_no}</td>
                    <td className="p-2.5 font-mono">{n.note_date}</td>
                    <td className="p-2.5">{n.supplier_name || n.supplier_id}</td>
                    <td className="p-2.5">{n.reason}</td>
                    <td className="p-2.5 text-right font-mono font-bold">
                      {fmtMinorKes(n.total_minor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AGEING TAB */}
      {tab === 'ageing' && (
        <div className="space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <label className="font-semibold text-slate-600">As of Date:</label>
            <input
              type="date"
              value={ageingDate}
              onChange={(e) => setAgeingDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
            />
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase">
                <tr>
                  <th className="p-2.5">Supplier</th>
                  <th className="p-2.5 text-right">Current</th>
                  <th className="p-2.5 text-right">0–30d</th>
                  <th className="p-2.5 text-right">31–60d</th>
                  <th className="p-2.5 text-right">61–90d</th>
                  <th className="p-2.5 text-right">90+d</th>
                  <th className="p-2.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(ageing?.suppliers || [])
                  .filter((r) => r.total_outstanding_minor > 0)
                  .map((r) => (
                    <tr key={r.supplier_id}>
                      <td className="p-2.5 font-semibold">{r.supplier_name}</td>
                      <td className="p-2.5 text-right font-mono">{fmtMinorKes(r.current_minor)}</td>
                      <td className="p-2.5 text-right font-mono">{fmtMinorKes(r.days_0_30_minor)}</td>
                      <td className="p-2.5 text-right font-mono">{fmtMinorKes(r.days_31_60_minor)}</td>
                      <td className="p-2.5 text-right font-mono">{fmtMinorKes(r.days_61_90_minor)}</td>
                      <td className="p-2.5 text-right font-mono text-rose-700">
                        {fmtMinorKes(r.days_90_plus_minor)}
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold">
                        {fmtMinorKes(r.total_outstanding_minor)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUPPLIER STATEMENT TAB */}
      {tab === 'statement' && (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <MazeSelect
              value={stmtSupplierId}
              onChange={(e) => setStmtSupplierId(e.target.value)}
              className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
            >
              <option value="">Select Supplier</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </MazeSelect>
            <input
              type="date"
              value={stmtFrom}
              onChange={(e) => setStmtFrom(e.target.value)}
              className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
            />
            <input
              type="date"
              value={stmtTo}
              onChange={(e) => setStmtTo(e.target.value)}
              className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
            />
            <button
              type="button"
              onClick={() => void handleLoadStatement()}
              disabled={busy || !stmtSupplierId}
              className="px-3.5 py-2 rounded-lg bg-slate-900 text-white font-semibold inline-flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" /> Load Statement
            </button>
          </div>

          {statement && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                  <div className="text-slate-500">Opening Balance</div>
                  <div className="font-mono font-bold">{fmtMinorKes(statement.opening_balance_minor)}</div>
                </div>
                <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                  <div className="text-slate-500">Billed (Credits)</div>
                  <div className="font-mono font-bold">{fmtMinorKes(statement.total_credits_minor)}</div>
                </div>
                <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                  <div className="text-slate-500">Settled / Credits (Debits)</div>
                  <div className="font-mono font-bold">{fmtMinorKes(statement.total_debits_minor)}</div>
                </div>
                <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                  <div className="text-slate-500">Closing Balance</div>
                  <div className="font-mono font-bold text-slate-900">
                    {fmtMinorKes(statement.closing_balance_minor)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase">
                    <tr>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5">Type</th>
                      <th className="p-2.5">Reference</th>
                      <th className="p-2.5">Description</th>
                      <th className="p-2.5 text-right">Debit</th>
                      <th className="p-2.5 text-right">Credit</th>
                      <th className="p-2.5 text-right">Running Bal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statement.lines.map((ln, i) => (
                      <tr key={`${ln.doc_id}_${i}`}>
                        <td className="p-2.5 font-mono">{ln.date}</td>
                        <td className="p-2.5 font-mono text-[11px]">{ln.doc_type}</td>
                        <td className="p-2.5 font-mono font-semibold">{ln.reference}</td>
                        <td className="p-2.5">{ln.description}</td>
                        <td className="p-2.5 text-right font-mono">
                          {ln.debit_minor > 0 ? fmtMinorKes(ln.debit_minor) : '—'}
                        </td>
                        <td className="p-2.5 text-right font-mono">
                          {ln.credit_minor > 0 ? fmtMinorKes(ln.credit_minor) : '—'}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold">
                          {fmtMinorKes(ln.running_balance_minor)}
                        </td>
                      </tr>
                    ))}
                    {statement.lines.length === 0 && (
                      <tr>
                        <td colSpan={7} className="p-4 text-center text-slate-400">
                          No statement movements in selected period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
