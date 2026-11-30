import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DockerCompileService, SandboxPort } from '../../src/compile/DockerCompileService';
import { ContainerGoneError, ProjectInvalidError, SandboxUnavailableError } from '../../src/sandbox/errors';
import type { DockerResult } from '../../src/sandbox/runDocker';
import type { JobHandle } from '../../src/sandbox/SandboxRunner';

const PDF = Buffer.from('%PDF-1.5 good');
const ERROR_LOG = fs.readFileSync(path.join(__dirname, '../../fixtures/logs/undefined-command.log'));
const OK_LOG = Buffer.from('(./main.tex\nOutput written on /build/main.pdf (1 page, 100 bytes).\n)');
const res = (code: number, stderr = ''): DockerResult => ({ code, stdout: Buffer.alloc(0), stderr });

/** A latexmk run the test finishes by hand (or that ends when its AbortSignal fires → 137). */
function controllable() {
  let finish!: (r: DockerResult) => void;
  const run = jest.fn((_job: JobHandle, opts: { signal?: AbortSignal } = {}) =>
    new Promise<DockerResult>((resolve) => {
      finish = resolve;
      opts.signal?.addEventListener('abort', () => resolve(res(137)), { once: true });
    }),
  );
  return { run, finish: (r: DockerResult) => finish(r) };
}

function fakeSandbox(over: Partial<Record<keyof SandboxPort, jest.Mock>> = {}) {
  const order: string[] = [];
  const jobs: JobHandle[] = [];
  const track = <T>(label: string, impl: (...a: any[]) => T) => jest.fn((...a: any[]) => (order.push(label), impl(...a)));
  const sb = {
    createJob: track('create', (projectId: string, _dir: string, jobId: string): JobHandle => {
      const job: JobHandle = { projectId, jobId, hostDir: `/tmp/sandbox/${projectId}/${jobId}`, workDir: `/jobs/${jobId}`, buildDir: `/build/${jobId}` };
      jobs.push(job);
      return job;
    }),
    ensureRunning: track('ensure', async (id: string) => `ltx-${id}`),
    prepareBuildDirs: track('prep', async () => res(0)),
    runLatexmk: track('latexmk', async () => res(0)),
    readLog: track('log', async () => OK_LOG),
    readPdf: track('copy', async () => PDF),
    readSource: track('source', () => null),
    killJob: track('kill', async () => 'killed' as const),
    removeJob: track('remove', async () => undefined),
    ...over,
  };
  return { sb: sb as unknown as SandboxPort & Record<keyof SandboxPort, jest.Mock>, order, jobs };
}

let cache: string;
const project = { id: 'p1', rootDir: '/proj' };
const make = (sb: SandboxPort, timeoutMs = 60_000, extra: Partial<ConstructorParameters<typeof DockerCompileService>[0]> = {}) =>
  new DockerCompileService({ cacheDir: cache, sandbox: sb, timeoutMs, logger: { warn: jest.fn() }, debounceMs: 0, ...extra });

beforeEach(() => {
  cache = fs.mkdtempSync(path.join(os.tmpdir(), 'ltx-cache-'));
});
afterEach(() => fs.rmSync(cache, { recursive: true, force: true }));

