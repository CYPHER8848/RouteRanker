# Planning pilot

RouteRanker supports a controlled planning pilot. The workspace includes historical and
prospective forecast evidence, assumption-based timetable checks, saved planner decisions,
and coverage reporting for publisher vehicle observations.

| Workflow | Where to find it | Validation boundary |
|---|---|---|
| Hourly demand benchmark | Forecast > Hourly benchmark | Fixed September 2026 historical test. The seasonal reference had lower error. |
| Prospective daily registry | Forecast > Prospective registry | Before-target registration, publisher receipts and maturity-gated scoring. |
| Express route study | Monitor > Service planning > Express design | Archived GTFS, ordered stop visits, same-stop bus connections and explicit cost and emissions inputs. Timetable changes require a separate feasibility review. |
| Timetable review | Monitor > Service planning > Pilot review | One round-trip pattern, explicit operating limits, a departure/block CSV and a saved review decision. |
| Live coverage | Monitor > Service planning > Pilot review > Feed and account status | Counts by route over the preceding 24 collection hours, including trip/stop references and paired load/capacity. |

## Pilot deployment

The application has viewer, planner, reviewer and administrator roles. A viewer reads.
A planner can create timetable proposals and register forecasts. A reviewer can record
decisions and score mature forecasts. An administrator can perform both workflows.
An authenticated reviewer must differ from the proposal author.

Store the access file outside the repository and restrict OS file access. It is a JSON object
keyed by account name. Each entry has a unique password of at least 16 characters and a role.

```json
{
  "planning-account": {"role":"planner","password":"REPLACE-WITH-A-UNIQUE-SECRET"},
  "review-account": {"role":"reviewer","password":"REPLACE-WITH-ANOTHER-UNIQUE-SECRET"}
}
```

Configure the access file and the actual HTTPS origin at the deployment host. Set
`ROUTER_REQUIRE_AUTH=1` to require configuration. Serve the app and API on the same HTTPS
origin behind a reverse proxy with an account rate limit. Keep the database private. The
pilot Compose override mounts the credentials as a container secret and requires an origin.

```powershell
docker compose build application
docker compose up -d database
docker compose --profile setup run --rm import
docker compose -f compose.yaml -f compose.pilot.yaml up -d application
```

A Docker host needs the existing validated data artifacts and the Postgres password
required by the base Compose file. Prepare the hourly benchmark on the target data version
before enabling that view.

```powershell
python -m backend.hourly_benchmark
```

The benchmark uses exact weekday/hour lags of 21, 28, 35 and 42 days and requires two
usable observations. A gradient boosting residual model was fixed before testing.
Training ends 17 August. The earliest test target is 1 September, with 14 complete
intervening days. Both methods are scored on the same 29,520 route-hours. Model MAE was
48.06, compared with 47.22 boardings per route-hour for the seasonal reference.
The historical results and hourly observations are saved under `data/app/hourly_benchmark`.

## Recovery drill

Run with PostgreSQL client tools that match the database server and a role allowed to
create a disposable verification database.

```powershell
python -m scripts.verify_database_restore --pg-bin .tools/postgres/pgsql/bin --output data/app/restore_drill
```

Use a new output directory each time. The script writes a database archive, restores it into
a uniquely named disposable database, verifies table counts, and writes an archive
fingerprint. The archive is private. The drill also copies snapshot download files whose hashes match the restored database and reports any missing or changed files. Model artifacts, source data and deployment secrets need separate backed-up copies. Stop writes before taking a
cross-store backup when database and filesystem consistency are required.

## Acceptance still needed

Produce enough mature, prospective forecast scores across routes and weekdays to
apply the documented operational forecast policy. A publisher update may arrive after
the minimum holdback. The registry requires a complete 24-hour civil day and retains the
exact source response. A model that loses to the seasonal reference should stay experimental.

The timetable uses entered running times, layovers, depot travel, fixed duties and limits.
For operating service, obtain agency trip patterns, relief points, driver availability and
labor constraints, vehicle and charging data, depot assignments and route-specific costs.
Evaluate accessibility with an OSM walking network and destination data. The review decision
is a planning record. Agency dispatch, assignments and rider notification require approved
interfaces and operator credentials. Live trip and stop identifiers support future matching.
Validated arrival events, transfer journeys and measured segment loads are necessary for
reliability, transfer and crowding acceptance.

Container execution, independent-host acceptance and a monitored agency pilot require a
deployment environment. RouteRanker is an evidence and planning application at this stage.


## Express route studies

Choose a baseline route and service date, then load a direction and stop pattern.
The latest whole Manhattan archive captured before the date is checked against its receipt.
Calendar exceptions apply, and schedules with no active pattern stay unavailable.
Keep both terminals. Select intermediate stops on the map or in the stop list.
Choose an overlay or replacement and enter departures, minutes saved per skipped stop,
hourly running cost and optionally a vehicle-kilometer emissions factor. The saved comparison
records the source fingerprint, stop pattern, inputs and results.

Baseline running hours use the median end-to-end runtime for exact trips of the selected
direction, shape and stop sequence. The proposal follows that same shape. The demand
reference is the route's published total across both directions. The context for connections
counts study bus routes serving identical stop IDs on the selected day. Travel-time changes
use the planner's assumptions. The study does not compute timed transfers, route demand shifts,
walking access, HBEFA emissions or multimodal traffic assignment. As a study of one pattern,
a replacement leaves other patterns outside the scope of the comparison.
