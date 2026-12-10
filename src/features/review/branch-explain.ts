import type { GitRefDiffFile } from "../../services/contracts";
import { cleanJsonCandidate } from "./diff-lens";
import {
  collapseTestBlocks,
  deriveLogicBlocks,
  isTestPath,
  type LogicBlock,
} from "./logic-blocks";

export interface BranchExplainChapter {
  title: string;
  files: string[];
}

/** One walkthrough stop. Its line range comes from the derived block, not from Rook. */
export interface BranchExplainBlock {
  index: number;
  title: string;
  explanation: string;
  beforeAfter: string | null;
  startLine: number;
  endLine: number;
}

export interface BranchExplainResult {
  /** Where the story starts. */
  overview: string;
  /** Where the story ends. Empty when no wrap-up is available. */
  ending: string;
  chapters: BranchExplainChapter[];
  blocksByPath: Record<string, BranchExplainBlock[]>;
  explainedPaths: string[];
  omittedPaths: string[];
  modelName: string | null;
  createdAt: number;
}

/** The story wrap-up for a whole branch: its start, its chapters, and its end. */
export interface BranchExplainStory {
  overview: string;
  ending: string;
  chapters: BranchExplainChapter[];
}

export interface BranchExplainSource {
  path: string;
  original: string;
  modified: string;
}

export interface BlockRange {
  name: string;
  startLine: number;
  endLine: number;
}

/** One request's worth of blocks. `full` batches also ask for the branch overview and chapters. */
export interface BranchExplainPromptPlan {
  prompt: string;
  full: boolean;
  explainedPaths: string[];
  /** Every block of every file in the branch, indexed by block index. */
  blockRanges: Record<string, BlockRange[]>;
}

export interface BranchExplainPlan {
  batches: BranchExplainPromptPlan[];
  /** Files with at least one block that did not fit within the batch limit. */
  omittedPaths: string[];
}

const MAX_MANIFEST_FILES = 120;
/** Rook rejects Ask prompts over 64,000 bytes; stay well under that. */
const MAX_PROMPT_BYTES = 60_000;
const MAX_BATCHES = 10;
/** Keeps each reply short enough that the model finishes its JSON. */
const MAX_BLOCKS_PER_BATCH = 18;
const MAX_CURRENT_LINES = 40;
const CONTEXT_LINES = 3;
const MAX_REMOVED_LINES = 30;
const MAX_LINE_CHARS = 300;
const PROMPT_SLACK_BYTES = 1_024;
/** Caps the stop digest in the wrap-up prompt so it stays under the byte limit. */
const STORY_MAX_STOPS = 120;
const STORY_CLIP_CHARS = 120;
const OTHER_CHAPTER_TITLE = "Other changes";
const UNREADABLE_MESSAGE =
  "Rook returned an unreadable branch explanation. Run it again.";
const BLOCK_SCHEMA =
  '{"block":0,"title":"short plain title for this stop","explanation":"1-2 short sentences in plain English: why this code exists and how it works.","beforeAfter":"one short sentence on what behaves differently from before, or null for new code"}';
const START_FIELD =
  '"overview":"where the story starts: 2-3 plain sentences on the starting point and what this branch sets out to change."';
const END_FIELD =
  '"ending":"where the story ends: 2-3 plain sentences on the final state once every change is in place, and what a reviewer should check."';
const FULL_SCHEMA = `{${START_FIELD},"chapters":[{"title":"short theme","files":["path"]}],${END_FIELD},"files":[{"path":"path","blocks":[${BLOCK_SCHEMA}]}]}`;
const FILE_SCHEMA = `{"files":[{"path":"path","blocks":[${BLOCK_SCHEMA}]}]}`;
const STORY_SCHEMA = `{${START_FIELD},"chapters":[{"title":"short theme","files":["path"]}],${END_FIELD}}`;

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).length;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}

/**
 * Recovers the complete block objects from a reply that was cut off mid-JSON.
 * Block objects are flat, so each complete one can be read on its own.
 */
