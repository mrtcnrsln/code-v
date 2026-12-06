// Disk writes: autosave, discard, empty files, shutdown flush, external
// changes, version numbering, REST writes on open files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, waitFor, sleep } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

const read = (srv, f) => fs.readFileSync(path.join(srv.workspace, f), 'utf-8');

test('autosave writes atomically and leaves no temp files', async () => {
  const srv = await startServer({ files: { 'a.js': 'x' } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect(); await A.open('a.js');
    A.doc('a.js').ytext.insert(1, 'yz');
    await waitFor(() => read(srv, 'a.js') === 'xyz', { message: 'autosave' });
    assert.deepEqual(fs.readdirSync(srv.workspace).filter(f => f.includes('codev_tmp')), []);
  } finally { await A.close(); await srv.stop(); }
});

test('discard goes back to the last save for everyone, and autosave does not undo it', async () => {
  const srv = await startServer({ files: { 'd.txt': 'saved text' } });
  const A = new VirtualClient(srv.port, { name: 'A' }), B = new VirtualClient(srv.port, { name: 'B' });
  try {
    await A.connect(); await A.open('d.txt'); await B.connect(); await B.open('d.txt');
    A.doc('d.txt').ytext.insert(0, 'unsaved ');
    await waitFor(() => B.text('d.txt') === 'unsaved saved text', { message: 'B sees edit' });
    await waitFor(() => read(srv, 'd.txt') === 'unsaved saved text', { message: 'autosaved' });
    A.json({ type: 'discard', docId: A.paths.get('d.txt') });
    await waitFor(() => A.text('d.txt') === 'saved text' && B.text('d.txt') === 'saved text', { message: 'discard' });
    await sleep(700); // longer than the test debounce
    assert.equal(read(srv, 'd.txt'), 'saved text');
    await B.waitMsg(m => m.type === 'discarded', 'discarded msg');
  } finally { await A.close(); await B.close(); await srv.stop(); }
});

test('explicit save sets the new discard point', async () => {
  const srv = await startServer({ files: { 'e.txt': 'v1' } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect(); await A.open('e.txt');
    A.doc('e.txt').ytext.insert(2, '-v2');
    await sleep(50);
    A.json({ type: 'save', path: 'e.txt' });
    await A.waitMsg(m => m.type === 'saved', 'saved');
    A.doc('e.txt').ytext.insert(0, 'junk ');
    await sleep(50);
    A.json({ type: 'discard', path: 'e.txt' });
    await waitFor(() => A.text('e.txt') === 'v1-v2', { message: 'back to save' });
  } finally { await A.close(); await srv.stop(); }
});

test('emptying a file is written to disk', async () => {
  const srv = await startServer({ files: { 'empty.txt': 'something' } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect(); await A.open('empty.txt');
    const h = A.doc('empty.txt');
    h.ytext.delete(0, h.ytext.length);
    await sleep(30);
    await A.close();
    await waitFor(() => read(srv, 'empty.txt') === '', { message: 'empty on disk' });
  } finally { await srv.stop(); }
});

test('SIGTERM flushes pending writes', async () => {
  const srv = await startServer({ files: { 'f.txt': 'a' }, env: { CODEV_SAVE_DEBOUNCE_MS: '60000' } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect(); await A.open('f.txt');
    A.doc('f.txt').ytext.insert(1, 'b');
    await sleep(150);
    assert.equal(read(srv, 'f.txt'), 'a');
    await srv.stop('SIGTERM');
    assert.equal(read(srv, 'f.txt'), 'ab');
  } finally { await A.close(); await srv.stop(); }
});

test('Electron-style shutdown message flushes and answers', async () => {
  const srv = await startServer({ files: { 'g.txt': 'a' }, env: { CODEV_SAVE_DEBOUNCE_MS: '60000' } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect(); await A.open('g.txt');
    A.doc('g.txt').ytext.insert(1, 'c');
    await sleep(150);
    const reply = new Promise(r => srv.child.on('message', m => { if (m.type === 'flushed') r(m); }));
    srv.child.send({ type: 'shutdown' });
    const m = await reply;
    assert.equal(m.files, 1);
    assert.equal(read(srv, 'g.txt'), 'ac');
  } finally { await A.close(); await srv.stop(); }
});

test('external change on disk reaches open documents; own writes do not echo', async () => {
  const srv = await startServer({ files: { 'h.txt': 'first' } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect(); await A.open('h.txt');
    A.doc('h.txt').ytext.insert(5, ' edit');
    await waitFor(() => read(srv, 'h.txt') === 'first edit', { message: 'autosave' });
    // keep typing while the watcher sees our own write: nothing may be rolled back
    A.doc('h.txt').ytext.insert(10, '!');
    await sleep(800);
    assert.equal(A.text('h.txt'), 'first edit!');
    fs.writeFileSync(path.join(srv.workspace, 'h.txt'), 'from outside');
    await waitFor(() => A.text('h.txt') === 'from outside', { timeout: 5000, message: 'external change' });
  } finally { await A.close(); await srv.stop(); }
});

test('version numbers keep increasing past the 50-entry limit', async () => {
  const srv = await startServer({ files: { 'v.txt': '' } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect(); await A.open('v.txt');
    for (let i = 1; i <= 55; i++) {
      A.doc('v.txt').ytext.insert(0, 'x');
      A.json({ type: 'save', path: 'v.txt' });
    }
    const last = await waitFor(() => {
      const vs = A.messages.filter(m => m.type === 'versions');
      const l = vs[vs.length - 1];
      return l && l.versions.length === 50 && l.versions[49].version === 55 ? l : null;
    }, { message: 'versions' });
    const nums = last.versions.map(v => v.version);
    assert.equal(new Set(nums).size, 50);
    assert.equal(nums[0], 6);
  } finally { await A.close(); await srv.stop(); }
});

test('REST write to an open file goes through the shared document', async () => {
  const srv = await startServer({ files: { 'w.txt': 'old' } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect(); await A.open('w.txt');
    const r = await fetch(`http://127.0.0.1:${srv.port}/api/files/write`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'w.txt', content: 'new' }) });
    assert.equal(r.status, 200);
    await waitFor(() => A.text('w.txt') === 'new', { message: 'rest write' });
    assert.equal(read(srv, 'w.txt'), 'new');
  } finally { await A.close(); await srv.stop(); }
});

test('file mode is kept by atomic writes', { skip: process.platform === 'win32' }, async () => {
  const srv = await startServer({ files: { 'run.sh': 'echo hi\n' } });
  fs.chmodSync(path.join(srv.workspace, 'run.sh'), 0o755);
  const A = new VirtualClient(srv.port);
  try {
    await A.connect(); await A.open('run.sh');
    A.doc('run.sh').ytext.insert(0, '#!/bin/sh\n');
    await waitFor(() => read(srv, 'run.sh').startsWith('#!'), { message: 'autosave' });
    assert.equal(fs.statSync(path.join(srv.workspace, 'run.sh')).mode & 0o777, 0o755);
  } finally { await A.close(); await srv.stop(); }
});

test('folders opened later are watched too: outside edits reach the open doc', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-other-'));
  fs.writeFileSync(path.join(other, 'o.txt'), 'before');
  const srv = await startServer({ files: { 'a.txt': 'a' } });
  try {
    const r = await fetch(`http://127.0.0.1:${srv.port}/api/files/open-folder`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: other }) });
    assert.equal(r.status, 200);
    const A = new VirtualClient(srv.port, { name: 'A' });
    await A.connect();
    A.json({ type: 'set_workspace', path: other });
    await A.waitMsg(m => m.type === 'workspace_changed');
    await A.open('o.txt');
    await new Promise(res => setTimeout(res, 500));   // watcher ready
    fs.writeFileSync(path.join(other, 'o.txt'), 'after');
    await waitFor(() => A.text('o.txt') === 'after', { message: 'disk change applied', timeout: 8000 });
    fs.writeFileSync(path.join(other, 'new.txt'), 'n');
    await A.waitMsg(m => m.type === 'fs_event' && m.path === 'new.txt');
    await A.close();
  } finally { await srv.stop(); }
});
