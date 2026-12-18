import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  isPointerFineEnvironment,
  isSearchKeyboardShortcut,
  registerSearchWidget,
  getRegisteredSearchWidgets,
  selectActiveSearchWidget,
  resolveRestoreFocusTarget,
  type SearchWidgetRegistryEntry,
} from '../../lib/searchWidget.ts';

export interface SearchWidgetProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  ariaLabel?: string;
  variant?: 'storefront' | 'merchant';
  mode?: 'inline' | 'popover';
  popoverAlign?: 'left' | 'right';
  compactTrigger?: boolean;
  inputType?: 'text' | 'search';
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  enterKeyHint?: React.HTMLAttributes<HTMLInputElement>['enterKeyHint'];
  autoComplete?: string;
  spellCheck?: boolean;
  onSubmit?: () => void;
  onClear?: () => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  enableCtrlK?: boolean;
  prioritizeCtrlK?: boolean;
  shortcutPriority?: number;
  shortcutEnabled?: boolean;
  clearButtonLabel?: string;
  className?: string;
  triggerClassName?: string;
  expandedClassName?: string;
  inputClassName?: string;
  trailingAction?: React.ReactNode;
}

export const SearchWidget: React.FC<SearchWidgetProps> = ({
  value,
  onChange,
  placeholder = 'Search...',
  label = 'Search',
  ariaLabel,
  variant = 'storefront',
  mode = 'inline',
  popoverAlign = 'right',
  compactTrigger = false,
  inputType = 'text',
  inputMode = 'search',
  enterKeyHint = 'search',
  autoComplete = 'off',
  spellCheck = false,
  onSubmit,
  onClear,
  onKeyDown,
  onFocus,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  enableCtrlK = true,
  prioritizeCtrlK = false,
  shortcutPriority = 0,
  shortcutEnabled = true,
  clearButtonLabel = 'Clear search',
  className = '',
  triggerClassName = '',
  expandedClassName = '',
  inputClassName = '',
  trailingAction,
}) => {
  const widgetId = useId();
  const panelId = `${widgetId}-panel`;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const restorePendingRef = useRef(false);

  const [isPointerFine, setIsPointerFine] = useState<boolean>(() => isPointerFineEnvironment());
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties | undefined>(undefined);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    setIsPointerFine(mq.matches);
    const onChangeMedia = (ev: MediaQueryListEvent) => setIsPointerFine(ev.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChangeMedia);
      return () => mq.removeEventListener('change', onChangeMedia);
    }
    return undefined;
  }, []);

  const setOpenState = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange]
  );

  const openWidget = useCallback(
    (source: 'click' | 'shortcut') => {
      if (!isOpen) {
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        if (source === 'click') {
          previousFocusRef.current = triggerRef.current;
        } else if (
          typeof HTMLElement !== 'undefined' &&
          active instanceof HTMLElement &&
          active !== document.body
        ) {
          previousFocusRef.current = active;
        } else {
          previousFocusRef.current = triggerRef.current;
        }
      }
      restorePendingRef.current = false;
      setOpenState(true);
      if (typeof window !== 'undefined') {
        window.requestAnimationFrame(() => {
          inputRef.current?.focus({ preventScroll: true });
        });
      }
    },
    [isOpen, setOpenState]
  );

  const closeWidget = useCallback(
    (options?: { restoreFocus?: boolean }) => {
      const shouldRestore = options?.restoreFocus ?? true;
      restorePendingRef.current = shouldRestore;
      setOpenState(false);
    },
    [setOpenState]
  );

  useEffect(() => {
    if (isOpen) {
      const timer = window.requestAnimationFrame(() => {
        inputRef.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(timer);
    }

    if (restorePendingRef.current) {
      restorePendingRef.current = false;
      const timer = window.requestAnimationFrame(() => {
        const target = resolveRestoreFocusTarget(previousFocusRef.current, triggerRef.current);
        target?.focus({ preventScroll: true });
        previousFocusRef.current = null;
      });
      return () => window.cancelAnimationFrame(timer);
    }
    return undefined;
  }, [isOpen]);

  // Register widget in the active-scope registry for scoped Ctrl+F and Ctrl/Cmd+K handling
  useEffect(() => {
    const entry: SearchWidgetRegistryEntry = {
      id: widgetId,
      getElement: () => containerRef.current,
      isOpen: () => isOpen,
      open: openWidget,
      close: closeWidget,
      priority: shortcutPriority,
      shortcutEnabled,
      enableCtrlK,
      prioritizeCtrlK,
    };

    const unregister = registerSearchWidget(entry);

    const onWindowKeyDown = (event: KeyboardEvent) => {
      const shortcut = isSearchKeyboardShortcut(event);
      if (!shortcut) return;

      if (shortcut === 'command') {
        if (event.defaultPrevented && !prioritizeCtrlK) return;
        const active = selectActiveSearchWidget(getRegisteredSearchWidgets(), 'command');
        if (!active || active.id !== widgetId) return;
        // Let signed-in GlobalSearchPalette own Ctrl/Cmd+K unless prioritizeCtrlK (e.g. inside modal) or App skipped it
        if (!prioritizeCtrlK && event.defaultPrevented) return;
        event.preventDefault();
        active.open('shortcut');
        return;
      }

      // Ctrl/Cmd+F: intercept ONLY while this widget is the active visible scope on screen
      const active = selectActiveSearchWidget(getRegisteredSearchWidgets(), 'find');
      if (!active || active.id !== widgetId) return;
      event.preventDefault();
      active.open('shortcut');
    };

    // Defer Ctrl+F/Ctrl+K slightly past App.tsx's bubble listener for Ctrl+K,
    // while prioritizeCtrlK runs on capture phase when mounted inside an overlay/modal.
    window.addEventListener('keydown', onWindowKeyDown, prioritizeCtrlK);
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown, prioritizeCtrlK);
      unregister();
    };
  }, [
    widgetId,
    isOpen,
    openWidget,
    closeWidget,
    shortcutPriority,
    shortcutEnabled,
    enableCtrlK,
    prioritizeCtrlK,
  ]);

  // Close popover on outside click & keep popover clamped inside viewport (320px+)
  useEffect(() => {
    if (!isOpen || mode !== 'popover') {
      setPopoverStyle(undefined);
      return;
    }

    const updatePosition = () => {
      const container = containerRef.current;
      if (!container || typeof window === 'undefined') return;
      const rect = container.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth || 320;
      const gutter = 12;
      const width = Math.max(220, Math.min(384, vw - gutter * 2));
      const idealLeft = popoverAlign === 'left' ? rect.left : rect.right - width;
      const clampedLeft = Math.min(
        Math.max(gutter, idealLeft),
        Math.max(gutter, vw - width - gutter)
      );
      setPopoverStyle({
        left: `${Math.round(clampedLeft - rect.left)}px`,
        width: `${Math.round(width)}px`,
      });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);

    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && containerRef.current && !containerRef.current.contains(target)) {
        closeWidget({ restoreFocus: false });
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    return () => {
      window.removeEventListener('resize', updatePosition);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [isOpen, mode, popoverAlign, closeWidget]);

  const handleClear = () => {
    if (onClear) {
      onClear();
    } else {
      onChange('');
    }
    inputRef.current?.focus({ preventScroll: true });
  };

  const handleInputKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation?.();
      closeWidget({ restoreFocus: true });
      return;
    }
    if (event.key === 'Enter' && onSubmit) {
      onKeyDown?.(event);
      if (!event.defaultPrevented) {
        event.preventDefault();
        onSubmit();
      }
      return;
    }
    onKeyDown?.(event);
  };

  const effectiveAriaLabel = ariaLabel || placeholder || label;
  const hasQuery = value.trim().length > 0;

  const isStorefront = variant === 'storefront';
  const triggerBaseClasses = isStorefront
    ? 'rounded-full bg-[var(--maze-surface-muted)] hover:bg-[var(--maze-border)] text-[var(--maze-text)] border border-[var(--maze-border)] focus-visible:ring-[var(--maze-accent)]/25'
    : 'rounded-[8px] bg-[var(--maze-surface)] hover:bg-[var(--maze-surface-muted)] text-[var(--maze-text)] border border-[var(--maze-border)] focus-visible:ring-[var(--maze-success)]/30';

  const expandedBaseClasses = isStorefront
    ? 'rounded-full bg-[var(--maze-surface-muted)] border border-[var(--maze-border)] text-[var(--maze-text)] focus-within:border-[var(--maze-accent)]'
    : 'rounded-[8px] bg-[var(--maze-surface)] border border-[var(--maze-border)] text-[var(--maze-text)] focus-within:border-[var(--maze-success)]';

  const kbdClasses = isStorefront
    ? 'bg-black/[0.06] dark:bg-white/[0.1] text-[var(--maze-text-muted)]'
    : 'bg-[var(--maze-surface-muted)] text-[var(--maze-text-muted)] border border-[var(--maze-border)]';

  const renderSearchBar = (extraClasses = '') => (
    <div
      id={panelId}
      role="search"
      className={`flex items-center gap-1.5 min-w-0 max-w-full min-h-[38px] px-3 transition-colors ${expandedBaseClasses} ${extraClasses} ${expandedClassName}`}
    >
      <Search
        className="w-4 h-4 shrink-0 text-[var(--maze-text-muted)] pointer-events-none"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        type={inputType}
        inputMode={inputMode}
        enterKeyHint={enterKeyHint}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleInputKeyDown}
        onFocus={onFocus}
        placeholder={placeholder}
        aria-label={effectiveAriaLabel}
        autoComplete={autoComplete}
        spellCheck={spellCheck}
        className={`flex-1 min-w-0 bg-transparent border-0 py-1.5 text-sm text-[var(--maze-text)] placeholder:text-[var(--maze-text-muted)] focus:outline-none focus:ring-0 ${inputClassName}`}
      />
      {hasQuery && (
        <button
          type="button"
          onClick={handleClear}
          aria-label={clearButtonLabel}
          className="px-1.5 py-0.5 rounded text-[11px] font-semibold text-[var(--maze-text-muted)] hover:text-[var(--maze-text)] hover:bg-black/5 dark:hover:bg-white/10 shrink-0 transition-colors"
        >
          Clear
        </button>
      )}
      {trailingAction}
      <button
        type="button"
        onClick={() => closeWidget({ restoreFocus: true })}
        aria-label="Close search"
        title="Close (Esc)"
        className="p-1 -mr-1 rounded-full text-[var(--maze-text-muted)] hover:text-[var(--maze-text)] hover:bg-black/5 dark:hover:bg-white/10 shrink-0 transition-colors"
      >
        <X className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );

  const showCollapsedTrigger = mode === 'popover' || !isOpen;

  return (
    <div
      ref={containerRef}
      data-search-widget="true"
      data-search-open={isOpen ? 'true' : 'false'}
      className={`relative min-w-0 max-w-full ${mode === 'inline' && isOpen ? 'w-full' : 'inline-flex items-center gap-1'} ${className}`}
    >
      {showCollapsedTrigger && (
        <>
          <button
            ref={triggerRef}
            type="button"
            onClick={() => {
              if (mode === 'popover' && isOpen) {
                closeWidget({ restoreFocus: true });
              } else {
                openWidget('click');
              }
            }}
            aria-expanded={isOpen}
            aria-controls={panelId}
            aria-label={effectiveAriaLabel}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] ${
              compactTrigger && !hasQuery ? 'w-9 px-0 sm:w-auto sm:px-3' : 'px-3'
            } py-1.5 text-xs font-medium min-w-0 max-w-full transition-colors focus-visible:outline-none focus-visible:ring-2 ${triggerBaseClasses} ${triggerClassName}`}
          >
            <Search
              className="w-4 h-4 shrink-0 text-[var(--maze-text-muted)]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            {hasQuery ? (
              <span className="truncate max-w-[110px] sm:max-w-[180px] text-xs font-semibold">
                {value}
              </span>
            ) : (
              label && (
                <span className={`${compactTrigger ? 'hidden sm:inline' : 'inline'} truncate text-[var(--maze-text-muted)]`}>
                  {label}
                </span>
              )
            )}
            {isPointerFine && (
              <kbd
                aria-hidden="true"
                className={`hidden [@media(hover:hover)_and_(pointer:fine)]:inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-mono font-medium leading-none shrink-0 ${
                  compactTrigger ? 'hidden lg:inline-flex' : ''
                } ${kbdClasses}`}
              >
                Ctrl+F
              </kbd>
            )}
          </button>

          {hasQuery && !isOpen && (
            <button
              type="button"
              onClick={() => {
                if (onClear) onClear();
                else onChange('');
              }}
              aria-label={clearButtonLabel}
              title={clearButtonLabel}
              className={`inline-flex items-center justify-center w-8 h-8 shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 ${triggerBaseClasses}`}
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}
        </>
      )}

      {mode === 'inline' && isOpen && renderSearchBar('w-full')}

      {mode === 'popover' && isOpen && (
        <div
          style={popoverStyle}
          className={`absolute top-[calc(100%+6px)] z-50 w-[min(calc(100vw-1.5rem),24rem)] max-w-[calc(100vw-1.5rem)] ${
            popoverAlign === 'left' ? 'left-0' : 'right-0'
          } rounded-2xl border border-[var(--maze-border)] bg-[var(--maze-surface)] p-2 shadow-sm`}
        >
          {renderSearchBar('w-full')}
        </div>
      )}
    </div>
  );
};
