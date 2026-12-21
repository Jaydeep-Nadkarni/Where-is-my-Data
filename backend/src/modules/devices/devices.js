// Device enrolment, revocation and website telemetry ingest for the browser extension (and later the desktop app).
// Enrolment: a signed-in user creates a one-time code (10 minutes) in the dashboard and pastes it into the
// extension, which exchanges it for a device token. Only SHA-256 digests of codes and tokens are stored.
// Telemetry carries hostnames and counts only (evidence level 1); the server recomputes site, party and tracker
// classification itself rather than trusting the client.
import { createRequire } from 'node:module';
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant, withSystem, useTenant } from '../../db/context.js';
import { newToken, tokenHash } from '../../utils/tokens.js';
import { AppError, notFound, unauthorized } from '../../utils/errors.js';
import { normaliseHost, registrableDomain } from '@wimd/shared/domains';
import { classifyHost, REGISTRY_VERSION } from '@wimd/shared/trackers';
import { DATA_KINDS } from '@wimd/shared/safety';

export const DEVICE_TOKEN_PREFIX = 'wimd_dt_';
export const ENROLMENT_CODE_PREFIX = 'wimd_ec_';
const CODE_TTL_MS = 10 * 60 * 1000;
const COLS = 'id, kind, name, enrolled_at, last_seen_at, revoked_at';

// Offline GeoIP (GeoLite2 country data bundled in geoip-country; D62). Approximate: IP ranges move and CDNs
// answer from many places. Only the country code is stored.
const geoip = createRequire(import.meta.url)('geoip-country');
const countryOf = (ip) => { try { return geoip.lookup(ip)?.country ?? null; } catch { return null; } };

