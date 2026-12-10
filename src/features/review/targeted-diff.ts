import { computeDiffHunks, type DiffHunk } from "./diff-hunks";

export interface TargetRange {
  /** 1-based modified-file lines this stop changes, inclusive. */
  startLine: number;
  endLine: number;
  /** Modified-file line at the middle of the change, where the view scrolls. */
  centerLine: number;
}

export interface TargetedDiff {
  /**
   * The base text with only the stop's hunks reverted. Every other hunk keeps
   * the modified text, so the diff editor draws highlights for this stop alone.
   */
  original: string;
  target: TargetRange;
}

function hunkLines(hunk: DiffHunk): [number, number] {
  const first = Math.max(1, hunk.newStart);
  const last = hunk.newCount === 0 ? first : hunk.newStart + hunk.newCount - 1;
  return [first, last];
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  return (
    normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized
  ).split("\n");
}

/**
 * Narrows a diff to one walkthrough stop. A removal-only hunk belongs to the
 * line before it, the same way `deriveLogicBlocks` attributes it. Returns null
 * when no hunk falls inside the stop.
 */
export function buildTargetedDiff(
  original: string,
  modified: string,
  stop: { startLine: number; endLine: number },
): TargetedDiff | null {
  const hunks = computeDiffHunks(original, modified);
  const picked = new Set<DiffHunk>();
  let startLine = Infinity;
  let endLine = -Infinity;
  for (const hunk of hunks) {
    const [first, last] = hunkLines(hunk);
    if (first > stop.endLine || last < stop.startLine) continue;
    picked.add(hunk);
    startLine = Math.min(startLine, first);
    endLine = Math.max(endLine, last);
  }
  if (picked.size === 0) return null;

  const modifiedLines = splitLines(modified);
  const out: string[] = [];
  const extend = (lines: readonly string[]) => {
    for (const line of lines) out.push(line);
  };
  let cursor = 0;
  for (const hunk of hunks) {
    const start = hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1;
    extend(modifiedLines.slice(cursor, start));
    extend(picked.has(hunk) ? hunk.removedLines : hunk.addedLines);
    cursor = start + hunk.newCount;
  }
  extend(modifiedLines.slice(cursor));

  const text = out.join("\n");
  return {
    original: modified.endsWith("\n") ? `${text}\n` : text,
    target: {
      startLine,
      endLine,
      centerLine: Math.floor((startLine + endLine) / 2),
    },
  };
}
