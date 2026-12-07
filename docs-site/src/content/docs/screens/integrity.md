---
title: Integrity
description: Define and run the project's checks with .laplace/recipes.toml, and read evidence that is marked fresh or stale.
---

<p class="hud-kicker">DOC-04.5 // SCREEN // INTEGRITY ▦</p>

**Integrity** runs the project's own checks, such as its tests, linter, and build, and records the results as evidence. Rook and Delta both read that evidence.

## Checks come from your project

Laplace finds the checks in two ways:

- **From `package.json`:** the scripts you already have.
- **From `.laplace/recipes.toml`:** the checks you define yourself.

Use the TOML file when a check needs arguments, a working directory, or a port. Each check is a `[runs.<name>]` table:

```toml
[runs.test]
version = 1
program = "pnpm"
args = ["test"]

[runs.dev]
version = 1
program = "pnpm"
args = ["dev"]
cwd = "web"
port = 5173
url = "http://127.0.0.1:5173"
shared_services = []
```

| Field             | Required | Meaning                                                                           |
| ----------------- | -------- | --------------------------------------------------------------------------------- |
| `version`         | Yes      | Must be `1`.                                                                      |
| `program`         | Yes      | The executable to run.                                                            |
| `args`            | No       | Arguments passed to the program.                                                  |
| `cwd`             | No       | Working directory, relative to the project.                                       |
| `port`, `url`     | No       | For a dev server. Laplace refuses to start the run if the port is already in use. |
| `shared_services` | No       | Services the check uses. They are recorded with behavior comparisons.             |

Names must be simple identifiers. The file cannot be a symlink. An invalid file is reported with a message.

## Evidence: fresh and stale

Every run is saved with a digest of the source it ran against. Laplace then tags each record:

- **`[FRESH]`**: the code has not changed since the run.
- **`[STALE]`**: the code changed after the run, so the result no longer describes the current code.

AI Review receives these tags with the evidence, so it can tell a current result from an old one. Run the checks again after you edit.

Output is scrubbed for common secrets before it is stored, such as bearer tokens, cloud keys, and `KEY=value` pairs. This is pattern matching, not a guarantee, so do not print secrets in test output.

## Next

Keep your settings in order with [Configuration & Data](/reference/configuration-and-data/).
