// Load test: N people (default 10) type at the same time for a while. Not part of `npm test`.
// Every person runs in its own worker thread (own event loop), like separate
// computers, so the numbers show the server and the protocol, not this script.
// Measures how long a keystroke takes to reach the others, server memory and
// CPU, and dropped connections.
//   node test/load/ten-users-load.mjs [seconds=60] [charsPerSecondPerPerson=8] [fileKB=4]
//   USERS=30 node test/load/ten-users-load.mjs 60
// Prints a JSON summary at the end.
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const now = () => performance.timeOrigin + performance.now();   // same clock in every thread

if (!isMainThread) {
  const { VirtualClient } = await import('../helpers/virtual-client.mjs');
  const { remote, sleep } = await import('../helpers/crowd.mjs');
  const { port, k, users, secs, cps, startAt } = workerData;
  const c = new VirtualClient(port, { name: 'u' + k, headers: k ? remote(k) : {}, maxDelayMs: 30 });
  await c.connect();
  await c.open('load.js');
  const lat = []; let dropped = 0;
  c.ws.on('close', () => { dropped++; });
  c.doc('load.js').ytext.observe(ev => {
    if (ev.transaction.local) return;
    const t = now();
    for (const d of ev.delta) if (typeof d.insert === 'string') for (const m of d.insert.matchAll(/«\d+\.(\d+(?:\.\d+)?)»/g)) lat.push(t - Number(m[1]));
  });
  parentPort.postMessage({ ready: true });
  while (now() < startAt) await sleep(5);
  const end = now() + secs * 1000;
  const h = () => c.doc('load.js');
  let pos = Math.floor((k + 0.5) * h().ytext.length / users), n = 0;
  while (now() < end) {
    const y = h().ytext;
    pos = Math.min(pos, y.length);
    if (++n % 10 === 0) { const m = `«${k}.${now().toFixed(1)}»`; y.insert(pos, m); pos += m.length; }
    else if (n % 37 === 0 && pos > 1) { y.delete(pos - 1, 1); pos--; }
    else { y.insert(pos, String.fromCharCode(97 + (n % 26))); pos++; }
    if (n % 60 === 0) { y.insert(pos, '\n'); pos++; }
    await sleep(1000 / cps * (0.5 + Math.random()));
  }
  // wait until quiet, then report
  let last = '', same = 0;
  while (same < 10) { await sleep(200); const t = h().text(); same = t === last ? same + 1 : 0; last = t; }
  parentPort.postMessage({ done: true, lat, dropped, typed: n, text: last });
  await c.close();
  process.exit(0);
}

const { startServer, sleep } = await import('../helpers/server.mjs');
const SECS = Number(process.argv[2] || 60), CPS = Number(process.argv[3] || 8), KB = Number(process.argv[4] || 4);
const USERS = Number(process.env.USERS || 10);
const line = 'const value = compute(alpha, beta, gamma); // some code on this line\n';
const start = line.repeat(Math.max(1, Math.round(KB * 1024 / line.length)));
const srv = await startServer({ files: { 'load.js': start }, env: { CODEV_WS_PER_MIN: '1000', CODEV_SAVE_DEBOUNCE_MS: '2000' } });

const HZ = 100, PAGE = 4096;
function proc(pid) {
  const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return { cpu: (Number(st[11]) + Number(st[12])) / HZ, rss: Number(st[21]) * PAGE / 1048576 };
}

const startAt = now() + 3000 + USERS * 150;
const results = [];
let ready = 0;
const workers = Array.from({ length: USERS }, (_, k) => new Promise((resolve, reject) => {
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: { port: srv.port, k, users: USERS, secs: SECS, cps: CPS, startAt } });
  w.on('message', m => { if (m.ready) ready++; if (m.done) { results.push(m); resolve(); } });
  w.on('error', reject);
}));
while (now() < startAt) await sleep(50);
const p0 = proc(srv.child.pid); const t0 = now();
const samples = [];
const sampler = setInterval(() => samples.push(proc(srv.child.pid)), 1000);
await sleep(SECS * 1000);
const p1 = proc(srv.child.pid); const secs = (now() - t0) / 1000;
clearInterval(sampler);
await Promise.all(workers);
await sleep(2500);
const texts = new Set(results.map(r => r.text));
const disk = fs.readFileSync(srv.workspace + '/load.js', 'utf8');
const lat = results.flatMap(r => r.lat).sort((a, b) => a - b);
const q = f => lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(f * lat.length))]) : null;
const drops = results.reduce((a, r) => a + r.dropped, 0);
const summary = {
  users: USERS, ready, seconds: Math.round(secs), charsPerSecondPerPerson: CPS, fileKBStart: KB, fileKBEnd: Math.round([...texts][0].length / 1024),
  keystrokes: results.reduce((a, r) => a + r.typed, 0),
  latencyMs: { samples: lat.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: lat.length ? Math.round(lat.at(-1)) : null, note: 'includes 0-30 ms simulated network delay on the sender' },
  serverCpuPercentAvg: Math.round((p1.cpu - p0.cpu) / secs * 1000) / 10,
  serverRssMB: { start: Math.round(p0.rss), peak: Math.round(Math.max(...samples.map(s => s.rss), p1.rss)), end: Math.round(p1.rss) },
  dropped: drops, converged: texts.size === 1, diskMatches: disk === [...texts][0],
};
console.log(JSON.stringify(summary, null, 2));
await srv.stop();
process.exit(summary.converged && summary.diskMatches && drops === 0 ? 0 : 1);
