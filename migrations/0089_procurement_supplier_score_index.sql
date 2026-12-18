-- 0089_procurement_supplier_score_index.sql
-- Supports grouped supplier-score recomputation:
--   SELECT supplier_id, COUNT(*) ...
--   FROM procurement_three_way_matches
--   WHERE business_id = ?
--   GROUP BY supplier_id
-- This is additive and does not alter procurement records or score semantics.

CREATE INDEX IF NOT EXISTS idx_3way_match_biz_supplier
  ON procurement_three_way_matches (business_id, supplier_id);
