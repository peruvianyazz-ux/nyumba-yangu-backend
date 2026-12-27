import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { t } from '../../lib/i18n';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  MessageSquare,
  Plus,
  Printer,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import {
  createArInvoice,
  createArNote,
  createArReceipt,
  getArAgeingReport,
  getArCustomerStatement,
  listArCustomers,
  listArDunningLogs,
  listArDunningRules,
  listArInvoices,
  listArNotes,
  listArReceipts,
  listArWriteOffs,
  queueArDunningReminders,
  requestArWriteOff,
  upsertArCustomer,
  upsertArDunningRule,
} from '../../lib/customerLedgerApi.ts';
import { governanceApi } from '../../lib/governanceApi.ts';
import {
  downloadArAgeingReportPdf,
  downloadCustomerStatementPdf,
  printCustomerStatementSheet,
} from '../../lib/pdfGenerator.ts';
import type {
  ArAgeingReport,
  ArCustomerRecord,
  ArCustomerStatement,
  ArCustomerStatus,
  ArDunningChannel,
  ArDunningLogRecord,
  ArDunningRuleRow,
  ArInvoiceLineInput,
  ArInvoiceRecord,
  ArNoteRecord,
  ArNoteType,
  ArReceiptRecord,
  ArWriteOffRecord,
} from '../../shared/customerLedger/types.ts';
import type { CoaAccount } from '../../shared/types.ts';

