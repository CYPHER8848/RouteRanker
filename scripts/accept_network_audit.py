"""Network-audit UI, save/export and replay availability acceptance."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
from browser_acceptance import api, button, open_workspace
out=Path('reports/network_audit');out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as w:
 b,p,errors=open_workspace(w,width=1500)
 p.get_by_role('button',name='Service',exact=True).click()
 p.get_by_role('heading',name='1. Demand audit',exact=True).wait_for(timeout=120000)
 assert not p.get_by_role('alert').count();assert p.locator('.audit-check').count()==13
 p.screenshot(path=str(out/'network_audit.png'),full_page=True)
 with p.expect_response(lambda r:r.url.endswith('/api/network-audits') and r.request.method=='POST',timeout=120000) as response:
  p.get_by_role('button',name='Save audit snapshot',exact=True).click()
 assert response.value.status==201,response.value.text();saved=response.value.json()
 p.get_by_text('Saved audit: '+saved['id'],exact=True).wait_for()
 with p.expect_download() as download:p.get_by_role('button',name='Download audit evidence',exact=True).click()
 download.value.save_as(out/'audit_evidence.json');export=json.loads((out/'audit_evidence.json').read_text())
 assert export['id']==saved['id'] and export['evidence_sha256']==saved['evidence_sha256']
 assert any(x['id']==saved['id'] for x in api('network-audits')['items'])
 button(p,'Period filters').click()
 p.get_by_label('Period start',exact=True).fill('2025-01-01')
 p.get_by_label('Period end',exact=True).fill('2025-01-31')
 p.get_by_text('No eligible scheduled patterns for the selected period and clock.',exact=True).wait_for(timeout=120000)
 assert not p.get_by_role('alert').count();assert not errors,errors;b.close()
session=api('replays',{'start_date':'2026-06-01','end_date':'2026-07-31','speed_seconds':5})
replay=api('routes/M34%2B/audit?start_date=2026-05-01&end_date=2026-06-01&session_id='+session['id'])
assert replay['coverage']['pairs']==[]
assert replay['context']['observations_effective_end']=='2026-05-17'
assert replay['context']['schedules_effective_end']=='2026-06-01'
report={'checks':13,'save_and_export':True,'saved_audit_id':saved['id'],'empty_period':True,'replay_future_structure_withheld':True,'javascript_errors':errors,'status_counts':saved['status_counts'],'schedule_summary':saved['schedule']['summary']}
(out/'browser_acceptance.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2))
