import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { SandboxConfig } from '../types';
import { DEFAULT_SANDBOX_CONFIG } from '../types';
import { ContainerGoneError, ProjectInvalidError, SandboxUnavailableError } from './errors';
import { assertBuildPath, assertJobId, containerName, normalizeForDocker, projectKey, resolveInside, resolveProjectRoot } from './paths';
import { DockerResult, isDaemonDown, RunOpts, runDocker } from './runDocker';
import { DEFAULT_SNAPSHOT_LIMITS, snapshotProject } from './snapshot';

export type DockerFn = (cfg: SandboxConfig, args: string[], opts?: RunOpts) => Promise<DockerResult>;

export interface SandboxRunnerDeps {
  docker?: DockerFn;
  sleep?: (ms: number) => Promise<void>;
  /** Override for tests; defaults to resolveProjectRoot (checks main.tex, resolves symlinks). Returns a native host path. */
  resolveRoot?: (dir: string) => string;
  logger?: Pick<Console, 'warn' | 'debug'>;
}

export interface ExecOpts extends RunOpts {
  env?: Record<string, string>;
  /** `docker exec -w`: working directory inside the container. */
  workdir?: string;
}

/**
 * One compile (or, later, one shadow validation) = one job = one private snapshot of the project.
 * Nothing in a job is shared with another job: own host folder, own /build/<jobId> output folder.
 */
export interface JobHandle {
  readonly projectId: string;
  readonly jobId: string;
  /** Host folder holding the snapshot: <jobsRoot>/<projectKey>/<jobId> (e.g. /tmp/sandbox/<project>/<jobId>). */
  readonly hostDir: string;
  /** The snapshot as the container sees it: /jobs/<jobId> (read-only, also the working directory of latexmk). */
  readonly workDir: string;
  /** Where latexmk writes: /build/<jobId> (tmpfs). */
  readonly buildDir: string;
  /** Set by the caller once the container is known (after ensureRunning). */
  container?: string;
}

const TEX_RE = /latexmk|pdflatex|bibtex|biber/;
const NO_SUCH = /No such (object|container)/i;
/** Safety limit for small docker commands. Generous: a busy Docker Desktop can take >15 s just to start an exec. */
const QUICK = { timeoutMs: 30_000 };

/** Mount point of the project's jobs folder inside the container, and the tmpfs build root. */
export const JOBS_MOUNT = '/jobs';
export const BUILD_ROOT = '/build';

/**
 * C8: mirror the snapshot's subfolders into this job's output folder. String.raw keeps the backslash, so sh hands
 * `\;` to find. (A plain '\;' in TS is just ';', which ends the command and makes find fail.)
 */
export function mirrorDirsCmd(jobId: string): string {
  assertJobId(jobId);
  return String.raw`mkdir -p ${BUILD_ROOT}/${jobId} && cd ${JOBS_MOUNT}/${jobId} && find . -type d -exec mkdir -p ${BUILD_ROOT}/${jobId}/{} \;`;
}

