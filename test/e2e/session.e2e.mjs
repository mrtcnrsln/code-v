// Session start / resume / end / leave / join-other in real browsers. Not part of `npm test`.
// Run: MONACO_DIR=<monaco-editor 0.44.0>/min/vs node test/e2e/session.e2e.mjs
// SHOTS_DIR=<folder> also saves screenshots of the new screens.
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
import { startServer, waitFor, sleep } from '../helpers/server.mjs';

const MON = process.env.MONACO_DIR ? path.resolve(process.env.MONACO_DIR) + '/' : null;
const SHOTS = process.env.SHOTS_DIR || '';
// Like the desktop app: the session starts closed.
const srv = await startServer({ files: { 'a.js': 'const x = 1;\n' }, env: { CODEV_START_CLOSED: '1' } });
const url = `http://127.0.0.1:${srv.port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const REMOTE = { 'X-Forwarded-For': '198.51.100.9' };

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
const inApp = p => p.waitForFunction(() => typeof myId === 'string' && document.getElementById('main-app')?.style.display !== 'none', null, { timeout: 20000 });
const onWelcome = p => p.waitForFunction(() => document.getElementById('welcome-screen')?.style.display !== 'none' && document.getElementById('step-name'), null, { timeout: 10000 });
const visible = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); return !!e && e.offsetParent !== null; }, sel);
const shot = async (p, n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await sleep(250); await p.screenshot({ path: path.join(SHOTS, n + '.png') }); } };
// Host creates an invite link (what the "Davet et" dialog does).
async function inviteLink() {
  const ht = (await (await fetch(url + 'api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'host' }) })).json()).token;
  const inv = (await (await fetch(url + 'api/invites', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ht }, body: JSON.stringify({ role: 'edit' }) })).json()).invite;
  return url + '?invite=' + inv.code;
}
const okConfirm = p => p.evaluate(() => document.querySelector('.modal-bg [data-r="1"]')?.click());

try {
  const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guestCtx = await browser.newContext({ extraHTTPHeaders: REMOTE, viewport: { width: 1280, height: 800 } });

  // Guest first: the host has not started yet.
  const B = await setup(await guestCtx.newPage(), 'Bora');
  await B.goto(url);
  await onWelcome(B);
  await B.waitForSelector('#welcome-note', { state: 'visible', timeout: 5000 }).catch(() => {});
  check('closed: guest is told the host has not started', /henüz başlatmadı/.test(await B.evaluate(() => document.getElementById('welcome-note')?.textContent || '')));
  await shot(B, 'oturum-1-kapali-misafir');

  // Host starts a session.
  const A = await setup(await hostCtx.newPage(), 'Ayse');
  await A.goto(url);
  await A.fill('#w-name', 'Ayse');
  await A.click('#btn-host');
  await A.evaluate(() => startHost());
  await inApp(A);
  check('host: session open after start', (await (await fetch(url + 'api/session')).json()).open === true);

  // Guest joins (empty field on a remote page = this server).
  await B.reload(); await onWelcome(B);
  await B.fill('#w-name', 'Bora');
  await B.click('#btn-join-room');
  check('guest: join field prefilled with the host address', (await B.inputValue('#w-join-url')).startsWith('http://127.0.0.1'));
  check('guest: no "start a session" on someone else\'s computer', !(await visible(B, '#btn-host')));
  await B.evaluate(() => joinSession());
  await B.waitForFunction(() => /davet/.test(document.getElementById('welcome-error').textContent), null, { timeout: 5000 }).catch(() => {});
  check('guest: the address alone is refused, an invite is needed', /davet bağlantısıyla/.test(await B.evaluate(() => document.getElementById('welcome-error').textContent)));
  check('guest: address is fixed to this host (read-only)', await B.evaluate(() => document.getElementById('w-join-url').readOnly));
  await B.click('#w-join-other');
  await B.fill('#w-join-url', await inviteLink());
  await B.evaluate(() => joinSession());
  await inApp(B);
  check('guest: joins with the pasted invite link', true);

  // Reload in the same tab goes straight back in; a fresh start offers "resume".
  await A.reload(); await inApp(A);
  check('reload (same window): straight back into the session', true);
  const A2 = await setup(await hostCtx.newPage(), 'Ayse2');
  await A2.goto(url); await onWelcome(A2);
  await A2.waitForSelector('#btn-resume', { state: 'visible', timeout: 5000 }).catch(() => {});
  check('new window: welcome shown, not the old session', await visible(A2, '#btn-resume') && await A2.evaluate(() => document.getElementById('main-app').style.display === 'none'));
  check('resume card names it as your own session', /Kendi oturumunuzu/.test(await A2.evaluate(() => document.getElementById('w-resume-d').textContent)));
  await shot(A2, 'oturum-2-kaldigin-yerden-devam');
  await A2.click('#btn-resume'); await inApp(A2);
  check('resume: back in', true);
  await A2.close();

  // Palette + session menu.
  const cmds = await A.evaluate(() => codevCommands().map(c => c.id));
  const gcmds = await B.evaluate(() => codevCommands().map(c => c.id));
  check('palette: host has end, guest has leave', cmds.includes('session-end') && !cmds.includes('session-leave') && gcmds.includes('session-leave') && !gcmds.includes('session-end') && cmds.includes('session-join'));
  await A.click('#session-btn');
  check('session menu: shows guest count and end', /1 kişi bağlı/.test(await A.evaluate(() => document.getElementById('session-menu').textContent)) && /Oturumu sonlandır/.test(await A.evaluate(() => document.getElementById('session-menu').textContent)));
  await shot(A, 'oturum-3-oturum-menusu');
  await A.evaluate(() => document.getElementById('session-menu').style.display = 'none');

  // Host ends the session.
  await A.evaluate(() => { endSession(); });
  await A.waitForSelector('.modal-bg [data-r="1"]');
  check('end: confirmation lists what happens', /1 kişi bağlı/.test(await A.evaluate(() => document.querySelector('.modal-bg:last-of-type').textContent)));
  await shot(A, 'oturum-4-sonlandir-onay');
  await okConfirm(A);
  await A.waitForURL(u => !u.search, { timeout: 10000 }).catch(() => {});
  await onWelcome(A);
  await A.waitForFunction(() => /Oturum sonlandırıldı/.test(document.getElementById('welcome-note')?.textContent || ''), null, { timeout: 10000 }).catch(() => {});
  check('end: host back on welcome with a note', /1 kişi/.test(await A.evaluate(() => document.getElementById('welcome-note').textContent)));
  check('end: host gets no resume card (session ended)', !(await visible(A, '#btn-resume')));
  await shot(A, 'oturum-5-sonlandirildi');
  await B.waitForFunction(() => [...document.querySelectorAll('.modal-title')].some(t => t.textContent === 'Oturum sona erdi'), null, { timeout: 10000 }).catch(() => {});
  check('end: guest sees "Oturum sona erdi"', await B.evaluate(() => [...document.querySelectorAll('.modal-title')].some(t => t.textContent === 'Oturum sona erdi')));
  await shot(B, 'oturum-6-misafir-sona-erdi');
  check('end: session closed on the server', (await (await fetch(url + 'api/session')).json()).open === false);

  // Host wants to join someone else: ?join=1 opens the form, own address refused.
  await A.goto(url + '?join=1'); await onWelcome(A);
  await A.waitForFunction(() => document.getElementById('step-join')?.style.display !== 'none', null, { timeout: 5000 }).catch(() => {});
  check('join: ?join=1 opens the join form with an empty address', await visible(A, '#w-join-url') && (await A.inputValue('#w-join-url')) === '');
  await shot(A, 'oturum-7-katil');
  await A.evaluate(() => joinSession());
  check('join: empty address asks for the link', /yapıştırın/.test(await A.evaluate(() => document.getElementById('welcome-error').textContent)));
  await A.fill('#w-join-url', url);
  await A.evaluate(() => joinSession());
  check('join: own address refused with a hint', /sizin bilgisayarınız/.test(await A.evaluate(() => document.getElementById('welcome-error').textContent)));

  // Pasting someone else's invite link navigates there.
  const other = await startServer({ files: { 'b.js': 'b\n' } });
  try {
    const ht = (await (await fetch(`http://127.0.0.1:${other.port}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'Deniz' }) })).json()).token;
    const inv = (await (await fetch(`http://127.0.0.1:${other.port}/api/invites`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ht }, body: JSON.stringify({ role: 'edit' }) })).json()).invite;
    const link = `http://localhost:${other.port}/?invite=${inv.code}`;
    await A.fill('#w-join-url', link);
    await A.evaluate(() => joinSession());
    await A.waitForURL(u => u.port === String(other.port), { timeout: 10000 }).catch(() => {});
    await A.waitForSelector('#w-invite-name', { state: 'visible', timeout: 10000 }).catch(() => {});
    check('join: pasted invite link opens the other session', A.url().includes(`:${other.port}/`) && await visible(A, '#w-invite-name'), A.url());
  } finally { await other.stop(); }

  // Guest leaves on their own: back to welcome with a resume card.
  await A.goto(url); await onWelcome(A);
  await A.click('#btn-host'); await A.evaluate(() => startHost()); await inApp(A);
  const C = await setup(await guestCtx.newPage(), 'Cem');
  await C.goto(url); await onWelcome(C);
  await C.fill('#w-name', 'Cem'); await C.click('#btn-join-room'); await C.click('#w-join-other'); await C.fill('#w-join-url', await inviteLink()); await C.evaluate(() => joinSession()); await inApp(C);
  await C.evaluate(() => { leaveSession(); });
  await C.waitForSelector('.modal-bg [data-r="1"]'); await okConfirm(C);
  await onWelcome(C);
  await C.waitForSelector('#btn-resume', { state: 'visible', timeout: 5000 }).catch(() => {});
  check('leave: guest back on welcome with "resume"', await visible(C, '#btn-resume'));
  await C.click('#btn-resume'); await inApp(C);
  check('leave: resume works', true);
} catch (e) { results.push('ERROR ' + (e.stack || e.message)); }
finally {
  console.log(results.join('\n'));
  await browser.close(); await srv.stop();
  process.exitCode = results.some(r => /^(FAIL|ERROR|PAGEERROR)/.test(r)) ? 1 : 0;
}
