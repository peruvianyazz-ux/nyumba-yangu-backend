import { useEffect } from 'react';

const BACK_LAYER_SELECTOR =
  '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-maze-back-layer="true"]';
const GUARD_KEY = '__mazeSystemBackGuard';

function isVisible(element: HTMLElement): boolean {
  if (!element.isConnected || element.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' &&
    (typeof element.getClientRects !== 'function' || element.getClientRects().length > 0);
}

export function getVisibleBackLayers(doc: Document = document): HTMLElement[] {
  const layers = Array.from(doc.querySelectorAll<HTMLElement>(BACK_LAYER_SELECTOR)).filter(isVisible);
  return layers.sort((a, b) => {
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
  const label = [
    button.getAttribute('aria-label'),
    button.getAttribute('title'),
    button.textContent,
  ].filter(Boolean).join(' ').trim();
  if (/\\b(close|dismiss|cancel|back|return)\\b/i.test(label)) return true;
  return Boolean(button.querySelector('svg.lucide-x, svg.lucide-arrow-left, svg.lucide-chevron-left'));
}

export function requestBackDismiss(layer: HTMLElement): boolean {
  const active = document.activeElement;
  const eventTarget = active instanceof HTMLElement && layer.contains(active) ? active : layer;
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
 * A single cross-platform Back layer for browser Back, Android/PWA system Back,
 * Escape and keyboard navigation. Each visible modal/drawer receives one
 * same-URL history guard. Closing it from its own UI removes that guard;
 * consuming system Back dismisses only the topmost layer.
 */
export function useSystemBackNavigation(): void {
  useEffect(() => {
    let guardDepth = 0;
    let suppressPopState = false;
    let disposed = false;

    const currentUrl = () =>
      `${window.location.pathname}${window.location.search}${window.location.hash}`;

    const pushGuard = () => {
      const state = window.history.state && typeof window.history.state === 'object'
        ? window.history.state
        : {};
      guardDepth += 1;
      window.history.pushState({ ...state, [GUARD_KEY]: guardDepth }, '', currentUrl());
    };

    const syncGuards = () => {
      if (disposed) return;
      const visibleCount = getVisibleBackLayers().length;
      if (visibleCount > guardDepth) {
        while (guardDepth < visibleCount) pushGuard();
      } else if (visibleCount < guardDepth) {
        guardDepth -= 1;
        suppressPopState = true;
        window.history.back();
      }
    };

    const onPopState = () => {
      if (suppressPopState) {
        suppressPopState = false;
        syncGuards();
        return;
      }
      const layers = getVisibleBackLayers();
      const topmost = layers[layers.length - 1];
      if (!topmost) {
        guardDepth = Math.max(0, guardDepth - 1);
        return;
      }

      // The browser/system has already consumed this layer's guard entry.
      guardDepth = Math.max(0, guardDepth - 1);
      if (!requestBackDismiss(topmost)) {
        // A non-dismissible/security-critical surface must not be abandoned.
        pushGuard();
      }
      queueMicrotask(syncGuards);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const layers = getVisibleBackLayers();
      const topmost = layers[layers.length - 1];
      if (!topmost) return;
      if (requestBackDismiss(topmost)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    };

    const observer = new MutationObserver(syncGuards);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'aria-hidden', 'aria-modal', 'data-maze-back-layer', 'class', 'style'],
    });

    window.addEventListener('popstate', onPopState);
    document.addEventListener('keydown', onKeyDown, true);
    syncGuards();

    return () => {
      disposed = true;
      observer.disconnect();
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
}