function salvageBatchReply(rawText: string): Record<string, unknown> | null {
  const token = /"path"\s*:\s*"((?:[^"\\]|\\.)*)"|\{[^{}]*"block"\s*:[^{}]*\}/g;
  const files: { path: string; blocks: unknown[] }[] = [];
  let current: { path: string; blocks: unknown[] } | undefined;
  for (const match of rawText.matchAll(token)) {
    if (match[1] !== undefined) {
      current = { path: decodeJsonString(match[1]), blocks: [] };
      files.push(current);
      continue;
    }
    if (!current) continue;
    try {
      current.blocks.push(JSON.parse(match[0]));
    } catch {
      // A block cut off inside a string is skipped.
    }
  }
  if (files.length === 0) return null;
  const overview = /"overview"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(rawText);
  return {
    overview: overview ? decodeJsonString(overview[1]) : "",
    files,
  };
}

function parseJsonObject(rawText: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(cleanJsonCandidate(rawText));
    if (isRecord(parsed) && Array.isArray(parsed.files)) return parsed;
  } catch {
    // Fall through to salvage: the reply may be cut off.
  }
  const salvaged = salvageBatchReply(rawText);
  if (salvaged) return salvaged;
  throw new Error(UNREADABLE_MESSAGE);
}

function clipLine(text: string): string {
  return text.length > MAX_LINE_CHARS
    ? `${text.slice(0, MAX_LINE_CHARS)} …`
    : text;
}

function formatBlock(
  block: LogicBlock,
  modifiedLines: readonly string[],
): string {
  const lines = [
    `[BLOCK ${block.index}] L${block.startLine}-L${block.endLine} · ${clipLine(block.header)}`,
  ];
  if (modifiedLines.length === 0) {
    lines.push("Current code: none (file removed).");
  } else {
    lines.push("Current code (changed lines with nearby context):");
    const keep = new Set<number>([block.startLine]);
    for (const line of block.changedLines) {
      for (let offset = -CONTEXT_LINES; offset <= CONTEXT_LINES; offset++) {
        keep.add(line + offset);
      }
    }
    let shown = 0;
    let gap = 0;
    let truncated = false;
    for (let line = block.startLine; line <= block.endLine; line++) {
      if (!keep.has(line)) {
        gap++;
        continue;
      }
      if (shown >= MAX_CURRENT_LINES) {
        truncated = true;
        break;
      }
      if (gap > 0) {
        lines.push(`... ${gap} unchanged lines`);
        gap = 0;
      }
      lines.push(`${line}: ${clipLine(modifiedLines[line - 1] ?? "")}`);
      shown++;
    }
    if (truncated) {
      lines.push("... more changed lines omitted");
    } else if (gap > 0) {
      lines.push(`... ${gap} unchanged lines`);
    }
  }
  if (block.removedLines.length === 0) {
    lines.push("Removed from base: nothing (new code).");
  } else {
    lines.push("Removed from base:");
    block.removedLines.slice(0, MAX_REMOVED_LINES).forEach((text) => {
      lines.push(`- ${clipLine(text)}`);
    });
    if (block.removedLines.length > MAX_REMOVED_LINES) {
      lines.push(
        `... ${block.removedLines.length - MAX_REMOVED_LINES} more removed lines`,
      );
    }
  }
  return lines.join("\n");
}

interface PromptContext {
  baseRef: string;
  headRef: string;
  fileCount: number;
  manifest: string[];
  added: number;
  removed: number;
}

const WRITING_RULES =
  "Write for a teammate who has not seen the diff: plain words, no code snippets, and do not restate the diff line by line. Say what the code is for and how it works, not how each line is written. Write the stops as one story in order: each stop picks up from the one before it. Keep each explanation under 50 words.";

