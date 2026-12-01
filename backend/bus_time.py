"""Read current route-specific vehicle positions from MTA Bus Time SIRI v2."""
from datetime import datetime, timezone
from functools import lru_cache
from http.client import HTTPException as HTTPProtocolError, HTTPSConnection
import json
import math
import os
from threading import Lock
from time import monotonic
from urllib.parse import urlencode

from fastapi import APIRouter, Response

from backend import service
from backend.db import connection, current_version

router = APIRouter()
HOST = "bustime-classic.mta.info"
REFRESH_SECONDS = 10
STALE_SECONDS = 300
MAX_RESPONSE_BYTES = 2_000_000


def line_reference(route):
    # The study crosswalk maps public M34+ to the Bus Time short name M34-SBS.
    short_name = route[:-1] + "-SBS" if route.endswith("+") else route
    return "MTA NYCT_" + short_name


class FeedUnavailable(Exception):
    """Only application-authored, credential-free messages may reach the caller."""


def request_delivery(line_ref, key):
    query = urlencode({"key": key, "version": "2", "LineRef": line_ref,
                       "VehicleMonitoringDetailLevel": "normal"})
    # This client never follows redirects or logs URLs carrying the key.
    connection = HTTPSConnection(HOST, timeout=6)
    try:
        connection.request("GET", "/api/siri/vehicle-monitoring.json?" + query,
                           headers={"Accept": "application/json"})
        response = connection.getresponse()
        if response.status in (401, 403):
            raise FeedUnavailable("MTA Bus Time rejected the server's API key.")
        if response.status == 429:
            raise FeedUnavailable("MTA Bus Time has temporarily limited requests.")
        if response.status != 200:
            raise FeedUnavailable("MTA Bus Time could not return this route's vehicle feed.")
        body = response.read(MAX_RESPONSE_BYTES + 1)
        if len(body) > MAX_RESPONSE_BYTES:
            raise FeedUnavailable("The vehicle feed exceeded the response size limit.")
        return json.loads(body)
    except (OSError, HTTPProtocolError, ValueError):
        raise FeedUnavailable("MTA Bus Time did not return a readable vehicle feed.") from None
    finally:
        connection.close()


def timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
        return parsed.astimezone(timezone.utc) if parsed.tzinfo is not None else None
    except (ValueError, OverflowError):
        return None


def coordinate(value, limit):
    if isinstance(value, bool):
        return None
    try:
        result = float(value)
        return result if math.isfinite(result) and abs(result) <= limit else None
    except (ValueError, TypeError, OverflowError):
        return None


def destination_name(value):
    if isinstance(value, list):
        value = next(iter(value), None)
    if isinstance(value, dict):
        value = value.get("value")
    return value if isinstance(value, str) and value.strip() else None


def age_seconds(stamp, now):
    return (now - stamp).total_seconds()


