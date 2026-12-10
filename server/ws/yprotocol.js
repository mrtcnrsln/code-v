// Binary Yjs frames carried over the existing WebSocket next to the JSON messages.
// Frame: varUint messageType | varString docId | payload (y-protocols format)
// Text frames stay JSON; binary frames are always Yjs.
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const syncProtocol      = require('y-protocols/sync');
const awarenessProtocol = require('y-protocols/awareness');
const Y = require('yjs');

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
// cursor, but its step 2 / update messages are ignored. When such a message
// holds something the server does not have (keystrokes that arrived after the
// host took edit rights away), `onRejected(entry)` is called so the client can
// be told to drop its copy; otherwise its text would differ from everyone
// else's and the refused edits would come back once it may edit again.
function handleFrame(conn, data, lookup, { readOnly = false, onRejected = null } = {}) {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  const dec = decoding.createDecoder(buf);
  const type  = decoding.readVarUint(dec);
  const docId = decoding.readVarString(dec);
  const entry = lookup(docId);
  if (!entry) return null;
  if (type === MSG_SYNC) {
    if (readOnly && decoding.peekVarUint(dec) !== syncProtocol.messageYjsSyncStep1) {
      if (onRejected) {
        try {
          decoding.readVarUint(dec);
          if (addsSomething(entry.ydoc, decoding.readVarUint8Array(dec))) onRejected(entry);
        } catch { onRejected(entry); }
      }
      return null;
    }
    const enc = header(MSG_SYNC, docId);
    const before = encoding.length(enc);
    syncProtocol.readSyncMessage(dec, enc, entry.ydoc, conn);
    return encoding.length(enc) > before ? encoding.toUint8Array(enc) : null;
  }
  if (type === MSG_AWARENESS) {
    const upd = ownAwareness(entry, conn, decoding.readVarUint8Array(dec));
    if (upd) awarenessProtocol.applyAwarenessUpdate(entry.awareness, upd, conn);
  }
  return null;
}

// A connection may only set its own cursor/selection: states of awareness ids
// that another connection uses are dropped, and the name, colour and id shown
// next to the cursor are the ones the server knows for this connection (no
// "Host" cursor from a guest). Returns the rewritten update or null.
function ownAwareness(entry, conn, update) {
  const dec = decoding.createDecoder(update);
  const n = decoding.readVarUint(dec);
  const keep = [];
  for (let i = 0; i < n; i++) {
    const clientID = decoding.readVarUint(dec);
    const clock = decoding.readVarUint(dec);
    let state = decoding.readVarString(dec);
    let taken = false;
    for (const other of entry.conns || []) {
      if (other !== conn && other.awarenessIds?.get(entry.id)?.has(clientID)) { taken = true; break; }
    }
    if (taken) continue;
    if (conn && conn.name && state !== 'null') {
      try {
        const st = JSON.parse(state);
        if (st && typeof st === 'object' && st.user && typeof st.user === 'object') {
          st.user.id = conn.id; st.user.name = conn.name; if (conn.color) st.user.color = conn.color;
          state = JSON.stringify(st);
        }
      } catch { continue; }
    }
    keep.push([clientID, clock, state]);
  }
  if (!keep.length) return null;
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, keep.length);
  for (const [id, clock, state] of keep) { encoding.writeVarUint(enc, id); encoding.writeVarUint(enc, clock); encoding.writeVarString(enc, state); }
  return encoding.toUint8Array(enc);
}

// Would applying `update` change `doc`? (new items, or deletions of items the
// doc still has). A step 2 from a client that is in sync adds nothing.
function addsSomething(doc, update) {
  // (encodeStateVectorFromUpdate is no use here: it only counts items from clock 0.)
  const { structs, ds } = Y.decodeUpdate(update);
  const ours = Y.decodeStateVector(Y.encodeStateVector(doc));
  for (const st of structs) {
    if (st instanceof Y.Skip) continue;
    if (st.id.clock + st.length > (ours.get(st.id.client) || 0)) return true;
  }
  if (!ds.clients.size) return false;
  const have = Y.createDeleteSetFromStructStore(doc.store).clients;
  for (const [client, ranges] of ds.clients) {
    const mine = have.get(client) || [];
    for (const { clock, len } of ranges) {
      // every clock in [clock, clock+len) must already be deleted here
      let c = clock; const end = clock + len;
      while (c < end) {
        const r = mine.find(x => x.clock <= c && c < x.clock + x.len);
        if (!r) return true;
        c = r.clock + r.len;
      }
    }
  }
  return false;
}

module.exports = { addsSomething, ownAwareness, MSG_SYNC, MSG_AWARENESS, syncStep1, updateFrame, awarenessFrame, fullAwarenessFrame, handleFrame };
