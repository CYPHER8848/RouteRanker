# Hourly demand planning

The Hourly demand workspace uses 90,528 validated route/date/hour records for41 Manhattan routes from July1 through September30,2026. Its purpose is to expose time-of-day demand and scheduled-service patterns that daily totals hide.

## Workflow

Select a route, date range and day type, then open Hourly demand. The screen provides a24-hour demand profile, weekday/Saturday/Sunday curves, a weekday-by-hour heatmap and a same-date demand/service-share comparison. Download hourly evidence exports the calculations, counts, source snapshots and availability context as JSON.

Five observed dates per hour are required by default; the user may change this explicitly. Missing and quality-withheld observations stay unavailable. Genuine source zeros remain zero. The highest mean demand hour is selected only among hours meeting the minimum count.

Hourly boarding/service rates are ratios of sums on the same eligible rows with positive service hours. Share comparisons use the intersection of complete24-hour dates, with nonmissing demand, reviewed schedules and no positive-demand/zero-service anomalies. Hours with such anomalies are reported for investigation. Shares remain unavailable when too few complete dates exist or totals are zero.

These ratios do not measure vehicle occupancy or determine capacity needs. Service hours are the sum of scheduled passenger-trip time overlapping each clock hour; multiple buses may contribute. Routes combine both directions.

## Reproduction

Run python -m backend.import_data to add the fingerprint-validated hourly product to PostgreSQL. Imports are atomic and retain existing dataset versions, forecasts and sessions. Run python scripts/hourly_planning.py to export descriptive profiles for all41 routes, then inspect executed notebook14_hourly_demand_planning.ipynb.

GET /api/routes/{route}/hourly accepts start_date, end_date, day_type, minimum_days, mode and session_id. Replay applies the same server-side observation release cutoff as daily history. July-September hourly observations are unavailable in a replay before their release dates. Requests never fabricate earlier counts.

Run python -m unittest discover -s tests -p test_hourly.py -v for missingness, zero handling, paired ratios and share checks. The API suite checks that future hourly observations remain hidden in replay. With the application running, python scripts/accept_hourly_planning.py checks the charts, heatmap, export and unsupported-date state.

## Model boundary

This extension is observed hourly analysis, not an hourly prediction model. The daily Random Forest remains unchanged. Hourly forecasting would need its own chronological experiment, seasonal hourly baselines and release-aware validation before serving predictions.
