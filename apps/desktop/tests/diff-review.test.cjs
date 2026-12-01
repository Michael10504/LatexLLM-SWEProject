const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { EditorState } = require('@codemirror/state');
const { history, undo } = require('@codemirror/commands');
const { installReview } = require('../dist/renderer/assistant/review');
const { applyAtomicChanges } = require('../dist/renderer/assistant/atomic');

test('selected hunks apply as one editor transaction and one undo restores every hunk', async () => {
    const dom = new JSDOM('<section></section>');
    global.window = dom.window;
    global.document = window.document;
    global.Option = window.Option;
    const input = 'old\nkeep\nold\nstay\nold';
    const before = 'prefix ' + input;
    let state = EditorState.create({doc: before, extensions: [history()]});
    let revision = 0;
    const view = {
        get state() { return state; },
        dispatch(spec) { state = spec.startState ? spec.state : state.update(spec).state; revision++; }
    };
    window.editorSelection = () => ({document: state.doc.toString(), text: input, from: 7, file: 'main.tex', revision, projectId: 'p', role: 'OWNER'});
    window.EditorView = {applyAtomicChanges: edits => applyAtomicChanges(view, edits)};
    const section = document.querySelector('section');
    const review = installReview(section);
    const show = () => review.show(window.editorSelection(), 'long replacement\nkeep\nnew\nstay\nnew');
    const click = label => Array.from(section.querySelectorAll('button')).find(b => b.textContent === label).click();
    show();
    assert.equal(state.doc.toString(), before);
    section.querySelectorAll('select').forEach(choice => choice.value = 'accept');
    section.querySelectorAll('select')[1].value = 'reject';
    click('Apply decisions');
    for (let i = 0; i < 100 && !revision; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(state.doc.toString(), 'prefix long replacement\nkeep\nold\nstay\nnew');
    assert.equal(revision, 1);
    assert.equal(undo(view), true);
    assert.equal(state.doc.toString(), before);
    show();
    click('Reject all');
    assert.equal(state.doc.toString(), before);
    show();
    revision++;
    window.dispatchEvent(new window.Event('editor:changed'));
    assert.ok(section.querySelector('button').disabled);
    assert.match(section.textContent, /Rerun/);
    dom.window.close();
});
test('LaTeX acceptance waits for validation and a changed partial batch needs its own compile', async () => {
    const dom = new JSDOM('<section></section>');
    global.window = dom.window; global.document = window.document; global.Option = window.Option;
    const snapshot = {projectId:'p', file:'main.tex', role:'EDITOR', revision:1, document:'one keep two', from:0, text:'one keep two'};
    window.editorSelection = () => snapshot;
    const writes = [];
    window.EditorView = {applyAtomicChanges: edits => writes.push(edits)};
    const section = document.querySelector('section');
    const candidates = [];
    let resolveCheck;
    installReview(section).show(snapshot, 'new keep last', text => {
        candidates.push(text);
        return new Promise(resolve => { resolveCheck = resolve; });
    });
    assert.equal(section.querySelector('button').disabled, true);
    resolveCheck(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(section.querySelector('button').disabled, false);
    section.querySelector('select').value = 'accept';
    Array.from(section.querySelectorAll('button')).find(b => b.textContent === 'Apply decisions').click();
    for (let i = 0; i < 100 && candidates.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(candidates, ['new keep last', 'new keep two']);
    resolveCheck(false);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes.length, 0);
    dom.window.close();
});
