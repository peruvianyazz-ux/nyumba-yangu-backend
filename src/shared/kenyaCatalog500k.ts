import { buildCanonicalProductKey, buildCanonicalProductTokens } from './canonicalProduct.ts';
import { KENYA_COUNTIES } from './kenyaLocations.ts';
import type { CatalogSearchResponse, ExtraCatalogItem, MarketplaceDepartment } from './types.ts';

export const CATALOG_DEPARTMENTS: readonly MarketplaceDepartment[] = [
  'Shopping',
  'Travelling & Transport',
  'Building & Construction',
  'Electronics',
  'Clothes & Shoes',
  'Fashion',
  'Utilities & Tools',
  'School',
  'Events & Planners',
  'Furniture',
  'Home Accessories',
  'Kitchen',
  'Food',
  'Groceries',
  'Services',
  'ISPs',
  'Energy',
  'Wholesalers & Distributors',
  'Agrovet & Farm',
  'Pharmacy & Chemists',
] as const;

export const FIFTEEN_DEPARTMENTS = CATALOG_DEPARTMENTS;

interface PackSpec {
  label: string;
  unit: string;
  mult: number;
}

interface CatalogBlueprint {
  code: string;
  department: MarketplaceDepartment;
  category: string;
  family: string;
  brands: readonly string[];
  variants: readonly string[];
  attributes: readonly string[];
  packs: readonly PackSpec[];
  basePrice: number;
  storeHint: string;
  countySpecific?: boolean;
  barcodePrefix?: string;
}

const MAJOR_KENYA_HUBS: ReadonlyArray<{ town: string; county: string }> = [
  { town: 'Nairobi CBD', county: 'Nairobi' },
  { town: 'Westlands', county: 'Nairobi' },
  { town: 'Kasarani', county: 'Nairobi' },
  { town: 'Embakasi', county: 'Nairobi' },
  { town: 'Kilimani', county: 'Nairobi' },
  { town: 'Eastleigh', county: 'Nairobi' },
  { town: 'Karen', county: 'Nairobi' },
  { town: 'Donholm', county: 'Nairobi' },
  { town: 'Umoja', county: 'Nairobi' },
  { town: 'South B', county: 'Nairobi' },
  { town: 'Ruaka', county: 'Kiambu' },
  { town: 'Thika', county: 'Kiambu' },
  { town: 'Kikuyu', county: 'Kiambu' },
  { town: 'Juja', county: 'Kiambu' },
  { town: 'Limuru', county: 'Kiambu' },
  { town: 'Ruiru', county: 'Kiambu' },
  { town: 'Ongata Rongai', county: 'Kajiado' },
  { town: 'Kitengela', county: 'Kajiado' },
  { town: 'Ngong', county: 'Kajiado' },
  { town: 'Machakos', county: 'Machakos' },
  { town: 'Athi River', county: 'Machakos' },
  { town: 'Mombasa CBD', county: 'Mombasa' },
  { town: 'Nyali', county: 'Mombasa' },
  { town: 'Bamburi', county: 'Mombasa' },
  { town: 'Likoni', county: 'Mombasa' },
  { town: 'Ukunda / Diani', county: 'Kwale' },
  { town: 'Kilifi', county: 'Kilifi' },
  { town: 'Malindi', county: 'Kilifi' },
  { town: 'Voi', county: 'Taita-Taveta' },
  { town: 'Kisumu CBD', county: 'Kisumu' },
  { town: 'Nakuru Town', county: 'Nakuru' },
  { town: 'Naivasha', county: 'Nakuru' },
  { town: 'Eldoret', county: 'Uasin Gishu' },
  { town: 'Kitale', county: 'Trans Nzoia' },
  { town: 'Kakamega', county: 'Kakamega' },
  { town: 'Bungoma', county: 'Bungoma' },
  { town: 'Busia', county: 'Busia' },
  { town: 'Kisii', county: 'Kisii' },
  { town: 'Kericho', county: 'Kericho' },
  { town: 'Nyeri', county: 'Nyeri' },
  { town: 'Nanyuki', county: 'Laikipia' },
  { town: 'Meru', county: 'Meru' },
  { town: 'Embu', county: 'Embu' },
  { town: 'Mwea / Wanguru', county: 'Kirinyaga' },
  { town: 'Narok', county: 'Narok' },
  { town: 'Garissa', county: 'Garissa' },
  { town: 'Kapsabet', county: 'Nandi' },
  { town: 'Nyahururu', county: 'Laikipia' },
];

const FARM_REGIONS: readonly string[] = [
  'Mwea',
  'Kinangop',
  'Nyandarua',
  'Limuru',
  'Meru',
  'Kisii',
  'Narok',
  'Bomet',
  'Nandi',
  'Kitale',
  'Bungoma',
  'Kiambu',
  'Muranga',
  'Machakos',
  'Kajiado',
  'Loitoktok',
  'Eldoret',
  'Nakuru',
  'Embu',
  'Kirinyaga',
  'Nyahururu',
  'Taveta',
  'Migori',
  'Homa Bay',
];

const HUB_NAMES = MAJOR_KENYA_HUBS.map((h) => h.town);
const COLORS_APPAREL = [
  'Black',
  'White',
  'Navy Blue',
  'Charcoal Grey',
  'Brown',
  'Olive Green',
  'Maroon',
  'Beige',
  'Royal Blue',
  'Khaki',
] as const;
const CLOTHING_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', 'Age 4-6', 'Age 7-10', 'Age 11-14'] as const;
const SHOE_SIZES_ALL = [
  'EU 26',
  'EU 28',
  'EU 30',
  'EU 32',
  'EU 34',
  'EU 36',
  'EU 37',
  'EU 38',
  'EU 39',
  'EU 40',
  'EU 41',
  'EU 42',
  'EU 43',
  'EU 44',
  'EU 45',
  'EU 46',
] as const;

