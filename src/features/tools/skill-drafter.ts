import type { AppService } from "../../services/app-service";
import { useRookStore } from "../../state/rook-store";
import { joinRookTurnText } from "../rook/rook-markdown";
import {
  buildSkillDraftPrompt,
  cleanDraftedSkillMarkdown,
} from "./tools-helpers";

export interface DraftSkillOptions {
  service: AppService;
  projectId: string;
  goal: string;
  existingContent?: string;
  onDelta?: (deltaText: string, fullBuffer: string) => void;
  signal?: AbortSignal;
}

export async function draftSkillWithRook({
  service,
  projectId,
  goal,
  existingContent,
  onDelta,
  signal,
}: DraftSkillOptions): Promise<string> {
  const sessionId = crypto.randomUUID().replaceAll("-", "");
  let unlisten: (() => void) | undefined;
  let settled = false;

  const init = await service.startRookAsk(sessionId, projectId, {
    ephemeral: true,
  });

  if (signal?.aborted) {
    void service.stopRookAsk(sessionId).catch(() => undefined);
    throw new Error("Draft cancelled.");
  }

  const currentModel =
    useRookStore.getState().currentModel ?? init.currentModel;
  if (
    currentModel &&
    (!init.currentModel ||
      init.currentModel.provider !== currentModel.provider ||
      init.currentModel.id !== currentModel.id)
  ) {
    await service
      .selectRookModel(sessionId, currentModel)
      .catch(() => undefined);
  }

  const prompt = buildSkillDraftPrompt(goal, existingContent);

  return new Promise<string>((resolve, reject) => {
    let buffer = "";
    let activeTextStart = 0;
    let streamError: string | undefined;

    const cleanup = () => {
      window.clearTimeout(timeout);
      if (unlisten) {
        unlisten();
        unlisten = undefined;
      }
    };

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    if (signal) {
      signal.addEventListener("abort", () => {
        void service.stopRookAsk(sessionId).catch(() => undefined);
        finish(() => reject(new Error("Draft cancelled.")));
      });
    }

    const timeout = window.setTimeout(() => {
      void service.stopRookAsk(sessionId).catch(() => undefined);
      finish(() => reject(new Error("Draft timed out before Rook responded.")));
    }, 60_000);

    void service
      .listenRook((event) => {
        if (event.sessionId !== sessionId || settled) return;
        const method = event.message.method;
        const params = event.message.params as
          | Record<string, unknown>
          | undefined;
        const agentEvent = params?.event as Record<string, unknown> | undefined;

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
            onDelta?.(agentEvent.text, buffer);
          } else if (
            agentEvent.type === "message_complete" &&
            typeof agentEvent.text === "string"
          ) {
            buffer = joinRookTurnText(
              buffer.slice(0, activeTextStart),
              agentEvent.text,
            );
            onDelta?.("", buffer);
          } else if (
            agentEvent.type === "error" &&
            typeof agentEvent.message === "string"
          ) {
            streamError = agentEvent.message;
          } else if (agentEvent.type === "run_settled") {
            if (streamError) {
              finish(() => reject(new Error(streamError)));
            } else if (agentEvent.aborted === true) {
              finish(() => reject(new Error("Draft was cancelled.")));
            } else {
              finish(() => resolve(cleanDraftedSkillMarkdown(buffer)));
            }
          }
          return;
        }

        if (
          method === "session/message_delta" &&
          typeof params?.delta === "string"
        ) {
          buffer += params.delta;
          onDelta?.(params.delta, buffer);
        } else if (
          method === "session/message_end" &&
          typeof params?.text === "string"
        ) {
          buffer = params.text;
          onDelta?.("", buffer);
        } else if (method === "session/run_settled") {
          if (streamError) {
            finish(() => reject(new Error(streamError)));
          } else {
            finish(() => resolve(cleanDraftedSkillMarkdown(buffer)));
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
        if (settled || signal?.aborted) {
          fn();
          return;
        }
        void service.promptRookAsk(sessionId, prompt).catch((err) => {
          finish(() =>
            reject(
              err instanceof Error
                ? err
                : new Error("Failed to send draft prompt to Rook."),
            ),
          );
        });
      });
  });
}
