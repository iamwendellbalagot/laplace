import type { AppService } from "../../services/app-service";
import type { SecurityScanRecord } from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import { joinRookTurnText } from "../rook/rook-markdown";
import {
  checkRookModelAvailability,
  classifyXRayRuntimeError,
} from "../editor/file-xray";
import {
  severityFromSecurityMetadata,
  severityScore,
  type SecurityCategory,
  type SecurityFinding,
  type SecuritySeverity,
} from "./security-domain";

export interface ApprovedSnippet {
  path: string;
  startLine: number;
  endLine: number;
  excerpt: string;
}

export type DeepReviewVerdict =
  | "likely_false_positive"
  | "confirmed_risk"
  | "needs_context";

export interface DeepReviewAssessment {
  findingId: string;
  verdict: DeepReviewVerdict;
  confidence: "high" | "medium" | "low";
  headline: string;
  rationale: string;
  nextStep: string;
}

export interface DeepReviewResult {
  assessments: DeepReviewAssessment[];
  findings: SecurityFinding[];
  summary: string;
  modelName: string | null;
}

const MAX_SNIPPET_CHARS = 3_000;
const MAX_SNIPPET_BUDGET_CHARS = 18_000;
const MAX_TOTAL_CONTEXT_CHARS = 24_000;
const SNIPPET_CONTEXT_LINES = 6;
const SNIPPET_MERGE_GAP_LINES = 3;
export const REDACTED_LINE_MARKER =
  "[REDACTED by Laplace: secret value hidden]";

type LineRange = [number, number];

function mergeLineRanges(ranges: LineRange[]): LineRange[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const merged: LineRange[] = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1] + SNIPPET_MERGE_GAP_LINES) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/**
 * Builds the code excerpts Rook may see for the targeted findings. Only files
 * supplied in `files` are read, nearby ranges in the same file are merged, and
 * every line of a secret finding is replaced with a marker, including secrets
 * that sit in the context window of a non-secret target.
 */
export function planReviewSnippets(input: {
  targets: readonly SecurityFinding[];
  allFindings: readonly SecurityFinding[];
  files: ReadonlyMap<string, string>;
}): ApprovedSnippet[] {
  const secretLines = new Map<string, Set<number>>();
  for (const finding of input.allFindings) {
    if (!finding.secretRedacted || !finding.path || !finding.startLine)
      continue;
    const lines = secretLines.get(finding.path) ?? new Set<number>();
    for (
      let line = finding.startLine;
      line <= (finding.endLine ?? finding.startLine);
      line++
    ) {
      lines.add(line);
    }
    secretLines.set(finding.path, lines);
  }

  const rangesByPath = new Map<string, LineRange[]>();
  for (const finding of input.targets) {
    if (!finding.path || !finding.startLine || !input.files.has(finding.path)) {
      continue;
    }
    const ranges = rangesByPath.get(finding.path) ?? [];
    ranges.push([
      Math.max(1, finding.startLine - SNIPPET_CONTEXT_LINES),
      (finding.endLine ?? finding.startLine) + SNIPPET_CONTEXT_LINES,
    ]);
    rangesByPath.set(finding.path, ranges);
  }

  const drafts: ApprovedSnippet[] = [];
  for (const [path, ranges] of rangesByPath) {
    const lines = (input.files.get(path) ?? "").split(/\r?\n/);
    const hidden = secretLines.get(path) ?? new Set<number>();
    for (const [start, requestedEnd] of mergeLineRanges(ranges)) {
      const end = Math.min(requestedEnd, lines.length);
      if (start > end) continue;
      const excerpt = lines
        .slice(start - 1, end)
        .map((line, offset) =>
          hidden.has(start + offset) ? REDACTED_LINE_MARKER : line,
        )
        .join("\n");
      drafts.push({ path, startLine: start, endLine: end, excerpt });
    }
  }

  if (drafts.length === 0) return [];
  const perSnippetBudget = Math.min(
    MAX_SNIPPET_CHARS,
    Math.floor(MAX_SNIPPET_BUDGET_CHARS / drafts.length),
  );
  return drafts.map((snippet) => {
    if (snippet.excerpt.length <= perSnippetBudget) return snippet;
    const kept: string[] = [];
    let size = 0;
    for (const line of snippet.excerpt.split("\n")) {
      if (size + line.length + 1 > perSnippetBudget) break;
      kept.push(line);
      size += line.length + 1;
    }
    return {
      ...snippet,
      endLine: snippet.startLine + Math.max(kept.length, 1) - 1,
      excerpt: kept.join("\n") || snippet.excerpt.slice(0, perSnippetBudget),
    };
  });
}

