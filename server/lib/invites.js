// Invite links: one click to join a session without the room password.
// The host chooses the role (edit / view), how long the link works and how
// many people may use it, and can revoke it at any time. Only a SHA-256 of the
// secret is stored (data/invites.json); revoking a link also signs out
// everyone who joined with it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_INVITES = 100;
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');

class InviteStore {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'invites.json');
    this.list = [];
    try { this.list = JSON.parse(fs.readFileSync(this.file, 'utf8')).filter(x => x && x.id && x.hash); } catch {}
  }
  save() {
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.list, null, 2), { mode: 0o600 }); } catch {}
  }
  // Drop links that ended more than a day ago.
  prune() {
    const cut = Date.now() - 86400000;
    this.list = this.list.filter(x => !(x.revoked && x.revokedAt < cut) && !(x.expiresAt && x.expiresAt < cut));
  }
  // space: server edition, the invite opens only that session (see lib/spaces.js).
  create({ role = 'edit', ttlHours = 24, maxUses = 0, label = '', by = '', space = '' } = {}) {
    this.prune();
    if (this.list.filter(x => !x.revoked).length >= MAX_INVITES) throw new Error('Çok fazla davet bağlantısı var; eskileri iptal edin');
    const secret = crypto.randomBytes(18).toString('base64url');
    const ttl = Math.min(Math.max(Number(ttlHours) || 0, 0), 24 * 30);
    const inv = {
      id: crypto.randomBytes(5).toString('hex'), hash: hash(secret),
      role: role === 'view' ? 'view' : 'edit',
      label: String(label || '').slice(0, 40),
      createdAt: Date.now(), createdBy: String(by || '').slice(0, 40),
      expiresAt: ttl ? Date.now() + ttl * 3600000 : 0,
      maxUses: Math.min(Math.max(parseInt(maxUses) || 0, 0), 1000), uses: 0,
    };
    if (space) inv.space = String(space);
    this.list.push(inv);
    this.save();
    return { ...this.public(inv), code: secret };
  }
  public(inv) {
    const { hash: _h, ...rest } = inv;
    return { ...rest, active: this.usable(inv) };
  }
  usable(inv) {
    return !!inv && !inv.revoked && (!inv.expiresAt || inv.expiresAt > Date.now()) && (!inv.maxUses || inv.uses < inv.maxUses);
  }
  all() { this.prune(); return this.list.map(x => this.public(x)).reverse(); }
  // Links of one session (server edition) / of the P2P session only.
  forSpace(space) { this.prune(); return this.list.filter(x => (x.space || '') === (space || '')).map(x => this.public(x)).reverse(); }
  get(id) { return this.list.find(x => x.id === id) || null; }
  revokeSpace(space) { let n = 0; this.list.forEach(inv => { if (inv.space === space && !inv.revoked) { inv.revoked = true; inv.revokedAt = Date.now(); n++; } }); if (n) this.save(); return n; }
  // Use a link: returns the invite or an error message.
  redeem(code) {
    const h = hash(code || '');
    const inv = this.list.find(x => crypto.timingSafeEqual(Buffer.from(x.hash, 'hex'), Buffer.from(h, 'hex')));
    if (!inv) return { error: 'Davet bağlantısı geçersiz' };
    if (inv.revoked) return { error: 'Bu davet bağlantısı iptal edildi' };
    if (inv.expiresAt && inv.expiresAt <= Date.now()) return { error: 'Bu davet bağlantısının süresi doldu' };
    if (inv.maxUses && inv.uses >= inv.maxUses) return { error: 'Bu davet bağlantısının kullanım hakkı doldu' };
    inv.uses++; inv.lastUsedAt = Date.now();
    this.save();
    return { invite: inv };
  }
  // A use that did not let anyone in (host said no / did not answer) is given back.
  refund(id) {
    const inv = this.list.find(x => x.id === id);
    if (!inv || inv.uses <= 0) return false;
    inv.uses--; this.save();
    return true;
  }
  revoke(id) {
    const inv = this.list.find(x => x.id === id);
    if (!inv || inv.revoked) return false;
    inv.revoked = true; inv.revokedAt = Date.now();
    this.save();
    return true;
  }
  // Ending the session revokes every link that is still open.
  revokeAll() {
    let n = 0;
    this.list.forEach(inv => { if (!inv.revoked) { inv.revoked = true; inv.revokedAt = Date.now(); n++; } });
    if (n) this.save();
    return n;
  }
  // Tokens issued for a revoked or forgotten link stop working.
  isRevoked(id) {
    if (!id) return false;
    const inv = this.list.find(x => x.id === id);
    return !inv || !!inv.revoked;
  }
}
module.exports = { InviteStore };
