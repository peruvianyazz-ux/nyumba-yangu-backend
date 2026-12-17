import React from 'react';

export type GlassLevel = 1 | 2 | 3;

export type GlassPanelProps<T extends React.ElementType = 'div'> = {
  level?: GlassLevel;
  as?: T;
  className?: string;
  children?: React.ReactNode;
} & Omit<React.ComponentPropsWithoutRef<T>, 'as' | 'className' | 'children'>;

const LEVEL_CLASS: Record<GlassLevel, string> = {
  1: 'maze-glass-panel maze-glass-l1',
  2: 'maze-glass-panel maze-glass-l2',
  3: 'maze-glass-panel maze-glass-l3',
};

const HAS_ROUNDED_RE = /(?:^|\s)(?:[a-z]+:)*rounded(?:-[^\s]+)?(?:\s|$)/;

export function GlassPanel<T extends React.ElementType = 'div'>({
  level = 1,
  as,
  className = '',
  children,
  ...rest
}: GlassPanelProps<T>) {
  const Component = (as || 'div') as React.ElementType;
  const levelClass = LEVEL_CLASS[level] ?? LEVEL_CLASS[1];
  const radiusClass = HAS_ROUNDED_RE.test(className) ? '' : 'rounded-[20px]';
  const mergedClassName = [levelClass, radiusClass, className].filter(Boolean).join(' ');

  return (
    <Component className={mergedClassName} {...rest}>
      {children}
    </Component>
  );
}
