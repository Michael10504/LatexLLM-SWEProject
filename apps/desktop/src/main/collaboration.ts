import { randomUUID } from 'node:crypto';
import type { registerIntegration } from './integration';
import type { FileStore } from './FileStore';
import type { ProjectRepository } from './ProjectRepository';
import type { RemoteProject, SyncEvent, Tree } from '../shared/sync';
import type { VersionSummary } from '../shared/versions';
import { createVersion, getVersion, listVersions } from './versionService';
import { changes } from './merge';
import { inOrder } from './metadataFiles';
import { SyncEngine } from './syncEngine';
import { SyncEventsClient } from './syncEventsClient';
import { buildShareLink, parseShareLink, sameServer } from './shareLinks';
import { LOCAL_ONLY_BLOCKED } from './integration';

function segment(value: string): string {
    if (typeof value !== 'string' || !value || value === '.' || value === '..') throw new Error('Invalid identifier.');
    return encodeURIComponent(value);
}

export function registerCollaboration(auth: ReturnType<typeof registerIntegration>, repo: ProjectRepository,
    files: FileStore, emit: (event: SyncEvent) => void) {
    let active: string | null = null;
    let disconnected = false;
    repo.bindServer(auth.serverBaseUrl);
    const elsewhere = (id: string) => {
        const server = repo.otherServer(id);
        return server && 'This project is synchronized with ' + server + ', not the server this app uses now. '
            + 'You can still edit it on this device. To sync it, set LTX_SERVER_URL back to that server and restart the app.';
    };
    const events = new SyncEventsClient(auth.socket, event => {
        if (event.type === 'DISCONNECTED') disconnected = true;
        if (event.type === 'HELLO') disconnected = false;
        if (event.role) repo.updateRole(event.projectId, event.role);
        if (event.reason === 'ROLE_DOWNGRADED') repo.updateRole(event.projectId, 'VIEWER');
        if (event.reason === 'SESSION_INVALIDATED') { auth.invalidate(); return; }
        if (event.reason === 'ACCESS_REVOKED' || event.reason === 'PROJECT_DELETED') {
            repo.revoke(event.projectId);
            active = null;
            events.stop();
        }
        emit(event);
    });
    const connect = () => {
        events.stop();
        disconnected = false;
        if (!active || !auth.online()) return;
        const project = auth.project(active);
        if (project.remoteProjectId) events.open(active, project.remoteProjectId);
    };
    auth.onIdentityChange(() => { active = null; events.stop(); });
    auth.onPrivacyChange(connect);
    const engine = (id: string) => {
        const state = repo.syncState(auth.project(id).id);
        if (!state) throw new Error(elsewhere(id) || 'Upload the project first.');
        return new SyncEngine(id, state, files, updated => {
            auth.project(id);
            repo.saveSync(id, updated);
        }, async (route, method, body) => {
            try {
                const result = await auth.request(route, method, body);
                auth.project(id);
                return result;
            } catch (error) {
                if ((error as {status:number}).status === 403 && route.endsWith('/push')) {
                    repo.updateRole(id, 'VIEWER');
                    emit({ type: 'ROLE_UPDATED', projectId: id, role: 'VIEWER' });
                }
                throw error;
            }
        });
    };
    const status = (id: string) => {
        const { role } = auth.project(id);
        const state = repo.syncState(id);
        return { remoteProjectId: state?.remoteProjectId ?? null, otherServer: repo.otherServer(id), role, online: auth.online(), baseRev: state?.baseRev ?? 0,
            mainFile: state?.mainFile ?? 'main.tex', conflicts: state?.pull?.conflicts ?? [],
            dirty: !!state && (!!state.pending || changes(state.base, files.scan(id, state.mainFile)).length > 0) };
    };
    const remoteProjects = async (): Promise<RemoteProject[]> => (await auth.request('/projects')).projects;
    auth.handle('sync:dashboard', async () => {
        const username = auth.requireUser();
        if (!auth.online()) return { projects: [], invitations: [], online: false };
        const [projects, inbox] = await Promise.all([remoteProjects(), auth.request('/invitations')]);
        for (const local of repo.listOwnedProjects(username)) {
            if (!local.remoteProjectId) continue;
            const remote = projects.find(item => item.id === local.remoteProjectId);
            if (remote) {
                repo.updateRole(local.id, remote.role);
                if (active === local.id && remote.role !== local.role) emit({projectId: local.id, type:'ROLE_UPDATED', role:remote.role});
            } else {
                repo.revoke(local.id);
                if (active === local.id) {
                    active = null;
                    events.stop();
                    emit({projectId:local.id, type:'FORCE_DISCONNECT', reason:'ACCESS_REVOKED'});
                }
            }
        }
        return { projects, invitations: inbox.invitations, online: true };
    });
    auth.handle('sync:download', (_, remoteId: string) => inOrder('download:' + remoteId, async () => {
        const username = auth.requireUser();
        const remote = (await remoteProjects()).find(item => item.id === remoteId);
        if (!remote) throw new Error('Project is unavailable.');
        if (repo.listOwnedProjects(username).some(local => local.remoteProjectId === remoteId)) return;
        const snapshot = await auth.request('/projects/' + segment(remoteId) + '/snapshot');
        const id = 'proj_' + randomUUID();
        const mainFile = files.syncPath(id, snapshot.mainFile, snapshot.mainFile);
        const base: Tree = {};
        for (const file of snapshot.files) {
            const path = files.syncPath(id, file.path, mainFile);
            if (Object.hasOwn(base, path)) throw new Error('Duplicate snapshot path.');
            base[path] = file.content;
        }
        if (!(mainFile in base)) throw new Error('Snapshot lacks its main file.');
        files.validateTree(id, mainFile, base);
        try {
            files.applyTree(id, mainFile, {}, base);
            repo.registerDownload(id, remote.name, username, remote.role, {
                remoteProjectId: remoteId, baseRev: snapshot.headRev, mainFile, base
            });
        } catch (error) {
            files.deleteProjectFiles(id);
            throw error;
        }
    }));
    auth.handle('sync:upload', (_, id) => inOrder(id, async () => {
        const project = auth.project(id, true, true);
        if (project.remoteProjectId) return;
        const other = elsewhere(id);
        if (other) throw new Error(other);
        const mainFile = project.mainFile ?? 'main.tex';
        const base = files.scan(id, mainFile);
        if (!(mainFile in base)) throw new Error('Main file is missing.');
        const result = await auth.request('/projects', 'POST', { name: project.name, mainFile,
            files: Object.entries(base).map(([path, content]) => ({ path, content })) });
        auth.project(id);
        repo.saveSync(id, { remoteProjectId: result.id, baseRev: result.headRev, mainFile, base });
    }));
    auth.handle('sync:open', (_, id) => { if (id !== null) auth.project(id); active = id; connect(); });
    auth.handle('sync:status', (_, id) => status(id));
    auth.handle('sync:push', (_, id) => inOrder(id, async () => {
        auth.project(id, true);
        await engine(id).push();
        return status(id);
    }));
    auth.handle('sync:pull', (_, id) => inOrder(id, async () => {
        const e = engine(id);
        if (auth.project(id).role === 'VIEWER') delete e.state.pending;
        await e.pull();
        return status(id);
    }));
    auth.handle('sync:resolve', (_, { id, path, choice, content }) => inOrder(id, async () => {
        auth.project(id, choice !== 'remote');
        engine(id).resolve(path, choice, content);
        return status(id);
    }));
    const ownerRoute = (id: string) => {
        const project = auth.project(id, false, true);
        if (!project.remoteProjectId) throw new Error('Upload the project before sharing.');
        return '/projects/' + segment(project.remoteProjectId);
    };
    auth.handle('sync:sharing', async (_, id) => {
        const route = ownerRoute(id);
        const [people, invites, links] = await Promise.all([auth.request(route + '/members'), auth.request(route + '/invitations'),
            auth.request(route + '/links')]);
        return { members: people.members, invitations: invites.invitations.filter((i: {status:string}) => i.status === 'PENDING'),
            links: links.links };
    });
    // Share links (SCRUM-55/56). The full link exists only in this answer: the server stores a hash.
    auth.handle('sync:createLink', async (_, {id, role}) => {
        const result = await auth.request(ownerRoute(id) + '/links', 'POST', {role});
        return { link: result.link, url: buildShareLink(auth.serverBaseUrl, result.token) };
    });
    auth.handle('sync:revokeLink', (_, {id, linkId}) =>
        auth.request(ownerRoute(id) + '/links/' + segment(linkId), 'DELETE'));
    auth.handle('sync:joinLink', async (_, raw) => {
        const link = parseShareLink(raw);
        if (!link) throw new Error('This is not a valid share link.');
        if (auth.localOnly()) throw new Error(LOCAL_ONLY_BLOCKED);
        if (!sameServer(link.origin, auth.serverBaseUrl)) {
            throw new Error('This link is for the server ' + link.origin + ', but this app uses ' + new URL(auth.serverBaseUrl).origin
                + '. Set LTX_SERVER_URL to the server your team uses, then restart the app and open the link again.');
        }
        if (!auth.signedIn()) throw new Error('Sign in to open this share link.');
        return auth.request('/links/accept', 'POST', { token: link.token });
    });
    auth.handle('sync:invite', (_, {id, username, role}) => auth.request(ownerRoute(id) + '/invite', 'POST', {username, role}));
    auth.handle('sync:invitation', (_, {id, invitationId, update}) =>
        auth.request(ownerRoute(id) + '/invitations/' + segment(invitationId), 'PATCH', update));
    auth.handle('sync:member', (_, {id, username, role}) =>
        auth.request(ownerRoute(id) + '/members/' + segment(username), role === null ? 'DELETE' : 'PUT', role === null ? undefined : {role}));
    auth.handle('sync:respond', (_, {remoteId, invitationId, accept}) =>
        auth.request('/projects/' + segment(remoteId) + '/invitations/' + segment(invitationId), 'PATCH', { status: accept ? 'ACCEPTED' : 'DECLINED' }));

    const pushForVersion = async (e: SyncEngine) => {
        await e.push();
        const head = await auth.request(e.route + '/head');
        if (head.headRev !== e.state.baseRev) throw new Error('Remote changes available. Pull first.');
    };
    const summary = (v: any, projectId: string, relativePath: string): VersionSummary => ({
        id: v.id, projectId, relativePath, label: v.message || v.trigger, authorId: v.authorId,
        createdAt: Date.parse(v.createdAt), number: v.number, rev: v.rev
    });
    auth.handle('versions:create', (_, data) => inOrder(data.projectId, async () => {
        const p = auth.project(data.projectId, true);
        if (!p.remoteProjectId || !auth.online() || (active === p.id && disconnected)) return createVersion(files.getProjectPath(p.id), { ...data, authorId: auth.requireUser() });
        const e = engine(p.id);
        await pushForVersion(e);
        const result = await auth.request(e.route + '/versions', 'POST', { message: data.label });
        return summary(result.version, p.id, data.relativePath);
    }));
    auth.handle('versions:list', async (_, { projectId, relativePath }) => {
        const p = auth.project(projectId);
        if (!p.remoteProjectId || !auth.online() || (active === p.id && disconnected)) return listVersions(files.getProjectPath(p.id), relativePath);
        const result = await auth.request(engine(p.id).route + '/versions');
        return result.versions.map((v: unknown) => summary(v, p.id, relativePath ?? p.mainFile));
    });
    auth.handle('versions:inspect', (_, { projectId, versionId }) =>
        auth.request(engine(projectId).route + '/versions/' + segment(versionId)));
    auth.handle('versions:get', async (_, { projectId, versionId, relativePath }) => {
        const p = auth.project(projectId);
        if (!p.remoteProjectId || versionId.startsWith('v_')) return getVersion(files.getProjectPath(p.id), versionId);
        const key = relativePath ?? p.mainFile!;
        const version = await auth.request(engine(p.id).route + '/versions/' + segment(versionId) + '?path=' + encodeURIComponent(key));
        return { ...summary(version, p.id, key), content: version.file.content, files: version.files.map((f: {path:string}) => f.path) };
    });
    auth.handle('versions:restore', (_, {projectId, versionId, relativePath, server}) => inOrder(projectId, async () => {
        const p = auth.project(projectId, true);
        if (!server) return getVersion(files.getProjectPath(p.id), versionId);
        const e = engine(p.id);
        await pushForVersion(e); // include local edits in the automatic pre-restore snapshot
        await auth.request(e.route + '/versions/' + segment(versionId) + '/restore', 'POST', { path: relativePath });
        await e.pull();
        return { server: true, status: status(p.id) };
    }));
    return () => { active = null; events.stop(); };
}
