// Application error type. Handlers throw these; the error middleware turns them into the standard shape
// { error: { code, message, request_id, details? } } defined in @wimd/schemas ApiError.
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message = 'Bad request', details) => new AppError(400, 'bad_request', message, details);
export const validationError = (details) => new AppError(422, 'validation_failed', 'Request validation failed', details);
export const unauthorized = (message = 'Authentication required') => new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'Forbidden') => new AppError(403, 'forbidden', message);
export const notFound = (message = 'Not found') => new AppError(404, 'not_found', message);
export const conflict = (message = 'Conflict', details) => new AppError(409, 'conflict', message, details);
export const unavailable = (message = 'Service unavailable', details) => new AppError(503, 'unavailable', message, details);
