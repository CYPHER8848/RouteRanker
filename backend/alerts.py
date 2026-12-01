"""MTA route-specific service notices active at the publisher's feed time."""
from datetime import datetime, timezone
from http.client import HTTPException as ProtocolError
import json
from threading import Lock
from time import monotonic
from urllib.request import Request, urlopen

from fastapi import APIRouter, Response

from backend import service
from backend.db import connection, current_version

router = APIRouter()
FEED_URL = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fbus-alerts.json"
REFRESH_SECONDS = 60
STALE_SECONDS = 900
MAX_BYTES = 6_000_000
_cache = {}
_lock = Lock()


class FeedUnavailable(Exception):
    pass


def epoch(value):
    """Decode protobuf integer timestamps represented as JSON numbers or strings."""
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise ValueError("Expected a Unix timestamp")
    tick = int(value)
    if not 0 <= tick <= 253402300799:
        raise ValueError("Timestamp outside the supported date range")
    return tick


def english_text(field):
    translations = field.get("translation", []) if isinstance(field, dict) else []
    if isinstance(translations, list):
        for language in ("en", "en-US", ""):
            for item in translations:
                if isinstance(item, dict) and item.get("language", "") == language:
                    text = item.get("text")
                    if isinstance(text, str) and text.strip():
                        return text.strip()
    return None


def index_feed(payload):
    header = payload.get("header") if isinstance(payload, dict) else None
    if not isinstance(header, dict) or header.get("incrementality", "FULL_DATASET") not in ("FULL_DATASET", 0):
        raise ValueError("Expected a complete GTFS-realtime feed")
    stamp = epoch(header["timestamp"])
    if not stamp or not isinstance(payload.get("entity"), list):
        raise ValueError("Missing publisher timestamp or entities")
    by_route = {}
    for entity in payload["entity"]:
        if entity.get("is_deleted") or "alert" not in entity:
            continue
        alert = entity["alert"]
        routes = {item["route_id"] for item in alert["informed_entity"]
                  if item.get("agency_id") in (None, "MTA NYCT") and item.get("route_id")}
        if not routes:
            continue
        periods = alert.get("active_period", [])
        if not isinstance(periods, list):
            raise ValueError("Invalid alert periods")
        # GTFS TimeRange has an inclusive start and an exclusive end.
        if periods and not any(
            ("start" not in period or epoch(period["start"]) <= stamp)
            and ("end" not in period or stamp < epoch(period["end"]))
            for period in periods
        ):
            continue
        ident = entity["id"]
        title = english_text(alert.get("header_text"))
        if not isinstance(ident, str) or not ident or not title:
            raise ValueError("An active notice has no identity or English title")
        kind = alert.get("transit_realtime.mercury_alert", {}).get("alert_type")
        notice = {"id": ident, "title": title, "description": english_text(alert.get("description_text")),
                  "kind": kind if isinstance(kind, str) and kind else "Service notice"}
        for route in routes:
            by_route.setdefault(route, {})[ident] = notice
    return datetime.fromtimestamp(stamp, timezone.utc), by_route


def fetch_feed():
    request = Request(FEED_URL, headers={"Accept": "application/json", "User-Agent": "RouteRanker/1.0"})
    try:
        with urlopen(request, timeout=8) as response:
            body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise FeedUnavailable("The MTA alerts feed exceeded the response size limit.")
        return index_feed(json.loads(body))
    except (OSError, ProtocolError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
        raise FeedUnavailable("MTA service alerts could not be retrieved or validated.") from None


def route_alerts(route):
    with _lock:
        if monotonic() >= _cache.get("refresh_at", 0):
            _cache.clear()
            try:
                _cache["snapshot"] = fetch_feed()
            except FeedUnavailable as exc:
                _cache["error"] = str(exc)
            _cache["fetched_at"] = datetime.now(timezone.utc).isoformat()
            _cache["refresh_at"] = monotonic() + REFRESH_SECONDS
        fetched_at = _cache["fetched_at"]
        snapshot = _cache.get("snapshot")
        error = _cache.get("error")
    result = {"route": route, "refresh_seconds": REFRESH_SECONDS, "feed_timestamp": None,
              "fetched_at": fetched_at, "alerts": []}
    if snapshot is None:
        return {**result, "status": "unavailable", "message": error}
    stamp, by_route = snapshot
    notices = list(by_route.get(route, {}).values())
    age = (datetime.now(timezone.utc) - stamp).total_seconds()
    if age < -60:
        status, message = "clock_skew", "The MTA timestamp is ahead of the server clock. Notices apply at the displayed feed time."
    elif age > STALE_SECONDS:
        status, message = "stale", "The feed is over 15 minutes old. Notices apply at the displayed feed time."
    elif notices:
        status, message = "available", "Route-specific notices active at the displayed MTA feed time."
    else:
        status, message = "empty", "MTA listed no active route-specific notices at the displayed feed time."
    return {**result, "status": status, "message": message, "feed_timestamp": stamp.isoformat(), "alerts": notices}


@router.get("/api/live/routes/{route}/alerts")
def live_alerts(route: str, response: Response):
    with connection() as conn:
        service.required_route(conn, current_version(conn), route)
    response.headers["Cache-Control"] = "no-store"
    return route_alerts(route)
