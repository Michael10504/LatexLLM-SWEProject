/**
 * Sprint 2 formal test suite - WS-1 (Member 1): backend, authentication and
 * collaboration server.
 *
 * Requirement IDs follow the Sprint 2 member deliverables:
 *   FR-06.3  server relay abort <= 1.0 s        FR-08.2  version metadata
 *   FR-08.5  transactional restore              FR-09.1/09.2 invitations, roles
 *   FR-09.5/09.6 Owner-only access changes, FORCE_DISCONNECT on revoke/demote
 *   FR-10.1/10.4/10.5 repository sync (download / pull / push) with ordered,
 *                     conflict-safe concurrent file operations
 * There is NO real-time co-editing (SRS FR-09.5); TC-S2-13 checks that no such
 * endpoint exists.
 *
 * A real HTTP server (ephemeral port) hosts the Express app and the
 * notification-only WebSocket endpoint /events/<projectId>.
 */
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import WebSocket from 'ws';
import { PDFDocument } from 'pdf-lib';
import { Role } from '@prisma/client';
import { app } from '../src/app';
import { prisma } from '../src/config/db';
import { projectEvents, CloseCode } from '../src/sync/ProjectEvents';
import { syncHooks } from '../src/sync/SyncService';
import { summarizationController } from '../src/controllers/SummarizationController';

jest.setTimeout(30000);

const PASSWORD = 'Valid!Password2026';
let server: http.Server;
let port: number;
let wsBase: string;
const cleanups: Array<() => void | Promise<void>> = [];

/** SHOW_TIMINGS=1 prints measured latencies (used for the verification report). */
const timing = (label: string, ms: number[]) => {
  if (process.env.SHOW_TIMINGS === '1') process.stdout.write(`[timing] ${label}: ${ms.map((v) => v.toFixed(1)).join(', ')} ms\n`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check: () => boolean | Promise<boolean>, label: string, timeout = 5000): Promise<void> {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${label}`);
    await sleep(10);
  }
}

async function user(username: string): Promise<string> {
  await request(server).post('/register').send({ username, password: PASSWORD }).expect(201);
  return (await request(server).post('/login').send({ username, password: PASSWORD }).expect(200)).body.token;
}
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function createProject(token: string, extra: Record<string, unknown> = {}) {
  const res = await request(server).post('/projects').set(auth(token))
    .send({ name: `Paper ${Math.random().toString(36).slice(2, 8)}`, ...extra }).expect(201);
  return res.body.id as string;
}
const addMember = (projectId: string, username: string, role: Role) =>
  prisma.projectMembership.create({ data: { projectId, username, role } });
const head = async (projectId: string, token: string) =>
  (await request(server).get(`/projects/${projectId}/head`).set(auth(token)).expect(200)).body.headRev as number;
const snapshot = async (projectId: string, token: string) =>
  (await request(server).get(`/projects/${projectId}/snapshot`).set(auth(token)).expect(200)).body;
const files = async (projectId: string, token: string): Promise<Record<string, string>> =>
  Object.fromEntries((await snapshot(projectId, token)).files.map((f: any) => [f.path, f.content]));
const push = (projectId: string, token: string, baseRev: number, changes: unknown[], pushId?: string) =>
  request(server).post(`/projects/${projectId}/push`).set(auth(token)).send({ baseRev, changes, ...(pushId ? { pushId } : {}) });
const upsert = (path: string, content: string) => ({ op: 'upsert', path, content });
/** Push against the current head (a client that just pulled). */
async function pushAtHead(projectId: string, token: string, changes: unknown[]) {
  return push(projectId, token, await head(projectId, token), changes).expect(200);
}

interface Events { ws: WebSocket; events: any[]; closed: Promise<{ code: number; reason: string; at: number }> }
function openEvents(projectId: string, token: string): Promise<Events> {
  const ws = new WebSocket(`${wsBase}/events/${projectId}`, { headers: auth(token) });
  const events: any[] = [];
  const closed = new Promise<{ code: number; reason: string; at: number }>((resolve) =>
    ws.on('close', (code, reason) => resolve({ code, reason: reason.toString(), at: performance.now() })));
  ws.on('message', (data) => events.push(JSON.parse(data.toString())));
  ws.on('error', () => undefined);
  cleanups.push(() => ws.terminate());
  return new Promise((resolve, reject) => {
    ws.on('unexpected-response', (_req, res) => reject(Object.assign(new Error('rejected'), { status: res.statusCode })));
    const check = setInterval(() => {
      if (events.some((event) => event.type === 'HELLO')) { clearInterval(check); resolve({ ws, events, closed }); }
    }, 5);
    ws.on('close', () => clearInterval(check));
  });
}

/** WebSocket handshake attempt; resolves with the HTTP status (101 if accepted). */
function tryUpgrade(path: string, token?: string): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${wsBase}${path}`, token ? { headers: auth(token) } : {});
    ws.on('unexpected-response', (_req, res) => { resolve(res.statusCode ?? 0); ws.terminate(); });
    ws.on('open', () => { resolve(101); ws.terminate(); });
    ws.on('error', () => undefined);
  });
}

