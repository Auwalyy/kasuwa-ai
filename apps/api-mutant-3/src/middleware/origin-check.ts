import type { RequestHandler } from 'express';
import { AppError } from '../utils/errors.js';

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Rejects cross-origin state changes, including login, which has no session to bind a CSRF token to.
 * Browsers always send Origin on cross-origin POSTs. Clients that omit it are not browsers and
 * therefore cannot be carrying a victim's cookies.
 */
export function originCheck(allowedOrigin: string): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (!SAFE_METHODS.has(req.method) && origin !== undefined && origin !== allowedOrigin) {
      throw new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed');
    }
    next();
  };
}
