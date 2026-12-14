-- 0087_scheduled_jobs_and_cron_indexes.sql
-- WP02-B: Targeted non-destructive indexes for 5-minute scheduled cron queries,
-- nightly batch selectors, partner feed sync ordering, price alert sweeps, and
-- stale running-job lease recovery.
-- Do NOT modify or rewrite previously applied migrations.

-- 1) Cross-tenant recurring journal templates polling (scheduled.ts)
-- Supports: WHERE active = 1 AND next_run_date <= ? ORDER BY next_run_date ASC LIMIT 10
-- Covering partial index excludes inactive templates and eliminates full scan + temp sort.
CREATE INDEX IF NOT EXISTS idx_recurring_templates_sched_due
  ON recurring_journal_templates (next_run_date ASC, business_id, branch_id, id)
  WHERE active = 1;

-- 2) Active businesses selector for nightly GL integrity & monthly backtest jobs
-- Supports: WHERE status = 'ACTIVE' / status IN ('ACTIVE', 'active')
-- Covering index avoids full-table heap scan of businesses.
CREATE INDEX IF NOT EXISTS idx_businesses_status_sched
  ON businesses (status, id, default_branch_id);

-- 3) Nightly fixed-asset depreciation selector (scheduled.ts)
-- Supports: status IN ('ACTIVE', 'IMPAIRED') partitioned by last_depreciated_ym (NULL / < / >)
CREATE INDEX IF NOT EXISTS idx_fixed_assets_dep_sched
  ON fixed_assets (status, last_depreciated_ym, business_id, branch_id);

-- 4) Real estate monthly rent invoicing selector (scheduled.ts, every 5 minutes)
-- Partial covering index restricts to ACTIVE leases and partitions by last_billed_period_ym.
CREATE INDEX IF NOT EXISTS idx_re_leases_rent_sched
  ON re_leases (last_billed_period_ym, billing_day, start_date, end_date, business_id, branch_id)
  WHERE status = 'ACTIVE';

-- 5) Price alert active existence check & evaluation sweep (alertJob.ts)
-- Supports: SELECT 1 FROM price_alerts WHERE status = 'ACTIVE' LIMIT 1
-- and SELECT * FROM price_alerts WHERE status = 'ACTIVE' ORDER BY updated_at DESC LIMIT 50
CREATE INDEX IF NOT EXISTS idx_price_alerts_status_updated
  ON price_alerts (status, updated_at DESC);

-- 6) Partner feed sync due selector (partnerAffiliate/jobs.ts)
-- Partial covering index preserves oldest-first sync ordering without temp B-tree sort.
CREATE INDEX IF NOT EXISTS idx_partners_sync_sched
  ON partners (status, last_feed_sync_at ASC, feed_format, feed_url, id, business_id, branch_id, sync_interval_minutes)
  WHERE status = 'ACTIVE' AND feed_url IS NOT NULL;

-- 7) Stale running-job lease recovery (D1JobBus.claimDueJobs)
-- Partial index tracks only in-flight running jobs for O(1) idle checks and lease expiry recovery.
CREATE INDEX IF NOT EXISTS idx_jobs_running_lease
  ON jobs (status, locked_at ASC, attempts, max_attempts, id)
  WHERE status = 'running';
