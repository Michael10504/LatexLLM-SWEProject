import { EditorView, basicSetup } from 'codemirror';
import { Compartment, EditorState } from '@codemirror/state';
import { applyAtomicChanges } from './assistant/atomic';
export { applyAtomicChanges } from './assistant/atomic';
import { StreamLanguage, type StreamParser } from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { AuthClient, type AuthUser } from './AuthClient';
import { mountAssistant } from './assistant/panel';
import { VersionHistoryPanel } from './versionHistory';
import { remoteDashboard, resolveConflicts, showSharing } from './collaborationUI';
import type { SyncStatus } from '../shared/sync';

const authClient = new AuthClient();
let currentUser: AuthUser | null = null;
let isRegisterMode = false;
let hasUnsavedChanges = false; // Tracks modified document buffer status for UC-03
let activeProjectId: string | null = null;
let sourceRevision = 0;
let activeEditor: EditorView | null = null;
let activeRole = 'OWNER';
const permissions = new Compartment();
let syncState: SyncStatus | undefined;
let headRev = 0;
let disconnected = false;
let syncing = false;
let activeName = '';
let listGeneration = 0;
let activeFile = 'main.tex'; // file shown in the editor (relative to the project folder)
const editorContainer = document.getElementById('editor-view') as HTMLDivElement;

// Project elements
const projectOverlay = document.getElementById('project-overlay') as HTMLDivElement;
const projectList = document.getElementById('project-list') as HTMLDivElement;
const newProjectNameInput = document.getElementById('new-project-name') as HTMLInputElement;
const createProjectBtn = document.getElementById('create-project-btn') as HTMLButtonElement;
const projectError = document.getElementById('project-error') as HTMLDivElement;



// DOM Elements
const authOverlay = document.getElementById('auth-overlay') as HTMLDivElement;
const authTitle = document.getElementById('auth-title') as HTMLHeadingElement;
const authError = document.getElementById('auth-error') as HTMLDivElement;
const usernameInput = document.getElementById('username-input') as HTMLInputElement;
const passwordInput = document.getElementById('password-input') as HTMLInputElement;
const authSubmitBtn = document.getElementById('auth-submit-btn') as HTMLButtonElement;
const authToggleBtn = document.getElementById('auth-toggle-btn') as HTMLButtonElement;
const userStatus = document.getElementById('user-status') as HTMLSpanElement;
const logoutBtn = document.getElementById('logout-btn') as HTMLButtonElement;
const versionPanel = new VersionHistoryPanel({
    getContext: () => ({ projectId: activeProjectId, relativePath: activeFile, role: activeRole }),
    getContent: () => activeEditor?.state.doc.toString() ?? '',
    createMilestone: label => saveNow(label),
    serverRestore: async (versionId, relativePath) => {
        await runSync(async id => {
            const result = await window.electronAPI.restoreVersion({ projectId: id, versionId, relativePath, server: true });
            if (!('server' in result)) throw new Error('Server restore unavailable.');
            return result.status;
        }, true);
    },
    restore: async (content, label) => {
        if (!activeEditor || activeRole === 'VIEWER') return;
        applyAtomicChanges(activeEditor, [{ from: 0, to: activeEditor.state.doc.length, insert: content }]);
        await saveNow('Restored: ' + label);
        activeEditor?.focus();
    }
});

const privacyBadge = document.getElementById('local-only-global-badge') as HTMLButtonElement;
const privacyToggle = document.getElementById('local-only') as HTMLInputElement;
const privacyStatus = document.getElementById('privacy-status')!;
let isLocalOnlyMode: boolean | undefined;

window.addEventListener('privacy:changed', (event: Event) => {
    const enabled = (event as CustomEvent<{ localOnly: boolean }>).detail?.localOnly;
    if (typeof enabled !== 'boolean') return;
    isLocalOnlyMode = enabled;
    privacyBadge.textContent = enabled ? '● Local Only: ACTIVE' : '○ Online Mode';
    privacyBadge.setAttribute('aria-pressed', String(enabled));
    privacyBadge.title = enabled ? 'Turn off Local Only mode' : 'Turn on Local Only mode';
    privacyToggle.checked = enabled;
    privacyStatus.textContent = enabled ? 'External requests blocked' : 'Online functions available';
    if (activeProjectId) { void refreshStatus(); void versionPanel.refresh(); }
    else if (currentUser) void renderProjectList();
});

