import { describe, expect, it } from "vitest";
import {
  appendSegmentTextDelta,
  completeSegmentText,
  extractReadFileFromToolSummary,
  extractTouchedFileFromToolSummary,
  finishSegmentTool,
  hasPendingTouchedDiff,
  joinRookTurnText,
  nextSegmentTextStart,
  parseRookInlineSegments,
  parseRookMarkdown,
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
});
