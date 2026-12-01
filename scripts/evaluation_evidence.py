"""Audit frozen forecasts and save reviewable evaluation evidence without retraining."""
from pathlib import Path
import hashlib
import json
import sys

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def score(frame):
    error = frame.prediction - frame.actual
    total = float(frame.actual.sum())
    return {'rows': len(frame), 'MAE': float(error.abs().mean()) if len(frame) else None,
            'RMSE': float(np.sqrt((error ** 2).mean())) if len(frame) else None,
            'WAPE': float(error.abs().sum() / total) if total > 0 else None,
            'bias': float(error.mean()) if len(frame) else None,
            'actual_total': total}


def breakdown(predictions, columns):
    return [dict(zip(columns, keys if isinstance(keys, tuple) else (keys,)), **score(group))
            for keys, group in predictions.groupby(columns, observed=True, sort=True)]


def coverage(features, predictions, routes, start, end, split, models, training_end=None, delay_days=14):
    """Account for every expected target, including absent and quality-withheld rows."""
    grid = pd.MultiIndex.from_product([routes, pd.date_range(start, end)],
                                     names=['bus_route', 'payment_date']).to_frame(index=False)
    grid = grid.merge(features[['bus_route', 'payment_date', 'actual', 'seasonal_count']],
                      on=['bus_route', 'payment_date'], how='left', validate='one_to_one', indicator=True)
    counts = predictions[predictions.split.eq(split)].groupby(['bus_route', 'payment_date']).model.nunique()
    grid['predicted_models'] = counts.reindex(pd.MultiIndex.from_frame(
        grid[['bus_route', 'payment_date']])).fillna(0).to_numpy()
    grid['reason'] = np.select([
        grid._merge.eq('left_only'), grid.actual.isna(), grid.seasonal_count.lt(2),
        grid.predicted_models.ne(len(models))], [
        'source_row_absent', 'target_missing_or_quality_withheld', 'insufficient_released_history',
        'common_prediction_missing'], default='scored')
    if training_end is not None:
        unavailable = grid.payment_date.sub(pd.Timedelta(days=delay_days + 1)).lt(pd.Timestamp(training_end))
        grid.loc[unavailable & grid.reason.eq('scored'), 'reason'] = 'model_training_outcomes_not_yet_available'
    grid['split'] = split
    return grid.drop(columns='_merge')


def validate_predictions(features, predictions, models):
    keys = ['split', 'bus_route', 'payment_date']
    if predictions.duplicated(keys + ['model']).any():
        raise ValueError('Duplicate forecast keys')
    if set(predictions.model) != set(models):
        raise ValueError('Unexpected candidate population')
    grouped = predictions.groupby(keys)
    if not grouped.model.nunique().eq(len(models)).all() or not grouped.actual.nunique().eq(1).all():
        raise ValueError('Candidates do not share identical target populations')
    if not np.isfinite(predictions[['actual', 'prediction']]).all().all() or predictions.prediction.lt(0).any():
        raise ValueError('Invalid forecast outcomes')
    joined = predictions.merge(features[['bus_route', 'payment_date', 'actual']],
                               on=['bus_route', 'payment_date'], suffixes=('', '_source'), validate='many_to_one')
    if len(joined) != len(predictions) or not np.allclose(joined.actual, joined.actual_source):
        raise ValueError('Prediction targets differ from frozen features')


