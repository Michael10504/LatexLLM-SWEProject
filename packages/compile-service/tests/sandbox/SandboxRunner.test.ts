import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { jobKillPattern, jobTexAlive, mirrorDirsCmd, SandboxRunner, texAlive } from '../../src/sandbox/SandboxRunner';
import { ContainerGoneError, ProjectInvalidError, SandboxUnavailableError } from '../../src/sandbox/errors';
import { normalizeForDocker, projectKey } from '../../src/sandbox/paths';
import { DEFAULT_SANDBOX_CONFIG } from '../../src/types';
import type { DockerResult } from '../../src/sandbox/runDocker';

type Responder = (args: string[]) => Partial<DockerResult> | undefined;

/** Fake docker: records every call; the first responder that returns something wins; default = exit 0. */
function fakeDocker(...responders: Responder[]) {
  const calls: string[][] = [];
  const docker = jest.fn(async (_cfg: unknown, args: string[]) => {
    calls.push(args);
    for (const r of responders) {
      const out = r(args);
      if (out) return { code: 0, stdout: Buffer.alloc(0), stderr: '', ...out };
    }
    return { code: 0, stdout: Buffer.alloc(0), stderr: '' };
  });
  return { docker, calls };
}

const quiet = { warn: jest.fn(), debug: jest.fn() };
let tmp: string;
let jobsRoot: string;
let projectDir: string;

