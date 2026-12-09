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
    original: "const ok = true;\n",
    modified: "const ok = false;\n",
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
  it("numbers each diff block and lists every changed file", () => {
    const plan = fullPlan();

    expect(plan.prompt).toContain("Changed files (3 total, +42/-13):");
    expect(plan.prompt).toContain("- src/ui.tsx (added, +30/-0)");
    expect(plan.prompt).toContain("=== FILE src/auth.ts ===");
    expect(plan.prompt).toContain("[BLOCK 0] @@");
    expect(plan.prompt).toContain("- const ok = true;");
    expect(plan.prompt).toContain("+ 1: const ok = false;");
    expect(plan.prompt).toContain("Do not invoke any tools");
    expect(plan.explainedPaths).toEqual(["src/auth.ts"]);
    expect(plan.hunkCountByPath).toEqual({ "src/auth.ts": 1 });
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
    expect(plan.prompt).toContain('"blocks"');
  });

  it("keeps the request inside the budget and reports files that did not fit", () => {
    const large: BranchExplainSource[] = Array.from({ length: 40 }, (_, i) => ({
      path: `src/big${i}.ts`,
      original: `${"a".repeat(3000)}\n`,
      modified: `${"b".repeat(3000)}\n`,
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
  it("maps block explanations to their hunks and keeps only valid entries", () => {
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
                hunkIndex: 0,
                title: "Guard token",
                explanation: "Checks the token before use.",
              },
              { hunkIndex: 5, title: "Out of range", explanation: "x" },
              { hunkIndex: 0, title: "Duplicate", explanation: "y" },
            ],
          },
          {
            path: "src/ui.tsx",
            blocks: [
              { hunkIndex: 0, title: "Not requested", explanation: "z" },
            ],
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
          hunkIndex: 0,
          title: "Guard token",
          explanation: "Checks the token before use.",
        },
      ],
    });
    expect(result.explainedPaths).toEqual(["src/auth.ts"]);
  });

  it("reads file-scoped replies without chapters", () => {
    const plan = buildBranchExplainPrompt({
      baseRef: "main",
      headRef: "feature",
      files,
      sources,
      full: false,
    });
    const result = parseBranchExplainResponse({
      rawText: JSON.stringify({
        files: [
          {
            path: "src/auth.ts",
            blocks: [
              { hunkIndex: 0, title: "Guard", explanation: "Checks token." },
            ],
          },
        ],
      }),
      files,
      plan,
      full: false,
      modelName: null,
      createdAt: 1,
    });

    expect(result.overview).toBe("");
    expect(result.chapters).toEqual([]);
    expect(result.blocksByPath["src/auth.ts"]).toHaveLength(1);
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
            blocks: [{ hunkIndex: 0, title: "Old", explanation: "Old text." }],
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
            blocks: [{ hunkIndex: 0, title: "New", explanation: "New text." }],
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
      { hunkIndex: 0, title: "New", explanation: "New text." },
    ]);
    expect(merged.createdAt).toBe(2);
  });
});
