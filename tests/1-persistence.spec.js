// Area 1: data persistence and crash recovery
const { test, expect, text, settle, typeLines } = require('./helpers');

const A = 'note_20260101_100000.txt';
const B = 'note_20260101_110000.txt';

test('autosave writes typed text to disk and it survives a force-kill', async ({ ws }) => {
  const page = await ws.launch();
  await typeLines(page, 'Shopping', 'milk and eggs');
  await settle(page);
  await ws.kill();
  expect(ws.all()).toEqual(['Shopping\nmilk and eggs']);
  expect(await text(await ws.launch())).toBe('Shopping\nmilk and eggs');
});

test('the in-app X button flushes text still inside the debounce window', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('typed right before X');
  const closed = ws.app.waitForEvent('close');
  await page.click('#btn-close').catch(() => {});
  await closed; ws.app = null;
  expect(ws.all()).toEqual(['typed right before X']);
});

test('[BUG-01] Alt+F4 / taskbar close flushes text still inside the debounce window', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('typed right before Alt+F4');
  await ws.osClose();
  expect(ws.all()).toEqual(['typed right before Alt+F4']);
});

test('[BUG-01] reload (Ctrl+R in the default Electron menu) keeps text typed just before it', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('typed right before reload');
  await page.reload();
  await ws.ready();
  expect(await text(page)).toBe('typed right before reload');
});

test('[BUG-02] a write interrupted half-way leaves the previous version intact', async ({ ws }) => {
  const original = 'Important note\n' + 'line of content\n'.repeat(50) + 'end';
  ws.seed(A, original);
  const page = await ws.launch();
  await ws.fault('EIO', true);
  await page.keyboard.type(' edited');
  await settle(page);
  await ws.kill();
  expect(ws.read(A)).toBe(original);
});

test('a truncated or garbage note does not stop the others from loading', async ({ ws }) => {
  ws.seed(A, 'healthy note', 5);
  ws.seed(B, '**unclosed ```python\n{#ff0000|broken ==\u0000\uFFFD', 1);
  const page = await ws.launch();
  await page.click('#btn-sidebar');
  await expect(page.locator('.note-item')).toHaveCount(2);
  await page.locator('.note-item', { hasText: 'healthy' }).click();
  expect(await text(page)).toBe('healthy note');
  expect(ws.pageErrors).toEqual([]);
});

test('corrupt window-state.json is ignored', async ({ ws }) => {
  const fs = require('fs'), path = require('path');
  fs.mkdirSync(path.join(ws.root, 'userData'), { recursive: true });
  fs.writeFileSync(path.join(ws.root, 'userData', 'window-state.json'), '{"x": 12, "y"');
  ws.seed(A, 'still here');
  expect(await text(await ws.launch())).toBe('still here');
});

test('[BUG-03] clearing a note persists (old text must not come back)', async ({ ws }) => {
  ws.seed(A, 'delete all of this');
  const page = await ws.launch();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await settle(page);
  await ws.kill();
  expect(await text(await ws.launch())).toBe('');
});

test('[BUG-04] edits made while Find is open are saved', async ({ ws }) => {
  ws.seed(A, 'alpha beta');
  const page = await ws.launch();
  await page.keyboard.press('Control+f');
  await page.locator('#search-input').fill('alpha');
  await page.evaluate(() => { editor.focus(); getSelection().selectAllChildren(editor); getSelection().collapseToEnd(); });
  await page.keyboard.type(' gamma');
  await page.click('#search-close');
  await settle(page);
  expect(ws.read(A)).toBe('alpha beta gamma');
});

test('[BUG-05] two notes created within the same second do not overwrite each other', async ({ ws }) => {
  const page = await ws.launch();
  await page.evaluate(() => {               // freeze the clock: the filename has 1-second resolution
    const Real = Date, now = Real.now();
    window.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
  });
  await page.click('#btn-new');
  await page.keyboard.type('first note');
  await page.click('#btn-new');
  await expect(page.locator('#editor')).toHaveText('');
  await page.keyboard.type('second note');
  await settle(page);
  expect(ws.all().sort()).toEqual(['first note', 'second note']);
});

test('[BUG-06] two overlapping saves of a new note do not duplicate it', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('only once');
  await page.evaluate(async () => {         // e.g. autosave still writing when Ctrl+N flushes
    await Promise.all([flushCurrentNote(), flushCurrentNote()]);
  });
  await page.click('#btn-sidebar');
  await expect(page.locator('.note-item', { hasText: 'only once' })).toHaveCount(1);
});

