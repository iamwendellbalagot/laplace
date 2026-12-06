import * as Dialog from "@radix-ui/react-dialog";
import type {
  ProjectRecipeSummary,
  WorktreeExperimentSnapshot,
  WorktreeRecord,
} from "../../services/contracts";
import type { RookChatMessage } from "../../state/rook-store";
import { buildFixDefectsPrompt } from "../review/code-review";
import {
  codeReviewKey,
  type CodeReviewEntry,
} from "../review/code-review-runner";
import { errorMessage } from "./rook-panel-helpers";

interface WorktreeCompareModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeProjectId?: string;
  activeWorktree: WorktreeRecord;
  worktreeSnapshot: WorktreeExperimentSnapshot | null;
  selectedComparePath?: string;
  onSelectComparePath: (path: string) => void;
  worktreeCompareError?: string;
  onSetWorktreeCompareError: (error?: string) => void;
  discardWorktreeConfirm: boolean;
  onSetDiscardWorktreeConfirm: (confirm: boolean) => void;
  worktreeBusy: boolean;
  onSetWorktreeBusy: (busy: boolean) => void;
  runId?: string;
  messages: RookChatMessage[];
  codeReviewEntries: Record<string, CodeReviewEntry>;
  projectRecipes: ProjectRecipeSummary[];
  onRunTurnVerifyCheck: (turnIndex: number) => Promise<void>;
  onSendOrStagePrompt: (summary: string, fullPrompt: string) => void;
  onApplyWorktree?: () => Promise<void>;
  onDiscardWorktree?: () => Promise<void>;
}

