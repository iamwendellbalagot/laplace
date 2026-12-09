import { describe, expect, it } from "vitest";
import {
  buildBranchExplainPrompt,
  parseBranchExplainResponse,
} from "./branch-explain";

const files = [
  { path: "src/auth.ts", status: "modified", addedLines: 12, removedLines: 4 },
  { path: "src/ui.tsx", status: "added", addedLines: 30, removedLines: 0 },
  { path: "src/ghost.ts", status: "deleted", addedLines: 0, removedLines: 9 },
];

const changeset = {
  text: "=== FILE src/auth.ts ===\n@@ -1 +1 @@\n- old\n+ new",
  fileCount: 1,
  omittedPaths: ["src/ui.tsx"],
};

describe("buildBranchExplainPrompt", () => {
  it("lists every changed file so files outside the diff budget are still covered", () => {
    const prompt = buildBranchExplainPrompt({
      baseRef: "main",
      headRef: "feature",
      files,
      changeset,
    });

    expect(prompt).toContain("Changed files (3 total, +42/-13):");
    expect(prompt).toContain("- src/ui.tsx (added, +30/-0)");
    expect(prompt).toContain("=== FILE src/auth.ts ===");
    expect(prompt).toContain("Do not invoke any tools");
  });
});

describe("parseBranchExplainResponse", () => {
  it("keeps only manifest paths and groups leftovers under Other changes", () => {
    const rawText = [
      "```json",
      '{"overview":" Adds a header guard. ","chapters":[{"title":"Auth","files":["src/auth.ts","src/missing.ts","src/auth.ts"]}],"files":[{"path":"src/auth.ts","summary":"Guards the header split."},{"path":"src/missing.ts","summary":"ignored"}]}',
      "```",
    ].join("\n");

    const result = parseBranchExplainResponse({
      rawText,
      files,
      modelName: "Claude Sonnet 4",
      changeset,
      createdAt: 1,
    });

    expect(result.overview).toBe("Adds a header guard.");
    expect(result.chapters).toEqual([
      { title: "Auth", files: ["src/auth.ts"] },
      { title: "Other changes", files: ["src/ui.tsx", "src/ghost.ts"] },
    ]);
    expect(result.files).toEqual([
      { path: "src/auth.ts", summary: "Guards the header split." },
      { path: "src/ui.tsx", summary: "No summary returned for this file." },
      { path: "src/ghost.ts", summary: "No summary returned for this file." },
    ]);
    expect(result.omittedPaths).toEqual(["src/ui.tsx"]);
  });

  it("rejects replies that are not a JSON object", () => {
    expect(() =>
      parseBranchExplainResponse({
        rawText: "not json",
        files,
        modelName: null,
        changeset,
        createdAt: 1,
      }),
    ).toThrow("unreadable branch explanation");
  });
});