export function buildApprovedReviewContext(input: {
  scan: SecurityScanRecord;
  findings: readonly SecurityFinding[];
  selectedFindingIds: readonly string[];
  approvedSnippets: readonly ApprovedSnippet[];
}): {
  payload: string;
  includedFindings: SecurityFinding[];
  truncated: boolean;
} {
  const selectedSet = new Set(input.selectedFindingIds);
  const includedFindings = input.findings
    .filter(
      (finding) => finding.origin === "scanner" && selectedSet.has(finding.id),
    )
    .slice(0, 40);

  const sanitizedFindings = includedFindings.map((finding) => ({
    id: finding.id,
    category: finding.category,
    title: finding.title,
    severity: finding.severity,
    classification: finding.classification,
    engine: finding.engine,
    ruleId: finding.ruleId,
    path: finding.path,
    startLine: finding.startLine,
    endLine: finding.endLine,
    cve: finding.cve,
    cvss: finding.cvss,
    package: finding.package,
    secretRedacted: finding.secretRedacted,
  }));

  const snippets = input.approvedSnippets.slice(0, 24).map((snippet) => ({
    path: snippet.path,
    startLine: snippet.startLine,
    endLine: snippet.endLine,
    excerpt: snippet.excerpt.slice(0, MAX_SNIPPET_CHARS),
  }));

  const rawPayload = JSON.stringify(
    {
      scan: {
        scanId: input.scan.scanId,
        scope: input.scan.scope,
        baselineRef: input.scan.baselineRef,
        targetRef: input.scan.targetRef,
        fileCount: input.scan.fileCount,
        warnings: input.scan.warnings.slice(0, 10),
      },
      findings: sanitizedFindings,
      approvedSnippets: snippets,
    },
    null,
    2,
  );

  const truncated = rawPayload.length > MAX_TOTAL_CONTEXT_CHARS;
  return {
    payload: truncated
      ? `${rawPayload.slice(0, MAX_TOTAL_CONTEXT_CHARS)}\n... [truncated]`
      : rawPayload,
    includedFindings,
    truncated,
  };
}

export function buildDeepReviewPrompt(approvedContextPayload: string): string {
  return [
    "You are validating scanner findings inside Laplace's security console.",
    "You have NO shell access, NO file-edit access, and NO workspace access beyond the approved JSON context below. Do NOT ask to read more files.",
    "",
    'For EACH finding in "findings", decide whether the scanner result is a real risk, a false positive, or needs more context.',
    '- Judge each finding from its rule, location, package metadata, and the matching "approvedSnippets" code excerpt.',
    "- confirmed_risk: the excerpt shows the flagged behavior is reachable and unsafe.",
    "- likely_false_positive: the excerpt shows the pattern is safe, unreachable, a test fixture, or a placeholder.",
    "- needs_context: the excerpt lacks a caller, definition, or config needed to decide. Name exactly what is missing.",
    `- Lines reading "${REDACTED_LINE_MARKER}" hide secret values on purpose. Judge from the surrounding code only and never guess the secret.`,
    "- Do NOT report new issues or comment on code that is not part of a listed finding.",
    "",
    "Return ONLY strict JSON, with no text outside it:",
    "{",
    '  "summary": "one or two sentences on the overall validation result",',
    '  "assessments": [',
    '    { "findingId": "exact id from findings", "verdict": "confirmed_risk|likely_false_positive|needs_context", "confidence": "high|medium|low", "headline": "one short plain-English conclusion", "rationale": "two or three sentences grounded in the evidence", "nextStep": "one concrete action for the developer" }',
    "  ]",
    "}",
    "",
    "APPROVED CONTEXT:",
    approvedContextPayload,
  ].join("\n");
}

