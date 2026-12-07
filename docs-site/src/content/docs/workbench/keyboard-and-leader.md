---
title: Keyboard & Leader
description: Use the Ctrl+B leader prefix for windows and panes, and rebind any shortcut in Settings.
---

<p class="hud-kicker">DOC-02.3 // WORKBENCH // INPUT</p>

Laplace has two kinds of shortcut:

- **Global chords** work anywhere in the app. Most use <kbd>Mod</kbd>, which is <kbd>⌘</kbd> on macOS.
- **Leader chords** start with the leader prefix, <kbd>Ctrl</kbd> + <kbd>B</kbd>, and then one more key. They control windows and panes.

## Leader chords

Press <kbd>Ctrl</kbd> + <kbd>B</kbd>, then the key:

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

Closing a window asks for confirmation. The dialog appears even when no files are unsaved, so you do not lose a workspace by accident.

## Rebind a shortcut

1. Open **Settings → Keyboard shortcuts**.
2. Click the row you want to change, then press the new chord. Press <kbd>Esc</kbd> to cancel.
3. If the chord is already used in the same scope, choose **Swap** to exchange the two, or **Cancel**.
4. Use the row's **Unbind** or **Reset** to remove or restore a binding. **Reset all** restores every default after a confirmation.

The leader prefix is a shortcut too. Rebind it to something such as <kbd>Alt</kbd> + <kbd>B</kbd> if <kbd>Ctrl</kbd> + <kbd>B</kbd> clashes with another tool.

Your overrides are stored as sparse entries in `preferences.json`. Shortcuts you did not change keep their defaults. See [Configuration & Data](/reference/configuration-and-data/).

## Full list

The [Shortcuts reference](/reference/shortcuts/) lists every default binding.