beforeAll(async () => {
  server = http.createServer(app);
  projectEvents.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
  wsBase = `ws://127.0.0.1:${port}`;
});

beforeEach(async () => {
  await prisma.project.deleteMany({});
  await prisma.session.deleteMany({});
  await prisma.user.deleteMany({});
  summarizationController.resetCloudProviderFn();
});

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  syncHooks.beforeCommit = async () => undefined;
  await sleep(20);
});

afterAll(async () => {
  await projectEvents.shutdown();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
});

// ===========================================================================
// FR-06.3 Server relay abort
// ===========================================================================
describe('FR-06.3: Server relay aborts the upstream cloud request within 1.0 s', () => {
  async function pdf(): Promise<Buffer> {
    const document = await PDFDocument.create();
    document.addPage();
    return Buffer.from(await document.save());
  }

  test('TC-S2-01 [Fault injection, 10 runs]: client disconnect aborts the provider request in <= 1000 ms (max of 10)', async () => {
    const token = await user('relay_user');
    const body = await pdf();
    const latencies: number[] = [];
    for (let run = 0; run < 10; run++) {
      let started!: () => void;
      const providerStarted = new Promise<void>((resolve) => { started = resolve; });
      let abortedAt = 0;
      const providerAborted = new Promise<void>((resolve) => {
        summarizationController.setCloudProviderFn((_pdf, _name, _key, signal) => new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => { abortedAt = performance.now(); resolve(); reject(new Error('aborted')); });
          started();
        }));
      });
      const client = request(server).post('/summarize').set(auth(token)).field('consent', 'true').attach('pdf', body, 'paper.pdf');
      const settled = client.then(() => 'response', () => 'aborted');
      await providerStarted;
      const cancelledAt = performance.now();
      client.abort();
      await providerAborted;
      latencies.push(abortedAt - cancelledAt);
      await settled;
    }
    timing('FR-06.3 relay abort latency (10 runs)', latencies);
    expect(Math.max(...latencies)).toBeLessThanOrEqual(1000);
  });

  test('TC-S2-02 [Robustness]: an aborted relay sends no response, and the server keeps serving', async () => {
    const token = await user('relay_user2');
    const body = await pdf();
    let started!: () => void;
    const providerStarted = new Promise<void>((resolve) => { started = resolve; });
    let sawAbort = false;
    summarizationController.setCloudProviderFn((_p, _n, _k, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { sawAbort = true; reject(new Error('aborted')); });
      started();
    }));
    const client = request(server).post('/summarize').set(auth(token)).field('consent', 'true').attach('pdf', body, 'paper.pdf');
    const settled = client.then(() => 'response', () => 'aborted');
    await providerStarted;
    client.abort();
    expect(await settled).toBe('aborted');
    await waitFor(() => sawAbort, 'provider abort');
    summarizationController.setCloudProviderFn(async () => 'second summary');
    const next = await request(server).post('/summarize').set(auth(token)).field('consent', 'true').attach('pdf', body, 'paper.pdf');
    expect(next.status).toBe(200);
    expect(next.body.summary).toBe('second summary');
  });
});

