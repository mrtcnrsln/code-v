// Small in-memory rate limiter (fixed window per key). Enough for one CodeV
// process; behind several replicas put limits in the reverse proxy as well.
class RateLimiter {
  /**
   * @param {object} o
   * @param {number} o.max       allowed hits per window
   * @param {number} o.windowMs  window length
   */
  constructor({ max, windowMs }) {
    this.max = max; this.windowMs = windowMs;
    this.hits = new Map(); // key -> { n, reset }
    const t = setInterval(() => this.sweep(), Math.min(windowMs, 60000));
    if (t.unref) t.unref();
  }
  _entry(key) {
    const now = Date.now();
    let e = this.hits.get(key);
    if (!e || e.reset <= now) { e = { n: 0, reset: now + this.windowMs }; this.hits.set(key, e); }
    return e;
  }
  /** Counts a hit; returns { ok, retryAfter (s) }. */
  hit(key) {
    const e = this._entry(key);
    e.n++;
    return { ok: e.n <= this.max, retryAfter: Math.ceil((e.reset - Date.now()) / 1000) };
  }
  /** Is the key already over the limit (without counting)? */
  blocked(key) {
    const e = this.hits.get(key);
    if (!e || e.reset <= Date.now()) return { blocked: false, retryAfter: 0 };
    return { blocked: e.n >= this.max, retryAfter: Math.ceil((e.reset - Date.now()) / 1000) };
  }
  reset(key) { this.hits.delete(key); }
  sweep() { const now = Date.now(); for (const [k, e] of this.hits) if (e.reset <= now) this.hits.delete(k); }
}

// Client IP. Behind a reverse proxy (TRUST_PROXY=1) the proxy's view is the
// last X-Forwarded-For entry: the ones before it are whatever the client sent.
function clientIp(req) {
  const direct = (req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  if (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true') {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1].replace(/^::ffff:/, '');
    if (req.headers['x-real-ip']) return String(req.headers['x-real-ip']).trim();
  }
  return direct || 'unknown';
}

// Login protection: failures per IP+user and per IP. A success clears the
// IP+user counter. Limits: env CODEV_LOGIN_MAX (default 10 per 15 min per
// IP+user, 5x that per IP).
function loginGuard() {
  const max = Number(process.env.CODEV_LOGIN_MAX) || 10;
  const perUser = new RateLimiter({ max, windowMs: 15 * 60 * 1000 });
  const perIp   = new RateLimiter({ max: max * 5, windowMs: 15 * 60 * 1000 });
  const keys = (req, user) => [clientIp(req) + '|' + String(user || '').toLowerCase(), clientIp(req)];
  return {
    check(req, user) {
      const [ku, ki] = keys(req, user);
      const a = perUser.blocked(ku), b = perIp.blocked(ki);
      if (a.blocked || b.blocked) return { ok: false, retryAfter: Math.max(a.retryAfter, b.retryAfter) };
      return { ok: true };
    },
    fail(req, user) { const [ku, ki] = keys(req, user); perUser.hit(ku); perIp.hit(ki); },
    success(req, user) { perUser.reset(keys(req, user)[0]); },
  };
}

function tooMany(res, retryAfter, msg = 'Çok fazla deneme yapıldı; biraz sonra yeniden deneyin') {
  res.setHeader('Retry-After', String(retryAfter || 60));
  return res.status(429).json({ ok: false, error: msg, retryAfter });
}

module.exports = { RateLimiter, clientIp, loginGuard, tooMany };
