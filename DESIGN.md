# DESIGN.md — Maze® Multi-Portal Design System

> **Scope:** Authoritative UI, visual-language, token, layout, and component specification across the entire Maze® platform — **Consumer App ("Maze® — Nyumba Yangu")**, **Maze® Mall (`/marketplace`, `/store/:slug`)**, **Maze® Business (21 Verticals POS + ERP)**, **Personal Finance**, **Executive Admin Console**, **Auth / Onboarding**, **Dual-Mode Messenger & EnergyOrb**, and **Print / Thermal Receipts**.
>
> **Core Rule:** Maze intentionally separates the **Owner Storefront System** (consumer storefront & listings), **Actuarial Flat Merchant** (Business POS & ERP), and **Neutral Black Messenger & ThinkingOrbit** idioms tailored to user context. Always follow the exact surface rules below when creating or modifying components.
>
> **Owner UI constraint:** No hero banners, splash headers, oversized promotional panels, or banner-style page introductions anywhere in Maze. Keep page entry points compact and functional. Preserve existing workflows, advertising data, and portal-specific navigation; do not turn sponsored placements into page headers. Decisions about the welcome screen and planner header are pending (see UI-15 and UI-18).
>
> **Platform-Wide Visual Guardrails:** No purple or violet (and no fuchsia or indigo) anywhere in new or updated UI. No decorative gradients. No emojis as icons (use `1.5px`-stroke Lucide icons). No SVG illustrations as product thumbnails (AI-generated or uploaded photos only, seated on the surface color). No regional slang in visible text (English by default, Kiswahili when selected).

---

## 1. Multi-Surface Architecture & Flavor System

Maze builds from a single React 19 + Tailwind CSS v4 codebase driven by `VITE_APP_FLAVOR` (`unified` | `consumer` | `business`) and runtime portal state (`consumer` | `vendor`).

| Surface / Route | App Branding | Visual Idiom | Primary & Surface Tokens (Light / Dark) | Page Canvas (Light / Dark) |
| :--- | :--- | :--- | :--- | :--- |
| **Consumer Storefront & Listings** (`Maze® Mall` `/marketplace`, `/store/:slug`, `Prices`, `Calendar`, `Purchases`, `Planner`, `Summary`, `Downloads`) | **Maze® — Nyumba Yangu** / **Maze® Mall** | **Owner Storefront System** (`20px` cards, no shadows, tabular `KSh` prices, `1.5px` stroke icons, photography on surface) | Primary & text `#141414` / `#FFFFFF`; Surface `#F0F0F2` / `#141414`; Muted `#7A7A7E` / `#B4B4BA` | `#F8F8F8` / `#000000` |
| **Business Counter & Ledger** (`BusinessApp`, `ERP`, `Personal Finance`, `More`, `Admin`) | **Maze® Business** (or Vertical `appTitle`) | **Actuarial Flat Merchant** | `#0F5132` / `#2EAB48` / `vertical.theme.primaryHex` | `#F4F5F7` / `#F6F7F5` |
| **Auth / Messenger / Orb** (`AuthScreen`, `SupportChatModal`, `EnergyOrb`, `ThinkingOrbit`) | Portal-adaptive | **Neutral Black Messenger & Orbit** (no blue; received bubbles slightly lighter than sent) | Neutral black `#141414` / `#1C1C1E` (light `#FFFFFF` / `#F0F0F2`); `Business` keeps emerald accents where applicable | `#0A0A0A` / `#141414` (`#F8F8F8` light) |

### Dynamic HTML Theme & Manifest Tokens (`index.html` & `src/App.tsx`)
- `<body class="bg-[#F8F8F8] text-[#141414]">` (dark twin `#000000` canvas and `#FFFFFF` text via `html[data-maze-theme="dark"]`).
- `<meta name="theme-color">`: `#141414` default in HTML; dynamically updated at runtime to `#2EAB48` in `vendor` (Business) portal and `#141414` in `consumer` portal.
- Manifests: `/manifest.json` (`unified`), `/business-manifest.json` (`business`).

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

