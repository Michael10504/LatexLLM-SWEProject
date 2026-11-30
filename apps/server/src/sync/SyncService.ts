/**
 * Repository synchronization on the server (UC-25 Clone, UC-26 Pull, UC-27 Push;
 * Design Spec sequence diagram 9 / class diagram 5: RepositoryController +
 * ServerProjectStore).
 *
 * There is NO real-time co-editing (SRS FR-09.5). The server holds one central
 * copy with a head revision. Clients:
 *   - Download a complete, consistent snapshot             GET  /projects/:id/snapshot
 *   - Pull the changes since their base revision           GET  /projects/:id/changes?since=N
 *   - merge locally and resolve conflicts (client, UC-28)
 *   - Push their changes against the base revision         POST /projects/:id/push
 *
 * Guarantees:
 *   - A push is accepted only if baseRev equals the head; otherwise 409 OUTDATED
 *     ("pull first", FR-10.3). Concurrent pushes from the same base resolve
 *     deterministically: the first to commit wins, the rest must pull (FR-10.5).
 *     No accepted change can overwrite one the pusher has not seen (no lost
 *     updates, FR-10.4).
 *   - Viewers can download and pull, never push (FR-09.6, FR-10.3).
 *   - A push is applied in ONE database transaction: either every change and the
 *     new revision commit, or nothing does. A lost connection therefore leaves
 *     both copies consistent, and a retried push with the same pushId is
 *     answered from the first result instead of being applied twice (FR-10.6).
 *   - Compilation outputs (.aux, .log, generated main PDF, ...) are excluded
 *     (FR-10.7).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../config/db';
import { projectLock } from '../services/ProjectLock';
import { authorize } from '../services/ProjectAccess';
import { ServiceError } from '../services/ServiceError';
import { normalisePath, encodeContent, checkProjectLimits, isTextPath, isCompileOutput } from '../services/FileRules';
import { projectEvents } from './ProjectEvents';

type Tx = Prisma.TransactionClient;
export const TX_OPTIONS = { timeout: 30000, maxWait: 30000 } as const;
export const MAX_CHANGES_PER_PUSH = 1000;

export type Change =
  | { op: 'upsert'; path: string; encoding: 'utf8' | 'base64'; content: string; sizeBytes: number }
  | { op: 'delete'; path: string }
  | { op: 'rename'; from: string; path: string };

export interface AppliedChange { op: 'upsert' | 'delete' | 'rename'; path: string; fromPath?: string; fileId: string }

/**
 * Test seam: runs inside the transaction just before it commits. Tests replace
 * it to inject a failure and prove that nothing is persisted (FR-08.5, FR-10.6).
 */
export const syncHooks: { beforeCommit: (tx: Tx, projectId: string) => Promise<void> } = {
  beforeCommit: async () => undefined
};

/** Validates a client change list; compile outputs are dropped and reported. */
export function normaliseChanges(raw: unknown, mainFile: string): { changes: Change[]; excluded: string[] } {
  if (!Array.isArray(raw) || raw.length === 0) throw new ServiceError(400, 'Provide a non-empty "changes" array.');
  if (raw.length > MAX_CHANGES_PER_PUSH) throw new ServiceError(400, `A push may contain at most ${MAX_CHANGES_PER_PUSH} changes.`);
  const changes: Change[] = [];
  const excluded: string[] = [];
  for (const item of raw as any[]) {
    const op = item?.op;
    if (op === 'upsert' || op === 'delete') {
      if (typeof item.path === 'string' && isCompileOutput(item.path, mainFile)) { excluded.push(item.path); continue; }
      const path = normalisePath(item.path);
      changes.push(op === 'delete' ? { op, path } : { op, path, ...encodeContent(path, item.content) });
    } else if (op === 'rename') {
      if ([item.from, item.path].some((p) => typeof p === 'string' && isCompileOutput(p, mainFile))) {
        throw new ServiceError(400, 'Compilation outputs cannot be renamed into or out of the project.');
      }
      changes.push({ op, from: normalisePath(item.from), path: normalisePath(item.path) });
    } else {
      throw new ServiceError(400, 'Each change must have op "upsert", "delete" or "rename".');
    }
  }
  return { changes, excluded };
}

