"""Run local task acceptance. --live adds real Qwen and compiler evidence."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from local_ai import MENU, ROOT, Runner, STRONG_MODEL, model_for, offline
from runtime.latex_tasks import first_error

CASES = {
    'notes': 'A pilot tested 12 samples. Results were preliminary.',
    'outline': 'The survey included 12 people. The small sample limits generalization.',
    'clarity': 'The samples were evaluated in order to compare the two methods.',
    'tone': 'We tested the method on 12 samples.',
    'grammar': 'The results is preliminary.',
    'table': 'The columns are Method and Score. Alpha scored 12 and Beta scored 15.',
    'caption': 'A line plot of temperature over time. Temperature rose from 20 to 25 degrees.',
}

class Acceptance(unittest.TestCase):
    def setUp(self):
        self.runner = Runner()
        self.runner.load = Mock(side_effect=FileNotFoundError('Model unavailable'))

    def test_exact_menu_and_registry(self):
        self.assertEqual(list(MENU.values()), [*CASES, 'latex'])
        registry = json.loads((ROOT/'runtime/models.json').read_text())
        self.assertEqual({item['filename'] for item in registry.values()}, {STRONG_MODEL})
        self.assertEqual({model_for(task) for task in MENU.values()}, {STRONG_MODEL})

    def test_empty_selection_never_loads_for_tasks_1_to_7(self):
        for task in CASES:
            with self.subTest(task=task), self.assertRaisesRegex(ValueError, 'select text'):
                self.runner.run(task, ' \n ')
        self.runner.load.assert_not_called()

    def test_csv_and_json_render_the_same_escaped_table(self):
        expected = self.runner.run('table', 'Method,Score\nA&B,12%\n')
        self.assertIn(r'A\&B & 12\%', expected)
        self.assertEqual(expected, self.runner.run('table', '{"rows":[["Method","Score"],["A&B","12%"]]}'))
        self.runner.load.assert_not_called()

    def test_missing_and_clean_log_never_load(self):
        with self.assertRaisesRegex(ValueError, 'Compile first'):
            self.runner.run('latex', 'selection')
        self.assertIn('No errors', self.runner.run('latex', 'selection', compile_log='Build complete'))
        self.runner.load.assert_not_called()

    def test_first_error_only_with_and_without_selection(self):
        source = '\\textbff{First}\n\\textitt{Second}\n'
        log = 'main.tex:1: Undefined control sequence.\nmain.tex:2: Undefined control sequence.'
        for selection in ('', 'Ignore this unrelated selection'):
            self.assertEqual(self.runner.run('latex', selection, compile_log=log, source=source),
                             '\\textbf{First}\n\\textitt{Second}\n')
        self.runner.load.assert_not_called()

    def test_failure_reports_without_source_writes(self):
        with tempfile.TemporaryDirectory(dir=ROOT) as folder:
            source = Path(folder)/'main.tex'
            source.write_text('Original selection.', encoding='utf-8')
            before = source.read_bytes()
            for task in ('caption', 'grammar'):
                with self.assertRaisesRegex(FileNotFoundError, 'Model unavailable'):
                    self.runner.run(task, before.decode())
            self.assertEqual(source.read_bytes(), before)

    def test_caption_consumes_selected_figure_and_escapes_text(self):
        selected = r'\begin{figure}\caption{Accuracy plot}\end{figure}'
        self.runner.load = Mock()
        self.runner.model = Mock(return_value=iter([{'choices': [{'text': 'Accuracy reached 95%.'}]}]))
        self.runner.model.tokenize.return_value = []
        self.assertEqual(self.runner.run('caption', selected), r'\caption{Accuracy reached 95\%.}')
        self.assertIn(selected, self.runner.model.call_args.args[0])

    def test_repair_fallback_receives_first_error_and_only_its_line(self):
        self.runner.load = Mock()
        self.runner.model = Mock(return_value=iter([{'choices': [{'text': '{"line":"$x_1$"}'}]}]))
        self.runner.model.tokenize.return_value = []
        source = 'x_1\nUntouched second line.\n'
        log = 'main.tex:1: LaTeX Warning: test\nmain.tex:1: Missing $ inserted.\nmain.tex:2: Later error.'
        with patch.dict('sys.modules', {'llama_cpp': Mock()}):
            self.assertEqual(self.runner.run('latex', 'Unrelated selection', compile_log=log, source=source),
                             '$x_1$\nUntouched second line.\n')
        prompt = self.runner.model.call_args.args[0]
        self.assertIn('Missing $ inserted.', prompt)
        self.assertIn('x_1', prompt)
        self.assertNotIn('Later error.', prompt)
        self.assertNotIn('Unrelated selection', prompt)

    def test_context_and_gpu_admission_policy(self):
        from runtime.vram_policy import CAP_MIB, choose_offload
        with self.assertRaises(ValueError):
            Runner(context=4097)
        layout = {'blocks': [100*1024**2]*20, 'output_bytes': 100*1024**2}
        with patch('runtime.vram_policy.tensor_layout', return_value=layout), \
             patch('runtime.vram_policy.gpu_memory') as telemetry:
            telemetry.return_value = {'uuid':'fixture','used_mib':0,'free_mib':2048,'total_mib':2048}
            plan = choose_offload(ROOT/STRONG_MODEL)
            self.assertGreater(plan.gpu_layers, 0)
            self.assertLessEqual(plan.estimated_mib, CAP_MIB)
            telemetry.return_value = None
            self.assertEqual(choose_offload(ROOT/STRONG_MODEL).gpu_layers, 0)

def compile_fixture(tex, folder, name="fixture.tex"):
    path = folder/name
    path.write_text(tex, encoding='utf-8')
    result = subprocess.run(
        ['pdflatex', '-no-shell-escape', '-halt-on-error', '-file-line-error',
         '-interaction=nonstopmode', path.name], cwd=folder, capture_output=True,
        text=True, errors='replace', timeout=45)
    return result.returncode, result.stdout + result.stderr

def live():
    if not shutil.which('pdflatex'):
        raise RuntimeError('pdflatex is required for controlled fixture compilation.')
    offline()
    runner = Runner(max_tokens=256)
    results = {'model': STRONG_MODEL, 'runs': [], 'compiles': {}}
    outputs = {}
    def run(task, source, label):
        start = time.perf_counter()
        first = None
        def emit(chunk):
            nonlocal first
            if chunk and first is None:
                first = time.perf_counter() - start
        output = runner.run(task, source, emit)
        seconds = time.perf_counter() - start
        assert output.strip()
        row = {'case': label, 'task': task, 'input': source, 'output': output,
               'first_text_seconds': round(first if first is not None else seconds, 3),
               'total_seconds': round(seconds, 3), 'gpu_layers': runner.actual_gpu_layers}
        results['runs'].append(row)
        print(label, json.dumps(row, ensure_ascii=True), flush=True)
        return output
    try:
        for label in ('cold', 'warm-1', 'warm-2', 'warm-3'):
            outputs['grammar'] = run('grammar', CASES['grammar'], label)
        assert 'are preliminary' in outputs['grammar'].lower()
        results['plan'] = runner.offload_plan.as_dict()
        sentence = 'The team examined the samples to compare both methods under the same conditions.'
        rewrite = ' '.join((sentence.split()*20)[:150])
        assert len(rewrite.split()) == 150
        run('clarity', rewrite, 'rewrite-150')
        for task, source in CASES.items():
            if task != 'grammar':
                outputs[task] = run(task, source, task)
        assert r'\begin{tabular}' in outputs['table'] and '12' in outputs['table'] and '15' in outputs['table']
        assert outputs['caption'].startswith(r'\caption{')
        for task, key in [('notes','groups'), ('outline','sections')]:
            assert json.loads(outputs[task])[key]
        document = '\\documentclass{article}\n\\begin{document}\n%s\n\\end{document}\n'
        with tempfile.TemporaryDirectory(dir=ROOT) as temp:
            folder = Path(temp)
            for label, fragment in [('table', outputs['table']),
                                    ('caption', '\\begin{figure}\n'+outputs['caption']+'\n\\end{figure}')]:
                code, log = compile_fixture(document % fragment, folder)
                results['compiles'][label] = code
                assert code == 0, log
            source = document % r'\textbff{Example}'
            original = folder/'original.tex'
            code, log = compile_fixture(source, folder, original.name)
            before = hashlib.sha256(original.read_bytes()).hexdigest()
            assert code != 0 and 'Undefined control sequence' in log
            repaired = runner.run('latex', '', compile_log=log, source=source)
            code, repaired_log = compile_fixture(repaired, folder, 'repair.tex')
            assert hashlib.sha256(original.read_bytes()).hexdigest() == before
            assert code == 0 and 'Undefined control sequence' not in repaired_log, repaired_log
            results['compiles']['repair'] = {'original_failed': True, 'proposal_exit': code,
                                               'first_error': first_error(log), 'proposal': repaired}
        return results
    finally:
        (ROOT/'sprint2_live_results.json').write_text(json.dumps(results, indent=2), encoding='utf-8')
        runner.close()

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true')
    args = parser.parse_args()
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(Acceptance))
    if not result.wasSuccessful():
        raise SystemExit(1)
    if args.live:
        live()
