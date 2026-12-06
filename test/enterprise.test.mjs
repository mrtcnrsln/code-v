// Server mode: accounts, rate limits, audit log, revocation, kick, metrics.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, waitFor } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

const REMOTE = { 'X-Forwarded-For': '203.0.113.9' };
async function api(srv, p, { method = 'GET', token, body, headers = {} } = {}) {
  const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, {
    method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
  });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data, headers: r.headers };
}

test('accounts: first sign-up is admin, then registration is closed; guests need permission', async () => {
  const srv = await startServer({ mode: 'server', env: { AUTH_ENABLED: 'true' } });
  try {
    const first = await api(srv, '/api/auth/register', { method: 'POST', body: { username: 'root', password: 'rootpass1' } });
    assert.equal(first.data.user.role, 'admin');
    const second = await api(srv, '/api/auth/register', { method: 'POST', body: { username: 'eve', password: 'evepass12' } });
    assert.equal(second.status, 403);
    // the admin can create accounts (with a role) without being logged in as them
    const made = await api(srv, '/api/auth/register', { method: 'POST', token: first.data.token, body: { username: 'bob', password: 'bobpass12', role: 'member' } });
    assert.equal(made.data.ok, true); assert.equal(made.data.token, undefined);
    // usernames that would break the admin page or the store are refused
    for (const bad of ["x'onclick", '__proto__', 'a b', '']) {
      assert.equal((await api(srv, '/api/auth/register', { method: 'POST', token: first.data.token, body: { username: bad, password: 'whatever12' } })).status, 400, bad);
    }
    // with accounts on, /join no longer hands out tokens unless guests are allowed
    assert.equal((await api(srv, '/api/auth/join', { method: 'POST', body: { displayName: 'g' } })).status, 403);
    await api(srv, '/api/admin/config', { method: 'POST', token: first.data.token, body: { allowGuestAccess: true } });
    assert.equal((await api(srv, '/api/auth/join', { method: 'POST', body: { displayName: 'g' } })).status, 200);
  } finally { await srv.stop(); }
});

test('login attempts are rate limited per IP and user, and logged without passwords', async () => {
  const srv = await startServer({ mode: 'server', env: { AUTH_ENABLED: 'true', CODEV_LOGIN_MAX: '3' } });
  try {
    await api(srv, '/api/auth/register', { method: 'POST', body: { username: 'root', password: 'rootpass1' } });
    for (let i = 0; i < 3; i++) assert.equal((await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'root', password: 'wrong-' + i } })).status, 401);
    const blocked = await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'root', password: 'rootpass1' } });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    // another user from the same IP is not blocked yet
    assert.equal((await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'other', password: 'x' } })).status, 401);
    const log = fs.readFileSync(path.join(srv.dataDir, 'audit.log'), 'utf-8');
    assert.match(log, /"event":"login.fail","user":"root"/);
    assert.match(log, /"event":"login.blocked"/);
    assert.doesNotMatch(log, /wrong-0|rootpass1/);
  } finally { await srv.stop(); }
});

test('role change applies at once; password reset and delete end sessions; kick with sign-out', async () => {
  const srv = await startServer({ mode: 'server', env: { AUTH_ENABLED: 'true' } });
  try {
    const root = (await api(srv, '/api/auth/register', { method: 'POST', body: { username: 'root', password: 'rootpass1' } })).data.token;
    await api(srv, '/api/auth/register', { method: 'POST', token: root, body: { username: 'bob', password: 'bobpass12', role: 'admin' } });
    const bob = (await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'bob', password: 'bobpass12' } })).data.token;
    assert.equal((await api(srv, '/api/admin/stats', { token: bob })).status, 200);
    await api(srv, '/api/admin/users/bob/role', { method: 'POST', token: root, body: { role: 'member' } });
    assert.equal((await api(srv, '/api/admin/stats', { token: bob })).status, 403, 'demoted admin loses rights with the old token');

    // kick with sign-out: the socket closes with 4001 and the token stops working
    const c = new VirtualClient(srv.port, { token: bob, name: 'bob' });
    await c.connect();
    const closed = new Promise(r => c.ws.once('close', code => r(code)));
    const sessions = (await api(srv, '/api/admin/sessions', { token: root })).data.sessions;
    const s = sessions.find(x => x.username === 'bob');
    assert.ok(s, JSON.stringify(sessions));
    assert.equal((await api(srv, `/api/admin/kick/${s.id}`, { method: 'POST', token: root, body: { signOut: true } })).data.ok, true);
    assert.equal(await closed, 4001);
    assert.equal((await api(srv, '/api/files/tree', { token: bob })).status, 401);
    await assert.rejects(new VirtualClient(srv.port, { token: bob }).connect());
    // a fresh login works again
    const bob2 = (await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'bob', password: 'bobpass12' } })).data.token;
    assert.equal((await api(srv, '/api/files/tree', { token: bob2 })).status, 200);
    // password reset ends it again
    await api(srv, '/api/admin/users/bob/reset-password', { method: 'POST', token: root, body: { newPassword: 'newpass123' } });
    assert.equal((await api(srv, '/api/files/tree', { token: bob2 })).status, 401);
    // delete
    const bob3 = (await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'bob', password: 'newpass123' } })).data.token;
    await api(srv, '/api/admin/users/bob', { method: 'DELETE', token: root });
    assert.equal((await api(srv, '/api/files/tree', { token: bob3 })).status, 401);
    // audit trail is readable by the admin
    const audit = (await api(srv, '/api/admin/audit?event=user', { token: root })).data.entries.map(e => e.event);
    for (const e of ['user.role', 'user.password_reset', 'user.delete', 'user.create']) assert.ok(audit.includes(e), e);
    assert.ok((await api(srv, '/api/admin/audit?event=admin.kick', { token: root })).data.entries.length === 1);
  } finally { await srv.stop(); }
});

