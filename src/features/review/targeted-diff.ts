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
   * The base text with only the stop's region reverted. Everything outside the
   * stop is the modified text, so the diff editor draws highlights for this stop alone.
   */
  original: string;
  target: TargetRange;
}

/** First and last modified-file line a hunk touches. A removal-only hunk touches the line before it. */
function hunkLines(hunk: DiffHunk): [number, number] {
  const first = Math.max(1, hunk.newStart);
  const last = hunk.newCount === 0 ? first : hunk.newStart + hunk.newCount - 1;
  return [first, last];
}

/** 0-based modified index where the hunk's lines begin. */
function newIndex(hunk: DiffHunk): number {
  return hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1;
}

/** 0-based original index where the hunk's removed lines begin. */
function oldIndex(hunk: DiffHunk): number {
  return hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  return (
    normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized
  ).split("\n");
}

/**
 * Maps a boundary before modified index `index` to the matching boundary in the
 * original. A boundary inside a replacement is never passed here, because the
 * region is widened to whole replacements first.
 */
function originalBoundary(
  hunks: readonly DiffHunk[],
  index: number,
  isStart: boolean,
): number {
  let delta = 0;
  for (const hunk of hunks) {
    const start = newIndex(hunk);
    if (hunk.newCount === 0) {
      if (start < index) {
        delta += hunk.oldCount;
        continue;
      }
      if (start === index) {
        // A removal at the start boundary belongs to the stop only when it is
        // attributed to line 1, which happens for a removal at the top of the file.
        const belongs = isStart && index === 0;
        return belongs ? oldIndex(hunk) : oldIndex(hunk) + hunk.oldCount;
      }
      break;
    }
    if (start + hunk.newCount <= index) {
      delta += hunk.oldCount - hunk.newCount;
      continue;
    }
    if (start >= index) break;
    return oldIndex(hunk);
  }
  return index + delta;
}

/**
 * Narrows a diff to one walkthrough stop. The base text is rebuilt so that only
 * the stop's lines differ from the modified file. Returns null when no hunk
 * falls inside the stop.
 */
export function buildTargetedDiff(
  original: string,
  modified: string,
  stop: { startLine: number; endLine: number },
): TargetedDiff | null {
  const hunks = computeDiffHunks(original, modified);
  let regionStart = stop.startLine - 1;
  let regionEnd = stop.endLine;
  let targetStart = Infinity;
  let targetEnd = -Infinity;

  for (const hunk of hunks) {
    const [first, last] = hunkLines(hunk);
    if (first > stop.endLine || last < stop.startLine) continue;
    targetStart = Math.min(targetStart, Math.max(first, stop.startLine));
    targetEnd = Math.max(targetEnd, Math.min(last, stop.endLine));

    if (hunk.oldCount > 0 && hunk.newCount > 0) {
      const begin = newIndex(hunk);
      const finish = begin + hunk.newCount;
      if (begin < regionStart && regionStart < finish) regionStart = begin;
      if (begin < regionEnd && regionEnd < finish) regionEnd = finish;
    }
  }
  if (targetStart > targetEnd) return null;

  const modifiedLines = splitLines(modified);
  const originalLines = splitLines(original);
  const baseStart = originalBoundary(hunks, regionStart, true);
  const baseEnd = originalBoundary(hunks, regionEnd, false);
  const lines = modifiedLines
    .slice(0, regionStart)
    .concat(
      originalLines.slice(baseStart, baseEnd),
      modifiedLines.slice(regionEnd),
    );

  const text = lines.join("\n");
  return {
    original: modified.endsWith("\n") ? `${text}\n` : text,
    target: {
      startLine: targetStart,
      endLine: targetEnd,
      centerLine: Math.floor((targetStart + targetEnd) / 2),
    },
  };
}
