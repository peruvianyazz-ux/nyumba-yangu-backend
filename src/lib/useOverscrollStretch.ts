import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

export const MAX_OVERSCROLL_PX = 12;
export const OVERSCROLL_EASE_BACK_MS = 200;
export const OVERSCROLL_EASE_CURVE = 'cubic-bezier(0.22, 1, 0.36, 1)';

const BLOCKED_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-drawer]';

const BLOCKED_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'OPTION']);

export interface OverscrollGuardInput {
  prefersReducedMotion: boolean;
  target: EventTarget | null;
}

/**
 * Clamps a pull/overscroll delta so the page never stretches more than 12px
 * past the top or bottom edge.
 */
export function clampOverscrollDelta(deltaPx: number): number {
  if (!Number.isFinite(deltaPx) || deltaPx === 0) {
    return 0;
  }
  const damped = deltaPx * 0.25;
  if (damped > MAX_OVERSCROLL_PX) return MAX_OVERSCROLL_PX;
  if (damped < -MAX_OVERSCROLL_PX) return -MAX_OVERSCROLL_PX;
  return damped;
}

/**
 * Returns true when an event target is an input/editable field or resides
 * inside a modal, dialog, or drawer where page overscroll must be disabled.
 */
export function isOverscrollBlockedTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }

  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
    parentElement?: unknown;
  };

  if (typeof el.tagName === 'string' && BLOCKED_TAGS.has(el.tagName.toUpperCase())) {
    return true;
  }

  if (el.isContentEditable) {
    return true;
  }

  if (typeof el.closest === 'function' && el.closest(BLOCKED_SELECTOR)) {
    return true;
  }

  // Fallback walk for lightweight/fake DOM nodes in tests without closest().
  let cursor: typeof el | null | undefined = el;
  while (cursor && typeof cursor === 'object') {
    if (typeof cursor.tagName === 'string' && BLOCKED_TAGS.has(cursor.tagName.toUpperCase())) {
      return true;
    }
    if (cursor.isContentEditable) {
      return true;
    }
    if (typeof cursor.getAttribute === 'function') {
      const role = cursor.getAttribute('role');
      if (role === 'dialog' || role === 'alertdialog') return true;
      if (cursor.getAttribute('aria-modal') === 'true') return true;
      if (cursor.getAttribute('contenteditable') === 'true') return true;
      if (cursor.getAttribute('data-drawer') !== null) return true;
    }
    cursor = cursor.parentElement as typeof el | null | undefined;
  }

  return false;
}

export function shouldApplyOverscrollStretch({
  prefersReducedMotion,
  target,
}: OverscrollGuardInput): boolean {
  if (prefersReducedMotion) return false;
  if (isOverscrollBlockedTarget(target)) return false;
  return true;
}

export function getOverscrollTransformStyle(
  offsetPx: number,
  isEasingBack: boolean
): CSSProperties {
  const clamped = Math.max(-MAX_OVERSCROLL_PX, Math.min(MAX_OVERSCROLL_PX, offsetPx));
  return {
    transform: clamped === 0 ? undefined : `translate3d(0, ${clamped}px, 0)`,
    transition: isEasingBack
      ? `transform ${OVERSCROLL_EASE_BACK_MS}ms ${OVERSCROLL_EASE_CURVE}`
      : 'none',
    willChange: clamped !== 0 || isEasingBack ? 'transform' : undefined,
  };
}

export interface UseOverscrollStretchOptions {
  disabled?: boolean;
  target?: HTMLElement | null;
}

export interface OverscrollStretchResult {
  offsetPx: number;
  isEasingBack: boolean;
  style: CSSProperties;
}

/**
 * Adds a subtle elastic overscroll stretch (clamped to ±12px, 200ms ease-back)
 * at the top and bottom of the mall page. Automatically disabled under
 * `prefers-reduced-motion: reduce` and inside modals, drawers, or inputs.
 */
