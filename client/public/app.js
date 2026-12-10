'use strict';
// CodeV v3 — app.js (istemci)
// Birlikte kod yazma: dosyalar Yjs ile paylaşılır (client/src/collab), bu dosya
// arayüzü, oturumu, sohbeti, notları, git'i ve ayarları yönetir.

// Monaco'nun TypeScript işçisi, kapanmakta olan bir model için gelen isteği
// bazen yakalanmamış hata olarak bırakır; zararsızdır, konsolu kirletmesin.
window.addEventListener('error', e => { if (/Could not find source file/.test(String(e.message || ''))) e.preventDefault(); }, true);
window.addEventListener('unhandledrejection', e => { if (/Could not find source file/.test(String(e.reason?.message || e.reason || ''))) e.preventDefault(); });

// ── Global durum ──────────────────────────────
let ws, editor, editor2, diffEditor;
let myId, myName, myColor, myIsHost = false;
let myCanEdit = true, guestsCanEdit = true;
let authToken  = localStorage.getItem('codev_token') || '';
let myWorkspace = '';
const remoteUsers   = new Map();   // id -> {id,name,color,activeFile,isHost,canEdit}
const openTabs      = new Map();   // path -> {modified, lang, docId}
const openTabs2     = new Map();
let   activeTab     = null;
let   activeTab2    = null;
let   splitEnabled  = false;
let   showingDiff   = false;
let   ctxTarget     = null;
let   termHistory   = [], termHistIdx = -1;
let   followingUser = null;
let   collabReady = false;
const docIds = new Map();       // dosya yolu -> paylaşılan belge id
const followSubs = new Map();   // belge id -> abonelikten çık
const comments      = [];       // notlar (yanıtlar dahil)
const searchOpts    = { case: false, word: false, regex: false };
let   gitSearchQuery = '';
const registeredSnippetLangs = new Set();
const versionsCache = new Map(); // dosya -> sürüm listesi
const expandedDirs  = new Set(JSON.parse(localStorage.getItem('codev-expanded') || '[]'));
const pendingModified = new Set(); // diske henüz yazılmamış yerel değişiklik olan dosyalar
let chatUnread = 0;

// ── Kişisel tercihler (yalnızca bu tarayıcıda) ──
const PREF_DEFAULTS = {
  fontSize: 13, fontFamily: "'JetBrains Mono', monospace", tabSize: 2, wordWrap: 'off',
  formatOnSave: false, minimap: true, ligatures: true, whitespace: false,
  density: 'normal', reduceMotion: false,
};
const prefs = (() => {
  let p = {};
  try { p = JSON.parse(localStorage.getItem('codev-prefs') || '{}') || {}; } catch {}
  const oldFs = parseInt(localStorage.getItem('codev-fontsize'));   // eski sürümden
  if (oldFs && !p.fontSize) p.fontSize = oldFs;
  return { ...PREF_DEFAULTS, ...p };
})();
function savePrefs() { localStorage.setItem('codev-prefs', JSON.stringify(prefs)); }
function editorOptions() {
  return {
    fontSize: prefs.fontSize, fontFamily: prefs.fontFamily, fontLigatures: !!prefs.ligatures,
    lineHeight: Math.round(prefs.fontSize * 1.6), tabSize: prefs.tabSize, wordWrap: prefs.wordWrap,
    renderWhitespace: prefs.whitespace ? 'all' : 'selection',
  };
}
function applyPrefs() {
  const o = editorOptions();
  editor?.updateOptions({ ...o, minimap: { enabled: !!prefs.minimap } });
  editor2?.updateOptions(o);
  diffEditor?.updateOptions({ fontSize: o.fontSize, fontFamily: o.fontFamily });
  if (typeof monaco !== 'undefined') monaco.editor.getModels().forEach(m => { try { m.updateOptions({ tabSize: prefs.tabSize }); } catch {} });
  document.body.classList.toggle('density-compact', prefs.density === 'compact');
  document.body.classList.toggle('density-comfy', prefs.density === 'comfy');
  document.body.classList.toggle('reduce-motion', !!prefs.reduceMotion);
  syncPrefControls();
}
function syncPrefControls() {
  const set = (id, prop, v) => { const el = document.getElementById(id); if (el) el[prop] = v; };
  set('fs-range', 'value', prefs.fontSize); set('fs-label', 'textContent', prefs.fontSize + 'px');
  set('ff-sel', 'value', prefs.fontFamily); set('ts-sel', 'value', String(prefs.tabSize));
  set('ww-sel', 'value', prefs.wordWrap); set('fos-chk', 'checked', !!prefs.formatOnSave);
  set('mm-chk', 'checked', !!prefs.minimap); set('lig-chk', 'checked', !!prefs.ligatures);
  set('ws-chk', 'checked', !!prefs.whitespace); set('density-sel', 'value', prefs.density);
  set('reduce-motion-chk', 'checked', !!prefs.reduceMotion); set('split-chk', 'checked', splitEnabled);
}
function setPref(k, v) { prefs[k] = v; savePrefs(); applyPrefs(); }
function setFontSize(v)     { setPref('fontSize', Math.min(24, Math.max(10, parseInt(v) || 13))); }
function setFontFamily(v)   { setPref('fontFamily', v); }
function setTabSize(v)      { setPref('tabSize', parseInt(v) || 2); }
function setWordWrap(v)     { setPref('wordWrap', v === 'on' ? 'on' : 'off'); }
function setFormatOnSave(v) { setPref('formatOnSave', !!v); }
function setMinimap(v)      { setPref('minimap', !!v); }

// ── Karşılama ─────────────────────────────────
let serverMode = 'client';
// Bu sayfa bu bilgisayardaki CodeV mi (host), yoksa başka birinin adresi mi?
const isLocalPage = () => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(location.hostname);
let atHome = false;   // initWelcome doldurur: sunucu bu isteği host'tan (bu bilgisayardan) sayıyor mu
async function initWelcome() {
  applyPrefs();
  let info = { authEnabled: false, hasRoomPassword: false, serverName: 'CodeV', mode: 'client' };
  try { const r = await fetch('/api/info'); info = await r.json(); } catch {}
  serverMode = info.mode || 'client';
  welcomeInfo = info;
  // Sunucuya göre bu sayfa host'un kendi bilgisayarından mı açıldı?
  try { const d = await (await fetch('/api/session')).json(); atHome = !!d.isHost && serverMode === 'client'; } catch { atHome = false; }
  // ?join=1: "Oturuma katıl" (menüden / başka oturuma geçerken). ?ended=N: oturum az önce sonlandırıldı.
  const qs = new URLSearchParams(location.search);
  const wantJoin = qs.get('join') === '1', endedN = qs.get('ended');
  if (wantJoin || endedN !== null) history.replaceState(null, '', location.pathname);
  const sub = document.getElementById('welcome-subtitle');
  if (sub && info.serverName && info.serverName !== 'CodeV') sub.textContent = info.serverName;
  const saved = localStorage.getItem('codev-name');
  if (saved && document.getElementById('w-name')) document.getElementById('w-name').value = saved;
  try {
    const r = await fetch('/api/files/workspaces', { headers: { 'X-Workspace': '' } });
    const d = await r.json();
    const el = document.getElementById('w-workspace');
    if (el && d.current) el.value = d.current;
  } catch {}

  // Davet bağlantısıyla gelindiyse (…/?invite=KOD): adı sor, parolasız katıl.
  const inviteCode = new URLSearchParams(location.search).get('invite');
  if (inviteCode) {
    pendingInvite = inviteCode;
    showStep('step-invite');
    const ni = document.getElementById('w-invite-name');
    if (ni) { ni.value = saved || ''; setTimeout(() => ni.focus(), 30); }
    document.addEventListener('keydown', e => { if (e.key === 'Enter' && document.getElementById('step-invite')?.style.display !== 'none' && document.getElementById('welcome-screen')?.style.display !== 'none') joinWithInvite(); });
    return;
  }

  // Kayıtlı oturum anahtarı hâlâ geçerliyse: aynı pencerede yenilemede (F5) doğrudan gir;
  // uygulamayı / sekmeyi yeniden açınca karşılama ekranı "Kaldığın yerden devam et"
  // seçeneğiyle gelir, böylece başka bir oturuma katılmak da hep mümkün.
  // Sunucu modunda (hesaplar) her zamanki gibi doğrudan girilir.
  let resumable = null;
  if (authToken) {
    let d = {};
    try { d = await (await fetch('/api/auth/verify', { headers: { 'Authorization': 'Bearer ' + authToken } })).json(); } catch {}
    if (d.ok) {
      myName = d.user.displayName || d.user.username;
      // Sunucu sürümü (hesaplar): önce "Oturumlarım"; aynı pencerede yenilemede seçilen oturuma doğrudan dön.
      if (serverMode === 'server' && info.authEnabled && !d.user.space && !wantJoin) {
        const last = sessionStorage.getItem('codev-space');
        if (last && sessionStorage.getItem('codev-in-session') === '1' && !qs.get('spaces')) { myWorkspace = last; await resumeSession(); return; }
        if (qs.get('spaces')) history.replaceState(null, '', location.pathname);
        await showSpaces(); return;
      }
      if (!wantJoin && (serverMode === 'server' || sessionStorage.getItem('codev-in-session') === '1')) { await resumeSession(); return; }
      resumable = d.user;
    } else if (d.code !== 'session_closed') { authToken = ''; localStorage.removeItem('codev_token'); }
  }
  if (resumable) {
    const b = document.getElementById('btn-resume'), t = document.getElementById('w-resume-d');
    const host = atHome;
    if (t) t.textContent = host ? `Kendi oturumunuzu yeniden açın (${myName}). Davet bağlantılarınız çalışmaya devam eder.` : `${info.serverName || 'CodeV'} oturumuna ${myName} olarak geri dönün`;
    if (b) { b.style.display = ''; b.onclick = () => resumeSession(); }
  }
  // Başka birinin bilgisayarı ve oturum kapalı: neden giremeyeceğini söyle.
  if (serverMode === 'client' && info.sessionOpen === false && !atHome) {
    showWelcomeNote('Host oturumu henüz başlatmadı ya da sonlandırdı. Host başlattığında bu sayfayı yenileyin.', 'warn');
  }
  // Başka birinin bilgisayarı (istemci modu): burada yeni oturum başlatılamaz;
  // yalnızca host'un davet bağlantısıyla ya da oda parolasıyla katılınır.
  const guestOnly = serverMode === 'client' && !atHome;
  if (guestOnly) {
    const bh = document.getElementById('btn-host'); if (bh) bh.style.display = 'none';
    // Tek seçenek kalır: "Bir oturuma katıl" tam genişlikte; altında düzenli bir bilgi paneli.
    document.querySelector('#step-name .welcome-choices')?.classList.add('single');
    const hint = document.getElementById('w-first-hint'); if (hint) hint.style.display = 'none';
    const gp = document.getElementById('w-guest-panel');
    if (gp) {
      gp.style.display = '';
      const pwLi = document.getElementById('w-guest-pw-li'); if (pwLi && !info.hasRoomPassword) pwLi.style.display = 'none';
      if (typeof hydrateIcons === 'function') hydrateIcons(gp);
    }
    if (info.sessionOpen !== false && !info.hasRoomPassword && !resumable)
      showWelcomeNote('Bu oturuma yalnızca davet bağlantısıyla katılabilirsiniz. Host\'tan bir davet bağlantısı isteyin.', 'info');
  }
  if (endedN !== null) showWelcomeNote(`Oturum sonlandırıldı${+endedN ? `; ${+endedN} kişi bilgilendirilip çıkarıldı` : ''}. Yeni bir oturum başlatabilir ya da başka birine katılabilirsiniz.`, 'ok');

  if (info.authEnabled) { showStep('step-auth'); return; }
  if (info.hasRoomPassword) {
    const pf = document.getElementById('w-join-pw-field');
    if (pf) pf.style.display = '';
  }

  const needName = () => {
    const name = document.getElementById('w-name').value.trim();
    if (!name) { showWelcomeError('Adınızı yazın'); document.getElementById('w-name').focus(); return false; }
    myName = name; localStorage.setItem('codev-name', name); return true;
  };
  document.getElementById('btn-host')?.addEventListener('click', () => { if (needName()) showStep('step-host'); });
  const openJoin = () => {
    const u = document.getElementById('w-join-url');
    // Kendi bilgisayarınızdayken adres boş gelir (kendinize katılmanın anlamı yok).
    const local = atHome;
    if (u) u.value = local ? '' : location.origin;
    // Başka birinin sayfasında adres sabittir: oda parolası yalnızca bu sayfayı veren
    // host'a gider. Başka bir adres için o adresin kendi sayfası açılır (aşağıda).
    setJoinUrlLocked(!local && serverMode === 'client');
    if (info.hasRoomPassword && !local) { const pf = document.getElementById('w-join-pw-field'); if (pf) pf.style.display = ''; }
    showStep('step-join');
    setTimeout(() => document.getElementById(info.hasRoomPassword && !local ? 'w-join-password' : 'w-join-url')?.focus(), 30);
  };
  document.getElementById('btn-join-room')?.addEventListener('click', () => { if (needName()) openJoin(); });
  document.getElementById('w-join-other')?.addEventListener('click', joinOtherAddress);
  document.getElementById('w-join-url')?.addEventListener('input', () => { hideWelcomeError(); syncJoinPwField(); });
  for (const id of ['w-join-password', 'w-name', 'w-invite-name', 'w-username', 'w-password'])
    document.getElementById(id)?.addEventListener('input', hideWelcomeError);
  if (wantJoin) {
    const n = document.getElementById('w-name');
    if (n?.value.trim()) { myName = n.value.trim(); openJoin(); }
    else showWelcomeNote('Önce adınızı yazın, sonra "Bir oturuma katıl"ı seçin.', 'info');
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const scr = document.getElementById('welcome-screen');
    if (!scr || scr.style.display === 'none') return;
    const step = [...document.querySelectorAll('.welcome-step')].find(s => s.style.display !== 'none');
    if (!step) return;
    if (step.id === 'step-name') document.getElementById(info.hasRoomPassword || guestOnly ? 'btn-join-room' : 'btn-host')?.click();
    else if (step.id === 'step-host') startHost();
    else if (step.id === 'step-join') joinSession();
    else if (step.id === 'step-auth') doAuth();
  });
}
let pendingInvite = null;
async function joinWithInvite(nameArg) {
  if (joinBusy) return;
  joinBusy = true;
  try { return await joinWithInviteInner(nameArg); } finally { joinBusy = false; }
}
async function joinWithInviteInner(nameArg) {
  const name = (typeof nameArg === 'string' ? nameArg : document.getElementById('w-invite-name')?.value || '').trim();
  if (!name) { showWelcomeError('Adınızı yazın'); return; }
  myName = name; localStorage.setItem('codev-name', name);
  showWelcomeLoading();
  try {
    const r = await fetch('/api/auth/invite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: pendingInvite, displayName: name }) });
    const d = await r.json();
    if (!d.ok) { showWelcomeError(d.error || 'Davet bağlantısı kullanılamadı'); return; }
    if (d.pending) { const t = await waitForApproval(d); if (!t) return; d.token = t; }
    authToken = d.token; localStorage.setItem('codev_token', authToken);
    if (d.space) sessionStorage.setItem('codev-guest-space', '1');   // sunucu sürümü: yalnızca bu oturum
    history.replaceState(null, '', location.pathname);   // kod adres çubuğunda kalmasın
    pendingInvite = null;
    hideWelcome();
  } catch { showWelcomeError('Bağlantı kurulamadı'); }
}
// Kaldığın yerden devam: host kendi oturumunu yeniden açar (misafirler girebilir).
async function resumeSession() {
  showWelcomeLoading();
  if (atHome) await openOwnSession();
  hideWelcome();
}
async function openOwnSession() {
  try { await fetch('/api/session/start', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken } }); } catch {}
}
function showWelcomeNote(msg, kind = 'info') {
  const el = document.getElementById('welcome-note'); if (!el) return;
  el.textContent = msg; el.dataset.kind = kind; el.style.display = '';
}
function showStep(id) { document.querySelectorAll('.welcome-step').forEach(s => s.style.display = 'none'); const el = document.getElementById(id); if (el) el.style.display = ''; hideWelcomeError(); }
function backToName() { showStep('step-name'); }
async function startHost() {
  // Yeni oturum yalnızca CodeV'nin çalıştığı bilgisayarda başlatılır (sunucu da reddeder).
  if (serverMode === 'client' && !atHome) { showStep('step-name'); showWelcomeError('Burada yeni oturum başlatılamaz: bu adres başka birinin bilgisayarı. Davet bağlantısıyla katılın.'); return; }
  const pw = document.getElementById('w-host-password')?.value;
  const wsPath = document.getElementById('w-workspace')?.value.trim();
  showWelcomeLoading();
  await issueToken();
  if (pw) { try { await fetch('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken }, body: JSON.stringify({ roomPassword: pw }) }); } catch {} }
  await openOwnSession();
  if (wsPath) myWorkspace = wsPath;
  hideWelcome();
}
// Misafir sayfasında "Oturum adresi" kilitli: bu sayfa yalnızca kendi sunucusuyla konuşur.
function setJoinUrlLocked(locked) {
  const u = document.getElementById('w-join-url'); if (!u) return;
  u.readOnly = !!locked; u.classList.toggle('locked', !!locked);
  const help = document.getElementById('w-join-url-help'), lk = document.getElementById('w-join-url-locked');
  if (help) help.style.display = locked ? 'none' : '';
  if (lk) lk.style.display = locked ? '' : 'none';
}
function joinOtherAddress(e) {
  e?.preventDefault();
  // Masaüstü uygulamasında: kendi CodeV'nize dönüp oradan doğrudan bağlanırsınız.
  if (window.codevElectron?.goHome && !isLocalPage()) { window.codevElectron.goHome('join'); return; }
  // Tarayıcıda: alan açılır; "Katıl" o adresin kendi sayfasına gider, parola buradan gönderilmez.
  setJoinUrlLocked(false);
  const u = document.getElementById('w-join-url');
  const help = document.getElementById('w-join-url-help');
  if (help) help.textContent = 'Başka bir host\'un adresini yazın. Tarayıcınız o adresin kendi sayfasını açar; oda parolasını orada girersiniz (buradan gönderilmez).';
  if (u) { u.value = ''; u.focus(); }
  syncJoinPwField();
}
// Yazılan adres bu sayfanın sunucusu değilse parola alanı gizlenir ve boşaltılır.
function syncJoinPwField() {
  const u = document.getElementById('w-join-url'), pf = document.getElementById('w-join-pw-field'), pw = document.getElementById('w-join-password');
  if (!u || !pf) return;
  let other = false;
  const v = u.value.trim();
  if (v) { try { other = new URL(/^https?:\/\//i.test(v) ? v : 'http://' + v).host !== location.host; } catch { other = false; } }
  if (atHome) return;
  if (other) { pf.style.display = 'none'; if (pw) pw.value = ''; }
  else if (welcomeInfo.hasRoomPassword) pf.style.display = '';
}
let welcomeInfo = {};
let joinBusy = false;   // bir katılma denemesi sürerken ikinci "Katıl" yeni istek açmasın
async function joinSession() {
  if (joinBusy) return;
  joinBusy = true;
  try { return await joinSessionInner(); } finally { joinBusy = false; }
}
async function joinSessionInner() {
  hideWelcomeError();
  const url = document.getElementById('w-join-url')?.value.trim();
  const pw  = document.getElementById('w-join-password')?.value;
  if (!url && atHome) { showWelcomeError('Host\'un gönderdiği adresi ya da davet bağlantısını yapıştırın'); document.getElementById('w-join-url')?.focus(); return; }
  if (url) {
    let target = null;
    try { target = new URL(/^https?:\/\//i.test(url) ? url : 'http://' + url); } catch { showWelcomeError('Geçersiz adres'); return; }
    if (!/^https?:$/.test(target.protocol)) { showWelcomeError('Adres http:// ya da https:// ile başlamalı'); return; }
    const invite = target.searchParams.get('invite');
    if (target.host !== location.host) {
      // Oda parolası bu adrese asla gönderilmez: yalnızca o adresin kendi sayfası açılır.
      const pwEl = document.getElementById('w-join-password'); if (pwEl) pwEl.value = '';
      // Başka birinin oturumu: masaüstünde aynı pencerede, tarayıcıda o adrese giderek.
      if (window.codevElectron?.joinRemote) {
        showWelcomeLoading();
        const r = await window.codevElectron.joinRemote(target.href).catch(() => null);
        if (!r?.ok) showWelcomeError(r?.error || 'Adres açılamadı');
        return;
      }
      window.location.href = target.href; return;
    }
    if (atHome) { showWelcomeError('Bu adres sizin bilgisayarınız. Katılmak için arkadaşınızın gönderdiği adresi yapıştırın.'); return; }
    // Aynı sunucunun davet bağlantısı yapıştırıldı: parolasız katıl.
    if (invite) { pendingInvite = invite; return joinWithInviteInner(myName); }
  }
  showWelcomeLoading();

  // Oda parolasını her zaman sunucuya sor; asla atlama.
  let serverInfo = { hasRoomPassword: false };
  try { const r = await fetch('/api/info'); serverInfo = await r.json(); } catch {}

  if (serverInfo.hasRoomPassword) {
    if (!pw) {
      hideWelcomeLoading();
      const pf = document.getElementById('w-join-pw-field');
      if (pf) pf.style.display = '';
      showWelcomeError('Bu oturum oda parolası istiyor');
      document.getElementById('w-join-password')?.focus();
      return;
    }
    try {
      const r = await fetch('/api/auth/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw, displayName: myName }) });
      const d = await r.json();
      if (!d.ok) { hideWelcomeLoading(); showWelcomeError(d.error || 'Oda parolası yanlış'); return; }
      if (d.pending) { const t = await waitForApproval(d); if (!t) return; d.token = t; }
      authToken = d.token;
      localStorage.setItem('codev_token', authToken);
    } catch { hideWelcomeLoading(); showWelcomeError('Bağlantı kurulamadı'); return; }
  } else if (serverMode === 'client' && !atHome && !serverInfo.authEnabled) {
    // Parolasız oturum: adres tek başına yetmez, davet bağlantısı gerekir.
    hideWelcomeLoading();
    showWelcomeError('Bu oturuma yalnızca davet bağlantısıyla katılabilirsiniz. Host\'un gönderdiği bağlantıyı (…/?invite=…) yapıştırın.');
    document.getElementById('w-join-url')?.focus();
    return;
  } else {
    await issueToken(serverInfo);
    if (!authToken) { hideWelcomeLoading(); return; }
  }
  hideWelcome();
}
async function doAuth() {
  const u = document.getElementById('w-username')?.value.trim();
  const p = document.getElementById('w-password')?.value;
  if (!u || !p) { showWelcomeError('Kullanıcı adı ve parolayı yazın'); return; }
  showWelcomeLoading();
  try {
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) });
    const d = await r.json();
    if (!d.ok) { hideWelcomeLoading(); showWelcomeError(d.error || 'Kullanıcı adı veya parola hatalı'); return; }
    authToken = d.token; myName = d.user.displayName || u;
    localStorage.setItem('codev_token', authToken); localStorage.setItem('codev-name', myName);
    if (serverMode === 'server') { await showSpaces(); return; }
    hideWelcome();
  } catch { hideWelcomeLoading(); showWelcomeError('Bağlantı kurulamadı'); }
}
async function issueToken(info = {}) {
  try {
    // Hesaplar açıkken misafir (yönetici izin verdiyse) /join ile girer.
    const url = info.authEnabled ? '/api/auth/join' : '/api/auth/login';
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: myName }) });
    const d = await r.json();
    if (d.token) { authToken = d.token; localStorage.setItem('codev_token', authToken); }
    else if (d.error) showWelcomeError(d.error);
  } catch {}
}
// ── Sunucu sürümü: Oturumlarım ────────────────
// Her kullanıcı sunucuda kendi oturumlarını açar; üye ekler, davet bağlantısı verir.
const authHeaders = () => ({ 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken });
async function spacesApi(method, url, body) {
  try { const r = await fetch('/api/spaces' + url, { method, headers: authHeaders(), body: body ? JSON.stringify(body) : undefined }); return await r.json(); }
  catch { return { ok: false, error: 'Bağlantı kurulamadı' }; }
}
const fmtSize = b => b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const ROLE_TR = { owner: 'sahibi', edit: 'düzenleyebilir', view: 'yalnızca izler', admin: 'yönetici' };
let spacesCache = null;
async function showSpaces() {
  hideWelcomeLoading();
  showStep('step-spaces');
  const d = await spacesApi('GET', '');
  if (!d.ok) { showWelcomeError(d.error || 'Oturumlar yüklenemedi'); return; }
  spacesCache = d;
  const su = document.getElementById('spaces-user'); if (su) su.textContent = myName ? '· ' + myName : '';
  const list = document.getElementById('spaces-list');
  const cards = [];
  if (d.shared) cards.push(`<button class="welcome-choice space-card" data-open="${esc(d.shared.path)}"><span class="wc-ic"><i data-icon="users"></i></span><span><span class="wc-t">${esc(d.shared.name)}</span><span class="wc-d">Sunucudaki herkesin ortak klasörü</span></span></button>`);
  d.spaces.forEach(s => cards.push(`<div class="space-row">
      <button class="welcome-choice space-card${s.role === 'owner' ? ' primary' : ''}" data-open="${esc(s.path)}">
        <span class="wc-ic"><i data-icon="${s.role === 'view' ? 'eye' : 'folder'}"></i></span>
        <span><span class="wc-t">${esc(s.name)}</span>
        <span class="wc-d">${s.role === 'owner' ? 'Sizin' : esc(s.ownerName) + ' · ' + (ROLE_TR[s.role] || '')} · ${fmtSize(s.bytes)}${s.maxBytes ? ' / ' + fmtSize(s.maxBytes) : ''}${s.online ? ` · ${s.online} kişi bağlı` : ''}${s.over ? ' · <b class="warn">kota doldu, salt okunur</b>' : ''}</span></span>
      </button>
      ${s.role === 'owner' || s.role === 'admin' ? `<button class="welcome-btn secondary space-manage-btn" data-manage="${esc(s.id)}" data-tip="Üyeler, davet bağlantıları, silme"><i data-icon="settings"></i></button>` : ''}
    </div>`));
  list.innerHTML = cards.join('') || '<div class="welcome-hint">Henüz bir oturumunuz yok. Aşağıdan yeni bir oturum açın; sonra ekibinizi üye olarak ekleyin ya da davet bağlantısı gönderin.</div>';
  if (typeof hydrateIcons === 'function') hydrateIcons(list);
  const cr = document.getElementById('spaces-create'); if (cr) cr.style.display = d.canCreate ? '' : 'none';
  const q = document.getElementById('spaces-quota');
  if (q) q.textContent = d.canCreate ? `${d.owned} / ${d.quota} oturum${d.maxMB ? ` · oturum başına ${d.maxMB} MB` : ''}` : 'Yeni oturumu yalnızca yöneticiler açabilir; size açılan oturumlar burada görünür.';
  document.getElementById('space-manage').style.display = 'none';
}
document.addEventListener('click', e => {
  const o = e.target.closest('#spaces-list [data-open]'); if (o) { openSpace(o.dataset.open); return; }
  const m = e.target.closest('#spaces-list [data-manage]'); if (m) manageSpace(m.dataset.manage);
});
function openSpace(p) {
  myWorkspace = p;
  sessionStorage.setItem('codev-space', p);
  hideWelcome();
}
async function createSpace() {
  const inp = document.getElementById('w-space-name');
  const d = await spacesApi('POST', '', { name: inp?.value || '' });
  if (!d.ok) { showWelcomeError(d.error || 'Oturum açılamadı'); return; }
  if (inp) inp.value = '';
  openSpace(d.space.path);
}
// Ana ekrandan: Oturumlarım'a dön (sunucu sürümü).
function switchSpaces() {
  sessionStorage.removeItem('codev-in-session'); sessionStorage.removeItem('codev-space');
  location.href = location.pathname + '?spaces=1';
}
async function signOutAccount() {
  try { await fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() }); } catch {}
  authToken = ''; localStorage.removeItem('codev_token'); sessionStorage.clear();
  location.href = location.pathname;
}
async function manageSpace(id) {
  const s = spacesCache?.spaces.find(x => x.id === id); if (!s) return;
  const box = document.getElementById('space-manage');
  const inv = await spacesApi('GET', `/${id}/invites`);
  const active = (inv.invites || []).filter(i => i.active);
  box.style.display = '';
  box.innerHTML = `<div class="sm-head"><b>${esc(s.name)}</b><button class="welcome-btn secondary sm-close" data-sm="close">Kapat</button></div>
    <div class="sm-sec">Üyeler <small>(kullanıcı adı; LDAP/AD hesapları da olur)</small></div>
    <div class="sm-members">${(s.members || []).map(m => `<div class="sm-member"><span>${esc(m.username)}</span><span class="sm-perm">${ROLE_TR[m.perm]}</span><button class="welcome-btn secondary" data-sm="rm" data-user="${esc(m.username)}">Çıkar</button></div>`).join('') || '<small>Henüz üye yok</small>'}</div>
    <div class="sm-add"><input class="welcome-input" id="sm-user" placeholder="kullanıcı adı" maxlength="128"><select class="welcome-input" id="sm-perm"><option value="edit">Düzenleyebilir</option><option value="view">Yalnızca izler</option></select><button class="welcome-btn primary" data-sm="add">Ekle</button></div>
    <div class="sm-sec">Davet bağlantısı <small>(hesabı olmayanlar için; yalnızca bu oturumu görürler)</small></div>
    <div class="sm-add"><select class="welcome-input" id="sm-inv-role"><option value="edit">Düzenleyebilir</option><option value="view">Yalnızca izler</option></select><select class="welcome-input" id="sm-inv-ttl"><option value="1">1 saat</option><option value="24" selected>1 gün</option><option value="168">1 hafta</option></select><select class="welcome-input" id="sm-inv-uses"><option value="1">1 kişi</option><option value="5" selected>5 kişi</option><option value="0">Sınırsız</option></select><button class="welcome-btn primary" data-sm="invite">Oluştur</button></div>
    <div id="sm-new-link"></div>
    <div class="sm-members">${active.map(i => `<div class="sm-member"><span>${ROLE_TR[i.role]} · ${i.uses}${i.maxUses ? '/' + i.maxUses : ''} kullanım${i.expiresAt ? ' · ' + new Date(i.expiresAt).toLocaleString() + "'e kadar" : ''}</span><button class="welcome-btn secondary" data-sm="revoke" data-inv="${esc(i.id)}">İptal et</button></div>`).join('')}</div>
    <div class="sm-sec">Tehlikeli bölge</div>
    <div class="sm-add"><input class="welcome-input" id="sm-name" value="${esc(s.name)}" maxlength="60"><button class="welcome-btn secondary" data-sm="rename">Yeniden adlandır</button><button class="welcome-btn danger" data-sm="delete">Oturumu sil</button></div>`;
  box.dataset.id = id;
  box.scrollIntoView({ block: 'nearest' });
}
document.addEventListener('click', async e => {
  const b = e.target.closest('#space-manage [data-sm]'); if (!b) return;
  const box = document.getElementById('space-manage'), id = box.dataset.id, act = b.dataset.sm;
  const val = sel => document.getElementById(sel)?.value || '';
  let d = { ok: true };
  if (act === 'close') { box.style.display = 'none'; return; }
  if (act === 'add') d = await spacesApi('POST', `/${id}/members`, { username: val('sm-user'), perm: val('sm-perm') });
  if (act === 'rm') d = await spacesApi('POST', `/${id}/members`, { username: b.dataset.user, perm: 'none' });
  if (act === 'rename') d = await spacesApi('PATCH', `/${id}`, { name: val('sm-name') });
  if (act === 'revoke') d = await spacesApi('DELETE', `/${id}/invites/${encodeURIComponent(b.dataset.inv)}`);
  if (act === 'delete') {
    const s = spacesCache?.spaces.find(x => x.id === id);
    if (!await confirmBox('Oturumu sil', `<b>${esc(s?.name || '')}</b> silinsin mi? Bağlı herkes çıkarılır ve davet bağlantıları iptal edilir. Dosyalar sunucuda yöneticinin geri alabileceği bir klasöre taşınır.`, 'Sil')) return;
    d = await spacesApi('DELETE', `/${id}`);
  }
  if (act === 'invite') {
    d = await spacesApi('POST', `/${id}/invites`, { role: val('sm-inv-role'), ttlHours: Number(val('sm-inv-ttl')), maxUses: Number(val('sm-inv-uses')) });
    if (d.ok) {
      const link = `${location.origin}/?invite=${encodeURIComponent(d.invite.code)}`;
      try { await navigator.clipboard.writeText(link); } catch {}
      await showSpaces(); await manageSpace(id);
      const nl = document.getElementById('sm-new-link');
      if (nl) nl.innerHTML = `<div class="sm-link"><code>${esc(link)}</code><small>Panoya kopyalandı. Bu bağlantı yalnızca bir kez gösterilir.</small></div>`;
      return;
    }
  }
  if (!d.ok) { showWelcomeError(d.error || 'Yapılamadı'); return; }
  hideWelcomeError();
  await showSpaces();
  if (act !== 'delete') await manageSpace(id);
});

