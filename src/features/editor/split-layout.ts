export const MAX_EDITOR_SPLITS = 8;

export type SplitDirection = "vertical" | "horizontal";
export type SplitNavDirection = "left" | "right" | "up" | "down";

export interface EditorGroupNode {
  kind: "leaf";
  id: string;
  tabKeys: string[];
  activeTabKey?: string;
}

export interface EditorSplitBranch {
  kind: "branch";
  id: string;
  direction: SplitDirection;
  sizes: number[];
  children: EditorLayoutNode[];
}

export type EditorLayoutNode = EditorGroupNode | EditorSplitBranch;

interface SerializedLeaf {
  kind: "leaf";
  id: string;
  tabs: string[];
  activeTab?: string;
}

interface SerializedBranch {
  kind: "branch";
  id: string;
  direction: SplitDirection;
  sizes: number[];
  children: SerializedNode[];
}

type SerializedNode = SerializedLeaf | SerializedBranch;

interface SerializedSplitLayout {
  version: 1;
  focusedGroupId: string;
  tree: SerializedNode;
}

export function createDefaultSplitLayout(
  tabKeys: string[] = [],
  activeTabKey?: string,
): EditorGroupNode {
  const uniqueTabs = [...new Set(tabKeys)];
  const resolvedActive =
    activeTabKey && uniqueTabs.includes(activeTabKey)
      ? activeTabKey
      : uniqueTabs[0];
  return {
    kind: "leaf",
    id: "group-1",
    tabKeys: uniqueTabs,
    activeTabKey: resolvedActive,
  };
}

export function listEditorGroups(node: EditorLayoutNode): EditorGroupNode[] {
  if (node.kind === "leaf") return [node];
  return node.children.flatMap((child) => listEditorGroups(child));
}

export function countEditorGroups(node: EditorLayoutNode): number {
  if (node.kind === "leaf") return 1;
  return node.children.reduce(
    (sum, child) => sum + countEditorGroups(child),
    0,
  );
}

export function findEditorGroup(
  node: EditorLayoutNode,
  groupId: string,
): EditorGroupNode | undefined {
  if (node.kind === "leaf") {
    return node.id === groupId ? node : undefined;
  }
  for (const child of node.children) {
    const found = findEditorGroup(child, groupId);
    if (found) return found;
  }
  return undefined;
}

function maxNumericSuffix(node: EditorLayoutNode, prefix: string): number {
  const selfNum = node.id.startsWith(`${prefix}-`)
    ? Number(node.id.slice(prefix.length + 1))
    : 0;
  const validSelf = Number.isFinite(selfNum) ? selfNum : 0;
  if (node.kind === "leaf") return validSelf;
  return node.children.reduce(
    (max, child) => Math.max(max, maxNumericSuffix(child, prefix)),
    validSelf,
  );
}

function nextNodeId(
  root: EditorLayoutNode,
  prefix: "group" | "branch",
): string {
  return `${prefix}-${maxNumericSuffix(root, prefix) + 1}`;
}

function normalizeSizes(sizes: number[], count: number): number[] {
  if (count <= 0) return [];
  if (sizes.length !== count) {
    return Array.from({ length: count }, () => 100 / count);
  }
  const safe = sizes.map((v) => (Number.isFinite(v) && v > 0 ? v : 1));
  const total = safe.reduce((sum, v) => sum + v, 0);
  if (total <= 0) {
    return Array.from({ length: count }, () => 100 / count);
  }
  return safe.map((v) => (v / total) * 100);
}

