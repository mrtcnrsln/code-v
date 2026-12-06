// Connection drops and server restarts must not lose or duplicate text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, waitFor, sleep } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

test('offline edits on both sides merge after reconnect', async () => {
  const srv = await startServer({ files: { 'a.txt': 'start\n' } });
  const A = new VirtualClient(srv.port, { name: 'A' }), B = new VirtualClient(srv.port, { name: 'B' });
  try {
    await A.connect(); await A.open('a.txt');
    await B.connect(); await B.open('a.txt');
    A.drop();
    A.doc('a.txt').ytext.insert(0, 'AAA ');           // offline
    B.doc('a.txt').ytext.insert(5, ' BBB');           // online
    await sleep(100);
    assert.equal(A.text('a.txt'), 'AAA start\n');
    await A.reconnect();
    await waitFor(() => A.text('a.txt') === B.text('a.txt'), { message: 'merge' });
    assert.equal(A.text('a.txt'), 'AAA start BBB\n');
    await waitFor(() => fs.readFileSync(path.join(srv.workspace, 'a.txt'), 'utf-8') === 'AAA start BBB\n', { message: 'disk' });
  } finally { await A.close(); await B.close(); await srv.stop(); }
});

test('offline edits survive a server restart without duplicating text', async () => {
  let srv = await startServer({ files: { 'r.txt': 'one\ntwo\n' } });
  const A = new VirtualClient(srv.port, { name: 'A' });
  try {
    await A.connect(); await A.open('r.txt');
    A.doc('r.txt').ytext.insert(4, 'synced ');
    await waitFor(() => fs.readFileSync(path.join(srv.workspace, 'r.txt'), 'utf-8') === 'one\nsynced two\n', { message: 'autosave' });
    A.drop();
    srv = await srv.restart();                         // new document epoch on the server
    A.port = srv.port;
    A.doc('r.txt').ytext.insert(0, 'offline ');       // edit while the server was away
    await A.reconnect();
    await sleep(200);
    assert.equal(A.text('r.txt'), 'offline one\nsynced two\n');
    const B = new VirtualClient(srv.port, { name: 'B' });
    await B.connect(); await B.open('r.txt');
    assert.equal(B.text('r.txt'), 'offline one\nsynced two\n');
    await B.close();
  } finally { await A.close(); await srv.stop(); }
});

test('a client that reconnects without offline edits adopts the server copy', async () => {
  let srv = await startServer({ files: { 's.txt': 'abc' } });
  const A = new VirtualClient(srv.port, { name: 'A' });
  try {
    await A.connect(); await A.open('s.txt');
    A.drop();
    fs.writeFileSync(path.join(srv.workspace, 's.txt'), 'changed on disk');
    srv = await srv.restart();
    A.port = srv.port;
    await A.reconnect();
    assert.equal(A.text('s.txt'), 'changed on disk');
  } finally { await A.close(); await srv.stop(); }
});
