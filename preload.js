// ─────────────────────────────────────────────────────────────────────────────
//  preload.js  –  Secure IPC bridge
// ─────────────────────────────────────────────────────────────────────────────

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('notesAPI', {
  // File operations
  // note = { filename, content, base }; result = { ok, rev, conflict } or { ok: false, code, message }
  save:             note                => ipcRenderer.invoke('notes:save', note),
  saveSync:         note                => ipcRenderer.sendSync('notes:saveSync', note),
  delete:           filename            => ipcRenderer.invoke('notes:delete', filename),
  loadAll:          ()                  => ipcRenderer.invoke('notes:loadAll'),
  refresh:          known               => ipcRenderer.invoke('notes:refresh', known),

  // Window control
  toggleAlwaysOnTop: ()                 => ipcRenderer.invoke('window:toggleAlwaysOnTop'),
  isAlwaysOnTop:     ()                 => ipcRenderer.invoke('window:isAlwaysOnTop'),
  onAlwaysOnTopChanged: cb              => ipcRenderer.on('window:aotChanged', (_e, isOn) => cb(isOn)),
  closeWindow:       ()                 => ipcRenderer.invoke('window:close'),
  minimizeWindow:    ()                 => ipcRenderer.invoke('window:minimize'),
  maximizeWindow:    ()                 => ipcRenderer.invoke('window:maximize'),
});
