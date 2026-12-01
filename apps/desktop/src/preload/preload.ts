import { contextBridge, ipcRenderer } from 'electron';
import type { AiRequest, AiEvent, IntegrationApi } from '../shared/integration';
import type { VersionApi } from '../shared/versions';
import type { SyncApi, SyncEvent } from '../shared/sync';

const integration: IntegrationApi = {
    auth: {
        register: (username, password) => ipcRenderer.invoke('auth:register', { username, password }),
        login: (username, password) => ipcRenderer.invoke('auth:login', { username, password }),
        logout: () => ipcRenderer.invoke('auth:logout'),
        devLogin: () => ipcRenderer.invoke('auth:devLogin')
        ,restore: () => ipcRenderer.invoke('auth:restore')
    },
    privacy: { get: () => ipcRenderer.invoke('privacy:get'), set: value => ipcRenderer.invoke('privacy:set', value) },
    localAI: {
        run: (request: AiRequest) => ipcRenderer.invoke('ai:run', request),
        cancel: id => ipcRenderer.invoke('ai:cancel', id),
        info: () => ipcRenderer.invoke('ai:info'),
        onEvent: callback => {
            const listener = (_event: unknown, frame: AiEvent) => callback(frame);
            ipcRenderer.on('ai:event', listener);
            return () => ipcRenderer.removeListener('ai:event', listener);
        }
    },
    cloud: {
        settings: () => ipcRenderer.invoke('cloud:settings'),
        saveSettings: value => ipcRenderer.invoke('cloud:saveSettings', value),
        deleteSettings: () => ipcRenderer.invoke('cloud:deleteSettings'),
        summarize: () => ipcRenderer.invoke('cloud:summarize'),
        onEvent: callback => {
            const listener = (_event: unknown, event: Parameters<typeof callback>[0]) => callback(event);
            ipcRenderer.on('cloud:event', listener);
            return () => ipcRenderer.removeListener('cloud:event', listener);
        }
    }
};
contextBridge.exposeInMainWorld('integration', integration);

const sync: SyncApi = {
    dashboard: () => ipcRenderer.invoke('sync:dashboard'),
    download: id => ipcRenderer.invoke('sync:download', id),
    upload: id => ipcRenderer.invoke('sync:upload', id),
    open: id => ipcRenderer.invoke('sync:open', id),
    status: id => ipcRenderer.invoke('sync:status', id),
    pull: id => ipcRenderer.invoke('sync:pull', id),
    push: id => ipcRenderer.invoke('sync:push', id),
    resolve: (id, path, choice, content) => ipcRenderer.invoke('sync:resolve', {id, path, choice, content}),
    sharing: id => ipcRenderer.invoke('sync:sharing', id),
    invite: (id, username, role) => ipcRenderer.invoke('sync:invite', {id, username, role}),
    invitation: (id, invitationId, update) => ipcRenderer.invoke('sync:invitation', {id, invitationId, update}),
    member: (id, username, role) => ipcRenderer.invoke('sync:member', {id, username, role}),
    respond: (remoteId, invitationId, accept) => ipcRenderer.invoke('sync:respond', {remoteId, invitationId, accept}),
    createLink: (id, role) => ipcRenderer.invoke('sync:createLink', {id, role}),
    revokeLink: (id, linkId) => ipcRenderer.invoke('sync:revokeLink', {id, linkId}),
    joinLink: link => ipcRenderer.invoke('sync:joinLink', link),
    takeLink: () => ipcRenderer.invoke('share:take'),
    onLink: callback => {
        const listener = () => callback();
        ipcRenderer.on('share:pending', listener);
        return () => ipcRenderer.removeListener('share:pending', listener);
    },
    onEvent: callback => {
        const listener = (_: unknown, event: SyncEvent) => callback(event);
        ipcRenderer.on('sync:event', listener);
        return () => ipcRenderer.removeListener('sync:event', listener);
    }
};
contextBridge.exposeInMainWorld('sync', sync);

const versions: VersionApi = {
    inspectVersion: data => ipcRenderer.invoke('versions:inspect', data),
    createVersion: data => ipcRenderer.invoke('versions:create', data),
    listVersions: data => ipcRenderer.invoke('versions:list', data),
    getVersion: data => ipcRenderer.invoke('versions:get', data),
    restoreVersion: data => ipcRenderer.invoke('versions:restore', data)
};

contextBridge.exposeInMainWorld('electronAPI', {
    ...versions,
    writeRecovery: (data: { projectId: string; relativePath: string; content: string }) => ipcRenderer.invoke('recovery:write', data),
    checkRecovery: (data: { projectId: string }) => ipcRenderer.invoke('recovery:check', data),
    clearRecovery: (data: { projectId: string; relativePath?: string }) => ipcRenderer.invoke('recovery:clear', data),
    ping: () => ipcRenderer.invoke('ping-main'),
    createProject: (data: { name: string; ownerId: string }) => ipcRenderer.invoke('create-project', data),
    listProjects: (data: { ownerId: string }) => ipcRenderer.invoke('list-projects', data),
    deleteProject: (data: { id: string }) => ipcRenderer.invoke('delete-project', data),
    readFile: (data: { projectId: string; relativePath: string }) => ipcRenderer.invoke('read-file', data),
    saveFile: (data: { projectId: string; relativePath: string; content: string }) => ipcRenderer.invoke('save-file', data),
    getStorageStats: (data: { projectId: string }) => ipcRenderer.invoke('get-storage-stats', data)
});

// WS-3 (compile + preview). A sandboxed preload cannot require @latexllm/compile-service, so the channel
// names are copied here; they must match WS3_CHANNELS in packages/compile-service/src/ipc/compileIpc.ts.
contextBridge.exposeInMainWorld('ws3', {
    validateProposal: (id: string, file: string, content: string) => ipcRenderer.invoke('ws3:validateProposal', id, file, content),
    compile: (projectId: string) => ipcRenderer.invoke('ws3:compile', projectId),
    cancel: (projectId: string) => ipcRenderer.invoke('ws3:cancel', projectId),
    getLatestLog: (projectId: string) => ipcRenderer.invoke('ws3:getLatestLog', projectId),
    getPdf: (projectId: string) => ipcRenderer.invoke('ws3:getPdf', projectId),
    getFirstError: (projectId: string) => ipcRenderer.invoke('ws3:getFirstError', projectId),
    validatePatch: (projectId: string, targetFile: string, patchedContent: string) => ipcRenderer.invoke('ws3:validatePatch', projectId, targetFile, patchedContent),
    cancelValidation: (projectId: string) => ipcRenderer.invoke('ws3:cancelValidation', projectId),
    resolveLogClick: (projectId: string, entry: unknown) => ipcRenderer.invoke('ws3:resolveLogClick', projectId, entry),
    info: () => ipcRenderer.invoke('ws3:info'),
    projectOpened: (projectId: string) => ipcRenderer.send('ws3:projectOpened', projectId)
});
    
