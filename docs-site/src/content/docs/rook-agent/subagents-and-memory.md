---
title: Subagents & Memory
description: How Rook delegates to read-only subagents, builds a codebase index, and remembers errors so repeated failures are fixed faster.
---

<p class="hud-kicker">DOC-03.4 // ROOK AGENT // INTERNALS</p>

Rook has a few built-in helpers. You do not configure them, but it helps to know what they do when you see them in the dock.

## Read-only subagents

For bigger tasks, Rook hands part of the work to a subagent. Three are built in:

| Subagent   | Job                                                          |
| ---------- | ------------------------------------------------------------ |
| `explorer` | Searches and reads the codebase to answer a narrow question. |
| `reviewer` | Reads a change and looks for defects.                        |
| `verifier` | Runs checks and reports whether they pass.                   |

Subagents are read-only. They cannot edit files. Each delegation appears in the chat as a live `[AGENT // name]` row, so you can see what Rook is doing in parallel.

**Tools → Bridge** lists the subagent profiles that are active for the project, including any you have added under `.rook/`.

## Codebase index and session orientation

When a session starts, Rook builds an incremental index of the project and orients itself to the layout. This means it spends fewer tool calls rediscovering the repo on each turn.

Laplace also passes your **System** annotations and pinned links to Rook when a session starts. Up to 32 of each are forwarded, so Rook knows the architectural rules you have written down. See [System](/screens/system/).

## Error memory

When a check fails, Rook stores the error. If the same failure shows up later, it recalls the earlier fix and uses it, instead of working the problem out from scratch.

In a controlled benchmark, a session with this memory fixed a repeated failure in 2 tool calls. The same session without memory did not pass within 11. See [Benchmarks](/reference/benchmarks/).

## Loop protection

Rook has a circuit breaker for runaway work. It stops a run that repeats the same action without progress, and it flags attempts to pass a check by changing the check instead of the code.

## Next

Explore the screens, starting with [Delta](/screens/delta/).
