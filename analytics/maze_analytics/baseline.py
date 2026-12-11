"""Python mirror of the TypeScript baseline forecasting library & rolling-origin backtester."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
import math
import statistics
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .calendar_features import (
    extract_kenyan_calendar_features,
    fit_ridge_regression,
)

Z_80 = 1.2815515655446004

BASELINE_MODELS: Tuple[str, ...] = (
    "moving_average",
    "weighted_moving_average",
    "simple_exponential_smoothing",
    "double_exponential_smoothing",
    "holt_winters",
    "seasonal_naive",
    "linear_regression",
)


@dataclass
class BacktestScore:
    model_name: str
    mae: float
    rmse: float
    mape: float
    wape: float
    coverage_80: float
    points: int
    origins_evaluated: int


def compute_mae(actual: Sequence[float], predicted: Sequence[float]) -> float:
    n = min(len(actual), len(predicted))
    if n == 0:
        return 0.0
    return sum(abs(actual[i] - predicted[i]) for i in range(n)) / n


def compute_rmse(actual: Sequence[float], predicted: Sequence[float]) -> float:
    n = min(len(actual), len(predicted))
    if n == 0:
        return 0.0
    return math.sqrt(sum((actual[i] - predicted[i]) ** 2 for i in range(n)) / n)


def compute_mape(actual: Sequence[float], predicted: Sequence[float]) -> float:
    n = min(len(actual), len(predicted))
    if n == 0:
        return 0.0
    apes = [abs(actual[i] - predicted[i]) / abs(actual[i]) for i in range(n) if abs(actual[i]) > 1e-9]
    if not apes:
        max_p = max((abs(predicted[i]) for i in range(n)), default=0.0)
        return 0.0 if max_p <= 1e-9 else 1.0
    return sum(apes) / len(apes)


def compute_wape(actual: Sequence[float], predicted: Sequence[float]) -> float:
    n = min(len(actual), len(predicted))
    if n == 0:
        return 0.0
    err_sum = sum(abs(actual[i] - predicted[i]) for i in range(n))
    act_sum = sum(abs(actual[i]) for i in range(n))
    if act_sum <= 1e-9:
        return 0.0 if err_sum <= 1e-9 else 1.0
    return err_sum / act_sum


def quantile_sorted(sorted_vals: Sequence[float], q: float) -> float:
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


def build_interval_steps(
    point_preds: Sequence[float],
    last_date: date,
    residuals: Sequence[float],
    allow_negative: bool,
) -> List[Tuple[date, float, float, float]]:
    clean_res = list(residuals) if residuals else [0.0]
    sorted_res = sorted(clean_res)
    q10 = quantile_sorted(sorted_res, 0.10)
    q90 = quantile_sorted(sorted_res, 0.90)
    sigma = statistics.pstdev(clean_res) if len(clean_res) > 1 else abs(clean_res[0])

    steps: List[Tuple[date, float, float, float]] = []
    for idx, raw_p in enumerate(point_preds):
        h = idx + 1
        p50 = float(raw_p) if allow_negative else max(0.0, float(raw_p))
        scale = math.sqrt(float(h))
        analytical_half = Z_80 * sigma * scale
        min_spread = (
            max(abs(p50) * 0.04, analytical_half * 0.65)
            if (sigma > 1e-9 or p50 > 1e-9)
            else 0.0
        )
        lo_off = min(q10 * scale, -analytical_half, -min_spread)
        hi_off = max(q90 * scale, analytical_half, min_spread)
        p10 = p50 + lo_off
        p90 = p50 + hi_off
        if not allow_negative:
            p10 = max(0.0, p10)
            p50 = max(0.0, p50)
            p90 = max(p50, p90)
        p50 = max(p10, p50)
        p90 = max(p50, p90)
        steps.append((last_date + timedelta(days=h), p10, p50, p90))
    return steps


def _fit_ma(series: Sequence[Tuple[date, float]], horizon: int) -> Tuple[List[float], List[float]]:
    vals = [v for _, v in series]
    n = len(vals)
    candidates = sorted(set([min(3, n), min(7, n), min(14, n)]))
    best_k, best_sse, best_res = candidates[0], float("inf"), [0.0]
    for k in candidates:
        res = []
        sse = 0.0
        for t in range(1, n):
            s = max(0, t - k)
            pred = sum(vals[s:t]) / (t - s)
            err = vals[t] - pred
            res.append(err)
            sse += err * err
        if sse < best_sse:
            best_sse, best_k, best_res = sse, k, (res or [0.0])
    level = sum(vals[max(0, n - best_k) :]) / min(n, best_k)
    return [level] * horizon, best_res


def _fit_wma(series: Sequence[Tuple[date, float]], horizon: int) -> Tuple[List[float], List[float]]:
    vals = [v for _, v in series]
    n = len(vals)
    candidates = sorted(set([min(3, n), min(7, n), min(14, n)]))

    def wma(end_idx: int, k: int) -> float:
        s = max(0, end_idx - k)
        w_sum = 0.0
        w_tot = 0.0
        for j in range(s, end_idx):
            w = float(j - s + 1)
            w_sum += vals[j] * w
            w_tot += w
        return w_sum / w_tot if w_tot > 0 else 0.0

    best_k, best_sse, best_res = candidates[0], float("inf"), [0.0]
    for k in candidates:
        res = []
        sse = 0.0
        for t in range(1, n):
            err = vals[t] - wma(t, k)
            res.append(err)
            sse += err * err
        if sse < best_sse:
            best_sse, best_k, best_res = sse, k, (res or [0.0])
    return [wma(n, best_k)] * horizon, best_res


def _fit_ses(series: Sequence[Tuple[date, float]], horizon: int) -> Tuple[List[float], List[float]]:
    vals = [v for _, v in series]
    n = len(vals)
    best_sse, best_level, best_res = float("inf"), vals[0], [0.0]
    for alpha in (0.1, 0.2, 0.35, 0.5, 0.7):
        level = vals[0]
        res = []
        sse = 0.0
        for t in range(1, n):
            err = vals[t] - level
            res.append(err)
            sse += err * err
            level = alpha * vals[t] + (1.0 - alpha) * level
        if sse < best_sse:
            best_sse, best_level, best_res = sse, level, (res or [0.0])
    return [best_level] * horizon, best_res


def _fit_double_es(series: Sequence[Tuple[date, float]], horizon: int) -> Tuple[List[float], List[float]]:
    vals = [v for _, v in series]
    n = len(vals)
    best = (float("inf"), vals[0], 0.0, 0.9, [0.0])
    for alpha in (0.2, 0.4, 0.6):
        for beta in (0.05, 0.15, 0.3):
            for phi in (0.85, 0.95, 1.0):
                level = vals[0]
                trend = (vals[1] - vals[0]) * 0.5 if n >= 2 else 0.0
                res = []
                sse = 0.0
                for t in range(1, n):
                    pred = level + phi * trend
                    err = vals[t] - pred
                    res.append(err)
                    sse += err * err
                    prev_l = level
                    level = alpha * vals[t] + (1.0 - alpha) * (level + phi * trend)
                    trend = beta * (level - prev_l) + (1.0 - beta) * phi * trend
                if sse < best[0]:
                    best = (sse, level, trend, phi, res or [0.0])
    _, level, trend, phi, res = best
    preds = []
    phi_acc = 0.0
    for h in range(1, horizon + 1):
        phi_acc += phi ** h
        preds.append(level + phi_acc * trend)
    return preds, res


def _fit_holt_winters(
    series: Sequence[Tuple[date, float]],
    horizon: int,
    m: int = 7,
) -> Tuple[List[float], List[float]]:
    vals = [v for _, v in series]
    n = len(vals)
    if n < m + 2:
        return _fit_double_es(series, horizon)
    all_pos = all(v > 1e-6 for v in vals)
    modes = ("additive", "multiplicative") if all_pos else ("additive",)
    first_mean = sum(vals[:m]) / m
    init_trend = (
        ((sum(vals[m : 2 * m]) / m) - first_mean) / m
        if n >= 2 * m
        else ((vals[m] - vals[0]) / m) * 0.25
    )

    best_sse = float("inf")
    best_out: Tuple[str, float, float, List[float], List[float]] = (
        "additive",
        first_mean,
        init_trend,
        [0.0] * m,
        [0.0],
    )
    for mode in modes:
        init_s = [
            (
                max(0.25, min(3.0, vals[i] / first_mean))
                if (mode == "multiplicative" and first_mean > 1e-6)
                else (vals[i] - first_mean)
            )
            for i in range(m)
        ]
        for alpha in (0.2, 0.4):
            for beta in (0.05, 0.15):
                for gamma in (0.15, 0.35):
                    level = first_mean
                    trend = init_trend
                    s_arr = list(init_s)
                    sse = 0.0
                    res = []
                    for t in range(m, n):
                        s_idx = t % m
                        s_prev = s_arr[s_idx]
                        pred = (level + trend) * s_prev if mode == "multiplicative" else (level + trend + s_prev)
                        err = vals[t] - pred
                        res.append(err)
                        sse += err * err
                        prev_l = level
                        if mode == "multiplicative":
                            safe_s = s_prev if abs(s_prev) > 1e-6 else 1.0
                            level = alpha * (vals[t] / safe_s) + (1.0 - alpha) * (level + trend)
                            trend = beta * (level - prev_l) + (1.0 - beta) * trend
                            safe_l = level if abs(level) > 1e-6 else 1.0
                            s_arr[s_idx] = max(0.15, min(4.0, gamma * (vals[t] / safe_l) + (1.0 - gamma) * s_prev))
                        else:
                            level = alpha * (vals[t] - s_prev) + (1.0 - alpha) * (level + trend)
                            trend = beta * (level - prev_l) + (1.0 - beta) * trend
                            s_arr[s_idx] = gamma * (vals[t] - level) + (1.0 - gamma) * s_prev
                    if sse < best_sse:
                        best_sse = sse
                        best_out = (mode, level, trend, s_arr, res or [0.0])

    mode, level, trend, s_arr, res = best_out
    preds = []
    for h in range(1, horizon + 1):
        s_idx = (n + h - 1) % m
        damp = trend * min(h, m * 2)
        if mode == "multiplicative":
            preds.append((level + damp) * s_arr[s_idx])
        else:
            preds.append(level + damp + s_arr[s_idx])
    return preds, res


def _fit_seasonal_naive(
    series: Sequence[Tuple[date, float]],
    horizon: int,
    m: int = 7,
) -> Tuple[List[float], List[float]]:
    vals = [v for _, v in series]
    n = len(vals)
    eff_m = max(1, min(n, m))
    res = [vals[t] - vals[t - eff_m if t >= eff_m else t - 1] for t in range(1, n)]
    preds = [vals[max(0, min(n - 1, n - eff_m + ((h - 1) % eff_m)))] for h in range(1, horizon + 1)]
    return preds, res or [0.0]


def _reg_features(
    dt: date,
    trend_idx: int,
    scale_div: float,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
) -> List[float]:
    feat = extract_kenyan_calendar_features(dt, calendar_rules=calendar_rules)
    return [
        1.0,
        trend_idx / max(1.0, scale_div),
        1.0 if feat.day_of_week == 0 else 0.0,
        1.0 if feat.day_of_week == 1 else 0.0,
        1.0 if feat.day_of_week == 2 else 0.0,
        1.0 if feat.day_of_week == 3 else 0.0,
        1.0 if feat.day_of_week == 4 else 0.0,
        1.0 if feat.day_of_week == 5 else 0.0,
        feat.is_public_holiday,
        feat.is_school_term,
        feat.is_month_end,
    ]


def _fit_linear_regression(
    series: Sequence[Tuple[date, float]],
    horizon: int,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
) -> Tuple[List[float], List[float]]:
    n = len(series)
    scale_div = float(max(1, n - 1))
    x_rows = [_reg_features(dt, idx, scale_div, calendar_rules) for idx, (dt, _) in enumerate(series)]
    y_vals = [v for _, v in series]
    beta = fit_ridge_regression(x_rows, y_vals, ridge_lambda=0.05)
    residuals = [
        y_vals[i] - sum(x_rows[i][j] * beta[j] for j in range(len(beta)))
        for i in range(n)
    ]
    last_dt = series[-1][0]
    preds = []
    for h in range(1, horizon + 1):
        fv = _reg_features(last_dt + timedelta(days=h), n - 1 + h, scale_div, calendar_rules)
        preds.append(sum(fv[j] * beta[j] for j in range(len(beta))))
    return preds, residuals or [0.0]


def run_baseline_model(
    model_name: str,
    series: Sequence[Tuple[date, float]],
    horizon: int,
    allow_negative: bool,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
) -> List[Tuple[date, float, float, float]]:
    if not series:
        return []
    if model_name == "moving_average":
        preds, res = _fit_ma(series, horizon)
    elif model_name == "weighted_moving_average":
        preds, res = _fit_wma(series, horizon)
    elif model_name == "simple_exponential_smoothing":
        preds, res = _fit_ses(series, horizon)
    elif model_name == "double_exponential_smoothing":
        preds, res = _fit_double_es(series, horizon)
    elif model_name == "holt_winters":
        preds, res = _fit_holt_winters(series, horizon)
    elif model_name == "seasonal_naive":
        preds, res = _fit_seasonal_naive(series, horizon)
    elif model_name == "linear_regression":
        preds, res = _fit_linear_regression(series, horizon, calendar_rules=calendar_rules)
    else:
        raise ValueError(f"Unknown baseline model: {model_name}")
    return build_interval_steps(preds, series[-1][0], res, allow_negative=allow_negative)


def rolling_origin_backtest_fn(
    model_name: str,
    forecast_fn: Any,
    series: Sequence[Tuple[date, float]],
    allow_negative: bool,
    eval_horizon: int = 7,
    max_origins: int = 8,
    min_train_override: Optional[int] = None,
) -> BacktestScore:
    n = len(series)
    default_min = max(7, int(n * 0.5)) if n >= 14 else max(2, int(n * 0.5))
    min_train = max(2, min(n - 1, min_train_override if min_train_override is not None else default_min))
    if n < 3 or min_train >= n:
        return BacktestScore(model_name, 0.0, 0.0, 0.0, 0.0, 0.0, 0, 0)

    avail = n - min_train
    stride = max(1, avail // max(1, max_origins))
    actuals: List[float] = []
    preds: List[float] = []
    covered = 0
    origins = 0

    for origin in range(min_train, n, stride):
        train_slice = series[:origin]
        steps_ahead = min(eval_horizon, n - origin)
        fc_steps = forecast_fn(train_slice, steps_ahead, allow_negative)
        if not fc_steps:
            continue
        origins += 1
        for h_idx in range(min(steps_ahead, len(fc_steps))):
            _, p10, p50, p90 = fc_steps[h_idx]
            act = series[origin + h_idx][1]
            actuals.append(act)
            preds.append(p50)
            if p10 - 1e-9 <= act <= p90 + 1e-9:
                covered += 1

    if not actuals:
        return BacktestScore(model_name, 0.0, 0.0, 0.0, 0.0, 0.0, 0, 0)

    return BacktestScore(
        model_name=model_name,
        mae=round(compute_mae(actuals, preds), 4),
        rmse=round(compute_rmse(actuals, preds), 4),
        mape=round(compute_mape(actuals, preds), 6),
        wape=round(compute_wape(actuals, preds), 6),
        coverage_80=round(covered / len(actuals), 4),
        points=len(actuals),
        origins_evaluated=origins,
    )


def select_best_baseline(
    series: Sequence[Tuple[date, float]],
    allow_negative: bool,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
) -> Tuple[BacktestScore, List[BacktestScore]]:
    n = len(series)
    candidates = [
        m
        for m in BASELINE_MODELS
        if not (m == "holt_winters" and n < 11) and not (m == "linear_regression" and n < 12)
    ]
    if not candidates:
        candidates = ["moving_average"]

    scores: List[BacktestScore] = []
    for m in candidates:
        score = rolling_origin_backtest_fn(
            m,
            lambda tr, h, allow_neg, _m=m: run_baseline_model(
                _m, tr, h, allow_negative=allow_neg, calendar_rules=calendar_rules
            ),
            series,
            allow_negative=allow_negative,
        )
        scores.append(score)

    scores.sort(key=lambda s: (s.wape, s.mape, s.mae))
    return scores[0], scores
