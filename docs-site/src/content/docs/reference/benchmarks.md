---
title: Benchmarks
description: Controlled A/B results for Rook's codebase index, session orientation, and error memory, measured with GPT-6 Luna on 2026-12-07.
---

<p class="hud-kicker">DOC-05.3 // REFERENCE // BENCHMARKS</p>

These are controlled A/B runs of Rook with **GPT-6 Luna** (`openai / gpt-6-luna`). The baseline runs without orientation, index, or Laplace host context. The integrated run uses all three. The full methodology and fixtures are in the repository's [`docs/benchmarks.md`](https://github.com/iamwendellbalagot/laplace/blob/main/docs/benchmarks.md) and in Rook's own benchmark notes.

## Cross-layer familiarity and guardrails

The task asked Rook to inspect a shared module, report its callers and tests, and find the Laplace guardrail that applies to it.

| Mode       | Tool calls | Wall time | Input tokens | Guardrail found |
| ---------- | ---------: | --------: | -----------: | --------------- |
| Baseline   |         11 | 12,887 ms |       12,765 | No              |
| Integrated |          6 | 15,073 ms |       22,648 | Yes             |

The integrated run made 45% fewer tool calls and found the architectural guardrail on the first read. It used more input tokens and more wall time, because the orientation it receives is larger.

## Error capture and repeat fixes

A real test failure was seeded into one session and fixed. Then fresh sessions were run on the same failure, with a 12-request cap.

| Session              | Passed | Tool calls to pass | Time to pass | Total tool calls |
| -------------------- | ------ | -----------------: | -----------: | ---------------: |
| Baseline (no memory) | No     |                  — |            — |               11 |
| With error memory    | Yes    |                  2 |     5,726 ms |                8 |

With memory, the repeated failure was fixed in two tool calls. Without it, the session used all 11 tool calls and did not pass.

:::note[Build runs still do extra checks]
Build turns still run trailing inspection checks after the first pass, which adds about 20 seconds. That cost is separate from memory retrieval.
:::

## What this does not show

These are two fixtures on one model, run once each. They show the mechanisms working. They are not a general speed claim for every project or every provider.
