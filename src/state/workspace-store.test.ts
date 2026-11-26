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
});
