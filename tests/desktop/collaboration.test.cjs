const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { _electron } = require('playwright-core');

test('two collaborators import, accept, download, merge, restore and receive live permission changes', {timeout:180000}, async () => {
    const root = path.resolve(__dirname,'../..');
    const temp = await fs.mkdtemp(path.join(os.tmpdir(),'latex-ws2-'));
    const db = path.join(temp,'ws1.db');
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'file:' + db.split(path.sep).join('/');
    await fs.writeFile(db,'');
    execFileSync(process.execPath,[require.resolve('prisma/build/index.js'),'migrate','deploy','--schema','apps/server/prisma/schema.prisma'],
        {cwd:root,env:process.env,timeout:60000,stdio:'pipe'});
    const { app } = require('../../apps/server/dist/app');
    const { projectEvents } = require('../../apps/server/dist/sync/ProjectEvents');
    const { prisma } = require('../../apps/server/dist/config/db');
    const server = app.listen(0,'127.0.0.1');
    await new Promise(resolve => server.once('listening',resolve));
    projectEvents.attach(server);
    const url = 'http://127.0.0.1:' + server.address().port;
    const call = async (route,method='GET',body,token) => {
        const response = await fetch(url + route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
            body: body && JSON.stringify(body)});
        const result = await response.json();
        assert.ok(response.ok, route + ': ' + (result.error ?? response.status));
        return result;
    };
    let desktop;
    try {
        const password = 'Collaboration!123';
        for (const username of ['owner','writer']) await call('/register','POST',{username,password});
        const owner = (await call('/login','POST',{username:'owner',password})).token;
        desktop = await _electron.launch({args:['--disable-gpu',path.join(root,'apps/desktop')],
            env:{...process.env,ELECTRON_RUN_AS_NODE:undefined,LTX_HEADLESS:'1',LTX_STUB_AI:'1',LTX_STUB_COMPILE:'1',
                LTX_USER_DATA:path.join(temp,'profile'),LTX_SERVER_URL:url}});
        const page = await desktop.firstWindow();
        page.setDefaultTimeout(15000);
        const login = async username => {
            await page.locator('#username-input').fill(username);
            await page.locator('#password-input').fill(password);
            await page.locator('#auth-submit-btn').click();
            await page.locator('#project-overlay').waitFor();
        };
        const edit = text => page.evaluate(insert => window.EditorView.applyAtomicChanges([
            {from:0,to:window.editorSelection().document.length,insert}
        ]),text);
        await login('owner');
        await page.locator('#new-project-name').fill('Shared paper');
        await page.locator('#create-project-btn').click();
        await page.getByText('Upload / Sync',{exact:true}).click();
        await page.getByText('Upload / Sync',{exact:true}).waitFor({state:'detached'});
        await page.locator('.project-info').click();
        await page.locator('#sync-share').click();
        await page.getByPlaceholder('Username',{exact:true}).fill('writer');
        await page.getByRole('button',{name:'Invite',exact:true}).click();
        await page.getByRole('button',{name:'Revoke',exact:true}).waitFor();
        await page.locator('.collab-dialog').getByText('Close',{exact:true}).click();
        await page.locator('#logout-btn').click();
        await login('writer');
        await page.getByRole('button',{name:'Accept',exact:true}).click();
        await page.getByRole('button',{name:'Download',exact:true}).click();
        await page.locator('.project-info').click();
        await page.locator('.cm-content').waitFor();
        const id = await page.evaluate(() => window.editorSelection().projectId);
        const remoteId = (await call('/projects','GET',undefined,owner)).projects[0].id;
        const route = '/projects/' + remoteId;
        await edit('first');
        await page.locator('.cm-content').press('Control+s');
        await page.getByText('Synced r2',{exact:true}).waitFor();
        const first = (await call(route+'/versions','GET',undefined,owner)).versions[0];
        assert.equal(first.authorId,'writer');
        await edit('local');
        await call(route+'/push','POST',{baseRev:2,pushId:'other-writer',changes:[{op:'upsert',path:'main.tex',content:'remote'}]},owner);
        await page.getByText('Remote changes available — Pull',{exact:true}).waitFor();
        await page.locator('#sync-pull').click();
        await page.getByLabel('Merged result').fill('merged');
        await page.getByText('Save Merged',{exact:true}).click();
        await page.getByText('Unsynced changes',{exact:true}).waitFor();
        await page.locator('#sync-push').click();
        await page.getByText('Synced r4',{exact:true}).waitFor();
        assert.equal((await call(route+'/snapshot','GET',undefined,owner)).files[0].content,'merged');
        await page.locator('#version-history-btn').click();
        page.once('dialog', d => d.accept());
        await page.getByRole('button',{name:'Restore project',exact:true}).click();
        await page.getByText('Synced r5',{exact:true}).waitFor();
        assert.equal(await page.evaluate(() => window.editorSelection().document),'first');
        await page.getByRole('button',{name:'Close version history'}).click();
        await call(route+'/members/writer','PUT',{role:'VIEWER'},owner);
        await page.locator('#view-only').waitFor();
        assert.equal(await page.locator('.cm-content').getAttribute('contenteditable'),'false');
        await assert.rejects(page.evaluate(id => window.sync.push(id),id),/Viewers/);
        await call(route+'/members/writer','DELETE',undefined,owner);
        await page.locator('#project-overlay').waitFor();
        await assert.rejects(page.evaluate(id => window.electronAPI.readFile({projectId:id,relativePath:'main.tex'}),id),/access denied/);
    } finally {
        if (desktop) await desktop.close();
        await projectEvents.shutdown();
        await new Promise(resolve => server.close(resolve));
        await prisma.$disconnect();
        await fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
    }
});
