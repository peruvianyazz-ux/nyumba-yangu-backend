-- 0057_school_bookshop.sql
-- School & Bookshop Vertical Extension:
--   1. Effective-dated bookshop policy & tax rules (all seed rows marked NEEDS_VERIFICATION)
--   2. ISBN catalogue entries populated via ISBN import file (publisher, author, edition, CBC/academic level,
--      seasonal term demand markers, edition obsolescence flags & replacement ISBN linking)
--   3. Import batch audit trail (filename, format, row counts)
--   4. Course / Class / CBC Grade catalogues & required item lists
--   5. Stationery stock register with term demand & tax classification
--   6. Publisher consignment batches, sale/return logs & publisher settlements
--   7. Bulk school orders & quotations with deposits and fulfillment ledger journals

-- Ensure required COA accounts exist for bookshop stock, school deposits, consignment payable & obsolescence write-off
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1010', 'Cash in Till & Drawer', 'ASSET', 'DEBIT', 'DEBIT',
  '1005', 3, 'cash', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1020', 'M-Pesa Till / Paybill Wallet', 'ASSET', 'DEBIT', 'DEBIT',
  '1005', 3, 'mpesa', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1030', 'Bank & PDQ Settlement Account', 'ASSET', 'DEBIT', 'DEBIT',
  '1005', 3, 'bank', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1100', 'Accounts Receivable (Deni)', 'ASSET', 'DEBIT', 'DEBIT',
  '1105', 3, 'receivable', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1210', 'Textbooks, Uniforms & Stationery Stock', 'ASSET', 'DEBIT', 'DEBIT',
  '1300', 3, 'inventory', 'school', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1300', 'Inventory Asset (WAC)', 'ASSET', 'DEBIT', 'DEBIT',
  '1200', 3, 'inventory', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2010', 'Accounts Payable (Suppliers)', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2005', 3, 'payable', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2015', 'Publisher Consignment Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2010', 3, 'consignment_payable', 'school', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2100', 'KRA Output VAT & Tax Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'tax_liability', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2310', 'School Term Book-List Deposits Held', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2300', 3, 'deposit', 'school', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4010', 'Merchandise Sales Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'operating_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4025', 'Bulk Institutional & Term Supply Sales', 'REVENUE', 'CREDIT', 'CREDIT',
  '4020', 3, 'operating_revenue', 'school', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5010', 'Cost of Goods Sold', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5105', 'Edition Obsolescence, Breakage & Shrinkage Loss', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 1. Effective-dated Bookshop & School Supply Policy Rules (no hardcoded constants)
