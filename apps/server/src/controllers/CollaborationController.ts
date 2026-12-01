/**
 * HTTP endpoints for Sprint 2 WS-1: repository synchronization (download /
 * pull / push), version history, invitations and collaborator roles.
 * Authorization is enforced inside each service, independently of the client
 * (FR-01.6, FR-09.6). There is no real-time co-editing endpoint (SRS FR-09.5).
 */
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../middleware/authMiddleware';
import { sendError } from '../services/ServiceError';
import { syncService } from '../sync/SyncService';
import { versionService } from '../services/VersionService';
import { membershipService } from '../services/MembershipService';
import { shareLinkService } from '../services/ShareLinkService';

type Handler = (req: AuthenticatedRequest) => Promise<{ status?: number; body: unknown }>;

const handle = (fallback: string, handler: Handler) => async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { status = 200, body } = await handler(req);
    // A client that disconnected (FR-10.6) gets nothing; the result stays committed
    // and a retry with the same pushId returns it.
    if (!res.headersSent && !res.destroyed) res.status(status).json(body);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) sendError(res, error, fallback);
  }
};

const user = (req: AuthenticatedRequest) => req.user!.username;
const param = (req: AuthenticatedRequest, name: string) => String(req.params[name]);

export const collaborationController = {
  // ---- repository synchronization (UC-25 to UC-27; FR-10.1, 10.4, 10.5)
  snapshot: handle('Could not download the project.', async (req) =>
    ({ body: await syncService.snapshot(param(req, 'id'), user(req)) })),
  head: handle('Could not read the project head.', async (req) =>
    ({ body: await syncService.head(param(req, 'id'), user(req)) })),
  changes: handle('Could not fetch remote changes.', async (req) =>
    ({ body: await syncService.changes(param(req, 'id'), user(req), req.query.since) })),
  push: handle('Could not push. The server copy was not changed.', async (req) =>
    ({ body: await syncService.push(param(req, 'id'), user(req), req.body) })),
  revisions: handle('Could not list revisions.', async (req) =>
    ({ body: { revisions: await syncService.revisions(param(req, 'id'), user(req)) } })),
  listFiles: handle('Could not list project files.', async (req) =>
    ({ body: await syncService.listFiles(param(req, 'id'), user(req)) })),
  readFile: handle('Could not read the file.', async (req) =>
    ({ body: await syncService.readFile(param(req, 'id'), user(req), param(req, 'fileId')) })),

  // ---- versions (FR-08.2, FR-08.5)
  createVersion: handle('Could not record a version.', async (req) => {
    const result = await versionService.create(param(req, 'id'), user(req), req.body?.message);
    return { status: result.created ? 201 : 200, body: result };
  }),
  listVersions: handle('Could not list versions.', async (req) =>
    ({ body: { versions: await versionService.list(param(req, 'id'), user(req)) } })),
  getVersion: handle('Could not read the version.', async (req) =>
    ({ body: await versionService.get(param(req, 'id'), user(req), param(req, 'vId'), req.query.path) })),
  restoreVersion: handle('Could not restore the version. No changes were made.', async (req) =>
    ({ body: await versionService.restore(param(req, 'id'), user(req), param(req, 'vId'), req.body?.path) })),

  // ---- invitations and roles (FR-09.1, FR-09.2, FR-09.5, FR-09.6)
  invite: handle('Could not create the invitation.', async (req) => {
    const result = await membershipService.invite(param(req, 'id'), user(req), req.body?.username, req.body?.role);
    return { status: result.created ? 201 : 200, body: result };
  }),
  listProjectInvitations: handle('Could not list invitations.', async (req) =>
    ({ body: { invitations: await membershipService.listForProject(param(req, 'id'), user(req)) } })),
  listMyInvitations: handle('Could not list invitations.', async (req) =>
    ({ body: { invitations: await membershipService.listMine(user(req)) } })),
  respondToInvitation: handle('Could not update the invitation.', async (req) =>
    ({ body: await membershipService.respond(param(req, 'id'), user(req), param(req, 'invId'), req.body ?? {}) })),
  listMembers: handle('Could not list collaborators.', async (req) =>
    ({ body: { members: await membershipService.listMembers(param(req, 'id'), user(req)) } })),
  changeRole: handle('Could not change the role.', async (req) =>
    ({ body: await membershipService.changeRole(param(req, 'id'), user(req), param(req, 'userId'), req.body?.role) })),
  removeMember: handle('Could not remove the collaborator.', async (req) =>
    ({ body: await membershipService.remove(param(req, 'id'), user(req), param(req, 'userId')) })),

  // ---- sharing links (FR-09.1, FR-09.2)
  createLink: handle('Could not create the share link.', async (req) =>
    ({ status: 201, body: await shareLinkService.create(param(req, 'id'), user(req), req.body?.role) })),
  listLinks: handle('Could not list share links.', async (req) =>
    ({ body: { links: await shareLinkService.list(param(req, 'id'), user(req)) } })),
  revokeLink: handle('Could not revoke the share link.', async (req) =>
    ({ body: await shareLinkService.revoke(param(req, 'id'), user(req), param(req, 'linkId')) })),
  acceptLink: handle('Could not open the share link.', async (req) =>
    ({ body: await shareLinkService.accept(user(req), req.body?.token) }))
};
