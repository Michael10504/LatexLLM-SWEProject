"""Prepare the 150 already-recorded local outputs for independent human review.

No inference is performed. Historical timings/model/source remain historical.
AI-assisted ratings are retained only in evidence, never human review columns.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import re

from evaluate import FIELDS, initialize

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_REPORT = ROOT / 'services' / 'local-ai' / 'requirements_report.txt'


def extract_state(report):
    text = report.read_text(encoding='utf-8-sig')
    candidates = []
    for match in re.finditer(r'^\{"quality":', text, re.M):
        try:
            state, _ = json.JSONDecoder().raw_decode(text[match.start():])
        except ValueError:
            continue
        if isinstance(state, dict) and isinstance(state.get('quality'), list):
            candidates.append(state)
    if len(candidates) != 1:
        raise ValueError('Expected exactly one embedded quality state; report format changed. Inspect it manually.')
    state = candidates[0]
    records = state['quality']
    expected = {f'{task}-{i:02}' for task in ('notes','outline','clarity','tone','grammar') for i in range(1,31)}
    if len(records) != 150 or {r.get('id') for r in records} != expected:
        raise ValueError('Expected 150 unique cases, 30 for each supported task.')
    for row in records:
        if row.get('task') != row['id'].rsplit('-', 1)[0] or not isinstance(row.get('input'), str):
            raise ValueError('Invalid saved case.')
        if row.get('status') not in ('ok', 'automatic_check_failed', 'error'):
            raise ValueError('Unknown saved execution status.')
        if row['status'] != 'error' and not isinstance(row.get('output'), str):
            raise ValueError('Missing saved output.')
    return state


def import_saved(report, output):
    state = extract_state(report)
    output.mkdir(parents=True, exist_ok=False)
    path = output / 'reviews.csv'
    initialize(path)
    with path.open(encoding='utf-8-sig', newline='') as stream:
        rows = list(csv.DictReader(stream))
    by_id = {row['case_id']: row for row in rows}
    metadata = {'source_report': str(report), 'report_sha256': hashlib.sha256(report.read_bytes()).hexdigest(),
                'scope': 'Imported historical real-model records. No new inference or timing measurement.',
                'environment': state.get('environment'), 'models': state.get('models'),
                'quality_dataset': state.get('quality_dataset'),
                'warning': 'Verify source/runtime applicability. AI ratings are not human ratings.'}
    (output / 'import.json').write_text(json.dumps(metadata, indent=2), encoding='utf-8')
    for saved in state['quality']:
        identifier = saved['id']
        folder = output / identifier
        folder.mkdir()
        (folder / 'input.txt').write_text(saved['input'], encoding='utf-8')
        failed = saved['status'] == 'error'
        text = 'EXECUTION_ERROR: ' + saved.get('error', 'Unknown failure') if failed else saved['output']
        (folder / 'output.txt').write_text(text, encoding='utf-8')
        (folder / 'evidence.json').write_text(json.dumps({'provenance': metadata, 'saved_record': saved}, indent=2), encoding='utf-8')
        checks = ('Preserve source meaning, facts, numbers, negation, uncertainty and limitations; '
                  'no unsupported claims. Apply task-specific format and minimal-edit criteria. '
                  'Inspect saved automatic checks as supplementary evidence, not semantic ratings.')
        by_id[identifier].update(input_or_paper_path=f'{identifier}/input.txt',
             expected_checks=checks, run_type='real', actual_output_path=f'{identifier}/output.txt',
             evidence_path=f'{identifier}/evidence.json',
             notes=('EXECUTION_ERROR: ' + saved.get('error', '') if failed else
                    'Imported historical output; pending independent human reviews. AI rating is evidence only.'))
    with path.open('w', newline='', encoding='utf-8-sig') as stream:
        writer = csv.DictWriter(stream, fieldnames=FIELDS)
        writer.writeheader(); writer.writerows(rows)
    print(f'Imported 150 historical runs to {path}; both human reviewer columns are BLANK.')
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', type=Path, default=DEFAULT_REPORT)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    import_saved(args.report, args.output)


if __name__ == '__main__':
    main()
