// Admin panel in a real browser (server mode). Not part of `npm test`.
// Run: node test/e2e/admin.e2e.mjs   (SHOT=dir saves screenshots)
import { chromium } from 'playwright';
import { startServer, sleep } from '../helpers/server.mjs';

const srv = await startServer({ mode: 'server', env: { AUTH_ENABLED: 'true' } });
const base = `http://127.0.0.1:${srv.port}`;
const post = (p, body, token) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }).then(r => r.json());
const root = (await post('/api/auth/register', { username: 'root', password: 'rootpass1' })).token;
await post('/api/auth/register', { username: 'bob', password: 'bobpass12', displayName: '<img src=x onerror=alert(1)>' }, root);
await post('/api/auth/login', { username: 'bob', password: 'nope' });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const results = [];
const check = (n, ok, x = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`);
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.on('pageerror', e => results.push('PAGEERROR ' + e.message));
  page.on('dialog', d => { results.push('DIALOG ' + d.message()); d.dismiss(); });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.goto(base + '/admin');
  await page.evaluate(() => localStorage.setItem('codev-theme', 'dracula'));
  await page.reload();
  check('admin follows the editor theme', await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg0').trim().toLowerCase()) === '#282a36');
  await page.fill('#login-user', 'root'); await page.fill('#login-pass', 'rootpass1');
  await page.evaluate(() => doLogin());
  await page.waitForSelector('#admin-app', { state: 'visible', timeout: 8000 }).catch(async e => { throw new Error('login: ' + await page.evaluate(() => document.getElementById('login-error')?.textContent)); });
  await page.evaluate(() => showPage('users'));
  await page.waitForSelector('#users-tbody button[data-act="role"]');
  check('users listed, display name escaped', await page.evaluate(() => document.querySelectorAll('#users-tbody img').length === 0 && document.getElementById('users-tbody').textContent.includes('<img')));
  await sleep(11000); // a second metrics sample
  await page.evaluate(() => showPage('metrics'));
  await page.waitForSelector('.chart-card path');
  check('metric charts drawn', await page.evaluate(() => document.querySelectorAll('.chart-card path').length) === 6);
  const box = await (await page.$('.chart-card svg')).boundingBox();
  await page.mouse.move(box.x + box.width * 0.8, box.y + 40);
  check('chart hover tooltip', await page.evaluate(() => getComputedStyle(document.querySelector('.chart-tip')).display !== 'none'));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/admin-metrics.png' });
  await page.evaluate(() => showPage('audit'));
  await page.waitForFunction(() => document.querySelectorAll('#audit-tbody tr').length > 2);
  const txt = await page.evaluate(() => document.getElementById('audit-tbody').textContent);
  check('audit shows login.fail and user.create', /login\.fail/.test(txt) && /user\.create/.test(txt));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/admin-audit.png' });
  await page.evaluate(() => showPage('settings'));
  await page.waitForFunction(() => document.getElementById('cfg-maxusers').value !== '');
  check('admin panel is Turkish', await page.evaluate(() => document.documentElement.lang === 'tr' && /Genel bakış/.test(document.querySelector('.admin-nav').textContent) && /Ayarları kaydet/.test(document.body.textContent)));
  check('settings loaded', await page.evaluate(() => document.getElementById('cfg-selfreg').checked === false));
} catch (e) { results.push('ERROR ' + e.stack); }
finally {
  console.log(results.join('\n'));
  await browser.close(); await srv.stop();
  process.exitCode = results.some(r => /^(FAIL|ERROR|PAGEERROR|DIALOG)/.test(r)) ? 1 : 0;
}