function hideWelcome() {
  sessionStorage.setItem('codev-in-session', '1');   // bu pencerede yenileyince karşılama atlanır
  const w = document.getElementById('welcome-screen'); if (w) w.style.display = 'none';
  const ma = document.getElementById('main-app'); if (ma) ma.style.display = 'flex';
  initEditor();
  renderStartPage();
  maybeAutoTour();
}
// Eski (3.2.2 ve öncesi) bir host İngilizce hata döndürürse misafire Türkçesini göster.
const SERVER_ERR_TR = {
  'Wrong room password': 'Oda parolası yanlış',
  'Room password required': 'Bu oturum oda parolası istiyor',
  'Unauthorized': 'Bu oturuma katılmak için davet bağlantısı ya da oda parolası gerekli',
  'Token invalid or expired': 'Oturum anahtarınız geçersiz ya da süresi dolmuş; yeniden katılın',
  'Invalid credentials': 'Kullanıcı adı veya parola hatalı',
  'Guest access is disabled. Please sign in.': 'Misafir girişi kapalı. Lütfen hesabınızla giriş yapın.',
  'Too many attempts, try again later': 'Çok fazla deneme yapıldı; biraz sonra yeniden deneyin',
  'Only the host can do this': 'Bunu yalnızca host yapabilir',
  'Authentication failed': 'Kimlik doğrulama başarısız',
};
const trServerError = msg => SERVER_ERR_TR[String(msg || '').trim()] || msg;
function showWelcomeError(msg)  { hideWelcomeLoading(); const el = document.getElementById('welcome-error'); if (el) { el.textContent = trServerError(msg); el.style.display = ''; } }
function hideWelcomeError()     { const el = document.getElementById('welcome-error'); if (el) el.style.display = 'none'; }
// Yeni bir deneme / durum başlarken önceki hata hep silinir (eski "parola yanlış" kalmasın).
function showWelcomeLoading()   { hideWelcomeError(); const el = document.getElementById('welcome-loading'); if (el) el.style.display = 'flex'; }
function hideWelcomeLoading()   { const el = document.getElementById('welcome-loading'); if (el) el.style.display = 'none'; }

// ── Monaco ────────────────────────────────────
function initEditor() {
  require.config({ paths: { vs: 'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs' } });
  require(['vs/editor/editor.main'], () => {
    CodevTheme.monacoReady();
    editor = monaco.editor.create(document.getElementById('editor-container'), {
      theme: 'codev-active', ...editorOptions(),
      minimap: { enabled: !!prefs.minimap }, scrollBeyondLastLine: false,
      automaticLayout: true,
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: true, indentation: true },
      smoothScrolling: !prefs.reduceMotion, cursorBlinking: 'smooth',
      cursorSmoothCaretAnimation: prefs.reduceMotion ? 'off' : 'on',
      padding: { top: 10, bottom: 10 }, insertSpaces: true,
      formatOnPaste: false,   // ÖNEMLİ: yapıştırınca biçimlendirme ortak belgeyi bozabilir
      quickSuggestions: { other: true, comments: true, strings: true },
      parameterHints: { enabled: true },
      stickyScroll: { enabled: true },
      multiCursorModifier: 'alt',
      showFoldingControls: 'mouseover', occurrencesHighlight: true,
      glyphMargin: true,   // not (💬) işaretleri
      suggest: { showSnippets: true, showClasses: true, showFunctions: true },
    });
    setupEditorEvents(editor, 1);
    CodevYjs.installKeys(editor);
    window.codevLsp?.init();

    // Kısayollar
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, saveFile);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyW, closeActiveTab);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF, toggleSearch);
    editor.addCommand(monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF, () => formatDocument());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyG, addCommentAtCursor);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Backslash, () => toggleSplitEditor(!splitEnabled));
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, openQuickOpen);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyC, shareSelectionToChat);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyP, openCommandPalette);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB, () => toggleSidebar());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyJ, () => toggleRightPanel());
    // Komut paletinde (F1) görünen CodeV komutları
    const act = (id, label, run, keys) => editor.addAction({ id: 'codev.' + id, label: 'CodeV: ' + label, run, ...(keys ? { keybindings: keys } : {}) });
    act('quickOpen', 'Dosyaya git', openQuickOpen);
    act('shareSel', 'Seçimi sohbette paylaş', shareSelectionToChat);
    act('shareLoc', 'Konumu sohbette paylaş', shareLocationToChat);
    act('note', 'Bu satıra not ekle', addCommentAtCursor);
    act('invite', 'Davet et', openShare);
    act('summon', 'Herkes beni izlesin (host)', summonAll);
    act('diff', 'Son kaydedilen sürümle karşılaştır', toggleDiff);
    act('theme', 'Tema seç', () => { showModal('settings-modal'); switchSettingsTab('look'); });
    act('themeEdit', 'Tema düzenleyici', () => CodevTheme.openEditor());
    act('settings', 'Ayarlar', () => showModal('settings-modal'));
    act('shortcuts', 'Klavye kısayolları', () => showModal('shortcuts-modal'));
    act('terminal', 'Terminal', () => switchRTab('terminal'));
    act('preview', 'Önizleme (paylaşılan web sunucusu)', () => switchRTab('preview'));

    connectWS();
    setupChat();
    setupTerminal();
    setupContextMenu();
    setupResizers();
    setupQuickOpen();
    applyPrefs();
  });
}

function setupEditorEvents(ed, pane) {
  ed.onDidChangeCursorPosition(e => {
    if (pane !== 1) return;
    const { lineNumber: ln, column: col } = e.position;
    document.getElementById('stat-cursor').textContent = `Sa ${ln}, Süt ${col}`;
    updateBreadcrumb(ln);
  });
  ed.onDidChangeCursorSelection(e => {
    if (pane !== 1) return;
    const s = e.selection;
    const selEl = document.getElementById('stat-sel');
    if (!s.isEmpty()) {
      const chars = ed.getModel()?.getValueInRange(s).length || 0;
      const lines = s.endLineNumber - s.startLineNumber + 1;
      selEl.textContent = `(${chars} seçili${lines > 1 ? ', ' + lines + ' satır' : ''})`;
      selEl.style.display = '';
    } else selEl.style.display = 'none';
  });
  // Düzenlemeler paylaşılan Yjs belgesiyle gider (client/src/collab);
  // "değişti" işareti onDocOpen() içindeki onLocalChange ile konur.
}

// ── WebSocket ─────────────────────────────────
let wsFailures = 0, wsEverConnected = false;
function setConn(state, label) {
  const dot = document.getElementById('dot'); if (dot) dot.className = state;
  const sc = document.getElementById('stat-conn');
  if (sc) { sc.className = 'stat conn-' + state; sc.title = label; sc.textContent = state === 'online' ? '●' : state === 'connecting' ? '◌' : '○'; }
  if (state !== 'online') { const sl = document.getElementById('session-label'); if (sl) sl.textContent = label; }
}
function connectWS() {
  if (wsStopped) return;
  if (!collabReady) {
    CodevYjs.init({ send: u8 => { if (ws?.readyState === 1) ws.send(u8); }, user: { name: myName, color: myColor } });
    collabReady = true;
  }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const sock = new WebSocket(`${proto}://${location.host}/?token=${encodeURIComponent(authToken || '')}`);
  sock.binaryType = 'arraybuffer';
  ws = sock;
  setConn('connecting', 'Bağlanılıyor...');
  sock.onopen = () => {
    wsFailures = 0;
    CodevYjs.setConnected(true);
    sock.send(JSON.stringify({ type: 'join', name: myName }));
    setConn('online', 'Bağlı');
  };
  sock.onmessage = e => {
    if (typeof e.data !== 'string') { CodevYjs.handleBinary(e.data); return; }
    let msg; try { msg = JSON.parse(e.data); } catch { return; }
    try { handle(msg); } catch (err) { console.error('[codev]', msg.type, err); }
  };
  sock.onclose = ev => {
    if (ws !== sock) return;
    CodevYjs.setConnected(false);
    setConn('offline', 'Bağlantı yok');
    if (ev.code === 4001) { notify(ev.reason || 'Oturumdan çıkarıldınız', 'error'); showKicked(ev.reason); return; }
    if (ev.code === 4003) { onSessionEnded(ev.reason); return; }
    if (ev.code === 4004) { notify(ev.reason || 'Bu oturum silindi', 'error'); setTimeout(() => (serverMode === 'server' && !sessionStorage.getItem('codev-guest-space') ? switchSpaces() : showKicked(ev.reason || 'Bu oturum silindi')), 1200); return; }
    wsFailures++;
    if (wsFailures === 1) notify('Bağlantı koptu — yeniden bağlanılıyor... (yazmaya devam edebilirsiniz)', 'error');
    // Tekrar tekrar olmuyorsa: host oturumu kapatmış ya da anahtar artık geçersiz olabilir
    // (oda parolası değişti, davet iptal edildi). Sunucuya ulaşılabiliyorsa sor; sonsuza dek
    // "yeniden bağlanılıyor" demek yerine ne olduğunu söyle.
    if (wsFailures === 3 || (wsFailures > 3 && wsFailures % 4 === 0)) checkWhyOffline();
    setTimeout(connectWS, Math.min(15000, 1000 * Math.pow(1.6, wsFailures)));
  };
  sock.onerror = () => sock.close();
}
async function checkWhyOffline() {
  let d;
  try { d = await (await fetch('/api/auth/verify', { headers: { 'Authorization': 'Bearer ' + authToken } })).json(); }
  catch { return; }   // sunucuya ulaşılamıyor: denemeye devam
  if (ws?.readyState === 1 || sessionLeaving) return;
  if (d.code === 'session_closed') { onSessionEnded('Host oturumu sonlandırdı ya da CodeV\'yi kapattı'); return; }
  if (d.ok) return;   // anahtar geçerli: geçici bir kopukluk, denemeye devam
  if (myIsHost && isLocalPage()) { localStorage.removeItem('codev_token'); location.reload(); return; }
  // Misafir: anahtar geçersiz (davet iptal edildi, oda parolası değişti, sunucu yeniden kuruldu).
  authToken = ''; localStorage.removeItem('codev_token');
  const w = ws; ws = null; try { w?.close(); } catch {}
  onSessionEnded('Bu oturuma giriş anahtarınız artık geçerli değil (davet iptal edilmiş ya da oda parolası değişmiş olabilir). Host\'tan yeni bir davet bağlantısı isteyin', { saved: false });
}
// ── Oturumu sonlandır / ayrıl / başka oturuma katıl ──
let sessionLeaving = null;   // null | { join: bool, closed: n }
const canEndSession = () => myIsHost && serverMode === 'client';
function leaveTo(join, ended) {
  sessionStorage.removeItem('codev-in-session');
  // Masaüstünde başka birinin oturumundaysanız kendi CodeV'nize dönün.
  if (window.codevElectron?.goHome && !isLocalPage()) { window.codevElectron.goHome(join ? 'join' : ''); return; }
  location.href = '/' + (join ? '?join=1' : ended != null ? '?ended=' + ended : '');
}
function closeSocketQuietly() { const s = ws; ws = null; try { s?.close(); } catch {} }
function confirmBox(title, html, okLabel, danger = true) {
  return new Promise(resolve => {
    const box = document.createElement('div');
    box.className = 'modal-bg'; box.style.display = 'flex';
    box.innerHTML = `<div class="modal-box" role="dialog" style="max-width:460px"><div class="modal-title">${esc(title)}</div><div style="font-size:13px;line-height:1.6;color:var(--text1)">${html}</div><div class="modal-actions"><button class="btn" data-r="0">İptal</button><button class="btn ${danger ? 'danger' : 'primary'}" data-r="1">${esc(okLabel)}</button></div></div>`;
    const done = v => { box.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
    box.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); else if (e.target === box) done(false); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(box);
    box.querySelector('[data-r="1"]')?.focus();
  });
}
const guestCount = () => [...remoteUsers.values()].filter(u => !u.isHost).length;
// Host (bu bilgisayar): oturumu sonlandır. Herkes bilgilendirilir ve çıkarılır.
async function endSession({ join = false } = {}) {
  if (!canEndSession()) return leaveSession({ join });
  const n = guestCount();
  const ok = await confirmBox(join ? 'Başka bir oturuma katıl' : 'Oturumu sonlandır',
    `${join ? 'Başka bir oturuma katılmadan önce kendi oturumunuz sonlandırılır.<br><br>' : ''}` +
    `<b>${n ? `${n} kişi bağlı.` : 'Şu an bağlı kimse yok.'}</b> Sonlandırınca:<ul style="margin:6px 0 0 18px;padding:0">` +
    `<li>herkes bilgilendirilir ve oturumdan çıkarılır,</li><li>davet bağlantıları ve oda parolası iptal edilir,</li>` +
    `<li>kaydedilmemiş değişiklikler diske yazılır,</li><li>yeni oturum başlatana kadar kimse katılamaz.</li></ul>`,
    join ? 'Sonlandır ve katıl' : 'Oturumu sonlandır');
  if (!ok) return;
  sessionLeaving = { join, closed: n };
  let d = {};
  try { d = await (await apiFetch('/api/session/end', { method: 'POST' })).json(); } catch {}
  if (!d.ok) { sessionLeaving = null; notify(d.error || 'Oturum sonlandırılamadı', 'error'); return; }
  sessionLeaving.closed = d.closed ?? n;
  closeSocketQuietly();
  authToken = ''; localStorage.removeItem('codev_token');
  leaveTo(join, sessionLeaving.closed);
}
// Misafir (ya da sunucu modu): oturumdan ayrıl. Anahtar saklanır; karşılama ekranında
// "Kaldığın yerden devam et" ile geri dönülebilir. Sunucu modunda bu "çıkış yap"tır.
async function leaveSession({ join = false } = {}) {
  const server = serverMode === 'server';
  if (!join && !await confirmBox(server ? 'Çıkış yap' : 'Oturumdan ayrıl',
    server ? 'Hesabınızdan çıkış yapılır; tekrar girmek için kullanıcı adı ve parola gerekir.' : 'Oturumdan ayrılırsınız. Karşılama ekranındaki <b>Kaldığın yerden devam et</b> ile geri dönebilir ya da başka bir oturuma katılabilirsiniz.',
    server ? 'Çıkış yap' : 'Ayrıl', false)) return;
  sessionLeaving = { join };
  closeSocketQuietly();
  if (server) { try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch {} authToken = ''; localStorage.removeItem('codev_token'); }
  leaveTo(join);
}
// "Başka bir oturuma katıl…" (menü, komut paleti, oturum düğmesi).
function codevJoinOther() { return canEndSession() ? endSession({ join: true }) : leaveSession({ join: true }); }
window.codevJoinOther = codevJoinOther;
window.codevEndSession = () => endSession();
// Sunucu bağlantıyı 4003 ile kapattı: host oturumu sonlandırdı (ya da CodeV'yi kapattı).
let wsStopped = false;   // oturum bitti / anahtar geçersiz: yeniden bağlanmayı bırak
function onSessionEnded(reason, { saved = true } = {}) {
  if (sessionLeaving || wsStopped) return;
  wsStopped = true;
  sessionStorage.removeItem('codev-in-session');
  if (myIsHost) { authToken = ''; localStorage.removeItem('codev_token'); location.href = '/?ended=' + guestCount(); return; }
  const box = document.createElement('div');
  box.className = 'modal-bg'; box.style.display = 'flex'; box.dataset.sticky = '1';
  box.innerHTML = `<div class="modal-box" style="max-width:440px"><div class="modal-title">Oturum sona erdi</div><p style="font-size:13px;line-height:1.6;color:var(--text1)">${esc(String(reason || 'Host oturumu sonlandırdı').replace(/\.$/, ''))}.${saved ? ' Bağlantı kopmadan önce yaptığınız değişiklikler host\'un bilgisayarına kaydedildi.' : ''}</p><div class="modal-actions"><button class="btn" id="se-join">Başka bir oturuma katıl</button><button class="btn primary" id="se-ok">Tamam</button></div></div>`;
  document.body.appendChild(box);
  box.querySelector('#se-join').onclick = () => leaveTo(true);
  box.querySelector('#se-ok').onclick = () => leaveTo(false);
}
// Üst çubuktaki oturum düğmesi: küçük menü.
function toggleSessionMenu(anchor) {
  let m = document.getElementById('session-menu');
  if (m && m.style.display === 'block') { m.style.display = 'none'; return; }
  if (!m) { m = document.createElement('div'); m.id = 'session-menu'; m.className = 'pop-menu'; m.setAttribute('role', 'menu'); document.body.appendChild(m); }
  const host = canEndSession();
  const items = [
    ['link', 'Davet et', 'openShare()'],
    ['users', 'Başka bir oturuma katıl…', 'codevJoinOther()'],
    host ? ['power', 'Oturumu sonlandır…', 'endSession()', 'danger'] : ['logout', serverMode === 'server' ? 'Çıkış yap' : 'Oturumdan ayrıl', 'leaveSession()', 'danger'],
  ];
  const n = guestCount();
  m.innerHTML = `<div class="ctx-head">${host ? (n ? `Oturumunuz açık · ${n} kişi bağlı` : 'Oturumunuz açık · henüz kimse yok') : 'Bu oturumda misafirsiniz'}</div>` +
    items.map(([ic, t, f, cls]) => `<div class="ctx-item${cls ? ' ' + cls : ''}" role="menuitem" onclick="document.getElementById('session-menu').style.display='none';${f}">${icon(ic)}<span>${t}</span></div>`).join('');
  m.style.display = 'block';
  const r = anchor.getBoundingClientRect();
  m.style.top = r.bottom + 6 + 'px';
  m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
}
document.addEventListener('mousedown', e => { const m = document.getElementById('session-menu'); if (m && m.style.display === 'block' && !e.target.closest('#session-menu,#session-btn')) m.style.display = 'none'; });
function updateSessionButton() {
  const b = document.getElementById('session-btn'); if (!b) return;
  b.dataset.tip = canEndSession() ? 'Oturum: sonlandır, başka birine katıl' : (serverMode === 'server' ? 'Oturum: çıkış yap, başka birine katıl' : 'Oturum: ayrıl, başka birine katıl');
}
function showKicked(reason) {
  const box = document.createElement('div');
  box.className = 'modal-bg'; box.style.display = 'flex'; box.dataset.sticky = '1';
  box.innerHTML = `<div class="modal-box"><div class="modal-title">Oturumdan çıkarıldınız</div><p style="font-size:13px;color:var(--text1)">${esc(reason || 'Host sizi oturumdan çıkardı.')}</p><div class="modal-actions"><button class="btn primary" onclick="localStorage.removeItem('codev_token');location.reload()">Yeniden katıl</button></div></div>`;
  document.body.appendChild(box);
}
// Electron Düzen menüsü: odaktaki editörde yalnızca kendi düzenlemelerini geri al/yinele.
window.codevUndo = () => { const ed = [editor, editor2].find(e => e && e.hasTextFocus()); if (ed) { if (!CodevYjs.undo(ed)) ed.trigger('menu', 'undo', null); } else document.execCommand('undo'); };
window.codevRedo = () => { const ed = [editor, editor2].find(e => e && e.hasTextFocus()); if (ed) { if (!CodevYjs.redo(ed)) ed.trigger('menu', 'redo', null); } else document.execCommand('redo'); };
function wsSend(d) { if (ws?.readyState === 1) { ws.send(JSON.stringify(d)); return true; } return false; }

