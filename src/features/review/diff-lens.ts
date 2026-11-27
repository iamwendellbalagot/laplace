import type {
  ImpactFileAnalysis,
  RookModel,
  RookProvider,
} from "../../services/contracts";
import {
  checkRookModelAvailability,
  type FileXRayError,
} from "../editor/file-xray";
import type { DiffHunk } from "./diff-hunks";

export type DiffLensRisk = "low" | "medium" | "high";
export type DiffLensFindingKind =
  | "bug"
  | "edge_case"
  | "perf"
  | "security"
  | "test_gap";

export interface DiffLensFinding {
  id: string;
  kind: DiffLensFindingKind;
  line: number;
  title: string;
  detail: string;
  suggestedAction: "note" | "fix";
}

export interface DiffLensHunkNote {
  hunkIndex: number;
  intent: string;
  risk: DiffLensRisk;
  findings: DiffLensFinding[];
}

export interface DiffLensResult {
  filePath: string;
  digest: string;
  modelName: string | null;
  summary: string;
  overallRisk: DiffLensRisk;
  hunks: DiffLensHunkNote[];
  truncated: boolean;
  createdAt: number;
}

const MAX_LENS_DIFF_CHARS = 32_000;
const VALID_RISKS = new Set<DiffLensRisk>(["low", "medium", "high"]);
const VALID_KINDS = new Set<DiffLensFindingKind>([
  "bug",
  "edge_case",
  "perf",
  "security",
  "test_gap",
]);

export function diffLensKey(projectId: string, filePath: string): string {
  return `${projectId}\0${filePath}`;
}

export function validateDiffLensModel(
  currentModel: RookModel | null,
  providers: RookProvider[],
): FileXRayError | null {
  return checkRookModelAvailability(currentModel, providers);
}

