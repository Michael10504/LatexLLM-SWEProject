import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseLatexLog } from '../log/LogParser';
import { ContainerGoneError, ProjectInvalidError, SandboxUnavailableError } from '../sandbox/errors';
import { containerName, newJobId, resolveInside } from '../sandbox/paths';
import { JobHandle, SandboxRunner } from '../sandbox/SandboxRunner';
import type { CompileErrorContext, CompileResult, CompileService, CompileStatus, LogEntry, Project, SandboxConfig } from '../types';
import { DEFAULT_SANDBOX_CONFIG } from '../types';
import { buildStoredError, sha1, StoredError } from './errorContext';
import { checkPatchRequest, diffNewErrors, invalidRequest, PatchValidationResult } from './patchValidation';
import { AbortedError, JobKind, QueueFullError, Scheduler } from './scheduler';

/** The parts of SandboxRunner that CompileService uses (lets tests pass a fake). */
export type SandboxPort = Pick<
  SandboxRunner,
  'ensureRunning' | 'createJob' | 'prepareBuildDirs' | 'runLatexmk' | 'readLog' | 'readPdf' | 'readSource' | 'killJob' | 'removeJob'
>;

export interface CompileServiceOptions {
  /** App cache folder (D4). lastGood.pdf goes to <cacheDir>/<project folder>/lastGood.pdf. Electron: app.getPath('userData'). */
  cacheDir: string;
  config?: SandboxConfig;
  sandbox?: SandboxPort;
  /** Defaults to config.timeoutMs (60 s, FR-02.4 / C4). */
  timeoutMs?: number;
  /** Adds -g to latexmk. Benchmarks only (E1). */
  benchmark?: boolean;
  now?: () => number;
  logger?: Pick<Console, 'warn'>;
  /** Step 3: jobs that may run at once, all projects together (default 2 = the container CPU limit). */
  maxConcurrent?: number;
  /** Step 3: waiting jobs allowed before new ones are refused (default 20). */
  maxQueue?: number;
  /**
   * Step 3: compile requests for one project that arrive within this many ms of the previous one's start are
   * collapsed: only the newest one runs (default 300 ms; 0 turns it off). The first request is never delayed.
   */
  debounceMs?: number;
}

type StopReason = 'superseded' | 'user' | 'timeout';

interface Job {
  /** Per-service counter; the folder/pkill-safe id is `jobId`. */
  id: number;
  jobId: string;
  ac: AbortController;
  stopReason?: StopReason;
  /** Per-job snapshot + output folder; set as soon as the snapshot exists, cleared when it has been removed. */
  handle?: JobHandle;
  killing?: Promise<void>;
  timer?: NodeJS.Timeout;
  done: boolean;
  /** First error + the source lines as compiled, captured while the snapshot still exists. */
  captured?: StoredError;
}

/** A running or waiting validateProposedPatch call (TR-01.1). */
interface Shadow {
  job: Job;
  hash: string;
  promise: Promise<PatchValidationResult>;
}

/**
 * Step 6: the real CompileService. One job per project at a time; a new compile or cancel()
 * stops the running one (kills TeX inside the container) before anything else starts.
 *
 * Final sprint: every job compiles its own snapshot (/tmp/sandbox/<project>/<jobId>) into its own output
 * folder, so builds never share artifacts, and the first error of the latest build is available to Task 8
 * through getFirstError().
 */
export class DockerCompileService implements CompileService {
  private readonly sandbox: SandboxPort;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly log: Pick<Console, 'warn'>;
  private seq = 0;
  private readonly jobs = new Map<string, Job>();
  private readonly latestLogs = new Map<string, LogEntry[]>();
  /** First error of the latest FAILED/TIMEOUT build per project; absent/null when the latest build had none. */
  private readonly firstErrors = new Map<string, StoredError | null>();
  private readonly scheduler: Scheduler;
  private readonly debounceMs: number;
  private readonly lastStart = new Map<string, number>();
  private readonly debouncing = new Map<string, () => void>();
  /** projectId → target file → shadow validation in flight. */
  private readonly shadows = new Map<string, Map<string, Shadow>>();

