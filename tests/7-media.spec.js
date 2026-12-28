// Area 7: images, audio, attachments, export
const { test, expect, text, settle, paste, png, assetId } = require('./helpers');
const fs   = require('fs');
const path = require('path');

const A = 'note_20260101_100000.txt';
const B = 'note_20260101_110000.txt';

/** Silent 16-bit mono WAV. */
function wav(seconds) {
  const b = Buffer.alloc(44 + 16000 * seconds);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(b.length - 44, 40);
  return b;
}
/** Put a file into assets/ and return its id. */
function asset(ws, bytes, ext) {
  const id = assetId(bytes, ext);
  fs.mkdirSync(ws.file('assets'), { recursive: true });
  fs.writeFileSync(ws.file(`assets/${id}`), bytes);
  return id;
}
const assets = ws => (fs.existsSync(ws.file('assets')) ? fs.readdirSync(ws.file('assets')).sort() : []);
const pick = async (page, command, files) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'),
    page.keyboard.type(command).then(() => page.keyboard.press('Enter'))]);
  await chooser.setFiles(files);
};

test('/image, /audio and /file add cards at the caret; the same file is stored once', async ({ ws }) => {
  const img = Buffer.from(png(30), 'base64'), memo = wav(2), pdf = Buffer.from('%PDF-1.4 test');
  const page = await ws.launch();
  await page.keyboard.type('before');
  await page.keyboard.press('Enter');
  await pick(page, '/image', { name: 'photo.png', mimeType: 'image/png', buffer: img });
  await expect(page.locator('.media')).toHaveCount(1);
  await pick(page, '/audio', { name: 'memo [1].wav', mimeType: 'audio/wav', buffer: memo });
  await expect(page.locator('.media')).toHaveCount(2);
  await pick(page, '/file', [{ name: 'plan.pdf', mimeType: 'application/pdf', buffer: pdf }, { name: 'again.png', mimeType: 'image/png', buffer: img }]);
  await expect(page.locator('.media')).toHaveCount(4);
  await page.keyboard.type('after');
  await settle(page);
  const [i, a, p] = [assetId(img, 'png'), assetId(memo, 'wav'), assetId(pdf, 'pdf')];
  const saved = `before\n![](assets/${i})\n[memo \\[1\\].wav](assets/${a})\n[plan.pdf](assets/${p})\n![](assets/${i})\nafter`;
  expect(ws.all()).toEqual([saved]);
  expect(assets(ws)).toEqual([i, a, p].sort());
  await ws.kill();
  const again = await ws.launch();
  expect(await text(again)).toBe(saved);
  await expect(again.locator('.media-name')).toHaveText(['memo [1].wav', 'plan.pdf']);
  await expect(again.locator('.file-size')).toHaveText('PDF · 13 B');
  expect(ws.pageErrors).toEqual([]);
});

test('files dropped on the note are added; a dropped folder is refused with a reason', async ({ ws }) => {
  ws.seed(A, 'note');
  const page = await ws.launch();
  const drop = (name, bytes) => page.evaluate(([n, b]) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(b)], n));
    const box = editor.getBoundingClientRect();
    const at = { clientX: box.left + 60, clientY: box.bottom - 40, dataTransfer: dt, bubbles: true, cancelable: true };
    editor.dispatchEvent(new DragEvent('dragover', at));
    editor.dispatchEvent(new DragEvent('drop', at));
  }, [name, [...bytes]]);
  await drop('data.csv', Buffer.from('a,b'));
  await expect(page.locator('.media-file .media-name')).toHaveText('data.csv');
  await expect(page.locator('#canvas')).not.toHaveClass(/dropping/);
  await settle(page);
  expect(ws.read(A)).toBe(`note\n[data.csv](assets/${assetId(Buffer.from('a,b'), 'csv')})`);
  await page.evaluate(() => addFiles([{ name: 'Folder', size: 0, arrayBuffer: () => Promise.reject(new Error('it could not be read')) }]));
  await expect(page.locator('#status-text')).toContainText('Could not add Folder: it could not be read');
});

