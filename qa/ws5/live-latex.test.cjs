const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

test('live Docker gates table, caption, and syntax repair in the desktop editor', { timeout: 420000 }, async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'latexllm-live-review-'));
    let desktop;
    try {
        desktop = await _electron.launch({
            args: ['--disable-gpu', path.resolve(__dirname, '../../apps/desktop')],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, LTX_HEADLESS: '1',
                LTX_USER_DATA: profile, LTX_DEV: '1', LTX_STUB_AI: undefined, LTX_STUB_COMPILE: undefined }
        });
        const page = await desktop.firstWindow();
        page.setDefaultTimeout(120000);
        await page.getByText('Skip login (dev mode)').click();
        await page.locator('#new-project-name').fill('LaTeX shadow validation');
        await page.locator('#create-project-btn').click();
        await page.locator('.project-info').click();
        const editor = page.locator('.cm-content');
        await editor.waitFor();
        const snapshot = () => page.evaluate(() => window.editorSelection());
        const project = (await snapshot()).projectId;
        const file = path.join(profile, 'projects_data', project, 'main.tex');
        const body = content => ['\\documentclass{article}', '\\begin{document}', content, '\\end{document}'].join('\n');
        const replace = async text => {
            await editor.press('Control+a');
            await page.keyboard.insertText(text);
            await page.evaluate(() => window.EditorView.saveAll());
        };
        const compile = () => page.evaluate(projectId => window.ws3.compile(projectId), project);
        const select = async text => {
            const line = editor.locator('.cm-line').filter({ hasText: text });
            const box = await line.boundingBox();
            await page.mouse.move(box.x + 1, box.y + box.height / 2);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, {steps: 8});
            await page.mouse.up();
            assert.equal((await snapshot()).text, text);
        };
        const accept = page.getByRole('button', { name: 'Accept all', exact: true });
        const review = page.locator('#ai-review');
        const cases = [
            {task:'table', source:body('Name,Score\nAlpha,12'), selection:'Name,Score\nAlpha,12', pattern:/\\begin\{tabular\}/},
            {task:'caption', source:body('\\begin{figure}\nTemperature rises from 20 to 25 degrees.\n\\end{figure}'),
                selection:'Temperature rises from 20 to 25 degrees.', pattern:/\\caption\{/},
            {task:'latex', source:body('\\textbff{Example}'), pattern:/\\textbf\{Example\}/}
        ];
        for (const item of cases) {
            await replace(item.source);
            if (item.task === 'latex') {
                const initial = await compile();
                assert.equal(initial.status, 'FAILED', JSON.stringify(initial));
                assert.ok(initial.log.some(entry => /Undefined control sequence/i.test(entry.message)));
                assert.equal((await snapshot()).text, '');
            } else if (item.task === 'table') {
                const first = await editor.locator('.cm-line').filter({hasText:'Name,Score'}).boundingBox();
                const last = await editor.locator('.cm-line').filter({hasText:'Alpha,12'}).boundingBox();
                await page.mouse.move(first.x + 1, first.y + first.height / 2);
                await page.mouse.down();
                await page.mouse.move(last.x + last.width - 1, last.y + last.height / 2, {steps: 8});
                await page.mouse.up();
                assert.equal((await snapshot()).text, item.selection);
            } else {
                await select(item.selection);
            }
            await page.locator('#ai-task-' + item.task).click();
            const verdict = review.getByText(/Proposed LaTeX compiled successfully|Validation failed|Source changed/);
            await verdict.waitFor();
            assert.equal(await verdict.innerText(), 'Proposed LaTeX compiled successfully.',
                item.task + ': ' + await page.locator('#ai-output').inputValue());
            assert.equal((await snapshot()).document, item.source);
            assert.equal(await fs.readFile(file, 'utf8'), item.source);
            await accept.click();
            await accept.waitFor({state:'detached'});
            assert.match((await snapshot()).document, item.pattern);
            await page.evaluate(() => window.EditorView.saveAll());
            const result = await compile();
            assert.equal(result.status, 'SUCCESS', JSON.stringify(result));
            await editor.press('Control+z');
            assert.equal((await snapshot()).document, item.source);
            console.log(item.task + ': live shadow compile and applied build passed, original restored with Ctrl+Z, ' +
                (item.selection ? '3 mouse actions' : '2 mouse actions after compile'));
        }
        const invalid = 'Temperature rises from 20 to 25 degrees.';
        await replace(body(invalid));
        await select(invalid);
        await page.locator('#ai-task-caption').click();
        const baseline = await compile();
        assert.equal(baseline.status, 'SUCCESS', JSON.stringify(baseline));
        await review.getByText('Validation failed or the sandbox is unavailable.', {exact:false}).waitFor();
        assert.match(await page.locator('#ai-output').inputValue(), /\\caption\{/);
        assert.equal(await accept.isDisabled(), true);
        assert.equal((await snapshot()).document, body(invalid));
        assert.equal(await fs.readFile(file, 'utf8'), body(invalid));
        const generated = await page.locator('#ai-output').inputValue();
        await replace(body(invalid + generated));
        const rejected = await compile();
        assert.equal(rejected.status, 'FAILED', JSON.stringify(rejected));
        assert.ok(rejected.log.some(entry => /caption outside float/i.test(entry.message)), JSON.stringify(rejected));
        console.log('caption outside figure: Docker rejected the proposal; Accept stayed disabled and source was preserved');
    } finally {
        if (desktop) await desktop.close();
        await fs.rm(profile, {recursive:true, force:true});
    }
});
