# Laplace & Rook Benchmarks

Controlled A/B benchmarks ran against **`GPT-6 Luna` (`openai / gpt-6-luna`)** comparing baseline Rook against the integrated **Incremental Codebase Index + Static Session Orientation + Self-Healing Memory + Laplace `hostContext` Bridge** (2026-12-07).

Full fixture details and methodology live in [Rook `docs/BENCHMARKS.md`](https://github.com/iamwendellbalagot/rook/blob/main/docs/BENCHMARKS.md).

## 1. Cross-Layer Familiarity & Laplace Guardrails (Ask Mode)

Prompted `gpt-6-luna` to inspect `src/core/wire.ts` and report callers, tests, git-coupled native Rust file (`src-tauri/src/bridge.rs`, zero static imports), and the Laplace workspace annotation/guardrail:

| Mode                                                | Tool calls | Wall time | Input tokens | Guardrail found? |
| --------------------------------------------------- | ---------: | --------: | -----------: | ---------------- |
| Baseline (no orientation, no index, no hostContext) |         11 | 12,887 ms |       12,765 | No               |
| Integrated (orientation + index + Laplace bridge)   |          6 | 15,073 ms |       22,648 | Yes              |

- **45% fewer tool calls** (`11 -> 6`; skipped `rook_map` and `rook_inspect`).
- Baseline missed the Laplace architectural guardrail (`Keep schema_version synced with Rust's serde NativePacket`); Integrated surfaced it accurately on the first read.

## 2. Zero-Friction Error Capture & Repeat Fix Recall (Build Mode)

Seeded Session 1 via a real `npm test` failure (`Error: ERR_UNSEALED_MODE`) fixed with `APP_MODE=sealed npm test`, then compared fresh follow-up sessions (12-request cap):

| Session                      | Passed? | Tools to pass | Time to pass | Total tools |
| ---------------------------- | ------- | ------------: | -----------: | ----------: |
| Baseline (`NO_MEM`)          | No      |             — |            — |          11 |
| Memory-assisted (`WITH_MEM`) | Yes     |             2 |     5,726 ms |           8 |

- **2-tool recovery (`5.7s`):** Injecting `<rook_memory scope="error">` directly on the failing `bash` `tool_result` resolved the repeat failure immediately without reading files, whereas the memory-free baseline exhausted 11 tools / 12 requests without passing.
- **Note on Build wall time:** Rook's Build `rook_playbook` / `rook_task` / `completionGuard` loop still executes trailing `rook_inspect`/`read` checks after the first pass (`~20s`), independent of memory retrieval.
