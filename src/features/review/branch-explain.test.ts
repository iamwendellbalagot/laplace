import { describe, expect, it } from "vitest";
import {
  buildAskAboutStopPrompt,
  buildStorySynthesisPrompt,
  joinBranchExplain,
  mergeBranchExplain,
  parseBranchExplainResponse,
  parseStoryResponse,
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
  it("numbers each block with its lines, current code, and removed code", () => {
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
    expect(batch.blockRanges).toEqual({
      "src/auth.ts": [{ name: "ok", startLine: 1, endLine: 3 }],
    });
    expect(plan.omittedPaths).toEqual([]);
  });

  it("asks for block explanations only in file-scoped requests", () => {
    const [batch] = planFor(false).batches;

    expect(batch.full).toBe(false);
    expect(batch.prompt).not.toContain('"overview"');
    expect(batch.prompt).toContain('"explanation"');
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

    expect(plan.batches).toHaveLength(10);
    expect(plan.omittedPaths.length).toBeGreaterThan(0);
  });
});

describe("planBranchExplain prompt size", () => {
  it("sends changed lines with context and collapses the unchanged ones", () => {
    const body = Array.from(
      { length: 40 },
      (_, i) => `  const x${i} = ${i};`,
    ).join("\n");
    const original = `export function big() {\n${body}\n}\n`;
    const modified = original.replace("const x20 = 20;", "const x20 = 99;");
    const [batch] = planBranchExplain({
      baseRef: "main",
      headRef: "feature",
      files: [
        {
          path: "src/big.ts",
          status: "modified",
          addedLines: 1,
          removedLines: 1,
        },
      ],
      sources: [{ path: "src/big.ts", original, modified }],
      full: false,
    }).batches;

    expect(batch.prompt).toContain("const x20 = 99;");
    expect(batch.prompt).toMatch(/\.\.\. \d+ unchanged lines/);
    expect(batch.prompt).not.toContain("const x0 = 0;");
  });

  it("gives follow-up requests a file count instead of the full file list", () => {
    const [full, followUp] = planBranchExplain({
      baseRef: "main",
      headRef: "feature",
      files,
      sources: [
        ...sources,
        ...Array.from({ length: 40 }, (_, i) => wideFile(i, "b")),
      ],
      full: true,
    }).batches;

    expect(full.prompt).toContain("Changed files (");
    expect(followUp).toBeDefined();
    expect(followUp.prompt).not.toContain("Changed files (");
    expect(followUp.prompt).toContain(
      "This request covers only the blocks below.",
    );
  });
});

