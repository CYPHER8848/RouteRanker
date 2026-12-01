# Capability and acceptance contract

RouteRanker is a historical bus-planning decision-support prototype for a fixed cohort of 41 Manhattan routes. A single suitable network is the selected scope. The primary stack is React, TypeScript, Vite, FastAPI and PostgreSQL. Earlier Streamlit experiments are retained separately.

## Input and output contracts

| Contract | Implementation and evidence | Qualification |
|---|---|---|
| Source identity | Receipts, URLs, retrieval timestamps, SHA-256 and schemas; notebooks 01–03 | Mutable upstream downloads may differ from the frozen collection |
| Agency and route identity | MTA Manhattan cohort, exact source route-ID crosswalk, America/New_York timezone | Similar display names are not silently combined |
| Observation semantics | Published boarding estimates; fare categories aggregated; transfers retained separately | Transfers are already included in boardings; totals are not unique passengers or occupancy |
| Observation grain | Daily route/payment-clock date; descriptive hourly route/payment-clock hour | Both directions combined; missing records remain distinct from genuine zeros |
| Historical scheduled supply | Five whole archived Manhattan feeds, calendar additions/removals and version-labelled geometry | Sparse captures do not establish every intervening timetable revision |
| Clock alignment | GTFS service-day times, overnight context, clock-hour duration integration and conservation checks | Ambiguous DST and incomplete calendars are excluded from validated comparisons |
| Unmatched inputs | Both demand-without-schedule and schedule-without-demand identifiers, periods and counts | Outside-cohort observations remain separate from selected-network gaps |
| Forecast target and horizon | Daily boardings, issued at 00:00 local on the target day; one-day rolling horizon | Retrospective reconstruction, not a forecast issued in real historical time |
| Input availability | Four exact seasonal date lags; 14 complete intervening days excluded | Assumed replay release policy, not verified publisher arrival history |
| Preprocessing and inference | Training-only fitted preprocessing, frozen pipeline hashes, explicit insufficient-history/fallback states | No request-time fitting; new-route deployment needs separate validation |
| Evaluation | Same-target seasonal baselines, MAE/RMSE/WAPE, coverage and route/day-type/month/demand-level errors | Undefined WAPE stays unavailable; selection uses validation, not test results |
| Grouping | Defined profile period, scaling, candidate counts, outliers and stability checks; notebook 09 | Exploratory similarity, not performance classification |
| Ranking | Named metric, direction, peer cohort, period, units, sample requirement and configuration version | Ratios use matched dates; no universal minimum sample claim |
| Scenarios | Saved baseline, changed trips, demand stress assumption, deltas, source/model identity and zero-service handling | Fixed clock-date service-hour exposure per departure is an assumption, not a measured trip cycle |
| Application | Coverage, history/maps, paired comparisons, review, groups, forecasts, replay, hourly analysis and network audit | Modes, versions and unavailable states are visible |
| Persistence | Versioned PostgreSQL records; reset retains history; evidence exports have integrity hashes | No automatic operational service changes |
| Reproducibility | Verified offline imports, executed notebooks, tests and fresh-schema reimport check | Container and independent-machine deployment need separate environment checks |

## Evaluated daily experiment

The frozen pipeline trains through 31 March 2026, validates through 17 May and tests on June–July. Validation selects Random Forest. The test contains 2,501 common route/date targets. Of 1,927 original validation targets, 574 precede availability of the training outcomes under the reporting holdback. They remain preserved but are excluded from the compliant assessment. The 1,353 eligible validation targets cover 15 April through 17 May, and still select the same Random Forest. The evidence builder independently verifies candidate keys, actual targets, exact-date lag availability, pipeline/product fingerprints and validation selection. Notebook 16 and Forecasts expose these results.

Demand-level cutpoints come from training observations only. Actual target demand assigns error-analysis bands after prediction; these labels never become predictors or serving eligibility gates. Published-versus-analysis sensitivity uses the same stored predictions and reports its population. It does not fabricate predictions for excluded targets. Retrospective quality annotations are not point-in-time publisher vintages.

The original daily experiment and the separate schedule-feature experiment retain different training populations and conclusions. The schedule-aware candidate did not outperform its seasonal baseline and was not promoted. Existing models and saved forecasts are preserved.

## Conditional capabilities

| Capability | Current treatment | Evidence needed for a stronger claim |
|---|---|---|
| Hourly forecasting | Observed hourly analysis only; no hourly model | Separate target/horizon, release-aware lags, seasonal baselines and chronological evaluation |
| Crowding classification | Unavailable on installed observations | Observed vehicle/segment/time load, defensible capacity or independent labels |
| Actual reliability | Unavailable | Actual arrival/departure/completed-trip observations and matching definitions |
| Accessibility/equity | Not measured by stop overlap | Walking/road network, destinations, demographics and validated accessibility calculations |
| Operational allocation/timetabling | Conditional frequency arithmetic only | Fleet, crew, cycle/turnaround, budget, coverage and operational feasibility validation |
| Measured improvement | Not claimed | Intervention and outcome evaluation |
| Current/live operation | Historical mode and labelled replay only | Updated compatible observations and verified availability |

These are evidence boundaries, not missing labels to invent. Software acceptance does not establish operational forecast acceptance. See [APPLICATION.md](APPLICATION.md), [ACCEPTANCE.md](ACCEPTANCE.md) and [REQUIREMENTS.md](REQUIREMENTS.md).