export function createDevicesService({ pool, audit }) {
  async function createEnrolmentCode(ctx, kind) {
    const code = newToken(ENROLMENT_CODE_PREFIX).slice(0, ENROLMENT_CODE_PREFIX.length + 22);
    const expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await withTenant(pool, ctx.tenant.id, async (c) => {
      await c.query("DELETE FROM device_enrolment_codes WHERE tenant_id = $1 AND (expires_at < now() OR used_at IS NOT NULL)", [ctx.tenant.id]);
      await c.query('INSERT INTO device_enrolment_codes (code_hash, tenant_id, user_id, kind, expires_at) VALUES ($1,$2,$3,$4,$5)',
        [tokenHash(code).toString('hex'), ctx.tenant.id, ctx.user.id, kind, expiresAt]);
      await audit.append(c, { tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'device.enrolment_code_created', target: { type: 'tenant', id: ctx.tenant.id }, details: { kind } });
    });
    return { code, kind, expires_at: expiresAt.toISOString() };
  }

  // Redeems a code once. The UPDATE ... WHERE used_at IS NULL makes concurrent redemption of one code impossible.
  async function enrol({ code, name, kind }) {
    if (typeof code !== 'string' || !code.startsWith(ENROLMENT_CODE_PREFIX)) throw unauthorized('Invalid or expired enrolment code');
    const token = newToken(DEVICE_TOKEN_PREFIX);
    const device = await withSystem(pool, async (c) => {
      const { rows } = await c.query(
        `UPDATE device_enrolment_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now() AND kind = $2
         RETURNING tenant_id, user_id`, [tokenHash(code).toString('hex'), kind]);
      if (!rows[0]) throw unauthorized('Invalid or expired enrolment code');
      const { tenant_id: tenantId, user_id: userId } = rows[0];
      await useTenant(c, tenantId); // the device row and its audit event belong to the tenant's chain
      const d = (await c.query(`INSERT INTO devices (tenant_id, user_id, kind, name, token_hash) VALUES ($1,$2,$3,$4,$5) RETURNING ${COLS}, tenant_id`,
        [tenantId, userId, kind, name, tokenHash(token).toString('hex')])).rows[0];
      await audit.append(c, { tenantId, actor: { type: 'user', id: userId }, action: 'device.enrolled', target: { type: 'device', id: d.id }, details: { kind, name } });
      return d;
    });
    return { device_token: token, device: { id: device.id, kind: device.kind, name: device.name, tenant_id: device.tenant_id }, registry_version: REGISTRY_VERSION };
  }

  // Bearer device token → device. Revoked devices are rejected immediately on their next request.
  async function authenticate(token) {
    if (typeof token !== 'string' || !token.startsWith(DEVICE_TOKEN_PREFIX) || token.length > 100) return null;
    const d = await withSystem(pool, async (c) => (await c.query(
      'SELECT id, tenant_id, user_id, kind, name FROM devices WHERE token_hash = $1 AND revoked_at IS NULL', [tokenHash(token).toString('hex')])).rows[0]);
    if (!d) return null;
    await withTenant(pool, d.tenant_id, (c) => c.query("UPDATE devices SET last_seen_at = now() WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '30 seconds')", [d.id]));
    return d;
  }

  const list = (ctx) => withTenant(pool, ctx.tenant.id, async (c) => (await c.query(
    `SELECT ${COLS}, ((SELECT COALESCE(sum(count),0) FROM website_connections w WHERE w.device_id = d.id) + (SELECT COALESCE(sum(connections),0) FROM device_net_connections n WHERE n.device_id = d.id))::int AS connections
     FROM devices d WHERE tenant_id = $1 ORDER BY enrolled_at DESC`, [ctx.tenant.id])).rows);

  async function revoke(ctx, id) {
    await withTenant(pool, ctx.tenant.id, async (c) => {
      const { rowCount } = await c.query('UPDATE devices SET revoked_at = now() WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL', [id, ctx.tenant.id]);
      if (!rowCount) throw notFound('Active device not found');
      await audit.append(c, { tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'device.revoked', target: { type: 'device', id } });
    });
  }

  // Upserts aggregated connection rows. Rows whose hosts do not parse are dropped and counted, never stored.
  async function ingestConnections(device, rows) {
    let accepted = 0; let rejected = 0;
    await withTenant(pool, device.tenant_id, async (c) => {
      for (const r of rows) {
        const pageHost = normaliseHost(r.page_host); const reqHost = normaliseHost(r.request_host);
        const pageSite = registrableDomain(pageHost); const reqSite = registrableDomain(reqHost);
        if (!pageSite || !reqSite) { rejected += 1; continue; }
        const t = classifyHost(reqHost);
        await c.query(
          `INSERT INTO website_connections (tenant_id, device_id, day, page_site, request_host, request_site, request_type, third_party,
             tracker_category, tracker_entity, count, first_seen, last_seen, insecure)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
           ON CONFLICT (device_id, day, page_site, request_host, request_type) DO UPDATE SET
             count = website_connections.count + EXCLUDED.count,
             first_seen = LEAST(website_connections.first_seen, EXCLUDED.first_seen),
             last_seen = GREATEST(website_connections.last_seen, EXCLUDED.last_seen),
             tracker_category = EXCLUDED.tracker_category, tracker_entity = EXCLUDED.tracker_entity,
             insecure = website_connections.insecure OR EXCLUDED.insecure`,
          [device.tenant_id, device.id, r.day, pageSite, reqHost, reqSite, r.request_type, pageSite !== reqSite,
            t?.category ?? null, t?.entity ?? null, r.count, r.first_seen, r.last_seen, r.insecure === true]);
        accepted += 1;
      }
    });
    return { accepted, rejected, registry_version: REGISTRY_VERSION };
  }

  // Desktop agent rows. Hosts come from reverse DNS (best effort); classification is recomputed here.
  async function ingestNetwork(device, rows) {
    let accepted = 0; let rejected = 0;
    await withTenant(pool, device.tenant_id, async (c) => {
      for (const r of rows) {
        const host = r.remote_host ? normaliseHost(r.remote_host) : null;
        if (r.remote_host && !host) { rejected += 1; continue; }
        const site = host ? registrableDomain(host) : null;
        const t = host ? classifyHost(host) : null;
        const country = r.scope === 'public' ? countryOf(r.remote_ip) : null;
        await c.query(
          `INSERT INTO device_net_connections (tenant_id, device_id, day, process, remote_ip, remote_port, protocol, remote_host, remote_site, scope,
             tracker_category, tracker_entity, connections, first_seen, last_seen, country, idle_connections)
           VALUES ($1,$2,$3,$4,$5,$6,'tcp',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
           ON CONFLICT (device_id, day, process, remote_ip, remote_port) DO UPDATE SET
             connections = device_net_connections.connections + EXCLUDED.connections,
             idle_connections = device_net_connections.idle_connections + EXCLUDED.idle_connections,
             country = COALESCE(device_net_connections.country, EXCLUDED.country),
             first_seen = LEAST(device_net_connections.first_seen, EXCLUDED.first_seen),
             last_seen = GREATEST(device_net_connections.last_seen, EXCLUDED.last_seen),
             remote_host = COALESCE(device_net_connections.remote_host, EXCLUDED.remote_host),
             remote_site = COALESCE(device_net_connections.remote_site, EXCLUDED.remote_site)`,
          [device.tenant_id, device.id, r.day, r.process, r.remote_ip, r.remote_port, host, site, r.scope, t?.category ?? null, t?.entity ?? null, r.connections, r.first_seen, r.last_seen, country, r.idle_connections ?? 0]);
        accepted += 1;
      }
    });
    return { accepted, rejected };
  }

  // Form check rows from the extension: kinds of personal data submitted, never values.
  async function ingestForms(device, rows) {
    let accepted = 0; let rejected = 0;
    await withTenant(pool, device.tenant_id, async (c) => {
      for (const r of rows) {
        const pageSite = registrableDomain(normaliseHost(r.page_host));
        const actionHost = normaliseHost(r.action_host); const actionSite = registrableDomain(actionHost);
        if (!pageSite || !actionSite) { rejected += 1; continue; }
        const kinds = [...new Set(r.kinds)].sort();
        const trackers = [...new Set(r.trackers_present.map((h) => registrableDomain(normaliseHost(h))).filter(Boolean))].sort();
        await c.query(
          `INSERT INTO form_submissions (tenant_id, device_id, day, page_site, action_host, action_site, kinds, secure, trackers_present, count, first_seen, last_seen)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (device_id, day, page_site, action_host, kinds) DO UPDATE SET
             count = form_submissions.count + EXCLUDED.count, secure = form_submissions.secure AND EXCLUDED.secure,
             trackers_present = ARRAY(SELECT DISTINCT unnest(form_submissions.trackers_present || EXCLUDED.trackers_present) ORDER BY 1),
             first_seen = LEAST(form_submissions.first_seen, EXCLUDED.first_seen), last_seen = GREATEST(form_submissions.last_seen, EXCLUDED.last_seen)`,
          [device.tenant_id, device.id, r.day, pageSite, actionHost, actionSite, kinds, r.secure, trackers, r.count, r.first_seen, r.last_seen]);
        accepted += 1;
      }
    });
    return { accepted, rejected };
  }

  // D61: fingerprinting API use (technique + calling script's site). Inferred signal, evidence level 2.
  async function ingestFingerprints(device, rows) {
    let accepted = 0; let rejected = 0;
    await withTenant(pool, device.tenant_id, async (c) => {
      for (const r of rows) {
        const pageSite = registrableDomain(normaliseHost(r.page_host));
        const scriptSite = r.script_host ? registrableDomain(normaliseHost(r.script_host)) ?? '' : '';
        if (!pageSite) { rejected += 1; continue; }
        await c.query(
          `INSERT INTO fingerprint_observations (tenant_id, device_id, day, page_site, technique, script_site, count, first_seen, last_seen)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (device_id, day, page_site, technique, script_site) DO UPDATE SET count = fingerprint_observations.count + EXCLUDED.count,
             first_seen = LEAST(fingerprint_observations.first_seen, EXCLUDED.first_seen), last_seen = GREATEST(fingerprint_observations.last_seen, EXCLUDED.last_seen)`,
          [device.tenant_id, device.id, r.day, pageSite, r.technique, scriptSite, r.count, r.first_seen, r.last_seen]);
        accepted += 1;
      }
    });
    return { accepted, rejected };
  }

  // D62: third-party cookie names (never values) and the consent-banner check.
  async function ingestCookies(device, rows) {
    let accepted = 0; let rejected = 0;
    await withTenant(pool, device.tenant_id, async (c) => {
      for (const r of rows) {
        const pageSite = registrableDomain(normaliseHost(r.page_host)); const cookieSite = registrableDomain(normaliseHost(r.cookie_domain));
        if (!pageSite || !cookieSite) { rejected += 1; continue; }
        const t = classifyHost(normaliseHost(r.cookie_domain));
        await c.query(
          `INSERT INTO cookie_observations (tenant_id, device_id, day, page_site, cookie_site, name, days, secure, http_only, same_site, tracker_entity)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (device_id, day, page_site, cookie_site, name) DO UPDATE SET days = EXCLUDED.days, last_seen = now()`,
          [device.tenant_id, device.id, r.day, pageSite, cookieSite, r.name, r.days, r.secure, r.http_only, r.same_site, t?.entity ?? null]);
        accepted += 1;
      }
    });
    return { accepted, rejected };
  }
  async function ingestConsent(device, rows) {
    let accepted = 0; let rejected = 0;
    await withTenant(pool, device.tenant_id, async (c) => {
      for (const r of rows) {
        const pageSite = registrableDomain(normaliseHost(r.page_host));
        if (!pageSite || r.visits_with_trackers_before > r.visits) { rejected += 1; continue; }
        const trackers = [...new Set(r.trackers_before.map((h) => registrableDomain(normaliseHost(h))).filter(Boolean))].sort();
        await c.query(
          `INSERT INTO consent_observations (tenant_id, device_id, day, page_site, banner, visits, visits_with_trackers_before, trackers_before, first_seen, last_seen)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (device_id, day, page_site, banner) DO UPDATE SET visits = consent_observations.visits + EXCLUDED.visits,
             visits_with_trackers_before = consent_observations.visits_with_trackers_before + EXCLUDED.visits_with_trackers_before,
             trackers_before = ARRAY(SELECT DISTINCT unnest(consent_observations.trackers_before || EXCLUDED.trackers_before) ORDER BY 1),
             last_seen = GREATEST(consent_observations.last_seen, EXCLUDED.last_seen)`,
          [device.tenant_id, device.id, r.day, pageSite, r.banner, r.visits, r.visits_with_trackers_before, trackers, r.first_seen, r.last_seen]);
        accepted += 1;
      }
    });
    return { accepted, rejected };
  }

  return { createEnrolmentCode, enrol, authenticate, list, revoke, ingestConnections, ingestNetwork, ingestForms, ingestFingerprints, ingestCookies, ingestConsent };
}

