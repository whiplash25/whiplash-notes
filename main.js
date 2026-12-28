// ─────────────────────────────────────────────────────────────────────────────
//  main.js  –  Electron main process
// ─────────────────────────────────────────────────────────────────────────────

const { app, BrowserWindow, dialog, ipcMain, screen, shell, globalShortcut } = require('electron');
const path   = require('path');
const fs     = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

// ── Startup speed optimizations ──────────────────────────────────────────────
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');  // avoid cache errors
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess'); // skip spare renderer

let mainWindow;

// ── Single instance ───────────────────────────────────────────────────────────
// Two copies would overwrite each other's notes. A second start focuses the first window.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) app.quit();
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

// ── Notes directory ───────────────────────────────────────────────────────────
// Saved to the user's Documents folder so they're easy to find and open
// in any text editor: C:\Users\<you>\Documents\WhiplashNotes\
const NOTES_DIR      = path.join(app.getPath('documents'), 'WhiplashNotes');
const ASSETS_DIR     = path.join(NOTES_DIR, 'assets');        // images, audio, attachments
const META_FILE      = path.join(NOTES_DIR, '.otter.json');   // notebooks and pinned notes
const WIN_STATE_FILE = path.join(app.getPath('userData'),  'window-state.json');

function ensureNotesDir() {
  if (!fs.existsSync(NOTES_DIR)) fs.mkdirSync(NOTES_DIR, { recursive: true });
}

// ── Window state persistence ──────────────────────────────────────────────────
function loadWinState() {
  try {
    const state = JSON.parse(fs.readFileSync(WIN_STATE_FILE, 'utf8'));
    // Make sure the top-left corner is still on a connected display
    const onScreen = screen.getAllDisplays().some(({ workArea: a }) =>
      state.x >= a.x && state.x < a.x + a.width &&
      state.y >= a.y && state.y < a.y + a.height
    );
    if (onScreen) return state;          // { x, y, width, height }
  } catch { /* first run or corrupt file */ }
  return { width: 680, height: 420 };    // compact, to float over a video — Electron centres automatically
}

function saveWinState(win) {
  if (win.isMinimized() || win.isMaximized()) return;
  try { fs.writeFileSync(WIN_STATE_FILE, JSON.stringify(win.getBounds()), 'utf8'); }
  catch { /* non-fatal */ }
}

// ── Window ────────────────────────────────────────────────────────────────────
function createWindow() {
  const winState = loadWinState();

  mainWindow = new BrowserWindow({
    ...winState,            // x, y, width, height (or just width/height on first run)
    minWidth:       340,
    minHeight:      200,
    frame:          false,
    transparent:    true,
    roundedCorners: true,
    alwaysOnTop:    false,  // floating starts OFF; toggle with Ctrl+Alt+T or the status bar
    resizable:      true,
    hasShadow:      true,
    show:           false,  // don't show until content is painted
    icon:           path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload:          path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration:  false,
      devTools:         false,
    },
  });

  mainWindow.loadFile('index.html');

  // Show as soon as the renderer has painted — avoids white/blank flash
  mainWindow.once('ready-to-show', () => mainWindow.show());

  mainWindow.on('close', () => saveWinState(mainWindow));

  // The renderer saves in beforeunload and blocks the close / reload only if that failed.
  mainWindow.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      title: 'Otter',
      message: 'Your latest changes could not be saved.',
      detail: `${lastSaveError}\n\nKeep Otter open to try again, or copy your text somewhere else first.`,
      buttons: ['Keep Otter open', 'Close without saving'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (choice === 1) event.preventDefault();      // = let the window close
  });

  // The app is a single local page: never navigate away (e.g. a file dropped on the window).
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

// ── IPC: File operations ──────────────────────────────────────────────────────

const TMP_SUFFIX = '.otter-tmp';
let lastSaveError = '';

