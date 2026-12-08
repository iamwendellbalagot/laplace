import { describe, expect, it } from "vitest";
import {
  buildCodeReviewPrompt,
  buildFixDefectsPrompt,
  buildGuardrailPrompt,
  buildReceiptGuardrailPrompt,
  changesetFromGitDiff,
  changesetFromHunks,
  changesetFromWorktreeSnapshot,
  collectHunkChangeset,
  formatExecutionChecksSummary,
  formatImpactSummary,
  formatReceiptChecksSummary,
  parseCodeReviewResponse,
  shouldTriggerAutoFix,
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
    expect(buildGuardrailPrompt(defect, "playbook")).toContain(
      ".rook/playbooks/",
    );
  });

  it("handles worktree diffs, receipt evidence, failed-receipt guardrails, and bounded 1x auto-fix", () => {
    const wt = changesetFromWorktreeSnapshot({
      worktreePath: "/tmp/wt",
      branch: "candidate/a",
      conflictCount: 0,
      files: [
        {
          path: "src/math.ts",
          status: "M",
          conflictsWithMain: false,
          diff: "@@ -1 +1 @@\n-return a;\n+return a + b;",
        },
        {
          path: "empty.ts",
          status: "M",
          conflictsWithMain: false,
          diff: "   ",
        },
      ],
    });
    expect(wt.fileCount).toBe(1);
    expect(wt.text).toContain("=== FILE src/math.ts ===");
    expect(wt.text).not.toContain("empty.ts");

    const receiptSummary = formatReceiptChecksSummary({
      outcome: "finished",
      verificationStatus: "verified",
      reproducedFailure: true,
      editedFiles: ["src/math.ts"],
      unattributedFiles: [],
      checks: [{ label: "pnpm test", status: "passed" }],
      partial: false,
    });
    expect(receiptSummary).toContain("reproduced_failure_before_edit=yes");
    expect(receiptSummary).toContain("receipt_check pnpm test: passed");

    expect(
      buildReceiptGuardrailPrompt(
        {
          outcome: "finished",
          verificationStatus: "failed",
          editedFiles: ["src/math.ts"],
          unattributedFiles: [],
          checks: [{ label: "pnpm test", status: "failed" }],
          partial: false,
        },
        "playbook",
      ),
    ).toContain(".rook/playbooks/");

    const blockingResult = {
      verdict: "fix_before_merge" as const,
      summary: "Broken invariant",
      reasoning: [],
      verified: [],
      gaps: [],
      defects: [
        {
          severity: "must_fix" as const,
          filePath: "src/math.ts",
          line: 1,
          title: "Off by one",
          detail: "Adds extra 1",
          fix: "Remove +1",
        },
      ],
      modelName: "gpt-6-luna",
      fileCount: 1,
      omittedPaths: [],
      createdAt: 1,
    };
    expect(shouldTriggerAutoFix(blockingResult, 0, true)).toBe(true);
    expect(shouldTriggerAutoFix(blockingResult, 1, true)).toBe(false);
    expect(shouldTriggerAutoFix(blockingResult, 0, false)).toBe(false);
    expect(
      shouldTriggerAutoFix(
        { ...blockingResult, verdict: "ship_with_caution" },
        0,
        true,
      ),
    ).toBe(false);
  });

  it("extracts the final JSON verdict after earlier multi-turn braces or fenced snippets", () => {
    const noisy = [
      "Checking callers { old: true } first:",
      "```ts\nconst snippet = { nested: [1, 2] };\n```",
      "Here is the final review:",
      "```json",
      JSON.stringify({
        verdict: "good_to_go",
        summary: "Handles trailing `, }` cleanly.",
        defects: [],
      }),
      "```",
    ].join("\n");

    const parts = parseCodeReviewResponse(noisy);
    expect(parts.verdict).toBe("good_to_go");
    expect(parts.summary).toBe("Handles trailing `, }` cleanly.");
  });

  it("truncates an oversize single-file diff instead of returning empty changeset", () => {
    const hugeOnly = `diff --git a/src/huge.ts b/src/huge.ts\n+++ b/src/huge.ts\n+${"a".repeat(60_000)}`;
    const changeset = changesetFromGitDiff(hugeOnly);
    expect(changeset.fileCount).toBe(1);
    expect(changeset.omittedPaths).toEqual([]);
    expect(changeset.text).toContain("=== FILE src/huge.ts ===");
    expect(changeset.text).toContain("diff truncated at 48000 chars");
  });

  it("uses destination path b/ for renames, includes hunk context, and tags check freshness", async () => {
    const renamed = changesetFromGitDiff(
      [
        "diff --git a/src/old-name.ts b/src/new-name.ts",
        "rename from src/old-name.ts",
        "rename to src/new-name.ts",
        "--- a/src/old-name.ts",
        "+++ b/src/new-name.ts",
        "@@ -1 +1 @@",
        "-old",
        "+new",
      ].join("\n"),
    );
    expect(renamed.text).toContain("=== FILE src/new-name.ts ===");
    expect(renamed.text).not.toContain("=== FILE src/old-name.ts ===");

    const collected = await collectHunkChangeset(
      ["src/ctx.ts"],
      async () => ({
        path: "src/ctx.ts",
        status: "M",
        kind: "text",
        original: "l1\nl2\nl3\nold4\nl5\nl6\n",
        modified: "l1\nl2\nl3\nnew4\nl5\nl6\n",
      }),
      "digestnew1",
    );
    expect(collected.sourceDigest).toBe("digestnew1");
    expect(collected.text).toContain("  2: l2");
    expect(collected.text).toContain("  3: l3");
    expect(collected.text).toContain("+ 4: new4");
    expect(collected.text).toContain("  5: l5");

    const checkSummary = formatExecutionChecksSummary(
      [
        {
          id: "old",
          projectId: "/repo",
          changeId: null,
          program: "pnpm",
          args: ["test"],
          sourceDigest: "digestold0",
          files: [],
          status: "failed",
          exitCode: 1,
          output: "old failure",
          startedAt: 10,
          finishedAt: 11,
        },
        {
          id: "new",
          projectId: "/repo",
          changeId: null,
          program: "pnpm",
          args: ["test"],
          sourceDigest: "digestnew1",
          files: [],
          status: "passed",
          exitCode: 0,
          output: "",
          startedAt: 50,
          finishedAt: 51,
        },
      ],
      "digestnew1",
    );
    expect(checkSummary).toContain("Current workspace digest: digestne");
    expect(checkSummary).toContain(
      "pnpm test: passed exit=0 digest=digestne [FRESH]",
    );
    expect(checkSummary).not.toContain("old failure");
  });

  it("parses senior-engineer fields (architectureNotes, testAssessment, suggestions, code diffs) and attaches impact summary", () => {
    const parsed = parseCodeReviewResponse(
      JSON.stringify({
        verdict: "good_to_go",
        summary: "Clean handler with one structural suggestion.",
        architectureNotes: ["Keep validation in service layer instead of UI."],
        testAssessment: {
          status: "missing_tests",
          summary: "New edge case in parser lacks unit coverage.",
          recommendedCases: ["Handle empty branch list"],
        },
        defects: [
          {
            severity: "suggestion",
            category: "structure",
            file: "src/app.ts",
            line: 10,
            endLine: 14,
            title: "Extract shared guard",
            detail: "Duplicated check across two handlers.",
            currentCode: "if (!x) return;\nif (!x.id) return;",
            suggestedCode: "if (!x?.id) return;",
            fix: "Combine into a single early guard.",
          },
        ],
      }),
    );

    expect(parsed.verdict).toBe("good_to_go");
    expect(parsed.architectureNotes).toEqual([
      "Keep validation in service layer instead of UI.",
    ]);
    expect(parsed.testAssessment).toEqual({
      status: "missing_tests",
      summary: "New edge case in parser lacks unit coverage.",
      recommendedCases: ["Handle empty branch list"],
    });
    expect(parsed.defects[0]).toMatchObject({
      severity: "suggestion",
      category: "structure",
      filePath: "src/app.ts",
      line: 10,
      endLine: 14,
      currentCode: "if (!x) return;\nif (!x.id) return;",
      suggestedCode: "if (!x?.id) return;",
    });

    const impactSummary = formatImpactSummary({
      projectId: "/repo",
      sourceDigest: "abc",
      changedFilesCount: 1,
      warnings: [
        {
          kind: "missing_test",
          severity: "medium",
          message: "No test updated",
          paths: ["src/app.ts"],
        },
      ],
      files: [
        {
          path: "src/app.ts",
          role: "api_service",
          summary: "Service",
          directCallers: [
            {
              filePath: "src/main.ts",
              line: 4,
              provenance: "observed",
              evidence: "import",
              alsoChanged: false,
            },
          ],
          relatedTests: [
            {
              filePath: "src/app.test.ts",
              provenance: "observed",
              evidence: "import",
              alsoChanged: false,
            },
          ],
          staleNote: null,
        },
      ],
      recommendedChecks: [],
    });
    expect(impactSummary).toContain("src/app.ts: role=api_service");
    expect(impactSummary).toContain("callers=[src/main.ts:4]");
    expect(impactSummary).toContain("tests=[src/app.test.ts]");

    const prompt = buildCodeReviewPrompt("Branch feat vs main", {
      text: "diff",
      fileCount: 1,
      omittedPaths: [],
      impactSummary,
    });
    expect(prompt).toContain("=== PRE-COMPUTED IMPACT & CALLER MAP ===");
    expect(prompt).toContain("src/main.ts:4");
    expect(prompt).toContain("Test Necessity & Simplification");

    const overTested = parseCodeReviewResponse(
      JSON.stringify({
        verdict: "good_to_go",
        testAssessment: {
          status: "over_tested",
          summary: "Mocks out internal helper unnecessarily.",
          recommendedCases: ["Remove redundant mock setup in foo.test.ts"],
        },
        defects: [],
      }),
    );
    expect(overTested.testAssessment?.status).toBe("over_tested");
  });
});
