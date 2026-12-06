// Several clients edit the same line at the same time with random network
// delay. Every client, the server and the file on disk must end up identical.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, waitFor } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEEDS = Number(process.env.FUZZ_SEEDS || 10);
const OPS   = Number(process.env.FUZZ_OPS || 200);
// whole code points only: a lone surrogate is not valid text (Yjs sends UTF-8)
const ALPHABET = Array.from('abcxyz \n{}ğüşıöç😀');

test(`fuzz: ${SEEDS} seeds x 3 clients x ${OPS} ops on one line converge`, { timeout: 300000 }, async () => {
  const srv = await startServer({ files: { 'a.js': 'const x = 1;\n' } });
  try {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rng = mulberry32(seed);
      const file = `f${seed}.js`;
      fs.writeFileSync(path.join(srv.workspace, file), 'hello world\n');
      const clients = [0, 1, 2].map(i => new VirtualClient(srv.port, { name: 'c' + i, maxDelayMs: 30, rng }));
      for (const c of clients) { await c.connect(); await c.open(file); }

      for (let i = 0; i < OPS; i++) {
        const c = clients[Math.floor(rng() * clients.length)];
        const h = c.doc(file);
        const len = h.ytext.length;
        // stay on the first line most of the time: maximum contention
        const lineEnd = Math.max(0, h.text().indexOf('\n'));
        const pos = Math.floor(rng() * ((rng() < 0.8 ? lineEnd : len) + 1));
        if (rng() < 0.65 || len === 0) {
          const chars = Array.from({ length: 1 + Math.floor(rng() * 3) }, () => ALPHABET[Math.floor(rng() * ALPHABET.length)]);
          let at = pos;
          // do not split a surrogate pair
          const code = h.text().charCodeAt(at - 1);
          if (code >= 0xd800 && code <= 0xdbff) at--;
          h.ytext.insert(at, chars.join(''));
        } else {
          let at = Math.min(pos, len - 1), n = 1 + Math.floor(rng() * 3);
          n = Math.min(n, len - at);
          const t = h.text();
          if (at > 0 && t.charCodeAt(at) >= 0xdc00 && t.charCodeAt(at) <= 0xdfff) at--;
          const endCode = t.charCodeAt(at + n);
          if (endCode >= 0xdc00 && endCode <= 0xdfff) n++;
          h.ytext.delete(at, n);
        }
        if (rng() < 0.3) await new Promise(r => setTimeout(r, Math.floor(rng() * 5)));
      }

      await waitFor(() => {
        const t = clients[0].text(file);
        return clients.every(c => c.text(file) === t);
      }, { timeout: 15000, message: `convergence (seed ${seed}): ${JSON.stringify(clients.map(c => c.text(file)))}` });
      const final = clients[0].text(file);
      await waitFor(() => fs.readFileSync(path.join(srv.workspace, file), 'utf-8') === final,
        { timeout: 5000, message: `disk == clients (seed ${seed})` });

      // A fresh client sees exactly the same text (server copy is the same too).
      const late = new VirtualClient(srv.port, { name: 'late' });
      await late.connect(); await late.open(file);
      assert.equal(late.text(file), final, `late joiner differs (seed ${seed})`);
      for (const c of [...clients, late]) await c.close();
    }
  } finally { await srv.stop(); }
});

test('no duplication when several clients open the same file at once', async () => {
  const srv = await startServer({ files: { 'b.txt': 'line one\nline two\n' } });
  try {
    const clients = [0, 1, 2].map(i => new VirtualClient(srv.port, { name: 'c' + i }));
    await Promise.all(clients.map(c => c.connect()));
    await Promise.all(clients.map(c => c.open('b.txt')));
    for (const c of clients) assert.equal(c.text('b.txt'), 'line one\nline two\n');
    for (const c of clients) await c.close();
  } finally { await srv.stop(); }
});
