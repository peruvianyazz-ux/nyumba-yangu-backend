import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardList,
  GitCompare,
  PackageCheck,
  Plus,
  RefreshCw,
  Scale,
  Settings2,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import {
  approvePurchaseOrder,
  cancelPurchaseOrder,
  convertRequisitionToPo,
  createGrn,
  createPurchaseOrder,
  createPurchaseRequisition,
  decidePurchaseRequisition,
  generateReorderDraftPos,
  getProcurementRules,
  issuePurchaseOrder,
  listGrns,
  listPurchaseOrders,
  listPurchaseRequisitions,
  listSupplierPrices,
  listSupplierScores,
  listThreeWayMatches,
  postThreeWayMatch,
  previewReorderDrafts,
  recomputeSupplierScores,
  recordSupplierQuote,
  submitPurchaseOrder,
  upsertProcurementRule,
} from '../../lib/procurementApi.ts';
import { listApSuppliers } from '../../lib/supplierLedgerApi.ts';
import {
  createDraftPosFromInventoryScience,
  listInventoryScienceSnapshots,
} from '../../lib/inventoryScienceApi.ts';
import { buildScienceDraftPoPlans } from '../../shared/inventoryScience/engine.ts';
import type { InventoryScienceSkuMetric } from '../../shared/inventoryScience/types.ts';
import type {
  GoodsReceivedNoteRecord,
  ProcurementPolicyBundle,
  ProcurementRuleKey,
  ProcurementRuleRecord,
  PurchaseOrderRecord,
  PurchaseRequisitionRecord,
  ReorderDraftPoPlan,
  SupplierPriceComparisonRow,
  SupplierPriceHistoryRecord,
  SupplierScoreSnapshot,
  ThreeWayMatchRecord,
} from '../../shared/procurement/types.ts';
import type { ApSupplierRecord } from '../../shared/supplierLedger/types.ts';
import type { VendorSku } from '../../shared/types.ts';

