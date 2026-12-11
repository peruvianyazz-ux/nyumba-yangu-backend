"""Damped seasonal exponential smoothing & quantile forecast models."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import math
import statistics
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

Z_80 = 1.28155  # 80% interval -> p10 / p90 under approximately symmetric residuals


@dataclass
class ForecastModelConfig:
    model_id: str = "maze_damped_seasonal"
    version: str = "1.0.0"
    alpha: float = 0.32
    beta: float = 0.12
    phi: float = 0.88
    horizons: Tuple[int, ...] = (7, 14, 30)
    min_history_days: int = 3


def _parse_iso_date(raw: str) -> date:
    return datetime.strptime(raw[:10], "%Y-%m-%d").date()


def _dense_daily_series(
    points: Dict[str, float],
    start_date: date,
    end_date: date,
) -> List[Tuple[date, float]]:
    series: List[Tuple[date, float]] = []
    cur = start_date
    while cur <= end_date:
        key = cur.isoformat()
        series.append((cur, float(points.get(key, 0.0))))
        cur += timedelta(days=1)
    return series


def _fit_damped_seasonal(
    series: Sequence[Tuple[date, float]],
    alpha: float,
    beta: float,
    phi: float,
) -> Tuple[float, float, List[float], List[float]]:
    """
    Fits damped Holt level+trend with bounded day-of-week multiplicative factors.
    Returns (last_level, last_trend, dow_factors[0..6], one_step_residuals).
    """
    values = [v for _, v in series]
    n = len(values)
    if n == 0:
        return 0.0, 0.0, [1.0] * 7, [0.0]

    # Compute bounded day-of-week seasonal factors when at least 14 days exist
    overall_abs_mean = max(1e-6, sum(abs(v) for v in values) / n)
    dow_buckets: List[List[float]] = [[] for _ in range(7)]
    for dt, val in series:
        dow_buckets[dt.weekday()].append(val)

    dow_factors = [1.0] * 7
    if n >= 14:
        raw_means = [
            (sum(b) / len(b)) if b else overall_abs_mean for b in dow_buckets
        ]
        raw_avg = sum(raw_means) / 7.0
        if abs(raw_avg) > 1e-6:
            for d_idx in range(7):
                ratio = raw_means[d_idx] / raw_avg
                dow_factors[d_idx] = max(0.55, min(1.65, ratio))

    level = values[0] / dow_factors[series[0][0].weekday()]
    trend = 0.0
    if n >= 2:
        trend = (values[1] - values[0]) * 0.25

    residuals: List[float] = []
    for idx in range(1, n):
        dt, y = series[idx]
        s_idx = dow_factors[dt.weekday()]
        yhat = (level + phi * trend) * s_idx
        err = y - yhat
        residuals.append(err)

        deseasonalized = y / s_idx if abs(s_idx) > 1e-6 else y
        prev_level = level
        level = alpha * deseasonalized + (1.0 - alpha) * (level + phi * trend)
        trend = beta * (level - prev_level) + (1.0 - beta) * phi * trend

    if not residuals:
        residuals = [0.0]
    return level, trend, dow_factors, residuals


def _quantile_sorted(sorted_vals: Sequence[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    pos = max(0.0, min(1.0, q)) * (len(sorted_vals) - 1)
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return sorted_vals[lo]
    frac = pos - lo
    return sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac


def _forecast_series_quantiles(
    series: Sequence[Tuple[date, float]],
    horizons: Sequence[int],
    config: ForecastModelConfig,
    is_monetary: bool,
    allow_negative: bool,
) -> Tuple[List[Dict[str, Any]], Dict[str, float]]:
    """
    Produces cumulative or point horizon forecasts (sum over horizon days for SKU/category/cash)
    and walk-forward validation metrics.
    """
    if len(series) < config.min_history_days:
        return [], {"mae": 0.0, "mape": 0.0, "coverage_80": 0.0, "points": 0.0}

    last_date = series[-1][0]
    level, trend, dow_factors, residuals = _fit_damped_seasonal(
        series, config.alpha, config.beta, config.phi
    )

    sorted_res = sorted(residuals)
    q10_step = _quantile_sorted(sorted_res, 0.10)
    q90_step = _quantile_sorted(sorted_res, 0.90)
    res_std = statistics.pstdev(residuals) if len(residuals) > 1 else abs(residuals[0])
    # Guard against collapsed empirical quantiles on tiny samples
    low_offset = min(q10_step, -Z_80 * res_std * 0.5)
    high_offset = max(q90_step, Z_80 * res_std * 0.5)

    # Walk-forward validation on last min(7, len // 3) points
    val_errors: List[float] = []
    val_apes: List[float] = []
    val_covered = 0
    val_steps = min(7, max(1, len(series) // 3))
    if len(series) > val_steps + 2:
        train_end = len(series) - val_steps
        tr_level, tr_trend, tr_dow, tr_res = _fit_damped_seasonal(
            series[:train_end], config.alpha, config.beta, config.phi
        )
        tr_std = statistics.pstdev(tr_res) if len(tr_res) > 1 else abs(tr_res[0])
        cur_level, cur_trend = tr_level, tr_trend
        for step_idx in range(train_end, len(series)):
            dt, actual = series[step_idx]
            h = step_idx - train_end + 1
            damp_sum = sum(config.phi ** k for k in range(1, h + 1))
            pred_50 = (cur_level + damp_sum * cur_trend) * tr_dow[dt.weekday()]
            if not allow_negative:
                pred_50 = max(0.0, pred_50)
            band = max(abs(pred_50) * 0.08, Z_80 * tr_std * math.sqrt(h))
            lo = pred_50 - band if allow_negative else max(0.0, pred_50 - band)
            hi = pred_50 + band
            err = abs(actual - pred_50)
            val_errors.append(err)
            if abs(actual) > 1e-6:
                val_apes.append(err / abs(actual))
            if lo <= actual <= hi:
                val_covered += 1

    # Generate cumulative horizon forecasts (expected total demand / revenue / net cash over H days)
    rows: List[Dict[str, Any]] = []
    for h in sorted(set(int(x) for x in horizons if int(x) >= 1)):
        cum_p50 = 0.0
        phi_acc = 0.0
        for step in range(1, h + 1):
            phi_acc += config.phi ** step
            target_dt = last_date + timedelta(days=step)
            step_pred = (level + phi_acc * trend) * dow_factors[target_dt.weekday()]
            if not allow_negative:
                step_pred = max(0.0, step_pred)
            cum_p50 += step_pred

        scale = math.sqrt(float(h))
        min_spread = max(abs(cum_p50) * 0.06, 1.0 if not is_monetary else 100.0)
        p10_raw = min(cum_p50 + low_offset * scale, cum_p50 - min_spread)
        p90_raw = max(cum_p50 + high_offset * scale, cum_p50 + min_spread)

        if not allow_negative:
            p10_raw = max(0.0, p10_raw)
            cum_p50 = max(0.0, cum_p50)
            p90_raw = max(cum_p50, p90_raw)

        if is_monetary:
            p10_val = int(round(p10_raw))
            p50_val = int(round(cum_p50))
            p90_val = int(round(p90_raw))
        else:
            p10_val = round(p10_raw, 4)
            p50_val = round(cum_p50, 4)
            p90_val = round(p90_raw, 4)

        # Enforce strict quantile monotonicity
        p50_val = max(p10_val, p50_val)
        p90_val = max(p50_val, p90_val)

        target_end_date = (last_date + timedelta(days=h)).isoformat()
        rows.append(
            {
                "horizon": h,
                "forecast_date": target_end_date,
                "p10": p10_val,
                "p50": p50_val,
                "p90": p90_val,
            }
        )

    metrics = {
        "mae": round(sum(val_errors) / len(val_errors), 4) if val_errors else 0.0,
        "mape": round(sum(val_apes) / len(val_apes), 4) if val_apes else 0.0,
        "coverage_80": round(val_covered / len(val_errors), 4) if val_errors else 0.0,
        "points": float(len(val_errors)),
    }
    return rows, metrics


def run_forecasting_pipeline(
    aggregates_payload: Dict[str, Any],
    business_id: Optional[str] = None,
    config: Optional[ForecastModelConfig] = None,
    generated_at: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Takes payload returned by GET /api/v2/analytics/aggregates and generates
    model_registry metadata + quantile forecast rows ready for POST /api/v2/analytics/ingest.
    """
    cfg = config or ForecastModelConfig()
    resolved_biz = str(business_id or aggregates_payload.get("business_id") or "").strip()
    if not resolved_biz:
        raise ValueError("business_id is required to generate forecasts.")

    sku_rows: List[Dict[str, Any]] = list(aggregates_payload.get("daily_sku_branch_summary") or [])
    cat_rows: List[Dict[str, Any]] = list(aggregates_payload.get("daily_category_summary") or [])
    cash_rows: List[Dict[str, Any]] = list(aggregates_payload.get("daily_cash_summary") or [])

    all_dates: List[str] = []
    for row in sku_rows + cat_rows + cash_rows:
        d = str(row.get("business_date") or "").strip()[:10]
        if len(d) == 10:
            all_dates.append(d)

    if not all_dates:
        today_iso = datetime.now(timezone.utc).date().isoformat()
        return {
            "business_id": resolved_biz,
            "model": {
                "model_id": cfg.model_id,
                "version": cfg.version,
                "trained_on_start": today_iso,
                "trained_on_end": today_iso,
                "status": "SHADOW",
                "parameters": {
                    "alpha": cfg.alpha,
                    "beta": cfg.beta,
                    "phi": cfg.phi,
                    "horizons": list(cfg.horizons),
                },
                "validation_metrics": {
                    "series_count": 0,
                    "mae": 0.0,
                    "mape": 0.0,
                    "coverage_80": 0.0,
                },
            },
            "forecasts": [],
        }

    start_iso = min(all_dates)
    end_iso = max(all_dates)
    start_dt = _parse_iso_date(start_iso)
    end_dt = _parse_iso_date(end_iso)
    now_iso = generated_at or datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    forecasts: List[Dict[str, Any]] = []
    agg_mae: List[float] = []
    agg_mape: List[float] = []
    agg_cov: List[float] = []
    series_count = 0

    # 1. SKU demand forecasts (units)
    sku_grouped: Dict[Tuple[str, str], Dict[str, float]] = {}
    for row in sku_rows:
        branch_id = str(row.get("branch_id") or "main").strip() or "main"
        sku_id = str(row.get("sku_id") or "").strip()
        bdate = str(row.get("business_date") or "").strip()[:10]
        if not sku_id or len(bdate) != 10:
            continue
        bucket = sku_grouped.setdefault((branch_id, sku_id), {})
        bucket[bdate] = bucket.get(bdate, 0.0) + float(row.get("qty_sold") or 0.0)

    for (branch_id, sku_id), pts in sorted(sku_grouped.items()):
        dense = _dense_daily_series(pts, start_dt, end_dt)
        if sum(1 for _, v in dense if v > 0) < 2 and len(dense) < cfg.min_history_days:
            continue
        rows, metrics = _forecast_series_quantiles(
            dense, cfg.horizons, cfg, is_monetary=False, allow_negative=False
        )
        if not rows:
            continue
        series_count += 1
        if metrics["points"] > 0:
            agg_mae.append(metrics["mae"])
            agg_mape.append(metrics["mape"])
            agg_cov.append(metrics["coverage_80"])
        for r in rows:
            forecasts.append(
                {
                    "branch_id": branch_id,
                    "entity_type": "sku",
                    "entity_id": sku_id,
                    "horizon": r["horizon"],
                    "forecast_date": r["forecast_date"],
                    "p10": r["p10"],
                    "p50": r["p50"],
                    "p90": r["p90"],
                    "model_id": cfg.model_id,
                    "model_version": cfg.version,
                    "generated_at": now_iso,
                }
            )

    # 2. Category revenue forecasts (integer minor units)
    cat_grouped: Dict[Tuple[str, str], Dict[str, float]] = {}
    for row in cat_rows:
        branch_id = str(row.get("branch_id") or "main").strip() or "main"
        category = str(row.get("category") or "General").strip() or "General"
        bdate = str(row.get("business_date") or "").strip()[:10]
        if len(bdate) != 10:
            continue
        bucket = cat_grouped.setdefault((branch_id, category), {})
        bucket[bdate] = bucket.get(bdate, 0.0) + float(row.get("revenue_minor") or 0.0)

    for (branch_id, category), pts in sorted(cat_grouped.items()):
        dense = _dense_daily_series(pts, start_dt, end_dt)
        rows, metrics = _forecast_series_quantiles(
            dense, cfg.horizons, cfg, is_monetary=True, allow_negative=False
        )
        if not rows:
            continue
        series_count += 1
        if metrics["points"] > 0:
            agg_mae.append(metrics["mae"])
            agg_mape.append(metrics["mape"])
            agg_cov.append(metrics["coverage_80"])
        for r in rows:
            forecasts.append(
                {
                    "branch_id": branch_id,
                    "entity_type": "category",
                    "entity_id": category,
                    "horizon": r["horizon"],
                    "forecast_date": r["forecast_date"],
                    "p10": r["p10"],
                    "p50": r["p50"],
                    "p90": r["p90"],
                    "model_id": cfg.model_id,
                    "model_version": cfg.version,
                    "generated_at": now_iso,
                }
            )

    # 3. Cash branch net cash-flow forecasts (integer minor units, signed allowed)
    cash_grouped: Dict[str, Dict[str, float]] = {}
    for row in cash_rows:
        branch_id = str(row.get("branch_id") or "main").strip() or "main"
        bdate = str(row.get("business_date") or "").strip()[:10]
        if len(bdate) != 10:
            continue
        bucket = cash_grouped.setdefault(branch_id, {})
        bucket[bdate] = bucket.get(bdate, 0.0) + float(row.get("net_cash_flow_minor") or 0.0)

    for branch_id, pts in sorted(cash_grouped.items()):
        dense = _dense_daily_series(pts, start_dt, end_dt)
        rows, metrics = _forecast_series_quantiles(
            dense, cfg.horizons, cfg, is_monetary=True, allow_negative=True
        )
        if not rows:
            continue
        series_count += 1
        if metrics["points"] > 0:
            agg_mae.append(metrics["mae"])
            agg_mape.append(metrics["mape"])
            agg_cov.append(metrics["coverage_80"])
        for r in rows:
            forecasts.append(
                {
                    "branch_id": branch_id,
                    "entity_type": "cash_branch",
                    "entity_id": branch_id,
                    "horizon": r["horizon"],
                    "forecast_date": r["forecast_date"],
                    "p10": r["p10"],
                    "p50": r["p50"],
                    "p90": r["p90"],
                    "model_id": cfg.model_id,
                    "model_version": cfg.version,
                    "generated_at": now_iso,
                }
            )

    model_meta = {
        "model_id": cfg.model_id,
        "version": cfg.version,
        "trained_on_start": start_iso,
        "trained_on_end": end_iso,
        "status": "ACTIVE" if forecasts else "SHADOW",
        "parameters": {
            "alpha": cfg.alpha,
            "beta": cfg.beta,
            "phi": cfg.phi,
            "horizons": list(cfg.horizons),
            "min_history_days": cfg.min_history_days,
        },
        "validation_metrics": {
            "series_count": series_count,
            "forecast_rows": len(forecasts),
            "mae": round(sum(agg_mae) / len(agg_mae), 4) if agg_mae else 0.0,
            "mape": round(sum(agg_mape) / len(agg_mape), 4) if agg_mape else 0.0,
            "coverage_80": round(sum(agg_cov) / len(agg_cov), 4) if agg_cov else 0.0,
        },
    }

    return {
        "business_id": resolved_biz,
        "model": model_meta,
        "forecasts": forecasts,
    }