// Both controls wait for the main process to confirm the persisted setting.
async function syncPrivacyMode(enabled?: boolean): Promise<void> {
    privacyBadge.disabled = privacyToggle.disabled = true;
    try {
        const state = enabled === undefined
            ? await window.integration.privacy.get()
            : await window.integration.privacy.set(enabled);
        window.dispatchEvent(new CustomEvent('privacy:changed', { detail: state }));
    } catch (error) {
        if (isLocalOnlyMode === undefined) privacyBadge.textContent = 'Privacy setting unavailable';
        else privacyToggle.checked = isLocalOnlyMode;
        privacyStatus.textContent = String(error);
    } finally {
        privacyBadge.disabled = false;
        privacyToggle.disabled = isLocalOnlyMode === undefined;
    }
}

privacyBadge.addEventListener('click', () => void syncPrivacyMode(
    isLocalOnlyMode === undefined ? undefined : !isLocalOnlyMode
));
privacyToggle.addEventListener('change', () => void syncPrivacyMode(privacyToggle.checked));

function enterApp(user: AuthUser): void {
    currentUser = user;
    authOverlay.style.display = 'none';
    projectOverlay.style.display = 'flex';
    renderProjectList();
    userStatus.innerText = `User: ${user.username}`;
    logoutBtn.style.display = 'inline-block';
    void openPendingLink();
}

// ---- Share links (SCRUM-55/56, FR-09.2) ------------------------------------
// A clicked link waits in the main process until someone is signed in.
const ipcMessage = (error: unknown) => String(error instanceof Error ? error.message : error)
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
function showShareResult(message: string) {
    if (activeProjectId) window.alert(message);
    else projectError.textContent = message;
}
async function joinShareLink(link: string) {
    showShareResult('Opening share link…');
    try {
        const result = await window.sync.joinLink(link);
        showShareResult(result.joined
            ? `Joined "${result.projectName}" as ${result.role}. Choose Download below to get a local copy.`
            : `You already have access to "${result.projectName}" as ${result.role}.`);
        if (!activeProjectId) await renderProjectList();
    } catch (error) {
        showShareResult(ipcMessage(error));
    }
}
async function openPendingLink() {
    if (!currentUser) return;
    const link = await window.sync.takeLink().catch(() => null);
    if (link) await joinShareLink(link);
}
window.sync.onLink(() => {
    if (currentUser) void openPendingLink();
    else authError.textContent = 'Sign in to open the share link.';
});
const joinLinkInput = document.getElementById('join-link-input') as HTMLInputElement;
const joinLinkBtn = document.getElementById('join-link-btn') as HTMLButtonElement;
joinLinkBtn.addEventListener('click', async () => {
    const link = joinLinkInput.value.trim();
    if (!link) { projectError.textContent = 'Paste a share link first.'; return; }
    joinLinkBtn.disabled = true;
    try { await joinShareLink(link); joinLinkInput.value = ''; }
    finally { joinLinkBtn.disabled = false; }
});

authToggleBtn?.addEventListener('click', () => {
    isRegisterMode = !isRegisterMode;
    authTitle.innerText = isRegisterMode ? 'Register Account' : 'Login';
    authSubmitBtn.innerText = isRegisterMode ? 'Create Account' : 'Sign In';
    authToggleBtn.innerText = isRegisterMode ? 'Already have an account? Login' : 'Need an account? Register';
    authError.innerText = '';
});

authSubmitBtn?.addEventListener('click', async () => {
    const username = usernameInput.value.trim();
    const password = passwordInput.value;
    if (username.length < 3 || username.length > 32) { authError.innerText = 'Username must be between 3 and 32 characters.'; return; }
    if (password.length < 8) { authError.innerText = 'Password must be at least 8 characters.'; return; }
    authError.innerText = 'Connecting...';
    if (isRegisterMode) {
        const result = await authClient.register(username, password);
        if (!result.success) { authError.innerText = result.message || 'Registration failed.'; return; }
        isRegisterMode = false;
    }
    const result = await authClient.login(username, password);
    if (!result.success || !result.user) { authError.innerText = result.message || 'Invalid username or password.'; return; }
    enterApp(result.user);
    passwordInput.value = '';
});