/** Recomputes Project.sizeBytes and enforces the 500-file / 100 MB limits (FR-01.2). */
export async function refreshProjectSize(tx: Tx, projectId: string): Promise<void> {
  const totals = await tx.projectFile.aggregate({ where: { projectId }, _sum: { sizeBytes: true }, _count: { _all: true } });
  const bytes = totals._sum.sizeBytes ?? 0;
  checkProjectLimits(totals._count._all, bytes);
  await tx.project.update({ where: { id: projectId }, data: { sizeBytes: bytes } });
}

/**
 * Applies changes in order and commits them as ONE new revision (call inside a
 * transaction). Used by push, project import and version restore, so every
 * change to the server copy follows the same rules. Returns the unchanged head
 * when nothing actually changed.
 */
export async function applyChanges(tx: Tx, projectId: string, username: string, changes: Change[], options: {
  kind: 'PUSH' | 'RESTORE' | 'IMPORT'; expectedRev?: number; pushId?: string; mainFile?: string;
}): Promise<{ rev: number; applied: AppliedChange[] }> {
  const project = await tx.project.findUnique({ where: { id: projectId }, select: { headRev: true, mainFile: true } });
  if (!project) throw new ServiceError(404, 'Project not found.');
  if (options.expectedRev !== undefined && options.expectedRev !== project.headRev) {
    throw new ServiceError(409, `Your copy is outdated (base revision ${options.expectedRev}, server head ${project.headRev}). Pull and merge first.`, 'OUTDATED');
  }
  const newRev = project.headRev + 1;
  const rows = await tx.projectFile.findMany({ where: { projectId } });
  const byPath = new Map(rows.map((row) => [row.path, row]));
  let mainFile = options.mainFile ?? project.mainFile;
  const applied: AppliedChange[] = [];

  for (const change of changes) {
    if (change.op === 'upsert') {
      const row = byPath.get(change.path);
      if (row && row.content === change.content && row.encoding === change.encoding) continue;
      const data = { encoding: change.encoding, content: change.content, sizeBytes: change.sizeBytes, rev: newRev, updatedBy: username };
      const written = row
        ? await tx.projectFile.update({ where: { id: row.id }, data })
        : await tx.projectFile.create({ data: { projectId, path: change.path, ...data } });
      byPath.set(change.path, written);
      applied.push({ op: 'upsert', path: change.path, fileId: written.id });
    } else if (change.op === 'delete') {
      const row = byPath.get(change.path);
      if (!row) throw new ServiceError(409, `Cannot delete "${change.path}": it does not exist on the server.`, 'INVALID_CHANGE');
      if (change.path === mainFile) throw new ServiceError(409, 'The main file of a project cannot be deleted.', 'MAIN_FILE');
      await tx.projectFile.delete({ where: { id: row.id } });
      byPath.delete(change.path);
      applied.push({ op: 'delete', path: change.path, fileId: row.id });
    } else {
      const row = byPath.get(change.from);
      if (!row) throw new ServiceError(409, `Cannot rename "${change.from}": it does not exist on the server.`, 'INVALID_CHANGE');
      if (change.from === change.path) continue;
      if (byPath.has(change.path)) throw new ServiceError(409, `A file named "${change.path}" already exists.`, 'PATH_EXISTS');
      if (isTextPath(change.from) !== isTextPath(change.path)) {
        throw new ServiceError(400, 'A rename cannot turn a text file into a binary file type or vice versa.');
      }
      const written = await tx.projectFile.update({ where: { id: row.id }, data: { path: change.path, rev: newRev, updatedBy: username } });
      byPath.delete(change.from);
      byPath.set(change.path, written);
      if (mainFile === change.from) mainFile = change.path;
      applied.push({ op: 'rename', path: change.path, fromPath: change.from, fileId: row.id });
    }
  }
  if (!byPath.has(mainFile)) throw new ServiceError(409, `The main file "${mainFile}" must exist in the project.`, 'MAIN_FILE');
  if (applied.length === 0 && mainFile === project.mainFile) return { rev: project.headRev, applied };

  // Conditional head bump: even without the in-process lock, two transactions
  // cannot both commit on top of the same head.
  const bumped = await tx.project.updateMany({ where: { id: projectId, headRev: project.headRev }, data: { headRev: newRev, mainFile } });
  if (bumped.count !== 1) throw new ServiceError(409, 'The server copy changed meanwhile. Pull and merge first.', 'OUTDATED');
  await tx.projectRevision.create({
    data: { projectId, rev: newRev, authorId: username, kind: options.kind, pushId: options.pushId ?? null, changeCount: applied.length }
  });
  if (applied.length) {
    await tx.projectChange.createMany({
      data: applied.map((change, seq) => ({ projectId, rev: newRev, seq, op: change.op, path: change.path, fromPath: change.fromPath ?? null, fileId: change.fileId }))
    });
  }
  await refreshProjectSize(tx, projectId);
  await syncHooks.beforeCommit(tx, projectId);
  return { rev: newRev, applied };
}

