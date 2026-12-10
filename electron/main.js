const { app, BrowserWindow, Menu, shell, dialog, ipcMain, Tray, nativeImage, clipboard, Notification } = require('electron');
const path   = require('path');
const http   = require('http');
const os     = require('os');
const fs     = require('fs');
const { fork } = require('child_process');

let mainWindow   = null;
let serverProcess = null;
let tray         = null;
let serverPort   = 3030;
let quitting     = false;
let endOnQuit    = false;   // "Oturumu sonlandır ve çık": revoke links etc. while quitting
let remoteOrigin = null;    // set while this window shows someone else's session
let lastStatus   = { open: false, guests: 0 };
let trayNoticeShown = false;

const homeOrigin = () => `http://localhost:${serverPort}`;
const isHome = url => typeof url === 'string' && (url === homeOrigin() || url.startsWith(homeOrigin() + '/'));
const onRemote = () => !!mainWindow && !isHome(mainWindow.webContents.getURL());
// IPC that touches this computer (folders, settings) only for CodeV's own page,
// never for a remote session's page shown in the same window.
const fromHome = e => isHome(e?.senderFrame?.url || '');

function getNetworkIPs() {
  const ips = [];
  Object.values(os.networkInterfaces()).forEach(iface =>
    iface?.forEach(a => { if (a.family === 'IPv4' && !a.internal) ips.push(a.address); })
  );
  return ips;
}

// ── Settings kept between runs (userData/settings.json) ──
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() { try { return JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf-8')); } catch { return {}; } }
function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  try { fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true }); fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(next, null, 2)); } catch {}
  return next;
}

// Starts the embedded server and waits for it to report its port over IPC.
// (Probing a fixed port could find some other program already using it.)
async function startServer() {
  const settings  = loadSettings();
  const workspace = settings.workspace && fs.existsSync(settings.workspace) ? settings.workspace : app.getPath('documents');
  const serverPath = path.join(__dirname, '..', 'server', 'index.js');
  // Data (accounts, history, notes, secrets) must live outside the read-only app bundle.
  const dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  let stderr = '';
  serverProcess = fork(serverPath, ['--mode', 'client'], {
    // CODEV_START_CLOSED: nobody else can join until you start (or resume) a session
    // on the welcome screen, so opening CodeV just to join a friend never exposes your folder.
    env: { ...process.env, PORT: String(settings.port || 3030), WORKSPACE: workspace, MODE: 'client', ELECTRON: '1', CODEV_DATA_DIR: dataDir, CODEV_START_CLOSED: '1',
      // CODEV_NETWORK=session: while no session is open CodeV listens on 127.0.0.1 only (not reachable from the network)
      CODEV_NETWORK: process.env.CODEV_NETWORK || 'session' },
    silent: true,
  });
  serverProcess.stdout?.on('data', d => console.log('[srv]', d.toString().trim()));
  serverProcess.stderr?.on('data', d => { stderr = (stderr + d).slice(-4000); console.error('[srv]', d.toString().trim()); });

  try {
    serverPort = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), 20000);
      serverProcess.on('message', msg => { if (msg?.type === 'server-ready') { clearTimeout(timer); resolve(msg.port); } });
      serverProcess.once('exit', code => { clearTimeout(timer); reject(new Error('exited with code ' + code)); });
    });
  } catch (e) {
    dialog.showErrorBox('CodeV', `The editor server could not start (${e.message}).\n\n${stderr.split('\n').slice(-8).join('\n')}`);
    app.exit(1);
    return false;
  }
  serverProcess.on('exit', code => { if (code && !quitting) console.error('[srv] exited:', code); });
  console.log(`[electron] Server ready on port ${serverPort}`);
  return true;
}