// Logout Handler with UC-03 Unsaved Changes Check
logoutBtn?.addEventListener('click', async () => {
    const discard = hasUnsavedChanges || recoveredBuffers.size > 0;
    if (discard) {
        const confirmLogout = window.confirm('You have unsaved changes in your document. Are you sure you want to log out without saving?');
        if (!confirmLogout) return;
    }

    stopAutosaveDaemon();
    try {
        await pendingSave;
        if (discard && activeProjectId) await window.electronAPI.clearRecovery({ projectId: activeProjectId });
        if (currentUser) await authClient.logout();
    } catch (error) {
        startAutosaveDaemon();
        window.alert(String(error));
        return;
    }
    resetWorkspace();
    currentUser = null;
    userStatus.innerText = 'User: Not Logged In';
    logoutBtn.style.display = 'none';
    authOverlay.style.display = 'flex';
    projectOverlay.style.display = 'none';
});

function resetWorkspace() {
    stopAutosaveDaemon();
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) d.close();
    recoveredBuffers.clear();
    isRecoveryDirty = false;

    hasUnsavedChanges = false;
    activeProjectId = null;
    syncState = undefined;
    syncing = false;
    disconnected = false;
    headRev = 0;
    document.getElementById('sync-toolbar')!.hidden = true;
    document.getElementById('remote-projects')!.replaceChildren();
    versionPanel.setProjectOpen(false);
    sourceRevision++;
    window.dispatchEvent(new Event('editor:changed'));
    activeEditor?.destroy();
    activeEditor = null;
    editorContainer.innerHTML = '';
    window.dispatchEvent(new CustomEvent('app:projectClosed')); // WS-3 compile panel
}

//Project Handling
async function renderProjectList() {
    if (!currentUser) return;

    projectList.innerHTML = '<div class="empty-state">Loading...</div>';
    const user = currentUser;
    const generation = ++listGeneration;
    const valid = () => user === currentUser && generation === listGeneration && !activeProjectId;
    let projects: Project[];
    try {
        projects = await window.electronAPI.listProjects({ ownerId: user.username });
    } catch (error) {
        console.error('Failed to list projects:', error);
        if (currentUser === user) {
            projectList.innerHTML = isLocalOnlyMode
                ? '<div class="empty-state">Unable to load projects on this device. Local Only mode is active.</div>'
                : '<div class="empty-state">Unable to load projects on this device.</div>';
        }
        return;
    }
    if (!valid()) return;

    if (projects.length === 0) {
        projectList.innerHTML = '<div class="empty-state">No projects found. Create one below.</div>';
        await remoteDashboard(projects, renderProjectList, valid);
        return;
    }

    projectList.innerHTML = '';
    projects.forEach(proj => {
        const item = document.createElement('div');
        item.className = 'project-item';

        // Info section (Click to open)
        const info = document.createElement('div');
        info.className = 'project-info';
        const title = document.createElement('span'); title.className = 'project-name'; title.textContent = proj.name;
        const meta = document.createElement('span'); meta.className = 'project-meta'; meta.textContent = `Role: ${proj.role} | Last updated: ${new Date(proj.updatedAt).toLocaleDateString()}`
            + (proj.otherServer ? ` | Synced with ${proj.otherServer} (not the current server)` : '');
        info.append(title, meta);
        info.addEventListener('click', () => openProject(proj.id, proj.name, proj.role));

        // Actions section (Delete button)
        const actions = document.createElement('div');
        actions.className = 'project-actions';
        actions.id = 'actions-' + proj.id;
        const deleteBtn = document.createElement('button');
        const synced = !!(proj.remoteProjectId || proj.otherServer);
        deleteBtn.innerText = synced ? 'Remove download' : 'Delete';
        deleteBtn.disabled = proj.role !== 'OWNER';
        deleteBtn.addEventListener('click', async (e) => {
            e.stopPropagation(); // Prevent opening the project when clicking delete
            const confirmDelete = window.confirm(synced ? `Remove this device's copy of '${proj.name}', including unsynced edits?`
                : `Permanently delete project '${proj.name}'? This cannot be undone.`);
            if (confirmDelete) {
                await window.electronAPI.deleteProject({ id: proj.id });
                renderProjectList(); // Refresh list
            }
        });
        actions.appendChild(deleteBtn);

        item.appendChild(info);
        item.appendChild(actions);
        projectList.appendChild(item);
    });
    await remoteDashboard(projects, renderProjectList, valid);
}

document.getElementById('refresh-projects')!.onclick = () => void renderProjectList();


