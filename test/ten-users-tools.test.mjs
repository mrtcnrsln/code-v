// Ten people and the shared tools: terminal, tasks, preview, search & replace,
// file operations while people type, save and version history, git.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { startServer } from './helpers/server.mjs';
import { api, session, welcome, converged, closeAll, sleep, waitFor, remote } from './helpers/crowd.mjs';

const ENV = { CODEV_WS_PER_MIN: '1000', CODEV_LOGIN_MAX: '1000' };
const FILES = {
  'app.js': 'function add(a, b) {\n  return a + b;\n}\nfunction sub(a, b) {\n  return a - b;\n}\n',
  'rename-me.txt': 'start\n', 'delete-me.txt': 'start\n',
  'package.json': JSON.stringify({ name: 't', scripts: { hello: 'echo task-output-ok' } }),
};
const has = (c, pred) => c.messages.some(pred);

test('shared terminal and tasks: host runs, all 9 guests see it; guests cannot run; host leaving stops its tasks', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    s.host.json({ type: 'terminal_run', id: 'h1', cmd: 'echo herkes-gorur && echo hata >&2' });
    await waitFor(() => s.guests.every(g => has(g, m => m.type === 'terminal_done' && m.id === 'h1')), { message: 'all see done' });
    for (const g of s.guests) {
      assert.ok(has(g, m => m.type === 'terminal_start' && m.id === 'h1' && m.by === 'Host'), g.name);
      assert.ok(has(g, m => m.type === 'terminal_chunk' && m.id === 'h1' && /herkes-gorur/.test(m.chunk)), g.name);
      assert.ok(has(g, m => m.type === 'terminal_chunk' && m.id === 'h1' && m.isErr), g.name);
    }
    // Every kind of guest is refused, and nobody else sees their attempt.
    for (const g of s.guests) g.json({ type: 'terminal_run', id: 'g-' + g.name, cmd: `touch ${path.join(srv.workspace, 'pwned-' + g.name)}` });
    await sleep(500);
    for (const g of s.guests) {
      assert.ok(has(g, m => m.type === 'terminal_done' && m.id === 'g-' + g.name && m.code === 1));
      assert.ok(!fs.existsSync(path.join(srv.workspace, 'pwned-' + g.name)));
    }
    assert.ok(!has(s.host, m => m.type === 'terminal_start' && String(m.id).startsWith('g-')));
    // Tasks: everyone can list them, only the host may run.
    const list = await api(srv, '/api/tasks', { token: s.guests[0].tokenValue, headers: remote(0) });
    assert.equal(list.data.canRun, false);
    assert.ok(list.data.tasks.some(t => t.name === 'hello'));
    s.host.json({ type: 'terminal_run', id: 'task1', cmd: 'npm run hello', task: true, label: 'hello' });
    await waitFor(() => s.guests.every(g => has(g, m => m.type === 'terminal_chunk' && m.id === 'task1' && /task-output-ok/.test(m.chunk))), { timeout: 20000, message: 'task output for all' });
    // A long task stops when the host disconnects.
    const pidFile = path.join(srv.workspace, 'long.pid');
    s.host.json({ type: 'terminal_run', id: 'long', cmd: `echo $$ > ${pidFile}; sleep 60`, task: true });
    await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim(), { message: 'long task started' });
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    s.host.ws.close();
    await waitFor(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, { message: 'task stopped' });
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('shared preview reaches all 9 guests (with their own keys); guests cannot share ports', async () => {
  const app = http.createServer((req, res) => { res.end('preview-ok ' + req.url); });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    assert.equal((await api(srv, '/api/previews', { method: 'POST', body: { port: app.address().port }, token: s.guests[3].tokenValue, headers: remote(3) })).status, 403);
    const p = (await api(srv, '/api/previews', { method: 'POST', body: { port: app.address().port, label: 'site' }, token: s.ht })).data.preview;
    await waitFor(() => s.all.every(c => has(c, m => m.type === 'previews' && m.previews.length === 1)), { message: 'previews broadcast' });
    for (const g of s.guests) {
      const r = await fetch(`http://127.0.0.1:${p.proxyPort}/page?codev_token=${encodeURIComponent(g.tokenValue)}`, { redirect: 'manual' });
      const cookie = r.headers.get('set-cookie').split(';')[0];
      const body = await (await fetch(`http://127.0.0.1:${p.proxyPort}/page`, { headers: { Cookie: cookie } })).text();
      assert.equal(body, 'preview-ok /page', g.name);
    }
  } finally { await closeAll(s.all); await srv.stop(); app.close(); }
});

