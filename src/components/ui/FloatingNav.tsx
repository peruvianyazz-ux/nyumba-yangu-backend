import React, { useEffect, useRef, useState } from 'react';
import { GlassPanel } from './GlassPanel.tsx';

export interface FloatingNavProps {
  children: React.ReactNode;
  className?: string;
  barClassName?: string;
  spacerClassName?: string;
  ariaLabel?: string;
}

export function FloatingNav({
  children,
  className = '',
  barClassName = '',
  spacerClassName = 'h-[70px]',
  ariaLabel,
}: FloatingNavProps) {
  const [scrolled, setScrolled] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const barWrapperRef = useRef<HTMLDivElement | null>(null);
  const spacerRef = useRef<HTMLDivElement | null>(null);

  // Detect > 8px scroll via an IntersectionObserver on an 8px top sentinel (no scroll listener).
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver !== 'function') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setScrolled(!entry.isIntersecting);
      },
      { threshold: 0 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  // Measure the fixed floating bar height so the in-flow spacer matches it across breakpoints.
  useEffect(() => {
    const wrapper = barWrapperRef.current;
    const spacer = spacerRef.current;
    if (!wrapper || !spacer) return;

    const syncHeight = () => {
      const h = Math.ceil(wrapper.getBoundingClientRect().height);
      if (h > 0) {
        spacer.style.setProperty('--floating-nav-h', `${h}px`);
        spacer.setAttribute('data-measured', 'true');
      }
    };

    syncHeight();

    if (typeof ResizeObserver !== 'function') {
      return;
    }
    const ro = new ResizeObserver(() => {
      syncHeight();
    });
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="relative w-full shrink-0">
      <div
        ref={sentinelRef}
        aria-hidden="true"
        data-floating-nav-sentinel=""
        className="pointer-events-none absolute top-0 left-0 right-0 h-[8px]"
      />

      <div
        ref={spacerRef}
        aria-hidden="true"
        data-floating-nav-spacer=""
        className={`maze-floating-nav-spacer w-full ${spacerClassName}`.trim()}
      />

      <div
        ref={barWrapperRef}
        className={`fixed top-0 inset-x-0 z-30 safe-top px-2 sm:px-4 pt-1.5 sm:pt-2 pb-1 pointer-events-none ${className}`.trim()}
      >
        <GlassPanel
          as="header"
          level={scrolled ? 3 : 2}
          data-scrolled={scrolled ? 'true' : 'false'}
          aria-label={ariaLabel}
          className={`pointer-events-auto maze-floating-nav rounded-2xl mx-auto w-full max-w-[1440px] text-[var(--text-1)] ${barClassName}`.trim()}
        >
          {children}
        </GlassPanel>
      </div>
    </div>
  );
}
