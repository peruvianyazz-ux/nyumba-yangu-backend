import type { MarketplaceDepartment } from './types.ts';

export type BusinessVerticalId = Exclude<
  MarketplaceDepartment,
  | 'Hardware & Construction'
  | 'Clothes & Fashion'
  | 'Shoes & Footwear'
  | 'Fast Food & Restaurant Food'
  | 'Groceries & Household'
>;

export interface BusinessVerticalTheme {
  primaryHex: string;
  primaryHoverHex: string;
  gradientCss: string;
  activeShadowCss: string;
  tintBgCss: string;
  tintBorderCss: string;
  tintTextHex: string;
  heroDarkHex: string;
  heroOverlayGradient: string;
  heroTaglineColorHex: string;
}

export interface BusinessVerticalFieldSchema {
  codeLabel: string;
  codePlaceholder: string;
  showBarcode: boolean;
  barcodeToggleLabel: string;
  nameLabel: string;
  namePlaceholder: string;
  specsLabel: string;
  specsPlaceholder: string;
  specSuggestions: readonly string[];
  costLabel: string;
  priceLabel: string;
  stockLabel: string;
  alertLabel: string;
  publishLabel: string;
  addButtonLabel: string;
  emptyStateCopy: string;
  inventoryHeading: string;
  inventorySubheading: string;
  posHeading: string;
  posSubheading: string;
  restockHeading: string;
  restockSubheading: string;
  defaultUnit: string;
  unitOptions: readonly string[];
}

export interface BusinessVerticalConfig {
  id: BusinessVerticalId;
  shortLabel: string;
  gridLabel: string;
  businessSubtitle: string;
  appTitle: string;
  heroEyebrow: string;
  heroHeadline: string;
  moreTagline: string;
  moreHeadline: string;
  heroImage: string;
  heroAlt: string;
  galleryImages: readonly string[];
  theme: BusinessVerticalTheme;
  fields: BusinessVerticalFieldSchema;
}

export const DEFAULT_BUSINESS_VERTICAL: BusinessVerticalId = 'Shopping';

