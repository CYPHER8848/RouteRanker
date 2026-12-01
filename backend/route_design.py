"""Dated GTFS limited-stop studies with explicit service impact assumptions."""
from collections import defaultdict
from datetime import date
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
from statistics import median
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

from fastapi import APIRouter, HTTPException, Request
import pandas as pd
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from backend import service
from backend.db import connection, current_version
from backend.pilot_access import require_role
from scripts.gtfs_import import DAYS, times

router = APIRouter()
ARCHIVES = Path(__file__).resolve().parents[1] / 'data/raw/new_york/gtfs/archive'
SCHEMA = """
CREATE TABLE IF NOT EXISTS rr_route_designs(
 id uuid PRIMARY KEY, route text NOT NULL, service_date date NOT NULL,
 data_version text NOT NULL REFERENCES rr_dataset_versions(id), actor text NOT NULL,
 payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
"""


def archive_for(day):
    choices = []
    for path in ARCHIVES.glob('manhattan_????????.zip'):
        try:
            captured = date(int(path.stem[-8:-4]), int(path.stem[-4:-2]), int(path.stem[-2:]))
        except ValueError:
            continue
        if captured < day:
            choices.append((captured,path))
    if not choices:
        raise HTTPException(404,'No verified Manhattan schedule archive precedes this service date.')
    return max(choices)[1]


def active_services(calendar, changes, day):
    iso = day.strftime('%Y%m%d')
    active = set(calendar.loc[(calendar.start_date <= iso) & (calendar.end_date >= iso)
                   & calendar[DAYS[day.weekday()]].eq('1'),'service_id'])
    exceptions = changes.loc[changes.date.eq(iso)]
    active.difference_update(exceptions.loc[exceptions.exception_type.eq('2'),'service_id'])
    active.update(exceptions.loc[exceptions.exception_type.eq('1'),'service_id'])
    return active


def km_along(points):
    def segment(a,b):
        lat1,lat2 = math.radians(a[0]),math.radians(b[0])
        dlat = lat2-lat1
        dlon = math.radians(b[1]-a[1])
        h = math.sin(dlat/2)**2+math.cos(lat1)*math.cos(lat2)*math.sin(dlon/2)**2
        return 12742*math.asin(min(1,math.sqrt(h)))
    return sum(segment(a,b) for a,b in zip(points,points[1:]))


