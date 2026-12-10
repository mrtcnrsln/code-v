// Yjs provider over CodeV's existing WebSocket (browser and Node).
// Binary frame: varUint type | varString docId | y-protocols payload.
// JSON messages (open_file/doc_open/close_file) are sent by the app; this
// class only speaks the binary part.
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { merge3 } from './merge.js';

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;

// One minimal replace (common prefix/suffix kept). Same logic as the server.
export function setText(ytext, next) {
  const cur = ytext.toString();
  if (cur === next) return false;
  let start = 0;
  const max = Math.min(cur.length, next.length);
  while (start < max && cur.charCodeAt(start) === next.charCodeAt(start)) start++;
  let endCur = cur.length, endNext = next.length;
  while (endCur > start && endNext > start && cur.charCodeAt(endCur - 1) === next.charCodeAt(endNext - 1)) { endCur--; endNext--; }
  const hi = c => c >= 0xd800 && c <= 0xdbff, lo = c => c >= 0xdc00 && c <= 0xdfff;
  if (start > 0 && hi(cur.charCodeAt(start - 1))) start--;
  if (endCur < cur.length && lo(cur.charCodeAt(endCur))) { endCur++; endNext++; }
  if (endCur > start) ytext.delete(start, endCur - start);
  if (endNext > start) ytext.insert(start, next.slice(start, endNext));
  return true;
}

function frame(type, docId, write) {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, type);
  encoding.writeVarString(enc, docId);
  write(enc);
  return encoding.toUint8Array(enc);
}

export class DocHandle {
  constructor(provider, docId, epoch) {
    this.provider = provider;
    this.docId = docId;
    this.epoch = epoch;
    this.synced = false;
    this.dirtyOffline = false;     // local edits made while not connected
    this.listeners = { synced: new Set(), replaced: new Set(), rebased: new Set() };
    this._create();
  }

  _create() {
    this.ydoc = new Y.Doc();
    this.ytext = this.ydoc.getText('content');
    this.awareness = new awarenessProtocol.Awareness(this.ydoc);
    if (this.provider.user) this.awareness.setLocalStateField('user', this.provider.user);
    this._onUpdate = (update, origin) => {
      if (origin === this.provider) return;           // came from the server
      if (this.provider.connected) this.provider._send(frame(MSG_SYNC, this.docId, e => syncProtocol.writeUpdate(e, update)));
      else {                                          // sync step 1/2 sends it after reconnect
        // Text as it was when the connection went away: the base for a merge
        // if the server comes back with a new document.
        if (!this.dirtyOffline && this.offlineBase == null) this.offlineBase = this._lastOnlineText ?? null;
        this.dirtyOffline = true;
      }
    };
    this._onAwareness = ({ added, updated, removed }) => {
      const me = this.ydoc.clientID;
      if (!added.includes(me) && !updated.includes(me) && !removed.includes(me)) return;
      if (!this.provider.connected) return;
      const upd = awarenessProtocol.encodeAwarenessUpdate(this.awareness, [me]);
      this.provider._send(frame(MSG_AWARENESS, this.docId, e => encoding.writeVarUint8Array(e, upd)));
    };
    this.ydoc.on('update', this._onUpdate);
    this.awareness.on('update', this._onAwareness);
  }

