// Server edition: every signed-in person can open their OWN sessions
// ("oturum" = a project folder on the server) and invite others to them.
//
//   - A session has an owner, members (accounts: local or LDAP/AD) with edit
//     or view rights, and invite links for people without an account.
//   - Its folder lives under CODEV_SPACES_DIR (default: <data>/spaces), outside
//     the shared workspace, so nobody reaches it through another folder.
//   - Quotas: sessions per person (spaceQuota), disk per session (spaceMaxMB:
//     over the limit the session turns read-only until files are deleted).
//   - Admins see and manage every session (admin panel > Oturumlar).
//
// Kept in <data>/spaces.json. Deleting a session moves its folder to
// <data>/spaces-trash (recoverable by the administrator).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isInside, norm } = require('./security');

const NAME_MAX = 60;
const ID_RE = /^[a-z0-9]{10}$/;

class SpaceStore {
  constructor(dataDir, { dir, config } = {}) {
    this.file = path.join(dataDir, 'spaces.json');
    this.dir = path.resolve(dir || process.env.CODEV_SPACES_DIR || path.join(dataDir, 'spaces'));
    this.trash = path.join(dataDir, 'spaces-trash');
    this.config = config || { get() { return undefined; } };
    this.spaces = new Map();
    this.sizeCache = new Map();   // id -> { at, bytes }
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      (Array.isArray(raw) ? raw : []).forEach(s => { if (s && ID_RE.test(s.id)) this.spaces.set(s.id, s); });
    } catch {}
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify([...this.spaces.values()], null, 2), { mode: 0o600 });
    } catch (e) { console.error('[spaces] save failed:', e.message); }
  }

  // ── Settings (admin panel) ──
  quota()      { const n = Number(this.config.get('spaceQuota'));  return Number.isFinite(n) && n >= 0 ? n : 5; }
  maxBytes()   { const n = Number(this.config.get('spaceMaxMB'));  return Number.isFinite(n) && n > 0 ? n * 1024 * 1024 : 0; }
  canCreate(user) {
    if (!user || user.source === 'guest' || user.source === 'invite') return false;
    if (user.role === 'admin') return true;
    return this.config.get('spaceCreate') !== 'admins';
  }
  // Non-admin accounts may also use the shared workspace (WORKSPACE) unless the admin turns it off.
  sharedAllowed(user) {
    if (user?.space) return false;                    // invite of one session: only that one
    if (!this.config.get('authEnabled')) return true; // open server without accounts: as before
    if (!user) return false;
    if (user.role === 'admin') return true;
    if (user.space) return false;                     // invite of one session: only that one
    return this.config.get('sharedWorkspace') !== false;
  }

  // ── Lookup ──
  get(id) { return this.spaces.get(String(id)) || null; }
  pathOf(s) { return path.join(this.dir, s.id); }
  // Session whose folder contains `abs` (or null).
  byPath(abs) {
    if (!abs) return null;
    const p = path.resolve(abs);
    if (!isInside(this.dir, p) || norm(p) === norm(this.dir)) return null;
    const id = path.relative(this.dir, p).split(path.sep)[0];
    return this.get(id);
  }
  isSpacePath(abs) { return !!abs && isInside(this.dir, path.resolve(abs)); }

  // 'owner' | 'edit' | 'view' | null for `user` in session `s`.
  roleOf(s, user) {
    if (!s || !user) return null;
    if (user.space) return user.space === s.id ? (user.perm === 'view' ? 'view' : 'edit') : null;
    if (user.source === 'guest' || user.source === 'invite') return null;
    if (s.owner === user.username) return 'owner';
    if (user.role === 'admin') return 'admin';      // admins keep full rights, member or not
    const m = (s.members || []).find(x => x.username === user.username);
    if (m) return m.perm === 'view' ? 'view' : 'edit';
    return null;
  }
  // Rights inside a session folder: { allowed, canEdit, manage, over }
  access(abs, user) {
    const s = this.byPath(abs);
    if (!s) return null;
    const role = this.roleOf(s, user);
    if (!role) return { allowed: false, space: s };
    const over = this.overQuota(s);
    const canEdit = role !== 'view' && !over;
    return { allowed: true, space: s, role, canEdit, over, manage: role === 'owner' || role === 'admin' };
  }

  listFor(user) {
    const out = [];
    for (const s of this.spaces.values()) {
      const role = this.roleOf(s, user);
      if (!role || (role === 'admin' && user.role !== 'admin')) continue;
      out.push(this.public(s, role));
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }
  public(s, role) {
    const bytes = this.size(s);
    return { id: s.id, name: s.name, owner: s.owner, ownerName: s.ownerName || s.owner, members: s.members || [],
      createdAt: s.createdAt, path: this.pathOf(s), role: role || null, bytes, maxBytes: this.maxBytes(), over: this.overQuota(s) };
  }
  countOwned(username) { let n = 0; for (const s of this.spaces.values()) if (s.owner === username) n++; return n; }

  // ── Changes ──
  create(user, { name } = {}) {
    if (!this.canCreate(user)) throw Object.assign(new Error('Oturum açma izniniz yok. Yöneticinize başvurun.'), { status: 403 });
    const q = this.quota();
    if (user.role !== 'admin' && this.countOwned(user.username) >= q)
      throw Object.assign(new Error(q ? `En fazla ${q} oturumunuz olabilir. Kullanmadığınız bir oturumu silin ya da yöneticinizden kota isteyin.` : 'Oturum açma kotanız 0.'), { status: 403 });
    const clean = String(name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, NAME_MAX) || 'Yeni oturum';
    let id; do { id = crypto.randomBytes(8).toString('base64').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 10); } while (!ID_RE.test(id) || this.spaces.has(id));
    const s = { id, name: clean, owner: user.username, ownerName: user.displayName || user.username, members: [], createdAt: Date.now() };
    fs.mkdirSync(this.pathOf(s), { recursive: true });
    fs.writeFileSync(path.join(this.pathOf(s), 'README.md'), `# ${clean}\n\nBu oturum ${s.ownerName} tarafından açıldı.\n`);
    this.spaces.set(id, s); this.save();
    return s;
  }
  rename(s, name) {
    const clean = String(name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, NAME_MAX);
    if (!clean) throw Object.assign(new Error('Ad boş olamaz'), { status: 400 });
    s.name = clean; this.save(); return s;
  }
  setMember(s, username, perm) {
    username = String(username || '').trim().slice(0, 128);
    if (!username) throw Object.assign(new Error('Kullanıcı adı gerekli'), { status: 400 });
    if (username === s.owner) throw Object.assign(new Error('Oturum sahibi zaten tam yetkili'), { status: 400 });
    s.members = (s.members || []).filter(m => m.username !== username);
    if (perm === 'edit' || perm === 'view') {
      if (s.members.length >= 100) throw Object.assign(new Error('Bir oturumda en fazla 100 üye olabilir'), { status: 400 });
      s.members.push({ username, perm });
    }
    this.save(); return s;
  }
  transfer(s, username) { s.members = (s.members || []).filter(m => m.username !== username); s.owner = username; s.ownerName = username; this.save(); return s; }
  remove(s) {
    this.spaces.delete(s.id); this.save();
    const from = this.pathOf(s);
    try {
      fs.mkdirSync(this.trash, { recursive: true });
      fs.renameSync(from, path.join(this.trash, `${s.id}-${Date.now()}`));
    } catch (e) { if (e.code !== 'ENOENT') console.error('[spaces] move to trash failed:', e.message); }
    this.sizeCache.delete(s.id);
  }

  // ── Disk quota ──
  size(s, { fresh = false } = {}) {
    const c = this.sizeCache.get(s.id);
    if (!fresh && c && Date.now() - c.at < 30000) return c.bytes;
    let bytes = 0, n = 0;
    const walk = d => {
      let list; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        if (++n > 200000) return;
        const p = path.join(d, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) walk(p);
        else if (e.isFile()) { try { bytes += fs.statSync(p).size; } catch {} }
      }
    };
    walk(this.pathOf(s));
    this.sizeCache.set(s.id, { at: Date.now(), bytes });
    return bytes;
  }
  touched(abs) { const s = this.byPath(abs); if (s) this.sizeCache.delete(s.id); }
  overQuota(s) { const max = this.maxBytes(); return !!max && this.size(s) > max; }
}

module.exports = { SpaceStore };
