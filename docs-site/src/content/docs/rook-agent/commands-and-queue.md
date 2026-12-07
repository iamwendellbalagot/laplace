---
title: Commands & Queue
description: Use Rook's slash commands, queue prompts while it is busy, steer a run mid-flight, and undo its last edit.
---

<p class="hud-kicker">DOC-03.2 // ROOK AGENT // COMMANDS</p>

Commands are typed in the Rook dock. They are not sent to the model. Type `/` to open the command menu. Use the arrow keys to move, <kbd>Tab</kbd> or <kbd>Enter</kbd> to choose, and <kbd>Esc</kbd> to dismiss.

## Slash commands

| Command               | What it does                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| `/bug <task>`         | Loads the bug-fix playbook and seeds a checklist. Rook reproduces the failure before it edits. |
| `/feature <task>`     | Loads the feature playbook and seeds a checklist.                                              |
| `/refactor <task>`    | Loads the refactor playbook and seeds a checklist.                                             |
| `/interrogate`        | Reviews uncommitted changes. If the tree is clean, it reviews the latest `HEAD` commit.        |
| `/interrogate commit` | Reviews the latest `HEAD` commit. Alias: `current`.                                            |
| `/interrogate branch` | Reviews every commit on the branch that is ahead of its base. Alias: `pr`.                     |
| `/compact [notes]`    | Summarizes older session context. Optional notes guide the summary.                            |
| `/undo`               | Previews restoring Rook's last file edit.                                                      |
| `/undo confirm`       | Restores Rook's last file edit.                                                                |

Commands are rejected while a run is active. Wait for the run to settle, or stop it first.

## Queue prompts while Rook is busy

You do not need to wait to type. While a run, a compaction, or a dispatch is in progress:

- Press <kbd>Enter</kbd> to add the prompt to the **queue tray**, shown as `[QUEUED // n]`.
- Remove one item, or choose **Clear** to empty the queue.
- Queued prompts run one at a time as each run settles normally.

## Steer a run

During a run, **Steer** sends a note into the current run without starting a new one. The note appears in the chat only after Rook accepts it. If Rook rejects it, your draft comes back to the composer.

## Cancel and resume

Stopping a run pauses the queue. Nothing fires on its own after a cancel or a stop. Click **Send next** when you are ready to continue.

## Compaction

Long sessions compact automatically when they approach the model's context limit. The dock shows `Compacting session context…` while this happens. You can also run `/compact` yourself.

## Next

See how Rook proves its work in [Verification & Auto-fix](/rook-agent/verification-and-autofix/).