// Ask the embedded server something over IPC (status, end-session); null on timeout.
let reqSeq = 0;
function askServer(type, timeout = 3000) {
  return new Promise(resolve => {
    const proc = serverProcess;
    if (!proc || !proc.connected) return resolve(null);
    const id = ++reqSeq;
    const on = m => { if (m && m.id === id) { clearTimeout(t); proc.off('message', on); resolve(m); } };
    const t = setTimeout(() => { proc.off('message', on); resolve(null); }, timeout);
    proc.on('message', on);
    try { proc.send({ type, id }); } catch { clearTimeout(t); proc.off('message', on); resolve(null); }
  });
}
async function refreshStatus() {
  const st = await askServer('status');
  if (!st) return lastStatus;
  const changed = st.open !== lastStatus.open || st.guests !== lastStatus.guests;
  lastStatus = { open: !!st.open, guests: st.guests | 0 };
  if (changed) { buildMenu(); updateTray(); }
  return lastStatus;
}

// ── Session actions (menu, tray, window close) ──
function showWindow() {
  if (!mainWindow) return createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}
function exec(js) { return mainWindow?.webContents.executeJavaScript(js).catch(() => {}); }
// Back to your own CodeV (welcome screen) from someone else's session.
function goHome(query = '') {
  remoteOrigin = null;
  if (!mainWindow) createWindow();
  mainWindow.loadURL(homeOrigin() + '/' + query);
  showWindow();
}
// "Oturuma katıl…": on your own page the page asks to end your session first
// (if guests are connected) and shows the join form.
function joinOther() {
  showWindow();
  if (onRemote()) return goHome('?join=1');
  exec(`window.codevJoinOther ? codevJoinOther() : (location.href = '/?join=1')`);
}
async function endSessionFromMain({ quit = false } = {}) {
  const st = await refreshStatus();
  if (!st.open && !quit) {
    return dialog.showMessageBox(mainWindow, { type: 'info', message: 'Açık bir oturumunuz yok', detail: 'Yeni bir oturum başlatmak ya da birine katılmak için karşılama ekranını kullanın.' });
  }
  if (st.guests > 0) {
    const r = await dialog.showMessageBox(mainWindow, {
      type: 'warning', buttons: [quit ? 'Sonlandır ve çık' : 'Oturumu sonlandır', 'İptal'], defaultId: 0, cancelId: 1,
      message: `Oturumu sonlandırmak istiyor musunuz? ${st.guests} kişi bağlı.`,
      detail: 'Herkes oturumdan çıkarılır ve bilgilendirilir, davet bağlantıları iptal edilir, kaydedilmemiş değişiklikler diske yazılır.',
    });
    if (r.response !== 0) return;
  }
  if (quit) { endOnQuit = true; return app.quit(); }
  await askServer('end-session');
  await refreshStatus();
  // Your own page gets "session ended" from the server and shows the welcome screen.
  if (onRemote()) new Notification({ title: 'CodeV', body: 'Oturumunuz sonlandırıldı.' }).show();
}
function hideToTray() {
  if (!mainWindow) return;
  mainWindow.hide();
  if (!trayNoticeShown && Notification.isSupported()) {
    trayNoticeShown = true;
    new Notification({ title: 'CodeV arka planda çalışıyor', body: 'Oturumunuz açık. Pencereyi tepsi simgesinden ya da CodeV\'yi yeniden başlatarak açın; tamamen kapatmak için tepside Çıkış\'a tıklayın.' }).show();
  }
}
// Closing the window while others are in your session: ask (or use the saved choice).
async function onWindowClose(e) {
  if (quitting) return;
  e.preventDefault();
  const st = await refreshStatus();
  if (!st.open || !st.guests) return app.quit();
  const pref = loadSettings().closeAction;
  if (pref === 'tray') return hideToTray();
  if (pref === 'quit') { endOnQuit = true; return app.quit(); }
  const r = await dialog.showMessageBox(mainWindow, {
    type: 'question', title: 'CodeV',
    buttons: ['Arka planda çalışsın', 'Oturumu sonlandır ve çık', 'İptal'], defaultId: 0, cancelId: 2,
    message: `Oturumunuz açık, ${st.guests} kişi bağlı.`,
    detail: 'Arka planda çalışırsa katılımcılar çalışmaya devam eder ve CodeV tepside (saatin yanında) kalır. Tamamen kapatmak için tepsi menüsünde "Çıkış"a tıklayın.\n\nBu seçimi daha sonra Oturum › Pencere kapatılınca menüsünden değiştirebilirsiniz.',
    checkboxLabel: 'Seçimimi hatırla',
  });
  if (r.response === 2) return;
  if (r.checkboxChecked) { saveSettings({ closeAction: r.response === 0 ? 'tray' : 'quit' }); buildMenu(); }
  if (r.response === 0) return hideToTray();
  endOnQuit = true; app.quit();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 920, minWidth: 800, minHeight: 600,
    title: 'CodeV — Collaborative Editor',
    icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#0d0f14', show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.js') }
  });

  const origin = homeOrigin();
  remoteOrigin = null;
  mainWindow.loadURL(origin);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', onWindowClose);
  mainWindow.on('closed', () => { mainWindow = null; remoteOrigin = null; updateTray(); });
  // Only CodeV's own pages (and the session you chose to join) open inside the
  // app; everything else goes to the browser.
  const isOwn = url => isHome(url) || (!!remoteOrigin && (url === remoteOrigin || url.startsWith(remoteOrigin + '/')));
  const wc = mainWindow.webContents;
  wc.on('did-navigate', () => { buildMenu(); updateTray(); });
  // Someone else's session could not be reached: say why and go back to the join form.
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* aborted */ || isHome(url)) return;
    dialog.showMessageBox(mainWindow, {
      type: 'error', message: 'Oturuma bağlanılamadı',
      detail: `${url}\n${desc}\n\nAdresin doğru olduğundan, host'un oturumu başlattığından ve aynı ağda olduğunuzdan emin olun.`,
    }).finally(() => goHome('?join=1'));
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isOwn(url)) return { action: 'allow' };
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!isOwn(url)) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url); }
  });
  buildMenu();
}

