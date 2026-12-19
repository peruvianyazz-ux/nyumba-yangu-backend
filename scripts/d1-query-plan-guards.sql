-- Representative hot-path query plans for the WP02/WP03 local D1 regression gate.
-- These statements are read-only and run only against Wrangler's isolated local D1.

EXPLAIN QUERY PLAN
SELECT t.id, t.business_id, t.branch_id, t.next_run_date
FROM recurring_journal_templates t
WHERE t.active = 1
  AND t.next_run_date <= '2026-12-19'
  AND NOT EXISTS (
    SELECT 1 FROM jobs j
    WHERE j.business_id = t.business_id
      AND j.type = 'recurring_journal'
      AND j.idempotency_key = ('rec:' || t.id || ':' || t.next_run_date)
  )
ORDER BY t.next_run_date ASC
LIMIT 10;

EXPLAIN QUERY PLAN
SELECT b.id AS business_id, b.default_branch_id
FROM businesses b
WHERE b.status = 'ACTIVE'
  AND NOT EXISTS (
    SELECT 1 FROM jobs j
    WHERE j.business_id = b.id
      AND j.type = 'gl_integrity_check'
      AND j.idempotency_key = 'nightly_gl:2026-12-19'
  )
LIMIT 10;

EXPLAIN QUERY PLAN
SELECT DISTINCT fa.business_id, fa.branch_id
FROM fixed_assets fa
WHERE fa.status IN ('ACTIVE', 'IMPAIRED')
  AND fa.last_depreciated_ym IS NULL
LIMIT 10;

EXPLAIN QUERY PLAN
SELECT DISTINCT l.business_id, l.branch_id
FROM re_leases l
WHERE l.status = 'ACTIVE'
  AND l.last_billed_period_ym IS NULL
  AND l.billing_day <= 19
  AND l.start_date <= '2026-12-19'
  AND l.end_date >= '2026-12-01'
LIMIT 10;

EXPLAIN QUERY PLAN
SELECT *
FROM price_alerts
WHERE status = 'ACTIVE'
ORDER BY updated_at DESC
LIMIT 50;

EXPLAIN QUERY PLAN
SELECT id, business_id, branch_id, sync_interval_minutes, last_feed_sync_at
FROM partners
WHERE status = 'ACTIVE'
  AND feed_format IN ('CSV', 'JSON', 'XML')
  AND feed_url IS NOT NULL
  AND TRIM(feed_url) != ''
ORDER BY last_feed_sync_at ASC
LIMIT 5;

EXPLAIN QUERY PLAN
SELECT id, next_run_at
FROM jobs
WHERE status = 'pending'
  AND next_run_at <= '2026-12-19T23:59:59Z'
  AND attempts < max_attempts
ORDER BY next_run_at ASC
LIMIT 10;

EXPLAIN QUERY PLAN
SELECT id
FROM jobs
WHERE status = 'running'
  AND locked_at <= '2026-12-19T23:59:59Z'
ORDER BY locked_at ASC
LIMIT 10;
