import type { Role } from './integration';

export interface RemoteProject { id: string; name: string; mainFile: string; role: Role }
export interface Invitation { id: string; projectId: string; projectName?: string; inviteeId: string; inviterId: string; role: Role; status: string }
export interface Member { username: string; role: Role }
export interface ShareLinkInfo { id: string; role: Role; createdBy: string; createdAt: string; useCount: number }
export interface JoinResult { projectId: string; projectName: string; role: Role; joined: boolean }
export type Tree = Record<string, string>;
export type Change = { op: 'delete'; path: string } | { op: 'upsert'; path: string; content: string };
export interface Conflict { path: string; local: string | null; remote: string | null; text: boolean }
export interface SyncStatus {
    remoteProjectId: string | null; otherServer: string | null; baseRev: number; role: Role; mainFile: string;
    online: boolean; dirty: boolean; conflicts: Conflict[];
}
export interface SyncEvent {
    projectId: string; type: 'HELLO' | 'REVISION' | 'ROLE_UPDATED' | 'FORCE_DISCONNECT' | 'DISCONNECTED';
    role?: Role; headRev?: number; rev?: number; reason?: string; kind?: string; by?: string; ts?: string; paths?: string[];
}
export interface SyncApi {
    dashboard(): Promise<{ projects: RemoteProject[]; invitations: Invitation[]; online: boolean }>;
    download(remoteId: string): Promise<void>;
    upload(id: string): Promise<void>;
    open(id: string | null): Promise<void>;
    status(id: string): Promise<SyncStatus>;
    pull(id: string): Promise<SyncStatus>;
    push(id: string): Promise<SyncStatus>;
    resolve(id: string, path: string, choice: 'local' | 'remote' | 'merged', content?: string): Promise<SyncStatus>;
    sharing(id: string): Promise<{ members: Member[]; invitations: Invitation[]; links: ShareLinkInfo[] }>;
    createLink(id: string, role: Role): Promise<{ link: ShareLinkInfo; url: string }>;
    revokeLink(id: string, linkId: string): Promise<void>;
    joinLink(link: string): Promise<JoinResult>;
    /** Returns the link that opened or re-focused the app, once; null if none. */
    takeLink(): Promise<string | null>;
    onLink(callback: () => void): () => void;
    invite(id: string, username: string, role: Role): Promise<void>;
    invitation(id: string, invitationId: string, update: { status?: string; role?: Role }): Promise<void>;
    member(id: string, username: string, role: Role | null): Promise<void>;
    respond(remoteId: string, invitationId: string, accept: boolean): Promise<void>;
    onEvent(callback: (event: SyncEvent) => void): () => void;
}
