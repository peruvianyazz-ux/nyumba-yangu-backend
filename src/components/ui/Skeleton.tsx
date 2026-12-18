import React from 'react';

export interface SkeletonProps {
  className?: string;
  reducedMotion?: boolean;
}

export function Skeleton({ className = 'h-4 w-full', reducedMotion = false }: SkeletonProps) {
  const animationClass = reducedMotion ? 'animate-none' : 'animate-pulse motion-reduce:animate-none';
  return (
    <div
      aria-hidden="true"
      className={`rounded-[var(--maze-radius-tile)] bg-[var(--maze-surface-muted)] ${animationClass} ${className}`}
    />
  );
}
