-- 0059_events_planners_sync_expenses.sql
-- Adds stage tracking (pre/during/post event), unprecedented expense flags,
-- and credit AP settlement fields to event_expenses.

ALTER TABLE event_expenses ADD COLUMN expense_stage TEXT NOT NULL DEFAULT 'PRE_EVENT' CHECK (expense_stage IN ('PRE_EVENT', 'DURING_EVENT', 'POST_EVENT'));
ALTER TABLE event_expenses ADD COLUMN is_unprecedented INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_expenses ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'PAID' CHECK (payment_status IN ('PAID', 'UNPAID', 'SETTLED'));
ALTER TABLE event_expenses ADD COLUMN settled_at TEXT;
ALTER TABLE event_expenses ADD COLUMN settlement_journal_id TEXT;
ALTER TABLE event_expenses ADD COLUMN settlement_method TEXT;
ALTER TABLE event_expenses ADD COLUMN notes TEXT;

UPDATE event_expenses
SET payment_status = 'UNPAID'
WHERE payment_method = 'credit' AND payment_status = 'PAID' AND settled_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_evt_expenses_stage
  ON event_expenses (business_id, event_id, expense_stage, is_unprecedented);
