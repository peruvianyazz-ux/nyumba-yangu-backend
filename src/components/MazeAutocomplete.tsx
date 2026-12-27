import React, { useId, useMemo, useRef, useState, type ChangeEventHandler, type FocusEventHandler, type InputHTMLAttributes, type KeyboardEventHandler } from 'react';

export interface MazeAutocompleteOption {
  value: string;
  label?: string;
  disabled?: boolean;
}

export type MazeAutocompleteProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
  options: readonly MazeAutocompleteOption[];
  onChange?: ChangeEventHandler<HTMLInputElement>;
};

export function MazeAutocomplete({ options, onChange, className, onFocus, onBlur, onKeyDown, value, ...props }: MazeAutocompleteProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const text = String(value ?? '');
  const matches = useMemo(() => {
    const q = text.trim().toLocaleLowerCase();
    return options.filter((option) => !q || `${option.label ?? option.value} ${option.value}`.toLocaleLowerCase().includes(q));
  }, [options, text]);

  const choose = (option: MazeAutocompleteOption) => {
    if (option.disabled) return;
    const target = { value: option.value, name: props.name ?? '', id: props.id ?? '' };
    const event = {
      target,
      currentTarget: target,
      nativeEvent: new Event('change', { bubbles: true }),
      bubbles: true,
      cancelable: false,
      defaultPrevented: false,
      preventDefault() {},
      stopPropagation() {},
      persist() {},
    } as unknown as React.ChangeEvent<HTMLInputElement>;
    onChange?.(event);
    inputRef.current?.focus();
    setOpen(false);
  };

  const handleKeyDown: KeyboardEventHandler<HTMLInputElement> = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const enabled = matches.map((option, index) => option.disabled ? -1 : index).filter((index) => index >= 0);
      if (enabled.length) {
        const current = enabled.indexOf(active);
        setActive(event.key === 'ArrowDown'
          ? enabled[Math.min(current < 0 ? 0 : current + 1, enabled.length - 1)]
          : enabled[Math.max(current < 0 ? enabled.length - 1 : current - 1, 0)]);
      }
    } else if (event.key === 'Enter' && open && matches[active]) {
      event.preventDefault();
      choose(matches[active]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
    onKeyDown?.(event);
  };

  const handleRootBlur: FocusEventHandler<HTMLDivElement> = (event) => {
    if (!rootRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
  };

  const classTokens = (className ?? "").split(/\s+/);
  const layoutClasses = classTokens.filter((token) => /^(?:sm:|md:|lg:|xl:)?(?:col-span-|row-span-|w-full$|w-\d+$|w-\[|min-w-|max-w-|flex-1$|grow$|shrink-0$|h-full$)/.test(token)).join(" ");
  const hasExplicitWidth = classTokens.some((token) => /^(?:sm:|md:|lg:|xl:)?(?:w-full$|w-\d+$|w-\[|min-w-)/.test(token));

  return (
    <div ref={rootRef} onBlur={handleRootBlur} className={"relative inline-block " + (hasExplicitWidth ? "min-w-0" : "min-w-[8rem]") + " max-w-full align-middle " + layoutClasses}>
      <input
        ref={inputRef}
        {...props}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-activedescendant={open && matches[active] ? `${listId}-${active}` : undefined}
        value={value ?? ''}
        onChange={(event) => {
          onChange?.(event);
          setOpen(true);
          const nextQuery = event.target.value.trim().toLocaleLowerCase();
          const nextMatches = options.filter((option) => !nextQuery || `${option.label ?? option.value} ${option.value}`.toLocaleLowerCase().includes(nextQuery));
          setActive(Math.max(0, nextMatches.findIndex((option) => !option.disabled)));
        }}
        onFocus={(event) => {
          setOpen(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          onBlur?.(event);
        }}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        className={className}
      />
      {open && !props.disabled && (
        <ul id={listId} role="listbox" aria-label="Suggestions" className="absolute z-[100] mt-1 max-h-56 w-full overflow-auto rounded-lg border border-slate-200 bg-white py-1 text-xs text-slate-800 shadow-xl dark:border-[#2C2C2E] dark:bg-[#141414] dark:text-white dark:border-[#2C2C2E] dark:bg-[#141414] dark:text-white dark:border-[#2C2C2E] dark:bg-[#141414] dark:text-white">
          {matches.length === 0 && <li role="status" className="px-3 py-2 text-slate-500">No matching suggestions</li>}
          {matches.map((option, index) => (
            <li key={option.value} role="none">
              <button type="button" id={`${listId}-${index}`} role="option" tabIndex={-1}
                disabled={option.disabled} aria-selected={option.value === text}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
                onMouseEnter={() => setActive(index)}
                className={`w-full px-3 py-2 text-left ${option.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:bg-slate-100 dark:hover:bg-[#262626]'} ${index === active ? 'bg-slate-100 dark:bg-[#262626]' : ''}`}
              >
                {option.label ?? option.value}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
