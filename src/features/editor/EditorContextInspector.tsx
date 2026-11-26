import { useEffect, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  EditorDiagnostic,
  ExecutionRecord,
  FileContextSnapshot,
  FileHistorySnapshot,
  GitStatus,
  ProjectSummary,
  RookContextChip,
  RookMode,
} from "../../services/contracts";
import { buildFileContextBundleChip } from "../context/context-bundle";
import type { SyncableDocument } from "./workspace-sync";

export interface EditorSelection {
  path: string;
  startLine: number;
  endLine: number;
  text: string;
}

export interface EditorCursorState {
  path: string;
  line: number;
  column: number;
  word: string | null;
}

function formatShortTime(ms: number): string {
  if (!ms) return "";
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

export function EditorContextInspector({
  service,
  browserPreview = false,
  activeProject,
  activeDocument,
  selection,
  cursor,
  diagnostics = [],
  gitStatus,
  executions,
  syncVersion = 0,
  returnAnchor = null,
  onReturnToAnchor,
  onAttachToRook,
  onOpenInlinePatch,
  onOpenFileInReview,
  onOpenVerify,
  onJumpToLocation,
  onExpandToContextLens,
  onHide,
  embedded = false,
  forcedTab,
  tabpanelLabelledBy,
}: {
  service?: AppService;
  browserPreview?: boolean;
  activeProject?: ProjectSummary;
  activeDocument?: SyncableDocument;
  selection?: EditorSelection | null;
  cursor?: EditorCursorState | null;
  diagnostics?: EditorDiagnostic[];
  gitStatus?: GitStatus;
  executions: ExecutionRecord[];
  syncVersion?: number;
  returnAnchor?: { filePath: string; line: number; column?: number } | null;
  onReturnToAnchor?: () => void;
  onAttachToRook: (chip: RookContextChip, mode: RookMode) => void;
  onOpenInlinePatch: (document: SyncableDocument) => void;
  onOpenFileInReview: (relativePath: string) => void;
  onOpenVerify?: () => void;
  onJumpToLocation?: (
    relativePath: string,
    line: number,
    column?: number,
    recordReturnAnchor?: boolean,
  ) => void;
  onExpandToContextLens?: (focusPath?: string) => void;
  onHide: () => void;
  embedded?: boolean;
  forcedTab?: "context" | "history";
  tabpanelLabelledBy?: string;
}) {
  const [internalTab, setInternalTab] = useState<"context" | "history">(
    "context",
  );
  const tab = forcedTab ?? internalTab;
  const setTab = setInternalTab;
  const [fileContext, setFileContext] = useState<FileContextSnapshot | null>(
    null,
  );
  const [fileHistory, setFileHistory] = useState<FileHistorySnapshot | null>(
    null,
  );
  const [loadingContext, setLoadingContext] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [contextError, setContextError] = useState<string>();
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const activeCursor =
    cursor && activeDocument && cursor.path === activeDocument.path
      ? cursor
      : null;

  useEffect(() => {
    if (!service || browserPreview || !activeProject || !activeDocument) {
      setFileContext(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoadingContext(true);
      setContextError(undefined);
      void service
        .getFileContext(activeProject.id, activeDocument.path, {
          symbol: activeCursor?.word ?? undefined,
          cursorLine: activeCursor?.line,
        })
        .then((snapshot) => {
          if (!cancelled) {
            setFileContext(snapshot);
          }
        })
        .catch((error) => {
          if (!cancelled) {
            setContextError(
              error instanceof Error
                ? error.message
                : "Source context could not be loaded.",
            );
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingContext(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    service,
    browserPreview,
    activeProject?.id,
    activeDocument?.path,
    activeCursor?.word,
    activeCursor?.line,
    syncVersion,
    refreshTick,
  ]);

  useEffect(() => {
    if (
      tab !== "history" ||
      !service ||
      browserPreview ||
      !activeProject ||
      !activeDocument
    ) {
      return;
    }
    let cancelled = false;
    setLoadingHistory(true);
    void service
      .getFileHistory(activeProject.id, activeDocument.path)
      .then((snapshot) => {
        if (!cancelled) setFileHistory(snapshot);
      })
      .catch(() => {
        if (!cancelled) setFileHistory(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    tab,
    service,
    browserPreview,
    activeProject?.id,
    activeDocument?.path,
    syncVersion,
    refreshTick,
  ]);

  useEffect(() => {
    setEditingNote(false);
    setNoteDraft(fileContext?.annotation?.summary ?? "");
  }, [activeDocument?.path, fileContext?.annotation?.summary]);

  const fileGit = activeDocument
    ? gitStatus?.files.find((item) => item.path === activeDocument.path)
    : undefined;
  const activeSelection =
    selection && activeDocument && selection.path === activeDocument.path
      ? selection
      : null;
  const latestCheck = executions[0];
  const coChanges = fileContext?.coChanges ?? [];

  function buildChip(): RookContextChip | null {
    if (!activeDocument) return null;
    if (activeSelection && activeSelection.text.trim()) {
      return {
        id: `sel-${activeDocument.path}-${activeSelection.startLine}-${activeSelection.endLine}`,
        kind: "selection",
        label: `${activeDocument.path}:${activeSelection.startLine}-${activeSelection.endLine}`,
        filePath: activeDocument.path,
        startLine: activeSelection.startLine,
        endLine: activeSelection.endLine,
        content: activeSelection.text.slice(0, 16_000),
        sourceSnapshot: activeDocument.content,
      };
    }
    return {
      id: `file-${activeDocument.path}`,
      kind: "file",
      label: activeDocument.path,
      filePath: activeDocument.path,
      content: activeDocument.content.slice(0, 16_000),
      sourceSnapshot: activeDocument.content,
    };
  }

  async function saveGuardrail() {
    if (!service || !activeProject || !activeDocument || !noteDraft.trim())
      return;
    setSavingNote(true);
    try {
      await service.saveContextAnnotation(
        activeProject.id,
        "file",
        activeDocument.path,
        noteDraft.trim(),
      );
      setEditingNote(false);
      setRefreshTick((n) => n + 1);
    } catch (error) {
      setContextError(
        error instanceof Error ? error.message : "Could not save guardrail.",
      );
    } finally {
      setSavingNote(false);
    }
  }

  async function clearGuardrail() {
    if (!service || !activeProject || !activeDocument) return;
    setSavingNote(true);
    try {
      await service.deleteContextAnnotation(
        activeProject.id,
        "file",
        activeDocument.path,
      );
      setEditingNote(false);
      setNoteDraft("");
      setRefreshTick((n) => n + 1);
    } finally {
      setSavingNote(false);
    }
  }

  const content = (
    <>
      {!embedded && (
        <div className="inspector-heading">
          <span className="eyebrow">Mini Radar</span>
          <button
            className="icon-button"
            type="button"
            aria-label="Hide editor inspector"
            onClick={onHide}
          >
            ×
          </button>
        </div>
      )}

      {!activeProject || !activeDocument ? (
        <div className="inspector-empty">
          <span aria-hidden="true">◎</span>
          <h2>No active source</h2>
          <p>
            Select a file to inspect callers, IPC boundaries, co-change
            coupling, tests, and guardrails.
          </p>
        </div>
      ) : (
        <>
          {!embedded && (
            <div
              className="inspector-tabs"
              role="tablist"
              aria-label="Editor inspector views"
            >
              <button
                type="button"
                role="tab"
                id="inspector-tab-context"
                aria-selected={tab === "context"}
                onClick={() => setTab("context")}
              >
                Context
              </button>
              <button
                type="button"
                role="tab"
                id="inspector-tab-history"
                aria-selected={tab === "history"}
                onClick={() => setTab("history")}
              >
                History
              </button>
            </div>
          )}

          <div
            className="inspector-body mini-radar-body"
            role="tabpanel"
            aria-labelledby={
              tabpanelLabelledBy ??
              (tab === "context"
                ? "inspector-tab-context"
                : "inspector-tab-history")
            }
          >
            {/* Compact Anchor Header */}
            <section className="mini-radar-anchor">
              <div className="mini-radar-anchor-top">
                <strong className="mono truncate" title={activeDocument.path}>
                  {activeDocument.path.split("/").at(-1)}
                </strong>
                {onExpandToContextLens && (
                  <button
                    type="button"
                    className="causal-inline-btn"
                    onClick={() => onExpandToContextLens(activeDocument.path)}
                    title="Open full 5-lane Causal Radar"
                  >
                    Causal Radar ↗
                  </button>
                )}
              </div>
              <div className="mini-radar-meta mono">
                {activeSelection ? (
                  <span>
                    L{activeSelection.startLine}-{activeSelection.endLine}
                  </span>
                ) : activeCursor ? (
                  <span>
                    L{activeCursor.line}:{activeCursor.column}
                  </span>
                ) : null}
                {fileContext?.activeSymbol && (
                  <span className="brass-text truncate">
                    {fileContext.activeSymbol.name}
                  </span>
                )}
                {fileGit && (
                  <span className="radar-pill is-amber">
                    {fileGit.indexStatus}
                    {fileGit.worktreeStatus}
                  </span>
                )}
                {loadingContext && (
                  <span className="inspector-muted">syncing…</span>
                )}
              </div>
              {returnAnchor &&
                returnAnchor.filePath !== activeDocument.path &&
                onReturnToAnchor && (
                  <button
                    type="button"
                    className="causal-inline-btn"
                    onClick={onReturnToAnchor}
                  >
                    ↩ Back to {returnAnchor.filePath.split("/").at(-1)}:
                    {returnAnchor.line}
                  </button>
                )}
            </section>

            {contextError && (
              <p className="inline-error" role="alert">
                {contextError}
              </p>
            )}

            {tab === "context" ? (
              <>
                {/* 1-Hop Mini-Rail */}
                <section className="mini-radar-section">
                  <div className="mini-radar-grid">
                    <div className="mini-radar-col">
                      <span className="context-sub-label">
                        ← Callers ({fileContext?.importers.length ?? 0})
                      </span>
                      {!fileContext || fileContext.importers.length === 0 ? (
                        <span className="inspector-muted">Entry / none</span>
                      ) : (
                        <ul className="mini-radar-list">
                          {fileContext.importers.slice(0, 6).map((rel) => (
                            <li key={rel.id}>
                              <button
                                type="button"
                                className="mini-radar-link mono"
                                title={rel.evidence}
                                onClick={() =>
                                  onJumpToLocation?.(
                                    rel.sourcePath,
                                    rel.sourceLine ?? 1,
                                    1,
                                    true,
                                  )
                                }
                              >
                                <span className="truncate">
                                  {rel.sourcePath.split("/").at(-1)}
                                  {rel.sourceLine ? `:${rel.sourceLine}` : ""}
                                </span>
                                {rel.relationKind === "ipc" && (
                                  <span className="radar-pill is-cyan">
                                    IPC
                                  </span>
                                )}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="mini-radar-col">
                      <span className="context-sub-label">
                        Deps &amp; IPC ({fileContext?.imports.length ?? 0}) →
                      </span>
                      {!fileContext || fileContext.imports.length === 0 ? (
                        <span className="inspector-muted">Leaf</span>
                      ) : (
                        <ul className="mini-radar-list">
                          {fileContext.imports.slice(0, 6).map((rel) => (
                            <li key={rel.id}>
                              <button
                                type="button"
                                className="mini-radar-link mono"
                                title={rel.evidence}
                                onClick={() =>
                                  onJumpToLocation?.(rel.targetPath, 1, 1, true)
                                }
                              >
                                <span className="truncate">
                                  {rel.targetPath.split("/").at(-1)}
                                </span>
                                {rel.relationKind === "ipc" && (
                                  <span className="radar-pill is-cyan">
                                    IPC
                                  </span>
                                )}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </section>

                {/* Co-Change Coupling */}
                {coChanges.length > 0 && (
                  <section className="mini-radar-section">
                    <span className="context-sub-label">
                      ~ Often edited together
                    </span>
                    <div className="causal-inline-chips">
                      {coChanges.slice(0, 4).map((edge) => {
                        const partner =
                          edge.sourcePath === activeDocument.path
                            ? edge.targetPath
                            : edge.sourcePath;
                        return (
                          <button
                            key={edge.id}
                            type="button"
                            className="causal-chip-btn mono"
                            title={`${edge.coChangeCount} shared commits`}
                            onClick={() =>
                              onJumpToLocation?.(partner, 1, 1, true)
                            }
                          >
                            {partner.split("/").at(-1)} ~{edge.confidencePct}%
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Related Tests + Diagnostics */}
                {(diagnostics.length > 0 ||
                  (fileContext?.relatedTests.length ?? 0) > 0) && (
                  <section className="mini-radar-section">
                    <div className="inspector-card-head">
                      <span className="context-sub-label">
                        Tests ({fileContext?.relatedTests.length ?? 0}) &amp;
                        Diags ({diagnostics.length})
                      </span>
                      {onOpenVerify && (
                        <button
                          type="button"
                          className="causal-inline-btn"
                          onClick={onOpenVerify}
                        >
                          Verify ↗
                        </button>
                      )}
                    </div>
                    <ul className="mini-radar-list">
                      {fileContext?.relatedTests.slice(0, 4).map((rel) => (
                        <li key={rel.id}>
                          <button
                            type="button"
                            className="mini-radar-link mono"
                            onClick={() =>
                              onJumpToLocation?.(
                                rel.targetPath,
                                rel.sourceLine ?? 1,
                                1,
                                true,
                              )
                            }
                          >
                            <span className="truncate">
                              {rel.targetPath.split("/").at(-1)}
                            </span>
                            <span className="radar-pill">TEST</span>
                          </button>
                        </li>
                      ))}
                      {diagnostics.slice(0, 3).map((diag, idx) => (
                        <li key={`${diag.line}:${diag.column}:${idx}`}>
                          <button
                            type="button"
                            className="mini-radar-link"
                            onClick={() =>
                              onJumpToLocation?.(
                                activeDocument.path,
                                diag.line,
                                diag.column,
                                true,
                              )
                            }
                          >
                            <span
                              className={`diag-badge diag-${diag.severity}`}
                            >
                              {diag.severity}
                            </span>
                            <span className="truncate">
                              L{diag.line}: {diag.message}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Executable Guardrail */}
                <section className="mini-radar-section">
                  <div className="inspector-card-head">
                    <span className="context-sub-label">⚑ Rook Guardrail</span>
                    {fileContext?.annotation?.stale && (
                      <span className="radar-pill is-amber">Stale</span>
                    )}
                  </div>
                  {editingNote ? (
                    <div className="context-note-editor">
                      <input
                        type="text"
                        className="causal-guardrail-input mono"
                        value={noteDraft}
                        placeholder="1-line invariant auto-injected into Rook…"
                        onChange={(e) => setNoteDraft(e.currentTarget.value)}
                      />
                      <div className="context-note-actions">
                        <button
                          type="button"
                          className="button button-primary context-mini-btn"
                          disabled={savingNote || !noteDraft.trim()}
                          onClick={() => void saveGuardrail()}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="button button-quiet context-mini-btn"
                          onClick={() => setEditingNote(false)}
                        >
                          Cancel
                        </button>
                        {fileContext?.annotation && (
                          <button
                            type="button"
                            className="button button-quiet context-mini-btn"
                            onClick={() => void clearGuardrail()}
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                  ) : fileContext?.annotation ? (
                    <div className="causal-guardrail-active">
                      <span className="mono truncate">
                        {fileContext.annotation.summary}
                      </span>
                      <button
                        type="button"
                        className="causal-inline-btn"
                        onClick={() => setEditingNote(true)}
                      >
                        Edit
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="causal-inline-btn"
                      onClick={() => setEditingNote(true)}
                    >
                      + Pin guardrail
                    </button>
                  )}
                </section>

                {/* Compact 1-Row Rook Compiler Actions */}
                <section className="mini-radar-actions">
                  <button
                    type="button"
                    className="button button-primary context-mini-btn"
                    onClick={() => {
                      const chip = buildChip();
                      if (chip) onAttachToRook(chip, "ask");
                    }}
                  >
                    Ask {activeSelection ? "sel" : "file"}
                  </button>
                  {fileContext && (
                    <button
                      type="button"
                      className="button button-quiet context-mini-btn"
                      onClick={() =>
                        onAttachToRook(
                          buildFileContextBundleChip(
                            fileContext,
                            activeDocument.content,
                          ),
                          "ask",
                        )
                      }
                      title="Attach file + callers + tests"
                    >
                      +Callers
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-quiet context-mini-btn"
                    onClick={() => {
                      const chip = buildChip();
                      if (chip) onAttachToRook(chip, "build");
                    }}
                  >
                    Build
                  </button>
                  <button
                    type="button"
                    className="button button-quiet context-mini-btn"
                    onClick={() => onOpenInlinePatch(activeDocument)}
                  >
                    Patch
                  </button>
                  {activeProject.isGitRepository && (
                    <button
                      type="button"
                      className="button button-quiet context-mini-btn"
                      onClick={() => onOpenFileInReview(activeDocument.path)}
                    >
                      Diff ↗
                    </button>
                  )}
                </section>
              </>
            ) : (
              <>
                <section className="inspector-card">
                  <div className="inspector-card-head">
                    <span className="eyebrow">Git commits</span>
                    {loadingHistory && (
                      <span className="inspector-muted">Loading…</span>
                    )}
                  </div>
                  {fileHistory && fileHistory.commits.length > 0 ? (
                    <ul className="context-history-list">
                      {fileHistory.commits.slice(0, 12).map((commit) => (
                        <li key={commit.sha} className="context-history-item">
                          <div className="context-history-top">
                            <code className="brass-text">
                              {commit.shortSha}
                            </code>
                            <span className="inspector-muted">
                              {formatShortTime(commit.committedAt)}
                            </span>
                          </div>
                          <p className="context-history-subject">
                            {commit.subject}
                          </p>
                          <span className="inspector-muted">
                            {commit.author}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="inspector-hint">
                      No recorded Git commits for this file yet.
                    </p>
                  )}
                </section>

                <section className="inspector-card">
                  <div className="inspector-card-head">
                    <span className="eyebrow">
                      Review checkpoints &amp; notes
                    </span>
                  </div>
                  {fileHistory &&
                  (fileHistory.checkpoints.length > 0 ||
                    fileHistory.notes.length > 0) ? (
                    <div className="context-group-stack">
                      {fileHistory.checkpoints.slice(0, 6).map((cp) => (
                        <button
                          key={cp.id}
                          type="button"
                          className="context-source-link"
                          onClick={() =>
                            onOpenFileInReview(activeDocument.path)
                          }
                        >
                          <span className="truncate">{cp.label}</span>
                          <span className="inspector-muted">
                            {formatShortTime(cp.createdAt)} ↗
                          </span>
                        </button>
                      ))}
                      {fileHistory.notes.slice(0, 6).map((note) => (
                        <div key={note.id} className="context-history-note">
                          <span className="inspector-muted">
                            {note.lineNumber ? `L${note.lineNumber} · ` : ""}
                            {note.resolved ? "Resolved" : "Open note"}
                          </span>
                          <p className="inspector-hint">{note.body}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="inspector-hint">
                      No review checkpoints or notes recorded for this file.
                    </p>
                  )}
                </section>

                <section className="inspector-card">
                  <div className="inspector-card-head">
                    <span className="eyebrow">Verification history</span>
                  </div>
                  {fileHistory && fileHistory.checks.length > 0 ? (
                    <ul className="context-link-list">
                      {fileHistory.checks.slice(0, 8).map((check) => (
                        <li key={check.id}>
                          <button
                            type="button"
                            className="context-source-link"
                            onClick={() => onOpenVerify?.()}
                          >
                            <span
                              className={`verify-status-pill verify-status-${check.status}`}
                            >
                              {check.status}
                            </span>
                            <span className="mono truncate">
                              {check.command}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : latestCheck ? (
                    <p className="inspector-hint">
                      Latest workspace check:{" "}
                      <span
                        className={`verify-status-pill verify-status-${latestCheck.status}`}
                      >
                        {latestCheck.status}
                      </span>{" "}
                      {latestCheck.program} {latestCheck.args.join(" ")}
                    </p>
                  ) : (
                    <p className="inspector-hint">
                      No verification checks recorded for this file.
                    </p>
                  )}
                </section>
              </>
            )}
          </div>
        </>
      )}
    </>
  );

  if (embedded) return content;

  return (
    <aside className="editor-inspector" aria-label="Editor context inspector">
      {content}
    </aside>
  );
}