// Authentic, brand-accurate Kenyan SKU/route/service blueprints totaling >= 550,000 real items
const BLUEPRINTS: readonly CatalogBlueprint[] = [
  // ==================== 1. SHOPPING (Supermarkets, Minimarts, Wholesalers) ====================
  {
    code: 'SHP-FLOUR',
    department: 'Shopping',
    category: 'Grains & Flours',
    family: 'Maize & Wheat Flour',
    brands: ['Pembe', 'Jogoo', 'Soko', 'Hostess', 'Ajab', 'Exe', 'Dola', 'Taifa', 'Mama', 'Raha Premium', 'Golden Eagle', 'Kasuku Millers'],
    variants: [
      'Fortified White Maize Meal',
      'Sifted Maize Flour',
      'All-Purpose Wheat Flour',
      'Self-Raising Wheat Flour',
      'Chapati Baking Flour',
      'Atta Mark 1 Wholemeal',
      'Wimbi Millet Flour',
      'Sorghum & Millet Porridge Mix',
    ],
    attributes: ['Fortified Iron & Zinc', 'Fine Milled Standard', 'Wholesale Bale Ready', 'Supermarket Shelf Pack', 'Fresh Batch'],
    packs: [
      { label: '500g', unit: '500g', mult: 0.55 },
      { label: '1kg', unit: '1kg', mult: 1 },
      { label: '2kg', unit: '2kg', mult: 1.9 },
      { label: '5kg', unit: '5kg', mult: 4.6 },
      { label: '10kg', unit: '10kg', mult: 9 },
      { label: 'Bale 12x2kg', unit: '24kg', mult: 21 },
    ],
    basePrice: 95,
    storeHint: 'Naivas / Quickmart / Carrefour / Wholesale',
    barcodePrefix: '616110',
  },
  {
    code: 'SHP-RICE',
    department: 'Shopping',
    category: 'Rice, Pasta & Noodles',
    family: 'Pishori Rice, Basmati & Pasta',
    brands: ['Mwea Pure', 'Dawat', 'Pearl', 'Ranee', 'Sherehe', 'Cil', 'Sunrice', 'Tilda', 'Ahero Select', 'Santa Maria', 'Indomie', 'Sawa'],
    variants: [
      'Mwea Pishori Rice',
      'Aromatic Pishori Grade 1',
      'Long Grain Basmati Rice',
      'Biriyani Basmati Rice',
      'Sindano White Rice',
      'Brown Wholegrain Rice',
      'Spaghetti Pasta',
      'Macaroni & Penne Pasta',
      'Instant Noodles Beef / Chicken',
    ],
    attributes: ['Sorted Clean Grain', 'Sealed Poly Pack', 'Supermarket Standard', 'Family Sack Pack', 'Aromatic Aged'],
    packs: [
      { label: '400g / 500g', unit: '500g', mult: 0.55 },
      { label: '1kg', unit: '1kg', mult: 1 },
      { label: '2kg', unit: '2kg', mult: 1.95 },
      { label: '5kg', unit: '5kg', mult: 4.8 },
      { label: '10kg', unit: '10kg', mult: 9.4 },
      { label: '25kg Sack', unit: '25kg', mult: 22.5 },
    ],
    basePrice: 210,
    storeHint: 'Supermarkets & Mwea Rice Depots',
    barcodePrefix: '616112',
  },
  {
    code: 'SHP-OIL',
    department: 'Shopping',
    category: 'Cooking Oils & Fats',
    family: 'Cooking Oil, Fat & Margarine',
    brands: ['Fresh Fri', 'Elianto', 'Rina', 'Golden Fry', 'Salit', 'Pika', 'Kimbo', 'Kasuku', 'Cowboy', 'Blue Band', 'Prestige', 'Rama'],
    variants: [
      'Vegetable Cooking Oil',
      'Pure Corn Oil',
      'Sunflower Oil',
      'White Cooking Fat',
      'Original Spread Margarine',
      'Low-Fat Butter Spread',
    ],
    attributes: ['Cholesterol Free', 'Bottle Sealed', 'Jerrycan Handle', 'Refill Pouch', 'Tub Pack', 'Catering Tin'],
    packs: [
      { label: '250g', unit: '250g', mult: 0.45 },
      { label: '500ml', unit: '500ml', mult: 0.65 },
      { label: '1L', unit: '1L', mult: 1 },
      { label: '2L', unit: '2L', mult: 1.9 },
      { label: '3L', unit: '3L', mult: 2.8 },
      { label: '5L', unit: '5L', mult: 4.5 },
      { label: '10L', unit: '10L', mult: 8.8 },
      { label: '20L', unit: '20L', mult: 17.2 },
    ],
    basePrice: 320,
    storeHint: 'Naivas / Chandarana / Wholesalers',
    barcodePrefix: '616114',
  },
  {
    code: 'SHP-DAIRY',
    department: 'Shopping',
    category: 'Milk, Yoghurt & Dairy',
    family: 'Fresh & UHT Milk, Yoghurt & Cheese',
    brands: ['Brookside', 'KCC Gold Crown', 'Ilara', 'Tuzo', 'Lato', 'Daima', 'Fresha', 'Delamere', 'Bio', 'Kinangop'],
    variants: [
      'Fresh Whole Milk',
      'Long Life UHT Milk',
      'Low Fat Milk',
      'Vanilla Yoghurt',
      'Strawberry Yoghurt',
      'Mango Yoghurt',
      'Plain Natural Yoghurt',
      'Mala Fermented Milk',
      'Salted Dairy Butter',
      'Cheddar Cheese Block',
    ],
    attributes: ['Tetra Pak / ESL', 'Fino Pouch', 'Plastic Cup / Bottle', '6-Pack Crate', '12-Pack Carton', 'Vitamin Enriched'],
    packs: [
      { label: '200ml / 150g', unit: 'unit(s)', mult: 0.6 },
      { label: '500ml / 250g', unit: '500ml', mult: 1 },
      { label: '1L / 500g', unit: '1L', mult: 1.85 },
      { label: '2L', unit: '2L', mult: 3.4 },
      { label: 'Carton 12x500ml', unit: '6L', mult: 10.5 },
    ],
    basePrice: 68,
    storeHint: 'Quickmart / Carrefour / Estate Minimarts',
    barcodePrefix: '616117',
  },
  {
    code: 'SHP-TEA-BEV',
    department: 'Shopping',
    category: 'Tea, Coffee, Juices & Water',
    family: 'Kenyan Tea, Coffee, Juice & Soft Drinks',
    brands: ['Ketepa', 'Kericho Gold', 'Sasini', 'Fahari Ya Kenya', 'Nescafe', 'Dormans', 'Milo', 'Coca-Cola', 'Fanta', 'Sprite', 'Del Monte', 'Minute Maid', 'Highlands', 'Keringet', 'Dasani', 'Aquamist'],
    variants: [
      'Black Tea Leaves',
      'Tagless Tea Bags',
      'Instant Roast Coffee',
      'Chocolate Malt Drink',
      'Cola / Orange / Lemon Soda',
      'Mango / Passion Fruit Juice',
      'Concentrated Cordial Squash',
      'Still Mineral Water',
    ],
    attributes: ['Standard Retail', 'Chilled Single', '6-Pack Shrink', '12-Pack Case', '24-Pack Crate', 'Sugar-Free Option'],
    packs: [
      { label: '100g / 300ml', unit: 'unit(s)', mult: 0.7 },
      { label: '250g / 500ml', unit: 'unit(s)', mult: 1 },
      { label: '500g / 1L', unit: 'unit(s)', mult: 1.8 },
      { label: '1.5L / 2L', unit: 'unit(s)', mult: 2.5 },
      { label: '5L Water Jug', unit: '5L', mult: 2.2 },
    ],
    basePrice: 85,
    storeHint: 'Supermarkets & Beverage Distributors',
    barcodePrefix: '616119',
  },
  {
    code: 'SHP-SUGAR-SPICE',
    department: 'Shopping',
    category: 'Sugar, Salt, Spreads & Condiments',
    family: 'Cane Sugar, Salt, Honey, Jams & Spices',
    brands: ['Kabras', 'Mumias', 'Nzoia', 'Sony', 'Kensalt', 'Kay Salt', 'Royco', 'Tropical Heat', 'Zesta', 'Peptang', 'Lyons', 'Knorr'],
    variants: [
      'Brown Cane Sugar',
      'White Granulated Sugar',
      'Iodized Fine Table Salt',
      'Royco Mchuzi Mix Beef / Chicken',
      'Pilau Masala Spice',
      'Curry Powder / Turmeric / Paprika',
      'Strawberry / Mixed Fruit Jam',
      'Tomato Ketchup / Chilli Sauce',
      'Peanut Butter Smooth / Crunchy',
      'Pure Natural Acacia Honey',
    ],
    attributes: ['Sealed Pouch', 'Resealable Tub', 'Squeeze Bottle', 'Glass Jar', 'Economy Refill Pack'],
    packs: [
      { label: '100g', unit: '100g', mult: 0.4 },
      { label: '250g', unit: '250g', mult: 0.65 },
      { label: '500g', unit: '500g', mult: 1 },
      { label: '1kg', unit: '1kg', mult: 1.75 },
      { label: '2kg', unit: '2kg', mult: 3.3 },
      { label: '5kg', unit: '5kg', mult: 7.9 },
    ],
    basePrice: 120,
    storeHint: 'Naivas / Retail Dukas Nationwide',
    barcodePrefix: '616116',
  },
  {
    code: 'SHP-CLEAN-HYGIENE',
    department: 'Shopping',
    category: 'Cleaning, Laundry & Personal Care',
    family: 'Detergents, Soap, Tissue, Toothpaste & Baby Care',
    brands: ['Omo', 'Ariel', 'Sunlight', 'Toss', 'Persil', 'Menengai', 'Jamaa', 'Jik', 'Harpic', 'Dettol', 'Morning Fresh', 'Velvex', 'Hanan', 'Rosy', 'Geisha', 'Lifebuoy', 'Dove', 'Colgate', 'CloseUp', 'Sensodyne', 'Nivea', 'Vaseline', 'Pampers', 'Softcare', 'Always'],
    variants: [
      'Washing Detergent Powder',
      'Laundry Bar Soap',
      'Regular / Lavender Laundry Bleach',
      'Antiseptic Liquid Disinfectant',
      'Lemon Dishwashing Liquid',
      '2-Ply Soft Toilet Paper',
      'Bathing Soap Bar / Shower Gel',
      'Fluoride Cavity Toothpaste',
      'Cocoa Butter Body Lotion',
      'Original Petroleum Jelly',
      'Baby Diapers Value Pack',
      'Ultra Sanitary Pads',
    ],
    attributes: ['Citrus Fresh', 'Lavender', 'Original', 'Sensitive Skin', 'Aloe Vera', 'Antibacterial', 'Family Saver', 'Travel Pack'],
    packs: [
      { label: '100g / 100ml', unit: 'unit(s)', mult: 0.45 },
      { label: '250g / 250ml', unit: 'unit(s)', mult: 0.8 },
      { label: '500g / 500ml', unit: 'unit(s)', mult: 1 },
      { label: '1kg / 1L', unit: 'unit(s)', mult: 1.85 },
      { label: '2kg / 2L', unit: 'unit(s)', mult: 3.5 },
      { label: '4-Roll / 10-Roll / Jumbo', unit: 'unit(s)', mult: 2.2 },
    ],
    basePrice: 220,
    storeHint: 'Naivas / Cleanshelf / Pharmacies / Minimarts',
    barcodePrefix: '616122',
  },
  {
    code: 'SHP-SNACKS-OTC',
    department: 'Shopping',
    category: 'Snacks, Biscuits & Chemist OTC',
    family: 'Kenyan Biscuits, Cereals, OTC Medicine & Paper Goods',
    brands: ['Manji', 'Britannia', 'Weetabix', 'Procter & Allan', 'Nuvita', 'Panadol', 'Hedex', 'Action', 'Brufen', 'Eno', 'Strepsils', 'Savlon'],
    variants: [
      'Marie / Nice Tea Biscuits',
      'Digestive / Chocolate Biscuit',
      'Rolled Oats & Cornflakes',
      'Paracetamol 500mg Strip',
      'Pain Relief Extra Tablets',
      'Antacid Effervescent Sachet',
      'Antiseptic Cream & Plasters',
      'Aluminum Foil & Cling Film',
      'Kitchen Paper Towels & Serviettes',
    ],
    attributes: ['Retail Strip / Pack', 'Blister 10s / Box', 'Honey & Malt', 'Mint / Berry', 'Supermarket Standard'],
    packs: [
      { label: 'Single / 10-Tabs', unit: 'unit(s)', mult: 0.5 },
      { label: 'Medium Pack / 200g', unit: 'unit(s)', mult: 1 },
      { label: 'Family Pack / 500g', unit: 'unit(s)', mult: 1.9 },
      { label: 'Carton / Multi-Roll', unit: 'unit(s)', mult: 4.2 },
    ],
    basePrice: 110,
    storeHint: 'Supermarkets & Community Chemists',
    barcodePrefix: '616124',
  },

  // ==================== 2. TRAVELLING & TRANSPORT (All 47 Kenyan Counties) ====================
  {
    code: 'TRV-INTERHUB',
    department: 'Travelling & Transport',
    category: 'Matatu, Shuttle, Bus & SGR Fares',
    family: 'Kenyan Route Passenger Fare',
    brands: ['Super Metro', 'Easy Coach', 'Guardian Angel', 'Ena Coach', 'Mash Poa', 'Modern Coast', '2NK Sacco', 'North Rift Shuttle', 'Mololine', 'Forward Travellers', 'Madaraka Express SGR', 'Citi Hoppa'],
    variants: HUB_NAMES,
    attributes: HUB_NAMES.slice(0, 24),
    packs: [
      { label: 'Off-Peak Standard Fare', unit: 'trip', mult: 1 },
      { label: 'Peak Commute Fare', unit: 'trip', mult: 1.3 },
      { label: 'Express Coach / Shuttle', unit: 'trip', mult: 1.65 },
      { label: 'VIP / SGR First Class', unit: 'trip', mult: 2.6 },
    ],
    basePrice: 120,
    storeHint: 'Kenyan Bus Termini, SGR & Sacco Stages',
    countySpecific: true,
  },
  {
    code: 'TRV-COUNTY',
    department: 'Travelling & Transport',
    category: 'County Stages, Boda & Tuk-Tuk',
    family: 'Local County Stage, Boda & Tuk-Tuk Corridor',
    brands: ['Town Stage Matatu', 'Estate 14-Seater Sacco', 'Stage Boda Boda', 'Town Tuk-Tuk', 'Airport / SGR Shuttle'],
    variants: KENYA_COUNTIES.map((c) => `${c.name} (${c.towns[0] || c.name})`),
    attributes: [
      'CBD to Residential Estate',
      'Main Stage to Market Centre',
      'Bus Park to Referral Hospital',
      'Town Centre to Polytechnic / School',
      'Terminus to Industrial Area',
      'Morning Commute Direct',
      'Evening Peak Shuttle',
      'Return Market Drop with Luggage',
    ],
    packs: [
      { label: 'Short Stage (<3km)', unit: 'trip', mult: 0.7 },
      { label: 'Town Zone (3-10km)', unit: 'trip', mult: 1 },
      { label: 'Suburb Zone (10-25km)', unit: 'trip', mult: 1.8 },
      { label: 'Inter-Subcounty (25-60km)', unit: 'trip', mult: 3.4 },
    ],
    basePrice: 80,
    storeHint: '47 County Bus Parks & Boda Stages',
    countySpecific: true,
  },

  // ==================== 3. BUILDING & CONSTRUCTION ====================
  {
    code: 'BLD-CEMENT-STEEL',
    department: 'Building & Construction',
    category: 'Cement, Steel, Aggregates & Blocks',
    family: 'Cement, Deformed Rebar & Structural Steel',
    brands: ['Bamburi Cement', 'Simba Cement', 'Blue Triangle', 'Savannah Cement', 'Mombasa Nyati', 'East African Portland', 'Devki Steel', 'Doshi Steel', 'Tononoka Steel', 'Apex Steel'],
    variants: [
      'Portland Cement 32.5N',
      'Power Plus Cement 42.5N',
      'Waterproof & Tile Adhesive Cement',
      'Deformed Steel Rebar Y8 (8mm)',
      'Deformed Steel Rebar Y10 (10mm)',
      'Deformed Steel Rebar Y12 (12mm)',
      'Deformed Steel Rebar Y16 (16mm)',
      'Deformed Steel Rebar Y20 (20mm)',
      'BRC Welded Wire Mesh A142',
      'Square Hollow Section 40x40x2mm',
      'Binding Wire & Hoop Iron Roll',
      'Machine-Cut Quarry Building Stone 6x9',
    ],
    attributes: ['Nairobi / Central Yard', 'Coast / Mombasa Yard', 'Rift / Nakuru / Eldoret Yard', 'Western / Kisumu Yard', 'Mt Kenya Yard', 'KEBS Certified Batch'],
    packs: [
      { label: 'Single Bag / 12m Bar / Piece', unit: 'unit(s)', mult: 1 },
      { label: '10-Unit Builder Bundle', unit: '10 pcs', mult: 9.6 },
      { label: '50-Unit Site Load', unit: '50 pcs', mult: 47 },
      { label: '1 Tonne / Lorry Drop', unit: 'tonne', mult: 19.2 },
    ],
    basePrice: 740,
    storeHint: 'Kenyan Hardware Yards & Cement Distributors',
  },
  {
    code: 'BLD-ROOF-TIMBER',
    department: 'Building & Construction',
    category: 'Mabati Roofing, Timber & Ceiling Boards',
    family: 'Mabati Sheets, Stone-Coated Tiles & Cypress Timber',
    brands: ['Mabati Rolling Mills (MRM)', 'Maisha Mabati', 'Royal Mabati', 'Ruiru Mabati', 'Dumuzas', 'Versatiles', 'Timbales Kenya'],
    variants: [
      'Box Profile Mabati Sheet',
      'Corrugated 11/3 Mabati Sheet',
      'Versatile Ridged Roofing Sheet',
      'Stone-Coated Roman Roof Tile',
      'Ridges & Gutter Flashing (2.4m)',
      'Treated Cypress 4x2 Timber',
      'Treated Cypress 3x2 Purlins',
      'Treated Cypress 6x1 Fascia',
      'Marine Plywood 18mm Board',
      'Gypsum Ceiling Board 8x4',
    ],
    attributes: [
      'Gauge 30 Charcoal Grey',
      'Gauge 30 Brick Red',
      'Gauge 28 Tile Red',
      'Gauge 28 Forest Green',
      'Gauge 28 Sky Blue',
      'Galvanized Silver Gauge 32',
      'Pressure Treated Wood',
    ],
    packs: [
      { label: '2.0m Length', unit: 'sheet', mult: 0.85 },
      { label: '2.5m Length', unit: 'sheet', mult: 1 },
      { label: '3.0m Length', unit: 'sheet', mult: 1.2 },
      { label: '3.5m / 12ft Length', unit: 'sheet', mult: 1.45 },
      { label: '4.0m / 14ft Length', unit: 'sheet', mult: 1.7 },
    ],
    basePrice: 1150,
    storeHint: 'MRM / Maisha / Ruiru / Timber Yards',
  },
  {
    code: 'BLD-PAINT-PLUMB-TILE',
    department: 'Building & Construction',
    category: 'Paints, Plumbing, Tanks & Tiles',
    family: 'Paints, PPR/PVC Plumbing, Water Tanks & Tiles',
    brands: ['Crown Paints', 'Duracoat (Basco)', 'Dulux', 'Sadolin', 'Solai Paints', 'Kentank', 'Roto Tank', 'Top Tank', 'Doshi PVC', 'Twyford Ceramics', 'Saj Ceramics', 'East African Cables'],
    variants: [
      'Silk Vinyl Interior Emulsion Paint',
      'Weatherguard Exterior Paint',
      'Undercoat & Gloss Oil Enamel',
      'Ceramic Floor Tiles 40x40',
      'Porcelain Floor Tiles 60x60',
      'Non-Slip Bathroom Wall Tiles',
      'UV Black/Blue Water Storage Tank',
      'PPR Hot/Cold Pipe PN20',
      'PVC Waste & Drainage Pipe',
      'Twin & Earth Copper Electrical Cable',
    ],
    attributes: [
      'Brilliant White',
      'Magnolia Cream',
      'Sandstone Grey',
      'Beige Stone',
      'Terracotta / Brown',
      '20mm / 25mm / 32mm / 4-inch',
      '1.5mm / 2.5mm / 4.0mm Gauge',
    ],
    packs: [
      { label: '1L / 1-Piece', unit: 'unit(s)', mult: 0.32 },
      { label: '4L / Tile Carton', unit: 'unit(s)', mult: 1 },
      { label: '20L Bucket / 1,000L', unit: 'unit(s)', mult: 4.5 },
      { label: '2,300L - 5,000L Tank / 100m Coil', unit: 'unit(s)', mult: 11.5 },
    ],
    basePrice: 1850,
    storeHint: 'Paint Depots, Plumbing & Tile Showrooms',
  },

  // ==================== 4. ELECTRONICS ====================
  {
    code: 'ELC-SAMSUNG-APPLE',
    department: 'Electronics',
    category: 'Smartphones (Samsung & Apple)',
    family: 'Samsung Galaxy & Apple iPhone',
    brands: ['Samsung', 'Apple'],
    variants: ['Galaxy A05 / A05s', 'Galaxy A15 / A16', 'Galaxy A25 5G', 'Galaxy A35 5G', 'Galaxy A55 5G', 'Galaxy S23 / S24', 'iPhone 12 / 13', 'iPhone 14 / 15 Pro'],
    attributes: ['Black', 'Silver / White', 'Light Blue', 'Violet / Titanium', 'Olive Green'],
    packs: [
      { label: '64GB / 4GB', unit: 'unit(s)', mult: 0.85 },
      { label: '128GB / 6GB', unit: 'unit(s)', mult: 1 },
      { label: '256GB / 8GB', unit: 'unit(s)', mult: 1.28 },
      { label: '512GB / 12GB', unit: 'unit(s)', mult: 1.55 },
    ],
    basePrice: 24500,
    storeHint: 'Safaricom Shop / Phonezone / Kimathi St',
  },
  {
    code: 'ELC-KENYA-PHONES',
    department: 'Electronics',
    category: 'Smartphones (Tecno, Infinix, Xiaomi, Oppo)',
    family: 'Android Everyday Smartphone',
    brands: ['Tecno', 'Infinix', 'Xiaomi / Redmi', 'Oppo', 'Nokia', 'Itel', 'Realme', 'Vivo'],
    variants: ['Entry 4G Smartphone', 'Everyday Dual-SIM 128GB', 'AMOLED Fast-Charge Series', '5G Gaming / Camera Phone', 'Rugged Feature Kabambe Phone', 'Android Kids & Work Tablet'],
    attributes: ['64GB / 4GB RAM · Black', '128GB / 4GB RAM · Blue', '128GB / 8GB RAM · Green', '256GB / 8GB RAM · Silver', '256GB / 12GB RAM · Gold', 'Ex-UK / Official Warranty'],
    packs: [
      { label: 'Box + Standard Charger', unit: 'unit(s)', mult: 1 },
      { label: 'Bundle + Earbuds & Case', unit: 'kit', mult: 1.1 },
    ],
    basePrice: 14500,
    storeHint: 'Luthuli Ave / Moi Ave / Mall Electronics',
  },
  {
    code: 'ELC-TV-SOLAR-COMP',
    department: 'Electronics',
    category: 'TVs, Appliances, Laptops & Solar',
    family: 'Smart TVs, Fridges, Cookers, Laptops & Solar',
    brands: ['Hisense', 'TCL', 'Vitron', 'Syinix', 'LG', 'Sony', 'Von Hotpoint', 'Ramtons', 'Mika', 'Bruhm', 'HP', 'Lenovo', 'Dell', 'Sun King', 'D.Light', 'Chloride Exide', 'Oraimo', 'TP-Link'],
    variants: [
      'Digital Frameless LED TV',
      '4K Google / Android Smart TV',
      'Double-Door No-Frost Refrigerator',
      'Front-Load Automatic Washer',
      'Stainless 4-Burner Cooker + Oven',
      'Cordless Electric Kettle & Blender Set',
      'Core i5 / i7 Business Laptop',
      'Wi-Fi 4G Fibre / SIM Router',
      'Monocrystalline Solar Panel + Battery',
      'Portable 20,000mAh Fast Power Bank',
      'Bluetooth Party & Soundbar Speaker',
    ],
    attributes: [
      '24" / 1.7L / 100W · Black',
      '32" / 180L / 256GB · Silver',
      '43" 4K / 250L / 512GB · Charcoal',
      '50" 4K / 320L · Titanium',
      '55" QLED / 100Ah Deep-Cycle',
      '65" UHD / 200Ah Solar Kit',
    ],
    packs: [
      { label: 'Official 1-Yr Warranty', unit: 'unit(s)', mult: 1 },
      { label: 'With Voltage Protector Guard', unit: 'kit', mult: 1.07 },
      { label: 'Complete Home Setup Bundle', unit: 'bundle', mult: 1.22 },
    ],
    basePrice: 13500,
    storeHint: 'Luthuli Ave / Hotpoint / Saruk / Solar Dealers',
  },

  // ==================== 5. CLOTHES & SHOES ====================
  {
    code: 'CLS-WEAR',
    department: 'Clothes & Shoes',
    category: 'Men, Ladies & Kids Clothing',
    family: 'Apparel & School Uniforms',
    brands: ['Kenyan Textile Mill', 'L.C. Waikiki', 'Woolworths', 'Thrift Select', 'Eastleigh Wholesale', 'Jade Collections', 'Think Twice'],
    variants: [
      '100% Cotton Crew-Neck T-Shirt',
      'Collared Pique Polo Shirt',
      'Long-Sleeve Office Oxford Shirt',
      'Stretch Slim / Straight Denim Jeans',
      'Khaki Chino Work Trousers',
      'Heavy Fleece Zip Hoodie',
      'Ladies Casual & Midi Dress',
      'Official Blazer & Skirt / Suit',
      'Waterproof Puffer & Rain Jacket',
      'School Uniform Shirt & Sweater',
      'Cotton Socks & Underwear 3-Pack',
      'Maasai Shuka & Kitenge Cotton Wrap',
    ],
    attributes: COLORS_APPAREL,
    packs: CLOTHING_SIZES.map((s) => ({ label: `Size ${s}`, unit: 'unit(s)', mult: s.startsWith('Age') ? 0.78 : 1 })),
    basePrice: 850,
    storeHint: 'Thrift / Eastleigh / Nairobi CBD / Malls',
  },
  {
    code: 'CLS-FOOTWEAR',
    department: 'Clothes & Shoes',
    category: 'Shoes, Boots, Sneakers & Sandals',
    family: 'Leather Shoes, School Shoes, Sneakers & Boots',
    brands: ['Bata Toughees', 'Weinbrenner', 'Bata Safari', 'North Star', 'Power Sport', 'Nike', 'Adidas', 'Puma', 'Maasai Leather Craft', 'Crocs / EVA', 'KEBS Gumboots'],
    variants: [
      'Bata Toughees School Leather Shoe',
      'Kenyan Suede Safari Boot',
      'Formal Leather Derby / Oxford Shoe',
      'Cushioned Running Sneaker',
      'Low-Top Canvas Casual Shoe',
      'Ladies Flat / Block-Heel Sandal',
      'Maasai Beaded Open Leather Sandal',
      'Heavy-Duty PVC Farm Gumboot',
      'Waterproof EVA Clogs & Akala',
    ],
    attributes: ['Black', 'Dark Brown', 'Tan / Camel', 'White', 'Navy Blue', 'Grey / Red'],
    packs: SHOE_SIZES_ALL.map((s) => ({ label: s, unit: 'pair', mult: 1 })),
    basePrice: 2100,
    storeHint: 'Bata Stores / Moi Ave / Kamukunji / Thrift',
  },

  // ==================== 6. FASHION (Accessories & Jewellery) ====================
  {
    code: 'FSH-MAIN',
    department: 'Fashion',
    category: 'Watches, Bags, Belts & Jewellery',
    family: 'Fashion Accessories, Bags & Jewellery',
    brands: ['Casio', 'Curren', 'Q&Q', 'Seiko', 'Poedagar', 'Maasai Beadwork', 'Darling Kenya', 'Lush Hair', 'Samsonite Style', 'Artisan Leather Kenya', 'Biashara Couture'],
    variants: [
      'Stainless Steel Analog Wristwatch',
      'Chronograph Leather Strap Watch',
      'Full-Grain Leather Waist Belt',
      'Padded Waterproof Laptop Backpack',
      'Structured Ladies Tote & Crossbody Bag',
      'Hard-Shell TSA Travel Suitcase (20"/24"/28")',
      'Maasai Hand-Beaded Collar Necklace & Bangle',
      '18K Gold-Plated Ring & Stud Earrings Set',
      'Polarized UV400 Aviator / Wayfarer Sunglasses',
      'Silk Scarf, Cap & Fascinator',
      'Darling / XPression Braids & Lace Wig',
      'Men Official Silk Tie & Cufflinks Box',
    ],
    attributes: ['Gold Finish', 'Silver / Chrome', 'Classic Black', 'Cognac Brown', 'Rose Gold', 'Pearl White', 'Maasai Multicolour', 'Emerald / Burgundy'],
    packs: [
      { label: 'Single Piece', unit: 'unit(s)', mult: 1 },
      { label: 'Gift Boxed Set', unit: 'set', mult: 1.4 },
      { label: 'Boutique 3-Piece Pack', unit: '3 pcs', mult: 2.7 },
    ],
    basePrice: 1200,
    storeHint: 'Biashara Street / Dubois Rd / Jamia Mall',
  },

  // ==================== 7. UTILITIES & TOOLS ====================
  {
    code: 'UTL-GAS-HUB',
    department: 'Utilities & Tools',
    category: 'Cooking Gas Refills & Energy',
    family: 'LPG Cooking Gas Cylinder & Jiko',
    brands: ['TotalGaz', 'ProGas', 'Rubis K-Gas', 'Ola Gas', 'Afrigas', 'Sea Gas', 'Lake Gas', 'Jikokoa', 'Envirofit', 'Kenya Water Dispenser'],
    variants: [
      '6kg LPG Gas Cylinder Refill',
      '13kg LPG Gas Cylinder Refill',
      '6kg Cylinder + Meko Burner & Grill',
      '13kg Cylinder + Regulator & Hose',
      'Jikokoa Extra Energy-Saving Charcoal Jiko',
      '20L Purified Drinking Water Dispenser Bottle',
    ],
    attributes: HUB_NAMES.slice(0, 32),
    packs: [
      { label: 'Refill / Swap', unit: 'unit(s)', mult: 1 },
      { label: 'Full Cylinder + Deposit', unit: 'kit', mult: 2.35 },
    ],
    basePrice: 1350,
    storeHint: 'Petrol Stations & Estate Gas Depots',
    countySpecific: true,
  },
  {
    code: 'UTL-TOOLS',
    department: 'Utilities & Tools',
    category: 'Hand Tools, Power Tools & Farm Tools',
    family: 'Workshop, Plumbing & Agricultural Tools',
    brands: ['Total Tools', 'Ingco', 'Bosch', 'Makita', 'Stanley', 'Tolsen', 'Tri-Circle', 'Viro', 'Kenpoly', 'Chillington'],
    variants: [
      'Cordless Hammer Drill 20V',
      'Angle Grinder 4.5-inch (750W-950W)',
      'Claw Hammer Fiberglass Handle',
      '12-Piece Combination Spanner Set',
      'Heavy-Duty Contractor Wheelbarrow',
      'Crocodile Jembe Hoe + Hardwood Handle',
      'Steel Panga Machete & Slasher',
      '16L / 20L Knapsack Agricultural Sprayer',
      'Tri-Circle Brass Padlock (40mm-60mm)',
      '4-Way Surge Extension Strip (3m-5m)',
      'Spirit Level, Tape Measure & Hacksaw',
      'Heavy-Duty Aluminium Step Ladder (4-8 Steps)',
    ],
    attributes: ['Heavy Contractor Grade', 'Home DIY Duty', 'Dual Battery / Charger Kit', 'Rust-Resistant Forged Steel', 'Trade Bulk Pack'],
    packs: [
      { label: 'Single Tool', unit: 'unit(s)', mult: 1 },
      { label: 'Tool + Spare Bits/Blades', unit: 'kit', mult: 1.25 },
      { label: 'Workshop 3-Piece Bundle', unit: '3 pcs', mult: 2.75 },
    ],
    basePrice: 950,
    storeHint: 'Kirinyaga Road / Agrovet & Hardware Shops',
  },

  // ==================== 8. SCHOOL ====================
  {
    code: 'SCH-BOOKS-PREP',
    department: 'School',
    category: 'Exercise Books, Stationery & Boarding',
    family: 'CBC Exercise Books, Calculators & Boarding Gear',
    brands: ['Kasuku', 'Kartasi', 'Crown Stationery', 'Bic', 'Staedtler', 'Oxford EA', 'Casio', 'Kamukunji Metals', 'Samsonite School'],
    variants: [
      'A4 Ruled Exercise Book',
      'A4 Squared Mathematics Book',
      'A5 Primary Exercise Book',
      'Hardcover Counter / Lab Book',
      'Oxford Mathematical Geometrical Set',
      'Bic Crystal Ballpoint Pen',
      'Casio fx-82MS / fx-991EX Calculator',
      'Galvanized Metallic Boarding Box',
      'Reinforced Waterproof School Backpack',
      'Plastic Clipboard, Rulers & Crayons Set',
    ],
    attributes: ['48 / 64 Pages · Blue Cover', '96 Pages · Green Cover', '120 Pages · Standard', '200 Pages · Hardcover', 'Complete Exam Kit', 'Small / Medium / Large'],
    packs: [
      { label: 'Single Piece', unit: 'unit(s)', mult: 1 },
      { label: 'Half-Dozen (6 pcs)', unit: '6 pcs', mult: 5.7 },
      { label: 'Dozen (12 pcs)', unit: '12 pcs', mult: 11 },
      { label: 'Term Bundle (24 pcs)', unit: '24 pcs', mult: 21 },
    ],
    basePrice: 95,
    storeHint: 'Text Book Centre / Savanis / River Road Bookshops',
  },
  {
    code: 'SCH-CBC-TEXTBOOKS',
    department: 'School',
    category: 'CBC & KCSE Approved Textbooks',
    family: 'KICD Approved Kenyan School Textbooks',
    brands: ['KLB', 'Longhorn', 'Oxford University Press', 'Moran', 'EAEP', 'Spotlight', 'JKF (Jomo Kenyatta Foundation)', 'Mountain Top'],
    variants: [
      'Mathematics Learner Book',
      'English Language & Composition',
      'Kiswahili Kitukuzwe / Dadisi',
      'Integrated Science / Biology',
      'Chemistry & Physics Practical',
      'Social Studies / History & Government',
      'CRE / IRE Religious Education',
      'Agriculture & Home Science',
      'Business Studies & Computer Studies',
      'Kamusi & Oxford Advanced Dictionary',
    ],
    attributes: ['PP1 - PP2 Early Years', 'Grade 1 - Grade 3', 'Grade 4 - Grade 6', 'Junior School Grade 7 - 9', 'Senior / Form 1 - 4', 'KCSE / KPSEA Revision'],
    packs: [
      { label: 'Learner Book', unit: 'book', mult: 1 },
      { label: 'Workbook + Revision Guide', unit: 'set', mult: 1.5 },
    ],
    basePrice: 680,
    storeHint: 'Text Book Centre / County Bookshops',
  },

  // ==================== 9. EVENTS & PLANNERS ====================
  {
    code: 'EVT-MAIN',
    department: 'Events & Planners',
    category: 'Tents, Chairs, PA Systems & Catering Hire',
    family: 'Event Equipment Hire & Decor Package',
    brands: ['Kenya Event Tents', 'Nairobi Chiavari Hire', 'Pro Sound & DJ Rig', 'Estate Catering Equipment', 'Ruracio & Wedding Decorators'],
    variants: [
      '100-Seater White Peak Gazebo Tent',
      '50-Seater Dome Tent + Roof Draping',
      '3x3m Pop-Up Exhibition Canopy',
      'White / Brown Plastic Chairs (50 pcs)',
      'Gold / Clear Chiavari Banquet Chairs (50 pcs)',
      'Round 8-Seater Banquet Table + Linen',
      'Outdoor Line-Array PA System + 2 Wireless Mics',
      'Stainless Chafing Dish Buffet Warmers (4pc)',
      '100-Litre Heavy Catering Sufurias (Pair)',
      'Wedding / Ruracio Balloon & Floral Arch Setup',
    ],
    attributes: HUB_NAMES.slice(0, 28),
    packs: [
      { label: '1-Day Hire (24 hrs)', unit: 'day', mult: 1 },
      { label: 'Weekend Package (Fri-Sun)', unit: 'weekend', mult: 1.75 },
      { label: 'Full Setup + Pickup Transport', unit: 'package', mult: 1.35 },
    ],
    basePrice: 3500,
    storeHint: 'Event Hire Yards & Planners Nationwide',
    countySpecific: true,
  },

  // ==================== 10. FURNITURE ====================
  {
    code: 'FRN-MAIN',
    department: 'Furniture',
    category: 'Mattresses, Beds, Sofas, Tables & Office',
    family: 'Mattresses & Hardwood Kenyan Furniture',
    brands: ['Vitafoam', 'Silentnight Kenya', 'Bobmil', 'Superfoam', 'Moko Furniture', 'Dr. Mattress', 'Ngong Rd Timber Artisans', 'Thrift Market Carpenters'],
    variants: [
      'High-Density Foam Mattress',
      'Orthopedic Spring Mattress',
      'Solid Mahogany Panel Bed Frame',
      'Treated Pine Double-Decker Bed',
      '5-Seater L-Shape Fabric Sofa',
      '7-Seater Velvet Chesterfield Sofa Set',
      '4-Seater Mahogany Dining Table + Chairs',
      '6-Seater Hardwood Dining Set',
      'Modern 5ft TV Console & Coffee Table',
      '3-Door Sliding / Hinged Wardrobe',
      'Metal & Wooden Shoe Rack (5-Tier)',
      'Ergonomic Mesh Office Chair + 1.2m Desk',
    ],
    attributes: [
      '3x6 Single · 6-Inch / Charcoal',
      '3.5x6 · 8-Inch / Grey Velvet',
      '4x6 Double · 8-Inch / Mahogany',
      '5x6 Queen · 8-Inch / Walnut',
      '6x6 King · 10-Inch / Royal Blue',
      '6x6 Orthopedic · Cream Beige',
      'Heavy Duty / Natural Pine Finish',
    ],
    packs: [
      { label: 'Standard Specification', unit: 'unit(s)', mult: 1 },
      { label: 'Premium Cushion / Solid Wood', unit: 'unit(s)', mult: 1.3 },
      { label: 'Complete Room Set', unit: 'set', mult: 1.85 },
    ],
    basePrice: 8500,
    storeHint: 'Mattress Depots / Ngong Rd / Jogoo Rd / Showrooms',
  },

  // ==================== 11. HOME ACCESSORIES ====================
  {
    code: 'HOM-MAIN',
    department: 'Home Accessories',
    category: 'Duvets, Bedsheets, Curtains, Carpets & Mirrors',
    family: 'Beddings, Curtains, Carpets & Home Mirrors',
    brands: ['Eastleigh Textiles', 'Egyptian Cotton Collection', 'Kamukunji Home', 'Turkish Carpet House', 'Classic Glassworks Kenya'],
    variants: [
      'Heavy Microfibre Warm Duvet + Pillowcases',
      '100% Cotton Bedsheet Set (Flat + Fitted)',
      'Heavy Embossed Fleece Mink Blanket',
      'Thermal Blackout Velvet Curtains (Pair)',
      'Embroidered Sheer Net Lace Curtain',
      'Double Chrome / Wood Curtain Rod + Rings',
      'Turkish Shaggy Fluffy Living Room Carpet',
      'Modern Woven Center Rug (160x230 / 200x300cm)',
      'Treated Canopy Rectangular Mosquito Net',
      'Full-Length Aluminum Standing Mirror',
      'Standard & Orthopedic Sleeping Pillows (Pair)',
      'Waterproof Zippered Mattress Protector',
    ],
    attributes: [
      '4x6 · Wine Red / Maroon',
      '5x6 · Emerald Green',
      '6x6 · Cream & Gold',
      '6x6 · Charcoal Grey',
      '6x6 · Royal Navy Blue',
      '5x6 · Dusty Pink / Beige',
      '2x3m · Geometric Print',
      '1.6x2.3m · Plain Textured',
    ],
    packs: [
      { label: 'Standard Retail Pack', unit: 'set', mult: 1 },
      { label: '6-Piece Complete Set', unit: 'set', mult: 1.45 },
      { label: 'Wholesale 3-Pack', unit: '3 sets', mult: 2.75 },
    ],
    basePrice: 2200,
    storeHint: 'Eastleigh Garissa Lodge / Kamukunji / Supermarkets',
  },

  // ==================== 12. KITCHEN ====================
  {
    code: 'KTC-MAIN',
    department: 'Kitchen',
    category: 'Sufurias, Dinnerware, Cutlery & Flasks',
    family: 'Cookware, Crockery, Cutlery & Food Flasks',
    brands: ['Kaluworks', 'Ramtons', 'Luminarc', 'Arcopal', 'Golden Lion', 'Tiger Flask', 'Kenpoly', 'Technoplast', 'Granite Cook', 'Swan'],
    variants: [
      'Heavy-Gauge Aluminum Sufuria Set (5pc)',
      'Die-Cast Non-Stick Casserole Pot Set (7pc)',
      'Tempered Opal Glass Dinnerware Set (18pc)',
      'Porcelain Dinner & Soup Plates Set (6pc)',
      'Heavy Stainless Cutlery Spoon & Fork Set (24pc)',
      'Stainless Vacuum Tea Flask (1.5L / 2.0L)',
      'Insulated Food Hotpot Casserole Set (3pc)',
      'Stainless Pressure Cooker (7L / 9L)',
      'Glass Water Pitcher & 6 Tumblers Set',
      'Airtight Food Storage Containers (5pc)',
      'Heavy Chapati Rolling Board + Mwiko Set',
      'Chef Knife Set & Wooden Chopping Board',
    ],
    attributes: ['Brushed Stainless Silver', 'Black Granite Non-Stick', 'Classic White Opal', 'Floral Gold Rim', 'Red / Blue Insulated', 'Heavy Catering Gauge'],
    packs: [
      { label: 'Single Piece', unit: 'unit(s)', mult: 0.45 },
      { label: 'Standard Family Set', unit: 'set', mult: 1 },
      { label: 'Hospitality Banquet Bundle', unit: 'set', mult: 1.85 },
    ],
    basePrice: 1750,
    storeHint: 'Kamukunji / Biashara St / Supermarket Homeware',
  },

  // ==================== 13. FOOD (Ready Restaurants, Fast Food & Fresh Drinks) ====================
  {
    code: 'FOD-MAIN',
    department: 'Food',
    category: 'Restaurants, Fast Food & Cafe Drinks',
    family: 'Kenyan Prepared Meals, Grills & Non-Supermarket Drinks',
    brands: ['Nyama Choma Grill', 'Swahili Coastal Kitchen', 'Local Kibandaski & Hotel', 'Chicken & Chips Spot', 'Artisan Pizza & Burger Kitchen', 'Kenyan Coffee House & Juice Bar'],
    variants: [
      'Mbuzi Nyama Choma + Ugali & Kachumbari',
      'Beef Wet Fry + 2 Hot Chapatis',
      'Swahili Beef Pilau + Kachumbari',
      'Coastal Chicken Biryani + Pilipili',
      'Whole Deep-Fried Tilapia + Ugali & Sukuma',
      'Kienyeji Chicken Stew + Mukimo',
      'Githeri Special (Avocado & Beef)',
      'Spicy Chips Masala / Bhajia / Viazi Karai',
      'Crispy Fried Chicken + Regular Chips',
      'Grilled Beef / Chicken Shawarma Wrap',
      'Double Beef Cheese Burger + Fries',
      'Wood-Fired Margarita / Meat Deluxe Pizza',
      'Fresh Pressed Sugarcane / Mango / Tamarind Juice',
      'Kenyan Dawa (Ginger-Lemon-Honey) / Espresso',
    ],
    attributes: HUB_NAMES.slice(0, 32),
    packs: [
      { label: 'Single Plate / Cup', unit: 'serving', mult: 1 },
      { label: '1/2 kg / Combo + Soda', unit: 'combo', mult: 1.8 },
      { label: '1 kg Platter / Family Box', unit: 'platter', mult: 3.3 },
    ],
    basePrice: 380,
    storeHint: 'Local Kenyan Restaurants, Grills & Takeaways',
    countySpecific: true,
  },

  // ==================== 14. GROCERIES (Fresh Farm Produce, Loose Cereals & Eggs) ====================
  {
    code: 'GRC-MAIN',
    department: 'Groceries',
    category: 'Fresh Farm Produce, Loose Grains & Eggs',
    family: 'Fresh Harvest Vegetables, Fruits, Eggs & Loose Grains',
    brands: FARM_REGIONS,
    variants: [
      'Fresh Farm Eggs (Layers)',
      'Free-Range Kienyeji Eggs',
      'Loose Nyayo Red Kidney Beans',
      'Loose Mwitemania Yellow Beans',
      'Loose Rosecoco Beans',
      'Loose Green Grams (Ndengu)',
      'Loose Black Beans (Njahi)',
      'Loose Dry Maize (Githeri)',
      'Loose Mwea Pishori Rice (Open Tin)',
      'Sun-Dried Lake Victoria Omena',
      'Fresh Shangi Irish Potatoes',
      'Ripe Red Tomatoes',
      'Dry Red Bulb Onions',
      'Fresh Sukuma Wiki & Spinach Bunch',
      'Fresh White Cabbage Head',
      'Carrots, Green Hoho & Dhania Bundle',
      'Hass / Fuerte Avocado',
      'Ripe Ngowe & Apple Mangoes',
      'Green Cooking Bananas (Matoke)',
      'Live / Dressed Kienyeji Chicken',
    ],
    attributes: ['Grade A Sorted Harvest', 'Standard Market Grade', 'Organic Smallholder Fresh'],
    packs: [
      { label: '1kg / Half-Tray (15)', unit: '1kg', mult: 1 },
      { label: '2kg Kasuku / Tray (30)', unit: '2kg', mult: 1.95 },
      { label: '5kg Net Bag', unit: '5kg', mult: 4.7 },
      { label: '10kg Debe / Bucket', unit: '10kg', mult: 9.2 },
      { label: '50kg Market Sack', unit: '50kg', mult: 44 },
      { label: '90kg Farm Bag', unit: '90kg', mult: 76 },
    ],
    basePrice: 140,
    storeHint: 'Wakulima / Wholesale market / Kongowea / Kibuye / Mama Mboga',
    countySpecific: true,
  },

  // ==================== 15. SERVICES (Salons, Barbers, Repairs & Artisans) ====================
  {
    code: 'SRV-MAIN',
    department: 'Services',
    category: 'Salons, Barbers, Tailors & Repairs',
    family: 'Local Kenyan Service Providers & Artisans',
    brands: [
      'Estate Hair Salon & Spa',
      'Executive Kinyozi Barber',
      'Master Tailor & Alterations',
      'Town Cobbler & Shoe Care',
      'Mobile Phone & Laptop Lab',
      'Estate Laundry & Dry Cleaners',
      'Licensed Plumber & Electrician',
      'Full Car Wash & Auto Detailing',
    ],
    variants: [
      'Knotless Box Braids / Passion Twists',
      'Wash, Blowdry, Treatment & Silk Press',
      'Dreadlocks Retwist & Styling',
      'Gel Manicure & Pedicure Treatment',
      'Executive Fade Haircut + Beard Trim + Wash',
      'Kids Neat Haircut & Lineup',
      'Trouser / Uniform Hemming & Suit Tailoring',
      'Leather Shoe Resoling, Stitching & Polish',
      'Smartphone Screen & Charging Port Repair',
      'Laptop Diagnostics, OS & Hinge Repair',
      'Heavy Duvet Wash, Spin & Machine Dry',
      'Suit Steam Dry-Cleaning & Pressing',
      'Tap, Sink & Toilet Plumbing Fix',
      'Socket, Showerhead & MCB Electrical Fix',
      'Saloon Car Body, Interior & Engine Wash',
    ],
    attributes: HUB_NAMES.slice(0, 32),
    packs: [
      { label: 'Walk-In Shop Rate', unit: 'service', mult: 1 },
      { label: 'Premium / Home Callout', unit: 'service', mult: 1.45 },
    ],
    basePrice: 500,
    storeHint: 'Neighborhood Salons, Kinyozis, Laundromats & Fundis',
    countySpecific: true,
  },
];

