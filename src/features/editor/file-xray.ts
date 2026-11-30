import type { RookModel, RookProvider } from "../../services/contracts";

export type FileXRayBlockKind =
  | "setup"
  | "types"
  | "state"
  | "logic"
  | "io"
  | "ui"
  | "tests"
  | "other";

export interface FileXRayBlock {
  id: string;
  title: string;
  startLine: number;
  endLine: number;
  kind: FileXRayBlockKind;
  summary: string;
}

export interface FileXRayResult {
  filePath: string;
  contentHash: string;
  modelName: string | null;
  summary: string;
  blocks: FileXRayBlock[];
  truncated: boolean;
  totalLines: number;
  includedLines: number;
  createdAt: number;
}

export type XRayErrorKind =
  | "no_model"
  | "provider_unconfigured"
  | "empty_file"
  | "runtime";

export interface FileXRayError {
  kind: XRayErrorKind;
  message: string;
  providerName?: string;
}

const MAX_XRAY_CODE_CHARS = 46_000;
const MAX_XRAY_BLOCKS = 16;
const VALID_KINDS = new Set<FileXRayBlockKind>([
  "setup",
  "types",
  "state",
  "logic",
  "io",
  "ui",
  "tests",
  "other",
]);

export function xrayDocKey(projectId: string, relativePath: string): string {
  return `${projectId}\0${relativePath}`;
}

export function computeContentHash(content: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < content.length; i++) {
    hash ^= content.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(16)}:${content.length}`;
}

export function checkRookModelAvailability(
  currentModel: RookModel | null,
  providers: RookProvider[],
  feature = "X-Ray",
): FileXRayError | null {
  if (!currentModel) {
    return {
      kind: "no_model",
      message: `No Rook model is selected. Choose and configure a model in Rook to run ${feature}.`,
    };
  }
  const provider = providers.find((item) => item.id === currentModel.provider);
  if (currentModel.configured === false || provider?.configured === false) {
    const providerLabel = provider?.name ?? currentModel.provider;
    const missingEnv = provider?.missingEnvironmentVariables ?? [];
    const detail =
      missingEnv.length > 0
        ? `Set ${missingEnv.join(", ")} in your environment or sign in to ${providerLabel} in Rook before running ${feature}.`
        : `Sign in to ${providerLabel} in Rook before running ${feature} with ${currentModel.name}.`;
    return {
      kind: "provider_unconfigured",
      providerName: providerLabel,
      message: detail,
    };
  }
  return null;
}

export function classifyXRayRuntimeError(
  message: string,
  feature = "X-Ray",
): FileXRayError {
  const trimmed = message.trim() || `${feature} analysis failed.`;
  if (
    /no model|choose.*model|select.*model|model.*not.*selected|model.*not.*found/i.test(
      trimmed,
    )
  ) {
    return { kind: "no_model", message: trimmed };
  }
  if (
    /api key|not configured|unconfigured|unauthenticated|unauthorized|authentication|sign in|login|missing.*key|credentials|provider.*rejected/i.test(
      trimmed,
    )
  ) {
    return { kind: "provider_unconfigured", message: trimmed };
  }
  return { kind: "runtime", message: trimmed };
}

export function buildXRayPrompt(
  filePath: string,
  content: string,
): {
  prompt: string;
  truncated: boolean;
  totalLines: number;
  includedLines: number;
} {
  const lines = content.split(/\r?\n/);
  const totalLines = lines.length;
  const numbered: string[] = [];
  let chars = 0;
  let truncated = false;

  for (let i = 0; i < lines.length; i++) {
    const entry = `${i + 1}: ${lines[i]}`;
    if (i > 0 && chars + entry.length + 1 > MAX_XRAY_CODE_CHARS) {
      truncated = true;
      break;
    }
    if (i === 0 && entry.length > MAX_XRAY_CODE_CHARS) {
      numbered.push(entry.slice(0, MAX_XRAY_CODE_CHARS));
      truncated = lines.length > 1 || entry.length > MAX_XRAY_CODE_CHARS;
      break;
    }
    numbered.push(entry);
    chars += entry.length + 1;
  }

  const includedLines = numbered.length;
  const prompt = [
    `Analyze the provided source file "${filePath}" directly from the numbered lines below. Do not invoke any workspace tools.`,
    "Return ONLY valid JSON matching this exact schema (no markdown commentary outside JSON):",
    `{"summary":"2-3 concise sentences explaining the file's role, key inputs, and side effects.","blocks":[{"title":"Short block name","startLine":1,"endLine":10,"kind":"setup|types|state|logic|io|ui|tests|other","summary":"1-2 concise sentences explaining what this code block does and why."}]}`,
    "Rules: produce 3 to 10 logical blocks in ascending line order covering the major sections; use 1-based inclusive line numbers from the numbered lines below.",
    truncated
      ? `File content (truncated to lines 1-${includedLines} of ${totalLines}):`
      : `File content (${totalLines} lines):`,
    "```",
    numbered.join("\n"),
    "```",
  ].join("\n\n");

  return { prompt, truncated, totalLines, includedLines };
}

