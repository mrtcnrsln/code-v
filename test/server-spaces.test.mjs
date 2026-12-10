// Server edition (3.2.2): everyone signs in (local accounts or LDAP / Active
// Directory) and opens their OWN sessions on the server; members and invite
// links per session; quotas; rooms (people list, chat, terminal) per session;
// admin sees everything; deleting a session closes it for everyone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';
import { api, remote, welcome, closeCode, closeAll, sleep, waitFor } from './helpers/crowd.mjs';

const ENV = { AUTH_ENABLED: 'true', CODEV_WS_PER_MIN: '1000', CODEV_LOGIN_MAX: '1000' };

async function setup(srv, names = ['ali', 'ayse', 'veli', 'bora']) {
  const admin = (await api(srv, '/api/auth/register', { method: 'POST', body: { username: 'admin', password: 'admin-parola-1' } })).data.token;
  const t = { admin };
  for (const [i, u] of names.entries()) {
    assert.equal((await api(srv, '/api/auth/register', { method: 'POST', token: admin, body: { username: u, password: u + '-parola-1' } })).data.ok, true);
    t[u] = (await api(srv, '/api/auth/login', { method: 'POST', body: { username: u, password: u + '-parola-1' }, headers: remote(i) })).data.token;
    assert.ok(t[u], u);
  }
  return t;
}
const H = (token, ws, i = 1) => ({ token, headers: { ...remote(i), ...(ws ? { 'X-Workspace': ws } : {}) } });
const connect = async (srv, name, token, i, ws) => {
  const c = new VirtualClient(srv.port, { name, token, headers: remote(i) });
  await c.connect(); await c.waitMsg(m => m.type === 'welcome', 'welcome ' + name);
  if (ws) { c.json({ type: 'set_workspace', path: ws }); await c.waitMsg(m => m.type === 'workspace_changed' && m.workspace === ws, name + ' in session'); }
  return c;
};

test('own sessions: create, private by default, members edit/view, quota per person, admin sees all', async () => {
  const srv = await startServer({ mode: 'server', files: { 'ortak.txt': 'ortak' }, env: ENV });
  try {
    const t = await setup(srv);
    await api(srv, '/api/admin/config', { method: 'POST', token: t.admin, body: { spaceQuota: 2, sharedWorkspace: false } });
    const list0 = (await api(srv, '/api/spaces', { token: t.ali })).data;
    assert.equal(list0.canCreate, true); assert.equal(list0.quota, 2); assert.equal(list0.shared, null, 'shared workspace off');
    // Without a session a member has no workspace at all.
    assert.equal((await api(srv, '/api/files/tree', H(t.ali))).status, 403);

    const a = (await api(srv, '/api/spaces', { method: 'POST', token: t.ali, body: { name: 'Proje A' } })).data.space;
    assert.equal(a.role, 'owner'); assert.ok(fs.existsSync(path.join(a.path, 'README.md')));
    assert.ok(!a.path.startsWith(srv.workspace), 'outside the shared workspace');
    // Private: others neither list nor open it (falls back = refused, never another folder).
    assert.equal((await api(srv, '/api/spaces', { token: t.ayse })).data.spaces.length, 0);
    assert.equal((await api(srv, '/api/files/tree', H(t.ayse, a.path))).status, 403);
    assert.equal((await api(srv, '/api/files/read?path=README.md', H(t.ayse, a.path))).status, 403);
    assert.equal((await api(srv, `/api/spaces/${a.id}/members`, { method: 'POST', token: t.ayse, body: { username: 'ayse', perm: 'edit' } })).status, 404);
    const ay = await connect(srv, 'ayse', t.ayse, 2);
    assert.equal(welcome(ay).workspace, null, 'no default workspace for her');
    ay.json({ type: 'set_workspace', path: a.path });
    await ay.waitMsg(m => m.type === 'workspace_denied');
    ay.json({ type: 'open_file', path: 'README.md' });
    await ay.waitMsg(m => m.type === 'workspace_required');
    await ay.close();

    // Owner works in it.
    assert.equal((await api(srv, '/api/files/tree', H(t.ali, a.path))).data.workspace, a.path);
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'a.js', type: 'file' }, ...H(t.ali, a.path) })).status, 200);

    // Members: ayse view, veli edit.
    await api(srv, `/api/spaces/${a.id}/members`, { method: 'POST', token: t.ali, body: { username: 'ayse', perm: 'view' } });
    await api(srv, `/api/spaces/${a.id}/members`, { method: 'POST', token: t.ali, body: { username: 'veli', perm: 'edit' } });
    assert.equal((await api(srv, '/api/spaces', { token: t.ayse })).data.spaces[0].role, 'view');
    assert.equal((await api(srv, '/api/files/tree', H(t.ayse, a.path, 2))).status, 200);
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'x.js', type: 'file' }, ...H(t.ayse, a.path, 2) })).status, 403);
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'v.js', type: 'file' }, ...H(t.veli, a.path, 3) })).status, 200);
    // A member cannot manage it.
    assert.equal((await api(srv, `/api/spaces/${a.id}`, { method: 'DELETE', token: t.veli })).status, 403);
    assert.equal((await api(srv, `/api/spaces/${a.id}/members`, { method: 'POST', token: t.veli, body: { username: 'bora', perm: 'edit' } })).status, 403);

    // View-only over the socket too.
    const owner = await connect(srv, 'ali', t.ali, 1, a.path);
    const viewer = await connect(srv, 'ayse', t.ayse, 2, a.path);
    assert.equal(viewer.messages.find(m => m.type === 'workspace_changed').canEdit, false);
    await owner.open('a.js'); await viewer.open('a.js');
    viewer.doc('a.js').ytext.insert(0, 'X');
    owner.doc('a.js').ytext.insert(0, 'ok');
    await waitFor(() => viewer.text('a.js') === 'ok', { message: 'viewer sees owner' });
    await sleep(200); assert.equal(owner.text('a.js'), 'ok');
    await closeAll([owner, viewer]);

    // Quota: 2 sessions per person; admins are not limited.
    assert.equal((await api(srv, '/api/spaces', { method: 'POST', token: t.ali, body: { name: 'B' } })).status, 200);
    const third = await api(srv, '/api/spaces', { method: 'POST', token: t.ali, body: { name: 'C' } });
    assert.equal(third.status, 403); assert.match(third.data.error, /En fazla 2/);
    // Admin: sees every session; may open it.
    const all = (await api(srv, '/api/spaces', { token: t.admin })).data.spaces;
    assert.equal(all.length, 2);
    assert.equal((await api(srv, '/api/files/tree', { token: t.admin, headers: { 'X-Workspace': a.path } })).status, 200);
    // Only admins may open sessions when the admin says so.
    await api(srv, '/api/admin/config', { method: 'POST', token: t.admin, body: { spaceCreate: 'admins' } });
    assert.equal((await api(srv, '/api/spaces', { method: 'POST', token: t.bora, body: { name: 'D' } })).status, 403);
    assert.equal((await api(srv, '/api/spaces', { method: 'POST', token: t.admin, body: { name: 'Yonetici' } })).status, 200);
  } finally { await srv.stop(); }
});

