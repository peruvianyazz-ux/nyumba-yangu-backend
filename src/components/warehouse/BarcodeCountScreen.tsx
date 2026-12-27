import { MazeSelect } from '../MazeSelect.tsx';
import { useProductCategories } from '../taxonomy/useProductCategories.ts';
import { CategoryChips } from '../taxonomy/CategoryChips.tsx';
import { matchesDepartment } from '../../shared/taxonomy/browse.ts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  CheckCircle2,
  EyeOff,
  RefreshCw,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  playPosScanBeep,
  useHardwareBarcodeScanner,
} from '../../hooks/useHardwareBarcodeScanner.ts';
import type { StocktakeLineRecord } from '../../shared/warehouse/transfersAndStocktake.ts';
import type { StocktakeSessionWithLines } from '../../lib/warehouseApi.ts';
import {
  enqueueOfflineStocktakeCount,
  flushOfflineStocktakeQueue,
  getOfflineStocktakeQueue,
  type OfflineStocktakeCountQueueItem,
} from '../../lib/warehouseOfflineQueue.ts';

interface BarcodeCountScreenProps {
  session: StocktakeSessionWithLines;
  uid: string;
  sessionToken?: string | null;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onSessionSynced: () => Promise<void> | void;
  onClose: () => void;
}

export const BarcodeCountScreen: React.FC<BarcodeCountScreenProps> = ({
  session,
  uid,
  sessionToken,
  isReadOnlyRole = false,
  onNotify,
  onSessionSynced,
  onClose,
}) => {
  const [scanInput, setScanInput] = useState('');
  const [scanStepQty, setScanStepQty] = useState('1');
  const [scanMode, setScanMode] = useState<'INCREMENT' | 'SET'>('INCREMENT');
  const [selectedReason, setSelectedReason] = useState('');
  const [queuedItems, setQueuedItems] = useState<OfflineStocktakeCountQueueItem[]>([]);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncing, setSyncing] = useState(false);
  const [lastScannedLabel, setLastScannedLabel] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { bySku: categoryBySku } = useProductCategories(sessionToken ?? null, uid);
  const [department, setDepartment] = useState('');

  const isCountingEditable =
    !isReadOnlyRole &&
    (session.status === 'DRAFT' || session.status === 'COUNTING');

  const refreshQueue = useCallback(async () => {
    const items = await getOfflineStocktakeQueue(uid, session.id);
    setQueuedItems(items);
  }, [uid, session.id]);

  const handleFlushQueue = useCallback(
    async (forceRetry = false) => {
      if (syncing) return;
      setSyncing(true);
      try {
        const res = await flushOfflineStocktakeQueue({
          uid,
          token: sessionToken,
          forceRetry,
        });
        await refreshQueue();
        if (res.synced > 0) {
          onNotify(`Synced ${res.synced} queued count scan(s).`, 'success');
          await onSessionSynced();
        } else if (res.lastError && forceRetry) {
          onNotify(`Offline queue retained (${res.lastError})`, 'info');
        }
      } finally {
        setSyncing(false);
      }
    },
    [uid, sessionToken, syncing, refreshQueue, onNotify, onSessionSynced]
  );

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void handleFlushQueue(true);
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [handleFlushQueue]);

  const recordScanOrEdit = useCallback(
    async (opts: {
      sku_id?: string;
      barcode?: string;
      qty: number;
      mode: 'INCREMENT' | 'SET';
      reason_code?: string;
    }) => {
      if (!isCountingEditable) return;
      const needle = (opts.barcode || opts.sku_id || '').trim().toLowerCase();
      const matched = session.lines.find(
        (ln) =>
          (opts.sku_id && ln.sku_id === opts.sku_id) ||
          (needle && String(ln.barcode || '').trim().toLowerCase() === needle) ||
          (needle && ln.sku_id.toLowerCase() === needle)
      );
      if (!matched) {
        onNotify(`Barcode / SKU '${opts.barcode || opts.sku_id}' not in this session.`, 'error');
        return;
      }

      await enqueueOfflineStocktakeCount({
        uid,
        session_id: session.id,
        sku_id: matched.sku_id,
        barcode: matched.barcode || opts.barcode,
        sku_name: matched.sku_name,
        counted_qty: Math.max(0, Number(opts.qty || 0)),
        mode: opts.mode,
        reason_code: opts.reason_code || undefined,
      });

      playPosScanBeep();
      setLastScannedLabel(
        `${matched.sku_name} (${opts.mode === 'INCREMENT' ? `+${opts.qty}` : `=${opts.qty}`})`
      );
      setScanInput('');
      await refreshQueue();

      if (typeof navigator === 'undefined' || navigator.onLine) {
        await handleFlushQueue(true);
      }
    },
    [isCountingEditable, session.lines, session.id, uid, onNotify, refreshQueue, handleFlushQueue]
  );

  useHardwareBarcodeScanner({
    enabled: isCountingEditable,
    onScan: (barcode) => {
      const step = Math.max(0.01, Number(scanStepQty) || 1);
      void recordScanOrEdit({
        barcode,
        qty: step,
        mode: scanMode,
        reason_code: selectedReason || undefined,
      });
    },
  });

  // Merge server line counts with pending offline queue so offline UI stays exact
  const effectiveLines = useMemo(() => {
    return session.lines.map((ln) => {
      const pendingForLine = queuedItems.filter((q) => q.sku_id === ln.sku_id);
      let effectiveCount = ln.counted_qty;
      for (const q of pendingForLine) {
        if (q.mode === 'SET') effectiveCount = q.counted_qty;
        else effectiveCount = Number(effectiveCount ?? 0) + q.counted_qty;
      }
      return {
        ...ln,
        effectiveCount,
        pendingCountScans: pendingForLine.length,
      } as StocktakeLineRecord & { effectiveCount: number | null; pendingCountScans: number };
    });
  }, [session.lines, queuedItems]);

  const isBlindMasked =
    Boolean(session.blind_count) &&
    (session.status === 'DRAFT' || session.status === 'COUNTING');

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = scanInput.trim();
    if (!cleaned) return;
    const step = Math.max(0, Number(scanStepQty) || 1);
    void recordScanOrEdit({
      barcode: cleaned,
      qty: step,
      mode: scanMode,
      reason_code: selectedReason || undefined,
    });
  };

  return (
    <div className="rounded-xl border border-slate-300 bg-white overflow-hidden">
      <div className="px-4 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Barcode className="w-4 h-4 text-emerald-400" />
          <div>
            <p className="text-xs font-bold">
              Barcode Counting · {session.session_no} ({session.warehouse_id})
            </p>
            <p className="text-[11px] text-slate-300">
              {isBlindMasked
                ? 'Blind Count Active: expected book quantities are hidden while counting'
                : `Status: ${session.status}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
              isOnline ? 'bg-emerald-900/60 text-emerald-200' : 'bg-amber-900/70 text-amber-200'
            }`}
          >
            {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {isOnline ? 'Online' : 'Offline Queue Mode'}
          </span>
          <button
            type="button"
            onClick={() => void handleFlushQueue(true)}
            disabled={syncing || queuedItems.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-[11px] font-semibold"
          >
            <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
            Sync Queue ({queuedItems.length})
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {isBlindMasked && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-[11px] text-amber-900">
          <EyeOff className="w-3.5 h-3.5 shrink-0" />
          <span>
            Blind mode enforced: system on-hand quantities and variances remain redacted until submitted for variance review.
          </span>
        </div>
      )}

      <form
        onSubmit={handleManualSubmit}
        className="p-4 border-b border-slate-200 bg-slate-50 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end text-xs"
      >
        <div className="md:col-span-5">
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            Scan Barcode or Enter SKU (HID Scanner Ready)
          </label>
          <input
            ref={inputRef}
            type="text"
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            data-barcode-scan-input="sku"
            disabled={!isCountingEditable}
            placeholder="Scan barcode or type SKU..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono"
            autoFocus
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Scan Mode</label>
          <MazeSelect
            value={scanMode}
            onChange={(e) => setScanMode(e.target.value as 'INCREMENT' | 'SET')}
            disabled={!isCountingEditable}
            className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
          >
            <option value="INCREMENT">+ Add Qty per Scan</option>
            <option value="SET">= Set Exact Qty</option>
          </MazeSelect>
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Qty</label>
          <input
            type="number"
            min="0"
            step="any"
            value={scanStepQty}
            onChange={(e) => setScanStepQty(e.target.value)}
            disabled={!isCountingEditable}
            className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Variance Reason</label>
          <MazeSelect
            value={selectedReason}
            onChange={(e) => setSelectedReason(e.target.value)}
            disabled={!isCountingEditable}
            className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white"
          >
            <option value="">Cycle Count</option>
            <option value="DAMAGE">Damage / Impairment</option>
            <option value="SPOILAGE_EXPIRY">Spoilage / Expiry</option>
            <option value="THEFT_SHRINKAGE">Shrinkage / Theft</option>
          </MazeSelect>
        </div>
        <div className="md:col-span-1">
          <button
            type="submit"
            disabled={!isCountingEditable || !scanInput.trim()}
            className="w-full px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
          >
            Count
          </button>
        </div>
      </form>

      {lastScannedLabel && (
        <div className="px-4 py-1.5 bg-emerald-50 border-b border-emerald-200 flex items-center gap-1.5 text-[11px] text-emerald-800">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Last scanned: {lastScannedLabel}</span>
        </div>
      )}

      <div className="px-4">
        <CategoryChips
          departments={session.lines.map((ln) => categoryBySku.get(ln.sku_id)?.department)}
          value={department}
          onChange={setDepartment}
        />
      </div>

      <div className="overflow-x-auto max-h-96">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
            <tr>
              <th className="py-2 px-3 text-left font-semibold">SKU / Barcode</th>
              <th className="py-2 px-3 text-right font-semibold">System Qty</th>
              <th className="py-2 px-3 text-right font-semibold">Counted Qty</th>
              <th className="py-2 px-3 text-right font-semibold">Variance</th>
              <th className="py-2 px-3 text-center font-semibold">Quick Count</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {effectiveLines
              .filter((ln) => matchesDepartment(categoryBySku.get(ln.sku_id)?.department, department))
              .map((ln) => (
              <tr key={ln.id} className="hover:bg-slate-50">
                <td className="py-2 px-3">
                  <div className="font-semibold text-slate-900">{ln.sku_name}</div>
                  <div className="text-[11px] text-slate-600">{categoryBySku.get(ln.sku_id)?.name || 'No category'}</div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {ln.barcode || ln.sku_id}
                    {ln.pendingCountScans > 0 && (
                      <span className="ml-2 text-amber-700 font-semibold">
                        ({ln.pendingCountScans} queued)
                      </span>
                    )}
                  </div>
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                  {ln.system_qty === null ? 'Blind' : ln.system_qty}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                  {ln.effectiveCount ?? '—'}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">
                  {ln.variance_qty === null ? (
                    <span className="text-slate-400">Blind</span>
                  ) : (
                    <span
                      className={
                        ln.variance_qty > 0
                          ? 'text-emerald-700 font-semibold'
                          : ln.variance_qty < 0
                            ? 'text-rose-700 font-semibold'
                            : 'text-slate-500'
                      }
                    >
                      {ln.variance_qty > 0 ? `+${ln.variance_qty}` : ln.variance_qty}
                    </span>
                  )}
                </td>
                <td className="py-2 px-3 text-center">
                  {isCountingEditable && (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          void recordScanOrEdit({
                            sku_id: ln.sku_id,
                            qty: 1,
                            mode: 'INCREMENT',
                            reason_code: selectedReason || undefined,
                          })
                        }
                        className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 font-mono text-[11px]"
                      >
                        +1
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void recordScanOrEdit({
                            sku_id: ln.sku_id,
                            qty: Number(scanStepQty) || 0,
                            mode: 'SET',
                            reason_code: selectedReason || undefined,
                          })
                        }
                        className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px]"
                      >
                        Set
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
