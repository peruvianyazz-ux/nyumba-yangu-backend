-- Kileleshwa Freshmart switched table sync on and straight back off, recording nothing.
-- The device returned to standard sync; this returns the server to match.
-- Recovery: set state_mode back to 'tables' for that business. No data is changed.
UPDATE vendor_states SET state_mode = 'json'
WHERE state_mode <> 'json' AND uid IN (
  SELECT uid FROM users
  WHERE json_valid(vendor_profile) = 1
    AND LOWER(TRIM(json_extract(vendor_profile, '$.shop_name'))) = 'kileleshwa freshmart'
);
