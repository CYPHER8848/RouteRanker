# Ridership monitoring playback

Overview is a graph-first workspace with seven completed daily observations, a prior-week comparison, recorded hourly progress and an experimental forecast for the next calendar-day total. Technical tables, evaluation diagnostics and provenance remain expandable.

## Two explicit clocks

This workspace is historical observation playback, not a live passenger feed. Original July 2026 dates are shifted by complete weeks onto a display date. The shift preserves weekday/weekend meaning. Source dates remain visible in the header, chart tooltips, forecast evidence and exports. Calendar features and observations retain the original source date; a November display label does not create November observations.

Playback completes one historical source hour per step. Hours at or after the cursor remain unavailable; a partial-day total is never presented as a full-day count. The reference curve averages available observations at each hour on the preceding two matching weekdays. It is historical context, not an hourly forecast. Missing and quality-withheld values remain gaps, and real zeros remain zeros.

The source window is 1–30 July 2026, overlapping the installed hourly observations and frozen daily forecast period. The default source day comes from 20–26 July and matches the browser's display weekday. The initial cursor uses the browser's current hour as a presentation starting point, not a claim about publisher arrival time. Start hourly playback, pause, advance one hour, or restart at 00:00. A day stops after 24 hours; selecting the next matching source/display dates begins another day.

The original delayed-history replay remains separate. Its observation release policy is not changed. Overview switches to its existing replay context when that application mode is selected, rather than mixing this presentation clock into it.

## Next-day forecast

Starting playback or saving a snapshot prepares and stores daily forecasts before displaying them. The next-day forecast is issued at 00:00 on the original source day and targets the following payment-clock day's total. It uses the existing frozen daily provider with history through issue date minus 15 days. Recent hourly values shown in the charts are not forecast inputs.

The seasonal feature dates are identical to the existing target-day contract under these one-day-different cutoffs; an integration check verifies input and prediction parity. This is a historical reconstruction, not an actual advance registration or independent operational acceptance. The target's actual outcome is never attached to this forecast response. Date shifts change presentation labels only. No hourly model is trained or inferred from daily totals.

## Separate rolling files

Save 14-day snapshot writes a new, immutable directory under data/app/monitor_snapshots/{uuid}. Playback also saves snapshots when started and when an hour advances. Each bundle contains:

| File | Contents |
|---|---|
| daily_history.csv | The preceding 14 calendar dates, including explicit missing/withheld statuses and both source/display dates |
| hourly_history.csv | The same 14-day hourly grid plus completed hours of the current playback day; unreplayed hours are excluded |
| forecast.json | Saved current-day and next-day daily forecasts, input dates, model identity, cutoff and assumptions |
| snapshot.json | Charts, counts, clocks, forecast references and provenance |
| manifest.json | File hashes, source/display context, forecast ID and save time |

Snapshot records are also indexed in PostgreSQL. Existing raw observations, models and prior analysis products are not overwritten. The ZIP download checks every file against its saved hash; altered or missing files return an integrity error. The directory is local and excluded from Git. Compose mounts this directory separately so files survive application-container replacement; actual Docker execution remains unverified.

## API and verification

GET /api/monitor/{route} accepts source_date, display_date and completed_hours. It is read-only and does not prepare new predictions. POST /api/monitor-snapshots accepts the same fields plus route, persists the forecasts and evidence files, and returns a download URL. GET /api/monitor-snapshots/{uuid}/download returns a verified ZIP; format=json returns snapshot.json instead.

Run python -m unittest discover -s tests -v. With the API and frontend running, python scripts/accept_monitor.py checks the graph-first layout, step/play/pause controls, hidden future hours, forecast outcome withholding and CSV/ZIP integrity. Screenshots and reports remain local under reports/monitor_acceptance.
