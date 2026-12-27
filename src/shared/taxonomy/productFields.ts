/**
 * Product fields that change with the category. A field set on a category applies
 * to everything under it. Expiry, batch, serial and warranty stay in their own records.
 */
export type FieldType = 'text' | 'number' | 'yesno' | 'date' | 'choice' | 'choices';

export interface ProductField {
  id: string;
  category_id: string;
  label: string;
  type: FieldType;
  unit?: string;
  options?: string[];
  required?: boolean;
}

export const FIELD_TYPES: Record<FieldType, string> = {
  text: 'Words',
  number: 'Number',
  yesno: 'Yes or no',
  date: 'Date',
  choice: 'Pick one',
  choices: 'Pick several',
};

type Spec = [label: string, type: FieldType, extra?: string | string[]];

const weight: Spec = ['Net weight', 'number', 'g'];
const volume: Spec = ['Volume', 'number', 'ml'];
const pack: Spec = ['Pieces in pack', 'number'];
const origin: Spec = ['Made in', 'text'];
const material: Spec = ['Material', 'text'];
const colour: Spec = ['Colour', 'text'];
const power: Spec = ['Power', 'number', 'W'];

/** General retail, by department. */
const RETAIL: Record<string, Spec[]> = {
  'flour-cereals-and-grains': [weight, origin, ['Fortified', 'yesno']],
  'cooking-essentials': [weight, volume, origin],
  baking: [weight, origin],
  'dairy-and-eggs': [weight, volume, ['Keep refrigerated', 'yesno'], ['Fat', 'choice', ['Full cream', 'Low fat', 'Skimmed']]],
  bakery: [weight, ['Contains', 'choices', ['Gluten', 'Eggs', 'Milk', 'Nuts']]],
  'snacks-and-confectionery': [weight, pack, ['Contains', 'choices', ['Gluten', 'Eggs', 'Milk', 'Nuts', 'Soya']]],
  beverages: [volume, pack, ['Sugar free', 'yesno']],
  'alcoholic-drinks': [volume, ['Alcohol', 'number', '%'], origin],
  tobacco: [pack],
  'frozen-and-chilled': [weight, ['Keep frozen', 'yesno']],
  'fresh-produce': [origin, ['Organic', 'yesno']],
  laundry: [weight, volume, ['For', 'choice', ['Hand wash', 'Machine wash', 'Both']]],
  'household-cleaning': [volume, weight, ['Scent', 'text']],
  'paper-and-disposables': [pack],
  'personal-care': [volume, weight, ['Scent', 'text']],
  'health-and-hygiene': [pack, volume],
  baby: [['Age range', 'text'], ['Size', 'text'], pack],
  'electronics-and-accessories': [['Model', 'text'], colour, power],
  'home-appliances': [['Model', 'text'], power, ['Capacity', 'text'], colour],
  kitchenware: [material, ['Size', 'text'], colour],
  stationery: [pack, colour, ['Size', 'text']],
  'household-fuel-and-lighting': [power, pack],
  'pet-supplies': [['Animal', 'choice', ['Dog', 'Cat', 'Bird', 'Fish', 'Other']], weight],
  'automotive-basics': [volume, ['Fits', 'text']],
  'gifts-party-and-seasonal': [material, colour, ['Size', 'text']],
};

