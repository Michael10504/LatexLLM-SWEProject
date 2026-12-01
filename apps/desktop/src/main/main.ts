import { app, BrowserWindow, dialog, ipcMain, session } from 'electron';
import * as path from 'path';
import { FileStore } from './FileStore';
import { checkRecovery, clearRecovery, writeRecovery } from './recoveryService';
import { ProjectRepository } from './ProjectRepository';
import { registerWs3 } from './ws3';
import { registerIntegration } from './integration';
import { randomUUID } from 'node:crypto';
import { registerCollaboration } from './collaboration';
import { SHARE_PROTOCOL, findLinkArgument } from './shareLinks';
import { desktopServerUrl } from './serverUrl';

let fileStore: FileStore;
let projectRepo: ProjectRepository;
let window: BrowserWindow | undefined;
// Keep the original application's data directory after adopting a scoped npm name.
app.setName('latex-llm-editor');
delete process.env.CLOUD_SUMMARY_API_KEY;
delete process.env.CREDENTIAL_MASTER_SECRET;
if (process.env.LTX_USER_DATA) app.setPath('userData', path.resolve(process.env.LTX_USER_DATA));

// Share links (SCRUM-55/56). One app instance per data folder: a link clicked
// while the app is open is handed to the running window, which comes to the front.
// A link that starts the app arrives in process.argv.
let pendingLink: string | null = findLinkArgument(process.argv);
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) {
    app.quit();
} else {
    app.on('second-instance', (_event, argv) => receiveLink(findLinkArgument(argv)));
    app.on('open-url', (event, url) => { event.preventDefault(); receiveLink(url); });   // macOS
}
function receiveLink(link: string | null) {
    if (window && !window.isDestroyed()) {
        if (window.isMinimized()) window.restore();
        window.focus();
    }
    if (!link) return;
    pendingLink = link;
    window?.webContents.send('share:pending');
}
function registerShareProtocol() {
    // Test and headless runs must not rewrite the user's link handler.
    if (process.env.LTX_HEADLESS === '1' || process.env.LTX_NO_PROTOCOL === '1') return;
    // An unpackaged app is started as `electron <app folder>`, so Windows must pass the folder too.
    const ok = process.defaultApp
        ? app.setAsDefaultProtocolClient(SHARE_PROTOCOL, process.execPath, [app.getAppPath()])
        : app.setAsDefaultProtocolClient(SHARE_PROTOCOL);
    if (!ok) console.warn('Could not register the latexllm:// link handler.');
}

function createWindow() {
    const mainWindow = new BrowserWindow({
        show: process.env.LTX_HEADLESS !== '1',
        width: 1200,
        height: 800,
        webPreferences: {
            preload: path.join(__dirname, '../preload/preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true
        }
    });
    window = mainWindow;
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', event => event.preventDefault());
    mainWindow.on('closed', () => { window = undefined; });

    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
}

app.whenReady().then(() => {
    if (!primaryInstance) return;   // quitting: the running instance received the link
    // A mistyped LTX_SERVER_URL would otherwise stop startup with no window and no message.
    try { desktopServerUrl(); } catch (error) {
        console.error(String(error));
        if (process.env.LTX_HEADLESS !== '1') dialog.showErrorBox('Invalid server address', error instanceof Error ? error.message : String(error));
        app.quit();
        return;
    }
    // Every network operation belongs to the guarded main-process gateway.
    // PDF workers and UI assets are local files, so renderers need no HTTP exit.
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
        (_details, callback) => callback({ cancel: true }));
    const userDataPath = app.getPath('userData');
    fileStore = new FileStore(path.join(userDataPath, 'projects_data'));
    projectRepo = new ProjectRepository(path.join(userDataPath, 'app_metadata.db'));
    const integration = registerIntegration(ipcMain, { userData: userDataPath,
        root: path.resolve(__dirname, '../../../..'), projects: projectRepo, window: () => window });
    const stopEvents = registerCollaboration(integration, projectRepo, fileStore, event => window?.webContents.send('sync:event', event));
    registerShareProtocol();
    // The renderer collects a pending link once it is signed in (FR-09.2: no access without login).
    integration.handle('share:take', () => { const link = pendingLink; pendingLink = null; return link; });
    app.on('before-quit', () => { stopEvents(); void integration.stop(); });
    app.on('browser-window-created', (_, created) => created.once('closed', stopEvents));

    // Ping Test Handler
    ipcMain.handle('ping-main', () => 'Pong from the Main Process!');

    // Storage IPC Handlers
    ipcMain.handle('create-project', (_event, { name, ownerId }) => {
        const username = integration.requireUser();
        if (typeof name !== 'string') throw new Error('Invalid project name.');
        const id = `proj_${randomUUID()}`;
        const project = projectRepo.createProject(id, name, username);
        fileStore.initProjectDirectory(id);
        return project;
    });

    ipcMain.handle('list-projects', (_event, { ownerId }) => {
        return projectRepo.listOwnedProjects(integration.requireUser());
    });

    ipcMain.handle('delete-project', (_event, { id }) => {
        integration.project(id, false, true);
        projectRepo.deleteProject(id);
        fileStore.deleteProjectFiles(id);
        return { success: true };
    });

    ipcMain.handle('read-file', (_event, { projectId, relativePath }) => {
        integration.project(projectId);
        return fileStore.readFile(projectId, relativePath);
    });

    ipcMain.handle('save-file', (_event, { projectId, relativePath, content }) => {
        const project = integration.project(projectId, true);
        if (typeof content !== 'string') throw new Error('Invalid document content.');
        fileStore.saveFile(projectId, relativePath, content, project.mainFile);
        return { success: true };
    });

    ipcMain.handle('recovery:write', (_event, { projectId, relativePath, content }) => {
        integration.project(projectId, true);
        return writeRecovery(fileStore.getProjectPath(projectId), relativePath, content);
    });
    ipcMain.handle('recovery:check', (_event, { projectId }) => {
        integration.project(projectId, true);
        return checkRecovery(fileStore.getProjectPath(projectId));
    });
    ipcMain.handle('recovery:clear', (_event, { projectId, relativePath }) => {
        integration.project(projectId, true);
        return clearRecovery(fileStore.getProjectPath(projectId), relativePath);
    });

    ipcMain.handle('get-storage-stats', (_event, { projectId }) => {
        const project = integration.project(projectId);
        return fileStore.calculateStats(projectId, project.mainFile);
    });

    // WS-3: sandboxed compilation + PDF preview (IF-03). The renderer only sends a project id;
    // the folder is looked up here from the project registry.
    registerWs3(ipcMain, {
        cacheDir: path.join(userDataPath, 'compile-cache'),
        resolveProject: (id) => {
            try { integration.project(id); return { id, rootDir: fileStore.getProjectPath(id) }; }
            catch { return undefined; }
        }
    });

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
