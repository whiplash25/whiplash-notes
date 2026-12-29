// Smart paste: Markdown becomes headings, lists, quotes and code blocks.
const { test, expect, text, settle, typeLines, paste } = require('./helpers');

const DOC = `# Project setup

Some **bold**, *italic*, __strong__, _slanted_ and ~~old~~ text with \`npm_run *x*\`.

## Steps ##

* First item
* Second item
  - nested
    1. deep
- [ ] open task
- [X] done task

1. one

1. two
   \`\`\`python
   def hi():
       print("**not bold**")
   \`\`\`
1. three

> quoted *text*

***

~~~sh
# a comment
echo hi
~~~

#### Small heading
See [the docs](https://example.com/a_b_c) and snake_case_name, 2 * 3 * 4.

| Name | Age |
|------|----:|
| Ann  | 5 |`;

const NOTE = `# Project setup
Some **bold**, *italic*, **strong**, *slanted* and ~~old~~ text with \`npm_run \\*x\\*\`.
## Steps
- First item
- Second item
        - nested
                1. deep
- [ ] open task
- [x] done task
1. one
2. two
\`\`\`python
def hi():
    print("**not bold**")
\`\`\`
3. three

> quoted *text*
---
\`\`\`bash
# a comment
echo hi
\`\`\`
### Small heading
See the docs (https://example.com/a_b_c) and snake_case_name, 2 \\* 3 \\* 4.
\`\`\`text
Name | Age
---- | ---
Ann  | 5
\`\`\``;

test('a Markdown document becomes headings, lists, quotes and code blocks', async ({ ws }) => {
  const page = await ws.launch();
  await paste(page, { 'text/plain': DOC.replace(/\n/g, '\r\n') });
  expect(await text(page)).toBe(NOTE);
  await expect(page.locator('#editor h1')).toHaveText('Project setup');
  await expect(page.locator('#editor h2')).toHaveText('Steps');
  await expect(page.locator('#editor .code-lang-label')).toHaveText(['python', 'bash', 'text']);
  await expect(page.locator('#editor em').first()).toHaveText('italic');
  await expect(page.locator('#editor blockquote')).toHaveText('quoted text');
  // plain code is readable in the light theme
  expect(await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
    return getComputedStyle(editor.querySelector('.code-pre code')).color;
  })).toBe('rgb(31, 35, 40)');
  await page.keyboard.type('after');                 // the caret is below the last block
  await settle(page);
  expect(ws.all()).toEqual([NOTE + '\nafter']);
  // what was saved opens the same way
  const shown = await page.evaluate(() => editor.innerText);
  await ws.osClose();
  const again = await ws.launch();
  expect(await again.evaluate(() => editor.innerText)).toBe(shown);
  expect(await text(again)).toBe(NOTE + '\nafter');
  expect(ws.pageErrors).toEqual([]);
});

test('one Ctrl+Z undoes the paste, Ctrl+Y repeats it, earlier typing stays undoable', async ({ ws }) => {
  const page = await ws.launch();
  await typeLines(page, 'before', 'left right');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  await paste(page, { 'text/plain': 'tail one\n\n## Title\n\n```js\nlet a = 1\n```\n\nlast ' });
  const pasted = 'before\nleft tail one\n## Title\n```javascript\nlet a = 1\n```\nlastright';
  expect(await text(page)).toBe(pasted);
  await page.keyboard.type('X');
  expect(await text(page)).toBe(pasted.replace('lastright', 'lastXright'));
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe(pasted);
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe('before\nleft right');
  await page.keyboard.press('Control+y');
  expect(await text(page)).toBe(pasted);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect((await text(page)).length).toBeLessThan('before\nleft right'.length);

  expect(ws.pageErrors).toEqual([]);
});

test('Markdown replaces the selection and an empty list marker', async ({ ws }) => {
  ws.seed('a.txt', 'one\n**two** x\n```js\nlet a\n```\nthree end\nfour');
  const page = await ws.launch();
  await page.evaluate(() => {
    const lines = [...editor.children];
    getSelection().setBaseAndExtent(lines[1].lastChild, 1, lines[3].firstChild, 5);
  });
  await paste(page, { 'text/plain': '- a\n- b' });
  expect(await text(page)).toBe('one\n**two** \n- a\n- b\n end\nfour');
  await page.keyboard.press('Control+z');
  expect(await text(page)).toBe('one\n**two** x\n```js\nlet a\n```\nthree end\nfour'.replace('```js', '```javascript'));
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- ');
  await paste(page, { 'text/plain': '- a\n- b' });
  expect((await text(page)).endsWith('four\n- a\n- b')).toBe(true);
  await page.keyboard.press('Control+a');
  await paste(page, { 'text/plain': '# Only\n\nthis' });
  expect(await text(page)).toBe('# Only\nthis');
  await page.keyboard.press('Control+z');
  expect((await text(page)).startsWith('one\n**two** x')).toBe(true);
});

