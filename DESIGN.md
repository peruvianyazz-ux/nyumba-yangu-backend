# DESIGN.md — Maze® Multi-Portal Design System

> **Scope:** Authoritative UI, visual-language, token, layout, and component specification across the entire Maze® platform — **Consumer App ("Maze® — Nyumba Yangu")**, **Maze® Mall (`/marketplace`, `/store/:slug`)**, **Maze® Business (21 Verticals POS + ERP)**, **Personal Finance**, **Executive Admin Console**, **Auth / Onboarding**, **Dual-Mode Messenger & EnergyOrb**, and **Print / Thermal Receipts**.
>
> **Core Rule:** Maze intentionally uses **four coordinated visual idioms** tailored to user context rather than forcing one flat style everywhere. Always follow the exact surface rules below when creating or modifying components.

---

## 1. Multi-Surface Architecture & Flavor System

Maze builds from a single React 19 + Tailwind CSS v4 codebase driven by `VITE_APP_FLAVOR` (`unified` | `consumer` | `business`) and runtime portal state (`consumer` | `vendor`).

| Surface / Route | App Branding | Visual Idiom | Primary Accent | Page Canvas |
| :--- | :--- | :--- | :--- | :--- |
| **Consumer Shell** (`Calendar`, `Purchases`, `Planner`, `Summary`, `Downloads`) | **Maze® — Nyumba Yangu** | **Editorial Photo Hero + Bento** | `#1F5FCF` (Consumer Blue) / `#E03A26` (Nav underline) | `#F4F5F7` (`.warm-bento-canvas`) |
| **Maze® Mall** (`/marketplace`, `/store/:slug`, `Prices -> Vendors`) | **Maze® Mall** | **Supermarket Red Retail Grid** | `#E03A26` (Hover `#C8321F`) | `#F4F5F7` / `#F6F6F4` |
| **Community Price Directory** (`Prices` non-vendor subtabs) | **Maze® Prices** | **Warm Parchment Directory** | `#0F5132` (Forest Green) | `#FAF8F4` (`border-[#E6DFD3]`) |
| **Business Counter & Ledger** (`BusinessApp`, `ERP`, `Personal Finance`, `More`, `Admin`) | **Maze® Business** (or Vertical `appTitle`) | **Actuarial Flat Merchant** | `#0F5132` / `#2EAB48` / `vertical.theme.primaryHex` | `#F4F5F7` / `#F6F7F5` |
| **Auth / Messenger / Orb** (`AuthScreen`, `SupportChatModal`, `EnergyOrb`) | Portal-adaptive | **Atmospheric Frosted / Obsidian Glass** | Emerald (`#25D366` / `#a3e635`) or Cobalt (`#2563EB` / `#38BDF8`) | Dark WebP overlay / `#090D16` / `#0B141A` |

### Dynamic HTML Theme & Manifest Tokens (`index.html` & `src/App.tsx`)
- `<body class="bg-[#F6F7F5] text-[#0F172A]">` (overridden by `.warm-bento-canvas` `#F4F5F7` inside primary shells).
- `<meta name="theme-color">`: `#0F5132` default in HTML; dynamically updated at runtime to `#2EAB48` in `vendor` (Business) portal and `#1F5FCF` in `consumer` portal.
- Manifests: `/manifest.json` (`unified`), `/manifest-consumer.json` (`consumer`), `/manifest-business.json` (`business`).

---

## 2. Typography & Numeric Precision

Defined via Google Fonts in `index.html` and mapped in `src/index.css` `@theme`:

### Font Families
- **`--font-display` & `--font-sans`:** `"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` (weights loaded: `500`, `600`, `700`, `800`).
  - *Note:* Always use `Plus Jakarta Sans` for UI copy and headings (`h1`–`h4`). Do **not** revert to `IBM Plex Sans`, `Inter`, or `Roboto`.
- **`--font-mono`:** `"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` (weights loaded: `400`, `500`, `600`).

### Fluid CSS Type Scale (`src/index.css` `@layer base`)
| Element | Exact CSS Rule | Line Height |
| :--- | :--- | :--- |
| `html` root | `font-size: clamp(13.5px, 0.8rem + 0.25vw, 16px)` | — |
| `h1` | `font-size: clamp(1.1875rem, 1rem + 0.9vw, 1.75rem)` | `1.25` |
| `h2` | `font-size: clamp(1rem, 0.88rem + 0.55vw, 1.375rem)` | `1.3` |
| `h3` | `font-size: clamp(0.875rem, 0.8rem + 0.35vw, 1.125rem)` | `1.35` |
| `input, select, textarea` | `font-size: clamp(0.8125rem, 0.77rem + 0.2vw, 0.9375rem)` *(use `text-base` / `16px` on mobile modals/forms where iOS Safari auto-zoom prevention is critical)* | — |

