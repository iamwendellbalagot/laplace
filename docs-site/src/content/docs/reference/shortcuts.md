---
title: Shortcuts
description: Every default Laplace shortcut and leader chord. All of them can be rebound in Settings.
---

<p class="hud-kicker">DOC-05.1 // REFERENCE // SHORTCUTS</p>

<kbd>Mod</kbd> means <kbd>⌘</kbd> on macOS. Every shortcut here can be changed in **Settings → Keyboard shortcuts**. See [Keyboard & Leader](/workbench/keyboard-and-leader/) for how rebinding works.

## Workspace

| Action                | Shortcut                                         |
| --------------------- | ------------------------------------------------ |
| Command palette       | <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> |
| Find in all files     | <kbd>Mod</kbd> + <kbd>P</kbd>                    |
| Find in git files     | <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>G</kbd> |
| Find in active buffer | <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>B</kbd> |
| Filter file tree      | <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> |

## Panels

| Action                 | Shortcut                                         |
| ---------------------- | ------------------------------------------------ |
| Toggle file explorer   | <kbd>Ctrl</kbd> + <kbd>E</kbd>                   |
| Toggle Rook dock       | <kbd>Ctrl</kbd> + <kbd>R</kbd>                   |
| Focus Rook             | <kbd>Mod</kbd> + <kbd>L</kbd>                    |
| Expand Rook focus view | <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>R</kbd> |
| Toggle bottom drawer   | <kbd>Mod</kbd> + <kbd>J</kbd>                    |
| Toggle split pane      | <kbd>Mod</kbd> + <kbd>\</kbd>                    |

## Editor

| Action                | Shortcut                                         |
| --------------------- | ------------------------------------------------ |
| Save file             | <kbd>Mod</kbd> + <kbd>S</kbd>                    |
| Save all files        | <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> |
| Inline edit with Rook | <kbd>Mod</kbd> + <kbd>K</kbd>                    |
| Code X-Ray            | <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd> |
| Navigate back         | <kbd>Alt</kbd> + <kbd>←</kbd>                    |
| Navigate forward      | <kbd>Alt</kbd> + <kbd>→</kbd>                    |

## Leader chords

Press <kbd>Ctrl</kbd> + <kbd>B</kbd>, then the key. The prefix itself can be rebound.

| Key | Action                | Key  | Action            |
| --- | --------------------- | ---- | ----------------- |
| `n` | Next window           | `h`  | Focus pane left   |
| `p` | Previous window       | `j`  | Focus pane down   |
| `s` | List windows          | `k`  | Focus pane up     |
| `c` | New window            | `l`  | Focus pane right  |
| `x` | Close window          | `\|` | Split right       |
| `-` | Close pane            | `_`  | Split down        |
| `f` | Find in all files     | `g`  | Find in git files |
| `b` | Find in active buffer |      |                   |

## Vim mode ex commands

These work only when Vim mode is on, in the workspace editor.

| Command     | Action             |
| ----------- | ------------------ |
| `:w`        | Save               |
| `:wa`       | Save all           |
| `:q`        | Close              |
| `:wq`, `:x` | Save and close     |
| `:sp`       | Split horizontally |
| `:vsp`      | Split vertically   |
