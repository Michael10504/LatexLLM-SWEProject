import diffSequences from 'diff-sequences';
import type { Tree, Change, Conflict } from '../shared/sync';
import { isTextPath } from './syncFileRules';

export function changes(base: Tree, next: Tree): Change[] {
    const result: Change[] = [];
    for (const path of new Set([...Object.keys(base), ...Object.keys(next)])) {
        if (base[path] === next[path]) continue;
        result.push(next[path] === undefined ? { op: 'delete', path } : { op: 'upsert', path, content: next[path] });
    }
    return result;
}

interface Hunk { start: number; end: number; lines: string[] }
function hunks(base: string[], side: string[]): Hunk[] {
    const result: Hunk[] = [];
    let a = 0, b = 0;
    const match = (count: number, left: number, right: number) => {
        if (a !== left || b !== right) result.push({ start: a, end: left, lines: side.slice(b, right) });
        a = left + count;
        b = right + count;
    };
    diffSequences(base.length, side.length, (i, j) => base[i] === side[j], match);
    match(0, base.length, side.length);
    return result;
}

function mergeText(base: string, local: string, remote: string): string | undefined {
    const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const original = lines(base);
    const edits = [...hunks(original, lines(local)), ...hunks(original, lines(remote))]
        .sort((a, b) => a.start - b.start || a.end - b.end);
    const result: string[] = [];
    let end = 0;
    let previous: Hunk | undefined;
    for (const edit of edits) {
        if (previous && previous.start === edit.start && previous.end === edit.end) {
            if (previous.lines.join('') === edit.lines.join('')) continue;
            return undefined;
        }
        if (edit.start < end) return undefined;
        result.push(original.slice(end, edit.start).join(''), edit.lines.join(''));
        end = edit.end;
        previous = edit;
    }
    return result.join('') + original.slice(end).join('');
}

export function merge(base: Tree, local: Tree, remote: Tree) {
    const merged = { ...local };
    const conflicts: Conflict[] = [];
    for (const change of changes(base, remote)) {
        const path = change.path, ours = local[path], theirs = remote[path];
        if (ours === theirs) continue;
        if (ours === base[path]) {
            if (theirs === undefined) delete merged[path];
            else merged[path] = theirs;
            continue;
        }
        const text = isTextPath(path);
        const combined = text && [base[path], ours, theirs].every(value => value !== undefined)
            ? mergeText(base[path], ours, theirs) : undefined;
        if (combined !== undefined) merged[path] = combined;
        else conflicts.push({ path, text, local: ours ?? null, remote: theirs ?? null });
    }
    return { merged, conflicts };
}
