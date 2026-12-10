// Shared documents for collaborative editing (Yjs / CRDT).
//
// One Y.Doc per open file, keyed by the file's absolute path. The Y.Doc in
// memory is the source of truth while the file is open; the disk copy is
// written from it with a 2 s debounce (atomic tmp + rename). Only the server
// seeds a document from disk, clients never insert the initial text: two
// independent inserts of the same text would duplicate it.
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const Y      = require('yjs');
const awarenessProtocol = require('y-protocols/awareness');
const { isInside, norm } = require('../lib/security');

const ORIGIN_LOAD   = 'codev:load';    // seeding from disk: not written back
const ORIGIN_DISK   = 'codev:disk';    // external change on disk: not written back
const ORIGIN_SERVER = 'codev:server';  // discard / restore / REST write: written back

const MAX_BYTES = 10 * 1024 * 1024;

// Atomic write that keeps the original file mode (e.g. executable scripts).
function writeFileSafe(full, content) {
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const tmp = full + '.codev_tmp_' + Date.now() + '_' + process.pid;
  let mode = null;
  try { mode = fs.statSync(full).mode; } catch {}
  try {
    fs.writeFileSync(tmp, content, 'utf-8');
    if (mode !== null) { try { fs.chmodSync(tmp, mode); } catch {} }
    fs.renameSync(tmp, full);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

// Line endings. The shared text always uses "\n": Monaco keeps one line
// ending per model (on Windows it defaults to CRLF) and rewrites the rest, so
// a CRLF or mixed file would make the editor and the shared text differ
// forever. The file's own line ending is remembered and restored on write.
function detectEol(s) {
  let crlf = 0, lf = 0;
  for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) { if (i > 0 && s.charCodeAt(i - 1) === 13) crlf++; else lf++; }
  return crlf > lf ? '\r\n' : '\n';
}
function toLF(s) { return s.indexOf('\r') < 0 ? s : s.replace(/\r\n?/g, '\n'); }
function toDisk(entry, s) { return (entry.bom ? '\uFEFF' : '') + (entry.eol === '\r\n' ? s.replace(/\n/g, '\r\n') : s); }
// A UTF-8 BOM is kept outside the shared text too (Monaco hides it).
function stripBom(s) { return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s; }

// Replace the whole text with `next` using one minimal edit (common prefix and
// suffix are kept), so remote cursors outside the changed region stay put.
function setText(ytext, next) {
  const cur = ytext.toString();
  if (cur === next) return false;
  let start = 0;
  const max = Math.min(cur.length, next.length);
  while (start < max && cur.charCodeAt(start) === next.charCodeAt(start)) start++;
  let endCur = cur.length, endNext = next.length;
  while (endCur > start && endNext > start && cur.charCodeAt(endCur - 1) === next.charCodeAt(endNext - 1)) { endCur--; endNext--; }
  // never split a surrogate pair
  if (start > 0 && isHigh(cur.charCodeAt(start - 1))) start--;
  if (endCur < cur.length && isLow(cur.charCodeAt(endCur))) { endCur++; endNext++; }
  if (endCur > start) ytext.delete(start, endCur - start);
  if (endNext > start) ytext.insert(start, next.slice(start, endNext));
  return true;
}
const isHigh = c => c >= 0xd800 && c <= 0xdbff;
const isLow  = c => c >= 0xdc00 && c <= 0xdfff;

class DocManager {
  /**
   * @param {object} opts
   * @param {number} [opts.debounceMs=2000] delay before an edit is written to disk
   * @param {number} [opts.graceMs=600000] how long a doc stays in memory after its last viewer leaves
   * @param {(entry, update:Uint8Array, origin) => void} opts.onUpdate  broadcast a doc update
   * @param {(entry, update:Uint8Array, origin) => void} opts.onAwareness broadcast an awareness update
   * @param {(entry, reason:string) => void} [opts.onClosed] a doc was closed under its viewers (rename/delete)
   * @param {(entry) => void} [opts.onEvict] called just before a doc is dropped from memory
   * @param {(entry, text:string) => void} [opts.onWritten] the text was written to disk
   * @param {(entry, err:Error) => void} [opts.onWriteError]
   */
  constructor(opts = {}) {
    this.debounceMs = opts.debounceMs ?? 2000;
    this.graceMs    = opts.graceMs ?? 10 * 60 * 1000;
    this.onUpdate   = opts.onUpdate || (() => {});
    this.onAwareness = opts.onAwareness || (() => {});
    this.onClosed   = opts.onClosed || (() => {});
    this.onWritten  = opts.onWritten || (() => {});
    this.onEvict    = opts.onEvict || (() => {});
    this.onWriteError = opts.onWriteError || ((e, err) => console.error('[docs] write error:', e.abs, err.message));
    this.byId   = new Map();
    this.byPath = new Map();
  }

  static idFor(abs) {
    return crypto.createHash('sha1').update(norm(abs)).digest('hex').slice(0, 16);
  }

  getById(id)    { return this.byId.get(id) || null; }
  getByPath(abs) { return this.byPath.get(norm(abs)) || null; }

  // Open (or reuse) the shared doc for a file. Throws on binary or huge files.
  open(abs) {
    abs = path.resolve(abs);
    const existing = this.getByPath(abs);
    if (existing) { clearTimeout(existing.evictTimer); existing.evictTimer = null; return existing; }

    let content = '';
    let exists = false;
    try {
      const st = fs.statSync(abs);
      if (st.isDirectory()) throw Object.assign(new Error('Is a directory'), { code: 'EISDIR' });
      if (st.size > MAX_BYTES) throw Object.assign(new Error('Dosya çok büyük (10 MB üstü)'), { code: 'ETOOBIG' });
      content = fs.readFileSync(abs, 'utf-8');
      exists = true;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    if (content.includes('\u0000')) throw Object.assign(new Error('Binary file'), { code: 'EBINARY' });
    const eol = detectEol(content);
    const bom = content.charCodeAt(0) === 0xFEFF;
    content = toLF(stripBom(content));

    const ydoc  = new Y.Doc();
    const ytext = ydoc.getText('content');
    ydoc.transact(() => ytext.insert(0, content), ORIGIN_LOAD);

    const awareness = new awarenessProtocol.Awareness(ydoc);
    awareness.setLocalState(null); // the server has no cursor

    const entry = {
      id: DocManager.idFor(abs),
      abs, ydoc, ytext, awareness, eol, bom,
      epoch: crypto.randomBytes(8).toString('hex'),
      conns: new Set(),
      baseline: content,        // text of the last explicit save (or of the load): target of "discard"
      lastWritten: exists ? content : null,
      pendingWrite: false,
      deleted: false,
      saveTimer: null,
      evictTimer: null,
    };

    ydoc.on('update', (update, origin) => {
      this.onUpdate(entry, update, origin);
      if (origin !== ORIGIN_LOAD && origin !== ORIGIN_DISK) this._scheduleWrite(entry);
    });
    awareness.on('update', ({ added, updated, removed }, origin) => {
      const changed = added.concat(updated, removed);
      if (origin && origin.awarenessIds) {
        const ids = origin.awarenessIds.get(entry.id) || new Set();
        added.forEach(id => ids.add(id));
        removed.forEach(id => ids.delete(id));
        origin.awarenessIds.set(entry.id, ids);
      }
      const upd = awarenessProtocol.encodeAwarenessUpdate(awareness, changed);
      this.onAwareness(entry, upd, origin);
    });

    this.byId.set(entry.id, entry);
    this.byPath.set(norm(abs), entry);
    return entry;
  }

  subscribe(entry, conn) {
    clearTimeout(entry.evictTimer); entry.evictTimer = null;
    entry.conns.add(conn);
  }

  unsubscribe(entry, conn) {
    if (!entry.conns.delete(conn)) return;
    const ids = conn.awarenessIds?.get(entry.id);
    if (ids && ids.size) awarenessProtocol.removeAwarenessStates(entry.awareness, [...ids], null);
    conn.awarenessIds?.delete(entry.id);
    if (entry.conns.size === 0) {
      this.flush(entry);
      clearTimeout(entry.evictTimer);
      entry.evictTimer = setTimeout(() => this.evict(entry), this.graceMs);
      if (entry.evictTimer.unref) entry.evictTimer.unref();
    }
  }

  _scheduleWrite(entry) {
    if (entry.deleted) return;
    entry.pendingWrite = true;
    clearTimeout(entry.saveTimer);
    entry.saveTimer = setTimeout(() => { entry.saveTimer = null; this.flush(entry); }, this.debounceMs);
  }

  // Write pending changes now. Empty files are written too.
  flush(entry) {
    clearTimeout(entry.saveTimer); entry.saveTimer = null;
    if (!entry.pendingWrite || entry.deleted) return false;
    const text = entry.ytext.toString();
    try {
      writeFileSafe(entry.abs, toDisk(entry, text));
      entry.lastWritten = text;
      entry.pendingWrite = false;
      try { this.onWritten(entry, text); } catch (e) { console.error('[docs] onWritten:', e.message); }
      return true;
    } catch (err) {
      this.onWriteError(entry, err);
      return false;
    }
  }

  flushAll() {
    let n = 0;
    this.byId.forEach(e => { if (this.flush(e)) n++; });
    return n;
  }

  // Explicit save: write now and make the current text the discard baseline.
  save(entry) {
    entry.deleted = false;
    entry.pendingWrite = true;
    this.flush(entry);
    entry.baseline = entry.ytext.toString();
    return entry.baseline;
  }

  // Replace the shared text (discard, version restore, REST write).
  replaceText(entry, text, { writeNow = true, newBaseline = false } = {}) {
    text = toLF(stripBom(String(text)));
    entry.ydoc.transact(() => setText(entry.ytext, text), ORIGIN_SERVER);
    if (newBaseline) entry.baseline = text;
    if (writeNow) { entry.pendingWrite = true; entry.deleted = false; this.flush(entry); }
  }

  discard(entry) {
    this.replaceText(entry, entry.baseline, { writeNow: true });
  }

  // The file changed on disk. Ignore our own writes; otherwise the disk wins.
  onDiskChange(entry) {
    let disk;
    try { disk = fs.readFileSync(entry.abs, 'utf-8'); } catch { return false; }
    entry.deleted = false;
    if (disk.indexOf('\n') >= 0) entry.eol = detectEol(disk);
    entry.bom = disk.charCodeAt(0) === 0xFEFF;
    disk = toLF(stripBom(disk));
    if (disk === entry.lastWritten || disk === entry.ytext.toString()) { entry.lastWritten = disk; return false; }
    clearTimeout(entry.saveTimer); entry.saveTimer = null; entry.pendingWrite = false;
    entry.ydoc.transact(() => setText(entry.ytext, disk), ORIGIN_DISK);
    entry.lastWritten = disk;
    entry.baseline = disk;
    return true;
  }

  // The file was removed on disk: stop autosaving it (an explicit save recreates it).
  onDiskUnlink(entry) {
    clearTimeout(entry.saveTimer); entry.saveTimer = null;
    entry.pendingWrite = false;
    entry.deleted = true;
  }

  // Close every open doc at or under `abs` (before a rename/delete through the API).
  closeUnder(abs, reason, { flush }) {
    [...this.byId.values()].forEach(e => {
      if (!isInside(abs, e.abs)) return;
      if (flush) this.flush(e);
      else { clearTimeout(e.saveTimer); e.pendingWrite = false; e.deleted = true; }
      this.onClosed(e, reason);
      this.evict(e, { flush: false });
    });
  }

  evict(entry, { flush = true } = {}) {
    if (flush) this.flush(entry);
    clearTimeout(entry.saveTimer); clearTimeout(entry.evictTimer);
    entry.conns.forEach(conn => conn.docs?.delete(entry.id));
    entry.conns.clear();
    try { this.onEvict(entry); } catch (e) { console.error('[docs] onEvict:', e.message); }
    entry.awareness.destroy();
    entry.ydoc.destroy();
    this.byId.delete(entry.id);
    this.byPath.delete(norm(entry.abs));
  }

  destroy() {
    this.flushAll();
    [...this.byId.values()].forEach(e => this.evict(e, { flush: false }));
  }
}

module.exports = { DocManager, writeFileSafe, setText, detectEol, toLF, ORIGIN_LOAD, ORIGIN_DISK, ORIGIN_SERVER };
