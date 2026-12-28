// ─────────────────────────────────────────────────────────────────────────────
//  media.js  –  Images, audio and attachments
//
//  The files live in the notes folder under assets/<hash>.<ext>. In a note's text each
//  one is a link on its own line:
//      ![caption|320](assets/<id>)      image, optional width in pixels
//      [memo.mp3](assets/<id>)          audio, PDF or any other file
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

const LABEL        = '((?:\\\\.|[^\\]\\\\\\n])*)';                 // text in [ ], with \] escapes
const ASSET        = '\\(assets\\/([0-9a-f]{32}\\.[a-z0-9]{1,8})\\)';
const MEDIA_LINE   = new RegExp(`^(!?)\\[${LABEL}\\]${ASSET}$`, 'gm');
const MEDIA_INLINE = new RegExp(`!\\[${LABEL}\\]${ASSET}`, 'g');
const MEDIA_ANY    = new RegExp(`(!?)\\[${LABEL}\\]${ASSET}`, 'g');

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico']);
const AUDIO_EXT = new Set(['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'weba', 'webm']);
const MAX_FILE  = 200 * 1024 * 1024;

const assetUrl      = id => window.notesAPI.assetsBase + id;
const extOf         = name => (name.match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
const escAttr       = s => escHtml(s).replace(/"/g, '&quot;');
const escapeLabel   = s => s.replace(/\s*\n\s*/g, ' ').replace(/[\\[\]]/g, '\\$&');
const unescapeLabel = s => s.replace(/\\(.)/g, '$1');
const assetLink     = (image, label, id) => `${image ? '!' : ''}[${escapeLabel(label)}](assets/${id})`;

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
const formatTime = s => isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '–:––';

const ICONS = {
  play:  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L5.900 2.700a.6.6 0 0 0-.9.500z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.500 3h2.500v10h-2.500zM9 3h2.500v10H9z" fill="currentColor"/></svg>',
  file:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
};

// ── Card HTML ─────────────────────────────────────────────────────────────────

function createMediaHTML(isImage, label, id) {
  const ext  = extOf(id);
  const kind = isImage && IMAGE_EXT.has(ext) ? 'image' : AUDIO_EXT.has(ext) ? 'audio' : 'file';
  const remove = '<button class="media-remove" title="Remove" aria-label="Remove">✕</button>';
  let name = label, body;

  if (kind === 'image') {
    const m = label.match(/^([\s\S]*)\|(\d{2,5})$/);
    const caption = m ? m[1] : label;
    body =
      `<div class="media-frame"${m ? ` style="width:${m[2]}px"` : ''}>` +
        `<img src="${assetUrl(id)}" alt="${escAttr(caption)}" draggable="false">` +
        `<span class="media-resize" title="Drag to resize · double-click for full size"></span>${remove}` +
      `</div>` +
      `<input class="media-caption" placeholder="Add a caption" aria-label="Caption" spellcheck="false" value="${escAttr(caption)}">`;
  } else {
    name = label || id;
    const title = `<span class="media-name">${escHtml(name)}</span>`;
    body = kind === 'audio'
      ? `<button class="audio-play" aria-label="Play">${ICONS.play}</button>` +
        `<div class="audio-main">${title}<input class="audio-seek" type="range" min="0" max="1000" value="0" aria-label="Position"></div>` +
        `<span class="audio-time">0:00</span>` +
        `<button class="audio-speed" title="Playback speed">1x</button>${remove}`
      : `<span class="file-icon">${ICONS.file}</span>` +
        `<div class="file-main">${title}<span class="file-size">${ext.toUpperCase()}</span></div>` +
        (ext === 'pdf' ? '<button class="file-action file-preview">Preview</button>' : '') +
        `<button class="file-action file-save">Download</button>${remove}`;
  }
  return `<figure class="media media-${kind}" contenteditable="false" data-asset="${id}" data-name="${escAttr(name)}">${body}</figure>`;
}

function mediaToText(fig) {
  const id = fig.dataset.asset;
  if (!fig.classList.contains('media-image')) return assetLink(false, fig.dataset.name, id);
  const width = parseInt(fig.querySelector('.media-frame').style.width, 10);
  return assetLink(true, fig.querySelector('.media-caption').value + (width ? `|${width}` : ''), id);
}

// ── Card behaviour ────────────────────────────────────────────────────────────

const wiredMedia = new WeakSet();

function setupMedia(fig) {
  if (wiredMedia.has(fig)) return;
  wiredMedia.add(fig);
  checkAsset(fig);
  fig.querySelector('.media-remove').addEventListener('click', () => { stopAudio(); deleteBlock(fig); });
  if (fig.classList.contains('media-image')) setupImage(fig);
  else if (fig.classList.contains('media-audio')) setupAudio(fig);
  else setupFile(fig);
}

function setupImage(fig) {
  const frame   = fig.querySelector('.media-frame');
  const img     = fig.querySelector('img');
  const handle  = fig.querySelector('.media-resize');
  const caption = fig.querySelector('.media-caption');

  img.addEventListener('click', () => openLightbox(img.src, caption.value));
  img.addEventListener('error', () => markMissing(fig));

  handle.addEventListener('pointerdown', e => {
    if (e.button) return;
    e.preventDefault();
    const startX = e.clientX, startW = frame.offsetWidth;
    // The image is centred, so its right edge moves half as fast as its width grows
    const resize = ev => {
      const w = Math.round(startW + (ev.clientX - startX) * 2);
      frame.style.width = Math.max(80, Math.min(w, fig.clientWidth)) + 'px';
    };
    const move = ev => { if (ev.buttons) resize(ev); };
    const end  = ev => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (ev.type === 'pointerup' && ev.clientX !== startX) resize(ev);
      if (frame.offsetWidth !== startW) scheduleSave();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
  handle.addEventListener('dblclick', () => { frame.style.width = ''; scheduleSave(); });

  caption.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === 'Escape') && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      focusEditorAfterBlock(fig);
    }
  });
}

let playing = null;           // the one audio element that is playing
function stopAudio() { if (playing) playing.pause(); }

function setupAudio(fig) {
  const audio = new Audio();
  audio.preload = 'metadata';
  audio.src = assetUrl(fig.dataset.asset);
  const btn   = fig.querySelector('.audio-play');
  const seek  = fig.querySelector('.audio-seek');
  const time  = fig.querySelector('.audio-time');
  const speed = fig.querySelector('.audio-speed');
  const SPEEDS = [1, 1.5, 2];

  const update = () => {
    const at = audio.duration ? audio.currentTime / audio.duration : 0;
    seek.value = at * 1000;
    seek.style.setProperty('--at', `${at * 100}%`);
    time.textContent = formatTime(audio.currentTime || !audio.duration ? audio.currentTime : audio.duration);
  };
  audio.addEventListener('loadedmetadata', update);
  audio.addEventListener('timeupdate', update);
  audio.addEventListener('error', () => markMissing(fig));
  audio.addEventListener('play', () => {
    if (playing && playing !== audio) playing.pause();
    playing = audio;
    btn.innerHTML = ICONS.pause;
    btn.setAttribute('aria-label', 'Pause');
  });
  audio.addEventListener('pause', () => {
    if (playing === audio) playing = null;
    btn.innerHTML = ICONS.play;
    btn.setAttribute('aria-label', 'Play');
  });
  btn.addEventListener('click', () => { if (audio.paused) audio.play().catch(() => {}); else audio.pause(); });
  seek.addEventListener('input', e => {
    e.stopPropagation();                           // not an edit of the note
    if (audio.duration) audio.currentTime = seek.value / 1000 * audio.duration;
  });
  speed.addEventListener('click', () => {
    audio.playbackRate = SPEEDS[(SPEEDS.indexOf(audio.playbackRate) + 1) % SPEEDS.length];
    speed.textContent = audio.playbackRate + 'x';
  });
}

function setupFile(fig) {
  const { asset, name } = fig.dataset;
  fig.querySelector('.file-save').addEventListener('click', async () => {
    const r = await window.notesAPI.assetSaveCopy(asset, name);
    if (!r.ok) flashStatus(`Could not save a copy: ${describeError(r)}`, 5000);
    else if (!r.canceled) flashStatus('Copy saved');
  });
  fig.querySelector('.file-preview')?.addEventListener('click', async () => {
    const r = await window.notesAPI.assetPreview(asset, name);
    if (!r.ok) flashStatus(`Could not open: ${describeError(r)}`, 5000);
  });
}

// One request for all the cards that appeared together
let toCheck = [];
function checkAsset(fig) {
  if (toCheck.push(fig) > 1) return;
  queueMicrotask(async () => {
    const figs  = toCheck;
    toCheck = [];
    const sizes = await window.notesAPI.assetStat(figs.map(f => f.dataset.asset));
    for (const f of figs) {
      const size = sizes[f.dataset.asset];
      if (size == null) markMissing(f);
      else if (f.classList.contains('media-file')) {
        f.querySelector('.file-size').textContent = `${extOf(f.dataset.asset).toUpperCase()} · ${formatSize(size)}`;
      }
    }
  });
}

/** Show a placeholder. The link in the note is kept, so the card works again once the file is back. */
function markMissing(fig) {
  if (fig.classList.contains('missing')) return;
  fig.classList.add('missing');
  const note = document.createElement('div');
  note.className = 'media-missing';
  note.textContent = `File missing: ${fig.dataset.name || 'image'}`;
  note.title = `assets/${fig.dataset.asset} is not in the notes folder`;
  fig.prepend(note);
}

function selectMedia(fig) {
  fig.classList.add('selected');
  const clear = () => {
    fig.classList.remove('selected');
    document.removeEventListener('mousedown', clear, true);
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = e => { if (e.key !== 'Backspace' && e.key !== 'Delete') clear(); };
  document.addEventListener('mousedown', clear, true);
  document.addEventListener('keydown', onKey, true);
}

// ── Lightbox ──────────────────────────────────────────────────────────────────
const lightbox = document.getElementById('lightbox');

function openLightbox(src, caption) {
  lightbox.querySelector('img').src = src;
  lightbox.querySelector('p').textContent = caption;
  lightbox.classList.add('open');
  lightbox.focus();
}
function closeLightbox() {
  lightbox.classList.remove('open');
  editor.focus();
}
lightbox.addEventListener('click', closeLightbox);
lightbox.addEventListener('keydown', e => {
  if (['Escape', 'Enter', ' '].includes(e.key)) { e.preventDefault(); e.stopPropagation(); closeLightbox(); }
});

// Images inside a line of text (older notes, pasted web content) zoom as well
editor.addEventListener('click', e => { if (e.target.matches('img.note-image')) openLightbox(e.target.src, e.target.alt); });

// ── Adding files ──────────────────────────────────────────────────────────────

/** Store files as assets, then add a card for each to the note that was open at the start. */
async function addFiles(files) {
  const filename = currentFilename;
  for (const file of files) {
    const name = file.name || 'file';
    if (file.size > MAX_FILE) { flashStatus(`${name} is too large (limit ${formatSize(MAX_FILE)})`, 5000); continue; }
    let result;
    try { result = await window.notesAPI.assetSave(name, new Uint8Array(await file.arrayBuffer())); }
    catch (err) { result = { ok: false, message: err.message }; }        // e.g. a dropped folder
    if (!result.ok) { flashStatus(`Could not add ${name}: ${describeError(result)}`, 6000); continue; }

    const isImage = IMAGE_EXT.has(extOf(result.id));
    if (filename === currentFilename) {
      const tmp = document.createElement('div');
      tmp.innerHTML = createMediaHTML(isImage, isImage ? '' : name, result.id);
      const fig = tmp.firstElementChild;
      insertBlock(fig);
      setupMedia(fig);
    } else {
      appendToNote(filename, assetLink(isImage, isImage ? '' : name, result.id));
    }
  }
}

/** Another note was opened while the file was being stored: add it to the end of its own note. */
function appendToNote(filename, line) {
  let note = allNotes.find(n => n.filename === filename);
  if (note && note.deleted) return;
  if (!note) {
    note = { filename, content: '', rev: null };
    allNotes.unshift(note);
    adoptNewNote(filename);
  }
  note.content += (note.content ? '\n' : '') + line;
  note.mtime = Date.now();
  note.dirty = true;
  renderTabs();
  renderSidebar();
  writePending();
}

/** Clicking the gap between two blocks (cards, code) opens an empty line there. */
editor.addEventListener('mousedown', e => {
  if (e.target !== editor || e.button) return;
  const isBlock = n => n && n.nodeType === Node.ELEMENT_NODE && n.matches('.media, .code-block');
  const above = [...editor.children].findLast(c => isBlock(c) && c.getBoundingClientRect().bottom <= e.clientY);
  if (!above || !isBlock(above.nextSibling) || above.nextSibling.getBoundingClientRect().top < e.clientY) return;
  e.preventDefault();
  const line = document.createElement('div');
  line.appendChild(document.createElement('br'));
  above.after(line);
  editor.focus();
  placeCaret(line, 0);
});

/** /image, /audio, /file: choose files, then insert them where the caret was. */
function pickFiles(accept) {
  const range = window.getSelection().rangeCount ? window.getSelection().getRangeAt(0).cloneRange() : null;
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = accept;
  input.addEventListener('change', () => {
    editor.focus();
    if (range && editor.contains(range.startContainer)) placeCaret(range.startContainer, range.startOffset);
    addFiles([...input.files]);
  });
  input.click();
}

/** Images that older versions embedded in the text move to assets/ the next time the note is edited. */
async function convertEmbeddedImages() {
  for (const img of editor.querySelectorAll('img[src^="data:image/"]')) {
    const m = img.getAttribute('src').match(/^data:image\/([\w.+-]+);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) continue;
    try {
      const ext = { jpeg: 'jpg', 'svg+xml': 'svg', 'x-icon': 'ico' }[m[1]] || m[1];
      const result = await window.notesAPI.assetSave(`image.${ext}`, Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)));
      if (!result.ok) return;                      // the embedded copy stays in the note
      img.dataset.asset = result.id;
      img.alt = '';
      img.src = assetUrl(result.id);
    } catch { /* damaged data: leave it alone */ }
  }
}

// ── Drag and drop ─────────────────────────────────────────────────────────────
let dragInside = false;                            // dragging an image of this note also reports "Files"
window.addEventListener('dragstart', () => { dragInside = true; });
window.addEventListener('dragend',   () => { dragInside = false; });
const hasFiles = e => !dragInside && [...(e.dataTransfer?.types || [])].includes('Files');
const canvas   = document.getElementById('canvas');

window.addEventListener('dragover', e => {
  if (!hasFiles(e)) return;                        // moving text inside the note works as usual
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  canvas.classList.add('dropping');
});
window.addEventListener('dragleave', e => { if (!e.relatedTarget) canvas.classList.remove('dropping'); });
window.addEventListener('drop', e => {
  canvas.classList.remove('dropping');
  if (!hasFiles(e)) return;
  e.preventDefault();
  const at = document.caretRangeFromPoint(e.clientX, e.clientY);
  editor.focus();
  if (editor.lastChild && e.clientY > getNodeRect(editor.lastChild).bottom) {
    placeCaret(editor, editor.childNodes.length);              // below the text: at the end
  } else if (at && editor.contains(at.startContainer) && !inCode({ target: at.startContainer.parentElement })) {
    placeCaret(at.startContainer, at.startOffset);
  }
  addFiles([...e.dataTransfer.files]);
});
