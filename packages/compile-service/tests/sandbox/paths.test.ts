import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { assertBuildPath, assertJobId, containerName, newJobId, normalizeForDocker, projectKey, resolveInside, resolveProjectDir, resolveProjectRoot } from '../../src/sandbox/paths';
import { ProjectInvalidError } from '../../src/sandbox/errors';

describe('normalizeForDocker', () => {
  it('converts Windows backslashes and keeps the drive letter and spaces', () => {
    expect(normalizeForDocker('D:\\LatexLLM SWE\\proj', 'win32')).toBe('D:/LatexLLM SWE/proj');
  });
  it('strips a trailing separator but keeps a bare drive root', () => {
    expect(normalizeForDocker('D:\\proj\\', 'win32')).toBe('D:/proj');
    expect(normalizeForDocker('D:\\', 'win32')).toBe('D:/');
  });
  it('rejects UNC and WSL paths', () => {
    expect(() => normalizeForDocker('\\\\wsl$\\Ubuntu\\home', 'win32')).toThrow(ProjectInvalidError);
    expect(() => normalizeForDocker('\\\\server\\share', 'win32')).toThrow(ProjectInvalidError);
  });
  it('rejects relative paths and extra colons', () => {
    expect(() => normalizeForDocker('proj', 'win32')).toThrow(ProjectInvalidError);
    expect(() => normalizeForDocker('D:\\a:b', 'win32')).toThrow(ProjectInvalidError);
    expect(() => normalizeForDocker('/a:b', 'linux')).toThrow(ProjectInvalidError);
  });
  it('leaves POSIX paths alone', () => {
    expect(normalizeForDocker('/home/s/proj/', 'linux')).toBe('/home/s/proj');
  });
});

describe('containerName', () => {
  it('is stable, lowercase and docker-safe', () => {
    const a = containerName('My Proj!');
    expect(a).toBe(containerName('My Proj!'));
    expect(a).toMatch(/^ltx-[a-z0-9_.-]+-[0-9a-f]{8}$/);
  });
  it('does not collide when sanitizing maps two ids to the same text', () => {
    expect(containerName('My Proj!')).not.toBe(containerName('my-proj-'));
  });
  it('caps the readable part', () => {
    expect(containerName('x'.repeat(200)).length).toBeLessThanOrEqual(4 + 40 + 1 + 8);
  });
});

describe('resolveProjectDir (C10)', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ltx-'));
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // Real filesystem paths, so use the real OS rules (Windows: D:\\x → D:/x).
  const expected = (dir: string) => normalizeForDocker(fs.realpathSync.native(dir), process.platform);

  it('throws when main.tex is missing', () => {
    expect(() => resolveProjectDir(tmp)).toThrow(/main\.tex not found/);
  });
  it('throws when the folder does not exist', () => {
    expect(() => resolveProjectDir(path.join(tmp, 'nope'))).toThrow(/not found/);
  });
  it('returns the docker-ready path when main.tex exists', () => {
    fs.writeFileSync(path.join(tmp, 'main.tex'), '\\documentclass{article}');
    const out = resolveProjectDir(tmp);
    expect(out).toBe(expected(tmp));
    expect(out).not.toContain('\\');
  });
  it('works on the real basic fixture', () => {
    const dir = path.join(__dirname, '../../fixtures/basic');
    expect(resolveProjectDir(dir)).toBe(expected(dir));
  });
});

describe('assertBuildPath', () => {
  it('allows files under /build', () => {
    expect(() => assertBuildPath('/build/main.pdf')).not.toThrow();
    expect(() => assertBuildPath('/build/chapters/intro.aux')).not.toThrow();
  });
  it('blocks traversal and other folders', () => {
    expect(() => assertBuildPath('/build/../etc/passwd')).toThrow(ProjectInvalidError);
    expect(() => assertBuildPath('/work/main.tex')).toThrow(ProjectInvalidError);
    expect(() => assertBuildPath('/build/a;rm -rf /')).toThrow(ProjectInvalidError);
  });
});

describe('per-job path helpers', () => {
  it('projectKey is a safe folder name and differs for ids that sanitize alike', () => {
    expect(projectKey('3f2a-uuid')).toMatch(/^3f2a-uuid-[0-9a-f]{8}$/);
    expect(projectKey('My Project/../x')).toMatch(/^[a-z0-9_.-]+-[0-9a-f]{8}$/);
    expect(projectKey('My Project/../x')).not.toContain('/');
    expect(projectKey('a b')).not.toBe(projectKey('a-b'));
    expect(projectKey('a b')).toBe(projectKey('a b'));
  });
  it('projectKey never starts with a dot or dash and rejects an empty id', () => {
    expect(projectKey('..')).toMatch(/^p-[0-9a-f]{8}$/);
    expect(projectKey('-rf')).toMatch(/^rf-[0-9a-f]{8}$/);
    expect(() => projectKey('')).toThrow(ProjectInvalidError);
  });
  it('newJobId is [a-z0-9-], unique, and passes assertJobId', () => {
    const ids = new Set(Array.from({ length: 200 }, (_, i) => newJobId(i)));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id).toMatch(/^\d+-[0-9a-f]{6}$/);
      expect(() => assertJobId(id)).not.toThrow();
    }
  });
  it('assertJobId rejects anything that could escape a folder or a pkill pattern', () => {
    for (const bad of ['', '..', '../a', 'a/b', 'a\\b', 'A', 'a b', 'a.b', 'a;b', '$(x)', '-a', 'a'.repeat(65)]) {
      expect(() => assertJobId(bad)).toThrow(ProjectInvalidError);
    }
  });
  it('resolveInside allows files under the root and refuses everything that escapes it', () => {
    const root = path.resolve('/tmp/root');
    expect(resolveInside(root, 'main.tex')).toBe(path.join(root, 'main.tex'));
    expect(resolveInside(root, 'a/b/c.tex')).toBe(path.join(root, 'a/b/c.tex'));
    expect(resolveInside(root, 'a/../b.tex')).toBe(path.join(root, 'b.tex'));
    for (const bad of ['', '.', '..', '../x', 'a/../../x', '/etc/passwd', 'x\0y']) expect(resolveInside(root, bad)).toBeNull();
  });
  it('resolveProjectRoot returns the real native path, and checks main.tex first (C10)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ltx-root-'));
    try {
      expect(() => resolveProjectRoot(dir)).toThrow(/main\.tex not found/);
      fs.writeFileSync(path.join(dir, 'main.tex'), 'x');
      expect(resolveProjectRoot(dir)).toBe(fs.realpathSync.native(dir));
      expect(() => resolveProjectRoot(path.join(dir, 'missing'))).toThrow(/not found/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
