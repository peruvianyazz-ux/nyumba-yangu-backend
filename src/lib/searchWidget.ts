export interface SearchWidgetKeyboardEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
}

export interface SearchWidgetRegistryEntry {
  id: string;
  getElement: () => HTMLElement | null;
  isOpen: () => boolean;
  open: (source: 'click' | 'shortcut') => void;
  close: (options?: { restoreFocus?: boolean }) => void;
  priority: number;
  shortcutEnabled: boolean;
  enableCtrlK: boolean;
  prioritizeCtrlK: boolean;
}

const registeredWidgets = new Map<string, SearchWidgetRegistryEntry>();

export function registerSearchWidget(entry: SearchWidgetRegistryEntry): () => void {
  registeredWidgets.set(entry.id, entry);
  return () => {
    const current = registeredWidgets.get(entry.id);
    if (current === entry) {
      registeredWidgets.delete(entry.id);
    }
  };
}

export function getRegisteredSearchWidgets(): readonly SearchWidgetRegistryEntry[] {
  return Array.from(registeredWidgets.values());
}

export function clearRegisteredSearchWidgetsForTest(): void {
  registeredWidgets.clear();
}

export function isSearchKeyboardShortcut(
  event: SearchWidgetKeyboardEventLike
): 'find' | 'command' | null {
  if (!event.ctrlKey && !event.metaKey) return null;
  if (event.shiftKey || event.altKey) return null;
  const lower = event.key.toLowerCase();
  if (lower === 'f') return 'find';
  if (lower === 'k') return 'command';
  return null;
}

export function isPointerFineEnvironment(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function getVisibleModals(doc: Document): HTMLElement[] {
  const candidates = Array.from(
    doc.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')
  );
  return candidates.filter((modal) => {
    if (!modal.isConnected) return false;
    if (modal.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(modal);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return typeof modal.getClientRects === 'function' ? modal.getClientRects().length > 0 : true;
  });
}

export function isElementInActiveScope(el: HTMLElement | null, doc?: Document): boolean {
  if (!el || !el.isConnected) return false;
  if (el.closest('[hidden], [aria-hidden="true"], [inert]')) return false;

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }

  if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) {
    return false;
  }

  const targetDoc = doc ?? el.ownerDocument;
  if (targetDoc) {
    const visibleModals = getVisibleModals(targetDoc);
    if (visibleModals.length > 0) {
      const topModal = visibleModals[visibleModals.length - 1];
      if (!topModal.contains(el)) return false;
    }
  }

  return true;
}

function compareDomOrder(a: HTMLElement | null, b: HTMLElement | null): number {
  if (!a || !b || a === b) return 0;
  if (typeof a.compareDocumentPosition !== 'function') return 0;
  const pos = a.compareDocumentPosition(b);
  // Node.DOCUMENT_POSITION_FOLLOWING === 4, Node.DOCUMENT_POSITION_PRECEDING === 2
  if (pos & 4) return -1;
  if (pos & 2) return 1;
  return 0;
}

export function selectActiveSearchWidget(
  entries: readonly SearchWidgetRegistryEntry[],
  shortcutKind: 'find' | 'command' = 'find',
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined
): SearchWidgetRegistryEntry | null {
  const eligible = entries.filter((entry) => {
    if (!entry.shortcutEnabled) return false;
    if (shortcutKind === 'command' && !entry.enableCtrlK) return false;
    return isElementInActiveScope(entry.getElement(), doc);
  });

  if (eligible.length === 0) return null;

  const activeEl =
    typeof HTMLElement !== 'undefined' && doc?.activeElement instanceof HTMLElement
      ? doc.activeElement
      : null;
  if (activeEl) {
    const focusedMatch = eligible.find((entry) => entry.getElement()?.contains(activeEl));
    if (focusedMatch) return focusedMatch;
  }

  const sorted = [...eligible].sort((a, b) => {
    if (a.priority !== b.priority) return b.priority - a.priority;
    return compareDomOrder(a.getElement(), b.getElement());
  });

  return sorted[0] ?? null;
}

export function resolveRestoreFocusTarget(
  previousFocus: HTMLElement | null,
  triggerElement: HTMLElement | null,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined
): HTMLElement | null {
  if (
    previousFocus &&
    previousFocus.isConnected &&
    previousFocus !== doc?.body &&
    previousFocus !== doc?.documentElement &&
    !previousFocus.closest('[hidden], [aria-hidden="true"], [inert]') &&
    (typeof previousFocus.getClientRects !== 'function' || previousFocus.getClientRects().length > 0)
  ) {
    return previousFocus;
  }
  if (triggerElement && triggerElement.isConnected) {
    return triggerElement;
  }
  return null;
}
