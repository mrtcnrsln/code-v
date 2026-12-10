// Git API. Works on the repository that contains the client's workspace
// (X-Workspace): the repo root is found with `git rev-parse --show-toplevel`,
// so opening a sub-folder of a repo works, and a folder that contains a single
// repo one level down uses that repo. Paths exchanged with the client are
// relative to the client's workspace, like everywhere else.
const express = require('express');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { resolveInside, isInside, relativeTo, mounts } = require('../lib/security');

const IS_WIN = process.platform === 'win32';
const DATA_DIR = process.env.CODEV_DATA_DIR || path.join(__dirname, '../../data');

// ── Git binary (re-checked every 30 s while missing, so installing git needs no restart)
let gitOk = null, gitChecked = 0;
function gitAvailable() {
  if (gitOk || Date.now() - gitChecked < 30000) return gitOk;
  gitChecked = Date.now();
  try { execFileSync('git', ['--version'], { stdio: 'pipe' }); gitOk = true; } catch { gitOk = false; }
  return gitOk;
}
function installHint() {
  if (IS_WIN) return 'winget install --id Git.Git -e   (veya https://git-scm.com/download/win)';
  if (process.platform === 'darwin') return 'xcode-select --install   (veya brew install git)';
  return 'sudo apt install git   /   sudo dnf install git   /   sudo pacman -S git';
}
function noGit(res) {
  return res.json({ ok: false, notInstalled: true, hint: installHint(), url: 'https://git-scm.com/downloads',
    error: 'Git bulunamadı. Kurduktan sonra bu paneli yenileyin.' });
}

// ── Credentials: answered by a small askpass helper, never written to disk or URLs
function askpassPath() {
  const dir = path.join(DATA_DIR, 'bin');
  const script = path.join(__dirname, '../lib/git-askpass.js');
  const file = path.join(dir, IS_WIN ? 'codev-askpass.cmd' : 'codev-askpass.sh');
  // The helper is copied next to the wrapper: inside a packaged desktop app the
  // original sits in a read-only archive that git cannot run. In Electron the
  // binary acts as plain Node only with ELECTRON_RUN_AS_NODE=1.
  const copy = path.join(dir, 'git-askpass.js');
  const asNode = process.versions.electron ? (IS_WIN ? 'set ELECTRON_RUN_AS_NODE=1\r\n' : 'export ELECTRON_RUN_AS_NODE=1\n') : '';
  const body = IS_WIN
    ? `@echo off\r\n${asNode}"${process.execPath}" "${copy}" %*\r\n`
    : `#!/bin/sh\n${asNode}exec "${process.execPath}" "${copy}" "$@"\n`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const src = fs.readFileSync(script, 'utf-8');
    if (!fs.existsSync(copy) || fs.readFileSync(copy, 'utf-8') !== src) fs.writeFileSync(copy, src, { mode: 0o600 });
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf-8') !== body) fs.writeFileSync(file, body, { mode: 0o700 });
  } catch {}
  return file;
}

// Remembered credentials (memory only, per user + host, 1 hour) when the user ticks "remember".
const credCache = new Map();
const CRED_TTL = 60 * 60 * 1000;
function credKey(req, host) { return (req.user?.username || 'guest') + '@' + host; }

