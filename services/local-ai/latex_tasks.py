"""Deterministic rendering and compile-log helpers for tasks 6–8."""
import csv
import io
import json
import re

ESCAPES = dict(zip("\\{}&%$#_~^", (
    r'\textbackslash{}', r'\{', r'\}', r'\&', r'\%', r'\$', r'\#',
    r'\_', r'\textasciitilde{}', r'\textasciicircum{}'
)))

# LaTeX that is already valid is copied verbatim: math, escaped symbols and commands.
VERBATIM = re.compile(
    r'\$\$.*?\$\$'
    r'|\$(?=\S)(?:\\.|[^$\\\n])*?(?<=\S)\$(?!\d)'
    r'|\\[$%&#_{}~^\\]'
    r'|\\[A-Za-z]+\*?(?:\[[^\]]*\])*(?:\{[^{}]*\})*')

def escape(text):
    """Escape only bare special characters; never rewrite existing math or escapes.

    A bare "$5" becomes "\\$5", which still prints as $5 in the PDF; leaving it bare
    would start math mode and break compilation.
    """
    text = ' '.join(str(text).split())
    out, last = [], 0
    for match in VERBATIM.finditer(text):
        out.append(''.join(ESCAPES.get(c, c) for c in text[last:match.start()]))
        out.append(match.group())
        last = match.end()
    out.append(''.join(ESCAPES.get(c, c) for c in text[last:]))
    return ''.join(out)

def selected_rows(text):
    """Return structured rows when the selection is JSON, CSV or TSV."""
    try:
        data = json.loads(text)
    except ValueError:
        data = None
    if isinstance(data, dict) and set(data) == {'rows'}:
        return data['rows']
    if isinstance(data, list):
        return data
    for delimiter in ('\t', ','):
        try:
            rows = list(csv.reader(io.StringIO(text), delimiter=delimiter, strict=True))
        except csv.Error:
            continue
        if len(rows) >= 2 and len(rows[0]) >= 2 and all(len(row) == len(rows[0]) for row in rows):
            return rows
    return None

def render_table(rows):
    if not isinstance(rows, list) or not 1 <= len(rows) <= 50:
        raise ValueError('Table needs 1–50 rows.')
    if not isinstance(rows[0], list) or not 1 <= len(rows[0]) <= 12:
        raise ValueError('Table needs 1–12 columns.')
    width = len(rows[0])
    if any(not isinstance(row, list) or len(row) != width or
           any(type(cell) not in (str, int, float, bool, type(None)) for cell in row)
           for row in rows):
        raise ValueError('Table rows must contain the same number of scalar cells.')
    body = [' & '.join(escape('' if cell is None else cell) for cell in row) + r' \\' for row in rows]
    return '\n'.join([r'\begin{tabular}{' + 'l' * width + '}', body[0],
                      r'\hline', *body[1:], r'\end{tabular}'])

def render_caption(text):
    if not text.strip() or len(text.split()) > 80:
        raise ValueError('Model must return a nonempty caption of at most 80 words.')
    return r'\caption{' + escape(text) + '}'

def first_error(log):
    if not isinstance(log, str) or not log.strip():
        raise ValueError('Compile first. No compile log is available.')
    lines = log.splitlines()
    for index, line in enumerate(lines):
        match = re.match(r'^(.+?\.tex):(\d+):\s*(.+)', line.strip(), re.I)
        if match and not re.match(r'(?:LaTeX |Package \S+ )?Warning\b', match[3], re.I):
            return match[3], int(match[2])
        if line.startswith('! '):
            for following in lines[index+1:]:
                if following.startswith('! '):
                    break
                location = re.match(r'^l\.(\d+)\b', following.strip())
                if location:
                    return line[2:], int(location[1])
            return line[2:], None
    return None

def rule_repair(error, line):
    if 'undefined control sequence' not in error.lower():
        return None
    typos = {'textbff': 'textbf', 'textitt': 'textit', 'secton': 'section'}
    commands = list(re.finditer(r'\\([A-Za-z]+)\b', line))
    known = [m for m in commands if m[1] in typos]
    if len(known) != 1:
        return None
    match = known[0]
    return line[:match.start(1)] + typos[match[1]] + line[match.end(1):]
