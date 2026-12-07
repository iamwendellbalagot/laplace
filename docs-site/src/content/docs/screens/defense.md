---
title: Defense
description: Scan a project with local security rules, validate findings with an isolated Rook Deep Review, and consult Rook on any single finding.
---

<p class="hud-kicker">DOC-04.4 // SCREEN // DEFENSE ⛨</p>

**Defense** scans the project for security issues with local rules, then helps you decide which findings are real.

## Scan

A scan runs Laplace's bundled rules (`security/rules.yaml`) over the project on your machine. No code leaves the machine for the scan itself. Findings appear in a queue.

Nothing is selected when a scan finishes. Pick findings yourself, or use **Select all** and **Unselect all**. These act on the visible findings, so a filter narrows them.

## Deep Review with Rook

Deep Review asks Rook to decide whether the checked findings are real. It runs in an isolated session, so Rook cannot write files or call MCP servers.

Before anything runs, Laplace shows you the code it will send:

- For each finding, it reads about 6 lines on each side of the location, merging nearby ranges. Up to 18k characters in total are included.
- Secret lines are masked.
- Nothing runs until you choose **Approve & run Deep Review ↗**. That is the consent step.

If nothing is checked, Deep Review runs on the focused finding.

## Verdicts

Each finding gets a verdict you can read in the Latest Deep Review panel:

- **CONFIRMED RISK**: the issue is real and reachable.
- **FALSE POSITIVE**: the code is safe in context.
- **NEEDS INFO**: Rook could not decide from the code it had.

## Consult Rook

On any verdict card, **Consult Rook ↗** opens a new Ask session about that one finding. Its draft includes the finding, its location, and the Deep Review result. Rook is asked to check the callers, the input validation, and the manifests, then to end with one of the three verdicts.

Nothing is sent until you press send in the composer. Secret findings are not repeated in the prompt.

## Next

Check the project's own checks in [Integrity](/screens/integrity/).
