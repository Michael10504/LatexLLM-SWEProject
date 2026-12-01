const { diffWordsWithSpace }: {
    diffWordsWithSpace(before: string, after: string): { value: string; added?: boolean; removed?: boolean }[];
} = require('diff');


type Snapshot = ReturnType<NonNullable<Window['editorSelection']>>;

export function installReview(container: HTMLElement) {
    let source: Snapshot | undefined;
    let buttons: HTMLButtonElement[] = [];
    let stale = false;
    const notice = document.createElement('p');
    const current = () => {
        const now = window.editorSelection?.();
        return !!source && !!now && source.projectId === now.projectId && source.file === now.file
            && source.revision === now.revision && now.role !== 'VIEWER' && !!window.EditorView;
    };
    const refresh = () => {
        if (source && !current()) {
            stale = true;
            buttons.forEach(button => button.disabled = true);
            notice.textContent = 'Source changed or unavailable. Rerun the task to accept changes.';
        }
    };
    window.addEventListener('editor:changed', refresh);
    const clear = () => {
        source = undefined;
        buttons = [];
        stale = false;
        notice.textContent = '';
        container.replaceChildren();
    };
    window.DiffView = { openVersionComparison(comparison) {
        const dialog = document.querySelector<HTMLDialogElement>('#version-compare-modal')!;
        dialog.querySelector('h2')!.textContent = comparison.title;
        const [old, next] = dialog.querySelectorAll('section');
        old.querySelector('h3')!.textContent = comparison.originalLabel;
        next.querySelector('h3')!.textContent = comparison.currentLabel;
        const before = old.querySelector('pre')!, after = next.querySelector('pre')!;
        before.replaceChildren(); after.replaceChildren();
        for (const part of diffWordsWithSpace(comparison.originalContent, comparison.currentContent)) {
            if (!part.added) before.append(mark(part.removed ? 'del' : 'span', part.value));
            if (!part.removed) after.append(mark(part.added ? 'ins' : 'span', part.value));
        }
        dialog.showModal();
    }};
    function button(label: string, action: () => void) {
        const element = document.createElement('button');
        element.textContent = label;
        element.onclick = action;
        return element;
    }
    return { clear, show(snapshot: Snapshot, output: string, validate?: (candidate: string) => Promise<boolean>, replaceSelection = false) {
        clear();
        source = snapshot;
        const hash = (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        const sourceHash = hash(snapshot.document);
        // Replace the whole selection as one change (table task), otherwise diff word by word.
        const edits = replaceSelection
            ? (output === snapshot.text ? [] : [{from: snapshot.from, to: snapshot.from + snapshot.text.length, insert: output, removed: snapshot.text}])
            : hunks(snapshot.text, output, snapshot.from);
        if (!edits.length) { container.textContent = 'No changes proposed.'; return; }
        const choices = edits.map(edit => {
            const row = document.createElement('fieldset');
            const preview = document.createElement('pre');
            preview.append(mark('del', edit.removed), mark('ins', edit.insert));
            const choice = document.createElement('select');
            choice.setAttribute('aria-label', 'Decision for change ' + (container.childElementCount + 1));
            choice.add(new Option('Skip hunk', 'skip'));
            choice.add(new Option('Accept hunk', 'accept'));
            choice.add(new Option('Reject hunk', 'reject'));
            row.append(preview, choice); container.append(row);
            return choice;
        });
        let verified: string | undefined;
        const candidate = (selected: typeof edits) => selected.reduceRight((text, edit) =>
            text.slice(0, edit.from) + edit.insert + text.slice(edit.to), snapshot.document);
        async function verify(text: string) {
            if (!validate || verified === text) return true;
            notice.textContent = 'Checking proposed LaTeX in the compile sandbox…';
            try {
                if (await validate(text)) { verified = text; return true; }
            } catch { /* The sandbox must confirm success before acceptance. */ }
            if (source === snapshot) notice.textContent = 'Validation failed or the sandbox is unavailable. Source unchanged.';
            return false;
        }
        async function apply(all: boolean) {
            refresh();
            if (stale || !current()) return;
            const [originalHash, activeHash] = await Promise.all([sourceHash, hash(window.editorSelection!().document)]);
            if (source !== snapshot) return;
            if (!current() || !new Uint8Array(originalHash).every((byte, i) => byte === new Uint8Array(activeHash)[i])) {
                stale = true;
                buttons.forEach(button => button.disabled = true);
                notice.textContent = 'Source changed. Rerun the task.';
                return;
            }
            const accepted = edits.filter((_, index) => all || choices[index].value === 'accept');
            if (accepted.length && (!await verify(candidate(accepted)) || source !== snapshot || !current())) return;
            if (accepted.length) window.EditorView!.applyAtomicChanges(accepted.map(({from,to,insert}) => ({from,to,insert})));
            clear();
        }
        buttons = [button('Accept all', () => apply(true)), button('Apply decisions', () => apply(false))];
        container.append(...buttons, button('Reject all', clear), notice);
        if (validate) {
            buttons.forEach(b => b.disabled = true);
            void verify(candidate(edits)).then(ok => {
                if (ok && source === snapshot && current()) {
                    buttons.forEach(b => b.disabled = false);
                    notice.textContent = 'Proposed LaTeX compiled successfully.';
                }
            });
        }
        refresh();
    }};
}

function mark(tag: string, value: string) {
    const element = document.createElement(tag);
    element.textContent = value;
    return element;
}

export function hunks(original: string, output: string, offset: number) {
    const edits: {from: number; to: number; insert: string; removed: string}[] = [];
    let edit: typeof edits[number] | undefined;
    for (const part of diffWordsWithSpace(original, output)) {
        if (!part.added && !part.removed) { edit = undefined; offset += part.value.length; continue; }
        if (!edit) { edit = {from: offset, to: offset, insert: '', removed: ''}; edits.push(edit); }
        if (part.added) edit.insert += part.value;
        else { edit.removed += part.value; offset += part.value.length; edit.to = offset; }
    }
    return edits;
}
