/**
 * Project version history on the server (FR-08.2, FR-08.5 server transaction).
 *
 * A version is {number, authorId, createdAt, message?, trigger, rev, blobRef};
 * the blob is a content-addressed JSON snapshot of every file, shared by
 * versions with identical content. Restore runs as one database transaction:
 *   1. snapshot the current head as a PRE_RESTORE version (unless the head is
 *      already identical to the latest version),
 *   2. rewrite/create/delete files to match the selected version (or only the
 *      selected file, when a path is given) as ONE new server revision, through
 *      the same applyChanges() path a push uses,
 *   3. record the restored state as a new RESTORE version.
 * Either everything commits or nothing changes. Collaborators receive the
 * restore like any other revision: a REVISION notification, then they Pull.
 */
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/db';
import { projectLock } from './ProjectLock';
import { authorize } from './ProjectAccess';
import { ServiceError } from './ServiceError';
import { normalisePath } from './FileRules';
import { TX_OPTIONS, applyChanges, type Change } from '../sync/SyncService';
import { projectEvents } from '../sync/ProjectEvents';

type Tx = Prisma.TransactionClient;
export const MAX_MESSAGE_LENGTH = 500;

interface SnapshotFile { path: string; encoding: string; content: string }
interface Snapshot { mainFile: string; files: SnapshotFile[] }

async function readSnapshot(tx: Tx, projectId: string) {
  const [project, rows] = await Promise.all([
    tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { mainFile: true, headRev: true } }),
    tx.projectFile.findMany({ where: { projectId }, orderBy: { path: 'asc' }, select: { path: true, encoding: true, content: true } })
  ]);
  const snapshot: Snapshot = { mainFile: project.mainFile, files: rows };
  const json = JSON.stringify(snapshot);
  return { snapshot, json, rev: project.headRev, hash: crypto.createHash('sha256').update(json).digest('hex') };
}

async function storeVersion(tx: Tx, projectId: string, head: { json: string; hash: string; rev: number }, fields: {
  authorId: string; message: string | null; trigger: 'MANUAL' | 'PRE_RESTORE' | 'RESTORE'; restoredFrom?: string;
}) {
  const blob = await tx.versionBlob.upsert({
    where: { projectId_hash: { projectId, hash: head.hash } },
    create: { projectId, hash: head.hash, content: head.json, sizeBytes: Buffer.byteLength(head.json, 'utf8') },
    update: {}
  });
  const max = await tx.projectVersion.aggregate({ where: { projectId }, _max: { number: true } });
  return tx.projectVersion.create({
    data: { projectId, number: (max._max.number ?? 0) + 1, blobRef: blob.id, rev: head.rev, ...fields },
    include: { blob: { select: { hash: true, sizeBytes: true } } }
  });
}

async function latestVersion(tx: Tx, projectId: string) {
  return tx.projectVersion.findFirst({ where: { projectId }, orderBy: { number: 'desc' }, include: { blob: { select: { hash: true } } } });
}

const present = (version: { id: string; number: number; authorId: string; createdAt: Date; message: string | null; trigger: string;
  restoredFrom: string | null; rev: number; blob?: { sizeBytes?: number; hash?: string } | null }) => ({
  id: version.id, number: version.number, authorId: version.authorId, createdAt: version.createdAt,
  message: version.message, trigger: version.trigger, restoredFrom: version.restoredFrom, rev: version.rev,
  ...(version.blob?.sizeBytes !== undefined ? { sizeBytes: version.blob.sizeBytes } : {})
});

function parseMessage(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new ServiceError(400, 'Commit message must be text.');
  const message = raw.trim();
  if (message.length > MAX_MESSAGE_LENGTH) throw new ServiceError(400, `Commit message must be at most ${MAX_MESSAGE_LENGTH} characters.`);
  return message || null;
}

const sizeOf = (file: SnapshotFile) =>
  file.encoding === 'base64' ? Buffer.from(file.content, 'base64').byteLength : Buffer.byteLength(file.content, 'utf8');

export class VersionService {
  /** POST /projects/:id/versions: snapshot of the server head. Unchanged content records nothing (SRS FR-08.2). */
  public create(projectId: string, username: string, rawMessage: unknown) {
    return projectLock.run(projectId, async () => {
      await authorize(projectId, username, 'editor');
      const message = parseMessage(rawMessage);
      return prisma.$transaction(async (tx) => {
        const head = await readSnapshot(tx, projectId);
        const latest = await latestVersion(tx, projectId);
        if (latest && latest.blob.hash === head.hash) return { created: false, version: present(latest) };
        const version = await storeVersion(tx, projectId, head, { authorId: username, message, trigger: 'MANUAL' });
        return { created: true, version: present(version) };
      }, TX_OPTIONS);
    });
  }

