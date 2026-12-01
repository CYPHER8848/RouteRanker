"""Regression checks for limited-stop service comparisons."""
import unittest
from backend.route_design import Proposal, compare_pattern

PATTERN = {'id':'0123456789abcdef','scheduled_trips':30,'median_runtime_min':35,
           'distance_km':9,'stops':[
            {'index':0,'peer_routes':['M1']},{'index':1,'peer_routes':['M2']},
            {'index':2,'peer_routes':['M1','M3']}]}
INPUTS=dict(route='M102',service_date='2026-09-15',pattern_id=PATTERN['id'],
            retained=[0,2],proposed_trips=10,savings_per_skip_min=1,
            running_cost_usd_per_hour=60,kg_co2e_per_km=1.2)

class RouteDesignTests(unittest.TestCase):
    def test_overlay_retains_local_and_adds_assumed_cost(self):
        result=compare_pattern(PATTERN,Proposal(**INPUTS,mode='overlay'))
        self.assertEqual(result['proposal']['departures'],40)
        self.assertEqual(result['proposal']['service_km'],360)
        self.assertAlmostEqual(result['proposal']['kg_co2e'],432)
        self.assertEqual(result['express_runtime_min'],34)
        self.assertEqual(result['local_trips_retained'],30)
        self.assertEqual(result['connections_at_skipped_stops_only'],['M2'])

    def test_replacement_removes_only_selected_baseline_pattern(self):
        result=compare_pattern(PATTERN,Proposal(**INPUTS,mode='replacement'))
        self.assertEqual(result['baseline']['departures'],30)
        self.assertEqual(result['proposal']['departures'],10)
        self.assertEqual(result['local_trips_retained'],0)

    def test_protects_terminals_and_lagged_data_assumptions(self):
        with self.assertRaises(ValueError):
            compare_pattern(PATTERN,Proposal(**{**INPUTS,'retained':[0,1]},mode='replacement'))
