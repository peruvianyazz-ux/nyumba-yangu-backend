import { useEffect, useState } from 'react';
import type { ExtraCatalogItem } from '../shared/types.ts';

const DB_NAME = 'maze_catalog_cache_v1';
const STORE_NAME = 'catalog';
const CACHE_KEY = 'kenya-catalog-extra-1000:v1';
const LS_FALLBACK_KEY = 'maze_extra_catalog_v1';

export type MarketplaceDepartment =
  | 'All'
  | 'Groceries'
  | 'Hardware'
  | 'Clothes & Fashion'
  | 'Shoes'
  | 'Fast Food & Dining';

export const MARKETPLACE_DEPARTMENTS: ReadonlyArray<{
  id: MarketplaceDepartment;
  label: string;
}> = [
  { id: 'All', label: 'All' },
  { id: 'Groceries', label: 'Groceries' },
  { id: 'Hardware', label: 'Hardware' },
  { id: 'Clothes & Fashion', label: 'Clothes & Fashion' },
  { id: 'Shoes', label: 'Shoes' },
  { id: 'Fast Food & Dining', label: 'Fast Food & Dining' },
];

export function mapRawDepartment(
  deptOrCat?: string | null,
  title?: string | null
): Exclude<MarketplaceDepartment, 'All'> {
  const dept = (deptOrCat || '').trim().toLowerCase();
  const item = (title || '').trim().toLowerCase();
  const raw = `${dept} ${item}`.trim();

  // 1. Respect explicit department labels first
  if (/^hardware|^tools/.test(dept) || /hardware & construction/.test(dept)) {
    return 'Hardware';
  }
  if (/^shoes|^footwear/.test(dept) || /shoes & footwear/.test(dept)) {
    return 'Shoes';
  }
  if (/^clothes|^fashion/.test(dept) || /clothes & fashion/.test(dept)) {
    return 'Clothes & Fashion';
  }
  if (/fast food & restaurant|fast food & dining|^dining/.test(dept)) {
    return 'Fast Food & Dining';
  }
  if (/groceries|pantry|cleaning|laundry|bath|personal care|medicine|beddings|utilities/.test(dept)) {
    return 'Groceries';
  }

  // 2. Hardware & Construction keywords
  if (
    /hardware|construction|cement|mabati|rebar|steel|plumbing|ppr|hdpe|paint|crown|duracoat|timber|plywood|mdf|tile|drill|grinder|hammer|wrench|spanner|weld|padlock|conduit|breaker|socket|inverter|solar|pump|sand|ballast|cabro|tarpaulin|tools|wheelbarrow|ladder/i.test(
      raw
    )
  ) {
    return 'Hardware';
  }

  // 3. Shoes & Footwear keywords
  if (
    /shoe|footwear|sneaker|trainer|boot|gumboot|sandal|akala|heel|pump|loafer|slipper|clog|croc|cleat|bata|toughees|oxford|brogue|moccasin/i.test(
      raw
    )
  ) {
    return 'Shoes';
  }

  // 4. Baking / Cooking Ingredients & Staple Groceries MUST match BEFORE prepared dishes
  //    (e.g. "Chapati Baking Flour", "Pilau Masala", "Chicken Cube / Royco")
  if (
    /\b(baking flour|wheat flour|maize flour|corn flour|self[- ]raising|all[- ]purpose|atta|flour|unga|wimbi|uji|millet|sorghum|cassava|oats|rice|pishori|basmati|sugar|cooking oil|vegetable oil|yeast|baking powder|salt|masala|spice|mchuzi|royco|milk|yoghurt|mala|ghee|margarine|butter|bread|eggs|ketepa|nescafe)\b/i.test(
      raw
    )
  ) {
    return 'Groceries';
  }

  // 5. Fast Food & Prepared Restaurant Dishes
  if (
    /\b(fast food|restaurant|dining|nyama choma|mbuzi|pilau|biryani|samosa|mandazi|chapati|rolex|mutura|githeri|mukimo|matoke|galitos|kfc|burger|cheeseburger|pizza|fries|chips|shawarma|java house|artcaffe|cj's|subway|milkshake|waffle|croissant|steak|calamari|prawn|noodle wok|tikka|curry|bhajia|kenchic|combo|platter|fried chicken|roast chicken|chicken wings)\b/i.test(
      raw
    )
  ) {
    return 'Fast Food & Dining';
  }

  // 6. Clothes & Fashion
  if (
    /clothes|fashion|shirt|tee|t-shirt|polo|jeans|trouser|chino|jogger|hoodie|jacket|sweater|cardigan|blazer|dress|skirt|blouse|suit|necktie|socks|boxer|brief|panties|bra|pajama|kanzu|kikoy|shuka|kitenge|leso|khanga|hijab|abaya|maternity|uniform|hat|cap|backpack|sling bag/i.test(
      raw
    )
  ) {
    return 'Clothes & Fashion';
  }

  return 'Groceries';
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
