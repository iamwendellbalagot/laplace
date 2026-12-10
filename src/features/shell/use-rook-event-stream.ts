import { useEffect, useRef, type MutableRefObject } from "react";
import type { AppService } from "../../services/app-service";
import type {
  RookEvent,
  RookMode,
  RookTodoItem,
} from "../../services/contracts";
import { useAppStore } from "../../state/app-store";
import {
  hasParkedRookEvents,
  parkRookEvent,
  routeRookEvent,
  takeParkedRookEvents,
  useRookStore,
  type RookChatMessage,
} from "../../state/rook-store";
import { useWorkspaceStore } from "../../state/workspace-store";
import { isMutatingRookTool } from "../editor/workspace-sync";
import { triggerTurnInterrogation } from "../review/post-build-interrogation";
import {
  appendSegmentTextDelta,
  completeSegmentText,
  extractReadFileFromToolSummary,
  extractTouchedFileFromToolSummary,
  finishSegmentTool,
  joinRookTurnText,
  nextSegmentTextStart,
  parseTaskReceiptSummary,
  pickRookToolDetails,
  upsertSegmentTool,
} from "../rook/rook-markdown";

interface UseRookEventStreamOptions {
  service: AppService;
  browserPreview: boolean;
  activeProjectPath?: string;
  activeProjectIsGit?: boolean;
  rookProjectIdRef: MutableRefObject<string | undefined>;
  rookModeRef: MutableRefObject<RookMode>;
  rookToolNamesRef: MutableRefObject<Map<string, string>>;
  rookToolStartsRef: MutableRefObject<Map<string, number>>;
  syncWorkspaceFromDisk: (projectId: string) => Promise<void>;
}

let flushActiveRookTextDeltas: (() => void) | undefined;

/** Applies any buffered text deltas before the active project's chat is parked. */
export function flushPendingRookTextDeltas(): void {
  flushActiveRookTextDeltas?.();
}

