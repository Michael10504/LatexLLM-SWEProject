// A mistyped LTX_SERVER_URL must stop the app with a clear message, not leave an
// invisible process with no window (black-box: launches the real Electron app).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../..');

test('an address without https:// stops the app with an explanation', { timeout: 60000 }, async () => {
    const electron = require(path.join(root, 'node_modules/electron'));
    const env = { ...process.env, LTX_HEADLESS: '1', LTX_NO_PROTOCOL: '1',
        LTX_USER_DATA: path.join(root, '.cache', 'server-address-test'), LTX_SERVER_URL: 'team.ngrok-free.app' };
    delete env.ELECTRON_RUN_AS_NODE;   // even an empty value makes Electron run as plain Node
    const child = spawn(electron, ['--disable-gpu', path.join(root, 'apps/desktop')], { env });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const code = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { child.kill(); reject(new Error('The app did not exit. Output:\n' + output)); }, 45000);
        child.once('exit', exitCode => { clearTimeout(timer); resolve(exitCode); });
    });
    assert.equal(code, 0);
    assert.match(output, /LTX_SERVER_URL is not a valid server address: "team\.ngrok-free\.app"/);
    assert.match(output, /https:\/\//);
});
