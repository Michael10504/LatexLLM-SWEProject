const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { _electron } = require('playwright-core');

test('local history saves milestones, compares unsaved edits, and restores in one undo step', async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'latexllm-versions-'));
    let desktop;
    try {
        desktop = await _electron.launch({
            args: ['--disable-gpu', path.resolve(__dirname, '../../apps/desktop')],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, LTX_HEADLESS: '1', LTX_USER_DATA: profile,
                LTX_DEV: '1', LTX_STUB_AI: '1', LTX_STUB_COMPILE: '1' }
        });
        const page = await desktop.firstWindow();
        const login = () => page.getByText('Skip login (dev mode)').click();
        const editor = page.locator('.cm-content');
        const replaceDocument = async text => {
            await editor.press('Control+a');
            await page.keyboard.insertText(text);
        };
        const drawer = page.locator('#version-history-drawer');
        const history = page.locator('#version-history-btn');
        await login();
        await page.locator('#new-project-name').fill('History project');
        await page.locator('#create-project-btn').click();
        await page.locator('.project-info').click();
        await editor.waitFor();
        await replaceDocument('first KEEP last');
        await page.evaluate(() => window.EditorView.applyAtomicChanges([
            { from: 0, to: 5, insert: 'long replacement' },
            { from: 11, to: 15, insert: 'end' }
        ]));
        assert.equal(await page.evaluate(() => window.editorSelection().document), 'long replacement KEEP end');
        await editor.press('Control+z');
        assert.equal(await page.evaluate(() => window.editorSelection().document), 'first KEEP last');
        for (const task of ['notes','outline','clarity','tone','grammar']) {
            for (let trial = 0; trial < 2; trial++) {
                const line = await editor.locator('.cm-line').first().boundingBox();
                await page.mouse.move(line.x + 1, line.y + line.height / 2);
                await page.mouse.down();
                await page.mouse.move(line.x + line.width - 1, line.y + line.height / 2, {steps: 8});
                await page.mouse.up();
                assert.ok(await page.evaluate(() => window.editorSelection().text.trim().length));
                await page.locator('#ai-task-' + task).click();
                const accept = page.getByRole('button', { name: 'Accept all', exact: true });
                await accept.waitFor();
                assert.equal(await page.evaluate(() => window.editorSelection().document), 'first KEEP last');
                await accept.click();
                await accept.waitFor({state: 'detached'});
                assert.match(await page.evaluate(() => window.editorSelection().document), /DEMO STUB/);
                await editor.press('Control+z');
                assert.equal(await page.evaluate(() => window.editorSelection().document), 'first KEEP last');
            }
        }
        await history.click();
        await drawer.getByText('No snapshots yet.').waitFor();
        await replaceDocument('First draft');
        await drawer.getByLabel('Milestone label').fill('Draft 1');
        await drawer.getByRole('button', { name: 'Save milestone' }).click();
        const draft = drawer.locator('li').filter({ has: page.getByText('Draft 1', { exact: true }) });
        await draft.waitFor();
        await editor.press('Control+s'); // A manual save of an unchanged buffer still creates a snapshot.
        await drawer.getByText('Manual Save', { exact: true }).waitFor();
        await replaceDocument('Uncommitted revision');
        await draft.getByText('Compare').click();
        const comparison = page.locator('#version-compare-modal');
        await comparison.waitFor();
        assert.deepEqual(await comparison.locator('pre').allTextContents(), ['First draft', 'Uncommitted revision']);
        await comparison.getByText('Close').click();
        await page.evaluate(() => {
            window.DiffView = { openVersionComparison: payload => {
                window.testComparison = payload;
                document.body.dataset.compared = 'yes';
            } };
        });
        await draft.getByText('Compare').click();
        await page.locator('body[data-compared=yes]').waitFor();
        assert.equal(await page.evaluate(() => window.testComparison.readOnly), true);
        assert.equal(await page.evaluate(() => window.testComparison.currentContent), 'Uncommitted revision');
        page.once('dialog', dialog => dialog.accept());
        await draft.getByText('Restore').click();
        await drawer.getByText('Restored: Draft 1', { exact: true }).waitFor();
        const id = await page.evaluate(() => window.editorSelection().projectId);
        const project = path.join(profile, 'projects_data', id);
        assert.equal(await fs.readFile(path.join(project, 'main.tex'), 'utf8'), 'First draft');
        await editor.press('Control+z');
        assert.equal(await page.evaluate(() => window.editorSelection().document), 'Uncommitted revision');
        await page.evaluate(async projectId => {
            await window.electronAPI.saveFile({ projectId, relativePath: 'other.tex', content: 'Other' });
            await window.EditorView.open('other.tex');
        }, id);
        await drawer.getByText('No snapshots yet.').waitFor();
        assert.equal(await fs.readFile(path.join(project, 'main.tex'), 'utf8'), 'Uncommitted revision');
        const versions = await page.evaluate(projectId => window.electronAPI.listVersions({ projectId }), id);
        assert.deepEqual(versions.map(v => v.label), ['Restored: Draft 1', 'Manual Save', 'Draft 1']);
        assert.ok(versions.every(v => v.authorId === 'dev' && v.relativePath === 'main.tex'));

        await page.locator('#logout-btn').click();
        await page.locator('#auth-overlay').waitFor();
        assert.equal(await history.isHidden(), true);
        assert.equal(await drawer.isHidden(), true);
        const db = new DatabaseSync(path.join(profile, 'app_metadata.db'));
        try {
            db.prepare("UPDATE projects SET role = 'VIEWER' WHERE id = ?").run(id);
        } finally { db.close(); }
        await login();
        await page.locator('.project-info').click();
        await history.click();
        await draft.waitFor();
        assert.equal(await drawer.getByText('Save milestone').isDisabled(), true);
        assert.equal(await draft.getByText('Restore').isDisabled(), true);
        await draft.getByText('Compare').click();
        const versionId = versions[0].id;
        await assert.rejects(page.evaluate(data => window.electronAPI.restoreVersion(data), { projectId: id, versionId }), /Viewers/);
        await assert.rejects(page.evaluate(projectId => window.electronAPI.createVersion({
            projectId, relativePath: 'main.tex', authorId: 'other', content: 'Viewer'
        }), id), /Viewers/);
    } finally {
        if (desktop) await desktop.close();
        await fs.rm(profile, { recursive: true, force: true });
    }
});
