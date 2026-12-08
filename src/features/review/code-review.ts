import type {
  ExecutionRecord,
  GitDiffPair,
  RookTaskReceiptSummary,
  WorkspaceImpactReport,
  WorktreeExperimentSnapshot,
} from "../../services/contracts";
import { computeDiffHunks, type DiffHunk } from "./diff-hunks";
import { cleanJsonCandidate } from "./diff-lens";

export type CodeReviewVerdict =
  | "good_to_go"
  | "ship_with_caution"
  | "fix_before_merge";

export type CodeReviewDefectSeverity = "must_fix" | "risk" | "suggestion";

export type CodeReviewDefectCategory =
  | "correctness"
  | "architecture"
  | "structure"
  | "testing"
  | "security"
  | "performance";

export interface CodeReviewTestAssessment {
  status: "adequate" | "missing_tests" | "over_tested" | "not_needed";
  summary: string;
  recommendedCases: string[];
}

export interface CodeReviewDefect {
  severity: CodeReviewDefectSeverity;
  category?: CodeReviewDefectCategory;
  filePath: string;
  line: number | null;
  endLine?: number | null;
  title: string;
  detail: string;
  currentCode?: string;
  suggestedCode?: string;
  fix: string;
}

export interface CodeReviewParts {
  verdict: CodeReviewVerdict;
  summary: string;
  architectureNotes?: string[];
  testAssessment?: CodeReviewTestAssessment | null;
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
  checksSummary?: string;
  impactSummary?: string;
  resolvedLabel?: string;
  sourceDigest?: string;
}

const MAX_CHECK_EVIDENCE = 8;
const MAX_FAILED_OUTPUT_LINES = 20;
const MAX_FAILED_OUTPUT_CHARS = 1800;

/** Format latest unique ExecutionRecord check outcomes as bounded prompt evidence. */
export function formatExecutionChecksSummary(
  executions: readonly ExecutionRecord[],
  currentDigest?: string,
): string | undefined {
  if (executions.length === 0) return undefined;
  const sorted = [...executions].sort(
    (a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0),
  );
  const seenCommands = new Set<string>();
  const lines: string[] = [];
  if (currentDigest) {
    lines.push(`Current workspace digest: ${currentDigest.slice(0, 8)}`);
  }
  for (const record of sorted) {
    if (record.status === "running") continue;
    const command = [record.program, ...record.args].join(" ").trim();
    if (!command || seenCommands.has(command)) continue;
    seenCommands.add(command);
    const exit = record.exitCode !== null ? ` exit=${record.exitCode}` : "";
    const digest = record.sourceDigest
      ? ` digest=${record.sourceDigest.slice(0, 8)}`
      : "";
    const freshness =
      currentDigest && record.sourceDigest
        ? record.sourceDigest === currentDigest
          ? " [FRESH]"
          : " [STALE]"
        : "";
    lines.push(`- ${command}: ${record.status}${exit}${digest}${freshness}`);
    if (
      (record.status === "failed" ||
        record.status === "timed_out" ||
        record.status === "start_failed") &&
      record.output.trim()
    ) {
      const tail = record.output
        .trim()
        .split(/\r?\n/)
        .slice(-MAX_FAILED_OUTPUT_LINES)
        .join("\n")
        .slice(-MAX_FAILED_OUTPUT_CHARS);
      lines.push(`  output tail:\n  ${tail.replaceAll("\n", "\n  ")}`);
    }
    if (lines.length >= MAX_CHECK_EVIDENCE * 2 + (currentDigest ? 1 : 0)) break;
  }
  const hasRecords = lines.length > (currentDigest ? 1 : 0);
  return hasRecords ? lines.join("\n") : undefined;
}

export type GuardrailTarget = "recipe" | "permission" | "skill" | "playbook";

export const GUARDRAIL_TARGETS: ReadonlyArray<{
  id: GuardrailTarget;
  label: string;
}> = [
  { id: "recipe", label: "+ Recipe check" },
  { id: "permission", label: "+ Permission rule" },
  { id: "skill", label: "+ Rook skill" },
  { id: "playbook", label: "+ Playbook" },
];