test('rooms: people list, chat and terminal stay inside each session', async () => {
  const srv = await startServer({ mode: 'server', env: ENV });
  const cs = [];
  try {
    const t = await setup(srv);
    const a = (await api(srv, '/api/spaces', { method: 'POST', token: t.ali, body: { name: 'A' } })).data.space;
    const b = (await api(srv, '/api/spaces', { method: 'POST', token: t.bora, body: { name: 'B' } })).data.space;
    await api(srv, `/api/spaces/${a.id}/members`, { method: 'POST', token: t.ali, body: { username: 'veli', perm: 'edit' } });
    const ali = await connect(srv, 'ali', t.ali, 1, a.path); cs.push(ali);
    const veli = await connect(srv, 'veli', t.veli, 3, a.path); cs.push(veli);
    const bora = await connect(srv, 'bora', t.bora, 4, b.path); cs.push(bora);
    await waitFor(() => ali.messages.filter(m => m.type === 'roster').pop()?.users.length === 2, { message: 'A roster 2' });
    assert.deepEqual(ali.messages.filter(m => m.type === 'roster').pop().users.map(u => u.name).sort(), ['ali', 'veli']);
    await waitFor(() => bora.messages.filter(m => m.type === 'roster').pop()?.users.length === 1, { message: 'B roster 1' });
    ali.json({ type: 'chat', text: 'gizli A' });
    await veli.waitMsg(m => m.type === 'chat' && m.text === 'gizli A');
    await sleep(200);
    assert.ok(!bora.messages.some(m => m.type === 'chat'), 'B does not see A chat');
    // Terminal: owners only when the admin allows it (commands run on the server).
    ali.json({ type: 'terminal_run', id: 't1', cmd: 'echo merhaba' });
    assert.equal((await ali.waitMsg(m => m.type === 'terminal_done' && m.id === 't1')).code, 1);
    await api(srv, '/api/admin/config', { method: 'POST', token: t.admin, body: { spaceTerminal: true } });
    ali.json({ type: 'terminal_run', id: 't2', cmd: 'pwd' });
    await veli.waitMsg(m => m.type === 'terminal_chunk' && m.id === 't2' && m.chunk.trim() === a.path, 'shared in A, runs in A');
    await ali.waitMsg(m => m.type === 'terminal_done' && m.id === 't2' && m.code === 0);
    veli.json({ type: 'terminal_run', id: 't3', cmd: 'echo x' });
    assert.equal((await veli.waitMsg(m => m.type === 'terminal_done' && m.id === 't3')).code, 1, 'members cannot');
    await sleep(100);
    assert.ok(!bora.messages.some(m => m.id === 't2'), 'B does not see A terminal');
  } finally { await closeAll(cs); await srv.stop(); }
});

