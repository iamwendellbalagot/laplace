import { describe, expect, it } from "vitest";
import { createDefaultSplitLayout } from "../features/editor/split-layout";
import type { SyncableDocument } from "../features/editor/workspace-sync";
import {
  collectOpenTabPaths,
  dehydrateProjectDocuments,
  getAdjacentWindowId,
  getWindowAfterClose,
  getWindowDirtyDocuments,
  type WorkspaceWindow,
} from "./workspace-windows";

function makeWindow(id: string, name = id): WorkspaceWindow {
  const layout = createDefaultSplitLayout();
  return {
    id,
    project: {
      id,
      name,
      path: id,
      isGitRepository: true,
      lastOpenedUnixMs: 1,
    },
    page: "editor",
    projectDirectory: "",
    editorLayout: layout,
    focusedGroupId: layout.id,
    openTabPaths: [],
    openedAt: 1,
  };
}

function makeDoc(
  projectId: string,
  path: string,
  content: string,
  savedContent = content,
): SyncableDocument {
  return {
    key: `${projectId}\0${path}`,
    projectId,
    path,
    content,
    savedContent,
  };
}

describe("workspace-windows helpers", () => {
  it("cycles next and previous windows with wrap-around", () => {
    const windows = [makeWindow("/a"), makeWindow("/b"), makeWindow("/c")];

    expect(getAdjacentWindowId(windows, "/a", 1)).toBe("/b");
    expect(getAdjacentWindowId(windows, "/c", 1)).toBe("/a");
    expect(getAdjacentWindowId(windows, "/a", -1)).toBe("/c");
    expect(getAdjacentWindowId(windows, "/b", -1)).toBe("/a");
    expect(getAdjacentWindowId([makeWindow("/a")], "/a", 1)).toBeNull();
    expect(getAdjacentWindowId([], null, 1)).toBeNull();
  });

  it("selects the neighbor window when closing active or background windows", () => {
    const windows = [makeWindow("/a"), makeWindow("/b"), makeWindow("/c")];

    expect(getWindowAfterClose(windows, "/b", "/b")).toBe("/a");
    expect(getWindowAfterClose(windows, "/a", "/a")).toBe("/b");
    expect(getWindowAfterClose(windows, "/c", "/c")).toBe("/b");
    expect(getWindowAfterClose(windows, "/c", "/a")).toBe("/a");
    expect(getWindowAfterClose([makeWindow("/a")], "/a", "/a")).toBeNull();
  });

  it("filters dirty documents per window and dehydrates clean documents on switch", () => {
    const docs = [
      makeDoc("/a", "clean.ts", "const x = 1;"),
      makeDoc("/a", "dirty.ts", "const y = 2;", "const y = 1;"),
      makeDoc("/b", "other.ts", "const z = 3;"),
    ];

    expect(getWindowDirtyDocuments(docs, "/a").map((d) => d.path)).toEqual([
      "dirty.ts",
    ]);
    expect(getWindowDirtyDocuments(docs, "/b")).toEqual([]);

    const dehydrated = dehydrateProjectDocuments(docs, "/a");
    expect(dehydrated.map((d) => d.key)).toEqual([
      "/a\0dirty.ts",
      "/b\0other.ts",
    ]);
  });

  it("collects unique open tab paths from split layout and documents", () => {
    const layout = createDefaultSplitLayout(
      ["/a\0src/app.ts", "/a\0src/util.ts"],
      "/a\0src/app.ts",
    );
    const docs = [
      makeDoc("/a", "src/util.ts", "a"),
      makeDoc("/a", "README.md", "b"),
      makeDoc("/b", "ignored.ts", "c"),
    ];
    expect(collectOpenTabPaths(docs, "/a", layout)).toEqual([
      "src/app.ts",
      "src/util.ts",
      "README.md",
    ]);
  });
});