export function buildConsultFindingPrompt(
  finding: SecurityFinding,
  assessment: DeepReviewAssessment | undefined,
): string {
  const lines = [
    `Finding ID: ${finding.id}`,
    `Title: ${finding.title}`,
    `Severity: ${finding.severity}`,
    `Category: ${finding.category}`,
    `Rule: ${finding.ruleId}`,
  ];
  if (finding.path) {
    const range =
      finding.startLine &&
      finding.endLine &&
      finding.endLine !== finding.startLine
        ? `${finding.startLine}-${finding.endLine}`
        : finding.startLine
          ? `${finding.startLine}`
          : "";
    lines.push(`Location: ${finding.path}${range ? `:${range}` : ""}`);
  }
  if (finding.package) {
    const version = finding.package.installedVersion
      ? ` ${finding.package.installedVersion}`
      : "";
    const fixed = finding.package.fixedVersion
      ? `, fixed in ${finding.package.fixedVersion}`
      : "";
    lines.push(`Package: ${finding.package.name}${version}${fixed}`);
  }
  if (finding.cve) lines.push(`CVE: ${finding.cve}`);

  const verdictLines = assessment
    ? [
        `Deep Review verdict: ${assessment.verdict} (${assessment.confidence} confidence)`,
        `Headline: ${assessment.headline}`,
        `Rationale: ${assessment.rationale}`,
        `Suggested next step: ${assessment.nextStep}`,
      ]
    : ["Deep Review verdict: none recorded yet."];

  const checks = [
    "- Open the flagged code, the code that feeds it input, and any validation, sanitization, or auth around it.",
    finding.package
      ? "- Check the manifest and lockfile for the installed version, and whether the vulnerable code path is used."
      : null,
    "- Decide whether the risk is real and reachable, or a false positive. Name the evidence that settles it.",
    "- End with one verdict line (CONFIRMED RISK, FALSE POSITIVE, or NEEDS INFO), then the concrete next step.",
    finding.secretRedacted
      ? "- This finding is a secret. Do not print, quote, or guess the secret value, even if you can read the file."
      : null,
  ].filter((line): line is string => line !== null);

  return [
    "Consult on one scanner finding in this workspace. Stay in Ask mode: read-only, no edits, no commands that change files.",
    "",
    "FINDING",
    ...lines,
    "",
    "DEEP REVIEW RESULT (isolated, snippet-only)",
    ...verdictLines,
    "",
    "VERIFY IN THE WORKSPACE",
    ...checks,
  ].join("\n");
}

const DEFAULT_HEADLINE: Record<DeepReviewVerdict, string> = {
  confirmed_risk: "Rook confirmed this risk",
  likely_false_positive: "Rook thinks this is a false positive",
  needs_context: "Rook needs more context",
};

