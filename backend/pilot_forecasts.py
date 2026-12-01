"""Issue daily forecasts before service and score subsequently imported outcomes."""
from datetime import datetime,timedelta,timezone,date
import json
from zoneinfo import ZoneInfo

from fastapi import APIRouter,HTTPException,Request
from pydantic import BaseModel,ConfigDict,Field
from psycopg.types.json import Jsonb

from backend import forecast_provider,service,pilot_source
from backend.db import connection,current_version
from backend.pilot_access import require_role

router=APIRouter()
SCHEMA="""
CREATE TABLE IF NOT EXISTS rr_pilot_forecasts(
 route text NOT NULL,target_date date NOT NULL,issued_at timestamptz NOT NULL,
 data_version text NOT NULL REFERENCES rr_dataset_versions(id),
 model_version text NOT NULL,actor text NOT NULL,payload jsonb NOT NULL,
 PRIMARY KEY(route,target_date)
);
CREATE TABLE IF NOT EXISTS rr_pilot_forecast_scores(
 route text NOT NULL,target_date date NOT NULL,
 receipt_sha256 text NOT NULL, receipt jsonb NOT NULL,
 scored_at timestamptz NOT NULL DEFAULT now(),actual double precision NOT NULL,
 model_error double precision NOT NULL,baseline_error double precision NOT NULL,
 PRIMARY KEY(route,target_date,receipt_sha256),
 FOREIGN KEY(route,target_date) REFERENCES rr_pilot_forecasts(route,target_date)
);
"""

class Target(BaseModel):
    model_config=ConfigDict(extra='forbid')
    route: str=Field(min_length=1,max_length=32)
    target_date: date


@router.post('/api/pilot/forecasts',status_code=201)
def register(target: Target,request: Request):
    require_role(request,'planner')
    return register_forecast(target, request.state.actor)


def register_forecast(target: Target, actor: str):
    if forecast_provider.MODEL_ID==forecast_provider.REFERENCE_ID:
        raise HTTPException(409,'A fitted challenger is required to register a matched model and baseline.')
    now=datetime.now(timezone.utc)
    today=now.astimezone(ZoneInfo('America/New_York')).date()
    if not today < target.target_date <= today+timedelta(days=7):
        raise HTTPException(422,'Choose a future New York date within the next seven days.')
    cutoff=min(today-timedelta(days=15),target.target_date-timedelta(days=15))
    with connection() as conn:
        version=current_version(conn)
        service.required_route(conn,version,target.route)
        released_dates=[target.target_date-timedelta(days=lag) for lag in (21,28,35,42)
                        if target.target_date-timedelta(days=lag)<=cutoff]
        try:
            observations,receipt=pilot_source.capture(target.route,released_dates)
        except (OSError,ValueError,KeyError,ArithmeticError):
            raise HTTPException(503,'Publisher evidence could not be collected or validated.') from None
        result=forecast_provider.predict(conn,version,target.route,target.target_date,cutoff,
                                         released_observations=observations)
        baseline=forecast_provider.predict(conn,version,target.route,target.target_date,cutoff,
                                           forecast_provider.REFERENCE_ID,released_observations=observations)
        if result['prediction'] is None or baseline['prediction'] is None:
            raise HTTPException(409,'Insufficient released same-weekday observations for a matched forecast and baseline. Check the publisher?s date coverage.')
        if result['status']!='prediction':
            raise HTTPException(409,'The registered candidate is unavailable for this target.')
        payload=service.json_value({'prediction':result['prediction'],'baseline':baseline['prediction'],
            'source_receipt':receipt,'available_through':cutoff,'input_dates':result['inputs'],'feature_values':result.get('feature_values'),
            'pipeline_sha256':result.get('pipeline_sha256'),'status':'pending_outcome',
            'release_policy':'14 complete intervening days at issue time'})
        now=datetime.now(timezone.utc)
        if now.astimezone(ZoneInfo('America/New_York')).date()>=target.target_date:
            raise HTTPException(409,'Target service day began during capture.')
        saved=conn.execute("""INSERT INTO rr_pilot_forecasts(route,target_date,issued_at,data_version,model_version,actor,payload)
         VALUES(%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING *""",
         (target.route,target.target_date,now,version,forecast_provider.MODEL_ID,actor,Jsonb(payload))).fetchone()
        if not saved:
            raise HTTPException(409,'A forecast already exists for this route and date.')
        return saved


