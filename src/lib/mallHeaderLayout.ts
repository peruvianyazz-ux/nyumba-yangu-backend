export const MALL_HEADER_TITLE = 'Maze Mall';
export const MALL_HEADER_MOTTO = 'Shop Smart. Live Better';
export const MALL_HEADER_HEIGHT_CLASS = 'h-14 sm:h-16';
export const MALL_HEADER_SPACER_CLASS = 'h-[72px]';

export function getMallHeaderLayoutClasses(collapsed: boolean): {
  barClassName: string;
  brandBlockClassName: string;
  mottoClassName: string;
} {
  // Layout height is intentionally invariant across expanded/collapsed states
  // to prevent scroll flutter. Only transform and opacity change on collapse.
  const barClassName = [
    'px-3 sm:px-5 lg:px-8 flex items-center justify-between gap-1.5 sm:gap-2.5 flex-nowrap overflow-hidden',
    MALL_HEADER_HEIGHT_CLASS,
  ].join(' ');

  const brandBlockClassName = [
    'min-w-0 flex flex-col justify-center overflow-hidden transition-transform duration-200 ease-[var(--maze-ease)] motion-reduce:transition-none',
    collapsed ? 'translate-y-[4px]' : 'translate-y-0',
  ].join(' ');

  const mottoClassName = [
    'block whitespace-nowrap truncate text-[10px] font-medium text-[var(--maze-text-muted)] leading-tight transition-[opacity,transform] duration-200 ease-[var(--maze-ease)] motion-reduce:transition-none',
    collapsed ? 'opacity-0 -translate-y-1 pointer-events-none' : 'opacity-100 translate-y-0',
  ].join(' ');

  return { barClassName, brandBlockClassName, mottoClassName };
}

export function getCollapsibleBannerClassName(collapsed: boolean): string {
  return [
    'origin-top transition-[transform,opacity] duration-200 ease-[var(--maze-ease)] motion-reduce:transition-none',
    collapsed
      ? 'opacity-0 -translate-y-2 scale-y-95 pointer-events-none'
      : 'opacity-100 translate-y-0 scale-y-100',
  ].join(' ');
}
