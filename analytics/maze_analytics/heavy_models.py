"""Optional heavier forecasting models (SARIMA, Prophet-style decomposition, Gradient-Boosted Trees)."""

from __future__ import annotations

from datetime import date, timedelta
import math
import statistics
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .baseline import build_interval_steps, quantile_sorted
from .calendar_features import (
    extract_kenyan_calendar_features,
    fit_ridge_regression,
)

Z_80 = 1.2815515655446004


# ============================================================================
# 1. Pure-Python SARIMA(p, d, q)(P, D, Q, s) via Hannan-Rissanen Estimation
# ============================================================================


def _difference_series(
    vals: Sequence[float],
    d: int,
    D: int,
    s: int,
) -> List[float]:
    cur = list(vals)
    for _ in range(D):
        if len(cur) <= s:
            return []
        cur = [cur[t] - cur[t - s] for t in range(s, len(cur))]
    for _ in range(d):
        if len(cur) <= 1:
            return []
        cur = [cur[t] - cur[t - 1] for t in range(1, len(cur))]
    return cur


def _invert_differences(
    history: Sequence[float],
    diff_preds: Sequence[float],
    d: int,
    D: int,
    s: int,
) -> List[float]:
    cur = list(diff_preds)
    # Undo regular difference d first (if d=1)
    if d == 1:
        if D == 1:
            # First construct seasonal-differenced history before d=1
            base_s = [history[t] - history[t - s] for t in range(s, len(history))]
            anchor = base_s[-1] if base_s else 0.0
        else:
            anchor = history[-1] if history else 0.0
        undiff = []
        prev = anchor
        for val in cur:
            nxt = prev + val
            undiff.append(nxt)
            prev = nxt
        cur = undiff

    # Undo seasonal difference D (if D=1)
    if D == 1:
        buf = list(history)
        out = []
        for val in cur:
            lag_val = buf[-s] if len(buf) >= s else (buf[0] if buf else 0.0)
            nxt = lag_val + val
            buf.append(nxt)
            out.append(nxt)
        cur = out
    return cur


