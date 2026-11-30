import type {
  CapabilityExternalSkillSummary,
  CapabilityMcpServerSummary,
  CapabilitySkillSummary,
  McpRuntimeAction,
  McpRuntimeServer,
  McpRuntimeStatus,
  RookParityItem,
} from "../../services/contracts";

export interface CapabilityStatePill {
  dimension: "Configured" | "Enabled" | "Connected" | "Authorized";
  value: string;
  tone: "passed" | "failed" | "stale" | "inconclusive";
}

export function mcpStatePills(
  server: CapabilityMcpServerSummary,
  runtime?: McpRuntimeStatus,
): CapabilityStatePill[] {
  const entry = runtime?.servers.find((item) => item.name === server.name);
  return [
    {
      dimension: "Configured",
      value: server.configured === "valid" ? "Valid" : "Invalid",
      tone: server.configured === "valid" ? "passed" : "failed",
    },
    {
      dimension: "Enabled",
      value: server.enabled
        ? "Enabled"
        : server.connectionStatus === "untrusted_project"
          ? "Blocked (untrusted)"
          : "Disabled",
      tone: server.enabled ? "passed" : "stale",
    },
    {
      dimension: "Connected",
      ...mcpConnectionState(runtime, entry),
    },
    {
      dimension: "Authorized",
      value: "Approval required",
      tone: "stale",
    },
  ];
}

function mcpConnectionState(
  runtime: McpRuntimeStatus | undefined,
  entry: McpRuntimeServer | undefined,
): Pick<CapabilityStatePill, "value" | "tone"> {
  if (!runtime?.live) return { value: "Not connected", tone: "inconclusive" };
  if (!entry) return { value: "Not started", tone: "inconclusive" };
  switch (entry.state) {
    case "connected":
      return {
        value:
          entry.toolCount === null
            ? "Connected"
            : `Connected · ${entry.toolCount} tools`,
        tone: "passed",
      };
    case "needs-auth":
      return { value: "Needs sign-in", tone: "stale" };
    case "disabled":
      return { value: "Disabled", tone: "stale" };
    case "disconnected":
      return { value: "Idle · reconnects on call", tone: "inconclusive" };
    default:
      return entry.error
        ? { value: "Failed", tone: "failed" }
        : { value: entry.state, tone: "inconclusive" };
  }
}

export function mcpRuntimeActions(
  runtime: McpRuntimeStatus | undefined,
  entry: McpRuntimeServer | undefined,
): McpRuntimeAction[] {
  if (!runtime?.live || !entry) return [];
  switch (entry.state) {
    case "needs-auth":
      return ["login"];
    case "connected":
      return ["reconnect", "logout"];
    case "disabled":
      return [];
    default:
      return ["login", "reconnect"];
  }
}

export function parityStatusLabel(status: RookParityItem["status"]): string {
  switch (status) {
    case "native":
      return "Native";
    case "terminal_handoff":
      return "Rook Terminal";
    case "blocked_protocol":
      return "Blocked by protocol";
    default:
      return status;
  }
}

export function capabilityMonogram(name: string): string {
  const clean = name.trim();
  return clean ? clean[0].toUpperCase() : "?";
}

export type ScopeFilter = "all" | "project" | "global" | "alerts";

export function skillKey(
  skill: Pick<CapabilitySkillSummary, "scope" | "name">,
) {
  return `${skill.scope}:${skill.name}`;
}

/** Lowercase folder slug accepted by the backend (`^[a-z0-9][a-z0-9_-]{0,63}$`). */
export function slugifySkill(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .slice(0, 64);
}

export function isValidSkillSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(slug);
}

