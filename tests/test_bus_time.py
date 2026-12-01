"""Contract checks for route matching, freshness and upstream isolation."""
from datetime import datetime, timedelta, timezone
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from backend import bus_time


NOW = datetime(2026, 7, 21, 14, tzinfo=timezone.utc)
LINE = "MTA NYCT_M34-SBS"


def delivery(*records, **fields):
    return {"Siri": {"ServiceDelivery": {"ResponseTimestamp": NOW.isoformat(),
            "VehicleMonitoringDelivery": [{"VehicleActivity": list(records), **fields}]}}}


def vehicle(seconds_ago=0, **fields):
    return {"RecordedAtTime": (NOW - timedelta(seconds=seconds_ago)).isoformat(),
            "MonitoredVehicleJourney": {"LineRef": LINE, "VehicleRef": "MTA NYCT_1234",
                "VehicleLocation": {"Latitude": 40.75, "Longitude": -73.99},
                "DirectionRef": 0, "DestinationName": ["Javits Center"], **fields}}


class BusTimeTests(unittest.TestCase):
    def setUp(self):
        bus_time.route_cache.cache_clear()

    def test_provider_line_refs(self):
        self.assertEqual(bus_time.line_reference("M34+"), LINE)
        self.assertEqual(bus_time.line_reference("M34A+"), "MTA NYCT_M34A-SBS")
        self.assertEqual(bus_time.line_reference("M15"), "MTA NYCT_M15")

    def test_fresh_positions_exact_line_and_no_duplicate_vehicles(self):
        payload = delivery(vehicle(30), vehicle(), vehicle(5, LineRef="MTA NYCT_M34A-SBS"),
                           vehicle(301, VehicleRef="stale"), vehicle(-600), vehicle(VehicleLocation=None))
        result = bus_time.summarize(payload, LINE, NOW)
        self.assertEqual(result["status"], "available")
        self.assertEqual(result["stale_count"], 1)
        self.assertEqual(result["omitted_count"], 3)
        self.assertEqual([{k:v for k,v in item.items() if k not in {"next_stop", "expected_arrival", "arrival_minutes_from_report", "estimated_passengers", "estimated_capacity", "occupancy"}} for item in result["vehicles"]], [{"vehicle_id": "MTA NYCT_1234", "latitude": 40.75,
            "longitude": -73.99, "recorded_at": NOW.isoformat(), "destination": "Javits Center", "origin": None, "direction_id": "0"}])

    def test_server_clock_behind_uses_publisher_time_for_vehicle_age(self):
        result = bus_time.summarize(delivery(vehicle(30), vehicle(301, VehicleRef="old")),
                                    LINE, NOW - timedelta(hours=5))
        self.assertEqual(result["status"], "clock_skew")
        self.assertEqual(len(result["vehicles"]), 1)
        self.assertEqual(result["stale_count"], 1)

    def test_empty_expired_and_unusable_deliveries(self):
        self.assertEqual(bus_time.summarize(delivery(), LINE, NOW)["status"], "empty")
        for payload in (delivery(vehicle(360)), delivery(vehicle(), ValidUntil=NOW.isoformat())):
            self.assertEqual(bus_time.summarize(payload, LINE, NOW)["status"], "stale")
            self.assertEqual(bus_time.summarize(payload, LINE, NOW)["vehicles"], [])
        result = bus_time.summarize(delivery(vehicle(VehicleLocation={"Latitude": 0, "Longitude": 0})), LINE, NOW)
        self.assertEqual(result["status"], "unavailable")
        with self.assertRaises(bus_time.FeedUnavailable):
            bus_time.summarize(delivery(ErrorCondition={"Description": "unknown line"}), LINE, NOW)
        with self.assertRaises(bus_time.FeedUnavailable):
            bus_time.summarize({}, LINE, NOW)

    @patch("backend.bus_time.request_delivery")
    def test_missing_key_never_fetches(self, fetch):
        with patch.dict("os.environ", {"MTA_BUS_TIME_API_KEY": ""}):
            self.assertEqual(bus_time.positions("M34+")["status"], "not_configured")
        fetch.assert_not_called()

    @patch.dict("os.environ", {"MTA_BUS_TIME_API_KEY": "sample-test-value"})
    @patch("backend.bus_time.HTTPSConnection")
    def test_auth_failure_is_redacted_and_cached(self, client):
        upstream = client.return_value
        upstream.getresponse.return_value.status = 401
        for _ in range(2):
            result = bus_time.positions("M34+")
            self.assertEqual(result["status"], "unavailable")
            self.assertNotIn("sample-test-value", str(result))
            self.assertEqual(result["vehicles"], [])
        upstream.request.assert_called_once()
        _, path = upstream.request.call_args.args
        self.assertEqual(parse_qs(urlsplit(path).query)["LineRef"], [LINE])
        upstream.close.assert_called_once()

    @patch.dict("os.environ", {"MTA_BUS_TIME_API_KEY": "sample-test-value"})
    @patch("backend.bus_time.request_delivery")
    def test_feed_freshness_is_rechecked_within_cache_window(self, fetch):
        # A still-cached body can expire before the next upstream request.
        fetch.return_value = delivery(vehicle(299))
        with patch("backend.bus_time.datetime", wraps=datetime) as clock:
            clock.now.return_value = NOW
            self.assertEqual(bus_time.positions("M34+")["status"], "available")
            clock.now.return_value = NOW + timedelta(seconds=2)
            self.assertEqual(bus_time.positions("M34+")["status"], "stale")
        fetch.assert_called_once()

    @patch.dict("os.environ", {"MTA_BUS_TIME_API_KEY": "sample-test-value"})
    @patch("backend.bus_time.request_delivery")
    def test_select_bus_alias_recovers_explicit_unknown_route(self, fetch):
        alternate = "MTA NYCT_M34+"
        accepted = delivery(vehicle(LineRef=alternate), vehicle(LineRef="MTA NYCT_M34A+"))
        fetch.side_effect = [delivery(ErrorCondition={"Description": f"No such route: {LINE}."}), accepted, accepted]
        with (patch("backend.bus_time.datetime", wraps=datetime) as clock,
              patch("backend.bus_time.monotonic", return_value=0) as monotonic):
            clock.now.return_value = NOW
            result = bus_time.positions("M34+")
            self.assertEqual(result["status"], "available")
            self.assertEqual(result["line_ref"], alternate)
            self.assertEqual(len(result["vehicles"]), 1)
            monotonic.return_value = 31
            self.assertEqual(bus_time.positions("M34+")["line_ref"], alternate)
        self.assertEqual([call.args[0] for call in fetch.call_args_list], [LINE, alternate, alternate])
