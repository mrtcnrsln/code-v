// Samples server metrics every 10 s and keeps the last hour for the admin graphs.
const os = require('os');

class Metrics {
  constructor({ intervalMs = 10000, keep = 360, sources = {} } = {}) {
    this.samples = [];
    this.keep = keep;
    this.sources = sources;        // { sessions: () => n, docs: () => n }
    this.counters = { wsIn: 0, wsOut: 0, http: 0 };
    this._lastCpu = process.cpuUsage(); this._lastAt = Date.now();
    const t = setInterval(() => this.sample(), intervalMs);
    if (t.unref) t.unref();
    this.sample();
  }
  count(name, n = 1) { this.counters[name] = (this.counters[name] || 0) + n; }
  sample() {
    const now = Date.now();
    const cpu = process.cpuUsage(this._lastCpu);
    const elapsed = Math.max(1, now - this._lastAt) * 1000; // µs
    this._lastCpu = process.cpuUsage(); this._lastAt = now;
    const mem = process.memoryUsage();
    const s = {
      t: now,
      cpu: Math.round((cpu.user + cpu.system) / elapsed * 1000) / 10,   // % of one core
      rss: Math.round(mem.rss / 1048576),
      heap: Math.round(mem.heapUsed / 1048576),
      load: Math.round(os.loadavg()[0] * 100) / 100,
      sessions: safe(this.sources.sessions),
      docs: safe(this.sources.docs),
      ...this.counters,
    };
    for (const k of Object.keys(this.counters)) this.counters[k] = 0;
    this.samples.push(s);
    if (this.samples.length > this.keep) this.samples.shift();
    return s;
  }
}
function safe(fn) { try { return fn ? fn() : 0; } catch { return 0; } }

module.exports = { Metrics };
