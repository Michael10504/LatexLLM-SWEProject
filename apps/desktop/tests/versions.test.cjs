const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { FileStore } = require('../dist/main/FileStore');
const { createVersion, getVersion, listVersions } = require('../dist/main/versionService');

test('concurrent snapshots keep separate index entries and stay outside editable project files', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'latexllm-history-store-'));
    try {
        const store = new FileStore(root);
        const dir = store.initProjectDirectory('project');
        const stats = store.calculateStats('project');
        const files = ['main.tex', 'chapters/results.tex'];
        const versions = await Promise.all(files.map(relativePath =>
            createVersion(dir, { projectId: 'project', relativePath, authorId: 'editor', content: relativePath })));
        assert.deepEqual(await listVersions(dir), [...versions].reverse());
        assert.deepEqual(await listVersions(dir, files[0]), [versions[0]]);
        assert.equal((await getVersion(dir, versions[1].id)).content, files[1]);
        assert.deepEqual(store.calculateStats('project'), stats);
        assert.throws(() => store.saveFile('project', '.versions/' + versions[0].id + '.tex', 'overwrite'), /Reserved/);
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});
