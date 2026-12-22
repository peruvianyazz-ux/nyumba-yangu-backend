-- Force existing business-account sessions through the company ID + password gate.
-- New vendor sessions are created as signin-only by the authentication endpoints.
UPDATE sessions
SET scope = 'signin'
WHERE scope = 'full'
  AND uid IN (
    SELECT uid
    FROM users
    WHERE role = 'vendor'
      AND COALESCE(admin, 0) = 0
  );
