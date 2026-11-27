import { useEffect, useMemo, useRef, useState } from "react";
import "./quality.css";
import type { QualityRemediationBatch } from "../../state/rook-store";
import type { AppService } from "../../services/app-service";
import type {
  EditorDiagnostic,
  ProjectSummary,
  QualityCapabilities,
  QualityDecision,
  QualityFinding,
  QualityProgressEvent,
  QualityRun,
} from "../../services/contracts";
import { QualityChecksDrawer } from "./QualityChecksDrawer";
import { QualityInspector } from "./QualityInspector";
import {
  buildDecisionMap,
  computeQualityGate,
  computeQualityKpis,
  DEFAULT_QUALITY_FILTERS,
  extractBoundedExcerpt,
  filterQualityFindings,
  findingId,
  mapEditorDiagnosticsToQualityFindings,
  normalizeQualityCategory,
  providerLanguageLookup,
  summarizeCoverageState,
  type ExcerptLine,
  type QualityFilterState,
} from "./quality-domain";
import {
  MAX_QUALITY_FIX_BATCH,
  summarizeRemediationVerification,
  type QualityRemediationLaunchRequest,
  type QualityRemediationPreset,
} from "./quality-remediation";
import { QualityRemediationModal } from "./QualityRemediationModal";
import { QualitySetupModal } from "./QualitySetupModal";

interface Props {
  service: AppService;
  project: ProjectSummary | null;
  browserPreview: boolean;
  trusted: boolean;
  rookWorktreeActive: boolean;
  rookBusy: boolean;
  rookModelConfigured: boolean;
  rookModelName: string | null;
  qualityBatch: QualityRemediationBatch | null;
  unsavedCount: number;
  editorDiagnostics: EditorDiagnostic[];
  activeFilePath: string | null;
  onSaveAllDirty: () => Promise<boolean>;
  onTrust: () => Promise<void>;
  onOpenFile: (path: string, line: number) => void;
  onOpenProject: () => void;
  onAskRook: (prompt: string) => void;
  onLaunchRemediation: (
    request: QualityRemediationLaunchRequest,
  ) => Promise<void>;
  onApplyRookWorktree: () => Promise<void>;
  onFocusRook: () => void;
  onOpenRookModelPicker: () => void;
  onMarkRemediationReScanned: (runId: string) => void;
  onDismissRemediationBanner: () => void;
  onLatestRunChange?: (
    projectId: string,
    run: QualityRun | null,
    stale: boolean,
  ) => void;
}

type QualitySubView = "issues" | "overview" | "history";
type QualityScope = "changes" | "project";

interface ProjectUiState {
  activeId: string | null;
  subView: QualitySubView;
  scope: QualityScope | null;
  filters: QualityFilterState;
  selectedFingerprints: string[];
}

const savedReports = new Map<string, QualityRun[]>();
const savedDecisions = new Map<string, QualityDecision[]>();
const projectUiCache = new Map<string, ProjectUiState>();

function getUiState(projectId: string): ProjectUiState {
  return (
    projectUiCache.get(projectId) ?? {
      activeId: null,
      subView: "issues",
      scope: null,
      filters: DEFAULT_QUALITY_FILTERS,
      selectedFingerprints: [],
    }
  );
}

function ModalReticles() {
  return (
    <svg
      className="anime-modal-reticles"
      viewBox="0 0 600 400"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d="M2 18V2H18" />
      <path d="M582 2H598V18" />
      <path d="M2 382V398H18" />
      <path d="M582 398H598V382" />
    </svg>
  );
}

