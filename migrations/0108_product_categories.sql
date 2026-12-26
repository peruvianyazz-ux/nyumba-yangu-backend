-- Product categories for each business (taxonomy release 2). Additive only.
-- The legacy vendor_skus.category field and tax behaviour are not touched.
-- Recovery: redeploy the previous Worker; it ignores these tables and columns. Do not drop them.
CREATE TABLE IF NOT EXISTS business_categories (
  business_id TEXT NOT NULL,
  business_category_id TEXT NOT NULL,
  global_category_id TEXT,
  department_id TEXT NOT NULL,
  parent_business_category_id TEXT,
  category_mode TEXT NOT NULL DEFAULT 'LINKED' CHECK (category_mode IN ('LINKED', 'INDEPENDENT')),
  display_name_override TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, business_category_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_business_categories_global
  ON business_categories (business_id, global_category_id) WHERE global_category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_business_categories_department
  ON business_categories (department_id);

CREATE TABLE IF NOT EXISTS business_sku_categories (
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  business_category_id TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, sku_id, business_category_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_business_sku_categories_primary
  ON business_sku_categories (business_id, sku_id) WHERE is_primary = 1;

CREATE INDEX IF NOT EXISTS idx_business_sku_categories_category
  ON business_sku_categories (business_id, business_category_id);

ALTER TABLE vendor_sale_lines ADD COLUMN primary_category_id_snapshot TEXT;
ALTER TABLE vendor_sale_lines ADD COLUMN standard_category_id_snapshot TEXT;
ALTER TABLE vendor_sale_lines ADD COLUMN category_name_snapshot TEXT;
ALTER TABLE vendor_sale_lines ADD COLUMN taxonomy_version_snapshot TEXT;
ALTER TABLE vendor_sale_lines ADD COLUMN item_type_snapshot TEXT;
ALTER TABLE vendor_sale_lines ADD COLUMN category_snapshot_source TEXT;

-- Recorded once, when a sale line first arrives. Later updates never fire this.
CREATE TRIGGER IF NOT EXISTS trg_sale_line_category
AFTER INSERT ON vendor_sale_lines
WHEN NEW.credit_note_of_sale_id IS NULL
BEGIN
  UPDATE vendor_sale_lines
  SET (primary_category_id_snapshot, standard_category_id_snapshot, category_name_snapshot,
       taxonomy_version_snapshot, item_type_snapshot, category_snapshot_source) = (
    SELECT b.business_category_id, b.global_category_id,
           COALESCE(b.display_name_override, t.display_name),
           v.version_id, r.item_type_hint, 'server'
    FROM business_sku_categories s
    JOIN business_categories b ON b.business_id = s.business_id AND b.business_category_id = s.business_category_id
    JOIN taxonomy_versions v ON v.version_id = (
      SELECT version_id FROM taxonomy_versions WHERE status = 'PUBLISHED' ORDER BY published_at DESC LIMIT 1)
    JOIN taxonomy_category_revisions r ON r.taxonomy_version_id = v.version_id AND r.category_id = b.global_category_id
    JOIN category_translations t ON t.taxonomy_version_id = v.version_id AND t.category_id = b.global_category_id AND t.locale = 'en'
    WHERE s.business_id = NEW.business_id AND s.sku_id = NEW.sku_id AND s.is_primary = 1
  )
  WHERE business_id = NEW.business_id AND id = NEW.id;
END;

-- A return keeps the category of the line it reverses.
CREATE TRIGGER IF NOT EXISTS trg_sale_line_category_return
AFTER INSERT ON vendor_sale_lines
WHEN NEW.credit_note_of_sale_id IS NOT NULL
BEGIN
  UPDATE vendor_sale_lines
  SET (primary_category_id_snapshot, standard_category_id_snapshot, category_name_snapshot,
       taxonomy_version_snapshot, item_type_snapshot, category_snapshot_source) = (
    SELECT o.primary_category_id_snapshot, o.standard_category_id_snapshot, o.category_name_snapshot,
           o.taxonomy_version_snapshot, o.item_type_snapshot, o.category_snapshot_source
    FROM vendor_sale_lines o
    WHERE o.business_id = NEW.business_id AND o.sale_id = NEW.credit_note_of_sale_id AND o.sku_id = NEW.sku_id
    LIMIT 1
  )
  WHERE business_id = NEW.business_id AND id = NEW.id;
END;