const size: Spec = ['Size', 'text'];
const model: Spec = ['Model', 'text'];
const kg: Spec = ['Weight', 'number', 'kg'];
const litres: Spec = ['Capacity', 'number', 'L'];
const dimensions: Spec = ['Dimensions', 'text'];
const animal: Spec = ['Animal', 'choices', ['Cattle', 'Goats and sheep', 'Poultry', 'Pigs', 'Fish', 'Rabbits', 'Pets']];
const minutes: Spec = ['Time needed', 'number', 'min'];
const age: Spec = ['Age range', 'text'];
const madeToOrder: Spec = ['Made to order', 'yesno'];
const delivered: Spec = ['Delivery included', 'yesno'];
const notice: Spec = ['Notice needed', 'number', 'days'];
const people: Spec = ['People served', 'number'];
const hireBy: Spec = ['Charged per', 'choice', ['Hour', 'Day', 'Week', 'Event']];
const billedBy: Spec = ['Charged per', 'choice', ['Visit', 'Hour', 'Day', 'Item', 'Job']];
const clothing: Spec[] = [size, colour, material];
const shoe: Spec[] = [['Shoe size', 'text'], colour, material];
const medicine: Spec[] = [
  ['Active ingredient', 'text'],
  ['Strength', 'text'],
  ['Form', 'choice', ['Tablet', 'Capsule', 'Syrup', 'Injection', 'Cream', 'Drops', 'Inhaler', 'Powder', 'Other']],
  pack,
  ['PPB registration number', 'text'],
];
const vetProduct: Spec[] = [['Active ingredient', 'text'], animal, volume, weight, ['Withdrawal period', 'number', 'days'], ['VMD registration number', 'text']];
const pestProduct: Spec[] = [['Active ingredient', 'text'], ['Target pests', 'text'], volume, weight, ['Days before harvest', 'number'], ['PCPB registration number', 'text']];
const rental: Spec[] = [['Bedrooms', 'number'], ['Location', 'text'], ['Furnished', 'yesno'], ['Parking', 'yesno']];
const plan: Spec[] = [['Download speed', 'number', 'Mbps'], ['Upload speed', 'number', 'Mbps'], ['Data limit', 'number', 'GB'], ['Valid for', 'number', 'days']];

