import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DockerCompileService, SandboxPort } from '../../src/compile/DockerCompileService';
import { SandboxUnavailableError } from '../../src/sandbox/errors';
import type { DockerResult } from '../../src/sandbox/runDocker';
import type { JobHandle } from '../../src/sandbox/SandboxRunner';

const ERROR_LOG = fs.readFileSync(path.join(__dirname, '../../fixtures/logs/undefined-command.log'));
const OK_LOG = Buffer.from('(./main.tex\nOutput written on /build/main.pdf (1 page, 100 bytes).\n)');
const PDF = Buffer.from('%PDF-1.5 good');
const res = (code: number): DockerResult => ({ code, stdout: Buffer.alloc(0), stderr: '' });
const tick = () => new Promise((r) => setImmediate(r));

let tmp: string;
let cache: string;
let proj: string;
const project = () => ({ id: 'p1', rootDir: proj });

/** Fake sandbox whose job folders are real temp folders (so the shadow's patched file can be inspected). */
function fake() {
  const jobs: JobHandle[] = [];
  const written: Record<string, string> = {};
  const sb = {
    createJob: jest.fn((projectId: string, _dir: string, jobId: string): JobHandle => {
      const hostDir = path.join(tmp, 'jobs', jobId);
      fs.mkdirSync(hostDir, { recursive: true });
      fs.writeFileSync(path.join(hostDir, 'main.tex'), fs.readFileSync(path.join(proj, 'main.tex')));
      const h: JobHandle = { projectId, jobId, hostDir, workDir: `/jobs/${jobId}`, buildDir: `/build/${jobId}` };
      jobs.push(h);
      return h;
    }),
    ensureRunning: jest.fn(async (id: string) => `ltx-${id}`),
    prepareBuildDirs: jest.fn(async () => res(0)),
    runLatexmk: jest.fn(async (job: JobHandle) => {
      // remember what the sandbox would have compiled
      for (const f of ['main.tex', 'chapters/a.tex']) {
        const p = path.join(job.hostDir, f);
        if (fs.existsSync(p)) written[`${job.jobId}:${f}`] = fs.readFileSync(p, 'utf8');
      }
      return res(0);
    }),
    readLog: jest.fn(async () => OK_LOG),
    readPdf: jest.fn(async () => PDF),
    readSource: jest.fn(() => null),
    killJob: jest.fn(async () => 'killed' as const),
    removeJob: jest.fn(async (job: JobHandle) => fs.rmSync(job.hostDir, { recursive: true, force: true })),
  };
  return { sb: sb as unknown as SandboxPort & Record<keyof SandboxPort, jest.Mock>, jobs, written };
}