### Actuarial Number, Currency & Icon Rules
- **Mandatory `tabular-nums`:** Globally applied on `table`, `th`, `td` and via `.tabular-nums` (`font-variant-numeric: tabular-nums`) on **every** price, stock count, percentage, margin, KPI, invoice total, VAT/tax figure, and barcode/SKU code.
- **Currency Formatting:** Display tabular Kenyan Shillings as `KSh X,XXX` (`tabular-nums`) across the consumer storefront (`PriceTag`, `ProductCard`, listings) and `KES X,XXX` / `KSh X,XXX` in merchant/ERP ledgers and thermal receipts. Show muted strikethrough original prices (`line-through text-[#7A7A7E]` / dark `#B4B4BA`) alongside promo pills (`#FFE4E6` on `#BE123C`).
- **Icon Stroke Weight:** Storefront and consumer UI icons use crisp `1.5px` stroke Lucide icons (`strokeWidth={1.5}`) — never emojis as icons.

---

## 3. Color System & Semantic Tokens

### Owner Storefront System Tokens (Light & Dark Twins)
| Token Role | Light Mode | Dark Twin | Usage |
| :--- | :--- | :--- | :--- |
| **Canvas** | `#F8F8F8` | `#000000` | Primary consumer storefront & listing page background (`--maze-canvas`). |
| **Card / Container** | `#FFFFFF` | `#0A0A0A` | `20px` product cards (`shadow-none`), modals, sticky headers (`--maze-surface`). |
| **Surface (Media / Chips)** | `#F0F0F2` | `#141414` *(elevated `#1C1C1E`)* | Product photography stage, category pills, search inputs, secondary buttons (`--maze-surface-muted`). |
| **Primary & Text Ink** | `#141414` | `#FFFFFF` | Primary actions, active chips, headings, prices, product titles (`--maze-text`). |
| **Muted Text** | `#7A7A7E` | `#B4B4BA` | Store names, locations, strikethrough prices, secondary metadata (`--maze-text-muted`). |
| **Hairline Border** | `#E5E5E7` | `#2C2C2E` | Subtle 1px dividers and card hairlines (`--maze-border`). |
| **Promo Pill** | `#FFE4E6` bg on `#BE123C` text | `#4C0519` bg on `#FDA4AF` text | Discount / promotional tags (`-X%`, `Promo`). |
| **In Stock Pill** | `#DCFCE7` bg on `#15803D` text | `#052E16` bg on `#86EFAC` text | Available stock status pill. |
| **Few Left Pill** | `#FEF3C7` bg on `#B45309` text | `#451A03` bg on `#FCD34D` text | Low-stock urgency pill (`Few Left`). |

### Business ERP & Shared Semantic Tokens
| Token Role | Hex | Hover Hex | Usage |
| :--- | :--- | :--- | :--- |
| **Merchant Forest Green** | `#0F5132` | `#0B3D26` | Default Shopping vertical primary, Business primary CTAs, Bag Checkout CTA, Personal Finance Excel export, Synced badge ink. |
| **Business Brand Emerald** | `#2EAB48` | `#248F3B` | Runtime vendor `theme-color`, Business Auth portal accent & segmented toggle, Business POS/intake primary green CTAs. |
| **Actuarial Retail Orange** | `#E85D04` | — | Merchant action count badges (`rounded-[4px] bg-[#E85D04] text-white`), retail attention accents. |
| **Error / Destructive Red** | `#DC2626` / `#D92B2B` | — | Low/Out-of-stock ERP alerts, failed sync badge, delete row buttons. |

### Business Neutral Surfaces & Sponsorships
- **Business Primary / Secondary Canvas:** `#F4F5F7` / `#F6F7F5` (`.warm-bento-canvas`), `#FFFFFF` ERP panels, `#F8FAFC` POS receipt well, `#0F172A` / `#111827` primary ERP ink, `#475569` / `#6B7280` secondary ERP ink, `#E2E8F0` / `#E5E7EB` hairline borders.
- **Sponsored Integrity (`SponsoredSlotStrip`):** Amber-tinted container `border-[#FCD34D]/80 bg-[#FFFBEB]/75` (`dark` twin `#451A03` / `#FCD34D`), `Sponsored` tag in `#B45309` / `#92400E`, discount badge in `#FFE4E6` on `#BE123C`, plus mandatory transparency subtitle: *"Separate paid slot · Never alters cheapest-first order"*.
- **Prohibited Colors:** Do **not** use purple, violet, fuchsia, or indigo, and do **not** use decorative gradients anywhere in consumer storefront, messaging, or new components.

