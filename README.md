# RouteRanker

**Bus demand, service monitoring and timetable planning for New York.**

RouteRanker helps planners review **41 Manhattan bus routes**, examine observed
boarding estimates, compare historically matched service, test demand forecasts and
explore timetable changes. React and TypeScript provide the interface; FastAPI and
PostgreSQL serve the evidence and retain planning records.

This is a planning research application suitable for a controlled pilot. Software
verification and operational model acceptance are separate: it does not dispatch
buses or claim proven crowding reductions, reliable arrival predictions or cost savings.

## Planner workflow

| Menu | Workspace | Purpose |
|---|---|---|
| Monitor | Route review | Daily summary, hourly patterns, demand versus service and historical playback |
| Monitor | Live service | MTA-reported buses, destinations, optional arrival/load estimates, alerts, comparison and recorded feed history |
| Monitor | Service planning | Dated GTFS timetable, direction and stop pattern, frequency drafts, bar/table indicators, express studies and pilot review |
| Plan | Forecast | Daily prediction, seasonal comparison, model experiments, evaluation, route review ranking and prospective registry |
| Plan | Compare routes | Demand and supply comparisons on common eligible dates |
| Plan | Clustering | Scatter chart and records for exploratory route clusters |
| Evidence | Audit and records | Source-quality checks, review priorities, route details and delayed-observation replay |

Start with a route in **Monitor > Route review**. Inspect its demand and evidence,
then open **Service planning** to test a frequency change for a dated stop pattern.
Compare baseline and proposal departures, running hours, kilometres and assumed
costs in table or bar-chart form. Default cost rates are editable examples, not
measured MTA costs. Proposals require operational review before use.

## Data and evidence

