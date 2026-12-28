// Area 2: disk errors, external tampering, damaged content
const { test, expect, text, settle, paste, png, assetId } = require('./helpers');
const fs = require('fs');

const A = 'note_20260101_100000.txt';
const B = 'note_20260101_110000.txt';
const WARNING = /fail|could not|couldn.t|error|not saved|disk/i;

for (const code of ['ENOSPC', 'EACCES']) {
  test(`[BUG-11] ${code} while saving shows a warning`, async ({ ws }) => {
    ws.seed(A, 'original');
    const page = await ws.launch();
    await ws.fault(code);
    await page.keyboard.type(' plus edits');
    await expect(page.locator('body')).toContainText(WARNING, { timeout: 2000 });
  });
}

test('text typed while the disk is full stays in the editor and saves once space is back', async ({ ws }) => {
  ws.seed(A, 'original');
  const page = await ws.launch();
  await ws.fault('ENOSPC');
  await page.keyboard.type(' plus edits');
  await settle(page);
  expect(await text(page)).toBe('original plus edits');
  expect(ws.read(A)).toBe('original');
  await ws.fault(null);
  await page.keyboard.type('!');
  await settle(page);
  expect(ws.read(A)).toBe('original plus edits!');
});

test('[BUG-11] a failed save is retried without needing another keystroke', async ({ ws }) => {
  ws.seed(A, 'original');
  const page = await ws.launch();
  await ws.fault('EBUSY');                   // e.g. antivirus or sync client holds the file briefly
  await page.keyboard.type(' plus edits');
  await settle(page);
  await ws.fault(null);
  await expect.poll(() => ws.read(A), { timeout: 5000 }).toBe('original plus edits');
});

test('image paste with a full disk gives a reason and leaves the note alone', async ({ ws }) => {
  ws.seed(A, 'original');
  const page = await ws.launch();
  await ws.fault('ENOSPC');
  await paste(page, { 'image/png': png(40) });
  await expect(page.locator('#status-text')).toContainText('Could not add pasted.png: the disk is full');
  expect(await text(page)).toBe('original');
  expect(ws.read(A)).toBe('original');
});

test('a pasted image round-trips through disk byte for byte', async ({ ws }) => {
  const data = png(40);
  const page = await ws.launch();
  await page.keyboard.type('pic: ');
  await paste(page, { 'image/png': data });
  await settle(page);
  const bytes = Buffer.from(data, 'base64');
  const id = assetId(bytes, 'png');
  expect(ws.all()).toEqual([`pic: \n![](assets/${id})`]);
  expect(fs.readFileSync(ws.file(`assets/${id}`)).equals(bytes)).toBe(true);
  await ws.kill();
  const again = await ws.launch();
  expect(await again.locator('.media-image img').evaluate(i => i.decode().then(() => i.naturalWidth))).toBe(40);
});

test('[BUG-12] one unreadable entry does not hide every other note', async ({ ws }) => {
  ws.seed(A, 'healthy note');
  fs.mkdirSync(ws.file('folder.txt'));       // same effect as a file locked by another program
  const page = await ws.launch({ waitReady: false });
  await expect(page.locator('#editor')).toHaveText('healthy note', { timeout: 3000 });
});

test('[BUG-13] an external edit is not silently overwritten', async ({ ws }) => {
  ws.seed(A, 'shared note');
  const page = await ws.launch();
  fs.writeFileSync(ws.file(A), 'shared note\nadded in Notepad');
  await page.keyboard.type(' (edited in Otter)');
  await settle(page);
  expect(ws.all().join('\n')).toContain('added in Notepad');
});

test('a note deleted outside the app is recreated by the next edit', async ({ ws }) => {
  ws.seed(A, 'survivor');
  const page = await ws.launch();
  fs.unlinkSync(ws.file(A));
  await page.keyboard.type('!');
  await settle(page);
  expect(ws.read(A)).toBe('survivor!');
});

test('the notes folder being deleted while running is recreated', async ({ ws }) => {
  ws.seed(A, 'survivor');
  const page = await ws.launch();
  fs.rmSync(ws.notes, { recursive: true });
  await page.keyboard.type('!');
  await settle(page);
  expect(ws.read(A)).toBe('survivor!');
});

test('[BUG-14] code blocks survive Windows (CRLF) line endings', async ({ ws }) => {
  ws.seed(A, 'intro\r\n```python\r\nx = 1\r\n```\r\nend');
  const page = await ws.launch();
  await expect(page.locator('.code-block')).toHaveCount(1, { timeout: 1500 });
});

test('a broken image reference does not break the note', async ({ ws }) => {
  const note = 'before ![img](data:image/png;base64,AAAA) after ![img](missing.png)';
  ws.seed(A, note);
  const page = await ws.launch();
  expect(await text(page)).toBe(note);
  expect(ws.pageErrors).toEqual([]);
});