// ===========================================================================
// FR-08.2 / FR-08.5 Versions
// ===========================================================================
describe('FR-08.2 & FR-08.5: Version snapshots and transactional restore', () => {
  let owner: string, editor: string, viewer: string, outsider: string, projectId: string;
  beforeEach(async () => {
    owner = await user('v_owner'); editor = await user('v_editor'); viewer = await user('v_viewer'); outsider = await user('v_out');
    projectId = await createProject(owner);
    await addMember(projectId, 'v_editor', Role.EDITOR);
    await addMember(projectId, 'v_viewer', Role.VIEWER);
  });
  const version = (token: string, message?: unknown) =>
    request(server).post(`/projects/${projectId}/versions`).set(auth(token)).send(message === undefined ? {} : { message });

  test('TC-S2-03 [EP & BVA - FR-08.2]: versions store timestamp, author, optional message and server revision; roles enforced', async () => {
    await pushAtHead(projectId, owner, [upsert('main.tex', 'first draft')]);
    const before = Date.now();
    const v1 = await version(editor, 'Initial draft');
    expect(v1.status).toBe(201);
    expect(v1.body.version).toMatchObject({ number: 1, authorId: 'v_editor', message: 'Initial draft', trigger: 'MANUAL', rev: 2 });
    expect(new Date(v1.body.version.createdAt).getTime()).toBeGreaterThanOrEqual(before - 1000);

    const same = await version(owner);
    expect(same.status).toBe(200);                       // unchanged content records nothing (SRS FR-08.2)
    expect(same.body.created).toBe(false);

    await pushAtHead(projectId, owner, [upsert('main.tex', 'second draft')]);
    await version(owner, 'm'.repeat(501)).expect(400);
    expect((await version(owner, 'm'.repeat(500))).status).toBe(201);
    await pushAtHead(projectId, owner, [upsert('main.tex', 'third draft')]);
    expect((await version(owner)).body.version.message).toBeNull();

    await version(viewer, 'x').expect(403);
    await request(server).get(`/projects/${projectId}/versions`).set(auth(outsider)).expect(403);
    const list = await request(server).get(`/projects/${projectId}/versions`).set(auth(viewer)).expect(200);
    expect(list.body.versions.map((v: any) => v.number)).toEqual([3, 2, 1]);
    expect(list.body.versions[2]).toMatchObject({ authorId: 'v_editor', message: 'Initial draft' });
    const view = await request(server).get(`/projects/${projectId}/versions/${v1.body.version.id}`).query({ path: 'main.tex' })
      .set(auth(viewer)).expect(200);
    expect(view.body.file.content).toBe('first draft');
  });

  test('TC-S2-04 [State transition - FR-08.5]: restore = head snapshot, then old state as one new revision, then a RESTORE version', async () => {
    await pushAtHead(projectId, owner, [upsert('main.tex', 'A'), upsert('refs.bib', '@book{x}')]);
    const v1 = (await version(owner, 'v1')).body.version;
    await pushAtHead(projectId, owner, [upsert('main.tex', 'B'), upsert('extra.tex', 'new chapter'), { op: 'delete', path: 'refs.bib' }]);
    const headBefore = await head(projectId, owner);
    const watcher = await openEvents(projectId, viewer);

    const restore = await request(server).post(`/projects/${projectId}/versions/${v1.id}/restore`).set(auth(editor)).send();
    expect(restore.status).toBe(200);
    expect(restore.body.preRestoreVersion).toMatchObject({ trigger: 'PRE_RESTORE', rev: headBefore });
    expect(restore.body.restoredVersion).toMatchObject({ trigger: 'RESTORE', restoredFrom: v1.id, authorId: 'v_editor', rev: headBefore + 1 });
    expect(restore.body.rev).toBe(headBefore + 1);
    expect(await files(projectId, owner)).toEqual({ 'main.tex': 'A', 'refs.bib': '@book{x}' });

    // Collaborators learn about the restore and fetch it with an ordinary pull.
    await waitFor(() => watcher.events.some((e) => e.type === 'REVISION' && e.kind === 'RESTORE'), 'REVISION event');
    const pulled = (await request(server).get(`/projects/${projectId}/changes`).query({ since: headBefore }).set(auth(viewer)).expect(200)).body;
    expect(pulled.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ op: 'upsert', path: 'main.tex', content: 'A' }),
      expect.objectContaining({ op: 'upsert', path: 'refs.bib' }),
      expect.objectContaining({ op: 'delete', path: 'extra.tex' })
    ]));

    // The pre-restore head (B + extra.tex) is itself restorable: nothing was lost.
    await request(server).post(`/projects/${projectId}/versions/${restore.body.preRestoreVersion.id}/restore`).set(auth(owner)).expect(200);
    expect(await files(projectId, owner)).toEqual({ 'extra.tex': 'new chapter', 'main.tex': 'B' });
    await request(server).post(`/projects/${projectId}/versions/${v1.id}/restore`).set(auth(viewer)).expect(403);
  });

  test('TC-S2-05 [EP - FR-08.5]: restoring one file leaves every other file untouched', async () => {
    await pushAtHead(projectId, owner, [upsert('main.tex', 'main v1'), upsert('intro.tex', 'intro v1')]);
    const v1 = (await version(owner)).body.version;
    await pushAtHead(projectId, owner, [upsert('main.tex', 'main v2'), upsert('intro.tex', 'intro v2')]);
    await request(server).post(`/projects/${projectId}/versions/${v1.id}/restore`).set(auth(owner)).send({ path: 'intro.tex' }).expect(200);
    expect(await files(projectId, owner)).toEqual({ 'intro.tex': 'intro v1', 'main.tex': 'main v2' });
    await request(server).post(`/projects/${projectId}/versions/${v1.id}/restore`).set(auth(owner)).send({ path: 'missing.tex' }).expect(404);
  });

  test('TC-S2-06 [Fault injection - FR-08.5]: a failure inside the restore transaction changes nothing', async () => {
    await pushAtHead(projectId, owner, [upsert('main.tex', 'original'), upsert('refs.bib', '@a{}')]);
    const v1 = (await version(owner)).body.version;
    await pushAtHead(projectId, owner, [upsert('main.tex', 'edited'), { op: 'delete', path: 'refs.bib' }]);
    const headBefore = await head(projectId, owner);
    const versionsBefore = (await request(server).get(`/projects/${projectId}/versions`).set(auth(owner))).body.versions.length;
    const watcher = await openEvents(projectId, owner);

    // Fails after the files were already rewritten inside the transaction.
    syncHooks.beforeCommit = async () => { throw new Error('Injected disk failure'); };
    const failed = await request(server).post(`/projects/${projectId}/versions/${v1.id}/restore`).set(auth(owner)).send();
    expect(failed.status).toBe(500);
    expect(failed.body.error).toMatch(/No changes were made/);
    syncHooks.beforeCommit = async () => undefined;

    expect(await files(projectId, owner)).toEqual({ 'main.tex': 'edited' });
    expect(await head(projectId, owner)).toBe(headBefore);
    expect((await request(server).get(`/projects/${projectId}/versions`).set(auth(owner))).body.versions.length).toBe(versionsBefore);
    await sleep(100);
    expect(watcher.events.filter((e) => e.type === 'REVISION')).toHaveLength(0);

    await request(server).post(`/projects/${projectId}/versions/${v1.id}/restore`).set(auth(owner)).send().expect(200);
    expect(await files(projectId, owner)).toEqual({ 'main.tex': 'original', 'refs.bib': '@a{}' });
  });
});