export const BUSINESS_VERTICALS: readonly BusinessVerticalConfig[] = [
  {
    id: 'Shopping',
    shortLabel: 'Shopping & Retail',
    gridLabel: 'Retail Shop',
    businessSubtitle: 'Supermarkets & Minimarts',
    appTitle: 'Maze® Business',
    heroEyebrow: 'Merchant POS & Shelf Command',
    heroHeadline: 'Keep counter tills, inventory, and customer prices aligned.',
    moreTagline: 'Real-Time POS & Shelf Sync',
    moreHeadline: 'Keep counter tills, inventory, and customer prices aligned.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.41__1__a4325ae3.jpeg',
    heroAlt: 'Kenyan supermarket packaged goods, spreads and retail shelves',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.41__1__a4325ae3.jpeg',
    ],
    theme: {
      primaryHex: '#2EAB48',
      primaryHoverHex: '#248F3B',
      gradientCss: 'linear-gradient(135deg, #16a34a 0%, #10b981 100%)',
      activeShadowCss: '0 4px 14px rgba(16, 185, 129, 0.34)',
      tintBgCss: 'rgba(236, 249, 240, 0.90)',
      tintBorderCss: '#BCE6C6',
      tintTextHex: '#248F3B',
      heroDarkHex: '#0B2315',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(11,35,21,0.94) 0%, rgba(18,56,34,0.84) 55%, rgba(18,56,34,0.30) 100%)',
      heroTaglineColorHex: '#6EE7B7',
    },
    fields: {
      codeLabel: 'SKU / Barcode',
      codePlaceholder: 'SKU-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan SKU Barcode',
      nameLabel: 'Product Name',
      namePlaceholder: 'Product name',
      specsLabel: 'Specs / Details (Shown to Buyers Before Trip)',
      specsPlaceholder: 'e.g. Grade A Mwea, 2kg sealed pack, expiry / variant',
      specSuggestions: ['Pack Weight', 'Variant', 'Sealed Brand'],
      costLabel: 'Cost (KES)',
      priceLabel: 'Sell Price (KES)',
      stockLabel: 'Units Left',
      alertLabel: 'Alert',
      publishLabel: 'Publish on Market',
      addButtonLabel: 'Add SKU Row',
      emptyStateCopy: 'No SKUs yet. Click "Add SKU Row" above or record a stock purchase to populate your inventory.',
      inventoryHeading: 'Fast Bulk SKU Editor & Margin Intelligence',
      inventorySubheading:
        'Live margin %, 30-day sales velocity, cover days, and benchmark comparison against community Vendor Prices.',
      posHeading: 'Quick POS Counter & Receipt Checkout',
      posSubheading:
        'Scan with a USB/Bluetooth handheld scanner, phone camera, or tap SKU tiles to ring up Cash, M-Pesa, Split, or Credit sales.',
      restockHeading: 'Multi-Item Stock Purchase & Auto-Price Logger',
      restockSubheading:
        'Log incoming stock for multiple goods at once, track supplier credit vs paid, and auto-update selling prices.',
      defaultUnit: 'unit(s)',
      unitOptions: ['unit(s)', 'kg', 'L', 'ml', 'pack', 'carton', 'bale'],
    },
  },
  {
    id: 'Services',
    shortLabel: 'Services & Salons',
    gridLabel: 'Salon & Pro',
    businessSubtitle: 'Salons, Barbers & Care',
    appTitle: 'Maze® Salon & Services',
    heroEyebrow: 'Salon, Barber & Service Menu Desk',
    heroHeadline: 'List treatments, chair rates, duration & daily booking slots clearly.',
    moreTagline: 'Service Menu & Chair Bookings',
    moreHeadline: 'Publish treatment fees, time required, and open chair slots cleanly.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.48_821e92a5.jpeg',
    heroAlt: 'Modern beauty salon, haircare and cosmetics display',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.48_821e92a5.jpeg',
    ],
    theme: {
      primaryHex: '#9333EA',
      primaryHoverHex: '#7E22CE',
      gradientCss: 'linear-gradient(135deg, #9333EA 0%, #EC4899 100%)',
      activeShadowCss: '0 4px 14px rgba(147, 51, 234, 0.34)',
      tintBgCss: 'rgba(250, 245, 255, 0.92)',
      tintBorderCss: '#E9D5FF',
      tintTextHex: '#7E22CE',
      heroDarkHex: '#2E1065',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(46,16,101,0.94) 0%, rgba(88,28,135,0.82) 55%, rgba(131,24,67,0.34) 100%)',
      heroTaglineColorHex: '#F0ABFC',
    },
    fields: {
      codeLabel: 'Service Code',
      codePlaceholder: 'SRV-001',
      showBarcode: false,
      barcodeToggleLabel: 'Attach Barcode',
      nameLabel: 'Service / Treatment Name',
      namePlaceholder: 'e.g. Knotless Braids / Beard Fade & Wash',
      specsLabel: 'Duration, Stylist & Add-ons (Shown to Clients)',
      specsPlaceholder: 'e.g. 90 min, wash & blow-dry included, home-call available',
      specSuggestions: ['Duration (min)', 'Includes Wash', 'Walk-in / Booking'],
      costLabel: 'Material Cost',
      priceLabel: 'Service Fee (KES)',
      stockLabel: 'Daily Slots',
      alertLabel: 'Slot Alert',
      publishLabel: 'Publish Service Menu',
      addButtonLabel: 'Add Service',
      emptyStateCopy:
        'No services listed yet. Click "Add Service" above to publish your salon, barber, or repair menu and client rates.',
      inventoryHeading: 'Service Menu, Fees & Slot Capacity',
      inventorySubheading:
        'Set transparent treatment fees, duration notes, supply cost per client, and remaining daily appointment slots.',
      posHeading: 'Chair Checkout & Client Receipt Desk',
      posSubheading:
        'Tap services rendered at the chair to log M-Pesa, Cash, Split, or client tab receipts with daily slot tracking.',
      restockHeading: 'Salon Supplies & Consumables Purchase Log',
      restockSubheading:
        'Record braids, oils, shampoos, blades, or supplier bills and update your service rates in one place.',
      defaultUnit: 'session',
      unitOptions: ['session', 'service', 'hour', 'booking', 'visit', 'unit(s)'],
    },
  },
  {
    id: 'Travelling & Transport',
    shortLabel: 'Travel & Transport',
    gridLabel: 'Transport',
    businessSubtitle: 'SACCOs, Buses & Routes',
    appTitle: 'Maze® Transport & Routes',
    heroEyebrow: 'Kenyan Route & Fare Command',
    heroHeadline: 'Keep route fares, departure schedules, and seat availability live.',
    moreTagline: 'Live Route Fares & Seat Capacity',
    moreHeadline: 'Help commuters verify exact stage fares and available seats before leaving home.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.55__2__f86b23d2.jpeg',
    heroAlt: 'Passenger bus terminal and commuter travel stage',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.55__2__f86b23d2.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.55__1__a6cc4a3b.jpeg',
    ],
    theme: {
      primaryHex: '#0284C7',
      primaryHoverHex: '#0369A1',
      gradientCss: 'linear-gradient(135deg, #0284C7 0%, #0EA5E9 100%)',
      activeShadowCss: '0 4px 14px rgba(2, 132, 199, 0.34)',
      tintBgCss: 'rgba(240, 249, 255, 0.92)',
      tintBorderCss: '#BAE6FD',
      tintTextHex: '#0369A1',
      heroDarkHex: '#0C2D48',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(12,45,72,0.94) 0%, rgba(3,105,161,0.82) 55%, rgba(14,165,233,0.30) 100%)',
      heroTaglineColorHex: '#7DD3FC',
    },
    fields: {
      codeLabel: 'Route Code',
      codePlaceholder: 'RTE-001',
      showBarcode: false,
      barcodeToggleLabel: 'Ticket Barcode',
      nameLabel: 'Route / Corridor',
      namePlaceholder: 'e.g. Nairobi CBD -> Nakuru / Westlands Express',
      specsLabel: 'Stage, SACCO, Vehicle Class & Departure Times',
      specsPlaceholder: 'e.g. Tea Room Stage · 14-Seater VIP Shuttle · Every 30 min',
      specSuggestions: ['Boarding Stage', 'Vehicle Class', 'Departure Window'],
      costLabel: 'Trip Cost (KES)',
      priceLabel: 'Fare (KES)',
      stockLabel: 'Seats / Trips',
      alertLabel: 'Seat Alert',
      publishLabel: 'Publish Route Fare',
      addButtonLabel: 'Add Route',
      emptyStateCopy:
        'No routes listed yet. Click "Add Route" above to publish your SACCO stage, vehicle class, and live commuter fare.',
      inventoryHeading: 'Routes, Fares & Seat Capacity Ledger',
      inventorySubheading:
        'Publish exact stage-to-stage fares, vehicle comfort details, fuel/trip costs, and seats open.',
      posHeading: 'Ticket Issue & Stage Collection Desk',
      posSubheading:
        'Tap routes to issue passenger or parcel tickets via M-Pesa, Cash, or Split and track daily seat revenue.',
      restockHeading: 'Fuel, Stage Levy & Fleet Expense Logger',
      restockSubheading:
        'Track diesel/petrol refills, stage fees, and fleet maintenance per route.',
      defaultUnit: 'trip',
      unitOptions: ['trip', 'seat', 'parcel', 'day', 'km', 'unit(s)'],
    },
  },
  {
    id: 'Food',
    shortLabel: 'Food & Restaurants',
    gridLabel: 'Food & Cafe',
    businessSubtitle: 'Restaurants, Fast Food & Drinks',
    appTitle: 'Maze® Kitchen & Bistro',
    heroEyebrow: 'Hot Kitchen, Fast Food & Menu Desk',
    heroHeadline: 'Show freshly prepared dishes, combos, portion notes & menu prices live.',
    moreTagline: 'Live Menu & Counter Orders',
    moreHeadline: 'Keep daily specials, portion sizes, and takeaway combos updated in real time.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.54__1__b0a68b25.jpeg',
    heroAlt: 'Fresh burgers, fries, chicken nuggets and cold drinks platter',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.54__1__b0a68b25.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.53_c1f805e9.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.54_6efa098f.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.51__1__22d9fd77.jpeg',
    ],
    theme: {
      primaryHex: '#EA580C',
      primaryHoverHex: '#C2410C',
      gradientCss: 'linear-gradient(135deg, #EA580C 0%, #F59E0B 100%)',
      activeShadowCss: '0 4px 14px rgba(234, 88, 12, 0.34)',
      tintBgCss: 'rgba(255, 247, 237, 0.92)',
      tintBorderCss: '#FED7AA',
      tintTextHex: '#C2410C',
      heroDarkHex: '#431407',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(67,20,7,0.94) 0%, rgba(154,52,18,0.82) 55%, rgba(234,88,12,0.28) 100%)',
      heroTaglineColorHex: '#FDBA74',
    },
    fields: {
      codeLabel: 'Menu Code',
      codePlaceholder: 'MNU-001',
      showBarcode: false,
      barcodeToggleLabel: 'Combo Barcode',
      nameLabel: 'Dish / Meal / Drink Name',
      namePlaceholder: 'e.g. Double Beef Burger Combo / Pilau & Kachumbari',
      specsLabel: 'Portion Size, Sides & Prep Time',
      specsPlaceholder: 'e.g. Full plate + fries & 350ml drink · Ready in 12 min',
      specSuggestions: ['Portion Size', 'Includes Drink', 'Prep Time'],
      costLabel: 'Prep Cost (KES)',
      priceLabel: 'Menu Price (KES)',
      stockLabel: 'Servings Left',
      alertLabel: 'Prep Alert',
      publishLabel: 'Publish on Menu',
      addButtonLabel: 'Add Menu Item',
      emptyStateCopy:
        'No dishes listed yet. Click "Add Menu Item" above to publish ready meals, grills, or drinks with live portions.',
      inventoryHeading: 'Menu Board, Food Cost & Portions Available',
      inventorySubheading:
        'Track ingredient cost per plate, menu price margins, and daily servings ready before walk-in rush.',
      posHeading: 'Order Counter & Takeaway Receipt Desk',
      posSubheading:
        'Ring up dine-in or takeaway plates and drinks in one tap via Cash, M-Pesa, or Split.',
      restockHeading: 'Kitchen Ingredients & Beverage Restock',
      restockSubheading:
        'Log meat, flour, oil, and beverage supplier deliveries and keep menu pricing profitable.',
      defaultUnit: 'plate',
      unitOptions: ['plate', 'meal', 'combo', 'cup', '500ml', 'kg', 'unit(s)'],
    },
  },
  {
    id: 'Groceries',
    shortLabel: 'Fresh Groceries',
    gridLabel: 'Groceries',
    businessSubtitle: 'Farm Produce, Eggs & Cereals',
    appTitle: 'Maze® Fresh Groceries',
    heroEyebrow: 'Farm-to-Market Produce & Eggs Desk',
    heroHeadline: 'Publish daily market prices for fresh eggs, greens, fruits & dry cereals.',
    moreTagline: 'Fresh Harvest & Stall Sync',
    moreHeadline: 'Keep crate prices, per-kg produce, and fresh harvest batches updated daily.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.55_36069271.jpeg',
    heroAlt: 'Fresh farm-to-table fruits and vegetables market display',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.55_36069271.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.54__3__b37cf3d7.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.54__2__289d07a3.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.41_b7c4a17b.jpeg',
    ],
    theme: {
      primaryHex: '#16A34A',
      primaryHoverHex: '#15803D',
      gradientCss: 'linear-gradient(135deg, #16A34A 0%, #65A30D 100%)',
      activeShadowCss: '0 4px 14px rgba(101, 163, 13, 0.34)',
      tintBgCss: 'rgba(247, 254, 231, 0.92)',
      tintBorderCss: '#BEF264',
      tintTextHex: '#3F6212',
      heroDarkHex: '#1A2E05',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(26,46,5,0.94) 0%, rgba(63,98,18,0.82) 55%, rgba(101,163,13,0.30) 100%)',
      heroTaglineColorHex: '#BEF264',
    },
    fields: {
      codeLabel: 'Crate / Batch Code',
      codePlaceholder: 'FRM-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Crate Label',
      nameLabel: 'Produce / Cereal Name',
      namePlaceholder: 'e.g. Kienyeji Farm Eggs / Ripe Hass Avocados / Njahi',
      specsLabel: 'Grade, Origin & Pack Weight (Shown to Buyers)',
      specsPlaceholder: 'e.g. 30-egg tray, Grade 1 Kiambu harvest, fresh today',
      specSuggestions: ['Farm Origin', 'Grade / Ripeness', 'Tray / Bag Size'],
      costLabel: 'Farm Cost (KES)',
      priceLabel: 'Stall Price (KES)',
      stockLabel: 'Crates / Kg',
      alertLabel: 'Fresh Alert',
      publishLabel: 'Publish Fresh Stock',
      addButtonLabel: 'Add Produce Row',
      emptyStateCopy:
        'No produce items yet. Add farm eggs, fruits, vegetables, or dry cereals to show live market stall availability.',
      inventoryHeading: 'Fresh Produce, Eggs & Cereals Stock',
      inventorySubheading:
        'Track per-kg or per-tray wholesale costs against live market stall margins.',
      posHeading: 'Stall Scale & Quick Produce Checkout',
      posSubheading:
        'Tap fast-moving produce trays, bunches, or kg bags to ring up M-Pesa & Cash customers.',
      restockHeading: 'Market Crate & Sack Arrival Log',
      restockSubheading:
        'Record Marikiti/Wakulima crate arrivals, farm deliveries, and daily selling adjustments.',
      defaultUnit: 'kg',
      unitOptions: ['kg', 'tray', 'bunch', 'debe', 'sack', 'unit(s)'],
    },
  },
  {
    id: 'Building & Construction',
    shortLabel: 'Building & Hardware',
    gridLabel: 'Hardware',
    businessSubtitle: 'Cement, Timber, Steel & Pipes',
    appTitle: 'Maze® Hardware & Build',
    heroEyebrow: 'Builders Yard & Hardware Supply Desk',
    heroHeadline: 'List cement, iron sheets, plywood, PVC pipes & yard pickup prices live.',
    moreTagline: 'Yard Stock & Bulk Quote Sync',
    moreHeadline: 'Give fundis and homeowners exact gauge, length, and yard availability upfront.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.51_04ec8c99.jpeg',
    heroAlt: 'Building hardware yard with plywood sheets, PVC pipes and roofing materials',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.51_04ec8c99.jpeg',
    ],
    theme: {
      primaryHex: '#D97706',
      primaryHoverHex: '#B45309',
      gradientCss: 'linear-gradient(135deg, #D97706 0%, #F59E0B 100%)',
      activeShadowCss: '0 4px 14px rgba(217, 119, 6, 0.34)',
      tintBgCss: 'rgba(255, 251, 235, 0.92)',
      tintBorderCss: '#FDE68A',
      tintTextHex: '#B45309',
      heroDarkHex: '#451A03',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(69,26,3,0.94) 0%, rgba(146,64,14,0.82) 55%, rgba(217,119,6,0.28) 100%)',
      heroTaglineColorHex: '#FDE68A',
    },
    fields: {
      codeLabel: 'Yard Code / Barcode',
      codePlaceholder: 'BLD-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Hardware Code',
      nameLabel: 'Material / Hardware Name',
      namePlaceholder: 'e.g. Bamburi Nguvu Cement / Gauge 30 Box Profile Sheet',
      specsLabel: 'Gauge, Dimensions & Strength Grade',
      specsPlaceholder: 'e.g. 32.5R 50kg Bag / 3m Length · Heavy Gauge 30',
      specSuggestions: ['Gauge / Thickness', 'Dimensions / Length', 'Brand Grade'],
      costLabel: 'Yard Cost',
      priceLabel: 'Yard Price (KES)',
      stockLabel: 'Yard Qty',
      alertLabel: 'Reorder',
      publishLabel: 'Publish Yard Price',
      addButtonLabel: 'Add Material',
      emptyStateCopy:
        'No building materials added yet. Add cement, timber, sheets, or plumbing pipes with exact gauge & length.',
      inventoryHeading: 'Hardware Yard Stock & Margin Intelligence',
      inventorySubheading:
        'Compare cement, steel, timber, and pipe margins against regional hardware market rates.',
      posHeading: 'Hardware Counter & Contractor Dispatch POS',
      posSubheading:
        'Issue Cash, M-Pesa, or Split receipts for pickup loads and site deliveries.',
      restockHeading: 'Manufacturer & Depot Restock Dispatch',
      restockSubheading:
        'Record lorry deliveries from cement or steel depots and auto-adjust yard selling rates.',
      defaultUnit: 'piece',
      unitOptions: ['piece', 'bag', 'sheet', 'length', 'kg', 'unit(s)'],
    },
  },
  {
    id: 'Electronics',
    shortLabel: 'Electronics & Tech',
    gridLabel: 'Electronics',
    businessSubtitle: 'Phones, Laptops & Audio',
    appTitle: 'Maze® Tech & Electronics',
    heroEyebrow: 'Devices, Gadgets & Warranty Desk',
    heroHeadline: 'List exact RAM, storage, sealed status & warranty before shoppers visit.',
    moreTagline: 'Device Specs & IMEI Stock Sync',
    moreHeadline: 'Eliminate ambiguity on model specs, storage variants, and warranty coverage.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.42__2__552c9cd8.jpeg',
    heroAlt: 'Glass counter displaying smartphones and tablet computers',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.42__2__552c9cd8.jpeg',
    ],
    theme: {
      primaryHex: '#2563EB',
      primaryHoverHex: '#1D4ED8',
      gradientCss: 'linear-gradient(135deg, #2563EB 0%, #06B6D4 100%)',
      activeShadowCss: '0 4px 14px rgba(37, 99, 235, 0.34)',
      tintBgCss: 'rgba(239, 246, 255, 0.92)',
      tintBorderCss: '#BFDBFE',
      tintTextHex: '#1D4ED8',
      heroDarkHex: '#172554',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(23,37,84,0.94) 0%, rgba(30,64,175,0.82) 55%, rgba(6,182,212,0.32) 100%)',
      heroTaglineColorHex: '#93C5FD',
    },
    fields: {
      codeLabel: 'Model / IMEI / Barcode',
      codePlaceholder: 'TECH-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan IMEI / Box',
      nameLabel: 'Device / Gadget Model',
      namePlaceholder: 'e.g. Samsung Galaxy A55 5G / HP EliteBook 840 G7',
      specsLabel: 'RAM, Storage, Condition & Warranty',
      specsPlaceholder: 'e.g. 8GB RAM, 256GB, Sealed Global Box, 12-Month Warranty',
      specSuggestions: ['RAM / Storage', 'Brand New / Refurb', 'Warranty'],
      costLabel: 'Wholesale Cost',
      priceLabel: 'Sell Price (KES)',
      stockLabel: 'Units Left',
      alertLabel: 'Alert',
      publishLabel: 'Publish Tech Stock',
      addButtonLabel: 'Add Device SKU',
      emptyStateCopy:
        'No electronics listed yet. Add phones, laptops, TVs, or accessories with RAM, storage, and warranty specs.',
      inventoryHeading: 'Device Inventory, Box Barcodes & Margin Intel',
      inventorySubheading:
        'Track exact gadget models, RAM/storage specs, box barcodes, and local competitor prices.',
      posHeading: 'Tech Showroom POS & Warranty Receipt',
      posSubheading:
        'Scan box IMEI/UPC or tap device tiles to generate customer receipts cleanly.',
      restockHeading: 'Distributor Tech Stock Intake',
      restockSubheading:
        'Log supplier shipments for phones, accessories, and smart TVs.',
      defaultUnit: 'unit(s)',
      unitOptions: ['unit(s)', 'box', 'pair', 'set'],
    },
  },
  {
    id: 'Clothes & Shoes',
    shortLabel: 'Clothes & Shoes',
    gridLabel: 'Apparel & Shoes',
    businessSubtitle: 'Sneakers, Heels & Apparel',
    appTitle: 'Maze® Apparel & Kicks',
    heroEyebrow: 'Boutique Footwear & Apparel Desk',
    heroHeadline: 'List available EU sizes, fits, colourways & live pair counts before walk-ins.',
    moreTagline: 'Size Runs & Colourway Sync',
    moreHeadline: 'Let shoppers confirm size availability and genuine styles before visiting your boutique.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.42__1__55a8344b.jpeg',
    heroAlt: 'Illuminated sneaker display wall and footwear shelves',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.42__1__55a8344b.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.49_3a79c53c.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.48__1__c972ff2b.jpeg',
    ],
    theme: {
      primaryHex: '#DB2777',
      primaryHoverHex: '#BE185D',
      gradientCss: 'linear-gradient(135deg, #DB2777 0%, #F43F5E 100%)',
      activeShadowCss: '0 4px 14px rgba(219, 39, 119, 0.34)',
      tintBgCss: 'rgba(253, 242, 248, 0.92)',
      tintBorderCss: '#FBCFE8',
      tintTextHex: '#BE185D',
      heroDarkHex: '#500724',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(80,7,36,0.94) 0%, rgba(157,23,77,0.82) 55%, rgba(244,63,94,0.28) 100%)',
      heroTaglineColorHex: '#F9A8D4',
    },
    fields: {
      codeLabel: 'Style / Barcode',
      codePlaceholder: 'FIT-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Hangtag',
      nameLabel: 'Shoe / Garment Style',
      namePlaceholder: 'e.g. Classic Leather Low-Tops / Men Slim Chino',
      specsLabel: 'Sizes Available, Colour & Material',
      specsPlaceholder: 'e.g. EU 39–44 in stock · Triple White Genuine Leather',
      specSuggestions: ['Sizes In Stock', 'Colourway', 'Fabric / Leather'],
      costLabel: 'Bale / Pair Cost',
      priceLabel: 'Boutique Price',
      stockLabel: 'Pairs / Pcs',
      alertLabel: 'Restock',
      publishLabel: 'Publish Style',
      addButtonLabel: 'Add Style Row',
      emptyStateCopy:
        'No apparel or shoes added yet. Add sneakers, heels, official shoes, or outfits with exact available sizes.',
      inventoryHeading: 'Footwear & Apparel Style Matrix',
      inventorySubheading:
        'Track size availability, material details, and margin per pair or outfit.',
      posHeading: 'Boutique Counter & Fit Checkout',
      posSubheading:
        'Scan hangtags or tap shoe & outfit tiles for instant M-Pesa or Cash checkout.',
      restockHeading: 'Boutique Shipment & Bale Intake',
      restockSubheading:
        'Record incoming footwear boxes and clothing racks with automatic shelf pricing.',
      defaultUnit: 'pair',
      unitOptions: ['pair', 'piece', 'set', 'pack', 'unit(s)'],
    },
  },
  {
    id: 'Fashion',
    shortLabel: 'Fashion & Jewellery',
    gridLabel: 'Fashion & Glam',
    businessSubtitle: 'Perfumes, Bags & Jewellery',
    appTitle: 'Maze® Fashion & Glam',
    heroEyebrow: 'Fragrances, Bags & Accessories Desk',
    heroHeadline: 'Showcase authentic scents, leather bags, watches & luxury finishes cleanly.',
    moreTagline: 'Fragrance & Accessory Vault',
    moreHeadline: 'Keep bottle ml sizes, bag editions, and gift-ready accessories aligned.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.42_3412d9e6.jpeg',
    heroAlt: 'Luxury perfume bottles and fashion accessories glass display',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.42_3412d9e6.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.41__2__8e68cbd0.jpeg',
    ],
    theme: {
      primaryHex: '#7C3AED',
      primaryHoverHex: '#6D28D9',
      gradientCss: 'linear-gradient(135deg, #7C3AED 0%, #A855F7 100%)',
      activeShadowCss: '0 4px 14px rgba(124, 58, 237, 0.34)',
      tintBgCss: 'rgba(245, 243, 255, 0.92)',
      tintBorderCss: '#DDD6FE',
      tintTextHex: '#6D28D9',
      heroDarkHex: '#2E1065',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(46,16,101,0.94) 0%, rgba(91,33,182,0.82) 55%, rgba(168,85,247,0.28) 100%)',
      heroTaglineColorHex: '#DDD6FE',
    },
    fields: {
      codeLabel: 'Tag / Barcode',
      codePlaceholder: 'GLM-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Box Tag',
      nameLabel: 'Accessory / Fragrance Name',
      namePlaceholder: 'e.g. Eau de Parfum 100ml / Structured Leather Tote',
      specsLabel: 'Volume / Finish, Authenticity & Packaging',
      specsPlaceholder: 'e.g. 100ml EDP Sealed Box · Gold-plated clasp, gift bag',
      specSuggestions: ['ml / Size', 'Material / Finish', 'Gift Boxed'],
      costLabel: 'Cost (KES)',
      priceLabel: 'Boutique Price',
      stockLabel: 'Pieces Left',
      alertLabel: 'Alert',
      publishLabel: 'Publish Accessory',
      addButtonLabel: 'Add Accessory',
      emptyStateCopy:
        'No fashion accessories listed yet. Add fragrances, handbags, watches, or jewellery pieces.',
      inventoryHeading: 'Accessories, Perfumes & Jewellery Vault',
      inventorySubheading:
        'Highlight bottle sizes, finishes, and authenticity notes to attract ready buyers.',
      posHeading: 'Accessory Counter & Gift Checkout',
      posSubheading: 'Complete boutique sales smoothly with M-Pesa, Cash, or Split receipts.',
      restockHeading: 'Fashion & Fragrance Stock Intake',
      restockSubheading: 'Log designer stock arrivals and manage profit margins easily.',
      defaultUnit: 'piece',
      unitOptions: ['piece', 'ml', 'set', 'pair', 'unit(s)'],
    },
  },
  {
    id: 'Furniture',
    shortLabel: 'Furniture',
    gridLabel: 'Furniture',
    businessSubtitle: 'Sofas, Beds & Timbercraft',
    appTitle: 'Maze® Furniture Studio',
    heroEyebrow: 'Showroom & Workshop Timbercraft Desk',
    heroHeadline: 'List exact dimensions, wood type, upholstery & ready-for-pickup pieces.',
    moreTagline: 'Showroom Pieces & Custom Orders',
    moreHeadline: 'Share clear measurements, timber grades, and showroom stock before customer visits.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.49__1__79887e57.jpeg',
    heroAlt: 'Modern sectional sofas in a furniture showroom',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.49__1__79887e57.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.49__2__eea0ede3.jpeg',
    ],
    theme: {
      primaryHex: '#0D9488',
      primaryHoverHex: '#0F766E',
      gradientCss: 'linear-gradient(135deg, #0D9488 0%, #14B8A6 100%)',
      activeShadowCss: '0 4px 14px rgba(13, 148, 136, 0.34)',
      tintBgCss: 'rgba(240, 253, 250, 0.92)',
      tintBorderCss: '#99F6E4',
      tintTextHex: '#0F766E',
      heroDarkHex: '#042F2E',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(4,47,46,0.94) 0%, rgba(17,94,89,0.82) 55%, rgba(20,184,166,0.28) 100%)',
      heroTaglineColorHex: '#99F6E4',
    },
    fields: {
      codeLabel: 'Showroom Code',
      codePlaceholder: 'FRN-001',
      showBarcode: false,
      barcodeToggleLabel: 'Attach Tag Code',
      nameLabel: 'Furniture Piece Name',
      namePlaceholder: 'e.g. 5-Seater L-Shape Sofa / 6x6 Mahogany Platform Bed',
      specsLabel: 'Dimensions, Timber & Upholstery Details',
      specsPlaceholder: 'e.g. 240cm x 160cm · Solid Mahogany frame, stain-guard velvet',
      specSuggestions: ['Dimensions', 'Timber / Frame', 'Upholstery'],
      costLabel: 'Build Cost',
      priceLabel: 'Showroom Price',
      stockLabel: 'Ready Units',
      alertLabel: 'Alert',
      publishLabel: 'Publish Showroom Piece',
      addButtonLabel: 'Add Furniture Piece',
      emptyStateCopy:
        'No furniture pieces listed yet. Add sofas, beds, dining sets, or office desks with timber & dimension specs.',
      inventoryHeading: 'Furniture Showroom Inventory & Custom Margins',
      inventorySubheading:
        'Document dimensions, fabric choices, workshop build costs, and ready-for-delivery pieces.',
      posHeading: 'Showroom Sale & Deposit Checkout',
      posSubheading:
        'Record full M-Pesa/Cash showroom purchases or credit deposit instalments cleanly.',
      restockHeading: 'Timber, Foam & Fabric Workshop Restock',
      restockSubheading: 'Log carpentry materials or finished workshop units into stock.',
      defaultUnit: 'piece',
      unitOptions: ['piece', 'set', 'unit(s)'],
    },
  },
  {
    id: 'Home Accessories',
    shortLabel: 'Home & Bedding',
    gridLabel: 'Home & Linen',
    businessSubtitle: 'Duvets, Curtains & Mirrors',
    appTitle: 'Maze® Home & Linen',
    heroEyebrow: 'Bedding, Curtains & Decor Desk',
    heroHeadline: 'Publish exact bed sizes, curtain drops, thread counts & matching sets live.',
    moreTagline: 'Linen Sizes & Curtain Drops',
    moreHeadline: 'Help shoppers match 5x6 or 6x6 beddings and curtain widths before leaving home.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.50_b58ac225.jpeg',
    heroAlt: 'Stacked duvets, bedsheets and pillows on home store shelves',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.50_b58ac225.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.49__3__7197fbea.jpeg',
    ],
    theme: {
      primaryHex: '#E11D48',
      primaryHoverHex: '#BE123C',
      gradientCss: 'linear-gradient(135deg, #E11D48 0%, #FB7185 100%)',
      activeShadowCss: '0 4px 14px rgba(225, 29, 72, 0.34)',
      tintBgCss: 'rgba(255, 241, 242, 0.92)',
      tintBorderCss: '#FECDD3',
      tintTextHex: '#BE123C',
      heroDarkHex: '#4C0519',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(76,5,25,0.94) 0%, rgba(159,18,57,0.82) 55%, rgba(251,113,133,0.28) 100%)',
      heroTaglineColorHex: '#FECDD3',
    },
    fields: {
      codeLabel: 'Linen / Barcode',
      codePlaceholder: 'HOM-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Pack Barcode',
      nameLabel: 'Bedding / Home Item',
      namePlaceholder: 'e.g. 6x6 Luxury Duvet Set / Blackout Eyelet Curtain Pair',
      specsLabel: 'Bed Size / Width, Fabric & Included Pieces',
      specsPlaceholder: 'e.g. 6x6 King · 100% Cotton, 1 Duvet + 2 Sheets + 4 Pillowcases',
      specSuggestions: ['Bed / Curtain Size', 'Fabric Material', 'Pieces in Set'],
      costLabel: 'Cost (KES)',
      priceLabel: 'Sell Price (KES)',
      stockLabel: 'Sets Left',
      alertLabel: 'Alert',
      publishLabel: 'Publish Home Item',
      addButtonLabel: 'Add Home Item',
      emptyStateCopy:
        'No home accessories listed yet. Add duvets, curtains, carpets, or mirrors with exact sizes.',
      inventoryHeading: 'Bedding, Curtains & Home Decor Inventory',
      inventorySubheading: 'Keep bed sizes, curtain widths, and cotton grades clear for shoppers.',
      posHeading: 'Home Linen Counter & Gift Checkout',
      posSubheading: 'Ring up duvets, sheets, and decor sets with instant receipts.',
      restockHeading: 'Bale & Bedding Set Restock Logger',
      restockSubheading: 'Log new bales, curtain rolls, or packaged duvet sets into your shop.',
      defaultUnit: 'set',
      unitOptions: ['set', 'pair', 'piece', 'metre', 'unit(s)'],
    },
  },
  {
    id: 'Kitchen',
    shortLabel: 'Kitchen & Crockery',
    gridLabel: 'Kitchen',
    businessSubtitle: 'Pots, Cutlery & Crockery',
    appTitle: 'Maze® Kitchen & Table',
    heroEyebrow: 'Cookware, Cutlery & Crockery Desk',
    heroHeadline: 'Detail piece counts, pot diameters, induction support & glass storage sets.',
    moreTagline: 'Cookware Sets & Utensil Stock',
    moreHeadline: 'Compare sufuria sets, ceramic dinnerware, and storage jars transparently.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.56__1__287543aa.jpeg',
    heroAlt: 'Kitchen cookware wall with granite pots, sufurias and casseroles',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.56__1__287543aa.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.56_3a5d6497.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.56__2__4865905f.jpeg',
    ],
    theme: {
      primaryHex: '#B45309',
      primaryHoverHex: '#92400E',
      gradientCss: 'linear-gradient(135deg, #B45309 0%, #D97706 100%)',
      activeShadowCss: '0 4px 14px rgba(180, 83, 9, 0.34)',
      tintBgCss: 'rgba(254, 243, 199, 0.90)',
      tintBorderCss: '#FDE68A',
      tintTextHex: '#92400E',
      heroDarkHex: '#451A03',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(69,26,3,0.94) 0%, rgba(120,53,15,0.82) 55%, rgba(217,119,6,0.28) 100%)',
      heroTaglineColorHex: '#FDE68A',
    },
    fields: {
      codeLabel: 'Box / Barcode',
      codePlaceholder: 'KIT-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Box Barcode',
      nameLabel: 'Cookware / Crockery Name',
      namePlaceholder: 'e.g. 10-Piece Die-Cast Granite Sufuria Set / 24-Pc Cutlery',
      specsLabel: 'Piece Count, Coating & Material Specs',
      specsPlaceholder: 'e.g. Sizes 20–32cm · Non-stick granite, gas & induction safe',
      specSuggestions: ['Pieces in Box', 'Material / Coating', 'Induction Safe'],
      costLabel: 'Cost (KES)',
      priceLabel: 'Sell Price (KES)',
      stockLabel: 'Sets Left',
      alertLabel: 'Alert',
      publishLabel: 'Publish Cookware',
      addButtonLabel: 'Add Kitchen Item',
      emptyStateCopy:
        'No kitchenware listed yet. Add cookware sets, glass canisters, cutlery, or plates.',
      inventoryHeading: 'Cookware, Cutlery & Crockery Inventory',
      inventorySubheading: 'Keep set counts, litres/cm sizes, and coating specs crystal clear.',
      posHeading: 'Kitchenware Counter & Box Checkout',
      posSubheading: 'Scan box barcodes or tap sets for fast M-Pesa or Cash checkout.',
      restockHeading: 'Wholesale Cookware Carton Intake',
      restockSubheading: 'Record carton arrivals and update per-set retail prices.',
      defaultUnit: 'set',
      unitOptions: ['set', 'piece', 'dozen', 'pack', 'unit(s)'],
    },
  },
  {
    id: 'School',
    shortLabel: 'School & Bookshop',
    gridLabel: 'Bookshop',
    businessSubtitle: 'CBC Books, Stationery & Bags',
    appTitle: 'Maze® School & Bookshop',
    heroEyebrow: 'Bookshop, CBC Textbooks & Stationery Desk',
    heroHeadline: 'Verify textbook editions, CBC grades, calculators & term packs upfront.',
    moreTagline: 'Textbooks, CBC & Stationery Sync',
    moreHeadline: 'Save parents wasted trips by showing exact editions and back-to-school stock live.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.50__1__7037de68.jpeg',
    heroAlt: 'School supplies including scientific calculator, pens, notebooks and geometry set',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.50__1__7037de68.jpeg',
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.50__2__e5cd745a.jpeg',
    ],
    theme: {
      primaryHex: '#1D4ED8',
      primaryHoverHex: '#1E40AF',
      gradientCss: 'linear-gradient(135deg, #1D4ED8 0%, #3B82F6 100%)',
      activeShadowCss: '0 4px 14px rgba(29, 78, 216, 0.34)',
      tintBgCss: 'rgba(239, 246, 255, 0.92)',
      tintBorderCss: '#BFDBFE',
      tintTextHex: '#1E40AF',
      heroDarkHex: '#172554',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(23,37,84,0.94) 0%, rgba(30,64,175,0.82) 55%, rgba(59,130,246,0.28) 100%)',
      heroTaglineColorHex: '#93C5FD',
    },
    fields: {
      codeLabel: 'ISBN / Barcode',
      codePlaceholder: 'SCH-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan ISBN / Book',
      nameLabel: 'Book / Stationery Item',
      namePlaceholder: 'e.g. KLB Grade 6 Mathematics / Casio fx-82MS Scientific',
      specsLabel: 'Grade, Publisher, Edition & Pages',
      specsPlaceholder: 'e.g. Revised CBC 2026 Edition · KLB Approved / A4 200-Page',
      specSuggestions: ['CBC Grade', 'Publisher', 'Pages / Pack'],
      costLabel: 'Cost (KES)',
      priceLabel: 'Bookshop Price',
      stockLabel: 'Copies / Pcs',
      alertLabel: 'Term Alert',
      publishLabel: 'Publish Bookshop Stock',
      addButtonLabel: 'Add School Item',
      emptyStateCopy:
        'No school supplies added yet. Add textbooks, exercise books, bags, or geometry sets.',
      inventoryHeading: 'Bookshop & Term Supplies Inventory',
      inventorySubheading: 'Scan ISBN barcodes and match exact CBC grades and editions for parents.',
      posHeading: 'Bookshop Counter & School List POS',
      posSubheading: 'Scan ISBNs rapidly during back-to-school rush and print itemized receipts.',
      restockHeading: 'Publisher & Stationery Carton Intake',
      restockSubheading: 'Log publisher deliveries and bulk carton stationery restocks.',
      defaultUnit: 'piece',
      unitOptions: ['piece', 'pack', 'dozen', 'set', 'unit(s)'],
    },
  },
  {
    id: 'Events & Planners',
    shortLabel: 'Events & Planners',
    gridLabel: 'Events',
    businessSubtitle: 'Tents, Catering, DJs & Venues',
    appTitle: 'Maze® Events & Hire',
    heroEyebrow: 'Event Packages, Tents & Catering Desk',
    heroHeadline: 'List guest capacity, full-day hire packages, sound & decor rates transparently.',
    moreTagline: 'Event Packages & Hire Bookings',
    moreHeadline: 'Help wedding & party planners check exact capacities and weekend slots upfront.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.51__2__0e3bfb63.jpeg',
    heroAlt: 'Warmly lit modern event dining and celebration venue',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.51__2__0e3bfb63.jpeg',
    ],
    theme: {
      primaryHex: '#A21CAF',
      primaryHoverHex: '#86198F',
      gradientCss: 'linear-gradient(135deg, #A21CAF 0%, #D946EF 100%)',
      activeShadowCss: '0 4px 14px rgba(162, 28, 175, 0.34)',
      tintBgCss: 'rgba(253, 244, 255, 0.92)',
      tintBorderCss: '#F5D0FE',
      tintTextHex: '#86198F',
      heroDarkHex: '#4A044E',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(74,4,78,0.94) 0%, rgba(134,25,143,0.82) 55%, rgba(217,70,239,0.28) 100%)',
      heroTaglineColorHex: '#F5D0FE',
    },
    fields: {
      codeLabel: 'Package Code',
      codePlaceholder: 'EVT-001',
      showBarcode: false,
      barcodeToggleLabel: 'Attach Code',
      nameLabel: 'Event Package / Hire Item',
      namePlaceholder: 'e.g. 100-Guest Dome Tent + Decor / PA Sound & DJ Crew',
      specsLabel: 'Guest Capacity, Setup Included & Hire Window',
      specsPlaceholder: 'e.g. Seats 100 guests · White draping, 10 tables & transport included',
      specSuggestions: ['Guest Capacity', 'Setup Included', 'Hire Duration'],
      costLabel: 'Setup Cost',
      priceLabel: 'Package Fee (KES)',
      stockLabel: 'Open Dates',
      alertLabel: 'Slot Alert',
      publishLabel: 'Publish Event Package',
      addButtonLabel: 'Add Event Package',
      emptyStateCopy:
        'No event packages listed yet. Add tents, chairs, catering trays, sound gear, or venue slots.',
      inventoryHeading: 'Event Packages, Gear Hire & Weekend Slots',
      inventorySubheading:
        'Detail guest limits, setup crew inclusions, and weekend booking availability.',
      posHeading: 'Booking Deposit & Event Invoice Desk',
      posSubheading: 'Record booking deposits, full M-Pesa settlements, and itemized receipts.',
      restockHeading: 'Event Gear, Decor & Crew Cost Log',
      restockSubheading: 'Track linen purchases, tent repairs, or subcontracted event expenses.',
      defaultUnit: 'booking',
      unitOptions: ['booking', 'day', 'event', 'plate', 'set', 'unit(s)'],
    },
  },
  {
    id: 'Utilities & Tools',
    shortLabel: 'Utilities & Tools',
    gridLabel: 'Tools & Gear',
    businessSubtitle: 'Power Tools, Safety & Solar',
    appTitle: 'Maze® Tools & Gear',
    heroEyebrow: 'Workshop Tools, Safety Gear & Utilities Desk',
    heroHeadline: 'List wattage, safety ratings, LPG/solar specs & workshop spares clearly.',
    moreTagline: 'Power Tools, Safety & Spares Sync',
    moreHeadline: 'Keep technicians and contractors informed on tool ratings and live counter stock.',
    heroImage: '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.50__3__2ba58854.jpeg',
    heroAlt: 'High-visibility reflective safety workwear and utility equipment',
    galleryImages: [
      '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.50__3__2ba58854.jpeg',
    ],
    theme: {
      primaryHex: '#C2410C',
      primaryHoverHex: '#9A3412',
      gradientCss: 'linear-gradient(135deg, #C2410C 0%, #EA580C 100%)',
      activeShadowCss: '0 4px 14px rgba(194, 65, 12, 0.34)',
      tintBgCss: 'rgba(255, 247, 237, 0.92)',
      tintBorderCss: '#FDBA74',
      tintTextHex: '#9A3412',
      heroDarkHex: '#292524',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(41,37,36,0.95) 0%, rgba(124,45,18,0.82) 55%, rgba(234,88,12,0.28) 100%)',
      heroTaglineColorHex: '#FDBA74',
    },
    fields: {
      codeLabel: 'Part / Barcode',
      codePlaceholder: 'TLS-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Part Barcode',
      nameLabel: 'Tool / Safety Gear Name',
      namePlaceholder: 'e.g. EN471 Reflective Work Jacket / 850W Angle Grinder',
      specsLabel: 'Voltage, Size, Rating & Spares Included',
      specsPlaceholder: 'e.g. 240V 115mm Disc / Size L–2XL Heavy Canvas Hi-Vis',
      specSuggestions: ['Voltage / Watt', 'Size / Rating', 'Included Bits'],
      costLabel: 'Cost (KES)',
      priceLabel: 'Sell Price (KES)',
      stockLabel: 'Units Left',
      alertLabel: 'Alert',
      publishLabel: 'Publish Tool Stock',
      addButtonLabel: 'Add Tool / Gear',
      emptyStateCopy:
        'No tools or safety gear listed yet. Add drills, reflective PPE, solar kits, or LPG regulators.',
      inventoryHeading: 'Power Tools, Safety Gear & Spares Inventory',
      inventorySubheading:
        'Publish exact power ratings, PPE sizes, and unit stock levels for technicians.',
      posHeading: 'Tool Counter & Spare Parts POS',
      posSubheading: 'Scan part numbers or tap tool tiles for instant counter checkout.',
      restockHeading: 'Tool & Industrial Supplier Intake',
      restockSubheading: 'Log distributor batches for power tools, PPE, and utility spares.',
      defaultUnit: 'unit(s)',
      unitOptions: ['unit(s)', 'pair', 'set', 'kg', 'L'],
    },
  },
] as const;

