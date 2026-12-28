// Area 5: backup and portability. Otter has no export / import command: the workspace IS the
// Documents\WhiplashNotes folder, so backup = copy the folder, restore = copy it back.
const { test, expect, text, settle, png } = require('./helpers');
const fs   = require('fs');
const path = require('path');

const A = 'note_20260101_100000.txt';
const B = 'note_20260101_110000.txt';

test('back up, wipe, restore: content, images, dates and order are identical', async ({ ws }) => {
  const img = png(60);
  const notes = {
    'note_20250101_090000.txt': '**Bold** *it* __u__ ~~s~~ {#4dabf7|blue} ==rgb(122, 101, 32):hl==',
    'note_20250202_090000.txt': '- a\n        - b\n1. one\n- [ ] todo\n- [x] done',
    'note_20250303_090000.txt': '```python\nprint("hi")\n```\nafter',
    'note_20250404_090000.txt': `photo\n![img](data:image/png;base64,${img})`,
    'note_20250505_090000.txt': 'Unicode: café 日本 🦦 ✓',
  };
  Object.entries(notes).forEach(([f, c], i) => ws.seed(f, c, (i + 1) * 60));
  const mtimes = () => Object.keys(notes).map(f => Math.round(fs.statSync(ws.file(f)).mtimeMs / 1000));
  const before = mtimes();

  const backup = path.join(ws.root, 'backup');
  fs.cpSync(ws.notes, backup, { recursive: true, preserveTimestamps: true });
  fs.rmSync(ws.notes, { recursive: true });
  let page = await ws.launch();              // wiped: starts as an empty app, no crash
  expect(await text(page)).toBe('');
  await ws.osClose();

  fs.cpSync(backup, ws.notes, { recursive: true, preserveTimestamps: true });
  page = await ws.launch();
  await page.click('#btn-sidebar');
  await expect(page.locator('.note-item')).toHaveCount(5);
  await expect(page.locator('.note-date')).toHaveText(['(01/01)', '(02/02)', '(03/03)', '(04/04)', '(05/05)']);
  for (let i = 0; i < 5; i++) {              // open every note: each must read back unchanged
    await page.locator('.note-item').nth(i).click();
    await expect(page.locator('.note-item').nth(i)).toHaveClass(/active/);
    expect(await text(page)).toBe(Object.values(notes)[i]);
  }
  await settle(page);
  for (const [f, c] of Object.entries(notes)) expect(ws.read(f)).toBe(c);
  expect(mtimes()).toEqual(before);
});

test('[BUG-28] opening a note without editing it never rewrites the file', async ({ ws }) => {
  const original = 'poem\n\n\n\nlast verse\n';
  ws.seed(A, original, 1);
  ws.seed(B, 'other', 5);
  const page = await ws.launch();
  await page.click('#btn-sidebar');
  await page.locator('.note-item', { hasText: 'other' }).click();
  await settle(page);
  expect(ws.read(A)).toBe(original);
});

test('[BUG-16] blank lines typed by the user are kept', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('a');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('b');
  await settle(page);
  expect(ws.all()).toEqual(['a\n\n\n\nb']);
});
