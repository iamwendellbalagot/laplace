<p align="center">
  <img src="src/assets/brand/laplace-wordmark.png" width="300" alt="Laplace" />
</p>

<p align="center">
  <strong>A code editor built to get the most out of LLMs — for engineers who still care about the code.</strong>
</p>

<p align="center">
  <a href="https://github.com/iamwendellbalagot/laplace/actions/workflows/build.yml">
    <img src="https://github.com/iamwendellbalagot/laplace/actions/workflows/build.yml/badge.svg?branch=main" alt="Fast Check" />
  </a>
  <a href="https://github.com/iamwendellbalagot/laplace/releases/latest">
    <img src="https://img.shields.io/github/v/release/iamwendellbalagot/laplace?label=release&color=1f883d" alt="Latest release" />
  </a>
  <a href="docs/release-qualification.md">
    <img src="https://img.shields.io/badge/platform-macOS%20Apple%20Silicon-222222" alt="macOS Apple Silicon" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/iamwendellbalagot/laplace?color=222222" alt="MIT License" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/iamwendellbalagot/laplace/releases/latest">Download</a> ·
  <a href="docs/benchmarks.md">Benchmarks</a> ·
  <a href="docs/release-qualification.md">Release Notes</a> ·
  <a href="LICENSE">MIT License</a>
</p>

---

Laplace is built for engineers who still care about the code they ship.

A lot of AI tools either hide the codebase behind a chat box or sprint through edits in a terminal and leave you cleaning up the diff afterward. Laplace keeps the editor, the agent, and the checks in the same loop:

- **Built around the LLM, not taped onto it.** Full Monaco editing, integrated terminal, git branch tools, and Context/X-Ray dependency annotations (forwarded automatically to Ask/Build sessions alongside Rook's incremental codebase index and self-healing error memory — see [`docs/benchmarks.md`](docs/benchmarks.md)) working with an embedded [Rook](https://github.com/iamwendellbalagot/rook) agent runtime.
- **Try changes without wrecking your tree.** Let the agent work directly in your repo or spin up an isolated git worktree, then review diffs side-by-side before accepting anything.
- **Verify with proof, not guesses.** Run real checks inside the workspace, run adversarial AI diff reviews backed by actual test output, scan against local security rules, and catch test-cheating or runaway loops early via Rook's built-in circuit breaker (`plyth-core`).
- **Yours stays on your machine.** Bring your own providers, keep zero telemetry, and rest easy knowing Laplace never scans or executes anything in a folder until you open and trust it.

## Install

Download the latest `.dmg` or `.app.zip` from [GitHub Releases](https://github.com/iamwendellbalagot/laplace/releases/latest).

> **Note:** Prebuilt releases currently target **macOS Apple Silicon (`aarch64`)** and are unsigned beta builds. After dragging `Laplace.app` into `/Applications`, remove the macOS quarantine flag once before launching:
>
> ```sh
> xattr -cr /Applications/Laplace.app
> ```
>
> See [`docs/release-qualification.md`](docs/release-qualification.md) for current platform status and known limitations.

## Build from Source

Requires **macOS Apple Silicon (`aarch64`)** with Xcode Command Line Tools, Node.js `>=22.19.0` (`.node-version`), `pnpm 10.34.9`, and Rust `1.100.0` (`rust-toolchain.toml`).

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

Want to work on the UI alone in a browser without Tauri or filesystem access? Run `pnpm dev:web-preview`.

### Checks

```sh
pnpm lint && pnpm typecheck && pnpm test && pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Rust and TypeScript IPC wire contracts are kept in sync against [`contracts/ipc-fixtures.json`](contracts/ipc-fixtures.json).

### Package `.app` / `.dmg` Locally

```sh
pnpm tauri icon src-tauri/icons/icon.png
pnpm stage:rook -- --rook-version 0.1.7   # or: pnpm stage:rook -- --local-rook ../rook
pnpm tauri:bundle
```

Installers are written under `src-tauri/target/release/bundle/`.

## Project Layout

| Directory            | Role                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| `src/`               | React 19 + TypeScript workbench, stores, styles, and Tauri IPC clients                               |
| `src-tauri/src/`     | Rust host: Tauri commands, SQLite recovery/redaction, git/worktree ops, security rules, Rook runtime |
| `contracts/`         | Shared Rust <-> TypeScript wire contract test fixtures                                               |
| `scripts/`           | Runtime staging (`stage-rook-runtime.mjs`) bundling `rook-agent` and Node                            |
| `.github/workflows/` | Fast checks on `main`/PRs (`build.yml`) and manual macOS release builds (`release-matrix.yml`)       |

## License

[MIT](LICENSE)