/** Every other business type, keyed by the category each set starts at. */
const OTHER: Record<string, Spec[]> = {
  // gro
  'gro.leafy-vegetables': [['Sold by', 'choice', ['Bunch', 'Kilogram', 'Piece']], origin, ['Organic', 'yesno']],
  'gro.other-vegetables': [['Sold by', 'choice', ['Kilogram', 'Piece', 'Heap']], origin, ['Organic', 'yesno']],
  'gro.tubers-and-bananas': [['Sold by', 'choice', ['Kilogram', 'Piece', 'Bunch', 'Sack']], origin, ['Variety', 'text']],
  'gro.fruits': [['Sold by', 'choice', ['Kilogram', 'Piece', 'Punnet']], ['Variety', 'text'], origin],
  'gro.herbs-and-spices': [['Sold by', 'choice', ['Bunch', 'Kilogram', 'Packet']], origin],
  'gro.grains-and-pulses': [weight, ['Variety', 'text'], origin],
  'gro.proteins': [['Sold by', 'choice', ['Piece', 'Tray', 'Litre', 'Kilogram']], origin, ['Keep refrigerated', 'yesno']],
  'gro.ready-to-cook': [weight, ['Keep refrigerated', 'yesno']],
  'gro.nuts-seeds-and-plants': [weight, ['Variety', 'text']],
  'gro.sundries': [weight, volume],
  // whs
  'whs.foodstuffs-in-bulk': [kg, ['Units in a bale or carton', 'number'], origin],
  'whs.beverages': [volume, ['Bottles in a crate or pack', 'number'], ['Sugar free', 'yesno']],
  'whs.alcoholic-drinks': [volume, ['Alcohol', 'number', '%'], ['Bottles in a case', 'number'], origin],
  'whs.confectionery-and-snacks': [weight, ['Pieces in outer', 'number'], ['Contains', 'choices', ['Gluten', 'Eggs', 'Milk', 'Nuts', 'Soya']]],
  'whs.household-and-detergents': [weight, volume, ['Units in carton', 'number']],
  'whs.personal-care': [size, ['Units in carton', 'number']],
  'whs.general-merchandise': [material, size, ['Units in carton', 'number']],
  'whs.hardware-lines': [kg, size],
  'whs.agricultural-lines': [kg, ['Manufacturer', 'text']],
  'whs.institutional-and-industry-supplies': [['Units in carton', 'number'], origin, ['Specification', 'text']],
  'whs.packaging': [size, material, ['Pieces in bundle', 'number']],
  'whs.returnables': [['Deposit', 'number', 'KSh'], size],
  // phm
  'phm.prescription-medicines': [...medicine],
  'phm.over-the-counter-medicines': [...medicine],
  'phm.vitamins-and-supplements': [['Strength', 'text'], pack, age],
  'phm.first-aid-and-wound-care': [size, pack, ['Sterile', 'yesno']],
  'phm.medical-devices': [model, size],
  'phm.mother-and-baby': [age, size, weight],
  'phm.family-planning-and-sexual-health': [pack],
  'phm.skin-hair-and-cosmetics': [volume, weight, ['Skin or hair type', 'text']],
  'phm.oral-and-eye-care': [volume, pack],
  'phm.pharmacy-services': [minutes],
  // ele
  'ele.phones-and-tablets': [model, ['Storage', 'number', 'GB'], ['Memory', 'number', 'GB'], ['Screen size', 'number', 'in'], colour, ['Condition', 'choice', ['New', 'Refurbished', 'Used']]],
  'ele.phone-accessories': [['Fits', 'text'], colour, ['Connector', 'choice', ['USB-C', 'Micro USB', 'Lightning', 'Wireless', 'Other']]],
  'ele.computers': [model, ['Processor', 'text'], ['Memory', 'number', 'GB'], ['Storage', 'number', 'GB'], ['Screen size', 'number', 'in'], ['Condition', 'choice', ['New', 'Refurbished', 'Used']]],
  'ele.computer-accessories': [model, colour, ['Storage', 'number', 'GB'], ['Wireless', 'yesno']],
  'ele.audio': [model, power, ['Wireless', 'yesno'], colour],
  'ele.tv-and-video': [model, ['Screen size', 'number', 'in'], ['Resolution', 'choice', ['HD', 'Full HD', '4K', '8K']], ['Smart TV', 'yesno']],
  'ele.networking': [model, ['Speed', 'number', 'Mbps'], ['Ports', 'number']],
  'ele.security': [model, ['Resolution', 'text'], ['Indoor or outdoor', 'choice', ['Indoor', 'Outdoor', 'Both']]],
  'ele.gaming': [model, ['Platform', 'text'], ['Condition', 'choice', ['New', 'Refurbished', 'Used']]],
  'ele.large-appliances': [model, litres, power, colour],
  'ele.small-appliances': [model, power, colour],
  'ele.power': [power, ['Capacity', 'text'], ['Sockets', 'number']],
  'ele.office-equipment': [model, ['Fits', 'text'], colour],
  'ele.repair-and-setup-services': [minutes, ['Fits', 'text']],
  // app
  'app.men': [...clothing],
  'app.women': [...clothing],
  'app.children': [...clothing, age],
  'app.traditional-and-cultural': [...clothing, madeToOrder],
  'app.workwear': [...clothing],
  'app.footwear-men': [...shoe],
  'app.footwear-women': [...shoe],
  'app.footwear-children': [...shoe],
  'app.shoe-care-and-extras': [colour, size],
  // fsh
  'fsh.bags': [colour, material, size],
  'fsh.jewellery': [material, colour, size],
  'fsh.watches-and-eyewear': [model, colour, material],
  'fsh.accessories': [colour, material, size],
  'fsh.make-up': [['Shade', 'text'], volume, weight],
  'fsh.skin-and-body': [volume, weight, ['Skin type', 'text']],
  'fsh.fragrance': [volume, ['Scent', 'text'], ['For', 'choice', ['Women', 'Men', 'Unisex']]],
  'fsh.hair': [colour, ['Length', 'number', 'in'], ['Hair type', 'choice', ['Human', 'Synthetic', 'Blend']]],
  'fsh.occasion-wear': [size, colour, ['For hire', 'yesno']],
  'fsh.made-to-order-and-alterations': [material, notice],
  // fur
  'fur.living-room': [material, colour, dimensions, madeToOrder, ['Needs assembly', 'yesno'], ['Seats', 'number']],
  'fur.bedroom': [material, colour, dimensions, madeToOrder, ['Needs assembly', 'yesno'], ['Bed or mattress size', 'text']],
  'fur.dining': [material, colour, dimensions, madeToOrder, ['Needs assembly', 'yesno'], ['Seats', 'number']],
  'fur.office': [material, colour, dimensions, madeToOrder, ['Needs assembly', 'yesno']],
  'fur.children': [material, colour, dimensions, madeToOrder, ['Needs assembly', 'yesno'], age],
  'fur.outdoor': [material, colour, dimensions, madeToOrder, ['Needs assembly', 'yesno'], ['Weather resistant', 'yesno']],
  'fur.institutional': [material, colour, dimensions, madeToOrder, ['Needs assembly', 'yesno']],
  'fur.workshop-materials': [material, dimensions, colour],
  'fur.furniture-services': [notice, delivered],
  // hom
  'hom.bedding': [size, material, colour, ['Pieces in set', 'number']],
  'hom.bath': [size, material, colour],
  'hom.curtains-and-blinds': [dimensions, material, colour, madeToOrder],
  'hom.floor': [dimensions, material, colour],
  'hom.table-and-kitchen-linen': [size, material, colour],
  'hom.decor': [material, colour, dimensions],
  'hom.lighting': [power, colour, ['Bulb included', 'yesno']],
  'hom.organisation': [material, dimensions, colour],
  'hom.nets-and-protection': [size, material, colour],
  // kit
  'kit.cookware': [material, litres, ['Works on induction', 'yesno']],
  'kit.bakeware': [material, size],
  'kit.tableware': [material, colour, ['Pieces in set', 'number']],
  'kit.cutlery-and-tools': [material, pack],
  'kit.storage': [material, litres, colour],
  'kit.appliances': [model, power, litres],
  'kit.stoves-and-gas': [model, ['Burners', 'number'], ['Fuel', 'choice', ['Gas', 'Charcoal', 'Electric', 'Ethanol', 'Kerosene']]],
  'kit.catering-equipment': [material, litres, people],
  'kit.racks-and-fittings': [material, dimensions],
  // bld
  'bld.cement-and-aggregates': [['Sold by', 'choice', ['Bag', 'Tonne', 'Lorry', 'Piece']], ['Grade', 'text'], kg],
  'bld.steel-and-metal': [['Gauge or diameter', 'text'], ['Length', 'number', 'm'], ['Grade', 'text']],
  'bld.roofing': [['Gauge', 'text'], ['Length', 'number', 'm'], colour, ['Profile', 'text']],
  'bld.timber-and-boards': [dimensions, ['Wood type', 'text'], ['Treated', 'yesno']],
  'bld.plumbing': [['Diameter', 'text'], material, ['Pressure class', 'text']],
  'bld.sanitary-ware': [material, colour, dimensions],
  'bld.electrical': [['Rating', 'text'], ['Length', 'number', 'm'], colour],
  'bld.paint-and-finishes': [litres, colour, ['Finish', 'choice', ['Matt', 'Silk', 'Gloss']], ['Coverage', 'text']],
  'bld.tiles-and-flooring': [dimensions, ['Pieces in box', 'number'], ['Box covers', 'number', 'm²'], colour],
  'bld.doors-windows-and-glass': [material, dimensions, madeToOrder],
  'bld.fasteners-and-sealants': [size, material, pack],
  'bld.fencing': [['Gauge', 'text'], ['Length', 'number', 'm'], ['Height', 'number', 'm']],
  // tol
  'tol.hand-tools': [size, material],
  'tol.power-tools': [model, power, ['Runs on', 'choice', ['Mains', 'Battery']]],
  'tol.workshop-machines': [model, power, ['Runs on', 'choice', ['Electric', 'Petrol', 'Diesel']]],
  'tol.garden-and-farm-tools': [material, size],
  'tol.safety-gear': [size, colour, ['Standard met', 'text']],
  'tol.automotive': [['Fits', 'text'], size, volume],
  'tol.cleaning-equipment': [model, power, ['Height', 'number', 'm']],
  'tol.consumables': [size, ['Fits', 'text'], pack],
  'tol.construction-equipment-hire': [model, ['Charged per', 'choice', ['Hour', 'Day', 'Week', 'Month']], ['Deposit', 'number', 'KSh'], ['Operator included', 'yesno']],
  'tol.hire-and-repair-services': [billedBy, ['Deposit', 'number', 'KSh']],
  // eng
  'eng.solar-generation': [power, ['Voltage', 'number', 'V'], dimensions],
  'eng.energy-storage': [['Capacity', 'number', 'Ah'], ['Voltage', 'number', 'V']],
  'eng.conversion-and-control': [power, ['Voltage', 'number', 'V'], ['Current', 'number', 'A']],
  'eng.solar-appliances': [model, power, ['Capacity', 'text']],
  'eng.cables-and-accessories': [['Size or rating', 'text'], ['Length', 'number', 'm']],
  'eng.lpg.cylinder-refills': [['Cylinder size', 'number', 'kg']],
  'eng.lpg.new-cylinders': [['Cylinder size', 'number', 'kg'], ['Deposit included', 'yesno']],
  'eng.lpg.burners-and-grills': [material, ['Burners', 'number']],
  'eng.lpg.regulators-and-hoses': [['Fits', 'text'], ['Length', 'number', 'm']],
  'eng.fuels.lubricants': [volume, ['Grade', 'text'], ['For', 'text']],
  'eng.clean-cooking': [material, size, weight],
  'eng.backup-power': [model, ['Output', 'number', 'kVA'], ['Runs on', 'choice', ['Petrol', 'Diesel', 'Battery']]],
  'eng.energy-services': [billedBy],
  // agr
  'agr.animal-feeds': [animal, kg, ['Stage', 'text'], ['Protein', 'number', '%'], ['Manufacturer', 'text']],
  'agr.animal-health': [...vetProduct],
  'agr.seeds-and-seedlings': [['Variety', 'text'], weight, ['Days to maturity', 'number'], ['Suited to', 'text']],
  'agr.fertiliser-and-soil': [['Grade (N-P-K)', 'text'], kg, ['Manufacturer', 'text']],
  'agr.crop-protection': [...pestProduct],
  'agr.farm-equipment': [material, litres, model],
  'agr.irrigation': [['Diameter', 'text'], ['Length', 'number', 'm'], litres],
  'agr.structures-and-materials': [dimensions, ['Gauge or density', 'text']],
  'agr.farm-services': [billedBy],
  // sch
  'sch.textbooks': [['Grade or form', 'text'], ['Subject', 'text'], ['Publisher', 'text'], ['Edition', 'text']],
  'sch.revision-and-reference': [['Grade or form', 'text'], ['Subject', 'text'], ['Publisher', 'text']],
  'sch.general-books': [['Author', 'text'], ['Publisher', 'text'], ['Language', 'text']],
  'sch.exercise-books-and-paper': [['Pages', 'number'], ['Ruling', 'choice', ['Single', 'Squared', 'Plain', 'Other']], size],
  'sch.writing-and-drawing': [colour, pack],
  'sch.school-items': [size, colour, material],
  'sch.office-supplies': [size, pack],
  'sch.learning-aids': [age, ['Subject', 'text']],
  'sch.print-and-copy-services': [['Paper size', 'choice', ['A5', 'A4', 'A3', 'Other']], ['Print', 'choice', ['Black and white', 'Colour']]],
  // srv
  'srv.hair-women': [minutes, ['Hair included', 'yesno']],
  'srv.barber': [minutes],
  'srv.nails': [minutes],
  'srv.beauty': [minutes],
  'srv.spa-and-wellness': [minutes],
  'srv.packages': [minutes, ['Visits included', 'number']],
  'srv.retail-products': [volume, weight],
  'srv.salon-supplies': [volume, pack],
  'srv.other-professional-services': [billedBy, minutes],
  // fod
  'fod.breakfast': [['Portion', 'choice', ['Quarter', 'Half', 'Full']], ['Ready in', 'number', 'min'], ['Contains', 'choices', ['Gluten', 'Eggs', 'Milk', 'Nuts', 'Soya', 'Fish']]],
  'fod.main-meals': [['Portion', 'choice', ['Quarter', 'Half', 'Full']], ['Ready in', 'number', 'min'], ['Contains', 'choices', ['Gluten', 'Eggs', 'Milk', 'Nuts', 'Soya', 'Fish']]],
  'fod.meat-and-fish': [['Portion', 'choice', ['Quarter', 'Half', 'Full']], ['Ready in', 'number', 'min'], ['Contains', 'choices', ['Gluten', 'Eggs', 'Milk', 'Nuts', 'Soya', 'Fish']]],
  'fod.fast-food': [['Portion', 'choice', ['Quarter', 'Half', 'Full']], ['Ready in', 'number', 'min'], ['Contains', 'choices', ['Gluten', 'Eggs', 'Milk', 'Nuts', 'Soya', 'Fish']]],
  'fod.vegetarian-and-sides': [['Portion', 'choice', ['Quarter', 'Half', 'Full']], ['Ready in', 'number', 'min'], ['Contains', 'choices', ['Gluten', 'Eggs', 'Milk', 'Nuts', 'Soya', 'Fish']]],
  'fod.drinks': [volume, ['Served', 'choice', ['Hot', 'Cold']]],
  'fod.alcoholic-drinks': [volume, ['Alcohol', 'number', '%']],
  'fod.bakery-and-desserts': [['Contains', 'choices', ['Gluten', 'Eggs', 'Milk', 'Nuts', 'Soya']], notice],
  'fod.combos-and-catering': [people, notice],
  'fod.add-ons': [['Portion size', 'text']],
  'fod.kitchen-stock': [weight, volume],
  // trn
  'trn.passenger': [['Route', 'text'], ['Seats', 'number']],
  'trn.ride-and-hire': [['Vehicle', 'text'], ['Seats', 'number'], ['Charged per', 'choice', ['Trip', 'Kilometre', 'Hour', 'Day']], ['Driver included', 'yesno']],
  'trn.cargo': [['Route or area', 'text'], ['Load limit', 'number', 'kg'], ['Charged per', 'choice', ['Trip', 'Kilogram', 'Kilometre', 'Parcel']]],
  'trn.fares-and-extras': [['Route', 'text'], ['Valid for', 'number', 'days']],
  // evt
  'evt.tents-and-structures': [dimensions, ['Seats under cover', 'number'], hireBy],
  'evt.seating-and-tables': [material, colour, hireBy],
  'evt.decor': [colour, hireBy],
  'evt.sound-and-light': [model, power, hireBy],
  'evt.catering-hire': [material, litres, hireBy],
  'evt.sanitation-and-support': [hireBy],
  'evt.talent-and-media': [hireBy],
  'evt.planning-services': [['Guests covered', 'number'], notice],
  'evt.event-tickets': [['Event date', 'date'], ['Venue', 'text']],
  // res
  'res.residential-rentals': [...rental],
  'res.commercial-rentals': [['Floor area', 'number', 'm²'], ['Location', 'text'], ['Parking', 'yesno']],
  'res.short-stay': [...rental, ['Guests', 'number']],
  'res.property-sales': [['Location', 'text'], ['Plot size', 'text'], ['Title type', 'choice', ['Freehold', 'Leasehold', 'Sectional']], ['Bedrooms', 'number']],
  'res.charges-and-fees': [['Charged', 'choice', ['Once', 'Monthly', 'Quarterly', 'Yearly', 'By use']], ['Refundable', 'yesno']],
  'res.maintenance': [billedBy],
  'res.property-services': [['Charged per', 'choice', ['Month', 'Job', 'Percentage']]],
  // isp
  'isp.home-plans': [...plan],
  'isp.business-plans': [...plan, ['Uptime promised', 'number', '%']],
  'isp.hotspot-vouchers': [['Speed', 'number', 'Mbps'], ['Data limit', 'number', 'GB'], ['Valid for', 'number', 'hours'], ['Devices', 'number']],
  'isp.installation': [['Hardware included', 'yesno'], notice],
  'isp.customer-equipment': [model, ['Wi-Fi', 'choice', ['2.4 GHz', 'Dual band', 'Wi-Fi 6', 'None']], ['Ports', 'number']],
  'isp.network-materials': [['Specification', 'text'], ['Length', 'number', 'm']],
  'isp.value-added-services': [['Charged', 'choice', ['Once', 'Monthly', 'Yearly']]],
  'isp.support': [billedBy],
};

