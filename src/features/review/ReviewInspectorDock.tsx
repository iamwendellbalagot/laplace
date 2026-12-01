import { useMemo, useState, type RefObject } from "react";
import type {
  BehaviorComparisonRecord,
  ExecutionRecord,
  GitBlameCommit,
  GitFileBlame,
  ImpactFileAnalysis,
  ProjectRecipeSummary,
  QualityRun,
  ReviewComment,
  ReviewCommitSummary,
  WorkspaceImpactReport,
  WorkspaceReviewSnapshot,
} from "../../services/contracts";
import {
  comparisonOutcomeLabel,
  comparisonOutcomeTone,
} from "../compare/comparison-helpers";
import type { DiffHunk } from "./diff-hunks";
import { impactRoleLabel } from "./diff-hunks";
import type { DiffLensFinding, DiffLensRisk } from "./diff-lens";
import { diffLensKey } from "./diff-lens";
import type { DiffLensEntry } from "./diff-lens-runner";
import type { BatchLensProgress } from "./ReviewHeaderBar";
import { formatRelativeAge, lookupBlameForLine } from "./review-domain";

export type ReviewInspectorTab = "lens" | "notes" | "verify";

export interface GitIdentityDraft {
  name: string;
  email: string;
  global: boolean;
  source?: string;
}

function commitBlockedReason(
  snapshot: WorkspaceReviewSnapshot,
  selectedCount: number,
  commitMessage: string,
  allowUnverified: boolean,
): string | undefined {
  if (selectedCount === 0) return "Select at least one file to commit.";
  if (!commitMessage.trim()) return "Add a commit message.";
  if (!snapshot.hasFreshPassingCheck && !allowUnverified) {
    return "Run verification or allow unverified changes to commit.";
  }
  return undefined;
}

