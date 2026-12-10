// Tasks panel: lists runnable tasks of the client's workspace (and of folders
// mounted next to it): package.json scripts (with the project's package
// manager), Makefile targets and .codevrc.json tasks. Running happens over the
// WebSocket (terminal_run with task:true), host only, in the folder the task
// came from, with live output and a stop button.
const express = require('express');
const path = require('path');
const fs = require('fs');
const { mounts } = require('../lib/security');

function packageManager(dir) {
  if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(dir, 'bun.lockb')) || fs.existsSync(path.join(dir, 'bun.lock'))) return 'bun';
  return 'npm';
}

function tasksIn(dir, cwd) {
  const tasks = [];
  const prefix = cwd ? cwd + ': ' : '';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'));
    const pm = packageManager(dir);
    Object.entries(pkg.scripts || {}).forEach(([name, cmd]) => {
      if (typeof cmd !== 'string') return;
      tasks.push({ id: `${cwd}|npm:${name}`, name: prefix + name, command: `${pm} run ${name}`, source: pm, description: cmd, cwd });
    });
  } catch {}
  try {
    const mk = ['Makefile', 'makefile', 'GNUmakefile'].map(f => path.join(dir, f)).find(f => fs.existsSync(f));
    if (mk) {
      const seen = new Set();
      for (const m of fs.readFileSync(mk, 'utf-8').matchAll(/^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?!=)/gm)) {
        const t = m[1];
        if (seen.has(t) || t.startsWith('.')) continue;
        seen.add(t);
        tasks.push({ id: `${cwd}|make:${t}`, name: prefix + t, command: `make ${t}`, source: 'make', cwd });
      }
    }
  } catch {}
  try {
    const rc = JSON.parse(fs.readFileSync(path.join(dir, '.codevrc.json'), 'utf-8'));
    (rc.tasks || []).forEach((t, i) => {
      if (!t || typeof t.name !== 'string' || typeof t.command !== 'string') return;
      tasks.push({ id: `${cwd}|rc:${i}`, name: prefix + t.name, command: t.command, source: 'codevrc', description: t.description, cwd });
    });
  } catch {}
  return tasks;
}

module.exports = function(WORKSPACE, opts = {}) {
  const { roots, isHostRequest = () => false } = opts;
  const router = express.Router();

  function workspaceOf(req) {
    if (req.codevWorkspace) return req.codevWorkspace;   // resolved (and checked) in server/index.js
    const ws = req.headers['x-workspace'];
    if (!ws) return path.resolve(WORKSPACE);
    return (roots ? roots.resolve(ws, isHostRequest(req)) : null) || path.resolve(WORKSPACE);
  }

  router.get('/', (req, res) => {
    const workspace = workspaceOf(req);
    const tasks = [...tasksIn(workspace, ''), ...mounts.list(workspace).flatMap(m => tasksIn(m.path, '@' + m.name))];
    res.json({ tasks, canRun: !!isHostRequest(req) });
  });

  return router;
};
module.exports.tasksIn = tasksIn;
