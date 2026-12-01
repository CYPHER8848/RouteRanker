"""Read published, route-level monthly performance for audit context."""
from datetime import date
from functools import lru_cache
import json
import re
from time import time
from urllib.parse import urlencode
from urllib.request import urlopen

from fastapi import APIRouter, HTTPException
from backend import service
from backend.db import connection, current_version

router = APIRouter()
SOURCES = {
    'Wait assessment': ('v4z4-2h6n', ('day_type','number_of_trips_passing_wait','number_of_scheduled_trips','wait_assessment')),
    'Journey metrics': ('8mkn-d32t', ('number_of_customers','additional_bus_stop_time','additional_travel_time','customer_journey_time')),
    'Service delivered': ('6qwi-vjde', ('day_type','actual_number_of_buses','scheduled_number_of_buses','service_delivered')),
}


@lru_cache(maxsize=256)
def monthly(dataset, fields, route, first, last, cache_hour):
    query = urlencode({
        '$select': ','.join(('month','period','trip_type',*fields)),
        '$where': f"route_id='{route}' AND month between '{first}' and '{last}'",
        '$order': 'month,period,trip_type',
        '$limit': 2000,
    })
    with urlopen(f'https://data.ny.gov/resource/{dataset}.json?{query}', timeout=7) as response:
        body = response.read(1_000_001)
    if len(body) > 1_000_000:
        raise ValueError('Monthly response exceeded limit')
    rows = json.loads(body)
    if not isinstance(rows,list) or len(rows)>=2000:
        raise ValueError('Unexpected or incomplete monthly response')
    return rows


@router.get('/api/routes/{route}/published-performance')
def published_performance(route: str, start_date: date, end_date: date):
    if not re.fullmatch(r'[A-Za-z0-9+.-]{1,20}',route) or not 0 <= (end_date-start_date).days <= 1096:
        raise HTTPException(422,'Choose a valid route and a period up to three years.')
    with connection() as conn:
        service.required_route(conn,current_version(conn),route)
    reports = []
    for name,(dataset,fields) in SOURCES.items():
        source = f'https://data.ny.gov/d/{dataset}'
        try:
            rows = monthly(dataset,fields,route,start_date.replace(day=1),end_date.replace(day=1),int(time()//3600))
            reports.append(dict(name=name,source=source,status='available' if rows else 'empty',rows=rows))
        except (OSError,ValueError):
            reports.append(dict(name=name,source=source,status='unavailable',rows=[]))
    return {'reports':reports}
