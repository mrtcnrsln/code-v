// Language server + multi-root in a real browser. Not part of `npm test`.
// Run: MONACO_DIR=<monaco-editor 0.44.0>/min/vs node test/e2e/lsp.e2e.mjs
// Needs typescript-language-server (optional dependency, installed by npm i).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { chromium } from 'playwright';
import { startServer, waitFor } from '../helpers/server.mjs';

const MON = process.env.MONACO_DIR ? path.resolve(process.env.MONACO_DIR) + '/' : null;
const extra = fs.mkdtempSync(path.join(os.tmpdir(), 'codev-e2e-extra-'));
fs.writeFileSync(path.join(extra, 'readme.md'), '# extra\n');
const srv = await startServer({ files: {
  'src/util.ts': 'export function add(a: number, b: number) {\n  return a + b;\n}\n',
  'src/main.ts': "import { add } from './util';\nconst n: string = add(1, 2);\nconsole.log(n);\n",
  'tsconfig.json': '{"compilerOptions":{"strict":true}}',
} });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const results = [];
const check = (n, ok, x = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`);
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.on('pageerror', e => results.push('PAGEERROR ' + e.message));
  page.on('dialog', d => d.accept());
  if (MON) await page.route('https://cdnjs.cloudflare.com/**', route => {
    let rel = new URL(route.request().url()).pathname.split('/min/vs/')[1] || '';
    if (rel === 'loader.min.js') rel = 'loader.js';
    const f = path.join(MON, rel);
    if (fs.existsSync(f)) route.fulfill({ path: f, contentType: f.endsWith('.css') ? 'text/css' : 'application/javascript' }); else route.abort();
  });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.goto(`http://127.0.0.1:${srv.port}/`);
  await page.fill('#w-name', 'Host');
  await page.click('#btn-host'); await page.evaluate(() => startHost());
  await page.waitForFunction(() => typeof editor !== 'undefined' && editor && typeof myId === 'string', null, { timeout: 20000 });

  await page.evaluate(() => openFile('src/main.ts'));
  await page.waitForFunction(() => editor.getModel()?.getValue().includes('add(1, 2)'));
  await page.waitForFunction(() => monaco.editor.getModelMarkers({ owner: 'lsp' }).length > 0, null, { timeout: 30000 });
  const markers = await page.evaluate(() => monaco.editor.getModelMarkers({ owner: 'lsp' }).map(m => m.message));
  check('diagnostics from the language server', markers.some(m => /not assignable to type 'string'/.test(m)), JSON.stringify(markers));

  // completion through the bridge
  await page.evaluate(() => { const m = editor.getModel(); editor.focus(); editor.setPosition({ lineNumber: 3, column: m.getLineMaxColumn(3) }); });
  await page.keyboard.press('Enter'); await page.keyboard.type('console.');
  await page.waitForSelector('.suggest-widget .monaco-list-row', { timeout: 15000 });
  const sugg = await page.evaluate(() => [...document.querySelectorAll('.suggest-widget .monaco-list-row')].map(r => r.getAttribute('aria-label')).join('|'));
  check('completion list (console.)', /log/.test(sugg), sugg.slice(0, 120));
  await page.keyboard.press('Escape');

  // fixing the type removes the error (didChange reaches the server)
  await page.evaluate(() => { const m = editor.getModel(); const i = m.getValue().indexOf('string'); const s = m.getPositionAt(i), e = m.getPositionAt(i + 6);
    editor.executeEdits('t', [{ range: new monaco.Range(s.lineNumber, s.column, e.lineNumber, e.column), text: 'number' }]); });
  await waitFor(() => page.evaluate(() => !monaco.editor.getModelMarkers({ owner: 'lsp' }).some(m => /not assignable/.test(m.message))), { timeout: 15000, message: 'error cleared' })
    .then(() => check('edit clears the diagnostic', true), () => check('edit clears the diagnostic', false));

  // go to definition opens util.ts at the function
  await page.evaluate(() => { const m = editor.getModel(); const p = m.getPositionAt(m.getValue().indexOf('add(1') + 1); editor.setPosition(p); editor.focus(); });
  await page.keyboard.press('F12');
  await waitFor(() => page.evaluate(() => activeTab === 'src/util.ts' && editor.getPosition().lineNumber === 1), { timeout: 10000, message: 'definition' })
    .then(() => check('go to definition opens the other file', true), () => check('go to definition opens the other file', false));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/lsp.png' });

  // multi-root: add a folder, see it in the tree, open a file from it
  const ok = await page.evaluate(p => addFolderPath(p), extra);
  check('add folder to workspace', ok === true);
  await page.waitForSelector('.tree-item.mount', { timeout: 5000 });
  await page.click('.tree-item.mount');
  await page.waitForSelector('.tree-item[data-path="@' + path.basename(extra).replace(/[^A-Za-z0-9._-]/g, '-') + '/readme.md"]', { timeout: 5000 });
  check('mounted folder expands in the tree', true);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/mount.png' });
} catch (e) { results.push('ERROR ' + e.stack); }
finally {
  console.log(results.join('\n'));
  await browser.close(); await srv.stop();
  process.exitCode = results.some(r => /^(FAIL|ERROR|PAGEERROR)/.test(r)) ? 1 : 0;
}
