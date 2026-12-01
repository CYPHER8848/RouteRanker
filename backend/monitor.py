"""Date-shifted observation playback and immutable rolling evidence snapshots.

This is a presentation clock over historical rows, not a publisher arrival feed.
The existing delayed-history replay and its stored forecasts are left unchanged.
"""
from datetime import date, datetime, time, timedelta, timezone
from io import BytesIO, StringIO
from pathlib import Path
from statistics import median
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo
import csv
import hashlib
import json
import zipfile

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from psycopg.types.json import Jsonb

from backend import forecast_provider, service
from backend.db import connection, current_version

router = APIRouter()
SNAPSHOTS = Path(__file__).resolve().parents[1] / 'data/app/monitor_snapshots'
SOURCE_START, SOURCE_END = date(2026, 7, 1), date(2026, 7, 30)


class MonitorRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    route: str = Field(min_length=1, max_length=32)
    source_date: date
    display_date: date
    completed_hours: int = Field(ge=0, le=24)


def validate_clock(source_date, display_date):
    if not SOURCE_START <= source_date <= SOURCE_END:
        raise HTTPException(422, 'Playback supports 1–30 July 2026, with a next-day target through 31 July')
    if source_date.weekday() != display_date.weekday():
        raise HTTPException(422, 'Source and display dates must have the same weekday; shift by complete weeks')


def forecast_scope(version, issue_day):
    return f'monitor_next_day:{version}:{issue_day.isoformat()}'


def next_day_forecast(conn, version, route, issue_day, save=False):
    """Issue before tomorrow using only the frozen provider's released history."""
    target = issue_day + timedelta(days=1)
    scope = forecast_scope(version, issue_day)
    model_id = forecast_provider.MODEL_ID
    row = conn.execute('''SELECT * FROM rr_forecasts WHERE session_key=%s AND route=%s
        AND target_date=%s AND model_version=%s''', (scope, route, target, model_id)).fetchone()
    if not row and save:
        cutoff = service.latest_cutoff(issue_day)
        result = forecast_provider.predict(conn, version, route, target, cutoff, model_id)
        schedule = service.schedule_for(conn, version, route, target, issue_day)
        payload = service.json_value({**result, **schedule, 'forecast_contract': 'monitor_next_calendar_day_v1',
            'mode': 'historical_playback', 'source_issue_date': issue_day, 'source_target_date': target,
            'reporting_delay_policy': '14 complete intervening days at issue; no latest-hour inputs',
            'horizon': 'Next calendar-day total, issued at 00:00 America/New_York on the preceding date',
            'retrospective_replay': True,
            'interpretation': 'Historical reconstruction; not an actual advance registration or an hourly forecast'})
        payload['inputs_sha256'] = hashlib.sha256(json.dumps(payload.get('inputs', []),sort_keys=True).encode()).hexdigest()
        conn.execute('''INSERT INTO rr_forecasts
            (id,session_key,route,target_date,issued_at,data_version,model_version,available_through,prediction,status,payload)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING''',
            (str(uuid4()), scope, route, target, datetime.combine(issue_day,time(),ZoneInfo('America/New_York')),
             version, model_id, cutoff, result['prediction'],result['status'],Jsonb(payload)))
        row = conn.execute('''SELECT * FROM rr_forecasts WHERE session_key=%s AND route=%s
            AND target_date=%s AND model_version=%s''',(scope,route,target,model_id)).fetchone()
    if not row:
        return {'status':'not_prepared','prediction':None,'source_target_date':target,
                'reason':'Start playback or save a snapshot to prepare the next-day forecast'}
    # Never query or attach this target's outcome, even in historical mode.
    return {**{k:v for k,v in row.items() if k not in ('payload','session_key','session_id')}, **row['payload']}


def observation_rows(conn, version, route, source_day, completed_hours):
    first = source_day - timedelta(days=14)
    daily = conn.execute('''SELECT date,rides FROM rr_daily WHERE data_version=%s AND route=%s
        AND date BETWEEN %s AND %s ORDER BY date''',(version,route,first,source_day-timedelta(days=1))).fetchall()
    hours = conn.execute('''SELECT date,hour,boardings,published_boardings,eligible,scheduled_hours,scheduled_departures FROM rr_hourly
        WHERE data_version=%s AND route=%s AND date>=%s
        AND (date<%s OR (date=%s AND hour<%s)) ORDER BY date,hour''',
        (version,route,first,source_day,source_day,completed_hours)).fetchall()
    return daily, hours


