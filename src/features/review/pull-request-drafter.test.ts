import { describe, expect, it } from "vitest";
import {
  buildPullRequestDraftPrompt,
  parsePullRequestDraft,
} from "./pull-request-drafter";
import type { PullRequestContext } from "../../services/contracts";

function contextWithDiff(diff: string): PullRequestContext {
  return {
    repository: "acme/app",
    headBranch: "feature/x",
    baseBranch: "main",
    commits: ["feat: add x"],
    diff,
    template: "",
    ghAvailable: true,
    ghAuthenticated: true,
    existingPrUrl: null,
    headPublished: false,
    pushRemote: "origin",
  };
}

function fileSection(index: number): string {
  const path = `src/file${index}.ts`;
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1 +1 @@",
    `+${"x".repeat(4_000)}`,
  ].join("\n");
}

describe("buildPullRequestDraftPrompt", () => {
  it("keeps the prompt under the Rook prompt byte limit for large diffs", () => {
    const diff = Array.from({ length: 40 }, (_, index) =>
      fileSection(index),
    ).join("\n");
    const prompt = buildPullRequestDraftPrompt(contextWithDiff(diff), "");

    expect(new TextEncoder().encode(prompt).length).toBeLessThanOrEqual(56_000);
    expect(prompt).toContain("diff --git a/src/file0.ts");
    expect(prompt).not.toContain("diff --git a/src/file39.ts");
    expect(prompt).toContain("Omitted from the diff above");
    expect(prompt).toContain("src/file39.ts");
  });

  it("includes the full committed diff when it fits", () => {
    const diff = fileSection(0);
    const prompt = buildPullRequestDraftPrompt(contextWithDiff(diff), "");

    expect(prompt).toContain(`Committed diff:\n${diff}`);
    expect(prompt).not.toContain("Omitted from the diff above");
  });
});

describe("parsePullRequestDraft", () => {
  it("parses complete title and Markdown description", () => {
    expect(
      parsePullRequestDraft(
        "<title>Improve login</title><description>## Summary\nFix token refresh.\n</description>",
      ),
    ).toEqual({
      title: "Improve login",
      description: "## Summary\nFix token refresh.",
    });
  });

  it("returns description as it streams before closing tag", () => {
    expect(
      parsePullRequestDraft(
        "<title>Improve login</title><description>## Summary\nFix token",
      ),
    ).toEqual({
      title: "Improve login",
      description: "## Summary\nFix token",
    });
  });
});