export function splitEditorGroup(
  root: EditorLayoutNode,
  targetGroupId: string,
  direction: SplitDirection,
  initialTabKey?: string,
): { layout: EditorLayoutNode; newGroupId?: string; limitReached: boolean } {
  if (countEditorGroups(root) >= MAX_EDITOR_SPLITS) {
    return { layout: root, limitReached: true };
  }
  const targetLeaf =
    findEditorGroup(root, targetGroupId) ?? listEditorGroups(root)[0];
  if (!targetLeaf) {
    return { layout: root, limitReached: false };
  }

  const seedKey =
    initialTabKey ?? targetLeaf.activeTabKey ?? targetLeaf.tabKeys[0];
  const newGroupId = nextNodeId(root, "group");
  const newLeaf: EditorGroupNode = {
    kind: "leaf",
    id: newGroupId,
    tabKeys: seedKey ? [seedKey] : [],
    activeTabKey: seedKey,
  };
  const nextBranchId = nextNodeId(root, "branch");

  const insertInto = (node: EditorLayoutNode): EditorLayoutNode => {
    if (node.kind === "leaf") {
      if (node.id !== targetLeaf.id) return node;
      return {
        kind: "branch",
        id: nextBranchId,
        direction,
        sizes: [50, 50],
        children: [node, newLeaf],
      };
    }

    const directIndex = node.children.findIndex(
      (child) => child.kind === "leaf" && child.id === targetLeaf.id,
    );
    if (directIndex >= 0 && node.direction === direction) {
      const normalized = normalizeSizes(node.sizes, node.children.length);
      const splitWeight = normalized[directIndex] ?? 100 / node.children.length;
      const half = splitWeight / 2;
      const nextChildren = [
        ...node.children.slice(0, directIndex + 1),
        newLeaf,
        ...node.children.slice(directIndex + 1),
      ];
      const nextSizes = [
        ...normalized.slice(0, directIndex),
        half,
        half,
        ...normalized.slice(directIndex + 1),
      ];
      return {
        ...node,
        children: nextChildren,
        sizes: normalizeSizes(nextSizes, nextChildren.length),
      };
    }

    let changed = false;
    const nextChildren = node.children.map((child) => {
      const updated = insertInto(child);
      if (updated !== child) changed = true;
      return updated;
    });
    return changed ? { ...node, children: nextChildren } : node;
  };

  return {
    layout: insertInto(root),
    newGroupId,
    limitReached: false,
  };
}

export function closeEditorGroup(
  root: EditorLayoutNode,
  targetGroupId: string,
): { layout: EditorLayoutNode; nextFocusGroupId: string; closed: boolean } {
  const leaves = listEditorGroups(root);
  if (leaves.length <= 1) {
    return {
      layout: root,
      nextFocusGroupId: leaves[0]?.id ?? targetGroupId,
      closed: false,
    };
  }
  const targetIndex = leaves.findIndex((leaf) => leaf.id === targetGroupId);
  if (targetIndex < 0) {
    return {
      layout: root,
      nextFocusGroupId: leaves[0].id,
      closed: false,
    };
  }
  const fallbackLeaf =
    leaves[targetIndex - 1] ?? leaves[targetIndex + 1] ?? leaves[0];

  const removeFrom = (node: EditorLayoutNode): EditorLayoutNode | null => {
    if (node.kind === "leaf") {
      return node.id === targetGroupId ? null : node;
    }

    const nextChildren: EditorLayoutNode[] = [];
    const nextSizes: number[] = [];
    const currentSizes = normalizeSizes(node.sizes, node.children.length);
    for (let i = 0; i < node.children.length; i++) {
      const updatedChild = removeFrom(node.children[i]);
      if (updatedChild) {
        nextChildren.push(updatedChild);
        nextSizes.push(currentSizes[i] ?? 100 / node.children.length);
      }
    }

    if (nextChildren.length === 0) return null;
    if (nextChildren.length === 1) return nextChildren[0];
    return {
      ...node,
      children: nextChildren,
      sizes: normalizeSizes(nextSizes, nextChildren.length),
    };
  };

  const pruned = removeFrom(root) ?? createDefaultSplitLayout();
  return {
    layout: pruned,
    nextFocusGroupId: fallbackLeaf.id,
    closed: true,
  };
}

export function resizeSplitBranch(
  root: EditorLayoutNode,
  branchId: string,
  dividerIndex: number,
  nextFirstSize: number,
): EditorLayoutNode {
  if (root.kind === "leaf") return root;
  if (root.id === branchId) {
    if (dividerIndex < 0 || dividerIndex >= root.children.length - 1) {
      return root;
    }
    const sizes = normalizeSizes(root.sizes, root.children.length);
    const pairTotal = sizes[dividerIndex] + sizes[dividerIndex + 1];
    const minFraction = Math.min(12, pairTotal / 3);
    const clampedFirst = Math.max(
      minFraction,
      Math.min(pairTotal - minFraction, nextFirstSize),
    );
    const nextSizes = [...sizes];
    nextSizes[dividerIndex] = clampedFirst;
    nextSizes[dividerIndex + 1] = pairTotal - clampedFirst;
    return { ...root, sizes: normalizeSizes(nextSizes, root.children.length) };
  }

  let changed = false;
  const nextChildren = root.children.map((child) => {
    const updated = resizeSplitBranch(
      child,
      branchId,
      dividerIndex,
      nextFirstSize,
    );
    if (updated !== child) changed = true;
    return updated;
  });
  return changed ? { ...root, children: nextChildren } : root;
}

