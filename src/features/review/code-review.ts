import type { DiffHunk } from "./diff-hunks";
import { cleanJsonCandidate } from "./diff-lens";

export type CodeReviewVerdict =
  | "good_to_go"
  | "ship_with_caution"
  | "fix_before_merge";

export interface CodeReviewDefect {
  severity: "must_fix" | "risk";
  filePath: string;
  line: number | null;
  title: string;
  detail: string;
  fix: string;
}

export interface CodeReviewParts {
  verdict: CodeReviewVerdict;
  summary: string;
  reasoning: string[];
  verified: string[];
  gaps: string[];
  defects: CodeReviewDefect[];
}

export interface CodeReviewResult extends CodeReviewParts {
  modelName: string | null;
  fileCount: number;
  omittedPaths: string[];
  createdAt: number;
}

export interface CodeReviewChangeset {
  text: string;
  fileCount: number;
  omittedPaths: string[];
}

const MAX_CHANGESET_CHARS = 48_000;
const MAX_HUNK_REMOVED = 40;
const MAX_HUNK_ADDED = 120;
const MAX_LIST_ITEMS = 12;
const VERDICTS: CodeReviewVerdict[] = [
  "good_to_go",
  "ship_with_caution",
  "fix_before_merge",
];

function packChangeset(
  files: Array<{ path: string; body: string }>,
): CodeReviewChangeset {
  const sections: string[] = [];
  const omittedPaths: string[] = [];
  let chars = 0;
  for (const file of files) {
    const block = `=== FILE ${file.path} ===\n${file.body}`;
    if (chars + block.length > MAX_CHANGESET_CHARS) {
      omittedPaths.push(file.path);
      continue;
    }
    sections.push(block);
    chars += block.length + 2;
  }
  return {
    text: sections.join("\n\n"),
    fileCount: sections.length,
    omittedPaths,
  };
}

export function changesetFromHunks(
  files: Array<{ path: string; hunks: DiffHunk[] }>,
): CodeReviewChangeset {
  return packChangeset(
    files
      .filter((file) => file.hunks.length > 0)
      .map((file) => ({
        path: file.path,
        body: file.hunks
          .map((hunk) => {
            const start = Math.max(1, hunk.newStart);
            return [
              hunk.header,
              ...hunk.removedLines
                .slice(0, MAX_HUNK_REMOVED)
                .map((line) => `- ${line}`),
              ...hunk.addedLines
                .slice(0, MAX_HUNK_ADDED)
                .map((line, index) => `+ ${start + index}: ${line}`),
            ].join("\n");
          })
          .join("\n\n"),
      })),
  );
}

export function changesetFromGitDiff(diff: string): CodeReviewChangeset {
  return packChangeset(
    diff
      .split(/^(?=diff --git )/m)
      .filter((section) => section.trim())
      .map((section) => ({
        path: /^diff --git a\/(.+?) b\//m.exec(section)?.[1] ?? "unknown",
        body: section.trimEnd(),
      })),
  );
}

export function buildCodeReviewPrompt(
  label: string,
  changeset: CodeReviewChangeset,
): string {
  return [
    `Decide whether the change set "${label}" is good to go to ship in this repository.`,
    "Investigate before you judge. List the repo layout (ls, find, rook_map), read the agent or architecture docs if present (AGENTS.md, CLAUDE.md, README.md), read each changed file in full where context matters, and follow changed exported symbols, IPC and contract shapes, and callers to where they are used. Use read-only tools only. Do not edit files or run commands.",
    "Report a defect only when you verified it in the code, and cite the file and line. Do not report style, formatting, naming taste, or anything a linter or type checker would catch. Do not invent problems: a solid change gets good_to_go with an empty defects list.",
    "Severity: must_fix = a bug, regression, broken contract between files, data loss, security or trust-boundary issue, or a required companion change that is missing. risk = a real edge case or missing test that is not blocking.",
    "Verdict: good_to_go = no must_fix defects. ship_with_caution = only risks, or an unverified area that matters. fix_before_merge = at least one must_fix.",
    "Return ONLY valid JSON, with no markdown outside it:",
    '{"verdict":"good_to_go|ship_with_caution|fix_before_merge","summary":"1-2 sentences","reasoning":["why this verdict, grounded in what you read"],"verified":["what you checked in the codebase"],"gaps":["what you could not verify"],"defects":[{"severity":"must_fix|risk","file":"path","line":1,"title":"short label","detail":"what is wrong and the evidence you read","fix":"concrete fix"}]}',
    `Limit defects to the ${MAX_LIST_ITEMS} most important.`,
    changeset.omittedPaths.length > 0
      ? `Not included in the diff below. Read these yourself if they matter: ${changeset.omittedPaths.slice(0, 40).join(", ")}`
      : "",
    `Diff (${changeset.fileCount} files):`,
    "```diff",
    changeset.text,
    "```",
  ]
    .filter(Boolean)
    .join("\n");
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(cleanText).filter(Boolean).slice(0, MAX_LIST_ITEMS)
    : [];
}

function parseDefect(item: unknown): CodeReviewDefect[] {
  if (typeof item !== "object" || item === null) return [];
  const record = item as Record<string, unknown>;
  const filePath = cleanText(record.file);
  const title = cleanText(record.title);
  if (!filePath || !title) return [];
  return [
    {
      severity: record.severity === "must_fix" ? "must_fix" : "risk",
      filePath,
      line:
        typeof record.line === "number" &&
        Number.isInteger(record.line) &&
        record.line >= 1
          ? record.line
          : null,
      title,
      detail: cleanText(record.detail),
      fix: cleanText(record.fix),
    },
  ];
}

export function parseCodeReviewResponse(rawText: string): CodeReviewParts {
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanJsonCandidate(rawText));
  } catch {
    parsed = undefined;
  }
  const record = (
    typeof parsed === "object" && parsed !== null ? parsed : {}
  ) as Record<string, unknown>;
  const reported = VERDICTS.find((verdict) => verdict === record.verdict);
  if (!reported) {
    throw new Error("Rook did not return a verdict. Run the review again.");
  }

  const defects = (Array.isArray(record.defects) ? record.defects : [])
    .flatMap(parseDefect)
    .slice(0, MAX_LIST_ITEMS);
  // The verdict must follow the verified defects, not the model's label alone.
  const verdict: CodeReviewVerdict = defects.some(
    (defect) => defect.severity === "must_fix",
  )
    ? "fix_before_merge"
    : reported === "good_to_go" && defects.length === 0
      ? "good_to_go"
      : "ship_with_caution";

  return {
    verdict,
    summary: cleanText(record.summary),
    reasoning: cleanList(record.reasoning),
    verified: cleanList(record.verified),
    gaps: cleanList(record.gaps),
    defects,
  };
}
