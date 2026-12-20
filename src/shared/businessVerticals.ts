import type { ItemCapabilities } from './inventory/itemModel.ts';
import type { MarketplaceDepartment, VerticalQuickAction } from './types.ts';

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

export type VerticalPurchaseMode =
  | 'resale'
  | 'ingredients'
  | 'supplies'
  | 'fleet'
  | 'events_ops';

export interface VerticalCustomField {
  key: string;
  label: string;
  placeholder?: string;
  type: 'text' | 'select' | 'number' | 'time';
  options?: readonly string[];
  modeFilter?: string;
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
  purchaseSupplierLabel?: string;
  purchaseItemLabel?: string;
  purchaseDefaultAddToSkus?: boolean;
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
  /** Background photo for this category's company sign-in page. Optional: none until the owner supplies one. */
  backgroundImage?: string;
  galleryImages: readonly string[];
  purchaseMode: VerticalPurchaseMode;
  allowPhotoUpload: boolean;
  capabilities: ItemCapabilities;
  itemModes?: readonly string[];
  customFields: readonly VerticalCustomField[];
  quickActions?: readonly VerticalQuickAction[];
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
    heroEyebrow: 'Counter POS & Shelf Pricing',
    heroHeadline: 'Keep counter tills, inventory, and customer prices aligned.',
    moreTagline: 'Real-Time POS & Shelf Sync',
    moreHeadline: 'Keep counter tills, inventory, and customer prices aligned.',
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.41__1__a4325ae3.jpeg',
    heroAlt: 'Kenyan supermarket packaged goods, spreads and retail shelves',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.41__1__a4325ae3.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: false,
      area_stock: false,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style'],
      serial_imei_tracking: false,
      batch_lot_expiry: true,
      fefo_picking: true,
      perishable_shelf_life: true,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'pack_weight', label: 'Pack Size / Weight', type: 'text', placeholder: 'e.g. 2kg, 500ml, 10-Pack' },
      { key: 'variant', label: 'Variant / Flavour', type: 'text', placeholder: 'e.g. Classic, Low-Fat, Lemon' },
      { key: 'packaging', label: 'Seal / Grade', type: 'select', options: ['Sealed Factory Pack', 'Refill Pouch', 'Wholesale Carton', 'Single Unit'] },
      { key: 'shelf_aisle', label: 'Aisle / Shelf', type: 'text', placeholder: 'e.g. Aisle 2 · Dry Goods' },
    ],
    quickActions: [
      { id: 'shop_pos', label: 'Counter Till POS', subtitle: 'Ring up Cash & M-Pesa', kind: 'pos_checkout', accent: 'primary' },
      { id: 'shop_scan', label: 'Scan SKU Barcode', subtitle: 'Add or price-check fast', kind: 'scan_barcode', accent: 'amber' },
      { id: 'shop_restock', label: 'Log Wholesale Intake', subtitle: 'Update stock & sell prices', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Shopping', unit: 'unit(s)', expense_mode: 'resale_stock' } },
      { id: 'shop_add', label: 'Add Shelf Product', subtitle: 'Publish new pack & aisle', kind: 'quick_sku', accent: 'slate', prefill: { category: 'Shopping', unit: 'unit(s)' } },
    ],
    theme: {
      primaryHex: '#0F5132',
      primaryHoverHex: '#0B3D26',
      gradientCss: '#0F5132',
      activeShadowCss: 'none',
      tintBgCss: '#ECFDF5',
      tintBorderCss: '#A7F3D0',
      tintTextHex: '#0F5132',
      heroDarkHex: '#0F5132',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(15,81,50,0.96) 0%, rgba(15,81,50,0.88) 60%, rgba(15,81,50,0.65) 100%)',
      heroTaglineColorHex: '#D1FAE5',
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
      inventoryHeading: 'Bulk SKU & Margin Editor',
      inventorySubheading:
        'Live margin %, 30-day sales velocity, cover days, and benchmark comparison against community Vendor Prices.',
      posHeading: 'Quick POS Counter & Receipt Checkout',
      posSubheading:
        'Scan with a USB/Bluetooth handheld scanner, phone camera, or tap SKU tiles to ring up Cash, M-Pesa, Split, or Credit sales.',
      restockHeading: 'Multi-Item Stock Purchase & Auto-Price Logger',
      restockSubheading:
        'Log incoming stock for multiple goods at once, track supplier credit vs paid, and auto-update selling prices.',
      purchaseSupplierLabel: 'Distributor / Wholesaler',
      purchaseItemLabel: 'Restocked SKU Item',
      purchaseDefaultAddToSkus: true,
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
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.48_821e92a5.jpeg',
    heroAlt: 'Modern beauty salon, haircare and cosmetics display',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.48_821e92a5.jpeg',
    ],
    purchaseMode: 'supplies',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: false,
      area_stock: false,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['style'],
      serial_imei_tracking: false,
      batch_lot_expiry: true,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: false,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'duration', label: 'Session Duration', type: 'select', options: ['20 min', '30 min', '45 min', '60 min', '90 min', '2-3 hrs', '4+ hrs'] },
      { key: 'specialist_tier', label: 'Service Type', type: 'select', options: ['Salon & Braiding', 'Barber & Grooming', 'Nails & Pedicure', 'Massage & Spa', 'Tech / Appliance Repair', 'Laundry & Dry Clean'] },
      { key: 'booking_mode', label: 'Booking Style', type: 'select', options: ['Walk-In & Booking', 'Appointment Only', 'Home Call Available'] },
      { key: 'inclusions', label: 'What Is Included', type: 'text', placeholder: 'e.g. Wash, blow-dry, hot towel, braids included' },
    ],
    quickActions: [
      { id: 'srv_menu', label: 'Add Service & Rate', subtitle: 'Set fee, duration & slots', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Services', unit: 'session' } },
      { id: 'srv_chair', label: 'Chair Checkout', subtitle: 'Log client M-Pesa or Cash', kind: 'pos_checkout', accent: 'amber' },
      { id: 'srv_supply', label: 'Log Salon Supplies', subtitle: 'Shampoo, braids, blades', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Services', unit: 'unit(s)', expense_mode: 'service_consumable' } },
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
      restockHeading: 'Salon Supplies & Consumables Expense Log',
      restockSubheading:
        'Log braids, oils, shampoos, clipper blades, or cleaning supplies cleanly without adding retail products to your service menu.',
      purchaseSupplierLabel: 'Beauty Supply / Vendor',
      purchaseItemLabel: 'Consumable / Supply Bought',
      purchaseDefaultAddToSkus: false,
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
    heroEyebrow: 'Route Fares & Seat Capacity',
    heroHeadline: 'Keep route fares, departure schedules, and seat availability live.',
    moreTagline: 'Live Route Fares & Seat Capacity',
    moreHeadline: 'Help commuters verify exact stage fares and available seats before leaving home.',
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.55__2__f86b23d2.jpeg',
    heroAlt: 'Passenger bus terminal and commuter travel stage',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.55__2__f86b23d2.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.55__1__a6cc4a3b.jpeg',
    ],
    purchaseMode: 'fleet',
    allowPhotoUpload: false,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: false,
      area_stock: false,
      volume_stock: false,
      unit_conversions: false,
      variant_matrix: false,
      variant_axes: [],
      serial_imei_tracking: true,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: false,
      rental_serialised_assets: true,
    },
    customFields: [
      { key: 'route_corridor', label: 'Route Corridor', type: 'text', placeholder: 'e.g. Nairobi CBD -> Nakuru / Stage 24' },
      { key: 'seats_total', label: 'Vehicle Seats', type: 'select', options: ['7 Seats (Shuttle)', '11 Seats (Shuttle)', '14 Seats (Matatu)', '33 Seats (Minibus)', '45+ Seats (Coach)', 'SGR / Train', 'On-Demand'] },
      { key: 'departure_time', label: 'Departure Time', type: 'text', placeholder: 'e.g. 07:30 AM / Every 20m' },
      { key: 'eta', label: 'Estimated ETA', type: 'text', placeholder: 'e.g. 10:45 AM (3h 15m)' },
      { key: 'boarding_stage', label: 'Boarding Stage', type: 'text', placeholder: 'e.g. Tea Room / Afya Centre / Koja' },
    ],
    quickActions: [
      { id: 'trn_route', label: 'Add Route & Seats', subtitle: 'SACCO, corridor, fare & seats', kind: 'transport_add_route', accent: 'primary', prefill: { category: 'Travelling & Transport', unit: 'seat', item_mode: 'Transport Route' } },
      { id: 'trn_dispatch', label: 'Log Fleet Dispatch', subtitle: 'Plate, driver, fuel & trip', kind: 'transport_dispatch', accent: 'amber' },
      { id: 'trn_ticket', label: 'Issue Stage Ticket', subtitle: 'Collect fare & parcel fees', kind: 'pos_checkout', accent: 'slate' },
      { id: 'trn_fuel', label: 'Log Fuel / Stage Cost', subtitle: 'Diesel, mechanic & stage levy', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Travelling & Transport', unit: 'trip', expense_mode: 'fleet_expense' } },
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
      priceLabel: 'Fare / Seat (KES)',
      stockLabel: 'Seats Open',
      alertLabel: 'Seat Alert',
      publishLabel: 'Publish Route Fare',
      addButtonLabel: 'Add Route',
      emptyStateCopy:
        'No routes listed yet. Click "Add Route" above to publish your SACCO stage, vehicle class, departure/ETA, and live commuter fare.',
      inventoryHeading: 'Routes, Fares, Departure Schedules & Seat Capacity',
      inventorySubheading:
        'Publish exact stage-to-stage fares, total seats, departure & ETA times, and open commuter seats.',
      posHeading: 'Ticket Issue & Stage Collection Desk',
      posSubheading:
        'Tap routes to issue passenger or parcel tickets via M-Pesa, Cash, or Split and track daily seat revenue.',
      restockHeading: 'SACCO Fleet Dispatch, Fuel & Stage Expense Tracker',
      restockSubheading:
        'Track which vehicle plate departed when, driver commission, diesel/fuel, maintenance repairs, and stage/stop subscriptions.',
      purchaseSupplierLabel: 'Fuel Station / Mechanic / Stage',
      purchaseItemLabel: 'Fleet Expense Item',
      purchaseDefaultAddToSkus: false,
      defaultUnit: 'seat',
      unitOptions: ['seat', 'trip', 'parcel', 'day', 'km', 'unit(s)'],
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
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.54__1__b0a68b25.jpeg',
    heroAlt: 'Fresh burgers, fries, chicken nuggets and cold drinks platter',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.54__1__b0a68b25.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.53_c1f805e9.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.54_6efa098f.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.51__1__22d9fd77.jpeg',
    ],
    purchaseMode: 'ingredients',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: false,
      area_stock: false,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'style'],
      serial_imei_tracking: false,
      batch_lot_expiry: true,
      fefo_picking: true,
      perishable_shelf_life: true,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'serves_pax', label: 'Serves (Pax)', type: 'select', options: ['1 Person', '2 People', '3–4 People', 'Family Platter (5–6)', 'Group (8+)'] },
      { key: 'flavour_spice', label: 'Flavour / Spice Level', type: 'select', options: ['Original / Savoury', 'Mild Herbs', 'Medium Spicy', 'Hot / Pilipili', 'Smoky BBQ', 'Sweet / Dessert'] },
      { key: 'allergens', label: 'Allergens', type: 'select', options: ['None / Allergen-Free', 'Dairy / Milk', 'Gluten / Wheat', 'Peanuts / Nuts', 'Eggs', 'Sesame / Soy', 'Fish / Shellfish'] },
      { key: 'prep_time', label: 'Prep Time', type: 'select', options: ['Ready Now', '5–10 min', '12–18 min', '20–30 min', 'Pre-Order 1hr'] },
      {
        key: 'dietary',
        label: 'Dietary Tag',
        type: 'select',
        options: [
          'Freshly Prepared / Hot',
          'Deep Fried',
          'Wet Fry / Pan Fried',
          'Dry Fry',
          'Charcoal Grilled',
          'Oven Baked / Roasted',
          'Steamed / Boiled',
          'Slow Cooked / Stew',
          'Stir-Fried',
          'Air Fried (Low Oil)',
          'Fresh / Chilled',
          'Fresh Pressed Juice',
          'Smoothie / Fresh Blend',
          'Halal',
          'Vegetarian',
          'Vegan / Plant-Based',
          'Organic / Farm Fresh',
          'High-Protein Classic',
          'Gluten-Free',
          'Dairy-Free',
          'Low-Carb / Keto',
          'Sugar-Free',
          'Standard Grill',
        ],
      },
    ],
    quickActions: [
      { id: 'food_dish', label: 'Add Menu Dish', subtitle: 'Portion pax, spice & allergens', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Food', unit: 'plate' } },
      { id: 'food_order', label: 'Kitchen Order POS', subtitle: 'Ring up dine-in & takeaway', kind: 'pos_checkout', accent: 'amber' },
      { id: 'food_ing', label: 'Log Kitchen Supplies', subtitle: 'Meat, oil, gas & takeaway boxes', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Food', unit: 'kg', expense_mode: 'ingredient_supply' } },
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
      nameLabel: 'Menu Dish / Meal / Drink',
      namePlaceholder: 'e.g. Double Beef Burger Combo / Pilau & Kachumbari',
      specsLabel: 'Sides, Portion Notes & Kitchen Details',
      specsPlaceholder: 'e.g. Full plate + fries & 350ml drink · Charcoal grilled',
      specSuggestions: ['Side Included', 'Combo Drink', 'House Sauce'],
      costLabel: 'Prep Cost (KES)',
      priceLabel: 'Menu Price (KES)',
      stockLabel: 'Servings Ready',
      alertLabel: 'Prep Alert',
      publishLabel: 'Publish on Menu',
      addButtonLabel: 'Add Menu Dish',
      emptyStateCopy:
        'No dishes listed yet. Click "Add Menu Dish" above to publish ready meals, allergens, portion pax, flavours, and drinks.',
      inventoryHeading: 'Menu Board, Allergens, Portion Pax & Kitchen Margins',
      inventorySubheading:
        'Publish food name, units, allergens, how many people each dish serves, flavour profile, and live daily portions.',
      posHeading: 'Order Counter & Takeaway Receipt Desk',
      posSubheading:
        'Ring up dine-in or takeaway plates and drinks in one tap via Cash, M-Pesa, or Split.',
      restockHeading: 'Kitchen Ingredients, Gas & Supplies Purchase Log',
      restockSubheading:
        'Log raw meat, cooking oil, charcoal/LPG, vegetables, and takeaway boxes separately from your finished customer menu.',
      purchaseSupplierLabel: 'Butchery / Produce Supplier',
      purchaseItemLabel: 'Kitchen Ingredient / Supply',
      purchaseDefaultAddToSkus: false,
      defaultUnit: 'plate',
      unitOptions: ['plate', 'bowl', 'combo', 'platter', 'cup', '500ml', 'kg', 'unit(s)'],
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
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.55_36069271.jpeg',
    heroAlt: 'Fresh farm-to-table fruits and vegetables market display',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.55_36069271.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.54__3__b37cf3d7.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.54__2__289d07a3.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.41_b7c4a17b.jpeg',
    ],
    purchaseMode: 'ingredients',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: false,
      area_stock: false,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: false,
      variant_axes: [],
      serial_imei_tracking: false,
      batch_lot_expiry: true,
      fefo_picking: true,
      perishable_shelf_life: true,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'farm_origin', label: 'Farm Origin', type: 'select', options: ['Kiambu', 'Nyandarua', 'Murang’a', 'Loitokitok', 'Mwea', 'Naivasha', 'Kitale / Eldoret', 'Meru / Ukambani'] },
      { key: 'grade_freshness', label: 'Grade / Harvest', type: 'select', options: ['Harvested Today', 'Grade 1 Farm Fresh', 'Kienyeji / Organic', 'Sun-Dried Clean Cereal'] },
      { key: 'pack_format', label: 'Tray / Bag Pack', type: 'text', placeholder: 'e.g. 30-Egg Tray, 2kg Gorogoro, 1kg Net' },
    ],
    quickActions: [
      { id: 'gro_add', label: 'Publish Fresh Produce', subtitle: 'Eggs, greens, fruits & cereals', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Groceries', unit: 'kg' } },
      { id: 'gro_crate', label: 'Log Farm / Wholesale Market Intake', subtitle: 'Record crates & sacks', kind: 'quick_expense', accent: 'amber', prefill: { category: 'Groceries', unit: 'crate', expense_mode: 'resale_stock' } },
      { id: 'gro_pos', label: 'Stall Quick Checkout', subtitle: 'Sell by tray, bunch or kg', kind: 'pos_checkout', accent: 'slate' },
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
      restockHeading: 'Market Crate, Sack & Farm Arrival Log',
      restockSubheading:
        'Record Wholesale Market/Wakulima crate arrivals, farm deliveries, and daily stall adjustments.',
      purchaseSupplierLabel: 'Farm / Wholesale Market',
      purchaseItemLabel: 'Produce Crate / Cereal Sack',
      purchaseDefaultAddToSkus: true,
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
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.51_04ec8c99.jpeg',
    heroAlt: 'Building hardware yard with plywood sheets, PVC pipes and roofing materials',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.51_04ec8c99.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: true,
      area_stock: true,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style'],
      serial_imei_tracking: false,
      batch_lot_expiry: true,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: true,
    },
    customFields: [
      { key: 'material', label: 'Material Type', type: 'select', options: ['Cement / Mortar', 'Granite / Quartz Slab', 'Porcelain / Ceramic Tile', 'Galvanized Steel', 'Treated Timber / Marine Ply', 'uPVC / PPR Pipe', 'Waterproof Paint / Resin'] },
      { key: 'grade_gauge', label: 'Grade / Gauge', type: 'text', placeholder: 'e.g. 32.5R, 42.5N, Gauge 28, Y12' },
      { key: 'dimensions', label: 'Dimensions / Size', type: 'text', placeholder: 'e.g. 60x60cm, 8x4ft x 18mm, 3m Sheet' },
      { key: 'finish_use', label: 'Application / Finish', type: 'text', placeholder: 'e.g. Exterior Matte, Anti-Slip, Heavy Structural' },
    ],
    quickActions: [
      { id: 'bld_add', label: 'Add Yard Material', subtitle: 'Cement, timber, steel & pipes', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Building & Construction', unit: 'piece' } },
      { id: 'bld_pos', label: 'Contractor Dispatch POS', subtitle: 'Cash, M-Pesa & site loads', kind: 'pos_checkout', accent: 'amber' },
      { id: 'bld_boq_quotes', label: 'BOQ, Quotes & Credit', subtitle: 'Contractor accounts, reserves & billing', kind: 'hardware_erp_desk', accent: 'slate', prefill: { sub_tab: 'contractors_boq' } },
      { id: 'bld_cut_units', label: 'Cutting, Units & Dispatch', subtitle: 'm/ft/sqm/m3, offcuts & deliveries', kind: 'hardware_erp_desk', accent: 'slate', prefill: { sub_tab: 'cutting_offcuts' } },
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
      nameLabel: 'Material / Slab / Hardware',
      namePlaceholder: 'e.g. Bamburi Nguvu Cement / Granite Counter Slab / Box Sheet',
      specsLabel: 'Specifications, Gauge & Dimensions',
      specsPlaceholder: 'e.g. 32.5R 50kg Bag / 3m Length · Heavy Gauge 30',
      specSuggestions: ['Gauge / Thickness', 'Dimensions / Length', 'Brand Grade'],
      costLabel: 'Yard Cost',
      priceLabel: 'Yard Price (KES)',
      stockLabel: 'Yard Qty',
      alertLabel: 'Reorder',
      publishLabel: 'Publish Yard Price',
      addButtonLabel: 'Add Material',
      emptyStateCopy:
        'No building materials added yet. Add cement, slabs, tiles, timber, sheets, or pipes with exact material & specification.',
      inventoryHeading: 'Hardware Yard Stock, Material & Spec Ledger',
      inventorySubheading:
        'Specify material grade, slab thickness, gauge, and dimensions against regional hardware yard benchmarks.',
      posHeading: 'Hardware Counter & Contractor Dispatch POS',
      posSubheading:
        'Issue Cash, M-Pesa, or Split receipts for pickup loads and site deliveries.',
      restockHeading: 'Manufacturer & Depot Restock Dispatch',
      restockSubheading:
        'Record lorry deliveries from cement or steel depots and auto-adjust yard selling rates.',
      purchaseSupplierLabel: 'Depot / Quarry / Steel Mill',
      purchaseItemLabel: 'Hardware / Material Delivered',
      purchaseDefaultAddToSkus: true,
      defaultUnit: 'piece',
      unitOptions: ['piece', 'bag', 'slab', 'sheet', 'length', 'box', 'kg', 'unit(s)'],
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
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.42__2__552c9cd8.jpeg',
    heroAlt: 'Glass counter displaying smartphones and tablet computers',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.42__2__552c9cd8.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: true,
      area_stock: false,
      volume_stock: false,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style'],
      serial_imei_tracking: true,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'condition', label: 'Device Condition', type: 'select', options: ['Brand New (Sealed)', 'Refurbished Grade A', 'Ex-UK / Ex-US Clean', 'Open Box Mint'] },
      { key: 'device_specs', label: 'RAM / Storage / CPU', type: 'text', placeholder: 'e.g. 8GB RAM · 256GB SSD · Core i5 11th Gen' },
      { key: 'warranty', label: 'Warranty Cover', type: 'select', options: ['12-Month Warranty', '24-Month Manufacturer', '6-Month Shop Warranty', '3-Month Check Warranty', 'No Warranty'] },
      { key: 'connectivity', label: 'Display / Connectivity', type: 'text', placeholder: 'e.g. 6.6" AMOLED · Dual SIM 5G · Type-C' },
    ],
    quickActions: [
      { id: 'tech_add', label: 'Add Device SKU', subtitle: 'Specs, condition & warranty', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Electronics', unit: 'unit(s)' } },
      { id: 'tech_scan', label: 'Scan IMEI / Box', subtitle: 'Lookup or register device', kind: 'scan_barcode', accent: 'amber' },
      { id: 'tech_pos', label: 'Showroom Receipt POS', subtitle: 'Print warranty receipt', kind: 'pos_checkout', accent: 'slate' },
      { id: 'tech_restock', label: 'Log Distributor Batch', subtitle: 'Phones, laptops & spares', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Electronics', unit: 'unit(s)', expense_mode: 'resale_stock' } },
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
        'No electronics listed yet. Add phones, laptops, TVs, or accessories with RAM, storage, refurbished/new status, and warranty.',
      inventoryHeading: 'Device Inventory, Specs, Condition & Margins',
      inventorySubheading:
        'Log condition (Brand New vs Refurbished), RAM/storage specs, warranty cover, and competitor prices.',
      posHeading: 'Tech Showroom POS & Warranty Receipt',
      posSubheading:
        'Scan box IMEI/UPC or tap device tiles to generate customer receipts cleanly.',
      restockHeading: 'Distributor Tech Stock Intake',
      restockSubheading:
        'Log supplier shipments for phones, laptops, accessories, and smart TVs.',
      purchaseSupplierLabel: 'Tech Importer / Distributor',
      purchaseItemLabel: 'Device / Gadget Batch',
      purchaseDefaultAddToSkus: true,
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
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.42__1__55a8344b.jpeg',
    heroAlt: 'Illuminated sneaker display wall and footwear shelves',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.42__1__55a8344b.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.49_3a79c53c.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.48__1__c972ff2b.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: false,
      area_stock: false,
      volume_stock: false,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style', 'season'],
      serial_imei_tracking: false,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'sub_category', label: 'Apparel Sub-Category', type: 'select', options: ['Thrift', 'Sneakers', 'Official & Leather Shoes', 'Heels & Sandals', 'Menswear', 'Ladies Dresses & Tops', 'Kids Wear', 'Sportswear'] },
      { key: 'sizes_in_stock', label: 'Sizes Available', type: 'text', placeholder: 'e.g. EU 39–44 / S, M, L, XL' },
      { key: 'material', label: 'Fabric / Upper Material', type: 'text', placeholder: 'e.g. Genuine Leather, 100% Cotton, Breathable Mesh' },
      { key: 'colourway', label: 'Colourway', type: 'text', placeholder: 'e.g. Triple White / Navy Blue' },
    ],
    quickActions: [
      { id: 'cls_add', label: 'Add Shoe / Outfit', subtitle: 'EU sizes, fabric & colours', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Clothes & Shoes', unit: 'pair' } },
      { id: 'cls_pos', label: 'Boutique Fit POS', subtitle: 'Checkout pairs & garments', kind: 'pos_checkout', accent: 'amber' },
      { id: 'cls_bale', label: 'Log Bale / Box Arrival', subtitle: 'Restock sizes & styles', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Clothes & Shoes', unit: 'pair', expense_mode: 'resale_stock' } },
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
      purchaseSupplierLabel: 'Boutique Supplier / Bale Yard',
      purchaseItemLabel: 'Shoes / Apparel Batch',
      purchaseDefaultAddToSkus: true,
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
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.42_3412d9e6.jpeg',
    heroAlt: 'Luxury perfume bottles and fashion accessories glass display',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.42_3412d9e6.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.41__2__8e68cbd0.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: false,
      area_stock: false,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style', 'season'],
      serial_imei_tracking: true,
      batch_lot_expiry: true,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'sub_category', label: 'Sub-Category', type: 'select', options: ['Thrift', 'Jewellery', 'Fragrance', 'Make Up', 'Watches', 'Handbags & Clutches', 'Sunglasses', 'Belts & Wallets'] },
      { key: 'material_finish', label: 'Material / Shade / Notes', type: 'text', placeholder: 'e.g. 18K Gold Plated, Oud & Vanilla EDP, Matte Velvet' },
      { key: 'size_volume', label: 'Volume / Dimensions', type: 'text', placeholder: 'e.g. 100ml Bottle, 42mm Dial, Medium Tote' },
      { key: 'packaging', label: 'Packaging & Seal', type: 'select', options: ['Gift Boxed & Sealed', 'Display Pouch', 'Authenticity Card Included', 'Standard Tag'] },
    ],
    quickActions: [
      { id: 'fsh_add', label: 'Add Scent / Bag / Watch', subtitle: 'Set ml, finish & gift seal', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Fashion', unit: 'piece' } },
      { id: 'fsh_pos', label: 'Gift Counter POS', subtitle: 'Quick M-Pesa & Cash checkout', kind: 'pos_checkout', accent: 'amber' },
      { id: 'fsh_scan', label: 'Scan Box Tag', subtitle: 'Quick SKU barcode check', kind: 'scan_barcode', accent: 'slate' },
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
      specsLabel: 'Sub-Category, Volume / Finish & Packaging',
      specsPlaceholder: 'e.g. 100ml EDP Sealed Box · Gold-plated clasp, gift bag',
      specSuggestions: ['ml / Size', 'Material / Finish', 'Gift Boxed'],
      costLabel: 'Cost (KES)',
      priceLabel: 'Boutique Price',
      stockLabel: 'Pieces Left',
      alertLabel: 'Alert',
      publishLabel: 'Publish Accessory',
      addButtonLabel: 'Add Accessory',
      emptyStateCopy:
        'No fashion accessories listed yet. Select a sub-category (Jewellery, Fragrance, Make Up, Bags) and publish items.',
      inventoryHeading: 'Jewellery, Fragrance, Make Up & Accessories Vault',
      inventorySubheading:
        'Tag sub-category, bottle volumes, make-up shades, and gift packaging clearly for shoppers.',
      posHeading: 'Accessory Counter & Gift Checkout',
      posSubheading: 'Complete boutique sales smoothly with M-Pesa, Cash, or Split receipts.',
      restockHeading: 'Fashion & Fragrance Stock Intake',
      restockSubheading: 'Log designer stock arrivals and manage profit margins easily.',
      purchaseSupplierLabel: 'Cosmetics / Fashion Distributor',
      purchaseItemLabel: 'Accessory / Fragrance Batch',
      purchaseDefaultAddToSkus: true,
      defaultUnit: 'piece',
      unitOptions: ['piece', 'ml', 'set', 'pair', 'unit(s)'],
    },
  },
  {
    id: 'Furniture',
    shortLabel: 'Furniture',
    gridLabel: 'Furniture',
    businessSubtitle: 'Custom Builds, Timber BOM & Showroom',
    appTitle: 'Maze® Furniture Workshop',
    heroEyebrow: 'Custom Manufacturing, Timber BOM & Delivery Desk',
    heroHeadline: 'Build custom furniture via BOM & WIP stages, schedule installations & activate warranties.',
    moreTagline: 'Custom Builds, WIP & Warranties',
    moreHeadline: 'Track timber/upholstery specs, workshop WIP stages, delivery crews & job variances live.',
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.49__1__79887e57.jpeg',
    heroAlt: 'Modern sectional sofas in a furniture showroom',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.49__1__79887e57.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.49__2__eea0ede3.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: true,
      area_stock: true,
      volume_stock: false,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style'],
      serial_imei_tracking: true,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: false,
      rental_serialised_assets: true,
    },
    customFields: [
      { key: 'timber_frame', label: 'Primary Timber / Frame', type: 'select', options: ['Solid Mahogany', 'Mvule Hardwood', 'Treated Cypress', 'Kiln-Dried Pine', 'Oak Veneer', 'Powder-Coated Steel', 'MDF High-Gloss'] },
      { key: 'finish_option', label: 'Wood / Frame Finish', type: 'select', options: ['Natural Matte Lacquer', 'Walnut Stain', 'Dark Espresso', 'Clear Satin Varnish', 'High-Gloss PU', 'Matte Black Powder'] },
      { key: 'upholstery', label: 'Upholstery & Swatch Colour', type: 'text', placeholder: 'e.g. Stain-Guard Velvet (Emerald) / Genuine Leather (Tan)' },
      { key: 'dimensions', label: 'Dimensions & Warranty', type: 'text', placeholder: 'e.g. 240cm x 160cm · 12-Month Structural Warranty' },
      { key: 'delivery_note', label: 'Build / Delivery Pipeline', type: 'select', options: ['Ready on Showroom Floor', 'Custom BOM Workshop Order', 'Delivery & Site Installation Required'] },
    ],
    quickActions: [
      { id: 'frn_add', label: 'Add Showroom / Workshop Piece', subtitle: 'Timber, finish & BOM cost', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Furniture', unit: 'piece' } },
      { id: 'frn_pos', label: 'Showroom / Deposit POS', subtitle: 'Full pay or deposit split', kind: 'pos_checkout', accent: 'amber' },
      { id: 'frn_mat', label: 'Log Timber, Foam & Fabric', subtitle: 'Workshop raw materials', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Furniture', unit: 'piece', expense_mode: 'ingredient_supply' } },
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
      codeLabel: 'Piece / BOM Code',
      codePlaceholder: 'FRN-001',
      showBarcode: false,
      barcodeToggleLabel: 'Attach Tag Code',
      nameLabel: 'Furniture Piece / Custom Model',
      namePlaceholder: 'e.g. 5-Seater L-Shape Sofa / 6x6 Mahogany Platform Bed',
      specsLabel: 'Dimensions, Timber, Finish & Upholstery Details',
      specsPlaceholder: 'e.g. 240cm x 160cm · Solid Mahogany frame, walnut stain, stain-guard velvet',
      specSuggestions: ['Dimensions', 'Timber / Frame', 'Finish & Upholstery'],
      costLabel: 'BOM / Build Cost',
      priceLabel: 'Showroom / Quote Price',
      stockLabel: 'Ready Units',
      alertLabel: 'Alert',
      publishLabel: 'Publish Furniture Piece',
      addButtonLabel: 'Add Furniture Piece',
      emptyStateCopy:
        'No furniture pieces listed yet. Add showroom pieces or open the Custom Manufacturing Console to build BOM orders.',
      inventoryHeading: 'Furniture Showroom, Timber BOM & Custom Margins',
      inventorySubheading:
        'Track dimensions, timber/finish/upholstery specs, workshop WIP job costs, and delivery-ready stock.',
      posHeading: 'Showroom Sale & Custom Order Settlement',
      posSubheading:
        'Record full M-Pesa/Cash showroom purchases or custom deposit settlements cleanly.',
      restockHeading: 'Timber, Foam & Upholstery Workshop Intake',
      restockSubheading: 'Log hardwood timber, MDF boards, foam, or finished workshop units into stock.',
      purchaseSupplierLabel: 'Timber Yard / Upholstery Supplier',
      purchaseItemLabel: 'Workshop Material / Piece',
      purchaseDefaultAddToSkus: false,
      defaultUnit: 'piece',
      unitOptions: ['piece', 'set', 'board', 'metre', 'unit(s)'],
    },
  },
  {
    id: 'Home Accessories',
    shortLabel: 'Home & Linen',
    gridLabel: 'Home & Linen',
    businessSubtitle: 'Curtain Rolls, Bedding Sets & Decor',
    appTitle: 'Maze® Home & Linen',
    heroEyebrow: 'Rolls/Metres, Offcut Yield, Bedding Sets & Custom Curtains',
    heroHeadline: 'Sell fabric by roll or metre, track reusable offcuts & size 3x6–7x7 bedding sets cleanly.',
    moreTagline: 'Rolls, Offcuts & Custom Curtains',
    moreHeadline: 'Calculate curtain drops/yield, manage bedding sets & collect custom tailoring deposits.',
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.50_b58ac225.jpeg',
    heroAlt: 'Stacked duvets, bedsheets and pillows on home store shelves',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.50_b58ac225.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.49__3__7197fbea.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: true,
      area_stock: true,
      volume_stock: false,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style', 'season'],
      serial_imei_tracking: false,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'material', label: 'Fabric / Material', type: 'select', options: ['100% Cotton', 'Egyptian Cotton (300TC+)', 'Blackout Velvet', 'Sheer Voile / Organza', 'Natural Linen', 'Soft Microfiber', 'Silk Blend'] },
      { key: 'sell_mode', label: 'Roll / Set Pricing Mode', type: 'select', options: ['Sold by Metre & Full Roll', 'Packaged Bedding Size Set', 'Custom Window Measurements'] },
      { key: 'size_dimensions', label: 'Bed / Roll Width & Length', type: 'text', placeholder: 'e.g. 6x6 King / 280cm Wide x 30m Roll' },
      { key: 'pieces_in_set', label: 'Pieces Breakdown / Pleat', type: 'text', placeholder: 'e.g. 6-Pc Set / Eyelet 2.0x Fullness' },
    ],
    quickActions: [
      { id: 'hom_add', label: 'Add Fabric / Bedding Set', subtitle: 'Rolls, metres & bed sizes', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Home Accessories', unit: 'metre' } },
      { id: 'hom_pos', label: 'Linen & Cut Counter POS', subtitle: 'Sell rolls, cuts & sets', kind: 'pos_checkout', accent: 'amber' },
      { id: 'hom_restock', label: 'Log Fabric Roll / Bale', subtitle: 'Eastleigh & import rolls', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Home Accessories', unit: 'roll', expense_mode: 'resale_stock' } },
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
      codeLabel: 'Roll / Set Barcode',
      codePlaceholder: 'LIN-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Roll / Pack Barcode',
      nameLabel: 'Fabric Roll / Bedding Set',
      namePlaceholder: 'e.g. Turkish Blackout Curtain Roll 280cm / 6x6 Egyptian Duvet Set',
      specsLabel: 'Fabric, Roll Width, Bed Size & Pieces Breakdown',
      specsPlaceholder: 'e.g. 280cm wide · Sold by roll or metre / 6x6 King 6-Pc 300TC',
      specSuggestions: ['Bed / Roll Size', 'Fabric Material', 'Pieces / Fullness'],
      costLabel: 'Cost / Metre or Set (KES)',
      priceLabel: 'Sell Price (KES)',
      stockLabel: 'Metres / Sets Left',
      alertLabel: 'Alert',
      publishLabel: 'Publish Home & Linen Item',
      addButtonLabel: 'Add Home & Linen Item',
      emptyStateCopy:
        'No fabric rolls or bedding sets listed yet. Add curtain rolls by metre, offcuts, or 3x6–7x7 bedding size sets.',
      inventoryHeading: 'Fabric Rolls, Offcuts & Bedding Size Sets',
      inventorySubheading: 'Manage roll/metre lengths, reusable offcut yield, 3x6–7x7 bedding sets & custom curtain tailoring.',
      posHeading: 'Home & Linen Counter Checkout',
      posSubheading: 'Ring up metre cuts, full rolls, bedding sets, and custom order deposits.',
      restockHeading: 'Curtain Roll & Bedding Bale Intake',
      restockSubheading: 'Log new fabric bolts, curtain rolls, or packaged duvet sets into stock.',
      purchaseSupplierLabel: 'Textile Mill / Bale Importer',
      purchaseItemLabel: 'Fabric Roll / Bedding Stock',
      purchaseDefaultAddToSkus: true,
      defaultUnit: 'metre',
      unitOptions: ['metre', 'roll', 'set', 'pair', 'piece', 'unit(s)'],
    },
  },
  {
    id: 'Kitchen',
    shortLabel: 'Kitchen & Sets',
    gridLabel: 'Kitchen',
    businessSubtitle: 'Component Sets, Breakage & Tableware',
    appTitle: 'Maze® Kitchen & Sets',
    heroEyebrow: 'Component-Level Sets, Cost Rollups & Breakage Ledger',
    heroHeadline: 'Track component-level cookware & dinnerware sets, buildable qty & breakage claims.',
    moreTagline: 'Kitchen Sets, Components & Breakage',
    moreHeadline: 'Assemble sets from loose SKUs, compare bundle savings & track breakage write-offs.',
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.56__1__287543aa.jpeg',
    heroAlt: 'Kitchen cookware wall with granite pots, sufurias and casseroles',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.56__1__287543aa.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.56_3a5d6497.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.56__2__4865905f.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: false,
      area_stock: false,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style'],
      serial_imei_tracking: false,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'sub_category', label: 'Kitchen Category', type: 'select', options: ['Cookware & Sufuria Sets', 'Ceramic / Porcelain Dinnerware', 'Cutlery & Knives', 'Glassware & Stemware', 'Serveware & Chafing'] },
      { key: 'material', label: 'Material / Coating', type: 'select', options: ['Die-Cast Granite Non-Stick', 'Stainless Steel 304', 'Bone China / Porcelain', 'Tempered Borosilicate Glass', 'Heavy Cast Aluminium', 'Unbreakable Melamine'] },
      { key: 'pieces_count', label: 'Component Pieces / Sizes', type: 'text', placeholder: 'e.g. 10-Pc Set (20/24/28cm Pots + Lids) / 24-Pc Dinnerware' },
      { key: 'heat_safe', label: 'Heat / Appliance Compatibility', type: 'select', options: ['Gas & Induction Safe', 'Gas, Jiko & Electric', 'Oven & Microwave Safe', 'Dishwasher Safe', 'Fragile Tableware'] },
    ],
    quickActions: [
      { id: 'kit_add', label: 'Add Set or Loose Piece', subtitle: 'Component cost & heat rating', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Kitchen', unit: 'set' } },
      { id: 'kit_pos', label: 'Kitchenware POS', subtitle: 'Sell full sets or loose pcs', kind: 'pos_checkout', accent: 'amber' },
      { id: 'kit_restock', label: 'Log Carton / Breakage Intake', subtitle: 'Cartons & replacement stock', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Kitchen', unit: 'set', expense_mode: 'resale_stock' } },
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
      codeLabel: 'Set / Piece Code',
      codePlaceholder: 'KIT-001',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Box Barcode',
      nameLabel: 'Kitchen Set / Loose Component',
      namePlaceholder: 'e.g. 10-Piece Die-Cast Granite Sufuria Set / 24-Pc Porcelain Dinner Set',
      specsLabel: 'Component Pieces, Coating & Heat Specs',
      specsPlaceholder: 'e.g. Sizes 20–32cm + glass lids · Non-stick granite, gas & induction safe',
      specSuggestions: ['Component Pieces', 'Material / Coating', 'Induction / Fragile'],
      costLabel: 'Component Cost (KES)',
      priceLabel: 'Set / Loose Price (KES)',
      stockLabel: 'Sets / Pcs Left',
      alertLabel: 'Alert',
      publishLabel: 'Publish Kitchenware',
      addButtonLabel: 'Add Kitchen Item',
      emptyStateCopy:
        'No kitchenware listed yet. Add cookware sets, crockery components, or open the Kitchen Sets Desk to build component sets & track breakage.',
      inventoryHeading: 'Kitchen Sets, Loose Components & Breakage Control',
      inventorySubheading: 'Keep component-level stock, loose-vs-set costing, and transit/showroom breakage claims transparent.',
      posHeading: 'Kitchenware Counter & Box Checkout',
      posSubheading: 'Sell assembled cookware/dinnerware sets or loose replacement pieces cleanly.',
      restockHeading: 'Wholesale Cookware Carton & Component Intake',
      restockSubheading: 'Record carton arrivals, loose replacement pots/lids, and per-set retail prices.',
      purchaseSupplierLabel: 'Kamukunji / Cookware Importer',
      purchaseItemLabel: 'Cookware / Crockery Carton',
      purchaseDefaultAddToSkus: true,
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
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.50__1__7037de68.jpeg',
    heroAlt: 'School supplies including scientific calculator, pens, notebooks and geometry set',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.50__1__7037de68.jpeg',
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.50__2__e5cd745a.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: false,
      area_stock: false,
      volume_stock: false,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style', 'season'],
      serial_imei_tracking: true,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    customFields: [
      { key: 'sub_category', label: 'School Category', type: 'select', options: ['CBC Textbooks', 'Set Books & Revision', 'Exercise Books', 'Calculators & Geometry', 'Backpacks & Lunchboxes'] },
      { key: 'grade_level', label: 'CBC Grade / Form', type: 'select', options: ['PP1 – Grade 3', 'Grade 4 – Grade 6', 'Junior School (Gr 7–9)', 'Senior / KCSE', 'All Grades'] },
      { key: 'publisher_brand', label: 'Publisher / Brand', type: 'text', placeholder: 'e.g. KLB, Oxford EA, Longhorn, Casio, Kasuku' },
      { key: 'edition_pages', label: 'Edition / Ruling', type: 'text', placeholder: 'e.g. Revised 2026 CBC · A4 200-Pg Squared' },
    ],
    quickActions: [
      { id: 'sch_add', label: 'Add Textbook / Supply', subtitle: 'CBC grade, publisher & ISBN', kind: 'quick_sku', accent: 'primary', prefill: { category: 'School', unit: 'piece' } },
      { id: 'sch_scan', label: 'Scan ISBN / Barcode', subtitle: 'Fast bookshop lookup', kind: 'scan_barcode', accent: 'amber' },
      { id: 'sch_pos', label: 'Bookshop Term POS', subtitle: 'Process school lists fast', kind: 'pos_checkout', accent: 'slate' },
      { id: 'sch_restock', label: 'Log Publisher Delivery', subtitle: 'Term cartons & books', kind: 'quick_expense', accent: 'slate', prefill: { category: 'School', unit: 'piece', expense_mode: 'resale_stock' } },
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
      purchaseSupplierLabel: 'Publisher / Stationery Depot',
      purchaseItemLabel: 'Books / Stationery Carton',
      purchaseDefaultAddToSkus: true,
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
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.51__2__0e3bfb63.jpeg',
    heroAlt: 'Warmly lit modern event dining and celebration venue',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.51__2__0e3bfb63.jpeg',
    ],
    purchaseMode: 'events_ops',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: true,
      area_stock: true,
      volume_stock: false,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style', 'season'],
      serial_imei_tracking: true,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: true,
    },
    itemModes: ['Event Equipment Hire', 'Event Tickets'],
    customFields: [
      { key: 'event_type', label: 'Event Type', type: 'select', options: ['Wedding & Ruracio', 'Concert / Live Show', 'Corporate & Conference', 'Brunch / Festival', 'Private Party & Kids', 'Church & Community'] },
      { key: 'ticket_tier', label: 'Ticket Tier', type: 'select', options: ['Early Bird', 'Regular', 'VIP', 'VVVIP', 'Group / Corporate Table'], modeFilter: 'Event Tickets' },
      { key: 'age_requirement', label: 'Age Requirement', type: 'select', options: ['All Ages Welcome', '18+ Only (ID Required)', '21+ Only', 'Kids & Family'] },
      { key: 'event_datetime', label: 'Event Date & Time', type: 'text', placeholder: 'e.g. Sat 19 Dec · 2:00 PM – 11:00 PM' },
      { key: 'dress_code', label: 'Dress Code', type: 'select', options: ['Smart Casual', 'All White', 'Black Tie / Formal', 'African Print / Kitenge', 'Casual / Outdoor', 'No Dress Code'] },
      { key: 'capacity_or_gear', label: 'Guest Capacity / Gear Specs', type: 'text', placeholder: 'e.g. 100 Seats · Dome Tent + PA System + Lighting', modeFilter: 'Event Equipment Hire' },
    ],
    quickActions: [
      { id: 'evt_publish', label: 'Publish Event & Seats', subtitle: 'Seats, price, dress code & forecast', kind: 'event_publish_seats', accent: 'primary' },
      { id: 'evt_tickets', label: 'Log Sold Tickets', subtitle: 'Update remaining event slots', kind: 'event_log_tickets', accent: 'amber' },
      { id: 'evt_cost', label: 'Log Setup / Crew Cost', subtitle: 'DJ, MC, decor & sound expense', kind: 'event_setup_cost', accent: 'slate', prefill: { category: 'Events & Planners', unit: 'event', expense_mode: 'event_expense' } },
      { id: 'evt_hire', label: 'Add Equipment / Pass', subtitle: 'Tents, sound or ticket SKU', kind: 'quick_sku', accent: 'slate', prefill: { category: 'Events & Planners', unit: 'booking', item_mode: 'Event Equipment Hire' } },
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
      codeLabel: 'Package / Ticket Code',
      codePlaceholder: 'EVT-001',
      showBarcode: false,
      barcodeToggleLabel: 'Attach Ticket QR',
      nameLabel: 'Event Equipment / Ticket Title',
      namePlaceholder: 'e.g. 100-Guest Dome Tent + Decor OR Nairobi Sunset Live (VIP)',
      specsLabel: 'Venue, Inclusions & Event Timing',
      specsPlaceholder: 'e.g. Seats 100 guests · White draping & transport OR Carnivore Grounds 6PM',
      specSuggestions: ['Guest Capacity', 'Setup Included', 'Venue & Gate'],
      costLabel: 'Setup / Production Cost',
      priceLabel: 'Hire Fee / Ticket (KES)',
      stockLabel: 'Open Dates / Tickets',
      alertLabel: 'Slot Alert',
      publishLabel: 'Publish Package / Ticket',
      addButtonLabel: 'Add Event Listing',
      emptyStateCopy:
        'No event equipment or tickets listed yet. Switch between Event Equipment Hire and Event Tickets to list tents, sound, or tiered passes.',
      inventoryHeading: 'Event Equipment Hire & Ticket Tiers Desk',
      inventorySubheading:
        'Register event gear packages OR publish ticket tiers (VIP/Regular/Early Bird), event type, age rules, event time, and dress code.',
      posHeading: 'Ticket Gate & Booking Deposit Desk',
      posSubheading: 'Record ticket sales, booking deposits, full M-Pesa settlements, and itemized receipts.',
      restockHeading: 'Event Gear, Decor & Crew Cost Log',
      restockSubheading: 'Log crew wages, fuel transport, sound repairs, or linen cleaning expenses without treating them as retail goods.',
      purchaseSupplierLabel: 'Crew / Sound / Venue Vendor',
      purchaseItemLabel: 'Event Production Expense',
      purchaseDefaultAddToSkus: false,
      defaultUnit: 'booking',
      unitOptions: ['ticket', 'booking', 'day', 'event', 'plate', 'set', 'unit(s)'],
    },
  },
  {
    id: 'Utilities & Tools',
    shortLabel: 'Utilities & Tools',
    gridLabel: 'Tools & Gear',
    businessSubtitle: 'Power Tools, Safety & Solar',
    appTitle: 'Maze® Tools & Gear',
    heroEyebrow: 'Workshop Tools, Equipment Rental & Safety Desk',
    heroHeadline: 'Rent serialized tools by hour, day or week, track deposits & servicing alongside counter spares.',
    moreTagline: 'Tool Hire, Serials & Workshop Service',
    moreHeadline: 'Keep technicians and contractors moving with live tool availability, deposits, calibration alerts & counter stock.',
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.50__3__2ba58854.jpeg',
    heroAlt: 'High-visibility reflective safety workwear and utility equipment',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.50__3__2ba58854.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: true,
      area_stock: false,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style'],
      serial_imei_tracking: true,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: true,
    },
    customFields: [
      { key: 'sub_category', label: 'Tool / Utility Type', type: 'select', options: ['Power Tools', 'Hand Tools', 'Safety & PPE', 'Solar & Backup', 'LPG & Cooking Fuel', 'Plumbing & Electrical'] },
      { key: 'power_rating', label: 'Wattage / Rating', type: 'text', placeholder: 'e.g. 850W · 240V · EN471 Class 2' },
      { key: 'size_compatibility', label: 'Size / Fittings', type: 'text', placeholder: 'e.g. 115mm Disc / Size XL / Universal Regulator' },
      { key: 'warranty_spec', label: 'Warranty / Standard', type: 'text', placeholder: 'e.g. 6-Month Tool Warranty · KEBS Certified' },
    ],
    quickActions: [
      { id: 'tls_add', label: 'Add Tool / PPE Gear', subtitle: 'Wattage, safety rating & size', kind: 'quick_sku', accent: 'primary', prefill: { category: 'Utilities & Tools', unit: 'unit(s)' } },
      { id: 'tls_pos', label: 'Tool Counter POS', subtitle: 'Checkout tools & LPG spares', kind: 'pos_checkout', accent: 'amber' },
      { id: 'tls_scan', label: 'Scan Part Barcode', subtitle: 'Verify spares & stock', kind: 'scan_barcode', accent: 'slate' },
      { id: 'tls_restock', label: 'Log Industrial Batch', subtitle: 'Restock workshop spares', kind: 'quick_expense', accent: 'slate', prefill: { category: 'Utilities & Tools', unit: 'unit(s)', expense_mode: 'resale_stock' } },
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
      purchaseSupplierLabel: 'Industrial / Tool Wholesaler',
      purchaseItemLabel: 'Tool / Utility Stock',
      purchaseDefaultAddToSkus: true,
      defaultUnit: 'unit(s)',
      unitOptions: ['unit(s)', 'pair', 'set', 'kg', 'L'],
    },
  },
  {
    id: 'Real Estate',
    shortLabel: 'Real Estate & Property',
    gridLabel: 'Real Estate',
    businessSubtitle: 'Apartments, Houses & Plots',
    appTitle: 'Maze® Real Estate',
    heroEyebrow: 'Rentals, Property Sales & Lettings Desk',
    heroHeadline: 'List monthly rentals, deposits, included utilities, houses & plots with clarity.',
    moreTagline: 'Live Property & Rental Sync',
    moreHeadline: 'Keep rent schedules, unit availability, and viewing leads aligned across Kenya.',
    heroImage: '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.49__3__7197fbea.jpeg',
    heroAlt: 'Bright modern furnished apartment bedroom with clean finishes',
    galleryImages: [
      '/assets/media/WhatsApp_Image_2026-12-01_at_16.50.49__3__7197fbea.jpeg',
    ],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: false,
      area_stock: true,
      volume_stock: false,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'style'],
      serial_imei_tracking: true,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: false,
      rental_serialised_assets: true,
    },
    itemModes: [
      'For Rent (Monthly)',
      'For Sale',
      'Short Stay / Furnished',
      'Commercial / Office',
      'Land & Plot',
    ],
    customFields: [
      {
        key: 'property_type',
        label: 'Apartment / Property Type',
        type: 'select',
        options: [
          'Bedsitter',
          'Studio / Loft',
          '1 Bedroom Apartment',
          '2 Bedroom Apartment',
          '3+ Bedroom Apartment',
          'Maisonette / Townhouse',
          'Villa / Standalone',
          'Shop / Office Space',
          'Residential / Commercial Plot',
        ],
      },
      {
        key: 'location_area',
        label: 'Location / Estate & Road',
        type: 'text',
        placeholder: 'e.g. Kilimani · Argwings Kodhek Rd',
      },
      {
        key: 'floor_level',
        label: 'Floor Level',
        type: 'select',
        options: [
          'Ground Floor',
          '1st Floor',
          '2nd Floor',
          '3rd–5th Floor',
          '6th+ Floor (Lift)',
          'Standalone / Maisonette',
          'Open Land / Plot',
        ],
      },
      {
        key: 'deposit_terms',
        label: 'Deposit Required',
        type: 'text',
        placeholder: 'e.g. 1 Month Rent + Ksh 5,000 Water Deposit',
      },
      {
        key: 'rent_includes',
        label: 'What Rent / Price Includes',
        type: 'text',
        placeholder: 'e.g. Water, Wi-Fi, 24/7 Security, Garbage, Parking',
      },
      {
        key: 'size_bedrooms',
        label: 'Size / Bedrooms & Finish',
        type: 'text',
        placeholder: 'e.g. 2 Bed · Master Ensuite · 1,100 sq ft',
      },
    ],
    quickActions: [
      {
        id: 're_add_rental',
        label: 'Add Rental Unit',
        subtitle: 'Rent, deposit, floor & inclusions',
        kind: 'quick_sku',
        accent: 'primary',
        prefill: {
          category: 'Real Estate',
          unit: 'month',
          item_mode: 'For Rent (Monthly)',
        },
      },
      {
        id: 're_add_sale',
        label: 'List Property For Sale',
        subtitle: 'Houses, apartments & land plots',
        kind: 'quick_sku',
        accent: 'amber',
        prefill: {
          category: 'Real Estate',
          unit: 'property',
          item_mode: 'For Sale',
        },
      },
      {
        id: 're_collect',
        label: 'Collect Rent / Deposit',
        subtitle: 'Record rent or booking M-Pesa payment',
        kind: 'pos_checkout',
        accent: 'slate',
      },
      {
        id: 're_upkeep',
        label: 'Log Caretaking / Repairs',
        subtitle: 'Maintenance, paint & utility bills',
        kind: 'quick_expense',
        accent: 'slate',
        prefill: {
          category: 'Real Estate',
          unit: 'unit(s)',
          expense_mode: 'service_consumable',
        },
      },
    ],
    theme: {
      primaryHex: '#4F46E5',
      primaryHoverHex: '#4338CA',
      gradientCss: 'linear-gradient(135deg, #4F46E5 0%, #6366F1 100%)',
      activeShadowCss: '0 4px 14px rgba(79, 70, 229, 0.34)',
      tintBgCss: 'rgba(238, 242, 255, 0.92)',
      tintBorderCss: '#C7D2FE',
      tintTextHex: '#3730A3',
      heroDarkHex: '#1E1B4B',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(30,27,75,0.94) 0%, rgba(55,48,163,0.82) 55%, rgba(99,102,241,0.28) 100%)',
      heroTaglineColorHex: '#C7D2FE',
    },
    fields: {
      codeLabel: 'Unit / Plot Code',
      codePlaceholder: 'APT-B4',
      showBarcode: false,
      barcodeToggleLabel: 'Attach Title / Plot Ref',
      nameLabel: 'Property / Unit Title',
      namePlaceholder: 'e.g. 2 Bedroom Apartment · Kilimani Heights Unit 4B',
      specsLabel: 'Property Summary & Viewing Hours',
      specsPlaceholder: 'e.g. Balcony, borehole water, DSTV ready, daily viewings 9AM–5PM',
      specSuggestions: ['Deposit Terms', 'Water & Wi-Fi', 'Parking & Security'],
      costLabel: 'Upkeep / Acquisition Cost',
      priceLabel: 'Monthly Rent / Sale Price (KES)',
      stockLabel: 'Available Units / Plots',
      alertLabel: 'Vacancy Alert',
      publishLabel: 'Publish Property',
      addButtonLabel: 'Add Property Listing',
      emptyStateCopy:
        'No rental units or properties listed yet. Add apartments for rent, houses for sale, commercial spaces, or plots with deposit & included utilities.',
      inventoryHeading: 'Active Rentals, Houses & Plots Desk',
      inventorySubheading:
        'Publish apartment type, location, floor level, deposit terms, and what rent includes (water, Wi-Fi, security, parking).',
      posHeading: 'Rent, Deposit & Booking Desk',
      posSubheading: 'Record monthly rent, security deposits, short-stay nights, or plot booking fees.',
      restockHeading: 'Property Maintenance, Repairs & Caretaking Log',
      restockSubheading: 'Track plumbing, painting, security, and agent expenses without mixing into property stock.',
      purchaseSupplierLabel: 'Contractor / Caretaker / Utility',
      purchaseItemLabel: 'Maintenance / Property Expense',
      purchaseDefaultAddToSkus: false,
      defaultUnit: 'month',
      unitOptions: ['month', 'night', 'year', 'sqft', 'acre', 'plot', 'property', 'unit(s)'],
    },
  },
  {
    id: 'ISPs',
    shortLabel: 'ISPs & Fiber',
    gridLabel: 'ISP & Fiber',
    businessSubtitle: 'Home Fiber, WISP & Hotspots',
    appTitle: 'Maze® Fiber & ISP',
    heroEyebrow: 'Broadband Plans, Routers & Bandwidth Desk',
    heroHeadline: 'Manage fiber packages, hotspot vouchers, CPE routers, and estate coverage.',
    moreTagline: 'Live Broadband & Coverage Sync',
    moreHeadline: 'Publish Mbps speeds, FUP policies, installation fees, and covered estates clearly.',
    heroImage: '/assets/media/isp_fiber_hub.jpg',
    heroAlt: 'Kenyan ISP fiber router hub with cyan indicator lights and patch cables',
    galleryImages: ['/assets/media/isp_fiber_hub.jpg'],
    purchaseMode: 'supplies',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: false,
      length_stock: true,
      area_stock: false,
      volume_stock: false,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['style'],
      serial_imei_tracking: true,
      batch_lot_expiry: false,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: true,
    },
    itemModes: [
      'Home Fiber (FTTH)',
      'Wireless / WISP',
      'Public Wi-Fi Hotspot Pass',
      'Business Dedicated Link',
      'Router / CPE & Installation',
    ],
    customFields: [
      {
        key: 'connection_tech',
        label: 'Network Technology',
        type: 'select',
        options: [
          'FTTH Fiber Optic',
          'Fixed Wireless (5GHz / WISP)',
          '4G/5G SIM Router',
          'Mesh Wi-Fi Hotspot',
          'Satellite / Starlink Backhaul',
        ],
      },
      {
        key: 'speed_mbps',
        label: 'Speed Tier (Mbps)',
        type: 'text',
        placeholder: 'e.g. 20 Mbps Down / 10 Mbps Up',
      },
      {
        key: 'data_policy',
        label: 'Data Cap / FUP',
        type: 'text',
        placeholder: 'e.g. Unlimited · No Throttling / 1TB FUP',
      },
      {
        key: 'hardware_cpe',
        label: 'Router & Installation Fee',
        type: 'text',
        placeholder: 'e.g. Free Dual-Band ONT · KES 2,500 Install',
      },
      {
        key: 'coverage_areas',
        label: 'Covered Estates / Towns',
        type: 'text',
        placeholder: 'e.g. Kilimani, Kileleshwa, Lavington, Roysambu',
      },
    ],
    quickActions: [
      {
        id: 'isp_add_plan',
        label: 'Add Fiber / WISP Plan',
        subtitle: 'Mbps speed, estate coverage & fee',
        kind: 'quick_sku',
        accent: 'primary',
        prefill: {
          category: 'ISPs',
          unit: 'month',
          item_mode: 'Home Fiber (FTTH)',
        },
      },
      {
        id: 'isp_add_hotspot',
        label: 'Create Hotspot Pass',
        subtitle: 'Hourly, daily or weekly Wi-Fi voucher',
        kind: 'quick_sku',
        accent: 'amber',
        prefill: {
          category: 'ISPs',
          unit: 'hotspot_pass',
          item_mode: 'Public Wi-Fi Hotspot Pass',
        },
      },
      {
        id: 'isp_collect_sub',
        label: 'Renew Subscriber / Till',
        subtitle: 'Record M-Pesa, card or bank renewal',
        kind: 'pos_checkout',
        accent: 'slate',
      },
      {
        id: 'isp_log_backhaul',
        label: 'Log Bandwidth / Mast Cost',
        subtitle: 'Upstream fiber, tower power & CPE stock',
        kind: 'quick_expense',
        accent: 'slate',
        prefill: {
          category: 'ISPs',
          unit: 'unit(s)',
          expense_mode: 'service_consumable',
        },
      },
    ],
    theme: {
      primaryHex: '#0891B2',
      primaryHoverHex: '#0E7490',
      gradientCss: 'linear-gradient(135deg, #0891B2 0%, #06B6D4 100%)',
      activeShadowCss: '0 4px 14px rgba(8, 145, 178, 0.34)',
      tintBgCss: 'rgba(236, 254, 255, 0.92)',
      tintBorderCss: '#A5F3FC',
      tintTextHex: '#155E75',
      heroDarkHex: '#083344',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(8,51,68,0.94) 0%, rgba(14,116,144,0.82) 55%, rgba(6,182,212,0.28) 100%)',
      heroTaglineColorHex: '#A5F3FC',
    },
    fields: {
      codeLabel: 'Plan / Voucher Code',
      codePlaceholder: 'ISP-20M',
      showBarcode: false,
      barcodeToggleLabel: 'Attach ONT / CPE Serial',
      nameLabel: 'Internet Plan / Equipment Name',
      namePlaceholder: 'e.g. 20 Mbps Unlimited Home Fiber Package',
      specsLabel: 'SLA, Latency & Support Hours',
      specsPlaceholder: 'e.g. 99.5% uptime, static IP optional, same-day estate installation',
      specSuggestions: ['20 Mbps Unlimited', 'Zero Install Fee', '24/7 NOC Support'],
      costLabel: 'Backhaul / CPE Cost',
      priceLabel: 'Plan / Package Price (KES)',
      stockLabel: 'Available Ports / Vouchers',
      alertLabel: 'Low Port / Router Alert',
      publishLabel: 'Publish Plan Live',
      addButtonLabel: 'Add Plan / Hardware',
      emptyStateCopy:
        'No broadband plans or routers listed yet. Add Home Fiber packages, hotspot passes, WISP links, or CPE routers for nearby estates.',
      inventoryHeading: 'Broadband Packages, Hotspot Passes & CPE Desk',
      inventorySubheading:
        'Publish Mbps speeds, FUP policies, router/install terms, and covered Kenyan estates for households comparing local ISPs.',
      posHeading: 'Subscriber Renewals, Installs & Voucher POS',
      posSubheading: 'Bill monthly renewals, hotspot passes, and router installations with eTIMS receipts.',
      restockHeading: 'Upstream Bandwidth, Fiber Splicing & CPE Expenses',
      restockSubheading: 'Log wholesale bandwidth, mast rent, fiber drops, and CPE purchases separately.',
      purchaseSupplierLabel: 'Upstream Carrier / Hardware Supplier',
      purchaseItemLabel: 'Bandwidth / Tower / CPE Expense',
      purchaseDefaultAddToSkus: false,
      defaultUnit: 'month',
      unitOptions: ['month', 'hotspot_pass', 'Mbps', 'install', 'week', 'day', 'unit(s)'],
    },
  },
  {
    id: 'Energy',
    shortLabel: 'Energy, Fuel & Solar',
    gridLabel: 'Energy & Solar',
    businessSubtitle: 'Petroleum, LPG & Solar Systems',
    appTitle: 'Maze® Energy & Solar',
    heroEyebrow: 'Petroleum Forecourt, LPG Depot & Solar Engineering',
    heroHeadline: 'Track fuel pump prices, LPG cylinders, inverters, batteries, and solar installs.',
    moreTagline: 'Fuel, LPG & Solar Sync',
    moreHeadline: 'Publish live pump/LPG rates, kVA solar kits, EPRA compliance, and site installation quotes.',
    heroImage: '/assets/media/energy_solar_fuel.jpg',
    heroAlt: 'Kenyan solar panel canopy station with LPG cylinder rack and hybrid inverters',
    galleryImages: ['/assets/media/energy_solar_fuel.jpg'],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: true,
      area_stock: true,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'style'],
      serial_imei_tracking: true,
      batch_lot_expiry: true,
      fefo_picking: false,
      perishable_shelf_life: false,
      packaging_hierarchy: true,
      rental_serialised_assets: true,
    },
    itemModes: [
      'Petroleum Fuel (PMS / AGO / IK)',
      'LPG Gas Cylinder & Refill',
      'Solar Panels & Inverters',
      'Batteries & Backup Kits',
      'Turnkey Solar Installation',
    ],
    customFields: [
      {
        key: 'energy_sub_category',
        label: 'Energy Sector',
        type: 'select',
        options: [
          'Super Petrol / Diesel / Kerosene',
          'LPG Cooking Gas (6kg / 13kg / 50kg)',
          'Monocrystalline Solar Panels',
          'Hybrid Inverters & MPPT',
          'Lithium LiFePO4 / Gel Batteries',
          'Solar Water Heater / Pump',
          'Engine Oil & Lubricants',
        ],
      },
      {
        key: 'capacity_rating',
        label: 'Capacity / Wattage / Grade',
        type: 'text',
        placeholder: 'e.g. 550Wp Monocrystalline · 5kVA 48V · 13kg LPG · PMS Unleaded',
      },
      {
        key: 'certification_std',
        label: 'EPRA / KEBS Certification',
        type: 'select',
        options: [
          'EPRA Pump / Depot Licensed',
          'KEBS Valve & Seal Certified',
          'EPRA Solar T1–T3 Compliant',
          'IEC 61215 / Tier-1 Panel',
        ],
      },
      {
        key: 'install_deposit_terms',
        label: 'Delivery / Deposit / Mounting',
        type: 'text',
        placeholder: 'e.g. Free regulator check · Roof mounting + breaker box included',
      },
    ],
    quickActions: [
      {
        id: 'eng_add_fuel_lpg',
        label: 'Add Fuel / LPG Price',
        subtitle: 'Per litre pump rate or cylinder refill',
        kind: 'quick_sku',
        accent: 'primary',
        prefill: {
          category: 'Energy',
          unit: 'cylinder',
          item_mode: 'LPG Gas Cylinder & Refill',
        },
      },
      {
        id: 'eng_add_solar',
        label: 'List Solar Kit / Inverter',
        subtitle: 'Panels, LiFePO4 batteries & installs',
        kind: 'quick_sku',
        accent: 'amber',
        prefill: {
          category: 'Energy',
          unit: 'system',
          item_mode: 'Turnkey Solar Installation',
        },
      },
      {
        id: 'eng_forecourt_pos',
        label: 'Forecourt / Depot POS',
        subtitle: 'Pump, cylinder & solar eTIMS till',
        kind: 'pos_checkout',
        accent: 'slate',
      },
      {
        id: 'eng_bulk_tanker',
        label: 'Log Fuel / Solar Restock',
        subtitle: 'Bulk tanker, LPG refills & panels',
        kind: 'quick_expense',
        accent: 'slate',
        prefill: {
          category: 'Energy',
          unit: 'litre',
          expense_mode: 'resale_stock',
        },
      },
    ],
    theme: {
      primaryHex: '#CA8A04',
      primaryHoverHex: '#A16207',
      gradientCss: 'linear-gradient(135deg, #CA8A04 0%, #EAB308 100%)',
      activeShadowCss: '0 4px 14px rgba(202, 138, 4, 0.34)',
      tintBgCss: 'rgba(254, 252, 232, 0.94)',
      tintBorderCss: '#FDE047',
      tintTextHex: '#854D0E',
      heroDarkHex: '#422006',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(66,32,6,0.94) 0%, rgba(133,77,14,0.82) 55%, rgba(234,179,8,0.28) 100%)',
      heroTaglineColorHex: '#FEF08A',
    },
    fields: {
      codeLabel: 'Fuel / Kit SKU',
      codePlaceholder: 'ENG-13KG',
      showBarcode: true,
      barcodeToggleLabel: 'Attach Serial / Cylinder Barcode',
      nameLabel: 'Fuel Grade, Gas Cylinder or Solar Package',
      namePlaceholder: 'e.g. 5kVA Hybrid Solar Backup System (2x 550W + 5.1kWh Lithium)',
      specsLabel: 'Output, Warranty & Safety Specs',
      specsPlaceholder: 'e.g. 5kW MPPT, 6000-cycle LiFePO4 battery, 5-yr inverter warranty, EPRA licensed',
      specSuggestions: ['EPRA Licensed', '5kVA Hybrid Kit', 'KEBS Sealed Cylinder'],
      costLabel: 'Wholesale / Landed Cost',
      priceLabel: 'Pump / Retail / Install Price (KES)',
      stockLabel: 'Litres / Cylinders / Kits Remaining',
      alertLabel: 'Reorder Tank / Stock Level',
      publishLabel: 'Publish Live Rate',
      addButtonLabel: 'Add Energy Product',
      emptyStateCopy:
        'No fuel rates, LPG refills, or solar systems listed yet. Add petrol/diesel pump prices, 6kg/13kg/50kg LPG, or turnkey solar packages.',
      inventoryHeading: 'Petroleum Forecourt, LPG Cylinders & Solar Inventory',
      inventorySubheading:
        'Manage EPRA-aligned fuel rates, LPG refills, monocrystalline panels, hybrid inverters, and installation packages.',
      posHeading: 'Forecourt, LPG & Solar Counter POS',
      posSubheading: 'Process fuel, gas refills, and solar hardware with Band E (8%) or Band B (16%) KRA eTIMS tax.',
      restockHeading: 'Tanker Deliveries, Cylinder Exchange & Solar Procurement',
      restockSubheading: 'Record wholesale fuel tankers, LPG depot loads, solar panels, and battery stock.',
      purchaseSupplierLabel: 'Oil Marketer / LPG Depot / Solar Distributor',
      purchaseItemLabel: 'Fuel, Cylinder Batch or Solar Hardware',
      purchaseDefaultAddToSkus: true,
      defaultUnit: 'litre',
      unitOptions: ['litre', 'cylinder', 'system', 'kit', 'panel', 'kWh', 'set', 'unit(s)'],
    },
  },
  {
    id: 'Wholesalers & Distributors',
    shortLabel: 'Wholesalers & Distributors',
    gridLabel: 'Wholesalers',
    businessSubtitle: 'Depots, Bales, Cartons & Van Routes',
    appTitle: 'Maze® Wholesale & Distribution',
    heroEyebrow: 'Bulk Depots, Sub-Distributors & Route Sales',
    heroHeadline: 'Manage master cartons, MOQs, volume tier pricing, B2B eTIMS invoices, and van loadouts.',
    moreTagline: 'Cartons, Tiers & Route Dispatch',
    moreHeadline: 'Quote bulk carton/pallet breaks, control pending bank transfers before loading, and reconcile van routes.',
    heroImage: '/assets/media/wholesalers_depot_hub.jpg',
    heroAlt: 'Kenyan wholesale distribution warehouse with stacked pallets, FMCG cartons, and delivery truck loading bay',
    galleryImages: ['/assets/media/wholesalers_depot_hub.jpg'],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: true,
      area_stock: true,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'colour', 'style', 'season'],
      serial_imei_tracking: true,
      batch_lot_expiry: true,
      fefo_picking: true,
      perishable_shelf_life: true,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    itemModes: [
      'Master Carton / Case',
      'Bulk Sack / Bale',
      'Pallet / Crate Lot',
      'Van / Route Distribution',
      'Factory / Depot Direct',
    ],
    customFields: [
      {
        key: 'units_per_case',
        label: 'Pack Config (Units / Case)',
        type: 'text',
        placeholder: 'e.g. 12 x 2kg · 24 x 500ml · 1 x 50kg bag',
      },
      {
        key: 'min_order_qty',
        label: 'Minimum Order Qty (MOQ)',
        type: 'text',
        placeholder: 'e.g. 5 Cartons · 3 Bales · 1 Pallet',
      },
      {
        key: 'bulk_tier_discount',
        label: 'Volume Tier Pricing Breaks',
        type: 'text',
        placeholder: 'e.g. 10+ cases -3% · 25+ cases -5% · 50+ pallet -8%',
      },
      {
        key: 'dispatch_mode',
        label: 'Dispatch / Fulfilment Mode',
        type: 'select',
        options: [
          'Depot Pickup (Self-Collect)',
          'Van Route Delivery (Same-Day)',
          'Regional Lorry / County Dispatch',
          'Factory Drop Shipment',
        ],
      },
      {
        key: 'b2b_credit_terms',
        label: 'Trade / Credit Terms',
        type: 'select',
        options: [
          'Cash & Carry (CBD / M-Pesa / PesaLink)',
          'Verified Bank Clearance Only (EFT/RTGS)',
          'Net 7 Days (Registered Duka)',
          'Net 14 Days (Key Account)',
          'Net 30 Days (Institutional / Supermarket)',
        ],
      },
      {
        key: 'batch_lot',
        label: 'Batch / Mill Lot & Expiry',
        type: 'text',
        placeholder: 'e.g. LOT-2026-W48 · Best Before Nov 2027',
      },
    ],
    quickActions: [
      {
        id: 'whs_bulk_quote',
        label: 'Bulk Tier Quote',
        subtitle: 'MOQ, carton breaks & B2B POS load',
        kind: 'wholesale_bulk_quote',
        accent: 'primary',
      },
      {
        id: 'whs_van_load',
        label: 'Van Route Loadout',
        subtitle: 'Dispatch cases, track returns & settle',
        kind: 'wholesale_van_load',
        accent: 'amber',
      },
      {
        id: 'whs_add_carton',
        label: 'Add Master Carton',
        subtitle: 'Log bale/case SKU & tier breaks',
        kind: 'quick_sku',
        accent: 'slate',
        prefill: {
          category: 'Wholesalers & Distributors',
          unit: 'carton',
          item_mode: 'Master Carton / Case',
        },
      },
      {
        id: 'whs_b2b_pos',
        label: 'B2B / Van POS',
        subtitle: 'KRA Buyer PIN, EFT/PesaLink & Credit',
        kind: 'pos_checkout',
        accent: 'slate',
      },
    ],
    theme: {
      primaryHex: '#334155',
      primaryHoverHex: '#1E293B',
      gradientCss: 'linear-gradient(135deg, #334155 0%, #475569 100%)',
      activeShadowCss: '0 4px 14px rgba(51, 65, 85, 0.34)',
      tintBgCss: 'rgba(241, 245, 249, 0.94)',
      tintBorderCss: '#CBD5E1',
      tintTextHex: '#1E293B',
      heroDarkHex: '#0F172A',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(15,23,42,0.94) 0%, rgba(51,65,85,0.84) 55%, rgba(217,119,6,0.28) 100%)',
      heroTaglineColorHex: '#FDE68A',
    },
    fields: {
      codeLabel: 'Depot SKU / Pallet Code',
      codePlaceholder: 'WHS-UNGA-12X2',
      showBarcode: true,
      barcodeToggleLabel: 'Attach Outer Carton EAN-14 / Barcode',
      nameLabel: 'Wholesale Case, Bale or Pallet Line',
      namePlaceholder: 'e.g. Fortified Maize Meal Bale (12 x 2kg)',
      specsLabel: 'Pack Size, MOQ & Tier Summary',
      specsPlaceholder: 'e.g. 12 x 2kg · MOQ 5 bales · 25+ bales -5% · Depot pickup or Van Route',
      specSuggestions: ['12 x 2kg Bale', 'MOQ 5 Cartons', '50+ Pallet Tier -8%'],
      costLabel: 'Factory / Mill Landed Cost (per case)',
      priceLabel: 'Base Wholesale Case Price (KES)',
      stockLabel: 'Cartons / Bales / Sacks in Godown',
      alertLabel: 'Reorder Pallet Threshold',
      publishLabel: 'Publish B2B Wholesale Rate',
      addButtonLabel: 'Add Wholesale Line',
      emptyStateCopy:
        'No wholesale lines in this godown yet. Add master cartons, 50kg sacks, bales, or pallet SKUs with pack sizes and MOQs.',
      inventoryHeading: 'Godown Cartons, Bales & Tiered Wholesale Stock',
      inventorySubheading:
        'Track master cases, MOQs, volume tier breaks, batch/expiry lots, and per-duka unit cost equivalents.',
      posHeading: 'B2B Wholesale, Van Route & Trade POS',
      posSubheading:
        'Issue KRA eTIMS B2B invoices with buyer PIN, PesaLink/EFT settlement status checks, or Net 7/14/30 credit.',
      restockHeading: 'Factory Dispatch, Mill Deliveries & Depot Receiving',
      restockSubheading:
        'Record inbound manufacturer trucks, supplier eTIMS invoices, and landed carton costs.',
      purchaseSupplierLabel: 'Manufacturer / Miller / Primary Importer',
      purchaseItemLabel: 'Inbound Pallet, Bale or Carton Batch',
      purchaseDefaultAddToSkus: true,
      defaultUnit: 'carton',
      unitOptions: ['carton', 'bale', 'sack', 'pallet', 'crate', 'drum', 'kg', 'litre', 'unit(s)'],
    },
  },
  {
    id: 'Agrovet & Farm',
    shortLabel: 'Agrovet & Farm',
    gridLabel: 'Agrovet & Farm',
    businessSubtitle: 'Seeds, Fertilizers, Feeds & Vet Meds',
    appTitle: 'Maze® Agrovet & Farm',
    heroEyebrow: 'Certified Seeds, Fertilizers & Livestock Health',
    heroHeadline: 'Manage DAP/CAN bags, livestock vaccines, dosage specs, batch expiry, and KRA zero-rated farm inputs.',
    moreTagline: 'Crop Nutrition, Vet Meds & Feeds',
    moreHeadline: 'Track NPK/fertilizer bags, livestock withdrawal periods, batch expiries, and seasonal planting demand.',
    heroImage: '/assets/media/agrovet_farm_shop.jpg',
    heroAlt: 'Kenyan agrovet supply shop stocked with certified seeds, fertilizer bags, knapsack sprayers, and animal health products',
    galleryImages: ['/assets/media/agrovet_farm_shop.jpg'],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: false,
      area_stock: false,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'season'],
      serial_imei_tracking: false,
      batch_lot_expiry: true,
      fefo_picking: true,
      perishable_shelf_life: true,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    itemModes: [
      'Fertilizers & Crop Inputs',
      'Certified Seeds & Seedlings',
      'Livestock Feeds & Supplements',
      'Veterinary Meds & Acaricides',
      'Farm Tools & Irrigation',
    ],
    customFields: [
      {
        key: 'crop_or_livestock',
        label: 'Target Crop / Animal',
        type: 'text',
        placeholder: 'e.g. Maize / Dairy Cattle / Layers Poultry',
      },
      {
        key: 'active_ingredient_npk',
        label: 'Active Ingredient / NPK Formula',
        type: 'text',
        placeholder: 'e.g. 18-46-0 DAP · Amitraz 12.5% · Albendazole 10%',
      },
      {
        key: 'dosage_dilution',
        label: 'Dosage / Mixing Rate',
        type: 'text',
        placeholder: 'e.g. 50ml per 20L knapsack · 1 bag per acre',
      },
      {
        key: 'withdrawal_phi_days',
        label: 'Milk / Meat Withdrawal or PHI',
        type: 'text',
        placeholder: 'e.g. Milk 3 days · Harvest PHI 14 days',
      },
      {
        key: 'batch_expiry',
        label: 'PCPB / KVB Batch & Expiry',
        type: 'text',
        placeholder: 'e.g. LOT-AG26 · Exp Dec 2027',
      },
    ],
    quickActions: [
      {
        id: 'agro_pos',
        label: 'Agrovet Counter POS',
        subtitle: 'Ring up bags, doses & sprayers',
        kind: 'pos_checkout',
        accent: 'primary',
      },
      {
        id: 'agro_add_input',
        label: 'Add Farm Input',
        subtitle: 'Log seed, feed, chemical & expiry',
        kind: 'quick_sku',
        accent: 'slate',
        prefill: {
          category: 'Agrovet & Farm',
          unit: 'bag',
          item_mode: 'Fertilizers & Crop Inputs',
        },
      },
      {
        id: 'agro_restock',
        label: 'Log Mill / Distributor Stock',
        subtitle: 'Record Unga Farm Care, Yara & Vet intake',
        kind: 'quick_expense',
        accent: 'amber',
        prefill: {
          category: 'Agrovet & Farm',
          expense_mode: 'resale_stock',
        },
      },
      {
        id: 'agro_barcode',
        label: 'Scan Sacks & Packs',
        subtitle: 'Scan EAN-13 bag or bottle barcode',
        kind: 'scan_barcode',
        accent: 'slate',
      },
    ],
    theme: {
      primaryHex: '#15803D',
      primaryHoverHex: '#166534',
      gradientCss: 'linear-gradient(135deg, #15803D 0%, #22C55E 100%)',
      activeShadowCss: '0 4px 14px rgba(21, 128, 61, 0.34)',
      tintBgCss: 'rgba(240, 253, 244, 0.94)',
      tintBorderCss: '#BBF7D0',
      tintTextHex: '#14532D',
      heroDarkHex: '#052E16',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(5,46,22,0.94) 0%, rgba(21,128,61,0.82) 55%, rgba(16,185,129,0.28) 100%)',
      heroTaglineColorHex: '#86EFAC',
    },
    fields: {
      codeLabel: 'Agro Input / PCPB Code',
      codePlaceholder: 'AGR-DAP-50KG',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Agro Pack Barcode',
      nameLabel: 'Seed, Fertilizer, Feed or Vet Line',
      namePlaceholder: 'e.g. Yara DAP Planting Fertilizer 50kg Bag',
      specsLabel: 'NPK / Dosage & Expiry Notes',
      specsPlaceholder: 'e.g. 18:46:0 · Maize planting · 1 bag/acre · Exp Nov 2027',
      specSuggestions: ['50kg Factory Sealed', 'KEPHIS Certified Seed', '7-Day Milk Withdrawal'],
      costLabel: 'Distributor Cost (KES)',
      priceLabel: 'Farmer Retail Price (KES)',
      stockLabel: 'Bags / Bottles / Packs in Store',
      alertLabel: 'Seasonal Reorder Level',
      publishLabel: 'Publish to Farmer Directory',
      addButtonLabel: 'Add Agrovet Input',
      emptyStateCopy:
        'No agrovet products listed yet. Add certified maize seeds, DAP/CAN fertilizers, dairy meal, dewormers, or sprayers.',
      inventoryHeading: 'Agrovet & Farm Stock Ledger',
      inventorySubheading:
        'Monitor bag counts, vet drug batch expiries, withdrawal warnings, and agricultural VAT-exempt/zero-rated tax rules.',
      posHeading: 'Agrovet Counter & Field POS',
      posSubheading:
        'Sell full 50kg sacks or measured litres/doses with Cash, M-Pesa Till, or cooperative credit.',
      restockHeading: 'Seed House, Fertilizer & Vet Wholesale Receiving',
      restockSubheading:
        'Log incoming deliveries from Kenya Seed, Yara, Unga Farm Care, or Ultravetis.',
      purchaseSupplierLabel: 'Agro Distributor / Manufacturer',
      purchaseItemLabel: 'Inbound Agrovet Input',
      purchaseDefaultAddToSkus: true,
      defaultUnit: 'bag',
      unitOptions: ['bag', '2kg pack', '50kg bag', '25kg bag', 'L', 'ml', 'sachet', 'dose', 'kg', 'unit(s)'],
    },
  },
  {
    id: 'Pharmacy & Chemists',
    shortLabel: 'Pharmacy & Chemists',
    gridLabel: 'Pharmacy / Chemist',
    businessSubtitle: 'OTC Medicines, Rx Dispensary & Care',
    appTitle: 'Maze® Pharmacy & Chemist',
    heroEyebrow: 'PPB-Ready Dispensary, Batch Expiry & Care POS',
    heroHeadline: 'Track active molecules, OTC vs Prescription schedules, batch expiries, and VAT-exempt medicine compliance.',
    moreTagline: 'Dispensary, Batch & OTC Control',
    moreHeadline: 'Manage strips, packs, cold-chain storage alerts, KRA Group A tax-exempt medicines, and fast counter POS.',
    heroImage: '/assets/media/pharmacy_chemist_shop.jpg',
    heroAlt: 'Clean modern Kenyan community pharmacy and chemist dispensary counter with organized medicine shelves',
    galleryImages: ['/assets/media/pharmacy_chemist_shop.jpg'],
    purchaseMode: 'resale',
    allowPhotoUpload: true,
    capabilities: {
      unit_stock: true,
      weight_stock: true,
      length_stock: false,
      area_stock: false,
      volume_stock: true,
      unit_conversions: true,
      variant_matrix: true,
      variant_axes: ['size', 'style'],
      serial_imei_tracking: true,
      batch_lot_expiry: true,
      fefo_picking: true,
      perishable_shelf_life: true,
      packaging_hierarchy: true,
      rental_serialised_assets: false,
    },
    itemModes: [
      'OTC — Over the Counter',
      'Rx — Prescription Only',
      'Supplements & Wellness',
      'Medical Device / First Aid',
      'Mother, Baby & Skincare',
    ],
    customFields: [
      {
        key: 'active_molecule',
        label: 'Generic / Active Molecule',
        type: 'text',
        placeholder: 'e.g. Paracetamol 500mg · Amoxicillin 500mg',
      },
      {
        key: 'strength_form',
        label: 'Strength & Dosage Form',
        type: 'text',
        placeholder: 'e.g. 500mg Tablets · 100ml Suspension Syrup',
      },
      {
        key: 'dispense_schedule',
        label: 'Dispense Classification',
        type: 'select',
        options: [
          'OTC — Over the Counter',
          'Rx — Prescription Only (PPB Verified)',
          'Supplements & Wellness',
          'Medical Device / First Aid',
        ],
      },
      {
        key: 'batch_expiry',
        label: 'Batch Number & Expiry Date',
        type: 'text',
        placeholder: 'e.g. B2608 · Exp Sep 2027',
      },
      {
        key: 'storage_condition',
        label: 'Storage / Cold-Chain Rule',
        type: 'select',
        options: [
          'Cool & Dry (< 25°C)',
          'Refrigerated Cold Chain (2°C – 8°C)',
          'Protect From Direct Light',
        ],
      },
    ],
    quickActions: [
      {
        id: 'phm_pos',
        label: 'Dispensary POS',
        subtitle: 'Dispense strips, packs & eTIMS receipts',
        kind: 'pos_checkout',
        accent: 'primary',
      },
      {
        id: 'phm_add_med',
        label: 'Add Medicine / Item',
        subtitle: 'Log molecule, batch & expiry date',
        kind: 'quick_sku',
        accent: 'slate',
        prefill: {
          category: 'Pharmacy & Chemists',
          unit: 'strip',
          item_mode: 'OTC — Over the Counter',
        },
      },
      {
        id: 'phm_restock',
        label: 'Receive Pharma Wholesaler',
        subtitle: 'Log Phillips, Surgipharm or Dawa batch',
        kind: 'quick_expense',
        accent: 'amber',
        prefill: {
          category: 'Pharmacy & Chemists',
          expense_mode: 'resale_stock',
        },
      },
      {
        id: 'phm_barcode',
        label: 'Scan Medicine Box',
        subtitle: 'Scan pack barcode & verify batch',
        kind: 'scan_barcode',
        accent: 'slate',
      },
    ],
    theme: {
      primaryHex: '#0D9488',
      primaryHoverHex: '#0F766E',
      gradientCss: 'linear-gradient(135deg, #0D9488 0%, #14B8A6 100%)',
      activeShadowCss: '0 4px 14px rgba(13, 148, 136, 0.34)',
      tintBgCss: 'rgba(240, 253, 250, 0.94)',
      tintBorderCss: '#99F6E4',
      tintTextHex: '#115E59',
      heroDarkHex: '#042F2E',
      heroOverlayGradient:
        'linear-gradient(90deg, rgba(4,47,46,0.95) 0%, rgba(13,148,136,0.82) 55%, rgba(20,184,166,0.28) 100%)',
      heroTaglineColorHex: '#5EEAD4',
    },
    fields: {
      codeLabel: 'Chemist SKU / PPB Code',
      codePlaceholder: 'PHM-PCM-500',
      showBarcode: true,
      barcodeToggleLabel: 'Scan Pack EAN / Batch Barcode',
      nameLabel: 'Medicine, Supplement or Medical Supply',
      namePlaceholder: 'e.g. Paracetamol 500mg Caplets (10s Strip)',
      specsLabel: 'Strength, Batch & Schedule Summary',
      specsPlaceholder: 'e.g. OTC · 500mg 10s Strip · Cool & Dry · Exp Nov 2027',
      specSuggestions: ['OTC — 10s Blister Strip', 'Rx — Prescription Required', 'Cold Chain 2–8°C'],
      costLabel: 'Pharma Wholesale Cost (KES)',
      priceLabel: 'Dispensing Price (KES)',
      stockLabel: 'Packs / Strips / Bottles in Stock',
      alertLabel: 'Minimum Stock / Expiry Alert',
      publishLabel: 'Publish to Chemist Directory',
      addButtonLabel: 'Add Pharmacy Item',
      emptyStateCopy:
        'No dispensary items listed yet. Add OTC pain relief, supplements, bandages, BP monitors, or prescription lines with batch expiry.',
      inventoryHeading: 'Dispensary, Batch Expiry & OTC Stock Control',
      inventorySubheading:
        'Keep full packs and blister strips organized with storage conditions, Rx/OTC tags, and KRA eTIMS Tax Band A defaults.',
      posHeading: 'Chemist & Pharmacy Counter POS',
      posSubheading:
        'Fast strip/box checkout via M-Pesa, Cash, or Card with VAT-Exempt pharmaceutical tax breakdown.',
      restockHeading: 'Pharmaceutical Wholesaler Receiving & Input Log',
      restockSubheading:
        'Record inbound batches from licensed pharma distributors with batch lots and expiry dates.',
      purchaseSupplierLabel: 'Licensed Pharma Distributor',
      purchaseItemLabel: 'Medicine / Device Batch',
      purchaseDefaultAddToSkus: true,
      defaultUnit: 'strip',
      unitOptions: ['strip', 'box', 'bottle', 'sachet', 'tube', 'vial', 'pack', 'unit(s)'],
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
    if (v.id.toLowerCase() === lower || v.shortLabel.toLowerCase() === lower || v.gridLabel.toLowerCase() === lower) {
      return v.id;
    }
  }
  if (
    lower.includes('agrovet') ||
    lower.includes('agro-vet') ||
    lower.includes('fertilizer') ||
    lower.includes('pesticide') ||
    lower.includes('livestock') ||
    lower.includes('veterinary') ||
    (lower.includes('farm') && (lower.includes('input') || lower.includes('vet') || lower.includes('feed') || lower.includes('seed')))
  ) {
    return 'Agrovet & Farm';
  }
  if (
    lower.includes('pharmacy') ||
    lower.includes('chemist') ||
    lower.includes('medicine') ||
    lower.includes('dispensary') ||
    lower.includes('medical supply') ||
    lower.includes('prescription')
  ) {
    return 'Pharmacy & Chemists';
  }
  if (lower.includes('hardware') || lower.includes('construct')) return 'Building & Construction';
  if (lower.includes('cloth') || lower.includes('shoe') || lower.includes('apparel')) return 'Clothes & Shoes';
  if (lower.includes('fast food') || lower.includes('restaurant') || lower.includes('cafe')) return 'Food';
  if (lower.includes('grocer') || lower.includes('produce') || lower.includes('farm')) return 'Groceries';
  if (lower.includes('transport') || lower.includes('travel') || lower.includes('sacco')) return 'Travelling & Transport';
  if (lower.includes('salon') || lower.includes('barber') || lower.includes('service')) return 'Services';
  if (lower.includes('event') || lower.includes('ticket')) return 'Events & Planners';
  if (lower.includes('electr') || lower.includes('tech')) return 'Electronics';
  if (lower.includes('jewel') || lower.includes('fashion') || lower.includes('fragrance')) return 'Fashion';
  if (lower.includes('cookware') || lower.includes('cutlery') || lower.includes('kitchen')) return 'Kitchen';
  if (lower.includes('home') || lower.includes('linen') || lower.includes('bed')) return 'Home Accessories';
  if (lower.includes('furn')) return 'Furniture';
  if (lower.includes('school') || lower.includes('book')) return 'School';
  if (lower.includes('tool') || lower.includes('util')) return 'Utilities & Tools';
  if (
    lower.includes('real estate') ||
    lower.includes('property') ||
    lower.includes('apartment') ||
    lower.includes('bedsitter') ||
    lower.includes('maisonette') ||
    lower.includes('letting') ||
    lower.includes('housing') ||
    lower.includes('plot')
  ) {
    return 'Real Estate';
  }
  if (
    lower === 'isp' ||
    lower === 'isps' ||
    lower.includes('internet') ||
    lower.includes('fiber') ||
    lower.includes('fibre') ||
    lower.includes('broadband') ||
    lower.includes('wisp') ||
    lower.includes('hotspot') ||
    lower.includes('wi-fi') ||
    lower.includes('wifi')
  ) {
    return 'ISPs';
  }
  if (
    lower === 'energy' ||
    lower.includes('petrol') ||
    lower.includes('diesel') ||
    lower.includes('fuel station') ||
    lower.includes('kerosene') ||
    lower.includes('solar install') ||
    lower.includes('solar panel') ||
    lower.includes('inverter') ||
    lower.includes('lpg depot')
  ) {
    return 'Energy';
  }
  if (
    lower.includes('wholesal') ||
    lower.includes('distribut') ||
    lower.includes('depot') ||
    lower.includes('cash and carry') ||
    lower.includes('cash & carry') ||
    lower.includes('stockist') ||
    lower.includes('godown') ||
    lower.includes('b2b supply') ||
    lower.includes('sub-distributor')
  ) {
    return 'Wholesalers & Distributors';
  }
  return DEFAULT_BUSINESS_VERTICAL;
}

