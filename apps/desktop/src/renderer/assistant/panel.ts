import { installReview } from './review';
import { WS5 } from '@latexllm/ai-panel';
import type { LocalTask } from '../../shared/integration';

export function mountAssistant(): void {
    const taskList = document.getElementById('ai-tasks')!;
    const cancel = document.getElementById('ai-cancel') as HTMLButtonElement;
    const progress = document.getElementById('ai-progress')!;
    const status = document.getElementById('ai-status')!;
    const original = document.getElementById('ai-original') as HTMLTextAreaElement;
    const output = document.getElementById('ai-output') as HTMLTextAreaElement;
    const cloudRun = document.getElementById('cloud-run') as HTMLButtonElement;
    const cloudStatus = document.getElementById('cloud-status')!;
    const cloudOutput = document.getElementById('cloud-output') as HTMLTextAreaElement;
    let localOnly = true;
    let activeId: string | undefined;
    const review = installReview(document.getElementById('ai-review')!);
    let selection: ReturnType<NonNullable<Window['editorSelection']>> | undefined;
    let taskId: WS5.Task = 'notes';
    let requestVersion = 0;
    let cloudBusy = false;
    const taskButtons = WS5.tasks.map(([task, label]) => {
        const button = document.createElement('button');
        button.id = 'ai-task-' + task;
        button.textContent = label;
        button.onclick = () => start(task);
        taskList.append(button);
        return button;
    });
    const refresh = () => {
        const snapshot = window.editorSelection?.();
        const allowed = !!snapshot?.projectId && snapshot.role !== 'VIEWER';
        for (const button of taskButtons) button.disabled = !allowed || controller.snapshot().status === 'running';
        cloudRun.disabled = localOnly || cloudBusy;
        document.getElementById('selection-status')!.textContent = !snapshot?.projectId ? 'Open a project, then select text.'
            : snapshot.role === 'VIEWER' ? 'Viewers cannot run local AI tasks.'
            : snapshot.text.trim() ? `${snapshot.text.trim().split(/\s+/u).length} word(s) selected in ${snapshot.file}.` : 'Select text in the editor.';
    };
    const engine: WS5.Engine = {
        async run(request, signal, emit) {
            const snapshot = window.editorSelection?.();
            if (!snapshot?.projectId) throw new Error('Open a project first.');
            const id = crypto.randomUUID(); activeId = id;
            const unsubscribe = window.integration.localAI.onEvent(event => {
                if (event.id !== id || signal.aborted) return;
                if (event.event === 'token') emit(event.text || '');
                else if (event.status?.startsWith('Runtime:')) document.getElementById('ai-mode')!.textContent = event.status;
                else status.textContent = event.status === 'loading' ? 'Loading the local model…' : event.status === 'preparing' ? 'Preparing the loaded model…' : 'Generating locally…';
            });
            const abort = () => { void window.integration.localAI.cancel(id).catch(() => {}); };
            signal.addEventListener('abort', abort, { once: true });
            try {
                if (signal.aborted) throw new Error('Cancelled.');
                const result = await window.integration.localAI.run({ id, projectId: snapshot.projectId,
                    task: request.task as LocalTask, text: request.text, source: request.task === 'latex' ? snapshot.document : undefined });
                return result.text;
            } finally {
                signal.removeEventListener('abort', abort); unsubscribe();
                if (activeId === id) activeId = undefined;
            }
        }
    };
    const controller = new WS5.Controller(engine, state => {
        const running = state.status === 'running';
        cancel.hidden = !running; progress.hidden = !running;
        if (state.status === 'completed' && selection) review.show(selection, state.output, ['table','caption','latex'].includes(taskId)
            ? candidate => window.ws3.validateProposal(selection!.projectId!, selection!.file, candidate)
            : undefined, taskId === 'table');
        original.value = state.original; output.value = state.output;
        status.textContent = state.message; status.dataset.state = state.status;
        refresh();
    });
    async function start(task: WS5.Task) {
        const snapshot = window.editorSelection?.();
        const version = ++requestVersion;
        if (!snapshot?.projectId) return;
        taskId = task;
        selection = snapshot;
        review.clear();
        let compileLog = '';
        if (task === 'latex') {
            try {
                const entries = await window.ws3.getLatestLog(snapshot.projectId);
                if (version !== requestVersion || snapshot.revision !== window.editorSelection?.().revision) return;
                const error = entries.find(entry => entry.level === 'ERROR');
                if (!error || !error.line || error.file !== snapshot.file) {
                    status.textContent = !entries.length ? 'Compile first.' : !error ? 'No errors in the latest compile log.'
                        : !error.line ? 'Compile with source line numbers.' : 'Open the file identified by the first error and retry.';
                    original.value = ''; output.value = ''; return;
                }
                compileLog = snapshot.file + ':' + error.line + ': ' + error.message;
                selection = {...snapshot, from: 0, text: snapshot.document};
            } catch (error) { if (version === requestVersion) status.textContent = String(error); return; }
        } else if (task === 'caption') {
            // A caption is added after the figure; a table replaces the selected data (see review.show).
            selection = {...snapshot, from: snapshot.from + snapshot.text.length, text: ''};
        }
        void controller.run(task, { selection: snapshot.text, compileLog });
    }
    cancel.addEventListener('click', () => controller.cancel());
    const reset = () => {
        requestVersion++; selection = undefined; review.clear(); controller.cancel(); original.value = ''; output.value = ''; cloudOutput.value = ''; refresh();
    };
    window.addEventListener('app:projectOpened', reset);
    window.addEventListener('app:projectClosed', reset);
    window.addEventListener('pagehide', () => { controller.cancel(); if (activeId) void window.integration.localAI.cancel(activeId); });
    document.addEventListener('selectionchange', refresh);
    document.addEventListener('keyup', refresh);
    document.addEventListener('mouseup', refresh);
    window.integration.localAI.info().then(info => {
        document.getElementById('ai-mode')!.textContent = info.stub ? 'DEMO: recorded responses, not model output.' : 'Local model — text stays on this device.';
    }).catch(error => { status.textContent = String(error); });
    window.addEventListener('privacy:changed', (event: Event) => {
        const enabled = (event as CustomEvent<{ localOnly: boolean }>).detail?.localOnly;
        if (typeof enabled !== 'boolean') return;
        localOnly = enabled;
        refresh();
    });
    const settingsStatus = document.getElementById('cloud-settings-status')!;
    const provider = document.getElementById('cloud-provider') as HTMLSelectElement;
    const model = document.getElementById('cloud-model') as HTMLInputElement;
    const endpoint = document.getElementById('cloud-endpoint') as HTMLInputElement;
    const key = document.getElementById('cloud-key') as HTMLInputElement;
    const loadSettings = async () => {
        const value = await window.integration.cloud.settings();
        provider.value = value.provider; model.value = value.model; endpoint.value = value.endpoint; key.value = '';
        settingsStatus.textContent = (value.configured ? 'API settings saved to this account. Key is hidden.' : 'No account API key saved.')
            + (value.demo ? ' DEMO cloud mode is active: restart with python scripts/run.py to use the live API.' : ' Live provider mode.');
    };
    const settingsAction = async (action: () => Promise<unknown>) => {
        settingsStatus.textContent = 'Updating account API settings…';
        try { await action(); await loadSettings(); }
        catch (error) { settingsStatus.textContent = String(error); }
        finally { key.value = ''; }
    };
    document.getElementById('cloud-settings-load')!.addEventListener('click', () => void settingsAction(async () => {}));
    document.getElementById('cloud-settings-save')!.addEventListener('click', () => void settingsAction(() => window.integration.cloud.saveSettings({ provider: provider.value, model: model.value, endpoint: endpoint.value, apiKey: key.value })));
    document.getElementById('cloud-settings-delete')!.addEventListener('click', () => void settingsAction(() => window.integration.cloud.deleteSettings()));
    window.addEventListener('app:projectClosed', () => { key.value = ''; settingsStatus.textContent = ''; endpoint.value = ''; });
    cloudRun.addEventListener('click', async () => {
        cloudBusy = true; refresh(); cloudStatus.textContent = 'Preparing paper summary…';
        try {
            const result = await window.integration.cloud.summarize();
            if (result.status === 'cancelled') cloudStatus.textContent = 'Cancelled. No new request was sent.';
            if (result.status === 'configuration-required') {
                (document.getElementById('cloud-settings') as HTMLDetailsElement).open = true;
                await loadSettings(); cloudStatus.textContent = 'Enter your Gemini API key and click Save to my account, then try again.';
            }
        } catch (error) { cloudStatus.textContent = String(error); }
        finally { cloudBusy = false; refresh(); }
    });
    window.integration.cloud.onEvent(event => {
        if (event.kind === 'summary') {
            cloudStatus.textContent = `${event.fileName} — read-only summary`;
            cloudOutput.value = event.summary || '';
        } else if (event.message) cloudStatus.textContent = event.message;
        if (event.kind === 'login-required') document.getElementById('auth-overlay')!.style.display = 'flex';
    });
    refresh();
}
