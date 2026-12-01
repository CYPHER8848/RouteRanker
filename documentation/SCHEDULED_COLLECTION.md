# Scheduled collection on GitHub Actions

The default branch of the personal RouteRanker repository runs two jobs directly
against an initialized hosted PostgreSQL database. Render can be asleep.

| Job | Schedule (UTC) | Output |
| --- | --- | --- |
| Daily demand | 12:43 daily | Complete released route-day totals, scores for eligible registered forecasts, and tomorrow's registered model and baseline |
| Live sampled service | At minute 23 every three hours | Timestamped MTA Bus Time snapshots in `rr_live_samples` |

GitHub schedules can run late or be skipped. This is limited sampling for a pilot.
The boarding registry uses the validated frozen model and scores outcomes only
after the release holdback. Model promotion still requires a separate evaluation.

## Activate

1. Import the validated study data into Neon using `python -m backend.import_data`
   and the application deployment bundle. Confirm its route catalog is available.
2. In GitHub **Settings > Secrets and variables > Actions**, add repository
   secrets `ROUTER_DATABASE_URL` (Neon PostgreSQL connection string, with TLS)
   and `MTA_BUS_TIME_API_KEY` (needed for the live job).
3. Set the repository variable `ROUTER_JOB_ROUTES` if changing the default pilot
   routes `M34+,M34A+,M102`. Choose one to five routes.
4. Set the repository variable `ROUTER_SCHEDULED_COLLECTION` to `enabled`.
   In **Actions > Scheduled RouteRanker collection**, manually run each job and
   check the resulting database records before relying on the schedule.
5. Set `ROUTER_LIVE_COLLECTOR=0` in the Render service once Actions owns
   collection. Live positions remain separately available from MTA Bus Time.

The daily job downloads the fitted model from the private GitHub release
`forecast-worker-model-v1` and verifies its SHA-256 before extraction.
The asset contains the selected fitted model and manifest. The full data bundle
remains a separate deployment input. GitHub secrets and database contents stay
outside the repository. Remove the enable variable to pause both jobs.
