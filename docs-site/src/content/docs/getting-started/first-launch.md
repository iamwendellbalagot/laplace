---
title: First Launch
description: Open a project, understand the trust model, and connect your own model providers.
---

<p class="hud-kicker">DOC-01.2 // GETTING STARTED</p>

## Open a project

Open a folder from the project picker. Laplace opens on **Project Pulse**, the home screen for the project, and then on the **Workspace** where you edit code.

Laplace works best on a Git repository. Delta, worktree builds, and AI Review all rely on Git. A folder without Git still opens for editing and Ask mode.

## The trust model

Laplace does not scan, execute, or index a folder until you open it and trust it. Opening a folder is the consent step. Commands that Rook wants to run go through permission prompts, and Build runs in a sandbox where the platform supports one.

## Bring your own models

Laplace does not ship a model. It uses the providers and models you configure for Rook. Rook reads the same files as the Pi agent:

| File                            | Purpose                         |
| ------------------------------- | ------------------------------- |
| `~/.pi/agent/models.json`       | Models and provider definitions |
| `~/.pi/agent/auth.json`         | Provider credentials            |
| `~/.pi/agent/mcp.json`          | User-level MCP servers          |
| `.pi/mcp.json` (in the project) | Project-level MCP servers       |

Pick a model from the Rook dock. If no model is configured, the dock prompts you to set one up.

## Network behavior

Laplace sends no telemetry and checks no update endpoint. Network traffic comes from two places only:

- Provider requests that Rook makes when you ask it something
- Commands you run, such as a test suite that calls the network

**Settings → Runtime & diagnostics** shows this and can export a diagnostic report with credentials removed.

## Next

Read [The core loop](/getting-started/core-loop/) to see how a change moves from prompt to commit.
