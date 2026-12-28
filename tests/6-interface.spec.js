// Area 6: sidebar, notebooks, tags, palette, "/" menu, popover, live Markdown, theme
const { test, expect, text, settle, typeLines, paste } = require('./helpers');
const fs = require('fs');
const path = require('path');

const A = 'note_20260101_100000.txt';
const B = 'note_20260101_110000.txt';
const meta = ws => JSON.parse(fs.readFileSync(ws.file('.otter.json'), 'utf8'));
const run  = async (page, command) => {
  await page.keyboard.press('Control+k');
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
};

test('headings, quotes and dividers form while typing and survive a restart', async ({ ws }) => {
  let page = await ws.launch();
  await typeLines(page, '# Title', 'body **bold** *it* ~~old~~ end', '## Sub', '> quoted', 'more', '', '---', 'after');
  const expected = '# Title\nbody **bold** *it* ~~old~~ end\n## Sub\n> quoted\n> more\n---\nafter';
  expect(await text(page)).toBe(expected);
  await expect(page.locator('#editor h1')).toHaveText('Title');
  await expect(page.locator('#editor b, #editor strong')).toHaveText('bold');
  await expect(page.locator('#editor hr')).toHaveCount(1);
  await settle(page);
  await ws.kill();
  page = await ws.launch();
  await expect(page.locator('#editor h1, #editor h2')).toHaveText(['Title', 'Sub']);
  expect(await text(page)).toBe(expected);
  expect(ws.pageErrors).toEqual([]);
});

test('Markdown typing: undo is one step, and ordinary symbols are left alone', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('a **b**');
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => editor.textContent)).toBe('a **b*');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.keyboard.type('2 * 3 * 4, a*, #tag and x > y ');
  expect(await page.evaluate(() => editor.textContent.replace(/\u00a0/g, ' '))).toBe('2 * 3 * 4, a*, #tag and x > y ');
  await expect(page.locator('#editor :is(h1, i, em, b, blockquote)')).toHaveCount(0);
});

test('Backspace at the start of a heading makes it plain text', async ({ ws }) => {
  ws.seed(A, '# Title');
  const page = await ws.launch();
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  expect(await text(page)).toBe('Title');
});

test('"/" menu: filter, arrows, Enter, Escape; "/python" still makes a code block', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('/');
  await expect(page.locator('#slash-menu .menu-item')).toHaveCount(12);
  await page.keyboard.type('check');
  await page.keyboard.press('Enter');
  await page.keyboard.type('todo');
  expect(await text(page)).toBe('- [ ] todo');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/quo');
  await page.keyboard.press('Tab');
  await page.keyboard.type('said');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('and/or /zzz /');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slash-menu')).toBeHidden();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/python');
  await page.keyboard.press('Enter');
  await page.keyboard.type('x = 1');
  expect(await text(page)).toBe('- [ ] todo\n> said\nand/or /zzz \n```python\nx = 1\n```');
});

