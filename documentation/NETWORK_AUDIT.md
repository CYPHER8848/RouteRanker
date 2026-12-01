# Network audit workspace

The audit combines demand, scheduled timetable and stop-set evidence for one route and a selected period. It produces 13 checks with three statuses: supported, review_required and data_unavailable. Supported means the evidence is available for inspection. It does not certify network quality. No composite efficiency score or automatic service-change decision is calculated.

## Demand

The report counts released daily observations and summarizes hourly peak evidence and complete-date demand/service comparisons. Boarding events combine both directions and do not establish occupancy. Positive-demand/zero-service hours are source-review items, not crowding labels. Hourly source data cover July?September 2026 only.

## Scheduled timetable audit

Headways remain separate by service date, direction_id, origin stop and ordered stop pattern. Partial-calendar rows are excluded. The default review limits are a 60-minute maximum scheduled gap and a median daily gap coefficient of variation above 1, with at least five service dates. These are configurable project screening choices, not agency service standards.

Displayed headway statistics are a median of daily pattern medians, the largest scheduled gap across selected pattern-dates and a median of daily gap coefficients of variation. They are not a pooled route headway or observed reliability statistic. First/last columns show the earliest first and latest last departure across the included pattern-dates. Service-day times beyond 24:00 remain extended. Means and date counts apply only to source dates where that pattern appears; inactive dates are not imputed as zero.

Direction 0/1 is not automatically labelled inbound/outbound. The installed demand observations cannot be divided into measured directional demand.

## Stop-set context

The report shows shared stops, Jaccard and selected-only/peer-only counts for each peer. These are bidirectional unique-stop sets for a labelled snapshot. Selected-only means exclusive relative to that peer, not the whole network. By default, pairs with shared stops and Jaccard at least 0.3 become investigation candidates. Shared corridors can be useful; this rule does not establish redundancy or justify merging routes.

The available structural snapshot is withheld when its conservative availability date is later than the requested period end or replay clock. It is not substituted into an earlier period.

## Availability and persistence

Observed data are capped at the replay reporting cutoff. Scheduled evidence may extend through the virtual date when its contributing snapshot was captured strictly before that date. Source hashes are verified against feature_manifest.json during offline import. Existing data versions, forecasts and saved reports are retained.

Save audit snapshot appends a report with a unique ID, data/session versions, observation and schedule boundaries, thresholds, source fingerprints and a canonical JSON SHA-256. Download audit evidence exports the saved report, saving a snapshot first when necessary. The API verifies the stored hash before returning the attachment. The hash is an integrity reference, not a digital signature. Saved reports are not service instructions.

Seven additional checks explicitly require missing inputs: stop/segment demand, passenger feedback, destination/walking accessibility, actual punctuality/transfers, occupancy/capacity, safety and EV/fleet feasibility. Their absence does not imply that the underlying network fails those checks.

## Reproduction

Run python -m backend.import_data to import the verified audit inputs, then python scripts/network_audit.py to export the dated M34+ example. Notebook 15_network_audit.ipynb verifies the exported fingerprint and presents the checklist, timetable evidence and structural overlap figures.

GET /api/routes/{route}/audit accepts the shared date/day-type/mode controls and minimum_days, gap_limit_minutes, cv_limit and overlap_limit. POST /api/network-audits calculates and saves a report; GET /api/network-audits retrieves eligible saved reports. GET /api/network-audits/{audit_id}/download returns the verified JSON attachment under the same version, session and replay availability restrictions.

The frontend proxy defaults to port 8001. When that port is occupied, set ROUTER_API_URL to the chosen API origin before starting Vite. Browser helpers that make direct API calls use the same environment variable. For example, run the API on 8001 and set ROUTER_API_URL=http://127.0.0.1:8001 in the frontend terminal.
