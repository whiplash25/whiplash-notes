# Otter

A minimalist, always-on-top note-taking app for Windows 11. Built for video note-taking — it floats above every other window so you never lose your place.

---

## Download

Grab the latest `.exe` from the [Releases](../../releases) page. No installation needed — just double-click and it opens.

> If Windows shows a SmartScreen warning, click **More info → Run anyway**. This is normal for unsigned indie apps.

---

## Features

- **Always on Top** — floats above every other window, including video players. It starts **off** each time the app launches; turn it on when you need it. Click the pin at the top right (highlighted while floating), or press `Ctrl+Alt+T` from anywhere (even when another app is focused), to toggle it on/off.
- **Light and dark** — warm, low-glare themes that follow Windows, or the one you pick.
- **Command palette** — `Ctrl+K` searches every note and runs commands.
- **`/` menu** — type `/` for headings, checklists, quotes, dividers, code blocks (`/python`, `/js` …), images, audio and files.
- **Live Markdown** — `# `, `> `, `---`, `**bold**`, `*italic*` and `~~strike~~` and `` `code` `` are formatted as you type.
- **Smart paste** — paste Markdown (from a file, ChatGPT, GitHub …) and it becomes headings, lists, checklists, quotes and code blocks. `Ctrl+Z` undoes it; `Ctrl+Shift+V` pastes the plain text.
- **Rich text formatting** — select text for the formatting popover, or press `Ctrl+B / I / U`, or `Ctrl+E` for inline code.
- **Images, audio and files** — paste, drag in, or use `/image`, `/audio`, `/file`. Images resize, take a caption and zoom; audio plays at 1x, 1.5x or 2x; PDFs open in a preview window.
- **Lists & indentation** — type `- ` for a bullet list, `1. ` for a numbered list, or `[] ` for a checklist (click a box to tick it). `Enter` continues the list, `Enter` on an empty item ends it, `Tab` / `Shift+Tab` indent / outdent by 8 spaces, `Shift+Enter` starts a new line one indent deeper. Shortcuts: `Ctrl+Shift+8` bullets, `Ctrl+Shift+7` numbered, `Ctrl+Shift+9` checklist (also in the right-click menu). Saved as plain Markdown (`- item`, `- [ ] task`).
- **Three typefaces** — Serif, Sans or Mono for your notes: the `Aa` button in the sidebar, or `Ctrl+K`.
- **Adjustable text size** — `Ctrl` with `+`, `-` or `0`.
- **Sidebar** — pinned notes, notebooks, `#tags` and your notes in one panel. `Ctrl+\` hides it; right-click a note to pin, move or delete it.
- **Auto-save** — every keystroke is saved automatically after a short pause. No manual saving ever.
- **Plain `.txt` files** — notes are saved to `Documents\WhiplashNotes\` as readable text files you can open in Notepad, VS Code, or any editor.
- **Safe delete** — deleted notes go to the Recycle Bin, where you can restore them.
- **100% offline** — zero cloud, zero analytics, zero external connections.

---

## Running from Source

Requires [Node.js](https://nodejs.org) (LTS).

```bash
git clone https://github.com/SwopnilSunder/whiplash-notes.git
cd whiplash-notes
npm install
npm start
```

To build the portable `.exe` yourself:

```bash
npm run dist
```

The output will be in the `dist/` folder.

---

## Where are my notes saved?

```
C:\Users\<you>\Documents\WhiplashNotes\
```

Each note is a plain `.txt` file named by date and time (e.g. `note_20260506_143022.txt`). You can open, edit, back up, or sync them with anything you like.

- `assets\` holds images, audio and other files. Notes link to them, e.g. `![caption](assets/<id>.png)`.
- `.otter.json` holds notebooks and pinned notes.

**Backup:** `Ctrl+K` → *Export workspace* writes notes, notebooks and all linked files to a folder. To restore, copy its contents back into `WhiplashNotes`.

---

## Tech Stack

- [Electron](https://www.electronjs.org/) — cross-platform desktop shell
- Vanilla JavaScript, HTML, CSS — no frameworks
- Node.js `fs` module — local file storage

---

## License

MIT — do whatever you want with it.