/** Full path of a note. Only plain "something.txt" names inside the notes folder are allowed. */
function notePath(filename) {
  if (typeof filename !== 'string' || !/^[^<>:"/\\|?*\x00-\x1f]+\.txt$/i.test(filename)) {
    throw new Error('Invalid note name');
  }
  return path.join(NOTES_DIR, filename);
}

/** Identifies one version of a file: "mtime:size:hash". */
const revOf    = (stat, data) => `${stat.mtimeMs}:${stat.size}:${crypto.createHash('sha1').update(data).digest('hex')}`;
const sameStat = (rev, stat)  => !!rev && rev.startsWith(`${stat.mtimeMs}:${stat.size}:`);
const sameData = (rev, data)  => !!rev && rev.endsWith(':' + crypto.createHash('sha1').update(data).digest('hex'));

function writeSynced(fp, data) {
  fs.writeFileSync(fp, data);
  const fd = fs.openSync(fp, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

/** Write a file completely or not at all. */
function writeAtomic(fp, data) {
  const tmp = fp + TMP_SUFFIX;
  try { writeSynced(tmp, data); fs.renameSync(tmp, fp); }
  catch (err) { try { fs.unlinkSync(tmp); } catch { /* never created */ } throw err; }
}

/** Run fn and turn an exception into { ok: false, code, message } for the page. */
const attempt = async fn => {
  try { return { ok: true, ...(await fn()) }; }
  catch (err) { return { ok: false, code: err.code || '', message: err.message }; }
};

async function readNote(filename) {
  const fp = path.join(NOTES_DIR, filename);
  const [stat, data] = await Promise.all([fs.promises.stat(fp), fs.promises.readFile(fp)]);
  return { filename, content: data.toString('utf8'), mtime: stat.mtimeMs, rev: revOf(stat, data) };
}

/** Copy of a file that was changed outside Otter, so saving over it loses nothing. */
function keepOtherVersion(fp) {
  for (let i = 1; ; i++) {
    const copy = fp.replace(/\.txt$/i, ` (other version${i > 1 ? ' ' + i : ''}).txt`);
    try { fs.copyFileSync(fp, copy, fs.constants.COPYFILE_EXCL); return copy; }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
}

/**
 * Save a note as plain text. The text goes to a temporary file first, which then replaces the
 * note in one step: a crash or full disk leaves the previous version whole.
 * `base` is the version (rev) the edit started from, used to notice changes made elsewhere.
 */
function saveNote({ filename, content, base }) {
  let tmp = null, copy = null;
  try {
    const fp = notePath(filename);
    ensureNotesDir();
    const stat = fs.statSync(fp, { throwIfNoEntry: false });
    if (stat) fs.accessSync(fp, fs.constants.W_OK);    // respect the read-only flag

    tmp = fp + TMP_SUFFIX;
    writeSynced(tmp, content);

    let conflict = null;
    if (stat && !sameStat(base, stat)) {
      const onDisk = fs.readFileSync(fp);
      if (!sameData(base, onDisk) && onDisk.toString('utf8') !== content) {
        copy = keepOtherVersion(fp);
        const cs = fs.statSync(copy);
        conflict = { filename: path.basename(copy), content: onDisk.toString('utf8'), mtime: cs.mtimeMs, rev: revOf(cs, onDisk) };
      }
    }
    fs.renameSync(tmp, fp);
    return { ok: true, rev: revOf(fs.statSync(fp), Buffer.from(content, 'utf8')), conflict };
  } catch (err) {
    for (const leftover of [tmp, copy]) {
      if (leftover) try { fs.unlinkSync(leftover); } catch { /* never created */ }
    }
    lastSaveError = err.message;
    return { ok: false, code: err.code || '', message: err.message };
  }
}

ipcMain.handle('notes:save', (_event, note) => saveNote(note));
// Synchronous version for beforeunload, when the page cannot wait for a promise.
ipcMain.on('notes:saveSync', (event, note) => { event.returnValue = saveNote(note); });

// Delete a note: it goes to the Recycle Bin. If that fails the note stays; it is never erased instead.
ipcMain.handle('notes:delete', (_event, filename) => attempt(async () => {
  const fp = notePath(filename);
  if (!fs.existsSync(fp)) return;                      // already gone is fine
  try { await shell.trashItem(fp); }
  catch { throw new Error('it could not be moved to the Recycle Bin'); }
}));

// All notes, newest → oldest. A file that can't be read is reported, not fatal.
ipcMain.handle('notes:loadAll', async () => {
  await fs.promises.mkdir(NOTES_DIR, { recursive: true });
  const names = await fs.promises.readdir(NOTES_DIR);
  for (const n of names) {                             // left behind by a crash during a save
    if (n.endsWith(TMP_SUFFIX)) fs.promises.unlink(path.join(NOTES_DIR, n)).catch(() => {});
  }
  fs.promises.readdir(ASSETS_DIR).then(list => list.filter(n => n.endsWith(TMP_SUFFIX))
    .forEach(n => fs.promises.unlink(path.join(ASSETS_DIR, n)).catch(() => {}))).catch(() => {});
  const failed = [];
  const notes = (await Promise.all(names.filter(f => f.endsWith('.txt')).map(f =>
    readNote(f).catch(() => { failed.push(f); return null; })))).filter(Boolean);
  return { notes: notes.sort((a, b) => b.mtime - a.mtime), failed, meta: readMeta() };
});

// What changed on disk compared with `known` ({ filename: rev }): notes edited, added or
// removed by another program.
ipcMain.handle('notes:refresh', async (_event, known) => {
  let names;
  try { names = (await fs.promises.readdir(NOTES_DIR)).filter(f => f.endsWith('.txt')); }
  catch { return { changed: [], removed: [] }; }
  const changed = (await Promise.all(names.map(async f => {
    try {
      if (known[f] && sameStat(known[f], await fs.promises.stat(path.join(NOTES_DIR, f)))) return null;
      return await readNote(f);
    } catch { return null; }                           // locked or just deleted: next time
  }))).filter(Boolean);
  const present = new Set(names);
  return { changed, removed: Object.keys(known).filter(f => !present.has(f)) };
});

// ── Notebooks and pinned notes ────────────────────────────────────────────────
// { notebooks: [name], notes: { filename: { notebook, pinned } } } — kept next to the notes,
// so it travels with a copy of the folder. Tags are part of the text itself (#tag).
function readMeta() {
  let raw;
  try { raw = fs.readFileSync(META_FILE, 'utf8'); }
  catch (err) { return err.code === 'ENOENT' ? null : { unreadable: true }; }   // in use: must not be replaced
  try { return JSON.parse(raw); }
  catch { try { fs.copyFileSync(META_FILE, META_FILE + '.damaged'); } catch { /* non-fatal */ } return null; }
}
ipcMain.handle('meta:save', (_event, meta) => attempt(() => {
  ensureNotesDir();
  writeAtomic(META_FILE, JSON.stringify(meta, null, 2));
}));

// ── Media files ───────────────────────────────────────────────────────────────
// Stored once per content in assets/<hash>.<ext>; notes refer to them by that name.
const ASSET_ID = /^[0-9a-f]{32}\.[a-z0-9]{1,8}$/;
function assetPath(id) {
  if (typeof id !== 'string' || !ASSET_ID.test(id)) throw new Error('Invalid asset name');
  return path.join(ASSETS_DIR, id);
}
const sizeOf = async fp => { try { return (await fs.promises.stat(fp)).size; } catch { return null; } };

ipcMain.on('assets:base', event => { event.returnValue = pathToFileURL(ASSETS_DIR).href + '/'; });

ipcMain.handle('assets:save', (_event, { name, data }) => attempt(async () => {
  const bytes = Buffer.from(data);
  const ext   = path.extname(String(name)).slice(1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';
  const id    = `${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`;
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  if (await sizeOf(assetPath(id)) !== bytes.length) writeAtomic(assetPath(id), bytes);
  return { id, size: bytes.length };
}));

// { id: size in bytes, or null if the file is missing }
ipcMain.handle('assets:stat', async (_event, ids) =>
  Object.fromEntries(await Promise.all(ids.filter(id => ASSET_ID.test(id)).map(async id => [id, await sizeOf(assetPath(id))]))));

ipcMain.handle('assets:saveCopy', (_event, { id, name }) => attempt(async () => {
  const from = assetPath(id);
  await fs.promises.access(from);
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(app.getPath('downloads'), path.basename(String(name)) || id),
  });
  if (canceled) return { canceled: true };
  await fs.promises.copyFile(from, filePath);
}));

// Only PDFs open inside Otter; other attachments can be saved, never launched from a note.
ipcMain.handle('assets:preview', (_event, { id, name }) => attempt(async () => {
  const fp = assetPath(id);
  if (!id.endsWith('.pdf')) throw new Error('Only PDF files can be previewed');
  await fs.promises.access(fp);
  const win = new BrowserWindow({
    parent: mainWindow, width: 860, height: 960, autoHideMenuBar: true, title: String(name),
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { plugins: true, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.on('page-title-updated', event => event.preventDefault());
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadURL(pathToFileURL(fp).href);
}));

// ── Export ────────────────────────────────────────────────────────────────────
// A plain folder with every note, the notebook data and each media file a note links to.
// Restoring = copying its contents back into Documents\WhiplashNotes.
ipcMain.handle('workspace:export', () => attempt(async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Export workspace', buttonLabel: 'Export here', properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths.length) return { canceled: true };
  const day  = new Date().toLocaleDateString('sv');
  const base = path.join(filePaths[0], `Otter export ${day}`);
  let folder = base;
  for (let i = 2; fs.existsSync(folder); i++) folder = `${base} (${i})`;
  await fs.promises.mkdir(path.join(folder, 'assets'), { recursive: true });

  const copy = async (from, to) => {
    await fs.promises.copyFile(from, to);
    const { atime, mtime } = await fs.promises.stat(from);
    await fs.promises.utimes(to, atime, mtime);          // note order depends on the dates
  };
  const names  = (await fs.promises.readdir(NOTES_DIR)).filter(f => f.endsWith('.txt'));
  const linked = new Set();
  for (const f of names) {
    const text = await fs.promises.readFile(path.join(NOTES_DIR, f), 'utf8');
    for (const m of text.matchAll(/\(assets\/([0-9a-f]{32}\.[a-z0-9]{1,8})\)/g)) linked.add(m[1]);
    await copy(path.join(NOTES_DIR, f), path.join(folder, f));
  }
  if (fs.existsSync(META_FILE)) await copy(META_FILE, path.join(folder, '.otter.json'));
  let missing = 0;
  for (const id of linked) {
    if (await sizeOf(assetPath(id)) === null) missing++;
    else await copy(assetPath(id), path.join(folder, 'assets', id));
  }
  return { folder, notes: names.length, files: linked.size - missing, missing };
}));

// ── IPC: Window controls ──────────────────────────────────────────────────────

// Toggle always-on-top, tell the renderer (so the status label follows), return the new state.
// Shared by the status-bar click and the global shortcut.
const AOT_SHORTCUT = 'CommandOrControl+Alt+T';

function toggleAlwaysOnTop() {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const next = !mainWindow.isAlwaysOnTop();
  mainWindow.setAlwaysOnTop(next, 'screen-saver');
  mainWindow.webContents.send('window:aotChanged', next);
  return next;
}

ipcMain.handle('window:toggleAlwaysOnTop', toggleAlwaysOnTop);
ipcMain.handle('window:isAlwaysOnTop', () => !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isAlwaysOnTop());

// Close the window
ipcMain.handle('window:close', () => {
  mainWindow.close();
});

// Minimize the window
ipcMain.handle('window:minimize', () => {
  mainWindow.minimize();
});

// Toggle maximize / restore
ipcMain.handle('window:maximize', () => {
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
  return mainWindow.isMaximized();
});

// ── App lifecycle ─────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  if (!isFirstInstance) return;
  try { ensureNotesDir(); } catch { /* reported when a note is saved */ }
  createWindow();
  // Works even when the window isn't focused (it usually floats over another app).
  if (!globalShortcut.register(AOT_SHORTCUT, toggleAlwaysOnTop)) {
    console.warn(`Could not register ${AOT_SHORTCUT} (already in use by another app)`);
  }
});

app.on('will-quit', () => globalShortcut.unregisterAll());

app.on('window-all-closed', () => app.quit());
