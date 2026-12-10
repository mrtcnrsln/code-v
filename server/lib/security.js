// Shared security helpers: host detection, workspace roots, path containment,
// config sanitising. Used by HTTP routes and the WebSocket layer alike.
const fs   = require('fs');
const path = require('path');

const IS_WIN = process.platform === 'win32';

const FORWARD_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'x-forwarded-host'];

function isLoopback(addr) {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1' || addr.startsWith('127.');
}

// A request counts as "local" only when it comes from this machine AND did not
// pass through a proxy or tunnel (ngrok, cloudflared and nginx all connect
// from localhost but add forwarding headers).
function isLocalRequest(req) {
  if (!req) return false;
  const addr = req.socket?.remoteAddress || req.connection?.remoteAddress;
  if (!isLoopback(addr)) return false;
  const h = req.headers || {};
  return !FORWARD_HEADERS.some(k => h[k] !== undefined);
}

function norm(p) {
  const r = path.resolve(p);
  return IS_WIN ? r.toLowerCase() : r;
}

// true when `target` is `root` itself or inside it
function isInside(root, target) {
  const rel = path.relative(norm(root), norm(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// ── Multi-root workspaces ──
// A workspace (its main folder) can have extra folders mounted under a name.
// Clients address them as "@name/rel/path"; everything that resolves client
// paths goes through resolveInside()/relativeTo(), so files, docs, notes,
// history, search and git work in mounted folders the same way.
const MOUNT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
class Mounts {
  constructor() { this.byWs = new Map(); this.file = null; }   // norm(ws) -> Map(name -> abs)
  load(file) {
    this.file = file;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
      for (const [ws, m] of Object.entries(raw)) {
        const map = new Map();
        for (const [name, abs] of Object.entries(m || {})) if (MOUNT_RE.test(name) && typeof abs === 'string' && path.isAbsolute(abs)) map.set(name, path.resolve(abs));
        if (map.size) this.byWs.set(norm(ws), map);
      }
    } catch {}
    return this;
  }
  save() {
    if (!this.file) return;
    const out = {};
    this.byWs.forEach((m, ws) => { out[ws] = Object.fromEntries(m); });
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(out, null, 2), { mode: 0o600 }); } catch {}
  }
  list(ws) { return [...(this.byWs.get(norm(ws)) || new Map())].map(([name, abs]) => ({ name, path: abs })); }
  get(ws, name) { return this.byWs.get(norm(ws))?.get(name) || null; }
  add(ws, name, abs) {
    if (!MOUNT_RE.test(name)) throw new Error('Name: letters, digits, . _ - (max 64)');
    abs = path.resolve(abs);
    if (isInside(ws, abs) || isInside(abs, ws)) throw new Error('That folder is already inside this workspace (or contains it)');
    let m = this.byWs.get(norm(ws));
    if (!m) { m = new Map(); this.byWs.set(norm(ws), m); }
    if (m.has(name)) throw new Error(`"@${name}" already exists`);
    if ([...m.values()].some(p => norm(p) === norm(abs))) throw new Error('That folder is already in this workspace');
    if (m.size >= 20) throw new Error('Bu çalışma alanında çok fazla klasör var (en fazla 20)');
    m.set(name, abs); this.save();
  }
  remove(ws, name) {
    const m = this.byWs.get(norm(ws));
    if (m && m.delete(name)) { if (!m.size) this.byWs.delete(norm(ws)); this.save(); return true; }
    return false;
  }
  all() { const out = []; this.byWs.forEach(m => m.forEach(abs => out.push(abs))); return out; }
}
const mounts = new Mounts();

// Resolve a client-supplied path inside a workspace (or one of its mounted
// folders). Returns null when the result would leave them.
function resolveInside(workspace, p) {
  if (p === undefined || p === null || p === '') return path.resolve(workspace);
  if (typeof p !== 'string' || p.includes('\0')) return null;
  const m = /^@([^/\\]+)(?:[/\\](.*))?$/.exec(p);
  if (m) {
    const root = mounts.get(workspace, m[1]);
    if (root) {
      if (!m[2]) return root;
      if (path.isAbsolute(m[2])) return null;
      const full = path.resolve(root, m[2]);
      return isInside(root, full) ? full : null;
    }
  }
  const full = path.isAbsolute(p) ? path.resolve(p) : path.resolve(workspace, p);
  if (isInside(workspace, full)) return full;
  for (const { path: root } of mounts.list(workspace)) if (isInside(root, full)) return full;
  return null;
}

// Client-facing path of an absolute path: "rel/path" inside the main folder,
// "@name/rel/path" inside a mounted one, null outside.
function relativeTo(workspace, abs) {
  const slash = p => p.split(path.sep).join('/');
  if (isInside(workspace, abs)) return slash(path.relative(workspace, abs));
  for (const { name, path: root } of mounts.list(workspace)) {
    if (isInside(root, abs)) { const r = slash(path.relative(root, abs)); return '@' + name + (r ? '/' + r : ''); }
  }
  return null;
}

// Workspace roots a non-host client may open. The default workspace is always
// allowed; folders the host opens are added so guests can join them.
class WorkspaceRoots {
  constructor(defaultRoot) {
    this.defaultRoot = path.resolve(defaultRoot);
    this.roots = new Set([this.defaultRoot]);
    this.listeners = new Set();
  }
  add(p) {
    const abs = path.resolve(p);
    if (this.roots.has(abs)) return;
    this.roots.add(abs);
    this.listeners.forEach(fn => { try { fn(abs); } catch {} });
  }
  onAdd(fn) { this.listeners.add(fn); }
  isAllowed(p) {
    for (const r of this.roots) if (isInside(r, p)) return true;
    return false;
  }
  // Returns the absolute workspace to use, or null when it is not allowed.
  // `user` (token payload) is used by the server edition's policy (own sessions).
  resolve(requested, isHost, user = null) {
    if (!requested) return this.fallback(isHost, user);
    if (typeof requested !== 'string' || !path.isAbsolute(requested)) return null;
    let st; try { st = fs.statSync(requested); } catch { return null; }
    if (!st.isDirectory()) return null;
    const abs = path.resolve(requested);
    if (this.policy) {
      const r = this.policy(abs, !!isHost, user);
      if (r === false) return null;
      if (r === true) { this.add(abs); return abs; }
    }
    if (isHost) { this.add(abs); return abs; }
    return this.isAllowed(abs) ? abs : null;
  }
  // Workspace when none (or a forbidden one) was asked for: the default one,
  // unless the policy says this person may not use it (then null = refuse).
  fallback(isHost, user = null) {
    if (this.defaultFor) return this.defaultFor(!!isHost, user);
    return this.defaultRoot;
  }
}

const SECRET_KEYS = ['roomPassword', 'jwtSecret'];

// Config as clients may see it: no secrets, no runtime internals.
function sanitizeConfig(cfg) {
  const out = {};
  for (const [k, v] of Object.entries(cfg || {})) {
    if (k.startsWith('_') || SECRET_KEYS.includes(k)) continue;
    out[k] = v;
  }
  if (out.ldap) { out.ldap = { ...out.ldap }; delete out.ldap.bindPassword; }
  out.hasRoomPassword = !!(cfg && cfg.roomPassword);
  return out;
}

module.exports = { isLoopback, isLocalRequest, isInside, resolveInside, relativeTo, mounts, MOUNT_RE, WorkspaceRoots, sanitizeConfig, norm };
