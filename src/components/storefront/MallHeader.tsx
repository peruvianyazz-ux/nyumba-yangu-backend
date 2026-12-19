import React from 'react';
import { Award, ChevronDown, Heart, MapPin, ShoppingBag, User, X } from 'lucide-react';
import mazeLogo from '../../assets/brand/maze-m.png';
import { FloatingNav } from '../ui/FloatingNav.tsx';
import { SearchWidget } from '../ui/SearchWidget.tsx';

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
      className="inline-flex items-center gap-2 text-left min-w-0 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)] rounded-xl"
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
        <span className={mottoClassName} aria-hidden={collapsed}>
          {MALL_HEADER_MOTTO}
        </span>
      </span>
    </button>
  );
};

export interface MallHeaderProps {
  collapsed: boolean;
  onHomeClick: () => void;
  onClose?: () => void;
  locationPillLabel: string;
  locationPickerOpen: boolean;
  onToggleLocationPicker: () => void;
  locationPickerRef?: React.RefObject<HTMLDivElement | null>;
  locationDropdown?: React.ReactNode;
  query: string;
  onQueryChange: (next: string) => void;
  onSearchSubmit: () => void;
  mobileSearchOpen: boolean;
  onMobileSearchOpenChange: (open: boolean) => void;
  wishlistOnly: boolean;
  wishlistCount: number;
  onToggleWishlist: () => void;
  savedVouchersCount: number;
  onOpenVouchers: () => void;
  totalBagCount: number;
  onOpenCart: () => void;
  isSignedIn?: boolean;
  shopperUsername?: string;
  onOpenLogin?: () => void;
}