// Resim baytları için adres: <img> başlık gönderemez, anahtar/klasör sorguya gider.
function rawUrl(fp) { return '/api/files/raw?path=' + encodeURIComponent(fp) + (myWorkspace ? '&ws=' + encodeURIComponent(myWorkspace) : '') + (authToken ? '&token=' + encodeURIComponent(authToken) : ''); }
async function apiFetch(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', 'X-Workspace': myWorkspace, 'Authorization': 'Bearer ' + authToken, ...(opts.headers || {}) } });
  if (r.status === 403) r.clone().json().then(d => { if (d?.readOnly) notify('Yalnızca izleme izniniz var — değişiklik yapılamadı', 'error'); }).catch(() => {});
  return r;
}

// ── Sunucu mesajları ──────────────────────────
function handle(msg) {
  switch (msg.type) {
    case 'welcome': {
      myId = msg.id; myColor = msg.color; myIsHost = msg.isHost;
      CodevYjs.setUser({ id: myId, name: myName, color: myColor });
      // Bu istemcinin seçtiği klasörü koru (Klasör aç / host başlangıç ekranı), yeniden bağlanınca da.
      if (myWorkspace && myWorkspace !== msg.workspace) wsSend({ type: 'set_workspace', path: myWorkspace });
      else myWorkspace = msg.workspace || myWorkspace;
      // Sunucu sürümü: bu kişinin varsayılan klasörü yok, önce bir oturum seçmeli.
      if (!myWorkspace && serverMode === 'server') { switchSpaces(); return; }
      window.codevLsp?.init();   // artık oturum açık: dosyalar açılmadan dil sunucusu ayarlarını yükle
      updateSessionLabel();
      updateHostUI();
      updateSessionButton();
      // Yeniden bağlanınca eski liste ve sohbet tekrar eklenmesin.
      remoteUsers.clear();
      (msg.users || []).forEach(u => remoteUsers.set(u.id, u));
      const box = document.getElementById('chat-msgs'); if (box) box.innerHTML = '';
      (msg.chatHistory || []).forEach(m => appendChat(m, false, true));
      if (box) box.scrollTop = box.scrollHeight;
      guestsCanEdit = msg.guestsCanEdit !== false;
      setCanEdit(msg.canEdit !== false, true);
      updateUsersUI();
      refreshTree();
      refreshGit();
      loadPreviews();
      loadJoinRequests();
      if (wsEverConnected) {
        // Yeniden bağlantı: açık her belgeyi yeniden aç; Yjs aradaki yazılanları birleştirir.
        new Set([...openTabs.keys(), ...openTabs2.keys()]).forEach(fp => wsSend({ type: 'open_file', path: fp, pane: openTabs.has(fp) ? 1 : 2 }));
        notify('Yeniden bağlandı', 'success');
      } else {
        const lf = localStorage.getItem('codev-last-file');
        if (lf) setTimeout(() => openFile(lf), 600);
      }
      wsEverConnected = true;
      break;
    }

    case 'workspace_denied':
      if (serverMode === 'server' && sessionStorage.getItem('codev-space') === msg.path) {
        notify('Bu oturuma artık erişiminiz yok', 'error'); setTimeout(switchSpaces, 1200); break;
      }
      notify(serverMode === 'server' ? 'Bu klasöre erişiminiz yok' : 'Bu klasörü yalnızca host açabilir', 'error');
      myWorkspace = ''; break;
    case 'join_request': showJoinRequest(msg.request); break;
    case 'join_decided': removeJoinRequest(msg.id); break;
    case 'workspace_required':
      if (serverMode === 'server') switchSpaces();
      break;
    case 'chat_history': {
      const box = document.getElementById('chat-msgs'); if (box) box.innerHTML = '';
      (msg.messages || []).forEach(m => appendChat(m, false, true));
      if (box) box.scrollTop = box.scrollHeight;
      break;
    }

    case 'workspace_changed':
      myWorkspace = msg.workspace; gitRepo = ''; fileListCache = null;
      if (typeof msg.canEdit === 'boolean') setCanEdit(msg.canEdit, true);
      if (msg.space?.over) notify('Bu oturum disk kotasını aştı: dosya silene kadar yalnızca görüntülenebilir', 'error');
      updateSessionLabel();
      refreshTree(); break;

    case 'roster':
      remoteUsers.clear();
      (msg.users || []).forEach(u => { if (u.id !== myId) remoteUsers.set(u.id, u); });
      if (typeof msg.guestsCanEdit === 'boolean') guestsCanEdit = msg.guestsCanEdit;
      if (followingUser && !remoteUsers.has(followingUser)) stopFollowing(true);
      updateUsersUI();
      break;

    case 'permissions':
      guestsCanEdit = msg.guestsCanEdit !== false;
      setCanEdit(msg.canEdit !== false);
      syncGuestsToggles();
      break;

    case 'user_joined':
      if (msg.user.id === myId) break;
      remoteUsers.set(msg.user.id, msg.user); updateUsersUI();
      sysChat(`${msg.user.name} katıldı`); joinToast(msg.user.name); break;

    case 'user_left': {
      const u = remoteUsers.get(msg.userId);
      if (u) sysChat(`${u.name} ayrıldı`);
      remoteUsers.delete(msg.userId);
      if (followingUser === msg.userId) stopFollowing(true);
      updateUsersUI(); break;
    }

    case 'promoted_to_host':
      myIsHost = true; updateHostUI();
      notify('Artık host sizsiniz 👑', 'success'); break;

    case 'host_changed':
      remoteUsers.forEach(u => u.isHost = u.id === msg.hostId); updateUsersUI(); break;

    case 'user_focus': {
      const ru = remoteUsers.get(msg.userId); if (ru) { ru.activeFile = msg.file; updateUsersUI(); }
      if (followingUser === msg.userId && msg.file && msg.file !== activeTab) openFile(msg.file);
      break;
    }

    case 'summon': {
      const u = remoteUsers.get(msg.userId);
      notify(`${msg.name} herkesi kendisini izlemeye çağırdı`, 'info');
      startFollowing(msg.userId, msg.name || u?.name || '?', msg.file);
      break;
    }

    case 'doc_open':   onDocOpen(msg); break;
    case 'open_error': notify(`${baseName(msg.path)}: ${msg.error}`, 'error'); break;
    case 'doc_closed': onDocClosed(msg); break;
    // Yalnızca görüntüleme: sunucu son tuşlarımızı kabul etmedi; herkesle aynı metne dön.
    case 'doc_reset':  CodevYjs.resetDoc(msg.docId); break;

    case 'written': {
      const fp = pathOfDoc(msg.docId);
      if (fp) { clearModified(fp); if (fp === activeTab) setSaveStatus('saved', msg.ts); }
      break;
    }

    case 'discarded':
      if (openTabs.has(msg.path)) clearModified(msg.path);
      if (msg.by !== myName) notify(`↺ ${msg.by} kaydedilmemiş değişiklikleri geri aldı`, 'info');
      break;

    case 'version_restored':
      notify(`↺ ${baseName(msg.path)}: v${msg.version} geri yüklendi (${msg.by})`, 'info');
      if (showingDiff) closeDiff();
      break;

    case 'saved':
      if (openTabs.has(msg.path)) clearModified(msg.path);
      if (msg.byMe) notify('💾 Kaydedildi — geçmişe sürüm eklendi', 'success');
      else if (openTabs.has(msg.path)) notify(`${msg.by}, ${baseName(msg.path)} dosyasını kaydetti`, 'info');
      break;

    case 'read_only':
      notify('Yalnızca izleme izniniz var', 'error'); break;

    case 'chat':           appendChat(msg, true); break;
    case 'chat_sys':       sysChat(msg.text); break;
    case 'chat_throttled': notify('Çok hızlı mesaj gönderiyorsunuz; biraz bekleyin', 'error'); break;
    case 'comment_throttled': notify(msg.full ? 'Bu dosyada çok fazla not var; eskileri silin' : 'Çok hızlı not ekliyorsunuz; biraz bekleyin', 'error'); break;

    case 'comment':        receiveComment(msg); break;
    case 'file_comments':  (msg.comments || []).forEach(c => receiveComment(c, false)); break;
    case 'comment_deleted': removeComments(msg.ids || []); break;

    case 'versions':        versionsCache.set(msg.path, msg.versions || []); if (msg.path === activeTab) renderVersions(msg.path, msg.versions); break;
    case 'version_content': openDiffForVersion(msg.path, msg.version, msg.content); break;

    case 'config_ack':      if (msg.denied) notify('Bu ayarı yalnızca host değiştirebilir', 'error'); break;
    case 'config_updated':  break;   // kişisel ayarlar bu tarayıcıda; burada değişmez
    case 'session_updated':
      if (msg.serverName) document.title = `CodeV — ${msg.serverName}`;
      break;

    case 'fs_event':    scheduleTreeRefresh(); break;
    case 'fs_changed':  break;   // açık dosyalar paylaşılan belgeleriyle güncellenir
    case 'previews':       setPreviews(msg.previews || [], true); break;
    case 'terminal_start': onTerminalStart(msg); break;
    case 'terminal_chunk': if (taskRuns.has(msg.id)) taskChunk(msg.id, msg.chunk, msg.isErr); else appendTermChunk(msg.chunk, msg.isErr); break;
    case 'terminal_done':  if (taskRuns.has(msg.id)) taskDone(msg.id, msg.code); else appendTermDone(msg.code); break;
  }
}
function updateSessionLabel() {
  const sl = document.getElementById('session-label');
  if (sl) sl.textContent = (myWorkspace || '').split(/[/\\]/).filter(Boolean).pop() || 'CodeV';
}
function updateHostUI() {
  const hb = document.getElementById('host-badge'); if (hb) hb.style.display = myIsHost ? '' : 'none';
  const sb = document.getElementById('summon-btn'); if (sb) sb.style.display = myIsHost ? '' : 'none';
  document.body.classList.toggle('is-host', !!myIsHost);
  renderStartPage();
  document.body.classList.toggle('is-host', !!myIsHost);
}

// ── Düzenleme izni ────────────────────────────
function setCanEdit(v, quiet = false) {
  const changed = v !== myCanEdit;
  myCanEdit = v;
  CodevYjs.setViewOnly?.(!v);
  const b = document.getElementById('viewonly-banner'); if (b) b.style.display = v ? 'none' : '';
  document.body.classList.toggle('view-only', !v);
  if (changed && !quiet) notify(v ? '✎ Artık düzenleyebilirsiniz' : '👁 Düzenleme izniniz kaldırıldı — yalnızca izliyorsunuz', v ? 'success' : 'info');
}
function setGuestsCanEdit(v) {
  if (!myIsHost) return;
  wsSend({ type: 'set_guests_can_edit', value: !!v });
}
function syncGuestsToggles() {
  ['guests-edit-chk', 'share-guests-edit'].forEach(id => { const el = document.getElementById(id); if (el) el.checked = guestsCanEdit; });
}

// ── Dosya ağacı ───────────────────────────────
let treeTimer = null;
function scheduleTreeRefresh() { fileListCache = null; clearTimeout(treeTimer); treeTimer = setTimeout(() => refreshTree(), 300); }
function saveExpanded() { localStorage.setItem('codev-expanded', JSON.stringify([...expandedDirs].slice(-200))); }
async function refreshTree(subPath) {
  try {
    const r = await apiFetch(`/api/files/tree?path=${encodeURIComponent(subPath || '')}`);
    const d = await r.json();
    if (!subPath) await renderTree(d.items || []);
    else return d.items || [];
  } catch {}
}
async function renderTree(items) {
  const tree = document.getElementById('file-tree'); if (!tree) return;
  const scroll = tree.scrollTop;
  const frag = document.createElement('div');
  const label = document.createElement('div');
  label.className = 'tree-workspace-label';
  label.textContent = (myWorkspace || 'Çalışma alanı').split(/[/\\]/).filter(Boolean).pop() || 'ÇALIŞMA ALANI';
  label.title = myWorkspace;
  frag.appendChild(label);
  if (!items.length) frag.insertAdjacentHTML('beforeend', emptyState('folder', 'Klasör boş', 'Sağ tıklayıp ya da yukarıdaki düğmeyle ilk dosyanızı oluşturun.', `<button class="btn primary" onclick="promptNewFile()">${icon('filePlus')} Yeni dosya</button>`));
  const pending = [];
  renderTreeItems(items, frag, 0, pending);
  await Promise.all(pending);   // açık klasörleri yeniden açtıktan sonra göster (titreme yok)
  tree.replaceChildren(...frag.childNodes);
  tree.scrollTop = scroll;
  updateTreePresence();
}
function renderTreeItems(items, container, depth, pending, before = null) {
  (items || []).forEach(item => {
    const el = document.createElement('div');
    el.className = 'tree-item' + (item.type === 'dir' ? ' dir' : '');
    el.style.paddingLeft = `${10 + depth * 14}px`;
    el.dataset.path = item.path; el.dataset.type = item.type;
    el._depth = depth;
    el.innerHTML = `<span class="tree-caret">${item.type === 'dir' ? '›' : ''}</span><span class="tree-icon">${item.mount ? icon('layers') : item.type === 'dir' ? icon('folder') : fileIcon(item.ext)}</span><span class="tree-name">${esc(item.name)}</span>${item.link ? '<span class="tree-link" title="Sembolik bağlantı">↪</span>' : ''}<span class="tree-presence"></span>`;
    if (item.mount) { el.classList.add('mount'); el.title = item.target || item.name; }
    if (item.path === activeTab) el.classList.add('active');
    el.addEventListener('click', () => {
      if (item.type === 'dir') {
        if (el.dataset.expanded === '1') collapseDir(el, item);
        else { expandedDirs.add(item.path); saveExpanded(); expandDir(el, item); }
      } else openFile(item.path);
    });
    el.addEventListener('contextmenu', e => { e.preventDefault(); showCtx(e, item); });
    container.insertBefore(el, before);
    if (item.type === 'dir' && expandedDirs.has(item.path)) pending?.push(expandDir(el, item));
  });
}
async function expandDir(el, item) {
  el.dataset.expanded = '1'; el.classList.add('open');
  if (!item.mount) el.querySelector('.tree-icon').innerHTML = icon('folderOpen');
  const ch = await refreshTree(item.path);
  if (el.dataset.expanded !== '1') return;
  const pending = [];
  if (ch && ch.length) renderTreeItems(ch, el.parentNode, el._depth + 1, pending, nextAfterSubtree(el));
  await Promise.all(pending);
}
function nextAfterSubtree(el) { let nx = el.nextSibling; while (nx && nx._depth > el._depth) nx = nx.nextSibling; return nx; }
function collapseDir(el, item) {
  el.dataset.expanded = '0'; el.classList.remove('open');
  el.querySelector('.tree-icon').innerHTML = item.mount ? icon('layers') : icon('folder');
  let nx = el.nextSibling;
  while (nx && nx._depth > el._depth) { const t = nx.nextSibling; nx.remove(); nx = t; }
  [...expandedDirs].forEach(p => { if (p === item.path || p.startsWith(item.path + '/')) expandedDirs.delete(p); });
  saveExpanded();
}
function collapseTree() { expandedDirs.clear(); saveExpanded(); refreshTree(); }
// Kim hangi dosyada: ağaçta ve sekmelerde renkli noktalar.
function presenceDots(fp) {
  return [...remoteUsers.values()].filter(u => u.activeFile === fp)
    .map(u => `<i style="background:${safeColor(u.color)}" title="${esc(u.name)}"></i>`).join('');
}
function updateTreePresence() {
  document.querySelectorAll('.tree-item').forEach(el => { const p = el.querySelector('.tree-presence'); if (p) p.innerHTML = presenceDots(el.dataset.path); });
  document.querySelectorAll('.tab').forEach(el => { const p = el.querySelector('.tab-presence'); if (p) p.innerHTML = presenceDots(el.dataset.path); });
}

const EXT_ICONS = { js: '🟨', mjs: '🟨', cjs: '🟨', ts: '🔷', jsx: '⚛', tsx: '⚛', py: '🐍', rb: '💎', go: '🐹', rs: '🦀', html: '🌐', css: '🎨', scss: '🎨', less: '🎨', json: '📋', yaml: '📋', yml: '📋', md: '📝', sh: '⚙', bash: '⚙', sql: '🗄', vue: '💚', svelte: '🔥', java: '☕', cpp: '⚙', c: '⚙', h: '⚙', cs: '🔵', php: '🐘', swift: '🍊', kt: '🎯', dart: '🎯', dockerfile: '🐳', env: '🔑', png: '🖼', jpg: '🖼', jpeg: '🖼', gif: '🖼', webp: '🖼', svg: '🎨', pdf: '📕', lock: '🔒', toml: '📋', xml: '📋', r: '📊', lua: '🌙', proto: '⚡', ipynb: '📓', mp4: '🎬', mp3: '🎵', zip: '📦' };
function fileIcon(ext) { return fileBadge(ext); }
function baseName(fp) { return String(fp || '').split(/[/\\]/).pop(); }

// ── Dosya açma ────────────────────────────────
const IMAGE_EXTS  = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg']);
const BINARY_EXTS = new Set(['pdf', 'mp4', 'mp3', 'wav', 'zip', 'tar', 'gz', 'wasm', 'exe', 'dmg', 'bin', 'so', 'dll', 'class', 'jar', 'woff', 'woff2', 'ttf', 'otf']);

function openFile(fp, pane = 1) {
  if (!fp) return;
  onboardMark('file'); hideForcedStartPage();
  const ext = fp.split('.').pop()?.toLowerCase();
  if (IMAGE_EXTS.has(ext))  { openImageViewer(fp); return; }
  if (BINARY_EXTS.has(ext)) { notify(`İkili dosya açılamaz: ${baseName(fp)}`, 'info'); return; }
  localStorage.setItem('codev-last-file', fp);
  if (pane === 2) { if (openTabs2.has(fp)) { switchTab2(fp); return; } }
  else            { if (openTabs.has(fp))  { switchTab(fp);  return; } }
  wsSend({ type: 'open_file', path: fp, pane });
}
// Dosyayı aç ve satıra git (sohbet bağlantıları, notlar, arama sonuçları).
function openAt(fp, line, col = 1) {
  const go = () => {
    const m = editor?.getModel(); if (!m) return;
    const ln = Math.min(Math.max(1, line | 0), m.getLineCount());
    editor.revealLineInCenter(ln); editor.setPosition({ lineNumber: ln, column: col }); editor.focus();
  };
  if (activeTab === fp && editor.getModel()) { go(); return; }
  openFile(fp);
  waitFor(() => activeTab === fp && docIds.get(fp) && CodevYjs.isSynced(docIds.get(fp)), go);
}
function waitFor(cond, fn, ms = 5000) {
  const t0 = Date.now();
  const tick = () => { if (cond()) fn(); else if (Date.now() - t0 < ms) setTimeout(tick, 60); };
  tick();
}

function openImageViewer(fp) {
  document.getElementById('editor-container').style.display = 'none';
  document.getElementById('editor-welcome').style.display = 'none';
  document.getElementById('diff-container').style.display = 'none';
  const viewer = document.getElementById('image-viewer');
  if (viewer) {
    viewer.style.display = 'flex';
    viewer.innerHTML = `
      <img src="${esc(rawUrl(fp))}" class="image-view" alt="${esc(fp)}" onerror="this.style.display='none';this.nextElementSibling.style.display=''">
      <div style="display:none;padding:20px;color:var(--red)">Resim yüklenemedi</div>
      <div style="font-size:11px;color:var(--text2);font-family:var(--font-mono);margin-top:8px">${esc(baseName(fp))}</div>
      <button class="btn" onclick="window.open(${jsq(rawUrl(fp))},'_blank','noopener')" style="margin-top:8px">Tam boyut ↗</button>`;
  }
  activeTab = fp;
  document.getElementById('stat-file').textContent = fp;
  document.getElementById('stat-lang').textContent = 'Resim';
}

function modelFor(fp) {
  const uri = monaco.Uri.parse('file:///' + fp.replace(/\\/g, '/'));
  const m = monaco.editor.getModel(uri) || monaco.editor.createModel('', detectLang(fp), uri);
  // Paylaşılan metin her zaman "\n" kullanır (dosyanın CRLF'i sunucuda korunur).
  // Monaco Windows'ta yeni modelleri CRLF açar; eşit kalmaları için LF'e sabitle.
  if (m.getEOL() !== '\n') m.setEOL(monaco.editor.EndOfLineSequence.LF);
  m.updateOptions({ tabSize: prefs.tabSize });
  return m;
}
function pathOfDoc(docId) { for (const [fp, id] of docIds) if (id === docId) return fp; return null; }