const recoveredBuffers = new Map<string, string>();
const AUTOSAVE_INTERVAL_MS = 60_000;
let autosaveTimer: ReturnType<typeof setInterval> | undefined;
let isRecoveryDirty = false;
let pendingSave: Promise<void> | undefined;

function showCrashRecoveryDialog(files: { relativePath: string; savedAt: number }[]): Promise<'recover' | 'discard'> {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', 'Unsaved changes detected');
    dialog.innerHTML = '<h3>Unsaved changes detected</h3><p>These files have recovered edits.</p><ul></ul>'
        + '<button value="discard">Discard</button> <button value="recover" autofocus>Recover Unsaved Changes</button>';
    const list = dialog.querySelector('ul')!;
    for (const file of files) {
        const item = document.createElement('li');
        item.textContent = `${file.relativePath} - autosaved ${new Date(file.savedAt).toLocaleString()}`;
        list.append(item);
    }
    dialog.addEventListener('cancel', event => event.preventDefault());
    document.body.append(dialog);
    return new Promise(resolve => {
        for (const button of dialog.querySelectorAll('button')) {
            button.onclick = () => {
                dialog.close();
                dialog.remove();
                resolve(button.value === 'recover' ? 'recover' : 'discard');
            };
        }
        dialog.showModal();
    });
}

async function openProject(id: string, name: string, role: string) {
    if (projectList.inert) return;
    projectList.inert = true;
    const user = currentUser;
    try {
        await flushSave();
        const state = await window.sync.status(id);
        role = state.role;
        const recovered = role === 'VIEWER' ? [] : await window.electronAPI.checkRecovery({ projectId: id });
        if (user !== currentUser) return;
        let buffers = recovered;
        if (recovered.length && await showCrashRecoveryDialog(recovered) === 'discard') {
            await window.electronAPI.clearRecovery({ projectId: id });
            buffers = [];
        }
        const initial = buffers.find(file => file.relativePath === state.mainFile) ?? buffers[0];
        const file = initial?.relativePath ?? state.mainFile;
        const content = initial?.content ?? await window.electronAPI.readFile({ projectId: id, relativePath: file });
        if (user !== currentUser) return;
        recoveredBuffers.clear();
        for (const buffer of buffers) recoveredBuffers.set(buffer.relativePath, buffer.content);
        activeProjectId = id;
        activeFile = file;
        activeRole = role;
        activeName = name;
        syncState = state;
        headRev = state.baseRev;
        disconnected = false;
        projectOverlay.style.display = 'none';
        userStatus.textContent = `User: ${user?.username} | Project: ${name} | Role: ${role}`;
        initEditor(content);
        versionPanel.setProjectOpen(true);
        startAutosaveDaemon();
        document.getElementById('sync-toolbar')!.hidden = false;
        paintSync();
        await window.sync.open(id);
        window.dispatchEvent(new CustomEvent('app:projectOpened', { detail: { id } }));
    } catch (error) {
        projectError.textContent = String(error);
    } finally {
        projectList.inert = false;
    }
}

function setSaveIndicator(text: string | null, color = '#f1c40f'): void {
    let indicator = document.getElementById('saving-indicator');
    if (!text) {
        indicator?.remove();
        return;
    }
    if (!indicator) {
        indicator = document.createElement('span');
        indicator.id = 'saving-indicator';
        indicator.style.cssText = 'margin-left:12px;font-style:italic;';
        userStatus.append(indicator);
    }
    indicator.textContent = text;
    indicator.style.color = color;
}

const dirtyTrackingExtension = EditorView.updateListener.of(update => {
    if (!update.docChanged) return;
    sourceRevision++;
    window.dispatchEvent(new Event('editor:changed'));
    hasUnsavedChanges = true;
    isRecoveryDirty = true;
    setSaveIndicator('*Unsaved');
    paintSync();
});

function startAutosaveDaemon(): void {
    stopAutosaveDaemon();
    if (!activeProjectId || activeRole === 'VIEWER') return;
    autosaveTimer = setInterval(() => {
        if (!activeProjectId || !activeEditor || !isRecoveryDirty || pendingSave) return;
        const editor = activeEditor;
        isRecoveryDirty = false;
        void window.electronAPI.writeRecovery({
            projectId: activeProjectId, relativePath: activeFile, content: editor.state.doc.toString()
        }).catch(error => {
            console.error('Shadow autosave failed:', error);
            if (activeEditor === editor && hasUnsavedChanges) isRecoveryDirty = true;
        });
    }, AUTOSAVE_INTERVAL_MS);
}

