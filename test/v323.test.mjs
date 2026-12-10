// 3.2.3: join flow fixes found in the user's test round.
// - server errors shown to guests are Turkish
// - waiting for approval: guest can give up (host card goes away), requests
//   expire on a timer even when nobody polls, a one-time invite is given back
//   when the host says no / does not answer, session end says "ended"
// - awareness: a connection cannot move or rename someone else's cursor
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, waitFor, sleep } from './helpers/server.mjs';
import { api, remote, invite, hostToken, connectHost, connectGuest, guestToken } from './helpers/crowd.mjs';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';

test('guest-facing server errors are Turkish', async () => {
  const srv = await startServer({ env: { CODEV_LOGIN_MAX: '1000' } });
  try {
    const ht = await hostToken(srv);
    await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'oda-1' }, token: ht });
    const wrong = await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'yanlis', displayName: 'X' }, headers: remote(1) });
    assert.equal(wrong.status, 403); assert.equal(wrong.data.error, 'Oda parolası yanlış');
    const noPw = await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'X' }, headers: remote(1) });
    assert.match(noPw.data.error, /oda parolası istiyor/);
    const noTok = await api(srv, '/api/files/tree', { headers: remote(1) });
    assert.equal(noTok.status, 401); assert.match(noTok.data.error, /davet bağlantısı ya da oda parolası/);
    const bad = await api(srv, '/api/files/tree', { headers: remote(1), token: 'x.y.z' });
    assert.match(bad.data.error, /geçersiz/);
    // No English left in the JSON errors of the main routes.
    for (const r of [wrong, noPw, noTok, bad]) assert.doesNotMatch(r.data.error, /\b(Wrong|Unauthorized|required|invalid|Only)\b/);
  } finally { await srv.stop(); }
});

test('approval: guest gives up -> host card removed; one-time invite given back on no / cancel / expiry', async () => {
  const srv = await startServer({ env: { CODEV_LOGIN_MAX: '1000', CODEV_APPROVAL_TTL_MS: '1500' } });
  const ht = await hostToken(srv);
  const host = await connectHost(srv, ht);
  try {
    await api(srv, '/api/config', { method: 'POST', body: { requireApproval: true }, token: ht });
    const inv = await invite(srv, ht, { role: 'edit', maxUses: 1 });
    const ask = i => api(srv, '/api/auth/invite', { method: 'POST', body: { code: inv.code, displayName: 'G' + i }, headers: remote(i) });

    // 1) cancel (Vazgeç / page closed): host is told, the use comes back.
    const w1 = (await ask(1)).data; assert.equal(w1.pending, true);
    await host.waitMsg(m => m.type === 'join_request' && m.request.id === w1.requestId);
    assert.equal((await api(srv, `/api/auth/pending/${w1.requestId}/cancel?s=wrong`, { method: 'POST', headers: remote(1) })).data.ok, false, 'needs the secret');
    assert.equal((await api(srv, `/api/auth/pending/${w1.requestId}/cancel?s=${w1.secret}`, { method: 'POST', headers: remote(1) })).data.ok, true);
    await host.waitMsg(m => m.type === 'join_decided' && m.id === w1.requestId && m.status === 'cancelled');
    assert.equal((await api(srv, '/api/join-requests', { token: ht })).data.requests.length, 0);
    assert.equal((await api(srv, `/api/join-requests/${w1.requestId}`, { method: 'POST', body: { approve: true }, token: ht })).status, 404, 'late Kabul et does nothing');

    // 2) host says no: the one-time link still works for the next try.
    const w2 = (await ask(2)).data; assert.equal(w2.pending, true, 'use was given back after cancel');
    await api(srv, `/api/join-requests/${w2.requestId}`, { method: 'POST', body: { approve: false }, token: ht });
    // double click on Reddet / Kabul et: the second decision is refused
    assert.equal((await api(srv, `/api/join-requests/${w2.requestId}`, { method: 'POST', body: { approve: true }, token: ht })).status, 404);
    assert.equal((await api(srv, `/api/auth/pending/${w2.requestId}?s=${w2.secret}`, { headers: remote(2) })).data.status, 'denied');

    // 3) nobody answers and nobody polls: expires on its own, host card goes away, use given back.
    const w3 = (await ask(3)).data; assert.equal(w3.pending, true);
    await host.waitMsg(m => m.type === 'join_decided' && m.id === w3.requestId && m.status === 'expired', 'expired without polling');
    const p3 = (await api(srv, `/api/auth/pending/${w3.requestId}?s=${w3.secret}`, { headers: remote(3) })).data;
    assert.equal(p3.status, 'expired'); assert.match(p3.error, /yanıt vermedi/);

    // 4) approved: the use is kept, the link is now used up.
    const w4 = (await ask(4)).data; assert.equal(w4.pending, true);
    await api(srv, `/api/join-requests/${w4.requestId}`, { method: 'POST', body: { approve: true }, token: ht });
    assert.ok((await api(srv, `/api/auth/pending/${w4.requestId}?s=${w4.secret}`, { headers: remote(4) })).data.token);
    const used = await ask(5);
    assert.equal(used.status, 403); assert.match(used.data.error, /kullanım hakkı doldu/);

    // 5) unknown request (host restarted): a clear Turkish message.
    const unk = (await api(srv, `/api/auth/pending/abc?s=def`, { headers: remote(6) })).data;
    assert.equal(unk.status, 'unknown'); assert.match(unk.error, /artık geçerli değil/);
  } finally { await host.close(); await srv.stop(); }
});

