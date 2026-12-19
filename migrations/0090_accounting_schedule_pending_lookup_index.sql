-- 0090_accounting_schedule_pending_lookup_index.sql
-- Supports the correlated next-pending-line lookup used while recognizing
-- deferred revenue, accrual and prepayment schedules.
CREATE INDEX IF NOT EXISTS idx_accounting_sched_lines_schedule_pending_seq
  ON accounting_schedule_lines (business_id, schedule_id, status, seq, release_date);
