/**
 * Notification-only WebSocket channel (Sprint 2, WS-1): /events/<projectId>
 *
 * The SRS rules out real-time co-editing (FR-09.5): collaborators combine work
 * through Download / Pull / Push of revisions (UC-25 to UC-28). This socket
 * therefore carries NO document content and accepts NO client messages. It only
 * tells connected clients that something happened on the server:
 *
 *   HELLO            {role, headRev}                 on connect
 *   REVISION         {rev, kind, by, ts, paths}      a push/restore committed;
 *                                                     the client may Pull (FR-10.2)
 *   ROLE_UPDATED     {role}                          the Owner changed this user's role
 *   FORCE_DISCONNECT {reason}                        followed by a close (FR-09.6)
 *
 * The handshake token (Authorization: Bearer <token>, or ?token=) is the normal
 * login session, verified against SessionStore and AccessControl before the
 * upgrade completes.
 */
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import { Role } from '@prisma/client';
import { prisma } from '../config/db';
import { logger } from '../config/logger';
import { sessionStore } from '../repositories/SessionStore';
import { accessControl } from '../services/AccessControl';

/**
 * Close codes. Follows the y-websocket/RFC 6455 private-range convention that
 * many client libraries use: 4400-4499 means "reconnecting cannot help".
 */
export const CloseCode = {
  /** Demoted (e.g. Editor -> Viewer): reconnect at once to receive the new role. */
  ROLE_DOWNGRADED: 4001,
  SESSION_INVALIDATED: 4401,
  /** Access revoked by the Owner; a reconnect is refused with HTTP 403. */
  FORCE_DISCONNECT: 4403,
  /** Project deleted. */
  GONE: 4410
} as const;

export type ForceReason = 'ACCESS_REVOKED' | 'ROLE_DOWNGRADED' | 'PROJECT_DELETED' | 'SESSION_INVALIDATED';

export type ProjectEvent =
  | { type: 'HELLO'; projectId: string; role: Role; headRev: number }
  | { type: 'REVISION'; projectId: string; rev: number; kind: string; by: string; ts: string; paths: string[] }
  | { type: 'ROLE_UPDATED'; projectId: string; role: Role; ts: string }
  | { type: 'FORCE_DISCONNECT'; projectId: string; reason: ForceReason; ts: string };

interface Client { ws: WebSocket; username: string; token: string; projectId: string; role: Role; alive: boolean }

export class HttpRejection extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

const canWrite = (role: Role) => role === Role.OWNER || role === Role.EDITOR;

export class ProjectEventHub {
  private wss?: WebSocketServer;
  private heartbeat?: NodeJS.Timeout;
  private readonly clients = new Set<Client>();

