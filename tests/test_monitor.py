"""Playback date mapping, missing-hour semantics and absence of future observations."""
from datetime import date, timedelta
import unittest
from fastapi import HTTPException
from backend.monitor import observations, validate_clock


class MonitorContracts(unittest.TestCase):
    def test_daily_window_and_same_weekday_mapping(self):
        source,display=date(2026,7,21),date(2026,11,17)
        validate_clock(source,display)
        daily=[{'date':source-timedelta(days=n),'rides':float(n)} for n in range(1,15)]
        result=observations(daily,[],source,display,0)
        self.assertEqual(len(result['daily_history']),14)
        self.assertEqual(len(result['last_seven_days']),7)
        self.assertEqual(result['daily_history'][-1]['display_date'],display-timedelta(days=1))
        self.assertEqual(result['summary']['last_seven_total'],28)
        self.assertEqual(result['summary']['previous_seven_total'],77)
        self.assertIsNone(result['summary']['today_so_far'])

    def test_unreplayed_hours_never_reveal_values_and_zeros_survive(self):
        source=date(2026,7,21)
        hours=[{'date':source,'hour':0,'boardings':0.,'published_boardings':0.},
               {'date':source,'hour':1,'boardings':None,'published_boardings':4.},
               {'date':source,'hour':2,'boardings':99999.,'published_boardings':99999.},
               {'date':source-timedelta(days=7),'hour':0,'boardings':10.,'published_boardings':10.}]
        result=observations([],hours,source,source,2)
        self.assertEqual(result['today_hourly'][0]['boardings'],0)
        self.assertEqual(result['today_hourly'][1]['observation_status'],'quality_withheld')
        self.assertEqual(result['today_hourly'][2]['observation_status'],'not_yet_replayed')
        self.assertIsNone(result['today_hourly'][2]['boardings'])
        self.assertEqual(result['summary']['today_so_far'],0)
        self.assertEqual(result['summary']['missing_completed_hours'],1)
        self.assertEqual(len(result['export_hourly_rows']),338)
        self.assertFalse(any(r['source_date']==source and r['hour']>=2 for r in result['export_hourly_rows']))
        self.assertIsNone(result['summary']['week_change_percent'])

    def test_clock_rejects_unavailable_dates_and_weekday_changes(self):
        for source,display in [(date(2026,8,1),date(2026,8,1)),(date(2026,7,31),date(2026,7,31)),
                               (date(2026,7,21),date(2026,11,18))]:
            with self.assertRaises(HTTPException):validate_clock(source,display)


if __name__=='__main__':unittest.main()