### Actuarial Number & Currency Rules
- **Mandatory `tabular-nums`:** Globally applied on `table`, `th`, `td` and via `.tabular-nums` (`font-variant-numeric: tabular-nums`) on **every** price, stock count, percentage, margin, KPI, invoice total, VAT/tax figure, and barcode/SKU code.
- **Monospace Pairing (`font-mono tabular-nums`):** Required for currency figures (`KES 1,250`, `Ksh 82`), SKU/ISBN/Route codes (`SKU-001`), eTIMS CU invoice numbers, phone numbers, timestamps, and percentages.
- **Currency Formatting:** Integer minor units in financial ledgers; display rounded/formatted Kenyan Shillings as `KES X,XXX` (merchant/storefront/ERP/receipts) or `Ksh X,XXX` (inline specs, deposits, compact chips). Show savings alongside strikethrough original prices (`line-through text-[#6B7280]`) on promotional items.

---

## 3. Color System & Semantic Tokens

### Core Brand & Portal Accents
| Token Role | Hex | Hover Hex | Usage |
| :--- | :--- | :--- | :--- |
| **Supermarket Red (Retail / Mall)** | `#E03A26` | `#C8321F` | Maze Mall Tier-2 bar, Consumer active nav underline (`h-[2px]`), mobile `Trip` tab pill, product card `+` quick-add buttons, PDF export button, flash deals banner (`from-[#E03A26] via-[#DC2626] to-[#B91C1C]`). |
| **Merchant Forest Green** | `#0F5132` | `#0B3D26` | Default Shopping vertical primary, Business primary CTAs, Store Mini-Page header accents, Bag Checkout CTA, Personal Finance Excel export, Synced badge ink, HTML default `theme-color`. |
| **Business Brand Emerald** | `#2EAB48` | `#248F3B` | Runtime vendor `theme-color`, Business Auth portal accent & segmented toggle, Business POS/intake primary green CTAs. |
| **Consumer Blue** | `#1F5FCF` | `#194EB0` | Runtime consumer `theme-color`, Consumer Auth portal accent, Consumer View CTAs (`Calendar`, `Planner`, `Purchases`, `Summary`, `Downloads`). |
| **Actuarial Retail Orange** | `#E85D04` | — | Merchant action count badges (`rounded-[4px] bg-[#E85D04] text-white`), retail attention accents. |
| **Error / Destructive Red** | `#DC2626` / `#D92B2B` | — | Low/Out-of-stock alerts, failed sync badge, delete row buttons, discount `-X%` pills. |

### Neutral Surfaces, Ink & Hairlines
| Surface / Ink Role | Hex / Value | Usage |
| :--- | :--- | :--- |
| **Primary Canvas** | `#F4F5F7` | `.warm-bento-canvas`, body background in React shells. |
| **Secondary Neutral Canvas** | `#F6F7F5` / `#F6F6F4` | `index.html` body default, booting splash (`#F6F6F4`), Merchant hover tint (`hover:bg-[#F6F6F4]`). |
| **Warm Parchment Surface** | `#FAF8F4` (`border-[#E6DFD3]`) | Community non-vendor Price Directory cards and warm promo backgrounds. |
| **Warm Ad Banner Surface** | `#FFFBF7` → `#FFF3EB` | `SponsoredAdBanner` `row_break` inline card gradient. |
| **Pure White Card Surface** | `#FFFFFF` | `.bento-glass`, KPI strips, product cards, tables, Store Mini-Page body, sticky headers (`bg-white/95 backdrop-blur-md`). |
| **Subtle Inset Surface** | `#F8FAFC` (`bg-slate-50`) | POS sticky receipt ticket panel, secondary inset wells, Admin console canvas (`bg-slate-50`). |
| **Primary Ink** | `#0F172A` / `#111827` | Headings, primary prices, SKU names, table values (`#0F172A` on slate/bento, `#111827` on merchant flat/mall). |
| **Secondary Ink** | `#475569` / `#6B7280` | Subtitles, vendor store names, helper descriptions, muted metadata. |
| **Hairline Borders** | `#E2E8F0` / `#E5E7EB` | `.bento-glass` & header dividers (`#E2E8F0`), merchant flat & Mall cards (`#E5E7EB`). |

### Status Chips, Sponsorships & Showcase Tiles
- **Product Card Top-Left Badges (`rounded-full` in Mall / `rounded-[4px]` on strict Merchant tables):**
  - `In Stock`: `bg-[#DCFCE7] text-[#15803D]`
  - `Deal` / `X% Off`: `bg-[#FFEDD5] text-[#C2410C]`
  - `Few Left` / `Out of Stock`: `bg-[#FEE2E2] text-[#B91C1C]`
  - `Partner`: `bg-[#FEF3C7] text-[#92400E]`
  - `Affiliate`: `bg-[#F1F5F9] text-[#334155]`
