"""Fingerprint-checked offline imports for scheduled network-audit evidence."""
from datetime import datetime,timedelta
import hashlib,json
from pathlib import Path
import pandas as pd
from psycopg.types.json import Jsonb

def load_audit_sources(root):
    folder=Path(root)/'data/processed/new_york';manifest=json.loads((folder/'feature_manifest.json').read_text(encoding='utf-8'))['products'];out={}
    for name in ['pattern_service_date_features','route_overlap']:
        path=folder/(name+'.csv');spec=manifest[name]
        if hashlib.sha256(path.read_bytes()).hexdigest()!=spec['sha256']:raise ValueError('Audit source fingerprint mismatch: '+name)
        x=pd.read_csv(path,low_memory=False,dtype={'bus_route':'string','origin_stop_id':'string','pattern_id':'string','route_a':'string','route_b':'string'})
        if len(x)!=spec['rows'] or list(x.columns)!=spec['columns']:raise ValueError('Audit source schema mismatch: '+name)
        out[name]=(x,spec['sha256'])
    return out

def import_audit_sources(conn,root,version):
    from backend.import_data import clean
    sources=load_audit_sources(root)
    for name,(frame,sha) in sources.items():
        old=conn.execute('SELECT * FROM rr_audit_sources WHERE data_version=%s AND name=%s',(version,name)).fetchone()
        if old:
            if old['sha256']!=sha or old['row_count']!=len(frame):raise ValueError('Audit source version conflict')
            table='rr_audit_patterns' if name=='pattern_service_date_features' else 'rr_audit_overlap'
            actual=conn.execute('SELECT count(*) AS n FROM '+table+' WHERE data_version=%s',(version,)).fetchone()['n']
            if actual!=len(frame):raise ValueError('Incomplete audit source import')
            continue
        if name=='pattern_service_date_features':
            keys=['bus_route','service_date','direction_id','origin_stop_id','pattern_id']
            if frame.duplicated(keys).any() or frame[keys].isna().any().any():raise ValueError('Invalid audit pattern keys')
            with conn.cursor().copy('COPY rr_audit_patterns FROM STDIN') as copy:
                for row in frame.to_dict('records'):
                    copy.write_row((version,row['bus_route'],row['service_date'],str(int(row['direction_id'])),row['origin_stop_id'],row['pattern_id'],Jsonb(clean(row))))
        else:
            if frame.duplicated(['route_a','route_b']).any():raise ValueError('Duplicate overlap pairs')
            with conn.cursor().copy('COPY rr_audit_overlap FROM STDIN') as copy:
                for row in frame.to_dict('records'):
                    capture=datetime.strptime(str(row['snapshot_id'])[-8:],'%Y%m%d').date()
                    copy.write_row((version,row['route_a'],row['route_b'],capture+timedelta(days=1),Jsonb(clean(row))))
        conn.execute('INSERT INTO rr_audit_sources VALUES (%s,%s,%s,%s)',(version,name,sha,len(frame)))
