-- 0078_canonical_catalog_network.sql
-- Formalised Canonical Product Catalogue, Aliases & Synonyms, Seller Identifier Mappings,
-- Unmatched Item Moderation Queue, Effective-Dated Regulatory Classes, and Three-Tier Network Listings.
-- Note: Legacy canonical_catalog (0004) used ref_price REAL; ref_price_minor INTEGER is added here
-- for integer minor-unit precision while preserving legacy columns.
-- All regulatory seed rows are marked NEEDS_VERIFICATION (no invented registration numbers).

-- 1. Formalise canonical_catalog with GTIN, manufacturer, standard_name, attributes,
--    packaging hierarchy, unit of measure, regulatory class, images, and source provenance.
ALTER TABLE canonical_catalog ADD COLUMN gtin TEXT;
ALTER TABLE canonical_catalog ADD COLUMN manufacturer TEXT;
ALTER TABLE canonical_catalog ADD COLUMN standard_name TEXT;
ALTER TABLE canonical_catalog ADD COLUMN attributes_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE canonical_catalog ADD COLUMN packaging_hierarchy_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE canonical_catalog ADD COLUMN unit_of_measure TEXT;
ALTER TABLE canonical_catalog ADD COLUMN regulatory_class_code TEXT NOT NULL DEFAULT 'UNCLASSIFIED';
ALTER TABLE canonical_catalog ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE canonical_catalog ADD COLUMN source_provenance_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE canonical_catalog ADD COLUMN ref_price_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE canonical_catalog ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION';
ALTER TABLE canonical_catalog ADD COLUMN status TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE canonical_catalog ADD COLUMN created_at TEXT;
ALTER TABLE canonical_catalog ADD COLUMN updated_at TEXT;

CREATE INDEX IF NOT EXISTS idx_canonical_catalog_gtin
  ON canonical_catalog (gtin);

CREATE INDEX IF NOT EXISTS idx_canonical_catalog_std_name
  ON canonical_catalog (standard_name);

CREATE INDEX IF NOT EXISTS idx_canonical_catalog_reg_class
  ON canonical_catalog (regulatory_class_code, status);

