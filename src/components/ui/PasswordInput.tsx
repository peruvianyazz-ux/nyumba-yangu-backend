import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
type PasswordInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>;
/** Password field with an accessible, keyboard-operable visibility toggle. */
export function PasswordInput({ className = '', disabled, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative w-full min-w-0">
      <input {...props} type={visible ? 'text' : 'password'} disabled={disabled} className={`w-full ${className} pr-12`.trim()} />
      <button type="button" disabled={disabled} onClick={() => setVisible((current) => !current)}
        aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible}
        title={visible ? 'Hide password' : 'Show password'}
        className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-11 w-11 items-center justify-center rounded-lg text-current opacity-70 transition-opacity hover:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 disabled:cursor-not-allowed">
        {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  );
}
