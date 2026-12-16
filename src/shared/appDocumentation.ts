import { BUSINESS_VERTICALS, type BusinessVerticalId } from './businessVerticals.ts';

export interface DocSectionItem {
  id: string;
  category: 'setup' | 'household' | 'business' | 'troubleshooting';
  title: string;
  summary: string;
  steps: string[];
  tips?: string[];
}

export interface BusinessVerticalDocGuide {
  id: BusinessVerticalId;
  title: string;
  idealFor: string;
  inventorySetup: string[];
  purchasesAndExpenses: string;
  posAndOperations: string;
  taxAndComplianceTip: string;
}

export const PLATFORM_AND_GENERAL_DOCS: DocSectionItem[] = [
  {
    id: 'install-platforms',
    category: 'setup',
    title: '1. Installing & Setting Up Maze® (Web, Android & Windows)',
    summary:
      'Use Maze® Household (blue) and Maze® Business (green) on Web, Android APK (<15 MB), Windows Desktop (.exe), and iOS Add-to-Home-Screen with seamless cloud sync.',
    steps: [
      'Web / iPhone / Chrome / Edge: Open Maze® Household (/) or Maze® Business (/business). On Chrome/Edge click "Install App"; on iPhone/iPad Safari tap Share -> Add to Home Screen.',
      'Android APK (<15 MB): Open the official Release Portal from the login screen or Help -> Release Portal, download maze.apk (Household) or maze-business.apk (Business), open the file, and allow "Install unknown apps" for your browser or Files app if prompted.',
      'Windows 10 / 11 Desktop: Download Maze-Setup.exe (Household) or Maze-Business-Setup.exe (Business) and run the installer. Launch the shortcut and sign in to sync your cloud state locally.',
      'Offline & Automatic Sync: Sign in once while online. After that, pantry logs, POS bills, restocks, and edits queue offline on your device and sync automatically when internet returns.',
    ],
    tips: [
      'Never install third-party modified APKs — always download Maze® installers directly from the official Release Portal.',
      'Both Household and Business apps support instant dark/light contrast readability and responsive layouts on 360px+ phones and widescreen desktops.',
    ],
  },
  {
    id: 'accounts-auth-security',
    category: 'setup',
    title: '2. Sign-In, Email OTP, Google Auth, Sessions & Optional E2EE Vault',
    summary:
      'Accounts verify using 6-digit Email OTP codes or Google Sign-In, with full device session controls and optional Zero-Knowledge End-to-End Encryption.',
    steps: [
      'Sign Up or Sign In: Enter a username, email, and password (minimum 8 characters) to receive a 6-digit verification code via email, or click Continue with Google for one-tap verification.',
      'Business Sign-Up: Select Business portal, choose your Business Type card from the 21 categories, set your Kenyan County, searchable Town/Centre (or tap Use GPS Location), enter Exact Street/Stall, and choose an icon or upload a WebP logo (<8 KB).',
      'Manage Connected Devices: Open Settings & Account to rename your username, revoke individual signed-in sessions/devices, inspect sync conflicts, or change your password.',
      'Optional E2EE Vault & Encrypted Backups: In Account Settings, you may enable client-side End-to-End Encryption with a 26-character Recovery Key for private household attachments & vault sync, plus export password-protected .mazebackup archives.',
    ],
    tips: [
      'Write down or print your 26-character Recovery Key if you enable E2EE — if you lose both your password and Recovery Key, encrypted vault records cannot be decrypted by anyone.',
      'Standard Cloud Sync stays active by default if you prefer automatic password reset without managing recovery keys.',
    ],
  },
  {
    id: 'permissions-gps-camera',
    category: 'setup',
    title: '3. Location (GPS) & Camera Permissions Across Platforms',
    summary:
      'Maze® only requests Location or Camera permission when you explicitly tap a GPS or Barcode button — never silently on page load.',
    steps: [
      'Using Location (GPS): Tap "Use GPS Location" (in Consumer Market Prices, Trip Planner, Vendor Sign-Up, or Business Store Info). When prompted by Chrome/Safari, Android, or Windows, tap Allow so Maze® matches the closest Kenyan County & Town automatically.',
      'Manual 4,700+ Area Search: Prefer not to use GPS? Pick any of the 47 Kenyan Counties and type into the searchable Town / Centre picker covering 100+ known towns and estates per county.',
      'Barcode Camera Scanning: Tap Scan Barcode in Household Barcode Radar or Business POS/Inventory to request camera permission for instant EAN/UPC/QR reading (USB handheld scanners also work plug-and-play in Business POS).',
    ],
    tips: [
      'If you previously blocked Location or Camera, see the Troubleshooting tab below for step-by-step re-enable instructions on Chrome, Android, iPhone, and Windows.',
    ],
  },
  {
    id: 'household-pantry-calendar',
    category: 'household',
    title: 'Household: Pantry Stock, Purchases, Calendar Dots & Burn Rates',
    summary:
      'Track every home staple, monitor estimated days left, log purchases, and review your monthly timeline using Maze® color-coded Calendar dots.',
    steps: [
      'Products & Pantry: Add household items with units (kg, L, pack, unit), minimum stock threshold, and estimated depletion cadence so you spot low or out-of-stock essentials early.',
      'Purchases Ledger: Log receipts by item, store name, quantity, unit cost, and date. Purchases automatically replenish pantry stock counts and feed monthly spend charts.',
      'Interactive Calendar Action Button: Tap the Calendar action tab/button to inspect any month. Colored dots highlight daily activity: Blue dot = Bought (purchase recorded), Coral/Red dot = Depleted (item ran out), Green/Emerald dot = Planned Trip or Event.',
      'Tap any calendar date to view the agenda list of items bought, depleted, or trips scheduled on that day.',
    ],
  },
  {
    id: 'household-trips-optimizer',
    category: 'household',
    title: 'Household: Shopping List, Trips, Basket Optimizer & Matatu Fares',
    summary:
      'Build shopping baskets before leaving home, calculate single-store vs 2-store split savings, and estimate Kenyan corridor matatu/bus fares.',
    steps: [
      'Add Needs to Shopping List: Group needed items into named Shopping Trips (e.g. Monthly Dry Goods or Weekend Market Run) and optionally pick a target trip date.',
      'Basket Optimizer: Open Market Prices -> Basket Optimizer to compare verified store stock around your selected County/Town. Maze® calculates the cheapest single-store option vs a 2-store split (factoring travel trade-offs) and highlights out-of-stock items.',
      'Kenyan Route Fare Estimator: When creating or editing a trip, choose Origin and Destination Towns across any of the 47 counties plus travel mode (Matatu, Bus, Bodaboda, Personal Car) to estimate one-way/round-trip transport costs before checking out.',
      'Complete Trip to Purchases: Mark a shopping trip done to convert checked basket items directly into Purchases and update pantry stock in one click.',
    ],
  },
  {
    id: 'household-prices-radar-comms',
    category: 'household',
    title: 'Household: Live Vendor Prices, Community Guide, Promotions & Messages',
    summary:
      'Distinguish verified business shelf listings from unverified community price benchmarks, browse Promotions & Offers, scan barcodes, track habits/events, and chat privately with vendors.',
    steps: [
      'Verified Vendor Prices vs Unverified Market Guide: Listings tagged with a verified store badge come directly from live Maze® Business merchants (showing location, stock badge, and optional photo). Unlisted Kenyan catalog items display community/unverified reference prices until businesses log or verify them.',
      'Promotions & Offers Action Pill: Tap "Promotions & Offers" on the Prices screen to browse active store specials and seasonal deals. Sponsored cards remain compact until clicked to inspect offer rules and message the seller.',
      'Barcode Radar: Scan any product barcode on the shelf to compare nearby verified store prices, catalog benchmarks, and community submissions.',
      'Habits, Events & Direct Messaging: Track personal habits by day, discover local Kenyan events, and initiate private inquiries directly with vendors from any listing (vendors cannot message consumers uninvited, and cannot view your private household budget).',
    ],
  },
  {
    id: 'business-workspaces-location',
    category: 'business',
    title: 'Business: Choosing Your Vertical Mini-App & Setting Up Shop Identity',
    summary:
      'Maze® Business provides 21 specialized workspaces tailored to Kenyan retail, food, transport, services, health, agriculture, energy, connectivity, and property.',
    steps: [
      'Switch Business Type Anytime: Open More -> Business Type Grid to switch between all 21 workspaces without losing core shop credentials or billing history.',
      'Set Shop Location (Required for Public Shelf): Pick County, search Town/Centre (or tap Use GPS Location), enter Exact Street/Building/Stall, and add an optional Contact Phone, Till/Paybill, and Bank Hint.',
      'Store Icon / WebP Logo: Pick one of 33 crisp gradient store emblems (zero extra storage) or upload a custom photo — Maze® automatically compresses it to <8 KB WebP for fast loading on Vendor Prices and Messages.',
    ],
  },
  {
    id: 'business-pos-payments-etims',
    category: 'business',
    title: 'Business POS: Multi-Payment Checkout, Cart Queue, Credit Ledger & KRA eTIMS',
    summary:
      'Queue scanned barcodes or manual codes into one customer cart, settle across Cash, M-Pesa, Card, QR, or Bank Transfer, manage credit customers, close Z-Reports, and stay KRA eTIMS ready.',
    steps: [
      'Queue to Customer Cart: Scan barcodes via USB scanner or camera, search SKUs, or type the SKU/reference code. Items queue into a single multi-line cart for one combined receipt.',
      'Accept All Kenyan Payment Rails: Choose Cash (auto change calculator), M-Pesa Express STK Push or match Unclaimed C2B Till payments, Card / PDQ ECR terminal, Mobile Wallet QR, Direct Bank Transfer (PesaLink / EFT / RTGS with Pending vs Verified settlement tracking), Split Payment across multiple rails, or Customer Credit with phone number & due date.',
      'KRA eTIMS OSCU / VSCU & Tax Bands: Open Tax & eTIMS Settings to choose OSCU (continuous online) or VSCU (virtual store unit), enter your Business KRA PIN / Branch ID / Device Serial, and apply Finance Act Tax Bands (A Exempt, B 16% VAT, C 0% Zero-Rated, D Non-VAT, E 8% Reduced) automatically by category or per-SKU override.',
      'Shifts, Z-Reports & Staff Till Lock: Open/close cashier shifts, record petty-cash movements, print A4 or 80mm thermal Z-Reports, and create 4-digit Cashier Lock PINs so counter attendants check out customers cleanly without seeing private profit margins or wholesale costs.',
    ],
  },
  {
    id: 'business-plans-safeguards-erp',
    category: 'business',
    title: 'Business Plans, Promotions, Commercial Safeguards & Read-Only ERP Sync',
    summary:
      'Manage subscription tiers, publish M-Pesa Express promotions, protect commercial stock data with safety buffers & visibility shields, and connect batch ERP exports.',
    steps: [
      '30-Day Growth Trial & Plans: Every new business starts with a 30-day Growth Trial. Compare Free, Starter, Growth, Business, and Enterprise plans under More -> Plans & Billing. Renew via M-Pesa Express STK, Till/Paybill, Cash, or Bank Transfer.',
      '7-Day Grace Period & Safe Downgrade: If a paid plan expires, a 7-day grace window keeps editing active before reverting to Free. Any SKUs above the Free vertical limit are simply frozen read-only (never deleted).',
      'Commercial Safeguards: Configure Stock Safety Buffer (withholds buffer units so you never oversell shelf displays), Stock Display Mode (Exact vs Relative High/Low/Out-of-Stock badges), and Price Visibility Shield (All Kenya, Radius km, Nearby Shoppers, or Private POS-Only).',
      'Promotions & Read-Only ERP Connectors: Publish Sponsored Promotions via M-Pesa Express STK push, or configure read-only scheduled batch sync (Odoo, ERPNext, Microsoft Dynamics, or CSV batch import) so external systems never read Maze® private margins.',
    ],
  },
  {
    id: 'troubleshoot-gps',
    category: 'troubleshooting',
    title: 'GPS / "Use GPS Location" Not Working or Permission Denied',
    summary: 'How to restore Location access on Chrome/Edge, Android APK, iPhone Safari, and Windows Desktop.',
    steps: [
      'Android App (.apk): Open phone Settings -> Apps -> Maze® (or Maze® Business) -> Permissions -> Location -> Allow only while using the app. Also make sure your phone Quick Settings Location / GPS toggle is ON.',
      'Windows Desktop (.exe): Open Windows Settings -> Privacy & security -> Location -> turn ON "Location services" and "Let desktop apps access your location", then click Use GPS Location in Maze® again.',
      'Chrome / Edge / Brave Browser: Click the lock/tune icon to the left of the address bar -> Site settings -> Location -> Allow, then reload or tap the GPS button.',
      'iPhone / iPad Safari: Open iOS Settings -> Privacy & Security -> Location Services -> Safari Websites -> While Using the App.',
      'Immediate Workaround: You can always select any of the 47 Counties and search over 4,700 Kenyan towns/estates manually without GPS.',
    ],
  },
  {
    id: 'troubleshoot-android-camera-offline',
    category: 'troubleshooting',
    title: 'Android APK Install, Barcode Camera, Offline Sync Conflicts & PIN Recovery',
    summary: 'Quick answers for app installation warnings, scanner camera permissions, sync conflicts, and forgotten passwords/PINs.',
    steps: [
      'Android "Install Unknown Apps" or Play Protect Prompt: Because our compact APK installs directly from our official Release Portal, tap Settings -> Allow from this source for Chrome/Files, verify the publisher filename (maze.apk / maze-business.apk), and tap Install anyway if Play Protect shows an unrecognised-source notice.',
      'Barcode Camera Black or Denied: Grant Camera permission in browser Site Settings or Android App Info -> Permissions -> Camera. Ensure no other app is holding the camera.',
      'Sync Conflicts Banner: If two devices edited the same record offline before syncing, open Account Settings -> Sync Conflicts and choose "Keep My Version" or "Keep Cloud Version" for each conflicted entry.',
      'Forgot Password or Recovery Key: Click Forgot Password on Login to verify a 6-digit email OTP reset. If you enabled optional E2EE, enter your 26-character Recovery Key to re-wrap your vault key cleanly.',
      'Forgotten 4-Digit Cashier PIN: The store owner opens Business -> More -> Staff & Cashier PINs to reset or revoke any staff PIN immediately.',
    ],
  },
];

