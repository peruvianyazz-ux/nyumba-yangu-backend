-- Product fields by category: the business's own fields, and the values on products.
-- Standard fields ship with the app. Additive only.
-- Recovery: redeploy the previous Worker; these tables stay unused.

CREATE TABLE IF NOT EXISTS business_attribute_definitions (
  business_id TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  label TEXT NOT NULL,
  data_type TEXT NOT NULL CHECK (data_type IN ('text', 'number', 'yesno', 'date', 'choice', 'choices')),
  unit_code TEXT,
  options_json TEXT,
  is_required INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, attribute_id)
);

CREATE TABLE IF NOT EXISTS attribute_values (
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  value_text TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, sku_id, attribute_id)
);