def observations(daily, hours, source_day, display_day, completed_hours):
    offset = display_day - source_day
    by_day = {r['date']:r for r in daily}
    by_hour = {(r['date'],r['hour']):r for r in hours}
    def value(day, hour=None):
        row = by_day.get(day) if hour is None else by_hour.get((day,hour))
        actual = row.get('rides' if hour is None else 'boardings') if row else None
        status = 'observed' if actual is not None else 'source_missing' if not row else 'quality_withheld'
        return {'source_date':day,'display_date':day+offset,'boardings':actual,'observation_status':status,
                **({'hour':hour} if hour is not None else {})}
    history = [value(source_day-timedelta(days=14-i)) for i in range(14)]
    hourly_history = [value(row['source_date'],h) for row in history for h in range(24)]
    today = []
    for h in range(24):
        row = value(source_day,h) if h<completed_hours else {
            'source_date':source_day,'display_date':display_day,'hour':h,'boardings':None,
            'observation_status':'not_yet_replayed'}
        comparisons = [by_hour.get((source_day-timedelta(days=d),h),{}).get('boardings') for d in (7,14)]
        valid = [v for v in comparisons if v is not None]
        row.update(prior_same_weekday_mean=sum(valid)/len(valid) if valid else None, prior_same_weekday_median=median(valid) if valid else None, comparison_dates=len(valid))
        record = by_hour.get((source_day, h), {}) if h < completed_hours else {}
        for field in ('scheduled_hours', 'scheduled_departures'):
            row[field] = record.get(field) if record.get('eligible') else None
        today.append(row)
    last, previous = history[-7:], history[:7]
    complete = all(r['boardings'] is not None for r in last)
    prior_complete = all(r['boardings'] is not None for r in previous)
    last_total = sum(r['boardings'] for r in last) if complete else None
    prior_total = sum(r['boardings'] for r in previous) if prior_complete else None
    exposed = today[:completed_hours]
    available = [r for r in exposed if r['boardings'] is not None]
    return {'daily_history':history,'hourly_history':hourly_history,
        'last_seven_days':[{**r,'previous_week_boardings':previous[i]['boardings']} for i,r in enumerate(last)],
        'today_hourly':today,'summary':{'last_seven_total':last_total,
            'last_seven_observed_days':sum(r['boardings'] is not None for r in last),
            'previous_seven_total':prior_total,
            'week_change_percent':(last_total/prior_total-1)*100 if last_total is not None and prior_total and prior_total>0 else None,
            'today_so_far':sum(r['boardings'] for r in available) if available else None,
            'completed_hours':completed_hours,'observed_completed_hours':len(available),
            'missing_completed_hours':len(exposed)-len(available)},
        'export_hourly_rows':hourly_history+exposed}


def monitor_view(conn, request, save_forecasts=False):
    validate_clock(request.source_date,request.display_date)
    version=current_version(conn)
    service.required_route(conn,version,request.route)
    rows,hours=observation_rows(conn,version,request.route,request.source_date,request.completed_hours)
    report=observations(rows,hours,request.source_date,request.display_date,request.completed_hours)
    report['today_forecast']=next_day_forecast(conn,version,request.route,request.source_date-timedelta(days=1),save_forecasts)
    report['next_day_forecast']=next_day_forecast(conn,version,request.route,request.source_date,save_forecasts)
    offset=request.display_date-request.source_date
    for key in ('today_forecast','next_day_forecast'):
        target=report[key].get('source_target_date')
        if target:
            target=date.fromisoformat(target) if isinstance(target,str) else target
            report[key]['display_target_date']=target+offset
    report['context']={'mode':'historical_playback','route':request.route,'data_version':version,
        'source_date':request.source_date,'display_date':request.display_date,'completed_hours':request.completed_hours,
        'date_shift_days':offset.days,'timezone':'America/New_York','source_window_start':request.source_date-timedelta(days=14),
        'source_window_end':request.source_date-timedelta(days=1),
        'units':'Published boarding estimates; both directions combined',
        'delivery_policy':'Replay completes one historical hour per step; this is not verified publisher delivery or a live feed.',
        'forecast_policy':'Daily frozen model retains its 14-complete-day issue-time holdback. Recent displayed hours are not model inputs.',
        'clock_policy':'Display dates shift by complete weeks; source dates, model calendar features and units are unchanged.'}
    report['review_hours'] = conn.execute("""
        WITH candidates AS (
            SELECT cur.route, cur.hour, cur.boardings,
                (p.boardings + q.boardings) / 2 AS reference,
                cur.boardings - (p.boardings + q.boardings) / 2 AS difference
            FROM rr_hourly cur
            JOIN rr_hourly p ON (p.data_version,p.route,p.hour,p.date) =
                (cur.data_version,cur.route,cur.hour,cur.date-7)
            JOIN rr_hourly q ON (q.data_version,q.route,q.hour,q.date) =
                (cur.data_version,cur.route,cur.hour,cur.date-14)
            WHERE cur.data_version=%s AND cur.date=%s AND cur.hour<%s
        ), routes AS (
            SELECT DISTINCT ON (route) * FROM candidates WHERE difference>0
            ORDER BY route,difference DESC,hour
        )
        SELECT * FROM routes ORDER BY difference DESC,route LIMIT 3
    """,(version,request.source_date,request.completed_hours)).fetchall()
    return service.json_value(report)


