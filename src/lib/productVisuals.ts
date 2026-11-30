import { mapRawDepartment, type MarketplaceDepartment } from './extraCatalog.ts';

export type DepartmentTone = Exclude<MarketplaceDepartment, 'All'>;

export type ProductIconKey =
  | 'flour'
  | 'rice'
  | 'sugar'
  | 'oil'
  | 'milk'
  | 'bread'
  | 'egg'
  | 'tea_coffee'
  | 'tomato'
  | 'banana'
  | 'meat'
  | 'soap'
  | 'medicine'
  | 'gas'
  | 'cement'
  | 'mabati'
  | 'steel'
  | 'timber'
  | 'paint'
  | 'pipe'
  | 'tank'
  | 'drill'
  | 'hammer'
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
  | 'pastry'
  | 'drink'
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

interface KeywordVisualRule {
  pattern: RegExp;
  iconKey: ProductIconKey;
  label: string;
  department?: DepartmentTone;
}

/**
 * Deterministic Kenyan product keyword rules.
 * IMPORTANT: Specific baking/cooking ingredients & raw staples are evaluated
 * BEFORE prepared dish keywords so e.g. "Chapati Baking Flour" matches "flour"
 * under Groceries instead of "chapati" under Fast Food & Dining.
 */
const KEYWORD_RULES: KeywordVisualRule[] = [
  // --- 1. Baking / Cooking Ingredients & Staple Groceries (Highest Priority) ---
  {
    pattern:
      /\b(baking flour|wheat flour|maize flour|corn flour|self[- ]raising|all[- ]purpose|atta|flour|unga|jogoo|pembe|exe|soko|hostess|wimbi|uji|millet|sorghum|cassava|oatmeal|oats|porridge)\b/i,
    iconKey: 'flour',
    label: 'Flour & Grains',
    department: 'Groceries',
  },
  {
    pattern: /\b(pishori|basmati|biryani rice|brown rice|white rice|rice|beans|ndengu|kamande|lentil|green gram|cowpeas|maize grain|githeri mix)\b/i,
    iconKey: 'rice',
    label: 'Rice & Cereals',
    department: 'Groceries',
  },
  {
    pattern: /\b(sugar|mumias|kabras|nutrameal|jaggery|sucrose|salt|yeast|baking powder|bicarbonate)\b/i,
    iconKey: 'sugar',
    label: 'Sugar & Baking Staples',
    department: 'Groceries',
  },
  {
    pattern:
      /\b(cooking oil|vegetable oil|corn oil|sunflower oil|elianto|salit|rina|fresh fri|olive oil|kimbo|kasuku|royco|mchuzi|masala|spice|curry powder|vinegar|soy sauce|tomato paste|honey|jam|peanut butter|blue band|margarine)\b/i,
    iconKey: 'oil',
    label: 'Oils & Condiments',
    department: 'Groceries',
  },
  {
    pattern: /\b(milk|uht|brookside|tuzo|ilo|fresha|kinangop|mala|yoghurt|yogurt|butter|ghee|cheese|cream|dairy)\b/i,
    iconKey: 'milk',
    label: 'Dairy',
    department: 'Groceries',
  },
  {
    pattern: /\b(bread|festive|supaloaf|broadways|bun|loaf|toast|biscuit|weetabix|cornflake|cereal|pasta|spaghetti|macaroni|indomie|noodle pack)\b/i,
    iconKey: 'bread',
    label: 'Bakery & Dry Pantry',
    department: 'Groceries',
  },
  {
    pattern: /\b(egg|eggs|tray of eggs|kienyeji eggs)\b/i,
    iconKey: 'egg',
    label: 'Eggs',
    department: 'Groceries',
  },
  {
    pattern: /\b(ketepa|kericho gold|tea leaves|green tea|coffee|nescafe|dormans|milo|cocoa|drinking chocolate)\b/i,
    iconKey: 'tea_coffee',
    label: 'Tea & Coffee',
    department: 'Groceries',
  },

  // --- 2. Hardware & Construction ---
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
    pattern: /\b(rebar|deformed|steel bar|wire|mesh|brc|hollow section|gi pipe|barbed|chain link|razor wire|nails|hinges|gate)\b/i,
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
    pattern: /\b(hammer|spanner|wrench|shovel|spade|pickaxe|pliers|screwdriver|tape measure|saw)\b/i,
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

  // --- 3. Shoes & Footwear ---
  {
    pattern: /\b(sneaker|trainer|running shoe|air force|jordan|canvas shoe|skate|converse|vans|adidas|nike|puma|football boot|cleat)\b/i,
    iconKey: 'sneaker',
    label: 'Sneakers & Trainers',
    department: 'Shoes',
  },
  {
    pattern: /\b(gumboot|rain boot|safety boot|chelsea boot|timberland|hiking boot|ankle boot|combat boot)\b/i,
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
    pattern: /\b(heel|stiletto|wedge|pump|oxford|brogue|loafer|moccasin|toughees|school shoe|bata|ballet flat|shoe)\b/i,
    iconKey: 'heel',
    label: 'Formal & School Shoes',
    department: 'Shoes',
  },

  // --- 4. Clothes & Fashion ---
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

  // --- 5. Fast Food & Prepared Restaurant Dishes (Evaluated AFTER baking/cooking ingredients, BEFORE raw meat) ---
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
    iconKey: 'rice',
    label: 'Kenyan Meals & Rice',
    department: 'Fast Food & Dining',
  },
  {
    pattern: /\b(samosa|mandazi|chapati|mahamri|croissant|waffle|pancake|muffin|donut|doughnut|cake|pie|spring roll)\b/i,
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

  // --- 6. Fresh Produce, Raw Meat & Household Care ---
  {
    pattern: /\b(tomato|onion|potato|waru|sukuma|kale|spinach|cabbage|carrot|capsicum|hoho|dhania|coriander|garlic|ginger|nduma|arrowroot|pepper|courgette|broccoli|french bean)\b/i,
    iconKey: 'tomato',
    label: 'Fresh Vegetables',
    department: 'Groceries',
  },
  {
    pattern: /\b(banana|mango|avocado|watermelon|pineapple|orange|lemon|lime|apple|pawpaw|papaya|passion|grape|strawberry|coconut|fruit)\b/i,
    iconKey: 'banana',
    label: 'Fresh Fruits',
    department: 'Groceries',
  },
  {
    pattern: /\b(beef|mutton|pork|minced|sausage|smokie|bacon|ham|tilapia|nile perch|fish fillet|prawns|salmon|omena)\b/i,
    iconKey: 'meat',
    label: 'Butchery & Fish',
    department: 'Groceries',
  },
  {
    pattern: /\b(ariel|omo|sunlight|persil|soap|geisha|menengai|jamaa|jik|bleach|harpic|dettol|tissue|velvex|hanan|sponge|steel wool|broom|mop|doom|bin|trash bag|air freshener)\b/i,
    iconKey: 'soap',
    label: 'Cleaning & Laundry',
    department: 'Groceries',
  },
  {
    pattern: /\b(panadol|paracetamol|syrup|bandage|plaster|antiseptic|colgate|toothpaste|toothbrush|nivea|vaseline|lotion|shampoo|deodorant|sanitary|always|pampers|diaper|wipes)\b/i,
    iconKey: 'medicine',
    label: 'Personal & Health',
    department: 'Groceries',
  },
  {
    pattern: /\b(gas|progas|totalenergies|k-gas|afrigas|lpg|charcoal|makaa|matchbox|kerosene|paraffin|water refill|mineral water)\b/i,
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
