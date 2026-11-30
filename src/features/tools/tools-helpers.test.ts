import { describe, expect, it } from "vitest";
import type {
  CapabilityMcpServerSummary,
  McpRuntimeStatus,
} from "../../services/contracts";
import {
  buildSkillDraftPrompt,
  buildSkillMarkdown,
  capabilityMonogram,
  cleanDraftedSkillMarkdown,
  filterMcpServers,
  filterSkills,
  isValidSkillSlug,
  mcpEditBlockReason,
  mcpRuntimeActions,
  mcpStatePills,
  parityStatusLabel,
  readFrontmatterField,
  setFrontmatterField,
  slugifySkill,
} from "./tools-helpers";

describe("tools helpers", () => {
  it("reports configured, enabled, connected, and authorized as four distinct pills", () => {
    const server: CapabilityMcpServerSummary = {
      name: "docs",
      scope: "global",
      sourcePath: "~/.pi/agent/mcp.json",
      overridePath: null,
      transport: "http",
      target: "https://docs.example.com/mcp",
      configured: "valid",
      configEnabled: true,
      enabled: true,
      connected: false,
      connectionStatus: "not_connected",
      connectionNote: "Not connected",
      authorizationPolicy: "approval_required",
      authorizationNote: "Requires approval",
      exposure: "codemode",
      redactedHeaders: ["Authorization (redacted)"],
      errors: [],
    };
    const pills = mcpStatePills(server);
    expect(pills.map((p) => p.dimension)).toEqual([
      "Configured",
      "Enabled",
      "Connected",
      "Authorized",
    ]);
    expect(pills[0].value).toBe("Valid");
    expect(pills[1].value).toBe("Enabled");
    expect(pills[2].value).toBe("Not connected");
    expect(pills[3].value).toBe("Approval required");
  });

  it("reads live MCP runtime state into the connection pill and offers matching actions", () => {
    const server: CapabilityMcpServerSummary = {
      name: "atlassian",
      scope: "global",
      sourcePath: "~/.pi/agent/mcp.json",
      overridePath: null,
      transport: "http",
      target: "https://mcp.atlassian.com/v2/mcp",
      configured: "valid",
      configEnabled: true,
      enabled: true,
      connected: false,
      connectionStatus: "not_connected",
      connectionNote: "Not connected",
      authorizationPolicy: "approval_required",
      authorizationNote: "Requires approval",
      exposure: "codemode",
      redactedHeaders: [],
      errors: [],
    };
    const runtime: McpRuntimeStatus = {
      live: true,
      servers: [
        {
          name: "atlassian",
          state: "needs-auth",
          toolCount: null,
          exposure: "codemode",
          error: null,
        },
      ],
      issues: [],
    };
    const entry = runtime.servers[0];
    expect(mcpStatePills(server, runtime)[2].value).toBe("Needs sign-in");
    expect(mcpRuntimeActions(runtime, entry)).toEqual(["login"]);
    expect(mcpRuntimeActions(undefined, undefined)).toEqual([]);
  });

  it("maps parity labels and monograms cleanly", () => {
    expect(parityStatusLabel("native")).toBe("Native");
    expect(parityStatusLabel("terminal_handoff")).toBe("Rook Terminal");
    expect(parityStatusLabel("blocked_protocol")).toBe("Blocked by protocol");
    expect(capabilityMonogram("auditor")).toBe("A");
  });

  it("slugifies and validates skill folder names", () => {
    expect(slugifySkill("  My Cool Skill! ")).toBe("my-cool-skill");
    expect(isValidSkillSlug("my-cool-skill")).toBe(true);
    expect(isValidSkillSlug("../x")).toBe(false);
    expect(isValidSkillSlug("")).toBe(false);
  });

  it("round-trips frontmatter and keeps unrelated keys", () => {
    const md = buildSkillMarkdown({
      name: "a",
      description: "first",
      body: "# Body",
    });
    expect(readFrontmatterField(md, "name")).toBe("a");
    const next = setFrontmatterField(md, "description", "second  line");
    expect(readFrontmatterField(next, "description")).toBe("second line");
    expect(next.endsWith("# Body\n")).toBe(true);

    const folded =
      "---\nname: z\ndescription: >\n  long text\n  more\nlicense: MIT\n---\nbody";
    expect(readFrontmatterField(folded, "description")).toBe("long text more");
    const edited = setFrontmatterField(folded, "description", "short");
    expect(edited).toBe(
      "---\nname: z\ndescription: short\nlicense: MIT\n---\nbody",
    );
    expect(setFrontmatterField("plain", "name", "n")).toBe(
      "---\nname: n\n---\n\nplain",
    );
  });

  it("filters skills and MCP servers by query, scope, and alerts", () => {
    const skills = [
      {
        name: "alpha",
        description: "x",
        scope: "project",
        precedence: "active",
      },
      {
        name: "beta",
        description: "y",
        scope: "global",
        precedence: "shadowed",
      },
    ] as never[];
    expect(filterSkills(skills, "alp", "all")).toHaveLength(1);
    expect(filterSkills(skills, "", "global")).toHaveLength(1);
    expect(filterSkills(skills, "", "alerts")[0].name).toBe("beta");

    const servers = [
      {
        name: "ok",
        target: "npx",
        scope: "global",
        configured: "valid",
        binaryAvailable: true,
      },
      {
        name: "bad",
        target: "nope",
        scope: "global",
        configured: "valid",
        binaryAvailable: false,
      },
    ] as never[];
    expect(filterMcpServers(servers, "", "alerts")[0].name).toBe("bad");
    expect(filterMcpServers(servers, "npx", "all")).toHaveLength(1);
  });

  it("blocks MCP edits that would write redacted or split arguments", () => {
    const base = { transport: "stdio", target: "npx x", args: ["-y", "x"] };
    expect(mcpEditBlockReason(base as never)).toBeUndefined();
    expect(
      mcpEditBlockReason({ ...base, args: ["--token=[redacted]"] } as never),
    ).toMatch(/secrets/);
    expect(mcpEditBlockReason({ ...base, args: ["a b"] } as never)).toMatch(
      /spaces/,
    );
    expect(
      mcpEditBlockReason({ transport: "http", target: "https://x" } as never),
    ).toBeUndefined();
    expect(
      mcpEditBlockReason({
        transport: "invalid",
        target: "(unconfigured)",
      } as never),
    ).toMatch(/invalid/);
  });

  it("cleans drafted skill markdown and prepares refinement prompts", () => {
    const wrapped = "```markdown\n---\nname: foo\n---\n# Foo\n```";
    expect(cleanDraftedSkillMarkdown(wrapped)).toBe(
      "---\nname: foo\n---\n# Foo",
    );

    const withPreamble =
      "Here is the skill:\n---\nname: bar\ndescription: d\n---\n# Bar";
    expect(cleanDraftedSkillMarkdown(withPreamble)).toBe(
      "---\nname: bar\ndescription: d\n---\n# Bar",
    );

    const promptNew = buildSkillDraftPrompt("test memory leak");
    expect(promptNew).toContain("test memory leak");
    expect(promptNew).toContain("YAML frontmatter");

    const promptRefine = buildSkillDraftPrompt(
      "add steps for heap snapshot",
      "---\nname: mem\n---\n# Mem",
    );
    expect(promptRefine).toContain("add steps for heap snapshot");
    expect(promptRefine).toContain("Existing draft to refine:\n---\nname: mem");
  });
});