// ===========================================================================
// FR-09.1 / FR-09.2 Invitations and roles
// ===========================================================================
describe('FR-09.1 & FR-09.2: Owner invites registered users and manages their roles', () => {
  let owner: string, alice: string, bob: string, projectId: string;
  beforeEach(async () => {
    owner = await user('i_owner'); alice = await user('i_alice'); bob = await user('i_bob');
    projectId = await createProject(owner, { name: 'Group Report' });
  });
  const invite = (body: object) => request(server).post(`/projects/${projectId}/invite`).set(auth(owner)).send(body);
  const respond = (token: string, id: string, body: object) =>
    request(server).patch(`/projects/${projectId}/invitations/${id}`).set(auth(token)).send(body);

  test('TC-S2-07 [State transition - FR-09.1/09.2]: invite -> accept adds the project with the invited role', async () => {
    const sent = await invite({ username: 'i_alice', role: 'EDITOR' });
    expect(sent.status).toBe(201);
    expect(sent.body.invitation).toMatchObject({ inviteeId: 'i_alice', inviterId: 'i_owner', role: 'EDITOR', status: 'PENDING' });
    await request(server).get(`/projects/${projectId}/snapshot`).set(auth(alice)).expect(403);   // not a member yet
    const mine = await request(server).get('/invitations').set(auth(alice)).expect(200);
    expect(mine.body.invitations[0]).toMatchObject({ projectName: 'Group Report', role: 'EDITOR' });
    await respond(bob, sent.body.invitation.id, { status: 'ACCEPTED' }).expect(403);
    const accepted = await respond(alice, sent.body.invitation.id, { status: 'ACCEPTED' });
    expect(accepted.status).toBe(200);
    expect(accepted.body.membership.role).toBe('EDITOR');
    expect((await request(server).get('/projects').set(auth(alice)).expect(200)).body.projects)
      .toEqual([expect.objectContaining({ id: projectId, role: 'EDITOR' })]);
    await respond(alice, sent.body.invitation.id, { status: 'ACCEPTED' }).expect(409);
  });

  test('TC-S2-08 [EP - FR-09.1]: invalid invitations are rejected; decline and Owner revoke work', async () => {
    await invite({ username: 'nobody_here', role: 'VIEWER' }).expect(404);
    await invite({ username: 'i_alice', role: 'OWNER' }).expect(400);
    await invite({ username: 'i_owner', role: 'EDITOR' }).expect(400);
    const declined = await invite({ username: 'i_alice', role: 'VIEWER' });
    await respond(alice, declined.body.invitation.id, { status: 'DECLINED' }).expect(200);
    const revoked = await invite({ username: 'i_bob', role: 'VIEWER' });
    await respond(owner, revoked.body.invitation.id, { status: 'REVOKED' }).expect(200);
    await respond(bob, revoked.body.invitation.id, { status: 'ACCEPTED' }).expect(409);
    await addMember(projectId, 'i_bob', Role.VIEWER);
    await invite({ username: 'i_bob', role: 'EDITOR' }).expect(409);
  });

  test('TC-S2-09 [State transition - FR-09.2]: Owner changes and revokes roles at any time; the server enforces them at once', async () => {
    await addMember(projectId, 'i_alice', Role.EDITOR);
    await pushAtHead(projectId, alice, [upsert('main.tex', 'editor text')]);
    await request(server).put(`/projects/${projectId}/members/i_alice`).set(auth(owner)).send({ role: 'VIEWER' }).expect(200);
    await push(projectId, alice, await head(projectId, alice), [upsert('main.tex', 'viewer text')]).expect(403);
    await request(server).put(`/projects/${projectId}/members/i_alice`).set(auth(owner)).send({ role: 'EDITOR' }).expect(200);
    await pushAtHead(projectId, alice, [upsert('main.tex', 'editor again')]);
    await request(server).delete(`/projects/${projectId}/members/i_alice`).set(auth(owner)).expect(200);
    await request(server).get(`/projects/${projectId}/snapshot`).set(auth(alice)).expect(403);
    expect((await request(server).get(`/projects/${projectId}/members`).set(auth(owner)).expect(200)).body.members)
      .toEqual([{ username: 'i_owner', role: 'OWNER' }]);
  });
});

