import React, {
  forwardRef,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEventHandler,
  type FocusEventHandler,
  type KeyboardEvent,
  type KeyboardEventHandler,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';

type MazeOption = {
  value: string;
  label: string;
  content: ReactNode;
  disabled: boolean;
  group?: string;
};

export function mazeSelectText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(mazeSelectText).join(' ');
  if (React.isValidElement<{ children?: ReactNode }>(node)) return mazeSelectText(node.props.children);
  return '';
}

export function flattenMazeSelectOptions(children: ReactNode): MazeOption[] {
  const result: MazeOption[] = [];
  const visit = (nodes: ReactNode, group?: string) => {
    React.Children.forEach(nodes, (child) => {
      if (!React.isValidElement<{ value?: string | number; label?: string; disabled?: boolean; children?: ReactNode }>(child)) return;
      if (child.type === React.Fragment) {
        visit(child.props.children, group);
        return;
      }
      if (child.type === 'optgroup') {
        const props = child.props as { label?: string; children?: ReactNode };
        visit(props.children, props.label || group);
        return;
      }
      if (child.type !== 'option') return;
      const props = child.props;
      const label = props.label ?? mazeSelectText(props.children).trim();
      result.push({
        value: String(props.value ?? label),
        label,
        content: props.children ?? label,
        disabled: Boolean(props.disabled),
        group,
      });
    });
  };
  visit(children);
  return result;
}

export function filterMazeSelectOptions(options: readonly MazeOption[], query: string): MazeOption[] {
  const normalized = query.trim().toLocaleLowerCase();
  return options.filter((option) =>
    !normalized || `${option.label} ${option.value} ${option.group ?? ''}`.toLocaleLowerCase().includes(normalized)
  );
}

type NativeSelectProps = SelectHTMLAttributes<HTMLSelectElement>;

export type MazeSelectProps = Omit<NativeSelectProps, 'onChange' | 'value' | 'defaultValue'> & {
  value?: string | number | readonly (string | number)[];
  defaultValue?: string | number | readonly (string | number)[];
  placeholder?: string;
  onChange?: ChangeEventHandler<HTMLSelectElement>;
};

/**
 * Maze's searchable replacement for native select controls. The visually-hidden
 * select retains browser form serialization; the visible combobox owns interaction.
 */