const make = (sb: SandboxPort, extra: Partial<ConstructorParameters<typeof DockerCompileService>[0]> = {}) =>
  new DockerCompileService({ cacheDir: cache, sandbox: sb, debounceMs: 0, logger: { warn: jest.fn() }, ...extra });

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ltx-shadow-'));
  cache = path.join(tmp, 'cache');
  proj = path.join(tmp, 'proj');
  fs.mkdirSync(proj);
  fs.writeFileSync(path.join(proj, 'main.tex'), 'ORIGINAL');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('validateProposedPatch (TR-01.1)', () => {
  it('compiles the proposed text, not the project file, and reports a clean build', async () => {
    const { sb, written } = fake();
    const r = await make(sb).validateProposedPatch(project(), 'main.tex', 'PATCHED TEXT');
    expect(r).toMatchObject({ status: 'SUCCESS', compilesCleanly: true, errors: [], newErrors: [] });
    expect(Object.values(written)).toEqual(['PATCHED TEXT']);
  });

  it('never touches the real project, lastGood.pdf, the latest log or the first error', async () => {
    const { sb } = fake();
    const svc = make(sb);
    await svc.compile(project()); // one real success first: lastGood exists
    const lastGood = fs.readFileSync(svc.lastGoodPath('p1'));
    const logBefore = svc.getLatestLog(project());
    sb.readLog.mockResolvedValueOnce(ERROR_LOG);
    sb.runLatexmk.mockResolvedValueOnce(res(12));
    const r = await svc.validateProposedPatch(project(), 'main.tex', '\\badcommand');
    expect(r.compilesCleanly).toBe(false);
    expect(fs.readFileSync(path.join(proj, 'main.tex'), 'utf8')).toBe('ORIGINAL');
    expect(fs.readFileSync(svc.lastGoodPath('p1'))).toEqual(lastGood);
    expect(svc.getLatestLog(project())).toBe(logBefore);
    expect(svc.getFirstError('p1')).toBeNull();
    expect(sb.readPdf).toHaveBeenCalledTimes(1); // only the real compile copied a PDF out
  });

  it('a failing patch returns FAILED with the log errors and does not compile cleanly', async () => {
    const { sb } = fake();
    sb.readLog.mockResolvedValue(ERROR_LOG);
    sb.runLatexmk.mockResolvedValue(res(12));
    const r = await make(sb).validateProposedPatch(project(), 'main.tex', 'x');
    expect(r.status).toBe('FAILED');
    expect(r.compilesCleanly).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.errors[0]).toMatchObject({ level: 'ERROR', file: 'main.tex', line: 5, message: 'Undefined control sequence.' });
    expect(r.newErrors).toEqual(r.errors); // no baseline → all errors are new
  });

  it('newErrors excludes errors the latest real build already had', async () => {
    const { sb } = fake();
    sb.readLog.mockResolvedValue(ERROR_LOG);
    sb.runLatexmk.mockResolvedValue(res(12));
    const svc = make(sb);
    await svc.compile(project()); // baseline: the same error
    const r = await svc.validateProposedPatch(project(), 'main.tex', 'x');
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.newErrors).toEqual([]); // patch did not cause it
    expect(r.compilesCleanly).toBe(false); // …but Accept still stays locked
  });

  it('exit 0 with ERROR entries in the log is not clean', async () => {
    const { sb } = fake();
    sb.readLog.mockResolvedValue(ERROR_LOG);
    const r = await make(sb).validateProposedPatch(project(), 'main.tex', 'x');
    expect(r.status).toBe('FAILED');
    expect(r.compilesCleanly).toBe(false);
  });

  it('a non-zero exit with no parsable error still explains itself', async () => {
    const { sb } = fake();
    sb.runLatexmk.mockResolvedValue({ code: 2, stdout: Buffer.alloc(0), stderr: 'latexmk: weird\n' });
    const r = await make(sb).validateProposedPatch(project(), 'main.tex', 'x');
    expect(r.status).toBe('FAILED');
    expect(r.errors[0].message).toContain('exit code 2');
  });

  it('exit 137 without a stop request = sandbox resource limit', async () => {
    const { sb } = fake();
    sb.runLatexmk.mockResolvedValue(res(137));
    const r = await make(sb).validateProposedPatch(project(), 'main.tex', 'x');
    expect(r.status).toBe('FAILED');
    expect(r.errors[0].message).toMatch(/resource limit/);
  });

  it('timeout: the job is killed and the result is TIMEOUT, never clean', async () => {
    const { sb } = fake();
    sb.runLatexmk.mockImplementation((_j: JobHandle, o: { signal?: AbortSignal }) => new Promise((resolve) => o.signal?.addEventListener('abort', () => resolve(res(137)))));
    const r = await make(sb, { timeoutMs: 30 }).validateProposedPatch(project(), 'main.tex', '\\loop');
    expect(r.status).toBe('TIMEOUT');
    expect(r.compilesCleanly).toBe(false);
    expect(r.errors[0].message).toMatch(/time limit/);
    expect(sb.killJob).toHaveBeenCalledTimes(1);
    expect(sb.removeJob).toHaveBeenCalledTimes(1);
  });

  it('writes into subfolders of the snapshot (new file in a new folder) and removes the job afterwards', async () => {
    const { sb, jobs, written } = fake();
    await make(sb).validateProposedPatch(project(), 'chapters\\a.tex', 'CHAPTER');
    expect(Object.values(written)).toContain('CHAPTER');
    expect(sb.removeJob).toHaveBeenCalledWith(jobs[0]);
    expect(fs.existsSync(jobs[0].hostDir)).toBe(false);
    expect(fs.existsSync(path.join(proj, 'chapters'))).toBe(false); // the real project got nothing
  });

  it.each([['../evil.tex'], ['/abs.tex'], ['.hidden.tex'], ['logo.png'], ['latexmkrc']])('rejects targetFile %p without creating a job', async (f) => {
    const { sb } = fake();
    const r = await make(sb).validateProposedPatch(project(), f, 'x');
    expect(r).toMatchObject({ status: 'INVALID_REQUEST', compilesCleanly: false });
    expect(sb.createJob).not.toHaveBeenCalled();
  });

  it('rejects 5 MB of content without creating a job', async () => {
    const { sb } = fake();
    const r = await make(sb).validateProposedPatch(project(), 'main.tex', 'a'.repeat(5 * 1024 * 1024));
    expect(r.status).toBe('INVALID_REQUEST');
    expect(sb.createJob).not.toHaveBeenCalled();
  });

  it('missing main.tex → FAILED with the reason (never clean)', async () => {
    const { sb } = fake();
    const { ProjectInvalidError } = jest.requireActual('../../src/sandbox/errors');
    sb.createJob.mockImplementation(() => { throw new ProjectInvalidError('main.tex not found'); });
    const r = await make(sb).validateProposedPatch(project(), 'main.tex', 'x');
    expect(r).toMatchObject({ status: 'FAILED', compilesCleanly: false });
    expect(r.errors[0].message).toContain('main.tex');
  });

  it('Docker down → SANDBOX_UNAVAILABLE (Accept stays locked) and the job folder is still removed', async () => {
    const { sb } = fake();
    sb.ensureRunning.mockRejectedValue(new SandboxUnavailableError('Docker is not running'));
    const r = await make(sb).validateProposedPatch(project(), 'main.tex', 'x');
    expect(r).toMatchObject({ status: 'SANDBOX_UNAVAILABLE', compilesCleanly: false });
    expect(sb.removeJob).toHaveBeenCalledTimes(1);
  });

  it('identical concurrent requests share one run; different text for the same file supersedes the older run', async () => {
    const { sb } = fake();
    let finish!: () => void;
    sb.runLatexmk.mockImplementationOnce((_j: JobHandle, o: { signal?: AbortSignal }) => new Promise((resolve) => {
      finish = () => resolve(res(0));
      o.signal?.addEventListener('abort', () => resolve(res(137)));
    }));
    const svc = make(sb);
    const a = svc.validateProposedPatch(project(), 'main.tex', 'V1');
    const a2 = svc.validateProposedPatch(project(), 'main.tex', 'V1');
    expect(a2).toBe(a);
    await tick();
    const b = svc.validateProposedPatch(project(), 'main.tex', 'V2');
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra).toMatchObject({ status: 'CANCELLED', compilesCleanly: false });
    expect(rb).toMatchObject({ status: 'SUCCESS', compilesCleanly: true });
    expect(sb.createJob).toHaveBeenCalledTimes(2);
    void finish;
  });

  it('different target files validate independently', async () => {
    const { sb } = fake();
    const svc = make(sb);
    const [a, b] = await Promise.all([svc.validateProposedPatch(project(), 'main.tex', 'A'), svc.validateProposedPatch(project(), 'chapters/a.tex', 'B')]);
    expect(a.status).toBe('SUCCESS');
    expect(b.status).toBe('SUCCESS');
  });

  it('cancelValidation stops running validations (CANCELLED) but not a real compile', async () => {
    const { sb } = fake();
    const stops: string[] = [];
    sb.runLatexmk.mockImplementation((j: JobHandle, o: { signal?: AbortSignal }) => new Promise((resolve) => {
      o.signal?.addEventListener('abort', () => (stops.push(j.jobId), resolve(res(137))));
    }));
    const svc = make(sb, { maxConcurrent: 3 });
    const real = svc.compile(project());
    const shadow = svc.validateProposedPatch(project(), 'main.tex', 'X');
    await new Promise((r) => setTimeout(r, 20));
    await svc.cancelValidation('p1');
    expect((await shadow).status).toBe('CANCELLED');
    expect(stops).toHaveLength(1);
    await svc.cancel('p1');
    expect((await real).status).toBe('CANCELLED');
    expect(stops).toHaveLength(2);
  });

  it('a user compile and a shadow run in parallel; cancelling the user compile leaves the shadow running', async () => {
    const { sb } = fake();
    const aborts: Record<string, () => void> = {};
    const finishes: Record<string, () => void> = {};
    sb.runLatexmk.mockImplementation((j: JobHandle, o: { signal?: AbortSignal }) => new Promise((resolve) => {
      finishes[j.jobId] = () => resolve(res(0));
      aborts[j.jobId] = () => resolve(res(137));
      o.signal?.addEventListener('abort', () => resolve(res(137)));
    }));
    const svc = make(sb);
    const real = svc.compile(project());
    const shadow = svc.validateProposedPatch(project(), 'main.tex', 'X');
    await new Promise((r) => setTimeout(r, 20));
    expect(svc.load.active).toBe(2);
    await svc.cancel('p1');
    expect((await real).status).toBe('CANCELLED');
    const shadowJobId = Object.keys(finishes).find((id) => sb.killJob.mock.calls.every((c) => c[0].jobId !== id))!;
    finishes[shadowJobId]();
    expect(await shadow).toMatchObject({ status: 'SUCCESS', compilesCleanly: true });
  });
});

