import React, { useRef } from 'react';
export function normalizeVerificationCode(value: string): string {
  return String(value ?? '').replace(/\D+/g, '').slice(0, 6);
}
interface VerificationCodeInputProps {
  value: string; onChange: (value: string) => void; label: string;
  disabled?: boolean; autoFocus?: boolean; inputClassName?: string;
}
/** Six individually focusable code cells with paste, OTP autofill and keyboard navigation. */
export function VerificationCodeInput({ value, onChange, label, disabled = false, autoFocus = false, inputClassName = '' }: VerificationCodeInputProps) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const code = normalizeVerificationCode(value);
  const focusAt = (index: number) => refs.current[Math.max(0, Math.min(5, index))]?.focus();
  const handleChange = (index: number, raw: string) => {
    const digits = normalizeVerificationCode(raw);
    if (digits.length > 1) { onChange(digits); focusAt(Math.min(digits.length, 5)); return; }
    if (!digits) { onChange(code.slice(0, index) + code.slice(index + 1)); if (index > 0) focusAt(index - 1); return; }
    onChange(code.slice(0, index) + digits + code.slice(index + 1));
    if (index < 5) focusAt(index + 1);
  };
  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = normalizeVerificationCode(event.clipboardData.getData('text'));
    if (!pasted) return;
    event.preventDefault(); onChange(pasted); focusAt(Math.min(pasted.length, 5));
  };
  return (
    <div role="group" aria-label={label} className="grid w-full max-w-[28rem] grid-cols-6 gap-1.5 sm:gap-2">
      {Array.from({ length: 6 }, (_, index) => (
        <input key={index} ref={(element) => { refs.current[index] = element; }}
          type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6}
          autoComplete={index === 0 ? 'one-time-code' : 'off'} autoFocus={autoFocus && index === 0}
          aria-label={`Digit ${index + 1} of 6`} value={code[index] ?? ''} disabled={disabled}
          onFocus={() => { if (index > code.length && code.length < 6) focusAt(code.length); }}
          onChange={(event) => handleChange(index, event.target.value)} onPaste={handlePaste}
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && !code[index] && index > 0) { event.preventDefault(); focusAt(index - 1); }
            else if (event.key === 'ArrowLeft' && index > 0) { event.preventDefault(); focusAt(index - 1); }
            else if (event.key === 'ArrowRight' && index < 5) { event.preventDefault(); focusAt(index + 1); }
          }}
          className={`h-12 min-w-0 w-full rounded-xl border text-center font-mono text-xl font-semibold tabular-nums transition-[border-color,box-shadow,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:h-14 sm:text-2xl ${inputClassName || 'border-[var(--maze-border)] bg-[var(--maze-surface)] text-[var(--maze-text)] focus-visible:ring-[var(--maze-accent)]'}`}
        />
      ))}
    </div>
  );
}