export function isWholesaleB2bBusiness(
  businessType?: unknown,
  verifiedB2bSupplier?: boolean | null
): boolean {
  if (verifiedB2bSupplier === true) return true;
  const raw = String(businessType || '').trim();
  if (!raw) return false;
  return normalizeBusinessVerticalId(raw) === 'Wholesalers & Distributors';
}

export function isWholesaleB2bListing(listing?: {
  business_type?: string | null;
  verified_b2b_supplier?: boolean | null;
} | null): boolean {
  if (!listing) return false;
  return isWholesaleB2bBusiness(listing.business_type, listing.verified_b2b_supplier);
}

export function isWholesaleB2bAd(ad?: {
  owner_business_type?: string | null;
  verified_b2b_supplier?: boolean | null;
  department?: string | null;
} | null): boolean {
  if (!ad) return false;
  if (ad.verified_b2b_supplier === true) return true;
  if (ad.owner_business_type) {
    return isWholesaleB2bBusiness(ad.owner_business_type, ad.verified_b2b_supplier);
  }
  if (ad.department) {
    return isWholesaleB2bBusiness(ad.department, ad.verified_b2b_supplier);
  }
  return false;
}

export function getBusinessVertical(raw?: unknown): BusinessVerticalConfig {
  const id = normalizeBusinessVerticalId(raw);
  return VERTICAL_MAP.get(id) || BUSINESS_VERTICALS[0];
}

