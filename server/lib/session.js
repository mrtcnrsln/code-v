// Session state of a P2P host (client mode): is the session open to guests?
//
// The host (the person at this machine) can end the session: everyone else is
// disconnected and told so, invite links are revoked, the room password is
// cleared and tokens issued before the end stop working. Until the host starts
// a new session, requests from other machines are refused. The desktop app
// starts with the session closed, so opening CodeV only to join someone else
// never exposes your own folder.
//
// The "epoch" (time of the last end) is kept in data/session.json so tokens
// from an ended session stay invalid after a restart.
const fs = require('fs');
const path = require('path');

class SessionState {
  constructor(dataDir, { open = true } = {}) {
    this.file = dataDir ? path.join(dataDir, 'session.json') : null;
    this.open = !!open;
    this.epoch = 0;
    this.endedAt = 0;
    this.endedBy = '';
    this.openedAt = this.open ? Date.now() : 0;
    // Keys (token sid) of people the host removed from this session: they
    // need a new password or invite to come back. Cleared when the session ends
    // (every guest key is void then anyway).
    this.kicked = new Set();
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Number.isFinite(d.epoch)) this.epoch = d.epoch;
      if (Array.isArray(d.kicked)) d.kicked.slice(-1000).forEach(x => typeof x === 'string' && this.kicked.add(x));
    } catch {}
  }
  save() {
    if (!this.file) return;
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify({ epoch: this.epoch, kicked: [...this.kicked] }), { mode: 0o600 }); } catch {}
  }
  kick(sid) {
    if (!sid || typeof sid !== 'string' || sid.startsWith('conn:')) return;
    this.kicked.add(sid);
    while (this.kicked.size > 1000) this.kicked.delete(this.kicked.values().next().value);
    this.save();
  }
  start() {
    if (!this.open) { this.open = true; this.openedAt = Date.now(); }
    return this.status();
  }
  end(by = '') {
    this.open = false;
    this.endedAt = Date.now();
    this.endedBy = String(by || '').slice(0, 40);
    // Strictly after every token issued so far (iatMs is in milliseconds).
    this.epoch = Math.max(this.epoch + 1, this.endedAt + 1);
    this.kicked.clear();
    this.save();
  }
  // Tokens of guests (room password / invite / open room) issued before the
  // last end are void. Accounts (local, LDAP) are not tied to a session.
  tokenValid(p) {
    if (p && p.sid && this.kicked.has(p.sid)) return false;
    if (!p || !this.epoch) return true;
    if (p.source === 'local' || p.source === 'ldap') return true;
    return Number(p.iatMs || 0) >= this.epoch;
  }
  status() {
    return { open: this.open, openedAt: this.openedAt, endedAt: this.endedAt, endedBy: this.endedBy };
  }
}

module.exports = { SessionState };