export function QualityScreen({
  service,
  project,
  browserPreview,
  trusted,
  rookWorktreeActive,
  rookBusy,
  rookModelConfigured,
  rookModelName,
  qualityBatch,
  unsavedCount,
  editorDiagnostics,
  activeFilePath,
  onSaveAllDirty,
  onTrust,
  onOpenFile,
  onOpenProject,
  onAskRook,
  onLaunchRemediation,
  onApplyRookWorktree,
  onFocusRook,
  onOpenRookModelPicker,
  onMarkRemediationReScanned,
  onDismissRemediationBanner,
  onLatestRunChange,
}: Props) {
  const [capabilities, setCapabilities] = useState<QualityCapabilities | null>(
    null,
  );
  const [history, setHistory] = useState<QualityRun[]>(
    () => (project ? savedReports.get(project.id) : undefined) ?? [],
  );
  const [decisionsList, setDecisionsList] = useState<QualityDecision[]>(
    () => (project ? savedDecisions.get(project.id) : undefined) ?? [],
  );
  const [activeId, setActiveId] = useState<string | null>(() =>
    project ? getUiState(project.id).activeId : null,
  );
  const [subView, setSubView] = useState<QualitySubView>(() =>
    project ? getUiState(project.id).subView : "issues",
  );
  const [explicitScope, setExplicitScope] = useState<QualityScope | null>(() =>
    project ? getUiState(project.id).scope : null,
  );
  const [filters, setFilters] = useState<QualityFilterState>(() =>
    project ? getUiState(project.id).filters : DEFAULT_QUALITY_FILTERS,
  );
  const [selectedFingerprints, setSelectedFingerprints] = useState<string[]>(
    () => (project ? getUiState(project.id).selectedFingerprints : []),
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<QualityProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mutationTime, setMutationTime] = useState(0);
  const [checksOpen, setChecksOpen] = useState(false);
  const [warningsExpanded, setWarningsExpanded] = useState(false);

  const [trustOpen, setTrustOpen] = useState(false);
  const [unsavedOpen, setUnsavedOpen] = useState(false);
  const [buildConsentOpen, setBuildConsentOpen] = useState(false);
  const [pendingAllowBuild, setPendingAllowBuild] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [remediateOpen, setRemediateOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [remediatePreset, setRemediatePreset] =
    useState<QualityRemediationPreset>("single");

  const [ignoreOpen, setIgnoreOpen] = useState(false);
  const [ignoreReason, setIgnoreReason] = useState("");
  const [decisionPending, setDecisionPending] = useState(false);
  const [excerpt, setExcerpt] = useState<ExcerptLine[]>([]);
  const [editorDiagsExpanded, setEditorDiagsExpanded] = useState(false);
  const [applyWorktreePending, setApplyWorktreePending] = useState(false);

  const trustDialog = useRef<HTMLDialogElement>(null);
  const unsavedDialog = useRef<HTMLDialogElement>(null);
  const buildDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (trustOpen) trustDialog.current?.showModal();
    else trustDialog.current?.close();
  }, [trustOpen]);

  useEffect(() => {
    if (unsavedOpen) unsavedDialog.current?.showModal();
    else unsavedDialog.current?.close();
  }, [unsavedOpen]);

  useEffect(() => {
    if (buildConsentOpen) buildDialog.current?.showModal();
    else buildDialog.current?.close();
  }, [buildConsentOpen]);

  useEffect(() => {
    if (!project) return;
    projectUiCache.set(project.id, {
      activeId,
      subView,
      scope: explicitScope,
      filters,
      selectedFingerprints,
    });
  }, [
    project,
    activeId,
    subView,
    explicitScope,
    filters,
    selectedFingerprints,
  ]);

  useEffect(() => {
    if (!project || browserPreview) return;
    let alive = true;
    const cachedUi = getUiState(project.id);
    setHistory(savedReports.get(project.id) ?? []);
    setDecisionsList(savedDecisions.get(project.id) ?? []);
    setActiveId(cachedUi.activeId);
    setSubView(cachedUi.subView);
    setExplicitScope(cachedUi.scope);
    setFilters(cachedUi.filters);
    setSelectedFingerprints(cachedUi.selectedFingerprints);
    setSelectedIndex(null);
    setMobileDetailOpen(false);
    setError(null);
    setMutationTime(0);
    setCapabilities(null);
    setWarningsExpanded(false);
    void Promise.all([
      service.getQualityCapabilities(project.id),
      service.listQualityScans(project.id),
      service.listQualityDecisions(project.id),
    ])
      .then(([nextCapabilities, reports, decisions]) => {
        if (!alive) return;
        setCapabilities(nextCapabilities);
        savedReports.set(project.id, reports);
        savedDecisions.set(project.id, decisions);
        setHistory(reports);
        setDecisionsList(decisions);
      })
      .catch((failure) => {
        if (alive) setError(String(failure));
      });
    return () => {
      alive = false;
    };
  }, [project?.id, browserPreview, service]);

  useEffect(() => {
    if (!project || browserPreview) return;
    let alive = true;
    let stopFs: (() => void) | undefined;
    let stopProg: (() => void) | undefined;
    void service
      .listenWorkspaceFsChanged((event) => {
        if (alive && event.projectId === project.id)
          setMutationTime(event.timestampMs);
      })
      .then((unlisten) => {
        if (alive) stopFs = unlisten;
        else unlisten();
      })
      .catch(() => undefined);
    void service
      .listenQualityProgress((event) => {
        if (alive && event.projectId === project.id) {
          setProgress(event);
        }
      })
      .then((unlisten) => {
        if (alive) stopProg = unlisten;
        else unlisten();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      stopFs?.();
      stopProg?.();
    };
  }, [project?.id, browserPreview, service]);

  const report = history.find((item) => item.id === activeId) ?? history[0];
  const latestReport = history[0] ?? null;
  const stale = Boolean(
    report?.sourceDigest &&
      ((capabilities?.sourceDigest &&
        capabilities.sourceDigest !== report.sourceDigest) ||
        mutationTime > report.completedAt),
  );
  const latestStale = Boolean(
    latestReport?.sourceDigest &&
      ((capabilities?.sourceDigest &&
        capabilities.sourceDigest !== latestReport.sourceDigest) ||
        mutationTime > latestReport.completedAt),
  );

  const lastReportedRef = useRef<{
    projectId: string;
    run: QualityRun | null;
    stale: boolean;
  } | null>(null);

  useEffect(() => {
    if (!project) return;
    const prev = lastReportedRef.current;
    if (
      prev &&
      prev.projectId === project.id &&
      prev.run === latestReport &&
      prev.stale === latestStale
    ) {
      return;
    }
    lastReportedRef.current = {
      projectId: project.id,
      run: latestReport,
      stale: latestStale,
    };
    onLatestRunChange?.(project.id, latestReport, latestStale);
  }, [project?.id, latestReport, latestStale, onLatestRunChange]);

  const hasBaseline = history.some(
    (run) =>
      run.scope !== "changes" &&
      (run.status === "completed" ||
        (run.baselineEligible && (run.completedProviders?.length ?? 0) > 0)),
  );
  const hasMeaningfulChanges = (capabilities?.changedFiles?.length ?? 0) > 0;
  const effectiveScope: QualityScope =
    explicitScope ??
    (hasBaseline && hasMeaningfulChanges ? "changes" : "project");

  const decisions = useMemo(
    () => buildDecisionMap(decisionsList),
    [decisionsList],
  );
  const providerLanguages = useMemo(
    () =>
      providerLanguageLookup([
        ...(capabilities?.providers ?? []),
        ...(report?.providers ?? []),
      ]),
    [capabilities?.providers, report?.providers],
  );

  const filteredFindings = useMemo(() => {
    if (!report) return [];
    return filterQualityFindings(
      report.findings,
      filters,
      decisions,
      providerLanguages,
    );
  }, [report, filters, decisions, providerLanguages]);

  const kpis = useMemo(
    () => computeQualityKpis(report, decisions),
    [report, decisions],
  );

  const coverage = useMemo(
    () => summarizeCoverageState(capabilities, report),
    [capabilities, report],
  );

  const activeEntry =
    selectedIndex === null
      ? filteredFindings[0]
      : filteredFindings.find((entry) => entry.index === selectedIndex);
  const issue = activeEntry?.finding ?? null;
  const issueDecision = activeEntry?.decision;

  useEffect(() => {
    setIgnoreOpen(false);
    setIgnoreReason("");
    if (!project || !issue || browserPreview) {
      setExcerpt([]);
      return;
    }
    let alive = true;
    void service
      .readProjectFile(project.id, issue.path)
      .then((res) => {
        if (!alive || res.kind !== "text" || !res.content) {
          if (alive) setExcerpt([]);
          return;
        }
        setExcerpt(extractBoundedExcerpt(res.content, issue.line, 3));
      })
      .catch(() => {
        if (alive) setExcerpt([]);
      });
    return () => {
      alive = false;
    };
  }, [project?.id, issue?.path, issue?.line, browserPreview, service]);

  const ready = coverage.readyProviders;
  const installableProviders =
    capabilities?.providers.filter(
      (provider) => !provider.available && provider.installable,
    ) ?? [];
  const hasBuildProviders = ready.some((provider) => provider.requiresBuild);

  const availableLanguages = useMemo(() => {
    const langs = new Set<string>();
    for (const p of [
      ...(capabilities?.providers ?? []),
      ...(report?.providers ?? []),
    ]) {
      langs.add(p.language);
    }
    return Array.from(langs).sort();
  }, [capabilities?.providers, report?.providers]);

  const gate = useMemo(
    () =>
      computeQualityGate({
        run: report,
        capabilities,
        stale,
        decisions,
      }),
    [report, capabilities, stale, decisions],
  );

  const editorMappedFindings = useMemo(
    () =>
      mapEditorDiagnosticsToQualityFindings(editorDiagnostics, activeFilePath),
    [editorDiagnostics, activeFilePath],
  );

  const selectedFileCount = useMemo(() => {
    if (!report || selectedFingerprints.length === 0) return 0;
    const set = new Set(selectedFingerprints);
    const paths = new Set<string>();
    for (const f of report.findings) {
      if (set.has(findingId(f))) paths.add(f.path);
    }
    return paths.size;
  }, [report, selectedFingerprints]);

  const remediationVerification = useMemo(() => {
    if (!project || !qualityBatch || qualityBatch.projectId !== project.id) {
      return null;
    }
    if (qualityBatch.status === "running") return null;
    const baseline =
      history.find((item) => item.id === qualityBatch.runId) ?? null;
    return summarizeRemediationVerification({
      baselineRun: baseline,
      latestRun: latestReport,
      baselineRunId: qualityBatch.runId,
      targetFingerprints: qualityBatch.findingFingerprints,
      worktreeActive: qualityBatch.target === "worktree" && rookWorktreeActive,
    });
  }, [project, qualityBatch, history, latestReport, rookWorktreeActive]);

  const filtersDirty =
    filters.query !== "" ||
    filters.language !== "all" ||
    filters.category !== "all" ||
    filters.priority !== "all" ||
    filters.change !== "all" ||
    filters.decision !== "open";

  async function runScan(allowBuildChecks: boolean) {
    if (!project) return;
    setRunning(true);
    setProgress(null);
    setError(null);
    try {
      const next = await service.startQualityScan(project.id, {
        scope: effectiveScope,
        allowBuildChecks,
      });
      setHistory((current) => {
        const updated = [next, ...current].slice(0, 25);
        savedReports.set(project.id, updated);
        return updated;
      });
      setActiveId(next.id);
      setSelectedIndex(null);
      setMutationTime(0);
      setWarningsExpanded(false);
      if (
        qualityBatch &&
        qualityBatch.projectId === project.id &&
        qualityBatch.status === "settled"
      ) {
        onMarkRemediationReScanned(next.id);
      }
      void service
        .getQualityCapabilities(project.id)
        .then(setCapabilities)
        .catch(() => undefined);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }

  function startAnalysisFlow() {
    if (hasBuildProviders) {
      setBuildConsentOpen(true);
      return;
    }
    if (unsavedCount > 0) {
      setPendingAllowBuild(false);
      setUnsavedOpen(true);
      return;
    }
    void runScan(false);
  }

  function continueAfterBuildChoice(allowBuild: boolean) {
    setBuildConsentOpen(false);
    if (unsavedCount > 0) {
      setPendingAllowBuild(allowBuild);
      setUnsavedOpen(true);
      return;
    }
    void runScan(allowBuild);
  }

  async function saveAndAnalyze() {
    setSavePending(true);
    setSaveError(null);
    try {
      const saved = await onSaveAllDirty();
      if (!saved) {
        setSaveError(
          "Unsaved files could not all be saved. Analysis was not started.",
        );
        return;
      }
      setUnsavedOpen(false);
      await runScan(pendingAllowBuild);
    } catch (failure) {
      setSaveError(String(failure));
    } finally {
      setSavePending(false);
    }
  }

  async function installTools(providerIds: string[], analyzeAfter: boolean) {
    if (!project) return;
    setError(null);
    await service.installQualityTools(providerIds);
    const updated = await service.getQualityCapabilities(project.id);
    setCapabilities(updated);
    if (analyzeAfter && trusted) {
      if (updated.providers.some((p) => p.available && p.requiresBuild)) {
        setBuildConsentOpen(true);
      } else if (unsavedCount > 0) {
        setPendingAllowBuild(false);
        setUnsavedOpen(true);
      } else {
        await runScan(false);
      }
    }
  }

  async function removeManagedTool(providerId: string) {
    if (!project || !service.removeQualityTools) return;
    setError(null);
    await service.removeQualityTools([providerId]);
    const updated = await service.getQualityCapabilities(project.id);
    setCapabilities(updated);
  }

  async function importSarif() {
    if (!project) return;
    setError(null);
    try {
      const path = await service.chooseQualityReport();
      if (!path) return;
      const next = await service.importQualitySarif(project.id, path);
      setHistory((current) => {
        const updated = [next, ...current].slice(0, 25);
        savedReports.set(project.id, updated);
        return updated;
      });
      setActiveId(next.id);
      setSelectedIndex(null);
    } catch (failure) {
      setError(String(failure));
    }
  }

  async function updateDecision(
    finding: QualityFinding,
    status: "open" | "ignored",
    reason: string,
  ) {
    if (!project) return;
    setDecisionPending(true);
    setError(null);
    try {
      const updated = await service.saveQualityDecision(
        project.id,
        findingId(finding),
        status,
        reason,
      );
      savedDecisions.set(project.id, updated);
      setDecisionsList(updated);
      setIgnoreOpen(false);
      setIgnoreReason("");
    } catch (failure) {
      setError(String(failure));
    } finally {
      setDecisionPending(false);
    }
  }

  async function pruneHistory() {
    if (!project) return;
    setError(null);
    try {
      const updated = await service.pruneQualityHistory(project.id, 5);
      savedReports.set(project.id, updated);
      setHistory(updated);
      if (activeId && !updated.some((r) => r.id === activeId)) {
        setActiveId(updated[0]?.id ?? null);
      }
    } catch (failure) {
      setError(String(failure));
    }
  }

  function toggleSelection(finding: QualityFinding) {
    const fp = findingId(finding);
    setSelectedFingerprints((prev) =>
      prev.includes(fp) ? prev.filter((id) => id !== fp) : [...prev, fp],
    );
  }

  function toggleSelectVisible() {
    const visible = filteredFindings
      .slice(0, 250)
      .map((e) => findingId(e.finding));
    if (visible.length === 0) return;
    const allSelected = visible.every((fp) =>
      selectedFingerprints.includes(fp),
    );
    if (allSelected) {
      setSelectedFingerprints((prev) =>
        prev.filter((fp) => !visible.includes(fp)),
      );
    } else {
      setSelectedFingerprints((prev) =>
        Array.from(new Set([...prev, ...visible])),
      );
    }
  }

  if (!project || browserPreview) {
    return (
      <section className="qs-page content-page">
        <div className="qs-standby-plate">
          <span className="qs-reticle-mark" aria-hidden="true">
            ⌖
          </span>
          <span className="eyebrow">
            {browserPreview ? "DESKTOP RUNTIME" : "SYS-QL // STANDBY"}
          </span>
          <h1 className="qs-title">Code Quality</h1>
          <p>
            {browserPreview
              ? "Code Quality runs local language analyzers and is available in the Laplace desktop app."
              : "Discover defects across 12 language ecosystems, verify fixes cleanly with Rook, and inspect coverage without managing servers."}
          </p>
          {!browserPreview && (
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              onClick={onOpenProject}
            >
              Open project ↗
            </button>
          )}
        </div>
      </section>
    );
  }

  const analyzeDisabledReason = !trusted
    ? "Trust project to run local analyzers"
    : !ready.length
      ? "No analyzer installed for detected languages"
      : null;

  const statusBadgeClass = running
    ? "is-scanning"
    : !capabilities && !error
      ? "is-checking"
      : coverage.tier === "ready"
        ? "is-ready"
        : "is-warn";

  const statusBadgeText = running
    ? "ANALYZING"
    : !capabilities && !error
      ? "DISCOVERING"
      : coverage.tier === "ready"
        ? "READY"
        : coverage.tier === "partial_role"
          ? "PARTIAL COVERAGE"
          : coverage.tier === "uncovered"
            ? "CHECKS MISSING"
            : "STANDBY";

  const ctaLabel = running
    ? "Analyzing…"
    : effectiveScope === "changes"
      ? "Analyze changes ↗"
      : report
        ? "Analyze again ↗"
        : "Analyze project ↗";

  const progressText =
    progress?.stage === "analyzing" && progress.providerId
      ? `EXECUTING ${progress.providerId.toUpperCase()} (${progress.completedProviders + 1}/${Math.max(1, progress.totalProviders)}) · T+${(progress.elapsedMs / 1000).toFixed(1)}s`
      : progress?.stage === "finalizing"
        ? `FINALIZING REPORT & BASELINE COMPARISON · T+${((progress.elapsedMs ?? 0) / 1000).toFixed(1)}s`
        : "DISCOVERING SAVED WORKSPACE INPUTS & SUBPROJECT ROOTS…";

  return (
    <section className="qs-page content-page" aria-label="Code Quality">
      <header className="qs-command-bar">
        <div className="qs-command-main">
          <div className="qs-brand">
            <div className="qs-brand-row">
              <span className="eyebrow">
                {project.name} // CODE QUALITY CONSOLE
                {capabilities?.roots && capabilities.roots.length > 1
                  ? ` · ${capabilities.roots.length} ROOTS`
                  : ""}
              </span>
              <span
                className={`qs-status-badge ${statusBadgeClass}`}
                aria-live="polite"
              >
                <span className="qs-led" aria-hidden="true" />
                {statusBadgeText}
              </span>
            </div>
            <h1 className="qs-title">Code Quality</h1>
          </div>

          <div
            className="qs-scope-tabs"
            role="group"
            aria-label="Analysis scope"
          >
            <button
              type="button"
              className={`qs-scope-tab ${effectiveScope === "changes" ? "is-active" : ""}`}
              aria-pressed={effectiveScope === "changes"}
              disabled={running}
              title={
                capabilities?.isGitRepo === false
                  ? "Requires Git; runs project files if selected"
                  : "Focus findings on uncommitted Git changes and baseline regressions"
              }
              onClick={() => setExplicitScope("changes")}
            >
              <span className="qs-scope-code">01</span>
              <span>Changes</span>
            </button>
            <button
              type="button"
              className={`qs-scope-tab ${effectiveScope === "project" ? "is-active" : ""}`}
              aria-pressed={effectiveScope === "project"}
              disabled={running}
              title="Analyze full project and update comparable baseline"
              onClick={() => setExplicitScope("project")}
            >
              <span className="qs-scope-code">02</span>
              <span>Project</span>
            </button>
          </div>

          <div className="qs-command-actions">
            <button
              type="button"
              className={`button button-quiet qs-compact-btn qs-checks-toggle ${checksOpen ? "is-open" : ""}`}
              aria-expanded={checksOpen}
              onClick={() => setChecksOpen((open) => !open)}
            >
              <span
                className={`qs-led ${
                  !capabilities && !error
                    ? "is-checking"
                    : coverage.tier === "ready"
                      ? "is-ready"
                      : ready.length > 0
                        ? "is-warn"
                        : "is-missing"
                }`}
                aria-hidden="true"
              />
              <span>
                Checks {coverage.readyCount}/{coverage.totalCount}
              </span>
            </button>
            {installableProviders.length > 0 && (
              <button
                type="button"
                className="button button-quiet qs-compact-btn"
                disabled={running}
                onClick={() => setSetupOpen(true)}
              >
                Setup ↗
              </button>
            )}
            <button
              type="button"
              className="button button-quiet qs-compact-btn"
              disabled={running}
              onClick={() => void importSarif()}
            >
              Import SARIF
            </button>
            <button
              type="button"
              className="button button-primary anime-cta-chamfer qs-analyze-cta"
              disabled={running || Boolean(analyzeDisabledReason)}
              title={analyzeDisabledReason ?? "Run configured local analyzers"}
              onClick={startAnalysisFlow}
            >
              {ctaLabel}
            </button>
            {running && (
              <button
                type="button"
                className="button button-quiet qs-compact-btn"
                onClick={() => void service.cancelQualityScan(project.id)}
              >
                Abort
              </button>
            )}
          </div>
        </div>

        {(running || (!capabilities && !error) || analyzeDisabledReason) && (
          <div
            className={`qs-command-footer ${
              running || (!capabilities && !error)
                ? "is-checking"
                : "is-blocked"
            }`}
            role="status"
          >
            <span className="qs-command-footer-copy">
              <span className="qs-led is-checking" aria-hidden="true" />
              {running
                ? progressText
                : !capabilities && !error
                  ? "DISCOVERING LANGUAGES, SUBPROJECT ROOTS & ANALYZER BINARIES…"
                  : `ANALYZE LOCKED // ${analyzeDisabledReason}`}
            </span>
            {!running && analyzeDisabledReason && (
              <div className="qs-footer-cta">
                {!trusted ? (
                  <button
                    type="button"
                    className="qs-mini-btn is-amber"
                    onClick={() => setTrustOpen(true)}
                  >
                    Review trust ↗
                  </button>
                ) : installableProviders.length > 0 ? (
                  <button
                    type="button"
                    className="qs-mini-btn is-cyan"
                    onClick={() => setSetupOpen(true)}
                  >
                    Set up checks ↗
                  </button>
                ) : (
                  <button
                    type="button"
                    className="qs-mini-btn"
                    onClick={() => setChecksOpen(true)}
                  >
                    View Checks
                  </button>
                )}
              </div>
            )}
            {(running || (!capabilities && !error)) && (
              <span className="qs-command-sweep" aria-hidden="true" />
            )}
          </div>
        )}
      </header>

      {checksOpen && capabilities && (
        <QualityChecksDrawer
          languages={capabilities.languages}
          roots={capabilities.roots}
          providers={capabilities.providers}
          uncoveredLanguages={coverage.uncoveredLanguages}
          running={running}
          onOpenSetup={() => setSetupOpen(true)}
          onImportSarif={() => void importSarif()}
          onRemoveManaged={
            service.removeQualityTools ? removeManagedTool : undefined
          }
        />
      )}

      {/* Single-slot prioritized tactical gate banner */}
      {error ? (
        <div className="qs-gate-card is-error" role="alert">
          <span className="qs-gate-mark" aria-hidden="true">
            !
          </span>
          <div className="qs-gate-body">
            <strong>Analysis telemetry fault</strong>
            <p>{error}</p>
          </div>
        </div>
      ) : !trusted && ready.length > 0 ? (
        <div className="qs-gate-card is-warn">
          <span className="qs-gate-mark" aria-hidden="true">
            !
          </span>
          <div className="qs-gate-body">
            <strong>Project trust required before local execution</strong>
            <p>
              Analyzers execute project configuration and plugins.{" "}
              {coverage.headline}.
            </p>
          </div>
          <button
            type="button"
            className="button button-primary anime-cta-chamfer qs-compact-btn"
            onClick={() => setTrustOpen(true)}
          >
            Review trust ↗
          </button>
        </div>
      ) : stale && report ? (
        <div className="qs-gate-card is-warn">
          <span className="qs-gate-mark" aria-hidden="true">
            ↻
          </span>
          <div className="qs-gate-body">
            <strong>Results are out of date</strong>
            <p>Saved files changed after this report was captured.</p>
          </div>
          <button
            type="button"
            className="button button-primary anime-cta-chamfer qs-compact-btn"
            disabled={running || Boolean(analyzeDisabledReason)}
            onClick={startAnalysisFlow}
          >
            Analyze changes ↗
          </button>
        </div>
      ) : capabilities &&
        (coverage.tier === "uncovered" || coverage.tier === "partial_role") ? (
        <div
          className={`qs-gate-card ${coverage.tier === "partial_role" ? "is-setup" : "is-warn"}`}
        >
          <span className="qs-gate-mark" aria-hidden="true">
            {coverage.tier === "partial_role" ? "◐" : "!"}
          </span>
          <div className="qs-gate-body">
            <strong>{coverage.headline}</strong>
            <p>{coverage.detail}</p>
          </div>
          <div className="qs-actions-row">
            {installableProviders.length > 0 && (
              <button
                type="button"
                className="button button-primary anime-cta-chamfer qs-compact-btn"
                disabled={running}
                onClick={() => setSetupOpen(true)}
              >
                Set up quality checks ↗
              </button>
            )}
            <button
              type="button"
              className="button button-quiet qs-compact-btn"
              onClick={() => setChecksOpen((o) => !o)}
            >
              {checksOpen ? "Hide Checks" : "Open Checks"}
            </button>
          </div>
        </div>
      ) : null}

      {qualityBatch && qualityBatch.projectId === project.id && (
        <div
          className={`qs-remediation-banner is-${remediationVerification?.state ?? "running"}`}
          role="status"
        >
          <div className="qs-remediation-copy">
            <span className="qs-kicker">
              {qualityBatch.status === "running"
                ? "ROOK FIXING"
                : remediationVerification?.state === "verified"
                  ? "VERIFIED REMEDIATION"
                  : "REMEDIATION PENDING VERIFICATION"}
            </span>
            <strong>
              {qualityBatch.status === "running"
                ? `Rook fixing ${qualityBatch.findingFingerprints.length} quality issue(s)…`
                : (remediationVerification?.summary ??
                  "Changes ready; verification pending.")}
            </strong>
          </div>
          <div className="qs-actions-row">
            <button
              type="button"
              className="button button-quiet qs-compact-btn"
              onClick={onFocusRook}
            >
              Open Rook ↗
            </button>
            {qualityBatch.status === "settled" &&
              qualityBatch.target === "worktree" &&
              rookWorktreeActive && (
                <button
                  type="button"
                  className="button button-primary anime-cta-chamfer qs-compact-btn"
                  disabled={applyWorktreePending || running}
                  onClick={() => {
                    setApplyWorktreePending(true);
                    void onApplyRookWorktree()
                      .then(() => startAnalysisFlow())
                      .catch((failure) => setError(String(failure)))
                      .finally(() => setApplyWorktreePending(false));
                  }}
                >
                  {applyWorktreePending
                    ? "Applying…"
                    : "Apply Worktree & Re-analyze ↗"}
                </button>
              )}
            {qualityBatch.status === "settled" &&
              (!rookWorktreeActive || qualityBatch.target === "direct") && (
                <button
                  type="button"
                  className="button button-primary anime-cta-chamfer qs-compact-btn"
                  disabled={running}
                  onClick={startAnalysisFlow}
                >
                  Verify with Re-analyze ↗
                </button>
              )}
            {qualityBatch.status !== "running" && (
              <button
                type="button"
                className="qs-dismiss-btn"
                aria-label="Dismiss"
                onClick={onDismissRemediationBanner}
              >
                ×
              </button>
            )}
          </div>
        </div>
      )}

      <nav className="qs-subtabs" aria-label="Code Quality views">
        <button
          type="button"
          className={`qs-subtab ${subView === "issues" ? "is-active" : ""}`}
          onClick={() => setSubView("issues")}
        >
          <span className="qs-scope-code">01</span> Issues{" "}
          {report ? `(${kpis.openTotal})` : ""}
        </button>
        <button
          type="button"
          className={`qs-subtab ${subView === "overview" ? "is-active" : ""}`}
          onClick={() => setSubView("overview")}
        >
          <span className="qs-scope-code">02</span> Gate &amp; Coverage
        </button>
        <button
          type="button"
          className={`qs-subtab ${subView === "history" ? "is-active" : ""}`}
          onClick={() => setSubView("history")}
        >
          <span className="qs-scope-code">03</span> History ({history.length})
        </button>
      </nav>

      {/* Modals sharing anime-modal-frame chrome */}
      <dialog
        ref={trustDialog}
        onClose={() => setTrustOpen(false)}
        className="anime-modal security-remediate-modal"
        aria-label="Trust quality checks"
      >
        <div className="anime-modal-frame is-warning">
          <ModalReticles />
          <header className="anime-modal-head">
            <div className="anime-modal-head-left">
              <span
                className="anime-modal-beacon is-warning"
                aria-hidden="true"
              />
              <span className="anime-modal-code is-warning">
                PERMISSION // PROJECT EXECUTION
              </span>
              <h2 className="anime-modal-title">Trust this project?</h2>
            </div>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Close"
              onClick={() => setTrustOpen(false)}
            >
              ×
            </button>
          </header>
          <div className="security-remediate-body">
            <p className="quality-modal-copy">
              Project analyzers can execute repository configs, plugins, and
              build hooks. Only trust projects you inspect and control. Scanning
              runs locally and never transmits source code unless you explicitly
              ask Rook.
            </p>
          </div>
          <footer className="security-remediate-foot">
            <button
              type="button"
              className="button button-quiet"
              onClick={() => setTrustOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              onClick={() => {
                void onTrust()
                  .then(() => setTrustOpen(false))
                  .catch((failure) => setError(String(failure)));
              }}
            >
              Trust project
            </button>
          </footer>
        </div>
      </dialog>

      <dialog
        ref={buildDialog}
        onClose={() => setBuildConsentOpen(false)}
        className="anime-modal security-remediate-modal"
        aria-label="Build-backed analyzer consent"
      >
        <div className="anime-modal-frame is-warning">
          <ModalReticles />
          <header className="anime-modal-head">
            <div className="anime-modal-head-left">
              <span
                className="anime-modal-beacon is-warning"
                aria-hidden="true"
              />
              <span className="anime-modal-code is-warning">
                EXECUTION // BUILD-BACKED CHECKS
              </span>
              <h2 className="anime-modal-title">
                Approve build-backed analyzers?
              </h2>
            </div>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Close"
              onClick={() => setBuildConsentOpen(false)}
            >
              ×
            </button>
          </header>
          <div className="security-remediate-body">
            <p className="quality-modal-copy">
              Detected analyzers (
              {ready
                .filter((p) => p.requiresBuild)
                .map((p) => p.id)
                .join(", ")}
              ) execute compiler/build steps to gather type-aware diagnostics.
            </p>
          </div>
          <footer className="security-remediate-foot">
            <button
              type="button"
              className="button button-quiet"
              onClick={() => setBuildConsentOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button button-quiet"
              onClick={() => continueAfterBuildChoice(false)}
            >
              Skip build checks
            </button>
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              onClick={() => continueAfterBuildChoice(true)}
            >
              Approve &amp; analyze ↗
            </button>
          </footer>
        </div>
      </dialog>

      <dialog
        ref={unsavedDialog}
        onClose={() => setUnsavedOpen(false)}
        onCancel={(event) => {
          if (savePending) event.preventDefault();
        }}
        className="anime-modal security-remediate-modal"
        aria-label="Choose saved analysis inputs"
      >
        <div className="anime-modal-frame is-warning">
          <ModalReticles />
          <header className="anime-modal-head">
            <div className="anime-modal-head-left">
              <span
                className="anime-modal-beacon is-warning"
                aria-hidden="true"
              />
              <span className="anime-modal-code is-warning">
                INPUTS // UNSAVED BUFFERS
              </span>
              <h2 className="anime-modal-title">
                {unsavedCount} unsaved {unsavedCount === 1 ? "file" : "files"}
              </h2>
            </div>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Close"
              disabled={savePending}
              onClick={() => setUnsavedOpen(false)}
            >
              ×
            </button>
          </header>
          <div className="security-remediate-body">
            <p className="quality-modal-copy">
              Local analyzers read saved files on disk. Unsaved editor changes
              will not appear in the report unless saved first.
            </p>
            {saveError && (
              <p className="security-remediate-notice is-warn" role="alert">
                {saveError}
              </p>
            )}
          </div>
          <footer className="security-remediate-foot">
            <button
              type="button"
              className="button button-quiet"
              disabled={savePending}
              onClick={() => setUnsavedOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button button-quiet"
              disabled={savePending}
              onClick={() => {
                setUnsavedOpen(false);
                void runScan(pendingAllowBuild);
              }}
            >
              Analyze saved files
            </button>
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              disabled={savePending}
              onClick={() => void saveAndAnalyze()}
            >
              {savePending ? "Saving…" : "Save and analyze ↗"}
            </button>
          </footer>
        </div>
      </dialog>

      {report && (
        <QualityRemediationModal
          open={remediateOpen}
          preset={remediatePreset}
          singleFinding={issue}
          run={report}
          selectedFingerprints={selectedFingerprints}
          decisions={decisions}
          canUseWorktree={project.isGitRepository}
          unsavedCount={unsavedCount}
          rookWorktreeActive={rookWorktreeActive}
          rookBusy={rookBusy}
          rookModelConfigured={rookModelConfigured}
          rookModelName={rookModelName}
          onClose={() => setRemediateOpen(false)}
          onOpenRookModelPicker={onOpenRookModelPicker}
          onLaunch={onLaunchRemediation}
        />
      )}

      {capabilities && (
        <QualitySetupModal
          open={setupOpen}
          providers={capabilities.providers}
          trusted={trusted}
          onClose={() => setSetupOpen(false)}
          onInstall={installTools}
          onListenProgress={
            service.listenQualityInstallProgress
              ? (listener) => service.listenQualityInstallProgress!(listener)
              : undefined
          }
        />
      )}

      {subView === "overview" && (
        <div className="qs-overview-grid">
          <section className="qs-blueprint-panel">
            <span className="qs-kicker">
              ADVISORY QUALITY GATE // {gate.state.toUpperCase()}
            </span>
            <h2>{gate.headline}</h2>
            <ul className="qs-spec-list">
              {gate.criteria.map((c, idx) => (
                <li key={idx}>{c}</li>
              ))}
            </ul>
          </section>
          <section className="qs-blueprint-panel">
            <span className="qs-kicker">WORKSPACE TELEMETRY &amp; SCOPE</span>
            <dl className="qs-detail-grid">
              <div className="is-wide">
                <dt>DETECTED LANGUAGES</dt>
                <dd>
                  {capabilities?.languages.join(" · ") || "None detected"}
                </dd>
              </div>
              <div className="is-wide">
                <dt>SUBPROJECT ROOTS</dt>
                <dd>{capabilities?.roots?.join(" · ") || "."}</dd>
              </div>
              <div>
                <dt>GIT WORKSPACE</dt>
                <dd>
                  {capabilities?.isGitRepo
                    ? `${capabilities.changedFiles?.length ?? 0} uncommitted path(s)`
                    : "Non-Git workspace"}
                </dd>
              </div>
              <div>
                <dt>ACTIVE DEFAULT SCOPE</dt>
                <dd>
                  {!hasBaseline
                    ? "Project (until first baseline completes)"
                    : hasMeaningfulChanges
                      ? "Changes (baseline + Git edits active)"
                      : "Project"}
                </dd>
              </div>
            </dl>
          </section>
        </div>
      )}

      {subView === "history" && (
        <section className="qs-blueprint-panel" aria-label="Analysis history">
          <div className="qs-history-head">
            <span className="qs-kicker">
              RUN LEDGER // {history.length} OF 25 MAX
            </span>
            {history.length > 5 && (
              <button
                type="button"
                className="button button-quiet qs-compact-btn"
                disabled={running}
                onClick={() => void pruneHistory()}
              >
                Prune to latest 5
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <p className="qs-muted-copy">
              No analysis runs saved for this project yet.
            </p>
          ) : (
            <ul className="qs-history-list">
              {history.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`qs-history-row ${item.id === report?.id ? "is-active" : ""}`}
                    onClick={() => {
                      setActiveId(item.id);
                      setSelectedIndex(null);
                      setSubView("issues");
                    }}
                  >
                    <span className="qs-tag">
                      {(item.scope ?? "project").toUpperCase()}
                    </span>
                    <span
                      className={`qs-prio-badge ${
                        item.status === "completed" ? "is-pass" : "is-warning"
                      }`}
                    >
                      {item.status.toUpperCase()}
                    </span>
                    <strong>{item.findings.length} issue(s)</strong>
                    <span className="qs-history-meta">
                      {new Date(item.completedAt).toLocaleString()}
                      {item.comparedTo
                        ? ` · +${item.introducedCount ?? 0} new / -${item.resolvedCount ?? 0} resolved`
                        : ""}
                      {item.durationMs
                        ? ` · ${(item.durationMs / 1000).toFixed(1)}s`
                        : ""}
                    </span>
                    <span className="qs-history-open">Inspect →</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {subView === "issues" &&
        (report ? (
          <div className="qs-results-shell">
            <div className="qs-telemetry-bar">
              <div className="qs-telemetry-left">
                <span className="qs-chip is-cyan">
                  {report.scope === "changes"
                    ? "CHANGES SCOPE"
                    : "PROJECT SCOPE"}
                </span>
                <span className="qs-chip">
                  {new Date(report.completedAt).toLocaleString()}
                </span>
                {report.durationMs !== undefined && report.durationMs > 0 && (
                  <span className="qs-chip">
                    {(report.durationMs / 1000).toFixed(1)}s
                  </span>
                )}
                <span className="qs-chip">
                  {report.completedProviders?.length
                    ? `RAN: ${report.completedProviders.join(", ")}`
                    : report.status.toUpperCase()}
                </span>
                {report.comparedTo && (
                  <span className="qs-chip is-green">
                    BASELINE DIFF · {kpis.resolvedCount} RESOLVED
                  </span>
                )}
                {report.warnings.length > 0 && (
                  <button
                    type="button"
                    className={`qs-chip qs-warning-chip ${warningsExpanded ? "is-active" : ""}`}
                    aria-expanded={warningsExpanded}
                    onClick={() => setWarningsExpanded((v) => !v)}
                  >
                    ! {report.warnings.length} note
                    {report.warnings.length === 1 ? "" : "s"}
                  </button>
                )}
              </div>
              {history.length > 1 && (
                <select
                  aria-label="Select run"
                  className="qs-select qs-run-select"
                  value={report.id}
                  onChange={(e) => {
                    setActiveId(e.target.value);
                    setSelectedIndex(null);
                  }}
                >
                  {history.map((item) => (
                    <option key={item.id} value={item.id}>
                      {new Date(item.completedAt).toLocaleString()} ·{" "}
                      {item.scope ?? "project"} ({item.findings.length})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {warningsExpanded && report.warnings.length > 0 && (
              <ul className="qs-warnings-drawer">
                {report.warnings.map((warning, idx) => (
                  <li key={idx}>{warning}</li>
                ))}
              </ul>
            )}

            <div
              className="qs-kpi-strip"
              role="group"
              aria-label="Quick filters"
            >
              <button
                type="button"
                className={`qs-kpi-pill ${
                  filters.priority === "all" &&
                  filters.change === "all" &&
                  filters.decision === "open"
                    ? "is-active"
                    : ""
                }`}
                onClick={() =>
                  setFilters((f) => ({
                    ...f,
                    priority: "all",
                    change: "all",
                    decision: "open",
                  }))
                }
              >
                <span>Open</span>
                <strong>{kpis.openTotal}</strong>
              </button>
              {report.comparedTo && (
                <button
                  type="button"
                  className={`qs-kpi-pill is-new ${filters.change === "new" ? "is-active" : ""}`}
                  onClick={() =>
                    setFilters((f) => ({
                      ...f,
                      change: f.change === "new" ? "all" : "new",
                      decision: "open",
                    }))
                  }
                >
                  <span>New</span>
                  <strong>{kpis.introducedCount}</strong>
                </button>
              )}
              <button
                type="button"
                className={`qs-kpi-pill is-error ${filters.priority === "error" ? "is-active" : ""}`}
                onClick={() =>
                  setFilters((f) => ({
                    ...f,
                    priority: f.priority === "error" ? "all" : "error",
                    decision: "open",
                  }))
                }
              >
                <span>Errors</span>
                <strong>{kpis.errorCount}</strong>
              </button>
              <button
                type="button"
                className={`qs-kpi-pill is-warn ${filters.priority === "warning" ? "is-active" : ""}`}
                onClick={() =>
                  setFilters((f) => ({
                    ...f,
                    priority: f.priority === "warning" ? "all" : "warning",
                    decision: "open",
                  }))
                }
              >
                <span>Warnings</span>
                <strong>{kpis.warningCount}</strong>
              </button>
              <button
                type="button"
                className={`qs-kpi-pill ${filters.decision === "ignored" ? "is-active" : ""}`}
                onClick={() =>
                  setFilters((f) => ({
                    ...f,
                    decision: f.decision === "ignored" ? "open" : "ignored",
                  }))
                }
              >
                <span>Ignored</span>
                <strong>{kpis.ignoredCount}</strong>
              </button>
            </div>

            <div className="qs-filter-toolbar">
              <input
                aria-label="Find issues"
                className="qs-input qs-search"
                value={filters.query}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, query: e.target.value }))
                }
                placeholder="Search rule ID, file, message…"
              />
              <select
                aria-label="Filter by language"
                className="qs-select"
                value={filters.language}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, language: e.target.value }))
                }
              >
                <option value="all">All languages</option>
                {availableLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by category"
                className="qs-select"
                value={filters.category}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, category: e.target.value }))
                }
              >
                <option value="all">All categories</option>
                <option value="correctness">Correctness</option>
                <option value="type">Type</option>
                <option value="duplication">Duplication</option>
                <option value="maintainability">Maintainability</option>
                <option value="style">Style</option>
              </select>
              <select
                aria-label="Filter by decision"
                className="qs-select"
                value={filters.decision}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    decision: e.target.value as "open" | "ignored" | "all",
                  }))
                }
              >
                <option value="open">Open issues</option>
                <option value="ignored">Ignored only</option>
                <option value="all">All statuses</option>
              </select>
              {filtersDirty && (
                <button
                  type="button"
                  className="button button-quiet qs-compact-btn"
                  onClick={() => setFilters(DEFAULT_QUALITY_FILTERS)}
                >
                  Clear filters
                </button>
              )}
            </div>

            {editorMappedFindings.length > 0 && (
              <div className="qs-editor-diags">
                <button
                  type="button"
                  className="qs-editor-diags-toggle"
                  aria-expanded={editorDiagsExpanded}
                  onClick={() => setEditorDiagsExpanded((v) => !v)}
                >
                  <span className="qs-led is-warn" aria-hidden="true" />
                  Live editor diagnostics ({editorMappedFindings.length}) ·{" "}
                  {activeFilePath} (active buffer only — does not certify repo)
                </button>
                {editorDiagsExpanded && (
                  <div className="qs-editor-diag-list">
                    {editorMappedFindings.slice(0, 20).map((diag, idx) => (
                      <div key={idx} className="qs-editor-diag-row">
                        <span>
                          [{diag.priority.toUpperCase()}] L{diag.line}:{" "}
                          {diag.message}
                        </span>
                        <button
                          type="button"
                          className="qs-path-link"
                          onClick={() => onOpenFile(diag.path, diag.line)}
                        >
                          Open ↗
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div
              className={`qs-workbench ${mobileDetailOpen ? "is-detail-open" : ""}`}
            >
              <div className="qs-queue-pane" aria-label="Issues">
                <div className="qs-queue-head">
                  <div className="qs-queue-head-row">
                    <span>ISSUE QUEUE ({filteredFindings.length})</span>
                    {filteredFindings.length > 0 && (
                      <button
                        type="button"
                        className="qs-mini-btn"
                        onClick={toggleSelectVisible}
                      >
                        Toggle visible
                      </button>
                    )}
                  </div>
                  {selectedFingerprints.length > 0 && (
                    <div
                      className="qs-queue-batch"
                      role="region"
                      aria-label="Selected issues"
                    >
                      <span>
                        {selectedFingerprints.length} SELECTED ·{" "}
                        {selectedFileCount} FILE(S)
                        {selectedFingerprints.length > MAX_QUALITY_FIX_BATCH
                          ? ` (TOP ${MAX_QUALITY_FIX_BATCH})`
                          : ""}
                      </span>
                      <div className="qs-actions-row">
                        <button
                          type="button"
                          className="qs-mini-btn"
                          onClick={() => setSelectedFingerprints([])}
                        >
                          Clear
                        </button>
                        <button
                          type="button"
                          className="qs-mini-btn is-cyan"
                          disabled={!trusted || rookBusy}
                          onClick={() => {
                            setRemediatePreset("selected");
                            setRemediateOpen(true);
                          }}
                        >
                          Fix selected with Rook ↗
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="qs-queue-list">
                  {filteredFindings
                    .slice(0, 250)
                    .map(({ finding, index, decision }) => {
                      const fp = findingId(finding);
                      const checked = selectedFingerprints.includes(fp);
                      const isActive = issue === finding;
                      const cat = normalizeQualityCategory(finding);
                      return (
                        <div
                          key={`${fp}-${index}`}
                          className={`qs-issue-row is-prio-${finding.priority === "error" ? "error" : "warning"} ${isActive ? "is-active" : ""}`}
                        >
                          <label className="qs-issue-check">
                            <input
                              type="checkbox"
                              aria-label={`Select ${finding.rule} at ${finding.path}:${finding.line}`}
                              checked={checked}
                              onChange={() => toggleSelection(finding)}
                            />
                          </label>
                          <button
                            type="button"
                            className={`qs-issue-btn ${isActive ? "is-active" : ""}`}
                            onClick={() => {
                              setSelectedIndex(index);
                              setMobileDetailOpen(true);
                            }}
                          >
                            <span className="qs-issue-badges">
                              <span
                                className={`qs-prio-badge is-${finding.priority === "error" ? "error" : "warning"}`}
                              >
                                {finding.priority === "error" ? "ERR" : "WARN"}
                              </span>
                              <span className="qs-tag">
                                {cat.toUpperCase()}
                              </span>
                              {finding.change === "introduced" && (
                                <span className="qs-tag is-new">NEW</span>
                              )}
                              {decision?.status === "ignored" && (
                                <span className="qs-tag is-ignored">
                                  IGNORED
                                </span>
                              )}
                            </span>
                            <span className="qs-issue-title">
                              {finding.message}
                            </span>
                            <span className="qs-issue-meta">
                              {finding.path}:{finding.line} · {finding.provider}{" "}
                              · {finding.rule}
                            </span>
                          </button>
                        </div>
                      );
                    })}

                  {filteredFindings.length > 250 && (
                    <p className="qs-queue-empty">
                      Showing first 250 of {filteredFindings.length} matching
                      issues. Refine filters to narrow the queue.
                    </p>
                  )}

                  {!filteredFindings.length && (
                    <div className="qs-queue-empty">
                      <strong>
                        {report.findings.length
                          ? "No issues match active filters"
                          : report.status === "completed"
                            ? "Completed checks found 0 open issues"
                            : "0 issues reported by completed checks"}
                      </strong>
                      <p>
                        {report.findings.length
                          ? "Reset filters to inspect the remaining findings."
                          : report.status === "completed"
                            ? "Analysis verified the configured rules only; it cannot prove zero defects."
                            : "Coverage is partial — inspect Checks or warnings before treating the repo as clean."}
                      </p>
                      {filtersDirty && (
                        <button
                          type="button"
                          className="button button-quiet qs-compact-btn"
                          onClick={() => setFilters(DEFAULT_QUALITY_FILTERS)}
                        >
                          Clear filters
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <QualityInspector
                issue={issue}
                decision={issueDecision}
                excerpt={excerpt}
                trusted={trusted}
                rookBusy={rookBusy}
                rookModelConfigured={rookModelConfigured}
                ignoreOpen={ignoreOpen}
                ignoreReason={ignoreReason}
                decisionPending={decisionPending}
                onMobileBack={() => setMobileDetailOpen(false)}
                onOpenFile={onOpenFile}
                onAskRook={onAskRook}
                onStartFixSingle={() => {
                  setRemediatePreset("single");
                  setRemediateOpen(true);
                }}
                onOpenRookModelPicker={onOpenRookModelPicker}
                onToggleIgnore={() => setIgnoreOpen((v) => !v)}
                onIgnoreReasonChange={setIgnoreReason}
                onSaveDecision={(f, s, r) => void updateDecision(f, s, r)}
              />
            </div>
          </div>
        ) : (
          <div className="qs-briefing-panel">
            <div className="qs-briefing-head">
              <span className="qs-reticle-mark" aria-hidden="true">
                ⌖
              </span>
              <div>
                <span className="eyebrow">01 / BLUEPRINT BRIEFING</span>
                <h2>Ready to inspect {project.name}</h2>
                <p>
                  Start from saved files on disk. Initial findings establish
                  your baseline instead of treating existing code as
                  regressions.
                </p>
              </div>
              {ready.length > 0 && trusted && (
                <button
                  type="button"
                  className="button button-primary anime-cta-chamfer"
                  disabled={running}
                  onClick={startAnalysisFlow}
                >
                  {effectiveScope === "changes"
                    ? "Analyze changes ↗"
                    : "Analyze project ↗"}
                </button>
              )}
            </div>
            <div className="qs-briefing-pillars">
              <div className="qs-pillar">
                <span>01 BOUNDED DISCOVERY</span>
                <p>
                  Discovers subproject manifests across{" "}
                  {capabilities?.roots?.length ?? 1} root(s) while skipping
                  build caches and vendor trees.
                </p>
              </div>
              <div className="qs-pillar">
                <span>02 LOCAL SUBSYSTEMS</span>
                <p>{coverage.detail}</p>
              </div>
              <div className="qs-pillar is-cyan">
                <span>03 ROOK VERIFICATION</span>
                <p>
                  Send up to 15 related issues to Rook, then verify resolved
                  fixes by re-running local analyzers.
                </p>
              </div>
            </div>
          </div>
        ))}
    </section>
  );
}
