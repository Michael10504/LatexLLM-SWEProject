import type { VersionSummary } from '../shared/versions';

interface Comparison {
    title: string;
    originalLabel: string;
    originalContent: string;
    currentLabel: string;
    currentContent: string;
    readOnly: true;
}

declare global {
    interface Window {
        DiffView?: { openVersionComparison?: (comparison: Comparison) => void };
    }
}

interface EditorContext {
    projectId: string | null;
    relativePath: string;
    role: string;
}

interface HistoryHooks {
    getContext(): EditorContext;
    getContent(): string;
    createMilestone(label: string): Promise<void>;
    restore(content: string, label: string): Promise<void>;
}

export class VersionHistoryPanel {
    private readonly button = document.querySelector<HTMLButtonElement>('#version-history-btn')!;
    private readonly drawer = document.querySelector<HTMLElement>('#version-history-drawer')!;
    private readonly dialog = document.querySelector<HTMLDialogElement>('#version-compare-modal')!;
    private readonly label = this.drawer.querySelector('input')!;
    private readonly submit = this.drawer.querySelector<HTMLButtonElement>('button[type=submit]')!;
    private readonly status = this.drawer.querySelector('p')!;
    private readonly list = this.drawer.querySelector('ol')!;
    private revision = 0;

    constructor(private readonly hooks: HistoryHooks) {
        this.button.onclick = () => {
            if (!this.drawer.hidden) return this.close();
            this.drawer.hidden = false;
            this.button.setAttribute('aria-expanded', 'true');
            void this.refresh();
        };
        this.drawer.querySelector('header button')!.addEventListener('click', () => this.close());
        this.drawer.querySelector('form')!.onsubmit = async event => {
            event.preventDefault();
            if (this.submit.disabled) return;
            this.submit.disabled = true;
            const revision = this.revision;
            try {
                await this.hooks.createMilestone(this.label.value.trim() || 'Milestone');
                this.label.value = '';
            } catch (error) {
                if (revision === this.revision) this.status.textContent = String(error);
            } finally {
                this.submit.disabled = this.hooks.getContext().role === 'VIEWER';
            }
        };
    }

    setProjectOpen(open: boolean): void {
        this.close();
        this.button.hidden = !open;
    }

    private close(): void {
        this.revision++;
        this.dialog.close();
        this.drawer.hidden = true;
        this.button.setAttribute('aria-expanded', 'false');
        this.list.replaceChildren();
        this.label.value = '';
        this.status.textContent = '';
    }

    async refresh(): Promise<void> {
        const revision = ++this.revision;
        if (this.drawer.hidden) return;
        this.dialog.close();
        const { projectId, relativePath, role } = this.hooks.getContext();
        this.list.replaceChildren();
        this.submit.disabled = this.label.disabled = role === 'VIEWER';
        if (!projectId) return;
        this.status.textContent = 'Loading versions…';
        try {
            const versions = await window.electronAPI.listVersions({ projectId, relativePath });
            if (revision !== this.revision) return;
            this.status.textContent = versions.length ? relativePath : 'No snapshots yet.';
            for (const version of versions) {
                const row = document.createElement('li');
                const label = document.createElement('strong');
                label.textContent = version.label;
                const meta = document.createElement('small');
                meta.textContent = version.authorId + ' · ' + new Date(version.createdAt).toLocaleString();
                row.append(label, meta);
                for (const action of ['Compare', 'Restore'] as const) {
                    const button = document.createElement('button');
                    button.textContent = action;
                    button.disabled = action === 'Restore' && role === 'VIEWER';
                    button.onclick = async () => {
                        button.disabled = true;
                        try {
                            await this.openVersion(version, action, revision);
                        } catch (error) {
                            if (revision === this.revision) this.status.textContent = String(error);
                        } finally {
                            button.disabled = false;
                        }
                    };
                    row.append(button);
                }
                this.list.append(row);
            }
        } catch (error) {
            if (revision === this.revision) this.status.textContent = 'Could not load versions. ' + String(error);
        }
    }

    private async openVersion(version: VersionSummary, action: 'Compare' | 'Restore', revision: number): Promise<void> {
        const { projectId, relativePath, role } = this.hooks.getContext();
        if (!projectId || revision !== this.revision) return;
        const data = { projectId, versionId: version.id };
        if (action === 'Restore') {
            if (role === 'VIEWER') return;
            const snapshot = await window.electronAPI.restoreVersion(data);
            if (revision !== this.revision) return;
            if (window.confirm(`Restore "${version.label}" to ${relativePath}? This saves over the current file. You can undo the edit.`)) {
                await this.hooks.restore(snapshot.content, version.label);
            }
            return;
        }
        const snapshot = await window.electronAPI.getVersion(data);
        if (revision !== this.revision) return;
        const comparison: Comparison = {
            title: version.label, originalLabel: `Snapshot: ${version.label} · ${version.authorId}`,
            originalContent: snapshot.content, currentLabel: `Current buffer (${relativePath})`,
            currentContent: this.hooks.getContent(), readOnly: true
        };
        if (window.DiffView?.openVersionComparison) {
            window.DiffView.openVersionComparison(comparison);
            return;
        }
        this.dialog.querySelector('h2')!.textContent = 'Read-only comparison · ' + comparison.title;
        const [original, current] = this.dialog.querySelectorAll('section');
        original.querySelector('h3')!.textContent = comparison.originalLabel;
        original.querySelector('pre')!.textContent = comparison.originalContent;
        current.querySelector('h3')!.textContent = comparison.currentLabel;
        current.querySelector('pre')!.textContent = comparison.currentContent;
        this.dialog.showModal();
    }
}
