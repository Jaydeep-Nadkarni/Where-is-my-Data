// Pure parsers for Windows netstat and tasklist output (unit-tested with captured samples).
// netstat -ano lists TCP connections with the owning PID; it does not report traffic volume or content.

// "TCP  192.168.1.5:52144  142.250.183.14:443  ESTABLISHED  1234" (IPv6 addresses appear as [::1]:443)
export function parseNetstat(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*TCP\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d+)\s*$/.exec(line);
    if (!m || m[3] !== 'ESTABLISHED') continue;
    const remote = splitAddr(m[2]); const local = splitAddr(m[1]);
    if (!remote || !local) continue;
    out.push({ protocol: 'tcp', localPort: local.port, remoteIp: remote.ip, remotePort: remote.port, pid: Number(m[4]) });
  }
  return out;
}

function splitAddr(a) {
  const i = a.lastIndexOf(':');
  if (i < 1) return null;
  const ip = a.slice(0, i).replace(/^\[|\]$/g, '').replace(/%\d+$/, '');
  const port = Number(a.slice(i + 1));
  return Number.isInteger(port) ? { ip, port } : null;
}

// tasklist /fo csv /nh → Map(pid → image name)
export function parseTasklist(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const cols = [...line.matchAll(/"([^"]*)"/g)].map((x) => x[1]);
    if (cols.length >= 2 && /^\d+$/.test(cols[1])) map.set(Number(cols[1]), cols[0]);
  }
  return map;
}

// Loopback and link-local are skipped; private ranges are kept but labelled as local network.
export function scopeOf(ip) {
  if (/^127\./.test(ip) || ip === '::1' || ip === '0.0.0.0' || ip === '::') return 'loopback';
  if (/^169\.254\./.test(ip) || /^fe80:/i.test(ip)) return 'link_local';
  if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^f[cd]/i.test(ip)) return 'private';
  if (/^::ffff:/i.test(ip)) return scopeOf(ip.slice(7));
  return 'public';
}
