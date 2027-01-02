-- Reports read one row per product per day instead of every sale line.
-- Triggers keep it right whatever writes biz_sales. Cost: one extra row written per sale line.
-- Money is integer minor units. A return (rcpt_ty_cd 'R') subtracts.
-- iif() rather than CASE: a CASE ... END inside a trigger can break D1's statement splitting.
-- Recovery: drop the three triggers and biz_daily; it is derived from biz_sales.
CREATE TABLE IF NOT EXISTS biz_daily (
  business_id TEXT NOT NULL,
  day TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  lines INTEGER NOT NULL DEFAULT 0,
  qty REAL NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  cost_minor INTEGER NOT NULL DEFAULT 0,
  profit_minor INTEGER NOT NULL DEFAULT 0,
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, day, sku_id)
) WITHOUT ROWID;

CREATE TRIGGER IF NOT EXISTS trg_biz_daily_insert AFTER INSERT ON biz_sales
BEGIN
  INSERT INTO biz_daily (business_id, day, sku_id, lines, qty, total_minor, cost_minor, profit_minor, taxable_minor, tax_minor)
  VALUES (
    NEW.business_id,
    substr(coalesce(json_extract(NEW.doc, '$.date'), ''), 1, 10),
    coalesce(json_extract(NEW.doc, '$.sku_id'), ''),
    1,
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * coalesce(json_extract(NEW.doc, '$.qty'), 0),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.total'), 0) * 100) AS INTEGER),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.cost_price'), 0) * coalesce(json_extract(NEW.doc, '$.qty'), 0) * 100) AS INTEGER),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.profit'), 0) * 100) AS INTEGER),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.taxable_amount'), 0) * 100) AS INTEGER),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.tax_amount'), 0) * 100) AS INTEGER)
  )
  ON CONFLICT (business_id, day, sku_id) DO UPDATE SET
    lines = lines + excluded.lines,
    qty = qty + excluded.qty,
    total_minor = total_minor + excluded.total_minor,
    cost_minor = cost_minor + excluded.cost_minor,
    profit_minor = profit_minor + excluded.profit_minor,
    taxable_minor = taxable_minor + excluded.taxable_minor,
    tax_minor = tax_minor + excluded.tax_minor;
END;

CREATE TRIGGER IF NOT EXISTS trg_biz_daily_delete AFTER DELETE ON biz_sales
BEGIN
  INSERT INTO biz_daily (business_id, day, sku_id, lines, qty, total_minor, cost_minor, profit_minor, taxable_minor, tax_minor)
  VALUES (
    OLD.business_id,
    substr(coalesce(json_extract(OLD.doc, '$.date'), ''), 1, 10),
    coalesce(json_extract(OLD.doc, '$.sku_id'), ''),
    -1,
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * coalesce(json_extract(OLD.doc, '$.qty'), 0),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.total'), 0) * 100) AS INTEGER),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.cost_price'), 0) * coalesce(json_extract(OLD.doc, '$.qty'), 0) * 100) AS INTEGER),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.profit'), 0) * 100) AS INTEGER),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.taxable_amount'), 0) * 100) AS INTEGER),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.tax_amount'), 0) * 100) AS INTEGER)
  )
  ON CONFLICT (business_id, day, sku_id) DO UPDATE SET
    lines = lines + excluded.lines,
    qty = qty + excluded.qty,
    total_minor = total_minor + excluded.total_minor,
    cost_minor = cost_minor + excluded.cost_minor,
    profit_minor = profit_minor + excluded.profit_minor,
    taxable_minor = taxable_minor + excluded.taxable_minor,
    tax_minor = tax_minor + excluded.tax_minor;
END;

-- Edits that leave the figures alone, such as a tax receipt arriving, write nothing here.
CREATE TRIGGER IF NOT EXISTS trg_biz_daily_update AFTER UPDATE OF doc ON biz_sales
WHEN
  json_extract(OLD.doc, '$.date') IS NOT json_extract(NEW.doc, '$.date') OR
  json_extract(OLD.doc, '$.sku_id') IS NOT json_extract(NEW.doc, '$.sku_id') OR
  json_extract(OLD.doc, '$.rcpt_ty_cd') IS NOT json_extract(NEW.doc, '$.rcpt_ty_cd') OR
  json_extract(OLD.doc, '$.qty') IS NOT json_extract(NEW.doc, '$.qty') OR
  json_extract(OLD.doc, '$.total') IS NOT json_extract(NEW.doc, '$.total') OR
  json_extract(OLD.doc, '$.cost_price') IS NOT json_extract(NEW.doc, '$.cost_price') OR
  json_extract(OLD.doc, '$.profit') IS NOT json_extract(NEW.doc, '$.profit') OR
  json_extract(OLD.doc, '$.taxable_amount') IS NOT json_extract(NEW.doc, '$.taxable_amount') OR
  json_extract(OLD.doc, '$.tax_amount') IS NOT json_extract(NEW.doc, '$.tax_amount')
