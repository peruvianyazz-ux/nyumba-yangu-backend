import { useEffect, useRef } from 'react';

export interface HardwareScanBufferState {
  buffer: string;
  lastKeyTime: number;
}

export interface EvaluateHardwareKeyInput {
  state: HardwareScanBufferState;
  key: string;
  now: number;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isEditableTarget?: boolean;
  isDedicatedScanInput?: boolean;
  dedicatedInputValue?: string;
  maxCharIntervalMs?: number;
  minLength?: number;
}

export interface EvaluateHardwareKeyResult {
  nextState: HardwareScanBufferState;
  scannedBarcode: string | null;
  preventDefault: boolean;
}

const VALID_BARCODE_CHAR = /^[a-zA-Z0-9\-_]$/;

export function sanitizeScannedBarcode(raw: string): string {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, '')
    .trim();
}

/**
 * Pure state machine evaluating whether incoming keystrokes represent an
 * external USB / Bluetooth HID keyboard-wedge barcode scan (< 45 ms per char + Enter)
 * or normal human typing (> 50 ms between keys, which gets ignored in inputs).
 */
export function evaluateHardwareBarcodeKey(
  input: EvaluateHardwareKeyInput
): EvaluateHardwareKeyResult {
  const maxCharIntervalMs = input.maxCharIntervalMs ?? 45;
  const minLength = input.minLength ?? 6;
  const {
    state,
    key,
    now,
    repeat = false,
    ctrlKey = false,
    metaKey = false,
    altKey = false,
    isEditableTarget = false,
    isDedicatedScanInput = false,
    dedicatedInputValue = '',
  } = input;

  if (repeat || ctrlKey || metaKey || altKey) {
    return { nextState: state, scannedBarcode: null, preventDefault: false };
  }

  // Dedicated "Scan Barcode" input field: pressing Enter immediately dispatches lookup
  if (isDedicatedScanInput) {
    if (key === 'Enter') {
      const cleaned = sanitizeScannedBarcode(dedicatedInputValue);
      if (cleaned.length >= minLength) {
        return {
          nextState: { buffer: '', lastKeyTime: 0 },
          scannedBarcode: cleaned,
          preventDefault: true,
        };
      }
      return {
        nextState: { buffer: '', lastKeyTime: 0 },
        scannedBarcode: null,
        preventDefault: false,
      };
    }
    return { nextState: state, scannedBarcode: null, preventDefault: false };
  }

  if (key === 'Enter') {
    const deltaSinceLast = state.lastKeyTime > 0 ? now - state.lastKeyTime : Infinity;
    const candidate = sanitizeScannedBarcode(state.buffer);
    if (candidate.length >= minLength && deltaSinceLast <= maxCharIntervalMs * 2.5) {
      return {
        nextState: { buffer: '', lastKeyTime: 0 },
        scannedBarcode: candidate,
        preventDefault: true,
      };
    }
    return {
      nextState: { buffer: '', lastKeyTime: 0 },
      scannedBarcode: null,
      preventDefault: false,
    };
  }

  if (key.length === 1 && VALID_BARCODE_CHAR.test(key)) {
    const delta = state.lastKeyTime > 0 ? now - state.lastKeyTime : Infinity;
    const nextBuffer =
      state.buffer.length === 0 || delta <= maxCharIntervalMs
        ? `${state.buffer}${key}`
        : key;

    // Ignore normal slow human typing inside unrelated editable fields (> maxCharIntervalMs)
    if (isEditableTarget && state.buffer.length > 0 && delta > maxCharIntervalMs) {
      return {
        nextState: { buffer: key, lastKeyTime: now },
        scannedBarcode: null,
        preventDefault: false,
      };
    }

    return {
      nextState: { buffer: nextBuffer, lastKeyTime: now },
      scannedBarcode: null,
      preventDefault: false,
    };
  }

  // Non-barcode control keys (Shift/CapsLock/etc.) keep buffer alive if Shift precedes uppercase char
  if (key === 'Shift' || key === 'Unidentified') {
    return { nextState: state, scannedBarcode: null, preventDefault: false };
  }

  return {
    nextState: { buffer: '', lastKeyTime: 0 },
    scannedBarcode: null,
    preventDefault: false,
  };
}

