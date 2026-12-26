import type { ApiFailure } from '@kasuwa/shared-types';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError, notFound } from '../utils/errors.js';

export const notFoundHandler: RequestHandler = () => {
  throw notFound('Endpoint');
};

function toAppError(err: unknown): AppError | null {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return new AppError(400, 'VALIDATION_ERROR', 'Please check the highlighted fields', details);
  }
  // body-parser errors carry a `type`.
  const type = (err as { type?: unknown } | null)?.type;
  if (type === 'entity.parse.failed') {
    return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
  if (type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  }
  return null;
}

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const known = toAppError(err);
  // Internal details go to the log only. Clients receive the request ID to quote to support.
  if (!known) req.log.error({ err }, 'Unhandled error');
  const error = known ?? new AppError(500, 'INTERNAL_ERROR', 'Something went wrong on our side');
  const body: ApiFailure = {
    success: false,
    message: error.message,
    error: {
      code: error.code,
      details: error.details,
      requestId: typeof req.id === 'string' ? req.id : '',
    },
  };
  res.status(error.status).json(body);
};
