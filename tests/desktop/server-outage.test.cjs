// NFR-09 evidence (SCRUM-76): a server outage stops only the server functions.
// While the server process is down, local editing, compilation and local AI keep
// working and server functions fail cleanly. After the server restarts on the
// same database, the session is still valid and the edit made during the outage
// is pushed once, with nothing lost.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { _electron } = require('playwright-core');

const root = path.resolve(__dirname, '../..');
const password = 'ServerOutage!123';

const freePort = () => new Promise(resolve => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});
const healthy = async url => { try { return (await fetch(url + '/health')).ok; } catch { return false; } };

/** The real server as a separate process, so the test can kill and restart it like an outage. */
async function startServer(db, port) {
    const child = spawn(process.execPath, ['apps/server/dist/server.js'], { cwd: root, stdio: 'ignore',
        env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), DATABASE_URL: 'file:' + db.split(path.sep).join('/'),
            TLS_KEY_PATH: path.join(root, '.cache', 'no-such-key'), TLS_CERT_PATH: path.join(root, '.cache', 'no-such-cert') } });
    const url = 'http://127.0.0.1:' + port;
    const started = Date.now();
    while (!(await healthy(url))) {
        if (Date.now() - started > 20000) throw new Error('Server did not start: ' + url);
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    return { url, startupMs: Date.now() - started, stop: () => new Promise(resolve => { child.once('exit', resolve); child.kill('SIGKILL'); }) };
}

test('a server outage leaves local functions working and loses no data', { timeout: 180000 }, async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'latex-outage-'));
    const db = path.join(temp, 'server.db');
    await fs.writeFile(db, '');
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy', '--schema', 'apps/server/prisma/schema.prisma'],
        { cwd: root, env: { ...process.env, DATABASE_URL: 'file:' + db.split(path.sep).join('/') }, timeout: 60000, stdio: 'pipe' });
    const port = await freePort();
    let server = await startServer(db, port);
    let desktop;
    try {
        const call = async (route, method = 'GET', body, token) => {
            const response = await fetch(server.url + route, { method, body: body && JSON.stringify(body),
                headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
            const result = await response.json();
            assert.ok(response.ok, route + ': ' + (result.error ?? response.status));
            return result;
        };
        await call('/register', 'POST', { username: 'owner', password });

        desktop = await _electron.launch({ args: ['--disable-gpu', path.join(root, 'apps/desktop')],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, LTX_HEADLESS: '1', LTX_STUB_AI: '1', LTX_STUB_COMPILE: '1',
                LTX_USER_DATA: path.join(temp, 'profile'), LTX_SERVER_URL: server.url } });
        const page = await desktop.firstWindow();
        page.setDefaultTimeout(15000);
        await page.locator('#username-input').fill('owner');
        await page.locator('#password-input').fill(password);
        await page.locator('#auth-submit-btn').click();
        await page.locator('#project-overlay').waitFor();
        await page.locator('#new-project-name').fill('Outage paper');
        await page.locator('#create-project-btn').click();
        await page.getByText('Upload / Sync', { exact: true }).click();
        await page.getByText('Upload / Sync', { exact: true }).waitFor({ state: 'detached' });
        const [project] = await page.evaluate(() => window.electronAPI.listProjects({ ownerId: 'owner' }));
        assert.ok(project.remoteProjectId);
        const id = project.id;

        // ---- Outage: the server process dies.
        await server.stop();
        assert.equal(await healthy(server.url), false);

        // Local functions have no server dependency (NFR-09, last sentence).
        const offlineText = '\\documentclass{article}\n\\begin{document}\nWritten during the outage.\n\\end{document}\n';
        await page.evaluate(([projectId, content]) => window.electronAPI.saveFile({ projectId, relativePath: 'main.tex', content }), [id, offlineText]);
        assert.equal(await page.evaluate(projectId => window.electronAPI.readFile({ projectId, relativePath: 'main.tex' }), id), offlineText);
        assert.equal((await page.evaluate(projectId => window.ws3.compile(projectId), id)).status, 'SUCCESS');
        const ai = await page.evaluate(projectId => window.integration.localAI.run({ id: 'outage-ai', projectId, task: 'grammar', text: 'This are a test sentence.' }), id);
        assert.ok(ai.text.length > 0);

        // Server functions fail promptly with an error instead of hanging or corrupting state.
        const began = Date.now();
        await assert.rejects(page.evaluate(projectId => window.sync.push(projectId), id));
        await assert.rejects(page.evaluate(() => window.sync.dashboard()));
        await assert.rejects(page.evaluate(projectId => window.sync.createLink(projectId, 'VIEWER'), id));
        assert.ok(Date.now() - began < 15000, 'server functions should fail quickly while the server is down');
        assert.equal((await page.evaluate(projectId => window.sync.status(projectId), id)).dirty, true);

        // ---- Recovery: the server restarts on the same database and port.
        server = await startServer(db, port);
        console.log(`[NFR-09] server restart to healthy: ${server.startupMs} ms`);
        const pushed = await page.evaluate(projectId => window.sync.push(projectId), id);   // same session, no new login
        assert.equal(pushed.dirty, false);
        const token = (await call('/login', 'POST', { username: 'owner', password })).token;
        const snapshot = await call('/projects/' + project.remoteProjectId + '/snapshot', 'GET', undefined, token);
        assert.equal(snapshot.files.find(file => file.path === 'main.tex').content, offlineText);
        const revisions = (await call('/projects/' + project.remoteProjectId + '/revisions', 'GET', undefined, token)).revisions;
        assert.equal(revisions.length, 2, 'the import plus exactly one push: the failed attempt was not applied twice');
    } finally {
        if (desktop) await desktop.close();
        await server.stop().catch(() => {});
        await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
});