function extractJsonObjectText(rawText: string): string | null {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/i.exec(rawText);
  const candidate = fenced ? fenced[1].trim() : rawText.trim();
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  return candidate.slice(firstBrace, lastBrace + 1);
}

function normalizeBlockKind(value: unknown): FileXRayBlockKind {
  if (typeof value === "string") {
    const lower = value.toLowerCase().trim() as FileXRayBlockKind;
    if (VALID_KINDS.has(lower)) return lower;
  }
  return "other";
}

function clampLine(value: unknown, min: number, max: number): number {
  const num = typeof value === "number" ? Math.round(value) : Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

export function parseXRayResponse(
  rawText: string,
  meta: {
    filePath: string;
    contentHash: string;
    modelName: string | null;
    truncated: boolean;
    totalLines: number;
    includedLines: number;
  },
): FileXRayResult {
  const maxLine = Math.max(1, meta.totalLines);
  const jsonText = extractJsonObjectText(rawText);
  if (jsonText) {
    try {
      const parsed = JSON.parse(jsonText) as {
        summary?: unknown;
        blocks?: unknown;
      };
      const fileSummary =
        typeof parsed.summary === "string" ? parsed.summary.trim() : "";
      const rawBlocks = Array.isArray(parsed.blocks) ? parsed.blocks : [];
      const blocks: FileXRayBlock[] = [];
      for (const item of rawBlocks) {
        if (!item || typeof item !== "object") continue;
        const record = item as Record<string, unknown>;
        const title =
          typeof record.title === "string" ? record.title.trim() : "";
        const summary =
          typeof record.summary === "string" ? record.summary.trim() : "";
        if (!title && !summary) continue;
        const startLine = clampLine(record.startLine, 1, maxLine);
        const endLine = clampLine(record.endLine, startLine, maxLine);
        blocks.push({
          id: `xray-block-${blocks.length}`,
          title: title || `Lines ${startLine}–${endLine}`,
          startLine,
          endLine,
          kind: normalizeBlockKind(record.kind),
          summary: summary || title,
        });
        if (blocks.length >= MAX_XRAY_BLOCKS) break;
      }
      blocks.sort((a, b) =>
        a.startLine !== b.startLine
          ? a.startLine - b.startLine
          : a.endLine - b.endLine,
      );
      blocks.forEach((block, index) => {
        block.id = `xray-block-${index}`;
      });
      if (fileSummary || blocks.length > 0) {
        return {
          filePath: meta.filePath,
          contentHash: meta.contentHash,
          modelName: meta.modelName,
          summary:
            fileSummary ||
            blocks
              .slice(0, 2)
              .map((b) => b.summary)
              .join(" "),
          blocks:
            blocks.length > 0
              ? blocks
              : [
                  {
                    id: "xray-block-0",
                    title: "File Overview",
                    startLine: 1,
                    endLine: Math.max(1, meta.includedLines),
                    kind: "other",
                    summary: fileSummary,
                  },
                ],
          truncated: meta.truncated,
          totalLines: meta.totalLines,
          includedLines: meta.includedLines,
          createdAt: Date.now(),
        };
      }
    } catch {
      // Fall through to prose fallback below.
    }
  }

  const fallbackText =
    rawText
      .replace(/```[\s\S]*?```/g, "")
      .trim()
      .slice(0, 900) || "Rook returned an empty X-Ray summary.";
  return {
    filePath: meta.filePath,
    contentHash: meta.contentHash,
    modelName: meta.modelName,
    summary: fallbackText,
    blocks: [
      {
        id: "xray-block-0",
        title: "File Overview",
        startLine: 1,
        endLine: Math.max(1, meta.includedLines),
        kind: "other",
        summary: fallbackText,
      },
    ],
    truncated: meta.truncated,
    totalLines: meta.totalLines,
    includedLines: meta.includedLines,
    createdAt: Date.now(),
  };
}

export function findActiveBlockForLine(
  blocks: FileXRayBlock[],
  line: number,
): string | null {
  let best: FileXRayBlock | null = null;
  let bestSpan = Number.POSITIVE_INFINITY;
  for (const block of blocks) {
    if (line >= block.startLine && line <= block.endLine) {
      const span = block.endLine - block.startLine;
      if (span < bestSpan) {
        best = block;
        bestSpan = span;
      }
    }
  }
  return best?.id ?? null;
}
