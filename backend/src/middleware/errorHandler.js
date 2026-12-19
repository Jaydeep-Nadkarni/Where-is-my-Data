import { AppError, notFound } from '../utils/errors.js';

export function notFoundHandler() {
  return (_req, _res, next) => next(notFound('Route not found'));
}

// Converts any error into the standard error shape. Unexpected errors are logged in full but
// reported to the client as a generic 500 so that internals (SQL, stack traces) never leak.
export function errorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, _next) => {
    let status = 500;
    let body = { code: 'internal_error', message: 'Internal server error' };

    if (err instanceof AppError) {
      status = err.status;
      body = { code: err.code, message: err.message, ...(err.details !== undefined && { details: err.details }) };
    } else if (err?.type === 'entity.parse.failed') {
      status = 400; body = { code: 'bad_json', message: 'Malformed JSON body' };
    } else if (err?.type === 'entity.too.large') {
      status = 413; body = { code: 'payload_too_large', message: 'Request body too large' };
    } else if (err?.type === 'encoding.unsupported' || err?.status === 415) {
      status = 415; body = { code: 'unsupported_media_type', message: 'Unsupported content encoding' };
    }

    if (status >= 500) logger.error({ err, request_id: req.id, method: req.method, path: req.path }, 'request failed');
    res.status(status).json({ error: { ...body, request_id: req.id } });
  };
}
