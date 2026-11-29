import type { AppService } from "../../services/app-service";
import type { PullRequestContext } from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import { joinRookTurnText } from "../rook/rook-markdown";

export interface PullRequestDraft {
  title: string;
  description: string;
}

export function parsePullRequestDraft(text: string): PullRequestDraft {
  const titleMatch = text.match(/<title>\s*([\s\S]*?)\s*<\/title>/i);
  const descriptionMatch = text.match(
    /<description>\s*([\s\S]*?)(?:<\/description>|$)/i,
  );
  return {
    title: titleMatch?.[1]?.trim() ?? "",
    description: descriptionMatch?.[1]?.trim() ?? "",
  };
}

export async function draftPullRequestWithRook(options: {
  service: AppService;
  projectId: string;
  context: PullRequestContext;
  instructions: string;
  signal: AbortSignal;
  onDelta: (draft: PullRequestDraft) => void;
}): Promise<PullRequestDraft> {
  const { service, projectId, context, instructions, signal, onDelta } =
    options;
  const sessionId = crypto.randomUUID().replaceAll("-", "");
  let unlisten: (() => void) | undefined;
  let settled = false;
  const init = await service.startRookAsk(sessionId, projectId, {
    ephemeral: true,
  });
  if (signal.aborted) {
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
  if (signal.aborted) {
    void service.stopRookAsk(sessionId).catch(() => undefined);
    throw new Error("Draft cancelled.");
  }
  const prompt = [
    "Write a concise GitHub pull request title and description for this committed branch diff.",
    "Return exactly <title>one-line title</title> followed by <description>Markdown description</description>.",
    "Use these description sections: Summary, Changes, Testing, Risks / follow-ups.",
    "Do not claim tests passed unless the supplied context proves it. Never describe uncommitted changes.",
    instructions.trim() ? `User instructions:\n${instructions.trim()}` : "",
    context.template.trim()
      ? `Repository pull request template (preserve its section structure):\n${context.template}`
      : "",
    `Repository: ${context.repository || "unknown"}`,
    `Head: ${context.headBranch}`,
    `Base: ${context.baseBranch}`,
    `Commits:\n${context.commits.join("\n") || "No commits found."}`,
    `Committed diff:\n${context.diff || "No committed diff found."}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return new Promise<PullRequestDraft>((resolve, reject) => {
    let buffer = "";
    let activeTextStart = 0;
    let streamError: string | undefined;
    let timeout = 0;
    const cleanup = () => {
      window.clearTimeout(timeout);
      unlisten?.();
      unlisten = undefined;
      signal.removeEventListener("abort", onAbort);
    };
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const publish = (next: string) => {
      buffer = next;
      onDelta(parsePullRequestDraft(buffer));
    };
    const onAbort = () => {
      void service.stopRookAsk(sessionId).catch(() => undefined);
      finish(() => reject(new Error("Draft cancelled.")));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    timeout = window.setTimeout(() => {
      void service.stopRookAsk(sessionId).catch(() => undefined);
      finish(() => reject(new Error("Draft timed out before Rook responded.")));
    }, 60_000);
    if (signal.aborted) {
      onAbort();
      return;
    }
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
            publish(
              buffer.length === activeTextStart
                ? joinRookTurnText(buffer, agentEvent.text)
                : buffer + agentEvent.text,
            );
          } else if (
            agentEvent.type === "message_complete" &&
            typeof agentEvent.text === "string"
          ) {
            publish(
              joinRookTurnText(
                buffer.slice(0, activeTextStart),
                agentEvent.text,
              ),
            );
          } else if (
            agentEvent.type === "error" &&
            typeof agentEvent.message === "string"
          ) {
            streamError = agentEvent.message;
          } else if (agentEvent.type === "run_settled") {
            finish(() =>
              streamError
                ? reject(new Error(streamError))
                : agentEvent.aborted === true
                  ? reject(new Error("Draft was cancelled."))
                  : resolve(parsePullRequestDraft(buffer)),
            );
          }
          return;
        }
        if (
          method === "session/message_delta" &&
          typeof params?.delta === "string"
        ) {
          publish(buffer + params.delta);
        } else if (
          method === "session/message_end" &&
          typeof params?.text === "string"
        ) {
          publish(params.text);
        } else if (method === "session/run_settled") {
          finish(() =>
            streamError
              ? reject(new Error(streamError))
              : resolve(parsePullRequestDraft(buffer)),
          );
        }
      })
      .then((fn) => {
        unlisten = fn;
        if (settled || signal.aborted) {
          fn();
          return;
        }
        void service.promptRookAsk(sessionId, prompt).catch((error) => {
          finish(() =>
            reject(
              error instanceof Error
                ? error
                : new Error("Failed to send pull request draft prompt."),
            ),
          );
        });
      })
      .catch((error) => {
        finish(() =>
          reject(
            error instanceof Error
              ? error
              : new Error("Could not listen for Rook draft output."),
          ),
        );
      });
  });
}