function markModified(fp) {
  if (followingUser) stopFollowing();   // kendi yazdığında takip biter
  if (fp === activeTab) setSaveStatus('pending');
  const tab = openTabs.get(fp) || openTabs2.get(fp);
  if (tab && !tab.modified) { tab.modified = true; pendingModified.add(fp); updateTabEl(fp); }
}
function clearModified(fp) {
  [openTabs.get(fp), openTabs2.get(fp)].forEach(t => { if (t) t.modified = false; });
  pendingModified.delete(fp); updateTabEl(fp);
}
let saveStatusTimer = null;
function setSaveStatus(state, ts) {
  const el = document.getElementById('stat-save'); if (!el) return;
  clearTimeout(saveStatusTimer);
  if (state === 'pending') { el.textContent = '● kaydediliyor…'; el.className = 'stat save-pending'; }
  else if (state === 'saved') {
    el.textContent = '✓ diske yazıldı'; el.className = 'stat save-ok';
    el.title = 'Son yazma: ' + new Date(ts || Date.now()).toLocaleTimeString();
    saveStatusTimer = setTimeout(() => { el.textContent = '✓'; }, 2500);
  } else { el.textContent = ''; el.className = 'stat'; }
}

// Sunucu paylaşılan bir belgeyi açtı (veya yeniden bağlantıdan sonra yeniden açtı).
function onDocOpen(msg) {
  const fp = msg.path, pane = msg.pane || 1;
  const reopen = docIds.get(fp) === msg.docId && CodevYjs.isOpen(msg.docId);
  const model = modelFor(fp);
  docIds.set(fp, msg.docId);
  CodevYjs.docOpened({
    docId: msg.docId, epoch: msg.epoch, model,
    onLocalChange: () => markModified(fp),
    onRebased: () => notify('Sunucu yeniden başlatıldı; çevrimdışı değişiklikleriniz uygulandı', 'info'),
    onSynced: () => decorateComments(fp),
  });
  if (!followSubs.has(msg.docId)) followSubs.set(msg.docId, CodevYjs.onAwareness(msg.docId, () => followTick(msg.docId)));
  const shownInPane = pane === 2 ? openTabs2.has(fp) : openTabs.has(fp);
  if (reopen && shownInPane) { [editor, editor2].forEach(ed => { if (ed && ed.getModel() === model) CodevYjs.refreshEditor(ed); }); return; }
  const lang = detectLang(fp);

  if (pane === 2 && splitEnabled && editor2) {
    if (!openTabs2.has(fp)) openTabs2.set(fp, { modified: false, lang, docId: msg.docId });
    addTabEl(fp, 2);
    editor2.setModel(model);
    switchTab2(fp);
    return;
  }

  if (!openTabs.has(fp)) openTabs.set(fp, { modified: false, lang, docId: msg.docId });
  if (msg.eol) openTabs.get(fp).eol = msg.eol;
  addTabEl(fp, 1);
  editor.setModel(model);
  switchTab(fp);
  registerSnippetsForLang(lang);
}

// Dosya açıkken yeniden adlandırıldı veya silindi.
function onDocClosed(msg) {
  const fp = pathOfDoc(msg.docId) || msg.path;
  if (!fp) return;
  forgetDoc(fp, true);
  if (openTabs.has(fp)) { openTabs.get(fp).modified = false; closeTab(fp, true); }
  if (openTabs2.has(fp)) closeTab2(fp);
  notify(`${baseName(fp)} ${msg.reason === 'deleted' ? 'silindi' : 'taşındı'}`, 'info');
}

// Belgeyi paylaşmayı bırak ve modelini at (hiçbir bölme göstermiyorsa).
function forgetDoc(fp, serverClosed = false) {
  const id = docIds.get(fp);
  if (!id) return;
  if (!serverClosed) wsSend({ type: 'close_file', docId: id });
  followSubs.get(id)?.(); followSubs.delete(id);
  CodevYjs.closeDoc(id);
  docIds.delete(fp);
}

// ── Takip modu ────────────────────────────────
// Takip edilen kişinin dosyası açılır ve imleci görünür tutulur.
function followTick(docId) {
  if (!followingUser || docIds.get(activeTab) !== docId) return;
  const pos = CodevYjs.cursorOf(docId, followingUser);
  if (pos) editor.revealLineInCenterIfOutsideViewport(pos.lineNumber);
}
function startFollowing(userId, name, file) {
  if (userId === myId) return;
  followingUser = userId;
  const u = remoteUsers.get(userId);
  const f = file || u?.activeFile;
  if (f && f !== activeTab) openFile(f);
  else if (docIds.get(activeTab)) followTick(docIds.get(activeTab));
  const fb = document.getElementById('follow-banner');
  if (fb) { fb.style.display = ''; fb.style.setProperty('--follow-color', safeColor(u?.color)); document.getElementById('follow-text').textContent = `👁 ${name || u?.name || ''} takip ediliyor — yazdığınızda takip biter`; }
  updateUsersUI();
}
function stopFollowing(quiet) {
  if (!followingUser) return;
  const u = remoteUsers.get(followingUser);
  followingUser = null;
  const fb = document.getElementById('follow-banner'); if (fb) fb.style.display = 'none';
  if (!quiet) notify(`${u?.name || ''} takibi bırakıldı`, 'info');
  updateUsersUI();
}
function toggleFollow(userId, name) {
  onboardMark('follow');
  if (followingUser === userId) stopFollowing();
  else { startFollowing(userId, name); notify(`${name} takip ediliyor`, 'info'); }
}
function summonAll() {
  if (!myIsHost) { notify('Bunu yalnızca host yapabilir', 'error'); return; }
  wsSend({ type: 'summon' }); notify('📣 Herkes sizi izliyor', 'success');
}
// Bir kişinin imlecine git (dosyasını aç, imleç satırını göster).
function goToUser(userId) {
  const u = remoteUsers.get(userId); if (!u?.activeFile) { notify('Bu kişi şu an bir dosyada değil', 'info'); return; }
  const reveal = () => { const pos = CodevYjs.cursorOf(docIds.get(u.activeFile), userId); if (pos) { editor.revealLineInCenter(pos.lineNumber); editor.setPosition(pos); editor.focus(); } };
  if (activeTab === u.activeFile) reveal();
  else { openFile(u.activeFile); waitFor(() => activeTab === u.activeFile && CodevYjs.isSynced(docIds.get(u.activeFile)) && CodevYjs.cursorOf(docIds.get(u.activeFile), userId), reveal, 4000); }
}

function switchTab(fp) {
  activeTab = fp;
  const uri = monaco.Uri.parse('file:///' + fp.replace(/\\/g, '/'));
  const model = monaco.editor.getModel(uri);
  if (model) { editor.setModel(model); CodevYjs.refreshEditor(editor); }
  document.querySelectorAll('.tab[data-pane="1"]').forEach(t => t.classList.toggle('active', t.dataset.path === fp));
  document.querySelector(`.tab[data-pane="1"][data-path="${CSS.escape(fp)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  document.querySelectorAll('.tree-item').forEach(t => t.classList.toggle('active', t.dataset.path === fp));
  const tab = openTabs.get(fp);
  document.getElementById('stat-file').textContent = fp;
  document.getElementById('stat-lang').textContent = langLabel(tab?.lang);
  const se = document.getElementById('stat-eol'); if (se) se.textContent = tab?.eol || 'LF';
  document.getElementById('editor-container').style.display = 'block';
  document.getElementById('editor-welcome').style.display = 'none';
  document.getElementById('diff-container').style.display = 'none';
  const iv = document.getElementById('image-viewer'); if (iv) iv.style.display = 'none';
  setSaveStatus(tab?.modified ? 'pending' : '');
  wsSend({ type: 'user_focus', file: fp });
  loadVersionHistory(fp);
  if (showingDiff) closeDiff();
  renderComments();
  updateBreadcrumb(editor.getPosition()?.lineNumber || 1);
  localStorage.setItem('codev-last-file', fp);
}

function switchTab2(fp) {
  activeTab2 = fp;
  const uri = monaco.Uri.parse('file:///' + fp.replace(/\\/g, '/'));
  const model = monaco.editor.getModel(uri);
  if (model && editor2) { editor2.setModel(model); CodevYjs.refreshEditor(editor2); }
  document.querySelectorAll('.tab[data-pane="2"]').forEach(t => t.classList.toggle('active', t.dataset.path === fp));
}

// Açık dosyalar sunucudaki paylaşılan belgeyle eşit tutulur (diskte yapılan
// değişiklikler de oradan gelir); burada yeniden yüklenecek bir şey yok.
function reloadIfOpen() {}

// ── Sekmeler ──────────────────────────────────
// Sekme genişliği: bir sekmenin sağ kenarını sürükleyin (hepsi için, hatırlanır).
const TAB_W_MIN = 80, TAB_W_MAX = 480;
function setTabWidth(w) {
  if (!w) { document.documentElement.style.removeProperty('--tab-width'); localStorage.removeItem('codev-tab-width'); return; }
  w = Math.round(Math.min(TAB_W_MAX, Math.max(TAB_W_MIN, w)));
  document.documentElement.style.setProperty('--tab-width', w + 'px'); localStorage.setItem('codev-tab-width', String(w));
}
{ const w = parseInt(localStorage.getItem('codev-tab-width')); if (w) setTabWidth(w); }
document.addEventListener('mousedown', e => {
  if (!e.target.classList?.contains('tab-resize')) return;
  e.preventDefault(); e.stopPropagation();
  const tab = e.target.closest('.tab'); const startX = e.clientX, startW = tab.getBoundingClientRect().width;
  document.body.classList.add('tab-resizing');
  const move = ev => setTabWidth(startW + ev.clientX - startX);
  const up = () => { document.body.classList.remove('tab-resizing'); document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
  document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
}, true);
document.addEventListener('dblclick', e => { if (e.target.classList?.contains('tab-resize')) { e.stopPropagation(); setTabWidth(0); } }, true);
document.addEventListener('click', e => { if (e.target.classList?.contains('tab-resize')) e.stopPropagation(); }, true);

function addTabEl(fp, pane = 1) {
  const bar = document.getElementById(pane === 2 ? 'tabs-bar-2' : 'tabs-bar'); if (!bar) return;
  if (bar.querySelector(`.tab[data-path="${CSS.escape(fp)}"]`)) return;
  const t = document.createElement('div'); t.className = 'tab'; t.dataset.path = fp; t.dataset.pane = String(pane);
  t.title = fp;
  const name = baseName(fp);
  t.innerHTML = `<span class="tab-label">${fileIcon(name.split('.').pop())} ${esc(name)}</span><span class="tab-presence"></span><span class="tab-x" title="Kapat (Ctrl+W)">×</span><span class="tab-resize" title="Sekme genişliği (çift tık: sıfırla)"></span>`;
  t.addEventListener('click', e => { if (!e.target.classList.contains('tab-x')) (pane === 2 ? switchTab2 : switchTab)(fp); });
  t.addEventListener('auxclick', e => { if (e.button === 1) { e.preventDefault(); (pane === 2 ? closeTab2 : closeTab)(fp); } });
  t.querySelector('.tab-x').addEventListener('click', e => { e.stopPropagation(); (pane === 2 ? closeTab2 : closeTab)(fp); });
  bar.appendChild(t);
  updateTreePresence();
}
function addTabEl2(fp) { addTabEl(fp, 2); }
function updateTabEl(fp) {
  const m = !!(openTabs.get(fp)?.modified || openTabs2.get(fp)?.modified);
  document.querySelectorAll(`.tab[data-path="${CSS.escape(fp)}"]`).forEach(t => t.classList.toggle('modified', m));
}
// Değişiklikler birkaç saniye içinde diske kendiliğinden yazılır; sekmeyi
// kapatmak hiçbir şeyi silmez. Yalnızca çevrimdışıyken gönderilmemiş yazı varsa sor.
function closeTab(fp, force = false) {
  const tab = openTabs.get(fp);
  if (!force && tab?.modified && ws?.readyState !== 1 && !openTabs2.has(fp)) {
    if (!confirm(`"${baseName(fp)}" dosyasında henüz sunucuya ulaşmamış değişiklikler var (bağlantı yok).\n\nYine de kapatılsın mı? Bu değişiklikler kaybolur.`)) return;
  }
  openTabs.delete(fp);
  pendingModified.delete(fp);
  document.querySelector(`.tab[data-path="${CSS.escape(fp)}"][data-pane="1"]`)?.remove();
  if (!openTabs2.has(fp)) {
    forgetDoc(fp);
    monaco.editor.getModel(monaco.Uri.parse('file:///' + fp.replace(/\\/g, '/')))?.dispose();
  }
  if (activeTab === fp) {
    const rem = [...openTabs.keys()];
    if (rem.length) switchTab(rem[rem.length - 1]);
    else {
      activeTab = null;
      if (showingDiff) closeDiff();
      document.getElementById('editor-welcome').style.display = 'flex';
      document.getElementById('editor-container').style.display = 'none';
      document.getElementById('stat-file').textContent = 'Açık dosya yok';
      const bc = document.getElementById('breadcrumb'); if (bc) bc.style.display = 'none';
      setSaveStatus('');
      localStorage.removeItem('codev-last-file');
      wsSend({ type: 'user_focus', file: null });
      renderComments();
    }
  }
}
function closeTab2(fp) {
  openTabs2.delete(fp);
  if (!openTabs.has(fp)) {
    if (editor2 && editor2.getModel()?.uri.toString() === monaco.Uri.parse('file:///' + fp.replace(/\\/g, '/')).toString()) editor2.setModel(null);
    forgetDoc(fp);
    monaco.editor.getModel(monaco.Uri.parse('file:///' + fp.replace(/\\/g, '/')))?.dispose();
  }
  document.querySelector(`.tab[data-path="${CSS.escape(fp)}"][data-pane="2"]`)?.remove();
  if (activeTab2 === fp) {
    const rem = [...openTabs2.keys()];
    if (rem.length) switchTab2(rem[rem.length - 1]);
    else { activeTab2 = null; if (editor2) editor2.setModel(null); }
  }
}
function closeActiveTab() { if (activeTab) closeTab(activeTab); }

// ── Bölünmüş editör ───────────────────────────
function toggleSplitEditor(enable) {
  splitEnabled = enable;
  const chk = document.getElementById('split-chk'); if (chk) chk.checked = enable;
  const divider = document.getElementById('split-divider');
  const pane2 = document.getElementById('pane-secondary');
  const bar2 = document.getElementById('tabs-bar-2');
  if (divider) divider.style.display = enable ? '' : 'none';
  if (pane2)   pane2.style.display = enable ? 'flex' : 'none';
  if (bar2)    bar2.style.display = enable ? 'flex' : 'none';

  if (enable && !editor2) {
    const container = document.getElementById('editor-container-2');
    if (container) {
      container.style.display = 'block';
      editor2 = monaco.editor.create(container, {
        theme: 'codev-active', ...editorOptions(),
        automaticLayout: true, minimap: { enabled: false },
        scrollBeyondLastLine: false, insertSpaces: true, formatOnPaste: false, glyphMargin: true,
      });
      setupEditorEvents(editor2, 2);
      CodevYjs.installKeys(editor2);
      // Boş bölme: ilk açıldığında etkin dosyayı göster.
      if (activeTab && openTabs.has(activeTab)) { openTabs2.set(activeTab, { ...openTabs.get(activeTab) }); addTabEl(activeTab, 2); switchTab2(activeTab); }
    }
  }
  if (!enable) {
    [...openTabs2.keys()].forEach(fp => { if (!openTabs.has(fp)) forgetDoc(fp); });
    activeTab2 = null; openTabs2.clear();
    if (editor2) editor2.setModel(null);
    if (bar2) bar2.innerHTML = '';
    const p = document.getElementById('pane-primary'); if (p) { p.style.flex = ''; p.style.width = ''; }
  }
}

// ── Kaydet ────────────────────────────────────
// Değişiklikler zaten otomatik yazılır; Ctrl+S ayrıca geçmişe bir sürüm ekler
// (ve açıksa önce biçimlendirir).
async function saveFile() {
  if (!activeTab || !docIds.get(activeTab)) return;
  if (!myCanEdit) { notify('Yalnızca izleme izniniz var', 'error'); return; }
  if (prefs.formatOnSave) { try { await formatDocument(true); } catch {} }
  wsSend({ type: 'save', path: activeTab, docId: docIds.get(activeTab) });
}

// ── Biçimlendir ───────────────────────────────
async function formatDocument(silent = false) {
  if (!activeTab || !editor.getModel()) return;
  if (!myCanEdit) { if (!silent) notify('Yalnızca izleme izniniz var', 'error'); return; }
  const tab = openTabs.get(activeTab);
  const content = editor.getModel().getValue();
  const sf = document.getElementById('stat-fmt'); if (sf) sf.textContent = '⟳';
  try {
    const r = await apiFetch('/api/format', { method: 'POST', body: JSON.stringify({ content, language: tab?.lang, filePath: activeTab }) });
    const d = await r.json();
    if (d.error && !silent) notify('Biçimlendirme: ' + d.error.split('\n')[0], 'error');
    if (d.formatted && d.formatted !== content) {
      const model = editor.getModel();
      if (model.getValue() !== content) { if (sf) sf.textContent = ''; return; }   // bu arada biri yazdı
      const pos = editor.getPosition(); const scroll = editor.getScrollTop();
      // Tek ve en küçük düzenleme (baş ve son aynı kalır): başkalarının imleçleri yerinde kalır,
      // değişiklik paylaşılan belgeyle herkese gider.
      const cur = model.getValue(), next = d.formatted;
      let a = 0; while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
      let b = 0; while (b < cur.length - a && b < next.length - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++;
      const sp = model.getPositionAt(a), ep = model.getPositionAt(cur.length - b);
      model.pushEditOperations([], [{ range: new monaco.Range(sp.lineNumber, sp.column, ep.lineNumber, ep.column), text: next.slice(a, next.length - b) }], () => null);
      if (pos) editor.setPosition(pos); editor.setScrollTop(scroll);
      if (sf) { sf.textContent = '✓ biçimlendi'; setTimeout(() => sf.textContent = '', 1500); }
    } else { if (sf) sf.textContent = ''; }
  } catch { if (sf) sf.textContent = ''; if (!silent) notify('Biçimlendirici kullanılamıyor', 'error'); }
}

// ── Uzak imleçler ─────────────────────────────
// Ortak çalışma paketi Yjs farkındalığından çizer (kişinin renginde ad etiketi).
function clearUserDecors() {}

// ── Kod parçacıkları ──────────────────────────
async function registerSnippetsForLang(lang) {
  if (!lang || lang === 'plaintext' || registeredSnippetLangs.has(lang)) return;
  registeredSnippetLangs.add(lang);
  try {
    const r = await apiFetch(`/api/snippets/${lang}`); const snippets = await r.json();
    if (!Array.isArray(snippets) || !snippets.length) return;
    monaco.languages.registerCompletionItemProvider(lang, { provideCompletionItems(model, position) {
      const w = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, w.startColumn, position.lineNumber, w.endColumn);
      return { suggestions: snippets.map(s => ({ label: s.prefix, kind: monaco.languages.CompletionItemKind.Snippet, documentation: s.desc, insertText: s.body.replace(/\$(\d+)/g, '${$1:}'), insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, detail: s.desc || s.prefix, range })) };
    } });
  } catch {}
}

// ── Katılımcılar ──────────────────────────────
function safeColor(c) { return /^#[0-9a-f]{3,8}$|^hsl\(\s*\d+(\.\d+)?\s*,\s*\d+(\.\d+)?%\s*,\s*\d+(\.\d+)?%\s*\)$/i.test(String(c || '')) ? c : '#888'; }
function allUsers() { return [{ id: myId, name: myName, color: myColor, isMe: true, isHost: myIsHost, canEdit: myCanEdit, activeFile: activeTab }, ...remoteUsers.values()]; }
function updateUsersUI() {
  const all = allUsers();
  const bar = document.getElementById('users-bar');
  if (bar) {
    bar.innerHTML = '';
    all.slice(0, 8).forEach(u => {
      const av = document.createElement('button');
      av.className = 'u-avatar' + (u.isHost ? ' host' : '') + (followingUser === u.id ? ' following' : '') + (u.canEdit === false ? ' viewer' : '');
      av.style.background = safeColor(u.color);
      av.dataset.tip = u.name + (u.isMe ? ' (siz)' : '') + (u.isHost ? ' · host' : '') + (u.canEdit === false ? ' · izleyici' : '') + (u.activeFile ? ' · ' + baseName(u.activeFile) : '') + (u.isMe ? '' : ' — tıklayın');
      av.textContent = (u.name || '?')[0].toUpperCase();
      if (!u.isMe) av.addEventListener('click', e => { e.stopPropagation(); showUserMenu(u.id, av); });
      bar.appendChild(av);
    });
    if (all.length > 8) bar.insertAdjacentHTML('beforeend', `<span class="u-more">+${all.length - 8}</span>`);
  }
  const list = document.getElementById('users-list');
  if (list) {
    list.innerHTML = '';
    all.forEach(u => {
      const el = document.createElement('div'); el.className = 'online-u' + (u.isMe ? ' me' : '');
      el.innerHTML = `<div class="online-dot" style="background:${safeColor(u.color)}"></div>
        <div class="online-main"><span class="online-name">${esc(u.name)}${u.isMe ? ' <small>(siz)</small>' : ''}${u.isHost ? ` <span class="host-ic" data-tip="Host">${icon('crown')}</span>` : ''}${u.canEdit === false ? ` <span class="view-ic" data-tip="Yalnızca izliyor">${icon('eye')}</span>` : ''}</span>
        ${u.activeFile ? `<span class="online-file" title="${esc(u.activeFile)}">${esc(baseName(u.activeFile))}</span>` : ''}</div>
        ${!u.isMe ? `<button class="icon-btn follow-btn${followingUser === u.id ? ' on' : ''}" data-tip="${followingUser === u.id ? 'Takibi bırak' : 'Takip et: açtığı dosya sizde de açılır'}">${icon('target')}</button><button class="icon-btn menu-btn" data-tip="Seçenekler">${icon('more')}</button>` : ''}`;
      if (!u.isMe) {
        el.querySelector('.follow-btn').onclick = e => { e.stopPropagation(); toggleFollow(u.id, u.name); };
        el.querySelector('.menu-btn').onclick = e => { e.stopPropagation(); showUserMenu(u.id, e.currentTarget); };
        el.addEventListener('dblclick', () => goToUser(u.id));
      }
      list.appendChild(el);
    });
  }
  const su = document.getElementById('stat-users'); if (su) su.innerHTML = `${icon('users')} ${all.length}`;
  updatePresenceRibbon(all.map(u => safeColor(u.color)));
  updateTreePresence();
}
function showUserMenu(userId, anchor) {
  const u = remoteUsers.get(userId); if (!u) return;
  const m = document.getElementById('user-menu'); if (!m) return;
  const items = [
    [followingUser === userId ? 'Takibi bırak' : 'Takip et', () => toggleFollow(userId, u.name), false, '', 'target'],
    ['İmlecine git', () => goToUser(userId), !u.activeFile, '', 'pin'],
    ['Sohbette seslen', () => { switchRTab('chat'); const i = document.getElementById('chat-input'); if (i) { i.value += `@${u.name} `; i.focus(); } }, false, '', 'at'],
  ];
  if (myIsHost && !u.isHost) {
    items.push(null);
    items.push([u.canEdit === false ? 'Düzenleme izni ver' : 'Yalnızca izlesin', () => wsSend({ type: 'set_permission', userId, canEdit: u.canEdit === false }), false, '', u.canEdit === false ? 'edit' : 'eye']);
    items.push(['Oturumdan çıkar', () => { if (confirm(`${u.name} oturumdan çıkarılsın mı?`)) wsSend({ type: 'kick', userId }); }, false, 'danger', 'ban']);
  }
  m.innerHTML = `<div class="um-head"><span class="online-dot" style="background:${safeColor(u.color)}"></span>${esc(u.name)}${u.isHost ? ' ' + icon('crown') : ''}<small>${u.activeFile ? esc(baseName(u.activeFile)) : 'dosya açık değil'}</small></div>` +
    items.map((it, i) => it ? `<div class="ctx-item${it[3] ? ' ctx-danger' : ''}${it[2] ? ' disabled' : ''}" data-i="${i}">${it[4] ? icon(it[4]) : ''}<span>${esc(it[0])}</span></div>` : '<div class="ctx-sep"></div>').join('');
  m.querySelectorAll('.ctx-item').forEach(el => el.onclick = () => { const it = items[+el.dataset.i]; hideUserMenu(); if (!it[2]) it[1](); });
  const r = anchor.getBoundingClientRect();
  m.style.display = 'block';
  m.style.left = Math.min(r.left, window.innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = Math.min(r.bottom + 4, window.innerHeight - m.offsetHeight - 8) + 'px';
}
function hideUserMenu() { const m = document.getElementById('user-menu'); if (m) m.style.display = 'none'; }

// ── Sohbet ────────────────────────────────────
function setupChat() {
  const inp = document.getElementById('chat-input'); if (!inp) return;
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      const text = inp.value.trim();
      if (!text) return;
      if (wsSend({ type: 'chat', text })) { inp.value = ''; onboardMark('chat'); }
      else notify('Bağlantı yok; mesaj gönderilemedi', 'error');
    }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && chatVisible()) clearChatUnread(); });
}
function chatVisible() { return document.getElementById('rp-chat')?.classList.contains('active') && !document.hidden; }
function clearChatUnread() { chatUnread = 0; const b = document.getElementById('chat-badge'); if (b) b.style.display = 'none'; document.title = document.title.replace(/^\(\d+\) /, ''); }
function bumpChatUnread() {
  chatUnread++;
  const b = document.getElementById('chat-badge'); if (b) { b.textContent = chatUnread > 99 ? '99+' : chatUnread; b.style.display = ''; }
  document.title = `(${chatUnread}) ` + document.title.replace(/^\(\d+\) /, '');
}
// Sohbet metni: güvenli biçimlendirme (önce kaçış, sonra bağlantılar).
function formatChat(text) {
  const parts = String(text).split(/```/);
  return parts.map((p, i) => {
    if (i % 2 === 1) {
      const nl = p.indexOf('\n'); const lang = nl > 0 && /^[\w+#.-]{1,20}$/.test(p.slice(0, nl).trim()) ? p.slice(0, nl).trim() : '';
      const code = lang ? p.slice(nl + 1) : p.replace(/^\n/, '');
      return `<pre class="chat-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(code.replace(/\n$/, ''))}</code></pre>`;
    }
    let h = esc(p);
    h = h.replace(/`([^`\n]{1,200})`/g, '<code>$1</code>');
    h = h.replace(/\bhttps?:\/\/[^\s<>"')]+/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
    // dosya.js:12 veya yol/dosya.ts:3-9 → dosyayı o satırda açan bağlantı
    h = h.replace(/(^|[\s(>])(@?[\w./-]*[\w-]\.[A-Za-z0-9]{1,10}):(\d{1,6})(?:-(\d{1,6}))?(?![\w/])/g, (m, pre, f, l, l2) =>
      `${pre}<a href="#" class="chat-file" data-file="${f}" data-line="${l}">${f}:${l}${l2 ? '-' + l2 : ''}</a>`);
    if (myName) {
      const re = new RegExp('@' + myName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/&/g, '&amp;') + '(?![\\w])', 'gi');
      h = h.replace(re, s => `<span class="mention-me">${s}</span>`);
    }
    return h.replace(/\n/g, '<br>');
  }).join('');
}
function appendChat(msg, scroll, history = false) {
  const box = document.getElementById('chat-msgs'); if (!box) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  const el = document.createElement('div'); el.className = 'chat-msg' + (msg.userId === myId ? ' mine' : '');
  const time = new Date(msg.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const prev = box.lastElementChild;
  const grouped = prev?.dataset.user === msg.userId && msg.ts - (+prev.dataset.ts || 0) < 120000;
  el.dataset.user = msg.userId || ''; el.dataset.ts = msg.ts;
  el.innerHTML = (grouped ? '' : `<div class="chat-msg-hdr"><span class="chat-msg-name" style="color:${safeColor(msg.color)}">${esc(msg.name)}</span><span class="chat-msg-time">${time}</span></div>`) + `<div class="chat-msg-text">${formatChat(msg.text)}</div>`;
  if (grouped) el.classList.add('grouped');
  el.querySelectorAll('a.chat-file').forEach(a => a.onclick = e => { e.preventDefault(); openAt(a.dataset.file, +a.dataset.line); });
  box.appendChild(el);
  while (box.children.length > 400) box.firstElementChild.remove();
  if (scroll && (near || msg.userId === myId)) box.scrollTop = box.scrollHeight;
  if (history || msg.userId === myId) return;
  const mentioned = !!el.querySelector('.mention-me');
  if (!chatVisible()) {
    bumpChatUnread();
    if (mentioned || document.getElementById('rp-chat')?.classList.contains('active') === false) notify(`💬 ${msg.name}: ${String(msg.text).slice(0, 60)}`, mentioned ? 'success' : 'info');
  }
}
function sysChat(text) {
  const box = document.getElementById('chat-msgs'); if (!box) return;
  const el = document.createElement('div'); el.className = 'chat-sys'; el.textContent = text;
  box.appendChild(el); box.scrollTop = box.scrollHeight;
}
function shareSelectionToChat() {
  const ed = [editor, editor2].find(e => e?.hasTextFocus()) || editor;
  const m = ed?.getModel(); const s = ed?.getSelection();
  const fp = ed === editor2 ? activeTab2 : activeTab;
  if (!m || !s || !fp) { notify('Önce bir dosyada kod seçin', 'info'); return; }
  let code = s.isEmpty() ? m.getLineContent(s.startLineNumber) : m.getValueInRange(s);
  if (code.length > 1700) code = code.slice(0, 1700) + '\n…';
  const range = s.startLineNumber === s.endLineNumber ? `${s.startLineNumber}` : `${s.startLineNumber}-${s.endLineNumber}`;
  const lang = (openTabs.get(fp) || openTabs2.get(fp))?.lang || '';
  if (wsSend({ type: 'chat', text: `${fp}:${range}\n\`\`\`${lang === 'plaintext' ? '' : lang}\n${code}\n\`\`\`` })) { switchRTab('chat'); notify('Seçim sohbette paylaşıldı', 'success'); }
}
function shareLocationToChat() {
  if (!activeTab) { notify('Açık dosya yok', 'info'); return; }
  const inp = document.getElementById('chat-input'); if (!inp) return;
  switchRTab('chat');
  inp.value += (inp.value && !/\s$/.test(inp.value) ? ' ' : '') + `${activeTab}:${editor.getPosition()?.lineNumber || 1} `;
  inp.focus();
}

