# Agent Instructions

## 1. Workflow & Testing Discipline
- Commit all completed work in this repo and update `status.md` before finishing.
- Prefer minimal, focused implementations and targeted edits.
- **Create and run ONLY the tests necessary to verify your exact change** (e.g., `npx vitest run <file>`, `pnpm typecheck`, or `cargo test --locked --lib <filter>`). Do **not** run full suites (`pnpm test`, full `cargo test`) or unrelated checks unless fixing a concrete cross-cutting failure.
- **Do not run UI tests (`pnpm test:ui`) or automated native-app tests** unless the user explicitly asks. Verify native app behavior manually only when requested.

## 2. Target Platform & Toolchain
- Scoped exclusively to **macOS Apple Silicon (`macos/aarch64`)**. Do not add Windows, Linux, or Intel Mac packaging/CI matrix code unless asked.
- Pinned versions: Node `22.19.0` (`.node-version`), `pnpm@10.34.9`, Rust `1.100.0` (`rust-toolchain.toml`).

## 3. Repository Map & Editing Conventions
- **Frontend (`src/`):**
  - `src/state/` — stores (`app-store.ts`, `rook-store.ts`, `workspace-store.ts`, `xray-store.ts`).
  - `src/services/` — Tauri IPC client and wire contracts (`app-service.ts`, `contracts.ts`). Keep TypeScript wire types synchronized with Rust serde structs (`rust_wire_types_match_shared_typescript_fixtures`).
  - `src/features/` — domain UI modules (`shell/`, `rook/`, `editor/`, `context/`, `compare/`, `quality/`, `review/`, `security/`, `settings/`, `home/`, `runs/`, `tools/`, `verify/`). Place new panels, dialogs, hooks, and helpers in the owning feature folder rather than adding bulk to `src/App.tsx` or `src/features/rook/RookPanel.tsx`.
  - **CSS (`src/styles.css` -> `src/styles/*.css`):** `src/styles.css` is only an `@import` manifest preserving cascade order (`tokens.css` -> `shell-editor-base.css` -> `modals-and-workspace.css` -> `context-and-compare.css` -> `dock-finder-xray.css` -> `security-console.css`). Edit the relevant partial in `src/styles/` rather than adding raw styles to `src/styles.css`.
- **Rust Backend (`src-tauri/src/`):**
  - Large subsystems are directory modules (`context/`, `quality/`, `review/`, `security/`) with orchestration/commands in `mod.rs`, helpers in focused submodules (e.g., `analysis.rs`, `parsers.rs`, `history.rs`, `installer.rs`, `snapshot.rs`), and unit tests in `tests.rs`.
  - **Tauri command macro rule:** Functions annotated with `#[tauri::command]` **must** live at the module root (`<module>.rs` or `<module>/mod.rs`), not in private submodules, so `tauri::generate_handler!` in `src-tauri/src/lib.rs` can resolve `__cmd__*` macros. Register new commands in `lib.rs` and mirror them in `src/services/`.
- **Rook Integration (`../rook`):**
  - `src-tauri/src/{rook_service,rook_runtime}.rs`, `src/state/rook-store.ts`, and `src/features/shell/use-rook-event-stream.ts` speak stdio JSON-RPC to the sibling `../rook` (`rook-agent`) CLI. Keep RPC methods and `AgentEvent` payloads aligned when editing either side.
  - Bundling stages Rook via `pnpm stage:rook -- --local-rook ../rook` (or `--rook-version <exact>`) into `src-tauri/resources/rook-runtime`, mapped in `src-tauri/tauri.bundle.conf.json` alongside `resources/security/rules.yaml`.

## 4. UI & Design Aesthetic
- Follow Laplace's 1990s anime technical console aesthetic for all UI surfaces and modals: Obsidian/Daylight terminal phosphor tokens (`src/styles/tokens.css`), crisp `1px` borders, corner crop-mark reticles, chamfered primary/destructive actions, monospace HUD headers/badges, and full Dark & Light theme support.
- Render modals inside `.app-shell` scope using themed native `<dialog>` components (see `CloseWindowConfirmModal`, `DiscardTabConfirmModal`, `RookAutoApproveModal`) instead of `window.confirm`, `window.alert`, or unstyled external Portals.