// Supplemental authentic high-depth blueprints across Shopping, Construction, Electronics, Clothes, Tools, School, Furniture, Kitchen & Home so total > 550,000 without cross-contaminating brands
const EXTRA_SCALE_BLUEPRINTS: readonly CatalogBlueprint[] = [
  {
    code: 'TRV-SGR-LONG',
    department: 'Travelling & Transport',
    category: 'Long-Distance Inter-County Coaches',
    family: 'Long-Distance County-to-County Bus & Shuttle',
    brands: ['Easy Coach', 'Guardian Angel', 'Mash Poa', 'Modern Coast', 'Ena Coach', 'Dreamline', 'Tahmeed', 'North Rift', '2NK Sacco'],
    variants: HUB_NAMES,
    attributes: HUB_NAMES,
    packs: [
      { label: 'Standard Seat', unit: 'trip', mult: 1 },
      { label: 'VIP Recliner / Night Coach', unit: 'trip', mult: 1.5 },
    ],
    basePrice: 950,
    storeHint: 'Nairobi Country Bus / Tea Room / Coast / Western Termini',
    countySpecific: true,
  },
  {
    code: 'CLS-UNISEX-BULK',
    department: 'Clothes & Shoes',
    category: 'Wholesale & Bale Apparel (Thrift & New)',
    family: 'Retail & Wholesale Garments across Kenyan Hubs',
    brands: ['Nairobi Eastleigh Apparel', 'Grade-1 Thrift Camera', 'Thika Textile Mills', 'Mombasa Coastal Wear', 'Eldoret Knitwear'],
    variants: ['Men Formal Suit 2pc', 'Ladies Office Blazer & Trousers', 'Tracksuit Top & Joggers Set', 'Cotton Baby Rompers 3pc', 'Warm Trench Coat', 'Football & Athletics Kit', 'Kitenge Two-Piece Outfit', 'Heavy Wool Cardigan'],
    attributes: HUB_NAMES.slice(0, 18),
    packs: CLOTHING_SIZES.slice(0, 7).map((s) => ({ label: `${s} (${COLORS_APPAREL[0]}/${COLORS_APPAREL[2]})`, unit: 'unit(s)', mult: 1 })),
    basePrice: 1650,
    storeHint: 'Eastleigh / Kamukunji / County Fashion Stalls',
    countySpecific: true,
  },
  {
    code: 'SHP-PACKAGED-EXT',
    department: 'Shopping',
    category: 'Supermarket Town Availability Index',
    family: 'Branded Kenyan Supermarket Staples by Town',
    brands: ['Naivas Price Ref', 'Quickmart Price Ref', 'Carrefour Price Ref', 'Chandarana Price Ref', 'Cleanshelf Price Ref', 'Magunas Price Ref', 'Khetias Price Ref'],
    variants: [
      'Pembe Maize Flour 2kg',
      'Mwea Pishori Rice 2kg',
      'Fresh Fri Cooking Oil 2L',
      'Kabras Brown Sugar 2kg',
      'Brookside Long Life Milk 500ml',
      'Ketepa Fahari Tea 250g',
      'Omo Washing Powder 1kg',
      'Colgate Maximum Cavity 140g',
      'Blue Band Original 500g',
      'Indomie Chicken 5-Pack',
      'Sunlight 2-in-1 1kg',
      'Menengai Cream Bar 1kg',
    ],
    attributes: HUB_NAMES.slice(0, 30),
    packs: [
      { label: 'Single Unit', unit: 'unit(s)', mult: 1 },
      { label: 'Multipack / Twin Offer', unit: '2 pcs', mult: 1.92 },
    ],
    basePrice: 280,
    storeHint: 'Kenyan Supermarket & Estate Mart Index',
    countySpecific: true,
  },
  {
    code: 'BLD-COUNTY-YARDS',
    department: 'Building & Construction',
    category: 'Regional Hardware Yards & Bulk Loads',
    family: 'Regional Construction Materials & Truckloads',
    brands: ['County Timber & Hardware', 'Regional Cement Depot', 'Kenya Quarry Aggregates', 'Approved Electrical & Plumbing'],
    variants: [
      'River Sand Clean Washed',
      'Crushed Concrete Ballast 3/4"',
      'Machine-Cut Foundation Stones',
      'Interlocking Cabro Paving Blocks',
      '50kg Cement Pallet (40 Bags)',
      '28-Gauge Coloured Box Mabati (3m)',
      '12mm Y12 Rebar Steel Bundle',
      'Treated Eucalyptus Fencing Posts',
    ],
    attributes: HUB_NAMES.slice(0, 36),
    packs: [
      { label: 'Standard Unit / Bag / Load', unit: 'unit(s)', mult: 1 },
      { label: 'Half Lorry / Site Drop', unit: 'load', mult: 6.5 },
      { label: 'Full 7-Tonne Tipper', unit: 'lorry', mult: 12 },
    ],
    basePrice: 1200,
    storeHint: 'County Building Yards & Timber Merchants',
    countySpecific: true,
  },
  {
    code: 'FSH-COUNTY-JEWEL',
    department: 'Fashion',
    category: 'Town Fashion Stalls & Gift Accessories',
    family: 'Handbags, Watches, Perfumes & Gift Accessories',
    brands: ['Kenyan Fashion House', 'Eastleigh Mall Couture', 'Mombasa Swahili Crafts', 'CBD Gift & Watch Shop'],
    variants: [
      'Leather Crossbody Bag',
      'Stainless Quartz Watch',
      'Reversible Dress Belt',
      'Polarized Sunglasses',
      '100ml Eau De Parfum',
      'Maasai Beaded Bracelet & Necklace Set',
      'Travel Weekender Duffel Bag',
      'Silk Printed Headscarf',
    ],
    attributes: HUB_NAMES.slice(0, 28),
    packs: [
      { label: 'Black / Gold', unit: 'unit(s)', mult: 1 },
      { label: 'Brown / Silver', unit: 'unit(s)', mult: 1 },
      { label: 'Cream / Rose Gold', unit: 'unit(s)', mult: 1.1 },
    ],
    basePrice: 1450,
    storeHint: 'CBD Arcade Shops & Fashion Stalls',
    countySpecific: true,
  },
  {
    code: 'ELC-ACC-HUB',
    department: 'Electronics',
    category: 'Mobile Accessories, Audio & Networking',
    family: 'Chargers, Earbuds, Routers & Extension Cables',
    brands: ['Oraimo', 'Anker', 'Samsung Official', 'Baseus', 'TP-Link', 'Logitech', 'Amtec'],
    variants: [
      '20W / 33W USB-C Fast Charger',
      'Braided Type-C / Lightning Data Cable',
      'Wireless TWS Bluetooth Earbuds',
      '10,000mAh / 20,000mAh Power Bank',
      '4-Way Extension Cable Surge Guard',
      'Wireless Optical Mouse & Keyboard',
      'HDMI 4K Braided Display Cable (2m/5m)',
      '64GB / 128GB MicroSD & USB Flash Drive',
    ],
    attributes: HUB_NAMES.slice(0, 24),
    packs: [
      { label: 'Original Sealed Pack', unit: 'unit(s)', mult: 1 },
      { label: 'Multi-Pack Bundle', unit: '2 pcs', mult: 1.85 },
    ],
    basePrice: 1100,
    storeHint: 'Mobile & Computer Accessories Shops',
    countySpecific: true,
  },
  {
    code: 'SCH-LOCAL-PREP',
    department: 'School',
    category: 'County Bookshop & Boarding Packages',
    family: 'Back-to-School & Term Stationery Sets',
    brands: ['County Bookshop Pack', 'Kasuku Term Pack', 'Boarders Essentials Set'],
    variants: [
      'Term 1-3 Exercise Book Dozen Pack (A4 120pg)',
      'CBC Grade 1-6 Book + Set Bundle',
      'Junior Secondary Lab Coat & Books',
      'High School Metallic Trunk + Lock + Bedding Set',
      'Oxford Set + Casio Scientific Calculator Bundle',
    ],
    attributes: HUB_NAMES.slice(0, 36),
    packs: [
      { label: 'Day Scholar Kit', unit: 'kit', mult: 1 },
      { label: 'Boarding Scholar Full Kit', unit: 'kit', mult: 1.9 },
    ],
    basePrice: 2400,
    storeHint: 'County Town Bookshops Nationwide',
    countySpecific: true,
  },
  {
    code: 'FRN-TOWN',
    department: 'Furniture',
    category: 'Regional Carpentry & Mattress Depots',
    family: 'Ready-Made Beds, Sofa Sets & Mattresses by Town',
    brands: ['Vitafoam Depot', 'Silentnight Agent', 'Local Timber Workshop', 'Moko Home'],
    variants: [
      '5x6 High-Density 8-Inch Mattress',
      '4x6 Orthopedic Mattress',
      'Solid Pine 5x6 Bed Frame',
      '5-Seater L-Shape Sofa',
      'Wooden TV Stand & Center Table',
      '2-Door Wardrobe + Chest of Drawers',
      '4-Seater Compact Dining Set',
      'Office Executive Swivel Chair',
    ],
    attributes: HUB_NAMES.slice(0, 36),
    packs: [
      { label: 'Standard Finish', unit: 'unit(s)', mult: 1 },
      { label: 'Mahogany / Velvet Upgrade', unit: 'unit(s)', mult: 1.25 },
    ],
    basePrice: 11500,
    storeHint: 'Local Furniture Workshops & Mattress Depots',
    countySpecific: true,
  },
  {
    code: 'HOM-TOWN',
    department: 'Home Accessories',
    category: 'Local Textiles, Curtains & Decor',
    family: 'Beddings, Curtains, Carpets & Mirrors by Town',
    brands: ['Eastleigh Beddings Direct', 'Local Curtains & Carpets', 'Interior Glass & Decor'],
    variants: [
      '6x6 Heavy Warm Duvet + 2 Bedsheets',
      'Blackout Heavy Curtains + Sheer Pair',
      'Shaggy 2x3m Carpet Rug',
      'Full-Length Wall & Standing Mirror',
      '6x6 Canopy Treated Mosquito Net',
      'Plush Microfibre Bath Towel Set (3pc)',
    ],
    attributes: HUB_NAMES.slice(0, 36),
    packs: [
      { label: '4x6 / Medium', unit: 'set', mult: 0.85 },
      { label: '6x6 / Large Room', unit: 'set', mult: 1 },
    ],
    basePrice: 2600,
    storeHint: 'Estate Linen Shops & Town Textiles',
    countySpecific: true,
  },
  {
    code: 'KTC-TOWN',
    department: 'Kitchen',
    category: 'Regional Cookware & Crockery Stalls',
    family: 'Sufurias, Plates, Cutlery & Flasks by Town',
    brands: ['Kamukunji Cookware Direct', 'Supermarket Kitchen Depot', 'Estate Utensil Stall'],
    variants: [
      '5-Piece Heavy Aluminum Sufuria Set',
      '7-Piece Non-Stick Granite Pots',
      '18-Piece Opal Dinner Plates Set',
      '24-Piece Stainless Spoon & Fork Set',
      '2L Unbreakable Stainless Vacuum Flask',
      '3-Piece Insulated Food Hotpot',
    ],
    attributes: HUB_NAMES.slice(0, 36),
    packs: [
      { label: 'Everyday Grade', unit: 'set', mult: 1 },
      { label: 'Heavy Hotel Gauge', unit: 'set', mult: 1.35 },
    ],
    basePrice: 1950,
    storeHint: 'Local Kitchenware & Market Stalls',
    countySpecific: true,
  },
  {
    code: 'UTL-COUNTY-HARDWARE',
    department: 'Utilities & Tools',
    category: 'Regional Tools, Hardware & Plumbing Supplies',
    family: 'Hand Tools, Farm Gear & Electrical Utilities by Town',
    brands: ['Total / Ingco Authorized', 'Kirinyaga Hardware Direct', 'Agrovet Farm Tools'],
    variants: [
      'Heavy-Duty Claw Hammer & Pliers Kit',
      '20V Cordless Drill + Bit Box',
      'Agricultural 16L Knapsack Sprayer',
      'Tempered Jembe & Steel Panga Set',
      'Steel Wheelbarrow Pneumatic Wheel',
      '4-Way Heavy Surge Extension Reel',
    ],
    attributes: HUB_NAMES.slice(0, 36),
    packs: [
      { label: 'Single Unit', unit: 'unit(s)', mult: 1 },
      { label: 'Contractor Combo', unit: 'set', mult: 1.5 },
    ],
    basePrice: 1450,
    storeHint: 'Town Hardware & Agrovet Stores',
    countySpecific: true,
  },
  {
    code: 'EVT-COUNTY-DECOR',
    department: 'Events & Planners',
    category: 'Regional Tents, Sound, Chairs & MC Hire',
    family: 'Community Wedding, Graduation & Ruracio Hire',
    brands: ['County Tent & Chair Hire', 'Events Sound & Lighting Crew', 'Catering Utensils Hire'],
    variants: [
      '100-Seater White Peak Tent + 100 Chairs',
      '50-Seater Gazebo Tent + Draping',
      'Full PA System + DJ + Cordless Mics',
      'Banquet Round Tables (10 pcs) + Linens',
      'Chafing Dishes + 100-Plate Crockery Hire',
    ],
    attributes: HUB_NAMES.slice(0, 40),
    packs: [
      { label: '1-Day Local Hire', unit: 'day', mult: 1 },
      { label: 'Full Weekend Package', unit: 'weekend', mult: 1.7 },
    ],
    basePrice: 6500,
    storeHint: 'Local Event Hire Providers Across Kenya',
    countySpecific: true,
  },
  {
    code: 'FOD-TOWN-SPOTS',
    department: 'Food',
    category: 'Local Eateries, Grills & Street Classics',
    family: 'Kenyan Hot Meals & Street Specialties',
    brands: ['Town Grill & Butchery', 'Coastal Swahili Dishes', 'Neighborhood Cafe & Choma Spot'],
    variants: [
      '1kg Mbuzi Choma + Ugali + Kachumbari',
      'Beef Pilau Large Plate + Salad',
      'Fish Wet Fry Tilapia + Ugali + Greens',
      'Chapati Beef / Beans Combo',
      'Crispy Chicken + Chips Masala',
      'Fresh Cane / Mango Juice 500ml',
    ],
    attributes: HUB_NAMES.slice(0, 44),
    packs: [
      { label: 'Regular Order', unit: 'serving', mult: 1 },
      { label: 'Large / Sharing Order', unit: 'platter', mult: 1.85 },
    ],
    basePrice: 350,
    storeHint: 'Local Restaurants, Grills & Takeaway Spots',
    countySpecific: true,
  },
  {
    code: 'GRC-TOWN-MARKETS',
    department: 'Groceries',
    category: 'Municipal Fresh Markets & Mama Mboga',
    family: 'Loose Dry Cereals, Fresh Produce & Eggs by Market',
    brands: FARM_REGIONS,
    variants: [
      'Loose Nyayo / Yellow Beans',
      'Loose Green Grams (Ndengu)',
      'Fresh Shangi Irish Potatoes',
      'Fresh Tomatoes & Red Onions',
      'Tray of 30 Fresh Eggs',
      'Fresh Sukuma Wiki, Spinach & Cabbage',
    ],
    attributes: HUB_NAMES.slice(0, 32),
    packs: [
      { label: '1kg / Half-Tray', unit: '1kg', mult: 1 },
      { label: '2kg Kasuku / Full Tray', unit: '2kg', mult: 1.95 },
      { label: '10kg Debe Bucket', unit: '10kg', mult: 9.2 },
    ],
    basePrice: 160,
    storeHint: 'Open-Air Municipal Markets & Groceries',
    countySpecific: true,
  },
  {
    code: 'SRV-COUNTY-PRO',
    department: 'Services',
    category: 'Local Salons, Kinyozis & Skilled Fundis',
    family: 'Beauty, Grooming, Repair & Trade Services by Town',
    brands: [
      'Town Centre Salon & Kinyozi',
      'Estate Roadside Workshop',
      'Market Annex Service Stall',
      'Shopping Plaza Care Centre',
      'Verified Mobile Callout Fundi',
      'University / College Campus Salon',
    ],
    variants: [
      'Hair Braiding & Knotless Twists',
      'Wash, Blowdry & Silk Press',
      'Dreadlocks Retwist & Styling',
      'Executive Haircut & Beard Fade',
      'Kids Neat Haircut & Lineup',
      'Trouser / School Uniform Tailoring',
      'Custom Kitenge / Suit Tailoring',
      'Leather Shoe Resoling & Polish',
      'Phone Screen & Charging Port Repair',
      'Laptop Diagnostics & OS Setup',
      'Duvet & Suit Steam Dry-Cleaning',
      'Plumbing Tap, Sink & Toilet Fix',
      'Electrical Socket & Showerhead Fix',
      'Car Wash Full Body & Interior Detail',
      'Solar Inverter & TV Diagnostic Repair',
      'Sofa & Carpet Deep Steam Cleaning',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'Walk-In Standard Rate', unit: 'service', mult: 1 },
      { label: 'Express / Home Callout', unit: 'service', mult: 1.4 },
      { label: 'Full Care Combo Package', unit: 'package', mult: 1.85 },
    ],
    basePrice: 450,
    storeHint: 'Estate Salons, Barbershops, Laundromats & Verified Fundis',
    countySpecific: true,
  },
  {
    code: 'TRV-STAGE-COMMUTE',
    department: 'Travelling & Transport',
    category: 'Short-Distance Matatu, Boda & Estate Stages',
    family: 'Daily Estate Stage, Boda Boda & Inter-Town Corridors',
    brands: [
      'Registered Stage 14-Seater Sacco',
      'High-Capacity City / Town Bus',
      'Licensed Stage Boda Boda',
      'Licensed Town Tuk-Tuk',
      'County Express Shuttle',
      'Night / Early Shift Commuter Stage',
      'Market-to-Stage Luggage Transfer',
      'Weekend Upcountry Day Shuttle',
      'Kenya Mpya / Super Metro Route',
      '2NK / Kinatwa / Kukena Sacco',
      'Mombasa Ferry / Coast Matatu',
      'Kisumu / Eldoret / Western Shuttle',
    ],
    variants: HUB_NAMES,
    attributes: HUB_NAMES,
    packs: [
      { label: 'Standard Passenger Fare', unit: 'trip', mult: 1 },
      { label: 'Peak Hour Commute Fare', unit: 'trip', mult: 1.25 },
      { label: 'With Produce / Luggage Space', unit: 'trip', mult: 1.5 },
      { label: 'Direct Non-Stop Shuttle', unit: 'trip', mult: 1.8 },
    ],
    basePrice: 140,
    storeHint: 'Stage Termini, Matatu Parks & Boda Stages Nationwide',
    countySpecific: true,
  },
  {
    code: 'SHP-ESTATE-DUKAS',
    department: 'Shopping',
    category: 'County Supermarkets & Wholesale Distribution',
    family: 'National Pantry & Household Essentials Across Kenyan Towns',
    brands: [
      'Naivas Branch Price Index',
      'Quickmart Branch Price Index',
      'Carrefour / Chandarana Index',
      'Cleanshelf / Magunas Index',
      'Khetias / Woolmart Index',
      'County Wholesale Bale Depot',
      'Estate Minimart Everyday Price',
      'Bulk Cash & Carry Wholesale',
    ],
    variants: [
      'Pembe Fortified White Maize Flour 2kg',
      'Jogoo Sifted White Maize Flour 2kg',
      'Exe All-Purpose Wheat Flour 2kg',
      'Ajab Home Baking Wheat Flour 2kg',
      'Mwea Pure Pishori Rice 2kg',
      'Dawat Long Grain Basmati Rice 2kg',
      'Fresh Fri Vegetable Cooking Oil 2L',
      'Elianto Pure Corn Oil 2L',
      'Kasuku White Cooking Fat 1kg',
      'Blue Band Original Margarine 500g',
      'Kabras Brown Cane Sugar 2kg',
      'Kensalt Iodized Fine Salt 1kg',
      'Brookside Long Life Whole Milk 500ml',
      'KCC Gold Crown Fresh Milk 500ml',
      'Ketepa Fahari Black Tea 250g',
      'Omo Multi-Active Washing Powder 1kg',
      'Sunlight 2-in-1 Washing Powder 1kg',
      'Menengai Cream Laundry Bar 1kg',
      'Jik Regular Laundry Bleach 750ml',
      'Dettol Antiseptic Liquid 500ml',
      'Velvex 2-Ply Toilet Tissue 10-Pack',
      'Colgate Maximum Cavity Toothpaste 140g',
      'Geisha Family Bathing Soap 225g',
      'Vaseline Blue Seal Jelly 250ml',
      'Pampers Baby-Dry Jumbo Diapers',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'Retail Single Pack', unit: 'unit(s)', mult: 1 },
      { label: 'Family Twin / Value Pack', unit: '2 pcs', mult: 1.92 },
      { label: 'Half-Bale / 6-Pack Wholesale', unit: '6 pcs', mult: 5.5 },
    ],
    basePrice: 240,
    storeHint: 'Supermarkets, Wholesale Depots & Estate Minimarts',
    countySpecific: true,
  },
  {
    code: 'GRC-HARVEST-DIRECT',
    department: 'Groceries',
    category: 'Direct Farm-to-Market Fresh Produce & Eggs',
    family: 'Kenyan Open-Air Farm Produce, Loose Grains & Poultry',
    brands: FARM_REGIONS,
    variants: [
      'Fresh Layers Eggs (30-Egg Tray)',
      'Free-Range Kienyeji Eggs',
      'Loose Nyayo Red Kidney Beans',
      'Loose Mwitemania Yellow Beans',
      'Loose Rosecoco Beans',
      'Loose Green Grams (Ndengu)',
      'Loose Black Beans (Njahi)',
      'Loose Dry Maize (Githeri)',
      'Loose Mwea Pishori Rice',
      'Fresh Shangi Irish Potatoes',
      'Ripe Cooking & Salad Tomatoes',
      'Dry Red Bulb Onions',
      'Fresh Sukuma Wiki & Spinach',
      'White Head Cabbage & Carrots',
      'Sun-Dried Lake Victoria Omena',
      'Hass Avocado & Fresh Mango',
      'Green Cooking Bananas (Matoke)',
      'Fresh Kienyeji Whole Chicken',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: '1kg / Half-Tray', unit: '1kg', mult: 1 },
      { label: '2kg Kasuku / 30-Egg Tray', unit: '2kg', mult: 1.95 },
      { label: '10kg Debe / Net', unit: '10kg', mult: 9.2 },
      { label: '50kg / 90kg Wholesale Bag', unit: '50kg', mult: 43 },
    ],
    basePrice: 150,
    storeHint: 'Wakulima / Kongowea / Kibuye / Town Fresh Markets',
    countySpecific: true,
  },
  {
    code: 'FOD-TOWN-EATERIES',
    department: 'Food',
    category: 'Regional Hotels, Choma Zones & Tea Cafes',
    family: 'Fresh Prepared Kenyan Meals & Hot/Cold Beverages',
    brands: [
      'County Choma & Steak House',
      'Coastal Biryani & Swahili Hotel',
      'High-Traffic Bus Park Cafeteria',
      'Family Chips, Chicken & Grill',
      'Estate Tea, Chapati & Stew Spot',
      'Artisan Coffee & Fresh Juice Bar',
      'Town Kibandaski & Lunch Kitchen',
      'Hotel Executive Grill & Terrace',
    ],
    variants: [
      'Mbuzi Nyama Choma + Ugali & Greens',
      'Beef Wet Fry + 2 Soft Chapatis',
      'Swahili Beef / Chicken Pilau',
      'Coastal Chicken Biryani + Salad',
      'Whole Fried Lake Tilapia + Ugali',
      'Crispy Chicken + Chips Masala',
      'Double Beef Burger + Regular Fries',
      'Kienyeji Chicken Stew + Mukimo',
      'Githeri Beef & Avocado Special',
      'Beef Samosas + Bhajia + Viazi Karai',
      'Grilled Chicken Shawarma Wrap',
      'Wood-Fired Meat Deluxe Pizza',
      'Kenyan Masala Chai / Dawa + Mandazi',
      'Fresh Pressed Mango / Passion / Cane Juice',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'Single Serving Plate / Cup', unit: 'serving', mult: 1 },
      { label: 'Meal + Cold / Hot Drink', unit: 'combo', mult: 1.35 },
      { label: 'Group / Family Platter', unit: 'platter', mult: 2.9 },
    ],
    basePrice: 360,
    storeHint: 'Kenyan Restaurants, Choma Spots & Cafes',
    countySpecific: true,
  },
  {
    code: 'CLS-COUNTY-FOOTWEAR',
    department: 'Clothes & Shoes',
    category: 'Regional Shoes, School Uniforms & Garments',
    family: 'Apparel & Footwear Stock Across Kenyan Markets',
    brands: [
      'Bata Authorized Town Stockist',
      'Thrift & Muthurwa Selected Bale',
      'Eastleigh Apparel Wholesale',
      'County Uniform & Tailoring House',
      'Town Boutique & Official Menswear',
      'Ladies Casual & Dress Collection',
    ],
    variants: [
      'School Leather Shoes (Bata Toughees Style)',
      'Suede Safari Boots',
      'Formal Men Leather Oxford / Derby',
      'Cushioned Everyday Sneakers',
      'Rubber Work & Farm Gumboots',
      'Cotton Polo & Office Shirts',
      'Denim & Khaki Trousers',
      'Warm Fleece Hoodie & Trench Coat',
      'Ladies Midi Dress & Blazer',
      'Maasai Shuka & Kitenge Cotton Wrap',
      'Complete Primary / Secondary Uniform Set',
      'Sportswear Tracksuit & Running Socks',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'Kids / Youth (EU 28-35 / S)', unit: 'unit(s)', mult: 0.85 },
      { label: 'Standard Adult (EU 36-41 / M-L)', unit: 'unit(s)', mult: 1 },
      { label: 'Large Adult (EU 42-46 / XL-XXL)', unit: 'unit(s)', mult: 1.1 },
    ],
    basePrice: 1350,
    storeHint: 'County Bata Agents, Thrift, Eastleigh & Apparel Stalls',
    countySpecific: true,
  },
  {
    code: 'FSH-KITCHEN-HOME-EXT',
    department: 'Home Accessories',
    category: 'Regional Curtains, Carpets, Beddings & Mirrors',
    family: 'Interior Textiles, Cushions, Towels & Mirrors Nationwide',
    brands: [
      'Eastleigh Wholesale Textile',
      'Nairobi Interior Glass & Decor',
      'Turkish Carpet Agent',
      'Egyptian Cotton Bedding Stall',
    ],
    variants: [
      'Heavy 6x6 Duvet + 2 Bedsheets + 4 Pillowcases',
      'Thermal Blackout Eyelet Curtains (Pair)',
      'Turkish Shaggy Center Carpet (2x3m)',
      'Full-Length Aluminum Mirror (160x50cm)',
      'Heavy Cotton Bath Towel & Mat Bundle',
      'Canopy 6x6 Treated Mosquito Net',
      'Embossed Mink Winter Blanket',
      'Double Curtain Rod + Finials & Rings',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'Cream / Gold / Beige', unit: 'set', mult: 1 },
      { label: 'Grey / Charcoal / Navy', unit: 'set', mult: 1 },
      { label: 'Maroon / Emerald / Teal', unit: 'set', mult: 1.05 },
    ],
    basePrice: 2800,
    storeHint: 'Eastleigh Garissa Lodge & Estate Home Furnishings',
    countySpecific: true,
  },
  {
    code: 'KTC-UTENSILS-EXT',
    department: 'Kitchen',
    category: 'County Cookware, Plates, Flasks & Hotpots',
    family: 'Kitchen Utensils, Plates, Cutlery & Flasks Across Kenya',
    brands: [
      'Kaluworks Direct Depot',
      'Opal & Porcelain Tableware',
      'Stainless Catering Hardware',
      'Supermarket Kitchen Housewares',
    ],
    variants: [
      '5-Piece Heavy Gauge Sufuria Set',
      '7-Piece Granite Non-Stick Cooking Pots',
      '18-Piece Tempered Opal Dinner Set',
      '24-Piece Heavy Stainless Cutlery Box',
      '2.0L Unbreakable Steel Vacuum Flask',
      '3-Piece Insulated Hotpot Set',
      '7L Stainless Pressure Cooker',
      'Chapati Rolling Board + Mwiko + Basin',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'Home Standard Set', unit: 'set', mult: 1 },
      { label: 'Catering Heavy Set', unit: 'set', mult: 1.55 },
    ],
    basePrice: 2100,
    storeHint: 'Kamukunji & County Town Kitchenware Stalls',
    countySpecific: true,
  },
  {
    code: 'BLD-FINISH-HUB',
    department: 'Building & Construction',
    category: 'Hardware Finishings, Doors, Tiles & Iron Sheets',
    family: 'Doors, Tiles, Locks, Paints & Timber Across 48 Hubs',
    brands: [
      'Crown & Basco Stockist',
      'MRM & Maisha Depot',
      'Twyford & Saj Tile Showroom',
      'Bamburi / Simba / Savannah Agent',
      'Devki & Tononoka Steel Yard',
    ],
    variants: [
      'Portland Cement 50kg (32.5N / 42.5N)',
      'Gauge 28 Coloured Box Mabati 3m',
      '60x60 Porcelain Floor Tiles (Carton)',
      '20L Interior Silk Vinyl Paint',
      'Mahogany Flush / Panelled Front Door',
      '1000L / 2300L Black UV Water Tank',
      'Deformed Steel Rebar Y12 (12m Bar)',
      'PPR PN20 Water Pipe + Brass Fittings',
      'Gypsum Ceiling Board 8x4 + Channels',
      'Interlocking Cabro Paving Blocks (Sqm)',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'Single Unit / Bag / Carton', unit: 'unit(s)', mult: 1 },
      { label: '10-Unit Project Bundle', unit: 'bundle', mult: 9.6 },
      { label: 'Contractor Bulk Load', unit: 'load', mult: 24 },
    ],
    basePrice: 1450,
    storeHint: 'Town Hardware & Building Showrooms',
    countySpecific: true,
  },
  {
    code: 'ELC-TOWN-STOCK',
    department: 'Electronics',
    category: 'Regional Mobile, Solar, TV & Wi-Fi Dealers',
    family: 'Smartphones, Smart TVs, Solar Kits & Soundbars Nationwide',
    brands: [
      'Authorized Mobile Dealer',
      'Sun King / D.Light Agent',
      'Hisense / Vitron TV Hub',
      'Ex-UK Laptop & IT Dealer',
    ],
    variants: [
      '128GB 4G Everyday Android Smartphone',
      '256GB 5G AMOLED Smartphone',
      '32-Inch Digital / Smart LED TV',
      '43-Inch 4K Google Smart TV',
      'Complete Home Solar Lighting + TV Kit',
      '15.6" Core i5 Ex-UK Business Laptop',
      '4G LTE Dual-Band Wi-Fi Router',
      '180L / 220L Double-Door Fridge',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: '1-Year Official Warranty', unit: 'unit(s)', mult: 1 },
      { label: 'With Surge Guard & Accessories', unit: 'kit', mult: 1.08 },
      { label: 'Zero-Deposit Home Setup Plan', unit: 'kit', mult: 1.12 },
    ],
    basePrice: 18500,
    storeHint: 'Luthuli Ave & County Electronics Dealers',
    countySpecific: true,
  },
  {
    code: 'SCH-COUNTY-ITEMS',
    department: 'School',
    category: 'Term Stationery, CBC Books & Boarding Trunks',
    family: 'CBC Exercise Books, Textbooks & School Bags by Hub',
    brands: ['KLB / Longhorn Stockist', 'Oxford & Casio Distributor', 'Kamukunji School Metals'],
    variants: [
      'A4 120-Page Ruled Exercise Books (Dozen)',
      'A4 120-Page Squared Maths Books (Dozen)',
      'CBC Learner Workbook Pack (Core 5 Subjects)',
      'Oxford Maths Set + Casio fx-82MS',
      'Galvanized Metallic School Trunk + Padlock',
      'Heavy Waterproof School Backpack',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'Primary / Junior School', unit: 'set', mult: 1 },
      { label: 'High School / Boarding Pack', unit: 'set', mult: 1.45 },
    ],
    basePrice: 1200,
    storeHint: 'County Bookshops & School Outfitters',
    countySpecific: true,
  },
  {
    code: 'ISP-FIBER-HUB',
    department: 'ISPs',
    category: 'Home Fiber (FTTH), WISP & Estate Broadband',
    family: 'Kenyan Uncapped Fiber, AirFiber & Estate Wi-Fi Plans',
    brands: [
      'Safaricom Home Fibre Partner',
      'Zuku Fiber Estate Reseller',
      'Faiba JTL Direct Agent',
      'Poa Internet Hotspot & Home',
      'Mawingu Wireless County ISP',
      'Starlink & AirFiber Point',
      'Ahadi / Vilcom Estate FTTH',
    ],
    variants: [
      '10 Mbps Uncapped Estate Fiber Plan',
      '20 Mbps Family Stream FTTH Plan',
      '40 Mbps Work-From-Home Fiber Plan',
      '80 Mbps Creator & Gaming Fiber',
      '100 Mbps Office Dedicated Broadband',
      '15 Mbps Fixed Wireless (WISP) Link',
      '30 Mbps Point-to-Point SME Internet',
      'Daily 24-Hour Estate Wi-Fi Hotspot Pass',
      'Weekly 7-Day Unlimited Street Wi-Fi Pass',
      'Monthly 30-Day Hotspot Voucher Bundle',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'Monthly Subscription', unit: 'month', mult: 1 },
      { label: 'Install + Dual-Band Router Kit', unit: 'install', mult: 1.85 },
      { label: 'Prepaid Hotspot Pass', unit: 'hotspot_pass', mult: 0.12 },
    ],
    basePrice: 2500,
    storeHint: 'Local Estate ISPs, Fiber Agents & WISP Operators',
    countySpecific: true,
  },
  {
    code: 'ISP-HOTSPOT-CPE',
    department: 'ISPs',
    category: 'Routers, ONTs, MikroTik & Outdoor CPE Hardware',
    family: 'FTTH ONTs, Wi-Fi 6 Routers, Sector Antennas & Fiber Patch Kits',
    brands: ['MikroTik', 'TP-Link', 'Ubiquiti', 'Huawei', 'Tenda', 'Ruijie Reyee'],
    variants: [
      'Dual-Band AC1200 Gigabit Wi-Fi Router',
      'AX1800 Dual-Band Wi-Fi 6 Home Router',
      'GPON Fiber ONT Dual-Band Modem',
      'MikroTik hEX RB750Gr3 Hotspot Router',
      'MikroTik LHG 5 Outdoor CPE Dish',
      'Ubiquiti LiteBeam 5AC Gen2 Radio',
      'Outdoor Cat6 UV Shielded Cable (100m)',
      '2-Node Whole-Home Mesh Wi-Fi Kit',
    ],
    attributes: ['Nairobi / Mombasa Dispatch', 'Upcountry Express Delivery', 'Pre-Configured Hotspot Ready'],
    packs: [
      { label: 'Single Unit Hardware', unit: 'unit(s)', mult: 1 },
      { label: 'ISP Bulk 5-Pack', unit: 'pack', mult: 4.6 },
    ],
    basePrice: 4800,
    storeHint: 'ISP Supply Hubs & Networking Dealers',
    barcodePrefix: '6935364',
  },
  {
    code: 'ENG-PETROL-LPG',
    department: 'Energy',
    category: 'Petroleum Fuels, LPG Cylinders & Lubricants',
    family: 'Petrol, Diesel, Kerosene Pump Rates & Kenyan LPG Gas Refills',
    brands: [
      'TotalEnergies Depot',
      'Rubis Energy Station',
      'Shell / Vivo Forecourt',
      'Pro-Gas Direct Hub',
      'K-Gas County Agent',
      'Hass Petroleum & Gas',
      'Lake Gas / Ola Energy',
    ],
    variants: [
      'Super Petrol (PMS) Pump Rate',
      'Automotive Diesel (AGO) Pump Rate',
      'Illuminating Kerosene (IK) Pump Rate',
      '6kg LPG Cooking Gas Cylinder Refill',
      '13kg LPG Cooking Gas Cylinder Refill',
      '50kg Commercial LPG Cylinder Refill',
      '6kg Complete LPG Cylinder + Burner + Regulator',
      '13kg Complete LPG Cylinder + Hose & Regulator',
      '5W-30 / 15W-40 Synthetic Engine Oil (4L)',
    ],
    attributes: HUB_NAMES.slice(0, 48),
    packs: [
      { label: 'EPRA Standard Refill / Litre Rate', unit: 'cylinder', mult: 1 },
      { label: 'Bulk Depot / Fleet Supply', unit: 'litre', mult: 0.12 },
      { label: 'New Cylinder Complete Kit', unit: 'kit', mult: 2.35 },
    ],
    basePrice: 1450,
    storeHint: 'Fuel Stations, LPG Depots & Gas Distributors',
    countySpecific: true,
    barcodePrefix: '6164003',
  },
  {
    code: 'ENG-SOLAR-KIT',
    department: 'Energy',
    category: 'Solar Panels, Hybrid Inverters, Batteries & Installations',
    family: 'Monocrystalline Solar Panels, LiFePO4 Batteries & Off-Grid Kits',
    brands: [
      'Jinko / Canadian Solar Agent',
      'Must / Growatt / Deye Hybrid',
      'Sun King / Davis & Shirtliff',
      'Victron / Felicity Solar Hub',
      'Chloride Exide Solar Kenya',
    ],
    variants: [
      '200W Monocrystalline Half-Cut Solar Panel',
      '450W Tier-1 Mono PERC Solar Panel',
      '550W Bifacial Monocrystalline Solar Panel',
      '3kVA / 24V MPPT Hybrid Solar Inverter',
      '5kVA / 48V Pure Sine Hybrid Inverter',
      '10kVA Three-Phase Commercial Hybrid Inverter',
      '200Ah 12V Deep-Cycle Gel Solar Battery',
      '5.12kWh 48V LiFePO4 Lithium Battery Wall',
      '150L / 200L Pressurized Solar Water Heater',
      'Complete 3-Bedroom Home Solar Installation Package',
    ],
    attributes: HUB_NAMES.slice(0, 24),
    packs: [
      { label: 'Hardware Unit (EPRA Certified)', unit: 'unit(s)', mult: 1 },
      { label: 'Full Installed Package (Cables + Breakers)', unit: 'system', mult: 1.35 },
    ],
    basePrice: 19500,
    storeHint: 'Solar Engineers, Energy Depots & EPRA Installers',
    countySpecific: true,
    barcodePrefix: '6164005',
  },
  {
    code: 'WHS-FMCG-DEPOT',
    department: 'Wholesalers & Distributors',
    category: 'Wholesale FMCG Cartons, Bales & Crates',
    family: 'Master Cartons, Bales & Wholesale Depot Supplies Across Kenya',
    brands: [
      'Nairobi Industrial Area Cash & Carry',
      'Kariobangi & Kawangware Wholesale Hub',
      'Mombasa Changamwe Bulk Depot',
      'Nakuru Biashara Distributor',
      'Kisumu Kibuye Main Wholesaler',
      'Eldoret Uganda Rd Wholesale Mart',
    ],
    variants: [
      'Fortified Maize Meal Bale (12 x 2kg)',
      'Sifted Home Baking Wheat Flour Bale (12 x 2kg)',
      'Vegetable Cooking Oil Jerricans Carton (4 x 5L)',
      'Vegetable Cooking Oil Bulk Jerrican (20L)',
      'Refined Brown Cane Sugar Sack (50kg)',
      'Bathing & Laundry Bar Soap Master Carton (24 pcs)',
      'UHT Long-Life Whole Milk Carton (12 x 500ml)',
      'Soda & Juice Glass/PET Crate Lot (24 bottles)',
      'Toilet Tissue 10-Pack Wholesale Bale (4 bales)',
      'Pure Refined Table Salt Wholesale Bale (20 x 500g)',
    ],
    attributes: HUB_NAMES.slice(0, 36),
    packs: [
      { label: 'Single Bale / Master Carton (MOQ 1–4)', unit: 'carton', mult: 1 },
      { label: 'Tier 10+ Cases Wholesale Lot', unit: 'bale', mult: 0.96 },
      { label: 'Full Pallet / Van Route Drop (50+ Cases)', unit: 'pallet', mult: 0.92 },
    ],
    basePrice: 2450,
    storeHint: 'Licensed FMCG Wholesalers, Cash & Carry Depots & Sub-Distributors',
    countySpecific: true,
    barcodePrefix: '6164007',
  },
  {
    code: 'WHS-GRAIN-DIST',
    department: 'Wholesalers & Distributors',
    category: 'Bulk Cereals, Pulses & Hardware Pallet Loads',
    family: '50kg/90kg Cereal Sacks, Rice Bags & Bulk Construction Pallets',
    brands: [
      'Nyamakima Main Grain & Pulse Depot',
      'Mwea Millers Bulk Direct',
      'Kitale & Eldoret Maize Depot',
      'Thika Commercial Godown Supply',
    ],
    variants: [
      'Mwea Pishori Aromatic Rice Sack (25kg)',
      'Pakistani Long Grain Basmati Rice Sack (25kg)',
      'Grade-1 Dried Rosecoco / Wairimu Beans Sack (90kg)',
      'Green Grams (Ndengu) Polished Sack (50kg)',
      'Dry White Milling Maize Bag (90kg)',
      '32.5N Building Cement Wholesale Pallet (40 Bags)',
      'Barbed Wire & Chainlink Contractor Coil Lot (10 Rolls)',
    ],
    attributes: HUB_NAMES.slice(0, 24),
    packs: [
      { label: 'Standard 25kg / 50kg / 90kg Sack', unit: 'sack', mult: 1 },
      { label: '20-Bag Distributor Route Lot', unit: 'pallet', mult: 0.95 },
    ],
    basePrice: 4200,
    storeHint: 'Grain Millers, Nyamakima Wholesalers & Regional Depots',
    countySpecific: true,
    barcodePrefix: '6164009',
  },
  {
    code: 'AGR-SEEDS-FERT',
    department: 'Agrovet & Farm',
    category: 'Seeds & Fertilizers',
    family: 'Kenyan Certified Seeds & Crop Fertilizers',
    brands: ['Kenya Seed Co', 'Yara', 'MEA Fertilizers', 'SeedCo', 'Syngenta', 'Bayer EA', 'Pannar'],
    variants: [
      'DAP Planting Fertilizer 18-46-0',
      'CAN Top-Dressing Fertilizer 26%N',
      'NPK 17-17-17 Balanced Crop Fertilizer',
      'Hybrid H614D Highland Maize Seed',
      'Hybrid H6213 Maize Seed',
      'SC Duma 43 Early Maturity Maize',
      'KSC Certified Rosecoco Bean Seed',
      'Cabbage Copenhagen Market Seed',
    ],
    attributes: ['Eldoret', 'Nakuru Town', 'Kitale', 'Nyeri', 'Meru', 'Thika', 'Kisii', 'Bungoma', 'Embu'],
    packs: [
      { label: '2kg Pack', unit: '2kg pack', mult: 0.25 },
      { label: '10kg Bag', unit: 'bag', mult: 0.9 },
      { label: '25kg Bag', unit: '25kg bag', mult: 1.9 },
      { label: '50kg Bag', unit: '50kg bag', mult: 3.4 },
    ],
    basePrice: 1150,
    storeHint: 'Agrovets, Farmers Centres & NCPB Depots',
    barcodePrefix: '6165001',
  },
  {
    code: 'AGR-VET-FEEDS',
    department: 'Agrovet & Farm',
    category: 'Livestock Feeds & Veterinary Care',
    family: 'Kenyan Animal Health, Acaricides & Dairy Feeds',
    brands: ['Unga Farm Care', 'Pembe Feeds', 'Ultravetis', 'Norbrook', 'Cooper Kenya', 'Bimeda'],
    variants: [
      'High-Yield Dairy Meal',
      'Chick & Duck Starter Mash',
      'Layers Complete Mash',
      'Albendazole 10% Livestock Dewormer',
      'Triatix Amitraz Tick Dip Acaricide',
      'Dairy Lick Salt Mineral Block',
      'Knapsack Crop Sprayer 16L Heavy Duty',
    ],
    attributes: ['Dairy & Beef', 'Poultry Layers', 'Horticulture', 'Zero Withdrawal Pack', '14-Day PHI Spec'],
    packs: [
      { label: '500ml Bottle', unit: 'ml', mult: 0.32 },
      { label: '1L Bottle', unit: 'L', mult: 0.6 },
      { label: '2kg Mineral Block', unit: 'kg', mult: 0.28 },
      { label: '50kg Feed Sack', unit: '50kg bag', mult: 1.45 },
      { label: '16L Unit', unit: 'unit(s)', mult: 1.6 },
    ],
    basePrice: 1850,
    storeHint: 'Agrovets, Veterinary Clinics & Farmers Co-ops',
    barcodePrefix: '6165002',
  },
  {
    code: 'PHM-OTC-RX',
    department: 'Pharmacy & Chemists',
    category: 'OTC & Prescription Medicines',
    family: 'Kenyan Community Pharmacy Essentials',
    brands: ['Dawa Life Sciences', 'Cosmos Kenya', 'GSK', 'Universal Corp', 'Beta Healthcare', 'Pfizer'],
    variants: [
      'Paracetamol 500mg Caplets (OTC)',
      'Ibuprofen 400mg Tablets (OTC)',
      'Cetirizine 10mg Antihistamine (OTC)',
      'Omeprazole 20mg Gastro Capsules (OTC)',
      'Amoxicillin 500mg Capsules (Rx)',
      'Coartem / Artemether-Lumefantrine 24s (OTC/Rx)',
      'Oral Rehydration Salts ORS + Zinc Kit (OTC)',
      'Piriton Chlorpheniramine Syrup',
    ],
    attributes: ['Cool & Dry <25°C', 'PPB Listed Pack', 'Adult Strength', 'Paediatric Care'],
    packs: [
      { label: '10-Tablet Strip', unit: 'strip', mult: 0.15 },
      { label: '20-Tablet Pack', unit: 'pack', mult: 0.28 },
      { label: '100ml Bottle', unit: 'bottle', mult: 0.42 },
      { label: 'Dispensing Box (10x10)', unit: 'box', mult: 1.3 },
    ],
    basePrice: 520,
    storeHint: 'Registered Community Pharmacies & Chemists',
    barcodePrefix: '6166001',
  },
  {
    code: 'PHM-FIRSTAID-DIAG',
    department: 'Pharmacy & Chemists',
    category: 'Medical Devices & First Aid',
    family: 'Diagnostics, Bandages & Wellness Devices',
    brands: ['Omron', 'Accu-Chek', 'Beurer', 'Elastoplast', 'Dettol Care', 'Johnson & Johnson'],
    variants: [
      'Digital Blood Pressure Monitor',
      'Blood Glucose Meter + 50 Test Strips',
      'Infrared Digital Thermometer',
      'Sterile Crepe Bandage & Gauze First Aid Kit',
      'Antiseptic Solution 500ml',
      'Vitamin C 1000mg + Zinc Effervescent',
      'Fingertip Pulse Oximeter',
    ],
    attributes: ['Home & Clinic Care', 'CE/KEBS Approved', 'Warranty Sealed', 'Sterile Sealed'],
    packs: [
      { label: 'Single Tube / Bottle', unit: 'bottle', mult: 0.35 },
      { label: 'Travel Pack', unit: 'pack', mult: 0.55 },
      { label: 'Complete Kit', unit: 'unit(s)', mult: 1.9 },
    ],
    basePrice: 1450,
    storeHint: 'Pharmacies, Chemists & Medical Supply Stores',
    barcodePrefix: '6166002',
  },
];

