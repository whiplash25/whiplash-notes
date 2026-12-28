// Preloaded into Electron's main process (electron -r) BEFORE main.js.
// Redirects Documents and userData to a temp folder, so tests can never touch real
// notes, and exposes fault injection for writes / reads inside the notes folder.
const { app, BrowserWindow, dialog, shell } = require('electron');
const fs   = require('fs');
const path = require('path');

const root = process.env.OTTER_TEST_ROOT;
if (!root) throw new Error('OTTER_TEST_ROOT is not set: refusing to run against real notes');
app.setPath('documents', path.join(root, 'Documents'));
app.setPath('userData',  path.join(root, 'userData'));

// Don't steal focus from whatever the developer is doing; don't throttle when covered.
BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const NOTES = path.join(root, 'Documents', 'WhiplashNotes');
const inNotes = p => typeof p === 'string' && path.resolve(p).startsWith(NOTES + path.sep);
const faults = { write: null, partial: false };   // write: errno code such as 'ENOSPC'
globalThis.__faults = faults;
globalThis.__win = () => BrowserWindow.getAllWindows()[0];
globalThis.__hasLock = () => app.hasSingleInstanceLock();

function failWrite(file, data) {
  if (!faults.write || !inNotes(file)) return;
  // What a crash or full disk does to an in-place write: truncate, then stop part-way.
  if (faults.partial) realWriteSync(file, String(data).slice(0, Math.floor(String(data).length / 2)));
  throw Object.assign(new Error(`${faults.write}: simulated, write '${file}'`), { code: faults.write });
}
const realWriteSync = fs.writeFileSync;
const realWrite     = fs.promises.writeFile;
fs.writeFileSync         = (f, d, ...a) => { failWrite(f, d); return realWriteSync(f, d, ...a); };
fs.promises.writeFile    = async (f, d, ...a) => { failWrite(f, d); return realWrite(f, d, ...a); };

// Deleted test notes go to a folder of their own, not the developer's Recycle Bin.
globalThis.__trashFails = false;
shell.trashItem = async file => {
  if (globalThis.__trashFails) throw new Error('simulated');
  fs.mkdirSync(path.join(root, 'trash'), { recursive: true });
  fs.renameSync(file, path.join(root, 'trash', path.basename(file)));
};

// A real modal dialog would block the test run: record it and answer (1 = "Close without saving").
globalThis.__dialogs = [];
globalThis.__dialogAnswer = 1;
globalThis.__saveTo = null;                       // answers for the save / choose-folder dialogs; null = Cancel
dialog.showSaveDialog = async () => ({ canceled: !globalThis.__saveTo, filePath: globalThis.__saveTo });
dialog.showOpenDialog = async () => ({ canceled: !globalThis.__saveTo, filePaths: [globalThis.__saveTo] });
dialog.showMessageBoxSync = (_win, opts) => { globalThis.__dialogs.push(opts.detail); return globalThis.__dialogAnswer; };