---

## 4. Complete 21 Business Verticals Theme Registry

Defined in `src/shared/businessVerticals.ts` (`BUSINESS_VERTICALS`). `BusinessApp` injects `vertical.theme` primary/tint tokens for active tabs, mobile bottom dock indicators, quick actions, and vertical badges. Legacy hero-image/gradient fields are retained as catalogue metadata; do not use them for page banners or oversized workspace headers.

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

- **Storefront `20px` Cards (No Shadows):** Consumer storefront `ProductCard` and `GlassPanel` containers use `rounded-[20px]` with `shadow-none` (flat surfaces separated by `#F0F0F2` / `#141414` contrast or `1px` `#E5E5E7` / `#2C2C2E` hairlines).

### Explicit Corner-Radius Hierarchy (Do Not Mix Across Contexts)
| Radius | Applied Surfaces |
| :--- | :--- |
| **`rounded-[4px]`** | Merchant action count badges (`#E85D04`), quick-action inner icon boxes, dense SKU table pills. |
| **`rounded-[6px]`** | `SyncBadge`, `.maze-action-pill` controls, quick-action tiles (`BusinessApp`). |
| **`rounded-[8px]`** | Merchant flat workspace panels, KPI strip container, flat action buttons (`Quick POS`, `Purchases`, `Vendor Market`), Consumer `More` hub cards (`min-h-[92px]`), Claim/Message modals. |
| **`rounded-[10px]` / `rounded-xl` (`12px`)** | `.bento-glass` cards (`10px`), Toast notifications (`rounded-[10px]`), POS quick-tap & receipt panels (`rounded-xl`). |
| **`rounded-[20px]`** | **Owner Storefront System `ProductCard` and `GlassPanel` containers (no box shadows).** |
| **`rounded-2xl` (`16px`) / `rounded-3xl` (`24px`)** | Account & Help Modal (`rounded-3xl`), Auth Legal Modal (`rounded-3xl`), `SupportChatModal` container. |
| **`rounded-full`** | **Permitted only on:** Consumer storefront `CategoryStrip` chips, `ProductCard` top-left status pills (`Promo`, `In Stock`, `Few Left`), `ActionButton` / quick-add `+` controls, `SearchWidget` pill bar, `ThinkingOrbit` / `EnergyOrb`, `.maze-ig-ring` avatars, Messenger chat bubbles. **Never** use `rounded-full` on Merchant Business rectangular workspace buttons. |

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
   - Sticky top bar on `#F8F8F8` / `#FFFFFF` (`dark`: `#000000` / `#0A0A0A`) with `#E5E5E7` (`dark`: `#2C2C2E`) hairline border. Active tab uses `#141414` (`dark`: `#FFFFFF`) ink and underline; `1.5px` stroke icons (`strokeWidth={1.5}`).
   - Mobile bottom / Trip action uses `#141414` primary fill with `#FFFFFF` label (dark twin `#FFFFFF` fill with `#141414` label); `More` opens a clean 2-column `#FFFFFF` (`dark`: `#0A0A0A`) card hub (`rounded-[20px]`, no shadows).
2. **Maze® Mall (`src/components/MarketplaceMallView.tsx`):**
   - Sticky storefront header on `#F8F8F8` / `#FFFFFF` (`dark`: `#000000` / `#0A0A0A`) housing `SearchWidget`, County/Town selector, and Bag trigger badge with `1.5px` stroke icons (`#141414` primary ink, `#7A7A7E` muted ink).
3. **Maze® Business (`src/components/BusinessApp.tsx`):**
   - **Desktop (`lg+`):** Crisp white top bar (`bg-white/95 backdrop-blur-md border-b border-[#E2E8F0]`) with store avatar/identity, horizontal nav tabs using active vertical `primaryHex` + `tintBgCss` / `tintBorderCss`, `SyncBadge`, Business Switcher/Portal toggle, and `More` drawer.
   - **Mobile (`< lg`):** Sticky compact header + **5-item Fixed Bottom Dock** (`lg:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-slate-200`, `.safe-bottom`). Each dock item is `min-h-[48px]`; the active tab displays a crisp top indicator bar colored with `vertical.theme.primaryHex`. `More` opens a 2-column vertical workspace hub.
