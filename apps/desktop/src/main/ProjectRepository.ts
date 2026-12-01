import Database from 'better-sqlite3';
import { Project } from './types';
import type { SyncState } from './syncEngine';
import { LOCAL_SERVER_URL } from './serverUrl';

/** Server every app used before the sync link recorded its server (the default local server). */
export const LEGACY_SERVER = LOCAL_SERVER_URL;
export const serverOrigin = (url: string) => new URL(url).origin;

/**
 * A synced project belongs to the server it was uploaded to or downloaded from.
 * While the app uses a different server (LTX_SERVER_URL), such a project stays
 * listed and editable on this device, but it is not linked: it gets no sync and
 * can never be marked revoked by the other server. Switching back restores it.
 */
export class ProjectRepository {
    private db: Database.Database;
    private server = serverOrigin(LEGACY_SERVER);

    constructor(dbPath: string) {
        this.db = new Database(dbPath);
        this.initSchema();
    }

    private initSchema(): void {
        this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        ownerId TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('OWNER', 'EDITOR', 'VIEWER')),
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sync_state (
        projectId TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        remoteProjectId TEXT NOT NULL, mainFile TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL
      );
    `);
        const columns = this.db.prepare('PRAGMA table_info(sync_state)').all() as {name: string}[];
        if (!columns.some(column => column.name === 'server')) {
            this.db.transaction(() => {
                this.db.exec('ALTER TABLE sync_state ADD COLUMN server TEXT');
                this.db.prepare('UPDATE sync_state SET server=?').run(serverOrigin(LEGACY_SERVER));
            })();
        }
    }

    /** The server the app uses now. Only projects linked to it are synced. */
    bindServer(url: string) { this.server = serverOrigin(url); }

    /** Server of a project linked to a server other than the current one; null otherwise. */
    otherServer(id: string): string | null {
        const row = this.db.prepare('SELECT server FROM sync_state WHERE projectId=? AND revoked=0 AND server<>?')
            .get(id, this.server) as {server: string} | undefined;
        return row?.server ?? null;
    }

    public createProject(id: string, name: string, ownerId: string): Project {
        if (!name || name.trim().length === 0 || name.length > 100) {
            throw new Error('Project name must be between 1 and 100 characters.');
        }

        const now = new Date().toISOString();
        const stmt = this.db.prepare(`
      INSERT INTO projects (id, name, ownerId, role, createdAt, updatedAt)
      VALUES (?, ?, ?, 'OWNER', ?, ?)
    `);

        try {
            stmt.run(id, name.trim(), ownerId, now, now);
            return { id, name: name.trim(), ownerId, role: 'OWNER', createdAt: now, updatedAt: now };
        } catch (err: any) {
            if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
                throw new Error(`A project named '${name}' already exists.`);
            }
            throw err;
        }
    }

    public listOwnedProjects(ownerId: string): Project[] {
        const stmt = this.db.prepare(`SELECT p.*, ${this.linkColumns} FROM projects p
          LEFT JOIN sync_state s ON s.projectId=p.id WHERE ownerId=? AND COALESCE(s.revoked,0)=0 ORDER BY updatedAt DESC`);
        return stmt.all(this.server, this.server, ownerId) as Project[];
    }

    /** remoteProjectId only for the current server; otherServer names the server of any other link. */
    private readonly linkColumns = `CASE WHEN s.server=? THEN s.remoteProjectId END AS remoteProjectId,
          CASE WHEN s.server<>? THEN s.server END AS otherServer, COALESCE(s.mainFile,'main.tex') AS mainFile`;

    public getProject(id: string): Project | undefined {
        const stmt = this.db.prepare(`SELECT p.*, ${this.linkColumns} FROM projects p LEFT JOIN sync_state s
          ON s.projectId=p.id WHERE p.id=? AND COALESCE(s.revoked,0)=0`);
        return stmt.get(this.server, this.server, id) as Project | undefined;
    }

    public deleteProject(id: string): void {
        const stmt = this.db.prepare('DELETE FROM projects WHERE id = ?');
        stmt.run(id);
    }

    syncState(id: string): SyncState | undefined {
        const row = this.db.prepare('SELECT state FROM sync_state WHERE projectId=? AND revoked=0 AND server=?')
            .get(id, this.server) as {state:string} | undefined;
        return row && JSON.parse(row.state);
    }

    saveSync(id: string, state: SyncState) {
        // An existing link is only updated for its own server and remote project; it is never re-pointed.
        const result = this.db.prepare(`INSERT INTO sync_state(projectId,remoteProjectId,mainFile,state,server) VALUES(?,?,?,?,?)
            ON CONFLICT(projectId) DO UPDATE SET mainFile=excluded.mainFile,state=excluded.state
            WHERE sync_state.server=excluded.server AND sync_state.remoteProjectId=excluded.remoteProjectId`)
            .run(id, state.remoteProjectId, state.mainFile, JSON.stringify(state), this.server);
        if (result.changes !== 1) throw new Error('This project is synchronized with another server.');
    }

    updateRole(id: string, role: Project['role']) {
        this.db.prepare('UPDATE projects SET role=? WHERE id=?').run(role, id);
    }

    revoke(id: string) { this.db.prepare('UPDATE sync_state SET revoked=1 WHERE projectId=? AND server=?').run(id, this.server); }

    registerDownload(id: string, name: string, username: string, role: Project['role'], state: SyncState) {
        this.db.transaction(() => {
            this.createProject(id, this.downloadName(name), username);
            this.updateRole(id, role);
            this.saveSync(id, state);
        })();
    }

    private downloadName(name: string): string {
        let candidate = name;
        for (let n = 2; this.db.prepare('SELECT 1 FROM projects WHERE name=?').get(candidate); n++) {
            const suffix = ' (' + n + ')';
            candidate = name.slice(0, 100 - suffix.length) + suffix;
        }
        return candidate;
    }
}
