// Binary Yjs frames carried over the existing WebSocket next to the JSON messages.
// Frame: varUint messageType | varString docId | payload (y-protocols format)
// Text frames stay JSON; binary frames are always Yjs.
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const syncProtocol      = require('y-protocols/sync');
const awarenessProtocol = require('y-protocols/awareness');

const MSG_SYNC      = 0;
const MSG_AWARENESS = 1;

function header(type, docId) {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, type);
  encoding.writeVarString(enc, docId);
  return enc;
}

function syncStep1(entry) {
  const enc = header(MSG_SYNC, entry.id);
  syncProtocol.writeSyncStep1(enc, entry.ydoc);
  return encoding.toUint8Array(enc);
}

function updateFrame(entry, update) {
  const enc = header(MSG_SYNC, entry.id);
  syncProtocol.writeUpdate(enc, update);
  return encoding.toUint8Array(enc);
}

function awarenessFrame(entry, update) {
  const enc = header(MSG_AWARENESS, entry.id);
  encoding.writeVarUint8Array(enc, update);
  return encoding.toUint8Array(enc);
}

function fullAwarenessFrame(entry) {
  const states = entry.awareness.getStates();
  if (!states.size) return null;
  return awarenessFrame(entry, awarenessProtocol.encodeAwarenessUpdate(entry.awareness, [...states.keys()]));
}

// Handle one binary frame from `conn`. `lookup(docId)` must return the entry
// only if this connection has opened that doc. Returns a reply frame or null.
// A read-only connection may ask for the document (sync step 1) and share its
// cursor, but its step 2 / update messages are ignored.
function handleFrame(conn, data, lookup, { readOnly = false } = {}) {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  const dec = decoding.createDecoder(buf);
  const type  = decoding.readVarUint(dec);
  const docId = decoding.readVarString(dec);
  const entry = lookup(docId);
  if (!entry) return null;
  if (type === MSG_SYNC) {
    if (readOnly && decoding.peekVarUint(dec) !== syncProtocol.messageYjsSyncStep1) return null;
    const enc = header(MSG_SYNC, docId);
    const before = encoding.length(enc);
    syncProtocol.readSyncMessage(dec, enc, entry.ydoc, conn);
    return encoding.length(enc) > before ? encoding.toUint8Array(enc) : null;
  }
  if (type === MSG_AWARENESS) {
    awarenessProtocol.applyAwarenessUpdate(entry.awareness, decoding.readVarUint8Array(dec), conn);
  }
  return null;
}

module.exports = { MSG_SYNC, MSG_AWARENESS, syncStep1, updateFrame, awarenessFrame, fullAwarenessFrame, handleFrame };