4. **ERP Console (`src/components/BusinessErpPanel.tsx`):**
   - Contained within `max-w-[1400px]`.
   - **Desktop (`lg+`):** 2-column grid `lg:grid-cols-[248px_1fr]` with a sticky `248px` left category rail (`bg-white border border-slate-200 rounded-xl`).
   - **Mobile (`< lg`):** Slide-out drawer and 2-column module category grid for the 30+ ERP domains.

---

## 7. Core Component Specifications

### A. Consumer Storefront & Listing Grid (`MarketplaceMallView.tsx`, `MarketPricesView.tsx`)
- **Responsive Product Grid:** `grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6`.
- **Category Strip (`CategoryStrip`):** Single-row horizontal scroll (`no-scrollbar`, `rounded-full` chips, inactive `#F0F0F2` / `#141414`, active `#141414` / `#FFFFFF`; dark twins `#141414` / `#FFFFFF` and `#FFFFFF` / `#141414`), `1.5px` stroke icons.
- **Product Card (`ProductCard`) Anatomy:**
  - Container: `rounded-[20px] bg-[#FFFFFF]` (`dark`: `#0A0A0A`) with **no shadows** (`shadow-none`) and subtle `#E5E5E7` (`dark`: `#2C2C2E`) hairline border when needed.
  - Media Stage: Photography rendered directly on the `#F0F0F2` surface (`dark`: `#141414`) — AI-generated or uploaded photos only, never SVG product illustrations. Top-left status pill (`Promo` `#FFE4E6` on `#BE123C`, `In Stock` `#DCFCE7` on `#15803D`, `Few Left` `#FEF3C7` on `#B45309`, with dark twins) and quick-add `ActionButton` (`#141414` on `#FFFFFF`, `1.5px` stroke `+` / check).
  - Details: `PriceTag` in tabular `KSh` (`tabular-nums`), muted strikethrough original price (`#7A7A7E` / `#B4B4BA`) on promos, concise 2-line product title (`#141414` / `#FFFFFF`), single-line muted store/location subtitle (`#7A7A7E` / `#B4B4BA`), and compact `"Message"` `ActionButton`.
- **Store Mini-Page (`/store/:slug`) & Bag Drawer:** Compact `#FFFFFF` (`dark`: `#0A0A0A`) store identity header with `StoreAvatar` (no oversized cover-image header), copyable share link, QR modal (`QrSvgGraphic`), right slide-over `GlassPanel` Bag drawer with fulfillment/payment selectors (`M-Pesa`, `Cash`, `Pay on Delivery`), and `#141414` checkout `ActionButton`.

### B. New Storefront & Shared UI Components (Build Prompt Additions)
The upcoming build prompts add seven dedicated reusable components aligned to the Owner Storefront System and Neutral Black palette:
1. **`PriceTag`:** Renders tabular `KSh` pricing (`tabular-nums`), optional muted strikethrough compare-at price (`#7A7A7E` / `#B4B4BA`), and `#FFE4E6` on `#BE123C` (dark `#4C0519` on `#FDA4AF`) discount pill.
2. **`ProductCard`:** `20px` radius (`rounded-[20px]`), shadowless (`shadow-none`) card pairing `#F0F0F2` (`dark`: `#141414`) photo stage, status pills (`Promo`, `In Stock`, `Few Left`), `PriceTag`, `1.5px` stroke icons, and quick action.
3. **`CategoryStrip`:** Horizontal scrollable filter strip using `#F0F0F2` / `#141414` surface pills, `#141414` / `#FFFFFF` active state, and `1.5px` stroke Lucide icons (no emojis).
4. **`ActionButton`:** Flat, shadowless button primitive (`#141414` primary fill with `#FFFFFF` label, `#F0F0F2` secondary surface with `#141414` label, plus dark twins; no decorative gradients) supporting `1.5px` stroke icons.
5. **`SearchWidget`:** Compact search bar / command trigger on `#F0F0F2` surface (`dark`: `#141414`) with `#141414` (`dark`: `#FFFFFF`) text, `#7A7A7E` (`dark`: `#B4B4BA`) `1.5px` stroke search icon, and `Ctrl/Cmd+K` binding.
6. **`ThinkingOrbit`:** Neutral monochrome concentric orbit activity indicator (`#141414` / `#7A7A7E` light, `#FFFFFF` / `#B4B4BA` dark) — no purple/violet and no decorative gradients.
7. **`GlassPanel`:** Flat/translucent container (`20px` radius, `shadow-none`, `#FFFFFF` / `#F8F8F8` light or `#0A0A0A` / `#141414` dark, `1px` `#E5E5E7` / `#2C2C2E` hairline border) for drawers, modals, and floating panels.

