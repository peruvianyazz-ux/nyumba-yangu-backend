import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DEFAULT_PRODUCTS } from '../src/shared/catalog.ts';
import {
  DEFAULT_HABITS,
  diffChanges,
  emptyHouseholdData,
  stripStaticProducts,
  withStaticProducts,
} from '../src/shared/syncCore.ts';
import type {
  HouseholdData,
  PersonalPlan,
  Purchase,
  ShoppingItem,
  ShoppingTrip,
  SubscriptionRecord,
  VendorProfile,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from '../src/shared/types.ts';

/**
 * Automated 50-record Pitch / Demo Data Seeder for BOTH Maze® Household & Maze® Business.
 * Zero hardcoded credentials; reads URL/username/password from CLI flags or env vars.
 *
 * Modes:
 *   1) Live API mode (works against Cloudflare Workers, Vercel, or local Express dev):
 *      npx tsx scripts/seed-pitch-data.ts --mode=api \
 *        --url=https://YOUR_SITE.workers.dev \
 *        --username=YOUR_USERNAME --password=YOUR_PASSWORD \
 *        [--portal=both|personal|business]
 *
 *      (Optional separate business vendor account: --vendor-username=... --vendor-password=...)
 *
 *   2) Offline Cloudflare D1 SQL mode (updates your existing user in D1 OR creates a demo user):
 *      npx tsx scripts/seed-pitch-data.ts --mode=d1-sql \
 *        --username=YOUR_EXISTING_USERNAME [--out=migrations/pitch_demo_seed.sql]
 *
 *      Then apply to Cloudflare D1:
 *        npx wrangler d1 execute maze_db --remote --file=./migrations/pitch_demo_seed.sql
 */

function argValue(flag: string): string | undefined {
  const exact = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (exact) return exact.slice(flag.length + 1);
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function daysAgoIso(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function daysAheadIso(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

function compressZ(value: unknown): string {
  const utf8 = Buffer.from(JSON.stringify(value), 'utf8');
  return `Z:${zlib.deflateSync(utf8, { level: 6 }).toString('base64')}`;
}

function decompressZ<T>(raw: string): T {
  if (!raw.startsWith('Z:')) return JSON.parse(raw) as T;
  const text = zlib.inflateSync(Buffer.from(raw.slice(2), 'base64')).toString('utf8');
  return JSON.parse(text) as T;
}

function sqlVal(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/\0/g, '').replace(/'/g, "''")}'`;
}

// ---------- Realistic Pitch Datasets (50 Records Each) ----------
const STORES = [
  'Naivas Westlands',
  'Quickmart Kilimani',
  'Carrefour Sarit',
  'Chandarana Yaya',
  'CleanShelf Lavington',
  'Kileleshwa Fresh Mart',
];

const BRANDS = [
  'Jogoo',
  'Exe',
  'Fresha',
  'Elianto',
  'Mwea Gold',
  'Brookside',
  'Ariel',
  'Dettol',
  'Ketepa',
  'Kabras',
];

const VENDOR_CATALOG_ITEMS: Array<{
  sku_code: string;
  barcode: string;
  name: string;
  brand: string;
  category: string;
  unit: string;
  cost_price: number;
  sell_price: number;
  units_remaining: number;
  reorder_level: number;
  supplier: string;
}> = [
  { sku_code: 'MZ-UNGA-2K', barcode: '616110001001', name: 'White Maize Flour (Unga) 2kg', brand: 'Jogoo', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 138, sell_price: 165, units_remaining: 42, reorder_level: 15, supplier: 'Unga Group Distributors' },
  { sku_code: 'MZ-RICE-2K', barcode: '616110001002', name: 'Pishori Rice (Mwea) 2kg', brand: 'Mwea Gold', category: 'Pantry & Kitchen', unit: 'kg', cost_price: 340, sell_price: 420, units_remaining: 11, reorder_level: 15, supplier: 'Mwea Millers Ltd' },
  { sku_code: 'MZ-OIL-2L', barcode: '616110001003', name: 'Sunflower Cooking Oil 2L', brand: 'Elianto', category: 'Pantry & Kitchen', unit: 'L', cost_price: 540, sell_price: 650, units_remaining: 28, reorder_level: 10, supplier: 'Bidco Africa Wholesale' },
  { sku_code: 'MZ-SUGAR-2K', barcode: '616110001004', name: 'Brown Cane Sugar 2kg', brand: 'Kabras', category: 'Pantry & Kitchen', unit: 'kg', cost_price: 265, sell_price: 325, units_remaining: 8, reorder_level: 12, supplier: 'West Kenya Sugar Depot' },
  { sku_code: 'MZ-MILK-500', barcode: '616110001005', name: 'Fresh Whole Milk 500ml', brand: 'Brookside', category: 'Pantry & Kitchen', unit: 'ml', cost_price: 52, sell_price: 65, units_remaining: 64, reorder_level: 20, supplier: 'Brookside Dairy Depot' },
  { sku_code: 'MZ-UHT-12P', barcode: '616110001006', name: 'Long-Life UHT Milk Carton', brand: 'Fresha', category: 'Pantry & Kitchen', unit: 'L', cost_price: 610, sell_price: 720, units_remaining: 18, reorder_level: 8, supplier: 'Githunguri Dairy Co-op' },
  { sku_code: 'MZ-TEA-500', barcode: '616110001007', name: 'Kenyan Black Tea Leaves 500g', brand: 'Ketepa', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 245, sell_price: 310, units_remaining: 24, reorder_level: 10, supplier: 'KETEPA Nairobi Depot' },
  { sku_code: 'MZ-WHEAT-2K', barcode: '616110001008', name: 'All-Purpose Wheat Flour 2kg', brand: 'Exe', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 168, sell_price: 205, units_remaining: 35, reorder_level: 12, supplier: 'Unga Group Distributors' },
  { sku_code: 'MZ-BEANS-1K', barcode: '616110001009', name: 'Yellow Beans (Mwitemania) 1kg', brand: 'Harvest', category: 'Pantry & Kitchen', unit: 'kg', cost_price: 165, sell_price: 220, units_remaining: 6, reorder_level: 10, supplier: 'Nairobi Grain Exchange' },
  { sku_code: 'MZ-NDENGU-1K', barcode: '616110001010', name: 'Green Grams (Ndengu) 1kg', brand: 'Harvest', category: 'Pantry & Kitchen', unit: 'kg', cost_price: 175, sell_price: 230, units_remaining: 19, reorder_level: 8, supplier: 'Nairobi Grain Exchange' },
  { sku_code: 'MZ-BREAD-400', barcode: '616110001011', name: 'Brown Wholemeal Bread 400g', brand: 'Festive', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 53, sell_price: 65, units_remaining: 22, reorder_level: 10, supplier: 'Festive Bakery Route' },
  { sku_code: 'MZ-EGGS-30', barcode: '616110001012', name: 'Fresh Farm Eggs (Tray of 30)', brand: 'Kiambu Farms', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 390, sell_price: 460, units_remaining: 9, reorder_level: 10, supplier: 'Kiambu Poultry Growers' },
  { sku_code: 'MZ-BBAND-500', barcode: '616110001013', name: 'Margarine (Blue Band) 500g', brand: 'Blue Band', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 240, sell_price: 295, units_remaining: 17, reorder_level: 6, supplier: 'Upfield Kenya' },
  { sku_code: 'MZ-HONEY-500', barcode: '616110001014', name: 'Pure Natural Honey 500g', brand: 'Baringo Gold', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 420, sell_price: 550, units_remaining: 14, reorder_level: 5, supplier: 'Baringo Apiary Co-op' },
  { sku_code: 'MZ-PB-400', barcode: '616110001015', name: 'Peanut Butter Creamy 400g', brand: 'Zesta', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 235, sell_price: 295, units_remaining: 21, reorder_level: 6, supplier: 'Trufoods Kenya' },
  { sku_code: 'MZ-ROYCO-200', barcode: '616110001016', name: 'Royco Mchuzi Mix 200g', brand: 'Royco', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 92, sell_price: 120, units_remaining: 45, reorder_level: 12, supplier: 'Unilever EA' },
  { sku_code: 'MZ-COFFEE-100', barcode: '616110001017', name: 'Instant Coffee Jar 100g', brand: 'Nescafe', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 410, sell_price: 510, units_remaining: 12, reorder_level: 6, supplier: 'Nestle Kenya' },
  { sku_code: 'MZ-WATER-5L', barcode: '616110001018', name: 'Still Drinking Water 5L', brand: 'Keringet', category: 'Pantry & Kitchen', unit: 'L', cost_price: 95, sell_price: 135, units_remaining: 31, reorder_level: 12, supplier: 'Keringet Distributors' },
  { sku_code: 'MZ-JUICE-1L', barcode: '616110001019', name: 'Mango Juice 1L Pack', brand: 'Del Monte', category: 'Pantry & Kitchen', unit: 'L', cost_price: 195, sell_price: 250, units_remaining: 19, reorder_level: 8, supplier: 'Del Monte Thika' },
  { sku_code: 'MZ-SPAG-400', barcode: '616110001020', name: 'Spaghetti Pasta 400g', brand: 'Santa Maria', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 105, sell_price: 140, units_remaining: 33, reorder_level: 10, supplier: 'Capwell Industries' },
  { sku_code: 'MZ-OATS-500', barcode: '616110001021', name: 'Rolled Oats 500g', brand: 'Proctor & Allan', category: 'Pantry & Kitchen', unit: 'unit(s)', cost_price: 215, sell_price: 275, units_remaining: 15, reorder_level: 5, supplier: 'Proctor & Allan' },
  { sku_code: 'MZ-SALT-1K', barcode: '616110001022', name: 'Iodized Table Salt 1kg', brand: 'Kensalt', category: 'Pantry & Kitchen', unit: 'kg', cost_price: 42, sell_price: 60, units_remaining: 50, reorder_level: 15, supplier: 'Kensalt Mombasa' },
  { sku_code: 'MZ-TOM-1K', barcode: '616110001023', name: 'Fresh Ripe Tomatoes 1kg', brand: 'Local Farm', category: 'Pantry & Kitchen', unit: 'kg', cost_price: 85, sell_price: 120, units_remaining: 16, reorder_level: 10, supplier: 'Wakulima Fresh Supply' },
  { sku_code: 'MZ-ONION-1K', barcode: '616110001024', name: 'Red Onions 1kg Bag', brand: 'Loitokitok', category: 'Pantry & Kitchen', unit: 'kg', cost_price: 110, sell_price: 150, units_remaining: 20, reorder_level: 10, supplier: 'Wakulima Fresh Supply' },
  { sku_code: 'MZ-POTATO-2K', barcode: '616110001025', name: 'Irish Potatoes 2kg Pack', brand: 'Nyandarua', category: 'Pantry & Kitchen', unit: 'kg', cost_price: 145, sell_price: 200, units_remaining: 7, reorder_level: 10, supplier: 'Nyandarua Growers' },
  { sku_code: 'MZ-ARIEL-1K', barcode: '616110002001', name: 'Laundry Detergent Powder 1kg', brand: 'Ariel', category: 'Cleaning & Laundry', unit: 'kg', cost_price: 365, sell_price: 450, units_remaining: 22, reorder_level: 8, supplier: 'P&G East Africa' },
  { sku_code: 'MZ-OMO-1K', barcode: '616110002002', name: 'Washing Detergent Fast Action 1kg', brand: 'Omo', category: 'Cleaning & Laundry', unit: 'kg', cost_price: 330, sell_price: 410, units_remaining: 9, reorder_level: 10, supplier: 'Unilever EA' },
  { sku_code: 'MZ-JIK-750', barcode: '616110002003', name: 'Laundry Bleach Regular 750ml', brand: 'Jik', category: 'Cleaning & Laundry', unit: 'ml', cost_price: 175, sell_price: 230, units_remaining: 27, reorder_level: 8, supplier: 'Reckitt Kenya' },
  { sku_code: 'MZ-DISH-750', barcode: '616110002004', name: 'Dishwashing Liquid Lemon 750ml', brand: 'Sunlight', category: 'Cleaning & Laundry', unit: 'ml', cost_price: 190, sell_price: 250, units_remaining: 18, reorder_level: 8, supplier: 'Unilever EA' },
  { sku_code: 'MZ-DETTOL-500', barcode: '616110002005', name: 'Antiseptic Disinfectant 500ml', brand: 'Dettol', category: 'Cleaning & Laundry', unit: 'ml', cost_price: 460, sell_price: 580, units_remaining: 4, reorder_level: 6, supplier: 'Reckitt Kenya' },
  { sku_code: 'MZ-HARPIC-500', barcode: '616110002006', name: 'Toilet Bowl Cleaner 500ml', brand: 'Harpic', category: 'Cleaning & Laundry', unit: 'ml', cost_price: 260, sell_price: 340, units_remaining: 16, reorder_level: 6, supplier: 'Reckitt Kenya' },
  { sku_code: 'MZ-SOFT-1L', barcode: '616110002007', name: 'Fabric Softener Lavender 1L', brand: 'Sta-Soft', category: 'Cleaning & Laundry', unit: 'L', cost_price: 320, sell_price: 410, units_remaining: 13, reorder_level: 5, supplier: 'Colgate Palmolive EA' },
  { sku_code: 'MZ-TRASH-20P', barcode: '616110002008', name: 'Heavy-Duty Trash Bags (Roll of 20)', brand: 'Klin', category: 'Cleaning & Laundry', unit: 'unit(s)', cost_price: 145, sell_price: 200, units_remaining: 29, reorder_level: 10, supplier: 'Chandaria Industries' },
  { sku_code: 'MZ-SPONGE-3P', barcode: '616110002009', name: 'Kitchen Scouring Sponges (3 Pack)', brand: 'Scotch-Brite', category: 'Cleaning & Laundry', unit: 'unit(s)', cost_price: 120, sell_price: 170, units_remaining: 25, reorder_level: 8, supplier: '3M Distributors' },
  { sku_code: 'MZ-DOOM-300', barcode: '616110002010', name: 'Pest & Crawling Insect Spray 300ml', brand: 'Doom', category: 'Cleaning & Laundry', unit: 'ml', cost_price: 310, sell_price: 400, units_remaining: 5, reorder_level: 6, supplier: 'Tiger Brands EA' },
  { sku_code: 'MZ-TP-10P', barcode: '616110003001', name: 'Toilet Paper 2-Ply (10 Pack)', brand: 'Velvex', category: 'Bath & Personal Care', unit: 'unit(s)', cost_price: 340, sell_price: 430, units_remaining: 34, reorder_level: 12, supplier: 'Chandaria Industries' },
  { sku_code: 'MZ-COLG-140', barcode: '616110003002', name: 'Toothpaste Maximum Cavity 140g', brand: 'Colgate', category: 'Bath & Personal Care', unit: 'unit(s)', cost_price: 195, sell_price: 255, units_remaining: 26, reorder_level: 10, supplier: 'Colgate Palmolive EA' },
  { sku_code: 'MZ-GEISHA-225', barcode: '616110003003', name: 'Bathing Bar Soap 225g (3 Pack)', brand: 'Geisha', category: 'Bath & Personal Care', unit: 'unit(s)', cost_price: 255, sell_price: 320, units_remaining: 21, reorder_level: 8, supplier: 'Unilever EA' },
  { sku_code: 'MZ-VAS-250', barcode: '616110003004', name: 'Petroleum Jelly Original 250ml', brand: 'Vaseline', category: 'Bath & Personal Care', unit: 'ml', cost_price: 230, sell_price: 295, units_remaining: 15, reorder_level: 6, supplier: 'Unilever EA' },
  { sku_code: 'MZ-NIVEA-400', barcode: '616110003005', name: 'Body Lotion Rich Nourishing 400ml', brand: 'Nivea', category: 'Bath & Personal Care', unit: 'ml', cost_price: 440, sell_price: 560, units_remaining: 7, reorder_level: 8, supplier: 'Beiersdorf EA' },
  { sku_code: 'MZ-ROLL-50', barcode: '616110003006', name: 'Deodorant Roll-On Cool 50ml', brand: 'Nivea', category: 'Bath & Personal Care', unit: 'ml', cost_price: 270, sell_price: 350, units_remaining: 18, reorder_level: 6, supplier: 'Beiersdorf EA' },
  { sku_code: 'MZ-DIAP-44', barcode: '616110003007', name: 'Baby Diapers Jumbo Pack (44s)', brand: 'Pampers', category: 'Bath & Personal Care', unit: 'unit(s)', cost_price: 1180, sell_price: 1450, units_remaining: 4, reorder_level: 6, supplier: 'P&G East Africa' },
  { sku_code: 'MZ-PADS-8P', barcode: '616110003008', name: 'Sanitary Pads Ultra Thin (8s)', brand: 'Always', category: 'Bath & Personal Care', unit: 'unit(s)', cost_price: 115, sell_price: 155, units_remaining: 38, reorder_level: 12, supplier: 'P&G East Africa' },
  { sku_code: 'MZ-SHAMP-400', barcode: '616110003009', name: 'Hair Shampoo Moisture Care 400ml', brand: 'Garnier', category: 'Bath & Personal Care', unit: 'ml', cost_price: 490, sell_price: 620, units_remaining: 11, reorder_level: 5, supplier: 'Loreal EA' },
  { sku_code: 'MZ-PANAD-20', barcode: '616110003010', name: 'Paracetamol Extra Tablets (20s)', brand: 'Panadol', category: 'Medicine', unit: 'unit(s)', cost_price: 145, sell_price: 200, units_remaining: 29, reorder_level: 10, supplier: 'Haleon Kenya' },
  { sku_code: 'MZ-FOIL-10M', barcode: '616110004001', name: 'Aluminum Foil Heavy Roll 10m', brand: 'Roshni', category: 'Home & Essentials', unit: 'unit(s)', cost_price: 170, sell_price: 230, units_remaining: 16, reorder_level: 6, supplier: 'Chandaria Industries' },
  { sku_code: 'MZ-GAS-6KG', barcode: '616110004002', name: '6kg Cooking Gas Cylinder Refill', brand: 'ProGas', category: 'Utilities', unit: 'kg', cost_price: 1180, sell_price: 1450, units_remaining: 3, reorder_level: 5, supplier: 'ProGas Nairobi Hub' },
  { sku_code: 'MZ-GAS-13KG', barcode: '616110004003', name: '13kg Cooking Gas Cylinder Swap', brand: 'TotalEnergies', category: 'Utilities', unit: 'kg', cost_price: 2750, sell_price: 3200, units_remaining: 4, reorder_level: 5, supplier: 'TotalEnergies Depot' },
  { sku_code: 'MZ-SURGE-4W', barcode: '616110005001', name: 'Multi-Socket Power Extension Strip 4-Way', brand: 'PowerMax', category: 'Electronics', unit: 'unit(s)', cost_price: 820, sell_price: 1150, units_remaining: 9, reorder_level: 4, supplier: 'Luthuli Tech Supply' },
  { sku_code: 'MZ-LED-12W', barcode: '616110005002', name: 'LED Light Bulb Warm White 12W', brand: 'Philips', category: 'Home & Essentials', unit: 'unit(s)', cost_price: 210, sell_price: 300, units_remaining: 24, reorder_level: 8, supplier: 'Philips Lighting EA' },
];

export function buildPersonalPitchData(username: string): HouseholdData {
  const base = emptyHouseholdData();
  const monthKey = currentMonthKey();
  const todayDay = Math.min(28, new Date().getDate());

  const purchases: Purchase[] = VENDOR_CATALOG_ITEMS.map((item, idx) => {
    const daysAgo = idx % 44; // spread across past 45 days incl. today (idx=0)
    const qty = idx % 3 === 0 ? 2 : 1;
    const depleted = idx % 5 === 4 ? daysAgoIso(Math.max(0, daysAgo - 2)) : '';
    return {
      id: `pitch_p_${String(idx + 1).padStart(3, '0')}`,
      product: DEFAULT_PRODUCTS[idx % DEFAULT_PRODUCTS.length][0],
      brand: item.brand,
      bought: daysAgoIso(daysAgo),
      qty,
      unit: item.unit,
      unit_price: item.sell_price,
      store: STORES[idx % STORES.length],
      depleted,
      note: idx % 4 === 0 ? 'Restock basket' : '',
      by: username,
    };
  });

  const subscriptions: SubscriptionRecord[] = [
    { id: 'pitch_sub_01', name: 'Safaricom Home Fibre 40Mbps', frequency: 'Monthly', price: 4100, paid_date: daysAgoIso(35), next_due: daysAgoIso(5), provider: 'Safaricom', note: 'Overdue router renewal', by: username },
    { id: 'pitch_sub_02', name: 'KPLC Prepaid Tokens Bundle', frequency: 'Monthly', price: 3200, paid_date: daysAgoIso(32), next_due: daysAgoIso(2), provider: 'Kenya Power', note: 'Main meter due', by: username },
    { id: 'pitch_sub_03', name: 'Pay-TV Bouquet (DStv Compact)', frequency: 'Monthly', price: 3700, paid_date: daysAgoIso(4), next_due: daysAheadIso(26), provider: 'MultiChoice', note: 'Auto paid', by: username },
    { id: 'pitch_sub_04', name: 'County Piped Water Bill', frequency: 'Monthly', price: 1150, paid_date: daysAgoIso(7), next_due: daysAheadIso(23), provider: 'Nairobi Water', by: username },
    { id: 'pitch_sub_05', name: 'Netflix Standard Family', frequency: 'Monthly', price: 1450, paid_date: daysAgoIso(10), next_due: daysAheadIso(20), provider: 'Netflix', by: username },
    { id: 'pitch_sub_06', name: 'Spotify Duo Plan', frequency: 'Monthly', price: 470, paid_date: daysAgoIso(12), next_due: daysAheadIso(18), provider: 'Spotify', by: username },
    { id: 'pitch_sub_07', name: 'Garbage & Waste Collection', frequency: 'Monthly', price: 500, paid_date: daysAgoIso(15), next_due: daysAheadIso(15), provider: 'Estate Services', by: username },
    { id: 'pitch_sub_08', name: '20L Water Dispenser Delivery', frequency: 'Weekly', price: 450, paid_date: daysAgoIso(2), next_due: daysAheadIso(5), provider: 'Keringet', by: username },
    { id: 'pitch_sub_09', name: 'Cloud Backup 200GB', frequency: 'Monthly', price: 390, paid_date: daysAgoIso(9), next_due: daysAheadIso(21), provider: 'Cloud Drive', by: username },
    { id: 'pitch_sub_10', name: 'Estate Security Service Charge', frequency: 'Monthly', price: 2500, paid_date: daysAgoIso(1), next_due: daysAheadIso(29), provider: 'Residents Assoc.', by: username },
  ];

  const plans: PersonalPlan[] = [
    { id: 'pitch_plan_01', title: 'Monthly wholesale grain run (Wakulima)', date: daysAheadIso(3), notes: 'Compare Pishori rice 25kg bag quotes before buying.', done: false, by: username },
    { id: 'pitch_plan_02', title: 'Check gas cylinder weight & reserve spare', date: daysAheadIso(1), notes: 'Keep 6kg backup ready before weekend.', done: false, by: username },
    { id: 'pitch_plan_03', title: 'Car minor service & oil filter check', date: daysAgoIso(3), notes: 'Garage appointment rescheduled — check overdue flag.', done: false, by: username },
    { id: 'pitch_plan_04', title: 'Pantry stock audit & expiry check', date: daysAgoIso(0), notes: 'Check milk & yoghurt dates.', done: true, by: username },
    { id: 'pitch_plan_05', title: 'Pharmacy refill for family first-aid box', date: daysAheadIso(5), notes: 'Paracetamol, plasters, antiseptic spirit.', done: false, by: username },
    { id: 'pitch_plan_06', title: 'Water filter cartridge cleaning', date: daysAgoIso(6), notes: 'Completed filter flush.', done: true, by: username },
    { id: 'pitch_plan_07', title: 'Mid-month school stationery restock', date: daysAheadIso(7), notes: 'Exercise books and pens.', done: false, by: username },
    { id: 'pitch_plan_08', title: 'Deep clean kitchen pantry shelves', date: daysAgoIso(10), notes: 'Wiped shelves and labelled jars.', done: true, by: username },
    { id: 'pitch_plan_09', title: 'Renew home fibre router backup battery', date: daysAheadIso(12), notes: 'Check mini UPS specs.', done: false, by: username },
    { id: 'pitch_plan_10', title: 'Pay estate security quarterly contribution', date: daysAgoIso(2), notes: 'Paid via M-Pesa receipt stored.', done: true, by: username },
    { id: 'pitch_plan_11', title: 'Order fresh farm eggs tray', date: daysAheadIso(2), notes: '30-egg tray from Kiambu farm vendor.', done: false, by: username },
    { id: 'pitch_plan_12', title: 'Compare solar lantern backup options', date: daysAheadIso(9), notes: 'Look at vendor listings tab.', done: false, by: username },
    { id: 'pitch_plan_13', title: 'Drop dry cleaning winter coats', date: daysAgoIso(4), notes: 'Missed drop-off yesterday.', done: false, by: username },
    { id: 'pitch_plan_14', title: 'Sort & recycle cardboard packaging', date: daysAgoIso(5), notes: 'Done.', done: true, by: username },
    { id: 'pitch_plan_15', title: 'Weekly meal prep grocery checklist', date: daysAgoIso(1), notes: 'Vegetables and protein sorted.', done: true, by: username },
  ];

  const trips: ShoppingTrip[] = [
    { id: 'pitch_trip_01', date: daysAheadIso(0), title: 'Weekend Quickmart Restock', notes: 'Dairy, bread, and fresh produce.', done: false, by: username },
    { id: 'pitch_trip_02', date: daysAheadIso(4), title: 'Westlands Bulk Pantry Run', notes: 'Rice, unga, oil, detergent.', done: false, by: username },
    { id: 'pitch_trip_03', date: daysAheadIso(10), title: 'Personal Care & Pharmacy Trip', notes: 'Soap, toothpaste, diapers.', done: false, by: username },
    { id: 'pitch_trip_04', date: daysAgoIso(3), title: 'Midweek Fresh Veg Stop', notes: 'Tomatoes, onions, dhania.', done: true, by: username },
    { id: 'pitch_trip_05', date: daysAgoIso(9), title: 'Utilities & Gas Swap Run', notes: '13kg gas swap completed.', done: true, by: username },
    { id: 'pitch_trip_06', date: daysAgoIso(16), title: 'Early Month Carrefour Basket', notes: 'All items ticked.', done: true, by: username },
  ];

  const shopping_items: ShoppingItem[] = VENDOR_CATALOG_ITEMS.slice(0, 15).map((item, idx) => ({
    id: `pitch_item_${String(idx + 1).padStart(2, '0')}`,
    product: item.name,
    brand: item.brand,
    qty: idx % 2 === 0 ? 2 : 1,
    unit: item.unit,
    est_price: item.sell_price,
    trip_id: trips[idx % trips.length].id,
    picked: idx >= 9,
    by: username,
  }));

  // Check all 10 habits for today + 5 earlier days in the current month so habit progress is green!
  const habitDays: Record<string, number[]> = {};
  const activeDays: number[] = [];
  for (let d = 1; d <= todayDay; d += Math.max(1, Math.floor(todayDay / 5))) {
    activeDays.push(d);
  }
  if (!activeDays.includes(todayDay)) activeDays.push(todayDay);
  for (const habit of DEFAULT_HABITS) {
    habitDays[habit] = [...activeDays];
  }

  return {
    ...base,
    custom_categories: ['Baby & Nursery', 'Pet Care'],
    custom_cadences: ['Every 3 Days', 'Bimonthly'],
    months: {
      [monthKey]: {
        habit_days: habitDays,
      },
    },
    purchases,
    subscriptions,
    plans,
    shopping_items,
    trips,
  };
}

export function buildBusinessPitchData() {
  const vendorProfile: VendorProfile = {
    shop_name: 'Kileleshwa Fresh Mart',
    county: 'Nairobi',
    town: 'Kileleshwa',
    exact_location: 'Kasuku Centre, Migori Rd, Shop B4',
    contact_info: '+254 712 345 678',
  };

  const skus: VendorSku[] = VENDOR_CATALOG_ITEMS.map((it, idx) => ({
    id: `pitch_sku_${String(idx + 1).padStart(2, '0')}`,
    sku_code: it.sku_code,
    barcode: it.barcode,
    name: it.name,
    brand: it.brand,
    category: it.category,
    unit: it.unit,
    cost_price: it.cost_price,
    sell_price: it.sell_price,
    units_remaining: it.units_remaining,
    reorder_level: it.reorder_level,
    published: true,
    contact_info: vendorProfile.contact_info,
    updated: new Date().toISOString(),
  }));

  // 50 Restock purchase records
  const restocks: VendorRestockPurchase[] = VENDOR_CATALOG_ITEMS.map((it, idx) => {
    const qty = 10 + (idx % 15);
    return {
      id: `pitch_restock_${String(idx + 1).padStart(2, '0')}`,
      sku_id: `pitch_sku_${String(idx + 1).padStart(2, '0')}`,
      item_name: it.name,
      supplier: it.supplier,
      category: it.category,
      qty,
      unit_cost: it.cost_price,
      total_cost: Math.round(qty * it.cost_price * 100) / 100,
      date: daysAgoIso(idx % 30),
      note: 'Wholesale supplier delivery',
    };
  });

  // 50 Sales records (35 manual counter + 15 POS synced)
  const sales: VendorSale[] = VENDOR_CATALOG_ITEMS.map((it, idx) => {
    const qty = 2 + (idx % 5);
    const total = Math.round(qty * it.sell_price * 100) / 100;
    const cogs = Math.round(qty * it.cost_price * 100) / 100;
    const channel: 'manual' | 'pos' = idx < 35 ? 'manual' : 'pos';
    return {
      id: `pitch_sale_${String(idx + 1).padStart(2, '0')}`,
      sku_id: `pitch_sku_${String(idx + 1).padStart(2, '0')}`,
      sku_name: it.name,
      qty,
      unit_price: it.sell_price,
      cost_price: it.cost_price,
      total,
      profit: Math.round((total - cogs) * 100) / 100,
      channel,
      date: daysAgoIso(idx % 21),
      note: channel === 'pos' ? `POS receipt #${1040 + idx}` : 'Counter sale',
    };
  });

  const ads = [
    {
      id: 'pitch_ad_01',
      title: 'Kileleshwa Fresh Mart — Weekend Pantry Bundle',
      description: 'Save Ksh 180 on 2kg Pishori Rice + 2L Elianto Cooking Oil + Jogoo Unga 2kg. Same-day estate delivery.',
      sponsor: 'Kileleshwa Fresh Mart',
      link_url: 'https://maze.co.ke',
      image_url: '',
      active: true,
      status: 'active' as const,
    },
    {
      id: 'pitch_ad_02',
      title: '6kg & 13kg Cooking Gas Fast Refill',
      description: 'Free cylinder check & doorstep delivery across Kileleshwa, Kilimani & Lavington within 30 minutes.',
      sponsor: 'Kileleshwa Fresh Mart',
      link_url: 'https://maze.co.ke',
      image_url: '',
      active: true,
      status: 'active' as const,
    },
    {
      id: 'pitch_ad_03',
      title: 'Brookside Dairy Morning Fresh Offer',
      description: 'Buy 6 fresh 500ml milk pouches and get Ksh 45 off at Kasuku Centre Shop B4.',
      sponsor: 'Kileleshwa Fresh Mart',
      link_url: 'https://maze.co.ke',
      image_url: '',
      active: true,
      status: 'active' as const,
    },
    {
      id: 'pitch_ad_04',
      title: 'Pampers Jumbo & Baby Care Clearance',
      description: 'Restocked diapers, baby wipes, and Dettol antiseptic at wholesale prices.',
      sponsor: 'Kileleshwa Fresh Mart',
      link_url: 'https://maze.co.ke',
      image_url: '',
      active: true,
      status: 'active' as const,
    },
  ];

  const marketPrices = VENDOR_CATALOG_ITEMS.slice(0, 25).map((it, idx) => ({
    id: `pitch_mkt_${String(idx + 1).padStart(2, '0')}`,
    product: it.name,
    brand: it.brand,
    qty: 1,
    unit: it.unit,
    store: STORES[idx % STORES.length],
    price: it.sell_price,
    date: daysAgoIso(idx % 14),
    anonymous: idx % 3 === 2,
    entry_type: 'purchase' as const,
  }));

  return { vendorProfile, skus, restocks, sales, ads, marketPrices };
}

// ---------- Mode 1: Direct Cloudflare D1 SQL File Generator ----------
function generateD1SqlMode() {
  const username = (argValue('--username') || process.env.MAZE_USERNAME || '').trim();
  if (!username) {
    console.error('Pass --username=YOUR_USERNAME (e.g. --username=demo) for --mode=d1-sql');
    process.exit(1);
  }
  const vendorUsername = (argValue('--vendor-username') || username).trim();
  const portal = (argValue('--portal') || 'both').toLowerCase();
  const outRel = argValue('--out') || 'migrations/pitch_demo_seed.sql';
  const createDemo = hasFlag('--create-demo');
  const password = argValue('--password') || process.env.MAZE_PASSWORD || '';

  if (createDemo && password.length < 8) {
    console.error('When using --create-demo, pass --password=... (min 8 chars).');
    process.exit(1);
  }

  const lines: string[] = [
    '-- Maze® Automated 50-Record Pitch Demo Seed (Cloudflare D1 SQLite)',
    `-- Generated at ${new Date().toISOString()}`,
    `-- Target Personal User: ${username} | Target Business User: ${vendorUsername}`,
    '',
  ];

  const biz = buildBusinessPitchData();
  const personal = buildPersonalPitchData(username);
  const stamp = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);

  if (createDemo) {
    const uid = crypto.randomBytes(10).toString('hex');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from(salt, 'hex'), 200_000, 32, 'sha256').toString('hex');
    lines.push(
      `INSERT OR IGNORE INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, pending_email, created, created_ts, previous_usernames) VALUES (${[
        sqlVal(uid),
        sqlVal(username),
        sqlVal(salt),
        200_000,
        sqlVal(hash),
        1,
        sqlVal('admin'),
        1,
        sqlVal(JSON.stringify(biz.vendorProfile)),
        1,
        sqlVal(`${username.toLowerCase().replace(/[^a-z0-9]/g, '')}@demo.local`),
        1,
        0,
        'NULL',
        sqlVal(daysAgoIso(0)),
        nowSec,
        sqlVal('[]'),
      ].join(', ')});`
    );
  }

  if (portal === 'both' || portal === 'personal') {
    const compactZ = compressZ(stripStaticProducts(personal));
    lines.push(
      `INSERT OR REPLACE INTO household_ledgers (uid, payload, rev, updated) SELECT uid, ${sqlVal(compactZ)}, 10, ${sqlVal(stamp)} FROM users WHERE username = ${sqlVal(username)} LIMIT 1;`
    );
    for (const m of biz.marketPrices) {
      lines.push(
        `INSERT OR REPLACE INTO market_prices (id, owner_uid, product, brand, qty, unit, store, price, display_name, date, anonymous, entry_type) SELECT ${sqlVal(m.id)}, uid, ${sqlVal(m.product)}, ${sqlVal(m.brand)}, ${m.qty}, ${sqlVal(m.unit)}, ${sqlVal(m.store)}, ${m.price}, ${m.anonymous ? sqlVal('Anonymous') : sqlVal(username)}, ${sqlVal(m.date)}, ${m.anonymous ? 1 : 0}, ${sqlVal(m.entry_type)} FROM users WHERE username = ${sqlVal(username)} LIMIT 1;`
      );
    }
    lines.push(`INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES ('market:rev', '${nowSec}', NULL);`);
  }

  if (portal === 'both' || portal === 'business') {
    lines.push(
      `UPDATE users SET vendor_profile = COALESCE(vendor_profile, ${sqlVal(JSON.stringify(biz.vendorProfile))}), msg_visible = 1, role = CASE WHEN admin = 1 THEN 'admin' ELSE 'vendor' END WHERE username = ${sqlVal(vendorUsername)};`
    );
    const vPayload = JSON.stringify({
      skus: biz.skus,
      restocks: biz.restocks,
      sales: biz.sales,
      pos_key_hash: null,
      pos_key_prefix: null,
      pos_last_sync: stamp,
      pos_events: [],
    });
    lines.push(
      `INSERT OR REPLACE INTO vendor_states (uid, payload, updated) SELECT uid, ${sqlVal(vPayload)}, ${sqlVal(stamp)} FROM users WHERE username = ${sqlVal(vendorUsername)} LIMIT 1;`
    );
    lines.push(`DELETE FROM vendor_listings WHERE vendor_uid IN (SELECT uid FROM users WHERE username = ${sqlVal(vendorUsername)});`);
    for (const sku of biz.skus) {
      lines.push(
        `INSERT OR REPLACE INTO vendor_listings (id, vendor_uid, vendor_username, shop_name, county, town, exact_location, contact_info, allow_message, product, brand, category, unit, price, units_remaining, updated) SELECT uid || ':' || ${sqlVal(sku.id)}, uid, username, ${sqlVal(biz.vendorProfile.shop_name)}, ${sqlVal(biz.vendorProfile.county)}, ${sqlVal(biz.vendorProfile.town)}, ${sqlVal(biz.vendorProfile.exact_location)}, ${sqlVal(biz.vendorProfile.contact_info)}, 1, ${sqlVal(sku.name)}, ${sqlVal(sku.brand ?? null)}, ${sqlVal(sku.category)}, ${sqlVal(sku.unit)}, ${sku.sell_price}, ${sku.units_remaining}, ${sqlVal(stamp)} FROM users WHERE username = ${sqlVal(vendorUsername)} LIMIT 1;`
      );
    }
    for (const ad of biz.ads) {
      lines.push(
        `INSERT OR REPLACE INTO sponsored_ads (id, owner_uid, title, description, sponsor, link_url, image_url, active, status, updated) SELECT ${sqlVal(ad.id)}, uid, ${sqlVal(ad.title)}, ${sqlVal(ad.description)}, ${sqlVal(ad.sponsor)}, ${sqlVal(ad.link_url)}, '', 1, 'active', ${sqlVal(stamp.slice(0, 19))} FROM users WHERE username = ${sqlVal(vendorUsername)} LIMIT 1;`
      );
    }
    lines.push(`INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES ('vendor:rev', '${nowSec}', NULL);`);
  }

  const outPath = path.resolve(process.cwd(), outRel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
  console.log(`Generated 50-record pitch seed SQL -> ${outRel}`);
  console.log(`Run on Cloudflare D1:\n  npx wrangler d1 execute maze_db --remote --file=./${outRel}`);
}

