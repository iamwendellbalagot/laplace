import { create } from "zustand";
import type { AppService } from "../../services/app-service";
import type { ImpactFileAnalysis } from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import {
  classifyXRayRuntimeError,
  type FileXRayError,
} from "../editor/file-xray";
import { joinRookTurnText } from "../rook/rook-markdown";
import type { DiffHunk } from "./diff-hunks";
import {
  buildDiffLensPrompt,
  diffLensKey,
  parseDiffLensResponse,
  validateDiffLensModel,
  type DiffLensResult,
} from "./diff-lens";

export interface DiffLensEntry {
  status: "idle" | "running" | "ready" | "error";
  runNonce: number;
  sessionId: string | null;
  result: DiffLensResult | null;
  error: FileXRayError | null;
}

interface DiffLensStoreState {
  entries: Record<string, DiffLensEntry>;
  startRun: (key: string, sessionId: string) => number;
  finishRun: (key: string, nonce: number, result: DiffLensResult) => void;
  failRun: (key: string, nonce: number, error: FileXRayError) => void;
  cancelRun: (key: string) => void;
}

let nextNonce = 1;

export const useDiffLensStore = create<DiffLensStoreState>((set) => ({
  entries: {},
  startRun: (key, sessionId) => {
    const nonce = nextNonce++;
    set((state) => ({
      entries: {
        ...state.entries,
        [key]: {
          status: "running",
          runNonce: nonce,
          sessionId,
          result: state.entries[key]?.result ?? null,
          error: null,
        },
      },
    }));
    return nonce;
  },
  finishRun: (key, nonce, result) =>
    set((state) => {
      const current = state.entries[key];
      if (!current || current.runNonce !== nonce) return state;
      return {
        entries: {
          ...state.entries,
          [key]: {
            status: "ready",
            runNonce: nonce,
            sessionId: null,
            result,
            error: null,
          },
        },
      };
    }),
  failRun: (key, nonce, error) =>
    set((state) => {
      const current = state.entries[key];
      if (!current || current.runNonce !== nonce) return state;
      return {
        entries: {
          ...state.entries,
          [key]: {
            status: "error",
            runNonce: nonce,
            sessionId: null,
            result: current.result,
            error,
          },
        },
      };
    }),
  cancelRun: (key) =>
    set((state) => {
      const current = state.entries[key];
      if (!current || current.status !== "running") return state;
      return {
        entries: {
          ...state.entries,
          [key]: {
            ...current,
            status: current.result ? "ready" : "idle",
            runNonce: nextNonce++,
            sessionId: null,
          },
        },
      };
    }),
}));

const activeLensWorkers = new Map<
  string,
  { sessionId: string; runNonce: number }
>();

export function cancelDiffLens(service: AppService, key: string): void {
  const active = activeLensWorkers.get(key);
  if (active) {
    activeLensWorkers.delete(key);
    void service.stopRookAsk(active.sessionId).catch(() => undefined);
  }
  useDiffLensStore.getState().cancelRun(key);
}

export function cancelAllDiffLens(service: AppService): void {
  for (const [key, active] of activeLensWorkers.entries()) {
    void service.stopRookAsk(active.sessionId).catch(() => undefined);
    useDiffLensStore.getState().cancelRun(key);
  }
  activeLensWorkers.clear();
  const entries = useDiffLensStore.getState().entries;
  for (const [key, entry] of Object.entries(entries)) {
    if (entry.status === "running") {
      useDiffLensStore.getState().cancelRun(key);
    }
  }
}

