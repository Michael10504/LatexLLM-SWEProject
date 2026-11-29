const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { merge } = require('../dist/main/merge');
const { FileStore } = require('../dist/main/FileStore');
const rules = require('../dist/main/syncFileRules');
const { SyncEngine } = require('../dist/main/syncEngine');
const { SyncEventsClient } = require('../dist/main/syncEventsClient');

function workspace(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'latex-sync-'));
    t.after(() => fs.rmSync(root, {recursive:true, force:true}));
    const files = new FileStore(root);
    const dir = files.initProjectDirectory('p');
    files.saveFile('p', 'main.tex', 'a\nb\nc\n');
    const state = {remoteProjectId:'remote', baseRev:1, mainFile:'main.tex', base:files.scan('p','main.tex')};
    return {files, dir, state};
}

test('line merge preserves independent hunks, CRLF, and local-only additions', () => {
    const base = {'x.tex':'one\r\ntwo\r\nthree\r\nfour'};
    const local = {'x.tex':'ONE\r\ntwo\r\nthree\r\nFOUR','a.sty':''};
    const remote = {'x.tex':'one\r\nTWO\r\nthree\r\nfour'};
    assert.deepEqual(merge(base,local,remote), {merged:{'x.tex':'ONE\r\nTWO\r\nthree\r\nFOUR','a.sty':''},conflicts:[]});
    assert.deepEqual(merge(base, local, local).conflicts, []);
});

test('overlapping text, binary, concurrent additions and edit/delete require a choice', () => {
    for (const [file, original, ours, theirs] of [
        ['x.tex','base','ours','theirs'], ['x.png','AA==','AQ==','Ag=='],
        ['x.tex',null,'','theirs'], ['x.tex','base','edit',null], ['x.tex','base',null,'edit']
    ]) {
        const tree = value => value === null ? {} : {[file]:value};
        assert.deepEqual(merge(tree(original),tree(ours),tree(theirs)).conflicts,
            [{path:file,local:ours,remote:theirs,text:file.endsWith('.tex')}]);
    }
});

test('wire rules and working tree omit metadata and compile outputs and preserve binary bytes', t => {
    const {files, dir} = workspace(t);
    for (const name of ['.recovery','.versions','.sync','.git']) {
        fs.mkdirSync(path.join(dir,name));
        fs.writeFileSync(path.join(dir,name,'hidden.tex'),'never sync');
    }
    for (const suffix of ['aux','log','fls','fdb_latexmk','synctex.gz','out','toc','lof','lot','bbl','blg','nav','snm','pdf']) {
        const output = 'main.' + suffix;
        assert.ok(rules.isCompileOutput(output, 'main.tex'));
        fs.writeFileSync(path.join(dir,output),'generated');
    }
    const bytes = Buffer.from([0,255,123]);
    fs.writeFileSync(path.join(dir,'Figure.pdf'),bytes);
    const tree = files.scan('p','main.tex');
    assert.deepEqual(Object.keys(tree).sort(), ['Figure.pdf','main.tex']);
    assert.equal(tree['Figure.pdf'], bytes.toString('base64'));
    files.applyTree('p','main.tex',tree,{...tree,'image.jpg':'AAE='});
    assert.deepEqual(fs.readFileSync(path.join(dir,'image.jpg')), Buffer.from([0,1]));
    for (const key of ['/x.tex','C:/x.tex','../x.tex','a//x.tex','a/./x.tex','bad?.tex','foo.js','a'.repeat(252)+'.tex']) {
        assert.throws(() => rules.normalisePath(key));
    }
    assert.equal(rules.normalisePath('a\\b.tex'), 'a/b.tex');
    assert.throws(() => rules.encodeContent('x.png','!!!'));
    rules.checkProjectLimits(500,100*1024*1024);
    assert.throws(() => rules.checkProjectLimits(501,1));
    assert.throws(() => rules.checkProjectLimits(1,100*1024*1024+1));
});

test('push replays the committed payload after a lost reply then pushes subsequent edits under a new ID', async t => {
    const {files,state} = workspace(t);
    const attempts = [];
    let disk;
    const persist = state => { disk = structuredClone(state); };
    const request = async (_route, _method, payload) => {
        attempts.push(structuredClone(payload));
        if (attempts.length === 1) throw new Error('connection lost');
        return {rev: attempts.length};
    };
    files.saveFile('p','main.tex','first');
    await assert.rejects(new SyncEngine('p',state,files,persist,request).push(), /lost/);
    files.saveFile('p','main.tex','second');
    await new SyncEngine('p',disk,files,persist,request).push();
    assert.deepEqual(attempts[0], attempts[1]);
    assert.notEqual(attempts[1].pushId, attempts[2].pushId);
    assert.equal(attempts[2].baseRev,2);
    assert.equal(disk.base['main.tex'],'second');
    assert.equal(disk.baseRev,3);
    assert.equal(disk.pending,undefined);
});

