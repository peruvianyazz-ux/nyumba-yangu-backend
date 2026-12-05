import React, { useEffect, useRef, useState } from 'react';
import { Camera, Keyboard, ScanBarcode, X } from 'lucide-react';
import { normalizeBarcode } from '../shared/canonicalProduct.ts';

interface BarcodeScannerModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  accent?: 'blue' | 'green';
  onClose: () => void;
  onDetected: (barcode: string) => void;
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => NativeBarcodeDetector;
  }
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  open,
  title = 'Scan Product Barcode',
  subtitle = 'Point your camera at a Kenyan EAN-13, UPC, or Code-128 barcode, or type the digits manually.',
  accent = 'blue',
  onClose,
  onDetected,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const detectedOnceRef = useRef(false);

  const [manualCode, setManualCode] = useState('');
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active' | 'unsupported' | 'denied'>('idle');
  const [err, setErr] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);

  const stopCamera = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setCameraState('idle');
      setErr('');
      detectedOnceRef.current = false;
      return;
    }

    let cancelled = false;
    detectedOnceRef.current = false;
    setErr('');

    async function startScanner() {
      const DetectorCtor = typeof window !== 'undefined' ? window.BarcodeDetector : undefined;
      const hasMedia =
        typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

      if (!DetectorCtor || !hasMedia) {
        setCameraState('unsupported');
        return;
      }

      setCameraState('starting');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraState('active');

        const detector = new DetectorCtor({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'],
        });

        let lastTick = 0;
        const scanFrame = async (ts: number) => {
          if (cancelled || detectedOnceRef.current) return;
          if (ts - lastTick >= 220 && videoRef.current && videoRef.current.readyState >= 2) {
            lastTick = ts;
            try {
              const hits = await detector.detect(videoRef.current);
              const raw = hits.find((h) => Boolean(h.rawValue))?.rawValue;
              if (raw) {
                const clean = normalizeBarcode(raw) || raw.trim();
                if (clean) {
                  detectedOnceRef.current = true;
                  stopCamera();
                  onDetected(clean);
                  return;
                }
              }
            } catch {
              // ignore transient frame decode error
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };
        rafRef.current = requestAnimationFrame(scanFrame);
      } catch {
        if (!cancelled) {
          setCameraState('denied');
        }
      }
    }

    void startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, onDetected, retryNonce]);

  if (!open) return null;

  const isGreen = accent === 'green';
  const primaryBtn = isGreen
    ? 'bg-[#2EAB48] hover:bg-[#248F3B] text-white'
    : 'bg-[#1F5FCF] hover:bg-[#194EB0] text-white';

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeBarcode(manualCode) || manualCode.trim();
    if (!cleaned || cleaned.length < 6) {
      setErr('Enter a valid barcode number (8–13 digits, e.g. 6161100120045).');
      return;
    }
    stopCamera();
    onDetected(cleaned);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-sm p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bento-glass w-full max-w-md overflow-hidden shadow-2xl border border-white/80">
        <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0 ${
                isGreen ? 'bg-[#2EAB48]' : 'bg-[#1F5FCF]'
              }`}
            >
              <ScanBarcode className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">{title}</h3>
              <p className="text-[11px] text-slate-600 truncate">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close barcode scanner"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {cameraState === 'active' || cameraState === 'starting' ? (
            <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 aspect-[16/10] flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <div className="pointer-events-none absolute inset-5 border-2 border-dashed border-amber-300/85 rounded-xl flex items-end justify-center pb-2">
                <span className="px-2.5 py-0.5 rounded-md bg-slate-950/75 text-[11px] font-semibold text-amber-200">
                  {cameraState === 'starting' ? 'Starting rear camera...' : 'Align barcode inside frame'}
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-amber-50/90 border border-amber-200/90 p-3.5 flex items-start gap-2.5 text-xs text-amber-950">
              <Camera className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0 space-y-2">
                <div>
                  <p className="font-semibold">
                    {cameraState === 'denied'
                      ? 'Camera permission needed'
                      : 'Live camera BarcodeDetector unavailable on this browser'}
                  </p>
                  <p className="text-[11px] text-amber-900/90 mt-0.5">
                    Tap &ldquo;Allow Camera&rdquo; below (or allow camera in browser settings), pair a Bluetooth/USB barcode scanner, or enter the 8–13 digit barcode manually.
                  </p>
                </div>
                {typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && (
                  <button
                    type="button"
                    onClick={() => setRetryNonce((n) => n + 1)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${primaryBtn}`}
                  >
                    Allow Camera Access
                  </button>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="space-y-2.5">
            <label className="block text-xs font-semibold text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <Keyboard className="w-3.5 h-3.5 text-slate-500" />
                Manual Barcode Entry (EAN-13 / UPC / SKU Code)
              </span>
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={manualCode}
                onChange={(e) => {
                  setManualCode(e.target.value);
                  setErr('');
                }}
                placeholder="e.g. 6161100120045"
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-[#1F5FCF] focus:outline-none"
              />
              <button
                type="submit"
                className={`px-4 py-2.5 rounded-xl text-xs font-bold shrink-0 min-h-[42px] transition-colors ${primaryBtn}`}
              >
                Lookup
              </button>
            </div>
            {err && <p className="text-xs text-red-600 font-medium">{err}</p>}
          </form>

          <div className="pt-1 flex items-center justify-between text-[11px] text-slate-500">
            <span>Works offline &amp; live · Zero data overhead</span>
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="font-semibold text-slate-600 hover:text-slate-900"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
