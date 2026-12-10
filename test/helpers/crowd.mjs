// A crowd of headless CodeV users (1 host + guests) for many-user tests.
// Guests look remote (X-Forwarded-For), so the server treats them like people
// on other computers; they get their token the same way the browser does
// (room password, invite link or an account).
import { VirtualClient } from './virtual-client.mjs';
import { waitFor, sleep } from './server.mjs';

export const remote = i => ({ 'X-Forwarded-For': `198.51.100.${10 + i}` });

export async function api(srv, p, { method = 'GET', body, headers = {}, token } = {}) {
  const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

export const hostToken = async srv => (await api(srv, '/api/auth/login', { method: 'POST', body: { displayName: 'Host' } })).data.token;

export async function invite(srv, ht, body) {
  const r = await api(srv, '/api/invites', { method: 'POST', body, token: ht });
  if (!r.data?.ok) throw new Error('invite: ' + JSON.stringify(r.data));
  return r.data.invite;
}

// Token for guest i: { password } -> /api/auth/join, { code } -> /api/auth/invite.
export async function guestToken(srv, i, name, { password, code } = {}) {
  const r = code
    ? await api(srv, '/api/auth/invite', { method: 'POST', body: { code, displayName: name }, headers: remote(i) })
    : await api(srv, '/api/auth/join', { method: 'POST', body: { password: password || '', displayName: name }, headers: remote(i) });
  if (!r.data?.token) throw Object.assign(new Error(`${name}: ${r.status} ${JSON.stringify(r.data)}`), { status: r.status, data: r.data });
  return r.data.token;
}

export async function connectGuest(srv, i, name, token, opts = {}) {
  const c = new VirtualClient(srv.port, { name, token, headers: remote(i), ...opts });
  await c.connect();
  await c.waitMsg(m => m.type === 'welcome', 'welcome ' + name);
  c.index = i;
  return c;
}

export async function connectHost(srv, token, opts = {}) {
  const c = new VirtualClient(srv.port, { name: 'Host', token, ...opts });
  await c.connect();
  await c.waitMsg(m => m.type === 'welcome', 'welcome host');
  return c;
}

export const welcome = c => c.messages.find(m => m.type === 'welcome');
export const closeCode = c => new Promise(r => { if (!c.ws || c.ws.readyState === 3) r(null); else c.ws.once('close', (code, reason) => r({ code, reason: String(reason) })); });

// Wait until every client sees the same text for `path`; returns it.
export async function converged(clients, path, { timeout = 15000 } = {}) {
  await waitFor(() => {
    const t = clients[0].text(path);
    return clients.every(c => c.doc(path)?.synced && c.text(path) === t);
  }, { timeout, message: 'convergence of ' + path });
  return clients[0].text(path);
}

export async function closeAll(clients) { await Promise.all(clients.map(c => c.close().catch(() => {}))); }

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
// Host + 3 password guests + 3 edit-invite guests + 3 view-invite guests.
export async function session(srv, opts = {}) {
  const ht = await hostToken(srv);
  await api(srv, '/api/config', { method: 'POST', body: { roomPassword: 'oda-parolasi-1' }, token: ht });
  const editInv = await invite(srv, ht, { role: 'edit', maxUses: 3, ttlHours: 1 });
  const viewInv = await invite(srv, ht, { role: 'view', maxUses: 3, ttlHours: 1 });
  const host = await connectHost(srv, ht, opts);
  const guests = [];
  const plan = [
    ['Ayse', { password: 'oda-parolasi-1' }], ['Bora', { password: 'oda-parolasi-1' }], ['Cem', { password: 'oda-parolasi-1' }],
    ['Derya', { code: editInv.code }], ['Ece', { code: editInv.code }], ['Fikret', { code: editInv.code }],
    ['Gul', { code: viewInv.code }], ['Hakan', { code: viewInv.code }], ['Irmak', { code: viewInv.code }],
  ];
  for (const [i, [name, how]] of plan.entries()) {
    const t = await guestToken(srv, i, name, how);
    const c = await connectGuest(srv, i, name, t, opts);
    c.tokenValue = t; c.viewOnly = !!how.code && how.code === viewInv.code;
    guests.push(c);
  }
  return { ht, host, guests, all: [host, ...guests], editors: [host, ...guests.filter(g => !g.viewOnly)], viewers: guests.filter(g => g.viewOnly), editInv, viewInv };
}

export { sleep, waitFor };
