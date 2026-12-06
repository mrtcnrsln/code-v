// Notes stay on their line when text is inserted above them, also after the
// doc leaves memory and after a restart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, sleep } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

test('note follows its line through remote edits, eviction and restart', async () => {
  let srv = await startServer({ files: { 'n.txt': 'one\ntwo\nthree\nfour\n' }, env: { CODEV_DOC_GRACE_MS: '200' } });
  try {
    const A = new VirtualClient(srv.port, { name: 'A' });
    await A.connect(); await A.open('n.txt');
    A.json({ type: 'comment', path: 'n.txt', line: 3, text: 'about three' });
    const note = await A.waitMsg(m => m.type === 'comment');
    assert.equal(note.line, 3);
    A.doc('n.txt').ytext.insert(0, 'zero\nhalf\n');     // two lines above the note
    await sleep(200);

    const B = new VirtualClient(srv.port, { name: 'B' });
    await B.connect(); await B.open('n.txt');
    const fc = await B.waitMsg(m => m.type === 'file_comments');
    assert.equal(fc.comments[0].line, 5);
    // delete the first line: the note moves up
    B.doc('n.txt').ytext.delete(0, 'zero\n'.length);
    await sleep(200);
    await A.close(); await B.close();
    await sleep(800);                                    // doc evicted from memory (grace 200 ms)

    srv = await srv.restart();
    const C = new VirtualClient(srv.port, { name: 'C' });
    await C.connect(); await C.open('n.txt');
    assert.equal(C.text('n.txt'), 'half\none\ntwo\nthree\nfour\n');
    const fc2 = await C.waitMsg(m => m.type === 'file_comments');
    assert.equal(fc2.comments[0].line, 4);
    await C.close();
  } finally { await srv.stop(); }
});
