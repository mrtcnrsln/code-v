// WebSocket layer: sessions, chat, notes, version history, terminal and the
// collaborative documents (Yjs). Text frames are JSON messages, binary frames
// are Yjs sync/awareness messages (see yprotocol.js).
const uuidv4 = () => require('crypto').randomUUID();
const fs   = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// Stop a shell command with everything it started (npm run dev -> node -> …).
function killTree(proc) {
  if (!proc || proc.exitCode !== null) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
    else process.kill(-proc.pid, 'SIGTERM');   // detached -> own process group
  } catch { try { proc.kill(); } catch {} }
}

const Y = require('yjs');
const { DocManager } = require('./ydocs');
const yproto = require('./yprotocol');
const { isInside, resolveInside, relativeTo, sanitizeConfig, norm } = require('../lib/security');

const IS_WIN = process.platform === 'win32';
const COLORS = ['#60a5fa','#34d399','#f87171','#fbbf24','#a78bfa',
                '#fb923c','#38bdf8','#4ade80','#f472b6','#94a3b8'];
const MAX_VERSIONS = 50;
const MAX_NOTES_PER_FILE = 1000;

/**
 * @param {import('ws').Server} wss
 * @param {string} WORKSPACE default workspace
 * @param {object} wsConfig  WorkspaceConfig
 * @param {string} MODE      'client' | 'server'
 * @param {object} deps
 * @param {(req) => boolean} deps.isHost  decides host rights for a connection's upgrade request
 * @param {import('../lib/security').WorkspaceRoots} deps.roots
 * @param {string} [deps.dataDir]
 * @param {object} [deps.docOptions] options for DocManager (tests use short timers)
 */
