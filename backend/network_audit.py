"""Evidence-based network audit; supported checks are not network quality grades."""
from datetime import date,datetime,timezone
import hashlib,json,re
from uuid import uuid4,UUID
import pandas as pd
from fastapi import APIRouter,Query,HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel,ConfigDict,Field
from typing import Literal
from psycopg.types.json import Jsonb
from backend.db import connection
from backend import service
from backend.hourly import profile
router=APIRouter()

def clock(seconds):
    if seconds is None or pd.isna(seconds):return None
    value=int(seconds);return f'{value//3600:02d}:{value%3600//60:02d}:{value%60:02d}'

def schedule_summary(records,minimum_days=5,gap_limit_minutes=60,cv_limit=1):
    if not records:return {'patterns':[],'summary':{'source_pattern_days':0,'review_excluded_pattern_days':0,'eligible_pattern_days':0,'patterns_requiring_review':0}}
    x=pd.DataFrame(records);review=x.partial_calendar_review.astype('string').str.lower().eq('true');valid=x[~review].copy();items=[]
    keys=['direction_id','origin_stop_id','pattern_id']
    for key,g in valid.groupby(keys,dropna=False):
        count=int(g.service_date.nunique());enough=count>=minimum_days
        gaps=pd.to_numeric(g.max_headway_minutes,errors='coerce').dropna();medians=pd.to_numeric(g.median_headway_minutes,errors='coerce').dropna()
        cv=(pd.to_numeric(g.headway_std_minutes,errors='coerce')/pd.to_numeric(g.mean_headway_minutes,errors='coerce').where(g.mean_headway_minutes.gt(0))).dropna()
        longest=float(gaps.max()) if not gaps.empty else None;typical=float(medians.median()) if not medians.empty else None;variation=float(cv.median()) if not cv.empty else None
        gap_dates = sorted({str(day) for day in g.loc[gaps[gaps > gap_limit_minutes].index, 'service_date']})
        maximum_gap_dates = sorted({str(day) for day in g.loc[gaps[gaps == longest].index, 'service_date']})
        reasons=[]
        if enough and longest is not None and longest>gap_limit_minutes:reasons.append('A scheduled within-pattern gap exceeds the chosen review limit')
        if enough and variation is not None and variation>cv_limit:reasons.append('Median daily scheduled-gap CV exceeds the chosen review limit')
        first=pd.to_numeric(g.first_departure_seconds,errors='coerce').dropna();last=pd.to_numeric(g.last_departure_seconds,errors='coerce').dropna()
        items.append({'direction_id':str(key[0]),'origin_stop_id':str(key[1]),'pattern_id':str(key[2]),'service_dates':count,
          'mean_scheduled_departures':float(g.scheduled_departures.mean()),'earliest_first_departure':clock(first.min()) if len(first) else None,
          'latest_last_departure':clock(last.max()) if len(last) else None,'median_of_daily_median_headways_minutes':typical,
          'largest_scheduled_gap_minutes':longest,'gap_dates':gap_dates,'maximum_gap_dates':maximum_gap_dates,'median_daily_headway_cv':variation,'headway_observed_dates':len(medians),
          'status':'review_required' if reasons else 'supported' if enough and len(medians) else 'data_unavailable',
          'reasons':reasons if reasons else ['Scheduled evidence available; no selected threshold exceeded'] if enough and len(medians) else ['Too few service dates or no within-pattern headway observations'],
          'snapshots':sorted(g.source_snapshot.dropna().unique().tolist())})
    items.sort(key=lambda r:(r['status']!='review_required',r['direction_id'],r['pattern_id'],r['origin_stop_id']))
    return {'patterns':items,'summary':{'source_pattern_days':len(x),'review_excluded_pattern_days':int(review.sum()),'eligible_pattern_days':len(valid),
       'patterns_requiring_review':sum(r['status']=='review_required' for r in items),'eligible_service_dates':int(valid.service_date.nunique())}}

