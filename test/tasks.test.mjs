// Tasks panel: listing (package manager, Makefile, .codevrc, mounted folders),
// running in the task's folder, stopping a long task with its children.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, waitFor, guestInviteToken } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

const get = async (srv, p, headers = {}) => (await fetch(`http://127.0.0.1:${srv.port}${p}`, { headers })).json();

test('lists tasks of the workspace and mounted folders', async () => {
  const extra = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-task-extra-'));
  fs.writeFileSync(path.join(extra, 'package.json'), JSON.stringify({ scripts: { where: 'node -e "console.log(process.cwd())"' } }));
  fs.writeFileSync(path.join(extra, 'pnpm-lock.yaml'), '');
  const srv = await startServer({ files: {
    'package.json': JSON.stringify({ scripts: { build: 'echo build' } }),
    'Makefile': '.PHONY: all\nall: build\nbuild:\n\techo hi\nX := 1\n',
    '.codevrc.json': JSON.stringify({ tasks: [{ name: 'hello', command: 'echo hello' }, { bad: 1 }] }),
  } });
  try {
    await fetch(`http://127.0.0.1:${srv.port}/api/files/mounts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: extra, name: 'ext' }) });
    const d = await get(srv, '/api/tasks');
    assert.equal(d.canRun, true);
    const by = Object.fromEntries(d.tasks.map(t => [t.name, t]));
    assert.equal(d.tasks.find(t => t.source === 'npm' && t.name === 'build').command, 'npm run build');
    assert.deepEqual(d.tasks.filter(t => t.source === 'make').map(t => t.name), ['all', 'build']);
    assert.equal(by.hello.command, 'echo hello');
    assert.equal(by['@ext: where'].command, 'pnpm run where');
    assert.equal(by['@ext: where'].cwd, '@ext');
    const xff = { 'X-Forwarded-For': '10.0.0.9' };
    assert.equal((await get(srv, '/api/tasks', { ...xff, Authorization: 'Bearer ' + await guestInviteToken(srv.port, 'g', xff) })).canRun, false);
  } finally { await srv.stop(); }
});

test('task runs in its folder; a long task is stopped with its children', async () => {
  const extra = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-task-cwd-'));
  const srv = await startServer({ files: { 'sub/x.txt': 'x' } });
  const host = new VirtualClient(srv.port, { name: 'host' });
  try {
    await fetch(`http://127.0.0.1:${srv.port}/api/files/mounts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: extra, name: 'm' }) });
    await host.connect();
    await host.waitMsg(m => m.type === 'welcome');
    const out = id => host.messages.filter(m => m.type === 'terminal_chunk' && m.id === id).map(m => m.chunk).join('');
    host.json({ type: 'terminal_run', id: 'a', cmd: 'node -e "console.log(process.cwd())"', cwd: '@m', task: true });
    assert.equal((await host.waitMsg(m => m.type === 'terminal_done' && m.id === 'a')).code, 0);
    assert.equal(fs.realpathSync(out('a').trim()), fs.realpathSync(extra));
    host.json({ type: 'terminal_run', id: 'esc', cmd: 'echo no', cwd: '../..', task: true });
    assert.equal((await host.waitMsg(m => m.type === 'terminal_done' && m.id === 'esc')).code, 1);
    assert.equal(out('esc'), '');

    // A child process that would outlive a plain kill of the shell.
    const pidFile = path.join(extra, 'child.pid');
    host.json({ type: 'terminal_run', id: 'long', task: true,
      cmd: `node -e 'require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)'` });
    await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf-8'), { message: 'child started' });
    const pid = Number(fs.readFileSync(pidFile, 'utf-8'));
    host.json({ type: 'terminal_kill', id: 'long' });
    await host.waitMsg(m => m.type === 'terminal_done' && m.id === 'long');
    await waitFor(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, { message: 'child gone' });
  } finally { await host.close(); await srv.stop(); }
});
