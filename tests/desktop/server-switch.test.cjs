// Switching LTX_SERVER_URL must not hide projects synced with the previous server.
// A project uploaded to server A stays listed and editable while the app uses
// server B, cannot be re-uploaded to B, and is synced again after switching back.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { _electron } = require('playwright-core');

const root = path.resolve(__dirname, '../..');
const password = 'ServerSwitch!123';

async function migrate(db) {
    await fs.writeFile(db, '');
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy', '--schema', 'apps/server/prisma/schema.prisma'],
        { cwd: root, env: { ...process.env, DATABASE_URL: 'file:' + db.split(path.sep).join('/') }, timeout: 60000, stdio: 'pipe' });
}
const freePort = () => new Promise(resolve => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});
/** A separate server process with its own database. */
async function startServer(db) {
    const port = await freePort();
    const child = spawn(process.execPath, ['apps/server/dist/server.js'], { cwd: root, stdio: 'ignore',
        env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), DATABASE_URL: 'file:' + db.split(path.sep).join('/'),
            TLS_KEY_PATH: path.join(root, '.cache', 'no-such-key'), TLS_CERT_PATH: path.join(root, '.cache', 'no-such-cert') } });
    const url = 'http://127.0.0.1:' + port;
    for (let i = 0; ; i++) {
        try { if ((await fetch(url + '/health')).ok) break; } catch { /* still starting */ }
        if (i > 150) throw new Error('Server did not start: ' + url);
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    return { url, stop: () => new Promise(resolve => { child.once('exit', resolve); child.kill(); }) };
}
async function register(url, username) {
    const response = await fetch(url + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }) });
    assert.equal(response.status, 201);
}

test('a project synced with one server survives switching to another server and back', { timeout: 180000 }, async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'latex-switch-'));
    const servers = [];
    let desktop;
    const launch = async url => {
        desktop = await _electron.launch({ args: ['--disable-gpu', path.join(root, 'apps/desktop')],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, LTX_HEADLESS: '1', LTX_STUB_AI: '1', LTX_STUB_COMPILE: '1',
                LTX_USER_DATA: path.join(temp, 'profile'), LTX_SERVER_URL: url } });
        const page = await desktop.firstWindow();
        page.setDefaultTimeout(15000);
        await page.locator('#username-input').fill('owner');
        await page.locator('#password-input').fill(password);
        await page.locator('#auth-submit-btn').click();
        await page.locator('#project-overlay').waitFor();
        return page;
    };
    const close = async page => {
        await page.locator('#logout-btn').click();   // no saved session carries over to the next server
        await page.locator('#auth-overlay').waitFor();
        await desktop.close();
        desktop = undefined;
    };
    const projects = page => page.evaluate(() => window.electronAPI.listProjects({ ownerId: 'owner' }));
    try {
        await migrate(path.join(temp, 'a.db'));
        await migrate(path.join(temp, 'b.db'));
        const a = await startServer(path.join(temp, 'a.db')); servers.push(a);
        const b = await startServer(path.join(temp, 'b.db')); servers.push(b);
        await register(a.url, 'owner');
        await register(b.url, 'owner');

        // 1. Upload a project to server A.
        let page = await launch(a.url);
        await page.locator('#new-project-name').fill('Thesis');
        await page.locator('#create-project-btn').click();
        await page.getByText('Upload / Sync', { exact: true }).click();
        await page.getByText('Upload / Sync', { exact: true }).waitFor({ state: 'detached' });
        const [uploaded] = await projects(page);
        assert.ok(uploaded.remoteProjectId);
        await close(page);

        // 2. Use server B: the project stays listed and openable, but is not synced or re-uploaded there.
        page = await launch(b.url);
        await page.getByText('Refresh projects and invitations', { exact: true }).click();
        await page.getByText('Synced with ' + a.url + ' (not the current server)', { exact: false }).waitFor();
        await page.waitForTimeout(500);   // let the remote dashboard finish its checks against server B
        const [elsewhere] = await projects(page);
        assert.equal(elsewhere.id, uploaded.id);
        assert.equal(elsewhere.remoteProjectId, null);
        assert.equal(elsewhere.otherServer, a.url);
        assert.equal(await page.getByText('Upload / Sync', { exact: true }).count(), 0);
        await assert.rejects(page.evaluate(id => window.sync.upload(id), uploaded.id), /synchronized with/);
        await assert.rejects(page.evaluate(id => window.sync.push(id), uploaded.id), /synchronized with/);
        const status = await page.evaluate(id => window.sync.status(id), uploaded.id);
        assert.equal(status.otherServer, a.url);
        assert.equal(await page.evaluate(id => window.electronAPI.readFile({ projectId: id, relativePath: 'main.tex' }), uploaded.id) !== undefined, true);
        await close(page);

        // 3. Back on server A the link is intact.
        page = await launch(a.url);
        await page.getByText('Refresh projects and invitations', { exact: true }).click();
        await page.waitForTimeout(500);
        const [restored] = await projects(page);
        assert.equal(restored.remoteProjectId, uploaded.remoteProjectId);
        assert.equal(restored.otherServer, null);
        assert.equal((await page.evaluate(id => window.sync.status(id), uploaded.id)).remoteProjectId, uploaded.remoteProjectId);
        await close(page);
    } finally {
        if (desktop) await desktop.close();
        for (const server of servers) await server.stop();
        await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
});