// ── Notlar — herkes görür, dosya+satıra gider ──
let commentTargetLine = null;
function addCommentAtCursor() {
  if (!activeTab || !editor.getModel()) { notify('Not eklemek için bir dosya açın', 'info'); return; }
  commentTargetLine = editor.getPosition()?.lineNumber;
  const li = document.getElementById('comment-line-info'); if (li) li.textContent = `Satır ${commentTargetLine} — ${baseName(activeTab)}`;
  const ct = document.getElementById('comment-text'); if (ct) ct.value = '';
  showModal('comment-modal'); setTimeout(() => document.getElementById('comment-text')?.focus(), 50);
}
function submitComment() {
  onboardMark('note');
  const text = document.getElementById('comment-text')?.value.trim();
  if (!text || !commentTargetLine || !activeTab) return;
  wsSend({ type: 'comment', path: activeTab, line: commentTargetLine, text });
  closeModal('comment-modal');
  switchSTab('comments');
}

// Notlar satırını izler: belge eşitlenince her nota bir model süslemesi verilir,
// listede süslemenin şu anki satırı gösterilir.
const commentDecos = new Map(); // not id -> { model, id }
function commentLine(c) {
  const d = commentDecos.get(c.id);
  if (d && !d.model.isDisposed()) { const r = d.model.getDecorationRange(d.id); if (r) return r.startLineNumber; }
  return c.line;
}
function dropDeco(id) {
  const d = commentDecos.get(id);
  if (d && !d.model.isDisposed()) d.model.deltaDecorations([d.id], []);
  commentDecos.delete(id);
}
function decorateComments(fp) {
  const id = docIds.get(fp); if (!id || !CodevYjs.isSynced(id)) return;
  const model = monaco.editor.getModel(monaco.Uri.parse('file:///' + fp.replace(/\\/g, '/'))); if (!model) return;
  comments.filter(c => c.path === fp && !c.parentId).forEach(c => {
    const d = commentDecos.get(c.id);
    if (c.resolved) { if (d) dropDeco(c.id); return; }
    if (d && d.model === model && !model.isDisposed()) return;
    const line = Math.min(Math.max(1, c.line | 0), model.getLineCount());
    const replies = comments.filter(x => x.parentId === c.id).length;
    const [decoId] = model.deltaDecorations([], [{ range: new monaco.Range(line, 1, line, 1), options: {
      stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges, glyphMarginClassName: 'comment-glyph',
      glyphMarginHoverMessage: { value: `**${mdEsc(c.name)}**: ${mdEsc(c.text)}${replies ? `\n\n_${replies} yanıt — Notlar panelinde_` : ''}` },
      overviewRuler: { color: '#fbbf24', position: monaco.editor.OverviewRulerLane.Left } } }]);
    commentDecos.set(c.id, { model, id: decoId });
  });
  renderComments();
}
function mdEsc(s) { return String(s ?? '').replace(/[\\`*_{}\[\]()#+\-.!<>|]/g, '\\$&'); }
function receiveComment(msg, showNotif = true) {
  const { type, ...data } = msg;
  const known = comments.find(c => c.id === data.id);
  if (known) {
    // Canlı süslemesi yoksa sunucudaki satır daha yeni.
    const d = commentDecos.get(data.id);
    const keepLine = d && !d.model.isDisposed();
    Object.assign(known, data, keepLine ? { line: known.line } : {});
    if (!keepLine) commentDecos.delete(data.id);
    if (known.resolved) dropDeco(known.id);
  } else comments.push(data);
  decorateComments(data.path);
  renderComments();
  if (!known && showNotif && data.userId !== myId) notify(`📝 ${data.name}: ${String(data.text).slice(0, 50)}`, 'info');
}
function removeComments(ids) {
  ids.forEach(id => { dropDeco(id); const i = comments.findIndex(c => c.id === id); if (i >= 0) comments.splice(i, 1); });
  renderComments();
}
function resolveComment(id, v) { wsSend({ type: 'comment_resolve', id, resolved: v }); }
function deleteComment(id) { if (confirm('Not (ve yanıtları) silinsin mi?')) wsSend({ type: 'comment_delete', id }); }
function replyComment(id) {
  const box = document.querySelector(`.note[data-id="${CSS.escape(id)}"] .note-reply`); if (!box) return;
  box.style.display = ''; box.querySelector('textarea').focus();
}
function sendReply(id) {
  const c = comments.find(x => x.id === id); if (!c) return;
  const ta = document.querySelector(`.note[data-id="${CSS.escape(id)}"] .note-reply textarea`);
  const text = ta?.value.trim(); if (!text) return;
  wsSend({ type: 'comment', path: c.path, parentId: id, text }); ta.value = '';
}
function renderComments() {
  const list = document.getElementById('comments-list'); if (!list) return;
  const showAll = document.getElementById('notes-all-files')?.checked || !activeTab;
  const showResolved = document.getElementById('notes-show-resolved')?.checked;
  const tops = comments.filter(c => !c.parentId && (showAll || c.path === activeTab) && (showResolved || !c.resolved))
    .sort((a, b) => a.path === b.path ? commentLine(a) - commentLine(b) : a.path.localeCompare(b.path));
  const open = comments.filter(c => !c.parentId && !c.resolved).length;
  const nb = document.getElementById('notes-badge'); if (nb) { nb.textContent = open; nb.style.display = open ? '' : 'none'; }
  const t = ts => new Date(ts).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const one = (c, reply) => `<div class="note-hdr"><span class="note-name" style="color:${safeColor(c.color)}">${esc(c.name)}</span><span class="note-time">${t(c.ts)}</span>
      ${reply && c.canDelete ? `<button class="icon-btn" title="Sil" onclick="deleteComment(${jsq(c.id)})">🗑</button>` : ''}</div><div class="note-text">${formatChat(c.text)}</div>`;
  list.innerHTML = tops.length ? tops.map(c => {
    const replies = comments.filter(x => x.parentId === c.id).sort((a, b) => a.ts - b.ts);
    return `<div class="note${c.resolved ? ' resolved' : ''}" data-id="${esc(c.id)}">
      <div class="note-loc" onclick="goToComment(${jsq(c.id)})" title="Satıra git">${showAll ? esc(baseName(c.path)) + ' · ' : ''}Satır ${commentLine(c)}${c.resolved ? ` · ✓ çözüldü${c.resolvedBy ? ' (' + esc(c.resolvedBy) + ')' : ''}` : ''}</div>
      ${one(c, false)}
      ${replies.map(r => `<div class="note-r">${one(r, true)}</div>`).join('')}
      <div class="note-actions">
        <button class="btn" onclick="replyComment(${jsq(c.id)})">Yanıtla</button>
        <button class="btn" onclick="resolveComment(${jsq(c.id)},${!c.resolved})">${c.resolved ? 'Yeniden aç' : '✓ Çözüldü'}</button>
        ${c.canDelete ? `<button class="btn danger" onclick="deleteComment(${jsq(c.id)})">Sil</button>` : ''}
      </div>
      <div class="note-reply" style="display:none"><textarea class="field-input" rows="2" placeholder="Yanıt… (Ctrl+Enter)" onkeydown="if(event.key==='Enter'&&(event.ctrlKey||event.metaKey))sendReply(${jsq(c.id)})"></textarea><button class="btn primary" onclick="sendReply(${jsq(c.id)})">Gönder</button></div>
    </div>`;
  }).join('') : emptyState('note', activeTab && !showAll ? 'Bu dosyada not yok' : 'Henüz not yok', 'İmleç bir satırdayken <kbd>Ctrl</kbd>+<kbd>G</kbd> ile not bırakın. Herkes görür, yanıtlayabilir ve çözüldü olarak işaretleyebilir.', activeTab ? `<button class="btn" onclick="addCommentAtCursor()">${icon('notePlus')} Not ekle</button>` : '');
}
function goToComment(id) {
  const c = comments.find(x => x.id === id); if (!c) return;
  openAt(c.path, commentLine(c));
}

// ── Konum çubuğu ──────────────────────────────
function updateBreadcrumb(line) {
  if (!activeTab) return;
  const bc = document.getElementById('breadcrumb'); if (!bc) return;
  bc.style.display = 'flex';
  const parts = activeTab.split(/[/\\]/);
  bc.innerHTML = parts.map((p, i) => `<span class="${i === parts.length - 1 ? 'bc-last' : ''}">${esc(p)}</span>${i < parts.length - 1 ? '<span class="bc-sep">›</span>' : ''}`).join('') + `<span class="bc-line">:${line}</span>`;
}

// ── Git ───────────────────────────────────────
// Klasörde birden çok depo varsa seçili olan (çalışma alanına göre).
let gitRepo = '';
let gitCredResolve = null;
function gitUrl(url) { if (!gitRepo) return url; return url + (url.includes('?') ? '&' : '?') + 'repo=' + encodeURIComponent(gitRepo); }
// Git kimlik bilgisi iste; {username,password,remember} veya null döner.
function askGitCreds(info) {
  return new Promise(res => {
    if (gitCredResolve) gitCredResolve(null);
    gitCredResolve = res;
    const i = document.getElementById('git-cred-info'); if (i && info) i.textContent = info;
    const p = document.getElementById('git-cred-pass'); if (p) p.value = '';
    showModal('git-cred-modal'); setTimeout(() => document.getElementById('git-cred-user')?.focus(), 50);
  });
}
function gitCredSubmit(ok) {
  const r = gitCredResolve; gitCredResolve = null; closeModal('git-cred-modal'); if (!r) return;
  if (!ok) return r(null);
  r({ username: document.getElementById('git-cred-user').value.trim(), password: document.getElementById('git-cred-pass').value, remember: document.getElementById('git-cred-remember').checked });
  document.getElementById('git-cred-pass').value = '';
}
// Git API'sine POST; authRequired gelirse kimlik ister ve yeniden dener.
async function gitPost(url, body = {}) {
  let payload = { ...body };
  for (;;) {
    const r = await apiFetch(gitUrl(url), { method: 'POST', body: JSON.stringify(payload) });
    let d; try { d = await r.json(); } catch { d = { ok: false, error: 'HTTP ' + r.status }; }
    if (d.authRequired) {
      const c = await askGitCreds(payload.username ? 'Kimlik doğrulama başarısız. Tekrar deneyin.' : 'Uzak depo kullanıcı adı ve parola/token istiyor.');
      if (!c) return { ok: false, error: 'Kimlik doğrulama iptal edildi' };
      payload = { ...payload, ...c }; continue;
    }
    return d;
  }
}
async function gitGet(url) { const r = await apiFetch(gitUrl(url)); return r.json(); }
function gitSelectRepo(v) { gitRepo = v || ''; refreshGit(); }
let gitBusy = false;
async function refreshGit() {
  const panel = document.getElementById('git-panel'); if (!panel || gitBusy) return;
  gitBusy = true;
  try {
    const d = await gitGet('/api/git/status');
    if (d.notInstalled) { panel.innerHTML = `<div style="padding:10px;font-size:12px;color:var(--yellow)">⚠ ${esc(d.error || 'Git kurulu değil.')}<div style="margin-top:6px;color:var(--text2)">Kurulum:</div><code style="display:block;margin-top:2px;font-size:11px;color:var(--text1);user-select:all;white-space:pre-wrap">${esc(d.hint || '')}</code><div style="margin-top:6px"><a href="${esc(d.url || 'https://git-scm.com/downloads')}" target="_blank" rel="noopener" style="color:var(--accent)">git-scm.com</a> · <a href="#" onclick="refreshGit();return false" style="color:var(--accent)">Yenile</a></div></div>`; return; }
    if (d.notRepo && !gitRepo && d.candidates?.length > 1) {
      panel.innerHTML = `<div style="padding:10px;font-size:12px;color:var(--text2)">Bu klasörde birden fazla git deposu var:<div style="display:flex;flex-direction:column;gap:4px;margin-top:6px">${d.candidates.map(c => `<button class="btn" style="text-align:left" onclick="gitSelectRepo(${jsq(c)})">⎇ ${esc(c)}</button>`).join('')}</div></div>`; return;
    }
    if (!d.ok) {
      if (gitRepo && d.notRepo) { gitRepo = ''; gitBusy = false; return refreshGit(); }
      const sg = document.getElementById('stat-git'); if (sg) sg.textContent = '';
      panel.innerHTML = d.notRepo ? emptyState('git', 'Bu klasör bir git deposu değil', 'Git, değişikliklerinizin geçmişini tutar ve GitHub gibi yerlere göndermenizi sağlar. Bu klasörde başlatabilir ya da bir depoyu klonlayabilirsiniz.', `<button class="btn primary" onclick="gitInit()">${icon('plus')} Depo oluştur (git init)</button><button class="btn" onclick="showModal('clone-modal')">${icon('download')} Klonla</button>`) : emptyState('alert', 'Git hatası', esc(d.error || 'Bilinmeyen hata') + (errorHint(d.error) ? '<br><br>' + errorHint(d.error) : '')); return;
    }
    const sg = document.getElementById('stat-git'); if (sg) sg.innerHTML = `${icon('git')} ${esc(d.branch || '')}`;
    await renderGitPanel(d);
    if (gitRepo || (d.rootRel && d.rootRel !== '.')) { panel.insertAdjacentHTML('afterbegin', `<div style="padding:4px 10px;font-size:11px;color:var(--text2);display:flex;justify-content:space-between;align-items:center"><span title="${esc(d.root)}">Depo: ${esc(d.rootRel)}</span>${gitRepo ? `<a href="#" onclick="gitSelectRepo('');return false" style="color:var(--accent)">değiştir</a>` : ''}</div>`); }
  } catch (e) { panel.innerHTML = `<div style="padding:10px;font-size:12px;color:var(--red)">Git hatası: ${esc(e.message)}</div>`; }
  finally { gitBusy = false; }
}

async function renderGitPanel(s) {
  let stats = null; try { stats = await gitGet('/api/git/stats'); } catch {}
  const changed = [...(s.modified || []), ...(s.created || []), ...(s.deleted || []), ...(s.not_added || []), ...(s.staged || []), ...(s.conflicted || [])];
  const panel = document.getElementById('git-panel'); if (!panel) return;
  const draft = document.getElementById('commit-msg')?.value || '';
  panel.innerHTML = `
    <div class="git-stats-bar">
      <div class="git-stat-item"><span class="git-stat-num">${stats?.commits ?? '—'}</span><span class="git-stat-lbl">Commit</span></div>
      <div class="git-stat-item"><span class="git-stat-num">${stats?.branches ?? '—'}</span><span class="git-stat-lbl">Dal</span></div>
      <div class="git-stat-item"><span class="git-stat-num">${stats?.tags ?? '—'}</span><span class="git-stat-lbl">Etiket</span></div>
      <div class="git-stat-item"><span class="git-stat-num">${stats?.contributors?.length ?? '—'}</span><span class="git-stat-lbl">Yazar</span></div>
    </div>
    <div class="git-branch-row">
      <span class="git-branch-icon">${icon('git')}</span>
      <select id="git-branch-sel" class="git-branch-sel" onchange="gitCheckout(this.value)">
        ${((s.branches && s.branches.length) ? s.branches : [s.branch]).filter(Boolean).map(b => `<option value="${esc(b)}" ${b === s.branch ? 'selected' : ''}>${esc(b)}</option>`).join('')}
      </select>
      <span style="font-size:10px;color:var(--text2);margin-left:auto" title="Gönderilecek / alınacak commit">${s.ahead ? `↑${s.ahead}` : ''}${s.behind ? `↓${s.behind}` : ''}</span>
    </div>
    <div class="git-actions-bar">
      <button class="btn" onclick="gitFetch()" data-tip="Uzak depodaki yenilikleri kontrol et (fetch)">${icon('refresh')}</button>
      <button class="btn" onclick="gitPull()" data-tip="Uzak depodan çek (pull)">↓ Çek</button>
      <button class="btn" onclick="gitPush()" data-tip="Uzak depoya gönder (push)">↑ Gönder</button>
      <button class="btn" onclick="gitStash()" data-tip="Değişiklikleri kenara koy (stash)">Kenara koy</button>
      <button class="btn" onclick="gitStashPop()" data-tip="Kenara konanları geri al (stash pop)">Geri al</button>
      <button class="btn" onclick="showBranchInput()" data-tip="Yeni dal oluştur">${icon('plus')} Dal</button>
    </div>
    <div style="padding:4px 8px;display:flex;gap:4px">
      <input class="field-input" id="git-search" placeholder="Commit ara..." value="${esc(gitSearchQuery)}" style="flex:1;padding:4px 7px;font-size:11px" oninput="gitSearchQuery=this.value;clearTimeout(window._gst);window._gst=setTimeout(loadGitLog,250)">
    </div>
    ${changed.length ? `
      <div class="git-section-title">Değişiklikler (${changed.length})<button class="btn" onclick="gitAddAll()" style="margin-left:auto;font-size:10px;padding:2px 7px">Hepsini hazırla</button></div>
      <div style="max-height:180px;overflow-y:auto">
        ${(s.staged || []).map(f => gitFEl(f, 'S', 'var(--green)', 'Hazırlandı')).join('')}
        ${(s.modified || []).map(f => gitFEl(f, 'M', 'var(--yellow)', 'Değişti')).join('')}
        ${(s.created || []).map(f => gitFEl(f, 'A', 'var(--green)', 'Eklendi')).join('')}
        ${(s.not_added || []).map(f => gitFEl(f, 'U', 'var(--text2)', 'İzlenmiyor')).join('')}
        ${(s.deleted || []).map(f => gitFEl(f, 'D', 'var(--red)', 'Silindi')).join('')}
        ${(s.conflicted || []).map(f => gitFEl(f, '!', 'var(--red)', 'Çakışma')).join('')}
      </div>
      <div class="git-commit-area">
        <textarea class="commit-input" id="commit-msg" rows="2" placeholder="Commit mesajı... (Ctrl+Enter)" onkeydown="if(event.key==='Enter'&&(event.ctrlKey||event.metaKey))gitCommit()">${esc(draft)}</textarea>
        <div style="display:flex;gap:4px">
          <button class="btn primary" onclick="gitCommit()" style="flex:1">Commit</button>
          <button class="btn" onclick="gitCommit(true)" title="Commit ve push">+ Gönder</button>
        </div>
      </div>` : `<div class="git-clean">${icon('checkCircle')} Her şey kaydedildi; bekleyen değişiklik yok.</div>`}
    <div class="git-section-title">Geçmiş</div>
    <div id="git-log" style="max-height:220px;overflow-y:auto"><div class="loading"><div class="spin"></div></div></div>`;
  loadGitLog();
}

function gitFEl(f, s, color, label) { return `<div class="git-file" onclick="gitFileDiff(${jsq(f)})" title="${esc(f)} — ${label} (tıklayın: farkı gör)"><span style="color:${color};font-weight:700;font-size:10px;width:12px;flex-shrink:0">${s}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1">${esc(f)}</span><div style="display:flex;gap:3px;flex-shrink:0"><button class="icon-btn" onclick="event.stopPropagation();openFile(${jsq(f)})" title="Dosyayı aç" style="font-size:10px">↗</button><button class="icon-btn" onclick="event.stopPropagation();gitDiscard(${jsq(f)})" title="Değişikliği geri al" style="font-size:10px;color:var(--red)">↩</button></div></div>`; }

async function loadGitLog() {
  const el = document.getElementById('git-log'); if (!el) return;
  const q = gitSearchQuery ? `&search=${encodeURIComponent(gitSearchQuery)}` : '';
  const d = await gitGet(`/api/git/log?limit=30${q}`);
  if (!d.ok || !d.commits.length) { el.innerHTML = '<div style="font-size:11px;color:var(--text2);padding:8px">Commit yok</div>'; return; }
  el.innerHTML = d.commits.map(c => `<div class="git-log-item" onclick="showCommitDiff(${jsq(c.hash)})" title="Değişiklikleri göster"><div style="display:flex;gap:6px;align-items:baseline"><span class="git-log-hash">${esc(c.hash.slice(0, 7))}</span><span style="font-size:9px;color:var(--text2)">${new Date(c.date).toLocaleDateString()}</span></div><div class="git-log-msg">${esc(c.message)}</div><div class="git-log-meta">${esc(c.author_name)}</div></div>`).join('');
}
async function showCommitDiff(hash) { const d = await gitGet(`/api/git/diff?commit=${encodeURIComponent(hash)}`); if (!d.ok || !d.diff) { notify('Fark yok', 'info'); return; } openPatchView(`Commit ${hash.slice(0, 7)}`, d.diff); }
// Değişen dosya: son commit (HEAD) ile şimdiki hâli yan yana.
async function gitFileDiff(file) {
  const h = await gitGet(`/api/git/show?file=${encodeURIComponent(file)}`);
  if (!h.ok) { notify(h.error || 'Fark alınamadı', 'error'); return; }
  let cur = '';
  const m = monaco.editor.getModel(monaco.Uri.parse('file:///' + file.replace(/\\/g, '/')));
  if (m) cur = m.getValue();
  else { try { const r = await apiFetch(`/api/files/read?path=${encodeURIComponent(file)}`); const d = await r.json(); cur = d.content || ''; } catch {} }
  showDiffView({ fp: file, original: h.content || '', modifiedText: cur, label: `${file} — HEAD ↔ şimdiki${h.exists ? '' : ' (yeni dosya)'}` });
}
// Ham yama metnini renkli gösterir (commit içeriği).
function openPatchView(title, patch) {
  const dc = document.getElementById('diff-container'); if (!dc) return;
  showingDiff = true;
  dc.innerHTML = '';
  const bar = document.createElement('div'); bar.id = 'diff-close-bar';
  bar.innerHTML = `<button class="btn" onclick="closeDiff()">× Kapat</button><span class="diff-label">${esc(title)}</span>`;
  const body = document.createElement('div'); body.className = 'patch-view';
  body.innerHTML = String(patch).split('\n').slice(0, 20000).map(l => {
    const cls = l.startsWith('+++') || l.startsWith('---') ? 'p-file' : l.startsWith('+') ? 'p-add' : l.startsWith('-') ? 'p-del' : l.startsWith('@@') ? 'p-hunk' : l.startsWith('diff ') ? 'p-head' : '';
    return `<div class="${cls}">${esc(l) || ' '}</div>`;
  }).join('');
  dc.append(bar, body);
  diffEditor = null;   // kap yeniden kuruldu
  dc.style.display = 'flex';
  document.getElementById('editor-container').style.display = 'none';
  document.getElementById('editor-welcome').style.display = 'none';
  const iv = document.getElementById('image-viewer'); if (iv) iv.style.display = 'none';
  const db = document.getElementById('diff-btn'); if (db) db.classList.add('on');
}

async function gitInit() { const d = await gitPost('/api/git/init'); notify(d.ok ? 'Git deposu oluşturuldu' : d.error, d.ok ? 'success' : 'error'); refreshGit(); }
async function gitFetch() { const d = await gitPost('/api/git/fetch'); notify(d.ok ? 'Fetch tamam' : d.error, d.ok ? 'success' : 'error'); refreshGit(); }
async function gitAddAll() { const d = await gitPost('/api/git/add', { files: '.' }); notify(d.ok ? 'Hepsi hazırlandı' : d.error, d.ok ? 'success' : 'error'); refreshGit(); }
async function gitDiscard(f) { if (!confirm(`${f} dosyasındaki değişiklikler geri alınsın mı? Bu herkes için geçerlidir.`)) return; const d = await gitPost('/api/git/discard', { file: f }); if (!d.ok) notify(d.error, 'error'); refreshGit(); }
async function gitPull() { const branch = document.getElementById('git-branch-sel')?.value || ''; const d = await gitPost('/api/git/pull', { remote: 'origin', branch }); notify(d.ok ? 'Çekildi (pull)' : d.error, d.ok ? 'success' : 'error'); refreshGit(); }
async function gitPush() { const d = await gitPost('/api/git/push'); notify(d.ok ? 'Gönderildi (push)' : d.error, d.ok ? 'success' : 'error'); refreshGit(); }
async function gitStash() { const d = await gitPost('/api/git/stash'); notify(d.ok ? 'Stash yapıldı' : d.error, d.ok ? 'success' : 'error'); refreshGit(); }
async function gitStashPop() { const d = await gitPost('/api/git/stash/pop'); notify(d.ok ? 'Stash geri alındı' : d.error, d.ok ? 'success' : 'error'); refreshGit(); }
async function gitCommit(andPush = false) {
  const msg = document.getElementById('commit-msg')?.value?.trim();
  if (!msg) { notify('Commit mesajı yazın', 'error'); return; }
  const d = await gitPost('/api/git/commit', { message: msg, author: myName || 'CodeV', email: (myName || 'codev').toLowerCase().replace(/[^\w.-]+/g, '.') + '@codev.local' });
  if (!d.ok) { notify(d.error, 'error'); return; }
  const cm = document.getElementById('commit-msg'); if (cm) cm.value = '';
  notify(`Commit ${d.hash?.slice(0, 7) || ''} oluşturuldu`, 'success');
  sysChatShare(`⎇ commit: ${msg.split('\n')[0]}`);
  if (andPush) await gitPush();
  refreshGit();
}
function sysChatShare(text) { wsSend({ type: 'chat', text }); }
function gitCheckout(b) { gitPost('/api/git/checkout', { branch: b }).then(d => { notify(d.ok ? `→ ${b}` : d.error, d.ok ? 'success' : 'error'); refreshGit(); }); }
async function doClone() {
  const url = document.getElementById('clone-url')?.value.trim();
  const target = document.getElementById('clone-target')?.value.trim();
  const sslSkip = document.getElementById('clone-ssl-skip')?.checked || false;
  const username = document.getElementById('clone-user')?.value.trim() || '';
  const password = document.getElementById('clone-pass')?.value || '';
  if (!url) { notify('Depo adresini yazın', 'error'); return; }
  closeModal('clone-modal'); notify('Klonlanıyor... (büyük depolar birkaç dakika sürebilir)', 'info');
  document.getElementById('clone-pass').value = '';
  const d = await gitPost('/api/git/clone', { url, targetPath: target, sslVerify: !sslSkip, username: username || undefined, password: password || undefined });
  if (d.ok) { notify(`Klonlandı: ${d.dest}`, 'success'); refreshTree(); refreshGit(); } else notify(d.error, 'error');
}
function showBranchInput() { const n = prompt('Yeni dal adı:'); if (!n) return; gitPost('/api/git/checkout', { branch: n, create: true }).then(d => { notify(d.ok ? `${n} dalı oluşturuldu` : d.error, d.ok ? 'success' : 'error'); refreshGit(); }); }

// ── Dosya geçmişi ve fark görünümü ────────────
function loadVersionHistory(fp) { wsSend({ type: 'get_versions', path: fp }); }
function renderVersions(fp, vers) {
  const panel = document.getElementById('ver-panel'); if (!panel) return;
  if (!vers || !vers.length) { panel.innerHTML = emptyState('history', 'Henüz sürüm yok', '<kbd>Ctrl</kbd>+<kbd>S</kbd> bir sürüm ekler; uzun düzenlemelerde otomatik sürüm de alınır. Buradan eski bir sürüme dönebilirsiniz.'); return; }
  panel.innerHTML = `<div class="empty-note" style="padding:4px 6px">${esc(baseName(fp))}</div>` + vers.slice().reverse().map(v => `
    <div class="ver-item">
      <div class="ver-item-hdr"><span class="ver-num">v${v.version}</span><span class="ver-author">${esc(v.author || '?')}</span></div>
      <div class="ver-time">${new Date(v.ts).toLocaleString()}</div>
      <div class="ver-actions">
        <button class="btn" onclick="previewVersion(${jsq(fp)},${v.version})">👁 Fark</button>
        <button class="btn" onclick="restoreVersion(${jsq(fp)},${v.version})">↩ Geri yükle</button>
      </div>
    </div>`).join('');
}
function previewVersion(fp, v) { wsSend({ type: 'get_version_content', path: fp, version: v }); }
function restoreVersion(fp, v) {
  if (!myCanEdit) { notify('Yalnızca izleme izniniz var', 'error'); return; }
  if (!confirm(`v${v} geri yüklensin mi? Dosya herkes için bu sürüme döner (şimdiki hâl geçmişte kalır).`)) return;
  wsSend({ type: 'restore_version', path: fp, version: v }); notify(`v${v} geri yükleniyor...`, 'info');
  setTimeout(() => { if (showingDiff) closeDiff(); }, 500);
}

function ensureDiffEditor() {
  const dc = document.getElementById('diff-container'); if (!dc) return null;
  let bar = dc.querySelector('#diff-close-bar'), inner = document.getElementById('diff-editor-inner');
  if (!inner || !diffEditor) {
    dc.innerHTML = '';
    bar = document.createElement('div'); bar.id = 'diff-close-bar';
    bar.innerHTML = '<button class="btn" onclick="closeDiff()">× Kapat</button><span class="diff-label"></span><label class="diff-inline"><input type="checkbox" onchange="diffEditor?.updateOptions({renderSideBySide:!this.checked})"> satır içi</label>';
    inner = document.createElement('div'); inner.id = 'diff-editor-inner';
    dc.append(bar, inner);
    diffEditor = monaco.editor.createDiffEditor(inner, {
      theme: 'codev-active', fontSize: prefs.fontSize, fontFamily: prefs.fontFamily,
      automaticLayout: true, renderSideBySide: true, originalEditable: false, readOnly: true,
      scrollbar: { useShadows: false },
    });
  }
  return diffEditor;
}
function createDiffEditor() { ensureDiffEditor(); }
let diffOwnedModels = [];
// Fark görünümü: soldaki eski metin, sağdaki canlı dosya (başkalarının yazdıkları da görünür).
function showDiffView({ fp, original, modifiedText, label }) {
  const de = ensureDiffEditor(); if (!de) return;
  const lang = detectLang(fp);
  const live = activeTab === fp && modifiedText === undefined ? editor.getModel() : null;
  const orig = monaco.editor.createModel(original ?? '', lang);
  const mod = live || monaco.editor.createModel(modifiedText ?? '', lang);
  de.setModel({ original: orig, modified: mod });
  diffOwnedModels.forEach(m => { if (!m.isDisposed()) m.dispose(); });
  diffOwnedModels = live ? [orig] : [orig, mod];
  const dc = document.getElementById('diff-container');
  dc.querySelector('.diff-label').textContent = label;
  dc.style.display = 'flex';
  document.getElementById('editor-container').style.display = 'none';
  document.getElementById('editor-welcome').style.display = 'none';
  const iv = document.getElementById('image-viewer'); if (iv) iv.style.display = 'none';
  showingDiff = true;
  const db = document.getElementById('diff-btn'); if (db) db.classList.add('on');
}
function openDiffForVersion(fp, v, oldContent) {
  const show = () => showDiffView({ fp, original: oldContent, label: `${baseName(fp)} — v${v} ↔ şimdiki (sağdaki canlı)` });
  if (fp !== activeTab) { openFile(fp); waitFor(() => activeTab === fp && CodevYjs.isSynced(docIds.get(fp)), show); }
  else show();
}
function _showDiff(fp, v, oldContent) { openDiffForVersion(fp, v, oldContent); }
// Fark: önce git'teki son commit (HEAD), yoksa son kaydedilen sürüm.
async function toggleDiff() {
  if (showingDiff) { closeDiff(); return; }
  if (!activeTab || !openTabs.has(activeTab)) { notify('Önce bir dosya açın', 'info'); return; }
  const fp = activeTab;
  try {
    const h = await gitGet(`/api/git/show?file=${encodeURIComponent(fp)}`);
    if (h.ok && h.exists) { showDiffView({ fp, original: h.content, label: `${baseName(fp)} — git HEAD ↔ şimdiki (sağdaki canlı)` }); return; }
  } catch {}
  const vers = versionsCache.get(fp) || [];
  if (vers.length) { previewVersion(fp, vers[vers.length - 1].version); return; }
  notify('Karşılaştırılacak bir sürüm yok (git commit veya Ctrl+S ile kaydedilmiş sürüm)', 'info');
}
function closeDiff() {
  showingDiff = false;
  const db = document.getElementById('diff-btn'); if (db) db.classList.remove('on');
  try { diffEditor?.setModel(null); } catch {}
  diffOwnedModels.forEach(m => { if (!m.isDisposed()) m.dispose(); }); diffOwnedModels = [];
  document.getElementById('diff-container').style.display = 'none';
  if (activeTab && openTabs.has(activeTab)) { document.getElementById('editor-container').style.display = 'block'; document.getElementById('editor-welcome').style.display = 'none'; }
  else if (!activeTab) document.getElementById('editor-welcome').style.display = 'flex';
}

// ── Arama ─────────────────────────────────────
function toggleSearch() {
  switchSTab('search');
  {
    const q = document.getElementById('search-q');
    const sel = editor?.getModel() && editor.getSelection();
    if (q && sel && !sel.isEmpty() && sel.startLineNumber === sel.endLineNumber) q.value = editor.getModel().getValueInRange(sel);
    q?.focus(); q?.select();
  }
}
function closeSearch() { if (currentSTab === 'search') switchSTab('explorer'); }
function toggleSearchOpt(opt) { searchOpts[opt] = !searchOpts[opt]; document.getElementById(`srch-${opt}`)?.classList.toggle('on', searchOpts[opt]); }
async function doSearch() {
  const q = document.getElementById('search-q')?.value; if (!q?.trim()) return;
  const inc = document.getElementById('search-include')?.value.trim();
  const results = document.getElementById('search-results');
  if (results) results.innerHTML = '<div class="loading"><div class="spin"></div>Aranıyor...</div>';
  try {
    const r = await apiFetch('/api/search/find', { method: 'POST', body: JSON.stringify({ query: q, caseSensitive: searchOpts.case, wholeWord: searchOpts.word, useRegex: searchOpts.regex, includePattern: inc || undefined }) });
    const d = await r.json();
    if (!results) return;
    if (d.error) { results.innerHTML = `<div style="padding:8px;color:var(--red);font-size:12px">${esc(d.error)}</div>`; return; }
    if (!d.results.length) { results.innerHTML = emptyState('search', 'Sonuç yok', 'Yazımı kontrol edin; büyük/küçük harf (Aa) ya da tam sözcük (ab) seçeneğini kapatmayı deneyin.'); return; }
    const total = d.results.reduce((s, f) => s + f.matches.length, 0);
    results.innerHTML = `<div style="padding:4px 10px;font-size:10px;color:var(--text2)">${d.results.length} dosyada ${total} eşleşme${d.truncated ? ' (ilk sonuçlar)' : ''}</div>` + d.results.map(f => `<div><div class="srch-file" onclick="openFile(${jsq(f.file)})" title="${esc(f.file)}">${fileIcon(f.file.split('.').pop())} ${esc(baseName(f.file))} <small>${esc(f.file.split('/').slice(0, -1).join('/'))}</small> <span class="badge">${f.matches.length}</span></div>${f.matches.slice(0, 20).map(m => `<div class="srch-line" onclick="openAt(${jsq(f.file)},${m.line},${m.col})"><span class="srch-ln">${m.line}</span>${esc(m.text.slice(0, 120))}</div>`).join('')}${f.matches.length > 20 ? `<div style="padding:2px 24px;font-size:10px;color:var(--text2)">+${f.matches.length - 20} daha</div>` : ''}</div>`).join('');
  } catch { if (results) results.innerHTML = '<div style="padding:8px;color:var(--red);font-size:12px">Arama başarısız</div>'; }
}
async function doReplaceAll() {
  const q = document.getElementById('search-q')?.value; const rep = document.getElementById('search-replace')?.value ?? '';
  if (!q?.trim()) return;
  if (!myCanEdit) { notify('Yalnızca izleme izniniz var', 'error'); return; }
  const inc = document.getElementById('search-include')?.value.trim();
  const fr = await apiFetch('/api/search/find', { method: 'POST', body: JSON.stringify({ query: q, caseSensitive: searchOpts.case, wholeWord: searchOpts.word, useRegex: searchOpts.regex, includePattern: inc || undefined }) });
  const fd = await fr.json();
  if (!fd.results?.length) { notify('Eşleşme yok', 'info'); return; }
  const total = fd.results.reduce((s, f) => s + f.matches.length, 0);
  if (!confirm(`${fd.results.length} dosyada ${total} eşleşme değiştirilsin mi? (Açık dosyalarda herkes anında görür.)`)) return;
  const r = await apiFetch('/api/search/replace', { method: 'POST', body: JSON.stringify({ query: q, replacement: rep, files: fd.results.map(f => f.file), caseSensitive: searchOpts.case, wholeWord: searchOpts.word, useRegex: searchOpts.regex }) });
  const d = await r.json();
  if (d.error) { notify(d.error, 'error'); return; }
  notify(`${d.replaced} dosyada değiştirildi`, 'success'); doSearch();
}

// ── Hızlı aç (Ctrl+P) ─────────────────────────
let fileListCache = null, qoItems = [], qoSel = 0;
async function loadFileList() {
  if (fileListCache && Date.now() - fileListCache.t < 30000 && fileListCache.ws === myWorkspace) return fileListCache.files;
  try { const r = await apiFetch('/api/files/list'); const d = await r.json(); fileListCache = { t: Date.now(), ws: myWorkspace, files: d.files || [] }; }
  catch { fileListCache = { t: Date.now(), ws: myWorkspace, files: [] }; }
  return fileListCache.files;
}
// Basit bulanık eşleşme: harfler sırayla geçmeli; dosya adında, ardışık ve sözcük başında olanlar öne.
function fuzzyScore(q, s) {
  q = q.toLowerCase(); const t = s.toLowerCase();
  const base = t.lastIndexOf('/') + 1;
  let qi = 0, score = 0, last = -2, hits = [];
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] !== q[qi]) continue;
    score += 1;
    if (i === last + 1) score += 4;
    if (i >= base) score += 2;
    if (i === base || /[/_.\-]/.test(t[i - 1] || '/')) score += 5;
    hits.push(i); last = i; qi++;
  }
  if (qi < q.length) return null;
  if (t.slice(base).startsWith(q)) score += 20;
  return { score: score - s.length * 0.01, hits };
}
function hl(s, hits) { const set = new Set(hits); return [...s].map((ch, i) => set.has(i) ? `<b>${esc(ch)}</b>` : esc(ch)).join(''); }
function setupQuickOpen() {
  const inp = document.getElementById('quick-open-input'); if (!inp) return;
  inp.addEventListener('input', renderQuickOpen);
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); qoSel = Math.min(qoItems.length - 1, qoSel + 1); markQo(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); qoSel = Math.max(0, qoSel - 1); markQo(); }
    else if (e.key === 'Enter') { e.preventDefault(); pickQuickOpen(qoSel); }
    else if (e.key === 'Escape') { e.preventDefault(); closeQuickOpen(); }
  });
  document.getElementById('quick-open')?.addEventListener('mousedown', e => { if (e.target.id === 'quick-open') closeQuickOpen(); });
}
async function openQuickOpen(prefill = '') {
  const qo = document.getElementById('quick-open'); if (!qo) return;
  qo.style.display = 'flex';
  const inp = document.getElementById('quick-open-input'); inp.value = typeof prefill === 'string' ? prefill : ''; inp.focus();
  if (inp.value) { renderQuickOpen(); onboardMark('palette'); }
  document.getElementById('quick-open-list').innerHTML = '<div class="loading"><div class="spin"></div></div>';
  await loadFileList();
  renderQuickOpen();
}
function closeQuickOpen() { const qo = document.getElementById('quick-open'); if (qo) qo.style.display = 'none'; editor?.focus(); }
function renderQuickOpen() {
  const raw = document.getElementById('quick-open-input').value.trim();
  const list = document.getElementById('quick-open-list');
  const files = fileListCache?.files || [];
  // ">" ile başlarsa komutlar; değilse dosyalar (+ eşleşen birkaç komut altta).
  const cmdItems = q => codevCommands().map(c => {
    const hay = `${c.group} ${c.title} ${c.words || ''}`;
    const r = q ? fuzzyScore(q, c.title) || fuzzyScore(q, hay) : { score: 0, hits: [] };
    return r && { cmd: c, score: r.score, html: q && fuzzyScore(q, c.title) ? hl(c.title, fuzzyScore(q, c.title).hits) : esc(c.title) };
  }).filter(Boolean).sort((a, b) => b.score - a.score);
  const renderList = () => {
    let lastGroup = null;
    list.innerHTML = qoItems.length ? qoItems.map((it, i) => {
      let head = '';
      const g = it.cmd ? 'Komutlar' : 'Dosyalar';
      if (g !== lastGroup && (raw.startsWith('>') ? false : true)) { head = `<div class="qo-group">${g}</div>`; lastGroup = g; }
      if (it.cmd) return head + `<div class="qo-item qo-cmd" data-i="${i}" role="option">${icon(it.cmd.icon || 'command')}<span>${it.html}</span><small class="qo-grp">${esc(it.cmd.group)}</small>${it.cmd.kbd ? `<span class="qo-kbd">${it.cmd.kbd.split(' ').map(k => `<kbd>${esc(k)}</kbd>`).join('')}</span>` : ''}</div>`;
      const people = [...remoteUsers.values()].filter(u => u.activeFile === it.path).map(u => `<i style="background:${safeColor(u.color)}" title="${esc(u.name)}"></i>`).join('');
      return head + `<div class="qo-item" data-i="${i}" role="option">${fileIcon(it.path.split('.').pop())} <span>${it.html}</span><span class="tab-presence">${people}</span>${openTabs.has(it.path) ? '<small>açık</small>' : ''}</div>`;
    }).join('') : `<div class="qo-empty">${raw.startsWith('>') ? 'Bu adla bir komut yok.' : files.length ? 'Eşleşen dosya yok. Komut aramak için başına <kbd>&gt;</kbd> yazın.' : 'Bu klasörde dosya yok.'}</div>`;
    list.querySelectorAll('.qo-item').forEach(el => { el.onmousedown = e => { e.preventDefault(); pickQuickOpen(+el.dataset.i); }; });
    qoSel = 0; markQo();
  };
  if (raw.startsWith('>')) { qoItems = cmdItems(raw.slice(1).trim()).slice(0, 80); renderList(); return; }
  // ":42" → bu dosyada satıra git; "ad:42" → dosyayı aç ve satıra git
  const m = raw.match(/^(.*?):(\d+)$/);
  const q = m ? m[1] : raw, line = m ? +m[2] : 0;
  if (m && !q) { qoItems = activeTab ? [{ path: activeTab, line, html: `${esc(baseName(activeTab))} — satır ${line}` }] : []; }
  else if (!q) {
    const recent = [...openTabs.keys()].reverse();
    qoItems = [...recent, ...files.filter(f => !openTabs.has(f))].slice(0, 60).map(p => ({ path: p, line, html: esc(p) }));
  } else {
    qoItems = files.map(p => { const r = fuzzyScore(q, p); return r && { path: p, line, score: r.score + (openTabs.has(p) ? 3 : 0), html: hl(p, r.hits) }; })
      .filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 60);
  }
  if (!m) {
    const ql = q.toLocaleLowerCase('tr');
    const cmds = q ? cmdItems(q).filter(c => q.length >= 2 && `${c.cmd.title} ${c.cmd.words || ''}`.toLocaleLowerCase('tr').includes(ql)).slice(0, qoItems.length ? 4 : 12) : cmdItems('').filter(c => ['quick-open', 'invite', 'terminal', 'theme', 'tour'].includes(c.cmd.id));
    qoItems = q ? [...qoItems, ...cmds] : [...qoItems.slice(0, 40), ...cmds];
  }
  renderList();
}
function markQo() { document.querySelectorAll('.qo-item').forEach((el, i) => { el.classList.toggle('sel', i === qoSel); if (i === qoSel) el.scrollIntoView({ block: 'nearest' }); }); }
function pickQuickOpen(i) {
  const it = qoItems[i]; if (!it) return;
  closeQuickOpen();
  if (it.cmd) { runCommand(it.cmd.id); return; }
  if (it.line) openAt(it.path, it.line); else openFile(it.path);
}

