"""Capture readable, bounded publisher evidence for prospective demand work."""
from datetime import date,datetime,time,timedelta,timezone
from zoneinfo import ZoneInfo
from decimal import Decimal
import hashlib
import json
from urllib.parse import urlencode
from urllib.request import urlopen

BASE = 'https://data.ny.gov/resource/gxb3-akrn.json'
MAX_BYTES = 500_000


def capture(route, dates):
    # Route identifiers come from the imported catalog. Escape SQL string
    # literals before passing this fixed query to the publisher's read API.
    safe_route = route.replace("'", "''")
    periods = [f"(transit_timestamp >= '{day}T00:00:00' AND transit_timestamp < '{day+timedelta(days=1)}T00:00:00')" for day in dates]
    query = urlencode({
        '$select':'transit_timestamp,count(ridership) as reported_rows,sum(ridership) as rides',
        '$where':f"bus_route='{safe_route}' AND ("+' OR '.join(periods)+')',
        '$group':'transit_timestamp','$order':'transit_timestamp','$limit':'200',
    })
    url = BASE+'?'+query
    with urlopen(url,timeout=10) as response:
        raw = response.read(MAX_BYTES+1)
    if len(raw)>MAX_BYTES:
        raise ValueError('The publisher response exceeded its byte limit.')
    values = json.loads(raw)
    if not isinstance(values,list) or len(values)>=200:
        raise ValueError('The publisher response is invalid or incomplete.')
    daily = {}
    by_day = {str(day):{} for day in dates}
    for item in values:
        recorded = datetime.fromisoformat(item['transit_timestamp'])
        day = recorded.date().isoformat()
        if day not in by_day or recorded.hour in by_day[day] or recorded.minute or recorded.second:
            raise ValueError('Unexpected or repeated source hour.')
        value = Decimal(item['rides'])
        if not value.is_finite() or value<0 or not 0<int(item['reported_rows']):
            raise ValueError('The publisher returned an invalid boarding value.')
        by_day[day][recorded.hour] = value
    local=ZoneInfo('America/New_York')
    for day,hours in by_day.items():
        start = datetime.combine(date.fromisoformat(day),time.min,local)
        end = start+timedelta(days=1)
        if len(hours)==24 and start.utcoffset()==end.utcoffset():
            daily[day]=float(sum(hours.values()))
    return daily, {'capture_time':datetime.now(timezone.utc).isoformat(),'source_url':url,
                   'sha256':hashlib.sha256(raw).hexdigest(),'publisher_rows':raw.decode('utf-8'),
                   'complete_dates':sorted(daily)}