export function WorktreeCompareModal({
  open,
  onOpenChange,
  activeProjectId,
  activeWorktree,
  worktreeSnapshot,
  selectedComparePath,
  onSelectComparePath,
  worktreeCompareError,
  onSetWorktreeCompareError,
  discardWorktreeConfirm,
  onSetDiscardWorktreeConfirm,
  worktreeBusy,
  onSetWorktreeBusy,
  runId,
  messages,
  codeReviewEntries,
  projectRecipes,
  onRunTurnVerifyCheck,
  onSendOrStagePrompt,
  onApplyWorktree,
  onDiscardWorktree,
}: WorktreeCompareModalProps) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen);
        if (!nextOpen) {
          onSetDiscardWorktreeConfirm(false);
          onSetWorktreeCompareError(undefined);
        }
      }}
    >
      <Dialog.Portal
        container={document.querySelector(".app-shell") ?? undefined}
      >
        <Dialog.Overlay className="palette-overlay rook-worktree-compare-overlay" />
        <Dialog.Content className="rook-worktree-compare-dialog">
          <svg
            className="anime-modal-reticles"
            viewBox="0 0 1120 780"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d="M2 18V2H18" />
            <path d="M1102 2H1118V18" />
            <path d="M2 762V778H18" />
            <path d="M1102 778H1118V762" />
          </svg>
          <header className="rook-worktree-compare-header">
            <div className="rook-worktree-compare-heading">
              <span className="rook-worktree-compare-kicker">
                ROOK // CANDIDATE REVIEW
              </span>
              <Dialog.Title>Review worktree changes</Dialog.Title>
              <Dialog.Description>
                Uncommitted candidate changes · {activeWorktree.branch}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                className="rook-worktree-compare-close"
                aria-label="Close review"
              >
                ×
              </button>
            </Dialog.Close>
          </header>

          <div className="rook-worktree-compare-summary" aria-live="polite">
            <span>
              <strong>{worktreeSnapshot?.files.length ?? 0}</strong> files
              changed
            </span>
            <span className="is-added">
              +
              {worktreeSnapshot?.files.reduce(
                (total, file) =>
                  total + (file.diff.match(/^\+(?!\+\+)/gm)?.length ?? 0),
                0,
              ) ?? 0}
            </span>
            <span className="is-removed">
              −
              {worktreeSnapshot?.files.reduce(
                (total, file) =>
                  total + (file.diff.match(/^-(?!--)/gm)?.length ?? 0),
                0,
              ) ?? 0}
            </span>
            {worktreeSnapshot && worktreeSnapshot.conflictCount > 0 && (
              <span className="rook-worktree-overlap-warning" role="status">
                {worktreeSnapshot.conflictCount} overlapping workspace{" "}
                {worktreeSnapshot.conflictCount === 1 ? "file" : "files"} ·
                cannot apply
              </span>
            )}
          </div>

          <div className="rook-worktree-compare-body">
            <div
              className="rook-worktree-compare-files"
              role="listbox"
              aria-label="Worktree changed files"
            >
              {!worktreeSnapshot || worktreeSnapshot.files.length === 0 ? (
                <div className="rook-worktree-empty">
                  <span aria-hidden="true">⌖</span>
                  <strong>No uncommitted changes</strong>
                  <small>Candidate worktree is clean.</small>
                </div>
              ) : (
                worktreeSnapshot.files.map((file) => {
                  const active =
                    (selectedComparePath ?? worktreeSnapshot.files[0]?.path) ===
                    file.path;
                  return (
                    <button
                      key={file.path}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`rook-worktree-file-row${active ? " is-active" : ""}`}
                      onClick={() => onSelectComparePath(file.path)}
                    >
                      <span className="rook-worktree-file-path">
                        {file.path.split("/").at(-1)}
                      </span>
                      <span className="rook-worktree-file-meta">
                        <span className="rook-worktree-file-directory">
                          {file.path.includes("/")
                            ? file.path.slice(0, file.path.lastIndexOf("/"))
                            : "root"}
                        </span>
                        <span className="rook-worktree-file-status">
                          {file.status}
                        </span>
                        {file.conflictsWithMain && (
                          <span className="rook-worktree-file-overlap">
                            overlap
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="rook-worktree-compare-diff">
              {(() => {
                const activeFile = worktreeSnapshot?.files.find(
                  (item) =>
                    item.path ===
                    (selectedComparePath ?? worktreeSnapshot.files[0]?.path),
                );
                if (!activeFile) {
                  return (
                    <p className="palette-empty">
                      Select a changed file to inspect its unified diff.
                    </p>
                  );
                }
                const diffLines = activeFile.diff
                  .split("\n")
                  .filter(
                    (line) =>
                      !line.startsWith("diff --git ") &&
                      !line.startsWith("index ") &&
                      !/^--- [ab]\//.test(line) &&
                      !/^\+\+\+ [ab]\//.test(line),
                  );
                if (!diffLines.some((line) => line.startsWith("@@"))) {
                  return (
                    <div className="rook-worktree-empty">
                      <strong>No text diff available</strong>
                      <small>This file may be binary or unchanged.</small>
                    </div>
                  );
                }
                return (
                  <pre className="rook-worktree-diff-pre">
                    {diffLines.map((line, i) => {
                      const cls =
                        line.startsWith("+") && !line.startsWith("+++")
                          ? "diff-line-add"
                          : line.startsWith("-") && !line.startsWith("---")
                            ? "diff-line-del"
                            : line.startsWith("@@")
                              ? "diff-line-hunk"
                              : "diff-line-ctx";
                      return (
                        <span key={i} className={`rook-diff-line ${cls}`}>
                          <span
                            className="rook-diff-line-number"
                            aria-hidden="true"
                          >
                            {line.startsWith("@@") ? "·" : ""}
                          </span>
                          <span className="rook-diff-line-content">
                            {line || " "}
                          </span>
                        </span>
                      );
                    })}
                  </pre>
                );
              })()}
            </div>
          </div>

          {worktreeCompareError && (
            <p className="rook-worktree-compare-error" role="alert">
              {worktreeCompareError}
            </p>
          )}

          {(() => {
            if (!activeWorktree || !activeProjectId) return null;
            const wtScope = `worktree:${activeWorktree.path}`;
            const storeResult =
              codeReviewEntries[codeReviewKey(activeProjectId, wtScope)]
                ?.result;
            const msgResult = [...messages]
              .reverse()
              .find((m) => m.autoReview?.scopeKey === wtScope)
              ?.autoReview?.result;
            const wtVerdict = storeResult ?? msgResult;
            if (!wtVerdict || wtVerdict.verdict !== "fix_before_merge") {
              return null;
            }
            const blocking = wtVerdict.defects.filter(
              (d) => d.severity === "must_fix",
            );
            return (
              <div className="rook-worktree-verdict-alert" role="alert">
                <span>
                  ⚠ INTERROGATE // FIX ·{" "}
                  {blocking.length || wtVerdict.defects.length} blocking root{" "}
                  {(blocking.length || wtVerdict.defects.length) === 1
                    ? "cause"
                    : "causes"}{" "}
                  unresolved. You can still apply manually, or fix in Rook
                  first.
                </span>
                {blocking.length > 0 && (
                  <button
                    type="button"
                    className="button button-quiet"
                    disabled={Boolean(runId)}
                    onClick={() => {
                      onOpenChange(false);
                      onSendOrStagePrompt(
                        `Fix ${blocking.length} worktree must-fix defect${blocking.length === 1 ? "" : "s"}`,
                        buildFixDefectsPrompt(
                          `Worktree (${activeWorktree.branch ?? "candidate"})`,
                          blocking,
                        ),
                      );
                    }}
                  >
                    Fix Must-Fix in Rook →
                  </button>
                )}
              </div>
            );
          })()}

          {discardWorktreeConfirm ? (
            <footer className="rook-worktree-compare-footer is-confirming">
              <span>
                Discard candidate and delete its worktree? This cannot be
                undone.
              </span>
              <button
                type="button"
                className="button button-quiet"
                disabled={worktreeBusy}
                onClick={() => onSetDiscardWorktreeConfirm(false)}
              >
                Keep worktree
              </button>
              <button
                type="button"
                className="button anime-btn-danger anime-cta-chamfer"
                disabled={worktreeBusy}
                onClick={async () => {
                  if (!onDiscardWorktree) return;
                  onSetWorktreeBusy(true);
                  onSetWorktreeCompareError(undefined);
                  try {
                    await onDiscardWorktree();
                    onOpenChange(false);
                  } catch (failure) {
                    onSetWorktreeCompareError(
                      errorMessage(
                        failure,
                        "Candidate worktree could not be discarded.",
                      ),
                    );
                  } finally {
                    onSetWorktreeBusy(false);
                  }
                }}
              >
                {worktreeBusy ? "Discarding…" : "Discard candidate"}
              </button>
            </footer>
          ) : (
            <footer className="rook-worktree-compare-footer">
              <button
                type="button"
                className="button button-quiet"
                disabled={worktreeBusy || !onDiscardWorktree}
                onClick={() => onSetDiscardWorktreeConfirm(true)}
              >
                Discard candidate
              </button>
              <div className="rook-worktree-compare-footer-actions">
                {projectRecipes[0] && (
                  <button
                    type="button"
                    className="button button-quiet"
                    disabled={worktreeBusy || Boolean(runId)}
                    onClick={() => void onRunTurnVerifyCheck(messages.length)}
                  >
                    Verify
                  </button>
                )}
                <button
                  type="button"
                  className="button button-primary anime-cta-chamfer"
                  disabled={
                    worktreeBusy ||
                    Boolean(runId) ||
                    !worktreeSnapshot?.files.length ||
                    worktreeSnapshot.conflictCount > 0 ||
                    !onApplyWorktree
                  }
                  onClick={async () => {
                    if (!onApplyWorktree) return;
                    onSetWorktreeBusy(true);
                    onSetWorktreeCompareError(undefined);
                    try {
                      await onApplyWorktree();
                      onOpenChange(false);
                    } catch (failure) {
                      onSetWorktreeCompareError(
                        errorMessage(
                          failure,
                          "Candidate worktree edits could not be applied.",
                        ),
                      );
                    } finally {
                      onSetWorktreeBusy(false);
                    }
                  }}
                >
                  {worktreeBusy ? "Applying…" : "Apply to workspace"}
                </button>
              </div>
            </footer>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
