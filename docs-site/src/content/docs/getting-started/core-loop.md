---
title: The Core Loop
description: Walk one bug fix through Laplace from reproduction to commit.
---

<p class="hud-kicker">DOC-01.3 // GETTING STARTED</p>

Every change in Laplace follows the same loop: **edit, ask or build, verify, interrogate, commit**. The screens map onto it like this:

| Step        | Where                | What happens                                                         |
| ----------- | -------------------- | -------------------------------------------------------------------- |
| Edit        | Workspace            | You read and change code in the editor.                              |
| Ask / Build | Rook dock            | Rook answers questions, or edits files to complete a task.           |
| Verify      | Rook dock, Integrity | Rook records a receipt for each check it ran against its edits.      |
| Interrogate | Rook dock, Delta     | An adversarial review checks the edited files and returns a verdict. |
| Commit      | Delta                | You commit the files you selected, with the Git identity you chose.  |

## Worked example: fix a bug

This walkthrough uses a real pattern from the product. Rook reproduces the bug before it edits anything.

1. Open the project and open the Rook dock with <kbd>Ctrl</kbd> + <kbd>R</kbd>.
2. Switch to **Build** and send:

   ```text
   /bug Login returns 500 when the email has uppercase letters
   ```

   The `/bug` command loads the bug-fix playbook and seeds a checklist.

3. Rook writes a failing test or command first. If the failure reproduces, the receipt shows **repro ✓**.
4. Rook makes the fix, then runs the same check again. A passing check after an edit produces a `verified` receipt.
5. When the Build turn settles, **Auto-interrogate** reviews the edited files. The verdict appears as a strip under the turn.
6. Open **Delta** and run **AI Review** for the whole change. Fix any must-fix defects, then commit the files you selected.

:::tip[Keep Build on a worktree for risky changes]
Choose **Worktree** as the Build target to make the change in an isolated Git worktree. Compare it with your branch before you apply anything. See [Ask & Build](/rook-agent/ask-and-build/).
:::

## Next

Learn the editor in [Workspace Editor](/workbench/workspace-editor/), or go straight to the agent in [Ask & Build](/rook-agent/ask-and-build/).
