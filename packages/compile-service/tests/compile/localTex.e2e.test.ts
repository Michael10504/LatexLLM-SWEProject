import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DockerCompileService, SandboxPort } from '../../src/compile/DockerCompileService';
import type { DockerResult } from '../../src/sandbox/runDocker';
import type { JobHandle } from '../../src/sandbox/SandboxRunner';
import { resolveInside } from '../../src/sandbox/paths';
import { snapshotProject } from '../../src/sandbox/snapshot';

/**
 * End-to-end check WITHOUT Docker: the real DockerCompileService + the real snapshot code + the real latexmk,
 * with a stand-in "sandbox" that runs latexmk on the host (same flags as the container) instead of `docker exec`.
 * It proves the compile / first-error / shadow-validation logic on real TeX output. The container limits themselves
 * are covered by the real-Docker tests (npm run test:docker). Skipped when latexmk is not installed.
 */
const hasTex = spawnSync('latexmk', ['-v']).status === 0 && spawnSync('pdflatex', ['--version']).status === 0;
const d = hasTex ? describe : describe.skip;
// Each test runs up to three real latexmk builds (about 2 s each with MiKTeX), well over
// Jest's 5 s default. A timeout mid-build also left latexmk holding the temp folder (EPERM).
jest.setTimeout(60_000);

const GOOD = '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n';
const BAD = '\\documentclass{article}\n\\begin{document}\nline three\nline four\n\\badcommand\nline six\n\\end{document}\n';

function localSandbox(root: string) {
  const children = new Map<string, ReturnType<typeof spawn>>();
  const sb = {
    createJob: (projectId: string, dir: string, jobId: string): JobHandle => {
      const hostDir = path.join(root, 'jobs', jobId);
      snapshotProject(dir, hostDir);
      return { projectId, jobId, hostDir, workDir: hostDir, buildDir: path.join(root, 'build', jobId) };
    },
    ensureRunning: async () => 'local',
    prepareBuildDirs: async (j: JobHandle): Promise<DockerResult> => {
      fs.mkdirSync(j.buildDir, { recursive: true });
      return { code: 0, stdout: Buffer.alloc(0), stderr: '' };
    },
    runLatexmk: (j: JobHandle) =>
      new Promise<DockerResult>((resolve) => {
        const c = spawn('latexmk', ['-pdf', '-interaction=nonstopmode', '-file-line-error', '-no-shell-escape', `-outdir=${j.buildDir}`, 'main.tex'], { cwd: j.hostDir });
        children.set(j.jobId, c);
        const err: Buffer[] = [];
        c.stderr.on('data', (b) => err.push(b));
        c.on('close', (code) => resolve({ code: code ?? 137, stdout: Buffer.alloc(0), stderr: Buffer.concat(err).toString() }));
      }),
    readLog: async (j: JobHandle) => (fs.existsSync(path.join(j.buildDir, 'main.log')) ? fs.readFileSync(path.join(j.buildDir, 'main.log')) : null),
    readPdf: async (j: JobHandle) => (fs.existsSync(path.join(j.buildDir, 'main.pdf')) ? fs.readFileSync(path.join(j.buildDir, 'main.pdf')) : null),
    readSource: (j: JobHandle, rel: string) => {
      const abs = resolveInside(j.hostDir, rel);
      return abs && fs.existsSync(abs) ? fs.readFileSync(abs) : null;
    },
    killJob: async (j: JobHandle) => (children.get(j.jobId)?.kill('SIGKILL'), 'killed' as const),
    removeJob: async (j: JobHandle) => {
      fs.rmSync(j.hostDir, { recursive: true, force: true });
      fs.rmSync(j.buildDir, { recursive: true, force: true });
    },
  };
  return sb as unknown as SandboxPort;
}

