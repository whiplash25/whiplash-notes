const base = require('@playwright/test');
const { _electron } = base;
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SAVE_WAIT = 700;                       // autosave debounce is 400 ms

/** One isolated "computer": its own Documents\WhiplashNotes and userData. */
class Workspace {
  constructor() {
    this.root  = fs.mkdtempSync(path.join(os.tmpdir(), 'otter-test-'));
    this.notes = path.join(this.root, 'Documents', 'WhiplashNotes');
    fs.mkdirSync(this.notes, { recursive: true });
    // A wide window, so the sidebar is open. (A first run starts compact: see 6-interface.)
    fs.mkdirSync(path.join(this.root, 'userData'));
    fs.writeFileSync(path.join(this.root, 'userData', 'window-state.json'),
      JSON.stringify({ x: 60, y: 40, width: 1080, height: 720 }));
  }
  file(name) { return path.join(this.notes, name); }
  /** ageMin: how many minutes ago the note was last modified (smaller = opened first). */
  seed(name, content, ageMin = 0) {
    fs.writeFileSync(this.file(name), content, 'utf8');
    const t = new Date(Date.now() - ageMin * 60_000);
    fs.utimesSync(this.file(name), t, t);
  }
  read(name) { return fs.readFileSync(this.file(name), 'utf8'); }
  list()     { return fs.readdirSync(this.notes).filter(f => f.endsWith('.txt')).sort(); }
  all()      { return this.list().map(f => this.read(f)); }

  async launch({ waitReady = true } = {}) {
    const env = { ...process.env, OTTER_TEST_ROOT: this.root };
    delete env.ELECTRON_RUN_AS_NODE;
    this.app  = await _electron.launch({ args: ['-r', path.join(__dirname, 'harness.js'), ROOT], env });
    this.page = await this.app.firstWindow();
    this.pageErrors = [];
    this.page.on('pageerror', e => this.pageErrors.push(e.message));
    if (waitReady) await this.ready();
    return this.page;
  }
  /** init() finishes by putting the caret in the editor. */
  ready() {
    return this.page.waitForFunction(() =>
      document.querySelector('.tab-item') && document.activeElement?.id === 'editor' &&
      getSelection().rangeCount > 0, null, { timeout: 30_000 });
  }
  fault(write, partial = false) {
    return this.app.evaluate((_e, f) => Object.assign(globalThis.__faults, f), { write, partial });
  }
  /** Alt+F4 / taskbar close / Ctrl+W: closes the window without the in-app X button. */
  async osClose() {
    const closed = this.app.waitForEvent('close');
    await this.app.evaluate(() => { globalThis.__win().close(); }).catch(() => {});
    await closed;
    this.app = null;
  }
  /** Task Manager "End task" / power loss. */
  async kill() {
    const p = this.app.process();
    const gone = new Promise(r => (p.exitCode !== null ? r() : p.once('exit', r)));
    // The whole process tree, or orphaned renderer processes keep the pipes and folder open.
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    else p.kill('SIGKILL');
    await gone;
    this.app = null;
  }
  async dispose() {
    if (this.app) await this.kill().catch(() => {});
    try { fs.rmSync(this.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch { /* a leftover temp folder is not a test failure */ }
  }
}

const test = base.test.extend({
  ws: async ({}, use) => {
    const ws = new Workspace();
    await use(ws);
    await ws.dispose();
  },
});

// ── Editor helpers ───────────────────────────────────────────────────────────
const text    = page => page.evaluate(() => editorToText());
const settle  = page => page.waitForTimeout(SAVE_WAIT);
const inEditor = page => page.evaluate(() => document.activeElement === editor);

/** Type lines with plain Enter between them. */
async function typeLines(page, ...lines) {
  for (let i = 0; i < lines.length; i++) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(lines[i]);
  }
}

/** Paste through the app's real paste handler. */
const paste = (page, data) => page.evaluate(d => {
  const dt = new DataTransfer();
  for (const [type, value] of Object.entries(d)) {
    if (type.startsWith('image/')) {
      const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
      dt.items.add(new File([bytes], 'pasted.png', { type }));
    } else dt.setData(type, value);
  }
  editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, data);

/** The name Otter gives a media file: assets/<this>. */
const assetId = (bytes, ext) =>
  require('crypto').createHash('sha256').update(bytes).digest('hex').slice(0, 32) + '.' + ext;

/** Valid PNG filled with noise (incompressible, so its size is realistic). Returns base64. */
function png(size) {
  const crc = b => { const o = Buffer.alloc(4); o.writeUInt32BE(zlib.crc32(b)); return o; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([len, body, crc(body)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = require('crypto').randomBytes((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) raw[y * (size * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

module.exports = { test, expect: base.expect, text, settle, inEditor, typeLines, paste, png, assetId };
