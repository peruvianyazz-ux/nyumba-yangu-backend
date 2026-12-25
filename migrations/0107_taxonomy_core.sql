-- Standard category tree (taxonomy Batch 2.1, release 1). Additive only.
-- Recovery: redeploy the previous Worker; it does not read these tables. Do not drop them.
CREATE TABLE IF NOT EXISTS taxonomy_versions (
  version_id TEXT PRIMARY KEY,
  version_label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'RETIRED')),
  checksum TEXT NOT NULL,
  published_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS global_categories (
  category_id TEXT PRIMARY KEY,
  stable_code TEXT NOT NULL,
  lifecycle_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (lifecycle_status IN ('ACTIVE', 'RETIRED')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS taxonomy_category_revisions (
  taxonomy_version_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  parent_category_id TEXT,
  vertical_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_selectable INTEGER NOT NULL DEFAULT 1,
  item_type_hint TEXT,
  regulatory_group TEXT,
  PRIMARY KEY (taxonomy_version_id, category_id)
);

CREATE INDEX IF NOT EXISTS idx_taxonomy_revisions_vertical
  ON taxonomy_category_revisions (taxonomy_version_id, vertical_id);

CREATE TABLE IF NOT EXISTS category_translations (
  taxonomy_version_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  display_name TEXT NOT NULL,
  description TEXT,
  PRIMARY KEY (taxonomy_version_id, category_id, locale)
);

CREATE TABLE IF NOT EXISTS category_aliases (
  taxonomy_version_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  alias_text TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'VERIFIED',
  PRIMARY KEY (taxonomy_version_id, category_id, locale, normalized_alias)
);

-- A published version cannot be changed. Corrections are a new version.
CREATE TRIGGER IF NOT EXISTS trg_taxonomy_versions_locked
BEFORE UPDATE ON taxonomy_versions
WHEN OLD.status <> 'DRAFT' AND (NEW.status = 'DRAFT' OR NEW.checksum <> OLD.checksum OR NEW.version_id <> OLD.version_id)
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_versions_no_delete
BEFORE DELETE ON taxonomy_versions
WHEN OLD.status <> 'DRAFT'
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_revisions_no_insert
BEFORE INSERT ON taxonomy_category_revisions
WHEN EXISTS (SELECT 1 FROM taxonomy_versions WHERE version_id = NEW.taxonomy_version_id AND status <> 'DRAFT')
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_revisions_no_update
BEFORE UPDATE ON taxonomy_category_revisions
WHEN EXISTS (SELECT 1 FROM taxonomy_versions WHERE version_id = OLD.taxonomy_version_id AND status <> 'DRAFT')
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_revisions_no_delete
BEFORE DELETE ON taxonomy_category_revisions
WHEN EXISTS (SELECT 1 FROM taxonomy_versions WHERE version_id = OLD.taxonomy_version_id AND status <> 'DRAFT')
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_translations_no_insert
BEFORE INSERT ON category_translations
WHEN EXISTS (SELECT 1 FROM taxonomy_versions WHERE version_id = NEW.taxonomy_version_id AND status <> 'DRAFT')
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_translations_no_update
BEFORE UPDATE ON category_translations
WHEN EXISTS (SELECT 1 FROM taxonomy_versions WHERE version_id = OLD.taxonomy_version_id AND status <> 'DRAFT')
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_translations_no_delete
BEFORE DELETE ON category_translations
WHEN EXISTS (SELECT 1 FROM taxonomy_versions WHERE version_id = OLD.taxonomy_version_id AND status <> 'DRAFT')
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_aliases_no_insert
BEFORE INSERT ON category_aliases
WHEN EXISTS (SELECT 1 FROM taxonomy_versions WHERE version_id = NEW.taxonomy_version_id AND status <> 'DRAFT')
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_aliases_no_update
BEFORE UPDATE ON category_aliases
WHEN EXISTS (SELECT 1 FROM taxonomy_versions WHERE version_id = OLD.taxonomy_version_id AND status <> 'DRAFT')
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_taxonomy_aliases_no_delete
BEFORE DELETE ON category_aliases
WHEN EXISTS (SELECT 1 FROM taxonomy_versions WHERE version_id = OLD.taxonomy_version_id AND status <> 'DRAFT')
BEGIN SELECT RAISE(ABORT, 'published taxonomy versions are immutable'); END;
