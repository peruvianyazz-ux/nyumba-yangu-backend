"""Bounded HTTP client for Maze v2 analytics aggregates and forecast ingest."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence
from urllib import error, parse, request

MAX_INGEST_BATCH_SIZE = 250


class AnalyticsApiError(RuntimeError):
    """Raised when the Maze Worker analytics API returns an HTTP error."""

    def __init__(self, status: int, message: str, payload: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(f"HTTP {status}: {message}")
        self.status = status
        self.payload = payload or {}


@dataclass
class MazeAnalyticsClient:
    """Thin stdlib HTTP client authenticating with a scoped X-Analytics-Key."""

    base_url: str
    api_key: str
    timeout_seconds: float = 30.0

    def _headers(self, idempotency_key: Optional[str] = None) -> Dict[str, str]:
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-Analytics-Key": self.api_key.strip(),
            "X-Requested-With": "maze-analytics-py",
        }
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        return headers

    def _build_url(self, path: str, query: Optional[Dict[str, Optional[str]]] = None) -> str:
        root = self.base_url.rstrip("/")
        clean_path = path if path.startswith("/") else f"/{path}"
        if not query:
            return f"{root}{clean_path}"
        filtered = {k: str(v) for k, v in query.items() if v is not None and str(v) != ""}
        if not filtered:
            return f"{root}{clean_path}"
        return f"{root}{clean_path}?{parse.urlencode(filtered)}"

    def _request_json(
        self,
        method: str,
        url: str,
        body: Optional[Dict[str, Any]] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = request.Request(
            url=url,
            data=data,
            headers=self._headers(idempotency_key=idempotency_key),
            method=method.upper(),
        )
        try:
            with request.urlopen(req, timeout=self.timeout_seconds) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {"ok": True}
        except error.HTTPError as exc:
            raw_err = exc.read().decode("utf-8", errors="replace")
            parsed: Dict[str, Any] = {}
            msg = raw_err or exc.reason
            try:
                parsed = json.loads(raw_err)
                msg = str(parsed.get("error") or parsed.get("message") or msg)
            except Exception:
                pass
            raise AnalyticsApiError(exc.code, msg, parsed) from exc
        except error.URLError as exc:
            raise AnalyticsApiError(0, f"Connection error: {exc.reason}") from exc

    def fetch_aggregates(
        self,
        business_id: str,
        branch_id: Optional[str] = None,
        from_date: Optional[str] = None,
        to_date: Optional[str] = None,
        limit: int = 500,
        include_stock: bool = True,
    ) -> Dict[str, Any]:
        url = self._build_url(
            "/api/v2/analytics/aggregates",
            {
                "business_id": business_id,
                "branch_id": branch_id,
                "from_date": from_date,
                "to_date": to_date,
                "limit": str(max(1, min(500, int(limit)))),
                "include_stock": "1" if include_stock else None,
            },
        )
        return self._request_json("GET", url)

    def fetch_calendar_rules(
        self,
        business_id: str,
        event_type: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        url = self._build_url(
            "/api/v2/analytics/calendar-rules",
            {
                "business_id": business_id,
                "event_type": event_type,
            },
        )
        resp = self._request_json("GET", url)
        return list(resp.get("calendar_rules") or [])

    @staticmethod
    def build_idempotency_key(
        business_id: str,
        model_id: str,
        version: str,
        batch_index: int,
        run_date: str,
    ) -> str:
        seed = f"pyfcst:{business_id}:{model_id}:{version}:{batch_index}:{run_date}"
        digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:24]
        return f"pyfcst_{digest}_{batch_index}"

    def ingest_forecasts(
        self,
        business_id: str,
        model: Dict[str, Any],
        forecasts: Sequence[Dict[str, Any]],
        branch_id: Optional[str] = None,
        batch_size: int = MAX_INGEST_BATCH_SIZE,
        run_date: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        safe_batch = max(1, min(MAX_INGEST_BATCH_SIZE, int(batch_size)))
        url = self._build_url("/api/v2/analytics/ingest")
        model_id = str(model.get("model_id") or "maze_damped_seasonal")
        version = str(model.get("version") or "1.0.0")
        effective_run_date = run_date or str(model.get("trained_on_end") or "latest")

        if not forecasts:
            idem = self.build_idempotency_key(business_id, model_id, version, 0, effective_run_date)
            payload: Dict[str, Any] = {
                "business_id": business_id,
                "model": model,
                "forecasts": [],
            }
            if branch_id:
                payload["branch_id"] = branch_id
            return [self._request_json("POST", url, body=payload, idempotency_key=idem)]

        responses: List[Dict[str, Any]] = []
        total = len(forecasts)
        for idx, start in enumerate(range(0, total, safe_batch)):
            chunk = list(forecasts[start : start + safe_batch])
            idem = self.build_idempotency_key(business_id, model_id, version, idx, effective_run_date)
            payload = {
                "business_id": business_id,
                "forecasts": chunk,
            }
            if branch_id:
                payload["branch_id"] = branch_id
            if idx == 0:
                payload["model"] = model
            responses.append(self._request_json("POST", url, body=payload, idempotency_key=idem))
        return responses