describe('DockerCompileService status mapping', () => {
  it('SUCCESS: exit 0 → copies the PDF to lastGood.pdf in the app cache (D4)', async () => {
    const { sb, order } = fakeSandbox();
    const svc = make(sb);
    const r = await svc.compile(project);
    expect(r.status).toBe('SUCCESS');
    expect(r.pdfPath).toBe(svc.lastGoodPath('p1'));
    expect(r.pdfPath!.startsWith(cache)).toBe(true);
    expect(fs.readFileSync(r.pdfPath!)).toEqual(PDF);
    expect(order).toEqual(['create', 'ensure', 'prep', 'latexmk', 'log', 'copy', 'remove']);
    expect(svc.getLatestLog(project)).toEqual(r.log);
    expect(svc.getLastGoodPdf('p1')).toBe(r.pdfPath);
  });

  it('FAILED: non-zero exit → parsed errors, partial PDF ignored, last good PDF kept (C5)', async () => {
    const { sb } = fakeSandbox();
    const svc = make(sb);
    await svc.compile(project); // creates a lastGood.pdf
    sb.runLatexmk.mockResolvedValueOnce(res(12));
    sb.readLog.mockResolvedValueOnce(ERROR_LOG);
    sb.readPdf.mockClear();
    const r = await svc.compile(project);
    expect(r.status).toBe('FAILED');
    expect(r.log).toContainEqual({ level: 'ERROR', file: 'main.tex', line: 5, message: 'Undefined control sequence.' });
    expect(sb.readPdf).not.toHaveBeenCalled();
    expect(r.pdfPath).toBe(svc.lastGoodPath('p1')); // shown with an Outdated banner
    expect(fs.readFileSync(r.pdfPath!)).toEqual(PDF);
    expect(svc.getLatestLog(project)).toEqual(r.log);
  });

  it('FAILED with no parsable error still gets one ERROR entry', async () => {
    const { sb } = fakeSandbox({ runLatexmk: jest.fn(async () => res(2, 'Latexmk: something odd\n')) });
    const r = await make(sb).compile(project);
    expect(r.status).toBe('FAILED');
    expect(r.log[0]).toEqual({ level: 'ERROR', message: 'Compilation failed (latexmk exit code 2). Latexmk: something odd' });
    expect(r.pdfPath).toBeUndefined(); // nothing was ever built
  });

  it('FAILED: exit 0 but no PDF', async () => {
    const { sb } = fakeSandbox({ readPdf: jest.fn(async () => null) });
    const r = await make(sb).compile(project);
    expect(r.status).toBe('FAILED');
    expect(r.log[0].message).toMatch(/no PDF/);
  });

  it('FAILED "resource limit": exit 137 without timer or cancel (C6)', async () => {
    const { sb } = fakeSandbox({ runLatexmk: jest.fn(async () => res(137)) });
    const r = await make(sb).compile(project);
    expect(r.status).toBe('FAILED');
    expect(r.log[0].message).toMatch(/resource limit/);
    expect(sb.killJob).not.toHaveBeenCalled();
  });

  it('TIMEOUT: kills THIS job\'s TeX when the timer fires and keeps the log', async () => {
    const c = controllable();
    const { sb, jobs } = fakeSandbox({ runLatexmk: c.run });
    const r = await make(sb, 30).compile(project);
    expect(r.status).toBe('TIMEOUT');
    expect(sb.killJob).toHaveBeenCalledTimes(1);
    expect(sb.killJob).toHaveBeenCalledWith(jobs[0]);
    expect(r.log[0].message).toMatch(/stopped after 0 s/);
    expect(r.log).toContainEqual(expect.objectContaining({ level: 'INFO' })); // the parsed log follows
  });

  it('FAILED (C11): missing main.tex, without starting a container', async () => {
    const { sb } = fakeSandbox({
      createJob: jest.fn(() => {
        throw new ProjectInvalidError('main.tex not found in the project root.');
      }),
    });
    const r = await make(sb).compile(project);
    expect(r).toMatchObject({ status: 'FAILED', log: [{ level: 'ERROR', message: 'main.tex not found in the project root.' }] });
    expect(sb.ensureRunning).not.toHaveBeenCalled();
    expect(sb.runLatexmk).not.toHaveBeenCalled();
  });

  it('SANDBOX_UNAVAILABLE: Docker is down (and the snapshot is still removed)', async () => {
    const { sb } = fakeSandbox({
      ensureRunning: jest.fn(async () => {
        throw new SandboxUnavailableError('Docker Desktop is not running. Start it and compile again.');
      }),
    });
    const r = await make(sb).compile(project);
    expect(r.status).toBe('SANDBOX_UNAVAILABLE');
    expect(r.log).toEqual([{ level: 'ERROR', message: 'Docker Desktop is not running. Start it and compile again.' }]);
    expect(sb.removeJob).toHaveBeenCalledTimes(1);
  });

  it('retries once when the container vanished, then succeeds (each attempt has its own snapshot)', async () => {
    const { sb, jobs } = fakeSandbox();
    sb.runLatexmk.mockRejectedValueOnce(new ContainerGoneError('No such container'));
    const r = await make(sb).compile(project);
    expect(r.status).toBe('SUCCESS');
    expect(sb.ensureRunning).toHaveBeenCalledTimes(2);
    expect(sb.createJob).toHaveBeenCalledTimes(2);
    expect(sb.removeJob).toHaveBeenCalledTimes(2);
    expect(jobs).toHaveLength(2);
  });

  it('SANDBOX_UNAVAILABLE when the container vanishes twice', async () => {
    const { sb } = fakeSandbox({
      runLatexmk: jest.fn(async () => {
        throw new ContainerGoneError('No such container');
      }),
    });
    const r = await make(sb).compile(project);
    expect(r.status).toBe('SANDBOX_UNAVAILABLE');
    expect(r.log[0].message).toMatch(/keeps disappearing/);
  });

  it('FAILED "Internal error" for anything unexpected', async () => {
    const { sb } = fakeSandbox({ prepareBuildDirs: jest.fn(async () => { throw new Error('boom'); }) });
    const r = await make(sb).compile(project);
    expect(r).toMatchObject({ status: 'FAILED', log: [{ level: 'ERROR', message: 'Internal error: boom' }] });
    expect(sb.removeJob).toHaveBeenCalledTimes(1);
  });
});

