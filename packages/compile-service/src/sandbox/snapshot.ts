import * as fs from 'node:fs';
import * as path from 'node:path';
import { ProjectInvalidError } from './errors';

export interface SnapshotLimits {
  maxFiles: number;
  maxBytes: number;
}

/**
 * Looser than FR-01.2 (500 files / 100 MB) on purpose: the sandbox must never refuse a project the editor
 * accepted. It only has to stop a runaway folder from filling the disk.
 */
export const DEFAULT_SNAPSHOT_LIMITS: Readonly<SnapshotLimits> = Object.freeze({
  maxFiles: 2000,
  maxBytes: 200 * 1024 * 1024,
});

export interface SnapshotResult {
  files: number;
  bytes: number;
}

/** Entries never copied into a job: hidden files/folders (.git, .recovery, .latexmkrc, …) and latexmkrc itself. */
function skipped(name: string): boolean {
  return name.startsWith('.') || name.toLowerCase() === 'latexmkrc';
}

/**
 * Copy a project folder into a job folder (Step 2, per-job isolation).
 *
 *  - Real copies, never hard links: the editor rewrites files in place, which would change a running build.
 *  - Symlinks are skipped, so a link inside the project can never pull a host file into the sandbox.
 *  - Hidden entries and latexmkrc are skipped: latexmk executes those as Perl, which would bypass -no-shell-escape.
 *  - Files get mode 0644 and folders 0755, so the container user (uid 1000) can always read them.
 *
 * Throws ProjectInvalidError when the folder exceeds the limits; the caller removes the half-copied job folder.
 */
export function snapshotProject(srcRoot: string, destDir: string, limits: SnapshotLimits = DEFAULT_SNAPSHOT_LIMITS): SnapshotResult {
  const total: SnapshotResult = { files: 0, bytes: 0 };

  const walk = (src: string, dest: string): void => {
    fs.mkdirSync(dest, { recursive: true });
    fs.chmodSync(dest, 0o755);
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      if (skipped(entry.name)) continue;
      const from = path.join(src, entry.name);
      const to = path.join(dest, entry.name);
      if (entry.isDirectory()) {
        walk(from, to);
      } else if (entry.isFile()) {
        const size = fs.statSync(from).size;
        total.files += 1;
        total.bytes += size;
        if (total.files > limits.maxFiles) {
          throw new ProjectInvalidError(`The project has more than ${limits.maxFiles} files; it is too large to compile.`);
        }
        if (total.bytes > limits.maxBytes) {
          throw new ProjectInvalidError(`The project is larger than ${Math.round(limits.maxBytes / 1024 / 1024)} MB; it is too large to compile.`);
        }
        fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
        fs.chmodSync(to, 0o644);
      }
      // symlinks, sockets, devices: skipped
    }
  };

  walk(srcRoot, destDir);
  return total;
}
