import contextlib
import csv
import io
import json
from pathlib import Path
import tempfile
import unittest
from run_evaluation import collect, DryRun, load_cases, DEFAULT_CASES
from evaluate import FIELDS, summarize

class CollectionTests(unittest.TestCase):
    def test_fixed_suite_has_30_cases_per_supported_task(self):
        tasks = ['notes','outline','clarity','tone','grammar','table','caption','latex']
        cases = load_cases(DEFAULT_CASES, tasks)
        self.assertEqual(len(cases), 240)
        for task in tasks:
            self.assertEqual(sum(c['task'] == task for c in cases), 30)
    def test_stub_collection_preserves_evidence_but_never_rates_or_passes(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / 'run'
            cases = load_cases(DEFAULT_CASES, ['grammar'])[:1]
            with contextlib.redirect_stdout(io.StringIO()):
                path = collect(cases, out, DryRun(), 'stub', {'commit':'test'})
            with path.open(encoding='utf-8-sig', newline='') as stream:
                rows = list(csv.DictReader(stream))
            row = next(r for r in rows if r['case_id'] == cases[0]['id'])
            self.assertEqual(row['reviewer_a_rating'], '')
            self.assertEqual(row['reviewer_b_rating'], '')
            self.assertTrue((out / row['evidence_path']).is_file())
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                summarize(path, ['grammar'], verify_files=True)
            self.assertIn('reviewed=0/30', output.getvalue())
            with self.assertRaises(FileExistsError):
                collect(cases, out, DryRun(), 'stub', {})
    def test_execution_failures_are_recorded_and_count_as_unusable(self):
        class Broken:
            def run(self, *args, **kwargs):
                raise RuntimeError('controlled failure')
            def close(self):
                pass
        with tempfile.TemporaryDirectory() as folder:
            out=Path(folder) / 'run'
            with contextlib.redirect_stdout(io.StringIO()):
                path=collect(load_cases(DEFAULT_CASES,['grammar'])[:1], out, Broken(), 'real', {})
            output=io.StringIO()
            with contextlib.redirect_stdout(output):
                summarize(path, ['grammar'], verify_files=True)
            self.assertIn('execution failures=1', output.getvalue())
            self.assertIn('reviewed=1/30, both usable=0', output.getvalue())
    def test_missing_evidence_cannot_pass_verified_report(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'reviews.csv'
            row=dict.fromkeys(FIELDS,'')
            row.update(case_id='grammar-01',task='grammar',run_type='real',
                       input_or_paper_path='missing.txt',actual_output_path='missing.txt',
                       evidence_path='missing.txt',expected_checks='meaning',
                       reviewer_a_name='A',reviewer_b_name='B',
                       reviewer_a_rating='usable',reviewer_b_rating='usable')
            with path.open('w',newline='',encoding='utf-8-sig') as f:
                writer=csv.DictWriter(f,fieldnames=FIELDS);writer.writeheader();writer.writerow(row)
            output=io.StringIO()
            with contextlib.redirect_stdout(output):
                summarize(path,['grammar'],verify_files=True)
            self.assertIn('reviewed=0/30',output.getvalue())
    def test_case_paths_and_duplicate_ids_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'cases.jsonl'
            case={'id':'../../escape','task':'grammar','text':'Source.','expected_checks':'meaning'}
            path.write_text(json.dumps(case)+'\n')
            with self.assertRaises(ValueError):load_cases(path,['grammar'])
            case['id']='grammar-01';path.write_text((json.dumps(case)+'\n')*2)
            with self.assertRaises(ValueError):load_cases(path,['grammar'])

if __name__=='__main__':unittest.main()
