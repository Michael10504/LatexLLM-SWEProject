import Database from 'better-sqlite3';
import { Project } from './types';
import type { SyncState } from './syncEngine';

export class ProjectRepository {
    private db: Database.Database;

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
        const stmt = this.db.prepare(`SELECT p.*, s.remoteProjectId, COALESCE(s.mainFile,'main.tex') AS mainFile FROM projects p
          LEFT JOIN sync_state s ON s.projectId=p.id WHERE ownerId=? AND COALESCE(s.revoked,0)=0 ORDER BY updatedAt DESC`);
        return stmt.all(ownerId) as Project[];
    }

    public getProject(id: string): Project | undefined {
        const stmt = this.db.prepare(`SELECT p.*, s.remoteProjectId, COALESCE(s.mainFile,'main.tex') AS mainFile FROM projects p LEFT JOIN sync_state s
          ON s.projectId=p.id WHERE p.id=? AND COALESCE(s.revoked,0)=0`);
        return stmt.get(id) as Project | undefined;
    }

    public deleteProject(id: string): void {
        const stmt = this.db.prepare('DELETE FROM projects WHERE id = ?');
        stmt.run(id);
    }

    syncState(id: string): SyncState | undefined {
        const row = this.db.prepare('SELECT state FROM sync_state WHERE projectId=? AND revoked=0').get(id) as {state:string} | undefined;
        return row && JSON.parse(row.state);
    }

    saveSync(id: string, state: SyncState) {
        this.db.prepare(`INSERT INTO sync_state(projectId,remoteProjectId,mainFile,state) VALUES(?,?,?,?)
            ON CONFLICT(projectId) DO UPDATE SET mainFile=excluded.mainFile,state=excluded.state`)
            .run(id, state.remoteProjectId, state.mainFile, JSON.stringify(state));
    }

    updateRole(id: string, role: Project['role']) {
        this.db.prepare('UPDATE projects SET role=? WHERE id=?').run(role, id);
    }

    revoke(id: string) { this.db.prepare('UPDATE sync_state SET revoked=1 WHERE projectId=?').run(id); }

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
