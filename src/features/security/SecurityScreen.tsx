import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  ProjectSummary,
  SecurityCapabilities,
  SecurityScanRecord,
  SecurityScanScope,
  WorktreeRecord,
} from "../../services/contracts";
import type { SecurityRemediationBatch } from "../../state/rook-store";
import { SecurityRemediationModal } from "./SecurityRemediationModal";
import {
  countRemediationPresetMatches,
  type SecurityRemediationLaunchRequest,
  type SecurityRemediationPreset,
} from "./security-remediation";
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
  planReviewSnippets,
  runIsolatedDeepReview,
  type ApprovedSnippet,
  type DeepReviewAssessment,
  type DeepReviewVerdict,
} from "./security-review";

const SCOPE_OPTIONS: Array<{
  id: SecurityScanScope;
  code: string;
  title: string;
  shortTitle: string;
  description: string;
}> = [
  {
    id: "full",
    code: "01",
    title: "Full project",
    shortTitle: "Full",
    description:
      "Scan saved source, dependencies, secrets, and supported configuration.",
  },
  {
    id: "changes",
    code: "02",
    title: "Changes only",
    shortTitle: "Changes",
    description:
      "Compare your saved working tree with HEAD, including untracked files.",
  },
  {
    id: "pull_request",
    code: "03",
    title: "Pull request",
    shortTitle: "PR diff",
    description:
      "Compare a pinned PR head with its merge-base against the target branch.",
  },
  {
    id: "latest_commit",
    code: "04",
    title: "Latest commit",
    shortTitle: "Commit",
    description:
      "Review HEAD against its first parent; excludes uncommitted edits.",
  },
];

const SEVERITY_PILLS: Array<{
  id: SecuritySeverity;
  label: string;
}> = [
  { id: "critical", label: "Crit" },
  { id: "high", label: "High" },
  { id: "medium", label: "Med" },
  { id: "low", label: "Low" },
  { id: "informational", label: "Info" },
  { id: "unknown", label: "Unrated" },
];

const VERDICT_META: Record<DeepReviewVerdict, { label: string; tag: string }> =
  {
    confirmed_risk: { label: "Confirmed risk", tag: "VALIDATED" },
    likely_false_positive: {
      label: "Likely false positive",
      tag: "FALSE POS?",
    },
    needs_context: { label: "Needs context", tag: "NEEDS INFO" },
  };

interface CachedDeepReview {
  summary: string | null;
  assessments: Record<string, DeepReviewAssessment>;
}

const capabilitiesCache = new WeakMap<
  AppService,
  Map<string, SecurityCapabilities>
>();
const scansCache = new WeakMap<AppService, Map<string, SecurityScanRecord[]>>();
const activeScanIdCache = new WeakMap<AppService, Map<string, string | null>>();
const deepReviewCache = new WeakMap<
  AppService,
  Map<string, CachedDeepReview>
>();

function deepReviewCacheKey(projectId: string, scanId: string): string {
  return `${projectId}\0${scanId}`;
}

function getCachedDeepReview(
  service: AppService,
  projectId: string,
  scanId: string,
): CachedDeepReview | undefined {
  return deepReviewCache
    .get(service)
    ?.get(deepReviewCacheKey(projectId, scanId));
}

function setCachedDeepReview(
  service: AppService,
  projectId: string,
  scanId: string,
  value: CachedDeepReview,
) {
  let map = deepReviewCache.get(service);
  if (!map) {
    map = new Map();
    deepReviewCache.set(service, map);
  }
  map.set(deepReviewCacheKey(projectId, scanId), value);
}

function getCachedActiveScanId(
  service: AppService,
  projectId: string | undefined,
): string | null {
  if (!projectId) return null;
  return activeScanIdCache.get(service)?.get(projectId) ?? null;
}

function setCachedActiveScanId(
  service: AppService,
  projectId: string,
  scanId: string | null,
) {
  let map = activeScanIdCache.get(service);
  if (!map) {
    map = new Map();
    activeScanIdCache.set(service, map);
  }
  map.set(projectId, scanId);
}

function getCachedCapabilities(
  service: AppService,
  projectId: string | undefined,
): SecurityCapabilities | null {
  if (!projectId) return null;
  return capabilitiesCache.get(service)?.get(projectId) ?? null;
}

function setCachedCapabilities(
  service: AppService,
  projectId: string,
  value: SecurityCapabilities,
) {
  let map = capabilitiesCache.get(service);
  if (!map) {
    map = new Map();
    capabilitiesCache.set(service, map);
  }
  map.set(projectId, value);
}

function getCachedScans(
  service: AppService,
  projectId: string | undefined,
): SecurityScanRecord[] {
  if (!projectId) return [];
  return scansCache.get(service)?.get(projectId) ?? [];
}

function setCachedScans(
  service: AppService,
  projectId: string,
  value: SecurityScanRecord[],
) {
  let map = scansCache.get(service);
  if (!map) {
    map = new Map();
    scansCache.set(service, map);
  }
  map.set(projectId, value);
}

interface SecurityScreenProps {
  service: AppService;
  project: ProjectSummary | null;
  browserPreview: boolean;
  workspaceTrusted?: boolean;
  rookBusy?: boolean;
  activeWorktree?: WorktreeRecord | null;
  securityBatch?: SecurityRemediationBatch | null;
  onLaunchRemediation?: (
    request: SecurityRemediationLaunchRequest,
  ) => Promise<void>;
  onConsultFinding?: (
    finding: SecurityFinding,
    assessment: DeepReviewAssessment,
  ) => Promise<void>;
  onFocusRook?: () => void;
  onApplyRookWorktree?: () => Promise<void>;
  onMarkRemediationReScanned?: (scanId: string) => void;
  onDismissRemediationBanner?: () => void;
}