### C. Sponsored Placements (`SponsoredAdBanner.tsx`, `SponsoredSlotStrip.tsx`)
- **`row_break` Banner Cadence:** Injected every **18 product cards** in Mall/Vendor feeds on `#FFFFFF` / `#F0F0F2` (`dark`: `#0A0A0A` / `#141414`) flat card surfaces with `#141414` / `#0F5132` accents (no decorative gradients, no purple/violet).
- **`SponsoredSlotStrip`:** Rendered separately from organic cheapest-first price lists in `border-[#FCD34D]/80 bg-[#FFFBEB]/75` (`dark`: `#451A03`), clearly tagged `Sponsored` (`#B45309` / `#92400E`), promo pill (`#FFE4E6` on `#BE123C`), and transparency notice so promoted items **never** tamper with organic price sorting.

### D. Business Dashboard, POS & SKU Workspace (`BusinessApp.tsx`)
- **Flat Workspace Header Card:** `bg-[#FFFFFF] border border-[#E5E7EB] rounded-[8px] px-4 py-3.5 sm:px-5 sm:py-4` with store name, County/Town, quick-switch buttons (`Quick POS`, `Purchases`, `Vendor Market`, `Inbox`) in `rounded-[8px]` (`vertical.theme.primaryHex` or `#0F5132` primary, `#FFFFFF` secondary).
- **1px-Divided KPI Strip:** Single `#FFFFFF` container (`border border-[#E5E7EB] rounded-[8px]`) displaying 4 metrics (`Tracked SKUs`, `Low Stock Alerts`, `Reorder Capital`, `Stock Valuation`) separated by `divide-y sm:divide-y-0 sm:divide-x divide-[#E5E7EB]`—never 4 disconnected floating shadow cards.
- **Bulk SKU Editor:** Desktop renders a dense multi-column `hidden md:block` `<table>` with `tabular-nums`, inline margin %, 30-day velocity, and subtle `bg-amber-50/50` highlight for low-stock rows. Mobile (`< md`) switches cleanly to stacked SKU cards.
- **Quick POS 2-Pane Till (`xl:grid-cols-12`):**
  - Left 7 columns (`xl:col-span-7`): USB/Bluetooth/Camera barcode input, vertical filter chips, and Quick-Tap SKU tiles (**strict rule:** Quick-Tap tiles display sell price & stock only; never expose wholesale `cost_price` on customer-facing/till tiles).
  - Right 5 columns (`xl:col-span-5`): Sticky `#F8FAFC` (`bg-slate-50`) receipt ticket with itemized qty controls, payment tender selector (`Cash`, `M-Pesa`, `Split`, `Credit`, `Card/Bank`), KRA eTIMS tax summary, and checkout CTA.
- **Purchases 5-Subtab Workflow:** Dedicated operational tabs covering Restock/Receiving, Supplier Ledger/Credit, Shifts & Z-Reports, Expenses/Supplies, and Vertical-specific Intake (e.g., Fleet Dispatch, Ingredients, Events Ops).

### E. Consumer Analytical Views (`CalendarView`, `PlannerView`, `PurchasesView`, `SummaryView`, `DownloadsView`, `PersonalFinanceConsole`)
- **Consumer analytical views (`Calendar`, `Planner`, `Purchases`, `Summary`, `Downloads`):** compact functional section headings and restrained flat panels on `#F8F8F8` / `#FFFFFF` (`dark`: `#000000` / `#0A0A0A`). No full-bleed hero photos, oversized promotional headers, or banner-style page introductions. Decisions about the welcome screen and planner header are pending (see UI-15 and UI-18).
- **`PersonalFinanceConsole.tsx`:** Clean clinical slate (`bg-white border border-slate-200 rounded-lg`), 5-column KPI strip, `#0F5132` Export Excel button, `#141414` / `#BE123C` Export PDF button, `tabular-nums` currency tables, and Monte Carlo budget overrun horizontal progress bars.

