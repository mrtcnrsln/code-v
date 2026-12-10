// Three-way merge used for offline edits after a server restart and for
// search & replace on files people are typing in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { merge3 } = createRequire(import.meta.url)('../server/lib/merge3.js');

const base = 'a\nb\nc\nd\n';
test('merge3: own changes go on top of other people\'s changes', () => {
  assert.equal(merge3(base, base, 'x\n' + base), 'x\n' + base, 'nothing of mine: server wins');
  assert.equal(merge3(base, 'mine\n' + base, base), 'mine\n' + base, 'nothing of theirs: mine wins');
  assert.equal(merge3(base, 'X\n' + base, base + 'Y\n'), 'X\n' + base + 'Y\n');
  assert.equal(merge3(base, 'a\nB\nc\nd\n', 'a\nb\nc\nD\n'), 'a\nB\nc\nD\n');
  assert.equal(merge3(base, 'a\nc\nd\n', base + 'z\n'), 'a\nc\nd\nz\n', 'my delete + their append');
});
test('merge3: same lines changed on both sides keep both, nothing of theirs is lost', () => {
  assert.equal(merge3(base, 'a\nB1\nc\nd\n', 'a\nB2\nc\nd\n'), 'a\nB2\nB1\nc\nd\n');
  const r = merge3('', 'hello', 'world');
  assert.ok(r.includes('hello') && r.includes('world'));
  const r2 = merge3(base, base + 'end', base + 'other');
  assert.ok(r2.includes('end') && r2.includes('other'));
});
test('merge3: large texts stay fast', () => {
  const big = Array.from({ length: 20000 }, (_, i) => `line ${i}\n`).join('');
  const mine = big.replace('line 100\n', 'line 100 changed\n'), theirs = big.replace('line 19000\n', 'line 19000 theirs\n');
  const t = Date.now();
  const out = merge3(big, mine, theirs);
  assert.ok(Date.now() - t < 2000);
  assert.ok(out.includes('line 100 changed\n') && out.includes('line 19000 theirs\n'));
});
