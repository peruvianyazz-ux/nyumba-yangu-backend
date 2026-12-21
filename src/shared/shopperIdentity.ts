// A mall order needs a real name and a reachable phone number, so shops can identify the person at pickup
// and random or prank orders are discouraged.

export interface ShopperIdentityResult {
  ok: boolean;
  name: string;
  phone: string;
  error?: string;
}

const PLACEHOLDER_NAMES = new Set(['shopper', 'walk-in shopper', 'walk in shopper', 'customer', 'guest', 'test', 'na', 'n/a']);

/** Normalises a Kenyan mobile number to digits (0712345678 / +254712345678 / 254712345678 all become 0712345678). */
export function normalizeShopperPhone(raw: unknown): string {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.startsWith('254') && d.length === 12) d = `0${d.slice(3)}`;
  else if (d.length === 9 && /^[17]/.test(d)) d = `0${d}`;
  return d;
}

export function validateShopperIdentity(nameRaw: unknown, phoneRaw: unknown): ShopperIdentityResult {
  const name = String(nameRaw ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const phone = normalizeShopperPhone(phoneRaw);
  if (name.length < 2 || PLACEHOLDER_NAMES.has(name.toLowerCase()) || !/[\p{L}]/u.test(name)) {
    return { ok: false, name, phone, error: 'Enter your full name so the shop can identify your order.' };
  }
  if (!/^0[17]\d{8}$/.test(phone)) {
    return { ok: false, name, phone, error: 'Enter a valid Kenyan mobile number, for example 0712345678.' };
  }
  return { ok: true, name, phone };
}