test('approval: ending the session tells waiting guests "ended"', async () => {
  const srv = await startServer({ env: { CODEV_LOGIN_MAX: '1000' } });
  const ht = await hostToken(srv);
  try {
    await api(srv, '/api/config', { method: 'POST', body: { requireApproval: true, roomPassword: 'p-2' }, token: ht });
    const w = (await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'p-2', displayName: 'Bekleyen' }, headers: remote(1) })).data;
    assert.equal(w.pending, true);
    await api(srv, '/api/session/end', { method: 'POST', token: ht });
    const p = (await api(srv, `/api/auth/pending/${w.requestId}?s=${w.secret}`)).data;
    assert.equal(p.status, 'ended'); assert.match(p.error, /sonlandırdı/);
  } finally { await srv.stop(); }
});

// Awareness frame for `docId` carrying the given states (clientID -> state).
function awFrame(docId, states) {
  const inner = encoding.createEncoder();
  encoding.writeVarUint(inner, states.length);
  for (const [id, clock, st] of states) { encoding.writeVarUint(inner, id); encoding.writeVarUint(inner, clock); encoding.writeVarString(inner, JSON.stringify(st)); }
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, 1); encoding.writeVarString(enc, docId);
  encoding.writeVarUint8Array(enc, encoding.toUint8Array(inner));
  return encoding.toUint8Array(enc);
}

test('awareness: a guest cannot take over or rename someone else\'s cursor', async () => {
  const srv = await startServer({ files: { 'a.js': 'hello\n' } });
  const ht = await hostToken(srv);
  const host = await connectHost(srv, ht);
  const inv = await invite(srv, ht, { role: 'edit', maxUses: 5 });
  const gt = await guestToken(srv, 1, 'Misafir', { code: inv.code });
  const g = await connectGuest(srv, 1, 'Misafir', gt);
  try {
    const hh = await host.open('a.js'); const gh = await g.open('a.js');
    const hostId = hh.ydoc.clientID;
    hh.awareness.setLocalStateField('cursor', { anchor: 0 });
    await waitFor(() => gh.awareness.getStates().get(hostId)?.cursor, { message: 'guest sees host cursor' });
    // The guest forges the host's awareness id and claims to be "Host".
    const docId = g.paths.get('a.js');
    g._raw(awFrame(docId, [[hostId, 999, { user: { name: 'Host', color: '#000' }, cursor: { anchor: 3 } }]]));
    // and its own state with a fake name
    g._raw(awFrame(docId, [[777777, 1, { user: { id: 'x', name: 'Host', color: '#000' }, cursor: { anchor: 1 } }]]));
    await waitFor(() => hh.awareness.getStates().get(777777), { message: 'own state arrives' });
    await sleep(200);
    const hs = hh.awareness.getStates();
    assert.deepEqual(hs.get(hostId).cursor, { anchor: 0 }, 'host cursor untouched');
    const forged = hs.get(777777);
    assert.equal(forged.user.name, 'Misafir', 'name is the one the server knows');
    assert.notEqual(forged.user.id, 'x');
  } finally { await g.close(); await host.close(); await srv.stop(); }
});
