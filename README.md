<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="72" alt="Laplace icon" />
</p>

<p align="center">
  <img src="src/assets/brand/laplace-wordmark.png" width="280" alt="Laplace" />
</p>

<p align="center">
  A code editor that uses LLMs at its core to make the most out of your codebase on macOS Apple Silicon.
</p>

<p align="center">
  <a href="https://github.com/iamwendellbalagot/laplace/releases/latest">Latest Release</a> ·
  <a href="docs/release-qualification.md">Release Qualification</a> ·
  <a href="LICENSE">MIT License</a>
</p>

---

Laplace is a code editor built around LLMs from the ground up — pairing a Monaco + React/TypeScript editor, a Rust Tauri backend, and an embedded [Rook](https://github.com/iamwendellbalagot/rook) (`rook-agent`) runtime to help you edit, understand, and verify software in one workspace. Scoped to **macOS Apple Silicon (`aarch64`)**, it does not scan untrusted repositories or run workspace tools until a project is explicitly opened and trusted.

## Capabilities

- **Workspace, Editor & Compare:** Monaco-based editor (`src/features/editor`), repository search and structural context (`src/features/context`), integrated terminal (`src/features/terminal`), local git branch/commit flows (`src/features/git`), and side-by-side worktree diff inspection (`src/features/compare`).
- **Embedded Rook Runtime:** Self-contained `rook-agent` + Node payload (`src-tauri/src/rook_runtime.rs`) communicating over stdio JSON-RPC (`src-tauri/src/rook_service.rs`) with Ask/Build modes, optional isolated git worktree execution, task receipts, and `plyth-core` circuit-breaker guards inside Rook.
- **Verification, Review & Security:** Command/check execution and history (`src/features/verify`, `src/features/runs`), evidence-backed adversarial change interrogation (`src/features/review`), repository quality metrics (`src/features/quality`), and local security rule scanning (`src-tauri/resources/security/rules.yaml`).
- **Local Safety Guarantees:** Pre-migration SQLite `PRAGMA quick_check` and automatic backups (`src-tauri/src/db_recovery.rs`), best-effort secret redaction on persisted check output (`src-tauri/src/redact.rs`), and zero telemetry.

## Download (macOS Apple Silicon Beta)

Prebuilt `.dmg` disk images, `.app.zip` bundles, and `SHA256SUMS.txt` are published on the [GitHub Releases](https://github.com/iamwendellbalagot/laplace/releases) page.

> **Unsigned beta builds:** Apple Developer signing and notarization are not configured yet. After moving `Laplace.app` to `/Applications`, clear the quarantine attribute before first launch or allow it in **System Settings -> Privacy & Security**:
>
> ```sh
> xattr -cr /Applications/Laplace.app
> ```
>
> See [`docs/release-qualification.md`](docs/release-qualification.md) for current verification scope and known limitations.

## Repository Layout

| Path                                   | Purpose                                                                                                                                  |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`                                 | React 19 + TypeScript UI modules (`features/`), Zustand stores (`state/`), CSS partials (`styles/`), and Tauri IPC clients (`services/`) |
| `src-tauri/src/`                       | Rust backend: Tauri commands, SQLite persistence/recovery, git & worktree ops, security scanner, and Rook runtime manager                |
| `contracts/ipc-fixtures.json`          | Shared Rust <-> TypeScript wire fixtures verified in both Cargo and Vitest                                                               |
| `scripts/stage-rook-runtime.mjs`       | Stages a pinned `rook-agent` npm package (or `../rook` checkout) + Node binary into `src-tauri/resources/rook-runtime/`                  |
| `.github/workflows/build.yml`          | Fast check on `main` pushes and PRs (`ubuntu-latest`: Prettier, `tsc`, Vitest, Vite build, `rustfmt`)                                    |
| `.github/workflows/release-matrix.yml` | Manual (`workflow_dispatch`) macOS Apple Silicon check, bundle, and GitHub Release workflow                                              |

## Development

### Prerequisites

- **Hardware / OS:** Apple Silicon Mac (`aarch64`) with Xcode Command Line Tools
- **Node.js:** `>=22.19.0` (`.node-version` pins `22.19.0`)
- **pnpm:** `10.34.9` (`package.json`)
- **Rust:** `1.100.0` with `rustfmt` and `clippy` (`rust-toolchain.toml`)

### Run Locally

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

For a browser-only UI preview without Tauri IPC or filesystem access:

```sh
pnpm dev:web-preview
```

### Verification

Frontend checks:

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Rust and shared wire-contract checks:

```sh
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Wire types between Rust serde structs and TypeScript are checked against [`contracts/ipc-fixtures.json`](contracts/ipc-fixtures.json).

## Packaging & Releases

### Build a Local `.app` / `.dmg`

```sh
pnpm tauri icon src-tauri/icons/icon.png
pnpm stage:rook -- --rook-version 0.1.7   # or: pnpm stage:rook -- --local-rook ../rook
pnpm tauri:bundle
```

Bundled outputs are written to:

- `src-tauri/target/release/bundle/macos/Laplace.app`
- `src-tauri/target/release/bundle/dmg/Laplace_<version>_aarch64.dmg`

### GitHub Actions

- **Fast checks (`.github/workflows/build.yml`):** Runs automatically on pushes and PRs targeting `main` without compiling Rust/Tauri.
- **Release bundle (`.github/workflows/release-matrix.yml`):** Triggered manually via `workflow_dispatch` (with optional `rook_version`, defaulting to `0.1.7`) to run full native checks, bundle on `macos-15`, and publish `.dmg`, `.app.zip`, and `SHA256SUMS.txt` to GitHub Releases.

## License

[MIT](LICENSE)
