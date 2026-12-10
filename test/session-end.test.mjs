// Ending a session (host) and the closed state: guests are told and
// disconnected, links / room password / old tokens stop working, nobody else
// gets in until the host starts a new session; the desktop app starts closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { startServer, waitFor, guestInviteToken } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

const REMOTE = { 'X-Forwarded-For': '203.0.113.9' };
async function api(srv, p, { method = 'GET', body, headers = {}, token } = {}) {
  const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, { method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const hostToken = async srv => (await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'host' } })).data.token;
const closeCode = c => new Promise(r => c.ws.once('close', (code, reason) => r({ code, reason: reason.toString() })));

test('host ends the session: guests get 4003, links + password + tokens revoked, closed until started again', async () => {
  const srv = await startServer({ files: { 'a.txt': 'merhaba' } });
  try {
    let ht = await hostToken(srv);
    assert.equal((await api(srv, '/api/info')).data.sessionOpen, true, 'plain client mode starts open');
    await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'gizli-parola' }, token: ht });
    const inv = (await api(srv, '/api/invites', { method: 'POST', body: { role: 'edit', maxUses: 5 }, token: ht })).data.invite;
    const gj = await api(srv, '/api/auth/invite', { method: 'POST', body: { code: inv.code, displayName: 'Ece' }, headers: REMOTE });
    const pj = await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'gizli-parola', displayName: 'Can' }, headers: REMOTE });
    assert.ok(gj.data.token && pj.data.token);

    const g1 = new VirtualClient(srv.port, { name: 'Ece', token: gj.data.token, headers: REMOTE });
    const g2 = new VirtualClient(srv.port, { name: 'Can', token: pj.data.token, headers: REMOTE });
    const h = new VirtualClient(srv.port, { name: 'host', token: ht });
    await g1.connect(); await g2.connect(); await h.connect();
    await g1.waitMsg(m => m.type === 'welcome'); await h.waitMsg(m => m.type === 'welcome');

    // Only the host may end it; guests get 403.
    assert.equal((await api(srv, '/api/session/end', { method: 'POST', token: gj.data.token, headers: REMOTE })).status, 403);
    const s0 = (await api(srv, '/api/session', { token: ht })).data;
    assert.equal(s0.open, true); assert.equal(s0.guests, 2); assert.equal(s0.isHost, true);

    const c1 = closeCode(g1), c2 = closeCode(g2), ch = closeCode(h);
    const end = await api(srv, '/api/session/end', { method: 'POST', token: ht });
    assert.equal(end.data.ok, true); assert.equal(end.data.closed, 2); assert.equal(end.data.revoked, 1); assert.equal(end.data.open, false);
    const [r1, r2, rh] = await Promise.all([c1, c2, ch]);
    assert.equal(r1.code, 4003); assert.match(r1.reason, /sonlandırdı/);
    assert.equal(r2.code, 4003); assert.equal(rh.code, 4003);

    // Closed: others are refused (API and WebSocket); /api/info still answers.
    const info = (await api(srv, '/api/info', { headers: REMOTE })).data;
    assert.equal(info.sessionOpen, false); assert.equal(info.hasRoomPassword, false, 'room password cleared');
    const denied = await api(srv, '/api/auth/join', { method: 'POST', body: { displayName: 'X' }, headers: REMOTE });
    assert.equal(denied.status, 403); assert.equal(denied.data.code, 'session_closed');
    assert.equal((await api(srv, '/api/auth/verify', { token: gj.data.token, headers: REMOTE })).data.code, 'session_closed');
    await assert.rejects(new VirtualClient(srv.port, { name: 'X', headers: REMOTE }).connect(), e => e.status === 403);

    // Old tokens are void (checked from this machine, where the gate is open).
    assert.equal((await api(srv, '/api/auth/verify', { token: gj.data.token })).data.ok, false);
    assert.equal((await api(srv, '/api/auth/verify', { token: pj.data.token })).data.ok, false);
    assert.equal((await api(srv, '/api/auth/verify', { token: ht })).data.ok, false, 'host signs in again too');

    // New session: the host starts it; old links stay revoked, new guests can join.
    ht = await hostToken(srv);
    assert.equal((await api(srv, '/api/session/start', { method: 'POST', token: ht })).data.open, true);
    assert.equal((await api(srv, '/api/auth/invite', { method: 'POST', body: { code: inv.code, displayName: 'Ece' }, headers: REMOTE })).status, 403);
    // No password now: the address alone is not enough, a new invite is.
    const noKey = await api(srv, '/api/auth/join', { method: 'POST', body: { displayName: 'Deniz' }, headers: REMOTE });
    assert.equal(noKey.status, 403); assert.equal(noKey.data.code, 'invite_required');
    const g3 = new VirtualClient(srv.port, { name: 'Deniz', token: await guestInviteToken(srv.port, 'Deniz', REMOTE), headers: REMOTE });
    await g3.connect(); await g3.waitMsg(m => m.type === 'welcome');
    g3.ws.close();

    // The end is remembered across a restart: old guest tokens stay void.
    const srv2 = await srv.restart();
    try { assert.equal((await api(srv2, '/api/auth/verify', { token: pj.data.token })).data.ok, false); }
    finally { await srv2.stop(); }
  } finally { await srv.stop(); }
});

