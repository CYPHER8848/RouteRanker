# Application acceptance

Acceptance distinguishes tested behaviour from complete product scope and operational readiness.

## Verified behaviour

The 10 November full run passed 118 tests. The browser/API journey passed all eight
React screens with no JavaScript errors, repeated forecast requests returned the
same stored forecast, target actuals remained hidden until their release boundary,
zero proposed service returned undefined service ratios, and reset retained the
previous session. Evidence is saved locally under reports/application_acceptance.

Additional PostgreSQL cases cover immutable model selection, corrupt-artifact
fallback, invalid requests, same-session scenario linkage and issue-time schedule
capture boundaries. These tests use an isolated temporary schema.

## Reverification

The 11 November rerun passed 121 tests in 72.378 seconds; the frontend production
build also passed. The build reports a JavaScript chunk above 500 kB, which remains
a performance improvement opportunity rather than a failed build.
The fresh browser rerun passed all eight screens without JavaScript errors and
verified forecast idempotency, delayed actual reveal, zero-service scenario
arithmetic and reset history against the running PostgreSQL-backed API.

Run python -m unittest discover -s tests -v with PostgreSQL available. Start the API
and React development server, then run python scripts/accept_application.py.
Build the frontend with npm run build from frontend. Inspect test_results.txt,
test_run.json and browser_acceptance.json together with their timestamps; an
interrupted run must not inherit a successful status from an older report.

The browser test waits for request completion before advancing between replay
and forecasting. Database test setup uses a five-second connection timeout so
unavailable infrastructure fails promptly.

## Remaining release conditions

- Schedule-feature comparison completed in notebook 13; the candidate did not beat the seasonal baseline. The current replay model remains unchanged.
- React route maps, comparison geometry and scenario/forecast cards are implemented. Later-period geometry and clusters remain correctly withheld in replay.
- Validate the prepared React/API/PostgreSQL container configuration on a Docker-enabled host and complete independent-machine deployment verification.
- Continue user evaluation of the planning interface; evidence details remain expandable for audit.

Passing software tests does not establish forecast operational acceptance, observed
crowding, executable timetables or measured benefits from service changes.


## Planning workspace extension

The updated suite passed 123 tests. Browser checks passed eight screens and the replay/scenario journey. Historical maps rendered four selected-route variants and seven variants in the two-route comparison. A separate UI check covers selecting a route from the map and saving a zero-service scenario. See timestamped local evidence for the outcome.

Notebook13 contains executed schedule-feature comparison tables and a figure. Both contributing schedule captures must precede issue date; quality gates and common scoring populations are tested. The schedule-aware candidate did not outperform the seasonal baseline and was not promoted.

The primary Dockerfile/Compose configuration now packages React, FastAPI and PostgreSQL. Actual container execution and verification on another machine remain pending. A newly created Python environment is used for a separate setup check; this is narrower than independent-machine deployment acceptance.

The isolated Python environment successfully served the built React entry point and retrieved the persisted database version, 41 routes and model metadata. This checks local dependency isolation and packaged serving; it does not replace independent-machine/container verification.

## Hourly planning extension

The hourly extension passed a129-test full suite, including replay release checks and five focused hourly arithmetic/coverage cases. The React build passed. The hourly browser check verified all24 profile rows, the168-cell weekly heatmap, a downloadable evidence bundle, Sunday filtering and the empty-period state. Notebook14 retains seven executed code cells and three figures. The current feature is descriptive hourly analysis; the daily forecast model was not retrained.

## Network audit extension

The full suite passed 138 tests. After adding native HTTP evidence attachments, all 19 API tests passed, including saved-report integrity and session isolation. Browser acceptance verified 13 checks, saving and downloading the same report, an empty period, withholding later structural evidence in replay and no JavaScript errors. The representative M34+ report contains three supported, three review-required and seven unavailable checks. These statuses describe available evidence, not operational acceptance.

Notebook 15 retains executed inspection tables and figures. Hash checks confirmed that all 324 protected original data/notebook files remained unchanged. Local reports under reports/network_audit retain the verification evidence. Operational benefits, actual reliability and occupancy remain outside the demonstrated evidence.

The final production build and repeated hourly browser acceptance also passed after the native attachment change. The hourly test waits specifically for its loading message so chart tooltip status roles cannot cause a false timeout.

