import { describe, expect, it, vi } from "vitest";
import type { AppService } from "../../services/app-service";
import {
  NoChangesInterrogationError,
  resolveInterrogationTarget,
} from "./post-build-interrogation";

function fakeService(overrides: Partial<AppService>): AppService {
  return overrides as unknown as AppService;
}

describe("resolveInterrogationTarget", () => {
  it("uses working tree changes when present without falling back to commits", async () => {
    const listReviewCommits = vi.fn();
    const service = fakeService({
      getWorkspaceReview: vi.fn(async () => ({
        changedFiles: [{ path: "src/app.ts" }],
        changedSinceCheckpoint: ["src/app.ts"],
      })) as unknown as AppService["getWorkspaceReview"],
      readGitFileDiffPair: vi.fn(async () => ({
        kind: "text" as const,
        original: "const a = 1;\n",
        modified: "const a = 2;\n",
      })) as unknown as AppService["readGitFileDiffPair"],
      listReviewCommits,
    });

    const resolved = await resolveInterrogationTarget({
      service,
      projectId: "proj-1",
      targetMode: "working",
      manual: true,
    });

    expect(resolved.label).toBe("Working tree");
    expect(resolved.changeset.fileCount).toBe(1);
    expect(listReviewCommits).not.toHaveBeenCalled();
  });

  it("falls back to HEAD commit on manual /interrogate when working tree is clean", async () => {
    const service = fakeService({
      getWorkspaceReview: vi.fn(async () => ({
        changedFiles: [],
        changedSinceCheckpoint: [],
      })) as unknown as AppService["getWorkspaceReview"],
      listReviewCommits: vi.fn(async () => ({
        branch: "feat/test",
        headSha: "abc1234deadbeef",
        refs: [],
        commits: [
          {
            sha: "abc1234deadbeef",
            shortSha: "abc1234",
            parentShas: ["0000111"],
            refs: [],
            subject: "Fix edge case",
            author: "Dev",
            committedAt: 1,
          },
        ],
      })),
      listGitRefDiffFiles: vi.fn(async () => [
        {
          path: "src/fix.ts",
          status: "modified",
          addedLines: 1,
          removedLines: 1,
        },
      ]),
      readGitFileDiffPair: vi.fn(async () => ({
        kind: "text" as const,
        original: "return false;\n",
        modified: "return true;\n",
      })) as unknown as AppService["readGitFileDiffPair"],
    });

    await expect(
      resolveInterrogationTarget({
        service,
        projectId: "proj-1",
        targetMode: "working",
        manual: false,
      }),
    ).rejects.toBeInstanceOf(NoChangesInterrogationError);

    const resolved = await resolveInterrogationTarget({
      service,
      projectId: "proj-1",
      targetMode: "working",
      manual: true,
    });

    expect(resolved.label).toBe("HEAD abc1234 (Fix edge case)");
    expect(resolved.changeset.fileCount).toBe(1);
    expect(resolved.changeset.text).toContain("src/fix.ts");
  });

  it("interrogates branch commits ahead of base and reports clean empty when none exist", async () => {
    const prMock = vi.fn(async () => ({
      repository: "owner/repo",
      headBranch: "feat/one",
      baseBranch: "main",
      commits: ["commit 1", "commit 2"],
      diff: "diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n",
      template: "",
      ghAvailable: false,
      ghAuthenticated: false,
      existingPrUrl: null,
      headPublished: false,
      pushRemote: "origin",
    }));
    const service = fakeService({
      getPullRequestContext: prMock,
    });

    const resolved = await resolveInterrogationTarget({
      service,
      projectId: "proj-1",
      targetMode: "branch",
      manual: true,
    });
    expect(resolved.label).toBe("feat/one → main (2 commits)");
    expect(resolved.changeset.fileCount).toBe(1);

    prMock.mockResolvedValueOnce({
      repository: "owner/repo",
      headBranch: "main",
      baseBranch: "main",
      commits: [],
      diff: "",
      template: "",
      ghAvailable: false,
      ghAuthenticated: false,
      existingPrUrl: null,
      headPublished: false,
      pushRemote: "origin",
    });

    await expect(
      resolveInterrogationTarget({
        service,
        projectId: "proj-1",
        targetMode: "branch",
        manual: true,
      }),
    ).rejects.toThrow("No commits on main ahead of main");
  });
});
