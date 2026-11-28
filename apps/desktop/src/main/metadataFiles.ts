import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

// Serialize changes to a metadata directory so index updates cannot overwrite one another.
const pending = new Map<string, Promise<unknown>>();
export function inOrder<T>(dir: string, action: () => Promise<T>): Promise<T> {
    const previous = pending.get(dir) ?? Promise.resolve();
    const next = previous.then(action, action);
    pending.set(dir, next);
    return next.finally(() => {
        if (pending.get(dir) === next) pending.delete(dir);
    });
}

export async function atomicWrite(target: string, data: string): Promise<void> {
    const temp = target + '.' + randomUUID() + '.tmp';
    try {
        await fs.writeFile(temp, data, { flag: 'wx' });
        await fs.rename(temp, target);
    } finally {
        await fs.rm(temp, { force: true });
    }
}