// ---------- Mode 2: Live HTTP API Seeder ----------
async function apiCall<T>(
  baseUrl: string,
  endpoint: string,
  method: 'GET' | 'POST',
  body?: unknown,
  token?: string | null,
  extraHeaders: Record<string, string> = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...extraHeaders,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(`${baseUrl.replace(/\/+$/, '')}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(`${method} ${endpoint} failed (${resp.status}): ${String(data.error || 'Unknown error')}`);
  }
  return data as T;
}

async function seedPersonalViaApi(baseUrl: string, username: string, password: string) {
  console.log(`Signing in to Personal account "${username}" on ${baseUrl}...`);
  const session = await apiCall<{ token: string; username: string }>(baseUrl, '/api/sign-in', 'POST', {
    username,
    password,
    remember: true,
    web_cookie: false,
  });

  // Pull current household state and merge seeded data via diffChanges
  const syncPull = await apiCall<{ rev: number; data?: Partial<HouseholdData>; data_z?: string }>(
    baseUrl,
    '/api/sync',
    'POST',
    { changes: [], compressed: true, rev: null, policies_updated: '' },
    session.token
  );
  const current = withStaticProducts(
    typeof syncPull.data_z === 'string'
      ? decompressZ<Partial<HouseholdData>>(syncPull.data_z)
      : syncPull.data
  );

  const pitch = buildPersonalPitchData(session.username);
  const mergedMonths = { ...current.months };
  for (const [mKey, mVal] of Object.entries(pitch.months)) {
    const prevHabitDays = mergedMonths[mKey]?.habit_days || {};
    const nextHabitDays: Record<string, number[]> = { ...prevHabitDays };
    for (const [h, days] of Object.entries(mVal.habit_days)) {
      nextHabitDays[h] = Array.from(new Set([...(nextHabitDays[h] || []), ...days])).sort((a, b) => a - b);
    }
    mergedMonths[mKey] = { ...(mergedMonths[mKey] || {}), habit_days: nextHabitDays };
  }

  const mergeUniqueById = <T extends { id: string }>(existing: T[], incoming: T[]) => {
    const ids = new Set(existing.map((e) => e.id));
    return [...incoming.filter((i) => !ids.has(i.id)), ...existing];
  };

  const target: HouseholdData = {
    ...current,
    custom_categories: Array.from(new Set([...(current.custom_categories || []), ...(pitch.custom_categories || [])])),
    custom_cadences: Array.from(new Set([...(current.custom_cadences || []), ...(pitch.custom_cadences || [])])),
    months: mergedMonths,
    purchases: mergeUniqueById(current.purchases, pitch.purchases),
    subscriptions: mergeUniqueById(current.subscriptions || [], pitch.subscriptions || []),
    plans: mergeUniqueById(current.plans || [], pitch.plans || []),
    shopping_items: mergeUniqueById(current.shopping_items, pitch.shopping_items),
    trips: mergeUniqueById(current.trips, pitch.trips),
  };

  const changes = diffChanges(current, target);
  if (changes.length > 0) {
    await apiCall(
      baseUrl,
      '/api/sync',
      'POST',
      { changes_z: compressZ(changes), compressed: true, rev: syncPull.rev, policies_updated: '' },
      session.token
    );
  }

  const biz = buildBusinessPitchData();
  for (const m of biz.marketPrices) {
    await apiCall(baseUrl, '/api/market/prices', 'POST', m, session.token);
  }

  console.log(
    `Personal seeded: 50 purchases, 10 subscriptions, 15 plans, 15 shopping items, 6 trips, 10 habit goals, 25 market prices (${changes.length} synced changes).`
  );
}

async function seedBusinessViaApi(baseUrl: string, username: string, password: string) {
  console.log(`Signing in to Business account "${username}" on ${baseUrl}...`);
  const session = await apiCall<{ token: string; uid: string; admin: boolean; role: string; vendor_profile?: VendorProfile | null }>(
    baseUrl,
    '/api/sign-in',
    'POST',
    { username, password, remember: true, web_cookie: false }
  );

  const biz = buildBusinessPitchData();
  if (!session.vendor_profile?.county || !session.vendor_profile?.town || !session.vendor_profile?.exact_location) {
    await apiCall(
      baseUrl,
      '/api/profile/settings',
      'POST',
      { enable_vendor: true, msg_visible: true, vendor_profile: biz.vendorProfile },
      session.token
    );
  }

  await apiCall(baseUrl, '/api/business/skus/bulk', 'POST', { upserts: biz.skus, delete_ids: [] }, session.token);
  await apiCall(
    baseUrl,
    '/api/business/restocks',
    'POST',
    {
      items: biz.restocks.map((r) => ({
        sku_id: r.sku_id,
        item_name: r.item_name,
        supplier: r.supplier,
        category: r.category,
        qty: r.qty,
        unit_cost: r.unit_cost,
        date: r.date,
        note: r.note,
      })),
    },
    session.token
  );

  // 35 manual counter sales
  await apiCall(
    baseUrl,
    '/api/business/sales',
    'POST',
    {
      items: biz.sales.slice(0, 35).map((s) => ({
        sku_id: s.sku_id,
        qty: s.qty,
        unit_price: s.unit_price,
        date: s.date,
        note: s.note,
      })),
    },
    session.token
  );

  // 15 POS synced sales via real Store Sync Key
  const posKeyRes = await apiCall<{ api_key: string }>(baseUrl, '/api/business/pos/key', 'POST', {}, session.token);
  await apiCall(
    baseUrl,
    '/api/business/pos/sync',
    'POST',
    {
      events: biz.sales.slice(35, 50).map((s, i) => ({
        event_id: `pitch-pos-${Date.now()}-${i + 1}`,
        type: 'sale',
        sku_code: biz.skus[35 + i].sku_code,
        qty: s.qty,
        unit_price: s.unit_price,
        date: s.date,
      })),
    },
    null,
    { 'x-store-key': posKeyRes.api_key }
  );

  // 4 Sponsored Ads
  for (const ad of biz.ads) {
    if (session.admin) {
      await apiCall(baseUrl, '/api/admin/ads', 'POST', { action: 'save', ad: { ...ad, owner_uid: session.uid } }, session.token);
    } else {
      await apiCall(baseUrl, '/api/business/ads', 'POST', ad, session.token);
    }
  }

  console.log(
    'Business seeded: 50 SKUs, 50 restock purchases, 35 manual sales + 15 POS sync sales (50 total), and 4 sponsored ads.'
  );
}

async function main() {
  const mode = (argValue('--mode') || 'api').toLowerCase();
  if (mode === 'd1-sql') {
    generateD1SqlMode();
    return;
  }

  const baseUrl = (argValue('--url') || process.env.MAZE_URL || 'http://localhost:3000').trim();
  const username = (argValue('--username') || process.env.MAZE_USERNAME || '').trim();
  const password = argValue('--password') || process.env.MAZE_PASSWORD || '';
  const vendorUsername = (argValue('--vendor-username') || username).trim();
  const vendorPassword = argValue('--vendor-password') || password;
  const portal = (argValue('--portal') || 'both').toLowerCase();

  if (!username || !password) {
    console.error(
      'Missing credentials. Usage:\n  npx tsx scripts/seed-pitch-data.ts --mode=api --url=https://YOUR_SITE --username=USER --password=PASS'
    );
    process.exit(1);
  }

  if (portal === 'both' || portal === 'personal') {
    await seedPersonalViaApi(baseUrl, username, password);
  }
  if (portal === 'both' || portal === 'business') {
    await seedBusinessViaApi(baseUrl, vendorUsername, vendorPassword);
  }
  console.log('Pitch seed complete! Refresh your browser or tap Sync.');
}

main().catch((err) => {
  console.error('Pitch seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
