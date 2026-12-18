import React, { useEffect, useId, useRef, useState } from 'react';
import { scrollToTarget } from '../../lib/scrollToTarget';

export interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  hint: string;
  shortcut?: string;
  scrollTo?: string | React.RefObject<HTMLElement | null>;
  onScrollTo?: (targetId: string) => void;
}

export function ActionButton({
  hint,
  shortcut,
  scrollTo,
  onScrollTo,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  onTouchStart,
  onTouchEnd,
  className = '',
  children,
  ...rest
}: ActionButtonProps) {
  const [showHint, setShowHint] = useState(false);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintId = useId();

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, []);

  const triggerScrollAndHighlight = () => {
    if (!scrollTo) return;
    if (typeof scrollTo === 'string') {
      (onScrollTo ?? scrollToTarget)(scrollTo);
      const el = typeof document !== 'undefined' ? document.getElementById(scrollTo) : null;
      if (el) {
        el.setAttribute('data-maze-highlight', 'true');
        setTimeout(() => {
          el.removeAttribute('data-maze-highlight');
        }, 600);
      }
    } else if (scrollTo.current) {
      const el = scrollTo.current;
      if (el.id) {
        (onScrollTo ?? scrollToTarget)(el.id);
      } else if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
      if (typeof el.focus === 'function') {
        el.focus({ preventScroll: true });
      }
      el.setAttribute('data-maze-highlight', 'true');
      setTimeout(() => {
        el.removeAttribute('data-maze-highlight');
      }, 600);
    }
  };

  const handleClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (onClick) {
      await onClick(e);
    }
    if (!e.defaultPrevented) {
      triggerScrollAndHighlight();
    }
  };

  return (
    <span className="relative inline-flex items-center">
      <button
        {...rest}
        aria-describedby={showHint ? hintId : rest['aria-describedby']}
        onClick={handleClick}
        onMouseEnter={(e) => {
          if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = setTimeout(() => setShowHint(true), 150);
          onMouseEnter?.(e);
        }}
        onMouseLeave={(e) => {
          if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
          setShowHint(false);
          onMouseLeave?.(e);
        }}
        onFocus={(e) => {
          setShowHint(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setShowHint(false);
          onBlur?.(e);
        }}
        onTouchStart={(e) => {
          if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = setTimeout(() => setShowHint(true), 450);
          onTouchStart?.(e);
        }}
        onTouchEnd={(e) => {
          if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
          setShowHint(false);
          onTouchEnd?.(e);
        }}
        className={className}
      >
        {children}
        {shortcut && (
          <kbd className="ml-1.5 hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono rounded border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] text-[var(--maze-text-muted)]">
            {shortcut}
          </kbd>
        )}
      </button>
      {showHint && (
        <span
          id={hintId}
          role="tooltip"
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-full mb-1.5 z-50 w-max max-w-[240px] rounded-[var(--maze-radius-tile)] border border-[var(--maze-border)] bg-[var(--maze-text)] px-2.5 py-1.5 text-xs text-[var(--maze-surface)] shadow-sm"
        >
          {hint}
        </span>
      )}
    </span>
  );
}
