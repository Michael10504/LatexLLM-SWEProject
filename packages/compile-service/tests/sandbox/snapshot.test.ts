import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ProjectInvalidError } from '../../src/sandbox/errors';
import { snapshotProject } from '../../src/sandbox/snapshot';

let tmp: string;
let src: string;
let dest: string;
const write = (rel: string, data: string | Buffer = 'x') => {
  const p = path.join(src, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};
const listing = (root: string): string[] => {
  const out: string[] = [];
  const walk = (d: string) =>
    fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : out.push(path.relative(root, path.join(d, e.name)).split(path.sep).join('/'))));
  walk(root);
  return out.sort();
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ltx-snap-'));
  src = path.join(tmp, 'src');
  dest = path.join(tmp, 'dest');
  fs.mkdirSync(src);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('snapshotProject', () => {
  it('copies files and subfolders (including binary files) byte for byte', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 1]);
    write('main.tex', 'hello');
    write('chapters/intro.tex', 'intro');
    write('figures/plot.png', png);
    write('empty-dir/.keep-not-copied', '');
    const r = snapshotProject(src, dest);
    expect(listing(dest)).toEqual(['chapters/intro.tex', 'figures/plot.png', 'main.tex']);
    expect(fs.readFileSync(path.join(dest, 'figures/plot.png'))).toEqual(png);
    expect(r).toEqual({ files: 3, bytes: 5 + 5 + png.length });
    expect(fs.existsSync(path.join(dest, 'empty-dir'))).toBe(true); // folders are mirrored too
  });

  it('the copy is independent: editing the original afterwards does not change the snapshot (and vice versa)', () => {
    write('main.tex', 'v1');
    snapshotProject(src, dest);
    fs.writeFileSync(path.join(src, 'main.tex'), 'v2 (edited while the build runs)');
    expect(fs.readFileSync(path.join(dest, 'main.tex'), 'utf8')).toBe('v1');
    fs.writeFileSync(path.join(dest, 'main.tex'), 'changed in job');
    expect(fs.readFileSync(path.join(src, 'main.tex'), 'utf8')).toBe('v2 (edited while the build runs)');
  });

  it('is not a hard link', () => {
    write('main.tex', 'v1');
    snapshotProject(src, dest);
    expect(fs.statSync(path.join(dest, 'main.tex')).ino).not.toBe(fs.statSync(path.join(src, 'main.tex')).ino);
  });

  it('skips hidden entries and latexmkrc (latexmk would run them as Perl code)', () => {
    write('main.tex');
    write('.latexmkrc', 'system("touch /tmp/x");');
    write('latexmkrc', 'system("touch /tmp/x");');
    write('LatexmkRC', 'x');
    write('.recovery/main.tex', 'crash copy');
    write('.git/config', 'x');
    write('sub/.hidden.tex', 'x');
    snapshotProject(src, dest);
    expect(listing(dest)).toEqual(['main.tex']);
  });

  it('skips the editor folders that WS1/WS2 keep inside <projectDir> (.recovery, .versions, .sync) and leaves them untouched', () => {
    write('main.tex', 'doc');
    write('.recovery/manifest.json', '{}');
    write('.recovery/abc.bak', 'crash copy');
    write('.versions/index.json', '[]');
    write('.versions/v1.tex', 'old version with \\undefinedcommand');
    write('.sync/state.json', '{}');
    const r = snapshotProject(src, dest);
    expect(listing(dest)).toEqual(['main.tex']);
    expect(r).toEqual({ files: 1, bytes: 3 });
    // The snapshot only reads the project folder: the editor's own folders are still there, unchanged.
    expect(fs.readFileSync(path.join(src, '.versions/v1.tex'), 'utf8')).toBe('old version with \\undefinedcommand');
    expect(fs.readFileSync(path.join(src, '.recovery/abc.bak'), 'utf8')).toBe('crash copy');
    expect(fs.existsSync(path.join(src, '.sync/state.json'))).toBe(true);
  });

  it('skips symlinks, so a link in the project can never pull a host file into the sandbox', () => {
    write('main.tex');
    fs.writeFileSync(path.join(tmp, 'secret.txt'), 'host secret');
    try {
      fs.symlinkSync(path.join(tmp, 'secret.txt'), path.join(src, 'link.tex'));
      fs.symlinkSync(tmp, path.join(src, 'linkdir'));
    } catch {
      return; // symlinks not permitted on this OS/account: nothing to test
    }
    snapshotProject(src, dest);
    expect(listing(dest)).toEqual(['main.tex']);
  });

  it('gives files mode 644 and folders 755 so the container user can read them (POSIX)', () => {
    if (process.platform === 'win32') return;
    write('main.tex');
    write('sub/a.tex');
    fs.chmodSync(path.join(src, 'main.tex'), 0o600);
    fs.chmodSync(path.join(src, 'sub'), 0o700);
    snapshotProject(src, dest);
    expect(fs.statSync(path.join(dest, 'main.tex')).mode & 0o777).toBe(0o644);
    expect(fs.statSync(path.join(dest, 'sub')).mode & 0o777).toBe(0o755);
    expect(fs.statSync(dest).mode & 0o777).toBe(0o755);
  });

  it('refuses a project with too many files', () => {
    for (let i = 0; i < 4; i++) write(`f${i}.tex`);
    expect(() => snapshotProject(src, dest, { maxFiles: 3, maxBytes: 1e9 })).toThrow(/more than 3 files/);
    expect(() => snapshotProject(src, dest, { maxFiles: 3, maxBytes: 1e9 })).toThrow(ProjectInvalidError);
  });

  it('refuses a project that is too large', () => {
    write('a.tex', Buffer.alloc(2 * 1024 * 1024));
    expect(() => snapshotProject(src, dest, { maxFiles: 10, maxBytes: 1024 * 1024 })).toThrow(/larger than 1 MB/);
  });

  it('accepts a project right at the limits', () => {
    write('a.tex', Buffer.alloc(100));
    write('b.tex', Buffer.alloc(100));
    expect(snapshotProject(src, dest, { maxFiles: 2, maxBytes: 200 })).toEqual({ files: 2, bytes: 200 });
  });

  it('the default limits are looser than FR-01.2 (500 files / 100 MB), so a legal project is never refused', () => {
    for (let i = 0; i < 501; i++) write(`f/${i}.tex`, '');
    expect(snapshotProject(src, dest).files).toBe(501);
  });
});
