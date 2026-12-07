---
title: Ask & Build
description: Use Rook in Ask mode to read and answer, or in Build mode to edit files in place or in an isolated worktree.
---

<p class="hud-kicker">DOC-03.1 // ROOK AGENT // MODES</p>

Rook is the agent built into Laplace. It lives in the **Rook dock** on the side of the Workspace. Open or close the dock with <kbd>Ctrl</kbd> + <kbd>R</kbd>, focus it with <kbd>Mod</kbd> + <kbd>L</kbd>, and expand it to a full-width view with <kbd>Mod</kbd> + <kbd>Shift</kbd> + <kbd>R</kbd>.

## Ask

Ask is for questions. Rook reads the code, searches it, and answers. It does not change files.

- Use it to learn a codebase, trace a call path, or check an assumption before you change anything.
- MCP tools are available, but Ask mode asks for approval on each MCP call. The permission card names the server.

## Build

Build is for changes. Rook edits files, runs commands, and reports what it verified.

Choose where Build works with the **Build target** toggle:

| Target     | Where edits land                                    | Use it when                                      |
| ---------- | --------------------------------------------------- | ------------------------------------------------ |
| `Direct`   | Your working tree, in place                         | The change is small and you want it immediately  |
| `Worktree` | An isolated Git worktree that is a candidate branch | The change is risky or you want to compare first |

The target is locked while a run is active, so switch it between turns.

### Worktree candidates

A worktree build leaves your working tree alone. When the run settles, review the candidate in the compare view against your branch. From there you can apply it or discard it.

If the candidate's verdict is **FIX BEFORE MERGE**, the compare view shows a red warning before you can apply it.

## Build options

These chips sit above the composer. Each one changes what Rook does on the next turn.

| Option             | What it does                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `Plan first`       | Rook presents a plan before it edits files.                                                                                                  |
| `Auto-approve`     | Non-destructive build commands run without a prompt. Destructive actions and sensitive files stay protected.                                 |
| `Think`            | Sets the model's reasoning effort.                                                                                                           |
| `Auto-interrogate` | Reviews the edited files after each Build turn settles. On by default. See [Verification & Auto-fix](/rook-agent/verification-and-autofix/). |
| `Auto-fix 1×`      | Allows one automatic fix turn when the review finds must-fix defects. On by default.                                                         |

:::caution[Auto-approve]
Turn on **Auto-approve** only for a task you have already scoped. It removes the prompt for commands that are not destructive. Review the diff before you commit.
:::

## Sandbox

On macOS, shell commands that Rook runs go through the Seatbelt sandbox with network access off. The dock shows the sandbox state for the session. If the sandbox is not available, the dock says so, and shell commands are blocked.

## Multi-phase work

For a Build task with several phases, Rook tracks each phase in a checklist. A `[PHASES // done/total]` strip sits above the composer. If a run ends with phases left, the dock shows **Continue remaining phases →**.

## Next

Learn the slash commands and the message queue in [Commands & Queue](/rook-agent/commands-and-queue/).
