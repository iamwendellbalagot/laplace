---
title: Finder & X-Ray
description: Search files by name or content with the tactical finder, replace across a project, and generate a Code X-Ray summary for a file.
---

<p class="hud-kicker">DOC-02.2 // WORKBENCH // FINDER</p>

## The tactical finder

The finder replaces the old Quick Open. It has three modes, and each one searches a different set of text.

| Mode               | Opens with                                                     | Searches                                                   |
| ------------------ | -------------------------------------------------------------- | ---------------------------------------------------------- |
| `01 ALL FILES`     | <kbd>Mod</kbd> + <kbd>P</kbd> or `Ctrl+B f`                    | Every file in the project                                  |
| `02 GIT FILES`     | <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>G</kbd> or `Ctrl+B g` | Tracked files and untracked files that Git does not ignore |
| `03 ACTIVE BUFFER` | <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>B</kbd> or `Ctrl+B b` | The open file, including unsaved edits                     |

Inside the finder:

- <kbd>Tab</kbd> cycles through the modes.
- <kbd>Ctrl</kbd> + <kbd>N</kbd> and <kbd>Ctrl</kbd> + <kbd>P</kbd>, or the arrow keys, move through the results.
- <kbd>Enter</kbd> opens the match at its line and column. <kbd>Mod</kbd> + <kbd>Enter</kbd> opens it in a split.
- <kbd>Alt</kbd> + <kbd>C</kbd> toggles match case (`Aa`). <kbd>Alt</kbd> + <kbd>W</kbd> toggles whole word (`ab`).

Search runs 150 ms after you stop typing. It returns up to 120 hits. Case-insensitive matching covers ASCII only.

## Replace across the project

The `REPLACE://` row replaces every match in the current results.

- **Modes 01 and 02** rewrite files on disk. Files with unsaved edits are skipped, so your work in progress is never overwritten.
- **Mode 03** edits the open buffer in memory. Save the file to keep the change.

Replace All asks for a second click before it runs.

## Code X-Ray

Code X-Ray gives you a structured summary of the file you have open. Rook reads the file and sorts its blocks into kinds such as setup, types, state, logic, I/O, UI, and tests. The summary appears as an overlay on the file.

- Trigger it with <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd>.
- The overlay shows a **Buffer changed** notice when the file has been edited since the summary was made. Refresh it to match the current code.
- Press <kbd>Esc</kbd> or use **Close X-Ray** to dismiss it.

X-Ray uses your configured model, so it needs a provider set up in Rook.

## Next

Learn every shortcut in [Keyboard & Leader](/workbench/keyboard-and-leader/).
