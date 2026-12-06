// Windows browser + CRLF / mixed / BOM files: the page must stay responsive and
// the files must not be rewritten just by opening them. Not part of `npm test`.
// Run: MONACO_DIR=<monaco-editor 0.44.0>/min/vs node test/e2e/windows-eol.e2e.mjs
// (Monaco reads the platform from the user agent: a Windows UA gives CRLF models.)
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
import { startServer, sleep } from '../helpers/server.mjs';

const MON = process.env.MONACO_DIR ? path.resolve(process.env.MONACO_DIR) + '/' : null;
const FILES = { 'win.md': '# Baslik\r\n\r\nmetin\r\n', 'mixed.md': 'a\r\nb\nc\r\nd\n', 'cr.md': 'a\rb\rc\n', 'bom.md': '﻿# a\r\nb\r\n', 'unix.js': 'let x = 1;\n' };
const srv = await startServer({ files: FILES });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const results = [];
const check = (n, ok, x = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`);
let bigFrames = 0;
try {
  const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  const page = await ctx.newPage();
  page.on('pageerror', e => results.push('PAGEERROR ' + e.message));
  page.on('websocket', ws => ws.on('framesent', f => { if ((f.payload?.length || 0) > 100000) bigFrames++; }));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  if (MON) await page.route('https://cdnjs.cloudflare.com/**', route => {
    let rel = new URL(route.request().url()).pathname.split('/min/vs/')[1] || '';
    if (rel === 'loader.min.js') rel = 'loader.js';
    const f = path.join(MON, rel);
    if (fs.existsSync(f)) route.fulfill({ path: f, contentType: f.endsWith('.css') ? 'text/css' : 'application/javascript' }); else route.abort();
  });
  await page.goto(`http://127.0.0.1:${srv.port}/`);
  await page.fill('#w-name', 'Win'); await page.click('#btn-host'); await page.evaluate(() => startHost());
  await page.waitForFunction(() => typeof editor !== 'undefined' && editor && typeof myId === 'string', null, { timeout: 30000 });
  for (const f of Object.keys(FILES)) {
    await page.evaluate(f => openFile(f), f);
    await page.waitForFunction(f => activeTab === f && docIds.get(f) && CodevYjs.isSynced(docIds.get(f)), f, { timeout: 10000 });
    await sleep(800);
    const alive = await Promise.race([page.evaluate(() => editor.getModel().getValue()), sleep(5000).then(() => null)]);
    const want = FILES[f].replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    check(`${f}: page responsive, editor shows the text with LF`, alive === want, JSON.stringify(alive));
  }
  check('status bar shows the file line ending', await page.evaluate(() => { openFile('win.md'); return new Promise(r => setTimeout(() => r(document.getElementById('stat-eol').textContent), 300)); }) === 'CRLF');
  check('no oversized frames sent', bigFrames === 0, String(bigFrames));
  await sleep(700);
  for (const f of Object.keys(FILES)) check(`${f}: opening does not rewrite the file`, fs.readFileSync(path.join(srv.workspace, f), 'utf-8') === FILES[f]);
  await page.evaluate(() => { openFile('win.md'); });
  await sleep(300);
  await page.evaluate(() => { editor.setPosition({ lineNumber: 3, column: 1 }); editor.trigger('k', 'type', { text: 'yeni ' }); });
  await sleep(900);
  check('typing keeps CRLF on disk', fs.readFileSync(path.join(srv.workspace, 'win.md'), 'utf-8') === '# Baslik\r\n\r\nyeni metin\r\n', JSON.stringify(fs.readFileSync(path.join(srv.workspace, 'win.md'), 'utf-8')));
} catch (e) {
  results.push('ERROR ' + (e.stack || e.message));
} finally {
  console.log(results.join('\n'));
  await browser.close().catch(() => {});
  await srv.stop();
  process.exit(results.some(r => /^(FAIL|ERROR|PAGEERROR)/.test(r)) ? 1 : 0);
}
