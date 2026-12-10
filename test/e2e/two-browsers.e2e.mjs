// Two real browsers (host + guest) edit the same file. Not part of `npm test`.
// Needs Playwright:  npm i -D playwright && npx playwright install chromium
// Run:               node test/e2e/two-browsers.e2e.mjs
// Offline/no CDN:    MONACO_DIR=<monaco-editor 0.44.0>/min/vs node test/e2e/two-browsers.e2e.mjs
// Own Chrome:        CHROME_PATH=/usr/bin/google-chrome node test/e2e/two-browsers.e2e.mjs
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
import { startServer, waitFor, sleep } from '../helpers/server.mjs';

const MON = process.env.MONACO_DIR ? path.resolve(process.env.MONACO_DIR) + '/' : null;
const srv = await startServer({ files: { 'a.js': 'const greeting = "hello";\nconsole.log(greeting);\n' }, env: { CODEV_SAVE_DEBOUNCE_MS: '2000' } });
const url = `http://127.0.0.1:${srv.port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const results = [];
const check = (name, ok, extra='') => { results.push(`${ok?'PASS':'FAIL'} ${name} ${extra}`); };
async function newPage(name, remote, invite) {
  const ctx = await browser.newContext({ extraHTTPHeaders: remote ? { 'X-Forwarded-For': '198.51.100.9' } : {} });
  const page = await ctx.newPage();
  page.on('pageerror', e => results.push(`PAGEERROR ${name}: ${e.message} @${results.length} ${(e.stack||'').split('\n').slice(0,6).join(' | ')}`));
  page.on('console', m => { if (m.type()==='error' || m.type()==='warning') results.push(`console ${name}: ${m.text().slice(0,200)}`); });
  if (MON) await page.route('https://cdnjs.cloudflare.com/**', route => {
    const u = new URL(route.request().url());
    let rel = u.pathname.split('/min/vs/')[1] || '';
    if (rel === 'loader.min.js') rel = 'loader.js';
    const f = path.join(MON, rel);
    if (fs.existsSync(f)) route.fulfill({ path: f, contentType: f.endsWith('.css') ? 'text/css' : 'application/javascript' });
    else route.abort();
  });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  if (invite) {
    await page.goto(url + '?invite=' + encodeURIComponent(invite));
    await page.waitForSelector('#w-invite-name', { state: 'visible', timeout: 10000 });
    await page.fill('#w-invite-name', name);
    await page.evaluate(() => joinWithInvite());
    await page.waitForFunction(() => typeof editor!=='undefined' && editor && typeof monaco!=='undefined' && typeof myId === 'string', null, { timeout: 20000 });
    return page;
  }
  await page.goto(url);
  await page.fill('#w-name', name);
  if (!remote) { await page.click('#btn-host'); await page.evaluate(() => startHost()); }
  else {
    // 3.2.2: on someone else's computer there is no "start a session", and the
    // address alone does not let you in; the host's invite link does.
    await page.waitForFunction(() => atHome === false && serverMode === 'client', null, { timeout: 10000 });
    check('guest: no "start a session" on the host\'s address', await page.evaluate(() => getComputedStyle(document.getElementById('btn-host')).display === 'none'));
    await page.evaluate(() => startHost());
    check('guest: startHost refused in the page', await page.evaluate(() => !document.getElementById('welcome-error').hidden && /başlatılamaz/.test(document.getElementById('welcome-error').textContent)));
    await page.click('#btn-join-room'); await page.evaluate(() => joinSession());
    await page.waitForFunction(() => /davet/.test(document.getElementById('welcome-error').textContent), null, { timeout: 10000 });
    check('guest: address alone is refused (invite needed)', await page.evaluate(() => document.getElementById('main-app').style.display !== 'flex'));
    const post = async (p, body, h = {}) => (await fetch(url + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) })).json();
    const ht = (await post('api/auth/login', { displayName: 'host' })).token;
    const inv = (await post('api/invites', { role: 'edit', maxUses: 1 }, { Authorization: 'Bearer ' + ht })).invite;
    await page.goto(url + '?invite=' + encodeURIComponent(inv.code));
    await page.waitForSelector('#w-invite-name', { state: 'visible', timeout: 10000 });
    await page.fill('#w-invite-name', name);
    await page.evaluate(() => joinWithInvite());
  }
  await page.waitForFunction(() => typeof editor!=='undefined' && editor && typeof monaco!=='undefined' && typeof myId === 'string', null, { timeout: 20000 });
  return page;
}
try {
  const A = await newPage('Ayse', false);
  const B = await newPage('Bora', true);
  check('host flag', await A.evaluate(()=>myIsHost) === true && await B.evaluate(()=>myIsHost) === false);
  for (const p of [A,B]) await p.evaluate(() => openFile('a.js'));
  const val = p => p.evaluate(() => editor.getModel()?.getValue());
  await waitFor(async () => (await val(A))?.includes('greeting') && (await val(B))?.includes('greeting'), { message: 'open' });
  check('open same content', (await val(A)) === (await val(B)) && (await val(A)).split('greeting').length === 3, JSON.stringify(await val(A)));

  // concurrent typing on the same line
  for (const p of [A,B]) await p.evaluate(() => { editor.focus(); editor.setPosition({lineNumber:1,column:7}); });
  await Promise.all([A.keyboard.type('AAAAAAAAAA', { delay: 15 }), B.keyboard.type('BBBBBBBBBB', { delay: 17 })]);
  await waitFor(async () => (await val(A)) === (await val(B)), { message: 'converge', timeout: 5000 }).catch(()=>{});
  const v1 = await val(A);
  check('same-line concurrent typing converges', v1 === await val(B) && (v1.match(/A/g)||[]).length===10 && (v1.match(/B/g)||[]).length===10, JSON.stringify(v1.split('\n')[0]));

  // select a word and type over it (old bug: deletion was not sent)
  await A.evaluate(() => { const m=editor.getModel(); const t=m.getValue(); const i=t.indexOf('hello'); const s=m.getPositionAt(i), e=m.getPositionAt(i+5); editor.setSelection(new monaco.Range(s.lineNumber,s.column,e.lineNumber,e.column)); editor.focus(); });
  await A.keyboard.type('merhaba');
  await waitFor(async () => (await val(B)).includes('merhaba'), { message: 'replace' });
  check('select-and-type replaces for everyone', !(await val(B)).includes('hello') && (await val(B)) === (await val(A)));

  // undo only undoes own edits
  await B.evaluate(() => { editor.focus(); const m=editor.getModel(); editor.setPosition(m.getPositionAt(m.getValueLength())); });
  await B.keyboard.type('// B was here');
  await sleep(600);
  await A.evaluate(() => { editor.focus(); editor.setPosition({lineNumber:2,column:1}); });
  await A.keyboard.type('// A line\n');
  await sleep(500);
  await A.keyboard.press('Control+z');
  await sleep(400);
  const afterUndo = await val(B);
  check('Ctrl+Z undoes only own edit', !afterUndo.includes('// A line') && afterUndo.includes('// B was here') && afterUndo===await val(A), JSON.stringify(afterUndo));

  // autosave must not roll back typing (old fs_changed echo bug): type for ~5 s
  await A.evaluate(() => { editor.focus(); const m=editor.getModel(); editor.setPosition(m.getPositionAt(m.getValueLength())); });
  const long = '\n' + 'x'.repeat(120);
  await A.keyboard.type(long, { delay: 40 });
  check('tab marked modified while typing', await A.evaluate(() => openTabs.get('a.js').modified) === true);
  await sleep(2600);
  const vA = await val(A);
  check('no characters lost across autosaves', vA.endsWith(long) && vA === await val(B));
  check('disk matches editor', fs.readFileSync(path.join(srv.workspace,'a.js'),'utf8') === vA);

  // remote cursor label visible in B for A
  const labels = await B.evaluate(() => document.querySelectorAll('.yRemoteSelectionHead').length);
  check('remote cursor rendered', labels > 0, `count=${labels}`);
  const css = await B.evaluate(() => document.getElementById('codev-yjs-cursors')?.textContent || '');
  check('cursor label has name', css.includes('Ayse'));

  // modified flag + save + discard
  check('modified mark cleared once written to disk', await A.evaluate(() => openTabs.get('a.js').modified) === false);
  await A.keyboard.press('Control+s');
  await waitFor(() => A.evaluate(() => openTabs.get('a.js').modified === false), { message: 'saved' });
  const savedText = await val(A);
  await B.evaluate(() => { editor.focus(); editor.setPosition({lineNumber:1,column:1}); });
  await B.keyboard.type('JUNK ');
  await waitFor(async () => (await val(A)).startsWith('JUNK'), { message: 'junk' });
  await B.evaluate(() => wsSend({ type:'discard', path:'a.js' }));
  await waitFor(async () => (await val(A)) === savedText && (await val(B)) === savedText, { message: 'discard', timeout: 5000 }).catch(()=>{});
  check('discard restores last save for both', (await val(A)) === savedText && (await val(B)) === savedText);

  // guest terminal denied
  await B.evaluate(() => wsSend({ type:'terminal_run', id:'x1', cmd:'echo hi' }));
  await sleep(300);

  // reconnect: kill B's socket, type offline, come back
  await B.evaluate(() => { ws.close(); });
  await sleep(300);
  await B.evaluate(() => { editor.focus(); editor.setPosition({lineNumber:1,column:1}); });
  await B.keyboard.type('OFFLINE ');
  await A.evaluate(() => { editor.focus(); const m=editor.getModel(); editor.setPosition(m.getPositionAt(m.getValueLength())); });
  await A.keyboard.type(' online');
  await waitFor(async () => (await val(A)).startsWith('OFFLINE ') && (await val(B)).endsWith(' online'), { message: 'reconnect merge', timeout: 12000 }).catch(()=>{});
  check('offline edits merge after reconnect', (await val(A)) === (await val(B)) && (await val(A)).startsWith('OFFLINE ') && (await val(A)).endsWith(' online'));

  // split editor shows same doc and stays in sync
  await A.evaluate(() => { toggleSplitEditor(true); openFile('a.js', 2); });
  await sleep(800);
  check('split pane bound to same model', await A.evaluate(() => editor2 && editor2.getModel() === editor.getModel()));

  // notes follow their line when the other user inserts lines above (Faz 2)
  await A.evaluate(() => { toggleSplitEditor(false); switchTab('a.js'); });
  await A.evaluate(() => wsSend({ type:'comment', path:'a.js', line:2, text:'not *iki*' }));
  await waitFor(() => B.evaluate(() => comments.length === 1), { message: 'note arrives' });
  await B.evaluate(() => { editor.focus(); editor.setPosition({lineNumber:1,column:1}); });
  await B.keyboard.type('// top1\n// top2\n');
  await sleep(500);
  check('note moves with text (both users)', await A.evaluate(() => commentLine(comments[0])) === 4 && await B.evaluate(() => commentLine(comments[0])) === 4,
    String(await A.evaluate(() => commentLine(comments[0]))));
  check('note glyph decoration present', await B.evaluate(() => document.querySelectorAll('.comment-glyph').length) >= 1);

  // tab width: drag the right edge
  const tab = await A.$('.tab[data-pane="1"] .tab-resize');
  const box = await tab.boundingBox();
  await A.mouse.move(box.x + 2, box.y + 5); await A.mouse.down(); await A.mouse.move(box.x + 160, box.y + 5, { steps: 5 }); await A.mouse.up();
  const w = await A.evaluate(() => document.querySelector('.tab[data-pane="1"]').getBoundingClientRect().width);
  check('tab width drag', w > 200, String(Math.round(w)));

  // git panel without git repo: init button, no errors
  await A.evaluate(() => switchSTab('git'));
  await waitFor(() => A.evaluate(() => /git init|Not a git repo/.test(document.getElementById('git-panel').textContent)), { message: 'git panel' });
  await A.evaluate(() => gitInit());
  await waitFor(() => A.evaluate(() => !!document.getElementById('commit-msg')), { message: 'git panel after init', timeout: 8000 }).catch(()=>{});
  check('git init from panel', await A.evaluate(() => !!document.getElementById('commit-msg')));

  // ── v2.1: collaboration UI ──
  // personal theme: A switches, B keeps its own
  await A.evaluate(() => CodevTheme.set('dracula'));
  const bgA = await A.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg0').trim());
  const bgB = await B.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg0').trim());
  check('theme applies locally only', bgA === '#282a36' && bgB !== bgA, `${bgA} / ${bgB}`);
  check('monaco uses theme colours', await A.evaluate(() => getComputedStyle(document.querySelector('.monaco-editor-background')).backgroundColor) === 'rgb(40, 42, 54)');
  // custom theme from the editor survives reload of the list
  await A.evaluate(() => { CodevTheme.openEditor('nord'); });
  await A.fill('#te-name', 'Benim temam');
  await A.evaluate(() => CodevTheme.closeEditor(true));
  check('custom theme saved', await A.evaluate(() => CodevTheme.all().some(t => t.name === 'Benim temam' && !t.builtin) && CodevTheme.current().name === 'Benim temam'));
  await A.evaluate(() => CodevTheme.set('dark'));

  // quick open (Ctrl+P) with fuzzy match
  await A.evaluate(() => closeTab('a.js'));
  await A.keyboard.press('Control+p');
  await A.waitForSelector('#quick-open-input', { state: 'visible' });
  await A.waitForSelector('.qo-item');
  await A.keyboard.type('aj');
  await A.keyboard.press('Enter');
  await waitFor(() => A.evaluate(() => activeTab === 'a.js'), { message: 'quick open', timeout: 5000 }).catch(()=>{});
  check('quick open opens file', await A.evaluate(() => activeTab === 'a.js'));

  // chat: file:line link, mention, code block, unread badge
  await B.evaluate(() => switchRTab('terminal'));
  await A.evaluate(() => wsSend({ type: 'chat', text: '@Bora bak a.js:2\n```js\nlet x = 1;\n```' }));
  await waitFor(() => B.evaluate(() => !!document.querySelector('#chat-msgs a.chat-file')), { message: 'chat link' }).catch(()=>{});
  check('chat file link + mention + code', await B.evaluate(() => !!document.querySelector('#chat-msgs a.chat-file[data-line="2"]') && !!document.querySelector('#chat-msgs .mention-me') && !!document.querySelector('#chat-msgs pre.chat-code')));
  check('unread chat badge', await B.evaluate(() => document.getElementById('chat-badge').style.display !== 'none'));
  await B.evaluate(() => { switchTab('a.js'); document.querySelector('#chat-msgs a.chat-file').click(); });
  await sleep(300);
  check('chat link moves cursor', await B.evaluate(() => editor.getPosition().lineNumber === 2));

  // note threads: reply, resolve, delete
  const nid = await A.evaluate(() => comments.find(c => !c.parentId).id);
  await B.evaluate(id => wsSend({ type: 'comment', path: 'a.js', parentId: id, text: 'yanıt' }), nid);
  await waitFor(() => A.evaluate(() => comments.some(c => c.parentId)), { message: 'reply' }).catch(()=>{});
  await A.evaluate(() => switchSTab('comments'));
  check('note reply shown in thread', await A.evaluate(() => document.querySelectorAll('.note .note-r').length === 1));
  await A.evaluate(id => resolveComment(id, true), nid);
  await waitFor(() => B.evaluate(() => comments.find(c => !c.parentId)?.resolved === true), { message: 'resolve' }).catch(()=>{});
  await sleep(300);
  check('note resolved for everyone, glyph removed', await B.evaluate(() => document.querySelectorAll('.comment-glyph').length === 0), await B.evaluate(() => document.querySelectorAll('.comment-glyph').length + ' ' + JSON.stringify(comments)));

  // view-only guests
  await A.evaluate(() => setGuestsCanEdit(false));
  await waitFor(() => B.evaluate(() => myCanEdit === false), { message: 'view only' }).catch(()=>{});
  check('guest becomes view-only (banner)', await B.evaluate(() => myCanEdit === false && document.getElementById('viewonly-banner').style.display !== 'none'));
  const before = await val(A);
  await B.evaluate(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: 1 }); });
  await B.keyboard.type('NOPE');
  await sleep(600);
  check('view-only typing does not change the file', (await val(A)) === before && !(await val(B)).includes('NOPE'));
  const bId = await B.evaluate(() => myId);
  await A.evaluate(id => wsSend({ type: 'set_permission', userId: id, canEdit: true }), bId);
  await waitFor(() => B.evaluate(() => myCanEdit === true), { message: 'grant' }).catch(()=>{});
  check('host grants edit to one person', await B.evaluate(() => myCanEdit === true) && await A.evaluate(id => remoteUsers.get(id)?.canEdit === true, bId));
  await A.evaluate(() => setGuestsCanEdit(true));

  // participant menu + summon (follow the host)
  await A.evaluate(() => document.querySelector('#users-bar .u-avatar:not(:first-child)').click());
  check('participant menu (host actions)', await A.evaluate(() => /Oturumdan çıkar/.test(document.getElementById('user-menu').textContent)));
  await A.evaluate(() => hideUserMenu());
  await A.evaluate(() => summonAll());
  await waitFor(() => B.evaluate(() => !!followingUser), { message: 'summon' }).catch(()=>{});
  check('summon: guest follows host', await B.evaluate(() => followingUser) === await A.evaluate(() => myId));
  await B.evaluate(() => stopFollowing(true));

  // invite dialog addresses
  await A.evaluate(() => openShare());
  await waitFor(() => A.evaluate(() => document.querySelectorAll('#share-urls .share-row').length > 0), { message: 'share' }).catch(()=>{});
  check('invite dialog lists addresses', await A.evaluate(() => document.querySelectorAll('#share-urls .share-row').length > 0));
  await A.evaluate(() => closeModal('share-modal'));

  // diff against last saved version (no git commit of a.js yet)
  await A.evaluate(() => toggleDiff());
  await waitFor(() => A.evaluate(() => showingDiff), { message: 'diff' }).catch(()=>{});
  check('diff view opens against saved version', await A.evaluate(() => showingDiff && !!diffEditor?.getModel()?.modified));
  await A.evaluate(() => closeDiff());

  // reconnect: chat history not duplicated
  const nChat = await B.evaluate(() => document.querySelectorAll('#chat-msgs .chat-msg').length);
  await B.evaluate(() => ws.close());
  await waitFor(() => B.evaluate(() => ws.readyState === 1), { message: 'reconnect', timeout: 8000 }).catch(()=>{});
  await sleep(500);
  check('reconnect does not duplicate chat', await B.evaluate(() => document.querySelectorAll('#chat-msgs .chat-msg').length) === nChat);

  // ── v3.1 arayüz: simgeler, başlarken, komut paleti, tur, paneller, hata ipuçları ──
  check('ui: all icons hydrated', await A.evaluate(() => document.querySelectorAll('i[data-icon]').length === 0 && document.querySelectorAll('#activity-bar svg.i').length >= 6));
  await A.evaluate(() => showStartPage());
  check('ui: start page for host (cards + checklist)', await A.evaluate(() => document.querySelectorAll('#start-page .start-card').length === 6 && /Davet et/.test(document.getElementById('start-page').textContent) && !!document.querySelector('.start-check .start-step')));
  await A.evaluate(() => hideForcedStartPage());
  check('ui: editor back after start page', await A.evaluate(() => document.getElementById('editor-container').style.display === 'block' && document.body.classList.contains('has-file')));
  await A.evaluate(() => openCommandPalette());
  await A.waitForSelector('.qo-item.qo-cmd');
  await A.keyboard.type('kenar çubu');
  await sleep(100);
  check('ui: palette finds command by name', await A.evaluate(() => /Kenar çubuğunu/.test(document.querySelector('.qo-item.sel')?.textContent || '')));
  await A.keyboard.press('Enter');
  await sleep(250);
  check('ui: palette command runs (sidebar hidden)', await A.evaluate(() => document.getElementById('sidebar').classList.contains('collapsed')));
  await A.evaluate(() => document.activeElement?.blur());
  await A.keyboard.press('Control+b'); await sleep(150);
  check('ui: Ctrl+B brings sidebar back', await A.evaluate(() => !document.getElementById('sidebar').classList.contains('collapsed')));
  await A.keyboard.press('Control+j'); await sleep(150);
  const rightHidden = await A.evaluate(() => document.getElementById('right-panel').classList.contains('collapsed'));
  await A.keyboard.press('Control+j'); await sleep(150);
  check('ui: Ctrl+J toggles right panel', rightHidden && await A.evaluate(() => !document.getElementById('right-panel').classList.contains('collapsed')));
  await A.evaluate(() => actClick('git')); await sleep(200);
  const gitOpen = await A.evaluate(() => document.getElementById('sp-git').classList.contains('active') && document.querySelector('.act-btn[data-tab="git"]').classList.contains('active'));
  await A.evaluate(() => actClick('git')); await sleep(150);
  check('ui: activity bar switches and collapses', gitOpen && await A.evaluate(() => document.getElementById('sidebar').classList.contains('collapsed')));
  await A.evaluate(() => switchSTab('explorer'));
  await A.evaluate(() => startTour()); await sleep(300);
  const t1 = await A.evaluate(() => document.querySelector('#tour .tour-step')?.textContent);
  await A.keyboard.press('ArrowRight'); await sleep(350);
  const t2 = await A.evaluate(() => document.querySelector('#tour .tour-step')?.textContent);
  await A.keyboard.press('Escape'); await sleep(150);
  check('ui: tour steps and closes', t1 === '1 / 7' && t2 === '2 / 7' && await A.evaluate(() => !document.getElementById('tour') && localStorage.getItem('codev-tour') === 'skipped'), `${t1} ${t2}`);
  await A.evaluate(() => notify('Kaydedilemedi: EACCES permission denied', 'error'));
  check('ui: error toast explains what to do', await A.evaluate(() => /yazma izni/.test(document.querySelector('#notifs .notif.error .notif-hint')?.textContent || '')));
  await A.evaluate(() => toggleFocusMode(true)); await sleep(100);
  const focusOn = await A.evaluate(() => getComputedStyle(document.getElementById('header')).display === 'none');
  await A.evaluate(() => document.activeElement?.blur()); await A.keyboard.press('Escape'); await sleep(100);
  check('ui: focus mode hides chrome, Esc exits', focusOn && await A.evaluate(() => !document.body.classList.contains('focus-mode')));
  check('ui: presence ribbon uses everyone\'s colours', await A.evaluate(() => document.getElementById('presence-ribbon').classList.contains('multi')));

  // ── v3: invite link (view-only), shared terminal, shared preview ──
  await A.evaluate(() => openShare());
  await A.evaluate(() => { document.getElementById('inv-role').value = 'view'; document.getElementById('inv-uses').value = '1'; });
  await A.evaluate(() => createInvite());
  await waitFor(() => A.evaluate(() => !!document.querySelector('#invite-new .invite-link')), { message: 'invite link' }).catch(()=>{});
  const link = await A.evaluate(() => document.querySelector('#invite-new .invite-link')?.textContent || '');
  check('invite link created', /\?invite=/.test(link), link.slice(-40));
  await waitFor(() => A.evaluate(() => document.querySelectorAll('#invite-list .invite-row, #invite-list .share-row').length > 0), { message: 'invite list' }).catch(()=>{});
  await A.evaluate(() => closeModal('share-modal'));
  const code = decodeURIComponent(link.split('?invite=')[1] || '');
  const C = await newPage('Cem', true, code);
  check('invite: joins without password, address cleaned', await C.evaluate(() => !location.search.includes('invite')));
  check('invite: view link is read-only', await C.evaluate(() => myCanEdit === false));
  const reuse = await (await fetch(url + 'api/auth/invite', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.10' }, body: JSON.stringify({ code, displayName: 'X' }) })).json();
  check('invite: single-use link refused the second time', reuse.ok === false, JSON.stringify(reuse));

  // shared terminal: guest watches host's command and its output
  await A.evaluate(() => { const i = document.getElementById('term-input'); i.value = 'echo codev-shared-$((40+2))'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await waitFor(() => C.evaluate(() => /codev-shared-42/.test(document.getElementById('term-output')?.textContent || '')), { message: 'shared term', timeout: 8000 }).catch(()=>{});
  check('shared terminal: guest sees host command + output', await C.evaluate(() => { const t = document.getElementById('term-output')?.textContent || ''; return t.includes('$ echo codev-shared') && t.includes('codev-shared-42'); }));

  // shared preview: host shares a local web server, guest sees it in the panel
  const http = await import('node:http');
  const dev = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<!doctype html><title>dev</title><h1 id="hi">Merhaba önizleme</h1>'); });
  await new Promise(r => dev.listen(0, '127.0.0.1', r));
  const devPort = dev.address().port;
  await A.evaluate(p => sharePreview(p), devPort);
  await waitFor(() => C.evaluate(p => previewList.some(x => x.port === p), devPort), { message: 'preview list' }).catch(()=>{});
  check('preview: shared port announced to guest', await C.evaluate(p => previewList.some(x => x.port === p) && /önizlemesini paylaştı/.test(document.getElementById('chat-msgs').textContent), devPort));
  await C.evaluate(() => switchRTab('preview'));
  await waitFor(async () => { const f = C.frames().find(f => /:\d+\/$/.test(f.url()) && !f.url().startsWith(url)); return f && await f.evaluate(() => document.getElementById('hi')?.textContent).catch(() => null); }, { message: 'preview frame', timeout: 8000 }).catch(()=>{});
  const fr = C.frames().find(f => f !== C.mainFrame() && !f.url().startsWith(url));
  const frText = fr ? await fr.evaluate(() => document.body?.innerText || '').catch(e => 'ERR ' + e.message) : '';
  check('preview: guest iframe shows host dev server', frText.includes('Merhaba önizleme'), (fr?.url() || '') + ' ' + frText.slice(0, 200) + ' ' + C.frames().map(f => f.url()).join(','));
  await A.evaluate(p => unsharePreview(p), devPort);
  await waitFor(() => C.evaluate(() => previewList.length === 0), { message: 'unshare' }).catch(()=>{});
  check('preview: unshare removes it for guest', await C.evaluate(() => previewList.length === 0 && document.getElementById('preview-frame').style.display === 'none'));
  dev.close();

  // revoking the invite removes the guest
  const invId = await A.evaluate(async () => (await (await apiFetch('/api/invites')).json()).invites.find(i => !i.revoked)?.id);
  A.once('dialog', d => d.accept());
  await A.evaluate(id => revokeInvite(id), invId);
  await waitFor(() => C.evaluate(() => ws.readyState === 3), { message: 'revoke', timeout: 8000 }).catch(()=>{});
  check('invite: revoking disconnects the guest', await C.evaluate(() => ws.readyState === 3));
  await C.context().close();

  // kick (B has a new connection id after the reconnect)
  const bId2 = await B.evaluate(() => myId);
  await A.evaluate(id => wsSend({ type: 'kick', userId: id }), bId2);
  await waitFor(() => B.evaluate(() => ws.readyState === 3), { message: 'kick' }).catch(()=>{});
  await sleep(300);
  check('host can remove a participant', await B.evaluate(() => ws.readyState === 3) && await A.evaluate(id => !remoteUsers.has(id), bId2), await B.evaluate(() => ws.readyState) + ' ' + await A.evaluate(() => JSON.stringify([...remoteUsers.keys()])) + ' ' + bId);

} catch (e) { results.push('ERROR ' + e.stack); }
finally {
  console.log(results.join('\n'));
  await browser.close(); await srv.stop();
  process.exitCode = results.some(r => /^(FAIL|ERROR|PAGEERROR)/.test(r)) ? 1 : 0;
}
