const express   = require('express');
const http      = require('http');
const https     = require('https');
const fs        = require('fs');
const WebSocket = require('ws');
const path      = require('path');
const os        = require('os');
const net       = require('net');

const MODE = process.env.MODE
  || (process.argv.includes('--mode') ? process.argv[process.argv.indexOf('--mode') + 1] : null)
  || 'client';

const IS_SERVER_MODE = MODE === 'server';
const IS_ELECTRON    = process.env.ELECTRON === '1';

const fileRoutes   = require('./routes/files');
const gitRoutes    = require('./routes/git');
const searchRoutes = require('./routes/search');
const fmtRoutes    = require('./routes/formatter');
const taskRoutes   = require('./routes/tasks');
const authModule   = require('./routes/auth');
const adminRoutes  = require('./routes/admin');
const ldapRoutes   = require('./routes/ldap');
const setupCollab  = require('./ws/collaboration');
const setupLsp     = require('./lsp/bridge');
const { Permissions } = require('./lib/permissions');
const { InviteStore } = require('./lib/invites');
const { SessionState } = require('./lib/session');
const { PreviewProxy } = require('./lib/preview');
const setupWatcher = require('./store/watcher');
const WorkspaceConfig = require('./store/config');
const { WorkspaceRoots, isLocalRequest, sanitizeConfig, mounts } = require('./lib/security');
const { RateLimiter, clientIp } = require('./lib/ratelimit');
const { AuditLog } = require('./lib/audit');
const { Metrics }  = require('./lib/metrics');
const { UserStore } = require('./store/users');

const DATA_DIR = process.env.CODEV_DATA_DIR || path.join(__dirname, '../data');

const WORKSPACE = process.env.WORKSPACE || process.cwd();
const wsConfig  = new WorkspaceConfig(WORKSPACE);

if (IS_SERVER_MODE)                      wsConfig.set('mode', 'server');
if (process.env.AUTH_ENABLED === 'true') wsConfig.set('authEnabled', true);
if (process.env.ROOM_PASSWORD)           wsConfig.set('roomPassword', process.env.ROOM_PASSWORD);
if (process.env.SERVER_NAME)             wsConfig.set('serverName',   process.env.SERVER_NAME);
if (process.env.JWT_SECRET)              wsConfig.set('jwtSecret',    process.env.JWT_SECRET);
wsConfig.set('isElectron', IS_ELECTRON);