function stopAutosaveDaemon(): void {
    clearInterval(autosaveTimer);
    autosaveTimer = undefined;
}

// Recovery can contain accepted drafts for files that have not been opened yet.
// Include them in project-wide synchronization before a pull can replace their disk copies.
async function flushRecoveredFiles(id: string, openFile: string) {
    if (activeRole === 'VIEWER') return;
    for (const [relativePath, content] of recoveredBuffers) {
        if (relativePath === openFile) continue;
        if (id !== activeProjectId) throw new Error('Project changed during save.');
        await window.electronAPI.saveFile({projectId: id, relativePath, content});
        await window.electronAPI.clearRecovery({projectId: id, relativePath});
        if (id === activeProjectId) recoveredBuffers.delete(relativePath);
    }
}

function saveNow(versionLabel?: string): Promise<void> {
    if (!activeEditor || !activeProjectId || !currentUser || activeRole === 'VIEWER') return Promise.resolve();
    const editor = activeEditor;
    const doc = editor.state.doc;
    const file = { projectId: activeProjectId, relativePath: activeFile };
    const authorId = currentUser.username;
    const persist = async () => {
        setSaveIndicator('Saving...', '#3498db');
        const content = doc.toString();
        try {
            await window.electronAPI.saveFile({ ...file, content });
            await window.electronAPI.clearRecovery(file);
            if (versionLabel !== undefined) {
                if (syncState?.remoteProjectId && syncState.online && !isLocalOnlyMode && !disconnected) {
                    await flushRecoveredFiles(file.projectId, file.relativePath);
                }
                await window.electronAPI.createVersion({ ...file, authorId, content, label: versionLabel });
                void versionPanel.refresh();
            }
            if (activeEditor !== editor) return;
            recoveredBuffers.delete(file.relativePath);
            if (editor.state.doc === doc) {
                hasUnsavedChanges = false;
                isRecoveryDirty = false;
                setSaveIndicator(null);
            } else {
                setSaveIndicator('*Unsaved');
            }
            if (syncState?.remoteProjectId) void refreshStatus();
        } catch (error) {
            if (activeEditor === editor) setSaveIndicator(String(error), '#e74c3c');
            throw error;
        }
    };
    // Capture the requested revision immediately and commit saves in request order.
    const task = (pendingSave ?? Promise.resolve()).then(persist, persist);
    pendingSave = task;
    return task.finally(() => { if (pendingSave === task) pendingSave = undefined; });
}

async function flushSave(): Promise<void> {
    while (pendingSave || (hasUnsavedChanges && activeProjectId && activeEditor && activeRole !== 'VIEWER')) {
        await (pendingSave ?? saveNow());
    }
}

window.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!syncing && !event.repeat && !document.querySelector('dialog[open]')) {
            void saveNow('Manual Save').catch(error => console.error('Manual save failed:', error));
        }
    }
});

export interface AtomicEdit {
    from: number;
    to: number;
    insert: string;
}

/** All ranges use offsets in the document before this batch. */


window.EditorView = {
    saveAll: async () => {
        if (syncing) throw new Error('Synchronization in progress. Compile after it finishes.');
        await flushSave();
    },
    applyAtomicChanges(edits) {
        if (!activeEditor || activeRole === 'VIEWER' || syncing) return;
        applyAtomicChanges(activeEditor, edits);
    },
    async open(relativePath: string) {
        if (!activeProjectId || relativePath === activeFile || syncing) return;
        const editor = activeEditor;
        const content = recoveredBuffers.get(relativePath)
            ?? await window.electronAPI.readFile({ projectId: activeProjectId, relativePath });
        if (editor !== activeEditor) return;
        await flushSave();
        if (editor !== activeEditor) return;
        activeFile = relativePath;
        initEditor(content);
        void versionPanel.refresh();
    },
    setCursor(line: number) {
        if (!activeEditor) return;
        const doc = activeEditor.state.doc;
        const target = doc.line(Math.min(Math.max(1, Math.floor(line)), doc.lines));
        activeEditor.dispatch({
            selection: { anchor: target.from, head: target.to },
            effects: EditorView.scrollIntoView(target.from, { y: 'center' })
        });
        activeEditor.focus();
    }
};