| Source | What it supplies |
|---|---|
| [MTA Bus Hourly Ridership](https://data.ny.gov/Transportation/MTA-Bus-Hourly-Ridership-Beginning-2025/gxb3-akrn) | Published boarding estimates; validated hourly and daily study tables |
| [MTA GTFS](https://www.mta.info/developers) and [historical Manhattan archives](https://mobilitydatabase.org/feeds/gtfs/mdb-513) | Routes, ordered stops, shapes, calendars and scheduled departures |
| [MTA Bus Time](https://bustime.mta.info/wiki/Developers/Index) | Optional current vehicle reports, requiring a server-side API key |

The installed release contains **26,158 daily route/date rows**, **90,528 hourly
route/date/hour rows**, and five historical Manhattan schedule captures:
30 December 2025, 27 March 2026, 9 April 2026, 24 June 2026 and 3 September 2026.
These are successive versions of one network. Calendar exceptions, source quality,
overnight service and exact route/date matching determine comparison eligibility.

Daily boardings combine directions and do not measure simultaneous occupancy.
Hourly evidence covers July-September 2026. Live reports retain source timestamps;
missing or stale reports remain unavailable. Playback uses historical observations
with visible source and display dates. It is separate from Live service.

See [sources](documentation/SOURCES.md), [data dictionary](documentation/DATA_DICTIONARY.md)
and [methodology](documentation/METHODOLOGY.md).

## Models and analysis

The daily experiment selected Random Forest using validation data. On **2,501
common June-July 2026 test observations**, its MAE was **501.37 boardings/day**,
versus **514.03** for the seasonal mean baseline (2.46% lower). WAPE was **9.24%**
versus **9.47%**. These are retrospective error measures, not classification accuracy.

A separate schedule-aware model did not beat its seasonal baseline and was not
promoted. The hourly benchmark also retains the stronger seasonal reference.
Clustering describes route-profile similarity; it does not label overcrowding.
Prospective scoring requires mature, independently released outcomes.

### Open these features in the dashboard

- **Plan > Clustering** charts exploratory groups based on historical demand
  and scheduled service profiles.
- **Monitor > Live service > Boarding forecast** registers a daily model estimate and seasonal
  reference for each eligible future date. It uses released observations and
  reports unavailable dates individually. Scoring requires mature outcomes.
- **Monitor > Live service > Compare and rank routes** ranks the two selected
  routes by the share of eligible reporting vehicles estimated at or above
  reported capacity. Read the sample coverage alongside the rank.


All 16 notebooks retain the analytical workflow and saved outputs:

| Stage | Notebooks in [notebooks/new_york](notebooks/new_york) |
|---|---|
| Collection through EDA | 01 Inspection, 02 Cleaning, 03 Features, 04 EDA |
| Forecasting | 05 Forecasting, 06 Validation, 07 Error analysis, 08 October evaluation |
| Planning profiles | 09 Clustering, 10 Explained review, 11 Frequency scenarios |
| Model comparison | 12 Daily experiment, 13 Schedule-feature comparison |
| Evidence | 14 Hourly planning, 15 Network audit, 16 Evaluation evidence |

Read the [capability contract](documentation/CAPABILITY_CONTRACT.md) and
[forecast acceptance policy](documentation/FORECAST_ACCEPTANCE.json) before interpreting results.

## System architecture

![System architecture](documentation/diagrams/system-architecture.svg)

React renders the workspaces and passes the route, period, and other selections
to the API. FastAPI applies date eligibility and availability rules, queries
PostgreSQL, and loads the fitted pipeline when a forecast is requested. Training
runs offline. PostgreSQL stores model metadata and evaluation results, while the
fitted model files are restored with the validated data bundle.

## Data and model workflow

![Data workflow](documentation/diagrams/data-workflow.svg)

Historical reconstruction keeps the selected schedule version, source coverage
and eligibility flags. Forecast features follow a defined issue-time cutoff.
Route grouping describes similar profiles. Review priorities order routes by a
named indicator, and timetable drafts calculate conditional service and cost
changes from explicit assumptions.

## PostgreSQL data model

The diagram shows selected relationships enforced by the schema. Daily and
hourly evidence use the composite route key `(data_version, route)`, so a route
identifier stays tied to the imported dataset version.

![Database relationships](documentation/diagrams/database-relationships.svg)

| Records | Key or scope | Dashboard use |
|---|---|---|
| `rr_daily`, `rr_hourly` | Dataset version, route, service date, and hour for hourly rows | Trends, matched demand/service views, and forecast inputs |
| `rr_geometry`, `rr_profiles`, `rr_audit_*` | Versioned geometry, profiles, and source or schedule audit evidence | Maps, grouping, frequency gaps, and stop overlap |
| `rr_models`, `rr_evaluation_evidence`, `rr_forecasts` | Model version and evaluation or forecast identity | Model scores, saved predictions, and provenance |
| `rr_replays`, `rr_monitor_snapshots` | Replay session or snapshot identifier | Historical release clock and downloadable snapshots |
| `rr_scenarios`, `rr_pilot_plans`, `rr_pilot_decisions` | Saved scenario or pilot record | Proposal comparison and review history |
| `rr_live_samples` | Stored MTA vehicle samples | Live service history, separate from historical ridership |

See the [architecture notes](documentation/ARCHITECTURE.md), [API contract](documentation/API_CONTRACT.md),
and [schema](backend/db.py) for implementation details.

## Run the application

Requirements: **Python 3.11, Node.js 22 and PostgreSQL**. Restore the validated
data/model bundle first; a Git checkout intentionally excludes datasets, credentials
and runtime records. The [deployment guide](documentation/DEPLOYMENT.md) lists the
required paths and verification commands.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-api.txt
$env:DATABASE_URL = "postgresql://<user>:<password>@127.0.0.1:5432/router"
python -m backend.import_data
npm --prefix frontend ci
npm --prefix frontend run build
python -m scripts.check_deployment --database
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8001
```

Open **http://127.0.0.1:8001** for the packaged application, or `/docs` for the API.
For frontend development, run `npm --prefix frontend run dev` and open port **5174**;
its API proxy defaults to port 8001.

For a shared pilot, use the authenticated Compose overlay and HTTPS described in
[DEPLOYMENT.md](documentation/DEPLOYMENT.md). Data import is a separate setup step;
normal restarts preserve the database and snapshot files.

## Repository guide

| Path | Contents |
|---|---|
| `frontend/` | React planning application and design styles |
| `backend/` | API, data access, forecasts, live feeds and planning logic |
| `notebooks/new_york/` | Executed analysis, figures and interpretations |
| `scripts/` | Reproduction, validation, import and acceptance tools |
| `tests/` | Analytical, API, planning and release regression checks |
| `documentation/` | Public methods, source register, contracts and deployment instructions |
| `dashboard/`, `streamlit_app.py` | Preserved earlier analysis interface; not the primary deployment |

Raw data, fitted artifacts, database files, journals, private documents, browser
captures and access credentials stay outside Git. The earlier interface and
original notebooks are preserved for reproducibility.

## Verification

```powershell
python -m pip install -r requirements.txt -r requirements-dashboard-test.txt
python -m unittest discover -s tests -v
npm --prefix frontend run build
npm --prefix frontend audit
python -m scripts.check_deployment --database
python scripts/accept_release.py
```

Browser acceptance uses the running packaged application on port 8001 and Playwright
Chromium (or installed Edge on Windows). See [release status](documentation/DELIVERY_STATUS.md)
for verified results and remaining host acceptance. Passing these checks does not
establish operational forecast acceptance, fleet/crew feasibility or measured benefits.

---

## Contributing Guidelines (For Interns / Collaborators)

All interns added as collaborators to this repository must follow the branch workflow below. **Direct commits or pushes to the `main` branch are not allowed.**

> Note: `main` only contains the `LICENSE` and `README.md` — it is not used for active development. There is no need to pull the latest `main` into your branch at any point.
 



### 1. Branch Naming

- Every intern must create their own branch off `main`, named after themselves.
- Suggested naming convention: `firstname-lastname` (all lowercase, hyphen-separated).
  - Example: `john-doe`, `aisha-khan`

### 2. How to Create Your Branch

**Option A — Clone and push (recommended)**

```bash
# Clone the repository
git clone https://github.com/springboardmentor441p-coderr/Powered-Public-Transit-Route-Optimization.git

# Move into the project folder
cd Powered-Public-Transit-Route-Optimization

# Create and switch to your own branch (off main)
git checkout -b your-name

# ... make your changes ...

# Stage, commit, and push your changes to YOUR branch only
git add .
git commit -m "Describe your change here"
git push origin your-name
```

**Option B — GitHub UI upload**

1. Go to the repository on GitHub.
2. Switch the branch dropdown from `main` to your own branch (create it first via **Branch: main → View all branches → New branch**, named after yourself).
3. Once on your branch, use **Add file → Upload files** to upload your code.
4. Commit directly to your branch (not `main`).

### 3. Rules

- ❌ Do **not** push or upload code directly to `main`.
- ❌ Do **not** push code to another intern's branch.
- ✅ Only push/upload code to the branch that carries your own name.
- Keep uploading/pushing your code to your branch regularly as you make progress. No pull requests are required — your branch itself is the deliverable.

### 4. Summary

| Action | Allowed? |
|---|---|
| Push to `main` directly | ❌ No |
| Create your own branch from `main` | ✅ Yes |
| Push/upload code to your own branch | ✅ Yes |
| Push/upload code to someone else's branch | ❌ No |
| Open a Pull Request | Not required |
