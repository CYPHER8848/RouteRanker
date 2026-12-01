# Planning application

The primary application uses React, TypeScript and Vite with FastAPI and PostgreSQL. The selected study is New York. Executed analysis notebooks and the earlier Streamlit interface remain available.

## Local development

Restore the verified local data/model bundle first; it is intentionally excluded from Git. Install requirements-api.txt and the analysis requirements. Start PostgreSQL and set DATABASE_URL for your environment. Run python scripts/evaluation_evidence.py, then python -m backend.import_data. Existing dataset versions, models, forecasts and scenarios are retained.

Start the API with python -m uvicorn backend.main:app --host 127.0.0.1 --port 8001. In frontend, run npm ci, set ROUTER_API_URL to http://127.0.0.1:8001 in that terminal environment, then run npm run dev. Open http://127.0.0.1:5174. API documentation is available at http://127.0.0.1:8001/docs. Vite fixes port 5174 with strictPort enabled; it reports collisions instead of silently moving the application. Its API proxy defaults to port 8001; ROUTER_API_URL can override it.

## Forecast experiment

scripts/daily_replay_experiment.py fits pooled Ridge and Random Forest pipelines and compares two seasonal baselines on identical rows. Training ends March 31, validation ends May 17 and testing covers June-July 2026. The reporting policy releases observations after 14 complete intervening days. Lags 1, 7 and 14 remain unavailable. Seasonal features use exact 21, 28, 35 and 42-day lags, requiring at least two observations.

The validation-selected Random Forest achieved test MAE 501.37 versus seasonal_mean4 MAE 514.03 over 2,501 common observations. This is a retrospective reconstruction, with simulated historical cutoffs. A paired schedule-feature experiment is saved in notebook 13. On 2,281 common test rows, service-aware Random Forest MAE was 644.21 versus 649.98 for demand-only Random Forest and 524.77 for the seasonal mean. The shorter schedule-covered training population differs from the original demand experiment. This result does not justify model promotion. Operational acceptance has not been established.

See API_CONTRACT.md for endpoints and CAPABILITY_CONTRACT.md for target, grain, horizon, availability and evidence boundaries. Operational acceptance remains separate from software verification.

Notebook 16 reviews the frozen daily predictions without retraining. Forecasts includes same-population baselines, route/day-type/month/demand-level errors, expected/scored target counts and both directions of the historical alignment audit. Downloads retain evidence hashes and model/data versions. Retrospective evaluation is unavailable inside replay. Hourly demand remains descriptive July–September 2026 analysis; the daily model does not produce hourly forecasts.

The audited validation starts on 15 April, when training labels through 31 March are available under the holdback. Of 1,927 original validation targets, 574 earlier targets are preserved but excluded from compliant scoring. The remaining 1,353 still select Random Forest. Test predictions and fitted artifacts are unchanged. The application serves these audited metrics alongside the evaluation evidence ID; it does not overwrite the original model manifest. Stored prediction coverage and valid scoring coverage are different measures.

Routes absent from the fitted training categories receive an explicit unavailable result. A route-number match or an encoder's ability to ignore unknown categories does not establish new-route predictive validity.


## Planning workspace

Monitor contains Route review, Live service and Service planning. Route review
keeps Daily, Hourly, Demand versus service and Playback together. Service planning
contains the archived timetable, Express design, Pilot review and daily scenarios.
Plan contains Forecast and Compare routes. Evidence contains route audits,
review priorities, route records, exploratory groups and delayed-observation replay.

The selected route carries into connected tools. Service planning additionally
uses an explicit service date and direction/stop pattern. Forecast dates remain
specific to their registered model period. Period filters remain visible in
comparison and evidence tables. Settings holds analysis mode and saved routes.
Loading uses skeletons; unavailable evidence is never presented as a zero.

Use [DEPLOYMENT.md](DEPLOYMENT.md) for the current container, authentication,
persistence and host acceptance procedure.

## Packaged application

The primary Dockerfile builds React and serves it from FastAPI on container port 8000. Run the setup import as a separate job before starting the application. The host port defaults to 8001. Use the authenticated overlay for shared hosting. See [DEPLOYMENT.md](DEPLOYMENT.md) for required data mounts, commands, credentials and acceptance checks.

The earlier Streamlit configuration is retained as Dockerfile.streamlit and compose.streamlit.yaml. Docker execution requires a runtime; configuration generation alone does not verify a container deployment.

## Verification

Run python -m unittest discover -s tests -v and python scripts/verify_release.py. The release helper creates a temporary schema, verifies imported row counts, packaged serving, replay withholding and retention of a saved forecast across reimport, then drops only its own schema. Run it with the intended Python environment. This is same-machine verification, not independent-machine or Docker acceptance.

Run python scripts/accept_release.py for current menu, forecast, timetable, export, mobile and failure-recovery acceptance. Set ROUTER_UI_URL and ROUTER_API_URL for the running packaged server. Earlier browser scripts retain the journeys for their recorded interface versions. See [ACCEPTANCE.md](ACCEPTANCE.md) for completed runs.

## Live service

Open **Monitor > Live service** and select a Manhattan route. The MTA bus service
alerts feed is public. Report times are shown in New York time. The map shows
reported bus locations when MTA Bus Time is configured, alongside the archived
route geometry. Both panels refresh while the live view is open in a visible tab.

Request a key through the [MTA Bus Time registration form](https://register.developer.obanyc.com/).
Set `MTA_BUS_TIME_API_KEY` in the FastAPI process environment and restart the API.
Docker Compose passes through the same variable from the host environment.
Keep the key on the server. [MTA VehicleMonitoring documentation](https://bustime-classic.mta.info/wiki/Developers/SIRIVehicleMonitoring)

These feeds support service monitoring. Hourly boarding estimates and the daily
demand model continue to use the versioned historical datasets.
[MTA Developer Resources](https://api.mta.info/)


## Planning interaction controls

The forecast workspace supports cancellable requests, per-date evaluation progress, chart and table views, and CSV exports with model and reporting-cutoff provenance. Evaluation compares absolute errors on the same available dates; partial results remain visible if a run is cancelled. These are retrospective daily predictions, without served prediction intervals.

Shared evidence tables support search, numeric sorting, 25-row pagination and export of all matching records. Applied period filters remain visible when the filter panel is closed. Forecast-based scenarios require the saved forecast to match the selected route and baseline date. Keyboard users can skip to the workspace and follow visible focus indicators.
