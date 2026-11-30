import type { PatchValidationResult } from './compile/patchValidation';
// Public WS-3 interface (Step 2). Keep stable: Members 2 and 4 build against it.

export type CompileStatus = 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'CANCELLED' | 'SANDBOX_UNAVAILABLE';

export interface LogEntry {
  level: 'ERROR' | 'WARNING' | 'INFO';
  /** Path relative to the project root (e.g. "chapters/intro.tex"); absent = not clickable (D2). */
  file?: string;
  line?: number;
  message: string;
}

export interface CompileResult {
  status: CompileStatus;
  /** Host path of the PDF to show (lastGood.pdf on success). */
  pdfPath?: string;
  log: LogEntry[];
  durationMs: number;
}

/** Minimal project shape WS-3 needs. Member 1/2 may extend it. */
export interface Project {
  id: string;
  /** Absolute host path of the project folder (contains main.tex). */
  rootDir: string;
}

/**
 * FR-03.3 / UC-13: the first compile error of the latest build plus the source around it,
 * for FixLatexTask (Task 8). Produced by CompileService.getFirstError().
 */
export interface CompileErrorContext {
  projectId: string;
  /** TeX's error text, e.g. "Undefined control sequence." */
  message: string;
  /** Project-relative path with forward slashes (e.g. "chapters/intro.tex"). Absent when TeX gave no location. */
  file?: string;
  /** 1-indexed line number exactly as TeX reported it (may be past the last line, e.g. "File ended while scanning"). */
  line?: number;
  /** Up to 11 source lines (the error line ±5, clamped to the file). Empty when the source is not available. */
  contextLines: string[];
  /** 1-indexed line number of contextLines[0]; 0 when contextLines is empty. */
  contextStartLine: number;
  /** Index into contextLines of the error line (clamped to the last line); -1 when contextLines is empty. */
  errorLineIndex: number;
  /** How many ERROR entries the build produced (the first one is returned here). */
  errorCount: number;
  /**
   * True when the file changed on disk after the build that produced this error, so line numbers and
   * contextLines may no longer match. Callers should recompile (or re-read the file) before patching.
   */
  stale: boolean;
  /** Epoch ms when the build finished. */
  compiledAt: number;
}

export interface CompileService {
  /** Cancels any running job for the same project. */
  compile(project: Project): Promise<CompileResult>;
  cancel(projectId: string): Promise<void>;
  getLatestLog(project: Project): LogEntry[];
  /**
   * FR-03.3 / UC-13. First error of the latest FAILED/TIMEOUT build with ±5 source lines,
   * or null when the latest build has no error (FixLatexTask then shows "No compilation errors found in latest log").
   */
  getFirstError(projectId: string): CompileErrorContext | null;
  /**
   * TR-01.1. Silently test-compiles `patchedContent` (the FULL new text of `targetFile`) in a throw-away job.
   * Never changes the user's files, last good PDF, latest log or Outdated state. Accept stays locked until
   * `compilesCleanly` is true. Concurrent calls for the same file are de-duplicated / superseded.
   */
  validateProposedPatch(project: Project, targetFile: string, patchedContent: string): Promise<PatchValidationResult>;
  /** Stops every running or waiting validation of the project (their result is status CANCELLED). Never touches a real compile. */
  cancelValidation(projectId: string): Promise<void>;
}

/** All sandbox limits in one place (FR-02.4). Values feed the fixed docker commands. */
export interface SandboxConfig {
  dockerPath: string;
  image: string;
  cpus: number;
  memory: string;
  pidsLimit: number;
  buildTmpfs: string;
  tmpTmpfs: string;
  user: string;
  timeoutMs: number;
  label: string;
  /** Host folder for per-job snapshots: <jobsRoot>/<projectKey>/<jobId>. Default: <os.tmpdir()>/sandbox (i.e. /tmp/sandbox on Linux). */
  jobsRoot?: string;
  /** Snapshot limits (generous versus FR-01.2's 500 files / 100 MB so a legal project is never refused). */
  maxProjectFiles?: number;
  maxProjectBytes?: number;
}

export const DEFAULT_SANDBOX_CONFIG: Readonly<SandboxConfig> = Object.freeze({
  dockerPath: 'docker',
  image: 'ltx-sandbox:1',
  cpus: 2,
  memory: '2g',
  pidsLimit: 256,
  buildTmpfs: '500m',
  tmpTmpfs: '64m',
  user: '1000:1000',
  timeoutMs: 60_000,
  label: 'app=ltx-sandbox',
});

export type { PatchValidationResult, ValidationStatus } from './compile/patchValidation';
