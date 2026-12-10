// P2P host security (3.2.2): host approval ("waiting room") and network
// exposure tied to the session (desktop app listens on 127.0.0.1 only while
// no session is open).
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { startServer, waitFor } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';
import { api, remote, invite, hostToken } from './helpers/crowd.mjs';

test('host approval: a guest with a valid invite waits until the host lets them in (or not)', async () => {
  const srv = await startServer({ env: { CODEV_LOGIN_MAX: '1000' } });
  const ht = await hostToken(srv);
  const host = new VirtualClient(srv.port, { name: 'host', token: ht });
  try {
    await host.connect(); await host.waitMsg(m => m.type === 'welcome');
    // Guests cannot turn it off or see the list.
    const inv = await invite(srv, ht, { role: 'view', maxUses: 5 });
    const gt = (await api(srv, '/api/auth/invite', { method: 'POST', body: { code: inv.code, displayName: 'Erken' }, headers: remote(1) })).data.token;
    assert.ok(gt, 'without approval: key at once');
    assert.equal((await api(srv, '/api/config', { method: 'POST', body: { requireApproval: false }, token: gt, headers: remote(1) })).status, 403);
    assert.equal((await api(srv, '/api/join-requests', { token: gt, headers: remote(1) })).status, 403);

    assert.equal((await api(srv, '/api/config', { method: 'POST', body: { requireApproval: true }, token: ht })).status, 200);
    const w = (await api(srv, '/api/auth/invite', { method: 'POST', body: { code: inv.code, displayName: 'Ayse' }, headers: remote(2) })).data;
    assert.equal(w.pending, true); assert.equal(w.token, undefined);
    const req = await host.waitMsg(m => m.type === 'join_request', 'host is asked');
    assert.equal(req.request.name, 'Ayse'); assert.equal(req.request.role, 'view');
    assert.equal((await api(srv, `/api/auth/pending/${w.requestId}?s=${w.secret}`, { headers: remote(2) })).data.status, 'pending');
    assert.equal((await api(srv, `/api/auth/pending/${w.requestId}?s=wrong`, { headers: remote(2) })).data.status, 'unknown');
    assert.equal((await api(srv, '/api/join-requests', { token: ht })).data.requests.length, 1);
    assert.equal((await api(srv, `/api/join-requests/${w.requestId}`, { method: 'POST', body: { approve: true }, token: ht })).status, 200);
    await host.waitMsg(m => m.type === 'join_decided' && m.status === 'approved');
    const ok = (await api(srv, `/api/auth/pending/${w.requestId}?s=${w.secret}`, { headers: remote(2) })).data;
    assert.equal(ok.status, 'approved'); assert.ok(ok.token);
    assert.notEqual((await api(srv, `/api/auth/pending/${w.requestId}?s=${w.secret}`, { headers: remote(2) })).data.status, 'approved', 'the key is handed out once');
    const g = new VirtualClient(srv.port, { name: 'Ayse', token: ok.token, headers: remote(2) });
    await g.connect(); assert.equal((await g.waitMsg(m => m.type === 'welcome')).canEdit, false, 'invite role kept');
    await g.close();

    // Room password guests wait too; the host says no.
    await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'oda-9' }, token: ht });
    const w2 = (await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'oda-9', displayName: 'Yabanci' }, headers: remote(3) })).data;
    assert.equal(w2.pending, true);
    await api(srv, `/api/join-requests/${w2.requestId}`, { method: 'POST', body: { approve: false }, token: ht });
    const no = (await api(srv, `/api/auth/pending/${w2.requestId}?s=${w2.secret}`, { headers: remote(3) })).data;
    assert.equal(no.status, 'denied'); assert.match(no.error, /kabul etmedi/);
    // The host on this machine never waits.
    assert.ok((await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'host' } })).data.token);
    // Ending the session drops waiting requests.
    const w3 = (await api(srv, '/api/auth/join', { method: 'POST', body: { password: 'oda-9', displayName: 'Gec' }, headers: remote(4) })).data;
    await api(srv, '/api/session/end', { method: 'POST', token: ht });
    await waitFor(async () => (await api(srv, `/api/auth/pending/${w3.requestId}?s=${w3.secret}`)).data.status === 'denied', { message: 'dropped' });
  } finally { await host.close(); await srv.stop(); }
});

const lan = Object.values(os.networkInterfaces()).flat().find(a => a && a.family === 'IPv4' && !a.internal)?.address;
const reach = async (ip, port) => { try { const r = await fetch(`http://${ip}:${port}/api/info`, { signal: AbortSignal.timeout(2000) }); return r.status; } catch { return 0; } };

test('desktop app: reachable from the network only while a session is open', { skip: !lan && 'no LAN address' }, async () => {
  const srv = await startServer({ env: { CODEV_START_CLOSED: '1', CODEV_NETWORK: 'session' } });
  try {
    assert.equal(await reach('127.0.0.1', srv.port), 200, 'host always');
    assert.equal(await reach(lan, srv.port), 0, 'closed: not listening on the network at all');
    const ht = await hostToken(srv);
    const st = (await api(srv, '/api/session/start', { method: 'POST', token: ht })).data;
    assert.equal(st.network, 'open');
    await waitFor(async () => (await reach(lan, srv.port)) === 200, { message: 'network open' });
    // A guest connected over the network is cut off when the session ends.
    const inv = await invite(srv, ht, { role: 'edit', maxUses: 1 });
    const gt = (await (await fetch(`http://${lan}:${srv.port}/api/auth/invite`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: inv.code, displayName: 'LAN' }) })).json()).token;
    assert.ok(gt);
    const g = new VirtualClient(`ws://${lan}:${srv.port}`, { name: 'LAN', token: gt });
    await g.connect(); await g.waitMsg(m => m.type === 'welcome');
    const closed = new Promise(r => g.ws.once('close', code => r(code)));
    const end = (await api(srv, '/api/session/end', { method: 'POST', token: ht })).data;
    assert.equal(end.network, 'local');
    assert.equal(await closed, 4003);
    assert.equal(await reach(lan, srv.port), 0, 'closed again');
    assert.equal((await api(srv, '/api/session', {})).data.network, 'local');
  } finally { await srv.stop(); }
});