// ── Görevler ──────────────────────────────────
function toggleTasksPanel() { const p = document.getElementById('tasks-panel'); if (!p) return; p.style.display = p.style.display === 'flex' ? 'none' : 'flex'; if (p.style.display === 'flex') loadTasks(); }
function closeTasksPanel() { const p = document.getElementById('tasks-panel'); if (p) p.style.display = 'none'; }
// Geçerli klasörün (ve eklenen klasörlerin) görevleri host makinesinde kendi
// klasöründe çalışır; çıktı panele akar; ■ tüm süreç ağacını durdurur.
const taskRuns = new Map();   // çalıştırma id -> { task, out: [], code }
let taskList = [], taskCanRun = false, taskShown = null;
async function loadTasks() {
  const list = document.getElementById('tasks-list'); if (!list) return;
  list.innerHTML = '<div class="loading"><div class="spin"></div></div>';
  let d; try { d = await (await apiFetch('/api/tasks')).json(); } catch { d = { tasks: [] }; }
  taskList = d.tasks || []; taskCanRun = !!d.canRun; renderTasks();
}
function renderTasks() {
  const list = document.getElementById('tasks-list'); if (!list) return;
  if (!taskList.length) { list.innerHTML = emptyState('zap', 'Görev bulunamadı', 'package.json betikleri, Makefile hedefleri ya da .codevrc.json görevleri burada listelenir.'); return; }
  const running = t => [...taskRuns.entries()].find(([, r]) => r.task.id === t.id && r.code === undefined);
  list.innerHTML = (taskCanRun ? '' : '<div style="padding:6px 8px;font-size:10px;color:var(--text2)">Görevleri yalnızca host çalıştırabilir</div>') + taskList.map((t, i) => {
    const r = running(t);
    return `<div class="tree-item task-item" data-i="${i}" title="${esc(t.description || t.command)}">` +
      `<span class="task-src">${esc(t.source)}</span><span class="tree-name">${esc(t.name)}</span>` +
      (r ? (r[1].remote ? `<span class="task-live" title="${esc(r[1].by || '')} çalıştırıyor">● canlı</span>` : `<button class="icon-btn task-stop" data-run="${esc(r[0])}" title="Durdur" style="margin-left:auto;color:var(--red)">■</button>`) : (taskCanRun ? `<button class="icon-btn task-run" data-i="${i}" title="Çalıştır" style="margin-left:auto">▶</button>` : '')) + `</div>`;
  }).join('');
  list.querySelectorAll('.task-run').forEach(b => b.onclick = e => { e.stopPropagation(); runTask(taskList[+b.dataset.i]); });
  list.querySelectorAll('.task-stop').forEach(b => b.onclick = e => { e.stopPropagation(); wsSend({ type: 'terminal_kill', id: b.dataset.run }); });
  list.querySelectorAll('.task-item').forEach(el => el.onclick = () => { const t = taskList[+el.dataset.i]; const r = [...taskRuns.entries()].reverse().find(([, x]) => x.task.id === t.id); if (r) showTaskOutput(r[0]); else if (taskCanRun) runTask(t); });
}
function runTask(t) {
  if (typeof t === 'string') t = { id: t, name: arguments[1] || t, command: t, cwd: '' };   // eski çağrı biçimi
  const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  taskRuns.set(id, { task: t, out: [{ text: `▶ ${t.command}${t.cwd ? `  (${t.cwd} içinde)` : ''}\n`, cls: 't-info' }] });
  const p = document.getElementById('tasks-panel'); if (p && p.style.display !== 'flex') p.style.display = 'flex';
  showTaskOutput(id); renderTasks();
  myRunIds.add(id);
  wsSend({ type: 'terminal_run', cmd: t.command, cwd: t.cwd || '', task: true, id, label: t.name, taskId: t.id });
}
function showTaskOutput(id) {
  taskShown = id; const out = document.getElementById('tasks-output'); if (!out) return; out.innerHTML = '';
  (taskRuns.get(id)?.out || []).forEach(x => appendTaskLine(x.text, x.cls));
}
function appendTaskLine(text, cls) { const out = document.getElementById('tasks-output'); if (!out) return; const s = document.createElement('span'); if (cls) s.className = cls; s.textContent = text; out.appendChild(s); while (out.childNodes.length > 4000) out.firstChild.remove(); out.scrollTop = out.scrollHeight; }
// Paylaşılan terminal: host'un başlattığı komutlar herkeste görünür.
const myRunIds = new Set();
function onTerminalStart(m) {
  if (myRunIds.has(m.id)) return;
  if (m.task) {
    taskRuns.set(m.id, { task: { id: m.taskId || ('remote:' + m.cmd), name: m.label || m.cmd, command: m.cmd }, remote: true, by: m.by,
      out: [{ text: `▶ ${m.by}: ${m.cmd}${m.cwd ? `  (${m.cwd} içinde)` : ''}\n`, cls: 't-info' }] });
    renderTasks();
    if (taskShown === null || taskRuns.get(taskShown)?.code !== undefined) showTaskOutput(m.id);
  } else {
    appendTermLine(`$ ${m.cmd}   — ${m.by}\n`, 't-ok');
  }
}
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;
function taskChunk(id, chunk, isErr) {
  const r = taskRuns.get(id); if (!r) return;
  const x = { text: String(chunk).replace(ANSI_RE, ''), cls: isErr ? 't-err' : '' };
  r.out.push(x); if (r.out.length > 4000) r.out.splice(1, r.out.length - 4000);
  if (taskShown === id) appendTaskLine(x.text, x.cls);
}
function taskDone(id, code) {
  const r = taskRuns.get(id); if (!r) return; r.code = code;
  const x = { text: code === 0 ? '\n✓ Bitti\n' : code == null ? '\n■ Durduruldu\n' : `\n✗ Çıkış kodu: ${code}\n`, cls: code === 0 ? 't-ok' : code == null ? 't-warn' : 't-err' };
  r.out.push(x); if (taskShown === id) appendTaskLine(x.text, x.cls);
  renderTasks();
  if (code != null) notify(`${r.task.name}: ${code === 0 ? 'bitti' : 'çıkış ' + code}`, code === 0 ? 'success' : 'error');
}

