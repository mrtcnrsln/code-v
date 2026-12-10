// Ten people in one session at the same time: 1 host + 9 guests with mixed
// rights (room password, edit invite, view-only invite). Headless clients over
// the real WebSocket and Yjs protocol (see helpers/crowd.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './helpers/server.mjs';
import { api, session, welcome, converged, closeAll, rng, sleep, waitFor, remote, connectGuest } from './helpers/crowd.mjs';

const ENV = { CODEV_WS_PER_MIN: '1000', CODEV_LOGIN_MAX: '1000' };
const FILES = { 'shared.js': 'function main() {\n  return 0;\n}\n', 'a.txt': 'A\n', 'b.txt': 'B\n', 'c.txt': 'C\n', 'notes.md': '# Notes\n' };

test('10 users: roles, roster and who may edit', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    assert.equal(welcome(s.host).isHost, true);
    for (const g of s.guests) {
      assert.equal(welcome(g).isHost, false, g.name);
      assert.equal(welcome(g).canEdit, !g.viewOnly, g.name);
    }
    // Everyone sees the same roster of 10.
    await waitFor(() => s.all.every(c => (c.messages.filter(m => m.type === 'roster').pop()?.users.length) === 10), { message: 'roster 10' });
    const roster = s.host.messages.filter(m => m.type === 'roster').pop().users;
    assert.equal(roster.filter(u => u.isHost).length, 1);
    assert.equal(roster.filter(u => !u.canEdit).length, 3);
    // Invites are used up (3 uses each).
    assert.equal((await api(srv, '/api/auth/invite', { method: 'POST', body: { code: s.viewInv.code, displayName: 'X' }, headers: remote(20) })).status, 403);
    assert.equal((await api(srv, '/api/auth/invite', { method: 'POST', body: { code: s.editInv.code, displayName: 'X' }, headers: remote(20) })).status, 403);
    // Wrong room password: refused.
    assert.equal((await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'yanlis', displayName: 'X' }, headers: remote(21) })).status, 403);
    // A guest without any token cannot connect at all.
    await assert.rejects(connectGuest(srv, 22, 'NoToken', ''), /401/);
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('10 users type at the same time: same line, same file, different files; everything converges and reaches the disk', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv, { maxDelayMs: 40 });
  try {
    for (const c of s.all) await c.open('shared.js');
    // Same position: everyone inserts 30 characters at the start of line 2.
    const r = rng(7);
    await Promise.all(s.editors.map(async (c, k) => {
      const mark = String.fromCharCode(65 + k);
      for (let n = 0; n < 30; n++) {
        const h = c.doc('shared.js');
        const t = h.text(); const at = t.indexOf('\n') + 1;
        h.ytext.insert(at, mark);
        await sleep(Math.floor(r() * 15));
      }
    }));
    let text = await converged(s.all, 'shared.js');
    for (let k = 0; k < s.editors.length; k++) assert.equal(text.split(String.fromCharCode(65 + k)).length - 1, 30, 'letter ' + k);
    assert.ok(text.startsWith('function main() {\n'));
    assert.ok(text.endsWith('  return 0;\n}\n'));

    // Random edits everywhere in the file (inserts and deletes), 60 per editor.
    await Promise.all(s.editors.map(async (c, k) => {
      const rr = rng(100 + k);
      for (let n = 0; n < 60; n++) {
        const h = c.doc('shared.js'); const len = h.ytext.length;
        if (rr() < 0.7 || len < 20) h.ytext.insert(Math.floor(rr() * (len + 1)), `<${k}:${n}>`);
        else { const at = Math.floor(rr() * (len - 3)); h.ytext.delete(at, 1 + Math.floor(rr() * 3)); }
        await sleep(Math.floor(rr() * 10));
      }
    }));
    text = await converged(s.all, 'shared.js');

    // Different files: each editor writes in its own file, the viewers watch all.
    const own = ['a.txt', 'b.txt', 'c.txt', 'notes.md'];
    for (const c of s.all) for (const f of own) await c.open(f);
    await Promise.all(s.editors.map(async (c, k) => {
      const f = own[k % own.length];
      for (let n = 0; n < 20; n++) { const h = c.doc(f); h.ytext.insert(h.ytext.length, `${c.name}${n};`); await sleep(5); }
    }));
    const texts = {};
    for (const f of own) texts[f] = await converged(s.all, f);
    s.editors.forEach((c, k) => assert.equal(texts[own[k % own.length]].split(c.name).length - 1, 20, c.name));

    // Autosave writes exactly the shared text to disk.
    await waitFor(() => ['shared.js', ...own].every(f => fs.readFileSync(path.join(srv.workspace, f), 'utf8') === s.host.text(f)), { timeout: 8000, message: 'disk' });
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('view-only guests cannot change anything (typing, save, discard, restore, REST, git, replace)', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    for (const c of s.all) await c.open('shared.js');
    const before = s.host.text('shared.js');
    const v = s.viewers[0];
    // Typing: the server ignores the update; nobody else sees it.
    v.doc('shared.js').ytext.insert(0, 'HACK ');
    await sleep(400);
    for (const c of [s.host, ...s.guests.filter(g => g !== v)]) assert.equal(c.text('shared.js'), before, c.name);
    assert.equal(fs.readFileSync(path.join(srv.workspace, 'shared.js'), 'utf8'), FILES['shared.js']);
    // Save / discard / restore: refused.
    for (const type of ['save', 'discard', 'restore_version']) {
      v.messages.length = 0;
      v.json({ type, path: 'shared.js', version: 1 });
      await v.waitMsg(m => m.type === 'read_only', type);
    }
    // REST: every changing call is refused with 403.
    const H = { ...remote(6) };
    const calls = [
      ['/api/files/write', 'POST', { path: 'shared.js', content: 'x' }],
      ['/api/files/create', 'POST', { path: 'new.txt', type: 'file' }],
      ['/api/files/rename', 'POST', { oldPath: 'a.txt', newPath: 'z.txt' }],
      ['/api/files/delete?path=a.txt', 'DELETE'],
      ['/api/search/replace', 'POST', { query: 'return', replacement: 'x', files: ['shared.js'] }],
      ['/api/git/init', 'POST', {}],
      ['/api/git/commit', 'POST', { message: 'x' }],
    ];
    for (const [p, method, body] of calls) {
      const r = await api(srv, p, { method, body, token: v.tokenValue, headers: H });
      assert.equal(r.status, 403, `${method} ${p} -> ${r.status}`);
    }
    assert.ok(fs.existsSync(path.join(srv.workspace, 'a.txt')));
    // Reading still works.
    assert.equal((await api(srv, '/api/files/read?path=shared.js', { token: v.tokenValue, headers: H })).status, 200);
    // The host's own text is untouched after the viewer's attempt.
    assert.equal(s.host.text('shared.js'), before);
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('host takes edit rights away while a guest is typing: no ghost text, everyone converges', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    for (const c of s.all) await c.open('shared.js');
    const g = s.guests[0];   // Ayse, edits through the room password
    let typing = true;
    const loop = (async () => { let n = 0; while (typing) { g.doc('shared.js').ytext.insert(0, 'g' + (n++ % 10)); await sleep(3); } })();
    await sleep(150);
    s.host.json({ type: 'set_permission', userId: welcome(g).id, canEdit: false });
    await g.waitMsg(m => m.type === 'permissions' && m.canEdit === false, 'perm off');
    await sleep(100); typing = false; await loop;
    await sleep(300);
    // The guest's view must match everyone else's (edits the server refused are rolled back).
    await converged(s.all, 'shared.js', { timeout: 5000 }).catch(e => { console.log('DBG', JSON.stringify(g.text('shared.js').slice(0,80)), JSON.stringify(s.host.text('shared.js').slice(0,80)), g.doc('shared.js').synced, g.messages.filter(m=>m.type==='doc_reset').length); throw e; });
    const frozen = s.host.text('shared.js');
    // Rights come back: nothing refused earlier reappears later.
    s.host.json({ type: 'set_permission', userId: welcome(g).id, canEdit: true });
    await g.waitMsg(m => m.type === 'permissions' && m.canEdit === true, 'perm on');
    g.drop(); await sleep(100); await g.reconnect();
    await sleep(300);
    assert.equal(s.host.text('shared.js'), frozen, 'no ghost text after rights return');
    g.doc('shared.js').ytext.insert(0, 'OK ');
    await waitFor(() => s.host.text('shared.js').startsWith('OK '), { message: 'guest edits again' });
    await converged(s.all, 'shared.js');
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('offline: 4 users keep typing without a connection, then come back; nothing lost or doubled', async () => {
  let srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv, { maxDelayMs: 20 });
  try {
    for (const c of s.all) await c.open('shared.js');
    const off = s.editors.slice(1, 5);
    off.forEach(c => c.drop());
    // Offline people and online people type at the same time.
    for (const [k, c] of s.editors.entries()) {
      const h = c.doc('shared.js');
      // at a line start, so no insert lands inside another person's marker
      for (let n = 0; n < 15; n++) h.ytext.insert(h.text().indexOf('\n') + 1, `{${k}.${n}}\n`);
    }
    await sleep(300);
    for (const c of off) await c.reconnect();
    const text = await converged(s.all, 'shared.js');
    for (let k = 0; k < s.editors.length; k++) for (let n = 0; n < 15; n++) assert.equal(text.split(`{${k}.${n}}`).length - 1, 1, `{${k}.${n}}`);

    // Server restart while two people are offline with edits: their text is rebased, not doubled.
    const two = s.editors.slice(1, 3);
    two.forEach(c => c.drop());
    two.forEach((c, k) => c.doc('shared.js').ytext.insert(0, `[restart${k}]`));
    await waitFor(() => fs.readFileSync(path.join(srv.workspace, 'shared.js'), 'utf8') === s.host.text('shared.js'), { message: 'flushed' });
    const rest = s.all.filter(c => !two.includes(c));
    rest.forEach(c => c.drop());
    srv = await srv.restart();
    for (const c of s.all) c.port = srv.port;
    // The host is back first and types; the late offline people must not wipe it.
    await s.host.reconnect();
    s.host.doc('shared.js').ytext.insert(0, '[host-after-restart]\n');
    for (const c of s.all.slice(1)) await c.reconnect();
    const after = await converged(s.all, 'shared.js');
    assert.equal(after.split('[host-after-restart]').length - 1, 1, 'host edit kept');
    for (let k = 0; k < 2; k++) assert.equal(after.split(`[restart${k}]`).length - 1, 1, 'restart' + k);
    for (let k = 0; k < s.editors.length; k++) assert.equal(after.split(`{${k}.0}`).length - 1, 1);
  } finally { await closeAll(s.all); await srv.stop(); }
});
