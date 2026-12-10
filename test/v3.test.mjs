// v3: invite links, shared preview (port sharing), shared terminal.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { startServer, waitFor, sleep, guestInviteToken } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

const REMOTE = { 'X-Forwarded-For': '203.0.113.9' };
async function api(srv, p, { method = 'GET', body, headers = {}, token } = {}) {
  const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, { method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const hostToken = async srv => (await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'host' } })).data.token;

test('invite links: role, expiry by uses, room password bypass, revoke signs out', async () => {
  const srv = await startServer({ files: { 'a.txt': 'hello' } });
  try {
    const ht = await hostToken(srv);
    await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'gizli-parola' }, token: ht });
    // Guests cannot manage invites.
    assert.equal((await api(srv, '/api/invites', { method: 'POST', body: {}, headers: REMOTE })).status, 401);
    const view = (await api(srv, '/api/invites', { method: 'POST', body: { role: 'view', ttlHours: 1, maxUses: 1, label: 'izleyici' }, token: ht })).data.invite;
    assert.ok(view.code && view.id); assert.equal(view.role, 'view');
    assert.equal((await api(srv, '/api/invites', { token: ht })).data.invites[0].code, undefined, 'secret never listed');
    // Wrong code / then the real one (no room password needed).
    assert.equal((await api(srv, '/api/auth/invite', { method: 'POST', body: { code: 'nope', displayName: 'x' }, headers: REMOTE })).status, 403);
    const j = await api(srv, '/api/auth/invite', { method: 'POST', body: { code: view.code, displayName: 'Ece' }, headers: REMOTE });
    assert.equal(j.data.ok, true); assert.equal(j.data.role, 'view');
    // Single use.
    assert.equal((await api(srv, '/api/auth/invite', { method: 'POST', body: { code: view.code, displayName: 'Can' }, headers: REMOTE })).status, 403);
    // View-only from the link: REST writes refused, typing ignored.
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'b.txt', type: 'file' }, token: j.data.token, headers: REMOTE })).status, 403);
    const g = new VirtualClient(srv.port, { name: 'Ece', token: j.data.token, headers: REMOTE });
    await g.connect();
    assert.equal((await g.waitMsg(m => m.type === 'welcome')).canEdit, false);
    // 3.2.2: "Katılanlar düzenleyebilir" off makes edit-link guests view-only too
    // (nearly everyone comes with a link now); on again, they can edit.
    await api(srv, '/api/config', { method: 'POST', body: { guestsCanEdit: false }, token: ht });
    const edit = (await api(srv, '/api/invites', { method: 'POST', body: { role: 'edit' }, token: ht })).data.invite;
    const je = await api(srv, '/api/auth/invite', { method: 'POST', body: { code: edit.code, displayName: 'Deniz' }, headers: REMOTE });
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'c.txt', type: 'file' }, token: je.data.token, headers: REMOTE })).status, 403);
    await api(srv, '/api/config', { method: 'POST', body: { guestsCanEdit: true }, token: ht });
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'c.txt', type: 'file' }, token: je.data.token, headers: REMOTE })).status, 200);
    // Revoke: the connected guest is closed and the token stops working.
    const closed = new Promise(r => g.ws.once('close', code => r(code)));
    const rv = await api(srv, `/api/invites/${view.id}`, { method: 'DELETE', token: ht });
    assert.equal(rv.data.ok, true);
    assert.equal(await closed, 4001);
    assert.equal((await api(srv, '/api/auth/verify', { token: j.data.token })).data.ok, false);
    assert.equal((await api(srv, '/api/auth/verify', { token: je.data.token })).data.ok, true);
  } finally { await srv.stop(); }
});