### F. Auth Screen (`AuthScreen.tsx`)
- Full-bleed WebP scenic backdrop (`auth_bg_business.webp` for Vendor, `auth_bg_consumer.webp` for Consumer) with clean dark scrim overlay; decisions about the welcome screen layout are pending (see UI-15).
- Top-right `Household` / `Business` pill switcher (only shown in `unified` flavor).
- Centered frosted `GlassPanel` container (`rounded-[20px]`–`rounded-[24px]`, `1px` hairline border, no decorative gradients), paired with high-contrast primary `ActionButton` (`#141414` in Consumer / `#0F5132` in Business) and Google Sign-In button (`bg-white text-[#141414]`).
- Legal / Setup modal: dark scrim overlay with `rounded-[20px]` card.

### G. Dual-Mode Support Chat & Orb (`SupportChatModal.tsx`, `EnergyOrb.tsx`, `ThinkingOrbit`)
- **Shell:** Dual-pane layout (`rounded-[20px]`, `max-w-5xl`, left thread list `w-full md:w-[320px]`, right active thread) with `.maze-chat-doodle` faint tiled pattern.
- **Neutral Black Messaging Palette (No Blue):**
  - Messaging uses the **neutral black palette (no blue)** across surfaces and bubbles (`#0A0A0A` / `#141414` dark canvas, `#F8F8F8` / `#FFFFFF` light canvas).
  - **Sent vs. Received Bubbles:** Sent bubbles use neutral black (`#141414` in light mode, `#1C1C1E` in dark mode with crisp white text); **received bubbles are slightly lighter than sent** (`#F0F0F2` with `#141414` text in light mode; `#2C2C2E` with `#FFFFFF` text in dark mode) so conversation turns remain clearly distinguishable without blue or purple fills.
  - Business mode retains optional emerald status indicators (`#25D366` / `#15803D`) without blue or purple accents.
- **Chat Visuals:** Neutral monochrome or emerald avatar rings (no purple/violet gradient rings); read/delivered checkmarks (`#141414` / `#FFFFFF` or `#15803D`, muted `#7A7A7E` when delivered, `#B45309` clock when offline-queued).
- **Orb & Activity Indicator (`EnergyOrb.tsx`, `ThinkingOrbit`):** Keeps the concentric orbital/particle activity idiom (`sm` `44px`, `md` `80px`, `lg` `144px`) in neutral monochrome (`#141414` / `#7A7A7E`, dark `#FFFFFF` / `#B4B4BA`) without purple/violet or decorative gradients.

### H. `SyncBadge` 5 Semantic States (`SyncBadge.tsx`)
Compact header pill (`rounded-[6px] border text-[11px] font-semibold min-h-[36px]`), icon-only/count on mobile (`sm:hidden`), full status label on `sm+`:
1. **Synced:** `bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]` (`CheckCircle2`)
2. **Offline:** `bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412]` (`WifiOff`)
3. **Syncing:** `bg-[#F0F9FF] border-[#BAE6FD] text-[#0369A1]` (`RefreshCw animate-spin`)
4. **Failed:** `bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]` (`AlertCircle`)
5. **Pending:** `bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]` (`Clock`)

### I. Floating Toasts (`src/App.tsx`)
Positioned cleanly above the mobile bottom dock (`bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6 right-4 z-[90]`), `rounded-[10px]`, `#141414` / `#15803D` (`ok`) or `#BE123C` / `#DC2626` (`err`) high-contrast pill toast.

---

## 8. Visual Assets, Media Compression, Print & Thermal Formats

### A. Product Thumbnails (`ProductThumbnail.tsx`, `ProductCard`)
- **AI-Generated or Uploaded Photos Only:** Do **not** use SVG illustrations as product thumbnails. Product cards render AI-generated or uploaded product photography seated directly on the `#F0F0F2` surface color (`#141414` dark twin) with a clean neutral icon/camera fallback (`1.5px` stroke) when no photo exists yet.
- **External Media:** All rendered external product/banner images must include `referrerPolicy="no-referrer"` and clean fallback handling on `onError` without resorting to decorative SVG product illustrations.

