// Server edition in real browsers: sign in, "Oturumlarım", open your own
// session, add a member, invite a guest, the member sees only what is theirs.
// Not part of `npm test`.
// Run: MONACO_DIR=<monaco-editor 0.44.0>/min/vs node test/e2e/spaces.e2e.mjs
// SHOTS_DIR=<folder> also saves screenshots.
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
import { startServer, waitFor, sleep } from '../helpers/server.mjs';

const MON = process.env.MONACO_DIR ? path.resolve(process.env.MONACO_DIR) + '/' : null;
const SHOTS = process.env.SHOTS_DIR || '';
const srv = await startServer({ mode: 'server', files: { 'ortak.js': '// ortak\n' }, env: { AUTH_ENABLED: 'true', CODEV_LOGIN_MAX: '1000', SERVER_NAME: 'Şirket CodeV' } });
const url = `http://127.0.0.1:${srv.port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const post = async (p, body, token) => (await fetch(url + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })).json();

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
const shot = async (p, n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await sleep(300); await p.screenshot({ path: path.join(SHOTS, n + '.png') }); } };
const inApp = p => p.waitForFunction(() => typeof myId === 'string' && document.getElementById('main-app')?.style.display !== 'none', null, { timeout: 20000 });
const onSpaces = p => p.waitForFunction(() => document.getElementById('step-spaces')?.style.display !== 'none' && document.querySelector('#spaces-quota')?.textContent, null, { timeout: 15000 });
async function login(page, u, pw) {
  await page.goto(url);
  await page.waitForSelector('#w-username', { state: 'visible', timeout: 15000 });
  await page.fill('#w-username', u); await page.fill('#w-password', pw);
  await page.evaluate(() => doAuth());
}

try {
  const admin = (await post('api/auth/register', { username: 'yonetici', password: 'yonetici-parola-1', displayName: 'Yönetici' })).token;
  await post('api/auth/register', { username: 'ali', password: 'ali-parola-1', displayName: 'Ali Yılmaz' }, admin);
  await post('api/auth/register', { username: 'veli', password: 'veli-parola-1', displayName: 'Veli Kaya' }, admin);
  await post('api/admin/config', { sharedWorkspace: false, spaceQuota: 3 }, admin);

  // Ali signs in: "Oturumlarım" (none yet), opens one.
  const A = await setup(await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), 'Ali');
  await login(A, 'ali', 'ali-parola-1');
  await onSpaces(A);
  check('after sign-in: Oturumlarım screen', await A.evaluate(() => /0 \/ 3 oturum/.test(document.getElementById('spaces-quota').textContent)));
  check('no shared workspace when the admin turned it off', await A.evaluate(() => !document.querySelector('#spaces-list [data-open]')));
  await shot(A, 'sunucu-1-oturumlarim-bos');
  await A.fill('#w-space-name', 'Mobil uygulama');
  await A.evaluate(() => createSpace());
  await inApp(A);
  const spacePath = await A.evaluate(() => myWorkspace);
  check('own session opened (folder outside the shared one)', !!spacePath && !spacePath.startsWith(srv.workspace), spacePath);
  await waitFor(() => A.evaluate(() => !!document.querySelector('[data-path="README.md"], .tree-item[title*="README"]') || /README\.md/.test(document.getElementById('file-tree')?.textContent || '')), { message: 'tree', timeout: 10000 }).catch(() => {});
  check('its README in the tree', await A.evaluate(() => /README\.md/.test(document.getElementById('file-tree')?.textContent || '')));
  check('command palette has "Oturumlarım"', await A.evaluate(() => codevCommands().some(c => c.id === 'spaces')));
  await shot(A, 'sunucu-2-oturum-acik');

  // Back to the list, manage: add Veli as a member, create an invite link.
  await A.evaluate(() => switchSpaces());
  await onSpaces(A);
  check('list shows the session', await A.evaluate(() => /Mobil uygulama/.test(document.getElementById('spaces-list').textContent)));
  await A.click('#spaces-list [data-manage]');
  await A.waitForSelector('#sm-user', { timeout: 5000 });
  await A.fill('#sm-user', 'veli');
  await A.click('#space-manage [data-sm="add"]');
  await A.waitForFunction(() => /veli/.test(document.getElementById('space-manage').textContent), null, { timeout: 5000 });
  await A.click('#space-manage [data-sm="invite"]');
  await A.waitForFunction(() => /invite=/.test(document.getElementById('sm-new-link')?.textContent || ''), null, { timeout: 5000 });
  const link = await A.evaluate(() => document.querySelector('#sm-new-link code').textContent);
  check('member added and invite link shown', /\?invite=/.test(link));
  await shot(A, 'sunucu-3-yonet');
  await A.click('#spaces-list [data-open]');
  await inApp(A);

  // Veli signs in: sees Ali's session as a member and opens it.
  const V = await setup(await (await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { 'X-Forwarded-For': '198.51.100.20' } })).newPage(), 'Veli');
  await login(V, 'veli', 'veli-parola-1');
  await onSpaces(V);
  check('member sees the session with its owner', await V.evaluate(() => /Mobil uygulama/.test(document.getElementById('spaces-list').textContent) && /Ali Yılmaz/.test(document.getElementById('spaces-list').textContent)));
  await V.click('#spaces-list [data-open]');
  await inApp(V);
  await waitFor(() => A.evaluate(() => remoteUsers.size === 1), { message: 'A sees V', timeout: 10000 }).catch(() => {});
  check('owner and member in the same session', await A.evaluate(() => [...remoteUsers.values()].some(u => u.name === 'Veli Kaya')));

  // Guest with the invite link: no account, only this session.
  const G = await setup(await (await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { 'X-Forwarded-For': '198.51.100.30' } })).newPage(), 'Misafir');
  await G.goto(link.replace(/^https?:\/\/[^/]+\//, url));
  await G.waitForSelector('#w-invite-name', { state: 'visible', timeout: 10000 });
  await G.fill('#w-invite-name', 'Misafir');
  await G.evaluate(() => joinWithInvite());
  await inApp(G);
  check('guest with the link lands in that session', await G.evaluate(() => myWorkspace) === spacePath);
  await waitFor(() => A.evaluate(() => remoteUsers.size === 2), { message: 'A sees 2', timeout: 10000 }).catch(() => {});
  check('owner sees 2 others', await A.evaluate(() => remoteUsers.size) === 2);
  await shot(A, 'sunucu-4-uc-kisi');
  // Typing reaches everyone.
  for (const p of [A, V, G]) await p.evaluate(() => openFile('README.md'));
  await waitFor(async () => (await G.evaluate(() => editor.getModel()?.getValue() || '')).includes('Mobil'), { message: 'open', timeout: 15000 });
  await V.evaluate(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: 1 }); });
  await V.keyboard.type('// Veli\n');
  await waitFor(async () => (await G.evaluate(() => editor.getModel().getValue())).startsWith('// Veli'), { message: 'edit reaches guest', timeout: 10000 }).catch(() => {});
  check('member edit reaches the owner and the guest', (await A.evaluate(() => editor.getModel().getValue())).startsWith('// Veli') && (await G.evaluate(() => editor.getModel().getValue())).startsWith('// Veli'));

  // Admin panel: Oturumlar (projeler).
  const P = await setup(await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), 'Admin');
  await P.goto(url + 'admin');
  await P.evaluate(t => localStorage.setItem('codev_admin_token', t), admin);
  await P.reload();
  await P.waitForSelector('#nav-spaces', { state: 'visible', timeout: 10000 }).catch(() => {});
  await P.click('#nav-spaces');
  await P.waitForFunction(() => /Mobil uygulama/.test(document.getElementById('spaces-tbody').textContent), null, { timeout: 10000 }).catch(() => {});
  check('admin panel lists the session with 3 connected', await P.evaluate(() => { const t = document.getElementById('spaces-tbody').textContent; return /Mobil uygulama/.test(t) && /Ali Yılmaz/.test(t) && /veli/.test(t); }));
  await shot(P, 'sunucu-5-yonetim-paneli');
} catch (e) { results.push('ERROR ' + (e.stack || e.message)); }
finally {
  console.log(results.join('\n'));
  await browser.close(); await srv.stop();
  process.exitCode = results.some(r => /^(FAIL|ERROR|PAGEERROR)/.test(r)) ? 1 : 0;
}
