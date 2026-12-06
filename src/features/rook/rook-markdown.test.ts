import { describe, expect, it } from "vitest";
import {
  appendSegmentTextDelta,
  completeSegmentText,
  extractReadFileFromToolSummary,
  extractToolJumpPath,
  extractTouchedFileFromToolSummary,
  finishSegmentTool,
  formatResponseStats,
  hasPendingTouchedDiff,
  joinRookTurnText,
  nextSegmentTextStart,
  parseRookInlineSegments,
  parseRookMarkdown,
  parseTaskReceiptSummary,
  pickRookToolDetails,
  segmentsForMessage,
  upsertSegmentTool,
  type RookTimelineSegment,
} from "./rook-markdown";

describe("rook-markdown", () => {
  it("parses headings, lists, blockquotes, paragraphs, and fenced code blocks", () => {
    const md = [
      "## Summary",
      "",
      "Updated `src/App.tsx:42` and checked tests.",
      "",
      "- First item",
      "- Second item",
      "",
      "> Note about safety",
      "",
      "```ts",
      "export const ok = true;",
      "```",
    ].join("\n");

    const blocks = parseRookMarkdown(md);
    expect(blocks).toEqual([
      { kind: "heading", level: 2, text: "Summary" },
      {
        kind: "paragraph",
        text: "Updated `src/App.tsx:42` and checked tests.",
      },
      { kind: "list", ordered: false, items: ["First item", "Second item"] },
      { kind: "blockquote", text: "Note about safety" },
      { kind: "code", language: "ts", code: "export const ok = true;" },
    ]);
  });

  it("renders partial streamed block prefixes as paragraphs instead of hanging", () => {
    expect(parseRookMarkdown("## ")).toEqual([
      { kind: "paragraph", text: "## " },
    ]);
    expect(parseRookMarkdown("- ")).toEqual([
      { kind: "paragraph", text: "- " },
    ]);
    expect(parseRookMarkdown("1. ")).toEqual([
      { kind: "paragraph", text: "1. " },
    ]);
    expect(parseRookMarkdown("```ts src/App.tsx")).toEqual([
      { kind: "paragraph", text: "```ts src/App.tsx" },
    ]);
  });

  it("extracts clickable file citations from inline code and plain text", () => {
    const segments = parseRookInlineSegments(
      "Look at `src/features/rook/RookPanel.tsx:18` and src-tauri/src/pulse.rs:45:3 for details.",
    );
    expect(segments).toContainEqual({
      kind: "file_ref",
      raw: "src/features/rook/RookPanel.tsx:18",
      relativePath: "src/features/rook/RookPanel.tsx",
      line: 18,
      column: undefined,
    });
    expect(segments).toContainEqual({
      kind: "file_ref",
      raw: "src-tauri/src/pulse.rs:45:3",
      relativePath: "src-tauri/src/pulse.rs",
      line: 45,
      column: 3,
    });
  });

  it("ignores traversal or bare filenames without path or line", () => {
    const segments = parseRookInlineSegments(
      "Do not link ../secret.ts or README.md without context, only `README.md:10`.",
    );
    const refs = segments.filter((s) => s.kind === "file_ref");
    expect(refs).toEqual([
      {
        kind: "file_ref",
        raw: "README.md:10",
        relativePath: "README.md",
        line: 10,
        column: undefined,
      },
    ]);
  });

  it("extracts touched file paths from edit/write tool summaries", () => {
    expect(
      extractTouchedFileFromToolSummary("edit", "Edited src/App.tsx (+4/-2)"),
    ).toBe("src/App.tsx");
    expect(
      extractTouchedFileFromToolSummary("read", "Read src/App.tsx"),
    ).toBeNull();
  });

  it("extracts read file paths from read/view/open tool summaries", () => {
    expect(
      extractReadFileFromToolSummary("read", "Read src/App.tsx (lines 1-80)"),
    ).toBe("src/App.tsx");
    expect(
      extractReadFileFromToolSummary(
        "view",
        "/repo/demo/src/auth.ts",
        "/repo/demo",
      ),
    ).toBe("src/auth.ts");
    expect(
      extractReadFileFromToolSummary("edit", "Edited src/App.tsx (+2/-1)"),
    ).toBeNull();
  });

  it("separates multi-turn assistant text chunks with a clean paragraph break", () => {
    expect(joinRookTurnText("", "Hello")).toBe("Hello");
    expect(joinRookTurnText("Checking.", "")).toBe("Checking.");
    expect(
      joinRookTurnText("Checking manifest.", "**Skipped** — locked."),
    ).toBe("Checking manifest.\n\n**Skipped** — locked.");
    expect(joinRookTurnText("Checking.\n", "Done.")).toBe("Checking.\n\nDone.");
    expect(joinRookTurnText("Checking.", "\n- Item")).toBe(
      "Checking.\n\n- Item",
    );
    expect(joinRookTurnText("Checking.\n\n", "Done.")).toBe(
      "Checking.\n\nDone.",
    );
  });

  it("hides inspect diff actions once direct edits have been committed cleanly", () => {
    expect(
      hasPendingTouchedDiff(["package.json", "pnpm-lock.yaml"], {
        buildTarget: "direct",
        directDirtyPaths: [],
      }),
    ).toBe(false);
    expect(
      hasPendingTouchedDiff(["package.json", "pnpm-lock.yaml"], {
        buildTarget: "direct",
        directDirtyPaths: ["package.json"],
      }),
    ).toBe(true);
    expect(
      hasPendingTouchedDiff(["package.json"], {
        buildTarget: "worktree",
        directDirtyPaths: [],
        worktreeDirtyPaths: ["package.json"],
      }),
    ).toBe(true);
    expect(
      hasPendingTouchedDiff(["package.json"], {
        buildTarget: "direct",
      }),
    ).toBe(true);
  });

  it("merges tool finish details without losing the start summary", () => {
    const segs = finishSegmentTool(
      upsertSegmentTool([], {
        id: "b1",
        name: "bash",
        summary: "pnpm test",
        status: "running",
        detail: "$ pnpm test",
      }),
      "b1",
      "error",
      { output: "1 failed", durationMs: 1500, truncated: true },
    );
    expect(segs).toEqual([
      {
        kind: "tools",
        tools: [
          {
            id: "b1",
            name: "bash",
            summary: "pnpm test",
            status: "error",
            detail: "$ pnpm test",
            output: "1 failed",
            durationMs: 1500,
            truncated: true,
          },
        ],
      },
    ]);
  });

  it("formats per-response stats and omits unreported metrics", () => {
    expect(
      formatResponseStats({
        startedAt: 0,
        model: "gpt-x",
        inputTokens: 12_400,
        outputTokens: 842,
        contextPercent: 34.2,
        contextTokens: 68_000,
        contextWindow: 200_000,
        elapsedMs: 6200,
      }),
    ).toBe(
      "in 12.4k · out 842 · ctx 34% (68.0k/200.0k) · 6.2s · 135.8 tok/s · gpt-x",
    );
    expect(
      formatResponseStats({
        startedAt: 0,
        inputTokens: 10_000,
        outputTokens: 500,
        cacheReadTokens: 7_500,
      }),
    ).toBe("in 10.0k · out 500 · cache 75%");
    expect(
      formatResponseStats({
        startedAt: 0,
        contextPercent: null,
        contextTokens: null,
        elapsedMs: 800,
      }),
    ).toBe("0.8s");
  });

  it("copies firstChangedLine and fullOutputPath via pickRookToolDetails", () => {
    expect(
      pickRookToolDetails({
        type: "tool_finished",
        diff: "--- a/x.ts\n+++ b/x.ts",
        addedLines: 3,
        removedLines: 1,
        firstChangedLine: 42,
        fullOutputPath: "/tmp/rook-bash-123.log",
        truncated: true,
      }),
    ).toEqual({
      diff: "--- a/x.ts\n+++ b/x.ts",
      addedLines: 3,
      removedLines: 1,
      firstChangedLine: 42,
      fullOutputPath: "/tmp/rook-bash-123.log",
      truncated: true,
    });
    expect(extractToolJumpPath("edit", "src/App.tsx")).toBe("src/App.tsx");
    expect(extractToolJumpPath("bash", "npm test")).toBeNull();
  });

  it("excludes tool time from tok/s and formats long runs in minutes", () => {
    expect(
      formatResponseStats({
        startedAt: 0,
        outputTokens: 600,
        elapsedMs: 323_700,
        toolMs: 293_700,
      }),
    ).toBe("out 600 · 5m 24s · 20.0 tok/s");
  });

  it("interleaves inference text and tool batches chronologically", () => {
    let segs: RookTimelineSegment[] = [];
    let start = nextSegmentTextStart(segs);
    segs = appendSegmentTextDelta(segs, "Inspecting files.", start);
    segs = completeSegmentText(segs, "Inspecting files.", start);
    segs = upsertSegmentTool(segs, {
      id: "t1",
      name: "read",
      summary: "package.json",
      status: "running",
    });
    segs = finishSegmentTool(segs, "t1", "ok");

    start = nextSegmentTextStart(segs);
    segs = appendSegmentTextDelta(segs, "Updating.", start);
    segs = completeSegmentText(segs, "Updating.", start);
    segs = upsertSegmentTool(segs, {
      id: "t2",
      name: "edit",
      summary: "package.json",
      status: "running",
    });
    segs = finishSegmentTool(segs, "t2", "ok");

    start = nextSegmentTextStart(segs);
    segs = completeSegmentText(segs, "Done.", start);

    expect(segs).toEqual([
      { kind: "text", text: "Inspecting files." },
      {
        kind: "tools",
        tools: [
          { id: "t1", name: "read", summary: "package.json", status: "ok" },
        ],
      },
      { kind: "text", text: "Updating." },
      {
        kind: "tools",
        tools: [
          { id: "t2", name: "edit", summary: "package.json", status: "ok" },
        ],
      },
      { kind: "text", text: "Done." },
    ]);

    expect(
      segmentsForMessage({
        text: "Old",
        tools: [{ id: "o1", name: "read", summary: "a.ts", status: "ok" }],
      }),
    ).toEqual([
      {
        kind: "tools",
        tools: [{ id: "o1", name: "read", summary: "a.ts", status: "ok" }],
      },
      { kind: "text", text: "Old" },
    ]);
  });

  it("validates structured task receipt summaries and drops malformed payloads", () => {
    expect(parseTaskReceiptSummary(null)).toBeUndefined();
    expect(
      parseTaskReceiptSummary({
        outcome: "finished",
        verificationStatus: "unknown",
      }),
    ).toBeUndefined();
    expect(
      parseTaskReceiptSummary({
        outcome: "finished",
        verificationStatus: "verified",
        reproducedFailure: true,
        editedFiles: ["src/a.ts", 123],
        unattributedFiles: [],
        checks: [
          { label: "pnpm typecheck", status: "passed" },
          { label: "bogus", status: "nope" },
        ],
        partial: false,
      }),
    ).toEqual({
      outcome: "finished",
      verificationStatus: "verified",
      reproducedFailure: true,
      editedFiles: ["src/a.ts"],
      unattributedFiles: [],
      checks: [{ label: "pnpm typecheck", status: "passed" }],
      partial: false,
    });
  });
});
