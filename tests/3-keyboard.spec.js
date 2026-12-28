// Area 3: Tab / Enter / Backspace / arrows, focus, shortcuts, IME
const { test, expect, text, settle, inEditor, typeLines } = require('./helpers');

const A = 'note_20260101_100000.txt';
const T = '        ';                          // the app's Tab = 8 spaces

// ── Tab & Shift+Tab ──────────────────────────────────────────────────────────
test('Tab indents a paragraph and keeps focus; Shift+Tab undoes it', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.press('Tab');
  await page.keyboard.type('para');
  expect(await inEditor(page)).toBe(true);
  expect(await text(page)).toBe(T + 'para');
  await page.keyboard.press('Shift+Tab');
  expect(await inEditor(page)).toBe(true);
  expect(await text(page)).toBe('para');
});

for (const [name, typed, first, flat, nested = flat] of [
  ['bullet',   '- ',  '- one',     '- two'],
  ['numbered', '1. ', '1. one',    '2. two', '1. two'],      // a sub-list has its own numbers
  ['checklist','[] ', '- [ ] one', '- [ ] two'],
]) {
  test(`Tab / Shift+Tab nests and unnests a ${name} item`, async ({ ws }) => {
    const page = await ws.launch();
    await typeLines(page, typed + 'one', 'two');
    await page.keyboard.press('Tab');
    expect(await text(page)).toBe(`${first}\n${T}${nested}`);
    await page.keyboard.type('!');           // caret stayed at the end of the item
    await page.keyboard.press('Shift+Tab');
    expect(await text(page)).toBe(`${first}\n${flat}!`);
  });
}

test('[BUG-20] Tab indents every selected line', async ({ ws }) => {
  ws.seed(A, '- a\n- b\n- c');
  const page = await ws.launch();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Tab');
  expect(await text(page)).toBe(`${T}- a\n${T}- b\n${T}- c`);
});

test('Tab with a selection never replaces the selected text', async ({ ws }) => {
  ws.seed(A, 'precious\ntext');
  const page = await ws.launch();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Tab');
  expect((await text(page)).replace(/ /g, '')).toBe('precious\ntext');
  expect(await inEditor(page)).toBe(true);
});

// ── Enter & Shift+Enter ──────────────────────────────────────────────────────
test('Enter continues lists; a checked item continues unchecked', async ({ ws }) => {
  const page = await ws.launch();
  await typeLines(page, '- a', 'b');
  expect(await text(page)).toBe('- a\n- b');
  await page.click('#btn-new');
  await typeLines(page, '9. a', 'b');
  expect(await text(page)).toBe('9. a\n10. b');
  await page.click('#btn-new');
  await typeLines(page, '[x] a', 'b');
  expect(await text(page)).toBe('- [x] a\n- [ ] b');
});

test('Enter on an empty item outdents, then leaves the list', async ({ ws }) => {
  const page = await ws.launch();
  await typeLines(page, '- a', '');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');        // nested empty item → top level
  expect(await text(page)).toBe('- a\n- ');
  await page.keyboard.press('Enter');        // top-level empty item → paragraph
  await page.keyboard.type('plain');
  expect(await text(page)).toBe('- a\nplain');
});

test('Enter in the middle of an item splits it', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('- onetwo');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  expect(await text(page)).toBe('- one\n- two');
});

test('[BUG-21] inserting an item renumbers the rest of a numbered list', async ({ ws }) => {
  const page = await ws.launch();
  await typeLines(page, '1. a', 'b');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('new');
  expect(await text(page)).toBe('1. a\n2. new\n3. b');
});

test('Shift+Enter starts a new line one indent deeper, without a marker', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('- a');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('more');
  expect(await text(page)).toBe(`- a\n${T}more`);
  await page.keyboard.press('Enter');        // Enter stays at that level
  await page.keyboard.type('same');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('deeper');
  expect(await text(page)).toBe(`- a\n${T}more\n${T}same\n${T}${T}deeper`);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.keyboard.type('plain');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('in');
  expect(await text(page)).toBe(`plain\n${T}in`);
});