describe('DockerCompileService per-job isolation', () => {
  it('every compile gets its own job id, its own snapshot, and removes it afterwards', async () => {
    const { sb, jobs } = fakeSandbox();
    const svc = make(sb);
    await svc.compile(project);
    await svc.compile(project);
    expect(jobs).toHaveLength(2);
    expect(jobs[0].jobId).not.toBe(jobs[1].jobId);
    expect(jobs[0].jobId).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    expect(sb.removeJob.mock.calls.map((c) => c[0].jobId)).toEqual(jobs.map((j) => j.jobId));
    // The sandbox always receives the project's real folder to snapshot, never a shared work folder.
    expect(sb.createJob).toHaveBeenNthCalledWith(1, 'p1', '/proj', jobs[0].jobId);
  });

  it('the job knows its container before latexmk runs (that is what cancel/timeout kill)', async () => {
    const { sb } = fakeSandbox();
    await make(sb).compile(project);
    expect(sb.runLatexmk.mock.calls[0][0]).toMatchObject({ container: 'ltx-p1' });
  });

  it('removes the snapshot after FAILED, TIMEOUT and CANCELLED too', async () => {
    const c = controllable();
    const { sb } = fakeSandbox({ runLatexmk: c.run });
    const svc = make(sb, 20);
    expect((await svc.compile(project)).status).toBe('TIMEOUT');
    expect(sb.removeJob).toHaveBeenCalledTimes(1);

    sb.runLatexmk.mockImplementation(async () => res(12));
    sb.readLog.mockResolvedValue(ERROR_LOG);
    expect((await svc.compile(project)).status).toBe('FAILED');
    expect(sb.removeJob).toHaveBeenCalledTimes(2);
  });

  it('never removes a job\'s folders before its TeX has been killed', async () => {
    const c = controllable();
    const { sb, order } = fakeSandbox({ runLatexmk: c.run });
    const svc = make(sb);
    const p = svc.compile(project);
    await new Promise((r) => setImmediate(r));
    await svc.cancel('p1');
    await p;
    expect(order.indexOf('kill')).toBeGreaterThan(-1);
    expect(order.indexOf('remove')).toBeGreaterThan(order.indexOf('kill'));
  });

  it('two projects building at once use separate jobs and never kill each other', async () => {
    const c = controllable();
    const { sb, jobs } = fakeSandbox();
    sb.runLatexmk.mockImplementationOnce(c.run);
    const svc = make(sb);
    const a = svc.compile({ id: 'a', rootDir: '/a' });
    await new Promise((r) => setImmediate(r));
    const b = await svc.compile({ id: 'b', rootDir: '/b' });
    expect(b.status).toBe('SUCCESS');
    expect(sb.killJob).not.toHaveBeenCalled();
    c.finish(res(0));
    expect((await a).status).toBe('SUCCESS');
    expect(new Set(jobs.map((j) => j.jobId)).size).toBe(2);
  });
});