test('shared preview: proxies HTTP and WebSocket, needs a session token, unshare closes it', async () => {
  // A little "dev server" on the host machine.
  const app = http.createServer((req, res) => {
    if (req.url === '/redir') { res.writeHead(302, { Location: `http://localhost:${app.address().port}/hello` }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(`path=${req.url} host=${req.headers.host} cookie=${req.headers.cookie || ''}`);
  });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const wss = new WebSocketServer({ server: app });
  wss.on('connection', s => s.on('message', m => s.send('echo:' + m)));
  const target = app.address().port;
  const srv = await startServer();
  try {
    const ht = await hostToken(srv);
    await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'gizli-parola' }, token: ht });
    assert.ok((await api(srv, '/api/previews/detect', { token: ht })).data.ok);
    assert.equal((await api(srv, '/api/previews', { method: 'POST', body: { port: target }, headers: REMOTE })).status, 401);
    assert.equal((await api(srv, '/api/previews', { method: 'POST', body: { port: srv.port }, token: ht })).status, 400, 'own port refused');
    const p = (await api(srv, '/api/previews', { method: 'POST', body: { port: target, label: 'vite' }, token: ht })).data.preview;
    assert.ok(p.proxyPort && p.proxyPort !== target);
    const base = `http://127.0.0.1:${p.proxyPort}`;
    // No token: refused.
    assert.equal((await fetch(base + '/x')).status, 401);
    // Token in the query becomes a cookie, then the app answers through the proxy.
    const r1 = await fetch(`${base}/x?a=1&codev_token=${encodeURIComponent(ht)}`, { redirect: 'manual' });
    assert.equal(r1.status, 302); assert.equal(r1.headers.get('location'), '/x?a=1');
    const cookie = r1.headers.get('set-cookie').split(';')[0];
    const r2 = await fetch(`${base}/x?a=1`, { headers: { Cookie: cookie + '; app=1' } });
    const body = await r2.text();
    assert.match(body, /path=\/x\?a=1/); assert.match(body, new RegExp(`host=localhost:${target}`));
    assert.match(body, /cookie=app=1$/, 'own cookie not forwarded');
    const r3 = await fetch(`${base}/redir`, { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(r3.headers.get('location'), '/hello');
    // WebSocket (hot reload) through the proxy.
    const { default: WebSocket } = await import('ws');
    const ws = new WebSocket(`ws://127.0.0.1:${p.proxyPort}/hmr`, { headers: { Cookie: cookie } });
    const echo = await new Promise((res, rej) => { ws.on('open', () => ws.send('hi')); ws.on('message', m => res(String(m))); ws.on('error', rej); });
    assert.equal(echo, 'echo:hi'); ws.close();
    // Everyone gets the list.
    assert.equal((await api(srv, '/api/previews', { token: ht })).data.previews[0].port, target);
    assert.equal((await api(srv, `/api/previews/${target}`, { method: 'DELETE', token: ht })).data.ok, true);
    await sleep(100);
    await assert.rejects(fetch(base + '/x', { headers: { Cookie: cookie } }));
  } finally { await srv.stop(); wss.close(); app.close(); }
});

test('shared terminal: guests see the host command and output; can be turned off', async () => {
  const srv = await startServer();
  const host = new VirtualClient(srv.port, { name: 'host' });
  const guest = new VirtualClient(srv.port, { name: 'misafir', token: await guestInviteToken(srv.port, 'misafir', REMOTE), headers: REMOTE });
  try {
    await host.connect(); await host.waitMsg(m => m.type === 'welcome');
    await guest.connect(); await guest.waitMsg(m => m.type === 'welcome');
    host.json({ type: 'terminal_run', id: 't1', cmd: 'echo paylasilan' });
    const st = await guest.waitMsg(m => m.type === 'terminal_start' && m.id === 't1');
    assert.equal(st.by, 'host'); assert.equal(st.cmd, 'echo paylasilan');
    await guest.waitMsg(m => m.type === 'terminal_chunk' && m.id === 't1' && /paylasilan/.test(m.chunk));
    await guest.waitMsg(m => m.type === 'terminal_done' && m.id === 't1');
    // Guests still cannot run anything.
    guest.json({ type: 'terminal_run', id: 'g1', cmd: 'echo x' });
    await guest.waitMsg(m => m.type === 'terminal_done' && m.id === 'g1' && m.code === 1);
    // Host turns sharing off.
    const ht = (await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'host' } })).data.token;
    await api(srv, '/api/config', { method: 'POST', body: { shareTerminal: false }, token: ht });
    host.json({ type: 'terminal_run', id: 't2', cmd: 'echo gizli' });
    await host.waitMsg(m => m.type === 'terminal_done' && m.id === 't2');
    await sleep(200);
    assert.equal(guest.messages.some(m => m.id === 't2'), false);
  } finally { host.close(); guest.close(); await srv.stop(); }
});
