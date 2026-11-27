import { describe, expect, it } from "vitest";
import type {
  GitFileBlame,
  ReviewCommitSummary,
} from "../../services/contracts";
import {
  computeBlameAgeBucket,
  computeCommitCompareRefs,
  filterReviewFiles,
  formatInlineBlameLabel,
  formatRelativeAge,
  lookupBlameForLine,
} from "./review-domain";

describe("review-domain", () => {
  it("filters changed files by query and status badge", () => {
    const files = [
      { path: "src/App.tsx", indexStatus: " ", worktreeStatus: "M" },
      { path: "src/New.tsx", indexStatus: "?", worktreeStatus: "?" },
      { path: "src/Old.tsx", indexStatus: "D", worktreeStatus: " " },
    ];

    expect(filterReviewFiles(files, "new", "all")).toHaveLength(1);
    expect(filterReviewFiles(files, "", "new").map((f) => f.path)).toEqual([
      "src/New.tsx",
    ]);
    expect(filterReviewFiles(files, "", "mod").map((f) => f.path)).toEqual([
      "src/App.tsx",
    ]);
    expect(filterReviewFiles(files, "", "del").map((f) => f.path)).toEqual([
      "src/Old.tsx",
    ]);
  });

  it("computes blame age buckets, relative age, and inline labels", () => {
    const now = 1_700_000_000_000;
    expect(computeBlameAgeBucket(now, true, now)).toBe("local");
    expect(computeBlameAgeBucket(now - 3 * 3600 * 1000, false, now)).toBe(
      "hot",
    );
    expect(computeBlameAgeBucket(now - 4 * 86400 * 1000, false, now)).toBe(
      "warm",
    );
    expect(computeBlameAgeBucket(now - 30 * 86400 * 1000, false, now)).toBe(
      "cool",
    );
    expect(formatRelativeAge(now - 2 * 3600 * 1000, now)).toBe("2h");

    const blame: GitFileBlame = {
      path: "src/App.tsx",
      revision: "WORKTREE",
      truncated: false,
      commits: {
        sha1: {
          sha: "sha1",
          shortSha: "abc1234",
          author: "Alice Smith",
          authoredAt: now - 3600 * 1000,
          summary: "feat: tighten diff lens",
          uncommitted: false,
        },
        zero: {
          sha: "zero",
          shortSha: "LOCAL",
          author: "Uncommitted",
          authoredAt: 0,
          summary: "Working tree edit",
          uncommitted: true,
        },
      },
      lines: [
        { line: 1, sha: "sha1", origLine: 1 },
        { line: 2, sha: "zero", origLine: 2 },
      ],
    };

    const c1 = lookupBlameForLine(blame, 1);
    expect(c1?.shortSha).toBe("abc1234");
    expect(formatInlineBlameLabel(c1!, now)).toBe(
      "⌖ Alice · 1h · abc1234 — feat: tighten diff lens",
    );
    const c2 = lookupBlameForLine(blame, 2);
    expect(formatInlineBlameLabel(c2!, now)).toBe(
      "⌖ Uncommitted · working tree",
    );
  });

  it("builds commit compare refs including root commits", () => {
    const rootCommit: ReviewCommitSummary = {
      sha: "1111111111111111111111111111111111111111",
      shortSha: "1111111",
      parentShas: [],
      refs: ["main"],
      subject: "initial commit",
      author: "Alice",
      committedAt: 1000,
    };
    expect(computeCommitCompareRefs(rootCommit)).toEqual({
      baseRef: "EMPTY_TREE",
      headRef: rootCommit.sha,
      label: "1111111 (initial commit)",
      commit: rootCommit,
    });
  });
});
