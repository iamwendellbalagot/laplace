import { describe, expect, it } from "vitest";
import {
  buildCodeReviewPrompt,
  buildFixDefectsPrompt,
  buildGuardrailPrompt,
  changesetFromGitDiff,
  changesetFromHunks,
  formatExecutionChecksSummary,
  parseCodeReviewResponse,
} from "./code-review";
import { computeDiffHunks } from "./diff-hunks";

describe("parseCodeReviewResponse", () => {
  it("derives the verdict from verified defects, not the model label", () => {
    const mustFix = JSON.stringify({
      verdict: "good_to_go",
      defects: [
        { severity: "must_fix", file: "src/a.ts", line: 4, title: "Bug" },
      ],
    });
    expect(parseCodeReviewResponse(mustFix).verdict).toBe("fix_before_merge");

    const riskOnly = JSON.stringify({
      verdict: "good_to_go",
      defects: [{ severity: "risk", file: "src/a.ts", title: "Edge case" }],
    });
    expect(parseCodeReviewResponse(riskOnly).verdict).toBe("ship_with_caution");

    const clean = JSON.stringify({ verdict: "good_to_go", defects: [] });
    expect(parseCodeReviewResponse(clean).verdict).toBe("good_to_go");
  });

  it("drops defects without a file or title and keeps valid lines only", () => {
    const parts = parseCodeReviewResponse(
      JSON.stringify({
        verdict: "ship_with_caution",
        defects: [
          { severity: "risk", title: "No file" },
          { severity: "risk", file: "a.ts", title: "Bad line", line: 0 },
          { severity: "risk", file: "a.ts", title: "Good", line: 7 },
        ],
      }),
    );
    expect(parts.defects.map((d) => [d.title, d.line])).toEqual([
      ["Bad line", null],
      ["Good", 7],
    ]);
  });

  it("rejects output without a verdict instead of inventing one", () => {
    expect(() => parseCodeReviewResponse("Looks fine to me.")).toThrow(
      "Rook did not return a verdict",
    );
    expect(() => parseCodeReviewResponse('{"verdict":"maybe"}')).toThrow();
  });
});

describe("changeset packing", () => {
  it("skips files with no text hunks and lists the diff's own file paths", () => {
    const hunks = computeDiffHunks("a\n", "a\nb\n");
    const changeset = changesetFromHunks([
      { path: "src/a.ts", hunks },
      { path: "bin.png", hunks: [] },
    ]);
    expect(changeset.fileCount).toBe(1);
    expect(changeset.text).toContain("=== FILE src/a.ts ===");
    expect(changeset.text).not.toContain("bin.png");
    expect(changeset.omittedPaths).toEqual([]);
  });

  it("splits a git diff per file and reports paths that do not fit the budget", () => {
    const small = "diff --git a/src/a.ts b/src/a.ts\n+one";
    const huge = `diff --git a/src/big.ts b/src/big.ts\n+${"x".repeat(60_000)}`;
    const changeset = changesetFromGitDiff(`${small}\n${huge}`);
    expect(changeset.fileCount).toBe(1);
    expect(changeset.omittedPaths).toEqual(["src/big.ts"]);
  });

  it("formats deterministic check evidence and builds fix/guardrail prompts", () => {
    const summary = formatExecutionChecksSummary([
      {
        id: "e1",
        projectId: "/repo",
        changeId: null,
        program: "pnpm",
        args: ["typecheck"],
        sourceDigest: "abcdef123456",
        files: [],
        status: "passed",
        exitCode: 0,
        output: "",
        startedAt: 20,
        finishedAt: 21,
      },
      {
        id: "e2",
        projectId: "/repo",
        changeId: null,
        program: "pnpm",
        args: ["test"],
        sourceDigest: "abcdef123456",
        files: [],
        status: "failed",
        exitCode: 1,
        output: "FAIL src/a.test.ts\nAssertionError: expected 1 to be 2",
        startedAt: 10,
        finishedAt: 11,
      },
    ]);
    expect(summary).toContain("pnpm typecheck: passed exit=0 digest=abcdef12");
    expect(summary).toContain("pnpm test: failed exit=1 digest=abcdef12");
    expect(summary).toContain("AssertionError");

    const prompt = buildCodeReviewPrompt("Working tree", {
      text: "diff",
      fileCount: 1,
      omittedPaths: [],
      checksSummary: summary,
    });
    expect(prompt).toContain("=== DETERMINISTIC VERIFICATION EVIDENCE ===");
    expect(prompt).toContain("pnpm typecheck: passed");

    const defect = {
      severity: "must_fix" as const,
      filePath: "src/a.ts",
      line: 12,
      title: "Missing null check",
      detail: "Crashes when empty",
      fix: "Return early",
    };
    expect(buildFixDefectsPrompt("Working tree", [defect])).toContain(
      "[MUST FIX] Missing null check (src/a.ts:12)",
    );
    expect(buildGuardrailPrompt(defect, "recipe")).toContain(
      ".laplace/recipes.toml",
    );
    expect(buildGuardrailPrompt(defect, "permission")).toContain(
      ".rook/permissions.json",
    );
    expect(buildGuardrailPrompt(defect, "skill")).toContain(".rook/skills/");
  });
});