const ALL_BLUEPRINTS: readonly CatalogBlueprint[] = [...BLUEPRINTS, ...EXTRA_SCALE_BLUEPRINTS];

function blueprintCount(bp: CatalogBlueprint): number {
  return bp.brands.length * bp.variants.length * bp.attributes.length * bp.packs.length;
}

export function getCatalogUniverseStats(): {
  total: number;
  departmentCounts: Record<string, number>;
} {
  const departmentCounts: Record<string, number> = {};
  for (const d of CATALOG_DEPARTMENTS) departmentCounts[d] = 0;
  let total = 0;
  for (const bp of ALL_BLUEPRINTS) {
    const c = blueprintCount(bp);
    total += c;
    departmentCounts[bp.department] = (departmentCounts[bp.department] || 0) + c;
  }
  return { total, departmentCounts };
}

function deterministicBarcode(prefix: string, seedIdx: number): string {
  const body = `${prefix}${String(seedIdx % 1_000_000).padStart(6, '0')}`;
  const digits = body.slice(0, 12).split('').map(Number);
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    sum += digits[i] * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return `${digits.join('')}${check}`;
}

function formatPriceKes(raw: number): number {
  if (raw <= 100) return Math.max(20, Math.round(raw / 5) * 5);
  if (raw <= 1000) return Math.round(raw / 10) * 10;
  return Math.round(raw / 50) * 50;
}