describe('Step 3: slots, queue and debounce', () => {
  it('5 simultaneous compiles (different projects) with 2 slots: at most 2 run, all 5 finish, each in its own job', async () => {
    const { sb, jobs } = fake();
    let running = 0;
    let peak = 0;
    sb.runLatexmk.mockImplementation(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      return res(0);
    });
    const svc = make(sb, { maxConcurrent: 2 });
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => svc.compile({ id: `p${i}`, rootDir: proj })));
    expect(results.map((r) => r.status)).toEqual(Array(5).fill('SUCCESS'));
    expect(peak).toBe(2);
    expect(new Set(jobs.map((j) => j.jobId)).size).toBe(5);
    expect(svc.load).toEqual({ active: 0, waiting: 0 });
  });

  it('a compile waiting for a slot can be cancelled and never starts', async () => {
    const { sb } = fake();
    let finish!: () => void;
    sb.runLatexmk.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(res(0)))));
    const svc = make(sb, { maxConcurrent: 1 });
    const a = svc.compile({ id: 'a', rootDir: proj });
    await new Promise((r) => setTimeout(r, 10));
    const b = svc.compile({ id: 'b', rootDir: proj });
    await new Promise((r) => setTimeout(r, 10));
    expect(svc.load).toEqual({ active: 1, waiting: 1 });
    await svc.cancel('b');
    expect((await b).status).toBe('CANCELLED');
    finish();
    expect((await a).status).toBe('SUCCESS');
    expect(sb.createJob).toHaveBeenCalledTimes(1); // b never got a snapshot
  });

  it('a full waiting line refuses with SANDBOX_UNAVAILABLE and a clear message instead of piling up', async () => {
    const { sb } = fake();
    let finish!: () => void;
    sb.runLatexmk.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(res(0)))));
    const svc = make(sb, { maxConcurrent: 1, maxQueue: 1 });
    const a = svc.compile({ id: 'a', rootDir: proj });
    await new Promise((r) => setTimeout(r, 10));
    const b = svc.compile({ id: 'b', rootDir: proj });
    await new Promise((r) => setTimeout(r, 10));
    const c = await svc.compile({ id: 'c', rootDir: proj });
    expect(c.status).toBe('SANDBOX_UNAVAILABLE');
    expect(c.log[0].message).toMatch(/Too many builds/);
    finish();
    expect((await a).status).toBe('SUCCESS');
    expect((await b).status).toBe('SUCCESS');
  });

  it('the user compile is not starved by shadow runs (one slot is always left for it)', async () => {
    const { sb } = fake();
    const holds: Array<() => void> = [];
    sb.runLatexmk.mockImplementation((j: JobHandle) => new Promise((resolve) => holds.push(() => resolve(res(0)))));
    const svc = make(sb, { maxConcurrent: 2 });
    const s1 = svc.validateProposedPatch(project(), 'main.tex', '1');
    const s2 = svc.validateProposedPatch(project(), 'chapters/a.tex', '2');
    const real = svc.compile({ id: 'other', rootDir: proj });
    await new Promise((r) => setTimeout(r, 20));
    expect(sb.runLatexmk).toHaveBeenCalledTimes(2); // shadow 1 + the user compile; shadow 2 waits
    holds.splice(0).forEach((f) => f());
    await new Promise((r) => setTimeout(r, 20));
    holds.splice(0).forEach((f) => f());
    expect((await real).status).toBe('SUCCESS');
    expect((await s1).status).toBe('SUCCESS');
    expect((await s2).status).toBe('SUCCESS');
  });

  it('debounce: a burst of compile requests runs only the newest; the others are CANCELLED without a snapshot', async () => {
    const { sb } = fake();
    const svc = make(sb, { debounceMs: 80 });
    const first = svc.compile(project()); // leading edge: starts at once
    const r2 = svc.compile(project());
    const r3 = svc.compile(project());
    const r4 = svc.compile(project());
    const out = await Promise.all([first, r2, r3, r4]);
    // the first starts at once (its fake build ends inside the window); r2 and r3 are replaced; only the newest runs
    expect(out.map((r) => r.status)).toEqual(['SUCCESS', 'CANCELLED', 'CANCELLED', 'SUCCESS']);
    expect(sb.createJob).toHaveBeenCalledTimes(2); // r2 and r3 never got a snapshot
  });

  it('debounce never delays the first request after a quiet period', async () => {
    const { sb } = fake();
    const svc = make(sb, { debounceMs: 5_000 });
    const t = Date.now();
    expect((await svc.compile(project())).status).toBe('SUCCESS');
    expect(Date.now() - t).toBeLessThan(1_000);
  });

  it('cancel() drops a request that is still waiting in the debounce window', async () => {
    const { sb } = fake();
    const svc = make(sb, { debounceMs: 200 });
    const a = svc.compile(project());
    const b = svc.compile(project()); // waits for the window
    await svc.cancel('p1');
    expect((await b).status).toBe('CANCELLED');
    expect((await a).status).toBe('CANCELLED');
  });

  it('debounce is per project: another project is not delayed', async () => {
    const { sb } = fake();
    const svc = make(sb, { debounceMs: 5_000 });
    await svc.compile({ id: 'x', rootDir: proj });
    const t = Date.now();
    await svc.compile({ id: 'y', rootDir: proj });
    expect(Date.now() - t).toBeLessThan(1_000);
  });
});
