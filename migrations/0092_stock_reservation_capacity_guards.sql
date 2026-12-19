-- Enforce aggregate reservation capacity at the database boundary.
-- A view combines normalized and hardware reservations so concurrent stale
-- preflights cannot reserve the same tracked stock twice.

CREATE VIEW IF NOT EXISTS v_active_stock_reservations AS
SELECT
  'STOCK' AS reservation_domain,
  id AS reservation_id,
  business_id,
  branch_id,
  warehouse_id,
  sku_id,
  qty_reserved - qty_fulfilled AS qty
FROM stock_reservations
WHERE status IN ('ACTIVE', 'PARTIAL')
  AND qty_reserved > qty_fulfilled
UNION ALL
SELECT
  'HARDWARE' AS reservation_domain,
  id AS reservation_id,
  business_id,
  branch_id,
  warehouse_id,
  sku_id,
  qty_reserved_milli / 1000.0 AS qty
FROM hw_stock_reservations
WHERE status = 'ACTIVE'
  AND qty_reserved_milli > 0;

CREATE TRIGGER IF NOT EXISTS trg_stock_reservations_capacity_insert
BEFORE INSERT ON stock_reservations
WHEN NEW.status IN ('ACTIVE', 'PARTIAL')
  AND EXISTS (
    SELECT 1
    FROM vendor_stock_levels
    WHERE business_id = NEW.business_id
      AND branch_id = NEW.branch_id
      AND warehouse_id = NEW.warehouse_id
      AND sku_id = NEW.sku_id
      AND deleted_at IS NULL
  )
BEGIN
  SELECT CASE WHEN
    COALESCE((
      SELECT qty
      FROM vendor_stock_levels
      WHERE business_id = NEW.business_id
        AND branch_id = NEW.branch_id
        AND warehouse_id = NEW.warehouse_id
        AND sku_id = NEW.sku_id
        AND deleted_at IS NULL
      LIMIT 1
    ), 0) + 0.000001 <
    COALESCE((
      SELECT SUM(qty)
      FROM v_active_stock_reservations
      WHERE business_id = NEW.business_id
        AND branch_id = NEW.branch_id
        AND warehouse_id = NEW.warehouse_id
        AND sku_id = NEW.sku_id
    ), 0)
    + CASE
        WHEN NEW.qty_reserved > NEW.qty_fulfilled
        THEN NEW.qty_reserved - NEW.qty_fulfilled
        ELSE 0
      END
  THEN RAISE(ABORT, 'STOCK_RESERVATION_CAPACITY_EXCEEDED') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_stock_reservations_capacity_update
BEFORE UPDATE OF qty_reserved, qty_fulfilled, status ON stock_reservations
WHEN NEW.status IN ('ACTIVE', 'PARTIAL')
  AND (
    CASE
      WHEN NEW.qty_reserved > NEW.qty_fulfilled
      THEN NEW.qty_reserved - NEW.qty_fulfilled
      ELSE 0
    END
  ) > (
    CASE
      WHEN OLD.status IN ('ACTIVE', 'PARTIAL') AND OLD.qty_reserved > OLD.qty_fulfilled
      THEN OLD.qty_reserved - OLD.qty_fulfilled
      ELSE 0
    END
  )
  AND EXISTS (
    SELECT 1
    FROM vendor_stock_levels
    WHERE business_id = NEW.business_id
      AND branch_id = NEW.branch_id
      AND warehouse_id = NEW.warehouse_id
      AND sku_id = NEW.sku_id
      AND deleted_at IS NULL
  )
BEGIN
  SELECT CASE WHEN
    COALESCE((
      SELECT qty
      FROM vendor_stock_levels
      WHERE business_id = NEW.business_id
        AND branch_id = NEW.branch_id
        AND warehouse_id = NEW.warehouse_id
        AND sku_id = NEW.sku_id
        AND deleted_at IS NULL
      LIMIT 1
    ), 0) + 0.000001 <
    COALESCE((
      SELECT SUM(qty)
      FROM v_active_stock_reservations
      WHERE business_id = NEW.business_id
        AND branch_id = NEW.branch_id
        AND warehouse_id = NEW.warehouse_id
        AND sku_id = NEW.sku_id
        AND NOT (reservation_domain = 'STOCK' AND reservation_id = OLD.id)
    ), 0)
    + CASE
        WHEN NEW.qty_reserved > NEW.qty_fulfilled
        THEN NEW.qty_reserved - NEW.qty_fulfilled
        ELSE 0
      END
  THEN RAISE(ABORT, 'STOCK_RESERVATION_CAPACITY_EXCEEDED') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_hw_stock_reservations_capacity_insert
BEFORE INSERT ON hw_stock_reservations
WHEN NEW.status = 'ACTIVE'
  AND EXISTS (
    SELECT 1
    FROM vendor_stock_levels
    WHERE business_id = NEW.business_id
      AND branch_id = NEW.branch_id
      AND warehouse_id = NEW.warehouse_id
      AND sku_id = NEW.sku_id
      AND deleted_at IS NULL
  )
BEGIN
  SELECT CASE WHEN
    COALESCE((
      SELECT qty
      FROM vendor_stock_levels
      WHERE business_id = NEW.business_id
        AND branch_id = NEW.branch_id
        AND warehouse_id = NEW.warehouse_id
        AND sku_id = NEW.sku_id
        AND deleted_at IS NULL
      LIMIT 1
    ), 0) + 0.000001 <
    COALESCE((
      SELECT SUM(qty)
      FROM v_active_stock_reservations
      WHERE business_id = NEW.business_id
        AND branch_id = NEW.branch_id
        AND warehouse_id = NEW.warehouse_id
        AND sku_id = NEW.sku_id
    ), 0)
    + NEW.qty_reserved_milli / 1000.0
  THEN RAISE(ABORT, 'STOCK_RESERVATION_CAPACITY_EXCEEDED') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_hw_stock_reservations_capacity_update
BEFORE UPDATE OF qty_reserved_milli, status ON hw_stock_reservations
WHEN NEW.status = 'ACTIVE'
  AND NEW.qty_reserved_milli > CASE WHEN OLD.status = 'ACTIVE' THEN OLD.qty_reserved_milli ELSE 0 END
  AND EXISTS (
    SELECT 1
    FROM vendor_stock_levels
    WHERE business_id = NEW.business_id
      AND branch_id = NEW.branch_id
      AND warehouse_id = NEW.warehouse_id
      AND sku_id = NEW.sku_id
      AND deleted_at IS NULL
  )
BEGIN
  SELECT CASE WHEN
    COALESCE((
      SELECT qty
      FROM vendor_stock_levels
      WHERE business_id = NEW.business_id
        AND branch_id = NEW.branch_id
        AND warehouse_id = NEW.warehouse_id
        AND sku_id = NEW.sku_id
        AND deleted_at IS NULL
      LIMIT 1
    ), 0) + 0.000001 <
    COALESCE((
      SELECT SUM(qty)
      FROM v_active_stock_reservations
      WHERE business_id = NEW.business_id
        AND branch_id = NEW.branch_id
        AND warehouse_id = NEW.warehouse_id
        AND sku_id = NEW.sku_id
        AND NOT (reservation_domain = 'HARDWARE' AND reservation_id = OLD.id)
    ), 0)
    + NEW.qty_reserved_milli / 1000.0
  THEN RAISE(ABORT, 'STOCK_RESERVATION_CAPACITY_EXCEEDED') END;
END;
