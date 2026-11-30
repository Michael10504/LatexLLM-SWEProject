import { Role } from '@prisma/client';
import { prisma } from '../config/db';
import { accessControl } from './AccessControl';
import { ServiceError } from './ServiceError';

export type AccessLevel = 'member' | 'editor' | 'owner';

/**
 * Server-side role check used by every Sprint 2 endpoint (FR-01.6, FR-09.5,
 * FR-09.6). Missing project -> 404; insufficient role or non-member -> 403.
 */
export async function authorize(projectId: string, username: string, level: AccessLevel): Promise<Role> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) throw new ServiceError(404, 'Project not found.');
  const role = await accessControl.roleOf(username, projectId);
  if (!role) throw new ServiceError(403, 'Action refused: you are not a member of this project.');
  if (level === 'editor' && role === Role.VIEWER) {
    throw new ServiceError(403, 'Action refused: Viewers cannot change project content.');
  }
  if (level === 'owner' && role !== Role.OWNER) {
    throw new ServiceError(403, 'Action refused: only the project Owner may do this.');
  }
  return role;
}
