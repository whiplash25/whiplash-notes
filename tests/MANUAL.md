# Manual OS-level checks

Notes live in `Documents\WhiplashNotes\*.txt`, window position in `%APPDATA%\Otter\window-state.json`
(`%APPDATA%\otter` when started with `npm start`).

**Before you start:** quit Otter and copy `Documents\WhiplashNotes` somewhere safe. These steps use your
real notes folder. `BUG-n` = fixed bug; the automated tests with the same id cover it with simulated errors.

| # | Scenario | Steps | Pass if |
|---|---|---|---|
| 1 | Force-quit after saving | Type a line, wait 1 s, Task Manager → Otter → End task, reopen | The line is there |
| 2 | Alt+F4 while typing | Type a word and press Alt+F4 within half a second, reopen | The word is there (BUG-01) |
| 3 | Sign-out / restart | Type a line, immediately Start → Restart, reopen | The line is there (BUG-01) |
| 4 | Power loss during a save | In a virtual machine only: hold a key in a note with several large images, hard power-off the VM, reopen | The note has its old or new text, never empty or cut short (BUG-02) |
| 5 | Disk full | Quit Otter. Disk Management → Create VHD (50 MB), format it as `X:`. Rename `WhiplashNotes` to `WhiplashNotes.real`, then in Command Prompt: `mklink /J "%USERPROFILE%\Documents\WhiplashNotes" X:\`. Start Otter, type a note, fill `X:` by copying files onto it, then type more and paste an image | A warning appears (BUG-11). Free some space and type one character: everything is saved. **Undo:** quit Otter, `rmdir "%USERPROFILE%\Documents\WhiplashNotes"` (removes only the link), rename `WhiplashNotes.real` back |
| 6 | Read-only note | Note file → Properties → Read-only. Edit that note in Otter | A warning appears (BUG-11); the file is unchanged |
| 7 | Close with a failing save | Keep the file read-only, edit the note, click Otter's X | A dialog offers to keep Otter open or close without saving (BUG-11) |
| 8 | File locked by another program | Run the PowerShell below, start Otter while it waits, then press Enter and click another window, then Otter | The other notes load and a message names the locked one; it appears after you return to Otter (BUG-12) |
| 9 | Edited in Notepad while open | Open the newest note in Otter and Notepad. Save a change in Notepad, then click back into Otter | The change appears. If both were edited, the outside version is kept as `… (other version).txt` (BUG-13) |
| 10 | Two copies running | Start Otter twice from the Start menu, edit the same note in both | The second start focuses the first window (BUG-19) |
| 11 | Sleep / resume | Type, close the lid at once, wake up | Text is still there and is saved |
| 12 | Monitor removed | Put Otter on a second monitor, quit, unplug the monitor, start | The window opens on the remaining screen |
| 13 | Real IME | Add Japanese (Microsoft IME). In a `- ` list item type `nihon`, Space, Enter | Enter only confirms the word; a second Enter adds an item |
| 14 | Real drag and paste | Drag a photo, an MP3 and a PDF from Explorer into a note; paste a screenshot (Win+Shift+S, Ctrl+V) | A card appears for each; the audio is audible; Preview shows the PDF |
| 15 | Delete and restore | Delete a test note, open the Recycle Bin, choose Restore, click back into Otter | The note is in the Recycle Bin and reappears in Otter after restoring |

Lock a note for step 8 (replace the file name):

```powershell
$f = [IO.File]::Open("$([Environment]::GetFolderPath('MyDocuments'))\WhiplashNotes\NOTE.txt", 'Open', 'ReadWrite', 'None'); Read-Host 'Locked. Enter to release'; $f.Close()
```