test('[BUG-15] script hidden in an image reference does not run', async ({ ws }) => {
  ws.seed(A, '![img](data:x"onerror="window.__pwned=1)');
  const page = await ws.launch();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('[BUG-15] save cannot write outside the notes folder', async ({ ws }) => {
  const page = await ws.launch();
  await page.evaluate(() => window.notesAPI.save('../escaped.txt', 'x')).catch(() => {});
  expect(fs.existsSync(ws.file('../escaped.txt'))).toBe(false);
});

test('[BUG-16] blank lines inside a code block are kept', async ({ ws }) => {
  ws.seed(A, '```python\na\n\n\n\nb\n```\nend');
  const page = await ws.launch();
  await page.keyboard.type('!');
  await settle(page);
  expect(ws.read(A)).toBe('```python\na\n\n\n\nb\n```\nend!');
});

test('[BUG-17] code that contains ``` survives a reload', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('/md');
  await page.keyboard.press('Enter');
  await expect(page.locator('.code-textarea')).toBeFocused();
  const code = 'before\n```\ninner\n```\nafter';
  await page.locator('.code-textarea').fill(code);
  await settle(page);
  await page.reload();
  await ws.ready();
  expect(await page.locator('.code-textarea').first().inputValue()).toBe(code);
});

test('[BUG-18] literal * and __ typed by the user are not turned into formatting', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('2 * 3 * 4 and __init__');
  await settle(page);
  await page.reload();
  await ws.ready();
  expect(await page.locator('#editor').innerText()).toBe('2 * 3 * 4 and __init__');
});

test('[BUG-19] a second copy of the app is refused', async ({ ws }) => {
  await ws.launch();
  expect(await ws.app.evaluate(() => globalThis.__hasLock())).toBe(true);
});

for (const [how, close] of [
  ['the X button', ws => ws.page.click('#btn-close').catch(() => {})],
  ['Alt+F4',       ws => ws.app.evaluate(() => { globalThis.__win().close(); }).catch(() => {})],
]) {
  test(`[BUG-11] ${how} with a failing save asks first, and keeps the text`, async ({ ws }) => {
    ws.seed(A, 'original');
    const page = await ws.launch();
    await ws.app.evaluate(() => { globalThis.__dialogAnswer = 0; });   // "Keep Otter open"
    await ws.fault('ENOSPC');
    await page.keyboard.type(' plus edits');
    await close(ws);
    await expect.poll(() => ws.app.evaluate(() => globalThis.__dialogs.length)).toBe(1);
    expect(await text(page)).toBe('original plus edits');
    await ws.fault(null);
    await ws.osClose();
    expect(ws.read(A)).toBe('original plus edits');
  });
}

test('[BUG-11] a read-only file is reported and left alone', async ({ ws }) => {
  ws.seed(A, 'original');
  fs.chmodSync(ws.file(A), 0o444);
  const page = await ws.launch();
  await page.keyboard.type('!');
  await expect(page.locator('#status-text')).toContainText('Not saved');
  expect(ws.read(A)).toBe('original');
  fs.chmodSync(ws.file(A), 0o666);
  await expect.poll(() => ws.read(A), { timeout: 5000 }).toBe('original!');
  await expect(page.locator('#status-text')).not.toContainText('Not saved');
});

test('[BUG-13] a conflict keeps both versions, once', async ({ ws }) => {
  ws.seed(A, 'shared');
  const page = await ws.launch();
  fs.writeFileSync(ws.file(A), 'from Notepad');
  await page.keyboard.type('!');
  await settle(page);
  await page.keyboard.type('!');
  await settle(page);
  expect(ws.all().sort()).toEqual(['from Notepad', 'shared!!']);
});

test('[BUG-13] returning to the window picks up outside edits, additions and deletions', async ({ ws }) => {
  ws.seed(A, 'one', 1);
  ws.seed(B, 'two', 5);
  const page = await ws.launch();
  fs.writeFileSync(ws.file(A), 'one, edited outside');
  fs.unlinkSync(ws.file(B));
  ws.seed('note_20260101_120000.txt', 'three');
  await page.evaluate(() => refreshFromDisk());
  expect(await text(page)).toBe('one, edited outside');
  await expect(page.locator('.note-item')).toHaveCount(2);
  await expect(page.locator('#sidebar-scroll')).not.toContainText('two');
  await expect(page.locator('#sidebar-scroll')).toContainText('three');
});

