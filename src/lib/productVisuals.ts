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
  | 'basket';

export interface ProductVisualSpec {
  iconKey: ProductIconKey;
  label: string;
  department: DepartmentTone;
  frameClass: string;
  badgeClass: string;
}

const DEPARTMENT_STYLES: Record<
  DepartmentTone,
  { frameClass: string; badgeClass: string }
> = {
  Groceries: {
    frameClass:
      'bg-gradient-to-br from-emerald-50/95 via-lime-50/90 to-white border-emerald-200/80 shadow-xs',
    badgeClass: 'bg-emerald-500/12 text-emerald-800 border-emerald-200/70',
  },
  Hardware: {
    frameClass:
      'bg-gradient-to-br from-amber-50/95 via-slate-50/90 to-white border-amber-200/80 shadow-xs',
    badgeClass: 'bg-amber-500/12 text-amber-900 border-amber-200/70',
  },
  'Clothes & Fashion': {
    frameClass:
      'bg-gradient-to-br from-fuchsia-50/95 via-purple-50/90 to-white border-fuchsia-200/80 shadow-xs',
    badgeClass: 'bg-purple-500/12 text-purple-800 border-purple-200/70',
  },
  Shoes: {
    frameClass:
      'bg-gradient-to-br from-sky-50/95 via-indigo-50/90 to-white border-sky-200/80 shadow-xs',
    badgeClass: 'bg-sky-500/12 text-sky-900 border-sky-200/70',
  },
  'Fast Food & Dining': {
    frameClass:
      'bg-gradient-to-br from-orange-50/95 via-rose-50/90 to-white border-orange-200/80 shadow-xs',
    badgeClass: 'bg-orange-500/12 text-orange-900 border-orange-200/70',
  },
};

interface PhraseVisualEntry {
  phrase: string;
  iconKey: ProductIconKey;
  label: string;
  department: DepartmentTone;
}