test('CODEV_START_CLOSED (desktop app): nobody else gets in until the host starts the session', async () => {
  const srv = await startServer({ env: { CODEV_START_CLOSED: '1' } });
  try {
    assert.equal((await api(srv, '/api/info', { headers: REMOTE })).data.sessionOpen, false);
    assert.equal((await api(srv, '/api/files/tree', { headers: REMOTE })).status, 403);
    await assert.rejects(new VirtualClient(srv.port, { name: 'X', headers: REMOTE }).connect(), e => e.status === 403);
    // The host (this machine) still works while closed.
    const ht = await hostToken(srv);
    assert.ok(ht);
    assert.equal((await api(srv, '/api/session/start', { method: 'POST', headers: REMOTE })).status, 403, 'guests cannot open it');
    assert.equal((await api(srv, '/api/session/start', { method: 'POST', token: ht })).data.open, true);
    // Open now, but still no new session (or entry) from another computer without a key.
    assert.equal((await api(srv, '/api/session/start', { method: 'POST', headers: REMOTE })).status, 401);
    assert.equal((await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'X' }, headers: REMOTE })).data.code, 'invite_required');
    await assert.rejects(new VirtualClient(srv.port, { name: 'X', headers: REMOTE }).connect(), e => e.status === 401);
    const g = new VirtualClient(srv.port, { name: 'Ece', token: await guestInviteToken(srv.port, 'Ece', REMOTE), headers: REMOTE });
    await g.connect(); await g.waitMsg(m => m.type === 'welcome');
    g.ws.close();
  } finally { await srv.stop(); }
});

test('server mode: the session cannot be ended (only sign-out) and is never closed', async () => {
  const srv = await startServer({ mode: 'server', env: { CODEV_START_CLOSED: '1' } });
  try {
    assert.equal((await api(srv, '/api/info', { headers: REMOTE })).data.sessionOpen, true);
  } finally { await srv.stop(); }
});

test('desktop app IPC: status, end-session and shutdown tell guests why they were disconnected', async () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-ipc-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-ipc-data-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = fork(path.join(root, 'server/index.js'), ['--mode', 'client'], { silent: true,
    env: { ...process.env, PORT: String(port), WORKSPACE: ws, MODE: 'client', ELECTRON: '1', CODEV_DATA_DIR: dataDir, CODEV_START_CLOSED: '1' } });
  const msgs = [];
  child.on('message', m => msgs.push(m));
  const ask = async (type, extra = {}) => {
    const id = Math.random();
    child.send({ type, id, ...extra });
    return waitFor(() => msgs.find(m => m.id === id), { message: type });
  };
  try {
    const ready = await waitFor(() => msgs.find(m => m.type === 'server-ready'), { message: 'ready' });
    const srv = { port: ready.port };
    let st = await ask('status');
    assert.equal(st.open, false); assert.equal(st.guests, 0);
    const ht = await hostToken(srv);
    await api(srv, '/api/session/start', { method: 'POST', token: ht });
    const g = new VirtualClient(srv.port, { name: 'Ece', token: await guestInviteToken(srv.port, 'Ece', REMOTE), headers: REMOTE });
    await g.connect(); await g.waitMsg(m => m.type === 'welcome');
    st = await waitFor(async () => { const s = await ask('status'); return s.guests === 1 && s; }, { message: 'guest counted' });
    assert.equal(st.open, true);
    // Tray / menu "Oturumu sonlandır".
    let closed = closeCode(g);
    const ended = await ask('end-session');
    assert.equal(ended.closed, 1); assert.equal(ended.open, false);
    assert.equal((await closed).code, 4003);
    // Quitting the app with a session open: guests hear "Host CodeV'yi kapattı".
    await api(srv, '/api/session/start', { method: 'POST', token: await hostToken(srv) });
    const g2 = new VirtualClient(srv.port, { name: 'Can', token: await guestInviteToken(srv.port, 'Can', REMOTE), headers: REMOTE });
    await g2.connect(); await g2.waitMsg(m => m.type === 'welcome');
    closed = closeCode(g2);
    child.send({ type: 'shutdown' });
    const r = await closed;
    assert.equal(r.code, 4003); assert.match(r.reason, /kapattı/);
    await waitFor(() => msgs.find(m => m.type === 'flushed'), { message: 'flushed' });
  } finally { child.kill(); }
});