interface ProcurementConsoleProps {
  sessionToken: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type ProcTab =
  | 'requisitions'
  | 'purchase_orders'
  | 'grn'
  | 'three_way_match'
  | 'scores_prices'
  | 'reorder_rules';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function fmtMinorKes(minor: number | null | undefined): string {
  const kes = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${kes.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPctBps(bps: number | null | undefined): string {
  return `${(Math.trunc(Number(bps || 0)) / 100).toFixed(2)}%`;
}

function badgeTone(status: string): string {
  if (
    status === 'APPROVED' ||
    status === 'RECEIVED' ||
    status === 'CLOSED' ||
    status === 'MATCHED' ||
    status === 'CONVERTED'
  ) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (
    status === 'PENDING_APPROVAL' ||
    status === 'SUBMITTED' ||
    status === 'PARTIALLY_RECEIVED' ||
    status === 'VARIANCE_WITHIN_TOLERANCE'
  ) {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  if (status === 'REJECTED' || status === 'CANCELLED' || status === 'BLOCKED_VARIANCE') {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export const ProcurementConsole: React.FC<ProcurementConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [activeTab, setActiveTab] = useState<ProcTab>('purchase_orders');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [suppliers, setSuppliers] = useState<ApSupplierRecord[]>([]);
  const [requisitions, setRequisitions] = useState<PurchaseRequisitionRecord[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRecord[]>([]);
  const [grns, setGrns] = useState<GoodsReceivedNoteRecord[]>([]);
  const [matches, setMatches] = useState<ThreeWayMatchRecord[]>([]);
  const [scores, setScores] = useState<SupplierScoreSnapshot[]>([]);
  const [priceHistory, setPriceHistory] = useState<SupplierPriceHistoryRecord[]>([]);
  const [priceComparisons, setPriceComparisons] = useState<SupplierPriceComparisonRow[]>([]);
  const [reorderPlans, setReorderPlans] = useState<ReorderDraftPoPlan[]>([]);
  const [scienceMetrics, setScienceMetrics] = useState<InventoryScienceSkuMetric[]>([]);
  const [rules, setRules] = useState<ProcurementRuleRecord[]>([]);
  const [policy, setPolicy] = useState<ProcurementPolicyBundle | null>(null);

  // Requisition form
  const [prDept, setPrDept] = useState('Inventory');
  const [prNeededBy, setPrNeededBy] = useState('');
  const [prPrefSupId, setPrPrefSupId] = useState('');
  const [prNotes, setPrNotes] = useState('');
  const [prLines, setPrLines] = useState<
    Array<{ sku_id: string; item_name: string; qty: string; est_cost_kes: string }>
  >([{ sku_id: '', item_name: '', qty: '10', est_cost_kes: '100' }]);

  // PO form
  const [poSupId, setPoSupId] = useState('');
  const [poDate, setPoDate] = useState(todayIso());
  const [poExpectedDate, setPoExpectedDate] = useState('');
  const [poNotes, setPoNotes] = useState('');
  const [poLines, setPoLines] = useState<
    Array<{
      sku_id: string;
      item_name: string;
      qty: string;
      unit_cost_kes: string;
      tax_ty_cd: string;
      tax_inclusive: boolean;
    }>
  >([{ sku_id: '', item_name: '', qty: '10', unit_cost_kes: '100', tax_ty_cd: 'B', tax_inclusive: false }]);

  // GRN form
  const [grnPoId, setGrnPoId] = useState('');
  const [grnDate, setGrnDate] = useState(todayIso());
  const [grnDeliveryRef, setGrnDeliveryRef] = useState('');
  const [grnLineInputs, setGrnLineInputs] = useState<
    Record<string, { qty_delivered: string; qty_rejected: string; rejection_reason: string }>
  >({});

  // 3-Way Match form
  const [matchPoId, setMatchPoId] = useState('');
  const [matchBillNo, setMatchBillNo] = useState('');
  const [matchDate, setMatchDate] = useState(todayIso());
  const [matchAllowOverride, setMatchAllowOverride] = useState(false);
  const [matchReason, setMatchReason] = useState('');
  const [matchLineInputs, setMatchLineInputs] = useState<
    Record<string, { bill_qty: string; bill_unit_cost_kes: string }>
  >({});

  // Quote form
  const [quoteSupId, setQuoteSupId] = useState('');
  const [quoteSkuId, setQuoteSkuId] = useState('');
  const [quoteItemName, setQuoteItemName] = useState('');
  const [quoteCostKes, setQuoteCostKes] = useState('');
  const [quoteLeadDays, setQuoteLeadDays] = useState('2');

  // Rule edit form
  const [ruleKey, setRuleKey] = useState<ProcurementRuleKey>('PO_APPROVAL_LIMIT_L1_MINOR');
  const [ruleValueInt, setRuleValueInt] = useState('1000000');
  const [ruleVerification, setRuleVerification] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>('VERIFIED');
  const [ruleNote, setRuleNote] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        supList,
        prList,
        poList,
        grnList,
        matchList,
        scoreList,
        priceRes,
        reorderList,
        ruleRes,
        scienceSnaps,
      ] = await Promise.all([
        listApSuppliers(sessionToken).catch(() => []),
        listPurchaseRequisitions(sessionToken),
        listPurchaseOrders(sessionToken),
        listGrns(sessionToken),
        listThreeWayMatches(sessionToken),
        listSupplierScores(sessionToken),
        listSupplierPrices(sessionToken),
        previewReorderDrafts(sessionToken).catch(() => []),
        getProcurementRules(sessionToken),
        listInventoryScienceSnapshots(sessionToken).catch(() => []),
      ]);
      setSuppliers(supList);
      setRequisitions(prList);
      setPurchaseOrders(poList);
      setGrns(grnList);
      setMatches(matchList);
      setScores(scoreList);
      setPriceHistory(priceRes.history || []);
      setPriceComparisons(priceRes.comparisons || []);
      setReorderPlans(reorderList);
      setRules(ruleRes.rules || []);
      setPolicy(ruleRes.policy || null);
      setScienceMetrics(scienceSnaps || []);
      if (!poSupId && supList.length > 0) setPoSupId(supList[0].id);
      if (!quoteSupId && supList.length > 0) setQuoteSupId(supList[0].id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load procurement data', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, onNotify, poSupId, quoteSupId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const receivablePos = useMemo(
    () =>
      purchaseOrders.filter(
        (po) => po.status === 'ISSUED' || po.status === 'PARTIALLY_RECEIVED'
      ),
    [purchaseOrders]
  );

  const matchablePos = useMemo(
    () =>
      purchaseOrders.filter(
        (po) => po.status === 'PARTIALLY_RECEIVED' || po.status === 'RECEIVED'
      ),
    [purchaseOrders]
  );

  const selectedGrnPo = useMemo(
    () => receivablePos.find((po) => po.id === grnPoId) || null,
    [receivablePos, grnPoId]
  );

  const selectedMatchPo = useMemo(
    () => matchablePos.find((po) => po.id === matchPoId) || null,
    [matchablePos, matchPoId]
  );

  useEffect(() => {
    if (!selectedGrnPo) return;
    const init: Record<string, { qty_delivered: string; qty_rejected: string; rejection_reason: string }> = {};
    for (const ln of selectedGrnPo.lines || []) {
      const remaining = Math.max(0, Number(ln.qty_ordered) - Number(ln.qty_received || 0));
      init[ln.id] = {
        qty_delivered: String(remaining),
        qty_rejected: '0',
        rejection_reason: '',
      };
    }
    setGrnLineInputs(init);
  }, [selectedGrnPo]);

  useEffect(() => {
    if (!selectedMatchPo) return;
    const init: Record<string, { bill_qty: string; bill_unit_cost_kes: string }> = {};
    for (const ln of selectedMatchPo.lines || []) {
      const openBill = Math.max(0, Number(ln.qty_received || 0) - Number(ln.qty_billed || 0));
      init[ln.id] = {
        bill_qty: String(openBill > 0 ? openBill : ln.qty_ordered),
        bill_unit_cost_kes: (Number(ln.unit_cost_minor || 0) / 100).toFixed(2),
      };
    }
    setMatchLineInputs(init);
  }, [selectedMatchPo]);

  const handleCreatePr = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await createPurchaseRequisition(
        {
          department: prDept,
          needed_by_date: prNeededBy || undefined,
          preferred_supplier_id: prPrefSupId || undefined,
          submit_immediately: true,
          notes: prNotes || undefined,
          lines: prLines.map((ln) => ({
            sku_id: ln.sku_id || undefined,
            item_name: ln.item_name.trim(),
            qty_requested: Number(ln.qty || 0),
            estimated_unit_cost_minor: Math.round(Number(ln.est_cost_kes || 0) * 100),
          })),
        },
        sessionToken
      );
      onNotify('Purchase requisition submitted.', 'ok');
      setPrNotes('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create requisition', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poSupId) {
      onNotify('Select a supplier first.', 'err');
      return;
    }
    setBusy(true);
    try {
      await createPurchaseOrder(
        {
          supplier_id: poSupId,
          po_date: poDate,
          expected_delivery_date: poExpectedDate || undefined,
          notes: poNotes || undefined,
          lines: poLines.map((ln) => ({
            sku_id: ln.sku_id || undefined,
            item_name: ln.item_name.trim(),
            qty_ordered: Number(ln.qty || 0),
            unit_cost_minor: Math.round(Number(ln.unit_cost_kes || 0) * 100),
            tax_ty_cd: ln.tax_ty_cd || 'B',
            tax_inclusive: ln.tax_inclusive,
          })),
        },
        sessionToken
      );
      onNotify('Purchase order drafted.', 'ok');
      setPoNotes('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create PO', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGrnPo) return;
    setBusy(true);
    try {
      const lines = (selectedGrnPo.lines || [])
        .map((ln) => {
          const inp = grnLineInputs[ln.id];
          const qtyDel = Number(inp?.qty_delivered || 0);
          const qtyRej = Number(inp?.qty_rejected || 0);
          return {
            po_line_id: ln.id,
            qty_delivered: qtyDel,
            qty_accepted: Math.max(0, qtyDel - qtyRej),
            qty_rejected: qtyRej,
            rejection_reason: inp?.rejection_reason || undefined,
          };
        })
        .filter((l) => l.qty_delivered > 0);
      if (lines.length === 0) {
        onNotify('Enter at least one line quantity to receive.', 'err');
        setBusy(false);
        return;
      }
      const res = await createGrn(
        {
          po_id: selectedGrnPo.id,
          received_date: grnDate,
          delivery_note_ref: grnDeliveryRef || undefined,
          lines,
        },
        sessionToken
      );
      onNotify(
        `GRN ${res.grn.grn_no} posted (${res.po_status}). GL Journal ${res.journal_id} balanced.`,
        'ok'
      );
      setGrnDeliveryRef('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post GRN', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handlePostThreeWayMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMatchPo) return;
    setBusy(true);
    try {
      const billLines = (selectedMatchPo.lines || [])
        .map((ln) => {
          const inp = matchLineInputs[ln.id];
          return {
            po_line_id: ln.id,
            bill_qty: Number(inp?.bill_qty || 0),
            bill_unit_cost_minor: Math.round(Number(inp?.bill_unit_cost_kes || 0) * 100),
            tax_ty_cd: ln.tax_ty_cd || 'B',
            tax_inclusive: Boolean(ln.tax_inclusive),
          };
        })
        .filter((l) => l.bill_qty > 0);

      const res = await postThreeWayMatch(
        {
          po_id: selectedMatchPo.id,
          bill_no: matchBillNo.trim(),
          match_date: matchDate,
          allow_override: matchAllowOverride,
          variance_reason: matchReason || undefined,
          bill_lines: billLines,
        },
        sessionToken
      );
      if (res.posted) {
        onNotify(
          `3-Way Match ${res.match.match_no} posted (${res.match.match_status}). AP Bill & GL Journal recorded.`,
          'ok'
        );
        setMatchBillNo('');
        onRefreshErp?.();
      } else {
        onNotify(
          `3-Way Match ${res.match.match_no} BLOCKED_VARIANCE: variances exceeded tolerance. Authorize override or correct bill.`,
          'err'
        );
      }
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to run 3-way match', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await recordSupplierQuote(
        {
          supplier_id: quoteSupId,
          sku_id: quoteSkuId.trim(),
          item_name: quoteItemName.trim(),
          unit_cost_minor: Math.round(Number(quoteCostKes || 0) * 100),
          lead_time_days: Number(quoteLeadDays || 0),
        },
        sessionToken
      );
      onNotify('Supplier quote recorded in price history.', 'ok');
      setQuoteSkuId('');
      setQuoteItemName('');
      setQuoteCostKes('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record quote', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateReorderDrafts = async () => {
    setBusy(true);
    try {
      const res = await generateReorderDraftPos({}, sessionToken);
      onNotify(
        `Generated ${res.drafted_count} DRAFT reorder PO(s). Review, submit, and approve before issuing.`,
        'ok'
      );
      setActiveTab('purchase_orders');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to draft reorder POs', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await upsertProcurementRule(
        {
          rule_key: ruleKey,
          value_int: Math.trunc(Number(ruleValueInt || 0)),
          verification_status: ruleVerification,
          note: ruleNote || undefined,
        },
        sessionToken
      );
      onNotify(`Saved procurement rule ${ruleKey}.`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save rule', 'err');
    } finally {
      setBusy(false);
    }
  };

  const tabs: ReadonlyArray<{ id: ProcTab; label: string; icon: React.ReactNode }> = [
    { id: 'requisitions', label: `Requisitions (${requisitions.length})`, icon: <ClipboardList className="w-3.5 h-3.5" /> },
    { id: 'purchase_orders', label: `Purchase Orders (${purchaseOrders.length})`, icon: <ShoppingCart className="w-3.5 h-3.5" /> },
    { id: 'grn', label: `GRN & Receiving (${grns.length})`, icon: <PackageCheck className="w-3.5 h-3.5" /> },
    { id: 'three_way_match', label: `3-Way Match (${matches.length})`, icon: <Scale className="w-3.5 h-3.5" /> },
    { id: 'scores_prices', label: 'Scores & Price History', icon: <Award className="w-3.5 h-3.5" /> },
    { id: 'reorder_rules', label: `Reorder Drafts (${reorderPlans.length}) & Rules`, icon: <Settings2 className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Procurement, Receiving &amp; Three-Way Matching
          </h3>
          <p className="text-xs text-slate-500">
            Requisitions, approval-gated POs, partial GRNs (DR Inventory / CR GRNI), PO-GRN-Bill matching, supplier scorecards &amp; reorder drafts
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 bg-white p-1.5 rounded-xl border border-slate-200">
        {tabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#0F5132] text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          );
        })}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <p className="text-[11px] font-medium text-slate-500">Pending PO Approvals</p>
          <p className="text-lg font-mono font-bold text-slate-900 tabular-nums mt-0.5">
            {purchaseOrders.filter((p) => p.status === 'PENDING_APPROVAL').length}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            L1: {policy ? fmtMinorKes(policy.po_approval_limit_l1_minor) : '—'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <p className="text-[11px] font-medium text-slate-500">Open / Partial Deliveries</p>
          <p className="text-lg font-mono font-bold text-slate-900 tabular-nums mt-0.5">
            {receivablePos.length}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Total GRNs: {grns.length}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <p className="text-[11px] font-medium text-slate-500">3-Way Variance Holds</p>
          <p className="text-lg font-mono font-bold text-red-700 tabular-nums mt-0.5">
            {matches.filter((m) => m.match_status === 'BLOCKED_VARIANCE').length}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Qty tol {policy ? fmtPctBps(policy.match_qty_tolerance_bps) : '—'} · Price {policy ? fmtPctBps(policy.match_price_tolerance_bps) : '—'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <p className="text-[11px] font-medium text-slate-500">Reorder Draft PO Plans</p>
          <p className="text-lg font-mono font-bold text-emerald-700 tabular-nums mt-0.5">
            {reorderPlans.length}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            System drafts; human approval required
          </p>
        </div>
      </div>

      {/* 1. REQUISITIONS */}
      {activeTab === 'requisitions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {!isReadOnlyRole && (
            <Allow need="purchases.create"><form
              onSubmit={handleCreatePr}
              className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h4 className="text-sm font-bold text-slate-900">New Purchase Requisition</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Department</label>
                  <input
                    type="text"
                    value={prDept}
                    onChange={(e) => setPrDept(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Needed By</label>
                  <input
                    type="date"
                    value={prNeededBy}
                    onChange={(e) => setPrNeededBy(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Preferred Supplier</label>
                <MazeSelect
                  value={prPrefSupId}
                  onChange={(e) => setPrPrefSupId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">-- Optional --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Requested Items</span>
                  <button
                    type="button"
                    onClick={() =>
                      setPrLines((prev) => [
                        ...prev,
                        { sku_id: '', item_name: '', qty: '1', est_cost_kes: '0' },
                      ])
                    }
                    className="text-emerald-700 font-semibold hover:underline inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add Line
                  </button>
                </div>
                {prLines.map((ln, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                    <MazeSelect
                      value={ln.sku_id}
                      onChange={(e) => {
                        const sku = skus.find((s) => s.id === e.target.value);
                        setPrLines((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? {
                                  ...row,
                                  sku_id: e.target.value,
                                  item_name: sku ? sku.name : row.item_name,
                                  est_cost_kes: sku ? String(sku.cost_price || row.est_cost_kes) : row.est_cost_kes,
                                }
                              : row
                          )
                        );
                      }}
                      className="col-span-4 px-2 py-1.5 rounded border border-slate-200 bg-white"
                    >
                      <option value="">Free text / SKU</option>
                      {skus.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="text"
                      required
                      placeholder="Item description"
                      value={ln.item_name}
                      onChange={(e) =>
                        setPrLines((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, item_name: e.target.value } : r))
                        )
                      }
                      className="col-span-4 px-2 py-1.5 rounded border border-slate-200"
                    />
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      placeholder="Qty"
                      value={ln.qty}
                      onChange={(e) =>
                        setPrLines((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r))
                        )
                      }
                      className="col-span-2 px-1.5 py-1.5 rounded border border-slate-200 font-mono text-right"
                    />
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Est KES"
                      value={ln.est_cost_kes}
                      onChange={(e) =>
                        setPrLines((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, est_cost_kes: e.target.value } : r))
                        )
                      }
                      className="col-span-2 px-1.5 py-1.5 rounded border border-slate-200 font-mono text-right"
                    />
                  </div>
                ))}
              </div>
              <input
                type="text"
                placeholder="Notes (optional)"
                value={prNotes}
                onChange={(e) => setPrNotes(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
              >
                {busy ? 'Submitting...' : 'Submit Purchase Requisition'}
              </button>
            </form></Allow>
          )}

          <div
            className={`${
              isReadOnlyRole ? 'lg:col-span-12' : 'lg:col-span-7'
            } rounded-xl border border-slate-200 bg-white p-4 space-y-3`}
          >
            <h4 className="text-sm font-bold text-slate-900">Purchase Requisitions</h4>
            <div className="space-y-2.5">
              {requisitions.map((pr) => (
                <div key={pr.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{pr.req_no}</span>
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${badgeTone(pr.status)}`}>
                        {pr.status}
                      </span>
                      <span className="text-slate-500">{pr.department || 'General'}</span>
                    </div>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      Est {fmtMinorKes(pr.estimated_total_minor)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {(pr.lines || []).map((l) => `${l.item_name} x${l.qty_requested}`).join(' · ')}
                  </div>
                  {!isReadOnlyRole && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {(pr.status === 'DRAFT' || pr.status === 'SUBMITTED') && (
                        <>
                          <Allow need="purchases.create|purchases.approve"><button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await decidePurchaseRequisition(
                                  pr.id,
                                  { decision: 'APPROVE', allow_owner_override: true },
                                  sessionToken
                                );
                                onNotify(`Requisition ${pr.req_no} approved.`, 'ok');
                                await loadAll();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Approve failed', 'err');
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold"
                          >
                            Approve PR
                          </button></Allow>
                          <Allow need="purchases.create|purchases.approve"><button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await decidePurchaseRequisition(
                                  pr.id,
                                  { decision: 'REJECT', reason: 'Declined in review' },
                                  sessionToken
                                );
                                onNotify(`Requisition ${pr.req_no} rejected.`, 'ok');
                                await loadAll();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Reject failed', 'err');
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded border border-red-200 text-red-700 font-semibold"
                          >
                            Reject
                          </button></Allow>
                        </>
                      )}
                      {pr.status === 'APPROVED' && (
                        <Allow need="purchases.create"><button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            const supId = pr.preferred_supplier_id || poSupId || suppliers[0]?.id;
                            if (!supId) {
                              onNotify('Create or select a supplier first.', 'err');
                              return;
                            }
                            setBusy(true);
                            try {
                              const created = await convertRequisitionToPo(
                                pr.id,
                                { supplier_id: supId },
                                sessionToken
                              );
                              onNotify(`Converted to Draft PO ${created.po_no}.`, 'ok');
                              setActiveTab('purchase_orders');
                              await loadAll();
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Convert failed', 'err');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded bg-slate-900 text-white font-semibold"
                        >
                          Convert to Draft PO
                        </button></Allow>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {requisitions.length === 0 && (
                <p className="text-xs text-slate-500 py-6 text-center">No purchase requisitions yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. PURCHASE ORDERS */}
      {activeTab === 'purchase_orders' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {!isReadOnlyRole && (
            <Allow need="purchases.create"><form
              onSubmit={handleCreatePo}
              className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h4 className="text-sm font-bold text-slate-900">Create Purchase Order</h4>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Supplier *</label>
                <MazeSelect
                  required
                  value={poSupId}
                  onChange={(e) => setPoSupId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">-- Select Supplier --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">PO Date</label>
                  <input
                    type="date"
                    value={poDate}
                    onChange={(e) => setPoDate(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Expected Delivery</label>
                  <input
                    type="date"
                    value={poExpectedDate}
                    onChange={(e) => setPoExpectedDate(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Order Lines</span>
                  <button
                    type="button"
                    onClick={() =>
                      setPoLines((prev) => [
                        ...prev,
                        { sku_id: '', item_name: '', qty: '1', unit_cost_kes: '0', tax_ty_cd: 'B', tax_inclusive: false },
                      ])
                    }
                    className="text-emerald-700 font-semibold hover:underline inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add Line
                  </button>
                </div>
                {poLines.map((ln, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                    <MazeSelect
                      value={ln.sku_id}
                      onChange={(e) => {
                        const sku = skus.find((s) => s.id === e.target.value);
                        setPoLines((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? {
                                  ...row,
                                  sku_id: e.target.value,
                                  item_name: sku ? sku.name : row.item_name,
                                  unit_cost_kes: sku ? String(sku.cost_price || row.unit_cost_kes) : row.unit_cost_kes,
                                }
                              : row
                          )
                        );
                      }}
                      className="col-span-3 px-1.5 py-1.5 rounded border border-slate-200 bg-white"
                    >
                      <option value="">SKU</option>
                      {skus.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="text"
                      required
                      placeholder="Item"
                      value={ln.item_name}
                      onChange={(e) =>
                        setPoLines((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, item_name: e.target.value } : r))
                        )
                      }
                      className="col-span-3 px-2 py-1.5 rounded border border-slate-200"
                    />
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={ln.qty}
                      onChange={(e) =>
                        setPoLines((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r))
                        )
                      }
                      className="col-span-2 px-1.5 py-1.5 rounded border border-slate-200 font-mono text-right"
                    />
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={ln.unit_cost_kes}
                      onChange={(e) =>
                        setPoLines((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, unit_cost_kes: e.target.value } : r))
                        )
                      }
                      className="col-span-2 px-1.5 py-1.5 rounded border border-slate-200 font-mono text-right"
                    />
                    <MazeSelect
                      value={ln.tax_ty_cd}
                      onChange={(e) =>
                        setPoLines((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, tax_ty_cd: e.target.value } : r))
                        )
                      }
                      className="col-span-1 px-1 py-1.5 rounded border border-slate-200 bg-white font-mono"
                    >
                      <option value="B">B</option>
                      <option value="A">A</option>
                      <option value="C">C</option>
                      <option value="D">D</option>
                      <option value="E">E</option>
                    </MazeSelect>
                    <button
                      type="button"
                      onClick={() =>
                        setPoLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))
                      }
                      className="col-span-1 text-slate-400 hover:text-red-600 flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <input
                type="text"
                placeholder="Notes (optional)"
                value={poNotes}
                onChange={(e) => setPoNotes(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
              >
                {busy ? 'Creating...' : 'Draft Purchase Order'}
              </button>
            </form></Allow>
          )}

          <div
            className={`${
              isReadOnlyRole ? 'lg:col-span-12' : 'lg:col-span-7'
            } rounded-xl border border-slate-200 bg-white p-4 space-y-3`}
          >
            <h4 className="text-sm font-bold text-slate-900">Purchase Orders &amp; Approval Limits</h4>
            <div className="space-y-2.5">
              {purchaseOrders.map((po) => (
                <div key={po.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{po.po_no}</span>
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${badgeTone(po.status)}`}>
                        {po.status}
                      </span>
                      {po.source_mode === 'REORDER_DRAFT' && (
                        <span className="px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 text-[11px] font-semibold">
                          REORDER DRAFT
                        </span>
                      )}
                      <span className="text-slate-600 font-medium">{po.supplier_name}</span>
                    </div>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {fmtMinorKes(po.total_minor)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                    <span>Date: {po.po_date}</span>
                    {po.expected_delivery_date && <span>Expected: {po.expected_delivery_date}</span>}
                    <span>
                      Approvals: {po.approval_count}/{po.required_approvals}
                    </span>
                    <span>
                      Received: {fmtMinorKes(po.received_value_minor)} · Billed: {fmtMinorKes(po.billed_value_minor)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {(po.lines || [])
                      .map((l) => `${l.item_name} (${l.qty_received}/${l.qty_ordered} rec)`)
                      .join(' · ')}
                  </div>
                  {!isReadOnlyRole && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {po.status === 'DRAFT' && (
                        <Allow need="purchases.create"><button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              const upd = await submitPurchaseOrder(po.id, sessionToken);
                              onNotify(`PO ${upd.po_no} -> ${upd.status}.`, 'ok');
                              await loadAll();
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Submit failed', 'err');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded bg-slate-900 text-white font-semibold"
                        >
                          Submit for Approval
                        </button></Allow>
                      )}
                      {po.status === 'PENDING_APPROVAL' && (
                        <>
                          <Allow need="purchases.approve"><button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                const upd = await approvePurchaseOrder(
                                  po.id,
                                  { decision: 'APPROVE', allow_owner_override: true },
                                  sessionToken
                                );
                                onNotify(
                                  `PO ${upd.po_no} approval recorded (${upd.approval_count}/${upd.required_approvals}) -> ${upd.status}.`,
                                  'ok'
                                );
                                await loadAll();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Approval failed', 'err');
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold"
                          >
                            Approve ({po.approval_count}/{po.required_approvals})
                          </button></Allow>
                          <Allow need="purchases.approve"><button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await approvePurchaseOrder(po.id, { decision: 'REJECT' }, sessionToken);
                                onNotify(`PO ${po.po_no} rejected.`, 'ok');
                                await loadAll();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Reject failed', 'err');
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded border border-red-200 text-red-700 font-semibold"
                          >
                            Reject
                          </button></Allow>
                        </>
                      )}
                      {po.status === 'APPROVED' && (
                        <Allow need="purchases.approve"><button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await issuePurchaseOrder(po.id, sessionToken);
                              onNotify(`PO ${po.po_no} issued to supplier.`, 'ok');
                              await loadAll();
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Issue failed', 'err');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded bg-[#0F5132] text-white font-semibold"
                        >
                          Issue to Supplier
                        </button></Allow>
                      )}
                      {(po.status === 'ISSUED' || po.status === 'PARTIALLY_RECEIVED') && (
                        <Allow need="purchases.create"><button
                          type="button"
                          onClick={() => {
                            setGrnPoId(po.id);
                            setActiveTab('grn');
                          }}
                          className="px-2.5 py-1 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 font-semibold"
                        >
                          Record GRN Delivery
                        </button></Allow>
                      )}
                      {(po.status === 'PARTIALLY_RECEIVED' || po.status === 'RECEIVED') && (
                        <Allow need="purchases.approve"><button
                          type="button"
                          onClick={() => {
                            setMatchPoId(po.id);
                            setActiveTab('three_way_match');
                          }}
                          className="px-2.5 py-1 rounded border border-slate-200 text-slate-800 font-semibold"
                        >
                          Run 3-Way Match
                        </button></Allow>
                      )}
                      {(po.status === 'DRAFT' || po.status === 'PENDING_APPROVAL' || po.status === 'APPROVED') && (
                        <Allow need="purchases.approve"><button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await cancelPurchaseOrder(po.id, sessionToken);
                              onNotify(`PO ${po.po_no} cancelled.`, 'ok');
                              await loadAll();
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Cancel failed', 'err');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded border border-slate-200 text-slate-500 font-semibold"
                        >
                          Cancel
                        </button></Allow>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {purchaseOrders.length === 0 && (
                <p className="text-xs text-slate-500 py-6 text-center">No purchase orders yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. GRN & PARTIAL DELIVERIES */}
      {activeTab === 'grn' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {!isReadOnlyRole && (
            <Allow need="purchases.create"><form
              onSubmit={handleRecordGrn}
              className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h4 className="text-sm font-bold text-slate-900">Record Goods Received Note (Partial / Full)</h4>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Issued Purchase Order *</label>
                <MazeSelect
                  required
                  value={grnPoId}
                  onChange={(e) => setGrnPoId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">-- Select Open PO --</option>
                  {receivablePos.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.po_no} · {po.supplier_name} ({po.status})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Received Date</label>
                  <input
                    type="date"
                    value={grnDate}
                    onChange={(e) => setGrnDate(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Delivery Note Ref</label>
                  <input
                    type="text"
                    placeholder="DN-1042"
                    value={grnDeliveryRef}
                    onChange={(e) => setGrnDeliveryRef(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                </div>
              </div>
              {selectedGrnPo && (
                <div className="space-y-2 border-t border-slate-100 pt-2">
                  {(selectedGrnPo.lines || []).map((ln) => {
                    const remaining = Math.max(0, Number(ln.qty_ordered) - Number(ln.qty_received || 0));
                    const inp = grnLineInputs[ln.id] || {
                      qty_delivered: String(remaining),
                      qty_rejected: '0',
                      rejection_reason: '',
                    };
                    return (
                      <div key={ln.id} className="rounded border border-slate-200 p-2.5 space-y-1.5">
                        <div className="flex justify-between font-semibold text-slate-800">
                          <span>{ln.item_name}</span>
                          <span className="font-mono text-slate-500">
                            Open {remaining} / {ln.qty_ordered}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-500">Delivered</label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={inp.qty_delivered}
                              onChange={(e) =>
                                setGrnLineInputs((prev) => ({
                                  ...prev,
                                  [ln.id]: { ...inp, qty_delivered: e.target.value },
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-200 font-mono text-right"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500">Rejected</label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={inp.qty_rejected}
                              onChange={(e) =>
                                setGrnLineInputs((prev) => ({
                                  ...prev,
                                  [ln.id]: { ...inp, qty_rejected: e.target.value },
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-200 font-mono text-right"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500">Reason</label>
                            <input
                              type="text"
                              placeholder="Optional"
                              value={inp.rejection_reason}
                              onChange={(e) =>
                                setGrnLineInputs((prev) => ({
                                  ...prev,
                                  [ln.id]: { ...inp, rejection_reason: e.target.value },
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-200"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <button
                type="submit"
                disabled={busy || !selectedGrnPo}
                className="w-full py-2 rounded-lg bg-[#0F5132] disabled:opacity-50 text-white font-semibold"
              >
                {busy ? 'Posting GRN...' : 'Post GRN (DR Inventory / CR GRNI)'}
              </button>
            </form></Allow>
          )}

          <div
            className={`${
              isReadOnlyRole ? 'lg:col-span-12' : 'lg:col-span-7'
            } rounded-xl border border-slate-200 bg-white p-4 space-y-3`}
          >
            <h4 className="text-sm font-bold text-slate-900">Goods Received Notes</h4>
            <div className="space-y-2.5">
              {grns.map((g) => (
                <div key={g.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{g.grn_no}</span>
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${badgeTone(g.status)}`}>
                        {g.status}
                      </span>
                      {Boolean(g.is_partial) && (
                        <span className="px-2 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-semibold">
                          PARTIAL DELIVERY
                        </span>
                      )}
                    </div>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {fmtMinorKes(g.accepted_value_minor)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                    <span>Supplier: {g.supplier_name}</span>
                    <span>Received: {g.received_date}</span>
                    <span>
                      Accepted {g.total_accepted_qty} / Delivered {g.total_received_qty}
                    </span>
                    <span className="font-mono">Journal: {g.journal_id}</span>
                  </div>
                </div>
              ))}
              {grns.length === 0 && (
                <p className="text-xs text-slate-500 py-6 text-center">No GRNs recorded yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 4. THREE-WAY MATCH */}
      {activeTab === 'three_way_match' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {!isReadOnlyRole && (
            <Allow need="purchases.approve"><form
              onSubmit={handlePostThreeWayMatch}
              className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h4 className="text-sm font-bold text-slate-900">Three-Way Match (PO ↔ GRN ↔ Supplier Bill)</h4>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Received PO *</label>
                <MazeSelect
                  required
                  value={matchPoId}
                  onChange={(e) => setMatchPoId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">-- Select PO with GRN --</option>
                  {matchablePos.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.po_no} · {po.supplier_name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Supplier Bill No *</label>
                  <input
                    type="text"
                    required
                    placeholder="INV-2026-091"
                    value={matchBillNo}
                    onChange={(e) => setMatchBillNo(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Match Date</label>
                  <input
                    type="date"
                    value={matchDate}
                    onChange={(e) => setMatchDate(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>
              {selectedMatchPo && (
                <div className="space-y-2 border-t border-slate-100 pt-2">
                  {(selectedMatchPo.lines || []).map((ln) => {
                    const inp = matchLineInputs[ln.id] || {
                      bill_qty: String(ln.qty_received || ln.qty_ordered),
                      bill_unit_cost_kes: (Number(ln.unit_cost_minor || 0) / 100).toFixed(2),
                    };
                    return (
                      <div key={ln.id} className="rounded border border-slate-200 p-2.5 space-y-1.5">
                        <div className="flex justify-between font-semibold text-slate-800">
                          <span>{ln.item_name}</span>
                          <span className="font-mono text-slate-500">
                            PO {ln.qty_ordered} · Rec {ln.qty_received} @ {fmtMinorKes(ln.unit_cost_minor)}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-500">Bill Qty</label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={inp.bill_qty}
                              onChange={(e) =>
                                setMatchLineInputs((prev) => ({
                                  ...prev,
                                  [ln.id]: { ...inp, bill_qty: e.target.value },
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-200 font-mono text-right"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500">Bill Unit Cost (KES)</label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={inp.bill_unit_cost_kes}
                              onChange={(e) =>
                                setMatchLineInputs((prev) => ({
                                  ...prev,
                                  [ln.id]: { ...inp, bill_unit_cost_kes: e.target.value },
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-200 font-mono text-right"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={matchAllowOverride}
                  onChange={(e) => setMatchAllowOverride(e.target.checked)}
                />
                Authorize variance override (posts PPV to 5110)
              </label>
              {matchAllowOverride && (
                <input
                  type="text"
                  placeholder="Variance override justification"
                  value={matchReason}
                  onChange={(e) => setMatchReason(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
              )}
              <button
                type="submit"
                disabled={busy || !selectedMatchPo}
                className="w-full py-2 rounded-lg bg-[#0F5132] disabled:opacity-50 text-white font-semibold"
              >
                {busy ? 'Matching...' : 'Run 3-Way Match & Clear GRNI'}
              </button>
            </form></Allow>
          )}

          <div
            className={`${
              isReadOnlyRole ? 'lg:col-span-12' : 'lg:col-span-7'
            } rounded-xl border border-slate-200 bg-white p-4 space-y-3`}
          >
            <h4 className="text-sm font-bold text-slate-900">Three-Way Match History</h4>
            <div className="space-y-2.5">
              {matches.map((m) => (
                <div key={m.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{m.match_no}</span>
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${badgeTone(m.match_status)}`}>
                        {m.match_status}
                      </span>
                      <span className="text-slate-600">Bill {m.bill_no}</span>
                    </div>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {fmtMinorKes(m.bill_total_minor)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                    <span>GRNI Cleared: {fmtMinorKes(m.grni_cleared_minor)}</span>
                    <span>Input VAT: {fmtMinorKes(m.input_vat_minor)}</span>
                    <span>PPV: {fmtMinorKes(m.ppv_minor)}</span>
                    <span>Qty Var: {m.qty_variance}</span>
                    {m.journal_id && <span className="font-mono">Journal: {m.journal_id}</span>}
                  </div>
                </div>
              ))}
              {matches.length === 0 && (
                <p className="text-xs text-slate-500 py-6 text-center">No 3-way matches run yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5. SUPPLIER SCORES & PRICE HISTORY */}
      {activeTab === 'scores_prices' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Supplier Evaluation Scorecard (Delivery Time · Accuracy · Price)
                </h4>
                <p className="text-xs text-slate-500">
                  Weights: Delivery {policy ? fmtPctBps(policy.supplier_weight_delivery_bps) : '—'} · Accuracy{' '}
                  {policy ? fmtPctBps(policy.supplier_weight_accuracy_bps) : '—'} · Price{' '}
                  {policy ? fmtPctBps(policy.supplier_weight_price_bps) : '—'}
                </p>
              </div>
              {!isReadOnlyRole && (
                <Allow need="purchases.approve"><button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const updated = await recomputeSupplierScores(sessionToken);
                      setScores(updated);
                      onNotify('Supplier scores recomputed.', 'ok');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Recompute failed', 'err');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                >
                  Recompute Scores
                </button></Allow>
              )}
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2 px-3 text-left font-semibold">Supplier</th>
                    <th className="py-2 px-3 text-right font-semibold">GRNs (On-Time)</th>
                    <th className="py-2 px-3 text-right font-semibold">Delivery Score</th>
                    <th className="py-2 px-3 text-right font-semibold">Accuracy Score</th>
                    <th className="py-2 px-3 text-right font-semibold">Price Score</th>
                    <th className="py-2 px-3 text-right font-semibold">Composite</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scores.map((sc) => (
                    <tr key={sc.id}>
                      <td className="py-2 px-3 font-semibold text-slate-900">{sc.supplier_name}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {sc.grn_count} ({sc.on_time_count})
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{fmtPctBps(sc.delivery_score_bps)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{fmtPctBps(sc.accuracy_score_bps)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{fmtPctBps(sc.price_score_bps)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {fmtPctBps(sc.composite_score_bps)}
                      </td>
                    </tr>
                  ))}
                  {scores.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-5 text-center text-slate-500">
                        No supplier score snapshots yet. Record GRNs or click Recompute Scores.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {!isReadOnlyRole && (
              <Allow need="purchases.create"><form
                onSubmit={handleRecordQuote}
                className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs"
              >
                <h4 className="text-sm font-bold text-slate-900">Record Supplier Quote</h4>
                <MazeSelect
                  required
                  value={quoteSupId}
                  onChange={(e) => setQuoteSupId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">-- Select Supplier --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={quoteSkuId}
                  onChange={(e) => {
                    const sku = skus.find((s) => s.id === e.target.value);
                    setQuoteSkuId(e.target.value);
                    if (sku) setQuoteItemName(sku.name);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Select SKU (or type SKU ID below)</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="text"
                  required
                  placeholder="SKU ID (e.g. sku_sugar)"
                  value={quoteSkuId}
                  onChange={(e) => setQuoteSkuId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder="Item Name"
                  value={quoteItemName}
                  onChange={(e) => setQuoteItemName(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="number"
                    required
                    min="0"
                    step="any"
                    placeholder="Unit Cost (KES)"
                    value={quoteCostKes}
                    onChange={(e) => setQuoteCostKes(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    min="0"
                    placeholder="Lead Days"
                    value={quoteLeadDays}
                    onChange={(e) => setQuoteLeadDays(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-lg bg-[#0F5132] text-white font-semibold"
                >
                  Save Quote to History
                </button>
              </form></Allow>
            )}

            <div
              className={`${
                isReadOnlyRole ? 'lg:col-span-12' : 'lg:col-span-8'
              } rounded-xl border border-slate-200 bg-white p-4 space-y-3`}
            >
              <div className="flex items-center gap-2">
                <GitCompare className="w-4 h-4 text-emerald-700" />
                <h4 className="text-sm font-bold text-slate-900">
                  Cross-Supplier Price Comparison &amp; History ({priceHistory.length} entries)
                </h4>
              </div>
              <div className="space-y-2.5">
                {priceComparisons.map((cmp) => (
                  <div key={cmp.sku_id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900">{cmp.item_name}</span>
                        <span className="ml-2 font-mono text-[11px] text-slate-500">{cmp.sku_id}</span>
                      </div>
                      <span className="text-emerald-700 font-semibold">
                        Best: {cmp.best_price_supplier_name} @ {fmtMinorKes(cmp.lowest_unit_cost_minor)}
                        {cmp.spread_minor > 0 && ` (spread ${fmtPctBps(cmp.spread_bps)})`}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {cmp.suppliers.map((s) => (
                        <div key={s.supplier_id} className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1">
                          <span className="font-semibold text-slate-800">{s.supplier_name}</span>:{' '}
                          <span className="font-mono font-bold">{fmtMinorKes(s.latest_unit_cost_minor)}</span>{' '}
                          <span className="text-slate-500">({s.last_source_type}, {s.last_effective_date})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {priceComparisons.length === 0 && (
                  <p className="text-xs text-slate-500 py-5 text-center">No supplier price history recorded yet.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 6. REORDER DRAFTS & PROCUREMENT RULES */}
      {activeTab === 'reorder_rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-emerald-700" />
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Reorder-Driven Draft PO Suggestions</h4>
                  <p className="text-xs text-slate-500">
                    The system drafts only; every reorder PO starts as DRAFT and requires human approval before issuance.
                  </p>
                </div>
              </div>
              {!isReadOnlyRole && reorderPlans.length > 0 && (
                <Allow need="purchases.create"><button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGenerateReorderDrafts()}
                  className="px-3 py-2 rounded-lg bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Generate {reorderPlans.length} Draft PO(s)
                </button></Allow>
              )}
            </div>

            <div className="space-y-2.5">
              {reorderPlans.map((plan, i) => (
                <div key={i} className="rounded-lg border border-slate-200 p-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-slate-900">{plan.supplier_name}</span>
                      <span className="ml-2 px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 text-[10px] font-semibold">
                        DRAFT ONLY · APPROVAL REQUIRED
                      </span>
                    </div>
                    <span className="font-mono font-bold text-slate-900">
                      Est {fmtMinorKes(plan.estimated_subtotal_minor)}
                    </span>
                  </div>
                  <div className="space-y-1 text-[11px] text-slate-600">
                    {plan.lines.map((l) => (
                      <div key={l.sku_id} className="flex justify-between">
                        <span>
                          {l.item_name} (Avail {l.available_qty} + Open PO {l.open_po_qty} &le; ROP {l.reorder_point})
                        </span>
                        <span className="font-mono">
                          Order {l.suggested_order_qty} @ {fmtMinorKes(l.unit_cost_minor)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {reorderPlans.length === 0 && (
                <p className="text-xs text-slate-500 py-6 text-center">
                  All warehouse SKUs with reorder rules are currently above their reorder points (including open POs).
                </p>
              )}
            </div>

            {(() => {
              const sciencePlans = buildScienceDraftPoPlans({
                metrics: scienceMetrics,
                branch_id: 'main',
                warehouse_id: 'default',
                as_of_date: todayIso(),
                max_lines: policy?.reorder_max_draft_lines || 50,
              });
              if (sciencePlans.length === 0) return null;
              return (
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h5 className="text-xs font-bold text-slate-900">
                        Inventory Science Reorder Recommendations ({sciencePlans.length} PO plan(s))
                      </h5>
                      <p className="text-[11px] text-slate-500">
                        Derived from EOQ, safety stock &amp; stockout probabilities; drafted as DRAFT for human approval.
                      </p>
                    </div>
                    {!isReadOnlyRole && (
                      <Allow need="purchases.create"><button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            const res = await createDraftPosFromInventoryScience(
                              { plans: sciencePlans, as_of_date: todayIso() },
                              sessionToken
                            );
                            onNotify(
                              `Created ${res.drafted_count} Inventory Science DRAFT PO(s) for approval.`,
                              'ok'
                            );
                            await loadAll();
                            onRefreshErp?.();
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : 'Failed to create science draft POs',
                              'err'
                            );
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                      >
                        Draft {sciencePlans.length} Science PO(s)
                      </button></Allow>
                    )}
                  </div>
                  {sciencePlans.map((sp, idx) => (
                    <div key={`sci_${idx}`} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] space-y-1">
                      <div className="flex justify-between font-semibold text-slate-800">
                        <span>{sp.supplier_name} (DRAFT · Approval Required)</span>
                        <span className="font-mono">{fmtMinorKes(sp.estimated_subtotal_minor)}</span>
                      </div>
                      <p className="text-slate-600">{sp.rationale_summary}</p>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>

          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
            <h4 className="text-sm font-bold text-slate-900">Effective-Dated Procurement Rules</h4>
            <div className="space-y-2">
              {rules.map((r) => (
                <div
                  key={r.id}
                  className="rounded-lg border border-slate-200 p-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2 overflow-hidden"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-900 break-all">{r.rule_key}</span>
                      {r.verification_status === 'NEEDS_VERIFICATION' ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold shrink-0 whitespace-nowrap">
                          <AlertTriangle className="w-2.5 h-2.5 shrink-0" /> NEEDS_VERIFICATION
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold shrink-0 whitespace-nowrap">
                          <CheckCircle2 className="w-2.5 h-2.5 shrink-0" /> VERIFIED
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 break-words">
                      Effective {r.effective_from} · {r.note || ''}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-slate-900 shrink-0 whitespace-nowrap">
                    {r.unit === 'minor'
                      ? fmtMinorKes(r.value_int)
                      : r.unit === 'bps'
                        ? fmtPctBps(r.value_int)
                        : r.value_int}
                  </span>
                </div>
              ))}
            </div>

            {!isReadOnlyRole && (
              <Allow need="purchases.approve"><form onSubmit={handleSaveRule} className="pt-2 border-t border-slate-100 space-y-2">
                <p className="font-semibold text-slate-800">Update / Verify Effective Rule</p>
                <MazeSelect
                  value={ruleKey}
                  onChange={(e) => setRuleKey(e.target.value as ProcurementRuleKey)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                >
                  <option value="PO_APPROVAL_LIMIT_L1_MINOR">PO_APPROVAL_LIMIT_L1_MINOR (minor)</option>
                  <option value="PO_APPROVAL_LIMIT_L2_MINOR">PO_APPROVAL_LIMIT_L2_MINOR (minor)</option>
                  <option value="MATCH_QTY_TOLERANCE_BPS">MATCH_QTY_TOLERANCE_BPS (bps)</option>
                  <option value="MATCH_PRICE_TOLERANCE_BPS">MATCH_PRICE_TOLERANCE_BPS (bps)</option>
                  <option value="SUPPLIER_WEIGHT_DELIVERY_BPS">SUPPLIER_WEIGHT_DELIVERY_BPS (bps)</option>
                  <option value="SUPPLIER_WEIGHT_ACCURACY_BPS">SUPPLIER_WEIGHT_ACCURACY_BPS (bps)</option>
                  <option value="SUPPLIER_WEIGHT_PRICE_BPS">SUPPLIER_WEIGHT_PRICE_BPS (bps)</option>
                  <option value="REORDER_MAX_DRAFT_LINES">REORDER_MAX_DRAFT_LINES (count)</option>
                </MazeSelect>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="number"
                    required
                    min="0"
                    value={ruleValueInt}
                    onChange={(e) => setRuleValueInt(e.target.value)}
                    placeholder="Integer value"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <MazeSelect
                    value={ruleVerification}
                    onChange={(e) =>
                      setRuleVerification(e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION')
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="VERIFIED">VERIFIED</option>
                    <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  </MazeSelect>
                </div>
                <input
                  type="text"
                  placeholder="Verification / policy note"
                  value={ruleNote}
                  onChange={(e) => setRuleNote(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Save Effective Rule
                </button>
              </form></Allow>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