  public async list(projectId: string, username: string) {
    await authorize(projectId, username, 'member');
    const versions = await prisma.projectVersion.findMany({
      where: { projectId }, orderBy: { number: 'desc' }, include: { blob: { select: { sizeBytes: true } } }
    });
    return versions.map(present);
  }

  /** Read-only view of one version (UC-18 step 3); with a path, includes that file's content. */
  public async get(projectId: string, username: string, versionId: string, rawPath?: unknown) {
    await authorize(projectId, username, 'member');
    const version = await prisma.projectVersion.findFirst({ where: { id: versionId, projectId }, include: { blob: true } });
    if (!version) throw new ServiceError(404, 'Version not found.');
    const snapshot = JSON.parse(version.blob.content) as Snapshot;
    const result: Record<string, unknown> = {
      ...present(version), mainFile: snapshot.mainFile,
      files: snapshot.files.map((file) => ({ path: file.path, encoding: file.encoding, sizeBytes: sizeOf(file) }))
    };
    if (rawPath !== undefined) {
      const path = normalisePath(rawPath);
      const file = snapshot.files.find((item) => item.path === path);
      if (!file) throw new ServiceError(404, 'That file does not exist in this version.');
      result.file = file;
    }
    return result;
  }

  /** POST /projects/:id/versions/:vId/restore, optionally {path} for one file. */
  public restore(projectId: string, username: string, versionId: string, rawPath?: unknown) {
    return projectLock.run(projectId, async () => {
      await authorize(projectId, username, 'editor');
      const path = rawPath === undefined || rawPath === null || rawPath === '' ? undefined : normalisePath(rawPath);
      const version = await prisma.projectVersion.findFirst({ where: { id: versionId, projectId }, include: { blob: true } });
      if (!version) throw new ServiceError(404, 'Version not found.');
      const snapshot = JSON.parse(version.blob.content) as Snapshot;
      const targets = path ? snapshot.files.filter((file) => file.path === path) : snapshot.files;
      if (path && targets.length === 0) throw new ServiceError(404, 'That file does not exist in this version.');
      const ts = new Date().toISOString();

      const outcome = await prisma.$transaction(async (tx) => {
        // 1. Keep the current head restorable.
        const head = await readSnapshot(tx, projectId);
        const latest = await latestVersion(tx, projectId);
        const preRestore = latest && latest.blob.hash === head.hash ? latest
          : await storeVersion(tx, projectId, head, {
            authorId: username, trigger: 'PRE_RESTORE', message: `Automatic snapshot before restoring version ${version.number}`
          });
        // 2. Rewrite the files as one revision (upserts first, then deletions).
        const changes: Change[] = targets.map((file) => ({
          op: 'upsert', path: file.path, encoding: file.encoding === 'base64' ? 'base64' : 'utf8', content: file.content, sizeBytes: sizeOf(file)
        }));
        if (!path) {
          const wanted = new Set(targets.map((file) => file.path));
          for (const file of head.snapshot.files) if (!wanted.has(file.path)) changes.push({ op: 'delete', path: file.path });
        }
        const result = await applyChanges(tx, projectId, username, changes, {
          kind: 'RESTORE', ...(path ? {} : { mainFile: snapshot.mainFile })
        });
        // 3. Record the restored state as the new head version (FR-08.4).
        const restored = await readSnapshot(tx, projectId);
        const restoredVersion = await storeVersion(tx, projectId, restored, {
          authorId: username, trigger: 'RESTORE', restoredFrom: version.id,
          message: path ? `Restored ${path} from version ${version.number}` : `Restored version ${version.number}`
        });
        return { result, preRestore: present(preRestore), restored: present(restoredVersion) };
      }, TX_OPTIONS);

      const { result } = outcome;
      if (result.applied.length) {
        const paths = Array.from(new Set(result.applied.flatMap((c) => (c.fromPath ? [c.fromPath, c.path] : [c.path])))).sort();
        projectEvents.revision(projectId, { rev: result.rev, kind: 'RESTORE', by: username, ts, paths });
      }
      return { preRestoreVersion: outcome.preRestore, restoredVersion: outcome.restored, rev: result.rev, changedFiles: result.applied.length };
    });
  }
}

export const versionService = new VersionService();