CREATE TABLE IF NOT EXISTS bookshop_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'STATIONERY_TAX_RATE_BPS',
      'TEXTBOOK_TAX_RATE_BPS',
      'CONSIGNMENT_DEFAULT_FEE_BPS',
      'SCHOOL_ORDER_MIN_DEPOSIT_BPS',
      'TERM_1_PEAK_START_MMDD',
      'TERM_2_PEAK_START_MMDD',
      'TERM_3_PEAK_START_MMDD',
      'OBSOLESCENCE_WRITEDOWN_BPS'
    )
  ),
  value_int INTEGER NOT NULL,
  unit TEXT NOT NULL DEFAULT 'bps',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (
    verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')
  ),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookshop_policy_lookup
  ON bookshop_policy_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO bookshop_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_sch_stat_vat', b.id, 'main', 'STATIONERY_TAX_RATE_BPS', 1600, 'bps', '1970-01-01',
  'NEEDS_VERIFICATION', 'Default Kenya VAT rate on stationery/supplies (1600 bps) - verify KRA regime & zero-rating before filing.', 'migration_0057', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bookshop_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_sch_book_vat', b.id, 'main', 'TEXTBOOK_TAX_RATE_BPS', 0, 'bps', '1970-01-01',
  'NEEDS_VERIFICATION', 'Default tax rate on printed textbooks (0 bps) - verify current KRA VAT Act schedule status.', 'migration_0057', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bookshop_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_sch_cons_fee', b.id, 'main', 'CONSIGNMENT_DEFAULT_FEE_BPS', 2000, 'bps', '1970-01-01',
  'NEEDS_VERIFICATION', 'Default bookshop consignment margin/commission (2000 bps = 20%) - verify publisher agreement.', 'migration_0057', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bookshop_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_sch_ord_dep', b.id, 'main', 'SCHOOL_ORDER_MIN_DEPOSIT_BPS', 4000, 'bps', '1970-01-01',
  'NEEDS_VERIFICATION', 'Recommended minimum school bulk order deposit (4000 bps = 40%) before stock reservation.', 'migration_0057', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bookshop_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_sch_t1_mmdd', b.id, 'main', 'TERM_1_PEAK_START_MMDD', 1215, 'mmdd', '1970-01-01',
  'NEEDS_VERIFICATION', 'Term 1 back-to-school stock surge marker (MMDD 1215 = Dec 15) - verify Ministry of Education calendar.', 'migration_0057', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bookshop_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_sch_t2_mmdd', b.id, 'main', 'TERM_2_PEAK_START_MMDD', 415, 'mmdd', '1970-01-01',
  'NEEDS_VERIFICATION', 'Term 2 opening peak marker (MMDD 0415 = Apr 15) - verify Ministry of Education calendar.', 'migration_0057', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bookshop_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_sch_t3_mmdd', b.id, 'main', 'TERM_3_PEAK_START_MMDD', 815, 'mmdd', '1970-01-01',
  'NEEDS_VERIFICATION', 'Term 3 opening peak marker (MMDD 0815 = Aug 15) - verify Ministry of Education calendar.', 'migration_0057', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bookshop_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_sch_obs_bps', b.id, 'main', 'OBSOLESCENCE_WRITEDOWN_BPS', 10000, 'bps', '1970-01-01',
  'NEEDS_VERIFICATION', 'Default write-down proportion for obsolete textbook editions (10000 bps = 100%).', 'migration_0057', b.created_at, b.created_at
FROM businesses b;

-- 2. ISBN Import File Batches (tracks only user-supplied import files; never scraped/fabricated)
CREATE TABLE IF NOT EXISTS bookshop_import_batches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  filename TEXT NOT NULL,
  file_format TEXT NOT NULL CHECK (file_format IN ('CSV', 'TSV', 'JSON')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  imported_rows INTEGER NOT NULL DEFAULT 0,
  skipped_rows INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  imported_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bookshop_import_batches_biz
  ON bookshop_import_batches (business_id, created_at DESC);

-- 3. ISBN Book Catalogue (publisher, author, edition, academic/CBC level, term demand & obsolescence)
CREATE TABLE IF NOT EXISTS bookshop_isbn_catalogue (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  isbn_13 TEXT NOT NULL,
  isbn_10 TEXT,
  sku_id TEXT,
  title TEXT NOT NULL,
  publisher TEXT NOT NULL,
  author TEXT NOT NULL,
  edition TEXT NOT NULL,
  publication_year INTEGER,
  academic_level TEXT NOT NULL CHECK (
    academic_level IN (
      'ECDE_PP1_PP2',
      'LOWER_PRIMARY_G1_G3',
      'UPPER_PRIMARY_G4_G6',
      'JUNIOR_SCHOOL_G7_G9',
      'SENIOR_SCHOOL_G10_G12',
      'KCSE_SECONDARY',
      'TERTIARY_COLLEGE',
      'GENERAL_REFERENCE'
    )
  ),
  cbc_grade TEXT NOT NULL DEFAULT 'All Grades',
  subject TEXT NOT NULL DEFAULT 'General',
  curriculum TEXT NOT NULL DEFAULT 'CBC',
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  sell_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (sell_price_minor >= 0),
  stock_qty REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 5,
  is_consignment INTEGER NOT NULL DEFAULT 0 CHECK (is_consignment IN (0, 1)),
  term_demand_marker TEXT NOT NULL DEFAULT 'ALL_YEAR' CHECK (
    term_demand_marker IN ('TERM_1', 'TERM_2', 'TERM_3', 'ALL_YEAR', 'NONE')
  ),
  term_demand_multiplier_bps INTEGER NOT NULL DEFAULT 10000 CHECK (term_demand_multiplier_bps >= 0),
  obsolescence_status TEXT NOT NULL DEFAULT 'CURRENT' CHECK (
    obsolescence_status IN ('CURRENT', 'SUPERSEDED', 'OBSOLETE')
  ),
  superseded_by_isbn TEXT,
  obsolescence_reason TEXT,
  obsolete_since_date TEXT,
  import_batch_id TEXT,
  source_origin TEXT NOT NULL DEFAULT 'IMPORT_FILE' CHECK (source_origin IN ('IMPORT_FILE', 'MANUAL')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, isbn_13)
);

CREATE INDEX IF NOT EXISTS idx_bookshop_isbn_biz_level
  ON bookshop_isbn_catalogue (business_id, academic_level, obsolescence_status, term_demand_marker);

CREATE INDEX IF NOT EXISTS idx_bookshop_isbn_biz_pub
  ON bookshop_isbn_catalogue (business_id, publisher, title);

-- 4. Course / Class / CBC Grade Catalogues
CREATE TABLE IF NOT EXISTS bookshop_course_catalogues (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  catalogue_code TEXT NOT NULL,
  title TEXT NOT NULL,
  school_name TEXT,
  academic_level TEXT NOT NULL,
  class_or_course_name TEXT NOT NULL,
  term_label TEXT NOT NULL DEFAULT 'Term 1',
  academic_year TEXT NOT NULL DEFAULT '2026',
  student_headcount_est INTEGER NOT NULL DEFAULT 30 CHECK (student_headcount_est >= 0),
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, catalogue_code)
);