test('[BUG-07] deleting a note while an empty new tab is open does not keep it on screen', async ({ ws }) => {
  ws.seed(A, 'to be deleted', 1);
  ws.seed(B, 'keeper', 5);
  const page = await ws.launch();
  await page.click('#btn-new');
  await page.locator('.tab-item', { hasText: 'to be deleted' }).click();
  await page.click('#btn-delete');
  await page.click('#confirm-ok');
  await expect(page.locator('#status-text')).toHaveText('Deleted');
  await page.keyboard.type('x');             // one keystroke re-saves the deleted note
  await settle(page);
  expect(ws.list()).not.toContain(A);
});

test('[BUG-08] Ctrl+Z does not restore a code block into a different note', async ({ ws }) => {
  ws.seed(A, 'note A\n```python\nsecret = 1\n```\nend', 1);
  ws.seed(B, 'note B', 5);
  const page = await ws.launch();
  await page.click('.code-delete-btn');
  await page.click('#btn-sidebar');
  await page.locator('.note-item', { hasText: 'note B' }).click();
  await page.click('#editor');
  await page.keyboard.press('Control+z');
  await settle(page);
  expect(ws.read(B)).toBe('note B');
});

test('[BUG-09] Tab inside a code block is saved without another keystroke', async ({ ws }) => {
  ws.seed(A, '```python\nx\n```');
  const page = await ws.launch();
  await page.locator('.code-textarea').focus();
  await page.evaluate(() => document.querySelector('.code-textarea').setSelectionRange(0, 0));
  await page.keyboard.press('Tab');
  await settle(page);
  expect(ws.read(A)).toBe('```python\n    x\n```');
});

test('formatting, lists, color, code and window position survive a restart', async ({ ws }) => {
  const note = 'Title\n**bold** *it* __un__ ~~st~~ {#ff6b6b|red}\n- a\n        - b\n1. one\n- [ ] todo\n- [x] done\n```python\nif x:\n    y = "*not italic*"\n```\nend';
  ws.seed(A, note);
  let page = await ws.launch();
  await ws.app.evaluate(() => globalThis.__win().setBounds({ x: 60, y: 70, width: 500, height: 400 }));
  expect(await text(page)).toBe(note);
  await page.keyboard.type('!');
  await settle(page);
  expect(ws.read(A)).toBe(note + '!');
  await ws.osClose();
  page = await ws.launch();
  expect(await text(page)).toBe(note + '!');
  const b = await ws.app.evaluate(() => globalThis.__win().getBounds());
  expect(Math.abs(b.width - 500)).toBeLessThanOrEqual(2);
  expect(Math.abs(b.x - 60)).toBeLessThanOrEqual(2);
});

test('[BUG-10] caret and scroll position are restored when a note is reopened', async ({ ws }) => {
  ws.seed(A, Array.from({ length: 200 }, (_, i) => 'line ' + i).join('\n'), 1);
  ws.seed(B, 'other', 5);
  const page = await ws.launch();
  await page.evaluate(() => { editor.scrollTop = 900; });
  await page.click('#btn-sidebar');
  await page.locator('.note-item', { hasText: 'other' }).click();
  await page.locator('.note-item', { hasText: 'line 0' }).click();
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => editor.scrollTop)).toBeGreaterThan(700);
});

test('[BUG-08] a deleted code block comes back in order: newer edits are undone first', async ({ ws }) => {
  const note = 'a\n```python\nx = 1\n```\nb';
  ws.seed(A, note);
  const page = await ws.launch();
  await page.click('.code-delete-btn');
  await page.keyboard.type('Z');
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe('a\n\nb');
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe(note);
  await page.keyboard.press('Control+y');
  expect(await text(page)).toBe('a\n\nb');
  await page.keyboard.press('Control+z');
  await page.locator('.code-textarea').press('End');
  await page.keyboard.press('Tab');          // handlers must not be attached twice
  expect(await page.locator('.code-textarea').inputValue()).toBe('x = 1    ');
});

test('[BUG-10] the caret returns to the same place after a restart', async ({ ws }) => {
  ws.seed(A, 'first line\nsecond line');
  let page = await ws.launch();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await ws.osClose();
  page = await ws.launch();
  await page.keyboard.type('|');
  expect(await text(page)).toBe('first| line\nsecond line');
});

test('a temporary file left by a crash is cleaned up and never shown', async ({ ws }) => {
  const fs = require('fs');
  ws.seed(A, 'good');
  fs.writeFileSync(ws.file(A + '.otter-tmp'), 'half');
  const page = await ws.launch();
  expect(await page.evaluate(() => allNotes.length)).toBe(1);
  await expect.poll(() => fs.readdirSync(ws.notes)).toEqual([A]);
});
