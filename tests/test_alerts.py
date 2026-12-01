from datetime import datetime, timedelta, timezone
import unittest
from unittest.mock import patch

from backend import alerts


NOW = datetime(2026, 7, 21, 14, tzinfo=timezone.utc)
TICK = int(NOW.timestamp())


def notice(ident, route="M34+", agency="MTA NYCT", periods=None):
    body = {"informed_entity": [{"agency_id": agency, "route_id": route}],
            "header_text": {"translation": [{"language": "en-html", "text": "<p>HTML</p>"},
                                            {"language": "en", "text": "Street closure"}]},
            "description_text": {"translation": [{"language": "en", "text": "Buses use the next stop."}]},
            "transit_realtime.mercury_alert": {"alert_type": "Detour"}}
    if periods is not None:
        body["active_period"] = periods
    return {"id": ident, "alert": body}


def feed(*entities):
    return {"header": {"timestamp": str(TICK), "incrementality": "FULL_DATASET"},
            "entity": list(entities)}


class AlertsTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(alerts._cache.clear)
        alerts._cache.clear()

    def test_exact_route_agency_and_translation(self):
        item = notice("closure")
        item["alert"]["informed_entity"].append({"agency_id": "MTA NYCT", "route_id": "M34+"})
        stamp, routes = alerts.index_feed(feed(item, notice("other", "M34"), notice("unrelated", agency="MTABC")))
        self.assertEqual(stamp, NOW)
        self.assertEqual(set(routes["M34+"]), {"closure"})
        self.assertEqual(routes["M34+"]["closure"], {"id": "closure", "title": "Street closure",
                          "description": "Buses use the next stop.", "kind": "Detour"})

    def test_active_periods_at_publisher_time(self):
        payload = feed(notice("no-period"), notice("open-end", periods=[{"start": TICK}]),
                       notice("ended", periods=[{"end": TICK}]), notice("future", periods=[{"start": TICK + 1}]),
                       notice("one-active", periods=[{"end": TICK}, {"end": TICK + 1}]),
                       {**notice("removed"), "is_deleted": True})
        self.assertEqual(set(alerts.index_feed(payload)[1]["M34+"]), {"no-period", "open-end", "one-active"})

    def test_invalid_payloads(self):
        for bad in ({"entity": []}, {"header": {"timestamp": 0}, "entity": []},
                    {"header": {"timestamp": TICK, "incrementality": "DIFFERENTIAL"}, "entity": []},
                    {"header": {"timestamp": True}, "entity": []}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                alerts.index_feed(bad)

    @patch("backend.alerts.fetch_feed")
    def test_cache_shared_between_routes_and_freshness_at_read_time(self, fetch):
        fetch.return_value = alerts.index_feed(feed(notice("closure")))
        with patch("backend.alerts.datetime", wraps=datetime) as clock:
            clock.now.return_value = NOW
            self.assertEqual(alerts.route_alerts("M34+")["status"], "available")
            self.assertEqual(alerts.route_alerts("M1")["status"], "empty")
            clock.now.return_value = NOW + timedelta(minutes=16)
            self.assertEqual(alerts.route_alerts("M34+")["status"], "stale")
            clock.now.return_value = NOW - timedelta(minutes=5)
            result = alerts.route_alerts("M34+")
            self.assertEqual(result["status"], "clock_skew")
            self.assertEqual([notice["id"] for notice in result["alerts"]], ["closure"])
            self.assertEqual(result["feed_timestamp"], NOW.isoformat())
        fetch.assert_called_once()

    @patch("backend.alerts.fetch_feed", side_effect=alerts.FeedUnavailable("Feed unavailable."))
    def test_failed_refresh_is_unavailable_and_cached(self, fetch):
        for route in ["M34+", "M15"]:
            result = alerts.route_alerts(route)
            self.assertEqual(result["status"], "unavailable")
            self.assertIsNone(result["feed_timestamp"])
            self.assertEqual(result["alerts"], [])
        fetch.assert_called_once()
