// Share link parsing (SCRUM-55/56). Run after `npm run build -w @latexllm/desktop`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseShareLink, buildShareLink, sameServer, findLinkArgument } = require('../dist/main/shareLinks');
const { desktopServerUrl } = require('../dist/main/serverUrl');

const TOKEN = Buffer.alloc(32, 9).toString('base64url');   // 43 characters, as the server issues

test('a Windows launcher missing LTX_SERVER_URL uses the saved server for share links', {skip: process.platform !== 'win32'}, t => {
    const previous = process.env.LTX_SERVER_URL;
    const query = t.mock.method(require('node:child_process'), 'execFileSync', () =>
        '    LTX_SERVER_URL    REG_SZ    https://team.example.org\r\n');
    try {
        delete process.env.LTX_SERVER_URL;
        assert.equal(buildShareLink(desktopServerUrl(), TOKEN), 'https://team.example.org/join/' + TOKEN);
        process.env.LTX_SERVER_URL = 'http://127.0.0.1:3443';
        assert.equal(desktopServerUrl(), process.env.LTX_SERVER_URL);
        assert.equal(query.mock.callCount(), 1);
    } finally {
        if (previous === undefined) delete process.env.LTX_SERVER_URL;
        else process.env.LTX_SERVER_URL = previous;
    }
});

/** Runs desktopServerUrl with this LTX_SERVER_URL and a mocked registry answer. */
function resolveWith(t, env, registry = '') {
    const previous = process.env.LTX_SERVER_URL;
    t.mock.method(require('node:child_process'), 'execFileSync', () => {
        if (!registry) throw new Error('ERROR: The system was unable to find the specified registry key or value.');
        return registry;
    });
    try {
        if (env === undefined) delete process.env.LTX_SERVER_URL;
        else process.env.LTX_SERVER_URL = env;
        return desktopServerUrl();
    } finally {
        if (previous === undefined) delete process.env.LTX_SERVER_URL;
        else process.env.LTX_SERVER_URL = previous;
    }
}

test('the server address is normalised to its origin', t => {
    assert.equal(resolveWith(t, 'https://team.example.org/'), 'https://team.example.org');
    assert.equal(resolveWith(t, '  https://team.example.org/a/b?c=1  '), 'https://team.example.org');
    assert.equal(resolveWith(t, 'http://127.0.0.1:3443'), 'http://127.0.0.1:3443');
    assert.equal(resolveWith(t, undefined), 'http://127.0.0.1:3443');   // nothing saved: the local server
    assert.equal(resolveWith(t, '   '), 'http://127.0.0.1:3443');
});

test('a mistyped server address is refused with a clear message instead of failing silently', t => {
    for (const bad of ['showbiz-unearned-calzone.ngrok-free.dev', 'ftp://team.example.org', 'javascript:alert(1)',
        'file:///C:/x', 'https://user:pw@team.example.org', 'not a url']) {
        assert.throws(() => resolveWith(t, bad), /LTX_SERVER_URL is not a valid server address.*https:\/\//, bad);
    }
});

test('the saved address is read whether Windows stored it as REG_SZ or REG_EXPAND_SZ', {skip: process.platform !== 'win32'}, t => {
    assert.equal(resolveWith(t, undefined, '    LTX_SERVER_URL    REG_EXPAND_SZ    https://team.example.org\r\n'), 'https://team.example.org');
    assert.equal(resolveWith(t, undefined, '    LTX_SERVER_URL    REG_SZ    \r\n'), 'http://127.0.0.1:3443');   // setx ""
    assert.throws(() => resolveWith(t, undefined, '    LTX_SERVER_URL    REG_SZ    team.example.org\r\n'), /not a valid server address/);
});

test('builds the https link and parses it back', () => {
    const url = buildShareLink('https://collab.example.org:3443', TOKEN);
    assert.equal(url, 'https://collab.example.org:3443/join/' + TOKEN);
    assert.deepEqual(parseShareLink(url), { origin: 'https://collab.example.org:3443', token: TOKEN });
    assert.deepEqual(parseShareLink('  ' + url + '/  '), { origin: 'https://collab.example.org:3443', token: TOKEN });
    assert.deepEqual(parseShareLink(buildShareLink('http://127.0.0.1:3443', TOKEN)), { origin: 'http://127.0.0.1:3443', token: TOKEN });
    assert.throws(() => buildShareLink('https://x.org', 'short'));
});

test('parses the latexllm:// form the browser page hands over', () => {
    const server = encodeURIComponent('https://collab.example.org');
    for (const link of [`latexllm://join?server=${server}&token=${TOKEN}`, `LATEXLLM://join/?server=${server}&token=${TOKEN}`]) {
        assert.deepEqual(parseShareLink(link), { origin: 'https://collab.example.org', token: TOKEN });
    }
});

test('rejects anything that is not a well-formed share link', () => {
    const server = encodeURIComponent('https://collab.example.org');
    for (const bad of [
        null, 42, '', 'not a url', TOKEN,
        'https://collab.example.org/join/short',
        'https://collab.example.org/join/' + TOKEN + 'x',
        'https://collab.example.org/other/' + TOKEN,
        'https://collab.example.org/join/' + TOKEN + '?next=evil',
        'https://user:pw@collab.example.org/join/' + TOKEN,
        'ftp://collab.example.org/join/' + TOKEN,
        'file:///join/' + TOKEN,
        'javascript:alert(1)//join/' + TOKEN,
        `latexllm://other?server=${server}&token=${TOKEN}`,
        `latexllm://join?token=${TOKEN}`,
        `latexllm://join?server=${encodeURIComponent('file:///etc')}&token=${TOKEN}`,
        `latexllm://join?server=${server}&token=short`,
        'https://collab.example.org/join/' + 'a'.repeat(3000)
    ]) assert.equal(parseShareLink(bad), null, String(bad));
});

test('compares servers by origin', () => {
    assert.equal(sameServer('https://collab.example.org', 'https://collab.example.org:443/'), true);
    assert.equal(sameServer('https://COLLAB.example.org', 'https://collab.example.org'), true);
    assert.equal(sameServer('https://collab.example.org', 'https://collab.example.org:3443'), false);
    assert.equal(sameServer('http://collab.example.org', 'https://collab.example.org'), false);
    assert.equal(sameServer('https://evil.example.org', 'https://collab.example.org'), false);
    assert.equal(sameServer('nonsense', 'nonsense'), false);
});

test('finds the link among the launch arguments', () => {
    const link = 'latexllm://join?server=x&token=' + TOKEN;
    assert.equal(findLinkArgument(['electron.exe', 'C:\\app', link]), link);
    assert.equal(findLinkArgument(['electron.exe', 'C:\\app', '--flag']), null);
});
