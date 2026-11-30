import * as fs from 'node:fs';
import { StubCompileService } from '../src/StubCompileService';

describe('StubCompileService', () => {
  const project = { id: 'demo', rootDir: '/tmp/demo' };

  it('returns a sample PDF without inventing source diagnostics', async () => {
    const s = new StubCompileService(10);
    const r = await s.compile(project);
    expect(r.status).toBe('SUCCESS');
    expect(fs.readFileSync(r.pdfPath!).subarray(0, 5).toString()).toBe('%PDF-');
    expect(s.getLatestLog(project)).toHaveLength(0);
  });

  it('a second compile cancels the first', async () => {
    const s = new StubCompileService(50);
    const first = s.compile(project);
    const second = s.compile(project);
    await expect(first).resolves.toMatchObject({ status: 'CANCELLED' });
    await expect(second).resolves.toMatchObject({ status: 'SUCCESS' });
  });

  it('getFirstError is null unless a test plants an error (so Task 8 can be built without Docker)', () => {
    const s = new StubCompileService(10);
    expect(s.getFirstError('demo')).toBeNull();
    const ctx = { projectId: 'demo', message: 'Undefined control sequence.', file: 'main.tex', line: 5, contextLines: ['a'], contextStartLine: 5, errorLineIndex: 0, errorCount: 1, stale: false, compiledAt: 1 };
    s.setFirstError('demo', ctx);
    expect(s.getFirstError('demo')).toEqual(ctx);
    expect(s.getLatestErrors('demo')).toEqual(ctx);
    s.setFirstError('demo', null);
    expect(s.getFirstError('demo')).toBeNull();
  });

  it('validateProposedPatch (stub): clean text compiles cleanly, \\badcommand fails on its line, bad arguments are rejected', async () => {
    const s = new StubCompileService(10);
    const p = { id: 'demo', rootDir: '/x' };
    await expect(s.validateProposedPatch(p, 'main.tex', 'fine')).resolves.toMatchObject({ status: 'SUCCESS', compilesCleanly: true });
    const bad = await s.validateProposedPatch(p, 'main.tex', 'a\nb \\badcommand\nc');
    expect(bad).toMatchObject({ status: 'FAILED', compilesCleanly: false });
    expect(bad.errors[0]).toMatchObject({ file: 'main.tex', line: 2, message: 'Undefined control sequence.' });
    await expect(s.validateProposedPatch(p, '../x.tex', 'a')).resolves.toMatchObject({ status: 'INVALID_REQUEST', compilesCleanly: false });
    await expect(s.cancelValidation('demo')).resolves.toBeUndefined();
  });

  it('setValidator replaces the stub behaviour for tests of Task 6-8', async () => {
    const s = new StubCompileService(10);
    s.setValidator(async () => ({ status: 'TIMEOUT', compilesCleanly: false, errors: [], newErrors: [], durationMs: 1 }));
    await expect(s.validateProposedPatch({ id: 'd', rootDir: '/x' }, 'main.tex', 'a')).resolves.toMatchObject({ status: 'TIMEOUT' });
  });
});
