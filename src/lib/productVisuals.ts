import { mapRawDepartment, type MarketplaceDepartment } from './extraCatalog.ts';

export type DepartmentTone = Exclude<MarketplaceDepartment, 'All'>;

export interface ProductVisualSpec {
  spriteId: string;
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
  spriteId: string;
  label: string;
  department?: DepartmentTone;
}

/**
 * 130+ Kenyan retail & household product keywords mapped deterministically
 * to crisp local Fluent-3D/Twemoji-style SVG symbols.
 */
const KEYWORD_RULES: KeywordVisualRule[] = [
  // --- Hardware & Construction ---
  { pattern: /\b(cement|bamburi|simba|savannah|nyati|blue triangle|ndovu|grout|gypsum|mortar|lime|adhesive|sikaproof)\b/i, spriteId: 'maze-ico-cement', label: 'Cement & Mortar', department: 'Hardware' },
  { pattern: /\b(mabati|roofing|box profile|corrugated|versatile|gutter|flashing|ridge cap|tarpaulin)\b/i, spriteId: 'maze-ico-mabati', label: 'Roofing & Mabati', department: 'Hardware' },
  { pattern: /\b(rebar|deformed|steel bar|wire|mesh|brc|hollow section|gi pipe|barbed|chain link|razor wire|nails|hinges|gate)\b/i, spriteId: 'maze-ico-steel', label: 'Steel & Wire', department: 'Hardware' },
  { pattern: /\b(timber|cypress|pine|plywood|blockboard|mdf|wood preservative|varnish|wood)\b/i, spriteId: 'maze-ico-timber', label: 'Timber & Boards', department: 'Hardware' },
  { pattern: /\b(paint|crown|duracoat|plascon|emulsion|gloss|primer|thinner|paint brush|roller|putty|sealer)\b/i, spriteId: 'maze-ico-paint', label: 'Paint & Finish', department: 'Hardware' },
  { pattern: /\b(ppr|hdpe|pvc|waste pipe|elbow|tee connector|valve|stop cock|tap|mixer|sink|shower)\b/i, spriteId: 'maze-ico-pipe', label: 'Plumbing & Pipes', department: 'Hardware' },
  { pattern: /\b(water tank|roto|kentank|water heater|ariston|booster pump|pedrollo)\b/i, spriteId: 'maze-ico-tank', label: 'Tanks & Pumps', department: 'Hardware' },
  { pattern: /\b(drill|grinder|jigsaw|welding|welder|cutting disc|bosch|ingco|makita|total tools)\b/i, spriteId: 'maze-ico-drill', label: 'Power Tools', department: 'Hardware' },
  { pattern: /\b(hammer|spanner|wrench|shovel|spade|pickaxe|pliers|screwdriver|tape measure|saw)\b/i, spriteId: 'maze-ico-hammer', label: 'Hand Tools', department: 'Hardware' },
  { pattern: /\b(led|floodlight|solar|inverter|battery|breaker|mcb|switch|socket|cable|conduit|bulb|extension|charger)\b/i, spriteId: 'maze-ico-electric', label: 'Electrical & Solar', department: 'Hardware' },
  { pattern: /\b(padlock|viro|mortise|lock|yale|union|cylinder|key)\b/i, spriteId: 'maze-ico-lock', label: 'Locks & Security', department: 'Hardware' },
  { pattern: /\b(tile|porcelain|ceramic|toilet|cabro|stone|ballast|sand|block|manhole|glass|window|aluminium|foam|shade net)\b/i, spriteId: 'maze-ico-tile', label: 'Tiles & Masonry', department: 'Hardware' },
  { pattern: /\b(ladder|wheelbarrow|fencing post)\b/i, spriteId: 'maze-ico-ladder', label: 'Site Gear', department: 'Hardware' },

  // --- Shoes & Footwear ---
  { pattern: /\b(sneaker|trainer|running shoe|air force|jordan|canvas shoe|skate|converse|vans|adidas|nike|puma|football boot|cleat)\b/i, spriteId: 'maze-ico-sneaker', label: 'Sneakers & Trainers', department: 'Shoes' },
  { pattern: /\b(gumboot|rain boot|safety boot|chelsea boot|timberland|hiking boot|ankle boot|combat boot)\b/i, spriteId: 'maze-ico-boot', label: 'Boots & Safety', department: 'Shoes' },
  { pattern: /\b(sandal|akala|slipper|slide|flip-flop|croc|clog|open shoe|safari sandal)\b/i, spriteId: 'maze-ico-sandal', label: 'Sandals & Slides', department: 'Shoes' },
  { pattern: /\b(heel|stiletto|wedge|pump|oxford|brogue|loafer|moccasin|toughees|school shoe|bata|ballet flat)\b/i, spriteId: 'maze-ico-heel', label: 'Formal & School Shoes', department: 'Shoes' },

  // --- Clothes & Fashion ---
  { pattern: /\b(t-shirt|tee|polo|shirt|blouse|top|jersey|kit|vest|singlet|kanzu|tunic)\b/i, spriteId: 'maze-ico-shirt', label: 'Shirts & Tops', department: 'Clothes & Fashion' },
  { pattern: /\b(jeans|trouser|chino|cargo|jogger|legging|short|boxer|brief|underwear|panties|socks)\b/i, spriteId: 'maze-ico-trousers', label: 'Trousers & Denim', department: 'Clothes & Fashion' },
  { pattern: /\b(dress|gown|skirt|kitenge|abaya|hijab|maternity|suit|necktie|uniform|kurta|saree)\b/i, spriteId: 'maze-ico-dress', label: 'Dresses & Tradition', department: 'Clothes & Fashion' },
  { pattern: /\b(hoodie|jacket|coat|blazer|sweater|cardigan|pullover|windbreaker|raincoat|trench|puffer)\b/i, spriteId: 'maze-ico-jacket', label: 'Outerwear & Knit', department: 'Clothes & Fashion' },
  { pattern: /\b(kikoy|shuka|leso|khanga|duvet|bedsheet|blanket|towel|pillow|curtain|net|scarf|shawl)\b/i, spriteId: 'maze-ico-textile', label: 'Textiles & Linen', department: 'Clothes & Fashion' },
  { pattern: /\b(backpack|handbag|tote|sling bag|wallet|belt|cap|hat|beanie|sunglasses)\b/i, spriteId: 'maze-ico-bag', label: 'Bags & Accessories', department: 'Clothes & Fashion' },

  // --- Fast Food & Dining ---
  { pattern: /\b(burger|cheeseburger|sandwich|club|sub|wrap|shawarma|hotdog|kebab|rolex)\b/i, spriteId: 'maze-ico-burger', label: 'Burgers & Wraps', department: 'Fast Food & Dining' },
  { pattern: /\b(pizza|margherita|pepperoni|bbq chicken|hawaiian|flatbread)\b/i, spriteId: 'maze-ico-pizza', label: 'Pizza', department: 'Fast Food & Dining' },
  { pattern: /\b(nyama choma|mbuzi|chicken|wings|drumstick|kenchic|galitos|kfc|steak|ribs|mutura|skewers|mishkaki|tikka)\b/i, spriteId: 'maze-ico-chicken', label: 'Grill & Choma', department: 'Fast Food & Dining' },
  { pattern: /\b(chips|fries|bhajia|masala fries|potato wedge|viazi)\b/i, spriteId: 'maze-ico-fries', label: 'Fries & Bhajia', department: 'Fast Food & Dining' },
  { pattern: /\b(pilau|biryani|rice bowl|githeri|mukimo|matoke|ugali|curry|noodle|wok|platter|tilapia meal|fish & chips|omena)\b/i, spriteId: 'maze-ico-rice', label: 'Kenyan Meals & Rice', department: 'Fast Food & Dining' },
  { pattern: /\b(samosa|mandazi|chapati|mahamri|croissant|waffle|pancake|muffin|donut|doughnut|cake|pie|spring roll)\b/i, spriteId: 'maze-ico-pastry', label: 'Pastries & Snacks', department: 'Fast Food & Dining' },
  { pattern: /\b(latte|cappuccino|espresso|mocha|milkshake|smoothie|dawa|chai|soda|fanta|coca-cola|sprite|stoney|juice|java house|artcaffe)\b/i, spriteId: 'maze-ico-coffee', label: 'Cafes & Drinks', department: 'Fast Food & Dining' },

  // --- Groceries & Household ---
  { pattern: /\b(milk|uht|brookside|tuzo|ilo|fresha|kinangop|mala|yoghurt|yogurt|butter|ghee|cheese|cream|margarine|blue band)\b/i, spriteId: 'maze-ico-milk', label: 'Dairy', department: 'Groceries' },
  { pattern: /\b(unga|maize|flour|jogoo|pembe|exe|soko|hostess|rice|pishori|basmati|sugar|mumias|kabras|nutrameal|salt|beans|ndengu|kamande|lentil|pasta|spaghetti|macaroni)\b/i, spriteId: 'maze-ico-flour', label: 'Grains & Staples', department: 'Groceries' },
  { pattern: /\b(cooking oil|elianto|salit|rina|fresh fri|olive oil|kimbo|kasuku|soy sauce|vinegar|honey|jam|peanut butter|royco|mchuzi)\b/i, spriteId: 'maze-ico-oil', label: 'Oils & Condiments', department: 'Groceries' },
  { pattern: /\b(bread|festive|supaloaf|broadways|bun|roll|biscuit|weetabix|cornflake|oats|cereal|tea|ketepa|kericho|coffee|nescafe|milo|cocoa)\b/i, spriteId: 'maze-ico-bread', label: 'Bakery & Breakfast', department: 'Groceries' },
  { pattern: /\b(egg|tray of eggs|kienyeji eggs)\b/i, spriteId: 'maze-ico-egg', label: 'Eggs', department: 'Groceries' },
  { pattern: /\b(tomato|onion|potato|waru|sukuma|kale|spinach|cabbage|carrot|capsicum|hoho|dhania|coriander|garlic|ginger|nduma|arrowroot|pepper|courgette|broccoli|french bean)\b/i, spriteId: 'maze-ico-tomato', label: 'Fresh Vegetables', department: 'Groceries' },
  { pattern: /\b(banana|mango|avocado|watermelon|pineapple|orange|lemon|lime|apple|pawpaw|papaya|passion|grape|strawberry|coconut|fruit)\b/i, spriteId: 'maze-ico-banana', label: 'Fresh Fruits', department: 'Groceries' },
  { pattern: /\b(beef|mutton|pork|minced|sausage|smokie|bacon|ham|tilapia|nile perch|fish fillet|prawns|salmon)\b/i, spriteId: 'maze-ico-meat', label: 'Butchery & Fish', department: 'Groceries' },
  { pattern: /\b(ariel|omo|sunlight|persil|soap|geisha|menengai|jamaa|jik|bleach|harpic|dettol|tissue|velvex|hanan|sponge|steel wool|broom|mop|doom|bin|trash bag|air freshener)\b/i, spriteId: 'maze-ico-soap', label: 'Cleaning & Laundry', department: 'Groceries' },
  { pattern: /\b(panadol|paracetamol|syrup|bandage|plaster|antiseptic|colgate|toothpaste|toothbrush|nivea|vaseline|lotion|shampoo|deodorant|sanitary|always|pampers|diaper|wipes)\b/i, spriteId: 'maze-ico-medicine', label: 'Personal & Health', department: 'Groceries' },
  { pattern: /\b(gas|progas|totalenergies|k-gas|afrigas|lpg|charcoal|makaa|matchbox|kerosene|paraffin|water refill)\b/i, spriteId: 'maze-ico-gas', label: 'Cooking Gas & Fuel', department: 'Groceries' },
];

const DEPARTMENT_FALLBACK_SPRITE: Record<DepartmentTone, { spriteId: string; label: string }> = {
  Groceries: { spriteId: 'maze-ico-default', label: 'Grocery Basket' },
  Hardware: { spriteId: 'maze-ico-hammer', label: 'Hardware Item' },
  'Clothes & Fashion': { spriteId: 'maze-ico-shirt', label: 'Apparel Item' },
  Shoes: { spriteId: 'maze-ico-sneaker', label: 'Footwear Item' },
  'Fast Food & Dining': { spriteId: 'maze-ico-burger', label: 'Dining Item' },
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
        spriteId: rule.spriteId,
        label: rule.label,
        department: dept,
        frameClass: style.frameClass,
        badgeClass: style.badgeClass,
      };
    }
  }

  const dept = explicitDept || mapRawDepartment(department, cleanTitle);
  const fallback = DEPARTMENT_FALLBACK_SPRITE[dept];
  const style = DEPARTMENT_STYLES[dept];
  return {
    spriteId: fallback.spriteId,
    label: fallback.label,
    department: dept,
    frameClass: style.frameClass,
    badgeClass: style.badgeClass,
  };
}
