const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

test('shell privacy controls stay in sync across views and an offline restart', async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'latexllm-privacy-'));
    let desktop;
    const launch = async () => {
        desktop = await _electron.launch({
            args: ['--disable-gpu', path.resolve(__dirname, '../../apps/desktop')],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, LTX_HEADLESS: '1',
                LTX_USER_DATA: profile, LTX_DEV: '1', LTX_STUB_AI: '1', LTX_STUB_COMPILE: '1',
                LTX_SERVER_URL: 'http://127.0.0.1:1' }
        });
        return desktop.firstWindow();
    };
    const activeBadge = page => page.locator('#local-only-global-badge[aria-pressed="true"]');
    const signIn = page => page.getByText('Skip login (dev mode)').click();
    try {
        let page = await launch();
        await page.locator('#auth-overlay').waitFor();
        await page.locator('#local-only-global-badge').click();
        assert.match(await activeBadge(page).innerText(), /Local Only: ACTIVE/);
        assert.equal(await page.locator('#local-only').isChecked(), true);
        await signIn(page);
        await page.locator('#project-overlay').waitFor();
        await activeBadge(page).click();
        await page.locator('#local-only-global-badge[aria-pressed="false"]').waitFor();
        assert.equal(await page.locator('#local-only').isChecked(), false);
        await page.locator('#new-project-name').fill('Offline project');
        await page.locator('#create-project-btn').click();
        await page.locator('.project-info').click();
        await page.locator('.cm-content').waitFor();
        await page.locator('#local-only').check();
        await activeBadge(page).waitFor();
        assert.equal(await page.locator('#cloud-run').isDisabled(), true);
        await desktop.close();
        desktop = undefined;

        page = await launch();
        await activeBadge(page).waitFor();
        assert.equal(await page.locator('#local-only').isChecked(), true);
        await signIn(page);
        await page.locator('.project-info').click();
        await page.locator('.cm-content').fill('Offline edit');
        await page.evaluate(() => window.EditorView.saveAll());
        const id = await page.evaluate(() => window.editorSelection().projectId);
        assert.equal(await fs.readFile(path.join(profile, 'projects_data', id, 'main.tex'), 'utf8'), 'Offline edit');

        await page.locator('#logout-btn').click();
        await page.locator('#auth-overlay').waitFor();
        await desktop.evaluate(({ ipcMain }) => {
            ipcMain.removeHandler('list-projects');
            ipcMain.handle('list-projects', () => { throw new Error('Project list unavailable'); });
        });
        await signIn(page);
        await page.getByText('Unable to load projects on this device. Local Only mode is active.').waitFor();
    } finally {
        if (desktop) await desktop.close();
        await fs.rm(profile, { recursive: true, force: true });
    }
});
