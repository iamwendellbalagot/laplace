import type { AppService } from "../../services/app-service";
import type {
  GitDiffPair,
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
  changesetFromGitDiff,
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
import { computeCommitCompareRefs } from "./review-domain";

const MAX_DIRECT_INTERROGATE_FILES = 60;

export type InterrogationTargetMode = "working" | "commit" | "branch";

export function interrogationScopeKey(
  messageKey: string,
  worktreePath?: string | null,
  targetMode: InterrogationTargetMode = "working",
): string {
  if (worktreePath) return `worktree:${worktreePath}`;
  if (targetMode === "commit") return `interrogate:commit:${messageKey}`;
  if (targetMode === "branch") return `interrogate:branch:${messageKey}`;
  return `interrogate:${messageKey}`;
}

export class NoChangesInterrogationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoChangesInterrogationError";
  }
}

async function collectHunkChangesetForPaths(
  paths: readonly string[],
  loadPair: (filePath: string) => Promise<GitDiffPair>,
): Promise<CodeReviewChangeset> {
  const fileHunks: Array<{ path: string; hunks: DiffHunk[] }> = [];
  for (const filePath of paths.slice(0, MAX_DIRECT_INTERROGATE_FILES)) {
    try {
      const pair = await loadPair(filePath);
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

export async function resolveInterrogationTarget(options: {
  service: AppService;
  projectId: string;
  worktree?: WorktreeRecord | null;
  receipt?: RookTaskReceiptSummary | null;
  targetMode: InterrogationTargetMode;
  manual: boolean;
}): Promise<{
  label: string;
  changeset: CodeReviewChangeset;
}> {
  const { service, projectId, worktree, receipt, targetMode, manual } = options;

  if (worktree) {
    if (targetMode !== "working") {
      throw new Error(
        "Switch build target to Direct to interrogate commits or branches; use /interrogate for worktree edits.",
      );
    }
    const snap = await service.inspectWorktreeExperiment(
      projectId,
      worktree.path,
    );
    useRookStore.getState().setWorktreeSnapshot(snap);
    const changeset = changesetFromWorktreeSnapshot(snap);
    if (changeset.fileCount === 0) {
      throw new NoChangesInterrogationError(
        "No uncommitted changes in this worktree.",
      );
    }
    return {
      label: `Worktree (${worktree.branch ?? "candidate"})`,
      changeset,
    };
  }

  if (targetMode === "working") {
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
    );
    const changeset = await collectHunkChangesetForPaths(
      candidatePaths,
      (filePath) =>
        service.readGitFileDiffPair(projectId, filePath, { baseline }),
    );
    if (changeset.fileCount > 0) {
      return {
        label: manual ? "Working tree" : "Latest Rook Build",
        changeset,
      };
    }
    if (!manual) {
      throw new NoChangesInterrogationError(
        "No text changes to review in this scope.",
      );
    }
    // Manual /interrogate on a clean working tree falls back to the latest commit.
    return collectCommitTarget(service, projectId);
  }

  if (targetMode === "commit") {
    return collectCommitTarget(service, projectId);
  }

  return collectBranchTarget(service, projectId);
}

async function collectCommitTarget(
  service: AppService,
  projectId: string,
): Promise<{ label: string; changeset: CodeReviewChangeset }> {
  if (!service.listReviewCommits || !service.listGitRefDiffFiles) {
    throw new Error("Commit diff inspection is unavailable in this session.");
  }
  const snapshot = await service.listReviewCommits(projectId, { limit: 1 });
  const headCommit = snapshot.commits[0];
  if (!headCommit) {
    throw new NoChangesInterrogationError(
      "Repository has no commits to interrogate.",
    );
  }
  const range = computeCommitCompareRefs(headCommit);
  const diffFiles = await service.listGitRefDiffFiles(
    projectId,
    range.baseRef,
    range.headRef,
  );
  const changeset = await collectHunkChangesetForPaths(
    diffFiles.map((file) => file.path),
    (filePath) =>
      service.readGitFileDiffPair(projectId, filePath, {
        baseRef: range.baseRef,
        headRef: range.headRef,
      }),
  );
  if (changeset.fileCount === 0) {
    throw new NoChangesInterrogationError(
      `HEAD commit ${headCommit.shortSha} has no text diff to review.`,
    );
  }
  return {
    label: `HEAD ${range.label}`,
    changeset,
  };
}

async function collectBranchTarget(
  service: AppService,
  projectId: string,
): Promise<{ label: string; changeset: CodeReviewChangeset }> {
  const pr = await service.getPullRequestContext(projectId);
  if (pr.commits.length === 0 || !pr.diff.trim()) {
    throw new NoChangesInterrogationError(
      `No commits on ${pr.headBranch} ahead of ${pr.baseBranch}.`,
    );
  }
  const changeset = changesetFromGitDiff(pr.diff);
  if (changeset.fileCount === 0) {
    throw new NoChangesInterrogationError(
      `No text diff on ${pr.headBranch} ahead of ${pr.baseBranch}.`,
    );
  }
  return {
    label: `${pr.headBranch} → ${pr.baseBranch} (${pr.commits.length} commit${pr.commits.length === 1 ? "" : "s"})`,
    changeset,
  };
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

/** Run adversarial interrogation for a Build turn or on-demand working/commit/branch check, with bounded 1x auto-fix. */
export async function triggerTurnInterrogation(options: {
  service: AppService;
  projectId: string;
  rookSession: string;
  messageRunId?: string;
  messageIndex?: number;
  receipt?: RookTaskReceiptSummary | null;
  worktree?: WorktreeRecord | null;
  targetMode?: InterrogationTargetMode;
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
    targetMode = "working",
    attempt = 0,
    manual = false,
  } = options;
  const target = { runId: messageRunId, messageIndex };
  const messageKey = messageRunId ?? `msg-${messageIndex ?? Date.now()}`;
  const scopeKey = interrogationScopeKey(
    messageKey,
    worktree?.path,
    targetMode,
  );
  const reviewKey = codeReviewKey(projectId, scopeKey);
  let resolvedLabel = worktree
    ? `Worktree (${worktree.branch ?? "candidate"})`
    : targetMode === "commit"
      ? "HEAD commit"
      : targetMode === "branch"
        ? "Branch ahead of base"
        : manual
          ? "Working tree"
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
    scopeLabel: resolvedLabel,
    status: "collecting",
    result: previousResult,
    error: null,
    autoFixAttempt: attempt,
  });

  let syncedStatus: "collecting" | "running" = "collecting";
  const unsubscribe = useCodeReviewStore.subscribe((state) => {
    const entry = state.entries[reviewKey];
    if (!entry) return;
    if (
      (entry.status === "collecting" || entry.status === "running") &&
      entry.status !== syncedStatus
    ) {
      syncedStatus = entry.status;
      setAutoReview({
        scopeKey,
        scopeLabel: resolvedLabel,
        status: entry.status,
        result: previousResult,
        error: null,
        autoFixAttempt: attempt,
      });
    }
  });

  let result = null;
  let noChangesMessage: string | null = null;
  try {
    const modelOverride =
      useAppStore.getState().preferences?.reviewModel ?? null;
    const executions = useWorkspaceStore.getState().executions;
    result = await runCodeReview({
      service,
      projectId,
      scopeKey,
      label: resolvedLabel,
      executions,
      receipt,
      worktreePath: worktree?.path,
      modelOverride,
      collect: async () => {
        try {
          const resolved = await resolveInterrogationTarget({
            service,
            projectId,
            worktree,
            receipt,
            targetMode,
            manual,
          });
          resolvedLabel = resolved.label;
          return { ...resolved.changeset, resolvedLabel: resolved.label };
        } catch (cause) {
          if (cause instanceof NoChangesInterrogationError) {
            noChangesMessage = cause.message;
          }
          throw cause;
        }
      },
    });
  } finally {
    unsubscribe();
  }

  const finalEntry = useCodeReviewStore.getState().entries[reviewKey];
  if (!result) {
    if (noChangesMessage) {
      if (!manual) {
        setAutoReview(undefined);
        return;
      }
      setAutoReview({
        scopeKey,
        scopeLabel: resolvedLabel,
        status: "empty",
        result: null,
        error: noChangesMessage,
        autoFixAttempt: attempt,
      });
      return;
    }
    if (finalEntry?.status === "error") {
      setAutoReview({
        scopeKey,
        scopeLabel: resolvedLabel,
        status: "error",
        result: previousResult,
        error: finalEntry.error ?? "Interrogation failed.",
        autoFixAttempt: attempt,
      });
    } else if (previousResult) {
      setAutoReview({
        scopeKey,
        scopeLabel: resolvedLabel,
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
    scopeLabel: resolvedLabel,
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
  const fixPrompt = buildFixDefectsPrompt(resolvedLabel, mustFix);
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
      scopeLabel: resolvedLabel,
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
