---
title: Configuration & Data
description: Where Laplace keeps preferences, its database and backups, and the project and Rook files it reads.
---

<p class="hud-kicker">DOC-05.2 // REFERENCE // CONFIGURATION</p>

Laplace stores almost everything in a few known places. On macOS, the app config and data folders are both under:

```text
~/Library/Application Support/dev.laplace.desktop/
```

## App files

| File                         | Contents                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `preferences.json`           | Your settings: appearance, editor options, model choices, and keyboard overrides. Only changed keys are stored. |
| `laplace.sqlite3`            | The database for projects, check history, and review records.                                                   |
| `backups/laplace-v*.sqlite3` | Automatic database backups, kept as the latest 3.                                                               |

Existing `preferences.json` files keep working after an update. Newer fields are optional.

### Database safety

Before a schema migration, Laplace runs an integrity check, copies the database to `backups/`, and then migrates. It refuses to open a database whose schema is newer than the app. Laplace does not promise a downgrade path, so keep the backups until you are sure of the version you are using.

## Project files

These files live in your repository. Commit them if your team should share them.

| File                    | Purpose                                                    |
| ----------------------- | ---------------------------------------------------------- |
| `.laplace/recipes.toml` | Project checks. See [Integrity](/screens/integrity/).      |
| `.rook/skills/`         | Project skills for Rook. See [Arsenal](/screens/arsenal/). |
| `.pi/mcp.json`          | Project MCP servers.                                       |

Laplace reads these files but does not run anything from them until you ask.

## Rook files

Rook reads the same files as the Pi agent, so your existing setup carries over:

| File                      | Purpose                         |
| ------------------------- | ------------------------------- |
| `~/.pi/agent/models.json` | Models and provider definitions |
| `~/.pi/agent/auth.json`   | Provider credentials            |
| `~/.pi/agent/mcp.json`    | User-level MCP servers          |
| `~/.rook/skills/`         | User-level skills               |

## Redaction

Laplace removes common secrets before it stores check output or writes a diagnostic report. It matches patterns such as bearer tokens, `sk-`, `ghp_`, `github_pat_`, `xox*-`, `AIza`, `KEY=value` pairs, and credentials in URLs. This is pattern matching, not a guarantee. Keep secrets out of logs and out of files you commit.

MCP server headers, environment variables, arguments, and URL credentials are redacted in capability snapshots.

## Diagnostics

**Settings → Runtime & diagnostics** explains what Laplace sends over the network and exports a report with credentials removed. Attach that report when you file an issue, not the raw folders.