describe('DockerCompileService jobs (cancel / supersede / stale results)', () => {
  it('a second compile cancels the first, kills ITS TeX, and only then starts its own latexmk', async () => {
    const first = controllable();
    const { sb, order, jobs } = fakeSandbox();
    sb.runLatexmk.mockImplementationOnce(first.run);
    const svc = make(sb);
    const p1 = svc.compile(project);
    await new Promise((r) => setImmediate(r)); // let job 1 reach latexmk
    const p2 = svc.compile(project);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe('CANCELLED');
    expect(r2.status).toBe('SUCCESS');
    const kill = order.indexOf('kill');
    expect(kill).toBeGreaterThan(-1);
    expect(order.lastIndexOf('latexmk')).toBeGreaterThan(kill); // job 2's latexmk after the kill
    expect(sb.killJob).toHaveBeenCalledTimes(1);
    expect(sb.killJob).toHaveBeenCalledWith(jobs[0]); // job 1 only
  });

  it('cancel() stops the running job; the latest log is not replaced by a cancelled run', async () => {
    const c = controllable();
    const { sb } = fakeSandbox();
    const svc = make(sb);
    await svc.compile(project);
    const before = svc.getLatestLog(project);
    sb.runLatexmk.mockImplementationOnce(c.run);
    const p = svc.compile(project);
    await new Promise((r) => setImmediate(r));
    await svc.cancel('p1');
    const r = await p;
    expect(r.status).toBe('CANCELLED');
    expect(r.pdfPath).toBe(svc.lastGoodPath('p1'));
    expect(sb.killJob).toHaveBeenCalledTimes(1);
    expect(svc.getLatestLog(project)).toBe(before);
  });

  it('cancel() with nothing running is a no-op', async () => {
    const { sb } = fakeSandbox();
    await expect(make(sb).cancel('nope')).resolves.toBeUndefined();
    expect(sb.killJob).not.toHaveBeenCalled();
  });

  it('a job superseded while still starting the container never runs latexmk', async () => {
    let release!: () => void;
    const { sb } = fakeSandbox();
    sb.ensureRunning.mockImplementationOnce(() => new Promise((r) => (release = () => r('ltx-p1'))));
    const svc = make(sb);
    const p1 = svc.compile(project);
    await new Promise((r) => setImmediate(r)); // p1 has its slot and is now waiting for the container
    const p2 = svc.compile(project);
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe('CANCELLED');
    expect(r2.status).toBe('SUCCESS');
    expect(sb.runLatexmk).toHaveBeenCalledTimes(1);
    expect(sb.removeJob).toHaveBeenCalledTimes(2); // both snapshots are cleaned up
  });

  it('drops a stale result: a job superseded while copying its PDF does not overwrite lastGood', async () => {
    let releaseCopy!: () => void;
    const { sb } = fakeSandbox();
    sb.readPdf.mockImplementationOnce(() => new Promise((r) => (releaseCopy = () => r(Buffer.from('%PDF-OLD')))));
    const svc = make(sb);
    const p1 = svc.compile(project);
    await new Promise((r) => setTimeout(r, 5)); // job 1 is now waiting in readPdf
    const p2 = svc.compile(project); // job 2 supersedes job 1
    releaseCopy();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe('CANCELLED');
    expect(r2.status).toBe('SUCCESS');
    expect(fs.readFileSync(svc.lastGoodPath('p1'))).toEqual(PDF);
  });

  it('projects are independent', async () => {
    const c = controllable();
    const { sb } = fakeSandbox();
    sb.runLatexmk.mockImplementationOnce(c.run);
    const svc = make(sb);
    const a = svc.compile({ id: 'a', rootDir: '/a' });
    await new Promise((r) => setImmediate(r));
    const b = await svc.compile({ id: 'b', rootDir: '/b' });
    expect(b.status).toBe('SUCCESS');
    c.finish(res(0));
    expect((await a).status).toBe('SUCCESS');
  });
});

