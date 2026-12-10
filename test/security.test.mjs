// Room password, host rule, path containment and secret handling.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { startServer, guestInviteToken } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

const REMOTE = { 'X-Forwarded-For': '203.0.113.7' }; // looks like a guest coming through a tunnel/proxy

async function api(srv, p, { method = 'GET', token, body, headers = {} } = {}) {
  const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, {
    method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
  });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

test('room password guards WebSocket and API, not just the UI', async () => {
  const srv = await startServer({ env: { ROOM_PASSWORD: 'pw123' }, files: { 'a.txt': 'x' } });
  try {
    await assert.rejects(new VirtualClient(srv.port).connect(), e => e.status === 401);
    assert.equal((await api(srv, '/api/files/tree')).status, 401);
    // a guest cannot get a token from /login without the password
    assert.equal((await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'g' }, headers: REMOTE })).status, 403);
    assert.equal((await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'nope' } })).status, 403);
    const { data } = await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'pw123', displayName: 'g' } });
    assert.ok(data.token);
    const c = new VirtualClient(srv.port, { token: data.token });
    await c.connect(); await c.open('a.txt');
    assert.equal(c.text('a.txt'), 'x');
    await c.close();
    assert.equal((await api(srv, '/api/files/tree', { token: data.token })).status, 200);
  } finally { await srv.stop(); }
});

test('tokens signed with the old default secret are rejected', async () => {
  const srv = await startServer({ env: { ROOM_PASSWORD: 'pw' } });
  try {
    const forged = jwt.sign({ username: 'x', role: 'admin' }, 'codev_default_secret_change_me');
    assert.equal((await api(srv, '/api/files/tree', { token: forged })).status, 401);
    assert.ok(fs.existsSync(path.join(srv.dataDir, 'jwt-secret')));
  } finally { await srv.stop(); }
});

test('host = person on this machine; guests get no terminal or shared settings', async () => {
  const srv = await startServer();
  const host = new VirtualClient(srv.port, { name: 'host' });
  const gt = await guestInviteToken(srv.port, 'guest', REMOTE);
  const guest = new VirtualClient(srv.port, { name: 'guest', headers: REMOTE, token: gt });
  try {
    await guest.connect();                      // guest connects first: must NOT become host
    await host.connect();
    assert.equal((await guest.waitMsg(m => m.type === 'welcome')).isHost, false);
    assert.equal((await host.waitMsg(m => m.type === 'welcome')).isHost, true);
    guest.json({ type: 'terminal_run', id: 't1', cmd: 'echo pwned' });
    const done = await guest.waitMsg(m => m.type === 'terminal_done' && m.id === 't1');
    assert.equal(done.code, 1);
    assert.ok(!guest.messages.some(m => m.type === 'terminal_chunk' && /pwned/.test(m.chunk)));
    guest.json({ type: 'update_config', config: { roomPassword: 'hijack' } });
    assert.equal((await guest.waitMsg(m => m.type === 'config_ack')).denied, true);
    assert.equal((await api(srv, '/api/info')).data.hasRoomPassword, false);
    assert.equal((await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'x' }, headers: REMOTE, token: gt })).status, 403);
    assert.equal((await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'x' }, headers: REMOTE })).status, 401);
    assert.equal((await api(srv, '/api/tasks', { headers: REMOTE, token: gt })).data.canRun, false);   // tasks run over the WS (host only, checked above)
    // host leaving does not promote the guest
    await host.close();
    await new Promise(r => setTimeout(r, 200));
    assert.ok(!guest.messages.some(m => m.type === 'promoted_to_host'));
  } finally { await host.close(); await guest.close(); await srv.stop(); }
});