// ── Terminal ──────────────────────────────────
function setupTerminal() {
  const inp = document.getElementById('term-input'); if (!inp) return;
  const out = document.getElementById('term-output'); if (out) out.innerHTML = '';
  appendTermLine(myIsHost ? 'CodeV terminali — komutlar bu makinede, çalışma klasöründe çalışır. Paylaşım açıksa herkes çıktıyı görür.\n' : 'CodeV terminali — host\'un komutlarını ve çıktılarını burada canlı izlersiniz; komutu yalnızca host çalıştırabilir.\n', 't-info');
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const cmd = inp.value.trim(); if (!cmd) return;
      termHistory.unshift(cmd); termHistory.length = Math.min(termHistory.length, 100); termHistIdx = -1;
      appendTermLine(`$ ${cmd}\n`, 't-ok');
      inp.value = '';
      const tid = `t${Date.now()}`; myRunIds.add(tid);
      wsSend({ type: 'terminal_run', cmd, id: tid });
    }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (termHistIdx < termHistory.length - 1) inp.value = termHistory[++termHistIdx]; }
    else if (e.key === 'ArrowDown') { e.preventDefault(); termHistIdx > 0 ? inp.value = termHistory[--termHistIdx] : (termHistIdx = -1, inp.value = ''); }
    else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); const o = document.getElementById('term-output'); if (o) o.innerHTML = ''; }
  });
}
function appendTermLine(text, cls) {
  const out = document.getElementById('term-output'); if (!out) return;
  const s = document.createElement('span'); if (cls) s.className = cls; s.textContent = text; out.appendChild(s);
  while (out.childNodes.length > 3000) out.firstChild.remove();   // çok uzun çıktı tarayıcıyı yavaşlatmasın
  out.scrollTop = out.scrollHeight;
}
function appendTermChunk(chunk, isErr) { appendTermLine(String(chunk).replace(ANSI_RE, ''), isErr ? 't-err' : ''); }
function appendTermDone(code) { appendTermLine(code === 0 ? '✓ Bitti\n' : `✗ Çıkış kodu: ${code}\n`, code === 0 ? 't-ok' : 't-err'); }

// ── Çalışma alanı ─────────────────────────────
async function loadWorkspaces() {
  const r = await apiFetch('/api/files/workspaces'); const d = await r.json();
  const list = document.getElementById('workspace-list'); if (!list) return;
  list.innerHTML = '';
  try { const dr = await apiFetch('/api/files/drives'); const dd = await dr.json(); if (dd.drives?.length) { const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px'; dd.drives.forEach(drive => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = drive; b.onclick = () => { const fp = document.getElementById('folder-path'); if (fp) fp.value = drive + '\\'; }; row.appendChild(b); }); list.appendChild(row); } } catch {}
  (d.suggestions || []).forEach(p => { const el = document.createElement('div'); el.className = 'ws-item'; el.textContent = p; el.title = p; if (p === d.current) el.classList.add('current'); el.onclick = () => { const fp = document.getElementById('folder-path'); if (fp) fp.value = p; }; el.ondblclick = () => openFolderPath(p).then(ok => ok && closeModal('folder-modal')); list.appendChild(el); });
  const fp = document.getElementById('folder-path'); if (fp && d.current) fp.value = d.current;
  setTimeout(() => fp?.focus(), 30);
}
async function openFolderConfirm() {
  const fpEl = document.getElementById('folder-path'); if (!fpEl) return;
  const p = fpEl.value.trim(); if (!p) return;
  if (await openFolderPath(p)) closeModal('folder-modal');
}
// Klasörü çalışma alanı olarak aç (klasör penceresi, Electron Dosya > Klasör Aç, Gözat).
async function openFolderPath(p) {
  if (!p) return false;
  const r = await apiFetch('/api/files/open-folder', { method: 'POST', body: JSON.stringify({ path: p }) });
  let d; try { d = await r.json(); } catch { d = { ok: false, error: 'HTTP ' + r.status }; }
  if (!d.ok) { notify(d.error || 'Açılamadı', 'error'); return false; }
  myWorkspace = d.path; gitRepo = ''; fileListCache = null; expandedDirs.clear(); saveExpanded();
  wsSend({ type: 'set_workspace', path: d.path }); refreshTree(); refreshGit(); window.codevLsp?.reset();
  try { window.codevElectron?.workspaceChanged?.(d.path); } catch {}
  updateSessionLabel();
  notify(`Açıldı: ${baseName(d.path)}`, 'success'); return true;
}
// Çoklu kök: geçerli klasörün yanına bir klasör ekle; ağaçta "@ad" olarak görünür.
async function addFolderPath(p) {
  if (!p) return false;
  const r = await apiFetch('/api/files/mounts', { method: 'POST', body: JSON.stringify({ path: p }) });
  let d; try { d = await r.json(); } catch { d = { ok: false, error: 'HTTP ' + r.status }; }
  if (!d.ok) { notify(d.error || 'Klasör eklenemedi', 'error'); return false; }
  fileListCache = null; refreshTree(); refreshGit(); notify(`Çalışma alanına eklendi: @${d.name}`, 'success'); return true;
}
async function addFolderConfirm() {
  const p = document.getElementById('folder-path')?.value.trim();
  if (p && await addFolderPath(p)) closeModal('folder-modal');
}
async function removeMount(name) {
  if (!confirm(`"@${name}" çalışma alanından çıkarılsın mı? Diskteki dosyalara dokunulmaz.`)) return;
  const r = await apiFetch(`/api/files/mounts?name=${encodeURIComponent(name)}`, { method: 'DELETE' });
  const d = await r.json().catch(() => ({}));
  if (d.ok) { fileListCache = null; refreshTree(); notify(`@${name} çıkarıldı`, 'success'); } else notify(d.error || 'Çıkarılamadı', 'error');
}
async function browseFolder() {
  if (!window.codevElectron?.openFolderDialog) return;
  const p = await window.codevElectron.openFolderDialog();
  if (p) { const el = document.getElementById('folder-path'); if (el) el.value = p; if (await openFolderPath(p)) closeModal('folder-modal'); }
}

// ── Dosya işlemleri ───────────────────────────
// Sağ tıklanan klasörün içinde (veya seçili dosyanın klasöründe) oluştur.
function targetDir() {
  if (ctxTarget) return ctxTarget.type === 'dir' ? ctxTarget.path : ctxTarget.path.split('/').slice(0, -1).join('/');
  return '';
}
function createEntry(type) {
  if (!myCanEdit) { notify('Yalnızca izleme izniniz var', 'error'); return; }
  const dir = targetDir(); ctxTarget = null;
  const n = prompt(type === 'dir' ? `Yeni klasör adı${dir ? ` (${dir}/ içinde)` : ''}:` : `Yeni dosya adı${dir ? ` (${dir}/ içinde)` : ''}:`);
  if (!n?.trim()) return;
  const p = dir ? `${dir}/${n.trim()}` : n.trim();
  apiFetch('/api/files/create', { method: 'POST', body: JSON.stringify({ path: p, type }) }).then(r => r.json()).then(d => {
    if (d.ok) {
      if (dir) { expandedDirs.add(dir); saveExpanded(); }
      refreshTree(); wsSend({ type: 'tree_changed' }); notify(`Oluşturuldu: ${p}`, 'success');
      if (type === 'file') openFile(p);
    } else notify(d.error, 'error');
  });
}
function promptNewFile() { createEntry('file'); }
function promptNewDir() { createEntry('dir'); }
let renameTarget = null;
function doRename() {
  const nw = document.getElementById('rename-input')?.value.trim(); if (!nw || !renameTarget) return;
  const dir = renameTarget.path.split(/[/\\]/).slice(0, -1).join('/'); const newPath = dir ? `${dir}/${nw}` : nw;
  if (newPath === renameTarget.path) { closeModal('rename-modal'); return; }
  apiFetch('/api/files/rename', { method: 'POST', body: JSON.stringify({ oldPath: renameTarget.path, newPath }) }).then(r => r.json()).then(d => {
    if (d.ok) { closeModal('rename-modal'); refreshTree(); wsSend({ type: 'tree_changed' }); notify('Yeniden adlandırıldı', 'success'); } else notify(d.error, 'error');
  });
}
function doDelete(item) {
  if (!confirm(`"${item.name}" silinsin mi?${item.type === 'dir' ? ' (klasör ve içindekiler)' : ''} Bu işlem herkes için geçerlidir.`)) return;
  apiFetch(`/api/files/delete?path=${encodeURIComponent(item.path)}`, { method: 'DELETE' }).then(r => r.json()).then(d => {
    if (d.ok) { refreshTree(); wsSend({ type: 'tree_changed' }); notify(`Silindi: ${item.name}`, 'success'); } else notify(d.error, 'error');
  });
}

// ── Sağ tık menüsü ────────────────────────────
function setupContextMenu() {
  const on = (id, fn) => document.getElementById(id)?.addEventListener('click', e => { e.stopPropagation(); const t = ctxTarget; hideCtx(); fn(t); });
  on('ctx-open', t => { if (t?.type === 'file') openFile(t.path); });
  on('ctx-open-split', t => { if (t?.type === 'file') { if (!splitEnabled) toggleSplitEditor(true); openFile(t.path, 2); } });
  on('ctx-copy-path', t => { if (t) navigator.clipboard?.writeText(t.path).then(() => notify('Yol kopyalandı', 'success')); });
  on('ctx-rename', t => { renameTarget = t; const ri = document.getElementById('rename-input'); if (ri) { ri.value = t?.name || ''; } showModal('rename-modal'); setTimeout(() => { if (ri) { ri.focus(); const dot = ri.value.lastIndexOf('.'); ri.setSelectionRange(0, dot > 0 ? dot : ri.value.length); } }, 30); });
  on('ctx-newfile', t => { ctxTarget = t; promptNewFile(); });
  on('ctx-newdir', t => { ctxTarget = t; promptNewDir(); });
  on('ctx-delete', t => { if (t) doDelete(t); });
  on('ctx-unmount', t => { if (t?.mount) removeMount(t.name.replace(/^@/, '')); });
  document.addEventListener('click', () => { hideCtx(); hideUserMenu(); });
  // Ağacın boş yerinde sağ tık: kökte yeni dosya/klasör
  document.getElementById('file-tree')?.addEventListener('contextmenu', e => { if (e.target.closest('.tree-item')) return; e.preventDefault(); showCtx(e, { type: 'dir', path: '', name: '', root: true }); });
}
function showCtx(e, item) {
  ctxTarget = item; const ctx = document.getElementById('ctx'); if (!ctx) return;
  const vis = (id, v) => { const x = document.getElementById(id); if (x) x.style.display = v ? '' : 'none'; };
  vis('ctx-open', item.type === 'file'); vis('ctx-open-split', item.type === 'file'); vis('ctx-copy-path', !item.root);
  vis('ctx-rename', !item.mount && !item.root && myCanEdit); vis('ctx-delete', !item.mount && !item.root && myCanEdit);
  vis('ctx-newfile', myCanEdit); vis('ctx-newdir', myCanEdit); vis('ctx-unmount', !!item.mount);
  ctx.style.display = 'block';
  ctx.style.left = Math.min(e.clientX, window.innerWidth - ctx.offsetWidth - 6) + 'px';
  ctx.style.top = Math.min(e.clientY, window.innerHeight - ctx.offsetHeight - 6) + 'px';
}
function hideCtx() { const ctx = document.getElementById('ctx'); if (ctx) ctx.style.display = 'none'; }

// ── Dil ───────────────────────────────────────
const LANGS = ['javascript', 'typescript', 'python', 'html', 'css', 'scss', 'json', 'markdown', 'shell', 'sql', 'go', 'rust', 'java', 'cpp', 'csharp', 'php', 'ruby', 'yaml', 'xml', 'dockerfile', 'plaintext'];
function langLabel(l) { return !l || l === 'plaintext' ? 'Düz metin' : l; }
function changeLang() {
  if (!activeTab || !editor.getModel()) return;
  const cur = openTabs.get(activeTab)?.lang;
  const c = prompt('Dil (yalnızca sizin görünümünüz):\n' + LANGS.join(', '), cur);
  if (c && LANGS.includes(c)) {
    monaco.editor.setModelLanguage(editor.getModel(), c);
    if (openTabs.has(activeTab)) openTabs.get(activeTab).lang = c;
    const sl = document.getElementById('stat-lang'); if (sl) sl.textContent = langLabel(c);
    registerSnippetsForLang(c);
  }
}

// ── Boyutlandırıcılar ─────────────────────────
function setupResizers() {
  const drag = (handle, cursor, onMove, onEnd) => {
    if (!handle) return;
    handle.addEventListener('mousedown', e => {
      e.preventDefault();
      document.body.classList.add('resizing'); document.body.style.cursor = cursor;
      const move = ev => onMove(ev, e);
      const up = () => { document.body.classList.remove('resizing'); document.body.style.cursor = ''; document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); onEnd?.(); };
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
  };
  const sb = document.getElementById('sidebar'), rp = document.getElementById('right-panel');
  const sw = parseInt(localStorage.getItem('codev-sidebar-w')); if (sw && sb) sb.style.width = sw + 'px';
  const rw = parseInt(localStorage.getItem('codev-right-w')); if (rw && rp) rp.style.width = rw + 'px';
  drag(document.getElementById('sidebar-resize'), 'col-resize', ev => { sb.style.width = Math.max(140, Math.min(560, ev.clientX)) + 'px'; }, () => localStorage.setItem('codev-sidebar-w', parseInt(sb.style.width)));
  drag(document.getElementById('right-resize'), 'col-resize', ev => { rp.style.width = Math.max(180, Math.min(640, window.innerWidth - ev.clientX)) + 'px'; }, () => localStorage.setItem('codev-right-w', parseInt(rp.style.width)));
  let sx0 = 0, sw0 = 0;
  const sd = document.getElementById('split-divider');
  sd?.addEventListener('mousedown', e => { sx0 = e.clientX; sw0 = document.getElementById('pane-primary')?.getBoundingClientRect().width || 500; });
  drag(sd, 'col-resize', ev => { const tot = document.getElementById('editors-container')?.getBoundingClientRect().width || 800; const nw = Math.max(200, Math.min(tot - 200, sw0 + (ev.clientX - sx0))); const p = document.getElementById('pane-primary'); if (p) { p.style.flex = 'none'; p.style.width = nw + 'px'; } });
  const cm = document.getElementById('chat-msgs'); let cy0 = 0, ch0 = 0;
  const cr = document.getElementById('chat-resize');
  cr?.addEventListener('mousedown', e => { cy0 = e.clientY; ch0 = cm.getBoundingClientRect().height; });
  drag(cr, 'row-resize', ev => { const nh = Math.max(60, Math.min(800, ch0 + (ev.clientY - cy0))); cm.style.flex = 'none'; cm.style.height = nh + 'px'; });
}

// ── Kenar / panel sekmeleri ───────────────────
function switchSTab(name) {
  currentSTab = name;
  if (document.getElementById('sidebar')?.classList.contains('collapsed')) toggleSidebar(true);
  document.querySelectorAll('.act-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.sidebar-panel').forEach(p => p.classList.remove('active'));
  document.getElementById(`sp-${name}`)?.classList.add('active');
  if (name === 'git') refreshGit();
  if (name === 'comments') renderComments();
}
// Etkin simgeye yeniden tıklamak paneli kapatır (VS Code alışkanlığı).
function actClick(name) {
  const sb = document.getElementById('sidebar');
  if (currentSTab === name && sb && !sb.classList.contains('collapsed')) { toggleSidebar(false); return; }
  if (name === 'search') toggleSearch(); else switchSTab(name);
}
function switchRTab(name) { const names = ['chat', 'terminal', 'preview']; document.querySelectorAll('.rtab').forEach((t, i) => t.classList.toggle('active', names[i] === name)); document.querySelectorAll('.right-panel-content').forEach(p => p.classList.remove('active')); document.getElementById(`rp-${name}`)?.classList.add('active'); if (name === 'terminal') document.getElementById('term-input')?.focus(); if (name === 'chat') { clearChatUnread(); const b = document.getElementById('chat-msgs'); if (b) b.scrollTop = b.scrollHeight; } if (name === 'preview') { const pb = document.getElementById('preview-badge'); if (pb) pb.style.display = 'none'; renderPreviews(); } }

// ── Bildirimler ───────────────────────────────
// Aynı anda birçok kişi katılınca ekranı bildirimle doldurma: tek bildirimde topla.
let joinNames = [], joinTimer = null;
function joinToast(name) {
  joinNames.push(name);
  if (joinTimer) return;
  joinTimer = setTimeout(() => {
    const n = joinNames; joinNames = []; joinTimer = null;
    notify(n.length === 1 ? `${n[0]} katıldı` : n.length === 2 ? `${n[0]} ve ${n[1]} katıldı` : `${n.slice(0, 2).join(', ')} ve ${n.length - 2} kişi daha katıldı`, 'info');
  }, 1200);
}
function notify(text, type = 'info') {
  const box = document.getElementById('notifs'); if (!box) return;
  text = String(text ?? '').replace(/^[\p{Extended_Pictographic}\u2190-\u2BFF]\uFE0F?\s+/u, '');   // simge zaten var
  // Aynı ileti üst üste gelirse tekrar gösterme.
  const last = box.lastElementChild;
  if (last && last.dataset.text === text) { last.dataset.n = (+last.dataset.n || 1) + 1; const t = last.querySelector('.notif-text'); if (t) t.textContent = `${text} ×${last.dataset.n}`; return; }
  const el = document.createElement('div'); el.className = `notif ${type}`; el.dataset.text = text;
  const hint = type === 'error' ? errorHint(text) : '';
  el.innerHTML = `${icon(type === 'error' ? 'alert' : type === 'success' ? 'checkCircle' : 'info', 'notif-ic')}<div class="notif-body"><span class="notif-text"></span>${hint ? `<small class="notif-hint">${esc(hint)}</small>` : ''}</div>`;
  el.querySelector('.notif-text').textContent = text;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.style.setProperty("--life", (type === "error" ? (hint ? 9000 : 6000) : 3500) + "ms");
  el.onclick = () => el.remove();
  box.appendChild(el);
  while (box.children.length > 5) box.firstElementChild.remove();
  setTimeout(() => el.remove(), type === 'error' ? (hint ? 9000 : 6000) : 3500);
}

// ── Pencereler ────────────────────────────────
function showModal(id) {
  const el = document.getElementById(id); if (!el) return;
  if (id === 'settings-modal') { switchSettingsTab('look'); syncPrefControls(); }
  el.style.display = 'flex';
}
function closeModal(id) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }
function shareUrls() { return [...document.querySelectorAll('#share-urls .share-url-text')].map(e => e.textContent); }
function copyText(t) {
  const done = () => notify('Kopyalandı', 'success');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(t).then(done, () => fallbackCopy(t, done));
  else fallbackCopy(t, done);
}
function fallbackCopy(t, done) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch {} ta.remove(); }
function copyUrl() { const u = shareUrls()[0] || location.origin; copyText(u); }
// Davet penceresi: başkalarının girebileceği adresler.
async function openShare() {
  onboardMark('invite');
  showModal('share-modal');
  const box = document.getElementById('share-urls'); if (!box) return;
  box.innerHTML = '<div class="loading"><div class="spin"></div></div>';
  let info = {};
  try { info = await (await apiFetch('/api/share-info')).json(); } catch {}
  const local = /^(localhost|127\.|\[?::1\]?)/.test(location.hostname);
  const urls = [...new Set([...(local ? [] : [location.origin]), ...(info.urls || [])])];
  const row = (u, note) => `<div class="share-row"><code class="share-url-text">${esc(u)}</code>${note ? `<small>${note}</small>` : ''}<button class="btn" onclick="copyText(${jsq(u)})">Kopyala</button></div>`;
  box.innerHTML = urls.length ? urls.map((u, i) => row(u, i === 0 && !local ? 'bu adres' : '')).join('')
    : row(location.origin, 'yalnızca bu bilgisayar') + '<div class="empty-note">Ağ adresi bulunamadı — bilgisayarınız bir ağa bağlı mı?</div>';
  const su = document.getElementById('share-url'); if (su) su.textContent = urls[0] || location.origin;
  const pw = document.getElementById('share-pw-note');
  if (pw) pw.textContent = info.authEnabled ? '🔒 Katılanlar hesaplarıyla giriş yapar.'
    : serverMode === 'client' ? (info.hasRoomPassword ? '🔒 Adres tek başına yetmez: davet bağlantısı ya da oda parolası gerekir (parolayı ayrıca iletin).' : '🔒 Adres tek başına yetmez: katılmak için aşağıdan bir davet bağlantısı oluşturup gönderin.')
    : info.hasRoomPassword ? '🔒 Oda parolası açık — parolayı ayrıca iletin.' : '⚠ Oda parolası yok: adresi bilen herkes katılabilir (Ayarlar › Oturum).';
  const ap = document.getElementById('share-approval'); if (ap) { ap.checked = !!info.requireApproval; ap.closest('label').style.display = serverMode === 'client' ? '' : 'none'; }
  const ho = document.getElementById('share-host-opts'); if (ho) ho.style.display = myIsHost ? '' : 'none';
  const is = document.getElementById('invite-section'); if (is) is.style.display = myIsHost ? '' : 'none';
  const nw = document.getElementById('invite-new'); if (nw) nw.innerHTML = '';
  syncGuestsToggles();
  if (myIsHost) loadInvites();
}

// ── Host onayı (bekleme odası) ───────────────
async function setRequireApproval(v) {
  const r = await apiFetch('/api/config', { method: 'POST', body: JSON.stringify({ requireApproval: !!v }) });
  notify(r.ok ? (v ? 'Katılmak isteyenler artık onayınızı bekleyecek' : 'Davet / parola ile doğrudan katılınabilir') : 'Ayar değiştirilemedi', r.ok ? 'success' : 'error');
}
const joinCards = new Map();
function showJoinRequest(r) {
  if (!myIsHost || joinCards.has(r.id)) return;
  let wrap = document.getElementById('join-requests');
  if (!wrap) { wrap = document.createElement('div'); wrap.id = 'join-requests'; wrap.className = 'join-requests'; document.body.appendChild(wrap); }
  const card = document.createElement('div');
  card.className = 'join-card'; card.setAttribute('role', 'alertdialog');
  card.innerHTML = `<div class="jc-t"><b>${esc(r.name)}</b> katılmak istiyor</div><div class="jc-d">${r.via === 'invite' ? 'Davet bağlantısıyla' : 'Oda parolasıyla'} · ${r.role === 'view' ? 'yalnızca izleyecek' : 'düzenleyebilecek'}${r.ip ? ' · ' + esc(r.ip) : ''}</div><div class="jc-a"><button class="btn" data-a="0">Reddet</button><button class="btn primary" data-a="1">Kabul et</button></div>`;
  card.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    card.querySelectorAll('button').forEach(x => x.disabled = true);
    const res = await apiFetch('/api/join-requests/' + encodeURIComponent(r.id), { method: 'POST', body: JSON.stringify({ approve: b.dataset.a === '1' }) });
    if (!res.ok) notify('İstek artık geçerli değil', 'error');
    removeJoinRequest(r.id);
  });
  wrap.appendChild(card); joinCards.set(r.id, card);
  notify(`${r.name} katılmak istiyor`, 'info');
}
function removeJoinRequest(id) { joinCards.get(id)?.remove(); joinCards.delete(id); }
async function loadJoinRequests() {
  if (!myIsHost || serverMode !== 'client') return;
  try {
    const d = await (await apiFetch('/api/join-requests')).json();
    const live = new Set((d.requests || []).map(r => r.id));
    // Bağlantı koptuğu sırada karar verilen / süresi dolan istekler ekranda kalmasın.
    [...joinCards.keys()].forEach(id => { if (!live.has(id)) removeJoinRequest(id); });
    (d.requests || []).forEach(showJoinRequest);
  } catch {}
}
// Misafir: host'un onayını bekle (her 2 sn sor, en çok 5 dk).
let approvalWait = null;   // { id, secret, cancel() } while a guest waits for the host
async function waitForApproval(d) {
  showWelcomeLoading();
  const ld = document.getElementById('welcome-loading');
  const old = ld ? ld.innerHTML : '';
  const q = `${encodeURIComponent(d.requestId)}?s=${encodeURIComponent(d.secret)}`;
  let cancelled = false;
  const sendCancel = () => { try { navigator.sendBeacon(`/api/auth/pending/${q.replace('?', '/cancel?')}`); } catch {} };
  // Sayfa kapanırsa host'un kartı da kalkar (ve tek kullanımlık davet geri verilir).
  const onHide = () => { if (!cancelled) sendCancel(); };
  window.addEventListener('pagehide', onHide);
  approvalWait = { cancel() { cancelled = true; sendCancel(); } };
  if (ld) {
    ld.innerHTML = '<div class="spin"></div><span>Host\'un onayı bekleniyor… Host "Kabul et" dediğinde otomatik girersiniz.</span><button type="button" class="welcome-btn secondary wait-cancel">Vazgeç</button>';
    ld.querySelector('.wait-cancel')?.addEventListener('click', () => approvalWait?.cancel());
  }
  try {
    const t0 = Date.now();
    let fails = 0;
    while (Date.now() - t0 < 5.5 * 60 * 1000) {
      await new Promise(r => setTimeout(r, 2000));
      if (cancelled) { hideWelcomeLoading(); return null; }
      let p = {};
      try {
        const r = await fetch(`/api/auth/pending/${q}`);
        p = await r.json(); fails = 0;
      } catch {
        // Host'un uygulaması kapandı / ağ koptu: ~20 sn sonra söyle, sonsuza dek bekletme.
        if (++fails >= 10) { showWelcomeError('Host\'a ulaşılamıyor: uygulamasını kapatmış ya da ağdan ayrılmış olabilir. Host hazır olduğunda yeniden katılın.'); return null; }
        continue;
      }
      if (cancelled) { hideWelcomeLoading(); return null; }
      if (p.status === 'approved' && p.token) return p.token;
      if (p.status !== 'pending') { showWelcomeError(p.error || 'Katılma isteği kabul edilmedi'); return null; }
    }
    showWelcomeError('Host yanıt vermedi'); return null;
  } finally {
    window.removeEventListener('pagehide', onHide);
    approvalWait = null;
    if (ld) ld.innerHTML = old;
  }
}