export const MallHeader: React.FC<MallHeaderProps> = ({
  collapsed,
  onHomeClick,
  onClose,
  locationPillLabel,
  locationPickerOpen,
  onToggleLocationPicker,
  locationPickerRef,
  locationDropdown,
  query,
  onQueryChange,
  onSearchSubmit,
  mobileSearchOpen,
  onMobileSearchOpenChange,
  wishlistOnly,
  wishlistCount,
  onToggleWishlist,
  savedVouchersCount,
  onOpenVouchers,
  totalBagCount,
  onOpenCart,
  isSignedIn = false,
  shopperUsername = '',
  onOpenLogin,
}) => {
  const { barClassName, brandBlockClassName, mottoClassName } =
    getMallHeaderLayoutClasses(collapsed);

  return (
    <FloatingNav
      ariaLabel="Storefront navigation"
      barClassName={barClassName}
      spacerClassName={MALL_HEADER_SPACER_CLASS}
    >
      {/* Left: Brand lockup + Location pill */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-nowrap shrink">
        <button
          type="button"
          onClick={onHomeClick}
          className="inline-flex items-center gap-2 text-left min-w-0 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)] rounded-xl"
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
            <span className={mottoClassName} aria-hidden={collapsed}>
              {MALL_HEADER_MOTTO}
            </span>
          </span>
        </button>

        {/* Location Selector Pill */}
        <div className="relative min-w-0 shrink" ref={locationPickerRef}>
          <button
            type="button"
            onClick={onToggleLocationPicker}
            aria-expanded={locationPickerOpen}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 h-8 rounded-full bg-[var(--maze-surface-muted)] hover:opacity-90 text-xs font-medium text-[var(--maze-text)] transition-opacity motion-reduce:transition-none max-w-[120px] sm:max-w-[190px] whitespace-nowrap overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)]"
          >
            <MapPin className="w-3.5 h-3.5 text-[var(--maze-text-muted)] shrink-0" />
            <span className="truncate whitespace-nowrap">{locationPillLabel}</span>
            <ChevronDown className="w-3 h-3 text-[var(--maze-text-muted)] shrink-0" />
          </button>
          {locationDropdown}
        </div>
      </div>

      {/* Center: Inline Search Field with Search Button (>= 768px) */}
      <div className="hidden md:flex flex-1 min-w-0 max-w-[460px] mx-1.5">
        <SearchWidget
          variant="storefront"
          mode="inline"
          value={query}
          onChange={onQueryChange}
          onSubmit={onSearchSubmit}
          placeholder="Search products, brands, or stores..."
          label="Search products, brands, stores"
          ariaLabel="Search products, brands, or stores"
          clearButtonLabel="Clear search"
          className="w-full"
          trailingAction={
            <button
              type="button"
              onClick={onSearchSubmit}
              className="px-3 py-1 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-[11px] font-semibold shrink-0 whitespace-nowrap"
            >
              Search
            </button>
          }
        />
      </div>

      {/* Right: Search (mobile), Heart (wishlist), Vouchers (sm+), Cart badge, Account (md+), Close */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 flex-nowrap">
        <SearchWidget
          variant="storefront"
          mode="popover"
          compactTrigger
          popoverAlign="right"
          open={mobileSearchOpen}
          onOpenChange={onMobileSearchOpenChange}
          value={query}
          onChange={onQueryChange}
          onSubmit={onSearchSubmit}
          placeholder="Search products, brands, or stores..."
          label="Search"
          ariaLabel="Toggle search"
          clearButtonLabel="Clear search"
          className="md:hidden"
          trailingAction={
            <button
              type="button"
              onClick={onSearchSubmit}
              className="px-3 py-1 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-xs font-semibold shrink-0 whitespace-nowrap"
            >
              Search
            </button>
          }
        />

        <button
          type="button"
          onClick={onToggleWishlist}
          aria-label="Toggle saved wishlist items"
          title="Wishlist"
          className={`relative w-9 h-9 rounded-full shrink-0 flex items-center justify-center transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)] ${
            wishlistOnly
              ? 'bg-[var(--maze-accent)] text-[var(--maze-surface)]'
              : 'bg-[var(--maze-surface-muted)] text-[var(--maze-text)] hover:opacity-85'
          }`}
        >
          <Heart className={`w-4 h-4 ${wishlistOnly ? 'fill-current' : ''}`} />
          {wishlistCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-[9px] font-bold flex items-center justify-center tabular-nums">
              {wishlistCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenVouchers}
          aria-label="Vouchers and points"
          title="Vouchers & Points"
          className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-full shrink-0 whitespace-nowrap bg-[var(--maze-surface-muted)] text-xs font-medium text-[var(--maze-text)] hover:opacity-85 transition-opacity motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)]"
        >
          <Award className="w-3.5 h-3.5 text-[var(--maze-text-muted)] shrink-0" />
          <span>Vouchers</span>
          {savedVouchersCount > 0 && (
            <span className="px-1.5 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-[10px] font-semibold tabular-nums">
              {savedVouchersCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenCart}
          aria-label={`Open shopping cart with ${totalBagCount} items`}
          className="relative inline-flex items-center gap-1 h-9 px-2.5 sm:px-3 rounded-full shrink-0 whitespace-nowrap bg-[var(--maze-accent)] text-[var(--maze-surface)] text-xs font-semibold tabular-nums transition-opacity motion-reduce:transition-none hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)]"
        >
          <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">Cart</span>
          <span className="px-1.5 rounded-full bg-[var(--maze-surface)]/20 text-[10px] font-bold leading-tight">
            {totalBagCount}
          </span>
        </button>

        {onOpenLogin && (
          <button
            type="button"
            onClick={onOpenLogin}
            className="hidden lg:inline-flex items-center gap-1.5 h-9 px-3 rounded-full shrink-0 whitespace-nowrap bg-[var(--maze-surface-muted)] hover:opacity-85 text-xs font-semibold text-[var(--maze-text)] transition-opacity motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)]"
          >
            <User className="w-3.5 h-3.5 text-[var(--maze-text-muted)] shrink-0" />
            <span className="max-w-[90px] truncate">
              {isSignedIn && shopperUsername ? `@${shopperUsername}` : 'Sign in'}
            </span>
          </button>
        )}

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full shrink-0 bg-[var(--maze-surface-muted)] hover:opacity-85 flex items-center justify-center text-[var(--maze-text)] transition-opacity motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)]"
            title="Close Maze Mall"
            aria-label="Close Maze Mall"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </FloatingNav>
  );
};