@router.get('/api/pilot/recent-boardings')
def recent_boardings(route: str):
    today = datetime.now(ZoneInfo('America/New_York')).date()
    dates = [today - timedelta(days=offset) for offset in range(7, 0, -1)]
    with connection() as conn:
        service.required_route(conn, current_version(conn), route)
    try:
        observations, receipt = pilot_source.capture(route, dates)
    except (OSError, ValueError, KeyError, ArithmeticError):
        raise HTTPException(503, 'Recent boarding totals could not be checked with MTA.') from None
    reference_dates = [today - timedelta(days=offset) for offset in range(21, 14, -1)]
    reference = {}
    reference_receipt = None
    if len(observations) < len(dates):
        try:
            reference, reference_receipt = pilot_source.capture(route, reference_dates)
        except (OSError, ValueError, KeyError, ArithmeticError):
            pass

    def daily_rows(days, totals, source):
        by_date = {day.isoformat(): {} for day in days}
        for item in json.loads(source['publisher_rows']):
            stamp = datetime.fromisoformat(item['transit_timestamp'])
            by_date[stamp.date().isoformat()][stamp.hour] = float(item['rides'])
        return [
            {'date': day, 'boardings': totals.get(day.isoformat()),
             'hours': [by_date[day.isoformat()].get(hour) for hour in range(24)]}
            for day in days
        ]

    return {
        'route': route,
        'tomorrow': today + timedelta(days=1),
        'checked_at': receipt['capture_time'],
        'reference_items': daily_rows(reference_dates, reference, reference_receipt)
                           if reference_receipt else [],
        'items': daily_rows(dates, observations, receipt),
    }


@router.get('/api/pilot/forecasts')
def registered(request: Request, route: str, all_routes: bool = False):
    with connection() as conn:
        service.required_route(conn,current_version(conn),route)
        items = conn.execute("""
        SELECT f.*,s.actual,s.model_error,s.baseline_error,s.receipt_sha256 AS outcome_sha256
        FROM rr_pilot_forecasts f LEFT JOIN LATERAL
         (SELECT * FROM rr_pilot_forecast_scores WHERE route=f.route AND target_date=f.target_date
          ORDER BY scored_at ASC LIMIT 1) s ON true
        WHERE (%s OR f.route=%s) ORDER BY f.target_date DESC,f.route LIMIT 100
        """,(all_routes,route)).fetchall()
        if request.state.actor == 'public-viewer':
            for row in items:
                row.pop('actor',None)
                row['payload'].pop('source_receipt',None)
                row['payload'].pop('feature_values',None)
        return {'items':items}


@router.post('/api/pilot/forecasts/score')
def score(target: Target,request: Request):
    require_role(request,'reviewer')
    return score_forecast(target)


def score_forecast(target: Target):
    ny=ZoneInfo('America/New_York')
    maturity=datetime.combine(target.target_date+timedelta(days=15),datetime.min.time(),ny)
    if datetime.now(timezone.utc) < maturity:
        raise HTTPException(409,'The 14-day outcome holdback is still active.')
    with connection() as conn:
        forecast=conn.execute('SELECT * FROM rr_pilot_forecasts WHERE route=%s AND target_date=%s FOR UPDATE',
                              (target.route,target.target_date)).fetchone()
        if not forecast:
            raise HTTPException(404,'No prospective forecast was registered.')
        previous=conn.execute("""SELECT * FROM rr_pilot_forecast_scores
          WHERE route=%s AND target_date=%s ORDER BY scored_at LIMIT 1""",
          (target.route,target.target_date)).fetchone()
        if previous:
            return previous
        try:
            observations,receipt=pilot_source.capture(target.route,[target.target_date])
        except (OSError,ValueError,KeyError,ArithmeticError):
            raise HTTPException(503,'Publisher outcome could not be collected or validated.') from None
        actual=observations.get(target.target_date.isoformat())
        if actual is None:
            raise HTTPException(409,'The publisher has not supplied 24 usable hourly totals for this outcome.')
        payload=forecast['payload']
        return conn.execute("""INSERT INTO rr_pilot_forecast_scores
          (route,target_date,receipt_sha256,receipt,actual,model_error,baseline_error)
          VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
          (target.route,target.target_date,receipt['sha256'],Jsonb(receipt),actual,
           abs(actual-payload['prediction']),abs(actual-payload['baseline']))).fetchone()