test('a formatted phrase joins the line', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('say ');
  await paste(page, { 'text/plain': 'this is **big** news' });
  await page.keyboard.type('!');
  expect(await text(page)).toBe('say this is **big** news!');
});

test('Markdown is told apart from prose, code and formatted pages', async ({ ws }) => {
  const page = await ws.launch();
  const check = (t, html, vs) => page.evaluate(a => isMarkdownPaste(...a), [t, html, vs]);
  for (const md of ['# Title', '# Title\nHello there', '## Sub\ntext', '- a\n- b', '1. a\n2. b', '- [ ] a', '```\nx\n```',
    '- Monday: run\n- Tuesday: rest', 'see [x](https://a.b)', '~~~py\nx = 1\n~~~']) expect(await check(md), md).toBe(true);
  for (const other of ['hello', 'two\nlines', '2 * 3 * 4', 'a - b\n- c', '# install deps\nnpm install\n# build\nnpm run build',
    'def f(**kw):\n    # note\n    return g(**kw)', '#include <a.h>\nint x;\n', 'name: x\nsteps:\n  - run: a\n  - run: b',
    '/**\n * Doc\n * more\n */\nfunction a() {\n}', 'https://x.y/a_b_c', '@@ -1 +1 @@\n- a;\n+ b;', '__init__'])
    expect(await check(other), other).toBe(false);
  expect(await check('## Sub\n\n- a', '<div style="color:red"><span>## Sub</span></div>')).toBe(true);      // colored source
  expect(await check('## Sub\n\n- a', '<h2>Sub</h2><ul><li>a</li></ul>')).toBe(true);                      // both versions of the same
  expect(await check('Sub\n\n1. a\n2. b', '<h2>Sub</h2><ol><li>a</li><li>b</li></ol>')).toBe(false);        // a web page
  expect(await check('# A\n\n## b', '<div></div>', '{"mode":"python"}')).toBe(false);
  expect(await check('hello', '<div></div>', '{"mode":"markdown"}')).toBe(true);
});

test('unfinished and unusual Markdown loses no text', async ({ ws }) => {
  const page = await ws.launch();
  const note = md => page.evaluate(t => markdownToNote(t), md);
  expect(await note('```js\nlet a')).toBe('```javascript\nlet a\n```');
  expect(await note('````md\n```js\nx\n```\n````')).toBe('````markdown\n```js\nx\n```\n````');
  expect(await note('---\ntitle: x\n---\n# A')).toBe('```yaml\ntitle: x\n```\n# A');
  expect(await note('Title\n===\ntext\n\nSub\n---')).toBe('# Title\ntext\n## Sub');
  expect(await note('- a\n\n  more\n- b')).toBe('- a\n        more\n- b');
  expect(await note('a\n\n\n\nb')).toBe('a\n\nb');
  expect(await note('text\n\n    code here')).toBe('text\n```text\ncode here\n```');
  expect(await note('***both*** \\*no\\* a**b')).toBe('***both*** \uE000no\uE000 a\uE000\uE000b');
  expect(await note('x <script>alert(1)</script>')).toBe('x <script>alert(1)</script>');
  await paste(page, { 'text/plain': '# A <img src=x onerror=boom()>\n\n***both***\n\n```"><b>\n<i>\n```' });
  expect(await page.locator('#editor img, #editor h1 *').count()).toBe(0);
  await expect(page.locator('#editor strong em')).toHaveText('both');
  expect(await text(page)).toBe('# A <img src=x onerror=boom()>\n***both***\n```text\n<i>\n```');
});

test('Ctrl+Shift+V keeps the plain text', async ({ ws }) => {
  const page = await ws.launch();
  // The real key fires a paste event; its data is replaced, so the developer's clipboard plays no part.
  await page.evaluate(() => {
    window.addEventListener('paste', e => {
      if (!e.isTrusted) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const dt = new DataTransfer();
      dt.setData('text/plain', '# Title\n\n- a');
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, true);
  });
  await page.keyboard.press('Control+Shift+V');
  await expect.poll(() => page.evaluate(() => editor.innerText)).toContain('# Title');
  expect(await page.locator('#editor h1').count()).toBe(0);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+v');
  await expect(page.locator('#editor h1')).toHaveText('Title');
});