export function requireDeviceToken(devices) {
  return async (req, _res, next) => {
    try {
      const m = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '');
      const d = m ? await devices.authenticate(m[1]) : null;
      if (!d) return next(unauthorized('Valid device token required'));
      req.device = d;
      next();
    } catch (err) { next(err); }
  };
}

const Kind = z.enum(['extension', 'desktop']);
const Host = z.string().min(1).max(253);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Ts = z.iso.datetime({ offset: true });
const Connection = z.object({
  day: Day, page_host: Host, request_host: Host,
  request_type: z.enum(['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport', 'webbundle', 'other']),
  count: z.number().int().min(1).max(100000), first_seen: Ts, last_seen: Ts, insecure: z.boolean().optional(),
}).strict();
const FormRow = z.object({
  day: Day, page_host: Host, action_host: Host, kinds: z.array(z.enum(DATA_KINDS)).min(1).max(9),
  secure: z.boolean(), trackers_present: z.array(Host).max(30), count: z.number().int().min(1).max(10000), first_seen: Ts, last_seen: Ts,
}).strict();
const FpRow = z.object({
  day: Day, page_host: Host, technique: z.enum(['canvas', 'webgl', 'audio', 'fonts']), script_host: Host.nullable(),
  count: z.number().int().min(1).max(100000), first_seen: Ts, last_seen: Ts,
}).strict();
const CookieRow = z.object({
  day: Day, page_host: Host, cookie_domain: Host, name: z.string().min(1).max(100).regex(/^[\x21-\x7e]+$/),
  days: z.number().int().min(0).max(36500).nullable(), secure: z.boolean(), http_only: z.boolean(), same_site: z.enum(['no_restriction', 'lax', 'strict', 'unspecified']),
}).strict();
const CookieBody = z.object({ cookies: z.array(CookieRow).min(1).max(200) }).strict();
const ConsentRow = z.object({
  day: Day, page_host: Host, banner: z.boolean(), interacted: z.boolean(), trackers_before: z.array(Host).max(30),
  visits: z.number().int().min(1).max(100000), visits_with_trackers_before: z.number().int().min(0).max(100000), first_seen: Ts, last_seen: Ts,
}).strict();
const ConsentBody = z.object({ consent: z.array(ConsentRow).min(1).max(200) }).strict();
const FpBody = z.object({ fingerprints: z.array(FpRow).min(1).max(200) }).strict();
const FormsBody = z.object({ forms: z.array(FormRow).min(1).max(200) }).strict();
const TelemetryBody = z.object({ connections: z.array(Connection).min(1).max(500) }).strict();
const EnrolBody = z.object({ code: z.string().min(10).max(60), name: z.string().trim().min(1).max(100), kind: Kind }).strict();
const NetRow = z.object({
  day: Day, process: z.string().min(1).max(260).regex(/^[^\\/:*?"<>|\u0000-\u001f]+$/),
  remote_ip: z.union([z.ipv4(), z.ipv6()]), remote_port: z.number().int().min(1).max(65535), protocol: z.literal('tcp'),
  remote_host: Host.nullable(), scope: z.enum(['public', 'private']),
  connections: z.number().int().min(1).max(100000), first_seen: Ts, last_seen: Ts,
  idle_connections: z.number().int().min(0).max(100000).optional(),
}).strict();
const NetBody = z.object({ connections: z.array(NetRow).min(1).max(500) }).strict();
const CodeBody = z.object({ kind: Kind }).strict();
const IdParams = z.object({ tenantId: z.uuid(), deviceId: z.uuid() });

export function devicesRoutes({ devices, tenantsService, rateLimiter }) {
  const r = Router();
  const read = [requireAuth(), tenantContext(tenantsService), requirePermission('devices.read')];
  const manage = [requireAuth(), tenantContext(tenantsService), requirePermission('devices.manage')];
  r.get('/tenants/:tenantId/devices', ...read, async (req, res) => res.json({ devices: await devices.list(req.ctx) }));
  r.post('/tenants/:tenantId/devices/enrolment-codes', ...manage, validate({ body: CodeBody }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await devices.createEnrolmentCode(req.ctx, req.valid.body.kind));
  });
  r.delete('/tenants/:tenantId/devices/:deviceId', ...manage, validate({ params: IdParams }), async (req, res) => {
    await devices.revoke(req.ctx, req.valid.params.deviceId);
    res.status(204).end();
  });

  // Called by the extension. Rate-limited per IP to slow code guessing (codes carry 128 bits anyway).
  r.post('/devices/enrol', rateLimiter.middleware([{ name: 'enrol', key: (req) => req.ip, limit: 20, windowMs: 60_000 }]), validate({ body: EnrolBody }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await devices.enrol(req.valid.body));
  });
  r.get('/device/me', requireDeviceToken(devices), (req, res) => res.json({ device: { id: req.device.id, kind: req.device.kind, name: req.device.name } }));
  r.post('/device/connections', requireDeviceToken(devices), validate({ body: TelemetryBody }), async (req, res) => {
    if (req.device.kind !== 'extension') throw new AppError(409, 'wrong_device_kind', 'Website connections come from the browser extension');
    res.status(202).json(await devices.ingestConnections(req.device, req.valid.body.connections));
  });
  r.post('/device/forms', requireDeviceToken(devices), validate({ body: FormsBody }), async (req, res) => {
    if (req.device.kind !== 'extension') throw new AppError(409, 'wrong_device_kind', 'Form records come from the browser extension');
    res.status(202).json(await devices.ingestForms(req.device, req.valid.body.forms));
  });
  r.post('/device/fingerprints', requireDeviceToken(devices), validate({ body: FpBody }), async (req, res) => {
    if (req.device.kind !== 'extension') throw new AppError(409, 'wrong_device_kind', 'Fingerprinting signals come from the browser extension');
    res.status(202).json(await devices.ingestFingerprints(req.device, req.valid.body.fingerprints));
  });
  r.post('/device/cookies', requireDeviceToken(devices), validate({ body: CookieBody }), async (req, res) => {
    if (req.device.kind !== 'extension') throw new AppError(409, 'wrong_device_kind', 'Cookie records come from the browser extension');
    res.status(202).json(await devices.ingestCookies(req.device, req.valid.body.cookies));
  });
  r.post('/device/consent', requireDeviceToken(devices), validate({ body: ConsentBody }), async (req, res) => {
    if (req.device.kind !== 'extension') throw new AppError(409, 'wrong_device_kind', 'Consent records come from the browser extension');
    res.status(202).json(await devices.ingestConsent(req.device, req.valid.body.consent));
  });
  r.post('/device/network', requireDeviceToken(devices), validate({ body: NetBody }), async (req, res) => {
    if (req.device.kind !== 'desktop') throw new AppError(409, 'wrong_device_kind', 'Network connections come from the desktop agent');
    res.status(202).json(await devices.ingestNetwork(req.device, req.valid.body.connections));
  });
  return r;
}