export function SecurityScreen({
  service,
  project,
  browserPreview,
  workspaceTrusted = false,
  rookBusy = false,
  activeWorktree = null,
  securityBatch = null,
  onLaunchRemediation,
  onConsultFinding,
  onFocusRook,
  onApplyRookWorktree,
  onMarkRemediationReScanned,
  onDismissRemediationBanner,
}: SecurityScreenProps) {
  const baseId = useId();
  const initialCaps = browserPreview
    ? null
    : getCachedCapabilities(service, project?.id);
  const initialScans = browserPreview
    ? []
    : getCachedScans(service, project?.id);
  const initialActiveScanId = browserPreview
    ? null
    : getCachedActiveScanId(service, project?.id);
  const [scope, setScope] = useState<SecurityScanScope>("full");
  const [prTargetRef, setPrTargetRef] = useState(
    () => initialCaps?.defaultTargetBranch ?? "",
  );
  const [prHeadRef, setPrHeadRef] = useState("HEAD");
  const [capabilities, setCapabilities] = useState<SecurityCapabilities | null>(
    initialCaps,
  );
  const [capabilityError, setCapabilityError] = useState<string | null>(null);
  const [loading, setLoading] = useState(
    Boolean(project && !browserPreview && !initialCaps),
  );
  const [setupAction, setSetupAction] = useState<
    "scanners" | "database" | null
  >(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [capabilityRevision, setCapabilityRevision] = useState(0);
  const [runtimeDrawerOpen, setRuntimeDrawerOpen] = useState(false);

  const [scans, setScans] = useState<SecurityScanRecord[]>(initialScans);
  const scansRef = useRef(scans);
  scansRef.current = scans;
  const lastProjectIdRef = useRef<string | undefined>(project?.id);
  const [activeScanId, setActiveScanId] = useState<string | null>(
    initialActiveScanId,
  );

  function selectScan(
    nextScanId: string | null,
    targetProjectId = project?.id,
  ) {
    setActiveScanId(nextScanId);
    if (targetProjectId && !browserPreview) {
      setCachedActiveScanId(service, targetProjectId, nextScanId);
    }
  }
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [warningsExpanded, setWarningsExpanded] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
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

  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(
    null,
  );
  const [inspectorTab, setInspectorTab] = useState<"detail" | "review">(
    "detail",
  );
  const [selectedForReview, setSelectedForReview] = useState<string[]>([]);
  const [approvedSnippets, setApprovedSnippets] = useState<ApprovedSnippet[]>(
    [],
  );
  const [contextLoading, setContextLoading] = useState(false);
  const [contextNotice, setContextNotice] = useState<string | null>(null);
  const stagedKeyRef = useRef<string | null>(null);
  const stagingTokenRef = useRef(0);
  const [showContextPreview, setShowContextPreview] = useState(false);
  const [reviewRunning, setReviewRunning] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSummary, setReviewSummary] = useState<string | null>(null);
  const [reviewAssessments, setReviewAssessments] = useState<
    Record<string, DeepReviewAssessment>
  >({});
  const [remediationModal, setRemediationModal] = useState<{
    preset: SecurityRemediationPreset;
    singleFindingId: string | null;
  } | null>(null);
  const [applyingWorktree, setApplyingWorktree] = useState(false);

  useEffect(() => {
    if (lastProjectIdRef.current === project?.id) return;
    lastProjectIdRef.current = project?.id;
    const nextCaps = browserPreview
      ? null
      : getCachedCapabilities(service, project?.id);
    const nextScans = browserPreview
      ? []
      : getCachedScans(service, project?.id);
    setScope("full");
    setPrTargetRef(nextCaps?.defaultTargetBranch ?? "");
    setPrHeadRef("HEAD");
    setCapabilities(nextCaps);
    setCapabilityError(null);
    setSetupError(null);
    setScanError(null);
    setExportNotice(null);
    setWarningsExpanded(false);
    setSearchQuery("");
    setOriginFilter("all");
    setClassificationFilter("all");
    setSeverityFilter("all");
    setCategoryFilter("all");
    setInspectorTab("detail");
    setRemediationModal(null);
    setApplyingWorktree(false);
    setScans(nextScans);
    setActiveScanId(
      browserPreview ? null : getCachedActiveScanId(service, project?.id),
    );
  }, [browserPreview, project?.id, service]);

  const gitWorktreeUsable = capabilities?.gitWorktreeUsable ?? true;
  const gitAvailable = Boolean(project?.isGitRepository) && gitWorktreeUsable;

  useEffect(() => {
    if (project && !gitAvailable && scope !== "full") {
      setScope("full");
    }
  }, [gitAvailable, project, scope]);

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
    const cached = getCachedCapabilities(service, project.id);
    if (cached && capabilityRevision === 0) {
      setCapabilities(cached);
      setLoading(false);
    } else {
      setLoading(!cached);
    }
    setCapabilityError(null);
    void service
      .getSecurityCapabilities(project.id)
      .then((result) => {
        if (!current) return;
        setCachedCapabilities(service, project.id, result);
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
  }, [browserPreview, capabilityRevision, project, service]);

  useEffect(() => {
    let current = true;
    if (!project || browserPreview) {
      setScans([]);
      setActiveScanId(null);
      return;
    }
    const cached = getCachedScans(service, project.id);
    if (cached.length > 0) {
      setScans(cached);
      setActiveScanId((prev) =>
        prev && cached.some((item) => item.scanId === prev) ? prev : null,
      );
    }
    void service
      .listSecurityScans(project.id)
      .then((history) => {
        if (!current) return;
        setCachedScans(service, project.id, history);
        setScans(history);
        setActiveScanId((prev) => {
          const valid =
            prev && history.some((item) => item.scanId === prev) ? prev : null;
          setCachedActiveScanId(service, project.id, valid);
          return valid;
        });
      })
      .catch(() => {
        if (current && cached.length === 0) setScans([]);
      });
    return () => {
      current = false;
    };
  }, [browserPreview, project, service]);

  const activeScan = useMemo(
    () =>
      activeScanId
        ? (scans.find((item) => item.scanId === activeScanId) ?? null)
        : null,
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
    setSelectedForReview([]);
    setSelectedFindingId(findings[0]?.id ?? null);
    setApprovedSnippets([]);
    setContextNotice(null);
    setReviewError(null);
    const cachedReview =
      browserPreview || !project || !activeScan
        ? undefined
        : getCachedDeepReview(service, project.id, activeScan.scanId);
    setReviewSummary(cachedReview?.summary ?? null);
    setReviewAssessments(cachedReview?.assessments ?? {});
    setWarningsExpanded(false);
  }, [activeScan?.scanId]); // eslint-disable-line react-hooks/exhaustive-deps

  const normalizedQuery = searchQuery.trim().toLowerCase();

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
        if (normalizedQuery) {
          const haystack = [
            item.title,
            item.ruleId,
            item.path ?? "",
            item.cve ?? "",
            item.package?.name ?? "",
            item.engine,
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(normalizedQuery)) return false;
        }
        return true;
      }),
    [
      categoryFilter,
      classificationFilter,
      findings,
      normalizedQuery,
      originFilter,
      severityFilter,
    ],
  );

  useEffect(() => {
    if (filteredFindings.length === 0) {
      setSelectedFindingId(null);
      return;
    }
    if (
      !selectedFindingId ||
      !filteredFindings.some((item) => item.id === selectedFindingId)
    ) {
      setSelectedFindingId(filteredFindings[0].id);
    }
  }, [filteredFindings, selectedFindingId]);

  const selectedFinding = useMemo(
    () =>
      filteredFindings.find((item) => item.id === selectedFindingId) ??
      findings.find((item) => item.id === selectedFindingId) ??
      null,
    [filteredFindings, findings, selectedFindingId],
  );

  const readinessChecks = useMemo(
    () => ({
      opengrep: capabilities?.opengrep.status === "available",
      trivy: capabilities?.trivy.status === "available",
      rules: Boolean(capabilities?.rulesAvailable),
      database: Boolean(capabilities?.databaseAvailable),
    }),
    [capabilities],
  );

  const readyCheckCount =
    Number(readinessChecks.opengrep) +
    Number(readinessChecks.trivy) +
    Number(readinessChecks.rules) +
    Number(readinessChecks.database);

  const scannerReady = Boolean(
    capabilities?.platformSupported && readyCheckCount === 4,
  );
  const scannersMissing = Boolean(
    capabilities && (!readinessChecks.opengrep || !readinessChecks.trivy),
  );
  const scopeNeedsGit = scope !== "full";
  const prNeedsTarget = scope === "pull_request" && !prTargetRef.trim();

  const gateBlockReason = browserPreview
    ? "Security scans require the native desktop runtime."
    : !project
      ? "Open a project to prepare a security scan."
      : capabilities && !capabilities.platformSupported
        ? "Verified scanner setup is currently available only on Apple Silicon macOS."
        : scannersMissing
          ? "Pinned Opengrep 2.0.0 and Trivy 0.76.2 binaries are not installed yet."
          : capabilities && !capabilities.rulesAvailable
            ? "The reviewed Laplace security rule pack is missing."
            : capabilities && !capabilities.databaseAvailable
              ? "The offline Trivy vulnerability database has not been downloaded."
              : scopeNeedsGit && !gitAvailable
                ? gitWorktreeUsable === false
                  ? "Git metadata in this workspace is incomplete; only Full project scans are available."
                  : "This scan scope requires a Git repository."
                : prNeedsTarget
                  ? "Enter a target branch before running a Pull Request scan."
                  : null;

  const ctaBlockedHint = browserPreview
    ? "Desktop only"
    : !project
      ? "Open a project"
      : loading && !capabilities
        ? "Checking runtimes…"
        : capabilities && !capabilities.platformSupported
          ? "macOS ARM64 only"
          : scannersMissing
            ? "Install tools first"
            : capabilities && !capabilities.rulesAvailable
              ? "Rules missing"
              : capabilities && !capabilities.databaseAvailable
                ? "Download Vuln DB"
                : scopeNeedsGit && !gitAvailable
                  ? gitWorktreeUsable === false
                    ? "Git incomplete"
                    : "Git required"
                  : prNeedsTarget
                    ? "Enter target branch"
                    : setupAction === "scanners"
                      ? "Installing tools…"
                      : setupAction === "database"
                        ? "Downloading DB…"
                        : null;

  const canRunScan =
    Boolean(capabilities) &&
    !loading &&
    !scanning &&
    setupAction === null &&
    !gateBlockReason;

  const rookReady = Boolean(
    capabilities?.rookAvailable && capabilities?.rookIsolationEnforced,
  );

  const reviewTargetIds = useMemo(() => {
    const isReviewable = (item: SecurityFinding) =>
      item.origin === "scanner" && item.classification !== "resolved";
    const checked = findings
      .filter(
        (item) => isReviewable(item) && selectedForReview.includes(item.id),
      )
      .map((item) => item.id);
    if (checked.length > 0) return checked;
    return selectedFinding && isReviewable(selectedFinding)
      ? [selectedFinding.id]
      : [];
  }, [findings, selectedFinding, selectedForReview]);

  const reviewTargetKey = reviewTargetIds.join("\u0001");
  const reviewUsesFocusedFinding =
    reviewTargetIds.length > 0 &&
    !reviewTargetIds.some((id) => selectedForReview.includes(id));

  const approvedContext = useMemo(() => {
    if (!activeScan || activeScan.lifecycle !== "completed") return null;
    return buildApprovedReviewContext({
      scan: activeScan,
      findings,
      selectedFindingIds: reviewTargetIds,
      approvedSnippets,
    });
  }, [activeScan, approvedSnippets, findings, reviewTargetIds]);

  useEffect(() => {
    if (
      inspectorTab !== "review" ||
      browserPreview ||
      !project ||
      !activeScan ||
      activeScan.lifecycle !== "completed"
    ) {
      return;
    }
    const stagingKey = `${activeScan.scanId}\u0002${reviewTargetKey}`;
    if (stagedKeyRef.current === stagingKey) return;
    stagedKeyRef.current = stagingKey;
    const token = ++stagingTokenRef.current;
    const targetProjectId = project.id;
    const targets = findings.filter((item) =>
      reviewTargetIds.includes(item.id),
    );
    const readPaths = [
      ...new Set(
        targets.flatMap((item) =>
          item.path && item.startLine ? [item.path] : [],
        ),
      ),
    ];
    setContextLoading(true);
    setContextNotice(null);
    void Promise.allSettled(
      readPaths.map(async (path) => {
        const file = await service.readProjectFile(targetProjectId, path);
        return file.kind === "text" && typeof file.content === "string"
          ? ([path, file.content] as const)
          : null;
      }),
    ).then((results) => {
      if (token !== stagingTokenRef.current) return;
      const files = new Map<string, string>();
      const unreadable: string[] = [];
      results.forEach((result, index) => {
        if (result.status === "fulfilled" && result.value) {
          files.set(result.value[0], result.value[1]);
        } else {
          unreadable.push(readPaths[index]);
        }
      });
      setApprovedSnippets(
        planReviewSnippets({ targets, allFindings: findings, files }),
      );
      setContextNotice(
        unreadable.length > 0
          ? `Could not stage ${unreadable.join(", ")}. Those findings are validated from scanner metadata only.`
          : null,
      );
      setContextLoading(false);
    });
  }, [
    activeScan,
    browserPreview,
    findings,
    inspectorTab,
    project,
    reviewTargetIds,
    reviewTargetKey,
    service,
  ]);

  const hasActiveFilters = Boolean(
    normalizedQuery ||
      originFilter !== "all" ||
      classificationFilter !== "all" ||
      severityFilter !== "all" ||
      categoryFilter !== "all",
  );

  const visibleActionableIds = useMemo(
    () =>
      filteredFindings
        .filter((item) => item.classification !== "resolved")
        .map((item) => item.id),
    [filteredFindings],
  );

  const allVisibleSelected =
    visibleActionableIds.length > 0 &&
    visibleActionableIds.every((id) => selectedForReview.includes(id));
  const anyVisibleSelected = visibleActionableIds.some((id) =>
    selectedForReview.includes(id),
  );

  const remediationCounts = useMemo(
    () => countRemediationPresetMatches(findings, selectedForReview),
    [findings, selectedForReview],
  );

  const allWarnings = useMemo(() => {
    if (!activeScan) return [];
    return [...new Set([...activeScan.warnings, ...normalizationWarnings])];
  }, [activeScan, normalizationWarnings]);

  const totalScannerFindings = useMemo(
    () => findings.filter((item) => item.origin === "scanner").length,
    [findings],
  );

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

  async function handleRunScan(overrideScope?: SecurityScanScope) {
    const targetScope = overrideScope ?? scope;
    const blockedForOverride =
      !capabilities ||
      loading ||
      scanning ||
      setupAction !== null ||
      browserPreview ||
      !project ||
      !capabilities.platformSupported ||
      readyCheckCount !== 4 ||
      (targetScope !== "full" && !gitAvailable) ||
      (targetScope === "pull_request" && !prTargetRef.trim());
    if (!project || blockedForOverride) return;
    if (overrideScope && overrideScope !== scope) {
      setScope(overrideScope);
    }
    const targetProjectId = project.id;
    setScanning(true);
    setScanError(null);
    setExportNotice(null);
    try {
      const created = await service.startSecurityScan(
        targetProjectId,
        targetScope,
        targetScope === "pull_request"
          ? {
              prHeadRef: prHeadRef.trim() || "HEAD",
              prTargetRef: prTargetRef.trim(),
            }
          : undefined,
      );
      setScans((prev) => {
        const next = [
          created,
          ...prev.filter((item) => item.scanId !== created.scanId),
        ];
        setCachedScans(service, targetProjectId, next);
        return next;
      });
      selectScan(created.scanId, targetProjectId);
      setInspectorTab("detail");
    } catch (error) {
      setScanError(
        error instanceof Error ? error.message : "Security scan failed.",
      );
      const refreshed = await service
        .listSecurityScans(targetProjectId)
        .catch(() => null);
      if (refreshed) {
        setCachedScans(service, targetProjectId, refreshed);
        setScans(refreshed);
        if (refreshed[0]) {
          selectScan(refreshed[0].scanId, targetProjectId);
        }
      }
    } finally {
      setScanning(false);
    }
  }

  const activeProjectBatch =
    project &&
    securityBatch &&
    securityBatch.projectId === project.id &&
    securityBatch.status !== "re_scanned"
      ? securityBatch
      : null;

  const batchNeedsWorktreeApply = Boolean(
    activeProjectBatch &&
      activeProjectBatch.status === "settled" &&
      activeProjectBatch.target === "worktree" &&
      activeWorktree &&
      activeWorktree.path === activeProjectBatch.worktreePath,
  );

  function openRemediationModal(
    preset: SecurityRemediationPreset,
    singleFindingId: string | null = null,
  ) {
    if (
      !onLaunchRemediation ||
      !activeScan ||
      activeScan.lifecycle !== "completed"
    ) {
      return;
    }
    setRemediationModal({ preset, singleFindingId });
  }

  async function handleConsultFinding(
    finding: SecurityFinding,
    assessment: DeepReviewAssessment,
  ) {
    if (!onConsultFinding) return;
    setReviewError(null);
    try {
      await onConsultFinding(finding, assessment);
    } catch (error) {
      setReviewError(
        error instanceof Error ? error.message : "Could not consult Rook.",
      );
    }
  }

  async function handleVerifyAfterRemediation() {
    if (!activeProjectBatch || applyingWorktree || scanning) return;
    setScanError(null);
    if (batchNeedsWorktreeApply && onApplyRookWorktree) {
      setApplyingWorktree(true);
      try {
        await onApplyRookWorktree();
      } catch (error) {
        setScanError(
          error instanceof Error
            ? error.message
            : "Could not apply Rook worktree before re-scanning.",
        );
        setApplyingWorktree(false);
        return;
      } finally {
        setApplyingWorktree(false);
      }
    }
    const targetScope: SecurityScanScope = gitAvailable ? "changes" : "full";
    onMarkRemediationReScanned?.(activeProjectBatch.scanId);
    await handleRunScan(targetScope);
  }

  async function handleVerificationChange(
    findingId: string,
    verification: ReviewVerification,
  ) {
    await handleVerificationChanges([[findingId, verification]]);
  }

  async function handleVerificationChanges(
    changes: ReadonlyArray<readonly [string, ReviewVerification]>,
  ) {
    if (!project || !activeScan || changes.length === 0) return;
    const targetProjectId = project.id;
    const targetScanId = activeScan.scanId;
    const changed = new Map(changes);
    const nextOverrides: Record<string, string> = {
      ...activeScan.verificationOverrides,
    };
    for (const [findingId, verification] of changes) {
      nextOverrides[findingId] = verification;
    }
    const nextReviewFindings = activeScan.reviewFindings.map((item) => {
      if (typeof item !== "object" || item === null) return item;
      const id = (item as { id?: unknown }).id;
      if (typeof id === "string" && changed.has(id)) {
        return { ...item, verification: changed.get(id) };
      }
      return item;
    });
    setScans((prev) => {
      const next = prev.map((item) =>
        item.scanId === targetScanId
          ? {
              ...item,
              verificationOverrides: nextOverrides,
              reviewFindings: nextReviewFindings,
            }
          : item,
      );
      setCachedScans(service, targetProjectId, next);
      return next;
    });
    try {
      await service.saveSecurityReviewState(
        targetProjectId,
        targetScanId,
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

  async function handleRunDeepReview() {
    if (!project || !activeScan || !approvedContext || !rookReady) return;
    if (reviewTargetIds.length === 0) {
      setReviewError("Select at least one finding to validate.");
      return;
    }
    const targetProjectId = project.id;
    const targetScanId = activeScan.scanId;
    setReviewRunning(true);
    setReviewError(null);
    try {
      const result = await runIsolatedDeepReview({
        service,
        projectId: targetProjectId,
        scanId: targetScanId,
        targetFindingIds: reviewTargetIds,
        approvedContextPayload: approvedContext.payload,
      });
      const byFinding: Record<string, DeepReviewAssessment> = {};
      for (const item of result.assessments) {
        byFinding[item.findingId] = item;
      }
      setReviewSummary(result.summary);
      setReviewAssessments(byFinding);
      setCachedDeepReview(service, targetProjectId, targetScanId, {
        summary: result.summary,
        assessments: byFinding,
      });
      if (result.findings.length > 0) {
        const latestScan =
          scansRef.current.find((item) => item.scanId === targetScanId) ??
          activeScan;
        const nextReviewFindings = [
          ...latestScan.reviewFindings,
          ...result.findings,
        ];
        setScans((prev) => {
          const next = prev.map((item) =>
            item.scanId === targetScanId
              ? { ...item, reviewFindings: nextReviewFindings }
              : item,
          );
          setCachedScans(service, targetProjectId, next);
          return next;
        });
        await service.saveSecurityReviewState(
          targetProjectId,
          targetScanId,
          nextReviewFindings,
          latestScan.verificationOverrides,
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

  const pendingVerdictChanges = useMemo(() => {
    const changes: Array<readonly [string, ReviewVerification]> = [];
    for (const finding of findings) {
      const assessment = reviewAssessments[finding.id];
      if (
        finding.origin !== "scanner" ||
        !assessment ||
        assessment.confidence !== "high"
      ) {
        continue;
      }
      if (
        assessment.verdict === "confirmed_risk" &&
        finding.verification !== "reviewer_confirmed"
      ) {
        changes.push([finding.id, "reviewer_confirmed"]);
      } else if (
        assessment.verdict === "likely_false_positive" &&
        finding.verification !== "disputed"
      ) {
        changes.push([finding.id, "disputed"]);
      }
    }
    return changes;
  }, [findings, reviewAssessments]);

  const reviewTally = useMemo(() => {
    const tally: Record<DeepReviewVerdict, number> = {
      confirmed_risk: 0,
      likely_false_positive: 0,
      needs_context: 0,
    };
    for (const finding of findings) {
      const assessment = reviewAssessments[finding.id];
      if (assessment) tally[assessment.verdict] += 1;
    }
    return tally;
  }, [findings, reviewAssessments]);

  const reviewGroups = useMemo(() => {
    const groups = new Map<
      string,
      Array<{ finding: SecurityFinding; assessment: DeepReviewAssessment }>
    >();
    for (const finding of findings) {
      const assessment = reviewAssessments[finding.id];
      if (!assessment) continue;
      const key = finding.path ?? "Project-wide";
      const entries = groups.get(key) ?? [];
      entries.push({ finding, assessment });
      groups.set(key, entries);
    }
    return [...groups.entries()];
  }, [findings, reviewAssessments]);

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

  function toggleFindingSelection(findingId: string, checked: boolean) {
    setSelectedForReview((prev) =>
      checked
        ? [...new Set([...prev, findingId])]
        : prev.filter((id) => id !== findingId),
    );
  }

  function resetAllFilters() {
    setSearchQuery("");
    setOriginFilter("all");
    setClassificationFilter("all");
    setSeverityFilter("all");
    setCategoryFilter("all");
  }

  const runtimeLabel = browserPreview
    ? "PREVIEW MODE"
    : scanning
      ? "SCANNING"
      : scannerReady
        ? "READY"
        : loading && !capabilities
          ? "CHECKING"
          : "SETUP REQUIRED";

  const activeScopeMeta = SCOPE_OPTIONS.find((item) => item.id === scope);
  const selectedAssessment = selectedFinding
    ? reviewAssessments[selectedFinding.id]
    : undefined;
  const selectedAttachedSnippet = selectedFinding?.path
    ? approvedSnippets.find(
        (snippet) =>
          snippet.path === selectedFinding.path &&
          snippet.startLine <= (selectedFinding.startLine ?? 1) &&
          snippet.endLine >= (selectedFinding.startLine ?? 1),
      )
    : undefined;

  return (
    <section
      className="content-page security-page"
      aria-labelledby="screen-title"
    >
      <header className="security-command-bar">
        <div className="security-command-main">
          <div className="security-brand">
            <div className="security-brand-row">
              <span className="eyebrow">
                {project?.name ?? "LOCAL WORKSPACE"} // DEFENSE CONSOLE
              </span>
              <span
                className={`security-status-badge${scannerReady ? " is-ready" : scanning || (loading && !capabilities) ? " is-scanning" : " is-warn"}`}
                aria-live="polite"
              >
                <span className="security-state-lamp" aria-hidden="true" />
                {runtimeLabel}
              </span>
            </div>
            <h1 id="screen-title" className="security-title">
              Defense
            </h1>
          </div>

          {project && !browserPreview ? (
            <div
              className="security-scope-tabs"
              role="group"
              aria-label="Scan scope"
            >
              {SCOPE_OPTIONS.map((option) => {
                const gitMissing = option.id !== "full" && !gitAvailable;
                const isActive = scope === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    className={`security-scope-tab${isActive ? " is-active" : ""}`}
                    aria-pressed={isActive}
                    disabled={gitMissing || scanning}
                    title={
                      gitMissing
                        ? gitWorktreeUsable === false
                          ? `${option.title}: Git metadata is incomplete in this workspace`
                          : `${option.title}: requires a Git repository`
                        : option.description
                    }
                    onClick={() => setScope(option.id)}
                  >
                    <span className="security-scope-code">{option.code}</span>
                    <span>{option.shortTitle}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {project && !browserPreview ? (
            <div className="security-command-actions">
              <button
                type="button"
                className={`button button-quiet security-runtime-toggle${runtimeDrawerOpen ? " is-open" : ""}`}
                aria-expanded={runtimeDrawerOpen}
                onClick={() => setRuntimeDrawerOpen((open) => !open)}
              >
                <span
                  className={`security-engine-led${loading && !capabilities ? " is-checking" : scannerReady ? " is-ready" : ""}`}
                  aria-hidden="true"
                />
                <span>
                  Runtime{" "}
                  {loading && !capabilities ? "--/4" : `${readyCheckCount}/4`}
                </span>
              </button>
              <button
                type="button"
                className="button button-primary anime-cta-chamfer security-scan-cta"
                disabled={!canRunScan}
                title={
                  gateBlockReason ??
                  ctaBlockedHint ??
                  "Start isolated snapshot scan"
                }
                onClick={() => void handleRunScan()}
              >
                {scanning ? "Scanning…" : "Run scan ↗"}
              </button>
            </div>
          ) : null}
        </div>

        {project && !browserPreview && loading && !capabilities ? (
          <div className="security-command-footer is-checking" role="status">
            <span className="security-command-footer-copy">
              <span className="security-state-lamp" aria-hidden="true" />
              Verifying pinned Opengrep, Trivy, rules, and offline DB…
            </span>
            <span className="security-cta-reason is-checking">
              Checking runtimes…
            </span>
            <span className="security-command-sweep" aria-hidden="true" />
          </div>
        ) : project && !browserPreview && !scanning && ctaBlockedHint ? (
          <div className="security-command-footer is-blocked" role="status">
            <span className="security-command-footer-copy">
              RUN SCAN LOCKED //{" "}
              {gateBlockReason ?? "Resolve setup gate before scanning."}
            </span>
            <span className="security-cta-reason">{ctaBlockedHint}</span>
          </div>
        ) : null}
      </header>

      {project &&
      !browserPreview &&
      scope === "pull_request" &&
      gitAvailable ? (
        <div className="security-pr-bar">
          <span className="security-pr-label">PR DIFF TARGET</span>
          <label className="security-pr-field" htmlFor={`${baseId}-pr-target`}>
            <span>Target branch</span>
            <input
              id={`${baseId}-pr-target`}
              type="text"
              className={prNeedsTarget ? "is-missing" : undefined}
              list={`${baseId}-git-branches`}
              value={prTargetRef}
              placeholder="main"
              onChange={(event) => setPrTargetRef(event.target.value)}
            />
          </label>
          <span className="security-pr-arrow" aria-hidden="true">
            ←
          </span>
          <label className="security-pr-field" htmlFor={`${baseId}-pr-head`}>
            <span>Pinned PR head</span>
            <input
              id={`${baseId}-pr-head`}
              type="text"
              list={`${baseId}-git-branches`}
              value={prHeadRef}
              placeholder="HEAD"
              onChange={(event) => setPrHeadRef(event.target.value)}
            />
          </label>
          <datalist id={`${baseId}-git-branches`}>
            {(capabilities?.gitBranches ?? []).map((branch) => (
              <option key={branch} value={branch} />
            ))}
          </datalist>
        </div>
      ) : null}

      {project &&
      !browserPreview &&
      (runtimeDrawerOpen || (Boolean(capabilities) && !scannerReady)) ? (
        <div className="security-runtime-drawer" aria-live="polite">
          <EngineTile
            name="Opengrep 2.0.0"
            detail={
              loading ? "Checking…" : capabilityStatus(capabilities?.opengrep)
            }
            ready={readinessChecks.opengrep}
          />
          <EngineTile
            name="Trivy 0.76.2"
            detail={
              loading ? "Checking…" : capabilityStatus(capabilities?.trivy)
            }
            ready={readinessChecks.trivy}
          />
          <EngineTile
            name={
              loading
                ? "Laplace rules"
                : `Laplace rules (${capabilities?.rulesCount ?? 0})`
            }
            detail={
              loading
                ? "Checking…"
                : readinessChecks.rules
                  ? "Curated pack ready"
                  : "Pack missing"
            }
            ready={readinessChecks.rules}
          />
          <EngineTile
            name="Offline Vuln DB"
            detail={
              loading
                ? "Checking…"
                : readinessChecks.database
                  ? "Local DB present"
                  : "Not downloaded"
            }
            ready={readinessChecks.database}
          />
          <EngineTile
            name="Rook Isolation"
            detail={
              loading
                ? "Checking…"
                : rookReady
                  ? "Ask sandbox ready"
                  : (capabilities?.rookReason ?? "Unavailable")
            }
            ready={rookReady}
            accent="cyan"
          />
        </div>
      ) : null}

      {browserPreview || !project ? (
        <div className="empty-state anime-empty-panel security-empty-panel">
          <span className="security-empty-reticle" aria-hidden="true">
            ⌖
          </span>
          <span className="empty-state-index">
            {browserPreview ? "DESKTOP RUNTIME" : "WORKSPACE REQUIRED"}
          </span>
          <h2>
            {browserPreview
              ? "Open Defense in Laplace Desktop"
              : "Open a project to inspect"}
          </h2>
          <p>
            {browserPreview
              ? "Browser preview cannot inspect local workspaces or run offline scanners. No simulated findings are shown."
              : "Security reports are scoped per project. Opening this console never triggers an automatic scan or download."}
          </p>
        </div>
      ) : (
        <>
          {activeProjectBatch ? (
            <div
              className={`security-batch-banner is-${activeProjectBatch.status}`}
              role="status"
            >
              <div className="security-batch-banner-copy">
                <span className="security-batch-banner-code">
                  {activeProjectBatch.status === "running"
                    ? "ROOK FIXING"
                    : batchNeedsWorktreeApply
                      ? "FIX BATCH READY IN WORKTREE"
                      : "ROOK FIX BATCH FINISHED"}
                </span>
                <p>
                  {activeProjectBatch.status === "running"
                    ? `Editing ${activeProjectBatch.findingIds.length} finding${activeProjectBatch.findingIds.length === 1 ? "" : "s"} in ${activeProjectBatch.target} Build mode.`
                    : batchNeedsWorktreeApply
                      ? `Apply candidate worktree edits for ${activeProjectBatch.findingIds.length} finding${activeProjectBatch.findingIds.length === 1 ? "" : "s"} before re-scanning.`
                      : `Completed remediation batch for ${activeProjectBatch.findingIds.length} finding${activeProjectBatch.findingIds.length === 1 ? "" : "s"}. Re-scan to verify fixes.`}
                </p>
              </div>
              <div className="security-batch-banner-actions">
                {onFocusRook ? (
                  <button
                    type="button"
                    className="button button-quiet security-compact-btn"
                    onClick={onFocusRook}
                  >
                    {activeProjectBatch.status === "running"
                      ? "View live in Rook →"
                      : "Open Rook →"}
                  </button>
                ) : null}
                {activeProjectBatch.status === "settled" ? (
                  <button
                    type="button"
                    className="button button-primary anime-cta-chamfer security-compact-btn"
                    disabled={
                      applyingWorktree ||
                      scanning ||
                      !capabilities?.platformSupported ||
                      readyCheckCount !== 4
                    }
                    onClick={() => void handleVerifyAfterRemediation()}
                  >
                    {applyingWorktree
                      ? "Applying worktree…"
                      : batchNeedsWorktreeApply
                        ? "Apply Worktree & Re-scan ↗"
                        : "Verify with Re-scan ↗"}
                  </button>
                ) : null}
                {activeProjectBatch.status === "settled" &&
                onDismissRemediationBanner ? (
                  <button
                    type="button"
                    className="security-batch-dismiss"
                    aria-label="Dismiss remediation banner"
                    onClick={onDismissRemediationBanner}
                  >
                    ×
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {renderActionGate({
            setupError,
            capabilityError,
            scanError: activeScan?.lifecycle === "failed" ? null : scanError,
            gateBlockReason,
            capabilities,
            scannersMissing,
            setupAction,
            loading,
            onInstallScanners: () => void runSetup("scanners"),
            onDownloadDatabase: () => void runSetup("database"),
          })}

          {scanning ? (
            <div className="security-scan-progress" role="status">
              <div className="security-scan-progress-copy">
                <span className="security-state-lamp is-scanning" />
                <div>
                  <strong>
                    Scanning {activeScopeMeta?.title.toLowerCase()} snapshot…
                  </strong>
                  <p>
                    Running bounded offline Opengrep &amp; Trivy analysis on{" "}
                    <code>{project.path}</code>
                  </p>
                </div>
              </div>
              <div className="security-progress-track" aria-hidden="true">
                <span className="security-progress-bar" />
              </div>
            </div>
          ) : null}

          {!activeScan ? (
            !scanning ? (
              <div className="security-zero-scan">
                <div className="security-zero-head">
                  <span className="security-empty-reticle" aria-hidden="true">
                    ⌖
                  </span>
                  <div>
                    <span className="eyebrow">
                      {scans.length === 0
                        ? "01 / READY FOR BASELINE"
                        : `01 / STANDBY · ${scans.length} SAVED RUN${scans.length === 1 ? "" : "S"}`}
                    </span>
                    <h2>
                      {scans.length === 0
                        ? `No scans recorded for ${project.name}`
                        : `Ready to scan ${project.name}`}
                    </h2>
                    <p>
                      Selected scope: <strong>{activeScopeMeta?.title}</strong>{" "}
                      — {activeScopeMeta?.description}
                    </p>
                  </div>
                  {canRunScan ? (
                    <button
                      type="button"
                      className="button button-primary anime-cta-chamfer"
                      onClick={() => void handleRunScan()}
                    >
                      Run scan ↗
                    </button>
                  ) : null}
                </div>
                <div className="security-zero-pillars">
                  <div className="security-zero-pillar">
                    <span>01 BOUNDED SNAPSHOT</span>
                    <p>
                      Scans saved files only; excludes Git-ignored output,
                      symlinks, submodules, and oversized assets.
                    </p>
                  </div>
                  <div className="security-zero-pillar">
                    <span>02 OFFLINE ENGINES</span>
                    <p>
                      Opengrep SAST + Trivy lockfiles, redacted secrets, and
                      configs run offline with zero upload.
                    </p>
                  </div>
                  <div className="security-zero-pillar is-rook">
                    <span>03 ISOLATED ROOK REVIEW</span>
                    <p>
                      Optional AI triage runs in an isolated empty directory
                      receiving only the findings and excerpts you approve.
                    </p>
                  </div>
                </div>
                {scans.length > 0 ? (
                  <div className="security-recent-runs">
                    <div className="security-recent-runs-head">
                      <span className="security-field-label">
                        SAVED SCAN HISTORY ({scans.length})
                      </span>
                      <button
                        type="button"
                        className="security-text-action"
                        onClick={() => selectScan(scans[0].scanId)}
                      >
                        Open latest report →
                      </button>
                    </div>
                    <ul className="security-recent-runs-list">
                      {scans.slice(0, 5).map((item) => (
                        <li key={item.scanId} className="security-recent-run">
                          <button
                            type="button"
                            className="security-recent-run-btn"
                            onClick={() => selectScan(item.scanId)}
                          >
                            <span className="security-tag">
                              {formatScopeLabel(item.scope)}
                            </span>
                            <span
                              className={`security-tag${item.lifecycle === "completed" ? " is-class-resolved" : " is-verify-disputed"}`}
                            >
                              {item.lifecycle.toUpperCase()}
                            </span>
                            <span className="security-recent-run-meta">
                              {new Date(item.completedAt).toLocaleString()} ·{" "}
                              {item.fileCount} files
                            </span>
                            <span className="security-recent-run-open">
                              Open →
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null
          ) : (
            <div className="security-results-shell">
              <div className="security-telemetry-bar">
                <div className="security-history-wrap">
                  <button
                    type="button"
                    className="button button-quiet security-compact-btn"
                    onClick={() => selectScan(null)}
                  >
                    ← Initial
                  </button>
                  <label
                    htmlFor={`${baseId}-history`}
                    className="security-field-label"
                  >
                    RUN
                  </label>
                  <select
                    id={`${baseId}-history`}
                    aria-label="Scan history"
                    className="security-select"
                    value={activeScan?.scanId ?? ""}
                    onChange={(event) => selectScan(event.target.value)}
                  >
                    {scans.map((item) => (
                      <option key={item.scanId} value={item.scanId}>
                        {formatScopeLabel(item.scope)} · {item.lifecycle} ·{" "}
                        {new Date(item.completedAt).toLocaleString()} (
                        {item.fileCount} files)
                      </option>
                    ))}
                  </select>
                </div>

                {activeScan && activeScan.lifecycle === "completed" ? (
                  <>
                    <div className="security-coverage-chips">
                      <span className="security-chip">
                        {activeScan.fileCount} files ·{" "}
                        {formatBytes(activeScan.totalBytes)}
                        {activeScan.baselineFileCount > 0
                          ? ` (${activeScan.baselineFileCount} baseline)`
                          : ""}
                      </span>
                      <span className="security-chip is-mono">
                        {activeScan.baselineRef
                          ? `${shortRef(activeScan.baselineRef)} → ${shortRef(activeScan.targetRef)}`
                          : shortRef(activeScan.targetRef)}
                      </span>
                      <span
                        className="security-chip is-mono"
                        title="Snapshot SHA-256 prefix"
                      >
                        #{activeScan.snapshotDigest.slice(0, 10) || "n/a"}
                      </span>
                      <span className="security-chip">
                        LGPL-2.1
                        {capabilities?.opengrepLicenseAvailable ? " ✓" : ""} ·
                        Apache-2.0
                        {capabilities?.trivyLicenseAvailable ? " ✓" : ""}
                      </span>
                      {allWarnings.length > 0 ? (
                        <button
                          type="button"
                          className={`security-chip security-warning-chip${warningsExpanded ? " is-active" : ""}`}
                          aria-expanded={warningsExpanded}
                          onClick={() => setWarningsExpanded((v) => !v)}
                        >
                          ! {allWarnings.length} notice
                          {allWarnings.length === 1 ? "" : "s"}
                        </button>
                      ) : null}
                    </div>

                    <div className="security-export-actions">
                      <button
                        type="button"
                        className="button button-quiet security-compact-btn"
                        onClick={handleExportJson}
                      >
                        Export JSON
                      </button>
                      <button
                        type="button"
                        className="button button-quiet security-compact-btn"
                        onClick={() => void handleCopyMarkdown()}
                      >
                        Copy Markdown
                      </button>
                    </div>
                  </>
                ) : null}
              </div>

              {warningsExpanded && allWarnings.length > 0 ? (
                <ul className="security-warnings-drawer">
                  {allWarnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}

              {exportNotice ? (
                <p className="security-export-notice" role="status">
                  {exportNotice}
                </p>
              ) : null}

              {activeScan?.lifecycle === "failed" ? (
                <div className="security-gate-card is-error" role="status">
                  <span className="security-gate-mark" aria-hidden="true">
                    !
                  </span>
                  <div className="security-gate-body">
                    <strong>
                      {formatScopeLabel(activeScan.scope)} scan failed
                    </strong>
                    <p>
                      {activeScan.errorMessage ??
                        "The scan did not complete within safe limits."}
                    </p>
                  </div>
                </div>
              ) : activeScan ? (
                <>
                  <div className="security-kpi-filter-row">
                    <div
                      className="security-severity-strip"
                      role="group"
                      aria-label="Filter by severity"
                    >
                      <button
                        type="button"
                        className={`security-sev-pill${severityFilter === "all" && classificationFilter === "all" ? " is-active" : ""}`}
                        onClick={() => {
                          setSeverityFilter("all");
                          setClassificationFilter("all");
                        }}
                      >
                        <span>All</span>
                        <strong>{totalScannerFindings}</strong>
                      </button>
                      {SEVERITY_PILLS.map((pill) => {
                        const count = summary.scanner.severityCounts[pill.id];
                        const active = severityFilter === pill.id;
                        return (
                          <button
                            key={pill.id}
                            type="button"
                            className={`security-sev-pill is-${pill.id}${active ? " is-active" : ""}`}
                            aria-pressed={active}
                            onClick={() =>
                              setSeverityFilter((prev) =>
                                prev === pill.id ? "all" : pill.id,
                              )
                            }
                          >
                            <span>{pill.label}</span>
                            <strong>{count}</strong>
                          </button>
                        );
                      })}
                      {(activeScan.scope !== "full" ||
                        summary.scanner.introducedCount > 0) && (
                        <button
                          type="button"
                          className={`security-sev-pill is-introduced${classificationFilter === "introduced" ? " is-active" : ""}`}
                          aria-pressed={classificationFilter === "introduced"}
                          onClick={() =>
                            setClassificationFilter((prev) =>
                              prev === "introduced" ? "all" : "introduced",
                            )
                          }
                        >
                          <span>Introduced</span>
                          <strong>{summary.scanner.introducedCount}</strong>
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      className={`security-rook-kpi${inspectorTab === "review" ? " is-active" : ""}`}
                      onClick={() => setInspectorTab("review")}
                    >
                      <span className="security-rook-kpi-head">
                        <span aria-hidden="true">◈</span> ROOK REVIEW
                      </span>
                      <strong>
                        {summary.rook.confirmedCount} confirmed ·{" "}
                        {summary.rook.unverifiedCount} pending
                      </strong>
                    </button>
                  </div>

                  <div className="security-filter-toolbar">
                    <div className="security-search-wrap">
                      <label
                        htmlFor={`${baseId}-search`}
                        className="visually-hidden"
                      >
                        Search findings
                      </label>
                      <input
                        id={`${baseId}-search`}
                        type="search"
                        className="security-search-input"
                        placeholder="Filter by file, rule, CVE, or package…"
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                      />
                    </div>
                    <select
                      aria-label="Filter by origin"
                      className="security-select"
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
                      className="security-select"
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
                      aria-label="Filter by category"
                      className="security-select"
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
                    {hasActiveFilters ? (
                      <button
                        type="button"
                        className="button button-quiet security-compact-btn"
                        onClick={resetAllFilters}
                      >
                        Reset
                      </button>
                    ) : null}
                  </div>

                  <div className="security-split-workbench">
                    <div className="security-queue-pane">
                      <div className="security-queue-head">
                        <div className="security-queue-head-top">
                          <span>
                            {filteredFindings.length} of {findings.length}{" "}
                            finding
                            {findings.length === 1 ? "" : "s"}
                          </span>
                          {visibleActionableIds.length > 0 ? (
                            <div className="security-queue-select-actions">
                              <button
                                type="button"
                                className="security-text-action"
                                disabled={allVisibleSelected}
                                onClick={() =>
                                  setSelectedForReview((prev) => [
                                    ...new Set([
                                      ...prev,
                                      ...visibleActionableIds,
                                    ]),
                                  ])
                                }
                              >
                                Select all
                              </button>
                              <button
                                type="button"
                                className="security-text-action"
                                disabled={!anyVisibleSelected}
                                onClick={() =>
                                  setSelectedForReview((prev) =>
                                    prev.filter(
                                      (id) =>
                                        !visibleActionableIds.includes(id),
                                    ),
                                  )
                                }
                              >
                                Unselect all
                              </button>
                            </div>
                          ) : null}
                        </div>

                        {activeScan.lifecycle === "completed" &&
                        findings.length > 0 ? (
                          <div
                            className="security-fix-bar"
                            role="group"
                            aria-label="Fix findings with Rook"
                          >
                            <span className="security-fix-bar-label">
                              FIX WITH ROOK
                            </span>
                            <div className="security-fix-bar-actions">
                              <button
                                type="button"
                                className="security-fix-btn"
                                disabled={
                                  !onLaunchRemediation ||
                                  remediationCounts.selectedCount === 0
                                }
                                onClick={() => openRemediationModal("selected")}
                              >
                                Selected ({remediationCounts.selectedCount})
                              </button>
                              <button
                                type="button"
                                className="security-fix-btn"
                                disabled={
                                  !onLaunchRemediation ||
                                  remediationCounts.confirmedCount === 0
                                }
                                onClick={() =>
                                  openRemediationModal("confirmed")
                                }
                              >
                                Confirmed ({remediationCounts.confirmedCount})
                              </button>
                              <button
                                type="button"
                                className="security-fix-btn is-primary"
                                disabled={
                                  !onLaunchRemediation ||
                                  remediationCounts.allCount === 0
                                }
                                onClick={() => openRemediationModal("all")}
                              >
                                Fix All ({remediationCounts.allCount})
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>

                      {filteredFindings.length === 0 ? (
                        <div className="security-empty-findings">
                          <strong>
                            {findings.length === 0
                              ? "No findings detected in verified coverage"
                              : "No findings match the current filters"}
                          </strong>
                          <p>
                            {findings.length === 0
                              ? "Opengrep and offline Trivy completed with zero matches across the scanned snapshot."
                              : "Clear search text or reset filters to see the full report."}
                          </p>
                          {hasActiveFilters ? (
                            <button
                              type="button"
                              className="button button-quiet security-compact-btn"
                              onClick={resetAllFilters}
                            >
                              Reset filters
                            </button>
                          ) : null}
                        </div>
                      ) : (
                        <ul className="security-queue-list">
                          {filteredFindings.map((finding) => {
                            const isActive = selectedFinding?.id === finding.id;
                            const isChecked = selectedForReview.includes(
                              finding.id,
                            );
                            const locationText = formatLocation(finding);
                            return (
                              <li
                                key={finding.id}
                                className={`security-queue-item is-sev-${finding.severity}${isActive ? " is-selected" : ""}`}
                              >
                                <div className="security-queue-row-top">
                                  <button
                                    type="button"
                                    className="security-queue-select-btn"
                                    aria-current={isActive ? "true" : undefined}
                                    onClick={() => {
                                      setSelectedFindingId(finding.id);
                                      setInspectorTab("detail");
                                    }}
                                  >
                                    <span className="security-queue-badges">
                                      <span
                                        className={`security-sev-badge is-${finding.severity}`}
                                      >
                                        {finding.severity.toUpperCase()}
                                      </span>
                                      <span className="security-tag">
                                        {finding.origin === "rook_review"
                                          ? "ROOK"
                                          : finding.engine.toUpperCase()}
                                      </span>
                                      {finding.classification !== "existing" ? (
                                        <span
                                          className={`security-tag is-class-${finding.classification}`}
                                        >
                                          {finding.classification.toUpperCase()}
                                        </span>
                                      ) : null}
                                      {finding.verification !==
                                      "scanner_reported" ? (
                                        <span
                                          className={`security-tag is-verify-${finding.verification}`}
                                        >
                                          {formatVerification(
                                            finding.verification,
                                          )}
                                        </span>
                                      ) : null}
                                      {reviewAssessments[finding.id] ? (
                                        <span
                                          className={`security-tag is-verdict-${reviewAssessments[finding.id].verdict}`}
                                        >
                                          {
                                            VERDICT_META[
                                              reviewAssessments[finding.id]
                                                .verdict
                                            ].tag
                                          }
                                        </span>
                                      ) : null}
                                    </span>
                                    <span className="security-queue-title">
                                      {finding.title}
                                    </span>
                                    <span className="security-queue-meta">
                                      {locationText}
                                    </span>
                                  </button>

                                  {finding.classification !== "resolved" ? (
                                    <label
                                      className="security-queue-check"
                                      title="Select for Deep Review or Rook Fix"
                                    >
                                      <input
                                        type="checkbox"
                                        aria-label={`Select ${finding.title}`}
                                        checked={isChecked}
                                        onChange={(event) =>
                                          toggleFindingSelection(
                                            finding.id,
                                            event.target.checked,
                                          )
                                        }
                                      />
                                    </label>
                                  ) : null}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    <aside
                      className="security-inspector-pane"
                      aria-label="Security inspector"
                    >
                      <div
                        className="security-inspector-tabs"
                        role="tablist"
                        aria-label="Inspector sections"
                      >
                        <button
                          type="button"
                          role="tab"
                          id={`${baseId}-tab-detail`}
                          aria-selected={inspectorTab === "detail"}
                          aria-controls={`${baseId}-panel-detail`}
                          className={`security-inspector-tab${inspectorTab === "detail" ? " is-active" : ""}`}
                          onClick={() => setInspectorTab("detail")}
                        >
                          Finding detail
                        </button>
                        <button
                          type="button"
                          role="tab"
                          id={`${baseId}-tab-review`}
                          aria-selected={inspectorTab === "review"}
                          aria-controls={`${baseId}-panel-review`}
                          className={`security-inspector-tab is-rook${inspectorTab === "review" ? " is-active" : ""}`}
                          onClick={() => setInspectorTab("review")}
                        >
                          <span>Deep Review</span>
                          <span className="security-tab-pill">
                            {selectedForReview.length}
                          </span>
                        </button>
                      </div>

                      {inspectorTab === "detail" ? (
                        <div
                          id={`${baseId}-panel-detail`}
                          role="tabpanel"
                          aria-labelledby={`${baseId}-tab-detail`}
                          className="security-inspector-body"
                        >
                          {selectedFinding ? (
                            <>
                              <div className="security-detail-head">
                                <div className="security-finding-badges">
                                  <span
                                    className={`security-sev-badge is-${selectedFinding.severity}`}
                                  >
                                    {selectedFinding.severity.toUpperCase()}
                                  </span>
                                  <span className="security-tag">
                                    {selectedFinding.origin === "rook_review"
                                      ? "ROOK REVIEW"
                                      : selectedFinding.engine.toUpperCase()}
                                  </span>
                                  <span
                                    className={`security-tag is-class-${selectedFinding.classification}`}
                                  >
                                    {selectedFinding.classification.toUpperCase()}
                                  </span>
                                  <span
                                    className={`security-tag is-verify-${selectedFinding.verification}`}
                                  >
                                    {formatVerification(
                                      selectedFinding.verification,
                                    )}
                                  </span>
                                </div>
                                <h2 className="security-detail-title">
                                  {selectedFinding.title}
                                </h2>
                              </div>

                              <dl className="security-detail-grid">
                                <div>
                                  <dt>RULE</dt>
                                  <dd>{selectedFinding.ruleId}</dd>
                                </div>
                                <div>
                                  <dt>CATEGORY</dt>
                                  <dd>{selectedFinding.category}</dd>
                                </div>
                                {selectedFinding.path ? (
                                  <div className="is-wide">
                                    <dt>LOCATION</dt>
                                    <dd>
                                      {selectedFinding.path}
                                      {selectedFinding.startLine
                                        ? `:${selectedFinding.startLine}`
                                        : ""}
                                      {selectedFinding.endLine &&
                                      selectedFinding.endLine !==
                                        selectedFinding.startLine
                                        ? `-${selectedFinding.endLine}`
                                        : ""}
                                    </dd>
                                  </div>
                                ) : null}
                                {selectedFinding.package ? (
                                  <div className="is-wide">
                                    <dt>PACKAGE</dt>
                                    <dd>
                                      {selectedFinding.package.name}
                                      {selectedFinding.package.installedVersion
                                        ? `@${selectedFinding.package.installedVersion}`
                                        : ""}
                                      {selectedFinding.package.fixedVersion
                                        ? ` → fix ${selectedFinding.package.fixedVersion}`
                                        : ""}
                                    </dd>
                                  </div>
                                ) : null}
                                {selectedFinding.cve ? (
                                  <div>
                                    <dt>ADVISORY</dt>
                                    <dd>{selectedFinding.cve}</dd>
                                  </div>
                                ) : null}
                                {selectedFinding.cvss ? (
                                  <div>
                                    <dt>CVSS</dt>
                                    <dd>
                                      {selectedFinding.cvss.score.toFixed(1)} (
                                      {selectedFinding.cvss.source ?? "n/a"})
                                    </dd>
                                  </div>
                                ) : null}
                              </dl>

                              {selectedFinding.secretRedacted ? (
                                <div className="security-redacted-note">
                                  <strong>Secret value redacted</strong>
                                  <p>
                                    Matched secret contents stay out of report
                                    exports and Rook context.
                                  </p>
                                </div>
                              ) : null}

                              {selectedFinding.rationale ? (
                                <div className="security-finding-assessment">
                                  <strong>Rook review rationale</strong>
                                  <p>{selectedFinding.rationale}</p>
                                </div>
                              ) : null}

                              {selectedAssessment ? (
                                <VerdictNote assessment={selectedAssessment} />
                              ) : null}

                              <div className="security-detail-section">
                                <span className="security-field-label">
                                  DEVELOPER VERIFICATION
                                </span>
                                <div
                                  className="security-verify-group"
                                  role="group"
                                  aria-label="Finding verification status"
                                >
                                  <button
                                    type="button"
                                    className={`security-verify-btn${selectedFinding.verification === "reviewer_confirmed" ? " is-active is-confirm" : ""}`}
                                    aria-pressed={
                                      selectedFinding.verification ===
                                      "reviewer_confirmed"
                                    }
                                    onClick={() =>
                                      void handleVerificationChange(
                                        selectedFinding.id,
                                        "reviewer_confirmed",
                                      )
                                    }
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    className={`security-verify-btn${selectedFinding.verification === "disputed" ? " is-active is-dispute" : ""}`}
                                    aria-pressed={
                                      selectedFinding.verification ===
                                      "disputed"
                                    }
                                    onClick={() =>
                                      void handleVerificationChange(
                                        selectedFinding.id,
                                        "disputed",
                                      )
                                    }
                                  >
                                    Dispute
                                  </button>
                                  <button
                                    type="button"
                                    className="security-verify-btn"
                                    onClick={() =>
                                      void handleVerificationChange(
                                        selectedFinding.id,
                                        selectedFinding.origin === "rook_review"
                                          ? "needs_review"
                                          : "scanner_reported",
                                      )
                                    }
                                  >
                                    Reset
                                  </button>
                                </div>
                                {selectedFinding.classification !==
                                  "resolved" && onLaunchRemediation ? (
                                  <button
                                    type="button"
                                    className="button button-quiet security-compact-btn security-detail-fix-cta"
                                    onClick={() =>
                                      openRemediationModal(
                                        "single",
                                        selectedFinding.id,
                                      )
                                    }
                                  >
                                    Fix this finding with Rook ↗
                                  </button>
                                ) : null}
                              </div>

                              {selectedFinding.origin === "scanner" ? (
                                <div className="security-detail-section">
                                  <span className="security-field-label">
                                    ROOK VALIDATION
                                  </span>
                                  <div className="security-detail-review-actions">
                                    <label className="security-review-checkbox">
                                      <input
                                        type="checkbox"
                                        checked={selectedForReview.includes(
                                          selectedFinding.id,
                                        )}
                                        onChange={(event) =>
                                          toggleFindingSelection(
                                            selectedFinding.id,
                                            event.target.checked,
                                          )
                                        }
                                      />
                                      <span>Include in Deep Review</span>
                                    </label>
                                    {selectedFinding.classification !==
                                    "resolved" ? (
                                      <button
                                        type="button"
                                        className="button button-quiet security-compact-btn"
                                        onClick={() => {
                                          setSelectedForReview([
                                            selectedFinding.id,
                                          ]);
                                          setInspectorTab("review");
                                        }}
                                      >
                                        Validate this finding with Rook ↗
                                      </button>
                                    ) : null}
                                  </div>
                                  <p className="security-context-status">
                                    {selectedFinding.secretRedacted
                                      ? "Secret value masked. Rook sees surrounding code only."
                                      : selectedAttachedSnippet
                                        ? `Code staged: lines ${selectedAttachedSnippet.startLine}-${selectedAttachedSnippet.endLine}`
                                        : selectedFinding.path &&
                                            selectedFinding.startLine
                                          ? "Code is staged automatically when Deep Review targets this finding."
                                          : "Metadata only: no source excerpt for this finding."}
                                  </p>
                                  {selectedAttachedSnippet ? (
                                    <pre className="security-context-preview">
                                      {`// ${selectedAttachedSnippet.path}:${selectedAttachedSnippet.startLine}-${selectedAttachedSnippet.endLine}\n${selectedAttachedSnippet.excerpt}`}
                                    </pre>
                                  ) : null}
                                </div>
                              ) : null}
                            </>
                          ) : (
                            <div className="security-inspector-empty">
                              <strong>Select a finding to inspect</strong>
                              <p>
                                Review evidence, verify findings, or prepare
                                snippets for isolated Deep Review.
                              </p>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div
                          id={`${baseId}-panel-review`}
                          role="tabpanel"
                          aria-labelledby={`${baseId}-tab-review`}
                          className="security-inspector-body"
                        >
                          <div className="security-review-head">
                            <div>
                              <span className="security-field-label is-cyan">
                                ISOLATED AI VERIFICATION
                              </span>
                              <h2>Deep Review with Rook</h2>
                            </div>
                            <span
                              className="security-rook-mark"
                              aria-hidden="true"
                            >
                              R
                            </span>
                          </div>

                          <p className="security-review-copy">
                            Rook checks each targeted finding against its staged
                            code and returns one verdict per finding. Nothing in
                            your project is changed.
                          </p>

                          <div
                            className={`security-review-locked${rookReady ? " is-verified" : ""}`}
                          >
                            <span
                              className="security-lock-glyph"
                              aria-hidden="true"
                            >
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
                                  ? "Ephemeral Ask mode in an isolated empty directory; no shell, edit, or workspace reads."
                                  : (capabilities?.rookReason ??
                                    "Configure a Rook runtime in Settings before running Deep Review.")}
                              </p>
                            </div>
                          </div>

                          <div className="security-review-controls">
                            <div className="security-review-stats">
                              <span>
                                {reviewTargetIds.length} target
                                {reviewTargetIds.length === 1 ? "" : "s"} ·{" "}
                                {approvedSnippets.length} excerpt
                                {approvedSnippets.length === 1 ? "" : "s"}
                              </span>
                              <button
                                type="button"
                                className="security-text-action"
                                onClick={() =>
                                  setShowContextPreview((value) => !value)
                                }
                              >
                                {showContextPreview
                                  ? "Hide payload"
                                  : "Preview context"}
                              </button>
                            </div>

                            <p
                              className="security-context-status"
                              role="status"
                            >
                              {reviewTargetIds.length === 0
                                ? "Check findings in the queue, or select one to validate."
                                : contextLoading
                                  ? "Staging code for the selected findings…"
                                  : reviewUsesFocusedFinding
                                    ? "No findings checked. Rook will validate the focused finding."
                                    : "Rook will validate the checked findings."}
                              {!contextLoading && contextNotice
                                ? ` ${contextNotice}`
                                : ""}
                            </p>

                            {approvedSnippets.length > 0 ? (
                              <div className="security-snippet-chips">
                                {approvedSnippets.map((snippet) => (
                                  <span
                                    key={`${snippet.path}:${snippet.startLine}`}
                                    className="security-snippet-chip"
                                  >
                                    {snippet.path}:{snippet.startLine}-
                                    {snippet.endLine}
                                    <button
                                      type="button"
                                      aria-label={`Remove ${snippet.path} excerpt`}
                                      onClick={() =>
                                        setApprovedSnippets((prev) =>
                                          prev.filter(
                                            (item) =>
                                              !(
                                                item.path === snippet.path &&
                                                item.startLine ===
                                                  snippet.startLine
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
                              <p
                                className="security-review-error"
                                role="status"
                              >
                                {reviewError}
                              </p>
                            ) : null}

                            {reviewSummary ? (
                              <div className="security-review-summary">
                                <strong>Latest Deep Review</strong>
                                <p>{reviewSummary}</p>
                                <div
                                  className="security-verdict-tally"
                                  aria-label="Verdict tally"
                                >
                                  <span className="is-verdict-confirmed_risk">
                                    {reviewTally.confirmed_risk} validated
                                  </span>
                                  <span className="is-verdict-likely_false_positive">
                                    {reviewTally.likely_false_positive} false
                                    positive?
                                  </span>
                                  <span className="is-verdict-needs_context">
                                    {reviewTally.needs_context} needs info
                                  </span>
                                </div>
                                <div className="security-review-summary-actions">
                                  {pendingVerdictChanges.length > 0 ? (
                                    <button
                                      type="button"
                                      className="security-text-action"
                                      onClick={() =>
                                        void handleVerificationChanges(
                                          pendingVerdictChanges,
                                        )
                                      }
                                    >
                                      Apply {pendingVerdictChanges.length}{" "}
                                      high-confidence verdict
                                      {pendingVerdictChanges.length === 1
                                        ? ""
                                        : "s"}{" "}
                                      ↗
                                    </button>
                                  ) : null}
                                  {summary.rook.unverifiedCount +
                                    summary.rook.confirmedCount >
                                  0 ? (
                                    <>
                                      <button
                                        type="button"
                                        className="security-text-action"
                                        onClick={() =>
                                          setOriginFilter("rook_review")
                                        }
                                      >
                                        Filter Rook concerns →
                                      </button>
                                      {onLaunchRemediation &&
                                      remediationCounts.allCount > 0 ? (
                                        <button
                                          type="button"
                                          className="security-text-action"
                                          onClick={() =>
                                            openRemediationModal(
                                              remediationCounts.confirmedCount >
                                                0
                                                ? "confirmed"
                                                : "all",
                                            )
                                          }
                                        >
                                          Fix confirmed & Rook concerns ↗
                                        </button>
                                      ) : null}
                                    </>
                                  ) : null}
                                </div>
                              </div>
                            ) : null}

                            {reviewGroups.length > 0 ? (
                              <div className="security-verdict-list">
                                {reviewGroups.map(([path, entries]) => (
                                  <section
                                    key={path}
                                    className="security-verdict-group"
                                  >
                                    <span className="security-field-label">
                                      {path}
                                    </span>
                                    {entries.map(({ finding, assessment }) => (
                                      <article
                                        key={finding.id}
                                        className={`security-verdict-card is-${assessment.verdict}`}
                                      >
                                        <button
                                          type="button"
                                          className="security-verdict-jump"
                                          aria-label={`Open ${finding.title}`}
                                          onClick={() => {
                                            setSelectedFindingId(finding.id);
                                            setInspectorTab("detail");
                                          }}
                                        >
                                          <span
                                            className={`security-tag is-verdict-${assessment.verdict}`}
                                          >
                                            {
                                              VERDICT_META[assessment.verdict]
                                                .tag
                                            }
                                          </span>
                                          <strong>{finding.title}</strong>
                                          {finding.startLine ? (
                                            <span className="security-verdict-line">
                                              L{finding.startLine}
                                            </span>
                                          ) : null}
                                        </button>
                                        <p className="security-verdict-headline">
                                          {assessment.headline}
                                        </p>
                                        <p>{assessment.rationale}</p>
                                        <p className="security-verdict-next">
                                          Next: {assessment.nextStep}
                                        </p>
                                        <div className="security-verdict-actions">
                                          <button
                                            type="button"
                                            className={`security-verify-btn${finding.verification === "reviewer_confirmed" ? " is-active is-confirm" : ""}`}
                                            aria-pressed={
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
                                            className={`security-verify-btn${finding.verification === "disputed" ? " is-active is-dispute" : ""}`}
                                            aria-pressed={
                                              finding.verification ===
                                              "disputed"
                                            }
                                            onClick={() =>
                                              void handleVerificationChange(
                                                finding.id,
                                                "disputed",
                                              )
                                            }
                                          >
                                            Dispute
                                          </button>
                                          {assessment.verdict ===
                                            "confirmed_risk" &&
                                          finding.classification !==
                                            "resolved" &&
                                          onLaunchRemediation ? (
                                            <button
                                              type="button"
                                              className="security-text-action"
                                              onClick={() =>
                                                openRemediationModal(
                                                  "single",
                                                  finding.id,
                                                )
                                              }
                                            >
                                              Fix with Rook ↗
                                            </button>
                                          ) : null}
                                          {onConsultFinding ? (
                                            <button
                                              type="button"
                                              className="security-text-action"
                                              disabled={rookBusy}
                                              onClick={() =>
                                                void handleConsultFinding(
                                                  finding,
                                                  assessment,
                                                )
                                              }
                                            >
                                              Consult Rook ↗
                                            </button>
                                          ) : null}
                                        </div>
                                      </article>
                                    ))}
                                  </section>
                                ))}
                              </div>
                            ) : null}
                          </div>

                          <button
                            type="button"
                            className="button anime-cta-chamfer security-deep-cta"
                            disabled={
                              !rookReady ||
                              activeScan.lifecycle !== "completed" ||
                              reviewRunning ||
                              contextLoading ||
                              reviewTargetIds.length === 0
                            }
                            onClick={() => void handleRunDeepReview()}
                          >
                            {reviewRunning
                              ? "Running isolated Deep Review…"
                              : "Approve & run Deep Review ↗"}
                          </button>
                        </div>
                      )}
                    </aside>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </>
      )}

      {remediationModal && activeScan && onLaunchRemediation ? (
        <SecurityRemediationModal
          open
          initialPreset={remediationModal.preset}
          singleFindingId={remediationModal.singleFindingId}
          scan={activeScan}
          findings={findings}
          selectedIds={selectedForReview}
          assessments={reviewAssessments}
          canUseWorktree={gitAvailable}
          workspaceTrusted={workspaceTrusted}
          rookBusy={rookBusy}
          onClose={() => setRemediationModal(null)}
          onLaunch={onLaunchRemediation}
        />
      ) : null}

      <footer className="security-disclaimer">
        <span>DETECTION IS NOT CERTIFICATION</span>
        <p>
          No findings means none were detected within verified coverage—not that
          the project is secure.
        </p>
      </footer>
    </section>
  );
}

function renderActionGate(input: {
  setupError: string | null;
  capabilityError: string | null;
  scanError: string | null;
  gateBlockReason: string | null;
  capabilities: SecurityCapabilities | null;
  scannersMissing: boolean;
  setupAction: "scanners" | "database" | null;
  loading: boolean;
  onInstallScanners: () => void;
  onDownloadDatabase: () => void;
}) {
  const {
    setupError,
    capabilityError,
    scanError,
    gateBlockReason,
    capabilities,
    scannersMissing,
    setupAction,
    loading,
    onInstallScanners,
    onDownloadDatabase,
  } = input;

  if (!setupError && !capabilityError && !scanError && !gateBlockReason) {
    return null;
  }

  let tone: "warn" | "setup" | "error" = "warn";
  let title = "Scan gate closed";
  let description = gateBlockReason ?? "";
  let footnote: string | null = null;
  let actionLabel: string | null = null;
  let onAction: (() => void) | null = null;

  if (setupError || capabilityError) {
    tone = "error";
    title = "Security setup failed";
    description = setupError ?? capabilityError ?? "";
  } else if (scanError) {
    tone = "error";
    title = "Security scan failed";
    description = scanError;
  } else if (capabilities?.platformSupported && scannersMissing) {
    tone = "setup";
    title = "Install pinned scanner runtimes";
    description =
      "Downloads Opengrep 2.0.0 (LGPL-2.1) and Trivy 0.76.2 (Apache-2.0) (~225 MiB) from official releases and verifies pinned SHA-256 checksums.";
    footnote = "No project files are uploaded or scanned during installation.";
    actionLabel = setupAction === "scanners" ? "Installing…" : "Download tools";
    onAction = onInstallScanners;
  } else if (
    capabilities?.platformSupported &&
    capabilities.opengrep.status === "available" &&
    capabilities.trivy.status === "available" &&
    !capabilities.databaseAvailable
  ) {
    tone = "setup";
    title = "Download offline vulnerability database";
    description =
      "Fetches Trivy’s official vulnerability DB (~138 MiB download; ~1.7 GiB local cache) for offline advisory matching.";
    footnote = "Laplace never downloads vulnerability data automatically.";
    actionLabel =
      setupAction === "database" ? "Downloading…" : "Download database";
    onAction = onDownloadDatabase;
  }

  return (
    <div className={`security-gate-card is-${tone}`} role="status">
      <span className="security-gate-mark" aria-hidden="true">
        {tone === "setup" ? "↓" : "!"}
      </span>
      <div className="security-gate-body">
        <strong>{title}</strong>
        <p>{description}</p>
        {footnote ? <small>{footnote}</small> : null}
      </div>
      {actionLabel && onAction ? (
        <button
          type="button"
          className={`button anime-cta-chamfer security-gate-cta is-${tone}`}
          disabled={setupAction !== null || loading}
          onClick={onAction}
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

function VerdictNote({ assessment }: { assessment: DeepReviewAssessment }) {
  return (
    <div className={`security-finding-assessment is-${assessment.verdict}`}>
      <div className="security-verdict-head">
        <span className={`security-tag is-verdict-${assessment.verdict}`}>
          {VERDICT_META[assessment.verdict].tag}
        </span>
        <span className="security-verdict-confidence">
          {assessment.confidence.toUpperCase()} CONFIDENCE
        </span>
      </div>
      <strong>{assessment.headline}</strong>
      <p>{assessment.rationale}</p>
      <p className="security-verdict-next">Next: {assessment.nextStep}</p>
    </div>
  );
}

function EngineTile({
  name,
  detail,
  ready,
  accent = "green",
}: {
  name: string;
  detail: string;
  ready: boolean;
  accent?: "green" | "cyan";
}) {
  return (
    <div className={`security-engine-tile${ready ? " is-ready" : ""}`}>
      <div className="security-engine-tile-head">
        <span
          className={`security-engine-led${ready ? ` is-ready is-${accent}` : ""}`}
          aria-hidden="true"
        />
        <strong>{name}</strong>
      </div>
      <span>{detail}</span>
    </div>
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
      return "SCANNER";
    case "needs_review":
      return "NEEDS REVIEW";
    case "reviewer_confirmed":
      return "CONFIRMED";
    case "disputed":
      return "DISPUTED";
  }
}

function formatLocation(finding: SecurityFinding): string {
  if (finding.path) {
    const line = finding.startLine ? `:${finding.startLine}` : "";
    return `${finding.path}${line}`;
  }
  if (finding.package) {
    const version = finding.package.installedVersion
      ? `@${finding.package.installedVersion}`
      : "";
    const fix = finding.package.fixedVersion
      ? ` → ${finding.package.fixedVersion}`
      : "";
    return `${finding.package.name}${version}${fix}`;
  }
  return finding.ruleId;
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
  if (!capability) return "Unavailable";
  return capability.status === "available"
    ? "Installed"
    : (capability.reason ?? "Unavailable");
}