function unverifiedAssessment(findingId: string): DeepReviewAssessment {
  return {
    findingId,
    verdict: "needs_context",
    confidence: "low",
    headline: "No verdict returned",
    rationale:
      "Rook did not return a verdict for this finding. Inspect it manually or run Deep Review again.",
    nextStep: "Inspect the finding manually or run Deep Review again.",
  };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseDeepReviewResponse(
  rawText: string,
  scanId: string,
  modelName: string | null,
  expectedFindingIds: readonly string[] = [],
): DeepReviewResult {
  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    return {
      summary:
        "Rook's reply was not a readable validation result. Run Deep Review again.",
      assessments: expectedFindingIds.map(unverifiedAssessment),
      findings: [],
      modelName,
    };
  }

  const summary =
    typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, 800)
      : "Rook completed the validation.";

  const expected = new Set(expectedFindingIds);
  const byId = new Map<string, DeepReviewAssessment>();
  if (Array.isArray(parsed.assessments)) {
    for (const item of parsed.assessments.slice(0, 50)) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as Record<string, unknown>;
      const findingId =
        typeof rec.findingId === "string" ? rec.findingId.trim() : "";
      if (!findingId || byId.has(findingId)) continue;
      if (expected.size > 0 && !expected.has(findingId)) continue;
      const verdict: DeepReviewVerdict =
        rec.verdict === "likely_false_positive" ||
        rec.verdict === "confirmed_risk" ||
        rec.verdict === "needs_context"
          ? rec.verdict
          : "needs_context";
      const confidence =
        rec.confidence === "high" ||
        rec.confidence === "medium" ||
        rec.confidence === "low"
          ? rec.confidence
          : "low";
      const rationale =
        typeof rec.rationale === "string"
          ? rec.rationale.trim().slice(0, 600)
          : "";
      const headline =
        typeof rec.headline === "string" && rec.headline.trim()
          ? rec.headline.trim().slice(0, 160)
          : DEFAULT_HEADLINE[verdict];
      const nextStep =
        typeof rec.nextStep === "string"
          ? rec.nextStep.trim().slice(0, 240)
          : "";
      if (!rationale && !headline) continue;
      byId.set(findingId, {
        findingId,
        verdict,
        confidence,
        headline,
        rationale: rationale || headline,
        nextStep,
      });
    }
  }
  const assessments = expectedFindingIds.length
    ? expectedFindingIds.map(
        (findingId) => byId.get(findingId) ?? unverifiedAssessment(findingId),
      )
    : [...byId.values()];

  const findings: SecurityFinding[] = [];
  if (Array.isArray(parsed.concerns)) {
    parsed.concerns.slice(0, 25).forEach((item, index) => {
      if (typeof item !== "object" || item === null) return;
      const rec = item as Record<string, unknown>;
      const title =
        typeof rec.title === "string" ? rec.title.trim().slice(0, 300) : "";
      if (!title) return;
      const severity: SecuritySeverity = severityFromSecurityMetadata(
        rec.severity,
      );
      const category: SecurityCategory =
        rec.category === "source" ||
        rec.category === "dependency" ||
        rec.category === "secret" ||
        rec.category === "configuration"
          ? rec.category
          : "source";
      const startLine =
        typeof rec.startLine === "number" &&
        Number.isSafeInteger(rec.startLine) &&
        rec.startLine > 0
          ? rec.startLine
          : undefined;
      const path =
        typeof rec.path === "string" &&
        rec.path.trim() &&
        !rec.path.includes("..") &&
        !rec.path.startsWith("/")
          ? rec.path.trim().slice(0, 400)
          : undefined;
      const linkedFindingIds = Array.isArray(rec.linkedFindingIds)
        ? rec.linkedFindingIds
            .filter((id): id is string => typeof id === "string")
            .slice(0, 20)
        : [];
      const rationale =
        typeof rec.rationale === "string" && rec.rationale.trim()
          ? rec.rationale.trim().slice(0, 1_000)
          : undefined;
      const id = `rook|${scanId}|${index + 1}|${Date.now()}`;
      findings.push({
        id,
        fingerprint: id,
        origin: "rook_review",
        category,
        title,
        severity,
        severityScore: severityScore(severity),
        confidence: "medium",
        // Every new AI concern always begins unverified until a developer confirms it.
        verification: "needs_review",
        classification: "uncertain",
        engine: "rook",
        ruleId: "rook.contextual-review",
        path,
        startLine,
        ...(rationale ? { rationale } : {}),
        linkedFindingIds,
      });
    });
  }

  return { assessments, findings, summary, modelName };
}

