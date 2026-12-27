import { MazeSelect } from '../MazeSelect.tsx';
import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  Check,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  createPriceAlert,
  evaluatePriceAlertsNow,
  fetchPriceAlerts,
  markAlertDeliveryRead,
  updatePriceAlertStatus,
} from '../../lib/priceIntelligenceApi.ts';
import { formatMinorKes, kesToMinor, normalizeMatchKey } from '../../shared/priceIntelligence/engine.ts';
import type {
  PriceAlertDeliveryRecord,
  PriceAlertRecord,
  PriceAlertType,
} from '../../shared/priceIntelligence/types.ts';
import type { VendorListing } from '../../shared/types.ts';

interface PriceAlertsPanelProps {
  open: boolean;
  onClose: () => void;
  token?: string | null;
  vendorListings: readonly VendorListing[];
  county?: string | null;
  town?: string | null;
  onUnreadCountChange?: (count: number) => void;
}

export const PriceAlertsPanel: React.FC<PriceAlertsPanelProps> = ({
  open,
  onClose,
  token = null,
  vendorListings,
  county = null,
  town = null,
  onUnreadCountChange,
}) => {
  const [alerts, setAlerts] = useState<PriceAlertRecord[]>([]);
  const [deliveries, setDeliveries] = useState<PriceAlertDeliveryRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [productName, setProductName] = useState('');
  const [alertType, setAlertType] = useState<PriceAlertType>('TARGET_PRICE');
  const [targetPriceKes, setTargetPriceKes] = useState('');
  const [minDropPct, setMinDropPct] = useState('5');
  const [statusMessage, setStatusMessage] = useState('');

  const loadAlerts = async () => {
    setLoading(true);
    try {
      const res = await fetchPriceAlerts(token);
      setAlerts(res.alerts || []);
      setDeliveries(res.deliveries || []);
      onUnreadCountChange?.(res.unread_count || 0);
    } catch {
      // keep existing state
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadAlerts();
    }
  }, [open, token]);

  if (!open) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = productName.trim();
    if (!cleanName) return;

    const matchKey = normalizeMatchKey(cleanName);
    const matchingVendor = vendorListings.find((v) =>
      normalizeMatchKey(`${v.product} ${v.unit}`).includes(matchKey)
    );
    const canonId = matchingVendor?.canonical_id || matchingVendor?.canonical_key || matchKey;
    const baselineMinor = matchingVendor ? kesToMinor(matchingVendor.price) : null;

    setStatusMessage('');
    try {
      await createPriceAlert(token, {
        canonical_id: canonId,
        product_name_snapshot: cleanName,
        alert_type: alertType,
        target_price_minor:
          alertType === 'TARGET_PRICE' ? kesToMinor(Number(targetPriceKes || 0)) : null,
        min_drop_bps:
          alertType === 'PRICE_DROP' ? Math.round(Number(minDropPct || 5) * 100) : null,
        baseline_price_minor: baselineMinor,
        county: county || null,
        town: town || null,
        channel: 'in_app',
      });
      setProductName('');
      setTargetPriceKes('');
      setStatusMessage(`Price alert saved for ${cleanName}.`);
      await loadAlerts();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Could not save alert');
    }
  };

  const handleCheckNow = async () => {
    setEvaluating(true);
    setStatusMessage('');
    try {
      const res = await evaluatePriceAlertsNow(token, { vendorListings });
      setStatusMessage(
        `Checked ${res.evaluated_alerts} alert(s) · ${res.triggered_count} notification(s) delivered.`
      );
      await loadAlerts();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to run alert evaluation');
    } finally {
      setEvaluating(false);
    }
  };

  const handleToggleStatus = async (alert: PriceAlertRecord) => {
    const nextStatus = alert.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    await updatePriceAlertStatus(token, alert.id, nextStatus);
    await loadAlerts();
  };

  const handleArchive = async (alertId: string) => {
    await updatePriceAlertStatus(token, alertId, 'ARCHIVED');
    await loadAlerts();
  };

  const handleMarkRead = async (deliveryId: string) => {
    await markAlertDeliveryRead(token, deliveryId);
    await loadAlerts();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Price Alerts"
    >
      <div className="w-full max-w-2xl bg-white rounded-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <BellRing className="w-4 h-4 text-emerald-700" />
              Price Alerts &amp; Job Notifications
            </h3>
            <p className="text-xs text-slate-500">
              Background jobs monitor target prices, price drops, and restocks without duplicate alerts.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close price alerts"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs flex-1 min-h-0">
          {/* New Alert Form */}
          <form
            onSubmit={handleCreate}
            className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5"
          >
            <p className="font-bold text-slate-900">Watch a Product</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="Product (e.g. Cooking Oil 2L)"
                className="sm:col-span-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
              />
              <MazeSelect
                value={alertType}
                onChange={(e) => setAlertType(e.target.value as PriceAlertType)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
              >
                <option value="TARGET_PRICE">Target Price (KES)</option>
                <option value="PRICE_DROP">Price Drop (%)</option>
                <option value="BACK_IN_STOCK">Back in Stock</option>
              </MazeSelect>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {alertType === 'TARGET_PRICE' ? (
                <input
                  type="number"
                  required
                  min="1"
                  value={targetPriceKes}
                  onChange={(e) => setTargetPriceKes(e.target.value)}
                  placeholder="Notify at or below KES..."
                  className="w-48 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono"
                />
              ) : alertType === 'PRICE_DROP' ? (
                <input
                  type="number"
                  required
                  min="1"
                  max="90"
                  value={minDropPct}
                  onChange={(e) => setMinDropPct(e.target.value)}
                  placeholder="Min drop %"
                  className="w-36 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono"
                />
              ) : (
                <span className="text-[11px] text-slate-500">
                  Triggers as soon as an in-stock offer appears.
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={evaluating}
                  onClick={handleCheckNow}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${evaluating ? 'animate-spin' : ''}`} />
                  Check Now
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save Alert
                </button>
              </div>
            </div>
            {statusMessage && (
              <p className="text-[11px] font-semibold text-emerald-800">{statusMessage}</p>
            )}
          </form>

          {/* Delivered Alert Notifications */}
          <div className="space-y-2">
            <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5 text-emerald-700" />
              Delivered Alerts ({deliveries.length})
            </h4>
            {deliveries.length === 0 ? (
              <p className="text-[11px] text-slate-500 py-2">
                No alert notifications triggered yet.
              </p>
            ) : (
              <div className="space-y-2">
                {deliveries.map((del) => (
                  <div
                    key={del.id}
                    className={`rounded-lg border p-3 flex items-start justify-between gap-3 ${
                      del.read_at ? 'border-slate-200 bg-white' : 'border-emerald-300 bg-emerald-50/70'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold text-slate-900">{del.message}</p>
                      <p className="text-[10.5px] text-slate-500">
                        Freshness: {del.freshness_tier} ({Math.round(del.freshness_score_bps / 100)}%) ·{' '}
                        {new Date(del.created_at).toLocaleString('en-KE')}
                      </p>
                    </div>
                    {!del.read_at && (
                      <button
                        type="button"
                        onClick={() => void handleMarkRead(del.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-emerald-300 text-emerald-800 font-semibold shrink-0"
                      >
                        <Check className="w-3 h-3" />
                        Mark read
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Active Alert Rules */}
          <div className="space-y-2">
            <h4 className="font-bold text-slate-900">Your Watchlist ({alerts.length})</h4>
            {loading && alerts.length === 0 ? (
              <p className="text-[11px] text-slate-500">Loading alerts...</p>
            ) : alerts.length === 0 ? (
              <p className="text-[11px] text-slate-500">No active price watches yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {alerts.map((al) => (
                  <div key={al.id} className="p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">
                        {al.product_name_snapshot}
                      </p>
                      <p className="text-[10.5px] text-slate-500">
                        {al.alert_type === 'TARGET_PRICE' && al.target_price_minor
                          ? `Target <= ${formatMinorKes(al.target_price_minor)}`
                          : al.alert_type === 'PRICE_DROP'
                            ? `Drop >= ${((al.min_drop_bps || 300) / 100).toFixed(0)}%`
                            : 'Back in stock'}{' '}
                        · Status: {al.status}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleStatus(al)}
                        aria-label={al.status === 'ACTIVE' ? 'Pause alert' : 'Resume alert'}
                        className="p-1.5 rounded hover:bg-slate-100 text-slate-700"
                      >
                        {al.status === 'ACTIVE' ? (
                          <PauseCircle className="w-4 h-4" />
                        ) : (
                          <PlayCircle className="w-4 h-4 text-emerald-700" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleArchive(al.id)}
                        aria-label="Delete alert"
                        className="p-1.5 rounded hover:bg-rose-50 text-rose-700"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
