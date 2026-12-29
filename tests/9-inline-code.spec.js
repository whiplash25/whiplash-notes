// `inline code`: typing, Ctrl+E, saving and pasting
const { test, expect, text, settle, typeLines, paste } = require('./helpers');
const codes = page => page.evaluate(() =>
  [...editor.querySelectorAll(INLINE_CODE)].filter(c => !c.closest('.code-block')).map(c => c.textContent));

test('typing `code` formats it, typing goes on as normal text, and it survives a restart', async ({ ws }) => {
  let page = await ws.launch();
  await typeLines(page, 'use `fruits[-1]` here', '- `a*b*c` and **bold `x` *it* end** ok', '', '`last`', 'plain');
  const note = 'use `fruits[-1]` here\n- `a\\*b\\*c` and **bold `x` *it* end** ok\n`last`\nplain';
  expect(await text(page)).toBe(note);
  expect(await codes(page)).toEqual(['fruits[-1]', 'a*b*c', 'x', 'last']);
  await expect(page.locator('#editor')).not.toContainText('`');
  await settle(page);
  await ws.osClose();
  page = await ws.launch();
  expect(await codes(page)).toEqual(['fruits[-1]', 'a*b*c', 'x', 'last']);
  expect(await text(page)).toBe(note);
  expect(ws.pageErrors).toEqual([]);
});

test('Ctrl+Z gives the typed backticks back, and they stay literal', async ({ ws }) => {
  let page = await ws.launch();
  await page.keyboard.type('a `b`');
  expect(await text(page)).toBe('a `b`');
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => editor.innerText)).toBe('a `b');
  await page.keyboard.press('Control+y');
  expect(await codes(page)).toEqual(['b']);
  await page.keyboard.press('Control+z');
  await page.evaluate(() => { document.execCommand('insertText', false, '` c'); scheduleSave(); });
  expect(await text(page)).toBe('a \\`b\\` c');
  await settle(page);
  await ws.osClose();
  page = await ws.launch();
  expect(await page.evaluate(() => editor.innerText)).toBe('a `b` c');
});

test('Ctrl+E turns a selection into code and back, keeping bold', async ({ ws }) => {
  ws.seed('a.txt', 'one **two** three');
  const page = await ws.launch();
  await page.locator('#editor strong').dblclick();
  await page.keyboard.press('Control+e');
  expect(await text(page)).toBe('one **`two`** three');
  await expect(page.locator('#btn-code')).toHaveClass(/on/);
  await page.keyboard.press('Control+e');
  expect(await text(page)).toBe('one **two** three');
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe('one **`two`** three');
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe('one **two** three');
  await page.locator('#btn-code').click();
  expect(await text(page)).toBe('one **`two`** three');
});

test('editing inside code stays code', async ({ ws }) => {
  ws.seed('a.txt', 'x `fruits[0]`');
  const page = await ws.launch();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('1]');
  expect(await text(page)).toBe('x `fruits[1]`');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('_*a*');                 // no formatting in code
  await page.keyboard.press('End');
  await page.keyboard.type(' done');
  expect(await text(page)).toBe('x `fruits_\\*a\\*[1]` done');
  await page.keyboard.press('Enter');
  await page.keyboard.type('next');
  expect(await codes(page)).toEqual(['fruits_*a*[1]']);
});

test('partly formatted code, colors and odd characters round-trip', async ({ ws }) => {
  const note = 'a `one `**`two`**` three` {#ff6b6b|`red {x}`}\n# T `h` <b>\n> `q`\n' +
    '`<i>&amp;` `__init__` `a == b == c` `{#ffffff|x}` 5` tick\n`- x`\n```text\n`not` **this**\n```\n`end\\`';
  ws.seed('a.txt', note);
  let page = await ws.launch();
  const first = await text(page);
  const shown = await page.evaluate(() => editor.innerText);
  expect(shown).toContain('<i>&amp; __init__ a == b == c {#ffffff|x} 5` tick\n- x');
  await page.evaluate(() => scheduleSave());
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' ');
  await settle(page);
  await ws.osClose();
  page = await ws.launch();
  expect((await page.evaluate(() => editor.innerText)).trimEnd()).toBe(shown.trimEnd());
  expect((await text(page)).trimEnd()).toBe(first.trimEnd());
});

test('code survives joining lines, coloring, lists and pasting at the end of a line', async ({ ws }) => {
  ws.seed('a.txt', 'one\n`two` x `three`');
  const page = await ws.launch();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  expect(await text(page)).toBe('one`two` x `three`');
  await page.evaluate(() => { getSelection().selectAllChildren(editor.querySelector(INLINE_CODE)); applyTextColor('#ff6b6b'); });
  const colored = await text(page);
  expect(['one{#ff6b6b|`two`} x `three`', 'one`{#ff6b6b|two}` x `three`']).toContain(colored);
  expect(colored).toContain('{#ff6b6b|`two`}');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await typeLines(page, '- `a`', '`b`');
  expect(await text(page)).toBe(colored + '\n- `a`\n- `b`');
  await page.keyboard.type(' ');
  await paste(page, { 'text/plain': 'z', 'text/html': '<p>and <code>z</code></p>' });
  expect(await text(page)).toBe(colored + '\n- `a`\n- `b` and `z`');
});

test('typed backticks come back as they were', async ({ ws }) => {
  const page = await ws.launch();
  for (const line of ['a `b` c', '``` x', "``it''", '5` and 6', 'C:\\`x`', '\\`', '`', '\\\\` `', '` `` `', 'x`y`z`']) {
    for (const span of ['', '<code>q</code>', '<code>a`b\\</code>']) {
      const [shown, back, codes] = await page.evaluate(([l, s]) => {
        editor.innerHTML = `<div>${escHtml(l)}</div><div>${escHtml(l)} ${s} ${escHtml(l)}</div>`;
        const before = editor.innerText, had = [...editor.querySelectorAll('code')].map(c => c.textContent);
        editor.innerHTML = textToHtml(editorToText());
        return [before, editor.innerText, [had, [...editor.querySelectorAll('code')].map(c => c.textContent)]];
      }, [line, span]);
      expect(back).toBe(shown);
      expect(codes[1]).toEqual(codes[0]);
    }
  }
});

test('inline code from web pages and Markdown is kept', async ({ ws }) => {
  const page = await ws.launch();
  await paste(page, { 'text/plain': 'run npm i now', 'text/html': '<p>run <code>npm i</code> now</p><pre><code>x\ny</code></pre>' });
  expect(await text(page)).toBe('run `npm i` now\n\nx\ny');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await paste(page, { 'text/plain': 'run `npm i` now' });
  expect(await codes(page)).toEqual(['npm i']);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await paste(page, { 'text/plain': '- ``a`b`` \\`no\\`\n- **`c`**' });
  expect(await codes(page)).toEqual(['a`b', 'c']);
  await expect(page.locator('#editor')).toContainText('`no`');
});
