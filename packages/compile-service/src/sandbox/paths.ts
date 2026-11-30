import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ProjectInvalidError } from './errors';

/**
 * Pure: turn an absolute host path into the form Docker Desktop accepts in `-v`.
 * Windows: D:\a b\proj → D:/a b/proj. Testable on any OS by passing the platform.
 */
export function normalizeForDocker(absPath: string, platform: NodeJS.Platform): string {
  if (absPath.startsWith('\\\\') || absPath.startsWith('//')) {
    throw new ProjectInvalidError('Network and WSL (\\\\...) paths are not supported. Move the project to a local drive.');
  }
  if (platform === 'win32') {
    if (!/^[A-Za-z]:[\\/]/.test(absPath)) throw new ProjectInvalidError(`Not an absolute Windows path: ${absPath}`);
    const p = absPath.replace(/\\/g, '/');
    // Only the drive colon may contain ':' — anything else would break -v parsing.
    if (p.indexOf(':', 2) !== -1) throw new ProjectInvalidError(`Path contains ':' : ${absPath}`);
    return p.length > 3 ? p.replace(/\/+$/, '') : p;
  }
  if (!absPath.startsWith('/')) throw new ProjectInvalidError(`Not an absolute path: ${absPath}`);
  if (absPath.includes(':')) throw new ProjectInvalidError(`Path contains ':' : ${absPath}`);
  return absPath.length > 1 ? absPath.replace(/\/+$/, '') : absPath;
}

/**
 * Resolve and validate a project folder (native host path, symlinks resolved).
 * C10: main.tex must exist BEFORE any container starts or any file is copied.
 */
export function resolveProjectRoot(dir: string): string {
  let abs: string;
  try {
    abs = fs.realpathSync.native(path.resolve(dir));
  } catch {
    throw new ProjectInvalidError(`Project folder not found: ${dir}`);
  }
  if (!fs.statSync(abs).isDirectory()) throw new ProjectInvalidError(`Not a folder: ${abs}`);
  const main = path.join(abs, 'main.tex');
  if (!fs.existsSync(main) || !fs.statSync(main).isFile()) {
    throw new ProjectInvalidError('main.tex not found in the project root.');
  }
  return abs;
}

/** resolveProjectRoot + conversion to the form Docker Desktop accepts in `-v`. */
export function resolveProjectDir(dir: string, platform: NodeJS.Platform = process.platform): string {
  return normalizeForDocker(resolveProjectRoot(dir), platform);
}

/**
 * Folder name for a project under the jobs root: <sanitized id>-<8 hex>. Like containerName, the hash keeps
 * two ids that sanitize to the same text apart. For ordinary ids (UUIDs) this is just the id plus a suffix.
 */
export function projectKey(projectId: string): string {
  if (!projectId) throw new ProjectInvalidError('Empty project id');
  const safe = projectId.toLowerCase().replace(/[^a-z0-9_.-]/g, '-').replace(/^[.-]+/, '').slice(0, 40) || 'p';
  const hash = createHash('sha1').update(projectId).digest('hex').slice(0, 8);
  return `${safe}-${hash}`;
}

/** Job ids become folder names and appear in `pkill -f` patterns, so keep them to [a-z0-9-]. */
const JOB_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function assertJobId(jobId: string): void {
  if (!JOB_ID.test(jobId)) throw new ProjectInvalidError(`Invalid job id: ${jobId}`);
}

/** <seq>-<6 hex>: unique within a run, and a leftover folder from an earlier run can never collide. */
export function newJobId(seq: number): string {
  return `${seq}-${randomBytes(3).toString('hex')}`;
}

/** Path of a project-relative file inside a root, or null if it would escape the root. */
export function resolveInside(root: string, rel: string): string | null {
  if (!rel || rel.includes('\0')) return null;
  const abs = path.resolve(root, rel);
  const r = path.relative(path.resolve(root), abs);
  if (!r || r.startsWith('..') || path.isAbsolute(r)) return null;
  return abs;
}

/** ltx-<sanitized id>-<8 hex>. Docker names allow [a-zA-Z0-9][a-zA-Z0-9_.-]; the hash avoids collisions after sanitizing. */
export function containerName(projectId: string): string {
  if (!projectId) throw new ProjectInvalidError('Empty project id');
  const safe = projectId.toLowerCase().replace(/[^a-z0-9_.-]/g, '-').slice(0, 40);
  const hash = createHash('sha1').update(projectId).digest('hex').slice(0, 8);
  return `ltx-${safe}-${hash}`;
}

/** Only files under /build may be copied out; no traversal. */
export function assertBuildPath(containerPath: string): void {
  if (!/^\/build\/[\w./-]+$/.test(containerPath) || containerPath.split('/').includes('..')) {
    throw new ProjectInvalidError(`Refusing to copy out ${containerPath}: only files under /build are allowed.`);
  }
}
