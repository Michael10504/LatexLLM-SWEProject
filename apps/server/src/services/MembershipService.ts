/**
 * Invitations and collaborator roles (FR-09.1, FR-09.2, FR-09.5, FR-09.6).
 *
 * Only the Owner invites, changes roles or removes collaborators. The Owner's
 * own membership can never be changed or removed (UC-24 2a). Every change is
 * pushed to connected clients at once over /events: removed users and demoted
 * users receive FORCE_DISCONNECT, and every later request is re-checked.
 */
import { InvitationStatus, Role } from '@prisma/client';
import { prisma } from '../config/db';
import { projectEvents } from '../sync/ProjectEvents';
import { authorize } from './ProjectAccess';
import { ServiceError } from './ServiceError';
import { TX_OPTIONS } from '../sync/SyncService';

const ASSIGNABLE: Role[] = [Role.EDITOR, Role.VIEWER];

function parseRole(raw: unknown): Role {
  if (typeof raw !== 'string' || !ASSIGNABLE.includes(raw.toUpperCase() as Role)) {
    throw new ServiceError(400, 'Role must be EDITOR or VIEWER.');
  }
  return raw.toUpperCase() as Role;
}

const presentInvitation = (invitation: { id: string; projectId: string; inviterId: string; inviteeId: string; role: Role;
  status: InvitationStatus; createdAt: Date; respondedAt: Date | null; project?: { name: string } }) => ({
  id: invitation.id, projectId: invitation.projectId, projectName: invitation.project?.name, inviterId: invitation.inviterId,
  inviteeId: invitation.inviteeId, role: invitation.role, status: invitation.status,
  createdAt: invitation.createdAt, respondedAt: invitation.respondedAt
});

export class MembershipService {
  /** POST /projects/:id/invite {username, role} */
  public async invite(projectId: string, owner: string, rawUsername: unknown, rawRole: unknown) {
    await authorize(projectId, owner, 'owner');
    const role = parseRole(rawRole);
    if (typeof rawUsername !== 'string' || !rawUsername.trim()) throw new ServiceError(400, 'Enter the username to invite.');
    const username = rawUsername.trim();
    if (username === owner) throw new ServiceError(400, 'You are already the Owner of this project.');
    const user = await prisma.user.findUnique({ where: { username }, select: { username: true } });
    if (!user) throw new ServiceError(404, 'No registered user has that username.', 'USER_NOT_FOUND');
    if (await prisma.projectMembership.findUnique({ where: { username_projectId: { username, projectId } } })) {
      throw new ServiceError(409, 'That user is already a collaborator. Change their role instead.', 'ALREADY_MEMBER');
    }
    // One pending invitation per user and project: re-inviting updates its role.
    const pending = await prisma.projectInvitation.findFirst({ where: { projectId, inviteeId: username, status: InvitationStatus.PENDING } });
    const invitation = pending
      ? await prisma.projectInvitation.update({ where: { id: pending.id }, data: { role, inviterId: owner } })
      : await prisma.projectInvitation.create({ data: { projectId, inviterId: owner, inviteeId: username, role } });
    return { created: !pending, invitation: presentInvitation(invitation) };
  }

  /** GET /projects/:id/invitations (Owner) */
  public async listForProject(projectId: string, owner: string) {
    await authorize(projectId, owner, 'owner');
    const rows = await prisma.projectInvitation.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' } });
    return rows.map(presentInvitation);
  }

  /** GET /invitations: the signed-in user's pending invitations. */
  public async listMine(username: string) {
    const rows = await prisma.projectInvitation.findMany({
      where: { inviteeId: username, status: InvitationStatus.PENDING }, orderBy: { createdAt: 'desc' },
      include: { project: { select: { name: true } } }
    });
    return rows.map(presentInvitation);
  }

