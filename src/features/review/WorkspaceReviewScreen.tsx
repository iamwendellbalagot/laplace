import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import "./review.css";
import { AppServiceError, type AppService } from "../../services/app-service";
import type {
  BehaviorComparisonRecord,
  ExecutionRecord,
  GitBlameCommit,
  GitDiffPair,
  GitFileBlame,
  GitRefDiffFile,
  ImpactFileAnalysis,
  ProjectRecipeSummary,
  ProjectSummary,
  QualityRun,
  RevertTarget,
  ReviewCommitSummary,
  ReviewCommitsSnapshot,
  ReviewDiffBaseline,
  RookContextChip,
  RookMode,
  UiPreferences,
  WalkthroughStep,
  WorkspaceImpactReport,
  WorkspaceReviewSnapshot,
  WorkspaceWalkthrough,
} from "../../services/contracts";
import { formatComparisonMarkdown } from "../compare/comparison-helpers";
import { computeDiffHunks, impactRoleLabel, type DiffHunk } from "./diff-hunks";
import type { DiffLensFinding } from "./diff-lens";
import { diffLensKey } from "./diff-lens";
import {
  cancelAllDiffLens,
  cancelDiffLens,
  runDiffLens,
  useDiffLensStore,
} from "./diff-lens-runner";
import { ReviewCommitTimeline } from "./ReviewCommitTimeline";
import { CodeReviewScreen } from "./CodeReviewScreen";
import { codeReviewKey, useCodeReviewStore } from "./code-review-runner";
import { collectHunkChangeset } from "./code-review";
import { PullRequestComposer } from "./PullRequestComposer";
import { BranchControl } from "./BranchControl";
import {
  ReviewHeaderBar,
  type ReviewBatchLensProgress,
  type ReviewScopeMode,
} from "./ReviewHeaderBar";
import {
  ReviewInspectorDock,
  type GitIdentityDraft,
  type ReviewInspectorTab,
} from "./ReviewInspectorDock";
import {
  computeCommitCompareRefs,
  filterReviewFiles,
  formatInlineBlameLabel,
  formatRelativeAge,
  lookupBlameForLine,
  refDiffStatusToGitChars,
  reviewFileBadge,
  reviewFileBadgeTone,
  type ReviewCompareRange,
  type ReviewFileBadgeFilter,
  type ReviewListFile,
} from "./review-domain";
import { WalkthroughSidebar } from "./WalkthroughSidebar";
import {
  findNextUnreviewedStep,
  formatWalkthroughNarrationPrompt,
  reconcileReviewedSteps,
  stepDisplayTitle,
  type WalkthroughFilter,
} from "./walkthrough-helpers";

const ReviewDiffEditor = lazy(() =>
  import("./ReviewDiffEditor").then((module) => ({
    default: module.ReviewDiffEditor,
  })),
);

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return fallback;
}