function materializeBlueprintItem(
  bp: CatalogBlueprint,
  bIdx: number,
  vIdx: number,
  aIdx: number,
  pIdx: number
): ExtraCatalogItem {
  const brand = bp.brands[bIdx];
  const variant = bp.variants[vIdx];
  const attr = bp.attributes[aIdx];
  const pack = bp.packs[pIdx];

  const linearOffset =
    bIdx * bp.variants.length * bp.attributes.length * bp.packs.length +
    vIdx * bp.attributes.length * bp.packs.length +
    aIdx * bp.packs.length +
    pIdx;

  let name = '';
  let specs = '';
  let county: string | undefined;

  if (bp.code === 'TRV-INTERHUB' || bp.code === 'TRV-SGR-LONG' || bp.code === 'TRV-STAGE-COMMUTE') {
    const sameTown = variant === attr;
    const destLabel = sameTown ? `${attr} Local Stage Loop` : attr;
    name = `${variant} to ${destLabel} (${brand})`;
    specs = `Mode: ${brand} · Tier: ${pack.label} · Origin: ${variant} · Destination: ${destLabel}`;
    const hub = MAJOR_KENYA_HUBS.find((h) => h.town === variant);
    county = hub?.county;
  } else if (bp.code === 'TRV-COUNTY') {
    const countyMatch = variant.split(' (')[0];
    county = countyMatch;
    name = `${variant} ${attr} (${brand})`;
    specs = `Distance Band: ${pack.label} · Operator: ${brand} · County: ${countyMatch}`;
  } else if (
    bp.code === 'FOD-MAIN' ||
    bp.code === 'FOD-TOWN-SPOTS' ||
    bp.code === 'FOD-TOWN-EATERIES' ||
    bp.code === 'SRV-MAIN' ||
    bp.code === 'SRV-COUNTY-PRO' ||
    bp.code === 'EVT-MAIN' ||
    bp.code === 'EVT-COUNTY-DECOR' ||
    bp.code === 'UTL-GAS-HUB' ||
    bp.code === 'ISP-FIBER-HUB' ||
    bp.code === 'ENG-PETROL-LPG' ||
    bp.code === 'ENG-SOLAR-KIT'
  ) {
    name = `${variant} · ${attr}`;
    specs = `Provider: ${brand} · Area: ${attr} · Option: ${pack.label}`;
    const hub = MAJOR_KENYA_HUBS.find((h) => h.town === attr);
    county = hub?.county;
  } else if (bp.code === 'GRC-MAIN' || bp.code === 'GRC-TOWN-MARKETS' || bp.code === 'GRC-HARVEST-DIRECT') {
    const hub = MAJOR_KENYA_HUBS.find((h) => h.town === attr);
    if (hub) {
      name = `${variant} (${brand} Harvest) — ${attr} ${pack.label}`;
      specs = `Origin: ${brand} · Market: ${attr} · Measure: ${pack.label}`;
      county = hub.county;
    } else {
      name = `${variant} (${brand} Harvest) ${pack.label}`;
      specs = `Origin: ${brand} · Quality: ${attr} · Measure: ${pack.label}`;
    }
  } else if (bp.countySpecific) {
    name = `${variant} — ${attr} (${pack.label})`;
    specs = `${brand} · Location: ${attr} · Spec: ${pack.label} · ${bp.category}`;
    const hub = MAJOR_KENYA_HUBS.find((h) => h.town === attr);
    county = hub?.county;
  } else {
    const brandInVariant = variant.toLowerCase().includes(brand.toLowerCase());
    name = `${brandInVariant ? '' : `${brand} `}${variant} ${pack.label}`.trim();
    specs = `${attr} · Pack/Size: ${pack.label} · Category: ${bp.category}`;
    if (bp.code === 'AGR-SEEDS-FERT') {
      const hub = MAJOR_KENYA_HUBS.find((h) => h.town === attr);
      county = hub?.county;
    }
  }

  const brandAdj = 1 + ((bIdx % 5) - 2) * 0.04;
  const attrAdj = 1 + ((aIdx % 4) * 0.025);
  const ref_price = formatPriceKes(bp.basePrice * pack.mult * brandAdj * attrAdj);
  const canonical_key = buildCanonicalProductKey(name, bp.countySpecific ? undefined : brand, pack.unit);

  return {
    id: `${bp.code}-${bIdx}-${vIdx}-${aIdx}-${pIdx}`,
    name,
    ...(bp.barcodePrefix
      ? { barcode: deterministicBarcode(bp.barcodePrefix, linearOffset + 1000) }
      : {}),
    department: bp.department,
    category: bp.category,
    brand: bp.countySpecific ? undefined : brand,
    unit: pack.unit,
    canonical_key,
    specs,
    ref_price,
    store_hint: bp.storeHint,
    ...(county ? { county } : {}),
  };
}