function renderPrompt(
  context: PromptContext,
  full: boolean,
  sections: string[],
): string {
  const task = full
    ? `Walk a teammate through the branch "${context.headRef}" compared with "${context.baseRef}". For each block, say what it is for, why it exists, and how it works. ${WRITING_RULES} Do not grade the code or hunt for bugs. Do not invoke any tools; use only the code below.`
    : `Walk a teammate through each block shown below, compared with "${context.baseRef}". For each block, say what it is for, why it exists, and how it works. ${WRITING_RULES} Do not grade the code or hunt for bugs. Do not invoke any tools; use only the code below.`;
  const rules = full
    ? "Rules: put every changed file in exactly one chapter, ordered from foundations (data, contracts, state) to UI to tests. Overview is where the story starts and ending is where it finishes. Give one entry per [BLOCK n] shown, using n as block. Do not describe blocks that are not shown or invent code that is not shown."
    : "Rules: give one entry per [BLOCK n] shown, using n as block. Do not describe blocks that are not shown or invent code that is not shown.";

  return [
    task,
    "Return ONLY valid JSON matching this schema (no markdown outside JSON):",
    full ? FULL_SCHEMA : FILE_SCHEMA,
    rules,
    ...(full
      ? [
          `Changed files (${context.fileCount} total, +${context.added}/-${context.removed}):`,
          ...context.manifest,
        ]
      : [
          `This request covers only the blocks below. The branch has ${context.fileCount} changed files (+${context.added}/-${context.removed}).`,
        ]),
    sections.length > 0
      ? "Logic blocks:"
      : "No walkthrough blocks are available; rely on the file list.",
    "```",
    sections.join("\n\n"),
    "```",
  ].join("\n");
}

interface BlockItem {
  path: string;
  text: string;
  bytes: number;
  headerBytes: number;
}

function manifestLines(files: readonly GitRefDiffFile[]): string[] {
  const lines = files
    .slice(0, MAX_MANIFEST_FILES)
    .map(
      (file) =>
        `- ${file.path} (${file.status}, +${file.addedLines}/-${file.removedLines})`,
    );
  if (files.length > MAX_MANIFEST_FILES) {
    lines.push(`- ...and ${files.length - MAX_MANIFEST_FILES} more files`);
  }
  return lines;
}

/**
 * Splits the branch's logic blocks into requests that each stay under the prompt
 * byte limit. The first request also asks for the branch overview and chapters.
 */
export function planBranchExplain(options: {
  baseRef: string;
  headRef: string;
  files: readonly GitRefDiffFile[];
  sources: readonly BranchExplainSource[];
  full: boolean;
}): BranchExplainPlan {
  const { baseRef, headRef, files, sources, full } = options;
  const manifest = manifestLines(files);
  const context: PromptContext = {
    baseRef,
    headRef,
    fileCount: files.length,
    manifest,
    added: files.reduce((sum, file) => sum + file.addedLines, 0),
    removed: files.reduce((sum, file) => sum + file.removedLines, 0),
  };

  const blockRanges: Record<string, BlockRange[]> = {};
  const items: BlockItem[] = [];
  for (const source of sources) {
    const derived = deriveLogicBlocks(source.original, source.modified);
    const blocks = isTestPath(source.path)
      ? collapseTestBlocks(derived)
      : derived;
    if (blocks.length === 0) continue;
    blockRanges[source.path] = blocks.map((block) => ({
      name: block.name,
      startLine: block.startLine,
      endLine: block.endLine,
    }));
    const modifiedLines = source.modified
      ? source.modified.replace(/\r\n/g, "\n").split("\n")
      : [];
    for (const block of blocks) {
      const text = formatBlock(block, modifiedLines);
      items.push({
        path: source.path,
        text,
        bytes: byteLength(text) + 2,
        headerBytes: byteLength(`=== FILE ${source.path} ===\n`),
      });
    }
  }

  const overhead = (index: number) =>
    byteLength(renderPrompt(context, full && index === 0, [])) +
    PROMPT_SLACK_BYTES;

  const batches: BlockItem[][] = [[]];
  const omitted = new Set<string>();
  let openPaths = new Set<string>();
  let used = overhead(0);
  for (const item of items) {
    let batch = batches[batches.length - 1];
    let cost = item.bytes + (openPaths.has(item.path) ? 0 : item.headerBytes);
    if (
      batch.length > 0 &&
      (used + cost > MAX_PROMPT_BYTES || batch.length >= MAX_BLOCKS_PER_BATCH)
    ) {
      if (batches.length === MAX_BATCHES) {
        omitted.add(item.path);
        continue;
      }
      batches.push([]);
      batch = batches[batches.length - 1];
      openPaths = new Set();
      used = overhead(batches.length - 1);
      cost = item.bytes + item.headerBytes;
    }
    batch.push(item);
    openPaths.add(item.path);
    used += cost;
  }

  return {
    batches: batches.map((batch, index) => {
      const sections: string[] = [];
      let currentPath: string | undefined;
      let lines: string[] = [];
      const flush = () => {
        if (currentPath !== undefined) {
          sections.push([`=== FILE ${currentPath} ===`, ...lines].join("\n"));
        }
      };
      for (const item of batch) {
        if (item.path !== currentPath) {
          flush();
          currentPath = item.path;
          lines = [];
        }
        lines.push(item.text);
      }
      flush();
      const isFull = full && index === 0;
      return {
        prompt: renderPrompt(context, isFull, sections),
        full: isFull,
        explainedPaths: [...new Set(batch.map((item) => item.path))],
        blockRanges,
      };
    }),
    omittedPaths: [...omitted],
  };
}