export async function runDiffLens(options: {
  service: AppService;
  projectId: string;
  filePath: string;
  scope?: string | null;
  digest: string;
  hunks: DiffHunk[];
  impact?: ImpactFileAnalysis;
  baselineLabel: string;
}): Promise<void> {
  const {
    service,
    projectId,
    filePath,
    scope,
    digest,
    hunks,
    impact,
    baselineLabel,
  } = options;
  const key = diffLensKey(projectId, filePath, scope);
  const store = useDiffLensStore.getState();
  if (store.entries[key]?.status === "running") return;

  const sessionId = crypto.randomUUID().replaceAll("-", "");
  const runNonce = store.startRun(key, sessionId);

  if (hunks.length === 0) {
    useDiffLensStore.getState().failRun(key, runNonce, {
      kind: "empty_file",
      message: "No text diff hunks are present in this file to scan.",
    });
    return;
  }

  const rookState = useRookStore.getState();
  const dockModel = rookState.currentModel;
  const dockProviders = rookState.providers;

  if (rookState.session && rookState.providerControlsAvailable) {
    const preflight = validateDiffLensModel(dockModel, dockProviders);
    if (preflight) {
      useDiffLensStore.getState().failRun(key, runNonce, preflight);
      return;
    }
  }

  activeLensWorkers.set(key, { sessionId, runNonce });
  let unlisten: (() => void) | undefined;
  let settled = false;
  const isCurrent = () =>
    useDiffLensStore.getState().entries[key]?.runNonce === runNonce;

  try {
    const init = await service.startRookAsk(sessionId, projectId, {
      ephemeral: true,
    });
    if (!isCurrent()) return;

    const effectiveProviders =
      dockProviders.length > 0 ? dockProviders : init.providers;
    let effectiveModel = dockModel ?? init.currentModel ?? null;

    if (!effectiveModel && init.capabilities.modelCatalog === true) {
      const catalog = await service.listRookModels(sessionId).catch(() => null);
      if (!isCurrent()) return;
      effectiveModel = catalog?.currentModel ?? null;
    }

    const modelError = validateDiffLensModel(
      effectiveModel,
      effectiveProviders,
    );
    if (modelError) {
      useDiffLensStore.getState().failRun(key, runNonce, modelError);
      return;
    }

    if (
      effectiveModel &&
      (!init.currentModel ||
        init.currentModel.provider !== effectiveModel.provider ||
        init.currentModel.id !== effectiveModel.id)
    ) {
      await service.selectRookModel(sessionId, effectiveModel);
      if (!isCurrent()) return;
    }

    const { prompt, truncated } = buildDiffLensPrompt({
      filePath,
      hunks,
      impact,
      baselineLabel,
    });

    const assistantText = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      let activeTextStart = 0;
      let streamError: string | undefined;

      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("Gen-Lens timed out before Rook responded."));
        }
      }, 60_000);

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
                finish(() => reject(new Error("Gen-Lens scan was cancelled.")));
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
            if (streamError) {
              finish(() => reject(new Error(streamError)));
            } else {
              finish(() => resolve(buffer));
            }
          }
        })
        .then((fn) => {
          unlisten = fn;
          if (!isCurrent() || settled) {
            fn();
            return;
          }
          void service.promptRookAsk(sessionId, prompt).catch((err) => {
            finish(() =>
              reject(
                err instanceof Error
                  ? err
                  : typeof err === "object" &&
                      err !== null &&
                      "message" in err &&
                      typeof (err as { message?: unknown }).message === "string"
                    ? new Error((err as { message: string }).message)
                    : new Error("Gen-Lens prompt failed."),
              ),
            );
          });
        })
        .catch((err) => {
          finish(() =>
            reject(
              err instanceof Error
                ? err
                : new Error("Gen-Lens listener failed."),
            ),
          );
        });
    });

    if (!isCurrent()) return;
    const parsed = parseDiffLensResponse({
      rawText: assistantText,
      filePath,
      digest,
      modelName: effectiveModel?.name ?? null,
      hunks,
      truncated,
    });
    useDiffLensStore.getState().finishRun(key, runNonce, parsed);
  } catch (failure) {
    if (!isCurrent()) return;
    const message =
      failure instanceof Error
        ? failure.message
        : typeof failure === "object" &&
            failure !== null &&
            "message" in failure &&
            typeof (failure as { message?: unknown }).message === "string"
          ? (failure as { message: string }).message
          : "Gen-Lens scan failed.";
    useDiffLensStore
      .getState()
      .failRun(key, runNonce, classifyXRayRuntimeError(message));
  } finally {
    unlisten?.();
    activeLensWorkers.delete(key);
    void service.stopRookAsk(sessionId).catch(() => undefined);
  }
}
