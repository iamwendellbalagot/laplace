# Laplace

Laplace is a local-first desktop workspace for understanding, changing, and
verifying software on **macOS Apple Silicon (`aarch64`)**, built with Tauri,
React, TypeScript, and Rust, with an embedded Rook runtime (`rook-agent`).

Opening the app does not scan untrusted repositories or execute workspace
tools until the user explicitly opens and trusts a project.

## Prerequisites (macOS Apple Silicon)

- macOS on Apple Silicon (`aarch64`) with Xcode Command Line Tools
- Node.js >=22.19.0 (pinned in `.node-version`)
- pnpm 10.34.9 (pinned in `package.json`)
- Rust 1.100.0 with `rustfmt` and `clippy` (pinned in `rust-toolchain.toml`)

## Development

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:ui
pnpm build
pnpm tauri dev
```

For a browser-only UI preview without Tauri IPC or filesystem access, run
`pnpm dev:web-preview` and open <http://localhost:5173>.

Rust checks:

```sh
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

The Rust <-> TypeScript wire shapes are verified against shared fixtures in
`contracts/ipc-fixtures.json` via `src/services/contracts.test.ts` and
`cargo test --locked --manifest-path src-tauri/Cargo.toml`.

## Packaging (macOS Apple Silicon)

Stage the pinned Rook runtime + Node binary and build the `.app` / `.dmg` bundle:

```sh
pnpm stage:rook -- --local-rook ../rook
pnpm tauri:bundle
```

For published releases, replace `--local-rook ../rook` with
`--rook-version <exact-version>`. See `docs/release-qualification.md` for
current packaging, signing, and verification details.