- **Sponsored Integrity (`SponsoredSlotStrip`):** Amber-tinted container `border-[#FCD34D]/80 bg-[#FFFBEB]/75`, `Sponsored` tag in `#92400E`, discount badge `-X%` in `#DC2626`, plus mandatory transparency subtitle: *"Separate paid slot · Never alters cheapest-first order"*.
- **Sponsored `row_break` Rotating Header Palettes (`SponsoredAdBanner`):** Cycles across 4 vertical/category headers: `#E03A26` (Retail Red), `#0284C7` (Sky Blue), `#15803D` (Market Green), `#7E22CE` (Boutique Purple).
- **Consumer Showcase Category Tiles (`SHOWCASE_CATEGORY_TILES`):** Mint `#ECF9F0`, Sand `#FEF8EC`, Sky `#EEF4FC`, Cool Slate `#F2F5FA`.

---

## 4. Complete 21 Business Verticals Theme Registry

Defined in `src/shared/businessVerticals.ts` (`BUSINESS_VERTICALS`). `BusinessApp` dynamically injects `vertical.theme` for active tabs, mobile bottom dock top-indicators, hero gradients, quick actions, and vertical badges.

| # | Vertical `id` | `gridLabel` | `appTitle` | `primaryHex` | `primaryHoverHex` | `tintTextHex` | `heroDarkHex` | `activeShadowCss` | `purchaseMode` |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `Shopping` | `Retail Shop` | `Maze® Business` | `#0F5132` | `#0B3D26` | `#0F5132` | `#0F5132` | `none` *(flat)* | `resale` |
| 2 | `Services` | `Salon & Pro` | `Maze® Salon & Services` | `#9333EA` | `#7E22CE` | `#7E22CE` | `#2E1065` | `0 4px 14px rgba(147,51,234,0.34)` | `supplies` |
| 3 | `Travelling & Transport` | `Transport` | `Maze® Transport & Routes` | `#0284C7` | `#0369A1` | `#0369A1` | `#0C2D48` | `0 4px 14px rgba(2,132,199,0.34)` | `fleet` |
| 4 | `Food` | `Food & Cafe` | `Maze® Kitchen & Bistro` | `#EA580C` | `#C2410C` | `#C2410C` | `#431407` | `0 4px 14px rgba(234,88,12,0.34)` | `ingredients` |
| 5 | `Groceries` | `Groceries` | `Maze® Fresh Groceries` | `#16A34A` | `#15803D` | `#3F6212` | `#1A2E05` | `0 4px 14px rgba(101,163,13,0.34)` | `ingredients` |
| 6 | `Building & Construction` | `Hardware` | `Maze® Hardware & Build` | `#D97706` | `#B45309` | `#B45309` | `#451A03` | `0 4px 14px rgba(217,119,6,0.34)` | `resale` |
| 7 | `Electronics` | `Electronics` | `Maze® Tech & Electronics` | `#2563EB` | `#1D4ED8` | `#1D4ED8` | `#172554` | `0 4px 14px rgba(37,99,235,0.34)` | `resale` |
| 8 | `Clothes & Shoes` | `Apparel & Shoes` | `Maze® Apparel & Kicks` | `#DB2777` | `#BE185D` | `#BE185D` | `#500724` | `0 4px 14px rgba(219,39,119,0.34)` | `resale` |
| 9 | `Fashion` | `Fashion & Glam` | `Maze® Fashion & Glam` | `#7C3AED` | `#6D28D9` | `#6D28D9` | `#2E1065` | `0 4px 14px rgba(124,58,237,0.34)` | `resale` |
| 10 | `Furniture` | `Furniture` | `Maze® Furniture Workshop` | `#0D9488` | `#0F766E` | `#0F766E` | `#042F2E` | `0 4px 14px rgba(13,148,136,0.34)` | `resale` |
| 11 | `Home Accessories` | `Home & Linen` | `Maze® Home & Linen` | `#E11D48` | `#BE123C` | `#BE123C` | `#4C0519` | `0 4px 14px rgba(225,29,72,0.34)` | `resale` |
| 12 | `Kitchen` | `Kitchen` | `Maze® Kitchen & Sets` | `#B45309` | `#92400E` | `#92400E` | `#451A03` | `0 4px 14px rgba(180,83,9,0.34)` | `resale` |
| 13 | `School` | `Bookshop` | `Maze® School & Bookshop` | `#1D4ED8` | `#1E40AF` | `#1E40AF` | `#172554` | `0 4px 14px rgba(29,78,216,0.34)` | `resale` |
| 14 | `Events & Planners` | `Events` | `Maze® Events & Hire` | `#A21CAF` | `#86198F` | `#86198F` | `#4A044E` | `0 4px 14px rgba(162,28,175,0.34)` | `events_ops` |
| 15 | `Utilities & Tools` | `Tools & Gear` | `Maze® Tools & Gear` | `#C2410C` | `#9A3412` | `#9A3412` | `#292524` | `0 4px 14px rgba(194,65,12,0.34)` | `resale` |
| 16 | `Real Estate` | `Real Estate` | `Maze® Real Estate` | `#4F46E5` | `#4338CA` | `#3730A3` | `#1E1B4B` | `0 4px 14px rgba(79,70,229,0.34)` | `resale` |
| 17 | `ISPs` | `ISP & Fiber` | `Maze® Fiber & ISP` | `#0891B2` | `#0E7490` | `#155E75` | `#083344` | `0 4px 14px rgba(8,145,178,0.34)` | `supplies` |
| 18 | `Energy` | `Energy & Solar` | `Maze® Energy & Solar` | `#CA8A04` | `#A16207` | `#854D0E` | `#422006` | `0 4px 14px rgba(202,138,4,0.34)` | `resale` |
| 19 | `Wholesalers & Distributors` | `Wholesalers` | `Maze® Wholesale & Distribution` | `#334155` | `#1E293B` | `#1E293B` | `#0F172A` | `0 4px 14px rgba(51,65,85,0.34)` | `resale` |
| 20 | `Agrovet & Farm` | `Agrovet & Farm` | `Maze® Agrovet & Farm` | `#15803D` | `#166534` | `#14532D` | `#052E16` | `0 4px 14px rgba(21,128,61,0.34)` | `resale` |
| 21 | `Pharmacy & Chemists` | `Pharmacy / Chemist` | `Maze® Pharmacy & Chemist` | `#0D9488` | `#0F766E` | `#115E59` | `#042F2E` | `0 4px 14px rgba(13,148,136,0.34)` | `resale` |

