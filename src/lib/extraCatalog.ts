import { useEffect, useState } from 'react';
import type { ExtraCatalogItem } from '../shared/types.ts';

import { CATALOG_DEPARTMENTS } from '../shared/kenyaCatalog500k.ts';

const DB_NAME = 'maze_catalog_cache_v1';
const STORE_NAME = 'catalog';
const CACHE_KEY = 'kenya-catalog-extra-1000:v1';
const LS_FALLBACK_KEY = 'maze_extra_catalog_v1';

export type MarketplaceDepartment =
  | 'All'
  | 'Shopping'
  | 'Travelling & Transport'
  | 'Building & Construction'
  | 'Electronics'
  | 'Clothes & Shoes'
  | 'Fashion'
  | 'Utilities & Tools'
  | 'School'
  | 'Events & Planners'
  | 'Furniture'
  | 'Home Accessories'
  | 'Kitchen'
  | 'Food'
  | 'Groceries'
  | 'Services'
  | 'Real Estate'
  | 'ISPs'
  | 'Energy'
  | 'Wholesalers & Distributors'
  | 'Agrovet & Farm'
  | 'Pharmacy & Chemists';

export const MARKETPLACE_DEPARTMENTS: ReadonlyArray<{
  id: MarketplaceDepartment;
  label: string;
}> = [
  { id: 'All', label: 'All' },
  ...(CATALOG_DEPARTMENTS as ReadonlyArray<Exclude<MarketplaceDepartment, 'All'>>).map((dept) => ({
    id: dept,
    label: dept,
  })),
  { id: 'Real Estate', label: 'Real Estate' },
];