const GUARDRAIL_INSTRUCTIONS: Record<GuardrailTarget, string> = {
  recipe:
    "Add or tighten a focused deterministic verification command in `.laplace/recipes.toml` (and a matching test or check if needed) so this failure class is caught automatically.",
  permission:
    "Add an explicit allow/ask/deny rule in `.rook/permissions.json` to prevent the unsafe or unintended operation pattern cleanly.",
  skill:
    "Create or update a concise instruction-only skill under `.rook/skills/` (with a `SKILL.md`) documenting how to avoid and verify this failure class.",
  playbook:
    "Create or update an engineering playbook under `.rook/playbooks/` (`.md` with `description` + ordered `steps:` frontmatter) enforcing the step that catches this failure class.",
};

export function buildFixDefectsPrompt(
  scopeLabel: string,
  defects: readonly CodeReviewDefect[],
): string {
  const formatted = defects
    .map((defect, index) => {
      const loc = defect.line
        ? `${defect.filePath}:${defect.line}${defect.endLine && defect.endLine > defect.line ? `-${defect.endLine}` : ""}`
        : defect.filePath;
      const sevLabel =
        defect.severity === "must_fix"
          ? "MUST FIX"
          : defect.severity === "risk"
            ? "RISK"
            : "SUGGESTION";
      const lines = [`${index + 1}. [${sevLabel}] ${defect.title} (${loc})`];
      if (defect.detail) lines.push(`   Problem: ${defect.detail}`);
      if (defect.suggestedCode) {
        lines.push(`   Suggested code:\n${defect.suggestedCode}`);
      }
      if (defect.fix) lines.push(`   Suggested fix: ${defect.fix}`);
      return lines.join("\n");
    })
    .join("\n\n");
  return [
    `Fix the following review finding${defects.length === 1 ? "" : "s"} identified in "${scopeLabel}":`,
    "",
    formatted,
    "",
    "Inspect each cited file and its callers, apply the minimal correct fix, and run focused verification checks before finishing.",
  ].join("\n");
}