---

## 5. Elevation, Borders, Radii & Layout System

### Core CSS Layout Utilities (`src/index.css`)
- **`.warm-bento-canvas`:** `background: #F4F5F7; color: #0F172A;`
- **`.bento-glass`:** `background: #FFFFFF; backdrop-filter: none; border: 1px solid #E2E8F0; border-radius: 10px; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);` *(flat crisp white card despite legacy class name — no frosted blur).*
- **`.maze-container`:** `width: 100%; max-width: 1440px; margin: 0 auto;`
- **`.maze-bento-grid`:** `grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 0.75rem;`
- **`.maze-bento-grid-sm`:** `grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: 0.75rem;`
- **`.crisp-studio-img`:** `image-rendering: -webkit-optimize-contrast; image-rendering: high-quality;`

### Explicit Corner-Radius Hierarchy (Do Not Mix Across Contexts)
| Radius | Applied Surfaces |
| :--- | :--- |
| **`rounded-[4px]`** | Merchant action count badges (`#E85D04`), quick-action inner icon boxes, dense SKU table pills. |
| **`rounded-[6px]`** | `SyncBadge`, `.maze-action-pill` controls, quick-action tiles (`BusinessApp`), Mall Bag checkout CTA buttons. |
| **`rounded-[8px]`** | Merchant flat workspace panels, KPI strip container, flat action buttons (`Quick POS`, `Purchases`, `Vendor Market`), Consumer `More` hub cards (`min-h-[92px]`), Claim/Message modals, Booting splash icon (`56x56`). |
| **`rounded-[10px]` / `rounded-xl` (`12px`)** | `.bento-glass` cards (`10px`), Toast notifications (`rounded-[10px]`), Maze Mall product cards (`rounded-xl`), Mall flyer promo cards (`rounded-[12px]`), POS quick-tap & receipt panels (`rounded-xl`). |
| **`rounded-2xl` (`16px`) / `rounded-3xl` (`24px`)** | Consumer Photo Hero banners (`rounded-3xl`), Account & Help Modal (`rounded-3xl`), Auth Legal Modal (`rounded-3xl`). |
| **`rounded-[24px]` / `rounded-[26px]` / `rounded-[28px]`** | `AuthScreen` frosted glass card (`24px` Business, `28px` Consumer); `SupportChatModal` dual-pane obsidian modal (`rounded-[26px]`). |
| **`rounded-full`** | **Permitted only on:** Consumer Mall category filter chips, Product Card top-left stock/deal pills & quick-add `+` (`w-7 h-7 sm:w-8 sm:h-8`), Consumer mobile `Trip` pill (`bg-[#E03A26]`), `AuthScreen` top-right `Household`/`Business` toggle & primary Auth pill buttons, `EnergyOrb`, `.maze-ig-ring` avatars, Messenger chat bubbles. **Never** use `rounded-full` on Merchant Business rectangular workspace buttons. |

---

## 6. Navigation Shells & Responsive Breakpoints