  _destroyDoc() {
    this.ydoc.off('update', this._onUpdate);
    this.awareness.off('update', this._onAwareness);
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.ydoc.clientID], 'local');
    this.awareness.destroy();
    this.ydoc.destroy();
  }

  on(evt, fn) { this.listeners[evt].add(fn); return () => this.listeners[evt].delete(fn); }
  _emit(evt, arg) { this.listeners[evt].forEach(fn => { try { fn(arg); } catch (e) { console.error(e); } }); }

  // (Re)start the sync handshake: our state vector -> server, server answers with what we miss.
  _startSync() {
    this.synced = false;
    this._lastOnlineText = null;
    this.provider._send(frame(MSG_SYNC, this.docId, e => syncProtocol.writeSyncStep1(e, this.ydoc)));
    if (this.awareness.getLocalState() !== null) {
      const upd = awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.ydoc.clientID]);
      this.provider._send(frame(MSG_AWARENESS, this.docId, e => encoding.writeVarUint8Array(e, upd)));
    }
  }

  // The server's copy is a new document (server restart or the doc was dropped
  // from memory). Yjs cannot merge two unrelated histories without duplicating
  // text, so: start from the server's copy, then re-apply our offline text as a
  // plain text change once synced.
  _resetForNewEpoch(epoch) {
    const localText = this.ytext.toString();
    const hadOffline = this.dirtyOffline;
    const base = this.offlineBase;
    this._destroyDoc();
    this.epoch = epoch;
    this._create();
    this._pendingRebase = hadOffline ? { local: localText, base } : null;
    this._emit('replaced', this);
  }

  _onSyncStep2() {
    this.synced = true;
    this.dirtyOffline = false;
    this.offlineBase = null;
    if (this._pendingRebase !== null && this._pendingRebase !== undefined) {
      const { local, base } = this._pendingRebase;
      this._pendingRebase = null;
      // Only our own offline changes go on top of the server's text; changes
      // others made meanwhile (e.g. another offline person who came back
      // first) stay. Without a known base the local text wins, as before.
      const server = this.ytext.toString();
      const text = base == null ? local : merge3(base, local, server);
      if (text !== server) {
        this.ydoc.transact(() => setText(this.ytext, text), 'codev:rebase');
        this._emit('rebased', this);
      }
    }
    this._emit('synced', this);
  }

  text() { return this.ytext.toString(); }

  destroy() { this._destroyDoc(); }
}

export class CollabProvider {
  /** @param {{ send: (u8: Uint8Array) => void, user?: object }} opts */
  constructor(opts) {
    this.sendFn = opts.send;
    this.user = opts.user || null;
    this.connected = false;
    this.docs = new Map();
  }

  _send(u8) { if (this.connected) this.sendFn(u8); }

  setUser(user) {
    this.user = user;
    this.docs.forEach(h => h.awareness.setLocalStateField('user', user));
  }

  setConnected(open) {
    this.connected = open;
    if (!open) this.docs.forEach(h => {
      // Only a synced copy is a good merge base (not one still catching up).
      if (h.synced && !h.dirtyOffline) h._lastOnlineText = h.text();
      h.synced = false;
    });
  }

  // Called when the server confirms an open_file (doc_open). Also used after a reconnect.
  openDoc(docId, epoch) {
    let h = this.docs.get(docId);
    if (!h) { h = new DocHandle(this, docId, epoch); this.docs.set(docId, h); }
    else if (h.epoch !== epoch) h._resetForNewEpoch(epoch);
    h._startSync();
    return h;
  }

  // The server refused our edits (we are view-only): drop the local copy,
  // take the server's again (no rebase of the refused text).
  resetDoc(docId) {
    const h = this.docs.get(docId);
    if (!h) return false;
    h.dirtyOffline = false;
    h._resetForNewEpoch(h.epoch);
    h._startSync();
    return true;
  }

  closeDoc(docId) {
    const h = this.docs.get(docId);
    if (!h) return;
    this.docs.delete(docId);
    h.destroy();
  }

  // Handle a binary frame from the server.
  handleFrame(data) {
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    const dec = decoding.createDecoder(u8);
    const type = decoding.readVarUint(dec);
    const docId = decoding.readVarString(dec);
    const h = this.docs.get(docId);
    if (!h) return;
    if (type === MSG_SYNC) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      encoding.writeVarString(enc, docId);
      const before = encoding.length(enc);
      const t = syncProtocol.readSyncMessage(dec, enc, h.ydoc, this);
      if (encoding.length(enc) > before) this._send(encoding.toUint8Array(enc));
      if (t === syncProtocol.messageYjsSyncStep2) h._onSyncStep2();
    } else if (type === MSG_AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(h.awareness, decoding.readVarUint8Array(dec), this);
    }
  }
}

export { Y };
