import contextlib
import csv
import io
import json
from pathlib import Path
import tempfile
import unittest
from import_saved import extract_state, import_saved

class ImportTests(unittest.TestCase):
    def state(self):
        rows=[{'id':f'{task}-{i:02}','task':task,'input':'Source.','output':'Result.',
               'status':'ok','ai_review':{'usable_with_at_most_minor_edits':True}}
              for task in ('notes','outline','clarity','tone','grammar') for i in range(1,31)]
        rows[0].update(status='error',error='recorded failure');rows[0].pop('output')
        return {'quality':rows}
    def test_import_preserves_errors_and_never_prefills_human_ratings(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder); report=root/'report.txt';report.write_text('Historical report\n'+json.dumps(self.state()))
            with contextlib.redirect_stdout(io.StringIO()):
                path=import_saved(report,root/'imported')
            with path.open(encoding='utf-8-sig',newline='') as f:rows=list(csv.DictReader(f))
            self.assertEqual(sum(r['run_type']=='real' for r in rows),150)
            self.assertTrue(all(not r['reviewer_a_rating'] and not r['reviewer_b_rating'] for r in rows))
            self.assertTrue(rows[0]['notes'].startswith('EXECUTION_ERROR:'))
            self.assertIn('ai_review',(root/'imported'/'outline-01'/'evidence.json').read_text())
            with self.assertRaises(FileExistsError):import_saved(report,root/'imported')
    def test_incomplete_or_ambiguous_report_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            report=Path(folder)/'report.txt';state=self.state();state['quality'].pop()
            report.write_text(json.dumps(state))
            with self.assertRaises(ValueError):extract_state(report)
            report.write_text(json.dumps(self.state())+'\n'+json.dumps(self.state()))
            with self.assertRaises(ValueError):extract_state(report)
    def test_case_id_path_injection_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            report=Path(folder)/'report.txt';state=self.state();state['quality'][0]['id']='../escape'
            report.write_text(json.dumps(state))
            with self.assertRaises(ValueError):extract_state(report)

if __name__=='__main__':unittest.main()