const pathsOf = (applied: AppliedChange[]) =>
  Array.from(new Set(applied.flatMap((c) => (c.fromPath ? [c.fromPath, c.path] : [c.path])))).sort();

function parseRev(raw: unknown, name: string): number {
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ServiceError(400, `"${name}" must be a non-negative integer revision.`);
  }
  return value;
}

export class SyncService {
  /** UC-25 Download: a complete, consistent copy at one revision (any role). */
  public async snapshot(projectId: string, username: string) {
    await authorize(projectId, username, 'member');
    return prisma.$transaction(async (tx) => {
      const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { id: true, name: true, headRev: true, mainFile: true } });
      const files = await tx.projectFile.findMany({
        where: { projectId }, orderBy: { path: 'asc' },
        select: { id: true, path: true, encoding: true, content: true, sizeBytes: true, rev: true }
      });
      return { projectId: project.id, name: project.name, headRev: project.headRev, mainFile: project.mainFile, files };
    }, TX_OPTIONS);
  }

  public async head(projectId: string, username: string) {
    await authorize(projectId, username, 'member');
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { headRev: true, mainFile: true } });
    return { headRev: project.headRev, mainFile: project.mainFile };
  }

  /**
   * UC-26 Pull: for every path touched after `since`, its current server state
   * (upsert with content, or delete), plus the renames in order. The client
   * three-way-merges these against its base copy and lists conflicts (UC-28).
   */
  public async changes(projectId: string, username: string, rawSince: unknown) {
    await authorize(projectId, username, 'member');
    const since = parseRev(rawSince, 'since');
    return prisma.$transaction(async (tx) => {
      const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { headRev: true, mainFile: true } });
      if (since > project.headRev) throw new ServiceError(400, `Revision ${since} is newer than the server head ${project.headRev}.`);
      const log = await tx.projectChange.findMany({ where: { projectId, rev: { gt: since } }, orderBy: [{ rev: 'asc' }, { seq: 'asc' }] });
      const touched = new Set<string>();
      const renames: Array<{ rev: number; from: string; to: string; fileId: string }> = [];
      for (const entry of log) {
        touched.add(entry.path);
        if (entry.op === 'rename' && entry.fromPath) {
          touched.add(entry.fromPath);
          renames.push({ rev: entry.rev, from: entry.fromPath, to: entry.path, fileId: entry.fileId });
        }
      }
      const current = touched.size
        ? await tx.projectFile.findMany({ where: { projectId, path: { in: Array.from(touched) } } })
        : [];
      const byPath = new Map(current.map((row) => [row.path, row]));
      const changes = Array.from(touched).sort().map((path) => {
        const row = byPath.get(path);
        return row
          ? { op: 'upsert' as const, path, fileId: row.id, encoding: row.encoding, content: row.content, rev: row.rev }
          : { op: 'delete' as const, path };
      });
      return { since, headRev: project.headRev, mainFile: project.mainFile, upToDate: since === project.headRev, changes, renames };
    }, TX_OPTIONS);
  }

  /** UC-27 Push. Body: {baseRev, pushId?, changes: [...]}. */
  public push(projectId: string, username: string, body: any) {
    return projectLock.run(projectId, async () => {
      await authorize(projectId, username, 'editor');
      const baseRev = parseRev(body?.baseRev, 'baseRev');
      const pushId = body?.pushId;
      if (pushId !== undefined && (typeof pushId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(pushId))) {
        throw new ServiceError(400, 'pushId must be 1 to 100 characters of letters, digits, ".", "_", ":" or "-".');
      }
      if (pushId) {
        const prior = await prisma.projectRevision.findUnique({ where: { projectId_pushId: { projectId, pushId } } });
        if (prior) return { duplicate: true, rev: prior.rev, headRev: (await this.headRev(projectId)), applied: prior.changeCount, changes: [], excluded: [] };
      }
      const mainFile = (await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { mainFile: true } })).mainFile;
      const { changes, excluded } = normaliseChanges(body?.changes, mainFile);
      const ts = new Date().toISOString();
      const result = await prisma.$transaction(
        (tx) => applyChanges(tx, projectId, username, changes, { kind: 'PUSH', expectedRev: baseRev, pushId }), TX_OPTIONS);
      if (result.applied.length) projectEvents.revision(projectId, { rev: result.rev, kind: 'PUSH', by: username, ts, paths: pathsOf(result.applied) });
      return { duplicate: false, rev: result.rev, headRev: result.rev, applied: result.applied.length, changes: result.applied, excluded };
    });
  }

  /**
   * Creates the initial server copy inside the project-creation transaction:
   * revision 1 holds main.tex, or the supplied files of a project that existed
   * only locally (UC-27 2c). Compile outputs are dropped.
   */
  public async importInitial(tx: Tx, projectId: string, username: string, rawFiles: unknown, rawMainFile: unknown): Promise<{ excluded: string[] }> {
    const mainFile = rawMainFile === undefined ? 'main.tex' : normalisePath(rawMainFile);
    if (!mainFile.toLowerCase().endsWith('.tex')) throw new ServiceError(400, 'The main file must be a .tex file.');
    let changes: Change[] = [];
    let excluded: string[] = [];
    if (rawFiles !== undefined) {
      ({ changes, excluded } = normaliseChanges(
        Array.isArray(rawFiles) ? rawFiles.map((file: any) => ({ op: 'upsert', path: file?.path, content: file?.content })) : rawFiles, mainFile));
      const seen = new Set<string>();
      for (const change of changes) {
        if (seen.has(change.path)) throw new ServiceError(400, `Duplicate path "${change.path}".`);
        seen.add(change.path);
      }
    }
    if (!changes.some((change) => change.path === mainFile)) changes.unshift({ op: 'upsert', path: mainFile, ...encodeContent(mainFile, '') });
    await applyChanges(tx, projectId, username, changes, { kind: 'IMPORT', expectedRev: 0, mainFile });
    return { excluded };
  }

  /** Who changed what, and when (Scenario D): newest first, with paths. */
  public async revisions(projectId: string, username: string) {
    await authorize(projectId, username, 'member');
    const revisions = await prisma.projectRevision.findMany({ where: { projectId }, orderBy: { rev: 'desc' }, take: 200 });
    const changes = revisions.length
      ? await prisma.projectChange.findMany({ where: { projectId, rev: { in: revisions.map((r) => r.rev) } }, orderBy: [{ rev: 'asc' }, { seq: 'asc' }] })
      : [];
    return revisions.map((revision) => ({
      rev: revision.rev, authorId: revision.authorId, kind: revision.kind, createdAt: revision.createdAt, changeCount: revision.changeCount,
      changes: changes.filter((c) => c.rev === revision.rev).map((c) => ({ op: c.op, path: c.path, ...(c.fromPath ? { from: c.fromPath } : {}) }))
    }));
  }

  /** File list of the server copy (no content). */
  public async listFiles(projectId: string, username: string) {
    await authorize(projectId, username, 'member');
    const [project, files] = await prisma.$transaction([
      prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { headRev: true, mainFile: true } }),
      prisma.projectFile.findMany({ where: { projectId }, orderBy: { path: 'asc' },
        select: { id: true, path: true, encoding: true, sizeBytes: true, rev: true, updatedAt: true, updatedBy: true } })
    ]);
    return { headRev: project.headRev, mainFile: project.mainFile, files };
  }

  public async readFile(projectId: string, username: string, fileId: string) {
    await authorize(projectId, username, 'member');
    const row = await prisma.projectFile.findFirst({ where: { id: fileId, projectId } });
    if (!row) throw new ServiceError(404, 'File not found.');
    return { id: row.id, path: row.path, encoding: row.encoding, content: row.content, sizeBytes: row.sizeBytes, rev: row.rev, updatedAt: row.updatedAt, updatedBy: row.updatedBy };
  }

  private async headRev(projectId: string): Promise<number> {
    return (await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { headRev: true } })).headRev;
  }
}

export const syncService = new SyncService();
