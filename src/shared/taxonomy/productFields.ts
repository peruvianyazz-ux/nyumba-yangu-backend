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

/** General retail. Other business types add their own fields until their sets are built. */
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

const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export const STANDARD_FIELDS: ProductField[] = Object.entries(RETAIL).flatMap(([department, specs]) =>
  specs.map(([label, type, extra]) => ({
    id: `std.${department}.${slug(label)}`,
    category_id: `shp.${department}`,
    label,
    type,
    ...(Array.isArray(extra) ? { options: extra } : extra ? { unit: extra } : {}),
  }))
);

export function fieldsForCategory(categoryId: string, custom: ProductField[] = []): ProductField[] {
  return [...STANDARD_FIELDS, ...custom].filter(
    (f) => categoryId === f.category_id || categoryId.startsWith(`${f.category_id}.`)
  );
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
