// Real directory test (not part of `npm test`). Start OpenLDAP and seed it:
//   docker run -d --name codev-ldap -p 3389:389 -e LDAP_DOMAIN=example.org -e LDAP_ADMIN_PASSWORD=adminpw osixia/openldap:1.5.0
//   docker cp test/ldap/seed.ldif codev-ldap:/tmp/ && docker exec codev-ldap ldapadd -x -D cn=admin,dc=example,dc=org -w adminpw -f /tmp/seed.ldif
//   CODEV_LDAP_URL=ldap://127.0.0.1:3389 node --test test/ldap/ldap.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../helpers/server.mjs';

const URL_ = process.env.CODEV_LDAP_URL;

async function login(srv, username, password) {
  const r = await fetch(`http://127.0.0.1:${srv.port}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  return { status: r.status, data: await r.json() };
}

test('LDAP: group -> access and role, exact group match, no empty-password bind', { skip: !URL_ && 'CODEV_LDAP_URL not set' }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-data-'));
  fs.writeFileSync(path.join(dataDir, 'server-config.json'), JSON.stringify({
    authEnabled: true,
    ldap: {
      enabled: true, url: URL_, baseDN: 'dc=example,dc=org',
      bindDN: 'cn=admin,dc=example,dc=org', bindPassword: 'adminpw',
      userFilter: '(uid={{username}})', displayNameAttr: 'cn', emailAttr: 'mail',
      allowedGroups: ['codev-users'], adminGroups: ['cn=codev-admins,ou=groups,dc=example,dc=org'],
    },
  }));
  const srv = await startServer({ dataDir, mode: 'server' });
  try {
    const a = await login(srv, 'alice', 'alicepw');
    assert.equal(a.status, 200, JSON.stringify(a.data));
    assert.equal(a.data.user.role, 'admin');
    assert.equal(a.data.user.displayName, 'Alice Admin');
    const b = await login(srv, 'bob', 'bobpw');
    assert.equal(b.data.user.role, 'member');
    assert.equal((await login(srv, 'bob', 'wrong')).status, 401);
    assert.equal((await login(srv, 'carol', 'carolpw')).status, 401, 'not in an allowed group');
    assert.equal((await login(srv, 'dave', 'davepw')).status, 401, 'codev-users-old must not match codev-users');
    assert.equal((await login(srv, 'bob', ' ')).status, 401, 'blank password');
    assert.equal((await login(srv, '*', 'x')).status, 401, 'filter injection');
    // admin token works on the admin API
    const r = await fetch(`http://127.0.0.1:${srv.port}/api/admin/stats`, { headers: { Authorization: 'Bearer ' + a.data.token } });
    assert.equal(r.status, 200);
    const audit = fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf-8');
    assert.match(audit, /"event":"login.ok","user":"alice".*"source":"ldap","role":"admin"/);
    assert.doesNotMatch(audit, /alicepw|bobpw/);
  } finally { await srv.stop(); }
});

// 3.2.2 server edition: LDAP set by environment variables (Docker), LDAP
// accounts open their own sessions and add each other as members.
test('LDAP from env vars: directory accounts open own sessions, add members, admin group = admin', { skip: !URL_ && 'CODEV_LDAP_URL not set' }, async () => {
  const srv = await startServer({ mode: 'server', env: {
    LDAP_URL: URL_, LDAP_BASE_DN: 'dc=example,dc=org', LDAP_BIND_DN: 'cn=admin,dc=example,dc=org', LDAP_BIND_PASSWORD: 'adminpw',
    LDAP_USER_FILTER: '(uid={{username}})', LDAP_DISPLAY_NAME_ATTR: 'cn',
    LDAP_ALLOWED_GROUPS: 'codev-users', LDAP_ADMIN_GROUPS: 'cn=codev-admins,ou=groups,dc=example,dc=org',
  } });
  const call = async (p, { method = 'GET', token, body } = {}) => {
    const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  try {
    assert.equal((await call('/api/info')).data.authEnabled, true, 'LDAP_URL turns accounts on');
    const a = await login(srv, 'alice', 'alicepw'), b = await login(srv, 'bob', 'bobpw');
    assert.equal(a.data.user.role, 'admin'); assert.equal(b.data.user.role, 'member');
    assert.equal((await login(srv, 'carol', 'carolpw')).status, 401);
    // bindPassword never reaches clients.
    const cfg = await call('/api/admin/config', { token: a.data.token });
    assert.equal(cfg.data.config.ldap.url, URL_); assert.equal(cfg.data.config.ldap.bindPassword, undefined);
    // Bob (directory member) opens his own session; alice (admin) sees every session.
    const s = (await call('/api/spaces', { method: 'POST', token: b.data.token, body: { name: 'Bob projesi' } })).data.space;
    assert.equal(s.owner, 'bob'); assert.equal(s.ownerName, 'Bob Member');
    assert.equal((await call('/api/spaces', { token: a.data.token })).data.spaces.length, 1);
    assert.equal((await call('/api/files/tree', { token: b.data.token })).status, 200);
    assert.equal((await call(`/api/spaces/${s.id}/members`, { method: 'POST', token: b.data.token, body: { username: 'alice', perm: 'view' } })).data.ok, true);
    assert.equal((await call('/api/spaces', { token: a.data.token })).data.spaces[0].role, 'admin', 'admins keep full rights');
    // dave is in the directory but not in codev-users: no account, so no session.
    assert.equal((await login(srv, 'dave', 'davepw')).status, 401);
  } finally { await srv.stop(); }
});