  constructor(private readonly opts: CompileServiceOptions) {
    const cfg = opts.config ?? DEFAULT_SANDBOX_CONFIG;
    this.sandbox = opts.sandbox ?? new SandboxRunner(cfg);
    this.timeoutMs = opts.timeoutMs ?? cfg.timeoutMs;
    this.now = opts.now ?? Date.now;
    this.log = opts.logger ?? console;
    this.scheduler = new Scheduler(opts.maxConcurrent ?? 2, undefined, opts.maxQueue ?? 20);
    this.debounceMs = opts.debounceMs ?? 300;
  }

  /** Jobs running / waiting for a slot right now (diagnostics and tests). */
  get load(): { active: number; waiting: number } {
    return { active: this.scheduler.active, waiting: this.scheduler.waiting };
  }

  async compile(project: Project): Promise<CompileResult> {
    const started = this.now();
    const go = this.debounce(project.id); // true when there is no delay: the job must be registered synchronously (cancel() right after compile())
    if (go !== true && !(await go)) return this.cancelled(project, started); // a newer request replaced this one
    const seq = ++this.seq;
    const job: Job = { id: seq, jobId: newJobId(seq), ac: new AbortController(), done: false };
    const previous = this.jobs.get(project.id);
    this.jobs.set(project.id, job);
    // Stop the old job and wait until its TeX is dead, so its kill can't hit our latexmk.
    if (previous && !previous.done) await this.stop(previous, 'superseded');

    let result: CompileResult;
    let release: (() => void) | undefined;
    try {
      release = await this.scheduler.acquire('user', job.ac.signal); // Step 3: global slot, user jobs first
      result = await this.runWithRetry(project, job, started);
    } catch (e) {
      result = e instanceof AbortedError ? this.cancelled(project, started) : this.fromError(e, project, started);
    } finally {
      release?.();
      job.done = true;
      if (job.timer) clearTimeout(job.timer);
    }
    // Only the current job may update the "latest log" / first error (stale results are dropped).
    if (result.status !== 'CANCELLED' && this.jobs.get(project.id) === job) {
      this.latestLogs.set(project.id, result.log);
      const failed = result.status === 'FAILED' || result.status === 'TIMEOUT';
      const stored = failed
        ? job.captured ?? buildStoredError({ projectId: project.id, rootDir: project.rootDir, log: result.log, compiledAt: this.now() })
        : undefined;
      this.firstErrors.set(project.id, stored ?? null);
    }
    return result;
  }

  async cancel(projectId: string): Promise<void> {
    this.debouncing.get(projectId)?.(); // a request still waiting in the debounce window is dropped
    const job = this.jobs.get(projectId);
    if (job && !job.done) await this.stop(job, 'user');
  }

  getLatestLog(project: Project): LogEntry[] {
    return this.latestLogs.get(project.id) ?? [];
  }

  /**
   * FR-03.3 / UC-13: first error of the latest FAILED/TIMEOUT build, with the error line ±5 as compiled.
   * null when the latest build succeeded, was unavailable, or no build has finished yet.
   * `stale` is true once the error file has changed (or vanished) after that build.
   */
  getFirstError(projectId: string): CompileErrorContext | null {
    const s = this.firstErrors.get(projectId);
    if (!s) return null;
    return { ...s.context, contextLines: [...s.context.contextLines], stale: this.isSourceChanged(s) };
  }

  /** Same as getFirstError (the name used in one of the planning documents). */
  getLatestErrors(projectId: string): CompileErrorContext | null {
    return this.getFirstError(projectId);
  }

