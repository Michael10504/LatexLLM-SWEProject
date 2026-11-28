import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { resolveProjectFile } from './FileStore';

export interface RecoveredFile {
    relativePath: string;
    content: string;
    savedAt: number;
}

interface RecoveryEntry {
    relativePath: string;
    backupFile: string;
    savedAt: number;
}

// Serialize manifest updates, including clears that arrive during a shadow write.
const pending = new Map<string, Promise<unknown>>();
function inOrder<T>(dir: string, action: () => Promise<T>): Promise<T> {
    const previous = pending.get(dir) ?? Promise.resolve();
    const next = previous.then(action, action);
    pending.set(dir, next);
    return next.finally(() => {
        if (pending.get(dir) === next) pending.delete(dir);
    });
}

function documentPath(dir: string, relativePath: string): string {
    const target = resolveProjectFile(dir, relativePath);
    if (path.relative(dir, target).split(path.sep)[0].toLowerCase() === '.recovery') {
        throw new Error('Reserved recovery directory.');
    }
    return target;
}

function backupName(file: string): string {
    return createHash('sha256').update(file).digest('hex') + '.bak';
}

async function atomicWrite(target: string, data: string): Promise<void> {
    const temp = target + '.' + randomUUID() + '.tmp';
    try {
        await fs.writeFile(temp, data, { flag: 'wx' });
        await fs.rename(temp, target);
    } finally {
        await fs.rm(temp, { force: true });
    }
}

async function readManifest(dir: string): Promise<Record<string, RecoveryEntry>> {
    try {
        const raw = await fs.readFile(resolveProjectFile(dir, '.recovery/manifest.json'), 'utf8');
        return Object.assign(Object.create(null), JSON.parse(raw));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return Object.create(null);
        throw error;
    }
}

export function writeRecovery(dir: string, relativePath: string, content: string): Promise<void> {
    return inOrder(dir, async () => {
        documentPath(dir, relativePath);
        if (typeof content !== 'string') throw new Error('Invalid recovery content.');
        const manifest = await readManifest(dir);
        await fs.mkdir(resolveProjectFile(dir, '.recovery'), { recursive: true });
        const backupFile = backupName(relativePath);
        await atomicWrite(resolveProjectFile(dir, '.recovery/' + backupFile), content);
        manifest[relativePath] = { relativePath, backupFile, savedAt: Date.now() };
        await atomicWrite(resolveProjectFile(dir, '.recovery/manifest.json'), JSON.stringify(manifest));
    });
}

export function checkRecovery(dir: string): Promise<RecoveredFile[]> {
    return inOrder(dir, async () => {
        const files: RecoveredFile[] = [];
        for (const [relativePath, entry] of Object.entries(await readManifest(dir))) {
            if (!entry || entry.backupFile !== backupName(relativePath) || !Number.isFinite(entry.savedAt)) continue;
            const original = documentPath(dir, relativePath);
            try {
                const stat = await fs.stat(original).catch((error: NodeJS.ErrnoException) => {
                    if (error.code !== 'ENOENT') throw error;
                    return null;
                });
                if (stat && entry.savedAt <= stat.mtimeMs) continue;
                const content = await fs.readFile(resolveProjectFile(dir, '.recovery/' + entry.backupFile), 'utf8');
                files.push({ relativePath, savedAt: entry.savedAt, content });
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            }
        }
        return files;
    });
}

export function clearRecovery(dir: string, relativePath?: string): Promise<void> {
    return inOrder(dir, async () => {
        const folder = resolveProjectFile(dir, '.recovery');
        if (relativePath !== undefined) {
            documentPath(dir, relativePath);
            const manifest = await readManifest(dir);
            if (!manifest[relativePath]) return;
            delete manifest[relativePath];
            if (Object.keys(manifest).length) {
                await atomicWrite(resolveProjectFile(dir, '.recovery/manifest.json'), JSON.stringify(manifest));
                await fs.rm(resolveProjectFile(dir, '.recovery/' + backupName(relativePath)), { force: true });
                return;
            }
        }
        await fs.rm(folder, { recursive: true, force: true });
    });
}