export function useOverscrollStretch(
  options: UseOverscrollStretchOptions = {}
): OverscrollStretchResult {
  const { disabled = false, target = null } = options;
  const [offsetPx, setOffsetPx] = useState(0);
  const [isEasingBack, setIsEasingBack] = useState(false);

  const touchStartYRef = useRef<number | null>(null);
  const blockedGestureRef = useRef(false);
  const activeOffsetRef = useRef(0);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (disabled || typeof window === 'undefined') {
      setOffsetPx(0);
      setIsEasingBack(false);
      return;
    }

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const getReducedMotion = () => Boolean(mediaQuery?.matches);
    const listenTarget: HTMLElement | Window = target ?? window;

    const getScrollMetrics = () => {
      if (target) {
        return {
          scrollTop: target.scrollTop,
          maxScroll: Math.max(0, target.scrollHeight - target.clientHeight),
        };
      }
      const doc = document.documentElement;
      const scrollTop = window.scrollY || doc.scrollTop || 0;
      const maxScroll = Math.max(0, doc.scrollHeight - window.innerHeight);
      return { scrollTop, maxScroll };
    };

    const clearResetTimer = () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };

    const easeBackToZero = () => {
      touchStartYRef.current = null;
      blockedGestureRef.current = false;
      if (activeOffsetRef.current === 0) return;
      activeOffsetRef.current = 0;
      setIsEasingBack(true);
      setOffsetPx(0);
      clearResetTimer();
      resetTimerRef.current = window.setTimeout(() => {
        resetTimerRef.current = null;
        setIsEasingBack(false);
      }, OVERSCROLL_EASE_BACK_MS);
    };

    const handleTouchStart = (ev: Event) => {
      const touchEv = ev as TouchEvent;
      if (touchEv.touches.length !== 1) {
        blockedGestureRef.current = true;
        return;
      }
      if (
        !shouldApplyOverscrollStretch({
          prefersReducedMotion: getReducedMotion(),
          target: ev.target,
        })
      ) {
        blockedGestureRef.current = true;
        touchStartYRef.current = null;
        return;
      }
      clearResetTimer();
      blockedGestureRef.current = false;
      touchStartYRef.current = touchEv.touches[0].clientY;
    };

    const handleTouchMove = (ev: Event) => {
      const touchEv = ev as TouchEvent;
      if (
        blockedGestureRef.current ||
        touchStartYRef.current === null ||
        touchEv.touches.length !== 1 ||
        getReducedMotion()
      ) {
        return;
      }

      const deltaY = touchEv.touches[0].clientY - touchStartYRef.current;
      const { scrollTop, maxScroll } = getScrollMetrics();
      const atTop = scrollTop <= 0 && deltaY > 0;
      const atBottom = scrollTop >= maxScroll - 1 && deltaY < 0;

      if (!atTop && !atBottom) {
        if (activeOffsetRef.current !== 0) {
          activeOffsetRef.current = 0;
          setIsEasingBack(false);
          setOffsetPx(0);
        }
        return;
      }

      const clamped = clampOverscrollDelta(deltaY);
      if (clamped !== activeOffsetRef.current) {
        activeOffsetRef.current = clamped;
        setIsEasingBack(false);
        setOffsetPx(clamped);
      }
    };

    listenTarget.addEventListener('touchstart', handleTouchStart, { passive: true });
    listenTarget.addEventListener('touchmove', handleTouchMove, { passive: true });
    listenTarget.addEventListener('touchend', easeBackToZero, { passive: true });
    listenTarget.addEventListener('touchcancel', easeBackToZero, { passive: true });

    const handleReducedMotionChange = () => {
      if (getReducedMotion()) {
        clearResetTimer();
        activeOffsetRef.current = 0;
        setOffsetPx(0);
        setIsEasingBack(false);
      }
    };
    mediaQuery?.addEventListener?.('change', handleReducedMotionChange);

    return () => {
      clearResetTimer();
      listenTarget.removeEventListener('touchstart', handleTouchStart);
      listenTarget.removeEventListener('touchmove', handleTouchMove);
      listenTarget.removeEventListener('touchend', easeBackToZero);
      listenTarget.removeEventListener('touchcancel', easeBackToZero);
      mediaQuery?.removeEventListener?.('change', handleReducedMotionChange);
    };
  }, [disabled, target]);

  const style = useMemo(
    () => getOverscrollTransformStyle(offsetPx, isEasingBack),
    [offsetPx, isEasingBack]
  );

  return { offsetPx, isEasingBack, style };
}
