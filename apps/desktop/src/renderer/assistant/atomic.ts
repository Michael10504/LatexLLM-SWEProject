import type { EditorView } from 'codemirror';
import { Transaction, type ChangeSpec } from '@codemirror/state';

export function applyAtomicChanges(view: EditorView, edits: {from: number; to: number; insert: string}[]): void {
    if (edits.length === 0) return;

    const changes: ChangeSpec = edits.map(({ from, to, insert }) => ({ from, to, insert }));
    view.dispatch({ changes, annotations: Transaction.userEvent.of('ai.apply') });
}
