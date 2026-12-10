const express = require('express');
const fs      = require('fs');
const path    = require('path');
const os      = require('os');
const mime    = require('mime-types');

function matchesIgnore(name, patterns) {
  return patterns.some(p => {
    if (p.startsWith('**/')) return name.includes(p.slice(3));
    if (p.startsWith('*.'))  return name.endsWith(p.slice(1));
    return name === p || name.startsWith(p + '/');
  });
}

const DEFAULT_IGNORE = [
  'node_modules','.git','.DS_Store','Thumbs.db',
  '__pycache__','.pytest_cache','.mypy_cache',
  'dist','build','.next','.nuxt','out',
  'coverage','.nyc_output',
  '*.pyc','*.pyo','*.class','*.o','*.a','*.so',
  '*.log','*.tmp','*.temp',
  '.env.local','.env.production',
];

function loadGitIgnore(dir) {
  try {
    return fs.readFileSync(path.join(dir,'.gitignore'),'utf-8')
      .split('\n').map(l=>l.trim()).filter(l=>l&&!l.startsWith('#'));
  } catch { return []; }
}

const { resolveInside, mounts, isInside, MOUNT_RE } = require('../lib/security');

module.exports = function(DEFAULT_WORKSPACE, opts = {}) {
  const { roots, isHostRequest = () => false, docs = null, writeFileSafe = null, audit = { log() {} } } = opts;
  const { clientIp } = require('../lib/ratelimit');
  const who = req => ({ user: req.user?.username, ip: clientIp(req) });

  // Workspace from the X-Workspace header; guests may only use folders the host
  // has opened (see WorkspaceRoots). An unknown/forbidden folder falls back to
  // the default workspace instead of failing open.
  function getWorkspace(req) {
    if (req.codevWorkspace) return req.codevWorkspace;   // resolved (and checked) in server/index.js
    const ws = req.headers['x-workspace'] || (req.path === '/raw' && typeof req.query.ws === 'string' ? req.query.ws : '');
    if (!ws) return DEFAULT_WORKSPACE;
    const r = roots ? roots.resolve(ws, isHostRequest(req)) : null;
    return r || DEFAULT_WORKSPACE;
  }

  const router = express.Router();

  // Every path must stay inside the workspace (no ../, no foreign absolute paths).
  function safePath(workspace, rel) {
    if (rel === undefined || rel === null) return path.resolve(workspace);
    return resolveInside(workspace, rel);
  }

  // GET /api/files/tree?path=subdir
  router.get('/tree', (req, res) => {
    const workspace = getWorkspace(req);
    try {
      const dir = safePath(workspace, req.query.path || '');
      if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory())
        return res.json({ items: [], error: 'Bu bir klasör değil' });

      const ignorePatterns = [...DEFAULT_IGNORE, ...loadGitIgnore(dir)];
      const items = fs.readdirSync(dir, { withFileTypes: true })
        .filter(i => !matchesIgnore(i.name, ignorePatterns))
        .map(i => {
          let size = 0, isDir = i.isDirectory(), isFile = i.isFile();
          // A symbolic link shows as what it points to (a broken link as a file).
          if (i.isSymbolicLink()) { try { const st = fs.statSync(path.join(dir, i.name)); isDir = st.isDirectory(); isFile = !isDir; } catch { isFile = true; } }
          try { if (isFile) size = fs.statSync(path.join(dir,i.name)).size; } catch {}
          return {
            name: i.name,
            path: req.query.path ? path.join(req.query.path,i.name).replace(/\\/g,'/') : i.name,
            type: isDir ? 'dir' : 'file',
            ext:  isFile ? path.extname(i.name).slice(1).toLowerCase() : null,
            size,
            ...(i.isSymbolicLink() ? { link: true } : {})
          };
        })
        .sort((a,b) => a.type!==b.type ? (a.type==='dir'?-1:1) : a.name.localeCompare(b.name));
      // Mounted folders of a multi-root workspace appear first at the top level.
      if (!req.query.path) items.unshift(...mounts.list(workspace).map(m => ({ name: '@' + m.name, path: '@' + m.name, type: 'dir', mount: true, target: isHostRequest(req) ? m.path : undefined })));
      res.json({ items, workspace });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // GET /api/files/list — every file of the workspace (and mounted folders) for
  // quick open (Ctrl+P). Skips the usual heavy folders; at most 20 000 paths.
  router.get('/list', async (req, res) => {
    const workspace = getWorkspace(req);
    const { glob } = require('glob');
    const ignore = ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/.next/**', '**/__pycache__/**', '**/.venv/**', '**/venv/**', '**/target/**', '**/*.codev_tmp_*'];
    const bases = [{ prefix: '', cwd: workspace }, ...mounts.list(workspace).map(m => ({ prefix: '@' + m.name + '/', cwd: m.path }))];
    const files = [];
    let truncated = false;
    try {
      for (const b of bases) {
        const found = await glob('**/*', { cwd: b.cwd, nodir: true, ignore, dot: true, follow: false });
        for (const f of found) {
          if (files.length >= 20000) { truncated = true; break; }
          files.push(b.prefix + f.split(path.sep).join('/'));
        }
      }
      files.sort((a, b) => a.length - b.length || a.localeCompare(b));
      res.json({ files, truncated });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // GET /api/files/read?path=file.js
  router.get('/read', (req, res) => {
    const workspace = getWorkspace(req);
    try {
      const full = safePath(workspace, req.query.path);
      if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'Bulunamadı' });
      const stat = fs.statSync(full);
      if (stat.size > 10*1024*1024) return res.status(413).json({ error: 'Dosya çok büyük (10 MB üstü)' });
      const content = fs.readFileSync(full, 'utf-8');
      res.json({ content, mtime: stat.mtimeMs });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // POST /api/files/write  { path, content }
  router.post('/write', (req, res) => {
    const workspace = getWorkspace(req);
    try {
      const full = safePath(workspace, req.body.path);
      if (!full) return res.status(400).json({ error: 'Geçersiz yol' });
      const content = String(req.body.content ?? '');
      // A file open for collaborative editing is changed through its shared document.
      if (docs && docs.getByPath(full)) docs.replaceText(docs.getByPath(full), content, { writeNow: true });
      else if (writeFileSafe) writeFileSafe(full, content);
      else { fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, content, 'utf-8'); }
      res.json({ ok: true, mtime: fs.statSync(full).mtimeMs });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // POST /api/files/create  { path, type }
  router.post('/create', (req, res) => {
    const workspace = getWorkspace(req);
    try {
      const full = safePath(workspace, req.body.path);
      if (!full) return res.status(400).json({ error: 'Geçersiz yol' });
      if (req.body.type === 'dir') {
        fs.mkdirSync(full, { recursive: true });
      } else {
        fs.mkdirSync(path.dirname(full), { recursive: true });
        if (!fs.existsSync(full)) fs.writeFileSync(full, '', 'utf-8');
      }
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // POST /api/files/rename  { oldPath, newPath }
  router.post('/rename', (req, res) => {
    const workspace = getWorkspace(req);
    try {
      const oldFull = safePath(workspace, req.body.oldPath);
      const newFull = safePath(workspace, req.body.newPath);
      if (!oldFull || !newFull) return res.status(400).json({ error: 'Geçersiz yol' });
      if (!fs.existsSync(oldFull)) return res.status(404).json({ error: 'Kaynak bulunamadı' });
      if (docs) docs.closeUnder(oldFull, 'renamed', { flush: true });
      fs.mkdirSync(path.dirname(newFull), { recursive: true });
      fs.renameSync(oldFull, newFull);
      audit.log('file.rename', { ...who(req), from: oldFull, to: newFull });
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // DELETE /api/files/delete?path=
  router.delete('/delete', (req, res) => {
    const workspace = getWorkspace(req);
    try {
      const full = safePath(workspace, req.query.path);
      if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'Bulunamadı' });
      if (path.resolve(full) === path.resolve(workspace) || mounts.list(workspace).some(m => path.resolve(m.path) === path.resolve(full)))
        return res.status(400).json({ error: 'Çalışma alanının kök klasörü silinemez (bunun yerine klasörü çalışma alanından kaldırın)' });
      if (docs) docs.closeUnder(full, 'deleted', { flush: false });
      fs.statSync(full).isDirectory()
        ? fs.rmSync(full, { recursive: true, force: true })
        : fs.unlinkSync(full);
      audit.log('file.delete', { ...who(req), path: full });
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // POST /api/files/open-folder  { path }
  router.post('/open-folder', (req, res) => {
    try {
      const p = req.body?.path;
      if (typeof p !== 'string' || !p) return res.status(400).json({ error: 'Yol gerekli' });
      // Permission first, so guests can't probe which paths exist on the host.
      const abs = roots ? roots.resolve(p, isHostRequest(req), req.user) : path.resolve(p);
      if (!abs) return isHostRequest(req)
        ? res.status(404).json({ error: 'Yol bulunamadı ya da bir klasör değil' })
        : res.status(403).json({ error: 'Ortak çalışma alanı dışındaki klasörleri yalnızca host açabilir' });
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory())
        return res.status(404).json({ error: 'Yol bulunamadı ya da bir klasör değil' });
      audit.log('folder.open', { ...who(req), path: abs });
      res.json({ ok: true, path: abs });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // ── Multi-root: folders mounted into this workspace as "@name" ──
  // GET /api/files/mounts
  router.get('/mounts', (req, res) => {
    const workspace = getWorkspace(req);
    const host = isHostRequest(req);
    res.json({ ok: true, mounts: mounts.list(workspace).map(m => ({ name: m.name, path: host ? m.path : undefined })) });
  });
  // POST /api/files/mounts { path, name? } — host only
  router.post('/mounts', (req, res) => {
    if (!isHostRequest(req)) return res.status(403).json({ error: 'Çalışma alanına klasörü yalnızca host ekleyebilir' });
    const workspace = getWorkspace(req);
    const p = req.body?.path;
    if (typeof p !== 'string' || !path.isAbsolute(p) || !fs.existsSync(p) || !fs.statSync(p).isDirectory()) return res.status(404).json({ error: 'Yol bulunamadı ya da bir klasör değil' });
    const abs = path.resolve(p);
    let name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : path.basename(abs).replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '') || 'folder';
    if (!MOUNT_RE.test(name)) name = 'folder';
    if (mounts.get(workspace, name) && !req.body?.name) { let i = 2; while (mounts.get(workspace, `${name}-${i}`)) i++; name = `${name}-${i}`; }
    try { mounts.add(workspace, name, abs); } catch (e) { return res.status(400).json({ error: e.message }); }
    if (roots) roots.add(abs);   // watched for outside changes from now on
    audit.log('folder.mount', { ...who(req), workspace, name, path: abs });
    opts.onTreeChanged?.(workspace);
    res.json({ ok: true, name, path: abs });
  });
  // DELETE /api/files/mounts?name= — host only (files are not touched)
  router.delete('/mounts', (req, res) => {
    if (!isHostRequest(req)) return res.status(403).json({ error: 'Çalışma alanından klasörü yalnızca host kaldırabilir' });
    const workspace = getWorkspace(req);
    const name = String(req.query.name || '');
    const abs = mounts.get(workspace, name);
    if (!abs) return res.status(404).json({ error: 'Bulunamadı' });
    if (docs) docs.closeUnder(abs, 'deleted', { flush: true });
    mounts.remove(workspace, name);
    audit.log('folder.unmount', { ...who(req), workspace, name });
    opts.onTreeChanged?.(workspace);
    res.json({ ok: true });
  });

  // GET /api/files/workspaces
  router.get('/workspaces', (req, res) => {
    const workspace = getWorkspace(req);
    // Guests only see the shared workspace, not the host's home layout.
    if (!isHostRequest(req)) return res.json({ current: workspace, suggestions: [workspace] });
    const home = os.homedir();
    const candidates = [
      workspace, home,
      path.join(home,'Documents'), path.join(home,'Projects'),
      path.join(home,'Desktop'),   path.join(home,'repos'),
      path.join(home,'dev'),       path.join(home,'code'),
      '/var/www', '/srv', '/opt', '/mnt',
    ];
    const suggestions = candidates.filter(p => {
      try { return fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch { return false; }
    });
    res.json({ current: workspace, suggestions: [...new Set(suggestions)] });
  });

  // GET /api/files/drives  — Windows drive list
  router.get('/drives', (req, res) => {
    if (process.platform !== 'win32') return res.json({ drives: [] });
    try {
      const { execSync } = require('child_process');
      const out    = execSync('wmic logicaldisk get name', { encoding: 'utf-8' });
      const drives = out.split('\n').map(l=>l.trim()).filter(l=>/^[A-Z]:$/.test(l));
      res.json({ drives });
    } catch { res.json({ drives: ['C:'] }); }
  });

  // GET /api/files/raw?path=image.png
  router.get('/raw', (req, res) => {
    const workspace = getWorkspace(req);
    try {
      const full = safePath(workspace, req.query.path);
      if (!full || !fs.existsSync(full)) return res.status(404).send('Bulunamadı');
      const mimeType = mime.lookup(full) || 'application/octet-stream';
      res.setHeader('Content-Type', mimeType);
      // Workspace files are untrusted: an .html/.svg opened from here must not
      // run script with CodeV's origin (it could read the token from storage).
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
      res.setHeader('Cache-Control', 'private, max-age=60');
      fs.createReadStream(full).pipe(res);
    } catch (e) { res.status(400).send(e.message); }
  });

  return router;
};