test('search & replace while 6 people type in the same file: replacement and typing both survive', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv, { maxDelayMs: 10 });
  try {
    for (const c of s.all) await c.open('app.js');
    let typing = true;
    const loops = s.editors.slice(1).map(async (c, k) => {
      let n = 0;
      while (typing) { const h = c.doc('app.js'); h.ytext.insert(h.ytext.length, `// ${c.name} ${n++}\n`); await sleep(20); }
      return n;
    });
    await sleep(200);
    const found = await api(srv, '/api/search/find', { method: 'POST', body: { query: 'return' }, token: s.ht });
    assert.equal(found.status, 200);
    const r = await api(srv, '/api/search/replace', { method: 'POST', body: { query: 'return', replacement: 'yield', files: ['app.js'] }, token: s.ht });
    assert.equal(r.data.replaced, 1);
    await sleep(200);
    typing = false;
    const counts = await Promise.all(loops);
    const text = await converged(s.all, 'app.js');
    assert.ok(!/\breturn\b/.test(text.split('//')[0]), 'replaced');
    assert.equal(text.split('yield').length - 1, 2);
    s.editors.slice(1).forEach((c, k) => { for (let n = 0; n < counts[k]; n++) assert.ok(text.includes(`// ${c.name} ${n}\n`), `${c.name} ${n}`); });
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('rename and delete a file while 3 people type in it; 9 guests create files at once', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    for (const c of s.all) { await c.open('rename-me.txt'); await c.open('delete-me.txt'); }
    const typers = s.editors.slice(0, 3);
    let typing = true;
    const loops = typers.map(async c => { while (typing) { for (const f of ['rename-me.txt', 'delete-me.txt']) { const h = c.doc(f); if (h) h.ytext.insert(h.ytext.length, c.name[0]); } await sleep(10); } });
    await sleep(300);
    const g = s.editors[3];
    assert.equal((await api(srv, '/api/files/rename', { method: 'POST', body: { oldPath: 'rename-me.txt', newPath: 'renamed.txt' }, token: g.tokenValue, headers: remote(g.index) })).status, 200);
    assert.equal((await api(srv, '/api/files/delete?path=delete-me.txt', { method: 'DELETE', token: g.tokenValue, headers: remote(g.index) })).status, 200);
    await waitFor(() => s.all.every(c => has(c, m => m.type === 'doc_closed' && m.reason === 'renamed') && has(c, m => m.type === 'doc_closed' && m.reason === 'deleted')), { message: 'doc_closed for all' });
    await sleep(300); typing = false; await Promise.all(loops);
    // Typing after the close must not bring the files back (autosave is 300 ms here).
    await sleep(1200);
    assert.ok(!fs.existsSync(path.join(srv.workspace, 'rename-me.txt')), 'old name not recreated');
    assert.ok(!fs.existsSync(path.join(srv.workspace, 'delete-me.txt')), 'deleted file not recreated');
    const renamed = fs.readFileSync(path.join(srv.workspace, 'renamed.txt'), 'utf8');
    assert.ok(renamed.startsWith('start\n') && renamed.length > 6, 'text typed before the rename kept');
    // Opening the new name gives everyone the same text.
    for (const c of s.all) await c.open('renamed.txt');
    assert.equal(await converged(s.all, 'renamed.txt'), renamed);
    // 6 editing guests create files at the same time; viewers are refused.
    const rs = await Promise.all(s.guests.map(g => api(srv, '/api/files/create', { method: 'POST', body: { path: `dir/${g.name}.txt`, type: 'file' }, token: g.tokenValue, headers: remote(g.index) })));
    s.guests.forEach((g, k) => assert.equal(rs[k].status, g.viewOnly ? 403 : 200, g.name));
    assert.equal(fs.readdirSync(path.join(srv.workspace, 'dir')).length, 6);
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('save and version history with 7 editors saving at once; restore reaches everyone', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    for (const c of s.all) await c.open('app.js');
    for (let round = 0; round < 3; round++) {
      await Promise.all(s.editors.map(async (c, k) => { c.doc('app.js').ytext.insert(0, `// r${round} ${c.name}\n`); await sleep(5); c.json({ type: 'save', path: 'app.js' }); }));
      await converged(s.all, 'app.js');
      await sleep(100);
    }
    s.host.doc('app.js').ytext.insert(0, '// final\n');
    s.host.messages.length = 0;
    s.host.json({ type: 'save', path: 'app.js' });
    const vs = await s.host.waitMsg(m => m.type === 'versions' && m.versions.length && m.versions.at(-1).author === 'Host', 'versions');
    assert.ok(vs.versions.length >= 4, 'several saves kept: ' + vs.versions.length);
    const nums = vs.versions.map(v => v.version);
    assert.deepEqual(nums, [...nums].sort((a, b) => a - b), 'increasing');
    assert.equal(new Set(nums).size, nums.length, 'unique');
    assert.equal(fs.readFileSync(path.join(srv.workspace, 'app.js'), 'utf8'), s.host.text('app.js'));
    // History is written to disk (within a second).
    await waitFor(() => { try { return Object.values(JSON.parse(fs.readFileSync(path.join(srv.dataDir, 'history.json'), 'utf8')))[0].length === nums.length; } catch { return false; } }, { message: 'history.json' });
    // A guest restores the first version: everybody gets it.
    const g = s.editors[2];
    g.json({ type: 'restore_version', path: 'app.js', version: nums[0] });
    await waitFor(() => s.all.every(c => has(c, m => m.type === 'version_restored')), { message: 'restored for all' });
    g.json({ type: 'get_version_content', path: 'app.js', version: nums[0] });
    const vc = await g.waitMsg(m => m.type === 'version_content', 'content');
    assert.equal(await converged(s.all, 'app.js'), vc.content);
    // Viewers may read the history but not restore.
    const v = s.viewers[0];
    v.json({ type: 'get_versions', path: 'app.js' });
    await v.waitMsg(m => m.type === 'versions' && m.versions.length === nums.length, 'viewer reads history');
  } finally { await closeAll(s.all); await srv.stop(); }
});

