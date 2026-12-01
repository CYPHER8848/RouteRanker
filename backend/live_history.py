"""Persistent route feed sampling and history summaries."""
import logging
import os
from threading import Event, Thread
from fastapi import APIRouter, Query
from psycopg.types.json import Jsonb
from backend.db import connection, current_version
from backend import service
from backend.bus_time import positions

router = APIRouter()
stop = Event()
SCHEMA = """
CREATE TABLE IF NOT EXISTS rr_live_samples(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 route text NOT NULL, collected_at timestamptz NOT NULL DEFAULT now(),
 source_time timestamptz, status text NOT NULL, payload jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS rr_live_samples_lookup ON rr_live_samples(route,collected_at);
CREATE UNIQUE INDEX IF NOT EXISTS rr_live_samples_unique ON rr_live_samples(route,source_time) WHERE source_time IS NOT NULL;
"""

def collect():
    # Hold the session lock for the lifetime of this worker. All writes use
    # separate short transactions so even an upstream outage releases promptly.
    with connection() as lock:
        lock.autocommit = True
        leader = lock.execute("SELECT pg_try_advisory_lock(hashtext('rr_live_collector_v1')) AS leader").fetchone()
        if leader['leader']:
            collect_as_leader()


def collect_as_leader():
    while not stop.is_set():
        try:
            with connection() as conn:
                routes = conn.execute("SELECT route FROM rr_routes WHERE data_version=%s ORDER BY route", (current_version(conn),)).fetchall()
            for row in routes:
                if stop.is_set():
                    return
                feed = positions(row["route"])
                with connection() as conn:
                    conn.execute("INSERT INTO rr_live_samples(route,source_time,status,payload) VALUES(%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                                 (row["route"], feed["feed_timestamp"], feed["status"], Jsonb(feed)))
                if stop.wait(2):
                    return
        except Exception:
            logging.getLogger(__name__).warning("Live history collection cycle failed. Retrying next cycle.")
        stop.wait(300)

def start():
    with connection() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext('rr_live_schema_v1'))")
        conn.execute(SCHEMA)
    if os.environ.get("ROUTER_LIVE_COLLECTOR", "1") != "1" or not os.environ.get("MTA_BUS_TIME_API_KEY", "").strip():
        return
    stop.clear()
    Thread(target=collect, daemon=True, name="live-history").start()

@router.get("/api/live/routes/{route}/history")
def history(route: str, hours: int = Query(24, ge=1, le=168)):
    with connection() as conn:
        service.required_route(conn, current_version(conn), route)
        rows = conn.execute("""
          SELECT collected_at,source_time,status,payload FROM rr_live_samples
          WHERE route=%s AND collected_at>=now()-(%s * interval '1 hour')
          ORDER BY collected_at
        """, (route,hours)).fetchall()
    items = []
    for row in rows:
        vehicles = row["payload"].get("vehicles", [])
        valid = row["status"] in ("available","clock_skew","empty")
        loads = [v["estimated_passengers"] for v in vehicles if v.get("estimated_passengers") is not None]
        items.append(dict(collected_at=row["collected_at"],source_time=row["source_time"],status=row["status"],
                          buses=len(vehicles) if valid else None,load_reporting_buses=len(loads),
                          mean_passengers=sum(loads)/len(loads) if valid and loads else None))
    return dict(route=route,hours=hours,items=items,samples=len(items),
                usable_samples=sum(x["buses"] is not None for x in items),
                policy="Samples retained in PostgreSQL. Collection cycles through all study routes, waits two seconds between routes and five minutes between cycles. Source timestamps are deduplicated. Missing reports remain gaps.")


@router.get("/api/live/routes/{route}/latest-loads")
def latest_loads(route: str, destination: str | None = Query(None, max_length=256)):
    """Return a dated sample with paired readings for the requested destination."""
    with connection() as conn:
        service.required_route(conn, current_version(conn), route)
        row = conn.execute("""
            SELECT source_time, collected_at, selected.vehicles
            FROM rr_live_samples
            CROSS JOIN LATERAL (
                SELECT jsonb_agg(bus) AS vehicles,
                       bool_or(jsonb_typeof(bus->'estimated_passengers')='number'
                           AND jsonb_typeof(bus->'estimated_capacity')='number'
                           AND (bus->>'estimated_capacity')::numeric > 0) AS has_load
                FROM jsonb_array_elements(payload->'vehicles') AS report(bus)
                WHERE %s::text IS NULL OR %s = COALESCE('destination:' || NULLIF(
                    lower(btrim(regexp_replace(bus->>'destination', '[[:space:]]+', ' ', 'g'))), ''
                ), 'unreported')
            ) AS selected
            WHERE route=%s AND collected_at >= now()-interval '7 days'
              AND status IN ('available', 'clock_skew') AND source_time IS NOT NULL
              AND selected.has_load
            ORDER BY collected_at DESC, id DESC LIMIT 1
        """, (destination, destination, route)).fetchone()
    return {"sample": row, "lookback_days": 7}