export function buildGuardrailPrompt(
  defect: CodeReviewDefect,
  target: GuardrailTarget,
): string {
  const loc = defect.line
    ? `${defect.filePath}:${defect.line}`
    : defect.filePath;
  return [
    `Promote this review finding into a permanent repository guardrail (${target}):`,
    `Finding: ${defect.title} (${loc})`,
    defect.detail ? `Context: ${defect.detail}` : "",
    defect.fix ? `Expected invariant: ${defect.fix}` : "",
    "",
    GUARDRAIL_INSTRUCTIONS[target],
    "Inspect existing configuration first, keep the change minimal, and verify the resulting file.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildReceiptGuardrailPrompt(
  receipt: RookTaskReceiptSummary,
  target: GuardrailTarget,
): string {
  const checks = receipt.checks
    .map((check) => `- ${check.status}: ${check.label}`)
    .join("\n");
  const files = [...receipt.editedFiles, ...receipt.unattributedFiles]
    .slice(0, 8)
    .join(", ");
  return [
    `Promote this Build-mode verification failure into a permanent repository guardrail (${target}):`,
    `Verification status: ${receipt.verificationStatus}${files ? ` · files: ${files}` : ""}`,
    receipt.incompleteNotice ? `Notice: ${receipt.incompleteNotice}` : "",
    checks ? `Checks:\n${checks}` : "",
    "",
    GUARDRAIL_INSTRUCTIONS[target],
    "Inspect existing configuration first, keep the change minimal, and verify the resulting file.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function formatReceiptChecksSummary(
  receipt?: RookTaskReceiptSummary | null,
): string | undefined {
  if (!receipt) return undefined;
  const lines: string[] = [
    `- build_receipt: outcome=${receipt.outcome} status=${receipt.verificationStatus}${receipt.reproducedFailure ? " reproduced_failure_before_edit=yes" : ""}`,
  ];
  for (const check of receipt.checks.slice(0, MAX_CHECK_EVIDENCE)) {
    lines.push(`- receipt_check ${check.label}: ${check.status}`);
  }
  if (receipt.incompleteNotice) {
    lines.push(`- incomplete_notice: ${receipt.incompleteNotice}`);
  }
  return lines.join("\n");
}

export function shouldTriggerAutoFix(
  result: CodeReviewResult | null | undefined,
  attempt: number,
  enabled: boolean,
): boolean {
  if (!enabled || attempt !== 0 || !result) return false;
  if (result.verdict !== "fix_before_merge") return false;
  return result.defects.some((defect) => defect.severity === "must_fix");
}

const MAX_CHANGESET_CHARS = 48_000;
const MAX_HUNK_REMOVED = 40;
const MAX_HUNK_ADDED = 120;
const HUNK_CONTEXT_LINES = 3;
const COLLECT_CONCURRENCY = 8;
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
  // If every individual file diff exceeded the budget, send a truncated head
  // slice of the first file rather than failing with "No text changes".
  if (sections.length === 0 && files.length > 0) {
    const first = files[0];
    const header = `=== FILE ${first.path} ===\n`;
    const marker = `\n... [diff truncated at ${MAX_CHANGESET_CHARS} chars; read ${first.path} for full file]`;
    const budget = Math.max(
      0,
      MAX_CHANGESET_CHARS - header.length - marker.length,
    );
    sections.push(`${header}${first.body.slice(0, budget)}${marker}`);
    omittedPaths.shift();
  }
  return {
    text: sections.join("\n\n"),
    fileCount: sections.length,
    omittedPaths,
  };
}

function splitModifiedLines(text: string | undefined): string[] | undefined {
  if (!text) return undefined;
  const normalized = text.replace(/\r\n/g, "\n");
  const trimmed = normalized.endsWith("\n")
    ? normalized.slice(0, -1)
    : normalized;
  return trimmed.split("\n");
}

function formatHunkLines(
  filePath: string,
  hunk: DiffHunk,
  modifiedLines?: readonly string[],
): string {
  const lines: string[] = [hunk.header];
  const newStart = Math.max(1, hunk.newStart);
  if (modifiedLines && hunk.newStart > 1) {
    const ctxStart = Math.max(1, newStart - HUNK_CONTEXT_LINES);
    for (let lineNo = ctxStart; lineNo < newStart; lineNo++) {
      const text = modifiedLines[lineNo - 1];
      if (text !== undefined) {
        lines.push(`  ${lineNo}: ${text}`);
      }
    }
  }

  for (const line of hunk.removedLines.slice(0, MAX_HUNK_REMOVED)) {
    lines.push(`- ${line}`);
  }
  if (hunk.removedLines.length > MAX_HUNK_REMOVED) {
    lines.push(
      `... (-${hunk.removedLines.length - MAX_HUNK_REMOVED} more removed lines omitted; read ${filePath} for full context)`,
    );
  }

  for (const [index, line] of hunk.addedLines
    .slice(0, MAX_HUNK_ADDED)
    .entries()) {
    lines.push(`+ ${newStart + index}: ${line}`);
  }
  if (hunk.addedLines.length > MAX_HUNK_ADDED) {
    lines.push(
      `... (+${hunk.addedLines.length - MAX_HUNK_ADDED} more added lines omitted; read ${filePath} for full context)`,
    );
  }

  if (modifiedLines) {
    const afterStart =
      hunk.newCount === 0 ? hunk.newStart + 1 : newStart + hunk.newCount;
    const afterEnd = Math.min(
      modifiedLines.length,
      afterStart + HUNK_CONTEXT_LINES - 1,
    );
    for (let lineNo = afterStart; lineNo <= afterEnd; lineNo++) {
      const text = modifiedLines[lineNo - 1];
      if (text !== undefined) {
        lines.push(`  ${lineNo}: ${text}`);
      }
    }
  }

  return lines.join("\n");
}

export function changesetFromHunks(
  files: Array<{ path: string; hunks: DiffHunk[]; modifiedText?: string }>,
): CodeReviewChangeset {
  return packChangeset(
    files
      .filter((file) => file.hunks.length > 0)
      .map((file) => {
        const modifiedLines = splitModifiedLines(file.modifiedText);
        return {
          path: file.path,
          body: file.hunks
            .map((hunk) => formatHunkLines(file.path, hunk, modifiedLines))
            .join("\n\n"),
        };
      }),
  );
}

/** Collect hunk diffs for candidate paths in bounded parallel batches, capping extra IPC once budget is saturated. */
export async function collectHunkChangeset(
  paths: readonly string[],
  loadPair: (filePath: string) => Promise<GitDiffPair>,
  sourceDigest?: string,
): Promise<CodeReviewChangeset> {
  const packed: Array<{
    path: string;
    hunks: DiffHunk[];
    modifiedText?: string;
  }> = [];
  const extraOmitted: string[] = [];
  let approxChars = 0;

  for (let i = 0; i < paths.length; i += COLLECT_CONCURRENCY) {
    if (approxChars > MAX_CHANGESET_CHARS * 1.5 && packed.length > 0) {
      extraOmitted.push(...paths.slice(i));
      break;
    }
    const batch = paths.slice(i, i + COLLECT_CONCURRENCY);
    const settled = await Promise.all(
      batch.map(async (filePath) => {
        try {
          const pair = await loadPair(filePath);
          if (pair.kind !== "text") return null;
          const hunks = computeDiffHunks(
            pair.original ?? "",
            pair.modified ?? "",
          );
          if (hunks.length === 0) return null;
          return {
            path: filePath,
            hunks,
            modifiedText: pair.modified ?? undefined,
          };
        } catch {
          return null;
        }
      }),
    );
    for (const item of settled) {
      if (!item) continue;
      packed.push(item);
      approxChars +=
        item.path.length +
        item.hunks.reduce((sum, h) => sum + h.snippet.length + 32, 0);
    }
  }

  const changeset = changesetFromHunks(packed);
  if (extraOmitted.length > 0) {
    changeset.omittedPaths.push(...extraOmitted);
  }
  if (sourceDigest) {
    changeset.sourceDigest = sourceDigest;
  }
  return changeset;
}

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1)
    : trimmed;
}

