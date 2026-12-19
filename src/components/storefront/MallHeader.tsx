import React from 'react';
import mazeLogo from '../../assets/brand/maze-m.png';

import {
  getCollapsibleBannerClassName,
  getMallHeaderLayoutClasses,
  MALL_HEADER_HEIGHT_CLASS,
  MALL_HEADER_MOTTO,
  MALL_HEADER_SPACER_CLASS,
  MALL_HEADER_TITLE,
} from '../../lib/mallHeaderLayout.ts';

export {
  getCollapsibleBannerClassName,
  getMallHeaderLayoutClasses,
  MALL_HEADER_HEIGHT_CLASS,
  MALL_HEADER_MOTTO,
  MALL_HEADER_SPACER_CLASS,
  MALL_HEADER_TITLE,
};

export interface MallHeaderBrandProps {
  collapsed: boolean;
  onHomeClick: () => void;
}

export const MallHeaderBrand: React.FC<MallHeaderBrandProps> = ({
  collapsed,
  onHomeClick,
}) => {
  const { brandBlockClassName, mottoClassName } = getMallHeaderLayoutClasses(collapsed);
  return (
    <button
      type="button"
      onClick={onHomeClick}
      className={`inline-flex items-center gap-2 text-left min-w-0 shrink-0 overflow-hidden transition-[max-width,opacity] duration-200 ease-[var(--maze-ease)] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)] rounded-xl ${collapsed ? "max-w-0 gap-0 opacity-0 pointer-events-none sm:max-w-[220px] sm:gap-2 sm:opacity-100 sm:pointer-events-auto" : "max-w-[220px] opacity-100"}`}
      aria-label="Maze Mall home"
    >
      <img
        src={mazeLogo}
        alt="Maze logo"
        className={`h-8 w-8 sm:h-9 sm:w-9 shrink-0 rounded-xl border border-[var(--maze-border)] object-contain transition-transform duration-200 ease-[var(--maze-ease)] motion-reduce:transition-none ${
          collapsed ? 'scale-90' : 'scale-100'
        }`}
      />
      <span className={brandBlockClassName}>
        <span className="block whitespace-nowrap truncate text-sm font-extrabold tracking-tight text-[var(--maze-text)] leading-tight">
          {MALL_HEADER_TITLE}
        </span>
        <span className={mottoClassName} aria-hidden={false}>
          {MALL_HEADER_MOTTO}
        </span>
      </span>
    </button>
  );
};
