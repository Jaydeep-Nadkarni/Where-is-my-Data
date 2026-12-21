// Personal external breach check (decision D37).
// 1. Email: asks whether the signed-in user's OWN account email appears in known breaches. Have I Been Pwned
//    when HIBP_API_KEY is set (paid); otherwise XposedOrNot's free breach-analytics API (no key, D64).
//    Only the account email can be checked (no arbitrary lookups of other people), the user must send
//    consent: true on every call, the email is not stored, and results are third-party reports, not verified.
// 2. Password: k-anonymity range proxy. The browser hashes the password with SHA-1 and sends only the first
//    5 hex characters here; the password and full hash never reach this server.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant } from '../../db/context.js';
import { AppError, unavailable } from '../../utils/errors.js';

const HIBP = 'https://haveibeenpwned.com/api/v3';
const PWNED_PASSWORDS = 'https://api.pwnedpasswords.com';
const XON = 'https://api.xposedornot.com/v1';
export const PROVIDERS = { haveibeenpwned: 'Have I Been Pwned', xposedornot: 'XposedOrNot' };
const USER_AGENT = 'WhereIsMyData-privacy-dashboard';
const TIMEOUT_MS = 8000;

export function createBreachService({ pool, audit, apiKey, fetchImpl = fetch }) {
  const get = (url, headers) => fetchImpl(url, { headers: { 'user-agent': USER_AGENT, ...headers }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });

  const provider = apiKey ? 'haveibeenpwned' : 'xposedornot';

  // XposedOrNot breach-analytics. Not found comes back as 404 or as 200 with ExposedBreaches null.
  async function xposedOrNot(email) {
    let res;
    try { res = await get(`${XON}/breach-analytics?email=${encodeURIComponent(email)}`, { accept: 'application/json' }); } catch { throw unavailable('XposedOrNot could not be reached'); }
    if (res.status === 404) return [];
    if (res.status === 429) throw new AppError(429, 'rate_limited', 'XposedOrNot limit reached (25 checks an hour per address), try again later');
    if (res.status !== 200) throw unavailable(`XposedOrNot answered ${res.status}`);
    let body;
    try { body = await res.json(); } catch { throw unavailable('Unexpected response from XposedOrNot'); }
    const list = body?.ExposedBreaches?.breaches_details;
    if (list == null) return [];
    if (!Array.isArray(list)) throw unavailable('Unexpected response from XposedOrNot');
    return list.slice(0, 500).map((b) => ({
      name: String(b.breach ?? ''), title: String(b.breach ?? ''), domain: String(b.domain ?? ''),
      breach_date: b.xposed_date ? String(b.xposed_date) : null, added_date: b.added ? String(b.added) : null, pwn_count: Number(b.xposed_records) || null,
      data_classes: String(b.xposed_data ?? '').split(';').map((x) => x.trim()).filter(Boolean).slice(0, 50),
      is_verified: String(b.verified).toLowerCase() === 'yes' || b.verified === true, is_sensitive: String(b.searchable).toLowerCase() === 'no',
      password_risk: b.password_risk ? String(b.password_risk) : null, industry: b.industry ? String(b.industry) : null,
    }));
  }

  async function checkOwnEmail(ctx) {
    if (!apiKey) {
      const breaches = await xposedOrNot(ctx.user.email);
      await withTenant(pool, ctx.tenant.id, (c) => audit.append(c, {
        tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'breach_check.email',
        target: { type: 'user', id: ctx.user.id }, details: { source: 'xposedornot', breaches: breaches.length },
      }));
      return { source: 'xposedornot', source_name: PROVIDERS.xposedornot, status: 'reported_by_third_party', checked_at: new Date().toISOString(), breaches };
    }
    let res;
    try {
      res = await get(`${HIBP}/breachedaccount/${encodeURIComponent(ctx.user.email)}?truncateResponse=false`, { 'hibp-api-key': apiKey });
    } catch { throw unavailable('Have I Been Pwned could not be reached'); }
    let breaches;
    if (res.status === 404) breaches = [];
    else if (res.status === 200) {
      const body = await res.json();
      if (!Array.isArray(body)) throw unavailable('Unexpected response from Have I Been Pwned');
      breaches = body.slice(0, 500).map((b) => ({
        name: String(b.Name ?? ''), title: String(b.Title ?? b.Name ?? ''), domain: String(b.Domain ?? ''),
        breach_date: b.BreachDate ?? null, added_date: b.AddedDate ?? null, pwn_count: Number(b.PwnCount) || null,
        data_classes: Array.isArray(b.DataClasses) ? b.DataClasses.map(String).slice(0, 50) : [],
        is_verified: Boolean(b.IsVerified), is_sensitive: Boolean(b.IsSensitive),
      }));
    } else if (res.status === 429) throw new AppError(429, 'rate_limited', 'Have I Been Pwned rate limit reached, try again shortly');
    else if (res.status === 401 || res.status === 403) throw new AppError(503, 'hibp_key_rejected', 'Have I Been Pwned rejected the API key');
    else throw unavailable(`Have I Been Pwned answered ${res.status}`);

    // Audit the check (that it happened and how many breaches), never the email itself.
    await withTenant(pool, ctx.tenant.id, (c) => audit.append(c, {
      tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'breach_check.email',
      target: { type: 'user', id: ctx.user.id }, details: { source: 'haveibeenpwned', breaches: breaches.length },
    }));
    return { source: 'haveibeenpwned', source_name: PROVIDERS.haveibeenpwned, status: 'reported_by_third_party', checked_at: new Date().toISOString(), breaches };
  }

  async function passwordRange(prefix) {
    let res;
    try { res = await get(`${PWNED_PASSWORDS}/range/${prefix}`, { 'add-padding': 'true' }); } catch { throw unavailable('Pwned Passwords could not be reached'); }
    if (res.status !== 200) throw unavailable(`Pwned Passwords answered ${res.status}`);
    const text = await res.text();
    if (text.length > 2_000_000) throw unavailable('Unexpected response from Pwned Passwords');
    return text;
  }

  return { checkOwnEmail, passwordRange, emailEnabled: true, provider };
}

const EmailBody = z.object({ consent: z.literal(true) }).strict();
const PrefixParams = z.object({ tenantId: z.uuid(), prefix: z.string().regex(/^[0-9A-F]{5}$/) });

export function breachRoutes({ tenantsService, breach, rateLimiter }) {
  const r = Router();
  const scoped = [requireAuth(), tenantContext(tenantsService), requirePermission('tenant.read')];
  const perUser = (name, limit) => rateLimiter.middleware([{ name, key: (req) => req.auth?.user.id, limit, windowMs: 60_000 }]);
  r.get('/tenants/:tenantId/breach-check', ...scoped, (req, res) => res.json({ email_check_enabled: breach.emailEnabled, email_provider: breach.provider, email_provider_name: PROVIDERS[breach.provider], password_check_enabled: true }));
  r.post('/tenants/:tenantId/breach-check/email', ...scoped, perUser('hibp_email', 5), validate({ body: EmailBody }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await breach.checkOwnEmail(req.ctx));
  });
  r.get('/tenants/:tenantId/breach-check/password-range/:prefix', ...scoped, perUser('pwned_range', 30), validate({ params: PrefixParams }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.type('text/plain').send(await breach.passwordRange(req.valid.params.prefix));
  });
  return r;
}