test('git panel with guests: commit by an editor, read by a viewer; only the host may push, pull, fetch, clone or add remotes', async () => {
  const srv = await startServer({ files: FILES, env: ENV });
  const s = await session(srv);
  try {
    assert.equal((await api(srv, '/api/git/init', { method: 'POST', body: {}, token: s.ht })).status, 200);
    execFileSync('git', ['-C', srv.workspace, 'config', 'user.email', 'h@x']); execFileSync('git', ['-C', srv.workspace, 'config', 'user.name', 'H']);
    const ed = s.editors[1], H = remote(ed.index);
    assert.equal((await api(srv, '/api/git/add', { method: 'POST', body: { files: ['app.js'] }, token: ed.tokenValue, headers: H })).status, 200);
    const c = await api(srv, '/api/git/commit', { method: 'POST', body: { message: 'ilk' }, token: ed.tokenValue, headers: H });
    assert.equal(c.data.ok, true);
    const v = s.viewers[0];
    const st = await api(srv, '/api/git/log', { token: v.tokenValue, headers: remote(v.index) });
    assert.equal(st.data.ok, true); assert.ok(JSON.stringify(st.data).includes('ilk'));
    // Network git uses the host's own keys and saved logins: host only.
    for (const [p, body] of [['/api/git/push', {}], ['/api/git/pull', {}], ['/api/git/fetch', {}], ['/api/git/clone', { url: 'https://example.invalid/x.git' }], ['/api/git/remote/add', { name: 'evil', url: 'https://example.invalid/x.git' }]]) {
      const r = await api(srv, p, { method: 'POST', body, token: ed.tokenValue, headers: H });
      assert.equal(r.status, 403, p);
    }
    const remotes = await api(srv, '/api/git/remotes', { token: s.ht });
    assert.equal(remotes.data.remotes.length, 0);
    // The host may (fails only because there is no remote).
    assert.notEqual((await api(srv, '/api/git/remote/add', { method: 'POST', body: { name: 'origin', url: 'https://example.invalid/x.git' }, token: s.ht })).status, 403);
  } finally { await closeAll(s.all); await srv.stop(); }
});
