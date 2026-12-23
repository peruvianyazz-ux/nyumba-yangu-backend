-- A session opened by company sign-in only works together with that person's staff token.
-- Recovery: the column is additive; an older Worker ignores it.
ALTER TABLE sessions ADD COLUMN staff_required INTEGER NOT NULL DEFAULT 0;
