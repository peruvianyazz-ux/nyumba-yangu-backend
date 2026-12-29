-- Product codes are renumbered the next time a business loads its state. Changing the version stamp
-- makes every device fetch the full state again instead of keeping its cached copy. No data is altered.
UPDATE vendor_states SET updated = updated || '_c1';