// Environment passed to git for network commands: only what git needs from the
// server's environment (paths, home, proxy/CA settings, ssh agent), never the rest.
const PASS_ENV = /^(PATH|PATHEXT|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|LANG|LC_[A-Z]+|SSH_AUTH_SOCK|https?_proxy|HTTPS?_PROXY|no_proxy|NO_PROXY|all_proxy|ALL_PROXY|GIT_SSL_CAINFO|GIT_SSL_CAPATH|SSL_CERT_FILE|SSL_CERT_DIR|XDG_CONFIG_HOME)$/i;
function baseEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (PASS_ENV.test(k) && v !== undefined) env[k] = v;
  return env;
}
function gitEnv({ username, password, sslVerify } = {}) {
  const env = { ...baseEnv(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  // Never hang on an interactive ssh prompt; keys from the agent still work.
  if (!process.env.GIT_SSH_COMMAND) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new';
  if (username || password) {
    env.GIT_ASKPASS = askpassPath();
    env.SSH_ASKPASS = env.GIT_ASKPASS;
    env.CODEV_GIT_USERNAME = username || '';
    env.CODEV_GIT_PASSWORD = password || '';
  }
  if (sslVerify === false) env.GIT_SSL_NO_VERIFY = '1';
  return env;
}

const AUTH_RE = /Authentication failed|could not read Username|could not read Password|terminal prompts disabled|Invalid username or password|HTTP Basic: Access denied|returned error: 40[13]|Permission denied \(publickey|Host key verification failed/i;

// simple-git (v4) strips/blocks GIT_* and similar variables unless named here.
// Their values come from gitEnv() or the server's own environment, never from
// a request (credentials travel in CODEV_GIT_*, which git itself ignores);
// request input only reaches git as validated refs/URLs or as paths after `--`.
const ALLOW_ENV = ['GIT_TERMINAL_PROMPT', 'GIT_ASKPASS', 'SSH_ASKPASS', 'GIT_SSH_COMMAND', 'GIT_SSL_NO_VERIFY', 'GIT_SSL_CAINFO', 'GIT_SSL_CAPATH', 'GCM_INTERACTIVE'];
function sg(cwd, env) {
  const { simpleGit } = require('simple-git');
  const g = simpleGit({ baseDir: cwd, timeout: { block: 10 * 60 * 1000 }, allowEnvironment: ALLOW_ENV });
  return env ? g.env(env) : g;
}

// Safe refs/names: no leading dash (would be read as an option), no spaces.
const REF_RE = /^(?!-)[\w./@{}^~+-]{1,200}$/;
const HASH_RE = /^[0-9a-f]{4,64}$/i;

module.exports = function(WORKSPACE, opts = {}) {
  const { roots, isHostRequest = () => false, audit = { log() {} } } = opts;
  const { clientIp } = require('../lib/ratelimit');
  const router = express.Router();

  function workspaceOf(req) {
    if (req.codevWorkspace) return req.codevWorkspace;   // resolved (and checked) in server/index.js
    const ws = req.headers['x-workspace'];
    if (!ws) return path.resolve(WORKSPACE);
    return (roots ? roots.resolve(ws, isHostRequest(req)) : null) || path.resolve(WORKSPACE);
  }

  function toplevel(dir) {
    try {
      const out = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf-8' }).trim();
      return out ? path.resolve(out) : null;
    } catch { return null; }
  }

  // Repos found up to two levels below a folder that is not itself in a repo.
  function nestedRepos(dir) {
    const found = [];
    const scan = (d, depth) => {
      let entries; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
        const p = path.join(d, e.name);
        if (fs.existsSync(path.join(p, '.git'))) found.push(p);
        else if (depth < 2) scan(p, depth + 1);
        if (found.length >= 20) return;
      }
    };
    scan(dir, 1);
    return found;
  }

  // Resolve { workspace, root } for a request. `repo` (query/body) picks one of
  // several nested repos, relative to the workspace.
  function repoOf(req) {
    const workspace = workspaceOf(req);
    const pick = req.query.repo || req.body?.repo;
    let start = workspace;
    if (pick) {
      start = resolveInside(workspace, pick);
      if (!start) return { workspace, error: 'Geçersiz depo yolu' };
    }
    let root = toplevel(start);
    let candidates = [];
    if (!root) {
      candidates = nestedRepos(workspace);
      // Mounted folders (multi-root) are repo candidates too.
      for (const m of mounts.list(workspace)) {
        const top = toplevel(m.path);
        if (top) candidates.push(top); else candidates.push(...nestedRepos(m.path));
      }
      if (candidates.length === 1) root = candidates[0];
    }
    return { workspace, root, candidates: candidates.map(c => rel(workspace, c)) };
  }

  // Workspace-relative paths understand mounts ("@name/..."); repo-relative don't need to.
  const rel = (base, p) => relativeTo(base, p) ?? path.relative(base, p).split(path.sep).join('/');
  // repo-relative (git output) -> workspace-relative (client), and back
  const toWs   = (r, p) => rel(r.workspace, path.join(r.root, p));
  const fromWs = (r, p) => {
    const full = resolveInside(r.workspace, p);
    if (!full || !isInside(r.root, full)) return null;
    return rel(r.root, full) || '.';
  };

  // Wrap a handler: git check, repo resolution, uniform errors (auth -> authRequired).
  function route(handler, { needRepo = true } = {}) {
    return async (req, res) => {
      if (!gitAvailable()) return noGit(res);
      const r = repoOf(req);
      if (r.error) return res.status(400).json({ ok: false, error: r.error });
      if (needRepo && !r.root) {
        return res.json({ ok: false, notRepo: true, candidates: r.candidates, error: 'Bu klasör bir git deposu değil' });
      }
      try {
        await handler(req, res, r);
        if (req.method !== 'GET' && res.statusCode < 400) {
          audit.log('git' + req.path.replace(/\//g, '.'), { user: req.user?.username, ip: clientIp(req), repo: r.root || r.workspace,
            ...(req.body?.branch ? { branch: String(req.body.branch) } : {}), ...(req.body?.url ? { url: String(req.body.url).replace(/\/\/[^@/]+@/, '//') } : {}) });
        }
      }
      catch (e) {
        const msg = String(e.message || e);
        if (AUTH_RE.test(msg)) return res.json({ ok: false, authRequired: true, error: 'Kimlik doğrulama gerekli' });
        res.status(400).json({ ok: false, error: msg.split('\n').filter(Boolean).slice(-3).join('\n') });
      }
    };
  }

  // Credentials from the request, or remembered ones for the remote's host.
  async function credsFor(req, r, remoteName) {
    const b = req.body || {};
    let host = 'default';
    try {
      const remotes = await sg(r.root).getRemotes(true);
      const rm = remotes.find(x => x.name === (remoteName || 'origin')) || remotes[0];
      const url = rm?.refs?.push || rm?.refs?.fetch || '';
      host = (url.match(/^[a-z]+:\/\/(?:[^@/]+@)?([^/:]+)/i) || url.match(/@([^:]+):/) || [])[1] || host;
    } catch {}
    const key = credKey(req, host);
    if (b.username || b.password) {
      if (b.remember) credCache.set(key, { username: b.username, password: b.password, at: Date.now() });
      return { username: b.username, password: b.password, sslVerify: b.sslVerify };
    }
    const c = credCache.get(key);
    if (c && Date.now() - c.at < CRED_TTL) return { username: c.username, password: c.password, sslVerify: b.sslVerify };
    return { sslVerify: b.sslVerify };
  }

  // GET /api/git/status
  router.get('/status', route(async (req, res, r) => {
    const g = sg(r.root);
    const [status, branch] = await Promise.all([g.status(), g.branchLocal().catch(() => ({ all: [], current: '' }))]);
    let remoteBranches = [];
    try { remoteBranches = (await g.branch(['-r'])).all; } catch {}
    const map = list => (list || []).map(p => toWs(r, p));
    res.json({
      ok: true,
      root: r.root, rootRel: rel(r.workspace, r.root) || '.',
      branch: status.current || branch.current,
      branches: branch.all,
      remoteBranches,
      modified: map(status.modified), created: map(status.created), deleted: map(status.deleted),
      staged: map(status.staged), not_added: map(status.not_added), conflicted: map(status.conflicted),
      renamed: (status.renamed || []).map(x => ({ from: toWs(r, x.from), to: toWs(r, x.to) })),
      ahead: status.ahead, behind: status.behind, tracking: status.tracking,
      isClean: status.isClean(),
    });
  }));

  // GET /api/git/stats
  router.get('/stats', route(async (req, res, r) => {
    const g = sg(r.root);
    let log = { all: [], total: 0, latest: null };
    try { log = await g.log({ maxCount: 1000 }); } catch {} // empty repo: no commits yet
    const [branch, tags] = await Promise.all([g.branchLocal().catch(() => ({ all: [] })), g.tags().catch(() => ({ all: [] }))]);
    const contributors = {};
    log.all.forEach(c => { contributors[c.author_name] = (contributors[c.author_name] || 0) + 1; });
    res.json({
      ok: true, commits: log.total, branches: branch.all.length, tags: tags.all.length,
      contributors: Object.entries(contributors).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, count]) => ({ name, count })),
      latest: log.latest,
    });
  }));

  router.post('/init', route(async (req, res, r) => {
    await sg(r.workspace).init();
    res.json({ ok: true });
  }, { needRepo: false }));

  // POST /api/git/clone { url, targetPath, branch, sslVerify, username, password }
  // Waits for the clone to finish (up to 10 min) so errors reach the user.
  router.post('/clone', route(async (req, res, r) => {
    const { url, targetPath, branch, sslVerify, username, password } = req.body || {};
    if (typeof url !== 'string' || !/^(https?:\/\/|git@|ssh:\/\/)/.test(url)) return res.status(400).json({ ok: false, error: 'Geçersiz depo adresi' });
    if (branch && !REF_RE.test(branch)) return res.status(400).json({ ok: false, error: 'Geçersiz dal adı' });
    const dest = resolveInside(r.workspace, targetPath || path.basename(url.replace(/\/+$/, ''), '.git'));
    if (!dest || dest === r.workspace) return res.status(400).json({ ok: false, error: 'Geçersiz hedef klasör' });
    if (fs.existsSync(dest)) return res.json({ ok: false, error: `Hedef zaten var: ${rel(r.workspace, dest)}` });
    const args = branch ? ['--branch', branch] : [];
    await sg(r.workspace, gitEnv({ username, password, sslVerify })).clone(url, dest, args);
    res.json({ ok: true, dest: rel(r.workspace, dest) });
  }, { needRepo: false }));

  // GET /api/git/log?limit=20&author=x&search=fix
  router.get('/log', route(async (req, res, r) => {
    let log;
    try { log = await sg(r.root).log({ maxCount: Math.min(parseInt(req.query.limit) || 30, 500) }); }
    catch (e) { if (/does not have any commits|bad default revision/i.test(e.message)) return res.json({ ok: true, commits: [], total: 0 }); throw e; }
    let commits = log.all;
    if (req.query.author) commits = commits.filter(c => c.author_name.toLowerCase().includes(String(req.query.author).toLowerCase()));
    if (req.query.search) commits = commits.filter(c => c.message.toLowerCase().includes(String(req.query.search).toLowerCase()));
    res.json({ ok: true, commits, total: log.total });
  }));

  router.get('/diff', route(async (req, res, r) => {
    const g = sg(r.root);
    const file = req.query.file ? fromWs(r, req.query.file) : null;
    if (req.query.file && !file) return res.status(400).json({ ok: false, error: 'Geçersiz yol' });
    let diff;
    if (req.query.commit) {
      if (!HASH_RE.test(req.query.commit)) return res.status(400).json({ ok: false, error: 'Geçersiz commit' });
      diff = await g.raw(['show', '--format=%H %an%n%s%n', req.query.commit, '--']);
    } else if (req.query.staged === 'true') diff = await g.diff(['--staged', '--', ...(file ? [file] : [])]);
    else diff = await g.diff(['--', ...(file ? [file] : [])]);
    res.json({ ok: true, diff });
  }));

  // GET /api/git/show?file=<workspace-relative>&ref=HEAD — file content at a
  // commit (left side of the "changes since commit" diff). Missing = empty.
  router.get('/show', route(async (req, res, r) => {
    const rel = fromWs(r, String(req.query.file || ''));
    if (!rel) return res.status(400).json({ ok: false, error: 'Geçersiz yol' });
    const ref = String(req.query.ref || 'HEAD');
    if (!/^[A-Za-z0-9._\/~^@{}-]{1,100}$/.test(ref) || ref.startsWith('-')) return res.status(400).json({ ok: false, error: 'Geçersiz sürüm/dal adı' });
    try {
      const content = await sg(r.root).show([`${ref}:${rel}`]);
      res.json({ ok: true, content, exists: true });
    } catch { res.json({ ok: true, content: '', exists: false }); }
  }));

  router.get('/file-log', route(async (req, res, r) => {
    const file = fromWs(r, req.query.file);
    if (!file) return res.status(400).json({ ok: false, error: 'Geçersiz yol' });
    const log = await sg(r.root).log({ file, maxCount: 20 });
    res.json({ ok: true, commits: log.all });
  }));

  router.post('/add', route(async (req, res, r) => {
    const files = req.body?.files === '.' || !req.body?.files ? [rel(r.root, r.workspace) || '.'] : [].concat(req.body.files).map(f => fromWs(r, f));
    if (files.some(f => !f)) return res.status(400).json({ ok: false, error: 'Geçersiz yol' });
    await sg(r.root).raw(['add', '--', ...files]);
    res.json({ ok: true });
  }));
  router.post('/unstage', route(async (req, res, r) => {
    const f = fromWs(r, req.body?.file);
    if (!f) return res.status(400).json({ ok: false, error: 'Geçersiz yol' });
    await sg(r.root).raw(['reset', '-q', 'HEAD', '--', f]);
    res.json({ ok: true });
  }));
  router.post('/discard', route(async (req, res, r) => {
    const f = fromWs(r, req.body?.file);
    if (!f) return res.status(400).json({ ok: false, error: 'Geçersiz yol' });
    const g = sg(r.root);
    const st = await g.status();
    if (st.not_added.includes(f)) { fs.rmSync(path.join(r.root, f), { force: true }); }
    else await g.raw(['checkout', '--', f]);
    res.json({ ok: true });
  }));

  router.post('/commit', route(async (req, res, r) => {
    const b = req.body || {};
    const g = sg(r.root);
    // Use the committer's CodeV name if the repo/user has no identity configured.
    try {
      const cfg = await g.listConfig();
      if (!cfg.all['user.name'])  await g.addConfig('user.name',  String(b.author || req.user?.displayName || 'CodeV User').slice(0, 100), false, 'local');
      if (!cfg.all['user.email']) await g.addConfig('user.email', String(b.email || 'codev@localhost').slice(0, 200), false, 'local');
    } catch {}
    const result = await g.commit(String(b.message || 'Update'), undefined, b.amend ? { '--amend': null } : {});
    res.json({ ok: true, hash: result.commit, summary: result.summary });
  }));

  router.post('/push', route(async (req, res, r) => {
    const b = req.body || {};
    const remote = b.remote || 'origin';
    if (!REF_RE.test(remote) || (b.branch && !REF_RE.test(b.branch))) return res.status(400).json({ ok: false, error: 'Geçersiz ad' });
    const g = sg(r.root, gitEnv(await credsFor(req, r, remote)));
    const st = await sg(r.root).status();
    const args = st.tracking ? [] : ['--set-upstream'];
    await g.push(remote, b.branch || st.current || 'HEAD', args);
    res.json({ ok: true });
  }));

  router.post('/pull', route(async (req, res, r) => {
    const b = req.body || {};
    const remote = b.remote || 'origin';
    if (!REF_RE.test(remote) || (b.branch && !REF_RE.test(b.branch))) return res.status(400).json({ ok: false, error: 'Geçersiz ad' });
    const g = sg(r.root, gitEnv(await credsFor(req, r, remote)));
    const branch = b.branch || (await sg(r.root).status()).current;
    const out = await g.pull(remote, branch);
    res.json({ ok: true, summary: out.summary });
  }));

  router.post('/fetch', route(async (req, res, r) => {
    await sg(r.root, gitEnv(await credsFor(req, r, 'origin'))).fetch(['--all', '--prune']);
    res.json({ ok: true });
  }));

  router.post('/checkout', route(async (req, res, r) => {
    const b = req.body || {};
    if (!REF_RE.test(b.branch || '')) return res.status(400).json({ ok: false, error: 'Geçersiz dal adı' });
    const g = sg(r.root);
    if (b.create) await g.checkoutLocalBranch(b.branch);
    else if (b.branch.startsWith('remotes/')) {
      const local = b.branch.split('/').slice(2).join('/');
      await g.raw(['checkout', '-B', local, '--track', b.branch.replace(/^remotes\//, '')]);
    } else await g.checkout(b.branch);
    res.json({ ok: true });
  }));

  router.delete('/branch', route(async (req, res, r) => {
    if (!REF_RE.test(req.query.name || '')) return res.status(400).json({ ok: false, error: 'Geçersiz dal adı' });
    await sg(r.root).deleteLocalBranch(req.query.name, req.query.force === 'true');
    res.json({ ok: true });
  }));

  router.get('/remotes', route(async (req, res, r) => {
    const remotes = await sg(r.root).getRemotes(true);
    // never show credentials embedded in remote URLs
    const clean = u => String(u || '').replace(/\/\/[^@/]+@/, '//');
    res.json({ ok: true, remotes: remotes.map(x => ({ name: x.name, refs: { fetch: clean(x.refs.fetch), push: clean(x.refs.push) } })) });
  }));

  router.post('/remote/add', route(async (req, res, r) => {
    const { name, url } = req.body || {};
    if (!REF_RE.test(name || '') || typeof url !== 'string' || !/^(https?:\/\/|git@|ssh:\/\/)/.test(url)) return res.status(400).json({ ok: false, error: 'Geçersiz uzak depo' });
    await sg(r.root).addRemote(name, url);
    res.json({ ok: true });
  }));

  router.post('/stash',     route(async (req, res, r) => { await sg(r.root).stash(); res.json({ ok: true }); }));
  router.post('/stash/pop', route(async (req, res, r) => { await sg(r.root).stash(['pop']); res.json({ ok: true }); }));

  return router;
};

module.exports.forgetCredentials = () => credCache.clear();