// ── Find a free port ──────────────────────────
function findFreePort(startPort) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => resolve(findFreePort(startPort + 1)));
    server.listen(startPort, '0.0.0.0', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function start() {
  const preferredPort = parseInt(process.env.PORT || '3030');
  const PORT = await findFreePort(preferredPort);

  if (PORT !== preferredPort) {
    console.log(`[codev] Port ${preferredPort} in use, using ${PORT}`);
  }

  const app    = express();
  // HTTPS directly from Node when TLS_CERT and TLS_KEY point to PEM files
  // (otherwise put a TLS reverse proxy in front; see docs/TLS.md).
  let server, TLS = false, tlsOpts = null;
  if (process.env.TLS_CERT && process.env.TLS_KEY) {
    tlsOpts = { cert: fs.readFileSync(process.env.TLS_CERT), key: fs.readFileSync(process.env.TLS_KEY) };
    server = https.createServer(tlsOpts, app);
    TLS = true;
  } else server = http.createServer(app);
  if (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);

  const audit = new AuditLog(DATA_DIR);
  const users = new UserStore(DATA_DIR);
  const invites = new InviteStore(DATA_DIR);
  // Client mode: the host can end the session; the desktop app starts with it
  // closed (CODEV_START_CLOSED=1) until the host starts or resumes one.
  const session = new SessionState(DATA_DIR, { open: IS_SERVER_MODE || process.env.CODEV_START_CLOSED !== '1' });
  const SESSION_CLOSED = 'Oturum kapalı: host oturumu henüz başlatmadı ya da sonlandırdı';
  const closedFor = req => !IS_SERVER_MODE && !session.open && !isLocalRequest(req);
  const auth  = authModule(wsConfig, { audit, users, invites, session });
  const { router: authRouter, requireAuth, requireHost, isHostRequest } = auth;
  const roots = new WorkspaceRoots(WORKSPACE);
  mounts.load(path.join(DATA_DIR, 'mounts.json'));

  // WebSocket: when a token is required (accounts on or room password set) the
  // upgrade is refused without a valid one. Token comes as ?token=...
  // Connection attempts per IP (reconnect loops, scanners): 60 per minute.
  const wsLimiter = new RateLimiter({ max: Number(process.env.CODEV_WS_PER_MIN) || 60, windowMs: 60000 });
  let collab = null;
  // Two WebSocket endpoints on one HTTP server: "/lsp" (language servers) and
  // everything else (collaboration, as before).
  const lspWss = new WebSocket.Server({
    noServer: true,
    maxPayload: 16 * 1024 * 1024,
    verifyClient: (info, done) => {
      const ip = clientIp(info.req);
      if (!wsLimiter.hit(ip).ok) return done(false, 429, 'Too Many Requests');
      if (closedFor(info.req)) return done(false, 403, 'Session closed');
      let token = null;
      try { token = new URL(info.req.url, 'http://x').searchParams.get('token'); } catch {}
      const user = auth.verifyToken(token);
      if (auth.authRequired() && !user) return done(false, 401, 'Unauthorized');
      info.req.codevUser = user;
      done(true);
    },
  });
  const wss = new WebSocket.Server({
    noServer: true,
    maxPayload: 32 * 1024 * 1024,
    verifyClient: (info, done) => {
      const ip = clientIp(info.req);
      if (!wsLimiter.hit(ip).ok) return done(false, 429, 'Too Many Requests');
      if (closedFor(info.req)) { audit.log('ws.denied', { ip, reason: 'session_closed' }); return done(false, 403, 'Session closed'); }
      let token = null;
      try { token = new URL(info.req.url, 'http://x').searchParams.get('token'); } catch {}
      const user = auth.verifyToken(token);
      if (auth.authRequired() && !user) { audit.log('ws.denied', { ip, reason: token ? 'bad_token' : 'no_token' }); return done(false, 401, 'Unauthorized'); }
      const max = Number(wsConfig.get('maxUsers')) || 0;
      if (max && collab && collab.clients.size >= max && !(user?.role === 'admin')) {
        audit.log('ws.denied', { ip, user: user?.username, reason: 'max_users' });
        return done(false, 503, 'Server full');
      }
      info.req.codevUser = user;
      done(true);
    },
  });

  // Host rights (terminal, tasks, shared settings, opening any folder):
  // client mode -> the person on this machine; server mode -> admin accounts.
  const hostCheck = (req, user) => IS_SERVER_MODE ? user?.role === 'admin' : (isLocalRequest(req) || user?.role === 'admin');
  const docOptions = {};
  if (process.env.CODEV_SAVE_DEBOUNCE_MS) docOptions.debounceMs = Number(process.env.CODEV_SAVE_DEBOUNCE_MS);
  if (process.env.CODEV_DOC_GRACE_MS)     docOptions.graceMs    = Number(process.env.CODEV_DOC_GRACE_MS);
  let metrics = null;
  const permissions = new Permissions(wsConfig);
  const canEditReq = permissions.middleware(isHostRequest);
  collab = setupCollab(wss, WORKSPACE, wsConfig, MODE, {
    roots, isHost: hostCheck, docOptions, audit, clientIp, permissions,
    get metrics() { return metrics; },
  });
  server.on('upgrade', (req, socket, head) => {
    const target = String(req.url || '').split('?')[0] === '/lsp' ? lspWss : wss;
    target.handleUpgrade(req, socket, head, ws => target.emit('connection', ws, req));
  });
  const lsp = setupLsp(lspWss, { config: wsConfig, roots, isHost: hostCheck, audit, clientIp });
  metrics = new Metrics({ sources: { sessions: () => collab.clients.size, docs: () => collab.docs.byId.size } });
  app.use((req, res, next) => { metrics.count('http'); next(); });

  app.use(express.json({ limit: '50mb' }));
  app.use(express.static(path.join(__dirname, '../client/public')));

  // While the session is closed only the host (this machine) gets in; others
  // can still read /api/info to show "the host has not started a session".
  app.use('/api', (req, res, next) => {
    if (!closedFor(req) || req.path === '/info' || req.path === '/auth/config') return next();
    res.status(403).json({ ok: false, code: 'session_closed', error: SESSION_CLOSED });
  });
  app.use('/api/auth',   authRouter);
  // View-only guests: everything that changes files goes through canEditReq.
  const filesEdit = (req, res, next) => (req.method === 'GET' || req.path === '/open-folder') ? next() : canEditReq(req, res, next);
  const gitEdit   = (req, res, next) => req.method === 'GET' ? next() : canEditReq(req, res, next);
  const searchEdit = (req, res, next) => req.path === '/replace' ? canEditReq(req, res, next) : next();
  app.use('/api/files',  requireAuth, filesEdit, fileRoutes(WORKSPACE, { roots, isHostRequest, audit, onTreeChanged: ws => collab.fsEvent(ws, 'change'), docs: collab.docs, writeFileSafe: require('./ws/ydocs').writeFileSafe }));
  app.use('/api/git',    requireAuth, gitEdit, gitRoutes(WORKSPACE, { roots, isHostRequest, audit }));
  app.use('/api/search', requireAuth, searchEdit, searchRoutes(WORKSPACE, { roots, isHostRequest, audit, docs: collab.docs, writeFileSafe: require('./ws/ydocs').writeFileSafe }));
  app.use('/api/format', requireAuth, fmtRoutes(WORKSPACE));
  app.get('/api/lsp', requireAuth, (req, res) => res.json({ enabled: wsConfig.get('lspEnabled') !== false, guests: !!wsConfig.get('lspGuests'), servers: lsp.list(isHostRequest(req)) }));
  app.use('/api/tasks',  requireAuth, taskRoutes(WORKSPACE, { roots, isHostRequest }));

  if (IS_SERVER_MODE) {
    app.use('/api/admin', requireAuth, adminRoutes(wsConfig, { users, audit, metrics, collab }));
    app.use('/api/ldap',  requireAuth, requireHost, ldapRoutes(wsConfig, { audit }));
  }

  // Shared settings may only be changed by the host; secrets are never sent out.
  // Editor preferences anyone may change; everything else (tasks = commands the
  // host may run, snippets, server settings) only the host.
  const PREF_KEYS = ['theme', 'fontSize', 'fontFamily', 'tabSize', 'insertSpaces', 'wordWrap', 'formatOnSave', 'minimap', 'stickyScroll', 'rulers'];
  const NEVER_KEYS = ['jwtSecret', 'mode', 'isElectron', 'ldap', 'maxUsers', 'allowSelfRegister', 'sessionTimeout'];
  app.get('/api/config',         requireAuth, (_, res) => res.json({ ...sanitizeConfig(wsConfig.get()), mode: MODE }));
  app.post('/api/config',        requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const keys = Object.keys(body).filter(k => !k.startsWith('_') && !NEVER_KEYS.includes(k));
    if (keys.some(k => !PREF_KEYS.includes(k)) && !isHostRequest(req)) return res.status(403).json({ error: 'Only the host can change shared settings' });
    // Editor preferences are personal (kept in each browser); a guest's must not change the host's defaults.
    if (!isHostRequest(req)) return res.json({ ok: true, ignored: true });
    const update = {}; keys.forEach(k => { update[k] = body[k]; });
    wsConfig.set(update);
    if (keys.includes('guestsCanEdit')) permissions.changed();
    if (keys.some(k => !PREF_KEYS.includes(k))) audit.log('config.change', { user: req.user?.username, ip: clientIp(req), keys: keys.join(',') });
    res.json({ ok: true });
  });
  app.get('/api/snippets/:lang', requireAuth, (req, res) => res.json(wsConfig.getSnippets(req.params.lang)));

  // Shared preview: the host shares a local web server (dev server) with everyone.
  const previews = new PreviewProxy({ verifyToken: auth.verifyToken, authRequired: auth.authRequired, tls: tlsOpts, reserved: [PORT], audit,
    onChange: list => collab.broadcastAll({ type: 'previews', previews: list }) });
  app.get('/api/previews', requireAuth, (_, res) => res.json({ ok: true, previews: previews.list() }));
  app.get('/api/previews/detect', requireAuth, requireHost, async (_, res) => res.json({ ok: true, ports: await previews.detect() }));
  app.post('/api/previews', requireAuth, requireHost, async (req, res) => {
    try { res.json({ ok: true, preview: await previews.share(req.body?.port, { label: req.body?.label, by: req.user?.displayName || req.user?.username }) }); }
    catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });
  app.delete('/api/previews/:port', requireAuth, requireHost, (req, res) => res.json({ ok: previews.unshare(req.params.port, req.user?.username) }));

  // Invite links (host only). Revoking one also closes the sessions that used it.
  app.get('/api/invites', requireAuth, requireHost, (_, res) => res.json({ ok: true, invites: invites.all() }));
  app.post('/api/invites', requireAuth, requireHost, (req, res) => {
    try {
      const b = req.body || {};
      const inv = invites.create({ role: b.role, ttlHours: b.ttlHours, maxUses: b.maxUses, label: b.label, by: req.user?.displayName || req.user?.username });
      audit.log('invite.create', { user: req.user?.username, ip: clientIp(req), invite: inv.id, role: inv.role, ttlHours: b.ttlHours, maxUses: inv.maxUses });
      res.json({ ok: true, invite: inv });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });
  app.delete('/api/invites/:id', requireAuth, requireHost, (req, res) => {
    const id = String(req.params.id);
    if (!invites.revoke(id)) return res.status(404).json({ ok: false, error: 'Bulunamadı' });
    let n = 0;
    collab.clients.forEach(c => { if (c.user?.invite === id && collab.kick(c.id, 'Davet bağlantısı iptal edildi')) n++; });
    audit.log('invite.revoke', { user: req.user?.username, ip: clientIp(req), invite: id, closed: n });
    res.json({ ok: true, closed: n });
  });

  // ── Session: start / end (client mode) ──
  const guestCount = () => [...collab.clients.values()].filter(c => !c.isHost).length;
  const sessionInfo = () => ({ ...session.status(), guests: guestCount(), mode: MODE });
  // End: everyone is told and disconnected (4003), edits are written to disk,
  // invite links are revoked, the room password is cleared and old guest
  // tokens stop working. full=false (desktop app quitting) only tells guests
  // and closes their connections; links and tokens keep working next time.
  function endSession(by = '', { reason = 'Host oturumu sonlandırdı', full = true } = {}) {
    const flushed = collab.flushAll();
    let closed = 0;
    // A full end also closes the host's own tabs (they go back to the welcome
    // screen); when the app is only quitting the host's page keeps its sign-in.
    [...collab.clients.values()].forEach(c => {
      if (!c.isHost) { closed++; collab.kick(c.id, reason, 4003); }
      else if (full) collab.kick(c.id, reason, 4003);
    });
    lspWss.clients.forEach(ws => { try { ws.close(4003, 'Session ended'); } catch {} });
    let revoked = 0;
    if (full) {
      revoked = invites.revokeAll();
      previews.close();
      if (wsConfig.get('roomPassword') && !process.env.ROOM_PASSWORD) wsConfig.set('roomPassword', '');
      session.end(by);
    }
    audit.log(full ? 'session.end' : 'session.notify_quit', { user: by, closed, invites: revoked, flushed });
    return { closed, revoked, flushed };
  }
  app.get('/api/session', (req, res) => res.json({ ok: true, ...sessionInfo(), isHost: isHostRequest(req) }));
  app.post('/api/session/start', requireAuth, requireHost, (req, res) => {
    const was = session.open;
    session.start();
    if (!was) audit.log('session.start', { user: req.user?.displayName || req.user?.username, ip: clientIp(req) });
    res.json({ ok: true, ...sessionInfo() });
  });
  app.post('/api/session/end', requireAuth, requireHost, (req, res) => {
    if (IS_SERVER_MODE) return res.status(400).json({ ok: false, error: 'Sunucu modunda oturum sonlandırılmaz; yalnızca çıkış yapılır' });
    const r = endSession(req.user?.displayName || req.user?.username || 'host');
    res.json({ ok: true, ...r, ...sessionInfo() });
  });

  // Addresses others can use to join (for the invite dialog).
  app.get('/api/share-info', requireAuth, (req, res) => {
    const proto = TLS ? 'https' : 'http';
    const port = server.address()?.port || PORT;
    const urls = [];
    Object.values(os.networkInterfaces()).forEach(iface =>
      iface?.forEach(a => { if (a.family === 'IPv4' && !a.internal) urls.push(`${proto}://${a.address}:${port}`); }));
    const publicUrl = process.env.CODEV_PUBLIC_URL || (typeof wsConfig.get('publicUrl') === 'string' ? wsConfig.get('publicUrl') : '');
    res.json({ urls: publicUrl ? [publicUrl, ...urls] : urls, local: `${proto}://localhost:${port}`,
      hasRoomPassword: !!wsConfig.get('roomPassword'), authEnabled: !!wsConfig.get('authEnabled'),
      guestsCanEdit: permissions.guestsCanEdit(), isHost: isHostRequest(req) });
  });

  // Public info endpoint
  app.get('/api/info', (_, res) => res.json({
    mode: MODE, version: require('../package.json').version,
    serverName:      wsConfig.get('serverName') || 'CodeV',
    authEnabled:     !!wsConfig.get('authEnabled'),
    hasRoomPassword: !!(wsConfig.get('roomPassword')),
    isElectron:      IS_ELECTRON,
    sessionOpen:     session.open,
  }));

  app.get('/admin', (_, res) => res.sendFile(path.join(__dirname, '../client/public/admin.html')));
  app.get('*',      (_, res) => res.sendFile(path.join(__dirname, '../client/public/index.html')));

  mounts.all().forEach(abs => { if (fs.existsSync(abs)) roots.add(abs); });   // watch mounted folders
  setupWatcher(WORKSPACE, collab.broadcastAll, collab, roots);

  // Flush unsaved edits before exiting (Ctrl+C, docker stop, Electron quit).
  let stopping = false;
  const stop = (code = 0) => {
    if (stopping) return; stopping = true;
    lsp.shutdown();
    previews.close();
    const n = collab.shutdown();
    if (n) console.log(`[codev] Flushed ${n} file(s) before exit`);
    process.exit(code);
  };
  process.on('SIGINT',  () => stop(0));
  process.on('SIGTERM', () => stop(0));
  // Messages from the desktop app (electron/main.js).
  const reply = msg => { try { process.send && process.send(msg); } catch {} };
  process.on('message', m => {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'shutdown') {
      // Tell guests the host closed CodeV instead of leaving them reconnecting.
      let n = 0;
      if (!IS_SERVER_MODE) try { n += endSession('host', { reason: 'Host CodeV\'yi kapattı', full: !!m.endSession }).flushed || 0; } catch {}
      n += collab.shutdown();
      reply({ type: 'flushed', files: n });
    } else if (m.type === 'status') {
      reply({ type: 'status', id: m.id, ...sessionInfo(), port: server.address()?.port || PORT });
    } else if (m.type === 'end-session') {
      let r = {}; try { r = endSession('host'); } catch {}
      reply({ type: 'session-ended', id: m.id, ...r, ...sessionInfo() });
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    if (IS_ELECTRON) {
      process.send && process.send({ type: 'server-ready', port: PORT });
      console.log(`[codev] Server ready on port ${PORT}`);
      return;
    }
    const ips = [];
    Object.values(os.networkInterfaces()).forEach(iface =>
      iface?.forEach(a => { if (a.family === 'IPv4' && !a.internal) ips.push(a.address); })
    );
    const modeLabel = IS_SERVER_MODE ? 'ENTERPRISE SERVER' : 'P2P CLIENT HOST';
    console.log(`\n╔══════════════════════════════════════════╗`);
    console.log(`║  ${('CodeV ' + require('../package.json').version + ' — ' + modeLabel).padEnd(40)}║`);
    console.log(`╠══════════════════════════════════════════╣`);
    const proto = TLS ? 'https' : 'http';
    console.log(`║  Local:   ${proto}://localhost:${PORT}`.padEnd(44) + '║');
    ips.forEach(ip => console.log(`║  Network: ${proto}://${ip}:${PORT}`.padEnd(44) + '║'));
    if (IS_SERVER_MODE) console.log(`║  Admin:   ${proto}://localhost:${PORT}/admin`.padEnd(44) + '║');
    console.log(`╚══════════════════════════════════════════╝\n`);

    // Write port to temp file so Electron can read it
    if (process.env.PORT_FILE) {
      fs.writeFileSync(process.env.PORT_FILE, String(PORT));
    }
  });

  return PORT;
}

start().catch(e => { console.error('[codev] Failed to start:', e.message); process.exit(1); });
