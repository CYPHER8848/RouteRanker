"""Stored, versioned retrospective evaluation; never calculate outcomes inside replay."""
import hashlib
import json
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from psycopg.types.json import Jsonb

from backend import forecast_provider, service
from backend.db import connection

router = APIRouter()


def import_evaluation(conn, root, version):
    root = Path(root)
    index_path = root / 'data/processed/new_york/evaluation_evidence/index.json'
    if not index_path.exists():
        return  # Older collections remain usable with an explicit unavailable state.
    index = json.loads(index_path.read_text())
    path = (root / index['path']).resolve()
    if not path.is_relative_to((root / 'data/processed/new_york/evaluation_evidence').resolve()):
        raise ValueError('Evaluation index escapes its evidence directory')
    body = path.read_bytes()
    if hashlib.sha256(body).hexdigest() != index['sha256']:
        raise ValueError('Evaluation evidence fingerprint mismatch')
    report = json.loads(body)
    if report['model_version'] != index['model_version'] or report['model_version'] != forecast_provider.MODEL_ID:
        raise ValueError('Evaluation model identity mismatch')
    for name, expected in report['sources'].items():
        source = (root / name).resolve()
        if not source.is_relative_to(root.resolve()) or hashlib.sha256(source.read_bytes()).hexdigest() != expected:
            raise ValueError('Evaluation source fingerprint mismatch')
    conn.execute('''INSERT INTO rr_evaluation_evidence(id,data_version,model_version,payload)
        VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING''',
        (index['sha256'], version, report['model_version'], Jsonb(report)))


def report_for(conn, ctx):
    if ctx['mode'] == 'replay':
        return None
    row = conn.execute('''SELECT * FROM rr_evaluation_evidence WHERE data_version=%s AND model_version=%s
        ORDER BY created_at DESC,id LIMIT 1''', (ctx['data_version'], forecast_provider.MODEL_ID)).fetchone()
    if row:
        digest = hashlib.sha256(json.dumps(row['payload'], sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()
        if digest != row['id']:
            raise HTTPException(409, 'Evaluation evidence integrity check failed')
    return row


@router.get('/api/evaluation')
def evaluation(mode: Literal['historical', 'replay'] = 'historical', session_id: str | None = None,
               download: bool = False):
    with connection() as conn:
        ctx = service.context(conn, mode, session_id)
        row = report_for(conn, ctx)
        if not row:
            return {'status': 'unavailable', 'reason': 'Retrospective evaluation is withheld inside replay'
                    if ctx['mode'] == 'replay' else 'No verified evaluation evidence imported for this model/data version',
                    'context': ctx}
        report = row['payload']
        response = {'status': 'available', 'evidence_id': row['id'], 'model_version': row['model_version'],
                    'report': report, 'context': ctx}
        if download:
            return JSONResponse(content=service.json_value(response), headers={
                'Content-Disposition': f'attachment; filename="evaluation-{row["id"][:12]}.json"'})
        return response


@router.get('/api/data/capabilities')
def capabilities(mode: Literal['historical', 'replay'] = 'historical', session_id: str | None = None):
    with connection() as conn:
        ctx = service.context(conn, mode, session_id)
        return {'items': [
            {'capability': 'Daily demand forecasting', 'status': 'experimental',
             'evidence': 'Frozen daily regressors and seasonal baselines, chronological evaluation and delayed-history replay.'},
            {'capability': 'Hourly demand analysis', 'status': 'implemented',
             'evidence': 'Observed July–September 2026 route-hour boarding profiles; not an hourly forecast.'},
            {'capability': 'Route grouping', 'status': 'exploratory',
             'evidence': 'Profile-based groups with scaling and period sensitivity; not route quality labels.'},
            {'capability': 'Service comparisons and scenarios', 'status': 'conditional',
             'evidence': 'Matched scheduled supply and explicit frequency/demand assumptions; no causal benefit estimate.'},
            {'capability': 'Network audit', 'status': 'implemented',
             'evidence': 'Demand, directional pattern schedules and pair-specific stop overlap with review thresholds.'},
            {'capability': 'Crowding classification', 'status': 'data_unavailable',
             'evidence': 'No observed vehicle/segment occupancy, alightings or capacity labels.'},
            {'capability': 'Actual reliability and executable operations', 'status': 'data_unavailable',
             'evidence': 'No completed-trip timing, fleet/crew constraints or operational intervention outcomes.'},
        ], 'scope': {'agency_key': 'mta_manhattan', 'network': '41-route Manhattan study cohort',
                    'timezone': 'America/New_York', 'demand_unit': 'published boarding estimates, not unique people',
                    'runtime_mode': ctx['mode'], 'operational_acceptance': 'not_accepted'}, 'context': ctx}
