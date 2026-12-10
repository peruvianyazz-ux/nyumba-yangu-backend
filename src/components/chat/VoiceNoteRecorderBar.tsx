import React, { useEffect, useRef, useState } from 'react';
import { Mic, RotateCcw, Send, Square, Trash2 } from 'lucide-react';
import { formatMediaDuration, pickSupportedVoiceMimeType } from '../../lib/chatMedia.ts';
import { ChatAudioPlayer } from './ChatAudioPlayer.tsx';

export interface RecordedVoiceNote {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  objectUrl: string;
}

interface VoiceNoteRecorderBarProps {
  appMode?: 'consumer' | 'business';
  disabled?: boolean;
  onCancel: () => void;
  onError: (message: string) => void;
  onSendVoiceNote: (note: RecordedVoiceNote) => Promise<void> | void;
}

const DEFAULT_BARS = [28, 48, 72, 40, 84, 56, 36, 68, 88, 52, 42, 74, 62, 34, 78, 46];

export const VoiceNoteRecorderBar: React.FC<VoiceNoteRecorderBarProps> = ({
  appMode = 'consumer',
  disabled = false,
  onCancel,
  onError,
  onSendVoiceNote,
}) => {
  const [phase, setPhase] = useState<'initializing' | 'recording' | 'preview'>('initializing');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [meterBars, setMeterBars] = useState<number[]>(DEFAULT_BARS);
  const [recorded, setRecorded] = useState<RecordedVoiceNote | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const startTimeRef = useRef<number>(0);
  const cancelledRef = useRef(false);
  const previewUrlRef = useRef<string | null>(null);

  const cleanupCaptureResources = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
  };

  const revokePreviewUrl = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  };

  const startRecording = async () => {
    cleanupCaptureResources();
    revokePreviewUrl();
    setRecorded(null);
    setElapsedSec(0);
    setPhase('initializing');
    cancelledRef.current = false;

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      onError('Voice recording is not supported on this browser or insecure context.');
      onCancel();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (cancelledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const mimeType = pickSupportedVoiceMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      startTimeRef.current = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const finalDuration = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
        const resolvedMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: resolvedMime });
        cleanupCaptureResources();
        if (cancelledRef.current) {
          chunksRef.current = [];
          return;
        }
        if (blob.size <= 0) {
          onError('Voice recording was empty. Please hold and speak before releasing.');
          onCancel();
          return;
        }
        const objectUrl = URL.createObjectURL(blob);
        previewUrlRef.current = objectUrl;
        setRecorded({
          blob,
          mimeType: resolvedMime,
          durationSec: finalDuration,
          objectUrl,
        });
        setElapsedSec(finalDuration);
        setPhase('preview');
      };

      recorder.onerror = () => {
        cleanupCaptureResources();
        onError('Microphone recording encountered an error.');
        onCancel();
      };

      recorder.start(200);
      setPhase('recording');

      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.max(0, Math.floor((Date.now() - startTimeRef.current) / 1000)));
      }, 250);

      // Optional live waveform meter using Web Audio API
      if (typeof window.AudioContext === 'function') {
        try {
          const ctx = new window.AudioContext();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const sample = () => {
            if (cancelledRef.current || !recorderRef.current) return;
            analyser.getByteFrequencyData(data);
            const bars: number[] = [];
            for (let i = 0; i < 16; i += 1) {
              const v = data[i % data.length] || 0;
              bars.push(Math.max(18, Math.min(100, Math.round((v / 255) * 100))));
            }
            setMeterBars(bars);
            rafRef.current = window.requestAnimationFrame(sample);
          };
          rafRef.current = window.requestAnimationFrame(sample);
        } catch {
          // Graceful fallback to static bars
        }
      }
    } catch (err) {
      cleanupCaptureResources();
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Enable microphone access in browser settings to record voice notes.'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? 'No microphone was detected on this device.'
            : 'Could not start microphone recording.';
      onError(msg);
      onCancel();
    }
  };

  useEffect(() => {
    void startRecording();
    return () => {
      cancelledRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      cleanupCaptureResources();
      revokePreviewUrl();
    };
    // Run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStopToPreview = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleDiscard = () => {
    cancelledRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    cleanupCaptureResources();
    revokePreviewUrl();
    onCancel();
  };

  const handleSend = async () => {
    if (!recorded || submitting || disabled) return;
    setSubmitting(true);
    try {
      // Hand off ownership of previewUrlRef to the parent staging/message state so we do NOT revoke it here
      previewUrlRef.current = null;
      await onSendVoiceNote(recorded);
    } finally {
      setSubmitting(false);
    }
  };

  const sendBg =
    appMode === 'business'
      ? 'linear-gradient(135deg, #22c55e 0%, #059669 100%)'
      : 'linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)';

  if (phase === 'preview' && recorded) {
    return (
      <div className="rounded-2xl border border-white/20 bg-slate-950/55 backdrop-blur-md p-2.5 sm:p-3 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="flex-1 min-w-0">
            <ChatAudioPlayer
              src={recorded.objectUrl}
              title="Voice note preview"
              durationSec={recorded.durationSec}
              isVoiceNote
              appMode={appMode}
              compact
            />
          </div>
          <div className="flex items-center justify-end gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleDiscard}
              aria-label="Discard voice note"
              title="Discard voice note"
              className="min-h-[38px] px-3 rounded-full border border-red-400/35 bg-red-500/15 hover:bg-red-500/25 text-red-100 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
            <button
              type="button"
              onClick={() => void startRecording()}
              aria-label="Re-record voice note"
              title="Re-record"
              className="min-h-[38px] px-3 rounded-full border border-white/20 bg-white/10 hover:bg-white/18 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Re-record</span>
            </button>
            <button
              type="button"
              onClick={handleSend}
              disabled={submitting || disabled}
              aria-label="Send voice note"
              className="min-h-[38px] px-4 rounded-full text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-45 transition-all"
              style={{ background: sendBg }}
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Preparing...' : 'Send'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-full border border-red-400/35 bg-slate-950/70 backdrop-blur-md px-3 py-1.5 flex items-center gap-2.5 shadow-lg">
      <button
        type="button"
        onClick={handleDiscard}
        aria-label="Cancel voice recording"
        title="Cancel recording"
        className="w-9 h-9 rounded-full bg-red-500/20 hover:bg-red-500/35 border border-red-400/35 text-red-200 flex items-center justify-center shrink-0 transition-colors"
      >
        <Trash2 className="w-4 h-4" />
      </button>

      <div className="flex items-center gap-2 shrink-0">
        <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />
        <Mic className="w-4 h-4 text-red-300" />
        <span className="text-xs sm:text-sm font-bold text-white tabular-nums min-w-[40px]">
          {phase === 'initializing' ? 'Mic...' : formatMediaDuration(elapsedSec)}
        </span>
      </div>

      {/* Live Waveform Meter */}
      <div className="flex-1 flex items-center justify-center gap-1 h-7 overflow-hidden px-1" aria-hidden="true">
        {meterBars.map((height, idx) => (
          <span
            key={idx}
            className="w-1 rounded-full bg-red-300/80 transition-all duration-150"
            style={{ height: `${Math.max(20, height)}%` }}
          />
        ))}
      </div>

      <button
        type="button"
        onClick={handleStopToPreview}
        disabled={phase !== 'recording'}
        aria-label="Stop recording and preview"
        className="min-h-[38px] px-3.5 rounded-full bg-white text-slate-950 hover:bg-slate-100 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-45 transition-colors"
      >
        <Square className="w-3 h-3 fill-current" />
        <span>Preview</span>
      </button>
    </div>
  );
};
