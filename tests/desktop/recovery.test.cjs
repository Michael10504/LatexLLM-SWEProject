const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

test('shadow autosave survives renderer restart and manual save clears only the active backup', async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'latexllm-recovery-'));
    let app;
    try {
        app = await _electron.launch({
            args: ['--disable-gpu', path.resolve(__dirname, '../../apps/desktop')],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, LTX_HEADLESS: '1',
                LTX_USER_DATA: profile, LTX_DEV: '1', LTX_STUB_AI: '1', LTX_STUB_COMPILE: '1' }
        });
        const page = await app.firstWindow();
        const login = () => page.getByText('Skip login (dev mode)').click();
        const open = () => page.locator('.project-name').click();
        await login();
        await page.locator('#new-project-name').fill('Recovery test');
        await page.locator('#create-project-btn').click();
        await page.clock.install();
        await open();
        const editor = page.locator('.cm-content');
        await editor.press('Control+a');
        await page.keyboard.insertText('unsaved draft');
        await page.clock.fastForward(60_000);
        const [id] = await fs.readdir(path.join(profile, 'projects_data'));
        const project = path.join(profile, 'projects_data', id);
        assert.notEqual(await fs.readFile(path.join(project, 'main.tex'), 'utf8'), 'unsaved draft');
        const backups = await page.evaluate(id => window.electronAPI.checkRecovery({ projectId: id }), id);
        assert.equal(backups[0].content, 'unsaved draft');
        await page.evaluate(id => Promise.all(['one.tex', 'two.tex'].map(relativePath =>
            window.electronAPI.writeRecovery({ projectId: id, relativePath, content: relativePath }))), id);

        await page.reload();
        await login();
        await open();
        await page.getByRole('button', { name: 'Recover Unsaved Changes' }).click();
        assert.equal(await editor.innerText(), 'unsaved draft');
        await editor.press('Control+s');
        await page.locator('#saving-indicator').waitFor({ state: 'detached' });
        assert.equal(await fs.readFile(path.join(project, 'main.tex'), 'utf8'), 'unsaved draft');
        await page.evaluate(() => window.EditorView.open('one.tex'));
        assert.equal(await editor.innerText(), 'one.tex');
        await page.evaluate(() => window.EditorView.saveAll());
        assert.equal(await fs.readFile(path.join(project, 'one.tex'), 'utf8'), 'one.tex');
        await fs.writeFile(path.join(project, 'two.tex'), 'newer disk copy');
        const newer = new Date(Date.now() + 5000);
        await fs.utimes(path.join(project, 'two.tex'), newer, newer);
        assert.deepEqual(await page.evaluate(id => window.electronAPI.checkRecovery({ projectId: id }), id), []);
        page.once('dialog', dialog => dialog.accept());
        await page.locator('#logout-btn').click();
        await page.locator('#auth-overlay').waitFor({ state: 'visible' });
        await assert.rejects(fs.stat(path.join(project, '.recovery')), { code: 'ENOENT' });
    } finally {
        if (app) await app.close();
        await fs.rm(profile, { recursive: true, force: true });
    }
});