export const BUSINESS_VERTICAL_GUIDES: Record<BusinessVerticalId, BusinessVerticalDocGuide> = {
  Shopping: {
    id: 'Shopping',
    title: 'Retail Shop, Supermarket & Minimart',
    idealFor: 'Minimarts, convenience stores, estate shops, and multi-aisle supermarkets.',
    inventorySetup: [
      'Enter SKU / Barcode (scan directly with USB scanner or phone camera) and Product Name.',
      'Fill custom fields: Pack Size / Weight (e.g. 2kg, 500ml), Variant / Flavour, Seal / Grade (Sealed Factory Pack, Refill Pouch, Wholesale Carton, Single Unit), and Aisle / Shelf.',
      'Pick default unit (unit(s), kg, L, ml, pack, carton), set Cost, Sell Price, Stock Count, Reorder Alert, and toggle Public to publish to local shoppers.',
    ],
    purchasesAndExpenses:
      'Operates in Resale Stock mode: logging wholesale restock deliveries automatically increases SKU stock quantities, updates weighted landed cost, and captures supplier KRA PIN / VAT invoice details for eTIMS.',
    posAndOperations:
      'Use Counter Till POS to scan customer baskets rapidly into one queued cart, issue combined Cash/M-Pesa/Card/QR receipts, enable Stock Safety Buffers so shelf displays never over-commit, and assign 4-digit Cashier Lock PINs for till staff.',
    taxAndComplianceTip:
      'Uses Retail Shopping category tax templates: B (16% VAT) default with automatic or per-SKU E (8%), C (0% zero-rated basic staples), or A (Exempt) overrides.',
  },
  Services: {
    id: 'Services',
    title: 'Services, Salons, Barbers & Care Studios',
    idealFor: 'Hair salons, barbershops, spas, nail studios, clinics, repair technicians, and cyber/consulting desks.',
    inventorySetup: [
      'Log services instead of retail boxes: enter Service Code and Service / Treatment Name (e.g. Knotless Braids, Executive Cut, Beard Trim).',
      'Fill custom fields: Session Duration, Service Type, Booking Style (Walk-in, Appointment, Home Call), and What Is Included.',
      'Use Service Fee (KES) and Daily Slots (default unit: session / hour / booking / visit) instead of physical stock.',
    ],
    purchasesAndExpenses:
      'Operates in Salon / Service Supplies mode: logging purchases (shampoos, braids, blades, oils, sterilizers, consumables) records business operating expenses by default without cluttering your public service booking menu.',
    posAndOperations:
      'Use Chair Checkout to bill services, add tips/notes, settle via Cash or M-Pesa STK/Till, track daily slots/stylist output in Business Summary, and close end-of-day shift Z-Reports.',
    taxAndComplianceTip:
      'Services default to standard VAT Band B (16%) or D (Non-VAT if below registration threshold), editable in Tax & eTIMS Settings.',
  },
  'Travelling & Transport': {
    id: 'Travelling & Transport',
    title: 'Travelling, Matatu SACCOs, Shuttles & Logistics',
    idealFor: 'Matatu SACCOs, inter-county bus/shuttle companies, car hire, and courier routes.',
    inventorySetup: [
      'Enter Route Code and Route / Corridor (e.g. Nairobi CBD -> Nakuru, Mombasa -> Malindi).',
      'Fill custom fields: Route Corridor, Vehicle Seats, Departure Time, Estimated ETA, and Boarding Stage (default units: seat, trip, parcel, day, km).',
      'Set Fare per Seat (KES) and Open Seats, then toggle Public so travelers on Maze® Household see live route fares & departure stages.',
    ],
    purchasesAndExpenses:
      'Operates in Fleet & SACCO Expenses mode: log Fleet Dispatches with Vehicle Plate Number, Driver Name, Route, Departure Time, ETA, Seats Booked, Fuel Cost, Driver Commission (fixed or %), Maintenance Costs, and Stage/Stop Fees directly inside Fleet Dispatch & Expenses.',
    posAndOperations:
      'Issue Stage Tickets at booking desks, reconcile dispatch net profit (Passenger Revenue minus Fuel, Commission, Maintenance & Stage Subscriptions), and track parcels alongside seats.',
    taxAndComplianceTip:
      'Public passenger road transport typically falls under Exempt (Band A) where applicable under Kenya VAT rules, while courier parcels / vehicle hire can be set to Band B (16%). Verify with your SACCO accountant.',
  },
  Food: {
    id: 'Food',
    title: 'Food, Restaurants, Cafes & Fast Food',
    idealFor: 'Hotels, vibandas, cafes, bakeries, coffee bars, juice parlours, and takeaway kitchens.',
    inventorySetup: [
      'Add prepared dishes by Menu Code and Menu Dish / Meal / Drink (not raw tomatoes or flour!).',
      'Fill custom fields: Serves (Pax), Flavour / Spice Level, Allergens (Nuts, Dairy, Gluten, Eggs, etc.), Prep Time, and Dietary Tag (Halal, Vegan, Vegetarian).',
      'Pick culinary units (plate, bowl, combo, platter, cup, 500ml) and set Menu Price + Daily Servings Ready.',
    ],
    purchasesAndExpenses:
      'Operates in Kitchen Ingredients mode: logging raw kitchen purchases (cooking oil, maize flour, meat, milk, spices, charcoal, packaging) records kitchen supply costs immediately while keeping "Add to Public Menu" OFF by default so raw ingredients never leak onto your customer menu.',
    posAndOperations:
      'Use Kitchen Order POS to queue food & drink plates together, mark dine-in/takeaway notes, accept M-Pesa/Cash/Card/QR, and inspect real plate gross margins against ingredient spending.',
    taxAndComplianceTip:
      'Prepared restaurant meals apply standard Tax Band B (16%) where VAT-registered; raw zero-rated/exempt ingredient purchases can be logged with supplier PIN & eTIMS invoice numbers.',
  },
  Groceries: {
    id: 'Groceries',
    title: 'Fresh Groceries, Produce Vendors, Eggs & Cereals',
    idealFor: 'fresh-produce market stalls, green grocers, dairy/egg depots, cereal shops, and butcheries.',
    inventorySetup: [
      'Add produce by Crate / Batch Code and Produce / Cereal Name.',
      'Fill custom fields: Farm Origin (e.g. Kinangop, Mwea, Kiambu), Grade / Harvest, and Tray / Bag Pack using kg, tray, bunch, debe, or sack.',
      'Publish daily stall prices to Household shoppers nearby.',
    ],
    purchasesAndExpenses:
      'Operates in Fresh Market Intake mode: choose whether a wholesale produce-market or farm purchase replenishes public shelf weight (default for produce & grains) or records spoilage/ice/packaging supplies.',
    posAndOperations:
      'Use Stall Quick Checkout for fast weighted (kg/debe) or tray billing, record customer credit for regular neighbours, and update morning farm prices in seconds.',
    taxAndComplianceTip:
      'Unprocessed agricultural produce, raw cereals, milk, and fresh eggs carry automatic Exempt (A) or Zero-Rated (C) defaults under Kenya Finance Act templates.',
  },
  'Building & Construction': {
    id: 'Building & Construction',
    title: 'Building, Timber, Steel & Hardware Yards',
    idealFor: 'Hardware stores, cement depots, steel yards, timber merchants, plumbing & paint suppliers.',
    inventorySetup: [
      'Enter Yard Code / Barcode and Material / Slab / Hardware name (e.g. Bamburi Nguvu 32.5N, Cabro 60mm, D12 Ribbed Bar).',
      'Fill custom fields: Material Type, Grade / Gauge, Dimensions / Size, and Application / Finish using piece, bag, slab, sheet, length, or box.',
    ],
    purchasesAndExpenses:
      'Resale Depot Intake: log lorry deliveries (bags of cement, tonnes of steel, bundles of iron sheets) to replenish yard stock and update weighted unit costs.',
    posAndOperations:
      'Contractor Dispatch POS supports bulk quotes, PesaLink/EFT Bank Transfer verification (Pending -> Verified clearing), contractor customer credit ledgers with due dates, and safety buffers for reserved site orders.',
    taxAndComplianceTip:
      'Hardware and construction materials default to Band B (16% VAT) with full KRA eTIMS buyer PIN capture on contractor invoices.',
  },
  Electronics: {
    id: 'Electronics',
    title: 'Electronics, Phones, Laptops & Tech',
    idealFor: 'Phone shops, laptop resellers, computer repair counters, CCTV installers, and audio dealers.',
    inventorySetup: [
      'Enter Model / IMEI / Barcode and Device / Gadget Model.',
      'Fill custom fields: Device Condition (Brand New Sealed, Certified Refurbished, Ex-UK / Used), RAM / Storage / CPU specs, Warranty Cover (e.g. 12 Months), and Display / Connectivity.',
    ],
    purchasesAndExpenses:
      'Resale Distributor Intake: record distributor box batches or refurbished device intakes with serial/IMEI notes and landed cost.',
    posAndOperations:
      'Scan box IMEIs/barcodes into Showroom Receipt POS, record Customer KRA PIN for business buyers, take Card ECR / Bank Transfer / M-Pesa payments, and print clear warranty-ready receipts.',
    taxAndComplianceTip:
      'Consumer electronics default to Band B (16% VAT). Record serial/IMEI in receipt notes or item codes for warranty traceability.',
  },
  'Clothes & Shoes': {
    id: 'Clothes & Shoes',
    title: 'Clothes, Sneakers, Mitumba & Footwear',
    idealFor: 'Shoe boutiques, thrift/mitumba bale traders, kids wear, menswear, and ladies boutiques.',
    inventorySetup: [
      'Enter Style / Barcode and Shoe / Garment Style.',
      'Fill custom fields: Apparel Sub-Category, Sizes Available (e.g. EU 38–44 or S/M/L/XL), Fabric / Upper Material, and Colourway using pair, piece, set, or pack.',
    ],
    purchasesAndExpenses:
      'Bale & Box Arrival mode: record distributor cartons or sorted mitumba bales and map sellable pairs/garments directly to live stock.',
    posAndOperations:
      'Use Boutique Fit POS for fast multi-item size/colourway checkouts, publish crisp compressed photos to Vendor Prices, and run seasonal clearance Promotions & Offers.',
    taxAndComplianceTip:
      'Apparel & footwear default to standard Band B (16%) or Non-VAT Band D for small unregistered micro-boutiques.',
  },
  Fashion: {
    id: 'Fashion',
    title: 'Fashion Accessories, Perfume & Jewellery',
    idealFor: 'Perfume boutiques, watch counters, handbags, eyewear, cosmetics, and fine jewellery.',
    inventorySetup: [
      'Enter Tag / Barcode and Accessory / Fragrance Name.',
      'Fill custom fields: Sub-Category (Jewellery, Fragrance / Perfume, Make-Up, Handbags, Watches, Eyewear), Material / Shade / Notes, Volume / Dimensions (e.g. 100ml EDP), and Packaging & Seal.',
    ],
    purchasesAndExpenses:
      'Resale Intake tracks boxed fragrances, decant bottles, and accessory lots with unit cost & margin protection.',
    posAndOperations:
      'Use Gift Counter POS for mixed gift bundles, Wallet QR / M-Pesa / Card payments, and custom store badges in Customer Chat.',
    taxAndComplianceTip:
      'Fragrances, cosmetics, and jewellery carry standard Band B (16% VAT) defaults where VAT-registered.',
  },
  Furniture: {
    id: 'Furniture',
    title: 'Furniture & Timbercraft Workshops',
    idealFor: 'Ngong Road / Mombasa Road showrooms, sofa makers, office furniture dealers, and custom carpenters.',
    inventorySetup: [
      'Enter Showroom Code and Furniture Piece Name (e.g. 5-Seater L-Sofa, 6x6 Mahogany Bed).',
      'Fill custom fields: Timber / Frame (Mvule, Mahogany, Cypress, Steel), Upholstery / Finish, Dimensions, and Availability / Custom Lead.',
    ],
    purchasesAndExpenses:
      'Logs finished showroom pieces OR workshop raw inputs (timber, high-density foam, velvet fabric, varnish) by choosing Resale vs Workshop Supplies.',
    posAndOperations:
      'Showroom / Deposit POS lets you record customer deposits via customer credit or Bank PesaLink transfers and settle remaining balances upon delivery.',
    taxAndComplianceTip:
      'Manufactured furniture defaults to Band B (16% VAT); deposit/balance receipts remain linked to the customer ledger.',
  },
  'Home Accessories': {
    id: 'Home Accessories',
    title: 'Home Accessories, Bedding & Curtains',
    idealFor: 'Duvet shops, curtain & sheer tailors, carpets/rugs, wall mirrors, and interior decor stores.',
    inventorySetup: [
      'Enter Linen / Barcode and Bedding / Home Item.',
      'Fill custom fields: Material / Fabric (e.g. 100% Cotton, Turkish Sheer), Origin / Source, Bed / Curtain / Mirror Size (4x6, 5x6, 6x6, Window width), and Pieces in Set.',
    ],
    purchasesAndExpenses:
      'Bale & Roll Intake updates set/metre counts while keeping supplier wholesale rates completely private.',
    posAndOperations:
      'Linen Counter POS supports per-metre curtain cuts or complete duvet sets, mobile/bank checkouts, and shopper chats about custom curtain measurements.',
    taxAndComplianceTip:
      'Standard retail Band B (16%) default; editable per SKU if needed.',
  },
  Kitchen: {
    id: 'Kitchen',
    title: 'Cookware, Cutlery & Crockery',
    idealFor: 'Kitchenmart shops, sufurias/granite cookware dealers, dinner sets, flasks, and hotel crockery.',
    inventorySetup: [
      'Enter Box / Barcode and Cookware / Cutlery / Crockery name.',
      'Fill custom fields: Kitchen Category (Cookware, Cutlery, Crockery, Serveware), Material / Coating (Cast Iron, Granite Non-Stick, Stainless Steel, Porcelain), Pieces / Sizes, and Heat / Appliance Compatibility (Gas, Induction, Oven, Dishwasher).',
    ],
    purchasesAndExpenses:
      'Carton Intake updates set or dozen stock and weighted landed costs automatically.',
    posAndOperations:
      'Kitchenware POS bills mixed sets and single spoons/plates quickly with warranty/care notes on receipts.',
    taxAndComplianceTip:
      'Standard retail Band B (16%) default.',
  },
  School: {
    id: 'School',
    title: 'School, CBC Bookshops & Stationery',
    idealFor: 'Textbooks, CBC revision guides, exercise books, school bags, uniforms, and lab supplies.',
    inventorySetup: [
      'Enter ISBN / Barcode and Book / Stationery Item.',
      'Fill custom fields: School Category, CBC Grade / Form, Publisher / Brand (KLB, Moran, Oxford, Kartasi), and Edition / Ruling.',
    ],
    purchasesAndExpenses:
      'Publisher Delivery mode logs term-opening carton deliveries (books, reams, geometry sets) directly into shelf inventory.',
    posAndOperations:
      'Bookshop Term POS scans ISBN barcodes rapidly into parent shopping carts, prints itemized school receipts, and lets parents verify book availability before travelling.',
    taxAndComplianceTip:
      'Printed educational textbooks carry automatic Exempt / Zero-Rated Kenya Finance Act tax templates (while commercial stationery/bags keep Band B 16% VAT) — verify per SKU in Tax Overrides.',
  },
  'Events & Planners': {
    id: 'Events & Planners',
    title: 'Events, Venues, Equipment Hire & Ticketing',
    idealFor: 'Event organizers, festival promoters, tent & PA hire firms, wedding planners, and catering setups.',
    inventorySetup: [
      'Switch cleanly between two Item Modes: Event Equipment Hire (tents, chairs, PA systems, lighting) or Event Tickets (Early Bird, Regular, VIP, VVIP passes).',
      'Fill custom fields: Event Type, Ticket Tier, Age Requirement (e.g. 18+, All Ages), Event Date & Time, Dress Code, and Guest Capacity / Gear Specs.',
    ],
    purchasesAndExpenses:
      'Operates in Setup / Crew Operations mode: log stage setup, generator fuel, security, DJ/MC fees, and tent transport expenses without creating fake public tickets.',
    posAndOperations:
      'Publish Events directly to Maze® Household Events Directory, log sold passes/bookings, boost priority placement via M-Pesa Express, and inspect net event profitability after production costs.',
    taxAndComplianceTip:
      'Event management & commercial ticketing default to Band B (16%); charitable/exempt cultural passes can use Band A per KRA rules.',
  },
  'Utilities & Tools': {
    id: 'Utilities & Tools',
    title: 'Utilities, Power Tools & Safety Gear',
    idealFor: 'Power tool shops, welding & PPE safety gear dealers, borehole/plumbing utilities, and workshop supplies.',
    inventorySetup: [
      'Enter Part / Barcode and Tool / Safety Gear Name.',
      'Fill custom fields: Tool / Utility Type, Wattage / Rating, Size / Fittings, and Warranty / Standard (KEBS / EN).',
    ],
    purchasesAndExpenses:
      'Industrial Batch Intake updates stock counts, landed costs, and supplier VAT PINs for commercial hardware buyers.',
    posAndOperations:
      'Tool Counter POS supports barcode scanning, corporate KRA PIN capture for site invoices, and PesaLink/EFT verification.',
    taxAndComplianceTip:
      'Tools & PPE default to Band B (16% VAT); approved solar/clean utilities can override to Exempt/Zero-Rated where applicable.',
  },
  'Real Estate': {
    id: 'Real Estate',
    title: 'Real Estate, Rentals, BnBs & Land',
    idealFor: 'Property managers, landlords, estate agents, Airbnbs/short-stays, offices, and land sellers.',
    inventorySetup: [
      'Choose from 5 Item Modes: For Rent (Monthly), For Sale, Short Stay / Furnished, Commercial / Office, or Land & Plot.',
      'Fill custom fields: Apartment / Property Type (Bedsitter, 1BR, 2BR, Maisonette, Plot), Location / Estate & Road, Floor Level, Deposit Required, What Rent / Price Includes (Water, Wi-Fi, Security), and Size / Bedrooms & Finish.',
    ],
    purchasesAndExpenses:
      'Caretaking & Repairs mode logs plumbing, painting, security, garbage, and caretaker expenses against property revenue without listing maintenance jobs as vacant houses.',
    posAndOperations:
      'Collect Rent / Booking Deposits via M-Pesa, Bank Transfer, or Cash, print tenant receipts, and keep vacant unit counts accurate for house-hunters on Household.',
    taxAndComplianceTip:
      'Residential rental income falls under Exempt (Band A) / Monthly Rental Income (MRI) rules, whereas commercial office leases & short-stay hospitality generally apply VAT Band B (16%) where registered.',
  },
  ISPs: {
    id: 'ISPs',
    title: 'ISPs, Home Fiber, WISP & Wi-Fi Hotspots',
    idealFor: 'Kenyan community fiber providers, estate WISPs, hotspot operators, and router/CPE installers.',
    inventorySetup: [
      'Pick from 5 Item Modes: Home Fiber (FTTH), Wireless / WISP, Public Wi-Fi Hotspot Pass, Business Dedicated Link, or Router / CPE & Installation.',
      'Fill custom fields: Network Technology, Speed Tier (Mbps), Data Cap / FUP, Router & Installation Fee, and Covered Estates / Towns (default units: month, hotspot_pass, Mbps, install, week, day).',
    ],
    purchasesAndExpenses:
      'Bandwidth & Mast Expenses mode: log upstream transit invoices, mast lease, fiber drops, and CPE routers cleanly; choose whether CPE routers also go into sellable inventory.',
    posAndOperations:
      'Renew monthly estate subscribers, sell Hotspot passes at counter or M-Pesa Till, track Customer Credit/grace renewals, and let estate residents search covered estates by Kenyan town.',
    taxAndComplianceTip:
      'Telecoms & internet services default to Band B (16% VAT) — capture corporate client KRA PINs for dedicated business link invoices.',
  },
  Energy: {
    id: 'Energy',
    title: 'Energy, Petroleum Stations, LPG & Solar',
    idealFor: 'Petrol/diesel stations, LPG cylinder depots, solar panel/inverter installers, and backup battery dealers.',
    inventorySetup: [
      'Select from 5 Item Modes: Petroleum Fuel (PMS / AGO / IK), LPG Gas Cylinder & Refill, Solar Panels & Inverters, Batteries & Backup Kits, or Turnkey Solar Installation.',
      'Fill custom fields: Energy Sector, Capacity / Wattage / Grade (e.g. Super Petrol, 13kg Cylinder, 5kVA Hybrid Inverter), EPRA / KEBS Certification, and Delivery / Deposit / Mounting.',
    ],
    purchasesAndExpenses:
      'Fuel Tanker / Solar Container Restock tracks landed per-litre or per-kit cost and updates forecourt/depot stock.',
    posAndOperations:
      'Forecourt / Depot POS handles litre/cylinder checkouts, fleet credit accounts for matatu/corporate fuel cards, Bank/M-Pesa settlements, and live pump price updates.',
    taxAndComplianceTip:
      'LPG & petroleum vs specialized solar equipment carry distinct Kenyan Finance Act treatments (B 16%, E 8% where applicable, A/C exempt solar components) — apply per-SKU tax overrides accurately.',
  },
  'Wholesalers & Distributors': {
    id: 'Wholesalers & Distributors',
    title: 'Wholesalers, Depots & Van Distributors',
    idealFor: 'FMCG depots, flour/sugar/beverage distributors, hardware wholesalers, and route delivery vans.',
    inventorySetup: [
      'Pick from 5 Item Modes: Master Carton / Case, Bulk Sack / Bale, Pallet / Crate Lot, Van / Route Distribution, or Factory / Depot Direct.',
      'Fill custom fields: Pack Config (Units / Case), Minimum Order Qty (MOQ), Volume Tier Pricing Breaks, Dispatch / Fulfilment Mode, Trade / Credit Terms, and Batch / Mill Lot & Expiry.',
    ],
    purchasesAndExpenses:
      'Factory / Mill Landed Cost logs pallet/case arrivals directly into godown stock.',
    posAndOperations:
      'Use Bulk Tier Quote & B2B / Van POS with customer KRA PINs, PesaLink/RTGS bank transfer clearing status, Trade Credit (14–30 day due dates), and large-order Stock Safety Buffers.',
    taxAndComplianceTip:
      'Supports full eTIMS B2B invoice generation (buyer PIN + itemized VAT A/B/C breakdown + credit notes).',
  },
  'Agrovet & Farm': {
    id: 'Agrovet & Farm',
    title: 'Agrovet, Seeds, Fertilizers & Vet Supplies',
    idealFor: 'Licensed Kenyan agrovets, farm input depots, dairy feed stockists, and irrigation dealers.',
    inventorySetup: [
      'Pick from 5 Item Modes: Fertilizers & Crop Inputs, Certified Seeds & Seedlings, Livestock Feeds & Supplements, Veterinary Meds & Acaricides, or Farm Tools & Irrigation.',
      'Fill custom fields: Target Crop / Animal, Active Ingredient / NPK Formula, Dosage / Mixing Rate, Milk / Meat Withdrawal or PHI, and PCPB / KVB Batch & Expiry.',
    ],
    purchasesAndExpenses:
      'Distributor / Mill Stock Intake tracks batch arrivals (50kg bags, 2kg packs, 500ml acaricide bottles) with expiry traceability.',
    posAndOperations:
      'Agrovet Counter POS includes barcode sack/pack scanning, farmer credit and harvest ledgers, and clear dosage/withdrawal reminders on receipts.',
    taxAndComplianceTip:
      'Kenya Finance Act templates default agricultural inputs, certified seeds, fertilizers, and pest-control agro-inputs appropriately to Exempt (A) / Zero-Rated (C), with Band B (16%) for general farm tools/hardware.',
  },
  'Pharmacy & Chemists': {
    id: 'Pharmacy & Chemists',
    title: 'Pharmacy & Registered Chemists',
    idealFor: 'PPB-licensed community pharmacies, hospital dispensaries, wellness shops, and surgical supply counters.',
    inventorySetup: [
      'Pick from 5 Item Modes: OTC — Over the Counter, Rx — Prescription Only, Supplements & Wellness, Medical Device / First Aid, or Mother, Baby & Skincare.',
      'Fill custom fields: Generic / Active Molecule, Strength & Dosage Form (e.g. 500mg Tablets, 100ml Syrup), Dispense Classification, Batch Number & Expiry Date, and Storage / Cold-Chain Rule.',
    ],
    purchasesAndExpenses:
      'Pharma Wholesaler Intake logs distributor boxes/strips with batch & expiry metadata while keeping wholesaler purchase prices strictly confidential.',
    posAndOperations:
      'Dispensary POS scans medicine box barcodes rapidly into a single patient cart, enforces pharmacist/cashier till separation, and supports M-Pesa, Card, Insurance/Bank verification, and itemized patient receipts.',
    taxAndComplianceTip:
      'Registered pharmaceuticals & medicaments carry Exempt (A) / Zero-Rated (C) defaults under Kenya VAT schedules, while non-medical cosmetics/skincare/general wellness default to Band B (16%). Remember: Maze® never dispenses prescriptions — final clinical verification stays strictly with your PPB-licensed pharmacist.',
  },
};

