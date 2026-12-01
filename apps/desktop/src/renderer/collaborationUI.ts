import type { Conflict, SyncStatus } from '../shared/sync';
import type { Role } from '../shared/integration';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
}
export function action(text: string, work: () => Promise<void>, feedback: HTMLElement) {
    const button = element('button', text);
    button.onclick = async () => {
        button.disabled = true;
        try { await work(); }
        catch (error) { feedback.textContent = String(error); }
        finally { button.disabled = false; }
    };
    return button;
}
function row(label: string) {
    const row = element('div');
    row.className = 'collab-row';
    row.append(element('span', label));
    return row;
}
function dialog(title: string) {
    const d = element('dialog');
    d.className = 'collab-dialog';
    const close = element('button', 'Close');
    close.onclick = () => d.close();
    const heading = row(title);
    heading.append(close);
    d.append(heading);
    d.onclose = () => d.remove();
    document.body.append(d);
    d.showModal();
    return d;
}
function roleSelect(role: string) {
    const select = element('select');
    select.setAttribute('aria-label', 'Collaborator role');
    for (const value of ['EDITOR','VIEWER']) select.add(new Option(value, value));
    select.value = role;
    return select;
}

export function showSharing(id: string) {
    const d = dialog('Share project');
    const feedback = element('p');
    const list = element('div');
    const username = element('input');
    username.placeholder = 'Username';
    const role = roleSelect('EDITOR');
    const refresh = async () => {
        const result = await window.sync.sharing(id);
        list.replaceChildren(element('h3', 'Members'));
        for (const member of result.members) {
            const item = row(member.username);
            list.append(item);
            if (member.role === 'OWNER') { item.append('Owner'); continue; }
            const select = roleSelect(member.role);
            item.append(select, action('Update role', async () => {
                await window.sync.member(id, member.username, select.value as Role); await refresh();
            }, feedback), action('Remove', async () => {
                if (!confirm('Remove ' + member.username + ' from this project?')) return;
                await window.sync.member(id, member.username, null); await refresh();
            }, feedback));
        }
        list.append(element('h3', 'Pending invitations'));
        for (const invitation of result.invitations) {
            const item = row(invitation.inviteeId);
            const select = roleSelect(invitation.role);
            item.append(select, action('Update invitation', async () => {
                await window.sync.invitation(id, invitation.id, {role: select.value as Role}); await refresh();
            }, feedback), action('Revoke', async () => {
                await window.sync.invitation(id, invitation.id, {status: 'REVOKED'}); await refresh();
            }, feedback));
            list.append(item);
        }
        list.append(element('h3', 'Active share links'));
        if (!result.links.length) list.append(element('p', 'No active links.'));
        for (const link of result.links) {
            const item = row(link.role + ' link · created ' + new Date(link.createdAt).toLocaleString() + ' · used ' + link.useCount + '×');
            item.append(action('Revoke', async () => {
                if (!confirm('Revoke this ' + link.role + ' link? People who already joined stay members.')) return;
                await window.sync.revokeLink(id, link.id); await refresh();
            }, feedback));
            list.append(item);
        }
    };
    // Share links (SCRUM-55/56): anyone signed in who opens the link joins with its role.
    const linkForm = row('Create share link');
    const linkRole = roleSelect('VIEWER');
    const created = element('div');
    linkForm.append(linkRole, action('Create link', async () => {
        const result = await window.sync.createLink(id, linkRole.value as Role);
        const field = element('input');
        field.readOnly = true;
        field.value = result.url;
        field.className = 'share-link-url';
        field.setAttribute('aria-label', 'Share link');
        const copy = action('Copy', async () => {
            field.select();
            try { await navigator.clipboard.writeText(result.url); }
            catch { document.execCommand('copy'); }
            feedback.textContent = 'Link copied.';
        }, feedback);
        const server = new URL(result.url);
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(server.hostname);
        const message = local
            ? 'This link opens on this PC. For sharing across devices, create the link from the project on your shared HTTPS server.'
            : 'Anyone who signs in at ' + server.origin + ' with this link gets ' + result.link.role + ' access.';
        created.replaceChildren(element('p', message + ' Copy the link now. It is shown once.'), field, copy);
        field.select();
        await refresh();
    }, feedback));
    const form = row('Invite collaborator');
    form.append(username, role, action('Invite', async () => {
        await window.sync.invite(id, username.value.trim(), role.value as Role);
        username.value = ''; await refresh();
    }, feedback));
    d.append(linkForm, created, form, feedback, list);
    void refresh().catch(error => { feedback.textContent = String(error); });
}