export async function runIsolatedDeepReview(options: {
  service: AppService;
  projectId: string;
  scanId: string;
  targetFindingIds: readonly string[];
  approvedContextPayload: string;
}): Promise<DeepReviewResult> {
  const {
    service,
    projectId,
    scanId,
    targetFindingIds,
    approvedContextPayload,
  } = options;
  const rookState = useRookStore.getState();
  const dockActive = Boolean(rookState.session);
  const dockModel = rookState.currentModel;
  const dockProviders = rookState.providers;

  if (dockActive && rookState.providerControlsAvailable) {
    const preflightError = checkRookModelAvailability(
      dockModel,
      dockProviders,
      "Deep Review",
    );
    if (preflightError) {
      throw new Error(preflightError.message);
    }
  }

  const sessionId = crypto.randomUUID().replaceAll("-", "");
  let unlisten: (() => void) | undefined;
  let settled = false;

  try {
    const init = await service.startRookAsk(sessionId, projectId, {
      ephemeral: true,
      isolatedReview: true,
    });
    if (init.capabilities.buildSessions !== false) {
      throw new Error(
        "Rook could not verify an isolated read-only review runtime.",
      );
    }

    const effectiveProviders =
      dockProviders.length > 0 ? dockProviders : init.providers;
    let effectiveModel = dockModel ?? init.currentModel ?? null;

    if (!effectiveModel && init.capabilities.modelCatalog === true) {
      const catalog = await service.listRookModels(sessionId).catch(() => null);
      effectiveModel = catalog?.currentModel ?? null;
    }

    const modelError = checkRookModelAvailability(
      effectiveModel,
      effectiveProviders,
      "Deep Review",
    );
    if (modelError) {
      throw new Error(modelError.message);
    }

    if (
      effectiveModel &&
      (!init.currentModel ||
        init.currentModel.provider !== effectiveModel.provider ||
        init.currentModel.id !== effectiveModel.id)
    ) {
      await service.selectRookModel(sessionId, effectiveModel);
    }

    const prompt = buildDeepReviewPrompt(approvedContextPayload);

    const assistantText = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      let activeTextStart = 0;
      let streamError: string | undefined;

      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("Deep Review timed out before Rook responded."));
        }
      }, 90_000);

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        fn();
      };

      void service
        .listenRook((event) => {
          if (event.sessionId !== sessionId || settled) return;
          const method = event.message.method;
          const params = event.message.params as
            | Record<string, unknown>
            | undefined;
          const agentEvent = params?.event as
            | Record<string, unknown>
            | undefined;

          if (method === "session/update" && agentEvent) {
            if (agentEvent.type === "model_request_started") {
              activeTextStart = buffer.length;
            } else if (
              agentEvent.type === "text_delta" &&
              typeof agentEvent.text === "string"
            ) {
              buffer =
                buffer.length === activeTextStart
                  ? joinRookTurnText(buffer, agentEvent.text)
                  : buffer + agentEvent.text;
            } else if (
              agentEvent.type === "message_complete" &&
              typeof agentEvent.text === "string"
            ) {
              buffer = joinRookTurnText(
                buffer.slice(0, activeTextStart),
                agentEvent.text,
              );
            } else if (
              agentEvent.type === "error" &&
              typeof agentEvent.message === "string"
            ) {
              streamError = agentEvent.message;
            } else if (agentEvent.type === "run_settled") {
              if (streamError) {
                finish(() => reject(new Error(streamError)));
              } else if (agentEvent.aborted === true) {
                finish(() => reject(new Error("Deep Review was cancelled.")));
              } else {
                finish(() => resolve(buffer));
              }
            }
            return;
          }

          if (
            method === "session/message_delta" &&
            typeof params?.delta === "string"
          ) {
            buffer += params.delta;
          } else if (
            method === "session/message_end" &&
            typeof params?.text === "string"
          ) {
            buffer = params.text;
          } else if (method === "session/run_settled") {
            finish(() => resolve(buffer));
          }
        })
        .then((stop) => {
          unlisten = stop;
          void service.promptRookAsk(sessionId, prompt).catch((err) => {
            finish(() => reject(err));
          });
        })
        .catch((err) => {
          finish(() => reject(err));
        });
    });

    return parseDeepReviewResponse(
      assistantText,
      scanId,
      effectiveModel?.name ?? null,
      targetFindingIds,
    );
  } catch (failure) {
    const rawMessage =
      failure instanceof Error
        ? failure.message
        : typeof failure === "object" &&
            failure !== null &&
            "message" in failure &&
            typeof (failure as { message?: unknown }).message === "string"
          ? (failure as { message: string }).message
          : "Deep Review failed.";
    throw new Error(
      classifyXRayRuntimeError(rawMessage, "Deep Review").message,
    );
  } finally {
    unlisten?.();
    void service.stopRookAsk(sessionId).catch(() => undefined);
  }
}