module.exports = function setupCollaboration(wss, WORKSPACE, wsConfig, MODE, deps = {}) {
  const { roots } = deps;
  const isHostReq = deps.isHost || (() => false);
  const audit   = deps.audit || { log() {} };
  const ipOf    = deps.clientIp || (req => req?.socket?.remoteAddress || '');
  const perms   = deps.permissions || { canEdit: () => true, guestsCanEdit: () => true, set() {}, setDefault() {}, onChange() {} };
  // Server edition: rights inside one person's session come from that session
  // (owner / member edit|view / disk quota), not from the P2P host policy.
  const spaceAccess = (c) => deps.spaceAccess ? deps.spaceAccess(c.workspace, c.user) : null;
  const canEdit = c => {
    const a = spaceAccess(c);
    if (a) return !!(a.allowed && a.canEdit);
    return perms.canEdit({ isHost: c.isHost, sid: c.sid, perm: c.user?.perm });
  };
  // Who may run commands (terminal, tasks): the host; in the server edition an
  // admin, or a session owner when the admin allows it (spaceTerminal).
  const canRun = c => {
    if (c.isHost) return true;
    const a = spaceAccess(c);
    return !!(a && a.allowed && a.role === 'owner' && wsConfig.get('spaceTerminal') === true);
  };
  // Rooms: in the server edition every session (workspace) has its own people
  // list, chat and shared terminal; in a P2P session everyone is in one room.
  const roomOf = c => (deps.roomOf ? deps.roomOf(c) : '');
  const inRoom = (c, room) => room === undefined || roomOf(c) === room;
  // Automatic history snapshot while people only rely on autosave (no Ctrl+S).
  const AUTO_SNAPSHOT_MS = Number(process.env.CODEV_AUTO_SNAPSHOT_MS) || 10 * 60 * 1000;
  const clients  = new Map();
  const versions = new Map();   // abs path (normalised) -> [{ version, content, ts, author }]
  const comments = new Map();   // abs path (normalised) -> [comment]
  const chats    = new Map();   // room -> last 200 chat messages
  const chatOf   = room => { if (!chats.has(room)) chats.set(room, []); return chats.get(room); };
  let   colorIdx = 0;

  // ── Persistence: history + notes ─────────────
  const DATA_DIR  = deps.dataDir || (process.env.CODEV_DATA_DIR || path.join(__dirname, '../../data'));
  const HIST_FILE = path.join(DATA_DIR, 'history.json');
  const COMM_FILE = path.join(DATA_DIR, 'comments.json');
  // Old files used paths relative to the default workspace as keys.
  const keyOf = p => norm(path.isAbsolute(p) ? p : path.resolve(WORKSPACE, p));

  function loadPersisted() {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      if (fs.existsSync(HIST_FILE)) {
        const data = JSON.parse(fs.readFileSync(HIST_FILE, 'utf-8'));
        Object.entries(data).forEach(([k, v]) => versions.set(keyOf(k), v));
        console.log(`[collab] Loaded history for ${versions.size} files`);
      }
      if (fs.existsSync(COMM_FILE)) {
        const data = JSON.parse(fs.readFileSync(COMM_FILE, 'utf-8'));
        Object.entries(data).forEach(([k, v]) => comments.set(keyOf(k), v));
      }
    } catch (e) { console.error('[collab] Load error:', e.message); }
  }

  function savePersisted() {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const histObj = {};
      versions.forEach((v, k) => { histObj[k] = v; });
      const tmpH = HIST_FILE + '.tmp';
      fs.writeFileSync(tmpH, JSON.stringify(histObj), 'utf-8'); fs.renameSync(tmpH, HIST_FILE);
      const commObj = {};
      comments.forEach((v, k) => { v.forEach(refreshLine); commObj[k] = v; });
      const tmpC = COMM_FILE + '.tmp';
      fs.writeFileSync(tmpC, JSON.stringify(commObj), 'utf-8'); fs.renameSync(tmpC, COMM_FILE);
    } catch (e) { console.error('[collab] Save error:', e.message); }
  }

  // Notes and saves are written within a second, in one go, instead of the
  // whole history file being rewritten on every single note or save.
  let persistSoonTimer = null;
  function persistSoon() {
    if (persistSoonTimer) return;
    persistSoonTimer = setTimeout(() => { persistSoonTimer = null; savePersisted(); }, 1000);
    if (persistSoonTimer.unref) persistSoonTimer.unref();
  }
  const persistTimer = setInterval(savePersisted, 30000);
  if (persistTimer.unref) persistTimer.unref();
  loadPersisted();

  // ── Helpers ───────────────────────────────────
  function send(ws, data) {
    if (ws.readyState !== 1) return;
    ws.send(JSON.stringify(data));
    deps.metrics?.count('wsOut');
  }
  function sendBin(ws, u8) {
    if (u8 && ws.readyState === 1) ws.send(u8, { binary: true });
  }
  function broadcastAll(data, room) {
    const msg = JSON.stringify(data);
    clients.forEach(c => { if (c.ws.readyState === 1 && inRoom(c, room)) c.ws.send(msg); });
  }
  function broadcast(data, skipId, room) {
    const msg = JSON.stringify(data);
    clients.forEach((c, id) => { if (id !== skipId && c.ws.readyState === 1 && inRoom(c, room)) c.ws.send(msg); });
  }
  // Path of `abs` as client `c` knows it (relative to its workspace, '/' separators).
  function relFor(c, abs) {
    return relativeTo(c.workspace, abs);
  }
  // Send a per-client message to everyone whose workspace contains `abs`.
  function sendPerClient(abs, build, filter = () => true) {
    clients.forEach(c => {
      if (!filter(c)) return;
      const rel = relFor(c, abs);
      if (rel !== null) send(c.ws, build(c, rel));
    });
  }
  function updateSessionList() {
    wsConfig.set('_activeSessions', sessionList());
  }
  function sessionList() {
    return [...clients.values()].map(c => ({
      id: c.id, name: c.name, color: c.color, username: c.user?.username || null, source: c.user?.source || null,
      role: c.user?.role || null, ip: c.ip, activeFile: c.activeFile, isHost: c.isHost, connectedAt: c.connectedAt,
    }));
  }
  function versionList(key) {
    return (versions.get(key) || []).map(v => ({ version: v.version, ts: v.ts, author: v.author }));
  }
  function saveVersion(key, content, author) {
    if (!versions.has(key)) versions.set(key, []);
    const hist = versions.get(key);
    const last = hist[hist.length - 1];
    if (last && last.content === content) return;
    // Numbers keep increasing after old entries are dropped (they used to repeat at 51).
    hist.push({ version: (last ? last.version : 0) + 1, content, ts: Date.now(), author });
    while (hist.length > MAX_VERSIONS) hist.shift();
  }
  function publicComment(cm, rel, viewer) {
    const { abs, ownerSid, ...rest } = cm;
    const parent = cm.parentId ? findComment(cm.parentId) : null;
    return { ...rest, line: parent ? refreshLine(parent) : refreshLine(cm), path: rel,
      canDelete: !!viewer && (viewer.isHost || (!!ownerSid && ownerSid === viewer.sid)) };
  }
  function findComment(id) {
    for (const list of comments.values()) { const cm = list.find(x => x.id === id); if (cm) return cm; }
    return null;
  }
  // Everyone in the session (room), as each client sees it.
  function roster(room) {
    return [...clients.values()].filter(u => u.name && inRoom(u, room))
      .map(u => ({ id: u.id, name: u.name, color: u.color, activeFile: u.activeFile, isHost: u.isHost, canEdit: canEdit(u) }));
  }
  function sendRoster() {
    const byRoom = new Map();
    clients.forEach(c => {
      const room = roomOf(c);
      if (!byRoom.has(room)) byRoom.set(room, roster(room));
      send(c.ws, { type: 'roster', users: byRoom.get(room), guestsCanEdit: perms.guestsCanEdit() });
    });
  }
  perms.onChange(() => {
    clients.forEach(c => send(c.ws, { type: 'permissions', canEdit: canEdit(c), guestsCanEdit: perms.guestsCanEdit() }));
    sendRoster();
  });

  // ── Note anchors ──────────────────────────────
  // A note is stored with a line number, and while its file is open it is also
  // anchored with a Yjs RelativePosition at the start of that line, so edits
  // above it (by anyone, or on disk) move it along. The line is re-read from
  // the anchor whenever notes are sent, saved, or the doc leaves memory.
  const anchors = new Map();   // comment id -> { entry, rpos }
  function lineStart(text, line) {
    let idx = 0;
    for (let l = 1; l < line; l++) { const j = text.indexOf('\n', idx); if (j < 0) return text.length; idx = j + 1; }
    return idx;
  }
  function lineOf(text, idx) {
    let n = 1;
    for (let i = text.indexOf('\n'); i >= 0 && i < idx; i = text.indexOf('\n', i + 1)) n++;
    return n;
  }
  function anchor(cm, entry) {
    const text = entry.ytext.toString();
    const rpos = Y.createRelativePositionFromTypeIndex(entry.ytext, Math.min(lineStart(text, cm.line), text.length));
    anchors.set(cm.id, { entry, rpos });
  }
  function refreshLine(cm) {
    const entry = cm.abs && docs.getByPath(cm.abs);
    if (!entry) return cm.line;
    const a = anchors.get(cm.id);
    if (!a || a.entry !== entry) { anchor(cm, entry); return cm.line; }
    const pos = Y.createAbsolutePositionFromRelativePosition(a.rpos, entry.ydoc);
    if (!pos) { anchor(cm, entry); return cm.line; }
    cm.line = lineOf(entry.ytext.toString(), pos.index);
    return cm.line;
  }

  // ── Shared documents ──────────────────────────
  const docs = new DocManager({
    ...(deps.docOptions || {}),
    onUpdate(entry, update, origin) {
      if (origin && origin.name) entry.lastEditor = origin.name;
      const frame = yproto.updateFrame(entry, update);
      entry.conns.forEach(c => { if (c !== origin) sendBin(c.ws, frame); });
    },
    onAwareness(entry, update, origin) {
      const frame = yproto.awarenessFrame(entry, update);
      entry.conns.forEach(c => { if (c !== origin) sendBin(c.ws, frame); });
    },
    onEvict(entry) {
      // Keep notes on the right line after the doc leaves memory.
      (comments.get(norm(entry.abs)) || []).forEach(cm => { refreshLine(cm); anchors.delete(cm.id); });
    },
    onWritten(entry, text) {
      // Autosaved: clients drop their "unsaved" dot; a history snapshot now and then.
      entry.conns.forEach(c => send(c.ws, { type: 'written', docId: entry.id, ts: Date.now() }));
      const key = norm(entry.abs);
      const last = (versions.get(key) || []).slice(-1)[0];
      if (!entry.explicitSave && (!last || Date.now() - last.ts >= AUTO_SNAPSHOT_MS)) saveVersion(key, text, (entry.lastEditor || '?') + ' (otomatik)');
    },
    onClosed(entry, reason) {
      entry.conns.forEach(c => {
        c.docs.delete(entry.id);
        send(c.ws, { type: 'doc_closed', docId: entry.id, path: relFor(c, entry.abs), reason });
      });
    },
  });

  // Doc of a message: by docId when the client has it open, else by path.
  function docFor(c, msg) {
    if (msg.docId && c.docs.has(msg.docId)) return c.docs.get(msg.docId);
    if (typeof msg.path !== 'string') return null;
    const full = resolveInside(c.workspace, msg.path);
    return full ? docs.getByPath(full) : null;
  }

  // ── Connection handling ───────────────────────
  wsConfig.set('_activeSessions', []);
  // Close one connection (4001 = kicked, 4003 = the host ended the session;
  // the client does not reconnect after either).
  function kick(id, reason = 'kicked', code = 4001) {
    const c = clients.get(id);
    if (!c) return false;
    // Close reasons are limited to 123 bytes; Turkish letters take two.
    let r = String(reason); while (Buffer.byteLength(r) > 120) r = r.slice(0, -1);
    try { c.ws.close(code, r); } catch {}
    return true;
  }
  // Close every connection of an account (role change, delete, sign-out).
  function kickUser(username, reason = 'kicked') {
    let n = 0;
    clients.forEach(c => { if (c.user?.username === username && kick(c.id, reason)) n++; });
    return n;
  }

  const pingTimer = setInterval(() => {
    clients.forEach(c => {
      if (c.alive === false) { try { c.ws.terminate(); } catch {} return; }
      c.alive = false;
      try { c.ws.ping(); } catch {}
    });
  }, deps.pingMs || 25000);
  if (pingTimer.unref) pingTimer.unref();

  wss.on('connection', (ws, req) => {
    // One misbehaving client (e.g. a message over maxPayload) must not crash the server:
    // without an 'error' listener ws re-throws it as an uncaught exception.
    ws.on('error', e => console.warn('[ws] client connection error:', e.code || e.message));
    const id    = uuidv4().slice(0, 8);
    const color = COLORS[colorIdx++ % COLORS.length];
    const user  = req?.codevUser || null;
    const isHost = !!isHostReq(req, user);

    const client = {
      id, ws, user, name: null, color, activeFile: null,
      sid: user?.sid || 'conn:' + id,
      // null = this person may not use the default workspace (server edition):
      // they pick one of their sessions first (set_workspace).
      workspace: roots ? roots.fallback(isHost, user) : WORKSPACE,
      isHost, connectedAt: Date.now(), alive: true, ip: ipOf(req),
      docs: new Map(),          // docId -> entry (docs this connection has open)
      awarenessIds: new Map(),  // docId -> Set(awareness clientID)
      procs: new Map(),         // terminal/task id -> kill()
    };
    clients.set(id, client);
    audit.log('ws.connect', { user: user?.username || null, ip: client.ip, session: id, host: isHost });
    ws.on('pong', () => { client.alive = true; });

    ws.on('message', (raw, isBinary) => {
      const c = clients.get(id); if (!c) return;
      c.alive = true;
      deps.metrics?.count('wsIn');
      if (isBinary) {
        try {
          const reply = yproto.handleFrame(c, raw, docId => c.docs.get(docId) || null, { readOnly: !canEdit(c), onRejected: entry => {
            // A view-only client typed (e.g. just before the host took its rights
            // away): tell it to drop its copy and take the server's again.
            // At most one per doc per 300 ms; a later refusal in that window
            // gets one more reset at its end.
            c.resetAt = c.resetAt || new Map();
            const st = c.resetAt.get(entry.id) || { at: 0, timer: null };
            c.resetAt.set(entry.id, st);
            const fire = () => { st.timer = null; st.at = Date.now(); send(ws, { type: 'doc_reset', docId: entry.id }); };
            const wait = 300 - (Date.now() - st.at);
            if (wait <= 0) fire();
            else if (!st.timer) st.timer = setTimeout(fire, wait);
          } });
          sendBin(ws, reply);
        } catch (e) { console.error('[collab] bad frame:', e.message); }
        return;
      }
      let msg; try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      try { handleMessage(c, msg); }
      catch (e) { console.error('[collab] message error:', msg.type, e.message); }
    });

    ws.on('close', (code) => {
      clients.delete(id);
      audit.log('ws.disconnect', { user: user?.username || client.name || null, ip: client.ip, session: id, code, secs: Math.round((Date.now() - client.connectedAt) / 1000) });
      client.procs.forEach(kill => kill());
      client.docs.forEach(entry => docs.unsubscribe(entry, client));
      client.docs.clear();
      broadcast({ type: 'user_left', userId: id }, undefined, roomOf(client));
      updateSessionList();
      sendRoster();
    });
  });

  // Messages that work before a workspace is chosen.
  const NO_WORKSPACE_OK = new Set(['join', 'set_workspace', 'ping', 'cursor', 'awareness']);
  function handleMessage(c, msg) {
    const ws = c.ws;
    if (!c.workspace && !NO_WORKSPACE_OK.has(msg.type)) { send(ws, { type: 'workspace_required' }); return; }
    switch (msg.type) {

      case 'join':
        c.name = String(msg.name || c.user?.displayName || 'Guest').slice(0, 32);
        send(ws, {
          type: 'welcome', id: c.id, color: c.color,
          workspace: c.workspace, isHost: c.isHost, canEdit: canEdit(c), guestsCanEdit: perms.guestsCanEdit(),
          config: sanitizeConfig(wsConfig.get()),
          users: roster(roomOf(c)).filter(u => u.id !== c.id),
          chatHistory: chatOf(roomOf(c)).slice(-100)
        });
        broadcast({ type: 'user_joined', user: { id: c.id, name: c.name, color: c.color, isHost: c.isHost, canEdit: canEdit(c) } }, c.id, roomOf(c));
        updateSessionList();
        sendRoster();
        break;

      case 'set_workspace': {
        const ws2 = roots ? roots.resolve(msg.path, c.isHost, c.user) : msg.path;
        if (!ws2) { send(ws, { type: 'workspace_denied', path: msg.path }); break; }
        const before = roomOf(c);
        c.workspace = ws2;
        const after = roomOf(c);
        if (before !== after) {
          // Another session (server edition): leave the old room, enter the new one.
          c.docs.forEach(entry => docs.unsubscribe(entry, c));
          c.docs.clear();
          if (c.name) {
            broadcast({ type: 'user_left', userId: c.id }, c.id, before);
            broadcast({ type: 'user_joined', user: { id: c.id, name: c.name, color: c.color, isHost: c.isHost, canEdit: canEdit(c) } }, c.id, after);
          }
        }
        send(ws, { type: 'workspace_changed', workspace: c.workspace, canEdit: canEdit(c), space: spaceAccess(c)?.space ? { id: spaceAccess(c).space.id, name: spaceAccess(c).space.name, role: spaceAccess(c).role, over: spaceAccess(c).over } : null });
        if (before !== after) {
          send(ws, { type: 'chat_history', messages: chatOf(after).slice(-100) });
          send(ws, { type: 'permissions', canEdit: canEdit(c), guestsCanEdit: perms.guestsCanEdit() });
          sendRoster();
        }
        break;
      }

      case 'open_file': {
        const full = resolveInside(c.workspace, msg.path);
        if (!full) { send(ws, { type: 'open_error', path: msg.path, error: 'Geçersiz yol' }); break; }
        let entry;
        try { entry = docs.open(full); }
        catch (e) {
          const error = e.code === 'EBINARY' ? 'İkili dosya düzenlenemez'
            : e.code === 'ETOOBIG' ? 'Dosya çok büyük (>10MB)' : e.message;
          send(ws, { type: 'open_error', path: msg.path, error });
          break;
        }
        docs.subscribe(entry, c);
        c.docs.set(entry.id, entry);
        c.activeFile = msg.path;
        send(ws, { type: 'doc_open', path: msg.path, docId: entry.id, epoch: entry.epoch, pane: msg.pane || 1, eol: entry.eol === '\r\n' ? 'CRLF' : 'LF' });
        sendBin(ws, yproto.syncStep1(entry));
        sendBin(ws, yproto.fullAwarenessFrame(entry));
        broadcast({ type: 'user_focus', userId: c.id, file: msg.path }, c.id, roomOf(c));
        const fileComments = comments.get(norm(full)) || [];
        if (fileComments.length) {
          send(ws, { type: 'file_comments', path: msg.path, comments: fileComments.map(cm => publicComment(cm, msg.path, c)) });
        }
        updateSessionList();
        break;
      }

      case 'close_file': {
        const entry = docFor(c, msg);
        if (!entry || !c.docs.has(entry.id)) break;
        c.docs.delete(entry.id);
        docs.unsubscribe(entry, c);
        break;
      }

      case 'user_focus':
        c.activeFile = typeof msg.file === 'string' ? msg.file.slice(0, 1024) : null;
        broadcast({ type: 'user_focus', userId: c.id, file: c.activeFile }, c.id, roomOf(c));
        updateSessionList();
        break;

      case 'save': {
        if (!canEdit(c)) { send(ws, { type: 'read_only' }); break; }
        const entry = docFor(c, msg);
        if (!entry) break;
        entry.explicitSave = true;
        const content = docs.save(entry);
        entry.explicitSave = false;
        const key = norm(entry.abs);
        saveVersion(key, content, c.name);
        persistSoon();
        const list = versionList(key);
        sendPerClient(entry.abs, (cl, rel) => ({ type: 'saved', path: rel, docId: entry.id, by: c.name, byMe: cl === c, ts: Date.now() }));
        sendPerClient(entry.abs, (cl, rel) => ({ type: 'versions', path: rel, versions: list }),
          cl => cl === c || cl.docs.has(entry.id));
        break;
      }

      case 'discard': {
        // Back to the last explicit save (or to the text at open). Unlike the old
        // "reload from disk", this is not undone by the 2 s autosave.
        if (!canEdit(c)) { send(ws, { type: 'read_only' }); break; }
        const entry = docFor(c, msg);
        if (!entry) break;
        docs.discard(entry);
        sendPerClient(entry.abs, (cl, rel) => ({ type: 'discarded', path: rel, docId: entry.id, by: c.name }),
          cl => cl.docs.has(entry.id));
        break;
      }

      case 'chat': {
        if (typeof msg.text !== 'string' || !msg.text.trim()) break;
        // 20 messages per 10 s per connection is plenty for people, not for a flood.
        const now = Date.now();
        c.chatTimes = (c.chatTimes || []).filter(t => now - t < 10000);
        if (c.chatTimes.length >= 20) { send(ws, { type: 'chat_throttled' }); break; }
        c.chatTimes.push(now);
        const chatMsg = { type: 'chat', id: uuidv4().slice(0,8), userId: c.id, name: c.name, color: c.color, text: msg.text.slice(0, 2000), ts: Date.now() };
        const room = roomOf(c), list = chatOf(room);
        list.push(chatMsg);
        if (list.length > 200) list.shift();
        broadcastAll(chatMsg, room);
        break;
      }

      case 'comment': {
        const full = resolveInside(c.workspace, msg.path);
        if (!full || typeof msg.text !== 'string' || !msg.text.trim()) break;
        // Like chat: 20 notes per 10 s per person is plenty, a flood is not
        // (every note is kept and written to disk).
        const now = Date.now();
        c.noteTimes = (c.noteTimes || []).filter(t => now - t < 10000);
        if (c.noteTimes.length >= 20) { send(ws, { type: 'comment_throttled' }); break; }
        c.noteTimes.push(now);
        const key = norm(full);
        if ((comments.get(key) || []).length >= MAX_NOTES_PER_FILE) { send(ws, { type: 'comment_throttled', full: true }); break; }
        // A reply belongs to a note of the same file.
        const parent = msg.parentId ? (comments.get(key) || []).find(x => x.id === msg.parentId && !x.parentId) : null;
        if (msg.parentId && !parent) break;
        const comment = { id: uuidv4().slice(0,8), userId: c.id, name: c.name, color: c.color, abs: full, ownerSid: c.sid,
          line: parent ? parent.line : (Number(msg.line) || 1), text: msg.text.slice(0, 4000), ts: Date.now(),
          ...(parent ? { parentId: parent.id } : {}) };
        if (!comments.has(key)) comments.set(key, []);
        comments.get(key).push(comment);
        if (parent && parent.resolved) parent.resolved = false;   // a reply reopens the thread
        const entry = docs.getByPath(full);
        if (entry && !parent) anchor(comment, entry);
        sendPerClient(full, (cl, rel) => ({ type: 'comment', ...publicComment(comment, rel, cl) }));
        if (parent) sendPerClient(full, (cl, rel) => ({ type: 'comment', ...publicComment(parent, rel, cl) }));
        persistSoon();
        break;
      }

      case 'comment_resolve':
      case 'comment_delete': {
        const cm = typeof msg.id === 'string' ? findComment(msg.id) : null;
        if (!cm || relFor(c, cm.abs) === null) break;
        const key = norm(cm.abs);
        if (msg.type === 'comment_resolve') {
          if (cm.parentId) break;
          cm.resolved = msg.resolved !== false;
          cm.resolvedBy = cm.resolved ? c.name : undefined;
          sendPerClient(cm.abs, (cl, rel) => ({ type: 'comment', ...publicComment(cm, rel, cl) }));
        } else {
          if (!(c.isHost || cm.ownerSid === c.sid)) break;
          const gone = new Set([cm.id, ...(comments.get(key) || []).filter(x => x.parentId === cm.id).map(x => x.id)]);
          comments.set(key, (comments.get(key) || []).filter(x => !gone.has(x.id)));
          gone.forEach(id => anchors.delete(id));
          sendPerClient(cm.abs, () => ({ type: 'comment_deleted', ids: [...gone] }));
        }
        persistSoon();
        break;
      }

      // ── Host controls ──────────────────────────
      case 'set_permission': {
        if (!c.isHost) break;
        const target = clients.get(String(msg.userId || ''));
        if (!target || target.isHost) break;
        perms.set(target.sid, msg.canEdit === null ? null : !!msg.canEdit);
        audit.log('permission.set', { user: c.user?.username || c.name, target: target.name, canEdit: msg.canEdit });
        break;
      }
      case 'set_guests_can_edit': {
        if (!c.isHost) break;
        perms.setDefault(!!msg.value);
        audit.log('permission.default', { user: c.user?.username || c.name, guestsCanEdit: !!msg.value });
        break;
      }
      case 'kick': {
        if (!c.isHost) break;
        const target = clients.get(String(msg.userId || ''));
        if (!target || target === c) break;
        audit.log('session.kick', { user: c.user?.username || c.name, target: target.name });
        broadcast({ type: 'chat_sys', text: `${target.name} oturumdan çıkarıldı` }, undefined, roomOf(target));
        // Their key stops working: coming back needs a new password or invite.
        deps.onKick?.(target);
        kick(target.id, 'Host sizi oturumdan çıkardı');
        break;
      }
      // "Follow me": everyone else starts following the sender (host only).
      case 'summon': {
        if (!c.isHost) break;
        broadcast({ type: 'summon', userId: c.id, name: c.name, file: c.activeFile }, c.id, roomOf(c));
        break;
      }

      case 'get_versions': {
        const full = resolveInside(c.workspace, msg.path);
        if (!full) break;
        send(ws, { type: 'versions', path: msg.path, versions: versionList(norm(full)) });
        break;
      }

      case 'get_version_content': {
        const full = resolveInside(c.workspace, msg.path);
        if (!full) break;
        const v = (versions.get(norm(full)) || []).find(h => h.version === msg.version);
        send(ws, { type: 'version_content', path: msg.path, version: msg.version, content: v?.content ?? '' });
        break;
      }

      case 'restore_version': {
        if (!canEdit(c)) { send(ws, { type: 'read_only' }); break; }
        const full = resolveInside(c.workspace, msg.path);
        if (!full) break;
        const v = (versions.get(norm(full)) || []).find(h => h.version === msg.version);
        if (!v) break;
        let entry = docs.getByPath(full);
        if (entry) docs.replaceText(entry, v.content, { writeNow: true, newBaseline: true });
        else {
          try { require('./ydocs').writeFileSafe(full, v.content); }
          catch (e) { send(ws, { type: 'open_error', path: msg.path, error: e.message }); break; }
        }
        sendPerClient(full, (cl, rel) => ({ type: 'version_restored', path: rel, version: v.version, by: c.name }));
        break;
      }

      case 'update_config': {
        const SHARED_SETTINGS = ['authEnabled','roomPassword','serverName','allowGuestAccess'];
        const cfg = msg.config && typeof msg.config === 'object' ? msg.config : {};
        const hasShared = Object.keys(cfg).some(k => SHARED_SETTINGS.includes(k));
        if (hasShared && c.isHost) {
          const sharedUpdate = {};
          SHARED_SETTINGS.forEach(k => { if (cfg[k] !== undefined) sharedUpdate[k] = cfg[k]; });
          wsConfig.set(sharedUpdate);
          audit.log('config.change', { user: c.user?.username || c.name, ip: c.ip, keys: Object.keys(sharedUpdate).join(','), via: 'ws' });
          broadcastAll({ type: 'session_updated', roomPassword: !!wsConfig.get('roomPassword'), serverName: wsConfig.get('serverName') });
        }
        send(ws, { type: 'config_ack', denied: hasShared && !c.isHost });
        break;
      }

      case 'tree_changed':
        broadcast({ type: 'fs_event', event: 'change', path: '' }, c.id, roomOf(c));
        break;

      case 'terminal_run': {
        if (!msg.cmd || typeof msg.cmd !== 'string') break;
        if (!canRun(c)) {
          send(ws, { type: 'terminal_chunk', id: msg.id, chunk: '[Terminal yalnızca host makinesinde kullanılabilir]\n', isErr: true });
          send(ws, { type: 'terminal_done', id: msg.id, code: 1 });
          break;
        }
        // Tasks may run in a sub-folder or a mounted folder (cwd is workspace-relative).
        const base = c.workspace || WORKSPACE;
        const cwd = msg.cwd ? resolveInside(base, String(msg.cwd)) : base;
        if (!cwd) { send(ws, { type: 'terminal_done', id: msg.id, code: 1 }); break; }
        audit.log(msg.task ? 'task.run' : 'terminal.run', { user: c.user?.username || c.name, ip: c.ip, cmd: msg.cmd, cwd });
        // Shared terminal: everyone sees the host's commands and their output
        // (only the host can run them).
        const runId = String(msg.id || '').slice(0, 80);
        const shared = wsConfig.get('shareTerminal') !== false;
        const termRoom = roomOf(c);
        const out = m => shared ? broadcastAll({ ...m, id: runId }, termRoom) : send(ws, { ...m, id: runId });
        out({ type: 'terminal_start', cmd: msg.cmd.slice(0, 2000), by: c.name, byId: c.id, task: !!msg.task,
          label: typeof msg.label === 'string' ? msg.label.slice(0, 80) : '', taskId: typeof msg.taskId === 'string' ? msg.taskId.slice(0, 200) : '', cwd: msg.cwd ? String(msg.cwd).slice(0, 200) : '' });
        const shell     = IS_WIN ? 'cmd' : 'sh';
        const shellArgs = IS_WIN ? ['/c', msg.cmd] : ['-c', msg.cmd];
        let proc;
        try {
          proc = spawn(shell, shellArgs, { cwd, env: process.env, windowsHide: true, detached: !IS_WIN });
        } catch (e) {
          out({ type: 'terminal_chunk', chunk: `Error: ${e.message}\n`, isErr: true });
          out({ type: 'terminal_done', code: 1 });
          break;
        }
        proc.stdout.on('data', d => out({ type: 'terminal_chunk', chunk: d.toString() }));
        proc.stderr.on('data', d => out({ type: 'terminal_chunk', chunk: d.toString(), isErr: true }));
        proc.on('error', e => {
          out({ type: 'terminal_chunk', chunk: `Error: ${e.message}\n`, isErr: true });
          out({ type: 'terminal_done', code: 1 });
        });
        proc.on('close', code => out({ type: 'terminal_done', code }));
        // One-off terminal commands stop after 30 s; tasks (dev servers, watchers)
        // run until stopped (terminal_kill) or the client disconnects.
        const id = runId;
        const kill = () => killTree(proc);
        const killer = msg.task ? null : setTimeout(kill, 30000);
        c.procs.set(id, kill);
        proc.on('close', () => { clearTimeout(killer); c.procs.delete(id); });
        break;
      }

      case 'terminal_kill': {
        const kill = c.procs.get(String(msg.id || ''));
        if (kill) kill();
        break;
      }
    }
  }

  // Disk events from the watcher (absolute paths).
  function onDiskChange(abs) {
    const entry = docs.getByPath(abs);
    if (!entry) return false;
    docs.onDiskChange(entry);
    return true;
  }
  function onDiskUnlink(abs) {
    const entry = docs.getByPath(abs);
    if (entry) docs.onDiskUnlink(entry);
  }

  function shutdown() {
    clearInterval(pingTimer); clearInterval(persistTimer); clearTimeout(persistSoonTimer);
    clients.forEach(c => c.procs.forEach(kill => kill()));
    const n = docs.flushAll();
    savePersisted();
    return n;
  }

  // A file-system event for an absolute path, sent to the clients whose
  // workspace contains it, with the path relative to that workspace.
  function fsEvent(abs, event) {
    sendPerClient(abs, (c, rel) => ({ type: 'fs_event', event, path: rel }));
  }

  // Rights changed outside the socket (server edition: session members, quota).
  function permissionsChanged() {
    clients.forEach(c => send(c.ws, { type: 'permissions', canEdit: canEdit(c), guestsCanEdit: perms.guestsCanEdit() }));
    sendRoster();
  }

  return { broadcastAll, docs, onDiskChange, onDiskUnlink, fsEvent, kick, kickUser, sessions: sessionList, flushAll: () => docs.flushAll(), shutdown, clients, permissionsChanged, send };
};
