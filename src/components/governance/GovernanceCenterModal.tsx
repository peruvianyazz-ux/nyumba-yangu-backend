import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  GitBranch,
  Link2,
  Plus,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { WorkflowDesignerPanel } from '../workflows/WorkflowDesignerPanel.tsx';
import { FraudAnomalyConsole } from '../fraud/FraudAnomalyConsole.tsx';
import { ApiHttpError } from '../../lib/api.ts';
import {
  governanceApi,
  type AuditVerifyApiResponse,
  type StaffActorHeaders,
} from '../../lib/governanceApi.ts';
import {
  parseApprovalSignatures,
  type ApprovalRecord,
  type BusinessExpenseRecord,
  type SupplierInvoiceRecord,
} from '../../shared/governance/approvals.ts';
import type { AuditEventRecord } from '../../shared/governance/auditChain.ts';
import { kesToMinor, minorToKes } from '../../shared/migration/normalizeVendorState.ts';
import {
  buildDefaultSeedBusinessRules,
  type BusinessRuleRow,
  type RuleAction,
  type RuleFlow,
  type RuleOperator,
} from '../../shared/rules.ts';

export type GovernanceTab = 'approvals' | 'rules' | 'workflows' | 'audit' | 'fraud';

interface GovernanceCenterModalProps {
  open: boolean;
  initialTab?: GovernanceTab;
  businessId: string;
  actorUid: string;
  actorName?: string;
  staffHeaders?: StaffActorHeaders;
  token?: string | null;
  onClose: () => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
  onRulesUpdated?: (rules: BusinessRuleRow[]) => void;
  onApprovalsUpdated?: (pendingCount: number) => void;
  onApplyApprovedAction?: (approval: ApprovalRecord) => void;
}

const FLOW_METRIC_SUGGESTIONS: Record<RuleFlow, Array<{ metric: string; label: string }>> = {
  pos_discount: [
    { metric: 'discount_pct_bps', label: 'Discount % in bps (1500 = 15%)' },
    { metric: 'discount_amount_minor', label: 'Discount amount (minor units)' },
  ],
  pos_sale: [
    { metric: 'sale_total_minor', label: 'Sale total (minor units)' },
    { metric: 'discount_pct_bps', label: 'Cart discount % (bps)' },
  ],
  pos_void: [{ metric: 'void_amount_minor', label: 'Voided sale total (minor units)' }],
  pos_refund: [{ metric: 'refund_amount_minor', label: 'Refund total (minor units)' }],
  purchase_order: [
    { metric: 'po_total_minor', label: 'PO total (minor units)' },
    { metric: 'item_count', label: 'PO line count' },
  ],
  stock_adjustment: [
    { metric: 'stock_adjust_abs_units', label: 'Absolute stock adjustment units' },
  ],
  high_value_stock_adjustment: [
    { metric: 'adjustment_value_minor', label: 'High-value adjustment total (minor units)' },
    { metric: 'stock_adjust_abs_units', label: 'Absolute adjusted qty' },
  ],
  supplier_invoice_payment: [
    { metric: 'supplier_invoice_unapproved', label: 'Unapproved flag (1 = unapproved)' },
    { metric: 'invoice_total_minor', label: 'Invoice total (minor units)' },
  ],
  expense: [
    { metric: 'expense_self_approval', label: 'Self-approval flag (1 = self)' },
    { metric: 'expense_total_minor', label: 'Expense total (minor units)' },
  ],
};

