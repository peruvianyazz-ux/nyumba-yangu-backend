import { DEFAULT_PRODUCTS } from './catalog.ts';
import { DEFAULT_HABITS, emptyHouseholdData } from './syncCore.ts';
import type {
  HouseholdData,
  PersonalPlan,
  Purchase,
  SalePaymentMethod,
  ShoppingItem,
  ShoppingTrip,
  SponsoredAd,
  SubscriptionRecord,
  VendorProfile,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from './types.ts';

export function isPitchRecordId(id: string | undefined | null): boolean {
  return typeof id === 'string' && /^pitch_/i.test(id.trim());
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

export const STORES = [
  'Naivas Westlands',
  'Quickmart Kilimani',
  'Carrefour Sarit',
  'Chandarana Yaya',
  'CleanShelf Lavington',
  'Kileleshwa Fresh Mart',
];

export const VENDOR_CATALOG_ITEMS: Array<{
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
    const daysAgo = idx % 44;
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
    stock_display_mode: 'relative',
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
    initial_stock: Math.max(it.units_remaining, it.reorder_level * 4),
    reorder_level: it.reorder_level,
    published: true,
    contact_info: vendorProfile.contact_info,
    updated: new Date().toISOString(),
  }));

  const restocks: VendorRestockPurchase[] = VENDOR_CATALOG_ITEMS.map((it, idx) => {
    const qty = 10 + (idx % 15);
    const credit = idx % 7 === 6;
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
      payment_status: credit ? 'credit' : 'paid',
      paid: !credit,
    };
  });

  const paymentMethods: SalePaymentMethod[] = ['mpesa', 'cash', 'mpesa', 'split', 'credit'];
  const cashierNames = ['Grace Wanjiku (Till 1)', 'Brian Otieno (Till 2)'];
  const cashierIds = ['pitch_staff_cashier1', 'pitch_staff_cashier2'];

  const sales: VendorSale[] = VENDOR_CATALOG_ITEMS.map((it, idx) => {
    const qty = 2 + (idx % 5);
    const total = Math.round(qty * it.sell_price * 100) / 100;
    const cogs = Math.round(qty * it.cost_price * 100) / 100;
    const channel: 'manual' | 'pos' = idx < 35 ? 'manual' : 'pos';
    const method = paymentMethods[idx % paymentMethods.length];
    const cashAmt = method === 'cash' ? total : method === 'split' ? Math.round(total * 0.4) : 0;
    const mpesaAmt = method === 'mpesa' ? total : method === 'split' ? total - cashAmt : 0;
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
      payment_method: method,
      cash_amount: cashAmt,
      mpesa_amount: mpesaAmt,
      customer_name: method === 'credit' ? 'Regular Apartment Credit' : undefined,
      paid: method !== 'credit',
      cashier_id: cashierIds[idx % cashierIds.length],
      cashier_name: cashierNames[idx % cashierNames.length],
    };
  });

  const ads: Array<Omit<SponsoredAd, 'updated'>> = [
    {
      id: 'pitch_ad_01',
      title: 'Weekend Pantry Bundle — Save Ksh 180',
      description:
        'Bundle includes 2kg Mwea Gold Pishori Rice + 2L Elianto Cooking Oil + 2kg Jogoo White Maize Flour with free estate delivery within 45 minutes.',
      sponsor: vendorProfile.shop_name,
      shop_name: vendorProfile.shop_name,
      county: vendorProfile.county,
      town: vendorProfile.town,
      exact_location: vendorProfile.exact_location,
      contact_info: vendorProfile.contact_info,
      offer_policy: 'Valid Friday to Sunday while stocks last. Sealed pack exchange allowed within 24 hours with receipt.',
      payment_method: 'M-Pesa Till 558901 · Cash · Debit Card',
      link_url: 'https://maze.co.ke',
      image_url: '',
      active: true,
      status: 'published',
      amount_kes: 100,
      mpesa_receipt: 'UDX81DEMO1',
    },
    {
      id: 'pitch_ad_02',
      title: '6kg & 13kg Cooking Gas Fast Refill',
      description:
        'Verified sealed LPG cylinders with complimentary safety valve check and doorstep drop-off across Kileleshwa, Kilimani & Lavington.',
      sponsor: vendorProfile.shop_name,
      shop_name: vendorProfile.shop_name,
      county: vendorProfile.county,
      town: vendorProfile.town,
      exact_location: vendorProfile.exact_location,
      contact_info: vendorProfile.contact_info,
      offer_policy: 'Deposit required for first-time cylinder swap. Free delivery under 3km radius.',
      payment_method: 'M-Pesa Express / Paybill · Cash on Delivery',
      link_url: 'https://maze.co.ke',
      image_url: '',
      active: true,
      status: 'published',
      amount_kes: 100,
      mpesa_receipt: 'UDX81DEMO2',
    },
    {
      id: 'pitch_ad_03',
      title: 'Brookside Dairy Morning Fresh Offer',
      description:
        'Buy 6 fresh 500ml Brookside pouches and receive Ksh 45 instant counter discount at Kasuku Centre Shop B4.',
      sponsor: vendorProfile.shop_name,
      shop_name: vendorProfile.shop_name,
      county: vendorProfile.county,
      town: vendorProfile.town,
      exact_location: vendorProfile.exact_location,
      contact_info: vendorProfile.contact_info,
      offer_policy: 'In-store & pickup offer daily 6:30am–11:00am. Max 2 bundles per household per day.',
      payment_method: 'M-Pesa Till · Cash',
      link_url: 'https://maze.co.ke',
      image_url: '',
      active: true,
      status: 'published',
      amount_kes: 100,
      mpesa_receipt: 'UDX81DEMO3',
    },
    {
      id: 'pitch_ad_04',
      title: 'Pampers Jumbo & Baby Care Clearance',
      description:
        'Fresh restock of Pampers Jumbo 44s, Dettol 500ml antiseptic, and Vaseline Blue Seal 250ml at wholesale shelf pricing.',
      sponsor: vendorProfile.shop_name,
      shop_name: vendorProfile.shop_name,
      county: vendorProfile.county,
      town: vendorProfile.town,
      exact_location: vendorProfile.exact_location,
      contact_info: vendorProfile.contact_info,
      offer_policy: 'Price match guarantee against Kilimani supermarkets with printed receipt.',
      payment_method: 'M-Pesa · Cash · Family Bank PesaLink',
      link_url: 'https://maze.co.ke',
      image_url: '',
      active: true,
      status: 'published',
      amount_kes: 100,
      mpesa_receipt: 'UDX81DEMO4',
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

  const defaultStaffPresets = [
    { id: 'pitch_staff_cashier1', name: 'Grace Wanjiku', role: 'cashier' as const, pin: '1234' },
    { id: 'pitch_staff_cashier2', name: 'Brian Otieno', role: 'cashier' as const, pin: '2580' },
  ];

  return { vendorProfile, skus, restocks, sales, ads, marketPrices, defaultStaffPresets };
}
