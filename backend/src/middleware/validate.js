import { validationError } from '../utils/errors.js';

// validate({ body, query, params }) with zod schemas. Parsed values replace the originals on req.valid
// (Express 5 makes req.query read-only), so handlers only ever see validated input.
export function validate(schemas) {
  return (req, _res, next) => {
    const valid = {};
    const issues = [];
    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const r = schemas[part].safeParse(req[part] ?? {});
      if (r.success) valid[part] = r.data;
      else issues.push(...r.error.issues.map((i) => ({ in: part, path: i.path.join('.'), message: i.message })));
    }
    if (issues.length) return next(validationError(issues));
    req.valid = valid;
    next();
  };
}
