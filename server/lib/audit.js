// Audit log: one JSON object per line in data/audit.log (mode 0600), rotated
// to audit.log.1 at 10 MB. Never contains passwords, tokens or file contents.
const fs = require('fs');
const path = require('path');

const MAX_BYTES = Number(process.env.CODEV_AUDIT_MAX_BYTES) || 10 * 1024 * 1024;

class AuditLog {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'audit.log');
    this.size = 0;
    try { fs.mkdirSync(dataDir, { recursive: true }); this.size = fs.statSync(this.file).size; } catch {}
  }

  /**
   * @param {string} event  e.g. 'login.ok', 'login.fail', 'ws.connect', 'admin.kick'
   * @param {object} [o]    { user, ip, ...details }
   */
  log(event, o = {}) {
    const entry = { ts: new Date().toISOString(), event, ...o };
    for (const k of Object.keys(entry)) {
      if (/pass|token|secret/i.test(k)) delete entry[k];
      else if (typeof entry[k] === 'string' && entry[k].length > 500) entry[k] = entry[k].slice(0, 500) + '…';
    }
    const line = JSON.stringify(entry) + '\n';
    try {
      if (this.size + line.length > MAX_BYTES) {
        try { fs.renameSync(this.file, this.file + '.1'); } catch {}
        this.size = 0;
      }
      fs.appendFileSync(this.file, line, { mode: 0o600 });
      this.size += Buffer.byteLength(line);
    } catch (e) { console.error('[audit]', e.message); }
  }

  /** Newest first. Filters: event prefix, user, since (ms). */
  read({ limit = 200, event, user, since } = {}) {
    const out = [];
    for (const f of [this.file, this.file + '.1']) {
      let text = '';
      try { text = fs.readFileSync(f, 'utf-8'); } catch { continue; }
      const lines = text.split('\n');
      for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
        if (!lines[i]) continue;
        let e; try { e = JSON.parse(lines[i]); } catch { continue; }
        if (event && !String(e.event).startsWith(event)) continue;
        if (user && e.user !== user) continue;
        if (since && Date.parse(e.ts) < since) continue;
        out.push(e);
      }
      if (out.length >= limit) break;
    }
    return out;
  }
}

module.exports = { AuditLog };
