import type { AppService } from "../../services/app-service";
import type {
  RookTaskReceiptSummary,
  WorktreeRecord,
} from "../../services/contracts";
import { useAppStore } from "../../state/app-store";
import {
  useRookStore,
  type RookChatMessage,
  type RookMessageAutoReview,
} from "../../state/rook-store";
import { useWorkspaceStore } from "../../state/workspace-store";
import {
  buildFixDefectsPrompt,
  changesetFromHunks,
  changesetFromWorktreeSnapshot,
  shouldTriggerAutoFix,
  type CodeReviewChangeset,
} from "./code-review";
import {
  codeReviewKey,
  runCodeReview,
  useCodeReviewStore,
} from "./code-review-runner";
import { computeDiffHunks, type DiffHunk } from "./diff-hunks";

const MAX_DIRECT_INTERROGATE_FILES = 60;

export function interrogationScopeKey(
  messageKey: string,
  worktreePath?: string | null,
): string {
  return worktreePath
    ? `worktree:${worktreePath}`
    : `interrogate:${messageKey}`;
}

async function collectInterrogationChangeset(options: {
  service: AppService;
  projectId: string;
  worktreePath?: string | null;
  receipt?: RookTaskReceiptSummary | null;
}): Promise<CodeReviewChangeset> {
  const { service, projectId, worktreePath, receipt } = options;
  if (worktreePath) {
    const snap = await service.inspectWorktreeExperiment(
      projectId,
      worktreePath,
    );
    useRookStore.getState().setWorktreeSnapshot(snap);
    return changesetFromWorktreeSnapshot(snap);
  }

  const review = await service.getWorkspaceReview(projectId);
  const changedPaths = review.changedFiles.map((file) => file.path);
  const changedSet = new Set(changedPaths);
  const baseline =
    review.changedSinceCheckpoint.length > 0 ? "last_review" : "head";
  const receiptPaths = receipt
    ? [...receipt.editedFiles, ...receipt.unattributedFiles].filter((path) =>
        changedSet.has(path),
      )
    : [];
  const candidatePaths = Array.from(
    new Set(
      review.changedSinceCheckpoint.length > 0
        ? review.changedSinceCheckpoint
        : receiptPaths.length > 0
          ? receiptPaths
          : changedPaths,
    ),
  ).slice(0, MAX_DIRECT_INTERROGATE_FILES);

  const fileHunks: Array<{ path: string; hunks: DiffHunk[] }> = [];
  for (const filePath of candidatePaths) {
    try {
      const pair = await service.readGitFileDiffPair(projectId, filePath, {
        baseline,
      });
      if (pair.kind === "text") {
        fileHunks.push({
          path: filePath,
          hunks: computeDiffHunks(pair.original ?? "", pair.modified ?? ""),
        });
      }
    } catch {
      // Skip deleted/unreadable paths cleanly; the reviewer can inspect via tools.
    }
  }
  return changesetFromHunks(fileHunks);
}

function patchMessageAutoReview(
  target: { runId?: string; messageIndex?: number },
  updater: (message: RookChatMessage) => RookChatMessage,
): void {
  useRookStore.getState().setMessages((items) =>
    items.map((message, index) => {
      const matches = target.runId
        ? message.role === "assistant" && message.runId === target.runId
        : index === target.messageIndex;
      return matches ? updater(message) : message;
    }),
  );
}

