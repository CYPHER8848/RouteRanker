"""Verify the packaged planner: menus, forecasts, timetable arithmetic and recovery.

Run against an initialized, running application. The forecast request is idempotent;
the timetable draft stays in memory and is not published or saved.
"""
import csv
from datetime import datetime, timezone
import json
from math import isclose
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from browser_acceptance import UI_URL, api, button, open_workspace

OUT = Path('reports/release_acceptance')
OUT.mkdir(parents=True, exist_ok=True)


def main():
    report = {'started_at': datetime.now(timezone.utc).isoformat(), 'passed': False, 'checks': []}
    (OUT/'result.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    with sync_playwright() as runner:
        browser, page, errors = open_workspace(runner)
        def checked(name):
            report['checks'].append(name)
            print('PASS:', name, flush=True)
        def navigate(group, view):
            button(page.get_by_role('navigation', name='Main menu', exact=True), group).click()
            button(page.get_by_role('navigation', name=group+' views', exact=True), view).click()
        try:
            expect(page.get_by_label('Selected route', exact=True).locator('option')).to_have_count(41)
            expect(page.get_by_text('Mean daily boardings', exact=True)).to_be_visible()
            page.screenshot(path=str(OUT/'route-review.png'), full_page=True)
            checked('Route catalog and daily summary')

            # Settings should behave as a dismissible menu, including keyboard exit.
            page.locator('.route-tools > summary').click()
            expect(page.get_by_label('Analysis mode')).to_be_visible()
            page.keyboard.press('Escape')
            expect(page.get_by_label('Analysis mode')).not_to_be_visible()
            checked('Settings keyboard dismissal')

            navigate('Monitor', 'Service planning')
            expect(page.get_by_label('Headway in minutes')).to_be_visible()
            page.get_by_label('Headway in minutes').fill('10')
            button(page.get_by_role('navigation', name='Schedule detail'), 'Indicators').click()
            expect(page.get_by_role('heading', name='Production and costs', exact=True)).to_be_visible()
            button(page.get_by_role('group', name='Indicator display'), 'Graph').click()
            expect(page.locator('.timetable-indicator-graphs > section')).to_have_count(8)
            expect(page.locator('.timetable-indicator-graphs i[data-series="Proposal"]')).to_have_count(8)
            page.get_by_text('Cost assumptions', exact=True).click()
            expect(page.get_by_label('Time cost per service hour (USD)', exact=True)).to_have_value('110')
            page.get_by_label('Time cost per service hour (USD)', exact=True).fill('120')
            page.get_by_label('Distance cost per km (USD)', exact=True).fill('3')
            with page.expect_download() as pending:
                button(page, 'Export comparison').click()
            target = OUT/'timetable-comparison.csv'
            pending.value.save_as(target)
            with target.open(encoding='utf-8-sig', newline='') as stream:
                values = {row['measure']: row for row in csv.DictReader(stream)}
            assert len(values) == 8
            for version in ('baseline', 'proposal'):
                assert isclose(float(values['Time cost (USD)'][version]), 120*float(values['Running hours'][version]))
                assert isclose(float(values['Distance cost (USD)'][version]), 3*float(values['Service km'][version]))
                assert isclose(float(values['Total cost (USD)'][version]), float(values['Time cost (USD)'][version])+float(values['Distance cost (USD)'][version]))
            page.screenshot(path=str(OUT/'timetable-indicators.png'), full_page=True)
            button(page.get_by_role('group', name='Indicator display'), 'Table').click()
            expect(page.locator('.timetable-main table tbody tr')).to_have_count(8)
            checked('Timetable bar/table views, editable rates and exported arithmetic')

            navigate('Plan', 'Forecast')
            expect(page.get_by_role('tab', name='Forecast', exact=True)).to_be_visible()
            page.get_by_role('tab', name='Forecast', exact=True).focus()
            page.keyboard.press('End')
            expect(page.get_by_role('tab', name='Validation and scores', exact=True)).to_be_focused()
            expect(page.get_by_role('tab', name='Validation and scores', exact=True)).to_have_attribute('aria-selected', 'true')
            page.keyboard.press('Home')
            expect(page.get_by_role('tab', name='Forecast', exact=True)).to_be_focused()
            checked('Forecast panels support keyboard navigation')

            with page.expect_response(lambda response: response.url.endswith('/api/forecasts') and response.request.method=='POST') as pending:
                button(page, 'Generate forecast').click()
            assert pending.value.ok
            forecast = pending.value.json()
            assert forecast['route']=='M34+' and forecast['target_date']=='2026-07-21'
            assert forecast['prediction'] is not None
            expect(page.get_by_role('heading', name='Forecast for M34+ on 2026-07-21')).to_be_visible()
            page.get_by_label('Forecast date', exact=True).fill('2026-07-22')
            expect(page.get_by_role('heading', name='Forecast for M34+ on 2026-07-21')).to_have_count(0)
            checked('Forecast matches selected route/date and clears on date change')

            navigate('Plan', 'Compare routes')
            expect(page.get_by_label('Period start', exact=True)).to_be_visible()
            expect(page.get_by_role('table', name='Route comparison on shared eligible dates')).to_be_visible()
            page.get_by_label('Compare with', exact=True).select_option('M34+')
            expect(page.get_by_text('Choose a different route', exact=False)).to_be_visible()
            expect(button(page, 'Download comparison CSV')).to_have_count(0)
            checked('Comparison dates visible and self-comparison prevented')

            navigate('Plan', 'Clustering')
            expect(page.get_by_role('region', name='KMeans cluster scatter chart')).to_be_visible()
            page.get_by_role('tab', name='Cluster assignments', exact=True).click()
            expect(page.get_by_role('tabpanel', name='Cluster assignments', exact=True).get_by_role('table')).to_be_visible()
            checked('Plan clustering chart and assignments')

            for view in ('Route audit', 'Review priorities', 'Route detail', 'Replay'):
                navigate('Evidence', view)
                expect(page.get_by_role('heading', level=1, name=view, exact=True)).to_be_visible()
                expect(page.get_by_role('status', name='Loading verified records')).to_have_count(0)
                expect(page.get_by_role('alert')).to_have_count(0)
            checked('Evidence menu and all four workspaces')

            navigate('Monitor', 'Live service')
            expect(page.get_by_role('heading', level=1, name='Live service', exact=True)).to_be_visible()
            checked('Live workspace opens with optional-feed state')

            navigate('Monitor', 'Route review')
            page.set_viewport_size({'width': 390, 'height': 844})
            expect(page.get_by_label('Workspace view', exact=True)).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Mobile page overflows horizontally'
            page.screenshot(path=str(OUT/'mobile-review.png'), full_page=True)
            page.get_by_label('Workspace view', exact=True).select_option('Forecasts')
            expect(page.get_by_label('Forecast date', exact=True)).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Mobile forecast overflows horizontally'
            page.screenshot(path=str(OUT/'mobile-forecast.png'), full_page=True)
            checked('Mobile navigation and no page-level horizontal overflow')

            page.set_viewport_size({'width': 1440, 'height': 1000})
            page.route('**/api/routes', lambda route: route.fulfill(status=503, content_type='application/json', body='{"detail":"Temporary outage"}'))
            page.goto(UI_URL, wait_until='domcontentloaded')
            expect(button(page, 'Retry')).to_be_visible()
            page.unroute('**/api/routes')
            button(page, 'Retry').click()
            expect(page.get_by_label('Selected route', exact=True).locator('option')).to_have_count(41)
            checked('Route loading recovers after temporary API failure')
            assert not errors, errors
            report.update(passed=True, javascript_errors=errors, health=api('health'))
        finally:
            report['finished_at'] = datetime.now(timezone.utc).isoformat()
            if not report['passed']:
                page.screenshot(path=str(OUT/'failure.png'), full_page=True)
            (OUT/'result.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
            browser.close()
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
