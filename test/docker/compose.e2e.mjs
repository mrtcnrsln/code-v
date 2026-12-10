// Docker image + docker-compose + nginx (TLS, WebSocket upgrade) end to end.
// Not part of `npm test`. Needs a running Docker daemon.  Run: node test/docker/compose.e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VirtualClient } from '../helpers/virtual-client.mjs';
import { waitFor, sleep } from '../helpers/server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-compose-'));
for (const f of ['Dockerfile', '.dockerignore', 'package.json', 'package-lock.json', 'docker-compose.yml', 'nginx.conf', 'server', 'client']) {
  fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
}
// Sandboxes whose outbound traffic goes through an intercepting proxy:
// CODEV_E2E_PROXY_CA=<ca.pem> builds with host network, the proxy env and that CA.
if (process.env.CODEV_E2E_PROXY_CA) {
  fs.copyFileSync(process.env.CODEV_E2E_PROXY_CA, path.join(dir, 'proxy-ca.crt'));
  const df = fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf-8').replace(/^FROM (.+)$/m,
    'FROM $1\nARG https_proxy\nARG HTTPS_PROXY\nCOPY proxy-ca.crt /tmp/proxy-ca.crt\nRUN cat /tmp/proxy-ca.crt >> /etc/ssl/certs/ca-certificates.crt\nENV NODE_EXTRA_CA_CERTS=/tmp/proxy-ca.crt');
  // OS package mirrors may be unreachable there too: skip `apk add git` (Git panel not covered here).
  fs.writeFileSync(path.join(dir, 'Dockerfile'), process.env.CODEV_E2E_NO_APK ? df.replace(/^RUN apk add.*$/m, '') : df);
  fs.writeFileSync(path.join(dir, '.dockerignore'), fs.readFileSync(path.join(dir, '.dockerignore'), 'utf-8'));
  const px = process.env.HTTPS_PROXY || process.env.https_proxy || '';
  fs.writeFileSync(path.join(dir, 'docker-compose.override.yml'),
    `services:\n  codev:\n    build:\n      context: .\n      network: host\n      args:\n        https_proxy: "${px}"\n        HTTPS_PROXY: "${px}"\n`);
}
fs.mkdirSync(path.join(dir, 'ssl'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
  '-keyout', path.join(dir, 'ssl/key.pem'), '-out', path.join(dir, 'ssl/cert.pem')], { stdio: 'ignore' });
fs.mkdirSync(path.join(dir, 'workspace'));
fs.writeFileSync(path.join(dir, 'workspace/hello.txt'), 'hello\n');
fs.chmodSync(path.join(dir, 'workspace'), 0o777); fs.chmodSync(path.join(dir, 'workspace/hello.txt'), 0o666);

const P = 'codeve2e' + process.pid;
const env = { ...process.env, AUTH_ENABLED: 'true', TRUST_PROXY: '1', CODEV_BIND: '127.0.0.1', PORT: '13030', HTTP_PORT: '18080', HTTPS_PORT: '18443' };
const compose = (...a) => execFileSync('docker', ['compose', '-p', P, '--profile', 'production', ...a], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf-8', timeout: 600000 });
const agent = new https.Agent({ rejectUnauthorized: false });
function req(p, { method = 'GET', body, token, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = https.request(`https://127.0.0.1:18443${p}`, { method, agent, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } }, res => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} resolve({ status: res.statusCode, data: j, headers: res.headers }); });
    });
    r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
  });
}
const results = [];
const check = (n, ok, x = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`);
try {
  compose('up', '-d', '--build');
  await waitFor(async () => (await req('/api/info').catch(() => ({}))).status === 200, { timeout: 90000, interval: 500, message: 'https up' });
  check('https through nginx', true);
  check('http redirects to https', (await fetch('http://127.0.0.1:18080/', { redirect: 'manual' })).status === 301);
  const info = await req('/api/info');
  check('HSTS header', !!info.headers['strict-transport-security']);
  const root = (await req('/api/auth/register', { method: 'POST', body: { username: 'root', password: 'rootpass1' } })).data.token;
  check('first account is admin', !!root);

  // WebSocket through nginx (wss), edit a file, then `docker compose stop` before autosave
  const c = new VirtualClient('wss://127.0.0.1:18443', { token: root, name: 'root', wsOptions: { rejectUnauthorized: false } });
  await c.connect();
  await c.open('hello.txt');
  check('wss upgrade + doc sync', c.text('hello.txt') === 'hello\n');
  c.doc('hello.txt').ytext.insert(5, ' from docker');
  await sleep(400);
  const fakeIp = await req('/api/auth/login', { method: 'POST', body: { username: 'root', password: 'bad' }, headers: { 'X-Forwarded-For': '6.6.6.6' } });
  check('wrong password refused', fakeIp.status === 401);
  const audit = (await req('/api/admin/audit?event=login.fail', { token: root })).data.entries;
  check('audit IP is the proxy-seen client, not a forged header', audit.length === 1 && audit[0].ip !== '6.6.6.6', audit[0]?.ip);
  // Server edition: an own session lives in the data volume.
  const sp = (await req('/api/spaces', { method: 'POST', token: root, body: { name: 'Docker oturumu' } })).data.space;
  check('own session created in the data volume', !!sp && sp.path.startsWith('/app/data/spaces/'), sp?.path);
  const wr = await req('/api/files/write', { method: 'POST', token: root, headers: { 'X-Workspace': sp.path }, body: { path: 'kalici.txt', content: 'kalıcı\n' } });
  check('write into the own session', wr.status === 200);
  const sessions = (await req('/api/admin/sessions', { token: root })).data.sessions;
  check('session listed with user', sessions.some(s => s.username === 'root'));
  await c.close();
  compose('stop', '-t', '15', 'codev');
  const disk = fs.readFileSync(path.join(dir, 'workspace/hello.txt'), 'utf-8');
  check('docker stop (SIGTERM) flushes pending edit', disk === 'hello from docker\n', JSON.stringify(disk));
  compose('start', 'codev');
  await waitFor(async () => (await req('/api/info').catch(() => ({}))).status === 200, { timeout: 60000, interval: 500, message: 'restart' });
  const again = await req('/api/auth/login', { method: 'POST', body: { username: 'root', password: 'rootpass1' } });
  check('accounts persist in the data volume', again.status === 200);
  const rd = await req('/api/files/read?path=kalici.txt', { token: again.data.token, headers: { 'X-Workspace': sp.path } });
  check('own session and its files survive a restart', rd.status === 200 && /kalıcı/.test(JSON.stringify(rd.data)), JSON.stringify(rd.data)?.slice(0, 80));
  // nginx limit on /api/auth: 10/min + burst 10
  let got429 = false;
  for (let i = 0; i < 30 && !got429; i++) got429 = (await req('/api/auth/config')).status === 429;
  check('nginx rate limits /api/auth', got429);
  const user = compose('exec', '-T', 'codev', 'id', '-u').trim();
  check('container runs unprivileged', user === '1000', user);
} catch (e) { results.push('ERROR ' + (e.stderr || e.stack)); }
finally {
  try { if (results.some(r => /^(FAIL|ERROR)/.test(r))) console.log(compose('logs', '--tail', '40')); } catch {}
  try { compose('down', '-v'); } catch {}
  console.log(results.join('\n'));
  process.exitCode = results.some(r => /^(FAIL|ERROR)/.test(r)) ? 1 : 0;
}
