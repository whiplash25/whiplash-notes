// ─────────────────────────────────────────────────────────────────────────────
//  main.js  –  Electron main process
// ─────────────────────────────────────────────────────────────────────────────

const { app, BrowserWindow, dialog, ipcMain, screen, globalShortcut } = require('electron');
const path   = require('path');
const fs     = require('fs');
const crypto = require('crypto');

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
  return { width: 680, height: 420 };   // defaults — Electron centres automatically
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
    fs.writeFileSync(tmp, content, 'utf8');
    const fd = fs.openSync(tmp, 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }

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

// Delete a note file
ipcMain.handle('notes:delete', (_event, filename) => {
  try {
    fs.rmSync(notePath(filename), { force: true });    // force: already gone is fine
    return { ok: true };
  } catch (err) {
    return { ok: false, code: err.code || '', message: err.message };
  }
});

// All notes, newest → oldest. A file that can't be read is reported, not fatal.
ipcMain.handle('notes:loadAll', async () => {
  await fs.promises.mkdir(NOTES_DIR, { recursive: true });
  const names = await fs.promises.readdir(NOTES_DIR);
  for (const n of names) {                             // left behind by a crash during a save
    if (n.endsWith(TMP_SUFFIX)) fs.promises.unlink(path.join(NOTES_DIR, n)).catch(() => {});
  }
  const failed = [];
  const notes = (await Promise.all(names.filter(f => f.endsWith('.txt')).map(f =>
    readNote(f).catch(() => { failed.push(f); return null; })))).filter(Boolean);
  return { notes: notes.sort((a, b) => b.mtime - a.mtime), failed };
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
