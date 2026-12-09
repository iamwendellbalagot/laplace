import type { GitRefDiffFile } from "../../services/contracts";
import { computeDiffHunks, type DiffHunk } from "./diff-hunks";
import { cleanJsonCandidate } from "./diff-lens";

export interface BranchExplainChapter {
  title: string;
  files: string[];
}

export interface BranchExplainBlock {
  hunkIndex: number;
  title: string;
  explanation: string;
}

export interface BranchExplainResult {
  overview: string;
  chapters: BranchExplainChapter[];
  blocksByPath: Record<string, BranchExplainBlock[]>;
  explainedPaths: string[];
  omittedPaths: string[];
  modelName: string | null;
  createdAt: number;
}

export interface BranchExplainSource {
  path: string;
  original: string;
  modified: string;
}

export interface BranchExplainPromptPlan {
  prompt: string;
  explainedPaths: string[];
  omittedPaths: string[];
  hunkCountByPath: Record<string, number>;
}

const MAX_MANIFEST_FILES = 120;
const MAX_BLOCK_CHARS = 48_000;
const MAX_REMOVED_LINES = 30;
const MAX_ADDED_LINES = 60;
const CONTEXT_LINES = 2;
const OTHER_CHAPTER_TITLE = "Other changes";
const UNREADABLE_MESSAGE =
  "Rook returned an unreadable branch explanation. Run it again.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObject(rawText: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanJsonCandidate(rawText));
  } catch {
    throw new Error(UNREADABLE_MESSAGE);
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.files)) {
    throw new Error(UNREADABLE_MESSAGE);
  }
  return parsed;
}

function formatBlock(
  index: number,
  hunk: DiffHunk,
  modifiedLines: readonly string[],
): string {
  const lines = [`[BLOCK ${index}] ${hunk.header}`];
  const newStart = Math.max(1, hunk.newStart);
  for (
    let lineNo = Math.max(1, newStart - CONTEXT_LINES);
    lineNo < newStart;
    lineNo++
  ) {
    const text = modifiedLines[lineNo - 1];
    if (text !== undefined) lines.push(`  ${lineNo}: ${text}`);
  }
  for (const line of hunk.removedLines.slice(0, MAX_REMOVED_LINES)) {
    lines.push(`- ${line}`);
  }
  if (hunk.removedLines.length > MAX_REMOVED_LINES) {
    lines.push(
      `... ${hunk.removedLines.length - MAX_REMOVED_LINES} more removed lines`,
    );
  }
  hunk.addedLines.slice(0, MAX_ADDED_LINES).forEach((line, offset) => {
    lines.push(`+ ${newStart + offset}: ${line}`);
  });
  if (hunk.addedLines.length > MAX_ADDED_LINES) {
    lines.push(
      `... ${hunk.addedLines.length - MAX_ADDED_LINES} more added lines`,
    );
  }
  return lines.join("\n");
}

/**
 * Numbers every diff block (hunk) so Rook can explain each one by index. Blocks
 * are packed in manifest order until the budget is spent; a file keeps the
 * blocks that fit, and files with none left are reported as omitted.
 */
