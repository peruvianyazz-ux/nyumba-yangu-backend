import React, { useState } from 'react';
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Film,
  HardDrive,
  Maximize2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { formatFileSize } from '../../lib/chatMedia.ts';
import type { ChatMediaAttachment } from '../../shared/types.ts';
import { ChatAudioPlayer } from './ChatAudioPlayer.tsx';

interface ChatMediaBubbleProps {
  attachments: ChatMediaAttachment[];
  appMode?: 'consumer' | 'business';
  onRemoveLocalMessage?: () => void;
  onRetryAttachment?: (attachmentId: string) => void;
}

function getDocumentBadgeStyle(ext?: string): { label: string; badgeCls: string } {
  const normalized = (ext || 'file').toUpperCase();
  if (normalized === 'PDF') {
    return { label: 'PDF', badgeCls: 'bg-red-500/25 border-red-400/45 text-red-100' };
  }
  if (normalized === 'DOCX') {
    return { label: 'DOCX', badgeCls: 'bg-blue-500/25 border-blue-400/45 text-blue-100' };
  }
  if (normalized === 'XLSX' || normalized === 'CSV') {
    return { label: normalized, badgeCls: 'bg-emerald-500/25 border-emerald-400/45 text-emerald-100' };
  }
  return { label: normalized, badgeCls: 'bg-white/15 border-white/25 text-white' };
}