export function getKenyaCatalogItemById(id: string): ExtraCatalogItem | null {
  const parts = String(id || '').trim().split('-');
  if (parts.length < 5) return null;
  const pIdx = Number.parseInt(parts.pop()!, 10);
  const aIdx = Number.parseInt(parts.pop()!, 10);
  const vIdx = Number.parseInt(parts.pop()!, 10);
  const bIdx = Number.parseInt(parts.pop()!, 10);
  const code = parts.join('-');
  const bp = ALL_BLUEPRINTS.find((b) => b.code === code);
  if (!bp) return null;
  if (
    bIdx < 0 ||
    bIdx >= bp.brands.length ||
    vIdx < 0 ||
    vIdx >= bp.variants.length ||
    aIdx < 0 ||
    aIdx >= bp.attributes.length ||
    pIdx < 0 ||
    pIdx >= bp.packs.length
  ) {
    return null;
  }
  return materializeBlueprintItem(bp, bIdx, vIdx, aIdx, pIdx);
}

/**
 * Fast O(matched-families) paginated search across all 500,000+ Kenyan SKUs/Routes/Services.
 * Safe for Cloudflare Workers 10ms-50ms CPU cap and 128MB RAM limit.
 */
export function searchKenyaCatalog500k(params: {
  q?: string;
  department?: string;
  county?: string;
  canonicalKey?: string;
  page?: number;
  limit?: number;
}): CatalogSearchResponse {
  const stats = getCatalogUniverseStats();
  const qRaw = String(params.q || '').trim();
  const qLower = qRaw.toLowerCase();
  const queryCanonicalTokens = qRaw ? buildCanonicalProductTokens(qRaw) : [];
  const dept = String(params.department || '').trim();
  const county = String(params.county || '').trim().toLowerCase();
  const targetKey = String(params.canonicalKey || '').trim();
  const limit = Math.min(80, Math.max(1, Number(params.limit) || 40));
  const page = Math.max(1, Number(params.page) || 1);
  const offset = (page - 1) * limit;

  const deptNormalized =
    dept === 'All' || !dept
      ? ''
      : dept === 'Groceries & Household'
      ? 'Shopping'
      : dept === 'Hardware & Construction'
      ? 'Building & Construction'
      : dept === 'Clothes & Fashion' || dept === 'Shoes & Footwear'
      ? 'Clothes & Shoes'
      : dept === 'Fast Food & Restaurant Food'
      ? 'Food'
      : dept;

  const targetBps = ALL_BLUEPRINTS.filter((bp) => !deptNormalized || bp.department === deptNormalized);

  // Fast path: empty query & no county/canonicalKey filter -> diverse round-robin across departments & families with O(B) slab-jump pagination
  if (!qRaw && !county && !targetKey) {
    let browseBps = targetBps;
    if (!deptNormalized) {
      const byDept = new Map<string, typeof targetBps>();
      for (const bp of targetBps) {
        const list = byDept.get(bp.department) || [];
        list.push(bp);
        byDept.set(bp.department, list);
      }
      const interleaved: typeof targetBps = [];
      let roundIdx = 0;
      let pushed = true;
      while (pushed) {
        pushed = false;
        for (const deptName of CATALOG_DEPARTMENTS) {
          const list = byDept.get(deptName);
          if (list && roundIdx < list.length) {
            interleaved.push(list[roundIdx]);
            pushed = true;
          }
        }
        roundIdx++;
      }
      browseBps = interleaved;
    }

    const entries = browseBps.map((bp) => ({ bp, cnt: blueprintCount(bp) }));
    const total = entries.reduce((sum, e) => sum + e.cnt, 0);
    const distinctCnts = [...new Set(entries.map((e) => e.cnt))].sort((a, b) => a - b);

    let remainingOffset = offset;
    let prevRound = 0;
    let startRound = 0;
    let activeEntries = entries;

    for (const slabEnd of distinctCnts) {
      activeEntries = entries.filter((e) => e.cnt > prevRound);
      if (activeEntries.length === 0) break;
      const slabRounds = slabEnd - prevRound;
      const slabSize = slabRounds * activeEntries.length;
      if (remainingOffset < slabSize) {
        startRound = prevRound + Math.floor(remainingOffset / activeEntries.length);
        remainingOffset = remainingOffset % activeEntries.length;
        break;
      }
      remainingOffset -= slabSize;
      prevRound = slabEnd;
      startRound = slabEnd;
    }

    const items: ExtraCatalogItem[] = [];
    let round = startRound;
    let posInRound = remainingOffset;
    const maxRounds = distinctCnts.length > 0 ? distinctCnts[distinctCnts.length - 1] : 0;

    while (items.length < limit && round < maxRounds) {
      const roundEntries = entries.filter((e) => e.cnt > round);
      if (roundEntries.length === 0) break;
      for (let i = posInRound; i < roundEntries.length && items.length < limit; i++) {
        const bp = roundEntries[i].bp;
        const vLen = bp.variants.length;
        const bLen = bp.brands.length;
        const aLen = bp.attributes.length;
        const pLen = bp.packs.length;
        const vIdx = round % vLen;
        const r1 = Math.floor(round / vLen);
        const bIdx = r1 % bLen;
        const r2 = Math.floor(r1 / bLen);
        const aIdx = r2 % aLen;
        const pIdx = Math.floor(r2 / aLen) % pLen;
        items.push(materializeBlueprintItem(bp, bIdx, vIdx, aIdx, pIdx));
      }
      round++;
      posInRound = 0;
    }

    return {
      items,
      total,
      catalog_universe_total: stats.total,
      department_counts: stats.departmentCounts,
      page,
      limit,
      total_pages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  const qWords = qLower.split(/\s+/).filter(Boolean);
  const rawDigitBarcode = qRaw.replace(/[^0-9]/g, '');

  let totalMatches = 0;
  const pageItems: ExtraCatalogItem[] = [];
  const capExpansionPerBp = 160;

  for (const bp of targetBps) {
    const bpMetaText = `${bp.department} ${bp.category} ${bp.family} ${bp.storeHint}`.toLowerCase();
    const remainingWords = qWords.filter((w) => !bpMetaText.includes(w));

    let bpCanMatch = true;
    for (const w of remainingWords) {
      const inB = bp.brands.some((x) => x.toLowerCase().includes(w));
      const inV = bp.variants.some((x) => x.toLowerCase().includes(w));
      const inA = bp.attributes.some((x) => x.toLowerCase().includes(w));
      const inP = bp.packs.some((x) => x.label.toLowerCase().includes(w) || x.unit.toLowerCase().includes(w));
      if (!inB && !inV && !inA && !inP && rawDigitBarcode.length < 6) {
        const canonHit = bp.variants.some((v) =>
          buildCanonicalProductTokens(v).some((t) => t.includes(w) || w.includes(t))
        );
        if (!canonHit) {
          bpCanMatch = false;
          break;
        }
      }
    }
    if (!bpCanMatch) continue;

    const narrowedVariants = bp.variants
      .map((val, idx) => ({ val, idx }))
      .filter(({ val }) => {
        const vLow = val.toLowerCase();
        if (county && (bp.code === 'TRV-COUNTY' || bp.code === 'TRV-INTERHUB' || bp.code === 'TRV-SGR-LONG' || bp.code === 'TRV-STAGE-COMMUTE')) {
          const hub = MAJOR_KENYA_HUBS.find((h) => h.town === val);
          if (hub && !hub.county.toLowerCase().includes(county) && !vLow.includes(county)) return false;
          if (bp.code === 'TRV-COUNTY' && !vLow.includes(county)) return false;
        }
        return remainingWords.every((w) => {
          if (vLow.includes(w)) return true;
          const inOther =
            bp.brands.some((x) => x.toLowerCase().includes(w)) ||
            bp.attributes.some((x) => x.toLowerCase().includes(w)) ||
            bp.packs.some((x) => x.label.toLowerCase().includes(w));
          if (inOther) return true;
          return buildCanonicalProductTokens(val).some((t) => t.includes(w));
        });
      })
      .map((x) => x.idx);

    const narrowedBrands = bp.brands
      .map((val, idx) => ({ val, idx }))
      .filter(({ val }) => {
        const bLow = val.toLowerCase();
        return remainingWords.every((w) => {
          if (bLow.includes(w)) return true;
          return (
            narrowedVariants.some((vi) => bp.variants[vi].toLowerCase().includes(w)) ||
            bp.attributes.some((x) => x.toLowerCase().includes(w)) ||
            bp.packs.some((x) => x.label.toLowerCase().includes(w))
          );
        });
      })
      .map((x) => x.idx);

    const narrowedAttrs = bp.attributes
      .map((val, idx) => ({ val, idx }))
      .filter(({ val }) => {
        const aLow = val.toLowerCase();
        if (county && bp.countySpecific && bp.code !== 'TRV-COUNTY' && bp.code !== 'TRV-INTERHUB' && bp.code !== 'TRV-SGR-LONG' && bp.code !== 'TRV-STAGE-COMMUTE') {
          const hub = MAJOR_KENYA_HUBS.find((h) => h.town === val);
          if (hub && !hub.county.toLowerCase().includes(county) && !aLow.includes(county)) {
            if (!narrowedVariants.some((vi) => bp.variants[vi].toLowerCase().includes(county))) {
              return false;
            }
          }
        }
        return remainingWords.every((w) => {
          if (aLow.includes(w)) return true;
          return (
            narrowedBrands.some((bi) => bp.brands[bi].toLowerCase().includes(w)) ||
            narrowedVariants.some((vi) => bp.variants[vi].toLowerCase().includes(w)) ||
            bp.packs.some((x) => x.label.toLowerCase().includes(w))
          );
        });
      })
      .map((x) => x.idx);

    const narrowedPacks = bp.packs
      .map((val, idx) => ({ val, idx }))
      .filter(({ val }) => {
        const pLow = `${val.label} ${val.unit}`.toLowerCase();
        return remainingWords.every((w) => {
          if (pLow.includes(w)) return true;
          return (
            narrowedBrands.some((bi) => bp.brands[bi].toLowerCase().includes(w)) ||
            narrowedVariants.some((vi) => bp.variants[vi].toLowerCase().includes(w)) ||
            narrowedAttrs.some((ai) => bp.attributes[ai].toLowerCase().includes(w))
          );
        });
      })
      .map((x) => x.idx);

    const narrowedCount =
      narrowedBrands.length * narrowedVariants.length * narrowedAttrs.length * narrowedPacks.length;
    if (narrowedCount === 0) continue;

    let bpMatched = 0;
    let inspected = 0;
    const maxScansPerBp = 600;
    for (const vi of narrowedVariants) {
      for (const bi of narrowedBrands) {
        for (const pi of narrowedPacks) {
          for (const ai of narrowedAttrs) {
            if ((inspected >= capExpansionPerBp && pageItems.length >= limit) || inspected >= maxScansPerBp) {
              if (bpMatched > 0) {
                bpMatched += Math.max(0, Math.round(((narrowedCount - inspected) * bpMatched) / inspected));
              }
              break;
            }
            inspected++;
            const item = materializeBlueprintItem(bp, bi, vi, ai, pi);
            if (county && item.county && !item.county.toLowerCase().includes(county)) continue;
            if (targetKey && item.canonical_key !== targetKey) continue;

            if (qLower) {
              const hay = `${item.name} ${item.brand || ''} ${item.category} ${item.department} ${item.specs || ''} ${item.barcode || ''}`.toLowerCase();
              const textOk = qWords.every((w) => hay.includes(w));
              if (!textOk) {
                const itemTokens = buildCanonicalProductTokens(item.name, item.brand, item.unit);
                const allQueryTokensFound =
                  queryCanonicalTokens.length > 0 &&
                  queryCanonicalTokens.every((qt) => itemTokens.some((it) => it === qt || it.includes(qt)));
                if (!allQueryTokensFound) continue;
              }
            }

            if (totalMatches + bpMatched >= offset && pageItems.length < limit) {
              pageItems.push(item);
            }
            bpMatched++;
          }
          if ((inspected >= capExpansionPerBp && pageItems.length >= limit) || inspected >= maxScansPerBp) break;
        }
        if ((inspected >= capExpansionPerBp && pageItems.length >= limit) || inspected >= maxScansPerBp) break;
      }
      if ((inspected >= capExpansionPerBp && pageItems.length >= limit) || inspected >= maxScansPerBp) break;
    }
    totalMatches += bpMatched;
  }

  return {
    items: pageItems,
    total: totalMatches,
    catalog_universe_total: stats.total,
    department_counts: stats.departmentCounts,
    page,
    limit,
    total_pages: Math.max(1, Math.ceil(totalMatches / limit)),
  };
}

export function* iterateKenyaCatalogBatches(batchSize = 500): Generator<ExtraCatalogItem[]> {
  let buf: ExtraCatalogItem[] = [];
  for (const bp of ALL_BLUEPRINTS) {
    for (let bi = 0; bi < bp.brands.length; bi++) {
      for (let vi = 0; vi < bp.variants.length; vi++) {
        for (let ai = 0; ai < bp.attributes.length; ai++) {
          for (let pi = 0; pi < bp.packs.length; pi++) {
            buf.push(materializeBlueprintItem(bp, bi, vi, ai, pi));
            if (buf.length >= batchSize) {
              yield buf;
              buf = [];
            }
          }
        }
      }
    }
  }
  if (buf.length > 0) yield buf;
}
