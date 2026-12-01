"""Hourly observation, pairing and coverage contracts."""
from datetime import date,timedelta
import unittest
from backend.hourly import profile

def records(days=2):
 return [dict(date=date(2026,7,6)+timedelta(days=d),hour=h,boardings=0 if h==5 else 10,scheduled_departures=2,scheduled_hours=1,eligible=True,schedule_snapshot='manhattan_20260624',prior_snapshot='manhattan_20260624') for d in range(days) for h in range(24)]
class HourlyTests(unittest.TestCase):
 def test_genuine_zero_and_paired_shares(self):
  r=profile(records(),2);self.assertEqual(r['profile'][5]['mean_boardings'],0);self.assertEqual(r['summary']['complete_paired_dates'],2)
  self.assertAlmostEqual(sum(x['demand_share_percent'] for x in r['service_balance']),100)
  self.assertAlmostEqual(sum(x['service_share_percent'] for x in r['service_balance']),100)
 def test_missing_demand_not_zero_and_partial_day_excluded(self):
  x=records();x[0]['boardings']=None;r=profile(x,2)
  self.assertIsNone(r['profile'][0]['mean_boardings']);self.assertEqual(r['profile'][0]['observed_days'],1);self.assertEqual(r['summary']['complete_paired_dates'],1)
  self.assertTrue(all(x['demand_share_percent'] is None for x in r['service_balance']))
 def test_rates_are_ratios_of_paired_sums(self):
  x=records();x[0]['boardings']=100;x[0]['scheduled_hours']=10
  r=profile(x,2);self.assertAlmostEqual(r['profile'][0]['boardings_per_scheduled_hour'],110/11)
 def test_zero_service_with_positive_demand_withholds_day(self):
  x=records();x[0]['scheduled_hours']=0;r=profile(x,1)
  self.assertEqual(r['summary']['positive_demand_zero_service_hours'],1);self.assertEqual(r['summary']['complete_paired_dates'],1)
 def test_empty_history_remains_empty(self):
  r=profile([],5);self.assertEqual(r['profile'],[]);self.assertIsNone(r['summary']['peak_hour'])