let sharedAudioCtx: AudioContext | null = null;

/**
 * Plays a crisp 880 Hz / 60 ms POS confirmation beep using the browser Web Audio API
 * with zero external audio assets.
 */
export function playPosScanBeep(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const now = ctx.currentTime;
    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, now);

    gainNode.gain.setValueAtTime(0.001, now);
    gainNode.gain.exponentialRampToValueAtTime(0.14, now + 0.008);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);

    oscillator.start(now);
    oscillator.stop(now + 0.065);
  } catch {
    // Audio playback unavailable in headless or muted browsers
  }
}

export interface UseHardwareBarcodeScannerOptions {
  enabled: boolean;
  onScan: (barcode: string, meta: { source: 'hid_wedge' | 'focused_input'; targetRowId?: string }) => void;
  maxCharIntervalMs?: number;
  minLength?: number;
}

/**
 * Global keyboard-wedge listener for external USB & Bluetooth handheld barcode scanners.
 * Safe against normal human typing (> 50ms/char) inside inputs while allowing focused
 * "Scan Barcode" fields (marked with data-barcode-scan-input) to submit immediately on Enter.
 */
export function useHardwareBarcodeScanner({
  enabled,
  onScan,
  maxCharIntervalMs = 45,
  minLength = 6,
}: UseHardwareBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const stateRef = useRef<HardwareScanBufferState>({ buffer: '', lastKeyTime: 0 });
  const recentDispatchRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      stateRef.current = { buffer: '', lastKeyTime: 0 };
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || '';
      const isEditable = Boolean(
        target &&
          (tag === 'INPUT' ||
            tag === 'TEXTAREA' ||
            tag === 'SELECT' ||
            target.isContentEditable)
      );
      const scanMode = target?.dataset?.barcodeScanInput;
      // "pos" input handles its own form submit (to preserve short SKU-001 typing), unless an HID rapid burst arrives
      const isDedicatedSkuInput = scanMode === 'sku';
      const isDedicatedPosInput = scanMode === 'pos';
      const dedicatedInputValue =
        target && 'value' in target ? String((target as HTMLInputElement).value || '') : '';

      // If focused in POS input and typing/scanning manually, let form onSubmit handle Enter when slow typing;
      // only intercept directly for dedicated SKU inputs OR rapid HID bursts.
      const now = performance.now ? performance.now() : Date.now();
      const result = evaluateHardwareBarcodeKey({
        state: stateRef.current,
        key: e.key,
        now,
        repeat: e.repeat,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        isEditableTarget: isEditable,
        isDedicatedScanInput: isDedicatedSkuInput,
        dedicatedInputValue,
        maxCharIntervalMs,
        minLength,
      });

      stateRef.current = result.nextState;

      if (result.scannedBarcode) {
        if (result.preventDefault) {
          e.preventDefault();
          e.stopPropagation();
        }
        // Avoid double-triggering if form submit + keydown overlap within 150ms for the exact same code
        const wallNow = Date.now();
        if (
          recentDispatchRef.current.code === result.scannedBarcode &&
          wallNow - recentDispatchRef.current.at < 150
        ) {
          return;
        }
        recentDispatchRef.current = { code: result.scannedBarcode, at: wallNow };

        // If a rapid HID scan happened while focused inside POS input, clear the input cleanly
        if (isDedicatedPosInput && target && 'value' in target) {
          (target as HTMLInputElement).value = '';
        }

        const targetRowId = target?.dataset?.barcodeRowId;
        playPosScanBeep();
        onScanRef.current(result.scannedBarcode, {
          source: isDedicatedSkuInput ? 'focused_input' : 'hid_wedge',
          targetRowId,
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [enabled, maxCharIntervalMs, minLength]);
}
