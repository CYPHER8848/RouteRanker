"""Scheduled-pattern audit calculation contracts."""
import unittest
from backend.network_audit import schedule_summary,clock

def row(direction=0,origin='A',pattern='p',day='2026-07-06',gap=20):
 return dict(direction_id=direction,origin_stop_id=origin,pattern_id=pattern,service_date=day,scheduled_departures=5,first_departure_seconds=18000,last_departure_seconds=90600,max_headway_minutes=gap,median_headway_minutes=20,mean_headway_minutes=20,headway_std_minutes=5,source_snapshot='manhattan_20260624',partial_calendar_review=False)
class AuditTests(unittest.TestCase):
 def test_directions_origins_and_patterns_are_not_combined(self):
  x=[row(),row(direction=1),row(origin='B'),row(pattern='q')]
  result=schedule_summary(x,1);self.assertEqual(len(result['patterns']),4)
 def test_extended_service_time_is_not_wrapped(self):
  self.assertEqual(clock(90600),'25:10:00');self.assertIsNone(clock(None))
 def test_thresholds_and_minimum_samples_are_explicit(self):
  r=schedule_summary([row(gap=90)],1,60,1)['patterns'][0];self.assertEqual(r['status'],'review_required')
  r=schedule_summary([row(gap=90)],2,60,1)['patterns'][0];self.assertEqual(r['status'],'data_unavailable')
 def test_partial_calendar_rows_are_withheld(self):
  x=[row(),{**row(day='2026-07-07'),'partial_calendar_review':True,'max_headway_minutes':900}]
  r=schedule_summary(x,1);self.assertEqual(r['summary']['review_excluded_pattern_days'],1)
  self.assertEqual(r['patterns'][0]['largest_scheduled_gap_minutes'],20)
 def test_single_departure_has_no_headway_estimate(self):
  x=row();x.update(mean_headway_minutes=None,median_headway_minutes=None,max_headway_minutes=None,headway_std_minutes=None,scheduled_departures=1)
  self.assertEqual(schedule_summary([x],1)['patterns'][0]['status'],'data_unavailable')
 def test_empty_schedule_stays_unavailable(self):
  self.assertEqual(schedule_summary([])['patterns'],[])
