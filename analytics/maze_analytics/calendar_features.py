"""Kenyan calendar feature extraction and stockout demand correction."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Sequence, Tuple

FIXED_KENYA_STATUTORY_HOLIDAYS_MMDD = {
    "01-01",  # New Year's Day
    "05-01",  # Labour Day
    "06-01",  # Madaraka Day
    "10-10",  # Mazingira Day
    "10-20",  # Mashujaa Day
    "12-12",  # Jamhuri Day
    "12-25",  # Christmas Day
    "12-26",  # Boxing Day
}


@dataclass(frozen=True)
class CalendarFeatures:
    iso_date: str
    day_of_week: int  # 0=Mon .. 6=Sun (Python date.weekday())
    day_of_month: int
    is_public_holiday: float
    is_school_term: float
    is_month_end: float


def parse_iso_date(raw: str) -> date:
    return datetime.strptime(raw[:10], "%Y-%m-%d").date()


def iso_week_key(dt: date) -> str:
    iso = dt.isocalendar()
    return f"{iso.year}-W{iso.week:02d}"


def month_key(dt: date) -> str:
    return f"{dt.year:04d}-{dt.month:02d}"


def _rule_active_on(rule: Dict[str, Any], iso_date: str) -> bool:
    active = rule.get("active", True)
    if active is False or active == 0:
        return False
    eff_from = str(rule.get("effective_from") or "")[:10]
    eff_to = str(rule.get("effective_to") or eff_from)[:10]
    if not eff_from:
        return False
    return eff_from <= iso_date <= (eff_to or eff_from)


def extract_kenyan_calendar_features(
    dt: date,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
    fallback_fixed_holidays: bool = True,
) -> CalendarFeatures:
    iso_str = dt.isoformat()
    rules = list(calendar_rules or [])
    holiday_rules = [r for r in rules if r.get("event_type") == "public_holiday"]
    school_rules = [r for r in rules if r.get("event_type") == "school_term"]
    month_end_rules = [r for r in rules if r.get("event_type") == "month_end"]

    is_holiday = 0.0
    for r in holiday_rules:
        if _rule_active_on(r, iso_str):
            is_holiday = max(is_holiday, float(r.get("weight") or 1.0))
    if is_holiday == 0.0 and not holiday_rules and fallback_fixed_holidays:
        if iso_str[5:10] in FIXED_KENYA_STATUTORY_HOLIDAYS_MMDD:
            is_holiday = 1.0

    is_school_term = 0.0
    for r in school_rules:
        if _rule_active_on(r, iso_str):
            is_school_term = max(is_school_term, float(r.get("weight") or 1.0))

    is_month_end = 0.0
    for r in month_end_rules:
        if _rule_active_on(r, iso_str):
            is_month_end = max(is_month_end, float(r.get("weight") or 1.0))
    if is_month_end == 0.0 and not month_end_rules:
        if dt.day >= 25 or dt.day <= 3:
            is_month_end = 1.0

    return CalendarFeatures(
        iso_date=iso_str,
        day_of_week=dt.weekday(),
        day_of_month=dt.day,
        is_public_holiday=is_holiday,
        is_school_term=is_school_term,
        is_month_end=is_month_end,
    )


def correct_stockout_demand(
    series: Sequence[Tuple[date, float]],
    stockout_flags: Optional[Dict[str, Dict[str, Any]]] = None,
    calendar_rules: Optional[Sequence[Dict[str, Any]]] = None,
    enabled: bool = True,
) -> Tuple[List[Tuple[date, float]], int]:
    """
    Estimates true latent demand on days an item was out of stock.
    Returns (corrected_series, stockout_days_corrected).
    """
    if not series:
        return [], 0
    flags_map = stockout_flags or {}
    is_stockout: List[bool] = []
    reasons: List[str] = []
    hours_list: List[Optional[float]] = []

    for dt, val in series:
        meta = flags_map.get(dt.isoformat()) or {}
        so_hours = meta.get("stockout_hours")
        closing_qty = meta.get("closing_stock_qty")
        opening_qty = meta.get("opening_stock_qty")
        explicit_out = bool(meta.get("is_stockout")) or (meta.get("in_stock") is False)
        if so_hours is not None and 0 < float(so_hours) < 24 and val > 0:
            is_stockout.append(True)
            reasons.append("partial")
            hours_list.append(float(so_hours))
        elif (
            explicit_out
            or (opening_qty is not None and float(opening_qty) <= 0)
            or (closing_qty is not None and float(closing_qty) <= 0)
            or (so_hours is not None and float(so_hours) >= 24)
        ):
            is_stockout.append(True)
            reasons.append("full")
            hours_list.append(float(so_hours) if so_hours is not None else None)
        else:
            is_stockout.append(False)
            reasons.append("in_stock")
            hours_list.append(None)

    if not enabled or not any(is_stockout):
        return [(dt, float(val)) for dt, val in series], 0

    uncensored_idx = [i for i, flag in enumerate(is_stockout) if not flag]
    if not uncensored_idx:
        return [(dt, float(val)) for dt, val in series], 0

    uncensored_vals = [max(0.0, series[i][1]) for i in uncensored_idx]
    global_mean = sum(uncensored_vals) / len(uncensored_vals)

    dow_sums = [0.0] * 7
    dow_counts = [0] * 7
    for idx in uncensored_idx:
        dt, val = series[idx]
        dow_sums[dt.weekday()] += max(0.0, val)
        dow_counts[dt.weekday()] += 1
    dow_means = [
        (dow_sums[d] / dow_counts[d]) if dow_counts[d] > 0 else global_mean
        for d in range(7)
    ]

    corrected_series: List[Tuple[date, float]] = []
    corrected_count = 0
    for i, (dt, observed) in enumerate(series):
        if not is_stockout[i]:
            corrected_series.append((dt, float(observed)))
            continue

        if reasons[i] == "partial" and hours_list[i] is not None:
            open_frac = max(0.25, (24.0 - hours_list[i]) / 24.0)
            est = float(observed) / open_frac
        else:
            w_sum = 0.0
            w_tot = 0.0
            for u_idx in uncensored_idx:
                dist = abs(u_idx - i)
                if dist <= 14:
                    w = 1.0 / (1.0 + dist * 0.35)
                    w_sum += max(0.0, series[u_idx][1]) * w
                    w_tot += w
            local_base = (w_sum / w_tot) if w_tot > 0 else global_mean
            dow_base = dow_means[dt.weekday()]
            feat = extract_kenyan_calendar_features(dt, calendar_rules=calendar_rules)
            cal_boost = 1.08 if feat.is_month_end > 0 else 1.0
            est = (0.55 * local_base + 0.45 * dow_base) * cal_boost

        corrected = max(float(observed), round(est, 4))
        if corrected > float(observed) + 1e-6:
            corrected_count += 1
        corrected_series.append((dt, corrected))

    return corrected_series, corrected_count


def solve_linear_system(matrix_a: List[List[float]], vec_b: List[float]) -> List[float]:
    p = len(vec_b)
    aug = [list(matrix_a[r]) + [vec_b[r]] for r in range(p)]
    for col in range(p):
        pivot_row = col
        max_val = abs(aug[col][col])
        for r in range(col + 1, p):
            cand = abs(aug[r][col])
            if cand > max_val:
                max_val = cand
                pivot_row = r
        if pivot_row != col:
            aug[col], aug[pivot_row] = aug[pivot_row], aug[col]
        diag = aug[col][col]
        if abs(diag) < 1e-12:
            continue
        for c in range(col, p + 1):
            aug[col][c] /= diag
        for r in range(p):
            if r == col:
                continue
            factor = aug[r][col]
            if abs(factor) < 1e-12:
                continue
            for c in range(col, p + 1):
                aug[r][c] -= factor * aug[col][c]
    return [aug[r][p] if abs(aug[r][p]) < 1e15 else 0.0 for r in range(p)]


def fit_ridge_regression(
    x_rows: Sequence[Sequence[float]],
    y_vals: Sequence[float],
    ridge_lambda: float = 0.05,
    penalize_intercept: bool = False,
) -> List[float]:
    if not x_rows:
        return []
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
    start_pen = 0 if penalize_intercept else 1
    for a in range(start_pen, p):
        xtx[a][a] += ridge_lambda
    return solve_linear_system(xtx, xty)
