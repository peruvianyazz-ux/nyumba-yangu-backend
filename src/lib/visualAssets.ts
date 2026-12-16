import { resolveApiUrl } from './api.ts';
import heroHomePantry from '../assets/images/hero_home_pantry_1796048321710.jpg';
import heroPosCounter from '../assets/images/hero_pos_counter_1796048322251.jpg';
import heroFreshMarket from '../assets/images/hero_fresh_market_1796047339987.jpg';
import heroBusinessStore from '../assets/images/hero_business_store_1796047340431.jpg';
import mallOffersBanner from '../assets/images/mall_offers_banner_1796470955218.jpg';
import mallBundlesBanner from '../assets/images/mall_bundles_banner_1796470956232.jpg';
import mallFlashBanner from '../assets/images/mall_flash_banner_1796470956353.jpg';

export const VISUAL_BANNERS = {
  homePantry: heroHomePantry,
  posCounter: heroPosCounter,
  freshMarket: heroFreshMarket,
  businessStore: heroBusinessStore,
} as const;

export const MALL_CAMPAIGN_BANNERS = {
  offers: mallOffersBanner,
  bundles: mallBundlesBanner,
  flash: mallFlashBanner,
} as const;

export const CONSUMER_GALLERY_BANNERS = {
  cartAisle: '/assets/media/WhatsApp_Image_2026-12-02_at_07.56.23_b8d46960.jpeg',
  mallInterior: '/assets/media/WhatsApp_Image_2026-12-02_at_07.56.25_bac85426.jpeg',
  freshGroceryAisles: '/assets/media/WhatsApp_Image_2026-12-02_at_07.56.25__1__2be7f0b8.jpeg',
  luxuryShoppingBags: '/assets/media/WhatsApp_Image_2026-12-02_at_07.56.25__2__b9cf5779.jpeg',
  boutiqueBags: '/assets/media/WhatsApp_Image_2026-12-02_at_07.56.26_41b76510.jpeg',
  sunlitPromenade: '/assets/media/WhatsApp_Image_2026-12-02_at_07.56.26__1__254f3acf.jpeg',
} as const;

export function resolveAdBannerImage(
  title?: string | null,
  description?: string | null,
  explicitImage?: string | null
): string {
  const trimmed = (explicitImage || '').trim();
  if (/^\/(?:api\/media|r2)\//i.test(trimmed) && !trimmed.includes('..')) {
    return resolveApiUrl(trimmed);
  }
  if (/^\/assets\//i.test(trimmed) && !trimmed.includes('..') && !/\.svg(\?|$)/i.test(trimmed)) {
    return trimmed;
  }
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(trimmed)
  ) {
    return trimmed;
  }
  const text = `${title || ''} ${description || ''}`;
  if (/pampers|diaper|dettol|vaseline|soap|care|clean|gas|cylinder|lpg/i.test(text)) {
    return heroHomePantry;
  }
  if (/milk|dairy|brookside|egg|bread|tea|coffee|breakfast/i.test(text)) {
    return heroPosCounter;
  }
  if (/tomato|veg|fruit|produce|fresh/i.test(text)) {
    return heroFreshMarket;
  }
  if (/rice|unga|flour|oil|sugar|pantry|bundle/i.test(text)) {
    return heroHomePantry;
  }
  return heroBusinessStore;
}

export interface ShowcaseCategoryTile {
  id: string;
  title: string;
  subtitle: string;
  categoryFilter: string;
  searchQuery: string;
  sampleProduct: string;
  cardBg: string;
}

export const SHOWCASE_CATEGORY_TILES: ShowcaseCategoryTile[] = [
  {
    id: 'produce',
    title: 'Fresh Produce',
    subtitle: 'Veg, greens & fruits',
    categoryFilter: 'Pantry & Kitchen',
    searchQuery: 'Tomatoes',
    sampleProduct: 'Fresh Tomatoes',
    cardBg: 'bg-[#ECF9F0]/90 border-[#BCE6C6]/80 hover:border-[#2EAB48]',
  },
  {
    id: 'pantry',
    title: 'Pantry & Grains',
    subtitle: 'Maize flour, rice, oil & sugar',
    categoryFilter: 'Pantry & Kitchen',
    searchQuery: '',
    sampleProduct: 'White Maize Flour',
    cardBg: 'bg-[#FEF8EC]/90 border-amber-200/80 hover:border-amber-400',
  },
  {
    id: 'dairy',
    title: 'Dairy & Tea',
    subtitle: 'Milk, eggs & bread',
    categoryFilter: 'Pantry & Kitchen',
    searchQuery: 'Milk',
    sampleProduct: 'Fresh Whole Milk',
    cardBg: 'bg-[#EEF4FC]/95 border-[#C7DCFA] hover:border-[#1F5FCF]',
  },
  {
    id: 'homecare',
    title: 'Home & Care',
    subtitle: 'Laundry, bath & soap',
    categoryFilter: 'Cleaning & Laundry',
    searchQuery: '',
    sampleProduct: 'Bar Soap',
    cardBg: 'bg-[#F2F5FA]/95 border-slate-200/90 hover:border-slate-400',
  },
];
