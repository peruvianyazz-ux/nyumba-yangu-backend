import json
import os
import sys
import unittest
from unittest import mock

# Ensure analytics/ package is importable regardless of working directory
PKG_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if PKG_ROOT not in sys.path:
    sys.path.insert(0, PKG_ROOT)

from maze_analytics.client import MAX_INGEST_BATCH_SIZE, MazeAnalyticsClient
from maze_analytics.models import ForecastModelConfig, run_forecasting_pipeline


class TestMazeAnalyticsModels(unittest.TestCase):
    def _sample_payload(self):
        sku_rows = []
        cat_rows = []
        cash_rows = []
        for day_idx in range(1, 15):
            bdate = f"2026-11-{day_idx:02d}"
            sku_rows.append(
                {
                    "business_id": "biz_demo",
                    "branch_id": "main",
                    "business_date": bdate,
                    "sku_id": "sku_sugar_2kg",
                    "sku_name": "Sugar 2kg",
                    "category": "Groceries",
                    "qty_sold": 10 + (day_idx % 4),
                    "revenue_minor": (10 + (day_idx % 4)) * 32000,
                }
            )
            cat_rows.append(
                {
                    "business_id": "biz_demo",
                    "branch_id": "main",
                    "business_date": bdate,
                    "category": "Groceries",
                    "revenue_minor": (10 + (day_idx % 4)) * 32000,
                }
            )
            cash_rows.append(
                {
                    "business_id": "biz_demo",
                    "branch_id": "main",
                    "business_date": bdate,
                    "net_cash_flow_minor": 240000 + day_idx * 5000,
                }
            )
        return {
            "business_id": "biz_demo",
            "daily_sku_branch_summary": sku_rows,
            "daily_category_summary": cat_rows,
            "daily_cash_summary": cash_rows,
        }

    def test_quantile_monotonicity_and_minor_units(self):
        cfg = ForecastModelConfig(model_id="m_test", version="2026.11.15", horizons=(7, 14, 30))
        out = run_forecasting_pipeline(self._sample_payload(), config=cfg)

        self.assertEqual(out["business_id"], "biz_demo")
        self.assertEqual(out["model"]["model_id"], "m_test")
        self.assertEqual(out["model"]["trained_on_start"], "2026-11-01")
        self.assertEqual(out["model"]["trained_on_end"], "2026-11-14")
        self.assertEqual(out["model"]["status"], "ACTIVE")

        entity_types = {row["entity_type"] for row in out["forecasts"]}
        self.assertEqual(entity_types, {"sku", "category", "branch", "cash_branch", "business"})

        granularities = {row["granularity"] for row in out["forecasts"]}
        self.assertEqual(granularities, {"day", "week", "month"})

        for row in out["forecasts"]:
            self.assertLessEqual(row["p10"], row["p50"])
            self.assertLessEqual(row["p50"], row["p90"])
            self.assertGreaterEqual(row["backtest_mape"], 0.0)
            self.assertGreaterEqual(row["backtest_wape"], 0.0)
            self.assertTrue(row["selected_model"])
            if row["entity_type"] in ("category", "branch", "cash_branch", "business"):
                self.assertIsInstance(row["p10"], int)
                self.assertIsInstance(row["p50"], int)
                self.assertIsInstance(row["p90"], int)
            if row["entity_type"] in ("sku", "category", "branch", "business"):
                self.assertGreaterEqual(row["p10"], 0)

        metrics = out["model"]["validation_metrics"]
        self.assertEqual(metrics["series_count"], 5)
        self.assertGreaterEqual(metrics["mae"], 0.0)
        self.assertGreaterEqual(metrics["wape"], 0.0)
        self.assertGreaterEqual(metrics["coverage_80"], 0.0)
        self.assertLessEqual(metrics["coverage_80"], 1.0)

    def test_stockout_correction_and_kenyan_calendar_features(self):
        from datetime import date, timedelta
        from maze_analytics.calendar_features import (
            correct_stockout_demand,
            extract_kenyan_calendar_features,
        )

        # Fixed statutory holiday fallback & effective-dated school term rule
        rules = [
            {
                "event_type": "school_term",
                "effective_from": "2026-09-01",
                "effective_to": "2026-10-30",
                "weight": 1.0,
                "active": 1,
            }
        ]
        f_holiday = extract_kenyan_calendar_features(date(2026, 10, 20), calendar_rules=rules)
        self.assertEqual(f_holiday.is_public_holiday, 1.0)
        self.assertEqual(f_holiday.is_school_term, 1.0)
        self.assertEqual(f_holiday.is_month_end, 0.0)

        f_monthend = extract_kenyan_calendar_features(date(2026, 11, 28), calendar_rules=rules)
        self.assertEqual(f_monthend.is_month_end, 1.0)
        self.assertEqual(f_monthend.is_school_term, 0.0)

        # Stockout demand imputation uplifts censored stockout days
        start = date(2026, 10, 1)
        series = []
        flags = {}
        for i in range(14):
            dt = start + timedelta(days=i)
            iso = dt.isoformat()
            if i in (5, 10):
                series.append((dt, 0.0))
                flags[iso] = {"is_stockout": True, "closing_stock_qty": 0.0}
            elif i == 11:
                series.append((dt, 10.0))
                flags[iso] = {"stockout_hours": 12.0}
            else:
                series.append((dt, 20.0))

        corrected, count = correct_stockout_demand(series, stockout_flags=flags, enabled=True)
        self.assertEqual(count, 3)
        self.assertGreater(corrected[5][1], 15.0)
        self.assertGreater(corrected[10][1], 15.0)
        self.assertGreater(corrected[11][1], 10.0)

    def test_heavy_models_and_champion_challenger_selection_rule(self):
        from datetime import date, timedelta
        from maze_analytics.heavy_models import (
            forecast_gbdt,
            forecast_prophet_style,
            forecast_sarima,
        )

        # 36-day series with weekly seasonality, piecewise changepoint, and month-end uplift
        start = date(2026, 10, 1)
        sku_rows = []
        cat_rows = []
        for i in range(36):
            dt = start + timedelta(days=i)
            bdate = dt.isoformat()
            dow = dt.weekday()
            base = 40 + (15 if i >= 18 else 0) + (18 if dow in (4, 5) else 0) + (22 if dt.day >= 25 or dt.day <= 3 else 0)
            qty = base + (i % 3)
            sku_rows.append(
                {
                    "business_id": "biz_heavy",
                    "branch_id": "main",
                    "business_date": bdate,
                    "sku_id": "sku_oil_2l",
                    "sku_name": "Oil 2L",
                    "category": "Pantry",
                    "qty_sold": qty,
                    "revenue_minor": qty * 45000,
                }
            )
            cat_rows.append(
                {
                    "business_id": "biz_heavy",
                    "branch_id": "main",
                    "business_date": bdate,
                    "category": "Pantry",
                    "revenue_minor": qty * 45000,
                }
            )

        series = [(start + timedelta(days=i), float(sku_rows[i]["qty_sold"])) for i in range(36)]
        for fn in (forecast_sarima, forecast_prophet_style, forecast_gbdt):
            steps = fn(series, horizon=7, allow_negative=False)
            self.assertEqual(len(steps), 7)
            for _, p10, p50, p90 in steps:
                self.assertGreaterEqual(p10, 0.0)
                self.assertLessEqual(p10, p50)
                self.assertLessEqual(p50, p90)

        # Verify champion-challenger only promotes a heavy model if heavy beats baseline on WAPE/MAPE
        cfg = ForecastModelConfig(model_id="m_cc", version="2.0", enable_heavy_models=True)
        out = run_forecasting_pipeline(
            {
                "business_id": "biz_heavy",
                "daily_sku_branch_summary": sku_rows,
                "daily_category_summary": cat_rows,
                "daily_cash_summary": [],
            },
            config=cfg,
        )
        self.assertGreater(len(out["forecasts"]), 0)
        # Constant series -> baseline wins trivially (0 error), heavy_selected_count stays 0
        const_rows = [
            {
                "business_id": "biz_const",
                "branch_id": "main",
                "business_date": (start + timedelta(days=i)).isoformat(),
                "sku_id": "sku_const",
                "sku_name": "Const",
                "category": "Pantry",
                "qty_sold": 10,
                "revenue_minor": 10000,
            }
            for i in range(25)
        ]
        out_const = run_forecasting_pipeline(
            {
                "business_id": "biz_const",
                "daily_sku_branch_summary": const_rows,
                "daily_category_summary": [],
                "daily_cash_summary": [],
            },
            config=cfg,
        )
        self.assertEqual(out_const["model"]["validation_metrics"]["heavy_selected_count"], 0)

    def test_empty_aggregates_handled_gracefully(self):
        out = run_forecasting_pipeline(
            {
                "business_id": "biz_empty",
                "daily_sku_branch_summary": [],
                "daily_category_summary": [],
                "daily_cash_summary": [],
            }
        )
        self.assertEqual(out["forecasts"], [])
        self.assertEqual(out["model"]["status"], "SHADOW")

    def test_client_batch_chunking_and_scoped_headers(self):
        client = MazeAnalyticsClient(base_url="https://maze.example.com/", api_key="mza_test_secret")
        calls = []

        def fake_request(method, url, body=None, idempotency_key=None):
            calls.append((method, url, body, idempotency_key))
            return {"ok": True, "ingested_count": len((body or {}).get("forecasts", []))}

        forecasts = [
            {
                "entity_type": "sku",
                "entity_id": f"sku_{i}",
                "horizon": 7,
                "forecast_date": "2026-11-21",
                "p10": 1,
                "p50": 2,
                "p90": 3,
            }
            for i in range(MAX_INGEST_BATCH_SIZE + 10)
        ]
        model = {
            "model_id": "maze_damped_seasonal",
            "version": "2026.11.15",
            "trained_on_start": "2026-11-01",
            "trained_on_end": "2026-11-14",
        }

        with mock.patch.object(client, "_request_json", side_effect=fake_request):
            res = client.ingest_forecasts("biz_demo", model=model, forecasts=forecasts)

        self.assertEqual(len(res), 2)
        self.assertEqual(len(calls[0][2]["forecasts"]), MAX_INGEST_BATCH_SIZE)
        self.assertEqual(len(calls[1][2]["forecasts"]), 10)
        self.assertIn("model", calls[0][2])
        self.assertNotIn("model", calls[1][2])
        self.assertNotEqual(calls[0][3], calls[1][3])

        headers = client._headers("idem_123")
        self.assertEqual(headers["X-Analytics-Key"], "mza_test_secret")
        self.assertEqual(headers["Idempotency-Key"], "idem_123")


if __name__ == "__main__":
    unittest.main()

