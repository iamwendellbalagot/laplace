import type { ReactNode } from "react";
import type {
  ExecutionRecord,
  QualityRun,
  WorkspaceReviewSnapshot,
} from "../../services/contracts";
import type { DiffLensEntry } from "./diff-lens-runner";
import type { CodeReviewEntry } from "./code-review-runner";
import {
  getCodeReviewButtonPresentation,
  useReviewClockTick,
} from "./CodeReviewProgressPanel";
import type { ReviewCompareRange } from "./review-domain";

export type ReviewScopeMode = "head" | "last_review" | "history";

export interface ReviewBatchLensProgress {
  running: boolean;
  completed: number;
  total: number;
  currentFile?: string;
}

export type BatchLensProgress = ReviewBatchLensProgress;

export function ReviewHeaderBar({
  snapshot,
  branchControl,
  branchPending,
  scopeMode,
  prSelected,
  compareRange,
  fileCount,
  totalAdded,
  totalRemoved,
  loading,
  actionPending,
  lensEntry,
  codeReviewEntry,
  batchLensProgress,
  latestQualityRun,
  latestQualityStale,
  onSelectScope,
  onSelectPR,
  onClearCompare,
  onRunDiffLens,
  onCancelDiffLens,
  onOpenCodeReview,
  onCopySummary,
  onRefresh,
  onOpenQuality,
  codeReviewActive = false,
  checkpointsOpen = false,
  onToggleCheckpoints,
}: {
  snapshot?: WorkspaceReviewSnapshot;
  branchControl?: ReactNode;
  branchPending?: boolean;
  scopeMode: ReviewScopeMode;
  prSelected: boolean;
  compareRange: ReviewCompareRange | null;
  fileCount: number;
  totalAdded: number;
  totalRemoved: number;
  loading: boolean;
  actionPending: boolean;
  lensEntry?: DiffLensEntry;
  codeReviewEntry?: CodeReviewEntry;
  batchLensProgress?: ReviewBatchLensProgress | null;
  latestQualityRun?: QualityRun | null;
  latestQualityStale?: boolean;
  executions?: ExecutionRecord[];
  onSelectScope: (next: ReviewScopeMode) => void;
  onSelectPR: () => void;
  onClearCompare: () => void;
  onRunDiffLens: () => void;
  onCancelDiffLens: () => void;
  onOpenCodeReview: () => void;
  onCopySummary: () => void;
  onRefresh: () => void;
  onOpenQuality: () => void;
  codeReviewActive?: boolean;
  checkpointsOpen?: boolean;
  onToggleCheckpoints?: () => void;
}) {
  const isBatchRunning = Boolean(batchLensProgress?.running);
  const isSingleRunning = lensEntry?.status === "running";
  const lensRunning = isBatchRunning || isSingleRunning;
  const codeReviewBusy =
    codeReviewEntry?.status === "collecting" ||
    codeReviewEntry?.status === "running";
  const reviewNow = useReviewClockTick(codeReviewBusy);
  const reviewButton = getCodeReviewButtonPresentation(
    codeReviewEntry,
    reviewNow,
    fileCount === 0
      ? "Open AI Review to compare branches"
      : "Open full-page senior AI Review",
  );
  const isArchive = scopeMode === "history" && Boolean(compareRange);
  const workingTabActive = !prSelected && !codeReviewActive;
  const beaconTone =
    prSelected || codeReviewActive
      ? "is-active"
      : isArchive
        ? "is-archive"
        : fileCount > 0
          ? "is-active"
          : "is-standby";
  const beaconLabel = prSelected
    ? "PR COMPOSER"
    : codeReviewActive
      ? "AI REVIEW"
      : isArchive
        ? "ARCHIVE COMPARE"
        : scopeMode === "last_review"
          ? "CHECKPOINT DELTA"
          : fileCount > 0
            ? "WORKING TREE"
            : "STANDBY";

  return (
    <header className="rev-command-bar" aria-label="Delta command header">
      <div className="rev-command-main">
        <div className="rev-brand-group">
          <span className="rev-reticle-badge" aria-hidden="true">
            ⌖
          </span>
          <div className="rev-title-stack">
            <div className="rev-title-row">
              <span className="rev-kicker">REV-01 // DELTA &amp; GEN-LENS</span>
              <span className={`rev-status-badge ${beaconTone}`}>
                <span className="rev-led" aria-hidden="true" />
                {beaconLabel}
              </span>
            </div>
            <div className="rev-title-row">
              <h1 id="screen-title" className="rev-title">
                Delta
              </h1>
              {snapshot && (
                <div className="rev-meta-strip">
                  {branchControl ?? (
                    <span className="rev-branch-chip">
                      {snapshot.branch ?? "detached"}
                    </span>
                  )}
                  <span>HEAD {snapshot.headRevision.slice(0, 8)}</span>
                  <span>{fileCount} file(s)</span>
                  {(totalAdded > 0 || totalRemoved > 0) && (
                    <span className="rev-delta-pill">
                      <em className="is-add">+{totalAdded}</em>{" "}
                      <em className="is-del">-{totalRemoved}</em>
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div
          className="rev-scope-tabs"
          role="tablist"
          aria-label="Review diff scope"
        >
          <button
            type="button"
            role="tab"
            aria-selected={workingTabActive && scopeMode === "head"}
            className={`rev-scope-tab${workingTabActive && scopeMode === "head" ? " is-active" : ""}`}
            onClick={() => onSelectScope("head")}
            disabled={branchPending}
          >
            <span className="rev-scope-code">01</span>
            <span>Working Tree</span>
            {snapshot && (
              <span className="rev-scope-count">
                {snapshot.changedFiles.length}
              </span>
            )}
          </button>
          {snapshot?.checkpoints?.length ? (
            <button
              type="button"
              role="tab"
              aria-selected={workingTabActive && scopeMode === "last_review"}
              className={`rev-scope-tab${workingTabActive && scopeMode === "last_review" ? " is-active" : ""}`}
              title={
                snapshot.checkpoints.find(
                  (checkpoint) =>
                    checkpoint.id === snapshot.selectedCheckpointId,
                )?.label ?? "Since checkpoint"
              }
              onClick={() => onSelectScope("last_review")}
              disabled={branchPending}
            >
              <span className="rev-scope-code">02</span>
              <span>Checkpoint</span>
              <span className="rev-scope-count">
                {snapshot.changedSinceCheckpoint.length}
              </span>
            </button>
          ) : null}
          <button
            type="button"
            role="tab"
            aria-selected={workingTabActive && scopeMode === "history"}
            className={`rev-scope-tab${workingTabActive && scopeMode === "history" ? " is-active" : ""}`}
            onClick={() => onSelectScope("history")}
            disabled={branchPending}
          >
            <span className="rev-scope-code">03</span>
            <span>History</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={codeReviewActive}
            className={`rev-scope-tab${codeReviewActive ? " is-active" : ""}`}
            title={reviewButton.title}
            onClick={onOpenCodeReview}
            disabled={branchPending}
          >
            <span className="rev-scope-code">04</span>
            {reviewButton.busy && (
              <span className="rev-review-pulse" aria-hidden="true" />
            )}
            <span>AI Review</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={prSelected}
            className={`rev-scope-tab${prSelected ? " is-active" : ""}`}
            onClick={onSelectPR}
            disabled={branchPending}
          >
            <span className="rev-scope-code">05</span>
            <span>PR</span>
          </button>
        </div>

        <div className="rev-command-actions">
          {snapshot && (
            <span
              className={`rev-verify-chip ${snapshot.hasFreshPassingCheck ? "is-pass" : "is-stale"}`}
              title={`Digest ${snapshot.sourceDigest.slice(0, 8)}`}
            >
              {snapshot.hasFreshPassingCheck ? "VERIFY PASS" : "VERIFY STALE"}
            </span>
          )}
          {latestQualityRun && (
            <button
              type="button"
              className="rev-chip-btn"
              onClick={onOpenQuality}
              title="Open Code Quality workbench"
            >
              QL {latestQualityRun.findings.length}
              {latestQualityStale ? "*" : ""} ↗
            </button>
          )}
          {lensRunning ? (
            <button
              type="button"
              className="button button-quiet rev-compact-btn is-cyan"
              onClick={onCancelDiffLens}
            >
              Stop Lens
            </button>
          ) : (
            <button
              type="button"
              className="button button-quiet rev-compact-btn is-cyan"
              disabled={fileCount === 0 || actionPending || loading}
              title={
                isArchive
                  ? "Scan all files in this commit with Gen-Lens"
                  : "Scan all changed files with Gen-Lens"
              }
              onClick={onRunDiffLens}
            >
              Gen-Lens Scan ↗
            </button>
          )}
          {!isArchive && onToggleCheckpoints && (
            <button
              type="button"
              className={`rev-chip-btn${checkpointsOpen ? " is-active" : ""}`}
              aria-pressed={checkpointsOpen}
              title="Show or hide checkpoint recovery"
              onClick={onToggleCheckpoints}
            >
              Checkpoints
              {snapshot?.checkpoints?.length
                ? ` ${snapshot.checkpoints.length}`
                : ""}
            </button>
          )}
          <button
            type="button"
            className="button button-quiet rev-compact-btn"
            disabled={!snapshot}
            onClick={onCopySummary}
          >
            Summary
          </button>
          <button
            type="button"
            className="button button-quiet rev-compact-btn"
            disabled={loading}
            onClick={onRefresh}
          >
            {loading ? "Sync…" : "Refresh"}
          </button>
        </div>
      </div>

      {(isArchive || lensRunning) && (
        <div
          className={`rev-command-footer${lensRunning ? " is-scanning" : ""}`}
        >
          {isArchive && compareRange ? (
            <div className="rev-archive-strip">
              <span className="rev-archive-tag">READ-ONLY ARCHIVE</span>
              <code>
                {compareRange.baseRef === "EMPTY_TREE"
                  ? "ROOT"
                  : compareRange.baseRef.slice(0, 8)}
                ..{compareRange.headRef.slice(0, 8)}
              </code>
              <span className="rev-archive-label">{compareRange.label}</span>
              <button
                type="button"
                className="rev-mini-btn"
                onClick={onClearCompare}
              >
                ← Working Tree
              </button>
            </div>
          ) : null}
          {lensRunning && (
            <>
              <span className="rev-scan-copy">
                {isBatchRunning
                  ? `GEN-LENS // Scanning commit changes (${Math.min(
                      (batchLensProgress?.completed ?? 0) + 1,
                      batchLensProgress?.total ?? 1,
                    )}/${batchLensProgress?.total ?? 0} files${
                      batchLensProgress?.currentFile
                        ? ` · ${batchLensProgress.currentFile}`
                        : ""
                    })…`
                  : "GEN-LENS // Analyzing active diff hunks via ephemeral Rook Ask…"}
              </span>
              <div className="rev-command-sweep" aria-hidden="true" />
            </>
          )}
        </div>
      )}
    </header>
  );
}
