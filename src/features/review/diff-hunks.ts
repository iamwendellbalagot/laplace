export interface DiffHunk {
  index: number;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  header: string;
  removedLines: string[];
  addedLines: string[];
  snippet: string;
}

function splitLinesForDiff(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const trimmed = normalized.endsWith("\n")
    ? normalized.slice(0, -1)
    : normalized;
  return trimmed.split("\n");
}

interface EditOp {
  type: "equal" | "delete" | "insert";
  oldIdx: number;
  newIdx: number;
  line: string;
}

/** Above this many changed lines, one replace-everything hunk keeps memory bounded. */
const MAX_EDIT_DISTANCE = 2_000;

/**
 * True when diagonal `k` at step `d` was reached by moving down (an insertion)
 * rather than right (a deletion). `get` reads the previous step's furthest x.
 */
function reachedDown(
  get: (k: number) => number,
  k: number,
  d: number,
): boolean {
  if (k - 1 < -(d - 1)) return true;
  return k + 1 <= d - 1 && get(k - 1) < get(k + 1);
}

/**
 * Shortest line edit script between `a` and `b` (Myers' O((N+M)·D) algorithm),
 * so scattered edits in a long file stay separate instead of merging into one
 * hunk. Indices are offset by `base` to point into the whole file.
 */
function editOps(
  a: readonly string[],
  b: readonly string[],
  base: number,
): EditOp[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const center = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let depth = -1;

  for (let d = 0; depth < 0 && d <= max && d <= MAX_EDIT_DISTANCE; d++) {
    trace.push(v.slice(center - d - 1, center + d + 2));
    for (let k = -d; k <= d && depth < 0; k += 2) {
      const down = reachedDown((c) => v[center + c], k, d);
      let x = down ? v[center + k + 1] : v[center + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[center + k] = x;
      if (x >= n && y >= m) depth = d;
    }
  }

  if (depth < 0) {
    return [
      ...a.map((line, i) => ({
        type: "delete" as const,
        oldIdx: base + i,
        newIdx: base,
        line,
      })),
      ...b.map((line, j) => ({
        type: "insert" as const,
        oldIdx: base + n,
        newIdx: base + j,
        line,
      })),
    ];
  }

  const ops: EditOp[] = [];
  let x = n;
  let y = m;
  for (let d = depth; d > 0; d--) {
    const snap = trace[d];
    const k = x - y;
    const down = reachedDown((c) => snap[c + d + 1], k, d);
    const prevK = down ? k + 1 : k - 1;
    const prevX = snap[prevK + d + 1];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      ops.push({
        type: "equal",
        oldIdx: base + x,
        newIdx: base + y,
        line: a[x],
      });
    }
    if (down) {
      ops.push({
        type: "insert",
        oldIdx: base + prevX,
        newIdx: base + prevY,
        line: b[prevY],
      });
    } else {
      ops.push({
        type: "delete",
        oldIdx: base + prevX,
        newIdx: base + prevY,
        line: a[prevX],
      });
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0) {
    x--;
    y--;
    ops.push({ type: "equal", oldIdx: base + x, newIdx: base + y, line: a[x] });
  }
  return ops.reverse();
}

/**
 * Computes tight contiguous diff hunks whose coordinates match
 * Rust's `apply_hunk_revert_text` 1-based unified slicing rules.
 */
export function computeDiffHunks(
  original: string,
  modified: string,
): DiffHunk[] {
  if (original === modified) return [];
  const oldLines = splitLinesForDiff(original);
  const newLines = splitLinesForDiff(modified);

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (
    oldEnd > prefix &&
    newEnd > prefix &&
    oldLines[oldEnd - 1] === newLines[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }

  const midOldLen = oldEnd - prefix;
  const midNewLen = newEnd - prefix;

  if (midOldLen === 0 && midNewLen === 0) return [];

  const ops = editOps(
    oldLines.slice(prefix, oldEnd),
    newLines.slice(prefix, newEnd),
    prefix,
  );

  const hunks: DiffHunk[] = [];
  let idx = 0;
  while (idx < ops.length) {
    if (ops[idx].type === "equal") {
      idx++;
      continue;
    }
    const startIdx = idx;
    const removedLines: string[] = [];
    const addedLines: string[] = [];
    let firstOldIdx: number | undefined;
    let firstNewIdx: number | undefined;

    while (idx < ops.length && ops[idx].type !== "equal") {
      const op = ops[idx];
      if (op.type === "delete") {
        firstOldIdx ??= op.oldIdx;
        removedLines.push(op.line);
      } else {
        firstNewIdx ??= op.newIdx;
        addedLines.push(op.line);
      }
      idx++;
    }

    const oldCount = removedLines.length;
    const newCount = addedLines.length;
    const anchorOldIdx = ops[startIdx].oldIdx;
    const anchorNewIdx = ops[startIdx].newIdx;
    const oldStart =
      oldCount === 0 ? anchorOldIdx : (firstOldIdx ?? anchorOldIdx) + 1;
    const newStart =
      newCount === 0 ? anchorNewIdx : (firstNewIdx ?? anchorNewIdx) + 1;

    hunks.push({
      index: hunks.length,
      oldStart,
      oldCount,
      newStart,
      newCount,
      header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      removedLines,
      addedLines,
      snippet: formatHunkSnippet(removedLines, addedLines),
    });
  }

  return hunks;
}

function formatHunkSnippet(removed: string[], added: string[]): string {
  const lines = [
    ...removed.slice(0, 12).map((line) => `- ${line}`),
    ...added.slice(0, 12).map((line) => `+ ${line}`),
  ];
  return lines.join("\n");
}

export function impactRoleLabel(role: string): string {
  switch (role) {
    case "backend":
      return "Backend & Data";
    case "api_service":
      return "API & Services";
    case "state":
      return "State & Stores";
    case "tests":
      return "Tests";
    case "config_docs":
      return "Config & Docs";
    case "ui":
      return "UI & Views";
    default:
      return role;
  }
}
