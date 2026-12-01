/**
 * Step 12: the sandbox against REAL Docker (Docker Desktop running, image ltx-sandbox:1 built).
 *   npm run test:docker
 * Each test prints nothing on success; ids map to the test table for Member 5 (IT-01 … IT-24).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DockerCompileService } from '../../src/compile/DockerCompileService';
import { checkRunningContainer } from '../../src/sandbox/inspectChecklist';
import { SandboxRunner, jobTexAlive, texAlive } from '../../src/sandbox/SandboxRunner';

const FIX = path.resolve(__dirname, '../../fixtures');
const quiet = { warn: () => {}, debug: () => {} };
const runner = new SandboxRunner(undefined, { logger: quiet });
const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'ltx-it-'));
const svc = new DockerCompileService({ cacheDir: cache, sandbox: runner, logger: quiet });
const shortSvc = new DockerCompileService({ cacheDir: cache, sandbox: runner, timeoutMs: 10_000, logger: quiet });
const ids: string[] = [];
const proj = (id: string, dir: string) => {
  const p = { id: `it-${id}`, rootDir: path.join(FIX, dir) };
  ids.push(p.id);
  return p;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const noTex = async (name: string) => !texAlive((await runner.exec(name, ['ps', '-eo', 'stat=,comm='])).stdout.toString());
const jobFoldersLeft = (projectId: string) => (fs.existsSync(runner.projectJobsDir(projectId)) ? fs.readdirSync(runner.projectJobsDir(projectId)) : []);

beforeAll(async () => {
  await runner.cleanupOrphans();
});
afterAll(async () => {
  for (const id of ids) await runner.stop(id);
  fs.rmSync(cache, { recursive: true, force: true });
});

describe('Step 12: sandbox on real Docker', () => {
  const basic = proj('basic', 'basic');

  it('IT-01 success: basic project → SUCCESS, valid PDF, no errors', async () => {
    const r = await svc.compile(basic);
    expect(r.status).toBe('SUCCESS');
    expect(fs.readFileSync(r.pdfPath!).subarray(0, 5).toString()).toBe('%PDF-');
    expect(r.log.filter((e) => e.level === 'ERROR')).toEqual([]);
  });

  it('IT-02 subfolders are mirrored into /build/<jobId> (C8)', async () => {
    // The compile service removes a job's folders when it finishes, so mirror one by hand.
    const job = runner.createJob(basic.id, basic.rootDir, 'it-mirror-1');
    job.container = await runner.ensureRunning(basic.id);
    await runner.prepareBuildDirs(job);
    expect((await runner.exec(job.container, ['test', '-d', `${job.buildDir}/chapters`])).code).toBe(0);
    await runner.removeJob(job);
  });

  it('IT-03 error: FAILED with a clickable main.tex:5', async () => {
    const r = await svc.compile(proj('error', 'error'));
    expect(r.status).toBe('FAILED');
    expect(r.log).toContainEqual({ level: 'ERROR', file: 'main.tex', line: 5, message: 'Undefined control sequence.' });
  });

  it('IT-04 failed build keeps the last good PDF (demo flow 3)', async () => {
    const r = await svc.compile({ id: basic.id, rootDir: path.join(FIX, 'error') });
    expect(r.status).toBe('FAILED');
    expect(r.pdfPath).toBe(svc.lastGoodPath(basic.id));
    await svc.compile(basic); // back to the real folder for later tests
  });

  it('IT-05 timeout: infinite loop → TIMEOUT and no TeX left running (demo flow 4)', async () => {
    const loop = proj('loop', 'infinite-loop');
    const t0 = Date.now();
    const r = await shortSvc.compile(loop);
    expect(r.status).toBe('TIMEOUT');
    expect(Date.now() - t0).toBeLessThan(60_000);
    expect(await noTex(runner.containerName(loop.id))).toBe(true);
  });

  it('IT-06 a second compile cancels the first; cancel() stops a run (demo flow 5)', async () => {
    const loop = proj('loop2', 'infinite-loop');
    const first = shortSvc.compile(loop);
    await wait(3000);
    const second = shortSvc.compile(loop);
    await wait(2000);
    await shortSvc.cancel(loop.id);
    const [a, b] = await Promise.all([first, second]);
    expect(a.status).toBe('CANCELLED');
    expect(b.status).toBe('CANCELLED');
    expect(await noTex(runner.containerName(loop.id))).toBe(true);
  });

  it('IT-07 shell escape is blocked (demo flow 6)', async () => {
    const se = proj('shell', 'shell-escape');
    const job = runner.createJob(se.id, se.rootDir, 'it-shell-1');
    job.container = await runner.ensureRunning(se.id);
    await runner.prepareBuildDirs(job);
    await runner.runLatexmk(job);
    const log = (await runner.readLog(job))?.toString('utf8') ?? '';
    expect(log).toMatch(/runsystem\(touch \/tmp\/pwned\)\.\.\.disabled/);
    expect((await runner.exec(job.container, ['test', '-e', '/tmp/pwned'])).code).not.toBe(0);
    await runner.removeJob(job);
  });

  it('IT-08 the project folder is read-only inside the sandbox (demo flow 6)', async () => {
    const job = runner.createJob(basic.id, basic.rootDir, 'it-ro-1');
    job.container = await runner.ensureRunning(basic.id);
    const r = await runner.exec(job.container, ['touch', `${job.workDir}/hack.txt`]);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toMatch(/Read-only file system/);
    expect(fs.existsSync(path.join(FIX, 'basic', 'hack.txt'))).toBe(false);
    await runner.removeJob(job);
  });

  it('IT-09 no network inside the sandbox', async () => {
    const r = await runner.exec(runner.containerName(basic.id), ['ls', '/sys/class/net']);
    expect(r.stdout.toString().trim()).toBe('lo');
  });

  it('IT-10 /build is capped at 500 MB (disk full is contained)', async () => {
    const name = runner.containerName(basic.id);
    const r = await runner.exec(name, ['sh', '-c', 'head -c 600M /dev/zero > /build/fill.bin'], { timeoutMs: 120_000 });
    expect(r.code).not.toBe(0);
    expect(r.stderr).toMatch(/No space left on device/);
    await runner.exec(name, ['rm', '-f', '/build/fill.bin']);
  });

  it('IT-11 missing main.tex → FAILED with one message (C10, C11)', async () => {
    const r = await svc.compile(proj('nomain', 'logs'));
    expect(r.status).toBe('FAILED');
    expect(r.log).toEqual([{ level: 'ERROR', message: 'main.tex not found in the project root.' }]);
  });

  it('IT-12 every sandbox limit is applied (Step 14 checklist)', async () => {
    const items = await checkRunningContainer(runner, runner.containerName(basic.id));
    expect(items.filter((i) => !i.pass)).toEqual([]);
  });

  // ---- Final sprint: per-job isolation (Step 2) and error extraction (FR-03.3) ----

  it('IT-13 two jobs of one project build side by side without sharing any artifact', async () => {
    const a = runner.createJob(basic.id, basic.rootDir, 'it-iso-a1');
    const b = runner.createJob(basic.id, basic.rootDir, 'it-iso-b1');
    a.container = b.container = await runner.ensureRunning(basic.id);
    await Promise.all([runner.prepareBuildDirs(a), runner.prepareBuildDirs(b)]);
    const [ra, rb] = await Promise.all([runner.runLatexmk(a), runner.runLatexmk(b)]);
    expect([ra.code, rb.code]).toEqual([0, 0]);
    const [pa, pb] = [await runner.readPdf(a), await runner.readPdf(b)];
    expect(pa?.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pb?.subarray(0, 5).toString()).toBe('%PDF-');
    // Different folders on the host and in the container.
    expect(a.hostDir).not.toBe(b.hostDir);
    expect((await runner.exec(a.container, ['test', '-f', `${b.buildDir}/main.pdf`])).code).toBe(0); // b's own output exists...
    expect(a.buildDir).not.toBe(b.buildDir); // ...in a different folder from a's
    await runner.removeJob(a);
    // Removing job a leaves job b's output untouched.
    expect((await runner.exec(b.container, ['test', '-f', `${b.buildDir}/main.pdf`])).code).toBe(0);
    await runner.removeJob(b);
    expect(jobFoldersLeft(basic.id).filter((n) => n.startsWith('it-iso'))).toEqual([]);
  });

  it('IT-14 killing one job leaves the other job\'s TeX running', async () => {
    const loop = proj('loop3', 'infinite-loop');
    const a = runner.createJob(loop.id, loop.rootDir, 'it-kill-a1');
    const b = runner.createJob(loop.id, loop.rootDir, 'it-kill-b1');
    a.container = b.container = await runner.ensureRunning(loop.id);
    await Promise.all([runner.prepareBuildDirs(a), runner.prepareBuildDirs(b)]);
    const acA = new AbortController();
    const acB = new AbortController();
    const runA = runner.runLatexmk(a, { signal: acA.signal });
    const runB = runner.runLatexmk(b, { signal: acB.signal });
    await wait(4000);
    expect(await runner.killJob(a)).not.toBe('restarted');
    acA.abort();
    await runA.catch(() => undefined);
    const ps = (await runner.exec(a.container, ['ps', '-eo', 'stat=,args='])).stdout.toString();
    expect(jobTexAlive(ps, a.jobId)).toBe(false);
    expect(jobTexAlive(ps, b.jobId)).toBe(true);
    await runner.killJob(b);
    acB.abort();
    await runB.catch(() => undefined);
    await runner.removeJob(a);
    await runner.removeJob(b);
  });

  it('IT-15 a finished compile leaves no job folder on the host', async () => {
    await svc.compile(basic);
    expect(jobFoldersLeft(basic.id)).toEqual([]);
  });

  it('IT-16 getFirstError returns main.tex:5 with the surrounding source lines (FR-03.3)', async () => {
    const e = proj('err2', 'error');
    await svc.compile(e);
    const ctx = svc.getFirstError(e.id);
    expect(ctx).toMatchObject({ file: 'main.tex', line: 5, message: 'Undefined control sequence.', stale: false });
    expect(ctx!.contextLines[ctx!.errorLineIndex]).toContain('badcommand');
    expect(ctx!.contextLines.length).toBeLessThanOrEqual(11);
    expect((await svc.compile(basic)).status).toBe('SUCCESS');
    expect(svc.getFirstError(basic.id)).toBeNull();
  });

});

/** Final sprint: TR-01.1 shadow validation and Step 3 queue, on real Docker. */
describe('Step 3/4: shadow validation and queue on real Docker', () => {
  const basic = proj('val', 'basic');
  const mainTex = fs.readFileSync(path.join(FIX, 'basic', 'main.tex'), 'utf8');
  const loopTex = fs.readFileSync(path.join(FIX, 'infinite-loop', 'main.tex'), 'utf8');
  const shellTex = fs.readFileSync(path.join(FIX, 'shell-escape', 'main.tex'), 'utf8');
  const disk = (p: { rootDir: string }) => fs.readFileSync(path.join(p.rootDir, 'main.tex'), 'utf8');

  it('IT-17 a good patch compiles cleanly (TR-01.1): SUCCESS, compilesCleanly, no errors', async () => {
    const r = await svc.validateProposedPatch(basic, 'main.tex', mainTex + '\n% harmless change\n');
    expect({ status: r.status, errors: r.errors }).toMatchObject({ status: 'SUCCESS', errors: [] }); // shows the reason if it ever fails
    expect(r.compilesCleanly).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.newErrors).toEqual([]);
  });

  it('IT-18 a bad patch is reported (file, line, message), never clean, and changes nothing of the project', async () => {
    await svc.compile(basic); // real build first: lastGood exists
    const lastGood = fs.readFileSync(svc.lastGoodPath(basic.id));
    const logBefore = svc.getLatestLog(basic);
    const bad = mainTex.replace('\\end{document}', '\\badcommand\n\\end{document}');
    const r = await svc.validateProposedPatch(basic, 'main.tex', bad);
    expect(r.status).toBe('FAILED');
    expect(r.compilesCleanly).toBe(false);
    expect(r.errors[0]).toMatchObject({ level: 'ERROR', file: 'main.tex', message: 'Undefined control sequence.' });
    expect(r.newErrors.length).toBe(r.errors.length);
    expect(disk(basic)).toBe(mainTex);
    expect(fs.readFileSync(svc.lastGoodPath(basic.id))).toEqual(lastGood);
    expect(svc.getLatestLog(basic)).toBe(logBefore);
    expect(svc.getFirstError(basic.id)).toBeNull();
  });

  it('IT-19 an infinite-loop patch → TIMEOUT, never clean, and no TeX left in the container', async () => {
    const p = proj('valloop', 'basic');
    const t = Date.now();
    const r = await shortSvc.validateProposedPatch(p, 'main.tex', loopTex);
    expect(r.status).toBe('TIMEOUT');
    expect(r.compilesCleanly).toBe(false);
    expect(Date.now() - t).toBeLessThan(40_000);
    await wait(500);
    expect(await noTex(runner.containerName(p.id))).toBe(true);
  });

  it('IT-20 shell escape inside a proposed patch stays blocked', async () => {
    const p = proj('valshell', 'basic');
    const r = await svc.validateProposedPatch(p, 'main.tex', shellTex);
    expect(r.status).toBe('SUCCESS'); // TeX just refuses the command
    expect((await runner.exec(runner.containerName(p.id), ['test', '-e', '/tmp/pwned'])).code).not.toBe(0);
  });

  it('IT-21 bad arguments are refused before any job is created (traversal, wrong type, 5 MB)', async () => {
    const before = jobFoldersLeft(basic.id).length;
    for (const f of ['../evil.tex', '/etc/passwd.tex', 'logo.png', '.hidden.tex']) {
      expect((await svc.validateProposedPatch(basic, f, 'x')).status).toBe('INVALID_REQUEST');
    }
    expect((await svc.validateProposedPatch(basic, 'main.tex', 'a'.repeat(5 * 1024 * 1024))).status).toBe('INVALID_REQUEST');
    expect(jobFoldersLeft(basic.id).length).toBe(before);
  });

  it('IT-22 a validation runs next to a real compile of the same project; cancelling it does not cancel the compile', async () => {
    const p = proj('valpar', 'basic');
    const real = svc.compile(p);
    const shadow = svc.validateProposedPatch(p, 'main.tex', mainTex + '\n% parallel\n');
    await wait(1500);
    await svc.cancelValidation(p.id);
    const [rr, rs] = await Promise.all([real, shadow]);
    expect(rr.status).toBe('SUCCESS');
    expect(['CANCELLED', 'SUCCESS']).toContain(rs.status); // cancelled if it was still running, else it had already finished
    expect(jobFoldersLeft(p.id)).toEqual([]);
  });

  it('IT-23 five simultaneous compile requests: never more than 2 run at once, all finish with their own PDF, no job folders left', async () => {
    const queued = new DockerCompileService({ cacheDir: cache, sandbox: runner, logger: quiet, maxConcurrent: 2, debounceMs: 0 });
    const five = Array.from({ length: 5 }, (_, i) => proj(`five${i}`, 'basic'));
    let peak = 0;
    const timer = setInterval(() => (peak = Math.max(peak, queued.load.active)), 100);
    const results = await Promise.all(five.map((p) => queued.compile(p)));
    clearInterval(timer);
    expect(results.map((r) => r.status)).toEqual(Array(5).fill('SUCCESS'));
    expect(peak).toBeLessThanOrEqual(2);
    expect(new Set(results.map((r) => r.pdfPath)).size).toBe(5);
    for (const p of five) expect(jobFoldersLeft(p.id)).toEqual([]);
  });

  it('IT-24 a burst of compile clicks (debounce 400 ms) runs only the newest build', async () => {
    const debounced = new DockerCompileService({ cacheDir: cache, sandbox: runner, logger: quiet, debounceMs: 400 });
    const p = proj('burst', 'basic');
    const burst = [debounced.compile(p), debounced.compile(p), debounced.compile(p), debounced.compile(p)];
    const out = await Promise.all(burst);
    expect(out[3].status).toBe('SUCCESS');
    expect(out.slice(0, 3).every((r) => r.status === 'CANCELLED' || r.status === 'SUCCESS')).toBe(true);
    expect(out.filter((r) => r.status === 'CANCELLED').length).toBeGreaterThanOrEqual(2);
    expect(jobFoldersLeft(p.id)).toEqual([]);
  });
});
