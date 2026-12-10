// Find / replace in the client's workspace. Matching runs in a worker thread
// with a time limit, so a pathological regular expression from any user
// cannot freeze the server for everyone (ReDoS).
const express = require('express');
const fs      = require('fs');
const path    = require('path');
const { Worker } = require('worker_threads');
const { glob } = require('glob');
const { resolveInside, mounts } = require('../lib/security');
const { merge3 } = require('../lib/merge3');

const TIME_LIMIT_MS = Number(process.env.CODEV_SEARCH_TIMEOUT_MS) || 10000;
const MAX_FILE = 2 * 1024 * 1024;

// Worker: { op: 'find'|'replace', files: [{ file, full }], query options } -> results
const WORKER_SRC = `
const { parentPort, workerData: w } = require('worker_threads');
const fs = require('fs');
function re() {
  let src = w.useRegex ? w.query : w.query.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
  if (w.wholeWord) src = '\\\\b' + src + '\\\\b';
  return new RegExp(src, w.caseSensitive ? 'g' : 'gi');
}
const pattern = re();
const out = [];
for (const f of w.files) {
  let content = typeof f.text === 'string' ? f.text : null;
  if (content === null) { try { const st = fs.statSync(f.full); if (st.size > ${MAX_FILE}) continue; content = fs.readFileSync(f.full, 'utf-8'); } catch { continue; } }
  if (content.includes('\\u0000')) continue; // binary
  if (w.op === 'find') {
    const matches = [];
    content.split('\\n').forEach((line, idx) => {
      for (const m of line.matchAll(pattern)) {
        matches.push({ line: idx + 1, col: m.index + 1, text: line.trim().slice(0, 400), matchStart: m.index, matchLen: m[0].length });
        if (m[0].length === 0) break;
      }
    });
    if (matches.length) out.push({ file: f.file, matches });
    if (out.length >= 500) break;
  } else {
    pattern.lastIndex = 0;
    const next = content.replace(pattern, w.replacement);
    if (next !== content) out.push({ file: f.file, full: f.full, content: next, base: typeof f.text === 'string' ? content : undefined });
  }
}
parentPort.postMessage(out);
`;

function runWorker(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_SRC, { eval: true, workerData: data, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const timer = setTimeout(() => { worker.terminate(); reject(new Error('Search took too long (check the regular expression)')); }, TIME_LIMIT_MS);
    worker.once('message', m => { clearTimeout(timer); resolve(m); worker.terminate(); });
    worker.once('error', e => { clearTimeout(timer); reject(e); });
  });
}

module.exports = function(DEFAULT_WORKSPACE, opts = {}) {
  const { roots, isHostRequest = () => false, docs = null, writeFileSafe = null, audit = { log() {} } } = opts;
  const router = express.Router();

  function workspaceOf(req) {
    if (req.codevWorkspace) return req.codevWorkspace;   // resolved (and checked) in server/index.js
    const ws = req.headers['x-workspace'];
    if (!ws) return path.resolve(DEFAULT_WORKSPACE);
    return (roots ? roots.resolve(ws, isHostRequest(req)) : null) || path.resolve(DEFAULT_WORKSPACE);
  }
  function options(b) {
    const query = typeof b.query === 'string' ? b.query : '';
    if (query.length > 1000) throw new Error('Query too long');
    if (b.useRegex) new RegExp(query); // syntax check here, nicer error
    return { query, caseSensitive: !!b.caseSensitive, wholeWord: !!b.wholeWord, useRegex: !!b.useRegex };
  }

  router.post('/find', async (req, res) => {
    try {
      const b = req.body || {};
      const o = options(b);
      if (!o.query) return res.json({ results: [] });
      const workspace = workspaceOf(req);
      const ignore = ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**'];
      if (typeof b.excludePattern === 'string' && b.excludePattern) ignore.push(b.excludePattern);
      const include = typeof b.includePattern === 'string' && b.includePattern ? b.includePattern : '**/*';
      const bases = [{ prefix: '', cwd: workspace }, ...mounts.list(workspace).map(m => ({ prefix: '@' + m.name + '/', cwd: m.path }))];
      let files = [];
      for (const b of bases) {
        const found = await glob(include, { cwd: b.cwd, nodir: true, ignore, absolute: false, dot: false });
        for (const file of found) {
          const rel = b.prefix + file.split(path.sep).join('/');
          const full = resolveInside(workspace, rel);
          if (full) files.push({ file: rel, full });
        }
        if (files.length >= 20000) break;
      }
      files = files.slice(0, 20000);
      const results = await runWorker({ op: 'find', files, ...o });
      res.json({ results, truncated: results.length >= 500 });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  router.post('/replace', async (req, res) => {
    try {
      const b = req.body || {};
      const o = options(b);
      if (!o.query || !Array.isArray(b.files) || !b.files.length) return res.json({ replaced: 0 });
      const workspace = workspaceOf(req);
      const files = b.files.map(f => ({ file: String(f), full: resolveInside(workspace, String(f)) }));
      if (files.some(f => !f.full)) return res.status(400).json({ error: 'Invalid path' });
      // Open files: replace in the live shared text (the disk copy may be up
      // to 2 s behind what people typed).
      files.forEach(f => { const e = docs?.getByPath(f.full); if (e) f.text = e.ytext.toString(); });
      const changed = await runWorker({ op: 'replace', files, replacement: String(b.replacement ?? ''), ...o });
      for (const c of changed) {
        // Open files change through their shared document, so everyone sees it at once.
        // People kept typing while the worker ran: only the replacements go on
        // top of the current text (3-way merge), their typing stays.
        const entry = docs?.getByPath(c.full);
        if (entry) docs.replaceText(entry, c.base === undefined ? c.content : merge3(c.base, c.content, entry.ytext.toString()));
        else if (writeFileSafe) writeFileSafe(c.full, c.content);
        else fs.writeFileSync(c.full, c.content, 'utf-8');
      }
      if (changed.length) audit.log('file.replace', { user: req.user?.username, files: changed.length, query: o.query.slice(0, 100) });
      res.json({ replaced: changed.length });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  return router;
};