function editorPermissions() {
    const locked = activeRole === 'VIEWER' || syncing;
    return [EditorState.readOnly.of(locked), EditorView.editable.of(!locked)];
}

const syncMessage = document.getElementById('sync-status')!;
const pullBtn = document.querySelector<HTMLButtonElement>('#sync-pull')!;
const pushBtn = document.querySelector<HTMLButtonElement>('#sync-push')!;
const shareBtn = document.querySelector<HTMLButtonElement>('#sync-share')!;
function paintSync() {
    if (!syncState) return;
    const viewer = activeRole === 'VIEWER';
    const linked = !!syncState.remoteProjectId;
    const offline = isLocalOnlyMode || !syncState.online || disconnected;
    syncMessage.textContent = syncState.otherServer ? 'Synced with ' + syncState.otherServer + ' · not this server'
        : offline ? 'Offline / Local-Only' : !linked ? 'Local project'
        : syncing ? 'Synchronizing…' : syncState.conflicts.length ? 'Conflicts · Pull to resolve'
        : headRev > syncState.baseRev ? 'Remote changes available — Pull'
        : hasUnsavedChanges || syncState.dirty ? 'Unsynced changes' : 'Synced r' + syncState.baseRev;
    pullBtn.hidden = pushBtn.hidden = !linked;
    pullBtn.disabled = !syncState.online || !!isLocalOnlyMode || syncing;
    pushBtn.disabled = pullBtn.disabled || viewer || !!syncState.conflicts.length;
    shareBtn.hidden = !linked || activeRole !== 'OWNER';
    shareBtn.disabled = !!offline || syncing || activeRole !== 'OWNER';
    document.getElementById('view-only')!.hidden = !viewer;
}

async function refreshStatus() {
    const id = activeProjectId;
    if (!id) return;
    try {
        const state = await window.sync.status(id);
        if (activeProjectId !== id) return;
        syncState = state;
        paintSync();
    } catch (error) { if (activeProjectId === id) syncMessage.textContent = String(error); }
}

async function runSync(operation: (id: string) => Promise<SyncStatus>, reload: boolean) {
    const id = activeProjectId;
    if (!id || syncing) return;
    if (hasUnsavedChanges && activeRole === 'VIEWER') throw new Error('Copy your unsaved edits before reopening the read-only project.');
    syncing = true;
    document.getElementById('version-history-drawer')!.inert = true;
    activeEditor?.dispatch({ effects: permissions.reconfigure(editorPermissions()) });
    paintSync();
    try {
        await flushSave();
        await flushRecoveredFiles(id, activeFile);
        let state = await operation(id);
        if (id !== activeProjectId) return;
        if (state.conflicts.length) state = await resolveConflicts(id, state);
        if (id !== activeProjectId) return;
        syncState = state;
        if (reload && !state.conflicts.length) {
            let file = activeFile;
            let content;
            try { content = await window.electronAPI.readFile({projectId: id, relativePath: file}); }
            catch {
                file = state.mainFile;
                content = await window.electronAPI.readFile({projectId: id, relativePath: file});
            }
            if (id !== activeProjectId) return;
            if (file !== activeFile || content !== activeEditor?.state.doc.toString()) {
                activeFile = file;
                initEditor(content);
            }
            void versionPanel.refresh();
        }
    } finally {
        document.getElementById('version-history-drawer')!.inert = false;
        if (id === activeProjectId) {
            syncing = false;
            activeEditor?.dispatch({ effects: permissions.reconfigure(editorPermissions()) });
            paintSync();
        }
    }
}

pullBtn.onclick = () => void runSync(window.sync.pull, true).catch(error => { syncMessage.textContent = String(error); });
pushBtn.onclick = () => void runSync(window.sync.push, false).catch(error => { syncMessage.textContent = String(error); });
shareBtn.onclick = () => { if (activeProjectId && activeRole === 'OWNER') showSharing(activeProjectId); };
document.getElementById('sync-projects')!.onclick = async () => {
    if (syncing || !currentUser) return;
    if (activeRole === 'VIEWER' && hasUnsavedChanges && !confirm('Discard the unsaved read-only buffer?')) return;
    try {
        await flushSave();
        await window.sync.open(null);
        resetWorkspace();
        if (currentUser) enterApp(currentUser);
    } catch (error) { syncMessage.textContent = String(error); }
};

