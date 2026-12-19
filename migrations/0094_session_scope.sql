-- A-3c: a business credential can open a sign-in-only session (no data access until a role signs in).
ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'full' CHECK (scope IN ('full', 'signin'));
