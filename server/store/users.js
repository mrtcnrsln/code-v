// Local accounts (data/users.json, mode 0600, atomic writes) and token
// revocation (data/revocations.json: tokens of a user issued before a time are
// refused — used for kick/sign-out, role change, password reset, delete).
const fs = require('fs');
const path = require('path');

const USERNAME_RE = /^[A-Za-z0-9._@-]{1,64}$/;

class UserStore {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'users.json');
    this.revFile = path.join(dataDir, 'revocations.json');
    this.dataDir = dataDir;
    this._cache = null; this._mtime = 0;
    this._rev = null;
  }
  static validUsername(u) { return typeof u === 'string' && USERNAME_RE.test(u) && !['__proto__', 'constructor', 'prototype'].includes(u); }

  load() {
    let mtime = 0;
    try { mtime = fs.statSync(this.file).mtimeMs; } catch { this._cache = Object.create(null); this._mtime = 0; return this._cache; }
    if (this._cache && mtime === this._mtime) return this._cache;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf-8'));
      const out = Object.create(null);
      for (const [k, v] of Object.entries(raw)) if (UserStore.validUsername(k) && v && typeof v === 'object') out[k] = v;
      this._cache = out; this._mtime = mtime;
    } catch { this._cache = Object.create(null); }
    return this._cache;
  }
  save(users) {
    writeJson(this.file, users, this.dataDir);
    this._cache = users;
    try { this._mtime = fs.statSync(this.file).mtimeMs; } catch {}
  }
  get(username) { return UserStore.validUsername(username) ? this.load()[username] || null : null; }
  count() { return Object.keys(this.load()).length; }

  // ── Revocation ──
  revocations() {
    if (this._rev) return this._rev;
    try { this._rev = JSON.parse(fs.readFileSync(this.revFile, 'utf-8')); } catch { this._rev = {}; }
    return this._rev;
  }
  /** Tokens for `username` issued before now stop working. */
  revoke(username) {
    const r = this.revocations();
    r[String(username)] = Date.now();
    writeJson(this.revFile, r, this.dataDir);
  }
  isRevoked(payload) {
    const before = this.revocations()[String(payload?.username)];
    // iatMs is set by CodeV when signing; older tokens only have iat (seconds).
    const issued = payload.iatMs || (payload.iat || 0) * 1000;
    return !!before && issued <= before;
  }
}

function writeJson(file, obj, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

module.exports = { UserStore, USERNAME_RE };