function formatKesMinor(minor: number): string {
  const kes = minorToKes(minor);
  return `KES ${kes.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function shortHash(hash?: string | null): string {
  if (!hash) return '—';
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

export const GovernanceCenterModal: React.FC<GovernanceCenterModalProps> = ({
  open,
  initialTab = 'approvals',
  businessId,
  actorUid,
  actorName,
  staffHeaders,
  token,
  onClose,
  onNotify,
  onRulesUpdated,
  onApprovalsUpdated,
  onApplyApprovedAction,
}) => {
  const [activeTab, setActiveTab] = useState<GovernanceTab>(initialTab);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [workerOffline, setWorkerOffline] = useState(false);
  const [error, setError] = useState('');

  // Approvals & Payables / Expenses state
  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'>(
    'PENDING'
  );
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [serverActorUid, setServerActorUid] = useState(actorUid);
  const [decisionNote, setDecisionNote] = useState<Record<string, string>>({});
  const [invoices, setInvoices] = useState<SupplierInvoiceRecord[]>([]);
  const [expenses, setExpenses] = useState<BusinessExpenseRecord[]>([]);

  // Supplier Invoice quick form
  const [invNo, setInvNo] = useState('');
  const [invSupplier, setInvSupplier] = useState('');
  const [invAmountKes, setInvAmountKes] = useState('');
  const [invPayMethod, setInvPayMethod] = useState<'mpesa' | 'bank_transfer' | 'cash'>('mpesa');

  // Expense quick form
  const [expTitle, setExpTitle] = useState('');
  const [expPayee, setExpPayee] = useState('');
  const [expAmountKes, setExpAmountKes] = useState('');

  // Business Rules state
  const [rules, setRules] = useState<BusinessRuleRow[]>([]);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleFlow, setRuleFlow] = useState<RuleFlow>('pos_discount');
  const [ruleName, setRuleName] = useState('');
  const [ruleMetric, setRuleMetric] = useState('discount_pct_bps');
  const [ruleOp, setRuleOp] = useState<RuleOperator>('gt');
  const [ruleThreshold, setRuleThreshold] = useState('1500');
  const [ruleAction, setRuleAction] = useState<RuleAction>('require_approval');
  const [ruleReqApprovals, setRuleReqApprovals] = useState('1');
  const [ruleBranchId, setRuleBranchId] = useState('*');
  const [ruleEffectiveFrom, setRuleEffectiveFrom] = useState('2026-01-01');
  const [ruleEffectiveTo, setRuleEffectiveTo] = useState('');
  const [ruleActive, setRuleActive] = useState(true);
  const [ruleVerified, setRuleVerified] = useState(false);

  // Audit chain state
  const [auditEvents, setAuditEvents] = useState<AuditEventRecord[]>([]);
  const [verifyResult, setVerifyResult] = useState<AuditVerifyApiResponse | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [initialTab, open]);

  const loadAll = useCallback(async () => {
    if (!open || !businessId) return;
    setLoading(true);
    setError('');
    try {
      const [aprRes, rulesRes, invRes, expRes, audRes] = await Promise.all([
        governanceApi.listApprovals('ALL', token, staffHeaders),
        governanceApi.listRules(token, staffHeaders),
        governanceApi.listSupplierInvoices(token, staffHeaders),
        governanceApi.listExpenses(token, staffHeaders),
        governanceApi.listAuditEvents(token, 50, null, staffHeaders),
      ]);
      setApprovals(aprRes.approvals || []);
      setServerActorUid(aprRes.actor_uid || actorUid);
      setRules(rulesRes.rules || []);
      setInvoices(invRes.invoices || []);
      setExpenses(expRes.expenses || []);
      setAuditEvents(audRes.events || []);
      setWorkerOffline(false);
      onRulesUpdated?.(rulesRes.rules || []);
      onApprovalsUpdated?.(
        (aprRes.approvals || []).filter((a) => a.status === 'PENDING').length
      );
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 501) {
        setWorkerOffline(true);
        const seed = buildDefaultSeedBusinessRules(businessId);
        setRules(seed);
        onRulesUpdated?.(seed);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load governance workspace.');
      }
    } finally {
      setLoading(false);
    }
  }, [actorUid, businessId, onApprovalsUpdated, onRulesUpdated, open, staffHeaders, token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredApprovals = useMemo(() => {
    if (statusFilter === 'ALL') return approvals;
    return approvals.filter((a) => a.status === statusFilter);
  }, [approvals, statusFilter]);

  const pendingCount = useMemo(
    () => approvals.filter((a) => a.status === 'PENDING').length,
    [approvals]
  );

  const handleDecide = async (approval: ApprovalRecord, decision: 'APPROVE' | 'REJECT') => {
    if (workerOffline) {
      onNotify?.('Connect to Cloudflare Worker D1 to record approvals.', 'err');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await governanceApi.decideApproval(
        approval.id,
        {
          decision,
          note: decisionNote[approval.id]?.trim() || undefined,
          approver_name: actorName,
        },
        token,
        staffHeaders
      );
      onNotify?.(
        res.approval.status === 'APPROVED'
          ? `Approved ${approval.action_type}${res.posted_journal_id ? ` · Journal ${res.posted_journal_id}` : ''}`
          : res.approval.status === 'REJECTED'
            ? `Rejected ${approval.action_type}`
            : `Signature recorded (${parseApprovalSignatures(res.approval.approvals_json).length}/${res.approval.required_approvals})`
      );
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Approval decision failed.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSupplierInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const totalMinor = kesToMinor(Number(invAmountKes));
    if (!invNo.trim() || !invSupplier.trim() || totalMinor <= 0) {
      onNotify?.('Enter invoice number, supplier name, and positive KES amount.', 'err');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await governanceApi.createSupplierInvoice(
        {
          invoice_no: invNo.trim(),
          supplier_name: invSupplier.trim(),
          total_minor: totalMinor,
        },
        token,
        staffHeaders
      );
      setInvNo('');
      setInvSupplier('');
      setInvAmountKes('');
      onNotify?.(
        `Supplier invoice ${res.invoice.invoice_no} queued for approval (${res.approval_id}). Unpayable until approved.`
      );
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create supplier invoice.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handlePaySupplierInvoice = async (inv: SupplierInvoiceRecord) => {
    setSaving(true);
    setError('');
    try {
      const res = await governanceApi.paySupplierInvoice(
        inv.id,
        { payment_method: invPayMethod },
        token,
        staffHeaders
      );
      onNotify?.(
        `Paid supplier invoice ${res.invoice.invoice_no} · Journal ${res.journal_id || 'posted'}`
      );
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Payment blocked.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const totalMinor = kesToMinor(Number(expAmountKes));
    if (!expTitle.trim() || totalMinor <= 0) {
      onNotify?.('Enter expense title and positive KES amount.', 'err');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await governanceApi.submitExpense(
        {
          title: expTitle.trim(),
          payee_name: expPayee.trim() || undefined,
          total_minor: totalMinor,
        },
        token,
        staffHeaders
      );
      setExpTitle('');
      setExpPayee('');
      setExpAmountKes('');
      onNotify?.(
        `Expense submitted (${res.approval_id}). Another checker must approve (self-approval blocked).`
      );
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to submit expense.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  const startEditRule = (rule: BusinessRuleRow) => {
    setEditingRuleId(rule.id);
    setRuleFlow(rule.flow as RuleFlow);
    setRuleName(rule.name);
    setRuleMetric(rule.metric);
    setRuleOp(rule.op);
    setRuleThreshold(String(rule.threshold));
    setRuleAction(rule.action);
    setRuleReqApprovals(String(rule.required_approvals || 1));
    setRuleBranchId(rule.branch_id || '*');
    setRuleEffectiveFrom((rule.effective_from || '2026-01-01').slice(0, 10));
    setRuleEffectiveTo(rule.effective_to ? rule.effective_to.slice(0, 10) : '');
    setRuleActive(Boolean(rule.active && rule.active !== 0));
    setRuleVerified(rule.verification_status === 'VERIFIED');
  };

  const resetRuleForm = () => {
    setEditingRuleId(null);
    setRuleName('');
    setRuleThreshold('1500');
    setRuleReqApprovals('1');
    setRuleEffectiveTo('');
    setRuleActive(true);
    setRuleVerified(false);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const thresholdNum = Number(ruleThreshold);
    if (!ruleName.trim() || !ruleMetric.trim() || !Number.isFinite(thresholdNum)) {
      onNotify?.('Rule name, metric, and finite threshold are required.', 'err');
      return;
    }
    if (workerOffline) {
      onNotify?.('Connect to Cloudflare Worker D1 to save governance rules.', 'err');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await governanceApi.saveRule(
        {
          ...(editingRuleId ? { id: editingRuleId } : {}),
          branch_id: ruleBranchId.trim() || '*',
          flow: ruleFlow,
          name: ruleName.trim(),
          metric: ruleMetric.trim(),
          op: ruleOp,
          threshold: Math.round(thresholdNum),
          action: ruleAction,
          required_approvals: Math.max(1, Math.trunc(Number(ruleReqApprovals || 1))),
          effective_from: ruleEffectiveFrom || '2026-01-01',
          effective_to: ruleEffectiveTo.trim() || null,
          verification_status: ruleVerified ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          active: ruleActive,
        },
        token,
        staffHeaders
      );
      onNotify?.(editingRuleId ? 'Business rule updated.' : 'Business rule added.');
      resetRuleForm();
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save business rule.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyAuditChain = async () => {
    if (workerOffline) {
      onNotify?.('Audit chain verification requires Cloudflare Worker D1.', 'err');
      return;
    }
    setVerifying(true);
    setError('');
    try {
      let cursor = 1;
      let totalChecked = 0;
      let finalRes: AuditVerifyApiResponse | null = null;
      for (let page = 0; page < 20; page += 1) {
        const res = await governanceApi.verifyAuditChain(token, cursor, 200, staffHeaders);
        totalChecked += res.checked_count;
        finalRes = {
          ...res,
          checked_count: totalChecked,
        };
        if (!res.valid || !res.has_more || !res.next_cursor_seq) {
          break;
        }
        cursor = res.next_cursor_seq;
      }
      setVerifyResult(finalRes);
      if (finalRes?.valid) {
        onNotify?.(`SHA-256 chain verified (${finalRes.checked_count} event(s), intact).`);
      } else if (finalRes?.first_broken_link) {
        onNotify?.(
          `Broken link at seq #${finalRes.first_broken_link.seq}: ${finalRes.first_broken_link.reason}`,
          'err'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setVerifying(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Approvals, Rules & Audit Chain"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <Scale className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Governance: Maker-Checker, Rules &amp; Audit Chain
              </h2>
              <p className="text-[11px] text-slate-500">
                Active actor: <span className="font-semibold text-slate-700">{actorName || serverActorUid}</span>{' '}
                ({serverActorUid})
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close governance modal"
              className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:bg-slate-50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3 border-b border-slate-200 flex flex-wrap gap-2 bg-slate-50/70">
          <button
            type="button"
            onClick={() => setActiveTab('approvals')}
            className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'approvals'
                ? 'border-emerald-700 text-emerald-800 bg-white rounded-t-lg'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            Approvals Inbox ({pendingCount} pending)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rules')}
            className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'rules'
                ? 'border-emerald-700 text-emerald-800 bg-white rounded-t-lg'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Business Rules ({rules.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('workflows')}
            className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'workflows'
                ? 'border-emerald-700 text-emerald-800 bg-white rounded-t-lg'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" />
            Workflows
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'audit'
                ? 'border-emerald-700 text-emerald-800 bg-white rounded-t-lg'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            SHA-256 Audit Chain ({auditEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('fraud')}
            className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'fraud'
                ? 'border-emerald-700 text-emerald-800 bg-white rounded-t-lg'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Fraud Inbox
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {workerOffline && (
            <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Running in local preview mode (D1 Worker endpoint returned 501). Showing default
                NEEDS_VERIFICATION rule templates.
              </span>
            </div>
          )}
          {error && (
            <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800 font-medium">
              {error}
            </div>
          )}

          {/* TAB 1: APPROVALS INBOX + PAYABLES / EXPENSES */}
          {activeTab === 'approvals' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                        statusFilter === st
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-slate-500">
                  Maker-checker: requester cannot approve their own request.
                </span>
              </div>

              {filteredApprovals.length === 0 ? (
                <div className="p-6 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-500">
                  No approval requests in {statusFilter} state.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredApprovals.map((apr) => {
                    const sigs = parseApprovalSignatures(apr.approvals_json);
                    const isSelf = apr.requested_by_uid === serverActorUid;
                    const alreadySigned = sigs.some((s) => s.approver_uid === serverActorUid);
                    const isActionable = apr.status === 'PENDING';
                    return (
                      <div
                        key={apr.id}
                        className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                                {apr.action_type}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                                  apr.status === 'APPROVED'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : apr.status === 'REJECTED'
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-amber-100 text-amber-900'
                                }`}
                              >
                                {apr.status} ({sigs.length}/{apr.required_approvals})
                              </span>
                              <span className="text-[11px] font-mono text-slate-500">{apr.id}</span>
                              {apr.assigned_role && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                  Assignee: {apr.assigned_role}
                                </span>
                              )}
                              {Number(apr.escalation_level || 0) > 0 && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-red-100 text-red-800">
                                  Escalated L{apr.escalation_level}
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-bold text-slate-900 mt-1">{apr.summary}</p>
                            <p className="text-[11px] text-slate-500">
                              Requested by{' '}
                              <span className="font-semibold text-slate-700">
                                {apr.requested_by_name || apr.requested_by_uid}
                              </span>{' '}
                              · Amount: <span className="font-semibold">{formatKesMinor(apr.amount_minor)}</span>{' '}
                              · {apr.created_at.slice(0, 16).replace('T', ' ')}
                            </p>
                          </div>

                          {apr.status === 'APPROVED' && onApplyApprovedAction && (
                            <button
                              type="button"
                              onClick={() => onApplyApprovedAction(apr)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800"
                            >
                              Use Approval ID ({apr.id})
                            </button>
                          )}
                        </div>

                        {sigs.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {sigs.map((sig) => (
                              <span
                                key={`${apr.id}_${sig.approver_uid}`}
                                className="text-[10px] px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold"
                              >
                                {sig.decision}: {sig.approver_name || sig.approver_uid}
                              </span>
                            ))}
                          </div>
                        )}

                        {isActionable && (
                          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              placeholder="Optional decision note"
                              value={decisionNote[apr.id] || ''}
                              onChange={(e) =>
                                setDecisionNote((prev) => ({ ...prev, [apr.id]: e.target.value }))
                              }
                              className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
                            />
                            {isSelf ? (
                              <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                                Self-approval blocked — switch to another checker/manager
                              </span>
                            ) : alreadySigned ? (
                              <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg">
                                Already signed by you (awaiting checker #2)
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleDecide(apr, 'APPROVE')}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleDecide(apr, 'REJECT')}
                                  className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
                                >
                                  Reject
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Governed Supplier Invoices & Expenses */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-900">
                      Supplier Invoices (Unpayable Until Approved)
                    </h3>
                    <MazeSelect
                      aria-label="Supplier invoice payment method"
                      value={invPayMethod}
                      onChange={(e) =>
                        setInvPayMethod(e.target.value as 'mpesa' | 'bank_transfer' | 'cash')
                      }
                      className="text-[11px] border border-slate-200 rounded px-2 py-1 bg-white"
                    >
                      <option value="mpesa">Pay via M-Pesa</option>
                      <option value="bank_transfer">Pay via Bank</option>
                      <option value="cash">Pay via Cash</option>
                    </MazeSelect>
                  </div>
                  <form onSubmit={handleCreateSupplierInvoice} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder="Inv #"
                      value={invNo}
                      onChange={(e) => setInvNo(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                    <input
                      type="text"
                      placeholder="Supplier"
                      value={invSupplier}
                      onChange={(e) => setInvSupplier(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                    <div className="flex gap-1">
                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        placeholder="KES"
                        value={invAmountKes}
                        onChange={(e) => setInvAmountKes(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                      />
                      <button
                        type="submit"
                        disabled={saving}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold shrink-0"
                      >
                        Add
                      </button>
                    </div>
                  </form>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {invoices.map((inv) => (
                      <div
                        key={inv.id}
                        className="p-2.5 rounded-lg bg-white border border-slate-200 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-bold text-slate-900">
                            {inv.invoice_no} · {inv.supplier_name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatKesMinor(inv.total_minor)} · Approval:{' '}
                            <span className="font-semibold">{inv.approval_status}</span> ·{' '}
                            {inv.payment_status}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={saving || inv.payment_status === 'PAID'}
                          onClick={() => void handlePaySupplierInvoice(inv)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                            inv.payment_status === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800'
                              : inv.approval_status !== 'APPROVED'
                                ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                                : 'bg-emerald-700 text-white hover:bg-emerald-800'
                          }`}
                        >
                          {inv.payment_status === 'PAID'
                            ? 'Paid'
                            : inv.approval_status !== 'APPROVED'
                              ? 'Pay (Blocked)'
                              : 'Pay Now'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                  <h3 className="text-xs font-bold text-slate-900">
                    Business Expenses (No Self-Approval)
                  </h3>
                  <form onSubmit={handleSubmitExpense} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder="Expense title"
                      value={expTitle}
                      onChange={(e) => setExpTitle(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                    <input
                      type="text"
                      placeholder="Payee"
                      value={expPayee}
                      onChange={(e) => setExpPayee(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                    <div className="flex gap-1">
                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        placeholder="KES"
                        value={expAmountKes}
                        onChange={(e) => setExpAmountKes(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                      />
                      <button
                        type="submit"
                        disabled={saving}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold shrink-0"
                      >
                        Submit
                      </button>
                    </div>
                  </form>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {expenses.map((exp) => (
                      <div
                        key={exp.id}
                        className="p-2.5 rounded-lg bg-white border border-slate-200 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-bold text-slate-900">{exp.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatKesMinor(exp.total_minor)} · By {exp.submitted_by_uid} ·{' '}
                            <span className="font-semibold">{exp.approval_status}</span>
                          </div>
                        </div>
                        {exp.journal_id && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-50 text-emerald-800">
                            {exp.journal_id}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: BUSINESS RULES EDITOR */}
          {activeTab === 'rules' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={handleSaveRule}
                className="lg:col-span-5 p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3 h-fit"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-emerald-700" />
                    {editingRuleId ? 'Edit Governance Rule' : 'Add Governance Rule'}
                  </h3>
                  {editingRuleId && (
                    <button
                      type="button"
                      onClick={resetRuleForm}
                      className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                    >
                      Cancel edit
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Flow</label>
                  <MazeSelect
                    value={ruleFlow}
                    onChange={(e) => {
                      const nextFlow = e.target.value as RuleFlow;
                      setRuleFlow(nextFlow);
                      const firstMetric = FLOW_METRIC_SUGGESTIONS[nextFlow]?.[0]?.metric;
                      if (firstMetric) setRuleMetric(firstMetric);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    <option value="pos_discount">pos_discount (POS Discount)</option>
                    <option value="pos_sale">pos_sale (POS Sale)</option>
                    <option value="pos_void">pos_void (POS Void)</option>
                    <option value="pos_refund">pos_refund (POS Credit Note / Refund)</option>
                    <option value="purchase_order">purchase_order (Purchase Order)</option>
                    <option value="stock_adjustment">stock_adjustment (Stock Adjustment)</option>
                    <option value="supplier_invoice_payment">supplier_invoice_payment</option>
                    <option value="expense">expense (Expense Approval)</option>
                  </MazeSelect>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Rule Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Discount above 15% requires manager"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Metric
                    </label>
                    <input
                      type="text"
                      required
                      value={ruleMetric}
                      onChange={(e) => setRuleMetric(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Op
                    </label>
                    <MazeSelect
                      value={ruleOp}
                      onChange={(e) => setRuleOp(e.target.value as RuleOperator)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs font-mono bg-white"
                    >
                      <option value="gt">&gt; (gt)</option>
                      <option value="gte">&gt;= (gte)</option>
                      <option value="lt">&lt; (lt)</option>
                      <option value="lte">&lt;= (lte)</option>
                      <option value="eq">= (eq)</option>
                      <option value="neq">!= (neq)</option>
                    </MazeSelect>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1">
                  {(FLOW_METRIC_SUGGESTIONS[ruleFlow] || []).map((s) => (
                    <button
                      key={s.metric}
                      type="button"
                      onClick={() => setRuleMetric(s.metric)}
                      className="text-[10px] px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600 hover:border-emerald-400"
                    >
                      {s.metric} — {s.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Threshold (int)
                    </label>
                    <input
                      type="number"
                      required
                      value={ruleThreshold}
                      onChange={(e) => setRuleThreshold(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Action
                    </label>
                    <MazeSelect
                      value={ruleAction}
                      onChange={(e) => setRuleAction(e.target.value as RuleAction)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    >
                      <option value="require_approval">require_approval</option>
                      <option value="block">block</option>
                      <option value="flag">flag</option>
                    </MazeSelect>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Approvers
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="5"
                      value={ruleReqApprovals}
                      onChange={(e) => setRuleReqApprovals(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Branch (* = all)
                    </label>
                    <input
                      type="text"
                      value={ruleBranchId}
                      onChange={(e) => setRuleBranchId(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Effective From
                    </label>
                    <input
                      type="date"
                      value={ruleEffectiveFrom}
                      onChange={(e) => setRuleEffectiveFrom(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Effective To
                    </label>
                    <input
                      type="date"
                      value={ruleEffectiveTo}
                      onChange={(e) => setRuleEffectiveTo(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-1">
                  <label className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={ruleActive}
                      onChange={(e) => setRuleActive(e.target.checked)}
                    />
                    Active
                  </label>
                  <label className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={ruleVerified}
                      onChange={(e) => setRuleVerified(e.target.checked)}
                    />
                    Mark VERIFIED
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50"
                >
                  {editingRuleId ? 'Update Rule' : 'Save New Rule'}
                </button>
              </form>

              <div className="lg:col-span-7 space-y-2.5">
                {rules.map((r) => (
                  <div
                    key={r.id}
                    className={`p-3 rounded-xl border text-xs flex flex-wrap items-start justify-between gap-2 ${
                      r.active ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50 opacity-70'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800">
                          {r.flow}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                            r.action === 'block'
                              ? 'bg-red-100 text-red-800'
                              : r.action === 'require_approval'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {r.action}
                          {r.action === 'require_approval' && r.required_approvals > 1
                            ? ` (${r.required_approvals} approvers)`
                            : ''}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                            r.verification_status === 'VERIFIED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-50 border border-amber-200 text-amber-800'
                          }`}
                        >
                          {r.verification_status}
                        </span>
                      </div>
                      <p className="font-bold text-slate-900">{r.name}</p>
                      <p className="font-mono text-[11px] text-slate-600">
                        {r.metric} {r.op} {r.threshold} · branch: {r.branch_id} · from {r.effective_from}
                        {r.effective_to ? ` to ${r.effective_to}` : ''}
                      </p>
                      {r.note && <p className="text-[11px] text-slate-500">{r.note}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => startEditRule(r)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Edit
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: GENERIC TABLE-DRIVEN WORKFLOWS & ESCALATION */}
          {activeTab === 'workflows' && (
            <WorkflowDesignerPanel
              sessionToken={token}
              staffHeaders={staffHeaders}
              onNotify={onNotify}
              onWorkflowChanged={() => void loadAll()}
            />
          )}

          {/* TAB 4: AUDIT EVENTS HASH CHAIN & VERIFY */}
          {activeTab === 'audit' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    Append-Only SHA-256 Hash Chain (`audit_events`)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Every link commits prev_hash + canonical payload + seq + actor into event_hash.
                    Updates and deletes are blocked by SQLite triggers.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => void handleVerifyAuditChain()}
                  className="px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {verifying ? 'Verifying…' : 'Verify SHA-256 Chain'}
                </button>
              </div>

              {verifyResult && (
                <div
                  className={`p-3.5 rounded-xl border text-xs ${
                    verifyResult.valid
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-red-200 bg-red-50 text-red-900'
                  }`}
                >
                  {verifyResult.valid ? (
                    <div className="flex items-center gap-2 font-bold">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                      <span>
                        Chain valid: {verifyResult.checked_count} event(s) verified up to seq #
                        {verifyResult.last_verified_seq} (tip {shortHash(verifyResult.last_verified_hash)}).
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="font-bold">
                        Broken link detected at seq #{verifyResult.first_broken_link?.seq} (
                        {verifyResult.first_broken_link?.reason})
                      </div>
                      <div className="font-mono text-[11px]">
                        Expected prev_hash: {verifyResult.first_broken_link?.expected_prev_hash}
                        <br />
                        Actual prev_hash: {verifyResult.first_broken_link?.actual_prev_hash}
                        {verifyResult.first_broken_link?.expected_hash && (
                          <>
                            <br />
                            Expected hash: {verifyResult.first_broken_link.expected_hash}
                            <br />
                            Actual hash: {verifyResult.first_broken_link.actual_hash}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                      <th className="py-2 px-3">Seq</th>
                      <th className="py-2 px-3">Event</th>
                      <th className="py-2 px-3">Entity</th>
                      <th className="py-2 px-3">Actor</th>
                      <th className="py-2 px-3">prev_hash → event_hash</th>
                      <th className="py-2 px-3">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditEvents.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-500">
                          No audit events recorded yet.
                        </td>
                      </tr>
                    ) : (
                      auditEvents.map((ev) => (
                        <tr key={ev.id} className="border-b border-slate-100 last:border-0">
                          <td className="py-2 px-3 font-mono font-bold text-slate-800">#{ev.seq}</td>
                          <td className="py-2 px-3 font-semibold text-slate-900">{ev.event_type}</td>
                          <td className="py-2 px-3 text-slate-600">
                            {ev.entity_type}:{ev.entity_id}
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            {ev.actor_uid}
                            {ev.actor_role ? ` (${ev.actor_role})` : ''}
                          </td>
                          <td className="py-2 px-3 font-mono text-[10px] text-slate-500">
                            {shortHash(ev.prev_hash)} → {shortHash(ev.event_hash)}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-slate-500">
                            {ev.created_at.slice(0, 19).replace('T', ' ')}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: FRAUD & ANOMALY INBOX */}
          {activeTab === 'fraud' && (
            <FraudAnomalyConsole
              sessionToken={token}
              businessUid={businessId}
              shopName={actorName || businessId}
              actorUid={serverActorUid}
              staffHeaders={staffHeaders}
              onNotify={onNotify}
            />
          )}
        </div>
      </div>
    </div>
  );
};