// ===========================================================================
// FR-09.5 / FR-09.6 Owner-only access changes and socket revocation
// ===========================================================================
describe('FR-09.5 & FR-09.6: Non-Owners cannot change access; revoked or demoted users are disconnected', () => {
  let owner: string, editor: string, viewer: string, projectId: string;
  beforeEach(async () => {
    owner = await user('r_owner'); editor = await user('r_editor'); viewer = await user('r_viewer');
    projectId = await createProject(owner);
    await addMember(projectId, 'r_editor', Role.EDITOR);
    await addMember(projectId, 'r_viewer', Role.VIEWER);
  });

  test('TC-S2-10 [Policy fixtures - FR-09.5]: every access mutation by a non-Owner returns HTTP 403', async () => {
    for (const token of [editor, viewer]) {
      await request(server).delete(`/projects/${projectId}`).set(auth(token)).expect(403);
      await request(server).post(`/projects/${projectId}/invite`).set(auth(token)).send({ username: 'r_owner', role: 'VIEWER' }).expect(403);
      await request(server).put(`/projects/${projectId}/members/r_viewer`).set(auth(token)).send({ role: 'EDITOR' }).expect(403);
      await request(server).put(`/projects/${projectId}/members/r_editor`).set(auth(token)).send({ role: 'VIEWER' }).expect(403);
      await request(server).delete(`/projects/${projectId}/members/r_viewer`).set(auth(token)).expect(403);
      await request(server).get(`/projects/${projectId}/invitations`).set(auth(token)).expect(403);
    }
    await request(server).put(`/projects/${projectId}/members/r_owner`).set(auth(owner)).send({ role: 'VIEWER' }).expect(403);
    await request(server).delete(`/projects/${projectId}/members/r_owner`).set(auth(owner)).expect(403);
    const roles = await prisma.projectMembership.findMany({ where: { projectId }, orderBy: { username: 'asc' } });
    expect(roles.map((m) => `${m.username}:${m.role}`)).toEqual(['r_editor:EDITOR', 'r_owner:OWNER', 'r_viewer:VIEWER']);
  });

  test('TC-S2-11 [Timing - FR-09.6]: revoking access sends FORCE_DISCONNECT and closes the socket within 1 s; reconnect is refused', async () => {
    const socket = await openEvents(projectId, editor);
    const t0 = performance.now();
    await request(server).delete(`/projects/${projectId}/members/r_editor`).set(auth(owner)).expect(200);
    const closed = await socket.closed;
    timing('FR-09.6 revoke -> socket closed (incl. HTTP round trip)', [closed.at - t0]);
    expect(closed.code).toBe(CloseCode.FORCE_DISCONNECT);
    expect(closed.at - t0).toBeLessThanOrEqual(1000);
    expect(socket.events).toContainEqual(expect.objectContaining({ type: 'FORCE_DISCONNECT', reason: 'ACCESS_REVOKED' }));
    expect(await tryUpgrade(`/events/${projectId}`, editor)).toBe(403);
    await request(server).get(`/projects/${projectId}/changes`).query({ since: 0 }).set(auth(editor)).expect(403);
  });

  test('TC-S2-12 [State transition - FR-09.6]: demotion sends ROLE_UPDATED + FORCE_DISCONNECT; the reconnected client is a Viewer whose push is rejected', async () => {
    const socket = await openEvents(projectId, editor);
    const t0 = performance.now();
    await request(server).put(`/projects/${projectId}/members/r_editor`).set(auth(owner)).send({ role: 'VIEWER' }).expect(200);
    const closed = await socket.closed;
    timing('FR-09.6 demote -> socket closed (incl. HTTP round trip)', [closed.at - t0]);
    expect(closed.code).toBe(CloseCode.ROLE_DOWNGRADED);
    expect(closed.at - t0).toBeLessThanOrEqual(1000);
    expect(socket.events.map((e) => e.type)).toEqual(['HELLO', 'ROLE_UPDATED', 'FORCE_DISCONNECT']);
    expect(socket.events[2]).toMatchObject({ reason: 'ROLE_DOWNGRADED' });

    const again = await openEvents(projectId, editor);
    expect(again.events[0]).toMatchObject({ type: 'HELLO', role: 'VIEWER' });
    const before = await head(projectId, owner);
    await push(projectId, editor, before, [upsert('main.tex', 'FORBIDDEN')]).expect(403);
    expect(await head(projectId, owner)).toBe(before);

    // Promotion only notifies; the socket stays open.
    await request(server).put(`/projects/${projectId}/members/r_editor`).set(auth(owner)).send({ role: 'EDITOR' }).expect(200);
    await waitFor(() => again.events.some((e) => e.type === 'ROLE_UPDATED' && e.role === 'EDITOR'), 'promotion notice');
    await sleep(100);
    expect(again.ws.readyState).toBe(WebSocket.OPEN);
  });

  test('TC-S2-13 [Security - FR-09.5/09.6]: logout closes sockets; handshakes are authenticated; no real-time co-editing endpoint exists', async () => {
    const socket = await openEvents(projectId, viewer);
    await request(server).post('/logout').set(auth(viewer)).expect(200);
    expect((await socket.closed).code).toBe(CloseCode.SESSION_INVALIDATED);
    expect(await tryUpgrade(`/events/${projectId}`, viewer)).toBe(401);
    expect(await tryUpgrade(`/events/${projectId}`)).toBe(401);
    expect(await tryUpgrade(`/events/${projectId}`, 'f'.repeat(64))).toBe(401);
    expect(await tryUpgrade(`/events/${projectId}`, await user('r_outsider'))).toBe(403);
    expect(await tryUpgrade('/events/00000000-0000-0000-0000-000000000000', owner)).toBe(404);
    // SRS FR-09.5: no live document channel of any kind.
    const fileId = (await snapshot(projectId, owner)).files[0].id;
    for (const path of [`/sync/${projectId}/${fileId}`, `/collab/${projectId}`, `/sync/${projectId}`, `/${projectId}`]) {
      expect(await tryUpgrade(path, owner)).toBe(404);
    }
  });

  test('TC-S2-14 [Integration - FR-09.5]: deleting a project (Owner only) disconnects every collaborator', async () => {
    const socket = await openEvents(projectId, viewer);
    await request(server).delete(`/projects/${projectId}`).set(auth(editor)).expect(403);
    await request(server).delete(`/projects/${projectId}`).set(auth(owner)).expect(200);
    expect((await socket.closed).code).toBe(CloseCode.GONE);
    expect(socket.events).toContainEqual(expect.objectContaining({ type: 'FORCE_DISCONNECT', reason: 'PROJECT_DELETED' }));
  });
});

