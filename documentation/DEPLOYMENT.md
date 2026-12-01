# Deployment runbook

The release target is a single-host, authenticated planning pilot: built React assets
and FastAPI on one origin, with a private PostgreSQL database. Use a TLS reverse
proxy before sharing the application. The local server is not a public hosting setup.

## 1. Restore the validated bundle

Git contains code and public documentation. Restore these paths separately from
trusted source backups, preserving filenames and fingerprints:

| Path | Runtime use | Access |
|---|---|---|
| `data/processed/` | Validated features, frozen model, evaluation and source manifests | Read-only application; import writes `new_york/application_models/` |
| `data/raw/new_york/gtfs/archive/` | Five GTFS ZIP files with `.zip.receipt.json` receipts | Read-only |
| `reports/historical_alignment/` | Compatibility audit and unmatched-ridership records | Read-only |
| `data/app/hourly_benchmark/benchmark.json` | Optional precomputed hourly benchmark | Read-only |
| `data/app/monitor_snapshots/` | Downloadable historical playback snapshots | Writable, persistent |
| PostgreSQL | Versioned evidence, forecasts, proposals, decisions and live-history samples | Persistent private volume |

Only load fitted artifacts from the trusted release bundle. The importer verifies
the registered model hash. Do not distribute a whole local `data/app/` directory:
it may contain databases, backups and unrelated runtime records.

Run `python -m scripts.check_deployment --database` after import and the frontend
build. The check verifies catalog/model/GTFS fingerprints, required local files and
the imported route catalog. It does not substitute for browser and host acceptance.

## 2. Configure the host

Copy `.env.example` to an untracked `.env`. Set a strong, unique URL-safe
`POSTGRES_PASSWORD` (letters and digits avoid connection-URL escaping issues).
Add `MTA_BUS_TIME_API_KEY` only on the server when Live service is required.
The API key never belongs in Vite variables or frontend bundles.

Create the access JSON **outside the checkout** following [PLANNING_PILOT.md](PLANNING_PILOT.md).
Each account needs a unique password of at least 16 characters and a role:
`viewer`, `planner`, `reviewer` or `admin`. Set `ROUTER_USERS_FILE` to its host path
and `ROUTER_TRUSTED_ORIGINS` to the actual HTTPS origin. Basic authentication requires
TLS; protect the access file and restrict its OS permissions.

The container runs as UID/GID **10001**. On Linux, give that user write access only
to `data/app/monitor_snapshots/` and the importer's generated
`data/processed/new_york/application_models/` directory. Existing inputs need read
access. Prepare the host directories before running Compose; do not grant broad
write permissions to source data or secrets.

## 3. Build, import once, then serve

Requires Docker Engine and Compose v2 on the target host.

```sh
docker compose build application
docker compose up -d database
docker compose --profile setup run --rm import
docker compose -f compose.yaml -f compose.pilot.yaml up -d application
docker compose -f compose.yaml -f compose.pilot.yaml exec application python -m scripts.check_deployment --database --production
```

Normal application startup does not run an import or retrain a model. The runtime
filesystem is read-only except snapshot storage and temporary files. Source archives
and processed artifacts are mounted read-only. One API worker is the initial pilot
configuration; measure memory and response times before scaling it.

The HTTP port binds to `127.0.0.1:8001` by default. Forward it through the host's
HTTPS reverse proxy. Preserve `Host`, set the forwarded scheme, limit authentication
attempts, and allow enough response time for archived GTFS analysis. Do not expose
PostgreSQL or the Vite development server. The pilot requires configured sign-in for
all routes except the read-only health check.

## 4. Accept the running release

1. `/api/health` returns HTTP 200 with the installed data version. A healthy database
   alone is insufficient; this endpoint also checks the imported catalog.
2. Verify that anonymous access is rejected and that viewer accounts cannot save.
3. Confirm all 41 routes load, dates remain visible, and missing evidence stays unavailable.
4. Open a dated timetable, select a pattern, change a headway and compare bar/table
   indicators. Costs must remain labelled assumptions.
5. Generate an eligible historical forecast; changing route/date clears the old result.
6. Open live service with the key configured. Check source timestamps, destinations,
   missing estimates, stale responses and retained history. External feed outages do
   not imply zero buses or passengers.
7. Save and download a snapshot, restart the application, and confirm it remains available.
8. Run `python scripts/accept_release.py` against the target origin through
   `ROUTER_UI_URL` and `ROUTER_API_URL`. For authenticated browser checks, use a
   restricted test account via `ROUTER_TEST_USERNAME` and `ROUTER_TEST_PASSWORD`.

Runtime logs are rotated. Monitor HTTP 5xx responses, health, disk growth and live
collection timestamps. Existing data, user accounts and exports are a single pilot
workspace, not a multi-tenant product.

## 5. Backups and rollback

Keep PostgreSQL backups, model/source bundle hashes, snapshot files and access secrets
in separate protected storage. Pause writes for a consistent database/filesystem
backup. Run [the restore drill](PLANNING_PILOT.md#recovery-drill) on the host before
accepting it. Schedule backups and test recovery regularly.

Record the released image tag and data version. To roll back application code,
redeploy the previous image with the same persistent volumes; validate schema
compatibility first. A data rollback requires restoring the matching database and
snapshot bundle. Never run `docker compose down -v` as a normal update procedure.

## Release boundary

Container definitions are supplied; Docker is not installed on the current verification
machine. The target host must pass container startup, TLS/access, persistence and
restore checks before external deployment is accepted. Model operational acceptance
and measured planning benefits remain separate evidence requirements.