export function listAllVerticalDocGuides(): BusinessVerticalDocGuide[] {
  return BUSINESS_VERTICALS.map((v) => BUSINESS_VERTICAL_GUIDES[v.id]);
}

export function buildFullUserManualText(highlightVerticalId?: BusinessVerticalId): string {
  const lines: string[] = [
    'MAZE® HOUSEHOLD (NYUMBA YANGU) & MAZE® BUSINESS — COMPLETE USER HANDBOOK',
    '=========================================================================',
    '',
    'PART A: SETUP, PLATFORMS & CORE FEATURES',
    '',
  ];

  for (const sec of PLATFORM_AND_GENERAL_DOCS) {
    lines.push(sec.title);
    lines.push(sec.summary);
    for (const s of sec.steps) lines.push(`  • ${s}`);
    if (sec.tips?.length) {
      for (const t of sec.tips) lines.push(`  Tip: ${t}`);
    }
    lines.push('');
  }

  lines.push('PART B: CUSTOM GUIDES FOR ALL 21 BUSINESS WORKSPACES');
  lines.push('---------------------------------------------------');
  lines.push('');

  const guides = highlightVerticalId
    ? [
        BUSINESS_VERTICAL_GUIDES[highlightVerticalId],
        ...listAllVerticalDocGuides().filter((g) => g.id !== highlightVerticalId),
      ]
    : listAllVerticalDocGuides();

  for (const g of guides) {
    lines.push(`[${g.id}] ${g.title}`);
    lines.push(`Ideal For: ${g.idealFor}`);
    lines.push('Inventory & Listing Fields:');
    for (const item of g.inventorySetup) lines.push(`  • ${item}`);
    lines.push(`Purchases & Expenses: ${g.purchasesAndExpenses}`);
    lines.push(`Checkout, POS & Daily Operations: ${g.posAndOperations}`);
    lines.push(`KRA eTIMS & Compliance Note: ${g.taxAndComplianceTip}`);
    lines.push('');
  }

  return lines.join('\n');
}