test('image: resize, caption, lightbox', async ({ ws }) => {
  const id = asset(ws, Buffer.from(png(400), 'base64'), 'png');
  ws.seed(A, `top\n![](assets/${id})\nbottom`);
  const page = await ws.launch();
  const frame = page.locator('.media-frame');
  await expect.poll(() => frame.evaluate(f => f.offsetWidth)).toBe(400);
  const box = await frame.boundingBox();
  await page.mouse.move(box.x + box.width, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 50, box.y + 100, { steps: 4 });
  await page.mouse.up();
  await page.click('.media-caption');
  await page.keyboard.type('Low [tide] | dusk');
  await page.keyboard.press('Enter');
  await settle(page);
  expect(ws.read(A)).toBe(`top\n![Low \\[tide\\] | dusk|300](assets/${id})\nbottom`);
  await page.click('.media-frame img');
  await expect(page.locator('#lightbox')).toBeVisible();
  await expect(page.locator('#lightbox p')).toHaveText('Low [tide] | dusk');
  await page.keyboard.press('Escape');
  await expect(page.locator('#lightbox')).toBeHidden();
});

test('audio: play, seek, speed; stops when another note opens', async ({ ws }) => {
  const id = asset(ws, wav(20), 'wav');
  ws.seed(A, `[memo.wav](assets/${id})`, 1);
  ws.seed(B, 'other', 5);
  const page = await ws.launch();
  await expect(page.locator('.audio-time')).toHaveText('0:20');
  await page.click('.audio-speed');
  await expect(page.locator('.audio-speed')).toHaveText('1.5x');
  await page.click('.audio-play');
  await expect(page.locator('.audio-play')).toHaveAttribute('aria-label', 'Pause');
  await page.locator('.audio-seek').fill('500');
  await expect(page.locator('.audio-time')).toHaveText(/0:1\d/);
  expect(await page.evaluate(() => playing.playbackRate)).toBe(1.5);
  await page.locator('.note-item', { hasText: 'other' }).click();
  await expect.poll(() => page.evaluate(() => playing)).toBe(null);
  expect(ws.read(A)).toBe(`[memo.wav](assets/${id})`);
});

test('a missing file shows a placeholder and its link is kept', async ({ ws }) => {
  const gone = 'c'.repeat(32);
  const note = `![Beach](assets/${gone}.png)\n[a.mp3](assets/${gone}.mp3)\n[b.pdf](assets/${gone}.pdf)\nend`;
  ws.seed(A, note);
  const page = await ws.launch();
  await expect(page.locator('.media-missing')).toHaveText(['File missing: Beach', 'File missing: a.mp3', 'File missing: b.pdf']);
  await page.keyboard.type('!');
  await settle(page);
  expect(ws.read(A)).toBe(note + '!');
});

