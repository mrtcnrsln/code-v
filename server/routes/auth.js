const express = require('express');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const fs      = require('fs');
const path    = require('path');
const crypto  = require('crypto');
const { isLocalRequest } = require('../lib/security');
const { loginGuard, clientIp, tooMany } = require('../lib/ratelimit');
const { UserStore } = require('../store/users');

const DATA_DIR    = (process.env.CODEV_DATA_DIR || path.join(__dirname, '../../data'));
const SECRET_FILE = path.join(DATA_DIR, 'jwt-secret');
const WEAK_SECRETS = ['', 'codev_default_secret_change_me', 'changeme_use_random_string', 'replace_with_random_64_char_string'];
let _fileSecret = null;
// A fixed default secret would let anyone forge tokens: generate a random one
// on first start and keep it in data/jwt-secret.
function fileSecret() {
  if (_fileSecret) return _fileSecret;
  try { _fileSecret = fs.readFileSync(SECRET_FILE, 'utf-8').trim(); } catch {}
  if (!_fileSecret) {
    _fileSecret = crypto.randomBytes(48).toString('hex');
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(SECRET_FILE, _fileSecret, { mode: 0o600 }); } catch {}
  }
  return _fileSecret;
}
function getSecret(wsConfig) {
  const s = wsConfig.get('jwtSecret') || process.env.JWT_SECRET || '';
  return WEAK_SECRETS.includes(s) ? fileSecret() : s;
}
const MIN_PASSWORD = 8;

/**
 * @param {object} wsConfig
 * @param {object} [o]
 * @param {import('../lib/audit').AuditLog} [o.audit]
 * @param {UserStore} [o.users]
 */