test('pull after a lost push reply remains read-only and preserves the retry key at the same head', async t => {
    const {files,state} = workspace(t);
    state.pending = {baseRev:1,pushId:'retry',changes:[{op:'upsert',path:'main.tex',content:'local'}]};
    files.saveFile('p','main.tex','local');
    const request = async route => {
        assert.equal(route,'/projects/remote/changes?since=1');
        return {headRev:1,mainFile:'main.tex',changes:[]};
    };
    await new SyncEngine('p',state,files,() => {},request).pull();
    assert.equal(state.pending.pushId,'retry');
    assert.equal(files.readFile('p','main.tex'),'local');
});

test('OUTDATED keeps the old base; pull merges and commits the remote base after conflict resolution', async t => {
    const {files,state} = workspace(t);
    files.saveFile('p','main.tex','a\nours\nc\n');
    const request = async route => {
        if (route.endsWith('/push')) throw Object.assign(new Error('Pull first'),{status:409});
        assert.equal(route,'/projects/remote/changes?since=1');
        return {headRev:3,mainFile:'main.tex',changes:[
            {op:'upsert',path:'main.tex',content:'a\ntheirs\nc\n'},
            {op:'upsert',path:'reference.bib',content:'new'}
        ]};
    };
    const engine = new SyncEngine('p',state,files,() => {},request);
    await assert.rejects(engine.push(), /Pull first/);
    assert.equal(state.pending,undefined);
    await engine.pull();
    assert.equal(state.baseRev,1);
    assert.equal(state.pull.conflicts.length,1);
    await assert.rejects(engine.push(), /conflicts/);
    engine.resolve('main.tex','merged','a\nboth\nc\n');
    assert.equal(state.baseRev,3);
    assert.equal(state.base['main.tex'],'a\ntheirs\nc\n');
    assert.equal(files.readFile('p','main.tex'),'a\nboth\nc\n');
    assert.equal(files.readFile('p','reference.bib'),'new');
    assert.equal(state.pull,undefined);
});

test('event channel dispatches only for its project, reconnects on demotion, stops on terminal closes', async t => {
    t.mock.timers.enable({apis:['setTimeout']});
    const received = [], sockets = [];
    const client = new SyncEventsClient(() => {
        const socket = new EventEmitter();
        socket.terminate = socket.close = () => {};
        sockets.push(socket);
        return socket; // deliberately no application send method
    }, event => received.push(event));
    client.open('local','remote');
    sockets[0].emit('message', JSON.stringify({type:'HELLO',projectId:'wrong',headRev:5,role:'OWNER'}));
    assert.equal(received.length,0);
    sockets[0].emit('message', JSON.stringify({type:'HELLO',projectId:'remote',headRev:5,role:'EDITOR'}));
    assert.equal(received[0].projectId,'local');
    sockets[0].emit('message', JSON.stringify({type:'REVISION',projectId:'remote',rev:6,kind:'PUSH',by:'owner',paths:['main.tex']}));
    assert.deepEqual(received.at(-1).paths,['main.tex']);
    sockets[0].emit('message', JSON.stringify({type:'ROLE_UPDATED',projectId:'remote',role:'VIEWER'}));
    assert.equal(received.at(-1).role,'VIEWER');
    sockets[0].emit('close',4001);
    t.mock.timers.tick(1);
    assert.equal(sockets.length,2);
    sockets[1].emit('close',1006);
    t.mock.timers.tick(500);
    assert.equal(sockets.length,3);
    for (const [code,reason] of [[4401,'SESSION_INVALIDATED'],[4403,'ACCESS_REVOKED'],[4410,'PROJECT_DELETED']]) {
        client.open('local','remote');
        const count = sockets.length;
        sockets.at(-1).emit('close',code);
        assert.equal(received.at(-1).reason,reason);
        t.mock.timers.tick(60000);
        assert.equal(sockets.length,count);
    }
    client.open('local','remote');
    sockets.at(-1).emit('close',1006);
    const count = sockets.length;
    client.stop();
    t.mock.timers.tick(60000);
    assert.equal(sockets.length,count);
    client.open('another-local','another-remote');
    const notifications = received.length;
    sockets.at(-1).emit('message', JSON.stringify({type:'FORCE_DISCONNECT',projectId:'another-remote',reason:'ACCESS_REVOKED'}));
    sockets.at(-1).emit('close',4403);
    assert.equal(received.length,notifications+1);
    assert.equal(received.at(-1).projectId,'another-local');
    assert.equal(received.at(-1).reason,'ACCESS_REVOKED');
});