def capacity_evidence(conn, route, start, end, day_type):
    """Summarize archived estimates on matching local report dates."""
    exists = conn.execute("SELECT to_regclass('rr_live_samples') IS NOT NULL AS present").fetchone()
    if not exists['present']:
        return None
    return conn.execute("""
      WITH reports AS (
        SELECT (source_time AT TIME ZONE 'America/New_York')::date AS day, payload
        FROM rr_live_samples WHERE route=%s AND status IN ('available','clock_skew')
          AND source_time >= (%s::date::timestamp AT TIME ZONE 'America/New_York')
          AND source_time < ((%s::date+1)::timestamp AT TIME ZONE 'America/New_York')
      ), vehicles AS (
        SELECT day, (v->>'estimated_passengers')::numeric AS passengers,
          (v->>'estimated_capacity')::numeric AS capacity
        FROM reports CROSS JOIN LATERAL jsonb_array_elements(payload->'vehicles') v
        WHERE %s='All' OR CASE WHEN extract(isodow FROM day)<6 THEN 'Weekday'
          WHEN extract(isodow FROM day)=6 THEN 'Saturday' ELSE 'Sunday' END=%s
      )
      SELECT count(*) AS vehicle_reports,
        count(*) FILTER(WHERE passengers IS NOT NULL AND capacity>0) AS paired_reports,
        count(*) FILTER(WHERE capacity>0 AND passengers>=capacity) AS at_capacity,
        count(DISTINCT day) FILTER(WHERE passengers IS NOT NULL AND capacity>0) AS paired_dates
      FROM vehicles
    """, (route,start,end,day_type,day_type)).fetchone()