test('metrics, max users, websocket connection rate limit', async () => {
  const srv = await startServer({ mode: 'server', env: { AUTH_ENABLED: 'true', CODEV_WS_PER_MIN: '5' } });
  try {
    const root = (await api(srv, '/api/auth/register', { method: 'POST', body: { username: 'root', password: 'rootpass1' } })).data.token;
    const m = await api(srv, '/api/admin/metrics', { token: root });
    assert.ok(m.data.samples.length >= 1);
    assert.ok('rss' in m.data.samples[0] && 'sessions' in m.data.samples[0]);
    await api(srv, '/api/auth/register', { method: 'POST', token: root, body: { username: 'bob', password: 'bobpass12' } });
    const bob = (await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'bob', password: 'bobpass12' } })).data.token;
    await api(srv, '/api/admin/config', { method: 'POST', token: root, body: { maxUsers: 1 } });
    const a = new VirtualClient(srv.port, { token: bob }); await a.connect();
    await assert.rejects(new VirtualClient(srv.port, { token: bob }).connect(), e => e.status === 503);
    const admin = new VirtualClient(srv.port, { token: root }); await admin.connect(); // admins may still enter
    await a.close(); await admin.close();
    // 5 attempts per minute from one IP: the next ones are refused
    let refused = 0;
    for (let i = 0; i < 4; i++) { try { const v = new VirtualClient(srv.port, { token: root }); await v.connect(); await v.close(); } catch (e) { if (e.status === 429) refused++; } }
    assert.ok(refused >= 1);
  } finally { await srv.stop(); }
});

test('guests may change editor preferences only, not tasks or server settings', async () => {
  const srv = await startServer({ env: { ROOM_PASSWORD: 'pw' } });
  try {
    const t = (await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'pw', displayName: 'g' }, headers: REMOTE })).data.token;
    assert.equal((await api(srv, '/api/config', { method: 'POST', token: t, headers: REMOTE, body: { theme: 'light' } })).status, 200);
    assert.equal((await api(srv, '/api/config', { method: 'POST', token: t, headers: REMOTE, body: { tasks: [{ name: 'x', command: 'rm -rf ~' }] } })).status, 403);
    assert.equal((await api(srv, '/api/config', { method: 'POST', token: t, headers: REMOTE, body: { maxUsers: 0 } })).status, 200); // silently ignored
  } finally { await srv.stop(); }
});

test('direct HTTPS with TLS_CERT/TLS_KEY (wss for the editor)', async t => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const https = await import('node:https');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-tls-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], { stdio: 'ignore' });
  } catch { t.skip('openssl not available'); return; }
  const srv = await startServer({ files: { 'a.txt': 'tls' }, env: { TLS_CERT: path.join(dir, 'cert.pem'), TLS_KEY: path.join(dir, 'key.pem') } });
  try {
    const status = await new Promise((res, rej) => https.get(`https://127.0.0.1:${srv.port}/api/info`, { rejectUnauthorized: false }, r => { r.resume(); res(r.statusCode); }).on('error', rej));
    assert.equal(status, 200);
    const c = new VirtualClient(`wss://127.0.0.1:${srv.port}`, { wsOptions: { rejectUnauthorized: false } });
    await c.connect(); await c.open('a.txt');
    assert.equal(c.text('a.txt'), 'tls');
    await c.close();
  } finally { await srv.stop(); }
});