// ===========================================================================
// FR-10.1 / FR-10.4 / FR-10.5 Repository synchronization (no real-time editing)
// ===========================================================================
describe('FR-10.1, FR-10.4 & FR-10.5: Download, pull and revision-checked push', () => {
  let owner: string, editor: string, viewer: string, projectId: string;
  beforeEach(async () => {
    owner = await user('s_owner'); editor = await user('s_editor'); viewer = await user('s_viewer');
    projectId = await createProject(owner);
    await addMember(projectId, 's_editor', Role.EDITOR);
    await addMember(projectId, 's_viewer', Role.VIEWER);
  });
  const pull = async (token: string, since: number) =>
    (await request(server).get(`/projects/${projectId}/changes`).query({ since }).set(auth(token)).expect(200)).body;

  test('TC-S2-15 [EP - FR-10.1 / UC-25, UC-27 2c]: every role downloads a complete copy; a local-only project is imported with its files', async () => {
    for (const token of [owner, editor, viewer]) {
      const copy = await snapshot(projectId, token);
      expect(copy).toMatchObject({ headRev: 1, mainFile: 'main.tex' });
      expect(copy.files.map((f: any) => f.path)).toEqual(['main.tex']);
    }
    await request(server).get(`/projects/${projectId}/snapshot`).set(auth(await user('s_outsider'))).expect(403);

    const imported = await request(server).post('/projects').set(auth(owner)).send({
      name: 'Local thesis', mainFile: 'thesis.tex',
      files: [upsert('thesis.tex', '\\documentclass{report}'), upsert('ch/one.tex', 'Chapter 1'),
        { path: 'fig.png', content: Buffer.from('png-bytes').toString('base64') },
        upsert('thesis.aux', 'aux'), upsert('thesis.log', 'log'), { path: 'thesis.pdf', content: 'JVBERi0=' }]
        .map((f: any) => ({ path: f.path, content: f.content }))
    });
    expect(imported.status).toBe(201);
    expect(imported.body).toMatchObject({ role: 'OWNER', mainFile: 'thesis.tex', headRev: 1 });
    expect(imported.body.excluded.sort()).toEqual(['thesis.aux', 'thesis.log', 'thesis.pdf']);
    const copy = await snapshot(imported.body.id, owner);
    expect(copy.files.map((f: any) => f.path)).toEqual(['ch/one.tex', 'fig.png', 'thesis.tex']);
  });

  test('TC-S2-16 [State transition - FR-10.1/10.5]: an up-to-date push commits all file operations as ONE revision; pull returns them', async () => {
    const base = await head(projectId, owner);
    const pushed = await push(projectId, editor, base, [
      upsert('main.tex', '\\input{intro}'), upsert('intro.tex', 'Intro'), upsert('old.tex', 'tmp'),
      { op: 'rename', from: 'old.tex', path: 'appendix.tex' }, upsert('drop.tex', 'x'), { op: 'delete', path: 'drop.tex' }
    ]).expect(200);
    expect(pushed.body).toMatchObject({ rev: base + 1, headRev: base + 1, duplicate: false });
    expect(await files(projectId, viewer)).toEqual({ 'appendix.tex': 'tmp', 'intro.tex': 'Intro', 'main.tex': '\\input{intro}' });

    const changes = await pull(viewer, base);
    expect(changes).toMatchObject({ since: base, headRev: base + 1, upToDate: false });
    expect(changes.changes.map((c: any) => `${c.op}:${c.path}`).sort())
      .toEqual(['delete:drop.tex', 'delete:old.tex', 'upsert:appendix.tex', 'upsert:intro.tex', 'upsert:main.tex']);
    expect(changes.renames).toEqual([expect.objectContaining({ from: 'old.tex', to: 'appendix.tex', rev: base + 1 })]);
    expect((await pull(viewer, base + 1))).toMatchObject({ upToDate: true, changes: [] });
    await request(server).get(`/projects/${projectId}/changes`).query({ since: base + 5 }).set(auth(viewer)).expect(400);

    // Who changed what and when (Scenario D).
    const revisions = (await request(server).get(`/projects/${projectId}/revisions`).set(auth(viewer)).expect(200)).body.revisions;
    expect(revisions[0]).toMatchObject({ rev: base + 1, authorId: 's_editor', kind: 'PUSH' });
    expect(revisions[0].changes).toContainEqual({ op: 'rename', path: 'appendix.tex', from: 'old.tex' });
  });

  test('TC-S2-17 [State transition - FR-10.4]: an outdated push is rejected ("pull first"); after pull + merge both edits survive', async () => {
    const base = await head(projectId, owner);
    await push(projectId, owner, base, [upsert('main.tex', 'Owner intro.\n')]).expect(200);
    const stale = await push(projectId, editor, base, [upsert('methods.tex', 'Editor methods.')]);
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'OUTDATED' });
    expect(stale.body.error).toMatch(/Pull/i);
    expect(await files(projectId, owner)).toEqual({ 'main.tex': 'Owner intro.\n' });     // nothing overwritten

    // The editor pulls, merges locally (UC-28 is client-side) and pushes again.
    const remote = await pull(editor, base);
    expect(remote.changes).toEqual([expect.objectContaining({ op: 'upsert', path: 'main.tex', content: 'Owner intro.\n' })]);
    await push(projectId, editor, remote.headRev, [upsert('methods.tex', 'Editor methods.')]).expect(200);
    expect(await files(projectId, viewer)).toEqual({ 'main.tex': 'Owner intro.\n', 'methods.tex': 'Editor methods.' });
  });

  test('TC-S2-18 [Concurrency - FR-10.5]: racing pushes from the same base: exactly one commits, the rest get 409; every observer sees the same order', async () => {
    const watchOwner = await openEvents(projectId, owner);
    const watchViewer = await openEvents(projectId, viewer);
    const start = await head(projectId, owner);
    for (let round = 0; round < 3; round++) {
      const base = await head(projectId, owner);
      const racers = await Promise.all([owner, editor, owner, editor, owner, editor].map((token, i) =>
        push(projectId, token, base, [upsert('main.tex', `round ${round} writer ${i}`), upsert(`r${round}-w${i}.tex`, 'x')])));
      const winners = racers.filter((r) => r.status === 200);
      expect(winners).toHaveLength(1);
      expect(racers.filter((r) => r.status === 409 && r.body.code === 'OUTDATED')).toHaveLength(5);
      expect(await head(projectId, owner)).toBe(base + 1);
      const winner = racers.indexOf(winners[0]);
      const state = await files(projectId, owner);
      expect(state['main.tex']).toBe(`round ${round} writer ${winner}`);       // the committed push is applied completely
      expect(Object.keys(state).filter((p) => p.startsWith(`r${round}-`))).toEqual([`r${round}-w${winner}.tex`]); // losers left no trace
    }
    const end = await head(projectId, owner);
    await waitFor(() => watchViewer.events.filter((e) => e.type === 'REVISION').length === end - start, 'all events');
    const seq = (events: any[]) => events.filter((e) => e.type === 'REVISION').map((e) => e.rev);
    expect(seq(watchViewer.events)).toEqual(Array.from({ length: end - start }, (_, i) => start + i + 1));
    expect(seq(watchOwner.events)).toEqual(seq(watchViewer.events));
  });

  test('TC-S2-19 [Atomicity - FR-10.5/10.6]: an invalid change anywhere rejects the whole push; a retried pushId is applied once', async () => {
    await pushAtHead(projectId, owner, [upsert('a.tex', 'A'), upsert('b.tex', 'B')]);
    const base = await head(projectId, owner);
    const cases: Array<[unknown[], number, string]> = [
      [[upsert('a.tex', 'changed'), { op: 'delete', path: 'missing.tex' }], 409, 'INVALID_CHANGE'],
      [[upsert('a.tex', 'changed'), { op: 'rename', from: 'a.tex', path: 'b.tex' }], 409, 'PATH_EXISTS'],
      [[upsert('a.tex', 'changed'), { op: 'delete', path: 'main.tex' }], 409, 'MAIN_FILE'],
      [[upsert('a.tex', 'changed'), { op: 'rename', from: 'a.tex', path: 'a.png' }], 400, '']
    ];
    for (const [changes, status, code] of cases) {
      const res = await push(projectId, owner, base, changes);
      expect(res.status).toBe(status);
      if (code) expect(res.body.code).toBe(code);
    }
    syncHooks.beforeCommit = async () => { throw new Error('Injected failure'); };
    await push(projectId, owner, base, [upsert('a.tex', 'changed')]).expect(500);
    syncHooks.beforeCommit = async () => undefined;
    expect(await head(projectId, owner)).toBe(base);
    expect(await files(projectId, owner)).toEqual({ 'a.tex': 'A', 'b.tex': 'B', 'main.tex': '' });

    const first = await push(projectId, owner, base, [upsert('a.tex', 'once'), { op: 'rename', from: 'main.tex', path: 'paper.tex' }], 'client-42:push-7');
    expect(first.body).toMatchObject({ rev: base + 1, duplicate: false });
    const retry = await push(projectId, owner, base, [upsert('a.tex', 'once'), { op: 'rename', from: 'main.tex', path: 'paper.tex' }], 'client-42:push-7');
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ rev: base + 1, duplicate: true });
    expect(await head(projectId, owner)).toBe(base + 1);
    expect((await snapshot(projectId, owner)).mainFile).toBe('paper.tex');                // renaming the main file moves it
  });

  test('TC-S2-20 [Fault injection - FR-10.6]: a connection lost mid-upload applies nothing and leaves both copies consistent', async () => {
    const base = await head(projectId, editor);
    const body = JSON.stringify({ baseRev: base, changes: [upsert('main.tex', 'x'.repeat(200000))] });
    await new Promise<void>((resolve) => {
      const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: `/projects/${projectId}/push`,
        headers: { ...auth(editor), 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } });
      req.on('error', () => resolve());
      req.write(body.slice(0, 50000));                     // a quarter of the body, then the link drops
      setTimeout(() => { req.destroy(); resolve(); }, 100);
    });
    await sleep(200);
    expect(await head(projectId, owner)).toBe(base);
    expect(await files(projectId, owner)).toEqual({ 'main.tex': '' });
    await push(projectId, editor, base, [upsert('main.tex', 'complete')]).expect(200);  // the client can simply retry
  });

  test('TC-S2-21 [EP - FR-10.7, FR-10.3]: compile outputs are excluded; Viewers cannot push; invalid input is rejected', async () => {
    const base = await head(projectId, owner);
    const res = await push(projectId, editor, base, [
      upsert('main.tex', 'body'), upsert('main.aux', 'aux'), upsert('main.log', 'log'), upsert('main.synctex.gz', 'x'),
      { op: 'upsert', path: 'main.pdf', content: 'JVBERi0=' }, { op: 'upsert', path: 'figure.pdf', content: 'JVBERi0=' }
    ]).expect(200);
    expect(res.body.excluded.sort()).toEqual(['main.aux', 'main.log', 'main.pdf', 'main.synctex.gz']);
    expect(Object.keys(await files(projectId, owner)).sort()).toEqual(['figure.pdf', 'main.tex']);

    const now = await head(projectId, owner);
    await push(projectId, viewer, now, [upsert('main.tex', 'viewer')]).expect(403);
    for (const path of ['../escape.tex', '/abs.tex', 'virus.exe', 'a//b.tex']) await push(projectId, editor, now, [upsert(path, 'x')]).expect(400);
    await push(projectId, editor, -1, [upsert('main.tex', 'x')]).expect(400);
    await push(projectId, editor, now, []).expect(400);
    await request(server).put(`/projects/${projectId}/files`).set(auth(editor)).send({ files: [upsert('main.tex', 'x')] }).expect(400);
    expect(await head(projectId, owner)).toBe(now);
  });

  test('TC-S2-22 [Inspection - SRS FR-09.5]: the event socket is notification-only: no document content, no client frames accepted', async () => {
    const socket = await openEvents(projectId, editor);
    expect(socket.events[0]).toEqual({ type: 'HELLO', projectId, role: 'EDITOR', headRev: 1 });
    await pushAtHead(projectId, owner, [upsert('main.tex', 'SECRET-CONTENT')]);
    await waitFor(() => socket.events.some((e) => e.type === 'REVISION'), 'REVISION');
    const revision = socket.events.find((e) => e.type === 'REVISION');
    expect(Object.keys(revision).sort()).toEqual(['by', 'kind', 'paths', 'projectId', 'rev', 'ts', 'type']);
    expect(JSON.stringify(socket.events)).not.toContain('SECRET-CONTENT');
    expect(await files(projectId, editor)).toEqual({ 'main.tex': 'SECRET-CONTENT' }); // content only via pull/download
    socket.ws.send(JSON.stringify({ type: 'EDIT', path: 'main.tex', content: 'live edit' }));
    expect((await socket.closed).code).toBe(1003);
    expect(await files(projectId, owner)).toEqual({ 'main.tex': 'SECRET-CONTENT' });
  });
});
