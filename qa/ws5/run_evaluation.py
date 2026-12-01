"""Collect actual local outputs for independent review; never generate ratings.

Example from repository root:
  python qa/ws5/run_evaluation.py --output .cache/ws5/pilot --tasks grammar --limit 2
  python qa/ws5/evaluate.py summary .cache/ws5/pilot/reviews.csv --groups grammar

--stub is an explicit harness dry run, never quality/performance evidence.
Cloud papers are NOT transmitted by this tool: obtain consent through the app.
"""
import argparse
import csv
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import platform
import re
import subprocess
import sys
import time

from evaluate import FIELDS, GROUPS, initialize

ROOT = Path(__file__).resolve().parents[2]
LOCAL_TASKS = GROUPS[:-1]
DEFAULT_CASES = Path(__file__).with_name('fixtures') / 'local-prompts.jsonl'


def load_cases(path, tasks):
    cases = [json.loads(line) for line in path.read_text(encoding='utf-8-sig').splitlines() if line.strip()]
    ids = set()
    for case in cases:
        if case.get('task') not in LOCAL_TASKS:
            raise ValueError('Expected a local task.')
        if not isinstance(case.get('id'), str) or not re.fullmatch(r'[a-z]+-\d{2}', case['id']):
            raise ValueError('Case ID must be task-NN; paths are not permitted.')
        if case['id'] in ids:
            raise ValueError('Duplicate case ID.')
        ids.add(case['id'])
        if case['task'] == 'latex':
            if not all(isinstance(case.get(k), str) and case[k].strip() for k in ('compile_log', 'source')):
                raise ValueError('Repair requires both source and log.')
        elif not isinstance(case.get('text'), str) or not case['text'].strip() or len(case['text'].split()) > 1000:
            raise ValueError(f"{case['id']}: nonempty selection of at most 1000 words required.")
        if not isinstance(case.get('expected_checks'), str) or not case['expected_checks'].strip():
            raise ValueError('Predeclare expected review checks.')
    return [case for case in cases if case['task'] in tasks]


def collect(cases, output, runner, run_type, metadata):
    # Never overwrite previous outputs, reviews or a partially collected run.
    output.mkdir(parents=True, exist_ok=False)
    reviews = output / 'reviews.csv'
    initialize(reviews)
    with reviews.open(encoding='utf-8-sig', newline='') as stream:
        rows = list(csv.DictReader(stream))
    by_id = {row['case_id']: row for row in rows}
    if any(case['id'] not in by_id or by_id[case['id']]['task'] != case['task'] for case in cases):
        raise ValueError('Case IDs must match the fixed 30-per-task review slots.')
    (output / 'run.json').write_text(json.dumps(metadata, indent=2), encoding='utf-8')
    for case in cases:
        folder = output / case['id']
        folder.mkdir()
        input_text = case['text'] if case['task'] != 'latex' else case['source'] + '\n\n' + case['compile_log']
        (folder / 'input.txt').write_text(input_text, encoding='utf-8')
        started = time.monotonic()
        first = None
        def emit(chunk):
            nonlocal first
            if chunk and first is None:
                first = time.monotonic() - started
        error = ''
        try:
            kwargs = {k: case[k] for k in ('compile_log', 'source') if k in case}
            result = runner.run(case['task'], case['text'], emit=emit, **kwargs)
            if not isinstance(result, str) or not result.strip():
                raise ValueError('Empty model output.')
            status = 'completed'
        except Exception as exc:
            error = str(exc)
            result = 'EXECUTION_ERROR: ' + error
            status = 'error'
            runner.close()
        elapsed = time.monotonic() - started
        (folder / 'output.txt').write_text(result, encoding='utf-8')
        evidence = {**metadata, 'case_id': case['id'], 'task': case['task'], 'status': status,
                    'run_type': run_type, 'error': error, 'elapsed_seconds': elapsed,
                    'first_emitted_text_seconds': first,
                    'context': getattr(runner, 'context', None),
                    'gpu_layers': getattr(runner, 'actual_gpu_layers', None),
                    'output_sha256': hashlib.sha256(result.encode()).hexdigest(),
                    'timing_scope': 'Includes preparation. Text chunks are not token counts. Not NFR-04 acceptance.'}
        (folder / 'evidence.json').write_text(json.dumps(evidence, indent=2), encoding='utf-8')
        row = by_id[case['id']]
        row.update(input_or_paper_path=f"{case['id']}/input.txt", expected_checks=case['expected_checks'],
                   run_type=run_type, actual_output_path=f"{case['id']}/output.txt",
                   evidence_path=f"{case['id']}/evidence.json",
                   notes=('EXECUTION_ERROR: ' + error if error else 'Pending two independent human reviews.'))
        # Save after every case so a failed/interrupted run retains its evidence.
        with reviews.open('w', encoding='utf-8-sig', newline='') as stream:
            writer = csv.DictWriter(stream, fieldnames=FIELDS)
            writer.writeheader()
            writer.writerows(rows)
        print(f"{case['id']}: {status} ({run_type}); ratings left blank", flush=True)
    return reviews


class DryRun:
    def run(self, task, text, emit, **kwargs):
        result = f'[DEMO STUB: {task}; not model output]\n{text}'
        emit(result)
        return result
    def close(self):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cases', type=Path, default=DEFAULT_CASES)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--tasks', nargs='+', choices=LOCAL_TASKS, default=LOCAL_TASKS)
    parser.add_argument('--limit', type=int, help='Pilot only: maximum cases per selected task.')
    parser.add_argument('--gpu-layers', type=int, default=None)
    parser.add_argument('--stub', action='store_true')
    args = parser.parse_args()
    if args.limit is not None and not 1 <= args.limit <= 30:
        parser.error('--limit must be 1..30.')
    if args.output.exists():
        parser.error('Output folder exists; choose a new run folder.')
    cases = load_cases(args.cases, args.tasks)
    if args.limit:
        cases = [case for task in args.tasks for case in [c for c in cases if c['task'] == task][:args.limit]]
    if not cases:
        parser.error('No cases selected.')
    service = ROOT / 'services' / 'local-ai'
    hashes = {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
              for path in (service / 'local_ai.py', service / 'runtime' / 'prompts.py', args.cases.resolve())
              if path.is_relative_to(ROOT)}
    revision = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    metadata = {'created_utc': datetime.now(timezone.utc).isoformat(), 'commit': revision,
                'source_hashes': hashes, 'python': sys.version, 'platform': platform.platform(),
                'selected_tasks': args.tasks, 'cases': len(cases), 'pilot_limit': args.limit,
                'scope': 'Collection only; ratings and quality acceptance remain pending.'}
    if args.stub:
        runner = DryRun()
    else:
        sys.path.insert(0, str(service))
        from local_ai import Runner, offline
        offline()
        runner = Runner(gpu_layers=args.gpu_layers)
    try:
        csv_path = collect(cases, args.output, runner, 'stub' if args.stub else 'real', metadata)
        print(f'Review workbook: {csv_path}')
    finally:
        runner.close()


if __name__ == '__main__':
    main()
