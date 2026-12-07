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
 * while expanding cleanly on scroll-up or near top of page.
 */
export function useScrollCollapse(options: UseScrollCollapseOptions = {}): boolean {
  const { threshold = 52, mobileMaxWidth = 1024, disabled = false } = options;
  const [collapsed, setCollapsed] = useState(false);
  const lastYRef = useRef(0);
  const tickingRef = useRef(false);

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
      const y = window.scrollY || 0;
      const delta = y - lastYRef.current;

      if (y <= 20) {
        setCollapsed(false);
      } else if (delta > 10 && y > threshold) {
        setCollapsed(true);
      } else if (delta < -14) {
        setCollapsed(false);
      }

      lastYRef.current = y;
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
