import { computeDiffHunks } from "./diff-hunks";

/**
 * A logic block is a unit a developer reads as one idea: a top-level declaration,
 * or a section of a long one split at blank lines. Both the explain prompt and the
 * walkthrough call `deriveLogicBlocks`, so block indices match everywhere.
 */
export interface LogicBlock {
  index: number;
  name: string;
  header: string;
  /** 1-based inclusive line range in the modified file. */
  startLine: number;
  endLine: number;
  removedLines: string[];
  addedCount: number;
  /** 1-based modified-file lines that this block added or changed. */
  changedLines: number[];
}

interface Chunk {
  start: number;
  end: number;
}

const MAX_CHUNK_LINES = 60;
const MAX_SLICE_LINES = 90;
const MIN_SEGMENT_LINES = 4;
const DECLARATION =
  /^(export\s+)?(default\s+)?(async\s+)?(pub(\([^)]*\))?\s+)?(function|class|interface|type|enum|const|let|var|def|fn|func|struct|impl|trait|mod)\b|^@\w|^#\[/;
const CALL_KEYWORDS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "else",
  "try",
]);
const BOILERPLATE =
  /^(export\s+\*\s+from\b|export\s+\{[^}]*\}(\s+from\b.*)?;?$|["']use (client|server)["'];?$|\/\/|\/\*|\*)/;

function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  return (
    normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized
  ).split("\n");
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function isCloser(trimmed: string): boolean {
  return /^[)\]}][)\]}.;,]*$/.test(trimmed);
}

/** Import blocks, re-exports, directives, and comments carry no logic worth a walkthrough stop. */
function isBoilerplate(lines: readonly string[]): boolean {
  let inImport = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (inImport) {
      if (/\bfrom\b|;\s*$/.test(trimmed)) inImport = false;
      continue;
    }
    if (/^import\b/.test(trimmed)) {
      inImport = !/;\s*$/.test(trimmed) && !/\bfrom\b/.test(trimmed);
      continue;
    }
    if (BOILERPLATE.test(trimmed)) continue;
    return false;
  }
  return true;
}

function trimEnd(lines: readonly string[], chunk: Chunk): Chunk {
  let end = chunk.end;
  while (end > chunk.start && isBlank(lines[end])) end--;
  return { start: chunk.start, end };
}

function sliceChunk(chunk: Chunk): Chunk[] {
  const pieces: Chunk[] = [];
  for (let start = chunk.start; start <= chunk.end; start += MAX_CHUNK_LINES) {
    pieces.push({
      start,
      end: Math.min(chunk.end, start + MAX_CHUNK_LINES - 1),
    });
  }
  return pieces;
}

function splitNested(lines: readonly string[], chunk: Chunk): Chunk[] {
  const length = chunk.end - chunk.start + 1;
  if (length <= MAX_CHUNK_LINES) return [chunk];

  let nestedIndent: number | undefined;
  for (let i = chunk.start + 1; i <= chunk.end; i++) {
    if (isBlank(lines[i])) continue;
    if (indentOf(lines[i]) > 0) nestedIndent = indentOf(lines[i]);
    break;
  }
  if (nestedIndent === undefined) return sliceChunk(chunk);

  const cuts: number[] = [];
  for (let i = chunk.start + 1; i <= chunk.end; i++) {
    const line = lines[i];
    if (isBlank(line) || indentOf(line) !== nestedIndent) continue;
    if (isCloser(line.trim()) || !isBlank(lines[i - 1])) continue;
    cuts.push(i);
  }

  const segments: Chunk[] = [];
  let start = chunk.start;
  for (const cut of cuts) {
    if (cut - start < MIN_SEGMENT_LINES) continue;
    segments.push(trimEnd(lines, { start, end: cut - 1 }));
    start = cut;
  }
  segments.push({ start, end: chunk.end });

  return segments.flatMap((segment) =>
    segment.end - segment.start + 1 > MAX_SLICE_LINES
      ? sliceChunk(segment)
      : [segment],
  );
}

