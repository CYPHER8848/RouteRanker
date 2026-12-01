from pathlib import Path
from datetime import date,datetime,timezone
import sys,json,hashlib
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from backend.db import connection
from backend import service
from backend.network_audit import audit

def main():
    with connection() as conn:
        report=audit(conn,'M34+',date(2026,7,6),date(2026,9,27),'All',5,60,1,.3,service.context(conn))
    folder=ROOT/'data/processed/new_york/network_audit';folder.mkdir(parents=True,exist_ok=True)
    name=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')+'_M34.json';path=folder/name
    content=json.dumps(report,indent=2);path.write_text(content,encoding='utf-8')
    (folder/'example_index.json').write_text(json.dumps({'file':name,'sha256':hashlib.sha256(path.read_bytes()).hexdigest()},indent=2),encoding='utf-8')
    print(json.dumps({'route':report['route'],'status_counts':report['status_counts'],'schedule':report['schedule']['summary'],'overlap_pairs':len(report['coverage']['pairs']),'file':name},indent=2))
if __name__=='__main__':main()
