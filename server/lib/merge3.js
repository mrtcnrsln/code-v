// Shared by the server (search & replace on open files) and the browser bundle.
// Three-way text merge for offline edits that meet a *new* server document
// (server restart, or the doc was dropped from memory). Yjs cannot merge two
// unrelated histories, so the client replays its own changes as text: the
// changes base -> local are applied on top of the server's current text.
// Changes other people made in the meantime are kept; when both sides changed
// the same lines, both versions are kept (server's first), nothing is deleted
// that the other side wrote.

// Lines with their line break, so joining gives the text back exactly.
function splitLines(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    const j = s.indexOf('\n', i);
    if (j < 0) { out.push(s.slice(i)); break; }
    out.push(s.slice(i, j + 1)); i = j + 1;
  }
  return out;
}

// Myers diff over arrays of numbers. Returns hunks { a0, a1, b0, b1 }:
// a[a0..a1) was replaced by b[b0..b1). null when the edit distance exceeds maxD.
function diff(a, b, maxD = 4000) {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf), B = b.slice(pre, b.length - suf);
  const N = A.length, M = B.length, MAX = N + M;
  if (!N && !M) return [];
  if (!N || !M) return [{ a0: pre, a1: pre + N, b0: pre, b1: pre + M }];
  const off = MAX + 1, v = new Int32Array(2 * MAX + 3), trace = [];
  let found = false;
  for (let d = 0; d <= Math.min(MAX, maxD); d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && A[x] === B[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= N && y >= M) { found = true; break; }
    }
    if (found) break;
  }
  if (!found) return null;
  // Walk back to collect the matched pairs.
  const pairs = [];
  let x = N, y = M;
  for (let d = trace.length - 1; d > 0; d--) {
    const vv = trace[d], k = x - y;
    const prevK = (k === -d || (k !== d && vv[off + k - 1] < vv[off + k + 1])) ? k + 1 : k - 1;
    const px = vv[off + prevK], py = px - prevK;
    while (x > px && y > py) { pairs.push([x - 1, y - 1]); x--; y--; }
    x = px; y = py;
  }
  while (x > 0 && y > 0) { pairs.push([x - 1, y - 1]); x--; y--; }
  pairs.reverse();
  const hunks = [];
  let ai = 0, bi = 0;
  for (const [pa, pb] of pairs.concat([[N, M]])) {
    if (pa > ai || pb > bi) hunks.push({ a0: pre + ai, a1: pre + pa, b0: pre + bi, b1: pre + pb });
    ai = pa + 1; bi = pb + 1;
  }
  return hunks;
}

function merge3(base, local, server) {
  if (local === base) return server;
  if (server === base || server === local) return local;
  const ids = new Map();
  const id = l => { let n = ids.get(l); if (n === undefined) { n = ids.size; ids.set(l, n); } return n; };
  const B = splitLines(base), L = splitLines(local), S = splitLines(server);
  const b = B.map(id), l = L.map(id), s = S.map(id);
  const mine = diff(b, l), theirs = diff(b, s);
  // Too different to line up: keep the server's text and add ours below it.
  if (!mine || !theirs) return server + (server.endsWith('\n') || !server ? '' : '\n') + local;
  // Map a base line index to the server's text; -1 when the server changed it.
  const map = new Int32Array(B.length + 1).fill(-1);
  let bi = 0, si = 0;
  for (const h of theirs) {
    while (bi < h.a0) map[bi++] = si++;
    bi = h.a1; si = h.b1;
  }
  while (bi < B.length) map[bi++] = si++;
  map[B.length] = S.length;
  const out = S.slice();
  // Apply from the bottom so earlier indices stay valid.
  for (const h of mine.slice().reverse()) {
    const lines = L.slice(h.b0, h.b1);
    let from = map[h.a0], to = h.a1 > h.a0 ? (map[h.a1 - 1] >= 0 ? map[h.a1 - 1] + 1 : -1) : from;
    const clean = from >= 0 && to >= 0 && to - from === h.a1 - h.a0 &&
      (h.a1 === h.a0 || [...Array(h.a1 - h.a0).keys()].every(i => map[h.a0 + i] === from + i));
    if (clean) { place(out, from, to - from, lines); continue; }
    // Conflict: the server changed these lines too. Keep the server's version
    // and put ours right after it (only what we added; deletions are dropped).
    let at = -1;
    for (let i = h.a1; i <= B.length; i++) if (map[i] >= 0) { at = map[i]; break; }
    if (at < 0) at = out.length;
    const added = lines.filter(x => !B.slice(h.a0, h.a1).includes(x));
    if (added.length) place(out, at, 0, added);
  }
  return out.join('');
}

// Splice `lines` into `out`; lines that would run into each other (a last line
// without "\n" followed by more text) get a line break.
function place(out, at, del, lines) {
  lines = lines.slice();
  if (lines.length && at > 0 && !out[at - 1].endsWith('\n') && del === 0) out[at - 1] += '\n';
  if (lines.length && at + del < out.length && !lines[lines.length - 1].endsWith('\n')) lines[lines.length - 1] += '\n';
  out.splice(at, del, ...lines);
}

module.exports = { merge3, diff };