export function getVerticalCapabilities(raw?: unknown): ItemCapabilities {
  return getBusinessVertical(raw).capabilities;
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

export function getVerticalCustomFieldsForItem(
  vertical: BusinessVerticalConfig,
  itemMode?: string
): VerticalCustomField[] {
  return vertical.customFields.filter(
    (f) => !f.modeFilter || !itemMode || f.modeFilter === itemMode
  );
}

export function buildSpecsFromCustomFields(
  customFields?: Record<string, string>,
  fallbackSpecs?: string
): string {
  const entries = Object.entries(customFields || {}).filter(([, val]) => Boolean(val && val.trim()));
  if (entries.length === 0) {
    return (fallbackSpecs || '').trim();
  }
  const summary = entries
    .map(([, val]) => val.trim())
    .slice(0, 6)
    .join(' · ');
  const extra = (fallbackSpecs || '').trim();
  if (!extra) return summary;
  return extra.toLowerCase().includes(entries[0][1].trim().toLowerCase())
    ? extra
    : `${summary} · ${extra}`;
}

export function formatCustomFieldBadges(
  customFields?: Record<string, string>,
  verticalId?: string,
  limit = 6
): Array<{ key: string; label: string; value: string }> {
  if (!customFields) return [];
  const vertical = verticalId ? getBusinessVertical(verticalId) : null;
  const labelMap = new Map(vertical?.customFields.map((f) => [f.key, f.label]) || []);
  const badges: Array<{ key: string; label: string; value: string }> = [];
  for (const [key, rawVal] of Object.entries(customFields)) {
    const value = String(rawVal || '').trim();
    if (!value) continue;
    badges.push({
      key,
      label: labelMap.get(key) || key.replace(/_/g, ' '),
      value,
    });
    if (badges.length >= limit) break;
  }
  return badges;
}

/** Background photo URL for a category's company sign-in page, or null while none is supplied (placeholder: surface colour). */
export function verticalBackgroundImage(verticalId: string): string | null {
  const config = BUSINESS_VERTICALS.find((v) => v.id === verticalId);
  const url = config?.backgroundImage;
  return typeof url === 'string' && url.startsWith('/') ? url : null;
}