export function equalizeSplitBranch(
  root: EditorLayoutNode,
  branchId: string,
): EditorLayoutNode {
  if (root.kind === "leaf") return root;
  if (root.id === branchId) {
    const count = root.children.length;
    return {
      ...root,
      sizes: Array.from({ length: count }, () => 100 / count),
    };
  }
  let changed = false;
  const nextChildren = root.children.map((child) => {
    const updated = equalizeSplitBranch(child, branchId);
    if (updated !== child) changed = true;
    return updated;
  });
  return changed ? { ...root, children: nextChildren } : root;
}

function mapLeaves(
  root: EditorLayoutNode,
  visitor: (leaf: EditorGroupNode) => EditorGroupNode,
): EditorLayoutNode {
  if (root.kind === "leaf") return visitor(root);
  let changed = false;
  const nextChildren = root.children.map((child) => {
    const updated = mapLeaves(child, visitor);
    if (updated !== child) changed = true;
    return updated;
  });
  return changed ? { ...root, children: nextChildren } : root;
}

export function openDocumentInGroup(
  root: EditorLayoutNode,
  targetGroupId: string,
  documentKey: string,
): { layout: EditorLayoutNode; resolvedGroupId: string } {
  const target =
    findEditorGroup(root, targetGroupId) ?? listEditorGroups(root)[0];
  const resolvedGroupId = target?.id ?? "group-1";
  const nextLayout = mapLeaves(root, (leaf) => {
    if (leaf.id !== resolvedGroupId) return leaf;
    const hasTab = leaf.tabKeys.includes(documentKey);
    const nextTabs = hasTab ? leaf.tabKeys : [...leaf.tabKeys, documentKey];
    return {
      ...leaf,
      tabKeys: nextTabs,
      activeTabKey: documentKey,
    };
  });
  return { layout: nextLayout, resolvedGroupId };
}

export function selectTabInGroup(
  root: EditorLayoutNode,
  groupId: string,
  documentKey: string,
): EditorLayoutNode {
  return mapLeaves(root, (leaf) => {
    if (leaf.id !== groupId) return leaf;
    const nextTabs = leaf.tabKeys.includes(documentKey)
      ? leaf.tabKeys
      : [...leaf.tabKeys, documentKey];
    return {
      ...leaf,
      tabKeys: nextTabs,
      activeTabKey: documentKey,
    };
  });
}

export function closeTabInGroup(
  root: EditorLayoutNode,
  groupId: string,
  documentKey: string,
): EditorLayoutNode {
  return mapLeaves(root, (leaf) => {
    if (leaf.id !== groupId) return leaf;
    const closedIndex = leaf.tabKeys.indexOf(documentKey);
    if (closedIndex < 0) return leaf;
    const nextTabs = leaf.tabKeys.filter((key) => key !== documentKey);
    const nextActive =
      leaf.activeTabKey === documentKey
        ? (nextTabs[closedIndex] ?? nextTabs[closedIndex - 1] ?? nextTabs[0])
        : leaf.activeTabKey;
    return {
      ...leaf,
      tabKeys: nextTabs,
      activeTabKey: nextActive,
    };
  });
}

export function removeDocumentFromLayout(
  root: EditorLayoutNode,
  documentKey: string,
): EditorLayoutNode {
  return mapLeaves(root, (leaf) => {
    const closedIndex = leaf.tabKeys.indexOf(documentKey);
    if (closedIndex < 0 && leaf.activeTabKey !== documentKey) return leaf;
    const nextTabs = leaf.tabKeys.filter((key) => key !== documentKey);
    const nextActive =
      leaf.activeTabKey === documentKey
        ? (nextTabs[closedIndex] ?? nextTabs[closedIndex - 1] ?? nextTabs[0])
        : leaf.activeTabKey;
    return {
      ...leaf,
      tabKeys: nextTabs,
      activeTabKey: nextActive,
    };
  });
}

export function remapLayoutKeys(
  root: EditorLayoutNode,
  remapKey: (key: string) => string,
): EditorLayoutNode {
  return mapLeaves(root, (leaf) => {
    const nextTabs = [...new Set(leaf.tabKeys.map(remapKey))];
    const nextActive = leaf.activeTabKey
      ? remapKey(leaf.activeTabKey)
      : undefined;
    return {
      ...leaf,
      tabKeys: nextTabs,
      activeTabKey:
        nextActive && nextTabs.includes(nextActive) ? nextActive : nextTabs[0],
    };
  });
}

