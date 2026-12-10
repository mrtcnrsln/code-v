// Shared preview ("port sharing"): the host shares a web server running on
// their own machine (e.g. a dev server on localhost:5173) and everyone in the
// session opens it through CodeV, without installing anything.
//
// Each shared port gets its own listener (a free port on all interfaces), so
// apps that use absolute paths (/assets/…, /@vite/client) and WebSockets (hot
// reload) work unchanged. Access needs a valid CodeV session token: the first
// request carries ?codev_token=…, which is moved into an HttpOnly cookie. The
// cookie is never forwarded to the shared app.
const http = require('http');
const https = require('https');
const net = require('net');

const COOKIE = 'codev_pv';
const COMMON_PORTS = [3000, 3001, 4200, 5000, 5173, 5174, 8000, 8080, 8081, 8888, 4000, 1313, 4321, 9000];

function parseCookies(h) {
  const out = {};
  String(h || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
function stripOwnCookie(h) {
  if (!h) return h;
  const rest = String(h).split(';').map(s => s.trim()).filter(s => s && !s.startsWith(COOKIE + '='));
  return rest.length ? rest.join('; ') : undefined;
}
// Is something listening on 127.0.0.1:port?
function probe(port, timeout = 300) {
  return new Promise(res => {
    const s = net.connect({ host: '127.0.0.1', port });
    const done = ok => { s.destroy(); res(ok); };
    s.setTimeout(timeout, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}
function portRange(spec) {
  const m = /^(\d+)-(\d+)$/.exec(String(spec || '').trim());
  if (!m) return null;
  const a = +m[1], b = +m[2];
  return a > 0 && b >= a && b < 65536 && b - a < 1000 ? [a, b] : null;
}

class PreviewProxy {
  /**
   * @param {object} o
   * @param {(t:string)=>object|null} o.verifyToken
   * @param {(req?:object)=>boolean} o.authRequired  true when this request needs a token
   * @param {object} [o.tls]  { cert, key } to serve the preview over HTTPS too
   * @param {number[]} [o.reserved]  ports that may not be shared (CodeV itself)
   */
  constructor({ verifyToken, authRequired, tls = null, reserved = [], audit = { log() {} }, onChange = () => {} }) {
    Object.assign(this, { verifyToken, authRequired, tls, reserved, audit, onChange });
    this.shares = new Map();   // target port -> { port, proxyPort, label, by, server, sockets }
    this.range = portRange(process.env.CODEV_PREVIEW_PORTS);
  }
  list() {
    return [...this.shares.values()].map(({ port, proxyPort, label, by, at }) => ({ port, proxyPort, label, by, at }));
  }
  async detect() {
    const shared = new Set(this.shares.keys());
    const ports = COMMON_PORTS.filter(p => !this.reserved.includes(p) && !shared.has(p) && !this.isProxyPort(p));
    const found = await Promise.all(ports.map(async p => (await probe(p)) ? p : null));
    return found.filter(Boolean);
  }
  isProxyPort(p) { return [...this.shares.values()].some(s => s.proxyPort === p); }

  async share(port, { label = '', by = '' } = {}) {
    port = parseInt(port);
    if (!(port > 0 && port < 65536)) throw new Error('Geçersiz port');
    if (this.reserved.includes(port) || this.isProxyPort(port)) throw new Error('Bu port CodeV\'nin kendisine ait');
    if (this.shares.has(port)) return this.public(this.shares.get(port));
    if (this.shares.size >= 10) throw new Error('En fazla 10 port paylaşılabilir');
    const entry = { port, label: String(label || '').slice(0, 40), by: String(by || '').slice(0, 40), at: Date.now(), sockets: new Set() };
    const handler = (req, res) => this.onRequest(entry, req, res);
    entry.server = this.tls ? https.createServer(this.tls, handler) : http.createServer(handler);
    entry.server.on('upgrade', (req, socket, head) => this.onUpgrade(entry, req, socket, head));
    entry.server.on('connection', s => { entry.sockets.add(s); s.on('close', () => entry.sockets.delete(s)); });
    entry.proxyPort = await this.listen(entry.server);
    this.shares.set(port, entry);
    this.audit.log('preview.share', { user: by, port, proxyPort: entry.proxyPort });
    this.onChange(this.list());
    return this.public(entry);
  }
  public(e) { return { port: e.port, proxyPort: e.proxyPort, label: e.label, by: e.by, at: e.at }; }
  async listen(server) {
    const tryPort = p => new Promise((res, rej) => {
      const onErr = e => { server.off('listening', onOk); rej(e); };
      const onOk = () => { server.off('error', onErr); res(server.address().port); };
      server.once('error', onErr); server.once('listening', onOk);
      server.listen(p, '0.0.0.0');
    });
    if (!this.range) return tryPort(0);
    for (let p = this.range[0]; p <= this.range[1]; p++) {
      if (this.reserved.includes(p)) continue;
      try { return await tryPort(p); } catch {}
    }
    throw new Error(`CODEV_PREVIEW_PORTS aralığında boş port yok`);
  }
  unshare(port, by = '') {
    const e = this.shares.get(parseInt(port));
    if (!e) return false;
    this.shares.delete(e.port);
    try { e.server.close(); } catch {}
    e.sockets.forEach(s => { try { s.destroy(); } catch {} });
    this.audit.log('preview.unshare', { user: by, port: e.port });
    this.onChange(this.list());
    return true;
  }
  close() { [...this.shares.keys()].forEach(p => this.unshare(p)); }

  // Who may see the preview: a valid CodeV token (query once, then cookie).
  authorize(req) {
    const cookie = parseCookies(req.headers.cookie)[COOKIE];
    if (cookie && this.verifyToken(cookie)) return { ok: true };
    if (!this.authRequired(req)) return { ok: true, open: true };
    return { ok: false };
  }
  onRequest(e, req, res) {
    let u;
    try { u = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }
    const qt = u.searchParams.get('codev_token');
    if (qt !== null) {
      // Move the token into a cookie and drop it from the address bar.
      u.searchParams.delete('codev_token');
      const loc = u.pathname + (u.search || '');
      const user = this.verifyToken(qt);
      if (!user && this.authRequired(req)) return this.deny(res);
      const headers = { Location: loc, 'Cache-Control': 'no-store' };
      if (user) headers['Set-Cookie'] = `${COOKIE}=${encodeURIComponent(qt)}; HttpOnly; Path=/; SameSite=Lax${this.tls ? '; Secure' : ''}`;
      res.writeHead(302, headers); return res.end();
    }
    if (!this.authorize(req).ok) return this.deny(res);
    const headers = { ...req.headers, host: `localhost:${e.port}` };
    const c = stripOwnCookie(headers.cookie); if (c) headers.cookie = c; else delete headers.cookie;
    delete headers['x-forwarded-for'];
    const up = http.request({ host: '127.0.0.1', port: e.port, method: req.method, path: req.url, headers }, r => {
      const h = { ...r.headers };
      // Redirects to the app's own localhost address stay inside the preview.
      if (typeof h.location === 'string') h.location = h.location.replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1):${e.port}`), '');
      res.writeHead(r.statusCode || 502, h);
      r.pipe(res);
    });
    up.on('error', err => {
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(page('Önizleme kapalı', `Host'un bilgisayarında <b>localhost:${e.port}</b> adresinde çalışan bir sunucu yok (${escapeHtml(err.code || err.message)}). Sunucu başlayınca sayfayı yenileyin.`));
    });
    req.pipe(up);
  }
  onUpgrade(e, req, socket, head) {
    if (!this.authorize(req).ok) { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
    const up = net.connect({ host: '127.0.0.1', port: e.port }, () => {
      const headers = { ...req.headers, host: `localhost:${e.port}` };
      const c = stripOwnCookie(headers.cookie); if (c) headers.cookie = c; else delete headers.cookie;
      let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (const [k, v] of Object.entries(headers)) (Array.isArray(v) ? v : [v]).forEach(x => { raw += `${k}: ${x}\r\n`; });
      up.write(raw + '\r\n');
      if (head && head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    const end = () => { try { socket.destroy(); } catch {} try { up.destroy(); } catch {} };
    up.on('error', end); socket.on('error', end);
    up.on('close', end); socket.on('close', end);
  }
  deny(res) {
    res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(page('Oturum gerekli', 'Bu önizlemeyi CodeV içinden açın (Önizleme sekmesi).'));
  }
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function page(title, body) {
  return `<!DOCTYPE html><meta charset="utf-8"><title>CodeV önizleme</title><body style="font:14px system-ui,sans-serif;background:#12151c;color:#e8eaf0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="max-width:440px;text-align:center"><div style="font-size:32px;color:#5b8af5">⬡</div><h2 style="font-weight:500">${escapeHtml(title)}</h2><p style="color:#b0b8ce;line-height:1.6">${body}</p></div>`;
}
module.exports = { PreviewProxy, probe };