@lru_cache(maxsize=6)
def catalog(path, mtime, day, route, known_routes, timetable=False):
    receipt = json.loads(path.with_suffix('.zip.receipt.json').read_text(encoding='utf-8-sig'))
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != receipt['sha256']:
        raise ValueError('Schedule archive fingerprint differs from its receipt.')
    source = {'snapshot': path.stem, 'sha256': digest, 'source_url': receipt['url']}
    with ZipFile(path) as archive:
        def read(name, **kwargs):
            with archive.open(name+'.txt') as item:
                return pd.read_csv(item,dtype='string',**kwargs)
        names = set(archive.namelist())
        calendar = read('calendar') if 'calendar.txt' in names else pd.DataFrame(columns=['service_id','start_date','end_date',*DAYS])
        changes = read('calendar_dates') if 'calendar_dates.txt' in names else pd.DataFrame(columns=['service_id','date','exception_type'])
        active = active_services(calendar,changes,day)
        aliases = read('routes').set_index('route_id')['route_short_name'].to_dict()
        trips = read('trips')
        trips = trips.loc[trips.service_id.isin(active)].copy()
        # Manhattan public names can use SBS in the feed and + in the cohort.
        trips['public_route'] = trips.route_id.map(lambda key: str(aliases.get(key,key)).replace('-SBS','+'))
        targets = trips.loc[trips.public_route.eq(route)]
        if targets.empty:
            return {**source, 'patterns': []}
        if 'frequencies.txt' in names and not read('frequencies').empty:
            raise ValueError('This archive contains frequency templates; the design tool requires exact trips.')
        target_ids = set(targets.trip_id)
        stop_events = []
        # First read the target trips only, then count co-serving peer routes at these stops.
        fields=['trip_id','stop_id','stop_sequence','arrival_time','departure_time']
        with archive.open('stop_times.txt') as item:
            for batch in pd.read_csv(item,dtype='string',usecols=fields,chunksize=150_000):
                stop_events.append(batch[batch.trip_id.isin(target_ids)])
        selected = pd.concat(stop_events,ignore_index=True)
        selected['seq'] = pd.to_numeric(selected.stop_sequence,errors='raise')
        selected = selected.sort_values(['trip_id','seq'])
        selected['arrival_sec'] = times(selected.arrival_time)
        selected['departure_sec'] = times(selected.departure_time)
        at_stops = set(selected.stop_id)
        trip_routes = trips.loc[trips.public_route.isin(known_routes)&trips.public_route.ne(route)].set_index('trip_id').public_route.to_dict()
        stops=read('stops').set_index('stop_id')
        nearby = {}
        if not timetable:
            coordinates = stops[['stop_lat','stop_lon']].apply(pd.to_numeric, errors='coerce').dropna()
            for stop_id in at_stops.intersection(coordinates.index):
                lat,lon=coordinates.loc[stop_id]
                candidates=coordinates[(coordinates.stop_lat-lat).abs().le(.003)
                                       &(coordinates.stop_lon-lon).abs().le(.004)]
                nearby[stop_id]=[(other,km_along([(lat,lon),(row.stop_lat,row.stop_lon)]))
                                 for other,row in candidates.iterrows() if other!=stop_id]
        connection_stops = at_stops | {other for items in nearby.values() for other,_ in items}
        connections = defaultdict(set)
        if trip_routes:
            with archive.open('stop_times.txt') as item:
                for batch in pd.read_csv(item,dtype='string',usecols=['trip_id','stop_id'],chunksize=150_000):
                    rows=batch[batch.stop_id.isin(connection_stops)&batch.trip_id.isin(trip_routes)].drop_duplicates()
                    for trip,stop in rows[['trip_id', 'stop_id']].itertuples(index=False,name=None):
                        connections[stop].add(trip_routes[trip])
        trip_data=targets.set_index('trip_id')
        patterns=defaultdict(list)
        timetables=defaultdict(list)
        for trip,group in selected.groupby('trip_id',sort=False):
            info=trip_data.loc[trip]
            runtime=group.arrival_sec.iloc[-1]-group.departure_sec.iloc[0]
            if pd.isna(runtime) or runtime <= 0 or len(group)<2:
                continue
            key=(str(info.direction_id),str(info.shape_id),tuple(group.stop_id))
            patterns[key].append(float(runtime)/60)
            if timetable:
                timetables[key].append({
                    'trip_id': str(trip),
                    'runtime_seconds': int(runtime),
                    'departures': [None if pd.isna(value) else int(value) for value in group.departure_sec],
                })
        shapes=read('shapes',usecols=['shape_id','shape_pt_lat','shape_pt_lon','shape_pt_sequence'])
        shapes=shapes[shapes.shape_id.isin({key[1] for key in patterns})].copy()
        shapes['seq']=pd.to_numeric(shapes.shape_pt_sequence,errors='raise')
        shape_lookup={key:group[['shape_pt_lat','shape_pt_lon']].astype(float).values.tolist()
                      for key,group in shapes.sort_values('seq').groupby('shape_id')}
        result=[]
        for (direction,shape,sequence),runtimes in patterns.items():
            stops_in_order=[]
            for index,stop_id in enumerate(sequence):
                row=stops.loc[stop_id]
                stops_in_order.append({'index':index,'stop_id':stop_id,'name':str(row.stop_name),
                   'lat':float(row.stop_lat),'lon':float(row.stop_lon),'peer_routes':sorted(connections[stop_id])})
                if not timetable:
                    stops_in_order[-1]['nearby_connections']=[
                        {'name':str(stops.loc[other].stop_name),'distance_m':round(distance*1000),
                         'routes':sorted(connections[other])}
                        for other,distance in sorted(nearby.get(stop_id,[]),key=lambda pair:pair[1])
                        if distance<=.25 and connections.get(other)
                    ][:5]
            path_points=shape_lookup.get(shape,[])
            identity=hashlib.sha256(json.dumps([direction,shape,sequence]).encode()).hexdigest()[:16]
            result.append({'id':identity,'direction':direction,'scheduled_trips':len(runtimes),
                           'median_runtime_min':median(runtimes),'distance_km':km_along(path_points) if len(path_points)>1 else None,
                           'path':path_points,'stops':stops_in_order})
            if timetable:
                result[-1]['trips'] = sorted(timetables[(direction, shape, sequence)],
                                             key=lambda trip: (trip['departures'][0], trip['trip_id']))
        result.sort(key=lambda row:(-row['scheduled_trips'],row['direction'],row['id']))
    return {**source, 'patterns': result}


def study_source(route, day):
    with connection() as conn:
        version = current_version(conn)
        service.required_route(conn,version,route)
        known_routes=tuple(row['route'] for row in conn.execute(
            'SELECT route FROM rr_routes WHERE data_version=%s ORDER BY route',(version,)).fetchall())
        demand=conn.execute(
            'SELECT rides FROM rr_daily WHERE data_version=%s AND route=%s AND date=%s',
            (version,route,day)).fetchone()
    path=archive_for(day)
    try:
        result=catalog(path,path.stat().st_mtime_ns,day,route,known_routes)
    except (OSError, ValueError, KeyError, BadZipFile):
        raise HTTPException(503,'The schedule archive could not be verified or analyzed.') from None
    return {'route':route,'service_date':day,'data_version':version,'recorded_route_boardings':demand['rides'] if demand else None,**result}


