"""Browser acceptance for capability evidence, evaluation diagnostics and scenario units."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright
from browser_acceptance import api, button, open_workspace

OUT = Path('reports/specification_acceptance')
OUT.mkdir(exist_ok=True)

with sync_playwright() as w:
    browser, page, errors = open_workspace(w,width=1500)
    button(page,'Ridership trends').click()
    page.get_by_text('Capabilities and evidence boundaries',exact=True).first.click()
    page.get_by_role('heading',name='Capabilities and evidence boundaries',exact=True).wait_for(timeout=120000)
    assert page.get_by_text('No observed vehicle/segment occupancy, alightings or capacity labels.',exact=True).is_visible()
    page.get_by_role('button',name='Forecast',exact=True).click()
    page.get_by_text('Model validation and error breakdowns',exact=True).click()
    page.get_by_role('heading',name='Evaluation coverage and diagnostics',exact=True).wait_for(timeout=120000)
    assert page.get_by_role('heading',name='Day-type errors',exact=True).is_visible()
    assert page.get_by_role('heading',name='Demand-level errors',exact=True).is_visible()
    assert page.get_by_role('heading',name='Route errors',exact=True).is_visible()
    assert page.get_by_text('2,501',exact=True).count() > 0
    page.screenshot(path=str(OUT/'evaluation.png'),full_page=True)
    with page.expect_download(timeout=60000) as download:
        page.get_by_role('link',name='Download evaluation evidence',exact=True).click()
    download.value.save_as(OUT/'evaluation_download.json')
    saved=json.loads((OUT/'evaluation_download.json').read_text())
    assert saved['status']=='available' and saved['report']['validation']['candidate_population_identical']
    page.get_by_role('combobox',name='Evaluation partition',exact=True).select_option('validation')
    assert page.get_by_text('1,927',exact=True).count() > 0
    assert page.get_by_text('1,353',exact=True).count() > 0
    assert page.get_by_text('574',exact=True).count() > 0
    page.get_by_role('button',name='Scenarios',exact=True).click()
    page.locator('label').filter(has_text='Baseline date').locator('input').fill('2026-07-06')
    page.get_by_role('button',name='Calculate and save scenario',exact=True).click()
    page.get_by_text('Service frequency review',exact=False).first.wait_for(timeout=120000)
    page.get_by_text('assumed service-hour exposure per departure:',exact=False).first.wait_for(timeout=120000)
    assert not page.get_by_role('alert').count(),page.get_by_role('alert').all_text_contents()
    assert not errors,errors
    browser.close()
assert api('data/capabilities')['scope']['operational_acceptance']=='not_accepted'
(OUT/'browser_acceptance.json').write_text(json.dumps({'passed':True,'capabilities':True,
    'evaluation_breakdowns':True,'evidence_download':True,'validation_partition':True,
    'scenario_exposure_units':True,'javascript_errors':errors},indent=2))
print('Capability, evaluation and scenario browser acceptance passed')
