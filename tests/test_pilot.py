"""Regression checks for authorization, timetable limits, and prospective evidence."""
from datetime import datetime,timedelta
import os
import unittest
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import FastAPI
from fastapi.testclient import TestClient
import psycopg
from psycopg import sql

from backend.db import connection,database_url,initialize
from backend.main import app
from backend.pilot_access import install_auth
from backend.pilot_planning import TimetableRequest,assess_timetable

PLAN=dict(route='M1',service_date='2026-12-01',first_minute=360,last_minute=420,
          headway_minutes=20,outbound_minutes=25,inbound_minutes=25,
          terminal_layover_minutes=5,origin_layover_minutes=5,depot_travel_minutes=10,
          fleet_limit=3,driver_limit=3,max_duty_minutes=180,max_driving_minutes=180,
          hourly_cost=60,budget=1000)


class PilotUnitTests(unittest.TestCase):
    def test_vehicle_reuse_and_limits(self):
        result=assess_timetable(TimetableRequest(**PLAN))
        self.assertEqual([r['block'] for r in result['trips']],[1,2,3,1])
        self.assertEqual(result['required_vehicles'],3)
        self.assertTrue(result['feasible_under_entered_limits'])
        constrained=assess_timetable(TimetableRequest(**{**PLAN,'fleet_limit':2}))
        self.assertFalse(constrained['feasible_under_entered_limits'])

    def test_configured_auth_protects_reads_and_mutations(self):
        prototype=FastAPI()
        password='sample-test-password'
        with patch('backend.pilot_access.configured_users',return_value={
            'viewer':{'password':password,'role':'viewer'},
            'planner':{'password':password,'role':'planner'},
        }):
            install_auth(prototype)
        @prototype.get('/records')
        def records():
            return []
        @prototype.post('/records')
        def save():
            return {'stored':True}
        with TestClient(prototype) as client:
            self.assertEqual(client.get('/records').status_code,401)
            self.assertEqual(client.get('/records',auth=('viewer',password)).status_code,200)
            self.assertEqual(client.post('/records',auth=('viewer',password)).status_code,403)
            self.assertEqual(client.post('/records',auth=('planner',password),headers={'Origin':'https://another.example'}).status_code,403)
            self.assertEqual(client.post('/records',auth=('planner',password)).status_code,200)


class PilotIntegrationTests(unittest.TestCase):
    def test_isolated_pilot_api(self):
        schema='rr_pilot_test_'+uuid4().hex
        with psycopg.connect(database_url()) as conn:
            conn.execute(sql.SQL('CREATE SCHEMA {}').format(sql.Identifier(schema)))
        try:
            with patch.dict(os.environ,{'ROUTER_DB_SCHEMA':schema,'ROUTER_LIVE_COLLECTOR':'0'}):
                with connection() as conn:
                    initialize(conn)
                    conn.execute("INSERT INTO rr_dataset_versions(id,metadata) VALUES ('test','{}')")
                    conn.execute("INSERT INTO rr_routes VALUES ('test','M1','Test route')")
                    conn.execute("INSERT INTO rr_settings VALUES ('current_data_version','test')")
                with TestClient(app) as client:
                    self.assertEqual(client.get('/api/pilot/status').json()['routes'][0]['samples'],0)
                    self.assertEqual(client.post('/api/pilot/timetables',json=PLAN,headers={'Host':'external.example'}).status_code,403)
                    proposal=client.post('/api/pilot/timetables',json=PLAN)
                    self.assertEqual(proposal.status_code,201,proposal.text)
                    endpoint=f"/api/pilot/timetables/{proposal.json()['id']}/decision"
                    reason={'decision':'approved','reason':'Local fixture passes entered assumptions.'}
                    self.assertEqual(client.post(endpoint,json=reason).status_code,201)
                    self.assertEqual(client.post(endpoint,json=reason).status_code,409)
                    self.assertEqual(client.get('/api/pilot/timetables?route=M1').json()['items'][0]['decision'],'approved')
                    today=datetime.now(ZoneInfo('America/New_York')).date()
                    future={'route':'M1','target_date':str(today+timedelta(days=1))}
                    with patch('backend.pilot_source.capture',return_value=({},{})):
                        self.assertEqual(client.post('/api/pilot/forecasts',json=future).status_code,409)
                    with patch('backend.pilot_source.capture',return_value=({'day':100},{'sha256':'fixture'})), patch(
                        'backend.forecast_provider.predict',side_effect=[
                            {'prediction':110,'status':'prediction','inputs':[]},
                            {'prediction':120,'status':'prediction','inputs':[]},
                        ]):
                        saved=client.post('/api/pilot/forecasts',json=future)
                        self.assertEqual(saved.status_code,201,saved.text)
                    self.assertEqual(client.post('/api/pilot/forecasts/score',json=future).status_code,409)
                    self.assertEqual(client.get('/api/pilot/forecasts?route=M1').json()['items'][0]['payload']['prediction'],110)
        finally:
            with psycopg.connect(database_url()) as conn:
                conn.execute(sql.SQL('DROP SCHEMA {} CASCADE').format(sql.Identifier(schema)))