/** Short reason for a failed docker call, for warnings. */
function describe(r: DockerResult): string {
  if (r.timedOut) return `no answer from Docker within ${QUICK.timeoutMs / 1000} s; Docker Desktop may be overloaded`;
  return `exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim()}` : ''}`;
}

/**
 * `ps -eo stat=,comm=` output → is any TeX process still running?
 * Zombies (stat Z) are ignored: after latexmk is killed, pdflatex is re-parented to PID 1
 * (`sleep infinity`), which never reaps it, so it lingers as <defunct> but uses no CPU.
 */
export function texAlive(psOutput: string): boolean {
  return psOutput.split('\n').some((line) => {
    const [stat = '', ...rest] = line.trim().split(/\s+/);
    return !stat.startsWith('Z') && TEX_RE.test(rest.join(' '));
  });
}

/** `pkill -f` pattern that matches only TeX processes of this one job (never another job's). */
export function jobKillPattern(jobId: string): string {
  assertJobId(jobId);
  return `(latexmk|pdflatex|bibtex|biber).*${BUILD_ROOT}/${jobId}([^a-z0-9-]|$)`;
}

/** `ps -eo stat=,args=` output → is a TeX process of THIS job still running? (zombies ignored, see texAlive) */
export function jobTexAlive(psOutput: string, jobId: string): boolean {
  const re = new RegExp(jobKillPattern(jobId));
  return psOutput.split('\n').some((line) => {
    const m = /^\s*(\S+)\s+(.*)$/.exec(line);
    return !!m && !m[1].startsWith('Z') && re.test(m[2]);
  });
}

export type KillOutcome = 'killed' | 'none' | 'restarted' | 'survived';

/**
 * The only class that talks to Docker. Wraps the fixed sandbox commands from the WS-3 handoff.
 * No compile logic and no 60 s timer here — that is CompileService.
 *
 * Per-job isolation (final sprint): the warm container of a project mounts the project's JOBS folder
 * (<jobsRoot>/<projectKey>) read-only at /jobs. Every job gets its own snapshot of the project at
 * /jobs/<jobId> and its own output folder /build/<jobId>, so two builds can never touch each other's
 * .aux/.log/.pdf files, and cancelling one job never kills another job's TeX.
 */
export class SandboxRunner {
  private readonly docker: DockerFn;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly resolveRoot: (dir: string) => string;
  private readonly log: Pick<Console, 'warn' | 'debug'>;
  private readonly pending = new Map<string, Promise<string>>();
  /** projectId → job ids that exist right now (created, not yet removed). */
  private readonly active = new Map<string, Set<string>>();

  constructor(
    private readonly cfg: SandboxConfig = DEFAULT_SANDBOX_CONFIG,
    deps: SandboxRunnerDeps = {},
  ) {
    this.docker = deps.docker ?? runDocker;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.resolveRoot = deps.resolveRoot ?? ((d) => resolveProjectRoot(d));
    this.log = deps.logger ?? console;
  }

  containerName(projectId: string): string {
    return containerName(projectId);
  }

  /** Host folder that holds every job snapshot of every project. */
  jobsRoot(): string {
    return this.cfg.jobsRoot ?? path.join(os.tmpdir(), 'sandbox');
  }

  /** <jobsRoot>/<projectKey>: what the project's container mounts at /jobs. */
  projectJobsDir(projectId: string): string {
    return path.join(this.jobsRoot(), projectKey(projectId));
  }

  /** Exact `docker run` arguments (the fixed command + the ltx.dir label, decision B6). Exposed for the golden test. */
  buildRunArgs(name: string, hostDir: string): string[] {
    const c = this.cfg;
    return [
      'run', '-d',
      '--name', name,
      '--label', c.label,
      '--label', `ltx.dir=${hostDir}`,
      '--network', 'none',
      `--cpus=${c.cpus}`,
      `--memory=${c.memory}`,
      `--memory-swap=${c.memory}`,
      `--pids-limit=${c.pidsLimit}`,
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt', 'no-new-privileges',
      '--user', c.user,
      '-v', `${hostDir}:${JOBS_MOUNT}:ro`,
      '--tmpfs', `${BUILD_ROOT}:rw,size=${c.buildTmpfs},mode=1777`,
      '--tmpfs', `/tmp:rw,size=${c.tmpTmpfs},mode=1777`,
      '-w', JOBS_MOUNT,
      c.image,
    ];
  }

  // ---------------------------------------------------------------------------
  // Container lifecycle

  /** Start (or reuse) the warm container for this project. Returns the container name. */
  ensureRunning(projectId: string): Promise<string> {
    const existing = this.pending.get(projectId);
    if (existing) return existing;
    const p = this.doEnsureRunning(projectId).finally(() => this.pending.delete(projectId));
    this.pending.set(projectId, p);
    return p;
  }

  /** Make sure the project's jobs folder exists and return it in the form `docker run -v` accepts. */
  private mountSource(projectId: string): string {
    const dir = this.projectJobsDir(projectId);
    fs.mkdirSync(dir, { recursive: true });
    fs.chmodSync(dir, 0o755);
    // realpath: macOS tmpdir is a symlink (/var → /private/var); Windows short 8.3 names get expanded.
    return normalizeForDocker(fs.realpathSync.native(dir), process.platform);
  }

  private async doEnsureRunning(projectId: string): Promise<string> {
    const hostDir = this.mountSource(projectId);
    const name = containerName(projectId);

    await this.checkDaemon();
    await this.checkImage();

    const state = await this.inspect(name);
    if (state) {
      // An older container (before per-job isolation) mounted the project at /work; its label differs, so it is recreated here.
      if (state.dir === hostDir) {
        if (state.running) return name; // warm path
        const r = await this.call(['start', name], QUICK);
        if (r.code === 0) return name;
        this.log.warn(`[sandbox] docker start ${name} failed, recreating: ${r.stderr.trim()}`);
      }
      await this.call(['rm', '-f', name], QUICK);
    }
    return this.create(name, hostDir);
  }

  private async create(name: string, hostDir: string): Promise<string> {
    const r = await this.call(this.buildRunArgs(name, hostDir), { timeoutMs: 60_000 });
    if (r.code === 0) return name;
    if (/Conflict|already in use/i.test(r.stderr)) {
      // Another caller created it first; accept it if it is ours and running.
      const s = await this.inspect(name);
      if (s?.running && s.dir === hostDir) return name;
    }
    throw new SandboxUnavailableError(`Could not start sandbox container: ${r.stderr.trim() || `exit ${r.code}`}`);
  }

  /**
   * Is the Docker daemon answering? A busy or just-woken Docker Desktop can take more than 5 s to answer even a
   * `docker version` (seen on Windows right after heavy runs), so a first timeout is retried once with a longer limit
   * before the sandbox is declared unavailable. A real "daemon not running" answer fails at once.
   */
  private async checkDaemon(): Promise<void> {
    const args = ['version', '--format', '{{.Server.Version}}'];
    let r = await this.call(args, { timeoutMs: 10_000 });
    if (r.code !== 0 && r.timedOut) r = await this.call(args, { timeoutMs: 30_000 });
    if (r.code === 0) return;
    if (r.timedOut) throw new SandboxUnavailableError('Docker Desktop did not answer in time (it may still be starting or is overloaded). Wait a moment and compile again.');
    throw new SandboxUnavailableError('Docker Desktop is not running. Start it and compile again.');
  }

  private async checkImage(): Promise<void> {
    const r = await this.call(['image', 'inspect', '--format', '{{.Id}}', this.cfg.image], QUICK);
    if (r.code !== 0) {
      throw new SandboxUnavailableError(`Sandbox image ${this.cfg.image} is missing. Build it from packages/compile-service/docker.`);
    }
  }

  private async inspect(name: string): Promise<{ running: boolean; dir: string } | null> {
    const r = await this.call(['inspect', '-f', '{{.State.Running}}|{{index .Config.Labels "ltx.dir"}}', name], QUICK);
    if (r.code !== 0) {
      if (NO_SUCH.test(r.stderr)) return null;
      throw new SandboxUnavailableError(`docker inspect failed: ${r.stderr.trim()}`);
    }
    const [running, dir = ''] = r.stdout.toString('utf8').trim().split('|');
    return { running: running === 'true', dir };
  }

  /** Full `docker inspect` JSON of a container (Step 14 checklist). */
  async inspectJson(name: string): Promise<Record<string, unknown>> {
    const r = await this.call(['inspect', name], QUICK);
    if (r.code !== 0) throw new SandboxUnavailableError(`docker inspect ${name} failed: ${r.stderr.trim()}`);
    const parsed = JSON.parse(r.stdout.toString('utf8')) as Record<string, unknown>[];
    return parsed[0];
  }

  // ---------------------------------------------------------------------------
  // Jobs

  /**
   * Create a job: validate the project (C10: main.tex must exist) and copy it into
   * <jobsRoot>/<projectKey>/<jobId>. Touches only the host disk, never Docker, so a bad project fails fast.
   */
  createJob(projectId: string, projectDir: string, jobId: string): JobHandle {
    assertJobId(jobId);
    const root = this.resolveRoot(projectDir); // throws ProjectInvalidError before anything is copied
    const parent = this.projectJobsDir(projectId);
    const hostDir = path.join(parent, jobId);
    if (fs.existsSync(hostDir)) throw new ProjectInvalidError(`Job folder already exists: ${jobId}`);
    fs.mkdirSync(parent, { recursive: true });
    fs.chmodSync(parent, 0o755);

    const job: JobHandle = {
      projectId,
      jobId,
      hostDir,
      workDir: `${JOBS_MOUNT}/${jobId}`,
      buildDir: `${BUILD_ROOT}/${jobId}`,
    };
    try {
      snapshotProject(root, hostDir, {
        maxFiles: this.cfg.maxProjectFiles ?? DEFAULT_SNAPSHOT_LIMITS.maxFiles,
        maxBytes: this.cfg.maxProjectBytes ?? DEFAULT_SNAPSHOT_LIMITS.maxBytes,
      });
    } catch (e) {
      fs.rmSync(hostDir, { recursive: true, force: true });
      throw e;
    }
    let set = this.active.get(projectId);
    if (!set) this.active.set(projectId, (set = new Set()));
    set.add(jobId);
    return job;
  }

  /** Jobs of this project that exist right now. */
  activeJobs(projectId: string): string[] {
    return [...(this.active.get(projectId) ?? [])];
  }

  /** `docker exec [-w dir] [-e K=V] <name> ...cmd`. Exit codes are returned raw; CompileService interprets them. */
  async exec(name: string, cmd: string[], opts: ExecOpts = {}): Promise<DockerResult> {
    const envArgs = Object.entries(opts.env ?? {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
    const wd = opts.workdir ? ['-w', opts.workdir] : [];
    const r = await this.call(['exec', ...wd, ...envArgs, name, ...cmd], opts);
    if (r.code >= 125 && r.code <= 127 && /No such container|is not running|is restarting/i.test(r.stderr)) {
      throw new ContainerGoneError(r.stderr);
    }
    return r;
  }

  private containerOf(job: JobHandle): string {
    if (!job.container) throw new Error(`Job ${job.jobId} has no container yet (call ensureRunning first).`);
    return job.container;
  }

  /** C8: create /build/<jobId> and mirror the snapshot's subfolders into it so \include of subfolder files works on pass 1. */
  async prepareBuildDirs(job: JobHandle): Promise<DockerResult> {
    const r = await this.exec(this.containerOf(job), ['sh', '-c', mirrorDirsCmd(job.jobId)], QUICK);
    if (r.code !== 0) {
      // Not fatal: latexmk can recover, but only with an extra (slow) pdflatex pass.
      this.log.warn(`[sandbox] mirroring subfolders into ${job.buildDir} failed (${describe(r)}); \\include of subfolder files will need an extra pass.`);
    }
    return r;
  }

  /** The fixed latexmk command, run inside this job's snapshot with this job's output folder. `benchmark` adds -g (force) for NFR-03 runs only. */
  async runLatexmk(job: JobHandle, opts: { benchmark?: boolean; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<DockerResult> {
    const cmd = [
      'latexmk', '-pdf', '-interaction=nonstopmode', '-file-line-error', '-no-shell-escape', `-outdir=${job.buildDir}`,
      ...(opts.benchmark ? ['-g'] : []),
      'main.tex',
    ];
    return this.exec(this.containerOf(job), cmd, {
      workdir: job.workDir,
      env: { max_print_line: '10000' },
      signal: opts.signal,
      // Client-side backstop only; the real 60 s timer is in CompileService.
      timeoutMs: opts.timeoutMs ?? this.cfg.timeoutMs + 30_000,
    });
  }

  /** C9: docker cp cannot read tmpfs, so stream `cat` into a Buffer. Returns null if the file doesn't exist. */
  async copyOut(name: string, containerPath: string): Promise<Buffer | null> {
    assertBuildPath(containerPath);
    const r = await this.exec(name, ['cat', containerPath], { timeoutMs: 30_000 });
    if (r.code !== 0) return null;
    if (containerPath.endsWith('.pdf') && r.stdout.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new Error(`Copied ${containerPath} is not a valid PDF (${r.stdout.length} bytes).`);
    }
    return r.stdout;
  }

  readLog(job: JobHandle): Promise<Buffer | null> {
    return this.copyOut(this.containerOf(job), `${job.buildDir}/main.log`);
  }

  readPdf(job: JobHandle): Promise<Buffer | null> {
    return this.copyOut(this.containerOf(job), `${job.buildDir}/main.pdf`);
  }

  /**
   * A source file as compiled (from the job's own snapshot, so line numbers match the log).
   * Host-side read; null when missing, not a regular file, outside the snapshot, or over 2 MiB.
   */
  readSource(job: JobHandle, relPath: string): Buffer | null {
    const abs = resolveInside(job.hostDir, relPath);
    if (!abs) return null;
    try {
      const st = fs.lstatSync(abs);
      if (!st.isFile() || st.size > 2 * 1024 * 1024) return null;
      return fs.readFileSync(abs);
    } catch {
      return null;
    }
  }

  /**
   * Kill the TeX processes of THIS job only and confirm they are gone. Other jobs in the same container keep running.
   * If TeX survives and nothing else is running in the container, the container is restarted (wipes /build — decision C12);
   * if other jobs are running, nothing is restarted and 'survived' is returned (the stray process is bounded by the pids/CPU limits).
   */
  async killJob(job: JobHandle): Promise<KillOutcome> {
    const name = job.container;
    if (!name) return 'none'; // the job never reached a container, so there is nothing to kill
    const k = await this.exec(name, ['pkill', '-KILL', '-f', jobKillPattern(job.jobId)], QUICK);
    if (k.code !== 0 && k.code !== 1) this.log.warn(`[sandbox] pkill did not complete (${describe(k)}); checking with ps.`);

    for (let i = 0; i < 5; i++) {
      const ps = await this.exec(name, ['ps', '-eo', 'stat=,args='], QUICK);
      if (!jobTexAlive(ps.stdout.toString('utf8'), job.jobId)) return k.code === 0 ? 'killed' : 'none';
      await this.sleep(200);
    }

    const others = this.activeJobs(job.projectId).filter((id) => id !== job.jobId);
    if (others.length > 0) {
      this.log.warn(`[sandbox] TeX of job ${job.jobId} survived pkill; not restarting ${name} because ${others.length} other job(s) are running.`);
      return 'survived';
    }
    this.log.warn(`[sandbox] TeX survived pkill in ${name}; restarting container (/build is wiped).`);
    const r = await this.call(['restart', '-t', '0', name], { timeoutMs: 30_000 });
    if (r.code !== 0) throw new SandboxUnavailableError(`Could not restart ${name}: ${r.stderr.trim()}`);
    return 'restarted';
  }

  /** Delete the job's snapshot (host) and output folder (container tmpfs). Best effort, never throws. */
  async removeJob(job: JobHandle): Promise<void> {
    this.active.get(job.projectId)?.delete(job.jobId);
    try {
      fs.rmSync(job.hostDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch (e) {
      this.log.warn(`[sandbox] could not remove ${job.hostDir}: ${(e as Error).message}`);
    }
    if (job.container) {
      try {
        await this.exec(job.container, ['rm', '-rf', job.buildDir], QUICK);
      } catch {
        // container gone or Docker off: its tmpfs went with it
      }
    }
  }

  /**
   * On app start: delete job snapshots left by a crash. Only folders untouched for `maxAgeMs` are removed, so a second
   * running instance of the app (same temp folder) keeps its live jobs. Never throws. Returns the number removed.
   */
  sweepJobDirs(maxAgeMs = 15 * 60_000, now = Date.now()): number {
    let removed = 0;
    try {
      for (const proj of fs.readdirSync(this.jobsRoot(), { withFileTypes: true })) {
        if (!proj.isDirectory()) continue;
        const projDir = path.join(this.jobsRoot(), proj.name);
        for (const job of fs.readdirSync(projDir, { withFileTypes: true })) {
          const dir = path.join(projDir, job.name);
          if (now - fs.statSync(dir).mtimeMs < maxAgeMs) continue;
          fs.rmSync(dir, { recursive: true, force: true });
          removed++;
        }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') this.log.warn(`[sandbox] sweepJobDirs skipped: ${(e as Error).message}`);
    }
    return removed;
  }

  /** Remove this project's container (tmpfs contents go with it) and its jobs folder. */
  async stop(projectId: string): Promise<void> {
    const name = containerName(projectId);
    const r = await this.call(['rm', '-f', name], QUICK).catch(() => null);
    if (r && r.code !== 0 && !NO_SUCH.test(r.stderr)) this.log.warn(`[sandbox] rm ${name}: ${r.stderr.trim()}`);
    this.active.delete(projectId);
    try {
      fs.rmSync(this.projectJobsDir(projectId), { recursive: true, force: true });
    } catch (e) {
      this.log.warn(`[sandbox] could not remove jobs folder of ${projectId}: ${(e as Error).message}`);
    }
  }

  /**
   * On app start: remove every container with our label, and sweep job snapshots left by a crash (older than 15 min).
   * Never throws (Docker may be off). Returns the number of containers removed.
   */
  async cleanupOrphans(): Promise<number> {
    this.sweepJobDirs();
    try {
      const ps = await this.call(['ps', '-aq', '--filter', `label=${this.cfg.label}`], QUICK);
      if (ps.code !== 0) return 0;
      const ids = ps.stdout.toString('utf8').split(/\s+/).filter(Boolean);
      if (ids.length === 0) return 0;
      const rm = await this.call(['rm', '-f', ...ids], { timeoutMs: 60_000 });
      return rm.code === 0 ? ids.length : 0;
    } catch (e) {
      this.log.warn(`[sandbox] cleanupOrphans skipped: ${(e as Error).message}`);
      return 0;
    }
  }

  /** Every docker call: map daemon-down to SandboxUnavailableError. */
  private async call(args: string[], opts?: RunOpts): Promise<DockerResult> {
    this.log.debug?.(`[sandbox] docker ${args.join(' ')}`);
    const r = await this.docker(this.cfg, args, opts);
    if (r.code !== 0 && isDaemonDown(r.stderr)) {
      throw new SandboxUnavailableError('Docker Desktop is not running. Start it and compile again.');
    }
    return r;
  }
}

export { ProjectInvalidError, SandboxUnavailableError, ContainerGoneError };
