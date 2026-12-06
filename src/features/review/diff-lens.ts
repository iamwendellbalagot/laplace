import type {
  ImpactFileAnalysis,
  RookModel,
  RookProvider,
} from "../../services/contracts";
import type { FileXRayError } from "../editor/file-xray";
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

export function diffLensKey(
  projectId: string,
  filePath: string,
  scope?: string | null,
): string {
  const normalizedScope = scope?.trim() || "working:head";
  return `${projectId}\0${normalizedScope}\0${filePath}`;
}

export function validateDiffLensModel(
  currentModel: RookModel | null,
  providers: RookProvider[],
): FileXRayError | null {
  if (!currentModel) {
    return {
      kind: "no_model",
      message:
        "No Rook model is selected. Choose and configure a model in Rook to run Gen-Lens.",
    };
  }
  const provider = providers.find((item) => item.id === currentModel.provider);
  if (currentModel.configured === false || provider?.configured === false) {
    const providerLabel = provider?.name ?? currentModel.provider;
    const missingEnv = provider?.missingEnvironmentVariables ?? [];
    const detail =
      missingEnv.length > 0
        ? `Set ${missingEnv.join(", ")} in your environment or sign in to ${providerLabel} in Rook before running Gen-Lens.`
        : `Sign in to ${providerLabel} in Rook before running Gen-Lens with ${currentModel.name}.`;
    return {
      kind: "provider_unconfigured",
      providerName: providerLabel,
      message: detail,
    };
  }
  return null;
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

function parseableJsonCandidate(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  for (const variant of [trimmed, trimmed.replace(/,\s*([}\]])/g, "$1")]) {
    try {
      const value = JSON.parse(variant) as unknown;
      if (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
      ) {
        return variant;
      }
    } catch {
      // Keep scanning remaining candidates.
    }
  }
  return null;
}

function findLastJsonObject(input: string): string | null {
  const candidates: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        candidates.push(input.slice(start, i + 1));
        start = -1;
      }
    }
  }

  for (let i = candidates.length - 1; i >= 0; i--) {
    const valid = parseableJsonCandidate(candidates[i]);
    if (valid) return valid;
  }
  return null;
}

export function cleanJsonCandidate(raw: string): string {
  const stripped = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const direct = parseableJsonCandidate(stripped);
  if (direct) return direct;

  const fences = Array.from(
    stripped.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi),
  );
  for (let i = fences.length - 1; i >= 0; i--) {
    const inner = fences[i]?.[1]?.trim();
    if (!inner) continue;
    const fromFence =
      parseableJsonCandidate(inner) ?? findLastJsonObject(inner);
    if (fromFence) return fromFence;
  }

  const embedded = findLastJsonObject(stripped);
  if (embedded) return embedded;

  const firstBrace = stripped.indexOf("{");
  const lastBrace = stripped.lastIndexOf("}");
  const sliced =
    firstBrace >= 0 && lastBrace > firstBrace
      ? stripped.slice(firstBrace, lastBrace + 1)
      : stripped;
  return sliced.replace(/,\s*([}\]])/g, "$1");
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
  let parsed: {
    summary?: unknown;
    overallRisk?: unknown;
    hunks?: unknown[];
  } = {};

  try {
    const cleaned = cleanJsonCandidate(rawText);
    parsed = JSON.parse(cleaned) as typeof parsed;
  } catch {
    const cleanText = rawText.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    const firstLine =
      cleanText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)[0] || "Diff review complete.";
    const detectedRisk: DiffLensRisk = /\b(?:high|critical|severe)\b/i.test(
      cleanText,
    )
      ? "high"
      : /\b(?:medium|moderate)\b/i.test(cleanText)
        ? "medium"
        : "low";
    return {
      filePath,
      digest,
      modelName,
      summary:
        cleanText.length > 280 ? `${cleanText.slice(0, 277)}…` : firstLine,
      overallRisk: detectedRisk,
      hunks: hunks.map((hunk) => ({
        hunkIndex: hunk.index,
        intent: cleanText.slice(0, 120) || "Updated hunk slice.",
        risk: detectedRisk,
        findings: [],
      })),
      truncated,
      createdAt: Date.now(),
    };
  }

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

  for (let i = 0; i < rawHunks.length; i++) {
    const item = rawHunks[i];
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    let idx =
      typeof rec.hunkIndex === "number" && Number.isInteger(rec.hunkIndex)
        ? rec.hunkIndex
        : typeof rec.hunkIndex === "string" && /^\d+$/.test(rec.hunkIndex)
          ? parseInt(rec.hunkIndex, 10)
          : -1;
    if (!validIndices.has(idx)) {
      if (validIndices.has(idx - 1)) {
        idx = idx - 1;
      } else if (hunks[i] !== undefined) {
        idx = hunks[i].index;
      } else {
        continue;
      }
    }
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
    for (let fIdx = 0; fIdx < Math.min(rawFindings.length, 4); fIdx++) {
      const f = rawFindings[fIdx];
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
        id: `lens:${idx}:${fIdx}:${line}`,
        kind,
        line,
        title,
        detail,
        suggestedAction,
      });
    }
    parsedHunks.push({ hunkIndex: idx, intent, risk, findings });
  }

  if (parsedHunks.length === 0 && hunks.length > 0) {
    for (const hunk of hunks) {
      parsedHunks.push({
        hunkIndex: hunk.index,
        intent: summary,
        risk: overallRisk,
        findings: [],
      });
    }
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
