---
title: Troubleshooting
description: Fix common problems with installing Laplace, starting Rook, committing in Delta, and connecting MCP servers.
---

<p class="hud-kicker">DOC-05.5 // REFERENCE // TROUBLESHOOTING</p>

## macOS says Laplace is damaged or cannot be opened

The beta is not signed, so macOS quarantines it. Clear the flag once:

```sh
xattr -cr /Applications/Laplace.app
```

Then open the app again. See [Installation](/getting-started/installation/).

## Rook does not start, or reports a bundle error

A packaged build runs only the Rook runtime that ships inside it. A missing or mismatched bundle shows `rook_bundle_corrupt` or `rook_bundle_incompatible`, with a message to reinstall or repair.

- Reinstall Laplace from the release, then open it again.
- A global `rook` or `node` on your `PATH` is ignored by packaged builds.
- Developer builds can point at a local Rook checkout in **Settings → Developer**.

## Rook shows "shell blocked"

The OS sandbox is not available on this machine, so Rook blocks shell commands rather than run them unsandboxed. The dock shows the sandbox status for the session.

## Delta will not commit and asks for a Git identity

Git has no usable `user.name` or `user.email`. Enter them in the Delta prompt, then choose **Save & commit**. Pick **This repo only** to store the identity in this repository, or **All repos** to store it globally.

## Delta says a commit failed

The reason stays visible in the commit dock. A refresh keeps it. Fix the cause, such as a failing pre-commit hook, and commit again. Files that were added only for the failed commit are unstaged again.

## Integrity says recipes.toml is invalid

The project's `.laplace/recipes.toml` could not be read.

- **Not valid TOML:** fix the syntax. A missing quote or bracket is the usual cause.
- **Invalid `[runs]` table:** each run needs `version = 1` and a `program`.
- **Symlink:** the `.laplace` folder and the file must be real files, not links.

## A dev server check says the port is in use

Laplace refuses to start a run when its `port` is already taken. Stop the other process, or change the port in the check.

## Yarn Plug'n'Play workspaces are not detected

Automatic workspace resolution does not support Yarn PnP. Define each check explicitly under `[runs.<name>]` in `.laplace/recipes.toml`.

## An MCP server needs sign-in

Open the server in the MCP Bus and choose **Sign in ↗**. Complete the flow in the browser, then choose **Reconnect** if the status does not update.

If the server is Atlassian, make sure it uses `https://mcp.atlassian.com/v2/mcp`. The v1 endpoint is deprecated and will stop working on 2027-03-01.

## Still stuck

Open **Settings → Runtime & diagnostics**, export the report, and attach it to an issue. The report has credentials removed. Include the exact message you saw and the steps that led to it.