def _fit_sarima_order(
    vals: Sequence[float],
    p: int,
    d: int,
    q: int,
    P: int,
    D: int,
    Q: int,
    s: int,
    horizon: int,
) -> Optional[Tuple[float, List[float], List[float]]]:
    diffed = _difference_series(vals, d, D, s)
    m_diff = len(diffed)
    max_ar_lag = max([0] + list(range(1, p + 1)) + ([s * k for k in range(1, P + 1)] if P > 0 else []))
    max_ma_lag = max([0] + list(range(1, q + 1)) + ([s * k for k in range(1, Q + 1)] if Q > 0 else []))

    long_ar_p = min(max(4, max_ar_lag + max_ma_lag + 2), max(2, m_diff // 3))
    if m_diff <= long_ar_p + max_ma_lag + 4:
        return None

    mean_w = sum(diffed) / m_diff
    centered = [w - mean_w for w in diffed]

    # Stage 1: High-order AR to estimate white-noise innovations e_t
    x1: List[List[float]] = []
    y1: List[float] = []
    for t in range(long_ar_p, m_diff):
        x1.append([centered[t - k] for k in range(1, long_ar_p + 1)])
        y1.append(centered[t])
    phi_long = fit_ridge_regression(x1, y1, ridge_lambda=0.05, penalize_intercept=True)

    innovations = [0.0] * m_diff
    for t in range(long_ar_p, m_diff):
        pred = sum(phi_long[k - 1] * centered[t - k] for k in range(1, long_ar_p + 1))
        innovations[t] = centered[t] - pred

    # Stage 2: Hannan-Rissanen AR + Seasonal AR + MA + Seasonal MA lags
    ar_lags = sorted(set(list(range(1, p + 1)) + ([s * k for k in range(1, P + 1)] if P > 0 else [])))
    ma_lags = sorted(set(list(range(1, q + 1)) + ([s * k for k in range(1, Q + 1)] if Q > 0 else [])))
    start_t = max(long_ar_p + max_ma_lag, max_ar_lag)
    if m_diff - start_t < 4:
        return None

    x2: List[List[float]] = []
    y2: List[float] = []
    for t in range(start_t, m_diff):
        row = [1.0]
        for lag in ar_lags:
            row.append(centered[t - lag])
        for lag in ma_lags:
            row.append(innovations[t - lag])
        x2.append(row)
        y2.append(centered[t])

    coeffs = fit_ridge_regression(x2, y2, ridge_lambda=0.08, penalize_intercept=False)
    intercept = coeffs[0]
    ar_coeffs = coeffs[1 : 1 + len(ar_lags)]
    ma_coeffs = coeffs[1 + len(ar_lags) :]

    # Compute Stage 2 residuals and AICc
    stage2_res: List[float] = []
    sse = 0.0
    for row, yt in zip(x2, y2):
        yhat = sum(row[j] * coeffs[j] for j in range(len(coeffs)))
        err = yt - yhat
        stage2_res.append(err)
        sse += err * err

    n_eff = len(y2)
    k_params = len(coeffs) + 1
    sigma2 = max(1e-9, sse / max(1, n_eff))
    denom_aicc = max(1, n_eff - k_params - 1)
    aicc = n_eff * math.log(sigma2) + 2 * k_params + (2 * k_params * (k_params + 1)) / denom_aicc

    # Recursive multi-step forecast in differenced space
    buf_w = list(centered)
    buf_e = list(innovations)
    diff_preds: List[float] = []
    for _ in range(horizon):
        val = intercept
        for lag, coef in zip(ar_lags, ar_coeffs):
            if lag <= len(buf_w):
                val += coef * buf_w[-lag]
        for lag, coef in zip(ma_lags, ma_coeffs):
            if lag <= len(buf_e):
                val += coef * buf_e[-lag]
        # Stationarity safeguard: clamp explosive AR recursions
        val = max(-10.0 * max(1.0, abs(mean_w) + statistics.pstdev(centered)), min(10.0 * max(1.0, abs(mean_w) + statistics.pstdev(centered)), val))
        diff_preds.append(val + mean_w)
        buf_w.append(val)
        buf_e.append(0.0)

    level_preds = _invert_differences(vals, diff_preds, d, D, s)
    return aicc, level_preds, stage2_res or [0.0]


def forecast_sarima(
    series: Sequence[Tuple[date, float]],
    horizon: int,
    allow_negative: bool = False,
    season_length: int = 7,
) -> List[Tuple[date, float, float, float]]:
    if len(series) < 16:
        return []
    vals = [float(v) for _, v in series]
    s = max(2, season_length)
    orders = [
        (1, 0, 1, 1, 0, 0),
        (1, 1, 1, 0, 1, 1),
        (2, 1, 0, 1, 0, 0),
        (1, 1, 0, 0, 0, 0),
        (1, 0, 1, 0, 0, 0),
    ]
    best_aicc = float("inf")
    best_preds: Optional[List[float]] = None
    best_res: Optional[List[float]] = None

    for p, d, q, P, D, Q in orders:
        fitted = _fit_sarima_order(vals, p, d, q, P, D, Q, s, horizon)
        if fitted is None:
            continue
        aicc, preds, res = fitted
        if aicc < best_aicc:
            best_aicc = aicc
            best_preds = preds
            best_res = res

    if best_preds is None or best_res is None:
        return []
    return build_interval_steps(best_preds, series[-1][0], best_res, allow_negative=allow_negative)


# ============================================================================
# 2. Pure-Python Prophet-Style Decomposition (Piecewise Trend + Fourier + Holidays)
# ============================================================================


def _prophet_features(
    dt: date,
    t_idx: int,
    n_train: int,
    changepoints: Sequence[int],
    include_monthly_fourier: bool,
    calendar_rules: Optional[Sequence[Dict[str, Any]]],
) -> List[float]:
    scale = float(max(1, n_train - 1))
    t_norm = t_idx / scale
    feats: List[float] = [1.0, t_norm]

    # Piecewise linear trend hinges max(0, t_norm - s_k)
    for cp in changepoints:
        cp_norm = cp / scale
        feats.append(max(0.0, t_norm - cp_norm))

    # Weekly Fourier harmonics (period = 7, order = 3)
    for k in (1, 2, 3):
        angle = 2.0 * math.pi * k * t_idx / 7.0
        feats.append(math.sin(angle))
        feats.append(math.cos(angle))

    # Monthly Fourier harmonics (period = 30.4375, order = 2)
    if include_monthly_fourier:
        for k in (1, 2):
            angle = 2.0 * math.pi * k * t_idx / 30.4375
            feats.append(math.sin(angle))
            feats.append(math.cos(angle))

    # Kenyan public holiday, school term & month-end regressors
    cal = extract_kenyan_calendar_features(dt, calendar_rules=calendar_rules)
    feats.extend([cal.is_public_holiday, cal.is_school_term, cal.is_month_end])
    return feats


def forecast_prophet_style(
    series: Sequence[Tuple[date, float]],
    horizon: int,
    allow_negative: bool = False,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
) -> List[Tuple[date, float, float, float]]:
    n = len(series)
    if n < 14:
        return []

    include_monthly = n >= 28
    n_cp = min(5, max(1, n // 10))
    cp_end = max(3, int(n * 0.8))
    changepoints = sorted(
        set(max(2, int((i + 1) * cp_end / (n_cp + 1))) for i in range(n_cp))
    )

    x_rows = [
        _prophet_features(dt, idx, n, changepoints, include_monthly, calendar_rules)
        for idx, (dt, _) in enumerate(series)
    ]
    y_vals = [float(v) for _, v in series]

    # Stronger penalty on changepoint slope deltas so trend does not overfit noise
    p = len(x_rows[0])
    xtx = [[0.0] * p for _ in range(p)]
    xty = [0.0] * p
    for row, yi in zip(x_rows, y_vals):
        for a in range(p):
            xa = row[a]
            if xa == 0.0:
                continue
            xty[a] += xa * yi
            for b in range(p):
                xtx[a][b] += xa * row[b]

    cp_start = 2
    cp_stop = 2 + len(changepoints)
    for a in range(1, p):
        penalty = 2.5 if (cp_start <= a < cp_stop) else 0.12
        xtx[a][a] += penalty

    from .calendar_features import solve_linear_system

    beta = solve_linear_system(xtx, xty)
    residuals = [
        y_vals[i] - sum(x_rows[i][j] * beta[j] for j in range(p))
        for i in range(n)
    ]

    # Changepoint slope volatility amplifies multi-step trend uncertainty
    cp_deltas = [abs(beta[j]) for j in range(cp_start, cp_stop)]
    cp_std = (sum(d * d for d in cp_deltas) / max(1, len(cp_deltas))) ** 0.5
    res_sigma = statistics.pstdev(residuals) if len(residuals) > 1 else abs(residuals[0])
    sorted_res = sorted(residuals)
    q10 = quantile_sorted(sorted_res, 0.10)
    q90 = quantile_sorted(sorted_res, 0.90)

    last_dt = series[-1][0]
    steps: List[Tuple[date, float, float, float]] = []
    for h in range(1, horizon + 1):
        target_dt = last_dt + timedelta(days=h)
        fv = _prophet_features(
            target_dt, n - 1 + h, n, changepoints, include_monthly, calendar_rules
        )
        raw_p50 = sum(fv[j] * beta[j] for j in range(p))
        p50 = raw_p50 if allow_negative else max(0.0, raw_p50)

        scale = math.sqrt(float(h))
        trend_unc = cp_std * (h / max(1.0, float(n))) * 1.5
        half_band = Z_80 * (res_sigma * scale + trend_unc)
        min_spread = max(abs(p50) * 0.04, half_band * 0.65) if (res_sigma > 1e-9 or p50 > 1e-9) else 0.0

        lo_off = min(q10 * scale - trend_unc, -half_band, -min_spread)
        hi_off = max(q90 * scale + trend_unc, half_band, min_spread)
        p10 = p50 + lo_off
        p90 = p50 + hi_off
        if not allow_negative:
            p10 = max(0.0, p10)
            p50 = max(0.0, p50)
            p90 = max(p50, p90)
        p50 = max(p10, p50)
        p90 = max(p50, p90)
        steps.append((target_dt, p10, p50, p90))
    return steps


# ============================================================================
# 3. Pure-Python Gradient-Boosted Regression Trees (GBDT)
# ============================================================================


class _DecisionTreeRegressor:
    def __init__(self, max_depth: int = 3, min_samples_leaf: int = 2) -> None:
        self.max_depth = max_depth
        self.min_samples_leaf = min_samples_leaf
        self.tree: Any = None

    def fit(self, x_rows: List[List[float]], y_vals: List[float]) -> None:
        self.tree = self._build(x_rows, y_vals, depth=0)

    def _build(self, x_rows: List[List[float]], y_vals: List[float], depth: int) -> Any:
        n = len(y_vals)
        mean_val = sum(y_vals) / n if n else 0.0
        if depth >= self.max_depth or n < 2 * self.min_samples_leaf:
            return mean_val
        if max(y_vals) - min(y_vals) <= 1e-12:
            return mean_val

        n_feats = len(x_rows[0])
        total_sum = sum(y_vals)
        total_sq = sum(y * y for y in y_vals)
        best_gain = 0.0
        best_split: Optional[Tuple[int, float, List[int], List[int]]] = None
        parent_sse = total_sq - (total_sum * total_sum) / n

        for f_idx in range(n_feats):
            paired = sorted((x_rows[i][f_idx], y_vals[i], i) for i in range(n))
            left_sum = 0.0
            left_sq = 0.0
            for split_pos in range(self.min_samples_leaf - 1, n - self.min_samples_leaf):
                val, yi, _ = paired[split_pos]
                left_sum += yi
                left_sq += yi * yi
                nxt_val = paired[split_pos + 1][0]
                if val == nxt_val:
                    continue
                n_left = split_pos + 1
                n_right = n - n_left
                right_sum = total_sum - left_sum
                right_sq = total_sq - left_sq
                sse_left = left_sq - (left_sum * left_sum) / n_left
                sse_right = right_sq - (right_sum * right_sum) / n_right
                gain = parent_sse - (sse_left + sse_right)
                if gain > best_gain + 1e-12:
                    best_gain = gain
                    thresh = 0.5 * (val + nxt_val)
                    left_idx = [paired[k][2] for k in range(n_left)]
                    right_idx = [paired[k][2] for k in range(n_left, n)]
                    best_split = (f_idx, thresh, left_idx, right_idx)

        if best_split is None:
            return mean_val

        f_idx, thresh, left_idx, right_idx = best_split
        left_node = self._build([x_rows[i] for i in left_idx], [y_vals[i] for i in left_idx], depth + 1)
        right_node = self._build([x_rows[i] for i in right_idx], [y_vals[i] for i in right_idx], depth + 1)
        return (f_idx, thresh, left_node, right_node)

    def predict_row(self, row: Sequence[float]) -> float:
        node = self.tree
        while isinstance(node, tuple):
            f_idx, thresh, left_node, right_node = node
            node = left_node if row[f_idx] <= thresh else right_node
        return float(node)


def _gbdt_feature_row(
    history_vals: Sequence[float],
    target_dt: date,
    t_idx: int,
    total_len: int,
    calendar_rules: Optional[Sequence[Dict[str, Any]]],
) -> List[float]:
    n_h = len(history_vals)
    lag1 = history_vals[-1] if n_h >= 1 else 0.0
    lag2 = history_vals[-2] if n_h >= 2 else lag1
    lag3 = history_vals[-3] if n_h >= 3 else lag2
    lag7 = history_vals[-7] if n_h >= 7 else lag1
    lag14 = history_vals[-14] if n_h >= 14 else lag7

    w7 = history_vals[max(0, n_h - 7) :]
    w14 = history_vals[max(0, n_h - 14) :]
    roll_mean_7 = sum(w7) / len(w7) if w7 else 0.0
    roll_mean_14 = sum(w14) / len(w14) if w14 else roll_mean_7
    roll_std_7 = statistics.pstdev(w7) if len(w7) > 1 else 0.0

    cal = extract_kenyan_calendar_features(target_dt, calendar_rules=calendar_rules)
    dow_angle = 2.0 * math.pi * cal.day_of_week / 7.0
    return [
        lag1,
        lag2,
        lag3,
        lag7,
        lag14,
        roll_mean_7,
        roll_mean_14,
        roll_std_7,
        math.sin(dow_angle),
        math.cos(dow_angle),
        float(cal.day_of_month),
        cal.is_public_holiday,
        cal.is_school_term,
        cal.is_month_end,
        t_idx / float(max(1, total_len)),
    ]


def _fit_gbdt_ensemble(
    x_rows: List[List[float]],
    y_vals: List[float],
    n_estimators: int = 24,
    learning_rate: float = 0.12,
    quantile_alpha: Optional[float] = None,
) -> Tuple[float, List[_DecisionTreeRegressor]]:
    base = (
        quantile_sorted(sorted(y_vals), quantile_alpha)
        if quantile_alpha is not None
        else (sum(y_vals) / len(y_vals))
    )
    preds = [base] * len(y_vals)
    trees: List[_DecisionTreeRegressor] = []

    for _ in range(n_estimators):
        if quantile_alpha is None:
            pseudo_res = [y_vals[i] - preds[i] for i in range(len(y_vals))]
        else:
            # Pinball loss negative gradient: alpha if y > yhat else (alpha - 1)
            scale = max(1.0, statistics.pstdev(y_vals) if len(y_vals) > 1 else 1.0)
            pseudo_res = [
                (quantile_alpha * scale) if y_vals[i] >= preds[i] else ((quantile_alpha - 1.0) * scale)
                for i in range(len(y_vals))
            ]
        tree = _DecisionTreeRegressor(max_depth=3, min_samples_leaf=2)
        tree.fit(x_rows, pseudo_res)
        trees.append(tree)
        for i in range(len(y_vals)):
            preds[i] += learning_rate * tree.predict_row(x_rows[i])
    return base, trees


def _predict_gbdt(
    base: float,
    trees: Sequence[_DecisionTreeRegressor],
    learning_rate: float,
    row: Sequence[float],
) -> float:
    val = base
    for tree in trees:
        val += learning_rate * tree.predict_row(row)
    return val


def forecast_gbdt(
    series: Sequence[Tuple[date, float]],
    horizon: int,
    allow_negative: bool = False,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
) -> List[Tuple[date, float, float, float]]:
    n = len(series)
    warmup = 7
    if n < warmup + 8:
        return []

    vals = [float(v) for _, v in series]
    x_train: List[List[float]] = []
    y_train: List[float] = []
    for t in range(warmup, n):
        x_train.append(
            _gbdt_feature_row(vals[:t], series[t][0], t, n, calendar_rules)
        )
        y_train.append(vals[t])

    lr = 0.12
    base_50, trees_50 = _fit_gbdt_ensemble(x_train, y_train, n_estimators=24, learning_rate=lr, quantile_alpha=None)
    base_10, trees_10 = _fit_gbdt_ensemble(x_train, y_train, n_estimators=16, learning_rate=lr, quantile_alpha=0.10)
    base_90, trees_90 = _fit_gbdt_ensemble(x_train, y_train, n_estimators=16, learning_rate=lr, quantile_alpha=0.90)

    in_res = [
        y_train[i] - _predict_gbdt(base_50, trees_50, lr, x_train[i])
        for i in range(len(y_train))
    ]
    res_sigma = statistics.pstdev(in_res) if len(in_res) > 1 else abs(in_res[0])
    sorted_res = sorted(in_res)
    q10_emp = quantile_sorted(sorted_res, 0.10)
    q90_emp = quantile_sorted(sorted_res, 0.90)

    history_buf = list(vals)
    last_dt = series[-1][0]
    steps: List[Tuple[date, float, float, float]] = []

    for h in range(1, horizon + 1):
        target_dt = last_dt + timedelta(days=h)
        fv = _gbdt_feature_row(history_buf, target_dt, n - 1 + h, n, calendar_rules)
        raw_50 = _predict_gbdt(base_50, trees_50, lr, fv)
        raw_10 = _predict_gbdt(base_10, trees_10, lr, fv)
        raw_90 = _predict_gbdt(base_90, trees_90, lr, fv)

        p50 = raw_50 if allow_negative else max(0.0, raw_50)
        scale = math.sqrt(float(h))
        # Blend quantile tree predictions with empirical conformal residual bands
        p10 = min(raw_10, p50 + q10_emp * scale, p50 - Z_80 * res_sigma * scale * 0.65)
        p90 = max(raw_90, p50 + q90_emp * scale, p50 + Z_80 * res_sigma * scale * 0.65)

        if not allow_negative:
            p10 = max(0.0, p10)
            p50 = max(0.0, p50)
            p90 = max(p50, p90)
        p50 = max(p10, p50)
        p90 = max(p50, p90)

        history_buf.append(p50)
        steps.append((target_dt, p10, p50, p90))

    return steps
