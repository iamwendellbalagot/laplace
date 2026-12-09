import { describe, expect, it } from "vitest";
import {
  joinBranchExplain,
  mergeBranchExplain,
  parseBranchExplainResponse,
  planBranchExplain,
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

const twoBlockSource: BranchExplainSource = {
  path: "src/two.ts",
  original:
    "export function a() {\n  return 1;\n}\n\nexport function b() {\n  return 2;\n}\n",
  modified:
    "export function a() {\n  return 10;\n}\n\nexport function b() {\n  return 20;\n}\n",
};

function planFor(full: boolean, input = sources) {
  return planBranchExplain({
    baseRef: "main",
    headRef: "feature",
    files,
    sources: input,
    full,
  });
}

function wideFile(i: number, fill: string): BranchExplainSource {
  const body = Array.from(
    { length: 60 },
    (_, k) => `  const v${k} = "${fill.repeat(240)}";`,
  ).join("\n");
  return {
    path: `src/wide${i}.ts`,
    original: `export function wide${i}() {\n${body.replaceAll(fill, "a")}\n}\n`,
    modified: `export function wide${i}() {\n${body}\n}\n`,
  };
}

function bytes(text: string) {
  return new TextEncoder().encode(text).length;
}

describe("planBranchExplain", () => {
  it("numbers each logic block with its lines, current code, and removed code", () => {
    const plan = planFor(true);
    const [batch] = plan.batches;

    expect(batch.full).toBe(true);
    expect(batch.prompt).toContain("Changed files (3 total, +42/-13):");
    expect(batch.prompt).toContain("- src/ui.tsx (added, +30/-0)");
    expect(batch.prompt).toContain("=== FILE src/auth.ts ===");
    expect(batch.prompt).toContain("[BLOCK 0] L1-L3 · export function ok() {");
    expect(batch.prompt).toContain("2:   return false;");
    expect(batch.prompt).toContain("Removed from base:\n-   return true;");
    expect(batch.prompt).toContain("Do not invoke any tools");
    expect(batch.explainedPaths).toEqual(["src/auth.ts"]);
    expect(batch.blockCountByPath).toEqual({ "src/auth.ts": 1 });
    expect(plan.omittedPaths).toEqual([]);
  });

  it("asks for block explanations only in file-scoped requests", () => {
    const [batch] = planFor(false).batches;

    expect(batch.full).toBe(false);
    expect(batch.prompt).not.toContain('"overview"');
    expect(batch.prompt).toContain('"why"');
  });

  it("keeps every request under the prompt byte limit and covers all files", () => {
    const large = Array.from({ length: 10 }, (_, i) => wideFile(i, "b"));
    const plan = planFor(true, large);

    expect(plan.batches.length).toBeGreaterThan(1);
    for (const batch of plan.batches) {
      expect(bytes(batch.prompt)).toBeLessThan(64_000);
    }
    const covered = new Set(plan.batches.flatMap((b) => b.explainedPaths));
    expect(covered.size).toBe(10);
    expect(plan.omittedPaths).toEqual([]);
  });

  it("caps the number of requests and reports files beyond the cap", () => {
    const huge = Array.from({ length: 60 }, (_, i) => wideFile(i, "b"));
    const plan = planFor(true, huge);

    expect(plan.batches).toHaveLength(6);
    expect(plan.omittedPaths.length).toBeGreaterThan(0);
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
      plan: planFor(true).batches[0],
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
      plan: planFor(false).batches[0],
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
        plan: planFor(true).batches[0],
        modelName: null,
        createdAt: 1,
      }),
    ).toThrow("unreadable branch explanation");
  });
});

describe("joinBranchExplain and mergeBranchExplain", () => {
  it("combines blocks from separate requests for the same file", () => {
    const plan = planFor(false, [twoBlockSource]).batches[0];
    expect(plan.blockCountByPath).toEqual({ "src/two.ts": 2 });

    const first = parseBranchExplainResponse({
      rawText: JSON.stringify({
        files: [
          {
            path: "src/two.ts",
            blocks: [{ block: 0, kind: "function", why: "A.", how: "A." }],
          },
        ],
      }),
      files,
      plan,
      modelName: null,
      createdAt: 1,
    });
    const second = parseBranchExplainResponse({
      rawText: JSON.stringify({
        files: [
          {
            path: "src/two.ts",
            blocks: [{ block: 1, kind: "function", why: "B.", how: "B." }],
          },
        ],
      }),
      files,
      plan,
      modelName: null,
      createdAt: 2,
    });

    const joined = joinBranchExplain(first, second);

    expect(joined.blocksByPath["src/two.ts"].map((b) => b.index)).toEqual([
      0, 1,
    ]);
    expect(joined.createdAt).toBe(2);
  });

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
      plan: planFor(true).batches[0],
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
      plan: planFor(false).batches[0],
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
