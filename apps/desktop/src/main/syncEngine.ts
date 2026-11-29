import { randomUUID } from 'node:crypto';
import type { Change, Conflict, Tree } from '../shared/sync';
import { changes, merge } from './merge';
import type { FileStore } from './FileStore';

export interface Push { baseRev: number; pushId: string; changes: Change[] }
interface Pull { rev: number; mainFile: string; remote: Tree; before: Tree; after: Tree; conflicts: Conflict[] }
export interface SyncState {
    remoteProjectId: string; baseRev: number; mainFile: string; base: Tree;
    pending?: Push; pull?: Pull;
}
export type Request = (route: string, method?: string, body?: unknown) => Promise<any>;

export class SyncEngine {
    constructor(readonly id: string, readonly state: SyncState, private files: FileStore,
        private persist: (state: SyncState) => void, private request: Request) {}

    get route() { return '/projects/' + encodeURIComponent(this.state.remoteProjectId); }

    async push(): Promise<void> {
        const state = this.state;
        if (state.pull) throw new Error('Finish the pending pull and resolve conflicts first.');
        // A retry must acknowledge the original payload before considering subsequent local edits.
        for (;;) {
            if (!state.pending) {
                const delta = changes(state.base, this.files.scan(this.id, state.mainFile));
                if (!delta.length) return;
                state.pending = { baseRev: state.baseRev, pushId: randomUUID(), changes: delta };
                this.persist(state);
            }
            const payload = state.pending;
            let result;
            try { result = await this.request(this.route + '/push', 'POST', payload); }
            catch (error) {
                const status = (error as {status?: number}).status;
                if (status && status >= 400 && status < 500) {
                    delete state.pending;
                    this.persist(state);
                }
                throw error;
            }
            applyChanges(state.base, payload.changes);
            state.baseRev = result.rev; // a duplicate response may also report a newer headRev
            delete state.pending;
            this.persist(state);
        }
    }

    async pull(): Promise<void> {
        const state = this.state;
        if (!state.pull) {
            const response = await this.request(this.route + '/changes?since=' + state.baseRev);
            const remote = { ...state.base };
            for (const change of response.changes as Change[]) this.files.syncPath(this.id, change.path, response.mainFile);
            applyChanges(remote, response.changes);
            this.files.validateTree(this.id, response.mainFile, remote);
            const mainFile = this.files.syncPath(this.id, response.mainFile, response.mainFile);
            const before = this.files.scan(this.id, mainFile);
            const { merged: after, conflicts } = merge(state.base, before, remote);
            // A pull never publishes edits. Preserve the retry key while its base is still current.
            if (response.headRev !== state.baseRev) delete state.pending;
            state.pull = { rev: response.headRev, mainFile, remote, before, after, conflicts };
            this.persist(state);
        }
        this.finishPull();
    }

    resolve(path: string, choice: string, content?: string): void {
        const pull = this.state.pull;
        const conflict = pull?.conflicts.find(file => file.path === path);
        if (!pull || !conflict) throw new Error('Conflict no longer exists.');
        let value: string | null;
        if (choice === 'local') value = conflict.local;
        else if (choice === 'remote') value = conflict.remote;
        else if (choice === 'merged' && conflict.text && typeof content === 'string') value = content;
        else throw new Error('Invalid conflict resolution.');
        if (value === null) delete pull.after[path];
        else pull.after[path] = value;
        this.files.validateTree(this.id, pull.mainFile, pull.after);
        pull.conflicts = pull.conflicts.filter(file => file !== conflict);
        this.persist(this.state);
        this.finishPull();
    }

    private finishPull() {
        const pull = this.state.pull!;
        if (pull.conflicts.length) return;
        // Reconcile edits made while the conflict dialog was closed, including a partial prior apply.
        const current = this.files.scan(this.id, pull.mainFile);
        const { merged, conflicts } = merge(pull.before, current, pull.after);
        pull.before = current;
        pull.after = merged;
        pull.conflicts = conflicts;
        this.persist(this.state);
        if (conflicts.length) return;
        this.files.applyTree(this.id, pull.mainFile, current, merged);
        Object.assign(this.state, { base: pull.remote, baseRev: pull.rev, mainFile: pull.mainFile });
        delete this.state.pull;
        this.persist(this.state);
    }
}

export function applyChanges(tree: Tree, delta: Change[]) {
    for (const change of delta) {
        if (change.op === 'delete') delete tree[change.path];
        else if (change.op === 'upsert' && typeof change.content === 'string') tree[change.path] = change.content;
        else throw new Error('Invalid remote change.');
    }
}
