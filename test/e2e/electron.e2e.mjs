// Smoke test of the packaged desktop app (run `npx electron-builder --linux dir` first).
// Linux: xvfb-run -a node test/e2e/electron.e2e.mjs   (ELECTRON_APP=path to the executable)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { waitFor, sleep } from '../helpers/server.mjs';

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
let app;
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
  await win.fill('#w-name', 'Desk');
  await win.click('#btn-host'); await win.evaluate(() => startHost());
  await win.waitForFunction(() => typeof editor !== 'undefined' && editor && typeof myId === 'string', null, { timeout: 30000 });
  check('host in desktop mode', await win.evaluate(() => myIsHost) === true);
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
  await app.evaluate(({ app }) => app.quit());   // before autosave: quit must flush
  await waitFor(() => app.process().exitCode !== null, { timeout: 15000, message: 'app exit' }).catch(() => {});
  check('quit writes pending edits', fs.readFileSync(path.join(proj, 'p.txt'), 'utf-8') === 'edited project file\n', JSON.stringify(fs.readFileSync(path.join(proj, 'p.txt'), 'utf-8')));
} catch (e) { results.push('ERROR ' + e.stack); }
finally {
  try { await app?.close(); } catch {}
  console.log(results.join('\n'));
  process.exitCode = results.some(r => /^(FAIL|ERROR|PAGEERROR)/.test(r)) ? 1 : 0;
}
