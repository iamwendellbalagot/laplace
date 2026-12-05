import { create } from "zustand";
import type {
  ExecutionStatus,
  RookEvent,
  RookModel,
  RookTaskReceiptSummary,
  RookTodoItem,
  WorktreeExperimentSnapshot,
} from "../services/contracts";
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
} from "../features/rook/rook-markdown";
import type { RookChatMessage } from "./rook-store";

export const MAX_WORKTREE_WORKERS = 4;

export type WorktreeWorkerStatus =
  | "preparing"
  | "running"
  | "waiting_approval"
  | "settled"
  | "failed"
  | "cancelled";

export interface WorktreeWorkerSlot {
  id: string;
  projectId: string;
  label: string;
  branch: string;
  worktreePath: string;
  sessionId?: string;
  model: RookModel | null;
  status: WorktreeWorkerStatus;
  messages: RookChatMessage[];
  draft: string;
  runId?: string;
  promptPending: boolean;
  todos: RookTodoItem[];
  pendingPermission?: {
    permissionId: string;
    request: Record<string, unknown>;
  };
  receipt: RookTaskReceiptSummary | null;
  snapshot: WorktreeExperimentSnapshot | null;
  verification?: { status: ExecutionStatus; label: string } | null;
  error?: string;
  startedAt: number;
}

interface WorkerStoreState {
  workers: WorktreeWorkerSlot[];
  activeWorkerId: string | null;

  setActiveWorkerId: (workerId: string | null) => void;
  addWorker: (worker: WorktreeWorkerSlot) => boolean;
  hydrateRecoveredWorkers: (
    projectId: string,
    recovered: WorktreeWorkerSlot[],
  ) => void;
  updateWorker: (
    workerId: string,
    update: (worker: WorktreeWorkerSlot) => WorktreeWorkerSlot,
  ) => void;
  removeWorker: (workerId: string) => void;
  clearProjectWorkers: (projectId: string) => void;
  reset: () => void;
}

export const useWorkerStore = create<WorkerStoreState>((set) => ({
  workers: [],
  activeWorkerId: null,

  setActiveWorkerId: (activeWorkerId) => set({ activeWorkerId }),
  addWorker: (worker) => {
    let added = false;
    set((state) => {
      const projectWorkers = state.workers.filter(
        (item) => item.projectId === worker.projectId,
      );
      if (projectWorkers.length >= MAX_WORKTREE_WORKERS) return state;
      if (state.workers.some((item) => item.id === worker.id)) return state;
      added = true;
      return {
        workers: [...state.workers, worker],
        activeWorkerId: worker.id,
      };
    });
    return added;
  },
  hydrateRecoveredWorkers: (projectId, recovered) =>
    set((state) => {
      const existingIds = new Set(
        state.workers
          .filter((item) => item.projectId === projectId)
          .map((item) => item.id),
      );
      const room = Math.max(0, MAX_WORKTREE_WORKERS - existingIds.size);
      if (room === 0) return state;
      const toAdd = recovered
        .filter((item) => !existingIds.has(item.id))
        .slice(0, room);
      if (toAdd.length === 0) return state;
      return {
        workers: [...state.workers, ...toAdd],
      };
    }),
  updateWorker: (workerId, update) =>
    set((state) => ({
      workers: state.workers.map((item) =>
        item.id === workerId ? update(item) : item,
      ),
    })),
  removeWorker: (workerId) =>
    set((state) => ({
      workers: state.workers.filter((item) => item.id !== workerId),
      activeWorkerId:
        state.activeWorkerId === workerId ? null : state.activeWorkerId,
    })),
  clearProjectWorkers: (projectId) =>
    set((state) => {
      const remaining = state.workers.filter(
        (item) => item.projectId !== projectId,
      );
      const activeStillExists =
        state.activeWorkerId !== null &&
        remaining.some((item) => item.id === state.activeWorkerId);
      return {
        workers: remaining,
        activeWorkerId: activeStillExists ? state.activeWorkerId : null,
      };
    }),
  reset: () => set({ workers: [], activeWorkerId: null }),
}));

function updateAssistantMessage(
  messages: RookChatMessage[],
  runId: string | undefined,
  update: (msg: RookChatMessage) => RookChatMessage,
): RookChatMessage[] {
  let index = messages.length - 1;
  while (
    index >= 0 &&
    (messages[index]!.role !== "assistant" ||
      (runId && messages[index]!.runId !== runId))
  ) {
    index--;
  }
  if (index < 0) {
    return [...messages, update({ role: "assistant", text: "", runId })];
  }
  const next = [...messages];
  next[index] = update(next[index]!);
  return next;
}

