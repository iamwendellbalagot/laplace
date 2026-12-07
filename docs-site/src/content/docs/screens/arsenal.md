---
title: Arsenal
description: Manage Rook's skills, draft new ones, and connect MCP servers with live status and sign-in.
---

<p class="hud-kicker">DOC-04.3 // SCREEN // ARSENAL ⊕</p>

**Arsenal** holds everything that extends Rook: skills, and MCP servers that give it access to outside tools.

## Skills

Skills are reusable instructions that Rook loads when a task matches them. Laplace reads them from two places, in this order of precedence:

1. `.rook/skills/` in the project
2. `~/.rook/skills/` in your home folder

Laplace lists each skill with its source and a digest, so you can see which copy is in effect. Reading skills never runs them.

**Skill Drafter** (SkillForge) writes a new skill from a short description. Review the draft before you save it, since a skill changes how Rook behaves on every task that matches it.

## MCP Bus

The MCP Bus lists the MCP servers configured for the project and their live state. The state comes from the Rook session open in the workspace.

- **Sign in ↗** opens the server's browser sign-in flow. The sign-in URL comes from Rook's own OAuth flow.
- **Sign out** ends the sign-in for that server.
- **Reconnect** restarts the connection.

In **Ask** mode, Rook asks for approval on each MCP call. The permission card names the server that is about to be called.

Laplace includes a preset for Atlassian at `https://mcp.atlassian.com/v2/mcp`. The v1 endpoint is deprecated and will be removed on 2027-03-01, so use the v2 endpoint.

:::note[Not in this release]
Editing environment variables and headers for an MCP server is not available yet. Edit the server configuration file directly. The exposure selector is not available yet either.
:::

## Deep Review and MCP

Deep Review in [Defense](/screens/defense/) runs in an isolated session. It never gets MCP tools.

## Next

Review findings in [Defense](/screens/defense/).
