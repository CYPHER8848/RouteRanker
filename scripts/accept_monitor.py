"""Browser checks for graph-first playback, hour controls and separate evidence files."""
from pathlib import Path
import csv
import hashlib
import json
from zipfile import ZipFile
from playwright.sync_api import expect, sync_playwright
from browser_acceptance import button, open_workspace

OUT=Path('reports/monitor_acceptance');OUT.mkdir(exist_ok=True)
with sync_playwright() as w:
    browser, page, errors = open_workspace(w, width=1500)
    page.get_by_role('heading',name='Playback controls',exact=True).wait_for()
    page.get_by_role('heading',name='Boardings and prior weekday median',exact=True).wait_for()
    assert page.locator('table:visible').count()==0
    assert not page.get_by_role('alert').count(),page.get_by_role('alert').all_text_contents()
    hourly = page.get_by_role('group',name='Hourly evidence display')
    button(hourly,'Table').click()
    hourly_table = page.get_by_role('table',name='Hourly ridership and scheduled service')
    expect(hourly_table.locator('tbody tr')).to_have_count(24)
    button(hourly_table,'Inspect 08:00').click()
    expect(page.get_by_label('Inspect source hour')).to_have_value('8')
    button(page,'Ridership trends').click()
    expect(page.get_by_role('table',name='Seven day ridership comparison').locator('tbody tr')).to_have_count(7)
    button(page.get_by_role('group',name='Trend display'),'Chart').click()
    button(page,'Hour review').click()
    with page.expect_response(lambda r:'/api/monitor-snapshots' in r.url and r.request.method=='POST',timeout=120000) as response:
        page.get_by_role('button',name='Save 14-day snapshot',exact=True).click()
    saved=response.value.json();assert response.value.status==201,saved
    assert len(saved['daily_history'])==14 and len(saved['last_seven_days'])==7
    assert 'actual' not in saved['next_day_forecast']
    page.get_by_role('heading',name='Two weeks of evidence, kept separately.',exact=True).wait_for(timeout=120000)
    page.screenshot(path=str(OUT/'monitor.png'),full_page=True)
    with page.expect_download(timeout=60000) as download:
        page.get_by_role('link',name='Download snapshot ZIP',exact=True).click()
    download.value.save_as(OUT/'monitor_snapshot.zip')
    with ZipFile(OUT/'monitor_snapshot.zip') as archive:
        manifest=json.loads(archive.read('manifest.json'))
        for name,digest in manifest['files'].items():assert hashlib.sha256(archive.read(name)).hexdigest()==digest
        daily=list(csv.DictReader(archive.read('daily_history.csv').decode().splitlines()))
        hourly=list(csv.DictReader(archive.read('hourly_history.csv').decode().splitlines()))
        assert len(daily)==14
        assert all(int(row['hour'])<saved['context']['completed_hours'] for row in hourly if row['source_date']==saved['context']['source_date'])
    page.get_by_text('Playback dates and speed',exact=True).click()
    page.get_by_label('Seconds per replay hour').select_option('2')
    with page.expect_response(lambda r:'/api/monitor-snapshots' in r.url and r.request.method=='POST',timeout=120000):
        page.get_by_role('button',name='Restart day at 00:00',exact=True).click()
    page.get_by_text('Updating playback evidence...',exact=True).wait_for(state='hidden',timeout=120000)
    with page.expect_response(lambda r:'/api/monitor-snapshots' in r.url and r.request.method=='POST',timeout=120000) as response:
        page.get_by_role('button',name='Next hour',exact=True).click()
    assert response.value.json()['context']['completed_hours']==1
    page.get_by_text('Updating playback evidence...',exact=True).wait_for(state='hidden',timeout=120000)
    page.get_by_role('button',name='Start hourly playback',exact=True).click()
    page.get_by_role('button',name='Pause playback',exact=True).wait_for(timeout=120000)
    page.get_by_text('00:00–02:00',exact=True).wait_for(timeout=120000)
    page.get_by_role('button',name='Pause playback',exact=True).click()
    page.set_viewport_size({'width':390,'height':844});page.screenshot(path=str(OUT/'mobile.png'),full_page=True)
    assert not errors,errors
    browser.close()
(OUT/'browser_acceptance.json').write_text(json.dumps({'passed':True,'graph_first_no_visible_tables':True,
    'daily_days':7,'rolling_history_days':14,'hours_hidden_until_replayed':True,'forecast_actual_hidden':True,
    'zip_hashes_verified':True,'manual_hour_step':True,'automatic_playback_and_pause':True,
    'hourly_table_rows':24,'seven_day_table_rows':7,'hour_selection':True,
    'javascript_errors':errors,'snapshot_directory':saved['snapshot']['directory']},indent=2))
print('Graph-first monitoring, playback and 14-day export acceptance passed')
