---
title: Delta
description: Review your working changes, get an AI verdict on the whole change, commit selected files, and draft a pull request.
---

<p class="hud-kicker">DOC-04.1 // SCREEN // DELTA Δ</p>

**Delta** is where a change is reviewed and committed. It shows the diff for your working tree, runs the AI review, and drafts the pull request.

## Review the diff

Delta lists every changed file. Open a file to see its diff against the last commit. The commit dock at the bottom holds the commit message and the file selection.

- Select the files you want to commit. An empty selection stays empty after a refresh, so Delta never quietly re-selects everything.
- A staged rename commits as a whole, so the deleted old path goes into the same commit as the new one.
- If a commit fails, the reason stays in the commit dock until the next attempt.

## Git identity

If Git has no usable `user.name` or `user.email`, Delta blocks the commit and asks for one. The fields are pre-filled from your active `gh` account when it is available.

Choose **Save & commit** to write the identity and retry. Pick **This repo only** to write it to the repository's local config, or **All repos** to write it globally.

## AI Review

**AI Review ↗** asks Rook for a verdict on the whole change. It is available in two places:

- The **Delta** header, for uncommitted changes.
- The **PR** tab header, for the whole branch against its base.

Each review ends in one of three verdicts:

| Verdict             | Meaning                                                 |
| ------------------- | ------------------------------------------------------- |
| `GOOD TO GO`        | No blocking defects were found.                         |
| `SHIP WITH CAUTION` | Nothing blocks the change, but there are risks to read. |
| `FIX BEFORE MERGE`  | At least one must-fix defect was found.                 |

The dialog separates **must-fix** defects from **risks**. It also lists what Rook checked and what it could not verify. Choose **Open ↗** on a defect to jump to its line in Delta.

Rook reviews the change in one ephemeral session, using read-only tools. It cannot write files, run commands, or call MCP servers during a review.

:::note[Scope limits]
The change set is capped at 48,000 characters. Files that do not fit are listed, and Rook reads them itself with its tools. The result is saved per scope, but it is not re-checked against later edits. Run the review again after you change code.
:::

## Pull request composer

The **PR** tab drafts a title and description for the branch from its commits. Edit the draft before you use it. The **AI Review** button in the PR header reviews the whole branch against its base.

## Next

Check how the code connects in [System](/screens/system/).
