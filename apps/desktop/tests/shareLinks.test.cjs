// Share link parsing (SCRUM-55/56). Run after `npm run build -w @latexllm/desktop`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseShareLink, buildShareLink, sameServer, findLinkArgument } = require('../dist/main/shareLinks');

const TOKEN = Buffer.alloc(32, 9).toString('base64url');   // 43 characters, as the server issues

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