d('local-TeX end to end (no Docker)', () => {
  let tmp: string;
  let proj: string;
  let svc: DockerCompileService;
  const project = () => ({ id: 'e2e', rootDir: proj });
  const write = (f: string, s: string) => {
    fs.mkdirSync(path.dirname(path.join(proj, f)), { recursive: true });
    fs.writeFileSync(path.join(proj, f), s);
  };

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ltx-e2e-'));
    proj = path.join(tmp, 'proj');
    write('main.tex', GOOD);
    svc = new DockerCompileService({ cacheDir: path.join(tmp, 'cache'), sandbox: localSandbox(tmp), debounceMs: 0, logger: { warn: jest.fn() } });
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('real compile: SUCCESS with a PDF, no job folder left behind', async () => {
    const r = await svc.compile(project());
    expect(r.status).toBe('SUCCESS');
    expect(fs.readFileSync(r.pdfPath!).subarray(0, 5).toString()).toBe('%PDF-');
    expect(fs.readdirSync(path.join(tmp, 'jobs'))).toEqual([]);
  });

  it('real error: getFirstError gives main.tex:5 with the lines around it, taken from the compiled snapshot', async () => {
    write('main.tex', BAD);
    const r = await svc.compile(project());
    expect(r.status).toBe('FAILED');
    const e = svc.getFirstError('e2e')!;
    expect(e).toMatchObject({ file: 'main.tex', line: 5, message: 'Undefined control sequence.', stale: false });
    expect(e.contextStartLine).toBe(1);
    expect(e.contextLines[e.errorLineIndex]).toBe('\\badcommand');
    expect(e.contextLines).toHaveLength(7); // the whole 7-line file (error on line 5, ±5 clamped)
    write('main.tex', BAD + '% edited after the build');
    expect(svc.getFirstError('e2e')!.stale).toBe(true);
  });

  it('validateProposedPatch: a good patch is clean, a bad patch is not, and the project and last good PDF never change', async () => {
    const first = await svc.compile(project());
    const lastGood = fs.readFileSync(first.pdfPath!);
    const logBefore = svc.getLatestLog(project());

    const good = await svc.validateProposedPatch(project(), 'main.tex', GOOD.replace('Hello', 'Hello, patched'));
    expect(good).toMatchObject({ status: 'SUCCESS', compilesCleanly: true, errors: [], newErrors: [] });

    const bad = await svc.validateProposedPatch(project(), 'main.tex', BAD);
    expect(bad.status).toBe('FAILED');
    expect(bad.compilesCleanly).toBe(false);
    expect(bad.errors[0]).toMatchObject({ file: 'main.tex', line: 5, message: 'Undefined control sequence.' });
    expect(bad.newErrors).toHaveLength(1);

    expect(fs.readFileSync(path.join(proj, 'main.tex'), 'utf8')).toBe(GOOD);
    expect(fs.readFileSync(svc.lastGoodPath('e2e'))).toEqual(lastGood);
    expect(svc.getLatestLog(project())).toBe(logBefore);
    expect(svc.getFirstError('e2e')).toBeNull();
    expect(fs.readdirSync(path.join(tmp, 'jobs'))).toEqual([]);
  });

  it('validateProposedPatch on a second file of a multi-file project', async () => {
    write('main.tex', '\\documentclass{article}\n\\begin{document}\n\\input{chapters/a}\n\\end{document}\n');
    write('chapters/a.tex', 'Chapter A\n');
    expect((await svc.compile(project())).status).toBe('SUCCESS');
    const bad = await svc.validateProposedPatch(project(), 'chapters/a.tex', 'Chapter A\n\\badcommand\n');
    expect(bad.compilesCleanly).toBe(false);
    expect(bad.errors[0]).toMatchObject({ file: 'chapters/a.tex', line: 2 });
    const good = await svc.validateProposedPatch(project(), 'chapters/a.tex', 'Chapter A fixed\n');
    expect(good.compilesCleanly).toBe(true);
    expect(fs.readFileSync(path.join(proj, 'chapters/a.tex'), 'utf8')).toBe('Chapter A\n');
  });

  it('a patch that FIXES the real error: no new errors, compiles cleanly', async () => {
    write('main.tex', BAD);
    await svc.compile(project());
    const fixed = await svc.validateProposedPatch(project(), 'main.tex', BAD.replace('\\badcommand\n', ''));
    expect(fixed).toMatchObject({ status: 'SUCCESS', compilesCleanly: true, newErrors: [] });
  });

  it('a patch that keeps the old error and adds none: not clean, newErrors empty', async () => {
    write('main.tex', BAD);
    await svc.compile(project());
    const same = await svc.validateProposedPatch(project(), 'main.tex', BAD.replace('line six', 'line 6 changed'));
    expect(same.compilesCleanly).toBe(false);
    expect(same.newErrors).toEqual([]);
  });

  it('a patch that adds a second error of the same kind reports exactly one new error', async () => {
    write('main.tex', BAD);
    await svc.compile(project());
    const worse = await svc.validateProposedPatch(project(), 'main.tex', BAD.replace('line six', '\\anotherbad'));
    expect(worse.errors).toHaveLength(2);
    expect(worse.newErrors).toHaveLength(1);
    expect(worse.compilesCleanly).toBe(false);
  });

  it('shell escape stays off: \\write18 cannot create a file', async () => {
    const marker = path.join(tmp, 'pwned.txt');
    const evil = `\\documentclass{article}\n\\begin{document}\n\\immediate\\write18{touch ${marker.replace(/\\/g, '/')}}\n\\end{document}\n`;
    await svc.validateProposedPatch(project(), 'main.tex', evil);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('two projects build at the same time without mixing artifacts', async () => {
    const other = path.join(tmp, 'other');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'main.tex'), BAD);
    const [a, b] = await Promise.all([svc.compile(project()), svc.compile({ id: 'other', rootDir: other })]);
    expect(a.status).toBe('SUCCESS');
    expect(b.status).toBe('FAILED');
    expect(svc.getFirstError('e2e')).toBeNull();
    expect(svc.getFirstError('other')).not.toBeNull();
  });
});
