"""Verify a fresh PostgreSQL import and packaged API in an isolated temporary schema."""
import json
import os
from pathlib import Path
import sys
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import psycopg
from psycopg import sql
from fastapi.testclient import TestClient
from backend.db import connection, database_url
from backend.import_data import import_bundle
from backend.main import app


def main():
    output = ROOT / 'reports/specification_acceptance'
    output.mkdir(exist_ok=True)
    schema = 'rr_verify_' + uuid4().hex
    previous = os.environ.get('ROUTER_DB_SCHEMA')
    result = {'schema': schema, 'python': sys.version, 'executable': sys.executable, 'passed': False}
    with psycopg.connect(database_url(), connect_timeout=5) as conn:
        conn.execute(sql.SQL('CREATE SCHEMA {}').format(sql.Identifier(schema)))
    try:
        os.environ['ROUTER_DB_SCHEMA'] = schema
        imported = import_bundle(ROOT)
        with connection() as conn:
            counts = {table: conn.execute(sql.SQL('SELECT count(*) AS n FROM {}').format(sql.Identifier(table))).fetchone()['n']
                      for table in ['rr_routes','rr_daily','rr_hourly','rr_audit_patterns','rr_evaluation_evidence']}
        assert counts['rr_routes'] == 41 and counts['rr_daily'] == 26158 and counts['rr_hourly'] == 90528
        assert counts['rr_audit_patterns'] == 36181 and counts['rr_evaluation_evidence'] == 1
        with TestClient(app) as client:
            home = client.get('/')
            assert home.status_code == 200 and 'RouteRanker' in home.text
            evidence = client.get('/api/evaluation').json()
            assert evidence['status'] == 'available'
            session = client.post('/api/replays', json={
                'start_date':'2026-06-01','end_date':'2026-06-02','speed_seconds':5}).json()
            request = {'route':'M34+','target_date':'2026-06-01','session_id':session['id']}
            forecast = client.post('/api/forecasts', json=request).json()
            assert forecast['actual'] is None and forecast['prediction'] is not None
            repeated = import_bundle(ROOT)
            assert repeated['already_imported']
            retained = client.post('/api/forecasts', json=request).json()
            assert retained['id'] == forecast['id'] and retained['prediction'] == forecast['prediction']
            assert client.get('/api/evaluation',params={'session_id':session['id']}).json()['status']=='unavailable'
        result.update(passed=True, data_version=imported['data_version'], table_rows=counts,
            packaged_frontend=True, reimport_preserves_saved_forecast=True, evaluation_replay_withheld=True,
            boundary='Fresh schema and installed dependency isolation on this machine; not independent-machine or Docker verification')
    finally:
        if previous is None:
            os.environ.pop('ROUTER_DB_SCHEMA', None)
        else:
            os.environ['ROUTER_DB_SCHEMA'] = previous
        # This exact schema was generated and created by this invocation.
        with psycopg.connect(database_url(), connect_timeout=5) as conn:
            conn.execute(sql.SQL('DROP SCHEMA {} CASCADE').format(sql.Identifier(schema)))
        (output / 'fresh_import.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result,indent=2))


if __name__ == '__main__':
    main()
