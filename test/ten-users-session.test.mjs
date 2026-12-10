// Ten people in one session: host controls (kick, summon, rights), chat,
// notes, invite links, ending the session and joining another one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers/server.mjs';
import { api, session, invite, guestToken, connectGuest, welcome, closeCode, converged, closeAll, sleep, waitFor, remote } from './helpers/crowd.mjs';

const ENV = { CODEV_WS_PER_MIN: '1000', CODEV_LOGIN_MAX: '1000' };
const FILES = { 'shared.js': 'line1\nline2\nline3\nline4\nline5\n', 'other.js': 'x\n' };
const last = (c, type) => c.messages.filter(m => m.type === type).pop();

test('host controls: kick (and the kicked person cannot come back with the same key), summon, guests cannot use host controls', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    const [ayse, bora] = s.guests;
    // Guests try host-only messages: nothing happens.
    const cem = s.guests[2];
    bora.json({ type: 'kick', userId: welcome(cem).id });
    bora.json({ type: 'set_permission', userId: welcome(cem).id, canEdit: false });
    bora.json({ type: 'set_guests_can_edit', value: false });
    bora.json({ type: 'summon' });
    bora.json({ type: 'update_config', config: { roomPassword: '' } });
    await sleep(300);
    assert.equal(cem.ws.readyState, 1, 'not kicked by a guest');
    assert.ok(!cem.messages.some(m => m.type === 'permissions'), 'rights unchanged');
    assert.ok(!s.guests.some(g => g.messages.some(m => m.type === 'summon')), 'no summon from a guest');
    assert.equal(last(bora, 'config_ack').denied, true);
    assert.equal((await api(srv, '/api/info')).data.hasRoomPassword, true);

    // Summon: everyone else is asked to follow the host, with the host's file.
    await s.host.open('shared.js');
    s.host.json({ type: 'summon' });
    await waitFor(() => s.guests.every(g => g.messages.some(m => m.type === 'summon')), { message: 'summon reaches 9' });
    for (const g of s.guests) { const m = last(g, 'summon'); assert.equal(m.userId, welcome(s.host).id); assert.equal(m.file, 'shared.js'); }

    // Kick Ayse.
    const closed = closeCode(ayse);
    s.host.json({ type: 'kick', userId: welcome(ayse).id });
    assert.equal((await closed).code, 4001);
    await waitFor(() => s.all.filter(c => c !== ayse).every(c => (last(c, 'roster')?.users.length) === 9), { message: 'roster 9' });
    assert.ok(bora.messages.some(m => m.type === 'chat_sys' && /Ayse/.test(m.text)));
    // Same key again: refused (she needs a new password or invite from the host).
    await assert.rejects(connectGuest(srv, 0, 'Ayse', ayse.tokenValue), /401/);
    assert.equal((await api(srv, '/api/files/tree', { token: ayse.tokenValue, headers: remote(0) })).status, 401);
    // Others are not affected.
    assert.equal((await api(srv, '/api/files/tree', { token: bora.tokenValue, headers: remote(1) })).status, 200);
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('chat: 10 people write at once; everyone gets every message in the same order; flood is throttled', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv, { maxDelayMs: 15 });
  try {
    await Promise.all(s.all.map(async c => { for (let n = 0; n < 5; n++) { c.json({ type: 'chat', text: `${c.name}-${n}` }); await sleep(3); } }));
    await waitFor(() => s.all.every(c => c.messages.filter(m => m.type === 'chat').length === 50), { message: '50 chat messages each' });
    const order = c => c.messages.filter(m => m.type === 'chat').map(m => m.text).join('|');
    for (const c of s.all) assert.equal(order(c), order(s.host), c.name);
    // Viewers may chat too.
    assert.ok(order(s.host).includes('Irmak-4'));
    // Flood: 25 more messages at once from one person; 20 per 10 s go through
    // (5 were sent above), the rest are refused.
    const g = s.guests[1];
    for (let n = 0; n < 25; n++) g.json({ type: 'chat', text: 'spam' + n });
    await waitFor(() => g.messages.filter(m => m.type === 'chat_throttled').length === 10, { message: 'throttled' });
    await sleep(200);
    assert.equal(s.host.messages.filter(m => m.type === 'chat' && m.text.startsWith('spam')).length, 15);
    // Somebody who joins later gets the history (last 100).
    const late = await connectGuest(srv, 30, 'Late', await guestToken(srv, 30, 'Late', { password: 'oda-parolasi-1' }));
    assert.equal(welcome(late).chatHistory.length, 65);
    await late.close();
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('notes: 10 people add notes and replies at once, notes follow their lines, only the author or host deletes', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    for (const c of s.all) await c.open('shared.js');
    await Promise.all(s.all.map((c, k) => c.json({ type: 'comment', path: 'shared.js', line: (k % 5) + 1, text: `not ${c.name}` })));
    await waitFor(() => s.all.every(c => c.messages.filter(m => m.type === 'comment').length >= 10), { message: '10 notes each' });
    const notes = s.host.messages.filter(m => m.type === 'comment');
    const ayseNote = notes.find(m => m.text === 'not Ayse');
    // Replies from three people.
    for (const c of s.guests.slice(3, 6)) c.json({ type: 'comment', path: 'shared.js', parentId: ayseNote.id, text: 're ' + c.name });
    await waitFor(() => s.host.messages.filter(m => m.type === 'comment' && m.parentId === ayseNote.id).length === 3, { message: 'replies' });
    // Lines above are inserted by someone else: notes move down for everyone.
    s.guests[0].doc('shared.js').ytext.insert(0, 'new1\nnew2\n');
    await converged(s.all, 'shared.js');
    const reopen = s.guests[4];
    reopen.json({ type: 'close_file', path: 'shared.js' }); await sleep(50);
    reopen.paths.delete('shared.js'); reopen.messages.length = 0;
    await reopen.open('shared.js');
    const fc = await reopen.waitMsg(m => m.type === 'file_comments', 'file_comments');
    assert.equal(fc.comments.find(m => m.id === ayseNote.id).line, ayseNote.line + 2);
    // Bora cannot delete Ayse's note; Ayse can not delete Bora's; the host can delete any.
    const boraNote = notes.find(m => m.text === 'not Bora');
    s.guests[1].json({ type: 'comment_delete', id: ayseNote.id });
    await sleep(200);
    assert.ok(!s.host.messages.some(m => m.type === 'comment_deleted'));
    s.host.json({ type: 'comment_delete', id: boraNote.id });
    await waitFor(() => s.all.every(c => c.messages.some(m => m.type === 'comment_deleted' && m.ids.includes(boraNote.id))), { message: 'deleted for all' });
    // A note flood is throttled like chat.
    const g = s.guests[2];
    for (let n = 0; n < 40; n++) g.json({ type: 'comment', path: 'shared.js', line: 1, text: 'flood' + n });
    await sleep(500);
    const got = s.host.messages.filter(m => m.type === 'comment' && /^flood/.test(m.text)).length;
    assert.ok(got <= 20, `flood limited (${got})`);
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('invite links: time limit, use limit, revoke signs out only that link\'s people', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    // ~1 second link.
    const short = await invite(srv, s.ht, { role: 'edit', ttlHours: 0.0003 });
    await sleep(1300);
    const r = await api(srv, '/api/auth/invite', { method: 'POST', body: { code: short.code, displayName: 'Late' }, headers: remote(40) });
    assert.equal(r.status, 403); assert.match(r.data.error, /süresi doldu/);
    // Revoke the view link: its 3 people are closed with 4001, everyone else stays.
    const codes = s.viewers.map(closeCode);
    const rv = await api(srv, `/api/invites/${s.viewInv.id}`, { method: 'DELETE', token: s.ht });
    assert.equal(rv.data.closed, 3);
    for (const c of await Promise.all(codes)) assert.equal(c.code, 4001);
    await sleep(200);
    for (const c of [s.host, ...s.guests.filter(g => !g.viewOnly)]) assert.equal(c.ws.readyState, 1, c.name);
    for (const v of s.viewers) assert.equal((await api(srv, '/api/auth/verify', { token: v.tokenValue })).data.ok, false);
    // Listing shows uses.
    const list = (await api(srv, '/api/invites', { token: s.ht })).data.invites;
    assert.equal(list.find(i => i.id === s.editInv.id).uses, 3);
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('end the session with 9 guests, start a new one, guests join again; one guest goes to another session', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const other = await startServer({ files: { 'baska.js': 'baska\n' }, env: ENV });
  const s = await session(srv);
  try {
    for (const c of s.all) await c.open('shared.js');
    await Promise.all(s.editors.map((c, k) => { c.doc('shared.js').ytext.insert(0, `E${k}\n`); }));
    await converged(s.all, 'shared.js');
    const codes = s.all.map(closeCode);
    const end = await api(srv, '/api/session/end', { method: 'POST', token: s.ht });
    assert.equal(end.data.ok, true); assert.equal(end.data.closed, 9);
    for (const c of await Promise.all(codes)) assert.equal(c.code, 4003);
    // Edits are on disk, links and password are gone, old keys are dead.
    const disk = (await import('node:fs')).readFileSync(srv.workspace + '/shared.js', 'utf8');
    for (let k = 0; k < s.editors.length; k++) assert.ok(disk.includes(`E${k}\n`), 'E' + k);
    const info = (await api(srv, '/api/info')).data;
    assert.equal(info.sessionOpen, false);
    for (const g of s.guests) assert.equal((await api(srv, '/api/auth/verify', { token: g.tokenValue })).data.ok, false, g.name);
    assert.equal((await api(srv, '/api/invites', { token: await (await import('./helpers/crowd.mjs')).hostToken(srv) })).data.invites.filter(i => !i.revoked).length, 0);
    // While closed, guests get 403 for everything.
    assert.equal((await api(srv, '/api/files/tree', { headers: remote(1) })).status, 403);
    assert.equal((await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'oda-parolasi-1', displayName: 'x' }, headers: remote(1) })).status, 403);
    // One guest joins another session meanwhile.
    const otherHt = await (await import('./helpers/crowd.mjs')).hostToken(other);
    const awayInv = await invite(other, otherHt, { role: 'edit', maxUses: 1 });
    const away = await connectGuest(other, 1, 'Bora', await guestToken(other, 1, 'Bora', { code: awayInv.code }));
    await away.open('baska.js'); assert.equal(away.text('baska.js'), 'baska\n');
    // Host starts again with a new password; 5 guests come back.
    const ht2 = await (await import('./helpers/crowd.mjs')).hostToken(srv);
    assert.equal((await api(srv, '/api/session/start', { method: 'POST', token: ht2 })).data.open, true);
    await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'yeni-parola-2' }, token: ht2 });
    assert.equal((await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'oda-parolasi-1', displayName: 'x' }, headers: remote(1) })).status, 403, 'old password');
    const back = [];
    for (let i = 0; i < 5; i++) back.push(await connectGuest(srv, i, 'G' + i, await guestToken(srv, i, 'G' + i, { password: 'yeni-parola-2' })));
    for (const c of back) await c.open('shared.js');
    await converged(back, 'shared.js');
    assert.equal(back[0].text('shared.js'), disk);
    await closeAll([...back, away]);
  } finally { await closeAll(s.all); await srv.stop(); await other.stop(); }
});