BEGIN
  INSERT INTO biz_daily (business_id, day, sku_id, lines, qty, total_minor, cost_minor, profit_minor, taxable_minor, tax_minor)
  VALUES (
    OLD.business_id,
    substr(coalesce(json_extract(OLD.doc, '$.date'), ''), 1, 10),
    coalesce(json_extract(OLD.doc, '$.sku_id'), ''),
    -1,
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * coalesce(json_extract(OLD.doc, '$.qty'), 0),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.total'), 0) * 100) AS INTEGER),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.cost_price'), 0) * coalesce(json_extract(OLD.doc, '$.qty'), 0) * 100) AS INTEGER),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.profit'), 0) * 100) AS INTEGER),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.taxable_amount'), 0) * 100) AS INTEGER),
    -iif(json_extract(OLD.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(OLD.doc, '$.tax_amount'), 0) * 100) AS INTEGER)
  )
  ON CONFLICT (business_id, day, sku_id) DO UPDATE SET
    lines = lines + excluded.lines,
    qty = qty + excluded.qty,
    total_minor = total_minor + excluded.total_minor,
    cost_minor = cost_minor + excluded.cost_minor,
    profit_minor = profit_minor + excluded.profit_minor,
    taxable_minor = taxable_minor + excluded.taxable_minor,
    tax_minor = tax_minor + excluded.tax_minor;
  INSERT INTO biz_daily (business_id, day, sku_id, lines, qty, total_minor, cost_minor, profit_minor, taxable_minor, tax_minor)
  VALUES (
    NEW.business_id,
    substr(coalesce(json_extract(NEW.doc, '$.date'), ''), 1, 10),
    coalesce(json_extract(NEW.doc, '$.sku_id'), ''),
    1,
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * coalesce(json_extract(NEW.doc, '$.qty'), 0),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.total'), 0) * 100) AS INTEGER),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.cost_price'), 0) * coalesce(json_extract(NEW.doc, '$.qty'), 0) * 100) AS INTEGER),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.profit'), 0) * 100) AS INTEGER),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.taxable_amount'), 0) * 100) AS INTEGER),
    iif(json_extract(NEW.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(NEW.doc, '$.tax_amount'), 0) * 100) AS INTEGER)
  )
  ON CONFLICT (business_id, day, sku_id) DO UPDATE SET
    lines = lines + excluded.lines,
    qty = qty + excluded.qty,
    total_minor = total_minor + excluded.total_minor,
    cost_minor = cost_minor + excluded.cost_minor,
    profit_minor = profit_minor + excluded.profit_minor,
    taxable_minor = taxable_minor + excluded.taxable_minor,
    tax_minor = tax_minor + excluded.tax_minor;
END;

INSERT INTO biz_daily (business_id, day, sku_id, lines, qty, total_minor, cost_minor, profit_minor, taxable_minor, tax_minor)
SELECT
  s.business_id, substr(coalesce(json_extract(s.doc, '$.date'), ''), 1, 10), coalesce(json_extract(s.doc, '$.sku_id'), ''),
  sum(1),
  sum(iif(json_extract(s.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * coalesce(json_extract(s.doc, '$.qty'), 0)),
  sum(iif(json_extract(s.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(s.doc, '$.total'), 0) * 100) AS INTEGER)),
  sum(iif(json_extract(s.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(s.doc, '$.cost_price'), 0) * coalesce(json_extract(s.doc, '$.qty'), 0) * 100) AS INTEGER)),
  sum(iif(json_extract(s.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(s.doc, '$.profit'), 0) * 100) AS INTEGER)),
  sum(iif(json_extract(s.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(s.doc, '$.taxable_amount'), 0) * 100) AS INTEGER)),
  sum(iif(json_extract(s.doc, '$.rcpt_ty_cd') IS 'R', -1, 1) * CAST(round(coalesce(json_extract(s.doc, '$.tax_amount'), 0) * 100) AS INTEGER))
FROM biz_sales AS s
WHERE true
GROUP BY 1, 2, 3
ON CONFLICT (business_id, day, sku_id) DO NOTHING;
