import { create } from "zustand";
import type { AppService } from "../../services/app-service";
import type {
  ExecutionRecord,
  RookEvent,
  RookModel,
  RookTaskReceiptSummary,
  WorkspaceImpactReport,
} from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import { useWorkspaceStore } from "../../state/workspace-store";
import {
  extractReadFileFromToolSummary,
  extractRookPermissionRequestId,
  joinRookTurnText,
} from "../rook/rook-markdown";
import {
  buildCodeReviewPrompt,
  formatExecutionChecksSummary,
  formatImpactSummary,
  formatReceiptChecksSummary,
  parseCodeReviewResponse,
  type CodeReviewChangeset,
  type CodeReviewResult,
} from "./code-review";
import { validateDiffLensModel } from "./diff-lens";

const REVIEW_TIMEOUT_MS = 10 * 60_000;
const STREAM_THROTTLE_MS = 120;
const MAX_ACTIVITY_ITEMS = 30;

export type CodeReviewStatus =
  | "idle"
  | "collecting"
  | "running"
  | "ready"
  | "error";

export type CodeReviewPhase =
  | "collecting"
  | "starting"
  | "thinking"
  | "tooling"
  | "compacting"
  | "drafting"
  | "parsing"
  | "done"
  | "error";

export interface CodeReviewActivityItem {
  id: string;
  kind: "tool" | "subagent" | "compaction";
  name: string;
  summary: string;
  status: "running" | "ok" | "error";
  startedAt: number;
  durationMs?: number;
}

export interface CodeReviewProgress {
  phase: CodeReviewPhase;
  phaseLabel: string;
  detail: string;
  startedAt: number;
  lastEventAt: number;
  fileCount: number;
  turns: number;
  toolCalls: number;
  activeTools: number;
  readFiles: string[];
  outputChars: number;
  inputTokens: number;
  outputTokens: number;
  activities: CodeReviewActivityItem[];
}

export interface CodeReviewEntry {
  status: CodeReviewStatus;
  result: CodeReviewResult | null;
  error: string | null;
  progress: CodeReviewProgress | null;
}

interface ActiveReview {
  sessionId: string;
  abort: (message: string) => void;
}

const activeReviews = new Map<string, ActiveReview>();

export const useCodeReviewStore = create<{
  entries: Record<string, CodeReviewEntry>;
  setEntry: (key: string, entry: CodeReviewEntry) => void;
}>((set) => ({
  entries: {},
  setEntry: (key, entry) =>
    set((state) => ({ entries: { ...state.entries, [key]: entry } })),
}));

export function codeReviewKey(projectId: string, scopeKey: string): string {
  return `${projectId}\0${scopeKey}`;
}

const EMPTY_ENTRY: CodeReviewEntry = {
  status: "idle",
  result: null,
  error: null,
  progress: null,
};

function patchEntry(key: string, patch: Partial<CodeReviewEntry>): void {
  const store = useCodeReviewStore.getState();
  store.setEntry(key, { ...(store.entries[key] ?? EMPTY_ENTRY), ...patch });
}

function createInitialProgress(label: string, now: number): CodeReviewProgress {
  return {
    phase: "collecting",
    phaseLabel: "COLLECTING SCOPE",
    detail: `Gathering diff and verification evidence for ${label}…`,
    startedAt: now,
    lastEventAt: now,
    fileCount: 0,
    turns: 0,
    toolCalls: 0,
    activeTools: 0,
    readFiles: [],
    outputChars: 0,
    inputTokens: 0,
    outputTokens: 0,
    activities: [],
  };
}

function snapshotProgress(progress: CodeReviewProgress): CodeReviewProgress {
  return {
    ...progress,
    readFiles: [...progress.readFiles],
    activities: progress.activities.map((item) => ({ ...item })),
  };
}

function upsertActivity(
  activities: CodeReviewActivityItem[],
  next: CodeReviewActivityItem,
): CodeReviewActivityItem[] {
  const index = activities.findIndex((item) => item.id === next.id);
  const updated =
    index >= 0
      ? activities.map((item, i) => (i === index ? next : item))
      : [...activities, next];
  return updated.length > MAX_ACTIVITY_ITEMS
    ? updated.slice(updated.length - MAX_ACTIVITY_ITEMS)
    : updated;
}

function formatActivityDetail(name: string, summary: string): string {
  const cleanSummary = summary.trim();
  return cleanSummary ? `${name}: ${cleanSummary}` : `Running ${name}…`;
}