/** Run adversarial interrogation for a Build turn or on-demand workspace/worktree check, with bounded 1x auto-fix. */
export async function triggerTurnInterrogation(options: {
  service: AppService;
  projectId: string;
  rookSession: string;
  messageRunId?: string;
  messageIndex?: number;
  receipt?: RookTaskReceiptSummary | null;
  worktree?: WorktreeRecord | null;
  attempt?: number;
  manual?: boolean;
}): Promise<void> {
  const {
    service,
    projectId,
    rookSession,
    messageRunId,
    messageIndex,
    receipt,
    worktree,
    attempt = 0,
    manual = false,
  } = options;
  const target = { runId: messageRunId, messageIndex };
  const messageKey = messageRunId ?? `msg-${messageIndex ?? Date.now()}`;
  const scopeKey = interrogationScopeKey(messageKey, worktree?.path);
  const reviewKey = codeReviewKey(projectId, scopeKey);
  const label = worktree
    ? `Worktree (${worktree.branch ?? "candidate"})`
    : "Latest Rook Build";

  const previousResult =
    useRookStore
      .getState()
      .messages.find((message, index) =>
        messageRunId
          ? message.role === "assistant" && message.runId === messageRunId
          : index === messageIndex,
      )?.autoReview?.result ?? null;

  const setAutoReview = (next: RookMessageAutoReview | undefined) => {
    patchMessageAutoReview(target, (message) => ({
      ...message,
      autoReview: next,
    }));
  };

  setAutoReview({
    scopeKey,
    status: "collecting",
    result: previousResult,
    error: null,
    autoFixAttempt: attempt,
  });

  const unsubscribe = useCodeReviewStore.subscribe((state) => {
    const entry = state.entries[reviewKey];
    if (!entry) return;
    if (entry.status === "collecting" || entry.status === "running") {
      setAutoReview({
        scopeKey,
        status: entry.status,
        result: previousResult,
        error: null,
        autoFixAttempt: attempt,
      });
    }
  });

  let result = null;
  try {
    const modelOverride =
      useAppStore.getState().preferences?.reviewModel ?? null;
    const executions = useWorkspaceStore.getState().executions;
    result = await runCodeReview({
      service,
      projectId,
      scopeKey,
      label,
      executions,
      receipt,
      worktreePath: worktree?.path,
      modelOverride,
      collect: () =>
        collectInterrogationChangeset({
          service,
          projectId,
          worktreePath: worktree?.path,
          receipt,
        }),
    });
  } finally {
    unsubscribe();
  }

  const finalEntry = useCodeReviewStore.getState().entries[reviewKey];
  if (!result) {
    if (finalEntry?.status === "error") {
      const noChangesError = finalEntry.error?.includes("No text changes");
      if (!manual && noChangesError) {
        setAutoReview(undefined);
        return;
      }
      setAutoReview({
        scopeKey,
        status: "error",
        result: previousResult,
        error: finalEntry.error ?? "Interrogation failed.",
        autoFixAttempt: attempt,
      });
    } else if (previousResult) {
      setAutoReview({
        scopeKey,
        status: "ready",
        result: previousResult,
        error: null,
        autoFixAttempt: attempt,
      });
    } else {
      setAutoReview(undefined);
    }
    return;
  }

  setAutoReview({
    scopeKey,
    status: "ready",
    result,
    error: null,
    autoFixAttempt: attempt,
  });

  const preferences = useAppStore.getState().preferences;
  const autoFixEnabled =
    !manual &&
    preferences?.autoReviewAfterBuild !== false &&
    preferences?.autoFixReviewDefects !== false;

  if (!shouldTriggerAutoFix(result, attempt, autoFixEnabled)) {
    return;
  }

  const rookState = useRookStore.getState();
  const activeWorktreePath =
    rookState.buildTarget === "worktree"
      ? (rookState.activeWorktree?.path ?? null)
      : null;
  if (
    rookState.session !== rookSession ||
    rookState.mode !== "build" ||
    rookState.runId ||
    rookState.promptPending ||
    rookState.queuedPrompts.length > 0 ||
    activeWorktreePath !== (worktree?.path ?? null)
  ) {
    return;
  }

  const mustFix = result.defects.filter((d) => d.severity === "must_fix");
  const fixPrompt = buildFixDefectsPrompt(label, mustFix);
  const displayPrompt = `[AUTO-FIX 1/1] Fix ${mustFix.length} blocking root cause${mustFix.length === 1 ? "" : "s"} found during adversarial interrogation.`;
  const checkpointTarget = worktree?.path ?? projectId;

  rookState.setAutoFixNextAttempt(attempt + 1);
  rookState.setPromptPending(true);
  rookState.setMessages((items) => [
    ...items,
    { role: "user", text: displayPrompt },
  ]);

  try {
    await service.saveWorkspaceCheckpoint(
      checkpointTarget,
      "Before Rook Auto-Fix",
      "automatic",
    );
    await service.promptRookAsk(rookSession, fixPrompt);
  } catch (failure) {
    const latest = useRookStore.getState();
    latest.setAutoFixNextAttempt(0);
    latest.setPromptPending(false);
    setAutoReview({
      scopeKey,
      status: "error",
      result,
      error:
        failure instanceof Error
          ? failure.message
          : "Auto-fix could not start.",
      autoFixAttempt: attempt,
    });
  }
}
