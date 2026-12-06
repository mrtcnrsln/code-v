const chokidar = require('chokidar');
const path = require('path');
const os = require('os');

const { isInside } = require('../lib/security');

// Watches the default workspace and every folder the host opens later
// (WorkspaceRoots). Changes to files that are open for collaborative editing go
// into their shared document (collab.onDiskChange); the server's own autosave
// writes are recognised there and ignored. Tree events reach only the clients
// whose workspace contains the path.
module.exports = function setupWatcher(WORKSPACE, broadcastFn, collab = null, roots = null) {
  const watched = new Set();
  const watchers = [];

  function watch(dir) {
    const root = path.resolve(dir);
    if (watched.has(root) || [...watched].some(w => isInside(w, root))) return; // already covered
    // A whole drive or home folder would mean watching hundreds of thousands of files.
    if (root === path.parse(root).root || root === path.resolve(os.homedir()) || watched.size >= 32) {
      console.warn('[watcher] not watching', root, '(too broad or too many folders); outside changes appear after reopening files');
      return;
    }
    watched.add(root);
    const watcher = chokidar.watch(root, {
      // Ignore dot-files/folders *inside* the workspace only (the old regex also
      // matched dots in the workspace path itself, e.g. ~/.projects/app).
      ignored: p => {
        const rel = path.relative(root, p);
        if (!rel || rel.startsWith('..')) return false;
        return rel.split(/[\\/]/).some(seg => seg.startsWith('.') || seg === 'node_modules') || rel.endsWith('.log') || rel.includes('.codev_tmp_');
      },
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
      depth: 10,
    });
    const tree = (event, f) => collab ? collab.fsEvent(f, event) : broadcastFn({ type: 'fs_event', event, path: rel(f, root) });
    watcher
      .on('add',       f => tree('add', f))
      .on('unlink',    f => { collab?.onDiskUnlink(f); tree('unlink', f); })
      .on('addDir',    f => tree('addDir', f))
      .on('unlinkDir', f => tree('unlinkDir', f))
      .on('change',    f => { if (collab) collab.onDiskChange(f); })
      .on('error',     e => console.error('[watcher]', e.message || e));
    watchers.push(watcher);
  }

  watch(WORKSPACE);
  if (roots) { roots.roots.forEach(watch); roots.onAdd(watch); }

  return { close: () => Promise.all(watchers.map(w => w.close())), watched };
};

function rel(fullPath, base) {
  return path.relative(base, fullPath).split(path.sep).join('/');
}