export async function remoteDashboard(locals: Project[], refresh: () => Promise<void>, valid: () => boolean) {
    const target = document.getElementById('remote-projects')!;
    const feedback = document.getElementById('project-error')!;
    target.replaceChildren();
    let data;
    try { data = await window.sync.dashboard(); }
    catch (error) { if (valid()) target.textContent = 'Remote projects unavailable. ' + String(error); return; }
    if (!valid() || !data.online) return;
    if (locals.some(p => p.remoteProjectId && data.projects.find(remote => remote.id === p.remoteProjectId)?.role !== p.role)) {
        await refresh();
        return;
    }
    for (const local of locals.filter(p => !p.remoteProjectId && !p.otherServer && p.role === 'OWNER')) {
        const actions = document.getElementById('actions-' + local.id);
        actions?.append(action('Upload / Sync', async () => { await window.sync.upload(local.id); await refresh(); }, feedback));
    }
    for (const remote of data.projects.filter(p => !locals.some(l => l.remoteProjectId === p.id))) {
        const item = row(remote.name + ' · ' + remote.role);
        item.append(action('Download', async () => { await window.sync.download(remote.id); await refresh(); }, feedback));
        target.append(item);
    }
    if (data.invitations.length) target.append(element('h3', 'Invitations'));
    for (const invitation of data.invitations) {
        const item = row(invitation.projectName + ' · ' + invitation.inviterId + ' · ' + invitation.role);
        for (const accept of [true, false]) item.append(action(accept ? 'Accept' : 'Decline', async () => {
            await window.sync.respond(invitation.projectId, invitation.id, accept); await refresh();
        }, feedback));
        target.append(item);
    }
}

export async function resolveConflicts(id: string, status: SyncStatus): Promise<SyncStatus> {
    while (status.conflicts.length) {
        const conflict = status.conflicts[0];
        const choice = await choose(conflict, status.role === 'VIEWER');
        if (!choice) return status;
        status = await window.sync.resolve(id, conflict.path, choice.pick, choice.content);
    }
    return status;
}

function choose(conflict: Conflict, viewer: boolean): Promise<{pick: 'local'|'remote'|'merged'; content?: string} | null> {
    const d = dialog('Resolve conflict · ' + conflict.path);
    const panes = element('div');
    panes.className = 'conflict-sides';
    for (const [label, value] of [['Local', conflict.local], ['Remote', conflict.remote]]) {
        const side = element('section');
        const display = value === null ? '(deleted)' : conflict.text ? value
            : 'Binary (base64)\n' + value.slice(0, 512) + (value.length > 512 ? '…' : '');
        side.append(element('strong', label!), element('pre', display));
        if (!conflict.text && value && value.length > 512) {
            const full = element('button', 'Show full base64');
            full.onclick = () => { side.querySelector('pre')!.textContent = value; full.remove(); };
            side.append(full);
        }
        panes.append(side);
    }
    d.append(panes);
    const merged = element('textarea');
    if (conflict.text && !viewer) {
        merged.value = conflict.local ?? conflict.remote ?? '';
        merged.setAttribute('aria-label', 'Merged result');
        d.append(merged);
    }
    return new Promise(resolve => {
        d.addEventListener('close', () => resolve(null), {once:true});
        for (const pick of ['local','remote','merged'] as const) {
            if ((viewer && pick !== 'remote') || (pick === 'merged' && !conflict.text)) continue;
            const button = element('button', {local:'Keep Local', remote:'Keep Remote', merged:'Save Merged'}[pick]);
            button.onclick = () => { resolve({ pick, content: pick === 'merged' ? merged.value : undefined }); d.close(); };
            d.append(button);
        }
    });
}
