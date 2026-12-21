-- Business type is permanent (additive only).
-- Once a business has a business type, no statement may change it. A different type requires a separate business.
-- Setting a type on a business that has none yet (NULL or empty) is still allowed, so registration can complete.
-- No existing rows are modified.

CREATE TRIGGER IF NOT EXISTS trg_businesses_business_type_locked
BEFORE UPDATE OF business_type ON businesses
FOR EACH ROW
WHEN OLD.business_type IS NOT NULL AND TRIM(OLD.business_type) <> '' AND NEW.business_type IS NOT OLD.business_type
BEGIN
  SELECT RAISE(ABORT, 'business_type is permanent: register a separate business for a different type');
END;
