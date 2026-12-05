import { create } from "zustand";
import type { AppService } from "../../services/app-service";
import type {
  ExecutionRecord,
  RookEvent,
  RookModel,
  RookTaskReceiptSummary,
} from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import { joinRookTurnText } from "../rook/rook-markdown";
import {
  buildCodeReviewPrompt,
  formatExecutionChecksSummary,
  formatReceiptChecksSummary,
  parseCodeReviewResponse,
  type CodeReviewChangeset,
  type CodeReviewResult,
} from "./code-review";
import { validateDiffLensModel } from "./diff-lens";

const REVIEW_TIMEOUT_MS = 10 * 60_000;

export type CodeReviewStatus =
  | "idle"
  | "collecting"
  | "running"
  | "ready"
  | "error";

export interface CodeReviewEntry {
  status: CodeReviewStatus;
  result: CodeReviewResult | null;
  error: string | null;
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
};

function patchEntry(key: string, patch: Partial<CodeReviewEntry>): void {
  const store = useCodeReviewStore.getState();
  store.setEntry(key, { ...(store.entries[key] ?? EMPTY_ENTRY), ...patch });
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
  });
}

export async function runCodeReview(options: {
  service: AppService;
  projectId: string;
  scopeKey: string;
  label: string;
  collect: () => Promise<CodeReviewChangeset>;
  executions?: readonly ExecutionRecord[];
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
  let unlisten: (() => void) | undefined;

  patchEntry(key, { status: "collecting", error: null });
  try {
    const rawChangeset = await collect();
    if (!isCurrent()) return null;
    if (rawChangeset.fileCount === 0) {
      throw new Error("No text changes to review in this scope.");
    }
    const checkSections = [
      rawChangeset.checksSummary,
      executions ? formatExecutionChecksSummary(executions) : undefined,
      formatReceiptChecksSummary(receipt),
    ].filter((section): section is string => Boolean(section));
    const checksSummary = checkSections.length
      ? checkSections.join("\n")
      : undefined;
    const changeset: CodeReviewChangeset = checksSummary
      ? { ...rawChangeset, checksSummary }
      : rawChangeset;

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
      await service.selectRookModel(sessionId, model);
      if (!isCurrent()) return null;
    }

    const prompt = buildCodeReviewPrompt(
      changeset.resolvedLabel ?? label,
      changeset,
    );
    update({ status: "running" });
    const reply = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      let activeTextStart = 0;
      let streamError: string | undefined;
      let done = false;
      const finish = (settle: () => void) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        settle();
      };
      const settleRun = () =>
        finish(() =>
          streamError ? reject(new Error(streamError)) : resolve(buffer),
        );
      const timer = window.setTimeout(
        () =>
          finish(() =>
            reject(new Error("Rook did not finish the review in time.")),
          ),
        REVIEW_TIMEOUT_MS,
      );
      run.abort = (message) => finish(() => reject(new Error(message)));

      const handle = (event: RookEvent) => {
        if (event.sessionId !== sessionId || done) return;
        const method = event.message.method;
        const params = event.message.params as
          | Record<string, unknown>
          | undefined;
        if (method === "session/request_permission") {
          const requestId =
            typeof params?.requestId === "string"
              ? params.requestId
              : typeof params?.id === "string"
                ? params.id
                : "";
          if (requestId) {
            void service
              .respondRookPermission(sessionId, requestId, "deny")
              .catch(() => undefined);
          }
          return;
        }
        const agentEvent = params?.event as Record<string, unknown> | undefined;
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
            settleRun();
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
    const parts = parseCodeReviewResponse(reply);
    const result: CodeReviewResult = {
      ...parts,
      modelName: model?.name ?? null,
      fileCount: changeset.fileCount,
      omittedPaths: changeset.omittedPaths,
      createdAt: Date.now(),
    };
    update({
      status: "ready",
      error: null,
      result,
    });
    return result;
  } catch (cause) {
    update({
      status: "error",
      error: cause instanceof Error ? cause.message : "Code review failed.",
    });
    return null;
  } finally {
    unlisten?.();
    if (isCurrent()) activeReviews.delete(key);
    void service.stopRookAsk(sessionId).catch(() => undefined);
  }
}
