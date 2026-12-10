import { mapRawDepartment, type MarketplaceDepartment } from './extraCatalog.ts';

export type DepartmentTone = Exclude<MarketplaceDepartment, 'All'>;

export type ProductIconKey =
  | 'flour'
  | 'rice'
  | 'beans'
  | 'sugar'
  | 'salt'
  | 'cooking_oil'
  | 'milk'
  | 'bread'
  | 'egg'
  | 'tea'
  | 'tea_coffee'
  | 'noodles'
  | 'spice'
  | 'peanut_butter'
  | 'honey_jam'
  | 'water'
  | 'tomato'
  | 'onion'
  | 'potato'
  | 'greens'
  | 'banana'
  | 'mango_fruit'
  | 'meat'
  | 'fish'
  | 'sausage'
  | 'soap'
  | 'tissue'
  | 'toothpaste'
  | 'diaper'
  | 'medicine'
  | 'gas'
  | 'cement'
  | 'mabati'
  | 'steel'
  | 'nails'
  | 'timber'
  | 'paint'
  | 'pipe'
  | 'tank'
  | 'drill'
  | 'hammer'
  | 'wrench'
  | 'electric'
  | 'lock'
  | 'tile'
  | 'ladder'
  | 'shirt'
  | 'trousers'
  | 'dress'
  | 'jacket'
  | 'textile'
  | 'bag'
  | 'sneaker'
  | 'boot'
  | 'sandal'
  | 'heel'
  | 'burger'
  | 'pizza'
  | 'chicken'
  | 'fries'
  | 'pilau'
  | 'chapati'
  | 'pastry'
  | 'drink'
  | 'jembe'
  | 'phone'
  | 'tv_screen'
  | 'kettle'
  | 'transport_bus'
  | 'furniture_sofa'
  | 'service_scissors'
  | 'school_book'
  | 'watch_jewel'
  | 'real_estate_home'
  | 'basket';

export const DEFAULT_TRAVEL_TRANSPORT_THUMBNAIL =
  '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.55__1__a6cc4a3b.jpeg';

export interface ProductVisualSpec {
  iconKey: ProductIconKey;
  label: string;
  department: DepartmentTone;
  frameClass: string;
  badgeClass: string;
  defaultImageUrl?: string;
}

const DEPARTMENT_STYLES: Record<
  DepartmentTone,
  { frameClass: string; badgeClass: string }
> = {
  Shopping: {
    frameClass: 'bg-gradient-to-br from-emerald-50/95 via-lime-50/90 to-white border-emerald-200/80 shadow-xs',
    badgeClass: 'bg-emerald-500/12 text-emerald-800 border-emerald-200/70',
  },
  'Travelling & Transport': {
    frameClass: 'bg-gradient-to-br from-sky-50/95 via-cyan-50/90 to-white border-sky-200/80 shadow-xs',
    badgeClass: 'bg-sky-500/12 text-sky-900 border-sky-200/70',
  },
  'Building & Construction': {
    frameClass: 'bg-gradient-to-br from-amber-50/95 via-stone-50/90 to-white border-amber-200/80 shadow-xs',
    badgeClass: 'bg-amber-500/12 text-amber-900 border-amber-200/70',
  },
  Electronics: {
    frameClass: 'bg-gradient-to-br from-blue-50/95 via-slate-50/90 to-white border-blue-200/80 shadow-xs',
    badgeClass: 'bg-blue-500/12 text-blue-900 border-blue-200/70',
  },
  'Clothes & Shoes': {
    frameClass: 'bg-gradient-to-br from-indigo-50/95 via-sky-50/90 to-white border-indigo-200/80 shadow-xs',
    badgeClass: 'bg-indigo-500/12 text-indigo-900 border-indigo-200/70',
  },
  Fashion: {
    frameClass: 'bg-gradient-to-br from-fuchsia-50/95 via-purple-50/90 to-white border-fuchsia-200/80 shadow-xs',
    badgeClass: 'bg-purple-500/12 text-purple-800 border-purple-200/70',
  },
  'Utilities & Tools': {
    frameClass: 'bg-gradient-to-br from-orange-50/95 via-amber-50/90 to-white border-orange-200/80 shadow-xs',
    badgeClass: 'bg-orange-500/12 text-orange-900 border-orange-200/70',
  },
  School: {
    frameClass: 'bg-gradient-to-br from-blue-50/95 via-indigo-50/90 to-white border-blue-200/80 shadow-xs',
    badgeClass: 'bg-blue-500/12 text-blue-900 border-blue-200/70',
  },
  'Events & Planners': {
    frameClass: 'bg-gradient-to-br from-rose-50/95 via-amber-50/90 to-white border-rose-200/80 shadow-xs',
    badgeClass: 'bg-rose-500/12 text-rose-900 border-rose-200/70',
  },
  Furniture: {
    frameClass: 'bg-gradient-to-br from-teal-50/95 via-emerald-50/90 to-white border-teal-200/80 shadow-xs',
    badgeClass: 'bg-teal-500/12 text-teal-900 border-teal-200/70',
  },
  'Home Accessories': {
    frameClass: 'bg-gradient-to-br from-violet-50/95 via-purple-50/90 to-white border-violet-200/80 shadow-xs',
    badgeClass: 'bg-violet-500/12 text-violet-900 border-violet-200/70',
  },
  Kitchen: {
    frameClass: 'bg-gradient-to-br from-slate-50/95 via-zinc-50/90 to-white border-slate-200/80 shadow-xs',
    badgeClass: 'bg-slate-500/12 text-slate-800 border-slate-200/70',
  },
  Food: {
    frameClass: 'bg-gradient-to-br from-orange-50/95 via-rose-50/90 to-white border-orange-200/80 shadow-xs',
    badgeClass: 'bg-orange-500/12 text-orange-900 border-orange-200/70',
  },
  Groceries: {
    frameClass: 'bg-gradient-to-br from-lime-50/95 via-emerald-50/90 to-white border-lime-200/80 shadow-xs',
    badgeClass: 'bg-lime-600/12 text-lime-900 border-lime-300/70',
  },
  Services: {
    frameClass: 'bg-gradient-to-br from-cyan-50/95 via-indigo-50/90 to-white border-cyan-200/80 shadow-xs',
    badgeClass: 'bg-cyan-500/12 text-cyan-900 border-cyan-200/70',
  },
  'Real Estate': {
    frameClass: 'bg-gradient-to-br from-indigo-50/95 via-violet-50/90 to-white border-indigo-200/80 shadow-xs',
    badgeClass: 'bg-indigo-500/12 text-indigo-900 border-indigo-200/70',
  },
  ISPs: {
    frameClass: 'bg-gradient-to-br from-cyan-50/95 via-sky-50/90 to-white border-cyan-200/80 shadow-xs',
    badgeClass: 'bg-cyan-500/12 text-cyan-900 border-cyan-200/70',
  },
  Energy: {
    frameClass: 'bg-gradient-to-br from-yellow-50/95 via-amber-50/90 to-white border-yellow-200/80 shadow-xs',
    badgeClass: 'bg-yellow-500/12 text-yellow-900 border-yellow-200/70',
  },
  'Wholesalers & Distributors': {
    frameClass: 'bg-gradient-to-br from-slate-100/95 via-stone-50/90 to-white border-slate-300/80 shadow-xs',
    badgeClass: 'bg-slate-600/12 text-slate-900 border-slate-300/70',
  },
  'Agrovet & Farm': {
    frameClass: 'bg-gradient-to-br from-green-50/95 via-emerald-50/90 to-white border-green-300/80 shadow-xs',
    badgeClass: 'bg-green-600/12 text-green-900 border-green-300/70',
  },
  'Pharmacy & Chemists': {
    frameClass: 'bg-gradient-to-br from-teal-50/95 via-cyan-50/90 to-white border-teal-300/80 shadow-xs',
    badgeClass: 'bg-teal-600/12 text-teal-900 border-teal-300/70',
  },
};

