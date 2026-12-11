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
        self.assertEqual(entity_types, {"sku", "category", "cash_branch"})

        for row in out["forecasts"]:
            self.assertLessEqual(row["p10"], row["p50"])
            self.assertLessEqual(row["p50"], row["p90"])
            if row["entity_type"] in ("category", "cash_branch"):
                self.assertIsInstance(row["p10"], int)
                self.assertIsInstance(row["p50"], int)
                self.assertIsInstance(row["p90"], int)
            if row["entity_type"] in ("sku", "category"):
                self.assertGreaterEqual(row["p10"], 0)

        metrics = out["model"]["validation_metrics"]
        self.assertEqual(metrics["series_count"], 3)
        self.assertGreaterEqual(metrics["mae"], 0.0)
        self.assertGreaterEqual(metrics["coverage_80"], 0.0)
        self.assertLessEqual(metrics["coverage_80"], 1.0)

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