test('popover appears for a selection, formats it, and goes away', async ({ ws }) => {
  ws.seed(A, 'some words here');
  const page = await ws.launch();
  const pop = page.locator('#format-popover');
  await expect(pop).toBeHidden();
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await expect(pop).toBeVisible();
  await pop.locator('[data-cmd=bold]').click();
  expect(await text(page)).toBe('some words **here**');
  await expect(pop.locator('[data-cmd=bold]')).toHaveClass(/\bon\b/);
  await pop.locator('[data-block=h2]').click();
  expect(await text(page)).toMatch(/^## some words/);
  await pop.locator('#btn-color').click();
  await pop.locator('[data-color="#4dabf7"].color-sw').click();
  expect(await text(page)).toContain('{#4dabf7|');
  await page.keyboard.press('ArrowRight');
  await expect(pop).toBeHidden();
});

test('palette: finds text inside notes, opens them, restores the caret on Escape', async ({ ws }) => {
  ws.seed(A, 'Shopping\nmilk and rye bread', 5);
  ws.seed(B, 'Diary\nnothing', 1);
  const page = await ws.launch();
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Escape');
  await page.keyboard.type('!');
  expect(await text(page)).toBe('Diary\nnothing!');
  await run(page, 'bread milk');
  expect(await text(page)).toBe('Shopping\nmilk and rye bread');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('nothing!');                        // typed a moment ago, maybe not saved yet
  await expect(page.locator('#palette-list .menu-item').first()).toContainText('Diary');
});

test('notebooks: create, move, filter, rename, remove; notes are never touched', async ({ ws }) => {
  ws.seed(A, 'alpha', 1);
  ws.seed(B, 'beta', 5);
  let page = await ws.launch();
  await page.click('.nav-add');
  await page.keyboard.type('Work');
  await page.keyboard.press('Enter');
  await expect(page.locator('.nav-notebooks .nav-label')).toHaveText('Work');
  await run(page, 'move this note to work');
  await page.locator('.nav-row', { hasText: 'Work' }).click();
  await expect(page.locator('.note-item-title')).toHaveText(['alpha']);
  await page.click('#btn-new');                                // a new note joins the notebook on screen
  await page.keyboard.type('gamma');
  await settle(page);
  await expect(page.locator('.note-item-title')).toHaveText(['gamma', 'alpha']);
  await page.locator('.nav-row', { hasText: 'Work' }).click({ button: 'right' });
  await page.click('#popup-menu >> text=Rename');
  await page.keyboard.type('Office');
  await page.keyboard.press('Enter');
  await expect(page.locator('.nav-notebooks .nav-label')).toHaveText('Office');
  await ws.kill();
  expect(meta(ws).notebooks).toEqual(['Office']);
  expect(meta(ws).notes[A]).toEqual({ notebook: 'Office' });

  page = await ws.launch();
  await page.locator('.nav-row', { hasText: 'Office' }).click({ button: 'right' });
  await page.click('#popup-menu >> text=Remove notebook');
  await expect(page.locator('.note-item')).toHaveCount(3);
  expect(ws.read(A)).toBe('alpha');
  expect(ws.pageErrors).toEqual([]);
});

test('pinned notes come first; tags filter the list; both follow the text and deletions', async ({ ws }) => {
  ws.seed(A, 'alpha #home', 1);
  ws.seed(B, 'beta #work\n```c\n#include <x>\n```\n{#ff6b6b|red}', 5);
  const page = await ws.launch();
  await page.locator('.note-item', { hasText: 'beta' }).click({ button: 'right' });
  await page.click('#popup-menu >> text=Pin to top');
  await expect(page.locator('.nav-pinned .note-item-title')).toHaveText(['beta #work']);
  await expect(page.locator('.tag')).toHaveText(['#home', '#work']);        // no #include, no #ff6b6b
  await page.click('.tag >> text=#work');
  await expect(page.locator('.nav-notes .note-item')).toHaveCount(1);
  await page.locator('.nav-notes .note-item').click();
  await page.click('#btn-delete');
  await page.click('#confirm-ok');
  await expect(page.locator('.nav-pinned')).toHaveCount(0);
  await expect(page.locator('.tag')).toHaveText(['#home']);
  await expect.poll(() => meta(ws).notes).toEqual({});
});

test('a damaged .otter.json is kept aside and every note still opens', async ({ ws }) => {
  ws.seed(A, 'alpha');
  fs.writeFileSync(ws.file('.otter.json'), '{"notebooks": ["Wo');
  const page = await ws.launch();
  await expect(page.locator('.note-item')).toHaveCount(1);
  expect(fs.readFileSync(ws.file('.otter.json.damaged'), 'utf8')).toBe('{"notebooks": ["Wo');
});

test('theme, text size and sidebar state are remembered', async ({ ws }) => {
  let page = await ws.launch();
  await run(page, 'light theme');
  await page.keyboard.press('Control+=');
  await page.keyboard.press('Control+\\');
  await expect(page.locator('#sidebar')).not.toHaveClass(/open/);
  await ws.osClose();
  page = await ws.launch();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('#editor')).toHaveCSS('font-size', '17px');
  await expect(page.locator('#editor')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('#app')).toHaveCSS('background-color', 'rgb(250, 249, 246)');
  await expect(page.locator('#sidebar')).not.toHaveClass(/open/);
});

test('text pasted from the other theme is not stored as colored', async ({ ws }) => {
  const page = await ws.launch();
  await run(page, 'dark theme');
  await paste(page, { 'text/plain': 'plain', 'text/html':
    '<html><body>\r\n<!--StartFragment--><b style="color: rgb(31, 35, 40);">plain</b><!--EndFragment-->\r\n</body></html>' });
  expect(await text(page)).toBe('**plain**');
});

test('first run is compact with the sidebar closed, and shows whether it floats', async ({ ws }) => {
  fs.unlinkSync(path.join(ws.root, 'userData', 'window-state.json'));
  const page = await ws.launch();
  expect(await ws.app.evaluate(() => globalThis.__win().getSize())).toEqual([680, 420]);
  await expect(page.locator('#sidebar')).not.toHaveClass(/open/);
  const pin = page.locator('#btn-float');
  await expect(pin).toBeInViewport();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(pin).toHaveClass(/active/);
  expect(await ws.app.evaluate(() => globalThis.__win().isAlwaysOnTop())).toBe(true);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'compact.png') });
  await pin.click();
  await expect(pin).not.toHaveClass(/active/);
});

