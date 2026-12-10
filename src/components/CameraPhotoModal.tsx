import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, RefreshCw, RotateCcw, Upload, X } from 'lucide-react';

interface CameraPhotoModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  defaultFacingMode?: 'environment' | 'user';
  onClose: () => void;
  onCapture: (file: File) => void | Promise<void>;
}

export const CameraPhotoModal: React.FC<CameraPhotoModalProps> = ({
  open,
  title = 'Take Photo',
  subtitle = 'Point your camera at the item or poster and tap Capture Photo.',
  defaultFacingMode = 'environment',
  onClose,
  onCapture,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>(defaultFacingMode);
  const [cameraState, setCameraState] = useState<
    'idle' | 'starting' | 'active' | 'unsupported' | 'denied'
  >('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore track cleanup error
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const clearPreview = useCallback(() => {
    setPreviewUrl((prev) => {
      if (prev && prev.startsWith('blob:')) {
        URL.revokeObjectURL(prev);
      }
      return null;
    });
    setCapturedFile(null);
  }, []);

  useEffect(() => {
    if (!open) {
      stopCamera();
      clearPreview();
      setCameraState('idle');
      setErrorMsg('');
      setSubmitting(false);
      return;
    }
    setFacingMode(defaultFacingMode);
  }, [open, defaultFacingMode, stopCamera, clearPreview]);

  useEffect(() => {
    if (!open || capturedFile) {
      if (capturedFile) stopCamera();
      return;
    }

    let cancelled = false;
    setErrorMsg('');

    async function startStream() {
      const hasMedia =
        typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
      if (!hasMedia) {
        setCameraState('unsupported');
        setErrorMsg('Live camera stream is unavailable here. Use Device Camera or Upload below.');
        return;
      }

      setCameraState('starting');
      stopCamera();
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1600 },
              height: { ideal: 1200 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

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
      } catch (err) {
        if (!cancelled) {
          setCameraState('denied');
          setErrorMsg(
            err instanceof Error && /permission|notallowed|denied/i.test(err.message)
              ? 'Camera permission was blocked. Allow camera access or use Device Camera / File Upload below.'
              : 'Could not open camera on this device. Use Device Camera or File Upload below.'
          );
        }
      }
    }

    void startStream();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, facingMode, retryNonce, capturedFile, stopCamera]);

  if (!open) return null;

  const handleCaptureFrame = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      setErrorMsg('Camera preview is still warming up. Please wait a second.');
      return;
    }
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setErrorMsg('Browser canvas capture is unavailable.');
      return;
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    if (facingMode === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
    );
    if (!blob) {
      setErrorMsg('Failed to capture frame from camera.');
      return;
    }
    const file = new File([blob], `photo_${Date.now()}.jpg`, { type: 'image/jpeg' });
    const url = URL.createObjectURL(blob);
    stopCamera();
    setCapturedFile(file);
    setPreviewUrl(url);
    setErrorMsg('');
  };

  const handleConfirmPhoto = async () => {
    if (!capturedFile || submitting) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await onCapture(capturedFile);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not attach captured photo.');
      setSubmitting(false);
    }
  };

  const handleFallbackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await onCapture(file);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not attach selected photo.');
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 truncate">
              <Camera className="w-4 h-4 text-[#0F5132] shrink-0" />
              <span className="truncate">{title}</span>
            </h3>
            <p className="text-[11px] text-slate-500 truncate mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera modal"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto">
          <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-[4/3] flex items-center justify-center border border-slate-200">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Captured preview"
                className="w-full h-full object-contain bg-slate-950"
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`w-full h-full object-cover ${
                    facingMode === 'user' ? 'scale-x-[-1]' : ''
                  } ${cameraState === 'active' ? 'opacity-100' : 'opacity-0'}`}
                />
                {cameraState === 'starting' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-200 text-xs">
                    <Camera className="w-7 h-7 animate-pulse text-emerald-400" />
                    <span>Starting camera...</span>
                  </div>
                )}
                {(cameraState === 'unsupported' || cameraState === 'denied') && (
                  <div className="absolute inset-0 p-5 flex flex-col items-center justify-center text-center gap-3 text-slate-200">
                    <Camera className="w-8 h-8 text-amber-400" />
                    <p className="text-xs leading-relaxed max-w-xs">{errorMsg}</p>
                  </div>
                )}
              </>
            )}
          </div>

          {errorMsg && cameraState === 'active' && (
            <p className="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {errorMsg}
            </p>
          )}

          <input
            ref={fallbackInputRef}
            type="file"
            accept="image/*"
            capture={facingMode}
            onChange={(e) => void handleFallbackFile(e)}
            className="hidden"
          />

          {previewUrl ? (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  clearPreview();
                  setRetryNonce((n) => n + 1);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 min-h-[40px]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retake
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmPhoto()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold min-h-[40px] disabled:opacity-60"
              >
                <Check className="w-4 h-4" />
                {submitting ? 'Attaching...' : 'Use This Photo'}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {cameraState === 'active' ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 min-h-[40px]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Flip Camera
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCaptureFrame()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold min-h-[40px]"
                  >
                    <Camera className="w-4 h-4" />
                    Capture Photo
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setRetryNonce((n) => n + 1)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 min-h-[40px]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Camera
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => fallbackInputRef.current?.click()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold min-h-[40px]"
                  >
                    <Upload className="w-4 h-4" />
                    Open Device Camera / Upload
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