  /**
   * PATCH /projects/:id/invitations/:invId
   *   invitee: {status: "ACCEPTED" | "DECLINED"}
   *   owner:   {status: "REVOKED"} or {role: "EDITOR" | "VIEWER"} while pending
   */
  public async respond(projectId: string, username: string, invitationId: string, body: { status?: unknown; role?: unknown }) {
    const invitation = await prisma.projectInvitation.findFirst({ where: { id: invitationId, projectId } });
    if (!invitation) throw new ServiceError(404, 'Invitation not found.');
    const isInvitee = invitation.inviteeId === username;
    const isOwner = !isInvitee && (await prisma.projectMembership.findUnique({
      where: { username_projectId: { username, projectId } } }))?.role === Role.OWNER;
    if (!isInvitee && !isOwner) throw new ServiceError(403, 'Action refused: only the invitee or the project Owner may change this invitation.');
    if (invitation.status !== InvitationStatus.PENDING) throw new ServiceError(409, `This invitation is already ${invitation.status.toLowerCase()}.`, 'NOT_PENDING');

    const status = typeof body.status === 'string' ? body.status.toUpperCase() : undefined;
    if (isOwner) {
      if (status === InvitationStatus.REVOKED) {
        const updated = await prisma.projectInvitation.update({ where: { id: invitationId }, data: { status: InvitationStatus.REVOKED, respondedAt: new Date() } });
        return { invitation: presentInvitation(updated) };
      }
      if (status === undefined && body.role !== undefined) {
        const updated = await prisma.projectInvitation.update({ where: { id: invitationId }, data: { role: parseRole(body.role) } });
        return { invitation: presentInvitation(updated) };
      }
      throw new ServiceError(400, 'The Owner may revoke a pending invitation or change its role.');
    }
    if (status === InvitationStatus.DECLINED) {
      const updated = await prisma.projectInvitation.update({ where: { id: invitationId }, data: { status: InvitationStatus.DECLINED, respondedAt: new Date() } });
      return { invitation: presentInvitation(updated) };
    }
    if (status !== InvitationStatus.ACCEPTED) throw new ServiceError(400, 'Respond with status ACCEPTED or DECLINED.');
    // FR-09.2: accepting adds the project to the user's list with the invited role.
    return prisma.$transaction(async (tx) => {
      const claimed = await tx.projectInvitation.updateMany({
        where: { id: invitationId, status: InvitationStatus.PENDING }, data: { status: InvitationStatus.ACCEPTED, respondedAt: new Date() }
      });
      if (claimed.count !== 1) throw new ServiceError(409, 'This invitation is no longer pending.', 'NOT_PENDING');
      const existing = await tx.projectMembership.findUnique({ where: { username_projectId: { username, projectId } } });
      if (existing) throw new ServiceError(409, 'You are already a collaborator on this project.', 'ALREADY_MEMBER');
      const membership = await tx.projectMembership.create({ data: { username, projectId, role: invitation.role } });
      const updated = await tx.projectInvitation.findUniqueOrThrow({ where: { id: invitationId } });
      return { invitation: presentInvitation(updated), membership: { username, projectId, role: membership.role } };
    }, TX_OPTIONS);
  }

  /** GET /projects/:id/members (any member) */
  public async listMembers(projectId: string, username: string) {
    await authorize(projectId, username, 'member');
    const rows = await prisma.projectMembership.findMany({ where: { projectId }, orderBy: { username: 'asc' } });
    return rows.map((row) => ({ username: row.username, role: row.role }));
  }

  /** PUT /projects/:id/members/:userId {role} (Owner only) */
  public async changeRole(projectId: string, owner: string, target: string, rawRole: unknown) {
    await authorize(projectId, owner, 'owner');
    const role = parseRole(rawRole);
    const membership = await this.targetMembership(projectId, target);
    if (membership.role === role) return { username: target, role, changed: false };
    await prisma.projectMembership.update({ where: { id: membership.id }, data: { role } });
    projectEvents.roleChanged(projectId, target, role);
    return { username: target, role, changed: true };
  }

  /** DELETE /projects/:id/members/:userId (Owner only) */
  public async remove(projectId: string, owner: string, target: string) {
    await authorize(projectId, owner, 'owner');
    const membership = await this.targetMembership(projectId, target);
    await prisma.projectMembership.delete({ where: { id: membership.id } });
    const disconnected = projectEvents.accessRevoked(projectId, target);
    return { username: target, removed: true, disconnectedSockets: disconnected };
  }

  private async targetMembership(projectId: string, target: string) {
    const membership = await prisma.projectMembership.findUnique({ where: { username_projectId: { username: target, projectId } } });
    if (!membership) throw new ServiceError(404, 'That user is not a collaborator on this project.');
    if (membership.role === Role.OWNER) throw new ServiceError(403, 'The Owner role cannot be changed or removed.', 'OWNER_IMMUTABLE');
    return membership;
  }
}

export const membershipService = new MembershipService();
