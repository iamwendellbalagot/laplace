// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  CodeReviewProgressPanel,
  formatReviewClock,
  getCodeReviewButtonPresentation,
} from "./CodeReviewProgressPanel";
import type { CodeReviewEntry } from "./code-review-runner";

describe("CodeReviewProgressPanel helpers", () => {
  it("formats elapsed duration clocks cleanly", () => {
    expect(formatReviewClock(0)).toBe("00:00");
    expect(formatReviewClock(9_400)).toBe("00:09");
    expect(formatReviewClock(74_000)).toBe("01:14");
    expect(formatReviewClock(3_665_000)).toBe("1:01:05");
  });

  it("formats button labels across idle, busy, ready, and error states", () => {
    const now = 100_000;
    expect(getCodeReviewButtonPresentation(undefined, now, "Idle")).toEqual({
      label: "AI Review ↗",
      title: "Idle",
      busy: false,
      toneClass: "",
    });

    const busyEntry: CodeReviewEntry = {
      status: "running",
      result: null,
      error: null,
      progress: {
        phase: "tooling",
        phaseLabel: "INSPECTING CODE (3)",
        detail: "read: src/App.tsx",
        startedAt: now - 18_000,
        lastEventAt: now - 1_000,
        fileCount: 4,
        turns: 2,
        toolCalls: 3,
        activeTools: 1,
        readFiles: ["src/App.tsx"],
        outputChars: 0,
        inputTokens: 0,
        outputTokens: 0,
        activities: [],
      },
    };
    const busy = getCodeReviewButtonPresentation(busyEntry, now, "Idle");
    expect(busy.busy).toBe(true);
    expect(busy.label).toBe("Reviewing · 00:18 · 3 tools ↗");
    expect(busy.toneClass).toBe("is-reviewing");

    const fixEntry: CodeReviewEntry = {
      status: "ready",
      error: null,
      progress: null,
      result: {
        verdict: "fix_before_merge",
        summary: "Missing null check",
        reasoning: [],
        verified: [],
        gaps: [],
        defects: [
          {
            severity: "must_fix",
            filePath: "src/App.tsx",
            line: 10,
            title: "Crash on empty project",
            detail: "Null deref",
            fix: "Guard null",
          },
        ],
        modelName: "Claude",
        fileCount: 1,
        omittedPaths: [],
        createdAt: now,
      },
    };
    expect(
      getCodeReviewButtonPresentation(fixEntry, now, "Idle"),
    ).toMatchObject({
      label: "AI Review · 1 FIX ↗",
      busy: false,
      toneClass: "is-review-fix",
    });
  });
});

describe("CodeReviewProgressPanel component", () => {
  it("renders live stage pipeline, telemetry counters, and tool trace while running", () => {
    const now = Date.now();
    render(
      <CodeReviewProgressPanel
        status="running"
        modelLabel="Claude Sonnet 4"
        progress={{
          phase: "tooling",
          phaseLabel: "INSPECTING CODE (2)",
          detail: "read: src/features/review/CodeReviewDialog.tsx",
          startedAt: now - 12_000,
          lastEventAt: now - 2_000,
          fileCount: 3,
          turns: 2,
          toolCalls: 2,
          activeTools: 1,
          readFiles: ["src/features/review/code-review.ts"],
          outputChars: 420,
          inputTokens: 900,
          outputTokens: 120,
          activities: [
            {
              id: "t-1",
              kind: "tool",
              name: "rook_search",
              summary: "Search runCodeReview",
              status: "ok",
              startedAt: now - 8_000,
              durationMs: 145,
            },
            {
              id: "t-2",
              kind: "tool",
              name: "read",
              summary: "Read src/features/review/CodeReviewDialog.tsx",
              status: "running",
              startedAt: now - 1_500,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("INSPECTING CODE (2)")).toBeTruthy();
    expect(screen.getByText("Claude Sonnet 4")).toBeTruthy();
    expect(
      screen.getByText("read: src/features/review/CodeReviewDialog.tsx"),
    ).toBeTruthy();
    expect(screen.getByText("3 in scope")).toBeTruthy();
    expect(screen.getByText("Turn 2")).toBeTruthy();
    expect(screen.getByText("2 tools (1 running)")).toBeTruthy();
    expect(screen.getByText("1 read")).toBeTruthy();
    expect(screen.getByText("Search runCodeReview")).toBeTruthy();
    expect(screen.getByText("145ms")).toBeTruthy();
    expect(
      screen.getByText(/Safe to close this dialog — review keeps running/i),
    ).toBeTruthy();
  });

  it("opens failure trace disclosure automatically on error", () => {
    const now = Date.now();
    render(
      <CodeReviewProgressPanel
        status="error"
        error="Rook did not return a verdict."
        progress={{
          phase: "error",
          phaseLabel: "FAILED",
          detail: "Rook did not return a verdict.",
          startedAt: now - 15_000,
          lastEventAt: now,
          fileCount: 2,
          turns: 1,
          toolCalls: 1,
          activeTools: 0,
          readFiles: [],
          outputChars: 0,
          inputTokens: 0,
          outputTokens: 0,
          activities: [
            {
              id: "t-err",
              kind: "tool",
              name: "find",
              summary: "Find *.ts",
              status: "error",
              startedAt: now - 5_000,
              durationMs: 5_000,
            },
          ],
        }}
      />,
    );

    expect(
      screen.getByText("Failure trace (where review stopped)"),
    ).toBeTruthy();
    expect(screen.getByText("Find *.ts")).toBeTruthy();
  });
});
