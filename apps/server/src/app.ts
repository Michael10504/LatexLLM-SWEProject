import './config/env';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { httpLogger } from './config/logger';
import { authController } from './controllers/AuthController';
import { repositoryController } from './controllers/RepositoryController';
import { summarizationController } from './controllers/SummarizationController';
import { collaborationController } from './controllers/CollaborationController';
import { JOIN_PAGE } from './services/ShareLinkService';
import { requireAuth, AuthenticatedRequest } from './middleware/authMiddleware';

import { publicSettings, saveSettings, deleteSettings } from './repositories/AccountCloudSettings';

export const app = express();

// Strictly in-memory storage so uploaded PDFs are NEVER written to server disk (FR-05.8)
const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }
});

app.use(cors());
// Push and project import carry whole files (base64 for binaries; a 100 MB project
// is ~137 MB encoded). Their bodies are parsed only AFTER authentication, with the
// larger limit; every other route uses the normal 25 MB parser.
const normalJson = express.json({ limit: '25mb' });
const largeJson = express.json({ limit: '140mb' });
const isLargeBodyRoute = (req: express.Request) =>
  req.method === 'POST' && (req.path === '/projects' || /^\/projects\/[^/]+\/push$/.test(req.path));
app.use((req, res, next) => (isLargeBodyRoute(req) ? next() : normalJson(req, res, next)));
app.use(httpLogger);

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', tlsMinVersion: 'TLSv1.2' });
});

// 1. Auth routes (IF-01: UC-01, UC-02, UC-03)
app.post('/register', (req, res) => authController.register(req, res));
app.post('/login', (req, res) => authController.login(req, res));
app.post('/logout', requireAuth, (req: AuthenticatedRequest, res) => authController.logout(req, res));

// Settings are always scoped to the authenticated account, never a supplied username.
app.get('/account/cloud', requireAuth, async (req: AuthenticatedRequest, res) => {
  try { res.json(await publicSettings(req.user!.username)); }
  catch { res.status(500).json({ error: 'Could not read cloud settings.' }); }
});
app.post('/account/cloud', requireAuth, async (req: AuthenticatedRequest, res) => {
  try { res.json(await saveSettings(req.user!.username, req.body)); }
  catch { res.status(400).json({ error: 'Could not save settings. Check provider, HTTPS endpoint/model and API key.' }); }
});
app.post('/account/cloud/delete', requireAuth, async (req: AuthenticatedRequest, res) => {
  try { await deleteSettings(req.user!.username); res.json({ configured: false }); }
  catch { res.status(500).json({ error: 'Could not remove cloud settings.' }); }
});

// 2. Project & Role Enforcement routes (IF-02: FR-01.1 to FR-01.6)
app.get('/projects', requireAuth, (req: AuthenticatedRequest, res) =>
  repositoryController.listProjects(req, res)
);
app.post('/projects', requireAuth, largeJson, (req: AuthenticatedRequest, res) =>
  repositoryController.createProject(req, res)
);
app.put('/projects/:id/files', requireAuth, (req: AuthenticatedRequest, res) =>
  repositoryController.updateProjectFiles(req, res)
);
app.delete('/projects/:id', requireAuth, (req: AuthenticatedRequest, res) =>
  repositoryController.deleteProject(req, res)
);

// 2b. Sprint 2 (WS-1): repository synchronization, no real-time co-editing
// (UC-25 Download, UC-26 Pull, UC-27 Push; FR-10.1, FR-10.4, FR-10.5)
const c = collaborationController;
app.get('/projects/:id/snapshot', requireAuth, c.snapshot);
app.get('/projects/:id/head', requireAuth, c.head);
app.get('/projects/:id/changes', requireAuth, c.changes);
app.post('/projects/:id/push', requireAuth, largeJson, c.push);
app.get('/projects/:id/revisions', requireAuth, c.revisions);
app.get('/projects/:id/files', requireAuth, c.listFiles);
app.get('/projects/:id/files/:fileId', requireAuth, c.readFile);

// Version history (FR-08.2, FR-08.5)
app.post('/projects/:id/versions', requireAuth, c.createVersion);
app.get('/projects/:id/versions', requireAuth, c.listVersions);
app.get('/projects/:id/versions/:vId', requireAuth, c.getVersion);
app.post('/projects/:id/versions/:vId/restore', requireAuth, c.restoreVersion);

// Invitations and collaborator roles (FR-09.1, FR-09.2, FR-09.5, FR-09.6)
app.post('/projects/:id/invite', requireAuth, c.invite);
app.get('/projects/:id/invitations', requireAuth, c.listProjectInvitations);
app.patch('/projects/:id/invitations/:invId', requireAuth, c.respondToInvitation);
app.get('/invitations', requireAuth, c.listMyInvitations);
app.get('/projects/:id/members', requireAuth, c.listMembers);
app.put('/projects/:id/members/:userId', requireAuth, c.changeRole);
app.delete('/projects/:id/members/:userId', requireAuth, c.removeMember);

// Sharing links (FR-09.1, FR-09.2). Accepting needs a signed-in account: without
// one, requireAuth answers 401 and the desktop shows its login screen.
app.post('/projects/:id/links', requireAuth, c.createLink);
app.get('/projects/:id/links', requireAuth, c.listLinks);
app.delete('/projects/:id/links/:linkId', requireAuth, c.revokeLink);
app.post('/links/accept', requireAuth, c.acceptLink);
// Browser landing page for a share link: hands the link to the desktop app.
app.get('/join/:token', (_req, res) => {
  res.set({
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store'
  }).send(JOIN_PAGE);
});

// 3. Stateless Cloud PDF Summarization Relay (IF-07: FR-05.1, FR-05.4, FR-05.6, FR-05.8)
app.post(
  '/summarize',
  requireAuth,
  uploadMemory.single('pdf'),
  (req: AuthenticatedRequest, res) => summarizationController.summarize(req, res)
);

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof multer.MulterError) {
    res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'PDF exceeds the maximum allowed size of 20 MB.' : 'Invalid PDF upload.' });
    return;
  }
  // JSON body errors. A body cut off by a lost connection never reaches a
  // handler, so nothing is applied (FR-10.6); there is no one left to answer.
  const type = (error as { type?: string } | null)?.type;
  if (type === 'request.aborted' || res.destroyed) return;
  if (type === 'entity.too.large') { res.status(413).json({ error: 'Request body is too large.' }); return; }
  if (type === 'entity.parse.failed') { res.status(400).json({ error: 'Request body is not valid JSON.' }); return; }
  res.status(500).json({ error: 'The request could not be completed.' });
});