def build(root=ROOT):
    root = Path(root)
    base = root / 'data/processed/new_york'
    folder = base / 'daily_replay_experiment'
    manifest_path = folder / 'manifest.json'
    manifest = json.loads(manifest_path.read_text())
    sources = {}

    def pin(path, expected=None):
        value = sha(path)
        if expected and expected != value:
            raise ValueError(f'Frozen source changed: {path.name}')
        sources[path.relative_to(root).as_posix()] = value
        return value

    manifest_hash = pin(manifest_path)
    for name, expected in manifest['products'].items():
        pin(folder / name, expected)
    clean_manifest = json.loads((base / 'cleaning_manifest.json').read_text())
    pin(base / 'cleaning_manifest.json')
    for name in ['daily_clean', 'route_crosswalk']:
        pin(base / f'{name}.csv', clean_manifest['products'][name]['sha256'])
    features = pd.read_csv(folder / 'features.csv', parse_dates=['payment_date', 'available_through'])
    predictions = pd.read_csv(folder / 'predictions.csv', parse_dates=['payment_date'])
    models = ['random_forest', 'ridge', 'seasonal_mean4', 'seasonal_latest']
    validate_predictions(features, predictions, models)
    if not features.available_through.eq(features.payment_date - pd.Timedelta(days=15)).all():
        raise ValueError('Forecast reporting policy changed')
    lookup = features.set_index(['bus_route', 'payment_date']).actual
    for lag in [1, 7, 14, 21, 28, 35, 42]:
        dates = features.payment_date - pd.Timedelta(days=lag)
        expected = lookup.reindex(pd.MultiIndex.from_arrays([features.bus_route, dates])).to_numpy()
        expected[dates.gt(features.available_through)] = np.nan
        if not np.allclose(features[f'lag_{lag}'], expected, equal_nan=True):
            raise ValueError(f'Lag {lag} violates exact-date availability')
    train = features[features.payment_date.le(manifest['train_end']) & features.actual.notna() & features.seasonal_count.ge(2)]
    cuts = train.actual.quantile([1/3, 2/3]).to_list()
    original_predictions = predictions.copy()
    delay_days = manifest['reporting_delay_complete_days']
    earliest_issue = pd.Timestamp(manifest['train_end']) + pd.Timedelta(days=delay_days + 1)
    frozen_cutoff = pd.Timestamp(manifest['frozen_before']) - pd.Timedelta(days=delay_days + 1)
    if pd.Timestamp(manifest['validation_end']) > frozen_cutoff:
        raise ValueError('Validation outcomes unavailable at model freeze')
    predictions = predictions[predictions.payment_date.ge(earliest_issue)].copy()
    predictions['day_type'] = predictions.payment_date.dt.dayofweek.map(
        lambda d: 'Weekday' if d < 5 else 'Saturday' if d == 5 else 'Sunday')
    predictions['month'] = predictions.payment_date.dt.strftime('%Y-%m')
    predictions['demand_band'] = np.select([predictions.actual.le(cuts[0]), predictions.actual.le(cuts[1])],
                                          ['lower', 'middle'], default='higher')
    routes = sorted(features.bus_route.unique())
    original_val_start = (pd.Timestamp(manifest['train_end']) + pd.Timedelta(days=1)).date().isoformat()
    val_start = max(pd.Timestamp(original_val_start), earliest_issue).date().isoformat()
    covered = pd.concat([
        coverage(features, original_predictions, routes, original_val_start, manifest['validation_end'],
                 'validation', models, manifest['train_end'], delay_days),
        coverage(features, original_predictions, routes, manifest['test_start'], manifest['test_end'],
                 'test', models, manifest['train_end'], delay_days)], ignore_index=True)
    counts = covered.groupby(['split', 'reason']).size().rename('targets').reset_index()
    route_coverage = covered.groupby(['split', 'bus_route']).agg(expected=('reason', 'size'),
        generated=('predicted_models', lambda s: int(s.eq(len(models)).sum())),
        scored=('reason', lambda s: int(s.eq('scored').sum()))).reset_index()
    route_coverage['prediction_coverage'] = route_coverage.generated / route_coverage.expected
    route_coverage['evaluation_coverage'] = route_coverage.scored / route_coverage.expected
    daily = pd.read_csv(base / 'daily_clean.csv', parse_dates=['payment_date'])
    quality = daily[daily.bus_route.isin(routes) & daily.payment_date.between(original_val_start, manifest['test_end'])]
    # This is a retrospective target-quality sensitivity, never a serving predictor.
    sensitivity = predictions.merge(quality[['bus_route', 'payment_date', 'published_boardings']],
        on=['bus_route', 'payment_date'], validate='many_to_one')
    sensitivity['actual'] = sensitivity.published_boardings
    alignment = {}
    for name, date_col in [('unmatched_ridership', 'payment_date'), ('route_date_compatibility_audit', 'service_date')]:
        path = root / f'reports/historical_alignment/{name}.csv'
        pin(path)
        frame = pd.read_csv(path, dtype={'bus_route': 'string'}, parse_dates=[date_col])
        if name == 'unmatched_ridership':
            frame['scope'] = np.where(frame.bus_route.isin(routes), 'selected_network', 'outside_selected_network')
            grouping = ['bus_route', 'scope', 'reason']
        else:
            frame = frame[frame.payment_date.isna()].copy()
            frame['scope'] = np.where(frame.bus_route.isin(routes), 'selected_network', 'outside_selected_network')
            frame['reason'] = 'scheduled_service_without_demand_record'
            grouping = ['bus_route', 'scope', 'reason']
        rows = frame.groupby(grouping).agg(affected_route_dates=(date_col, 'size'), first_date=(date_col, 'min'),
                                           last_date=(date_col, 'max')).reset_index()
        for col in ['first_date', 'last_date']:
            rows[col] = rows[col].dt.strftime('%Y-%m-%d')
        alignment['demand_without_schedule' if name == 'unmatched_ridership' else 'schedule_without_demand'] = rows.to_dict('records')
    validation_scores = pd.DataFrame(breakdown(predictions[predictions.split.eq('validation')], ['model']))
    selected = validation_scores.sort_values(['MAE', 'model']).iloc[0].model
    if selected != manifest['selected_by_validation']:
        raise ValueError('Frozen validation selection does not reconcile')
    source_targets = features[features.payment_date.between(original_val_start, manifest['test_end'])]
    excluded = covered[covered.reason.ne('scored')].copy()
    excluded['payment_date'] = excluded.payment_date.dt.strftime('%Y-%m-%d')
    # No raw observations or forecasts are changed by this evidence extension.
    report = {
        'schema_version': 'evaluation_evidence_v2', 'model_version': f'daily_{selected}_{manifest_hash[:12]}',
        'status': 'retrospective_evaluation_not_operational_acceptance', 'selected_by_validation': selected,
        'units': 'published boardings per route/payment-clock date', 'agency_key': 'mta_manhattan',
        'timezone': 'America/New_York', 'target_grain': 'route/payment_date; both directions combined',
        'issue_time': '00:00 America/New_York on each target date', 'horizon': 'one payment-clock day; daily rolling issue',
        'reporting_policy': '14 complete intervening days; assumed replay policy, not verified publisher arrival history',
        'train_end': manifest['train_end'], 'validation_start': val_start, 'validation_end': manifest['validation_end'],
        'original_validation_start': original_val_start,
        'validation_timing_note': 'The original validation window begins before training outcomes are released. Those early targets are preserved but excluded from the compliant assessment. The same candidate wins on the eligible validation subset; no model or test prediction is rewritten.',
        'test_start': manifest['test_start'], 'test_end': manifest['test_end'],
        'overall': breakdown(predictions, ['split', 'model']),
        'by_route': breakdown(predictions, ['split', 'model', 'bus_route']),
        'by_day_type': breakdown(predictions, ['split', 'model', 'day_type']),
        'by_month': breakdown(predictions, ['split', 'model', 'month']),
        'by_demand_band': breakdown(predictions, ['split', 'model', 'demand_band']),
        'demand_band_definition': {'training_only_tertile_cutpoints': cuts,
            'interpretation': 'Bands use actual target demand for diagnostics only; never forecast predictors or eligibility gates.'},
        'coverage': counts.to_dict('records'), 'route_coverage': route_coverage.to_dict('records'),
        'excluded_targets': excluded[['split', 'bus_route', 'payment_date', 'reason']].to_dict('records'),
        'target_quality': {'candidate_source_targets': len(source_targets),
            'missing_or_withheld': int(source_targets.actual.isna().sum()),
            'published_vs_analysis_same_scored_population': breakdown(sensitivity, ['split', 'model']),
            'limitation': 'No prediction is fabricated for excluded targets. No score over all excluded targets is claimed. Quality masks are retrospective study annotations, not verified point-in-time publisher vintages.'},
        'alignment': alignment, 'sources': sources,
        'validation': {'exact_date_lags': True, 'candidate_population_identical': True,
            'pipeline_and_product_hashes': True, 'frozen_selection_reconciled': True,
            'training_outcomes_available_for_scored_dates': True,
            'earliest_issue_with_released_training_labels': earliest_issue.date().isoformat(),
            'validation_outcomes_released_by_freeze': True},
        'limits': ['Historical reconstruction, not prospective validation.',
            'No hourly forecasting model is included; hourly outputs are descriptive.',
            'No occupancy, actual punctuality or causal service-change outcomes are observed.',
            'The fixed cohort is 41 routes; new-route forecasting needs separate validation.']}
    # Round-trip sanitizes numpy scalars and rejects non-finite output.
    return json.loads(json.dumps(report, default=lambda v: v.item(), allow_nan=False))


def main():
    report = build()
    body = json.dumps(report, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    digest = hashlib.sha256(body).hexdigest()
    folder = ROOT / 'data/processed/new_york/evaluation_evidence'
    folder.mkdir(exist_ok=True)
    path = folder / f'{digest}.json'
    if path.exists() and path.read_bytes() != body:
        raise ValueError('Existing evaluation evidence changed')
    path.write_bytes(body)
    (folder / 'index.json').write_text(json.dumps({'path': path.relative_to(ROOT).as_posix(),
        'sha256': digest, 'model_version': report['model_version']}, indent=2))
    print(json.dumps({'path': str(path), 'model': report['model_version'], 'coverage': report['coverage'],
                      'checks': report['validation']}, indent=2))


if __name__ == '__main__':
    main()
