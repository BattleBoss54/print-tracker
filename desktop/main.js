/* main.js: the desktop side of Layer List (runs in Electron).
   It opens the window and is the only part that touches the disk. The screens
   live in web/ and are the same files as the browser version. */
'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, shell } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { autoUpdater } = require('electron-updater');

const WEB = path.join(__dirname, 'web');
const START = 'app://print-tracker/index.html';
const TEMP = '.print-tracker-tmp-'; // half-written files, never shown to the app

let win = null;

// Until version 1.5 the program was called Print Tracker. Its settings stay in
// the folder with that name, so that an update still knows where the Library is.
// For the same reason these keep the old name: the `name`, `appId` and `publish`
// in package.json, and the address app://print-tracker/.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'Print Tracker'));

/* ---------- Small settings of this computer: Library location, window size ---------- */

const configFile = () => path.join(app.getPath('userData'), 'config.json');
function readConfig() {
  try { return JSON.parse(fsSync.readFileSync(configFile(), 'utf8')); } catch { return {}; }
}
function saveConfig(changes) {
  fsSync.mkdirSync(path.dirname(configFile()), { recursive: true });
  fsSync.writeFileSync(configFile(), JSON.stringify({ ...readConfig(), ...changes }, null, 2));
}

/* ---------- Files ----------
   The screens can only reach folders the user picked: they send the number of
   a picked folder plus a list of plain names, never a full path. */