export const ChatMediaBubble: React.FC<ChatMediaBubbleProps> = ({
  attachments,
  appMode = 'consumer',
  onRemoveLocalMessage,
  onRetryAttachment,
}) => {
  const [lightboxAtt, setLightboxAtt] = useState<ChatMediaAttachment | null>(null);

  const images = attachments.filter((a) => a.kind === 'image');
  const others = attachments.filter((a) => a.kind !== 'image');

  return (
    <div className="space-y-2 mb-1.5">
      {/* Photo Previews */}
      {images.length > 0 && (
        <div
          className={`grid gap-1.5 ${
            images.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
          }`}
        >
          {images.map((att) => {
            const mediaUrl = att.remoteUrl || att.localObjectUrl;
            return (
              <div
                key={att.id}
                className="group relative rounded-[12px] overflow-hidden border border-white/12 bg-black/30"
              >
                {mediaUrl ? (
                  <button
                    type="button"
                    onClick={() => setLightboxAtt(att)}
                    className="block w-full text-left relative focus:outline-none"
                    aria-label={`Preview ${att.name}`}
                  >
                    <img
                      src={mediaUrl}
                      alt={att.name}
                      className={`w-full object-cover ${
                        images.length === 1 ? 'max-h-64' : 'h-32'
                      }`}
                    />
                    <span className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60 text-white opacity-85 group-hover:opacity-100 transition-opacity">
                      <Maximize2 className="w-3.5 h-3.5" />
                    </span>
                  </button>
                ) : (
                  <div className="p-4 text-xs text-white/70">Image preview unavailable</div>
                )}

                <div className="px-2.5 py-1.5 bg-black/55 backdrop-blur-xs flex items-center justify-between gap-2 text-[11px] text-white/90">
                  <span className="truncate">{att.name}</span>
                  <span className="shrink-0 text-white/65 tabular-nums">{formatFileSize(att.sizeBytes)}</span>
                </div>
                <AttachmentStatusFooter
                  attachment={att}
                  onRetry={onRetryAttachment ? () => onRetryAttachment(att.id) : undefined}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Video, Audio, Voice & Document Attachments */}
      {others.map((att) => {
        const mediaUrl = att.remoteUrl || att.localObjectUrl;

        if (att.kind === 'video') {
          return (
            <div
              key={att.id}
              className="rounded-[12px] overflow-hidden border border-white/12 bg-black/35"
            >
              {mediaUrl ? (
                <video
                  src={mediaUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full max-h-64 bg-black"
                />
              ) : (
                <div className="p-4 text-xs text-white/70 flex items-center gap-2">
                  <Film className="w-4 h-4" />
                  <span>Video preview unavailable</span>
                </div>
              )}
              <div className="px-2.5 py-1.5 bg-black/55 backdrop-blur-xs flex items-center justify-between gap-2 text-[11px] text-white/90">
                <span className="truncate flex items-center gap-1.5">
                  <Film className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <span className="truncate">{att.name}</span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-white/65 tabular-nums">{formatFileSize(att.sizeBytes)}</span>
                  {mediaUrl && (
                    <button
                      type="button"
                      onClick={() => setLightboxAtt(att)}
                      aria-label={`Expand ${att.name}`}
                      className="p-1 rounded-md hover:bg-white/15 text-white/80"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <AttachmentStatusFooter
                attachment={att}
                onRetry={onRetryAttachment ? () => onRetryAttachment(att.id) : undefined}
              />
            </div>
          );
        }

        if (att.kind === 'voice' || att.kind === 'audio') {
          return (
            <div key={att.id} className="space-y-1">
              <ChatAudioPlayer
                src={mediaUrl}
                title={att.kind === 'voice' ? 'Voice Note' : att.name}
                durationSec={att.durationSec}
                isVoiceNote={att.kind === 'voice'}
                appMode={appMode}
              />
              <AttachmentStatusFooter
                attachment={att}
                onRetry={onRetryAttachment ? () => onRetryAttachment(att.id) : undefined}
              />
            </div>
          );
        }

        // Document Card (PDF, DOCX, XLSX, CSV)
        const docStyle = getDocumentBadgeStyle(att.extension);
        const isSpreadsheet = att.extension === 'xlsx' || att.extension === 'csv';
        return (
          <div
            key={att.id}
            className="rounded-[12px] border border-white/12 bg-black/25 px-3 py-2.5 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl border flex flex-col items-center justify-center shrink-0 font-extrabold text-[9px] ${docStyle.badgeCls}`}
                >
                  {isSpreadsheet ? (
                    <FileSpreadsheet className="w-4 h-4 mb-0.5" />
                  ) : (
                    <FileText className="w-4 h-4 mb-0.5" />
                  )}
                  <span>{docStyle.label}</span>
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{att.name}</p>
                  <p className="text-[11px] text-white/65">{formatFileSize(att.sizeBytes)}</p>
                </div>
              </div>

              {mediaUrl && (
                <div className="flex items-center gap-1 shrink-0">
                  <a
                    href={mediaUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open ${att.name}`}
                    className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
                    title="Open local preview"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <a
                    href={mediaUrl}
                    download={att.name}
                    aria-label={`Download ${att.name}`}
                    className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
                    title="Save file"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
            </div>

            <AttachmentStatusFooter
              attachment={att}
              onRetry={onRetryAttachment ? () => onRetryAttachment(att.id) : undefined}
            />
          </div>
        );
      })}

      {/* Remove Local Session Message Action */}
      {onRemoveLocalMessage && (
        <div className="flex justify-end pt-0.5">
          <button
            type="button"
            onClick={onRemoveLocalMessage}
            className="inline-flex items-center gap-1 text-[10px] text-white/70 hover:text-red-200 transition-colors"
          >
            <Trash2 className="w-3 h-3" />
            <span>Remove local preview</span>
          </button>
        </div>
      )}

      {/* Fullscreen Lightbox Modal for Photos & Videos */}
      {lightboxAtt && (lightboxAtt.remoteUrl || lightboxAtt.localObjectUrl) && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/90 backdrop-blur-md flex flex-col items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Media preview: ${lightboxAtt.name}`}
          onClick={() => setLightboxAtt(null)}
        >
          <div
            className="w-full max-w-3xl flex items-center justify-between gap-3 mb-3 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">{lightboxAtt.name}</p>
              <p className="text-xs text-white/65">{formatFileSize(lightboxAtt.sizeBytes)}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={lightboxAtt.remoteUrl || lightboxAtt.localObjectUrl}
                download={lightboxAtt.name}
                className="px-3 py-1.5 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </a>
              <button
                type="button"
                onClick={() => setLightboxAtt(null)}
                aria-label="Close media preview"
                className="p-2 rounded-xl bg-white/12 hover:bg-white/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div
            className="max-w-4xl max-h-[82vh] flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxAtt.kind === 'video' ? (
              <video
                src={lightboxAtt.remoteUrl || lightboxAtt.localObjectUrl}
                controls
                autoPlay
                playsInline
                className="max-h-[80vh] max-w-full rounded-2xl border border-white/15 bg-black"
              />
            ) : (
              <img
                src={lightboxAtt.remoteUrl || lightboxAtt.localObjectUrl}
                alt={lightboxAtt.name}
                className="max-h-[80vh] max-w-full rounded-2xl border border-white/15 object-contain"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const AttachmentStatusFooter: React.FC<{
  attachment: ChatMediaAttachment;
  onRetry?: () => void;
}> = ({ attachment, onRetry }) => {
  if (attachment.deliveryStatus === 'uploading') {
    const pct = Math.max(0, Math.min(100, attachment.uploadProgress ?? 0));
    return (
      <div className="px-2.5 py-1.5 bg-black/35 border-t border-white/10 space-y-1">
        <div className="flex items-center justify-between text-[10px] text-sky-200 font-semibold">
          <span>Preparing upload...</span>
          <span className="tabular-nums">{pct}%</span>
        </div>
        <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
          <div
            className="h-full rounded-full bg-sky-400 transition-all duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    );
  }

  if (attachment.deliveryStatus === 'local_only' || attachment.deliveryStatus === 'error') {
    const isErr = attachment.deliveryStatus === 'error';
    return (
      <div
        className={`px-2.5 py-1.5 border-t flex items-start justify-between gap-2 text-[10px] ${
          isErr
            ? 'bg-red-500/20 border-red-400/35 text-red-100'
            : 'bg-amber-500/15 border-amber-300/30 text-amber-100'
        }`}
      >
        <div className="flex items-start gap-1.5 min-w-0">
          {isErr ? (
            <AlertCircle className="w-3.5 h-3.5 text-red-300 shrink-0 mt-0.5" />
          ) : (
            <HardDrive className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
          )}
          <span className="leading-snug">
            {attachment.errorMessage ||
              'Local preview only — not sent to recipient until cloud storage is enabled.'}
          </span>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            aria-label="Retry attachment upload"
            className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/15 hover:bg-white/25 text-white font-semibold"
          >
            <RefreshCw className="w-2.5 h-2.5" />
            <span>Retry</span>
          </button>
        )}
      </div>
    );
  }

  return null;
};
