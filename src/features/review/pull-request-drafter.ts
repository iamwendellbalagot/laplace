import type { AppService } from "../../services/app-service";
import type { PullRequestContext } from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import {
  extractRookPermissionRequestId,
  joinRookTurnText,
} from "../rook/rook-markdown";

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

// prompt_rook_ask rejects prompts over 64,000 UTF-8 bytes; keep headroom.
const PROMPT_BYTE_BUDGET = 56_000;
const INSTRUCTIONS_BYTE_BUDGET = 4_000;
const TEMPLATE_BYTE_BUDGET = 8_000;
const COMMITS_BYTE_BUDGET = 4_000;
const NOTE_BYTE_RESERVE = 2_000;
const DIFF_LABEL = "Committed diff:";
const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).length;
}

function truncateToBytes(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  let out = "";
  let used = 0;
  for (const character of text) {
    const size = byteLength(character);
    if (used + size > maxBytes) break;
    out += character;
    used += size;
  }
  return out;
}

function diffSectionPath(section: string): string {
  return /^diff --git a\/(.+?) b\//m.exec(section)?.[1] ?? "unknown";
}

function packDiff(diff: string, maxBytes: number): string {
  const sections = diff
    .split(/^(?=diff --git )/m)
    .map((section) => section.trimEnd())
    .filter(Boolean);
  const kept: string[] = [];
  const omitted: string[] = [];
  let used = 0;
  for (const section of sections) {
    const size = byteLength(section) + 2;
    if (omitted.length === 0 && used + size <= maxBytes - NOTE_BYTE_RESERVE) {
      kept.push(section);
      used += size;
    } else if (kept.length === 0) {
      kept.push(
        `${truncateToBytes(section, maxBytes - NOTE_BYTE_RESERVE)}\n[section truncated to fit the prompt limit]`,
      );
      used = maxBytes;
    } else {
      omitted.push(diffSectionPath(section));
    }
  }
  const body = kept.join("\n\n");
  if (omitted.length === 0) return body;
  const note = `Omitted from the diff above to fit the prompt limit (${omitted.length} file${omitted.length === 1 ? "" : "s"}); read them yourself if they matter: ${truncateToBytes(omitted.join(", "), NOTE_BYTE_RESERVE)}`;
  return `${body}\n\n${note}`;
}

export function buildPullRequestDraftPrompt(
  context: PullRequestContext,
  instructions: string,
): string {
  const head = [
    "Write a concise GitHub pull request title and description for this committed branch diff.",
    "Return exactly <title>one-line title</title> followed by <description>Markdown description</description>.",
    "Use these description sections: Summary, Changes, Testing, Risks / follow-ups.",
    "Do not claim tests passed unless the supplied context proves it. Never describe uncommitted changes.",
    instructions.trim()
      ? `User instructions:\n${truncateToBytes(instructions.trim(), INSTRUCTIONS_BYTE_BUDGET)}`
      : "",
    context.template.trim()
      ? `Repository pull request template (preserve its section structure):\n${truncateToBytes(context.template, TEMPLATE_BYTE_BUDGET)}`
      : "",
    `Repository: ${context.repository || "unknown"}`,
    `Head: ${context.headBranch}`,
    `Base: ${context.baseBranch}`,
    `Commits:\n${truncateToBytes(context.commits.join("\n") || "No commits found.", COMMITS_BYTE_BUDGET)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const diffBudget =
    PROMPT_BYTE_BUDGET - byteLength(head) - byteLength(DIFF_LABEL) - 2;
  const diff = packDiff(context.diff, diffBudget) || "No committed diff found.";
  return `${head}\n\n${DIFF_LABEL}\n${diff}`;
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
  const prompt = buildPullRequestDraftPrompt(context, instructions);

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
          void service.stopRookAsk(sessionId).catch(() => undefined);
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
