// Server mode with 10 accounts (1 admin + 9 members): roles, admin panel,
// user limit, kick/sign-out, and limits for many people behind one IP.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';
import { api, remote, welcome, closeCode, converged, closeAll, sleep, waitFor } from './helpers/crowd.mjs';

const pkg = JSON.parse((await import('node:fs')).readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

async function accounts(srv) {
  const root = (await api(srv, '/api/auth/register', { method: 'POST', body: { username: 'root', password: 'rootpass1', displayName: 'Yonetici' } })).data.token;
  const members = [];
  for (let i = 1; i <= 9; i++) {
    const u = 'uye' + i;
    assert.equal((await api(srv, '/api/auth/register', { method: 'POST', token: root, body: { username: u, password: 'parola-' + i + 'xx' } })).data.ok, true);
    const t = (await api(srv, '/api/auth/login', { method: 'POST', body: { username: u, password: 'parola-' + i + 'xx' }, headers: remote(i) })).data.token;
    assert.ok(t, u);
    members.push({ u, t, i });
  }
  return { root, members };
}
const connect = async (srv, name, token, i) => {
  const c = new VirtualClient(srv.port, { name, token, headers: i === undefined ? {} : remote(i) });
  await c.connect(); await c.waitMsg(m => m.type === 'welcome', 'welcome ' + name); return c;
};

test('server mode: admin + 9 members edit together; admin panel sees 10; member rights; role change; user limit', async () => {
  const srv = await startServer({ mode: 'server', files: { 'team.js': 'start\n' }, env: { AUTH_ENABLED: 'true', CODEV_WS_PER_MIN: '1000', CODEV_LOGIN_MAX: '1000' } });
  const clients = [];
  try {
    const { root, members } = await accounts(srv);
    const admin = await connect(srv, 'Yonetici', root);
    clients.push(admin);
    for (const m of members) { m.c = await connect(srv, m.u, m.t, m.i); clients.push(m.c); }
    assert.equal(welcome(admin).isHost, true);
    for (const m of members) assert.equal(welcome(m.c).isHost, false);
    // Everyone types.
    for (const c of clients) await c.open('team.js');
    await Promise.all(clients.map(async (c, k) => { for (let n = 0; n < 10; n++) { c.doc('team.js').ytext.insert(0, `${k}.${n};`); await sleep(2); } }));
    const text = await converged(clients, 'team.js');
    assert.equal(text.split(';').length - 1, 100);
    // Admin panel.
    const sess = await api(srv, '/api/admin/sessions', { token: root });
    assert.equal(sess.data.count, 10);
    assert.deepEqual(new Set(sess.data.sessions.map(x => x.username)).size, 10);
    const stats = await api(srv, '/api/admin/stats', { token: root });
    assert.equal(stats.data.sessions, 10); assert.equal(stats.data.users, 10);
    assert.equal(stats.data.version, pkg.version, 'stats show the real version');
    assert.ok((await api(srv, '/api/admin/audit?limit=50', { token: root })).data.entries.some(e => e.event === 'ws.connect'));
    // Members: no admin API, no terminal, no shared settings.
    const m1 = members[0];
    assert.equal((await api(srv, '/api/admin/sessions', { token: m1.t, headers: remote(1) })).status, 403);
    assert.equal((await api(srv, '/api/invites', { token: m1.t, headers: remote(1) })).status, 403);
    m1.c.json({ type: 'terminal_run', id: 'm', cmd: 'echo x' });
    await m1.c.waitMsg(m => m.type === 'terminal_done' && m.id === 'm' && m.code === 1, 'member terminal refused');
    // Promote member 2: their connection is closed, after reconnecting they are host.
    const m2 = members[1];
    const closed = closeCode(m2.c);
    assert.equal((await api(srv, `/api/admin/users/${m2.u}/role`, { method: 'POST', token: root, body: { role: 'admin' } })).data.ok, true);
    await closed;
    m2.c = await connect(srv, m2.u, m2.t, m2.i); clients.push(m2.c);
    assert.equal(welcome(m2.c).isHost, true, 'promoted member is host now');
    // User limit 10: an 11th member is refused, an admin still gets in.
    await api(srv, '/api/admin/config', { method: 'POST', token: root, body: { maxUsers: 10 } });
    await api(srv, '/api/auth/register', { method: 'POST', token: root, body: { username: 'uye10', password: 'parola-10xx' } });
    const t10 = (await api(srv, '/api/auth/login', { method: 'POST', body: { username: 'uye10', password: 'parola-10xx' }, headers: remote(10) })).data.token;
    await assert.rejects(connect(srv, 'uye10', t10, 10), /503/);
    const admin2 = await connect(srv, 'Yonetici2', root); clients.push(admin2);
    // Kick with sign-out: that member is closed and cannot come back with the old token.
    const m3 = members[2];
    const c3 = closeCode(m3.c);
    const sid = (await api(srv, '/api/admin/sessions', { token: root })).data.sessions.find(x => x.username === m3.u).id;
    assert.equal((await api(srv, `/api/admin/kick/${sid}`, { method: 'POST', token: root, body: { signOut: true } })).data.closed, 1);
    assert.ok((await c3).code >= 4000);
    await assert.rejects(connect(srv, m3.u, m3.t, m3.i), /401/);
  } finally { await closeAll(clients); await srv.stop(); }
});

test('10 people behind one IP (office NAT): all join, and all get back in after a server restart', async () => {
  // Default connection limit (60 per minute per IP), no TRUST_PROXY: every
  // connection comes from 127.0.0.1 like 10 laptops behind one router.
  let srv = await startServer({ files: { 'a.js': 'x\n' } });
  const people = [];
  try {
    for (let i = 0; i < 10; i++) { const c = new VirtualClient(srv.port, { name: 'p' + i }); await c.connect(); await c.open('a.js'); people.push(c); }
    srv = await srv.restart();
    people.forEach(c => { c.port = srv.port; });
    // Like the browser: retry with backoff until back (1 s, 1.6 s, 2.6 s ...).
    const started = Date.now();
    await Promise.all(people.map(async c => {
      for (let n = 1; ; n++) {
        try { await c.reconnect(); return; } catch (e) { if (Date.now() - started > 30000) throw e; await sleep(Math.min(15000, 1000 * 1.6 ** n)); }
      }
    }));
    assert.ok(Date.now() - started < 10000, 'everyone back within 10 s');
    people[0].doc('a.js').ytext.insert(0, 'ok ');
    await converged(people, 'a.js');
  } finally { await closeAll(people); await srv.stop(); }
});