### Adaptive 3-Zone Header (`.maze-header-shell`, `src/index.css`)
Engineered to prevent right-edge clipping from `320px` to `1920px+`:
- **`.maze-header-inner`:** `max-width: 1440px`, `min-height: 58px`, `padding: 8px 14px`, `display: flex; align-items: center; justify-content: space-between; gap: 8px`.
- **`.maze-header-center`:** `flex: 1 1 auto; min-width: 0; overflow-x: auto;` with `.no-scrollbar`.
- **`.maze-header-right`:** `display: flex; align-items: center; gap: 6px; flex-shrink: 0;`
- **`.maze-nav-pill`:** `padding: clamp(5px, 0.55vw, 8px) clamp(8px, 0.9vw, 14px); font-size: clamp(12px, 0.95vw, 14px);`
- **`.maze-action-pill`:** `padding: clamp(5px, 0.55vw, 8px) clamp(8px, 0.8vw, 12px); font-size: clamp(12px, 0.85vw, 13px);`
- **Breakpoints:**
  - `< 640px` (`max-width: 639px`): `padding: 8px 10px; min-height: 54px;`, compact `action-pill` `padding: 5px 8px; font-size: 12px`.
  - `640px – 1400px`: `padding: 10px 14px;`, `.maze-nav-pill` fixed to `6px 10px; 13px` and `.maze-action-pill` to `6px 9px; 12px` so medium laptops never wrap.

### Portal-Specific Navigation Chrome
1. **Consumer App (`src/App.tsx`):**
   - Sticky top bar: `h-14 bg-white border-b border-gray-200`. Active tab uses bottom `h-[2px] bg-[#E03A26]` underline.
   - Mobile bottom / Trip action: `bg-[#E03A26] text-white rounded-full` `Trip` shortcut; `More` opens a clean 2-column `#FFFFFF` card hub (`border-[#E2E8F0] rounded-[8px] min-h-[92px]`).
2. **Maze® Mall (`src/components/MarketplaceMallView.tsx`):**
   - Two-tier sticky header: Clean top utility bar + **Supermarket Red (`#E03A26`) Tier-2 bar** housing unified search input, County/Town selector, and Bag trigger badge.
3. **Maze® Business (`src/components/BusinessApp.tsx`):**
   - **Desktop (`lg+`):** Crisp white top bar (`bg-white/95 backdrop-blur-md border-b border-[#E2E8F0]`) with store avatar/identity, horizontal nav tabs using active vertical `primaryHex` + `tintBgCss` / `tintBorderCss`, `SyncBadge`, Business Switcher/Portal toggle, and `More` drawer.
   - **Mobile (`< lg`):** Sticky compact header + **5-item Fixed Bottom Dock** (`lg:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-slate-200`, `.safe-bottom`). Each dock item is `min-h-[48px]`; the active tab displays a crisp top indicator bar colored with `vertical.theme.primaryHex`. `More` opens a 2-column vertical workspace hub.
4. **ERP Console (`src/components/BusinessErpPanel.tsx`):**
   - Contained within `max-w-[1400px]`.
   - **Desktop (`lg+`):** 2-column grid `lg:grid-cols-[248px_1fr]` with a sticky `248px` left category rail (`bg-white border border-slate-200 rounded-xl`).
   - **Mobile (`< lg`):** Slide-out drawer and 2-column module category grid for the 30+ ERP domains.

---

## 7. Core Component Specifications

### A. Storefront & Mall Grid (`MarketplaceMallView.tsx`)
- **Responsive Product Grid:** `grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6`.
- **10-Tile Department Grid (`MALL_AISLE_CATEGORIES`):** Pastels + solid department icon pill (`Groceries` `#FAF5EE`/`#0F5132`, `Pharmacy` `#ECFDF5`/`#15803D`, `Electronics` `#EFF6FF`/`#0284C7`, `Fashion` `#FFF3E6`/`#E85D04`, `Hardware` `#FEF3C7`/`#B45309`, `Food & Cafe` `#FFF1F2`/`#DC2626`, plus Solar/Services/Transport/Deals).
- **2-Card Flyer Promo Pair + 3-Col Weekly Circulars:** Ocean Blue (`#0284C7 → #0369A1`) and Teal/Forest (`#0D9488 → #0F5132`) promo flyer cards (`rounded-[12px]`), plus 3-column Weekly Circular cards (`#FFF1F2`, `#FFF7ED`, `#ECFDF5`).
- **Category Strip:** Single-row horizontal scroll (`no-scrollbar`, `rounded-full` chips, active `#E03A26 text-white`).
- **Flash Deals Band:** `bg-gradient-to-r from-[#E03A26] via-[#DC2626] to-[#B91C1C]`.
- **Product Card Anatomy:**
  - Container: `rounded-xl border border-[#E5E7EB] bg-white overflow-hidden flex flex-col`.
  - Media Stage: Compact `h-28 sm:h-32` studio container with optional `StoreAvatar` + verified badge, top-left `rounded-full` status pill, and bottom-right `w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#E03A26] text-white` quick-add `+` button (turns `bg-[#15803D]` check when added to Bag).
  - Details: Bold `font-mono tabular-nums` price (`KES`), muted strikethrough `line-through` original price on promos, concise 2-line product title, single-line muted store/location subtitle, and short `"Message"` button (`rounded-[6px]`).
