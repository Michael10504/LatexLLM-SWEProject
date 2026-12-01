import { buildStoredError, pickFirstError, sha1, splitLines, windowAround } from '../../src/compile/errorContext';
import type { LogEntry } from '../../src/types';

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

describe('splitLines', () => {
  it('handles \\n, \\r\\n, old-Mac \\r, a BOM and a trailing newline', () => {
    expect(splitLines(Buffer.from('a\nb\n'))).toEqual(['a', 'b']);
    expect(splitLines(Buffer.from('a\r\nb\r\nc'))).toEqual(['a', 'b', 'c']);
    expect(splitLines(Buffer.from('a\rb'))).toEqual(['a', 'b']);
    expect(splitLines(Buffer.from('﻿a\nb'))).toEqual(['a', 'b']);
  });
  it('keeps blank lines (they count for line numbers) and only drops ONE trailing empty element', () => {
    expect(splitLines(Buffer.from('a\n\n\nb\n\n'))).toEqual(['a', '', '', 'b', '']);
    expect(splitLines(Buffer.from(''))).toEqual(['']);
  });
  it('turns invalid UTF-8 into replacement characters instead of throwing', () => {
    expect(splitLines(Buffer.from([0x61, 0xff, 0x62, 0x0a, 0x63]))).toEqual(['a�b', 'c']);
  });
});

describe('windowAround (the ±5 lines)', () => {
  const lines = numbered(30);
  it('returns the error line ±5 from the middle of a file', () => {
    const w = windowAround(lines, 15);
    expect(w.contextLines).toEqual(lines.slice(9, 20)); // lines 10..20
    expect(w.contextStartLine).toBe(10);
    expect(w.contextLines[w.errorLineIndex]).toBe('line 15');
    expect(w.contextLines).toHaveLength(11);
  });
  it('clamps at the top: line 1, 3 and 5 start at line 1', () => {
    for (const line of [1, 3, 5]) {
      const w = windowAround(lines, line);
      expect(w.contextStartLine).toBe(1);
      expect(w.contextLines[w.errorLineIndex]).toBe(`line ${line}`);
    }
    expect(windowAround(lines, 1).contextLines).toHaveLength(6);
    expect(windowAround(lines, 5).contextLines).toHaveLength(10);
  });
  it('line 6 is the first line with a full 5 lines above it', () => {
    const w = windowAround(lines, 6);
    expect(w.contextStartLine).toBe(1);
    expect(w.contextLines).toHaveLength(11);
  });
  it('clamps at the bottom', () => {
    const w = windowAround(lines, 30);
    expect(w.contextLines).toEqual(lines.slice(24)); // 25..30
    expect(w.errorLineIndex).toBe(5);
    expect(windowAround(lines, 28).contextLines).toEqual(lines.slice(22));
  });
  it('a line past the end of the file (TeX: "File ended while scanning") points at the last line', () => {
    const w = windowAround(lines, 31);
    expect(w.contextLines).toEqual(lines.slice(24));
    expect(w.contextLines[w.errorLineIndex]).toBe('line 30');
    expect(windowAround(lines, 9999).contextLines[windowAround(lines, 9999).errorLineIndex]).toBe('line 30');
  });
  it('a one-line file and an empty file', () => {
    expect(windowAround(['only'], 1)).toEqual({ contextLines: ['only'], contextStartLine: 1, errorLineIndex: 0 });
    expect(windowAround([], 3)).toEqual({ contextLines: [], contextStartLine: 0, errorLineIndex: -1 });
  });
  it('bad line numbers never throw', () => {
    expect(windowAround(lines, 0).contextLines[0]).toBe('line 1');
    expect(windowAround(lines, -4).contextStartLine).toBe(1);
    expect(windowAround(lines, NaN).contextLines).toEqual([]);
    expect(windowAround(lines, 3.9).contextStartLine).toBe(1);
  });
  it('honours a different radius', () => {
    expect(windowAround(lines, 15, 1).contextLines).toEqual(['line 14', 'line 15', 'line 16']);
  });
});