// ── Davet bağlantıları (host) ─────────────────
function inviteBase() { const u = shareUrls()[0] || location.origin; return u.replace(/\/+$/, ''); }
function fmtWhen(ts) { return new Date(ts).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }
async function createInvite() {
  const body = { role: document.getElementById('inv-role').value, ttlHours: +document.getElementById('inv-ttl').value, maxUses: +document.getElementById('inv-uses').value };
  const r = await apiFetch('/api/invites', { method: 'POST', body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) { notify(d.error || 'Davet oluşturulamadı', 'error'); return; }
  const link = `${inviteBase()}/?invite=${encodeURIComponent(d.invite.code)}`;
  const nw = document.getElementById('invite-new');
  if (nw) nw.innerHTML = `<div class="share-row invite-fresh"><code class="invite-link">${esc(link)}</code><button class="btn primary" onclick="copyText(${jsq(link)})">Kopyala</button></div><div class="empty-note" style="padding:2px 0 8px">Bu bağlantı yalnızca şimdi gösterilir; kaybederseniz yenisini oluşturun.</div>`;
  copyText(link);
  loadInvites();
}
async function loadInvites() {
  const box = document.getElementById('invite-list'); if (!box) return;
  let d = {}; try { d = await (await apiFetch('/api/invites')).json(); } catch {}
  const list = (d.invites || []).filter(i => !i.revoked);
  box.innerHTML = list.length ? `<div class="invite-head">Etkin bağlantılar</div>` + list.map(i => `<div class="invite-row${i.active ? '' : ' ended'}">
      <span class="invite-role">${i.role === 'view' ? '👁 izler' : '✎ düzenler'}</span>
      <span class="invite-meta">${i.uses}${i.maxUses ? '/' + i.maxUses : ''} kullanım · ${i.expiresAt ? (i.expiresAt > Date.now() ? 'bitiş ' + fmtWhen(i.expiresAt) : 'süresi doldu') : 'süresiz'}${i.active ? '' : ' · kapandı'}</span>
      <button class="btn danger" onclick="revokeInvite(${jsq(i.id)})" title="İptal et: bu bağlantıyla girenler de çıkarılır">İptal</button></div>`).join('') : '';
}
async function revokeInvite(id) {
  if (!confirm('Bağlantı iptal edilsin mi? Bu bağlantıyla katılmış kişiler oturumdan çıkarılır.')) return;
  const d = await (await apiFetch(`/api/invites/${encodeURIComponent(id)}`, { method: 'DELETE' })).json().catch(() => ({}));
  notify(d.ok ? `Bağlantı iptal edildi${d.closed ? ` (${d.closed} kişi çıkarıldı)` : ''}` : 'İptal edilemedi', d.ok ? 'success' : 'error');
  loadInvites();
}

// ── Paylaşılan önizleme ───────────────────────
let previewList = [], previewShown = null;
async function loadPreviews() {
  try { const d = await (await apiFetch('/api/previews')).json(); setPreviews(d.previews || [], false); } catch {}
}
function setPreviews(list, live) {
  const before = new Set(previewList.map(p => p.port));
  previewList = list;
  if (live) list.filter(p => !before.has(p.port)).forEach(p => {
    sysChat(`🌐 ${p.by || 'Host'} localhost:${p.port} önizlemesini paylaştı${p.label ? ' (' + p.label + ')' : ''}`);
    if (!document.getElementById('rp-preview')?.classList.contains('active')) { const pb = document.getElementById('preview-badge'); if (pb) { pb.textContent = '●'; pb.style.display = ''; } }
  });
  if (previewShown && !list.some(p => String(p.port) === String(previewShown))) previewShown = null;
  renderPreviews();
}
function previewUrl(p) {
  return `${location.protocol}//${location.hostname}:${p.proxyPort}/` + (authToken ? `?codev_token=${encodeURIComponent(authToken)}` : '');
}
function renderPreviews() {
  const sel = document.getElementById('preview-sel'); if (!sel) return;
  const host = document.getElementById('preview-host'); if (host) host.style.display = myIsHost ? '' : 'none';
  sel.innerHTML = previewList.length ? previewList.map(p => `<option value="${p.port}">${esc(p.label || 'localhost')}:${p.port}</option>`).join('') : '<option value="">— paylaşılan yok —</option>';
  const empty = document.getElementById('preview-empty'), frame = document.getElementById('preview-frame');
  if (!previewList.length) {
    if (frame) { frame.style.display = 'none'; frame.removeAttribute('src'); }
    if (empty) { empty.style.display = ''; empty.innerHTML = myIsHost ? 'Bilgisayarınızda çalışan bir web sunucusunu (ör. <code>npm run dev</code> → 5173) herkesle paylaşın: portu yazıp <b>Paylaş</b>\'a basın.' : 'Host henüz bir önizleme paylaşmadı. Paylaşınca burada açılır.'; }
    if (myIsHost) detectPreviews();
    return;
  }
  if (empty) empty.style.display = 'none';
  if (!previewShown) previewShown = String(previewList[0].port);
  sel.value = previewShown;
  if (myIsHost) renderPreviewHostList();
  if (document.getElementById('rp-preview')?.classList.contains('active')) showPreview(previewShown, true);
}
function renderPreviewHostList() { detectPreviews(); }
// Host'un satırı: paylaşılanlar (× ile durdurulur) + bu makinede çalışıp henüz
// paylaşılmamış portlar. Her çağrı satırı baştan kurar; geç gelen eski yanıt yok sayılır.
let detectSeq = 0;
async function detectPreviews() {
  const det = document.getElementById('preview-detected'); if (!det || !myIsHost) return;
  const seq = ++detectSeq;
  let d = {}; try { d = await (await apiFetch('/api/previews/detect')).json(); } catch {}
  if (seq !== detectSeq) return;
  const shared = new Set(previewList.map(p => p.port));
  const sharedHtml = previewList.map(p => `<span class="chip">🌐 ${p.port}${p.label ? ' · ' + esc(p.label) : ''} <button class="icon-btn" title="Paylaşımı durdur" onclick="unsharePreview(${p.port})">×</button></span>`).join('');
  const found = (d.ports || []).filter(p => !shared.has(p));
  const foundHtml = found.length ? '<span class="empty-note" style="padding:0 4px 0 0">Bulunan:</span>' + found.map(p => `<button class="chip found" onclick="sharePreview(${p})" title="Bu bilgisayarda çalışıyor; paylaşmak için tıklayın">+ ${p}</button>`).join('') : '';
  det.innerHTML = sharedHtml + foundHtml;
}
async function sharePreview(port) {
  const pEl = document.getElementById('preview-port'), lEl = document.getElementById('preview-label');
  port = port || parseInt(pEl?.value);
  if (!port) { notify('Port numarası yazın', 'error'); return; }
  const r = await apiFetch('/api/previews', { method: 'POST', body: JSON.stringify({ port, label: lEl?.value.trim() || '' }) });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) { notify(d.error || 'Paylaşılamadı', 'error'); return; }
  if (pEl) pEl.value = ''; if (lEl) lEl.value = '';
  previewShown = String(d.preview.port);
  notify(`localhost:${port} herkesle paylaşıldı`, 'success');
  if (!previewList.some(p => p.port === d.preview.port)) setPreviews([...previewList, d.preview], false);
  switchRTab('preview');
}
async function unsharePreview(port) {
  await apiFetch(`/api/previews/${port}`, { method: 'DELETE' });
}
function showPreview(port, keep) {
  const p = previewList.find(x => String(x.port) === String(port)); if (!p) return;
  const frame = document.getElementById('preview-frame'); if (!frame) return;
  frame.style.display = '';
  if (keep && previewShown === String(port) && frame.dataset.port === String(port)) return;
  previewShown = String(port); frame.dataset.port = String(port);
  frame.src = previewUrl(p);
}
function reloadPreview() { const f = document.getElementById('preview-frame'); if (f?.dataset.port) { const p = previewList.find(x => String(x.port) === f.dataset.port); if (p) f.src = previewUrl(p); } }
function openPreviewTab() { const p = previewList.find(x => String(x.port) === String(previewShown)); if (p) window.open(previewUrl(p), '_blank', 'noopener'); else notify('Açık önizleme yok', 'info'); }
function togglePreviewWide() { document.getElementById('right-panel')?.classList.toggle('wide'); }

// ── Yardımcılar ───────────────────────────────
// HTML özniteliği içinde güvenli JS dizgesi (onclick="f(${jsq(x)})").
function jsq(s) { return esc(JSON.stringify(String(s ?? ''))); }
function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function detectLang(fp) {
  const name = baseName(fp).toLowerCase();
  if (name === 'dockerfile' || name.startsWith('dockerfile.')) return 'dockerfile';
  if (name === 'makefile') return 'plaintext';
  const e = name.includes('.') ? name.split('.').pop() : '';
  return { js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', mts: 'typescript', cts: 'typescript', jsx: 'javascript', tsx: 'typescript', py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', cs: 'csharp', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', c: 'c', h: 'c', html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less', json: 'json', jsonc: 'json', yaml: 'yaml', yml: 'yaml', md: 'markdown', sh: 'shell', bash: 'shell', zsh: 'shell', sql: 'sql', graphql: 'graphql', php: 'php', swift: 'swift', kt: 'kotlin', dart: 'dart', vue: 'html', svelte: 'html', toml: 'ini', ini: 'ini', xml: 'xml', svg: 'xml', r: 'r', lua: 'lua', ps1: 'powershell', bat: 'bat' }[e] || 'plaintext';
}

// ── Klavye ────────────────────────────────────
function inField(e) { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || t.closest?.('.monaco-editor')); }
document.addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey;
  if (document.getElementById('welcome-screen')?.style.display !== 'none') return;
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(); }
  else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); toggleSearch(); }
  else if (mod && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); openQuickOpen(); }
  else if (mod && e.key === '`') { e.preventDefault(); toggleRightPanel(true); switchRTab('terminal'); }
  else if (mod && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); openCommandPalette(); }
  else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && !inField(e)) { e.preventDefault(); openCommandPalette(); }
  else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleSidebar(); }
  else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') { e.preventDefault(); toggleRightPanel(); }
  else if (e.key === '?' && !inField(e)) { e.preventDefault(); showModal('shortcuts-modal'); }
  else if (e.key === 'Escape') {
    if (document.getElementById('quick-open')?.style.display === 'flex') { closeQuickOpen(); return; }
    if (document.getElementById('theme-editor-modal')?.style.display === 'flex') { CodevTheme.closeEditor(false); return; }
    if (document.getElementById('git-cred-modal')?.style.display === 'flex') gitCredSubmit(false);
    document.querySelectorAll('.modal-bg').forEach(m => { if (!m.dataset.sticky) m.style.display = 'none'; });
    hideCtx(); hideUserMenu();
    if (document.body.classList.contains('focus-mode')) toggleFocusMode(false);
    hideForcedStartPage();
  }
});

// ── Sayfadan ayrılma uyarısı ──────────────────
// Bağlıyken değişiklikler sürekli sunucuya (ve diske) gider; yalnızca çevrimdışıyken
// gönderilmemiş yerel değişiklik varsa uyar. Masaüstü uygulamasında pencere her zaman
// kapanabilmeli: gömülü sunucu çıkarken bekleyenleri kendisi yazar.
window.addEventListener('beforeunload', e => {
  if (window.codevElectron) return;
  if (ws && ws.readyState === 1) return;
  if (pendingModified.size > 0) { e.preventDefault(); e.returnValue = ''; }
});

// Pencere arka planına tıklayınca kapat (tema düzenleyici gibi "yapışkan" olanlar hariç).
document.querySelectorAll('.modal-bg').forEach(m => { m.addEventListener('mousedown', e => { if (e.target === m && !m.dataset.sticky) closeModal(m.id); }); });

// ── Ayarlar sekmeleri ─────────────────────────
function switchSettingsTab(tab) {
  ['look', 'editor', 'session'].forEach(t => {
    document.getElementById('stab-' + t)?.classList.toggle('active', t === tab);
    const s = document.getElementById('settings-' + t); if (s) s.style.display = t === tab ? '' : 'none';
  });
  if (tab === 'look') CodevTheme.renderPicker(document.getElementById('theme-picker'));
  if (tab === 'session') loadSessionSettings();
}

async function loadSessionSettings() {
  const nonHost = document.getElementById('non-host-notice');
  const hostSet = document.getElementById('host-settings');
  if (nonHost) nonHost.style.display = myIsHost ? 'none' : '';
  if (hostSet) hostSet.style.display = myIsHost ? '' : 'none';
  if (!myIsHost) return;
  syncGuestsToggles();
  try {
    const cfg = await (await apiFetch('/api/config')).json();
    const st = document.getElementById('share-term-chk'); if (st) st.checked = cfg.shareTerminal !== false;
  } catch {}
  try {
    const r = await apiFetch('/api/info');
    const d = await r.json();
    const status = document.getElementById('session-pw-status');
    if (status) status.textContent = d.hasRoomPassword ? 'ayarlı ✓' : 'yok';
    const nameEl = document.getElementById('session-name');
    if (nameEl) nameEl.value = d.serverName || 'CodeV';
    const wsEl = document.getElementById('session-workspace');
    if (wsEl) wsEl.value = myWorkspace || '';
    const l = await (await apiFetch('/api/lsp')).json();
    document.getElementById('lsp-enabled').checked = !!l.enabled;
    document.getElementById('lsp-guests').checked = !!l.guests;
    document.getElementById('lsp-list').innerHTML = (l.servers || []).map(s => `<div>${s.available ? '✓' : '○'} ${esc(s.label)}${s.available ? '' : ` — <code>${esc(s.install || '')}</code>`}</div>`).join('');
  } catch {}
}
async function setShareTerminal(v) {
  if (!myIsHost) return;
  const r = await apiFetch('/api/config', { method: 'POST', body: JSON.stringify({ shareTerminal: !!v }) });
  notify(r.ok ? (v ? 'Terminal herkesle paylaşılıyor' : 'Terminal artık yalnızca sizde') : 'Kaydedilemedi', r.ok ? 'success' : 'error');
}
async function updateLspSettings() {
  if (!myIsHost) return;
  const cfg = { lspEnabled: document.getElementById('lsp-enabled').checked, lspGuests: document.getElementById('lsp-guests').checked };
  const r = await apiFetch('/api/config', { method: 'POST', body: JSON.stringify(cfg) });
  if (r.ok) { notify('Dil sunucusu ayarları kaydedildi', 'success'); window.codevLsp?.reset(); } else notify('Kaydedilemedi', 'error');
}
async function updateRoomPassword() {
  if (!myIsHost) return;
  const pw = document.getElementById('session-pw')?.value || '';
  try {
    const r = await apiFetch('/api/config', { method: 'POST', body: JSON.stringify({ roomPassword: pw }) });
    if (!r.ok) throw new Error();
    wsSend({ type: 'update_config', config: { roomPassword: pw } });
    notify(pw ? 'Oda parolası ayarlandı ✓' : 'Oda parolası kaldırıldı', 'success');
    const status = document.getElementById('session-pw-status');
    if (status) status.textContent = pw ? 'ayarlı ✓' : 'yok';
    document.getElementById('session-pw').value = '';
  } catch { notify('Parola güncellenemedi', 'error'); }
}
async function updateServerName() {
  if (!myIsHost) return;
  const name = document.getElementById('session-name')?.value.trim();
  if (!name) return;
  try {
    await apiFetch('/api/config', { method: 'POST', body: JSON.stringify({ serverName: name }) });
    wsSend({ type: 'update_config', config: { serverName: name } });
    notify('Oturum adı güncellendi', 'success');
  } catch { notify('Güncellenemedi', 'error'); }
}
async function updateWorkspace() {
  if (!myIsHost) return;
  const p = document.getElementById('session-workspace')?.value.trim();
  if (p && await openFolderPath(p)) closeModal('settings-modal');
}

// Tema değişince fark editörü de güncellensin (Monaco teması ortaktır; CSS değişkenleri theme.js'te).
window.addEventListener('codev-theme', () => { /* Monaco teması 'codev-active' — editörler kendiliğinden güncellenir */ });

// ── Başlat ────────────────────────────────────
window.addEventListener('DOMContentLoaded', initWelcome);