- **Store Mini-Page (`/store/:slug`) & Bag Drawer:** Flat white/Forest Green (`#0F5132`) store banner with `StoreAvatar`, copyable share link, QR modal (`QrSvgGraphic`), right slide-over Bag drawer with fulfillment/payment selectors (`M-Pesa`, `Cash`, `Pay on Delivery`), and Claim/Message modal (`rounded-[8px]`, `#0F5132` buttons).

### B. Sponsored Placements (`SponsoredAdBanner.tsx`, `SponsoredSlotStrip.tsx`)
- **`row_break` Banner Cadence:** Injected every **18 product cards** in Mall/Vendor feeds. Warm card surface (`#FFFBF7 → #FFF3EB`), top header bar cycling 4 saturated accent headers (`#E03A26`, `#0284C7`, `#15803D`, `#7E22CE`).
- **`SponsoredSlotStrip`:** Rendered separately from organic cheapest-first price lists in `border-[#FCD34D]/80 bg-[#FFFBEB]/75`, clearly tagged `Sponsored` (`#92400E`), `-X%` (`#DC2626`), and transparency notice so promoted items **never** tamper with organic price sorting.

### C. Business Dashboard, POS & SKU Workspace (`BusinessApp.tsx`)
- **Flat Workspace Header Card:** `bg-[#FFFFFF] border border-[#E5E7EB] rounded-[8px] px-4 py-3.5 sm:px-5 sm:py-4` with store name, County/Town, quick-switch buttons (`Quick POS`, `Purchases`, `Vendor Market`, `Inbox`) in `rounded-[8px]` (`vertical.theme.primaryHex` or `#0F5132` primary, `#FFFFFF` secondary).
- **1px-Divided KPI Strip:** Single `#FFFFFF` container (`border border-[#E5E7EB] rounded-[8px]`) displaying 4 metrics (`Tracked SKUs`, `Low Stock Alerts`, `Reorder Capital`, `Stock Valuation`) separated by `divide-y sm:divide-y-0 sm:divide-x divide-[#E5E7EB]`—never 4 disconnected floating shadow cards.
- **Bulk SKU Editor:** Desktop renders a dense multi-column `hidden md:block` `<table>` with `tabular-nums`, inline margin %, 30-day velocity, and subtle `bg-amber-50/50` highlight for low-stock rows. Mobile (`< md`) switches cleanly to stacked SKU cards.
- **Quick POS 2-Pane Till (`xl:grid-cols-12`):**
  - Left 7 columns (`xl:col-span-7`): USB/Bluetooth/Camera barcode input, vertical filter chips, and Quick-Tap SKU tiles (**strict rule:** Quick-Tap tiles display sell price & stock only; never expose wholesale `cost_price` on customer-facing/till tiles).
  - Right 5 columns (`xl:col-span-5`): Sticky `#F8FAFC` (`bg-slate-50`) receipt ticket with itemized qty controls, payment tender selector (`Cash`, `M-Pesa`, `Split`, `Credit`, `Card/Bank`), KRA eTIMS tax summary, and checkout CTA.
- **Purchases 5-Subtab Workflow:** Dedicated operational tabs covering Restock/Receiving, Supplier Ledger/Credit, Shifts & Z-Reports, Expenses/Supplies, and Vertical-specific Intake (e.g., Fleet Dispatch, Ingredients, Events Ops).

### D. Consumer Analytical Views (`CalendarView`, `PlannerView`, `PurchasesView`, `SummaryView`, `DownloadsView`, `PersonalFinanceConsole`)
- **Editorial Photo Hero (`Calendar`, `Planner`, `Purchases`, `Summary`, `Downloads`):** `rounded-3xl bg-[#0F172A] overflow-hidden relative` with full-bleed photo and directional navy gradient overlay `from-[#0F172A]/95 via-[#152B56]/86 to-[#1E3A8A]/45`, crisp white headline, `#1F5FCF` blue CTAs, and `.bento-glass` cards below.
- **`PersonalFinanceConsole.tsx`:** Clean clinical slate (`bg-white border border-slate-200 rounded-lg`), 5-column KPI strip, `#0F5132` Export Excel button, `#E03A26` Export PDF button, `tabular-nums` currency tables, and Monte Carlo budget overrun horizontal progress bars.