describe('pickFirstError', () => {
  const warn: LogEntry = { level: 'WARNING', file: 'main.tex', line: 2, message: 'w' };
  const located: LogEntry = { level: 'ERROR', file: 'chapters/a.tex', line: 9, message: 'first located' };
  const located2: LogEntry = { level: 'ERROR', file: 'main.tex', line: 3, message: 'second located' };
  const bare: LogEntry = { level: 'ERROR', message: 'Emergency stop.' };

  it('undefined when there is no ERROR (warnings and info do not count)', () => {
    expect(pickFirstError([])).toBeUndefined();
    expect(pickFirstError([warn, { level: 'INFO', message: 'i' }])).toBeUndefined();
  });
  it('the first ERROR in log order, with the total count', () => {
    expect(pickFirstError([warn, located, located2])).toEqual({ entry: located, count: 2 });
  });
  it('prefers the first error that has a file and line over an earlier location-less one', () => {
    expect(pickFirstError([bare, located])?.entry).toBe(located);
  });
  it('falls back to the first ERROR when none has a location', () => {
    expect(pickFirstError([warn, bare])).toEqual({ entry: bare, count: 1 });
  });
  it('an error with a file but no line counts as location-less', () => {
    const noLine: LogEntry = { level: 'ERROR', file: 'main.tex', message: 'x' };
    expect(pickFirstError([noLine, located])?.entry).toBe(located);
  });
});

describe('buildStoredError', () => {
  const log: LogEntry[] = [{ level: 'ERROR', file: 'chapters/a.tex', line: 8, message: 'Missing $ inserted.' }];
  const src = Buffer.from(numbered(20).join('\n'));
  const base = { projectId: 'p1', rootDir: '/root', compiledAt: 1234 };

  it('builds the context from the compiled source and remembers its hash', () => {
    const readSource = jest.fn(() => src);
    const s = buildStoredError({ ...base, log, readSource })!;
    expect(readSource).toHaveBeenCalledWith('chapters/a.tex');
    expect(s.sourceSha1).toBe(sha1(src));
    expect(s.rootDir).toBe('/root');
    expect(s.context).toEqual({
      projectId: 'p1', message: 'Missing $ inserted.', file: 'chapters/a.tex', line: 8,
      contextLines: numbered(20).slice(2, 13), contextStartLine: 3, errorLineIndex: 5, errorCount: 1, compiledAt: 1234,
    });
  });
  it('undefined without an ERROR', () => {
    expect(buildStoredError({ ...base, log: [{ level: 'WARNING', message: 'w' }], readSource: () => src })).toBeUndefined();
  });
  it('keeps file/line/message with empty context when the source is unavailable or no reader is given', () => {
    for (const readSource of [() => null, undefined]) {
      const s = buildStoredError({ ...base, log, readSource })!;
      expect(s.sourceSha1).toBeUndefined();
      expect(s.context).toMatchObject({ file: 'chapters/a.tex', line: 8, contextLines: [], contextStartLine: 0, errorLineIndex: -1 });
    }
  });
  it('a location-less error never calls the reader and has no file/line keys', () => {
    const readSource = jest.fn(() => src);
    const s = buildStoredError({ ...base, log: [{ level: 'ERROR', message: 'Emergency stop.' }], readSource })!;
    expect(readSource).not.toHaveBeenCalled();
    expect('file' in s.context).toBe(false);
    expect('line' in s.context).toBe(false);
    expect(s.context.contextLines).toEqual([]);
  });
  it('counts all ERROR entries', () => {
    const many: LogEntry[] = [...log, { level: 'ERROR', file: 'main.tex', line: 1, message: 'b' }, { level: 'WARNING', message: 'w' }];
    expect(buildStoredError({ ...base, log: many, readSource: () => src })!.context.errorCount).toBe(2);
  });
});
