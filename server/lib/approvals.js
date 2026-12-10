// Host approval ("bekleme odası"), P2P host only: when the host turns on
// "Katılmadan önce onayımı iste", a guest with a valid invite link or room
// password does not get a key right away. The host sees "X wants to join"
// and lets them in or not. The guest's page asks every few seconds.
//
// Requests live in memory only (5 minutes); at most 30 wait at a time, so a
// flood of requests cannot fill memory or the host's screen.
const crypto = require('crypto');

const TTL_MS = 5 * 60 * 1000;
const MAX_PENDING = 30;

class Approvals {
  constructor({ onRequest = () => {}, onDecision = () => {} } = {}) {
    this.items = new Map();   // id -> { id, secret, name, ip, via, role, createdAt, status, token }
    this.onRequest = onRequest; this.onDecision = onDecision;
  }
  prune() {
    const now = Date.now();
    for (const [id, r] of this.items) {
      if (r.status === 'pending' && now - r.createdAt > TTL_MS) { r.status = 'expired'; this.onDecision(r); }
      if (now - r.createdAt > TTL_MS * 2) this.items.delete(id);
    }
  }
  pending() { this.prune(); return [...this.items.values()].filter(r => r.status === 'pending').map(r => this.public(r)); }
  public(r) { return { id: r.id, name: r.name, ip: r.ip, via: r.via, role: r.role, createdAt: r.createdAt }; }
  // makeToken() is called only when the host lets the person in.
  request({ name, ip, via, role, makeToken }) {
    this.prune();
    if (this.pending().length >= MAX_PENDING) return { error: 'Çok fazla bekleyen katılma isteği var; biraz sonra yeniden deneyin' };
    const r = { id: crypto.randomBytes(6).toString('hex'), secret: crypto.randomBytes(18).toString('base64url'),
      name: String(name || 'Misafir').slice(0, 32), ip: String(ip || ''), via, role: role || 'edit',
      createdAt: Date.now(), status: 'pending', makeToken, token: null };
    this.items.set(r.id, r);
    this.onRequest(this.public(r));
    return { id: r.id, secret: r.secret };
  }
  decide(id, approve) {
    this.prune();
    const r = this.items.get(String(id));
    if (!r || r.status !== 'pending') return null;
    r.status = approve ? 'approved' : 'denied';
    if (approve) r.token = r.makeToken();
    r.makeToken = null;
    this.onDecision(r);
    return this.public(r);
  }
  // Guest's page asks: status (and the key once, when approved).
  poll(id, secret) {
    this.prune();
    const r = this.items.get(String(id));
    if (!r || typeof secret !== 'string' || secret.length !== r.secret.length
      || !crypto.timingSafeEqual(Buffer.from(secret), Buffer.from(r.secret))) return { status: 'unknown' };
    if (r.status === 'approved') {
      const token = r.token; r.token = null;
      if (!token) return { status: 'used' };
      this.items.delete(r.id);
      return { status: 'approved', token, role: r.role };
    }
    return { status: r.status };
  }
  clear() { for (const r of this.items.values()) if (r.status === 'pending') { r.status = 'denied'; this.onDecision(r); } }
}

module.exports = { Approvals };
