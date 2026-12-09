import { useEffect, useMemo, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  BranchContext,
  ExecutionRecord,
  GitRefDiffFile,
  UiPreferences,
  WorkspaceImpactReport,
} from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import {
  buildFixDefectsPrompt,
  buildGuardrailPrompt,
  collectHunkChangeset,
  GUARDRAIL_TARGETS,
  type CodeReviewChangeset,
  type CodeReviewDefect,
  type CodeReviewDefectCategory,
  type CodeReviewDefectSeverity,
  type CodeReviewResult,
  type CodeReviewVerdict,
  type GuardrailTarget,
} from "./code-review";
import {
  cancelCodeReview,
  codeReviewKey,
  runCodeReview,
  useCodeReviewStore,
} from "./code-review-runner";
import { CodeReviewProgressPanel } from "./CodeReviewProgressPanel";
import { BranchExplainView } from "./BranchExplainView";
import {
  branchExplainKey,
  cancelBranchExplain,
  runBranchExplain,
  useBranchExplainStore,
} from "./branch-explain-runner";

export type AiReviewScopeKind = "current" | "branch";

const VERDICT_STYLE: Record<
  CodeReviewVerdict,
  { label: string; tone: string }
> = {
  good_to_go: { label: "GOOD TO GO", tone: "is-good" },
  ship_with_caution: { label: "SHIP WITH CAUTION", tone: "is-caution" },
  fix_before_merge: { label: "FIX BEFORE MERGE", tone: "is-fix" },
};

const SEVERITY_LABEL: Record<CodeReviewDefectSeverity, string> = {
  must_fix: "MUST FIX",
  risk: "RISK",
  suggestion: "SUGGESTION",
};

const CATEGORY_LABEL: Record<CodeReviewDefectCategory, string> = {
  correctness: "Correctness",
  architecture: "Architecture",
  structure: "Structure",
  testing: "Testing",
  security: "Security",
  performance: "Performance",
};

const TEST_STATUS_LABEL = {
  adequate: { label: "TESTS ADEQUATE", tone: "is-good" },
  missing_tests: { label: "TESTS NEEDED", tone: "is-caution" },
  over_tested: { label: "CAN SIMPLIFY TESTS", tone: "is-caution" },
  not_needed: { label: "NO TESTS NEEDED", tone: "is-neutral" },
} as const;

function pickDefaultBaseBranch(
  branches: readonly string[],
  currentBranch: string | null,
): string {
  const candidates = branches.filter((b) => b !== currentBranch);
  for (const preferred of [
    "main",
    "master",
    "origin/main",
    "origin/master",
    "develop",
  ]) {
    if (candidates.includes(preferred)) return preferred;
  }
  return candidates[0] ?? currentBranch ?? "HEAD";
}

function defectLocation(defect: CodeReviewDefect): string {
  if (!defect.line) return defect.filePath;
  if (defect.endLine && defect.endLine > defect.line) {
    return `${defect.filePath}:${defect.line}-${defect.endLine}`;
  }
  return `${defect.filePath}:${defect.line}`;
}

