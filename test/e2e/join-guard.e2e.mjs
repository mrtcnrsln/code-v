// 3.2.3: the guest's join screen in a real browser. Not part of `npm test`.
// Run: MONACO_DIR=<monaco-editor 0.44.0>/min/vs node test/e2e/join-guard.e2e.mjs
// SHOTS_DIR=<folder> saves screenshots (dark + light).
// - tidy notice panel on someone else's address, single full-width join card
// - a wrong room password message never stays on the next try / while waiting
// - "Oturum adresi" on a page served by host A is fixed to A; typing host B's
//   address opens B's own page: the room password is never sent to B, A's
//   page makes no request to B, and A never contacts B.
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
import { startServer, sleep } from '../helpers/server.mjs';

const MON = process.env.MONACO_DIR ? path.resolve(process.env.MONACO_DIR) + '/' : null;
const SHOTS = process.env.SHOTS_DIR || '';
const A = await startServer({ files: { 'a.js': 'const a = 1;\n' } });
const B = await startServer({ files: { 'b.js': 'const b = 2;\n' } });
const urlA = `http://127.0.0.1:${A.port}/`, urlB = `http://127.0.0.1:${B.port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const REMOTE = { 'X-Forwarded-For': '198.51.100.23' };
const PW = 'oda-A-9137';
const post = async (base, p, body, token) => (await fetch(base + p.replace(/^\//, ''), { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })).json();
const get = async (base, p, token) => (await fetch(base + p.replace(/^\//, ''), { headers: token ? { Authorization: 'Bearer ' + token } : {} })).json();

async function setup(page, name) {
  page.on('pageerror', e => results.push(`PAGEERROR ${name}: ${e.message}`));
  if (MON) await page.route('https://cdnjs.cloudflare.com/**', route => {
    let rel = new URL(route.request().url()).pathname.split('/min/vs/')[1] || '';
    if (rel === 'loader.min.js') rel = 'loader.js';
    const f = path.join(MON, rel);
    if (fs.existsSync(f)) route.fulfill({ path: f, contentType: f.endsWith('.css') ? 'text/css' : 'application/javascript' });
    else route.abort();
  });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.addInitScript(() => localStorage.setItem('codev-tour', 'done'));
  return page;
}
const onWelcome = p => p.waitForFunction(() => document.getElementById('welcome-screen')?.style.display !== 'none' && document.getElementById('step-name'), null, { timeout: 10000 });
const inApp = p => p.waitForFunction(() => typeof myId === 'string' && document.getElementById('main-app')?.style.display !== 'none', null, { timeout: 20000 });
const visible = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); return !!e && e.offsetParent !== null && getComputedStyle(e).display !== 'none'; }, sel);
const errText = p => p.evaluate(() => { const e = document.getElementById('welcome-error'); return e && e.style.display !== 'none' ? e.textContent : ''; });
const shot = async (p, n, sel = '#welcome-box') => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); await sleep(250); await p.locator(sel).screenshot({ path: path.join(SHOTS, n + '.png') }); };

try {
  const ht = (await post(urlA, '/api/auth/login', { displayName: 'Host' })).token;
  await post(urlA, '/api/config', { roomPassword: PW }, ht);

  // ── 1. Notice panel + single join card (dark and light) ──
  const ctx = await browser.newContext({ extraHTTPHeaders: REMOTE, viewport: { width: 1280, height: 860 } });
  const G = await setup(await ctx.newPage(), 'guest');
  await G.goto(urlA); await onWelcome(G);
  await G.waitForSelector('#w-guest-panel', { state: 'visible', timeout: 5000 }).catch(() => {});
  check('panel: tidy notice panel shown, old hint hidden', await visible(G, '#w-guest-panel') && !(await visible(G, '#w-first-hint')));
  const lay = await G.evaluate(() => {
    const panel = document.getElementById('w-guest-panel').getBoundingClientRect();
    const head = document.querySelector('#w-guest-panel .gp-head').getBoundingClientRect();
    const items = [...document.querySelectorAll('#w-guest-panel .gp-list li')].filter(li => li.offsetParent).map(li => li.getBoundingClientRect());
    const choices = document.querySelector('#step-name .welcome-choices').getBoundingClientRect();
    const card = document.getElementById('btn-join-room').getBoundingClientRect();
    return { panelH: panel.height, headH: head.height, items: items.map(r => r.height), choicesW: choices.width, cardW: card.width, cardH: card.height };
  });
  check('panel: text flows as paragraphs (no narrow columns)', lay.headH < 80 && lay.items.length === 2 && lay.items.every(h => h < 45) && lay.panelH < 240, JSON.stringify(lay));
  check('join card: full width when it is the only choice', Math.abs(lay.cardW - lay.choicesW) < 2 && lay.cardH < 90, `${lay.cardW}/${lay.choicesW} h=${lay.cardH}`);
  check('panel: no "start a session" button', !(await visible(G, '#btn-host')));
  await G.fill('#w-name', 'Misafir');
  await shot(G, 'misafir-1-karsilama-koyu');
  await G.evaluate(() => { localStorage.setItem('codev-theme', 'light'); });
  await G.reload(); await onWelcome(G);
  await G.waitForSelector('#w-guest-panel', { state: 'visible', timeout: 5000 }).catch(() => {});
  await G.fill('#w-name', 'Misafir');
  await shot(G, 'misafir-2-karsilama-acik');

  // ── 2. Address fixed to A, stale errors cleared ──
  await G.click('#btn-join-room');
  check('address: prefilled with this host and read-only', (await G.inputValue('#w-join-url')) === urlA.replace(/\/$/, '') && await G.evaluate(() => document.getElementById('w-join-url').readOnly));
  check('address: note says the password only goes to this address', await visible(G, '#w-join-url-locked'));
  await G.fill('#w-join-password', 'yanlis-1');
  await G.evaluate(() => joinSession());
  await G.waitForFunction(() => document.getElementById('welcome-error').style.display !== 'none', null, { timeout: 5000 }).catch(() => {});
  check('wrong password: Turkish message', (await errText(G)) === 'Oda parolası yanlış', await errText(G));
  await shot(G, 'misafir-3-yanlis-parola');
  await G.fill('#w-join-password', 'yanlis-2');
  check('wrong password: message goes away when typing again', (await errText(G)) === '');
  // Second wrong try: the message must belong to this try (cleared while it runs).
  let sawStale = false;
  const watch = G.evaluate(() => new Promise(res => {
    const el = document.getElementById('welcome-error'); let stale = false;
    const ld = document.getElementById('welcome-loading');
    const mo = new MutationObserver(() => { if (ld.style.display !== 'none' && el.style.display !== 'none') stale = true; });
    mo.observe(ld, { attributes: true }); mo.observe(el, { attributes: true });
    setTimeout(() => { mo.disconnect(); res(stale); }, 1500);
  }));
  await G.evaluate(() => { joinSession(); });
  sawStale = await watch;
  check('wrong password again: no old error while the new try runs', !sawStale);
  // Host turns on approval; the right password now waits: no error next to the waiting line.
  await post(urlA, '/api/config', { requireApproval: true }, ht);
  await G.fill('#w-join-password', PW);
  await G.evaluate(() => { joinSession(); });
  await G.waitForFunction(() => /onayı bekleniyor/.test(document.getElementById('welcome-loading').textContent) && document.getElementById('welcome-loading').style.display !== 'none', null, { timeout: 8000 }).catch(() => {});
  check('waiting for host: shown without the old "wrong password" error', /onayı bekleniyor/.test(await G.evaluate(() => document.getElementById('welcome-loading').textContent)) && (await errText(G)) === '');
  check('waiting for host: "Vazgeç" button', await visible(G, '#welcome-loading .wait-cancel'));
  await shot(G, 'misafir-4-onay-bekleniyor');
  // Double "Katıl" while waiting does not open a second request.
  await G.evaluate(() => { joinSession(); });
  await sleep(300);
  check('waiting: a second Katıl does not add a request', (await get(urlA, '/api/join-requests', ht)).requests.length === 1);
  await G.click('#welcome-loading .wait-cancel');
  await sleep(2600);
  check('Vazgeç: the host\'s request disappears', (await get(urlA, '/api/join-requests', ht)).requests.length === 0);
  check('Vazgeç: back to the form, no error', !(await visible(G, '#welcome-loading')) && (await errText(G)) === '');
  // Try again and the host lets them in.
  await G.evaluate(() => { joinSession(); });
  let req = null;
  for (let i = 0; i < 40 && !req; i++) { await sleep(150); req = (await get(urlA, '/api/join-requests', ht)).requests[0]; }
  await post(urlA, '/api/join-requests/' + req.id, { approve: true }, ht);
  await inApp(G);
  check('approved: guest is in', true);

  // ── 3. Another host's address typed on A's page ──
  const H = await setup(await ctx.newPage(), 'cross');
  const log = [];
  H.on('request', r => log.push({ url: r.url(), method: r.method(), type: r.resourceType(), body: r.postData() || '', from: (() => { try { return r.frame().url(); } catch { return ''; } })() }));
  await H.goto(urlA); await onWelcome(H);
  await H.fill('#w-name', 'Gezgin');
  await H.click('#btn-join-room');
  await H.fill('#w-join-password', PW);                    // typed before changing the address
  await H.click('#w-join-other');
  check('other address: field becomes editable and empty', !(await H.evaluate(() => document.getElementById('w-join-url').readOnly)) && (await H.inputValue('#w-join-url')) === '');
  await H.fill('#w-join-url', urlB);
  check('other address: password field hidden and emptied', !(await visible(H, '#w-join-pw-field')) && (await H.inputValue('#w-join-password')) === '');
  await shot(H, 'misafir-5-baska-adres');
  const bBefore = log.length;
  await H.evaluate(() => { joinSession(); });
  await H.waitForURL(u => u.port === String(B.port), { timeout: 10000 }).catch(() => {});
  await onWelcome(H).catch(() => {});
  check('other address: browser opens B\'s own page', H.url().startsWith(urlB), H.url());
  const toB = log.slice(bBefore).filter(r => r.url.startsWith(urlB));
  const fromAtoB = toB.filter(r => r.type !== 'document' && r.from.startsWith(urlA));
  check('other address: A\'s page made no fetch/XHR/WebSocket to B', fromAtoB.length === 0, JSON.stringify(fromAtoB.slice(0, 3)));
  check('other address: only a plain page load went to B (GET, no body)', toB.filter(r => r.type === 'document').every(r => r.method === 'GET' && !r.body));
  check('room password never sent anywhere but A', log.filter(r => r.body.includes(PW) || r.url.includes(PW)).every(r => r.url.startsWith(urlA)) && !log.some(r => r.url.startsWith(urlB) && (r.body.includes(PW) || r.url.includes(PW))));
  // B is a separate host: nothing from A's session works there.
  await H.waitForSelector('#w-guest-panel', { state: 'visible', timeout: 8000 }).catch(() => {});
  check('B: shows its own guest screen', await visible(H, '#w-guest-panel'));
} catch (e) {
  results.push('ERROR ' + (e.stack || e.message));
} finally {
  await browser.close(); await A.stop(); await B.stop();
}
console.log(results.join('\n'));
const fails = results.filter(r => !r.startsWith('PASS'));
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 1 : 0);
