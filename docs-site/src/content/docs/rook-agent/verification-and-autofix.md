---
title: Verification & Auto-fix
description: Read Rook's verification receipts, the automatic interrogation verdicts, and the single automatic fix turn.
---

<p class="hud-kicker">DOC-03.3 // ROOK AGENT // VERIFICATION</p>

Rook does not just say a change works. After a Build turn, it records what it checked and how the checks went. Laplace then reviews the result, and in one case it runs a single fix pass on its own.

## Verification receipts

Each Build turn that edits files ends with a receipt. The dock shows it as a one-line badge that you can expand. Receipts have one of six states:

| State        | Meaning                                                               |
| ------------ | --------------------------------------------------------------------- |
| `verified`   | A check ran after the last edit and passed.                           |
| `stale`      | A check passed, but the files changed after it ran.                   |
| `failed`     | A check ran and failed.                                               |
| `blocked`    | A check could not run, for example because a command was not allowed. |
| `unverified` | No check ran for the edits.                                           |
| `no_edits`   | The turn changed no files, so there was nothing to verify.            |

When a bug-fix run reproduced the failure before the edit, the badge shows **repro ✓**. That is the strongest evidence a bug fix can have.

Each failed receipt has a **Guardrail ↗** action. It proposes a recipe, permission, skill, or playbook change so the same mistake is caught next time.

Verification checks come from `.laplace/recipes.toml` in the project. See [Integrity](/screens/integrity/).

## Auto-interrogate

With **Auto-interrogate** on, Laplace reviews the files a Build turn edited once the turn settles. The review is adversarial and uses only evidence: the test output in the receipt and the code itself. The result appears as a collapsible `[INTERROGATE // …]` strip under the turn.

Each verdict is one of three:

- **GOOD TO GO**: no blocking issues were found.
- **SHIP WITH CAUTION**: no blocking issues, but there are risks worth reading.
- **FIX BEFORE MERGE**: at least one must-fix defect was found.

The strip has actions for the turn:

- **Stop** ends the review.
- **Open ↗** jumps to the file and line of a defect.
- **Fix ↗** sends one defect back to Rook as a fix request.
- **Fix Must-Fix →** sends every must-fix defect back to Rook.
- **Guardrail ↗** turns a defect into a guardrail.

## Auto-fix 1×

With **Auto-fix 1×** on, Rook gets one automatic remediation turn when interrogation returns **FIX BEFORE MERGE** with must-fix defects. It runs at most once per turn. If the second review still fails, the strip stays up and the decision is yours.

:::tip[Auto-fix is bounded on purpose]
One automatic pass catches the common slip without letting an agent loop on a bad idea. After that pass, the verdict stays on screen, and the next step is yours, using the Fix and Guardrail actions.
:::

## Verdicts in Delta

Delta runs the same kind of review over the whole change, not just one turn. See [Delta](/screens/delta/).

## Next

Read about the helpers Rook uses in the background in [Subagents & Memory](/rook-agent/subagents-and-memory/).
