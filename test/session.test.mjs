// Session features: view-only guests (WS + REST), per-person edit rights,
// notes with replies / resolve / delete, host kick and summon, chat flood
// limit, autosave "written" events with automatic history snapshots,
// quick-open file list and git file content.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, waitFor, sleep, guestInviteToken } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

const REMOTE = { 'X-Forwarded-For': '203.0.113.7' };
async function api(srv, p, { method = 'GET', body, headers = {}, token } = {}) {
  const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, { method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
// Guests on other computers join with an invite (the address alone is refused since 3.2.2).
const guestToken = (srv, name) => guestInviteToken(srv.port, name, REMOTE);

test('view-only guests: edits ignored, REST refused; host grants one person edit rights', async () => {
  // Room-password guests: no invite role, so the session policy decides.
  const srv = await startServer({ files: { 'a.txt': 'hello' }, env: { ROOM_PASSWORD: 'oda-1' } });
  const hostTok = (await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'host' } })).data.token;
  const host = new VirtualClient(srv.port, { name: 'host', token: hostTok });
  const pwToken = async name => (await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'oda-1', displayName: name }, headers: REMOTE })).data.token;
  const tokA = await pwToken('ayse'), tokB = await pwToken('bora');
  const A = new VirtualClient(srv.port, { name: 'ayse', token: tokA, headers: REMOTE });
  const B = new VirtualClient(srv.port, { name: 'bora', token: tokB, headers: REMOTE });
  try {
    await host.connect(); await host.waitMsg(m => m.type === 'welcome');
    await A.connect(); assert.equal((await A.waitMsg(m => m.type === 'welcome')).canEdit, true);
    await B.connect(); await B.waitMsg(m => m.type === 'welcome');
    await host.open('a.txt'); await A.open('a.txt'); await B.open('a.txt');

    host.json({ type: 'set_guests_can_edit', value: false });
    await A.waitMsg(m => m.type === 'permissions' && m.canEdit === false, 'A read-only');
    const roster = await host.waitMsg(m => m.type === 'roster' && m.guestsCanEdit === false);
    assert.equal(roster.users.find(u => u.name === 'ayse').canEdit, false);

    A.doc('a.txt').ytext.insert(0, 'X');           // ignored by the server
    host.doc('a.txt').ytext.insert(5, '!');
    await waitFor(() => B.text('a.txt') === 'hello!', { message: 'B gets host edit' });
    await sleep(300);
    assert.equal(B.text('a.txt'), 'hello!');
    assert.equal(host.text('a.txt'), 'hello!');
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'n.txt', type: 'file' }, token: tokA, headers: REMOTE })).status, 403);
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'n.txt', type: 'file' }, headers: REMOTE })).status, 401);   // no token
    assert.equal((await api(srv, '/api/files/tree', { token: tokA, headers: REMOTE })).status, 200);   // reading still works

    // Host gives Bora edit rights; Ayşe stays view-only.
    const bid = roster.users.find(u => u.name === 'bora').id;
    host.json({ type: 'set_permission', userId: bid, canEdit: true });
    await B.waitMsg(m => m.type === 'permissions' && m.canEdit === true, 'B can edit');
    B.doc('a.txt').ytext.insert(0, '>');
    await waitFor(() => host.text('a.txt') === '>hello!', { message: 'B edit accepted' });
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'b.txt', type: 'file' }, token: tokB, headers: REMOTE })).status, 200);
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'c.txt', type: 'file' }, token: tokA, headers: REMOTE })).status, 403);
    // A guest cannot change permissions.
    A.json({ type: 'set_guests_can_edit', value: true });
    await sleep(200);
    assert.equal((await api(srv, '/api/files/create', { method: 'POST', body: { path: 'c.txt', type: 'file' }, token: tokA, headers: REMOTE })).status, 403);
  } finally { await host.close(); await A.close(); await B.close(); await srv.stop(); }
});

test('notes: replies, resolve, delete only by author or host', async () => {
  const srv = await startServer({ files: { 'n.js': 'a\nb\nc\n' } });
  const host = new VirtualClient(srv.port, { name: 'host' });
  const A = new VirtualClient(srv.port, { name: 'ayse', token: await guestToken(srv, 'ayse'), headers: REMOTE });
  const B = new VirtualClient(srv.port, { name: 'bora', token: await guestToken(srv, 'bora'), headers: REMOTE });
  try {
    for (const c of [host, A, B]) { await c.connect(); await c.waitMsg(m => m.type === 'welcome'); await c.open('n.js'); }
    A.json({ type: 'comment', path: 'n.js', line: 2, text: 'bu satır?' });
    const note = await B.waitMsg(m => m.type === 'comment' && m.text === 'bu satır?');
    assert.equal(note.canDelete, false);
    assert.equal((await A.waitMsg(m => m.type === 'comment' && m.id === note.id)).canDelete, true);
    B.json({ type: 'comment', path: 'n.js', parentId: note.id, text: 'evet' });
    const reply = await A.waitMsg(m => m.type === 'comment' && m.parentId === note.id);
    assert.equal(reply.line, 2);
    B.json({ type: 'comment_resolve', id: note.id });
    await A.waitMsg(m => m.type === 'comment' && m.id === note.id && m.resolved === true && m.resolvedBy === 'bora');
    B.json({ type: 'comment_delete', id: note.id });           // not B's note: ignored
    await sleep(200);
    assert.ok(!A.messages.some(m => m.type === 'comment_deleted'));
    A.json({ type: 'comment_delete', id: note.id });
    const del = await host.waitMsg(m => m.type === 'comment_deleted');
    assert.deepEqual(del.ids.sort(), [note.id, reply.id].sort());
    // persisted without the deleted notes
    await waitFor(() => { try { return !fs.readFileSync(path.join(srv.dataDir, 'comments.json'), 'utf-8').includes(note.id); } catch { return false; } }, { message: 'persisted' });
  } finally { for (const c of [host, A, B]) await c.close(); await srv.stop(); }
});