### B. Store Icons & Photo Compression (`StoreIconPicker.tsx`, `lib/imageCompression.ts`)
- **`StoreAvatar`:** Sizes `xs`, `sm`, `chat`, `md`, `lg`; uses crisp `1.5px` stroke Lucide icons on flat neutral/brand surfaces or custom WebP logo.
- **Logo Budget:** Custom uploaded store logos are client-compressed to **WebP <= 8 KB** (`data:image/webp`) for zero-bloat D1/sync replication.

### C. Print & Thermal Receipts (`src/index.css`, `BusinessModals.tsx`)
- **A4 Print Root (`#maze-print-root`):** Hidden on screen (`display: none`). Inside `@media print`: `@page { size: A4; margin: 12mm; }`, hides all `body > *:not(#maze-print-root)`, renders white `#ffffff` sheet. Used for Z-Reports, ERP Financial Statements, Invoices, and Personal Finance Reports.
- **Thermal Till Receipts (58mm / 80mm):** Rendered in `ui-monospace` (`font-mono tabular-nums`), dashed hairline dividers (`border-dashed`), itemized Tax Band codes (`A` Exempt, `B` 16% VAT, `E` 8% Fuel), KRA eTIMS CU invoice/control metadata, and crisp `QrSvgGraphic` (`qrcode` SVG/DataURL) verification block.

---

## 9. Accessibility, Touch Targets & Engineering Guardrails

1. **Tap Targets:** Minimum `36px` (`min-h-[36px]`) for header pills (`SyncBadge`), `38px–42px` for workspace action buttons/inputs, and **`48px`** (`min-h-[48px]`) for mobile bottom dock navigation buttons.
2. **Safe Area Insets:** Use `.safe-top` (`env(safe-area-inset-top)`) and `.safe-bottom` (`calc(6px + env(safe-area-inset-bottom, 0px))`) for notched Android/iOS Capacitor viewports, plus `[id] { scroll-margin-top: 76px; }`.
3. **Reduced Motion:** Global `@media (prefers-reduced-motion: reduce)` reduces all animations/transitions to `0.01ms`—never rely purely on motion for critical state communication.
4. **Zero-Telemetry Cleanliness:** Do **not** inject fake live-status dots, AI sparkle icons (`Sparkles` / `Flame`) in section headings, verbose marketing eyebrow pills above merchant tables, or debug/latency counters in user-facing screens.
5. **Non-Negotiable Visual & Copy Guardrails:**
   - **No purple or violet** (nor fuchsia or indigo), and **no decorative gradients** anywhere in storefront, messaging, or new components.
   - **No emojis as icons** — use `1.5px`-stroke Lucide icons (`strokeWidth={1.5}`).
   - **No SVG illustrations as product thumbnails** — AI-generated or uploaded photos only, on `#F0F0F2` (`#141414` dark twin).
   - **No regional slang in visible text** — clean English by default, Kiswahili when selected. Keep retail copy direct and functional (`"Bulk SKU & Margin Editor"`, `"Quick POS"`, `"Message"`, `"Categories"`, `"Featured Offers"`).
   - **No hero banners** — decisions about the welcome screen and planner header are pending (see UI-15 and UI-18).
6. **POS Privacy Rule:** Customer-facing or cashier Quick-Tap POS tiles must never display wholesale `cost_price` or internal supplier margins.


### J. MALL-7 Price Signals & Specular Edge Utility
- `--maze-price` is the only price/offer red token (`#E00008` light, `#FF6B72` dark). Promoted rows use `--maze-promo-bg: #FDE68A` with `--maze-promo-text: #141414`; offer chips use `--maze-price`.
- `.maze-specular` is permitted only on primary actions and the active Mall bottom-navigation tab. It uses a masked pseudo-element to draw a 1px edge highlight that begins at one corner and fades along the edge. This border-only gradient is the single explicit exception to the no-decorative-gradients rule; it is not a surface/background gradient.
- Under reduced motion or forced-colors, the pseudo-element is removed and the control falls back to a plain 1px current-colour border.