beforeEach(() => {
  quiet.warn.mockClear();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ltx-runner-'));
  jobsRoot = path.join(tmp, 'sandbox');
  projectDir = path.join(tmp, 'project');
  fs.mkdirSync(path.join(projectDir, 'chapters'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'main.tex'), '\\documentclass{article}\n');
  fs.writeFileSync(path.join(projectDir, 'chapters', 'intro.tex'), 'Intro\n');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const cfg = () => ({ ...DEFAULT_SANDBOX_CONFIG, jobsRoot });
function runner(docker: ReturnType<typeof fakeDocker>['docker'], config = cfg()) {
  return new SandboxRunner(config, { docker, sleep: async () => {}, logger: quiet });
}
/** What `docker run -v` receives for a project: the jobs folder, as Docker wants it. */
const mountFor = (projectId: string) => {
  const dir = path.join(jobsRoot, projectKey(projectId));
  fs.mkdirSync(dir, { recursive: true });
  return normalizeForDocker(fs.realpathSync.native(dir), process.platform);
};

const isCmd = (args: string[], ...prefix: string[]) => prefix.every((p, i) => args[i] === p);
const noSuchContainer: Responder = (a) =>
  isCmd(a, 'inspect') ? { code: 1, stderr: 'Error: No such object: ltx-x' } : undefined;
const ps = (out: string): Responder => (a) => (a.includes('ps') && a.includes('stat=,args=') ? { stdout: Buffer.from(out) } : undefined);

describe('SandboxRunner.ensureRunning', () => {
  it('creates a fresh container with exactly the fixed docker run command (golden)', async () => {
    const { docker, calls } = fakeDocker(noSuchContainer);
    const r = runner(docker);
    const name = await r.ensureRunning('p1');
    const host = mountFor('p1');
    const run = calls.find((a) => a[0] === 'run')!;
    expect(run.join(' ')).toBe(
      `run -d --name ${name} --label app=ltx-sandbox --label ltx.dir=${host} --network none --cpus=2 --memory=2g ` +
        `--memory-swap=2g --pids-limit=256 --read-only --cap-drop=ALL --security-opt no-new-privileges --user 1000:1000 ` +
        `-v ${host}:/jobs:ro --tmpfs /build:rw,size=500m,mode=1777 --tmpfs /tmp:rw,size=64m,mode=1777 -w /jobs ltx-sandbox:1`,
    );
    expect(calls.map((a) => a[0])).toEqual(['version', 'image', 'inspect', 'run']);
  });

  it('never mounts the live project folder, only the jobs folder (read-only)', async () => {
    const { docker, calls } = fakeDocker(noSuchContainer);
    await runner(docker).ensureRunning('p1');
    const run = calls.find((a) => a[0] === 'run')!;
    const mounts = run.filter((_, i) => run[i - 1] === '-v');
    expect(mounts).toEqual([`${mountFor('p1')}:/jobs:ro`]);
    expect(run.join(' ')).not.toContain(projectDir);
  });

  it('reuses a running container whose label matches (warm path)', async () => {
    const { docker, calls } = fakeDocker((a) => (isCmd(a, 'inspect') ? { stdout: Buffer.from(`true|${mountFor('p1')}\n`) } : undefined));
    await runner(docker).ensureRunning('p1');
    expect(calls.some((a) => a[0] === 'run' || a[0] === 'rm')).toBe(false);
  });

  it('starts a stopped container whose label matches', async () => {
    const { docker, calls } = fakeDocker((a) => (isCmd(a, 'inspect') ? { stdout: Buffer.from(`false|${mountFor('p1')}`) } : undefined));
    await runner(docker).ensureRunning('p1');
    expect(calls.map((a) => a[0])).toEqual(['version', 'image', 'inspect', 'start']);
  });

  it('recreates a container from before per-job isolation (its label is the project folder, not the jobs folder)', async () => {
    const { docker, calls } = fakeDocker((a) => (isCmd(a, 'inspect') ? { stdout: Buffer.from('true|D:/old/project/folder') } : undefined));
    await runner(docker).ensureRunning('p1');
    expect(calls.map((a) => a[0])).toEqual(['version', 'image', 'inspect', 'rm', 'run']);
  });

  it('reports SANDBOX_UNAVAILABLE when the daemon is down', async () => {
    const { docker } = fakeDocker((a) =>
      isCmd(a, 'version') ? { code: 1, stderr: 'error during connect: open //./pipe/docker_engine: The system cannot find the file specified.' } : undefined,
    );
    await expect(runner(docker).ensureRunning('p1')).rejects.toBeInstanceOf(SandboxUnavailableError);
  });

  it('a slow first `docker version` (timeout) is retried once with a longer limit and then works', async () => {
    let versionCalls = 0;
    const { docker, calls } = fakeDocker((a) => {
      if (isCmd(a, 'inspect')) return { code: 1, stderr: 'Error: No such object: ltx-x' };
      if (isCmd(a, 'version') && ++versionCalls === 1) return { code: 137, timedOut: true };
      return undefined;
    });
    await expect(runner(docker).ensureRunning('p1')).resolves.toMatch(/^ltx-/);
    expect(calls.filter((a) => a[0] === 'version')).toHaveLength(2);
  });

  it('a daemon that never answers gives a "did not answer in time" message (not "not running")', async () => {
    const { docker, calls } = fakeDocker((a) => (isCmd(a, 'version') ? { code: 137, timedOut: true } : undefined));
    await expect(runner(docker).ensureRunning('p1')).rejects.toThrow(/did not answer in time/);
    expect(calls.filter((a) => a[0] === 'version')).toHaveLength(2); // exactly one retry
  });

  it('a daemon that answers "not running" fails at once without a retry', async () => {
    const { docker, calls } = fakeDocker((a) => (isCmd(a, 'version') ? { code: 1, stderr: 'error during connect' } : undefined));
    await expect(runner(docker).ensureRunning('p1')).rejects.toThrow(/not running/);
    expect(calls.filter((a) => a[0] === 'version')).toHaveLength(1);
  });

  it('reports SANDBOX_UNAVAILABLE when the image is missing', async () => {
    const { docker } = fakeDocker((a) => (isCmd(a, 'image') ? { code: 1, stderr: 'Error: No such image: ltx-sandbox:1' } : undefined));
    await expect(runner(docker).ensureRunning('p1')).rejects.toThrow(/image ltx-sandbox:1 is missing/);
  });

  it('shares one in-flight ensureRunning between concurrent callers', async () => {
    const { docker, calls } = fakeDocker(noSuchContainer);
    const r = runner(docker);
    const [a, b] = await Promise.all([r.ensureRunning('p1'), r.ensureRunning('p1')]);
    expect(a).toBe(b);
    expect(calls.filter((c) => c[0] === 'run')).toHaveLength(1);
  });

  it('accepts a name conflict if the container that won is ours', async () => {
    let inspected = 0;
    const { docker } = fakeDocker(
      (a) => (isCmd(a, 'inspect') ? (inspected++ === 0 ? { code: 1, stderr: 'No such object' } : { stdout: Buffer.from(`true|${mountFor('p1')}`) }) : undefined),
      (a) => (isCmd(a, 'run') ? { code: 125, stderr: 'Conflict. The container name "/ltx-p1" is already in use' } : undefined),
    );
    await expect(runner(docker).ensureRunning('p1')).resolves.toMatch(/^ltx-p1-/);
  });
});

describe('SandboxRunner.createJob (per-job snapshot)', () => {
  it('copies the project into <jobsRoot>/<projectKey>/<jobId> and returns the container-side paths', () => {
    const { docker } = fakeDocker();
    const job = runner(docker).createJob('p1', projectDir, 'j1-abc123');
    expect(job.hostDir).toBe(path.join(jobsRoot, projectKey('p1'), 'j1-abc123'));
    expect(job.workDir).toBe('/jobs/j1-abc123');
    expect(job.buildDir).toBe('/build/j1-abc123');
    expect(fs.readFileSync(path.join(job.hostDir, 'main.tex'), 'utf8')).toBe('\\documentclass{article}\n');
    expect(fs.readFileSync(path.join(job.hostDir, 'chapters', 'intro.tex'), 'utf8')).toBe('Intro\n');
  });

  it('never touches Docker', () => {
    const { docker } = fakeDocker();
    runner(docker).createJob('p1', projectDir, 'j1-abc123');
    expect(docker).not.toHaveBeenCalled();
  });

  it('checks main.tex before copying anything (C10)', () => {
    fs.rmSync(path.join(projectDir, 'main.tex'));
    const { docker } = fakeDocker();
    expect(() => runner(docker).createJob('p1', projectDir, 'j1-abc123')).toThrow(/main\.tex not found/);
    expect(fs.existsSync(path.join(jobsRoot, projectKey('p1'), 'j1-abc123'))).toBe(false);
  });

  it('removes the half-copied job folder when the project is too large', () => {
    const { docker } = fakeDocker();
    const r = runner(docker, { ...cfg(), maxProjectFiles: 1 });
    expect(() => r.createJob('p1', projectDir, 'j1-abc123')).toThrow(ProjectInvalidError);
    expect(fs.existsSync(path.join(jobsRoot, projectKey('p1'), 'j1-abc123'))).toBe(false);
    expect(r.activeJobs('p1')).toEqual([]);
  });

  it('rejects job ids that could escape the folder or break a pkill pattern', () => {
    const { docker } = fakeDocker();
    for (const bad of ['', '../x', 'a/b', 'A-1', 'a b', 'a.b', '-x']) {
      expect(() => runner(docker).createJob('p1', projectDir, bad)).toThrow(/Invalid job id/);
    }
  });

  it('refuses to reuse an existing job folder', () => {
    const { docker } = fakeDocker();
    const r = runner(docker);
    r.createJob('p1', projectDir, 'j1-abc123');
    expect(() => r.createJob('p1', projectDir, 'j1-abc123')).toThrow(/already exists/);
  });

  it('two jobs of one project get two independent folders', () => {
    const { docker } = fakeDocker();
    const r = runner(docker);
    const a = r.createJob('p1', projectDir, 'j1-aaaaaa');
    const b = r.createJob('p1', projectDir, 'j2-bbbbbb');
    fs.writeFileSync(path.join(a.hostDir, 'main.tex'), 'changed in job a');
    expect(fs.readFileSync(path.join(b.hostDir, 'main.tex'), 'utf8')).toBe('\\documentclass{article}\n');
    expect(fs.readFileSync(path.join(projectDir, 'main.tex'), 'utf8')).toBe('\\documentclass{article}\n');
    expect(r.activeJobs('p1').sort()).toEqual(['j1-aaaaaa', 'j2-bbbbbb']);
  });
});

describe('SandboxRunner exec helpers', () => {
  const jobFor = (r: SandboxRunner, id = 'j1-abc123') => {
    const job = r.createJob('p1', projectDir, id);
    job.container = 'ltx-a';
    return job;
  };

  it('runLatexmk uses the fixed command inside the job snapshot with the job output folder; -g only for benchmarks', async () => {
    const { docker, calls } = fakeDocker();
    const r = runner(docker);
    const job = jobFor(r);
    await r.runLatexmk(job);
    await r.runLatexmk(job, { benchmark: true });
    expect(calls[0].join(' ')).toBe(
      'exec -w /jobs/j1-abc123 -e max_print_line=10000 ltx-a latexmk -pdf -interaction=nonstopmode -file-line-error -no-shell-escape -outdir=/build/j1-abc123 main.tex',
    );
    expect(calls[1]).toContain('-g');
    expect(calls[0]).not.toContain('-g');
  });

  it('prepareBuildDirs creates /build/<jobId> and mirrors subfolders (C8)', async () => {
    const { docker, calls } = fakeDocker();
    const r = runner(docker);
    await r.prepareBuildDirs(jobFor(r));
    expect(calls[0].slice(0, 4)).toEqual(['exec', 'ltx-a', 'sh', '-c']);
    // String.raw: the test sees the exact characters sh receives.
    expect(calls[0][4]).toBe(String.raw`mkdir -p /build/j1-abc123 && cd /jobs/j1-abc123 && find . -type d -exec mkdir -p /build/j1-abc123/{} \;`);
  });

  it('the mirror command keeps the backslash before ; (a bare ; ends the command and find fails)', () => {
    expect(mirrorDirsCmd('j1-abc123').endsWith('{} ' + '\\' + ';')).toBe(true);
    expect(mirrorDirsCmd('j1-abc123')).not.toMatch(/\{\} ;$/);
  });

  it('prepareBuildDirs warns (but does not throw) when mirroring fails', async () => {
    const { docker } = fakeDocker(() => ({ code: 1, stderr: "find: missing argument to `-exec'" }));
    const r = runner(docker);
    await expect(r.prepareBuildDirs(jobFor(r))).resolves.toMatchObject({ code: 1 });
    expect(quiet.warn).toHaveBeenCalledWith(expect.stringContaining('mirroring subfolders into /build/j1-abc123 failed'));
  });

  it('refuses to exec for a job that has no container yet', async () => {
    const { docker } = fakeDocker();
    const r = runner(docker);
    const job = r.createJob('p1', projectDir, 'j1-abc123');
    await expect(r.runLatexmk(job)).rejects.toThrow(/no container yet/);
    expect(docker).not.toHaveBeenCalled();
  });

  it('returns non-zero exit codes raw (e.g. 12 for a TeX error)', async () => {
    const { docker } = fakeDocker(() => ({ code: 12 }));
    const r = runner(docker);
    await expect(r.runLatexmk(jobFor(r))).resolves.toMatchObject({ code: 12 });
  });

  it('throws ContainerGoneError when the container vanished', async () => {
    const { docker } = fakeDocker(() => ({ code: 1, stderr: 'Error response from daemon: No such container: ltx-a' }));
    // docker exec reports a missing container with exit 1 on some versions and 125+ on others; test the 125+ path:
    const { docker: d2 } = fakeDocker(() => ({ code: 125, stderr: 'Error response from daemon: No such container: ltx-a' }));
    await expect(runner(d2).exec('ltx-a', ['true'])).rejects.toBeInstanceOf(ContainerGoneError);
    await expect(runner(docker).exec('ltx-a', ['true'])).resolves.toMatchObject({ code: 1 });
  });

  it('maps a daemon that dies mid-session to SandboxUnavailableError', async () => {
    const { docker } = fakeDocker(() => ({ code: 1, stderr: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock' }));
    await expect(runner(docker).exec('ltx-a', ['true'])).rejects.toBeInstanceOf(SandboxUnavailableError);
  });
});

describe('SandboxRunner.copyOut / readPdf / readLog (C9)', () => {
  it('returns the PDF bytes from cat', async () => {
    const pdf = Buffer.from('%PDF-1.5\n\x00\xff binary');
    const { docker, calls } = fakeDocker(() => ({ stdout: pdf }));
    await expect(runner(docker).copyOut('ltx-a', '/build/j1-abc123/main.pdf')).resolves.toEqual(pdf);
    expect(calls[0]).toEqual(['exec', 'ltx-a', 'cat', '/build/j1-abc123/main.pdf']);
  });
  it('readPdf and readLog read from the job output folder', async () => {
    const { docker, calls } = fakeDocker((a) => ({ stdout: a.includes('/build/j1-abc123/main.pdf') ? Buffer.from('%PDF-1.5') : Buffer.from('log') }));
    const r = runner(docker);
    const job = r.createJob('p1', projectDir, 'j1-abc123');
    job.container = 'ltx-a';
    await r.readPdf(job);
    await r.readLog(job);
    expect(calls.map((a) => a.at(-1))).toEqual(['/build/j1-abc123/main.pdf', '/build/j1-abc123/main.log']);
  });
  it('returns null when the file does not exist', async () => {
    const { docker } = fakeDocker(() => ({ code: 1, stderr: 'cat: /build/main.pdf: No such file or directory' }));
    await expect(runner(docker).copyOut('ltx-a', '/build/main.pdf')).resolves.toBeNull();
  });
  it('rejects bytes that are not a PDF', async () => {
    const { docker } = fakeDocker(() => ({ stdout: Buffer.from('garbage') }));
    await expect(runner(docker).copyOut('ltx-a', '/build/main.pdf')).rejects.toThrow(/not a valid PDF/);
  });
  it('refuses paths outside /build without calling docker', async () => {
    const { docker } = fakeDocker();
    await expect(runner(docker).copyOut('ltx-a', '/build/../etc/passwd')).rejects.toBeInstanceOf(ProjectInvalidError);
    expect(docker).not.toHaveBeenCalled();
  });
});

describe('SandboxRunner.readSource', () => {
  it('reads a file from the job snapshot (the bytes that were compiled)', () => {
    const { docker } = fakeDocker();
    const r = runner(docker);
    const job = r.createJob('p1', projectDir, 'j1-abc123');
    fs.writeFileSync(path.join(projectDir, 'main.tex'), 'edited after the snapshot');
    expect(r.readSource(job, 'main.tex')?.toString()).toBe('\\documentclass{article}\n');
    expect(r.readSource(job, 'chapters/intro.tex')?.toString()).toBe('Intro\n');
  });
  it('returns null for missing files, folders and anything that escapes the snapshot', () => {
    const { docker } = fakeDocker();
    const r = runner(docker);
    const job = r.createJob('p1', projectDir, 'j1-abc123');
    expect(r.readSource(job, 'nope.tex')).toBeNull();
    expect(r.readSource(job, 'chapters')).toBeNull();
    expect(r.readSource(job, '../../../etc/passwd')).toBeNull();
    expect(r.readSource(job, '/etc/passwd')).toBeNull();
    expect(r.readSource(job, '')).toBeNull();
  });
});

describe('SandboxRunner.killJob (kills one job, never its neighbours)', () => {
  let n = 0;
  const twoJobs = (r: SandboxRunner) => {
    n++;
    const a = r.createJob(`p${n}`, projectDir, 'j1-aaaaaa');
    const b = r.createJob(`p${n}`, projectDir, 'j2-bbbbbb');
    a.container = b.container = 'ltx-a';
    return { a, b };
  };

  it('pkills with a pattern that contains only this job\'s id, then confirms with ps', async () => {
    const { docker, calls } = fakeDocker(ps('S sleep infinity\n'));
    const r = runner(docker);
    const { a } = twoJobs(r);
    await expect(r.killJob(a)).resolves.toBe('killed');
    expect(calls[0]).toEqual(['exec', 'ltx-a', 'pkill', '-KILL', '-f', jobKillPattern('j1-aaaaaa')]);
    expect(calls[0].join(' ')).not.toContain('j2-bbbbbb');
    expect(calls.some((c) => c[0] === 'restart')).toBe(false);
  });

  it('succeeds when only ANOTHER job\'s TeX is running', async () => {
    const out = 'S sleep infinity\nS latexmk -pdf -outdir=/build/j2-bbbbbb main.tex\nR pdflatex -output-directory=/build/j2-bbbbbb main.tex\n';
    const { docker, calls } = fakeDocker(ps(out));
    const r = runner(docker);
    const { a } = twoJobs(r);
    await expect(r.killJob(a)).resolves.toBe('killed');
    expect(calls.filter((c) => c.includes('stat=,args='))).toHaveLength(1); // first check already clean
  });

  it('restarts the container only when TeX survives and no other job is running (C12)', async () => {
    const out = 'S sleep infinity\nR pdflatex -output-directory=/build/j1-aaaaaa main.tex\n';
    const { docker, calls } = fakeDocker(ps(out));
    const r = runner(docker);
    const a = r.createJob('p9', projectDir, 'j1-aaaaaa');
    a.container = 'ltx-a';
    await expect(r.killJob(a)).resolves.toBe('restarted');
    expect(calls.filter((c) => c.includes('stat=,args='))).toHaveLength(5);
    expect(calls.at(-1)).toEqual(['restart', '-t', '0', 'ltx-a']);
  });

  it('does NOT restart (which would wipe the other job\'s /build) when TeX survives but another job is running', async () => {
    const out = 'R pdflatex -output-directory=/build/j1-aaaaaa main.tex\nR pdflatex -output-directory=/build/j2-bbbbbb main.tex\n';
    const { docker, calls } = fakeDocker(ps(out));
    const r = runner(docker);
    const { a } = twoJobs(r);
    await expect(r.killJob(a)).resolves.toBe('survived');
    expect(calls.some((c) => c[0] === 'restart')).toBe(false);
    expect(quiet.warn).toHaveBeenCalledWith(expect.stringContaining('not restarting'));
  });

  it('is a no-op for a job that never reached a container', async () => {
    const { docker } = fakeDocker();
    const r = runner(docker);
    const job = r.createJob('p1', projectDir, 'j1-aaaaaa');
    await expect(r.killJob(job)).resolves.toBe('none');
    expect(docker).not.toHaveBeenCalled();
  });

  it('treats pkill exit 1 (nothing matched) as fine and explains an unanswered pkill', async () => {
    const { docker } = fakeDocker((a) => (a.includes('pkill') ? { code: 1 } : undefined), ps('S sleep\n'));
    const r = runner(docker);
    const { a } = twoJobs(r);
    await expect(r.killJob(a)).resolves.toBe('none');

    const { docker: d2 } = fakeDocker((x) => (x.includes('pkill') ? { code: 137, timedOut: true } : undefined), ps('S sleep\n'));
    const r2 = runner(d2);
    const { a: a2 } = twoJobs(r2);
    await expect(r2.killJob(a2)).resolves.toBe('none');
    expect(quiet.warn).toHaveBeenCalledWith(expect.stringContaining('no answer from Docker within 30 s'));
  });
});

describe('texAlive / jobTexAlive / jobKillPattern', () => {
  it('texAlive ignores zombie TeX processes left under sleep infinity', () => {
    expect(texAlive('S sleep\nZ pdflatex\nZ latexmk\n')).toBe(false);
    expect(texAlive('S sleep\nR pdflatex\n')).toBe(true);
    expect(texAlive('Ss latexmk\n')).toBe(true);
  });
  it('jobTexAlive only counts live TeX processes of the given job', () => {
    const out = 'S sleep infinity\nZ pdflatex\nS latexmk -outdir=/build/j1-aaaaaa main.tex\nR biber --output-directory=/build/j2-bbbbbb main\n';
    expect(jobTexAlive(out, 'j1-aaaaaa')).toBe(true);
    expect(jobTexAlive(out, 'j2-bbbbbb')).toBe(true);
    expect(jobTexAlive(out, 'j3-cccccc')).toBe(false);
    expect(jobTexAlive('Z [pdflatex] <defunct>\nZ latexmk -outdir=/build/j1-aaaaaa\n', 'j1-aaaaaa')).toBe(false);
  });
  it('job ids that start with the same text do not match each other', () => {
    const out = 'S latexmk -outdir=/build/j11-aaaaaa main.tex\n';
    expect(jobTexAlive(out, 'j1-aaaaaa')).toBe(false);
    expect(jobTexAlive('S latexmk -outdir=/build/j1-aaaaaa2 main.tex\n', 'j1-aaaaaa')).toBe(false);
  });
  it('the kill pattern matches TeX only: it would not kill a cat/find of the same job', () => {
    const re = new RegExp(jobKillPattern('j1-aaaaaa'));
    expect(re.test('latexmk -pdf -outdir=/build/j1-aaaaaa main.tex')).toBe(true);
    expect(re.test('pdflatex -output-directory=/build/j1-aaaaaa main.tex')).toBe(true);
    expect(re.test('bibtex /build/j1-aaaaaa/main')).toBe(true);
    expect(re.test('cat /build/j1-aaaaaa/main.pdf')).toBe(false);
    expect(re.test('latexmk -outdir=/build/j2-bbbbbb main.tex')).toBe(false);
  });
});

describe('SandboxRunner.removeJob / sweepJobDirs / stop / cleanupOrphans', () => {
  it('removeJob deletes the host snapshot and the container output folder', async () => {
    const { docker, calls } = fakeDocker();
    const r = runner(docker);
    const job = r.createJob('p1', projectDir, 'j1-abc123');
    job.container = 'ltx-a';
    await r.removeJob(job);
    expect(fs.existsSync(job.hostDir)).toBe(false);
    expect(calls[0]).toEqual(['exec', 'ltx-a', 'rm', '-rf', '/build/j1-abc123']);
    expect(r.activeJobs('p1')).toEqual([]);
  });
  it('removeJob never throws, even when Docker is off, and still removes the host folder', async () => {
    const { docker } = fakeDocker(() => ({ code: 1, stderr: 'error during connect' }));
    const r = runner(docker);
    const job = r.createJob('p1', projectDir, 'j1-abc123');
    job.container = 'ltx-a';
    await expect(r.removeJob(job)).resolves.toBeUndefined();
    expect(fs.existsSync(job.hostDir)).toBe(false);
  });
  it('removeJob without a container only touches the host', async () => {
    const { docker } = fakeDocker();
    const r = runner(docker);
    await r.removeJob(r.createJob('p1', projectDir, 'j1-abc123'));
    expect(docker).not.toHaveBeenCalled();
  });

  it('sweepJobDirs removes old leftovers but keeps recent folders (another app instance may be using them)', () => {
    const { docker } = fakeDocker();
    const r = runner(docker);
    const old = r.createJob('p1', projectDir, 'j1-aaaaaa');
    const recent = r.createJob('p2', projectDir, 'j2-bbbbbb');
    const past = new Date(Date.now() - 60 * 60_000);
    fs.utimesSync(old.hostDir, past, past);
    expect(r.sweepJobDirs()).toBe(1);
    expect(fs.existsSync(old.hostDir)).toBe(false);
    expect(fs.existsSync(recent.hostDir)).toBe(true);
  });
  it('sweepJobDirs is a quiet no-op when the folder does not exist', () => {
    const { docker } = fakeDocker();
    expect(runner(docker).sweepJobDirs()).toBe(0);
    expect(quiet.warn).not.toHaveBeenCalled();
  });

  it('stop removes the project container and its jobs folder, and ignores "No such container"', async () => {
    const { docker, calls } = fakeDocker(() => ({ code: 1, stderr: 'Error: No such container: ltx-p1' }));
    const r = runner(docker);
    const job = r.createJob('p1', projectDir, 'j1-abc123');
    await expect(r.stop('p1')).resolves.toBeUndefined();
    expect(calls[0].slice(0, 2)).toEqual(['rm', '-f']);
    expect(fs.existsSync(path.dirname(job.hostDir))).toBe(false);
    expect(quiet.warn).not.toHaveBeenCalledWith(expect.stringContaining('No such container'));
  });
  it('removes every labelled container in one rm', async () => {
    const { docker, calls } = fakeDocker((a) => (isCmd(a, 'ps') ? { stdout: Buffer.from('abc123\ndef456\n') } : undefined));
    await expect(runner(docker).cleanupOrphans()).resolves.toBe(2);
    expect(calls[0]).toEqual(['ps', '-aq', '--filter', 'label=app=ltx-sandbox']);
    expect(calls[1]).toEqual(['rm', '-f', 'abc123', 'def456']);
  });
  it('cleanupOrphans also sweeps old job folders left by a crash, even when Docker is off', async () => {
    const { docker } = fakeDocker(() => ({ code: 1, stderr: 'error during connect' }));
    const r = runner(docker);
    const old = r.createJob('p1', projectDir, 'j1-aaaaaa');
    const past = new Date(Date.now() - 60 * 60_000);
    fs.utimesSync(old.hostDir, past, past);
    await r.cleanupOrphans();
    expect(fs.existsSync(old.hostDir)).toBe(false);
  });
  it('does nothing when there are no orphans', async () => {
    const { docker, calls } = fakeDocker();
    await expect(runner(docker).cleanupOrphans()).resolves.toBe(0);
    expect(calls).toHaveLength(1);
  });
  it('never throws when Docker is off', async () => {
    const { docker } = fakeDocker(() => ({ code: 1, stderr: 'error during connect' }));
    await expect(runner(docker).cleanupOrphans()).resolves.toBe(0);
  });
});