@router.get('/api/pilot/route-design')
def route_design(route: str, service_date: date):
    return study_source(route,service_date)


@router.get('/api/pilot/timetable')
def timetable(route: str, service_date: date):
    with connection() as conn:
        service.required_route(conn, current_version(conn), route)
    path = archive_for(service_date)
    try:
        result = catalog(path, path.stat().st_mtime_ns, service_date, route, (), timetable=True)
    except (OSError, ValueError, KeyError, BadZipFile):
        raise HTTPException(503, 'The schedule archive could not be verified or analyzed.') from None
    return {'route': route, 'service_date': service_date, **result}


class Proposal(BaseModel):
    model_config=ConfigDict(extra='forbid',allow_inf_nan=False)
    route: str=Field(min_length=1,max_length=32)
    service_date: date
    pattern_id: str=Field(pattern='^[0-9a-f]{16}$')
    mode: str=Field(pattern='^(overlay|replacement)$')
    retained: list[int]=Field(min_length=2,max_length=250)
    proposed_trips: int=Field(ge=1,le=1000)
    savings_per_skip_min: float=Field(ge=0,le=5)
    running_cost_usd_per_hour: float=Field(ge=0,le=10000)
    kg_co2e_per_km: float | None=Field(default=None,ge=0,le=50)


def compare_pattern(pattern,inputs):
    keep=set(inputs.retained)
    stops=pattern['stops']
    if len(keep)!=len(inputs.retained) or not keep <= set(range(len(stops))) or not {0,len(stops)-1} <= keep:
        raise ValueError('Keep both terminals and select valid stop visits once.')
    skipped=[row for row in stops if row['index'] not in keep]
    if not skipped:
        raise ValueError('Skip at least one intermediate stop to define a limited-stop pattern.')
    runtime=pattern['median_runtime_min']-len(skipped)*inputs.savings_per_skip_min
    if runtime<=0:
        raise ValueError('The savings assumption exceeds the baseline running time.')
    baseline_trips=pattern['scheduled_trips']
    retained_local=baseline_trips if inputs.mode=='overlay' else 0
    before_peers={peer for stop in stops for peer in stop['peer_routes']}
    express_peers={peer for stop in stops if stop['index'] in keep for peer in stop['peer_routes']}
    distance=pattern['distance_km']
    def totals(local,express):
        hours=(local*pattern['median_runtime_min']+express*runtime)/60
        km=(local+express)*distance if distance is not None else None
        return {'departures':local+express,'running_hours':hours,'running_cost_usd':hours*inputs.running_cost_usd_per_hour,
                'service_km':km,'kg_co2e':km*inputs.kg_co2e_per_km if km is not None and inputs.kg_co2e_per_km is not None else None}
    return {'baseline':totals(baseline_trips,0),'proposal':totals(retained_local,inputs.proposed_trips),
            'express_runtime_min':runtime,'skipped':skipped,
            'connections_at_retained_stops':sorted(express_peers),
            'connections_at_skipped_stops_only':sorted(before_peers-express_peers),
            'local_trips_retained':retained_local}


@router.post('/api/pilot/route-design',status_code=201)
def save_route_design(inputs: Proposal,request: Request):
    require_role(request,'planner')
    source=study_source(inputs.route,inputs.service_date)
    pattern=next((row for row in source['patterns'] if row['id']==inputs.pattern_id),None)
    if not pattern:
        raise HTTPException(404,'Pattern not found in the selected schedule.')
    result=compare_pattern(pattern,inputs)
    payload={'inputs':inputs.model_dump(mode='json'),'pattern':pattern,'comparison':result,
             'source':{k:v for k,v in source.items() if k not in ('patterns','service_date')}}
    with connection() as conn:
        return conn.execute("""INSERT INTO rr_route_designs(id,route,service_date,data_version,actor,payload)
          VALUES(%s,%s,%s,%s,%s,%s) RETURNING *""",
          (uuid4(),inputs.route,inputs.service_date,source['data_version'],request.state.actor,Jsonb(payload))).fetchone()


@router.get('/api/pilot/route-designs')
def saved_route_designs(route: str):
    with connection() as conn:
        service.required_route(conn,current_version(conn),route)
        rows=conn.execute("""SELECT * FROM rr_route_designs WHERE route=%s ORDER BY created_at DESC LIMIT 10""",(route,)).fetchall()
        return {'items':rows}
