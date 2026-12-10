// LSP bridge: WebSocket /lsp?lang=<preset>&ws=<workspace>&token=<jwt>
//
// One language-server process per WebSocket connection, started in the
// client's workspace. The browser speaks JSON-RPC (one message per text frame);
// the bridge adds/removes the Content-Length framing.
//
// Security
//  - Only presets run (fixed command + args, found on PATH or in CodeV's own
//    node_modules/.bin). The host machine's owner may point a preset at another
//    binary with an env var (CODEV_LSP_TYPESCRIPT="/opt/tsls --stdio"), never
//    through the API.
//  - A language server executes project code (tsconfig plugins, build scripts,
//    cargo build.rs, …), so it is host-only unless the host turns on
//    `lspGuests`. `lspEnabled: false` turns the whole feature off.
//  - Paths: the client uses codev:///rel/path URIs; the bridge maps them to file
//    URIs inside the workspace (or a mounted folder) and refuses anything else.
//    Outgoing file URIs are mapped back; for guests, URIs outside the workspace
//    are reduced to external:///<basename>.
//  - Only a fixed list of LSP methods is forwarded (no workspace/executeCommand
//    for guests). Process limits: CODEV_LSP_MAX (default 8) in total, 3 per
//    user; idle connections close after CODEV_LSP_IDLE_MS (default 30 min).
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');
const { resolveInside, relativeTo, mounts } = require('../lib/security');

const IS_WIN = process.platform === 'win32';

const PRESETS = {
  typescript: { label: 'TypeScript / JavaScript', languages: ['typescript', 'javascript'], cmd: 'typescript-language-server', args: ['--stdio'],
                module: 'typescript-language-server/lib/cli.mjs',   // bundled (optional dependency): run with our own Node/Electron
                install: 'npm i -g typescript typescript-language-server' },
  python:     { label: 'Python (Pyright)', languages: ['python'], cmd: 'pyright-langserver', args: ['--stdio'], install: 'npm i -g pyright  (or pip install pyright)' },
  go:         { label: 'Go (gopls)', languages: ['go'], cmd: 'gopls', args: [], install: 'go install golang.org/x/tools/gopls@latest' },
  rust:       { label: 'Rust (rust-analyzer)', languages: ['rust'], cmd: 'rust-analyzer', args: [], install: 'rustup component add rust-analyzer' },
  cpp:        { label: 'C / C++ (clangd)', languages: ['c', 'cpp'], cmd: 'clangd', args: [], install: 'apt install clangd / brew install llvm / LLVM installer' },
};

const CLIENT_METHODS = new Set([
  'initialize', 'initialized', 'shutdown', 'exit', '$/cancelRequest', '$/setTrace',
  'textDocument/didOpen', 'textDocument/didChange', 'textDocument/didClose', 'textDocument/didSave', 'textDocument/willSave',
  'textDocument/completion', 'completionItem/resolve', 'textDocument/hover', 'textDocument/signatureHelp',
  'textDocument/definition', 'textDocument/typeDefinition', 'textDocument/implementation', 'textDocument/declaration',
  'textDocument/references', 'textDocument/documentHighlight', 'textDocument/documentSymbol',
  'textDocument/formatting', 'textDocument/rangeFormatting', 'textDocument/codeAction', 'codeAction/resolve',
  'textDocument/rename', 'textDocument/prepareRename', 'textDocument/foldingRange', 'textDocument/inlayHint',
  'textDocument/semanticTokens/full', 'textDocument/semanticTokens/range',
  'workspace/didChangeConfiguration', 'workspace/symbol',
]);
const HOST_ONLY_METHODS = new Set(['workspace/executeCommand']);

