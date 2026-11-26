import { describe, expect, it } from "vitest";
import {
  MAX_EDITOR_SPLITS,
  closeEditorGroup,
  closeTabInGroup,
  countEditorGroups,
  createDefaultSplitLayout,
  cycleFocusedGroup,
  deserializeSplitLayout,
  equalizeSplitBranch,
  findAdjacentEditorGroup,
  listEditorGroups,
  openDocumentInGroup,
  pruneLayoutKeys,
  remapLayoutKeys,
  removeDocumentFromLayout,
  resizeSplitBranch,
  selectTabInGroup,
  serializeSplitLayout,
  splitEditorGroup,
  type EditorLayoutNode,
} from "./split-layout";

describe("split-layout engine", () => {
  it("flattens same-direction splits and nests orthogonal splits up to 8 panes", () => {
    let layout: EditorLayoutNode = createDefaultSplitLayout(
      ["/p\0a.ts", "/p\0b.ts"],
      "/p\0a.ts",
    );
    expect(countEditorGroups(layout)).toBe(1);

    // Split vertical twice -> flattens into single 3-column branch.
    const v1 = splitEditorGroup(layout, "group-1", "vertical");
    expect(v1.limitReached).toBe(false);
    expect(v1.layout.kind).toBe("branch");
    layout = v1.layout;

    const v2 = splitEditorGroup(layout, "group-1", "vertical");
    layout = v2.layout;
    expect(layout.kind).toBe("branch");
    if (layout.kind === "branch") {
      expect(layout.direction).toBe("vertical");
      expect(layout.children).toHaveLength(3);
      expect(layout.sizes[0]).toBeCloseTo(25, 2);
      expect(layout.sizes[1]).toBeCloseTo(25, 2);
      expect(layout.sizes[2]).toBeCloseTo(50, 2);
    }

    // Orthogonal horizontal split on group-2 nests inside a horizontal sub-branch.
    const h1 = splitEditorGroup(layout, "group-2", "horizontal", "/p\0b.ts");
    layout = h1.layout;
    expect(countEditorGroups(layout)).toBe(4);

    // Keep splitting up to MAX_EDITOR_SPLITS (8).
    for (let i = 4; i < MAX_EDITOR_SPLITS; i++) {
      const target = listEditorGroups(layout).at(-1)!;
      const res = splitEditorGroup(layout, target.id, "horizontal");
      expect(res.limitReached).toBe(false);
      layout = res.layout;
    }
    expect(countEditorGroups(layout)).toBe(8);

    // 9th split is rejected cleanly.
    const capped = splitEditorGroup(layout, "group-1", "vertical");
    expect(capped.limitReached).toBe(true);
    expect(countEditorGroups(capped.layout)).toBe(8);
  });

  it("closes active panes, unwraps branches, and selects nearest sibling focus", () => {
    let layout: EditorLayoutNode = createDefaultSplitLayout(
      ["/p\0a.ts"],
      "/p\0a.ts",
    );
    const s1 = splitEditorGroup(layout, "group-1", "vertical");
    layout = s1.layout;
    const s2 = splitEditorGroup(layout, s1.newGroupId!, "horizontal");
    layout = s2.layout;
    expect(countEditorGroups(layout)).toBe(3);

    const closedMid = closeEditorGroup(layout, s2.newGroupId!);
    expect(closedMid.closed).toBe(true);
    expect(closedMid.nextFocusGroupId).toBe(s1.newGroupId);
    expect(countEditorGroups(closedMid.layout)).toBe(2);
    expect(closedMid.layout.kind).toBe("branch");

    const closedLastSplit = closeEditorGroup(closedMid.layout, s1.newGroupId!);
    expect(closedLastSplit.closed).toBe(true);
    expect(closedLastSplit.layout.kind).toBe("leaf");
    expect(closedLastSplit.nextFocusGroupId).toBe("group-1");

    // Closing the final root pane is a safe no-op.
    const cannotCloseRoot = closeEditorGroup(closedLastSplit.layout, "group-1");
    expect(cannotCloseRoot.closed).toBe(false);
    expect(countEditorGroups(cannotCloseRoot.layout)).toBe(1);
  });

  it("resizes and equalizes split branches while clamping to minimum ratios", () => {
    let layout: EditorLayoutNode = createDefaultSplitLayout(
      ["/p\0a.ts"],
      "/p\0a.ts",
    );
    layout = splitEditorGroup(layout, "group-1", "vertical").layout;
    expect(layout.kind).toBe("branch");
    if (layout.kind === "branch") {
      const resized = resizeSplitBranch(layout, layout.id, 0, 2);
      if (resized.kind === "branch") {
        expect(resized.sizes[0]).toBeGreaterThanOrEqual(12);
        expect(resized.sizes[0] + resized.sizes[1]).toBeCloseTo(100, 4);
      }
      const equalized = equalizeSplitBranch(resized, layout.id);
      if (equalized.kind === "branch") {
        expect(equalized.sizes[0]).toBeCloseTo(50, 4);
        expect(equalized.sizes[1]).toBeCloseTo(50, 4);
      }
    }
  });

  it("manages per-group tabs, rename/prune sync, cycling, and JSON round-trip", () => {
    let layout: EditorLayoutNode = createDefaultSplitLayout(
      ["/p\0a.ts"],
      "/p\0a.ts",
    );
    const s1 = splitEditorGroup(layout, "group-1", "vertical", "/p\0a.ts");
    layout = openDocumentInGroup(s1.layout, s1.newGroupId!, "/p\0b.ts").layout;
    layout = selectTabInGroup(layout, s1.newGroupId!, "/p\0a.ts");
    expect(cycleFocusedGroup(layout, "group-1", 1)).toBe(s1.newGroupId);

    const closedTab = closeTabInGroup(layout, s1.newGroupId!, "/p\0a.ts");
    expect(
      listEditorGroups(closedTab).find((g) => g.id === s1.newGroupId)
        ?.activeTabKey,
    ).toBe("/p\0b.ts");

    const remapped = remapLayoutKeys(layout, (k) =>
      k === "/p\0b.ts" ? "/p\0b-renamed.ts" : k,
    );
    const pruned = pruneLayoutKeys(remapped, new Set(["/p\0b-renamed.ts"]));
    expect(
      removeDocumentFromLayout(pruned, "/p\0b-renamed.ts").kind === "branch",
    ).toBe(true);

    const pathMap = new Map([
      ["/p\0a.ts", "a.ts"],
      ["/p\0b.ts", "b.ts"],
    ]);
    const json = serializeSplitLayout(layout, s1.newGroupId!, pathMap);
    const restored = deserializeSplitLayout(
      json,
      "/p",
      new Set(["/p\0a.ts", "/p\0b.ts"]),
    );
    expect(restored.focusedGroupId).toBe(s1.newGroupId);
    expect(countEditorGroups(restored.layout)).toBe(2);
  });

  it("navigates left/right/up/down across nested vertical and horizontal splits", () => {
    // [ group-1 (left) | [ group-2 (top-right) / group-3 (bottom-right) ] ]
    let layout: EditorLayoutNode = createDefaultSplitLayout(
      ["/p\0a.ts"],
      "/p\0a.ts",
    );
    const right = splitEditorGroup(layout, "group-1", "vertical");
    layout = right.layout;
    const rightGroup = right.newGroupId!;
    const bottomRight = splitEditorGroup(layout, rightGroup, "horizontal");
    layout = bottomRight.layout;
    const bottomRightGroup = bottomRight.newGroupId!;

    expect(findAdjacentEditorGroup(layout, "group-1", "right")).toBe(
      rightGroup,
    );
    expect(findAdjacentEditorGroup(layout, "group-1", "left")).toBe("group-1");
    expect(findAdjacentEditorGroup(layout, rightGroup, "down")).toBe(
      bottomRightGroup,
    );
    expect(findAdjacentEditorGroup(layout, bottomRightGroup, "up")).toBe(
      rightGroup,
    );
    expect(findAdjacentEditorGroup(layout, bottomRightGroup, "left")).toBe(
      "group-1",
    );
    expect(findAdjacentEditorGroup(layout, rightGroup, "right")).toBe(
      rightGroup,
    );
  });
});