function createTray() {
  let icon = nativeImage.createFromPath(path.join(__dirname, 'tray.png'));
  if (process.platform === 'darwin') icon.setTemplateImage(false);
  tray = new Tray(icon);
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  updateTray();
  // Keep the "N kişi bağlı" line current.
  setInterval(() => { refreshStatus(); }, 5000).unref?.();
}
function updateTray() {
  if (!tray) return;
  const st = lastStatus, ips = getNetworkIPs(), remote = onRemote();
  const state = remote ? 'Başka birinin oturumundasınız'
    : st.open ? `Oturumunuz açık · ${st.guests} kişi bağlı` : 'Oturumunuz kapalı';
  tray.setToolTip(`CodeV · ${state}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'CodeV', enabled: false },
    { label: state, enabled: false },
    { type: 'separator' },
    { label: mainWindow?.isVisible() ? 'Pencereyi öne getir' : 'Pencereyi göster', click: showWindow },
    { label: 'Oturuma katıl…', click: joinOther },
    { label: 'Kendi oturumuma dön', visible: remote, click: () => goHome() },
    { label: 'Oturumu sonlandır…', enabled: st.open, click: () => endSessionFromMain() },
    { type: 'separator' },
    { label: 'Adresi kopyala', submenu: [
      { label: `Bu bilgisayar: http://localhost:${serverPort}`, click: () => clipboard.writeText(`http://localhost:${serverPort}`) },
      ...ips.map(ip => ({ label: `Ağ: http://${ip}:${serverPort}`, click: () => clipboard.writeText(`http://${ip}:${serverPort}`) })),
    ]},
    { type: 'separator' },
    { label: 'Çıkış', click: () => app.quit() },
  ]));
}