@router.get('/api/monitor/{route}')
def monitor(route:str,source_date:date,display_date:date,completed_hours:int=Query(12,ge=0,le=24)):
    with connection() as conn:
        result=monitor_view(conn,MonitorRequest(route=route,source_date=source_date,display_date=display_date,completed_hours=completed_hours))
        result.pop('export_hourly_rows')
        return result


def csv_bytes(rows,columns):
    stream=StringIO(newline='')
    writer=csv.DictWriter(stream,fieldnames=columns,extrasaction='ignore');writer.writeheader();writer.writerows(rows)
    return stream.getvalue().encode('utf-8')


@router.post('/api/monitor-snapshots',status_code=201)
def save_snapshot(request:MonitorRequest):
    with connection() as conn:
        report=monitor_view(conn,request,True)
        export=report.pop('export_hourly_rows')
        snapshot_id=str(uuid4());report['snapshot_id']=snapshot_id
        report['saved_at']=datetime.now(timezone.utc).isoformat()
        body=json.dumps(report,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
        directory=(SNAPSHOTS/snapshot_id).resolve()
        if not directory.is_relative_to(SNAPSHOTS.resolve()):
            raise ValueError('Invalid snapshot location')
        directory.mkdir(parents=True,exist_ok=False)
        files={'snapshot.json':body,
            'daily_history.csv':csv_bytes(report['daily_history'],['source_date','display_date','boardings','observation_status']),
            'hourly_history.csv':csv_bytes(export,['source_date','display_date','hour','boardings','observation_status']),
            'forecast.json':json.dumps({'today':report['today_forecast'],'next_day':report['next_day_forecast']},sort_keys=True,allow_nan=False).encode()}
        hashes={name:hashlib.sha256(content).hexdigest() for name,content in files.items()}
        files['manifest.json']=json.dumps({'snapshot_id':snapshot_id,'files':hashes,'context':report['context'],
            'forecast_id':report['next_day_forecast'].get('id'),'saved_at':report['saved_at']},sort_keys=True,indent=2).encode()
        hashes['manifest.json']=hashlib.sha256(files['manifest.json']).hexdigest()
        for name,body in files.items():
            with (directory/name).open('xb') as output:output.write(body)
        conn.execute('''INSERT INTO rr_monitor_snapshots(id,data_version,route,payload,file_hashes)
            VALUES (%s,%s,%s,%s,%s)''',(snapshot_id,report['context']['data_version'],request.route,Jsonb(report),Jsonb(hashes)))
        return {**report,'snapshot':{'id':snapshot_id,'directory':f'data/app/monitor_snapshots/{snapshot_id}',
            'files':hashes,'download_url':f'/api/monitor-snapshots/{snapshot_id}/download'}}


@router.get('/api/monitor-snapshots/{snapshot_id}/download')
def download_snapshot(snapshot_id:UUID,format:Literal['json','zip']='zip'):
    with connection() as conn:
        row=conn.execute('SELECT * FROM rr_monitor_snapshots WHERE id=%s AND data_version=%s',
            (str(snapshot_id),current_version(conn))).fetchone()
        if not row:raise HTTPException(404,'Snapshot not found for this data version')
        contents={}
        for name,digest in row['file_hashes'].items():
            if name not in {'snapshot.json','daily_history.csv','hourly_history.csv','forecast.json','manifest.json'}:
                raise HTTPException(409,'Invalid snapshot manifest')
            try:body=(SNAPSHOTS/str(snapshot_id)/name).read_bytes()
            except OSError:raise HTTPException(409,'Snapshot file unavailable')
            if hashlib.sha256(body).hexdigest()!=digest:raise HTTPException(409,'Snapshot integrity check failed')
            contents[name]=body
        if format=='json':return Response(contents['snapshot.json'],media_type='application/json',headers={
            'Content-Disposition':f'attachment; filename="monitor-{snapshot_id}.json"'})
        archive=BytesIO()
        with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as zipped:
            for name,body in contents.items():zipped.writestr(name,body)
        return Response(archive.getvalue(),media_type='application/zip',headers={
            'Content-Disposition':f'attachment; filename="monitor-{snapshot_id}.zip"'})