test('host kick and summon; guests cannot; chat flood limit', async () => {
  const srv = await startServer({ files: { 's.txt': 'x' } });
  const host = new VirtualClient(srv.port, { name: 'host' });
  const A = new VirtualClient(srv.port, { name: 'ayse', token: await guestToken(srv, 'ayse'), headers: REMOTE });
  const B = new VirtualClient(srv.port, { name: 'bora', token: await guestToken(srv, 'bora'), headers: REMOTE });
  try {
    for (const c of [host, A, B]) { await c.connect(); await c.waitMsg(m => m.type === 'welcome'); }
    await host.open('s.txt');
    host.json({ type: 'summon' });
    const s = await A.waitMsg(m => m.type === 'summon');
    assert.equal(s.file, 's.txt');
    const roster = await host.waitMsg(m => m.type === 'roster' && m.users.length === 3);
    const bid = roster.users.find(u => u.name === 'bora').id, hid = roster.users.find(u => u.name === 'host').id;
    A.json({ type: 'kick', userId: hid });
    await sleep(200);
    assert.equal(host.ws.readyState, 1);
    let closed = null; B.ws.on('close', (code, reason) => { closed = { code, reason: String(reason) }; });
    host.json({ type: 'kick', userId: bid });
    await waitFor(() => closed, { message: 'B kicked' });
    assert.equal(closed.code, 4001);
    for (let i = 0; i < 25; i++) A.json({ type: 'chat', text: 'spam ' + i });
    await A.waitMsg(m => m.type === 'chat_throttled');
    await sleep(200);
    assert.equal(host.messages.filter(m => m.type === 'chat').length, 20);
  } finally { for (const c of [host, A, B]) await c.close(); await srv.stop(); }
});

test('autosave sends "written" and takes automatic history snapshots', async () => {
  const srv = await startServer({ files: { 'h.txt': 'v0' }, env: { CODEV_AUTO_SNAPSHOT_MS: '1' } });
  const A = new VirtualClient(srv.port, { name: 'ayse' });
  try {
    await A.connect(); await A.waitMsg(m => m.type === 'welcome');
    await A.open('h.txt');
    A.doc('h.txt').ytext.insert(2, '-1');
    await A.waitMsg(m => m.type === 'written', 'written');
    A.json({ type: 'get_versions', path: 'h.txt' });
    const v = await A.waitMsg(m => m.type === 'versions' && m.versions.length);
    assert.match(v.versions[0].author, /ayse \(otomatik\)/);
  } finally { await A.close(); await srv.stop(); }
});

test('quick-open file list and git file content at HEAD', async () => {
  const srv = await startServer({ files: { 'src/a.js': '1', 'node_modules/x/y.js': '', '.env': 'K=1', 'README.md': '#' } });
  try {
    const l = (await api(srv, '/api/files/list')).data;
    assert.deepEqual(l.files.sort(), ['.env', 'README.md', 'src/a.js']);
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: srv.workspace });
    execFileSync('git', ['add', '-A'], { cwd: srv.workspace }); execFileSync('git', ['commit', '-qm', 'i'], { cwd: srv.workspace, env });
    fs.writeFileSync(path.join(srv.workspace, 'src/a.js'), '2');
    const sh = (await api(srv, '/api/git/show?file=src/a.js')).data;
    assert.deepEqual([sh.ok, sh.content, sh.exists], [true, '1', true]);
    assert.equal((await api(srv, '/api/git/show?file=new.js')).data.exists, false);
    assert.equal((await api(srv, '/api/git/show?file=src/a.js&ref=--output=x')).status, 400);
    assert.equal((await api(srv, '/api/git/show?file=../../etc/passwd')).status, 400);
  } finally { await srv.stop(); }
});

test('invite addresses, guest preferences stay personal, symlinked folders in the tree', async () => {
  const srv = await startServer({ files: { 'real/x.txt': 'x' } });
  try {
    fs.symlinkSync(path.join(srv.workspace, 'real'), path.join(srv.workspace, 'linked'));
    const hostTok = (await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'host' } })).data.token;
    const guestTok = await guestToken(srv, 'misafir');
    const info = await api(srv, '/api/share-info', { token: guestTok, headers: REMOTE });
    assert.equal(info.status, 200);
    assert.ok(Array.isArray(info.data.urls));
    assert.equal(info.data.isHost, false);
    // A guest's editor preference must not change the shared config.
    const before = (await api(srv, '/api/config', { token: hostTok })).data.fontSize;
    const r = await api(srv, '/api/config', { method: 'POST', body: { fontSize: 30 }, token: guestTok, headers: REMOTE });
    assert.equal(r.data.ignored, true);
    assert.equal((await api(srv, '/api/config', { token: hostTok })).data.fontSize, before);
    const tree = await api(srv, '/api/files/tree', { token: hostTok });
    const l = tree.data.items.find(i => i.name === 'linked');
    assert.equal(l.type, 'dir'); assert.equal(l.link, true);
  } finally { await srv.stop(); }
});
