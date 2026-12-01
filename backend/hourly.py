"""Observed hourly demand profiles with paired scheduled-supply evidence."""
from datetime import date
import numpy as np
import re
from fastapi.responses import JSONResponse
import pandas as pd
from fastapi import APIRouter,Query
from backend.db import connection
from backend import service
router=APIRouter()

def profile(records,minimum_days=5):
    columns=['date','hour','boardings','scheduled_departures','scheduled_hours','eligible','schedule_snapshot','prior_snapshot']
    x=pd.DataFrame(records,columns=columns)
    if x.empty:
        return {'profile':[],'day_type_profiles':[],'heatmap':[],'service_balance':[],'summary':{'observed_dates':0,'complete_paired_dates':0,'peak_hour':None},'sources':[]}
    x['date']=pd.to_datetime(x.date);x['weekday']=x.date.dt.dayofweek
    x['day_type']=x.weekday.map(lambda d:'Weekday' if d<5 else 'Saturday' if d==5 else 'Sunday')
    for col in ['boardings','scheduled_departures','scheduled_hours']:x[col]=pd.to_numeric(x[col],errors='coerce')
    x['paired']=x.eligible&x.boardings.notna()&x.scheduled_hours.gt(0)&x.scheduled_departures.ge(0)
    def aggregate(g):
        observed=g.boardings.dropna();paired=g[g.paired]
        rides=float(paired.boardings.sum());hours=float(paired.scheduled_hours.sum());trips=float(paired.scheduled_departures.sum())
        return {'observed_days':int(observed.size),'mean_boardings':float(observed.mean()) if len(observed)>=minimum_days else None,
                'matched_days':len(paired),'paired_boardings':rides if len(paired) else None,
                'paired_scheduled_hours':hours if len(paired) else None,
                'mean_scheduled_hours':float(paired.scheduled_hours.mean()) if len(paired)>=minimum_days else None,
                'boardings_per_scheduled_hour':rides/hours if len(paired)>=minimum_days and hours>0 else None,
                'boardings_per_departure':rides/trips if len(paired)>=minimum_days and trips>0 else None}
    hourly=[dict(hour=h,**aggregate(x[x.hour.eq(h)])) for h in range(24)]
    days=[dict(day_type=d,hour=h,**aggregate(x[x.day_type.eq(d)&x.hour.eq(h)])) for d in ['Weekday','Saturday','Sunday'] for h in range(24)]
    heat=[dict(weekday=d,hour=h,**aggregate(x[x.weekday.eq(d)&x.hour.eq(h)])) for d in range(7) for h in range(24)]
    x['complete_row']=x.eligible&x.boardings.notna()&x.scheduled_hours.ge(0)&x.scheduled_departures.ge(0)&~(x.boardings.gt(0)&x.scheduled_hours.eq(0))
    grouped=x.groupby('date').agg(hours=('hour','nunique'),complete=('complete_row','all'))
    complete=grouped.index[grouped.hours.eq(24)&grouped.complete]
    paired=x[x.date.isin(complete)];totals=paired[['boardings','scheduled_hours']].sum()
    balance=[]
    for h in range(24):
        g=paired[paired.hour.eq(h)];enough=len(complete)>=minimum_days and totals.boardings>0 and totals.scheduled_hours>0
        ds=float(g.boardings.sum()/totals.boardings) if enough else None
        ss=float(g.scheduled_hours.sum()/totals.scheduled_hours) if enough else None
        balance.append({'hour':h,'complete_paired_days':len(complete),'demand_share_percent':ds*100 if ds is not None else None,
                        'service_share_percent':ss*100 if ss is not None else None,
                        'share_difference_points':(ds-ss)*100 if enough else None})
    eligible=[r for r in hourly if r['mean_boardings'] is not None]
    peak=max(eligible,key=lambda r:r['mean_boardings']) if eligible else None
    return {'profile':hourly,'day_type_profiles':days,'heatmap':heat,'service_balance':balance,
            'summary':{'observed_dates':int(x.date.nunique()),'observed_route_hours':int(x.boardings.notna().sum()),
                       'missing_or_withheld_hours':int(x.boardings.isna().sum()),'complete_paired_dates':len(complete),
                       'peak_hour':peak['hour'] if peak else None,'peak_mean_boardings':peak['mean_boardings'] if peak else None,
                       'zero_observed_hours':int(x.boardings.eq(0).sum()),
                       'positive_demand_zero_service_hours':int((x.boardings.gt(0)&x.scheduled_hours.eq(0)).sum())},
            'sources':sorted(set(x.schedule_snapshot.dropna())|set(x.prior_snapshot.dropna()))}

@router.get('/api/routes/{route}/hourly')
def hourly(route:str,start_date:date=date(2026,7,1),end_date:date=date(2026,9,30),
           day_type:str=Query('All',pattern='^(All|Weekday|Saturday|Sunday)$'),minimum_days:int=Query(5,ge=1,le=366),
           mode:str=Query('historical',pattern='^(historical|replay)$'),session_id:str|None=None,download:bool=False):
    with connection() as conn:
        ctx=service.context(conn,mode,session_id);service.required_route(conn,ctx['data_version'],route)
        first,last=service.period(start_date,end_date,ctx)
        rows=conn.execute('''SELECT date,hour,boardings,scheduled_departures,scheduled_hours,eligible,schedule_snapshot,prior_snapshot
            FROM rr_hourly WHERE data_version=%s AND route=%s AND date BETWEEN %s AND %s
              AND (%s='All' OR CASE WHEN extract(isodow from date)<6 THEN 'Weekday' WHEN extract(isodow from date)=6 THEN 'Saturday' ELSE 'Sunday' END=%s)
            ORDER BY date,hour''',(ctx['data_version'],route,first,last,day_type,day_type)).fetchall()
        result=profile(rows,minimum_days)
        response={**result,'context':{**ctx,'route':route,'requested_start':start_date,'requested_end':end_date,'effective_end':last,
          'day_type':day_type,'minimum_days':minimum_days,'timezone':'America/New_York','hourly_source_window':['2026-07-01','2026-09-30'],
          'interpretation':'Recorded route-hour boarding estimates, both directions combined; not occupancy or measured delays.',
          'comparison_basis':'Hourly rates use paired rows with positive service hours. Share comparisons use the same complete 24-hour dates for demand and supply.',
          'review_note':'A positive demand/service share difference identifies a period to investigate; it does not prove insufficient capacity or justify moving buses.',
          'missing_policy':'Missing and quality-withheld observations remain unavailable; genuine source zeros are retained.'}}

        if download:
            safe=re.sub(r'[^A-Za-z0-9_-]','_',route)
            return JSONResponse(content=service.json_value(response),headers={'Content-Disposition':f'attachment; filename="hourly-{safe}-{start_date}-{end_date}.json"'})
        return response
