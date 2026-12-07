---
title: Installation
description: Install Laplace on macOS Apple Silicon, clear the Gatekeeper quarantine flag, or build it from source.
---

<p class="hud-kicker">DOC-01.1 // GETTING STARTED</p>

Laplace is a beta for **macOS on Apple Silicon (`aarch64`)**. Other platforms are not supported yet.

## Download a release

1. Open the [latest GitHub Release](https://github.com/iamwendellbalagot/laplace/releases/latest).
2. Download the `.dmg` or the `.app.zip`.
3. Drag `Laplace.app` into `/Applications`.

The beta builds are not signed or notarized, so macOS quarantines them. Clear the flag once before you launch:

```sh
xattr -cr /Applications/Laplace.app
```

:::caution[Unsigned beta]
Only clear the quarantine flag on a build you downloaded from the official release page. Check the `SHA256SUMS.txt` file attached to the release if you want to verify the download.
:::

## Build from source

You need:

- macOS on Apple Silicon with Xcode Command Line Tools
- Node.js `>=22.19.0` (pinned in `.node-version`)
- pnpm `10.34.9`
- Rust `1.100.0` (pinned in `rust-toolchain.toml`)

Then run:

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

To work on the interface alone in a browser, without Tauri or filesystem access, run `pnpm dev:web-preview`.

### Package a local app

```sh
pnpm tauri icon src-tauri/icons/icon.png
pnpm stage:rook -- --rook-version 0.1.7   # or: pnpm stage:rook -- --local-rook ../rook
pnpm tauri:bundle
```

The installers are written to `src-tauri/target/release/bundle/`. The staging step bundles a pinned `rook-agent` and its Node runtime, so the packaged app does not depend on a global `node` or `rook` on your `PATH`.

## Next

Continue to [First launch](/getting-started/first-launch/) to open a project and connect a model provider.