def summarize(payload, line_ref, now):
    """Interpret publisher timestamps at read time, even for locally cached responses."""
    siri = payload.get("Siri") if isinstance(payload, dict) else None
    service_delivery = siri.get("ServiceDelivery") if isinstance(siri, dict) else None
    deliveries = service_delivery.get("VehicleMonitoringDelivery") if isinstance(service_delivery, dict) else None
    if not isinstance(deliveries, list) or len(deliveries) != 1 or not isinstance(deliveries[0], dict):
        raise FeedUnavailable("The vehicle feed was missing its monitoring delivery.")
    delivery = deliveries[0]
    for part in (service_delivery, delivery):
        if "ErrorCondition" in part or str(part.get("Status")).lower() == "false":
            raise FeedUnavailable("MTA Bus Time reported an error for this route.")
    stamp = timestamp(delivery.get("ResponseTimestamp") or service_delivery.get("ResponseTimestamp"))
    valid_until = timestamp(delivery.get("ValidUntil"))
    if stamp is None:
        raise FeedUnavailable("The vehicle feed has no usable update time.")
    clock_skew = age_seconds(stamp, now) < -30
    observation_clock = stamp if clock_skew else now
    records = delivery.get("VehicleActivity", [])
    if not isinstance(records, list):
        raise FeedUnavailable("The vehicle feed did not include a readable activity list.")
    feed_expired = age_seconds(stamp, now) > STALE_SECONDS or (valid_until is not None and valid_until <= now)
    vehicles = {}
    stale = omitted = 0
    for record in records:
        journey = record.get("MonitoredVehicleJourney") if isinstance(record, dict) else None
        if not isinstance(journey, dict) or journey.get("LineRef") != line_ref:
            omitted += 1
            continue
        location = journey.get("VehicleLocation")
        location = location if isinstance(location, dict) else {}
        latitude = coordinate(location.get("Latitude"), 90)
        longitude = coordinate(location.get("Longitude"), 180)
        recorded = timestamp(record.get("RecordedAtTime"))
        vehicle_id = journey.get("VehicleRef")
        if (latitude is None or longitude is None or (latitude, longitude) == (0, 0)
                or not isinstance(vehicle_id, str) or not vehicle_id.strip()
                or recorded is None or age_seconds(recorded, observation_clock) < -30):
            omitted += 1
            continue
        expires = timestamp(record.get("ValidUntilTime"))
        if feed_expired or age_seconds(recorded, observation_clock) > STALE_SECONDS or (expires is not None and expires <= observation_clock):
            stale += 1
            continue
        recorded_at = recorded.isoformat()
        if vehicle_id in vehicles and vehicles[vehicle_id]["recorded_at"] >= recorded_at:
            continue
        direction = journey.get("DirectionRef")
        call = journey.get("MonitoredCall")
        call = call if isinstance(call, dict) else {}
        extensions = call.get("Extensions")
        extensions = extensions if isinstance(extensions, dict) else {}
        capacities = extensions.get("Capacities")
        capacities = capacities if isinstance(capacities, dict) else {}
        passenger_count = coordinate(capacities.get("EstimatedPassengerCount"), 1000)
        capacity = coordinate(capacities.get("EstimatedPassengerCapacity"), 1000)
        expected = timestamp(call.get("ExpectedArrivalTime"))
        framed_trip = journey.get("FramedVehicleJourneyRef")
        framed_trip = framed_trip if isinstance(framed_trip, dict) else {}
        details = {
            **({"trip_ref": destination_name(framed_trip.get("DatedVehicleJourneyRef") or journey.get("VehicleJourneyRef"))}
               if framed_trip.get("DatedVehicleJourneyRef") or journey.get("VehicleJourneyRef") else {}),
            **({"stop_ref": destination_name(call.get("StopPointRef"))} if call.get("StopPointRef") else {}),
            "next_stop": destination_name(call.get("StopPointName")),
            "expected_arrival": expected.isoformat() if expected else None,
            "arrival_minutes_from_report": max(0, (expected - stamp).total_seconds() / 60) if expected else None,
            "estimated_passengers": passenger_count if passenger_count is not None and passenger_count >= 0 else None,
            "estimated_capacity": capacity if capacity is not None and capacity > 0 else None,
            "occupancy": destination_name(journey.get("Occupancy")),
        }
        vehicles[vehicle_id] = {
            **details, "vehicle_id": vehicle_id, "latitude": latitude, "longitude": longitude,
            "recorded_at": recorded_at, "destination": destination_name(journey.get("DestinationName")),
            "origin": destination_name(journey.get("OriginName")),
            "direction_id": str(direction) if direction is not None else None,
        }
    if feed_expired or (stale and not vehicles):
        status, message = "stale", "The latest usable report has expired."
    elif vehicles:
        status, message = "available", "Current reported vehicle positions."
    elif omitted:
        status, message = "unavailable", "No usable route-matched vehicle positions in this response."
    else:
        status, message = "empty", "MTA Bus Time returned no vehicles for this route."
    if clock_skew and vehicles:
        status = "clock_skew"
        message = "Server clock differs from MTA. Positions are fresh relative to the displayed MTA report time."
    return {"status": status, "message": message, "vehicles": list(vehicles.values()),
            "stale_count": stale, "omitted_count": omitted, "feed_timestamp": stamp.isoformat()}


@lru_cache(maxsize=64)
def route_cache(line_ref):
    # The endpoint admits only the 41 imported study routes; concurrent clients
    # viewing the same line share a single upstream refresh within this worker.
    return Lock(), {}


def unknown_route(payload, line_ref):
    """Recognize the publisher's explicit unknown-ID error before retrying an alias."""
    try:
        deliveries = payload["Siri"]["ServiceDelivery"]["VehicleMonitoringDelivery"]
        description = deliveries[0]["ErrorCondition"]["Description"]
    except (KeyError, IndexError, TypeError):
        return False
    return description == f"No such route: {line_ref}."


def positions(route):
    line_ref = line_reference(route)
    result = {"route": route, "line_ref": line_ref, "refresh_seconds": REFRESH_SECONDS,
              "stale_after_seconds": STALE_SECONDS, "feed_timestamp": None, "fetched_at": None,
              "vehicles": [], "stale_count": 0, "omitted_count": 0}
    key = os.environ.get("MTA_BUS_TIME_API_KEY", "").strip()
    if not key:
        return {**result, "status": "not_configured", "message": "MTA Bus Time access requires a server API key."}
    lock, cache = route_cache(line_ref)
    with lock:
        if monotonic() >= cache.get("next_refresh", 0):
            requested_ref = cache.get("line_ref", line_ref)
            cache.clear()
            cache["line_ref"] = requested_ref
            try:
                payload = request_delivery(requested_ref, key)
                if route.endswith("+") and unknown_route(payload, requested_ref):
                    alternate_ref = f"MTA NYCT_{route}" if requested_ref == line_ref else line_ref
                    alternate = request_delivery(alternate_ref, key)
                    if not unknown_route(alternate, alternate_ref):
                        payload = alternate
                        cache["line_ref"] = alternate_ref
                cache["payload"] = payload
            except FeedUnavailable as error:
                cache["error"] = str(error)
            cache["fetched_at"] = datetime.now(timezone.utc).isoformat()
            cache["next_refresh"] = monotonic() + REFRESH_SECONDS
        payload = cache.get("payload")
        result["line_ref"] = cache["line_ref"]
        result["fetched_at"] = cache["fetched_at"]
        if "error" in cache:
            return {**result, "status": "unavailable", "message": cache["error"]}
    try:
        return {**result, **summarize(payload, result["line_ref"], datetime.now(timezone.utc))}
    except FeedUnavailable as error:
        return {**result, "status": "unavailable", "message": str(error)}


@router.get("/api/live/routes/{route}/vehicles")
def live_vehicles(route: str, response: Response):
    with connection() as conn:
        service.required_route(conn, current_version(conn), route)
    response.headers["Cache-Control"] = "no-store"
    return positions(route)
