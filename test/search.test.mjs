// Find/replace: workspace containment, open docs updated live, ReDoS time limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, waitFor } from './helpers/server.mjs';
import { VirtualClient } from './helpers/virtual-client.mjs';

const post = (srv, p, body) => fetch(`http://127.0.0.1:${srv.port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, data: await r.json() }));

test('find and replace; replace goes through the open shared document', async () => {
  const srv = await startServer({ files: { 'a.js': 'let foo = 1;\nfoo++;\n', 'sub/b.js': 'foo()\n', 'c.txt': 'nothing' }, env: { CODEV_SEARCH_TIMEOUT_MS: '1500' } });
  try {
    const f = await post(srv, '/api/search/find', { query: 'foo' });
    assert.deepEqual(f.data.results.map(r => r.file).sort(), ['a.js', 'sub/b.js']);
    assert.equal(f.data.results.find(r => r.file === 'a.js').matches.length, 2);
    const inc = await post(srv, '/api/search/find', { query: 'foo', includePattern: 'sub/**' });
    assert.deepEqual(inc.data.results.map(r => r.file), ['sub/b.js']);
    assert.equal((await post(srv, '/api/search/find', { query: 'x', includePattern: '../**' })).data.results.length, 0);

    const A = new VirtualClient(srv.port); await A.connect(); await A.open('a.js');
    const r = await post(srv, '/api/search/replace', { query: 'foo', replacement: 'bar', files: ['a.js', 'sub/b.js'] });
    assert.equal(r.data.replaced, 2);
    await waitFor(() => A.text('a.js') === 'let bar = 1;\nbar++;\n', { message: 'open doc updated' });
    assert.equal(fs.readFileSync(path.join(srv.workspace, 'sub/b.js'), 'utf-8'), 'bar()\n');
    assert.equal((await post(srv, '/api/search/replace', { query: 'x', replacement: 'y', files: ['../../etc/passwd'] })).status, 400);
    await A.close();

    // catastrophic backtracking does not block the server
    fs.writeFileSync(path.join(srv.workspace, 'evil.txt'), 'a'.repeat(40) + '!');
    const t0 = Date.now();
    const slow = post(srv, '/api/search/find', { query: '(a+)+$', useRegex: true });
    const info = await fetch(`http://127.0.0.1:${srv.port}/api/info`); // answered while the search runs
    assert.equal(info.status, 200);
    assert.ok(Date.now() - t0 < 1000, 'server stayed responsive');
    const s = await slow;
    assert.equal(s.status, 400);
    assert.match(s.data.error, /too long/);
  } finally { await srv.stop(); }
});
