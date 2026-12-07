---
title: Workspace Editor
description: Edit code in the Monaco workspace, with splits, the bottom drawer terminal, and optional Vim mode.
---

<p class="hud-kicker">DOC-02.1 // WORKBENCH // WORKSPACE ⌘</p>

The **Workspace** is where you read and edit code. It uses the Monaco editor, the engine behind VS Code, with language highlighting for common languages, including Go, Java, C/C++, C#, PHP, Ruby, Swift, Kotlin, SQL, Terraform, and Makefiles.

## Files and panes

- **File explorer:** <kbd>Ctrl</kbd> + <kbd>E</kbd> shows or hides it. Its `FILTER://` box narrows the tree by file name or path. Press <kbd>Esc</kbd> to clear it, or <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> to focus it.
- **Save:** <kbd>Mod</kbd> + <kbd>S</kbd> saves the file. <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> saves all open files.
- **Split:** <kbd>Mod</kbd> + <kbd>\</kbd> toggles a split pane. Leader chords also split: `Ctrl+B |` splits right and `Ctrl+B _` splits down.
- **Navigate:** <kbd>Alt</kbd> + <kbd>←</kbd> and <kbd>Alt</kbd> + <kbd>→</kbd> move back and forward through your editor history.
- **Command palette:** <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> lists every action.

## Bottom drawer and terminal

The bottom drawer holds the integrated terminal. Toggle it with <kbd>Mod</kbd> + <kbd>J</kbd>. Run your own test commands there and watch their output next to the code they touch.

## Find and replace in a file

<kbd>Mod</kbd> + <kbd>F</kbd> opens Monaco's find widget. It uses the Laplace console styling in both themes. For searching across files, use the [finder](/workbench/finder-and-xray/).

## Inline edit

<kbd>Mod</kbd> + <kbd>K</kbd> asks Rook to change the selected code in place. It is a global shortcut, so you can rebind it in Settings. It is skipped while focus sits in a non-editor text field.

## Vim mode

Vim mode is off by default. Turn it on in **Settings → Editor → Vim keybindings**.

- Modal editing with normal, insert, and visual modes runs inside the workspace editor only. The review diff is not affected.
- A status line under the editor shows the current mode.
- **Relative line numbers** is a separate toggle, also in Settings → Editor, and works well with motions such as `5j`.

Ex commands map to Laplace actions:

| Command       | Action             |
| ------------- | ------------------ |
| `:w`          | Save the file      |
| `:wa`         | Save all files     |
| `:q`          | Close the file     |
| `:wq` or `:x` | Save and close     |
| `:sp`         | Split horizontally |
| `:vsp`        | Split vertically   |

:::note[Shortcut precedence]
With Vim on and the cursor in the editor, Ctrl-letter chords that Vim uses go to Vim. Chords with <kbd>Mod</kbd> or <kbd>Alt</kbd> still reach Laplace.
:::

## Next

Continue to [Finder & X-Ray](/workbench/finder-and-xray/) for searching and file-level summaries.
