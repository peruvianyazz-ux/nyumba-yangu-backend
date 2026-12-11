# Maze External Analytics & Forecasting Package

Lightweight Python forecasting package designed to run outside the Cloudflare Worker free-tier CPU budget (for example, in GitHub Actions or scheduled batch runners).

## How it works

1. Pulls bounded pre-aggregated daily rollups (`daily_sku_branch_summary`, `daily_category_summary`, `daily_cash_summary`) from `GET /api/v2/analytics/aggregates` using a scoped `X-Analytics-Key` (`analytics:read`).
2. Fits damped seasonal exponential smoothing models with residual quantile bands (`p10`, `p50`, `p90`) for SKU demand, category revenue, and branch net cash flow, plus walk-forward validation metrics.
3. Posts model metadata (`model_registry`) and quantile forecasts (`forecasts`) in bounded batches (`<= 250` rows) to `POST /api/v2/analytics/ingest` using an `analytics:ingest` key and deterministic `Idempotency-Key`.

## Environment Variables

- `MAZE_API_BASE_URL`: Base URL of your deployed Maze Cloudflare Worker (e.g. `https://api.maze.example.com`).
- `MAZE_ANALYTICS_API_KEY`: Scoped analytics key (`mza_...`) with `analytics:read` and `analytics:ingest` scopes.
- `MAZE_ANALYTICS_BUSINESS_IDS` *(optional)*: Comma-separated business IDs when authenticating with a platform-wide key.

## Local Usage

```bash
PYTHONPATH=analytics python3 -m maze_analytics.cli \
  --business-id biz_123 \
  --horizons 7,14,30 \
  --dry-run
```

## Running Tests

```bash
python3 -m unittest discover -s analytics/tests -v
```