## Evaluation and capability acceptance — 17 November 2026

The final full suite passed 146 tests with no failures. The production build passed. Browser acceptance verified capability boundaries, route/day-type/month/demand-level diagnostics, versioned evidence download, partition switching and scenario exposure units without JavaScript errors. The original eight-screen application journey also passed, including forecast idempotency, delayed actual revelation, zero-service arithmetic and retained reset history.

The validation audit found 574 early original validation targets before training outcomes could have been released under the 14-complete-day holdback. They remain preserved but are excluded from the compliant assessment. Eligible validation is 15 April–17 May (1,353 targets) and selects the same frozen Random Forest. All 2,501 test targets, prior forecasts and model artifacts remain unchanged. Stored prediction coverage and valid scoring coverage are reported separately. The fitted provider explicitly withholds predictions for unseen training categories.

A separate CPython 3.11.9 environment successfully imported a fresh temporary PostgreSQL schema: 41 routes, 26,158 daily records, 90,528 hourly records, 36,181 pattern/date records and the verified evaluation report. Packaged React serving, replay withholding and retention of a saved forecast across reimport passed. The helper removed only its own temporary schema. This establishes local dependency/database isolation, not independent-machine or Docker execution.

All 350 protected original data/model/notebook files retained their hashes. All 16 analysis notebooks retain executed code outputs without saved error outputs. Notebook 16 adds the evaluation audit. Local test logs, browser evidence, source-preservation checks and the fresh-import record are in reports/specification_acceptance.

Remaining empirical/deployment boundaries are unchanged: operational forecast acceptance, independently observed crowding/reliability, executable fleet/crew feasibility and measured intervention benefits are not established. Docker and independent-machine deployment remain unverified. Hourly forecasting is an explicitly unclaimed extension of the declared daily target, not implied by hourly charts.

## Graph-first monitoring acceptance — 17 November 2026

The updated suite passed 151 tests. The production build passed, and browser checks verified a table-free initial monitoring view, seven-day and hourly charts, step/play/pause controls, the next-day daily forecast and hash-verified rolling snapshot downloads. The existing capability/evaluation/scenario browser journey also passed after its detailed tables became expandable. Desktop and mobile layouts were visually reviewed.

Coverage includes same-weekday display shifts, missing versus zero observations, unreplayed-hour withholding, forecast cutoff and seasonal-input parity, immutable saved forecasts/snapshots, exactly 14 daily history rows, the hourly export boundary and detection of altered files. Tomorrow's actual outcome is not returned. All 350 protected original files remain unchanged; all 16 notebooks retain executed outputs.

Local evidence is stored in reports/monitor_acceptance. Snapshot CSV/JSON bundles are separate from the original collection under data/app/monitor_snapshots. This is clearly labelled historical playback, not live publication or a newly trained hourly model. The delayed-history replay and earlier forecast results are preserved.


## Release finalization - 30 November 2026

The full suite passes **173 tests**, including response-cache policy, bundle
integrity boundaries, authentication configuration and the current live vehicle
origin contract. The packaged frontend build succeeds with split chart/runtime
bundles and no large-chunk warning. `npm audit` reports zero known frontend
vulnerabilities after updating Vite to 7.3.8.

`scripts/accept_release.py` verifies the current Monitor/Plan/Evidence menus,
keyboard tabs and settings dismissal, timetable bar/table views, adjustable time
and distance rates, exported cost arithmetic, forecast route/date identity,
self-comparison blocking, all Evidence workspaces, optional live-feed state,
mobile navigation with no page-level horizontal overflow and recovery from a
temporary route-catalog failure. No JavaScript errors were recorded. Screenshots,
the exported indicator table and timestamped results remain local under
`reports/release_acceptance/`.

The read-only deployment preflight passes for installed fingerprints and the
41-route catalog. Repository inspection found no private paths, conversational
wording or oversized publishable files; all 16 notebooks retain executed outputs
without saved error outputs. Raw and processed data were not replaced.

Deployment now separates import from startup, retains snapshots and the database,
mounts archived inputs read-only and runs the application as a non-root user.
Public-host TLS, access credentials, container execution, restart persistence and
backup/restore acceptance must be completed on the destination. Docker is not
installed on this verification host. This software verification does not establish
operational model acceptance or observed benefits of a service change.
