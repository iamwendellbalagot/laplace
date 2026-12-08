// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppService } from "../../services/app-service";
import { codeReviewKey, useCodeReviewStore } from "./code-review-runner";
import { CodeReviewScreen } from "./CodeReviewScreen";

afterEach(() => {
  cleanup();
  useCodeReviewStore.setState({ entries: {} });
});

function createMockService(): AppService {
  return {
    listLocalBranches: vi.fn(async () => ({
      currentBranch: "feature/clean-review",
      headRevision: "abc1234",
      branches: ["main", "feature/clean-review"],
      dirty: false,
      operationInProgress: false,
    })),
    listGitRefDiffFiles: vi.fn(async () => [
      {
        path: "src/auth.ts",
        status: "modified",
        addedLines: 12,
        removedLines: 4,
      },
    ]),
    readGitFileDiffPair: vi.fn(async () => ({
      path: "src/auth.ts",
      status: "modified",
      kind: "text",
      original: "const ok = true;\n",
      modified: "const ok = false;\n",
    })),
  } as unknown as AppService;
}

describe("CodeReviewScreen", () => {
  it("renders Copilot-style code diffs, architecture notes, test assessment, and filters", async () => {
    const key = codeReviewKey("proj-1", "delta:working:head");
    useCodeReviewStore.getState().setEntry(key, {
      status: "ready",
      error: null,
      progress: null,
      result: {
        verdict: "fix_before_merge",
        summary: "Found a null dereference and missing test coverage.",
        architectureNotes: ["Keep token parsing in service layer."],
        testAssessment: {
          status: "missing_tests",
          summary: "No unit test covers empty token header.",
          recommendedCases: ["Reject empty Bearer header"],
        },
        reasoning: ["Traced auth middleware"],
        verified: ["src/auth.ts"],
        gaps: [],
        defects: [
          {
            severity: "must_fix",
            category: "correctness",
            filePath: "src/auth.ts",
            line: 14,
            endLine: 16,
            title: "Crash on missing auth header",
            detail: "Calling split on undefined throws at runtime.",
            currentCode: "const token = header.split(' ')[1];",
            suggestedCode: "const token = header?.split(' ')[1] ?? '';",
            fix: "Guard undefined header before splitting.",
          },
          {
            severity: "suggestion",
            category: "structure",
            filePath: "src/ui.tsx",
            line: 22,
            title: "Extract helper",
            detail: "Inline formatter repeats in two components.",
            fix: "Move to shared helper.",
          },
        ],
        modelName: "Claude Sonnet 4",
        fileCount: 2,
        omittedPaths: [],
        createdAt: 1_700_000_000_000,
      },
    });

    const onOpenDefect = vi.fn();
    const onAddNote = vi.fn();
    render(
      <CodeReviewScreen
        service={createMockService()}
        projectId="proj-1"
        onDismiss={vi.fn()}
        currentScopeKey="delta:working:head"
        currentScopeLabel="Working tree vs HEAD"
        currentFileCount={2}
        collectCurrent={async () => ({
          text: "",
          fileCount: 0,
          omittedPaths: [],
        })}
        onOpenDefect={onOpenDefect}
        onAddNote={onAddNote}
      />,
    );

    expect(screen.getByText("FIX BEFORE MERGE")).toBeTruthy();
    expect(
      screen.getByText("Keep token parsing in service layer."),
    ).toBeTruthy();
    expect(screen.getByText("TESTS NEEDED")).toBeTruthy();
    expect(
      screen.getByText("const token = header.split(' ')[1];"),
    ).toBeTruthy();
    expect(
      screen.getByText("const token = header?.split(' ')[1] ?? '';"),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Open in Diff ↗" }));
    expect(onOpenDefect).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: "src/auth.ts", line: 14 }),
    );

    fireEvent.click(screen.getByRole("button", { name: "+ Note" }));
    expect(onAddNote).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: "src/auth.ts", line: 14 }),
    );

    fireEvent.click(screen.getByRole("button", { name: "SUGGESTION" }));
    expect(screen.getAllByText("Extract helper").length).toBeGreaterThan(0);
  });

  it("supports switching to Branch Compare and previewing merge-base diff stats", async () => {
    const service = createMockService();
    render(
      <CodeReviewScreen
        service={service}
        projectId="proj-1"
        onDismiss={vi.fn()}
        currentScopeKey="delta:working:head"
        currentScopeLabel="Working tree vs HEAD"
        currentFileCount={0}
        collectCurrent={async () => ({
          text: "",
          fileCount: 0,
          omittedPaths: [],
        })}
      />,
    );

    await waitFor(() => {
      expect(service.listGitRefDiffFiles).toHaveBeenCalledWith(
        "proj-1",
        "main",
        "feature/clean-review",
        { useMergeBase: true },
      );
    });
    expect(screen.getByText("1 file · +12 / -4")).toBeTruthy();
  });
});
