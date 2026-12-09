import type { AppService } from "../../services/app-service";
import { useRookStore } from "../../state/rook-store";
import { useXRayStore } from "../../state/xray-store";
import { joinRookTurnText } from "../rook/rook-markdown";
import {
  buildXRayPrompt,
  checkRookModelAvailability,
  classifyXRayRuntimeError,
  computeContentHash,
  parseXRayResponse,
  xrayDocKey,
} from "./file-xray";

const inFlightWorkers = new Map<
  string,
  { projectId: string; sessionId: string; runNonce: number }
>();

export function cancelFileXRay(service: AppService, docKey: string): void {
  const active = inFlightWorkers.get(docKey);
  if (active) {
    inFlightWorkers.delete(docKey);
    void service.stopRookAsk(active.sessionId).catch(() => undefined);
  }
  useXRayStore.getState().cancelRun(docKey);
}

export function cancelProjectXRays(
  service: AppService,
  projectId: string,
): void {
  for (const [docKey, active] of inFlightWorkers.entries()) {
    if (active.projectId === projectId) {
      inFlightWorkers.delete(docKey);
      void service.stopRookAsk(active.sessionId).catch(() => undefined);
    }
  }
  useXRayStore.getState().clearProject(projectId);
}

export async function runFileXRay(options: {
  service: AppService;
  projectId: string;
  filePath: string;
  content: string;
}): Promise<void> {
  const { service, projectId, filePath, content } = options;
  const docKey = xrayDocKey(projectId, filePath);
  const store = useXRayStore.getState();

  const existing = store.entries[docKey];
  if (existing?.status === "running") {
    return;
  }

  const ephemeralSessionId = crypto.randomUUID().replaceAll("-", "");
  const runNonce = store.startRun(docKey, ephemeralSessionId);

  if (!content.trim()) {
    useXRayStore.getState().failRun(docKey, runNonce, {
      kind: "empty_file",
      message: "This file is empty. Add code before running X-Ray.",
    });
    return;
  }

  const rookState = useRookStore.getState();
  const dockActive = Boolean(rookState.session);
  const dockModel = rookState.currentModel;
  const dockProviders = rookState.providers;

  if (dockActive && rookState.providerControlsAvailable) {
    const preflightError = checkRookModelAvailability(dockModel, dockProviders);
    if (preflightError) {
      useXRayStore.getState().failRun(docKey, runNonce, preflightError);
      return;
    }
  }

  const contentHash = computeContentHash(content);
  inFlightWorkers.set(docKey, {
    projectId,
    sessionId: ephemeralSessionId,
    runNonce,
  });

  let unlisten: (() => void) | undefined;
  let settled = false;

  const isStillCurrent = () =>
    useXRayStore.getState().entries[docKey]?.runNonce === runNonce;

  try {
    const init = await service.startRookAsk(ephemeralSessionId, projectId, {
      ephemeral: true,
      singleShot: true,
    });
    if (!isStillCurrent()) return;

    const effectiveProviders =
      dockProviders.length > 0 ? dockProviders : init.providers;
    let effectiveModel = dockModel ?? init.currentModel ?? null;

    if (!effectiveModel && init.capabilities.modelCatalog === true) {
      const catalog = await service
        .listRookModels(ephemeralSessionId)
        .catch(() => null);
      if (!isStillCurrent()) return;
      effectiveModel = catalog?.currentModel ?? null;
    }

    const modelError = checkRookModelAvailability(
      effectiveModel,
      effectiveProviders,
    );
    if (modelError) {
      useXRayStore.getState().failRun(docKey, runNonce, modelError);
      return;
    }

    if (
      effectiveModel &&
      (!init.currentModel ||
        init.currentModel.provider !== effectiveModel.provider ||
        init.currentModel.id !== effectiveModel.id)
    ) {
      await service.selectRookModel(ephemeralSessionId, effectiveModel);
      if (!isStillCurrent()) return;
    }

    const { prompt, truncated, totalLines, includedLines } = buildXRayPrompt(
      filePath,
      content,
    );

    const assistantText = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      let activeTextStart = 0;
      let streamError: string | undefined;

      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("X-Ray timed out before Rook responded."));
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
          if (event.sessionId !== ephemeralSessionId || settled) return;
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
                finish(() => reject(new Error("X-Ray scan was cancelled.")));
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
          if (!isStillCurrent()) {
            finish(() => reject(new Error("X-Ray scan was cancelled.")));
            return;
          }
          void service
            .promptRookAsk(ephemeralSessionId, prompt)
            .catch((err) => {
              finish(() => reject(err));
            });
        })
        .catch((err) => {
          finish(() => reject(err));
        });
    });

    if (!isStillCurrent()) return;

    const parsed = parseXRayResponse(assistantText, {
      filePath,
      contentHash,
      modelName: effectiveModel?.name ?? null,
      truncated,
      totalLines,
      includedLines,
    });
    useXRayStore.getState().completeRun(docKey, runNonce, parsed);
  } catch (failure) {
    if (!isStillCurrent()) return;
    const rawMessage =
      failure instanceof Error
        ? failure.message
        : typeof failure === "object" &&
            failure !== null &&
            "message" in failure &&
            typeof (failure as { message?: unknown }).message === "string"
          ? (failure as { message: string }).message
          : "X-Ray analysis failed.";
    useXRayStore
      .getState()
      .failRun(docKey, runNonce, classifyXRayRuntimeError(rawMessage));
  } finally {
    const active = inFlightWorkers.get(docKey);
    if (active?.runNonce === runNonce) {
      inFlightWorkers.delete(docKey);
    }
    unlisten?.();
    void service.stopRookAsk(ephemeralSessionId).catch(() => undefined);
  }
}
