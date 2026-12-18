import { useEffect, useRef, useState } from 'react';

const COLLAPSE_SCROLL_Y = 80;
const EXPAND_SCROLL_Y = 24;
const EXPAND_SCROLL_UP_DELTA = 12;

/**
 * Pure hysteresis state transition for collapsing headers.
 * - Collapses only when scrollY > 80 and scrolling down.
 * - Expands only when scrollY < 24 or when scrolling up by more than 12px.
 */
export function nextCollapsedHeaderState(
  prevCollapsed: boolean,
  scrollY: number,
  lastScrollY: number
): boolean {
  if (!prevCollapsed) {
    if (scrollY > COLLAPSE_SCROLL_Y && scrollY > lastScrollY) {
      return true;
    }
    return false;
  }

  if (scrollY < EXPAND_SCROLL_Y || lastScrollY - scrollY > EXPAND_SCROLL_UP_DELTA) {
    return false;
  }

  return true;
}

/**
 * Tracks whether a fixed/sticky header should be visually collapsed using
 * hysteresis and requestAnimationFrame throttling.
 */
export function useCollapsingHeader(target?: HTMLElement | null): boolean {
  const [collapsed, setCollapsed] = useState(false);
  const collapsedRef = useRef(false);
  const lastScrollYRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const scrollTarget: HTMLElement | Window = target ?? window;
    const readScrollY = () =>
      target ? target.scrollTop : window.scrollY || window.pageYOffset || 0;

    lastScrollYRef.current = readScrollY();

    const handleScroll = () => {
      if (rafIdRef.current !== null) {
        return;
      }

      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null;
        const currentY = readScrollY();
        const next = nextCollapsedHeaderState(
          collapsedRef.current,
          currentY,
          lastScrollYRef.current
        );
        lastScrollYRef.current = currentY;

        if (next !== collapsedRef.current) {
          collapsedRef.current = next;
          setCollapsed(next);
        }
      });
    };

    scrollTarget.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      scrollTarget.removeEventListener('scroll', handleScroll);
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [target]);

  return collapsed;
}