### E. Auth Screen (`AuthScreen.tsx`)
- Full-bleed WebP scenic backdrop (`auth_bg_business.webp` for Vendor, `auth_bg_consumer.webp` for Consumer) overlaid with deep emerald (`#062114` / `#0d3622`) or midnight cobalt (`#08142b` / `#102a56`) radial + linear gradients.
- Top-right `Household` / `Business` pill switcher (only shown in `unified` flavor).
- Centered frosted glass container: `background: rgba(255, 255, 255, 0.14–0.15)`, `backdrop-filter: blur(18–22px) saturate(155–160%)`, `rounded-[24px]` (Business) or `rounded-[28px]` (Consumer), `1px solid rgba(255,255,255,0.28)`.
- Primary submit buttons: Vibrant lime-emerald gradient (`#a3e635 → #10b981`) in Business mode or sky-cobalt gradient (`#3b8ec5 → #2563eb → #1d4ed8`) in Consumer mode, paired with high-contrast white Google Sign-In button (`bg-white text-slate-900`).
- Legal / Setup modal: `bg-slate-900/50 backdrop-blur-sm` overlay with `rounded-3xl` card.

### F. Dual-Mode Support Chat & EnergyOrb (`SupportChatModal.tsx`, `EnergyOrb.tsx`)
- **Shell:** Obsidian dark modal (`rounded-[26px]`, `max-w-5xl`), dual-pane layout (Left thread list `w-full md:w-[320px]`, Right active thread) with `.maze-chat-doodle` faint tiled SVG wallpaper (`96x96`).
- **Mode Themes (`appMode`):**
  - `consumer` (Midnight Indigo): Surfaces `#090D16` / `#0D1320`, sent bubbles `linear-gradient(135deg, #2563EB, #4F46E5)`, accent `#38BDF8`.
  - `business` (WhatsApp Obsidian Emerald): Surfaces `#0B141A` / `#111B21`, sent bubbles `#005C4B`, accents `#25D366` / `#00A884`.
- **Chat Visuals:** `.maze-ig-ring` (`linear-gradient(135deg, #25D366 0%, #0EA5E9 52%, #8B5CF6 100%)`, `padding: 2px`) around active avatars; double checkmarks (`#38BDF8` sky-blue when read, muted slate when delivered, `text-amber-300` clock when offline-queued).
- **Support Assistant Header (`EnergyOrb.tsx`):** Animated 3D radial/particle `<canvas>` orb (`sm` `44px`, `md` `80px`, `lg` `144px`) paired with `.maze-orb-pulse` / `.maze-orb-spin` / `.maze-orb-counter` / `.maze-orb-drift`.

### G. `SyncBadge` 5 Semantic States (`SyncBadge.tsx`)
Compact header pill (`rounded-[6px] border text-[11px] font-semibold min-h-[36px]`), icon-only/count on mobile (`sm:hidden`), full status label on `sm+`:
1. **Synced:** `bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]` (`CheckCircle2`)
2. **Offline:** `bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412]` (`WifiOff`)
3. **Syncing:** `bg-[#F0F9FF] border-[#BAE6FD] text-[#0369A1]` (`RefreshCw animate-spin`)
4. **Failed:** `bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]` (`AlertCircle`)
5. **Pending:** `bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]` (`Clock`)

### H. Floating Toasts (`src/App.tsx`)
Positioned cleanly above the mobile bottom dock (`bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6 right-4 z-[90]`), `rounded-[10px]`, dark/green (`ok`) or red (`err`) high-contrast pill toast.

---

## 8. Visual Assets, Media Compression, Print & Thermal Formats

### A. Studio Product Fallback SVGs (`ProductThumbnail.tsx`)
When a SKU lacks a custom photo or external URL, `ProductStudioImage` renders a zero-bandwidth, 4-layer `120x90` studio SVG illustration inside one of 5 category pastel backdrops (`getCategoryPastelPalette`):
- **Sky (`#E0F2FE` / ring `#BAE6FD` / accent `#0284C7`):** Beverages, Soap/Household, Electronics, ISPs, Transport, Tiles.
- **Mint (`#DCFCE7` / ring `#BBF7D0` / accent `#15803D`):** Fresh Produce, Greens, Pharmacy, Agro/Tea.
- **Lavender (`#F3E8FF` / ring `#E9D5FF` / accent `#7E22CE`):** Fashion, Apparel, Shoes, Salons, Real Estate.
- **Peach (`#FFEDD5` / ring `#FED7AA` / accent `#C2410C`):** Hot Food, Bakery, LPG/Gas, Meat, Hardware Tools.
- **Cream (`#FEF3C7` / ring `#FDE68A` / accent `#B45309`):** Dry Pantry, Stationery, General Retail fallback.

### B. Store Icons & Photo Compression (`StoreIconPicker.tsx`, `lib/imageCompression.ts`)
- **`StoreAvatar`:** Sizes `xs`, `sm`, `chat`, `md`, `lg`; selects from **33** `STORE_ICON_PRESETS` (`icon:*` Tailwind gradient tokens + Lucide glyph) or custom WebP logo.
- **Logo Budget:** Custom uploaded store logos are client-compressed to **WebP <= 8 KB** (`data:image/webp`) for zero-bloat D1/sync replication.
- **External Media:** All rendered external product/banner images must include `referrerPolicy="no-referrer"` and fallback cleanly on `onError` to `ProductStudioImage`.

