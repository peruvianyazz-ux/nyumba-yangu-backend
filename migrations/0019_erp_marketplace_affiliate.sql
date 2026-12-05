-- 0019: Double-Entry ERP, Incremental account_balances rollups, Fixed Assets,
-- Admin SaaS ERP, Canonical WebP R2 Media, Multi-Vendor Marketplace Orders,
-- and Zero-Custody Affiliate Attributions.

CREATE TABLE IF NOT EXISTS coa_accounts (
  business_id TEXT NOT NULL,
  account_code TEXT NOT NULL,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL, -- ASSET | LIABILITY | EQUITY | REVENUE | EXPENSE
  normal_side TEXT NOT NULL,  -- DEBIT | CREDIT
  subtype TEXT,
  vertical_tag TEXT,
  is_system INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, account_code)
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  entry_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  source_type TEXT NOT NULL, -- POS_SALE | CREDIT_NOTE | DENI_PAYMENT | RESTOCK | EXPENSE | PAYROLL | DEPRECIATION | FX_REVAL | AFFILIATE | SAAS_BILLING | MANUAL
  source_id TEXT,
  memo TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES',
  fx_rate REAL NOT NULL DEFAULT 1,
  total_debit_kes REAL NOT NULL,
  total_credit_kes REAL NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_journal_entries_biz_date ON journal_entries (business_id, entry_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_journal_entries_source ON journal_entries (business_id, source_type, source_id);

CREATE TABLE IF NOT EXISTS journal_lines (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  account_code TEXT NOT NULL,
  debit_kes REAL NOT NULL DEFAULT 0,
  credit_kes REAL NOT NULL DEFAULT 0,
  line_memo TEXT,
  dimension_tag TEXT -- optional vehicle/event/branch/staff tag
);

CREATE INDEX IF NOT EXISTS idx_journal_lines_journal ON journal_lines (journal_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_biz_period ON journal_lines (business_id, period_ym, account_code);

CREATE TABLE IF NOT EXISTS account_balances (
  business_id TEXT NOT NULL,
  account_code TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  debit_total REAL NOT NULL DEFAULT 0,
  credit_total REAL NOT NULL DEFAULT 0,
  net_balance REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, account_code, period_ym)
);

CREATE INDEX IF NOT EXISTS idx_account_balances_biz_period ON account_balances (business_id, period_ym);

CREATE TABLE IF NOT EXISTS fixed_assets (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  name TEXT NOT NULL,
  asset_category TEXT NOT NULL,
  purchase_date TEXT NOT NULL,
  cost_kes REAL NOT NULL,
  salvage_value_kes REAL NOT NULL DEFAULT 0,
  useful_life_months INTEGER NOT NULL DEFAULT 36,
  accumulated_dep_kes REAL NOT NULL DEFAULT 0,
  last_depreciated_ym TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fixed_assets_biz ON fixed_assets (business_id, status);

CREATE TABLE IF NOT EXISTS admin_saas_expenses (
  id TEXT PRIMARY KEY,
  category_code TEXT NOT NULL, -- 5210 Infra/API Costs | 5220 Agent Commissions | 5230 Admin Operating Expenses
  title TEXT NOT NULL,
  vendor_name TEXT,
  amount_kes REAL NOT NULL,
  expense_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'mpesa',
  reference TEXT,
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_saas_expenses_date ON admin_saas_expenses (expense_date DESC);

CREATE TABLE IF NOT EXISTS canonical_media (
  media_id TEXT PRIMARY KEY,
  canonical_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'image/webp',
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  inline_fallback TEXT,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_canonical_media_canon ON canonical_media (canonical_id);
CREATE INDEX IF NOT EXISTS idx_canonical_media_hash ON canonical_media (content_hash);

CREATE TABLE IF NOT EXISTS marketplace_orders (
  id TEXT PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE, -- ORD-XXXX
  parent_checkout_id TEXT,
  business_id TEXT NOT NULL,
  shop_name TEXT NOT NULL,
  store_slug TEXT NOT NULL,
  shopper_hash TEXT NOT NULL,
  shopper_name TEXT NOT NULL,
  shopper_phone TEXT NOT NULL,
  fulfillment_mode TEXT NOT NULL, -- CLICK_COLLECT | LOCAL_DELIVERY
  delivery_address TEXT,
  payment_method TEXT NOT NULL, -- VENDOR_MPESA_STK | CASH_ON_PICKUP_DELIVERY
  payment_status TEXT NOT NULL DEFAULT 'PENDING_VENDOR_DIRECT',
  vendor_mpesa_ref TEXT,
  subtotal_kes REAL NOT NULL DEFAULT 0,
  discount_kes REAL NOT NULL DEFAULT 0,
  total_kes REAL NOT NULL DEFAULT 0,
  items_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'NEW', -- NEW | CONFIRMED | READY | REDEEMED_AND_PAID | CANCELLED
  redeemed_sale_id TEXT,
  kra_rcpt_no TEXT,
  source_surface TEXT NOT NULL DEFAULT 'shop_subdomain',
  referral_tag TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_biz ON marketplace_orders (business_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_code ON marketplace_orders (order_code);

CREATE TABLE IF NOT EXISTS affiliate_attributions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE, -- ORD-XXXX or CLM-XXXX
  code_type TEXT NOT NULL,   -- ORDER | VOUCHER_CLAIM
  shopper_hash TEXT NOT NULL,
  business_id TEXT NOT NULL,
  shop_name TEXT,
  sku_id TEXT,
  sku_name TEXT,
  promo_id TEXT,
  promo_title TEXT,
  discovery_timestamp TEXT NOT NULL,
  source_surface TEXT NOT NULL, -- shop_subdomain | marketplace_path | consumer_app | store_mini_page
  referral_tag TEXT,
  discount_pct REAL NOT NULL DEFAULT 0,
  discount_kes REAL NOT NULL DEFAULT 0,
  order_total_kes REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'CLAIMED', -- CLAIMED | REDEEMED_AND_PAID | EXPIRED | VOID
  sale_id TEXT,
  kra_rcpt_no TEXT,
  commission_rate_pct REAL NOT NULL DEFAULT 0,
  commission_amount_kes REAL NOT NULL DEFAULT 0,
  billed_cycle_ym TEXT,
  billed_invoice_id TEXT,
  redeemed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_affiliate_attr_biz ON affiliate_attributions (business_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_affiliate_attr_code ON affiliate_attributions (code);
