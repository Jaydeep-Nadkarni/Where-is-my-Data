// Live updates (Socket.IO). The server only says "topic X changed in your space"; the dashboard then
// re-reads that data through the normal, authorised REST API. No data travels over the socket.
import { EventEmitter } from 'node:events';
import { Server } from 'socket.io';
import { parseCookies } from '../../utils/tokens.js';
import { SESSION_COOKIE } from '../auth/auth.middleware.js';

export const LIVE_PATH = '/api/v1/live';

export function createLiveBus({ coalesceMs = 750 } = {}) {
  const e = new EventEmitter();
  e.setMaxListeners(0);
  const pending = new Map(); // `${tenant}|${topic}` → timer: bursts of ingest collapse into one message
  return {
    publish(tenantId, topic) {
      if (!tenantId || !topic) return;
      const k = `${tenantId}|${topic}`;
      if (pending.has(k)) return;
      pending.set(k, setTimeout(() => { pending.delete(k); e.emit('change', { tenantId, topic }); }, coalesceMs).unref());
    },
    subscribe(fn) { e.on('change', fn); return () => e.off('change', fn); },
  };
}

// Topic for a successful state-changing request, from its path. Unknown paths publish nothing.
export function topicFor(path) {
  if (path.startsWith('/api/v1/internal/events')) return 'events';
  if (path.startsWith('/api/v1/device/connections')) return 'websites';
  if (path.startsWith('/api/v1/device/network')) return 'network';
  if (path.startsWith('/api/v1/device/forms')) return 'websites';
  if (path.startsWith('/api/v1/device/fingerprints') || path.startsWith('/api/v1/device/cookies') || path.startsWith('/api/v1/device/consent')) return 'websites';
  if (path.startsWith('/api/v1/portal/')) return null; // the panel publishes its own changes (portal.service onChange)
  const m = /^\/api\/v1\/tenants\/[^/]+\/([a-z-]+)/.exec(path);
  return m ? m[1] : null;
}

// Express middleware: after a successful POST/PUT/PATCH/DELETE, tell that space's open dashboards what changed.
export function livePublisher(bus) {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.on('finish', () => {
        if (res.statusCode >= 400) return;
        const tenantId = req.ctx?.tenant?.id ?? req.service?.tenantId ?? req.device?.tenant_id;
        bus.publish(tenantId, topicFor(req.originalUrl.split('?')[0]));
      });
    }
    next();
  };
}

// Attaches Socket.IO to the HTTP server. Authenticated by the same HttpOnly session cookie as the API;
// the Origin header must be an allowed dashboard origin (blocks cross-site WebSocket hijacking).
export function attachLive(httpServer, { bus, authService, tenantsService, corsOrigins, recheckMs = 60_000 }) {
  const io = new Server(httpServer, {
    path: LIVE_PATH, serveClient: false, cors: { origin: corsOrigins, credentials: true },
    allowRequest: (req, cb) => cb(null, corsOrigins.includes(req.headers.origin)),
  });
  io.use(async (socket, next) => {
    try {
      const token = parseCookies(socket.handshake.headers.cookie)[SESSION_COOKIE];
      const auth = token ? await authService.resolveSession(token) : null;
      if (!auth) return next(new Error('unauthorized'));
      const [space] = await tenantsService.listForUser(auth.user.id);
      if (!space) return next(new Error('unauthorized'));
      socket.data = { token, tenantId: space.id };
      next();
    } catch { next(new Error('unauthorized')); }
  });
  io.on('connection', (socket) => {
    socket.join(socket.data.tenantId);
    socket.emit('ready', { at: new Date().toISOString() });
    // Signed-out or expired sessions lose the socket within recheckMs.
    const timer = setInterval(async () => {
      try { if (!(await authService.resolveSession(socket.data.token))) socket.disconnect(true); } catch { socket.disconnect(true); }
    }, recheckMs);
    timer.unref();
    socket.on('disconnect', () => clearInterval(timer));
  });
  const unsubscribe = bus.subscribe(({ tenantId, topic }) => io.to(tenantId).emit('change', { topic, at: new Date().toISOString() }));
  return { io, close: () => { unsubscribe(); io.close(); } };
}
