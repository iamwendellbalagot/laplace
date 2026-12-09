import { describe, expect, it } from "vitest";
import {
  buildBranchExplainPrompt,
  mergeBranchExplain,
  parseBranchExplainResponse,
  type BranchExplainSource,
} from "./branch-explain";

const files = [
  { path: "src/auth.ts", status: "modified", addedLines: 12, removedLines: 4 },
  { path: "src/ui.tsx", status: "added", addedLines: 30, removedLines: 0 },
  { path: "src/ghost.ts", status: "deleted", addedLines: 0, removedLines: 9 },
];

const sources: BranchExplainSource[] = [
  {
    path: "src/auth.ts",
    original: "export function ok() {\n  return true;\n}\n",
    modified: "export function ok() {\n  return false;\n}\n",
  },
];

function fullPlan() {
  return buildBranchExplainPrompt({
    baseRef: "main",
    headRef: "feature",
    files,
    sources,
    full: true,
  });
}

describe("buildBranchExplainPrompt", () => {
  it("numbers each logic block with its lines, current code, and removed code", () => {
    const plan = fullPlan();

    expect(plan.prompt).toContain("Changed files (3 total, +42/-13):");
    expect(plan.prompt).toContain("- src/ui.tsx (added, +30/-0)");
    expect(plan.prompt).toContain("=== FILE src/auth.ts ===");
    expect(plan.prompt).toContain("[BLOCK 0] L1-L3 · export function ok() {");
    expect(plan.prompt).toContain("2:   return false;");
    expect(plan.prompt).toContain("Removed from base:\n-   return true;");
    expect(plan.prompt).toContain("Do not invoke any tools");
    expect(plan.explainedPaths).toEqual(["src/auth.ts"]);
    expect(plan.blockCountByPath).toEqual({ "src/auth.ts": 1 });
  });

  it("drops the branch overview from file-scoped requests", () => {
    const plan = buildBranchExplainPrompt({
      baseRef: "main",
      headRef: "feature",
      files,
      sources,
      full: false,
    });

    expect(plan.prompt).not.toContain('"overview"');
    expect(plan.prompt).toContain('"why"');
  });

  it("keeps the request inside the budget and reports files that did not fit", () => {
    const large: BranchExplainSource[] = Array.from({ length: 40 }, (_, i) => ({
      path: `src/big${i}.ts`,
      original: `export const v${i} = "${"a".repeat(3000)}";\n`,
      modified: `export const v${i} = "${"b".repeat(3000)}";\n`,
    }));
    const plan = buildBranchExplainPrompt({
      baseRef: "main",
      headRef: "feature",
      files,
      sources: large,
      full: true,
    });

    expect(plan.explainedPaths.length).toBeGreaterThan(0);
    expect(plan.omittedPaths.length).toBeGreaterThan(0);
    expect(plan.prompt.length).toBeLessThan(60_000);
  });
});

describe("parseBranchExplainResponse", () => {
  it("maps logic-block explanations to their blocks and keeps only valid entries", () => {
    const rawText = [
      "```json",
      JSON.stringify({
        overview: " Adds a token guard. ",
        chapters: [
          {
            title: "Auth",
            files: ["src/auth.ts", "src/auth.ts", "src/ghost.ts"],
          },
        ],
        files: [
          {
            path: "src/auth.ts",
            blocks: [
              {
                block: 0,
                kind: "FUNCTION",
                name: "ok()",
                why: "Returns the guard result for callers.",
                how: "Returns false instead of true.",
                beforeAfter: "Callers now get a rejection.",
              },
              { block: 5, kind: "function", why: "out", how: "of range" },
              { block: 0, kind: "function", why: "dup", how: "dup" },
              { block: 0, kind: "function", why: "", how: "" },
            ],
          },
          {
            path: "src/ui.tsx",
            blocks: [{ block: 0, kind: "ui", why: "not requested", how: "x" }],
          },
        ],
      }),
      "```",
    ].join("\n");

    const result = parseBranchExplainResponse({
      rawText,
      files,
      plan: fullPlan(),
      full: true,
      modelName: "Claude Sonnet 4",
      createdAt: 1,
    });

    expect(result.overview).toBe("Adds a token guard.");
    expect(result.chapters).toEqual([
      { title: "Auth", files: ["src/auth.ts", "src/ghost.ts"] },
      { title: "Other changes", files: ["src/ui.tsx"] },
    ]);
    expect(result.blocksByPath).toEqual({
      "src/auth.ts": [
        {
          index: 0,
          kind: "function",
          name: "ok()",
          why: "Returns the guard result for callers.",
          how: "Returns false instead of true.",
          beforeAfter: "Callers now get a rejection.",
        },
      ],
    });
    expect(result.explainedPaths).toEqual(["src/auth.ts"]);
  });

  it("falls back to the logic kind for unknown kinds and no beforeAfter", () => {
    const result = parseBranchExplainResponse({
      rawText: JSON.stringify({
        files: [
          {
            path: "src/auth.ts",
            blocks: [{ block: 0, kind: "mystery", why: "Why.", how: "How." }],
          },
        ],
      }),
      files,
      plan: fullPlan(),
      full: false,
      modelName: null,
      createdAt: 1,
    });

    expect(result.overview).toBe("");
    expect(result.chapters).toEqual([]);
    expect(result.blocksByPath["src/auth.ts"]).toEqual([
      {
        index: 0,
        kind: "logic",
        name: "",
        why: "Why.",
        how: "How.",
        beforeAfter: null,
      },
    ]);
  });

  it("rejects replies without a files array", () => {
    expect(() =>
      parseBranchExplainResponse({
        rawText: '{"overview":"no files"}',
        files,
        plan: fullPlan(),
        full: true,
        modelName: null,
        createdAt: 1,
      }),
    ).toThrow("unreadable branch explanation");
  });
});

describe("mergeBranchExplain", () => {
  it("keeps the branch overview and replaces blocks for re-explained files", () => {
    const previous = parseBranchExplainResponse({
      rawText: JSON.stringify({
        overview: "Branch overview.",
        chapters: [{ title: "Auth", files: ["src/auth.ts"] }],
        files: [
          {
            path: "src/auth.ts",
            blocks: [
              { block: 0, kind: "function", why: "Old why.", how: "Old how." },
            ],
          },
        ],
      }),
      files,
      plan: fullPlan(),
      full: true,
      modelName: null,
      createdAt: 1,
    });
    const next = parseBranchExplainResponse({
      rawText: JSON.stringify({
        files: [
          {
            path: "src/auth.ts",
            blocks: [
              { block: 0, kind: "function", why: "New why.", how: "New how." },
            ],
          },
        ],
      }),
      files,
      plan: buildBranchExplainPrompt({
        baseRef: "main",
        headRef: "feature",
        files,
        sources,
        full: false,
      }),
      full: false,
      modelName: null,
      createdAt: 2,
    });

    const merged = mergeBranchExplain(previous, next);

    expect(merged.overview).toBe("Branch overview.");
    expect(merged.chapters).toEqual(previous.chapters);
    expect(merged.blocksByPath["src/auth.ts"]).toEqual([
      expect.objectContaining({ why: "New why.", how: "New how." }),
    ]);
    expect(merged.createdAt).toBe(2);
  });
});