  /**
   * Step 3 debounce. true = go ahead now; false = a newer request replaced this one while it waited.
   * The first request after a quiet period starts at once; requests within `debounceMs` of the previous start
   * wait for the end of that window and only the newest survives (so a burst restarts the build once, not N times).
   */
  private debounce(projectId: string): true | Promise<boolean> {
    this.debouncing.get(projectId)?.();
    const last = this.lastStart.get(projectId);
    const delay = last === undefined || this.debounceMs <= 0 ? 0 : Math.max(0, last + this.debounceMs - Date.now());
    if (delay === 0) {
      this.lastStart.set(projectId, Date.now());
      return true;
    }
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.debouncing.delete(projectId);
        this.lastStart.set(projectId, Date.now());
        resolve(true);
      }, delay);
      this.debouncing.set(projectId, () => {
        clearTimeout(timer);
        this.debouncing.delete(projectId);
        resolve(false);
      });
    });
  }

  // --- TR-01.1: shadow validation ------------------------------------------------------------------------------

  /**
   * Test-compiles the proposed full text of `targetFile` in its own job (own snapshot, own /build/<jobId>), so it can
   * run next to the user's real build without either seeing the other. Never writes lastGood.pdf, the latest log, the
   * first error or any file of the real project. Same command, limits and 60 s budget as a real compile.
   *
   * Identical requests (same project, file and text) share one run; a different text for the same file supersedes the
   * older run (its result is CANCELLED). Shadow runs use at most one slot, so the user's own compile is never starved.
   */
  validateProposedPatch(project: Project, targetFile: string, patchedContent: string): Promise<PatchValidationResult> {
    const check = checkPatchRequest(targetFile, patchedContent);
    if (!check.ok) return Promise.resolve(invalidRequest(check.message));
    const file = check.file;
    const hash = sha1(Buffer.from(patchedContent, 'utf8'));
    let perProject = this.shadows.get(project.id);
    if (!perProject) this.shadows.set(project.id, (perProject = new Map()));
    const existing = perProject.get(file);
    if (existing && !existing.job.done) {
      if (existing.hash === hash) return existing.promise;
      void this.stop(existing.job, 'superseded');
    }
    const seq = ++this.seq;
    const job: Job = { id: seq, jobId: newJobId(seq), ac: new AbortController(), done: false };
    const entry = { job, hash } as Shadow;
    entry.promise = this.runShadow(project, file, patchedContent, job).finally(() => {
      job.done = true;
      if (job.timer) clearTimeout(job.timer);
      const map = this.shadows.get(project.id);
      if (map?.get(file) === entry) map.delete(file);
      if (map?.size === 0) this.shadows.delete(project.id);
    });
    perProject.set(file, entry);
    return entry.promise;
  }

  async cancelValidation(projectId: string): Promise<void> {
    const entries = [...(this.shadows.get(projectId)?.values() ?? [])];
    await Promise.all(entries.map((e) => this.stop(e.job, 'user')));
  }

  private async runShadow(project: Project, file: string, content: string, job: Job): Promise<PatchValidationResult> {
    const started = this.now();
    const done = (status: PatchValidationResult['status'], errors: LogEntry[], clean = false): PatchValidationResult => ({
      status,
      compilesCleanly: clean,
      errors,
      newErrors: status === 'SUCCESS' || status === 'FAILED' || status === 'TIMEOUT' ? diffNewErrors(errors, this.latestLogs.get(project.id) ?? []) : [],
      durationMs: this.now() - started,
    });
    let release: (() => void) | undefined;
    let handle: JobHandle | undefined;
    try {
      release = await this.scheduler.acquire('shadow', job.ac.signal);
      if (job.stopReason) return done('CANCELLED', []);
      // Snapshot of the project as it is now, then the proposed text replaces the target file INSIDE THE SNAPSHOT only.
      handle = this.sandbox.createJob(project.id, project.rootDir, job.jobId);
      job.handle = handle;
      const abs = resolveInside(handle.hostDir, file);
      if (!abs) return invalidRequest('targetFile must stay inside the project folder.');
      fs.mkdirSync(path.dirname(abs), { recursive: true, mode: 0o755 });
      fs.writeFileSync(abs, content, { encoding: 'utf8', mode: 0o644 });
      try { fs.chmodSync(abs, 0o644); } catch { /* best effort (Windows) */ }

      handle.container = await this.sandbox.ensureRunning(project.id);
      if (job.stopReason) return done('CANCELLED', []);
      await this.sandbox.prepareBuildDirs(handle);
      if (job.stopReason) return done('CANCELLED', []);

      job.timer = setTimeout(() => void this.stop(job, 'timeout'), this.timeoutMs);
      let r;
      try {
        r = await this.sandbox.runLatexmk(handle, { signal: job.ac.signal, benchmark: this.opts.benchmark });
      } finally {
        clearTimeout(job.timer);
      }
      if (job.killing) await job.killing;
      if (job.stopReason === 'superseded' || job.stopReason === 'user') return done('CANCELLED', []);

      const log = parseLatexLog((await this.sandbox.readLog(handle)) ?? '');
      const errors = log.filter((e) => e.level === 'ERROR');
      if (job.stopReason === 'timeout') {
        const secs = Math.round(this.timeoutMs / 1000);
        return done('TIMEOUT', [{ level: 'ERROR', message: `Test compilation stopped after ${secs} s (time limit).` }, ...errors]);
      }
      if (r.code === 0) return errors.length === 0 ? done('SUCCESS', [], true) : done('FAILED', errors);
      if (r.code === 137) return done('FAILED', [{ level: 'ERROR', message: 'Test compilation was stopped by the sandbox resource limit.' }, ...errors]);
      return done('FAILED', errors.length ? errors : [{ level: 'ERROR', message: `Test compilation failed (latexmk exit code ${r.code}).${tail(r.stderr)}` }]);
    } catch (e) {
      if (e instanceof AbortedError) return done('CANCELLED', []);
      if (e instanceof QueueFullError) return done('SANDBOX_UNAVAILABLE', [{ level: 'ERROR', message: e.message }]);
      if (e instanceof SandboxUnavailableError) return done('SANDBOX_UNAVAILABLE', [{ level: 'ERROR', message: e.message }]);
      if (e instanceof ProjectInvalidError) return done('FAILED', [{ level: 'ERROR', message: e.message }]);
      if (e instanceof ContainerGoneError) return done('SANDBOX_UNAVAILABLE', [{ level: 'ERROR', message: 'The sandbox container disappeared during the test compile. Try again.' }]);
      this.log.warn(`[validate] unexpected error: ${(e as Error)?.stack ?? e}`);
      return done('FAILED', [{ level: 'ERROR', message: `Internal error: ${(e as Error)?.message ?? String(e)}` }]);
    } finally {
      if (job.killing) await job.killing;
      job.handle = undefined;
      if (handle) await this.sandbox.removeJob(handle);
      release?.();
    }
  }

  /** For Step 10: the PDF to show when a project opens, if one was ever built. */
  getLastGoodPdf(projectId: string): string | undefined {
    const p = this.lastGoodPath(projectId);
    return fs.existsSync(p) ? p : undefined;
  }

  lastGoodPath(projectId: string): string {
    return path.join(this.opts.cacheDir, containerName(projectId), 'lastGood.pdf');
  }

  // ---------------------------------------------------------------------------

  /** If the container disappears mid-way, recreate it once (ContainerGoneError), then give up. */
  private async runWithRetry(project: Project, job: Job, started: number): Promise<CompileResult> {
    try {
      return await this.run(project, job, started);
    } catch (e) {
      if (!(e instanceof ContainerGoneError) || job.stopReason) throw e;
      this.log.warn(`[compile] ${e.message} — recreating the container and retrying once.`);
      try {
        return await this.run(project, job, started);
      } catch (e2) {
        if (e2 instanceof ContainerGoneError) throw new SandboxUnavailableError('The sandbox container keeps disappearing. Restart Docker Desktop.');
        throw e2;
      }
    }
  }

  private async run(project: Project, job: Job, started: number): Promise<CompileResult> {
    // Snapshot first: it touches only the host disk, so a missing main.tex (C10/C11) never starts a container.
    const handle = this.sandbox.createJob(project.id, project.rootDir, job.jobId);
    job.handle = handle;
    try {
      if (job.stopReason) return this.cancelled(project, started);
      handle.container = await this.sandbox.ensureRunning(project.id);
      if (job.stopReason) return this.cancelled(project, started);

      await this.sandbox.prepareBuildDirs(handle);
      if (job.stopReason) return this.cancelled(project, started);

      // C4: the 60 s budget covers the latexmk run (not container start-up).
      job.timer = setTimeout(() => void this.stop(job, 'timeout'), this.timeoutMs);
      let r;
      try {
        r = await this.sandbox.runLatexmk(handle, { signal: job.ac.signal, benchmark: this.opts.benchmark });
      } finally {
        clearTimeout(job.timer);
      }
      if (job.killing) await job.killing;

      if (job.stopReason === 'superseded' || job.stopReason === 'user') return this.cancelled(project, started);

      const log = parseLatexLog((await this.sandbox.readLog(handle)) ?? '');
      if (this.isStale(project, job)) return this.cancelled(project, started);
      // The snapshot still exists here: grab the error line ±5 exactly as it was compiled (FR-03.3).
      job.captured = buildStoredError({
        projectId: project.id,
        rootDir: project.rootDir,
        log,
        compiledAt: this.now(),
        readSource: (rel) => this.sandbox.readSource(handle, rel),
      });

      if (job.stopReason === 'timeout') {
        const secs = Math.round(this.timeoutMs / 1000);
        return this.result('TIMEOUT', project, started, [
          { level: 'ERROR', message: `Compilation stopped after ${secs} s (time limit). Check for an infinite loop or a very large document.` },
          ...log,
        ]);
      }

      if (r.code === 0) {
        const pdf = await this.sandbox.readPdf(handle);
        if (this.isStale(project, job)) return this.cancelled(project, started);
        if (!pdf) return this.result('FAILED', project, started, [{ level: 'ERROR', message: 'LaTeX finished but no PDF was produced.' }, ...log]);
        const pdfPath = this.saveLastGood(project.id, pdf);
        return { status: 'SUCCESS', pdfPath, log, durationMs: this.now() - started };
      }

      if (r.code === 137) {
        // Killed, but not by our timer or a cancel → the sandbox limits (C6).
        return this.result('FAILED', project, started, [
          { level: 'ERROR', message: 'Compilation was stopped by the sandbox resource limit (2 GB memory or process limit).' },
          ...log,
        ]);
      }

      // C5: any non-zero exit is FAILED; a partial PDF is ignored and the last good one stays.
      const hasError = log.some((e) => e.level === 'ERROR');
      return this.result('FAILED', project, started, hasError ? log : [
        { level: 'ERROR', message: `Compilation failed (latexmk exit code ${r.code}).${tail(r.stderr)}` },
        ...log,
      ]);
    } finally {
      // Never delete a job's folders while its TeX is still being killed.
      if (job.killing) await job.killing;
      job.handle = undefined;
      await this.sandbox.removeJob(handle);
    }
  }

  /** Stop a job: mark why, kill ITS TeX inside the container (not other jobs'), free the docker client. Idempotent. */
  private async stop(job: Job, reason: StopReason): Promise<void> {
    if (job.done) return;
    job.stopReason ??= reason;
    const handle = job.handle;
    if (handle?.container && !job.killing) {
      job.killing = this.sandbox.killJob(handle).then(
        () => undefined,
        (e: Error) => this.log.warn(`[compile] killJob failed: ${e.message}`),
      );
    }
    job.ac.abort();
    await job.killing;
  }

  private isStale(project: Project, job: Job): boolean {
    return this.jobs.get(project.id) !== job || job.stopReason === 'superseded' || job.stopReason === 'user';
  }

  /** Did the error file change (or disappear) after the build that reported the error? */
  private isSourceChanged(s: StoredError): boolean {
    const file = s.context.file;
    if (!file || !s.sourceSha1) return false; // nothing to compare against
    const abs = resolveInside(s.rootDir, file);
    if (!abs) return true;
    try {
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size > 2 * 1024 * 1024) return true;
      return sha1(fs.readFileSync(abs)) !== s.sourceSha1;
    } catch {
      return true;
    }
  }

  /** Write atomically so a viewer never sees half a file. */
  private saveLastGood(projectId: string, pdf: Buffer): string {
    const target = this.lastGoodPath(projectId);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${this.seq}.tmp`;
    fs.writeFileSync(tmp, pdf);
    fs.renameSync(tmp, target);
    return target;
  }

  private result(status: CompileStatus, project: Project, started: number, log: LogEntry[]): CompileResult {
    // pdfPath on a non-success = the last good PDF, so the preview can keep it with an "Outdated" banner.
    const pdfPath = this.getLastGoodPdf(project.id);
    return { status, log, durationMs: this.now() - started, ...(pdfPath ? { pdfPath } : {}) };
  }

  private cancelled(project: Project, started: number): CompileResult {
    return this.result('CANCELLED', project, started, []);
  }

  private fromError(e: unknown, project: Project, started: number): CompileResult {
    if (e instanceof SandboxUnavailableError) {
      return this.result('SANDBOX_UNAVAILABLE', project, started, [{ level: 'ERROR', message: e.message }]);
    }
    if (e instanceof QueueFullError) {
      return this.result('SANDBOX_UNAVAILABLE', project, started, [{ level: 'ERROR', message: e.message }]);
    }
    if (e instanceof ProjectInvalidError) {
      return this.result('FAILED', project, started, [{ level: 'ERROR', message: e.message }]); // C11
    }
    this.log.warn(`[compile] unexpected error: ${(e as Error)?.stack ?? e}`);
    return this.result('FAILED', project, started, [{ level: 'ERROR', message: `Internal error: ${(e as Error)?.message ?? String(e)}` }]);
  }
}

function tail(stderr: string): string {
  const last = stderr.trim().split('\n').filter(Boolean).slice(-1)[0];
  return last ? ` ${last.trim()}` : '';
}