function extractGitDiffPath(section: string): string {
  const plusLine = /^\+\+\+ (?:"?b\/(.+?)"?|\/dev\/null)$/m.exec(section);
  if (plusLine?.[1]) return unquoteGitPath(plusLine[1]);
  const minusLine = /^--- "?a\/(.+?)"?$/m.exec(section);
  if (minusLine?.[1]) return unquoteGitPath(minusLine[1]);
  const headerLine = section.split(/\r?\n/, 1)[0] ?? "";
  const bSegment = /\s"?b\/(.+?)"?$/.exec(headerLine);
  if (bSegment?.[1]) return unquoteGitPath(bSegment[1]);
  return "unknown";
}

export function changesetFromGitDiff(diff: string): CodeReviewChangeset {
  return packChangeset(
    diff
      .split(/^(?=diff --git )/m)
      .filter((section) => section.trim())
      .map((section) => ({
        path: extractGitDiffPath(section),
        body: section.trimEnd(),
      })),
  );
}

export function changesetFromWorktreeSnapshot(
  snapshot: WorktreeExperimentSnapshot,
): CodeReviewChangeset {
  return packChangeset(
    snapshot.files
      .filter((file) => file.diff.trim().length > 0)
      .map((file) => ({
        path: file.path,
        body: file.diff.trimEnd(),
      })),
  );
}

const MAX_IMPACT_SUMMARY_CHARS = 4_000;

/** Format pre-computed WorkspaceImpactReport callers, tests, and warnings so Rook skips redundant discovery turns. */
export function formatImpactSummary(
  impact: WorkspaceImpactReport | undefined,
): string | undefined {
  if (!impact) return undefined;
  const lines: string[] = [];
  for (const w of impact.warnings.slice(0, 6)) {
    lines.push(
      `- warning [${w.severity}]: ${w.message}${w.paths.length ? ` (${w.paths.slice(0, 4).join(", ")})` : ""}`,
    );
  }
  for (const f of impact.files.slice(0, 16)) {
    const callers = f.directCallers
      .slice(0, 4)
      .map((c) => `${c.filePath}${c.line ? `:${c.line}` : ""}`)
      .join(", ");
    const tests = f.relatedTests
      .slice(0, 3)
      .map((t) => t.filePath)
      .join(", ");
    const parts = [`role=${f.role}`];
    if (callers) parts.push(`callers=[${callers}]`);
    if (tests) parts.push(`tests=[${tests}]`);
    if (f.staleNote) parts.push(`stale_note="${f.staleNote.summary}"`);
    lines.push(`- ${f.path}: ${parts.join(" · ")}`);
  }
  if (lines.length === 0) return undefined;
  return lines.join("\n").slice(0, MAX_IMPACT_SUMMARY_CHARS);
}