module.exports = function(wsConfig, o = {}) {
  const router = express.Router();
  const users  = o.users || new UserStore(DATA_DIR);
  const invites = o.invites || null;
  const session = o.session || null;
  const approvals = o.approvals || null;
  // Host approval (P2P): a guest with a valid key waits until the host lets them in.
  function viaApproval(req, res, { name, via, role, payload, onNotAdmitted }) {
    if (!approvals || !remoteGuest(req) || !wsConfig.get('requireApproval')) return false;
    const r = approvals.request({ name, ip: clientIp(req), via, role, makeToken: () => makeToken(payload), onNotAdmitted });
    if (r.error) { onNotAdmitted?.(); res.status(429).json({ ok: false, error: r.error }); return true; }
    audit.log('join.waiting', { user: name, ip: clientIp(req), via });
    res.json({ ok: true, pending: true, requestId: r.id, secret: r.secret, role });
    return true;
  }
  const audit  = o.audit || { log() {} };
  const guard  = loginGuard();
  const ttl    = () => wsConfig.get('sessionTimeout') ? `${Number(wsConfig.get('sessionTimeout'))}h` : '30d';

  function makeToken(payload) {
    // sid: one id per sign-in, used for per-person edit rights (see lib/permissions.js).
    return jwt.sign({ sid: crypto.randomUUID(), ...payload, iatMs: Date.now() }, getSecret(wsConfig), { expiresIn: ttl() });
  }

  // Client mode (P2P, CodeV running on the host's own computer): there is only
  // ONE session, the host's. Nobody on another machine may start one or get in
  // with the address alone: they need the host's invite link or room password.
  const clientMode = () => wsConfig.get('mode') !== 'server';
  const remoteGuest = req => !!req && clientMode() && !isLocalRequest(req);
  const INVITE_ONLY = 'Bu oturuma yalnızca host\'un gönderdiği davet bağlantısıyla (ya da oda parolasıyla) katılabilirsiniz. '
    + 'Başka bir bilgisayarda yeni oturum başlatılamaz.';
  // A token is needed when accounts are on OR a room password is set (without
  // this the room password only guarded the UI, not the API), and in client
  // mode always for requests from other machines.
  function authRequired(req) {
    return !!wsConfig.get('authEnabled') || !!wsConfig.get('roomPassword') || remoteGuest(req);
  }
  function inviteOnly(res, ip, what) {
    audit.log('guest.denied', { ip, reason: 'invite_required', via: what });
    return res.status(403).json({ ok: false, code: 'invite_required', error: INVITE_ONLY });
  }
  // Valid signature, not revoked, and for local accounts: the account still
  // exists and its *current* role is used (a demoted admin loses rights at once).
  function verifyToken(token) {
    if (!token) return null;
    let p;
    try { p = jwt.verify(token, getSecret(wsConfig)); } catch { return null; }
    if (users.isRevoked(p)) return null;
    if (session && !session.tokenValid(p)) return null;   // issued before the host ended the session
    if (p.invite && (!invites || invites.isRevoked(p.invite))) return null;
    if (p.source === 'local') {
      const u = users.get(p.username);
      if (!u) return null;
      p.role = u.role;
    }
    return p;
  }
  function requireAuth(req, res, next) {
    const header = req.headers['authorization'];
    let token    = header?.startsWith('Bearer ') ? header.slice(7) : null;
    // <img src> cannot send headers: raw file GETs may carry ?token= instead.
    if (!token && req.method === 'GET' && req.path === '/raw' && typeof req.query.token === 'string') token = req.query.token;
    const user   = verifyToken(token);
    if (!authRequired(req)) {
      req.user = user || { username: 'guest', displayName: 'Guest', role: 'member' };
      return next();
    }
    if (!token) return res.status(401).json(remoteGuest(req) ? { error: 'Bu oturuma katılmak için davet bağlantısı ya da oda parolası gerekli', code: 'invite_required' } : { error: 'Giriş yapmanız gerekiyor' });
    if (!user) return res.status(401).json({ error: 'Oturum anahtarınız geçersiz ya da süresi dolmuş; yeniden katılın' });
    req.user = user; next();
  }
  // Host = the person at the machine running CodeV (client mode) or an admin
  // account (server mode). Only the host may run commands or change shared settings.
  function isHostRequest(req) {
    if (wsConfig.get('mode') === 'server') return req.user?.role === 'admin';
    return isLocalRequest(req) || req.user?.role === 'admin';
  }
  function requireHost(req, res, next) {
    if (isHostRequest(req)) return next();
    res.status(403).json({ error: 'Bunu yalnızca host yapabilir' });
  }
  // Optional: decode the bearer token of a public route (register by admin).
  function userOf(req) {
    const h = req.headers['authorization'];
    return h?.startsWith('Bearer ') ? verifyToken(h.slice(7)) : null;
  }
  const str = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);

  // GET /api/auth/config — public, no auth needed
  router.get('/config', (req, res) => {
    res.json({
      authEnabled:     !!wsConfig.get('authEnabled'),
      hasRoomPassword: !!(wsConfig.get('roomPassword')),
      allowGuestAccess: !!wsConfig.get('allowGuestAccess'),
      allowSelfRegister: selfRegisterOpen(),
      serverName:      wsConfig.get('serverName') || 'CodeV',
      mode:            wsConfig.get('mode') || 'client',
      // Client mode, request from another computer: only invite / room password.
      inviteOnly:      remoteGuest(req),
    });
  });

  // POST /api/auth/login
  router.post('/login', async (req, res) => {
    const ip = clientIp(req);
    if (!wsConfig.get('authEnabled')) {
      // With a room password, guests must go through /api/auth/join; only the host
      // (on this machine) may get a token without it.
      if (wsConfig.get('roomPassword') && !isLocalRequest(req)) {
        return res.status(403).json({ ok: false, error: 'Bu oturum oda parolası istiyor' });
      }
      // Client mode: an open sign-in (= "start a new session") is only for the
      // host at this computer. Guests use /join (room password) or /invite.
      if (remoteGuest(req)) return inviteOnly(res, ip, 'login');
      const displayName = str(req.body?.displayName, 32) || 'Guest';
      audit.log('login.guest', { user: displayName, ip });
      return res.json({ ok: true, token: makeToken({ username: displayName, displayName, role: 'member', source: 'guest' }), user: { displayName, role: 'member' } });
    }
    const username = str(req.body?.username, 128), password = str(req.body?.password, 1024);
    if (!username || !password) return res.status(400).json({ error: 'Kullanıcı adı ve parola gerekli' });
    const g = guard.check(req, username);
    if (!g.ok) { audit.log('login.blocked', { user: username, ip }); return tooMany(res, g.retryAfter); }

    // Try LDAP
    const ldapCfg = wsConfig.get('ldap') || {};
    if (ldapCfg.enabled) {
      try {
        const { getProvider } = require('./ldap');
        const ldapUser = await getProvider(wsConfig).authenticate(username, password);
        if (ldapUser) {
          guard.success(req, username);
          const role = ldapUser.isAdmin ? 'admin' : 'member';
          audit.log('login.ok', { user: username, ip, source: 'ldap', role, groups: ldapUser.groups?.length || 0 });
          const token = makeToken({ username, displayName: ldapUser.displayName, role, source: 'ldap' });
          return res.json({ ok: true, token, user: { username, displayName: ldapUser.displayName, role } });
        }
      } catch (e) { console.error('[auth] LDAP error:', e.message); }
    }

    // Local
    const all  = users.load();
    const user = users.get(username);
    // Compare against a dummy hash for unknown users so timing does not reveal them.
    const ok = await bcrypt.compare(password, user?.hash || '$2a$10$CwTycUXWue0Thq9StjUM0uJ8DPLKXt1FYlQ9Dk5Gd2b0iEhoqzX3e');
    if (!user?.hash || !ok) {
      guard.fail(req, username);
      audit.log('login.fail', { user: username, ip });
      return res.status(401).json({ error: 'Kullanıcı adı veya parola hatalı' });
    }
    guard.success(req, username);
    all[username].lastLogin = Date.now();
    users.save(all);
    audit.log('login.ok', { user: username, ip, source: 'local', role: user.role });
    res.json({ ok: true, token: makeToken({ username, displayName: user.displayName, role: user.role, source: 'local' }), user: { username, displayName: user.displayName, role: user.role } });
  });

  // Self sign-up: always for the very first account (it becomes admin), later
  // only when the admin allows it. Admins can always create accounts.
  function selfRegisterOpen() {
    return !!wsConfig.get('authEnabled') && (users.count() === 0 || !!wsConfig.get('allowSelfRegister'));
  }

  // POST /api/auth/register { username, password, displayName, role? (admin only) }
  router.post('/register', async (req, res) => {
    if (!wsConfig.get('authEnabled')) return res.json({ ok: true });
    const ip = clientIp(req);
    const actor = userOf(req);
    const byAdmin = actor?.role === 'admin';
    if (!byAdmin && !selfRegisterOpen()) return res.status(403).json({ ok: false, error: 'Kayıt kapalı. Hesap için bir yöneticiye başvurun.' });
    const g = guard.check(req, 'register');
    if (!byAdmin && !g.ok) return tooMany(res, g.retryAfter);
    const username = str(req.body?.username, 64), password = str(req.body?.password, 1024);
    if (!UserStore.validUsername(username)) return res.status(400).json({ error: 'Kullanıcı adı: 1-64 karakter; yalnızca harf, rakam ve . _ @ -' });
    if (password.length < MIN_PASSWORD) return res.status(400).json({ error: `Parola en az ${MIN_PASSWORD} karakter olmalı` });
    const all = users.load();
    if (all[username]) return res.status(409).json({ error: 'Bu kullanıcı adı alınmış' });
    const first = Object.keys(all).length === 0;
    const role = first ? 'admin' : (byAdmin && req.body?.role === 'admin' ? 'admin' : 'member');
    all[username] = { username, hash: await bcrypt.hash(password, 10), displayName: str(req.body?.displayName, 32) || username, role, createdAt: Date.now() };
    users.save(all);
    if (!byAdmin) guard.fail(req, 'register'); // counts sign-ups per IP
    audit.log('user.create', { user: byAdmin ? actor.username : username, target: username, role, ip, self: !byAdmin });
    const u = all[username];
    // An admin creating an account does not get logged in as that account.
    if (byAdmin) return res.json({ ok: true, user: { username, displayName: u.displayName, role } });
    res.json({ ok: true, token: makeToken({ username, displayName: u.displayName, role, source: 'local' }), user: { username, displayName: u.displayName, role } });
  });

  // POST /api/auth/join — room password gate (guests)
  router.post('/join', async (req, res) => {
    const ip = clientIp(req);
    // With accounts on, guests are only let in when the admin allows it.
    if (wsConfig.get('authEnabled') && !wsConfig.get('allowGuestAccess')) {
      return res.status(403).json({ ok: false, error: 'Misafir girişi kapalı. Lütfen hesabınızla giriş yapın.' });
    }
    const g = guard.check(req, 'join');
    if (!g.ok) { audit.log('join.blocked', { ip }); return tooMany(res, g.retryAfter); }
    const roomPw = wsConfig.get('roomPassword') || '';
    // Client mode without a room password: the address alone is not enough.
    if (!roomPw && remoteGuest(req) && !wsConfig.get('authEnabled')) return inviteOnly(res, ip, 'join');
    // If room password is set, it MUST match — even on same machine
    if (roomPw) {
      const given = crypto.createHash('sha256').update(String(req.body?.password || '')).digest();
      const want  = crypto.createHash('sha256').update(String(roomPw)).digest();
      if (!crypto.timingSafeEqual(given, want)) {
        guard.fail(req, 'join');
        audit.log('join.fail', { ip });
        return res.status(403).json({ ok: false, error: 'Oda parolası yanlış' });
      }
    }
    guard.success(req, 'join');
    const name = str(req.body?.displayName, 32) || 'Guest';
    if (viaApproval(req, res, { name, via: 'password', role: 'edit', payload: { username: name, displayName: name, role: 'member', source: 'guest' } })) return;
    audit.log('join.ok', { user: name, ip });
    res.json({ ok: true, token: makeToken({ username: name, displayName: name, role: 'member', source: 'guest' }), user: { displayName: name, role: 'member' } });
  });

  // POST /api/auth/invite { code, displayName } — join with an invite link
  // (no room password needed; the link decides edit or view-only).
  router.post('/invite', (req, res) => {
    const ip = clientIp(req);
    if (!invites) return res.status(404).json({ ok: false, error: 'Davet bağlantıları kapalı' });
    const g = guard.check(req, 'invite');
    if (!g.ok) { audit.log('invite.blocked', { ip }); return tooMany(res, g.retryAfter); }
    const r = invites.redeem(str(req.body?.code, 100));
    if (r.error) { guard.fail(req, 'invite'); audit.log('invite.fail', { ip, reason: r.error }); return res.status(403).json({ ok: false, error: r.error }); }
    guard.success(req, 'invite');
    const name = str(req.body?.displayName, 32) || 'Misafir';
    if (!r.invite.space && viaApproval(req, res, { name, via: 'invite', role: r.invite.role,
      onNotAdmitted: () => invites.refund(r.invite.id),
      payload: { username: name, displayName: name, role: 'member', source: 'invite', invite: r.invite.id, perm: r.invite.role } })) return;
    audit.log('invite.join', { user: name, ip, invite: r.invite.id, role: r.invite.role });
    res.json({ ok: true, role: r.invite.role, space: r.invite.space || undefined,
      token: makeToken({ username: name, displayName: name, role: 'member', source: 'invite', invite: r.invite.id, perm: r.invite.role, ...(r.invite.space ? { space: r.invite.space } : {}) }),
      user: { displayName: name, role: 'member' } });
  });

  const PENDING_ERR = {
    denied:    'Host katılma isteğinizi kabul etmedi',
    expired:   'Host 5 dakika içinde yanıt vermedi. Yeniden deneyebilirsiniz.',
    ended:     'Host oturumu sonlandırdı',
    cancelled: 'Katılma isteğinden vazgeçtiniz',
    used:      'Bu onay zaten kullanıldı; yeniden katılmayı deneyin',
    unknown:   'Katılma isteği artık geçerli değil (host uygulamayı yeniden başlatmış olabilir). Yeniden katılmayı deneyin.',
  };
  // GET /api/auth/pending/:id?s=secret — a waiting guest asks whether the host let them in.
  router.get('/pending/:id', (req, res) => {
    if (!approvals) return res.status(404).json({ ok: false });
    const r = approvals.poll(req.params.id, typeof req.query.s === 'string' ? req.query.s : '');
    if (r.status === 'approved') return res.json({ ok: true, status: 'approved', token: r.token, role: r.role, user: { role: 'member' } });
    res.json({ ok: r.status === 'pending', status: r.status, ...(PENDING_ERR[r.status] ? { error: PENDING_ERR[r.status] } : {}) });
  });
  // POST /api/auth/pending/:id/cancel { s } — the waiting guest gives up.
  router.post('/pending/:id/cancel', (req, res) => {
    if (!approvals) return res.status(404).json({ ok: false });
    const s = typeof req.body?.s === 'string' ? req.body.s : (typeof req.query.s === 'string' ? req.query.s : '');
    res.json({ ok: approvals.cancel(req.params.id, s) });
  });

  // GET /api/auth/verify
  router.get('/verify', (req, res) => {
    const h = req.headers['authorization'];
    const user = h?.startsWith('Bearer ') ? verifyToken(h.slice(7)) : null;
    res.json(user ? { ok: true, user } : { ok: false });
  });

  // POST /api/auth/logout — ends every session of this account (all devices)
  router.post('/logout', (req, res) => {
    const u = userOf(req);
    if (u && u.source !== 'guest') { users.revoke(u.username); audit.log('logout', { user: u.username, ip: clientIp(req) }); }
    res.json({ ok: true });
  });

  return { router, requireAuth, verifyToken, authRequired, isHostRequest, requireHost, remoteGuest, users };
};
