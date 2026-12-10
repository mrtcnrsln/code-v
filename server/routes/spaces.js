// Server edition: "Oturumlarım" — open your own sessions on the server, add
// members (accounts, also LDAP / Active Directory) and invite links, delete.
// Admins see and manage every session. See lib/spaces.js for the rules.
const express = require('express');

module.exports = function spaceRoutes({ spaces, invites, audit, collab, clientIp, workspace, config }) {
  const router = express.Router();
  const who = req => ({ user: req.user?.username, ip: clientIp(req) });
  const fail = (res, e) => res.status(e.status || 400).json({ ok: false, error: e.message });
  const accountOnly = (req, res, next) => {
    if (!req.user || req.user.source === 'guest' || req.user.source === 'invite' || !config.get('authEnabled'))
      return res.status(403).json({ ok: false, error: 'Oturum açmak için hesabınızla giriş yapın' });
    next();
  };
  // Session + the caller's role in it (404 for people who are not in it, so ids cannot be probed).
  const load = (manage) => (req, res, next) => {
    const s = spaces.get(req.params.id);
    const role = s && spaces.roleOf(s, req.user);
    if (!s || !role) return res.status(404).json({ ok: false, error: 'Oturum bulunamadı' });
    if (manage && role !== 'owner' && role !== 'admin') return res.status(403).json({ ok: false, error: 'Bunu yalnızca oturumun sahibi ya da yönetici yapabilir' });
    req.space = s; req.spaceRole = role; next();
  };
  // Everyone connected to a session (its folder).
  const peopleIn = s => [...collab.clients.values()].filter(c => c.workspace && spaces.byPath(c.workspace)?.id === s.id);

  router.get('/', (req, res) => {
    const u = req.user;
    const list = spaces.listFor(u).map(x => ({ ...x, online: peopleIn(spaces.get(x.id)).length }));
    res.json({ ok: true, spaces: list,
      canCreate: spaces.canCreate(u), quota: spaces.quota(), owned: u?.username ? spaces.countOwned(u.username) : 0,
      maxMB: spaces.maxBytes() / 1048576,
      shared: spaces.sharedAllowed(u) ? { path: workspace, name: config.get('serverName') ? `${config.get('serverName')} — ortak alan` : 'Ortak çalışma alanı' } : null });
  });

  router.post('/', accountOnly, (req, res) => {
    try {
      const s = spaces.create(req.user, { name: req.body?.name });
      audit.log('space.create', { ...who(req), space: s.id, name: s.name });
      res.json({ ok: true, space: spaces.public(s, 'owner') });
    } catch (e) { fail(res, e); }
  });

  router.patch('/:id', load(true), (req, res) => {
    try { spaces.rename(req.space, req.body?.name); audit.log('space.rename', { ...who(req), space: req.space.id }); res.json({ ok: true, space: spaces.public(req.space, req.spaceRole) }); }
    catch (e) { fail(res, e); }
  });

  router.delete('/:id', load(true), (req, res) => {
    const s = req.space;
    let closed = 0;
    peopleIn(s).forEach(c => { if (collab.kick(c.id, 'Bu oturum silindi', 4004)) closed++; });
    try { collab.docs.closeUnder(spaces.pathOf(s), 'deleted', { flush: true }); } catch {}
    const revoked = invites.revokeSpace(s.id);
    spaces.remove(s);
    audit.log('space.delete', { ...who(req), space: s.id, name: s.name, closed, invites: revoked });
    res.json({ ok: true, closed, revoked });
  });

  // Members: { username, perm: 'edit' | 'view' | 'none' }
  router.post('/:id/members', load(true), (req, res) => {
    try {
      const perm = req.body?.perm;
      spaces.setMember(req.space, req.body?.username, perm);
      audit.log('space.member', { ...who(req), space: req.space.id, target: String(req.body?.username || '').slice(0, 128), perm });
      // Someone removed (or made view-only) who is connected right now: apply at once.
      peopleIn(req.space).forEach(c => {
        if (c.user?.username !== req.body?.username || c.user?.space) return;
        if (perm !== 'edit' && perm !== 'view') collab.kick(c.id, 'Bu oturumdan çıkarıldınız', 4001);
      });
      collab.permissionsChanged?.();
      res.json({ ok: true, space: spaces.public(req.space, req.spaceRole) });
    } catch (e) { fail(res, e); }
  });

  router.post('/:id/transfer', load(true), (req, res) => {
    if (req.user?.role !== 'admin') return res.status(403).json({ ok: false, error: 'Sahipliği yalnızca yönetici devreder' });
    const to = String(req.body?.username || '').trim().slice(0, 128);
    if (!to) return res.status(400).json({ ok: false, error: 'Kullanıcı adı gerekli' });
    spaces.transfer(req.space, to);
    audit.log('space.transfer', { ...who(req), space: req.space.id, target: to });
    res.json({ ok: true, space: spaces.public(req.space, req.spaceRole) });
  });

  // Invite links for people without an account: they see only this session.
  router.get('/:id/invites', load(true), (req, res) => res.json({ ok: true, invites: invites.forSpace(req.space.id) }));
  router.post('/:id/invites', load(true), (req, res) => {
    try {
      const b = req.body || {};
      const inv = invites.create({ role: b.role, ttlHours: b.ttlHours, maxUses: b.maxUses, label: b.label, by: req.user?.displayName || req.user?.username, space: req.space.id });
      audit.log('invite.create', { ...who(req), invite: inv.id, role: inv.role, space: req.space.id });
      res.json({ ok: true, invite: inv });
    } catch (e) { fail(res, e); }
  });
  router.delete('/:id/invites/:iid', load(true), (req, res) => {
    const inv = invites.get(String(req.params.iid));
    if (!inv || inv.space !== req.space.id) return res.status(404).json({ ok: false, error: 'Bulunamadı' });
    invites.revoke(inv.id);
    let closed = 0;
    collab.clients.forEach(c => { if (c.user?.invite === inv.id && collab.kick(c.id, 'Davet bağlantısı iptal edildi')) closed++; });
    audit.log('invite.revoke', { ...who(req), invite: inv.id, space: req.space.id, closed });
    res.json({ ok: true, closed });
  });

  return router;
};