test('/python + Enter creates a code block; typing there is saved', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('/python');
  await page.keyboard.press('Enter');
  await expect(page.locator('.code-textarea')).toBeFocused();
  await page.keyboard.type('x = 1');
  await settle(page);
  expect(ws.all()).toEqual(['```python\nx = 1\n```']);
});

test('[BUG-22] Enter inside a code block keeps the indentation', async ({ ws }) => {
  ws.seed(A, '```python\n    x = 1\n```');
  const page = await ws.launch();
  await page.locator('.code-textarea').focus();
  await page.evaluate(() => { const t = document.querySelector('.code-textarea'); t.setSelectionRange(t.value.length, t.value.length); });
  await page.keyboard.press('Enter');
  await page.keyboard.type('y');
  expect(await page.locator('.code-textarea').inputValue()).toBe('    x = 1\n    y');
});

// ── Navigation & deletion ────────────────────────────────────────────────────
test('arrow keys cross formatting boundaries one character at a time', async ({ ws }) => {
  ws.seed(A, 'a**b***c*{#ff6b6b|d}e');       // visible text: abcde
  const page = await ws.launch();
  const before = () => page.evaluate(() => {
    const r = document.createRange(); r.selectNodeContents(editor);
    const s = getSelection(); r.setEnd(s.focusNode, s.focusOffset); return r.toString();
  });
  const seen = [await before()];
  for (let i = 0; i < 5; i++) { await page.keyboard.press('ArrowLeft'); seen.push(await before()); }
  expect(seen).toEqual(['abcde', 'abcd', 'abc', 'ab', 'a', '']);
});

test('Ctrl+Arrow and Ctrl+Backspace work by word across formatting', async ({ ws }) => {
  ws.seed(A, 'one **two** three');
  const page = await ws.launch();
  await page.keyboard.press('Control+ArrowLeft');
  await page.keyboard.press('Control+ArrowLeft');
  await page.keyboard.press('Control+Shift+ArrowRight');
  expect((await page.evaluate(() => getSelection().toString())).trim()).toBe('two');
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Backspace');
  expect((await text(page)).trim()).toBe('one **two**');
});

test('Backspace after a marker turns the item into a paragraph', async ({ ws }) => {
  const page = await ws.launch();
  for (const typed of ['- ', '1. ', '[] ']) {
    await page.keyboard.type(typed + 'x');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    expect(await text(page)).toBe('x');
    await page.click('#btn-new');
  }
});

test('Backspace at the start of a line merges it with the one above', async ({ ws }) => {
  const page = await ws.launch();
  await typeLines(page, 'one', 'two');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  expect(await text(page)).toBe('onetwo');
});

test('Backspace / Delete next to a code block does not destroy it', async ({ ws }) => {
  ws.seed(A, 'above\n```python\nx\n```\nbelow');
  const page = await ws.launch();
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(page.locator('.code-block')).toHaveCount(1);
  expect(await page.locator('.code-textarea').inputValue()).toBe('x');
});

test('[BUG-23] ArrowDown moves one line, not out, when another code block follows', async ({ ws }) => {
  ws.seed(A, '```python\nl1\nl2\nl3\n```\n```python\nother\n```');
  const page = await ws.launch();
  const first = page.locator('.code-textarea').first();
  await first.focus();
  await first.evaluate(t => t.setSelectionRange(0, 0));
  await page.keyboard.press('ArrowDown');
  await expect(first).toBeFocused({ timeout: 1000 });
});

// ── Focus, shortcuts, IME ────────────────────────────────────────────────────
test('[BUG-24] Escape lets keyboard users leave the editor (Tab is captured)', async ({ ws }) => {
  const page = await ws.launch();
  for (const typed of ['', 'one', 'two']) {
    if (typed) await typeLines(page, typed, 'next');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    expect(await inEditor(page)).toBe(false);
    await page.evaluate(() => editor.focus());
  }
});

test('Ctrl+B on a selection toggles bold on and off', async ({ ws }) => {
  ws.seed(A, 'one two');
  const page = await ws.launch();
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await page.keyboard.press('Control+b');
  expect(await text(page)).toBe('one **two**');
  await page.keyboard.press('Control+b');
  expect(await text(page)).toBe('one two');
});