test('invite links of a session: guests see only that session; delete closes it for everyone', async () => {
  const srv = await startServer({ mode: 'server', files: { 'ortak.txt': 'ortak' }, env: ENV });
  try {
    const t = await setup(srv);
    const a = (await api(srv, '/api/spaces', { method: 'POST', token: t.ali, body: { name: 'A' } })).data.space;
    const b = (await api(srv, '/api/spaces', { method: 'POST', token: t.bora, body: { name: 'B' } })).data.space;
    const inv = (await api(srv, `/api/spaces/${a.id}/invites`, { method: 'POST', token: t.ali, body: { role: 'edit', maxUses: 2 } })).data.invite;
    assert.equal((await api(srv, `/api/spaces/${a.id}/invites`, { method: 'POST', token: t.bora, body: {} })).status, 404);
    const j = (await api(srv, '/api/auth/invite', { method: 'POST', body: { code: inv.code, displayName: 'Misafir' }, headers: remote(9) })).data;
    assert.equal(j.space, a.id);
    const g = j.token;
    // Default workspace for the guest = that session; others (shared, B) fall back to it.
    assert.equal((await api(srv, '/api/files/tree', H(g, '', 9))).data.workspace, a.path);
    assert.equal((await api(srv, '/api/files/tree', H(g, srv.workspace, 9))).data.workspace, a.path);
    assert.equal((await api(srv, '/api/files/tree', H(g, b.path, 9))).data.workspace, a.path);
    assert.equal((await api(srv, '/api/spaces', { method: 'POST', token: g, body: { name: 'x' } })).status, 403, 'guests cannot open sessions');
    const gc = await connect(srv, 'Misafir', g, 9);
    assert.equal(welcome(gc).workspace, a.path);
    gc.json({ type: 'set_workspace', path: srv.workspace });
    await gc.waitMsg(m => m.type === 'workspace_denied');
    const owner = await connect(srv, 'ali', t.ali, 1, a.path);
    // Delete: everyone inside is told (4004), the folder goes to the trash, links die.
    const codes = [closeCode(gc), closeCode(owner)];
    const del = await api(srv, `/api/spaces/${a.id}`, { method: 'DELETE', token: t.ali });
    assert.equal(del.data.ok, true); assert.equal(del.data.closed, 2); assert.equal(del.data.revoked, 1);
    for (const c of await Promise.all(codes)) assert.equal(c.code, 4004);
    assert.ok(!fs.existsSync(a.path));
    assert.equal(fs.readdirSync(path.join(srv.dataDir, 'spaces-trash')).length, 1);
    assert.equal((await api(srv, '/api/auth/verify', { token: g })).data.ok, false);
    assert.equal((await api(srv, '/api/files/tree', H(t.ali, a.path))).data.workspace, srv.workspace, 'owner falls back to the shared workspace');
    // Survives a restart.
    const srv2 = await srv.restart();
    try { assert.deepEqual((await api(srv2, '/api/spaces', { token: t.bora })).data.spaces.map(s => s.name), ['B']); }
    finally { await srv2.stop(); }
  } finally { await srv.stop(); }
});

test('disk quota per session: over the limit it turns read-only until files are deleted', async () => {
  const srv = await startServer({ mode: 'server', env: ENV });
  try {
    const t = await setup(srv, ['ali']);
    await api(srv, '/api/admin/config', { method: 'POST', token: t.admin, body: { spaceMaxMB: 1 } });
    const a = (await api(srv, '/api/spaces', { method: 'POST', token: t.ali, body: { name: 'A' } })).data.space;
    const big = 'x'.repeat(1200 * 1024);
    assert.equal((await api(srv, '/api/files/write', { method: 'POST', body: { path: 'big.txt', content: big }, ...H(t.ali, a.path) })).status, 200);
    const w = await api(srv, '/api/files/write', { method: 'POST', body: { path: 'small.txt', content: 'x' }, ...H(t.ali, a.path) });
    assert.equal(w.status, 403); assert.equal(w.data.over, true);
    assert.equal((await api(srv, '/api/spaces', { token: t.ali })).data.spaces[0].over, true);
    // Deleting still works (to get under the limit); then it is writable again.
    assert.equal((await api(srv, '/api/files/delete?path=big.txt', { method: 'DELETE', ...H(t.ali, a.path) })).status, 200);
    assert.equal((await api(srv, '/api/files/write', { method: 'POST', body: { path: 'small.txt', content: 'x' }, ...H(t.ali, a.path) })).status, 200);
    assert.equal((await api(srv, '/api/spaces', { token: t.ali })).data.spaces[0].over, false);
  } finally { await srv.stop(); }
});

test('first admin from CODEV_ADMIN_USER: nobody can grab admin by registering first', async () => {
  const srv = await startServer({ mode: 'server', env: { ...ENV, CODEV_ADMIN_USER: 'patron', CODEV_ADMIN_PASSWORD: 'patron-parola-1' } });
  try {
    const r = await api(srv, '/api/auth/register', { method: 'POST', body: { username: 'saldirgan', password: 'saldirgan-1' }, headers: remote(1) });
    assert.equal(r.status, 403, 'registration closed: an admin already exists');
    const l = await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'patron', password: 'patron-parola-1' }, headers: remote(2) });
    assert.equal(l.data.user.role, 'admin');
  } finally { await srv.stop(); }
});