export const MazeSelect = forwardRef<HTMLSelectElement, MazeSelectProps>(function MazeSelect(
  {
    children,
    value,
    defaultValue,
    onChange,
    className,
    disabled = false,
    multiple = false,
    required = false,
    name,
    id,
    placeholder,
    onFocus,
    onBlur,
    onKeyDown,
    onInvalid,
    style,
    tabIndex,
    title,
    ...inputProps
  },
  forwardedRef
) {
  const listId = useId();
  const options = useMemo(() => flattenMazeSelectOptions(children), [children]);
  const initial = defaultValue === undefined
    ? (multiple ? [] : '')
    : (Array.isArray(defaultValue) ? defaultValue : [defaultValue]).map(String);
  const [internalValue, setInternalValue] = useState<string | string[]>(initial);
  const [hasChanged, setHasChanged] = useState(false);
  const selectedValues = value === undefined
    ? (Array.isArray(internalValue) ? internalValue : [internalValue])
    : (Array.isArray(value) ? value : [value]).map(String);
  useEffect(() => {
    if (value !== undefined || defaultValue !== undefined || hasChanged || multiple || options.length === 0) return;
    setInternalValue(options.find((option) => !option.disabled)?.value ?? '');
  }, [value, defaultValue, hasChanged, multiple, options]);

  const selected = options.filter((option) => selectedValues.includes(option.value));
  const selectedLabel = selected.map((option) => option.label).join(', ');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    inputRef.current?.setCustomValidity(required && (!selectedValues.length || selectedValues.includes('')) ? 'Choose a valid option.' : '');
  }, [required, selectedValues.join('|')]);

  const filtered = useMemo(() => filterMazeSelectOptions(options, query), [options, query]);

  const emitChange = (nextValues: string[]) => {
    if (value === undefined) setInternalValue(multiple ? nextValues : (nextValues[0] ?? ''));
    setHasChanged(true);
    const selectedOptions = options
      .filter((option) => nextValues.includes(option.value))
      .map((option) => ({ value: option.value, label: option.label, text: option.label, disabled: option.disabled }));
    let currentValue = selectedOptions[0]?.value ?? '';
    const target = {
      name: name ?? '',
      id: id ?? '',
      multiple,
      disabled,
      selectedOptions,
      options: options.map((option) => ({ value: option.value, label: option.label, text: option.label, disabled: option.disabled })),
    } as { value: string; name: string; id: string; multiple: boolean; disabled: boolean; selectedOptions: { value: string; label: string; text: string; disabled: boolean }[]; options: { value: string; label: string; text: string; disabled: boolean }[] };
    Object.defineProperty(target, 'value', {
      enumerable: true,
      configurable: true,
      get: () => currentValue,
      set: (nextValue: string | number) => {
        currentValue = String(nextValue ?? '');
        if (value === undefined) {
          setInternalValue(multiple ? (currentValue ? [currentValue] : []) : currentValue);
          setHasChanged(true);
        }
      },
    });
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
    } as unknown as React.ChangeEvent<HTMLSelectElement>;
    onChange?.(event);
  };

  const choose = (option: MazeOption) => {
    if (option.disabled || disabled) return;
    inputRef.current?.setCustomValidity(required && !option.value ? 'Choose a valid option.' : '');
    if (multiple) {
      const next = selectedValues.includes(option.value)
        ? selectedValues.filter((item) => item !== option.value)
        : [...selectedValues, option.value];
      emitChange(next);
      setQuery('');
      setOpen(true);
      inputRef.current?.focus();
      setOpen(true);
      return;
    }
    emitChange([option.value]);
    setQuery('');
    inputRef.current?.focus();
    setOpen(false);
  };

  const handleKeyDown: KeyboardEventHandler<HTMLInputElement> = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const enabled = filtered.map((option, index) => option.disabled ? -1 : index).filter((index) => index >= 0);
      if (enabled.length) {
        const current = enabled.indexOf(activeIndex);
        setActiveIndex(event.key === 'ArrowDown'
          ? enabled[Math.min(current < 0 ? 0 : current + 1, enabled.length - 1)]
          : enabled[Math.max(current < 0 ? enabled.length - 1 : current - 1, 0)]);
      }
    } else if (event.key === 'Enter' && open && filtered[activeIndex]) {
      event.preventDefault();
      choose(filtered[activeIndex]);
    } else if (event.key === 'Escape') {
      setOpen(false);
      setQuery('');
    }
    onKeyDown?.(event as unknown as KeyboardEvent<HTMLSelectElement>);
  };

  const handleBlur: FocusEventHandler<HTMLInputElement> = (event) => {
    onBlur?.(event as unknown as React.FocusEvent<HTMLSelectElement>);
  };

  const handleRootBlur: FocusEventHandler<HTMLDivElement> = (event) => {
    if (rootRef.current?.contains(event.relatedTarget as Node | null)) return;
    setOpen(false);
    setQuery('');
    inputRef.current?.setCustomValidity(required && (!selectedValues.length || selectedValues.includes('')) ? 'Choose a valid option.' : '');
  };

  const classTokens = (className ?? "").split(/\s+/);
  const layoutClasses = classTokens.filter((token) => /^(?:sm:|md:|lg:|xl:)?(?:col-span-|row-span-|w-full$|w-\d+$|w-\[|min-w-|max-w-|flex-1$|grow$|shrink-0$|h-full$|inset-)/.test(token)).join(" ");
  const hasExplicitWidth = classTokens.some((token) => /^(?:sm:|md:|lg:|xl:)?(?:w-full$|w-\d+$|w-\[|min-w-)/.test(token));
  const wrapperClassName = (className ?? "").includes("absolute") ? "contents" : "relative inline-block " + (hasExplicitWidth ? "min-w-0" : "min-w-[8rem]") + " max-w-full align-middle " + layoutClasses;
  const inputAttributes = inputProps as unknown as React.InputHTMLAttributes<HTMLInputElement>;
  const effectiveClassName = open && (className ?? "").split(/\s+/).includes("opacity-0")
    ? (className ?? "").replace(/\bopacity-0\b/, "opacity-100").replace(/\bcursor-pointer\b/, "cursor-text") + " bg-white text-slate-900 border border-slate-300 rounded-lg px-2"
    : className;

  return (
    <div ref={rootRef} onBlur={handleRootBlur} className={wrapperClassName}>
      <select
        ref={forwardedRef}
        aria-hidden="true"
        tabIndex={-1}
        name={name}
        form={inputProps.form}
        multiple={multiple}
        disabled={disabled}
        value={multiple ? selectedValues : (selectedValues[0] ?? '')}
        onChange={() => undefined}
        className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0"
        style={{ clip: 'rect(0 0 0 0)', clipPath: 'inset(50%)' }}
      >
        {children}
      </select>
      <input
        ref={inputRef}
        {...inputAttributes}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-activedescendant={open && filtered[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        aria-disabled={disabled || undefined}
        disabled={disabled}
        required={required}
        title={title}
        placeholder={placeholder ?? 'Select or search…'}
        autoComplete="off"
        value={open ? query : selectedLabel}
        onFocus={(event) => {
          setOpen(!disabled);
          setActiveIndex(Math.max(0, filtered.findIndex((option) => !option.disabled)));
          onFocus?.(event as unknown as React.FocusEvent<HTMLSelectElement>);
        }}
        onChange={(event) => {
          event.currentTarget.setCustomValidity(required ? 'Choose an option from the list.' : '');
          setQuery(event.target.value);
          setOpen(true);
          const nextMatches = filterMazeSelectOptions(options, event.target.value);
          setActiveIndex(Math.max(0, nextMatches.findIndex((option) => !option.disabled)));
        }}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        onInvalid={(event) => onInvalid?.(event as unknown as React.FormEvent<HTMLSelectElement>)}
        className={`w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-400/30 disabled:cursor-not-allowed disabled:opacity-60 ${effectiveClassName ?? ''}`}
        style={style}
        tabIndex={tabIndex}
      />
      {open && !disabled && (
        <ul id={listId} role="listbox" aria-label={inputProps['aria-label'] ?? title ?? 'Options'}
          aria-multiselectable={multiple || undefined}
          className="absolute z-[100] mt-1 max-h-64 w-full min-w-[12rem] overflow-auto overscroll-contain rounded-lg border border-slate-200 bg-white py-1 text-xs text-slate-800 shadow-xl dark:border-[#2C2C2E] dark:bg-[#141414] dark:text-white dark:border-[#2C2C2E] dark:bg-[#141414] dark:text-white dark:border-[#2C2C2E] dark:bg-[#141414] dark:text-white"
        >
          {filtered.length === 0 && <li role="status" className="px-3 py-2 text-slate-500">No matching options</li>}
          {filtered.map((option, index) => (
            <li key={`${option.value}-${index}`} role="none">
              <button
                type="button"
                id={`${listId}-${index}`}
                role="option"
                tabIndex={-1}
                disabled={option.disabled}
                aria-selected={selectedValues.includes(option.value)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
                onMouseEnter={() => setActiveIndex(index)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left ${option.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:bg-slate-100 dark:hover:bg-[#262626]'} ${index === activeIndex ? 'bg-slate-100 dark:bg-[#262626]' : ''} ${selectedValues.includes(option.value) ? 'font-semibold' : ''}`}
              >
                <span className="min-w-0">{option.content}</span>
                {selectedValues.includes(option.value) && <span aria-hidden="true">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

MazeSelect.displayName = 'MazeSelect';
