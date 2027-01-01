-- 0132_hr_employee_identity_uniqueness.sql
-- Enforce one HR identity per operational staff identity and prevent duplicate
-- employee registration within a business. Existing conflicting data must be
-- reconciled explicitly before this migration can apply; never auto-merge HR
-- records or payroll history based on names or other weak identifiers.

CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_employees_business_staff
  ON hr_employees (business_id, staff_id)
  WHERE staff_id IS NOT NULL AND trim(staff_id) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_employees_business_employee_code
  ON hr_employees (business_id, upper(trim(employee_code)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_employees_business_national_id
  ON hr_employees (business_id, upper(trim(national_id)))
  WHERE national_id IS NOT NULL AND trim(national_id) <> '';
