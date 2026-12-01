"""PostgreSQL integration checks for release boundaries and immutable planning records.

Uses a temporary schema in the configured local database; source data is not modified.
Run: python -m unittest discover -s tests -p test_api.py -v
"""
from datetime import date, timedelta
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from backend.db import connection, database_url, initialize
from backend.main import app
from backend import forecast_provider


class PlanningAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.schema = 'rr_test_' + uuid4().hex
        cls.previous_schema = os.environ.get('ROUTER_DB_SCHEMA')
        with psycopg.connect(database_url(), connect_timeout=5) as conn:
            conn.execute(sql.SQL('CREATE SCHEMA {}').format(sql.Identifier(cls.schema)))
        os.environ['ROUTER_DB_SCHEMA'] = cls.schema
        with connection() as conn:
            initialize(conn)
            conn.execute('INSERT INTO rr_dataset_versions VALUES (%s,now(),%s)',
                         ('fixture', Jsonb({'scope': 'isolated test fixture', 'routes': 2})))
            conn.execute("INSERT INTO rr_settings VALUES ('current_data_version','fixture')")
            conn.execute("INSERT INTO rr_routes VALUES ('fixture','M1','Fixture one'),('fixture','M2','Fixture two')")
            conn.execute('INSERT INTO rr_models VALUES (%s,%s,%s)',
                         (forecast_provider.MODEL_ID, 'fixture', Jsonb(forecast_provider.MODEL_METADATA)))
            start = date(2026, 1, 1)
            rows = []
            for route, count in [('M1', 100), ('M2', 200)]:
                for step in range(243):
                    day = start + timedelta(days=step)
                    day_type = 'Weekday' if day.weekday() < 5 else ('Saturday' if day.weekday() == 5 else 'Sunday')
                    rows.append(('fixture', route, day, count, count, day_type, 10, 20, True, True,
                                 'manhattan_20251230', 'manhattan_20251230', Jsonb({})))
            with conn.cursor() as cur:
                cur.executemany('INSERT INTO rr_daily VALUES (' + ','.join(['%s'] * 13) + ')', rows)
            conn.execute("INSERT INTO rr_profiles VALUES ('fixture','M1','future','2026-07-01','2026-07-31',%s)",
                         (Jsonb({'group_id': 0, 'grouping_status': 'exploratory_only'}),))
            conn.execute("INSERT INTO rr_geometry VALUES ('fixture','M1','future','2026-09-04',%s)", (Jsonb([]),))
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        if cls.previous_schema is None:
            os.environ.pop('ROUTER_DB_SCHEMA', None)
        else:
            os.environ['ROUTER_DB_SCHEMA'] = cls.previous_schema
        assert cls.schema.startswith('rr_test_') and len(cls.schema) == 40
        with psycopg.connect(database_url(), connect_timeout=5) as conn:
            conn.execute(sql.SQL('DROP SCHEMA {} CASCADE').format(sql.Identifier(cls.schema)))

    def session(self, **kwargs):
        response = self.client.post('/api/replays', json=kwargs)
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_hourly_profiles_enforce_replay_release(self):
        with connection() as conn:
            for day,count in [('2026-05-17',1),('2026-06-01',1000)]:
                for hour in range(24):
                    conn.execute("INSERT INTO rr_hourly VALUES ('fixture','M1',%s,%s,%s,%s,2,1,true,'manhattan_20251230','manhattan_20251230') ON CONFLICT DO NOTHING",(day,hour,count,count))
        session=self.session()
        params={'start_date':'2026-05-01','end_date':'2026-06-01','minimum_days':1,'session_id':session['id']}
        result=self.client.get('/api/routes/M1/hourly',params=params)
        self.assertEqual(result.status_code,200,result.text)
        body=result.json();self.assertEqual(body['summary']['observed_dates'],1)
        self.assertTrue(all(x['mean_boardings']==1 for x in body['profile']))
        self.assertEqual(body['context']['effective_end'],'2026-05-17')
        with connection() as conn:conn.execute("DELETE FROM rr_hourly WHERE data_version='fixture'")

    def test_network_audit_withholds_future_schedules_and_structure(self):
        fixture_pattern=lambda direction,day,snapshot:dict(direction_id=int(direction),origin_stop_id='A',pattern_id='p',service_date=day,scheduled_departures=5,first_departure_seconds=18000,last_departure_seconds=36000,max_headway_minutes=20,median_headway_minutes=20,mean_headway_minutes=20,headway_std_minutes=5,source_snapshot=snapshot,partial_calendar_review=False)
        with connection() as conn:
            for direction,day,snapshot in [('0','2026-05-10','manhattan_20251230'),('1','2026-05-11','manhattan_20260601')]:
                payload=fixture_pattern(direction,day,snapshot)
                conn.execute("INSERT INTO rr_audit_patterns VALUES ('fixture','M1',%s,%s,'A','p',%s)",(day,direction,Jsonb(payload)))
            conn.execute("INSERT INTO rr_audit_overlap VALUES ('fixture','M1','M2','2026-09-04',%s)",(Jsonb({'route_a':'M1','route_b':'M2','shared_stop_ids':2,'a_only_stop_ids':1,'b_only_stop_ids':3,'jaccard':.4,'snapshot_id':'manhattan_20260903'}),))
        session=self.session()
        response=self.client.get('/api/routes/M1/audit',params={'start_date':'2026-05-01','end_date':'2026-06-10','minimum_days':1,'session_id':session['id']})
        self.assertEqual(response.status_code,200,response.text)
        report=response.json();self.assertEqual(len(report['schedule']['patterns']),1)
        self.assertEqual(report['schedule']['patterns'][0]['direction_id'],'0')
        self.assertEqual(report['coverage']['pairs'],[])
        self.assertEqual(report['context']['observations_effective_end'],'2026-05-17')
        self.assertEqual(report['context']['schedules_effective_end'],'2026-06-01')
        with connection() as conn:
            conn.execute("DELETE FROM rr_audit_patterns WHERE data_version='fixture'")
            conn.execute("DELETE FROM rr_audit_overlap WHERE data_version='fixture'")

    def test_saved_network_audit_is_versioned_and_append_only(self):
        import hashlib,json
        session=self.session()
        request={'route':'M1','start_date':'2026-05-01','end_date':'2026-06-01','minimum_days':1,'session_id':session['id']}
        response=self.client.post('/api/network-audits',json=request);self.assertEqual(response.status_code,201,response.text)
        first=response.json();second=self.client.post('/api/network-audits',json=request).json()
        self.assertNotEqual(first['id'],second['id'])
        content={k:v for k,v in first.items() if k!='evidence_sha256'}
        self.assertEqual(first['evidence_sha256'],hashlib.sha256(json.dumps(content,sort_keys=True,separators=(',',':')).encode()).hexdigest())
        items=self.client.get('/api/network-audits',params={'session_id':session['id']}).json()['items']
        self.assertTrue(any(x['id']==first['id'] and x['evidence_sha256']==first['evidence_sha256'] for x in items))
        other=self.session();self.assertEqual(self.client.get('/api/network-audits',params={'session_id':other['id']}).json()['items'],[])
        downloaded=self.client.get('/api/network-audits/'+first['id']+'/download',params={'session_id':session['id']})
        self.assertEqual(downloaded.status_code,200,downloaded.text)
        self.assertIn('attachment',downloaded.headers['content-disposition'])
        self.assertEqual(downloaded.json()['evidence_sha256'],first['evidence_sha256'])
        self.assertEqual(self.client.get('/api/network-audits/'+first['id']+'/download',params={'session_id':other['id']}).status_code,404)


    def test_network_audit_rejects_invalid_rules(self):
        self.assertEqual(self.client.get('/api/routes/M1/audit',params={'gap_limit_minutes':0}).status_code,422)
        self.assertEqual(self.client.get('/api/routes/M1/audit',params={'day_type':'Holiday'}).status_code,422)
        self.assertEqual(self.client.post('/api/network-audits',json={'route':'M1','overlap_limit':2}).status_code,422)

    def test_history_rankings_and_comparison_enforce_release(self):
        session = self.session()
        params = {'session_id': session['id'], 'start_date': '2026-05-01', 'end_date': '2026-07-31'}
        result = self.client.get('/api/routes/M1/history', params=params).json()
        self.assertEqual(max(x['date'] for x in result['items']), '2026-05-17')
        self.assertEqual(result['context']['mode'], 'replay')
        result = self.client.get('/api/rankings', params={**params, 'minimum_days': 1}).json()
        self.assertEqual({x['observed_days'] for x in result['items']}, {17})
        result = self.client.get('/api/routes/compare', params={**params, 'routes': 'M1,M2'}).json()
        self.assertEqual(result['context']['common_days'], 17)
        self.assertEqual(result['items'][0]['mean_daily_rides'], 100)

    def test_forecast_idempotency_and_delayed_actual(self):
        session = self.session()
        request = {'route': 'M1', 'target_date': '2026-06-01', 'session_id': session['id']}
        first = self.client.post('/api/forecasts', json=request).json()
        self.assertEqual(first['actual'], None)
        self.assertTrue(all(x['date'] <= '2026-05-17' for x in first['inputs']))
        second = self.client.post('/api/forecasts', json=request).json()
        self.assertEqual(first['id'], second['id'])
        self.assertEqual(first['prediction'], second['prediction'])
        self.client.post(f"/api/replays/{session['id']}/control", json={'action': 'advance', 'days': 15})
        rows = self.client.get('/api/forecasts', params={'session_id': session['id'], 'route': 'M1'}).json()['items']
        revealed = next(x for x in rows if x['id'] == first['id'])
        self.assertEqual(revealed['actual'], 100)
        self.assertEqual(revealed['prediction'], first['prediction'])
        self.assertEqual(revealed['inputs_sha256'], first['inputs_sha256'])

    def test_future_profile_and_map_are_withheld(self):
        session = self.session()
        params = {'session_id': session['id']}
        self.assertEqual(self.client.get('/api/route-groups', params=params).json()['items'], [])
        self.assertEqual(self.client.get('/api/routes/M1/geometry', params=params).json()['status'], 'unavailable')
        self.assertTrue(self.client.get('/api/route-groups').json()['items'])

    def test_reset_preserves_audit_and_creates_new_identity(self):
        first = self.session()
        old = self.client.get('/api/forecasts', params={'session_id': first['id']}).json()['items']
        reset = self.client.post(f"/api/replays/{first['id']}/control", json={'action': 'reset'}).json()
        self.assertNotEqual(first['id'], reset['id'])
        self.assertEqual(reset['parent_session_id'], first['id'])
        self.assertEqual(reset['virtual_date'], '2026-06-01')
        retained = self.client.get('/api/forecasts', params={'session_id': first['id']}).json()['items']
        self.assertEqual([x['id'] for x in old], [x['id'] for x in retained])

    def test_running_clock_advances_and_pause_stops_it(self):
        session = self.session(speed_seconds=1)
        self.client.post(f"/api/replays/{session['id']}/control", json={'action': 'start'})
        with connection() as conn:
            conn.execute("UPDATE rr_replays SET wall_anchor=now()-interval '2.1 seconds' WHERE id=%s", (session['id'],))
        result = self.client.get(f"/api/replays/{session['id']}").json()
        self.assertGreaterEqual(result['virtual_date'], '2026-06-03')
        paused = self.client.post(f"/api/replays/{session['id']}/control", json={'action': 'pause'}).json()
        with connection() as conn:
            conn.execute("UPDATE rr_replays SET wall_anchor=now()-interval '10 seconds' WHERE id=%s", (session['id'],))
        self.assertEqual(self.client.get(f"/api/replays/{session['id']}").json()['virtual_date'], paused['virtual_date'])

    def test_unreleased_observation_scenario_rejected(self):
        session = self.session()
        request = {'route': 'M1', 'date': '2026-06-01', 'proposed_trips': 12, 'session_id': session['id']}
        self.assertEqual(self.client.post('/api/scenarios', json=request).status_code, 422)

    def test_zero_service_scenario_and_source_immutability(self):
        request = {'route': 'M1', 'date': '2026-06-01', 'proposed_trips': 0}
        response = self.client.post('/api/scenarios', json=request)
        self.assertEqual(response.status_code, 201, response.text)
        body = response.json()
        self.assertEqual(body['baseline']['scheduled_trips'], 10)
        self.assertEqual(body['proposed']['scheduled_hours'], 0)
        self.assertIsNone(body['proposed']['rides_per_trip'])
        self.assertIsNone(body['proposed']['rides_per_hour'])
        self.assertEqual(body['baseline']['rides'], body['proposed']['rides'])
        with connection() as conn:
            self.assertEqual(conn.execute("SELECT scheduled_trips FROM rr_daily WHERE data_version='fixture' AND route='M1' AND date='2026-06-01'").fetchone()['scheduled_trips'], 10)

    def test_forecast_scenario_uses_same_session_and_versions(self):
        session, other = self.session(), self.session()
        forecast = self.client.post('/api/forecasts', json={'route': 'M1', 'target_date': '2026-06-01', 'session_id': session['id']}).json()
        request = {'route': 'M1', 'date': '2026-06-01', 'proposed_trips': 12, 'demand_source': 'forecast',
                   'forecast_id': forecast['id'], 'session_id': session['id']}
        result = self.client.post('/api/scenarios', json=request)
        self.assertEqual(result.status_code, 201, result.text)
        body = result.json()
        self.assertEqual(body['forecast_id'], forecast['id'])
        self.assertEqual(body['model_version'], forecast['model_version'])
        self.assertEqual(body['proposed']['scheduled_hours'], 24)
        request['session_id'] = other['id']
        self.assertEqual(self.client.post('/api/scenarios', json=request).status_code, 422)

    def test_invalid_dates_counts_routes_and_future_forecast(self):
        self.assertEqual(self.client.post('/api/replays', json={'start_date': '2026-08-01'}).status_code, 422)
        self.assertEqual(self.client.get('/api/routes/missing/history').status_code, 404)
        self.assertEqual(self.client.get('/api/routes/compare', params={'routes': 'M1,M1'}).status_code, 422)
        self.assertEqual(self.client.get('/api/rankings', params={'minimum_days': 0}).status_code, 422)
        self.assertEqual(self.client.post('/api/scenarios', json={'route': 'M1', 'date': '2026-06-01', 'proposed_trips': -1}).status_code, 422)
        session = self.session()
        self.assertEqual(self.client.post('/api/forecasts', json={'route': 'M1', 'target_date': '2026-06-02', 'session_id': session['id']}).status_code, 422)

    def test_ratio_of_sums_and_minimum_days(self):
        params = {'start_date': '2026-06-01', 'end_date': '2026-06-05', 'minimum_days': 5, 'metric': 'rides_per_hour'}
        result = self.client.get('/api/rankings', params=params).json()
        self.assertEqual(result['items'][0]['route'], 'M2')
        self.assertEqual(result['items'][0]['value'], 10)
        params['minimum_days'] = 6
        self.assertFalse(any(x['eligible'] for x in self.client.get('/api/rankings', params=params).json()['items']))

    def test_positive_demand_zero_service_is_excluded_from_ratios(self):
        with connection() as conn:
            conn.execute("UPDATE rr_daily SET scheduled_trips=0,scheduled_hours=0 WHERE data_version='fixture' AND route='M2' AND date='2026-06-03'")
        params = {'start_date': '2026-06-01', 'end_date': '2026-06-05', 'minimum_days': 4, 'metric': 'rides_per_hour'}
        row = next(x for x in self.client.get('/api/rankings', params=params).json()['items'] if x['route'] == 'M2')
        self.assertEqual(row['observed_days'], 5)
        self.assertEqual(row['matched_days'], 4)
        self.assertEqual(row['value'], 10)
        with connection() as conn:
            conn.execute("UPDATE rr_daily SET scheduled_trips=10,scheduled_hours=20 WHERE data_version='fixture' AND route='M2' AND date='2026-06-03'")

    def test_capture_day_schedule_is_not_assumed_available_at_midnight(self):
        from backend.service import schedule_for
        with connection() as conn:
            conn.execute("UPDATE rr_daily SET schedule_snapshot='manhattan_20260601' WHERE data_version='fixture' AND route='M2' AND date='2026-06-01'")
            withheld = schedule_for(conn, 'fixture', 'M2', date(2026, 6, 1), date(2026, 6, 1))
            self.assertFalse(withheld['schedule_eligible'])
            self.assertIsNone(withheld['scheduled_trips'])
            conn.execute("UPDATE rr_daily SET schedule_snapshot='manhattan_20251230' WHERE data_version='fixture' AND route='M2' AND date='2026-06-01'")

    def test_model_evaluation_outcomes_not_exposed_inside_replay(self):
        session = self.session()
        rows = self.client.get('/api/models', params={'session_id': session['id']}).json()['items']
        self.assertEqual(len(rows), 1)
        self.assertNotIn('metrics', rows[0]['metadata'])

    def test_versioned_evaluation_export_integrity_and_replay_withholding(self):
        import hashlib,json
        report={'schema_version':'test_fixture','model_version':forecast_provider.MODEL_ID,
                'overall':[{'actual_total':12345,'rows':1}]}
        digest=hashlib.sha256(json.dumps(report,sort_keys=True,separators=(',',':')).encode()).hexdigest()
        with connection() as conn:
            conn.execute('INSERT INTO rr_evaluation_evidence(id,data_version,model_version,payload) VALUES (%s,%s,%s,%s)',
                         (digest,'fixture',forecast_provider.MODEL_ID,Jsonb(report)))
        try:
            historical=self.client.get('/api/evaluation').json()
            self.assertEqual(historical['evidence_id'],digest)
            model=self.client.get('/api/models').json()['items'][0]
            self.assertEqual(model['metadata']['evaluation_evidence_id'],digest)
            self.assertEqual(model['metadata']['metrics'],report['overall'])
            download=self.client.get('/api/evaluation',params={'download':True})
            self.assertIn('attachment',download.headers['content-disposition'])
            self.assertEqual(download.json()['report'],report)
            session=self.session()
            hidden=self.client.get('/api/evaluation',params={'session_id':session['id'],'download':True}).json()
            self.assertEqual(hidden['status'],'unavailable')
            self.assertNotIn('report',hidden)
            with connection() as conn:
                conn.execute('UPDATE rr_evaluation_evidence SET payload=%s WHERE id=%s',(Jsonb({'tampered':True}),digest))
            self.assertEqual(self.client.get('/api/evaluation').status_code,409)
            self.assertEqual(self.client.get('/api/models').status_code,409)
        finally:
            with connection() as conn:
                conn.execute('DELETE FROM rr_evaluation_evidence WHERE id=%s',(digest,))

    def test_capability_register_preserves_missing_observation_limits(self):
        result=self.client.get('/api/data/capabilities').json()
        self.assertEqual(result['scope']['operational_acceptance'],'not_accepted')
        occupancy=next(x for x in result['items'] if x['capability']=='Crowding classification')
        self.assertEqual(occupancy['status'],'data_unavailable')
        self.assertEqual(result['scope']['timezone'],'America/New_York')

    def test_monitor_files_forecast_cutoff_and_unreplayed_hours(self):
        import csv,hashlib,json,tempfile
        from pathlib import Path
        from io import BytesIO,StringIO
        from zipfile import ZipFile
        from backend import monitor
        with connection() as conn:
            for hour,value in [(0,3),(1,5),(2,99999)]:
                conn.execute('''INSERT INTO rr_hourly VALUES ('fixture','M1','2026-07-07',%s,%s,%s,1,2,true,
                    'manhattan_20260624','manhattan_20260624') ON CONFLICT DO NOTHING''',(hour,value,value))
        args={'route':'M1','source_date':'2026-07-07','display_date':'2026-11-17','completed_hours':2}
        with tempfile.TemporaryDirectory() as folder,patch.object(monitor,'SNAPSHOTS',Path(folder)):
            response=self.client.post('/api/monitor-snapshots',json=args)
            self.assertEqual(response.status_code,201,response.text)
            result=response.json();future=result['next_day_forecast']
            self.assertEqual(result['summary']['today_so_far'],8)
            self.assertIsNone(result['today_hourly'][2]['boardings'])
            self.assertEqual(future['source_target_date'],'2026-07-08')
            self.assertEqual(future['available_through'],'2026-06-22')
            self.assertTrue(all(x['date']<='2026-06-22' for x in future['inputs']))
            self.assertNotIn('actual',future)
            repeated=self.client.post('/api/monitor-snapshots',json=args).json()
            self.assertEqual(repeated['next_day_forecast']['id'],future['id'])
            self.assertNotEqual(repeated['snapshot_id'],result['snapshot_id'])
            url=result['snapshot']['download_url'];download=self.client.get(url)
            self.assertEqual(download.status_code,200)
            with ZipFile(BytesIO(download.content)) as archive:
                manifest=json.loads(archive.read('manifest.json'))
                for name,digest in manifest['files'].items():
                    self.assertEqual(hashlib.sha256(archive.read(name)).hexdigest(),digest)
                daily=list(csv.DictReader(StringIO(archive.read('daily_history.csv').decode())))
                hourly=list(csv.DictReader(StringIO(archive.read('hourly_history.csv').decode())))
                self.assertEqual(len(daily),14);self.assertEqual(len(hourly),338)
                self.assertTrue(all(int(x['hour'])<2 for x in hourly if x['source_date']=='2026-07-07'))
                self.assertTrue(all(x['source_date']<'2026-07-07' for x in daily))
            (Path(folder)/result['snapshot_id']/'snapshot.json').write_text('tampered')
            self.assertEqual(self.client.get(url).status_code,409)
        self.assertEqual(self.client.post('/api/monitor-snapshots',json={**args,'completed_hours':25}).status_code,422)
        self.assertEqual(self.client.post('/api/monitor-snapshots',json={**args,'display_date':'2026-11-18'}).status_code,422)

    def test_next_day_monitor_uses_identical_available_seasonal_inputs(self):
        from backend import monitor
        with connection() as conn:
            value=monitor.next_day_forecast(conn,'fixture','M1',date(2026,7,20),True)
            reference=forecast_provider.predict(conn,'fixture','M1',date(2026,7,21),date(2026,7,6),forecast_provider.MODEL_ID)
            self.assertEqual(value['inputs'],reference['inputs'])
            self.assertEqual(value['prediction'],reference['prediction'])

    def test_registered_model_identity_survives_default_provider_change(self):
        if forecast_provider.MODEL_ID == forecast_provider.REFERENCE_ID:
            self.skipTest('Fitted experiment bundle is not installed')
        with connection() as conn:
            model_id = forecast_provider.MODEL_ID
            first = forecast_provider.predict(conn, 'fixture', 'M1', date(2026, 6, 1), date(2026, 5, 17), model_id)
            with patch.object(forecast_provider, 'MODEL_ID', 'new_default_not_in_this_session'):
                second = forecast_provider.predict(conn, 'fixture', 'M1', date(2026, 6, 1), date(2026, 5, 17), model_id)
            self.assertEqual(first['prediction'], second['prediction'])
            self.assertEqual(second['status'], 'prediction')
            self.assertEqual(second['latest_available_ride_date'], date(2026, 5, 17))
            self.assertLess(second['latest_input_ride_date'], second['latest_available_ride_date'])

    def test_bad_fitted_artifact_returns_explicit_validated_fallback(self):
        if forecast_provider.MODEL_ID == forecast_provider.REFERENCE_ID:
            self.skipTest('Fitted experiment bundle is not installed')
        with connection() as conn, patch.object(forecast_provider, '_load_model', side_effect=ValueError('bad hash')):
            result = forecast_provider.predict(conn, 'fixture', 'M1', date(2026, 6, 1), date(2026, 5, 17), forecast_provider.MODEL_ID)
            self.assertEqual(result['status'], 'validated_fallback')
            self.assertEqual(result['prediction'], 100)
            self.assertTrue(result['fallback_reason'])

    def test_fitted_provider_does_not_silently_predict_an_unseen_route(self):
        if forecast_provider.MODEL_ID == forecast_provider.REFERENCE_ID:
            self.skipTest('Fitted experiment bundle is not installed')
        with connection() as conn:
            conn.execute("INSERT INTO rr_routes VALUES ('fixture','UNSEEN_FIXTURE','Unseen test route')")
            conn.execute("""INSERT INTO rr_daily SELECT data_version,'UNSEEN_FIXTURE',date,rides,published_rides,
                day_type,scheduled_trips,scheduled_hours,eligible,schedule_eligible,schedule_snapshot,prior_snapshot,quality
                FROM rr_daily WHERE data_version='fixture' AND route='M1'""")
            result=forecast_provider.predict(conn,'fixture','UNSEEN_FIXTURE',date(2026,6,1),date(2026,5,17),forecast_provider.MODEL_ID)
            self.assertEqual(result['status'],'unavailable')
            self.assertIsNone(result['prediction'])
            self.assertIn('training cohort',result['fallback_reason'])
            conn.execute("DELETE FROM rr_daily WHERE route='UNSEEN_FIXTURE'")
            conn.execute("DELETE FROM rr_routes WHERE route='UNSEEN_FIXTURE'")


if __name__ == '__main__':
    unittest.main()
