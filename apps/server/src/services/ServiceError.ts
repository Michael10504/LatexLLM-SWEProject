import type { Response } from 'express';
import { logger } from '../config/logger';

/** An expected, user-facing failure carrying its HTTP status. */
export class ServiceError extends Error {
  constructor(public readonly status: number, message: string, public readonly code?: string) { super(message); }
}

/** Sends a ServiceError as JSON; anything else becomes a generic 500 (no internals leaked). */
export function sendError(res: Response, error: unknown, fallback: string): void {
  if (error instanceof ServiceError) {
    res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    return;
  }
  logger.error({ event: 'REQUEST_FAILED', err: error instanceof Error ? error.message : String(error) });
  res.status(500).json({ error: fallback });
}
