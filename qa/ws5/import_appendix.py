"""Prepare the eight-task WS4 appendix for independent review."""
import argparse
import csv
import hashlib
import json
from pathlib import Path

from evaluate import FIELDS, GROUPS, initialize


def import_appendix(archive, destination):
    raw = archive.read_bytes()
    cases = [json.loads(line) for line in raw.splitlines() if line.strip()]
    expected = {f'{task}-{n:02}' for task in GROUPS[:-1] for n in range(1, 31)}
    if len(cases) != len(expected) or {case['id'] for case in cases} != expected:
        raise ValueError('Expected all 240 distinct local cases.')
    for case in cases:
        if case['task'] != case['id'].rsplit('-', 1)[0] or not case['output']:
            raise ValueError(f"Invalid task or missing output for {case['id']}")
    destination.mkdir(parents=True, exist_ok=False)
    workbook = destination / 'reviews.csv'
    initialize(workbook)
    with workbook.open(encoding='utf-8-sig', newline='') as stream:
        rows = {row['case_id']: row for row in csv.DictReader(stream)}
    for case in cases:
        identifier = case['id']
        folder = destination / identifier
        folder.mkdir()
        content = case['text'] if case['task'] != 'latex' else case['source'] + '\n\n' + case['compile_log']
        for name, value in [('input.txt', content), ('output.txt', case['output']),
                            ('evidence.json', json.dumps(case, ensure_ascii=False, indent=2))]:
            (folder / name).write_text(value, encoding='utf-8')
        rows[identifier].update(input_or_paper_path=f'{identifier}/input.txt', run_type='real',
            actual_output_path=f'{identifier}/output.txt', evidence_path=f'{identifier}/evidence.json',
            expected_checks='Preserve meaning and require edits to at most 10% of output words. Inspect the recorded task assertions.',
            notes='Historical WS4 run. Record each independent decision and its reason.')
    with workbook.open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows.values())
    print(f'Imported {len(cases)} local cases. Archive SHA-256 {hashlib.sha256(raw).hexdigest()}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    import_appendix(args.archive, args.destination)
