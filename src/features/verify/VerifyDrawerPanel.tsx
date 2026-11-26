import { useEffect, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  ExecutionRecord,
  ExecutionStatus,
  ProjectRecipeSummary,
  ProjectSummary,
  RookContextChip,
  RookMode,
} from "../../services/contracts";
import { BehaviorComparisonPanel } from "../compare/BehaviorComparisonPanel";
import { LinkedStackOutput } from "../runs/RunPanel";
import { formatFailureContextExcerpt } from "../runs/stack-trace";
import type { EditorDocument } from "../../state/workspace-store";

export function executionStatusLabel(status: ExecutionStatus): string {
  switch (status) {
    case "passed":
      return "Passed";
    case "failed":
      return "Failed";
    case "stale":
      return "Stale";
    case "inconclusive":
      return "Inconclusive";
    case "timed_out":
      return "Timed out";
    case "start_failed":
      return "Start failed";
    case "cancelled":
      return "Cancelled";
    case "interrupted":
      return "Interrupted";
    case "running":
      return "Running";
  }
}

export function summarizeVerification(records: ExecutionRecord[]): {
  status: ExecutionStatus | "unverified";
  label: string;
  latest?: ExecutionRecord;
} {
  const latest = records[0];
  if (!latest) {
    return { status: "unverified", label: "Not verified" };
  }
  return {
    status: latest.status,
    label: `${executionStatusLabel(latest.status)} · ${latest.sourceDigest.slice(0, 8)}`,
    latest,
  };
}

