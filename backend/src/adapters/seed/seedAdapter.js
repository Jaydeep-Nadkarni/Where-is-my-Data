// Discovery and deletion adapter for the CodeBharat seed app's real storage (SQLite, JSON, logs, cache, backup).
// - discover() is read-only and returns locators and counts, never personal values.
// - eraseAsset() works on the current state of one asset, so it is idempotent and safe to retry.
// - Files are rewritten atomically (temp file + rename) and only if they did not change since they were read.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, statSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalisePhone, normaliseEmail, strongMatchInText, redactText, refPattern } from './identity.js';
import { canonicalJson } from '../../modules/audit/chain.js';
import { detect } from './scanners.js';

const USER_PII = ['name', 'email', 'phone', 'dob', 'city', 'pincode', 'address'];
const sha = (s) => createHash('sha256').update(s).digest('hex');
export const pseudonymFor = (requestId, ref) => `erased_${sha(`${requestId}:${ref}`).slice(0, 12)}`;

export class ConcurrentModificationError extends Error {
  constructor(message) { super(message); this.name = 'ConcurrentModificationError'; }
}

// beforeReplace: test-only hook, called after the new content is written to a temp file and before the swap.
export function createSeedAdapter({ rootDir, beforeReplace }) {
  const root = resolve(rootDir);
  const file = (rel) => {
    const p = resolve(root, rel);
    const r = relative(root, p);
    if (r.startsWith('..') || isAbsolute(r)) throw new Error('path escapes seed root');
    return p;
  };

  function db(readOnly = true) {
    const d = new DatabaseSync(file('shop.db'), { readOnly });
    d.exec('PRAGMA busy_timeout = 5000');
    return d;
  }
  const withDb = (readOnly, fn) => { const d = db(readOnly); try { return fn(d); } finally { d.close(); } };

  // ── identity ──
  function resolveIdentity(ref) {
    const u = withDb(true, (d) => d.prepare('SELECT * FROM users WHERE id = ?').get(ref));
    if (!u) return null;
    return {
      subject_ref: u.id,
      email: normaliseEmail(u.email),
      phone_e164: normalisePhone(u.phone),
      name: u.name ?? null,
      address: u.address ?? null,
    };
  }

  // User panel sign-in: the ids of users whose stored email equals this one (normalised). Callers must refuse
  // anything but exactly one match, so a shared or reused email never opens someone else's records.
  function refsByEmail(email) {
    const want = normaliseEmail(email);
    if (!want) return [];
    return withDb(true, (d) => d.prepare('SELECT id, email FROM users WHERE email IS NOT NULL').all()).filter((u) => normaliseEmail(u.email) === want).map((u) => u.id);
  }

  // People in the shop's customer table, for picking one to trace. Erased people (all personal columns NULL) are flagged.
  function people({ q = '', offset = 0, limit = 50 } = {}) {
    const like = `%${q.trim().toLowerCase()}%`;
    return withDb(true, (d) => {
      const where = "WHERE lower(id) LIKE ? OR lower(coalesce(name,'')) LIKE ? OR lower(coalesce(city,'')) LIKE ?";
      const total = Number(d.prepare(`SELECT count(*) AS n FROM users ${where}`).get(like, like, like).n);
      const rows = d.prepare(`SELECT id, name, city, email IS NULL AND phone IS NULL AND name IS NULL AS erased,
        (SELECT count(*) FROM orders o WHERE o.user_id = users.id) AS orders FROM users ${where} ORDER BY id LIMIT ? OFFSET ?`)
        .all(like, like, like, limit, offset).map((r) => ({ id: r.id, name: r.name, city: r.city, erased: !!r.erased, orders: Number(r.orders) }));
      return { total, rows };
    });
  }

  // The person's own records, for showing to that person in the user panel.
  function ownRecords(ref) {
    return withDb(true, (d) => ({
      profile: (() => { const u = d.prepare('SELECT id, name, email, phone, dob, city, pincode, address, created_at FROM users WHERE id = ?').get(ref); return u ? { ...u } : null; })(),
      orders: d.prepare('SELECT id, item, amount, status, ship_address, ship_phone, created_at FROM orders WHERE user_id = ? ORDER BY created_at DESC').all(ref).map((r) => ({ ...r })),
      tickets: d.prepare('SELECT id, subject, message, created_at FROM tickets WHERE user_id = ? ORDER BY created_at DESC').all(ref).map((r) => ({ ...r })),
    }));
  }

  // ── per-asset discovery (pure reads) ──
  const finders = {
    'sqlite.users': (id) => withDb(true, (d) => {
      const row = d.prepare('SELECT * FROM users WHERE id = ?').get(id.subject_ref);
      return { strong: row && USER_PII.some((c) => row[c] !== null) ? [{ table: 'users', id: row.id, matched_by: 'subject_id' }] : [], weak: [] };
    }),
    // Structured records of other accounts that share the subject's phone are uncertain (family members share
    // numbers) and are reported, never changed.
    'sqlite.orders': (id) => withDb(true, (d) => {
      const strong = []; const weak = [];
      for (const o of d.prepare('SELECT id, user_id, ship_address, ship_phone FROM orders').all()) {
        if (o.user_id === id.subject_ref) { if (o.ship_address !== null || o.ship_phone !== null) strong.push({ table: 'orders', id: o.id, matched_by: 'subject_id' }); }
        else if (id.phone_e164 && normalisePhone(o.ship_phone) === id.phone_e164) weak.push({ table: 'orders', id: o.id, matched_by: 'phone_on_other_account' });
      }
      return { strong, weak };
    }),
    'sqlite.tickets': (id) => withDb(true, (d) => {
      const strong = [];
      for (const t of d.prepare('SELECT id, user_id, message FROM tickets').all()) {
        if (t.user_id === id.subject_ref && !String(t.message).startsWith('[redacted')) strong.push({ table: 'tickets', id: t.id, matched_by: 'subject_id', own_record: true });
        else if (t.user_id !== id.subject_ref) {
          const m = strongMatchInText(t.message, id);
          if (m) strong.push({ table: 'tickets', id: t.id, matched_by: m, own_record: false });
        }
      }
      return { strong, weak: [] };
    }),
    'sqlite.marketing_list': (id) => withDb(true, (d) => {
      const strong = []; const weak = [];
      for (const r of d.prepare('SELECT rowid AS rid, email, name, phone FROM marketing_list').all()) {
        const byEmail = id.email && normaliseEmail(r.email) === id.email;
        const byPhone = id.phone_e164 && normalisePhone(r.phone) === id.phone_e164;
        if (byEmail || byPhone) strong.push({ table: 'marketing_list', rowid: r.rid, matched_by: byEmail ? 'email' : 'phone' });
        else if (id.name && r.name === id.name) weak.push({ table: 'marketing_list', rowid: r.rid, matched_by: 'name_only' });
      }
      return { strong, weak };
    }),
    'log.app': (id) => scanLines('logs/app.log', (line) => {
      if (refPattern(`user=${id.subject_ref}`).test(line)) return 'subject_id';
      return strongMatchInText(line, id);
    }, (line) => id.name && line.toLowerCase().includes(id.name.toLowerCase())),
    'log.access': (id) => scanLines('logs/access.log', (line) => (refPattern(`/api/users/${id.subject_ref}`).test(line) ? 'subject_id' : null)),
    'json.analytics': (id) => {
      const strong = []; const weak = [];
      for (const f of analyticsFiles()) {
        readJson(f).forEach((e, i) => {
          if (e.user === id.subject_ref) strong.push({ file: f, index: i, matched_by: 'subject_id' });
          else if (id.phone_e164 && normalisePhone(e.phone_hash_hint) === id.phone_e164) weak.push({ file: f, index: i, matched_by: 'phone_on_other_account' });
        });
      }
      return { strong, weak };
    },
    'export.orders': (id) => {
      const f = 'data/exports/orders_export_2026-11.json';
      const strong = []; const weak = [];
      readJson(f).forEach((r, i) => {
        if (r.user_id === id.subject_ref) { if (r.ship_address !== null || r.ship_phone !== null) strong.push({ file: f, index: i, order_id: r.order_id, matched_by: 'subject_id' }); }
        else if (id.phone_e164 && normalisePhone(r.ship_phone) === id.phone_e164) weak.push({ file: f, index: i, order_id: r.order_id, matched_by: 'phone_on_other_account' });
      });
      return { strong, weak };
    },
    'cache.session': (id) => {
      const f = 'data/cache/session_cache.json';
      const strong = [];
      for (const [k, v] of Object.entries(readJson(f))) {
        if (k === id.subject_ref) strong.push({ file: f, key: k, matched_by: 'subject_id' });
        else if (id.email && normaliseEmail(v?.email) === id.email) strong.push({ file: f, key: k, matched_by: 'email' });
      }
      return { strong, weak: [] };
    },
    'backup.users': (id) => {
      const f = 'data/backups/users_backup_2026-10-31.json';
      const strong = []; const weak = [];
      readJson(f).forEach((u, i) => {
        const own = u.id === id.subject_ref && USER_PII.some((c) => u[c] !== null);
        const other = u.id !== id.subject_ref && ((id.email && normaliseEmail(u.email) === id.email) || (id.phone_e164 && normalisePhone(u.phone) === id.phone_e164));
        if (own) strong.push({ file: f, index: i, matched_by: 'subject_id' });
        else if (other) weak.push({ file: f, index: i, matched_by: 'shared_identifier_other_account' });
      });
      return { strong, weak };
    },
  };

  function scanLines(rel, strongFn, weakFn = () => false) {
    const strong = []; const weak = [];
    readFileSync(file(rel), 'utf8').split('\n').forEach((line, i) => {
      if (!line) return;
      const m = strongFn(line);
      if (m) strong.push({ file: rel, line: i + 1, matched_by: m });
      else if (weakFn(line)) weak.push({ file: rel, line: i + 1, matched_by: 'name_only' });
    });
    return { strong, weak };
  }

  const analyticsFiles = () => readdirSync(file('data/analytics')).filter((f) => /^events_\d{4}-\d{2}\.json$/.test(f)).sort().map((f) => `data/analytics/${f}`);
  const readJson = (rel) => JSON.parse(readFileSync(file(rel), 'utf8'));

  function discover(identity) {
    const assets = {};
    for (const [key, fn] of Object.entries(finders)) {
      try {
        const r = fn(identity);
        assets[key] = { found: r.strong.length, uncertain: r.weak.length, locators: r.strong, uncertain_locators: r.weak };
      } catch (err) {
        assets[key] = { error: err.code === 'ENOENT' ? 'storage_missing' : 'discovery_failed' };
      }
    }
    return assets;
  }

  // ── erasure helpers ──
  // Rewrites one file atomically; refuses if the file changed between read and write (e.g. the app appended a line).
  function rewriteFile(rel, transform) {
    const p = file(rel);
    const before = readFileSync(p);
    const st = statSync(p);
    const { content, changed } = transform(before.toString('utf8'));
    if (!changed) return { processed: 0, before_hash: sha(before), after_hash: sha(before) };
    const tmp = `${p}.wimd-tmp`;
    writeFileSync(tmp, content, { flag: 'w' });
    beforeReplace?.(rel);
    const now = statSync(p);
    if (now.size !== st.size || now.mtimeMs !== st.mtimeMs) { rmSync(tmp, { force: true }); throw new ConcurrentModificationError(`${rel} changed during erasure; retry`); }
    renameSync(tmp, p);
    return { processed: changed, before_hash: sha(before), after_hash: sha(Buffer.from(content)) };
  }

  const jsonOut = (v) => JSON.stringify(v, null, 1); // same layout as the seed's json.dump(indent=1)

  function sqliteAsset(fn) {
    return withDb(false, (d) => {
      d.exec('BEGIN IMMEDIATE');
      try {
        const out = fn(d);
        d.exec('COMMIT');
        return out;
      } catch (err) { d.exec('ROLLBACK'); throw err; }
    });
  }
  const rowsHash = (rows) => sha(canonicalJson(rows.map((r) => ({ ...r }))));

  const erasers = {
    'sqlite.users': (id) => sqliteAsset((d) => {
      const before = d.prepare('SELECT * FROM users WHERE id = ?').all(id.subject_ref);
      const r = d.prepare(`UPDATE users SET name = NULL, email = NULL, phone = NULL, dob = NULL, city = NULL, pincode = NULL, address = NULL
                           WHERE id = ? AND (${USER_PII.map((c) => `${c} IS NOT NULL`).join(' OR ')})`).run(id.subject_ref);
      const after = d.prepare('SELECT * FROM users WHERE id = ?').all(id.subject_ref);
      return { processed: Number(r.changes), before_hash: rowsHash(before), after_hash: rowsHash(after), outcome: 'anonymised' };
    }),
    'sqlite.orders': (id) => sqliteAsset((d) => {
      const ids = finders['sqlite.orders'](id).strong.map((l) => l.id);
      if (!ids.length) return { processed: 0, outcome: 'anonymised' };
      const sel = d.prepare(`SELECT * FROM orders WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`);
      const before = sel.all(...ids);
      let n = 0;
      for (const o of before) n += Number(d.prepare('UPDATE orders SET ship_address = NULL, ship_phone = NULL WHERE id = ? AND user_id = ?').run(o.id, id.subject_ref).changes);
      return { processed: n, before_hash: rowsHash(before), after_hash: rowsHash(sel.all(...ids)), outcome: 'anonymised' };
    }),
    'sqlite.tickets': (id, ctx) => sqliteAsset((d) => {
      const locs = finders['sqlite.tickets'](id).strong;
      if (!locs.length) return { processed: 0, outcome: 'anonymised' };
      const sel = d.prepare(`SELECT * FROM tickets WHERE id IN (${locs.map(() => '?').join(',')}) ORDER BY id`);
      const before = sel.all(...locs.map((l) => l.id));
      let n = 0;
      for (const t of before) {
        const msg = t.user_id === id.subject_ref ? `[redacted: erasure ${ctx.requestId.slice(0, 8)}]` : redactText(t.message, id);
        n += Number(d.prepare('UPDATE tickets SET message = ? WHERE id = ?').run(msg, t.id).changes);
      }
      return { processed: n, before_hash: rowsHash(before), after_hash: rowsHash(sel.all(...locs.map((l) => l.id))), outcome: 'anonymised' };
    }),
    'sqlite.marketing_list': (id) => sqliteAsset((d) => {
      const rids = finders['sqlite.marketing_list'](id).strong.map((l) => l.rowid);
      if (!rids.length) return { processed: 0, outcome: 'erased' };
      const ph = rids.map(() => '?').join(',');
      const before = d.prepare(`SELECT rowid AS rid, * FROM marketing_list WHERE rowid IN (${ph})`).all(...rids);
      const r = d.prepare(`DELETE FROM marketing_list WHERE rowid IN (${ph})`).run(...rids);
      return { processed: Number(r.changes), before_hash: rowsHash(before), after_hash: rowsHash([]), outcome: 'erased' };
    }),
    'log.app': (id, ctx) => ({ outcome: 'anonymised', ...rewriteFile('logs/app.log', (text) => {
      let changed = 0;
      const lines = text.split('\n').map((line) => {
        if (!line) return line;
        const strong = refPattern(`user=${id.subject_ref}`).test(line) || strongMatchInText(line, id);
        if (!strong) return line;
        let out = line.replace(new RegExp(`user=${id.subject_ref}(?![A-Za-z0-9_])`, 'g'), `user=${ctx.pseudonym}`);
        out = out.replace(/msg="[^"]*"/g, 'msg="[redacted]"');
        out = redactText(out, id, { includeSoftValues: true });
        out = out.replace(/ ip=\d{1,3}(\.\d{1,3}){3}/g, ' ip=[redacted]');
        if (out !== line) changed += 1;
        return out;
      });
      return { content: lines.join('\n'), changed };
    }) }),
    'log.access': (id, ctx) => ({ outcome: 'anonymised', ...rewriteFile('logs/access.log', (text) => {
      let changed = 0;
      const re = new RegExp(`/api/users/${id.subject_ref}(?![A-Za-z0-9_])`, 'g');
      const lines = text.split('\n').map((line) => { const out = line.replace(re, `/api/users/${ctx.pseudonym}`); if (out !== line) changed += 1; return out; });
      return { content: lines.join('\n'), changed };
    }) }),
    'json.analytics': (id, ctx) => {
      let processed = 0; const before = []; const after = [];
      for (const f of analyticsFiles()) {
        const r = rewriteFile(f, (text) => {
          let changed = 0;
          const events = JSON.parse(text).map((e) => {
            if (e.user !== id.subject_ref) return e;
            changed += 1;
            const out = { ...e, user: ctx.pseudonym };
            if ('phone_hash_hint' in e) out.phone_hash_hint = null;
            if ('city' in e) out.city = null;
            return out;
          });
          return { content: jsonOut(events), changed };
        });
        processed += r.processed; before.push(r.before_hash); after.push(r.after_hash);
      }
      return { processed, before_hash: sha(before.join()), after_hash: sha(after.join()), outcome: 'anonymised' };
    },
    'export.orders': (id) => ({ outcome: 'anonymised', ...rewriteFile('data/exports/orders_export_2026-11.json', (text) => {
      let changed = 0;
      const rows = JSON.parse(text).map((r) => {
        if (r.user_id !== id.subject_ref || (r.ship_address === null && r.ship_phone === null)) return r;
        changed += 1;
        return { ...r, ship_address: null, ship_phone: null };
      });
      return { content: jsonOut(rows), changed };
    }) }),
    'cache.session': (id) => ({ outcome: 'erased', ...rewriteFile('data/cache/session_cache.json', (text) => {
      const obj = JSON.parse(text);
      const keys = finders['cache.session'](id).strong.map((l) => l.key);
      for (const k of keys) delete obj[k];
      return { content: jsonOut(obj), changed: keys.length };
    }) }),
    'backup.users': (id) => ({ outcome: 'anonymised', ...rewriteFile('data/backups/users_backup_2026-10-31.json', (text) => {
      let changed = 0;
      const rows = JSON.parse(text).map((u) => {
        if (u.id !== id.subject_ref || !USER_PII.some((c) => u[c] !== null)) return u;
        changed += 1;
        return { ...u, ...Object.fromEntries(USER_PII.map((c) => [c, null])) };
      });
      return { content: jsonOut(rows), changed };
    }) }),
  };

  function eraseAsset(key, identity, ctx) {
    const fn = erasers[key];
    if (!fn) throw new Error(`no eraser for ${key}`);
    return fn(identity, ctx);
  }

  // Business records that must survive erasure: the subject's orders without their shipping fields.
  function businessSnapshot(ref) {
    return withDb(true, (d) => d.prepare('SELECT id, user_id, item, amount, status, created_at FROM orders WHERE user_id = ? ORDER BY id').all(ref).map((r) => ({ ...r })));
  }

  function integrity() {
    return withDb(true, (d) => ({
      foreign_key_violations: d.prepare('PRAGMA foreign_key_check').all().length,
      integrity: d.prepare('PRAGMA integrity_check').get().integrity_check,
    }));
  }

  // Maps record ids from a seed table to the subjects they belong to (read-only). Unknown ids are returned separately.
  const OWNER_SQL = { users: 'SELECT id AS rid, id AS owner FROM users', orders: 'SELECT id AS rid, user_id AS owner FROM orders', tickets: 'SELECT id AS rid, user_id AS owner FROM tickets' };
  function ownersOf(table, ids) {
    const q = OWNER_SQL[table];
    if (!q) throw new Error(`no owner mapping for table ${table}`);
    const map = new Map(withDb(true, (d) => d.prepare(q).all()).map((r) => [String(r.rid), r.owner]));
    const owners = new Map(); const unknown = [];
    for (const id of ids) {
      const o = map.get(String(id));
      if (!o) { unknown.push(id); continue; }
      owners.set(o, (owners.get(o) ?? 0) + 1);
    }
    return { owners, unknown };
  }

  // Read-only dump of one registered asset, for the owner's Seed Data view. Paged; never writes.
  const SQLITE_TABLES = { 'sqlite.users': 'users', 'sqlite.orders': 'orders', 'sqlite.tickets': 'tickets', 'sqlite.marketing_list': 'marketing_list' };
  const JSON_FILES = { 'export.orders': 'data/exports/orders_export_2026-11.json', 'backup.users': 'data/backups/users_backup_2026-10-31.json' };
  const LOG_FILES = { 'log.app': 'logs/app.log', 'log.access': 'logs/access.log' };
  const page = (rows, offset, limit) => ({ total: rows.length, rows: rows.slice(offset, offset + limit) });
  const columnsOf = (rows) => [...new Set(rows.flatMap((r) => Object.keys(r)))];
  function dump(key, { offset = 0, limit = 100 } = {}) {
    if (SQLITE_TABLES[key]) {
      const t = SQLITE_TABLES[key];
      return withDb(true, (d) => {
        const total = Number(d.prepare(`SELECT count(*) AS n FROM ${t}`).get().n); // t comes from the fixed map above
        const rows = d.prepare(`SELECT * FROM ${t} LIMIT ? OFFSET ?`).all(limit, offset).map((r) => ({ ...r }));
        const columns = d.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
        return { kind: 'table', columns, total, rows };
      });
    }
    if (LOG_FILES[key]) {
      const lines = readFileSync(file(LOG_FILES[key]), 'utf8').split('\n').filter(Boolean).map((line, i) => ({ line: i + 1, text: line }));
      return { kind: 'lines', columns: ['line', 'text'], ...page(lines, offset, limit) };
    }
    let rows;
    if (JSON_FILES[key]) rows = readJson(JSON_FILES[key]);
    else if (key === 'json.analytics') rows = analyticsFiles().flatMap((f) => readJson(f).map((e) => ({ file: f.split('/').pop(), ...e })));
    else if (key === 'cache.session') rows = Object.entries(readJson('data/cache/session_cache.json')).map(([k, v]) => ({ key: k, ...v, cart: (v.cart ?? []).join(', ') }));
    else return null;
    const p = page(rows, offset, limit);
    return { kind: 'json', columns: columnsOf(p.rows), ...p };
  }


  // ── exposure and sensitive-data scan (D61, read-only) ──
  // Who and what would be exposed if one storage place leaked. Counts people (by subject id where the place has one,
  // or by exact email/phone link to the users table) and how many of them have each personal field filled in.
  function exposure(key) {
    const users = withDb(true, (d) => d.prepare('SELECT id, email, phone, name FROM users').all());
    const byEmail = new Map(); const byPhone = new Map(); const erased = new Set();
    for (const u of users) {
      const e = normaliseEmail(u.email); const p = normalisePhone(u.phone);
      if (e) byEmail.set(e, u.id); if (p) byPhone.set(p, u.id);
      if (u.email === null && u.phone === null && u.name === null) erased.add(u.id);
    }
    const people = new Set(); const fields = {}; let records = 0; let unlinked = 0;
    const hit = (ref, rowFields) => {
      records += 1;
      const filled = Object.entries(rowFields).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k]) => k);
      if (!filled.length) { records -= 1; return; }
      if (ref) people.add(ref); else unlinked += 1;
      for (const f of filled) fields[f] = (fields[f] ?? 0) + 1;
    };
    const link = (email, phone) => byEmail.get(normaliseEmail(email)) ?? byPhone.get(normalisePhone(phone)) ?? null;
    const T = (sql) => withDb(true, (d) => d.prepare(sql).all());
    switch (key) {
      case 'sqlite.users': case 'backup.users': {
        const rows = key === 'sqlite.users' ? T('SELECT * FROM users') : readJson('data/backups/users_backup_2026-10-31.json');
        for (const r of rows) hit(r.id, Object.fromEntries(USER_PII.map((c) => [c, r[c]])));
        break;
      }
      case 'sqlite.orders': case 'export.orders': {
        const rows = key === 'sqlite.orders' ? T('SELECT user_id, ship_address, ship_phone FROM orders') : readJson('data/exports/orders_export_2026-11.json');
        for (const r of rows) hit(r.user_id, { ship_address: r.ship_address, ship_phone: r.ship_phone });
        break;
      }
      case 'sqlite.tickets':
        for (const r of T('SELECT user_id, message FROM tickets')) {
          const kinds = detect(r.message).map((x) => x.kind);
          hit(r.user_id, Object.fromEntries([['message', String(r.message).startsWith('[redacted') ? null : 'text'], ...kinds.map((k) => [k, 'x'])]));
        }
        break;
      case 'sqlite.marketing_list':
        for (const r of T('SELECT email, name, phone, segment FROM marketing_list')) hit(link(r.email, r.phone), { email: r.email, name: r.name, phone: r.phone, segment: r.segment });
        break;
      case 'cache.session':
        for (const [k, v] of Object.entries(readJson('data/cache/session_cache.json'))) hit(/^user_\d+$/.test(k) ? k : link(v?.email), { name: v?.name, email: v?.email, cart: v?.cart?.length ? 'items' : null });
        break;
      case 'json.analytics':
        for (const f of analyticsFiles()) for (const e of readJson(f)) hit(e.user ?? null, { user: e.user, phone: e.phone_hash_hint, city: e.city });
        break;
      case 'log.app': case 'log.access':
        for (const line of readFileSync(file(LOG_FILES[key]), 'utf8').split('\n')) {
          if (!line) continue;
          const ref = (line.match(/user=(user_\d+)/) ?? line.match(/\/api\/users\/(user_\d+)/) ?? [])[1] ?? null;
          const kinds = detect(line).map((x) => x.kind);
          if (ref || kinds.length) hit(ref, Object.fromEntries([['subject id', ref], ...kinds.map((k) => [k, 'x'])]));
        }
        break;
      default: return null;
    }
    const still = [...people].filter((r) => erased.has(r));
    return { key, people: people.size, records, unlinked_records: unlinked, fields, deleted_in_main_db_but_here: key === 'sqlite.users' ? 0 : still.length, people_refs: [...people] };
  }

  // D62 feature 18: last activity per customer (account created, last order, last ticket), for the retention scan.
  function activity() {
    return withDb(true, (d) => d.prepare(`SELECT u.id, u.created_at, u.email IS NULL AND u.phone IS NULL AND u.name IS NULL AS erased,
        (SELECT max(o.created_at) FROM orders o WHERE o.user_id = u.id) AS last_order,
        (SELECT max(t.created_at) FROM tickets t WHERE t.user_id = u.id) AS last_ticket,
        (SELECT count(*) FROM orders o WHERE o.user_id = u.id) AS orders
      FROM users u ORDER BY u.id`).all().map((r) => ({ id: r.id, created_at: r.created_at, erased: !!r.erased, last_order: r.last_order, last_ticket: r.last_ticket, orders: Number(r.orders) })));
  }

  // Free-text and log places where personal or secret values should not be. Masked samples only.
  function sensitiveScan() {
    const out = [];
    const scan = (key, where, text) => { for (const f of detect(text)) out.push({ key, where, kind: f.kind, sample: f.sample }); };
    withDb(true, (d) => d.prepare('SELECT id, user_id, message FROM tickets').all()).forEach((t) => scan('sqlite.tickets', `ticket ${t.id}`, t.message));
    for (const k of ['log.app', 'log.access']) readFileSync(file(LOG_FILES[k]), 'utf8').split('\n').forEach((l, i) => l && scan(k, `line ${i + 1}`, l));
    // Structured field that claims to be a hash but holds a plain phone number.
    for (const f of analyticsFiles()) readJson(f).forEach((e, i) => { const p = normalisePhone(e.phone_hash_hint); if (p) out.push({ key: 'json.analytics', where: `${f.split('/').pop()} #${i}`, kind: 'phone', sample: `${'•'.repeat(6)}${p.slice(-4)}`, note: 'field "phone_hash_hint" holds a plain phone number, not a hash' }); });
    return out;
  }

  const assetExists = (location) => existsSync(file(location.split('#')[0]));

  return { resolveIdentity, refsByEmail, ownRecords, people, discover, exposure, sensitiveScan, activity, dump, eraseAsset, businessSnapshot, integrity, assetExists, ownersOf, keys: Object.keys(finders) };
}
