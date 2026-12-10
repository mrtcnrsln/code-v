// Smoke test of the packaged desktop app (run `npx electron-builder --linux dir` first).
// Linux: xvfb-run -a node test/e2e/electron.e2e.mjs   (ELECTRON_APP=path to the executable)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { waitFor, sleep, startServer, guestInviteToken } from '../helpers/server.mjs';
import { VirtualClient } from '../helpers/virtual-client.mjs';

const exe = process.env.ELECTRON_APP || path.resolve('dist/linux-unpacked/codev');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-home-'));
const docs = path.join(home, 'Documents'); fs.mkdirSync(docs, { recursive: true });
fs.writeFileSync(path.join(docs, 'note.txt'), 'desktop\n');
const proj = path.join(home, "it's a project"); fs.mkdirSync(proj);
fs.writeFileSync(path.join(proj, 'p.txt'), 'project file\n');
fs.writeFileSync(path.join(proj, 'bad.ts'), 'const n: string = 1;\n');
const results = [];
const check = (n, ok, x = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`);
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DOCUMENTS_DIR: docs };
const MON = process.env.MONACO_DIR;
const REMOTE = { 'X-Forwarded-For': '198.51.100.7' };
// 3.2.2: guests need an invite (the address alone is refused).
const guestTok = (port, name) => guestInviteToken(Number(port), name, REMOTE);
let app, other;
async function routeMonaco(win) {
  if (MON) await win.route('https://cdnjs.cloudflare.com/**', route => {
    let rel = new URL(route.request().url()).pathname.split('/min/vs/')[1] || '';
    if (rel === 'loader.min.js') rel = 'loader.js';
    const f = path.join(MON, rel);
    fs.existsSync(f) ? route.fulfill({ path: f, contentType: f.endsWith('.css') ? 'text/css' : 'application/javascript' }) : route.abort();
  });
  await win.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
}
// Find a menu item by label (application menu) and click it.
const clickMenu = (label) => app.evaluate(({ Menu }, l) => {
  const find = items => { for (const i of items) { if (i.label === l) return i; if (i.submenu) { const f = find(i.submenu.items); if (f) return f; } } return null; };
  const it = find(Menu.getApplicationMenu().items); if (!it) return 'missing';
  if (!it.visible || !it.enabled) return 'hidden';
  it.click(); return 'ok';
}, label);
const menuLabels = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find(i => i.label === 'Oturum').submenu.items.filter(i => i.visible).map(i => i.label));
const startHostIn = async (win) => {
  await win.waitForSelector('#w-name', { timeout: 30000 });
  await win.fill('#w-name', 'Desk');
  await win.click('#btn-host'); await win.evaluate(() => startHost());
  await win.waitForFunction(() => typeof editor !== 'undefined' && editor && typeof myId === 'string', null, { timeout: 30000 });
};
try {
  app = await electron.launch({ executablePath: exe, args: ['--no-sandbox'], env, timeout: 60000 });
  const win = await app.firstWindow();
  win.on('pageerror', e => results.push('PAGEERROR ' + e.message));
  if (MON) await win.route('https://cdnjs.cloudflare.com/**', route => {
    let rel = new URL(route.request().url()).pathname.split('/min/vs/')[1] || '';
    if (rel === 'loader.min.js') rel = 'loader.js';
    const f = path.join(MON, rel);
    fs.existsSync(f) ? route.fulfill({ path: f, contentType: f.endsWith('.css') ? 'text/css' : 'application/javascript' }) : route.abort();
  });
  await win.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  if (MON) await win.reload();
  await win.waitForSelector('#w-name', { timeout: 30000 });
  check('window loads the editor from the embedded server', /^http:\/\/localhost:\d+\/$/.test(win.url()), win.url());
  check('electron bridge present', await win.evaluate(() => !!window.codevElectron?.isElectron));
  const userData = await app.evaluate(({ app }) => app.getPath('userData'));
  check('data dir outside the app bundle', fs.existsSync(path.join(userData, 'data', 'jwt-secret')) || fs.existsSync(path.join(userData, 'data')), userData);
  // 3.2.2: before a session is started the app is not reachable from the network at all.
  const lan = Object.values(os.networkInterfaces()).flat().find(a => a && a.family === 'IPv4' && !a.internal)?.address;
  const reach = async () => { try { return (await fetch(`http://${lan}:${new URL(win.url()).port}/api/info`, { signal: AbortSignal.timeout(2000) })).status; } catch { return 0; } };
  if (lan) check('closed: not reachable from the network (127.0.0.1 only)', await reach() === 0);
  await win.fill('#w-name', 'Desk');
  await win.click('#btn-host'); await win.evaluate(() => startHost());
  await win.waitForFunction(() => typeof editor !== 'undefined' && editor && typeof myId === 'string', null, { timeout: 30000 });
  check('host in desktop mode', await win.evaluate(() => myIsHost) === true);
  if (lan) check('session started: reachable from the network', await reach() === 200);

  // ── Session: guests, close to tray, end, join someone else ──
  const port = new URL(win.url()).port;
  const g = new VirtualClient(Number(port), { name: 'Guest', headers: REMOTE, token: await guestTok(port, 'Guest') });
  await g.connect(); await g.waitMsg(m => m.type === 'welcome');
  await waitFor(async () => (await menuLabels()).some(l => /1 kişi bağlı/.test(l)), { message: 'menu guest count', timeout: 12000 }).catch(() => {});
  check('menu shows "1 kişi bağlı"', (await menuLabels()).some(l => /1 kişi bağlı/.test(l)), JSON.stringify(await menuLabels()));
  // Window close with a guest: the dialog's first button = keep running in the tray.
  await app.evaluate(({ dialog }) => { globalThis.__dlg = []; dialog.showMessageBox = async (_w, o) => { globalThis.__dlg.push((o || _w).message); return { response: 0, checkboxChecked: false }; }; });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await sleep(800);
  const st = await app.evaluate(({ BrowserWindow }) => ({ n: BrowserWindow.getAllWindows().length, vis: BrowserWindow.getAllWindows()[0]?.isVisible(), dlg: globalThis.__dlg }));
  check('close with a guest asks, then keeps running hidden', st.n === 1 && st.vis === false && /1 kişi bağlı/.test(st.dlg[0] || ''), JSON.stringify(st));
  check('guest still connected while in the tray', g.ws.readyState === 1);
  await app.evaluate(({ app }) => app.emit('second-instance'));   // starting CodeV again shows the window
  await sleep(300);
  check('second start shows the window again', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()));
  // Oturum › Oturumu sonlandır… (dialog answers "Oturumu sonlandır").
  const gClosed = new Promise(r => g.ws.once('close', (code, reason) => r({ code, reason: reason.toString() })));
  check('menu: Oturumu sonlandır clickable', await clickMenu('Oturumu sonlandır…') === 'ok');
  const gc = await gClosed;
  check('end from the menu: guest told (4003)', gc.code === 4003 && /sonlandırdı/.test(gc.reason), JSON.stringify(gc));
  await win.waitForFunction(() => document.getElementById('welcome-screen')?.style.display !== 'none' && /Oturum sonlandırıldı/.test(document.getElementById('welcome-note')?.textContent || ''), null, { timeout: 10000 }).then(() => check('end: window back on welcome', true), () => check('end: window back on welcome', false));
  // Join someone else's session in the same window.
  other = await startServer({ files: { 'remote.txt': 'r\n' } });
  await win.fill('#w-name', 'Desk'); await win.click('#btn-join-room');
  check('join form address empty on your own app', (await win.inputValue('#w-join-url')) === '');
  await win.fill('#w-join-url', `http://127.0.0.1:${other.port}/`);
  await win.evaluate(() => joinSession());
  await waitFor(() => win.url().includes(':' + other.port), { message: 'remote url', timeout: 15000 }).catch(() => {});
  check('join: remote session opens inside the app (not the browser)', win.url().startsWith(`http://127.0.0.1:${other.port}/`), win.url());
  await routeMonaco(win);
  await sleep(500);
  check('remote page: no access to your folders', await win.evaluate(() => window.codevElectron.openFolderDialog()) === null);
  check('menu: "Kendi oturumuma dön" while remote', (await menuLabels()).includes('Kendi oturumuma dön'), JSON.stringify(await menuLabels()));
  check('menu: own session shown closed', (await menuLabels()).some(l => /Başka birinin oturumundasınız/.test(l)));
  check('menu: back home', await clickMenu('Kendi oturumuma dön') === 'ok');
  await waitFor(() => /^http:\/\/localhost:\d+\/$/.test(win.url()), { message: 'home', timeout: 10000 }).catch(() => {});
  check('back on your own CodeV', win.url() === `http://localhost:${port}/`, win.url());
  await other.stop(); other = null;
  await startHostIn(win);
  // File > Open Folder runs openFolderPath(JSON-quoted path): a quote in the name must be safe
  await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`openFolderPath(${JSON.stringify(p)})`), proj);
  await waitFor(() => win.evaluate(() => myWorkspace), { message: 'workspace' });
  check('open folder with a quote in its name', await win.evaluate(() => myWorkspace) === proj, await win.evaluate(() => myWorkspace));
  await win.evaluate(() => openFile('p.txt'));
  await waitFor(async () => (await win.evaluate(() => editor.getModel()?.getValue())) === 'project file\n', { message: 'file opened', timeout: 15000 });
  check('file from opened folder loads', true);
  // Bundled TypeScript language server runs under Electron's own Node (no Node on the machine needed).
  await win.evaluate(() => openFile('bad.ts'));
  await win.waitForFunction(() => monaco.editor.getModelMarkers({ owner: 'lsp' }).length > 0, null, { timeout: 30000 })
    .then(() => check('bundled TS language server reports errors', true), () => check('bundled TS language server reports errors', false));
  await win.evaluate(() => openFile('p.txt'));
  await waitFor(() => win.evaluate(() => activeTab === 'p.txt'), { message: 'back to p.txt' });
  await win.evaluate(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: 1 }); });
  await win.keyboard.type('edited ');
  await sleep(300);
  const settingsFile = path.join(userData, 'settings.json');
  check('last folder remembered', fs.existsSync(settingsFile) && JSON.parse(fs.readFileSync(settingsFile, 'utf-8')).workspace === proj);
  const g2 = new VirtualClient(Number(new URL(win.url()).port), { name: 'Guest2', headers: REMOTE, token: await guestTok(new URL(win.url()).port, 'Guest2') });
  await g2.connect(); await g2.waitMsg(m => m.type === 'welcome');
  const g2Closed = new Promise(r => g2.ws.once('close', (code, reason) => r({ code, reason: reason.toString() })));
  await app.evaluate(({ app }) => app.quit());   // before autosave: quit must flush
  await waitFor(() => app.process().exitCode !== null, { timeout: 15000, message: 'app exit' }).catch(() => {});
  check('quit writes pending edits', fs.readFileSync(path.join(proj, 'p.txt'), 'utf-8') === 'edited project file\n', JSON.stringify(fs.readFileSync(path.join(proj, 'p.txt'), 'utf-8')));
  const q = await Promise.race([g2Closed, sleep(3000).then(() => ({}))]);
  check('quit: guests told "Host CodeV\'yi kapattı"', q.code === 4003 && /kapattı/.test(q.reason), JSON.stringify(q));
  // Next start: welcome screen (not straight into your old session), with "resume".
  app = await electron.launch({ executablePath: exe, args: ['--no-sandbox'], env, timeout: 60000 });
  const w2 = await app.firstWindow();
  await routeMonaco(w2);
  await w2.waitForSelector('#w-name', { timeout: 30000 });
  await w2.waitForSelector('#btn-resume', { state: 'visible', timeout: 10000 }).catch(() => {});
  check('restart: welcome shown with "Kaldığın yerden devam et"', await w2.evaluate(() => document.getElementById('main-app').style.display === 'none' && document.getElementById('btn-resume').offsetParent !== null));
  const port2 = new URL(w2.url()).port;
  const info = await (await fetch(`http://127.0.0.1:${port2}/api/info`, { headers: REMOTE })).json();
  check('restart: session closed until you start/resume', info.sessionOpen === false);
  await w2.click('#btn-resume');
  await w2.waitForFunction(() => typeof myId === 'string', null, { timeout: 30000 }).catch(() => {});
  check('resume opens the session for guests', (await (await fetch(`http://127.0.0.1:${port2}/api/info`, { headers: REMOTE })).json()).sessionOpen === true);
} catch (e) { results.push('ERROR ' + e.stack); }
finally {
  try { await app?.close(); } catch {}
  try { await other?.stop(); } catch {}
  console.log(results.join('\n'));
  process.exitCode = results.some(r => /^(FAIL|ERROR|PAGEERROR)/.test(r)) ? 1 : 0;
}