interface PhraseVisualEntry {
  phrase: string;
  iconKey: ProductIconKey;
  label: string;
  department: DepartmentTone;
}

const RAW_PHRASE_RULES: PhraseVisualEntry[] = [
  // --- Baking, Flour & Cereals (Shopping) ---
  { phrase: 'self-raising wheat flour', iconKey: 'flour', label: 'Wheat Flour', department: 'Shopping' },
  { phrase: 'self raising wheat flour', iconKey: 'flour', label: 'Wheat Flour', department: 'Shopping' },
  { phrase: 'chapati baking flour', iconKey: 'flour', label: 'Baking Flour', department: 'Shopping' },
  { phrase: 'all-purpose wheat flour', iconKey: 'flour', label: 'Wheat Flour', department: 'Shopping' },
  { phrase: 'fortified maize meal', iconKey: 'flour', label: 'Maize Flour', department: 'Shopping' },
  { phrase: 'white maize flour', iconKey: 'flour', label: 'Maize Flour', department: 'Shopping' },
  { phrase: 'whole grain wimbi', iconKey: 'flour', label: 'Wimbi Flour', department: 'Shopping' },
  { phrase: 'baking flour', iconKey: 'flour', label: 'Baking Flour', department: 'Shopping' },
  { phrase: 'wheat flour', iconKey: 'flour', label: 'Wheat Flour', department: 'Shopping' },
  { phrase: 'maize flour', iconKey: 'flour', label: 'Maize Flour', department: 'Shopping' },
  { phrase: 'corn flour', iconKey: 'flour', label: 'Corn Flour', department: 'Shopping' },
  { phrase: 'wimbi flour', iconKey: 'flour', label: 'Wimbi Flour', department: 'Shopping' },
  { phrase: 'porridge flour', iconKey: 'flour', label: 'Porridge Flour', department: 'Shopping' },
  { phrase: 'atta mark', iconKey: 'flour', label: 'Atta Flour', department: 'Shopping' },
  { phrase: 'uji mix', iconKey: 'flour', label: 'Uji Mix', department: 'Shopping' },
  { phrase: 'jogoo', iconKey: 'flour', label: 'Maize Flour', department: 'Shopping' },
  { phrase: 'pembe', iconKey: 'flour', label: 'Flour & Unga', department: 'Shopping' },
  { phrase: 'soko', iconKey: 'flour', label: 'Maize Flour', department: 'Shopping' },
  { phrase: 'exe', iconKey: 'flour', label: 'Wheat Flour', department: 'Shopping' },
  { phrase: 'unga', iconKey: 'flour', label: 'Maize Flour', department: 'Shopping' },
  { phrase: 'flour', iconKey: 'flour', label: 'Flour Pack', department: 'Shopping' },
  { phrase: 'oats', iconKey: 'flour', label: 'Rolled Oats', department: 'Shopping' },

  // --- Rice & Pulses / Beans ---
  { phrase: 'loose mwea pishori rice', iconKey: 'rice', label: 'Loose Rice', department: 'Groceries' },
  { phrase: 'loose green grams', iconKey: 'beans', label: 'Loose Ndengu', department: 'Groceries' },
  { phrase: 'loose nyayo', iconKey: 'beans', label: 'Loose Beans', department: 'Groceries' },
  { phrase: 'loose yellow beans', iconKey: 'beans', label: 'Loose Beans', department: 'Groceries' },
  { phrase: 'mwea pishori rice', iconKey: 'rice', label: 'Pishori Rice', department: 'Shopping' },
  { phrase: 'basmati pishori rice', iconKey: 'rice', label: 'Pishori Rice', department: 'Shopping' },
  { phrase: 'pishori rice', iconKey: 'rice', label: 'Pishori Rice', department: 'Shopping' },
  { phrase: 'basmati rice', iconKey: 'rice', label: 'Basmati Rice', department: 'Shopping' },
  { phrase: 'biryani rice', iconKey: 'rice', label: 'Biryani Rice', department: 'Shopping' },
  { phrase: 'brown rice', iconKey: 'rice', label: 'Brown Rice', department: 'Shopping' },
  { phrase: 'white rice', iconKey: 'rice', label: 'White Rice', department: 'Shopping' },
  { phrase: 'yellow beans', iconKey: 'beans', label: 'Yellow Beans', department: 'Groceries' },
  { phrase: 'rosecoco beans', iconKey: 'beans', label: 'Rosecoco Beans', department: 'Groceries' },
  { phrase: 'nyayo beans', iconKey: 'beans', label: 'Nyayo Beans', department: 'Groceries' },
  { phrase: 'red kidney beans', iconKey: 'beans', label: 'Kidney Beans', department: 'Groceries' },
  { phrase: 'green grams', iconKey: 'beans', label: 'Green Grams', department: 'Groceries' },
  { phrase: 'green gram', iconKey: 'beans', label: 'Green Grams', department: 'Groceries' },
  { phrase: 'githeri mix', iconKey: 'beans', label: 'Githeri Mix', department: 'Groceries' },
  { phrase: 'maize grain', iconKey: 'beans', label: 'Dry Maize', department: 'Groceries' },
  { phrase: 'ndengu', iconKey: 'beans', label: 'Green Grams', department: 'Groceries' },
  { phrase: 'kamande', iconKey: 'beans', label: 'Lentils', department: 'Groceries' },
  { phrase: 'njahi', iconKey: 'beans', label: 'Black Beans', department: 'Groceries' },
  { phrase: 'beans', iconKey: 'beans', label: 'Dry Beans', department: 'Groceries' },
  { phrase: 'rice', iconKey: 'rice', label: 'Rice', department: 'Shopping' },

  // --- Oils, Sugar, Salt, Spices, Noodles, Spreads ---
  { phrase: 'sunflower cooking oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Shopping' },
  { phrase: 'vegetable cooking oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Shopping' },
  { phrase: 'cooking oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Shopping' },
  { phrase: 'salad oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Shopping' },
  { phrase: 'olive oil', iconKey: 'cooking_oil', label: 'Olive Oil', department: 'Shopping' },
  { phrase: 'corn oil', iconKey: 'cooking_oil', label: 'Corn Oil', department: 'Shopping' },
  { phrase: 'cooking fat', iconKey: 'cooking_oil', label: 'Cooking Fat', department: 'Shopping' },
  { phrase: 'elianto', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Shopping' },
  { phrase: 'fresh fri', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Shopping' },
  { phrase: 'salit', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Shopping' },
  { phrase: 'rina', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Shopping' },
  { phrase: 'kimbo', iconKey: 'cooking_oil', label: 'Cooking Fat', department: 'Shopping' },
  { phrase: 'kasuku', iconKey: 'cooking_oil', label: 'Cooking Fat', department: 'Shopping' },
  { phrase: 'oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Shopping' },
  { phrase: 'brown cane sugar', iconKey: 'sugar', label: 'Brown Sugar', department: 'Shopping' },
  { phrase: 'brown sugar', iconKey: 'sugar', label: 'Brown Sugar', department: 'Shopping' },
  { phrase: 'white sugar', iconKey: 'sugar', label: 'White Sugar', department: 'Shopping' },
  { phrase: 'mumias sugar', iconKey: 'sugar', label: 'Sugar Pack', department: 'Shopping' },
  { phrase: 'kabras sugar', iconKey: 'sugar', label: 'Sugar Pack', department: 'Shopping' },
  { phrase: 'sukari', iconKey: 'sugar', label: 'Sugar Pack', department: 'Shopping' },
  { phrase: 'sugar', iconKey: 'sugar', label: 'Sugar Pack', department: 'Shopping' },
  { phrase: 'iodized table salt', iconKey: 'salt', label: 'Table Salt', department: 'Shopping' },
  { phrase: 'kensalt', iconKey: 'salt', label: 'Table Salt', department: 'Shopping' },
  { phrase: 'table salt', iconKey: 'salt', label: 'Table Salt', department: 'Shopping' },
  { phrase: 'sea salt', iconKey: 'salt', label: 'Sea Salt', department: 'Shopping' },
  { phrase: 'salt', iconKey: 'salt', label: 'Salt Pack', department: 'Shopping' },
  { phrase: 'pilau masala', iconKey: 'spice', label: 'Spices & Masala', department: 'Shopping' },
  { phrase: 'royco mchuzi', iconKey: 'spice', label: 'Seasoning & Spices', department: 'Shopping' },
  { phrase: 'tomato paste', iconKey: 'spice', label: 'Tomato Paste', department: 'Shopping' },
  { phrase: 'baking powder', iconKey: 'spice', label: 'Baking Powder', department: 'Shopping' },
  { phrase: 'curry powder', iconKey: 'spice', label: 'Curry Powder', department: 'Shopping' },
  { phrase: 'black pepper', iconKey: 'spice', label: 'Black Pepper', department: 'Shopping' },
  { phrase: 'yeast', iconKey: 'spice', label: 'Baking Yeast', department: 'Shopping' },
  { phrase: 'royco', iconKey: 'spice', label: 'Seasoning', department: 'Shopping' },
  { phrase: 'peanut butter creamy', iconKey: 'peanut_butter', label: 'Peanut Butter', department: 'Shopping' },
  { phrase: 'peanut butter', iconKey: 'peanut_butter', label: 'Peanut Butter', department: 'Shopping' },
  { phrase: 'blue band', iconKey: 'honey_jam', label: 'Margarine', department: 'Shopping' },
  { phrase: 'margarine', iconKey: 'honey_jam', label: 'Margarine', department: 'Shopping' },
  { phrase: 'pure honey', iconKey: 'honey_jam', label: 'Pure Honey', department: 'Shopping' },
  { phrase: 'fruit jam', iconKey: 'honey_jam', label: 'Fruit Jam', department: 'Shopping' },
  { phrase: 'honey', iconKey: 'honey_jam', label: 'Honey Jar', department: 'Shopping' },
  { phrase: 'spaghetti', iconKey: 'noodles', label: 'Pasta & Noodles', department: 'Shopping' },
  { phrase: 'macaroni', iconKey: 'noodles', label: 'Pasta & Noodles', department: 'Shopping' },
  { phrase: 'indomie', iconKey: 'noodles', label: 'Instant Noodles', department: 'Shopping' },
  { phrase: 'noodles', iconKey: 'noodles', label: 'Noodles', department: 'Shopping' },
  { phrase: 'pasta', iconKey: 'noodles', label: 'Pasta', department: 'Shopping' },

  // --- Dairy, Bakery, Eggs, Tea & Water ---
  { phrase: 'long life uht milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'long-life uht milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'fresh whole milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'brookside milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'fresha milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'tuzo milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'fresh milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'whole milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'brookside', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'fresha', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'maziwa', iconKey: 'milk', label: 'Fresh Milk', department: 'Shopping' },
  { phrase: 'yoghurt', iconKey: 'milk', label: 'Yoghurt', department: 'Shopping' },
  { phrase: 'yogurt', iconKey: 'milk', label: 'Yoghurt', department: 'Shopping' },
  { phrase: 'milk', iconKey: 'milk', label: 'Milk Carton', department: 'Shopping' },
  { phrase: 'mala', iconKey: 'milk', label: 'Fermented Milk', department: 'Shopping' },
  { phrase: 'white bread', iconKey: 'bread', label: 'Bread Loaf', department: 'Shopping' },
  { phrase: 'brown bread', iconKey: 'bread', label: 'Brown Bread', department: 'Shopping' },
  { phrase: 'supaloaf', iconKey: 'bread', label: 'Bread Loaf', department: 'Shopping' },
  { phrase: 'broadways', iconKey: 'bread', label: 'Bread Loaf', department: 'Shopping' },
  { phrase: 'bread', iconKey: 'bread', label: 'Bread Loaf', department: 'Shopping' },
  { phrase: 'weetabix', iconKey: 'bread', label: 'Breakfast Cereal', department: 'Shopping' },
  { phrase: 'tray of eggs', iconKey: 'egg', label: 'Egg Tray', department: 'Groceries' },
  { phrase: 'kienyeji eggs', iconKey: 'egg', label: 'Kienyeji Eggs', department: 'Groceries' },
  { phrase: 'eggs', iconKey: 'egg', label: 'Fresh Eggs', department: 'Groceries' },
  { phrase: 'egg', iconKey: 'egg', label: 'Fresh Eggs', department: 'Groceries' },
  { phrase: 'kenyan black tea leaves', iconKey: 'tea', label: 'Kenyan Tea', department: 'Shopping' },
  { phrase: 'black tea leaves', iconKey: 'tea', label: 'Kenyan Tea', department: 'Shopping' },
  { phrase: 'kericho gold', iconKey: 'tea', label: 'Kenyan Tea', department: 'Shopping' },
  { phrase: 'ketepa tea', iconKey: 'tea', label: 'Kenyan Tea', department: 'Shopping' },
  { phrase: 'tea leaves', iconKey: 'tea', label: 'Tea Leaves', department: 'Shopping' },
  { phrase: 'green tea', iconKey: 'tea', label: 'Green Tea', department: 'Shopping' },
  { phrase: 'black tea', iconKey: 'tea', label: 'Black Tea', department: 'Shopping' },
  { phrase: 'ketepa', iconKey: 'tea', label: 'Kenyan Tea', department: 'Shopping' },
  { phrase: 'kericho', iconKey: 'tea', label: 'Kenyan Tea', department: 'Shopping' },
  { phrase: 'majani', iconKey: 'tea', label: 'Tea Leaves', department: 'Shopping' },
  { phrase: 'tea', iconKey: 'tea', label: 'Tea Leaves', department: 'Shopping' },
  { phrase: 'nescafe', iconKey: 'tea_coffee', label: 'Coffee', department: 'Shopping' },
  { phrase: 'coffee', iconKey: 'tea_coffee', label: 'Coffee', department: 'Shopping' },
  { phrase: 'milo', iconKey: 'tea_coffee', label: 'Cocoa Drink', department: 'Shopping' },
  { phrase: 'drinking water', iconKey: 'water', label: 'Bottled Water', department: 'Shopping' },
  { phrase: 'mineral water', iconKey: 'water', label: 'Mineral Water', department: 'Shopping' },
  { phrase: 'water refill', iconKey: 'water', label: 'Purified Water', department: 'Utilities & Tools' },
  { phrase: 'dasani', iconKey: 'water', label: 'Bottled Water', department: 'Shopping' },
  { phrase: 'keringet', iconKey: 'water', label: 'Mineral Water', department: 'Shopping' },

  // --- Fresh Produce & Butchery (Groceries) ---
  { phrase: 'red onions', iconKey: 'onion', label: 'Red Onions', department: 'Groceries' },
  { phrase: 'red onion', iconKey: 'onion', label: 'Red Onions', department: 'Groceries' },
  { phrase: 'onion', iconKey: 'onion', label: 'Onions', department: 'Groceries' },
  { phrase: 'onions', iconKey: 'onion', label: 'Onions', department: 'Groceries' },
  { phrase: 'irish potatoes', iconKey: 'potato', label: 'Potatoes', department: 'Groceries' },
  { phrase: 'sweet potatoes', iconKey: 'potato', label: 'Sweet Potatoes', department: 'Groceries' },
  { phrase: 'potatoes', iconKey: 'potato', label: 'Potatoes', department: 'Groceries' },
  { phrase: 'potato', iconKey: 'potato', label: 'Potatoes', department: 'Groceries' },
  { phrase: 'waru', iconKey: 'potato', label: 'Potatoes', department: 'Groceries' },
  { phrase: 'sukuma wiki', iconKey: 'greens', label: 'Sukuma Wiki', department: 'Groceries' },
  { phrase: 'spinach', iconKey: 'greens', label: 'Fresh Greens', department: 'Groceries' },
  { phrase: 'cabbage', iconKey: 'greens', label: 'Cabbage', department: 'Groceries' },
  { phrase: 'dhania', iconKey: 'greens', label: 'Coriander', department: 'Groceries' },
  { phrase: 'kale', iconKey: 'greens', label: 'Sukuma Wiki', department: 'Groceries' },
  { phrase: 'tomatoes', iconKey: 'tomato', label: 'Tomatoes', department: 'Groceries' },
  { phrase: 'tomato', iconKey: 'tomato', label: 'Tomatoes', department: 'Groceries' },
  { phrase: 'avocado', iconKey: 'mango_fruit', label: 'Avocado', department: 'Groceries' },
  { phrase: 'mango', iconKey: 'mango_fruit', label: 'Fresh Mango', department: 'Groceries' },
  { phrase: 'pineapple', iconKey: 'mango_fruit', label: 'Pineapple', department: 'Groceries' },
  { phrase: 'watermelon', iconKey: 'mango_fruit', label: 'Watermelon', department: 'Groceries' },
  { phrase: 'orange', iconKey: 'mango_fruit', label: 'Oranges', department: 'Groceries' },
  { phrase: 'apple', iconKey: 'mango_fruit', label: 'Apples', department: 'Groceries' },
  { phrase: 'banana', iconKey: 'banana', label: 'Bananas', department: 'Groceries' },
  { phrase: 'tilapia fillet', iconKey: 'fish', label: 'Fresh Tilapia', department: 'Groceries' },
  { phrase: 'nile perch', iconKey: 'fish', label: 'Nile Perch', department: 'Groceries' },
  { phrase: 'tilapia', iconKey: 'fish', label: 'Tilapia Fish', department: 'Groceries' },
  { phrase: 'omena', iconKey: 'fish', label: 'Omena Fish', department: 'Groceries' },
  { phrase: 'fish', iconKey: 'fish', label: 'Fresh Fish', department: 'Groceries' },
  { phrase: 'beef sausages', iconKey: 'sausage', label: 'Sausages', department: 'Shopping' },
  { phrase: 'smokie', iconKey: 'sausage', label: 'Smokies', department: 'Food' },
  { phrase: 'sausage', iconKey: 'sausage', label: 'Sausages', department: 'Shopping' },
  { phrase: 'beef steak', iconKey: 'meat', label: 'Fresh Beef', department: 'Groceries' },
  { phrase: 'minced beef', iconKey: 'meat', label: 'Minced Beef', department: 'Groceries' },
  { phrase: 'mutton', iconKey: 'meat', label: 'Mutton', department: 'Groceries' },
  { phrase: 'beef', iconKey: 'meat', label: 'Fresh Beef', department: 'Groceries' },

  // --- Cleaning, Personal Care, Baby & Fuel ---
  { phrase: 'washing powder', iconKey: 'soap', label: 'Detergent', department: 'Shopping' },
  { phrase: 'dishwashing liquid', iconKey: 'soap', label: 'Dishwashing Soap', department: 'Shopping' },
  { phrase: 'bar soap', iconKey: 'soap', label: 'Bar Soap', department: 'Shopping' },
  { phrase: 'toilet tissue', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Shopping' },
  { phrase: 'toilet paper', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Shopping' },
  { phrase: 'velvex', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Shopping' },
  { phrase: 'hanan', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Shopping' },
  { phrase: 'tissue', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Shopping' },
  { phrase: 'toothpaste', iconKey: 'toothpaste', label: 'Toothpaste', department: 'Shopping' },
  { phrase: 'colgate', iconKey: 'toothpaste', label: 'Toothpaste', department: 'Shopping' },
  { phrase: 'baby diapers', iconKey: 'diaper', label: 'Baby Diapers', department: 'Shopping' },
  { phrase: 'pampers', iconKey: 'diaper', label: 'Baby Diapers', department: 'Shopping' },
  { phrase: 'diapers', iconKey: 'diaper', label: 'Baby Diapers', department: 'Shopping' },
  { phrase: 'sanitary pads', iconKey: 'diaper', label: 'Personal Care', department: 'Shopping' },
  { phrase: 'panadol', iconKey: 'medicine', label: 'Pharmacy', department: 'Shopping' },
  { phrase: 'paracetamol', iconKey: 'medicine', label: 'Pharmacy', department: 'Shopping' },
  { phrase: 'cooking gas', iconKey: 'gas', label: 'Cooking Gas', department: 'Utilities & Tools' },
  { phrase: 'lpg refill', iconKey: 'gas', label: 'Cooking Gas', department: 'Utilities & Tools' },
  { phrase: 'progas', iconKey: 'gas', label: 'Cooking Gas', department: 'Utilities & Tools' },
  { phrase: 'k-gas', iconKey: 'gas', label: 'Cooking Gas', department: 'Utilities & Tools' },

  // --- Building, Tools & Electronics ---
  { phrase: 'portland cement', iconKey: 'cement', label: 'Cement Bag', department: 'Building & Construction' },
  { phrase: 'bamburi cement', iconKey: 'cement', label: 'Cement Bag', department: 'Building & Construction' },
  { phrase: 'simba cement', iconKey: 'cement', label: 'Cement Bag', department: 'Building & Construction' },
  { phrase: 'cement', iconKey: 'cement', label: 'Cement Bag', department: 'Building & Construction' },
  { phrase: 'box profile mabati', iconKey: 'mabati', label: 'Mabati Roofing', department: 'Building & Construction' },
  { phrase: 'corrugated mabati', iconKey: 'mabati', label: 'Mabati Roofing', department: 'Building & Construction' },
  { phrase: 'mabati', iconKey: 'mabati', label: 'Mabati Roofing', department: 'Building & Construction' },
  { phrase: 'wire nails', iconKey: 'nails', label: 'Wire Nails', department: 'Building & Construction' },
  { phrase: 'roofing nails', iconKey: 'nails', label: 'Roofing Nails', department: 'Building & Construction' },
  { phrase: 'screws', iconKey: 'nails', label: 'Nails & Screws', department: 'Building & Construction' },
  { phrase: 'nails', iconKey: 'nails', label: 'Wire Nails', department: 'Building & Construction' },
  { phrase: 'claw hammer', iconKey: 'hammer', label: 'Claw Hammer', department: 'Utilities & Tools' },
  { phrase: 'hammer', iconKey: 'hammer', label: 'Claw Hammer', department: 'Utilities & Tools' },
  { phrase: 'adjustable wrench', iconKey: 'wrench', label: 'Wrench & Spanner', department: 'Utilities & Tools' },
  { phrase: 'spanner', iconKey: 'wrench', label: 'Spanner', department: 'Utilities & Tools' },
  { phrase: 'wrench', iconKey: 'wrench', label: 'Wrench', department: 'Utilities & Tools' },
  { phrase: 'power drill', iconKey: 'drill', label: 'Power Drill', department: 'Utilities & Tools' },
  { phrase: 'angle grinder', iconKey: 'drill', label: 'Power Tool', department: 'Utilities & Tools' },
  { phrase: 'deformed steel bar', iconKey: 'steel', label: 'Steel Rebar', department: 'Building & Construction' },
  { phrase: 'barbed wire', iconKey: 'steel', label: 'Steel & Wire', department: 'Building & Construction' },
  { phrase: 'emulsion paint', iconKey: 'paint', label: 'Wall Paint', department: 'Building & Construction' },
  { phrase: 'gloss paint', iconKey: 'paint', label: 'Gloss Paint', department: 'Building & Construction' },
  { phrase: 'crown paint', iconKey: 'paint', label: 'Paint Bucket', department: 'Building & Construction' },
  { phrase: 'paint', iconKey: 'paint', label: 'Paint Bucket', department: 'Building & Construction' },
  { phrase: 'water tank', iconKey: 'tank', label: 'Water Tank', department: 'Building & Construction' },
  { phrase: 'ppr pipe', iconKey: 'pipe', label: 'Plumbing Pipe', department: 'Building & Construction' },
  { phrase: 'pvc pipe', iconKey: 'pipe', label: 'Plumbing Pipe', department: 'Building & Construction' },
  { phrase: 'ceramic floor tile', iconKey: 'tile', label: 'Floor Tiles', department: 'Building & Construction' },
  { phrase: 'padlock', iconKey: 'lock', label: 'Security Padlock', department: 'Utilities & Tools' },
  { phrase: 'extension cable', iconKey: 'electric', label: 'Electrical', department: 'Electronics' },
  { phrase: 'led bulb', iconKey: 'electric', label: 'LED Lighting', department: 'Utilities & Tools' },
  { phrase: 'timber', iconKey: 'timber', label: 'Timber Planks', department: 'Building & Construction' },
  { phrase: 'ladder', iconKey: 'ladder', label: 'Site Ladder', department: 'Utilities & Tools' },
  { phrase: 'jembe', iconKey: 'jembe', label: 'Jembe & Farm Tool', department: 'Utilities & Tools' },
  { phrase: 'panga', iconKey: 'jembe', label: 'Panga & Farm Tool', department: 'Utilities & Tools' },
  { phrase: 'smartphone', iconKey: 'phone', label: 'Smartphone', department: 'Electronics' },
  { phrase: 'smart tv', iconKey: 'tv_screen', label: 'Smart TV', department: 'Electronics' },
  { phrase: 'electric kettle', iconKey: 'kettle', label: 'Electric Kettle', department: 'Electronics' },

  // --- Transport, Furniture, School, Services & Fashion ---
  { phrase: 'madaraka express', iconKey: 'transport_bus', label: 'SGR Express', department: 'Travelling & Transport' },
  { phrase: 'matatu', iconKey: 'transport_bus', label: 'Matatu Fare', department: 'Travelling & Transport' },
  { phrase: 'sofa', iconKey: 'furniture_sofa', label: 'Sofa & Seating', department: 'Furniture' },
  { phrase: 'mattress', iconKey: 'furniture_sofa', label: 'Mattress', department: 'Furniture' },
  { phrase: 'haircut', iconKey: 'service_scissors', label: 'Salon & Kinyozi', department: 'Services' },
  { phrase: 'braids', iconKey: 'service_scissors', label: 'Hair Salon', department: 'Services' },
  { phrase: 'exercise book', iconKey: 'school_book', label: 'Stationery', department: 'School' },
  { phrase: 'textbook', iconKey: 'school_book', label: 'School Book', department: 'School' },
  { phrase: 'wristwatch', iconKey: 'watch_jewel', label: 'Wristwatch', department: 'Fashion' },

  // --- Shoes & Apparel ---
  { phrase: 'running sneakers', iconKey: 'sneaker', label: 'Sneakers', department: 'Clothes & Shoes' },
  { phrase: 'canvas sneakers', iconKey: 'sneaker', label: 'Sneakers', department: 'Clothes & Shoes' },
  { phrase: 'sneakers', iconKey: 'sneaker', label: 'Sneakers', department: 'Clothes & Shoes' },
  { phrase: 'gumboot', iconKey: 'boot', label: 'Safety Boots', department: 'Clothes & Shoes' },
  { phrase: 'safety boot', iconKey: 'boot', label: 'Safety Boots', department: 'Clothes & Shoes' },
  { phrase: 'chelsea boot', iconKey: 'boot', label: 'Leather Boots', department: 'Clothes & Shoes' },
  { phrase: 'safari sandal', iconKey: 'sandal', label: 'Sandals', department: 'Clothes & Shoes' },
  { phrase: 'high heels', iconKey: 'heel', label: 'Dress Shoes', department: 'Clothes & Shoes' },
  { phrase: 'school shoes', iconKey: 'heel', label: 'School Shoes', department: 'Clothes & Shoes' },
  { phrase: 'cotton t-shirt', iconKey: 'shirt', label: 'T-Shirt', department: 'Clothes & Shoes' },
  { phrase: 'polo shirt', iconKey: 'shirt', label: 'Polo Shirt', department: 'Clothes & Shoes' },
  { phrase: 'denim jeans', iconKey: 'trousers', label: 'Denim Jeans', department: 'Clothes & Shoes' },
  { phrase: 'kitenge dress', iconKey: 'dress', label: 'Kitenge Dress', department: 'Clothes & Shoes' },
  { phrase: 'zip hoodie', iconKey: 'jacket', label: 'Hoodie & Jacket', department: 'Clothes & Shoes' },
  { phrase: 'maasai shuka', iconKey: 'textile', label: 'Shuka & Textiles', department: 'Clothes & Shoes' },
  { phrase: 'backpack', iconKey: 'bag', label: 'Backpack', department: 'Fashion' },

  // --- Prepared Fast Food & Dining (Food) ---
  { phrase: 'beef burger combo', iconKey: 'burger', label: 'Burger Combo', department: 'Food' },
  { phrase: 'chicken burger', iconKey: 'burger', label: 'Burger', department: 'Food' },
  { phrase: 'cheeseburger', iconKey: 'burger', label: 'Burger', department: 'Food' },
  { phrase: 'burger', iconKey: 'burger', label: 'Burger', department: 'Food' },
  { phrase: 'pepperoni pizza', iconKey: 'pizza', label: 'Pizza', department: 'Food' },
  { phrase: 'pizza', iconKey: 'pizza', label: 'Pizza', department: 'Food' },
  { phrase: 'masala fries', iconKey: 'fries', label: 'Fries', department: 'Food' },
  { phrase: 'french fries', iconKey: 'fries', label: 'Fries', department: 'Food' },
  { phrase: 'chips', iconKey: 'fries', label: 'Chips & Fries', department: 'Food' },
  { phrase: 'fries', iconKey: 'fries', label: 'Fries', department: 'Food' },
  { phrase: 'chicken wings', iconKey: 'chicken', label: 'Grill & Chicken', department: 'Food' },
  { phrase: 'nyama choma', iconKey: 'chicken', label: 'Nyama Choma', department: 'Food' },
  { phrase: 'fried chicken', iconKey: 'chicken', label: 'Fried Chicken', department: 'Food' },
  { phrase: 'chicken pilau', iconKey: 'pilau', label: 'Pilau Meal', department: 'Food' },
  { phrase: 'beef pilau', iconKey: 'pilau', label: 'Pilau Meal', department: 'Food' },
  { phrase: 'pilau', iconKey: 'pilau', label: 'Pilau Meal', department: 'Food' },
  { phrase: 'chapati', iconKey: 'chapati', label: 'Chapati', department: 'Food' },
  { phrase: 'samosa', iconKey: 'pastry', label: 'Samosa & Snacks', department: 'Food' },
  { phrase: 'mandazi', iconKey: 'pastry', label: 'Mandazi & Snacks', department: 'Food' },
  { phrase: 'milkshake', iconKey: 'drink', label: 'Cafe & Drinks', department: 'Food' },
];

interface CompiledPhraseRule extends PhraseVisualEntry {
  regex: RegExp;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Sort strictly longest-phrase-first so multi-word specific product names always win.
const PHRASE_VISUAL_RULES: CompiledPhraseRule[] = [...RAW_PHRASE_RULES]
  .sort((a, b) => b.phrase.length - a.phrase.length)
  .map((entry) => ({
    ...entry,
    regex: new RegExp(`(^|[^a-z0-9])${escapeRegExp(entry.phrase)}([^a-z0-9]|$)`, 'i'),
  }));

interface KeywordVisualRule {
  pattern: RegExp;
  iconKey: ProductIconKey;
  label: string;
  department?: DepartmentTone;
}

const KEYWORD_RULES: KeywordVisualRule[] = [
  // 1. Baking / Cooking Ingredients & Staple Shopping
  {
    pattern:
      /\b(baking flour|wheat flour|maize flour|corn flour|self[- ]raising|all[- ]purpose|atta|flour|unga|jogoo|pembe|exe|soko|hostess|wimbi|uji|millet|sorghum|cassava|oatmeal|oats|porridge)\b/i,
    iconKey: 'flour',
    label: 'Flour & Grains',
    department: 'Shopping',
  },
  {
    pattern: /\b(pishori|basmati|biryani rice|brown rice|white rice|rice)\b/i,
    iconKey: 'rice',
    label: 'Rice',
    department: 'Shopping',
  },
  {
    pattern: /\b(beans|ndengu|kamande|lentil|green gram|cowpeas|njahi|maize grain|githeri mix)\b/i,
    iconKey: 'beans',
    label: 'Beans & Pulses',
    department: 'Groceries',
  },
  {
    pattern: /\b(sugar|sukari|mumias|kabras|nutrameal|jaggery|sucrose)\b/i,
    iconKey: 'sugar',
    label: 'Sugar Pack',
    department: 'Shopping',
  },
  {
    pattern: /\b(salt|kensalt|bicarbonate|baking soda)\b/i,
    iconKey: 'salt',
    label: 'Salt & Baking',
    department: 'Shopping',
  },
  {
    pattern:
      /\b(cooking oil|vegetable oil|corn oil|sunflower oil|elianto|salit|rina|fresh fri|olive oil|kimbo|kasuku|oil)\b/i,
    iconKey: 'cooking_oil',
    label: 'Cooking Oil',
    department: 'Shopping',
  },
  {
    pattern: /\b(royco|mchuzi|masala|spice|curry powder|vinegar|soy sauce|tomato paste|yeast|baking powder|ketchup)\b/i,
    iconKey: 'spice',
    label: 'Spices & Sauces',
    department: 'Shopping',
  },
  {
    pattern: /\b(peanut butter)\b/i,
    iconKey: 'peanut_butter',
    label: 'Peanut Butter',
    department: 'Shopping',
  },
  {
    pattern: /\b(honey|jam|blue band|margarine|nutella|spread)\b/i,
    iconKey: 'honey_jam',
    label: 'Spreads & Honey',
    department: 'Shopping',
  },
  {
    pattern: /\b(pasta|spaghetti|macaroni|indomie|noodle|noodles)\b/i,
    iconKey: 'noodles',
    label: 'Pasta & Noodles',
    department: 'Shopping',
  },
  {
    pattern: /\b(milk|uht|maziwa|brookside|tuzo|ilo|fresha|kinangop|mala|yoghurt|yogurt|butter|ghee|cheese|cream|dairy)\b/i,
    iconKey: 'milk',
    label: 'Dairy',
    department: 'Shopping',
  },
  {
    pattern: /\b(bread|festive|supaloaf|broadways|bun|loaf|toast|biscuit|weetabix|cornflake|cereal)\b/i,
    iconKey: 'bread',
    label: 'Bakery & Cereal',
    department: 'Shopping',
  },
  {
    pattern: /\b(egg|eggs|tray of eggs|kienyeji eggs)\b/i,
    iconKey: 'egg',
    label: 'Eggs',
    department: 'Groceries',
  },
  {
    pattern: /\b(ketepa|kericho|kericho gold|tea leaves|green tea|black tea|majani|tea)\b/i,
    iconKey: 'tea',
    label: 'Tea Leaves',
    department: 'Shopping',
  },
  {
    pattern: /\b(coffee|nescafe|dormans|milo|cocoa|drinking chocolate)\b/i,
    iconKey: 'tea_coffee',
    label: 'Coffee & Cocoa',
    department: 'Shopping',
  },
  {
    pattern: /\b(mineral water|drinking water|water refill|purified water|dasani|keringet|aquamist)\b/i,
    iconKey: 'water',
    label: 'Bottled Water',
    department: 'Shopping',
  },

  // 2. Building, Utilities & Electronics
  {
    pattern: /\b(cement|bamburi|simba|savannah|nyati|blue triangle|ndovu|grout|gypsum|mortar|lime|adhesive|sikaproof)\b/i,
    iconKey: 'cement',
    label: 'Cement & Mortar',
    department: 'Building & Construction',
  },
  {
    pattern: /\b(mabati|roofing|box profile|corrugated|versatile|gutter|flashing|ridge cap|tarpaulin)\b/i,
    iconKey: 'mabati',
    label: 'Roofing & Mabati',
    department: 'Building & Construction',
  },
  {
    pattern: /\b(nails|nail|screw|bolt|nut|rivet|staple)\b/i,
    iconKey: 'nails',
    label: 'Nails & Fasteners',
    department: 'Building & Construction',
  },
  {
    pattern: /\b(rebar|deformed|steel bar|wire|mesh|brc|hollow section|gi pipe|barbed|chain link|razor wire|hinges|gate)\b/i,
    iconKey: 'steel',
    label: 'Steel & Wire',
    department: 'Building & Construction',
  },
  {
    pattern: /\b(timber|cypress|pine|plywood|blockboard|mdf|wood preservative|varnish|wood)\b/i,
    iconKey: 'timber',
    label: 'Timber & Boards',
    department: 'Building & Construction',
  },
  {
    pattern: /\b(paint|crown|duracoat|plascon|emulsion|gloss|primer|thinner|paint brush|roller|putty|sealer)\b/i,
    iconKey: 'paint',
    label: 'Paint & Finish',
    department: 'Building & Construction',
  },
  {
    pattern: /\b(ppr|hdpe|pvc|waste pipe|elbow|tee connector|valve|stop cock|tap|mixer|sink|shower)\b/i,
    iconKey: 'pipe',
    label: 'Plumbing & Pipes',
    department: 'Building & Construction',
  },
  {
    pattern: /\b(water tank|roto|kentank|water heater|ariston|booster pump|pedrollo)\b/i,
    iconKey: 'tank',
    label: 'Tanks & Pumps',
    department: 'Building & Construction',
  },
  {
    pattern: /\b(drill|grinder|jigsaw|welding|welder|cutting disc|bosch|ingco|makita|total tools)\b/i,
    iconKey: 'drill',
    label: 'Power Tools',
    department: 'Utilities & Tools',
  },
  {
    pattern: /\b(spanner|wrench|pliers|screwdriver)\b/i,
    iconKey: 'wrench',
    label: 'Wrench & Spanners',
    department: 'Utilities & Tools',
  },
  {
    pattern: /\b(hammer|shovel|spade|pickaxe|tape measure|saw|chisel|trowel)\b/i,
    iconKey: 'hammer',
    label: 'Hand Tools',
    department: 'Utilities & Tools',
  },
  {
    pattern: /\b(led|floodlight|solar|inverter|battery|breaker|mcb|switch|socket|cable|conduit|bulb|extension|charger)\b/i,
    iconKey: 'electric',
    label: 'Electrical & Solar',
    department: 'Electronics',
  },
  {
    pattern: /\b(padlock|viro|mortise|lock|yale|union|cylinder|key)\b/i,
    iconKey: 'lock',
    label: 'Locks & Security',
    department: 'Utilities & Tools',
  },
  {
    pattern: /\b(tile|porcelain|ceramic|toilet|cabro|stone|ballast|sand|block|manhole|glass|window|aluminium|foam|shade net)\b/i,
    iconKey: 'tile',
    label: 'Tiles & Masonry',
    department: 'Building & Construction',
  },
  {
    pattern: /\b(ladder|wheelbarrow|fencing post)\b/i,
    iconKey: 'ladder',
    label: 'Site Gear',
    department: 'Utilities & Tools',
  },
  {
    pattern: /\b(jembe|hoe|panga|slasher|rake|fork jembe)\b/i,
    iconKey: 'jembe',
    label: 'Farm Tools',
    department: 'Utilities & Tools',
  },
  {
    pattern: /\b(smartphone|phone|tecno|infinix|samsung|iphone|redmi|tablet)\b/i,
    iconKey: 'phone',
    label: 'Phones & Devices',
    department: 'Electronics',
  },
  {
    pattern: /\b(tv|television|monitor|screen|laptop|fridge|freezer|woofer|speaker|router)\b/i,
    iconKey: 'tv_screen',
    label: 'TV & Electronics',
    department: 'Electronics',
  },
  {
    pattern: /\b(kettle|iron box|blender|microwave|cooker|toaster|dispenser|appliance)\b/i,
    iconKey: 'kettle',
    label: 'Kitchen & Appliances',
    department: 'Kitchen',
  },

  // 3. Transport, Furniture, School, Services & Events
  {
    pattern: /\b(matatu|sgr|bus fare|bus ticket|shuttle|boda|tuktuk|tuk-tuk|coach|stage fare|express fare|sacco)\b/i,
    iconKey: 'transport_bus',
    label: 'Kenya Transport',
    department: 'Travelling & Transport',
  },
  {
    pattern: /\b(mattress|sofa|bed frame|wardrobe|dining table|office chair|furniture|console)\b/i,
    iconKey: 'furniture_sofa',
    label: 'Furniture',
    department: 'Furniture',
  },
  {
    pattern: /\b(salon|kinyozi|barber|haircut|braids|tailor|cobbler|car wash|repair|dry[- ]?clean)\b/i,
    iconKey: 'service_scissors',
    label: 'Services',
    department: 'Services',
  },
  {
    pattern: /\b(textbook|exercise book|cbc|kcse|calculator|geometrical|kamusi|boarding box)\b/i,
    iconKey: 'school_book',
    label: 'School & Books',
    department: 'School',
  },
  {
    pattern: /\b(watch|wristwatch|necklace|earring|jewel|sunglass|perfume|suitcase|belt)\b/i,
    iconKey: 'watch_jewel',
    label: 'Fashion & Jewellery',
    department: 'Fashion',
  },

  // 4. Shoes & Apparel
  {
    pattern: /\b(sneaker|sneakers|trainer|running shoe|air force|jordan|canvas shoe|skate|converse|vans|adidas|nike|puma|football boot|cleat)\b/i,
    iconKey: 'sneaker',
    label: 'Sneakers & Trainers',
    department: 'Clothes & Shoes',
  },
  {
    pattern: /\b(gumboot|rain boot|safety boot|chelsea boot|timberland|hiking boot|ankle boot|combat boot|boot)\b/i,
    iconKey: 'boot',
    label: 'Boots & Safety',
    department: 'Clothes & Shoes',
  },
  {
    pattern: /\b(sandal|akala|slipper|slide|flip-flop|croc|clog|open shoe|safari sandal)\b/i,
    iconKey: 'sandal',
    label: 'Sandals & Slides',
    department: 'Clothes & Shoes',
  },
  {
    pattern: /\b(heel|heels|stiletto|wedge|pump|oxford|brogue|loafer|moccasin|toughees|school shoe|bata|ballet flat|shoe|shoes)\b/i,
    iconKey: 'heel',
    label: 'Formal & School Shoes',
    department: 'Clothes & Shoes',
  },
  {
    pattern: /\b(t-shirt|tee|polo|shirt|blouse|top|jersey|kit|vest|singlet|kanzu|tunic)\b/i,
    iconKey: 'shirt',
    label: 'Shirts & Tops',
    department: 'Clothes & Shoes',
  },
  {
    pattern: /\b(jeans|trouser|chino|cargo|jogger|legging|short|boxer|brief|underwear|panties|socks)\b/i,
    iconKey: 'trousers',
    label: 'Trousers & Denim',
    department: 'Clothes & Shoes',
  },
  {
    pattern: /\b(dress|gown|skirt|kitenge|abaya|hijab|maternity|suit|necktie|uniform|kurta|saree)\b/i,
    iconKey: 'dress',
    label: 'Dresses & Tradition',
    department: 'Clothes & Shoes',
  },
  {
    pattern: /\b(hoodie|jacket|coat|blazer|sweater|cardigan|pullover|windbreaker|raincoat|trench|puffer)\b/i,
    iconKey: 'jacket',
    label: 'Outerwear & Knit',
    department: 'Clothes & Shoes',
  },
  {
    pattern: /\b(duvet|bedsheet|blanket|towel|pillow|curtain|mosquito net|carpet|mirror)\b/i,
    iconKey: 'textile',
    label: 'Home Textiles',
    department: 'Home Accessories',
  },
  {
    pattern: /\b(kikoy|shuka|leso|khanga|scarf|shawl)\b/i,
    iconKey: 'textile',
    label: 'Textiles & Linen',
    department: 'Clothes & Shoes',
  },
  {
    pattern: /\b(backpack|handbag|tote|sling bag|wallet|cap|hat|beanie)\b/i,
    iconKey: 'bag',
    label: 'Bags & Accessories',
    department: 'Fashion',
  },

  // 5. Fast Food & Prepared Restaurant Dishes
  {
    pattern: /\b(burger|cheeseburger|sandwich|club|sub|wrap|shawarma|hotdog|kebab|rolex)\b/i,
    iconKey: 'burger',
    label: 'Burgers & Wraps',
    department: 'Food',
  },
  {
    pattern: /\b(pizza|margherita|pepperoni|hawaiian|flatbread)\b/i,
    iconKey: 'pizza',
    label: 'Pizza',
    department: 'Food',
  },
  {
    pattern: /\b(chips|fries|bhajia|masala fries|potato wedge|viazi)\b/i,
    iconKey: 'fries',
    label: 'Fries & Bhajia',
    department: 'Food',
  },
  {
    pattern: /\b(pilau|biryani|rice bowl|githeri|mukimo|matoke|ugali|curry|wok|platter|tilapia meal|fish & chips)\b/i,
    iconKey: 'pilau',
    label: 'Kenyan Meals & Pilau',
    department: 'Food',
  },
  {
    pattern: /\b(chapati|mahamri)\b/i,
    iconKey: 'chapati',
    label: 'Chapati & Flatbread',
    department: 'Food',
  },
  {
    pattern: /\b(samosa|mandazi|croissant|waffle|pancake|muffin|donut|doughnut|cake|pie|spring roll)\b/i,
    iconKey: 'pastry',
    label: 'Pastries & Snacks',
    department: 'Food',
  },
  {
    pattern: /\b(nyama choma|mbuzi|fried chicken|roast chicken|chicken wings|drumstick|kenchic|galitos|kfc|steak|ribs|mutura|skewers|mishkaki|tikka|chicken)\b/i,
    iconKey: 'chicken',
    label: 'Grill & Choma',
    department: 'Food',
  },
  {
    pattern: /\b(latte|cappuccino|espresso|mocha|milkshake|smoothie|dawa|chai|soda|fanta|coca-cola|sprite|stoney|juice|java house|artcaffe)\b/i,
    iconKey: 'drink',
    label: 'Cafes & Drinks',
    department: 'Food',
  },

  // 6. Fresh Produce, Raw Meat & Household Care
  {
    pattern: /\b(onion|onions|garlic|ginger)\b/i,
    iconKey: 'onion',
    label: 'Onions & Aromatics',
    department: 'Groceries',
  },
  {
    pattern: /\b(potato|potatoes|waru|nduma|arrowroot|sweet potato)\b/i,
    iconKey: 'potato',
    label: 'Potatoes & Roots',
    department: 'Groceries',
  },
  {
    pattern: /\b(sukuma|kale|spinach|cabbage|dhania|coriander|broccoli|french bean|terere|managu|lettuce)\b/i,
    iconKey: 'greens',
    label: 'Leafy Greens',
    department: 'Groceries',
  },
  {
    pattern: /\b(tomato|tomatoes|carrot|capsicum|hoho|pepper|courgette)\b/i,
    iconKey: 'tomato',
    label: 'Fresh Vegetables',
    department: 'Groceries',
  },
  {
    pattern: /\b(banana|bananas)\b/i,
    iconKey: 'banana',
    label: 'Fresh Bananas',
    department: 'Groceries',
  },
  {
    pattern: /\b(mango|avocado|watermelon|pineapple|orange|lemon|lime|apple|pawpaw|papaya|passion|grape|strawberry|coconut|fruit)\b/i,
    iconKey: 'mango_fruit',
    label: 'Fresh Fruits',
    department: 'Groceries',
  },
  {
    pattern: /\b(tilapia|nile perch|fish fillet|prawns|salmon|omena|fish)\b/i,
    iconKey: 'fish',
    label: 'Fresh Fish',
    department: 'Groceries',
  },
  {
    pattern: /\b(sausage|sausages|smokie|smokies|hotdog link)\b/i,
    iconKey: 'sausage',
    label: 'Sausages & Smokies',
    department: 'Shopping',
  },
  {
    pattern: /\b(beef|mutton|pork|minced|bacon|ham)\b/i,
    iconKey: 'meat',
    label: 'Butchery & Meat',
    department: 'Groceries',
  },
  {
    pattern: /\b(tissue|velvex|hanan|toilet paper|serviette|paper towel)\b/i,
    iconKey: 'tissue',
    label: 'Tissue & Paper',
    department: 'Shopping',
  },
  {
    pattern: /\b(colgate|toothpaste|toothbrush|mouthwash)\b/i,
    iconKey: 'toothpaste',
    label: 'Oral Care',
    department: 'Shopping',
  },
  {
    pattern: /\b(pampers|diaper|diapers|wipes|sanitary|always|molfix)\b/i,
    iconKey: 'diaper',
    label: 'Baby & Hygiene',
    department: 'Shopping',
  },
  {
    pattern: /\b(ariel|omo|sunlight|persil|soap|geisha|menengai|jamaa|jik|bleach|harpic|dettol|sponge|steel wool|broom|mop|doom|bin|trash bag|air freshener)\b/i,
    iconKey: 'soap',
    label: 'Cleaning & Laundry',
    department: 'Shopping',
  },
  {
    pattern: /\b(panadol|paracetamol|syrup|bandage|plaster|antiseptic|nivea|vaseline|lotion|shampoo|deodorant)\b/i,
    iconKey: 'medicine',
    label: 'Personal & Health',
    department: 'Shopping',
  },
  {
    pattern: /\b(gas|progas|totalenergies|k-gas|afrigas|lpg|charcoal|makaa|matchbox|kerosene|paraffin)\b/i,
    iconKey: 'gas',
    label: 'Cooking Gas & Fuel',
    department: 'Utilities & Tools',
  },
  {
    pattern: /\b(apartments?|bedsitter|maisonette|townhouse|villa|duplex|penthouse|short\s*stay|office\s*space|plot\s*for\s*sale|house\s*for\s*(rent|sale)|land\s*for\s*sale|real\s*estate|studio\s*flat)\b/i,
    iconKey: 'real_estate_home',
    label: 'Real Estate & Property',
    department: 'Real Estate',
  },
  {
    pattern: /\b(fiber|fibre|ftth|wisp|hotspot|mbps|mikrotik|ont|router|broadband|starlink|safaricom home|zuku|faiba|poa internet|mawingu)\b/i,
    iconKey: 'electric',
    label: 'Internet & Fiber',
    department: 'ISPs',
  },
  {
    pattern: /\b(petrol|diesel|lpg|solar\s*panel|inverter|lifepo4|epra|kerosene|rubis|totalenergies|pro-gas|k-gas|lubricant|engine oil|fuel)\b/i,
    iconKey: 'gas',
    label: 'Fuel, LPG & Solar Energy',
    department: 'Energy',
  },
  {
    pattern: /\b(master\s*carton|wholesale\s*bale|pallet\s*lot|distributor|godown|cash\s*&\s*carry|20-bag|12\s*x\s*2kg)\b/i,
    iconKey: 'basket',
    label: 'Wholesale & Depot Bulk',
    department: 'Wholesalers & Distributors',
  },
  {
    pattern: /\b(dap|can|npk|fertilizer|yara|kenya seed|h614d|dairy meal|layers mash|dewormer|acaricide|amitraz|albendazole|agrovet|knapsack sprayer|certified seed)\b/i,
    iconKey: 'jembe',
    label: 'Agrovet & Farm Inputs',
    department: 'Agrovet & Farm',
  },
  {
    pattern: /\b(amoxicillin|ibuprofen|cetirizine|omeprazole|coartem|ors|glucometer|bp monitor|pulse oximeter|thermometer|antibiotic|chemist|pharmacy|blister strip)\b/i,
    iconKey: 'medicine',
    label: 'Pharmacy & Medicine',
    department: 'Pharmacy & Chemists',
  },
];

const DEPARTMENT_FALLBACK_ICON: Record<DepartmentTone, { iconKey: ProductIconKey; label: string }> = {
  Shopping: { iconKey: 'basket', label: 'Retail & Supermarket' },
  'Travelling & Transport': { iconKey: 'transport_bus', label: 'Transport & Routes' },
  'Building & Construction': { iconKey: 'cement', label: 'Building Materials' },
  Electronics: { iconKey: 'phone', label: 'Electronics' },
  'Clothes & Shoes': { iconKey: 'shirt', label: 'Clothes & Shoes' },
  Fashion: { iconKey: 'watch_jewel', label: 'Fashion & Jewellery' },
  'Utilities & Tools': { iconKey: 'hammer', label: 'Utilities & Tools' },
  School: { iconKey: 'school_book', label: 'School & Stationery' },
  'Events & Planners': { iconKey: 'drink', label: 'Events & Hire' },
  Furniture: { iconKey: 'furniture_sofa', label: 'Furniture' },
  'Home Accessories': { iconKey: 'textile', label: 'Home Accessories' },
  Kitchen: { iconKey: 'kettle', label: 'Kitchen & Cutlery' },
  Food: { iconKey: 'burger', label: 'Ready Food' },
  Groceries: { iconKey: 'greens', label: 'Fresh Produce' },
  Services: { iconKey: 'service_scissors', label: 'Local Services' },
  'Real Estate': { iconKey: 'real_estate_home', label: 'Real Estate & Property' },
  ISPs: { iconKey: 'electric', label: 'ISPs & Fiber Broadband' },
  Energy: { iconKey: 'gas', label: 'Energy, Fuel & Solar' },
  'Wholesalers & Distributors': { iconKey: 'basket', label: 'Wholesale & Distribution' },
  'Agrovet & Farm': { iconKey: 'jembe', label: 'Agrovet & Farm' },
  'Pharmacy & Chemists': { iconKey: 'medicine', label: 'Pharmacy & Chemists' },
};

function buildVisualSpec(
  iconKey: ProductIconKey,
  label: string,
  department: DepartmentTone
): ProductVisualSpec {
  const style = DEPARTMENT_STYLES[department];
  return {
    iconKey,
    label,
    department,
    frameClass: style.frameClass,
    badgeClass: style.badgeClass,
    ...(department === 'Travelling & Transport' || iconKey === 'transport_bus'
      ? { defaultImageUrl: DEFAULT_TRAVEL_TRANSPORT_THUMBNAIL }
      : {}),
  };
}

export function getProductVisual(
  title: string,
  department?: string | null
): ProductVisualSpec {
  const cleanTitle = (title || '').trim();
  const explicitDept = department ? mapRawDepartment(department, cleanTitle) : null;

  // 1. Strict Longest-Phrase-First specific item match
  for (const rule of PHRASE_VISUAL_RULES) {
    if (rule.regex.test(cleanTitle)) {
      const dept = explicitDept || rule.department;
      return buildVisualSpec(rule.iconKey, rule.label, dept);
    }
  }

  // 2. Keyword fallback rules (baking/ingredients prioritized over dishes)
  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(cleanTitle)) {
      const dept = explicitDept || rule.department || mapRawDepartment(department, cleanTitle);
      return buildVisualSpec(rule.iconKey, rule.label, dept);
    }
  }

  // 3. Department illustration fallback (never blank)
  const dept = explicitDept || mapRawDepartment(department, cleanTitle);
  const fallback = DEPARTMENT_FALLBACK_ICON[dept];
  return buildVisualSpec(fallback.iconKey, fallback.label, dept);
}
