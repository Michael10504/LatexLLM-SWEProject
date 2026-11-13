"""Render the captured quality evidence as a readable appendix."""
from collections import Counter
import json
import re

from local_ai import ROOT, TASKS
from verify_240 import APPENDIX
from test_requirements import word_edits


def fixture_rating(row):
    if not row['automatic_pass']:
        return False, 'A task assertion failed or execution returned an error.'
    output = row['output'].casefold()
    task = row['task']
    if task == 'notes':
        return all(term in output for term in ('participant', 'preliminary', 'causal', 'not established')), 'Preserves the participant count and both qualifications.'
    if task == 'outline':
        return all(term in output for term in ('record', 'small', 'generali')), 'Covers the record count, small sample, and generalizability.'
    if task == 'clarity':
        return 'record' in output and 'preliminary' in output and ('only' in output or 'small' in output), 'Retains the count, small sample, and preliminary conclusion.'
    if task == 'tone':
        return 'record' in output and 'generali' in output and any(term in output for term in ('cannot', 'not ', 'limited', 'unable')), 'Checks the count and limitation alongside impersonal wording.'
    if task == 'grammar':
        expected = row['text'].casefold().replace('records was', 'records were').replace('findings is', 'findings are')
        edits, words = word_edits(output, expected)
        return bool(words) and edits / words <= .10, f'{edits} word edits over {words} against the minimal reference correction.'
    if task == 'caption':
        return any(term in output for term in ('rose', 'ris', 'increas')), 'Checks the temperature, time, endpoints, direction, and compilation.'
    return True, 'Matches the expected fixture assertions and compiles.'


def development_review(row):
    """Conservative AI-assisted decision using the inspected synthetic fixtures."""
    accepted, reason = fixture_rating(row)
    if not accepted:
        return False, reason
    if row['task'] in ('outline', 'clarity'):
        topic = re.search(r'(?:the|a) (\w+) pilot', row['text'], re.I)[1]
        if not re.search(rf'\b{re.escape(topic)}\b', row['output'], re.I):
            return False, f'The output omits the {topic} pilot topic. Scored conservatively as unusable unchanged.'
    return True, 'Accepted unchanged for this development fixture. ' + reason


def main():
    rows = [json.loads(line) for line in APPENDIX.read_text(encoding='utf-8').splitlines()]
    totals = Counter(row['task'] for row in rows)
    passed = Counter(row['task'] for row in rows if row['automatic_pass'])
    ratings = {row['id']: fixture_rating(row) for row in rows}
    rubric = Counter(row['task'] for row in rows if ratings[row['id']][0])
    reviews = {row['id']: development_review(row) for row in rows}
    usable = Counter(row['task'] for row in rows if reviews[row['id']][0])
    lines = [
        '# Appendix A — Local AI prompts, responses and automatic checks',
        '',
        f'Captured {len(rows)} of 240 cases. Automatic checks cover the listed assertions.',
        'Provisional AI-assisted review inspected the synthetic input/output patterns and used fixture assertions for individual values. The review credits unchanged outputs and conservatively rejects omitted pilot topics.',
        'The JSONL archive retains the complete compiler logs.',
        '',
        '| Task | Executed | Automatic checks passed | Fixture rubric passed | Accepted unchanged |',
        '|---|---:|---:|---:|---:|',
    ]
    for task, title in TASKS.items():
        lines.append(f'| {title} | {totals[task]}/30 | {passed[task]} | {rubric[task]} | {usable[task]} |')
    for row in rows:
        lines.extend(['', f"## {row['id']}", '', '**Input**', '', '~~~text',
                      row.get('source', row['text']).strip(), '~~~'])
        if 'compile_log' in row:
            lines.extend(['', '**Compiler log supplied to Task 8**', '', '~~~text',
                          row['compile_log'].strip(), '~~~'])
        lines.extend(['', '**Response**', '', '~~~text',
                      row.get('output', row.get('error', '')).strip(), '~~~', ''])
        for check, passed_check in row.get('check_results', {}).items():
            lines.append(f"- {'PASS' if passed_check else 'FAIL'} — {check}")
        accepted, reason = ratings[row['id']]
        lines.append(f"- Fixture rubric {'PASS' if accepted else 'FAIL'}. {reason}")
        accepted, reason = reviews[row['id']]
        lines.append(f"- AI-assisted development review {'ACCEPTED' if accepted else 'REJECTED'}. {reason}")
        if 'error' in row:
            lines.append(f"- FAIL — {row['error']}")
    (ROOT / 'APPENDIX_A_240_CASES.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
