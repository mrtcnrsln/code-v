// Multi-root workspaces: folders added next to the main one appear as "@name"
// and work for files, shared editing, search and git; only the host may add
// or remove them; they survive a restart; escapes are refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, waitFor, guestInviteToken } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

async function api(srv, p, { method = 'GET', body, headers = {} } = {}) {
  const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, {
    method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers },
  });
  return { status: r.status, ...(await r.json()) };
}

test('mounted folder: tree, read/write, shared editing, search, restart', async () => {
  const extra = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-extra-'));
  fs.writeFileSync(path.join(extra, 'lib.js'), 'export const needle = 1;\n');
  fs.writeFileSync(path.join(path.dirname(extra), 'outside-secret.txt'), 'nope');
  let srv = await startServer({ files: { 'main.js': 'const needle = 0;\n' } });
  try {
    const add = await api(srv, '/api/files/mounts', { method: 'POST', body: { path: extra, name: 'lib' } });
    assert.equal(add.ok, true, JSON.stringify(add));
    const dup = await api(srv, '/api/files/mounts', { method: 'POST', body: { path: extra, name: 'lib' } });
    assert.equal(dup.ok, undefined);

    const tree = await api(srv, '/api/files/tree');
    assert.ok(tree.items.some(i => i.name === '@lib' && i.mount), JSON.stringify(tree.items));
    const sub = await api(srv, '/api/files/tree?path=' + encodeURIComponent('@lib'));
    assert.deepEqual(sub.items.map(i => i.path), ['@lib/lib.js']);

    assert.match((await api(srv, '/api/files/read?path=@lib/lib.js')).content, /needle/);
    assert.notEqual((await api(srv, '/api/files/read?path=' + encodeURIComponent('@lib/../outside-secret.txt'))).status, 200);
    assert.notEqual((await api(srv, '/api/files/read?path=' + encodeURIComponent('@nope/x'))).status, 200);
    // the mount root itself cannot be deleted through the file API
    assert.notEqual((await api(srv, '/api/files/delete?path=@lib', { method: 'DELETE' })).ok, true);
    assert.ok(fs.existsSync(extra));

    // shared editing saves into the mounted folder
    const A = new VirtualClient(srv.port);
    try {
      await A.connect(); await A.open('@lib/lib.js');
      A.doc('@lib/lib.js').ytext.insert(0, '// hi\n');
      await waitFor(() => fs.readFileSync(path.join(extra, 'lib.js'), 'utf-8').startsWith('// hi'), { message: 'autosave into mount' });
    } finally { await A.close(); }

    const found = await api(srv, '/api/search/find', { method: 'POST', body: { query: 'needle' } });
    assert.deepEqual(found.results.map(r => r.file).sort(), ['@lib/lib.js', 'main.js']);

    srv = await srv.restart();
    assert.ok((await api(srv, '/api/files/tree')).items.some(i => i.name === '@lib'), 'mount survives restart');
    assert.equal((await api(srv, '/api/files/mounts?name=lib', { method: 'DELETE' })).ok, true);
    assert.ok(!(await api(srv, '/api/files/tree')).items.some(i => i.name === '@lib'));
    assert.ok(fs.existsSync(path.join(extra, 'lib.js')), 'files are not touched on remove');
  } finally { await srv.stop(); }
});

test('guests cannot add or remove mounts', async () => {
  const extra = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-extra-'));
  const srv = await startServer();
  try {
    // A forwarded header makes the request non-local, so not the host.
    const xff = { 'X-Forwarded-For': '10.0.0.5' };
    assert.equal((await api(srv, '/api/files/mounts', { method: 'POST', body: { path: extra }, headers: xff })).status, 401);   // no invite
    const h = { ...xff, Authorization: 'Bearer ' + await guestInviteToken(srv.port, 'g', xff) };
    assert.equal((await api(srv, '/api/files/mounts', { method: 'POST', body: { path: extra }, headers: h })).status, 403);
    assert.equal((await api(srv, '/api/files/mounts?name=x', { method: 'DELETE', headers: h })).status, 403);
  } finally { await srv.stop(); }
});

test('git panel finds a repo in a mounted folder', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-mrepo-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'a.txt'), '1');
  execFileSync('git', ['add', '-A'], { cwd: repo }); execFileSync('git', ['commit', '-qm', 'i'], { cwd: repo, env });
  const srv = await startServer();
  try {
    assert.equal((await api(srv, '/api/files/mounts', { method: 'POST', body: { path: repo, name: 'r' } })).ok, true);
    fs.writeFileSync(path.join(repo, 'a.txt'), '2');
    const st = await api(srv, '/api/git/status');
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.deepEqual(st.modified, ['@r/a.txt']);
    const diff = await api(srv, '/api/git/diff?file=@r/a.txt');
    assert.match(diff.diff, /\+2/);
  } finally { await srv.stop(); }
});
