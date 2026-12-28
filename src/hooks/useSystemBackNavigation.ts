import { useEffect } from 'react';

const BACK_LAYER_SELECTOR =
  '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], dialog[open], [role="menu"], [role="listbox"], [data-drawer][data-state="open"], [data-maze-back-layer="true"]';

function isVisible(element: HTMLElement): boolean {
  if (!element.isConnected || element.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' &&
    (typeof element.getClientRects !== 'function' || element.getClientRects().length > 0);
}

export function getVisibleBackLayers(doc: Document = document): HTMLElement[] {
  const layers = Array.from(doc.querySelectorAll<HTMLElement>(BACK_LAYER_SELECTOR)).filter(isVisible);
  return layers.sort((a, b) => {
    if (a.contains(b)) return -1;
    if (b.contains(a)) return 1;
    const za = Number.parseInt(window.getComputedStyle(a).zIndex, 10) || 0;
    const zb = Number.parseInt(window.getComputedStyle(b).zIndex, 10) || 0;
    if (za !== zb) return za - zb;
    const relation = a.compareDocumentPosition(b);
    if (relation & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (relation & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
}

function isDismissControl(button: HTMLButtonElement): boolean {
  if (button.disabled || !isVisible(button)) return false;
  if (button.hasAttribute('data-maze-back-dismiss')) return true;
  const accessibleLabel = [button.getAttribute('aria-label'), button.getAttribute('title')]
    .filter(Boolean).join(' ').trim();
  if (/\\b(close|dismiss|cancel|back|return)\\b/i.test(accessibleLabel)) return true;
    const textLabel = (button.textContent || '').replace(/\s+/g, ' ').trim();
  if (/^(close|dismiss|cancel|back|go back|return|back to .+)$/i.test(textLabel)) return true;
  return Boolean(button.querySelector('svg.lucide-x, svg.lucide-arrow-left, svg.lucide-chevron-left'));
}

export function requestBackDismiss(layer: HTMLElement): boolean {
  const active = document.activeElement;
  // Searchable popovers often render their listbox beside the focused input.
  const eventTarget = active instanceof HTMLElement ? active : layer;
  const escapeEvent = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  });
  eventTarget.dispatchEvent(escapeEvent);
  if (!layer.isConnected || !isVisible(layer) || escapeEvent.defaultPrevented) return true;

  const buttons = Array.from(layer.querySelectorAll<HTMLButtonElement>('button'));
  const dismiss = buttons.find((button) => button.hasAttribute('data-maze-back-dismiss')) ??
    buttons.find(isDismissControl);
  if (dismiss) {
    dismiss.click();
    return true;
  }
  return !layer.isConnected || !isVisible(layer);
}

/**
 * Shared Back handling for the consumer and business applications, Mall and
 * every mounted dialog/drawer. When browser/system Back reaches an open layer,
 * immediately restore the history position and dismiss only the topmost layer.
 * This avoids adding persistent sentinel entries that could make later Back
 * actions skip a real screen.
 */
export function useSystemBackNavigation(): void {
  useEffect(() => {
    let restoringHistory = false;
    let restoreTimeout: number | undefined;

    const onPopState = () => {
      if (restoringHistory) {
        restoringHistory = false;
        if (restoreTimeout !== undefined) window.clearTimeout(restoreTimeout);
        restoreTimeout = undefined;
        return;
      }

      const layers = getVisibleBackLayers();
      const topmost = layers[layers.length - 1];
      if (!topmost) return;

      // Back has moved one entry too far. Return to the current screen before
      // dismissing the overlay, so the next Back still reaches its real parent.
      restoringHistory = true;
      window.history.forward();
      restoreTimeout = window.setTimeout(() => {
        restoringHistory = false;
        restoreTimeout = undefined;
      }, 1000);
      requestBackDismiss(topmost);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.key !== 'Escape' || event.defaultPrevented) return;
      const layers = getVisibleBackLayers();
      const topmost = layers[layers.length - 1];
      if (!topmost) return;
      if (requestBackDismiss(topmost)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    };

    window.addEventListener('popstate', onPopState);
    document.addEventListener('keydown', onKeyDown, true);

    return () => {
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('keydown', onKeyDown, true);
      if (restoreTimeout !== undefined) window.clearTimeout(restoreTimeout);
    };
  }, []);
}