CREATE INDEX IF NOT EXISTS idx_bookshop_course_cat_biz
  ON bookshop_course_catalogues (business_id, academic_level, active, updated_at DESC);

CREATE TABLE IF NOT EXISTS bookshop_course_catalogue_items (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  catalogue_id TEXT NOT NULL,
  item_kind TEXT NOT NULL CHECK (item_kind IN ('ISBN_BOOK', 'STATIONERY')),
  isbn_entry_id TEXT,
  stationery_item_id TEXT,
  item_label TEXT NOT NULL,
  isbn_13 TEXT,
  subject TEXT,
  qty_per_student REAL NOT NULL DEFAULT 1 CHECK (qty_per_student > 0),
  is_mandatory INTEGER NOT NULL DEFAULT 1 CHECK (is_mandatory IN (0, 1)),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookshop_course_items_cat
  ON bookshop_course_catalogue_items (business_id, catalogue_id);

-- 5. Stationery Stock Register
CREATE TABLE IF NOT EXISTS bookshop_stationery_items (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  item_code TEXT NOT NULL,
  sku_id TEXT,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'EXERCISE_BOOKS' CHECK (
    category IN (
      'EXERCISE_BOOKS',
      'WRITING_INSTRUMENTS',
      'GEOMETRY_MATH',
      'LAB_ART',
      'BAGS_LUNCHBOXES',
      'OFFICE_PAPER',
      'OTHER'
    )
  ),
  brand TEXT,
  unit TEXT NOT NULL DEFAULT 'piece',
  pack_size INTEGER NOT NULL DEFAULT 1 CHECK (pack_size >= 1),
  stock_qty REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 10,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  sell_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (sell_price_minor >= 0),
  term_demand_marker TEXT NOT NULL DEFAULT 'ALL_YEAR' CHECK (
    term_demand_marker IN ('TERM_1', 'TERM_2', 'TERM_3', 'ALL_YEAR', 'NONE')
  ),
  term_demand_multiplier_bps INTEGER NOT NULL DEFAULT 10000 CHECK (term_demand_multiplier_bps >= 0),
  tax_category TEXT NOT NULL DEFAULT 'STANDARD' CHECK (tax_category IN ('STANDARD', 'EXEMPT')),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, item_code)
);

CREATE INDEX IF NOT EXISTS idx_bookshop_stationery_biz
  ON bookshop_stationery_items (business_id, category, term_demand_marker);