export function ReviewInspectorDock({
  tab,
  onTabChange,
  snapshot,
  selectedFile,
  cursorLine,
  blame,
  activeHunk,
  lensEntry,
  lensStale,
  allLensEntries,
  batchLensProgress,
  allFiles,
  onSelectFile,
  scope,
  impactReport,
  activeFileImpact,
  isArchiveMode,
  isCheckpointScope,
  selectedPaths,
  fileComments,
  unresolvedCount,
  commentBody,
  commentLine,
  commentInputRef,
  onCommentBodyChange,
  onCommentLineChange,
  onAddComment,
  onToggleComment,
  onSendNotesToRook,
  onRunDiffLens,
  onCancelDiffLens,
  onLensFindingToNote,
  onLensFindingAskRook,
  onLensFindingFixRook,
  onInspectBlameCommit,
  onOpenInEditor,
  onOpenVerify,
  onOpenQuality,
  latestQualityRun,
  latestQualityStale,
  executions,
  recipes,
  workspaceTrusted,
  actionPending,
  commitMessage,
  allowUnverified,
  onCommitMessageChange,
  onAllowUnverifiedChange,
  onCommit,
  commitError,
  identityDraft,
  onIdentityDraftChange,
  onSaveIdentity,
  onCancelIdentity,
  onRunQuickRecipe,
  onRunQuickCheck,
  comparisons,
  projectId,
  onReloadReview,
  onError,
}: {
  tab: ReviewInspectorTab;
  onTabChange: (next: ReviewInspectorTab) => void;
  snapshot?: WorkspaceReviewSnapshot;
  selectedFile?: string;
  cursorLine: number;
  blame?: GitFileBlame | null;
  activeHunk?: DiffHunk;
  lensEntry?: DiffLensEntry;
  lensStale: boolean;
  allLensEntries?: Record<string, DiffLensEntry>;
  batchLensProgress?: BatchLensProgress | null;
  allFiles?: Array<{ path: string }>;
  onSelectFile?: (path: string) => void;
  scope?: string;
  impactReport?: WorkspaceImpactReport;
  activeFileImpact?: ImpactFileAnalysis;
  isArchiveMode: boolean;
  isCheckpointScope: boolean;
  selectedPaths: string[];
  fileComments: ReviewComment[];
  unresolvedCount: number;
  commentBody: string;
  commentLine: string;
  commentInputRef: RefObject<HTMLInputElement | null>;
  onCommentBodyChange: (v: string) => void;
  onCommentLineChange: (v: string) => void;
  onAddComment: () => Promise<void>;
  onToggleComment: (id: string, resolved: boolean) => Promise<void>;
  onSendNotesToRook: () => void;
  onRunDiffLens: () => void;
  onCancelDiffLens: () => void;
  onLensFindingToNote: (finding: DiffLensFinding) => void;
  onLensFindingAskRook: (finding: DiffLensFinding) => void;
  onLensFindingFixRook: (finding: DiffLensFinding) => void;
  onInspectBlameCommit: (commit: GitBlameCommit) => void;
  onOpenInEditor: (path: string) => void;
  onOpenVerify: () => void;
  onOpenQuality: () => void;
  latestQualityRun?: QualityRun | null;
  latestQualityStale?: boolean;
  executions: ExecutionRecord[];
  recipes: ProjectRecipeSummary[];
  workspaceTrusted: boolean;
  actionPending: boolean;
  commitMessage: string;
  allowUnverified: boolean;
  onCommitMessageChange: (v: string) => void;
  onAllowUnverifiedChange: (v: boolean) => void;
  onCommit: () => Promise<void>;
  commitError?: string;
  identityDraft?: GitIdentityDraft;
  onIdentityDraftChange: (patch: Partial<GitIdentityDraft>) => void;
  onSaveIdentity: () => Promise<void>;
  onCancelIdentity: () => void;
  onRunQuickRecipe?: (name: string) => Promise<void>;
  onRunQuickCheck?: (program: string, args: string[]) => Promise<void>;
  comparisons: BehaviorComparisonRecord[];
  projectId: string;
  onReloadReview: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [notesFilter, setNotesFilter] = useState<"all" | "open">("all");
  const blockedReason = snapshot
    ? commitBlockedReason(
        snapshot,
        selectedPaths.length,
        commitMessage,
        allowUnverified,
      )
    : undefined;

  const activeBlameCommit = useMemo(
    () => lookupBlameForLine(blame, cursorLine),
    [blame, cursorLine],
  );

  const lensResult = lensEntry?.result ?? null;
  const activeLensHunk = useMemo(() => {
    if (!lensResult) return undefined;
    if (activeHunk) {
      return (
        lensResult.hunks.find((h) => h.hunkIndex === activeHunk.index) ??
        lensResult.hunks[0]
      );
    }
    return lensResult.hunks[0];
  }, [activeHunk, lensResult]);

  const totalLensFindings = useMemo(
    () => lensResult?.hunks.reduce((sum, h) => sum + h.findings.length, 0) ?? 0,
    [lensResult],
  );

  const commitRollup = useMemo(() => {
    if (!allLensEntries || !allFiles || allFiles.length === 0) return null;
    let scanned = 0;
    let errors = 0;
    let totalFindings = 0;
    let highestRisk: DiffLensRisk = "low";
    const fileEntries: Array<{
      path: string;
      entry: DiffLensEntry;
      risk: DiffLensRisk;
    }> = [];

    for (const file of allFiles) {
      const key = diffLensKey(projectId, file.path, scope);
      const entry = allLensEntries[key];
      if (!entry) continue;
      if (entry.status === "ready" && entry.result) {
        scanned++;
        const r = entry.result.overallRisk;
        if (r === "high") highestRisk = "high";
        else if (r === "medium" && highestRisk !== "high")
          highestRisk = "medium";
        const findingsCount = entry.result.hunks.reduce(
          (sum, h) => sum + h.findings.length,
          0,
        );
        totalFindings += findingsCount;
        fileEntries.push({ path: file.path, entry, risk: r });
      } else if (entry.status === "error") {
        errors++;
        fileEntries.push({ path: file.path, entry, risk: "low" });
      }
    }

    if (scanned === 0 && errors === 0 && !batchLensProgress?.running) {
      return null;
    }

    return {
      scanned,
      errors,
      total: allFiles.length,
      highestRisk,
      totalFindings,
      fileEntries,
    };
  }, [allFiles, allLensEntries, batchLensProgress?.running, projectId, scope]);

  const visibleComments = useMemo(
    () =>
      notesFilter === "open"
        ? fileComments.filter((c) => !c.resolved)
        : fileComments,
    [fileComments, notesFilter],
  );

  const projectChecks = useMemo(
    () => executions.filter((item) => item.projectId === projectId),
    [executions, projectId],
  );

  const handleInspectBlameSha = (commit: GitBlameCommit) => {
    const fakeSummary: ReviewCommitSummary = {
      sha: commit.sha,
      shortSha: commit.shortSha,
      parentShas: [],
      refs: [],
      subject: commit.summary,
      author: commit.author,
      committedAt: commit.authoredAt,
    };
    void fakeSummary;
    onInspectBlameCommit(commit);
  };

  return (
    <aside className="rev-dock" aria-label="Telemetry dock and commit">
      <div
        className="rev-dock-tabs"
        role="tablist"
        aria-label="Inspector views"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "lens"}
          className={`rev-dock-tab${tab === "lens" ? " is-active" : ""}`}
          onClick={() => onTabChange("lens")}
        >
          <span>01 Lens</span>
          {(commitRollup?.totalFindings ?? totalLensFindings) > 0 && (
            <span className="rev-tab-badge is-warn">
              {commitRollup?.totalFindings ?? totalLensFindings}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "notes"}
          className={`rev-dock-tab${tab === "notes" ? " is-active" : ""}`}
          onClick={() => onTabChange("notes")}
        >
          <span>02 Notes</span>
          {fileComments.length > 0 && (
            <span className="rev-tab-badge">{fileComments.length}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "verify"}
          className={`rev-dock-tab${tab === "verify" ? " is-active" : ""}`}
          onClick={() => onTabChange("verify")}
        >
          <span>03 Verify</span>
        </button>
      </div>

      <div className="rev-dock-scroll">
        {tab === "lens" && (
          <>
            <section
              className="rev-panel-card"
              aria-label="Git blame telemetry"
            >
              <div className="rev-panel-head">
                <span className="rev-kicker">
                  GITLENS // LINE {cursorLine || 1}
                </span>
                {activeBlameCommit && (
                  <code className="rev-sha-pill">
                    {activeBlameCommit.shortSha}
                  </code>
                )}
              </div>
              {activeBlameCommit ? (
                <div className="rev-blame-card">
                  <div className="rev-blame-author-row">
                    <strong>{activeBlameCommit.author}</strong>
                    <span>
                      {activeBlameCommit.uncommitted
                        ? "uncommitted"
                        : formatRelativeAge(activeBlameCommit.authoredAt)}
                    </span>
                  </div>
                  <p className="rev-blame-summary">
                    {activeBlameCommit.summary || "No commit summary"}
                  </p>
                  {!activeBlameCommit.uncommitted && (
                    <button
                      type="button"
                      className="rev-mini-btn"
                      onClick={() => handleInspectBlameSha(activeBlameCommit)}
                    >
                      Inspect commit {activeBlameCommit.shortSha} ↗
                    </button>
                  )}
                </div>
              ) : (
                <p className="rev-muted-copy">
                  {selectedFile
                    ? "Select a tracked line in the modified pane to inspect commit authorship."
                    : "Select a file to inspect Git blame telemetry."}
                </p>
              )}
            </section>

            {commitRollup && (
              <section
                className="rev-panel-card rev-lens-rollup-card"
                aria-label="Commit Gen-Lens audit rollup"
              >
                <div className="rev-panel-head">
                  <span className="rev-kicker">COMMIT GEN-LENS ROLLUP</span>
                  {commitRollup.scanned > 0 && (
                    <span
                      className={`rev-risk-pill is-${commitRollup.highestRisk}`}
                    >
                      {commitRollup.highestRisk.toUpperCase()} RISK
                    </span>
                  )}
                </div>
                <div className="rev-rollup-metrics">
                  <div className="rev-rollup-stat">
                    <span className="rev-stat-value">
                      {commitRollup.scanned}/{commitRollup.total}
                    </span>
                    <span className="rev-stat-label">Files Audited</span>
                  </div>
                  <div className="rev-rollup-stat">
                    <span className="rev-stat-value">
                      {commitRollup.totalFindings}
                    </span>
                    <span className="rev-stat-label">Risk Flags</span>
                  </div>
                  {commitRollup.errors > 0 && (
                    <div className="rev-rollup-stat is-warn">
                      <span className="rev-stat-value">
                        {commitRollup.errors}
                      </span>
                      <span className="rev-stat-label">Errors</span>
                    </div>
                  )}
                </div>
                {commitRollup.fileEntries.length > 0 && (
                  <div className="rev-rollup-files">
                    {commitRollup.fileEntries.map(({ path, entry, risk }) => {
                      const isSelected = path === selectedFile;
                      const base = path.split("/").at(-1) || path;
                      return (
                        <button
                          key={path}
                          type="button"
                          className={`rev-rollup-file-chip${isSelected ? " is-active" : ""}`}
                          onClick={() => onSelectFile?.(path)}
                          title={path}
                        >
                          <span
                            className={`rev-file-lens-dot is-${entry.status === "error" ? "error" : risk}`}
                          />
                          <span className="rev-rollup-file-name">{base}</span>
                          {entry.result && (
                            <span className={`rev-kind-tag is-${risk}`}>
                              {risk.toUpperCase()}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            <section
              className="rev-panel-card"
              aria-label="Generative diff lens"
            >
              <div className="rev-panel-head">
                <span className="rev-kicker">
                  {selectedFile
                    ? `FILE LENS // ${selectedFile.split("/").at(-1) || selectedFile}`
                    : "GEN-LENS // AI DIFF AUDIT"}
                </span>
                {lensResult && (
                  <span
                    className={`rev-risk-pill is-${lensResult.overallRisk}`}
                  >
                    {lensResult.overallRisk.toUpperCase()} RISK
                  </span>
                )}
              </div>

              {lensEntry?.status === "running" ? (
                <div className="rev-lens-running">
                  <p className="rev-muted-copy">
                    Scanning hunks via ephemeral Rook Ask…
                  </p>
                  <button
                    type="button"
                    className="rev-mini-btn"
                    onClick={onCancelDiffLens}
                  >
                    Cancel scan
                  </button>
                </div>
              ) : lensEntry?.status === "error" ? (
                <div className="rev-lens-error-box" role="alert">
                  <p className="inline-error">
                    {lensEntry.error?.message || "Gen-Lens scan failed."}
                  </p>
                  <p className="rev-muted-copy">
                    Ensure an AI model is configured in Rook dock to run
                    Gen-Lens diff analysis.
                  </p>
                  <button
                    type="button"
                    className="button button-primary anime-cta-chamfer rev-compact-btn"
                    disabled={!selectedFile}
                    onClick={onRunDiffLens}
                  >
                    Retry Gen-Lens ↗
                  </button>
                </div>
              ) : lensResult ? (
                <div className="rev-lens-body">
                  {lensStale && (
                    <div className="rev-stale-chip">
                      Source changed since last scan ·{" "}
                      <button
                        type="button"
                        className="rev-inline-btn"
                        onClick={onRunDiffLens}
                      >
                        Re-scan
                      </button>
                    </div>
                  )}
                  <p className="rev-lens-summary">{lensResult.summary}</p>
                  {activeLensHunk && (
                    <div className="rev-lens-hunk-box">
                      <div className="rev-lens-hunk-head">
                        <span className="rev-kicker">
                          HUNK {activeLensHunk.hunkIndex + 1} INTENT
                        </span>
                        <span
                          className={`rev-risk-pill is-${activeLensHunk.risk}`}
                        >
                          {activeLensHunk.risk.toUpperCase()}
                        </span>
                      </div>
                      <p className="rev-lens-intent">{activeLensHunk.intent}</p>
                      {activeLensHunk.findings.length === 0 ? (
                        <p className="rev-muted-copy">
                          No bugs or risk flags detected in this hunk.
                        </p>
                      ) : (
                        <ul className="rev-lens-findings">
                          {activeLensHunk.findings.map((finding) => (
                            <li key={finding.id} className="rev-lens-finding">
                              <div className="rev-lens-finding-top">
                                <span
                                  className={`rev-kind-tag is-${finding.kind}`}
                                >
                                  {finding.kind.replace("_", " ").toUpperCase()}
                                </span>
                                <code>L{finding.line}</code>
                              </div>
                              <strong>{finding.title}</strong>
                              <p>{finding.detail}</p>
                              <div className="rev-lens-finding-actions">
                                <button
                                  type="button"
                                  className="rev-mini-btn"
                                  onClick={() => onLensFindingToNote(finding)}
                                >
                                  + Note
                                </button>
                                <button
                                  type="button"
                                  className="rev-mini-btn"
                                  onClick={() => onLensFindingAskRook(finding)}
                                >
                                  Ask Rook
                                </button>
                                {!isArchiveMode && (
                                  <button
                                    type="button"
                                    className="rev-mini-btn is-accent"
                                    onClick={() =>
                                      onLensFindingFixRook(finding)
                                    }
                                  >
                                    Fix w/ Rook ↗
                                  </button>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  <div className="rev-lens-footer">
                    <span>{lensResult.modelName ?? "Rook Ask"}</span>
                    <button
                      type="button"
                      className="rev-mini-btn"
                      onClick={onRunDiffLens}
                    >
                      Re-scan ↗
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rev-lens-standby">
                  <p className="rev-muted-copy">
                    Run an ephemeral Rook audit on this file&apos;s hunks to
                    explain intent, edge cases, and missing tests.
                  </p>
                  <button
                    type="button"
                    className="button button-primary anime-cta-chamfer rev-compact-btn"
                    disabled={!selectedFile}
                    onClick={onRunDiffLens}
                  >
                    Scan File w/ Gen-Lens ↗
                  </button>
                </div>
              )}
            </section>

            {impactReport && (
              <section
                className="rev-panel-card"
                aria-label="Blast radius telemetry"
              >
                <div className="rev-panel-head">
                  <span className="rev-kicker">BLAST RADIUS</span>
                  {activeFileImpact && (
                    <span className="status-pill">
                      {impactRoleLabel(activeFileImpact.role)}
                    </span>
                  )}
                </div>
                {impactReport.warnings.length > 0 && (
                  <ul className="review-warning-list">
                    {impactReport.warnings.map((warning) => (
                      <li
                        key={warning.kind}
                        className={`review-warning-item is-${warning.severity}`}
                      >
                        <p>{warning.message}</p>
                        {warning.paths.length > 0 && (
                          <div className="review-warning-paths">
                            {warning.paths.slice(0, 4).map((p) => (
                              <button
                                key={p}
                                type="button"
                                className="review-inline-link"
                                onClick={() => onOpenInEditor(p)}
                              >
                                {p}
                              </button>
                            ))}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {activeFileImpact ? (
                  <div className="review-impact-details">
                    {activeFileImpact.staleNote && (
                      <div className="review-stale-note-box" role="status">
                        <strong>Stale context note</strong>
                        <p>{activeFileImpact.staleNote.summary}</p>
                      </div>
                    )}
                    <div className="review-impact-group">
                      <small>
                        Direct callers ({activeFileImpact.directCallers.length})
                      </small>
                      {activeFileImpact.directCallers.length === 0 ? (
                        <p className="rev-muted-copy">
                          No observed workspace importers.
                        </p>
                      ) : (
                        <ul className="review-impact-links">
                          {activeFileImpact.directCallers
                            .slice(0, 5)
                            .map((caller) => (
                              <li key={caller.filePath}>
                                <button
                                  type="button"
                                  className="review-inline-link"
                                  onClick={() =>
                                    onOpenInEditor(caller.filePath)
                                  }
                                >
                                  {caller.filePath}
                                  {caller.line ? `:${caller.line}` : ""}
                                </button>
                                <span className="status-pill">
                                  {caller.alsoChanged ? "in diff" : "untouched"}
                                </span>
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>
                    <div className="review-impact-group">
                      <small>
                        Related tests ({activeFileImpact.relatedTests.length})
                      </small>
                      {activeFileImpact.relatedTests.length === 0 ? (
                        <p className="rev-muted-copy">
                          No linked tests matched.
                        </p>
                      ) : (
                        <ul className="review-impact-links">
                          {activeFileImpact.relatedTests
                            .slice(0, 5)
                            .map((test) => (
                              <li key={test.filePath}>
                                <button
                                  type="button"
                                  className="review-inline-link"
                                  onClick={() => onOpenInEditor(test.filePath)}
                                >
                                  {test.filePath}
                                </button>
                                <span className="status-pill">
                                  {test.provenance}
                                </span>
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="rev-muted-copy">
                    Select a changed file to inspect callers and tests.
                  </p>
                )}
                {impactReport.recommendedChecks.length > 0 && (
                  <div className="review-impact-group">
                    <small>Recommended checks</small>
                    {impactReport.recommendedChecks.slice(0, 3).map((chk) => (
                      <div className="review-check-row" key={chk.id}>
                        <span title={chk.reason}>{chk.label}</span>
                        {workspaceTrusted &&
                          (onRunQuickRecipe || onRunQuickCheck) && (
                            <button
                              type="button"
                              className="rev-mini-btn"
                              disabled={actionPending}
                              onClick={() => {
                                const promise =
                                  chk.recipeName && onRunQuickRecipe
                                    ? onRunQuickRecipe(chk.recipeName)
                                    : onRunQuickCheck?.(chk.program, chk.args);
                                void promise
                                  ?.then(() => onReloadReview())
                                  .catch((err) =>
                                    onError(
                                      err instanceof Error
                                        ? err.message
                                        : "Check failed to run.",
                                    ),
                                  );
                              }}
                            >
                              {chk.isFresh ? "Re-run ✓" : "Run"}
                            </button>
                          )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}

        {tab === "notes" && (
          <section className="rev-panel-card" aria-label="Review notes">
            <div className="rev-panel-head">
              <span className="rev-kicker">
                NOTES // {fileComments.length} ON FILE
              </span>
              <div className="rev-mini-toggle">
                <button
                  type="button"
                  className={notesFilter === "all" ? "is-active" : ""}
                  onClick={() => setNotesFilter("all")}
                >
                  All
                </button>
                <button
                  type="button"
                  className={notesFilter === "open" ? "is-active" : ""}
                  onClick={() => setNotesFilter("open")}
                >
                  Open
                </button>
              </div>
            </div>

            {selectedFile && (
              <form
                className="review-comment-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void onAddComment();
                }}
              >
                <input
                  className="review-line-input"
                  inputMode="numeric"
                  placeholder={cursorLine > 0 ? `L${cursorLine}` : "Ln"}
                  aria-label="Line number (optional)"
                  value={commentLine}
                  onChange={(event) => onCommentLineChange(event.target.value)}
                />
                <input
                  ref={commentInputRef}
                  className="review-body-input"
                  placeholder={`Note for ${selectedFile.split("/").at(-1)}…`}
                  aria-label="Review note"
                  value={commentBody}
                  onChange={(event) => onCommentBodyChange(event.target.value)}
                />
                <button
                  type="submit"
                  className="button button-quiet rev-compact-btn"
                  disabled={actionPending || !commentBody.trim()}
                >
                  Add
                </button>
              </form>
            )}

            {cursorLine > 0 && selectedFile && !commentLine && (
              <button
                type="button"
                className="rev-mini-btn"
                onClick={() => onCommentLineChange(String(cursorLine))}
              >
                Pin cursor line L{cursorLine}
              </button>
            )}

            {visibleComments.length > 0 ? (
              <ul className="review-comment-list">
                {visibleComments.map((comment) => (
                  <li
                    key={comment.id}
                    className={comment.resolved ? "is-resolved" : ""}
                  >
                    <div>
                      <strong>
                        {comment.filePath.split("/").at(-1)}
                        {comment.lineNumber ? `:${comment.lineNumber}` : ""}
                      </strong>
                      <p>{comment.body}</p>
                    </div>
                    <button
                      type="button"
                      className="rev-mini-btn"
                      onClick={() =>
                        void onToggleComment(comment.id, !comment.resolved)
                      }
                    >
                      {comment.resolved ? "Reopen" : "Resolve"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rev-muted-copy">
                No review notes on this file yet.
              </p>
            )}

            {unresolvedCount > 0 && (
              <button
                type="button"
                className="button button-primary anime-cta-chamfer rev-compact-btn"
                disabled={actionPending}
                onClick={onSendNotesToRook}
              >
                Send {unresolvedCount} open note(s) to Rook ↗
              </button>
            )}
          </section>
        )}

        {tab === "verify" && (
          <section
            className="rev-panel-card"
            aria-label="Verification and quality"
          >
            <div className="rev-panel-head">
              <span className="rev-kicker">VERIFICATION TELEMETRY</span>
              <button
                type="button"
                className="workspace-tools-verify-link"
                onClick={onOpenVerify}
              >
                Verify ↗
              </button>
            </div>
            {snapshot && (
              <p
                className={`verify-status-pill ${snapshot.hasFreshPassingCheck ? "verify-status-passed" : "verify-status-stale"}`}
              >
                {snapshot.hasFreshPassingCheck
                  ? `Fresh pass · ${snapshot.sourceDigest.slice(0, 8)}`
                  : `No fresh pass · ${snapshot.sourceDigest.slice(0, 8)}`}
              </p>
            )}
            <div className="rev-quality-strip">
              <p className="rev-muted-copy">
                {latestQualityRun
                  ? `Quality: ${latestQualityRun.findings.length} open${latestQualityRun.comparedTo ? ` (${latestQualityRun.introducedCount ?? 0} new)` : ""} · ${latestQualityStale ? "stale" : latestQualityRun.status}`
                  : "Inspect local analyzer findings separately from verify."}
              </p>
              <button
                type="button"
                className="workspace-tools-verify-link"
                onClick={onOpenQuality}
              >
                Open Quality ↗
              </button>
            </div>

            {recipes.length > 0 && workspaceTrusted && onRunQuickRecipe && (
              <button
                type="button"
                className="button button-quiet rev-compact-btn"
                disabled={actionPending}
                onClick={() => {
                  void onRunQuickRecipe(recipes[0].name)
                    .then(() => onReloadReview())
                    .catch((err) =>
                      onError(
                        err instanceof Error
                          ? err.message
                          : "Check failed to run.",
                      ),
                    );
                }}
              >
                Run {recipes[0].name}
              </button>
            )}

            {projectChecks.slice(0, 5).map((check) => (
              <div className="review-check-row" key={check.id}>
                <span>
                  {check.program} {check.args.join(" ")}
                </span>
                <span
                  className={`verify-status-pill verify-status-${check.status}`}
                >
                  {check.status}
                </span>
              </div>
            ))}

            {comparisons.length > 0 && (
              <div className="review-comparison-strip">
                <span className="rev-kicker">BEHAVIOR COMPARISONS</span>
                {comparisons.slice(0, 3).map((cmp) => (
                  <div className="review-check-row" key={cmp.id}>
                    <span title={cmp.observedScope}>{cmp.label}</span>
                    <span
                      className={`verify-status-pill verify-status-${comparisonOutcomeTone(cmp.outcome)}`}
                    >
                      {comparisonOutcomeLabel(cmp.outcome)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {snapshot && (
        <section className="rev-commit-dock" aria-label="Commit selected files">
          <div className="rev-panel-head">
            <span className="rev-kicker">
              {isArchiveMode ? "ARCHIVE LOCK" : "SHIP // COMMIT SELECTED"}
            </span>
            {snapshot.lastCommitSha && (
              <code className="rev-sha-pill">
                {snapshot.lastCommitSha.slice(0, 8)}
              </code>
            )}
          </div>

          {isArchiveMode ? (
            <p className="rev-muted-copy">
              Historical archive inspection is read-only. Switch to{" "}
              <strong>01 Working Tree</strong> to edit, revert, or commit.
            </p>
          ) : isCheckpointScope ? (
            <p className="rev-muted-copy">
              Checkpoint comparison is read-only for commits. Switch to{" "}
              <strong>01 Working Tree</strong> to select and commit HEAD
              changes.
            </p>
          ) : (
            <>
              {snapshot.gitOperationInProgress && (
                <p className="inline-error" role="alert">
                  Git merge or rebase in progress. Resolve before committing.
                </p>
              )}
              <textarea
                className="rev-commit-textarea"
                rows={2}
                aria-label="Commit message"
                value={commitMessage}
                onChange={(event) => onCommitMessageChange(event.target.value)}
                placeholder="Commit message for selected files…"
              />
              <div className="rev-commit-meta-row">
                <span>
                  {selectedPaths.length} / {snapshot.changedFiles.length}{" "}
                  file(s)
                </span>
                {!snapshot.hasFreshPassingCheck && (
                  <label className="review-unverified-toggle">
                    <input
                      type="checkbox"
                      checked={allowUnverified}
                      onChange={(event) =>
                        onAllowUnverifiedChange(event.target.checked)
                      }
                    />
                    <span>Allow unverified</span>
                  </label>
                )}
              </div>
              {identityDraft && (
                <div
                  className="rev-identity-setup"
                  role="group"
                  aria-label="Git identity setup"
                >
                  <span className="rev-kicker">GIT IDENTITY REQUIRED</span>
                  <p className="rev-muted-copy">
                    {identityDraft.source
                      ? `Pre-filled from GitHub CLI (${identityDraft.source}). Check it, then save and commit.`
                      : "Git needs a name and email on every commit. Enter them once and Laplace will save them."}
                  </p>
                  <label className="rev-identity-field">
                    <span>Name</span>
                    <input
                      type="text"
                      autoComplete="name"
                      value={identityDraft.name}
                      onChange={(event) =>
                        onIdentityDraftChange({ name: event.target.value })
                      }
                    />
                  </label>
                  <label className="rev-identity-field">
                    <span>Email</span>
                    <input
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={identityDraft.email}
                      onChange={(event) =>
                        onIdentityDraftChange({ email: event.target.value })
                      }
                    />
                  </label>
                  <label className="rev-identity-field">
                    <span>Save to</span>
                    <select
                      value={identityDraft.global ? "global" : "repo"}
                      onChange={(event) =>
                        onIdentityDraftChange({
                          global: event.target.value === "global",
                        })
                      }
                    >
                      <option value="repo">This repo only</option>
                      <option value="global">All repos (global)</option>
                    </select>
                  </label>
                  {commitError && (
                    <p className="inline-error" role="alert">
                      {commitError}
                    </p>
                  )}
                  <div className="rev-identity-actions">
                    <button
                      type="button"
                      className="button button-quiet rev-compact-btn"
                      disabled={actionPending}
                      onClick={onCancelIdentity}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="button button-primary anime-cta-chamfer rev-compact-btn"
                      disabled={
                        actionPending ||
                        !identityDraft.name.trim() ||
                        !identityDraft.email.trim()
                      }
                      onClick={() => void onSaveIdentity()}
                    >
                      {actionPending ? "Saving…" : "Save & commit"}
                    </button>
                  </div>
                </div>
              )}
              {commitError && !identityDraft && (
                <p className="inline-error" role="alert">
                  {commitError}
                </p>
              )}
              {blockedReason && (
                <p className="rev-muted-copy">{blockedReason}</p>
              )}
              <button
                type="button"
                className="button button-primary anime-cta-chamfer rev-commit-btn"
                disabled={
                  actionPending ||
                  snapshot.gitOperationInProgress ||
                  Boolean(blockedReason)
                }
                onClick={() => void onCommit()}
              >
                {actionPending
                  ? "Committing…"
                  : `Commit ${selectedPaths.length} file(s)`}
              </button>
            </>
          )}
        </section>
      )}
    </aside>
  );
}
