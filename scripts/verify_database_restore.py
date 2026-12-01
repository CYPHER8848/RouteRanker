"""Create a PostgreSQL backup and verify it by restoring into a disposable database."""
import argparse
from datetime import datetime,timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
from uuid import UUID, uuid4
from zipfile import ZIP_DEFLATED, ZipFile

from psycopg.conninfo import conninfo_to_dict
from backend.db import database_url,schema_name

CORE=('rr_dataset_versions','rr_routes','rr_forecasts','rr_monitor_snapshots','rr_scenarios',
      'rr_live_samples','rr_pilot_plans','rr_pilot_decisions','rr_pilot_forecasts','rr_pilot_forecast_scores','rr_route_designs')

def run(bin_dir,executable,args,env):
    path=bin_dir/executable
    if os.name=='nt':
        path=path.with_suffix('.exe')
    result=subprocess.run([str(path.resolve()),*args],env=env,capture_output=True,text=True)
    if result.returncode:
        raise RuntimeError(f'{executable} failed: {result.stderr.strip()}')
    return result.stdout.strip()

def drill(bin_dir,output):
    output.mkdir(parents=True,exist_ok=False)
    info=conninfo_to_dict(database_url())
    env=os.environ.copy()
    env.update({'PGHOST':info.get('host','localhost'),'PGPORT':info.get('port','5432'),
                'PGUSER':info.get('user','router'),'PGDATABASE':info.get('dbname','router')})
    if info.get('password'):
        env['PGPASSWORD']=info['password']
    if info.get('sslmode'):
        env['PGSSLMODE']=info['sslmode']
    archive=output/'planning.pgdump'
    schema=schema_name()
    run(bin_dir,'pg_dump',['--format=custom','--no-owner','--no-acl','--schema',schema,'--file',str(archive.resolve())],env)
    disposable='rr_restore_drill_'+uuid4().hex
    run(bin_dir,'createdb',[disposable],env)
    try:
        run(bin_dir,'pg_restore',['--exit-on-error','--clean','--if-exists','--no-owner','--no-acl','--dbname',disposable,str(archive.resolve())],env)
        inventory={}
        for table in CORE:
            present=run(bin_dir,'psql',['-XAt','--dbname',disposable,'-c',f"SELECT to_regclass('{schema}.{table}') IS NOT NULL"],env)
            if present=='t':
                inventory[table]=int(run(bin_dir,'psql',['-XAt','--dbname',disposable,'-c',f'SELECT count(*) FROM "{schema}"."{table}"'],env))
        if not inventory.get('rr_routes') or not inventory.get('rr_dataset_versions'):
            raise RuntimeError('Restore is missing the route catalog or dataset versions.')
        verified_files = 0
        missing_files = []
        snapshots = Path(__file__).resolve().parents[1]/'data/app/monitor_snapshots'
        allowed = {'snapshot.json','daily_history.csv','hourly_history.csv','forecast.json','manifest.json'}
        with ZipFile(output/'snapshot-files.zip','w',ZIP_DEFLATED) as files:
            restored_files = run(bin_dir,'psql',['-XAt','--dbname',disposable,'-c',
                f'SELECT row_to_json(r) FROM (SELECT id,file_hashes FROM "{schema}".rr_monitor_snapshots) r'],env) if 'rr_monitor_snapshots' in inventory else ''
            for line in restored_files.splitlines():
                row=json.loads(line)
                snapshot_id=str(UUID(row['id']))
                for name,expected in row['file_hashes'].items():
                    if name not in allowed:
                        raise ValueError('Archive contains an unexpected snapshot file name.')
                    path=snapshots/snapshot_id/name
                    if not path.is_file():
                        missing_files.append(f'{snapshot_id}/{name}')
                        continue
                    content=path.read_bytes()
                    if hashlib.sha256(content).hexdigest()!=expected:
                        missing_files.append(f'{snapshot_id}/{name} (fingerprint mismatch)')
                        continue
                    files.writestr(f'monitor_snapshots/{snapshot_id}/{name}',content)
                    verified_files+=1
    finally:
        run(bin_dir,'dropdb',[disposable],env)
    with archive.open('rb') as f:
        fingerprint=hashlib.file_digest(f,'sha256').hexdigest()
    result={'verified_at':datetime.now(timezone.utc).isoformat(),'archive':'planning.pgdump',
            'sha256':fingerprint,'restored_counts':inventory,
            'snapshot_files_verified':verified_files,'snapshot_files_missing_or_invalid':missing_files,
            'scope':'Database restored. Matching snapshot files exported with verified fingerprints. Back up model artifacts and configuration separately.'}
    (output/'restore-report.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(result,indent=2))

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pg-bin',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    drill(args.pg_bin,args.output)