/** Splits file lines into declaration-level chunks, then splits oversized ones. */
function splitLogicChunks(lines: readonly string[]): Chunk[] {
  if (lines.length === 0) return [];
  const starts: number[] = [];
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || indentOf(line) !== 0 || isCloser(trimmed)) return;
    if (DECLARATION.test(trimmed)) starts.push(index);
  });
  if (starts[0] !== 0) starts.unshift(0);

  return starts
    .map((start, position) =>
      trimEnd(lines, {
        start,
        end: (starts[position + 1] ?? lines.length) - 1,
      }),
    )
    .filter((chunk) => chunk.end >= chunk.start)
    .flatMap((chunk) => splitNested(lines, chunk));
}

function nameFromHeader(header: string): string {
  const declared =
    /\b(?:function|class|interface|type|enum|const|let|var|def|fn|func|struct|impl|trait|mod)\s+([A-Za-z_$][\w$]*)/.exec(
      header,
    );
  if (declared) return declared[1];
  const called = /^([A-Za-z_$][\w$]*)\s*[(:=]/.exec(header);
  if (called && !CALL_KEYWORDS.has(called[1])) return `${called[1]}()`;
  return header.length > 60 ? `${header.slice(0, 57)}...` : header;
}

interface Span {
  chunk: Chunk;
  header: string;
  removedLines: string[];
  changedLines: number[];
}

/**
 * Derives the logic blocks that changed between `original` and `modified`, in
 * file order. Unchanged code and boilerplate-only changes (imports, re-exports,
 * comments) are left out.
 */
export function deriveLogicBlocks(
  original: string,
  modified: string,
): LogicBlock[] {
  const modifiedLines = splitLines(modified);
  if (modifiedLines.length === 0) {
    const removed = splitLines(original);
    if (removed.length === 0) return [];
    return [
      {
        index: 0,
        name: "Removed file",
        header: removed[0].trim(),
        startLine: 1,
        endLine: removed.length,
        removedLines: removed,
        addedCount: 0,
        changedLines: [],
      },
    ];
  }

  const hunks = computeDiffHunks(original, modified);
  if (hunks.length === 0) return [];
  const chunks = splitLogicChunks(modifiedLines);

  const clampLine = (line: number) =>
    Math.min(modifiedLines.length, Math.max(1, line));
  const chunkOf = (line: number) => {
    let position = 0;
    chunks.forEach((chunk, candidate) => {
      if (chunk.start + 1 <= line) position = candidate;
    });
    return position;
  };
  const touched = new Map<number, { removed: string[]; lines: number[] }>();
  const touch = (
    position: number,
    patch: { removed?: string[]; lines?: number[] },
  ) => {
    const entry = touched.get(position) ?? { removed: [], lines: [] };
    entry.removed.push(...(patch.removed ?? []));
    entry.lines.push(...(patch.lines ?? []));
    touched.set(position, entry);
  };

  for (const hunk of hunks) {
    if (hunk.addedLines.length === 0) {
      touch(chunkOf(clampLine(hunk.newStart + 1)), {
        removed: hunk.removedLines,
      });
      continue;
    }
    hunk.addedLines.forEach((_, offset) => {
      const line = clampLine(hunk.newStart + offset);
      touch(chunkOf(line), { lines: [line] });
    });
    touch(chunkOf(clampLine(hunk.newStart)), { removed: hunk.removedLines });
  }

  const spans: Span[] = [...touched.entries()]
    .sort(([a], [b]) => a - b)
    .map(([position, entry]) => {
      const chunk = chunks[position];
      let first = chunk.start;
      while (first < chunk.end && isBlank(modifiedLines[first])) first++;
      return {
        chunk,
        header: modifiedLines[first].trim(),
        removedLines: entry.removed,
        changedLines: entry.lines,
      };
    })
    .filter(
      (span) =>
        !(
          isBoilerplate(
            modifiedLines.slice(span.chunk.start, span.chunk.end + 1),
          ) && isBoilerplate(span.removedLines)
        ),
    );

  return spans.map((span, index) => ({
    index,
    name: nameFromHeader(span.header),
    header: span.header,
    startLine: span.chunk.start + 1,
    endLine: span.chunk.end + 1,
    removedLines: span.removedLines,
    addedCount: span.changedLines.length,
    changedLines: [...new Set(span.changedLines)].sort((a, b) => a - b),
  }));
}