// 3.2.2 regression: on the host's own computer (client mode) there is exactly
// ONE session. Nobody who only knows the address can start another one or get
// in without the host's invite link / room password (server-side, every door).
test('client mode, 10 people, no room password: nobody else can start a session or get in without an invite', async () => {
  const os = await import('node:os'), fs = await import('node:fs'), path = await import('node:path');
  const WebSocket = (await import('ws')).default;
  const { hostToken, connectHost } = await import('./helpers/crowd.mjs');
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-elsewhere-'));
  const srv = await startServer({ files: FILES, env: ENV });
  const ht = await hostToken(srv);
  const host = await connectHost(srv, ht);
  const editInv = await invite(srv, ht, { role: 'edit', maxUses: 5 });
  const viewInv = await invite(srv, ht, { role: 'view', maxUses: 4 });
  const guests = [];
  const wsOpen = (url, headers) => new Promise(r => { const w = new WebSocket(url, { headers }); w.on('open', () => { w.close(); r(101); }); w.on('unexpected-response', (_, res) => r(res.statusCode)); w.on('error', () => r(0)); });
  try {
    for (let i = 0; i < 9; i++) {
      const code = i < 5 ? editInv.code : viewInv.code, name = 'G' + i, h = remote(i);
      // Before the invite: the address alone opens no door.
      const login = await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: name }, headers: h });
      assert.equal(login.status, 403, name + ' login'); assert.equal(login.data.code, 'invite_required');
      const join = await api(srv, '/api/auth/join', { method: 'POST', body: { displayName: name }, headers: h });
      assert.equal(join.status, 403, name + ' join'); assert.equal(join.data.code, 'invite_required');
      assert.equal((await api(srv, '/api/files/tree', { headers: h })).status, 401, name + ' REST');
      assert.equal((await api(srv, '/api/session/start', { method: 'POST', headers: h })).status, 401, name + ' start');
      assert.equal(await wsOpen(`ws://127.0.0.1:${srv.port}/`, h), 401, name + ' ws');
      assert.equal(await wsOpen(`ws://127.0.0.1:${srv.port}/lsp?lang=typescript`, h), 401, name + ' lsp');
      const cfg = (await api(srv, '/api/auth/config', { headers: h })).data;
      assert.equal(cfg.inviteOnly, true);
      // With the invite: in the host's session, but still no new session.
      const t = await guestToken(srv, i, name, { code });
      const c = await connectGuest(srv, i, name, t);
      guests.push(c);
      assert.equal(welcome(c).isHost, false);
      assert.equal(welcome(c).workspace, srv.workspace, 'same (only) session');
      assert.equal((await api(srv, '/api/session/start', { method: 'POST', token: t, headers: h })).status, 403);
      assert.equal((await api(srv, '/api/session/end', { method: 'POST', token: t, headers: h })).status, 403);
      assert.equal((await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'ele-gecir' }, token: t, headers: h })).status, 403);
      assert.equal((await api(srv, '/api/invites', { method: 'POST', body: { role: 'edit' }, token: t, headers: h })).status, 403);
      const of = await api(srv, '/api/files/open-folder', { method: 'POST', body: { path: elsewhere }, token: t, headers: h });
      assert.notEqual(of.status, 200, name + ' open-folder');
      const tree = await api(srv, '/api/files/tree', { token: t, headers: { ...h, 'X-Workspace': elsewhere } });
      assert.equal(tree.data.workspace, srv.workspace);
      c.json({ type: 'set_workspace', path: elsewhere });
      await c.waitMsg(m => m.type === 'workspace_denied', name + ' workspace denied');
    }
    // Host keeps the one session with all 9 guests; nobody became host.
    await waitFor(() => last(host, 'roster')?.users?.length === 10, { message: 'roster 10' });
    assert.equal(last(host, 'roster').users.filter(u => u.isHost).length, 1);
    assert.equal((await api(srv, '/api/info')).data.hasRoomPassword, false);
    for (const c of [host, ...guests]) await c.open('shared.js');
    guests[0].doc('shared.js').ytext.insert(0, 'X');
    await converged([host, ...guests], 'shared.js');
    // The host (this computer) can still sign in and open its own session.
    assert.ok((await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'Host' } })).data.token);
  } finally { await closeAll([host, ...guests]); await srv.stop(); }
});

test('server mode is not affected: accounts sign in from other computers', async () => {
  const srv = await startServer({ mode: 'server', env: { ...ENV, AUTH_ENABLED: 'true' } });
  try {
    const reg = await api(srv, '/api/auth/register', { method: 'POST', body: { username: 'admin', password: 'admin-parola-1' }, headers: remote(1) });
    assert.ok(reg.data.token, JSON.stringify(reg.data));
    const lg = await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'admin-parola-1' }, headers: remote(2) });
    assert.ok(lg.data.token);
    assert.equal((await api(srv, '/api/auth/config', { headers: remote(2) })).data.inviteOnly, false);
  } finally { await srv.stop(); }
});
