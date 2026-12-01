"""Run and checkpoint 30 cases per task with explicit automatic checks."""
from collections import Counter
import json
from pathlib import Path
import tempfile
import time

from local_ai import ROOT, STRONG_MODEL, Runner, offline
from test_requirements import evaluate_case, quality_cases
from verify_sprint2 import compile_fixture
from runtime.latex_tasks import escape

DOCUMENT = "\\documentclass{article}\n\\begin{document}\n%s\n\\end{document}\n"
APPENDIX = ROOT / 'APPENDIX_A_240_CASES.jsonl'


def cases():
    yield from quality_cases()
    for index in range(1, 31):
        label = f'Sample {index}'
        if index % 2:
            table = json.dumps([['Name', 'Count'], [label, index]])
        else:
            table = f'Name,Count\n{label},{index}'
        yield dict(id=f'table-{index:02}', task='table', text=table, label=label, count=index)
        yield dict(id=f'caption-{index:02}', task='caption',
                   text=f'A line plot of temperature over time. Temperature rose from {20+index} to {25+index} degrees.',
                   checks={'preserve': [str(20+index), str(25+index)], 'concepts': [
                       {'name': 'temperature', 'patterns': ['temperature']},
                       {'name': 'time', 'patterns': ['time']}]})
        typo, command = [('textbff', 'textbf'), ('textitt', 'textit'), ('secton', 'section')][index % 3]
        yield dict(id=f'latex-{index:02}', task='latex', text='', source=DOCUMENT % f'\\{typo}{{{label}}}',
                   expected=DOCUMENT % f'\\{command}{{{label}}}')


def run_case(runner, case, folder):
    row = {**case, 'model': STRONG_MODEL}
    task = case['task']
    started = time.perf_counter()
    try:
        if task == 'latex':
            original = folder / 'original.tex'
            code, log = compile_fixture(case['source'], folder, original.name)
            before = original.read_bytes()
            row.update(original_exit=code, compile_log=log)
            output = runner.run(task, '', compile_log=log, source=case['source'])
            row['output'] = output
            code, log = compile_fixture(output, folder, 'proposal.tex')
            row.update(proposal_exit=code, proposal_log=log)
            checks = {'original reported target error': row['original_exit'] != 0 and 'Undefined control sequence' in row['compile_log'],
                      'proposal compiles': code == 0, 'expected change only': output == case['expected'],
                      'original unchanged': original.read_bytes() == before}
        else:
            output = runner.run(task, case['text'])
            row['output'] = output
            checks = evaluate_case(case, output)
            if task == 'table':
                checks['expected table cells'] = f"{escape(case['label'])} & {case['count']}" in output
            if task in ('table', 'caption'):
                fragment = output
                if task == 'caption':
                    fragment = '\\begin{figure}\n' + output + '\n\\end{figure}'
                code, log = compile_fixture(DOCUMENT % fragment, folder)
                row.update(compiler_exit=code, compiler_log=log)
                checks['LaTeX compiles'] = code == 0
        row.update(check_results=checks, automatic_pass=bool(checks) and all(checks.values()))
    except Exception as exc:
        row.update(automatic_pass=False, error=f'{type(exc).__name__}: {exc}')
    row.update(seconds=round(time.perf_counter() - started, 3), gpu_layers=runner.actual_gpu_layers)
    return row


def main():
    offline()
    suite = list(cases())
    assert len(suite) == 240 and len({case['id'] for case in suite}) == 240
    rows = [json.loads(line) for line in APPENDIX.read_text(encoding='utf-8').splitlines()] if APPENDIX.exists() else []
    done = {row['id'] for row in rows}
    runner = Runner(max_tokens=256)
    try:
        with APPENDIX.open('a', encoding='utf-8') as archive, tempfile.TemporaryDirectory(dir=ROOT) as tmp:
            folder = Path(tmp)
            for case in suite:
                if case['id'] in done:
                    continue
                row = run_case(runner, case, folder)
                rows.append(row)
                archive.write(json.dumps(row, ensure_ascii=False) + '\n')
                archive.flush()
                print(len(rows), case['id'], row['automatic_pass'], row.get('error', ''), flush=True)
    finally:
        runner.close()
    totals = Counter(row['task'] for row in rows)
    passed = Counter(row['task'] for row in rows if row['automatic_pass'])
    print({task: f'{passed[task]}/{totals[task]}' for task in totals}, flush=True)


if __name__ == '__main__':
    main()
