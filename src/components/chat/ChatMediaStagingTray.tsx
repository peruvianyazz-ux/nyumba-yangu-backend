import React from 'react';
import { FileSpreadsheet, FileText, Film, HardDrive, Music, X } from 'lucide-react';
import { formatFileSize, formatMediaDuration, type StagedMediaEntry } from '../../lib/chatMedia.ts';

interface ChatMediaStagingTrayProps {
  entries: StagedMediaEntry[];
  uploading: boolean;
  onRemove: (attachmentId: string) => void;
  onClearAll: () => void;
}

export const ChatMediaStagingTray: React.FC<ChatMediaStagingTrayProps> = ({
  entries,
  uploading,
  onRemove,
  onClearAll,
}) => {
  if (entries.length === 0) return null;

  return (
    <div className="rounded-2xl border border-white/15 bg-slate-950/65 backdrop-blur-md p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2 text-[11px] text-white/75">
        <span className="inline-flex items-center gap-1.5 font-semibold text-amber-200">
          <HardDrive className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span>
            {entries.length} attachment{entries.length === 1 ? '' : 's'} staged (local preview — cloud delivery disabled)
          </span>
        </span>
        {!uploading && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-white/65 hover:text-white underline text-[11px] shrink-0"
          >
            Clear all
          </button>
        )}
      </div>

      <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
        {entries.map(({ attachment: att }) => {
          const isSpreadsheet = att.extension === 'xlsx' || att.extension === 'csv';
          const pct = Math.max(0, Math.min(100, att.uploadProgress ?? 0));

          return (
            <div
              key={att.id}
              className="relative w-36 shrink-0 rounded-xl border border-white/15 bg-white/[0.06] overflow-hidden flex flex-col"
            >
              {!uploading && (
                <button
                  type="button"
                  onClick={() => onRemove(att.id)}
                  aria-label={`Remove ${att.name}`}
                  className="absolute top-1.5 right-1.5 z-10 w-6 h-6 rounded-full bg-black/70 hover:bg-red-500 text-white flex items-center justify-center transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              <div className="h-20 bg-black/35 flex items-center justify-center overflow-hidden">
                {att.kind === 'image' && att.localObjectUrl ? (
                  <img
                    src={att.localObjectUrl}
                    alt={att.name}
                    className="w-full h-full object-cover"
                  />
                ) : att.kind === 'video' && att.localObjectUrl ? (
                  <div className="relative w-full h-full">
                    <video
                      src={att.localObjectUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-bold text-white inline-flex items-center gap-1">
                      <Film className="w-2.5 h-2.5" />
                      {att.durationSec ? formatMediaDuration(att.durationSec) : 'VIDEO'}
                    </span>
                  </div>
                ) : att.kind === 'audio' || att.kind === 'voice' ? (
                  <div className="flex flex-col items-center justify-center gap-1 text-sky-200 px-2">
                    <Music className="w-6 h-6" />
                    <span className="text-[10px] font-semibold tabular-nums">
                      {att.durationSec ? formatMediaDuration(att.durationSec) : 'AUDIO'}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-1 text-white/85 px-2">
                    {isSpreadsheet ? (
                      <FileSpreadsheet className="w-6 h-6 text-emerald-300" />
                    ) : (
                      <FileText className="w-6 h-6 text-amber-200" />
                    )}
                    <span className="text-[10px] font-extrabold uppercase">
                      {att.extension || 'DOC'}
                    </span>
                  </div>
                )}
              </div>

              <div className="p-1.5 space-y-0.5">
                <p className="text-[11px] font-medium text-white truncate" title={att.name}>
                  {att.name}
                </p>
                <p className="text-[10px] text-white/60">{formatFileSize(att.sizeBytes)}</p>
              </div>

              {att.deliveryStatus === 'uploading' && (
                <div className="px-1.5 pb-1.5">
                  <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-sky-400 transition-all duration-150"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
