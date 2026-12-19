// Creates throwaway copies of the seed app so tests never touch seed_app/ data, and can run the real
// Python server (with the hook) on a free port.
import { cpSync, mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { REPO_ROOT } from '../../src/config/env.js';

const PRISTINE = join(REPO_ROOT, 'seed_app_pristine');
const WORKING = join(REPO_ROOT, 'seed_app');

// Data comes from the pristine copy when available (so earlier runs of the app cannot affect tests);
// code (app.py with hook calls, wimd_hook.py) comes from the working seed_app.
export function copySeed() {
  const dir = mkdtempSync(join(tmpdir(), 'wimd-seed-'));
  const dataSource = existsSync(PRISTINE) ? PRISTINE : WORKING;
  for (const part of ['shop.db', 'logs', 'data']) cpSync(join(dataSource, part), join(dir, part), { recursive: true });
  for (const f of ['app.py', 'wimd_hook.py', 'README.txt']) cpSync(join(WORKING, f), join(dir, f));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }), read: (rel) => readFileSync(join(dir, rel), 'utf8') };
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

export async function startSeedApp(dir, env = {}) {
  const port = await freePort();
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const child = spawn(python, ['app.py'], {
    cwd: dir,
    env: { ...process.env, SEED_PORT: String(port), SEED_HOST: '127.0.0.1', PYTHONDONTWRITEBYTECODE: '1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i += 1) {
    try { await fetch(`${url}/api/nothing`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    if (child.exitCode !== null) throw new Error(`seed app exited: ${stderr}`);
  }
  return {
    url,
    stop: () => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill(); }),
    get stderr() { return stderr; },
  };
}
