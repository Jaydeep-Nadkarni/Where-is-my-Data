import { AppError } from '../utils/errors.js';

// Requests that carry a body must be application/json. Rejecting other types early also blocks
// simple cross-site form posts (text/plain, form-urlencoded), which is part of the CSRF defence.
export function requireJsonBody() {
  return (req, _res, next) => {
    const hasBody = Number(req.get('content-length') || 0) > 0 || req.get('transfer-encoding');
    if (hasBody && !req.is('application/json')) {
      return next(new AppError(415, 'unsupported_media_type', 'Content-Type must be application/json'));
    }
    next();
  };
}