  /** Attaches /events/<projectId> to an HTTP(S) server (same port as the REST API). */
  public attach(server: HttpServer | HttpsServer, heartbeatMs = 30000): void {
    if (!this.wss) {
      // Clients never send data frames; keep the payload limit tiny.
      this.wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
      this.heartbeat = setInterval(() => this.sweep(), heartbeatMs);
      this.heartbeat.unref();
    }
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      this.handleUpgrade(req, socket, head).catch((error) => {
        const known = error instanceof HttpRejection;
        if (!known) logger.error({ event: 'EVENTS_HANDSHAKE_ERROR', err: String(error?.message ?? error) });
        rejectUpgrade(socket, known ? error.status : 500, known ? error.message : 'Handshake failed.');
      });
    });
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (parts.length !== 2 || parts[0] !== 'events') throw new HttpRejection(404, 'Unknown WebSocket endpoint.');
    const projectId = parts[1];

    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : url.searchParams.get('token') ?? '';
    if (!token) throw new HttpRejection(401, 'Authentication required.');
    const session = await sessionStore.findByToken(token);
    if (!session) throw new HttpRejection(401, 'Invalid or terminated session.');
    const now = new Date();
    if (sessionStore.isExpired(session, now)) {
      await sessionStore.invalidate(token);
      throw new HttpRejection(401, 'Session expired after 8 hours of inactivity.');
    }
    await sessionStore.touch(token, now);
    if (!(await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } }))) {
      throw new HttpRejection(404, 'Project not found.');
    }
    const role = await accessControl.roleOf(session.username, projectId);
    if (!role) throw new HttpRejection(403, 'You are not a member of this project.');
    if (!this.wss || socket.destroyed) throw new HttpRejection(503, 'Event channel unavailable.');

    const ws = await new Promise<WebSocket>((resolve) => this.wss!.handleUpgrade(req, socket, head, resolve));
    const client: Client = { ws, username: session.username, token, projectId, role, alive: true };
    this.clients.add(client);
    ws.on('pong', () => { client.alive = true; });
    ws.on('close', () => this.clients.delete(client));
    ws.on('error', () => ws.terminate());
    // Notification-only: any data frame from the client is a protocol violation.
    ws.on('message', () => this.close(client, 1003, 'This channel is notification-only.'));

    // A revoke or role change that raced with the handshake still applies.
    const current = await accessControl.roleOf(client.username, projectId);
    if (!current) { this.forceDisconnect(client, 'ACCESS_REVOKED', CloseCode.FORCE_DISCONNECT); return; }
    client.role = current;
    const headRev = (await prisma.project.findUnique({ where: { id: projectId }, select: { headRev: true } }))?.headRev ?? 0;
    send(ws, { type: 'HELLO', projectId, role: current, headRev });
  }

  // ------------------------------------------------------------- broadcasts

  /** A push or restore committed a new revision (clients may now Pull). */
  public revision(projectId: string, event: { rev: number; kind: string; by: string; ts: string; paths: string[] }): void {
    for (const client of this.clients) if (client.projectId === projectId) send(client.ws, { type: 'REVISION', projectId, ...event });
  }

  /**
   * FR-09.6: the Owner changed a collaborator's role. Every socket of that user
   * receives ROLE_UPDATED; a demotion (loss of write access) is additionally a
   * FORCE_DISCONNECT, so the client reconnects and re-reads its permissions.
   */
  public roleChanged(projectId: string, username: string, role: Role): void {
    for (const client of Array.from(this.clients)) {
      if (client.projectId !== projectId || client.username !== username) continue;
      const demoted = canWrite(client.role) && !canWrite(role);
      client.role = role;
      send(client.ws, { type: 'ROLE_UPDATED', projectId, role, ts: new Date().toISOString() });
      if (demoted) this.forceDisconnect(client, 'ROLE_DOWNGRADED', CloseCode.ROLE_DOWNGRADED);
    }
  }

  /** FR-09.6: access revoked; every socket of the user is closed now. Returns the count. */
  public accessRevoked(projectId: string, username: string): number {
    let closed = 0;
    for (const client of Array.from(this.clients)) {
      if (client.projectId === projectId && client.username === username) {
        this.forceDisconnect(client, 'ACCESS_REVOKED', CloseCode.FORCE_DISCONNECT);
        closed++;
      }
    }
    return closed;
  }

  public projectDeleted(projectId: string): void {
    for (const client of Array.from(this.clients)) {
      if (client.projectId === projectId) this.forceDisconnect(client, 'PROJECT_DELETED', CloseCode.GONE);
    }
  }

  /** Logout or session expiry: close every socket opened with that token. */
  public sessionInvalidated(token: string): void {
    for (const client of Array.from(this.clients)) {
      if (client.token === token) this.forceDisconnect(client, 'SESSION_INVALIDATED', CloseCode.SESSION_INVALIDATED);
    }
  }

  // --------------------------------------------------------------- helpers

  private forceDisconnect(client: Client, reason: ForceReason, code: number): void {
    send(client.ws, { type: 'FORCE_DISCONNECT', projectId: client.projectId, reason, ts: new Date().toISOString() });
    this.close(client, code, reason);
  }

  private close(client: Client, code: number, reason: string): void {
    this.clients.delete(client);
    if (client.ws.readyState === WebSocket.OPEN || client.ws.readyState === WebSocket.CONNECTING) client.ws.close(code, reason);
    // Do not depend on the peer completing the close handshake.
    setTimeout(() => { if (client.ws.readyState !== WebSocket.CLOSED) client.ws.terminate(); }, 1000).unref();
  }

  private sweep(): void {
    for (const client of Array.from(this.clients)) {
      if (!client.alive) { client.ws.terminate(); this.clients.delete(client); continue; }
      client.alive = false;
      try { client.ws.ping(); } catch { /* already closed */ }
    }
  }

  public connectedClients(projectId?: string): number {
    return Array.from(this.clients).filter((client) => !projectId || client.projectId === projectId).length;
  }

  /** Closes every socket and the WebSocket server (graceful shutdown, tests). */
  public async shutdown(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    for (const client of Array.from(this.clients)) client.ws.terminate();
    this.clients.clear();
    await new Promise<void>((resolve) => (this.wss ? this.wss.close(() => resolve()) : resolve()));
    this.wss = undefined;
  }
}

function send(ws: WebSocket, event: ProjectEvent): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event));
}

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  if (socket.destroyed) return;
  const reason = ({ 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 503: 'Service Unavailable' } as Record<number, string>)[status] ?? 'Error';
  const body = JSON.stringify({ error: message });
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
  socket.destroy();
}

export const projectEvents = new ProjectEventHub();