// ── Auto update (electron-updater) ──
// Off unless an update feed is configured: build.publish in package.json, or
// CODEV_UPDATE_URL / settings.json "updateUrl" (a folder with latest*.yml and
// the installers, e.g. an internal web server). Unsigned macOS builds cannot
// self-update; Windows shows a SmartScreen warning for unsigned installers.
let updater = null;
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  const url = process.env.CODEV_UPDATE_URL || loadSettings().updateUrl;
  if (!url && !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return; // no feed configured
  try { updater = require('electron-updater').autoUpdater; } catch { return; }
  if (url) updater.setFeedURL({ provider: 'generic', url });
  updater.autoDownload = true;
  updater.on('error', e => console.error('[update]', e?.message || e));
  updater.on('update-downloaded', info => {
    dialog.showMessageBox(mainWindow, {
      type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0,
      message: `CodeV ${info.version} is ready to install`,
      detail: 'Unsaved edits are written to disk before restarting.',
    }).then(r => { if (r.response === 0) { updateOnQuit = true; app.quit(); } });
  });
  updater.checkForUpdates().catch(() => {});
  setInterval(() => updater.checkForUpdates().catch(() => {}), 6 * 60 * 60 * 1000).unref?.();
}
let updateOnQuit = false;

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const ips   = getNetworkIPs();
  const remote = onRemote();
  const st    = lastStatus;
  const closeAction = loadSettings().closeAction || 'ask';
  const setClose = v => { saveSettings({ closeAction: v }); buildMenu(); };

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ label: app.name, submenu: [
      { role: 'about' }, { type: 'separator' }, { role: 'services' },
      { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' }, { role: 'quit' }
    ]}] : []),

    { label: 'Dosya', submenu: [
      { label: 'Klasör aç…', accelerator: 'CmdOrCtrl+O', enabled: !remote, click: async () => {
        const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
        if (!result.canceled && result.filePaths[0]) {
          // JSON.stringify: a folder name with quotes must not break out of the JS string
          exec(`openFolderPath(${JSON.stringify(result.filePaths[0])})`);
        }
      }},
      { label: 'Çalışma alanına klasör ekle…', enabled: !remote, click: async () => {
        const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
        if (!result.canceled && result.filePaths[0]) exec(`addFolderPath(${JSON.stringify(result.filePaths[0])})`);
      }},
      { type: 'separator' },
      { label: 'Kaydet', accelerator: 'CmdOrCtrl+S', click: () => exec('saveFile()') },
      { type: 'separator' },
      isMac ? { role: 'close', label: 'Pencereyi kapat' } : { label: 'Çıkış', accelerator: 'Ctrl+Q', click: () => app.quit() }
    ]},

    { label: 'Düzen', submenu: [
      // Undo/redo go to the shared (Yjs) undo stack so only your own edits are undone.
      { label: 'Geri al', accelerator: 'CmdOrCtrl+Z', click: (_, win) => win?.webContents.executeJavaScript('window.codevUndo ? window.codevUndo() : document.execCommand("undo")').catch(() => {}) },
      { label: 'Yinele', accelerator: process.platform === 'darwin' ? 'Shift+Cmd+Z' : 'Ctrl+Y', click: (_, win) => win?.webContents.executeJavaScript('window.codevRedo ? window.codevRedo() : document.execCommand("redo")').catch(() => {}) },
      { type: 'separator' },
      { role: 'cut', label: 'Kes' }, { role: 'copy', label: 'Kopyala' }, { role: 'paste', label: 'Yapıştır' }, { role: 'selectAll', label: 'Tümünü seç' },
      { type: 'separator' },
      { label: 'Dosyalarda ara', accelerator: 'CmdOrCtrl+Shift+F', click: () => exec('toggleSearch()') },
      { label: 'Belgeyi biçimlendir', accelerator: 'Shift+Alt+F', click: () => exec('formatDocument()') },
    ]},

    { label: 'Görünüm', submenu: [
      { role: 'reload', label: 'Yenile' }, { role: 'forceReload', label: 'Zorla yenile' }, { type: 'separator' },
      { role: 'resetZoom', label: 'Gerçek boyut' }, { role: 'zoomIn', label: 'Yakınlaştır' }, { role: 'zoomOut', label: 'Uzaklaştır' }, { type: 'separator' },
      { role: 'togglefullscreen', label: 'Tam ekran' }, { type: 'separator' },
      { label: 'Kenar çubuğu', click: () => exec(`toggleSidebar()`) },
      { label: 'Editörü böl',  accelerator: 'CmdOrCtrl+\\', click: () => exec('toggleSplitEditor(!splitEnabled)') },
      { label: 'Terminal',     click: () => exec(`toggleRightPanel(true);switchRTab('terminal')`) },
      { type: 'separator' },
      { label: 'Geliştirici araçları', accelerator: 'CmdOrCtrl+Shift+I', click: () => mainWindow?.webContents.toggleDevTools() }
    ]},

    { label: 'Git', submenu: [
      { label: 'Durumu yenile', click: () => exec(`switchSTab('git');refreshGit()`) },
      { label: 'Pull',  click: () => exec('gitPull()') },
      { label: 'Push',  click: () => exec('gitPush()') },
      { label: 'Fetch', click: () => exec('gitFetch()') },
      { type: 'separator' },
      { label: 'Depo klonla…', click: () => exec(`showModal('clone-modal')`) },
      { label: 'Yeni dal…',    click: () => exec('showBranchInput()') },
    ]},

    { label: 'Oturum', submenu: [
      { label: remote ? 'Başka birinin oturumundasınız' : st.open ? `Oturumunuz açık · ${st.guests} kişi bağlı` : 'Oturumunuz kapalı', enabled: false },
      { type: 'separator' },
      { label: 'Oturuma katıl…', accelerator: 'CmdOrCtrl+Shift+J', click: joinOther },
      { label: 'Kendi oturumuma dön', visible: remote, click: () => goHome() },
      { label: 'Davet et…', visible: !remote, enabled: st.open, click: () => exec('openShare()') },
      { label: 'Oturumu sonlandır…', enabled: st.open, click: () => endSessionFromMain() },
      { type: 'separator' },
      { label: 'Adresi kopyala', submenu: [
        { label: `Bu bilgisayar: http://localhost:${serverPort}`, click: () => clipboard.writeText(`http://localhost:${serverPort}`) },
        ...ips.map(ip => ({ label: `Ağ: http://${ip}:${serverPort}`, click: () => clipboard.writeText(`http://${ip}:${serverPort}`) })),
      ]},
      { label: 'Pencere kapatılınca (oturum açıkken)', submenu: [
        { label: 'Sor', type: 'radio', checked: closeAction === 'ask', click: () => setClose('ask') },
        { label: 'Arka planda çalışsın (tepside)', type: 'radio', checked: closeAction === 'tray', click: () => setClose('tray') },
        { label: 'Oturumu sonlandırıp çık', type: 'radio', checked: closeAction === 'quit', click: () => setClose('quit') },
      ]},
      { type: 'separator' },
      { label: 'Oturumu sonlandır ve çık', click: () => endSessionFromMain({ quit: true }) },
    ]},

    { label: 'Yardım', submenu: [
      { label: 'Tarayıcıda aç', click: () => shell.openExternal(`http://localhost:${serverPort}`) },
      { label: 'Yönetim paneli', click: () => shell.openExternal(`http://localhost:${serverPort}/admin`) },
      { type: 'separator' },
      { label: 'README', click: () => {
        const p = path.join(__dirname, '..', 'README.md');
        if (fs.existsSync(p)) shell.openPath(p);
        else dialog.showMessageBox(mainWindow, { type: 'info', message: 'README bulunamadı' });
      }},
      { label: 'Klavye kısayolları', click: () => exec(`showModal('shortcuts-modal')`) },
      { label: 'Güncellemeleri denetle…', click: async () => {
        if (!updater) return dialog.showMessageBox(mainWindow, { type: 'info', message: 'Otomatik güncelleme ayarlı değil', detail: app.isPackaged ? 'CODEV_UPDATE_URL ortam değişkenini ya da settings.json içinde "updateUrl" ayarlayın (bkz. docs/DESKTOP.md).' : 'Yalnızca kurulu uygulamada çalışır.' });
        try {
          const r = await updater.checkForUpdates();
          if (!r?.updateInfo || r.updateInfo.version === app.getVersion()) dialog.showMessageBox(mainWindow, { type: 'info', message: `CodeV ${app.getVersion()} güncel` });
        } catch (e) { dialog.showMessageBox(mainWindow, { type: 'warning', message: 'Güncelleme denetlenemedi', detail: String(e?.message || e) }); }
      }},
      { type: 'separator' },
      { label: 'CodeV hakkında', click: () => dialog.showMessageBox(mainWindow, {
        type: 'info', title: `CodeV v${app.getVersion()}`,
        message: 'CodeV: birlikte kod yazın',
        detail: `mrtcnrsln\n\nBu bilgisayar: http://localhost:${serverPort}\nAğ: ${ips.map(ip=>`http://${ip}:${serverPort}`).join(', ') || 'yok'}`
      })}
    ]}
  ]));
}