const VERTICAL_MAP: ReadonlyMap<string, BusinessVerticalConfig> = new Map(
  BUSINESS_VERTICALS.map((v) => [v.id, v])
);

export function normalizeBusinessVerticalId(raw?: unknown): BusinessVerticalId {
  const cleaned = String(raw || '').trim();
  if (VERTICAL_MAP.has(cleaned)) {
    return cleaned as BusinessVerticalId;
  }
  const lower = cleaned.toLowerCase();
  for (const v of BUSINESS_VERTICALS) {
    if (v.id.toLowerCase() === lower || v.shortLabel.toLowerCase() === lower) {
      return v.id;
    }
  }
  return DEFAULT_BUSINESS_VERTICAL;
}

export function getBusinessVertical(raw?: unknown): BusinessVerticalConfig {
  const id = normalizeBusinessVerticalId(raw);
  return VERTICAL_MAP.get(id) || BUSINESS_VERTICALS[0];
}

export function getDepartmentVisualAsset(department?: string): {
  heroImage: string;
  heroAlt: string;
  theme: BusinessVerticalTheme;
} {
  const v = getBusinessVertical(department);
  return {
    heroImage: v.heroImage,
    heroAlt: v.heroAlt,
    theme: v.theme,
  };
}

export function buildVerticalUnitOptions(
  vertical: BusinessVerticalConfig,
  currentUnit?: string
): string[] {
  const set = new Set<string>(vertical.fields.unitOptions);
  set.add('unit(s)');
  if (currentUnit && currentUnit.trim()) {
    set.add(currentUnit.trim());
  }
  return Array.from(set);
}
