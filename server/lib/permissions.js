// Who may change files. The host always may. Everyone else: a per-person
// override set by the host wins, then a view-only invite link (`perm: 'view'`
// in the token), then the session policy `guestsCanEdit` (default: yes). People are identified by the `sid` of their token (every token
// gets one), so the same rule covers the WebSocket (typing) and the REST API
// (create / rename / delete / replace / git).
class Permissions {
  constructor(config) {
    this.config = config;
    this.overrides = new Map();   // sid -> boolean
    this.listeners = new Set();
  }
  guestsCanEdit() { return this.config.get('guestsCanEdit') !== false; }
  canEdit({ isHost, sid, perm } = {}) {
    if (isHost) return true;
    if (sid && this.overrides.has(sid)) return this.overrides.get(sid);
    if (perm === 'view') return false;
    // An "edit" invite follows the session switch too: since 3.2.2 nearly every
    // guest comes with an invite, and "Katılanlar düzenleyebilir" off must make
    // them all view-only (per-person rights above still win).
    return this.guestsCanEdit();
  }
  set(sid, canEdit) {
    if (!sid) return;
    if (canEdit === null || canEdit === undefined) this.overrides.delete(sid);
    else this.overrides.set(sid, !!canEdit);
    this.changed();
  }
  setDefault(v) { this.config.set({ guestsCanEdit: !!v }); this.overrides.clear(); this.changed(); }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed() { this.listeners.forEach(fn => { try { fn(); } catch {} }); }

  // Express middleware for routes that change files.
  middleware(isHostRequest) {
    return (req, res, next) => {
      if (this.canEdit({ isHost: isHostRequest(req), sid: req.user?.sid, perm: req.user?.perm })) return next();
      res.status(403).json({ ok: false, readOnly: true, error: 'Bu oturumda yalnızca görüntüleme izniniz var. Düzenleme için host\'tan izin isteyin.' });
    };
  }
}
module.exports = { Permissions };
