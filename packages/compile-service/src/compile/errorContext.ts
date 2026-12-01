import { createHash } from 'node:crypto';
import type { CompileErrorContext, LogEntry } from '../types';

/** FR-03.3: the error line plus this many lines on each side. */
export const CONTEXT_RADIUS = 5;

/** What DockerCompileService remembers about the latest failed build (stale-ness is computed on read). */
export interface StoredError {
  context: Omit<CompileErrorContext, 'stale'>;
  /** sha1 of the whole error file as it was compiled; undefined when no source was available. */
  sourceSha1?: string;
  /** Project folder at compile time, used to tell whether the file changed afterwards. */
  rootDir: string;
}

export function sha1(data: Buffer): string {
  return createHash('sha1').update(data).digest('hex');
}

/** Text → lines: handles \n, \r\n and old-Mac \r, drops a BOM. Invalid UTF-8 becomes U+FFFD (same policy as the log, D3). */
export function splitLines(data: Buffer): string[] {
  const text = data.toString('utf8').replace(/^﻿/, '');
  const lines = text.split(/\r\n|\r|\n/);
  // A trailing newline does not start another (empty) line.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * The error line ±radius, clamped to the file. `line` is 1-indexed as TeX reports it.
 * TeX can report a line past the end ("File ended while scanning…" → last line + 1): then the window is the
 * last lines of the file and errorLineIndex points at the final line.
 */
export function windowAround(lines: string[], line: number, radius = CONTEXT_RADIUS): { contextLines: string[]; contextStartLine: number; errorLineIndex: number } {
  if (lines.length === 0 || !Number.isFinite(line)) return { contextLines: [], contextStartLine: 0, errorLineIndex: -1 };
  const target = Math.min(Math.max(1, Math.trunc(line)), lines.length);
  const first = Math.max(1, target - radius);
  const last = Math.min(lines.length, target + radius);
  return { contextLines: lines.slice(first - 1, last), contextStartLine: first, errorLineIndex: target - first };
}

/**
 * Pick the "first error" of a build (FR-03.3): the first ERROR entry that has a file and a line;
 * if none has a location (e.g. "Emergency stop"), the first ERROR entry. undefined when the log has no ERROR.
 *
 * Why not simply the first ERROR: for a TIMEOUT the log starts with our own "stopped after N s" message, and TeX
 * often reports a location-less error before the located one; the located error is what Task 8 can act on.
 */
export function pickFirstError(log: LogEntry[]): { entry: LogEntry; count: number } | undefined {
  const errors = log.filter((e) => e.level === 'ERROR');
  if (errors.length === 0) return undefined;
  const entry = errors.find((e) => e.file && e.line) ?? errors[0];
  return { entry, count: errors.length };
}

/**
 * Build what getFirstError() returns from a build's log. `readSource` returns the compiled bytes of a project file
 * (from the job snapshot), or null. Pure: no Docker, no disk access of its own.
 */
export function buildStoredError(opts: {
  projectId: string;
  rootDir: string;
  log: LogEntry[];
  compiledAt: number;
  readSource?: (relPath: string) => Buffer | null;
}): StoredError | undefined {
  const picked = pickFirstError(opts.log);
  if (!picked) return undefined;
  const { entry, count } = picked;

  let win = { contextLines: [] as string[], contextStartLine: 0, errorLineIndex: -1 };
  let sourceSha1: string | undefined;
  if (entry.file && entry.line && opts.readSource) {
    const data = opts.readSource(entry.file);
    if (data) {
      win = windowAround(splitLines(data), entry.line);
      sourceSha1 = sha1(data);
    }
  }

  return {
    rootDir: opts.rootDir,
    sourceSha1,
    context: {
      projectId: opts.projectId,
      message: entry.message,
      ...(entry.file ? { file: entry.file } : {}),
      ...(entry.line ? { line: entry.line } : {}),
      ...win,
      errorCount: count,
      compiledAt: opts.compiledAt,
    },
  };
}