const roots = new Map(); // number -> folder picked by the user
function addRoot(folder) {
  const id = roots.size + 1;
  roots.set(id, folder);
  return { root: id, name: path.basename(folder) || folder, path: folder };
}
function locate(root, names) {
  const base = roots.get(root);
  if (!base || !Array.isArray(names)) throw new Error('Unknown folder.');
  for (const name of names) {
    if (typeof name !== 'string' || !name || name === '.' || name === '..' || /[/\\:\0]/.test(name)) throw new Error(`Not a valid name: ${name}`);
  }
  return path.join(base, ...names);
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const isBusy = error => ['EPERM', 'EBUSY', 'EACCES'].includes(error.code);

/* Write to a temporary file first and then swap it in, so that a crash or
   power cut cannot leave half a file. Google Drive and virus scanners may hold
   a file for a moment, so the swap is tried a few times. */
async function writeSafely(target, content) {
  const temp = path.join(path.dirname(target), TEMP + crypto.randomUUID());
  try {
    await fs.writeFile(temp, content, { flush: true });
    for (let attempt = 1; ; attempt++) {
      try { await fs.rename(temp, target); return; }
      catch (error) {
        if (!isBusy(error)) throw error;
        if (attempt === 8) break;
        await wait(attempt * 60);
      }
    }
    await fs.copyFile(temp, target); // the swap stays refused: overwrite instead
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

const operations = {
  async list(root, names) {
    const entries = await fs.readdir(locate(root, names), { withFileTypes: true });
    return entries.filter(e => (e.isFile() || e.isDirectory()) && !e.name.startsWith(TEMP))
      .map(e => ({ name: e.name, kind: e.isDirectory() ? 'directory' : 'file' }));
  },
  async kind(root, names) {
    return (await fs.stat(locate(root, names))).isDirectory() ? 'directory' : 'file';
  },
  async makeFolder(root, names) { await fs.mkdir(locate(root, names), { recursive: true }); },
  async read(root, names) {
    const file = locate(root, names);
    const [bytes, info] = await Promise.all([fs.readFile(file), fs.stat(file)]);
    return { bytes, modified: info.mtimeMs };
  },
  async write(root, names, bytes) { await writeSafely(locate(root, names), bytes); },
  /* Deleted things go to the Recycle Bin where the drive has one. */
  async remove(root, names) {
    if (!names.length) throw new Error('The Library itself cannot be deleted here.');
    const target = locate(root, names);
    await fs.stat(target);
    try { await shell.trashItem(target); }
    catch { await fs.rm(target, { recursive: true, maxRetries: 5, retryDelay: 100 }); }
  },
  async showFolder(root, names) {
    const problem = await shell.openPath(locate(root, names));
    if (problem) throw new Error(problem);
  },

  /* ---------- Updates (see below) ---------- */

  async updateState() { return update; },
  async updateCheck() { await checkForUpdate(); return update; },
  // Closes the program, installs the new version and opens it again.
  async updateInstall() { if (update.state === 'ready') setImmediate(() => autoUpdater.quitAndInstall(true, true)); },

  /* ---------- Choosing and remembering the Library ---------- */

  async choose() {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Choose your Library folder', buttonLabel: 'Use this folder', properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    if (canceled || !filePaths.length) return null;
    await fs.mkdir(filePaths[0], { recursive: true });
    return addRoot(filePaths[0]);
  },
  async makeDefault() {
    const folder = path.join(app.getPath('documents'), 'Layer List Library');
    await fs.mkdir(folder, { recursive: true });
    return addRoot(folder);
  },
  async remember(root, names) { saveConfig({ library: locate(root, names) }); },
  async remembered() {
    const { library } = readConfig();
    if (!library) return null;
    const found = await fs.stat(library).then(s => s.isDirectory(), () => false);
    return { ...addRoot(library), missing: !found };
  },
};

ipcMain.handle('files', async (event, name, ...args) => {
  if (!event.senderFrame?.url.startsWith('app://print-tracker/')) throw new Error('Not allowed.');
  if (!Object.hasOwn(operations, name)) throw new Error('Unknown request.');
  // Errors lose their code on the way to the screens, so send it along.
  try { return { ok: true, value: await operations[name](...args) }; }
  catch (error) { return { ok: false, code: error.code, message: error.message }; }
});

/* ---------- Updates ----------
   New versions come from the "Releases" page of the GitHub project named under
   build > publish in package.json. The download runs in the background and its
   checksum is verified; it is installed when the user says so, or else the next
   time the program closes. The Library is never touched by an update. */

let update = { state: 'idle', version: app.getVersion() };
function setUpdate(state, details = {}) {
  update = { state, version: app.getVersion(), ...details };
  win?.webContents.send('update', update);
}
autoUpdater.logger = null;
autoUpdater.on('update-available', info => setUpdate('downloading', { next: info.version, percent: 0 }));
autoUpdater.on('download-progress', p => setUpdate('downloading', { next: update.next, percent: Math.round(p.percent) }));
autoUpdater.on('update-not-available', () => setUpdate('latest'));
autoUpdater.on('update-downloaded', info => setUpdate('ready', { next: info.version }));
autoUpdater.on('error', error => setUpdate('failed', {
  // 404: the project or its first release does not exist (or is private).
  reason: /404|No published versions/i.test(error.message) ? 'No versions have been published yet.' : 'Could not reach the update page. Check your internet connection.',
}));

async function checkForUpdate() {
  if (['checking', 'downloading', 'ready'].includes(update.state)) return;
  if (!app.isPackaged && !autoUpdater.forceDevUpdateConfig) { setUpdate('failed', { reason: 'Updates only work in the installed program.' }); return; }
  setUpdate('checking');
  await autoUpdater.checkForUpdates().catch(() => {}); // the 'error' event above reports it
}

/* ---------- Serving the screens to the window ---------- */

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
const { importMapHash } = require('./web/build-info.json');
// Only the program's own files may run; nothing is loaded from the internet.
const POLICY = `default-src 'none'; script-src 'self' '${importMapHash}'; worker-src 'self'; style-src 'self' 'unsafe-inline'; `
  + "img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";
// The STEP reader (web/occt) builds small functions while it runs, which the
// policy above forbids. It runs apart from the screens, without access to them
// or to files, and gets this policy for itself.
const STEP_POLICY = "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self'";

async function serve(request) {
  const file = path.normalize(path.join(WEB, decodeURIComponent(new URL(request.url).pathname)));
  const type = TYPES[path.extname(file)];
  if (!file.startsWith(WEB + path.sep) || !type) return new Response('Not found', { status: 404 });
  try {
    return new Response(await fs.readFile(file), { headers: { 'content-type': type.startsWith('text/') ? type + '; charset=utf-8' : type, 'content-security-policy': file.startsWith(path.join(WEB, 'occt') + path.sep) ? STEP_POLICY : POLICY } });
  } catch { return new Response('Not found', { status: 404 }); }
}

/* ---------- The window ---------- */

function openWindow() {
  const { bounds, maximized } = readConfig();
  win = new BrowserWindow({
    width: 1360, height: 900, ...bounds, minWidth: 480, minHeight: 500,
    title: 'Layer List', icon: path.join(__dirname, 'icon.png'), backgroundColor: '#fff8ea', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  setTimeout(() => { if (win && !win.isVisible()) win.show(); }, 4000); // in case drawing is slow
  win.on('close', () => saveConfig({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }));
  win.on('closed', () => { win = null; });

  // Closing with unsaved changes (the app asks to stay open).
  win.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', message: 'Close without saving?', detail: 'Your changes on this page will be lost.',
      buttons: ['Keep editing', 'Close'], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (choice === 1) event.preventDefault();
  });
  // Links to web pages open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => { if (!url.startsWith('app://print-tracker/')) event.preventDefault(); });
  win.loadURL(START);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    app.setAppUserModelId('com.printtracker.desktop');
    // The menu bar is hidden (Alt shows it); it gives the zoom and copy shortcuts.
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'editMenu' },
      { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CommandOrControl+=', visible: false }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    ]));
    app.on('browser-window-created', (event, w) => w.setAutoHideMenuBar(true));
    protocol.handle('app', serve);
    openWindow();
    // Look for a new version shortly after starting, then every 6 hours.
    if (app.isPackaged) {
      setTimeout(checkForUpdate, 5000);
      setInterval(checkForUpdate, 6 * 60 * 60 * 1000);
    }
  });
}
