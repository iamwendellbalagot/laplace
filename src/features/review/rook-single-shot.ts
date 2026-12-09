import type { AppService } from "../../services/app-service";
import {
  extractRookPermissionRequestId,
  joinRookTurnText,
} from "../rook/rook-markdown";

export interface SingleShotProgress {
  phase: "waiting" | "streaming";
  /** Characters of reply text received so far. */
  chars: number;
}

export interface SingleShotRookOptions {
  service: AppService;
  sessionId: string;
  prompt: string;
  /** Feature name used in error messages, e.g. "Gen-Lens". */
  label: string;
  timeoutMs: number;
  isCurrent: () => boolean;
  onProgress?: (progress: SingleShotProgress) => void;
}

function toError(failure: unknown, fallback: string): Error {
  if (failure instanceof Error) return failure;
  if (
    typeof failure === "object" &&
    failure !== null &&
    "message" in failure &&
    typeof (failure as { message?: unknown }).message === "string"
  ) {
    return new Error((failure as { message: string }).message);
  }
  return new Error(fallback);
}

/**
 * Sends one prompt to an already-started single-shot Rook session and resolves
 * with the final assistant text. The caller owns the session lifecycle.
 */
export function askRookSingleShot({
  service,
  sessionId,
  prompt,
  label,
  timeoutMs,
  isCurrent,
  onProgress,
}: SingleShotRookOptions): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let buffer = "";
    let activeTextStart = 0;
    let streamError: string | undefined;
    let settled = false;
    let unlisten: (() => void) | undefined;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      unlisten?.();
      fn();
    };

    const timeout = window.setTimeout(() => {
      finish(() =>
        reject(new Error(`${label} timed out before Rook responded.`)),
      );
    }, timeoutMs);

    void service
      .listenRook((event) => {
        if (event.sessionId !== sessionId || settled) return;
        const method = event.message.method;
        const params = event.message.params as
          | Record<string, unknown>
          | undefined;
        const agentEvent = params?.event as Record<string, unknown> | undefined;

        if (method === "session/request_permission") {
          const requestId = extractRookPermissionRequestId(event.message);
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
            onProgress?.({ phase: "waiting", chars: 0 });
          } else if (
            agentEvent.type === "text_delta" &&
            typeof agentEvent.text === "string"
          ) {
            buffer =
              buffer.length === activeTextStart
                ? joinRookTurnText(buffer, agentEvent.text)
                : buffer + agentEvent.text;
            onProgress?.({
              phase: "streaming",
              chars: buffer.length - activeTextStart,
            });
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
              finish(() => reject(new Error(`${label} was cancelled.`)));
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
          onProgress?.({ phase: "streaming", chars: buffer.length });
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
        if (settled) {
          fn();
          return;
        }
        if (!isCurrent()) {
          finish(() => reject(new Error(`${label} was cancelled.`)));
          return;
        }
        void service.promptRookAsk(sessionId, prompt).catch((failure) => {
          finish(() => reject(toError(failure, `${label} prompt failed.`)));
        });
      })
      .catch((failure) => {
        finish(() => reject(toError(failure, `${label} listener failed.`)));
      });
  });
}
