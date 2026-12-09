import type { GitRefDiffFile } from "../../services/contracts";
import { cleanJsonCandidate } from "./diff-lens";
import { deriveLogicBlocks, type LogicBlock } from "./logic-blocks";

export const LOGIC_KINDS = [
  "setup",
  "function",
  "component",
  "hook",
  "state",
  "types",
  "logic",
  "io",
  "ui",
  "tests",
  "config",
  "other",
] as const;

export type LogicKind = (typeof LOGIC_KINDS)[number];

export interface BranchExplainChapter {
  title: string;
  files: string[];
}

export interface BranchExplainBlock {
  index: number;
  kind: LogicKind;
  name: string;
  why: string;
  how: string;
  beforeAfter: string | null;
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
  blockCountByPath: Record<string, number>;
}

const MAX_MANIFEST_FILES = 120;
const MAX_BLOCK_CHARS = 48_000;
const MAX_CURRENT_LINES = 80;
const MAX_REMOVED_LINES = 30;
const OTHER_CHAPTER_TITLE = "Other changes";
const UNREADABLE_MESSAGE =
  "Rook returned an unreadable branch explanation. Run it again.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeKind(value: unknown): LogicKind {
  return typeof value === "string" &&
    (LOGIC_KINDS as readonly string[]).includes(value.trim().toLowerCase())
    ? (value.trim().toLowerCase() as LogicKind)
    : "logic";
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
  block: LogicBlock,
  modifiedLines: readonly string[],
): string {
  const lines = [
    `[BLOCK ${block.index}] L${block.startLine}-L${block.endLine} · ${block.header}`,
    "Current code:",
  ];
  const current = modifiedLines.slice(block.startLine - 1, block.endLine);
  current.slice(0, MAX_CURRENT_LINES).forEach((text, offset) => {
    lines.push(`${block.startLine + offset}: ${text}`);
  });
  if (current.length > MAX_CURRENT_LINES) {
    lines.push(`... ${current.length - MAX_CURRENT_LINES} more lines`);
  }
  if (block.removedLines.length === 0) {
    lines.push("Removed from base: nothing (new code).");
  } else {
    lines.push("Removed from base:");
    block.removedLines.slice(0, MAX_REMOVED_LINES).forEach((text) => {
      lines.push(`- ${text}`);
    });
    if (block.removedLines.length > MAX_REMOVED_LINES) {
      lines.push(
        `... ${block.removedLines.length - MAX_REMOVED_LINES} more removed lines`,
      );
    }
  }
  return lines.join("\n");
}

/**
 * Numbers each logic block so Rook can explain it by index, with the code the
 * block contains and the lines it replaced. Blocks are packed in file order
 * until the budget is spent; a file keeps the blocks that fit.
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

  const blockCountByPath: Record<string, number> = {};
  const explainedPaths: string[] = [];
  const omittedPaths: string[] = [];
  const sections: string[] = [];
  let chars = 0;

  for (const source of sources) {
    const blocks = deriveLogicBlocks(source.original, source.modified);
    if (blocks.length === 0) continue;
    blockCountByPath[source.path] = blocks.length;
    const modifiedLines = source.modified.replace(/\r\n/g, "\n").split("\n");
    const included: string[] = [];
    let truncated = false;
    for (const block of blocks) {
      const text = formatBlock(block, modifiedLines);
      if (chars + text.length > MAX_BLOCK_CHARS) {
        truncated = true;
        break;
      }
      included.push(text);
      chars += text.length + 2;
    }
    if (included.length === 0) {
      omittedPaths.push(source.path);
      continue;
    }
    explainedPaths.push(source.path);
    sections.push(
      [
        `=== FILE ${source.path} ===`,
        included.join("\n\n"),
        truncated
          ? `... ${blocks.length - included.length} more blocks omitted from this request`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  const schema = full
    ? '{"overview":"2-4 sentences: what this branch does end to end.","chapters":[{"title":"short theme","files":["path"]}],"files":[{"path":"path","blocks":[{"block":0,"kind":"function|component|hook|state|types|logic|io|ui|tests|config|setup|other","name":"function, component or section name","why":"1-2 sentences: why this was added or changed, and the problem it solves.","how":"2-3 sentences: how the logic works, step by step, in plain English.","beforeAfter":"1 sentence on how behavior differs from the base branch, or null for new code."}]}]}'
    : '{"files":[{"path":"path","blocks":[{"block":0,"kind":"function|component|hook|state|types|logic|io|ui|tests|config|setup|other","name":"function, component or section name","why":"1-2 sentences: why this was added or changed, and the problem it solves.","how":"2-3 sentences: how the logic works, step by step, in plain English.","beforeAfter":"1 sentence on how behavior differs from the base branch, or null for new code."}]}]}';
  const task = full
    ? `Explain the branch "${headRef}" compared with "${baseRef}" for a teammate who is new to this change. For each logic block, say what it is, why it exists, and how it works. Explain purpose and flow, not syntax. Do not grade the code or hunt for bugs. Do not invoke any tools; use only the code below.`
    : `Explain each logic block of the files below, compared with "${baseRef}", for a teammate who is new to this change. For each block, say what it is, why it exists, and how it works. Explain purpose and flow, not syntax. Do not grade the code or hunt for bugs. Do not invoke any tools; use only the code below.`;
  const rules = full
    ? "Rules: put every changed file in exactly one chapter, ordered from foundations (data, contracts, state) to UI to tests. Give one entry per [BLOCK n] shown, using n as block. Do not describe blocks that are not shown or invent code that is not shown."
    : "Rules: give one entry per [BLOCK n] shown, using n as block. Do not describe blocks that are not shown or invent code that is not shown.";

  const prompt = [
    task,
    "Return ONLY valid JSON matching this schema (no markdown outside JSON):",
    schema,
    rules,
    `Changed files (${files.length} total, +${added}/-${removed}):`,
    ...manifest,
    sections.length > 0
      ? "Logic blocks:"
      : "No text blocks are available; rely on the file list.",
    "```",
    sections.join("\n\n"),
    "```",
  ].join("\n");

  return { prompt, explainedPaths, omittedPaths, blockCountByPath };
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
    const count = plan.blockCountByPath[item.path] ?? 0;
    const seen = new Set<number>();
    const blocks: BranchExplainBlock[] = [];
    for (const block of Array.isArray(item.blocks) ? item.blocks : []) {
      if (!isRecord(block)) continue;
      const index = block.block;
      if (
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= count ||
        seen.has(index)
      ) {
        continue;
      }
      const why = typeof block.why === "string" ? block.why.trim() : "";
      const how = typeof block.how === "string" ? block.how.trim() : "";
      if (!why && !how) continue;
      seen.add(index);
      blocks.push({
        index,
        kind: normalizeKind(block.kind),
        name: typeof block.name === "string" ? block.name.trim() : "",
        why,
        how,
        beforeAfter:
          typeof block.beforeAfter === "string" && block.beforeAfter.trim()
            ? block.beforeAfter.trim()
            : null,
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
