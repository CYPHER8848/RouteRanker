"""Browser and API acceptance for observed hourly planning evidence."""
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
import json
from browser_acceptance import api, button, open_workspace
out=Path('reports/hourly_planning');out.mkdir(parents=True,exist_ok=True)
data=api('routes/M34%2B/hourly?start_date=2026-07-06&end_date=2026-09-27&minimum_days=5')
assert len(data['profile'])==24 and len(data['heatmap'])==168
assert data['summary']['peak_hour'] is not None
with sync_playwright() as w:
 browser,p,errors=open_workspace(w)
 button(p,'Ridership trends').click()
 p.get_by_role('heading',name='Period average by hour',exact=True).wait_for()
 assert not p.get_by_role('alert').count()
 p.locator('.hour-inspector .recharts-bar-rectangle').first.wait_for()
 p.screenshot(path=str(out/'hourly_overview.png'),full_page=True)
 button(p.get_by_role('group',name='Period average display'),'Table').click()
 expect(p.get_by_role('table',name='Period average hourly ridership').locator('tbody tr')).to_have_count(24)
 p.get_by_text('More hourly analysis and downloads',exact=True).click()
 expect(p.locator('.hourly-heatmap tbody td')).to_have_count(168)
 with p.expect_download() as download:p.get_by_role('button',name='Download hourly evidence',exact=True).click()
 download.value.save_as(out/'hourly_evidence.json');evidence=json.loads((out/'hourly_evidence.json').read_text());assert evidence['context']['route']=='M34+'
 button(p,'Period filters').click()
 with p.expect_response(lambda r:'/hourly?' in r.url and 'day_type=Sunday' in r.url):
  p.get_by_label('Period day type',exact=True).select_option('Sunday')
 p.get_by_text('Loading hourly evidence...',exact=True).wait_for(state='hidden',timeout=120000);assert not p.get_by_role('alert').count()
 p.get_by_label('Period start',exact=True).fill('2025-01-01')
 p.get_by_label('Period end',exact=True).fill('2025-01-31')
 p.get_by_role('heading',name='No hourly evidence for this selection',exact=True).wait_for(timeout=120000)
 assert not errors,errors;browser.close()
(out/'browser_acceptance.json').write_text(json.dumps({'hours':24,'heatmap_cells':168,'zero_filling':False,'download_verified':True,'empty_period_verified':True,'javascript_errors':errors,'summary':data['summary']},indent=2));print(json.dumps(data['summary'],indent=2));print('Hourly browser acceptance passed')