test('removing a card: button, Backspace twice, undo and redo', async ({ ws }) => {
  const id = asset(ws, Buffer.from('x'), 'zip');
  const note = `top\n[a.zip](assets/${id})\nbottom`;
  ws.seed(A, note);
  const page = await ws.launch();
  await page.hover('.media');
  await page.click('.media-remove');
  expect(await text(page)).toBe('top\nbottom');
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe(note);
  await page.keyboard.press('Control+y');
  expect(await text(page)).toBe('top\nbottom');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(page.locator('.media.selected')).toHaveCount(1);
  expect(await text(page)).toBe(note);
  await page.keyboard.press('Backspace');
  await expect(page.locator('.media')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe(note);
});

test('it is possible to write between two cards', async ({ ws }) => {
  const id = asset(ws, Buffer.from('x'), 'zip');
  const card = `[a.zip](assets/${id})`;
  ws.seed(A, `${card}\n${card}\nend`);
  const page = await ws.launch();
  const box = await page.locator('.media').first().boundingBox();
  await page.mouse.click(box.x + 200, box.y + box.height + 7);
  await page.keyboard.type('middle');
  expect(await text(page)).toBe(`${card}\nmiddle\n${card}\nend`);
});

test('images embedded by older versions move to assets/ on the first edit, not on opening', async ({ ws }) => {
  const data = png(20), old = `look ![img](data:image/png;base64,${data}) here`;
  ws.seed(A, old);
  const page = await ws.launch();
  await settle(page);
  expect(ws.read(A)).toBe(old);
  expect(assets(ws)).toEqual([]);
  await page.keyboard.type('!');
  await settle(page);
  const id = assetId(Buffer.from(data, 'base64'), 'png');
  expect(ws.read(A)).toBe(`look ![](assets/${id}) here!`);
  expect(assets(ws)).toEqual([id]);
  expect(await page.locator('.note-image').evaluate(i => i.decode().then(() => i.naturalWidth))).toBe(20);
});

test('download saves a copy; PDF preview opens a window; nothing else can be opened', async ({ ws }) => {
  const pdf = Buffer.from('%PDF-1.4 test'), id = asset(ws, pdf, 'pdf'), exe = asset(ws, Buffer.from('MZ'), 'exe');
  ws.seed(A, `[plan.pdf](assets/${id})\n[tool.exe](assets/${exe})`);
  const page = await ws.launch();
  await expect(page.locator('.file-preview')).toHaveCount(1);
  const to = path.join(ws.root, 'copy.pdf');
  await ws.app.evaluate((_e, f) => { globalThis.__saveTo = f; }, to);
  await page.locator('.file-save').first().click();
  await expect(page.locator('#status-text')).toHaveText('Copy saved');
  expect(fs.readFileSync(to).equals(pdf)).toBe(true);
  expect((await page.evaluate(x => notesAPI.assetPreview(x, 'x'), exe)).ok).toBe(false);
  expect((await page.evaluate(() => notesAPI.assetSaveCopy('../note.txt', 'x'))).ok).toBe(false);
  const [win] = await Promise.all([ws.app.waitForEvent('window'), page.click('.file-preview')]);
  expect(win.url()).toContain(id);
});

test('export: notes, notebooks and linked files; restoring gives the same workspace', async ({ ws }) => {
  const used = asset(ws, Buffer.from(png(20), 'base64'), 'png');
  asset(ws, Buffer.from('unused'), 'zip');
  const note = `pic\n![](assets/${used})\n[gone.pdf](assets/${'d'.repeat(32)}.pdf)`;
  ws.seed(A, note, 60);
  ws.seed(B, 'two', 5);
  fs.writeFileSync(ws.file('.otter.json'), JSON.stringify({ notebooks: ['Work'], notes: { [A]: { notebook: 'Work', pinned: true } } }));
  let page = await ws.launch();
  await page.keyboard.type(' and more');                       // not saved yet
  await ws.app.evaluate((_e, f) => { globalThis.__saveTo = f; }, ws.root);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('export');
  await page.keyboard.press('Enter');
  await expect(page.locator('#status-text')).toHaveText('Exported 2 notes and 1 files (1 files were missing)');
  const out = path.join(ws.root, fs.readdirSync(ws.root).find(f => f.startsWith('Otter export')));
  expect(fs.readdirSync(out).sort()).toEqual(['.otter.json', 'assets', A, B].sort());
  expect(fs.readdirSync(path.join(out, 'assets'))).toEqual([used]);
  expect(fs.readFileSync(path.join(out, B), 'utf8')).toBe('two and more');
  await ws.osClose();

  fs.rmSync(ws.notes, { recursive: true });
  fs.cpSync(out, ws.notes, { recursive: true, preserveTimestamps: true });
  page = await ws.launch();
  await expect(page.locator('.nav-pinned .note-item-title')).toHaveText(['pic']);
  await page.locator('.nav-pinned .note-item').click();
  expect(await text(page)).toBe(note);
  await expect(page.locator('.media-missing')).toHaveCount(1);
});