export function buildSkillMarkdown(input: {
  name: string;
  description: string;
  body: string;
}): string {
  const line = (v: string) => v.replace(/\s+/g, " ").trim();
  return `---\nname: ${line(input.name)}\ndescription: ${line(input.description)}\n---\n\n${input.body.trim()}\n`;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;

export function readFrontmatterField(content: string, key: string): string {
  const block = FRONTMATTER.exec(content)?.[1];
  if (!block) return "";
  const lines = block.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (at < 0) return "";
  const first = lines[at].slice(key.length + 1).trim();
  if (first !== ">" && first !== "|" && first !== ">-" && first !== "|-") {
    return first.replace(/^["']|["']$/g, "");
  }
  const folded: string[] = [];
  for (let i = at + 1; i < lines.length && /^[ \t]+/.test(lines[i]); i += 1) {
    folded.push(lines[i].trim());
  }
  return folded.join(" ");
}

/** Rewrites one frontmatter key, dropping its old indented continuation lines. */
export function setFrontmatterField(
  content: string,
  key: string,
  value: string,
): string {
  const clean = value.replace(/\s+/g, " ").trim();
  const match = FRONTMATTER.exec(content);
  if (!match) return `---\n${key}: ${clean}\n---\n\n${content}`;
  const lines = match[1].split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (at < 0) {
    lines.push(`${key}: ${clean}`);
  } else {
    let end = at + 1;
    while (end < lines.length && /^[ \t]+/.test(lines[end])) end += 1;
    lines.splice(at, end - at, `${key}: ${clean}`);
  }
  return `---\n${lines.join("\n")}\n---${content.slice(match[0].length)}`;
}

export interface SkillTemplate {
  id: string;
  label: string;
  description: string;
  body: string;
}

export const SKILL_TEMPLATES: SkillTemplate[] = [
  {
    id: "review",
    label: "Code review",
    description: "Review diffs for bugs, risk, and missing tests.",
    body: "# Code review\n\n1. Read the diff before the surrounding files.\n2. Report bugs and regressions first, ordered by severity.\n3. Name the missing test for each risk.\n4. Do not restyle code that was not changed.",
  },
  {
    id: "triage",
    label: "Bug triage",
    description: "Reproduce a bug and find the root cause before fixing.",
    body: "# Bug triage\n\n1. Reproduce the failure and quote the exact error.\n2. Find the smallest cause; grep every caller before editing.\n3. Fix the root cause once, in shared code.\n4. Add one regression test.",
  },
  {
    id: "release",
    label: "Release gate",
    description: "Checklist to run before tagging a release.",
    body: "# Release gate\n\n- [ ] Tests and type checks pass\n- [ ] Changelog updated\n- [ ] Version bumped\n- [ ] No debug code or secrets in the diff",
  },
  {
    id: "blank",
    label: "Blank",
    description: "",
    body: "# Instructions\n\nDescribe when Rook should use this skill and the steps it must follow.",
  },
];

export interface McpPreset {
  id: string;
  label: string;
  transport: "stdio" | "http";
  name: string;
  command: string;
  args: string;
  url: string;
}

export const MCP_PRESETS: McpPreset[] = [
  {
    id: "filesystem",
    label: "Filesystem",
    transport: "stdio",
    name: "filesystem",
    command: "npx",
    args: "-y @modelcontextprotocol/server-filesystem .",
    url: "",
  },
  {
    id: "github",
    label: "GitHub",
    transport: "stdio",
    name: "github",
    command: "npx",
    args: "-y @modelcontextprotocol/server-github",
    url: "",
  },
  {
    id: "fetch",
    label: "Fetch",
    transport: "stdio",
    name: "fetch",
    command: "uvx",
    args: "mcp-server-fetch",
    url: "",
  },
  {
    id: "atlassian",
    label: "Atlassian",
    transport: "http",
    name: "atlassian",
    command: "",
    args: "",
    url: "https://mcp.atlassian.com/v2/mcp",
  },
];

function matchesQuery(query: string, ...fields: string[]): boolean {
  const q = query.trim().toLowerCase();
  return !q || fields.some((f) => f.toLowerCase().includes(q));
}

export function filterSkills(
  skills: CapabilitySkillSummary[],
  query: string,
  scope: ScopeFilter,
): CapabilitySkillSummary[] {
  return skills.filter((s) => {
    if (scope === "project" || scope === "global") {
      if (s.scope !== scope) return false;
    }
    if (scope === "alerts" && s.precedence !== "shadowed") return false;
    return matchesQuery(query, s.name, s.description);
  });
}

export function filterMcpServers(
  servers: CapabilityMcpServerSummary[],
  query: string,
  scope: ScopeFilter,
): CapabilityMcpServerSummary[] {
  return servers.filter((s) => {
    if (scope === "project" || scope === "global") {
      if (s.scope !== scope) return false;
    }
    if (
      scope === "alerts" &&
      s.configured === "valid" &&
      s.binaryAvailable !== false
    ) {
      return false;
    }
    return matchesQuery(query, s.name, s.target);
  });
}

export function buildSkillTestPrompt(name: string): string {
  return `Use the "${name}" skill on the current task. Start by stating which steps of the skill you will follow, then apply them.`;
}

export function buildSkillDraftPrompt(
  goal: string,
  existingContent?: string,
): string {
  const base = `Draft a concise, high-quality Rook SKILL.md for this goal: ${goal.trim()}`;
  const context =
    existingContent?.trim() &&
    !existingContent.includes("# Instructions\n\nDescribe when Rook should use")
      ? `\n\nExisting draft to refine:\n${existingContent.trim()}`
      : "";
  return `${base}${context}\n\nReturn ONLY the raw SKILL.md content starting with '---' YAML frontmatter (containing 'name' and 'description' keys) followed by markdown instructions with short, imperative steps. No surrounding backticks, no markdown code fence, and no prose explanation.`;
}

export function cleanDraftedSkillMarkdown(raw: string): string {
  let cleaned = raw.trim();
  const fenceMatch = /```(?:markdown|yaml|md)?\r?\n([\s\S]*?)\r?\n```/.exec(
    cleaned,
  );
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  } else if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```[a-zA-Z0-9_-]*\r?\n/, "");
    cleaned = cleaned.replace(/\r?\n```\s*$/, "").trim();
  } else {
    const frontmatterStart = cleaned.indexOf("---");
    if (frontmatterStart > 0) {
      cleaned = cleaned.slice(frontmatterStart).trim();
    }
  }
  return cleaned;
}

export function externalSyncLabel(
  status: CapabilityExternalSkillSummary["syncStatus"],
): string {
  if (status === "synced") return "Synced";
  if (status === "drifted") return "Drifted";
  return "Not in Rook";
}

export function externalSourceLabel(kind: string): string {
  if (kind === "global_agents") return "~/.agents/skills";
  if (kind === "global_pi") return "~/.pi/agent/skills";
  if (kind === "project_agents") return ".agents/skills";
  return kind;
}

/** Why an MCP server cannot be safely edited in the form, if it cannot. */
export function mcpEditBlockReason(
  server: CapabilityMcpServerSummary,
): string | undefined {
  if (server.transport === "stdio") {
    const args = server.args ?? [];
    if (args.some((a) => a.includes("[redacted]"))) {
      return "Arguments contain secrets that Laplace hides. Edit mcp.json directly.";
    }
    if (args.some((a) => /\s/.test(a))) {
      return "An argument contains spaces. Edit mcp.json directly.";
    }
    return undefined;
  }
  if (server.transport === "http" && !server.target.startsWith("[invalid")) {
    return undefined;
  }
  return "Configuration is invalid. Edit mcp.json directly.";
}
