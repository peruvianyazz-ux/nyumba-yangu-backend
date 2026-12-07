import React from 'react';
import { AlertCircle, CheckCircle2, Clock, RefreshCw, WifiOff } from 'lucide-react';
import type { OfflineSyncStatus } from '../shared/offlineSync/syncQueue.ts';

interface SyncBadgeProps {
  status: OfflineSyncStatus;
  isOnline: boolean;
  syncing?: boolean;
  quotaRatio?: number;
  deviceLabel?: string;
  onSyncNow?: () => void;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const SyncBadge: React.FC<SyncBadgeProps> = ({
  status,
  isOnline,
  syncing = false,
  quotaRatio,
  deviceLabel,
  onSyncNow,
}) => {
  const hasFailed = status.failed > 0;
  const hasPending = status.pending > 0;
  const quotaPct =
    typeof quotaRatio === 'number' && Number.isFinite(quotaRatio)
      ? Math.round(quotaRatio * 100)
      : null;

  let toneClasses =
    'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132] hover:bg-[#D1FAE5]';
  let Icon = CheckCircle2;
  let label = 'Synced';
  let compactMobileCount: number | null = null;

  if (!isOnline) {
    toneClasses =
      'bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412] hover:bg-[#FFEDD5]';
    Icon = WifiOff;
    const count = status.pending + status.failed;
    compactMobileCount = count > 0 ? count : null;
    label = count > 0 ? `Offline (${count})` : 'Offline';
  } else if (syncing) {
    toneClasses =
      'bg-[#F0F9FF] border-[#BAE6FD] text-[#0369A1] hover:bg-[#E0F2FE]';
    Icon = RefreshCw;
    const count = status.pending + status.failed;
    compactMobileCount = count > 0 ? count : null;
    label = count > 0 ? `Syncing (${count})` : 'Syncing';
  } else if (hasFailed) {
    toneClasses =
      'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626] hover:bg-[#FEE2E2]';
    Icon = AlertCircle;
    compactMobileCount = status.failed;
    label = `${status.failed} Failed${hasPending ? ` · ${status.pending} Pending` : ''}`;
  } else if (hasPending) {
    toneClasses =
      'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309] hover:bg-[#FEF3C7]';
    Icon = Clock;
    compactMobileCount = status.pending;
    label = `${status.pending} Pending`;
  }

  const titleParts = [
    deviceLabel ? `Till: ${deviceLabel}` : null,
    `Pending: ${status.pending}`,
    `Failed: ${status.failed}`,
    `Last sync: ${formatShortTime(status.lastSyncAt)}`,
    quotaPct !== null ? `Cache: ${quotaPct}%` : null,
  ].filter(Boolean);

  return (
    <button
      type="button"
      onClick={onSyncNow}
      disabled={!onSyncNow || !isOnline || syncing}
      title={titleParts.join(' · ')}
      aria-label={`Sync status: ${label}`}
      className={`maze-action-pill inline-flex items-center gap-1 rounded-[6px] border text-[11px] font-semibold min-h-[36px] transition-colors disabled:cursor-default ${toneClasses}`}
    >
      <Icon className={`w-3.5 h-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
      {compactMobileCount !== null && (
        <span className="sm:hidden tabular-nums font-mono text-[10px] leading-none">
          {compactMobileCount}
        </span>
      )}
      <span className="hidden sm:inline tabular-nums whitespace-nowrap">{label}</span>
    </button>
  );
};
