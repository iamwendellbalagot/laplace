import { useEffect, useMemo, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  ProjectSummary,
  SecurityCapabilities,
  SecurityScanRecord,
  SecurityScanScope,
} from "../../services/contracts";
import {
  applySecurityReviewState,
  classifySecurityComparison,
  formatSecurityReportJson,
  formatSecurityReportMarkdown,
} from "./scanner-output";
import {
  summarizeSecurityFindings,
  type ReviewVerification,
  type SecurityCategory,
  type SecurityFinding,
  type SecuritySeverity,
} from "./security-domain";
import {
  buildApprovedReviewContext,
  runIsolatedDeepReview,
  type ApprovedSnippet,
  type DeepReviewAssessment,
} from "./security-review";

const SCOPE_OPTIONS: Array<{
  id: SecurityScanScope;
  title: string;
  description: string;
}> = [
  {
    id: "full",
    title: "Full project",
    description:
      "Scan saved source, dependencies, secrets, and supported configuration.",
  },
  {
    id: "changes",
    title: "Changes only",
    description:
      "Compare your saved working tree with HEAD, including untracked files.",
  },
  {
    id: "pull_request",
    title: "Pull request",
    description:
      "Compare a pinned PR head with its merge-base against the target.",
  },
  {
    id: "latest_commit",
    title: "Latest commit",
    description:
      "Review HEAD against its first parent; excludes uncommitted edits.",
  },
];

interface SecurityScreenProps {
  service: AppService;
  project: ProjectSummary | null;
  workspaceTrusted: boolean;
  onTrustWorkspace?: () => Promise<void>;
  browserPreview: boolean;
}

