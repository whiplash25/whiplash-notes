// ─────────────────────────────────────────────────────────────────────────────
//  ui.js  –  Everything around the editor
//
//  Theme and text size · notebooks, tags, pinned notes · sidebar · command palette ·
//  "/" menu · selection popover · Markdown shortcuts while typing. Starts the app.
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

const $ = id => document.getElementById(id);
const setting    = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const setSetting = (key, value)    => { try { localStorage.setItem(key, value); } catch { /* non-fatal */ } };

/** Small DOM builder: h('div', { class: 'x', onclick: fn }, child, 'text') */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.filter(c => c != null && c !== false));
  return el;
}

// ── Theme and text size ───────────────────────────────────────────────────────
const systemDark = matchMedia('(prefers-color-scheme: dark)');

function applyTheme() {
  const choice = setting('theme', 'system');
  const theme  = choice === 'system' ? (systemDark.matches ? 'dark' : 'light') : choice;
  document.documentElement.dataset.theme = theme;
  // Text that was given the other theme's normal color is just normal text
  editor.querySelectorAll('font[color], [style*="color"]').forEach(el => {
    if (DEFAULT_COLORS.has(elementTextColor(el))) { el.style.color = ''; el.removeAttribute('color'); }
  });
}
function setTheme(theme) { setSetting('theme', theme); applyTheme(); }
systemDark.addEventListener('change', applyTheme);
$('btn-theme').addEventListener('click', () =>
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

function setTextSize(px) {
  const size = Math.max(12, Math.min(32, px));
  setSetting('textSize', size);
  document.documentElement.style.setProperty('--editor-fs', size + 'px');
}
// Typeface of the notes; the fonts themselves are in style.css (--serif, --sans, --mono)
const TYPEFACES = { serif: 'Serif', sans: 'Sans', mono: 'Mono' };
const typeface  = () => { const t = setting('typeface', 'serif'); return TYPEFACES[t] ? t : 'serif'; };
function setTypeface(name) {
  setSetting('typeface', name);
  document.documentElement.dataset.typeface = name;
  hangAllLines();
  document.fonts.load('16px Nunito').then(hangAllLines);         // the first time, it is still loading
}
$('btn-font').addEventListener('click', e => {
  const r = e.currentTarget.getBoundingClientRect();
  openPopup(r.left, r.top - 116, Object.entries(TYPEFACES).map(([name, label]) => ({
    label, style: `font-family: var(--${name})`, checked: name === typeface(),
    run: () => { setTypeface(name); editor.focus(); },
  })));
});

const textSize = () => parseInt(setting('textSize', 16), 10) || 16;

// ── Notebooks and pinned notes ────────────────────────────────────────────────
let meta = { notebooks: [], notes: {} };           // see readMeta() in main.js
let metaUnreadable = false;                        // the file exists but could not be opened: never overwrite it

function loadMeta(saved) {
  if (!saved || typeof saved !== 'object') return;
  metaUnreadable = !!saved.unreadable;
  if (Array.isArray(saved.notebooks)) meta.notebooks = saved.notebooks.filter(n => typeof n === 'string' && n);
  if (saved.notes && typeof saved.notes === 'object') meta.notes = saved.notes;
}

async function saveMeta() {
  const r = metaUnreadable ? { ok: false, message: 'the file could not be read. Restart Otter' }
                           : await window.notesAPI.saveMeta(meta);
  if (!r.ok) flashStatus(`Could not save notebooks and pins: ${describeError(r)}`, 6000);
}

const metaOf     = filename => meta.notes[filename] || {};
const isPinned   = filename => !!metaOf(filename).pinned;
const notebookOf = filename => metaOf(filename).notebook || '';

function setMeta(filename, change) {
  const next = { ...metaOf(filename), ...change };
  for (const k of Object.keys(next)) if (!next[k]) delete next[k];
  if (Object.keys(next).length) meta.notes[filename] = next; else delete meta.notes[filename];
}
function togglePin(filename) {
  setMeta(filename, { pinned: !isPinned(filename) });
  saveMeta();
  renderSidebar();
}
function moveTo(filename, notebook) {
  setMeta(filename, { notebook });
  saveMeta();
  renderSidebar();
}
function addNotebook(name) {
  name = name.trim();
  if (!name || meta.notebooks.includes(name)) return;
  meta.notebooks.push(name);
  meta.notebooks.sort((a, b) => a.localeCompare(b));
  saveMeta();
  renderSidebar();
}
function renameNotebook(old, name) {
  name = name.trim();
  if (!name || name === old) return renderSidebar();
  meta.notebooks = [...new Set(meta.notebooks.map(n => n === old ? name : n))].sort((a, b) => a.localeCompare(b));
  for (const m of Object.values(meta.notes)) if (m.notebook === old) m.notebook = name;
  if (filter.notebook === old) filter = { notebook: name };
  saveMeta();
  renderSidebar();
}
/** Removes the notebook only; its notes stay in All notes. */
function removeNotebook(name) {
  meta.notebooks = meta.notebooks.filter(n => n !== name);
  for (const f of Object.keys(meta.notes)) if (metaOf(f).notebook === name) setMeta(f, { notebook: '' });
  if (filter.notebook === name) filter = {};
  saveMeta();
  renderSidebar();
}

/** Called when a new note is first saved: it belongs to the notebook being viewed. */
function adoptNewNote(filename) {
  if (!filter.notebook) return;
  setMeta(filename, { notebook: filter.notebook });
  saveMeta();
}
function forgetNote(filename) {
  if (!meta.notes[filename]) return;
  delete meta.notes[filename];
  saveMeta();
}

// ── What the sidebar and search need to know about a note ─────────────────────
const TAG_RE = /(?:^|[\s(])#([\p{L}_][\p{L}\p{N}_/-]*)/gu;
const infoCache = new WeakMap();

function info(note) {
  let i = infoCache.get(note);
  if (i && i.content === note.content) return i;
  const text = note.content
    .replace(MEDIA_ANY, (_, bang, label) => unescapeLabel(label))
    .replace(/!\[img\]\(data:[^)]*\)/g, '');
  const tags = new Set();
  const prose = text.replace(/(`{3,})\w*\n[\s\S]*?\n\1/g, '').replace(/\{#[0-9a-fA-F]{6}\|/g, '');
  for (const m of prose.matchAll(TAG_RE)) tags.add(m[1].toLowerCase());
  i = { content: note.content, title: firstLine(note.content), sub: secondLine(note.content),
        tags: [...tags], text, lower: text.toLowerCase() };
  infoCache.set(note, i);
  return i;
}

/** note_20260506_143022.txt → "Today", "6 May" or "6 May 2025" */
function dateLabel(filename) {
  const m = filename.match(/note_(\d{4})(\d{2})(\d{2})_/);
  if (!m) return '';
  const d = new Date(+m[1], m[2] - 1, +m[3]), now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

// ── Sidebar ───────────────────────────────────────────────────────────────────
let filter = {};                                   // {} = all, { notebook } or { tag }
const CHUNK = 150;                                 // rows added at a time while scrolling
const sidebarScroll = $('sidebar-scroll');
const folded = new Set(JSON.parse(setting('folded', '[]')));
const narrow = matchMedia('(max-width: 760px)');

function setSidebar(open) {
  sidebarOpen = open;
  sidebar.classList.toggle('open', open);
  btnSidebar.setAttribute('aria-expanded', open);
  sidebar.inert = !open;                           // hidden controls are not reachable with Tab
}
const toggleSidebar = () => {
  setSidebar(!sidebarOpen);
  if (!narrow.matches) setSetting('sidebar', sidebarOpen ? 'open' : 'closed');
};
btnSidebar.addEventListener('click', toggleSidebar);
narrow.addEventListener('change', () => setSidebar(!narrow.matches && setting('sidebar', 'open') === 'open'));
editor.addEventListener('mousedown', () => { if (narrow.matches) setSidebar(false); });

function noteRow(note) {
  const { title, sub } = info(note);
  return h('button', {
    class: 'note-item' + (note.filename === currentFilename ? ' active' : ''),
    'data-file': note.filename,
    onclick: () => { openNote(note.filename); if (narrow.matches) setSidebar(false); },
    oncontextmenu: e => { e.preventDefault(); openPopup(e.clientX, e.clientY, noteMenu(note)); },
  },
    h('span', { class: 'note-item-title' }, title.slice(0, 80) || 'Untitled'),
    h('span', { class: 'note-item-sub' },
      h('span', { class: 'note-date' }, dateLabel(note.filename)), sub ? ' ' + sub.slice(0, 80) : ''));
}

function section(key, title, rows, action) {
  if (!rows.length && !action) return null;
  const isFolded = folded.has(key);
  const head = h('div', { class: 'nav-head' },
    h('button', { class: 'nav-title', 'aria-expanded': !isFolded, onclick: () => {
      if (!folded.delete(key)) folded.add(key);
      setSetting('folded', JSON.stringify([...folded]));
      renderSidebar();
    } }, title), action);
  return h('section', { class: `nav-section nav-${key}` }, head, ...(isFolded ? [] : rows));
}

function navRow(label, count, active, onclick, menu) {
  return h('button', {
    class: 'nav-row' + (active ? ' active' : ''), onclick,
    oncontextmenu: menu && (e => { e.preventDefault(); openPopup(e.clientX, e.clientY, menu); }),
  }, h('span', { class: 'nav-label' }, label), h('span', { class: 'nav-count' }, String(count)));
}

function setFilter(next) {
  filter = next;
  renderSidebar();
  sidebarScroll.querySelector('.nav-notes')?.scrollIntoView({ block: 'nearest' });
}

/** Replace a sidebar element with a text field; commit on Enter / blur, cancel on Escape. */
function editInline(el, value, commit) {
  let done = false;
  const finish = ok => {
    if (done) return;
    done = true;
    input.remove();
    if (ok && input.value.trim()) commit(input.value); else renderSidebar();
  };
  const input = h('input', {
    class: 'nav-input', value, placeholder: 'Notebook name', 'aria-label': 'Notebook name', maxlength: 60,
    onkeydown: e => {
      if (e.key === 'Enter' && !e.isComposing) finish(true);
      else if (e.key === 'Escape') finish(false);
      else return;
      e.stopPropagation();
    },
    onblur: () => finish(true),
  });
  el.replaceWith(input);
  input.focus();
  input.select();
}

function newNotebookInline() {
  setSidebar(true);
  if (folded.delete('notebooks')) renderSidebar();
  const slot = h('div');
  sidebarScroll.querySelector('.nav-notebooks .nav-head').after(slot);
  editInline(slot, '', addNotebook);
}

function renderSidebar() {
  if (sidebarScroll.querySelector('.nav-input')) return;       // don't take a half-typed name away
  const notes = allNotes.filter(n => !n.deleted);
  const books = new Map(meta.notebooks.map(n => [n, 0]));
  const tags  = new Map();
  for (const n of notes) {
    const b = notebookOf(n.filename);
    if (books.has(b)) books.set(b, books.get(b) + 1);
    for (const t of info(n).tags) tags.set(t, (tags.get(t) || 0) + 1);
  }
  if (filter.tag && !tags.has(filter.tag)) filter = {};

  const all    = !filter.notebook && !filter.tag;
  const pinned = notes.filter(n => isPinned(n.filename));
  const listed = notes.filter(n => all ? !isPinned(n.filename)
    : filter.tag ? info(n).tags.includes(filter.tag) : notebookOf(n.filename) === filter.notebook);

  const notebookRows = [...books].map(([name, count]) =>
    navRow(name, count, filter.notebook === name, () => setFilter({ notebook: name }), [
      { label: 'Rename', run: () => editInline([...sidebarScroll.querySelectorAll('.nav-notebooks .nav-row')]
          .find(r => r.firstChild.textContent === name), name, v => renameNotebook(name, v)) },
      { label: 'Remove notebook (keeps notes)', danger: true, run: () => removeNotebook(name) },
    ]));
  const tagRows = tags.size ? [h('div', { class: 'tag-cloud' }, ...[...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 40)
    .map(([t]) => h('button', { class: 'tag' + (filter.tag === t ? ' active' : ''),
      onclick: () => setFilter(filter.tag === t ? {} : { tag: t }) }, '#' + t)))] : [];

  const list = h('section', { class: 'nav-section nav-notes' },
    h('div', { class: 'nav-head' }, h('span', { class: 'nav-title' }, filter.notebook || (filter.tag ? '#' + filter.tag : 'Notes'))),
    listed.length ? null : h('p', { class: 'nav-empty' }, all && !pinned.length ? 'No notes yet' : 'Nothing here yet'));
  let shown = 0;
  const more = h('div', { class: 'list-end' });
  list.append(more);
  const addRows = () => {
    more.before(...listed.slice(shown, shown + CHUNK).map(noteRow));
    shown += CHUNK;
    if (shown >= listed.length) more.remove();
  };
  addRows();

  const scroll = sidebarScroll.scrollTop;
  sidebarScroll.replaceChildren(...[
    section('pinned', 'Pinned', pinned.map(noteRow)),
    h('section', { class: 'nav-section' }, navRow('All notes', notes.length, all, () => setFilter({}))),
    section('notebooks', 'Notebooks', notebookRows,
      h('button', { class: 'nav-add', title: 'New notebook', 'aria-label': 'New notebook', onclick: newNotebookInline }, '+')),
    section('tags', 'Tags', tagRows),
    list,
  ].filter(Boolean));
  while (more.isConnected && scroll + sidebarScroll.clientHeight > sidebarScroll.scrollHeight) addRows();
  sidebarScroll.scrollTop = scroll;
  sidebarScroll.onscroll = () => {
    if (more.isConnected && sidebarScroll.scrollTop + sidebarScroll.clientHeight > sidebarScroll.scrollHeight - 400) addRows();
  };
}

function markActiveNote() {
  sidebarScroll.querySelectorAll('.note-item').forEach(el =>
    el.classList.toggle('active', el.dataset.file === currentFilename));
}

function noteMenu(note) {
  const f = note.filename, current = notebookOf(f);
  return [
    { label: isPinned(f) ? 'Unpin' : 'Pin to top', run: () => togglePin(f) },
    ...meta.notebooks.filter(n => n !== current).map(n => ({ label: `Move to ${n}`, run: () => moveTo(f, n) })),
    current && { label: `Remove from ${current}`, run: () => moveTo(f, '') },
    { label: 'Delete…', danger: true, run: () => { openNote(f); btnDelete.click(); } },
  ].filter(Boolean);
}

// ── Pop-up menu ───────────────────────────────────────────────────────────────
const popup = $('popup-menu');

function openPopup(x, y, items) {
  popup.replaceChildren(...items.map(it => h('button', {
    class: 'menu-item' + (it.danger ? ' danger' : ''), role: it.checked === undefined ? 'menuitem' : 'menuitemradio',
    'aria-checked': it.checked === undefined ? null : String(it.checked), style: it.style,
    onclick: () => { closePopup(); it.run(); },
  }, it.label)));
  popup.classList.add('open');
  popup.style.left = Math.min(x, innerWidth - popup.offsetWidth - 8) + 'px';
  popup.style.top  = Math.min(y, innerHeight - popup.offsetHeight - 8) + 'px';
  (popup.querySelector('[aria-checked=true]') || popup.firstChild).focus();
}
const closePopup = () => popup.classList.remove('open');
popup.addEventListener('keydown', e => {
  const items = [...popup.children], i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') items[(i + 1) % items.length].focus();
  else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length].focus();
  else if (e.key === 'Escape') { closePopup(); editor.focus(); }
  else return;
  e.preventDefault();
  e.stopPropagation();
});
document.addEventListener('mousedown', e => { if (!popup.contains(e.target)) closePopup(); }, true);

// ── Command palette ───────────────────────────────────────────────────────────
const palette = $('palette'), paletteInput = $('palette-input'), paletteList = $('palette-list');
let paletteItems = [], paletteIndex = 0, paletteRange = null;

function commands() {
  const f = currentFilename, saved = allNotes.some(n => n.filename === f), current = notebookOf(f);
  return [
    { label: 'New note', hint: 'Ctrl N', run: () => btnNew.click() },
    { label: 'Find in this note', hint: 'Ctrl F', run: openSearch },
    saved && { label: isPinned(f) ? 'Unpin this note' : 'Pin this note', run: () => togglePin(f) },
    { label: 'New notebook', run: newNotebookInline },
    ...(saved ? meta.notebooks.filter(n => n !== current).map(n => ({ label: `Move this note to ${n}`, run: () => moveTo(f, n) })) : []),
    saved && current && { label: `Remove this note from ${current}`, run: () => moveTo(f, '') },
    { label: 'Show all notes', run: () => { setSidebar(true); setFilter({}); } },
    ...meta.notebooks.map(n => ({ label: `Go to notebook ${n}`, run: () => { setSidebar(true); setFilter({ notebook: n }); } })),
    { label: 'Show or hide sidebar', hint: 'Ctrl \\', run: toggleSidebar },
    { label: 'Light theme',  run: () => setTheme('light') },
    { label: 'Dark theme',   run: () => setTheme('dark') },
    { label: 'Match system theme', run: () => setTheme('system') },
    ...Object.entries(TYPEFACES).map(([name, label]) => ({ label: `${label} typeface`, run: () => setTypeface(name) })),
    { label: 'Larger text',  hint: 'Ctrl +', run: () => setTextSize(textSize() + 1) },
    { label: 'Smaller text', hint: 'Ctrl −', run: () => setTextSize(textSize() - 1) },
    { label: 'Reset text size', hint: 'Ctrl 0', run: () => setTextSize(16) },
    { label: 'Always on top', hint: 'Ctrl Alt T', run: toggleFloat },
    { label: 'Insert image, audio or file', run: () => pickFiles('') },
    { label: 'Export workspace…', run: exportWorkspace },
    { label: 'Delete this note', run: () => btnDelete.click() },
  ].filter(Boolean);
}

/** Notes containing every word of the query; matches in the title come first. */
function searchNotes(query, limit = 30) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const inTitle = [], inText = [];
  for (const note of allNotes) {
    if (note.deleted) continue;
    const { title, lower } = info(note);
    if (!words.every(w => lower.includes(w))) continue;
    (words.every(w => title.toLowerCase().includes(w)) ? inTitle : inText).push(note);
  }
  return [...inTitle, ...inText].slice(0, limit);
}

function snippet(note, query) {
  const { text, lower, sub } = info(note);
  const word = query.toLowerCase().split(/\s+/).find(Boolean);
  const at = word ? lower.indexOf(word, text.indexOf('\n') + 1) : -1;
  return at < 0 ? sub.slice(0, 90) : labelText(text.slice(Math.max(0, at - 30), at + 70).replace(/\s+/g, ' '));
}

function renderPalette() {
  const q = paletteInput.value.trim();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const cmds  = commands().filter(c => words.every(w => c.label.toLowerCase().includes(w)));
  const notes = q ? searchNotes(q) : allNotes.filter(n => n.filename !== currentFilename && !n.deleted).slice(0, 5);
  const noteItems = notes.map(n => ({ label: info(n).title.slice(0, 80) || 'Untitled', sub: snippet(n, q), hint: notebookOf(n.filename),
                                      group: q ? 'Notes' : 'Recent', run: () => openNote(n.filename) }));
  const cmdItems = cmds.map(c => ({ ...c, group: 'Commands' }));
  if (q && !meta.notebooks.includes(q)) cmdItems.push({ label: `Create notebook “${q}”`, group: 'Commands', run: () => addNotebook(q) });
  paletteItems = [...noteItems, ...cmdItems];
  paletteIndex = 0;
  let group = '';
  paletteList.replaceChildren(...paletteItems.flatMap((it, i) => {
    const row = h('button', { class: 'menu-item', role: 'option', tabindex: -1, 'data-i': i,
      onmousemove: () => { if (paletteIndex !== i) { paletteIndex = i; markPalette(); } }, onclick: () => runPalette(i) },
      h('span', { class: 'menu-label' }, it.label, it.sub ? h('small', {}, it.sub) : null),
      it.hint ? h('kbd', {}, it.hint) : null);
    if (it.group === group) return [row];
    group = it.group;
    return [h('div', { class: 'menu-group' }, group), row];
  }));
  paletteList.scrollTop = 0;
  markPalette();
}
function markPalette(scroll) {
  paletteList.querySelectorAll('.menu-item').forEach((el, i) => {
    el.classList.toggle('active', i === paletteIndex);
    el.setAttribute('aria-selected', i === paletteIndex);
    if (scroll && i === paletteIndex) el.scrollIntoView({ block: 'nearest' });
  });
}
function openPalette() {
  const sel = window.getSelection();
  paletteRange = sel.rangeCount && editor.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
  hidePopover();
  if (stageCurrentNote()) { renderTabs(); renderSidebar(); }   // search what was just typed, too
  writePending();
  palette.classList.add('open');
  palette.setAttribute('aria-hidden', 'false');
  paletteInput.value = '';
  renderPalette();
  paletteInput.focus();
}
function closePalette() {
  palette.classList.remove('open');
  palette.setAttribute('aria-hidden', 'true');
  editor.focus();
  if (paletteRange && editor.contains(paletteRange.startContainer)) {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(paletteRange);
  }
}
function runPalette(i) {
  const item = paletteItems[i];
  if (!item) return;
  closePalette();
  item.run();
}
paletteInput.addEventListener('input', renderPalette);
paletteInput.addEventListener('keydown', e => {
  if (e.isComposing) return;
  const n = paletteItems.length;
  if (e.key === 'ArrowDown' && n)    { paletteIndex = (paletteIndex + 1) % n;     markPalette(true); }
  else if (e.key === 'ArrowUp' && n) { paletteIndex = (paletteIndex - 1 + n) % n; markPalette(true); }
  else if (e.key === 'Enter')        runPalette(paletteIndex);
  else if (e.key === 'Escape')       closePalette();
  else if (e.key !== 'Tab')          return;       // Tab: keep the focus in the dialog
  e.preventDefault();
  e.stopPropagation();
});
palette.addEventListener('mousedown', e => { if (e.target === palette) { e.preventDefault(); closePalette(); } });
$('btn-palette').addEventListener('click', openPalette);

async function exportWorkspace() {
  await flushCurrentNote();
  const r = await window.notesAPI.exportWorkspace();
  if (r.canceled) return;
  if (!r.ok) return flashStatus(`Export failed: ${describeError(r)}`, 8000);
  flashStatus(`Exported ${r.notes} notes and ${r.files} files${r.missing ? ` (${r.missing} files were missing)` : ''}`, 6000);
}

// ── Block formats ─────────────────────────────────────────────────────────────

/** Turn the caret's line into a heading / quote, or back into plain text if it already is one. */
function toggleBlock(tag) {
  document.execCommand('formatBlock', false, currentBlock(tag) ? 'div' : tag);
  scheduleSave();
}
function insertDivider() {
  document.execCommand('insertHorizontalRule');
  scheduleSave();
}
function insertCode(lang) {
  const { before, after } = lineParts();
  if ((before + after).trim()) document.execCommand('insertParagraph');
  document.execCommand('insertText', false, '/' + lang);
  tryInsertCodeBlock({ preventDefault() {} });
}

// ── "/" menu ──────────────────────────────────────────────────────────────────
const slash = $('slash-menu');
let slashItems = [], slashIndex = 0, slashLength = 0;          // length of the typed "/abc"

const SLASH = [
  { label: 'Heading 1',     icon: 'H1', words: 'title h1',           run: () => toggleBlock('h1') },
  { label: 'Heading 2',     icon: 'H2', words: 'subtitle h2',        run: () => toggleBlock('h2') },
  { label: 'Heading 3',     icon: 'H3', words: 'h3',                 run: () => toggleBlock('h3') },
  { label: 'Checklist',     icon: '☐',  words: 'todo task checkbox', run: () => toggleListMarker('check') },
  { label: 'Bullet list',   icon: '•',  words: 'unordered',          run: () => toggleListMarker('bullet') },
  { label: 'Numbered list', icon: '1.', words: 'ordered',            run: () => toggleListMarker('number') },
  { label: 'Quote',         icon: '❝',  words: 'blockquote',         run: () => toggleBlock('blockquote') },
  { label: 'Divider',       icon: '—',  words: 'line rule hr',       run: insertDivider },
  { label: 'Code block',    icon: '‹›', words: 'snippet',            run: () => insertCode('text') },
  { label: 'Image',         icon: '▣',  words: 'picture photo',      run: () => pickFiles('image/*') },
  { label: 'Audio',         icon: '♪',  words: 'voice memo sound',   run: () => pickFiles('audio/*') },
  { label: 'File',          icon: '⎘',  words: 'pdf attachment',     run: () => pickFiles('') },
];
const slashCode = lang => ({ label: `${lang[0].toUpperCase()}${lang.slice(1)} code`, icon: '‹›', run: () => insertCode(lang) });

function updateSlash() {
  closeSlash();
  const sel = window.getSelection();
  const node = sel.focusNode;
  if (!sel.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE || !editor.contains(node) ||
      node.parentElement.closest('.code-block, .media')) return;
  const m = node.nodeValue.slice(0, sel.focusOffset).match(/(?:^|\s)\/([a-z0-9+]*)$/i);
  if (!m) return;
  const inline = node.previousSibling && node.previousSibling.nodeType === Node.ELEMENT_NODE &&
                 !/^(BR|DIV|H[1-6]|HR|BLOCKQUOTE|FIGURE)$/.test(node.previousSibling.nodeName);
  if (m[0].startsWith('/') && inline) return;                  // "and<b>x</b>/y" is not a command

  const q = m[1].toLowerCase();
  slashItems = SLASH.filter(it => !q || it.label.toLowerCase().split(' ').some(w => w.startsWith(q)) ||
                                  it.words.split(' ').some(w => w.startsWith(q)));
  if (q) {
    // "/python", "/js" … keep working; a complete name comes first
    const exact = LANG_ALIASES[q];
    const langs = [...new Set(Object.keys(LANG_ALIASES).filter(a => a.startsWith(q)).map(a => LANG_ALIASES[a]))]
      .filter(l => l !== exact && l !== 'text');
    slashItems = [...(exact && exact !== 'text' ? [slashCode(exact)] : []), ...slashItems, ...langs.map(slashCode)].slice(0, 12);
  }
  if (!slashItems.length) return;
  slashLength = q.length + 1;
  slashIndex = 0;
  slash.replaceChildren(...slashItems.map((it, i) => h('button', {
    class: 'menu-item' + (i ? '' : ' active'), role: 'option', tabindex: -1,
    onmousedown: e => e.preventDefault(),
    onmousemove: () => markSlash(i),
    onclick: () => runSlash(i),
  }, h('span', { class: 'menu-icon' }, it.icon), it.label)));
  slash.classList.add('open');
  const r = sel.getRangeAt(0).getBoundingClientRect();
  const below = r.bottom + 6 + slash.offsetHeight < innerHeight;
  slash.style.left = Math.min(r.left, innerWidth - slash.offsetWidth - 8) + 'px';
  slash.style.top  = Math.max(8, below ? r.bottom + 6 : r.top - 6 - slash.offsetHeight) + 'px';
}
const closeSlash = () => slash.classList.remove('open');
function markSlash(i) {
  slashIndex = i;
  [...slash.children].forEach((el, j) => el.classList.toggle('active', j === i));
  slash.children[i].scrollIntoView({ block: 'nearest' });
}
function runSlash(i) {
  const item = slashItems[i];
  moveCaret(-slashLength, true);
  document.execCommand('delete');
  item.run();
  closeSlash();
}
editor.addEventListener('input', e => { if (!inCode(e) && !e.isComposing) updateSlash(); });
editor.addEventListener('blur', closeSlash);
editor.addEventListener('mousedown', closeSlash);
editor.addEventListener('keydown', e => {
  if (!slash.classList.contains('open') || e.isComposing || e.keyCode === 229) return;
  const n = slashItems.length;
  if (e.key === 'ArrowDown')                        markSlash((slashIndex + 1) % n);
  else if (e.key === 'ArrowUp')                     markSlash((slashIndex - 1 + n) % n);
  else if (e.key === 'Enter' || e.key === 'Tab')    runSlash(slashIndex);
  else if (e.key === 'Escape')                      closeSlash();
  else { if (/^(Arrow|Home|End|Page)/.test(e.key)) closeSlash(); return; }
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

// ── Selection popover ─────────────────────────────────────────────────────────
const popover = $('format-popover');
let mouseDown = false;

const hidePopover = () => { popover.classList.remove('open'); closeColorPopover(); };

function updatePopover() {
  const sel = window.getSelection();
  if (popover.contains(document.activeElement)) return;        // choosing a custom color
  if (mouseDown || sel.isCollapsed || !sel.rangeCount || !editor.contains(sel.anchorNode) || !sel.toString().trim() ||
      document.activeElement !== editor || searchOpen || $('context-menu').classList.contains('open')) return hidePopover();
  const r = sel.getRangeAt(0).getBoundingClientRect();
  popover.classList.add('open');
  popover.querySelectorAll('.fmt-btn').forEach(b => b.classList.toggle('on', document.queryCommandState(b.dataset.cmd)));
  popover.querySelectorAll('[data-block]').forEach(b => b.classList.toggle('on', !!currentBlock(b.dataset.block)));
  $('btn-code').classList.toggle('on', !!(inlineCodeAt(sel.anchorNode) || inlineCodeAt(sel.focusNode)));
  const area = canvas.getBoundingClientRect(), w = popover.offsetWidth, ht = popover.offsetHeight;
  const top  = r.top - ht - 8 > area.top + 44 ? r.top - ht - 8 : Math.min(r.bottom + 8, area.bottom - ht - 8);
  popover.style.left = Math.max(area.left + 8, Math.min(r.left + r.width / 2 - w / 2, area.right - w - 8)) + 'px';
  popover.style.top  = Math.max(area.top + 44, top) + 'px';
}
document.addEventListener('mousedown', e => { if (!popover.contains(e.target)) { mouseDown = true; hidePopover(); } });
document.addEventListener('mouseup', () => { mouseDown = false; setTimeout(updatePopover); });
document.addEventListener('selectionchange', () => { if (!mouseDown) updatePopover(); });
editor.addEventListener('scroll', hidePopover);
$('btn-code').addEventListener('mousedown', e => e.preventDefault());
$('btn-code').addEventListener('click', () => { toggleInlineCode(); updatePopover(); });
popover.querySelectorAll('[data-block]').forEach(btn => {
  btn.addEventListener('mousedown', e => e.preventDefault());  // keep the selection
  btn.addEventListener('click', () => { editor.focus(); toggleBlock(btn.dataset.block); updatePopover(); });
});
popover.querySelectorAll('.fmt-btn').forEach(btn => btn.addEventListener('click', updatePopover));

// ── Markdown while typing ─────────────────────────────────────────────────────
// "# " "## " "### " "> " at the start of a line, --- + Enter, **bold**, *italic*, ~~strike~~, `code`.
// (List markers are handled in renderer.js.)
const INLINE = [
  { key: '`', cmd: 'code',          re: /(?<!`)`(?=\S)([^`]*[^`\s])$/,         mark: 1 },
  { key: '*', cmd: 'bold',          re: /\*\*(?=\S)([^*]*[^*\s])\*$/,          mark: 2 },
  { key: '*', cmd: 'italic',        re: /(?<!\*)\*(?=[^\s*])([^*]*[^*\s])$/,   mark: 1 },
  { key: '~', cmd: 'strikeThrough', re: /~~(?=\S)([^~]*[^~\s])~$/,             mark: 2 },
];

editor.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || inCode(e) ||
      e.ctrlKey || e.metaKey || e.altKey || !inEditorCaret() || !caretSel().isCollapsed) return;
  if (![' ', 'Enter', 'Backspace', '*', '~', '`'].includes(e.key)) return;
  const { before, after } = lineParts();

  if (e.key === ' ') {
    const m = before.match(/^(#{1,3}|>)$/);
    if (!m) return;
    e.preventDefault();
    asOneEdit(() => {
      replaceInLine(0, before.length, '');
      document.execCommand('formatBlock', false, m[1] === '>' ? 'blockquote' : 'h' + m[1].length);
    });
    scheduleSave();
  } else if (e.key === 'Enter' && !e.shiftKey) {
    if (before === '---' && !after) {
      e.preventDefault();
      asOneEdit(() => { replaceInLine(0, 3, ''); insertDivider(); });
    } else if (!before && !after && currentBlock('blockquote, h1, h2, h3')) {
      e.preventDefault();                          // Enter on an empty quote line leaves the quote
      document.execCommand('formatBlock', false, 'div');
      scheduleSave();
    }
  } else if (e.key === 'Backspace') {
    if (before || !currentBlock('blockquote, h1, h2, h3')) return;
    e.preventDefault();
    document.execCommand('formatBlock', false, 'div');
    scheduleSave();
  } else if (!inlineCodeAt(caretSel().focusNode)) {   // marks are ordinary characters in code
    for (const { key, cmd, re, mark } of INLINE) {
      const m = key === e.key && before.match(re);
      if (!m) continue;
      if (key !== '`' && /(?<!`)`(?=\S)[^`]*$/.test(before)) return;      // inside `code that is being typed
      e.preventDefault();
      asOneEdit(() => {
        // Only the marks are removed, so formatting inside (`code`, *italic*) stays
        if (mark > 1) { moveCaret(1 - mark, true); document.execCommand('delete'); }
        moveCaret(-m[1].length);
        moveCaret(-mark, true);
        document.execCommand('delete');
        moveCaret(m[1].length, true);
        if (cmd === 'code') wrapInlineCode();
        else document.execCommand(cmd);
        caretSel().collapseToEnd();
      }, before.length);
      scheduleSave();
      return;
    }
  }
});

// ── Word count ────────────────────────────────────────────────────────────────
function renderCount() {
  const text  = lastText.replace(MEDIA_ANY, ' ').replace(/!\[img\]\([^)]*\)/g, ' ');
  const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).length;
  $('word-count').textContent = `${words.toLocaleString('en')} ${words === 1 ? 'word' : 'words'}`;
  if (!statusTimer) renderStatus();
}

// ── Shortcuts that work anywhere in the window ────────────────────────────────
window.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const run = { k: () => palette.classList.contains('open') ? closePalette() : openPalette(),
                '\\': toggleSidebar,
                '=': () => setTextSize(textSize() + 1), '+': () => setTextSize(textSize() + 1),
                '-': () => setTextSize(textSize() - 1), '0': () => setTextSize(16) }[e.key.toLowerCase()];
  if (!run) return;
  e.preventDefault();
  run();
});

// ── Start ─────────────────────────────────────────────────────────────────────
applyTheme();
setTextSize(textSize());
setTypeface(typeface());
setSidebar(!narrow.matches && setting('sidebar', 'open') === 'open');
init();