// ── Finding binaries ─────────────────────────────
function which(cmd) {
  const dirs = [path.join(__dirname, '../../node_modules/.bin'), ...(process.env.PATH || '').split(path.delimiter)].filter(Boolean);
  const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').map(e => e.toLowerCase()) : [''];
  for (const d of dirs) for (const e of exts) {
    const p = path.join(d, cmd + e);
    try { const st = fs.statSync(p); if (st.isFile() && (IS_WIN || (st.mode & 0o111))) return p; } catch {}
  }
  return null;
}
function bundled(mod) {
  try { return require.resolve(mod).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'); } catch { return null; }
}
function splitCmd(s) { return (s.match(/"[^"]*"|\S+/g) || []).map(x => x.replace(/^"|"$/g, '')); }

const cache = new Map();   // name -> { at, cmd, args }
function resolvePreset(name) {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < 30000) return hit;
  const p = PRESETS[name];
  let cmd = null, args = p.args;
  const override = process.env['CODEV_LSP_' + name.toUpperCase()];
  if (override) { const parts = splitCmd(override); cmd = which(parts[0]) || (path.isAbsolute(parts[0]) && fs.existsSync(parts[0]) ? parts[0] : null); args = parts.length > 1 ? parts.slice(1) : p.args; }
  else if (p.module && bundled(p.module)) { cmd = process.execPath; args = [bundled(p.module), ...p.args]; }
  else cmd = which(p.cmd);
  const r = { at: Date.now(), cmd, args };
  cache.set(name, r);
  return r;
}

function list(config, isHost) {
  const enabled = config.get('lspEnabled') !== false;
  const allowed = enabled && (isHost || !!config.get('lspGuests'));
  return Object.entries(PRESETS).map(([name, p]) => ({
    name, label: p.label, languages: p.languages, available: !!resolvePreset(name).cmd, allowed,
    install: isHost ? p.install : undefined,
  }));
}

// ── Content-Length framing ───────────────────────
function framer(onMessage) {
  let buf = Buffer.alloc(0);
  return chunk => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const sep = buf.indexOf('\r\n\r\n');
      if (sep < 0) { if (buf.length > 8192) buf = Buffer.alloc(0); return; }
      const m = /content-length:\s*(\d+)/i.exec(buf.slice(0, sep).toString('ascii'));
      if (!m) { buf = buf.slice(sep + 4); continue; }
      const len = Number(m[1]);
      if (buf.length < sep + 4 + len) return;
      const body = buf.slice(sep + 4, sep + 4 + len).toString('utf-8');
      buf = buf.slice(sep + 4 + len);
      onMessage(body);
    }
  };
}
const frame = s => { const b = Buffer.from(s, 'utf-8'); return Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`, 'ascii'), b]); };

// ── URI mapping ──────────────────────────────────
// Walk a JSON value; map strings (and object keys, for WorkspaceEdit.changes).
function mapDeep(v, fn) {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) return v.map(x => mapDeep(x, fn));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[fn(k)] = mapDeep(x, fn); return o; }
  return v;
}
class BadPath extends Error {}
// Only short single-token strings are URIs (document text that happens to
// start with "file:" must pass through untouched).
const looksUri = s => s.length < 4096 && !/\s/.test(s);
function toServer(workspace) {
  return s => {
    if (!looksUri(s)) return s;
    if (s.startsWith('codev:///')) {
      let rel; try { rel = decodeURIComponent(s.slice(9)); } catch { throw new BadPath(s); }
      const abs = resolveInside(workspace, rel);
      if (!abs) throw new BadPath(s);
      return pathToFileURL(abs).href;
    }
    if (/^file:/i.test(s)) throw new BadPath(s);   // clients only use codev:/// URIs
    return s;
  };
}
function toClient(workspace, isHost) {
  return s => {
    if (!/^file:\/\//i.test(s) || !looksUri(s)) return s;
    let abs; try { abs = fileURLToPath(s); } catch { return s; }
    const rel = relativeTo(workspace, abs);
    if (rel !== null) return 'codev:///' + rel.split('/').map(encodeURIComponent).join('/');
    return isHost ? s : 'external:///' + encodeURIComponent(path.basename(abs));
  };
}

// ── Bridge ───────────────────────────────────────
module.exports = function setupLsp(wss, { config, roots, isHost: isHostReq, audit = { log() {} }, clientIp = () => '' }) {
  const MAX = Number(process.env.CODEV_LSP_MAX) || 8;
  const PER_USER = 3;
  const IDLE = Number(process.env.CODEV_LSP_IDLE_MS) || 30 * 60 * 1000;
  const live = new Set();

  wss.on('connection', (ws, req) => {
    ws.on('error', e => console.warn('[lsp] client connection error:', e.code || e.message));
    const user = req.codevUser || null;
    const host = !!isHostReq(req, user);
    const who = user?.username || clientIp(req) || 'guest';
    const fail = (code, reason) => { try { ws.close(code, reason); } catch {} };
    let url; try { url = new URL(req.url, 'http://x'); } catch { return fail(1008, 'bad url'); }
    const name = url.searchParams.get('lang');
    if (!PRESETS[name]) return fail(1008, 'unknown language');
    if (config.get('lspEnabled') === false) return fail(1008, 'disabled');
    if (!host && !config.get('lspGuests')) return fail(1008, 'host only');
    const workspace = roots.resolve(url.searchParams.get('ws') || '', host, user);
    if (!workspace) return fail(1008, 'workspace');
    if (live.size >= MAX) return fail(1013, 'too many language servers');
    if ([...live].filter(l => l.who === who).length >= PER_USER) return fail(1013, 'too many language servers for this user');
    const preset = resolvePreset(name);
    if (!preset.cmd) return fail(1011, 'not installed');

    const shell = IS_WIN && /\.(cmd|bat)$/i.test(preset.cmd);   // npm shims; args are fixed, never from the client
    let proc;
    try { proc = spawn(shell ? `"${preset.cmd}"` : preset.cmd, preset.args, { cwd: workspace, stdio: ['pipe', 'pipe', 'pipe'], shell, windowsHide: true,
      // process.execPath is Electron in the desktop app: make it behave as Node.
      env: preset.cmd === process.execPath ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env }); }
    catch (e) { return fail(1011, 'spawn failed'); }
    const entry = { who, proc };
    live.add(entry);
    audit.log('lsp.start', { user: user?.username, ip: clientIp(req), lang: name, workspace });

    const out = toClient(workspace, host), inn = toServer(workspace);
    let idle = null;
    const touch = () => { clearTimeout(idle); idle = setTimeout(() => fail(1000, 'idle'), IDLE); };
    touch();
    let stderr = '';
    proc.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
    proc.stdout.on('data', framer(body => {
      let msg; try { msg = JSON.parse(body); } catch { return; }
      if (ws.readyState === 1) ws.send(JSON.stringify(mapDeep(msg, out)));
    }));
    proc.stdin.on('error', () => {});
    proc.on('error', () => fail(1011, 'language server failed'));
    proc.on('exit', code => {
      live.delete(entry); clearTimeout(idle);
      if (ws.readyState === 1) fail(1011, code ? `exited (${code}) ${stderr.split('\n').filter(Boolean).pop() || ''}`.slice(0, 120) : 'exited');
    });

    const reply = (id, message) => { if (id !== undefined && ws.readyState === 1) ws.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message } })); };
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      touch();
      let msg; try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
      if (msg.method) {
        if (!CLIENT_METHODS.has(msg.method) && !(host && HOST_ONLY_METHODS.has(msg.method))) return reply(msg.id, 'Method not allowed by CodeV');
      } else if (msg.id === undefined) return;   // neither request, notification nor response
      try { msg = mapDeep(msg, inn); } catch (e) { return reply(msg.id, 'Path outside the workspace'); }
      if (msg.method === 'initialize') {
        const p = msg.params = msg.params || {};
        const wsUri = pathToFileURL(workspace).href;
        p.processId = process.pid;   // the server exits if CodeV dies
        p.rootUri = wsUri; p.rootPath = workspace;
        p.workspaceFolders = [{ uri: wsUri, name: path.basename(workspace) || 'workspace' },
          ...mounts.list(workspace).map(m => ({ uri: pathToFileURL(m.path).href, name: '@' + m.name }))];
      }
      try { proc.stdin.write(frame(JSON.stringify(msg))); } catch {}
    });
    ws.on('close', () => {
      clearTimeout(idle);
      if (proc.exitCode !== null) return;
      try { proc.stdin.write(frame(JSON.stringify({ jsonrpc: '2.0', id: 'codev-shutdown', method: 'shutdown' }))); proc.stdin.write(frame(JSON.stringify({ jsonrpc: '2.0', method: 'exit' }))); } catch {}
      setTimeout(() => { if (proc.exitCode === null) { try { proc.kill(); } catch {} } }, 2000).unref();
    });
  });

  return {
    list: (isHost) => list(config, isHost),
    count: () => live.size,
    shutdown() { live.forEach(l => { try { l.proc.kill(); } catch {} }); },
  };
};
module.exports.PRESETS = PRESETS;
module.exports._internal = { framer, frame, toServer, toClient, mapDeep };