describe('DockerCompileService.getFirstError (FR-03.3 / UC-13)', () => {
  // 12 lines; the undefined-command fixture reports main.tex:5
  const SOURCE = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
  // The error file really exists on disk with the same bytes, so "stale" is judged against a real file.
  let proj: string;
  const pr = () => ({ id: 'p1', rootDir: proj });
  beforeEach(() => {
    proj = fs.mkdtempSync(path.join(os.tmpdir(), 'ltx-proj-'));
    fs.writeFileSync(path.join(proj, 'main.tex'), SOURCE);
  });
  afterEach(() => fs.rmSync(proj, { recursive: true, force: true }));

  const failing = (source: Buffer | null = Buffer.from(SOURCE)) => {
    const f = fakeSandbox({ runLatexmk: jest.fn(async () => res(12)), readLog: jest.fn(async () => ERROR_LOG), readSource: jest.fn(() => source) });
    return f;
  };

  it('returns null before any build and after a successful build', async () => {
    const { sb } = fakeSandbox();
    const svc = make(sb);
    expect(svc.getFirstError('p1')).toBeNull();
    await svc.compile(pr());
    expect(svc.getFirstError('p1')).toBeNull();
  });

  it('returns file, line, message and ±5 lines read from the compiled snapshot', async () => {
    const { sb, jobs } = failing();
    const svc = make(sb);
    await svc.compile(pr());
    const e = svc.getFirstError('p1')!;
    expect(e).toMatchObject({ projectId: 'p1', file: 'main.tex', line: 5, message: 'Undefined control sequence.', stale: false });
    expect(e.contextStartLine).toBe(1); // line 5 - 5 = 0 → clamped to the top of the file
    expect(e.contextLines).toEqual(Array.from({ length: 10 }, (_, i) => `line ${i + 1}`)); // lines 1..10
    expect(e.errorLineIndex).toBe(4);
    expect(e.contextLines[e.errorLineIndex]).toBe('line 5');
    expect(e.errorCount).toBeGreaterThanOrEqual(1);
    expect(sb.readSource).toHaveBeenCalledWith(jobs[0], 'main.tex');
  });

  it('is read before the snapshot is removed', async () => {
    const { sb } = failing();
    await make(sb).compile(pr());
    expect(sb.readSource).toHaveBeenCalled();
    expect(sb.readSource.mock.invocationCallOrder[0]).toBeLessThan(sb.removeJob.mock.invocationCallOrder[0]);
  });

  it('is replaced by the next finished build (success clears it, a new failure replaces it)', async () => {
    const { sb } = failing();
    const svc = make(sb);
    await svc.compile(pr());
    expect(svc.getFirstError('p1')).not.toBeNull();
    sb.runLatexmk.mockResolvedValueOnce(res(0));
    sb.readLog.mockResolvedValueOnce(OK_LOG);
    await svc.compile(pr());
    expect(svc.getFirstError('p1')).toBeNull();
  });

  it('a CANCELLED build does not change it', async () => {
    const { sb } = failing();
    const svc = make(sb);
    await svc.compile(pr());
    const before = svc.getFirstError('p1');
    const c = controllable();
    sb.runLatexmk.mockImplementationOnce(c.run);
    const p = svc.compile(pr());
    await new Promise((r) => setImmediate(r));
    await svc.cancel('p1');
    await p;
    expect(svc.getFirstError('p1')).toEqual(before);
  });

  it('SANDBOX_UNAVAILABLE is not a LaTeX error: null', async () => {
    const { sb } = failing();
    const svc = make(sb);
    await svc.compile(pr());
    sb.ensureRunning.mockRejectedValueOnce(new SandboxUnavailableError('Docker Desktop is not running.'));
    await svc.compile(pr());
    expect(svc.getFirstError('p1')).toBeNull();
  });

  it('an error without a source file (not available) still returns file/line/message with empty context', async () => {
    const { sb } = failing(null);
    const svc = make(sb);
    await svc.compile(pr());
    expect(svc.getFirstError('p1')).toMatchObject({ file: 'main.tex', line: 5, contextLines: [], contextStartLine: 0, errorLineIndex: -1, stale: false });
  });

  it('returns a copy: changing it does not change the stored error', async () => {
    const { sb } = failing();
    const svc = make(sb);
    await svc.compile(pr());
    svc.getFirstError('p1')!.contextLines.push('tampered');
    expect(svc.getFirstError('p1')!.contextLines).not.toContain('tampered');
  });

  it('getLatestErrors is an alias', async () => {
    const { sb } = failing();
    const svc = make(sb);
    await svc.compile(pr());
    expect(svc.getLatestErrors('p1')).toEqual(svc.getFirstError('p1'));
  });

  describe('stale detection', () => {
    const compiled = async () => {
      const { sb } = failing();
      const svc = make(sb);
      await svc.compile(pr());
      return svc;
    };

    it('not stale while the file is unchanged', async () => {
      expect((await compiled()).getFirstError('p1')!.stale).toBe(false);
    });
    it('stale once the error file is edited', async () => {
      const svc = await compiled();
      fs.writeFileSync(path.join(proj, 'main.tex'), SOURCE + 'one more line\n');
      expect(svc.getFirstError('p1')!.stale).toBe(true);
    });
    it('stale when the error file is deleted', async () => {
      const svc = await compiled();
      fs.rmSync(path.join(proj, 'main.tex'));
      expect(svc.getFirstError('p1')!.stale).toBe(true);
    });
    it('an edit of a different file does not make it stale', async () => {
      const svc = await compiled();
      fs.writeFileSync(path.join(proj, 'other.tex'), 'x');
      expect(svc.getFirstError('p1')!.stale).toBe(false);
    });
  });

  it('TIMEOUT: returns the located error from the log, not our own "stopped after N s" message', async () => {
    const c = controllable();
    const { sb } = fakeSandbox({ runLatexmk: c.run, readLog: jest.fn(async () => ERROR_LOG), readSource: jest.fn(() => Buffer.from(SOURCE)) });
    const svc = make(sb, 20);
    const r = await svc.compile(pr());
    expect(r.status).toBe('TIMEOUT');
    expect(r.log[0].file).toBeUndefined(); // our own message comes first in the log
    expect(svc.getFirstError('p1')).toMatchObject({ file: 'main.tex', line: 5, message: 'Undefined control sequence.' });
  });
});
