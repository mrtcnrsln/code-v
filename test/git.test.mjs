// Git panel API: repo root detection, workspace-relative paths, nested repos,
// credential prompts (askpass) and input validation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { startServer } from './helpers/server.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf-8',
  env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });

function makeRepo(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  for (const [rel, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), c);
  }
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

async function api(srv, p, { method = 'GET', body, ws } = {}) {
  const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, {
    method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(ws ? { 'X-Workspace': ws } : {}) },
  });
  return r.json();
}

test('workspace inside a repo: root found, paths relative to the workspace', async () => {
  const repo = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'codev-git-')), { 'app/src/a.js': '1\n', 'README.md': 'r\n' });
  const ws = path.join(repo, 'app');
  const srv = await startServer({ workspace: ws });
  try {
    fs.writeFileSync(path.join(ws, 'src/a.js'), '2\n');
    const st = await api(srv, '/api/git/status');
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal(st.branch, 'main');
    assert.equal(fs.realpathSync(st.root), fs.realpathSync(repo));
    assert.equal(st.rootRel, '..');
    assert.deepEqual(st.modified, ['src/a.js']);
    const log = await api(srv, '/api/git/log');
    assert.equal(log.commits.length, 1);
    const diff = await api(srv, '/api/git/diff?file=src/a.js');
    assert.match(diff.diff, /\+2/);
    // stage + commit from the sub-folder
    assert.equal((await api(srv, '/api/git/add', { method: 'POST', body: { files: '.' } })).ok, true);
    const c = await api(srv, '/api/git/commit', { method: 'POST', body: { message: 'edit' } });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal((await api(srv, '/api/git/log')).commits.length, 2);
  } finally { await srv.stop(); }
});

test('folder with several repos lists candidates; repo= picks one', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-multi-'));
  makeRepo(path.join(ws, 'one'), { 'x.txt': 'x' });
  makeRepo(path.join(ws, 'group/two'), { 'y.txt': 'y' });
  const srv = await startServer({ workspace: ws });
  try {
    const st = await api(srv, '/api/git/status');
    assert.equal(st.notRepo, true);
    assert.deepEqual([...st.candidates].sort(), ['group/two', 'one']);
    fs.writeFileSync(path.join(ws, 'group/two/y.txt'), 'changed');
    const two = await api(srv, '/api/git/status?repo=group/two');
    assert.equal(two.ok, true);
    assert.deepEqual(two.modified, ['group/two/y.txt']);
    const bad = await api(srv, '/api/git/status?repo=../..');
    assert.equal(bad.ok, false);
  } finally { await srv.stop(); }
});

test('rejects paths outside the workspace and option-like refs', async () => {
  const repo = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'codev-git-')), { 'a.txt': 'a' });
  const srv = await startServer({ workspace: repo });
  try {
    assert.equal((await api(srv, '/api/git/diff?file=../../etc/passwd')).ok, false);
    assert.equal((await api(srv, '/api/git/checkout', { method: 'POST', body: { branch: '--orphan=x' } })).ok, false);
    assert.equal((await api(srv, '/api/git/diff?commit=--output=/tmp/x')).ok, false);
    assert.equal((await api(srv, '/api/git/discard', { method: 'POST', body: { file: '../outside' } })).ok, false);
    assert.equal((await api(srv, '/api/git/clone', { method: 'POST', body: { url: 'ext::sh -c id' } })).ok, false);
  } finally { await srv.stop(); }
});

test('push to a remote that wants a password asks for credentials, then sends them via askpass', async () => {
  const seen = [];
  const remote = http.createServer((req, res) => {
    seen.push(req.headers.authorization || null);
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="t"' }); res.end();
  });
  await new Promise(r => remote.listen(0, '127.0.0.1', r));
  const repo = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'codev-git-')), { 'a.txt': 'a' });
  git(repo, 'remote', 'add', 'origin', `http://127.0.0.1:${remote.address().port}/r.git`);
  // no global credential helper may answer for us
  const srv = await startServer({ workspace: repo, env: { HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'codev-home-')), XDG_CONFIG_HOME: '' } });
  try {
    const first = await api(srv, '/api/git/push', { method: 'POST', body: {} });
    assert.equal(first.authRequired, true, JSON.stringify(first));
    const second = await api(srv, '/api/git/push', { method: 'POST', body: { username: 'alice', password: 's3cr3t' } });
    assert.equal(second.authRequired, true); // remote still says no, but it got our creds:
    const expected = 'Basic ' + Buffer.from('alice:s3cr3t').toString('base64');
    assert.ok(seen.includes(expected), 'credentials reached the remote: ' + JSON.stringify(seen));
    // never stored in the repo config
    assert.doesNotMatch(fs.readFileSync(path.join(repo, '.git/config'), 'utf-8'), /s3cr3t/);
  } finally { await srv.stop(); remote.close(); }
});

test('remote URLs are shown without embedded credentials', async () => {
  const repo = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'codev-git-')), { 'a.txt': 'a' });
  git(repo, 'remote', 'add', 'origin', 'https://bob:tok@example.com/r.git');
  const srv = await startServer({ workspace: repo });
  try {
    const r = await api(srv, '/api/git/remotes');
    assert.equal(r.remotes[0].refs.fetch, 'https://example.com/r.git');
  } finally { await srv.stop(); }
});