window.sync.onEvent(event => {
    if (event.reason === 'SESSION_INVALIDATED') {
        resetWorkspace();
        currentUser = null;
        userStatus.textContent = 'User: Not Logged In';
        logoutBtn.style.display = 'none';
        projectOverlay.style.display = 'none';
        authOverlay.style.display = 'flex';
        authError.textContent = 'Session expired. Sign in again.';
        return;
    }
    if (event.projectId !== activeProjectId) return;
    if (event.reason === 'ACCESS_REVOKED' || event.reason === 'PROJECT_DELETED') {
        resetWorkspace();
        if (currentUser) enterApp(currentUser);
        projectError.textContent = event.reason === 'PROJECT_DELETED' ? 'Project deleted on the server.' : 'Project access revoked.';
        return;
    }
    if (event.type === 'DISCONNECTED' || event.type === 'HELLO') {
        disconnected = event.type === 'DISCONNECTED';
        void versionPanel.refresh();
    }
    const role = event.reason === 'ROLE_DOWNGRADED' ? 'VIEWER' : event.role;
    if (role && role !== activeRole) {
        activeRole = role;
        if (syncState) syncState.role = role;
        activeEditor?.dispatch({ effects: permissions.reconfigure(editorPermissions()) });
        if (userStatus.firstChild?.nodeType === Node.TEXT_NODE) {
            userStatus.firstChild.textContent = `User: ${currentUser?.username} | Project: ${activeName} | Role: ${role}`;
        }
        if (role === 'VIEWER') stopAutosaveDaemon(); else startAutosaveDaemon();
        document.querySelectorAll<HTMLDialogElement>('.collab-dialog[open]').forEach(d => d.close());
        void versionPanel.refresh();
        document.dispatchEvent(new Event('selectionchange'));
    }
    headRev = Math.max(headRev, event.headRev ?? event.rev ?? 0);
    paintSync();
});

function initEditor(content: string): void {
    activeEditor?.destroy();
    editorContainer.innerHTML = '';
    activeEditor = new EditorView({
        doc: content,
        extensions: [
            basicSetup,
            // The legacy mode's parser is runtime-compatible; the cast bridges the
            // duplicate StreamParser type identities reported by this TypeScript setup.
            StreamLanguage.define(stex as unknown as StreamParser<unknown>), // LaTeX syntax highlighting
            dirtyTrackingExtension,
            permissions.of(editorPermissions())
        ],
        parent: editorContainer
    });
    hasUnsavedChanges = recoveredBuffers.has(activeFile);
    isRecoveryDirty = false;
    setSaveIndicator(hasUnsavedChanges ? '*Recovered (Unsaved)' : null, '#f39c12');
}

createProjectBtn?.addEventListener('click', async () => {
    const name = newProjectNameInput.value.trim();
    if (name.length < 1 || name.length > 100) {
        projectError.innerText = 'Name must be between 1 and 100 characters.';
        return;
    }
    if (!currentUser) return;

    try {
        projectError.innerText = 'Creating...';
        await window.electronAPI.createProject({ name, ownerId: currentUser.username });
        newProjectNameInput.value = '';
        projectError.innerText = '';
        renderProjectList();
    } catch (error: any) {
        projectError.innerText = error.message;
    }
});


// LTX_DEV=1 only: the WS-3 panel adds a "Skip login (dev mode)" button that fires this event.
window.addEventListener('ws3:devLogin', () => {
    void window.integration.auth.devLogin().then(enterApp).catch(error => { authError.textContent = String(error); });
});

// Existing IPC Test
document.getElementById('ping-btn')?.addEventListener('click', async () => {
    const responseElement = document.getElementById('ping-response');
    if (responseElement) {
        responseElement.innerText = await window.electronAPI.ping();
    }
});

// Snapshot only the actual CodeMirror selection; never window.getSelection().
window.editorSelection = () => ({ projectId: activeProjectId, file: activeFile, role: activeRole,
    from: activeEditor?.state.selection.main.from ?? 0, revision: sourceRevision,
    text: activeEditor ? activeEditor.state.sliceDoc(activeEditor.state.selection.main.from, activeEditor.state.selection.main.to) : '',
    document: activeEditor?.state.doc.toString() ?? '' });
mountAssistant();
void syncPrivacyMode();
void window.integration.auth.restore().then(user => { if (user) enterApp(user); }).catch(() => {});
