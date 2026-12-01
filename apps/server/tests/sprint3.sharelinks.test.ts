/**
 * Sharing links - SCRUM-55 (SRS FR-09.1) and SCRUM-56 (SRS FR-09.2).
 *
 *   FR-09.1  The Owner creates a link with the role Editor or Viewer; the link
 *            carries an unguessable token of at least 128 bits.
 *   FR-09.2  An unauthenticated user who opens a link is denied (401, the client
 *            shows the login screen). An authenticated user who opens a valid
 *            link gets the project in their list with the link's role.
 */
import { createHash } from 'node:crypto';
import request from 'supertest';
import { app } from '../src/app';
import { prisma } from '../src/config/db';

jest.setTimeout(30000);

const PASSWORD = 'Valid!Password2026';
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function user(username: string): Promise<string> {
  await request(app).post('/register').send({ username, password: PASSWORD }).expect(201);
  return (await request(app).post('/login').send({ username, password: PASSWORD }).expect(200)).body.token;
}
const createLink = (projectId: string, token: string, role: unknown) =>
  request(app).post(`/projects/${projectId}/links`).set(auth(token)).send({ role });
const accept = (token: string | null, linkToken: unknown) => {
  const req = request(app).post('/links/accept');
  return (token ? req.set(auth(token)) : req).send({ token: linkToken });
};
const projectsOf = async (token: string) =>
  (await request(app).get('/projects').set(auth(token)).expect(200)).body.projects as Array<{ id: string; role: string }>;

let owner: string, alice: string, bob: string, projectId: string;

beforeEach(async () => {
  await prisma.project.deleteMany({});
  await prisma.session.deleteMany({});
  await prisma.user.deleteMany({});
  owner = await user('l_owner'); alice = await user('l_alice'); bob = await user('l_bob');
  projectId = (await request(app).post('/projects').set(auth(owner)).send({ name: 'Shared Thesis' }).expect(201)).body.id;
});

afterAll(async () => { await prisma.$disconnect(); });

describe('FR-09.1: Owner generates a sharing link with an unguessable token', () => {
  test('TC-SL-01 [EP & Inspection]: Editor and Viewer links carry distinct tokens of >= 128 bits; only a hash is stored', async () => {
    const tokens = new Set<string>();
    for (const role of ['EDITOR', 'VIEWER', 'editor', 'viewer']) {
      const res = await createLink(projectId, owner, role).expect(201);
      expect(res.body.link).toMatchObject({ projectId, role: role.toUpperCase(), createdBy: 'l_owner', revokedAt: null, useCount: 0 });
      expect(res.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(res.body.token, 'base64url').length * 8).toBeGreaterThanOrEqual(128);
      tokens.add(res.body.token);
    }
    expect(tokens.size).toBe(4);
    // The database holds only SHA-256 hashes, never a usable token.
    const rows = await prisma.shareLink.findMany({ where: { projectId } });
    const hashes = new Set(rows.map((row) => row.tokenHash));
    for (const token of tokens) {
      expect(hashes.has(createHash('sha256').update(token).digest('hex'))).toBe(true);
      expect(JSON.stringify(rows)).not.toContain(token);
    }
    // The list shows the links but never their tokens.
    const listed = await request(app).get(`/projects/${projectId}/links`).set(auth(owner)).expect(200);
    expect(listed.body.links).toHaveLength(4);
    for (const token of tokens) expect(JSON.stringify(listed.body)).not.toContain(token);
  });

  test('TC-SL-02 [Policy fixtures]: only the Owner creates, lists or revokes links; roles other than Editor/Viewer are refused', async () => {
    await prisma.projectMembership.createMany({ data: [
      { projectId, username: 'l_alice', role: 'EDITOR' }, { projectId, username: 'l_bob', role: 'VIEWER' }] });
    const outsider = await user('l_outsider');
    const link = (await createLink(projectId, owner, 'VIEWER').expect(201)).body.link;
    for (const token of [alice, bob, outsider]) {
      await createLink(projectId, token, 'VIEWER').expect(403);
      await request(app).get(`/projects/${projectId}/links`).set(auth(token)).expect(403);
      await request(app).delete(`/projects/${projectId}/links/${link.id}`).set(auth(token)).expect(403);
    }
    for (const role of ['OWNER', 'ADMIN', '', null, 7]) await createLink(projectId, owner, role).expect(400);
    await createLink('00000000-0000-0000-0000-000000000000', owner, 'EDITOR').expect(404);
    await request(app).post(`/projects/${projectId}/links`).send({ role: 'EDITOR' }).expect(401);
  });
});

