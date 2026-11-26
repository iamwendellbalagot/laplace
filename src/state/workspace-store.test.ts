import { beforeEach, describe, expect, it } from "vitest";
import { useWorkspaceStore } from "./workspace-store";
import {
  createDefaultSplitLayout,
  splitEditorGroup,
} from "../features/editor/split-layout";

describe("workspace editor group state", () => {
  beforeEach(() => {
    const layout = createDefaultSplitLayout(["/p\0a.ts"], "/p\0a.ts");
    useWorkspaceStore.setState({
      windows: [],
      activeWindowId: null,
      activeProject: undefined,
      documents: [],
      editorLayout: layout,
      focusedGroupId: layout.id,
      activeDocumentKey: "/p\0a.ts",
    });
  });

  it("closes a split and updates layout, focus, and active document atomically", () => {
    const initial = useWorkspaceStore.getState().editorLayout;
    const split = splitEditorGroup(initial, "group-1", "vertical", "/p\0b.ts");
    useWorkspaceStore.setState({
      editorLayout: split.layout,
      focusedGroupId: split.newGroupId!,
      activeDocumentKey: "/p\0b.ts",
    });

    useWorkspaceStore.getState().closeEditorGroup(split.newGroupId!);

    const state = useWorkspaceStore.getState();
    expect(state.editorLayout).toEqual(initial);
    expect(state.focusedGroupId).toBe("group-1");
    expect(state.activeDocumentKey).toBe("/p\0a.ts");
  });

  it("switches windows while dehydrating clean documents and keeping unsaved buffers", () => {
    const projA = {
      id: "/a",
      name: "alpha",
      path: "/a",
      isGitRepository: true,
      lastOpenedUnixMs: 1,
    };
    const projB = {
      id: "/b",
      name: "beta",
      path: "/b",
      isGitRepository: true,
      lastOpenedUnixMs: 2,
    };

    useWorkspaceStore.getState().openProjectWindow(projA, "home");
    const layoutA = createDefaultSplitLayout(
      ["/a\0clean.ts", "/a\0dirty.ts"],
      "/a\0dirty.ts",
    );
    useWorkspaceStore.setState({
      editorLayout: layoutA,
      focusedGroupId: layoutA.id,
      activeDocumentKey: "/a\0dirty.ts",
      documents: [
        {
          key: "/a\0clean.ts",
          projectId: "/a",
          path: "clean.ts",
          content: "1",
          savedContent: "1",
        },
        {
          key: "/a\0dirty.ts",
          projectId: "/a",
          path: "dirty.ts",
          content: "2",
          savedContent: "1",
        },
      ],
    });

    const openedB = useWorkspaceStore
      .getState()
      .openProjectWindow(projB, "editor");
    expect(openedB.previousWindowId).toBe("/a");
    expect(useWorkspaceStore.getState().activeWindowId).toBe("/b");
    expect(useWorkspaceStore.getState().windows.map((w) => w.id)).toEqual([
      "/a",
      "/b",
    ]);
    // Clean doc from /a was dehydrated; dirty doc was preserved
    expect(useWorkspaceStore.getState().documents.map((d) => d.key)).toEqual([
      "/a\0dirty.ts",
    ]);
    expect(useWorkspaceStore.getState().windows[0].openTabPaths).toEqual([
      "clean.ts",
      "dirty.ts",
    ]);

    const backToA = useWorkspaceStore.getState().switchWindow("/a", "changes");
    expect(backToA.previousWindowId).toBe("/b");
    expect(useWorkspaceStore.getState().activeProject?.id).toBe("/a");
    expect(useWorkspaceStore.getState().editorLayout).toEqual(layoutA);

    // Close /a -> falls back to /b and purges /a documents
    const removedA = useWorkspaceStore.getState().removeWindow("/a", "editor");
    expect(removedA.removed).toBe(true);
    expect(removedA.wasActive).toBe(true);
    expect(removedA.nextWindow?.id).toBe("/b");
    expect(useWorkspaceStore.getState().activeWindowId).toBe("/b");
    expect(useWorkspaceStore.getState().documents).toEqual([]);

    // Close final window /b -> returns to empty home state
    const removedB = useWorkspaceStore.getState().removeWindow("/b", "editor");
    expect(removedB.removed).toBe(true);
    expect(removedB.nextWindow).toBeNull();
    expect(useWorkspaceStore.getState().activeProject).toBeUndefined();
    expect(useWorkspaceStore.getState().windows).toEqual([]);
  });
});
