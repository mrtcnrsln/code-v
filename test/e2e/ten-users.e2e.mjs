// Ten real browsers (headless Chrome) in one session: 1 host + 9 guests
// (3 with the room password, 3 with an edit invite, 3 with a view-only invite).
// Not part of `npm test`.
// Run: MONACO_DIR=<monaco-editor 0.44.0>/min/vs node test/e2e/ten-users.e2e.mjs
// Own Chrome: CHROME_PATH=/usr/bin/google-chrome
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
import { startServer, waitFor, sleep } from '../helpers/server.mjs';

const MON = process.env.MONACO_DIR ? path.resolve(process.env.MONACO_DIR) + '/' : null;
const SHOTS = process.env.SHOTS_DIR || '';
const FILE = 'function topla(a, b) {\n  return a + b;\n}\n' + Array.from({ length: 12 }, (_, i) => `// satir ${i + 1}\n`).join('');
const srv = await startServer({ files: { 'shared.js': FILE, 'other.js': 'const other = 1;\n' }, env: { CODEV_WS_PER_MIN: '1000', CODEV_SAVE_DEBOUNCE_MS: '1000' } });
const url = `http://127.0.0.1:${srv.port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const results = [], metrics = {};
const check = (name, ok, extra = '') => { const r = `${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' ' + extra : ''}`; results.push(r); if (process.env.E2E_VERBOSE) console.log(r); };
const errors = [];

async function newPage(name, i) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: i ? { 'X-Forwarded-For': `198.51.100.${10 + i}` } : {} });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  if (MON) await page.route('https://cdnjs.cloudflare.com/**', route => {
    let rel = new URL(route.request().url()).pathname.split('/min/vs/')[1] || '';
    if (rel === 'loader.min.js') rel = 'loader.js';
    const f = path.join(MON, rel);
    if (fs.existsSync(f)) route.fulfill({ path: f, contentType: f.endsWith('.css') ? 'text/css' : 'application/javascript' });
    else route.abort();
  });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.addInitScript(() => localStorage.setItem('codev-tour', 'done'));
  page.uname = name; page.ctx = ctx;
  return page;
}
const inApp = p => p.waitForFunction(() => typeof myId === 'string' && typeof editor !== 'undefined' && editor && ws?.readyState === 1, null, { timeout: 30000 });
const val = p => p.evaluate(() => editor.getModel()?.getValue());
const vals = ps => Promise.all(ps.map(val));
const allSame = async ps => { const v = await vals(ps); return v.every(x => x === v[0]) ? v[0] : null; };
const shot = async (p, n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await sleep(300); await p.screenshot({ path: path.join(SHOTS, n + '.png') }); } };

try {
  // ── Host starts with a room password ──
  const host = await newPage('Host', 0);
  await host.goto(url);
  await host.fill('#w-name', 'Host');
  await host.click('#btn-host');
  await host.fill('#w-host-password', 'oda-parolasi-1');
  await host.evaluate(() => startHost());
  await inApp(host);
  const mk = role => host.evaluate(async r => (await (await apiFetch('/api/invites', { method: 'POST', body: JSON.stringify({ role: r, maxUses: 3, ttlHours: 1 }) })).json()).invite.code, role);
  const editCode = await mk('edit'), viewCode = await mk('view');
  // count join toasts on the host's screen
  await host.evaluate(() => { window.__joinToasts = 0; new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (/katıldı/.test(n.textContent || '')) window.__joinToasts++; }))).observe(document.getElementById('notifs'), { childList: true }); });

  // ── 9 guests join in parallel, the way people do it ──
  const plan = [['Ayse', 'pw'], ['Bora', 'pw'], ['Cem', 'pw'], ['Derya', 'edit'], ['Ece', 'edit'], ['Fikret', 'edit'], ['Gul', 'view'], ['Hakan', 'view'], ['Irmak', 'view']];
  const t0 = Date.now();
  const guests = await Promise.all(plan.map(async ([name, how], k) => {
    const p = await newPage(name, k + 1);
    p.how = how;
    if (how === 'pw') {
      await p.goto(url);
      await p.fill('#w-name', name);
      await p.click('#btn-join-room');
      await p.fill('#w-join-password', 'oda-parolasi-1');
      await p.evaluate(() => joinSession());
    } else {
      await p.goto(url + '?invite=' + encodeURIComponent(how === 'edit' ? editCode : viewCode));
      await p.waitForSelector('#w-invite-name', { state: 'visible', timeout: 15000 });
      await p.fill('#w-invite-name', name);
      await p.evaluate(() => joinWithInvite());
    }
    await inApp(p);
    return p;
  }));
  metrics.joinAllSeconds = (Date.now() - t0) / 1000;
  const all = [host, ...guests];
  const editors = [host, ...guests.filter(g => g.how !== 'view')];
  const viewers = guests.filter(g => g.how === 'view');
  check('9 guests joined (password, edit invite, view invite)', true, `${metrics.joinAllSeconds}s`);
  check('host flag only on host', (await Promise.all(all.map(p => p.evaluate(() => myIsHost)))).filter(Boolean).length === 1 && await host.evaluate(() => myIsHost));
  check('view-only guests are view-only, others can edit', (await Promise.all(guests.map(p => p.evaluate(() => myCanEdit)))).every((v, k) => v === (guests[k].how !== 'view')));
  await waitFor(async () => (await Promise.all(all.map(p => p.evaluate(() => remoteUsers.size)))).every(n => n === 9), { message: 'everyone sees 9 others', timeout: 10000 }).catch(() => {});
  check('everyone sees the other 9 in the people list', (await Promise.all(all.map(p => p.evaluate(() => remoteUsers.size)))).every(n => n === 9));
  // With 10 people: the people list shows at least 8 rows, joins come as one grouped toast.
  const rows = await host.evaluate(() => { const l = document.getElementById('users-list'); const r = l.getBoundingClientRect(); return [...l.children].filter(e => { const b = e.getBoundingClientRect(); return b.height && b.bottom <= r.bottom + 1; }).length; });
  check('people list shows most of the 10 without scrolling', rows >= 8, `rows=${rows}`);
  await sleep(1500);
  const toasts = await host.evaluate(() => window.__joinToasts);
  check('9 joins are grouped into a few toasts', toasts >= 1 && toasts < 9, `toasts=${toasts}`);
  check('view-only banner shown to viewers', (await Promise.all(viewers.map(p => p.evaluate(() => document.getElementById('viewonly-banner')?.style.display !== 'none')))).every(Boolean));
  await shot(host, '01-host-10-kisi');

  // ── Everybody opens the same file ──
  await Promise.all(all.map(p => p.evaluate(() => openFile('shared.js'))));
  await waitFor(async () => (await vals(all)).every(v => v === FILE), { message: 'open', timeout: 15000 });
  check('same text for all 10 after opening', true);

  // ── 7 editors type at the same time with the real keyboard ──
  // each on its own line, then all on the very same spot
  await Promise.all(editors.map(async (p, k) => {
    await p.evaluate(ln => { editor.focus(); const m = editor.getModel(); editor.setPosition({ lineNumber: ln, column: m.getLineMaxColumn(ln) }); }, 4 + k);
    await p.keyboard.type(` [${p.uname}]`, { delay: 25 });
  }));
  await Promise.all(editors.map(async p => {
    await p.evaluate(() => { editor.focus(); editor.setPosition({ lineNumber: 2, column: 3 }); });
    await p.keyboard.type(p.uname.slice(0, 2).toUpperCase().repeat(5), { delay: 20 });
  }));
  // viewers try to type too
  await Promise.all(viewers.map(async p => { await p.evaluate(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: 1 }); }); await p.keyboard.type('VIEWER', { delay: 10 }); }));
  let same = null;
  await waitFor(async () => (same = await allSame(all)) !== null, { message: 'converge', timeout: 15000 }).catch(() => {});
  check('10 browsers converge after concurrent typing', same !== null);
  const text = same || (await val(host));
  check('every editor\'s own line is there once', editors.every(p => text.split(`[${p.uname}]`).length === 2));
  // Typing at the very same spot interleaves letters (as in any CRDT editor);
  // what matters is that every keystroke is there.
  const l2 = text.split('\n')[1];
  const inserted = l2.slice(2, l2.indexOf('return')).split('').sort().join('');
  const expected = editors.map(p => p.uname.slice(0, 2).toUpperCase().repeat(5)).join('').split('').sort().join('');
  check('same-spot typing: all 70 keystrokes kept', inserted === expected, JSON.stringify(l2));
  check('viewers\' typing reached nobody', !text.includes('VIEWER'));
  await waitFor(() => fs.readFileSync(path.join(srv.workspace, 'shared.js'), 'utf8') === text, { timeout: 8000, message: 'disk' }).catch(() => {});
  check('autosave: disk equals the shared text', fs.readFileSync(path.join(srv.workspace, 'shared.js'), 'utf8') === text);
  await shot(guests[0], '02-misafir-yazim');

  // ── Remote cursors and names ──
  await sleep(500);
  const heads = await host.evaluate(() => document.querySelectorAll('.yRemoteSelectionHead').length);
  check('host sees the other people\'s cursors', heads >= 6, `cursors=${heads}`);
  const css = await host.evaluate(() => document.getElementById('codev-yjs-cursors')?.textContent || '');
  check('cursor labels carry names', ['Ayse', 'Derya', 'Fikret'].every(n => css.includes(n)));

  // ── Ctrl+Z only undoes your own edit ──
  const A = guests[0], B = guests[3];
  await B.evaluate(() => { editor.focus(); const m = editor.getModel(); editor.setPosition(m.getPositionAt(m.getValueLength())); });
  await B.keyboard.type('// derya-kalir');
  await sleep(600);
  await A.evaluate(() => { editor.focus(); editor.setPosition({ lineNumber: 3, column: 1 }); });
  await A.keyboard.type('// ayse-geri-alinir\n');
  await sleep(600);
  await A.keyboard.press('Control+z');
  await waitFor(async () => !(await val(host)).includes('ayse-geri-alinir'), { timeout: 5000, message: 'undo' }).catch(() => {});
  check('Ctrl+Z undoes only own edit (seen by all 10)', (await vals(all)).every(v => !v.includes('ayse-geri-alinir') && v.includes('derya-kalir')));

  // ── Latency: host types a marker, time until each guest has it ──
  const lat = [];
  for (let n = 0; n < 5; n++) {
    await host.evaluate(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: 1 }); });
    const t = Date.now();
    await host.keyboard.type(`#${n}`);
    await Promise.all(guests.map(async g => { await g.waitForFunction(m => editor.getModel().getValue().includes(m), `#${n}`, { timeout: 10000, polling: 5 }); lat.push(Date.now() - t); }));
  }
  lat.sort((a, b) => a - b);
  metrics.browserLatencyMs = { p50: lat[Math.floor(lat.length / 2)], max: lat.at(-1), samples: lat.length };
  check('keystroke reaches all 9 guests quickly', lat.at(-1) < 1000, JSON.stringify(metrics.browserLatencyMs));

  // ── Chat from all 10 (and HTML is shown as text) ──
  await Promise.all(all.map(p => p.evaluate(n => wsSend({ type: 'chat', text: `merhaba ${n} <img src=x onerror="window.__xss=1">` }), p.uname)));
  await waitFor(async () => (await Promise.all(all.map(p => p.evaluate(() => document.querySelectorAll('#chat-msgs .chat-msg-text').length)))).every(n => n >= 10), { timeout: 10000, message: 'chat' }).catch(() => {});
  check('chat: every page shows all 10 messages', (await Promise.all(all.map(p => p.evaluate(() => [...document.querySelectorAll('#chat-msgs .chat-msg-text')].filter(e => e.textContent.startsWith('merhaba')).length)))).every(n => n === 10));
  check('chat: HTML is not executed', (await Promise.all(all.map(p => p.evaluate(() => !window.__xss && !document.querySelector('#chat-msgs img'))))).every(Boolean));

  // ── Notes from viewers and editors ──
  await guests[6].evaluate(() => wsSend({ type: 'comment', path: 'shared.js', line: 2, text: 'izleyiciden not <b>x</b>' }));
  await guests[1].evaluate(() => wsSend({ type: 'comment', path: 'shared.js', line: 5, text: 'Bora notu' }));
  await waitFor(async () => (await Promise.all(all.map(p => p.evaluate(() => comments.length)))).every(n => n === 2), { timeout: 8000, message: 'notes' }).catch(() => {});
  check('notes reach all 10', (await Promise.all(all.map(p => p.evaluate(() => comments.length)))).every(n => n === 2));
  check('note glyphs drawn', (await Promise.all(all.map(p => p.evaluate(() => document.querySelectorAll('.comment-glyph').length)))).every(n => n >= 1));

  // ── Summon: everyone follows the host to another file ──
  await host.evaluate(() => summonAll());
  await waitFor(async () => (await Promise.all(guests.map(p => p.evaluate(() => followingUser)))).every(Boolean), { timeout: 8000, message: 'summon' }).catch(() => {});
  const hostId = await host.evaluate(() => myId);
  check('summon: all 9 follow the host', (await Promise.all(guests.map(p => p.evaluate(() => followingUser)))).every(f => f === hostId));
  await host.evaluate(() => openFile('other.js'));
  await waitFor(async () => (await Promise.all(guests.map(p => p.evaluate(() => activeTab)))).every(t => t === 'other.js'), { timeout: 10000, message: 'follow file' }).catch(() => {});
  check('followers switch file with the host', (await Promise.all(guests.map(p => p.evaluate(() => activeTab)))).every(t => t === 'other.js'));
  await Promise.all(guests.map(p => p.evaluate(() => stopFollowing(true))));
  await shot(guests[5], '03-takip');
  await Promise.all(all.map(p => p.evaluate(() => switchTab('shared.js'))));

  // ── Host takes rights from a typing guest: no ghost text in the browser ──
  const C = guests[2];
  await C.evaluate(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: 1 }); });
  const cId = await C.evaluate(() => myId);
  const typing = C.keyboard.type('x'.repeat(60), { delay: 15 });
  await sleep(300);
  await host.evaluate(id => wsSend({ type: 'set_permission', userId: id, canEdit: false }), cId);
  await typing;
  await sleep(1200);
  check('rights taken while typing: guest sees the same text as the host', (await val(C)) === (await val(host)));
  await host.evaluate(id => wsSend({ type: 'set_permission', userId: id, canEdit: null }), cId);

  // ── Three guests lose the connection, keep typing, come back ──
  const off = guests.slice(3, 6);
  await Promise.all(off.map(p => p.evaluate(() => { const s = ws; s.close(); })));
  await Promise.all(off.map(async p => { await p.evaluate(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: 1 }); }); await p.keyboard.type(`OFF-${p.uname} `); }));
  await host.evaluate(() => { editor.focus(); const m = editor.getModel(); editor.setPosition(m.getPositionAt(m.getValueLength())); });
  await host.keyboard.type('\n// host-online');
  same = null;
  await waitFor(async () => (same = await allSame(all)) !== null && off.every(p => same.includes(`OFF-${p.uname} `)), { message: 'offline merge', timeout: 20000 }).catch(() => {});
  check('offline typing of 3 guests merges for all 10', same !== null && off.every(p => same.split(`OFF-${p.uname} `).length === 2) && same.includes('// host-online'));

  // ── Kick: the guest is told, and cannot come back by reloading ──
  const K = guests[1];
  const kId = await K.evaluate(() => myId);
  await host.evaluate(id => wsSend({ type: 'kick', userId: id }), kId);
  await K.waitForFunction(() => /Oturumdan çıkarıldınız/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {});
  check('kicked guest sees the message', await K.evaluate(() => /Oturumdan çıkarıldınız/.test(document.body.innerText)));
  await shot(K, '04-cikarildi');
  await K.reload();
  await sleep(2500);
  check('kicked guest cannot get back in with the old key', !(await K.evaluate(() => typeof ws !== 'undefined' && ws?.readyState === 1 && typeof myId === 'string')));
  await waitFor(async () => (await host.evaluate(() => remoteUsers.size)) === 8, { timeout: 5000, message: 'host sees 8' }).catch(() => {});
  check('host sees 8 guests after the kick', (await host.evaluate(() => remoteUsers.size)) === 8);

  // ── Memory in the browsers and on the server ──
  const heaps = await Promise.all(all.map(p => p.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null)));
  metrics.browserHeapMB = { min: Math.min(...heaps), max: Math.max(...heaps) };
  const st = fs.readFileSync(`/proc/${srv.child.pid}/stat`, 'utf8').split(') ')[1].split(' ');
  metrics.serverRssMB = Math.round(Number(st[21]) * 4096 / 1048576);

  // ── Host ends the session: everybody is told ──
  await host.evaluate(() => { codevEndSession(); });   // do not wait: it waits for the confirm box
  await host.waitForSelector('.modal-bg [data-r="1"]', { timeout: 5000 });
  await host.evaluate(() => document.querySelector('.modal-bg [data-r="1"]').click());
  const rest = guests.filter(g => g !== K);
  await Promise.all(rest.map(p => p.waitForFunction(() => /Oturum sona erdi/.test(document.body.innerText), null, { timeout: 10000 }).catch(() => {})));
  check('session end: all 8 remaining guests see "Oturum sona erdi"', (await Promise.all(rest.map(p => p.evaluate(() => /Oturum sona erdi/.test(document.body.innerText))))).every(Boolean));
  await shot(rest[0], '05-oturum-bitti');
  await host.waitForFunction(() => document.getElementById('welcome-screen')?.style.display !== 'none', null, { timeout: 10000 }).catch(() => {});
  check('host is back on the welcome screen', await host.evaluate(() => document.getElementById('welcome-screen')?.style.display !== 'none'));
  const finalDisk = fs.readFileSync(path.join(srv.workspace, 'shared.js'), 'utf8');
  check('edits are on disk after the end', finalDisk.includes('// host-online') && off.every(p => finalDisk.includes(`OFF-${p.uname}`)));
} catch (e) {
  results.push('FAIL exception ' + (e.stack || e.message));
} finally {
  check('no page errors in 10 browsers', errors.length === 0, errors.slice(0, 5).join(' | '));
  console.log(results.join('\n'));
  console.log('METRICS ' + JSON.stringify(metrics));
  await browser.close();
  await srv.stop();
  process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
}
