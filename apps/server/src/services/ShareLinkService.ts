/**
 * Sharing links (SRS FR-09.1, FR-09.2).
 *
 * The Owner creates a link with the role Editor or Viewer. The link carries a
 * random 256-bit token (FR-09.1 asks for at least 128 bits). Only the token's
 * SHA-256 hash is stored, so neither the database nor the link list can be used
 * to rebuild a link; the full link is returned once, when it is created.
 *
 * Opening a link needs a signed-in account: the accept route sits behind
 * requireAuth, so an unauthenticated request gets 401 and the client shows the
 * login screen (FR-09.2). An authenticated user who opens a valid link becomes a
 * member with the link's role. A link never changes an existing membership, so
 * it can neither downgrade a collaborator nor touch the Owner.
 *
 * Revoking a link stops new joins. People who already joined stay members until
 * the Owner removes them, as with invitations.
 */
import { createHash, randomBytes } from 'node:crypto';
import { Prisma, Role } from '@prisma/client';
import { prisma } from '../config/db';
import { authorize } from './ProjectAccess';
import { ServiceError } from './ServiceError';
import { TX_OPTIONS } from '../sync/SyncService';

const TOKEN_BYTES = 32;
/** base64url of 32 bytes: 43 characters, no padding. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const ASSIGNABLE: Role[] = [Role.EDITOR, Role.VIEWER];
const INVALID_LINK = 'This share link is invalid or has been revoked.';

const hashToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

function parseRole(raw: unknown): Role {
  if (typeof raw !== 'string' || !ASSIGNABLE.includes(raw.toUpperCase() as Role)) {
    throw new ServiceError(400, 'Role must be EDITOR or VIEWER.');
  }
  return raw.toUpperCase() as Role;
}

const present = (link: { id: string; projectId: string; role: Role; createdBy: string; createdAt: Date; revokedAt: Date | null; useCount: number }) => ({
  id: link.id, projectId: link.projectId, role: link.role, createdBy: link.createdBy,
  createdAt: link.createdAt, revokedAt: link.revokedAt, useCount: link.useCount
});

export class ShareLinkService {
  /** POST /projects/:id/links {role} (Owner): returns the link record and its token, once. */
  public async create(projectId: string, owner: string, rawRole: unknown) {
    await authorize(projectId, owner, 'owner');
    const role = parseRole(rawRole);
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    const link = await prisma.shareLink.create({ data: { projectId, role, createdBy: owner, tokenHash: hashToken(token) } });
    return { link: present(link), token };
  }

  /** GET /projects/:id/links (Owner): active links, newest first. Tokens are never returned. */
  public async list(projectId: string, owner: string) {
    await authorize(projectId, owner, 'owner');
    const rows = await prisma.shareLink.findMany({ where: { projectId, revokedAt: null }, orderBy: { createdAt: 'desc' } });
    return rows.map(present);
  }

  /** DELETE /projects/:id/links/:linkId (Owner). Revoking twice is not an error. */
  public async revoke(projectId: string, owner: string, linkId: string) {
    await authorize(projectId, owner, 'owner');
    const link = await prisma.shareLink.findFirst({ where: { id: linkId, projectId } });
    if (!link) throw new ServiceError(404, 'Share link not found.');
    const updated = link.revokedAt ? link : await prisma.shareLink.update({ where: { id: link.id }, data: { revokedAt: new Date() } });
    return { link: present(updated) };
  }

  /**
   * POST /links/accept {token} (any signed-in user).
   * Adds the project to the user's list with the link's role (FR-09.2). An
   * existing member, including the Owner, keeps the current role.
   */
  public async accept(username: string, rawToken: unknown) {
    // Unknown, malformed and revoked tokens all get the same answer.
    if (typeof rawToken !== 'string' || !TOKEN_PATTERN.test(rawToken)) throw new ServiceError(404, INVALID_LINK, 'LINK_INVALID');
    const link = await prisma.shareLink.findUnique({ where: { tokenHash: hashToken(rawToken) }, include: { project: { select: { name: true } } } });
    if (!link || link.revokedAt) throw new ServiceError(404, INVALID_LINK, 'LINK_INVALID');
    const result = { projectId: link.projectId, projectName: link.project.name };
    try {
      return await prisma.$transaction(async (tx) => {
        const existing = await tx.projectMembership.findUnique({ where: { username_projectId: { username, projectId: link.projectId } } });
        if (existing) return { ...result, role: existing.role, joined: false };
        // Re-check inside the transaction: a revoke that committed first wins.
        const live = await tx.shareLink.updateMany({ where: { id: link.id, revokedAt: null }, data: { useCount: { increment: 1 } } });
        if (live.count !== 1) throw new ServiceError(404, INVALID_LINK, 'LINK_INVALID');
        await tx.projectMembership.create({ data: { username, projectId: link.projectId, role: link.role } });
        return { ...result, role: link.role, joined: true };
      }, TX_OPTIONS);
    } catch (error) {
      // Two simultaneous opens by the same user: the second finds the first's membership.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await prisma.projectMembership.findUnique({ where: { username_projectId: { username, projectId: link.projectId } } });
        if (existing) return { ...result, role: existing.role, joined: false };
      }
      throw error;
    }
  }
}

export const shareLinkService = new ShareLinkService();

/**
 * GET /join/:token: a small page for links opened in a browser or chat app.
 * It hands the link to the desktop app through the latexllm:// protocol. The
 * token is read from the page's own address by the script and is never written
 * into the HTML by the server, and the page does not check whether the token is
 * valid, so it reveals nothing about any link.
 */
export const JOIN_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Open in LaTeXLLM</title>
<style>body{font:16px system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 16px;color:#222;background:#fff}
code{display:block;word-break:break-all;padding:8px;background:#f2f2f2;border-radius:4px}a{color:#0b57d0}</style></head>
<body><h1>Open shared project</h1>
<p id="status">Opening LaTeXLLM&hellip;</p>
<p><a id="open" href="#">Open in LaTeXLLM</a></p>
<p>If nothing happens, start LaTeXLLM, choose <b>Join with share link</b> and paste this link:</p>
<code id="link"></code>
<script>
(function () {
  var token = location.pathname.split('/').pop() || '';
  var status = document.getElementById('status');
  document.getElementById('link').textContent = location.href;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) { status.textContent = 'This is not a valid share link.'; document.getElementById('open').remove(); return; }
  var target = 'latexllm://join?server=' + encodeURIComponent(location.origin) + '&token=' + token;
  document.getElementById('open').href = target;
  location.href = target;
})();
</script></body></html>`;
