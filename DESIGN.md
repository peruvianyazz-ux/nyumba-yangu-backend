# DESIGN.md — Maze Business Design System

## 1. Typography & Actuarial Number Precision
- Load `IBM Plex Sans` (weights 400, 500, 600) and `IBM Plex Mono` (weights 400, 500, 600) via Google Fonts. Ban `Inter` and `Roboto`.
- Apply `font-variant-numeric: tabular-nums` globally to all prices (`KES`/`Ksh`), SKU counts, valuations, margins, percentages, and table columns so digits align vertically.
- Use `IBM Plex Mono` (`font-mono tabular-nums`) for currency amounts, SKU codes, stock counts, and percentages.

## 2. Closed Color Palette (No Gradients, No Glows)
- Page Canvas: `#F6F6F4` (warm neutral gray)
- Card Surface: `#FFFFFF`
- Primary Ink: `#111827`
- Secondary Ink: `#6B7280`
- Brand Primary (Merchant/POS): `#0F5132` (deep flat forest green — no gradients)
- Action Accent (Storefront `+` / Cart): `#E85D04` (crisp retail orange — flat solid, no gradients)
- Borders: `1px solid #E5E7EB` (no soft drop shadows, no backdrop blur)

## 3. Strict Anti-Slop Subtraction Rules
- **ZERO uppercase eyebrow pills:** Delete tiny uppercase labels above headings (`MERCHANT POS & SHELF COMMAND`, `SHOPPING & RETAIL QUICK ACTIONS`, `VERIFIED STORE PROMOS`, `HOME, HOSTEL & FAMILY PACKS`, `LIMITED-TIME PRICE DROPS`, `FEATURED WHOLESALE DEALS`, `LIVE STORE PROMOTIONS`, etc.).
- **ZERO decorative status dots or heading emojis:** Remove glowing/pulsing status dots (such as next to `USB / Bluetooth Scanner Ready`) and remove decorative emojis or icons (`✨`, `🔥`, `<Sparkles />`, `<Flame />`) from section headers.
- **Plain, direct Kenyan retail copy:** Replace AI buzzwords with short 2–3 word functional labels:
  - `"Fast Bulk SKU Editor & Margin Intelligence"` → `"Bulk SKU & Margin Editor"`
  - `"Tailored one-tap shortcuts for your workspace"` → Remove completely
  - `"Shop Every Kenyan Aisle & Service"` → `"Categories"`
  - `"Featured Campaigns & Bundles"` → `"Featured Offers"`
- **Crisp, human-built geometry (reduced corner radius):**
  - Keep separate functional action buttons (`Quick POS`, `Purchases`, `Vendor Market`, etc.) styled as crisp rectangular controls (`4px`–`6px` radius, `rounded-[6px]` or `rounded-[4px]`), never `rounded-full` pills on action buttons.
  - Cards and panels use `8px` radius (`rounded-[8px]`), `#FFFFFF` background, and `1px solid #E5E7EB` border.
  - Top-left stock/discount tags use crisp `4px` corners (`rounded-[4px]`).
- **Flatten nested boxes:**
  - On the Merchant Dashboard, replace the dark green gradient hero card and nested translucent pills with a clean, flat `#FFFFFF` header bar (`1px solid #E5E7EB` bottom border) showing the shop name, location, and separate flat action buttons (`Quick POS`, `Purchases`, `Vendor Market`).
  - Place the 4 KPI metrics (`Tracked SKUs`, `Low Stock Alerts`, `Reorder Capital`, `Stock Valuation`) in a single flat horizontal strip (`#FFFFFF`, `1px solid #E5E7EB`, `8px` radius) separated by `1px` vertical dividers (`#E5E7EB`) instead of 4 separate floating cards.
- **Clean Storefront Product Cards (Naivas/Quickmart style):**
  - White `#FFFFFF` cards on `#F6F6F4` background with `1px solid #E5E7EB` border and `8px` radius.
  - Top-left stock/discount tag crisp and square (`4px` radius).
  - Bold `IBM Plex Mono` (`tabular-nums`) price (`KES 82`), cancelled-in-grey original price when on promo alongside crisp promo price and savings, clean 2-line product title, subtle vendor name below, and a single flat `+` or `Add` button (`#E85D04`, `6px` radius).
  - Short `"Message"` button in place of verbose `"Claim Voucher / Message Store"` button text.
