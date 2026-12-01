import type { CompileStatus, LogEntry } from '../types';

/**
 * TR-01.1: result of validateProposedPatch(). The proposed file is test-compiled in a throw-away job;
 * nothing of the user's project, last good PDF, log or Outdated banner is touched.
 */
export type ValidationStatus = CompileStatus | 'INVALID_REQUEST';

export interface PatchValidationResult {
  status: ValidationStatus;
  /** True only when latexmk exited 0 AND the log has no ERROR. This is the flag that unlocks "Accept". */
  compilesCleanly: boolean;
  /** Every ERROR of the shadow build (log order). */
  errors: LogEntry[];
  /** Errors that were not already in the project's latest real build (matched by file + message and counted, not by line). */
  newErrors: LogEntry[];
  durationMs: number;
}

/** Files a patch may target (the editor only edits these). */
export const PATCH_EXTENSIONS: readonly string[] = ['.tex', '.bib', '.sty'];
/** Upper bound for the patched file content (UTF-8 bytes). */
export const MAX_PATCH_BYTES = 2 * 1024 * 1024;

export type PatchCheck = { ok: true; file: string } | { ok: false; message: string };

/** Validates the untrusted arguments and normalizes targetFile to a project-relative path with forward slashes. */
export function checkPatchRequest(targetFile: unknown, content: unknown): PatchCheck {
  if (typeof targetFile !== 'string' || targetFile.trim() === '') return { ok: false, message: 'targetFile must be a non-empty project-relative path.' };
  if (typeof content !== 'string') return { ok: false, message: 'patchedContent must be the full new text of the file.' };
  if (targetFile.length > 260 || targetFile.includes('\0')) return { ok: false, message: 'targetFile is not a valid path.' };
  const slashed = targetFile.replace(/\\/g, '/');
  if (slashed.startsWith('/') || /^[a-zA-Z]:/.test(slashed)) return { ok: false, message: 'targetFile must be relative to the project folder.' };
  const parts = slashed.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.length === 0) return { ok: false, message: 'targetFile is not a valid path.' };
  if (parts.some((p) => p === '..')) return { ok: false, message: 'targetFile must stay inside the project folder.' };
  if (parts.some((p) => p.startsWith('.'))) return { ok: false, message: 'targetFile must not be a hidden file or inside a hidden folder.' };
  const name = parts[parts.length - 1].toLowerCase();
  if (!PATCH_EXTENSIONS.some((e) => name.endsWith(e))) return { ok: false, message: `Only ${PATCH_EXTENSIONS.join(', ')} files can be validated.` };
  if (content.includes('\0')) return { ok: false, message: 'patchedContent contains a NUL character.' };
  if (new TextEncoder().encode(content).length > MAX_PATCH_BYTES) return { ok: false, message: `patchedContent is larger than ${MAX_PATCH_BYTES / 1024 / 1024} MB.` };
  return { ok: true, file: parts.join('/') };
}

const key = (e: LogEntry): string => `${e.file ?? ''}|${e.message}`;

/**
 * Errors in `errors` that the baseline (latest real build) did not already have. Errors are matched by file + message
 * and counted, so a patch that adds a SECOND "Undefined control sequence." in the same file is reported once as new.
 * Line numbers are ignored: a patch shifts them.
 */
export function diffNewErrors(errors: LogEntry[], baseline: LogEntry[]): LogEntry[] {
  const left = new Map<string, number>();
  for (const e of baseline) if (e.level === 'ERROR') left.set(key(e), (left.get(key(e)) ?? 0) + 1);
  const out: LogEntry[] = [];
  for (const e of errors) {
    if (e.level !== 'ERROR') continue;
    const n = left.get(key(e)) ?? 0;
    if (n > 0) left.set(key(e), n - 1);
    else out.push(e);
  }
  return out;
}

export function invalidRequest(message: string): PatchValidationResult {
  return { status: 'INVALID_REQUEST', compilesCleanly: false, errors: [{ level: 'ERROR', message }], newErrors: [], durationMs: 0 };
}
