import type { GitRefDiffFile } from "../../services/contracts";
import type { CodeReviewChangeset } from "./code-review";
import { cleanJsonCandidate } from "./diff-lens";

export interface BranchExplainChapter {
  title: string;
  files: string[];
}

export interface BranchExplainFile {
  path: string;
  summary: string;
}

export interface BranchExplainResult {
  overview: string;
  chapters: BranchExplainChapter[];
  files: BranchExplainFile[];
  modelName: string | null;
  fileCount: number;
  omittedPaths: string[];
  createdAt: number;
}

const MAX_MANIFEST_FILES = 120;
const OTHER_CHAPTER_TITLE = "Other changes";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function buildBranchExplainPrompt(options: {
  baseRef: string;
  headRef: string;
  files: readonly GitRefDiffFile[];
  changeset: CodeReviewChangeset;
}): string {
  const { baseRef, headRef, files, changeset } = options;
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

  return [
    `Explain the branch "${headRef}" compared with "${baseRef}" for a reviewer who is new to this change. Say what changed and why. Do not grade the code or hunt for bugs. Do not invoke any tools; use only the material below.`,
    "Return ONLY valid JSON matching this schema (no markdown outside JSON):",
    '{"overview":"2-4 sentences: what this branch does end to end.","chapters":[{"title":"short theme","files":["path"]}],"files":[{"path":"path","summary":"1-2 sentences: what changed in this file and why."}]}',
    "Rules: put every changed file in exactly one chapter. Order chapters so a reader can follow the change from foundations (data, contracts, state) to UI to tests. Every path must come from the manifest. Files without a diff below have only stats: summarize them from their path and stats and say so.",
    `Changed files (${files.length} total, +${added}/-${removed}):`,
    ...manifest,
    changeset.text
      ? `Diff hunks (${changeset.fileCount} file${changeset.fileCount === 1 ? "" : "s"} shown${changeset.omittedPaths.length > 0 ? `, ${changeset.omittedPaths.length} omitted` : ""}):`
      : "No text hunks are available; rely on the manifest.",
    "```diff",
    changeset.text,
    "```",
  ].join("\n");
}

export function parseBranchExplainResponse(options: {
  rawText: string;
  files: readonly GitRefDiffFile[];
  modelName: string | null;
  changeset: CodeReviewChangeset;
  createdAt: number;
}): BranchExplainResult {
  const { rawText, files, modelName, changeset, createdAt } = options;
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanJsonCandidate(rawText));
  } catch {
    throw new Error(
      "Rook returned an unreadable branch explanation. Run it again.",
    );
  }
  if (!isRecord(parsed)) {
    throw new Error(
      "Rook returned an unreadable branch explanation. Run it again.",
    );
  }

  const known = new Set(files.map((file) => file.path));
  const summaries = new Map<string, string>();
  for (const item of Array.isArray(parsed.files) ? parsed.files : []) {
    if (!isRecord(item) || typeof item.path !== "string") continue;
    if (typeof item.summary !== "string" || !known.has(item.path)) continue;
    if (!summaries.has(item.path))
      summaries.set(item.path, item.summary.trim());
  }

  const assigned = new Set<string>();
  const chapters: BranchExplainChapter[] = [];
  for (const item of Array.isArray(parsed.chapters) ? parsed.chapters : []) {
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

  return {
    overview: typeof parsed.overview === "string" ? parsed.overview.trim() : "",
    chapters,
    files: files.map((file) => ({
      path: file.path,
      summary: summaries.get(file.path) ?? "No summary returned for this file.",
    })),
    modelName,
    fileCount: changeset.fileCount,
    omittedPaths: changeset.omittedPaths,
    createdAt,
  };
}
