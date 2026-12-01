"""Run bounded publisher jobs independently of the API web service."""
import argparse
from datetime import datetime, timedelta
import os
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from backend import forecast_provider, live_history, pilot_forecasts, pilot_source, service
from backend.db import connection, current_version


RIDERSHIP_SCHEMA = """
CREATE TABLE IF NOT EXISTS rr_published_daily (
    route text NOT NULL,
    service_date date NOT NULL,
    boardings double precision NOT NULL CHECK (boardings >= 0),
    checked_at timestamptz NOT NULL DEFAULT now(),
    receipt jsonb NOT NULL,
    PRIMARY KEY (route, service_date)
);
"""


def route_list():
    routes = sorted({route.strip() for route in os.getenv('ROUTER_JOB_ROUTES', 'M34+,M34A+,M102').split(',') if route.strip()})
    if not 1 <= len(routes) <= 5:
        raise ValueError('Choose between one and five pilot routes.')
    return routes


def record_live(routes):
    if not os.getenv('MTA_BUS_TIME_API_KEY', '').strip():
        raise RuntimeError('The scheduled live job requires MTA_BUS_TIME_API_KEY.')
    with connection() as conn:
        conn.execute(live_history.SCHEMA)
    for route in routes:
        report = live_history.positions(route)
        with connection() as conn:
            conn.execute(
                """INSERT INTO rr_live_samples(route,source_time,status,payload)
                   VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
                (route,report['feed_timestamp'],report['status'],Jsonb(report)),
            )
        print(f'{route}: {report["status"]}; {len(report.get("vehicles", []))} vehicle reports.')


def record_ridership(routes):
    today = datetime.now(ZoneInfo('America/New_York')).date()
    cutoff = today - timedelta(days=15)
    dates = [cutoff - timedelta(days=offset) for offset in range(6, -1, -1)]
    failures = 0
    with connection() as conn:
        conn.execute(RIDERSHIP_SCHEMA)
        conn.execute(pilot_forecasts.SCHEMA)
    for route in routes:
        try:
            totals, receipt = pilot_source.capture(route, dates)
            with connection() as conn:
                for day, boardings in totals.items():
                    conn.execute(
                        """INSERT INTO rr_published_daily(route,service_date,boardings,receipt)
                           VALUES (%s,%s,%s,%s) ON CONFLICT (route,service_date) DO UPDATE
                           SET boardings=EXCLUDED.boardings, receipt=EXCLUDED.receipt, checked_at=now()""",
                        (route,day,boardings,Jsonb(receipt)),
                    )
            print(f'{route}: {len(totals)} of {len(dates)} released daily totals saved.')
        except (OSError, ValueError, KeyError, ArithmeticError):
            print(f'{route}: publisher totals could not be collected or validated.')
            failures += 1

        with connection() as conn:
            pending = conn.execute(
                """SELECT f.target_date FROM rr_pilot_forecasts f
                   WHERE f.route=%s AND f.target_date BETWEEN %s AND %s
                   AND NOT EXISTS (SELECT 1 FROM rr_pilot_forecast_scores s
                     WHERE s.route=f.route AND s.target_date=f.target_date)
                   ORDER BY f.target_date DESC LIMIT 4""",
                (route, cutoff - timedelta(days=45), cutoff),
            ).fetchall()
        for row in pending:
            day = row['target_date']
            try:
                pilot_forecasts.score_forecast(pilot_forecasts.Target(route=route,target_date=day))
                print(f'{route} {day}: outcome scored.')
            except HTTPException as exc:
                print(f'{route} {day}: scoring returned HTTP {exc.status_code}.')
                failures += exc.status_code >= 500

        if forecast_provider.MODEL_ID == forecast_provider.REFERENCE_ID:
            print(f'{route}: fitted artifact missing; forecast registration skipped.')
            failures += 1
            continue
        tomorrow = today + timedelta(days=1)
        with connection() as conn:
            exists = conn.execute(
                'SELECT 1 FROM rr_pilot_forecasts WHERE route=%s AND target_date=%s',
                (route,tomorrow),
            ).fetchone()
        if not exists:
            try:
                pilot_forecasts.register_forecast(
                    pilot_forecasts.Target(route=route,target_date=tomorrow), 'scheduled-collector',
                )
                print(f'{route} {tomorrow}: forecast registered.')
            except HTTPException as exc:
                print(f'{route} {tomorrow}: registration returned HTTP {exc.status_code} ({exc.detail}).')
                failures += exc.status_code >= 500
    if failures:
        raise SystemExit('One or more scheduled operations failed; successful records were retained.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('job', choices=('live', 'ridership'))
    args = parser.parse_args()
    if not os.getenv('DATABASE_URL', '').strip():
        raise RuntimeError('Set DATABASE_URL to an initialized hosted PostgreSQL database.')
    with connection() as conn:
        version = current_version(conn)
        routes = route_list()
        for route in routes:
            service.required_route(conn, version, route)
    (record_live if args.job == 'live' else record_ridership)(routes)


if __name__ == '__main__':
    main()