test('paths cannot leave the workspace', async () => {
  const srv = await startServer({ files: { 'in.txt': 'ok' } });
  fs.writeFileSync(path.join(srv.workspace, '..', path.basename(srv.workspace) + '-secret.txt'), 'secret');
  const gt = await guestInviteToken(srv.port, 'guest', REMOTE);
  const c = new VirtualClient(srv.port, { headers: REMOTE, token: gt });
  try {
    await c.connect();
    await assert.rejects(c.open('../' + path.basename(srv.workspace) + '-secret.txt'));
    await assert.rejects(c.open('/etc/passwd'));
    const r = await api(srv, '/api/files/read?path=' + encodeURIComponent('../' + path.basename(srv.workspace) + '-secret.txt'));
    assert.notEqual(r.status, 200);
    const w = await api(srv, '/api/files/write', { method: 'POST', body: { path: '../evil.txt', content: 'x' } });
    assert.equal(w.status, 400);
    assert.ok(!fs.existsSync(path.join(srv.workspace, '..', 'evil.txt')));
    // guests may not switch to arbitrary folders
    c.json({ type: 'set_workspace', path: '/' });
    await c.waitMsg(m => m.type === 'workspace_denied');
    const t = await api(srv, '/api/files/tree', { headers: { ...REMOTE, 'X-Workspace': '/' }, token: gt });
    assert.equal(t.data.workspace, srv.workspace); // falls back to the shared workspace
  } finally { await c.close(); await srv.stop(); }
});

test('secrets never reach clients or the project folder', async () => {
  const srv = await startServer({ env: { ROOM_PASSWORD: 'topsecret', JWT_SECRET: 'jwt-very-secret-value' } });
  try {
    const { data } = await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'topsecret' } });
    const c = new VirtualClient(srv.port, { token: data.token });
    await c.connect();
    const w = await c.waitMsg(m => m.type === 'welcome');
    const cfg = (await api(srv, '/api/config', { token: data.token })).data;
    for (const blob of [JSON.stringify(w), JSON.stringify(cfg)]) {
      assert.ok(!blob.includes('topsecret') && !blob.includes('jwt-very-secret-value'));
    }
    assert.equal(cfg.hasRoomPassword, true);
    await c.close();
    const rc = path.join(srv.workspace, '.codevrc.json');
    if (fs.existsSync(rc)) assert.ok(!fs.readFileSync(rc, 'utf-8').includes('topsecret'));
  } finally { await srv.stop(); }
});

test('old .codevrc.json secrets are moved out of the project', async () => {
  const srv0 = { files: { '.codevrc.json': JSON.stringify({ roomPassword: 'legacy', tabSize: 4 }) } };
  const srv = await startServer(srv0);
  try {
    const rc = JSON.parse(fs.readFileSync(path.join(srv.workspace, '.codevrc.json'), 'utf-8'));
    assert.equal(rc.roomPassword, undefined);
    assert.equal(rc.tabSize, 4);
    assert.equal((await api(srv, '/api/info')).data.hasRoomPassword, true);
  } finally { await srv.stop(); }
});

test('raw files: token in query for <img>, served sandboxed; guests cannot probe host paths', async () => {
  const srv = await startServer({ env: { ROOM_PASSWORD: 'pw' }, files: { 'x.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' } });
  try {
    const { data } = await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'pw', displayName: 'g' } });
    assert.equal((await fetch(`http://127.0.0.1:${srv.port}/api/files/raw?path=x.svg`)).status, 401);
    const r = await fetch(`http://127.0.0.1:${srv.port}/api/files/raw?path=x.svg&token=${encodeURIComponent(data.token)}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /sandbox/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    // ?token= is only honoured for /raw
    assert.equal((await fetch(`http://127.0.0.1:${srv.port}/api/files/tree?token=${encodeURIComponent(data.token)}`)).status, 401);
    // a guest gets the same answer for existing and missing folders
    const a = await api(srv, '/api/files/open-folder', { method: 'POST', token: data.token, body: { path: '/etc' }, headers: REMOTE });
    const b = await api(srv, '/api/files/open-folder', { method: 'POST', token: data.token, body: { path: '/nope-' + Date.now() }, headers: REMOTE });
    assert.equal(a.status, 403); assert.equal(b.status, 403);
  } finally { await srv.stop(); }
});