describe("parseBranchExplainResponse", () => {
  it("maps stop explanations to their block ranges and keeps only valid entries", () => {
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
                title: "Returns the guard result",
                explanation: "Callers receive the result of the guard.",
                beforeAfter: "Callers now get a rejection.",
              },
              { block: 5, title: "Out of range", explanation: "x" },
              { block: 0, title: "Duplicate", explanation: "y" },
              { block: 0, title: "No text", explanation: "   " },
            ],
          },
          {
            path: "src/ui.tsx",
            blocks: [{ block: 0, title: "Not requested", explanation: "z" }],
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
          title: "Returns the guard result",
          explanation: "Callers receive the result of the guard.",
          beforeAfter: "Callers now get a rejection.",
          startLine: 1,
          endLine: 3,
        },
      ],
    });
    expect(result.explainedPaths).toEqual(["src/auth.ts"]);
  });

  it("uses the derived name as the title when Rook gives none", () => {
    const result = parseBranchExplainResponse({
      rawText: JSON.stringify({
        files: [
          {
            path: "src/auth.ts",
            blocks: [{ block: 0, explanation: "Checks the flag." }],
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
        title: "ok",
        explanation: "Checks the flag.",
        beforeAfter: null,
        startLine: 1,
        endLine: 3,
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
  it("combines stops from separate requests for the same file", () => {
    const plan = planFor(false, [twoBlockSource]).batches[0];
    expect(plan.blockRanges["src/two.ts"]).toEqual([
      { name: "a", startLine: 1, endLine: 3 },
      { name: "b", startLine: 5, endLine: 7 },
    ]);

    const parse = (block: number, title: string, createdAt: number) =>
      parseBranchExplainResponse({
        rawText: JSON.stringify({
          files: [
            {
              path: "src/two.ts",
              blocks: [{ block, title, explanation: `${title} text.` }],
            },
          ],
        }),
        files,
        plan,
        modelName: null,
        createdAt,
      });

    const joined = joinBranchExplain(parse(0, "A", 1), parse(1, "B", 2));

    expect(joined.blocksByPath["src/two.ts"].map((b) => b.index)).toEqual([
      0, 1,
    ]);
    expect(joined.blocksByPath["src/two.ts"][1]).toMatchObject({
      title: "B",
      startLine: 5,
    });
    expect(joined.createdAt).toBe(2);
  });

  it("keeps the branch overview and replaces stops for re-explained files", () => {
    const previous = parseBranchExplainResponse({
      rawText: JSON.stringify({
        overview: "Branch overview.",
        chapters: [{ title: "Auth", files: ["src/auth.ts"] }],
        files: [
          {
            path: "src/auth.ts",
            blocks: [{ block: 0, title: "Old", explanation: "Old text." }],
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
            blocks: [{ block: 0, title: "New", explanation: "New text." }],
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
      expect.objectContaining({ title: "New", explanation: "New text." }),
    ]);
    expect(merged.createdAt).toBe(2);
  });
});

describe("buildAskAboutStopPrompt", () => {
  it("names the stop, its lines, and asks for a read-only check", () => {
    const prompt = buildAskAboutStopPrompt({
      baseRef: "main",
      headRef: "feature",
      path: "src/auth.ts",
      startLine: 1,
      endLine: 3,
      title: "Returns the guard result",
      explanation: "Callers receive the result of the guard.",
      beforeAfter: "Callers now get a rejection.",
    });

    expect(prompt).toContain('"feature" compared with "main"');
    expect(prompt).toContain("src/auth.ts L1-L3: Returns the guard result");
    expect(prompt).toContain("What changed: Callers now get a rejection.");
    expect(prompt).toContain("Do not edit any files.");
  });
});

describe("reply recovery and batch size", () => {
  it("keeps the complete blocks from a reply cut off mid-JSON", () => {
    const cut =
      '{"overview":"Adds a guard.","files":[{"path":"src/two.ts","blocks":[{"block":0,"title":"A","explanation":"A explained."},{"block":1,"title":"B","explanation":"B exp';
    const result = parseBranchExplainResponse({
      rawText: cut,
      files,
      plan: planFor(true, [twoBlockSource]).batches[0],
      modelName: null,
      createdAt: 1,
    });

    expect(result.overview).toBe("Adds a guard.");
    expect(result.blocksByPath["src/two.ts"]).toEqual([
      expect.objectContaining({ index: 0, explanation: "A explained." }),
    ]);
  });

  it("never puts more than 18 blocks in one request", () => {
    const many: BranchExplainSource[] = Array.from({ length: 40 }, (_, i) => ({
      path: `src/m${i}.ts`,
      original: "",
      modified: `export const a${i} = 1;\n`,
    }));
    const plan = planFor(true, many);

    for (const batch of plan.batches) {
      const blocks = batch.explainedPaths.reduce(
        (sum, path) => sum + (batch.blockRanges[path]?.length ?? 0),
        0,
      );
      expect(blocks).toBeLessThanOrEqual(18);
    }
  });
});

describe("story start and end", () => {
  it("reads where the story starts and ends from a full reply", () => {
    const result = parseBranchExplainResponse({
      rawText: JSON.stringify({
        overview: "Adds a guard.",
        ending: "Every header is checked before use.",
        chapters: [],
        files: [],
      }),
      files,
      plan: planFor(true).batches[0],
      modelName: null,
      createdAt: 1,
    });

    expect(result.overview).toBe("Adds a guard.");
    expect(result.ending).toBe("Every header is checked before use.");
  });

  it("leaves the ending empty for file-scoped replies", () => {
    const result = parseBranchExplainResponse({
      rawText: JSON.stringify({
        ending: "Ignored.",
        files: [],
      }),
      files,
      plan: planFor(false).batches[0],
      modelName: null,
      createdAt: 1,
    });

    expect(result.ending).toBe("");
  });

  it("reads the wrap-up reply and puts unclaimed files in Other changes", () => {
    const story = parseStoryResponse({
      rawText:
        '```json\n{"overview":" Starts here. ","ending":"Ends here.","chapters":[{"title":"Auth","files":["src/auth.ts","src/unknown.ts"]}]}\n```',
      files,
    });

    expect(story).toEqual({
      overview: "Starts here.",
      ending: "Ends here.",
      chapters: [
        { title: "Auth", files: ["src/auth.ts"] },
        { title: "Other changes", files: ["src/ui.tsx", "src/ghost.ts"] },
      ],
    });
  });

  it("rejects a wrap-up reply with neither a start nor an end", () => {
    expect(() =>
      parseStoryResponse({ rawText: '{"chapters":[]}', files }),
    ).toThrow("unreadable branch explanation");
  });

  it("keeps the wrap-up prompt under the byte limit for a large branch", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      path: `src/module${i}.ts`,
      status: "modified",
      addedLines: 3,
      removedLines: 1,
    }));
    const blocksByPath = Object.fromEntries(
      many.map((file, i) => [
        file.path,
        [
          {
            index: 0,
            title: `Stop ${i}`,
            explanation: "Explains the change. ".repeat(40),
            beforeAfter: null,
            startLine: 1,
            endLine: 2,
          },
        ],
      ]),
    );

    const prompt = buildStorySynthesisPrompt({
      baseRef: "main",
      headRef: "feature",
      files: many,
      blocksByPath,
    });

    expect(bytes(prompt)).toBeLessThan(64_000);
    expect(prompt).toContain("...and 80 more stops");
    expect(prompt).toContain("Explained stops:");
  });
});