const RAW_PHRASE_RULES: PhraseVisualEntry[] = [
  // --- Baking, Flour & Cereals ---
  { phrase: 'self-raising wheat flour', iconKey: 'flour', label: 'Wheat Flour', department: 'Groceries' },
  { phrase: 'self raising wheat flour', iconKey: 'flour', label: 'Wheat Flour', department: 'Groceries' },
  { phrase: 'chapati baking flour', iconKey: 'flour', label: 'Baking Flour', department: 'Groceries' },
  { phrase: 'all-purpose wheat flour', iconKey: 'flour', label: 'Wheat Flour', department: 'Groceries' },
  { phrase: 'fortified maize meal', iconKey: 'flour', label: 'Maize Flour', department: 'Groceries' },
  { phrase: 'white maize flour', iconKey: 'flour', label: 'Maize Flour', department: 'Groceries' },
  { phrase: 'whole grain wimbi', iconKey: 'flour', label: 'Wimbi Flour', department: 'Groceries' },
  { phrase: 'baking flour', iconKey: 'flour', label: 'Baking Flour', department: 'Groceries' },
  { phrase: 'wheat flour', iconKey: 'flour', label: 'Wheat Flour', department: 'Groceries' },
  { phrase: 'maize flour', iconKey: 'flour', label: 'Maize Flour', department: 'Groceries' },
  { phrase: 'corn flour', iconKey: 'flour', label: 'Corn Flour', department: 'Groceries' },
  { phrase: 'wimbi flour', iconKey: 'flour', label: 'Wimbi Flour', department: 'Groceries' },
  { phrase: 'porridge flour', iconKey: 'flour', label: 'Porridge Flour', department: 'Groceries' },
  { phrase: 'atta mark', iconKey: 'flour', label: 'Atta Flour', department: 'Groceries' },
  { phrase: 'uji mix', iconKey: 'flour', label: 'Uji Mix', department: 'Groceries' },
  { phrase: 'jogoo', iconKey: 'flour', label: 'Maize Flour', department: 'Groceries' },
  { phrase: 'pembe', iconKey: 'flour', label: 'Flour & Unga', department: 'Groceries' },
  { phrase: 'soko', iconKey: 'flour', label: 'Maize Flour', department: 'Groceries' },
  { phrase: 'exe', iconKey: 'flour', label: 'Wheat Flour', department: 'Groceries' },
  { phrase: 'unga', iconKey: 'flour', label: 'Maize Flour', department: 'Groceries' },
  { phrase: 'flour', iconKey: 'flour', label: 'Flour Pack', department: 'Groceries' },
  { phrase: 'oats', iconKey: 'flour', label: 'Rolled Oats', department: 'Groceries' },

  // --- Rice & Pulses / Beans ---
  { phrase: 'mwea pishori rice', iconKey: 'rice', label: 'Pishori Rice', department: 'Groceries' },
  { phrase: 'basmati pishori rice', iconKey: 'rice', label: 'Pishori Rice', department: 'Groceries' },
  { phrase: 'pishori rice', iconKey: 'rice', label: 'Pishori Rice', department: 'Groceries' },
  { phrase: 'basmati rice', iconKey: 'rice', label: 'Basmati Rice', department: 'Groceries' },
  { phrase: 'biryani rice', iconKey: 'rice', label: 'Biryani Rice', department: 'Groceries' },
  { phrase: 'brown rice', iconKey: 'rice', label: 'Brown Rice', department: 'Groceries' },
  { phrase: 'white rice', iconKey: 'rice', label: 'White Rice', department: 'Groceries' },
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
  { phrase: 'rice', iconKey: 'rice', label: 'Rice', department: 'Groceries' },

  // --- Oils, Sugar, Salt, Spices, Noodles, Spreads ---
  { phrase: 'sunflower cooking oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Groceries' },
  { phrase: 'vegetable cooking oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Groceries' },
  { phrase: 'cooking oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Groceries' },
  { phrase: 'salad oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Groceries' },
  { phrase: 'olive oil', iconKey: 'cooking_oil', label: 'Olive Oil', department: 'Groceries' },
  { phrase: 'corn oil', iconKey: 'cooking_oil', label: 'Corn Oil', department: 'Groceries' },
  { phrase: 'cooking fat', iconKey: 'cooking_oil', label: 'Cooking Fat', department: 'Groceries' },
  { phrase: 'elianto', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Groceries' },
  { phrase: 'fresh fri', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Groceries' },
  { phrase: 'salit', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Groceries' },
  { phrase: 'rina', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Groceries' },
  { phrase: 'kimbo', iconKey: 'cooking_oil', label: 'Cooking Fat', department: 'Groceries' },
  { phrase: 'kasuku', iconKey: 'cooking_oil', label: 'Cooking Fat', department: 'Groceries' },
  { phrase: 'oil', iconKey: 'cooking_oil', label: 'Cooking Oil', department: 'Groceries' },
  { phrase: 'brown cane sugar', iconKey: 'sugar', label: 'Brown Sugar', department: 'Groceries' },
  { phrase: 'brown sugar', iconKey: 'sugar', label: 'Brown Sugar', department: 'Groceries' },
  { phrase: 'white sugar', iconKey: 'sugar', label: 'White Sugar', department: 'Groceries' },
  { phrase: 'mumias sugar', iconKey: 'sugar', label: 'Sugar Pack', department: 'Groceries' },
  { phrase: 'kabras sugar', iconKey: 'sugar', label: 'Sugar Pack', department: 'Groceries' },
  { phrase: 'sukari', iconKey: 'sugar', label: 'Sugar Pack', department: 'Groceries' },
  { phrase: 'sugar', iconKey: 'sugar', label: 'Sugar Pack', department: 'Groceries' },
  { phrase: 'iodized table salt', iconKey: 'salt', label: 'Table Salt', department: 'Groceries' },
  { phrase: 'kensalt', iconKey: 'salt', label: 'Table Salt', department: 'Groceries' },
  { phrase: 'table salt', iconKey: 'salt', label: 'Table Salt', department: 'Groceries' },
  { phrase: 'sea salt', iconKey: 'salt', label: 'Sea Salt', department: 'Groceries' },
  { phrase: 'salt', iconKey: 'salt', label: 'Salt Pack', department: 'Groceries' },
  { phrase: 'pilau masala', iconKey: 'spice', label: 'Spices & Masala', department: 'Groceries' },
  { phrase: 'royco mchuzi', iconKey: 'spice', label: 'Seasoning & Spices', department: 'Groceries' },
  { phrase: 'tomato paste', iconKey: 'spice', label: 'Tomato Paste', department: 'Groceries' },
  { phrase: 'baking powder', iconKey: 'spice', label: 'Baking Powder', department: 'Groceries' },
  { phrase: 'curry powder', iconKey: 'spice', label: 'Curry Powder', department: 'Groceries' },
  { phrase: 'black pepper', iconKey: 'spice', label: 'Black Pepper', department: 'Groceries' },
  { phrase: 'yeast', iconKey: 'spice', label: 'Baking Yeast', department: 'Groceries' },
  { phrase: 'royco', iconKey: 'spice', label: 'Seasoning', department: 'Groceries' },
  { phrase: 'peanut butter creamy', iconKey: 'peanut_butter', label: 'Peanut Butter', department: 'Groceries' },
  { phrase: 'peanut butter', iconKey: 'peanut_butter', label: 'Peanut Butter', department: 'Groceries' },
  { phrase: 'blue band', iconKey: 'honey_jam', label: 'Margarine', department: 'Groceries' },
  { phrase: 'margarine', iconKey: 'honey_jam', label: 'Margarine', department: 'Groceries' },
  { phrase: 'pure honey', iconKey: 'honey_jam', label: 'Pure Honey', department: 'Groceries' },
  { phrase: 'fruit jam', iconKey: 'honey_jam', label: 'Fruit Jam', department: 'Groceries' },
  { phrase: 'honey', iconKey: 'honey_jam', label: 'Honey Jar', department: 'Groceries' },
  { phrase: 'spaghetti', iconKey: 'noodles', label: 'Pasta & Noodles', department: 'Groceries' },
  { phrase: 'macaroni', iconKey: 'noodles', label: 'Pasta & Noodles', department: 'Groceries' },
  { phrase: 'indomie', iconKey: 'noodles', label: 'Instant Noodles', department: 'Groceries' },
  { phrase: 'noodles', iconKey: 'noodles', label: 'Noodles', department: 'Groceries' },
  { phrase: 'pasta', iconKey: 'noodles', label: 'Pasta', department: 'Groceries' },

  // --- Dairy, Bakery, Eggs, Tea & Water ---
  { phrase: 'long life uht milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'long-life uht milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'fresh whole milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'brookside milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'fresha milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'tuzo milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'fresh milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'whole milk', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'brookside', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'fresha', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'maziwa', iconKey: 'milk', label: 'Fresh Milk', department: 'Groceries' },
  { phrase: 'yoghurt', iconKey: 'milk', label: 'Yoghurt', department: 'Groceries' },
  { phrase: 'yogurt', iconKey: 'milk', label: 'Yoghurt', department: 'Groceries' },
  { phrase: 'milk', iconKey: 'milk', label: 'Milk Carton', department: 'Groceries' },
  { phrase: 'mala', iconKey: 'milk', label: 'Fermented Milk', department: 'Groceries' },
  { phrase: 'white bread', iconKey: 'bread', label: 'Bread Loaf', department: 'Groceries' },
  { phrase: 'brown bread', iconKey: 'bread', label: 'Brown Bread', department: 'Groceries' },
  { phrase: 'supaloaf', iconKey: 'bread', label: 'Bread Loaf', department: 'Groceries' },
  { phrase: 'broadways', iconKey: 'bread', label: 'Bread Loaf', department: 'Groceries' },
  { phrase: 'bread', iconKey: 'bread', label: 'Bread Loaf', department: 'Groceries' },
  { phrase: 'weetabix', iconKey: 'bread', label: 'Breakfast Cereal', department: 'Groceries' },
  { phrase: 'tray of eggs', iconKey: 'egg', label: 'Egg Tray', department: 'Groceries' },
  { phrase: 'kienyeji eggs', iconKey: 'egg', label: 'Kienyeji Eggs', department: 'Groceries' },
  { phrase: 'eggs', iconKey: 'egg', label: 'Fresh Eggs', department: 'Groceries' },
  { phrase: 'egg', iconKey: 'egg', label: 'Fresh Eggs', department: 'Groceries' },
  { phrase: 'kenyan black tea leaves', iconKey: 'tea', label: 'Kenyan Tea', department: 'Groceries' },
  { phrase: 'black tea leaves', iconKey: 'tea', label: 'Kenyan Tea', department: 'Groceries' },
  { phrase: 'kericho gold', iconKey: 'tea', label: 'Kenyan Tea', department: 'Groceries' },
  { phrase: 'ketepa tea', iconKey: 'tea', label: 'Kenyan Tea', department: 'Groceries' },
  { phrase: 'tea leaves', iconKey: 'tea', label: 'Tea Leaves', department: 'Groceries' },
  { phrase: 'green tea', iconKey: 'tea', label: 'Green Tea', department: 'Groceries' },
  { phrase: 'black tea', iconKey: 'tea', label: 'Black Tea', department: 'Groceries' },
  { phrase: 'ketepa', iconKey: 'tea', label: 'Kenyan Tea', department: 'Groceries' },
  { phrase: 'kericho', iconKey: 'tea', label: 'Kenyan Tea', department: 'Groceries' },
  { phrase: 'majani', iconKey: 'tea', label: 'Tea Leaves', department: 'Groceries' },
  { phrase: 'tea', iconKey: 'tea', label: 'Tea Leaves', department: 'Groceries' },
  { phrase: 'nescafe', iconKey: 'tea_coffee', label: 'Coffee', department: 'Groceries' },
  { phrase: 'coffee', iconKey: 'tea_coffee', label: 'Coffee', department: 'Groceries' },
  { phrase: 'milo', iconKey: 'tea_coffee', label: 'Cocoa Drink', department: 'Groceries' },
  { phrase: 'drinking water', iconKey: 'water', label: 'Bottled Water', department: 'Groceries' },
  { phrase: 'mineral water', iconKey: 'water', label: 'Mineral Water', department: 'Groceries' },
  { phrase: 'water refill', iconKey: 'water', label: 'Purified Water', department: 'Groceries' },
  { phrase: 'dasani', iconKey: 'water', label: 'Bottled Water', department: 'Groceries' },
  { phrase: 'keringet', iconKey: 'water', label: 'Mineral Water', department: 'Groceries' },

  // --- Fresh Produce & Butchery ---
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
  { phrase: 'beef sausages', iconKey: 'sausage', label: 'Sausages', department: 'Groceries' },
  { phrase: 'smokie', iconKey: 'sausage', label: 'Smokies', department: 'Groceries' },
  { phrase: 'sausage', iconKey: 'sausage', label: 'Sausages', department: 'Groceries' },
  { phrase: 'beef steak', iconKey: 'meat', label: 'Fresh Beef', department: 'Groceries' },
  { phrase: 'minced beef', iconKey: 'meat', label: 'Minced Beef', department: 'Groceries' },
  { phrase: 'mutton', iconKey: 'meat', label: 'Mutton', department: 'Groceries' },
  { phrase: 'beef', iconKey: 'meat', label: 'Fresh Beef', department: 'Groceries' },

  // --- Cleaning, Personal Care, Baby & Fuel ---
  { phrase: 'washing powder', iconKey: 'soap', label: 'Detergent', department: 'Groceries' },
  { phrase: 'dishwashing liquid', iconKey: 'soap', label: 'Dishwashing Soap', department: 'Groceries' },
  { phrase: 'bar soap', iconKey: 'soap', label: 'Bar Soap', department: 'Groceries' },
  { phrase: 'toilet tissue', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Groceries' },
  { phrase: 'toilet paper', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Groceries' },
  { phrase: 'velvex', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Groceries' },
  { phrase: 'hanan', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Groceries' },
  { phrase: 'tissue', iconKey: 'tissue', label: 'Tissue Rolls', department: 'Groceries' },
  { phrase: 'toothpaste', iconKey: 'toothpaste', label: 'Toothpaste', department: 'Groceries' },
  { phrase: 'colgate', iconKey: 'toothpaste', label: 'Toothpaste', department: 'Groceries' },
  { phrase: 'baby diapers', iconKey: 'diaper', label: 'Baby Diapers', department: 'Groceries' },
  { phrase: 'pampers', iconKey: 'diaper', label: 'Baby Diapers', department: 'Groceries' },
  { phrase: 'diapers', iconKey: 'diaper', label: 'Baby Diapers', department: 'Groceries' },
  { phrase: 'sanitary pads', iconKey: 'diaper', label: 'Personal Care', department: 'Groceries' },
  { phrase: 'panadol', iconKey: 'medicine', label: 'Pharmacy', department: 'Groceries' },
  { phrase: 'paracetamol', iconKey: 'medicine', label: 'Pharmacy', department: 'Groceries' },
  { phrase: 'cooking gas', iconKey: 'gas', label: 'Cooking Gas', department: 'Groceries' },
  { phrase: 'lpg refill', iconKey: 'gas', label: 'Cooking Gas', department: 'Groceries' },
  { phrase: 'progas', iconKey: 'gas', label: 'Cooking Gas', department: 'Groceries' },
  { phrase: 'k-gas', iconKey: 'gas', label: 'Cooking Gas', department: 'Groceries' },

  // --- Hardware & Construction ---
  { phrase: 'portland cement', iconKey: 'cement', label: 'Cement Bag', department: 'Hardware' },
  { phrase: 'bamburi cement', iconKey: 'cement', label: 'Cement Bag', department: 'Hardware' },
  { phrase: 'simba cement', iconKey: 'cement', label: 'Cement Bag', department: 'Hardware' },
  { phrase: 'cement', iconKey: 'cement', label: 'Cement Bag', department: 'Hardware' },
  { phrase: 'box profile mabati', iconKey: 'mabati', label: 'Mabati Roofing', department: 'Hardware' },
  { phrase: 'corrugated mabati', iconKey: 'mabati', label: 'Mabati Roofing', department: 'Hardware' },
  { phrase: 'mabati', iconKey: 'mabati', label: 'Mabati Roofing', department: 'Hardware' },
  { phrase: 'wire nails', iconKey: 'nails', label: 'Wire Nails', department: 'Hardware' },
  { phrase: 'roofing nails', iconKey: 'nails', label: 'Roofing Nails', department: 'Hardware' },
  { phrase: 'screws', iconKey: 'nails', label: 'Nails & Screws', department: 'Hardware' },
  { phrase: 'nails', iconKey: 'nails', label: 'Wire Nails', department: 'Hardware' },
  { phrase: 'claw hammer', iconKey: 'hammer', label: 'Claw Hammer', department: 'Hardware' },
  { phrase: 'hammer', iconKey: 'hammer', label: 'Claw Hammer', department: 'Hardware' },
  { phrase: 'adjustable wrench', iconKey: 'wrench', label: 'Wrench & Spanner', department: 'Hardware' },
  { phrase: 'spanner', iconKey: 'wrench', label: 'Spanner', department: 'Hardware' },
  { phrase: 'wrench', iconKey: 'wrench', label: 'Wrench', department: 'Hardware' },
  { phrase: 'power drill', iconKey: 'drill', label: 'Power Drill', department: 'Hardware' },
  { phrase: 'angle grinder', iconKey: 'drill', label: 'Power Tool', department: 'Hardware' },
  { phrase: 'deformed steel bar', iconKey: 'steel', label: 'Steel Rebar', department: 'Hardware' },
  { phrase: 'barbed wire', iconKey: 'steel', label: 'Steel & Wire', department: 'Hardware' },
  { phrase: 'emulsion paint', iconKey: 'paint', label: 'Wall Paint', department: 'Hardware' },
  { phrase: 'gloss paint', iconKey: 'paint', label: 'Gloss Paint', department: 'Hardware' },
  { phrase: 'crown paint', iconKey: 'paint', label: 'Paint Bucket', department: 'Hardware' },
  { phrase: 'paint', iconKey: 'paint', label: 'Paint Bucket', department: 'Hardware' },
  { phrase: 'water tank', iconKey: 'tank', label: 'Water Tank', department: 'Hardware' },
  { phrase: 'ppr pipe', iconKey: 'pipe', label: 'Plumbing Pipe', department: 'Hardware' },
  { phrase: 'pvc pipe', iconKey: 'pipe', label: 'Plumbing Pipe', department: 'Hardware' },
  { phrase: 'ceramic floor tile', iconKey: 'tile', label: 'Floor Tiles', department: 'Hardware' },
  { phrase: 'padlock', iconKey: 'lock', label: 'Security Padlock', department: 'Hardware' },
  { phrase: 'extension cable', iconKey: 'electric', label: 'Electrical', department: 'Hardware' },
  { phrase: 'led bulb', iconKey: 'electric', label: 'LED Lighting', department: 'Hardware' },
  { phrase: 'timber', iconKey: 'timber', label: 'Timber Planks', department: 'Hardware' },
  { phrase: 'ladder', iconKey: 'ladder', label: 'Site Ladder', department: 'Hardware' },
  { phrase: 'jembe', iconKey: 'jembe', label: 'Jembe & Farm Tool', department: 'Hardware' },
  { phrase: 'panga', iconKey: 'jembe', label: 'Panga & Farm Tool', department: 'Hardware' },
  { phrase: 'smartphone', iconKey: 'phone', label: 'Smartphone', department: 'Hardware' },
  { phrase: 'smart tv', iconKey: 'tv_screen', label: 'Smart TV', department: 'Hardware' },
  { phrase: 'electric kettle', iconKey: 'kettle', label: 'Electric Kettle', department: 'Hardware' },

  // --- Shoes & Apparel ---
  { phrase: 'running sneakers', iconKey: 'sneaker', label: 'Sneakers', department: 'Shoes' },
  { phrase: 'canvas sneakers', iconKey: 'sneaker', label: 'Sneakers', department: 'Shoes' },
  { phrase: 'sneakers', iconKey: 'sneaker', label: 'Sneakers', department: 'Shoes' },
  { phrase: 'gumboot', iconKey: 'boot', label: 'Safety Boots', department: 'Shoes' },
  { phrase: 'safety boot', iconKey: 'boot', label: 'Safety Boots', department: 'Shoes' },
  { phrase: 'chelsea boot', iconKey: 'boot', label: 'Leather Boots', department: 'Shoes' },
  { phrase: 'safari sandal', iconKey: 'sandal', label: 'Sandals', department: 'Shoes' },
  { phrase: 'high heels', iconKey: 'heel', label: 'Dress Shoes', department: 'Shoes' },
  { phrase: 'school shoes', iconKey: 'heel', label: 'School Shoes', department: 'Shoes' },
  { phrase: 'cotton t-shirt', iconKey: 'shirt', label: 'T-Shirt', department: 'Clothes & Fashion' },
  { phrase: 'polo shirt', iconKey: 'shirt', label: 'Polo Shirt', department: 'Clothes & Fashion' },
  { phrase: 'denim jeans', iconKey: 'trousers', label: 'Denim Jeans', department: 'Clothes & Fashion' },
  { phrase: 'kitenge dress', iconKey: 'dress', label: 'Kitenge Dress', department: 'Clothes & Fashion' },
  { phrase: 'zip hoodie', iconKey: 'jacket', label: 'Hoodie & Jacket', department: 'Clothes & Fashion' },
  { phrase: 'maasai shuka', iconKey: 'textile', label: 'Shuka & Textiles', department: 'Clothes & Fashion' },
  { phrase: 'backpack', iconKey: 'bag', label: 'Backpack', department: 'Clothes & Fashion' },

  // --- Prepared Fast Food & Dining (evaluated AFTER baking ingredients) ---
  { phrase: 'beef burger combo', iconKey: 'burger', label: 'Burger Combo', department: 'Fast Food & Dining' },
  { phrase: 'chicken burger', iconKey: 'burger', label: 'Burger', department: 'Fast Food & Dining' },
  { phrase: 'cheeseburger', iconKey: 'burger', label: 'Burger', department: 'Fast Food & Dining' },
  { phrase: 'burger', iconKey: 'burger', label: 'Burger', department: 'Fast Food & Dining' },
  { phrase: 'pepperoni pizza', iconKey: 'pizza', label: 'Pizza', department: 'Fast Food & Dining' },
  { phrase: 'pizza', iconKey: 'pizza', label: 'Pizza', department: 'Fast Food & Dining' },
  { phrase: 'masala fries', iconKey: 'fries', label: 'Fries', department: 'Fast Food & Dining' },
  { phrase: 'french fries', iconKey: 'fries', label: 'Fries', department: 'Fast Food & Dining' },
  { phrase: 'chips', iconKey: 'fries', label: 'Chips & Fries', department: 'Fast Food & Dining' },
  { phrase: 'fries', iconKey: 'fries', label: 'Fries', department: 'Fast Food & Dining' },
  { phrase: 'chicken wings', iconKey: 'chicken', label: 'Grill & Chicken', department: 'Fast Food & Dining' },
  { phrase: 'nyama choma', iconKey: 'chicken', label: 'Nyama Choma', department: 'Fast Food & Dining' },
  { phrase: 'fried chicken', iconKey: 'chicken', label: 'Fried Chicken', department: 'Fast Food & Dining' },
  { phrase: 'chicken pilau', iconKey: 'pilau', label: 'Pilau Meal', department: 'Fast Food & Dining' },
  { phrase: 'beef pilau', iconKey: 'pilau', label: 'Pilau Meal', department: 'Fast Food & Dining' },
  { phrase: 'pilau', iconKey: 'pilau', label: 'Pilau Meal', department: 'Fast Food & Dining' },
  { phrase: 'chapati', iconKey: 'chapati', label: 'Chapati', department: 'Fast Food & Dining' },
  { phrase: 'samosa', iconKey: 'pastry', label: 'Samosa & Snacks', department: 'Fast Food & Dining' },
  { phrase: 'mandazi', iconKey: 'pastry', label: 'Mandazi & Snacks', department: 'Fast Food & Dining' },
  { phrase: 'milkshake', iconKey: 'drink', label: 'Cafe & Drinks', department: 'Fast Food & Dining' },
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
  // 1. Baking / Cooking Ingredients & Staple Groceries
  {
    pattern:
      /\b(baking flour|wheat flour|maize flour|corn flour|self[- ]raising|all[- ]purpose|atta|flour|unga|jogoo|pembe|exe|soko|hostess|wimbi|uji|millet|sorghum|cassava|oatmeal|oats|porridge)\b/i,
    iconKey: 'flour',
    label: 'Flour & Grains',
    department: 'Groceries',
  },
  {
    pattern: /\b(pishori|basmati|biryani rice|brown rice|white rice|rice)\b/i,
    iconKey: 'rice',
    label: 'Rice',
    department: 'Groceries',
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
    department: 'Groceries',
  },
  {
    pattern: /\b(salt|kensalt|bicarbonate|baking soda)\b/i,
    iconKey: 'salt',
    label: 'Salt & Baking',
    department: 'Groceries',
  },
  {
    pattern:
      /\b(cooking oil|vegetable oil|corn oil|sunflower oil|elianto|salit|rina|fresh fri|olive oil|kimbo|kasuku|oil)\b/i,
    iconKey: 'cooking_oil',
    label: 'Cooking Oil',
    department: 'Groceries',
  },
  {
    pattern: /\b(royco|mchuzi|masala|spice|curry powder|vinegar|soy sauce|tomato paste|yeast|baking powder|ketchup)\b/i,
    iconKey: 'spice',
    label: 'Spices & Sauces',
    department: 'Groceries',
  },
  {
    pattern: /\b(peanut butter)\b/i,
    iconKey: 'peanut_butter',
    label: 'Peanut Butter',
    department: 'Groceries',
  },
  {
    pattern: /\b(honey|jam|blue band|margarine|nutella|spread)\b/i,
    iconKey: 'honey_jam',
    label: 'Spreads & Honey',
    department: 'Groceries',
  },
  {
    pattern: /\b(pasta|spaghetti|macaroni|indomie|noodle|noodles)\b/i,
    iconKey: 'noodles',
    label: 'Pasta & Noodles',
    department: 'Groceries',
  },
  {
    pattern: /\b(milk|uht|maziwa|brookside|tuzo|ilo|fresha|kinangop|mala|yoghurt|yogurt|butter|ghee|cheese|cream|dairy)\b/i,
    iconKey: 'milk',
    label: 'Dairy',
    department: 'Groceries',
  },
  {
    pattern: /\b(bread|festive|supaloaf|broadways|bun|loaf|toast|biscuit|weetabix|cornflake|cereal)\b/i,
    iconKey: 'bread',
    label: 'Bakery & Cereal',
    department: 'Groceries',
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
    department: 'Groceries',
  },
  {
    pattern: /\b(coffee|nescafe|dormans|milo|cocoa|drinking chocolate)\b/i,
    iconKey: 'tea_coffee',
    label: 'Coffee & Cocoa',
    department: 'Groceries',
  },
  {
    pattern: /\b(mineral water|drinking water|water refill|purified water|dasani|keringet|aquamist)\b/i,
    iconKey: 'water',
    label: 'Bottled Water',
    department: 'Groceries',
  },

  // 2. Hardware & Construction
  {
    pattern: /\b(cement|bamburi|simba|savannah|nyati|blue triangle|ndovu|grout|gypsum|mortar|lime|adhesive|sikaproof)\b/i,
    iconKey: 'cement',
    label: 'Cement & Mortar',
    department: 'Hardware',
  },
  {
    pattern: /\b(mabati|roofing|box profile|corrugated|versatile|gutter|flashing|ridge cap|tarpaulin)\b/i,
    iconKey: 'mabati',
    label: 'Roofing & Mabati',
    department: 'Hardware',
  },
  {
    pattern: /\b(nails|nail|screw|bolt|nut|rivet|staple)\b/i,
    iconKey: 'nails',
    label: 'Nails & Fasteners',
    department: 'Hardware',
  },
  {
    pattern: /\b(rebar|deformed|steel bar|wire|mesh|brc|hollow section|gi pipe|barbed|chain link|razor wire|hinges|gate)\b/i,
    iconKey: 'steel',
    label: 'Steel & Wire',
    department: 'Hardware',
  },
  {
    pattern: /\b(timber|cypress|pine|plywood|blockboard|mdf|wood preservative|varnish|wood)\b/i,
    iconKey: 'timber',
    label: 'Timber & Boards',
    department: 'Hardware',
  },
  {
    pattern: /\b(paint|crown|duracoat|plascon|emulsion|gloss|primer|thinner|paint brush|roller|putty|sealer)\b/i,
    iconKey: 'paint',
    label: 'Paint & Finish',
    department: 'Hardware',
  },
  {
    pattern: /\b(ppr|hdpe|pvc|waste pipe|elbow|tee connector|valve|stop cock|tap|mixer|sink|shower)\b/i,
    iconKey: 'pipe',
    label: 'Plumbing & Pipes',
    department: 'Hardware',
  },
  {
    pattern: /\b(water tank|roto|kentank|water heater|ariston|booster pump|pedrollo)\b/i,
    iconKey: 'tank',
    label: 'Tanks & Pumps',
    department: 'Hardware',
  },
  {
    pattern: /\b(drill|grinder|jigsaw|welding|welder|cutting disc|bosch|ingco|makita|total tools)\b/i,
    iconKey: 'drill',
    label: 'Power Tools',
    department: 'Hardware',
  },
  {
    pattern: /\b(spanner|wrench|pliers|screwdriver)\b/i,
    iconKey: 'wrench',
    label: 'Wrench & Spanners',
    department: 'Hardware',
  },
  {
    pattern: /\b(hammer|shovel|spade|pickaxe|tape measure|saw|chisel|trowel)\b/i,
    iconKey: 'hammer',
    label: 'Hand Tools',
    department: 'Hardware',
  },
  {
    pattern: /\b(led|floodlight|solar|inverter|battery|breaker|mcb|switch|socket|cable|conduit|bulb|extension|charger)\b/i,
    iconKey: 'electric',
    label: 'Electrical & Solar',
    department: 'Hardware',
  },
  {
    pattern: /\b(padlock|viro|mortise|lock|yale|union|cylinder|key)\b/i,
    iconKey: 'lock',
    label: 'Locks & Security',
    department: 'Hardware',
  },
  {
    pattern: /\b(tile|porcelain|ceramic|toilet|cabro|stone|ballast|sand|block|manhole|glass|window|aluminium|foam|shade net)\b/i,
    iconKey: 'tile',
    label: 'Tiles & Masonry',
    department: 'Hardware',
  },
  {
    pattern: /\b(ladder|wheelbarrow|fencing post)\b/i,
    iconKey: 'ladder',
    label: 'Site Gear',
    department: 'Hardware',
  },
  {
    pattern: /\b(jembe|hoe|panga|slasher|rake|fork jembe)\b/i,
    iconKey: 'jembe',
    label: 'Farm Tools',
    department: 'Hardware',
  },
  {
    pattern: /\b(smartphone|phone|tecno|infinix|samsung|iphone|redmi|tablet)\b/i,
    iconKey: 'phone',
    label: 'Phones & Devices',
    department: 'Hardware',
  },
  {
    pattern: /\b(tv|television|monitor|screen|laptop|fridge|freezer|woofer|speaker)\b/i,
    iconKey: 'tv_screen',
    label: 'TV & Electronics',
    department: 'Hardware',
  },
  {
    pattern: /\b(kettle|iron box|blender|microwave|cooker|toaster|dispenser|appliance)\b/i,
    iconKey: 'kettle',
    label: 'Home Appliances',
    department: 'Hardware',
  },

  // 3. Shoes & Footwear
  {
    pattern: /\b(sneaker|sneakers|trainer|running shoe|air force|jordan|canvas shoe|skate|converse|vans|adidas|nike|puma|football boot|cleat)\b/i,
    iconKey: 'sneaker',
    label: 'Sneakers & Trainers',
    department: 'Shoes',
  },
  {
    pattern: /\b(gumboot|rain boot|safety boot|chelsea boot|timberland|hiking boot|ankle boot|combat boot|boot)\b/i,
    iconKey: 'boot',
    label: 'Boots & Safety',
    department: 'Shoes',
  },
  {
    pattern: /\b(sandal|akala|slipper|slide|flip-flop|croc|clog|open shoe|safari sandal)\b/i,
    iconKey: 'sandal',
    label: 'Sandals & Slides',
    department: 'Shoes',
  },
  {
    pattern: /\b(heel|heels|stiletto|wedge|pump|oxford|brogue|loafer|moccasin|toughees|school shoe|bata|ballet flat|shoe|shoes)\b/i,
    iconKey: 'heel',
    label: 'Formal & School Shoes',
    department: 'Shoes',
  },

  // 4. Clothes & Fashion
  {
    pattern: /\b(t-shirt|tee|polo|shirt|blouse|top|jersey|kit|vest|singlet|kanzu|tunic)\b/i,
    iconKey: 'shirt',
    label: 'Shirts & Tops',
    department: 'Clothes & Fashion',
  },
  {
    pattern: /\b(jeans|trouser|chino|cargo|jogger|legging|short|boxer|brief|underwear|panties|socks)\b/i,
    iconKey: 'trousers',
    label: 'Trousers & Denim',
    department: 'Clothes & Fashion',
  },
  {
    pattern: /\b(dress|gown|skirt|kitenge|abaya|hijab|maternity|suit|necktie|uniform|kurta|saree)\b/i,
    iconKey: 'dress',
    label: 'Dresses & Tradition',
    department: 'Clothes & Fashion',
  },
  {
    pattern: /\b(hoodie|jacket|coat|blazer|sweater|cardigan|pullover|windbreaker|raincoat|trench|puffer)\b/i,
    iconKey: 'jacket',
    label: 'Outerwear & Knit',
    department: 'Clothes & Fashion',
  },
  {
    pattern: /\b(kikoy|shuka|leso|khanga|duvet|bedsheet|blanket|towel|pillow|curtain|mosquito net|scarf|shawl)\b/i,
    iconKey: 'textile',
    label: 'Textiles & Linen',
    department: 'Clothes & Fashion',
  },
  {
    pattern: /\b(backpack|handbag|tote|sling bag|wallet|belt|cap|hat|beanie|sunglasses)\b/i,
    iconKey: 'bag',
    label: 'Bags & Accessories',
    department: 'Clothes & Fashion',
  },

  // 5. Fast Food & Prepared Restaurant Dishes
  {
    pattern: /\b(burger|cheeseburger|sandwich|club|sub|wrap|shawarma|hotdog|kebab|rolex)\b/i,
    iconKey: 'burger',
    label: 'Burgers & Wraps',
    department: 'Fast Food & Dining',
  },
  {
    pattern: /\b(pizza|margherita|pepperoni|hawaiian|flatbread)\b/i,
    iconKey: 'pizza',
    label: 'Pizza',
    department: 'Fast Food & Dining',
  },
  {
    pattern: /\b(chips|fries|bhajia|masala fries|potato wedge|viazi)\b/i,
    iconKey: 'fries',
    label: 'Fries & Bhajia',
    department: 'Fast Food & Dining',
  },
  {
    pattern: /\b(pilau|biryani|rice bowl|githeri|mukimo|matoke|ugali|curry|wok|platter|tilapia meal|fish & chips)\b/i,
    iconKey: 'pilau',
    label: 'Kenyan Meals & Pilau',
    department: 'Fast Food & Dining',
  },
  {
    pattern: /\b(chapati|mahamri)\b/i,
    iconKey: 'chapati',
    label: 'Chapati & Flatbread',
    department: 'Fast Food & Dining',
  },
  {
    pattern: /\b(samosa|mandazi|croissant|waffle|pancake|muffin|donut|doughnut|cake|pie|spring roll)\b/i,
    iconKey: 'pastry',
    label: 'Pastries & Snacks',
    department: 'Fast Food & Dining',
  },
  {
    pattern: /\b(nyama choma|mbuzi|fried chicken|roast chicken|chicken wings|drumstick|kenchic|galitos|kfc|steak|ribs|mutura|skewers|mishkaki|tikka|chicken)\b/i,
    iconKey: 'chicken',
    label: 'Grill & Choma',
    department: 'Fast Food & Dining',
  },
  {
    pattern: /\b(latte|cappuccino|espresso|mocha|milkshake|smoothie|dawa|chai|soda|fanta|coca-cola|sprite|stoney|juice|java house|artcaffe)\b/i,
    iconKey: 'drink',
    label: 'Cafes & Drinks',
    department: 'Fast Food & Dining',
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
    department: 'Groceries',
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
    department: 'Groceries',
  },
  {
    pattern: /\b(colgate|toothpaste|toothbrush|mouthwash)\b/i,
    iconKey: 'toothpaste',
    label: 'Oral Care',
    department: 'Groceries',
  },
  {
    pattern: /\b(pampers|diaper|diapers|wipes|sanitary|always|molfix)\b/i,
    iconKey: 'diaper',
    label: 'Baby & Hygiene',
    department: 'Groceries',
  },
  {
    pattern: /\b(ariel|omo|sunlight|persil|soap|geisha|menengai|jamaa|jik|bleach|harpic|dettol|sponge|steel wool|broom|mop|doom|bin|trash bag|air freshener)\b/i,
    iconKey: 'soap',
    label: 'Cleaning & Laundry',
    department: 'Groceries',
  },
  {
    pattern: /\b(panadol|paracetamol|syrup|bandage|plaster|antiseptic|nivea|vaseline|lotion|shampoo|deodorant)\b/i,
    iconKey: 'medicine',
    label: 'Personal & Health',
    department: 'Groceries',
  },
  {
    pattern: /\b(gas|progas|totalenergies|k-gas|afrigas|lpg|charcoal|makaa|matchbox|kerosene|paraffin)\b/i,
    iconKey: 'gas',
    label: 'Cooking Gas & Fuel',
    department: 'Groceries',
  },
];

const DEPARTMENT_FALLBACK_ICON: Record<DepartmentTone, { iconKey: ProductIconKey; label: string }> = {
  Groceries: { iconKey: 'basket', label: 'Grocery Basket' },
  Hardware: { iconKey: 'hammer', label: 'Hardware Item' },
  'Clothes & Fashion': { iconKey: 'shirt', label: 'Apparel Item' },
  Shoes: { iconKey: 'sneaker', label: 'Footwear Item' },
  'Fast Food & Dining': { iconKey: 'burger', label: 'Dining Item' },
};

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
      const style = DEPARTMENT_STYLES[dept];
      return {
        iconKey: rule.iconKey,
        label: rule.label,
        department: dept,
        frameClass: style.frameClass,
        badgeClass: style.badgeClass,
      };
    }
  }

  // 2. Keyword fallback rules (baking/ingredients prioritized over dishes)
  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(cleanTitle)) {
      const dept = explicitDept || rule.department || mapRawDepartment(department, cleanTitle);
      const style = DEPARTMENT_STYLES[dept];
      return {
        iconKey: rule.iconKey,
        label: rule.label,
        department: dept,
        frameClass: style.frameClass,
        badgeClass: style.badgeClass,
      };
    }
  }

  // 3. Department illustration fallback (never blank)
  const dept = explicitDept || mapRawDepartment(department, cleanTitle);
  const fallback = DEPARTMENT_FALLBACK_ICON[dept];
  const style = DEPARTMENT_STYLES[dept];
  return {
    iconKey: fallback.iconKey,
    label: fallback.label,
    department: dept,
    frameClass: style.frameClass,
    badgeClass: style.badgeClass,
  };
}
