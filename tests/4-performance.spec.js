// Area 4: stress, scale, undo history. Budgets are generous; the measured numbers are printed.
const { test, expect, text, settle, typeLines, paste, png, assetId } = require('./helpers');

const A = 'note_20260101_100000.txt';
const B = 'note_20260101_110000.txt';
const report = (what, ms) => console.log(`      ${what}: ${Math.round(ms)} ms`);

/** Median and worst time from keydown to the next painted frame. */
async function typingLatency(page, chars) {
  await page.evaluate(() => {
    window.__lat = [];
    editor.addEventListener('keydown', () => {
      const t = performance.now();
      requestAnimationFrame(() => setTimeout(() => __lat.push(performance.now() - t)));
    }, true);
  });
  await page.keyboard.type(chars, { delay: 60 });
  await page.waitForTimeout(1500);
  const l = (await page.evaluate(() => __lat)).sort((a, b) => a - b);
  return { median: l[l.length >> 1], worst: l[l.length - 1] };
}

test('50,000 words with formatting and 5 images: load, type, save', async ({ ws }) => {
  test.setTimeout(180_000);
  const img = png(500);                      // about 0.75 MB each
  const para = i => `Paragraph ${i} **bold** *italic* {#ff6b6b|red} ` + 'lorem ipsum dolor sit '.repeat(24);
  const note = Array.from({ length: 510 }, (_, i) =>
    para(i).trim() + (i % 100 === 50 ? `\n![img](data:image/png;base64,${img})` : '')).join('\n');
  expect(note.split(/\s+/).length).toBeGreaterThan(50_000);
  ws.seed(A, note);

  let t = Date.now();
  const page = await ws.launch();
  report('open app with large note', Date.now() - t);
  expect(Date.now() - t).toBeLessThan(10_000);

  const lat = await typingLatency(page, 'typing at the end of a big note');
  report('typing latency, median', lat.median);
  report('typing latency, worst', lat.worst);
  report('serialise on main thread', await page.evaluate(() => { const s = performance.now(); editorToText(); return performance.now() - s; }));
  await settle(page);
  const stored = note.replace(/!\[img\]\([^)]*\)/g, `![](assets/${assetId(Buffer.from(img, 'base64'), 'png')})`);
  expect(ws.read(A)).toBe(stored + 'typing at the end of a big note');
  expect(lat.median).toBeLessThan(100);
});

test('undo everything, then redo everything, across text, formatting and lists', async ({ ws }) => {
  const page = await ws.launch();
  await typeLines(page, 'title', '- item', 'second');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await page.keyboard.press('Control+b');
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  const final = await text(page);
  for (let i = 0; i < 80; i++) await page.keyboard.press('Control+z');
  expect(await text(page)).toBe('');
  for (let i = 0; i < 80; i++) await page.keyboard.press('Control+y');
  expect(await text(page)).toBe(final);
});

test('rapid interleaved undo / redo leaves consistent text', async ({ ws }) => {
  const page = await ws.launch();
  await typeLines(page, '1. alpha', 'beta', 'gamma');
  const final = await text(page);
  for (let i = 0; i < 30; i++) { await page.keyboard.press('Control+z'); await page.keyboard.press('Control+y'); }
  expect(await text(page)).toBe(final);
});

test('Ctrl+Z right after switching notes does not change the note', async ({ ws }) => {
  ws.seed(A, 'first note', 1);
  ws.seed(B, 'second note', 5);
  const page = await ws.launch();
  await page.keyboard.type(' edited');
  await page.locator('.note-item', { hasText: 'second' }).click();
  await expect(page.locator('#editor')).toHaveText('second note');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Control+z');
  await settle(page);
  expect(ws.read(B)).toBe('second note');
  expect(ws.read(A)).toBe('first note edited');
});

test('[BUG-27] Ctrl+Z after pasting an image removes the image', async ({ ws }) => {
  const page = await ws.launch();
  await page.keyboard.type('text');
  await paste(page, { 'image/png': png(10) });
  await expect(page.locator('#editor img')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('#editor img')).toHaveCount(0, { timeout: 1000 });
  expect(await text(page)).toBe('text');
});

test('5,000 notes: startup, sidebar and switching', async ({ ws }) => {
  test.setTimeout(180_000);
  const pad = n => String(n).padStart(2, '0');
  for (let i = 0; i < 5000; i++) {
    ws.seed(`note_2025${pad(1 + i % 12)}${pad(1 + i % 28)}_${pad(i / 3600 | 0)}${pad((i / 60 | 0) % 60)}${pad(i % 60)}.txt`,
      `Note number ${i}\nsecond line ${i}\n${'filler text '.repeat(40)}`, i);
  }
  expect(ws.list().length).toBe(5000);
  // The first launch after 5,000 files are created is several times slower than later ones,
  // so it is reported with a loose limit; the budget applies to a normal start.
  let t = Date.now();
  await ws.launch();
  report('first startup, 5,000 brand-new files', Date.now() - t);
  expect(Date.now() - t).toBeLessThan(30_000);
  await ws.osClose();
  t = Date.now();
  const page = await ws.launch();
  report('normal startup with 5,000 notes', Date.now() - t);
  expect(Date.now() - t).toBeLessThan(5_000);

  t = await page.evaluate(() => { const s = performance.now(); renderSidebar(); sidebar.offsetHeight; return performance.now() - s; });
  report('build sidebar', t);
  expect(t).toBeLessThan(1000);
  await expect(page.locator('.nav-count').first()).toHaveText('5000');

  t = Date.now();
  await page.locator('.note-item').nth(1).click();
  await expect(page.locator('#editor')).toContainText('Note number 1');
  report('switch note', Date.now() - t);
  expect(Date.now() - t).toBeLessThan(3000);
});

test('Find in note: special characters, emoji, partial words, large note', async ({ ws }) => {
  const line = 'cost $5.00 (50%) [a+b]^ C:\\dir café 🦦 <b>&amp;\n';
  ws.seed(A, line.repeat(2000).trim());
  const page = await ws.launch();
  const before = await text(page);
  await page.keyboard.press('Control+f');
  for (const q of ['$5.00', '(50%)', '[a+b]^', 'C:\\', 'caf', 'É', '🦦', '<b>&amp;']) {
    const t = Date.now();
    await page.locator('#search-input').fill(q);
    await expect(page.locator('#search-count')).toHaveText('1 / 2000', { timeout: 15_000 });
    if (q === '$5.00') report('highlight 2,000 matches', Date.now() - t);
  }
  await page.locator('#search-input').fill('zzz');
  await expect(page.locator('#search-count')).toHaveText('No results');
  await page.keyboard.press('Escape');
  expect(await text(page)).toBe(before);
});
