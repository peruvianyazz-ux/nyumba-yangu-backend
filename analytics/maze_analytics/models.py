"""Champion-challenger probabilistic demand, sales, and cash-flow forecasting models."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .baseline import (
    BacktestScore,
    rolling_origin_backtest_fn,
    run_baseline_model,
    select_best_baseline,
)
from .calendar_features import (
    correct_stockout_demand,
    iso_week_key,
    month_key,
    parse_iso_date,
)
from .heavy_models import (
    forecast_gbdt,
    forecast_prophet_style,
    forecast_sarima,
)


@dataclass
class ForecastModelConfig:
    model_id: str = "maze_champion_challenger"
    version: str = "2.0.0"
    horizons: Tuple[int, ...] = (7, 14, 30)
    granularities: Tuple[str, ...] = ("day", "week", "month")
    daily_steps: int = 7
    min_history_days: int = 3
    enable_stockout_correction: bool = True
    enable_heavy_models: bool = True
    heavy_models: Tuple[str, ...] = ("sarima", "prophet_style", "gbdt")
    min_heavy_wape_improvement: float = 1e-6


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


def _round_val(val: float, is_monetary: bool) -> Any:
    if is_monetary:
        return int(round(val))
    return round(val, 4)


def _format_interval_row(
    horizon: int,
    forecast_dt: date,
    granularity: str,
    p10_raw: float,
    p50_raw: float,
    p90_raw: float,
    is_monetary: bool,
    allow_negative: bool,
    selected_model: str,
    backtest_mape: float,
    backtest_wape: float,
    stockout_days_corrected: int,
) -> Dict[str, Any]:
    if not allow_negative:
        p10_raw = max(0.0, p10_raw)
        p50_raw = max(0.0, p50_raw)
        p90_raw = max(p50_raw, p90_raw)

    p10_val = _round_val(p10_raw, is_monetary)
    p50_val = max(p10_val, _round_val(p50_raw, is_monetary))
    p90_val = max(p50_val, _round_val(p90_raw, is_monetary))

    return {
        "granularity": granularity,
        "horizon": max(1, min(365, int(horizon))),
        "forecast_date": forecast_dt.isoformat(),
        "p10": p10_val,
        "p50": p50_val,
        "p90": p90_val,
        "selected_model": selected_model,
        "backtest_mape": round(max(0.0, backtest_mape), 6),
        "backtest_wape": round(max(0.0, backtest_wape), 6),
        "stockout_days_corrected": int(stockout_days_corrected),
    }


def _aggregate_daily_steps_to_buckets(
    daily_steps: Sequence[Tuple[date, float, float, float]],
    granularity: str,
    is_monetary: bool,
    allow_negative: bool,
    selected_model: str,
    backtest_mape: float,
    backtest_wape: float,
    stockout_days_corrected: int,
) -> List[Dict[str, Any]]:
    if not daily_steps:
        return []
    buckets: Dict[str, List[Tuple[int, date, float, float, float]]] = {}
    ordered_keys: List[str] = []
    for idx, (dt, p10, p50, p90) in enumerate(daily_steps):
        h = idx + 1
        key = iso_week_key(dt) if granularity == "week" else month_key(dt)
        if key not in buckets:
            buckets[key] = []
            ordered_keys.append(key)
        buckets[key].append((h, dt, p10, p50, p90))

    rows: List[Dict[str, Any]] = []
    for key in ordered_keys:
        items = buckets[key]
        sum_p50 = sum(x[3] for x in items)
        low_var = sum(max(0.0, x[3] - x[2]) ** 2 for x in items)
        high_var = sum(max(0.0, x[4] - x[3]) ** 2 for x in items)
        half_low = math.sqrt(low_var) * 1.15
        half_high = math.sqrt(high_var) * 1.15
        last_h, last_dt = items[-1][0], items[-1][1]
        rows.append(
            _format_interval_row(
                horizon=last_h,
                forecast_dt=last_dt,
                granularity=granularity,
                p10_raw=sum_p50 - half_low,
                p50_raw=sum_p50,
                p90_raw=sum_p50 + half_high,
                is_monetary=is_monetary,
                allow_negative=allow_negative,
                selected_model=selected_model,
                backtest_mape=backtest_mape,
                backtest_wape=backtest_wape,
                stockout_days_corrected=stockout_days_corrected,
            )
        )
    return rows


def _run_heavy_model(
    model_name: str,
    series: Sequence[Tuple[date, float]],
    horizon: int,
    allow_negative: bool,
    calendar_rules: Optional[Sequence[Dict[str, Any]]],
) -> List[Tuple[date, float, float, float]]:
    if model_name == "sarima":
        return forecast_sarima(series, horizon, allow_negative=allow_negative)
    if model_name == "prophet_style":
        return forecast_prophet_style(
            series, horizon, allow_negative=allow_negative, calendar_rules=calendar_rules
        )
    if model_name == "gbdt":
        return forecast_gbdt(
            series, horizon, allow_negative=allow_negative, calendar_rules=calendar_rules
        )
    return []


def _forecast_series_champion_challenger(
    series: Sequence[Tuple[date, float]],
    horizons: Sequence[int],
    config: ForecastModelConfig,
    is_monetary: bool,
    allow_negative: bool,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
    stockout_flags: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    if len(series) < config.min_history_days:
        return [], {
            "selected_model": "none",
            "baseline_model": "none",
            "baseline_wape": 0.0,
            "baseline_mape": 0.0,
            "heavy_beat_baseline": False,
            "mae": 0.0,
            "mape": 0.0,
            "wape": 0.0,
            "coverage_80": 0.0,
            "points": 0,
            "stockout_days_corrected": 0,
        }

    corrected_series, stockout_days_corrected = correct_stockout_demand(
        series,
        stockout_flags=stockout_flags,
        calendar_rules=calendar_rules,
        enabled=config.enable_stockout_correction and bool(stockout_flags),
    )

    # 1. Evaluate TypeScript baseline models via rolling-origin backtesting
    baseline_best, baseline_scores = select_best_baseline(
        corrected_series,
        allow_negative=allow_negative,
        calendar_rules=calendar_rules,
    )

    winner_score: BacktestScore = baseline_best
    selected_is_heavy = False

    # 2. Evaluate optional heavier Python models ONLY selected if backtest beats TS baseline
    heavy_scores: List[BacktestScore] = []
    if config.enable_heavy_models and len(corrected_series) >= 16:
        for heavy_name in config.heavy_models:
            h_score = rolling_origin_backtest_fn(
                heavy_name,
                lambda tr, h, allow_neg, _hn=heavy_name: _run_heavy_model(
                    _hn, tr, h, allow_negative=allow_neg, calendar_rules=calendar_rules
                ),
                corrected_series,
                allow_negative=allow_negative,
                min_train_override=max(14, int(len(corrected_series) * 0.6))
                if len(corrected_series) >= 20
                else None,
            )
            if h_score.points > 0:
                heavy_scores.append(h_score)

        if heavy_scores:
            heavy_scores.sort(key=lambda s: (s.wape, s.mape, s.mae))
            best_heavy = heavy_scores[0]
            beats_wape = best_heavy.wape < (baseline_best.wape - config.min_heavy_wape_improvement)
            ties_wape_beats_mape = (
                abs(best_heavy.wape - baseline_best.wape) <= 1e-6
                and best_heavy.mape < (baseline_best.mape - 1e-6)
            )
            if beats_wape or ties_wape_beats_mape:
                winner_score = best_heavy
                selected_is_heavy = True

    # 3. Refit winner on full history for max(horizons) days
    max_h = max([30] + [int(h) for h in horizons if int(h) >= 1])
    max_h = min(365, max_h)
    if selected_is_heavy:
        daily_steps = _run_heavy_model(
            winner_score.model_name,
            corrected_series,
            max_h,
            allow_negative=allow_negative,
            calendar_rules=calendar_rules,
        )
        if not daily_steps:
            # Graceful fallback to baseline if heavy model refused short series
            winner_score = baseline_best
            selected_is_heavy = False
            daily_steps = run_baseline_model(
                baseline_best.model_name,
                corrected_series,
                max_h,
                allow_negative=allow_negative,
                calendar_rules=calendar_rules,
            )
    else:
        daily_steps = run_baseline_model(
            winner_score.model_name,
            corrected_series,
            max_h,
            allow_negative=allow_negative,
            calendar_rules=calendar_rules,
        )

    rows: List[Dict[str, Any]] = []
    granularities = set(config.granularities)

    if "day" in granularities:
        n_daily = max(1, min(len(daily_steps), int(config.daily_steps)))
        for idx in range(n_daily):
            dt, p10, p50, p90 = daily_steps[idx]
            rows.append(
                _format_interval_row(
                    horizon=idx + 1,
                    forecast_dt=dt,
                    granularity="day",
                    p10_raw=p10,
                    p50_raw=p50,
                    p90_raw=p90,
                    is_monetary=is_monetary,
                    allow_negative=allow_negative,
                    selected_model=winner_score.model_name,
                    backtest_mape=winner_score.mape,
                    backtest_wape=winner_score.wape,
                    stockout_days_corrected=stockout_days_corrected,
                )
            )

    if "week" in granularities:
        rows.extend(
            _aggregate_daily_steps_to_buckets(
                daily_steps,
                granularity="week",
                is_monetary=is_monetary,
                allow_negative=allow_negative,
                selected_model=winner_score.model_name,
                backtest_mape=winner_score.mape,
                backtest_wape=winner_score.wape,
                stockout_days_corrected=stockout_days_corrected,
            )
        )

    if "month" in granularities:
        rows.extend(
            _aggregate_daily_steps_to_buckets(
                daily_steps,
                granularity="month",
                is_monetary=is_monetary,
                allow_negative=allow_negative,
                selected_model=winner_score.model_name,
                backtest_mape=winner_score.mape,
                backtest_wape=winner_score.wape,
                stockout_days_corrected=stockout_days_corrected,
            )
        )

    metrics = {
        "selected_model": winner_score.model_name,
        "baseline_model": baseline_best.model_name,
        "baseline_wape": baseline_best.wape,
        "baseline_mape": baseline_best.mape,
        "heavy_beat_baseline": selected_is_heavy,
        "mae": winner_score.mae,
        "mape": winner_score.mape,
        "wape": winner_score.wape,
        "coverage_80": winner_score.coverage_80,
        "points": winner_score.points,
        "stockout_days_corrected": stockout_days_corrected,
        "baseline_candidates": len(baseline_scores),
        "heavy_candidates": len(heavy_scores),
    }
    return rows, metrics


def run_forecasting_pipeline(
    aggregates_payload: Dict[str, Any],
    business_id: Optional[str] = None,
    config: Optional[ForecastModelConfig] = None,
    generated_at: Optional[str] = None,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Takes payload returned by GET /api/v2/analytics/aggregates and generates
    model_registry metadata + prediction intervals (day, week, month) for
    SKU, category, branch sales, cash_branch, and business total.
    """
    cfg = config or ForecastModelConfig()
    resolved_biz = str(business_id or aggregates_payload.get("business_id") or "").strip()
    if not resolved_biz:
        raise ValueError("business_id is required to generate forecasts.")

    sku_rows: List[Dict[str, Any]] = list(aggregates_payload.get("daily_sku_branch_summary") or [])
    cat_rows: List[Dict[str, Any]] = list(aggregates_payload.get("daily_category_summary") or [])
    cash_rows: List[Dict[str, Any]] = list(aggregates_payload.get("daily_cash_summary") or [])
    stock_levels: List[Dict[str, Any]] = list(aggregates_payload.get("stock_levels") or [])
    eff_calendar_rules = list(
        calendar_rules
        if calendar_rules is not None
        else (aggregates_payload.get("calendar_rules") or [])
    )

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
                    "horizons": list(cfg.horizons),
                    "granularities": list(cfg.granularities),
                    "enable_heavy_models": cfg.enable_heavy_models,
                    "heavy_models": list(cfg.heavy_models),
                },
                "validation_metrics": {
                    "series_count": 0,
                    "mae": 0.0,
                    "mape": 0.0,
                    "wape": 0.0,
                    "coverage_80": 0.0,
                    "heavy_selected_count": 0,
                },
            },
            "forecasts": [],
        }

    start_iso = min(all_dates)
    end_iso = max(all_dates)
    start_dt = parse_iso_date(start_iso)
    end_dt = parse_iso_date(end_iso)
    now_iso = generated_at or datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    stock_by_key: Dict[Tuple[str, str], float] = {}
    for s in stock_levels:
        b = str(s.get("branch_id") or "main").strip() or "main"
        sid = str(s.get("sku_id") or "").strip()
        if sid:
            stock_by_key[(b, sid)] = float(s.get("qty_on_hand") or 0.0)

    forecasts: List[Dict[str, Any]] = []
    agg_mae: List[float] = []
    agg_mape: List[float] = []
    agg_wape: List[float] = []
    agg_cov: List[float] = []
    model_win_counts: Dict[str, int] = {}
    heavy_selected_count = 0
    total_stockout_days_corrected = 0
    series_count = 0

    def record_series(
        branch_id: str,
        entity_type: str,
        entity_id: str,
        rows: List[Dict[str, Any]],
        metrics: Dict[str, Any],
    ) -> None:
        nonlocal series_count, heavy_selected_count, total_stockout_days_corrected
        if not rows:
            return
        series_count += 1
        sel = str(metrics.get("selected_model") or "unknown")
        model_win_counts[sel] = model_win_counts.get(sel, 0) + 1
        if metrics.get("heavy_beat_baseline"):
            heavy_selected_count += 1
        total_stockout_days_corrected += int(metrics.get("stockout_days_corrected") or 0)
        if int(metrics.get("points") or 0) > 0:
            agg_mae.append(float(metrics["mae"]))
            agg_mape.append(float(metrics["mape"]))
            agg_wape.append(float(metrics["wape"]))
            agg_cov.append(float(metrics["coverage_80"]))

        for r in rows:
            forecasts.append(
                {
                    "branch_id": branch_id,
                    "entity_type": entity_type,
                    "entity_id": entity_id,
                    "granularity": r["granularity"],
                    "horizon": r["horizon"],
                    "forecast_date": r["forecast_date"],
                    "p10": r["p10"],
                    "p50": r["p50"],
                    "p90": r["p90"],
                    "model_id": cfg.model_id,
                    "model_version": cfg.version,
                    "selected_model": r["selected_model"],
                    "backtest_mape": r["backtest_mape"],
                    "backtest_wape": r["backtest_wape"],
                    "stockout_days_corrected": r["stockout_days_corrected"],
                    "generated_at": now_iso,
                }
            )

    # 1. SKU demand forecasts (units, with stockout correction)
    sku_grouped: Dict[Tuple[str, str], Dict[str, float]] = {}
    sku_stockouts: Dict[Tuple[str, str], Dict[str, Dict[str, Any]]] = {}
    for row in sku_rows:
        branch_id = str(row.get("branch_id") or "main").strip() or "main"
        sku_id = str(row.get("sku_id") or "").strip()
        bdate = str(row.get("business_date") or "").strip()[:10]
        if not sku_id or len(bdate) != 10:
            continue
        bucket = sku_grouped.setdefault((branch_id, sku_id), {})
        bucket[bdate] = bucket.get(bdate, 0.0) + float(row.get("qty_sold") or 0.0)
        if (
            row.get("is_stockout")
            or row.get("in_stock") is False
            or row.get("closing_stock_qty") is not None
            or row.get("stockout_hours") is not None
        ):
            so_map = sku_stockouts.setdefault((branch_id, sku_id), {})
            so_map[bdate] = {
                "is_stockout": row.get("is_stockout"),
                "in_stock": row.get("in_stock"),
                "closing_stock_qty": row.get("closing_stock_qty"),
                "stockout_hours": row.get("stockout_hours"),
            }

    for (branch_id, sku_id), pts in sorted(sku_grouped.items()):
        dense = _dense_daily_series(pts, start_dt, end_dt)
        if sum(1 for _, v in dense if v > 0) < 2 and len(dense) < cfg.min_history_days:
            continue
        so_flags = dict(sku_stockouts.get((branch_id, sku_id)) or {})
        if (branch_id, sku_id) in stock_by_key and stock_by_key[(branch_id, sku_id)] <= 0:
            so_flags.setdefault(end_iso, {})["closing_stock_qty"] = 0.0
        rows, metrics = _forecast_series_champion_challenger(
            dense,
            cfg.horizons,
            cfg,
            is_monetary=False,
            allow_negative=False,
            calendar_rules=eff_calendar_rules,
            stockout_flags=so_flags or None,
        )
        record_series(branch_id, "sku", sku_id, rows, metrics)

    # 2. Category sales revenue forecasts (integer minor units) + Branch & Business sales aggregation
    cat_grouped: Dict[Tuple[str, str], Dict[str, float]] = {}
    branch_sales_grouped: Dict[str, Dict[str, float]] = {}
    biz_sales_grouped: Dict[str, float] = {}

    sales_source = cat_rows if cat_rows else sku_rows
    for row in sales_source:
        branch_id = str(row.get("branch_id") or "main").strip() or "main"
        category = str(row.get("category") or "General").strip() or "General"
        bdate = str(row.get("business_date") or "").strip()[:10]
        if len(bdate) != 10:
            continue
        rev = float(row.get("revenue_minor") or 0.0)
        c_bucket = cat_grouped.setdefault((branch_id, category), {})
        c_bucket[bdate] = c_bucket.get(bdate, 0.0) + rev
        b_bucket = branch_sales_grouped.setdefault(branch_id, {})
        b_bucket[bdate] = b_bucket.get(bdate, 0.0) + rev
        biz_sales_grouped[bdate] = biz_sales_grouped.get(bdate, 0.0) + rev

    for (branch_id, category), pts in sorted(cat_grouped.items()):
        dense = _dense_daily_series(pts, start_dt, end_dt)
        rows, metrics = _forecast_series_champion_challenger(
            dense,
            cfg.horizons,
            cfg,
            is_monetary=True,
            allow_negative=False,
            calendar_rules=eff_calendar_rules,
        )
        record_series(branch_id, "category", category, rows, metrics)

    # 3. Branch sales revenue forecasts (integer minor units)
    for branch_id, pts in sorted(branch_sales_grouped.items()):
        dense = _dense_daily_series(pts, start_dt, end_dt)
        rows, metrics = _forecast_series_champion_challenger(
            dense,
            cfg.horizons,
            cfg,
            is_monetary=True,
            allow_negative=False,
            calendar_rules=eff_calendar_rules,
        )
        record_series(branch_id, "branch", branch_id, rows, metrics)

    # 4. Business total sales revenue forecasts (integer minor units)
    if biz_sales_grouped:
        dense = _dense_daily_series(biz_sales_grouped, start_dt, end_dt)
        rows, metrics = _forecast_series_champion_challenger(
            dense,
            cfg.horizons,
            cfg,
            is_monetary=True,
            allow_negative=False,
            calendar_rules=eff_calendar_rules,
        )
        record_series("all", "business", "all_branches", rows, metrics)

    # 5. Cash branch net cash-flow forecasts (integer minor units, signed allowed)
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
        rows, metrics = _forecast_series_champion_challenger(
            dense,
            cfg.horizons,
            cfg,
            is_monetary=True,
            allow_negative=True,
            calendar_rules=eff_calendar_rules,
        )
        record_series(branch_id, "cash_branch", branch_id, rows, metrics)

    model_meta = {
        "model_id": cfg.model_id,
        "version": cfg.version,
        "trained_on_start": start_iso,
        "trained_on_end": end_iso,
        "status": "ACTIVE" if forecasts else "SHADOW",
        "parameters": {
            "horizons": list(cfg.horizons),
            "granularities": list(cfg.granularities),
            "daily_steps": cfg.daily_steps,
            "min_history_days": cfg.min_history_days,
            "enable_stockout_correction": cfg.enable_stockout_correction,
            "enable_heavy_models": cfg.enable_heavy_models,
            "heavy_models": list(cfg.heavy_models),
            "model_win_counts": model_win_counts,
        },
        "validation_metrics": {
            "series_count": series_count,
            "forecast_rows": len(forecasts),
            "mae": round(sum(agg_mae) / len(agg_mae), 4) if agg_mae else 0.0,
            "mape": round(sum(agg_mape) / len(agg_mape), 6) if agg_mape else 0.0,
            "wape": round(sum(agg_wape) / len(agg_wape), 6) if agg_wape else 0.0,
            "coverage_80": round(sum(agg_cov) / len(agg_cov), 4) if agg_cov else 0.0,
            "heavy_selected_count": heavy_selected_count,
            "stockout_days_corrected": total_stockout_days_corrected,
        },
    }

    return {
        "business_id": resolved_biz,
        "model": model_meta,
        "forecasts": forecasts,
    }
