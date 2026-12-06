// Line endings, BOM and oversized messages (Windows freeze, 2026-12-06).
// Monaco keeps one line ending per model and on Windows opens new models as
// CRLF, so the shared text must always be "\n"; the file's own line ending and
// BOM are restored when it is written.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { startServer, waitFor, sleep } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

const read = (srv, f) => fs.readFileSync(path.join(srv.workspace, f), 'utf-8');

test('CRLF, mixed and BOM files are shared as LF and written back in their own format', async () => {
  const srv = await startServer({ files: {
    'win.md': 'a\r\nb\r\nc\r\n',
    'mixed.md': 'a\r\nb\nc\r\nd\r\n',
    'bom.txt': '﻿x\r\ny\r\n',
    'unix.txt': 'p\nq\n',
  } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect();
    for (const f of ['win.md', 'mixed.md', 'bom.txt', 'unix.txt']) await A.open(f);
    assert.equal(A.text('win.md'), 'a\nb\nc\n');
    assert.equal(A.text('mixed.md'), 'a\nb\nc\nd\n');
    assert.equal(A.text('bom.txt'), 'x\ny\n');
    assert.equal(A.messages.find(m => m.type === 'doc_open' && m.path === 'win.md').eol, 'CRLF');
    assert.equal(A.messages.find(m => m.type === 'doc_open' && m.path === 'unix.txt').eol, 'LF');
    // Opening alone never rewrites the file.
    await sleep(500);
    assert.equal(read(srv, 'mixed.md'), 'a\r\nb\nc\r\nd\r\n');
    // Edits are written with the file's dominant line ending and its BOM.
    A.doc('win.md').ytext.insert(0, 'new\n');
    A.doc('mixed.md').ytext.insert(0, 'z\n');
    A.doc('bom.txt').ytext.insert(0, 'w\n');
    A.doc('unix.txt').ytext.insert(0, 'o\n');
    await waitFor(() => read(srv, 'win.md') === 'new\r\na\r\nb\r\nc\r\n', { message: 'win.md CRLF kept' });
    await waitFor(() => read(srv, 'mixed.md') === 'z\r\na\r\nb\r\nc\r\nd\r\n', { message: 'mixed -> dominant CRLF' });
    await waitFor(() => read(srv, 'bom.txt') === '﻿w\r\nx\r\ny\r\n', { message: 'BOM kept' });
    await waitFor(() => read(srv, 'unix.txt') === 'o\np\nq\n', { message: 'LF kept' });
    // Our own CRLF write coming back through the watcher is not a change.
    await sleep(600);
    assert.equal(A.text('win.md'), 'new\na\nb\nc\n');
    // An external CRLF edit arrives as LF.
    fs.writeFileSync(path.join(srv.workspace, 'win.md'), 'ext\r\nline\r\n');
    await waitFor(() => A.text('win.md') === 'ext\nline\n', { message: 'external CRLF edit' });
  } finally { await A.close(); await srv.stop(); }
});

test('a client message over the size limit closes that client only, the server keeps running', async () => {
  const srv = await startServer({ files: { 'a.txt': 'x' } });
  const A = new VirtualClient(srv.port);
  try {
    await A.connect();
    const big = new WebSocket(`ws://127.0.0.1:${srv.port}/`);
    await new Promise((res, rej) => { big.once('open', res); big.once('error', rej); });
    const closed = new Promise(res => big.once('close', code => res(code)));
    big.on('error', () => {});
    big.send(Buffer.alloc(33 * 1024 * 1024, 1));
    assert.equal(await closed, 1009);
    await sleep(300);
    assert.equal(srv.child.exitCode, null, 'server still running');
    await A.open('a.txt');
    assert.equal(A.text('a.txt'), 'x');
  } finally { await A.close(); await srv.stop(); }
});