export function buildBranchExplainPrompt(options: {
  baseRef: string;
  headRef: string;
  files: readonly GitRefDiffFile[];
  sources: readonly BranchExplainSource[];
  full: boolean;
}): BranchExplainPromptPlan {
  const { baseRef, headRef, files, sources, full } = options;
  const added = files.reduce((sum, file) => sum + file.addedLines, 0);
  const removed = files.reduce((sum, file) => sum + file.removedLines, 0);
  const manifest = files
    .slice(0, MAX_MANIFEST_FILES)
    .map(
      (file) =>
        `- ${file.path} (${file.status}, +${file.addedLines}/-${file.removedLines})`,
    );
  if (files.length > MAX_MANIFEST_FILES) {
    manifest.push(`- ...and ${files.length - MAX_MANIFEST_FILES} more files`);
  }

  const hunkCountByPath: Record<string, number> = {};
  const explainedPaths: string[] = [];
  const omittedPaths: string[] = [];
  const sections: string[] = [];
  let chars = 0;

  for (const source of sources) {
    const hunks = computeDiffHunks(source.original, source.modified);
    if (hunks.length === 0) continue;
    hunkCountByPath[source.path] = hunks.length;
    const modifiedLines = source.modified.replace(/\r\n/g, "\n").split("\n");
    const blocks: string[] = [];
    let truncated = false;
    for (const [index, hunk] of hunks.entries()) {
      const block = formatBlock(index, hunk, modifiedLines);
      if (chars + block.length > MAX_BLOCK_CHARS) {
        truncated = true;
        break;
      }
      blocks.push(block);
      chars += block.length + 2;
    }
    if (blocks.length === 0) {
      omittedPaths.push(source.path);
      continue;
    }
    explainedPaths.push(source.path);
    sections.push(
      [
        `=== FILE ${source.path} ===`,
        blocks.join("\n\n"),
        truncated
          ? `... ${hunks.length - blocks.length} more blocks omitted from this request`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  const schema = full
    ? '{"overview":"2-4 sentences: what this branch does end to end.","chapters":[{"title":"short theme","files":["path"]}],"files":[{"path":"path","blocks":[{"hunkIndex":0,"title":"short label","explanation":"2-3 sentences: what this block changes in behavior or data flow, and why."}]}]}'
    : '{"files":[{"path":"path","blocks":[{"hunkIndex":0,"title":"short label","explanation":"2-3 sentences: what this block changes in behavior or data flow, and why."}]}]}';
  const task = full
    ? `Explain the branch "${headRef}" compared with "${baseRef}" for a reviewer who is new to this change. Explain each diff block: what it changes and why. Do not grade the code or hunt for bugs. Do not invoke any tools; use only the material below.`
    : `Explain each diff block of the files below, compared with "${baseRef}", for a reviewer who is new to this change. Say what each block does and why. Do not grade the code or hunt for bugs. Do not invoke any tools; use only the material below.`;
  const rules = full
    ? "Rules: put every changed file in exactly one chapter, ordered from foundations (data, contracts, state) to UI to tests. Give one block entry per [BLOCK n] shown, using n as hunkIndex. Do not describe blocks that are not shown."
    : "Rules: give one block entry per [BLOCK n] shown, using n as hunkIndex. Do not describe blocks that are not shown.";

  const prompt = [
    task,
    "Return ONLY valid JSON matching this schema (no markdown outside JSON):",
    schema,
    rules,
    `Changed files (${files.length} total, +${added}/-${removed}):`,
    ...manifest,
    sections.length > 0
      ? "Diff blocks:"
      : "No text diff blocks are available; rely on the file list.",
    "```diff",
    sections.join("\n\n"),
    "```",
  ].join("\n");

  return { prompt, explainedPaths, omittedPaths, hunkCountByPath };
}

export function parseBranchExplainResponse(options: {
  rawText: string;
  files: readonly GitRefDiffFile[];
  plan: BranchExplainPromptPlan;
  full: boolean;
  modelName: string | null;
  createdAt: number;
}): BranchExplainResult {
  const { rawText, files, plan, full, modelName, createdAt } = options;
  const parsed = parseJsonObject(rawText);
  const requested = new Set(plan.explainedPaths);
  const blocksByPath = new Map<string, BranchExplainBlock[]>();

  for (const item of parsed.files as unknown[]) {
    if (!isRecord(item) || typeof item.path !== "string") continue;
    if (!requested.has(item.path) || blocksByPath.has(item.path)) continue;
    const count = plan.hunkCountByPath[item.path] ?? 0;
    const seen = new Set<number>();
    const blocks: BranchExplainBlock[] = [];
    for (const block of Array.isArray(item.blocks) ? item.blocks : []) {
      if (!isRecord(block)) continue;
      const hunkIndex = block.hunkIndex;
      if (
        typeof hunkIndex !== "number" ||
        !Number.isInteger(hunkIndex) ||
        hunkIndex < 0 ||
        hunkIndex >= count ||
        seen.has(hunkIndex)
      ) {
        continue;
      }
      if (typeof block.explanation !== "string" || !block.explanation.trim()) {
        continue;
      }
      seen.add(hunkIndex);
      blocks.push({
        hunkIndex,
        title:
          typeof block.title === "string" && block.title.trim()
            ? block.title.trim()
            : `Block ${hunkIndex + 1}`,
        explanation: block.explanation.trim(),
      });
    }
    blocksByPath.set(item.path, blocks);
  }

  const chapters: BranchExplainChapter[] = [];
  let overview = "";
  if (full) {
    overview =
      typeof parsed.overview === "string" ? parsed.overview.trim() : "";
    const known = new Set(files.map((file) => file.path));
    const assigned = new Set<string>();
    for (const item of Array.isArray(parsed.chapters) ? parsed.chapters : []) {
      if (!isRecord(item) || typeof item.title !== "string") continue;
      if (!Array.isArray(item.files)) continue;
      const paths: string[] = [];
      for (const path of item.files) {
        if (
          typeof path !== "string" ||
          !known.has(path) ||
          assigned.has(path)
        ) {
          continue;
        }
        assigned.add(path);
        paths.push(path);
      }
      if (paths.length > 0) {
        chapters.push({
          title: item.title.trim() || OTHER_CHAPTER_TITLE,
          files: paths,
        });
      }
    }
    const leftovers = files
      .map((file) => file.path)
      .filter((path) => !assigned.has(path));
    if (leftovers.length > 0) {
      chapters.push({ title: OTHER_CHAPTER_TITLE, files: leftovers });
    }
  }

  return {
    overview,
    chapters,
    blocksByPath: Object.fromEntries(blocksByPath),
    explainedPaths: plan.explainedPaths,
    omittedPaths: plan.omittedPaths,
    modelName,
    createdAt,
  };
}

/** Folds a file-scoped explanation into the branch-wide one, keeping its overview and chapters. */
export function mergeBranchExplain(
  previous: BranchExplainResult | null,
  next: BranchExplainResult,
): BranchExplainResult {
  if (!previous) return next;
  const blocksByPath: Record<string, BranchExplainBlock[]> = {
    ...previous.blocksByPath,
  };
  for (const path of next.explainedPaths) {
    blocksByPath[path] = next.blocksByPath[path] ?? [];
  }
  const explained = new Set([
    ...previous.explainedPaths,
    ...next.explainedPaths,
  ]);
  const omitted = new Set([
    ...previous.omittedPaths.filter((path) => !explained.has(path)),
    ...next.omittedPaths,
  ]);
  return {
    ...previous,
    blocksByPath,
    explainedPaths: [...explained],
    omittedPaths: [...omitted],
    modelName: next.modelName,
    createdAt: next.createdAt,
  };
}
