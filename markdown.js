// ─────────────────────────────────────────────────────────────────────────────
//  markdown.js  –  Smart paste
//  Recognises pasted Markdown and turns it into headings, lists, quotes and code
//  blocks. Everyday Markdown is first rewritten in the note format, then goes
//  through the same textToHtml() that opens saved notes.
// ─────────────────────────────────────────────────────────────────────────────

const MD_FENCE  = /^( *)(`{3,}|~{3,})\s*([^`]*)$/;
const MD_ITEM   = /^( *)([-*+•]|\d{1,9}[.)])( +)(?=\S)/;
const MD_RULE   = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const MD_TABLE  = /^ *\|?(?: *:?-+:? *\|)+(?: *:?-+:? *)?$/;
const CODE_LINE = /[;{}]\s*$|=>|^\s*(?:import |from \S+ import |def |class |function |const |let |var |return\b|if \(|#include|#!|\$ |@@ |diff )|^\s*(?:- )?[a-z_][\w-]*:(?:\s|$)|^\s*[\w.[\]]+ = /;

const expandTabs = line => line.replace(/^[ \t]+/, ws => ws.replace(/\t/g, '    '));

/** Is this text Markdown source, rather than prose or program code? Unclear cases are not. */
function looksLikeMarkdown(text) {
  let fenced = false, fence = '';
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(expandTabs).filter(line => {
    const m = line.match(MD_FENCE);
    if (fence) {
      if (m && m[2].startsWith(fence) && !m[3]) fence = '';
      return false;
    }
    if (m) { fenced = true; fence = m[2]; return false; }
    return true;
  });
  if (fenced) return true;

  const filled = lines.filter(l => l.trim());
  if (filled.filter(l => CODE_LINE.test(l)).length > filled.length * 0.3) return false;

  let score = 0, comment = 0, span = 0;            // 2 points: it is Markdown
  lines.forEach((line, i) => {
    const next = lines[i + 1] || '';
    if (/^ {0,3}#{2,6} \S/.test(line)) score += 2;
    else if (/^# \S/.test(line)) {                 // or a comment in a script
      if (!next.trim() || (i === 0 && /^[A-Z]/.test(next))) score += 2;
      else comment = 1;
    } else if (/^ *[-*+] \[[ xX]\] /.test(line)) score += 2;
    else if (MD_ITEM.test(line) && !line.trim().startsWith('•')) score++;
    else if (/^ {0,3}> ?\S/.test(line) || MD_RULE.test(line)) score++;
    else if (line.includes('|') && MD_TABLE.test(next)) score += 2;
    if (/(?<![\w*])\*\*(?=\S)[^*\n]+(?<=\S)\*\*(?![\w*])|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/.test(line)) score += 2;
    if (/(?<![^\s(])`[^`\n]+`(?=[\s).,:;!?]|$)/.test(line) && !line.includes('${') && !CODE_LINE.test(line)) score += 2;
    if (/(?<![\w*])\*(?=\S)[^*\n]+(?<=\S)\*(?![\w*])/.test(line)) span = 1;
  });
  return score + comment + span >= 2;
}

/** Does the clipboard hold Markdown source? The formatted version next to it, if any, helps to tell. */
function isMarkdownPaste(text, html, vscode) {
  if (!text) return false;
  try {
    const { mode } = JSON.parse(vscode);           // copied in VS Code: it knows the language
    if (mode === 'markdown') return true;
    if (mode && mode !== 'plaintext') return false;
  } catch { /* not from VS Code */ }
  if (!looksLikeMarkdown(text)) return false;
  if (!html) return true;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  if (!doc.querySelector('h1,h2,h3,h4,h5,h6,li,strong,em,table,blockquote')) return true;   // only colored source
  // Formatted content: the plain text is its source only if it spells the same formatting out
  return (!!doc.querySelector('h1,h2,h3,h4,h5,h6') && /^#{1,6} \S/m.test(text)) ||
         (!!doc.querySelector('pre') && /^ *(```|~~~)/m.test(text)) ||
         (!!doc.querySelector('strong') && /\*\*\S/.test(text));
}

/** Emphasis, links and escapes of one line → note format. Everything else stays literal. */
function mdInline(text) {
  const [BOLD, ITALIC, STRIKE, UNDER, KEEP, CODE] = ['\uE011', '\uE012', '\uE013', '\uE014', '\uE015', '\uE016'];
  const kept = [];
  const keep = s => `${KEEP}${kept.push(s) - 1}${KEEP}`;
  text = text
    .replace(/(?<![`\\])(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (_, ticks, code) => keep(CODE + code.replace(/^ (.*\S.*) $/, '$1') + CODE))
    .replace(/\\([*_`~#[\]()!|{}<>+.-])/g, (m, c, at) => keep(at === 0 && /[#>+-]/.test(c) ? m : c))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, m => keep(m))
    .replace(/\[([^\]]+)\]\(<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\)/g, (_, label, url) =>
      label === url ? keep(url) : `${label} (${keep(url)})`)
    .replace(/<(https?:\/\/[^>\s]+)>/g, (_, url) => keep(url))
    .replace(/https?:\/\/[^\s\uE015<>*)]+/g, m => keep(m))
    .replace(/<u>(.+?)<\/u>/gi, `${UNDER}$1${UNDER}`)
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*(?!\*)/g, `${BOLD}$1${BOLD}`)
    .replace(/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, `${BOLD}$1${BOLD}`)
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, `${STRIKE}$1${STRIKE}`)
    .replace(/\*(?=[^\s*])([^*]*?)(?<=\S)\*/g, `${ITALIC}$1${ITALIC}`)
    .replace(/(?<!\w)_(?=[^\s_])([^_]*?|[^_].*?[^_])(?<=\S)_(?!\w)/g, `${ITALIC}$1${ITALIC}`);
  for (let prev; prev !== text; ) {                // kept text can hold kept text
    prev = text;
    text = text.replace(/\uE015(\d+)\uE015/g, (_, i) => kept[i]);
  }
  for (const [token, literal] of Object.entries(LITERALS)) text = text.replaceAll(token, literal);
  return text.replaceAll(BOLD, '**').replaceAll(ITALIC, '*').replaceAll(STRIKE, '~~').replaceAll(UNDER, '__').replaceAll(CODE, '`');
}

/** Table rows with their columns lined up. */
function alignTable(rows) {
  const cells = rows.map(r => r.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|')));
  const width = [];
  cells.forEach((row, r) => { if (r !== 1) row.forEach((c, i) => { width[i] = Math.max(width[i] || 3, c.length); }); });
  return cells.map((row, r) =>
    width.map((w, i) => r === 1 ? '-'.repeat(w) : (row[i] || '').padEnd(w)).join(' | ').trimEnd()).join('\n');
}

/** Everyday Markdown → note format (what editorToText writes). */
function markdownToNote(md) {
  const lines = md.replace(/^\uFEFF/, '').replace(/[\uE000-\uE01F\x00\x01]/g, '').replace(/\r\n?/g, '\n')
    .split('\n').map(expandTabs);
  const out  = [];                                 // { text, kind }
  const list = [];                                 // open list levels: { indent, content, number }
  const add  = (text, kind) => out.push({ text, kind });
  const addCode = (lang, code) => {
    const ticks = '`'.repeat(Math.max(2, ...(code.match(/`+/g) || []).map(r => r.length)) + 1);
    add(`${ticks}${lang}\n${code}\n${ticks}`, 'block');
  };

  let i = 0;
  if (lines[0] === '---') {                        // front matter
    const end = lines.indexOf('---', 1);
    if (end > 1 && lines.slice(1, end).every(l => /^[\w-]+:|^\s|^- |^#|^$/.test(l)) && /^[\w-]+:/.test(lines[1])) {
      addCode('yaml', lines.slice(1, end).join('\n'));
      i = end + 1;
    }
  }

  for (; i < lines.length; i++) {
    const line   = lines[i].trimEnd();
    const indent = line.match(/^ */)[0].length;
    let m;

    if (!line) { add('', 'blank'); continue; }

    if ((m = line.match(MD_FENCE))) {
      const code = [];
      while (++i < lines.length) {
        const end = lines[i].trimEnd().match(MD_FENCE);
        if (end && end[2].startsWith(m[2]) && !end[3]) break;
        code.push(lines[i].replace(new RegExp(`^ {0,${m[1].length}}`), ''));
      }
      const lang = m[3].replace(/^\{?\.?/, '').match(/^[^\s{},:]*/)[0].toLowerCase();
      addCode(LANG_ALIASES[lang] || (/^\w+$/.test(lang) ? lang : ''), code.join('\n'));
      continue;
    }

    if (MD_RULE.test(line)) { list.length = 0; add('---', 'block'); continue; }

    if ((m = line.match(/^ {0,3}(#{1,6}) +(.*?)(?: +#+)?$/))) {
      list.length = 0;
      add('#'.repeat(Math.min(3, m[1].length)) + ' ' + mdInline(m[2]), 'block');
      continue;
    }

    if (line.includes('|') && MD_TABLE.test(lines[i + 1] || '')) {
      const rows = [line];
      while (lines[i + 1]?.includes('|')) rows.push(lines[++i]);
      addCode('text', alignTable(rows));
      continue;
    }

    if ((m = line.match(/^ {0,3}((?:> ?)+)(.*)$/))) {
      const item = m[2].match(/^( *)([-*+]) +(\[[ xX]\] )?(.*)$/);
      add('> ' + (item ? `${item[1]}- ${(item[3] || '').toLowerCase()}${mdInline(item[4])}` : mdInline(m[2])), 'quote');
      continue;
    }

    if ((m = line.match(MD_ITEM))) {
      let last = null;                             // the previous item of the same list
      while (list.length && indent < list.at(-1).indent + 2) last = list.pop();
      if (last && last.indent > indent + 1) last = null;
      const number  = /\d/.test(m[2]) ? (last?.number ? last.number + 1 : parseInt(m[2], 10)) : 0;
      const content = line.slice(m[0].length);
      const task    = !number && content.match(/^\[([ xX])\] +(.*)$/);
      add(INDENT.repeat(list.length) + (number ? `${number}. ` : '- ') +
        (task ? `[${task[1].toLowerCase()}] ${mdInline(task[2])}` : mdInline(content)), 'item');
      list.push({ indent, content: m[0].length, number });
      continue;
    }

    if (indent >= 2 && list.length) {              // more text of a list item
      while (list.length > 1 && indent < list.at(-1).indent + 2) list.pop();
      add(INDENT.repeat(list.length) + mdInline(line.trim()), 'item');
      continue;
    }

    const before = out.at(-1);
    if (indent >= 4 && (!before || before.kind !== 'text')) {          // indented code
      const code = [line.slice(4)];
      while (i + 1 < lines.length && /^( {4}|\s*$)/.test(lines[i + 1])) code.push(lines[++i].slice(4));
      addCode('text', code.join('\n').trimEnd());
      add('', 'blank');
      continue;
    }

    list.length = 0;
    const under = (lines[i + 1] || '').match(/^ {0,3}(=+|-{2,}) *$/);  // underlined heading
    if (under && before?.kind !== 'text') {
      add((under[1][0] === '=' ? '# ' : '## ') + mdInline(line.trim()), 'block');
      i++;
    } else add(mdInline(line.trim()), 'text');
  }

  // Blank lines only separate blocks in Markdown. Headings, code and dividers have their own spacing.
  const rows = [];
  for (const [n, row] of out.entries()) {
    if (row.kind === 'blank') {
      const prev = rows.at(-1);
      const next = out.slice(n).find(r => r.kind !== 'blank');
      if (!prev || !next || prev.kind === 'blank' || prev.kind === 'block' || next.kind === 'block' ||
          (prev.kind === 'item' && next.kind === 'item')) continue;
    }
    rows.push(row);
  }
  return rows.map(r => r.text).join('\n');
}

/** Paste Markdown at the caret (or over the selection) as formatted content. One Ctrl+Z undoes it. */
function pasteMarkdown(md) {
  const box = document.createElement('div');
  box.innerHTML = textToHtml(markdownToNote(md));
  const added = [...box.childNodes];
  if (!added.length) return;

  const plain = el => el?.nodeName === 'DIV' && !el.classList.contains('code-block') && !LIST_RE.test(el.textContent);
  if (added.length === 1 && plain(added[0])) {     // part of a line: the browser can do it
    document.execCommand('insertHTML', false, added[0].innerHTML);
    scheduleSave();
    return;
  }

  const sel = window.getSelection();
  if (!sel.rangeCount || !editor.contains(sel.anchorNode)) {
    editor.focus();
    placeCaret(editor, editor.childNodes.length);
  }
  const range = sel.getRangeAt(0);

  // The lines the selection touches are replaced as a whole; what is left of them goes around the paste.
  const nodes  = [...editor.childNodes];
  const inline = n => n && (n.nodeType === Node.TEXT_NODE || !/^(DIV|P|H[1-6]|BLOCKQUOTE|HR|FIGURE|UL|OL)$/.test(n.nodeName));
  const fixed  = n => n && n.nodeType === Node.ELEMENT_NODE && n.matches('.code-block, .media, hr');
  const lineOf = node => { while (node.parentNode !== editor) node = node.parentNode; return nodes.indexOf(node); };
  let from = range.startContainer === editor ? range.startOffset : lineOf(range.startContainer);
  let to   = range.endContainer   === editor ? range.endOffset   : lineOf(range.endContainer) + 1;
  if (range.startContainer !== editor && fixed(nodes[from])) from++;
  to = Math.max(from, to);
  while (from > 0 && inline(nodes[from - 1]) && (range.startContainer === editor || inline(nodes[from]))) from--;
  while (to < nodes.length && to > from && inline(nodes[to]) && inline(nodes[to - 1])) to++;

  /** Copy of the replaced lines before / after the selection, or null if nothing is there. */
  const rest = (node, start) => {
    if (!node || fixed(node)) return null;
    const part = document.createRange();
    const loose = inline(node);
    if (start) {
      if (loose) part.setStartBefore(node); else part.setStart(node, 0);
      if (part.comparePoint(range.startContainer, range.startOffset) < 0) return null;
      part.setEnd(range.startContainer, range.startOffset);
      if (!loose && !node.contains(range.startContainer)) return null;
    } else {
      if (!loose && !node.contains(range.endContainer)) return null;
      if (loose) part.setEndAfter(node); else part.setEnd(node, node.childNodes.length);
      if (part.comparePoint(range.endContainer, range.endOffset) > 0) return null;
      part.setStart(range.endContainer, range.endOffset);
    }
    const el = loose ? document.createElement('div') : node.cloneNode(false);
    el.append(part.cloneContents());
    return el.textContent || el.querySelector('img') ? el : null;
  };
  let head = to > from ? rest(nodes[from], true) : null;
  const tail = to > from ? rest(nodes[to - 1], false) : null;

  if (head && !plain(added[0]) && /^[ \u00a0]*([•☐☑] ?|\d+\. ?)?$/.test(head.textContent)) head = null;   // only a list marker
  if (head && plain(added[0])) { head.append(...added.shift().childNodes); added.unshift(head); }
  else if (head) added.unshift(head);

  let last = added.at(-1), caret;
  if (tail && plain(last)) {
    const at = last.childNodes.length;
    last.append(...tail.childNodes);
    caret = [last, at];
  } else if (tail) {
    added.push(tail);
    caret = [tail, 0];
  } else if (fixed(last)) {
    let next = nodes[to];
    if (!next || fixed(next)) {
      next = document.createElement('div');
      next.append(document.createElement('br'));
      added.push(next);
    }
    caret = [next, 0];
  } else caret = [last, last.childNodes.length];

  const before  = editorHtml();
  const removed = nodes.slice(from, to);
  removed.forEach(n => n.remove());
  const ref = editor.childNodes[from] || null;
  added.forEach(n => editor.insertBefore(n, ref));
  initCodeBlocks();
  recordBlock({ parent: editor, index: from, removed, added, file: currentFilename, before, after: editorHtml() });

  editor.focus();
  placeCaret(...caret);
  const shown = caret[0].nodeType === Node.ELEMENT_NODE ? caret[0] : caret[0].parentElement;
  shown.scrollIntoView({ block: 'nearest' });
  scheduleSave();
}

/** Undo / redo a Markdown paste: swap the pasted lines and the lines they replaced. */
function swapPaste(entry, redo) {
  const [oldKey, newKey] = redo ? ['removed', 'added'] : ['added', 'removed'];
  const old = [...editor.childNodes].slice(entry.index, entry.index + entry[oldKey].length);
  old.forEach(n => n.remove());
  const ref = editor.childNodes[entry.index] || null;
  entry[newKey].forEach(n => editor.insertBefore(n, ref));
  entry[oldKey] = old;
  initCodeBlocks();
  editor.focus();
  const last = entry[newKey].at(-1);
  const box  = last && last.nodeType === Node.ELEMENT_NODE && last.isContentEditable && last.nodeName !== 'HR';
  if (box) placeCaret(last, last.lastChild?.nodeName === 'BR' ? last.childNodes.length - 1 : last.childNodes.length);
  else placeCaret(editor, Math.min(entry.index + entry[newKey].length, editor.childNodes.length));
  scheduleSave();
}
