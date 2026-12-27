import React, { useEffect, useRef } from 'react';

export function normalizeVerificationCode(value: string): string {
  return String(value ?? '').replace(/\D+/g, '').slice(0, 6);
}

interface VerificationCodeInputProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  autoFocus?: boolean;
  inputClassName?: string;
  invalid?: boolean;
}

/** Six individually focusable code cells with paste, native OTP autofill and keyboard navigation. */
export function VerificationCodeInput({
  value,
  onChange,
  label,
  disabled = false,
  autoFocus = false,
  inputClassName = '',
  invalid = false,
}: VerificationCodeInputProps) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const code = normalizeVerificationCode(value);
  const previousCode = useRef(code);
  const pendingFocusIndex = useRef<number | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);

  const focusAt = (index: number) => {
    refs.current[Math.max(0, Math.min(5, index))]?.focus();
  };

  useEffect(() => {
    for (let i = 0; i < 6; i += 1) {
      if (code[i] && code[i] !== previousCode.current[i]) {
        refs.current[i]?.animate(
          [{ transform: 'scale(1)' }, { transform: 'scale(1.09)' }, { transform: 'scale(1)' }],
          { duration: 210, easing: 'cubic-bezier(.2,.8,.2,1)' }
        );
      }
    }
    previousCode.current = code;

    // Focus only after React has committed the updated value. Focusing synchronously
    // inside onChange observes the previous code length and can bounce after digit two.
    if (pendingFocusIndex.current !== null) {
      const nextIndex = pendingFocusIndex.current;
      pendingFocusIndex.current = null;
      focusAt(nextIndex);
    }
  }, [code]);

  useEffect(() => {
    if (!invalid || !groupRef.current) return;
    groupRef.current.animate(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(0)' }],
      { duration: 360, easing: 'ease-in-out' }
    );
  }, [invalid]);

  const handleChange = (index: number, raw: string) => {
    const digits = normalizeVerificationCode(raw);
    if (digits.length > 1) {
      pendingFocusIndex.current = Math.min(digits.length, 5);
      onChange(digits);
      return;
    }
    if (!digits) {
      pendingFocusIndex.current = index > 0 ? index - 1 : 0;
      onChange(code.slice(0, index) + code.slice(index + 1));
      return;
    }
    pendingFocusIndex.current = Math.min(index + 1, 5);
    onChange(code.slice(0, index) + digits + code.slice(index + 1));
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = normalizeVerificationCode(event.clipboardData.getData('text'));
    if (!pasted) return;
    event.preventDefault();
    pendingFocusIndex.current = Math.min(pasted.length, 5);
    onChange(pasted);
  };

  return (
    <div ref={groupRef} role="group" aria-label={label} aria-invalid={invalid || undefined} className="grid w-full max-w-[28rem] grid-cols-6 gap-1.5 sm:gap-2">
      {Array.from({ length: 6 }, (_, index) => (
        <input
          key={index}
          ref={(element) => { refs.current[index] = element; }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={index === 0 ? 6 : 1}
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          autoFocus={autoFocus && index === 0}
          aria-label={`Digit ${index + 1} of 6`}
          value={code[index] ?? ''}
          disabled={disabled}
          onChange={(event) => handleChange(index, event.target.value)}
          onPaste={handlePaste}
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && !code[index] && index > 0) {
              event.preventDefault();
              focusAt(index - 1);
            } else if (event.key === 'ArrowLeft' && index > 0) {
              event.preventDefault();
              focusAt(index - 1);
            } else if (event.key === 'ArrowRight' && index < 5) {
              event.preventDefault();
              focusAt(index + 1);
            }
          }}
          className={`h-12 min-w-0 w-full rounded-xl border border-transparent text-center font-mono text-xl font-semibold tabular-nums outline-none focus:outline-none focus:ring-0 focus-visible:ring-0 focus:border-transparent disabled:cursor-not-allowed disabled:opacity-60 sm:h-14 sm:text-2xl ${invalid ? 'bg-red-500/15 text-red-100' : (inputClassName || 'bg-[var(--maze-surface)] text-[var(--maze-text)]')}`}
        />
      ))}
    </div>
  );
}
