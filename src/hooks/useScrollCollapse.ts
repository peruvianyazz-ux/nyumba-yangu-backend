import { useEffect, useRef, useState } from 'react';

interface UseScrollCollapseOptions {
  /** Scroll Y threshold in px before collapsing is allowed on scroll down */
  threshold?: number;
  /** Only collapse below this viewport width (default 1024px = mobile/tablet) */
  mobileMaxWidth?: number;
  /** Disable collapsing explicitly */
  disabled?: boolean;
}

/**
 * Collapses auxiliary info banners when scrolling down on mobile/tablet viewports,
 * while expanding cleanly on scroll-up or near top of page with a cooldown lock
 * to prevent layout-shift scroll bounce.
 */
export function useScrollCollapse(options: UseScrollCollapseOptions = {}): boolean {
  const { threshold = 80, mobileMaxWidth = 1024, disabled = false } = options;
  const [collapsed, setCollapsed] = useState(false);
  const lastYRef = useRef(0);
  const tickingRef = useRef(false);
  const cooldownUntilRef = useRef(0);

  useEffect(() => {
    if (disabled || typeof window === 'undefined') {
      setCollapsed(false);
      return;
    }

    lastYRef.current = window.scrollY || 0;

    const update = () => {
      tickingRef.current = false;
      if (window.innerWidth >= mobileMaxWidth) {
        setCollapsed(false);
        return;
      }
      const now = Date.now();
      const y = window.scrollY || 0;
      const delta = y - lastYRef.current;
      lastYRef.current = y;

      if (now < cooldownUntilRef.current) {
        return;
      }

      if (y <= 12) {
        setCollapsed((prev) => {
          if (prev) cooldownUntilRef.current = now + 350;
          return false;
        });
      } else if (delta > 16 && y > threshold) {
        setCollapsed((prev) => {
          if (!prev) cooldownUntilRef.current = now + 350;
          return true;
        });
      } else if (delta < -20) {
        setCollapsed((prev) => {
          if (prev) cooldownUntilRef.current = now + 350;
          return false;
        });
      }
    };

    const onScroll = () => {
      if (!tickingRef.current) {
        tickingRef.current = true;
        window.requestAnimationFrame(update);
      }
    };

    const onResize = () => {
      if (window.innerWidth >= mobileMaxWidth) {
        setCollapsed(false);
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [disabled, mobileMaxWidth, threshold]);

  return collapsed;
}
