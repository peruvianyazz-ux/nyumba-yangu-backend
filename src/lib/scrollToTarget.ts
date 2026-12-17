/**
 * Smoothly scrolls to a target element ID (waiting a few animation frames if
 * a conditional tab or panel is mounting) and optionally focuses an input.
 */
export function scrollToTarget(
  targetId: string,
  focusSelector?: string,
  options?: { block?: ScrollLogicalPosition; maxAttempts?: number }
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !targetId) {
    return;
  }

  const block = options?.block ?? 'start';
  const requestedAttempts = options?.maxAttempts ?? 10;
  const maxAttempts = Number.isFinite(requestedAttempts)
    ? Math.max(1, Math.min(30, Math.floor(requestedAttempts)))
    : 10;
  let attempts = 0;

  const tryScroll = () => {
    attempts += 1;
    const el = document.getElementById(targetId);
    if (!el) {
      if (attempts < maxAttempts) {
        window.requestAnimationFrame(tryScroll);
      }
      return;
    }

    let prefersReduced = false;
    try {
      prefersReduced =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      // A restricted webview may expose matchMedia but throw when queried.
    }

    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block,
      });
    }

    if (focusSelector) {
      try {
        const focusTarget = el.querySelector<HTMLElement>(focusSelector);
        if (focusTarget && typeof focusTarget.focus === 'function') {
          window.requestAnimationFrame(() => {
            focusTarget.focus({ preventScroll: true });
          });
        }
      } catch {
        // A stale/invalid optional selector must not break section navigation.
      }
    }
  };

  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(tryScroll);
  });
}
