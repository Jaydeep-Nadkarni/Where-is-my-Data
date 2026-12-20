// Validated, frozen configuration. Fails fast on missing or malformed values.
// Never log the returned object: it contains credentials.
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { REPO_ROOT } from './env.js';

const url = (protocols) => z.string().refine((v) => {
  try { return protocols.includes(new URL(v).protocol); } catch { return false; }
}, `must be a URL with protocol ${protocols.join(' or ')}`);

const Schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  BACKEND_HOST: z.string().default('127.0.0.1'),
  BACKEND_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z.string().default('').transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)),
  DATABASE_URL: url(['postgres:', 'postgresql:']),
  REDIS_URL: url(['redis:', 'rediss:']),
  AUDIT_SIGNING_KEY_PATH: z.string().min(1).default('./keys/audit_ed25519.pem'),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  // Root of the integrated seed app's storage (shop.db, logs/, data/). Unset: discovery answers 503.
  SEED_APP_DIR: z.string().min(1).optional(),
  // Have I Been Pwned API key for the personal email breach check (D37). Empty: the check is disabled.
  // Internal ML engine (Phase 8). Both must be set for policy analysis and anomaly ranking.
  ML_ENGINE_URL: url(['http:', 'https:']).optional(),
  ML_ENGINE_TOKEN: z.string().optional().transform((v) => (v && v.trim()) || null),
  HIBP_API_KEY: z.string().optional().transform((v) => (v && v.trim()) || null),
  LLM_PROVIDER: z.string().optional().transform((v) => (v && v.trim().toLowerCase()) || 'groq'),
  LLM_MODEL: z.string().optional().transform((v) => (v && v.trim()) || null),
  LLM_API_KEY: z.string().optional().transform((v) => (v && v.trim()) || null),
});

export function loadConfig(env = process.env) {
  const parsed = Schema.safeParse(env);
  if (!parsed.success) {
    // Report variable names and reasons only, never values.
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const c = parsed.data;
  if (c.NODE_ENV === 'production' && /change_me/.test(c.DATABASE_URL + c.REDIS_URL)) {
    throw new Error('Invalid configuration: placeholder credentials are not allowed in production');
  }
  return Object.freeze({
    env: c.NODE_ENV,
    logLevel: c.LOG_LEVEL,
    http: Object.freeze({ host: c.BACKEND_HOST, port: c.BACKEND_PORT, corsOrigins: Object.freeze(c.CORS_ORIGINS) }),
    databaseUrl: c.DATABASE_URL,
    redisUrl: c.REDIS_URL,
    auditSigningKeyPath: c.AUDIT_SIGNING_KEY_PATH,
    // Secure cookies by default outside development/test; can be forced either way.
    cookieSecure: c.COOKIE_SECURE ? c.COOKIE_SECURE === 'true' : c.NODE_ENV === 'production',
    // Relative paths are taken from the repository root (where .env lives), not the process cwd.
    hibpApiKey: c.HIBP_API_KEY,
    llm: Object.freeze({ provider: c.LLM_PROVIDER, model: c.LLM_MODEL, apiKey: c.LLM_PROVIDER === 'groq' ? c.LLM_API_KEY : null }),
    mlEngineUrl: c.ML_ENGINE_URL ?? null,
    mlEngineToken: c.ML_ENGINE_TOKEN,
    seedAppDir: c.SEED_APP_DIR ? (isAbsolute(c.SEED_APP_DIR) ? c.SEED_APP_DIR : resolve(REPO_ROOT, c.SEED_APP_DIR)) : null,
  });
}
