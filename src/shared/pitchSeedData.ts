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

export interface VerticalSeedCatalogItem {
  sku_code: string;
  barcode?: string;
  name: string;
  brand: string;
  category: string;
  unit: string;
  cost_price: number;
  sell_price: number;
  units_remaining: number;
  reorder_level: number;
  supplier: string;
  specs?: string;
  item_mode?: string;
  custom_fields?: Record<string, string>;
}

export const MULTI_VERTICAL_SEED_ITEMS: VerticalSeedCatalogItem[] = [
  // 1. Shopping (5)
  { sku_code: 'SHP-01', barcode: '616110009001', name: 'Mwea Pishori Aromatic Rice 5kg', brand: 'Mwea Gold', category: 'Shopping', unit: 'pack', cost_price: 820, sell_price: 990, units_remaining: 24, reorder_level: 8, supplier: 'Mwea Millers Ltd', specs: '5kg Woven Bag · Grade 1 Aged Pishori', custom_fields: { pack_weight: '5kg', variant: 'Aged Grade 1', packaging: 'Sealed Factory Pack', shelf_aisle: 'Aisle 1 · Grains' } },
  { sku_code: 'SHP-02', barcode: '616110009002', name: 'Vegetable Cooking Oil 5L Jerrycan', brand: 'Fresh Fri', category: 'Shopping', unit: 'L', cost_price: 1290, sell_price: 1520, units_remaining: 19, reorder_level: 6, supplier: 'Pwani Oil Depot', specs: '5L Sealed Can · Triple Refined Fortified', custom_fields: { pack_weight: '5 Litres', variant: 'Pure Vegetable', packaging: 'Sealed Factory Pack', shelf_aisle: 'Aisle 2 · Oils' } },
  { sku_code: 'SHP-03', barcode: '616110009003', name: 'Sifted Maize Meal Bail (12 x 2kg)', brand: 'Pembe', category: 'Shopping', unit: 'bale', cost_price: 1620, sell_price: 1890, units_remaining: 15, reorder_level: 5, supplier: 'Pembe Flour Mills', specs: '24kg Wholesale Bale · 12 x 2kg Packets', custom_fields: { pack_weight: '24kg (12x2kg)', variant: 'Fortified White', packaging: 'Wholesale Carton', shelf_aisle: 'Bulk Pallet B' } },
  { sku_code: 'SHP-04', barcode: '616110009004', name: 'Laundry Liquid Detergent 2L', brand: 'Persil', category: 'Shopping', unit: 'L', cost_price: 680, sell_price: 850, units_remaining: 22, reorder_level: 6, supplier: 'Henkel EA', specs: '2L Handle Bottle · High-Foam Lavender', custom_fields: { pack_weight: '2L', variant: 'Lavender', packaging: 'Sealed Factory Pack', shelf_aisle: 'Aisle 4 · Care' } },
  { sku_code: 'SHP-05', barcode: '616110009005', name: 'Tissue Jumbo Pack 16 Rolls (2-Ply)', brand: 'Hanan', category: 'Shopping', unit: 'pack', cost_price: 510, sell_price: 640, units_remaining: 31, reorder_level: 10, supplier: 'Kim-Fay EA', specs: '16-Roll Jumbo · Quilted White 2-Ply', custom_fields: { pack_weight: '16 Rolls', variant: 'Unscented 2-Ply', packaging: 'Sealed Factory Pack', shelf_aisle: 'Aisle 5 · Paper' } },

  // 2. Travelling & Transport (5)
  { sku_code: 'TRV-01', name: 'Nairobi CBD -> Nakuru (Express Shuttle)', brand: 'North Rift / Mololine', category: 'Travelling & Transport', unit: 'seat', cost_price: 420, sell_price: 700, units_remaining: 14, reorder_level: 3, supplier: 'Mololine Dispatch Desk', specs: 'Tea Room / Koja Stage · 14-Seater · Departs 07:30 AM · ETA 10:30 AM', custom_fields: { route_corridor: 'Nairobi CBD -> Nakuru', seats_total: '14 Seats (Matatu)', departure_time: '07:30 AM (Hourly)', eta: '10:30 AM (3h)', boarding_stage: 'Tea Room Stage' } },
  { sku_code: 'TRV-02', name: 'Nairobi CBD -> Mombasa (Night Coach)', brand: 'Tahmeed Express', category: 'Travelling & Transport', unit: 'seat', cost_price: 1150, sell_price: 1650, units_remaining: 22, reorder_level: 5, supplier: 'River Road Booking Desk', specs: 'Accra Rd Stage · 45-Seater VIP Recliner · Departs 09:30 PM · ETA 06:00 AM', custom_fields: { route_corridor: 'Nairobi -> Mombasa', seats_total: '45+ Seats (Coach)', departure_time: '09:30 PM', eta: '06:00 AM (8h 30m)', boarding_stage: 'Accra Rd Terminal' } },
  { sku_code: 'TRV-03', name: 'Nairobi -> Kisumu (Executive Shuttle)', brand: 'Easy Coach / Guardian', category: 'Travelling & Transport', unit: 'seat', cost_price: 980, sell_price: 1500, units_remaining: 18, reorder_level: 4, supplier: 'Railways Booking Office', specs: 'Railways Terminal · 33-Seater Coach · Departs 08:00 AM · ETA 03:30 PM', custom_fields: { route_corridor: 'Nairobi -> Kisumu', seats_total: '33 Seats (Minibus)', departure_time: '08:00 AM', eta: '03:30 PM (7h 30m)', boarding_stage: 'Railways Stage' } },
  { sku_code: 'TRV-04', name: 'Kencom CBD -> Kitengela (Direct Matatu)', brand: 'Killeton SACCO', category: 'Travelling & Transport', unit: 'seat', cost_price: 65, sell_price: 120, units_remaining: 11, reorder_level: 3, supplier: 'Killeton Dispatch', specs: 'Railways Stage · 14-Seater · Departs Every 15m · ETA 50m', custom_fields: { route_corridor: 'Kencom -> Kitengela', seats_total: '14 Seats (Matatu)', departure_time: 'Every 15 min', eta: '50 min via Mombasa Rd', boarding_stage: 'Railways Bus Park' } },
  { sku_code: 'TRV-05', name: 'Nairobi -> Eldoret (Daylight Express)', brand: 'North Rift Shuttle', category: 'Travelling & Transport', unit: 'seat', cost_price: 920, sell_price: 1400, units_remaining: 9, reorder_level: 3, supplier: 'Tea Room Stage', specs: 'Tea Room -> Eldoret CBD · 11-Seater VIP · Departs 07:00 AM · ETA 01:00 PM', custom_fields: { route_corridor: 'Nairobi -> Eldoret', seats_total: '11 Seats (Shuttle)', departure_time: '07:00 AM', eta: '01:00 PM (6h)', boarding_stage: 'Tea Room Stage' } },

  // 3. Building & Construction (5)
  { sku_code: 'BLD-01', barcode: '616110009101', name: 'PowerPlus Cement 42.5N (50kg Bag)', brand: 'Bamburi', category: 'Building & Construction', unit: 'bag', cost_price: 710, sell_price: 810, units_remaining: 120, reorder_level: 25, supplier: 'Athi River Depot', specs: 'Cement / Mortar · 42.5N High Strength · 50kg Bag', custom_fields: { material: 'Cement / Mortar', grade_gauge: '42.5N Structural', dimensions: '50kg Sealed Bag', finish_use: 'Slabs, Columns & Beams' } },
  { sku_code: 'BLD-02', barcode: '616110009102', name: 'Black Galaxy Granite Counter Slab', brand: 'Nairobi Stone', category: 'Building & Construction', unit: 'slab', cost_price: 12500, sell_price: 15800, units_remaining: 14, reorder_level: 3, supplier: 'Mombasa Rd Stone Yard', specs: 'Granite / Quartz Slab · 20mm Bullnose Polished · 240x65cm', custom_fields: { material: 'Granite / Quartz Slab', grade_gauge: '20mm Thick Grade A', dimensions: '240cm x 65cm', finish_use: 'Kitchen Island & Vanity' } },
  { sku_code: 'BLD-03', barcode: '616110009103', name: 'Box Profile Mabati Sheet (3m Maroon)', brand: 'Mabati Rolling Mills', category: 'Building & Construction', unit: 'sheet', cost_price: 980, sell_price: 1220, units_remaining: 85, reorder_level: 20, supplier: 'MRM Ruiru Plant', specs: 'Galvanized Steel · Gauge 28 Pre-Painted · 3m x 0.9m', custom_fields: { material: 'Galvanized Steel', grade_gauge: 'Gauge 28 Resin Coat', dimensions: '3.0m x 90cm', finish_use: 'Weatherproof Roofing' } },
  { sku_code: 'BLD-04', barcode: '616110009104', name: 'Anti-Slip Porcelain Floor Tiles (Box)', brand: 'Saj Ceramics', category: 'Building & Construction', unit: 'box', cost_price: 1650, sell_price: 2050, units_remaining: 48, reorder_level: 12, supplier: 'Saj Industrial Area', specs: 'Porcelain / Ceramic Tile · 60x60cm Matt Beige · 1.44 sqm/box', custom_fields: { material: 'Porcelain / Ceramic Tile', grade_gauge: '9mm Heavy Traffic', dimensions: '60cm x 60cm (4 Pcs)', finish_use: 'Living Room & Verandah' } },
  { sku_code: 'BLD-05', barcode: '616110009105', name: 'D12 Deformed Rebar Steel Bar (12m)', brand: 'Devki Steel', category: 'Building & Construction', unit: 'length', cost_price: 1080, sell_price: 1320, units_remaining: 64, reorder_level: 15, supplier: 'Devki Ruiru', specs: 'Galvanized Steel · Y12 BS4449 Ribbed · 12m Length', custom_fields: { material: 'Galvanized Steel', grade_gauge: 'Y12 BS4449 High Yield', dimensions: '12mm x 12m', finish_use: 'Reinforced Concrete' } },

  // 4. Electronics (5)
  { sku_code: 'ELC-01', barcode: '616110009201', name: 'Samsung Galaxy A55 5G (8GB / 256GB)', brand: 'Samsung', category: 'Electronics', unit: 'unit(s)', cost_price: 42500, sell_price: 48500, units_remaining: 7, reorder_level: 2, supplier: 'Nairobi Mobile Hub', specs: 'Brand New Sealed · 8GB RAM / 256GB · 24-Month Warranty', custom_fields: { condition: 'Brand New (Sealed)', device_specs: '8GB RAM · 256GB · Exynos 1480', warranty: '24-Month Manufacturer', connectivity: '6.6" 120Hz AMOLED · Dual SIM 5G' } },
  { sku_code: 'ELC-02', barcode: '616110009202', name: 'HP EliteBook 840 G8 Core i5 11th Gen', brand: 'HP', category: 'Electronics', unit: 'unit(s)', cost_price: 36000, sell_price: 43500, units_remaining: 6, reorder_level: 2, supplier: 'Moi Ave Ex-UK Imports', specs: 'Ex-UK Clean · 16GB RAM · 512GB NVMe SSD · 6-Month Warranty', custom_fields: { condition: 'Ex-UK / Ex-US Clean', device_specs: '16GB RAM · 512GB NVMe · Core i5-1145G7', warranty: '6-Month Shop Warranty', connectivity: '14" FHD IPS · Backlit Keyboard · USB-C' } },
  { sku_code: 'ELC-03', barcode: '616110009203', name: 'Hisense 43" Full HD Smart Vidaa TV', brand: 'Hisense', category: 'Electronics', unit: 'unit(s)', cost_price: 24500, sell_price: 29200, units_remaining: 5, reorder_level: 2, supplier: 'Hisense Kenya Depot', specs: 'Brand New Sealed · 43" FHD Frameless · 12-Month Warranty', custom_fields: { condition: 'Brand New (Sealed)', device_specs: '43" FHD · Quad-Core Vidaa OS', warranty: '12-Month Warranty', connectivity: 'Wi-Fi · 2x HDMI · USB · YouTube/Netflix' } },
  { sku_code: 'ELC-04', barcode: '616110009204', name: 'Oraimo PowerBox 30000mAh Fast Bank', brand: 'Oraimo', category: 'Electronics', unit: 'unit(s)', cost_price: 2350, sell_price: 3100, units_remaining: 24, reorder_level: 6, supplier: 'Carlcare Kenya', specs: 'Brand New · 30000mAh 15W AniFast · LED Torch · 12-Month Warranty', custom_fields: { condition: 'Brand New (Sealed)', device_specs: '30,000mAh Li-Polymer · 15W Output', warranty: '12-Month Warranty', connectivity: 'Type-C + 2x USB-A + Micro-USB' } },
  { sku_code: 'ELC-05', barcode: '616110009205', name: 'TP-Link Archer C54 Dual-Band Router', brand: 'TP-Link', category: 'Electronics', unit: 'unit(s)', cost_price: 2600, sell_price: 3450, units_remaining: 11, reorder_level: 3, supplier: 'Westlands IT Supply', specs: 'Refurbished Grade A · AC1200 Dual Band · 6-Month Warranty', custom_fields: { condition: 'Refurbished Grade A', device_specs: 'AC1200 5GHz/2.4GHz · 4 Antennas', warranty: '6-Month Shop Warranty', connectivity: 'MU-MIMO · 4x LAN + WAN' } },

  // 5. Clothes & Shoes (5)
  { sku_code: 'CLT-01', barcode: '616110009301', name: 'Classic White Leather Court Sneakers', brand: 'Nairobi Kicks', category: 'Clothes & Shoes', unit: 'pair', cost_price: 2400, sell_price: 3500, units_remaining: 16, reorder_level: 4, supplier: 'Kamukunji Shoe Hub', specs: 'Sneakers · EU 39–44 · Stitched Leather Sole · Triple White', custom_fields: { sub_category: 'Sneakers', sizes_in_stock: 'EU 39, 40, 41, 42, 43, 44', material: 'Full-Grain Synthetic Leather', colourway: 'Triple White' } },
  { sku_code: 'CLT-02', barcode: '616110009302', name: 'Men Slim-Fit Stretch Chino Trousers', brand: 'Gikomba Select', category: 'Clothes & Shoes', unit: 'piece', cost_price: 950, sell_price: 1550, units_remaining: 28, reorder_level: 6, supplier: 'Eastleigh Garments', specs: 'Menswear · Waist 30–36 · Twill Cotton Elastane', custom_fields: { sub_category: 'Menswear', sizes_in_stock: 'Waist 30, 32, 34, 36', material: '98% Cotton · 2% Spandex', colourway: 'Khaki & Navy Blue' } },
  { sku_code: 'CLT-03', barcode: '616110009303', name: 'Ladies Block-Heel Slingback Pumps', brand: 'Mombasa Boutique', category: 'Clothes & Shoes', unit: 'pair', cost_price: 1850, sell_price: 2800, units_remaining: 12, reorder_level: 3, supplier: 'Moi Ave Footwear', specs: 'Heels & Sandals · EU 37–41 · Padded Insole · Matte Nude', custom_fields: { sub_category: 'Heels & Sandals', sizes_in_stock: 'EU 37, 38, 39, 40, 41', material: 'Matte Suede Finish', colourway: 'Warm Nude & Black' } },
  { sku_code: 'CLT-04', barcode: '616110009304', name: 'Bata Safari Leather Chelsea Boots', brand: 'Bata Kenya', category: 'Clothes & Shoes', unit: 'pair', cost_price: 3600, sell_price: 4650, units_remaining: 9, reorder_level: 3, supplier: 'Bata Limuru Depot', specs: 'Official & Leather Shoes · EU 40–45 · Genuine Suede Leather', custom_fields: { sub_category: 'Official & Leather Shoes', sizes_in_stock: 'EU 40–45', material: 'Genuine Limuru Leather', colourway: 'Tan Brown' } },
  { sku_code: 'CLT-05', barcode: '616110009305', name: '2-Piece Cotton Hooded Tracksuit Set', brand: 'Kilimani Active', category: 'Clothes & Shoes', unit: 'set', cost_price: 1700, sell_price: 2650, units_remaining: 15, reorder_level: 4, supplier: 'Eastleigh Textile Wing', specs: 'Sportswear · Sizes M, L, XL · Heavy Fleece Cotton', custom_fields: { sub_category: 'Sportswear', sizes_in_stock: 'M, L, XL, XXL', material: '320gsm Brushed Fleece', colourway: 'Charcoal & Olive' } },

  // 6. Fashion (5)
  { sku_code: 'FSH-01', barcode: '616110009401', name: 'Lattafa Khamrah Eau de Parfum 100ml', brand: 'Lattafa', category: 'Fashion', unit: 'piece', cost_price: 2950, sell_price: 3900, units_remaining: 14, reorder_level: 4, supplier: 'Dubai Scents Nairobi', specs: 'Fragrance · 100ml EDP Sealed Crystal Box · Cinnamon & Vanilla', custom_fields: { sub_category: 'Fragrance', material_finish: 'Warm Spicy Vanilla EDP', size_volume: '100ml Sealed Bottle', packaging: 'Gift Boxed & Sealed' } },
  { sku_code: 'FSH-02', barcode: '616110009402', name: '18K Gold-Plated Clover Necklace & Studs', brand: 'Zuri Jewels', category: 'Fashion', unit: 'set', cost_price: 850, sell_price: 1650, units_remaining: 20, reorder_level: 5, supplier: 'Biashara St Jewellery', specs: 'Jewellery · Waterproof Stainless Core · Velvet Gift Box', custom_fields: { sub_category: 'Jewellery', material_finish: '18K Gold Plated Non-Tarnish', size_volume: '45cm Adjustable Chain', packaging: 'Display Pouch' } },
  { sku_code: 'FSH-03', barcode: '616110009403', name: 'Maybelline Fit Me Matte Foundation 30ml', brand: 'Maybelline', category: 'Fashion', unit: 'piece', cost_price: 920, sell_price: 1350, units_remaining: 18, reorder_level: 5, supplier: 'Loreal Beauty EA', specs: 'Make Up · Shades 330–360 Mocha · Oil-Free Poreless Matte', custom_fields: { sub_category: 'Make Up', material_finish: 'Shade 355 Coconut / Matte', size_volume: '30ml Pump Bottle', packaging: 'Authenticity Card Included' } },
  { sku_code: 'FSH-04', barcode: '616110009404', name: 'Structured Vegan Leather Work Tote Bag', brand: 'Savannah Glam', category: 'Fashion', unit: 'piece', cost_price: 1950, sell_price: 2950, units_remaining: 11, reorder_level: 3, supplier: 'Dubois Rd Bags', specs: 'Handbags & Clutches · Fits 15" Laptop · Gold Zipper & Strap', custom_fields: { sub_category: 'Handbags & Clutches', material_finish: 'Pebbled Mocha Leatherette', size_volume: '38 x 28 x 13 cm', packaging: 'Display Pouch' } },
  { sku_code: 'FSH-05', barcode: '616110009405', name: 'Chronograph Stainless Steel Wristwatch', brand: 'Curren', category: 'Fashion', unit: 'piece', cost_price: 2100, sell_price: 3200, units_remaining: 8, reorder_level: 2, supplier: 'CBD Watch Vault', specs: 'Watches · 44mm Blue Sunburst Dial · Date & 3ATM Waterproof', custom_fields: { sub_category: 'Watches', material_finish: 'Brushed 316L Steel', size_volume: '44mm Dial Case', packaging: 'Gift Boxed & Sealed' } },

  // 7. Utilities & Tools (5)
  { sku_code: 'UTL-01', barcode: '616110009501', name: 'Ingco 850W Angle Grinder (115mm)', brand: 'Ingco', category: 'Utilities & Tools', unit: 'unit(s)', cost_price: 4100, sell_price: 5300, units_remaining: 9, reorder_level: 3, supplier: 'Ingco Kenya Hub', specs: 'Power Tools · 850W 240V · 11,000 RPM · Includes Guard & Handle', custom_fields: { sub_category: 'Power Tools', power_rating: '850W · 240V AC', size_compatibility: '115mm (4.5") M14 Spindle', warranty_spec: '6-Month Tool Warranty' } },
  { sku_code: 'UTL-02', barcode: '616110009502', name: 'EN471 Heavy-Duty Reflective Safety Jacket', brand: 'Safework EA', category: 'Utilities & Tools', unit: 'piece', cost_price: 1450, sell_price: 2100, units_remaining: 25, reorder_level: 6, supplier: 'Industrial PPE Store', specs: 'Safety & PPE · Neon Yellow + Navy Trim · Sizes M, L, XL, 2XL', custom_fields: { sub_category: 'Safety & PPE', power_rating: 'EN471 Class 2 Hi-Vis', size_compatibility: 'Sizes M, L, XL, 2XL', warranty_spec: 'KEBS Industrial Grade' } },
  { sku_code: 'UTL-03', barcode: '616110009503', name: 'TotalEnergies 6kg Gas Meko Complete', brand: 'TotalEnergies', category: 'Utilities & Tools', unit: 'unit(s)', cost_price: 2800, sell_price: 3450, units_remaining: 7, reorder_level: 3, supplier: 'TotalEnergies Nairobi', specs: 'LPG & Cooking Fuel · Filled 6kg Cylinder + Burner + Grill', custom_fields: { sub_category: 'LPG & Cooking Fuel', power_rating: '6kg Sealed LPG', size_compatibility: 'Universal Meko Thread', warranty_spec: 'KEBS Valve Seal Checked' } },
  { sku_code: 'UTL-04', barcode: '616110009504', name: 'SunKing Home 200X Solar Lighting Kit', brand: 'SunKing', category: 'Utilities & Tools', unit: 'set', cost_price: 6800, sell_price: 8400, units_remaining: 6, reorder_level: 2, supplier: 'Greenlight Planet', specs: 'Solar & Backup · 12W Panel + 3 Hanging Bulbs + USB Phone Charge', custom_fields: { sub_category: 'Solar & Backup', power_rating: '12W Solar · 400 Lumens', size_compatibility: '3 Rooms + Mobile Port', warranty_spec: '24-Month Manufacturer' } },
  { sku_code: 'UTL-05', barcode: '616110009505', name: 'Stanley 46-Pc Chrome Socket Spanner Set', brand: 'Stanley', category: 'Utilities & Tools', unit: 'set', cost_price: 2450, sell_price: 3300, units_remaining: 12, reorder_level: 3, supplier: 'Kirinyaga Rd Tools', specs: 'Hand Tools · 1/4" Drive Metric Ratchet + Torx + Allen Bits', custom_fields: { sub_category: 'Hand Tools', power_rating: 'Chrome Vanadium Steel', size_compatibility: '4mm–14mm + Blow Case', warranty_spec: 'Lifetime Hand Tool Spec' } },

  // 8. School (5)
  { sku_code: 'SCH-01', barcode: '978996610101', name: 'KLB Visionary Grade 6 Mathematics CBC', brand: 'KLB', category: 'School', unit: 'piece', cost_price: 490, sell_price: 620, units_remaining: 40, reorder_level: 10, supplier: 'KLB Text Book Centre', specs: 'CBC Textbooks · Grade 6 Revised 2026 · KICD Approved', custom_fields: { sub_category: 'CBC Textbooks', grade_level: 'Grade 4 – Grade 6', publisher_brand: 'Kenya Literature Bureau', edition_pages: 'Revised 2026 CBC · 212 Pages' } },
  { sku_code: 'SCH-02', barcode: '616110009602', name: 'Casio fx-82MS 2nd Edition Scientific Calc', brand: 'Casio', category: 'School', unit: 'piece', cost_price: 1650, sell_price: 2150, units_remaining: 22, reorder_level: 6, supplier: 'Textbook Centre', specs: 'Calculators & Geometry · 240 Functions · KNEC Exam Approved', custom_fields: { sub_category: 'Calculators & Geometry', grade_level: 'Senior / KCSE', publisher_brand: 'Casio Original', edition_pages: '2nd Ed · Slide Hard Case' } },
  { sku_code: 'SCH-03', barcode: '616110009603', name: 'Kasuku A4 200-Page Squared Exercise (6-Pk)', brand: 'Kasuku', category: 'School', unit: 'pack', cost_price: 660, sell_price: 840, units_remaining: 35, reorder_level: 10, supplier: 'Chandaria Bookshop', specs: 'Exercise Books · A4 200 Pages · Stitched Hard Cover Pack of 6', custom_fields: { sub_category: 'Exercise Books', grade_level: 'All Grades', publisher_brand: 'Kasuku Stationery', edition_pages: '6 Books x 200 Pages (Squares)' } },
  { sku_code: 'SCH-04', barcode: '616110009604', name: 'Oxford Complete Mathematical & Geometry Set', brand: 'Oxford', category: 'School', unit: 'set', cost_price: 240, sell_price: 350, units_remaining: 50, reorder_level: 12, supplier: 'Helix Oxford EA', specs: 'Calculators & Geometry · Metal Tin · Compass, Divider, Set Squares', custom_fields: { sub_category: 'Calculators & Geometry', grade_level: 'All Grades', publisher_brand: 'Helix Oxford', edition_pages: 'Original Steel Compass Tin' } },
  { sku_code: 'SCH-05', barcode: '616110009605', name: 'Waterproof Orthopedist School Backpack 32L', brand: 'Urban Scholar', category: 'School', unit: 'piece', cost_price: 1400, sell_price: 2100, units_remaining: 14, reorder_level: 4, supplier: 'River Rd Bags', specs: 'Backpacks & Lunchboxes · Padded Spine Straps · Rain Cover', custom_fields: { sub_category: 'Backpacks & Lunchboxes', grade_level: 'Grade 4 – Grade 6', publisher_brand: 'Urban Scholar', edition_pages: '32L · Navy & Charcoal' } },

  // 9. Events & Planners (5 — mix of Equipment Hire and Event Tickets)
  { sku_code: 'EVT-01', name: '100-Guest Pagoda Dome Tent + White Decor', brand: 'Boma Events Hire', category: 'Events & Planners', unit: 'booking', item_mode: 'Event Equipment Hire', cost_price: 14500, sell_price: 24000, units_remaining: 4, reorder_level: 1, supplier: 'In-House Event Crew', specs: 'Wedding & Ruracio · 100 Dressed Chairs + 10 Round Tables + Transport', custom_fields: { event_type: 'Wedding & Ruracio', age_requirement: 'All Ages Welcome', event_datetime: 'Full Weekend Hire (Sat–Sun)', dress_code: 'No Dress Code', capacity_or_gear: '100 Seats · 10m x 10m Dome + Draping' } },
  { sku_code: 'EVT-02', name: 'Nairobi Afro-Soul Sunset Fest — VIP Pass', brand: 'Ngong Racecourse Live', category: 'Events & Planners', unit: 'ticket', item_mode: 'Event Tickets', cost_price: 1800, sell_price: 3500, units_remaining: 65, reorder_level: 10, supplier: 'Events Gate Allocation', specs: 'Concert / Live Show · VIP Tier · 18+ Only · Sat 20 Dec 3PM–11PM · Smart Casual', custom_fields: { event_type: 'Concert / Live Show', ticket_tier: 'VIP', age_requirement: '18+ Only (ID Required)', event_datetime: 'Sat 20 Dec · 3:00 PM – 11:00 PM', dress_code: 'Smart Casual' } },
  { sku_code: 'EVT-03', name: 'Nairobi Afro-Soul Sunset Fest — Regular Gate', brand: 'Ngong Racecourse Live', category: 'Events & Planners', unit: 'ticket', item_mode: 'Event Tickets', cost_price: 900, sell_price: 1500, units_remaining: 140, reorder_level: 20, supplier: 'Events Gate Allocation', specs: 'Concert / Live Show · Regular Tier · 18+ Only · Sat 20 Dec 3PM · Smart Casual', custom_fields: { event_type: 'Concert / Live Show', ticket_tier: 'Regular', age_requirement: '18+ Only (ID Required)', event_datetime: 'Sat 20 Dec · 3:00 PM – 11:00 PM', dress_code: 'Smart Casual' } },
  { sku_code: 'EVT-04', name: 'JBL Dual-Bass PA Sound System + Pro DJ Crew', brand: 'SoundWave KE', category: 'Events & Planners', unit: 'day', item_mode: 'Event Equipment Hire', cost_price: 9500, sell_price: 18000, units_remaining: 3, reorder_level: 1, supplier: 'SoundWave Rig', specs: 'Corporate & Conference · 4x Tops + 2x Subs + Cordless Mics + DJ', custom_fields: { event_type: 'Corporate & Conference', age_requirement: 'All Ages Welcome', event_datetime: '8-Hour Event Coverage', dress_code: 'Black Tie / Formal', capacity_or_gear: 'Up to 350 Guests · Full DJ Booth' } },
  { sku_code: 'EVT-05', name: 'Runda All-White Sunday Brunch — VVVIP Table (4)', brand: 'Garden Lounge Events', category: 'Events & Planners', unit: 'booking', item_mode: 'Event Tickets', cost_price: 8500, sell_price: 14000, units_remaining: 8, reorder_level: 2, supplier: 'Brunch Host Partner', specs: 'Brunch / Festival · Group / Corporate Table · 21+ Only · Sun 12PM · All White', custom_fields: { event_type: 'Brunch / Festival', ticket_tier: 'Group / Corporate Table', age_requirement: '21+ Only', event_datetime: 'Sun 21 Dec · 12:00 PM – 8:00 PM', dress_code: 'All White' } },

  // 10. Furniture (5)
  { sku_code: 'FRN-01', name: '5-Seater L-Shape Velvet Sectional Sofa', brand: 'Ngong Rd Craft', category: 'Furniture', unit: 'piece', cost_price: 38000, sell_price: 52000, units_remaining: 4, reorder_level: 1, supplier: 'Ngong Rd Workshop', specs: 'Solid Mahogany Frame · Stain-Guard Olive Velvet · 250x175cm', custom_fields: { timber_frame: 'Solid Mahogany', upholstery: 'Stain-Guard Emerald Velvet', dimensions: '250cm x 175cm x 82cm', delivery_note: 'Ready on Showroom Floor' } },
  { sku_code: 'FRN-02', name: '6x6 King Mahogany Storage Bed Frame', brand: 'Highland Timber', category: 'Furniture', unit: 'piece', cost_price: 29500, sell_price: 41000, units_remaining: 3, reorder_level: 1, supplier: 'Ruaraka Joinery', specs: 'Solid Mahogany · Under-Bed Pull Drawers · Natural Satin Polish', custom_fields: { timber_frame: 'Solid Mahogany', upholstery: 'Natural Satin Wax Polish', dimensions: '6x6 King (183x190cm)', delivery_note: '3–5 Days Custom Order' } },
  { sku_code: 'FRN-03', name: '6-Seater Mvule Hardwood Dining Table Set', brand: 'Coastal Timber', category: 'Furniture', unit: 'set', cost_price: 46000, sell_price: 62500, units_remaining: 2, reorder_level: 1, supplier: 'Mombasa Timber Works', specs: 'Mvule Hardwood · Table + 6 Cushioned Chairs · 180x95cm', custom_fields: { timber_frame: 'Mvule Hardwood', upholstery: 'Beige Linen Dining Seats', dimensions: '180cm x 95cm Table', delivery_note: 'Ready on Showroom Floor' } },
  { sku_code: 'FRN-04', name: 'Ergonomic Mesh Executive Office Chair', brand: 'WorkSpace KE', category: 'Furniture', unit: 'piece', cost_price: 10500, sell_price: 14800, units_remaining: 11, reorder_level: 3, supplier: 'Industrial Area Office', specs: 'Powder-Coated Steel · Lumbar Headrest + Hydraulic Tilt', custom_fields: { timber_frame: 'Powder-Coated Steel', upholstery: 'Breathable Black Mesh', dimensions: 'Adjustable Seat 45–55cm', delivery_note: 'Flat-Pack Ready' } },
  { sku_code: 'FRN-05', name: '4-Door Sliding Mirror Wardrobe (Pine/MDF)', brand: 'Nairobi Homecraft', category: 'Furniture', unit: 'piece', cost_price: 28000, sell_price: 38500, units_remaining: 3, reorder_level: 1, supplier: 'Gikomba Timber Hub', specs: 'MDF High-Gloss · Full-Length Sliding Mirror + Hanging Rail', custom_fields: { timber_frame: 'MDF High-Gloss', upholstery: 'Walnut & Mirror Front', dimensions: '200cm W x 210cm H x 58cm D', delivery_note: '3–5 Days Custom Order' } },

  // 11. Home Accessories (5)
  { sku_code: 'HOM-01', barcode: '616110009701', name: 'Turkish 6x6 100% Cotton 7-Pc Duvet Set', brand: 'Anatolia Linen', category: 'Home Accessories', unit: 'set', cost_price: 4200, sell_price: 5800, units_remaining: 14, reorder_level: 4, supplier: 'Eastleigh Garissa Mall', specs: '100% Cotton · Turkey · 6x6 King · 1 Duvet + 2 Sheets + 4 Pillows', custom_fields: { material: '100% Cotton', origin: 'Turkey', size_dimensions: '6x6 King (240x220cm)', pieces_in_set: '7-Pc Complete Box' } },
  { sku_code: 'HOM-02', barcode: '616110009702', name: 'Blackout Velvet Eyelet Curtain Pair (2.5m)', brand: 'Eastleigh Decor', category: 'Home Accessories', unit: 'pair', cost_price: 2600, sell_price: 3800, units_remaining: 19, reorder_level: 5, supplier: 'Eastleigh 1st Ave', specs: 'Blackout Velvet · Turkey · 2.5m Drop x 3m Width · Silver Eyelets', custom_fields: { material: 'Blackout Velvet', origin: 'Turkey', size_dimensions: '2.5m Drop x 1.5m Per Panel', pieces_in_set: '2 Heavy Curtain Panels' } },
  { sku_code: 'HOM-03', barcode: '616110009703', name: 'Egyptian Cotton 5x6 Fitted Sheet Trio', brand: 'Nile Weave', category: 'Home Accessories', unit: 'set', cost_price: 1850, sell_price: 2650, units_remaining: 22, reorder_level: 6, supplier: 'Kamukunji Linen', specs: 'Egyptian Cotton · Egypt · 5x6 Queen Deep Pocket · 3-Pc Set', custom_fields: { material: 'Egyptian Cotton', origin: 'Egypt', size_dimensions: '5x6 Queen Deep Pocket', pieces_in_set: '1 Fitted + 2 Pillowcases' } },
  { sku_code: 'HOM-04', barcode: '616110009704', name: 'Gold Arch Full-Length Dressing Mirror', brand: 'Aura Interiors', category: 'Home Accessories', unit: 'piece', cost_price: 4900, sell_price: 7200, units_remaining: 7, reorder_level: 2, supplier: 'Biashara St Interiors', specs: 'Bevelled Glass & Wood · China · 170x60cm Freestanding Stand', custom_fields: { material: 'Bevelled Glass & Wood', origin: 'China', size_dimensions: '170cm x 60cm Floor Mirror', pieces_in_set: '1 Standing Mirror + Bracket' } },
  { sku_code: 'HOM-05', barcode: '616110009705', name: 'Shaggy Non-Slip Living Room Carpet 5x8', brand: 'Oasis Rugs', category: 'Home Accessories', unit: 'piece', cost_price: 3900, sell_price: 5500, units_remaining: 9, reorder_level: 3, supplier: 'Eastleigh Carpet Plaza', specs: 'Soft Microfiber · Eastleigh Wholesale · 5x8 ft Charcoal Grey', custom_fields: { material: 'Soft Microfiber', origin: 'Eastleigh Wholesale', size_dimensions: '5ft x 8ft (150x240cm)', pieces_in_set: '1 Plush Roll Rug' } },

  // 12. Kitchen (5)
  { sku_code: 'KIT-01', barcode: '616110009801', name: '10-Piece Die-Cast Granite Sufuria Set', brand: 'Dessini', category: 'Kitchen', unit: 'set', cost_price: 5800, sell_price: 7800, units_remaining: 11, reorder_level: 3, supplier: 'Kamukunji Cookware', specs: 'Cookware & Sufurias · Die-Cast Granite · Sizes 20–32cm · Induction Safe', custom_fields: { sub_category: 'Cookware & Sufurias', material: 'Die-Cast Granite Non-Stick', pieces_count: '10-Pc (5 Pots + 5 Glass Lids)', heat_safe: 'Gas & Induction Safe' } },
  { sku_code: 'KIT-02', barcode: '616110009802', name: '24-Piece Heavy Stainless Cutlery Box', brand: 'Hofmann', category: 'Kitchen', unit: 'set', cost_price: 1450, sell_price: 2200, units_remaining: 24, reorder_level: 6, supplier: 'River Rd Kitchenware', specs: 'Cutlery & Knives · Stainless Steel 304 · 6 Forks/Spoons/Knives/Teaspoons', custom_fields: { sub_category: 'Cutlery & Knives', material: 'Stainless Steel 304', pieces_count: '24-Piece Mirror Polish Box', heat_safe: 'Dishwasher Safe' } },
  { sku_code: 'KIT-03', barcode: '616110009803', name: '18-Piece Floral Porcelain Dinnerware Set', brand: 'Royal Table', category: 'Kitchen', unit: 'set', cost_price: 3400, sell_price: 4650, units_remaining: 13, reorder_level: 4, supplier: 'Mombasa Crockery Imports', specs: 'Crockery & Dinnerware · Porcelain / Ceramic · Dinner, Side & Soup Plates', custom_fields: { sub_category: 'Crockery & Dinnerware', material: 'Porcelain / Ceramic', pieces_count: '18-Pc Service for 6', heat_safe: 'Oven & Microwave Safe' } },
  { sku_code: 'KIT-04', barcode: '616110009804', name: 'Heavy Cast Aluminium Kamukunji Sufurias (5-Pc)', brand: 'Kaluworks', category: 'Kitchen', unit: 'set', cost_price: 2200, sell_price: 2950, units_remaining: 16, reorder_level: 5, supplier: 'Kaluworks Mombasa', specs: 'Cookware & Sufurias · Heavy Cast Aluminium · Nested 1L–5L', custom_fields: { sub_category: 'Cookware & Sufurias', material: 'Heavy Cast Aluminium', pieces_count: '5-Pc Nested Sufurias', heat_safe: 'Gas, Jiko & Electric' } },
  { sku_code: 'KIT-05', barcode: '616110009805', name: 'Borosilicate Airtight Spice & Grain Jars (6)', brand: 'ClearStore', category: 'Kitchen', unit: 'set', cost_price: 1550, sell_price: 2300, units_remaining: 20, reorder_level: 5, supplier: 'Kamukunji Glassware', specs: 'Glass Jars & Flasks · Bamboo Silicone Seal · 6 x 800ml', custom_fields: { sub_category: 'Glass Jars & Flasks', material: 'Borosilicate Glass', pieces_count: '6 Jars x 800ml', heat_safe: 'Tableware / Cold Only' } },

  // 13. Food (5)
  { sku_code: 'FOD-01', name: 'Charcoal Nyama Choma Beef Platter + Ugali', brand: 'Mama Oliech Grill', category: 'Food', unit: 'platter', cost_price: 620, sell_price: 1200, units_remaining: 25, reorder_level: 5, supplier: 'In-House Hot Kitchen', specs: 'Serves 3–4 People · Savory Sea Salt & Kachumbari · No Allergens · Ready 20m', custom_fields: { serves_pax: '3–4 People', flavour_spice: 'Original / Savoury', allergens: 'None / Allergen-Free', prep_time: '20–30 min', dietary: 'Halal' } },
  { sku_code: 'FOD-02', name: 'Swahili Beef Pilau + Kachumbari & Chutney', brand: 'Pwani Kitchen', category: 'Food', unit: 'plate', cost_price: 210, sell_price: 450, units_remaining: 42, reorder_level: 8, supplier: 'In-House Hot Kitchen', specs: '1 Person Full Plate · Mild Cardamom & Cinnamon · Ready Now · Halal', custom_fields: { serves_pax: '1 Person', flavour_spice: 'Mild Herbs', allergens: 'None / Allergen-Free', prep_time: 'Ready Now', dietary: 'Halal' } },
  { sku_code: 'FOD-03', name: 'Double Smash Cheese Burger + Masala Fries', brand: 'Westlands Burger Co', category: 'Food', unit: 'combo', cost_price: 440, sell_price: 850, units_remaining: 30, reorder_level: 6, supplier: 'In-House Hot Kitchen', specs: '1 Person · Smoky BBQ & Cheddar · Contains Dairy & Gluten · Ready 12m', custom_fields: { serves_pax: '1 Person', flavour_spice: 'Smoky BBQ', allergens: 'Dairy / Milk', prep_time: '12–18 min', dietary: 'Standard Grill' } },
  { sku_code: 'FOD-04', name: 'Sticky Honey-Chilli Chicken Wings (12 Pcs)', brand: 'Urban Flame Bistro', category: 'Food', unit: 'platter', cost_price: 580, sell_price: 1150, units_remaining: 18, reorder_level: 4, supplier: 'In-House Hot Kitchen', specs: 'Serves 2 People · Hot Pilipili Glaze + Sesame · Ready 15m', custom_fields: { serves_pax: '2 People', flavour_spice: 'Hot / Pilipili', allergens: 'Sesame / Soy', prep_time: '12–18 min', dietary: 'Halal' } },
  { sku_code: 'FOD-05', name: 'Fresh Mango-Passion & Mint Juice Carafe (1L)', brand: 'Juice Bar Express', category: 'Food', unit: 'cup', cost_price: 160, sell_price: 380, units_remaining: 36, reorder_level: 8, supplier: 'In-House Juice Counter', specs: '2 People (1L Carafe) · Zero Added Sugar · Allergen-Free · Ready Now', custom_fields: { serves_pax: '2 People', flavour_spice: 'Sweet / Dessert', allergens: 'None / Allergen-Free', prep_time: 'Ready Now', dietary: 'Fresh Pressed Juice' } },

  // 14. Groceries (5)
  { sku_code: 'GRC-01', name: 'Kienyeji Yellow-Yolk Farm Eggs (30-Tray)', brand: 'Limuru Free-Range', category: 'Groceries', unit: 'tray', cost_price: 430, sell_price: 540, units_remaining: 26, reorder_level: 8, supplier: 'Limuru Farmers Co-op', specs: 'Kiambu · Kienyeji / Organic · Packed Today in Pulp Tray', custom_fields: { farm_origin: 'Kiambu', grade_freshness: 'Kienyeji / Organic', pack_format: '30-Egg Tray' } },
  { sku_code: 'GRC-02', name: 'Wanjiku Dry Rosecoco Beans (2kg Gorogoro)', brand: 'Nyandarua Harvest', category: 'Groceries', unit: 'kg', cost_price: 310, sell_price: 410, units_remaining: 45, reorder_level: 10, supplier: 'Wakulima Grain Wing', specs: 'Nyandarua · Sun-Dried Clean Cereal · Quick-Boiling', custom_fields: { farm_origin: 'Nyandarua', grade_freshness: 'Sun-Dried Clean Cereal', pack_format: '2kg Measured Net' } },
  { sku_code: 'GRC-03', name: 'Ripe Hass Avocados (Export Grade 1 — 4 Pcs)', brand: 'Murang’a Groves', category: 'Groceries', unit: 'pack', cost_price: 110, sell_price: 180, units_remaining: 32, reorder_level: 8, supplier: 'Murang’a Growers', specs: 'Murang’a · Harvested Today · Creamy Zero-Fibre', custom_fields: { farm_origin: 'Murang’a', grade_freshness: 'Harvested Today', pack_format: '4-Fruit Punnet' } },
  { sku_code: 'GRC-04', name: 'Loitokitok Red Sweet Onions (5kg Net Bag)', brand: 'Kajiado Farms', category: 'Groceries', unit: 'kg', cost_price: 480, sell_price: 650, units_remaining: 19, reorder_level: 5, supplier: 'Marikiti Stall 14', specs: 'Loitokitok · Grade 1 Farm Fresh · Firm Dry Skin', custom_fields: { farm_origin: 'Loitokitok', grade_freshness: 'Grade 1 Farm Fresh', pack_format: '5kg Ventilated Net' } },
  { sku_code: 'GRC-05', name: 'Fresh Sukuma Wiki & Spinach Combo (3 Bunches)', brand: 'Naivasha Greens', category: 'Groceries', unit: 'bunch', cost_price: 55, sell_price: 100, units_remaining: 40, reorder_level: 10, supplier: 'Kinangop Early Truck', specs: 'Naivasha · Cut at 5AM Today · Washed & Tied', custom_fields: { farm_origin: 'Naivasha', grade_freshness: 'Harvested Today', pack_format: '3 Large Bunches' } },

  // 15. Services (5)
  { sku_code: 'SRV-01', name: 'Medium Knotless Box Braids (Mid-Back)', brand: 'glam & Crown Studio', category: 'Services', unit: 'session', cost_price: 650, sell_price: 2500, units_remaining: 6, reorder_level: 2, supplier: 'Salon Chair Menu', specs: '2-3 hrs · Darling Braid Pack + Wash & Oil Included · Walk-In & Booking', custom_fields: { duration: '2-3 hrs', specialist_tier: 'Salon & Braiding', booking_mode: 'Walk-In & Booking', inclusions: 'Wash, blow-dry & 3 braid packs' } },
  { sku_code: 'SRV-02', name: 'Executive Skin Fade + Beard Sculpt & Steam', brand: 'Lavington Cuts', category: 'Services', unit: 'session', cost_price: 180, sell_price: 700, units_remaining: 14, reorder_level: 3, supplier: 'Barber Chair Menu', specs: '45 min · Hot Towel + Eucalyptus Steam + Aftershave Balm', custom_fields: { duration: '45 min', specialist_tier: 'Barber & Grooming', booking_mode: 'Walk-In & Booking', inclusions: 'Hair wash, razor line-up & hot towel' } },
  { sku_code: 'SRV-03', name: 'BIAB Gel Overlay Manicure + Classic Pedicure', brand: 'Nail Lounge KE', category: 'Services', unit: 'session', cost_price: 450, sell_price: 1800, units_remaining: 8, reorder_level: 2, supplier: 'Nail Studio Menu', specs: '90 min · Soak-off + Cuticle Scrub + Foot Massage', custom_fields: { duration: '90 min', specialist_tier: 'Nails & Pedicure', booking_mode: 'Appointment Only', inclusions: 'UV gel coat + foot scrub' } },
  { sku_code: 'SRV-04', name: 'iPhone & Android Screen Replacement (Original)', brand: 'Westgate Fix Desk', category: 'Services', unit: 'service', cost_price: 3800, sell_price: 6500, units_remaining: 5, reorder_level: 2, supplier: 'Parts & Bench Menu', specs: '60 min · Genuine OLED/LCD Assembly + 90-Day Touch Warranty', custom_fields: { duration: '60 min', specialist_tier: 'Tech / Appliance Repair', booking_mode: 'Walk-In & Booking', inclusions: 'Tempered glass protector fitted' } },
  { sku_code: 'SRV-05', name: '2-Piece Suit Dry Cleaning & Steam Press', brand: 'Spotless Dry Cleaners', category: 'Services', unit: 'service', cost_price: 220, sell_price: 650, units_remaining: 20, reorder_level: 4, supplier: 'Laundry Counter Menu', specs: 'Same-Day Express · Stain Spot Treatment + Garment Cover', custom_fields: { duration: '2-3 hrs', specialist_tier: 'Laundry & Dry Clean', booking_mode: 'Home Call Available', inclusions: 'Hanger, poly cover & stain treat' } },
];