export function parseBranchExplainResponse(options: {
  rawText: string;
  files: readonly GitRefDiffFile[];
  plan: BranchExplainPromptPlan;
  modelName: string | null;
  createdAt: number;
}): BranchExplainResult {
  const { rawText, files, plan, modelName, createdAt } = options;
  const full = plan.full;
  const parsed = parseJsonObject(rawText);
  const requested = new Set(plan.explainedPaths);
  const blocksByPath = new Map<string, BranchExplainBlock[]>();

  for (const item of parsed.files as unknown[]) {
    if (!isRecord(item) || typeof item.path !== "string") continue;
    if (!requested.has(item.path) || blocksByPath.has(item.path)) continue;
    const ranges = plan.blockRanges[item.path] ?? [];
    const seen = new Set<number>();
    const blocks: BranchExplainBlock[] = [];
    for (const block of Array.isArray(item.blocks) ? item.blocks : []) {
      if (!isRecord(block)) continue;
      const index = block.block;
      if (
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= ranges.length ||
        seen.has(index)
      ) {
        continue;
      }
      const explanation =
        typeof block.explanation === "string" ? block.explanation.trim() : "";
      if (!explanation) continue;
      const range = ranges[index];
      seen.add(index);
      blocks.push({
        index,
        title:
          typeof block.title === "string" && block.title.trim()
            ? block.title.trim()
            : range.name,
        explanation,
        beforeAfter:
          typeof block.beforeAfter === "string" && block.beforeAfter.trim()
            ? block.beforeAfter.trim()
            : null,
        startLine: range.startLine,
        endLine: range.endLine,
      });
    }
    blocksByPath.set(item.path, blocks);
  }

  const chapters = full ? readChapters(parsed.chapters, files) : [];
  const overview = full ? readText(parsed.overview) : "";
  const ending = full ? readText(parsed.ending) : "";

  return {
    overview,
    ending,
    chapters,
    blocksByPath: Object.fromEntries(blocksByPath),
    explainedPaths: plan.explainedPaths,
    omittedPaths: [],
    modelName,
    createdAt,
  };
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Reads chapters, keeping each known file once. Files no chapter claims go to "Other changes". */
function readChapters(
  value: unknown,
  files: readonly GitRefDiffFile[],
): BranchExplainChapter[] {
  const chapters: BranchExplainChapter[] = [];
  const known = new Set(files.map((file) => file.path));
  const assigned = new Set<string>();
  for (const item of Array.isArray(value) ? value : []) {
    if (!isRecord(item) || typeof item.title !== "string") continue;
    if (!Array.isArray(item.files)) continue;
    const paths: string[] = [];
    for (const path of item.files) {
      if (typeof path !== "string" || !known.has(path) || assigned.has(path)) {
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
  return chapters;
}

/**
 * Prompt that asks for the branch's start, chapters, and end once every stop is
 * known. Used when a branch needs several requests, since no single request
 * sees the whole branch.
 */
export function buildStorySynthesisPrompt(options: {
  baseRef: string;
  headRef: string;
  files: readonly GitRefDiffFile[];
  blocksByPath: Record<string, BranchExplainBlock[]>;
}): string {
  const { baseRef, headRef, files, blocksByPath } = options;
  const stopLines: string[] = [];
  let total = 0;
  for (const file of files) {
    const blocks = [...(blocksByPath[file.path] ?? [])].sort(
      (a, b) => a.index - b.index,
    );
    for (const block of blocks) {
      total += 1;
      if (stopLines.length < STORY_MAX_STOPS) {
        const explanation = block.explanation.slice(0, STORY_CLIP_CHARS);
        stopLines.push(`- ${file.path} · ${block.title}: ${explanation}`);
      }
    }
  }
  if (total > stopLines.length) {
    stopLines.push(`- ...and ${total - stopLines.length} more stops`);
  }
  const added = files.reduce((sum, file) => sum + file.addedLines, 0);
  const removed = files.reduce((sum, file) => sum + file.removedLines, 0);

  return [
    `The walkthrough of the branch "${headRef}" compared with "${baseRef}" was explained in several requests. Below are the stops already written, in order, and every changed file. Write the story that ties them together.`,
    "Return ONLY valid JSON matching this schema (no markdown outside JSON):",
    STORY_SCHEMA,
    "Rules: write overview as where the story starts and ending as where it finishes, each as one story that the stops build up to. Put every changed file in exactly one chapter, ordered from foundations (data, contracts, state) to UI to tests. Do not invent files or stops.",
    `Changed files (${files.length} total, +${added}/-${removed}):`,
    ...manifestLines(files),
    "Explained stops:",
    ...stopLines,
  ].join("\n");
}

/** Reads the story wrap-up reply. Throws when neither the start nor the end is usable. */
export function parseStoryResponse(options: {
  rawText: string;
  files: readonly GitRefDiffFile[];
}): BranchExplainStory {
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanJsonCandidate(options.rawText));
  } catch {
    throw new Error(UNREADABLE_MESSAGE);
  }
  if (!isRecord(parsed)) throw new Error(UNREADABLE_MESSAGE);
  const story: BranchExplainStory = {
    overview: readText(parsed.overview),
    ending: readText(parsed.ending),
    chapters: readChapters(parsed.chapters, options.files),
  };
  if (!story.overview && !story.ending) throw new Error(UNREADABLE_MESSAGE);
  return story;
}

/** Adds one batch's blocks to the result so far. Blocks with the same index are replaced. */
export function joinBranchExplain(
  previous: BranchExplainResult | null,
  next: BranchExplainResult,
): BranchExplainResult {
  if (!previous) return next;
  const blocksByPath: Record<string, BranchExplainBlock[]> = {
    ...previous.blocksByPath,
  };
  for (const [path, blocks] of Object.entries(next.blocksByPath)) {
    const byIndex = new Map(
      (previous.blocksByPath[path] ?? []).map((item) => [item.index, item]),
    );
    for (const item of blocks) byIndex.set(item.index, item);
    blocksByPath[path] = [...byIndex.values()].sort(
      (a, b) => a.index - b.index,
    );
  }
  return {
    ...previous,
    overview: previous.overview || next.overview,
    ending: previous.ending || next.ending,
    chapters: previous.chapters.length > 0 ? previous.chapters : next.chapters,
    blocksByPath,
    explainedPaths: [
      ...new Set([...previous.explainedPaths, ...next.explainedPaths]),
    ],
    modelName: next.modelName,
    createdAt: next.createdAt,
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

/** Message that opens a follow-up chat about one walkthrough stop. */
export function buildAskAboutStopPrompt(options: {
  baseRef: string;
  headRef: string;
  path: string;
  startLine: number;
  endLine: number;
  title: string;
  explanation: string;
  beforeAfter: string | null;
}): string {
  const { baseRef, headRef, path, startLine, endLine } = options;
  return [
    `I am reviewing the branch "${headRef}" compared with "${baseRef}" and want to understand this change:`,
    `${path} L${startLine}-L${endLine}: ${options.title}`,
    "",
    `The walkthrough says: ${options.explanation}`,
    options.beforeAfter ? `What changed: ${options.beforeAfter}` : "",
    "",
    "Check that explanation against the code, and tell me what I should double-check before merging. Do not edit any files.",
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}