def audit(conn,route,start,end,day_type,minimum_days,gap_limit_minutes,cv_limit,overlap_limit,ctx):
    service.required_route(conn,ctx['data_version'],route);first,last=service.period(start,end,ctx)
    schedule_end=min(end,ctx['virtual_date']) if ctx['mode']=='replay' else end
    day_clause="(%s='All' OR CASE WHEN extract(isodow from {column})<6 THEN 'Weekday' WHEN extract(isodow from {column})=6 THEN 'Saturday' ELSE 'Sunday' END=%s)"
    demand=conn.execute('SELECT date,rides FROM rr_daily WHERE data_version=%s AND route=%s AND date BETWEEN %s AND %s AND '+day_clause.format(column='date')+' ORDER BY date',(ctx['data_version'],route,first,last,day_type,day_type)).fetchall()
    observed=[r['rides'] for r in demand if r['rides'] is not None]
    hours=conn.execute('SELECT date,hour,boardings,scheduled_departures,scheduled_hours,eligible,schedule_snapshot,prior_snapshot FROM rr_hourly WHERE data_version=%s AND route=%s AND date BETWEEN %s AND %s AND '+day_clause.format(column='date'),(ctx['data_version'],route,first,last,day_type,day_type)).fetchall()
    hourly=profile(hours,minimum_days)
    flagged_hours=sorted([row for row in hours if row['boardings'] is not None and row['boardings']>0 and row['scheduled_hours']==0],key=lambda row:(row['date'],row['hour']))
    source_review={'status':'review_required' if flagged_hours else 'no_flagged_hours',
        'flagged_hours':flagged_hours,'affected_dates':len({row['date'] for row in flagged_hours}),
        'flagged_boardings':sum(row['boardings'] for row in flagged_hours),
        'complete_paired_dates':hourly['summary']['complete_paired_dates'],
        'service_balance':hourly['service_balance'],
        'finding':'Positive boarding estimates coincide with zero scheduled service. The source cause remains unresolved.',
        'comparison_policy':'Dates containing these conflicts are excluded from complete-date demand/service share comparisons.',
        'next_action':'Confirm reporting-time attribution and actual service with the publisher before revising schedules or observations.'}

    query='SELECT payload FROM rr_audit_patterns WHERE data_version=%s AND route=%s AND service_date BETWEEN %s AND %s AND '+day_clause.format(column='service_date')
    params=[ctx['data_version'],route,start,schedule_end,day_type,day_type]
    if ctx['mode']=='replay':
        query+=" AND substring(payload->>'source_snapshot' from '([0-9]{8})$') < %s";params.append(ctx['virtual_date'].strftime('%Y%m%d'))
    schedules=[r['payload'] for r in conn.execute(query,params).fetchall()]
    schedule=schedule_summary(schedules,minimum_days,gap_limit_minutes,cv_limit)
    overlaps=conn.execute('SELECT payload,available_from FROM rr_audit_overlap WHERE data_version=%s AND (route_a=%s OR route_b=%s) AND available_from<=%s',(ctx['data_version'],route,route,schedule_end)).fetchall()
    pairs=[]
    for r in overlaps:
        p=r['payload'];selected_a=p['route_a']==route
        pairs.append({'peer_route':p['route_b'] if selected_a else p['route_a'],'shared_stops':p['shared_stop_ids'],
          'selected_only_stops':p['a_only_stop_ids'] if selected_a else p['b_only_stop_ids'],
          'peer_only_stops':p['b_only_stop_ids'] if selected_a else p['a_only_stop_ids'],'jaccard':p['jaccard'],
          'snapshot':p['snapshot_id'],'available_from':r['available_from'],'review_candidate':p['shared_stop_ids']>0 and p['jaccard']>=overlap_limit})
    pairs.sort(key=lambda r:(-r['jaccard'],-r['shared_stops'],r['peer_route']))
    checks=[]
    def check(id,section,title,status,reason,action):checks.append({'id':id,'section':section,'title':title,'status':status,'reason':reason,'next_action':action})
    check('daily_demand','demand','Recorded route demand','supported' if len(observed)>=minimum_days else 'data_unavailable',f'{len(observed)} released, usable route/date observations in the selected period.','Inspect demand patterns and source coverage before changing service.')
    peak=hourly['summary'].get('peak_hour');peak_value=hourly['summary'].get('peak_mean_boardings')
    check('hourly_peaks','demand','Peak and off-peak demand','supported' if peak is not None and peak_value and peak_value>0 else 'data_unavailable',f'Highest mean observed hour: {peak}:00; {peak_value:.1f} boarding events.' if peak is not None and peak_value else 'No sufficiently supported hourly peak for these dates.','Use the hourly workspace for weekday/weekend patterns; do not infer simultaneous load.')
    source_issues=hourly['summary'].get('positive_demand_zero_service_hours',0)
    check('demand_service','demand','Hourly demand and scheduled supply','review_required' if source_issues else 'supported' if hourly['summary']['complete_paired_dates']>=minimum_days else 'data_unavailable',f"{hourly['summary']['complete_paired_dates']} complete paired dates; {source_issues} positive-demand/zero-service hours.",'Investigate source inconsistencies and compare paired shares.' if source_issues else 'Compare demand and scheduled-service shares on the same complete dates.')
    count=schedule['summary']['patterns_requiring_review'];usable=any(p['status'] in ['supported','review_required'] for p in schedule['patterns'])
    check('planned_headways','schedule','Scheduled frequency and gaps','review_required' if count else 'supported' if usable else 'data_unavailable',f"{count} direction/origin/pattern groups exceed selected limits; {schedule['summary']['review_excluded_pattern_days']} partial-calendar pattern-days withheld.",'Inspect the flagged scheduled pattern and dates. Obtain actual arrivals before claiming reliability or waiting-time effects.')
    check('service_windows','schedule','First and last scheduled departures','supported' if schedule['patterns'] else 'data_unavailable','Service-day times are retained, including hours beyond24; directions and origins remain separate.','Check whether operating windows meet passenger needs; current route-level demand cannot identify directional passenger needs.')
    candidates=sum(r['review_candidate'] for r in pairs)
    check('shared_stops','coverage','Shared and pair-specific stops','review_required' if candidates else 'supported' if pairs else 'data_unavailable',f'{len(pairs)} comparable route pairs; {candidates} overlap review candidates.' if pairs else 'No structural snapshot available by the selected period end/replay clock.','Shared corridors may be useful. Check selected-only and peer-only stops, directions, transfers and accessibility before proposing a merger.')
    capacity = capacity_evidence(conn,route,start,end,day_type) if ctx['mode']=='historical' else None
    if capacity and capacity['paired_reports']:
        check('estimated_capacity','schedule','Reported passenger load and capacity','supported',
            f"{capacity['at_capacity']} of {capacity['paired_reports']} paired vehicle reports reached reported capacity; "
            f"{capacity['vehicle_reports']} total vehicle reports across the selected dates.",
            'Review reporting coverage and use validated segment loads for a crowding assessment.')
    missing=[('stop_demand','demand','Stop/segment boarding and alighting','Stop-level boardings, alightings and journeys are not installed.'),('feedback','demand','Passenger feedback','No collected passenger feedback or survey observations are installed.'),('accessibility','coverage','Access to homes and essential destinations','Walking network, population/destination layers and a travel-time routing analysis are not integrated.'),('actual_reliability','schedule','Actual punctuality and missed transfers','Observed vehicle arrival and transfer journey records are absent.'),('occupancy','schedule','Vehicle crowding','Observed segment loads and defensible vehicle capacities are absent.'),('safety','coverage','Road and route safety','Collision, hazard and vehicle telemetry observations are absent.'),('ev_fleet','schedule','Fleet and EV feasibility','Vehicle duties, energy, chargers, driver rules and full operating constraints are absent.')]
    for id,section,title,reason in missing:check(id,section,title,'data_unavailable',reason,'Collect and validate these inputs before evaluating this check.')
    report={'route':route,'generated_at':datetime.now(timezone.utc),'context':{**ctx,'requested_start':start,'requested_end':end,'observations_effective_end':last,'schedules_effective_end':schedule_end,'day_type':day_type},
       'rules':{'version':'network_audit_v1','minimum_dates':minimum_days,'scheduled_gap_review_limit_minutes':gap_limit_minutes,'headway_cv_review_limit':cv_limit,'overlap_jaccard_review_limit':overlap_limit,'meaning':'Configurable investigation thresholds; not agency standards or proven inefficiency labels.'},
       'checklist':checks,'status_counts':{status:sum(c['status']==status for c in checks) for status in ['supported','review_required','data_unavailable']},
       'demand':{'observed_days':len(observed),'missing_or_withheld_days':len(demand)-len(observed),'mean_daily_boardings':sum(observed)/len(observed) if observed else None,'hourly':hourly['summary'],'source_review':source_review},
       'schedule':{**schedule,'capacity_evidence':capacity},'coverage':{'pairs':pairs,'scope':'Pairwise bidirectional unique-stop sets for one labelled snapshot. Selected-only means exclusive relative to that peer, not the whole network.'},
       'sources':conn.execute('SELECT name,sha256,row_count FROM rr_audit_sources WHERE data_version=%s ORDER BY name',(ctx['data_version'],)).fetchall(),
       'limitations':['Supported means evidence can be inspected, not that the service is good. No composite efficiency score is calculated.','Scheduled gaps are not measured late arrivals or passenger waiting times.','Demand combines both directions. Direction0/1 is not automatically inbound/outbound.','The audit does not automatically merge routes, remove stops, allocate vehicles or claim measured benefits.']}
    return service.json_value(report)