-- 6. Consignment Stock & Publisher Settlements
CREATE TABLE IF NOT EXISTS bookshop_consignment_batches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  batch_no TEXT NOT NULL,
  publisher_name TEXT NOT NULL,
  publisher_supplier_id TEXT,
  publisher_contact TEXT,
  isbn_entry_id TEXT,
  isbn_13 TEXT NOT NULL,
  book_title TEXT NOT NULL,
  received_date TEXT NOT NULL,
  return_deadline_date TEXT,
  qty_received INTEGER NOT NULL CHECK (qty_received > 0),
  qty_sold INTEGER NOT NULL DEFAULT 0 CHECK (qty_sold >= 0),
  qty_returned INTEGER NOT NULL DEFAULT 0 CHECK (qty_returned >= 0),
  qty_settled INTEGER NOT NULL DEFAULT 0 CHECK (qty_settled >= 0),
  publisher_unit_cost_minor INTEGER NOT NULL CHECK (publisher_unit_cost_minor >= 0),
  retail_unit_price_minor INTEGER NOT NULL CHECK (retail_unit_price_minor >= 0),
  commission_bps INTEGER NOT NULL DEFAULT 2000 CHECK (commission_bps >= 0),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (
    status IN ('OPEN', 'PARTIALLY_SETTLED', 'SETTLED', 'CLOSED_RETURNED')
  ),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, batch_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bookshop_consignment_biz
  ON bookshop_consignment_batches (business_id, status, publisher_name);

CREATE TABLE IF NOT EXISTS bookshop_consignment_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  batch_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('SALE', 'RETURN')),
  event_date TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  sale_revenue_minor INTEGER NOT NULL DEFAULT 0,
  publisher_payable_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bookshop_cons_events_batch
  ON bookshop_consignment_events (business_id, batch_id, event_date DESC);

CREATE TABLE IF NOT EXISTS bookshop_consignment_settlements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  settlement_no TEXT NOT NULL,
  publisher_name TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  settlement_date TEXT NOT NULL,
  qty_settled INTEGER NOT NULL CHECK (qty_settled > 0),
  gross_publisher_amount_minor INTEGER NOT NULL CHECK (gross_publisher_amount_minor > 0),
  payment_method TEXT NOT NULL DEFAULT 'bank',
  payment_reference TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, settlement_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bookshop_cons_settle_biz
  ON bookshop_consignment_settlements (business_id, settlement_date DESC);

-- 7. Bulk School Orders & Quotations
CREATE TABLE IF NOT EXISTS bookshop_school_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_no TEXT NOT NULL,
  school_name TEXT NOT NULL,
  contact_person TEXT,
  contact_phone TEXT,
  school_kra_pin TEXT,
  catalogue_id TEXT,
  academic_term TEXT NOT NULL DEFAULT 'Term 1',
  academic_year TEXT NOT NULL DEFAULT '2026',
  status TEXT NOT NULL DEFAULT 'QUOTATION' CHECK (
    status IN ('QUOTATION', 'DEPOSIT_PAID', 'CONFIRMED', 'PARTIAL_DISPATCH', 'FULFILLED', 'CANCELLED')
  ),
  quote_date TEXT NOT NULL,
  valid_until_date TEXT,
  expected_delivery_date TEXT,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  quoted_total_minor INTEGER NOT NULL DEFAULT 0,
  deposit_paid_minor INTEGER NOT NULL DEFAULT 0,
  balance_due_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'bank',
  deposit_journal_id TEXT,
  fulfillment_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, order_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bookshop_orders_biz
  ON bookshop_school_orders (business_id, status, academic_term, quote_date DESC);

CREATE TABLE IF NOT EXISTS bookshop_school_order_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  item_kind TEXT NOT NULL CHECK (item_kind IN ('ISBN_BOOK', 'STATIONERY')),
  isbn_entry_id TEXT,
  stationery_item_id TEXT,
  isbn_13 TEXT,
  description TEXT NOT NULL,
  qty_ordered REAL NOT NULL CHECK (qty_ordered > 0),
  qty_delivered REAL NOT NULL DEFAULT 0,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  line_tax_minor INTEGER NOT NULL DEFAULT 0,
  line_total_minor INTEGER NOT NULL DEFAULT 0,
  is_consignment INTEGER NOT NULL DEFAULT 0 CHECK (is_consignment IN (0, 1)),
  consignment_batch_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_bookshop_order_lines_ord
  ON bookshop_school_order_lines (business_id, order_id, line_no ASC);