export function buildCodeReviewPrompt(
  label: string,
  changeset: CodeReviewChangeset,
): string {
  return [
    `Review the change set "${label}" like a staff/senior software engineer (GitHub Copilot Review style) and decide whether it is ready to merge.`,
    "Review rubric — check all 5 dimensions:",
    "1. Correctness & Edge Cases: bugs, regressions, race conditions, null/empty/error states, broken IPC/wire contracts or missing companion updates.",
    "2. Architecture & Ownership: wrong abstraction boundaries, business logic leaking into UI/components, duplicated helpers, or tight coupling.",
    "3. Code Structure & Cleanliness: overly complex control flow, brittle assumptions, dead/redundant paths, unclear state transitions.",
    '4. Test Necessity & Simplification: judge whether automated tests are actually needed (trivial/wiring-only edits need none). If tests were added or changed, check whether they can be simplified, are over-mocked/testing implementation details, or contain redundant/unnecessary tests that should be stripped—emit `category: "testing"` findings with `currentCode` and simplified `suggestedCode` (or removal). Otherwise, note only genuinely missing behavioral/edge-case tests.',
    "5. Security & Performance: trust boundaries, injection/path traversal, unbounded loops/IPC/renders.",
    "Speed & tool discipline: start from the attached diff and pre-computed impact map below. Only call read-only tools (`read`, `rook_search`, `rook_inspect`) when needed to verify a suspected bug or caller not shown in the diff; batch independent reads in parallel and avoid redundant repo-wide scans. Do not edit files or run commands.",
    "Copilot-style concrete suggestions: for every code-level finding, include `currentCode` (exact snippet from the diff/file) and `suggestedCode` (drop-in replacement snippet) whenever a localized code fix applies. Omit trivial formatting/prettier nitpicks.",
    "Severity: must_fix = proven bug, regression, broken contract, data loss, or security issue. risk = verified non-blocking edge case, structural/architectural flaw likely to cause bugs, or missing required tests. suggestion = meaningful clean-code, simplification, or test-trimming improvement.",
    "Verdict: good_to_go = no must_fix and no risk findings. ship_with_caution = no must_fix, but risks or missing verification exist. fix_before_merge = at least one must_fix.",
    "Return ONLY valid JSON, with no markdown outside it:",
    '{"verdict":"good_to_go|ship_with_caution|fix_before_merge","summary":"2-3 sentence senior review overview","architectureNotes":["concise architectural/structure observation"],"testAssessment":{"status":"adequate|missing_tests|over_tested|not_needed","summary":"whether tests are necessary, bloated/simplifiable, or missing","recommendedCases":["specific missing test case or test to simplify/remove"]},"reasoning":["why this verdict, grounded in code evidence"],"verified":["what you checked in the diff/codebase"],"gaps":["what you could not verify"],"defects":[{"severity":"must_fix|risk|suggestion","category":"correctness|architecture|structure|testing|security|performance","file":"path","line":1,"endLine":1,"title":"short label","detail":"why this is wrong or risky and what breaks (with file:line evidence)","currentCode":"offending code snippet","suggestedCode":"replacement code snippet","fix":"concrete remediation guidance"}]}',
    `Limit findings to the ${MAX_LIST_ITEMS} most important.`,
    changeset.impactSummary
      ? `=== PRE-COMPUTED IMPACT & CALLER MAP ===\n${changeset.impactSummary}`
      : "",
    changeset.checksSummary
      ? `=== DETERMINISTIC VERIFICATION EVIDENCE ===\nUse these check records when filling "verified", "gaps", and "testAssessment":\n${changeset.checksSummary}`
      : "No deterministic verification checks are recorded for this change yet; note missing verification in gaps and testAssessment if relevant.",
    changeset.omittedPaths.length > 0
      ? `Not included in the diff below (${changeset.omittedPaths.length} file${changeset.omittedPaths.length === 1 ? "" : "s"}). Read these yourself if they matter: ${changeset.omittedPaths.slice(0, 40).join(", ")}`
      : "",
    `Diff (${changeset.fileCount} file${changeset.fileCount === 1 ? "" : "s"} shown${changeset.omittedPaths.length > 0 ? `, ${changeset.omittedPaths.length} omitted` : ""}):`,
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

function cleanCodeBlock(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/^\n+|\n+$/g, "");
  return trimmed.trim().length > 0 ? trimmed : undefined;
}

function cleanList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(cleanText).filter(Boolean).slice(0, MAX_LIST_ITEMS)
    : [];
}