export function cancelCodeReview(
  service: AppService,
  projectId: string,
  scopeKey: string,
): void {
  const key = codeReviewKey(projectId, scopeKey);
  const active = activeReviews.get(key);
  if (!active) return;
  activeReviews.delete(key);
  active.abort("Code review was cancelled.");
  void service.stopRookAsk(active.sessionId).catch(() => undefined);
  const current = useCodeReviewStore.getState().entries[key];
  patchEntry(key, {
    status: current?.result ? "ready" : "idle",
    error: null,
    progress: null,
  });
}

export async function runCodeReview(options: {
  service: AppService;
  projectId: string;
  scopeKey: string;
  label: string;
  collect: () => Promise<CodeReviewChangeset>;
  executions?: readonly ExecutionRecord[];
  impactReport?: WorkspaceImpactReport;
  receipt?: RookTaskReceiptSummary | null;
  worktreePath?: string;
  modelOverride?: { provider: string; id: string } | null;
}): Promise<CodeReviewResult | null> {
  const {
    service,
    projectId,
    scopeKey,
    label,
    collect,
    executions,
    impactReport,
    receipt,
    worktreePath,
    modelOverride,
  } = options;
  const key = codeReviewKey(projectId, scopeKey);
  if (activeReviews.has(key)) return null;

  const sessionId = crypto.randomUUID().replaceAll("-", "");
  const run: ActiveReview = { sessionId, abort: () => undefined };
  activeReviews.set(key, run);
  const isCurrent = () => activeReviews.get(key) === run;
  const update = (patch: Partial<CodeReviewEntry>) => {
    if (isCurrent()) patchEntry(key, patch);
  };

  const activeProject = useWorkspaceStore.getState().activeProject;
  const projectPath =
    worktreePath ??
    (activeProject?.id === projectId ? activeProject.path : undefined);
  const progress = createInitialProgress(label, Date.now());
  const emitProgress = (
    phase: CodeReviewPhase,
    phaseLabel: string,
    detail: string,
    now = Date.now(),
  ) => {
    progress.phase = phase;
    progress.phaseLabel = phaseLabel;
    progress.detail = detail;
    progress.lastEventAt = now;
    update({ progress: snapshotProgress(progress) });
  };

  let unlisten: (() => void) | undefined;
  patchEntry(key, {
    status: "collecting",
    error: null,
    progress: snapshotProgress(progress),
  });

  try {
    const rawChangeset = await collect();
    if (!isCurrent()) return null;
    if (
      rawChangeset.fileCount === 0 &&
      rawChangeset.omittedPaths.length === 0
    ) {
      throw new Error("No text changes to review in this scope.");
    }
    const workspaceDigest = rawChangeset.sourceDigest;
    const checkSections = [
      rawChangeset.checksSummary,
      executions
        ? formatExecutionChecksSummary(executions, workspaceDigest)
        : undefined,
      formatReceiptChecksSummary(receipt),
    ].filter((section): section is string => Boolean(section));
    const checksSummary = checkSections.length
      ? checkSections.join("\n")
      : undefined;
    const impactSummary =
      rawChangeset.impactSummary ?? formatImpactSummary(impactReport);
    const changeset: CodeReviewChangeset = {
      ...rawChangeset,
      ...(checksSummary ? { checksSummary } : {}),
      ...(impactSummary ? { impactSummary } : {}),
    };

    progress.fileCount = changeset.fileCount;
    emitProgress(
      "starting",
      "BOOTING ROOK",
      `Collected ${changeset.fileCount} changed file${changeset.fileCount === 1 ? "" : "s"}. Starting read-only reviewer session…`,
    );

    const init = await service.startRookAsk(sessionId, projectId, {
      ephemeral: true,
      ...(worktreePath ? { worktreePath } : {}),
    });
    if (!isCurrent()) return null;
    const rookState = useRookStore.getState();
    const providers =
      rookState.providers.length > 0 ? rookState.providers : init.providers;
    let availableModels = rookState.models;
    let catalogCurrent: RookModel | null = null;
    if (
      (availableModels.length === 0 ||
        (!rookState.currentModel && !init.currentModel)) &&
      init.capabilities.modelCatalog === true
    ) {
      emitProgress(
        "starting",
        "BOOTING ROOK",
        "Fetching configured model catalog…",
      );
      const catalog = await service.listRookModels(sessionId).catch(() => null);
      if (!isCurrent()) return null;
      availableModels = catalog?.models ?? availableModels;
      catalogCurrent = catalog?.currentModel ?? null;
    }
    const overrideMatch = modelOverride
      ? (availableModels.find(
          (candidate) =>
            candidate.provider === modelOverride.provider &&
            candidate.id === modelOverride.id,
        ) ?? {
          provider: modelOverride.provider,
          id: modelOverride.id,
          name: `${modelOverride.provider}/${modelOverride.id}`,
        })
      : null;
    const model =
      overrideMatch ??
      rookState.currentModel ??
      init.currentModel ??
      catalogCurrent ??
      null;
    const modelError = validateDiffLensModel(model, providers);
    if (modelError) throw new Error(modelError.message);
    if (
      model &&
      (init.currentModel?.provider !== model.provider ||
        init.currentModel?.id !== model.id)
    ) {
      emitProgress(
        "starting",
        "BOOTING ROOK",
        `Binding reviewer model ${model.name}…`,
      );
      await service.selectRookModel(sessionId, model);
      if (!isCurrent()) return null;
    }

    const prompt = buildCodeReviewPrompt(
      changeset.resolvedLabel ?? label,
      changeset,
    );
    progress.phase = "thinking";
    progress.phaseLabel = "WAITING FOR MODEL";
    progress.detail = `Prompting ${model?.name ?? "Rook"} with ${changeset.fileCount} changed file${changeset.fileCount === 1 ? "" : "s"}…`;
    progress.lastEventAt = Date.now();
    update({
      status: "running",
      progress: snapshotProgress(progress),
    });

    const { fullReply, lastTurnReply, streamError } = await new Promise<{
      fullReply: string;
      lastTurnReply: string;
      streamError?: string;
    }>((resolve, reject) => {
      let buffer = "";
      let lastTurnReply = "";
      let activeTextStart = 0;
      let streamError: string | undefined;
      let done = false;
      let streamFlushTimer: number | undefined;

      const clearStreamFlush = () => {
        if (streamFlushTimer !== undefined) {
          window.clearTimeout(streamFlushTimer);
          streamFlushTimer = undefined;
        }
      };
      const flushProgressNow = () => {
        clearStreamFlush();
        update({ progress: snapshotProgress(progress) });
      };
      const scheduleProgressFlush = () => {
        if (streamFlushTimer !== undefined) return;
        streamFlushTimer = window.setTimeout(() => {
          streamFlushTimer = undefined;
          update({ progress: snapshotProgress(progress) });
        }, STREAM_THROTTLE_MS);
      };

      const finish = (settle: () => void) => {
        if (done) return;
        done = true;
        clearStreamFlush();
        window.clearTimeout(timer);
        settle();
      };
      const settleRun = () =>
        finish(() => {
          // If Rook recovered from a non-fatal tool error and produced output, let the parser validate it.
          if (streamError && !buffer.trim() && !lastTurnReply.trim()) {
            reject(new Error(streamError));
            return;
          }
          resolve({ fullReply: buffer, lastTurnReply, streamError });
        });
      const timer = window.setTimeout(
        () =>
          finish(() =>
            reject(new Error("Rook did not finish the review in time.")),
          ),
        REVIEW_TIMEOUT_MS,
      );
      run.abort = (message) => finish(() => reject(new Error(message)));

      const recordDrafting = (
        chars: number,
        now: number,
        immediate = false,
      ) => {
        progress.outputChars = chars;
        progress.phase = "drafting";
        progress.phaseLabel = "WRITING VERDICT";
        progress.detail = `Streaming structured review (${chars.toLocaleString()} chars)…`;
        progress.lastEventAt = now;
        if (immediate) {
          flushProgressNow();
        } else {
          scheduleProgressFlush();
        }
      };

      const handle = (event: RookEvent) => {
        if (event.sessionId !== sessionId || done) return;
        const method = event.message.method;
        const params = event.message.params as
          | Record<string, unknown>
          | undefined;
        if (method === "session/request_permission") {
          const requestId = extractRookPermissionRequestId(event.message);
          if (requestId) {
            void service
              .respondRookPermission(sessionId, requestId, "deny")
              .catch(() => undefined);
          }
          return;
        }
        const now = Date.now();
        const agentEvent = params?.event as Record<string, unknown> | undefined;
        if (method === "session/update" && agentEvent) {
          if (agentEvent.type === "model_request_started") {
            activeTextStart = buffer.length;
            lastTurnReply = "";
            progress.turns += 1;
            progress.phase = "thinking";
            progress.phaseLabel =
              progress.turns === 1
                ? "ANALYZING DIFF"
                : `SYNTHESIZING (TURN ${progress.turns})`;
            progress.detail =
              progress.turns === 1
                ? "Model reading diff and choosing files to inspect…"
                : `Reviewing gathered evidence on turn ${progress.turns}…`;
            progress.lastEventAt = now;
            flushProgressNow();
          } else if (
            agentEvent.type === "tool_started" &&
            typeof agentEvent.id === "string" &&
            typeof agentEvent.name === "string"
          ) {
            const summary =
              typeof agentEvent.summary === "string"
                ? agentEvent.summary
                : agentEvent.name;
            progress.toolCalls += 1;
            progress.activeTools += 1;
            const readPath = extractReadFileFromToolSummary(
              agentEvent.name,
              summary,
              projectPath,
            );
            if (readPath && !progress.readFiles.includes(readPath)) {
              progress.readFiles.push(readPath);
            }
            progress.activities = upsertActivity(progress.activities, {
              id: agentEvent.id,
              kind: "tool",
              name: agentEvent.name,
              summary,
              status: "running",
              startedAt: now,
            });
            progress.phase = "tooling";
            progress.phaseLabel = `INSPECTING CODE (${progress.toolCalls})`;
            progress.detail = formatActivityDetail(agentEvent.name, summary);
            progress.lastEventAt = now;
            flushProgressNow();
          } else if (
            agentEvent.type === "tool_finished" &&
            typeof agentEvent.id === "string" &&
            (agentEvent.status === "ok" || agentEvent.status === "error")
          ) {
            progress.activeTools = Math.max(0, progress.activeTools - 1);
            const existing = progress.activities.find(
              (item) => item.id === agentEvent.id,
            );
            if (existing) {
              const durationMs =
                typeof agentEvent.durationMs === "number"
                  ? agentEvent.durationMs
                  : Math.max(0, now - existing.startedAt);
              progress.activities = upsertActivity(progress.activities, {
                ...existing,
                status: agentEvent.status,
                durationMs,
              });
            }
            const nextRunning = [...progress.activities]
              .reverse()
              .find((item) => item.status === "running");
            if (nextRunning) {
              progress.phase = "tooling";
              progress.phaseLabel = `INSPECTING CODE (${progress.toolCalls})`;
              progress.detail = formatActivityDetail(
                nextRunning.name,
                nextRunning.summary,
              );
            } else {
              progress.phase = "thinking";
              progress.phaseLabel =
                progress.turns > 0
                  ? `SYNTHESIZING (TURN ${progress.turns})`
                  : "ANALYZING DIFF";
              progress.detail = "Processing tool results…";
            }
            progress.lastEventAt = now;
            flushProgressNow();
          } else if (
            agentEvent.type === "subagent_started" &&
            typeof agentEvent.id === "string" &&
            typeof agentEvent.name === "string"
          ) {
            const task =
              typeof agentEvent.task === "string"
                ? agentEvent.task
                : agentEvent.name;
            progress.activities = upsertActivity(progress.activities, {
              id: `subagent:${agentEvent.id}`,
              kind: "subagent",
              name: `agent:${agentEvent.name}`,
              summary: task,
              status: "running",
              startedAt: now,
            });
            progress.detail = `Subagent ${agentEvent.name}: ${task}`;
            progress.lastEventAt = now;
            flushProgressNow();
          } else if (
            agentEvent.type === "subagent_finished" &&
            typeof agentEvent.id === "string"
          ) {
            const existing = progress.activities.find(
              (item) => item.id === `subagent:${agentEvent.id}`,
            );
            if (existing) {
              progress.activities = upsertActivity(progress.activities, {
                ...existing,
                status: agentEvent.status === "ok" ? "ok" : "error",
                durationMs:
                  typeof agentEvent.durationMs === "number"
                    ? agentEvent.durationMs
                    : Math.max(0, now - existing.startedAt),
              });
            }
            progress.lastEventAt = now;
            flushProgressNow();
          } else if (agentEvent.type === "compaction") {
            const id = `compaction:${String(agentEvent.reason ?? "auto")}`;
            if (agentEvent.phase === "start") {
              progress.activities = upsertActivity(progress.activities, {
                id,
                kind: "compaction",
                name: "compact",
                summary: "Compacting review context window",
                status: "running",
                startedAt: now,
              });
              progress.phase = "compacting";
              progress.phaseLabel = "COMPACTING CONTEXT";
              progress.detail = "Summarizing earlier turns to continue…";
            } else {
              const existing = progress.activities.find((i) => i.id === id);
              if (existing) {
                progress.activities = upsertActivity(progress.activities, {
                  ...existing,
                  status: typeof agentEvent.error === "string" ? "error" : "ok",
                  durationMs: Math.max(0, now - existing.startedAt),
                });
              }
              progress.phase = "thinking";
              progress.phaseLabel =
                progress.turns > 0
                  ? `SYNTHESIZING (TURN ${progress.turns})`
                  : "ANALYZING DIFF";
              progress.detail = "Resuming inspection after compaction…";
            }
            progress.lastEventAt = now;
            flushProgressNow();
          } else if (agentEvent.type === "usage") {
            if (typeof agentEvent.inputTokens === "number") {
              progress.inputTokens += agentEvent.inputTokens;
            }
            if (typeof agentEvent.outputTokens === "number") {
              progress.outputTokens += agentEvent.outputTokens;
            }
            progress.lastEventAt = now;
            flushProgressNow();
          } else if (
            agentEvent.type === "text_delta" &&
            typeof agentEvent.text === "string"
          ) {
            buffer =
              buffer.length === activeTextStart
                ? joinRookTurnText(buffer, agentEvent.text)
                : buffer + agentEvent.text;
            lastTurnReply += agentEvent.text;
            recordDrafting(lastTurnReply.length, now);
          } else if (
            agentEvent.type === "message_complete" &&
            typeof agentEvent.text === "string"
          ) {
            buffer = joinRookTurnText(
              buffer.slice(0, activeTextStart),
              agentEvent.text,
            );
            lastTurnReply = agentEvent.text;
            recordDrafting(agentEvent.text.length, now, true);
          } else if (
            agentEvent.type === "error" &&
            typeof agentEvent.message === "string"
          ) {
            streamError = agentEvent.message;
          } else if (agentEvent.type === "run_settled") {
            settleRun();
          }
          return;
        }
        if (
          method === "session/message_delta" &&
          typeof params?.delta === "string"
        ) {
          buffer += params.delta;
          lastTurnReply += params.delta;
          recordDrafting(lastTurnReply.length, now);
        } else if (
          method === "session/message_end" &&
          typeof params?.text === "string"
        ) {
          buffer = params.text;
          lastTurnReply = params.text;
          recordDrafting(params.text.length, now, true);
        } else if (method === "session/run_settled") {
          settleRun();
        }
      };

      void service
        .listenRook(handle)
        .then((stop) => {
          unlisten = stop;
          if (done) {
            stop();
            return undefined;
          }
          return service.promptRookAsk(sessionId, prompt);
        })
        .catch((cause: unknown) =>
          finish(() =>
            reject(
              cause instanceof Error ? cause : new Error("Code review failed."),
            ),
          ),
        );
    });

    if (!isCurrent()) return null;
    emitProgress(
      "parsing",
      "VERIFYING VERDICT",
      "Validating structured verdict, defects, and evidence…",
    );
    const parts = (() => {
      if (lastTurnReply.trim()) {
        try {
          return parseCodeReviewResponse(lastTurnReply);
        } catch {
          // Fall back to full transcript buffer if the final JSON spanned turns.
        }
      }
      try {
        return parseCodeReviewResponse(fullReply);
      } catch (parseError) {
        if (streamError) throw new Error(streamError);
        throw parseError;
      }
    })();
    const result: CodeReviewResult = {
      ...parts,
      modelName: model?.name ?? null,
      fileCount: changeset.fileCount,
      omittedPaths: changeset.omittedPaths,
      createdAt: Date.now(),
    };
    progress.activeTools = 0;
    progress.phase = "done";
    progress.phaseLabel = "COMPLETE";
    progress.detail = `Reviewed ${changeset.fileCount} changed file${changeset.fileCount === 1 ? "" : "s"}.`;
    progress.lastEventAt = Date.now();
    update({
      status: "ready",
      error: null,
      result,
      progress: snapshotProgress(progress),
    });
    return result;
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Code review failed.";
    const now = Date.now();
    progress.activeTools = 0;
    progress.activities = progress.activities.map((item) =>
      item.status === "running"
        ? {
            ...item,
            status: "error",
            durationMs: Math.max(0, now - item.startedAt),
          }
        : item,
    );
    progress.phase = "error";
    progress.phaseLabel = "FAILED";
    progress.detail = message;
    progress.lastEventAt = now;
    update({
      status: "error",
      error: message,
      progress: snapshotProgress(progress),
    });
    return null;
  } finally {
    unlisten?.();
    if (isCurrent()) activeReviews.delete(key);
    void service.stopRookAsk(sessionId).catch(() => undefined);
  }
}