test('an image pasted just before switching notes stays with its own note', async ({ ws }) => {
  ws.seed(A, 'with image', 1);
  ws.seed(B, 'other', 5);
  const page = await ws.launch();
  const data = png(20);
  await page.evaluate(([d, other]) => {      // paste and switch in the same instant
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(d), c => c.charCodeAt(0))], 'p.png', { type: 'image/png' }));
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    openNote(other);
  }, [data, B]);
  await settle(page);
  expect(ws.read(B)).toBe('other');
  expect(ws.read(A)).toBe(`with image\n![](assets/${assetId(Buffer.from(data, 'base64'), 'png')})`);
});

// Text on disk → editor → text must be identical, or merely editing a note would damage it.
const STABLE = [
  '2 \\* 3 \\* 4', 'one * star', 'C:\\Users\\* and \\\\server\\share', 'my_var and __init', '\\__init\\__ __under__',
  '**b***i*', '**bold *both* bold**', 'a\n\n\n\nb', '\nstarts with a blank line', '\n\n\n**x**',
  '```python\na\n```\n```go\nb\n```', 'x\n```c\n\n```\n\ny', '````markdown\n```\nx\n```\n````', '``` not a fence',
  '```markdown\n# T\n**b** and `code`\n```\nafter',
  '{#ff6b6b|red **bold** {#4dabf7|blue}}', '{#ff6b6b|a \\{brace\\}}', 'plain {brace} and {#nothex|x}', '{#ff6b6b|C:\\}',
  '==rgb(122, 101, 32):hl== and a \\== b', '- a\n        - b\n- [ ] c\n- [x] d\n1. e', '<b>&amp; "quotes"',
  'a\n**\n**\nb', 'a **b\n\n** c', '**x\n**\n\ny', '~~a\n~~\n```c\nx\n```\n\n\nb',
  '![img](data:x"onerror="alert(1))', '![img](data:image/png;base64,AAAA==) == x',
];
test('every kind of note text survives load + save unchanged', async ({ ws }) => {
  const page = await ws.launch();
  for (const note of STABLE) {
    const back = await page.evaluate(t => { editor.innerHTML = textToHtml(t); initCodeBlocks(); return editorToText(); }, note);
    expect(back).toBe(note);
  }
});

test('[BUG-18] any typed characters look the same after saving and reopening', async ({ ws }) => {
  const page = await ws.launch();
  const typed = ['* ** *** ****', '__a__ _b_ ___c___', '~~x~~ ~', 'a == b: c == d', 'C:\\*.* \\\\ \\__x__', '{#ff6b6b|not a color}',
    '\\{#ff6b6b|x} \\', '`tick` ```', '&lt; <i>x</i>'];
  for (const t of [...typed, typed.join('\n')]) {
    const back = await page.evaluate(v => {
      editor.textContent = v;
      const saved = editorToText();
      editor.innerHTML = textToHtml(saved);
      return editor.innerText.replace(/\u00a0/g, ' ');
    }, t);
    expect(back).toBe(t);
  }
});

test('notes written by older versions still open correctly', async ({ ws }) => {
  const page = await ws.launch();
  const load = t => page.evaluate(v => {
    editor.innerHTML = textToHtml(v); initCodeBlocks();
    return { text: editorToText(), code: [...editor.querySelectorAll('.code-textarea')].map(t => t.value) };
  }, t);
  // neighbouring code blocks had no line break between them
  const two = await load('```python\na\n``````go\nb\n```\nend');
  expect(two.code).toEqual(['a', 'b']);
  expect(two.text).toBe('```python\na\n```\n```go\nb\n```\nend');
  // typed stars were not escaped: a pair with nothing to match must not vanish
  expect((await load('**#abc!')).text.replace(/\\/g, '')).toBe('**#abc!');
});

test('a deleted note goes to the Recycle Bin; if that fails, the note stays', async ({ ws }) => {
  ws.seed(A, 'precious', 1);
  ws.seed(B, 'other', 5);
  const page = await ws.launch();
  await ws.app.evaluate(() => { globalThis.__trashFails = true; });
  await page.click('#btn-delete');
  await expect(page.locator('#confirm-text')).toContainText('moved to the Recycle Bin');
  await page.click('#confirm-ok');
  await expect(page.locator('#status-text')).toHaveText('Could not delete: it could not be moved to the Recycle Bin');
  expect(ws.read(A)).toBe('precious');
  await page.keyboard.type('!');                               // and it can still be edited
  await settle(page);
  expect(ws.read(A)).toBe('precious!');
  await ws.app.evaluate(() => { globalThis.__trashFails = false; });
  await page.click('#btn-delete');
  await page.click('#confirm-ok');
  await expect(page.locator('#editor')).toHaveText('other');
  expect(ws.list()).toEqual([B]);
  expect(fs.readFileSync(require('path').join(ws.root, 'trash', A), 'utf8')).toBe('precious!');
});
