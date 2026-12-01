"""WS-6 check: send PDFs to the running server's /summarize route and time each one.

Uses only the Python standard library (no pip install needed).

Usage (server must be running, e.g. `python scripts/run.py --stub-compile`):
    python scripts/ws6_summary_check.py --user andrew paper1.pdf paper2.pdf
    python scripts/ws6_summary_check.py --user andrew --runs 3 paper.pdf

The password is asked for at the prompt (never typed on the command line).
The Gemini key is NOT needed here: the server uses the key saved in
Paper summary > Account API settings for this account.
Results are printed and saved to ws6_timings.csv.
"""
import argparse
import csv
import getpass
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

MAX_BYTES = 20 * 1024 * 1024
TIMEOUT_SECONDS = 5 * 60  # same 5-minute limit as the app


def post_json(url, body, token=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    request = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers, method='POST')
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read().decode())


def summarize(server, token, pdf_path):
    """POST one PDF exactly like the app does: multipart field 'pdf' plus consent=true."""
    boundary = uuid.uuid4().hex
    with open(pdf_path, 'rb') as stream:
        pdf = stream.read()
    name = os.path.basename(pdf_path).replace('"', '')
    body = b''.join([
        f'--{boundary}\r\nContent-Disposition: form-data; name="consent"\r\n\r\ntrue\r\n'.encode(),
        f'--{boundary}\r\nContent-Disposition: form-data; name="pdf"; filename="{name}"\r\n'
        f'Content-Type: application/pdf\r\n\r\n'.encode(),
        pdf,
        f'\r\n--{boundary}--\r\n'.encode(),
    ])
    request = urllib.request.Request(f'{server}/summarize', data=body, method='POST', headers={
        'Authorization': f'Bearer {token}',
        'Content-Type': f'multipart/form-data; boundary={boundary}',
    })
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return json.loads(response.read().decode())


def error_text(error):
    if isinstance(error, urllib.error.HTTPError):
        try:
            return f'HTTP {error.code}: {json.loads(error.read().decode()).get("error", "")}'
        except Exception:
            return f'HTTP {error.code}'
    return str(error)


def main():
    parser = argparse.ArgumentParser(description='Time WS-6 cloud summaries through the real server.')
    parser.add_argument('pdfs', nargs='+', help='PDF files to summarize')
    parser.add_argument('--user', required=True, help='your app username')
    parser.add_argument('--server', default='http://127.0.0.1:3443')
    parser.add_argument('--runs', type=int, default=1, help='times to summarize each PDF')
    parser.add_argument('--yes', action='store_true', help='skip the consent question')
    parser.add_argument('--csv', default='ws6_timings.csv')
    args = parser.parse_args()

    password = getpass.getpass(f'Password for {args.user}: ')
    try:
        token = post_json(f'{args.server}/login', {'username': args.user, 'password': password})['token']
    except Exception as error:
        sys.exit(f'Login failed ({error_text(error)}). Is the server running? Check username/password.')
    print('Logged in.\n')

    rows = []
    for path in args.pdfs:
        if not os.path.isfile(path):
            print(f'SKIP {path}: file not found'); continue
        size = os.path.getsize(path)
        if size > MAX_BYTES:
            print(f'SKIP {path}: {size} bytes is over the 20 MB limit (nothing sent)'); continue
        if not args.yes:
            answer = input(f'Send "{os.path.basename(path)}" ({size} bytes) to the cloud provider? [y/N] ')
            if answer.strip().lower() != 'y':
                print('Cancelled: nothing sent.\n'); continue
        for run in range(1, args.runs + 1):
            print(f'[{os.path.basename(path)} run {run}] sending...', flush=True)
            start = time.perf_counter()
            try:
                result = summarize(args.server, token, path)
                seconds = time.perf_counter() - start
                summary = result.get('summary', '')
                print(f'  OK in {seconds:.1f} s ({len(summary.split())} words)\n')
                print(summary[:1500] + ('...' if len(summary) > 1500 else ''), '\n')
                rows.append([os.path.basename(path), size, run, 'ok', f'{seconds:.1f}', ''])
            except Exception as error:
                seconds = time.perf_counter() - start
                print(f'  FAILED after {seconds:.1f} s: {error_text(error)}\n')
                rows.append([os.path.basename(path), size, run, 'failed', f'{seconds:.1f}', error_text(error)])

    with open(args.csv, 'w', newline='', encoding='utf-8') as stream:
        writer = csv.writer(stream)
        writer.writerow(['file', 'bytes', 'run', 'status', 'seconds', 'error'])
        writer.writerows(rows)

    times = [float(row[4]) for row in rows if row[3] == 'ok']
    print('=' * 50)
    print(f'Successful: {len(times)} / {len(rows)}')
    if times:
        times.sort()
        print(f'Fastest {times[0]:.1f} s | Slowest {times[-1]:.1f} s | Average {sum(times) / len(times):.1f} s')
        print(f'Under 60 s: {sum(t <= 60 for t in times)} / {len(times)}')
    print(f'Saved to {args.csv}')


if __name__ == '__main__':
    main()