export const VENDOR_CATALOG_ITEMS: VerticalSeedCatalogItem[] = [
  ...MULTI_VERTICAL_SEED_ITEMS,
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

export const TRANSPORT_DISPATCH_SEEDS = [
  {
    id: 'pitch_disp_01',
    date: daysAgoIso(0),
    departure_time: '06:30 AM',
    eta: '09:35 AM',
    vehicle_plate: 'KDM 482Q',
    driver_name: 'Peter Kamau',
    route: 'Nairobi CBD -> Nakuru',
    seats_total: 14,
    seats_booked: 14,
    fare_kes: 700,
    fuel_cost_kes: 3100,
    driver_commission_kes: 1500,
    maintenance_cost_kes: 0,
    stage_fee_kes: 350,
    status: 'arrived' as const,
    note: 'Morning express full load via Tea Room',
  },
  {
    id: 'pitch_disp_02',
    date: daysAgoIso(0),
    departure_time: '08:00 AM',
    eta: '03:20 PM',
    vehicle_plate: 'KDP 915R',
    driver_name: 'Samuel Ochieng',
    route: 'Nairobi -> Kisumu',
    seats_total: 33,
    seats_booked: 29,
    fare_kes: 1500,
    fuel_cost_kes: 14200,
    driver_commission_kes: 4500,
    maintenance_cost_kes: 1200,
    stage_fee_kes: 800,
    status: 'en_route' as const,
    note: 'Tyre valve replaced before departure',
  },
  {
    id: 'pitch_disp_03',
    date: daysAgoIso(0),
    departure_time: '10:15 AM',
    eta: '11:05 AM',
    vehicle_plate: 'KDK 304M',
    driver_name: 'Joseph Mutua',
    route: 'Kencom CBD -> Kitengela',
    seats_total: 14,
    seats_booked: 10,
    fare_kes: 120,
    fuel_cost_kes: 650,
    driver_commission_kes: 300,
    maintenance_cost_kes: 0,
    stage_fee_kes: 150,
    status: 'boarding' as const,
    note: 'Boarding final 4 seats at Railways stage',
  },
  {
    id: 'pitch_disp_04',
    date: daysAgoIso(1),
    departure_time: '09:30 PM',
    eta: '06:00 AM',
    vehicle_plate: 'KDL 771W',
    driver_name: 'Hassan Abdalla',
    route: 'Nairobi -> Mombasa',
    seats_total: 45,
    seats_booked: 41,
    fare_kes: 1650,
    fuel_cost_kes: 24500,
    driver_commission_kes: 7200,
    maintenance_cost_kes: 2800,
    stage_fee_kes: 1200,
    status: 'arrived' as const,
    note: 'Overnight VIP coach run + Mtito oil check',
  },
  {
    id: 'pitch_disp_05',
    date: daysAgoIso(1),
    departure_time: '07:00 AM',
    eta: '01:00 PM',
    vehicle_plate: 'KDH 618Y',
    driver_name: 'Daniel Kiprop',
    route: 'Nairobi -> Eldoret',
    seats_total: 11,
    seats_booked: 11,
    fare_kes: 1400,
    fuel_cost_kes: 6400,
    driver_commission_kes: 2200,
    maintenance_cost_kes: 400,
    stage_fee_kes: 450,
    status: 'arrived' as const,
    note: 'VIP 11-seater executive shuttle',
  },
];

export function buildPersonalPitchData(username: string): HouseholdData {
  const base = emptyHouseholdData();
  const monthKey = currentMonthKey();
  const todayDay = Math.min(28, new Date().getDate());

  const purchases: Purchase[] = VENDOR_CATALOG_ITEMS.slice(0, 50).map((item, idx) => {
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
    business_type: 'Shopping',
  };

  const skus: VendorSku[] = VENDOR_CATALOG_ITEMS.map((it, idx) => ({
    id: `pitch_sku_${String(idx + 1).padStart(3, '0')}`,
    sku_code: it.sku_code,
    barcode: it.barcode,
    name: it.name,
    brand: it.brand,
    category: it.category,
    unit: it.unit,
    specs: it.specs,
    item_mode: it.item_mode,
    custom_fields: it.custom_fields,
    cost_price: it.cost_price,
    sell_price: it.sell_price,
    units_remaining: it.units_remaining,
    initial_stock: Math.max(it.units_remaining, it.reorder_level * 4),
    reorder_level: it.reorder_level,
    published: true,
    contact_info: vendorProfile.contact_info,
    updated: new Date().toISOString(),
  }));

  const restocks: VendorRestockPurchase[] = [
    ...VENDOR_CATALOG_ITEMS.slice(0, 60).map((it, idx) => {
      const qty = 10 + (idx % 15);
      const credit = idx % 7 === 6;
      const expenseMode =
        it.category === 'Food' || it.category === 'Groceries'
          ? ('ingredient_supply' as const)
          : it.category === 'Services'
            ? ('service_consumable' as const)
            : it.category === 'Travelling & Transport'
              ? ('fleet_expense' as const)
              : it.category === 'Events & Planners'
                ? ('event_expense' as const)
                : ('resale_stock' as const);
      return {
        id: `pitch_restock_${String(idx + 1).padStart(3, '0')}`,
        sku_id: expenseMode === 'resale_stock' ? `pitch_sku_${String(idx + 1).padStart(3, '0')}` : undefined,
        item_name: it.name,
        supplier: it.supplier,
        category: it.category,
        qty,
        unit_cost: it.cost_price,
        total_cost: Math.round(qty * it.cost_price * 100) / 100,
        date: daysAgoIso(idx % 30),
        note:
          expenseMode === 'ingredient_supply'
            ? 'Kitchen / market raw supplies log'
            : expenseMode === 'fleet_expense'
              ? 'SACCO fuel & route stage expense'
              : 'Wholesale supplier delivery',
        payment_status: credit ? 'credit' : 'paid',
        paid: !credit,
        expense_mode: expenseMode,
      };
    }),
    {
      id: 'pitch_restock_food_gas',
      item_name: '50kg Commercial Kitchen LPG Refill + Cooking Oil 20L',
      supplier: 'Rubis Energy & Bidco Bulk',
      category: 'Food',
      qty: 1,
      unit_cost: 9800,
      total_cost: 9800,
      date: daysAgoIso(1),
      note: 'Kitchen operational supplies (non-resale)',
      payment_status: 'paid',
      paid: true,
      expense_mode: 'ingredient_supply',
    },
    {
      id: 'pitch_restock_service_braid',
      item_name: 'Bulk Expression Braids (20 Packs) + Argan Oil',
      supplier: 'Dubois Beauty Depot',
      category: 'Services',
      qty: 20,
      unit_cost: 220,
      total_cost: 4400,
      date: daysAgoIso(2),
      note: 'Salon chair consumables',
      payment_status: 'paid',
      paid: true,
      expense_mode: 'service_consumable',
    },
  ];

  const paymentMethods: SalePaymentMethod[] = ['mpesa', 'cash', 'mpesa', 'split', 'credit'];
  const cashierNames = ['Grace Wanjiku (Till 1)', 'Brian Otieno (Till 2)'];
  const cashierIds = ['pitch_staff_cashier1', 'pitch_staff_cashier2'];

  const sales: VendorSale[] = VENDOR_CATALOG_ITEMS.slice(0, 50).map((it, idx) => {
    const qty = 2 + (idx % 5);
    const total = Math.round(qty * it.sell_price * 100) / 100;
    const cogs = Math.round(qty * it.cost_price * 100) / 100;
    const channel: 'manual' | 'pos' = idx < 35 ? 'manual' : 'pos';
    const method = paymentMethods[idx % paymentMethods.length];
    const cashAmt = method === 'cash' ? total : method === 'split' ? Math.round(total * 0.4) : 0;
    const mpesaAmt = method === 'mpesa' ? total : method === 'split' ? total - cashAmt : 0;
    return {
      id: `pitch_sale_${String(idx + 1).padStart(3, '0')}`,
      sku_id: `pitch_sku_${String(idx + 1).padStart(3, '0')}`,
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

  const marketPrices = VENDOR_CATALOG_ITEMS.slice(0, 30).map((it, idx) => ({
    id: `pitch_mkt_${String(idx + 1).padStart(3, '0')}`,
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

  const dispatches = TRANSPORT_DISPATCH_SEEDS.map((d) => ({
    ...d,
    updated: new Date().toISOString(),
  }));

  return { vendorProfile, skus, restocks, sales, dispatches, ads, marketPrices, defaultStaffPresets };
}

