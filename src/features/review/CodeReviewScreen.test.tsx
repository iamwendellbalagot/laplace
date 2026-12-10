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
import {
  branchExplainKey,
  useBranchExplainStore,
} from "./branch-explain-runner";
import { CodeReviewScreen } from "./CodeReviewScreen";

vi.mock("./BranchExplainDiffEditor", () => ({
  BranchExplainDiffEditor: ({ path }: { path: string }) => (
    <div data-testid="read-only-diff">{`${path} readOnly=true`}</div>
  ),
}));

afterEach(() => {
  cleanup();
  useCodeReviewStore.setState({ entries: {} });
  useBranchExplainStore.setState({ entries: {} });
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

  it("explains a branch in Explain mode and shows the diff read-only", async () => {
    let listener: ((event: unknown) => void) | undefined;
    const service = {
      ...createMockService(),
      startRookAsk: vi.fn(async () => ({
        providers: [{ id: "anthropic", name: "Anthropic", configured: true }],
        capabilities: {},
        currentModel: {
          provider: "anthropic",
          id: "claude",
          name: "Claude Sonnet 4",
          configured: true,
        },
      })),
      listenRook: vi.fn(async (handler: (event: unknown) => void) => {
        listener = handler;
        return () => undefined;
      }),
      promptRookAsk: vi.fn(async (sessionId: string) => {
        listener?.({
          sessionId,
          message: {
            method: "session/message_end",
            params: {
              text: JSON.stringify({
                overview: "Adds a header guard.",
                chapters: [{ title: "Auth", files: ["src/auth.ts"] }],
                files: [
                  {
                    path: "src/auth.ts",
                    blocks: [
                      {
                        block: 0,
                        title: "Guard the header check",
                        explanation: "Only runs once the header exists.",
                        beforeAfter: null,
                      },
                    ],
                  },
                ],
              }),
            },
          },
        });
        listener?.({
          sessionId,
          message: { method: "session/run_settled", params: {} },
        });
      }),
      stopRookAsk: vi.fn(async () => undefined),
    } as unknown as AppService;

    render(
      <CodeReviewScreen
        service={service}
        projectId="proj-1"
        onDismiss={vi.fn()}
        currentScopeKey="delta:working:head"
        currentScopeLabel="Working tree vs HEAD"
        currentFileCount={0}
        defaultScopeKind="branch"
        collectCurrent={async () => ({
          text: "",
          fileCount: 0,
          omittedPaths: [],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Explain" }));
    await waitFor(() => {
      expect(
        (
          screen.getByRole("button", {
            name: "Explain branch ↗",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "Explain branch ↗" }));

    expect(await screen.findByText("Adds a header guard.")).toBeTruthy();
    expect(
      screen.getAllByText("Guard the header check").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Only runs once the header exists.")).toBeTruthy();
    expect(await screen.findByTestId("read-only-diff")).toHaveTextContent(
      "src/auth.ts readOnly=true",
    );
    expect(service.startRookAsk).toHaveBeenCalledWith(
      expect.any(String),
      "proj-1",
      { ephemeral: true, singleShot: true },
    );
    expect(service.promptRookAsk).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining("[BLOCK 0] L1-L1"),
    );
  });

  it("steps through walkthrough stops across files", async () => {
    const key = branchExplainKey("proj-1", "main", "feature/clean-review");
    const stop = (path: string, title: string) => ({
      [path]: [
        {
          index: 0,
          title,
          explanation: `${title} explained.`,
          beforeAfter: null,
          startLine: 1,
          endLine: 1,
        },
      ],
    });
    useBranchExplainStore.getState().setEntry(key, {
      status: "ready",
      error: null,
      progress: null,
      loaded: null,
      parts: [],
      startedAt: null,
      weaving: false,
      result: {
        overview: "Two stops.",
        ending: "Both stops land.",
        chapters: [],
        blocksByPath: {
          ...stop("src/auth.ts", "Auth stop"),
          ...stop("src/ui.tsx", "UI stop"),
        },
        explainedPaths: ["src/auth.ts", "src/ui.tsx"],
        omittedPaths: [],
        modelName: "Test model",
        createdAt: 1,
      },
    });
    const service = {
      ...createMockService(),
      listGitRefDiffFiles: vi.fn(async () => [
        {
          path: "src/auth.ts",
          status: "modified",
          addedLines: 1,
          removedLines: 1,
        },
        {
          path: "src/ui.tsx",
          status: "modified",
          addedLines: 1,
          removedLines: 1,
        },
      ]),
    } as unknown as AppService;
    render(
      <CodeReviewScreen
        service={service}
        projectId="proj-1"
        onDismiss={vi.fn()}
        currentScopeKey="delta:working:head"
        currentScopeLabel="Working tree vs HEAD"
        currentFileCount={0}
        defaultScopeKind="branch"
        collectCurrent={async () => ({
          text: "",
          fileCount: 0,
          omittedPaths: [],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Explain" }));
    const activeStop = () =>
      document.querySelector(
        '.rev-explain-stop[aria-current="step"] .rev-explain-stop-title',
      )?.textContent;
    await waitFor(() => expect(activeStop()).toBe("Auth stop"));

    fireEvent.click(screen.getByRole("button", { name: "Next →" }));
    await waitFor(() => expect(activeStop()).toBe("UI stop"));

    fireEvent.click(screen.getByRole("button", { name: "Next →" }));
    expect(await screen.findByText("Both stops land.")).toBeTruthy();
    expect(screen.getByText("The end")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Next →" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "← Previous" }));
    await waitFor(() => expect(activeStop()).toBe("UI stop"));

    fireEvent.click(screen.getByRole("button", { name: "← Previous" }));
    await waitFor(() => expect(activeStop()).toBe("Auth stop"));
  });
});