export function WorkspaceReviewScreen({
  service,
  project,
  initialSelectedPaths,
  initialBaseline = "head",
  preferences,
  executions,
  recipes,
  workspaceTrusted,
  dirtyCount,
  savingFiles,
  syncVersion,
  isActive = true,
  onSaveAllDirty,
  onOpenInEditor,
  onOpenVerify,
  onOpenQuality,
  latestQualityRun,
  latestQualityStale,
  onRunQuickRecipe,
  onRunQuickCheck,
  onSavePreferences,
  onSendNotesToRook,
  onAskRookWithContext,
  onWorkspaceMutated,
}: {
  service: AppService;
  project: ProjectSummary;
  initialSelectedPaths?: string[];
  initialBaseline?: ReviewDiffBaseline;
  preferences: UiPreferences;
  executions: ExecutionRecord[];
  recipes: ProjectRecipeSummary[];
  workspaceTrusted: boolean;
  dirtyCount: number;
  savingFiles: boolean;
  syncVersion: number;
  isActive?: boolean;
  onSaveAllDirty: () => Promise<boolean>;
  onOpenInEditor: (relativePath: string) => void;
  onOpenVerify: () => void;
  onOpenQuality: () => void;
  latestQualityRun?: QualityRun | null;
  latestQualityStale?: boolean;
  onRunQuickRecipe?: (recipeName: string) => Promise<void>;
  onRunQuickCheck?: (program: string, args: string[]) => Promise<void>;
  onSavePreferences?: (next: UiPreferences) => Promise<void> | void;
  onSendNotesToRook: (prompt: string) => void;
  onAskRookWithContext?: (
    chip: RookContextChip,
    promptText: string,
    mode?: RookMode,
  ) => void;
  onWorkspaceMutated: () => Promise<void>;
}) {
  const [snapshot, setSnapshot] = useState<WorkspaceReviewSnapshot>();
  const [selectedCheckpointId, setSelectedCheckpointId] = useState<string>();
  const [checkpointLabel, setCheckpointLabel] = useState("Manual checkpoint");
  const [impactReport, setImpactReport] = useState<WorkspaceImpactReport>();
  const [walkthrough, setWalkthrough] = useState<WorkspaceWalkthrough>();
  const [commitsSnapshot, setCommitsSnapshot] =
    useState<ReviewCommitsSnapshot>();
  const [commitsLoading, setCommitsLoading] = useState(false);
  const [commitsError, setCommitsError] = useState<string>();

  const [scopeMode, setScopeMode] = useState<ReviewScopeMode>(initialBaseline);
  const [prSelected, setPrSelected] = useState(false);
  const [prBusy, setPrBusy] = useState(false);
  const [branchPending, setBranchPending] = useState(false);
  const [branchVersion, setBranchVersion] = useState(0);
  const [compareRange, setCompareRange] = useState<ReviewCompareRange | null>(
    null,
  );
  const [archiveFiles, setArchiveFiles] = useState<GitRefDiffFile[]>([]);

  const [viewMode, setViewMode] = useState<
    "walkthrough" | "role" | "flat" | "commits"
  >("walkthrough");
  const [inspectorTab, setInspectorTab] = useState<ReviewInspectorTab>("lens");
  const [fileSearch, setFileSearch] = useState("");
  const [badgeFilter, setBadgeFilter] = useState<ReviewFileBadgeFilter>("all");

  const [activeStepId, setActiveStepId] = useState<string>();
  const [reviewedStepIds, setReviewedStepIds] = useState<Set<string>>(
    () => new Set(),
  );
  const reviewedDigestRef = useRef<string | undefined>(undefined);
  const hasLoadedRef = useRef(false);
  const reviewRequestRef = useRef(0);
  const commitsRequestRef = useRef(0);
  const [walkthroughFilter, setWalkthroughFilter] =
    useState<WalkthroughFilter>("all");
  const [activeHunkIndex, setActiveHunkIndex] = useState(0);
  const [revealModifiedLine, setRevealModifiedLine] = useState<number>();
  const [codeReviewOpen, setCodeReviewOpen] = useState(false);
  const [reviewJump, setReviewJump] = useState<{
    path: string;
    line: number;
  }>();
  const [cursorLine, setCursorLine] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [statusMessage, setStatusMessage] = useState<string>();
  const [selectedFile, setSelectedFile] = useState<string>();
  const [selectedPaths, setSelectedPaths] = useState<string[]>(
    initialSelectedPaths ?? [],
  );

  const [diffPair, setDiffPair] = useState<GitDiffPair>();
  const [diffLoading, setDiffLoading] = useState(false);
  const [blame, setBlame] = useState<GitFileBlame | null>(null);
  const [showBlame, setShowBlame] = useState(true);
  const [showLensMarkers, setShowLensMarkers] = useState(true);
  const [hideUnchanged, setHideUnchanged] = useState(false);

  const [editedContent, setEditedContent] = useState<string>();
  const [savingInline, setSavingInline] = useState(false);
  const [sideBySide, setSideBySide] = useState(true);
  const [commentBody, setCommentBody] = useState("");
  const [commentLine, setCommentLine] = useState("");
  const commentInputRef = useRef<HTMLInputElement>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [allowUnverified, setAllowUnverified] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [commitError, setCommitError] = useState<string>();
  const [identityDraft, setIdentityDraft] = useState<GitIdentityDraft>();
  const [pendingCheckpointDelete, setPendingCheckpointDelete] = useState(false);
  const [pendingRevert, setPendingRevert] = useState<
    | {
        kind: "file";
        path: string;
        target: RevertTarget;
        checkpointId?: string;
        expectedModified?: string;
      }
    | { kind: "hunk"; path: string; hunk: DiffHunk }
    | null
  >(null);
  const revertDialogRef = useRef<HTMLDialogElement>(null);
  const checkpointDeleteDialogRef = useRef<HTMLDialogElement>(null);
  const [comparisons, setComparisons] = useState<BehaviorComparisonRecord[]>(
    [],
  );

  const isArchiveMode = scopeMode === "history" && Boolean(compareRange);
  const workingBaseline: ReviewDiffBaseline =
    scopeMode === "last_review" ? "last_review" : "head";

  useEffect(() => {
    hasLoadedRef.current = false;
    setCompareRange(null);
    setArchiveFiles([]);
    setScopeMode(initialBaseline);
    setFileSearch("");
    setBadgeFilter("all");
  }, [initialBaseline, project.id]);

  useEffect(() => {
    const dialog = revertDialogRef.current;
    if (!dialog) return;
    if (pendingRevert) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingRevert]);

  useEffect(() => {
    const dialog = checkpointDeleteDialogRef.current;
    if (!dialog) return;
    if (pendingCheckpointDelete) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingCheckpointDelete]);

  useEffect(() => {
    if (initialSelectedPaths && initialSelectedPaths.length > 0) {
      setSelectedPaths(initialSelectedPaths);
      setSelectedFile(initialSelectedPaths[0]);
    }
  }, [initialSelectedPaths]);

  const loadCommits = useCallback(async () => {
    if (!service.listReviewCommits) return;
    const request = ++commitsRequestRef.current;
    setCommitsLoading(true);
    setCommitsError(undefined);
    try {
      const result = await service.listReviewCommits(project.id, { limit: 35 });
      if (request !== commitsRequestRef.current) return;
      setCommitsSnapshot(result);
    } catch (failure) {
      if (request !== commitsRequestRef.current) return;
      setCommitsError(
        errorText(failure, "Commit history could not be loaded."),
      );
    } finally {
      if (request === commitsRequestRef.current) setCommitsLoading(false);
    }
  }, [project.id, service]);

  const loadReview = useCallback(
    async (showLoading = false, checkpointId = selectedCheckpointId) => {
      const request = ++reviewRequestRef.current;
      if (!hasLoadedRef.current || showLoading) {
        setLoading(true);
      }
      setError(undefined);
      try {
        const next = await service.getWorkspaceReview(project.id, checkpointId);
        if (request !== reviewRequestRef.current) return;
        const firstLoad = !hasLoadedRef.current;
        hasLoadedRef.current = true;
        setSnapshot(next);
        setSelectedCheckpointId(next.selectedCheckpointId ?? undefined);
        const changedList =
          scopeMode === "last_review" && next.selectedCheckpointId
            ? next.changedSinceCheckpoint
            : next.changedFiles.map((file) => file.path);
        setSelectedPaths((current) => {
          if (firstLoad) return changedList;
          if (current.length === 0) return current;
          const stillPresent = current.filter((path) =>
            changedList.includes(path),
          );
          return stillPresent.length > 0 ? stillPresent : changedList;
        });
        if (!isArchiveMode) {
          setSelectedFile((current) =>
            current && changedList.includes(current) ? current : changedList[0],
          );
        }
        if (scopeMode === "last_review" && !next.selectedCheckpointId) {
          setScopeMode("head");
        }
        if (next.changedFiles.length > 0 && service.getWorkspaceImpactReport) {
          void service
            .getWorkspaceImpactReport(project.id)
            .then((report) => {
              if (request === reviewRequestRef.current) setImpactReport(report);
            })
            .catch(() => {
              if (request === reviewRequestRef.current)
                setImpactReport(undefined);
            });
        } else {
          setImpactReport(undefined);
        }
        if (next.changedFiles.length > 0 && service.getWorkspaceWalkthrough) {
          const effectiveBaseline: ReviewDiffBaseline =
            scopeMode === "last_review" && next.lastCheckpointDigest
              ? "last_review"
              : "head";
          void service
            .getWorkspaceWalkthrough(
              project.id,
              effectiveBaseline,
              next.selectedCheckpointId ?? undefined,
            )
            .then((wt) => {
              if (request !== reviewRequestRef.current) return;
              setWalkthrough(wt);
              setReviewedStepIds((prev) =>
                reconcileReviewedSteps(
                  reviewedDigestRef.current,
                  wt.sourceDigest,
                  prev,
                  wt.steps,
                ),
              );
              reviewedDigestRef.current = wt.sourceDigest;
              setActiveStepId((current) =>
                current && wt.steps.some((s) => s.id === current)
                  ? current
                  : wt.steps[0]?.id,
              );
            })
            .catch(() => {
              if (request === reviewRequestRef.current)
                setWalkthrough(undefined);
            });
        } else {
          setWalkthrough(undefined);
          setActiveStepId(undefined);
        }
      } catch (failure) {
        if (request !== reviewRequestRef.current) return;
        setError(
          errorText(failure, "Working-tree review could not be loaded."),
        );
      } finally {
        if (request === reviewRequestRef.current) setLoading(false);
      }
    },
    [isArchiveMode, project.id, scopeMode, selectedCheckpointId, service],
  );

  useEffect(() => {
    void loadReview();
    void loadCommits();
    void service
      .listBehaviorComparisons(project.id)
      .then(setComparisons)
      .catch(() => setComparisons([]));
  }, [
    branchVersion,
    loadCommits,
    loadReview,
    project.id,
    service,
    syncVersion,
  ]);

  const wasActiveRef = useRef(isActive);
  useEffect(() => {
    if (isActive && !wasActiveRef.current) void loadReview();
    wasActiveRef.current = isActive;
  }, [isActive, loadReview]);

  const enterCommitCompare = useCallback(
    async (range: ReviewCompareRange) => {
      if (!service.listGitRefDiffFiles) return;
      batchCancelledRef.current = true;
      setBatchLensProgress(null);
      cancelAllDiffLens(service);
      setError(undefined);
      setLoading(true);
      try {
        const files = await service.listGitRefDiffFiles(
          project.id,
          range.baseRef,
          range.headRef,
        );
        setCompareRange(range);
        setArchiveFiles(files);
        setScopeMode("history");
        setSelectedFile(files[0]?.path);
        if (viewMode === "walkthrough" || viewMode === "role") {
          setViewMode("flat");
        }
      } catch (failure) {
        setError(errorText(failure, "Commit diff could not be loaded."));
      } finally {
        setLoading(false);
      }
    },
    [project.id, service, viewMode],
  );

  const handleInspectCommit = useCallback(
    (commit: ReviewCommitSummary) => {
      void enterCommitCompare(computeCommitCompareRefs(commit));
    },
    [enterCommitCompare],
  );

  const handleCompareCommitToHead = useCallback(
    (commit: ReviewCommitSummary) => {
      void enterCommitCompare({
        baseRef: commit.sha,
        headRef: "HEAD",
        label: `${commit.shortSha}..HEAD`,
        commit,
      });
    },
    [enterCommitCompare],
  );

  const handleInspectBlameCommit = useCallback(
    (blameCommit: GitBlameCommit) => {
      if (blameCommit.uncommitted) return;
      const found = commitsSnapshot?.commits.find(
        (c) => c.sha === blameCommit.sha,
      );
      if (found) {
        handleInspectCommit(found);
        return;
      }
      void enterCommitCompare({
        baseRef: `${blameCommit.sha}~1`,
        headRef: blameCommit.sha,
        label: `${blameCommit.shortSha} (${blameCommit.summary})`,
      });
    },
    [commitsSnapshot?.commits, enterCommitCompare, handleInspectCommit],
  );

  const handleSelectScope = useCallback(
    (next: ReviewScopeMode) => {
      batchCancelledRef.current = true;
      setBatchLensProgress(null);
      cancelAllDiffLens(service);
      if (next === "history") {
        setScopeMode("history");
        setViewMode("commits");
        if (!compareRange && commitsSnapshot?.commits[0]) {
          handleInspectCommit(commitsSnapshot.commits[0]);
        }
        return;
      }
      setCompareRange(null);
      setArchiveFiles([]);
      setScopeMode(next);
      if (viewMode === "commits") {
        setViewMode("walkthrough");
      }
    },
    [commitsSnapshot?.commits, compareRange, handleInspectCommit, viewMode],
  );

  const rawVisibleFiles: ReviewListFile[] = useMemo(() => {
    if (isArchiveMode) {
      return archiveFiles.map((file) => ({
        path: file.path,
        ...refDiffStatusToGitChars(file.status),
        addedLines: file.addedLines,
        removedLines: file.removedLines,
      }));
    }
    const all = snapshot?.changedFiles ?? [];
    if (scopeMode === "last_review" && selectedCheckpointId) {
      const byPath = new Map(all.map((file) => [file.path, file]));
      return (snapshot?.changedSinceCheckpoint ?? []).map(
        (path) =>
          byPath.get(path) ?? {
            path,
            indexStatus: ".",
            worktreeStatus: "M",
          },
      );
    }
    return all;
  }, [archiveFiles, isArchiveMode, scopeMode, selectedCheckpointId, snapshot]);

  const visibleFiles = useMemo(
    () => filterReviewFiles(rawVisibleFiles, fileSearch, badgeFilter),
    [badgeFilter, fileSearch, rawVisibleFiles],
  );

  const { totalAdded, totalRemoved } = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const file of rawVisibleFiles) {
      added += file.addedLines ?? 0;
      removed += file.removedLines ?? 0;
    }
    if (!isArchiveMode && walkthrough) {
      added = walkthrough.steps.reduce((s, step) => s + step.addedLines, 0);
      removed = walkthrough.steps.reduce((s, step) => s + step.removedLines, 0);
    }
    return { totalAdded: added, totalRemoved: removed };
  }, [isArchiveMode, rawVisibleFiles, walkthrough]);

  useEffect(() => {
    if (visibleFiles.length === 0) {
      if (rawVisibleFiles.length === 0) setSelectedFile(undefined);
      return;
    }
    if (!selectedFile || !visibleFiles.some((f) => f.path === selectedFile)) {
      setSelectedFile(visibleFiles[0].path);
    }
  }, [rawVisibleFiles.length, selectedFile, visibleFiles]);

  useEffect(() => {
    if (!selectedFile) {
      setDiffPair(undefined);
      setEditedContent(undefined);
      setBlame(null);
      return;
    }
    let cancelled = false;
    setDiffLoading(true);
    const pairPromise =
      isArchiveMode && compareRange
        ? service.readGitFileDiffPair(project.id, selectedFile, {
            baseRef: compareRange.baseRef,
            headRef: compareRange.headRef,
          })
        : service.readGitFileDiffPair(project.id, selectedFile, {
            baseline: workingBaseline,
            checkpointId: selectedCheckpointId,
          });
    void pairPromise
      .then((pair) => {
        if (cancelled) return;
        setDiffPair(pair);
        setEditedContent(pair.modified ?? undefined);
      })
      .catch((failure) => {
        if (!cancelled) {
          setError(errorText(failure, "File diff could not be loaded."));
        }
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    compareRange,
    isArchiveMode,
    project.id,
    selectedCheckpointId,
    selectedFile,
    service,
    snapshot?.sourceDigest,
    workingBaseline,
  ]);

  useEffect(() => {
    if (!selectedFile || !showBlame || !service.getGitFileBlame) {
      setBlame(null);
      return;
    }
    let cancelled = false;
    const revision =
      isArchiveMode && compareRange ? compareRange.headRef : undefined;
    void service
      .getGitFileBlame(project.id, selectedFile, revision)
      .then((res) => {
        if (!cancelled) setBlame(res);
      })
      .catch(() => {
        if (!cancelled) setBlame(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    compareRange,
    isArchiveMode,
    project.id,
    selectedFile,
    service,
    showBlame,
    snapshot?.sourceDigest,
  ]);

  const hunks = useMemo<DiffHunk[]>(() => {
    if (diffPair?.kind !== "text") {
      return [];
    }
    return computeDiffHunks(
      diffPair.original ?? "",
      editedContent ?? diffPair.modified ?? "",
    );
  }, [diffPair, editedContent]);

  useEffect(() => {
    setActiveHunkIndex(0);
    setRevealModifiedLine(undefined);
    setCursorLine(1);
  }, [selectedFile, scopeMode, compareRange?.headRef]);

  useEffect(() => {
    if (hunks.length === 0) {
      setActiveHunkIndex(0);
    } else if (activeHunkIndex >= hunks.length) {
      setActiveHunkIndex(hunks.length - 1);
    }
  }, [activeHunkIndex, hunks.length]);

  const activeHunk = hunks[activeHunkIndex];

  const hasWalkthrough = Boolean(
    !isArchiveMode && walkthrough && walkthrough.steps.length > 0,
  );
  const inWalkthroughMode = viewMode === "walkthrough" && hasWalkthrough;

  const activeWalkthroughStep = useMemo(() => {
    if (!inWalkthroughMode || !walkthrough) return undefined;
    return (
      walkthrough.steps.find((s) => s.id === activeStepId) ??
      walkthrough.steps[0]
    );
  }, [activeStepId, inWalkthroughMode, walkthrough]);

  const activeWalkthroughChapter = useMemo(() => {
    if (!activeWalkthroughStep || !walkthrough) return undefined;
    return walkthrough.chapters.find(
      (c) => c.id === activeWalkthroughStep.chapter,
    );
  }, [activeWalkthroughStep, walkthrough]);

  const selectWalkthroughStep = useCallback((step: WalkthroughStep) => {
    setActiveStepId(step.id);
    setSelectedFile(step.filePath);
    setActiveHunkIndex(step.hunkIndex ?? 0);
    setRevealModifiedLine(Math.max(1, step.newStart || step.oldStart || 1));
  }, []);

  useEffect(() => {
    if (!inWalkthroughMode || !activeWalkthroughStep) return;
    if (selectedFile !== activeWalkthroughStep.filePath) {
      setSelectedFile(activeWalkthroughStep.filePath);
    }
    setActiveHunkIndex(activeWalkthroughStep.hunkIndex ?? 0);
    setRevealModifiedLine(
      Math.max(
        1,
        activeWalkthroughStep.newStart || activeWalkthroughStep.oldStart || 1,
      ),
    );
  }, [activeWalkthroughStep, inWalkthroughMode, selectedFile]);

  const activeLensScope =
    isArchiveMode && compareRange
      ? `archive:${compareRange.baseRef}..${compareRange.headRef}`
      : `working:${workingBaseline}`;

  const activeDigest = isArchiveMode
    ? `${compareRange?.baseRef ?? ""}:${compareRange?.headRef ?? ""}`
    : (snapshot?.sourceDigest ?? "");

  const lensMapKey = selectedFile
    ? diffLensKey(project.id, selectedFile, activeLensScope)
    : undefined;
  const allLensEntries = useDiffLensStore((s) => s.entries);
  const activeLensEntry = lensMapKey ? allLensEntries[lensMapKey] : undefined;
  const activeCodeReviewKey = codeReviewKey(
    project.id,
    `delta:${activeLensScope}`,
  );
  const activeCodeReviewEntry = useCodeReviewStore(
    (s) => s.entries[activeCodeReviewKey],
  );
  const activeLensStale = Boolean(
    activeLensEntry?.result &&
      activeDigest &&
      activeLensEntry.result.digest !== activeDigest,
  );

  const fileAnalysisByPath = useMemo(() => {
    const map = new Map<string, ImpactFileAnalysis>();
    for (const entry of impactReport?.files ?? []) {
      map.set(entry.path, entry);
    }
    return map;
  }, [impactReport]);

  const activeFileImpact = selectedFile
    ? fileAnalysisByPath.get(selectedFile)
    : undefined;

  const [batchLensProgress, setBatchLensProgress] =
    useState<ReviewBatchLensProgress | null>(null);
  const batchCancelledRef = useRef(false);

  useEffect(() => {
    return () => {
      batchCancelledRef.current = true;
    };
  }, []);

  useEffect(() => {
    batchCancelledRef.current = true;
    setBatchLensProgress(null);
  }, [compareRange?.headRef, scopeMode]);

  const loadHunksForFile = useCallback(
    async (filePath: string): Promise<DiffHunk[]> => {
      if (filePath === selectedFile && hunks.length > 0) {
        return hunks;
      }
      try {
        const pair =
          isArchiveMode && compareRange
            ? await service.readGitFileDiffPair(project.id, filePath, {
                baseRef: compareRange.baseRef,
                headRef: compareRange.headRef,
              })
            : await service.readGitFileDiffPair(project.id, filePath, {
                baseline: workingBaseline,
              });
        if (pair.kind === "text") {
          return computeDiffHunks(pair.original ?? "", pair.modified ?? "");
        }
      } catch {
        return [];
      }
      return [];
    },
    [
      compareRange,
      hunks,
      isArchiveMode,
      project.id,
      selectedFile,
      service,
      workingBaseline,
    ],
  );

  const handleRunSingleFileDiffLens = useCallback(async () => {
    if (!selectedFile) return;
    setInspectorTab("lens");
    const targetHunks =
      hunks.length > 0 ? hunks : await loadHunksForFile(selectedFile);
    if (targetHunks.length === 0) {
      setStatusMessage(`No text diff hunks found for "${selectedFile}".`);
      return;
    }
    void runDiffLens({
      service,
      projectId: project.id,
      filePath: selectedFile,
      scope: activeLensScope,
      digest: activeDigest || "live",
      hunks: targetHunks,
      impact: activeFileImpact,
      baselineLabel: isArchiveMode
        ? (compareRange?.label ?? "Archive compare")
        : workingBaseline === "last_review"
          ? "Since checkpoint"
          : "Working tree vs HEAD",
    });
  }, [
    activeDigest,
    activeFileImpact,
    activeLensScope,
    compareRange?.label,
    hunks,
    isArchiveMode,
    loadHunksForFile,
    project.id,
    selectedFile,
    service,
    workingBaseline,
  ]);

  const collectReviewChangeset = useCallback(async () => {
    return collectHunkChangeset(
      rawVisibleFiles.map((file) => file.path),
      (filePath) =>
        isArchiveMode && compareRange
          ? service.readGitFileDiffPair(project.id, filePath, {
              baseRef: compareRange.baseRef,
              headRef: compareRange.headRef,
            })
          : service.readGitFileDiffPair(project.id, filePath, {
              baseline: workingBaseline,
            }),
      isArchiveMode ? undefined : snapshot?.sourceDigest,
    );
  }, [
    compareRange,
    isArchiveMode,
    project.id,
    rawVisibleFiles,
    service,
    snapshot?.sourceDigest,
    workingBaseline,
  ]);

  const openReviewDefect = useCallback(
    (filePath: string, line: number | null) => {
      if (!rawVisibleFiles.some((file) => file.path === filePath)) {
        onOpenInEditor(filePath);
        return;
      }
      setSelectedFile(filePath);
      setReviewJump({ path: filePath, line: line ?? 1 });
    },
    [onOpenInEditor, rawVisibleFiles],
  );

  // Runs after the selected-file reset effect, so the jump line survives the file switch.
  useEffect(() => {
    if (reviewJump && reviewJump.path === selectedFile) {
      setRevealModifiedLine(reviewJump.line);
    }
  }, [reviewJump, selectedFile]);

  const handleRunBatchDiffLens = useCallback(async () => {
    if (rawVisibleFiles.length === 0) return;
    setInspectorTab("lens");

    const targetFiles = selectedFile
      ? [
          rawVisibleFiles.find((f) => f.path === selectedFile),
          ...rawVisibleFiles.filter((f) => f.path !== selectedFile),
        ].filter((f): f is ReviewListFile => Boolean(f))
      : rawVisibleFiles;

    if (!selectedFile && targetFiles[0]) {
      setSelectedFile(targetFiles[0].path);
    }

    batchCancelledRef.current = false;
    setBatchLensProgress({
      running: true,
      completed: 0,
      total: targetFiles.length,
      currentFile: targetFiles[0]?.path,
    });

    const baselineLabel = isArchiveMode
      ? (compareRange?.label ?? "Archive compare")
      : workingBaseline === "last_review"
        ? "Since checkpoint"
        : "Working tree vs HEAD";

    let succeeded = 0;
    let failed = 0;
    let lastErrorMessage = "";

    try {
      for (let i = 0; i < targetFiles.length; i++) {
        if (batchCancelledRef.current) break;
        const file = targetFiles[i];
        setBatchLensProgress({
          running: true,
          completed: i,
          total: targetFiles.length,
          currentFile: file.path,
        });

        try {
          const fileHunks = await loadHunksForFile(file.path);
          if (batchCancelledRef.current) break;
          if (fileHunks.length > 0) {
            await runDiffLens({
              service,
              projectId: project.id,
              filePath: file.path,
              scope: activeLensScope,
              digest: activeDigest || "live",
              hunks: fileHunks,
              impact: fileAnalysisByPath.get(file.path),
              baselineLabel,
            });
            const key = diffLensKey(project.id, file.path, activeLensScope);
            const entry = useDiffLensStore.getState().entries[key];
            if (entry?.status === "ready") {
              succeeded++;
            } else if (entry?.status === "error") {
              failed++;
              if (entry.error?.message) {
                lastErrorMessage = entry.error.message;
              }
            }
          }
        } catch (err) {
          failed++;
          if (err instanceof Error) {
            lastErrorMessage = err.message;
          }
        }
      }
    } finally {
      setBatchLensProgress(null);
    }

    if (!batchCancelledRef.current) {
      if (succeeded > 0) {
        setStatusMessage(
          `Gen-Lens complete: ${succeeded} file(s) audited${failed > 0 ? ` (${failed} skipped or failed)` : ""}.`,
        );
      } else if (failed > 0) {
        setStatusMessage(
          lastErrorMessage
            ? `Gen-Lens: ${lastErrorMessage}`
            : "Gen-Lens scan failed. Check Rook model configuration.",
        );
      } else {
        setStatusMessage(
          "No text diff hunks were found to scan with Gen-Lens.",
        );
      }
    }
  }, [
    activeDigest,
    activeLensScope,
    compareRange?.label,
    fileAnalysisByPath,
    isArchiveMode,
    loadHunksForFile,
    project.id,
    rawVisibleFiles,
    selectedFile,
    service,
    workingBaseline,
  ]);

  const handleCancelDiffLens = useCallback(() => {
    batchCancelledRef.current = true;
    setBatchLensProgress(null);
    cancelAllDiffLens(service);
    if (lensMapKey) {
      cancelDiffLens(service, lensMapKey);
    }
  }, [lensMapKey, service]);

  const handleToggleStepReviewed = useCallback((stepId: string) => {
    setReviewedStepIds((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  }, []);

  const handleMarkReviewedAndNext = useCallback(() => {
    if (!walkthrough || !activeWalkthroughStep) return;
    const nextReviewed = new Set(reviewedStepIds);
    nextReviewed.add(activeWalkthroughStep.id);
    setReviewedStepIds(nextReviewed);
    const nextStep = findNextUnreviewedStep(
      walkthrough.steps,
      nextReviewed,
      activeWalkthroughStep.id,
    );
    if (nextStep) {
      selectWalkthroughStep(nextStep);
    } else {
      const currentIdx = walkthrough.steps.findIndex(
        (s) => s.id === activeWalkthroughStep.id,
      );
      const fallbackNext = walkthrough.steps[currentIdx + 1];
      if (fallbackNext) selectWalkthroughStep(fallbackNext);
    }
  }, [
    activeWalkthroughStep,
    reviewedStepIds,
    selectWalkthroughStep,
    walkthrough,
  ]);

  const handleStepOffset = useCallback(
    (delta: -1 | 1) => {
      if (!walkthrough || walkthrough.steps.length === 0) return;
      const currentIdx = activeWalkthroughStep
        ? walkthrough.steps.findIndex((s) => s.id === activeWalkthroughStep.id)
        : 0;
      const nextIdx = Math.max(
        0,
        Math.min(walkthrough.steps.length - 1, currentIdx + delta),
      );
      const target = walkthrough.steps[nextIdx];
      if (target) selectWalkthroughStep(target);
    },
    [activeWalkthroughStep, selectWalkthroughStep, walkthrough],
  );

  const handleJumpHunk = useCallback(
    (delta: -1 | 1) => {
      if (hunks.length === 0) return;
      const targetIdx = Math.max(
        0,
        Math.min(hunks.length - 1, activeHunkIndex + delta),
      );
      setActiveHunkIndex(targetIdx);
      setRevealModifiedLine(
        Math.max(1, hunks[targetIdx].newStart || hunks[targetIdx].oldStart),
      );
    },
    [activeHunkIndex, hunks],
  );

  const handleSelectFileOffset = useCallback(
    (delta: -1 | 1) => {
      if (visibleFiles.length === 0) return;
      const currentIdx = selectedFile
        ? visibleFiles.findIndex((f) => f.path === selectedFile)
        : 0;
      const nextIdx = Math.max(
        0,
        Math.min(visibleFiles.length - 1, currentIdx + delta),
      );
      if (visibleFiles[nextIdx]) {
        setSelectedFile(visibleFiles[nextIdx].path);
      }
    },
    [selectedFile, visibleFiles],
  );

  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.classList.contains("inputarea"))
      ) {
        return;
      }
      if (event.key === "j") {
        event.preventDefault();
        if (inWalkthroughMode) handleStepOffset(1);
        else handleSelectFileOffset(1);
      } else if (event.key === "k") {
        event.preventDefault();
        if (inWalkthroughMode) handleStepOffset(-1);
        else handleSelectFileOffset(-1);
      } else if (event.key === "]" || event.key === "n") {
        event.preventDefault();
        if (inWalkthroughMode && event.key === "n") handleStepOffset(1);
        else handleJumpHunk(1);
      } else if (event.key === "[" || event.key === "p") {
        event.preventDefault();
        if (inWalkthroughMode && event.key === "p") handleStepOffset(-1);
        else handleJumpHunk(-1);
      } else if (event.key === "r" && inWalkthroughMode) {
        event.preventDefault();
        handleMarkReviewedAndNext();
      } else if (event.key === "b") {
        event.preventDefault();
        setShowBlame((v) => !v);
      } else if (event.key === "g") {
        event.preventDefault();
        handleRunSingleFileDiffLens();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleJumpHunk,
    handleMarkReviewedAndNext,
    handleRunSingleFileDiffLens,
    handleSelectFileOffset,
    handleStepOffset,
    inWalkthroughMode,
    isActive,
  ]);

  function handleNarrateWalkthroughInRook() {
    if (!walkthrough || walkthrough.steps.length === 0) return;
    const prompt = formatWalkthroughNarrationPrompt(walkthrough);
    if (onAskRookWithContext) {
      onAskRookWithContext(
        {
          id: `walkthrough:${walkthrough.sourceDigest.slice(0, 10)}`,
          kind: "context_bundle",
          label: `Walkthrough (${walkthrough.totalSteps} steps)`,
          content: prompt,
        },
        prompt,
        "ask",
      );
    } else {
      onSendNotesToRook(prompt);
    }
  }

  const inlineDirty =
    !isArchiveMode &&
    diffPair?.kind === "text" &&
    diffPair.status !== "deleted" &&
    editedContent !== undefined &&
    editedContent !== (diffPair.modified ?? "");

  function handleRevertHunk(hunk: DiffHunk) {
    if (isArchiveMode || !selectedFile || !diffPair || inlineDirty) return;
    setPendingRevert({ kind: "hunk", path: selectedFile, hunk });
  }

  function handleAskRookAboutHunk(hunk: DiffHunk) {
    if (!selectedFile || !onAskRookWithContext) return;
    const startLine = Math.max(1, hunk.newStart || hunk.oldStart || 1);
    const endLine = startLine + Math.max(0, hunk.newCount - 1);
    onAskRookWithContext(
      {
        id: `hunk:${selectedFile}:${hunk.header}`,
        kind: "selection",
        label: `${selectedFile}:${startLine}`,
        filePath: selectedFile,
        startLine,
        endLine,
        content: `${selectedFile} ${hunk.header}\n${hunk.snippet}`,
      },
      `Explain why this hunk (${selectedFile}:${startLine}) was changed and whether callers or tests could break.`,
      "ask",
    );
  }

  async function saveInlineEdit() {
    if (
      isArchiveMode ||
      !selectedFile ||
      !diffPair ||
      editedContent === undefined
    ) {
      return;
    }
    setSavingInline(true);
    setError(undefined);
    try {
      await service.saveProjectFile(
        project.id,
        selectedFile,
        diffPair.modified ?? "",
        editedContent,
      );
      setStatusMessage(`Saved ${selectedFile}.`);
      await onWorkspaceMutated();
      await loadReview();
    } catch (failure) {
      setError(errorText(failure, "Inline edit could not be saved."));
    } finally {
      setSavingInline(false);
    }
  }

  async function handleSaveCheckpoint() {
    if (dirtyCount > 0 || inlineDirty) {
      setError("Save editor and inline diff edits before checkpointing disk.");
      return;
    }
    setActionPending(true);
    setError(undefined);
    try {
      const next = await service.saveWorkspaceCheckpoint(
        project.id,
        checkpointLabel.trim() || "Manual checkpoint",
        "manual",
      );
      setSnapshot(next);
      setSelectedCheckpointId(next.selectedCheckpointId ?? undefined);
      setScopeMode("last_review");
      setStatusMessage(
        `Saved manual checkpoint: ${checkpointLabel.trim() || "Manual checkpoint"}.`,
      );
    } catch (failure) {
      setError(errorText(failure, "Checkpoint could not be saved."));
    } finally {
      setActionPending(false);
    }
  }

  async function handleDeleteCheckpoint() {
    const selected = (snapshot?.checkpoints ?? []).find(
      (checkpoint) => checkpoint.id === selectedCheckpointId,
    );
    if (!selected || selected.kind !== "manual" || actionPending) return;
    setActionPending(true);
    setPendingCheckpointDelete(false);
    try {
      const next = await service.deleteWorkspaceCheckpoint(
        project.id,
        selected.id,
      );
      setSnapshot(next);
      setSelectedCheckpointId(next.selectedCheckpointId ?? undefined);
      setStatusMessage(`Deleted manual checkpoint “${selected.label}”.`);
    } catch (failure) {
      setError(errorText(failure, "Manual checkpoint could not be deleted."));
    } finally {
      setActionPending(false);
    }
  }

  function handleSelectCheckpoint(checkpointId: string) {
    const nextId = checkpointId || undefined;
    setSelectedCheckpointId(nextId);
    if (!nextId) {
      setScopeMode("head");
      return;
    }
    setScopeMode("last_review");
    setViewMode((current) => (current === "commits" ? "walkthrough" : current));
  }

  function handleRevertFile(relativePath: string, target: RevertTarget) {
    if (isArchiveMode) return;
    setPendingRevert({
      kind: "file",
      path: relativePath,
      target,
      checkpointId: target === "checkpoint" ? selectedCheckpointId : undefined,
      expectedModified:
        selectedFile === relativePath && diffPair?.kind === "text"
          ? (diffPair.modified ?? "")
          : undefined,
    });
  }

  async function confirmPendingRevert() {
    if (!pendingRevert || actionPending) return;
    const item = pendingRevert;
    setActionPending(true);
    setError(undefined);
    setStatusMessage(undefined);
    try {
      let next: WorkspaceReviewSnapshot;
      if (item.kind === "file") {
        next = await service.revertWorkspaceFile(
          project.id,
          item.path,
          item.target,
          item.checkpointId,
          item.expectedModified,
        );
        setStatusMessage(
          item.target === "checkpoint"
            ? `Reverted ${item.path} to last checkpoint.`
            : `Reverted ${item.path} to HEAD.`,
        );
      } else {
        if (!diffPair) {
          setPendingRevert(null);
          return;
        }
        next = await service.revertWorkspaceHunk(project.id, item.path, {
          baseline: workingBaseline,
          checkpointId: selectedCheckpointId,
          oldStart: item.hunk.oldStart,
          oldCount: item.hunk.oldCount,
          newStart: item.hunk.newStart,
          newCount: item.hunk.newCount,
          expectedModified: diffPair.modified ?? "",
        });
        setStatusMessage(`Reverted hunk ${item.hunk.header} in ${item.path}.`);
      }
      setPendingRevert(null);
      setSnapshot(next);
      if (next.changedFiles.length === 0) {
        setSelectedFile(undefined);
        setDiffPair(undefined);
        setEditedContent(undefined);
      }
      await onWorkspaceMutated();
    } catch (failure) {
      setPendingRevert(null);
      setError(
        errorText(
          failure,
          item.kind === "file"
            ? `Could not revert ${item.path}.`
            : `Could not revert hunk in ${item.path}.`,
        ),
      );
    } finally {
      setActionPending(false);
    }
  }

  async function handleAddComment() {
    if (!selectedFile || !commentBody.trim()) return;
    const parsedLine = commentLine.trim()
      ? Number.parseInt(commentLine.trim(), 10)
      : undefined;
    if (
      commentLine.trim() &&
      (!Number.isInteger(parsedLine) || (parsedLine ?? 0) < 1)
    ) {
      setError("Line number must be a positive whole number.");
      return;
    }
    setActionPending(true);
    setError(undefined);
    try {
      const created = await service.addWorkspaceReviewComment(
        project.id,
        selectedFile,
        commentBody.trim(),
        parsedLine,
      );
      setSnapshot((current) =>
        current
          ? { ...current, comments: [...current.comments, created] }
          : current,
      );
      setCommentBody("");
      setCommentLine("");
    } catch (failure) {
      setError(errorText(failure, "Review note could not be added."));
    } finally {
      setActionPending(false);
    }
  }

  async function handleToggleComment(commentId: string, resolved: boolean) {
    setError(undefined);
    try {
      const updated = await service.toggleReviewCommentResolved(
        project.id,
        commentId,
        resolved,
      );
      setSnapshot((current) =>
        current
          ? {
              ...current,
              comments: current.comments.map((item) =>
                item.id === updated.id ? updated : item,
              ),
            }
          : current,
      );
    } catch (failure) {
      setError(errorText(failure, "Note status could not be updated."));
    }
  }

  function handleSendNotesToRook() {
    if (!snapshot) return;
    const unresolved = snapshot.comments.filter((c) => !c.resolved);
    if (unresolved.length === 0) return;
    const prompt = [
      "Please address these review notes in the current working tree:",
      ...unresolved.map(
        (c) =>
          `- ${c.filePath}${c.lineNumber ? `:${c.lineNumber}` : ""}: ${c.body}`,
      ),
    ].join("\n");
    onSendNotesToRook(prompt);
  }

  function handleLensFindingToNote(finding: DiffLensFinding) {
    setCommentLine(String(finding.line));
    setCommentBody(
      `[${finding.kind.toUpperCase()}] ${finding.title}: ${finding.detail}`,
    );
    setInspectorTab("notes");
    window.setTimeout(() => commentInputRef.current?.focus(), 0);
  }

  function handleLensFindingAskRook(finding: DiffLensFinding) {
    if (!selectedFile) return;
    const prompt = `Explain this Gen-Lens finding in ${selectedFile}:${finding.line} (${finding.title}): ${finding.detail}`;
    if (onAskRookWithContext) {
      onAskRookWithContext(
        {
          id: finding.id,
          kind: "selection",
          label: `${selectedFile}:${finding.line}`,
          filePath: selectedFile,
          startLine: finding.line,
          endLine: finding.line,
          content: `${finding.title}\n${finding.detail}`,
        },
        prompt,
        "ask",
      );
    } else {
      onSendNotesToRook(prompt);
    }
  }

  function handleLensFindingFixRook(finding: DiffLensFinding) {
    if (!selectedFile) return;
    const prompt = `Fix this Gen-Lens issue in ${selectedFile}:${finding.line} (${finding.title}): ${finding.detail}`;
    if (onAskRookWithContext) {
      onAskRookWithContext(
        {
          id: finding.id,
          kind: "selection",
          label: `${selectedFile}:${finding.line}`,
          filePath: selectedFile,
          startLine: finding.line,
          endLine: finding.line,
          content: `${finding.title}\n${finding.detail}`,
        },
        prompt,
        "build",
      );
    } else {
      onSendNotesToRook(prompt);
    }
  }

  async function handleCommit() {
    if (!snapshot || isArchiveMode) return;
    if (dirtyCount > 0 || inlineDirty) {
      setError("Save all unsaved edits before committing.");
      return;
    }
    setActionPending(true);
    setCommitError(undefined);
    setStatusMessage(undefined);
    try {
      const completed = await service.commitWorkspaceReview(
        project.id,
        selectedPaths,
        commitMessage,
        snapshot.sourceDigest,
        allowUnverified,
      );
      setCommitMessage("");
      setAllowUnverified(false);
      setStatusMessage(
        `Committed ${completed.selectedPaths.length} file(s) · ${completed.commitSha?.slice(0, 10) ?? ""}`,
      );
      await onWorkspaceMutated();
      await Promise.all([loadReview(), loadCommits()]);
    } catch (failure) {
      if (
        failure instanceof AppServiceError &&
        failure.code === "git_identity_missing"
      ) {
        const identity = await service
          .getGitIdentity(project.id)
          .catch(() => undefined);
        setIdentityDraft({
          name: identity?.suggestion?.name ?? identity?.name ?? "",
          email: identity?.suggestion?.email ?? identity?.email ?? "",
          global: false,
          source: identity?.suggestion?.login,
        });
      } else {
        setCommitError(
          errorText(failure, "Git commit failed; your files were preserved."),
        );
      }
      await loadReview();
    } finally {
      setActionPending(false);
    }
  }

  async function handleSaveGitIdentity() {
    if (!identityDraft) return;
    setActionPending(true);
    setCommitError(undefined);
    try {
      await service.setGitIdentity(project.id, {
        name: identityDraft.name,
        email: identityDraft.email,
        global: identityDraft.global,
      });
    } catch (failure) {
      setCommitError(errorText(failure, "Git identity could not be saved."));
      setActionPending(false);
      return;
    }
    setIdentityDraft(undefined);
    setActionPending(false);
    await handleCommit();
  }

  function handleCopyBundle() {
    if (!snapshot) return;
    const lines = [
      `# Working Tree Review (${snapshot.branch ?? "HEAD"})`,
      "",
      `- **HEAD:** ${snapshot.headRevision}`,
      `- **Source digest:** ${snapshot.sourceDigest}`,
      `- **Fresh passing check:** ${snapshot.hasFreshPassingCheck ? "yes" : "no"}`,
      "",
      "## Changed files",
      ...snapshot.changedFiles.map(
        (f) => `- \`${f.indexStatus}${f.worktreeStatus}\` ${f.path}`,
      ),
      "",
      "## Notes",
      ...(snapshot.comments.length > 0
        ? snapshot.comments.map(
            (c) =>
              `- [${c.resolved ? "x" : " "}] \`${c.filePath}${c.lineNumber ? `:${c.lineNumber}` : ""}\`: ${c.body}`,
          )
        : ["- None"]),
      "",
      "## Behavior comparisons",
      ...(comparisons.length > 0
        ? comparisons.slice(0, 5).map(formatComparisonMarkdown)
        : ["- None recorded"]),
    ];
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(`${lines.join("\n")}\n`).then(
        () => setStatusMessage("Review summary copied to clipboard."),
        () => setStatusMessage("Clipboard unavailable."),
      );
    }
  }

  const groupedVisibleFiles = useMemo(() => {
    if (
      viewMode !== "role" ||
      isArchiveMode ||
      !impactReport ||
      impactReport.files.length === 0
    ) {
      return [{ role: "all", label: "Changed files", files: visibleFiles }];
    }
    const order = [
      "backend",
      "api_service",
      "state",
      "ui",
      "tests",
      "config_docs",
    ];
    const buckets = new Map<string, ReviewListFile[]>();
    for (const file of visibleFiles) {
      const role = fileAnalysisByPath.get(file.path)?.role ?? "ui";
      const list = buckets.get(role) ?? [];
      list.push(file);
      buckets.set(role, list);
    }
    return [...buckets.entries()]
      .sort(([a], [b]) => {
        const ia = order.indexOf(a);
        const ib = order.indexOf(b);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      })
      .map(([role, files]) => ({
        role,
        label: impactRoleLabel(role),
        files,
      }));
  }, [fileAnalysisByPath, impactReport, isArchiveMode, viewMode, visibleFiles]);

  const fileComments = useMemo(
    () =>
      (snapshot?.comments ?? []).filter(
        (comment) => !selectedFile || comment.filePath === selectedFile,
      ),
    [selectedFile, snapshot?.comments],
  );
  const unresolvedCount = (snapshot?.comments ?? []).filter(
    (comment) => !comment.resolved,
  ).length;
  const selectedIsChangedSinceCheckpoint = Boolean(
    !isArchiveMode &&
      selectedFile &&
      selectedCheckpointId &&
      snapshot?.changedSinceCheckpoint.includes(selectedFile),
  );

  const activeLineCommit = useMemo(
    () => lookupBlameForLine(blame, cursorLine),
    [blame, cursorLine],
  );

  const activeLensHunk = useMemo(() => {
    const result = activeLensEntry?.result;
    if (!result || !activeHunk) return undefined;
    return result.hunks.find((h) => h.hunkIndex === activeHunk.index);
  }, [activeHunk, activeLensEntry?.result]);

  const showSidebar = true;

  return (
    <section
      className={`review-page${prSelected ? " is-pr" : codeReviewOpen ? " is-ai-review" : ""}`}
      aria-label="Working tree review and commit"
    >
      <ReviewHeaderBar
        snapshot={snapshot}
        branchPending={branchPending}
        branchControl={
          snapshot && (
            <BranchControl
              service={service}
              projectId={project.id}
              branch={snapshot.branch}
              disabled={
                loading ||
                actionPending ||
                branchPending ||
                prBusy ||
                savingInline ||
                savingFiles ||
                Boolean(batchLensProgress?.running) ||
                activeLensEntry?.status === "running"
              }
              unsaved={dirtyCount > 0 || inlineDirty}
              onPendingChange={setBranchPending}
              onSwitched={async () => {
                reviewRequestRef.current += 1;
                commitsRequestRef.current += 1;
                setLoading(true);
                setCompareRange(null);
                setArchiveFiles([]);
                setSelectedCheckpointId(undefined);
                setSelectedFile(undefined);
                setSelectedPaths([]);
                setDiffPair(undefined);
                setEditedContent(undefined);
                setCommitMessage("");
                setAllowUnverified(false);
                setCommitsSnapshot(undefined);
                setWalkthrough(undefined);
                setImpactReport(undefined);
                setReviewedStepIds(new Set());
                reviewedDigestRef.current = undefined;
                setBranchVersion((version) => version + 1);
                try {
                  await onWorkspaceMutated();
                } catch (failure) {
                  setError(
                    errorText(
                      failure,
                      "Branch switched, but workspace refresh failed. Refresh Delta to retry.",
                    ),
                  );
                }
              }}
            />
          )
        }
        scopeMode={scopeMode}
        prSelected={prSelected}
        compareRange={compareRange}
        fileCount={rawVisibleFiles.length}
        totalAdded={totalAdded}
        totalRemoved={totalRemoved}
        loading={loading}
        actionPending={actionPending || branchPending}
        lensEntry={activeLensEntry}
        codeReviewEntry={activeCodeReviewEntry}
        batchLensProgress={batchLensProgress}
        latestQualityRun={latestQualityRun}
        latestQualityStale={latestQualityStale}
        executions={executions}
        onSelectScope={(next) => {
          setPrSelected(false);
          setCodeReviewOpen(false);
          handleSelectScope(next);
        }}
        onSelectPR={() => {
          setCodeReviewOpen(false);
          setPrSelected(true);
        }}
        onClearCompare={() => handleSelectScope("head")}
        onRunDiffLens={handleRunBatchDiffLens}
        onCancelDiffLens={handleCancelDiffLens}
        onOpenCodeReview={() => {
          setPrSelected(false);
          setCodeReviewOpen(true);
        }}
        onCopySummary={handleCopyBundle}
        onRefresh={() => {
          void loadReview(true);
          void loadCommits();
        }}
        onOpenQuality={onOpenQuality}
      />

      {codeReviewOpen && !prSelected && (
        <CodeReviewScreen
          service={service}
          projectId={project.id}
          onDismiss={() => setCodeReviewOpen(false)}
          currentScopeKey={`delta:${activeLensScope}`}
          currentScopeLabel={
            isArchiveMode
              ? (compareRange?.label ?? "Archive compare")
              : workingBaseline === "last_review"
                ? "Since checkpoint"
                : "Working tree vs HEAD"
          }
          currentFileCount={rawVisibleFiles.length}
          collectCurrent={collectReviewChangeset}
          branchRefs={commitsSnapshot?.refs ?? []}
          impactReport={impactReport}
          executions={executions}
          preferences={preferences}
          onSavePreferences={onSavePreferences}
          onOpenDefect={(defect) => {
            setCodeReviewOpen(false);
            openReviewDefect(defect.filePath, defect.line);
          }}
          onAddNote={(defect) => {
            setCodeReviewOpen(false);
            openReviewDefect(defect.filePath, defect.line);
            setCommentLine(defect.line ? String(defect.line) : "");
            setCommentBody(
              `[${defect.severity.toUpperCase()}] ${defect.title}: ${defect.detail}`,
            );
            setInspectorTab("notes");
            window.setTimeout(() => commentInputRef.current?.focus(), 0);
          }}
          onSendToRook={(prompt) => {
            setCodeReviewOpen(false);
            onSendNotesToRook(prompt);
          }}
        />
      )}

      {prSelected && (
        <PullRequestComposer
          key={`${project.id}:${branchVersion}:${snapshot?.branch ?? "detached"}`}
          service={service}
          projectId={project.id}
          executions={executions}
          preferences={preferences}
          onSavePreferences={onSavePreferences}
          onSendToRook={onSendNotesToRook}
          onBusyChange={setPrBusy}
          uncommittedCount={
            (snapshot?.changedFiles.length ?? 0) +
            dirtyCount +
            (inlineDirty ? 1 : 0)
          }
        />
      )}

      {!isArchiveMode && (
        <section
          className="rev-checkpoint-strip"
          aria-label="Workspace checkpoints"
        >
          <span className="rev-checkpoint-kicker">RECOVERY // 100 MiB MAX</span>
          <label className="rev-checkpoint-select-label">
            <span>Compare / restore</span>
            <select
              aria-label="Select checkpoint"
              value={
                scopeMode === "last_review" ? (selectedCheckpointId ?? "") : ""
              }
              disabled={loading || actionPending}
              onChange={(event) => handleSelectCheckpoint(event.target.value)}
            >
              <option value="">Working tree vs HEAD</option>
              {(snapshot?.checkpoints ?? []).map((checkpoint) => (
                <option key={checkpoint.id} value={checkpoint.id}>
                  {checkpoint.kind === "manual" ? "MANUAL" : "AUTO"} ·{" "}
                  {checkpoint.label} ·{" "}
                  {new Date(checkpoint.createdAt).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          <span className="rev-checkpoint-summary">
            {(snapshot?.checkpoints ?? []).find(
              (checkpoint) => checkpoint.id === selectedCheckpointId,
            )
              ? `${(((snapshot?.checkpoints ?? []).find((checkpoint) => checkpoint.id === selectedCheckpointId)?.payloadBytes ?? 0) / (1024 * 1024)).toFixed(1)} MiB · ${(snapshot?.checkpoints ?? []).find((checkpoint) => checkpoint.id === selectedCheckpointId)?.fileCount ?? 0} files`
              : `${snapshot?.checkpoints?.length ?? 0} saved · manual protected · latest 5 automatic · tracked files included`}
          </span>
          <input
            aria-label="Manual checkpoint label"
            className="rev-checkpoint-label"
            maxLength={80}
            value={checkpointLabel}
            disabled={actionPending || loading}
            onChange={(event) => setCheckpointLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && checkpointLabel.trim()) {
                event.preventDefault();
                void handleSaveCheckpoint();
              }
            }}
          />
          <button
            type="button"
            className="button button-primary anime-cta-chamfer rev-checkpoint-save"
            disabled={
              actionPending ||
              loading ||
              !checkpointLabel.trim() ||
              dirtyCount > 0 ||
              inlineDirty
            }
            title={
              dirtyCount > 0 || inlineDirty
                ? "Save open editor and diff edits before checkpointing disk."
                : "Save complete workspace checkpoint."
            }
            onClick={() => void handleSaveCheckpoint()}
          >
            Save manual
          </button>
          {(snapshot?.checkpoints ?? []).find(
            (checkpoint) =>
              checkpoint.id === selectedCheckpointId &&
              checkpoint.kind === "manual",
          ) && (
            <button
              type="button"
              className="rev-mini-btn is-danger"
              disabled={actionPending}
              onClick={() => setPendingCheckpointDelete(true)}
              title="Delete selected manual checkpoint"
            >
              Delete
            </button>
          )}
        </section>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {statusMessage && (
        <p className="review-status-note" role="status">
          {statusMessage}
        </p>
      )}
      {!isArchiveMode && (dirtyCount > 0 || inlineDirty) && (
        <div className="verify-dirty-banner" role="status">
          <p>
            <strong>Unsaved edits detected.</strong> Save so the diff and commit
            match disk.
          </p>
          <div className="review-inline-actions">
            {inlineDirty && (
              <button
                type="button"
                className="button button-primary"
                disabled={savingInline}
                onClick={() => void saveInlineEdit()}
              >
                {savingInline ? "Saving…" : "Save diff edit"}
              </button>
            )}
            {dirtyCount > 0 && (
              <button
                type="button"
                className="button button-primary"
                disabled={savingFiles}
                onClick={() =>
                  void onSaveAllDirty().then((ok) => {
                    if (ok) void loadReview();
                  })
                }
              >
                {savingFiles ? "Saving…" : `Save ${dirtyCount} editor tab(s)`}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="review-layout">
        {showSidebar && (
          <aside className="review-files-sidebar" aria-label="Changed files">
            <div className="review-files-sidebar-head">
              <div className="review-files-sidebar-title">
                {!isArchiveMode && viewMode !== "commits" && (
                  <input
                    type="checkbox"
                    aria-label="Select all changed files for commit"
                    checked={
                      visibleFiles.length > 0 &&
                      visibleFiles.every((f) => selectedPaths.includes(f.path))
                    }
                    onChange={(event) => {
                      if (event.target.checked) {
                        setSelectedPaths(visibleFiles.map((f) => f.path));
                      } else {
                        setSelectedPaths([]);
                      }
                    }}
                  />
                )}
                <span>
                  {viewMode === "commits"
                    ? `Commits (${commitsSnapshot?.commits.length ?? 0})`
                    : inWalkthroughMode
                      ? "Story"
                      : `Files (${visibleFiles.length})`}
                </span>
              </div>
              <div
                className="review-view-switch"
                role="group"
                aria-label="Review view mode"
              >
                {hasWalkthrough && (
                  <button
                    type="button"
                    className={`review-view-btn${viewMode === "walkthrough" ? " is-active" : ""}`}
                    onClick={() => setViewMode("walkthrough")}
                  >
                    Story
                  </button>
                )}
                {!isArchiveMode &&
                  impactReport &&
                  impactReport.files.length > 0 && (
                    <button
                      type="button"
                      className={`review-view-btn${viewMode === "role" ? " is-active" : ""}`}
                      onClick={() => setViewMode("role")}
                    >
                      Role
                    </button>
                  )}
                <button
                  type="button"
                  className={`review-view-btn${viewMode === "flat" ? " is-active" : ""}`}
                  onClick={() => setViewMode("flat")}
                >
                  Files
                </button>
                <button
                  type="button"
                  className={`review-view-btn${viewMode === "commits" ? " is-active" : ""}`}
                  onClick={() => setViewMode("commits")}
                >
                  Log
                </button>
              </div>
            </div>

            {viewMode !== "commits" && rawVisibleFiles.length > 0 && (
              <div className="rev-sidebar-filters">
                <input
                  type="search"
                  className="rev-search-input"
                  placeholder="Filter path or symbol…"
                  aria-label="Filter changed files"
                  value={fileSearch}
                  onChange={(e) => setFileSearch(e.currentTarget.value)}
                />
                {!inWalkthroughMode && (
                  <div
                    className="rev-badge-filter-row"
                    role="group"
                    aria-label="Filter by change kind"
                  >
                    {(["all", "new", "mod", "del"] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        className={`rev-filter-chip${badgeFilter === kind ? " is-active" : ""}`}
                        onClick={() => setBadgeFilter(kind)}
                      >
                        {kind.toUpperCase()}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {viewMode === "commits" ? (
              <ReviewCommitTimeline
                commits={commitsSnapshot?.commits ?? []}
                activeHeadSha={compareRange?.headRef}
                loading={commitsLoading}
                error={commitsError}
                onInspectCommit={handleInspectCommit}
                onCompareToHead={handleCompareCommitToHead}
              />
            ) : inWalkthroughMode && walkthrough ? (
              <WalkthroughSidebar
                walkthrough={walkthrough}
                activeStepId={activeWalkthroughStep?.id}
                reviewedIds={reviewedStepIds}
                filter={walkthroughFilter}
                searchQuery={fileSearch}
                onFilterChange={setWalkthroughFilter}
                onSelectStep={selectWalkthroughStep}
                onToggleReviewed={handleToggleStepReviewed}
                onNarrateInRook={handleNarrateWalkthroughInRook}
              />
            ) : (
              <div
                className="review-file-list"
                role="list"
                aria-label="Changed files list"
              >
                {visibleFiles.length === 0 ? (
                  rawVisibleFiles.length === 0 ? (
                    <div className="review-sidebar-empty-state">
                      <p>
                        {scopeMode === "last_review"
                          ? "No edits since checkpoint."
                          : "Working tree is clean."}
                      </p>
                      <button
                        type="button"
                        className="rev-mini-btn"
                        onClick={() => setViewMode("commits")}
                      >
                        Browse git log →
                      </button>
                    </div>
                  ) : (
                    <p className="walkthrough-empty-filter">
                      No changed files match current filters.
                    </p>
                  )
                ) : (
                  groupedVisibleFiles.map((group) => (
                    <div className="review-role-group" key={group.role}>
                      {groupedVisibleFiles.length > 1 && (
                        <span className="review-role-heading">
                          {group.label} ({group.files.length})
                        </span>
                      )}
                      {group.files.map((file) => {
                        const checked = selectedPaths.includes(file.path);
                        const active = selectedFile === file.path;
                        const fileImpact = fileAnalysisByPath.get(file.path);
                        const fileLensEntry =
                          allLensEntries[
                            diffLensKey(project.id, file.path, activeLensScope)
                          ];
                        const fileLens = fileLensEntry?.result;
                        const cleanPath = file.path.replace(/\/+$/, "");
                        const baseName =
                          cleanPath.split("/").at(-1) || cleanPath;
                        const dirName = cleanPath.includes("/")
                          ? cleanPath.slice(0, cleanPath.lastIndexOf("/"))
                          : "";
                        return (
                          <div
                            key={file.path}
                            className={`review-file-row${active ? " is-active" : ""}`}
                            role="listitem"
                            title={fileImpact?.summary ?? file.path}
                          >
                            {!isArchiveMode && (
                              <input
                                type="checkbox"
                                aria-label={`Include ${file.path} in commit`}
                                checked={checked}
                                onChange={(event) =>
                                  setSelectedPaths((current) =>
                                    event.target.checked
                                      ? [...new Set([...current, file.path])]
                                      : current.filter(
                                          (item) => item !== file.path,
                                        ),
                                  )
                                }
                              />
                            )}
                            <button
                              type="button"
                              className="review-file-select"
                              onClick={() => setSelectedFile(file.path)}
                            >
                              <span
                                className={`review-file-badge is-${reviewFileBadgeTone(file.indexStatus, file.worktreeStatus)}`}
                              >
                                {reviewFileBadge(
                                  file.indexStatus,
                                  file.worktreeStatus,
                                )}
                              </span>
                              <span className="review-file-name">
                                <strong>{baseName}</strong>
                                {dirName && <small>{dirName}</small>}
                              </span>
                              {(file.addedLines !== undefined ||
                                file.removedLines !== undefined) && (
                                <span className="rev-file-delta">
                                  +{file.addedLines ?? 0}/-
                                  {file.removedLines ?? 0}
                                </span>
                              )}
                              {fileLensEntry?.status === "running" && (
                                <span
                                  className="rev-file-lens-dot is-running"
                                  title="Gen-Lens: scanning hunks…"
                                />
                              )}
                              {fileLensEntry?.status === "error" && (
                                <span
                                  className="rev-file-lens-dot is-error"
                                  title={`Gen-Lens error: ${fileLensEntry.error?.message ?? "Scan failed"}`}
                                />
                              )}
                              {fileLensEntry?.status === "ready" &&
                                fileLens && (
                                  <span
                                    className={`rev-file-lens-dot is-${fileLens.overallRisk}`}
                                    title={`Gen-Lens: ${fileLens.overallRisk.toUpperCase()} risk · ${fileLens.summary}`}
                                  />
                                )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            )}
          </aside>
        )}

        <div className="review-center">
          {rawVisibleFiles.length > 0 ? (
            <>
              <div className="review-files-bar">
                <span className="review-active-file-path" title={selectedFile}>
                  {selectedFile ?? "Select a file"}
                </span>
                <div className="review-diff-controls">
                  <button
                    type="button"
                    className={`rev-toggle-pill${showBlame ? " is-active" : ""}`}
                    title="Toggle GitLens inline blame annotations (b)"
                    onClick={() => setShowBlame((v) => !v)}
                  >
                    Blame
                  </button>
                  <button
                    type="button"
                    className={`rev-toggle-pill${showLensMarkers ? " is-active" : ""}`}
                    title="Toggle Gen-Lens gutter markers"
                    onClick={() => setShowLensMarkers((v) => !v)}
                  >
                    Lens
                  </button>
                  <button
                    type="button"
                    className={`rev-toggle-pill${hideUnchanged ? " is-active" : ""}`}
                    title="Collapse unchanged code regions"
                    onClick={() => setHideUnchanged((v) => !v)}
                  >
                    Fold
                  </button>
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() => setSideBySide((value) => !value)}
                  >
                    {sideBySide ? "Inline" : "Split"}
                  </button>
                  {selectedFile && (
                    <>
                      <button
                        type="button"
                        className="button button-quiet"
                        onClick={() => onOpenInEditor(selectedFile)}
                      >
                        Editor ↗
                      </button>
                      {selectedIsChangedSinceCheckpoint && (
                        <button
                          type="button"
                          className="button button-quiet"
                          disabled={actionPending}
                          title="Undo only edits made since the last checkpoint"
                          onClick={() =>
                            void handleRevertFile(selectedFile, "checkpoint")
                          }
                        >
                          Undo cp
                        </button>
                      )}
                      {!isArchiveMode && (
                        <button
                          type="button"
                          className="button button-quiet"
                          disabled={actionPending}
                          title="Discard all uncommitted changes in this file"
                          onClick={() =>
                            void handleRevertFile(selectedFile, "head")
                          }
                        >
                          Revert
                        </button>
                      )}
                    </>
                  )}
                  {inlineDirty && (
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={savingInline}
                      onClick={() => void saveInlineEdit()}
                    >
                      {savingInline ? "Saving…" : "Save"}
                    </button>
                  )}
                </div>
              </div>

              {showBlame && activeLineCommit && (
                <div className="rev-blame-hud" role="status">
                  <div className="rev-blame-hud-left">
                    <code className="rev-sha-pill">
                      {activeLineCommit.shortSha}
                    </code>
                    <span>
                      {formatInlineBlameLabel(activeLineCommit)} (L{cursorLine})
                    </span>
                  </div>
                  {!activeLineCommit.uncommitted && (
                    <button
                      type="button"
                      className="rev-mini-btn"
                      onClick={() => handleInspectBlameCommit(activeLineCommit)}
                    >
                      Inspect commit ↗
                    </button>
                  )}
                </div>
              )}

              {inWalkthroughMode && activeWalkthroughStep && walkthrough ? (
                <div
                  className="walkthrough-banner"
                  role="region"
                  aria-label="Active walkthrough step"
                >
                  <div className="walkthrough-banner-top">
                    <div className="walkthrough-banner-heading">
                      <span className="walkthrough-step-counter">
                        Step {activeWalkthroughStep.order} of{" "}
                        {walkthrough.totalSteps}
                      </span>
                      {activeWalkthroughChapter && (
                        <span className="status-pill">
                          {activeWalkthroughChapter.title}
                        </span>
                      )}
                      <strong className="walkthrough-banner-symbol">
                        {stepDisplayTitle(activeWalkthroughStep)}
                      </strong>
                      {activeWalkthroughStep.header && (
                        <code>{activeWalkthroughStep.header}</code>
                      )}
                    </div>
                    <div className="walkthrough-banner-nav">
                      <button
                        type="button"
                        className="button button-quiet"
                        disabled={activeWalkthroughStep.order <= 1}
                        title="Previous step (p)"
                        onClick={() => handleStepOffset(-1)}
                      >
                        ← Prev
                      </button>
                      <button
                        type="button"
                        className="button button-primary anime-cta-chamfer"
                        title="Mark reviewed and jump to next unreviewed step (r)"
                        onClick={handleMarkReviewedAndNext}
                      >
                        {reviewedStepIds.has(activeWalkthroughStep.id)
                          ? "Next →"
                          : "✓ Reviewed & Next"}
                      </button>
                    </div>
                  </div>
                  <div className="walkthrough-banner-bottom">
                    <p className="walkthrough-causal-reason">
                      {activeWalkthroughStep.causalReason}
                    </p>
                    <div className="walkthrough-banner-chips">
                      {activeWalkthroughStep.riskReasons.map((reason) => (
                        <span
                          key={reason}
                          className={`walkthrough-risk-pill is-${activeWalkthroughStep.riskLevel}`}
                        >
                          {reason}
                        </span>
                      ))}
                      <label className="walkthrough-commit-toggle">
                        <input
                          type="checkbox"
                          checked={selectedPaths.includes(
                            activeWalkthroughStep.filePath,
                          )}
                          onChange={(event) =>
                            setSelectedPaths((current) =>
                              event.target.checked
                                ? [
                                    ...new Set([
                                      ...current,
                                      activeWalkthroughStep.filePath,
                                    ]),
                                  ]
                                : current.filter(
                                    (item) =>
                                      item !== activeWalkthroughStep.filePath,
                                  ),
                            )
                          }
                        />
                        <span>In commit</span>
                      </label>
                      {activeHunk && (
                        <>
                          <button
                            type="button"
                            className="button button-quiet"
                            disabled={actionPending || inlineDirty}
                            onClick={() => void handleRevertHunk(activeHunk)}
                          >
                            Revert hunk
                          </button>
                          <button
                            type="button"
                            className="button button-quiet"
                            onClick={() => {
                              setCommentLine(
                                String(
                                  Math.max(
                                    1,
                                    activeHunk.newStart ||
                                      activeHunk.oldStart ||
                                      1,
                                  ),
                                ),
                              );
                              setInspectorTab("notes");
                            }}
                          >
                            Note line
                          </button>
                          {onAskRookWithContext && (
                            <button
                              type="button"
                              className="button button-quiet"
                              onClick={() => handleAskRookAboutHunk(activeHunk)}
                            >
                              Ask Rook why ↗
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                diffPair?.kind === "text" &&
                hunks.length > 0 &&
                activeHunk && (
                  <div
                    className="review-hunk-bar"
                    role="region"
                    aria-label="Hunk controls"
                  >
                    <div className="review-hunk-meta">
                      <strong>
                        Hunk {activeHunkIndex + 1} / {hunks.length}
                      </strong>
                      <code>{activeHunk.header}</code>
                    </div>
                    <div className="review-hunk-actions">
                      <button
                        type="button"
                        className="button button-quiet"
                        disabled={activeHunkIndex <= 0}
                        title="Previous hunk ([)"
                        onClick={() => handleJumpHunk(-1)}
                      >
                        ↑ Prev
                      </button>
                      <button
                        type="button"
                        className="button button-quiet"
                        disabled={activeHunkIndex >= hunks.length - 1}
                        title="Next hunk (])"
                        onClick={() => handleJumpHunk(1)}
                      >
                        ↓ Next
                      </button>
                      {!isArchiveMode && (
                        <button
                          type="button"
                          className="button button-quiet"
                          disabled={actionPending || inlineDirty}
                          onClick={() => void handleRevertHunk(activeHunk)}
                        >
                          Revert hunk
                        </button>
                      )}
                      <button
                        type="button"
                        className="button button-quiet"
                        onClick={() => {
                          setCommentLine(
                            String(
                              Math.max(
                                1,
                                activeHunk.newStart || activeHunk.oldStart || 1,
                              ),
                            ),
                          );
                          setInspectorTab("notes");
                        }}
                      >
                        Note line
                      </button>
                      {onAskRookWithContext && (
                        <button
                          type="button"
                          className="button button-quiet"
                          onClick={() => handleAskRookAboutHunk(activeHunk)}
                        >
                          Ask Rook why ↗
                        </button>
                      )}
                    </div>
                  </div>
                )
              )}

              {activeLensHunk && (
                <div
                  className="rev-lens-strip"
                  role="region"
                  aria-label="Gen-Lens hunk summary"
                >
                  <div className="rev-lens-strip-main">
                    <span className="rev-kicker">GEN-LENS</span>
                    <span className={`rev-risk-pill is-${activeLensHunk.risk}`}>
                      {activeLensHunk.risk.toUpperCase()}
                    </span>
                    <span className="rev-lens-strip-text">
                      {activeLensHunk.intent}
                    </span>
                  </div>
                  {activeLensHunk.findings.length > 0 && (
                    <button
                      type="button"
                      className="rev-mini-btn"
                      onClick={() => setInspectorTab("lens")}
                    >
                      {activeLensHunk.findings.length} finding(s) →
                    </button>
                  )}
                </div>
              )}

              <div className="review-diff-surface">
                {diffPair?.kind === "text" ? (
                  <Suspense
                    fallback={
                      <p className="editor-loading">Loading diff editor…</p>
                    }
                  >
                    <ReviewDiffEditor
                      path={diffPair.path}
                      original={diffPair.original ?? ""}
                      modified={editedContent ?? diffPair.modified ?? ""}
                      theme={preferences.theme}
                      fontSize={preferences.editorFontSize}
                      sideBySide={sideBySide}
                      readOnly={isArchiveMode || diffPair.status === "deleted"}
                      revealLine={revealModifiedLine}
                      blame={blame}
                      showBlame={showBlame}
                      hideUnchanged={hideUnchanged}
                      lensResult={activeLensEntry?.result}
                      showLensMarkers={showLensMarkers}
                      onCursorLineChange={setCursorLine}
                      onChange={setEditedContent}
                    />
                  </Suspense>
                ) : diffPair ? (
                  <p className="review-binary-note">
                    {diffPair.kind === "binary"
                      ? "Binary file diff cannot be edited inline."
                      : "File exceeds the 1 MiB inline diff limit."}
                  </p>
                ) : diffLoading ? (
                  <p className="editor-loading">Loading diff…</p>
                ) : null}
              </div>
            </>
          ) : (
            <div className="rev-standby-plate">
              {loading ? (
                <div className="rev-standby-head">
                  <span className="rev-reticle-badge" aria-hidden="true">
                    ⌖
                  </span>
                  <div>
                    <span className="rev-kicker">REV-01 // TELEMETRY SCAN</span>
                    <h2>Scanning working tree…</h2>
                  </div>
                </div>
              ) : (
                <>
                  <div className="rev-standby-head">
                    <span className="rev-reticle-badge" aria-hidden="true">
                      ⌖
                    </span>
                    <div>
                      <span className="rev-kicker">
                        REV-01 //{" "}
                        {scopeMode === "last_review"
                          ? "CHECKPOINT CLEAN"
                          : "WORKING TREE STANDBY"}
                      </span>
                      <h2>
                        {scopeMode === "last_review" &&
                        (snapshot?.changedFiles.length ?? 0) > 0
                          ? "No edits since last checkpoint"
                          : "Working tree is clean"}
                      </h2>
                    </div>
                  </div>
                  <p className="rev-muted-copy">
                    {scopeMode === "last_review" &&
                    (snapshot?.changedFiles.length ?? 0) > 0
                      ? "Switch to 01 Working Tree to inspect earlier changes, or open a recent commit below via GitLens Archive Compare."
                      : "No uncommitted working-tree edits detected. Inspect any recent commit below, browse commit history, or return to the editor."}
                  </p>

                  <div
                    className="rev-standby-specs"
                    role="region"
                    aria-label="Working tree telemetry"
                  >
                    <div className="rev-standby-spec-tile">
                      <span className="rev-spec-label">BRANCH</span>
                      <strong className="rev-spec-val is-cyan">
                        {snapshot?.branch || "main"}
                      </strong>
                      <small className="rev-spec-sub">Repository HEAD</small>
                    </div>
                    <div className="rev-standby-spec-tile">
                      <span className="rev-spec-label">STATUS</span>
                      <strong className="rev-spec-val is-green">
                        TREE CLEAN
                      </strong>
                      <small className="rev-spec-sub">
                        No uncommitted diffs
                      </small>
                    </div>
                    <div className="rev-standby-spec-tile">
                      <span className="rev-spec-label">LATEST COMMIT</span>
                      <strong className="rev-spec-val is-brass">
                        {snapshot?.lastCommitSha
                          ? snapshot.lastCommitSha.slice(0, 10)
                          : "HEAD"}
                      </strong>
                      <small className="rev-spec-sub">
                        {commitsSnapshot?.commits[0]?.subject
                          ? commitsSnapshot.commits[0].subject.slice(0, 36) +
                            "…"
                          : "Up to date"}
                      </small>
                    </div>
                    <div className="rev-standby-spec-tile">
                      <span className="rev-spec-label">QUALITY GATE</span>
                      <strong className="rev-spec-val">
                        {latestQualityRun?.status
                          ? latestQualityRun.status.toUpperCase()
                          : "READY"}
                      </strong>
                      <small className="rev-spec-sub">
                        {latestQualityStale
                          ? "Analysis stale"
                          : "Analyzers armed"}
                      </small>
                    </div>
                  </div>

                  <div
                    className="rev-standby-actions"
                    role="group"
                    aria-label="Review actions"
                  >
                    <button
                      type="button"
                      className="button button-quiet"
                      onClick={() => onOpenInEditor("")}
                    >
                      Open Editor ↗
                    </button>
                    <button
                      type="button"
                      className="button button-quiet"
                      onClick={() => onOpenQuality()}
                    >
                      Code Quality ↗
                    </button>
                    <button
                      type="button"
                      className="button button-primary anime-cta-chamfer"
                      onClick={() => setViewMode("commits")}
                    >
                      Browse Git Log ({commitsSnapshot?.commits.length ?? 0}) ↗
                    </button>
                  </div>

                  {(commitsSnapshot?.commits.length ?? 0) > 0 && (
                    <div className="rev-standby-commits">
                      <span className="rev-kicker">
                        RECENT COMMITS // ARCHIVE
                      </span>
                      {commitsSnapshot!.commits.slice(0, 12).map((commit) => (
                        <div
                          key={commit.sha}
                          className="rev-standby-commit-row"
                        >
                          <div className="rev-standby-commit-info">
                            <code className="rev-commit-sha">
                              {commit.shortSha}
                            </code>
                            <strong>{commit.subject}</strong>
                            <span className="rev-commit-author">
                              {commit.author}
                            </span>
                            <span className="rev-commit-age">
                              {formatRelativeAge(commit.committedAt)}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="rev-mini-btn"
                            onClick={() => handleInspectCommit(commit)}
                          >
                            Inspect ↗
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <ReviewInspectorDock
          tab={inspectorTab}
          onTabChange={setInspectorTab}
          snapshot={snapshot}
          selectedFile={selectedFile}
          cursorLine={cursorLine}
          blame={blame}
          activeHunk={activeHunk}
          lensEntry={activeLensEntry}
          lensStale={activeLensStale}
          allLensEntries={allLensEntries}
          batchLensProgress={batchLensProgress}
          allFiles={rawVisibleFiles}
          onSelectFile={setSelectedFile}
          scope={activeLensScope}
          impactReport={impactReport}
          activeFileImpact={activeFileImpact}
          isArchiveMode={isArchiveMode}
          isCheckpointScope={
            scopeMode === "last_review" && Boolean(selectedCheckpointId)
          }
          selectedPaths={selectedPaths}
          fileComments={fileComments}
          unresolvedCount={unresolvedCount}
          commentBody={commentBody}
          commentLine={commentLine}
          commentInputRef={commentInputRef}
          onCommentBodyChange={setCommentBody}
          onCommentLineChange={setCommentLine}
          onAddComment={handleAddComment}
          onToggleComment={handleToggleComment}
          onSendNotesToRook={handleSendNotesToRook}
          onRunDiffLens={handleRunSingleFileDiffLens}
          onCancelDiffLens={handleCancelDiffLens}
          onLensFindingToNote={handleLensFindingToNote}
          onLensFindingAskRook={handleLensFindingAskRook}
          onLensFindingFixRook={handleLensFindingFixRook}
          onInspectBlameCommit={handleInspectBlameCommit}
          onOpenInEditor={onOpenInEditor}
          onOpenVerify={onOpenVerify}
          onOpenQuality={onOpenQuality}
          latestQualityRun={latestQualityRun}
          latestQualityStale={latestQualityStale}
          executions={executions}
          recipes={recipes}
          workspaceTrusted={workspaceTrusted}
          actionPending={actionPending}
          commitMessage={commitMessage}
          allowUnverified={allowUnverified}
          onCommitMessageChange={setCommitMessage}
          onAllowUnverifiedChange={setAllowUnverified}
          onCommit={handleCommit}
          commitError={commitError}
          identityDraft={identityDraft}
          onIdentityDraftChange={(patch) =>
            setIdentityDraft((draft) =>
              draft ? { ...draft, ...patch } : draft,
            )
          }
          onSaveIdentity={handleSaveGitIdentity}
          onCancelIdentity={() => {
            setIdentityDraft(undefined);
            setCommitError(undefined);
          }}
          onRunQuickRecipe={onRunQuickRecipe}
          onRunQuickCheck={onRunQuickCheck}
          comparisons={comparisons}
          projectId={project.id}
          onReloadReview={() => loadReview()}
          onError={setError}
        />
      </div>

      <dialog
        ref={revertDialogRef}
        className="anime-modal close-window-modal"
        aria-labelledby="review-revert-title"
        aria-describedby="review-revert-desc"
        onCancel={(event) => {
          if (actionPending) {
            event.preventDefault();
            return;
          }
          setPendingRevert(null);
        }}
      >
        <div className="anime-modal-frame is-warning">
          <svg
            className="anime-modal-reticles"
            viewBox="0 0 520 320"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d="M2 16V2H16" />
            <path d="M504 2H518V16" />
            <path d="M2 304V318H16" />
            <path d="M504 318H518V304" />
          </svg>
          <header className="anime-modal-head">
            <div className="anime-modal-head-left">
              <span
                className="anime-modal-beacon is-warning"
                aria-hidden="true"
              />
              <span className="anime-modal-code is-warning">
                REVIEW // CONFIRM REVERT
              </span>
            </div>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Cancel revert"
              disabled={actionPending}
              onClick={() => setPendingRevert(null)}
            >
              ×
            </button>
          </header>
          <div className="close-window-body">
            <h1 id="review-revert-title" className="close-window-title">
              {pendingRevert?.kind === "hunk"
                ? `Revert hunk ${pendingRevert.hunk.header}?`
                : pendingRevert?.target === "checkpoint"
                  ? "Undo changes since checkpoint?"
                  : "Discard changes and revert to HEAD?"}
            </h1>
            <p id="review-revert-desc" className="close-window-desc">
              {pendingRevert?.kind === "hunk"
                ? `Restore hunk ${pendingRevert.hunk.header} in "${pendingRevert.path}" back to ${workingBaseline === "last_review" ? "the last checkpoint" : "HEAD"}.`
                : pendingRevert?.target === "checkpoint"
                  ? `Revert "${pendingRevert.path}" back to the last checkpoint.`
                  : pendingRevert
                    ? `Discard all uncommitted edits in "${pendingRevert.path}" and restore HEAD.`
                    : ""}
            </p>
          </div>
          <footer className="close-window-actions">
            <button
              type="button"
              className="button button-quiet"
              disabled={actionPending}
              onClick={() => setPendingRevert(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button anime-btn-danger anime-cta-chamfer"
              autoFocus
              disabled={actionPending}
              onClick={() => void confirmPendingRevert()}
            >
              {actionPending ? "Reverting…" : "Revert"}
            </button>
          </footer>
        </div>
      </dialog>
      <dialog
        ref={checkpointDeleteDialogRef}
        className="anime-modal close-window-modal"
        aria-labelledby="checkpoint-delete-title"
        onCancel={(event) => {
          if (actionPending) {
            event.preventDefault();
            return;
          }
          setPendingCheckpointDelete(false);
        }}
      >
        <div className="anime-modal-frame is-warning">
          <header className="anime-modal-head">
            <span className="anime-modal-code is-warning">
              REVIEW // CHECKPOINT
            </span>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Cancel checkpoint deletion"
              onClick={() => setPendingCheckpointDelete(false)}
            >
              ×
            </button>
          </header>
          <div className="close-window-body">
            <h1 id="checkpoint-delete-title" className="close-window-title">
              Delete manual checkpoint?
            </h1>
            <p className="close-window-desc">
              This removes only selected manual checkpoint. Automatic
              checkpoints and workspace files stay unchanged.
            </p>
          </div>
          <footer className="close-window-actions">
            <button
              type="button"
              className="button button-quiet"
              onClick={() => setPendingCheckpointDelete(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button anime-btn-danger anime-cta-chamfer"
              autoFocus
              disabled={actionPending}
              onClick={() => void handleDeleteCheckpoint()}
            >
              Delete checkpoint
            </button>
          </footer>
        </div>
      </dialog>
    </section>
  );
}