test('three note typefaces, remembered; the sidebar is always monospace', async ({ ws }) => {
  ws.seed(A, '# Harbour notes\nThe light changes *every* few minutes -> and the **harbour** goes quiet.\n- [ ] Pack the notebook #travel');
  let page = await ws.launch();
  const font = sel => page.locator(sel).evaluate(e => getComputedStyle(e).fontFamily);
  expect(await font('#editor')).toMatch(/Sitka/);
  for (const [name, family] of [['Sans', /^"?Nunito/], ['Mono', /^"?Cascadia/], ['Serif', /Sitka/], ['Mono', /^"?Cascadia/]]) {
    await page.click('#btn-font');
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `t-${name}.png`) });
    await page.click(`#popup-menu >> text=${name}`);
    expect(await font('#editor')).toMatch(family);
    expect(await font('.note-item')).toMatch(/^"?Cascadia/);
  }
  await run(page, 'sans typeface');
  await ws.osClose();
  page = await ws.launch();
  expect(await font('#editor')).toMatch(/^"?Nunito/);
  expect(ws.pageErrors).toEqual([]);
});

test('wrapped rows of an indented line or list item stay inside the indent', async ({ ws }) => {
  const long = 'a woman in her early forties skillfully navigates through light city traffic and veers to the left while craning her chin to view the road';
  const note = `1. The Drive\n\n        1. ${long}\n- [ ] ${long}\n        ${long}\n**${long}\nstill bold**\n${long}`;
  ws.seed(A, note);
  const page = await ws.launch();
  // For each line: left edge of the text after the marker, and of the second row
  const edges = () => page.evaluate(() => [...editor.children].filter(l => /woman/.test(l.textContent) && !l.querySelector('br')).map(l => {
    const node = document.createTreeWalker(l, NodeFilter.SHOW_TEXT).nextNode();
    const r = document.createRange();
    r.setStart(node, node.nodeValue.indexOf('a woman')); r.setEnd(node, node.length);
    const rects = [...r.getClientRects()];
    return [rects[0], rects.find(x => x.top > rects[0].bottom - 5)].map(x => Math.round(x.left));
  }));
  for (const face of ['serif', 'sans', 'mono']) {
    await run(page, `${face} typeface`);
    await page.evaluate(() => document.fonts.ready);
    const e = await edges();
    expect(e.length).toBe(4);
    for (const [first, second] of e) expect(Math.abs(first - second)).toBeLessThanOrEqual(1);
    expect(e[0][1]).toBeGreaterThan(e[3][1] + 30);
  }
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'hang.png') });
  expect(await text(page)).toBe(note);

  await page.keyboard.press('Control+End');                    // indent and outdent while editing
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('Tab');
  let e = await edges();
  expect(e[3][1]).toBe(e[2][1]);
  await page.keyboard.press('Control+z');
  e = await edges();
  expect(e[3][1]).toBeLessThan(e[2][1]);
  expect(await text(page)).toBe(note);
});

test('lists inside lists keep their indent and number themselves', async ({ ws }) => {
  ws.seed(A, '1. Drive\n        7. better\n        8. test');
  let page = await ws.launch();
  const k = key => page.keyboard.press(key);
  await k('Shift+Enter');                                      // one level deeper than "8. "
  await page.keyboard.type('1. will this go on?');
  await k('Enter');
  await page.keyboard.type('yes');
  const soft = '1. Drive\n        7. better\n        8. test\n                1. will this go on?\n                2. yes';
  expect(await text(page)).toBe(soft);
  const lefts = await page.evaluate(() => [...editor.children].slice(2).map(l => {
    const node = document.createTreeWalker(l, NodeFilter.SHOW_TEXT).nextNode();
    const r = document.createRange(); r.setStart(node, node.nodeValue.search(/\d/)); r.setEnd(node, node.length);
    return Math.round(r.getClientRects()[0].left);
  }));
  expect(lefts[1]).toBeGreaterThan(lefts[0]);
  expect(lefts[2]).toBe(lefts[1]);
  await settle(page);
  await ws.osClose();
  page = await ws.launch();
  expect(await text(page)).toBe(soft);
});

test('Tab starts a numbered sub-list at 1; Enter on an empty item returns to the outer numbers', async ({ ws }) => {
  ws.seed(A, '1. a\n2. b');
  const page = await ws.launch();
  const k = key => page.keyboard.press(key);
  await k('Enter');
  await k('Tab');
  await page.keyboard.type('x');
  await k('Enter');
  await page.keyboard.type('y');
  await k('Enter');
  await k('Enter');
  await page.keyboard.type('c');
  expect(await text(page)).toBe('1. a\n2. b\n        1. x\n        2. y\n3. c');
  await k('Tab');
  expect(await text(page)).toBe('1. a\n2. b\n        1. x\n        2. y\n        3. c');
  await k('Control+z');
  expect(await text(page)).toBe('1. a\n2. b\n        1. x\n        2. y\n3. c');
});

test('Enter keeps the indent of plain text, and ends it on an empty line', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.press('Tab');
  await typeLines(page, 'one', 'two', '', 'three');
  expect(await text(page)).toBe('        one\n        two\nthree');
});