ipcMain.handle('get-server-port',    () => serverPort);
ipcMain.handle('get-platform',       () => process.platform);
ipcMain.handle('get-network-ips',    e => fromHome(e) ? getNetworkIPs() : []);
ipcMain.handle('workspace-changed', (e, p) => {
  // Reopen the last folder on the next start.
  if (fromHome(e) && typeof p === 'string' && path.isAbsolute(p) && fs.existsSync(p)) saveSettings({ workspace: p });
  return true;
});
ipcMain.handle('open-folder-dialog', async e => {
  if (!fromHome(e)) return null;
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
// Join someone else's session in this window (the address or invite link the
// user pasted on the welcome screen). Only http(s); CodeV's own page asks.
ipcMain.handle('join-remote', (e, raw) => {
  if (!fromHome(e) || !mainWindow) return { ok: false, error: 'İzin yok' };
  let u;
  try { u = new URL(String(raw || '')); } catch { return { ok: false, error: 'Geçersiz adres' }; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return { ok: false, error: 'Adres http:// ya da https:// ile başlamalı' };
  if (isHome(u.href)) { mainWindow.loadURL(u.href); return { ok: true, home: true }; }
  remoteOrigin = u.origin;
  mainWindow.loadURL(u.href);
  return { ok: true };
});
// "Oturumdan ayrıl" on a remote session's page: back to your own welcome screen.
ipcMain.handle('go-home', (_e, where) => { goHome(where === 'join' ? '?join=1' : ''); return true; });

// One CodeV per user: a second start focuses the running window.
if (!app.requestSingleInstanceLock()) app.quit();
// (Also how you get the window back when it runs in the background and the
// desktop shows no tray icons.)
app.on('second-instance', () => { if (app.isReady() && serverProcess) showWindow(); });

app.whenReady().then(async () => {
  if (!await startServer()) return;
  createWindow();
  createTray();
  setupAutoUpdate();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); else showWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
// Before quitting, ask the embedded server to write pending edits to disk
// (kill() alone lost the last ~2 s of typing; on Windows it is a hard kill).
app.on('before-quit', (e) => {
  if (tray) { try { tray.destroy(); } catch {} tray = null; }
  if (!serverProcess || quitting) return;
  e.preventDefault();
  quitting = true;
  const proc = serverProcess;
  let done = false;
  const finish = () => {
    if (done) return; done = true;
    clearTimeout(timer);
    try { proc.kill(); } catch {}
    serverProcess = null;
    if (updateOnQuit && updater) { updater.quitAndInstall(); return; }
    app.quit();
  };
  const timer = setTimeout(finish, 3000);
  proc.once('message', m => { if (m && m.type === 'flushed') finish(); });
  proc.once('exit', finish);
  // The server tells guests that the host closed CodeV and writes pending edits;
  // with endOnQuit it also ends the session (links revoked, tokens void).
  try { proc.send({ type: 'shutdown', endSession: endOnQuit }); } catch { finish(); }
});