interface CustomerLedgerConsoleProps {
  sessionToken: string;
  shopName: string;
  kraPin?: string;
  coa: CoaAccount[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type LedgerTab =
  | 'customers'
  | 'invoices'
  | 'receipts'
  | 'notes'
  | 'write_offs'
  | 'ageing'
  | 'statement';

interface InvoiceLineDraft {
  description: string;
  qty: string;
  unit_price_kes: string;
  tax_ty_cd: string;
  tax_inclusive: boolean;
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

export const CustomerLedgerConsole: React.FC<CustomerLedgerConsoleProps> = ({
  sessionToken,
  shopName,
  kraPin,
  coa,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<LedgerTab>('customers');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [customers, setCustomers] = useState<ArCustomerRecord[]>([]);
  const [invoices, setInvoices] = useState<ArInvoiceRecord[]>([]);
  const [receipts, setReceipts] = useState<ArReceiptRecord[]>([]);
  const [notes, setNotes] = useState<ArNoteRecord[]>([]);
  const [writeOffs, setWriteOffs] = useState<ArWriteOffRecord[]>([]);
  const [ageing, setAgeing] = useState<ArAgeingReport | null>(null);
  const [dunningRules, setDunningRules] = useState<ArDunningRuleRow[]>([]);
  const [dunningLogs, setDunningLogs] = useState<ArDunningLogRecord[]>([]);
  const [statement, setStatement] = useState<ArCustomerStatement | null>(null);

  // Customer form
  const [editingCustomerId, setEditingCustomerId] = useState<string>('');
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custKraPin, setCustKraPin] = useState('');
  const [custLimitKes, setCustLimitKes] = useState('50000');
  const [custLimitEnforced, setCustLimitEnforced] = useState(true);
  const [custTermsDays, setCustTermsDays] = useState('30');
  const [custRecAcct, setCustRecAcct] = useState('1100');
  const [custStatus, setCustStatus] = useState<ArCustomerStatus>('ACTIVE');
  const [custNotes, setCustNotes] = useState('');

  // Invoice form
  const [invCustomerId, setInvCustomerId] = useState('');
  const [invNo, setInvNo] = useState('');
  const [invDate, setInvDate] = useState(() => todayIso());
  const [invDueDate, setInvDueDate] = useState(() => offsetIso(todayIso(), 30));
  const [invRecAcct, setInvRecAcct] = useState('1100');
  const [invRevAcct, setInvRevAcct] = useState('4010');
  const [invNotes, setInvNotes] = useState('');
  const [invLines, setInvLines] = useState<InvoiceLineDraft[]>([
    { description: '', qty: '1', unit_price_kes: '', tax_ty_cd: 'B', tax_inclusive: true },
  ]);

  // Receipt & Allocation form
  const [rcptCustomerId, setRcptCustomerId] = useState('');
  const [rcptDate, setRcptDate] = useState(() => todayIso());
  const [rcptMethod, setRcptMethod] = useState<'mpesa' | 'cash' | 'bank_transfer' | 'card'>('mpesa');
  const [rcptRef, setRcptRef] = useState('');
  const [rcptAmountKes, setRcptAmountKes] = useState('');
  const [rcptNotes, setRcptNotes] = useState('');
  const [rcptAllocKes, setRcptAllocKes] = useState<Record<string, string>>({});

  // Credit / Debit note form
  const [noteCustomerId, setNoteCustomerId] = useState('');
  const [noteInvoiceId, setNoteInvoiceId] = useState('');
  const [noteType, setNoteType] = useState<ArNoteType>('CREDIT_NOTE');
  const [noteDate, setNoteDate] = useState(() => todayIso());
  const [noteAmountKes, setNoteAmountKes] = useState('');
  const [noteTaxCd, setNoteTaxCd] = useState('B');
  const [noteTaxInclusive, setNoteTaxInclusive] = useState(true);
  const [noteAcctCode, setNoteAcctCode] = useState('4030');
  const [noteReason, setNoteReason] = useState('');

  // Write-off form
  const [woInvoiceId, setWoInvoiceId] = useState('');
  const [woDate, setWoDate] = useState(() => todayIso());
  const [woAmountKes, setWoAmountKes] = useState('');
  const [woExpAcct, setWoExpAcct] = useState('5250');
  const [woReason, setWoReason] = useState('');

  // Ageing & Dunning
  const [asOfDate, setAsOfDate] = useState(() => todayIso());
  const [dunningChannel, setDunningChannel] = useState<'sms' | 'whatsapp_link'>('whatsapp_link');
  const [dunningFilterCustId, setDunningFilterCustId] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [ruleId, setRuleId] = useState('');
  const [ruleStageCode, setRuleStageCode] = useState('OVERDUE_7');
  const [ruleMinDays, setRuleMinDays] = useState('1');
  const [ruleMaxDays, setRuleMaxDays] = useState('30');
  const [ruleChannel, setRuleChannel] = useState<ArDunningChannel>('both');
  const [ruleTemplate, setRuleTemplate] = useState(
    'Dear {{customer_name}}, invoice {{invoice_no}} from {{business_name}} of KES {{balance_kes}} is {{days_overdue}} day(s) overdue (due {{due_date}}). Kindly settle.'
  );
  const [ruleEffFrom, setRuleEffFrom] = useState(() => todayIso());
  const [ruleVerifStatus, setRuleVerifStatus] = useState<'NEEDS_VERIFICATION' | 'VERIFIED'>(
    'NEEDS_VERIFICATION'
  );

  // Statement
  const [stmtCustomerId, setStmtCustomerId] = useState('');
  const [stmtFromDate, setStmtFromDate] = useState(() => offsetIso(todayIso(), -90));
  const [stmtToDate, setStmtToDate] = useState(() => todayIso());

  const receivableAccounts = useMemo(() => {
    const filtered = coa.filter(
      (a) => a.subtype === 'receivable' || a.account_code === '1100' || a.account_code === '1120'
    );
    return filtered.length > 0
      ? filtered
      : ([
          { account_code: '1100', name: t('vocab.accountsReceivable') },
          { account_code: '1120', name: 'Trade Debtors Control' },
        ] as Array<{ account_code: string; name: string }>);
  }, [coa]);

  const revenueAccounts = useMemo(() => {
    const filtered = coa.filter((a) => a.account_type === 'REVENUE');
    return filtered.length > 0
      ? filtered
      : ([
          { account_code: '4010', name: 'Sales & Merchandise Revenue' },
          { account_code: '4020', name: 'Service, Route & Subscription Revenue' },
          { account_code: '4030', name: 'Sales Returns & KRA Credit Notes' },
        ] as Array<{ account_code: string; name: string }>);
  }, [coa]);

  const openInvoices = useMemo(
    () => invoices.filter((inv) => inv.balance_minor > 0 && inv.status !== 'WRITTEN_OFF' && inv.status !== 'VOID'),
    [invoices]
  );

  const customerOpenInvoices = useMemo(
    () => openInvoices.filter((inv) => inv.customer_id === rcptCustomerId),
    [openInvoices, rcptCustomerId]
  );

  const totalOpenArMinor = useMemo(
    () => ageing?.totals.total_outstanding_minor ?? invoices.reduce((s, inv) => s + Math.max(0, inv.balance_minor), 0),
    [ageing, invoices]
  );

  const loadAll = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const [custs, invs, rcpts, nts, wos, ag, rules, logs] = await Promise.all([
        listArCustomers(sessionToken),
        listArInvoices(undefined, sessionToken),
        listArReceipts(undefined, sessionToken),
        listArNotes(sessionToken),
        listArWriteOffs(sessionToken),
        getArAgeingReport(asOfDate, sessionToken).catch(() => null),
        listArDunningRules(sessionToken).catch(() => []),
        listArDunningLogs(sessionToken).catch(() => []),
      ]);
      setCustomers(custs);
      setInvoices(invs);
      setReceipts(rcpts);
      setNotes(nts);
      setWriteOffs(wos);
      if (ag) setAgeing(ag);
      setDunningRules(rules);
      setDunningLogs(logs);
      if (custs.length > 0) {
        setInvCustomerId((prev) => prev || custs[0].id);
        setRcptCustomerId((prev) => prev || custs[0].id);
        setNoteCustomerId((prev) => prev || custs[0].id);
        setStmtCustomerId((prev) => prev || custs[0].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load customer ledger', 'err');
    } finally {
      setLoading(false);
    }
  }, [asOfDate, onNotify, sessionToken]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadStatementForCustomer = useCallback(
    async (customerId: string) => {
      if (!sessionToken || !customerId) return;
      setBusy(true);
      try {
        const res = await getArCustomerStatement(
          customerId,
          { from_date: stmtFromDate, to_date: stmtToDate, as_of_date: stmtToDate },
          sessionToken
        );
        setStatement(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to load customer statement', 'err');
      } finally {
        setBusy(false);
      }
    },
    [onNotify, sessionToken, stmtFromDate, stmtToDate]
  );

  const resetCustomerForm = () => {
    setEditingCustomerId('');
    setCustName('');
    setCustPhone('');
    setCustEmail('');
    setCustKraPin('');
    setCustLimitKes('50000');
    setCustLimitEnforced(true);
    setCustTermsDays('30');
    setCustRecAcct('1100');
    setCustStatus('ACTIVE');
    setCustNotes('');
  };

  const handleSaveCustomer = async () => {
    if (isReadOnlyRole) return;
    if (!custName.trim()) {
      onNotify('Customer name is required.', 'err');
      return;
    }
    setBusy(true);
    try {
      const saved = await upsertArCustomer(
        {
          ...(editingCustomerId ? { id: editingCustomerId } : {}),
          name: custName.trim(),
          phone: custPhone.trim() || undefined,
          email: custEmail.trim() || undefined,
          kra_pin: custKraPin.trim().toUpperCase() || undefined,
          credit_limit_minor: Math.max(0, Math.round(Number(custLimitKes || 0) * 100)),
          credit_limit_enforced: custLimitEnforced,
          payment_terms_days: Math.max(0, Math.trunc(Number(custTermsDays || 30))),
          receivable_account_code: custRecAcct,
          status: custStatus,
          notes: custNotes.trim() || undefined,
        },
        sessionToken
      );
      onNotify(`Saved customer ${saved.name}`, 'ok');
      resetCustomerForm();
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save customer', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvoice = async () => {
    if (isReadOnlyRole) return;
    if (!invCustomerId) {
      onNotify('Select a customer first.', 'err');
      return;
    }
    const parsedLines: ArInvoiceLineInput[] = [];
    for (const ln of invLines) {
      const qty = Number(ln.qty);
      const unitMinor = kesStrToMinor(ln.unit_price_kes);
      if (!ln.description.trim() || !Number.isFinite(qty) || qty <= 0 || unitMinor <= 0) continue;
      parsedLines.push({
        description: ln.description.trim(),
        qty,
        unit_price_minor: unitMinor,
        tax_ty_cd: ln.tax_ty_cd,
        tax_inclusive: ln.tax_inclusive,
      });
    }
    if (parsedLines.length === 0) {
      onNotify('Add at least one valid line item with description, qty, and unit price.', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await createArInvoice(
        {
          customer_id: invCustomerId,
          ...(invNo.trim() ? { invoice_no: invNo.trim() } : {}),
          invoice_date: invDate,
          due_date: invDueDate,
          receivable_account_code: invRecAcct,
          revenue_account_code: invRevAcct,
          notes: invNotes.trim() || undefined,
          lines: parsedLines,
        },
        sessionToken
      );
      onNotify(`Credit invoice ${res.invoice.invoice_no} posted (${res.journal_id})`, 'ok');
      setInvNo('');
      setInvNotes('');
      setInvLines([{ description: '', qty: '1', unit_price_kes: '', tax_ty_cd: 'B', tax_inclusive: true }]);
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post credit invoice', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAutoAllocateReceipt = () => {
    let remainingMinor = kesStrToMinor(rcptAmountKes);
    if (remainingMinor <= 0) return;
    const next: Record<string, string> = {};
    const sorted = [...customerOpenInvoices].sort((a, b) => a.due_date.localeCompare(b.due_date));
    for (const inv of sorted) {
      if (remainingMinor <= 0) break;
      const take = Math.min(remainingMinor, inv.balance_minor);
      if (take > 0) {
        next[inv.id] = (take / 100).toFixed(2);
        remainingMinor -= take;
      }
    }
    setRcptAllocKes(next);
  };

  const handleCreateReceipt = async () => {
    if (isReadOnlyRole) return;
    if (!rcptCustomerId) {
      onNotify('Select a customer for receipt.', 'err');
      return;
    }
    const amtMinor = kesStrToMinor(rcptAmountKes);
    if (amtMinor <= 0) {
      onNotify('Enter a positive receipt amount.', 'err');
      return;
    }
    const allocations = Object.entries(rcptAllocKes)
      .map(([invoice_id, val]) => ({ invoice_id, amount_minor: kesStrToMinor(val) }))
      .filter((a) => a.amount_minor > 0);

    setBusy(true);
    try {
      const res = await createArReceipt(
        {
          customer_id: rcptCustomerId,
          receipt_date: rcptDate,
          payment_method: rcptMethod,
          payment_reference: rcptRef.trim() || undefined,
          amount_minor: amtMinor,
          allocations,
          notes: rcptNotes.trim() || undefined,
        },
        sessionToken
      );
      onNotify(`Receipt ${res.receipt.receipt_no} posted (${res.journal_id})`, 'ok');
      setRcptRef('');
      setRcptAmountKes('');
      setRcptNotes('');
      setRcptAllocKes({});
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post customer receipt', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateNote = async () => {
    if (isReadOnlyRole) return;
    const amtMinor = kesStrToMinor(noteAmountKes);
    if (!noteCustomerId || amtMinor <= 0 || !noteReason.trim()) {
      onNotify('Customer, positive amount, and reason are required.', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await createArNote(
        {
          customer_id: noteCustomerId,
          invoice_id: noteInvoiceId || undefined,
          note_type: noteType,
          note_date: noteDate,
          account_code: noteAcctCode,
          tax_ty_cd: noteTaxCd,
          tax_inclusive: noteTaxInclusive,
          amount_minor: amtMinor,
          reason: noteReason.trim(),
        },
        sessionToken
      );
      onNotify(`${res.note.note_no} posted (${res.journal_id})`, 'ok');
      setNoteAmountKes('');
      setNoteReason('');
      setNoteInvoiceId('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post note', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestWriteOff = async () => {
    if (isReadOnlyRole) return;
    const amtMinor = kesStrToMinor(woAmountKes);
    if (!woInvoiceId || amtMinor <= 0 || !woReason.trim()) {
      onNotify('Select an open invoice, positive write-off amount, and reason.', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await requestArWriteOff(
        {
          invoice_id: woInvoiceId,
          write_off_date: woDate,
          amount_minor: amtMinor,
          expense_or_allowance_account_code: woExpAcct,
          reason: woReason.trim(),
        },
        sessionToken
      );
      onNotify(`Write-off queued for approval (${res.approval_id})`, 'ok');
      setWoAmountKes('');
      setWoReason('');
      setWoInvoiceId('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to request write-off', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDecideWriteOff = async (approvalId: string, decision: 'APPROVE' | 'REJECT') => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await governanceApi.decideApproval(
        approvalId,
        { decision, note: `Write-off ${decision.toLowerCase()}d from Customer Ledger` },
        sessionToken
      );
      onNotify(
        decision === 'APPROVE'
          ? `Write-off approved and posted (${res.posted_journal_id || 'GL synced'})`
          : 'Write-off rejected.',
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to process write-off decision', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleQueueDunning = async () => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await queueArDunningReminders(
        {
          ...(dunningFilterCustId ? { customer_id: dunningFilterCustId } : {}),
          channel: dunningChannel,
          as_of_date: asOfDate,
        },
        sessionToken
      );
      onNotify(`Queued ${res.queued_count} dunning reminder job(s) (SMS / wa.me text only).`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to queue dunning reminders', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDunningRule = async () => {
    if (isReadOnlyRole) return;
    if (!ruleStageCode.trim() || !ruleTemplate.trim()) {
      onNotify('Stage code and template text are required.', 'err');
      return;
    }
    setBusy(true);
    try {
      await upsertArDunningRule(
        {
          ...(ruleId ? { id: ruleId } : {}),
          stage_code: ruleStageCode.trim().toUpperCase(),
          days_overdue_min: Math.max(1, Math.trunc(Number(ruleMinDays || 1))),
          days_overdue_max: ruleMaxDays.trim() ? Math.trunc(Number(ruleMaxDays)) : null,
          channel: ruleChannel,
          template_text: ruleTemplate.trim(),
          effective_from: ruleEffFrom,
          verification_status: ruleVerifStatus,
          active: true,
        },
        sessionToken
      );
      onNotify('Dunning rule saved.', 'ok');
      setRuleId('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save dunning rule', 'err');
    } finally {
      setBusy(false);
    }
  };

  const copyText = (id: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    }
  };

  const rcptAllocatedMinor = useMemo(
    () =>
      Object.values(rcptAllocKes).reduce((s, val) => s + kesStrToMinor(val), 0),
    [rcptAllocKes]
  );

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-[#2EAB48]" />
            Accounts Receivable &amp; Customer Ledger
          </h3>
          <p className="text-xs text-slate-500">
            Credit accounts, non-till B2B invoices, receipt allocations, credit/debit notes,
            approval-gated write-offs, ageing PDFs, statements &amp; queued dunning
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-mono">
            Customers: <strong>{customers.length}</strong> · Open AR:{' '}
            <strong className="text-[#15803D]">{fmtMinorKes(totalOpenArMinor)}</strong>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAll()}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 inline-flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
        {(
          [
            ['customers', `Customers (${customers.length})`],
            ['invoices', `Credit Invoices (${invoices.length})`],
            ['receipts', `Receipts (${receipts.length})`],
            ['notes', `Credit / Debit Notes (${notes.length})`],
            ['write_offs', `Write-Offs (${writeOffs.length})`],
            ['ageing', 'Ageing & Dunning'],
            ['statement', 'Statements & PDF'],
          ] as Array<[LedgerTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
              if (key === 'statement' && stmtCustomerId && !statement) {
                void loadStatementForCustomer(stmtCustomerId);
              }
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              tab === key
                ? 'bg-[#2EAB48] border-[#2EAB48] text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ---------------- TAB: CUSTOMERS ---------------- */}
      {tab === 'customers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-900">
                {editingCustomerId ? 'Edit Customer Account' : 'Register Customer Account'}
              </h4>
              {editingCustomerId && (
                <button
                  type="button"
                  onClick={resetCustomerForm}
                  className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                >
                  Cancel Edit
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <input
                type="text"
                placeholder="Customer / Business Name *"
                value={custName}
                onChange={(e) => setCustName(e.target.value)}
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <input
                type="tel"
                placeholder="Phone (e.g. 0712345678)"
                value={custPhone}
                onChange={(e) => setCustPhone(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono"
              />
              <input
                type="text"
                placeholder="KRA PIN (Optional)"
                value={custKraPin}
                onChange={(e) => setCustKraPin(e.target.value.toUpperCase())}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono uppercase"
              />
              <input
                type="email"
                placeholder="Billing Email (Optional)"
                value={custEmail}
                onChange={(e) => setCustEmail(e.target.value)}
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Credit Limit (KES)</span>
                <input
                  type="number"
                  min={0}
                  step="100"
                  value={custLimitKes}
                  onChange={(e) => setCustLimitKes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Payment Terms (Days)</span>
                <input
                  type="number"
                  min={0}
                  value={custTermsDays}
                  onChange={(e) => setCustTermsDays(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Receivables GL Account</span>
                <MazeSelect
                  value={custRecAcct}
                  onChange={(e) => setCustRecAcct(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  {receivableAccounts.map((a) => (
                    <option key={a.account_code} value={a.account_code}>
                      {a.account_code} - {a.name}
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Account Status</span>
                <MazeSelect
                  value={custStatus}
                  onChange={(e) => setCustStatus(e.target.value as ArCustomerStatus)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="ON_HOLD">ON_HOLD (Blocks POS Credit)</option>
                  <option value="BLOCKED">BLOCKED</option>
                </MazeSelect>
              </label>
              <label className="sm:col-span-2 flex items-center gap-2 text-slate-700 font-medium">
                <input
                  type="checkbox"
                  checked={custLimitEnforced}
                  onChange={(e) => setCustLimitEnforced(e.target.checked)}
                />
                Enforce credit limit at POS checkout &amp; offline sync
              </label>
              <input
                type="text"
                placeholder="Notes (optional)"
                value={custNotes}
                onChange={(e) => setCustNotes(e.target.value)}
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
            </div>
            <Allow need="sales.create"><button
              type="button"
              disabled={busy || isReadOnlyRole}
              onClick={() => void handleSaveCustomer()}
              className="w-full px-3 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white text-xs font-semibold"
            >
              {editingCustomerId ? 'Update Customer Account' : 'Save Customer Account'}
            </button></Allow>
          </div>

          <div className="lg:col-span-7 overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2 px-2.5 text-left">Customer</th>
                  <th className="py-2 px-2.5 text-right">Limit</th>
                  <th className="py-2 px-2.5 text-right">Open AR</th>
                  <th className="py-2 px-2.5 text-right">Available</th>
                  <th className="py-2 px-2.5 text-left">Status</th>
                  <th className="py-2 px-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {customers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      No customer accounts registered yet.
                    </td>
                  </tr>
                )}
                {customers.map((c) => (
                  <tr key={c.id} className="border-b border-slate-100 hover:bg-slate-50/70">
                    <td className="py-2 px-2.5">
                      <div className="font-semibold text-slate-900">{c.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {c.phone || 'No phone'} · GL {c.receivable_account_code} · {c.payment_terms_days}d
                      </div>
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono">
                      {fmtMinorKes(c.credit_limit_minor)}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono font-semibold text-slate-900">
                      {fmtMinorKes(c.open_balance_minor || 0)}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono text-[#15803D]">
                      {c.available_credit_minor == null
                        ? 'Unlimited'
                        : fmtMinorKes(c.available_credit_minor)}
                    </td>
                    <td className="py-2 px-2.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          c.status === 'ACTIVE'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : c.status === 'ON_HOLD'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-red-50 text-red-700 border border-red-200'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCustomerId(c.id);
                          setCustName(c.name);
                          setCustPhone(c.phone || '');
                          setCustEmail(c.email || '');
                          setCustKraPin(c.kra_pin || '');
                          setCustLimitKes(String(Math.round(c.credit_limit_minor / 100)));
                          setCustLimitEnforced(Boolean(c.credit_limit_enforced));
                          setCustTermsDays(String(c.payment_terms_days));
                          setCustRecAcct(c.receivable_account_code || '1100');
                          setCustStatus(c.status);
                          setCustNotes(c.notes || '');
                        }}
                        className="px-2 py-1 rounded border border-slate-200 hover:bg-white text-[11px] font-semibold"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStmtCustomerId(c.id);
                          setTab('statement');
                          void loadStatementForCustomer(c.id);
                        }}
                        className="px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-semibold"
                      >
                        Statement
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- TAB: CREDIT INVOICES ---------------- */}
      {tab === 'invoices' && (
        <div className="space-y-5">
          <div className="rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
            <h4 className="text-xs font-bold text-slate-900">
              Issue Non-Till Credit Sales Invoice (Posts Balanced AR Journal)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <label className="sm:col-span-2 space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Customer *</span>
                <MazeSelect
                  value={invCustomerId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setInvCustomerId(id);
                    const c = customers.find((x) => x.id === id);
                    if (c) {
                      setInvRecAcct(c.receivable_account_code || '1100');
                      setInvDueDate(offsetIso(invDate, c.payment_terms_days || 30));
                    }
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Select customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.status})
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Invoice No</span>
                <input
                  type="text"
                  placeholder="Auto (INV-...)"
                  value={invNo}
                  onChange={(e) => setInvNo(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Invoice Date</span>
                <input
                  type="date"
                  value={invDate}
                  onChange={(e) => setInvDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Due Date</span>
                <input
                  type="date"
                  value={invDueDate}
                  onChange={(e) => setInvDueDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Revenue GL</span>
                <MazeSelect
                  value={invRevAcct}
                  onChange={(e) => setInvRevAcct(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  {revenueAccounts.map((a) => (
                    <option key={a.account_code} value={a.account_code}>
                      {a.account_code} - {a.name}
                    </option>
                  ))}
                </MazeSelect>
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-700">Invoice Line Items</span>
                <button
                  type="button"
                  onClick={() =>
                    setInvLines((prev) => [
                      ...prev,
                      {
                        description: '',
                        qty: '1',
                        unit_price_kes: '',
                        tax_ty_cd: 'B',
                        tax_inclusive: true,
                      },
                    ])
                  }
                  className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> Add Line
                </button>
              </div>
              {invLines.map((ln, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
                  <input
                    type="text"
                    placeholder="Item / Service description *"
                    value={ln.description}
                    onChange={(e) =>
                      setInvLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x))
                      )
                    }
                    className="col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    placeholder="Qty"
                    value={ln.qty}
                    onChange={(e) =>
                      setInvLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x))
                      )
                    }
                    className="col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Unit Price KES"
                    value={ln.unit_price_kes}
                    onChange={(e) =>
                      setInvLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, unit_price_kes: e.target.value } : x))
                      )
                    }
                    className="col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                  <MazeSelect
                    value={ln.tax_ty_cd}
                    onChange={(e) =>
                      setInvLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, tax_ty_cd: e.target.value } : x))
                      )
                    }
                    className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="B">VAT 16% (B)</option>
                    <option value="A">Exempt (A)</option>
                    <option value="C">Zero Rated (C)</option>
                    <option value="D">Non-VAT (D)</option>
                    <option value="E">8% Fuel/Spec (E)</option>
                  </MazeSelect>
                  <label className="col-span-1 flex items-center gap-1 text-[11px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={ln.tax_inclusive}
                      onChange={(e) =>
                        setInvLines((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, tax_inclusive: e.target.checked } : x
                          )
                        )
                      }
                    />
                    Incl.
                  </label>
                  <button
                    type="button"
                    disabled={invLines.length <= 1}
                    onClick={() =>
                      setInvLines((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="col-span-1 p-1.5 rounded border border-slate-200 text-slate-500 hover:text-red-600 disabled:opacity-40 justify-self-end"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <input
                type="text"
                placeholder="Invoice memo / LPO reference (optional)"
                value={invNotes}
                onChange={(e) => setInvNotes(e.target.value)}
                className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
              />
              <Allow need="ledger.post"><button
                type="button"
                disabled={busy || isReadOnlyRole}
                onClick={() => void handleCreateInvoice()}
                className="px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white text-xs font-semibold"
              >
                Post Credit Invoice to AR &amp; GL
              </button></Allow>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2 px-2.5 text-left">Invoice</th>
                  <th className="py-2 px-2.5 text-left">Customer</th>
                  <th className="py-2 px-2.5 text-left">Dates</th>
                  <th className="py-2 px-2.5 text-right">Total</th>
                  <th className="py-2 px-2.5 text-right">Balance</th>
                  <th className="py-2 px-2.5 text-left">Status / GL</th>
                </tr>
              </thead>
              <tbody>
                {invoices.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      No credit invoices recorded yet.
                    </td>
                  </tr>
                )}
                {invoices.map((inv) => (
                  <tr key={inv.id} className="border-b border-slate-100">
                    <td className="py-2 px-2.5 font-mono font-semibold text-slate-900">
                      {inv.invoice_no}
                      <div className="text-[10px] font-sans text-slate-500">{inv.source_kind}</div>
                    </td>
                    <td className="py-2 px-2.5 font-medium text-slate-800">
                      {inv.customer_name || inv.customer_id}
                    </td>
                    <td className="py-2 px-2.5 font-mono text-[11px] text-slate-600">
                      {inv.invoice_date} → Due {inv.due_date}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono">{fmtMinorKes(inv.total_minor)}</td>
                    <td className="py-2 px-2.5 text-right font-mono font-bold text-slate-900">
                      {fmtMinorKes(inv.balance_minor)}
                    </td>
                    <td className="py-2 px-2.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          inv.status === 'PAID'
                            ? 'bg-emerald-50 text-emerald-700'
                            : inv.status === 'WRITTEN_OFF'
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {inv.status}
                      </span>
                      {inv.journal_id && (
                        <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                          GL: {inv.journal_id}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- TAB: RECEIPTS & ALLOCATIONS ---------------- */}
      {tab === 'receipts' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
            <h4 className="text-xs font-bold text-slate-900">
              Record Customer Receipt &amp; Allocate to Invoices
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="sm:col-span-2 space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Customer *</span>
                <MazeSelect
                  value={rcptCustomerId}
                  onChange={(e) => {
                    setRcptCustomerId(e.target.value);
                    setRcptAllocKes({});
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Select customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (Open {fmtMinorKes(c.open_balance_minor || 0)})
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Receipt Date</span>
                <input
                  type="date"
                  value={rcptDate}
                  onChange={(e) => setRcptDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Payment Method</span>
                <MazeSelect
                  value={rcptMethod}
                  onChange={(e) =>
                    setRcptMethod(e.target.value as 'mpesa' | 'cash' | 'bank_transfer' | 'card')
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="mpesa">M-Pesa (1020)</option>
                  <option value="cash">Cash Drawer (1010)</option>
                  <option value="bank_transfer">Bank Transfer (1030)</option>
                  <option value="card">Card / PDQ (1030)</option>
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Amount Received (KES) *</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={rcptAmountKes}
                  onChange={(e) => setRcptAmountKes(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Reference (M-Pesa / Bank)</span>
                <input
                  type="text"
                  placeholder="e.g. UBA9XYZ12"
                  value={rcptRef}
                  onChange={(e) => setRcptRef(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                />
              </label>
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-slate-700">
                  Allocate to Open Invoices ({customerOpenInvoices.length})
                </span>
                <button
                  type="button"
                  onClick={handleAutoAllocateReceipt}
                  className="px-2 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 font-semibold"
                >
                  Auto-Allocate FIFO
                </button>
              </div>
              {customerOpenInvoices.length === 0 ? (
                <div className="text-[11px] text-slate-500 py-2">
                  No open invoices for this customer (receipt can still be recorded unallocated on account).
                </div>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {customerOpenInvoices.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-2 p-2 rounded border border-slate-200 bg-white text-xs"
                    >
                      <div>
                        <div className="font-mono font-semibold">{inv.invoice_no}</div>
                        <div className="text-[10px] text-slate-500">
                          Due {inv.due_date} · Bal {fmtMinorKes(inv.balance_minor)}
                        </div>
                      </div>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0.00"
                        value={rcptAllocKes[inv.id] || ''}
                        onChange={(e) =>
                          setRcptAllocKes((prev) => ({ ...prev, [inv.id]: e.target.value }))
                        }
                        className="w-28 px-2 py-1 rounded border border-slate-200 text-right font-mono"
                      />
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-between text-[11px] font-mono text-slate-600 pt-1">
                <span>Allocated: {fmtMinorKes(rcptAllocatedMinor)}</span>
                <span>
                  Unallocated:{' '}
                  {fmtMinorKes(Math.max(0, kesStrToMinor(rcptAmountKes) - rcptAllocatedMinor))}
                </span>
              </div>
            </div>

            <input
              type="text"
              placeholder="Notes (optional)"
              value={rcptNotes}
              onChange={(e) => setRcptNotes(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
            />
            <Allow need="ledger.post"><button
              type="button"
              disabled={busy || isReadOnlyRole}
              onClick={() => void handleCreateReceipt()}
              className="w-full px-3 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white text-xs font-semibold"
            >
              Post Customer Receipt to GL
            </button></Allow>
          </div>

          <div className="lg:col-span-6 overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2 px-2.5 text-left">Receipt</th>
                  <th className="py-2 px-2.5 text-left">Customer</th>
                  <th className="py-2 px-2.5 text-right">Amount</th>
                  <th className="py-2 px-2.5 text-right">Allocated</th>
                  <th className="py-2 px-2.5 text-left">GL</th>
                </tr>
              </thead>
              <tbody>
                {receipts.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      No AR receipts posted yet.
                    </td>
                  </tr>
                )}
                {receipts.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100">
                    <td className="py-2 px-2.5 font-mono font-semibold">
                      {r.receipt_no}
                      <div className="text-[10px] font-sans text-slate-500">
                        {r.receipt_date} · {r.payment_method.toUpperCase()}
                      </div>
                    </td>
                    <td className="py-2 px-2.5">{r.customer_name || r.customer_id}</td>
                    <td className="py-2 px-2.5 text-right font-mono font-semibold text-[#15803D]">
                      {fmtMinorKes(r.amount_minor)}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono">
                      {fmtMinorKes(r.allocated_minor)}
                    </td>
                    <td className="py-2 px-2.5 font-mono text-[10px] text-slate-500">
                      {r.journal_id || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- TAB: CREDIT & DEBIT NOTES ---------------- */}
      {tab === 'notes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
            <h4 className="text-xs font-bold text-slate-900">
              Issue Customer Credit or Debit Note
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Note Type</span>
                <MazeSelect
                  value={noteType}
                  onChange={(e) => {
                    const next = e.target.value as ArNoteType;
                    setNoteType(next);
                    setNoteAcctCode(next === 'CREDIT_NOTE' ? '4030' : '4020');
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="CREDIT_NOTE">CREDIT_NOTE (Reduces AR)</option>
                  <option value="DEBIT_NOTE">DEBIT_NOTE (Increases AR)</option>
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Note Date</span>
                <input
                  type="date"
                  value={noteDate}
                  onChange={(e) => setNoteDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                />
              </label>
              <label className="sm:col-span-2 space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Customer *</span>
                <MazeSelect
                  value={noteCustomerId}
                  onChange={(e) => {
                    setNoteCustomerId(e.target.value);
                    setNoteInvoiceId('');
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Select customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <label className="sm:col-span-2 space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">
                  Link Invoice (Optional)
                </span>
                <MazeSelect
                  value={noteInvoiceId}
                  onChange={(e) => setNoteInvoiceId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Customer account level (unlinked)</option>
                  {invoices
                    .filter((i) => i.customer_id === noteCustomerId)
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.invoice_no} (Bal {fmtMinorKes(i.balance_minor)})
                      </option>
                    ))}
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Amount (KES) *</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={noteAmountKes}
                  onChange={(e) => setNoteAmountKes(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Tax Code</span>
                <MazeSelect
                  value={noteTaxCd}
                  onChange={(e) => setNoteTaxCd(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="B">VAT 16% (B)</option>
                  <option value="A">Exempt (A)</option>
                  <option value="C">Zero Rated (C)</option>
                  <option value="D">Non-VAT (D)</option>
                </MazeSelect>
              </label>
              <label className="sm:col-span-2 space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Counter Revenue/Contra Account</span>
                <MazeSelect
                  value={noteAcctCode}
                  onChange={(e) => setNoteAcctCode(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  {revenueAccounts.map((a) => (
                    <option key={a.account_code} value={a.account_code}>
                      {a.account_code} - {a.name}
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <label className="sm:col-span-2 flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={noteTaxInclusive}
                  onChange={(e) => setNoteTaxInclusive(e.target.checked)}
                />
                Amount includes VAT
              </label>
              <input
                type="text"
                placeholder="Reason (e.g. Returned damaged stock / late charge) *"
                value={noteReason}
                onChange={(e) => setNoteReason(e.target.value)}
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
            </div>
            <Allow need="ledger.post"><button
              type="button"
              disabled={busy || isReadOnlyRole}
              onClick={() => void handleCreateNote()}
              className="w-full px-3 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white text-xs font-semibold"
            >
              Post {noteType === 'CREDIT_NOTE' ? 'Credit Note' : 'Debit Note'}
            </button></Allow>
          </div>

          <div className="lg:col-span-7 overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2 px-2.5 text-left">Note</th>
                  <th className="py-2 px-2.5 text-left">Customer</th>
                  <th className="py-2 px-2.5 text-left">Reason</th>
                  <th className="py-2 px-2.5 text-right">Total</th>
                  <th className="py-2 px-2.5 text-left">GL</th>
                </tr>
              </thead>
              <tbody>
                {notes.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      No credit or debit notes issued yet.
                    </td>
                  </tr>
                )}
                {notes.map((n) => (
                  <tr key={n.id} className="border-b border-slate-100">
                    <td className="py-2 px-2.5 font-mono font-semibold">
                      {n.note_no}
                      <div className="text-[10px] font-sans text-slate-500">
                        {n.note_type} · {n.note_date}
                      </div>
                    </td>
                    <td className="py-2 px-2.5">{n.customer_name || n.customer_id}</td>
                    <td className="py-2 px-2.5 text-slate-600">{n.reason}</td>
                    <td className="py-2 px-2.5 text-right font-mono font-semibold">
                      {fmtMinorKes(n.total_minor)}
                    </td>
                    <td className="py-2 px-2.5 font-mono text-[10px] text-slate-500">
                      {n.journal_id || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- TAB: WRITE-OFFS (MAKER-CHECKER) ---------------- */}
      {tab === 'write_offs' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
            <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
              Request Bad-Debt Write-Off (Maker-Checker Approval)
            </h4>
            <p className="text-[11px] text-slate-600">
              Write-offs create an approval request. Another authorized reviewer must approve before
              reducing the invoice balance or posting to GL.
            </p>
            <div className="space-y-2.5 text-xs">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Open Invoice *</span>
                <MazeSelect
                  value={woInvoiceId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setWoInvoiceId(id);
                    const inv = openInvoices.find((i) => i.id === id);
                    if (inv) setWoAmountKes((inv.balance_minor / 100).toFixed(2));
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Select open invoice...</option>
                  {openInvoices.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.invoice_no} — {i.customer_name || i.customer_id} (Bal{' '}
                      {fmtMinorKes(i.balance_minor)})
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">Write-Off Date</span>
                  <input
                    type="date"
                    value={woDate}
                    onChange={(e) => setWoDate(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">Amount (KES) *</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={woAmountKes}
                    onChange={(e) => setWoAmountKes(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">Debit Account</span>
                <MazeSelect
                  value={woExpAcct}
                  onChange={(e) => setWoExpAcct(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="5250">5250 - Bad Debt &amp; ECL Provision Expense</option>
                  <option value="1150">1150 - Allowance for Expected Credit Loss (ECL)</option>
                </MazeSelect>
              </label>
              <input
                type="text"
                placeholder="Write-off justification *"
                value={woReason}
                onChange={(e) => setWoReason(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
            </div>
            <Allow need="ledger.post"><button
              type="button"
              disabled={busy || isReadOnlyRole}
              onClick={() => void handleRequestWriteOff()}
              className="w-full px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-semibold"
            >
              Submit Write-Off for Approval
            </button></Allow>
          </div>

          <div className="lg:col-span-7 overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2 px-2.5 text-left">Invoice / Customer</th>
                  <th className="py-2 px-2.5 text-right">Amount</th>
                  <th className="py-2 px-2.5 text-left">Status</th>
                  <th className="py-2 px-2.5 text-right">Action / GL</th>
                </tr>
              </thead>
              <tbody>
                {writeOffs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400">
                      No write-off requests yet.
                    </td>
                  </tr>
                )}
                {writeOffs.map((w) => (
                  <tr key={w.id} className="border-b border-slate-100">
                    <td className="py-2 px-2.5">
                      <div className="font-mono font-semibold">{w.invoice_no || w.invoice_id}</div>
                      <div className="text-[11px] text-slate-600">
                        {w.customer_name || w.customer_id} · {w.reason}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono font-semibold">
                      {fmtMinorKes(w.amount_minor)}
                    </td>
                    <td className="py-2 px-2.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          w.approval_status === 'APPROVED'
                            ? 'bg-emerald-50 text-emerald-700'
                            : w.approval_status === 'REJECTED'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {w.approval_status}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 text-right">
                      {w.approval_status === 'PENDING_APPROVAL' && w.approval_id && !isReadOnlyRole ? (
                        <div className="inline-flex gap-1.5">
                          <Allow need="purchases.approve"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDecideWriteOff(w.approval_id!, 'APPROVE')}
                            className="px-2 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Approve
                          </button></Allow>
                          <Allow need="purchases.approve"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDecideWriteOff(w.approval_id!, 'REJECT')}
                            className="px-2 py-1 rounded border border-red-200 text-red-700 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3 h-3" /> Reject
                          </button></Allow>
                        </div>
                      ) : (
                        <span className="font-mono text-[10px] text-slate-500">
                          {w.journal_id || '-'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- TAB: AGEING & DUNNING ---------------- */}
      {tab === 'ageing' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-600">As of Date:</span>
              <input
                type="date"
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {ageing && (
                <button
                  type="button"
                  onClick={() => downloadArAgeingReportPdf(ageing, shopName, kraPin)}
                  className="px-3 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Download AR Ageing PDF
                </button>
              )}
            </div>
          </div>

          {ageing && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
                {[
                  ['Current', ageing.totals.current_minor],
                  ['0-30 Days', ageing.totals.days_0_30_minor],
                  ['31-60 Days', ageing.totals.days_31_60_minor],
                  ['61-90 Days', ageing.totals.days_61_90_minor],
                  ['90+ Days', ageing.totals.days_90_plus_minor],
                  ['Total Due', ageing.totals.total_outstanding_minor],
                ].map(([label, val]) => (
                  <div
                    key={String(label)}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3"
                  >
                    <div className="text-[11px] text-slate-500">{label}</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">
                      {fmtMinorKes(Number(val))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="py-2 px-2.5 text-left">Customer</th>
                      <th className="py-2 px-2.5 text-right">Current</th>
                      <th className="py-2 px-2.5 text-right">0-30d</th>
                      <th className="py-2 px-2.5 text-right">31-60d</th>
                      <th className="py-2 px-2.5 text-right">61-90d</th>
                      <th className="py-2 px-2.5 text-right">90+d</th>
                      <th className="py-2 px-2.5 text-right">Total Due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ageing.customers.filter((c) => c.total_outstanding_minor > 0).length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-400">
                          No outstanding receivables as of {ageing.as_of_date}.
                        </td>
                      </tr>
                    )}
                    {ageing.customers
                      .filter((c) => c.total_outstanding_minor > 0)
                      .map((row) => (
                        <tr key={row.customer_id} className="border-b border-slate-100">
                          <td className="py-2 px-2.5 font-medium">
                            {row.customer_name}
                            <div className="text-[10px] text-slate-500">
                              {row.open_invoice_count} open · Max overdue {row.max_days_overdue}d
                            </div>
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono">{fmtMinorKes(row.current_minor)}</td>
                          <td className="py-2 px-2.5 text-right font-mono">{fmtMinorKes(row.days_0_30_minor)}</td>
                          <td className="py-2 px-2.5 text-right font-mono">{fmtMinorKes(row.days_31_60_minor)}</td>
                          <td className="py-2 px-2.5 text-right font-mono">{fmtMinorKes(row.days_61_90_minor)}</td>
                          <td className="py-2 px-2.5 text-right font-mono text-red-700 font-semibold">
                            {fmtMinorKes(row.days_90_plus_minor)}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono font-bold">
                            {fmtMinorKes(row.total_outstanding_minor)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* Dunning Queue & Effective-Dated Rules */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2 border-t border-slate-200">
            <div className="lg:col-span-6 rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-[#2EAB48]" />
                  Dunning Reminder Queue (SMS &amp; WhatsApp Link Text Only)
                </h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <MazeSelect
                  value={dunningFilterCustId}
                  onChange={(e) => setDunningFilterCustId(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">All overdue customers</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={dunningChannel}
                  onChange={(e) => setDunningChannel(e.target.value as 'sms' | 'whatsapp_link')}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="whatsapp_link">WhatsApp Link + Text</option>
                  <option value="sms">SMS Text</option>
                </MazeSelect>
                <Allow need="sales.create"><button
                  type="button"
                  disabled={busy || isReadOnlyRole}
                  onClick={() => void handleQueueDunning()}
                  className="px-3 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white font-semibold"
                >
                  Queue Overdue Jobs
                </button></Allow>
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {dunningLogs.length === 0 && (
                  <div className="text-[11px] text-slate-400 py-3">
                    No dunning jobs queued yet.
                  </div>
                )}
                {dunningLogs.map((log) => (
                  <div key={log.id} className="rounded border border-slate-200 bg-white p-2.5 text-[11px] space-y-1">
                    <div className="flex items-center justify-between font-semibold text-slate-800">
                      <span>
                        {log.customer_name || log.customer_id} · {log.phone || 'No phone'} ({log.channel})
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">Job: {log.job_id || '-'}</span>
                    </div>
                    <p className="text-slate-600">{log.message_text}</p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => copyText(`${log.id}_msg`, log.message_text)}
                        className="px-2 py-0.5 rounded border border-slate-200 text-[10px] font-semibold inline-flex items-center gap-1"
                      >
                        {copiedId === `${log.id}_msg` ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        Copy Text
                      </button>
                      {log.whatsapp_link && (
                        <button
                          type="button"
                          onClick={() => copyText(`${log.id}_wa`, log.whatsapp_link!)}
                          className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-[10px] font-semibold inline-flex items-center gap-1"
                        >
                          {copiedId === `${log.id}_wa` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          Copy WhatsApp Link
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 rounded-lg border border-slate-200 p-4 space-y-3">
              <h4 className="text-xs font-bold text-slate-900">
                Effective-Dated Dunning Rules
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <input
                  type="text"
                  placeholder="Stage Code"
                  value={ruleStageCode}
                  onChange={(e) => setRuleStageCode(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Min Days"
                  value={ruleMinDays}
                  onChange={(e) => setRuleMinDays(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  placeholder="Max Days"
                  value={ruleMaxDays}
                  onChange={(e) => setRuleMaxDays(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
                <MazeSelect
                  value={ruleVerifStatus}
                  onChange={(e) =>
                    setRuleVerifStatus(e.target.value as 'NEEDS_VERIFICATION' | 'VERIFIED')
                  }
                  className="px-2 py-1.5 rounded border border-slate-200"
                >
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  <option value="VERIFIED">VERIFIED</option>
                </MazeSelect>
                <MazeSelect
                  value={ruleChannel}
                  onChange={(e) => setRuleChannel(e.target.value as ArDunningChannel)}
                  className="px-2 py-1.5 rounded border border-slate-200"
                >
                  <option value="both">both</option>
                  <option value="whatsapp_link">whatsapp_link</option>
                  <option value="sms">sms</option>
                </MazeSelect>
                <input
                  type="date"
                  value={ruleEffFrom}
                  onChange={(e) => setRuleEffFrom(e.target.value)}
                  className="px-2 py-1.5 rounded border border-slate-200"
                />
                <Allow need="branches.manage"><button
                  type="button"
                  disabled={busy || isReadOnlyRole}
                  onClick={() => void handleSaveDunningRule()}
                  className="sm:col-span-2 px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
                >
                  Save Rule
                </button></Allow>
              </div>
              <textarea
                rows={2}
                value={ruleTemplate}
                onChange={(e) => setRuleTemplate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 text-xs"
              />
              <div className="space-y-1 max-h-36 overflow-y-auto text-[11px]">
                {dunningRules.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 py-2 border-b border-slate-100"
                  >
                    <div className="min-w-0 flex-1 break-words">
                      <span className="font-mono font-bold">{r.stage_code}</span> ({r.days_overdue_min}–
                      {r.days_overdue_max ?? '∞'}d) · eff {r.effective_from}
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 self-start sm:self-center whitespace-nowrap ${
                        r.verification_status === 'NEEDS_VERIFICATION'
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {r.verification_status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB: CUSTOMER STATEMENT & PDF ---------------- */}
      {tab === 'statement' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-2.5 text-xs">
            <label className="min-w-[200px] flex-1 space-y-1">
              <span className="text-[11px] font-semibold text-slate-600">Customer</span>
              <MazeSelect
                value={stmtCustomerId}
                onChange={(e) => setStmtCustomerId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="">Select customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </MazeSelect>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-600">From</span>
              <input
                type="date"
                value={stmtFromDate}
                onChange={(e) => setStmtFromDate(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-600">To</span>
              <input
                type="date"
                value={stmtToDate}
                onChange={(e) => setStmtToDate(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              />
            </label>
            <button
              type="button"
              disabled={busy || !stmtCustomerId}
              onClick={() => void loadStatementForCustomer(stmtCustomerId)}
              className="px-3.5 py-2 rounded-lg bg-slate-900 text-white font-semibold"
            >
              Load Statement
            </button>
            {statement && (
              <>
                <button
                  type="button"
                  onClick={() => downloadCustomerStatementPdf(statement, shopName, kraPin)}
                  className="px-3.5 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold inline-flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5" /> Statement PDF
                </button>
                <button
                  type="button"
                  onClick={() => printCustomerStatementSheet(statement, shopName, kraPin)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" /> Print
                </button>
              </>
            )}
          </div>

          {!statement ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Select a customer and click Load Statement to view running balance and export PDF.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Opening Balance</div>
                  <div className="font-mono font-bold mt-0.5">
                    {fmtMinorKes(statement.opening_balance_minor)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Period Debits</div>
                  <div className="font-mono font-bold mt-0.5">
                    {fmtMinorKes(statement.total_debits_minor)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Period Credits</div>
                  <div className="font-mono font-bold text-[#15803D] mt-0.5">
                    {fmtMinorKes(statement.total_credits_minor)}
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                  <div className="text-[11px] text-emerald-800">Closing Balance Due</div>
                  <div className="font-mono font-bold text-emerald-900 mt-0.5">
                    {fmtMinorKes(statement.closing_balance_minor)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="py-2 px-2.5 text-left">Date</th>
                      <th className="py-2 px-2.5 text-left">Ref / Type</th>
                      <th className="py-2 px-2.5 text-left">Description</th>
                      <th className="py-2 px-2.5 text-right">Debit</th>
                      <th className="py-2 px-2.5 text-right">Credit</th>
                      <th className="py-2 px-2.5 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statement.lines.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-400">
                          No statement activity between {statement.from_date} and {statement.to_date}.
                        </td>
                      </tr>
                    )}
                    {statement.lines.map((ln) => (
                      <tr key={`${ln.doc_type}_${ln.doc_id}`} className="border-b border-slate-100">
                        <td className="py-2 px-2.5 font-mono">{ln.date}</td>
                        <td className="py-2 px-2.5">
                          <span className="font-mono font-semibold">{ln.reference}</span>
                          <div className="text-[10px] text-slate-500">{ln.doc_type}</div>
                        </td>
                        <td className="py-2 px-2.5 text-slate-700">{ln.description}</td>
                        <td className="py-2 px-2.5 text-right font-mono">
                          {ln.debit_minor > 0 ? fmtMinorKes(ln.debit_minor) : '-'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono text-[#15803D]">
                          {ln.credit_minor > 0 ? fmtMinorKes(ln.credit_minor) : '-'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono font-bold">
                          {fmtMinorKes(ln.running_balance_minor)}
                        </td>
                      </tr>
                    ))}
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