test('Ctrl+B mid-word with no selection only affects what is typed next', async ({ ws }) => {
  ws.seed(A, 'word');
  const page = await ws.launch();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('X');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('y');
  expect(await text(page)).toBe('wo**X**yrd');
});

test('[BUG-25] Ctrl+B inside a code block does not throw focus out of it', async ({ ws }) => {
  ws.seed(A, '```python\nx\n```\nend');
  const page = await ws.launch();
  await page.locator('.code-textarea').focus();
  await page.keyboard.press('Control+b');
  await expect(page.locator('.code-textarea')).toBeFocused({ timeout: 1000 });
});

test('IME composition commits normally and is saved', async ({ ws }) => {
  const page = await ws.launch();
  const cdp = await ws.app.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 });
  await cdp.send('Input.insertText', { text: '日本' });
  await settle(page);
  expect(ws.all()).toEqual(['日本']);
});

/** The keydown an IME sends when Enter confirms a candidate. Returns true if the app consumed it. */
const imeEnter = page => page.evaluate(() => !editor.dispatchEvent(
  new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229, bubbles: true, cancelable: true })));

test('Enter that confirms an IME candidate does not add a list item', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('- item');
  expect(await imeEnter(page)).toBe(false);
  expect(await text(page)).toBe('- item');
});

test('[BUG-26] Enter that confirms an IME candidate does not trigger /language', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('/go');
  await imeEnter(page);
  expect(await text(page)).toBe('/go');
});

test('[BUG-20] Shift+Tab unindents the selection; one Ctrl+Z / Ctrl+Y covers all lines', async ({ ws }) => {
  const flat = '- a\n1. b\n- [ ] c\n\nplain', deep = `${T}- a\n${T}1. b\n${T}- [ ] c\n\n${T}plain`;
  ws.seed(A, flat);
  const page = await ws.launch();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Tab');
  expect(await text(page)).toBe(deep);
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe(flat);
  await page.keyboard.press('Control+y');
  expect(await text(page)).toBe(deep);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Shift+Tab');
  expect(await text(page)).toBe(flat);
  expect(await inEditor(page)).toBe(true);
});

test('[BUG-20] only the selected lines move', async ({ ws }) => {
  ws.seed(A, '- a\n- b\n- c\n- d');
  const page = await ws.launch();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Tab');
  expect(await text(page)).toBe(`- a\n${T}- b\n${T}- c\n- d`);
});

test('[BUG-21] renumbering handles 9 → 10, sub-items and separate lists, and undoes in one step', async ({ ws }) => {
  const note = `8. a\n${T}1. sub\n9. b\ntext\n1. other`;
  ws.seed(A, note);
  const page = await ws.launch();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const after = `8. a\n9. \n${T}1. sub\n10. b\ntext\n1. other`;
  expect(await text(page)).toBe(after);
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe(note);
  await page.keyboard.press('Control+y');
  expect(await text(page)).toBe(after);
});

test('[BUG-22] Tab / Shift+Tab in a code block shift every selected line and can be undone', async ({ ws }) => {
  ws.seed(A, '```python\na\n  b\n```');
  const page = await ws.launch();
  const ta = page.locator('.code-textarea');
  await ta.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Tab');
  expect(await ta.inputValue()).toBe('    a\n      b');
  await page.keyboard.press('Control+z');
  expect(await ta.inputValue()).toBe('a\n  b');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Shift+Tab');
  expect(await ta.inputValue()).toBe('a\nb');
});

test('[BUG-25] typing and pasting in a code block never touch the note around it', async ({ ws }) => {
  ws.seed(A, '```python\n\n```\nend');
  const page = await ws.launch();
  await page.keyboard.press('Control+b');    // bold typing mode is on in the note
  await page.locator('.code-textarea').focus();
  await page.keyboard.type('- x **');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1. y');
  expect(await text(page)).toBe('```python\n- x **\n1. y\n```\nend');
});