/** Pure reducer applying a `RookEvent` to an isolated `WorktreeWorkerSlot`. */
export function applyRookEventToWorker(
  worker: WorktreeWorkerSlot,
  event: RookEvent,
): {
  worker: WorktreeWorkerSlot;
  settled?: { aborted: boolean };
} {
  const method = event.message.method;
  const params = event.message.params as Record<string, unknown> | undefined;

  if (method === "session/request_permission") {
    const permissionId =
      typeof params?.requestId === "string"
        ? params.requestId
        : typeof params?.id === "string"
          ? params.id
          : "";
    const req = (params?.request ?? params) as
      | Record<string, unknown>
      | undefined;
    if (!permissionId || !req) return { worker };
    return {
      worker: {
        ...worker,
        status: "waiting_approval",
        pendingPermission: { permissionId, request: req },
      },
    };
  }

  if (method !== "session/update") return { worker };
  const agentEvent = params?.event as Record<string, unknown> | undefined;
  if (!agentEvent) return { worker };
  const runId = typeof params?.runId === "string" ? params.runId : worker.runId;

  if (agentEvent.type === "text_delta" && typeof agentEvent.text === "string") {
    const delta = agentEvent.text;
    return {
      worker: {
        ...worker,
        status: "running",
        runId,
        promptPending: false,
        messages: updateAssistantMessage(worker.messages, runId, (message) => {
          const currentText = message.text ?? "";
          const start = message.activeTextStart ?? currentText.length;
          return {
            ...message,
            text:
              currentText.length === start
                ? joinRookTurnText(currentText, delta)
                : currentText + delta,
            segments: appendSegmentTextDelta(
              message.segments,
              delta,
              message.activeSegmentTextStart,
            ),
          };
        }),
      },
    };
  }

  if (agentEvent.type === "model_request_started") {
    const hasRunMessage = worker.messages.some(
      (message) => message.role === "assistant" && message.runId === runId,
    );
    const messages = hasRunMessage
      ? worker.messages.map((message) =>
          message.role === "assistant" && message.runId === runId
            ? {
                ...message,
                activeTextStart: (message.text ?? "").length,
                activeSegmentTextStart: nextSegmentTextStart(message.segments),
              }
            : message,
        )
      : [
          ...worker.messages,
          {
            role: "assistant" as const,
            text: "",
            runId,
            mode: "build" as const,
            tools: [],
            segments: [],
            touchedFiles: [],
            activeTextStart: 0,
            activeSegmentTextStart: 0,
            stats: {
              startedAt: Date.now(),
              model: worker.model?.name,
            },
          },
        ];
    return {
      worker: {
        ...worker,
        status: "running",
        runId,
        promptPending: false,
        error: undefined,
        messages,
      },
    };
  }

  if (
    agentEvent.type === "tool_started" &&
    typeof agentEvent.id === "string" &&
    typeof agentEvent.name === "string"
  ) {
    const startDetails = pickRookToolDetails(agentEvent);
    const nextTool = {
      id: agentEvent.id,
      name: agentEvent.name,
      summary: typeof agentEvent.summary === "string" ? agentEvent.summary : "",
      status: "running" as const,
      ...startDetails,
    };
    return {
      worker: {
        ...worker,
        status: "running",
        messages: updateAssistantMessage(worker.messages, runId, (message) => ({
          ...message,
          tools: [
            ...(message.tools ?? []).filter((t) => t.id !== nextTool.id),
            nextTool,
          ],
          segments: upsertSegmentTool(message.segments, nextTool),
        })),
      },
    };
  }

  if (
    agentEvent.type === "tool_finished" &&
    typeof agentEvent.id === "string"
  ) {
    const finishDetails = pickRookToolDetails(agentEvent);
    const nextStatus: "ok" | "error" =
      agentEvent.status === "ok" ? "ok" : "error";
    return {
      worker: {
        ...worker,
        messages: updateAssistantMessage(worker.messages, runId, (message) => {
          const matchedTool = (message.tools ?? []).find(
            (t) => t.id === agentEvent.id,
          );
          const readPath =
            nextStatus === "ok" && matchedTool
              ? extractReadFileFromToolSummary(
                  matchedTool.name,
                  matchedTool.summary,
                  worker.worktreePath,
                )
              : null;
          const touchedPath =
            nextStatus === "ok" && matchedTool
              ? extractTouchedFileFromToolSummary(
                  matchedTool.name,
                  matchedTool.summary,
                  worker.worktreePath,
                )
              : null;
          return {
            ...message,
            readFiles: readPath
              ? Array.from(new Set([...(message.readFiles ?? []), readPath]))
              : message.readFiles,
            touchedFiles: touchedPath
              ? Array.from(
                  new Set([...(message.touchedFiles ?? []), touchedPath]),
                )
              : message.touchedFiles,
            stats: message.stats
              ? {
                  ...message.stats,
                  toolMs:
                    (message.stats.toolMs ?? 0) +
                    (typeof agentEvent.durationMs === "number"
                      ? agentEvent.durationMs
                      : 0),
                }
              : message.stats,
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
          };
        }),
      },
    };
  }

  if (
    agentEvent.type === "subagent_started" &&
    typeof agentEvent.id === "string" &&
    typeof agentEvent.name === "string"
  ) {
    const taskText = typeof agentEvent.task === "string" ? agentEvent.task : "";
    const row = {
      id: agentEvent.id,
      name: agentEvent.name,
      summary: taskText,
      status: "running" as const,
      isSubagent: true,
      detail: taskText,
    };
    return {
      worker: {
        ...worker,
        messages: updateAssistantMessage(worker.messages, runId, (message) => ({
          ...message,
          tools: [...(message.tools ?? []).filter((t) => t.id !== row.id), row],
          segments: upsertSegmentTool(message.segments, row),
        })),
      },
    };
  }

  if (
    agentEvent.type === "subagent_finished" &&
    typeof agentEvent.id === "string"
  ) {
    const nextStatus: "ok" | "error" =
      agentEvent.status === "ok" ? "ok" : "error";
    const details = {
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
    return {
      worker: {
        ...worker,
        messages: updateAssistantMessage(worker.messages, runId, (message) => ({
          ...message,
          tools: (message.tools ?? []).map((t) =>
            t.id === agentEvent.id
              ? { ...t, ...details, status: nextStatus }
              : t,
          ),
          segments: finishSegmentTool(
            message.segments,
            agentEvent.id as string,
            nextStatus,
            details,
          ),
        })),
      },
    };
  }

  if (
    agentEvent.type === "message_complete" &&
    typeof agentEvent.text === "string"
  ) {
    const text = agentEvent.text;
    return {
      worker: {
        ...worker,
        messages: updateAssistantMessage(worker.messages, runId, (message) => ({
          ...message,
          text: joinRookTurnText(
            (message.text ?? "").slice(
              0,
              message.activeTextStart ?? (message.text ?? "").length,
            ),
            text,
          ),
          segments: completeSegmentText(
            message.segments,
            text,
            message.activeSegmentTextStart,
          ),
          activeTextStart: undefined,
          activeSegmentTextStart: undefined,
          stopReason:
            typeof agentEvent.stopReason === "string"
              ? agentEvent.stopReason
              : undefined,
        })),
      },
    };
  }

  if (agentEvent.type === "usage") {
    const inputTokens =
      typeof agentEvent.inputTokens === "number" ? agentEvent.inputTokens : 0;
    const outputTokens =
      typeof agentEvent.outputTokens === "number" ? agentEvent.outputTokens : 0;
    return {
      worker: {
        ...worker,
        messages: updateAssistantMessage(worker.messages, runId, (message) => {
          const stats = message.stats ?? {
            startedAt: Date.now(),
            model: worker.model?.name,
          };
          return {
            ...message,
            stats: {
              ...stats,
              inputTokens: (stats.inputTokens ?? 0) + inputTokens,
              outputTokens: (stats.outputTokens ?? 0) + outputTokens,
            },
          };
        }),
      },
    };
  }

  if (agentEvent.type === "todo_updated" && Array.isArray(agentEvent.tasks)) {
    return {
      worker: {
        ...worker,
        todos: agentEvent.tasks as RookTodoItem[],
      },
    };
  }

  if (agentEvent.type === "task_receipt") {
    const summary = parseTaskReceiptSummary(agentEvent.summary);
    if (!summary) return { worker };
    return {
      worker: {
        ...worker,
        receipt: summary,
        messages: updateAssistantMessage(worker.messages, runId, (message) => ({
          ...message,
          receipt: summary,
          incomplete: message.incomplete || Boolean(summary.incompleteNotice),
        })),
      },
    };
  }

  if (agentEvent.type === "error" && typeof agentEvent.message === "string") {
    return {
      worker: {
        ...worker,
        status: "failed",
        promptPending: false,
        error: agentEvent.message,
      },
    };
  }

  if (agentEvent.type === "run_settled") {
    const aborted = agentEvent.aborted === true;
    return {
      settled: { aborted },
      worker: {
        ...worker,
        runId: undefined,
        promptPending: false,
        pendingPermission: undefined,
        status: aborted
          ? "cancelled"
          : worker.status === "failed"
            ? "failed"
            : "settled",
        messages: updateAssistantMessage(worker.messages, runId, (message) => ({
          ...message,
          cancelled: aborted ? true : message.cancelled,
          incomplete:
            !aborted &&
            (message.stopReason === "toolUse" ||
              message.stopReason === "length" ||
              worker.todos.some((t) => t.status !== "completed")),
          stats:
            message.stats && message.stats.elapsedMs === undefined
              ? {
                  ...message.stats,
                  elapsedMs: Date.now() - message.stats.startedAt,
                }
              : message.stats,
        })),
      },
    };
  }

  return { worker };
}