-- 2. Effective-dated Regulatory Classes (never hardcoded constants; all defaults NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS canonical_regulatory_classes (
  id TEXT PRIMARY KEY,
  class_code TEXT NOT NULL,
  authority_code TEXT NOT NULL,
  name TEXT NOT NULL,
  requires_license INTEGER NOT NULL DEFAULT 0 CHECK (requires_license IN (0, 1)),
  requires_batch_expiry INTEGER NOT NULL DEFAULT 0 CHECK (requires_batch_expiry IN (0, 1)),
  restricted_channel_only INTEGER NOT NULL DEFAULT 0 CHECK (restricted_channel_only IN (0, 1)),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (class_code, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_canonical_reg_classes_lookup
  ON canonical_regulatory_classes (class_code, active, effective_from DESC);

INSERT OR IGNORE INTO canonical_regulatory_classes (
  id, class_code, authority_code, name, requires_license, requires_batch_expiry,
  restricted_channel_only, effective_from, effective_to, verification_status,
  active, notes, updated_by, created_at, updated_at
) VALUES
  (
    'reg_unclassified_2025',
    'UNCLASSIFIED',
    'MAZE_CATALOG',
    'Unclassified General Merchandise (Verify Class)',
    0,
    0,
    0,
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Default placeholder regulatory class until product class is verified.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'reg_food_kebs_2025',
    'GENERAL_FOOD_BEVERAGE',
    'KEBS',
    'Packaged Food & Agricultural Produce (Verify Standard)',
    0,
    1,
    0,
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Placeholder class for food/pantry staples requiring batch/expiry awareness; verify KEBS mark rules.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'reg_pharma_ppb_2025',
    'PHARMA_CONTROLLED',
    'PPB',
    'Pharmacy & Healthcare Regulated Class (Verify Schedule)',
    1,
    1,
    1,
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Placeholder class for regulated healthcare products; verify PPB schedule and licensing.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'reg_agro_pcpb_2025',
    'AGROVET_INPUT',
    'PCPB',
    'Agrovet & Crop Input Class (Verify Registration)',
    1,
    1,
    1,
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Placeholder class for agrovet inputs; verify PCPB registration requirements.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'reg_energy_epra_2025',
    'LPG_PETROLEUM',
    'EPRA',
    'LPG & Petroleum Energy Class (Verify Permit)',
    1,
    0,
    0,
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Placeholder class for LPG/petroleum goods; verify EPRA permit requirements.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  );

-- 3. Token & Phrase Synonym Rules (DB-backed, effective-dated)
CREATE TABLE IF NOT EXISTS canonical_token_synonyms (
  id TEXT PRIMARY KEY,
  synonym_type TEXT NOT NULL DEFAULT 'TOKEN' CHECK (synonym_type IN ('TOKEN', 'PHRASE')),
  source_term TEXT NOT NULL,
  target_term TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en-KE',
  effective_from TEXT NOT NULL DEFAULT '2025-01-01',
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (synonym_type, source_term, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_canonical_synonyms_active
  ON canonical_token_synonyms (active, synonym_type, source_term);

INSERT OR IGNORE INTO canonical_token_synonyms (
  id, synonym_type, source_term, target_term, locale, effective_from, effective_to,
  verification_status, active, notes, created_by, created_at, updated_at
) VALUES
  ('syn_mchele_rice', 'TOKEN', 'mchele', 'rice', 'sw-KE', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Swahili term for rice', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('syn_basmat_basmati', 'TOKEN', 'basmat', 'basmati', 'en-KE', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Common spelling variant for basmati', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('syn_sukari_sugar', 'TOKEN', 'sukari', 'sugar', 'sw-KE', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Swahili term for sugar', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('syn_maziwa_milk', 'TOKEN', 'maziwa', 'milk', 'sw-KE', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Swahili term for milk', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('syn_chumvi_salt', 'TOKEN', 'chumvi', 'salt', 'sw-KE', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Swahili term for salt', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('syn_maharagwe_bean', 'TOKEN', 'maharagwe', 'bean', 'sw-KE', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Swahili term for beans', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('syn_green_grams_ndengu', 'PHRASE', 'green grams', 'ndengu', 'en-KE', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Kenyan English to Swahili legume variant', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('syn_unga_ugali_maize', 'PHRASE', 'unga wa ugali', 'maize flour', 'sw-KE', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Swahili phrase for maize meal', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('syn_cooking_gas_lpg', 'PHRASE', 'cooking gas', 'lpg gas', 'en-KE', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Common term for LPG cylinder refills', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z');

-- 4. Product Alias Table (order-invariant normalized token key + exact normalized phrase)
CREATE TABLE IF NOT EXISTS canonical_product_aliases (
  id TEXT PRIMARY KEY,
  canonical_id TEXT NOT NULL,
  alias_text TEXT NOT NULL,
  normalized_alias_text TEXT NOT NULL,
  normalized_token_key TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en-KE',
  source_kind TEXT NOT NULL DEFAULT 'CURATED'
    CHECK (source_kind IN ('CURATED', 'MODERATION_APPROVED', 'VENDOR_IMPORT', 'PARTNER_FEED')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (canonical_id, normalized_alias_text)
);

CREATE INDEX IF NOT EXISTS idx_canonical_aliases_token_key
  ON canonical_product_aliases (normalized_token_key, active);

CREATE INDEX IF NOT EXISTS idx_canonical_aliases_norm_text
  ON canonical_product_aliases (normalized_alias_text, active);

CREATE INDEX IF NOT EXISTS idx_canonical_aliases_canonical
  ON canonical_product_aliases (canonical_id, active);

-- 5. Seller / Partner Identifier Mappings (preserves seller original_description; tenant-scoped)
CREATE TABLE IF NOT EXISTS canonical_seller_mappings (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  listing_type TEXT NOT NULL DEFAULT 'direct_vendor'
    CHECK (listing_type IN ('direct_vendor', 'partner', 'affiliate')),
  partner_code TEXT,
  seller_identifier_type TEXT NOT NULL DEFAULT 'SKU_CODE'
    CHECK (seller_identifier_type IN ('SKU_CODE', 'SKU_ID', 'BARCODE_GTIN', 'PARTNER_ITEM_ID', 'AFFILIATE_OFFER_ID')),
  seller_identifier TEXT NOT NULL,
  canonical_id TEXT NOT NULL,
  original_description TEXT NOT NULL,
  original_brand TEXT,
  original_unit TEXT,
  original_gtin TEXT,
  original_specs TEXT,
  normalized_token_key TEXT,
  mapping_status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (mapping_status IN ('ACTIVE', 'PENDING_REVIEW', 'SUPERSEDED', 'REJECTED')),
  match_method TEXT NOT NULL DEFAULT 'MANUAL'
    CHECK (match_method IN ('EXACT_GTIN', 'EXACT_ALIAS', 'SYNONYM_TOKEN', 'MODERATOR_APPROVED', 'PROMOTED_NEW', 'MANUAL')),
  confidence_bps INTEGER NOT NULL DEFAULT 10000 CHECK (confidence_bps >= 0 AND confidence_bps <= 10000),
  source_provenance_json TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_canonical_seller_map_unique
  ON canonical_seller_mappings (business_id, listing_type, seller_identifier_type, seller_identifier);

CREATE INDEX IF NOT EXISTS idx_canonical_seller_map_biz
  ON canonical_seller_mappings (business_id, branch_id, mapping_status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_canonical_seller_map_canon
  ON canonical_seller_mappings (canonical_id, mapping_status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_canonical_seller_map_idem
  ON canonical_seller_mappings (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 6. Moderation Queue for Unmatched Items with Suggested Matches
CREATE TABLE IF NOT EXISTS canonical_moderation_queue (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  listing_type TEXT NOT NULL DEFAULT 'direct_vendor'
    CHECK (listing_type IN ('direct_vendor', 'partner', 'affiliate')),
  partner_code TEXT,
  seller_identifier_type TEXT NOT NULL DEFAULT 'SKU_CODE'
    CHECK (seller_identifier_type IN ('SKU_CODE', 'SKU_ID', 'BARCODE_GTIN', 'PARTNER_ITEM_ID', 'AFFILIATE_OFFER_ID')),
  seller_identifier TEXT NOT NULL,
  original_description TEXT NOT NULL,
  original_brand TEXT,
  original_unit TEXT,
  extracted_gtin TEXT,
  category_hint TEXT,
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  normalized_token_key TEXT,
  suggested_matches_json TEXT NOT NULL DEFAULT '[]',
  top_candidate_canonical_id TEXT,
  top_candidate_score_bps INTEGER NOT NULL DEFAULT 0 CHECK (top_candidate_score_bps >= 0 AND top_candidate_score_bps <= 10000),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED_LINKED', 'PROMOTED_NEW', 'REJECTED')),
  resolved_canonical_id TEXT,
  resolution_note TEXT,
  create_alias_on_approve INTEGER NOT NULL DEFAULT 1 CHECK (create_alias_on_approve IN (0, 1)),
  submitted_by TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_canonical_mod_queue_status
  ON canonical_moderation_queue (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_canonical_mod_queue_biz
  ON canonical_moderation_queue (business_id, status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_canonical_mod_queue_idem
  ON canonical_moderation_queue (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 7. Commerce Network Listings (Three listing types: direct_vendor, partner, affiliate)
--    DB CHECK constraint guarantees partner and affiliate rows NEVER claim platform-controlled stock.
ALTER TABLE vendor_listings ADD COLUMN listing_type TEXT NOT NULL DEFAULT 'direct_vendor';
ALTER TABLE vendor_listings ADD COLUMN canonical_id TEXT;
ALTER TABLE vendor_listings ADD COLUMN partner_code TEXT;
ALTER TABLE vendor_listings ADD COLUMN affiliate_url TEXT;
ALTER TABLE vendor_listings ADD COLUMN platform_controlled_stock INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_vendor_listings_canonical_type
  ON vendor_listings (canonical_id, listing_type, price ASC);

CREATE TABLE IF NOT EXISTS commerce_network_listings (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  canonical_id TEXT NOT NULL,
  seller_mapping_id TEXT,
  listing_type TEXT NOT NULL
    CHECK (listing_type IN ('direct_vendor', 'partner', 'affiliate')),
  partner_code TEXT,
  seller_identifier TEXT NOT NULL,
  seller_description TEXT NOT NULL,
  shop_name TEXT NOT NULL,
  county TEXT,
  town TEXT,
  currency TEXT NOT NULL DEFAULT 'KES',
  price_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  promo_price_minor INTEGER CHECK (promo_price_minor IS NULL OR promo_price_minor >= 0),
  platform_controlled_stock INTEGER NOT NULL DEFAULT 0 CHECK (platform_controlled_stock IN (0, 1)),
  stock_control_mode TEXT NOT NULL
    CHECK (
      (listing_type = 'direct_vendor' AND stock_control_mode = 'SELLER_POS_CONTROLLED')
      OR (listing_type = 'partner' AND platform_controlled_stock = 0 AND stock_control_mode = 'PARTNER_EXTERNAL_UNCONTROLLED')
      OR (listing_type = 'affiliate' AND platform_controlled_stock = 0 AND stock_control_mode = 'AFFILIATE_REFERRAL_NO_INVENTORY')
    ),
  reported_available_qty REAL,
  external_offer_url TEXT,
  disclosure_text TEXT NOT NULL,
  attributes_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'ARCHIVED')),
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_network_listings_canonical
  ON commerce_network_listings (canonical_id, status, listing_type, price_minor ASC);

CREATE INDEX IF NOT EXISTS idx_network_listings_biz
  ON commerce_network_listings (business_id, branch_id, status, updated_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_network_listings_idem
  ON commerce_network_listings (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