export function buildDiffLensPrompt(options: {
  filePath: string;
  hunks: DiffHunk[];
  impact?: ImpactFileAnalysis;
  baselineLabel: string;
}): { prompt: string; truncated: boolean; includedHunks: number } {
  const { filePath, hunks, impact, baselineLabel } = options;
  const sections: string[] = [];
  let chars = 0;
  let truncated = false;

  for (const hunk of hunks) {
    const startNew = Math.max(1, hunk.newStart);
    const removedLines = hunk.removedLines
      .slice(0, 40)
      .map((line) => `- ${line}`);
    const addedLines = hunk.addedLines
      .slice(0, 60)
      .map((line, idx) => `+ ${startNew + idx}: ${line}`);
    const block = [
      `HUNK ${hunk.index} ${hunk.header}`,
      ...removedLines,
      ...addedLines,
    ].join("\n");
    if (sections.length > 0 && chars + block.length > MAX_LENS_DIFF_CHARS) {
      truncated = true;
      break;
    }
    sections.push(block);
    chars += block.length + 2;
  }

  const impactLines: string[] = [];
  if (impact) {
    impactLines.push(`Role: ${impact.role}`);
    if (impact.directCallers.length > 0) {
      impactLines.push(
        `Direct callers (${impact.directCallers.length}): ${impact.directCallers
          .slice(0, 5)
          .map(
            (c) => `${c.filePath} (${c.alsoChanged ? "in diff" : "untouched"})`,
          )
          .join(", ")}`,
      );
    }
    if (impact.relatedTests.length > 0) {
      impactLines.push(
        `Related tests (${impact.relatedTests.length}): ${impact.relatedTests
          .slice(0, 5)
          .map(
            (t) => `${t.filePath} (${t.alsoChanged ? "touched" : "untouched"})`,
          )
          .join(", ")}`,
      );
    }
  }

  const prompt = [
    `Inspect the git diff for "${filePath}" (scope: ${baselineLabel}). Do not invoke any workspace tools.`,
    "Return ONLY valid JSON matching this exact schema (no markdown outside JSON):",
    `{"summary":"1-2 concise sentences summarizing what changed and why.","overallRisk":"low|medium|high","hunks":[{"hunkIndex":0,"intent":"1 concise sentence explaining this hunk's purpose.","risk":"low|medium|high","findings":[{"kind":"bug|edge_case|perf|security|test_gap","line":1,"title":"Short label","detail":"1-2 concise sentences explaining risk or gap.","suggestedAction":"note|fix"}]}]}`,
    "Rules: include at most 3 high-signal findings per hunk; use 1-based line numbers from the '+' lines; if a hunk looks clean return findings:[].",
    ...(impactLines.length > 0 ? ["Context:", ...impactLines] : []),
    truncated
      ? `Diff hunks (${sections.length} of ${hunks.length} included):`
      : `Diff hunks (${sections.length}):`,
    "```diff",
    sections.join("\n\n"),
    "```",
  ].join("\n");

  return { prompt, truncated, includedHunks: sections.length };
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function parseDiffLensResponse(options: {
  rawText: string;
  filePath: string;
  digest: string;
  modelName: string | null;
  hunks: DiffHunk[];
  truncated: boolean;
}): DiffLensResult {
  const { rawText, filePath, digest, modelName, hunks, truncated } = options;
  const parsed = JSON.parse(stripJsonFences(rawText)) as {
    summary?: unknown;
    overallRisk?: unknown;
    hunks?: unknown[];
  };

  const summary =
    typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim()
      : "Diff review complete.";
  const overallRisk: DiffLensRisk =
    typeof parsed.overallRisk === "string" &&
    VALID_RISKS.has(parsed.overallRisk as DiffLensRisk)
      ? (parsed.overallRisk as DiffLensRisk)
      : "low";

  const validIndices = new Set(hunks.map((h) => h.index));
  const rawHunks = Array.isArray(parsed.hunks) ? parsed.hunks : [];
  const parsedHunks: DiffLensHunkNote[] = [];

  for (const item of rawHunks) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const idx =
      typeof rec.hunkIndex === "number" && Number.isInteger(rec.hunkIndex)
        ? rec.hunkIndex
        : -1;
    if (!validIndices.has(idx)) continue;
    const matchingHunk = hunks.find((h) => h.index === idx);
    const fallbackLine = Math.max(
      1,
      matchingHunk?.newStart || matchingHunk?.oldStart || 1,
    );
    const intent =
      typeof rec.intent === "string" && rec.intent.trim()
        ? rec.intent.trim()
        : "Updated implementation slice.";
    const risk: DiffLensRisk =
      typeof rec.risk === "string" && VALID_RISKS.has(rec.risk as DiffLensRisk)
        ? (rec.risk as DiffLensRisk)
        : "low";
    const rawFindings = Array.isArray(rec.findings) ? rec.findings : [];
    const findings: DiffLensFinding[] = [];
    for (let i = 0; i < Math.min(rawFindings.length, 4); i++) {
      const f = rawFindings[i];
      if (typeof f !== "object" || f === null) continue;
      const fRec = f as Record<string, unknown>;
      const kind: DiffLensFindingKind =
        typeof fRec.kind === "string" &&
        VALID_KINDS.has(fRec.kind as DiffLensFindingKind)
          ? (fRec.kind as DiffLensFindingKind)
          : "edge_case";
      const line =
        typeof fRec.line === "number" &&
        Number.isFinite(fRec.line) &&
        fRec.line >= 1
          ? Math.round(fRec.line)
          : fallbackLine;
      const title =
        typeof fRec.title === "string" && fRec.title.trim()
          ? fRec.title.trim()
          : "Review point";
      const detail =
        typeof fRec.detail === "string" && fRec.detail.trim()
          ? fRec.detail.trim()
          : title;
      const suggestedAction = fRec.suggestedAction === "fix" ? "fix" : "note";
      findings.push({
        id: `lens:${idx}:${i}:${line}`,
        kind,
        line,
        title,
        detail,
        suggestedAction,
      });
    }
    parsedHunks.push({ hunkIndex: idx, intent, risk, findings });
  }

  return {
    filePath,
    digest,
    modelName,
    summary,
    overallRisk,
    hunks: parsedHunks.sort((a, b) => a.hunkIndex - b.hunkIndex),
    truncated,
    createdAt: Date.now(),
  };
}
