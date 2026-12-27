import { Allow } from '../Allow.tsx';
import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  FileWarning,
  Package,
  RefreshCw,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  etimsApi,
  type EtimsStockMasterRow,
  type EtimsStockMasterSku,
  type EtimsStockMovementRow,
  type EtimsSubmissionRow,
  type ReverseInvoiceRow,
} from '../../lib/etimsApi.ts';
import {
  KRA_STOCK_MOVEMENT_SPECS,
  type EtimsSubmissionLedgerReconciliation,
  type EtimsSubmissionStatus,
  type KraStockMovementCode,
  type ReverseInvoiceType,
  type ReverseSettlementMode,
  type SmallSupplierStatus,
} from '../../shared/etims/compliance.ts';

interface EtimsCompliancePanelProps {
  sessionToken: string;
  periodYm: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type EtimsSectionTab = 'tracker' | 'reconciliation' | 'reverse_invoices' | 'stock';

function fmtMinor(minor: number): string {
  return `KES ${(Number(minor || 0) / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function statusPillClasses(status: EtimsSubmissionStatus | 'MISSING'): string {
  switch (status) {
    case 'accepted':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'rejected':
      return 'bg-red-50 text-[#D92B2B] border-red-200';
    case 'retrying':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'sent':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'queued':
    default:
      return 'bg-amber-50 text-amber-800 border-amber-200';
  }
}

export const EtimsCompliancePanel: React.FC<EtimsCompliancePanelProps> = ({
  sessionToken,
  periodYm,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<EtimsSectionTab>('tracker');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Tracker & Reconciliation state
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [counts, setCounts] = useState<Record<EtimsSubmissionStatus, number>>({
    queued: 0,
    sent: 0,
    accepted: 0,
    rejected: 0,
    retrying: 0,
  });
  const [submissions, setSubmissions] = useState<EtimsSubmissionRow[]>([]);
  const [recon, setRecon] = useState<EtimsSubmissionLedgerReconciliation | null>(null);

  // Reverse invoicing state
  const [reverseInvoices, setReverseInvoices] = useState<ReverseInvoiceRow[]>([]);
  const [taxCategories, setTaxCategories] = useState<
    Array<{ id: string; code: string; name: string; tax_family: string; verification_status: string }>
  >([]);
  const [revType, setRevType] = useState<ReverseInvoiceType>('BUYER_INITIATED');
  const [revDate, setRevDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [revSupplierName, setRevSupplierName] = useState('');
  const [revSupplierPin, setRevSupplierPin] = useState('');
  const [revSupplierId, setRevSupplierId] = useState('');
  const [revSupplierStatus, setRevSupplierStatus] =
    useState<SmallSupplierStatus>('UNREGISTERED_SMALL');
  const [revVatCatId, setRevVatCatId] = useState('');
  const [revWhtCatId, setRevWhtCatId] = useState('');
  const [revSettlement, setRevSettlement] = useState<ReverseSettlementMode>('AP_CREDIT');
  const [revInclusive, setRevInclusive] = useState(false);
  const [revItemName, setRevItemName] = useState('');
  const [revQty, setRevQty] = useState('1');
  const [revUnitPriceKes, setRevUnitPriceKes] = useState('0');

  // Stock Master & Movements state
  const [stockSkus, setStockSkus] = useState<EtimsStockMasterSku[]>([]);
  const [stockMaster, setStockMaster] = useState<EtimsStockMasterRow[]>([]);
  const [movements, setMovements] = useState<EtimsStockMovementRow[]>([]);
  const [mvSkuId, setMvSkuId] = useState('');
  const [mvCode, setMvCode] = useState<KraStockMovementCode>('02');
  const [mvQty, setMvQty] = useState('1');
  const [mvCostKes, setMvCostKes] = useState('0');
  const [mvDate, setMvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [mvNote, setMvNote] = useState('');

  const loadData = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const [subRes, recRes, revRes, stkRes, mvRes] = await Promise.all([
        etimsApi.listSubmissions(sessionToken, {
          status: statusFilter || undefined,
          period_ym: periodYm,
        }),
        etimsApi.getReconciliation(sessionToken, periodYm),
        etimsApi.listReverseInvoices(sessionToken, periodYm),
        etimsApi.getStockMaster(sessionToken),
        etimsApi.getStockMovements(sessionToken, periodYm),
      ]);
      setCounts(subRes.counts);
      setSubmissions(subRes.submissions);
      setRecon(recRes.report);
      setReverseInvoices(revRes.reverse_invoices);
      setTaxCategories(revRes.tax_categories);
      if (!revVatCatId && revRes.tax_categories.length > 0) {
        const vatCat =
          revRes.tax_categories.find((c) => c.tax_family === 'VAT') || revRes.tax_categories[0];
        setRevVatCatId(vatCat.id);
      }
      setStockSkus(stkRes.skus);
      setStockMaster(stkRes.stock_master);
      setMovements(mvRes.movements);
      if (!mvSkuId && stkRes.skus.length > 0) {
        setMvSkuId(stkRes.skus[0].id);
        setMvCostKes(String(Math.round(stkRes.skus[0].cost_price_minor / 100)));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load eTIMS compliance data', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, statusFilter, periodYm, onNotify, revVatCatId, mvSkuId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleDispatchOscu = async (id: string) => {
    setBusy(true);
    try {
      const res = await etimsApi.transitionSubmission(sessionToken, id, {
        action: 'transmit_oscu',
      });
      onNotify(`eTIMS transmission updated status to '${res.to_status || res.status || 'updated'}'.`);
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Transmission failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateReverseInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revSupplierName.trim() || !revItemName.trim() || !revVatCatId) {
      onNotify('Enter supplier name, item description, and tax category.', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await etimsApi.createReverseInvoice(sessionToken, {
        invoice_type: revType,
        tx_date: revDate,
        supplier_name: revSupplierName.trim(),
        supplier_pin: revSupplierPin.trim() || undefined,
        supplier_id_no: revSupplierId.trim() || undefined,
        small_supplier_status: revSupplierStatus,
        tax_category_id: revVatCatId,
        wht_category_id: revWhtCatId || undefined,
        tax_inclusive: revInclusive,
        settlement_mode: revSettlement,
        lines: [
          {
            item_nm: revItemName.trim(),
            qty: Math.max(0.001, Number(revQty || 1)),
            unit_price_minor: Math.max(0, Math.round(Number(revUnitPriceKes || 0) * 100)),
          },
        ],
      });
      onNotify(
        `Created ${res.invoice_no} & posted balanced journal ${res.journal_id}. Status: PROVISIONAL until KRA acceptance.`
      );
      setRevSupplierName('');
      setRevSupplierPin('');
      setRevSupplierId('');
      setRevItemName('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create reverse invoice', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncStockMaster = async () => {
    setBusy(true);
    try {
      const res = await etimsApi.syncStockMaster(sessionToken, { mark_status: 'queued' });
      onNotify(`Prepared & queued ${res.synced_count} SKU(s) for KRA saveItem / saveStockMaster.`);
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Stock master sync failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mvSkuId) return;
    setBusy(true);
    try {
      const res = await etimsApi.recordStockMovement(sessionToken, {
        sku_id: mvSkuId,
        sar_ty_cd: mvCode,
        qty: Math.max(0.001, Number(mvQty || 1)),
        unit_cost_minor: Math.max(0, Math.round(Number(mvCostKes || 0) * 100)),
        ocrn_dt: mvDate,
        note: mvNote.trim() || undefined,
        post_journal: true,
      });
      onNotify(
        `Recorded KRA StockIO #${res.sar_no} (sarTyCd ${mvCode})${res.journal_id ? ` & journal ${res.journal_id}` : ''}.`
      );
      setMvNote('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record stock movement', 'err');
    } finally {
      setBusy(false);
    }
  };

  const vatCats = taxCategories.filter((c) => c.tax_family === 'VAT');
  const whtCats = taxCategories.filter((c) => c.tax_family === 'WHT');

  return (
    <div className="space-y-4">
      {/* Compliance Warning Banner */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
        <div className="flex items-start gap-2">
          <FileWarning className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Strict KRA Receipt Labelling Enforced</p>
            <p className="text-[11px] text-amber-900">
              Any receipt in <span className="font-mono font-semibold">queued</span>,{' '}
              <span className="font-mono font-semibold">sent</span>,{' '}
              <span className="font-mono font-semibold">retrying</span>, or{' '}
              <span className="font-mono font-semibold">rejected</span> state (or without a signed{' '}
              <span className="font-mono">cu_invc_no</span>) is explicitly labelled as a{' '}
              <strong>Provisional Offline Receipt — Not a Compliant Tax Invoice</strong>.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Sync Status
        </button>
      </div>

      {/* Summary Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {(
          [
            { key: 'queued', label: 'Queued', tone: 'text-amber-700' },
            { key: 'sent', label: 'Sent', tone: 'text-sky-700' },
            { key: 'retrying', label: 'Retrying', tone: 'text-orange-700' },
            { key: 'accepted', label: 'Accepted (Tax Inv)', tone: 'text-emerald-700' },
            { key: 'rejected', label: 'Rejected', tone: 'text-[#D92B2B]' },
          ] as const
        ).map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => {
              setSubTab('tracker');
              setStatusFilter((prev) => (prev === c.key ? '' : c.key));
            }}
            className={`rounded-xl border bg-white p-3 text-left transition-colors ${
              statusFilter === c.key ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            <p className="text-[11px] font-semibold text-slate-500 uppercase">{c.label}</p>
            <p className={`text-xl font-mono font-bold mt-0.5 ${c.tone}`}>{counts[c.key] ?? 0}</p>
          </button>
        ))}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'tracker', label: 'Submission Tracker', icon: Clock },
            { id: 'reconciliation', label: 'Submissions vs Ledger', icon: ArrowRightLeft },
            { id: 'reverse_invoices', label: 'Buyer-Initiated & Reverse Invoices', icon: ShieldAlert },
            { id: 'stock', label: 'KRA Stock Master & Movements', icon: Package },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                subTab === item.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* 1. SUBMISSION TRACKER */}
      {subTab === 'tracker' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900">
              Per-Invoice eTIMS Submission Status ({submissions.length})
            </h4>
            <MazeSelect
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="queued">Queued</option>
              <option value="sent">Sent</option>
              <option value="retrying">Retrying</option>
              <option value="accepted">Accepted (Compliant Tax Invoice)</option>
              <option value="rejected">Rejected</option>
            </MazeSelect>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2">Receipt / Inv #</th>
                  <th className="py-2 pr-2">Kind &amp; Date</th>
                  <th className="py-2 pr-2">Status</th>
                  <th className="py-2 pr-2">Document Compliance Label</th>
                  <th className="py-2 pr-2">Total / VAT</th>
                  <th className="py-2 pr-2">CU Invoice / Reason</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {submissions.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 pr-2 font-mono">
                      <div className="font-semibold text-slate-900">{s.receipt_no || s.receipt_id}</div>
                      <div className="text-[10px] text-slate-500">invcNo #{s.invc_no} · {s.mode.toUpperCase()}</div>
                    </td>
                    <td className="py-2 pr-2">
                      <div>{s.doc_kind}</div>
                      <div className="text-[10px] text-slate-500">{s.sales_date}</div>
                    </td>
                    <td className="py-2 pr-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${statusPillClasses(
                          s.status
                        )}`}
                      >
                        {s.status === 'accepted' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : s.status === 'rejected' ? (
                          <XCircle className="w-3 h-3" />
                        ) : (
                          <AlertTriangle className="w-3 h-3" />
                        )}
                        {s.status}
                      </span>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        Attempts: {s.attempts}/{s.max_attempts}
                      </div>
                    </td>
                    <td className="py-2 pr-2">
                      <span
                        className={`text-[11px] font-semibold ${
                          s.compliance?.isCompliantTaxInvoice ? 'text-emerald-700' : 'text-amber-800'
                        }`}
                      >
                        {s.compliance?.documentTitle || s.compliance_label}
                      </span>
                    </td>
                    <td className="py-2 pr-2 font-mono tabular-nums">
                      <div>{fmtMinor(s.total_minor)}</div>
                      <div className="text-[10px] text-slate-500">VAT: {fmtMinor(s.tax_minor)}</div>
                    </td>
                    <td className="py-2 pr-2 max-w-[220px]">
                      {s.cu_invc_no ? (
                        <div className="font-mono text-[11px] text-emerald-800 font-semibold">
                          CU: {s.cu_invc_no}
                        </div>
                      ) : null}
                      {s.rejection_reason ? (
                        <div className="text-[11px] text-[#D92B2B] truncate" title={s.rejection_reason}>
                          {s.rejection_reason}
                        </div>
                      ) : s.kra_result_msg ? (
                        <div className="text-[11px] text-slate-500 truncate">{s.kra_result_msg}</div>
                      ) : null}
                    </td>
                    <td className="py-2 text-right">
                      {!isReadOnlyRole && s.status !== 'accepted' && (
                        <Allow need="ledger.post"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDispatchOscu(s.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 text-white px-2.5 py-1 text-[11px] font-semibold hover:bg-slate-800 disabled:opacity-50"
                        >
                          <Send className="w-3 h-3" />
                          Transmit
                        </button></Allow>
                      )}
                    </td>
                  </tr>
                ))}
                {submissions.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-slate-500">
                      No eTIMS submissions recorded for {periodYm}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. RECONCILIATION AGAINST LEDGER */}
      {subTab === 'reconciliation' && recon && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Ledger Output VAT</p>
              <p className="text-lg font-mono font-bold text-slate-900 mt-1">
                {fmtMinor(recon.ledger_output_tax_minor)}
              </p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
              <p className="text-[11px] font-semibold text-emerald-700 uppercase">Accepted eTIMS VAT</p>
              <p className="text-lg font-mono font-bold text-emerald-800 mt-1">
                {fmtMinor(recon.accepted_etims_tax_minor)}
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3">
              <p className="text-[11px] font-semibold text-amber-800 uppercase">Provisional / Unaccepted VAT</p>
              <p className="text-lg font-mono font-bold text-amber-900 mt-1">
                {fmtMinor(recon.provisional_pending_tax_minor)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Accepted vs Ledger Variance</p>
              <p
                className={`text-lg font-mono font-bold mt-1 ${
                  recon.accepted_vs_ledger_variance_minor === 0 ? 'text-emerald-700' : 'text-[#D92B2B]'
                }`}
              >
                {fmtMinor(recon.accepted_vs_ledger_variance_minor)}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
            <h4 className="text-sm font-bold text-slate-900 mb-3">
              Invoice-by-Invoice Ledger vs eTIMS Status Reconciliation ({recon.period_ym})
            </h4>
            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2">Receipt</th>
                  <th className="py-2 pr-2">Date</th>
                  <th className="py-2 pr-2">eTIMS Status</th>
                  <th className="py-2 pr-2">Recon Status</th>
                  <th className="py-2 pr-2">Ledger Tax</th>
                  <th className="py-2 pr-2">eTIMS Tax</th>
                  <th className="py-2">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recon.rows.map((r) => (
                  <tr key={r.source_id}>
                    <td className="py-2 pr-2 font-mono font-semibold">{r.receipt_no}</td>
                    <td className="py-2 pr-2">{r.sales_date}</td>
                    <td className="py-2 pr-2">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${statusPillClasses(
                          r.submission_status
                        )}`}
                      >
                        {r.submission_status}
                      </span>
                    </td>
                    <td className="py-2 pr-2 font-semibold">{r.reconcile_status}</td>
                    <td className="py-2 pr-2 font-mono">{fmtMinor(r.ledger_tax_minor)}</td>
                    <td className="py-2 pr-2 font-mono">{fmtMinor(r.etims_tax_minor)}</td>
                    <td className="py-2 font-mono font-bold">{fmtMinor(r.variance_tax_minor)}</td>
                  </tr>
                ))}
                {recon.rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-slate-500">
                      No transactions in {periodYm} to reconcile.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. BUYER-INITIATED & REVERSE INVOICING */}
      {subTab === 'reverse_invoices' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Allow need="ledger.post purchases.create"><form
            onSubmit={(e) => void handleCreateReverseInvoice(e)}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs"
          >
            <h4 className="text-sm font-bold text-slate-900">
              Issue Buyer-Initiated / Reverse Invoice
            </h4>
            <p className="text-[11px] text-slate-500">
              For purchases from small or non-VAT suppliers. Uses effective-dated DB tax rates and posts balanced ERP journals.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MazeSelect
                value={revType}
                onChange={(e) => setRevType(e.target.value as ReverseInvoiceType)}
                className="rounded-lg border border-slate-300 px-2 py-1.5"
              >
                <option value="BUYER_INITIATED">Buyer-Initiated</option>
                <option value="REVERSE_INVOICE">Reverse Invoice</option>
              </MazeSelect>
              <input
                type="date"
                value={revDate}
                onChange={(e) => setRevDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
              />
            </div>
            <input
              type="text"
              value={revSupplierName}
              onChange={(e) => setRevSupplierName(e.target.value)}
              placeholder="Small Supplier Legal Name"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={revSupplierPin}
                onChange={(e) => setRevSupplierPin(e.target.value.toUpperCase())}
                placeholder="Supplier KRA PIN (opt)"
                className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono uppercase"
              />
              <input
                type="text"
                value={revSupplierId}
                onChange={(e) => setRevSupplierId(e.target.value)}
                placeholder="National ID / Reg No"
                className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
              />
            </div>
            <MazeSelect
              value={revSupplierStatus}
              onChange={(e) => setRevSupplierStatus(e.target.value as SmallSupplierStatus)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5"
            >
              <option value="UNREGISTERED_SMALL">Unregistered Small Supplier</option>
              <option value="NON_VAT_PRESUMPTIVE">Non-VAT / Presumptive Supplier</option>
              <option value="TOT_REGISTERED">TOT Registered Supplier</option>
              <option value="NEEDS_VERIFICATION">Needs Verification</option>
            </MazeSelect>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MazeSelect
                value={revVatCatId}
                onChange={(e) => setRevVatCatId(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1.5"
              >
                {vatCats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.verification_status})
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={revWhtCatId}
                onChange={(e) => setRevWhtCatId(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1.5"
              >
                <option value="">No WHT</option>
                {whtCats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </MazeSelect>
            </div>
            <input
              type="text"
              value={revItemName}
              onChange={(e) => setRevItemName(e.target.value)}
              placeholder="Goods / Produce Description"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="number"
                step="0.01"
                value={revQty}
                onChange={(e) => setRevQty(e.target.value)}
                placeholder="Qty"
                className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
              />
              <input
                type="number"
                step="0.01"
                value={revUnitPriceKes}
                onChange={(e) => setRevUnitPriceKes(e.target.value)}
                placeholder="Unit Price KES"
                className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
              />
              <MazeSelect
                value={revSettlement}
                onChange={(e) => setRevSettlement(e.target.value as ReverseSettlementMode)}
                className="rounded-lg border border-slate-300 px-2 py-1.5"
              >
                <option value="AP_CREDIT">AP Credit</option>
                <option value="CASH">Cash</option>
                <option value="MPESA">M-Pesa</option>
                <option value="BANK">Bank</option>
              </MazeSelect>
            </div>
            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={revInclusive}
                onChange={(e) => setRevInclusive(e.target.checked)}
              />
              Unit price is VAT-inclusive
            </label>
            {!isReadOnlyRole && (
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white py-2 font-semibold disabled:opacity-50"
              >
                {busy ? 'Posting...' : 'Record, Queue eTIMS & Post Journal'}
              </button>
            )}
          </form></Allow>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
            <h4 className="text-sm font-bold text-slate-900 mb-3">
              Buyer-Initiated &amp; Reverse Invoices ({reverseInvoices.length})
            </h4>
            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2">Invoice #</th>
                  <th className="py-2 pr-2">Supplier</th>
                  <th className="py-2 pr-2">Rule / Verify</th>
                  <th className="py-2 pr-2">Taxable / VAT</th>
                  <th className="py-2 pr-2">Net Payable</th>
                  <th className="py-2">eTIMS Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reverseInvoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2 pr-2 font-mono">
                      <div className="font-semibold text-slate-900">{inv.invoice_no}</div>
                      <div className="text-[10px] text-slate-500">{inv.invoice_type} · {inv.tx_date}</div>
                    </td>
                    <td className="py-2 pr-2">
                      <div className="font-semibold">{inv.supplier_name}</div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {inv.supplier_pin || inv.supplier_id_no || '—'} · {inv.small_supplier_status}
                      </div>
                    </td>
                    <td className="py-2 pr-2">
                      <div className="font-mono text-[10px]">{inv.rule_version}</div>
                      <div className="text-[10px] text-amber-800">{inv.tax_verification_status}</div>
                    </td>
                    <td className="py-2 pr-2 font-mono">
                      <div>{fmtMinor(inv.taxable_minor)}</div>
                      <div className="text-[10px] text-slate-500">VAT {fmtMinor(inv.tax_minor)} · WHT {fmtMinor(inv.wht_minor)}</div>
                    </td>
                    <td className="py-2 pr-2 font-mono font-bold">{fmtMinor(inv.net_payable_minor)}</td>
                    <td className="py-2">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${statusPillClasses(
                          inv.submission_status || 'queued'
                        )}`}
                      >
                        {inv.submission_status || 'queued'}
                      </span>
                    </td>
                  </tr>
                ))}
                {reverseInvoices.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No buyer-initiated or reverse invoices in {periodYm}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* 4. KRA STOCK MASTER & MOVEMENTS */}
      {subTab === 'stock' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Allow need="inventory.adjust"><form
            onSubmit={(e) => void handleRecordMovement(e)}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">Report KRA StockIO</h4>
              {!isReadOnlyRole && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSyncStockMaster()}
                  className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold hover:bg-slate-50"
                >
                  Queue Stock Master
                </button>
              )}
            </div>
            <MazeSelect
              value={mvSkuId}
              onChange={(e) => {
                setMvSkuId(e.target.value);
                const found = stockSkus.find((s) => s.id === e.target.value);
                if (found) setMvCostKes(String(Math.round(found.cost_price_minor / 100)));
              }}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5"
            >
              {stockSkus.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.sku_code}) · On hand: {s.qty}
                </option>
              ))}
            </MazeSelect>
            <MazeSelect
              value={mvCode}
              onChange={(e) => setMvCode(e.target.value as KraStockMovementCode)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5"
            >
              {KRA_STOCK_MOVEMENT_SPECS.map((sp) => (
                <option key={sp.code} value={sp.code}>
                  {sp.label} ({sp.direction})
                </option>
              ))}
            </MazeSelect>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="number"
                step="0.001"
                value={mvQty}
                onChange={(e) => setMvQty(e.target.value)}
                placeholder="Qty"
                className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
              />
              <input
                type="number"
                step="0.01"
                value={mvCostKes}
                onChange={(e) => setMvCostKes(e.target.value)}
                placeholder="Unit Cost KES"
                className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
              />
              <input
                type="date"
                value={mvDate}
                onChange={(e) => setMvDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
              />
            </div>
            <input
              type="text"
              value={mvNote}
              onChange={(e) => setMvNote(e.target.value)}
              placeholder="Reason / batch note (optional)"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
            {!isReadOnlyRole && (
              <button
                type="submit"
                disabled={busy || !mvSkuId}
                className="w-full rounded-lg bg-slate-900 hover:bg-slate-800 text-white py-2 font-semibold disabled:opacity-50"
              >
                Record KRA StockIO &amp; Post Adjustment
              </button>
            )}
          </form></Allow>

          <div className="lg:col-span-2 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
              <h4 className="text-sm font-bold text-slate-900 mb-2">
                KRA Stock Master ({stockMaster.length} synced SKUs)
              </h4>
              <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 pr-2">itemCd</th>
                    <th className="py-1.5 pr-2">Item Name</th>
                    <th className="py-1.5 pr-2">Tax</th>
                    <th className="py-1.5 pr-2">Residual Qty</th>
                    <th className="py-1.5">Sync Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockMaster.slice(0, 20).map((m) => (
                    <tr key={m.id}>
                      <td className="py-1.5 pr-2 font-mono">{m.item_cd}</td>
                      <td className="py-1.5 pr-2">{m.item_nm}</td>
                      <td className="py-1.5 pr-2 font-mono">{m.tax_ty_cd}</td>
                      <td className="py-1.5 pr-2 font-mono">{(m.current_qty_milli / 1000).toFixed(3)}</td>
                      <td className="py-1.5">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${statusPillClasses(
                            m.kra_sync_status
                          )}`}
                        >
                          {m.kra_sync_status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {stockMaster.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-slate-500">
                        Click "Queue Stock Master" to build KRA saveItem &amp; saveStockMaster records.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 overflow-x-auto">
              <h4 className="text-sm font-bold text-slate-900 mb-2">
                KRA Stock Movements (saveStockIO · {movements.length})
              </h4>
              <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 pr-2">SAR #</th>
                    <th className="py-1.5 pr-2">sarTyCd</th>
                    <th className="py-1.5 pr-2">Item</th>
                    <th className="py-1.5 pr-2">Qty Delta</th>
                    <th className="py-1.5 pr-2">Value</th>
                    <th className="py-1.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movements.map((mv) => (
                    <tr key={mv.id}>
                      <td className="py-1.5 pr-2 font-mono">#{mv.sar_no}</td>
                      <td className="py-1.5 pr-2 font-mono">{mv.sar_ty_cd}</td>
                      <td className="py-1.5 pr-2">{mv.sku_name || mv.item_cd}</td>
                      <td className="py-1.5 pr-2 font-mono">{(mv.qty_milli / 1000).toFixed(3)}</td>
                      <td className="py-1.5 pr-2 font-mono">{fmtMinor(mv.tot_minor)}</td>
                      <td className="py-1.5">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${statusPillClasses(
                            mv.kra_sync_status
                          )}`}
                        >
                          {mv.kra_sync_status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {movements.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-500">
                        No KRA StockIO movements recorded for {periodYm}.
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
    </div>
  );
};