export function pruneLayoutKeys(
  root: EditorLayoutNode,
  validKeys: ReadonlySet<string>,
): EditorLayoutNode {
  return mapLeaves(root, (leaf) => {
    const nextTabs = leaf.tabKeys.filter((key) => validKeys.has(key));
    const nextActive =
      leaf.activeTabKey && nextTabs.includes(leaf.activeTabKey)
        ? leaf.activeTabKey
        : nextTabs[0];
    return {
      ...leaf,
      tabKeys: nextTabs,
      activeTabKey: nextActive,
    };
  });
}

export function cycleFocusedGroup(
  root: EditorLayoutNode,
  focusedGroupId: string,
  step: 1 | -1 = 1,
): string {
  const leaves = listEditorGroups(root);
  if (leaves.length === 0) return focusedGroupId;
  const idx = leaves.findIndex((leaf) => leaf.id === focusedGroupId);
  if (idx < 0) return leaves[0].id;
  const nextIndex = (idx + step + leaves.length) % leaves.length;
  return leaves[nextIndex].id;
}

interface VirtualLeafRect {
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
}

function collectLeafRects(
  node: EditorLayoutNode,
  x0 = 0,
  y0 = 0,
  x1 = 100,
  y1 = 100,
  out: VirtualLeafRect[] = [],
): VirtualLeafRect[] {
  if (node.kind === "leaf") {
    out.push({
      id: node.id,
      x0,
      y0,
      x1,
      y1,
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2,
    });
    return out;
  }

  const weights = normalizeSizes(node.sizes, node.children.length);
  const width = x1 - x0;
  const height = y1 - y0;
  let offset = 0;

  for (let i = 0; i < node.children.length; i++) {
    const frac = (weights[i] ?? 100 / node.children.length) / 100;
    if (node.direction === "vertical") {
      const childX0 = x0 + offset * width;
      const childX1 =
        i === node.children.length - 1 ? x1 : childX0 + frac * width;
      collectLeafRects(node.children[i], childX0, y0, childX1, y1, out);
    } else {
      const childY0 = y0 + offset * height;
      const childY1 =
        i === node.children.length - 1 ? y1 : childY0 + frac * height;
      collectLeafRects(node.children[i], x0, childY0, x1, childY1, out);
    }
    offset += frac;
  }
  return out;
}

export function findAdjacentEditorGroup(
  root: EditorLayoutNode,
  focusedGroupId: string,
  direction: SplitNavDirection,
): string {
  const rects = collectLeafRects(root);
  const current = rects.find((r) => r.id === focusedGroupId);
  if (!current || rects.length <= 1) return focusedGroupId;

  const eps = 0.05;
  const candidates = rects.filter((r) => {
    if (r.id === current.id) return false;
    switch (direction) {
      case "left":
        return r.x1 <= current.x0 + eps;
      case "right":
        return r.x0 >= current.x1 - eps;
      case "up":
        return r.y1 <= current.y0 + eps;
      case "down":
        return r.y0 >= current.y1 - eps;
    }
  });

  if (candidates.length === 0) return focusedGroupId;

  const isHorizontalNav = direction === "left" || direction === "right";
  candidates.sort((a, b) => {
    const score = (c: VirtualLeafRect) => {
      const overlap = isHorizontalNav
        ? Math.min(c.y1, current.y1) - Math.max(c.y0, current.y0)
        : Math.min(c.x1, current.x1) - Math.max(c.x0, current.x0);
      const hasOverlap = overlap > eps ? 0 : 1;
      const primaryGap =
        direction === "left"
          ? Math.max(0, current.x0 - c.x1)
          : direction === "right"
            ? Math.max(0, c.x0 - current.x1)
            : direction === "up"
              ? Math.max(0, current.y0 - c.y1)
              : Math.max(0, c.y0 - current.y1);
      const perpDist = isHorizontalNav
        ? Math.abs(c.cy - current.cy)
        : Math.abs(c.cx - current.cx);
      return [hasOverlap, Math.round(primaryGap * 100), perpDist];
    };
    const [ao, ag, ap] = score(a);
    const [bo, bg, bp] = score(b);
    return ao - bo || ag - bg || ap - bp;
  });

  return candidates[0].id;
}

export function serializeSplitLayout(
  root: EditorLayoutNode,
  focusedGroupId: string,
  pathByKey: ReadonlyMap<string, string>,
): string | null {
  const serializeNode = (node: EditorLayoutNode): SerializedNode => {
    if (node.kind === "leaf") {
      const tabs = node.tabKeys
        .map((key) => pathByKey.get(key))
        .filter((p): p is string => Boolean(p));
      const activeTab = node.activeTabKey
        ? pathByKey.get(node.activeTabKey)
        : undefined;
      return {
        kind: "leaf",
        id: node.id,
        tabs,
        activeTab: activeTab && tabs.includes(activeTab) ? activeTab : tabs[0],
      };
    }
    return {
      kind: "branch",
      id: node.id,
      direction: node.direction,
      sizes: normalizeSizes(node.sizes, node.children.length),
      children: node.children.map(serializeNode),
    };
  };

  try {
    const payload: SerializedSplitLayout = {
      version: 1,
      focusedGroupId,
      tree: serializeNode(root),
    };
    return JSON.stringify(payload);
  } catch {
    return null;
  }
}

