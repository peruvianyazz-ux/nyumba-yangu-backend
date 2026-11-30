"""
Spending summaries and statement rows from one account's data. Pure functions, no screens or
network, so the website, the apps (PDF statement) and the admin view all agree on the numbers.
"""

from datetime import date, datetime


def _date(text) -> date | None:
    try:
        return datetime.strptime(str(text).strip(), "%Y-%m-%d").date()
    except (ValueError, TypeError):
        return None


def amount(purchase: dict) -> float:
    try:
        return float(purchase.get("qty") or 0) * float(purchase.get("unit_price") or 0)
    except (TypeError, ValueError):
        return 0.0


def summarize(data: dict, today: date | None = None) -> dict:
    today = today or date.today()
    purchases = [p for p in data.get("purchases", []) if isinstance(p, dict)]
    dated = [(d, p) for p in purchases if (d := _date(p.get("bought")))]
    by_month: dict[str, float] = {}
    by_product: dict[str, float] = {}
    for d, p in dated:
        by_month[d.strftime("%Y-%m")] = by_month.get(d.strftime("%Y-%m"), 0.0) + amount(p)
        by_product[p.get("product", "")] = by_product.get(p.get("product", ""), 0.0) + amount(p)
    this_month = today.strftime("%Y-%m")
    return {
        "total_spent": sum(amount(p) for p in purchases),
        "month_spent": by_month.get(this_month, 0.0),
        "month": this_month,
        "purchases": len(purchases),
        "trips": len(data.get("trips", [])),
        "shopping_items": len(data.get("shopping_items", [])),
        "first_purchase": min(d for d, _ in dated).isoformat() if dated else None,
        "last_purchase": max(d for d, _ in dated).isoformat() if dated else None,
        "by_month": dict(sorted(by_month.items())),
        "top_products": sorted(({"product": k, "spent": v} for k, v in by_product.items()),
                               key=lambda x: -x["spent"])[:5],
    }


def statement(data: dict, start: date | None = None, end: date | None = None) -> dict:
    """
    Rows for a bank / M-Pesa style statement, oldest first, with a running total.
    Purchases without a valid date are listed separately so nothing silently disappears.
    """
    rows, undated = [], []
    for p in data.get("purchases", []):
        d = _date(p.get("bought"))
        if d is None:
            undated.append(p)
        elif (start is None or d >= start) and (end is None or d <= end):
            rows.append((d, p))
    rows.sort(key=lambda x: (x[0], str(x[1].get("id", ""))))
    out, running, months = [], 0.0, {}
    for n, (d, p) in enumerate(rows, start=1):
        total = amount(p)
        running += total
        months[d.strftime("%Y-%m")] = months.get(d.strftime("%Y-%m"), 0.0) + total
        out.append({"no": n, "date": d.isoformat(), "product": p.get("product", ""), "store": p.get("store", ""),
                    "qty": p.get("qty") or 0, "unit_price": p.get("unit_price") or 0, "total": total,
                    "running": running, "ref": str(p.get("id", "")).upper(), "note": p.get("note", ""),
                    "by": p.get("by", "")})
    return {"rows": out, "total": running, "count": len(out), "by_month": months,
            "start": start.isoformat() if start else (out[0]["date"] if out else None),
            "end": end.isoformat() if end else (out[-1]["date"] if out else None),
            "undated": len(undated)}