Mode=Literal['historical','replay'];Day=Literal['All','Weekday','Saturday','Sunday']
@router.get('/api/routes/{route}/audit')
def get_audit(route:str,start_date:date=date(2026,7,6),end_date:date=date(2026,9,27),day_type:Day='All',minimum_days:int=Query(5,ge=1,le=366),gap_limit_minutes:float=Query(60,ge=1,le=1440),cv_limit:float=Query(1,ge=.1,le=10),overlap_limit:float=Query(.3,ge=0,le=1),mode:Mode='historical',session_id:str|None=None):
    with connection() as conn:return audit(conn,route,start_date,end_date,day_type,minimum_days,gap_limit_minutes,cv_limit,overlap_limit,service.context(conn,mode,session_id))

class AuditRequest(BaseModel):
    model_config=ConfigDict(extra='forbid',allow_inf_nan=False)
    route:str=Field(min_length=1,max_length=32)
    start_date:date=date(2026,7,6)
    end_date:date=date(2026,9,27)
    day_type:Day='All'
    minimum_days:int=Field(5,ge=1,le=366)
    gap_limit_minutes:float=Field(60,ge=1,le=1440)
    cv_limit:float=Field(1,ge=.1,le=10)
    overlap_limit:float=Field(.3,ge=0,le=1)
    mode:Mode='historical'
    session_id:str|None=None

