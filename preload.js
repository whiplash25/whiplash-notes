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

  // Notebooks, pinned notes, export
  saveMeta:         meta                => ipcRenderer.invoke('meta:save', meta),
  exportWorkspace:  ()                  => ipcRenderer.invoke('workspace:export'),

  // Media files: id = "<hash>.<ext>", stored in the notes folder under assets/
  assetsBase:       ipcRenderer.sendSync('assets:base'),
  assetSave:        (name, data)        => ipcRenderer.invoke('assets:save', { name, data }),
  assetStat:        ids                 => ipcRenderer.invoke('assets:stat', ids),
  assetSaveCopy:    (id, name)          => ipcRenderer.invoke('assets:saveCopy', { id, name }),
  assetPreview:     (id, name)          => ipcRenderer.invoke('assets:preview', { id, name }),

  // Window control
  toggleAlwaysOnTop: ()                 => ipcRenderer.invoke('window:toggleAlwaysOnTop'),
  isAlwaysOnTop:     ()                 => ipcRenderer.invoke('window:isAlwaysOnTop'),
  onAlwaysOnTopChanged: cb              => ipcRenderer.on('window:aotChanged', (_e, isOn) => cb(isOn)),
  closeWindow:       ()                 => ipcRenderer.invoke('window:close'),
  minimizeWindow:    ()                 => ipcRenderer.invoke('window:minimize'),
  maximizeWindow:    ()                 => ipcRenderer.invoke('window:maximize'),
});