function CopilotCodeDiff({
  currentCode,
  suggestedCode,
}: {
  currentCode?: string;
  suggestedCode?: string;
}) {
  const [copied, setCopied] = useState(false);

  if (!currentCode && !suggestedCode) return null;

  const copySuggestion = () => {
    if (!suggestedCode || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(suggestedCode).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="rev-ai-code-block" aria-label="Suggested code change">
      <div className="rev-ai-code-head">
        <span>
          {currentCode && suggestedCode
            ? "SUGGESTED CHANGE"
            : currentCode
              ? "FLAGGED CODE"
              : "SUGGESTED CODE"}
        </span>
        {suggestedCode && (
          <button
            type="button"
            className="rev-mini-btn"
            onClick={copySuggestion}
          >
            {copied ? "Copied ✓" : "Copy suggestion"}
          </button>
        )}
      </div>
      <pre className="rev-ai-code-pre">
        {currentCode &&
          currentCode.split("\n").map((line, i) => (
            <div key={`old-${i}`} className="rev-ai-code-line is-removed">
              <span className="rev-ai-code-gutter">-</span>
              <code>{line}</code>
            </div>
          ))}
        {suggestedCode &&
          suggestedCode.split("\n").map((line, i) => (
            <div key={`new-${i}`} className="rev-ai-code-line is-added">
              <span className="rev-ai-code-gutter">+</span>
              <code>{line}</code>
            </div>
          ))}
      </pre>
    </div>
  );
}

function ReviewVerdictWorkspace({
  result,
  progress,
  scopeLabel,
  onOpenDefect,
  onAddNote,
  onFixDefect,
  onFixSelected,
  onPromoteGuardrail,
}: {
  result: CodeReviewResult;
  progress: ReturnType<
    typeof useCodeReviewStore.getState
  >["entries"][string]["progress"];
  scopeLabel: string;
  onOpenDefect?: (defect: CodeReviewDefect) => void;
  onAddNote?: (defect: CodeReviewDefect) => void;
  onFixDefect?: (defect: CodeReviewDefect) => void;
  onFixSelected?: (defects: CodeReviewDefect[]) => void;
  onPromoteGuardrail?: (
    defect: CodeReviewDefect,
    target: GuardrailTarget,
  ) => void;
}) {
  const [severityFilter, setSeverityFilter] = useState<
    "all" | CodeReviewDefectSeverity
  >("all");
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | CodeReviewDefectCategory
  >("all");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [guardrailOpen, setGuardrailOpen] = useState(false);
  const [picked, setPicked] = useState<Set<CodeReviewDefect>>(() => new Set());

  const style = VERDICT_STYLE[result.verdict];
  const counts = useMemo(() => {
    let mustFix = 0;
    let risk = 0;
    let suggestion = 0;
    for (const d of result.defects) {
      if (d.severity === "must_fix") mustFix++;
      else if (d.severity === "risk") risk++;
      else suggestion++;
    }
    return { mustFix, risk, suggestion };
  }, [result.defects]);

  const filteredDefects = useMemo(
    () =>
      result.defects.filter((defect) => {
        if (severityFilter !== "all" && defect.severity !== severityFilter) {
          return false;
        }
        const cat = defect.category ?? "correctness";
        if (categoryFilter !== "all" && cat !== categoryFilter) {
          return false;
        }
        return true;
      }),
    [categoryFilter, result.defects, severityFilter],
  );

  useEffect(() => {
    setSelectedIndex(0);
    setGuardrailOpen(false);
  }, [result.createdAt, severityFilter, categoryFilter]);

  const activeDefect =
    filteredDefects[selectedIndex] ?? filteredDefects[0] ?? null;
  const pickedDefects = result.defects.filter((defect) => picked.has(defect));
  const visiblePicked =
    filteredDefects.length > 0 &&
    filteredDefects.every((defect) => picked.has(defect));

  function togglePicked(defect: CodeReviewDefect) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(defect)) next.delete(defect);
      else next.add(defect);
      return next;
    });
  }

  function toggleVisiblePicked() {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const defect of filteredDefects) {
        if (visiblePicked) next.delete(defect);
        else next.add(defect);
      }
      return next;
    });
  }

  const architectureNotes = result.architectureNotes ?? [];
  const testAssessment = result.testAssessment ?? null;
  const omitted = result.omittedPaths.slice(0, 5).join(", ");

  return (
    <div className="rev-ai-report">
      <section className={`rev-review-verdict rev-ai-verdict ${style.tone}`}>
        <div className="rev-ai-verdict-top">
          <span className="rev-review-verdict-label">{style.label}</span>
          <div className="rev-ai-verdict-pills">
            <span className="rev-ai-count-pill is-must_fix">
              {counts.mustFix} must-fix
            </span>
            <span className="rev-ai-count-pill is-risk">
              {counts.risk} risk
            </span>
            <span className="rev-ai-count-pill is-suggestion">
              {counts.suggestion} suggestion
            </span>
          </div>
        </div>
        <p>{result.summary || "Review complete."}</p>
        <p className="rev-review-meta">
          {scopeLabel} · {result.modelName ?? "Rook"} · {result.fileCount} file
          {result.fileCount === 1 ? "" : "s"} reviewed ·{" "}
          {new Date(result.createdAt).toLocaleTimeString()}
          {omitted && ` · omitted from diff: ${omitted}`}
        </p>
      </section>

      {(architectureNotes.length > 0 || testAssessment) && (
        <div className="rev-ai-briefings">
          {architectureNotes.length > 0 && (
            <section className="rev-ai-briefing-card">
              <h3>Architecture &amp; Code Structure</h3>
              <ul className="rev-review-list">
                {architectureNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </section>
          )}
          {testAssessment && (
            <section className="rev-ai-briefing-card">
              <div className="rev-ai-briefing-head">
                <h3>Test Coverage &amp; Necessity</h3>
                <span
                  className={`rev-ai-test-pill ${TEST_STATUS_LABEL[testAssessment.status].tone}`}
                >
                  {TEST_STATUS_LABEL[testAssessment.status].label}
                </span>
              </div>
              {testAssessment.summary && (
                <p className="rev-ai-briefing-copy">{testAssessment.summary}</p>
              )}
              {testAssessment.recommendedCases.length > 0 && (
                <ul className="rev-review-list">
                  {testAssessment.recommendedCases.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}

      {(result.reasoning.length > 0 ||
        result.verified.length > 0 ||
        result.gaps.length > 0 ||
        progress) && (
        <details className="rev-review-trace-disclosure">
          <summary>
            <span>Reasoning, verified checks &amp; inspection trace</span>
            <span className="rev-review-trace-meta">
              {result.verified.length} verified · {result.gaps.length} gaps
            </span>
          </summary>
          <div className="rev-ai-evidence-grid">
            {result.reasoning.length > 0 && (
              <section className="rev-review-section">
                <h3>Reasoning</h3>
                <ul className="rev-review-list">
                  {result.reasoning.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}
            {result.verified.length > 0 && (
              <section className="rev-review-section">
                <h3>Checked in codebase</h3>
                <ul className="rev-review-list">
                  {result.verified.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}
            {result.gaps.length > 0 && (
              <section className="rev-review-section">
                <h3>Not verified</h3>
                <ul className="rev-review-list">
                  {result.gaps.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          {progress && (
            <CodeReviewProgressPanel
              status="ready"
              progress={progress}
              modelLabel={result.modelName}
            />
          )}
        </details>
      )}

      {result.defects.length === 0 ? (
        <div className="rev-ai-clear-card">
          <strong>No defects or structural issues found.</strong>
          <p>
            The inspected diff looks clean across correctness, architecture,
            structure, and testing.
          </p>
        </div>
      ) : (
        <div className="rev-ai-workbench">
          <aside className="rev-ai-findings-pane" aria-label="Review findings">
            <div className="rev-ai-filter-bar">
              <div
                className="rev-ai-sev-filters"
                role="group"
                aria-label="Filter by severity"
              >
                {(["all", "must_fix", "risk", "suggestion"] as const).map(
                  (sev) => (
                    <button
                      key={sev}
                      type="button"
                      className={`rev-filter-chip${severityFilter === sev ? " is-active" : ""}`}
                      onClick={() => setSeverityFilter(sev)}
                    >
                      {sev === "all"
                        ? `ALL (${result.defects.length})`
                        : SEVERITY_LABEL[sev]}
                    </button>
                  ),
                )}
              </div>
              <select
                aria-label="Filter by category"
                className="rev-ai-cat-select"
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(
                    e.target.value as "all" | CodeReviewDefectCategory,
                  )
                }
              >
                <option value="all">All categories</option>
                {(
                  Object.keys(CATEGORY_LABEL) as CodeReviewDefectCategory[]
                ).map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABEL[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div className="rev-review-controls">
              <label className="rev-review-model-field">
                <input
                  type="checkbox"
                  aria-label="Select all visible findings"
                  checked={visiblePicked}
                  disabled={filteredDefects.length === 0}
                  onChange={toggleVisiblePicked}
                  style={{ accentColor: "var(--brass)" }}
                />
                <span>{pickedDefects.length} selected</span>
              </label>
              {onFixSelected && (
                <button
                  type="button"
                  className="button button-primary anime-cta-chamfer rev-compact-btn"
                  disabled={pickedDefects.length === 0}
                  onClick={() => onFixSelected(pickedDefects)}
                >
                  {pickedDefects.length
                    ? `Fix ${pickedDefects.length} selected in Rook →`
                    : "Select findings to fix"}
                </button>
              )}
            </div>

            {filteredDefects.length === 0 ? (
              <p className="rev-muted-copy">
                No findings match the active filters.
              </p>
            ) : (
              <ol className="rev-ai-findings-list">
                {filteredDefects.map((defect, index) => {
                  const active = index === selectedIndex;
                  const cat = defect.category ?? "correctness";
                  return (
                    <li
                      key={`${defect.filePath}:${defect.line ?? 0}:${index}`}
                      style={{ display: "flex", alignItems: "center", gap: 8 }}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select ${defect.title}`}
                        checked={picked.has(defect)}
                        onChange={() => togglePicked(defect)}
                        style={{ accentColor: "var(--brass)", flexShrink: 0 }}
                      />
                      <button
                        type="button"
                        className={`rev-ai-finding-row is-${defect.severity}${active ? " is-active" : ""}`}
                        onClick={() => {
                          setSelectedIndex(index);
                          setGuardrailOpen(false);
                        }}
                      >
                        <div className="rev-ai-finding-row-top">
                          <span
                            className={`rev-ai-sev-tag is-${defect.severity}`}
                          >
                            {SEVERITY_LABEL[defect.severity]}
                          </span>
                          <span className="rev-ai-cat-tag">
                            {CATEGORY_LABEL[cat]}
                          </span>
                          {(defect.currentCode || defect.suggestedCode) && (
                            <span className="rev-ai-diff-tag">DIFF</span>
                          )}
                        </div>
                        <strong className="rev-ai-finding-title">
                          {defect.title}
                        </strong>
                        <code className="rev-ai-finding-loc">
                          {defectLocation(defect)}
                        </code>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </aside>

          <section
            className="rev-ai-detail-pane"
            aria-label="Selected finding detail"
          >
            {activeDefect ? (
              <div className="rev-ai-detail-card">
                <div className="rev-ai-detail-head">
                  <div className="rev-ai-detail-badges">
                    <span
                      className={`rev-ai-sev-tag is-${activeDefect.severity}`}
                    >
                      {SEVERITY_LABEL[activeDefect.severity]}
                    </span>
                    <span className="rev-ai-cat-tag">
                      {CATEGORY_LABEL[activeDefect.category ?? "correctness"]}
                    </span>
                  </div>
                  <div className="rev-ai-detail-actions">
                    {onOpenDefect && (
                      <button
                        type="button"
                        className="button button-quiet rev-compact-btn"
                        onClick={() => onOpenDefect(activeDefect)}
                      >
                        Open in Diff ↗
                      </button>
                    )}
                    {onAddNote && (
                      <button
                        type="button"
                        className="button button-quiet rev-compact-btn"
                        onClick={() => onAddNote(activeDefect)}
                      >
                        + Note
                      </button>
                    )}
                    {onFixDefect && (
                      <button
                        type="button"
                        className="button button-primary anime-cta-chamfer rev-compact-btn"
                        onClick={() => onFixDefect(activeDefect)}
                      >
                        Fix in Rook ↗
                      </button>
                    )}
                    {onPromoteGuardrail && (
                      <button
                        type="button"
                        className="button button-quiet rev-compact-btn"
                        aria-expanded={guardrailOpen}
                        onClick={() => setGuardrailOpen((cur) => !cur)}
                      >
                        Guardrail ↗
                      </button>
                    )}
                  </div>
                </div>

                <h3 className="rev-ai-detail-title">{activeDefect.title}</h3>
                <code className="rev-ai-detail-loc">
                  {defectLocation(activeDefect)}
                </code>

                {activeDefect.detail && (
                  <div className="rev-ai-detail-section">
                    <h4>Why this matters</h4>
                    <p>{activeDefect.detail}</p>
                  </div>
                )}

                <CopilotCodeDiff
                  currentCode={activeDefect.currentCode}
                  suggestedCode={activeDefect.suggestedCode}
                />

                {activeDefect.fix && (
                  <div className="rev-ai-detail-section is-fix">
                    <h4>Recommended fix</h4>
                    <p>{activeDefect.fix}</p>
                  </div>
                )}

                {onPromoteGuardrail && guardrailOpen && (
                  <div className="rev-review-guardrail-bar">
                    <span>Promote as code:</span>
                    {GUARDRAIL_TARGETS.map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        className="button button-quiet rev-compact-btn"
                        onClick={() =>
                          onPromoteGuardrail(activeDefect, target.id)
                        }
                      >
                        {target.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="rev-muted-copy">
                Select a finding from the list to inspect its explanation and
                suggested code change.
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export function CodeReviewScreen({
  service,
  projectId,
  onDismiss,
  currentScopeKey,
  currentScopeLabel,
  currentFileCount,
  collectCurrent,
  hasCurrentScope = true,
  defaultScopeKind,
  defaultBaseBranch,
  defaultHeadBranch,
  branchRefs = [],
  impactReport,
  executions,
  preferences,
  onSavePreferences,
  onOpenDefect,
  onAddNote,
  onSendToRook,
}: {
  service: AppService;
  projectId: string;
  onDismiss: () => void;
  currentScopeKey: string;
  currentScopeLabel: string;
  currentFileCount: number;
  collectCurrent: () => Promise<CodeReviewChangeset>;
  hasCurrentScope?: boolean;
  defaultScopeKind?: AiReviewScopeKind;
  defaultBaseBranch?: string;
  defaultHeadBranch?: string;
  branchRefs?: readonly string[];
  impactReport?: WorkspaceImpactReport;
  executions?: readonly ExecutionRecord[];
  preferences?: UiPreferences;
  onSavePreferences?: (next: UiPreferences) => Promise<void> | void;
  onOpenDefect?: (defect: CodeReviewDefect) => void;
  onAddNote?: (defect: CodeReviewDefect) => void;
  onSendToRook?: (prompt: string) => void;
}) {
  const initialKind: AiReviewScopeKind =
    defaultScopeKind ??
    (hasCurrentScope && currentFileCount > 0 ? "current" : "branch");
  const [scopeKind, setScopeKind] = useState<AiReviewScopeKind>(initialKind);
  const [branchContext, setBranchContext] = useState<BranchContext | null>(
    null,
  );
  const [baseBranch, setBaseBranch] = useState(defaultBaseBranch ?? "");
  const [headBranch, setHeadBranch] = useState(defaultHeadBranch ?? "");
  const [branchFiles, setBranchFiles] = useState<GitRefDiffFile[]>([]);
  const [branchDiffLoading, setBranchDiffLoading] = useState(false);
  const [branchDiffError, setBranchDiffError] = useState<string | null>(null);
  const [branchView, setBranchView] = useState<"audit" | "explain">("audit");

  useEffect(() => {
    if (!service.listLocalBranches) return;
    let cancelled = false;
    void service
      .listLocalBranches(projectId)
      .then((ctx) => {
        if (cancelled) return;
        setBranchContext(ctx);
        const allOptions = Array.from(
          new Set([
            ...ctx.branches,
            ...branchRefs.filter((ref) => !ref.includes("HEAD")),
          ]),
        );
        const head =
          defaultHeadBranch || ctx.currentBranch || allOptions[0] || "HEAD";
        setHeadBranch((prev) => prev || head);
        setBaseBranch(
          (prev) =>
            prev ||
            defaultBaseBranch ||
            pickDefaultBaseBranch(allOptions, head),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [branchRefs, defaultBaseBranch, defaultHeadBranch, projectId, service]);

  const branchOptions = useMemo(() => {
    const merged = [
      ...(branchContext?.branches ?? []),
      ...branchRefs,
      ...(defaultBaseBranch ? [defaultBaseBranch] : []),
      ...(defaultHeadBranch ? [defaultHeadBranch] : []),
    ].filter((ref) => Boolean(ref) && !ref.endsWith("/HEAD"));
    return Array.from(new Set(merged));
  }, [
    branchContext?.branches,
    branchRefs,
    defaultBaseBranch,
    defaultHeadBranch,
  ]);

  const effectiveHead = headBranch || branchContext?.currentBranch || "HEAD";
  const sameBranches = Boolean(
    scopeKind === "branch" && baseBranch && baseBranch === effectiveHead,
  );

  useEffect(() => {
    if (
      scopeKind !== "branch" ||
      !baseBranch ||
      !effectiveHead ||
      sameBranches ||
      !service.listGitRefDiffFiles
    ) {
      setBranchFiles([]);
      setBranchDiffError(null);
      return;
    }
    let cancelled = false;
    setBranchDiffLoading(true);
    setBranchDiffError(null);
    void service
      .listGitRefDiffFiles(projectId, baseBranch, effectiveHead, {
        useMergeBase: true,
      })
      .then((files) => {
        if (!cancelled) setBranchFiles(files);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setBranchFiles([]);
          setBranchDiffError(
            cause instanceof Error
              ? cause.message
              : "Could not compare selected branches.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setBranchDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [baseBranch, effectiveHead, projectId, sameBranches, scopeKind, service]);

  const activeScopeKey =
    scopeKind === "branch"
      ? `branch:${baseBranch}...${effectiveHead}`
      : currentScopeKey;
  const activeScopeLabel =
    scopeKind === "branch"
      ? `Branch ${effectiveHead} vs ${baseBranch}`
      : currentScopeLabel;

  const explainActive = scopeKind === "branch" && branchView === "explain";
  const explainKey = branchExplainKey(projectId, baseBranch, effectiveHead);
  const explainEntry = useBranchExplainStore(
    (state) => state.entries[explainKey],
  );
  const explainBusy =
    explainEntry?.status === "collecting" || explainEntry?.status === "running";
  const branchReady =
    Boolean(baseBranch && effectiveHead) &&
    !sameBranches &&
    !branchDiffLoading &&
    !branchDiffError &&
    branchFiles.length > 0;

  const entry = useCodeReviewStore(
    (state) => state.entries[codeReviewKey(projectId, activeScopeKey)],
  );
  const models = useRookStore((state) => state.models);
  const providers = useRookStore((state) => state.providers);
  const currentModel = useRookStore((state) => state.currentModel);
  const [localOverride, setLocalOverride] = useState<{
    provider: string;
    id: string;
  } | null>(preferences?.reviewModel ?? null);

  useEffect(() => {
    setLocalOverride(preferences?.reviewModel ?? null);
  }, [preferences?.reviewModel]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      event.preventDefault();
      onDismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  const effectiveOverride = preferences
    ? (preferences.reviewModel ?? null)
    : localOverride;
  const selectableModels = useMemo(() => {
    const configured = new Set(
      providers.filter((p) => p.configured).map((p) => p.id),
    );
    const list =
      configured.size > 0
        ? models.filter((m) => configured.has(m.provider))
        : models;
    if (
      effectiveOverride &&
      !list.some(
        (m) =>
          m.provider === effectiveOverride.provider &&
          m.id === effectiveOverride.id,
      )
    ) {
      return [
        ...list,
        {
          provider: effectiveOverride.provider,
          id: effectiveOverride.id,
          name: `${effectiveOverride.provider}/${effectiveOverride.id}`,
        },
      ];
    }
    return list;
  }, [effectiveOverride, models, providers]);

  const checkEvidenceCount = useMemo(() => {
    if (!executions?.length) return 0;
    const unique = new Set(
      executions
        .filter((r) => r.status !== "running")
        .map((r) => `${r.program} ${r.args.join(" ")}`.trim()),
    );
    return unique.size;
  }, [executions]);

  const status = entry?.status ?? "idle";
  const busy = status === "collecting" || status === "running";
  const result = entry?.result ?? null;
  const activeModelLabel = useMemo(() => {
    if (effectiveOverride) {
      return (
        selectableModels.find(
          (model) =>
            model.provider === effectiveOverride.provider &&
            model.id === effectiveOverride.id,
        )?.name ?? `${effectiveOverride.provider}/${effectiveOverride.id}`
      );
    }
    return currentModel?.name ?? null;
  }, [currentModel?.name, effectiveOverride, selectableModels]);

  const mustFixDefects = result
    ? result.defects.filter((d) => d.severity === "must_fix")
    : [];

  const branchStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const file of branchFiles) {
      added += file.addedLines;
      removed += file.removedLines;
    }
    return { added, removed };
  }, [branchFiles]);

  const collectActiveChangeset = async (): Promise<CodeReviewChangeset> => {
    if (scopeKind === "current") {
      return collectCurrent();
    }
    if (!baseBranch || !effectiveHead || sameBranches) {
      throw new Error("Choose two different branches to compare.");
    }
    const files = service.listGitRefDiffFiles
      ? await service.listGitRefDiffFiles(
          projectId,
          baseBranch,
          effectiveHead,
          {
            useMergeBase: true,
          },
        )
      : branchFiles;
    return collectHunkChangeset(
      files.map((file) => file.path),
      (filePath) =>
        service.readGitFileDiffPair(projectId, filePath, {
          baseRef: baseBranch,
          headRef: effectiveHead,
          useMergeBase: true,
        }),
    );
  };

  const canRunReview =
    !busy &&
    (scopeKind === "current"
      ? currentFileCount > 0
      : Boolean(baseBranch && effectiveHead) &&
        !sameBranches &&
        !branchDiffLoading &&
        !branchDiffError &&
        branchFiles.length > 0);

  const sendDraftToRook = onSendToRook
    ? (prompt: string) => {
        onDismiss();
        onSendToRook(prompt);
      }
    : undefined;

  return (
    <main className="rev-ai-screen" aria-label="AI Code Review">
      <header className="rev-ai-head">
        <div className="rev-ai-head-left">
          <button
            type="button"
            className="button button-quiet rev-compact-btn"
            onClick={onDismiss}
          >
            ← Back
          </button>
          <div>
            <span className="rev-kicker">
              {explainActive
                ? "REV-AI // BRANCH WALKTHROUGH"
                : "REV-AI // SENIOR CODE REVIEW"}
            </span>
            <h2>
              {explainActive
                ? "Walk through this branch"
                : "Comprehensive Diff & Architecture Review"}
            </h2>
          </div>
        </div>
        <div className="rev-ai-head-actions">
          {explainActive ? (
            explainBusy ? (
              <button
                type="button"
                className="button button-quiet rev-compact-btn"
                onClick={() => cancelBranchExplain(service, explainKey)}
              >
                Stop explain
              </button>
            ) : (
              <button
                type="button"
                className="button button-primary anime-cta-chamfer rev-compact-btn"
                disabled={!branchReady}
                onClick={() =>
                  void runBranchExplain({
                    service,
                    projectId,
                    baseRef: baseBranch,
                    headRef: effectiveHead,
                    files: branchFiles,
                    modelOverride: effectiveOverride,
                  })
                }
              >
                {explainEntry?.result
                  ? "Explain again ↗"
                  : "Explain branch ↗"}
              </button>
            )
          ) : (
            <>
              {mustFixDefects.length > 0 && sendDraftToRook && !busy && (
                <button
                  type="button"
                  className="button button-quiet rev-compact-btn"
                  onClick={() =>
                    sendDraftToRook(
                      buildFixDefectsPrompt(activeScopeLabel, mustFixDefects),
                    )
                  }
                >
                  Fix {mustFixDefects.length} Must-Fix in Rook →
                </button>
              )}
              {busy && (
                <button
                  type="button"
                  className="button button-quiet rev-compact-btn"
                  onClick={() =>
                    cancelCodeReview(service, projectId, activeScopeKey)
                  }
                >
                  Stop review
                </button>
              )}
              <button
                type="button"
                className="button button-primary anime-cta-chamfer rev-compact-btn"
                disabled={!canRunReview}
                onClick={() =>
                  void runCodeReview({
                    service,
                    projectId,
                    scopeKey: activeScopeKey,
                    label: activeScopeLabel,
                    collect: collectActiveChangeset,
                    executions,
                    impactReport:
                      scopeKind === "current" ? impactReport : undefined,
                    modelOverride: effectiveOverride,
                  })
                }
              >
                {result ? "Run again ↗" : "Review changes ↗"}
              </button>
            </>
          )}
        </div>
      </header>

      <section className="rev-ai-scope-bar" aria-label="Review scope and model">
        {hasCurrentScope && (
          <div
            className="rev-ai-scope-modes"
            role="tablist"
            aria-label="Review target"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scopeKind === "current"}
              className={`rev-scope-tab${scopeKind === "current" ? " is-active" : ""}`}
              disabled={busy}
              onClick={() => setScopeKind("current")}
            >
              <span>{currentScopeLabel}</span>
              <span className="rev-scope-count">{currentFileCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scopeKind === "branch"}
              className={`rev-scope-tab${scopeKind === "branch" ? " is-active" : ""}`}
              disabled={busy}
              onClick={() => setScopeKind("branch")}
            >
              <span>Branch Compare</span>
            </button>
          </div>
        )}

        {scopeKind === "branch" && (
          <div
            className="rev-ai-scope-modes"
            role="tablist"
            aria-label="Branch compare view"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!explainActive}
              title="Issues, architecture, structure and tests"
              className={`rev-scope-tab${explainActive ? "" : " is-active"}`}
              onClick={() => setBranchView("audit")}
            >
              <span>Audit</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={explainActive}
              title="Read-only walkthrough of what the branch changes"
              className={`rev-scope-tab${explainActive ? " is-active" : ""}`}
              onClick={() => setBranchView("explain")}
            >
              <span>Explain</span>
            </button>
          </div>
        )}
        {scopeKind === "branch" && (
          <div className="rev-ai-branch-picker">
            <label className="rev-review-model-field">
              <span>Base</span>
              <select
                aria-label="Base branch"
                value={baseBranch}
                disabled={busy || branchOptions.length === 0}
                onChange={(e) => setBaseBranch(e.target.value)}
              >
                {branchOptions.length === 0 && (
                  <option value={baseBranch}>
                    {baseBranch || "No branches"}
                  </option>
                )}
                {branchOptions.map((ref) => (
                  <option key={`base:${ref}`} value={ref}>
                    {ref}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="rev-mini-btn"
              title="Swap base and target branches"
              disabled={busy || !baseBranch || !effectiveHead}
              onClick={() => {
                setBaseBranch(effectiveHead);
                setHeadBranch(baseBranch);
              }}
            >
              ⇄
            </button>
            <label className="rev-review-model-field">
              <span>Target</span>
              <select
                aria-label="Target branch"
                value={effectiveHead}
                disabled={busy || branchOptions.length === 0}
                onChange={(e) => setHeadBranch(e.target.value)}
              >
                {branchOptions.length === 0 && (
                  <option value={effectiveHead}>{effectiveHead}</option>
                )}
                {branchOptions.map((ref) => (
                  <option key={`head:${ref}`} value={ref}>
                    {ref}
                  </option>
                ))}
              </select>
            </label>
            <span className="rev-ai-branch-stat">
              {sameBranches
                ? "Choose two different branches"
                : branchDiffLoading
                  ? "Comparing…"
                  : branchDiffError
                    ? branchDiffError
                    : `${branchFiles.length} file${branchFiles.length === 1 ? "" : "s"} · +${branchStats.added} / -${branchStats.removed}`}
            </span>
          </div>
        )}

        <div className="rev-ai-model-controls">
          <label className="rev-review-model-field">
            <span>Reviewer model</span>
            <select
              value={
                effectiveOverride
                  ? `${effectiveOverride.provider}\0${effectiveOverride.id}`
                  : ""
              }
              disabled={busy}
              onChange={(event) => {
                const raw = event.target.value;
                const nextModel = raw
                  ? (() => {
                      const [provider, id] = raw.split("\0");
                      return provider && id ? { provider, id } : undefined;
                    })()
                  : undefined;
                setLocalOverride(nextModel ?? null);
                if (preferences && onSavePreferences) {
                  void onSavePreferences({
                    ...preferences,
                    reviewModel: nextModel,
                  });
                }
              }}
            >
              <option value="">
                Same as Rook ({currentModel?.name ?? "default"})
              </option>
              {selectableModels.map((model) => (
                <option
                  key={`${model.provider}:${model.id}`}
                  value={`${model.provider}\0${model.id}`}
                >
                  {model.name} ({model.provider})
                </option>
              ))}
            </select>
          </label>
          {!explainActive && (
            <span className="rev-review-evidence-pill">
              {checkEvidenceCount > 0
                ? `${checkEvidenceCount} check${checkEvidenceCount === 1 ? "" : "s"} attached`
                : "No check evidence"}
            </span>
          )}
        </div>
      </section>

      {explainActive ? (
        <BranchExplainView
          key={`${baseBranch}...${effectiveHead}`}
          service={service}
          projectId={projectId}
          baseRef={baseBranch}
          headRef={effectiveHead}
          files={branchFiles}
          filesLoading={branchDiffLoading}
          canRun={branchReady}
          modelOverride={effectiveOverride}
          preferences={preferences}
          onAskRook={sendDraftToRook}
        />
      ) : (
        <div className="rev-ai-scroll">
          {(busy || status === "error") && (
            <CodeReviewProgressPanel
              status={status}
              progress={entry?.progress}
              modelLabel={activeModelLabel}
              error={entry?.error}
            />
          )}

          {entry?.error && (
            <p className="inline-error" role="alert">
              {entry.error}
            </p>
          )}

          {result ? (
            <ReviewVerdictWorkspace
              result={result}
              progress={entry?.progress}
              scopeLabel={activeScopeLabel}
              onOpenDefect={onOpenDefect}
              onAddNote={onAddNote}
              onFixSelected={
                sendDraftToRook
                  ? (defects) =>
                      sendDraftToRook(
                        buildFixDefectsPrompt(activeScopeLabel, defects),
                      )
                  : undefined
              }
              onFixDefect={
                sendDraftToRook
                  ? (defect) =>
                      sendDraftToRook(
                        buildFixDefectsPrompt(activeScopeLabel, [defect]),
                      )
                  : undefined
              }
              onPromoteGuardrail={
                sendDraftToRook
                  ? (defect, target) =>
                      sendDraftToRook(buildGuardrailPrompt(defect, target))
                  : undefined
              }
            />
          ) : !busy && !entry?.error ? (
            <div className="rev-ai-standby">
              <h3>Ready for senior-engineer code review</h3>
              <p>
                Rook inspects <code>{activeScopeLabel}</code> in read-only mode
                for correctness bugs, architecture &amp; code-structure flaws,
                missing test coverage, and Copilot-style code suggestions.
              </p>
              {scopeKind === "current" && currentFileCount === 0 && (
                <p className="rev-muted-copy">
                  Working tree is clean. Switch to{" "}
                  <strong>Branch Compare</strong> above to review any branch
                  against a base branch.
                </p>
              )}
            </div>
          ) : null}
        </div>
      )}
    </main>
  );
}