export function deserializeSplitLayout(
  rawJson: string | null | undefined,
  projectId: string,
  validKeys: ReadonlySet<string>,
  fallbackActiveKey?: string,
  fallbackSplitKey?: string,
): { layout: EditorLayoutNode; focusedGroupId: string } {
  const fallback = (): { layout: EditorLayoutNode; focusedGroupId: string } => {
    const openList = [...validKeys];
    const base = createDefaultSplitLayout(openList, fallbackActiveKey);
    if (fallbackSplitKey && validKeys.has(fallbackSplitKey)) {
      const split = splitEditorGroup(
        base,
        base.id,
        "vertical",
        fallbackSplitKey,
      );
      return { layout: split.layout, focusedGroupId: base.id };
    }
    return { layout: base, focusedGroupId: base.id };
  };

  if (!rawJson) return fallback();

  try {
    const parsed = JSON.parse(rawJson) as Partial<SerializedSplitLayout>;
    if (parsed.version !== 1 || !parsed.tree) return fallback();

    let remainingLeaves = MAX_EDITOR_SPLITS;
    const seenIds = new Set<string>();
    const deserializeNode = (
      node: SerializedNode | undefined,
    ): EditorLayoutNode | null => {
      if (!node || typeof node !== "object") return null;
      if (node.kind === "leaf") {
        if (remainingLeaves <= 0) return null;
        remainingLeaves -= 1;
        const id =
          typeof node.id === "string" && node.id && !seenIds.has(node.id)
            ? node.id
            : `group-${seenIds.size + 1}`;
        seenIds.add(id);
        const tabKeys = Array.isArray(node.tabs)
          ? [
              ...new Set(
                node.tabs
                  .filter((p): p is string => typeof p === "string")
                  .map((rel) => `${projectId}\0${rel}`)
                  .filter((key) => validKeys.has(key)),
              ),
            ]
          : [];
        const activeKey =
          typeof node.activeTab === "string"
            ? `${projectId}\0${node.activeTab}`
            : undefined;
        return {
          kind: "leaf",
          id,
          tabKeys,
          activeTabKey:
            activeKey && tabKeys.includes(activeKey) ? activeKey : tabKeys[0],
        };
      }

      if (
        node.kind === "branch" &&
        (node.direction === "vertical" || node.direction === "horizontal") &&
        Array.isArray(node.children)
      ) {
        const children = node.children
          .map(deserializeNode)
          .filter((c): c is EditorLayoutNode => Boolean(c));
        if (children.length === 0) return null;
        if (children.length === 1) return children[0];
        const branchId =
          typeof node.id === "string" && node.id
            ? node.id
            : `branch-${seenIds.size + 1}`;
        const rawSizes = Array.isArray(node.sizes)
          ? node.sizes.filter((n): n is number => typeof n === "number")
          : [];
        return {
          kind: "branch",
          id: branchId,
          direction: node.direction,
          sizes: normalizeSizes(rawSizes, children.length),
          children,
        };
      }
      return null;
    };

    const tree = deserializeNode(parsed.tree);
    if (!tree) return fallback();

    // Ensure every open project doc appears in at least the focused/first group.
    const leaves = listEditorGroups(tree);
    const covered = new Set(leaves.flatMap((leaf) => leaf.tabKeys));
    const missing = [...validKeys].filter((key) => !covered.has(key));
    const focusLeaf =
      (parsed.focusedGroupId
        ? findEditorGroup(tree, parsed.focusedGroupId)
        : undefined) ?? leaves[0];
    if (!focusLeaf) return fallback();

    const reconciledTree =
      missing.length > 0
        ? mapLeaves(tree, (leaf) =>
            leaf.id === focusLeaf.id
              ? {
                  ...leaf,
                  tabKeys: [...leaf.tabKeys, ...missing],
                  activeTabKey: leaf.activeTabKey ?? missing[0],
                }
              : leaf,
          )
        : tree;
    return {
      layout: reconciledTree,
      focusedGroupId: focusLeaf.id,
    };
  } catch {
    return fallback();
  }
}