@router.post('/api/network-audits',status_code=201)
def save_audit(request:AuditRequest):
    with connection() as conn:
        ctx=service.context(conn,request.mode,request.session_id)
        report=audit(conn,request.route,request.start_date,request.end_date,request.day_type,request.minimum_days,request.gap_limit_minutes,request.cv_limit,request.overlap_limit,ctx)
        report['id']=str(uuid4());report['evidence_sha256']=hashlib.sha256(json.dumps(report,sort_keys=True,separators=(',',':')).encode()).hexdigest()
        conn.execute('INSERT INTO rr_network_audits(id,data_version,session_id,route,virtual_date,available_through,payload) VALUES (%s,%s,%s,%s,%s,%s,%s)',(report['id'],ctx['data_version'],ctx.get('session_id'),request.route,ctx.get('virtual_date'),ctx.get('available_through'),Jsonb(report)))
        return report

@router.get('/api/network-audits')
def list_audits(mode:Mode='historical',session_id:str|None=None):
    with connection() as conn:
        ctx=service.context(conn,mode,session_id)
        rows=conn.execute('SELECT payload FROM rr_network_audits WHERE data_version=%s AND (%s::text IS NULL OR session_id=%s) ORDER BY created_at DESC',(ctx['data_version'],ctx.get('session_id'),ctx.get('session_id'))).fetchall()
        items=[r['payload'] for r in rows if ctx['mode']!='replay' or (r['payload']['context'].get('virtual_date')<=str(ctx['virtual_date']) and r['payload']['context'].get('available_through')<=str(ctx['available_through']))]
        return {'items':items,'context':ctx}


@router.get('/api/network-audits/{audit_id}/download')
def download_audit(audit_id:UUID,mode:Mode='historical',session_id:str|None=None):
    with connection() as conn:
        ctx=service.context(conn,mode,session_id)
        row=conn.execute('SELECT * FROM rr_network_audits WHERE id=%s AND data_version=%s',(str(audit_id),ctx['data_version'])).fetchone()
        if not row or (ctx['mode']=='replay' and (row['session_id']!=ctx['session_id'] or row['virtual_date']>ctx['virtual_date'] or row['available_through']>ctx['available_through'])):
            raise HTTPException(404,'Audit snapshot unavailable in this context')
        report=row['payload'];content={k:v for k,v in report.items() if k!='evidence_sha256'}
        if hashlib.sha256(json.dumps(content,sort_keys=True,separators=(',',':')).encode()).hexdigest()!=report['evidence_sha256']:
            raise HTTPException(409,'Saved audit integrity check failed')
        return JSONResponse(content=report,headers={'Content-Disposition':f'attachment; filename="network-audit-{audit_id}.json"'})
