---
title: System
description: Map how files depend on each other, see where change ripples, and attach annotations and pinned links that Rook reads.
---

<p class="hud-kicker">DOC-04.2 // SCREEN // SYSTEM ◇</p>

**System** shows how the source connects. It draws the relationships between files, the history of the code, and the health of the checks, so you can see the blast radius of a change before you make it.

## Lenses

System has four lenses, each with its own key:

| Lens   | Key | Shows                                                                       |
| ------ | --- | --------------------------------------------------------------------------- |
| Blast  | `1` | Uncommitted changes, the callers they affect, and gaps in test coverage.    |
| Heat   | `2` | Git co-change coupling. Files that change together, even without an import. |
| Health | `3` | Check status and editor diagnostics laid over the topology.                 |
| Flow   | `4` | The execution path, including the boundary between TypeScript and Rust.     |

Start with **Blast** before a risky edit. Start with **Heat** when you want to find hidden coupling in code you have not read yet.

## Annotations and pinned links

You can attach notes to files and pin references that matter to the project, such as an ADR or a runbook. Laplace keeps them for the project and sends the most important ones to Rook when it starts a session, so the agent works within your rules without being told again. Up to 32 annotations and 32 pinned links are forwarded.

Use annotations for rules the code does not state, such as "keep this schema in sync with the Rust structs." Rook reads them as context when it works on related files.

## Next

Find and manage skills and MCP servers in [Arsenal](/screens/arsenal/).
