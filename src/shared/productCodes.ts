/**
 * One rule for product codes: <the business type's prefix>-001, unique within the business.
 * A code the owner typed themselves is kept unless another product already has it.
 */
import { BUSINESS_VERTICALS, getBusinessVertical } from './businessVerticals.ts';

export interface CodedProduct {
  id: string;
  sku_code: string;
  name: string;
  /** The code this product had before it was renumbered, so old till files still match. */
  previous_code?: string;
}

export function productCodePrefix(businessType: unknown): string {
  return getBusinessVertical(businessType).fields.codePlaceholder.split('-')[0] || 'SKU';
}

const KNOWN_PREFIXES = new Set(BUSINESS_VERTICALS.map((v) => v.fields.codePlaceholder.split('-')[0]));

const key = (code: unknown): string => String(code || '').trim().toLowerCase();

export function nextProductCode(businessType: unknown, existing: Iterable<string>): string {
  const prefix = productCodePrefix(businessType);
  const pattern = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  let highest = 0;
  for (const code of existing) {
    const found = pattern.exec(String(code || '').trim());
    if (found) highest = Math.max(highest, Number(found[1]));
  }
  return `${prefix}-${String(highest + 1).padStart(3, '0')}`;
}

/** True when the app made the code up (or left it blank) in some other format. */
function isAppMadeCode(item: CodedProduct, prefix: string): boolean {
  const code = String(item.sku_code || '').trim();
  if (!code || code === item.id) return true;
  const numbered = /^([A-Z]+)-(\d+)$/i.exec(code);
  if (numbered) {
    const found = numbered[1].toUpperCase();
    return found !== prefix && KNOWN_PREFIXES.has(found);
  }
  if (/^SKU-[A-Z0-9]{6}$/.test(code)) return true;
  const name = String(item.name || '').trim();
  return (
    code === name.replace(/[^A-Za-z0-9]+/g, '-').toUpperCase().slice(0, 16) ||
    code === name.slice(0, 8).toUpperCase().trim()
  );
}

/**
 * Renumbers, in place, every product whose code is app-made or a repeat. Lists are newest first,
 * so the walk runs backwards: the oldest product keeps a contested code and gets the lowest number.
 * Returns the products that changed. Running it again changes nothing.
 */
export function assignProductCodes<T extends CodedProduct>(products: T[], businessType: unknown): T[] {
  const prefix = productCodePrefix(businessType);
  const taken = new Set<string>();
  const pending: T[] = [];
  for (let i = products.length - 1; i >= 0; i -= 1) {
    const item = products[i];
    const code = key(item.sku_code);
    if (isAppMadeCode(item, prefix) || taken.has(code)) pending.push(item);
    else taken.add(code);
  }
  // Count upwards from the highest number once, so very large catalogues are numbered in one pass.
  let next = Number(nextProductCode(businessType, taken).slice(prefix.length + 1));
  for (const item of pending) {
    const old = String(item.sku_code || '').trim();
    item.sku_code = `${prefix}-${String(next).padStart(3, '0')}`;
    next += 1;
    if (old && old !== item.id) item.previous_code = old;
    taken.add(key(item.sku_code));
  }
  return pending;
}

/**
 * The same rule where only some products are loaded: numbers the given new or re-coded products
 * from a running counter, and returns the counter. `taken` holds codes other products already have.
 */
export function numberFromCounter<T extends CodedProduct>(
  changed: T[],
  taken: Set<string>,
  counter: number,
  businessType: unknown
): number {
  const prefix = productCodePrefix(businessType);
  const pattern = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  let highest = counter;
  for (const item of changed) highest = Math.max(highest, Number(pattern.exec(String(item.sku_code || '').trim())?.[1] || 0));
  for (const item of changed) {
    const code = key(item.sku_code);
    if (isAppMadeCode(item, prefix) || taken.has(code)) {
      highest += 1;
      item.sku_code = `${prefix}-${String(highest).padStart(3, '0')}`;
    }
    taken.add(key(item.sku_code));
  }
  return highest;
}