export function mapRawDepartment(
  deptOrCat?: string | null,
  title?: string | null
): Exclude<MarketplaceDepartment, 'All'> {
  const dept = (deptOrCat || '').trim().toLowerCase();
  const item = (title || '').trim().toLowerCase();
  const raw = `${dept} ${item}`.trim();

  // 1. Exact or explicit department labels first
  if (dept === 'shopping' || /pantry & kitchen|cleaning & laundry|bath & personal care|medicine|subscriptions/.test(dept)) {
    return 'Shopping';
  }
  if (dept === 'travelling & transport' || /transport|matatu|bus fare|sgr|commute/.test(dept)) {
    return 'Travelling & Transport';
  }
  if (dept === 'building & construction' || /hardware & construction|construction|building/.test(dept)) {
    return 'Building & Construction';
  }
  if (dept === 'electronics') {
    return 'Electronics';
  }
  if (dept === 'clothes & shoes' || dept === 'clothes' || /shoes & footwear|^shoes$/.test(dept)) {
    return 'Clothes & Shoes';
  }
  if (dept === 'fashion' || /clothes & fashion|accessories & jewellery/.test(dept)) {
    return 'Fashion';
  }
  if (dept === 'utilities & tools' || dept === 'utilities' || dept === 'tools' || dept === 'hardware') {
    return 'Utilities & Tools';
  }
  if (dept === 'school' || /textbook|stationery|academic/.test(dept)) {
    return 'School';
  }
  if (dept === 'events & planners' || /events & planners|tent hire|catering hire/.test(dept)) {
    return 'Events & Planners';
  }
  if (dept === 'furniture') {
    return 'Furniture';
  }
  if (dept === 'home accessories' || dept === 'beddings' || dept === 'home & essentials') {
    return 'Home Accessories';
  }
  if (dept === 'kitchen' || /cutlery|crockery|cookware/.test(dept)) {
    return 'Kitchen';
  }
  if (dept === 'food' || /fast food & restaurant|fast food & dining|^dining$/.test(dept)) {
    return 'Food';
  }
  if (dept === 'groceries' || /farm produce|fresh produce/.test(dept)) {
    return 'Groceries';
  }
  if (dept === 'services' || /salon|barber|repair|laundry service/.test(dept)) {
    return 'Services';
  }
  if (dept === 'real estate' || /real estate|property|lettings|apartments|rentals/.test(dept)) {
    return 'Real Estate';
  }
  if (dept === 'isps' || dept === 'isp' || /\b(isp|fiber|fibre|broadband|wisp|hotspot|mbps)\b/.test(dept)) {
    return 'ISPs';
  }
  if (dept === 'energy' || /\b(energy|petroleum|solar|fuel|lpg|diesel|petrol|inverter)\b/.test(dept)) {
    return 'Energy';
  }
  if (
    dept === 'wholesalers & distributors' ||
    /\b(wholesal|distribut|bale|master carton|cash & carry|cash and carry|godown|depot supply)\b/.test(dept)
  ) {
    return 'Wholesalers & Distributors';
  }
  if (
    dept === 'agrovet & farm' ||
    /\b(agrovet|agro-vet|fertilizer|dap|can|npk|herbicide|pesticide|acaricide|dewormer|dairy meal|layers mash|knapsack sprayer|certified seed)\b/.test(dept)
  ) {
    return 'Agrovet & Farm';
  }
  if (
    dept === 'pharmacy & chemists' ||
    /\b(pharmacy|chemist|antibiotic|amoxicillin|paracetamol|azithromycin|omeprazole|ors|glucometer|bp monitor|first aid|prescription)\b/.test(dept)
  ) {
    return 'Pharmacy & Chemists';
  }

  // 2. Real Estate & Property
  if (
    /\b(bedsitter|studio apartment|1 bedroom|2 bedroom|3 bedroom|maisonette|townhouse|villa|duplex|penthouse|short stay|furnished apartment|office space|plot for sale|house for rent|house for sale|land for sale|real estate|monthly rent)\b/i.test(
      raw
    )
  ) {
    return 'Real Estate';
  }

  // 2b. ISPs & Broadband
  if (
    /\b(home fiber|ftth|mbps|wisp|hotspot voucher|hotspot pass|unlimited fiber|faiba|safaricom fiber|zuku fiber|poa internet|broadband plan)\b/i.test(
      raw
    )
  ) {
    return 'ISPs';
  }

  // 2c. Energy, Petroleum & Solar Systems
  if (
    /\b(super petrol|v-power|automotive gas oil|diesel pump|kerosene|hybrid inverter|lifepo4|solar installation|5kva solar|3kva solar|monocrystalline solar|550w panel)\b/i.test(
      raw
    )
  ) {
    return 'Energy';
  }

  // 2d. Agrovet & Farm Inputs
  if (
    /\b(dap planting|can top-dressing|npk 17-17-17|fertilizer|hybrid h614|dairy meal|layers mash|starter mash|dewormer|albendazole|acaricide|amitraz|triatix|knapsack sprayer|certified.*seed)\b/i.test(
      raw
    )
  ) {
    return 'Agrovet & Farm';
  }

  // 2e. Pharmacy & Chemists
  if (
    /\b(paracetamol|ibuprofen|amoxicillin|azithromycin|omeprazole|cetirizine|coartem|oral rehydration|glucometer|bp monitor|pulse oximeter|crepe bandage|pharmacy|chemist)\b/i.test(
      raw
    )
  ) {
    return 'Pharmacy & Chemists';
  }

  // 3. Travel & Transport
  if (/\b(matatu|boda|tuktuk|tuk-tuk|sgr|madaraka express|shuttle|stage fare|bus fare|coach|express fare)\b/i.test(raw)) {
    return 'Travelling & Transport';
  }

  // 3. Services
  if (
    /\b(salon|kinyozi|barber|braids|haircut|manicure|pedicure|tailor|cobbler|dry[- ]?clean|plumbing fix|electrical fix|screen repair|laptop repair|car wash|hair styling|dreadlocks)\b/i.test(
      raw
    )
  ) {
    return 'Services';
  }

  // 4. Events & Planners
  if (/\b(gazebo|chiavari|banquet|chafing dish|pa system|event tent|ruracio|wedding decor|tent hire|events)\b/i.test(raw)) {
    return 'Events & Planners';
  }

  // 5. School
  if (/\b(textbook|cbc|kcse|kpsea|klb|longhorn|exercise book|geometrical set|scientific calculator|boarding box|school backpack|kamusi|dictionary)\b/i.test(raw)) {
    return 'School';
  }

  // 6. Electronics
  if (
    /\b(smartphone|samsung|iphone|tecno|infinix|xiaomi|redmi|oppo|itel|smart tv|led tv|hisense|tcl|vitron|syinix|refrigerator|fridge|microwave|laptop|router|solar panel|power bank|earbuds|woofer|soundbar)\b/i.test(
      raw
    )
  ) {
    return 'Electronics';
  }

  // 7. Furniture
  if (/\b(mattress|vitafoam|silentnight|bobmil|bed frame|sofa|chesterfield|dining table|dining set|wardrobe|tv console|coffee table|office chair|shoe rack)\b/i.test(raw)) {
    return 'Furniture';
  }

  // 8. Home Accessories
  if (/\b(duvet|bedsheet|blanket|curtain|sheer|carpet|center rug|mosquito net|standing mirror|wall mirror|pillow|mattress protector|bath towel)\b/i.test(raw)) {
    return 'Home Accessories';
  }

  // 9. Kitchen (cutlery, crockery & cookware)
  if (/\b(sufuria|casserole|dinnerware|plates set|cutlery|spoon & fork|tea flask|vacuum flask|hotpot|pressure cooker|pitcher|rolling board|mwiko|knife set|chopping board)\b/i.test(raw)) {
    return 'Kitchen';
  }

  // 10. Building & Construction
  if (
    /\b(cement|bamburi|simba|savannah|mabati|rebar|steel bar|ballast|river sand|foundation stone|cabro|plywood|mdf|gypsum|cypress timber|paint|crown|duracoat|water tank|ppr pipe|pvc pipe|ceramic floor tile|porcelain|electrical cable)\b/i.test(
      raw
    )
  ) {
    return 'Building & Construction';
  }

  // 11. Utilities & Tools
  if (
    /\b(lpg|cooking gas|progas|k-gas|totalgaz|jikokoa|water dispenser|hammer drill|angle grinder|claw hammer|spanner|wheelbarrow|jembe|panga|knapsack sprayer|padlock|extension strip|step ladder)\b/i.test(
      raw
    )
  ) {
    return 'Utilities & Tools';
  }

  // 12. Fashion (accessories & jewellery)
  if (
    /\b(wristwatch|watch|leather belt|sunglasses|handbag|crossbody bag|suitcase|maasai.*necklace|earrings|perfume|eau de parfum|cufflinks|fascinator|braids|lace wig)\b/i.test(
      raw
    )
  ) {
    return 'Fashion';
  }

  // 13. Clothes & Shoes
  if (
    /\b(shoe|footwear|sneaker|trainer|boot|gumboot|sandal|akala|heel|pump|loafer|clog|croc|bata|toughees|t-shirt|polo shirt|shirt|jeans|trouser|chino|hoodie|dress|blazer|jacket|kitenge|shuka|socks|underwear|uniform)\b/i.test(
      raw
    )
  ) {
    return 'Clothes & Shoes';
  }

  // 14. Fresh Farm Produce & Loose Cereals (Groceries — mama mboga & open markets)
  if (
    /\b(loose .*beans|loose .*ndengu|loose .*maize|loose .*rice|open tin|fresh farm eggs|kienyeji eggs|tray of 30|shangi|irish potatoes|ripe .*tomatoes|red bulb onions|sukuma wiki|spinach|cabbage|dhania|hoho|avocado|mango|matoke|banana|omena|loose)\b/i.test(
      raw
    )
  ) {
    return 'Groceries';
  }

  // 15. Packaged Supermarket Staples (must check BEFORE Food so "Chapati Flour" or "Pilau Masala" stays Shopping)
  if (
    /\b(baking flour|wheat flour|maize flour|corn flour|self[- ]raising|all[- ]purpose|atta|flour|unga|jogoo|pembe|exe|soko|ajab|pishori rice|basmati rice|sugar|kabras|mumias|cooking oil|fresh fri|elianto|salit|kasuku|blue band|salt|kensalt|masala|royco|uht milk|brookside|fresha|ketepa|kericho|nescafe|bread|supaloaf|broadways|omo|ariel|sunlight|jik|dettol|velvex|colgate|pampers|geisha|vaseline)\b/i.test(
      raw
    )
  ) {
    return 'Shopping';
  }

  // 16. Prepared Ready Food (Restaurants, Fast Food & Cafe Drinks)
  if (
    /\b(fast food|restaurant|nyama choma|mbuzi|pilau|biryani|samosa|mandazi|chapati|rolex|mutura|githeri|mukimo|galitos|kfc|burger|cheeseburger|pizza|chips masala|bhajia|viazi karai|shawarma|sugarcane juice|dawa|espresso|latte|milkshake|tilapia.*ugali|fried chicken|combo|platter)\b/i.test(
      raw
    )
  ) {
    return 'Food';
  }

  return 'Shopping';
}

function openCatalogDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open catalog DB'));
  });
}

async function readIdbCache(): Promise<ExtraCatalogItem[] | null> {
  try {
    const db = await openCatalogDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(CACHE_KEY);
      getReq.onsuccess = () => {
        db.close();
        const val = getReq.result;
        resolve(Array.isArray(val) && val.length > 0 ? (val as ExtraCatalogItem[]) : null);
      };
      getReq.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    try {
      const raw = localStorage.getItem(LS_FALLBACK_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as ExtraCatalogItem[]) : null;
    } catch {
      return null;
    }
  }
}

async function writeIdbCache(items: ExtraCatalogItem[]): Promise<void> {
  try {
    const db = await openCatalogDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(items, CACHE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    try {
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(items));
    } catch {
      // Ignore quota exceeded on restricted private modes
    }
  }
}

let inMemoryCatalog: ExtraCatalogItem[] | null = null;
let inflightLoad: Promise<ExtraCatalogItem[]> | null = null;

export async function loadExtraKenyanCatalog(): Promise<ExtraCatalogItem[]> {
  if (inMemoryCatalog && inMemoryCatalog.length > 0) return inMemoryCatalog;
  if (inflightLoad) return inflightLoad;

  inflightLoad = (async () => {
    const cached = await readIdbCache();
    if (cached && cached.length > 0) {
      inMemoryCatalog = cached;
      return cached;
    }
    try {
      const resp = await fetch('/data/kenya-catalog-extra-1000.json', {
        cache: 'force-cache',
      });
      if (!resp.ok) return [];
      const data = (await resp.json()) as unknown;
      if (!Array.isArray(data)) return [];
      const valid = data as ExtraCatalogItem[];
      inMemoryCatalog = valid;
      void writeIdbCache(valid);
      return valid;
    } catch {
      return [];
    } finally {
      inflightLoad = null;
    }
  })();

  return inflightLoad;
}

export function useExtraKenyanCatalog(): {
  items: ExtraCatalogItem[];
  loading: boolean;
} {
  const [items, setItems] = useState<ExtraCatalogItem[]>(() => inMemoryCatalog || []);
  const [loading, setLoading] = useState(() => !inMemoryCatalog);

  useEffect(() => {
    let active = true;
    if (inMemoryCatalog) {
      setItems(inMemoryCatalog);
      setLoading(false);
      return;
    }
    loadExtraKenyanCatalog().then((loaded) => {
      if (!active) return;
      setItems(loaded);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  return { items, loading };
}
