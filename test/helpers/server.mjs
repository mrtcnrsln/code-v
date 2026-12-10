// Starts a real CodeV server in a child process on a free port with its own
// temporary workspace and data folder.
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export async function startServer({ env = {}, files = {}, workspace, dataDir, mode = 'client' } = {}) {
  workspace = workspace || fs.mkdtempSync(path.join(os.tmpdir(), 'codev-ws-'));
  dataDir   = dataDir   || fs.mkdtempSync(path.join(os.tmpdir(), 'codev-data-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(workspace, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  const portFile = path.join(dataDir, 'port');
  try { fs.unlinkSync(portFile); } catch {}
  const child = fork(path.join(ROOT, 'server/index.js'), ['--mode', mode], {
    env: { ...process.env, WORKSPACE: workspace, PORT: String(20000 + Math.floor(Math.random() * 20000)),
      PORT_FILE: portFile, CODEV_DATA_DIR: dataDir, CODEV_SAVE_DEBOUNCE_MS: '300', MODE: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const port = await new Promise((resolve, reject) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (fs.existsSync(portFile)) {
        const p = Number(fs.readFileSync(portFile, 'utf-8'));
        if (p) { clearInterval(iv); resolve(p); }
      } else if (Date.now() - t0 > 15000 || child.exitCode !== null) {
        clearInterval(iv); reject(new Error('server did not start:\n' + log));
      }
    }, 50);
  });
  return {
    port, workspace, dataDir, child,
    get log() { return log; },
    async stop(signal = 'SIGTERM') {
      if (child.exitCode !== null) return;
      const done = new Promise(r => child.once('exit', r));
      child.kill(signal);
      await done;
    },
    async restart() {
      await this.stop();
      const s = await startServer({ env, workspace, dataDir, mode });
      return s;
    },
  };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function waitFor(fn, { timeout = 10000, interval = 25, message = 'condition' } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error('Timed out waiting for ' + message);
    await sleep(interval);
  }
}

// Client mode (3.2.2+): a guest on another computer needs an invite link or the
// room password; the address alone is not enough. Gets a guest token the way
// the browser does: the host (this machine) creates an invite, the guest redeems it.
export async function guestInviteToken(port, name = 'guest', headers = {}, { role = 'edit' } = {}) {
  const post = async (p, body, h = {}) => (await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) })).json();
  const ht = (await post('/api/auth/login', { displayName: 'host' })).token;
  const inv = (await post('/api/invites', { role, maxUses: 1 }, { Authorization: 'Bearer ' + ht })).invite;
  const r = await post('/api/auth/invite', { code: inv.code, displayName: name }, headers);
  if (!r.token) throw new Error('invite token: ' + JSON.stringify(r));
  return r.token;
}