describe('FR-09.2: Opening a sharing link requires login and adds the project with the link role', () => {
  test('TC-SL-03 [Security]: an unauthenticated request is denied with 401 and changes nothing', async () => {
    const { token } = (await createLink(projectId, owner, 'EDITOR').expect(201)).body;
    await accept(null, token).expect(401);
    await accept('f'.repeat(64), token).expect(401);
    expect(await prisma.projectMembership.count({ where: { projectId } })).toBe(1);   // the Owner only
    expect((await prisma.shareLink.findFirstOrThrow({ where: { projectId } })).useCount).toBe(0);
  });

  test('TC-SL-04 [State transition]: a signed-in user who opens a valid link gets the project with the link role, enforced by the server', async () => {
    const editorLink = (await createLink(projectId, owner, 'EDITOR').expect(201)).body.token;
    const viewerLink = (await createLink(projectId, owner, 'VIEWER').expect(201)).body.token;
    expect(await projectsOf(alice)).toEqual([]);

    const joined = await accept(alice, editorLink).expect(200);
    expect(joined.body).toEqual({ projectId, projectName: 'Shared Thesis', role: 'EDITOR', joined: true });
    expect(await projectsOf(alice)).toEqual([expect.objectContaining({ id: projectId, role: 'EDITOR' })]);

    await accept(bob, viewerLink).expect(200);
    expect(await projectsOf(bob)).toEqual([expect.objectContaining({ id: projectId, role: 'VIEWER' })]);
    // The role is enforced server-side: the Viewer downloads but cannot push (FR-09.6).
    const snapshot = (await request(app).get(`/projects/${projectId}/snapshot`).set(auth(bob)).expect(200)).body;
    await request(app).post(`/projects/${projectId}/push`).set(auth(bob))
      .send({ baseRev: snapshot.headRev, changes: [{ op: 'upsert', path: 'main.tex', content: 'x' }] }).expect(403);
    await request(app).post(`/projects/${projectId}/push`).set(auth(alice))
      .send({ baseRev: snapshot.headRev, changes: [{ op: 'upsert', path: 'main.tex', content: 'x' }] }).expect(200);

    // One link can be used by several people.
    const carol = await user('l_carol');
    await accept(carol, editorLink).expect(200);
    expect((await prisma.shareLink.findFirstOrThrow({ where: { tokenHash: createHash('sha256').update(editorLink).digest('hex') } })).useCount).toBe(2);
  });

  test('TC-SL-05 [EP]: existing members keep their role; the Owner is never changed', async () => {
    const editorLink = (await createLink(projectId, owner, 'EDITOR').expect(201)).body.token;
    const viewerLink = (await createLink(projectId, owner, 'VIEWER').expect(201)).body.token;
    await accept(alice, editorLink).expect(200);
    // A Viewer link does not downgrade an Editor, and opening it again is harmless.
    expect((await accept(alice, viewerLink).expect(200)).body).toMatchObject({ role: 'EDITOR', joined: false });
    expect((await accept(alice, editorLink).expect(200)).body).toMatchObject({ role: 'EDITOR', joined: false });
    expect((await accept(owner, viewerLink).expect(200)).body).toMatchObject({ role: 'OWNER', joined: false });
    expect(await projectsOf(owner)).toEqual([expect.objectContaining({ id: projectId, role: 'OWNER' })]);
    // Concurrent opens by the same user create one membership.
    const results = await Promise.all([accept(bob, viewerLink), accept(bob, viewerLink), accept(bob, viewerLink)]);
    expect(results.map((res) => res.status)).toEqual([200, 200, 200]);
    expect(results.filter((res) => res.body.joined)).toHaveLength(1);
    expect(await prisma.projectMembership.count({ where: { projectId, username: 'l_bob' } })).toBe(1);
  });

  test('TC-SL-06 [State transition]: revoked, malformed and unknown links are refused alike; revoking keeps existing members', async () => {
    const res = (await createLink(projectId, owner, 'EDITOR').expect(201)).body;
    await accept(alice, res.token).expect(200);
    const revoked = await request(app).delete(`/projects/${projectId}/links/${res.link.id}`).set(auth(owner)).expect(200);
    expect(revoked.body.link.revokedAt).not.toBeNull();
    await request(app).delete(`/projects/${projectId}/links/${res.link.id}`).set(auth(owner)).expect(200);   // idempotent
    expect((await request(app).get(`/projects/${projectId}/links`).set(auth(owner)).expect(200)).body.links).toEqual([]);

    const unknown = Buffer.alloc(32, 7).toString('base64url');
    const answers = await Promise.all([res.token, unknown, 'short', '', 42, null, `${res.token}=`].map((token) => accept(bob, token)));
    for (const answer of answers) expect(answer.body).toEqual({ error: 'This share link is invalid or has been revoked.', code: 'LINK_INVALID' });
    expect(answers.map((answer) => answer.status)).toEqual(Array(7).fill(404));
    expect(await projectsOf(bob)).toEqual([]);
    expect(await projectsOf(alice)).toEqual([expect.objectContaining({ id: projectId, role: 'EDITOR' })]);

    // Deleting the project removes its links.
    await request(app).delete(`/projects/${projectId}`).set(auth(owner)).expect(200);
    expect(await prisma.shareLink.count({ where: { projectId } })).toBe(0);
  });

  test('TC-SL-07 [Security]: the browser landing page hands the link to the app without echoing or checking the token', async () => {
    const { token } = (await createLink(projectId, owner, 'EDITOR').expect(201)).body;
    const page = await request(app).get(`/join/${token}`).expect(200);
    expect(page.headers['content-type']).toMatch(/^text\/html/);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    expect(page.text).toContain('latexllm://join?server=');
    expect(page.text).not.toContain(token);
    // A valid and an invalid token get the identical page: it reveals nothing.
    expect((await request(app).get('/join/not-a-token').expect(200)).text).toBe(page.text);
  });
});