const VALID_SEVERITIES = new Set<CodeReviewDefectSeverity>([
  "must_fix",
  "risk",
  "suggestion",
]);

const VALID_CATEGORIES = new Set<CodeReviewDefectCategory>([
  "correctness",
  "architecture",
  "structure",
  "testing",
  "security",
  "performance",
]);

function parseDefect(item: unknown): CodeReviewDefect[] {
  if (typeof item !== "object" || item === null) return [];
  const record = item as Record<string, unknown>;
  const filePath = cleanText(record.file);
  const title = cleanText(record.title);
  if (!filePath || !title) return [];
  const severity: CodeReviewDefectSeverity = VALID_SEVERITIES.has(
    record.severity as CodeReviewDefectSeverity,
  )
    ? (record.severity as CodeReviewDefectSeverity)
    : "risk";
  const category: CodeReviewDefectCategory = VALID_CATEGORIES.has(
    record.category as CodeReviewDefectCategory,
  )
    ? (record.category as CodeReviewDefectCategory)
    : "correctness";
  const line =
    typeof record.line === "number" &&
    Number.isInteger(record.line) &&
    record.line >= 1
      ? record.line
      : null;
  const endLine =
    line !== null &&
    typeof record.endLine === "number" &&
    Number.isInteger(record.endLine) &&
    record.endLine >= line
      ? record.endLine
      : null;
  const currentCode = cleanCodeBlock(record.currentCode);
  const suggestedCode = cleanCodeBlock(record.suggestedCode);
  return [
    {
      severity,
      category,
      filePath,
      line,
      ...(endLine !== null ? { endLine } : {}),
      title,
      detail: cleanText(record.detail),
      ...(currentCode !== undefined ? { currentCode } : {}),
      ...(suggestedCode !== undefined ? { suggestedCode } : {}),
      fix: cleanText(record.fix),
    },
  ];
}

function parseTestAssessment(raw: unknown): CodeReviewTestAssessment | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const status =
    obj.status === "adequate" ||
    obj.status === "missing_tests" ||
    obj.status === "over_tested" ||
    obj.status === "not_needed"
      ? obj.status
      : null;
  const summary = cleanText(obj.summary);
  const recommendedCases = cleanList(obj.recommendedCases);
  if (!status && !summary && recommendedCases.length === 0) return null;
  return {
    status:
      status ?? (recommendedCases.length > 0 ? "missing_tests" : "adequate"),
    summary,
    recommendedCases,
  };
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
  const hasMustFix = defects.some((defect) => defect.severity === "must_fix");
  const hasRisk = defects.some((defect) => defect.severity === "risk");
  const verdict: CodeReviewVerdict = hasMustFix
    ? "fix_before_merge"
    : reported === "good_to_go" && !hasRisk
      ? "good_to_go"
      : "ship_with_caution";

  return {
    verdict,
    summary: cleanText(record.summary),
    architectureNotes: cleanList(record.architectureNotes),
    testAssessment: parseTestAssessment(record.testAssessment),
    reasoning: cleanList(record.reasoning),
    verified: cleanList(record.verified),
    gaps: cleanList(record.gaps),
    defects,
  };
}
