import heroHomePantry from '../assets/images/hero_home_pantry_1796048321710.jpg';
import heroPosCounter from '../assets/images/hero_pos_counter_1796048322251.jpg';
import heroFreshMarket from '../assets/images/hero_fresh_market_1796047339987.jpg';
import heroBusinessStore from '../assets/images/hero_business_store_1796047340431.jpg';
import catProduce from '../assets/images/cat_produce_1796048322302.jpg';
import catPantry from '../assets/images/cat_pantry_1796048321802.jpg';
import catDairyBreakfast from '../assets/images/cat_dairy_breakfast_1796048323069.jpg';
import catHomeCare from '../assets/images/cat_home_care_1796048322739.jpg';

export const VISUAL_BANNERS = {
  homePantry: heroHomePantry,
  posCounter: heroPosCounter,
  freshMarket: heroFreshMarket,
  businessStore: heroBusinessStore,
} as const;

export interface ProductVisual {
  image: string;
  label: string;
  tintClass: string;
  textClass: string;
}

const PRODUCE_RE =
  /tomato|onion|potato|banana|matoke|mango|avocado|sukuma|kale|spinach|cabbage|carrot|capsicum|hoho|pepper|coriander|dhania|french bean|pea|courgette|zucchini|eggplant|pawpaw|papaya|pineapple|watermelon|orange|lemon|lime|apple|ginger|garlic|arrowroot|nduma|fruit|veg/i;

const DAIRY_BREAKFAST_RE =
  /milk|uht|mala|yoghurt|egg|butter|margarine|blue band|cheese|cream|ghee|paneer|bread|bun|roll|biscuit|cracker|tea|ketepa|coffee|nescafe|chocolate|oats|cornflake|weetabix|honey|jam|peanut butter|spread|juice|water|soda|squash|tangawizi/i;

const HOME_CARE_RE =
  /detergent|ariel|omo|soap|geisha|bleach|jik|dishwash|sunlight|sponge|steel wool|cloth|floor|dettol|toilet|harpic|tissue|paper|velvex|glass|spray|polish|air freshener|trash|bin|broom|mop|glove|peg|basket|shoe|pest|doom|toothpaste|colgate|brush|lotion|nivea|vaseline|petroleum|deodorant|sanitary|always|diaper|pampers|shampoo|garnier|panadol|paracetamol|tablet|syrup|bandage|plaster|antiseptic|gas|progas|totalenergies|charcoal|foil|cling|bulb|battery|extension|surge|powermax|charger|cable|duvet|sheet|blanket|pillow|towel|shirt|trouser|shoe|hammer|drill|wrench/i;

export function resolveProductVisual(
  productName?: string | null,
  category?: string | null
): ProductVisual {
  const name = (productName || '').trim();
  const cat = (category || '').trim();

  if (PRODUCE_RE.test(name) || /produce|fruit|veg/i.test(cat)) {
    return {
      image: catProduce,
      label: 'Fresh Produce',
      tintClass: 'bg-[#ECF9F0] border-[#BCE6C6]',
      textClass: 'text-[#248F3B]',
    };
  }

  if (DAIRY_BREAKFAST_RE.test(name) || /dairy|breakfast|beverage|bakery/i.test(cat)) {
    return {
      image: catDairyBreakfast,
      label: 'Dairy & Breakfast',
      tintClass: 'bg-[#EEF4FC] border-[#C9DCF8]',
      textClass: 'text-[#1F5FCF]',
    };
  }

  if (
    HOME_CARE_RE.test(name) ||
    /cleaning|laundry|bath|personal|home|medicine|electronics|beddings|clothes|tools|utilities/i.test(
      cat
    )
  ) {
    return {
      image: catHomeCare,
      label: 'Home & Personal Care',
      tintClass: 'bg-[#F1F5F9] border-slate-200',
      textClass: 'text-slate-700',
    };
  }

  return {
    image: catPantry,
    label: 'Pantry & Staples',
    tintClass: 'bg-[#FEF6E8] border-amber-200/80',
    textClass: 'text-amber-900',
  };
}

export function resolveAdBannerImage(
  title?: string | null,
  description?: string | null,
  explicitImage?: string | null
): string {
  const trimmed = (explicitImage || '').trim();
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(trimmed)
  ) {
    return trimmed;
  }
  const text = `${title || ''} ${description || ''}`;
  if (/pampers|diaper|dettol|vaseline|soap|care|clean|gas|cylinder|lpg/i.test(text)) {
    return catHomeCare;
  }
  if (/milk|dairy|brookside|egg|bread|tea|coffee|breakfast/i.test(text)) {
    return catDairyBreakfast;
  }
  if (/tomato|veg|fruit|produce|fresh/i.test(text)) {
    return catProduce;
  }
  if (/rice|unga|flour|oil|sugar|pantry|bundle/i.test(text)) {
    return catPantry;
  }
  return heroBusinessStore;
}

export interface ShowcaseCategoryTile {
  id: string;
  title: string;
  subtitle: string;
  categoryFilter: string;
  searchQuery: string;
  image: string;
  cardBg: string;
}

export const SHOWCASE_CATEGORY_TILES: ShowcaseCategoryTile[] = [
  {
    id: 'produce',
    title: 'Fresh Produce',
    subtitle: 'Veg, greens & fruits',
    categoryFilter: 'Pantry & Kitchen',
    searchQuery: 'Tomatoes',
    image: catProduce,
    cardBg: 'bg-[#ECF9F0]/90 border-[#BCE6C6]/80 hover:border-[#2EAB48]',
  },
  {
    id: 'pantry',
    title: 'Pantry & Grains',
    subtitle: 'Unga, rice, oil & sugar',
    categoryFilter: 'Pantry & Kitchen',
    searchQuery: '',
    image: catPantry,
    cardBg: 'bg-[#FEF8EC]/90 border-amber-200/80 hover:border-amber-400',
  },
  {
    id: 'dairy',
    title: 'Dairy & Tea',
    subtitle: 'Milk, eggs & bread',
    categoryFilter: 'Pantry & Kitchen',
    searchQuery: 'Milk',
    image: catDairyBreakfast,
    cardBg: 'bg-[#EEF4FC]/95 border-[#C7DCFA] hover:border-[#1F5FCF]',
  },
  {
    id: 'homecare',
    title: 'Home & Care',
    subtitle: 'Laundry, bath & soap',
    categoryFilter: 'Cleaning & Laundry',
    searchQuery: '',
    image: catHomeCare,
    cardBg: 'bg-[#F2F5FA]/95 border-slate-200/90 hover:border-slate-400',
  },
];
