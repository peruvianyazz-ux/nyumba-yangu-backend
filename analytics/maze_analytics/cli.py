"""Command-line runner for Maze external analytics forecasting."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
import sys
from typing import List, Optional

from .client import MazeAnalyticsClient
from .models import ForecastModelConfig, run_forecasting_pipeline


def _parse_horizons(raw: str) -> tuple[int, ...]:
    vals = []
    for part in raw.split(","):
        s = part.strip()
        if not s:
            continue
        vals.append(max(1, min(365, int(s))))
    return tuple(sorted(set(vals))) or (7, 14, 30)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Run Maze external ML demand & cash forecasts")
    parser.add_argument("--base-url", default=os.environ.get("MAZE_API_BASE_URL", ""))
    parser.add_argument("--api-key", default=os.environ.get("MAZE_ANALYTICS_API_KEY", ""))
    parser.add_argument(
        "--business-id",
        default=os.environ.get("MAZE_ANALYTICS_BUSINESS_IDS", ""),
        help="Single business ID or comma-separated list of business IDs.",
    )
    parser.add_argument("--branch-id", default=None)
    parser.add_argument("--from-date", default=None)
    parser.add_argument("--to-date", default=None)
    parser.add_argument("--horizons", default="7,14,30")
    parser.add_argument("--granularities", default="day,week,month")
    parser.add_argument("--disable-heavy-models", action="store_true")
    parser.add_argument("--model-id", default="maze_champion_challenger")
    parser.add_argument(
        "--version",
        default=datetime.now(timezone.utc).strftime("%Y.%m.%d"),
    )
    parser.add_argument("--input-json", default=None, help="Offline JSON aggregate fixture path")
    parser.add_argument("--dry-run", action="store_true")

    args = parser.parse_args(argv)
    grans = tuple(
        g.strip()
        for g in str(args.granularities).split(",")
        if g.strip() in ("day", "week", "month")
    ) or ("day", "week", "month")
    config = ForecastModelConfig(
        model_id=args.model_id,
        version=args.version,
        horizons=_parse_horizons(args.horizons),
        granularities=grans,
        enable_heavy_models=not bool(args.disable_heavy_models),
    )

    if args.input_json:
        with open(args.input_json, "r", encoding="utf-8") as fh:
            payload = json.load(fh)
        output = run_forecasting_pipeline(
            payload,
            business_id=args.business_id or payload.get("business_id"),
            config=config,
        )
        print(json.dumps(output, indent=2))
        return 0

    if not args.base_url or not args.api_key:
        print(
            "Missing --base-url / MAZE_API_BASE_URL or --api-key / MAZE_ANALYTICS_API_KEY.",
            file=sys.stderr,
        )
        return 2

    business_ids = [b.strip() for b in args.business_id.split(",") if b.strip()]
    if not business_ids:
        print("At least one --business-id or MAZE_ANALYTICS_BUSINESS_IDS is required.", file=sys.stderr)
        return 2

    client = MazeAnalyticsClient(base_url=args.base_url, api_key=args.api_key)
    for biz_id in business_ids:
        aggregates = client.fetch_aggregates(
            business_id=biz_id,
            branch_id=args.branch_id,
            from_date=args.from_date,
            to_date=args.to_date,
            limit=500,
        )
        try:
            cal_rules = client.fetch_calendar_rules(business_id=biz_id)
        except Exception:
            cal_rules = []
        output = run_forecasting_pipeline(
            aggregates,
            business_id=biz_id,
            config=config,
            calendar_rules=cal_rules,
        )
        if args.dry_run:
            print(
                json.dumps(
                    {
                        "business_id": biz_id,
                        "dry_run": True,
                        "model": output["model"],
                        "forecast_count": len(output["forecasts"]),
                    }
                )
            )
            continue

        responses = client.ingest_forecasts(
            business_id=biz_id,
            model=output["model"],
            forecasts=output["forecasts"],
            branch_id=args.branch_id,
        )
        print(
            json.dumps(
                {
                    "business_id": biz_id,
                    "model_id": output["model"]["model_id"],
                    "version": output["model"]["version"],
                    "forecast_count": len(output["forecasts"]),
                    "batches": len(responses),
                }
            )
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