const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');

const build = (key: string, categoryId: string, specs: Spec[]): ProductField[] =>
  specs.map(([label, type, extra]) => ({
    id: `std.${key}.${slug(label)}`,
    category_id: categoryId,
    label,
    type,
    ...(Array.isArray(extra) ? { options: extra } : extra ? { unit: extra } : {}),
  }));

// Retail ids carry no prefix: saved values already point at them.
export const STANDARD_FIELDS: ProductField[] = [
  ...Object.entries(RETAIL).flatMap(([department, specs]) => build(department, `shp.${department}`, specs)),
  ...Object.entries(OTHER).flatMap(([categoryId, specs]) => build(categoryId, categoryId, specs)),
];

export function fieldsForCategory(categoryId: string, custom: ProductField[] = []): ProductField[] {
  const applies = (f: ProductField) => categoryId === f.category_id || categoryId.startsWith(`${f.category_id}.`);
  const own = custom.filter(applies);
  // A business that already added a field with the same name keeps its own, and its saved values.
  const taken = new Set(own.map((f) => f.label.toLowerCase()));
  return [...STANDARD_FIELDS.filter((f) => applies(f) && !taken.has(f.label.toLowerCase())), ...own];
}

/** The stored form of a value, or null when it is empty. Throws a sentence the user can act on. */
export function cleanFieldValue(field: ProductField, raw: unknown): string | null {
  const bad = (need: string) => new Error(`${field.label}: ${need}.`);
  if (field.type === 'choices') {
    if (raw !== null && raw !== undefined && !Array.isArray(raw)) throw bad('choose from the list');
    const picked = [...new Set((raw as unknown[] | undefined) || [])].map(String);
    if (picked.some((v) => !field.options?.includes(v))) throw bad('choose from the list');
    return picked.length ? JSON.stringify(picked) : null;
  }
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (field.type === 'number') {
    const n = Number(text);
    if (!Number.isFinite(n) || n < 0 || n > 1e12) throw bad('enter a number of zero or more');
    return String(n);
  }
  if (field.type === 'date') {
    const time = Date.parse(`${text}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== text) {
      throw bad('enter a real date');
    }
    return text;
  }
  if (field.type === 'yesno' && text !== 'yes' && text !== 'no') throw bad('choose yes or no');
  if (field.type === 'choice' && !field.options?.includes(text)) throw bad('choose from the list');
  if (text.length > 200) throw bad('use 200 characters or fewer');
  return text;
}