export function SecurityScreen({
  service,
  project,
  workspaceTrusted,
  onTrustWorkspace,
  browserPreview,
}: SecurityScreenProps) {
  const [scope, setScope] = useState<SecurityScanScope>("full");
  const [prTargetRef, setPrTargetRef] = useState("");
  const [prHeadRef, setPrHeadRef] = useState("HEAD");
  const [capabilities, setCapabilities] = useState<SecurityCapabilities | null>(
    null,
  );
  const [capabilityError, setCapabilityError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [setupAction, setSetupAction] = useState<
    "scanners" | "database" | "trust" | null
  >(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [capabilityRevision, setCapabilityRevision] = useState(0);

  const [scans, setScans] = useState<SecurityScanRecord[]>([]);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const [originFilter, setOriginFilter] = useState<
    "all" | "scanner" | "rook_review"
  >("all");
  const [classificationFilter, setClassificationFilter] = useState<
    "all" | "introduced" | "existing" | "resolved"
  >("all");
  const [severityFilter, setSeverityFilter] = useState<
    "all" | SecuritySeverity
  >("all");
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | SecurityCategory
  >("all");

  const [selectedForReview, setSelectedForReview] = useState<string[]>([]);
  const [approvedSnippets, setApprovedSnippets] = useState<ApprovedSnippet[]>(
    [],
  );
  const [showContextPreview, setShowContextPreview] = useState(false);
  const [reviewRunning, setReviewRunning] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSummary, setReviewSummary] = useState<string | null>(null);
  const [reviewAssessments, setReviewAssessments] = useState<
    Record<string, DeepReviewAssessment>
  >({});

  useEffect(() => {
    let current = true;
    if (!project || browserPreview) {
      setCapabilities(null);
      setCapabilityError(null);
      setScans([]);
      setActiveScanId(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setCapabilityError(null);
    void service
      .getSecurityCapabilities(project.id)
      .then((result) => {
        if (!current) return;
        setCapabilities(result);
        setPrTargetRef((existing) =>
          existing.trim() ? existing : (result.defaultTargetBranch ?? ""),
        );
      })
      .catch((error: unknown) => {
        if (!current) return;
        setCapabilities(null);
        setCapabilityError(
          error instanceof Error
            ? error.message
            : "Security runtime status is unavailable.",
        );
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [browserPreview, capabilityRevision, project, service, workspaceTrusted]);

  useEffect(() => {
    let current = true;
    if (!project || browserPreview || !workspaceTrusted) {
      setScans([]);
      setActiveScanId(null);
      return;
    }
    void service
      .listSecurityScans(project.id)
      .then((history) => {
        if (!current) return;
        setScans(history);
        setActiveScanId((prev) =>
          prev && history.some((item) => item.scanId === prev)
            ? prev
            : (history[0]?.scanId ?? null),
        );
      })
      .catch(() => {
        if (current) setScans([]);
      });
    return () => {
      current = false;
    };
  }, [browserPreview, project, service, workspaceTrusted]);

  const activeScan = useMemo(
    () =>
      scans.find((item) => item.scanId === activeScanId) ?? scans[0] ?? null,
    [activeScanId, scans],
  );

  const { findings, normalizationWarnings, summary } = useMemo(() => {
    if (!activeScan || !project || activeScan.lifecycle !== "completed") {
      return {
        findings: [] as SecurityFinding[],
        normalizationWarnings: [] as string[],
        summary: summarizeSecurityFindings([]),
      };
    }
    const compared = classifySecurityComparison({
      scope: activeScan.scope,
      projectRoot: project.path,
      targetOpengrep: activeScan.opengrep,
      targetTrivy: activeScan.trivy,
      baselineOpengrep: activeScan.baselineOpengrep,
      baselineTrivy: activeScan.baselineTrivy,
    });
    const merged = applySecurityReviewState(
      compared.findings,
      activeScan.reviewFindings,
      activeScan.verificationOverrides,
    );
    return {
      findings: merged,
      normalizationWarnings: compared.warnings,
      summary: summarizeSecurityFindings(merged),
    };
  }, [activeScan, project]);

  useEffect(() => {
    const defaultIds = findings
      .filter(
        (item) =>
          item.origin === "scanner" && item.classification !== "resolved",
      )
      .slice(0, 10)
      .map((item) => item.id);
    setSelectedForReview(defaultIds);
    setApprovedSnippets([]);
    setReviewError(null);
    setReviewSummary(null);
    setReviewAssessments({});
  }, [activeScan?.scanId]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredFindings = useMemo(
    () =>
      findings.filter((item) => {
        if (originFilter !== "all" && item.origin !== originFilter)
          return false;
        if (
          classificationFilter !== "all" &&
          item.classification !== classificationFilter
        )
          return false;
        if (severityFilter !== "all" && item.severity !== severityFilter)
          return false;
        if (categoryFilter !== "all" && item.category !== categoryFilter)
          return false;
        return true;
      }),
    [
      categoryFilter,
      classificationFilter,
      findings,
      originFilter,
      severityFilter,
    ],
  );

  const scannerReady = Boolean(
    capabilities?.platformSupported &&
      capabilities.opengrep.status === "available" &&
      capabilities.trivy.status === "available" &&
      capabilities.rulesAvailable &&
      capabilities.databaseAvailable,
  );
  const scannersMissing = Boolean(
    capabilities &&
      (capabilities.opengrep.status !== "available" ||
        capabilities.trivy.status !== "available"),
  );
  const scopeNeedsGit = scope !== "full";
  const prNeedsTarget = scope === "pull_request" && !prTargetRef.trim();

  const gateBlockReason = browserPreview
    ? "Security scans require the native desktop runtime."
    : !project
      ? "Open a project to prepare a security scan."
      : !workspaceTrusted || capabilities?.trustRequired === true
        ? "Trust this project before launching local scanners."
        : capabilities && !capabilities.platformSupported
          ? "Verified scanner setup is currently available only on Apple Silicon macOS."
          : scannersMissing
            ? "Pinned scanner runtimes are not available. No scan will be started."
            : capabilities && !capabilities.rulesAvailable
              ? "The reviewed original security rule pack is not installed. No scan will be started."
              : capabilities && !capabilities.databaseAvailable
                ? "The local vulnerability database is missing. No download will start without your approval."
                : scopeNeedsGit && !project.isGitRepository
                  ? "This scan scope requires a Git repository."
                  : prNeedsTarget
                    ? "Select a target branch before running a Pull Request scan."
                    : null;

  const canRunScan =
    !loading && !scanning && setupAction === null && !gateBlockReason;

  const rookReady = Boolean(
    capabilities?.rookAvailable && capabilities?.rookIsolationEnforced,
  );
  const approvedContext = useMemo(() => {
    if (!activeScan || activeScan.lifecycle !== "completed") return null;
    return buildApprovedReviewContext({
      scan: activeScan,
      findings,
      selectedFindingIds: selectedForReview,
      approvedSnippets,
    });
  }, [activeScan, approvedSnippets, findings, selectedForReview]);

  async function runSetup(action: "scanners" | "database") {
    setSetupAction(action);
    setSetupError(null);
    try {
      if (action === "scanners") await service.installSecurityScanners();
      else await service.downloadSecurityDatabase();
      setCapabilityRevision((revision) => revision + 1);
    } catch (error) {
      setSetupError(
        error instanceof Error ? error.message : "Security setup failed.",
      );
    } finally {
      setSetupAction(null);
    }
  }

  async function handleTrustProject() {
    if (!project) return;
    setSetupAction("trust");
    setSetupError(null);
    try {
      if (onTrustWorkspace) {
        await onTrustWorkspace();
      } else {
        await service.trustWorkspace(project.id);
      }
      setCapabilityRevision((revision) => revision + 1);
    } catch (error) {
      setSetupError(
        error instanceof Error
          ? error.message
          : "Could not trust this project.",
      );
    } finally {
      setSetupAction(null);
    }
  }

  async function handleRunScan() {
    if (!project || !canRunScan) return;
    setScanning(true);
    setScanError(null);
    setExportNotice(null);
    try {
      const created = await service.startSecurityScan(
        project.id,
        scope,
        scope === "pull_request"
          ? {
              prHeadRef: prHeadRef.trim() || "HEAD",
              prTargetRef: prTargetRef.trim(),
            }
          : undefined,
      );
      setScans((prev) => [
        created,
        ...prev.filter((item) => item.scanId !== created.scanId),
      ]);
      setActiveScanId(created.scanId);
    } catch (error) {
      setScanError(
        error instanceof Error ? error.message : "Security scan failed.",
      );
      if (workspaceTrusted) {
        const refreshed = await service
          .listSecurityScans(project.id)
          .catch(() => null);
        if (refreshed) setScans(refreshed);
      }
    } finally {
      setScanning(false);
    }
  }

  async function handleVerificationChange(
    findingId: string,
    verification: ReviewVerification,
  ) {
    if (!project || !activeScan) return;
    const nextOverrides = {
      ...activeScan.verificationOverrides,
      [findingId]: verification,
    };
    const nextReviewFindings = activeScan.reviewFindings.map((item) => {
      if (
        typeof item === "object" &&
        item !== null &&
        (item as { id?: unknown }).id === findingId
      ) {
        return { ...item, verification };
      }
      return item;
    });
    setScans((prev) =>
      prev.map((item) =>
        item.scanId === activeScan.scanId
          ? {
              ...item,
              verificationOverrides: nextOverrides,
              reviewFindings: nextReviewFindings,
            }
          : item,
      ),
    );
    try {
      await service.saveSecurityReviewState(
        project.id,
        activeScan.scanId,
        nextReviewFindings,
        nextOverrides,
      );
    } catch (error) {
      setScanError(
        error instanceof Error
          ? error.message
          : "Could not save finding verification state.",
      );
    }
  }

  async function handleAttachExcerpt(finding: SecurityFinding) {
    if (!project || !finding.path || finding.secretRedacted) return;
    const targetPath = finding.path;
    const alreadyAttached = approvedSnippets.some(
      (snippet) =>
        snippet.path === targetPath &&
        snippet.startLine <= (finding.startLine ?? 1) &&
        snippet.endLine >= (finding.startLine ?? 1),
    );
    if (alreadyAttached) return;
    try {
      const file = await service.readProjectFile(project.id, targetPath);
      if (file.kind !== "text" || typeof file.content !== "string") return;
      const lines = file.content.split(/\r?\n/);
      const anchor = Math.max(1, finding.startLine ?? 1);
      const startLine = Math.max(1, anchor - 6);
      const endLine = Math.min(lines.length, (finding.endLine ?? anchor) + 6);
      const excerpt = lines.slice(startLine - 1, endLine).join("\n");
      setApprovedSnippets((prev) => [
        ...prev,
        { path: targetPath, startLine, endLine, excerpt },
      ]);
      setShowContextPreview(true);
    } catch {
      setReviewError(`Could not read ${targetPath} for context approval.`);
    }
  }

  async function handleRunDeepReview() {
    if (!project || !activeScan || !approvedContext || !rookReady) return;
    if (
      approvedContext.includedFindings.length === 0 &&
      approvedSnippets.length === 0
    ) {
      setReviewError(
        "Select at least one scanner finding or attach an approved excerpt before sending.",
      );
      return;
    }
    setReviewRunning(true);
    setReviewError(null);
    try {
      const result = await runIsolatedDeepReview({
        service,
        projectId: project.id,
        scanId: activeScan.scanId,
        approvedContextPayload: approvedContext.payload,
      });
      setReviewSummary(result.summary);
      const byFinding: Record<string, DeepReviewAssessment> = {};
      for (const item of result.assessments) {
        byFinding[item.findingId] = item;
      }
      setReviewAssessments(byFinding);
      if (result.findings.length > 0) {
        const nextReviewFindings = [
          ...activeScan.reviewFindings,
          ...result.findings,
        ];
        setScans((prev) =>
          prev.map((item) =>
            item.scanId === activeScan.scanId
              ? { ...item, reviewFindings: nextReviewFindings }
              : item,
          ),
        );
        await service.saveSecurityReviewState(
          project.id,
          activeScan.scanId,
          nextReviewFindings,
          activeScan.verificationOverrides,
        );
      }
    } catch (error) {
      setReviewError(
        error instanceof Error ? error.message : "Deep Review failed.",
      );
    } finally {
      setReviewRunning(false);
    }
  }

  function handleExportJson() {
    if (!activeScan) return;
    const json = formatSecurityReportJson(activeScan, findings, summary);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `laplace-security-${activeScan.scope}-${activeScan.scanId.slice(0, 8)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setExportNotice("Exported sanitized JSON report.");
  }

  async function handleCopyMarkdown() {
    if (!activeScan) return;
    const markdown = formatSecurityReportMarkdown(
      activeScan,
      findings,
      summary,
    );
    try {
      await navigator.clipboard.writeText(markdown);
      setExportNotice("Copied Markdown report to clipboard.");
    } catch {
      setExportNotice("Clipboard copy failed in this runtime.");
    }
  }

  const allWarnings = useMemo(() => {
    if (!activeScan) return [];
    return [...new Set([...activeScan.warnings, ...normalizationWarnings])];
  }, [activeScan, normalizationWarnings]);

  return (
    <section className="security-page" aria-labelledby="screen-title">
      <header className="security-page-heading">
        <div>
          <p className="security-eyebrow">
            {project?.name ?? "LOCAL WORKSPACE"} / SECURITY CONSOLE
          </p>
          <h1 id="screen-title">Security</h1>
          <p className="security-subtitle">
            Evidence-led checks, with optional contextual review by Rook.
          </p>
        </div>
        <div className="security-system-state" aria-live="polite">
          <span
            className={`security-state-lamp${scannerReady ? " is-ready" : ""}`}
          />
          <span>{scannerReady ? "RUNTIME READY" : "SETUP REQUIRED"}</span>
        </div>
      </header>

      {project && !browserPreview ? (
        <div
          className="security-scope-grid"
          role="group"
          aria-label="Scan scope"
        >
          {SCOPE_OPTIONS.map((option, index) => {
            const requiresGit = option.id !== "full";
            const gitMissing = requiresGit && !project.isGitRepository;
            return (
              <button
                key={option.id}
                type="button"
                className={`security-scope-card${scope === option.id ? " is-active" : ""}${gitMissing ? " is-git-missing" : ""}`}
                aria-pressed={scope === option.id}
                onClick={() => setScope(option.id)}
              >
                <span className="security-scope-index">
                  0{index + 1}
                  {gitMissing ? " · GIT REQUIRED" : ""}
                </span>
                <span className="security-scope-title">{option.title}</span>
                <span className="security-scope-description">
                  {option.description}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="security-workbench">
        <section
          className="security-report-panel"
          aria-labelledby="report-title"
        >
          <div className="security-panel-heading">
            <div>
              <p className="security-kicker">01 / ANALYSIS</p>
              <h2 id="report-title">Standard scan</h2>
            </div>
            <span className="security-mode-badge">OPENGREP + TRIVY</span>
          </div>

          {browserPreview || !project ? (
            <SecurityEmptyState
              index={browserPreview ? "DESKTOP RUNTIME" : "WORKSPACE REQUIRED"}
              title={
                browserPreview
                  ? "Open Security in Laplace Desktop"
                  : "Open a project to begin"
              }
              description={
                browserPreview
                  ? "The browser preview cannot inspect local files or launch security scanners. No simulated findings are shown."
                  : "Security reports are scoped to a project. Opening this tab never starts a scan."
              }
            />
          ) : (
            <>
              <div className="security-scope-readout">
                <span className="security-readout-label">SELECTED SCOPE</span>
                <strong>
                  {SCOPE_OPTIONS.find((item) => item.id === scope)?.title}
                </strong>
                <span className="security-readout-path">{project.path}</span>
              </div>

              {scope === "pull_request" && project.isGitRepository ? (
                <div className="security-pr-controls">
                  <label className="security-pr-field">
                    <span>TARGET BRANCH</span>
                    <input
                      type="text"
                      list="security-git-branches"
                      value={prTargetRef}
                      placeholder="main"
                      onChange={(event) => setPrTargetRef(event.target.value)}
                    />
                  </label>
                  <label className="security-pr-field">
                    <span>PINNED PR HEAD</span>
                    <input
                      type="text"
                      list="security-git-branches"
                      value={prHeadRef}
                      placeholder="HEAD"
                      onChange={(event) => setPrHeadRef(event.target.value)}
                    />
                  </label>
                  <datalist id="security-git-branches">
                    {(capabilities?.gitBranches ?? []).map((branch) => (
                      <option key={branch} value={branch} />
                    ))}
                  </datalist>
                </div>
              ) : null}

              <div className="security-gate-list" aria-live="polite">
                <EngineGate
                  label="Opengrep · source analysis"
                  status={
                    loading
                      ? "Checking runtime…"
                      : capabilityStatus(capabilities?.opengrep)
                  }
                  ready={capabilities?.opengrep.status === "available"}
                />
                <EngineGate
                  label="Trivy · dependencies & secrets"
                  status={
                    loading
                      ? "Checking runtime…"
                      : capabilityStatus(capabilities?.trivy)
                  }
                  ready={capabilities?.trivy.status === "available"}
                />
                <EngineGate
                  label={`Curated original security rules (${capabilities?.rulesCount ?? 0})`}
                  status={
                    loading
                      ? "Checking runtime…"
                      : capabilities?.rulesAvailable
                        ? "Laplace-authored · Ready"
                        : "Not installed"
                  }
                  ready={Boolean(capabilities?.rulesAvailable)}
                />
                <EngineGate
                  label="Vulnerability database"
                  status={
                    loading
                      ? "Checking runtime…"
                      : capabilities?.databaseAvailable
                        ? "Offline DB present"
                        : "Not downloaded"
                  }
                  ready={Boolean(capabilities?.databaseAvailable)}
                />
              </div>

              {setupError || capabilityError || scanError || gateBlockReason ? (
                <div className="security-gate-message" role="status">
                  <span className="security-gate-mark" aria-hidden="true">
                    !
                  </span>
                  <div className="security-gate-body">
                    <strong>
                      {setupError || capabilityError
                        ? "Security setup failed"
                        : scanError
                          ? "Security scan failed"
                          : "Scan gate closed"}
                    </strong>
                    <p>
                      {setupError ??
                        capabilityError ??
                        scanError ??
                        gateBlockReason}
                    </p>
                    {capabilities?.databaseAvailable === false ? (
                      <small>
                        Vulnerability data is not downloaded. Laplace will not
                        fetch it without your approval.
                      </small>
                    ) : null}
                  </div>
                  {(!workspaceTrusted ||
                    capabilities?.trustRequired === true) &&
                  !setupError &&
                  !capabilityError ? (
                    <button
                      type="button"
                      className="security-secondary-button security-trust-button"
                      disabled={setupAction !== null || loading}
                      onClick={() => void handleTrustProject()}
                    >
                      {setupAction === "trust" ? "Trusting…" : "Trust project"}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {capabilities?.platformSupported && scannersMissing ? (
                <div className="security-setup-row">
                  <div>
                    <strong>Install verified scanner tools</strong>
                    <p>
                      Downloads Opengrep 2.0.0 and Trivy 0.76.2 from official
                      releases (~225 MiB), verifies pinned SHA-256 checksums,
                      and stores them locally. Opengrep is LGPL-2.1 and Trivy is
                      Apache-2.0. No project files are uploaded or scanned.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="security-secondary-button"
                    disabled={setupAction !== null || loading}
                    onClick={() => void runSetup("scanners")}
                  >
                    {setupAction === "scanners"
                      ? "Installing…"
                      : "Download tools"}
                  </button>
                </div>
              ) : null}

              {capabilities?.platformSupported &&
              capabilities.opengrep.status === "available" &&
              capabilities.trivy.status === "available" &&
              !capabilities.databaseAvailable ? (
                <div className="security-setup-row">
                  <div>
                    <strong>Vulnerability database not installed</strong>
                    <p>
                      Downloads Trivy’s official vulnerability database (~138
                      MiB transfer; about 1.7 GiB local storage). This action
                      does not scan the project.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="security-secondary-button"
                    disabled={setupAction !== null || loading}
                    onClick={() => void runSetup("database")}
                  >
                    {setupAction === "database"
                      ? "Downloading…"
                      : "Download database"}
                  </button>
                </div>
              ) : null}

              <div className="security-action-row">
                <button
                  type="button"
                  className="anime-cta-chamfer security-run-button"
                  disabled={!canRunScan}
                  title={gateBlockReason ?? "Start isolated snapshot scan"}
                  onClick={() => void handleRunScan()}
                >
                  {scanning ? "Scanning snapshot…" : "Run standard scan"}{" "}
                  <span aria-hidden="true">↗</span>
                </button>
                <span className="security-hint">
                  {canRunScan
                    ? "Runs offline against a bounded temporary snapshot."
                    : (gateBlockReason ?? "Checking scan capabilities…")}
                </span>
              </div>

              {scans.length > 0 ? (
                <div className="security-history-bar">
                  <label className="security-history-select">
                    <span>REPORT HISTORY</span>
                    <select
                      aria-label="Scan history"
                      value={activeScan?.scanId ?? ""}
                      onChange={(event) => setActiveScanId(event.target.value)}
                    >
                      {scans.map((item) => (
                        <option key={item.scanId} value={item.scanId}>
                          {formatScopeLabel(item.scope)} · {item.lifecycle} ·{" "}
                          {new Date(item.completedAt).toLocaleString()} (
                          {item.fileCount} files)
                        </option>
                      ))}
                    </select>
                  </label>
                  {activeScan && activeScan.lifecycle === "completed" ? (
                    <div className="security-export-actions">
                      <button
                        type="button"
                        className="security-secondary-button"
                        onClick={handleExportJson}
                      >
                        Export JSON
                      </button>
                      <button
                        type="button"
                        className="security-secondary-button"
                        onClick={() => void handleCopyMarkdown()}
                      >
                        Copy Markdown
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {exportNotice ? (
                <p className="security-export-notice" role="status">
                  {exportNotice}
                </p>
              ) : null}

              {activeScan ? (
                activeScan.lifecycle === "failed" ? (
                  <div className="security-gate-message" role="status">
                    <span className="security-gate-mark" aria-hidden="true">
                      !
                    </span>
                    <div>
                      <strong>
                        {formatScopeLabel(activeScan.scope)} scan failed
                      </strong>
                      <p>
                        {activeScan.errorMessage ??
                          "The scan did not complete within safe limits."}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="security-results-section">
                    <div className="security-coverage-box">
                      <div className="security-coverage-grid">
                        <div>
                          <span>COVERAGE</span>
                          <strong>
                            {activeScan.fileCount} target files (
                            {formatBytes(activeScan.totalBytes)})
                            {activeScan.baselineFileCount > 0
                              ? ` · ${activeScan.baselineFileCount} baseline`
                              : ""}
                          </strong>
                        </div>
                        <div>
                          <span>COMPARISON</span>
                          <strong>
                            {activeScan.baselineRef
                              ? `${shortRef(activeScan.baselineRef)} -> ${shortRef(activeScan.targetRef)}`
                              : shortRef(activeScan.targetRef)}
                          </strong>
                        </div>
                        <div>
                          <span>SNAPSHOT DIGEST</span>
                          <strong className="security-mono">
                            {activeScan.snapshotDigest.slice(0, 12) || "n/a"}
                          </strong>
                        </div>
                        <div>
                          <span>LICENSES</span>
                          <strong>
                            Opengrep LGPL-2.1
                            {capabilities?.opengrepLicenseAvailable
                              ? " ✓"
                              : ""}{" "}
                            · Trivy Apache-2.0
                            {capabilities?.trivyLicenseAvailable ? " ✓" : ""}
                          </strong>
                        </div>
                      </div>
                      {allWarnings.length > 0 ? (
                        <ul className="security-coverage-warnings">
                          {allWarnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>

                    <div className="security-summary-strip">
                      <div className="security-summary-card">
                        <span>SCANNER HIGHEST</span>
                        <strong
                          className={`security-sev-text is-${summary.scanner.highestSeverity}`}
                        >
                          {summary.scanner.highestSeverity.toUpperCase()}
                        </strong>
                        <small>
                          C:{summary.scanner.severityCounts.critical} · H:
                          {summary.scanner.severityCounts.high} · M:
                          {summary.scanner.severityCounts.medium} · L:
                          {summary.scanner.severityCounts.low} · U:
                          {summary.scanner.unratedCount}
                        </small>
                      </div>
                      <div className="security-summary-card">
                        <span>INTRODUCED</span>
                        <strong>{summary.scanner.introducedCount}</strong>
                        <small>
                          {activeScan.scope === "full"
                            ? "Full baseline scan"
                            : "New vs comparison baseline"}
                        </small>
                      </div>
                      <div className="security-summary-card is-rook">
                        <span>ROOK REVIEW</span>
                        <strong>
                          {summary.rook.confirmedCount} confirmed ·{" "}
                          {summary.rook.unverifiedCount} unverified
                        </strong>
                        <small>Kept separate from scanner ratings</small>
                      </div>
                    </div>

                    <div className="security-filter-bar">
                      <select
                        aria-label="Filter by origin"
                        value={originFilter}
                        onChange={(event) =>
                          setOriginFilter(
                            event.target.value as typeof originFilter,
                          )
                        }
                      >
                        <option value="all">All origins</option>
                        <option value="scanner">Scanner only</option>
                        <option value="rook_review">Rook review only</option>
                      </select>
                      <select
                        aria-label="Filter by classification"
                        value={classificationFilter}
                        onChange={(event) =>
                          setClassificationFilter(
                            event.target.value as typeof classificationFilter,
                          )
                        }
                      >
                        <option value="all">All changes</option>
                        <option value="introduced">Introduced</option>
                        <option value="existing">Existing</option>
                        <option value="resolved">Resolved</option>
                      </select>
                      <select
                        aria-label="Filter by severity"
                        value={severityFilter}
                        onChange={(event) =>
                          setSeverityFilter(
                            event.target.value as typeof severityFilter,
                          )
                        }
                      >
                        <option value="all">All severities</option>
                        <option value="critical">Critical</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                        <option value="informational">Informational</option>
                        <option value="unknown">Unrated</option>
                      </select>
                      <select
                        aria-label="Filter by category"
                        value={categoryFilter}
                        onChange={(event) =>
                          setCategoryFilter(
                            event.target.value as typeof categoryFilter,
                          )
                        }
                      >
                        <option value="all">All categories</option>
                        <option value="source">Source</option>
                        <option value="dependency">Dependency</option>
                        <option value="secret">Secret</option>
                        <option value="configuration">Configuration</option>
                      </select>
                    </div>

                    {filteredFindings.length === 0 ? (
                      <div className="security-empty-findings">
                        <strong>
                          {findings.length === 0
                            ? "No findings detected in verified coverage"
                            : "No findings match the selected filters"}
                        </strong>
                        <p>
                          {findings.length === 0
                            ? "Opengrep and offline Trivy completed with zero matches across the scanned snapshot."
                            : "Adjust the origin, change, severity, or category filters above."}
                        </p>
                      </div>
                    ) : (
                      <ul className="security-finding-list">
                        {filteredFindings.map((finding) => {
                          const selected = selectedForReview.includes(
                            finding.id,
                          );
                          const assessment = reviewAssessments[finding.id];
                          return (
                            <li
                              key={finding.id}
                              className="security-finding-card"
                            >
                              <div className="security-finding-head">
                                <div className="security-finding-badges">
                                  <span
                                    className={`security-sev-badge is-${finding.severity}`}
                                  >
                                    {finding.severity.toUpperCase()}
                                  </span>
                                  <span className="security-tag">
                                    {finding.origin === "rook_review"
                                      ? "ROOK REVIEW"
                                      : finding.engine.toUpperCase()}
                                  </span>
                                  <span
                                    className={`security-tag is-class-${finding.classification}`}
                                  >
                                    {finding.classification.toUpperCase()}
                                  </span>
                                  <span className="security-tag">
                                    {formatVerification(finding.verification)}
                                  </span>
                                  {finding.secretRedacted ? (
                                    <span className="security-tag is-redacted">
                                      VALUE REDACTED
                                    </span>
                                  ) : null}
                                </div>
                                {finding.origin === "scanner" ? (
                                  <label className="security-review-checkbox">
                                    <input
                                      type="checkbox"
                                      checked={selected}
                                      onChange={(event) => {
                                        setSelectedForReview((prev) =>
                                          event.target.checked
                                            ? [...prev, finding.id]
                                            : prev.filter(
                                                (id) => id !== finding.id,
                                              ),
                                        );
                                      }}
                                    />
                                    <span>Include in Deep Review</span>
                                  </label>
                                ) : null}
                              </div>

                              <h3 className="security-finding-title">
                                {finding.title}
                              </h3>

                              <div className="security-finding-meta">
                                <span>{finding.ruleId}</span>
                                {finding.path ? (
                                  <span>
                                    {finding.path}
                                    {finding.startLine
                                      ? `:${finding.startLine}`
                                      : ""}
                                    {finding.endLine &&
                                    finding.endLine !== finding.startLine
                                      ? `-${finding.endLine}`
                                      : ""}
                                  </span>
                                ) : null}
                                {finding.package ? (
                                  <span>
                                    {finding.package.name}
                                    {finding.package.installedVersion
                                      ? `@${finding.package.installedVersion}`
                                      : ""}
                                    {finding.package.fixedVersion
                                      ? ` -> fix ${finding.package.fixedVersion}`
                                      : ""}
                                  </span>
                                ) : null}
                                {finding.cvss ? (
                                  <span>
                                    CVSS {finding.cvss.score.toFixed(1)} (
                                    {finding.cvss.source ?? "n/a"})
                                  </span>
                                ) : null}
                              </div>

                              {assessment ? (
                                <div className="security-finding-assessment">
                                  <strong>
                                    Rook assessment:{" "}
                                    {assessment.verdict.replaceAll("_", " ")}
                                  </strong>
                                  <p>{assessment.rationale}</p>
                                </div>
                              ) : null}

                              <div className="security-finding-actions">
                                <button
                                  type="button"
                                  className="security-mini-button"
                                  disabled={
                                    finding.verification ===
                                    "reviewer_confirmed"
                                  }
                                  onClick={() =>
                                    void handleVerificationChange(
                                      finding.id,
                                      "reviewer_confirmed",
                                    )
                                  }
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  className="security-mini-button"
                                  disabled={finding.verification === "disputed"}
                                  onClick={() =>
                                    void handleVerificationChange(
                                      finding.id,
                                      "disputed",
                                    )
                                  }
                                >
                                  Dispute
                                </button>
                                <button
                                  type="button"
                                  className="security-mini-button"
                                  onClick={() =>
                                    void handleVerificationChange(
                                      finding.id,
                                      finding.origin === "rook_review"
                                        ? "needs_review"
                                        : "scanner_reported",
                                    )
                                  }
                                >
                                  Reset
                                </button>
                                {finding.path &&
                                !finding.secretRedacted &&
                                finding.origin === "scanner" ? (
                                  <button
                                    type="button"
                                    className="security-mini-button"
                                    onClick={() =>
                                      void handleAttachExcerpt(finding)
                                    }
                                  >
                                    + Attach excerpt for Rook
                                  </button>
                                ) : null}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )
              ) : null}
            </>
          )}
        </section>

        <aside
          className="security-review-panel"
          aria-labelledby="rook-review-title"
        >
          <div className="security-panel-heading">
            <div>
              <p className="security-kicker">02 / OPTIONAL REVIEW</p>
              <h2 id="rook-review-title">Deep Review</h2>
            </div>
            <span className="security-rook-mark" aria-hidden="true">
              R
            </span>
          </div>
          <p className="security-review-copy">
            Rook can investigate scanner evidence, challenge likely false
            positives, and flag contextual risks scanners may miss.
          </p>
          <ul className="security-review-points">
            <li>Separate AI observations from scanner findings</li>
            <li>Review and approve the exact context before sending</li>
            <li>Every new concern starts as needs verification</li>
          </ul>

          <div
            className={`security-review-locked${rookReady ? " is-verified" : ""}`}
          >
            <span className="security-lock-glyph" aria-hidden="true">
              {rookReady ? "◆" : "◈"}
            </span>
            <div>
              <strong>
                {rookReady
                  ? "Isolated review runtime verified"
                  : "Restricted review runtime unavailable"}
              </strong>
              <p>
                {rookReady
                  ? "Runs ephemeral Ask mode in an isolated empty directory with no shell, edit, or workspace file access outside approved context."
                  : (capabilities?.rookReason ??
                    "Configure a Rook runtime in Settings before running Deep Review.")}
              </p>
            </div>
          </div>

          {activeScan && activeScan.lifecycle === "completed" ? (
            <div className="security-review-controls">
              <div className="security-review-stats">
                <span>
                  {selectedForReview.length} finding
                  {selectedForReview.length === 1 ? "" : "s"} selected ·{" "}
                  {approvedSnippets.length} approved excerpt
                  {approvedSnippets.length === 1 ? "" : "s"}
                </span>
                <button
                  type="button"
                  className="security-mini-button"
                  onClick={() => setShowContextPreview((value) => !value)}
                >
                  {showContextPreview ? "Hide payload" : "Preview context"}
                </button>
              </div>

              {approvedSnippets.length > 0 ? (
                <div className="security-snippet-chips">
                  {approvedSnippets.map((snippet) => (
                    <span
                      key={`${snippet.path}:${snippet.startLine}`}
                      className="security-snippet-chip"
                    >
                      {snippet.path}:{snippet.startLine}-{snippet.endLine}
                      <button
                        type="button"
                        aria-label={`Remove ${snippet.path} excerpt`}
                        onClick={() =>
                          setApprovedSnippets((prev) =>
                            prev.filter(
                              (item) =>
                                !(
                                  item.path === snippet.path &&
                                  item.startLine === snippet.startLine
                                ),
                            ),
                          )
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}

              {showContextPreview && approvedContext ? (
                <pre className="security-context-preview">
                  {approvedContext.payload}
                </pre>
              ) : null}

              {reviewError ? (
                <p className="security-review-error" role="status">
                  {reviewError}
                </p>
              ) : null}

              {reviewSummary ? (
                <div className="security-review-summary">
                  <strong>Latest Deep Review summary</strong>
                  <p>{reviewSummary}</p>
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            className="security-secondary-button"
            disabled={
              !rookReady ||
              !activeScan ||
              activeScan.lifecycle !== "completed" ||
              reviewRunning ||
              (selectedForReview.length === 0 && approvedSnippets.length === 0)
            }
            onClick={() => void handleRunDeepReview()}
          >
            {reviewRunning
              ? "Running isolated Deep Review…"
              : "Approve & run Deep Review"}{" "}
            <span aria-hidden="true">↗</span>
          </button>
        </aside>
      </div>

      <footer className="security-disclaimer">
        <span>DETECTION IS NOT CERTIFICATION</span>
        <p>
          No findings means none were detected within the verified scan
          coverage—not that the project is secure.
        </p>
      </footer>
    </section>
  );
}

function formatScopeLabel(scope: SecurityScanScope): string {
  switch (scope) {
    case "full":
      return "Full project";
    case "changes":
      return "Changes only";
    case "pull_request":
      return "Pull request";
    case "latest_commit":
      return "Latest commit";
  }
}

function formatVerification(verification: ReviewVerification): string {
  switch (verification) {
    case "scanner_reported":
      return "SCANNER REPORTED";
    case "needs_review":
      return "NEEDS REVIEW";
    case "reviewer_confirmed":
      return "CONFIRMED";
    case "disputed":
      return "DISPUTED";
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function shortRef(value: string | null): string {
  if (!value) return "n/a";
  return /^[0-9a-f]{12,}$/i.test(value) ? value.slice(0, 7) : value;
}

function capabilityStatus(
  capability: SecurityCapabilities["opengrep"] | undefined,
): string {
  if (!capability) return "Runtime status unavailable";
  return capability.status === "available"
    ? "Installed"
    : (capability.reason ?? "Unavailable");
}

function EngineGate({
  label,
  status,
  ready,
}: {
  label: string;
  status: string;
  ready: boolean;
}) {
  return (
    <div className="security-engine-row">
      <span
        className={`security-engine-led${ready ? " is-ready" : ""}`}
        aria-hidden="true"
      />
      <span className="security-engine-label">{label}</span>
      <span className="security-engine-status">{status}</span>
    </div>
  );
}

function SecurityEmptyState({
  index,
  title,
  description,
}: {
  index: string;
  title: string;
  description: string;
}) {
  return (
    <div className="security-empty-state">
      <span className="security-empty-reticle" aria-hidden="true">
        ⌖
      </span>
      <span className="security-kicker">{index}</span>
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  );
}
