"""Independent coverage, paired-population and undefined-error checks."""
import unittest
import json
import hashlib
from pathlib import Path
import pandas as pd
from scripts.evaluation_evidence import coverage, score, validate_predictions


class EvaluationEvidenceTests(unittest.TestCase):
    def test_saved_assessment_respects_training_and_selection_release_boundaries(self):
        root=Path(__file__).resolve().parents[1]
        index_path=root/'data/processed/new_york/evaluation_evidence/index.json'
        if not index_path.exists():
            self.skipTest('Generate the local frozen evaluation evidence first')
        index=json.loads(index_path.read_text());body=(root/index['path']).read_bytes()
        self.assertEqual(hashlib.sha256(body).hexdigest(),index['sha256'])
        report=json.loads(body)
        self.assertLessEqual(pd.Timestamp(report['train_end']),pd.Timestamp(report['validation_start'])-pd.Timedelta(days=15))
        self.assertLessEqual(pd.Timestamp(report['validation_end']),pd.Timestamp(report['test_start'])-pd.Timedelta(days=15))
        excluded=pd.DataFrame(report['excluded_targets'])
        timing=excluded[excluded.reason.eq('model_training_outcomes_not_yet_available')]
        self.assertEqual(len(timing),574)
        self.assertTrue(pd.to_datetime(timing.payment_date).lt(report['validation_start']).all())
        valid=pd.DataFrame(report['overall']);valid=valid[valid['split'].eq('validation')]
        self.assertTrue(valid.rows.eq(1353).all())

    def test_missing_targets_history_and_candidate_absence_remain_distinct(self):
        features = pd.DataFrame({'bus_route': ['A']*4,
            'payment_date': pd.to_datetime(['2026-06-01','2026-06-02','2026-06-03','2026-06-04']),
            'actual': [0., None, 10., 20.], 'seasonal_count': [2, 4, 1, 4]})
        predictions = pd.DataFrame({'bus_route': ['A'], 'payment_date': pd.to_datetime(['2026-06-01']),
                                    'split': ['test'], 'model': ['baseline']})
        rows = coverage(features, predictions, ['A'], '2026-06-01', '2026-06-05', 'test', ['baseline'])
        self.assertEqual(list(rows.reason), ['scored', 'target_missing_or_quality_withheld',
            'insufficient_released_history', 'common_prediction_missing', 'source_row_absent'])
        self.assertEqual(len(rows), 5)

    def test_zero_actual_denominator_does_not_become_zero_wape(self):
        result = score(pd.DataFrame({'actual': [0., 0.], 'prediction': [0., 2.]}))
        self.assertEqual(result['MAE'], 1)
        self.assertIsNone(result['WAPE'])
        self.assertIsNone(score(pd.DataFrame(columns=['actual','prediction']))['MAE'])

    def test_training_outcomes_must_be_released_at_validation_issue(self):
        dates=pd.to_datetime(['2026-04-14','2026-04-15'])
        features=pd.DataFrame({'bus_route':['A']*2,'payment_date':dates,'actual':[3.,4.],'seasonal_count':[4,4]})
        predictions=pd.DataFrame({'bus_route':['A']*2,'payment_date':dates,'model':['baseline']*2,'split':['validation']*2})
        result=coverage(features,predictions,['A'],'2026-04-14','2026-04-15','validation',['baseline'],'2026-03-31')
        self.assertEqual(list(result.reason),['model_training_outcomes_not_yet_available','scored'])

    def test_unpaired_or_changed_actuals_are_rejected(self):
        features = pd.DataFrame({'bus_route':['A'],'payment_date':pd.to_datetime(['2026-06-01']),'actual':[3.]})
        predictions = pd.DataFrame({'bus_route':['A','A'],'payment_date':pd.to_datetime(['2026-06-01']*2),
            'split':['test']*2,'model':['candidate','baseline'],'actual':[3.,3.],'prediction':[2.,4.]})
        validate_predictions(features,predictions,['candidate','baseline'])
        with self.assertRaisesRegex(ValueError,'identical'):
            validate_predictions(features,pd.concat([predictions,predictions.assign(bus_route='B').iloc[:1]]),
                                 ['candidate','baseline'])
        changed = predictions.copy();changed.loc[:,'actual']=4.
        with self.assertRaisesRegex(ValueError,'targets differ'):
            validate_predictions(features,changed,['candidate','baseline'])


if __name__ == '__main__':
    unittest.main()
