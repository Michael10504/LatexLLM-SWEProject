import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { documentPath, resolveProjectFile } from './FileStore';
import { atomicWrite, inOrder } from './metadataFiles';
import type { VersionApi, VersionSnapshot, VersionSummary } from '../shared/versions';

async function readIndex(dir: string): Promise<VersionSummary[]> {
    try {
        const raw = await fs.readFile(resolveProjectFile(dir, '.versions/index.json'), 'utf8');
        return JSON.parse(raw);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
    }
}

function fileKey(dir: string, relativePath: string): string {
    return path.relative(dir, documentPath(dir, relativePath)).split(path.sep).join('/');
}

export function createVersion(dir: string, data: Parameters<VersionApi['createVersion']>[0]): Promise<VersionSummary> {
    const relativePath = fileKey(dir, data.relativePath);
    if (typeof data.content !== 'string') throw new Error('Invalid snapshot content.');
    const folder = resolveProjectFile(dir, '.versions');
    return inOrder(folder, async () => {
        const index = await readIndex(dir);
        const summary = {
            id: 'v_' + randomUUID(), projectId: data.projectId, relativePath, authorId: data.authorId,
            label: data.label?.trim() || 'Manual Save', createdAt: Date.now()
        };
        await fs.mkdir(folder, { recursive: true });
        const target = resolveProjectFile(dir, '.versions/' + summary.id + '.tex');
        await fs.writeFile(target, data.content, { flag: 'wx' });
        try {
            await atomicWrite(resolveProjectFile(dir, '.versions/index.json'), JSON.stringify([summary, ...index]));
        } catch (error) {
            await fs.rm(target, { force: true });
            throw error;
        }
        return summary;
    });
}

export async function listVersions(dir: string, relativePath?: string): Promise<VersionSummary[]> {
    const index = await readIndex(dir);
    if (relativePath === undefined) return index;
    const file = fileKey(dir, relativePath);
    return index.filter(version => version.relativePath === file);
}

export async function getVersion(dir: string, id: string): Promise<VersionSnapshot> {
    if (typeof id !== 'string' || !/^v_[0-9a-f-]+$/.test(id)) throw new Error('Invalid version identifier.');
    const summary = (await readIndex(dir)).find(version => version.id === id);
    if (!summary) throw new Error('Version not found.');
    const content = await fs.readFile(resolveProjectFile(dir, '.versions/' + id + '.tex'), 'utf8');
    return { ...summary, content };
}