export function VerifyDrawerPanel({
  service,
  activeProject,
  documents,
  executions,
  projectRecipes,
  verifyChangeId,
  workspaceTrusted,
  savingFiles,
  browserPreview,
  onTrustWorkspace,
  onSaveDocuments,
  onRunCheck,
  onRunProjectRecipe,
  onPruneExecutions,
  onJumpToLocation,
  onAttachContextChipToRook,
}: {
  service: AppService;
  activeProject?: ProjectSummary;
  documents: EditorDocument[];
  executions: ExecutionRecord[];
  projectRecipes: ProjectRecipeSummary[];
  verifyChangeId?: string;
  workspaceTrusted: boolean;
  savingFiles: boolean;
  browserPreview: boolean;
  onTrustWorkspace: () => Promise<void>;
  onSaveDocuments: (documents: EditorDocument[]) => Promise<boolean>;
  onRunCheck: (
    program: string,
    args: string[],
    changeId?: string,
  ) => Promise<void>;
  onRunProjectRecipe: (recipeName: string, changeId?: string) => Promise<void>;
  onPruneExecutions?: () => Promise<void>;
  onJumpToLocation: (
    relativePath: string,
    line: number,
    column?: number,
  ) => void;
  onAttachContextChipToRook: (chip: RookContextChip, mode?: RookMode) => void;
}) {
  const [program, setProgram] = useState("pnpm");
  const [argsText, setArgsText] = useState("test");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "passed" | "failed" | "stale" | "inconclusive" | "other"
  >("all");
  const [showCustomForm, setShowCustomForm] = useState(
    () => projectRecipes.length === 0,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [compareCandidateId, setCompareCandidateId] = useState<string>();
  const [showCompare, setShowCompare] = useState(false);
  const [highlightedExecutionId, setHighlightedExecutionId] =
    useState<string>();
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const checks = activeProject
    ? executions.filter((record) => record.projectId === activeProject.id)
    : [];
  const latestCheck = checks[0];
  const latestFailedCheck = checks.find((check) => check.status === "failed");

  useEffect(() => {
    if (!latestCheck && !latestFailedCheck) return;
    setExpandedIds((current) => {
      const autoId = latestFailedCheck?.id ?? latestCheck?.id;
      if (!autoId || autoId in current) return current;
      return { ...current, [autoId]: true };
    });
  }, [latestCheck, latestFailedCheck]);

  if (browserPreview || !activeProject) {
    return (
      <div className="workspace-drawer-empty">
        <p role="status">
          Verification requires the native desktop app and an open project.
        </p>
      </div>
    );
  }

  const dirtyDocuments = documents.filter(
    (document) =>
      document.projectId === activeProject.id &&
      document.content !== document.savedContent,
  );
  const filteredChecks = checks.filter((check) => {
    if (statusFilter === "all") return true;
    if (statusFilter === "other") {
      return !["passed", "failed", "stale", "inconclusive"].includes(
        check.status,
      );
    }
    return check.status === statusFilter;
  });

  async function executeWithOptionalSave(
    saveFirst: boolean,
    run: () => Promise<void>,
  ) {
    setPending(true);
    setError(undefined);
    try {
      if (saveFirst && dirtyDocuments.length > 0) {
        const saved = await onSaveDocuments(dirtyDocuments);
        if (!saved) {
          setError(
            "Unsaved files could not be saved. Resolve the save error before running checks.",
          );
          return;
        }
      }
      await run();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The verification check failed to run.",
      );
    } finally {
      setPending(false);
    }
  }

  const toggleExpanded = (id: string) => {
    setExpandedIds((current) => ({ ...current, [id]: !current[id] }));
  };

  return (
    <div className="verify-drawer">
      <div className="verify-console-bar">
        <div className="verify-console-left">
          {!workspaceTrusted && (
            <button
              type="button"
              className="button button-primary workspace-bar-btn"
              disabled={pending}
              onClick={() => {
                setError(undefined);
                void onTrustWorkspace().catch((failure) =>
                  setError(
                    failure instanceof Error
                      ? failure.message
                      : "Project trust could not be saved.",
                  ),
                );
              }}
            >
              Trust project to run checks
            </button>
          )}
          {dirtyDocuments.length > 0 && (
            <div
              className="verify-dirty-pill"
              role="status"
              aria-label="Unsaved editor files"
              title="Checks run against saved disk source"
            >
              <span>{dirtyDocuments.length} unsaved</span>
              {workspaceTrusted && (
                <button
                  type="button"
                  className="verify-dirty-action"
                  disabled={pending || savingFiles || !program.trim()}
                  onClick={() =>
                    void executeWithOptionalSave(true, () =>
                      onRunCheck(
                        program,
                        argsText.trim().split(/\s+/).filter(Boolean),
                        verifyChangeId || undefined,
                      ),
                    )
                  }
                >
                  Save &amp; run
                </button>
              )}
            </div>
          )}
          {projectRecipes.length > 0 && (
            <div
              className="verify-recipe-strip"
              aria-label="Project verification recipes"
            >
              {projectRecipes.map((recipe) => (
                <button
                  key={recipe.name}
                  type="button"
                  className="verify-recipe-chip"
                  disabled={!workspaceTrusted || pending || savingFiles}
                  title={`${recipe.program} ${recipe.args.join(" ")}${recipe.cwd ? ` (cwd: ${recipe.cwd})` : ""}`}
                  onClick={() =>
                    void executeWithOptionalSave(
                      dirtyDocuments.length > 0,
                      () =>
                        onRunProjectRecipe(
                          recipe.name,
                          verifyChangeId || undefined,
                        ),
                    )
                  }
                >
                  <span className="verify-recipe-play" aria-hidden="true">
                    ▶
                  </span>
                  <span>{recipe.name}</span>
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className={`workspace-mini-btn${showCustomForm ? " is-active" : ""}`}
            aria-expanded={showCustomForm}
            onClick={() => setShowCustomForm((v) => !v)}
          >
            + Custom cmd
          </button>
        </div>

        <div className="verify-console-right">
          <div
            className="verify-filter-pills"
            role="group"
            aria-label="Filter verification status"
          >
            {(
              [
                ["all", `All (${checks.length})`],
                ["passed", "Passed"],
                ["failed", "Failed"],
                ["stale", "Stale"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`verify-filter-pill${statusFilter === value ? " is-active" : ""}`}
                aria-pressed={statusFilter === value}
                onClick={() => setStatusFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {checks.length >= 2 && (
            <button
              type="button"
              className={`workspace-mini-btn${showCompare ? " is-active" : ""}`}
              onClick={() => setShowCompare((v) => !v)}
            >
              {showCompare ? "Hide compare" : "Compare"}
            </button>
          )}
          {checks.length > 50 && onPruneExecutions && (
            <button
              type="button"
              className="workspace-mini-btn"
              onClick={() => void onPruneExecutions()}
            >
              Prune ({checks.length}→50)
            </button>
          )}
        </div>
      </div>

      {showCustomForm && (
        <form
          className="verify-custom-form"
          onSubmit={(event) => {
            event.preventDefault();
            void executeWithOptionalSave(false, () =>
              onRunCheck(
                program,
                argsText.trim().split(/\s+/).filter(Boolean),
                verifyChangeId || undefined,
              ),
            );
          }}
        >
          <span className="verify-custom-prompt" aria-hidden="true">
            $
          </span>
          <input
            className="verify-custom-program"
            aria-label="Executable"
            placeholder="pnpm"
            value={program}
            onChange={(event) => setProgram(event.target.value)}
          />
          <input
            className="verify-custom-args"
            aria-label="Arguments"
            placeholder="test"
            value={argsText}
            onChange={(event) => setArgsText(event.target.value)}
          />
          {pending ? (
            <button
              type="button"
              className="workspace-mini-btn"
              onClick={() => void service.cancelCheck()}
            >
              Cancel check
            </button>
          ) : (
            <button
              type="submit"
              className="button button-primary workspace-bar-btn"
              disabled={!workspaceTrusted || pending || !program.trim()}
            >
              {dirtyDocuments.length > 0 ? "Run on saved disk" : "Run check"}
            </button>
          )}
        </form>
      )}

      {error && (
        <p className="inline-error workspace-drawer-error" role="alert">
          {error}
        </p>
      )}

      {showCompare && (
        <BehaviorComparisonPanel
          service={service}
          projectId={activeProject.id}
          checks={checks}
          changeId={verifyChangeId || undefined}
          requestedCandidateId={compareCandidateId}
          onJumpToExecution={(executionId) => {
            setHighlightedExecutionId(executionId);
            setExpandedIds((current) => ({ ...current, [executionId]: true }));
            const el = document.getElementById(`execution-${executionId}`);
            el?.scrollIntoView({ behavior: "auto", block: "center" });
          }}
        />
      )}

      <div className="verify-check-list">
        {filteredChecks.map((check) => {
          const durationMs =
            check.finishedAt !== null
              ? Math.max(0, check.finishedAt - check.startedAt)
              : null;
          const isExpanded = Boolean(expandedIds[check.id]);
          const cmd = `${check.program} ${check.args.join(" ")}`.trim();
          return (
            <article
              key={check.id}
              id={`execution-${check.id}`}
              className={`verify-check-row${isExpanded ? " is-expanded" : ""}${highlightedExecutionId === check.id ? " is-highlighted-execution" : ""}`}
            >
              <div className="verify-check-summary">
                <button
                  type="button"
                  className="verify-check-toggle"
                  aria-expanded={isExpanded}
                  onClick={() => toggleExpanded(check.id)}
                >
                  <svg
                    className="verify-check-chevron"
                    width="11"
                    height="11"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="m6 4 4 4-4 4"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span
                    className={`verify-status-pill verify-status-${check.status}`}
                  >
                    {executionStatusLabel(check.status)}
                  </span>
                  <code className="verify-check-cmd" title={cmd}>
                    {cmd}
                  </code>
                  <span className="verify-check-meta">
                    {check.sourceDigest.slice(0, 8)} · exit{" "}
                    {check.exitCode ?? "—"}
                    {durationMs !== null
                      ? ` · ${(durationMs / 1000).toFixed(1)}s`
                      : ""}
                  </span>
                </button>

                <div className="verify-check-actions">
                  {checks.length >= 2 && (
                    <button
                      type="button"
                      className="workspace-mini-btn"
                      onClick={() => {
                        setCompareCandidateId(check.id);
                        setShowCompare(true);
                      }}
                    >
                      Compare
                    </button>
                  )}
                  <button
                    type="button"
                    className="workspace-mini-btn"
                    disabled={!workspaceTrusted || pending}
                    onClick={() =>
                      void executeWithOptionalSave(
                        dirtyDocuments.length > 0,
                        () =>
                          onRunCheck(
                            check.program,
                            check.args,
                            check.changeId ?? undefined,
                          ),
                      )
                    }
                  >
                    {dirtyDocuments.length > 0 ? "Save & rerun" : "Rerun"}
                  </button>
                  {check.status === "failed" && (
                    <button
                      type="button"
                      className="workspace-mini-btn"
                      onClick={() =>
                        onAttachContextChipToRook(
                          {
                            id: `verify-${check.id}`,
                            kind: "verify_failure",
                            label: `Verify failure · ${cmd}`.slice(0, 64),
                            content: formatFailureContextExcerpt(
                              cmd,
                              check.output,
                              activeProject.path,
                            ),
                          },
                          "ask",
                        )
                      }
                    >
                      Ask Rook ↗
                    </button>
                  )}
                </div>
              </div>

              {isExpanded && (
                <div className="verify-check-output">
                  <LinkedStackOutput
                    output={check.output}
                    projectPath={activeProject.path}
                    onJump={(relativePath, line, column) =>
                      onJumpToLocation(relativePath, line, column)
                    }
                  />
                </div>
              )}
            </article>
          );
        })}
        {filteredChecks.length === 0 && (
          <p className="verify-check-empty">
            {checks.length === 0
              ? "No verification checks recorded yet."
              : "No verification checks match this filter."}
          </p>
        )}
      </div>
    </div>
  );
}
