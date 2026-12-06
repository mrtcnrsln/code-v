const { app, BrowserWindow, Menu, shell, dialog, ipcMain, Tray, nativeImage, clipboard } = require('electron');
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
    env: { ...process.env, PORT: String(settings.port || 3030), WORKSPACE: workspace, MODE: 'client', ELECTRON: '1', CODEV_DATA_DIR: dataDir },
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

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 920, minWidth: 800, minHeight: 600,
    title: 'CodeV — Collaborative Editor',
    icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#0d0f14', show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.js') }
  });

  const origin = `http://localhost:${serverPort}`;
  mainWindow.loadURL(origin);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  // Only CodeV's own pages open inside the app; everything else goes to the browser.
  const isOwn = url => url === origin || url.startsWith(origin + '/');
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
  tray.setToolTip(`CodeV — http://localhost:${serverPort}`);
  const ips = getNetworkIPs();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'CodeV', enabled: false },
    { type: 'separator' },
    { label: `Local:   http://localhost:${serverPort}`, enabled: false },
    ...ips.map(ip => ({ label: `Network: http://${ip}:${serverPort}`, click: () => clipboard.writeText(`http://${ip}:${serverPort}`) })),
    { type: 'separator' },
    { label: 'Open Editor', click: () => { if (mainWindow) mainWindow.focus(); else createWindow(); } },
    { label: 'Copy Local URL', click: () => clipboard.writeText(`http://localhost:${serverPort}`) },
    { type: 'separator' },
    { label: 'Quit CodeV', click: () => app.quit() }
  ]));
  tray.on('double-click', () => { if (mainWindow) mainWindow.focus(); else createWindow(); });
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
  const exec  = js => mainWindow?.webContents.executeJavaScript(js);

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ label: app.name, submenu: [
      { role: 'about' }, { type: 'separator' }, { role: 'services' },
      { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' }, { role: 'quit' }
    ]}] : []),

    { label: 'File', submenu: [
      { label: 'Open Folder…', accelerator: 'CmdOrCtrl+O', click: async () => {
        const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
        if (!result.canceled && result.filePaths[0]) {
          // JSON.stringify: a folder name with quotes must not break out of the JS string
          exec(`openFolderPath(${JSON.stringify(result.filePaths[0])})`);
        }
      }},
      { label: 'Add Folder to Workspace…', click: async () => {
        const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
        if (!result.canceled && result.filePaths[0]) exec(`addFolderPath(${JSON.stringify(result.filePaths[0])})`);
      }},
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => exec('saveFile()') },
      { type: 'separator' },
      isMac ? { role: 'close' } : { role: 'quit' }
    ]},

    { label: 'Edit', submenu: [
      // Undo/redo go to the shared (Yjs) undo stack so only your own edits are undone.
      { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: (_, win) => win?.webContents.executeJavaScript('window.codevUndo ? window.codevUndo() : document.execCommand("undo")').catch(() => {}) },
      { label: 'Redo', accelerator: process.platform === 'darwin' ? 'Shift+Cmd+Z' : 'Ctrl+Y', click: (_, win) => win?.webContents.executeJavaScript('window.codevRedo ? window.codevRedo() : document.execCommand("redo")').catch(() => {}) },
      { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      { type: 'separator' },
      { label: 'Find in Files', accelerator: 'CmdOrCtrl+Shift+F', click: () => exec('toggleSearch()') },
      { label: 'Format Document', accelerator: 'Shift+Alt+F', click: () => exec('formatDocument()') },
    ]},

    { label: 'View', submenu: [
      { role: 'reload' }, { role: 'forceReload' }, { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
      { role: 'togglefullscreen' }, { type: 'separator' },
      { label: 'Toggle Sidebar',  click: () => exec(`document.getElementById('sidebar').classList.toggle('collapsed')`) },
      { label: 'Split Editor',    accelerator: 'CmdOrCtrl+\\\\', click: () => exec('toggleSplitEditor(!splitEnabled)') },
      { label: 'Toggle Terminal', click: () => exec(`switchRTab(document.querySelector('.rtab.active')?.textContent==='Terminal'?'chat':'terminal')`) },
      { type: 'separator' },
      { label: 'Developer Tools', accelerator: 'CmdOrCtrl+Shift+I', click: () => mainWindow?.webContents.toggleDevTools() }
    ]},

    { label: 'Git', submenu: [
      { label: 'Refresh Status', click: () => exec(`switchSTab('git');refreshGit()`) },
      { label: 'Pull',           click: () => exec('gitPull()') },
      { label: 'Push',           click: () => exec('gitPush()') },
      { label: 'Fetch',          click: () => exec('gitFetch()') },
      { type: 'separator' },
      { label: 'Clone Repository…', click: () => exec(`showModal('clone-modal')`) },
      { label: 'New Branch…',       click: () => exec('showBranchInput()') },
    ]},

    { label: 'Session', submenu: [
      { label: `Local:   http://localhost:${serverPort}`, enabled: false },
      ...ips.map(ip => ({ label: `Network: http://${ip}:${serverPort}`, enabled: false })),
      { type: 'separator' },
      { label: 'Copy Local URL',   click: () => clipboard.writeText(`http://localhost:${serverPort}`) },
      ...ips.map(ip => ({ label: `Copy Network URL (${ip})`, click: () => clipboard.writeText(`http://${ip}:${serverPort}`) })),
      { type: 'separator' },
      { label: 'Share Session…',   click: () => exec(`showModal('share-modal');document.getElementById('share-url').textContent=location.href`) },
    ]},

    { label: 'Help', submenu: [
      { label: 'Open in Browser', click: () => shell.openExternal(`http://localhost:${serverPort}`) },
      { label: 'Admin Panel',     click: () => shell.openExternal(`http://localhost:${serverPort}/admin`) },
      { type: 'separator' },
      { label: 'View README', click: () => {
        const p = path.join(__dirname, '..', 'README.md');
        if (fs.existsSync(p)) shell.openPath(p);
        else dialog.showMessageBox(mainWindow, { type: 'info', message: 'README not found' });
      }},
      { label: 'Keyboard Shortcuts', click: () => dialog.showMessageBox(mainWindow, {
        type: 'info', title: 'Keyboard Shortcuts',
        message: 'CodeV Keyboard Shortcuts',
        detail: [
          'Ctrl+S          Save + create snapshot',
          'Ctrl+W          Close current tab',
          'Ctrl+\\          Toggle split editor',
          'Ctrl+Shift+F    Search across all files',
          'Shift+Alt+F     Format with Prettier',
          'Ctrl+G          Add comment at cursor',
          'Alt+Click       Add cursor (multi-cursor)',
          'Ctrl+Z          Undo',
          'Ctrl+L          Clear terminal',
          '↑ / ↓           Terminal command history',
        ].join('\n')
      })},
      { label: 'Check for Updates…', click: async () => {
        if (!updater) return dialog.showMessageBox(mainWindow, { type: 'info', message: 'Automatic updates are not configured', detail: app.isPackaged ? 'Set CODEV_UPDATE_URL or "updateUrl" in settings.json (see docs/DESKTOP.md).' : 'Only available in the installed app.' });
        try {
          const r = await updater.checkForUpdates();
          if (!r?.updateInfo || r.updateInfo.version === app.getVersion()) dialog.showMessageBox(mainWindow, { type: 'info', message: `CodeV ${app.getVersion()} is up to date` });
        } catch (e) { dialog.showMessageBox(mainWindow, { type: 'warning', message: 'Update check failed', detail: String(e?.message || e) }); }
      }},
      { type: 'separator' },
      { label: 'About CodeV', click: () => dialog.showMessageBox(mainWindow, {
        type: 'info', title: `CodeV v${app.getVersion()}`,
        message: 'CodeV — Collaborative Code Editor',
        detail: `By mrtcnrsln\n\nLocal:   http://localhost:${serverPort}\nNetwork: ${ips.map(ip=>`http://${ip}:${serverPort}`).join(', ') || 'N/A'}`
      })}
    ]}
  ]));
}

ipcMain.handle('get-server-port',    () => serverPort);
ipcMain.handle('get-platform',       () => process.platform);
ipcMain.handle('get-network-ips',    () => getNetworkIPs());
ipcMain.handle('workspace-changed', (e, p) => {
  // Reopen the last folder on the next start.
  if (typeof p === 'string' && path.isAbsolute(p) && fs.existsSync(p)) saveSettings({ workspace: p });
  return true;
});
ipcMain.handle('open-folder-dialog', async () => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

// One CodeV per user: a second start focuses the running window.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });

app.whenReady().then(async () => {
  if (!await startServer()) return;
  createWindow();
  createTray();
  setupAutoUpdate();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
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
  try { proc.send({ type: 'shutdown' }); } catch { finish(); }
});
