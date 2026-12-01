# Delivery status

Updated 30 November 2026. RouteRanker is a verified local planning application
prepared for a controlled, authenticated deployment. Target-host acceptance is
still required before it is described as an accepted production service.

| Area | Current state |
|---|---|
| Data and analysis | 16 executed notebooks; saved outputs without errors; versioned daily/hourly evidence and five verified GTFS archives |
| Forecasting | Retrospective daily Random Forest with seasonal baselines, model comparisons and scored evidence; no operational model promotion |
| Route review | Daily summary, hourly patterns, demand/service shares and historical playback |
| Live service | Publisher positions, destinations, optional arrival/load estimates, alerts, comparison and retained collection history |
| Service planning | Dated stop-pattern timetables, frequency drafts, editable example cost rates, bar/table indicators, CSV exports, express studies and pilot review |
| Evidence | Source-aware audit, named review indicators, same-date comparisons, exploratory clustering and retained replay history |
| Software checks | 173 tests pass; packaged frontend build passes; release browser journeys pass with no JavaScript errors |
| Frontend dependencies | Vite updated to 7.3.8; npm audit reports zero known vulnerabilities at verification time |
| Release inputs | Preflight verifies source/model/GTFS fingerprints, required files and the 41-route database catalog |
| Repository | Private documents, credentials, local datasets, browser caches, journals and runtime files excluded; original analysis retained |
| Deployment preparation | Non-root container, read-only application filesystem, explicit import job, persistent database/snapshots, authenticated pilot overlay and host runbook |

The browser journey covers menus, keyboard interaction, route-loading retry,
forecast route/date identity, self-comparison handling, editable timetable rates,
matching exported arithmetic and mobile navigation/overflow. Timestamped local
evidence is retained in `reports/release_acceptance/` and `reports/application/`.

## Deployment acceptance still required

Docker is unavailable on the current verification machine. Build and run the
container stack on the destination, configure actual HTTPS/access credentials,
restore the validated bundle and verify startup, persistent records, backups and
recovery using [DEPLOYMENT.md](DEPLOYMENT.md). Configure the server-side MTA key
when live reports are required. The optional live feed is independent of the
historical analytical bundle.

## Evidence boundaries

The forecast model remains retrospective and experimental until enough mature
prospective outcomes satisfy the acceptance policy. The schedule-aware and hourly
challengers did not beat their respective seasonal baselines. Earlier predictions
remain preserved; the audited daily validation excludes the 574 targets before
training labels could have been released, and scores 1,353 eligible validation
targets plus 2,501 test targets.

Daily and hourly boarding estimates are not directional onboard counts. Live
vehicle estimates describe only their report time. Frequency/cost calculations
use explicit assumptions; they do not establish measured savings, fleet/crew
feasibility, operational reliability or passenger benefits. These are empirical
requirements, not missing values to fill with fabricated observations.

The earlier Streamlit interface and original notebooks remain available for
reproducibility; React/FastAPI/PostgreSQL is the primary deployment.
