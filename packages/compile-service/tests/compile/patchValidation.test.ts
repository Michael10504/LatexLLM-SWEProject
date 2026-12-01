import { checkPatchRequest, diffNewErrors, invalidRequest, MAX_PATCH_BYTES } from '../../src/compile/patchValidation';

describe('checkPatchRequest (TR-01.1 argument checks)', () => {
  it('accepts project-relative .tex/.bib/.sty files and normalizes the path', () => {
    expect(checkPatchRequest('main.tex', 'x')).toEqual({ ok: true, file: 'main.tex' });
    expect(checkPatchRequest('chapters\\intro.tex', 'x')).toEqual({ ok: true, file: 'chapters/intro.tex' });
    expect(checkPatchRequest('./a//b/refs.BIB', 'x')).toEqual({ ok: true, file: 'a/b/refs.BIB' });
    expect(checkPatchRequest('style.sty', '')).toEqual({ ok: true, file: 'style.sty' }); // an empty file is a legal patch result
  });
  it.each([
    ['../x.tex', 'inside the project'],
    ['a/../../x.tex', 'inside the project'],
    ['/etc/passwd.tex', 'relative'],
    ['C:\\Windows\\x.tex', 'relative'],
    ['c:x.tex', 'relative'],
    ['.hidden.tex', 'hidden'],
    ['dir/.git/x.tex', 'hidden'],
    ['image.png', 'Only'],
    ['main', 'Only'],
    ['script.sh', 'Only'],
    ['latexmkrc', 'Only'],
    ['', 'non-empty'],
    ['   ', 'non-empty'],
    ['.', 'not a valid path'],
    ['a\0b.tex', 'not a valid path'],
  ])('rejects targetFile %p', (file, why) => {
    const r = checkPatchRequest(file, 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain(why);
  });
  it('rejects non-string arguments', () => {
    expect(checkPatchRequest(42, 'x').ok).toBe(false);
    expect(checkPatchRequest('main.tex', 42).ok).toBe(false);
    expect(checkPatchRequest(undefined, undefined).ok).toBe(false);
    expect(checkPatchRequest({}, 'x').ok).toBe(false);
  });
  it('rejects a path that is too long and content with a NUL character', () => {
    expect(checkPatchRequest('a'.repeat(300) + '.tex', 'x').ok).toBe(false);
    expect(checkPatchRequest('main.tex', 'a\0b').ok).toBe(false);
  });
  it('size limit is in UTF-8 bytes: exactly at the limit is fine, one byte over is refused', () => {
    expect(checkPatchRequest('main.tex', 'a'.repeat(MAX_PATCH_BYTES)).ok).toBe(true);
    expect(checkPatchRequest('main.tex', 'a'.repeat(MAX_PATCH_BYTES + 1)).ok).toBe(false);
    expect(checkPatchRequest('main.tex', 'é'.repeat(MAX_PATCH_BYTES / 2 + 1)).ok).toBe(false); // 2 bytes each
    expect(checkPatchRequest('main.tex', 'a'.repeat(5 * 1024 * 1024)).ok).toBe(false);
  });
});

describe('diffNewErrors', () => {
  const e = (message: string, file = 'main.tex', line = 1) => ({ level: 'ERROR' as const, file, line, message });
  it('keeps only errors the latest real build did not have; a changed line number does not make an error new', () => {
    const baseline = [e('Undefined control sequence.', 'main.tex', 5), e('Missing $ inserted.', 'a.tex', 2)];
    const now = [e('Undefined control sequence.', 'main.tex', 9), e('Runaway argument?', 'main.tex', 12)];
    expect(diffNewErrors(now, baseline)).toEqual([e('Runaway argument?', 'main.tex', 12)]);
  });
  it('counts occurrences: one more error of a known kind in the same file is reported as new', () => {
    const base = [e('Undefined control sequence.', 'main.tex', 5)];
    const now = [e('Undefined control sequence.', 'main.tex', 5), e('Undefined control sequence.', 'main.tex', 9)];
    expect(diffNewErrors(now, base)).toEqual([e('Undefined control sequence.', 'main.tex', 9)]);
    expect(diffNewErrors([e('X'), e('X'), e('X')], [e('X'), e('X')])).toHaveLength(1);
  });
  it('same message in another file is new', () => {
    expect(diffNewErrors([e('X', 'b.tex')], [e('X', 'a.tex')])).toHaveLength(1);
  });
  it('without a baseline every error is new; warnings in the baseline are ignored', () => {
    expect(diffNewErrors([e('X')], [])).toHaveLength(1);
    expect(diffNewErrors([e('X')], [{ level: 'WARNING', file: 'main.tex', message: 'X' }])).toHaveLength(1);
  });
  it('non-errors are never reported as new errors', () => {
    expect(diffNewErrors([{ level: 'WARNING', message: 'w' }], [])).toEqual([]);
  });
});

describe('invalidRequest', () => {
  it('never compiles cleanly and carries the reason', () => {
    expect(invalidRequest('nope')).toEqual({ status: 'INVALID_REQUEST', compilesCleanly: false, errors: [{ level: 'ERROR', message: 'nope' }], newErrors: [], durationMs: 0 });
  });
});
