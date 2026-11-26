import { describe, expect, it } from "vitest";
import {
  buildXRayPrompt,
  checkRookModelAvailability,
  classifyXRayRuntimeError,
  computeContentHash,
  findActiveBlockForLine,
  parseXRayResponse,
} from "./file-xray";

describe("file-xray helpers", () => {
  it("computes deterministic hashes that detect edits", () => {
    const a = computeContentHash("const x = 1;\n");
    const b = computeContentHash("const x = 1;\n");
    const c = computeContentHash("const x = 2;\n");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("prefixes 1-based line numbers and tracks truncation on oversized files", () => {
    const small = buildXRayPrompt("src/a.ts", "const a = 1;\nconst b = 2;");
    expect(small.truncated).toBe(false);
    expect(small.totalLines).toBe(2);
    expect(small.includedLines).toBe(2);
    expect(small.prompt).toContain("1: const a = 1;");
    expect(small.prompt).toContain("2: const b = 2;");

    const bigLines = Array.from(
      { length: 900 },
      (_, idx) => `export const line${idx} = "${"x".repeat(80)}";`,
    ).join("\n");
    const big = buildXRayPrompt("src/big.ts", bigLines);
    expect(big.truncated).toBe(true);
    expect(big.totalLines).toBe(900);
    expect(big.includedLines).toBeLessThan(900);
    expect(big.prompt.length).toBeLessThan(55_000);
  });

  it("parses fenced JSON, clamps ranges, sorts blocks, and falls back for prose", () => {
    const parsed = parseXRayResponse(
      [
        "Here is the summary:",
        "```json",
        JSON.stringify({
          summary: "Handles widget state and IPC sync.",
          blocks: [
            {
              title: "IPC Sync",
              startLine: 20,
              endLine: 999,
              kind: "io",
              summary: "Persists changes.",
            },
            {
              title: "Setup",
              startLine: 0,
              endLine: 10,
              kind: "setup",
              summary: "Imports and constants.",
            },
          ],
        }),
        "```",
      ].join("\n"),
      {
        filePath: "src/widget.ts",
        contentHash: "abc:10",
        modelName: "Claude Sonnet",
        truncated: false,
        totalLines: 45,
        includedLines: 45,
      },
    );

    expect(parsed.summary).toBe("Handles widget state and IPC sync.");
    expect(parsed.blocks).toHaveLength(2);
    expect(parsed.blocks[0]).toMatchObject({
      title: "Setup",
      startLine: 1,
      endLine: 10,
      kind: "setup",
    });
    expect(parsed.blocks[1]).toMatchObject({
      title: "IPC Sync",
      startLine: 20,
      endLine: 45,
      kind: "io",
    });

    const fallback = parseXRayResponse("This file exports math helpers.", {
      filePath: "src/math.ts",
      contentHash: "def:5",
      modelName: null,
      truncated: false,
      totalLines: 12,
      includedLines: 12,
    });
    expect(fallback.blocks).toHaveLength(1);
    expect(fallback.blocks[0].startLine).toBe(1);
    expect(fallback.blocks[0].endLine).toBe(12);
    expect(fallback.summary).toContain("math helpers");
  });

  it("detects missing or unconfigured models and classifies runtime auth errors", () => {
    expect(checkRookModelAvailability(null, [])?.kind).toBe("no_model");

    const unconfigured = checkRookModelAvailability(
      {
        provider: "anthropic",
        id: "claude",
        name: "Claude",
        configured: false,
      },
      [
        {
          id: "anthropic",
          name: "Anthropic",
          configured: false,
          source: "provider",
          authMethods: [],
          missingEnvironmentVariables: ["ANTHROPIC_API_KEY"],
        },
      ],
    );
    expect(unconfigured?.kind).toBe("provider_unconfigured");
    expect(unconfigured?.message).toContain("ANTHROPIC_API_KEY");

    expect(
      checkRookModelAvailability(
        {
          provider: "anthropic",
          id: "claude",
          name: "Claude",
          configured: true,
        },
        [
          {
            id: "anthropic",
            name: "Anthropic",
            configured: true,
            source: "provider",
            authMethods: [],
          },
        ],
      ),
    ).toBeNull();

    expect(
      classifyXRayRuntimeError("Missing API key for provider anthropic").kind,
    ).toBe("provider_unconfigured");
    expect(classifyXRayRuntimeError("No model selected").kind).toBe("no_model");
    expect(classifyXRayRuntimeError("Socket closed unexpectedly").kind).toBe(
      "runtime",
    );
  });

  it("picks the narrowest enclosing block for a cursor line", () => {
    const blocks = [
      {
        id: "outer",
        title: "Module",
        startLine: 1,
        endLine: 50,
        kind: "logic" as const,
        summary: "Outer",
      },
      {
        id: "inner",
        title: "Helper",
        startLine: 12,
        endLine: 22,
        kind: "logic" as const,
        summary: "Inner",
      },
    ];
    expect(findActiveBlockForLine(blocks, 15)).toBe("inner");
    expect(findActiveBlockForLine(blocks, 40)).toBe("outer");
    expect(findActiveBlockForLine(blocks, 60)).toBeNull();
  });
});
