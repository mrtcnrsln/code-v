const express = require('express');
const os      = require('os');
const path    = require('path');
const bcrypt  = require('bcryptjs');
const { UserStore } = require('../store/users');
const { clientIp } = require('../lib/ratelimit');

/**
 * Admin API (server mode). Everything here needs an admin account.
 * @param {object} wsConfig
 * @param {object} o
 * @param {UserStore} o.users
 * @param {import('../lib/audit').AuditLog} o.audit
 * @param {import('../lib/metrics').Metrics} [o.metrics]
 * @param {object} [o.collab]  { kick(userId), kickUser(username), sessions() }
 */
module.exports = function(wsConfig, o = {}) {
  const router = express.Router();
  const users  = o.users || new UserStore(process.env.CODEV_DATA_DIR || path.join(__dirname, '../../data'));
  const audit  = o.audit || { log() {}, read: () => [] };
  const collab = o.collab || {};
  const sessions = () => (collab.sessions ? collab.sessions() : (wsConfig.get('_activeSessions') || []));
  const who = req => ({ user: req.user?.username, ip: clientIp(req) });

  router.use((req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Giriş yapmanız gerekiyor' });
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Bunu yalnızca yönetici yapabilir' });
    next();
  });
  // Only change actions are audited; reads are not.
  const target = req => {
    const u = req.params.username;
    if (!UserStore.validUsername(u)) return null;
    return u;
  };

  // GET /api/admin/stats — server metrics
  router.get('/stats', (req, res) => {
    const uptime = process.uptime();
    const mem    = process.memoryUsage();
    const cpus   = os.cpus();
    res.json({
      ok: true,
      uptime,
      uptimeHuman: formatUptime(uptime),
      memory: { used: Math.round(mem.heapUsed / 1048576), total: Math.round(mem.heapTotal / 1048576), rss: Math.round(mem.rss / 1048576) },
      cpu: { model: cpus[0]?.model || 'Unknown', cores: cpus.length, load: os.loadavg() },
      system: { platform: os.platform(), arch: os.arch(), hostname: os.hostname(),
        freemem: Math.round(os.freemem() / 1048576), totalmem: Math.round(os.totalmem() / 1048576) },
      users: users.count(),
      sessions: sessions().length,
      version: require('../../package.json').version,
      mode: wsConfig.get('mode') || 'server',
      nodeVersion: process.version,
    });
  });

  // GET /api/admin/metrics — samples of the last hour (every 10 s)
  router.get('/metrics', (req, res) => {
    res.json({ ok: true, samples: o.metrics ? o.metrics.samples : [] });
  });

  // GET /api/admin/audit?limit=200&event=login&user=x
  router.get('/audit', (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 200, 2000);
    res.json({ ok: true, entries: audit.read({ limit, event: req.query.event || undefined, user: req.query.user || undefined }) });
  });

  // GET /api/admin/users — list all users
  router.get('/users', (req, res) => {
    const list = Object.values(users.load()).map(u => ({
      username: u.username, displayName: u.displayName, role: u.role,
      createdAt: u.createdAt, lastLogin: u.lastLogin || null,
    }));
    res.json({ ok: true, users: list });
  });

  // POST /api/admin/users/:username/role  { role }
  router.post('/users/:username/role', (req, res) => {
    const name = target(req);
    const all = users.load();
    const u = name && all[name];
    if (!u) return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
    const role = req.body?.role === 'admin' ? 'admin' : 'member';
    if (name === req.user.username && role !== 'admin') return res.status(400).json({ error: 'Kendi yönetici yetkinizi kaldıramazsınız' });
    u.role = role;
    users.save(all);
    // Existing tokens keep working (role is re-read on every request), but open
    // editor connections carry the old host rights: reconnect them.
    collab.kickUser?.(name, 'role_changed');
    audit.log('user.role', { ...who(req), target: name, role });
    res.json({ ok: true });
  });

  // DELETE /api/admin/users/:username
  router.delete('/users/:username', (req, res) => {
    const name = target(req);
    if (name === req.user.username) return res.status(400).json({ error: 'Kendi hesabınızı silemezsiniz' });
    const all = users.load();
    if (!name || !all[name]) return res.status(404).json({ error: 'Bulunamadı' });
    delete all[name];
    users.save(all);
    users.revoke(name);
    collab.kickUser?.(name, 'deleted');
    audit.log('user.delete', { ...who(req), target: name });
    res.json({ ok: true });
  });

  // POST /api/admin/users/:username/reset-password  { newPassword }
  router.post('/users/:username/reset-password', async (req, res) => {
    const pw = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (pw.length < 8) return res.status(400).json({ error: 'Parola en az 8 karakter olmalı' });
    const name = target(req);
    const all = users.load();
    if (!name || !all[name]) return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
    all[name].hash = await bcrypt.hash(pw, 10);
    users.save(all);
    users.revoke(name);            // signed-in devices must log in again
    collab.kickUser?.(name, 'password_reset');
    audit.log('user.password_reset', { ...who(req), target: name });
    res.json({ ok: true });
  });

  // GET /api/admin/sessions — active editor connections
  router.get('/sessions', (req, res) => {
    const list = sessions();
    res.json({ ok: true, sessions: list, count: list.length });
  });

  // POST /api/admin/kick/:userId { signOut } — disconnect one connection;
  // signOut also invalidates that person's tokens so they cannot reconnect.
  router.post('/kick/:userId', (req, res) => {
    const s = sessions().find(x => x.id === req.params.userId);
    if (!s) return res.status(404).json({ ok: false, error: 'Oturum bulunamadı' });
    if (req.body?.signOut && s.username) users.revoke(s.username);
    const n = req.body?.signOut && s.username ? (collab.kickUser?.(s.username, 'kicked') || 0) : (collab.kick?.(s.id, 'kicked') ? 1 : 0);
    audit.log('admin.kick', { ...who(req), target: s.username || s.name, session: s.id, signOut: !!req.body?.signOut });
    res.json({ ok: true, closed: n });
  });

  // GET /api/admin/config — server config without secrets
  router.get('/config', (req, res) => {
    const cfg = { ...wsConfig.get() };
    for (const k of Object.keys(cfg)) if (k.startsWith('_')) delete cfg[k];
    delete cfg.jwtSecret; delete cfg.roomPassword;
    if (cfg.ldap) { cfg.ldap = { ...cfg.ldap }; delete cfg.ldap.bindPassword; }
    cfg.hasRoomPassword = !!wsConfig.get('roomPassword');
    res.json({ ok: true, config: cfg });
  });

  // POST /api/admin/config — update server config
  router.post('/config', (req, res) => {
    const b = req.body || {};
    const update = {};
    if (typeof b.serverName === 'string') update.serverName = b.serverName.slice(0, 64);
    for (const k of ['authEnabled', 'allowGuestAccess', 'allowSelfRegister']) if (b[k] !== undefined) update[k] = !!b[k];
    if (b.maxUsers !== undefined) update.maxUsers = Math.max(0, parseInt(b.maxUsers) || 0);
    if (b.sessionTimeout !== undefined) update.sessionTimeout = Math.max(0, parseInt(b.sessionTimeout) || 0); // hours, 0 = 30 days
    // Own sessions (server edition): quota per person, disk per session, who may open them.
    if (b.spaceQuota !== undefined) update.spaceQuota = Math.min(1000, Math.max(0, parseInt(b.spaceQuota) || 0));
    if (b.spaceMaxMB !== undefined) update.spaceMaxMB = Math.min(1024 * 1024, Math.max(0, parseInt(b.spaceMaxMB) || 0));
    if (b.spaceCreate !== undefined) update.spaceCreate = b.spaceCreate === 'admins' ? 'admins' : 'all';
    for (const k of ['sharedWorkspace', 'spaceTerminal']) if (b[k] !== undefined) update[k] = !!b[k];
    wsConfig.set(update);
    audit.log('config.change', { ...who(req), keys: Object.keys(update).join(',') });
    res.json({ ok: true });
  });

  // POST /api/admin/config/room-password
  router.post('/config/room-password', (req, res) => {
    const pw = typeof req.body?.password === 'string' ? req.body.password : '';
    wsConfig.set('roomPassword', pw);
    audit.log('config.room_password', { ...who(req), set: !!pw });
    res.json({ ok: true });
  });

  return router;
};

function formatUptime(seconds) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return d > 0 ? `${d} g ${h} sa ${m} dk` : h > 0 ? `${h} sa ${m} dk` : `${m} dk ${s} sn`;
}
