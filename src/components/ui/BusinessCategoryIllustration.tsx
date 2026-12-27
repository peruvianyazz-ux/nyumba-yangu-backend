import React from 'react';
import {
  Apple,
  Armchair,
  BookOpen,
  Boxes,
  Building2,
  Bus,
  CalendarDays,
  CookingPot,
  Cross,
  Gem,
  Hammer,
  Home,
  Laptop,
  Scissors,
  ShoppingBasket,
  Sprout,
  Sun,
  Shirt,
  UtensilsCrossed,
  Wifi,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

const CATEGORY_ILLUSTRATIONS: Record<string, LucideIcon> = {
  Shopping: ShoppingBasket,
  Services: Scissors,
  'Travelling & Transport': Bus,
  Food: UtensilsCrossed,
  Groceries: Apple,
  'Building & Construction': Hammer,
  Electronics: Laptop,
  'Clothes & Shoes': Shirt,
  Fashion: Gem,
  Furniture: Armchair,
  'Home Accessories': Home,
  Kitchen: CookingPot,
  School: BookOpen,
  'Events & Planners': CalendarDays,
  'Utilities & Tools': Wrench,
  'Real Estate': Building2,
  ISPs: Wifi,
  Energy: Sun,
  'Wholesalers & Distributors': Boxes,
  'Agrovet & Farm': Sprout,
  'Pharmacy & Chemists': Cross,
};

interface BusinessCategoryIllustrationProps {
  verticalId: string;
  size?: 'xs' | 'sm' | 'md';
}

/** A category-specific vector drawing, not a vendor logo or generic selector glyph. */
export const BusinessCategoryIllustration: React.FC<BusinessCategoryIllustrationProps> = ({
  verticalId,
  size = 'sm',
}) => {
  const Icon = CATEGORY_ILLUSTRATIONS[verticalId] || ShoppingBasket;
  const dimensions = size === 'md' ? 'h-12 w-12 rounded-xl' : size === 'xs' ? 'h-6 w-6 rounded-md' : 'h-10 w-10 rounded-lg';
  const iconSize = size === 'md' ? 'h-6 w-6' : size === 'xs' ? 'h-3.5 w-3.5' : 'h-5 w-5';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] text-[var(--maze-text)] ${dimensions}`}
    >
      <Icon className={iconSize} strokeWidth={1.5} aria-hidden="true" />
    </span>
  );
};