export function useRookEventStream(options: UseRookEventStreamOptions) {
  const {
    service,
    browserPreview,
    rookProjectIdRef,
    rookModeRef,
    rookToolNamesRef,
    rookToolStartsRef,
  } = options;
  const rookSession = useRookStore((s) => s.session);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const handleRef = useRef<((event: RookEvent) => void) | undefined>(undefined);

  useEffect(() => {
    if (browserPreview) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    let syncTimer: ReturnType<typeof setTimeout> | undefined;
    /** Coalesces rapid mid-run edits into one disk scan; run_settled flushes immediately. */
    const scheduleWorkspaceSync = (projectId: string) => {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        void optionsRef.current.syncWorkspaceFromDisk(projectId);
      }, 500);
    };

    const updateAssistant = (
      runId: string | undefined,
      update: (msg: RookChatMessage) => RookChatMessage,
    ) => {
      useRookStore.getState().setMessages((items) => {
        let index = items.length - 1;
        while (
          index >= 0 &&
          (items[index].role !== "assistant" ||
            (runId && items[index].runId !== runId))
        ) {
          index--;
        }
        if (index < 0) {
          return [...items, update({ role: "assistant", text: "", runId })];
        }
        const next = [...items];
        next[index] = update(next[index]);
        return next;
      });
    };

    let pendingTextDelta: { runId: string | undefined; text: string } | null =
      null;
    let textDeltaFrame: number | undefined;
    const flushTextDelta = () => {
      if (textDeltaFrame !== undefined) {
        window.cancelAnimationFrame(textDeltaFrame);
        textDeltaFrame = undefined;
      }
      const delta = pendingTextDelta;
      pendingTextDelta = null;
      if (!delta) return;
      updateAssistant(delta.runId, (message) => {
        const currentText = message.text ?? "";
        const start = message.activeTextStart ?? currentText.length;
        return {
          ...message,
          text:
            currentText.length === start
              ? joinRookTurnText(currentText, delta.text)
              : currentText + delta.text,
          segments: appendSegmentTextDelta(
            message.segments,
            delta.text,
            message.activeSegmentTextStart,
          ),
        };
      });
    };

    const handle = (event: RookEvent) => {
      const rookSession = event.sessionId;
      const { activeProjectPath, activeProjectIsGit, syncWorkspaceFromDisk } =
        optionsRef.current;
      const store = useRookStore.getState();
      const rookSessionStorage = store.sessionStorage;
      const params = event.message.params as
        | Record<string, unknown>
        | undefined;
      const agentEvent = params?.event as Record<string, unknown> | undefined;
      const runId =
        typeof params?.runId === "string" ? params.runId : undefined;
      if (
        runId &&
        agentEvent?.type !== "run_settled" &&
        agentEvent?.type !== "task_receipt"
      ) {
        store.setRunId(runId);
        store.setPromptPending(false);
      }

      if (
        agentEvent?.type === "text_delta" &&
        typeof agentEvent.text === "string"
      ) {
        if (pendingTextDelta && pendingTextDelta.runId !== runId)
          flushTextDelta();
        pendingTextDelta = {
          runId,
          text: (pendingTextDelta?.text ?? "") + agentEvent.text,
        };
        textDeltaFrame ??= window.requestAnimationFrame(flushTextDelta);
        return;
      }
      flushTextDelta();

      if (agentEvent?.type === "model_request_started") {
        store.setError(undefined);
        store.setMessages((items) => {
          if (
            items.some(
              (message) =>
                message.role === "assistant" && message.runId === runId,
            )
          ) {
            return items.map((m) =>
              m.role === "assistant" && m.runId === runId
                ? {
                    ...m,
                    activeTextStart: (m.text ?? "").length,
                    activeSegmentTextStart: nextSegmentTextStart(m.segments),
                  }
                : m,
            );
          }
          const pendingPlan = store.pendingPlanTurn;
          if (pendingPlan) {
            store.setPendingPlanTurn(null);
          }
          return [
            ...items,
            {
              role: "assistant",
              text: "",
              runId,
              mode: rookModeRef.current,
              tools: [],
              segments: [],
              touchedFiles: [],
              activeTextStart: 0,
              activeSegmentTextStart: 0,
              planOnly: Boolean(pendingPlan),
              planOriginalPrompt: pendingPlan?.prompt,
              planOriginalContext: pendingPlan?.context,
              stats: {
                startedAt: Date.now(),
                model: store.currentModel?.name,
              },
            },
          ];
        });
      } else if (
        agentEvent?.type === "tool_started" &&
        typeof agentEvent.id === "string" &&
        typeof agentEvent.name === "string" &&
        typeof agentEvent.summary === "string"
      ) {
        rookToolNamesRef.current.set(agentEvent.id, agentEvent.name);
        const startedAt = Date.now();
        rookToolStartsRef.current.set(agentEvent.id, startedAt);
        const startedTool = {
          ...pickRookToolDetails(agentEvent),
          id: agentEvent.id as string,
          name: agentEvent.name as string,
          summary: agentEvent.summary as string,
          status: "running" as const,
          startedAt,
        };
        updateAssistant(runId, (message) => ({
          ...message,
          tools: [
            ...(message.tools ?? []).filter(
              (tool) => tool.id !== agentEvent.id,
            ),
            startedTool,
          ],
          segments: upsertSegmentTool(message.segments, startedTool),
        }));
      } else if (
        agentEvent?.type === "tool_finished" &&
        typeof agentEvent.id === "string" &&
        (agentEvent.status === "ok" || agentEvent.status === "error")
      ) {
        const toolName = rookToolNamesRef.current.get(agentEvent.id);
        rookToolNamesRef.current.delete(agentEvent.id);
        const toolStartedAt = rookToolStartsRef.current.get(agentEvent.id);
        rookToolStartsRef.current.delete(agentEvent.id);
        const toolWallMs =
          toolStartedAt === undefined ? 0 : Date.now() - toolStartedAt;
        const finishDetails = pickRookToolDetails(agentEvent);
        updateAssistant(runId, (message) => {
          const matchedTool = (message.tools ?? []).find(
            (tool) => tool.id === agentEvent.id,
          );
          const readPath =
            agentEvent.status === "ok" && toolName && matchedTool
              ? extractReadFileFromToolSummary(
                  toolName,
                  matchedTool.summary,
                  activeProjectPath,
                )
              : null;
          const readFiles = readPath
            ? Array.from(new Set([...(message.readFiles ?? []), readPath]))
            : message.readFiles;
          const touchedPath =
            agentEvent.status === "ok" &&
            rookModeRef.current === "build" &&
            toolName &&
            matchedTool
              ? extractTouchedFileFromToolSummary(
                  toolName,
                  matchedTool.summary,
                  activeProjectPath,
                )
              : null;
          const touchedFiles = touchedPath
            ? Array.from(
                new Set([...(message.touchedFiles ?? []), touchedPath]),
              )
            : message.touchedFiles;
          const nextStatus = agentEvent.status as "ok" | "error";
          return {
            ...message,
            readFiles,
            touchedFiles,
            stats: message.stats
              ? {
                  ...message.stats,
                  toolMs: (message.stats.toolMs ?? 0) + toolWallMs,
                }
              : message.stats,
            tools: (message.tools ?? []).map((tool) =>
              tool.id === agentEvent.id
                ? { ...tool, ...finishDetails, status: nextStatus }
                : tool,
            ),
            segments: finishSegmentTool(
              message.segments,
              agentEvent.id as string,
              nextStatus,
              finishDetails,
            ),
          };
        });
        if (
          rookModeRef.current === "build" &&
          toolName &&
          isMutatingRookTool(toolName) &&
          rookProjectIdRef.current
        ) {
          scheduleWorkspaceSync(rookProjectIdRef.current);
        }
      } else if (
        agentEvent?.type === "message_complete" &&
        typeof agentEvent.text === "string"
      ) {
        updateAssistant(runId, (message) => {
          const currentText = message.text ?? "";
          return {
            ...message,
            text: joinRookTurnText(
              currentText.slice(
                0,
                message.activeTextStart ?? currentText.length,
              ),
              agentEvent.text as string,
            ),
            segments: completeSegmentText(
              message.segments,
              agentEvent.text as string,
              message.activeSegmentTextStart,
            ),
            activeTextStart: undefined,
            activeSegmentTextStart: undefined,
            stopReason:
              typeof agentEvent.stopReason === "string"
                ? agentEvent.stopReason
                : undefined,
            incomplete: false,
          };
        });
      } else if (
        agentEvent?.type === "error" &&
        typeof agentEvent.message === "string"
      ) {
        store.setError(agentEvent.message);
        store.setPromptPending(false);
      } else if (agentEvent?.type === "compaction") {
        if (agentEvent.phase === "start") {
          store.setCompacting(
            agentEvent.reason === "manual" ? "manual" : "auto",
          );
        } else if (agentEvent.willRetry === true) {
          store.setCompacting("retrying");
        } else {
          store.setCompacting(null);
          if (
            agentEvent.reason !== "manual" &&
            typeof agentEvent.error === "string"
          ) {
            store.setError(`Automatic compaction failed: ${agentEvent.error}`);
          }
        }
      } else if (
        agentEvent?.type === "todo_updated" &&
        Array.isArray(agentEvent.tasks)
      ) {
        store.setTodos(agentEvent.tasks as RookTodoItem[]);
      } else if (agentEvent?.type === "context_usage" && agentEvent.usage) {
        store.setContextUsage(
          agentEvent.usage as {
            tokens?: number | null;
            contextWindow?: number;
            percent?: number | null;
          },
        );
      } else if (agentEvent?.type === "usage") {
        const inputTokens =
          typeof agentEvent.inputTokens === "number"
            ? agentEvent.inputTokens
            : 0;
        const outputTokens =
          typeof agentEvent.outputTokens === "number"
            ? agentEvent.outputTokens
            : 0;
        const cacheReadTokens =
          typeof agentEvent.cacheReadTokens === "number"
            ? agentEvent.cacheReadTokens
            : 0;
        const cacheWriteTokens =
          typeof agentEvent.cacheWriteTokens === "number"
            ? agentEvent.cacheWriteTokens
            : 0;
        updateAssistant(runId, (message) => {
          const stats = message.stats ?? {
            startedAt: Date.now(),
            model: store.currentModel?.name,
          };
          return {
            ...message,
            stats: {
              ...stats,
              inputTokens: (stats.inputTokens ?? 0) + inputTokens,
              outputTokens: (stats.outputTokens ?? 0) + outputTokens,
              ...(cacheReadTokens > 0 || stats.cacheReadTokens !== undefined
                ? {
                    cacheReadTokens:
                      (stats.cacheReadTokens ?? 0) + cacheReadTokens,
                  }
                : {}),
              ...(cacheWriteTokens > 0 || stats.cacheWriteTokens !== undefined
                ? {
                    cacheWriteTokens:
                      (stats.cacheWriteTokens ?? 0) + cacheWriteTokens,
                  }
                : {}),
            },
          };
        });
      } else if (agentEvent?.type === "run_settled") {
        const wasCancelled = agentEvent.aborted === true || store.cancelling;
        store.setCancelling(false);
        const usage = store.contextUsage;
        const telemetry = agentEvent.telemetry as
          | { turns?: number; toolErrors?: number; toolMs?: number }
          | undefined;
        updateAssistant(runId, (message) => ({
          ...message,
          cancelled: wasCancelled ? true : message.cancelled,
          incomplete:
            !wasCancelled &&
            (message.stopReason === "toolUse" ||
              message.stopReason === "length" ||
              (rookModeRef.current === "build" &&
                store.todos.some((todo) => todo.status !== "completed"))),
          stats:
            message.stats && message.stats.elapsedMs === undefined
              ? {
                  ...message.stats,
                  elapsedMs: Date.now() - message.stats.startedAt,
                  turns: telemetry?.turns ?? message.stats.turns,
                  toolErrors: telemetry?.toolErrors,
                  toolMs: telemetry?.toolMs ?? message.stats.toolMs,
                  contextTokens: usage?.tokens ?? null,
                  contextWindow: usage?.contextWindow,
                  contextPercent:
                    typeof usage?.percent === "number" ? usage.percent : null,
                }
              : message.stats,
        }));
        store.setRunId(undefined);
        store.setPromptPending(false);
        store.setQueueHeld(wasCancelled && store.queuedPrompts.length > 0);
        if (rookModeRef.current === "build" && rookProjectIdRef.current) {
          const projectId = rookProjectIdRef.current;
          clearTimeout(syncTimer);
          const currentBatch = useRookStore.getState().securityBatch;
          if (
            currentBatch &&
            currentBatch.status === "running" &&
            currentBatch.projectId === projectId
          ) {
            useRookStore.getState().setSecurityBatch({
              ...currentBatch,
              status: "settled",
              runId: runId ?? currentBatch.runId,
            });
          }
          const currentQualityBatch = useRookStore.getState().qualityBatch;
          if (
            currentQualityBatch &&
            currentQualityBatch.status === "running" &&
            currentQualityBatch.projectId === projectId
          ) {
            useRookStore.getState().setQualityBatch({
              ...currentQualityBatch,
              status: "settled",
              rookRunId: runId ?? currentQualityBatch.rookRunId,
            });
          }
          const activeWt =
            store.buildTarget === "worktree" ? store.activeWorktree : null;
          if (activeWt) {
            void service
              .inspectWorktreeExperiment(projectId, activeWt.path)
              .then((snap) => {
                useRookStore.getState().setWorktreeSnapshot(snap);
                const changedPaths = snap.files.map((item) => item.path);
                if (changedPaths.length > 0 && runId) {
                  updateAssistant(runId, (message) => ({
                    ...message,
                    touchedFiles: Array.from(
                      new Set([
                        ...(message.touchedFiles ?? []),
                        ...changedPaths,
                      ]),
                    ),
                  }));
                }
              })
              .catch(() => undefined);
          } else {
            void syncWorkspaceFromDisk(projectId);
            if (activeProjectIsGit) {
              void service
                .getWorkspaceReview(projectId)
                .then((review) => {
                  if (review.changedSinceCheckpoint.length > 0 && runId) {
                    updateAssistant(runId, (message) => ({
                      ...message,
                      touchedFiles: Array.from(
                        new Set([
                          ...(message.touchedFiles ?? []),
                          ...review.changedSinceCheckpoint,
                        ]),
                      ),
                    }));
                  }
                })
                .catch(() => undefined);
            }
          }
        }
        if (rookSessionStorage) {
          void service
            .listRookSessions(rookSession)
            .then((list) => useRookStore.getState().setSessions(list))
            .catch(() => undefined);
        }
      } else if (
        agentEvent?.type === "subagent_started" &&
        typeof agentEvent.id === "string" &&
        typeof agentEvent.name === "string"
      ) {
        const taskText =
          typeof agentEvent.task === "string" ? agentEvent.task : "";
        const subagentRow = {
          id: agentEvent.id,
          name: agentEvent.name,
          summary: taskText,
          status: "running" as const,
          isSubagent: true,
          detail: taskText,
        };
        updateAssistant(runId, (message) => ({
          ...message,
          tools: [
            ...(message.tools ?? []).filter((t) => t.id !== agentEvent.id),
            subagentRow,
          ],
          segments: upsertSegmentTool(message.segments, subagentRow),
        }));
      } else if (
        agentEvent?.type === "subagent_finished" &&
        typeof agentEvent.id === "string"
      ) {
        const nextStatus: "ok" | "error" =
          agentEvent.status === "ok" ? "ok" : "error";
        const finishDetails = {
          ...(typeof agentEvent.durationMs === "number"
            ? { durationMs: agentEvent.durationMs }
            : {}),
          ...(typeof agentEvent.summary === "string"
            ? { output: agentEvent.summary }
            : {}),
          ...(typeof agentEvent.error === "string"
            ? { error: agentEvent.error }
            : agentEvent.status === "cancelled"
              ? { error: "Subagent cancelled." }
              : {}),
        };
        updateAssistant(runId, (message) => ({
          ...message,
          tools: (message.tools ?? []).map((t) =>
            t.id === agentEvent.id
              ? { ...t, ...finishDetails, status: nextStatus }
              : t,
          ),
          segments: finishSegmentTool(
            message.segments,
            agentEvent.id as string,
            nextStatus,
            finishDetails,
          ),
        }));
      } else if (agentEvent?.type === "task_receipt") {
        const currentAttempt = useRookStore.getState().autoFixNextAttempt;
        useRookStore.getState().setAutoFixNextAttempt(0);
        const receiptSummary = parseTaskReceiptSummary(agentEvent.summary);
        if (receiptSummary) {
          updateAssistant(runId, (message) => ({
            ...message,
            receipt: receiptSummary,
            incomplete:
              message.incomplete || Boolean(receiptSummary.incompleteNotice),
          }));
          const latestRook = useRookStore.getState();
          const currentProject = useWorkspaceStore.getState().activeProject;
          const autoEnabled =
            useAppStore.getState().preferences?.autoReviewAfterBuild === true;
          const targetMsg = runId
            ? latestRook.messages.find(
                (m) => m.role === "assistant" && m.runId === runId,
              )
            : undefined;
          const hasEdits =
            receiptSummary.editedFiles.length > 0 ||
            receiptSummary.unattributedFiles.length > 0;
          if (
            rookProjectIdRef.current &&
            currentProject?.isGitRepository &&
            rookModeRef.current === "build" &&
            autoEnabled &&
            receiptSummary.outcome === "finished" &&
            receiptSummary.verificationStatus !== "no_edits" &&
            hasEdits &&
            runId &&
            targetMsg &&
            !targetMsg.cancelled &&
            !targetMsg.planOnly &&
            !targetMsg.incomplete
          ) {
            const targetWorktree =
              latestRook.buildTarget === "worktree"
                ? latestRook.activeWorktree
                : null;
            void triggerTurnInterrogation({
              service,
              projectId: rookProjectIdRef.current,
              rookSession,
              messageRunId: runId,
              receipt: receiptSummary,
              worktree: targetWorktree,
              attempt: currentAttempt,
            });
          }
        }
      }
    };
    handleRef.current = handle;
    flushActiveRookTextDeltas = flushTextDelta;

    void service
      .listenRook((event) => {
        const route = routeRookEvent(
          event.sessionId,
          useRookStore.getState().session,
        );
        if (route === "handle") handle(event);
        else if (route === "park") parkRookEvent(event);
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      });
    return () => {
      disposed = true;
      handleRef.current = undefined;
      flushActiveRookTextDeltas = undefined;
      if (textDeltaFrame !== undefined)
        window.cancelAnimationFrame(textDeltaFrame);
      pendingTextDelta = null;
      clearTimeout(syncTimer);
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserPreview, service]);

  useEffect(() => {
    if (!rookSession || !hasParkedRookEvents(rookSession)) return;
    for (const event of takeParkedRookEvents(rookSession)) {
      handleRef.current?.(event);
    }
  }, [rookSession]);
}