### C. Print & Thermal Receipts (`src/index.css`, `BusinessModals.tsx`)
- **A4 Print Root (`#maze-print-root`):** Hidden on screen (`display: none`). Inside `@media print`: `@page { size: A4; margin: 12mm; }`, hides all `body > *:not(#maze-print-root)`, renders white `#ffffff` sheet. Used for Z-Reports, ERP Financial Statements, Invoices, and Personal Finance Reports.
- **Thermal Till Receipts (58mm / 80mm):** Rendered in `ui-monospace` (`font-mono tabular-nums`), dashed hairline dividers (`border-dashed`), itemized Tax Band codes (`A` Exempt, `B` 16% VAT, `E` 8% Fuel), KRA eTIMS CU invoice/control metadata, and crisp `QrSvgGraphic` (`qrcode` SVG/DataURL) verification block.

---

## 9. Accessibility, Touch Targets & Engineering Guardrails

1. **Tap Targets:** Minimum `36px` (`min-h-[36px]`) for header pills (`SyncBadge`), `38px–42px` for workspace action buttons/inputs, and **`48px`** (`min-h-[48px]`) for mobile bottom dock navigation buttons.
2. **Safe Area Insets:** Use `.safe-top` (`env(safe-area-inset-top)`) and `.safe-bottom` (`calc(6px + env(safe-area-inset-bottom, 0px))`) for notched Android/iOS Capacitor viewports, plus `[id] { scroll-margin-top: 76px; }`.
3. **Reduced Motion:** Global `@media (prefers-reduced-motion: reduce)` reduces all animations/transitions to `0.01ms`—never rely purely on motion for critical state communication.
4. **Zero-Telemetry Cleanliness:** Do **not** inject fake live-status dots, AI sparkle icons (`Sparkles` / `Flame`) in section headings, verbose marketing eyebrow pills above merchant tables, or debug/latency counters in user-facing screens.
5. **Copy Discipline:** Keep Kenyan retail copy direct and functional (`"Bulk SKU & Margin Editor"`, `"Quick POS"`, `"Message"`, `"Categories"`, `"Featured Offers"`).
6. **POS Privacy Rule:** Customer-facing or cashier Quick-Tap POS tiles must never display wholesale `cost_price` or internal supplier margins.

## 10. Owner-Approved Unified UI Refresh (December 2026)

This section supersedes conflicting older visual prescriptions above for the surfaces being redesigned. Preserve domain behaviour, permissions, workflows, and existing user-facing capabilities.

- **Consumer visual language:** warm neutrals, graphite, soft ivory and restrained slate-blue accents. Avoid saturated blue surfaces, purple, decorative gradients, oversized hero banners and generic AI-generated dashboard decoration. Let real product and lifestyle photography provide colour.
- **Business visual language:** retain each business vertical's established identity colour for status and primary actions, while sharing the same spacing, typography, frosted surfaces and navigation behaviour.
- **Messaging:** full-viewport conversation experience on desktop and mobile; neutral charcoal consumer surfaces; sent bubbles darker than received bubbles; received bubbles slightly lighter; no blue-purple consumer orb. Business orb may use restrained green. Non-assistant business conversations describe the business and the reason to message; consumer-to-consumer conversations use a warm, concise connection description.
- **Assistant activity:** active orb particles may rotate around multiple axes while work is genuinely in progress. On completion, activity should recede smoothly and the actual response should enter with a restrained depth/opacity transition. Do not imply an AI task is running when only a normal conversation fetch is occurring.
- **Layering:** apply translucent frosted surfaces selectively to panels, cards, dialogs and navigation. Preserve legibility and contrast; use reduced-transparency fallbacks and reduced-motion support.
- **Navigation:** floating/translucent navigation with readable blur treatment; group functions by operational relationship and label every group. Keep every existing feature reachable for authorized roles. Actions that open a workflow should move focus/scroll to its working area.
- **Search:** provide a compact search/action trigger and a keyboard-accessible action palette on Ctrl+F (Cmd+F on macOS). Search results must open the real destination, not a placeholder.
- **Personalization:** offer persistent Light and Dark choices. Shared components must consume theme tokens; do not ship a dark toggle that only changes the page background while leaving primary panels unreadable.
- **Desktop authentication:** use a deliberate desktop composition with a clear brand/context panel and a properly sized sign-in form; keep the mobile composition compact and touch-friendly.
- **Copy:** use plain English by default. Use Swahili terms only when the interface language is explicitly Swahili. Keep internal identifiers, database values, accounting codes and API contracts stable; this copy rule applies to user-visible labels, descriptions, help text, sample storefront data and exports.
- **Imagery:** prefer real product/business photos and colourful pictorial thumbnails. Avoid diagrams masquerading as product photography. Reuse existing suitable image assets before creating replacements.
