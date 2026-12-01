import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { navigationItems, screenTitles } from "./app/navigation";
import laplaceLogo from "./assets/brand/laplace-logo.png";
import { AppServiceError, type AppService } from "./services/app-service";
import type {
  AppEvent,
  EditorDiagnostic,
  ProjectSummary,
  ProjectSymbolEntry,
  QualityRun,
  ReviewDiffBaseline,
  RookContextChip,
  RookMode,
  UiPreferences,
} from "./services/contracts";
import {
  defaultInspectorWidth,
  useAppStore,
  type PageId,
} from "./state/app-store";
import { useRookStore } from "./state/rook-store";
import {
  useWorkspaceStore,
  type EditorDocument,
} from "./state/workspace-store";
import {
  collectOpenTabPaths,
  getAdjacentWindowId,
  getWindowDirtyDocuments,
  type WorkspaceWindow,
} from "./state/workspace-windows";
import {
  clearMonacoExtraLibs,
  disposeProjectMonacoModels,
} from "./features/editor/monaco-lifecycle";
import {
  ContextLensScreen,
  type ReturnSourceAnchor,
} from "./features/context/ContextLensScreen";
import type {
  EditorCursorState,
  EditorSelection,
} from "./features/editor/EditorContextInspector";
import type { PendingInlinePatch } from "./features/editor/InlinePatchOverlay";
import { QuickOpenDialog } from "./features/editor/QuickOpenDialog";
import { WorkspaceScreen } from "./features/editor/WorkspaceScreen";
import { cancelProjectXRays } from "./features/editor/xray-runner";
import {
  MAX_EDITOR_SPLITS,
  closeEditorGroup,
  closeTabInGroup,
  countEditorGroups,
  cycleFocusedGroup,
  deserializeSplitLayout,
  equalizeSplitBranch,
  findAdjacentEditorGroup,
  findEditorGroup,
  listEditorGroups,
  openDocumentInGroup,
  pruneLayoutKeys,
  remapLayoutKeys,
  removeDocumentFromLayout,
  resizeSplitBranch,
  selectTabInGroup,
  serializeSplitLayout,
  splitEditorGroup,
  type SplitDirection,
  type SplitNavDirection,
} from "./features/editor/split-layout";
import {
  applyExternalReload,
  dismissExternalChangeKeepingEdits,
  isMutatingRookTool,
  pruneDocumentsForDelete,
  reconcileDocumentWithDisk,
  remapDocumentsForRename,
} from "./features/editor/workspace-sync";
import { ProjectPulseHome } from "./features/home/ProjectPulseHome";
import { WorkspaceReviewScreen } from "./features/review/WorkspaceReviewScreen";
import {
  appendSegmentTextDelta,
  completeSegmentText,
  extractReadFileFromToolSummary,
  extractTouchedFileFromToolSummary,
  finishSegmentTool,
  joinRookTurnText,
  nextSegmentTextStart,
  upsertSegmentTool,
} from "./features/rook/rook-markdown";
import { SettingsScreen } from "./features/settings/SettingsScreen";
import { SecurityScreen } from "./features/security/SecurityScreen";
import { checkRookModelAvailability } from "./features/editor/file-xray";
import { QualityScreen } from "./features/quality/QualityScreen";
import type { QualityRemediationLaunchRequest } from "./features/quality/quality-remediation";
import type { SecurityRemediationLaunchRequest } from "./features/security/security-remediation";
import type { SecurityFinding } from "./features/security/security-domain";
import {
  buildConsultFindingPrompt,
  type DeepReviewAssessment,
} from "./features/security/security-review";
import { CloseWindowConfirmModal } from "./features/shell/CloseWindowConfirmModal";
import { ProjectTrustModal } from "./features/shell/ProjectTrustModal";
import {
  CommandPalette,
  type PaletteCommand,
} from "./features/shell/CommandPalette";
import { TopbarPulse } from "./features/shell/TopbarPulse";
import {
  WindowSwitcherModal,
  type WindowSwitcherItem,
} from "./features/shell/WindowSwitcherModal";
import { ToolsScreen } from "./features/tools/ToolsScreen";

interface AppProps {
  service: AppService;
  browserPreview?: boolean;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = error.message;
    if (typeof message === "string") return message;
  }
  return fallback;
}

function headerNavIcon(id: PageId, fallbackSymbol: string) {
  switch (id) {
    case "editor":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.25"
            y="2.75"
            width="11.5"
            height="10.5"
            rx="1.75"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path d="M6 2.75v10.5" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "changes":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="4.75"
            cy="4.25"
            r="1.5"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <circle
            cx="4.75"
            cy="11.75"
            r="1.5"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <circle
            cx="11.25"
            cy="6.25"
            r="1.5"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="M4.75 5.75v4.5M11.25 7.75v1.75a2.25 2.25 0 0 1-2.25 2.25H6.25"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case "context":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 2.25 13.5 8 8 13.75 2.5 8Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <circle cx="8" cy="8" r="1.45" fill="currentColor" />
        </svg>
      );
    case "security":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 1.75 13 3.6v3.75c0 3.12-2.14 5.57-5 6.9-2.86-1.33-5-3.78-5-6.9V3.6L8 1.75Z"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <path
            d="m5.8 7.9 1.45 1.45 3-3.1"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "tools":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.5"
            y="2.5"
            width="4.5"
            height="4.5"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <rect
            x="9"
            y="2.5"
            width="4.5"
            height="4.5"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <rect
            x="2.5"
            y="9"
            width="4.5"
            height="4.5"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="M11.25 9v4.5M9 11.25h4.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case "quality":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.5"
            y="2.5"
            width="11"
            height="11"
            rx="1.75"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="m5.25 8.25 1.9 1.9 3.6-3.8"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "settings":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="8"
            cy="8"
            r="2.2"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="M8 2.25v1.3M8 12.45v1.3M2.25 8h1.3M12.45 8h1.3M3.9 3.9l.95.95M11.15 11.15l.95.95M12.1 3.9l-.95.95M4.85 11.15l-.95.95"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    default:
      return (
        <span className="system-nav-fallback-symbol" aria-hidden="true">
          {fallbackSymbol}
        </span>
      );
  }
}

function renderAnimeEmptyEmblem() {
  return (
    <div className="editor-empty-emblem" aria-hidden="true">
      <svg
        className="editor-empty-reticles"
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
      >
        <path d="M2 12V2H12" />
        <path d="M52 2H62V12" />
        <path d="M2 52V62H12" />
        <path d="M52 62H62V52" />
      </svg>
      <img className="editor-placeholder-logo" src={laplaceLogo} alt="" />
    </div>
  );
}

export function App({ service, browserPreview = false }: AppProps) {
  const page = useAppStore((s) => s.page);
  const preferences = useAppStore((s) => s.preferences);
  const setPage = useAppStore((s) => s.navigate);
  const setPreferences = useAppStore((s) => s.setPreferences);
  const setRightPanelTab = useAppStore((s) => s.setRightPanelTab);
  const setRookExpanded = useAppStore((s) => s.setRookExpanded);
  const bottomDrawerTab = useAppStore((s) => s.bottomDrawerTab);
  const setBottomDrawerTab = useAppStore((s) => s.setBottomDrawerTab);

  const windows = useWorkspaceStore((s) => s.windows);
  const activeWindowId = useWorkspaceStore((s) => s.activeWindowId);
  const activeProject = useWorkspaceStore((s) => s.activeProject);
  const recentProjects = useWorkspaceStore((s) => s.recentProjects);
  const workspaceTrusted = useWorkspaceStore((s) => s.workspaceTrusted);
  const workspacePulse = useWorkspaceStore((s) => s.workspacePulse);
  const projectEntries = useWorkspaceStore((s) => s.projectEntries);
  const projectEntriesTruncated = useWorkspaceStore(
    (s) => s.projectEntriesTruncated,
  );
  const projectDirectory = useWorkspaceStore((s) => s.projectDirectory);
  const selectedFilePath = useWorkspaceStore((s) => s.selectedFilePath);
  const selectedFile = useWorkspaceStore((s) => s.selectedFile);
  const documents = useWorkspaceStore((s) => s.documents);
  const activeDocumentKey = useWorkspaceStore((s) => s.activeDocumentKey);
  const editorLayout = useWorkspaceStore((s) => s.editorLayout);
  const focusedGroupId = useWorkspaceStore((s) => s.focusedGroupId);
  const savingFiles = useWorkspaceStore((s) => s.savingFiles);
  const projectPending = useWorkspaceStore((s) => s.projectPending);
  const projectError = useWorkspaceStore((s) => s.projectError);
  const workspaceSyncVersion = useWorkspaceStore((s) => s.workspaceSyncVersion);
  const lastSyncedAt = useWorkspaceStore((s) => s.lastSyncedAt);
  const executions = useWorkspaceStore((s) => s.executions);
  const projectRecipes = useWorkspaceStore((s) => s.projectRecipes);
  const verifyChangeId = useWorkspaceStore((s) => s.verifyChangeId);
  const reviewInitialSelectedPaths = useWorkspaceStore(
    (s) => s.reviewInitialSelectedPaths,
  );
  const reviewBaseline = useWorkspaceStore((s) => s.reviewBaseline);
  const editorGitStatus = useWorkspaceStore((s) => s.editorGitStatus);

  const setRecentProjects = useWorkspaceStore((s) => s.setRecentProjects);
  const setWorkspaceTrusted = useWorkspaceStore((s) => s.setWorkspaceTrusted);
  const setWorkspacePulse = useWorkspaceStore((s) => s.setWorkspacePulse);
  const setProjectEntries = useWorkspaceStore((s) => s.setProjectEntries);
  const setProjectDirectory = useWorkspaceStore((s) => s.setProjectDirectory);
  const setSelectedFile = useWorkspaceStore((s) => s.setSelectedFile);
  const setDocuments = useWorkspaceStore((s) => s.setDocuments);
  const setActiveDocumentKey = useWorkspaceStore((s) => s.setActiveDocumentKey);
  const setEditorLayout = useWorkspaceStore((s) => s.setEditorLayout);
  const setFocusedGroupId = useWorkspaceStore((s) => s.setFocusedGroupId);
  const setSavingFiles = useWorkspaceStore((s) => s.setSavingFiles);
  const setProjectPending = useWorkspaceStore((s) => s.setProjectPending);
  const setProjectError = useWorkspaceStore((s) => s.setProjectError);
  const bumpSyncVersion = useWorkspaceStore((s) => s.bumpSyncVersion);
  const setLastSyncedAt = useWorkspaceStore((s) => s.setLastSyncedAt);
  const setChanges = useWorkspaceStore((s) => s.setChanges);
  const setExecutions = useWorkspaceStore((s) => s.setExecutions);
  const setProjectRecipes = useWorkspaceStore((s) => s.setProjectRecipes);
  const setReviewTarget = useWorkspaceStore((s) => s.setReviewTarget);
  const setEditorGitStatus = useWorkspaceStore((s) => s.setEditorGitStatus);

  const rookSession = useRookStore((s) => s.session);
  const rookMode = useRookStore((s) => s.mode);
  const rookStartupPending = useRookStore((s) => s.startupPending);
  const rookRunId = useRookStore((s) => s.runId);
  const rookSessions = useRookStore((s) => s.sessions);
  const rookSessionStorage = useRookStore((s) => s.sessionStorage);
  const rookPermissionPending = useRookStore((s) => s.permissionPending);
  const rookActiveWorktree = useRookStore((s) => s.activeWorktree);
  const securityBatch = useRookStore((s) => s.securityBatch);
  const qualityBatch = useRookStore((s) => s.qualityBatch);
  const rookCurrentModel = useRookStore((s) => s.currentModel);
  const rookProviders = useRookStore((s) => s.providers);
  const rookRestartRequestNonce = useRookStore(
    (s) => s.rookRestartRequestNonce,
  );
  const handledRookRestartNonce = useRef(rookRestartRequestNonce);
  useEffect(() => {
    if (rookRestartRequestNonce === handledRookRestartNonce.current) return;
    handledRookRestartNonce.current = rookRestartRequestNonce;
    void restartRookSession();
  }, [rookRestartRequestNonce]);
  const [latestQuality, setLatestQuality] = useState<{
    projectId: string;
    run: QualityRun | null;
    stale: boolean;
  } | null>(null);
  const handleLatestQualityChange = useCallback(
    (projectId: string, run: QualityRun | null, stale: boolean) => {
      setLatestQuality((prev) =>
        prev &&
        prev.projectId === projectId &&
        prev.run === run &&
        prev.stale === stale
          ? prev
          : { projectId, run, stale },
      );
    },
    [],
  );

  const [visitedWorkbenchPages, setVisitedWorkbenchPages] = useState<
    Set<PageId>
  >(() => new Set([page]));
  const [qualityScanning, setQualityScanning] = useState(false);
  const [toolsHasDraft, setToolsHasDraft] = useState(false);

  useEffect(() => {
    setVisitedWorkbenchPages((prev) => {
      if (prev.has(page)) return prev;
      const next = new Set(prev);
      next.add(page);
      return next;
    });
  }, [page]);

  const activeProjectId = activeProject?.id;
  useEffect(() => {
    setVisitedWorkbenchPages(new Set([page]));
    setToolsHasDraft(false);
    setQualityScanning(false);
  }, [activeProjectId]);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [windowSwitcherOpen, setWindowSwitcherOpen] = useState(false);
  const [pendingCloseWindowId, setPendingCloseWindowId] = useState<
    string | null
  >(null);
  const [closeWindowError, setCloseWindowError] = useState<string>();
  const [trustModal, setTrustModal] = useState<{
    reason?: string;
    onApproved?: () => void;
  } | null>(null);
  const [trustBusy, setTrustBusy] = useState(false);
  const [trustError, setTrustError] = useState<string>();
  const [shortcutLeader, setShortcutLeader] = useState<"ctrl-b" | null>(null);
  const [paneFocusNonce, setPaneFocusNonce] = useState(0);
  const [xrayTriggerNonce, setXrayTriggerNonce] = useState(0);
  const [splitLimitNotice, setSplitLimitNotice] = useState<string | null>(null);
  const shortcutLeaderRef = useRef<"ctrl-b" | null>(null);
  const leaderTimerRef = useRef<number | undefined>(undefined);
  const splitLimitTimerRef = useRef<number | undefined>(undefined);
  const windowSwitchEpochRef = useRef(0);
  const hydratingWindowIdRef = useRef<string | null>(null);
  const [paletteFiles, setPaletteFiles] = useState<string[]>([]);
  const [paletteSymbols, setPaletteSymbols] = useState<ProjectSymbolEntry[]>(
    [],
  );
  const [paletteLoadingExtras, setPaletteLoadingExtras] = useState(false);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [preferencesError, setPreferencesError] = useState<string>();
  const [rookDevSettings, setRookDevSettings] =
    useState<import("./services/contracts").RookDevSettings>();
  const [rookDevError, setRookDevError] = useState<string>();
  const [nativeResult, setNativeResult] = useState<string>();
  const [nativeError, setNativeError] = useState<AppServiceError>();
  const [nativeEvent, setNativeEvent] = useState<AppEvent>();
  const [nativePending, setNativePending] = useState(false);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [quickOpenFiles, setQuickOpenFiles] = useState<string[]>([]);
  const [quickOpenLoading, setQuickOpenLoading] = useState(false);
  const [revealTarget, setRevealTarget] = useState<{
    key: string;
    line: number;
    column?: number;
    nonce: number;
  } | null>(null);
  const [editorSelection, setEditorSelection] =
    useState<EditorSelection | null>(null);
  const [editorCursor, setEditorCursor] = useState<EditorCursorState | null>(
    null,
  );
  const [editorDiagnostics, setEditorDiagnostics] = useState<
    EditorDiagnostic[]
  >([]);
  const [returnSourceAnchor, setReturnSourceAnchor] =
    useState<ReturnSourceAnchor | null>(null);
  const [contextFocusPath, setContextFocusPath] = useState<string>();
  const [inlinePatch, setInlinePatch] = useState<PendingInlinePatch | null>(
    null,
  );
  const [inlinePatchSaving, setInlinePatchSaving] = useState(false);
  const [inlinePatchError, setInlinePatchError] = useState<string>();
  const [recoveredDraftNotice, setRecoveredDraftNotice] = useState<string>();
  const [rookFocusNonce, setRookFocusNonce] = useState(0);

  const [navHistory, setNavHistory] = useState<
    { page: PageId; filePath?: string; line?: number }[]
  >([{ page: "home" }]);
  const [navHistoryIndex, setNavHistoryIndex] = useState(0);

  const rookStarting = useRef(false);
  const rookProjectId = useRef<string | undefined>(undefined);
  const rookAttemptedProjectId = useRef<string | undefined>(undefined);
  const rookDraftByProject = useRef<Record<string, string>>({});
  const rookToolNamesRef = useRef(new Map<string, string>());
  const syncInFlightRef = useRef(false);
  const syncQueuedRef = useRef(false);
  const draftTimersRef = useRef<Map<string, number>>(new Map());
  const navSkipRecordRef = useRef(false);

  const documentsRef = useRef(documents);
  const projectDirectoryRef = useRef(projectDirectory);
  const rookModeRef = useRef(rookMode);
  documentsRef.current = documents;
  projectDirectoryRef.current = projectDirectory;
  rookModeRef.current = rookMode;

  function navigateTo(nextPage: PageId) {
    if (nextPage === "rook") {
      setRightPanelTab("rook");
      setPage("editor");
      if (preferences.inspectorCollapsed) {
        void savePreferences({ ...preferences, inspectorCollapsed: false });
      }
      setRookFocusNonce((n) => n + 1);
      return;
    }
    if (nextPage === "verify") {
      setBottomDrawerTab("verify");
      setPage("editor");
      if (preferences.bottomDrawerCollapsed) {
        void savePreferences({
          ...preferences,
          bottomDrawerCollapsed: false,
        });
      }
      return;
    }
    setPage(nextPage);
  }

  function recordNav(nextPage: PageId, filePath?: string, line?: number) {
    if (navSkipRecordRef.current) return;
    setNavHistory((current) => {
      const sliced = current.slice(0, navHistoryIndex + 1);
      const last = sliced.at(-1);
      if (
        last &&
        last.page === nextPage &&
        last.filePath === filePath &&
        last.line === line
      ) {
        return sliced;
      }
      const next = [...sliced, { page: nextPage, filePath, line }].slice(-40);
      setNavHistoryIndex(next.length - 1);
      return next;
    });
  }

  function navigateTracked(nextPage: PageId) {
    const resolved: PageId =
      nextPage === "rook" || nextPage === "verify" ? "editor" : nextPage;
    navigateTo(nextPage);
    recordNav(resolved);
  }

  function navigateHistoryStep(delta: -1 | 1) {
    const nextIdx = navHistoryIndex + delta;
    const entry = navHistory[nextIdx];
    if (!entry) return;
    navSkipRecordRef.current = true;
    setNavHistoryIndex(nextIdx);
    navigateTo(entry.page);
    if (entry.page === "editor" && entry.filePath) {
      void openProjectFile(entry.filePath, { line: entry.line });
    }
    queueMicrotask(() => {
      navSkipRecordRef.current = false;
    });
  }

  function focusDockedRook() {
    setRookExpanded(false);
    setRightPanelTab("rook");
    setPage("editor");
    if (preferences.inspectorCollapsed) {
      void savePreferences({ ...preferences, inspectorCollapsed: false });
    }
    setRookFocusNonce((n) => n + 1);
    recordNav("editor");
  }

  function openTerminalWithCommand(command?: string) {
    setBottomDrawerTab("terminal");
    if (preferences.bottomDrawerCollapsed) {
      void savePreferences({
        ...preferences,
        bottomDrawerCollapsed: false,
      });
    }
    navigateTracked("editor");
    if (command && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(command).catch(() => undefined);
    }
  }

  async function refreshWorkspacePulse(projectId: string) {
    if (browserPreview || !projectId) return;
    const pulse = await service.getWorkspacePulse(projectId).catch(() => null);
    if (pulse && rookProjectId.current === projectId) {
      setWorkspacePulse(pulse);
    }
  }

  useEffect(() => {
    if (browserPreview) return;
    let mounted = true;
    let unlisten: (() => void) | undefined;
    void service
      .getPreferences()
      .then((loaded) => {
        if (mounted) setPreferences(loaded);
      })
      .catch(() => {
        if (mounted) {
          setPreferencesError("Saved display preferences could not be loaded.");
        }
      });
    void service
      .getRookDevSettings()
      .then((settings) => {
        if (mounted) {
          setRookDevSettings(settings);
          if (settings.checkoutPath) {
            void service
              .setRookDevCheckout(settings.checkoutPath)
              .then(setRookDevSettings)
              .catch((error) => {
                setRookDevError(
                  errorMessage(
                    error,
                    "The saved Rook checkout is no longer valid.",
                  ),
                );
              });
          }
        }
      })
      .catch((error) => {
        if (mounted) {
          if (import.meta.env.DEV) {
            setRookDevSettings({ enabled: true, checkoutPath: null });
          }
          setRookDevError(
            errorMessage(error, "Rook developer settings could not be loaded."),
          );
        }
      });
    void service
      .getRecentProjects()
      .then((projects) => {
        if (mounted) setRecentProjects(projects);
      })
      .catch(() => {
        if (mounted) setProjectError("Recent projects could not be loaded.");
      });
    void service
      .listen((event) => {
        if (mounted) setNativeEvent(event);
      })
      .then((stop) => {
        if (mounted) unlisten = stop;
        else stop();
      })
      .catch(() => {
        if (mounted) {
          setNativeError(
            new AppServiceError(
              "event_listener_unavailable",
              "The native event listener could not be started.",
              "",
              true,
            ),
          );
        }
      });
    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [
    browserPreview,
    service,
    setPreferences,
    setProjectError,
    setRecentProjects,
  ]);

  useEffect(() => {
    if (browserPreview || !activeProject) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void service
      .listenWorkspaceFsChanged((event) => {
        if (event.projectId !== activeProject.id) return;
        void syncWorkspaceFromDisk(activeProject.id);
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, browserPreview, service]);

  function flushDraftTimersForProject(projectId: string, persist: boolean) {
    const prefix = `${projectId}\0`;
    for (const [key, timer] of draftTimersRef.current.entries()) {
      if (!key.startsWith(prefix)) continue;
      window.clearTimeout(timer);
      draftTimersRef.current.delete(key);
      if (persist && !browserPreview) {
        const doc = documentsRef.current.find((item) => item.key === key);
        if (doc) {
          if (doc.content === doc.savedContent) {
            void service
              .deleteEditorDraft(doc.projectId, doc.path)
              .catch(() => undefined);
          } else {
            void service
              .saveEditorDraft(
                doc.projectId,
                doc.path,
                doc.savedContent,
                doc.content,
              )
              .catch(() => undefined);
          }
        }
      }
    }
  }

  function transitionRookAndMemory(
    previousProjectId: string | null | undefined,
    nextProjectId: string | undefined,
  ) {
    if (previousProjectId) {
      rookDraftByProject.current[previousProjectId] =
        useRookStore.getState().draft;
    }
    const activeRookSession = useRookStore.getState().session;
    if (activeRookSession) {
      void service.stopRookAsk(activeRookSession).catch(() => undefined);
    }
    rookProjectId.current = nextProjectId;
    rookStarting.current = false;
    rookAttemptedProjectId.current = undefined;
    useRookStore
      .getState()
      .resetForProjectSwitch(
        nextProjectId ? (rookDraftByProject.current[nextProjectId] ?? "") : "",
      );

    // Release heavy transient caches so background windows retain minimal RAM.
    setPaletteFiles([]);
    setPaletteSymbols([]);
    setQuickOpenFiles([]);
    setEditorDiagnostics([]);
    setEditorSelection(null);
    setEditorCursor(null);
    setInlinePatch(null);
    setRecoveredDraftNotice(undefined);
    setReturnSourceAnchor(null);
    setContextFocusPath(undefined);
    setRookExpanded(false);

    if (previousProjectId && previousProjectId !== nextProjectId) {
      cancelProjectXRays(service, previousProjectId);
      window.requestAnimationFrame(() => {
        if (
          useWorkspaceStore.getState().activeProject?.id !== previousProjectId
        ) {
          disposeProjectMonacoModels(previousProjectId);
        }
      });
    }
  }

  async function hydrateActiveWindowRuntime(
    targetWindow: WorkspaceWindow,
    epoch: number,
  ) {
    if (browserPreview) return;
    const projectId = targetWindow.project.id;
    hydratingWindowIdRef.current = projectId;
    setProjectPending(true);
    setProjectError(undefined);
    try {
      const existingKeys = new Set(
        useWorkspaceStore
          .getState()
          .documents.filter((doc) => doc.projectId === projectId)
          .map((doc) => doc.key),
      );
      const cleanPaths = targetWindow.openTabPaths.filter(
        (rel) => !existingKeys.has(`${projectId}\0${rel}`),
      );

      const [listing, trusted, changes, execs, recipes, cleanReads] =
        await Promise.all([
          service
            .listProjectEntries(projectId, targetWindow.projectDirectory)
            .catch(() => ({ entries: [], truncated: false })),
          service.getWorkspaceTrust(projectId).catch(() => false),
          service.listChanges(projectId).catch(() => []),
          service.listExecutions(projectId).catch(() => []),
          service.listProjectRecipes(projectId).catch(() => []),
          Promise.all(
            cleanPaths.map(async (relPath) => {
              const read = await service
                .readProjectFile(projectId, relPath)
                .catch(() => null);
              if (!read || read.kind !== "text" || read.content === null) {
                return null;
              }
              return {
                key: `${projectId}\0${relPath}`,
                projectId,
                path: relPath,
                content: read.content,
                savedContent: read.content,
              } satisfies EditorDocument;
            }),
          ),
        ]);

      if (windowSwitchEpochRef.current !== epoch) return;

      const rehydratedDocs = cleanReads.filter(
        (doc): doc is EditorDocument => doc !== null,
      );
      if (rehydratedDocs.length > 0) {
        setDocuments((current) => {
          const present = new Set(current.map((doc) => doc.key));
          const toAdd = rehydratedDocs.filter((doc) => !present.has(doc.key));
          return toAdd.length > 0 ? [...current, ...toAdd] : current;
        });
      }

      setProjectEntries(listing.entries, listing.truncated);
      setWorkspaceTrusted(trusted);
      setChanges(changes);
      setExecutions(execs);
      setProjectRecipes(recipes);

      const liveState = useWorkspaceStore.getState();
      const focused =
        findEditorGroup(liveState.editorLayout, liveState.focusedGroupId) ??
        listEditorGroups(liveState.editorLayout)[0];
      const activeDoc = liveState.documents.find(
        (doc) =>
          doc.projectId === projectId &&
          doc.key === (focused?.activeTabKey ?? liveState.activeDocumentKey),
      );
      if (activeDoc) {
        setSelectedFile(activeDoc.path, undefined);
      }

      void service.startWorkspaceWatcher(projectId).catch(() => undefined);
      void refreshWorkspacePulse(projectId);
      void syncWorkspaceFromDisk(projectId);
    } finally {
      if (hydratingWindowIdRef.current === projectId) {
        hydratingWindowIdRef.current = null;
      }
      if (windowSwitchEpochRef.current === epoch) {
        setProjectPending(false);
      }
    }
  }

  function switchToWindow(targetWindowId: string) {
    const store = useWorkspaceStore.getState();
    if (store.activeWindowId === targetWindowId) {
      if (page === "home") {
        navigateTracked("editor");
      }
      setPaneFocusNonce((n) => n + 1);
      return;
    }
    if (store.activeWindowId) {
      flushDraftTimersForProject(store.activeWindowId, true);
    }
    const epoch = ++windowSwitchEpochRef.current;
    const { previousWindowId, targetWindow } = store.switchWindow(
      targetWindowId,
      page,
    );
    if (!targetWindow) return;
    transitionRookAndMemory(previousWindowId, targetWindow.project.id);
    navigateTracked(
      targetWindow.page === "home" ? "editor" : targetWindow.page,
    );
    setPaneFocusNonce((n) => n + 1);
    void hydrateActiveWindowRuntime(targetWindow, epoch);
  }

  function cycleWindow(delta: 1 | -1) {
    const { windows: curWindows, activeWindowId: curActive } =
      useWorkspaceStore.getState();
    const nextId = getAdjacentWindowId(curWindows, curActive, delta);
    if (nextId) {
      switchToWindow(nextId);
    }
  }

  function finalizeCloseWindow(windowId: string, discardDrafts: boolean) {
    flushDraftTimersForProject(windowId, false);
    if (discardDrafts && !browserPreview) {
      const dirty = getWindowDirtyDocuments(
        useWorkspaceStore.getState().documents,
        windowId,
      );
      for (const doc of dirty) {
        void service
          .deleteEditorDraft(doc.projectId, doc.path)
          .catch(() => undefined);
      }
    }
    delete rookDraftByProject.current[windowId];
    const { nextWindow, removed, wasActive } = useWorkspaceStore
      .getState()
      .removeWindow(windowId, page);
    if (!removed) return;

    window.requestAnimationFrame(() => {
      if (useWorkspaceStore.getState().activeProject?.id !== windowId) {
        disposeProjectMonacoModels(windowId);
      }
    });

    if (!wasActive) {
      cancelProjectXRays(service, windowId);
      if (useWorkspaceStore.getState().windows.length === 0) {
        setWindowSwitcherOpen(false);
      }
      return;
    }

    const epoch = ++windowSwitchEpochRef.current;
    if (nextWindow) {
      transitionRookAndMemory(windowId, nextWindow.project.id);
      navigateTracked(nextWindow.page === "home" ? "editor" : nextWindow.page);
      setPaneFocusNonce((n) => n + 1);
      void hydrateActiveWindowRuntime(nextWindow, epoch);
    } else {
      transitionRookAndMemory(windowId, undefined);
      if (!browserPreview) {
        void service.stopWorkspaceWatcher().catch(() => undefined);
      }
      window.requestAnimationFrame(() => {
        if (!useWorkspaceStore.getState().activeProject) {
          clearMonacoExtraLibs();
        }
      });
      setWindowSwitcherOpen(false);
      navigateTracked("home");
    }
  }

  function requestCloseWindow(windowId?: string | null) {
    const targetId = windowId ?? useWorkspaceStore.getState().activeWindowId;
    if (!targetId) return;
    const dirty = getWindowDirtyDocuments(
      useWorkspaceStore.getState().documents,
      targetId,
    );
    if (dirty.length === 0) {
      finalizeCloseWindow(targetId, false);
      return;
    }
    setWindowSwitcherOpen(false);
    setCloseWindowError(undefined);
    setPendingCloseWindowId(targetId);
  }

  async function confirmKeepAndCloseWindow() {
    if (!pendingCloseWindowId) return;
    const targetId = pendingCloseWindowId;
    const dirty = getWindowDirtyDocuments(
      useWorkspaceStore.getState().documents,
      targetId,
    );
    setCloseWindowError(undefined);
    const saved = await saveDocuments(dirty);
    if (!saved) {
      setCloseWindowError(
        useWorkspaceStore.getState().projectError ??
          "Could not save all files before closing this window.",
      );
      return;
    }
    setPendingCloseWindowId(null);
    setCloseWindowError(undefined);
    finalizeCloseWindow(targetId, false);
  }

  function confirmDiscardAndCloseWindow() {
    if (!pendingCloseWindowId) return;
    const targetId = pendingCloseWindowId;
    setPendingCloseWindowId(null);
    setCloseWindowError(undefined);
    finalizeCloseWindow(targetId, true);
  }

  async function openProject(path?: string) {
    if (browserPreview) return;
    setProjectPending(true);
    setProjectError(undefined);
    try {
      const selectedPath = path ?? (await service.chooseProjectDirectory());
      if (!selectedPath) return;

      const existingByPath = useWorkspaceStore
        .getState()
        .windows.find(
          (win) => win.id === selectedPath || win.project.path === selectedPath,
        );
      if (existingByPath) {
        switchToWindow(existingByPath.id);
        return;
      }

      const project = await service.openProject(selectedPath);
      const existingById = useWorkspaceStore
        .getState()
        .windows.find((win) => win.id === project.id);
      if (existingById) {
        switchToWindow(existingById.id);
        return;
      }

      const currentActiveId = useWorkspaceStore.getState().activeWindowId;
      if (currentActiveId) {
        flushDraftTimersForProject(currentActiveId, true);
      }

      const epoch = ++windowSwitchEpochRef.current;
      hydratingWindowIdRef.current = project.id;
      const { previousWindowId } = useWorkspaceStore
        .getState()
        .openProjectWindow(project, page);
      transitionRookAndMemory(previousWindowId, project.id);

      const [listing, trusted, changes, execs, recipes, continuity] =
        await Promise.all([
          service.listProjectEntries(project.id),
          service.getWorkspaceTrust(project.id).catch(() => false),
          service.listChanges(project.id).catch(() => []),
          service.listExecutions(project.id).catch(() => []),
          service.listProjectRecipes(project.id).catch(() => []),
          service.loadWorkspaceContinuity(project.id).catch(() => null),
        ]);

      if (windowSwitchEpochRef.current !== epoch) return;

      setWorkspaceTrusted(trusted);
      if (!trusted) void requestWorkspaceTrust();
      setChanges(changes);
      setExecutions(execs);
      setProjectRecipes(recipes);
      setProjectEntries(listing.entries, listing.truncated);
      setProjectDirectory("");
      setSelectedFile(undefined, undefined);
      setRecentProjects((projects) =>
        [
          project,
          ...projects.filter((recent) => recent.id !== project.id),
        ].slice(0, 12),
      );
      void service.startWorkspaceWatcher(project.id).catch(() => undefined);
      void refreshWorkspacePulse(project.id);

      let restoredPage: PageId = "editor";
      if (continuity) {
        const draftByPath = new Map(
          continuity.drafts.map((draft) => [draft.relativePath, draft]),
        );
        const tabPaths = Array.from(
          new Set([
            ...(continuity.layout?.openTabs ?? []),
            ...continuity.drafts.map((draft) => draft.relativePath),
          ]),
        ).slice(0, 16);
        const readResults = await Promise.all(
          tabPaths.map(async (relPath): Promise<EditorDocument | null> => {
            const read = await service
              .readProjectFile(project.id, relPath)
              .catch(() => null);
            if (!read || read.kind !== "text" || read.content === null) {
              return null;
            }
            const draft = draftByPath.get(relPath);
            const key = `${project.id}\0${relPath}`;
            if (draft) {
              return {
                key,
                projectId: project.id,
                path: relPath,
                content: draft.draftContent,
                savedContent: read.content,
                externalChange: draft.matchesDisk
                  ? undefined
                  : {
                      kind: "modified",
                      diskContent: read.content,
                      detectedAt: Date.now(),
                    },
              };
            }
            return {
              key,
              projectId: project.id,
              path: relPath,
              content: read.content,
              savedContent: read.content,
            };
          }),
        );
        if (windowSwitchEpochRef.current !== epoch) return;

        const restoredDocs = readResults.filter(
          (doc): doc is EditorDocument => doc !== null,
        );
        if (restoredDocs.length > 0) {
          setDocuments((current) => {
            const others = current.filter(
              (doc) => doc.projectId !== project.id,
            );
            return [...others, ...restoredDocs];
          });
          const activeKey = continuity.layout?.activeTab
            ? `${project.id}\0${continuity.layout.activeTab}`
            : restoredDocs[0].key;
          const legacySplitKey = continuity.layout?.splitTab
            ? `${project.id}\0${continuity.layout.splitTab}`
            : undefined;
          const validKeys = new Set(restoredDocs.map((doc) => doc.key));
          const restoredTree = deserializeSplitLayout(
            continuity.layout?.splitLayoutJson,
            project.id,
            validKeys,
            activeKey,
            legacySplitKey,
          );
          setEditorLayout(restoredTree.layout);
          setFocusedGroupId(restoredTree.focusedGroupId);
          const focused =
            findEditorGroup(restoredTree.layout, restoredTree.focusedGroupId) ??
            listEditorGroups(restoredTree.layout)[0];
          const resolvedActive =
            restoredDocs.find((doc) => doc.key === focused?.activeTabKey) ??
            restoredDocs[0];
          setActiveDocumentKey(resolvedActive.key);
          setSelectedFile(resolvedActive.path, undefined);
        }
        if (continuity.drafts.length > 0) {
          setRecoveredDraftNotice(
            `Recovered ${continuity.drafts.length} unsaved draft(s) from your previous session.`,
          );
        }
        if (
          continuity.layout?.bottomTab === "terminal" ||
          continuity.layout?.bottomTab === "run" ||
          continuity.layout?.bottomTab === "git" ||
          continuity.layout?.bottomTab === "verify"
        ) {
          setBottomDrawerTab(continuity.layout.bottomTab);
        }
        if (
          continuity.layout?.activePage === "editor" ||
          continuity.layout?.activePage === "changes" ||
          continuity.layout?.activePage === "context" ||
          continuity.layout?.activePage === "security" ||
          continuity.layout?.activePage === "tools"
        ) {
          restoredPage = continuity.layout.activePage;
        } else if (continuity.layout?.activePage === "verify") {
          setBottomDrawerTab("verify");
          restoredPage = "editor";
        } else if (continuity.layout?.activePage === "rook") {
          setRightPanelTab("rook");
          restoredPage = "editor";
        }
      }
      navigateTracked(restoredPage);
      setPaneFocusNonce((n) => n + 1);
    } catch (error) {
      setProjectError(
        error instanceof Error
          ? error.message
          : "The selected project could not be opened.",
      );
    } finally {
      if (
        hydratingWindowIdRef.current &&
        hydratingWindowIdRef.current ===
          useWorkspaceStore.getState().activeProject?.id
      ) {
        hydratingWindowIdRef.current = null;
      }
      setProjectPending(false);
    }
  }

  async function ensureRookSession(
    project: ProjectSummary,
    targetMode: RookMode = rookMode,
    forceRestart = false,
    worktreePathOverride?: string | null,
  ) {
    const store = useRookStore.getState();
    if (rookStarting.current || (store.session && !forceRestart)) return;
    rookProjectId.current = project.id;
    rookAttemptedProjectId.current = project.id;
    rookStarting.current = true;
    store.setStartupPending(true);
    store.setStartupError(undefined);
    let sessionId: string | undefined;
    try {
      const id = (sessionId = crypto.randomUUID().replaceAll("-", ""));
      const effectiveWorktreePath =
        targetMode === "build"
          ? worktreePathOverride !== undefined
            ? worktreePathOverride || undefined
            : store.buildTarget === "worktree"
              ? store.activeWorktree?.path
              : undefined
          : undefined;
      const result =
        targetMode === "build"
          ? await service.startRookBuild(
              id,
              project.path,
              effectiveWorktreePath,
            )
          : await service.startRookAsk(id, project.path);
      if (rookProjectId.current !== project.id) {
        await service.stopRookAsk(id).catch(() => undefined);
        return;
      }
      let models = store.models;
      let currentModel = result.currentModel;
      if (result.capabilities.modelCatalog === true) {
        const catalog = await service.listRookModels(id);
        models = catalog.models;
        currentModel = catalog.currentModel;
      } else {
        models = [];
      }
      if (rookProjectId.current !== project.id) {
        await service.stopRookAsk(id).catch(() => undefined);
        return;
      }
      store.setMode(result.mode ?? targetMode);
      store.setSandbox(result.sandbox ?? null);
      store.setProviders(result.providers);
      store.setProviderControlsAvailable(
        result.capabilities.providerControls !== undefined,
      );
      store.setModels(models);
      store.setCurrentModel(currentModel);
      store.setMessages(result.messages ?? []);
      store.setRunId(undefined);
      store.setError(undefined);
      store.setSessionStorage(result.hostSessionStorage === true);
      store.setSessions(result.sessions ?? []);
      if (result.capabilities.autoApprove !== undefined) {
        store.setAutoApprove(result.capabilities.autoApprove === true);
      } else {
        void service
          .getRookAutoApprove(project.id)
          .then((auto) => store.setAutoApprove(auto))
          .catch(() => undefined);
      }
      if (result.capabilities.thinking) {
        const thinking = result.capabilities.thinking as {
          current?: string;
          available?: string[];
        };
        if (thinking.current) store.setThinkingLevel(thinking.current);
        if (Array.isArray(thinking.available)) {
          store.setAvailableThinkingLevels(thinking.available);
        }
      }
      store.setActiveSessionId(result.activeSessionId);
      store.setSession(id);
    } catch (failure) {
      if (sessionId) void service.stopRookAsk(sessionId).catch(() => undefined);
      if (rookProjectId.current === project.id) {
        useRookStore
          .getState()
          .setStartupError(errorMessage(failure, "Rook could not be started."));
      }
    } finally {
      rookStarting.current = false;
      useRookStore.getState().setStartupPending(false);
    }
  }

  async function switchRookMode(nextMode: RookMode, trustVerified = false) {
    const store = useRookStore.getState();
    if (
      !activeProject ||
      nextMode === store.mode ||
      rookStarting.current ||
      Boolean(store.runId)
    )
      return;
    if (nextMode === "build" && !workspaceTrusted && !trustVerified) {
      void requestWorkspaceTrust(
        "Rook Build edits files and runs sandboxed commands directly in this repository.",
        () => void switchRookMode("build", true),
      );
      return;
    }
    const previousSession = store.session;
    store.setSession(undefined);
    store.setMode(nextMode);
    store.setSandbox(null);
    if (previousSession) {
      await service.stopRookAsk(previousSession).catch(() => undefined);
    }
    await ensureRookSession(activeProject, nextMode, true);
  }

  async function restartRookSession() {
    const store = useRookStore.getState();
    if (!activeProject || rookStarting.current || store.runId) return;
    const previousSession = store.session;
    store.setSession(undefined);
    if (previousSession) {
      await service.stopRookAsk(previousSession).catch(() => undefined);
    }
    await ensureRookSession(activeProject, rookMode, true);
    useRookStore.getState().requestOpenModelPicker();
  }

  function requestWorkspaceTrust(
    reason?: string,
    onApproved?: () => void,
  ): Promise<void> {
    setTrustError(undefined);
    setTrustModal({ reason, onApproved });
    return Promise.resolve();
  }

  async function approveWorkspaceTrust() {
    if (!activeProject || trustBusy) return;
    setTrustBusy(true);
    setTrustError(undefined);
    try {
      await service.trustWorkspace(activeProject.id);
      setWorkspaceTrusted(true);
      const onApproved = trustModal?.onApproved;
      setTrustModal(null);
      onApproved?.();
    } catch (failure) {
      setTrustError(errorMessage(failure, "Project trust could not be saved."));
    } finally {
      setTrustBusy(false);
    }
  }

  async function revokeWorkspaceTrust() {
    if (!activeProject || trustBusy) return;
    setTrustBusy(true);
    setTrustError(undefined);
    try {
      await service.untrustWorkspace(activeProject.id);
      setWorkspaceTrusted(false);
      setTrustModal(null);
    } catch (failure) {
      setTrustError(
        errorMessage(failure, "Project trust could not be revoked."),
      );
    } finally {
      setTrustBusy(false);
    }
  }

  async function switchRookBuildTarget(target: "direct" | "worktree") {
    const store = useRookStore.getState();
    if (
      !activeProject ||
      !activeProject.isGitRepository ||
      rookStarting.current ||
      Boolean(store.runId) ||
      target === store.buildTarget
    ) {
      return;
    }
    store.setError(undefined);
    try {
      let wt = store.activeWorktree;
      if (target === "worktree" && !wt) {
        const changeId = `exp-${crypto.randomUUID().slice(0, 8)}`;
        wt = await service.createCandidateWorktree(activeProject.id, changeId);
        store.setActiveWorktree(wt);
        store.setWorktreeSnapshot(null);
      }
      store.setBuildTarget(target);
      const previousSession = store.session;
      store.setSession(undefined);
      if (previousSession) {
        await service.stopRookAsk(previousSession).catch(() => undefined);
      }
      await ensureRookSession(
        activeProject,
        "build",
        true,
        target === "worktree" ? wt?.path : null,
      );
    } catch (failure) {
      store.setError(
        errorMessage(
          failure,
          "Candidate worktree target could not be toggled.",
        ),
      );
    }
  }

  async function applyActiveWorktree() {
    const store = useRookStore.getState();
    const wt = store.activeWorktree;
    if (!activeProject || !wt || Boolean(store.runId)) return;
    await service.applyWorktreeExperiment(
      activeProject.id,
      wt.path,
      wt.changeId,
      true,
    );
    store.setActiveWorktree(null);
    store.setWorktreeSnapshot(null);
    store.setBuildTarget("direct");
    const previousSession = store.session;
    store.setSession(undefined);
    if (previousSession) {
      await service.stopRookAsk(previousSession).catch(() => undefined);
    }
    await ensureRookSession(activeProject, "build", true, null);
    await syncWorkspaceFromDisk(activeProject.id);
    void service
      .gitStatus(activeProject.id)
      .then(setEditorGitStatus)
      .catch(() => undefined);
    void refreshWorkspacePulse(activeProject.id);
  }

  async function discardActiveWorktree() {
    const store = useRookStore.getState();
    const wt = store.activeWorktree;
    if (!activeProject || !wt || Boolean(store.runId)) return;
    await service.discardWorktreeExperiment(
      activeProject.id,
      wt.path,
      wt.changeId,
    );
    store.setActiveWorktree(null);
    store.setWorktreeSnapshot(null);
    if (store.buildTarget === "worktree") {
      store.setBuildTarget("direct");
      const previousSession = store.session;
      store.setSession(undefined);
      if (previousSession) {
        await service.stopRookAsk(previousSession).catch(() => undefined);
      }
      await ensureRookSession(activeProject, "build", true, null);
    }
  }

  async function prepareAndLaunchRemediation(params: {
    target: "direct" | "worktree";
    worktreePrefix: string;
    checkpointLabel: string;
    summaryText: string;
    promptText: string;
    onBeforePrompt: (info: {
      projectId: string;
      effectiveTarget: "direct" | "worktree";
      worktreePath?: string;
    }) => void;
    onRollback: () => void;
  }) {
    if (!activeProject || browserPreview) return;
    if (rookStarting.current || Boolean(useRookStore.getState().runId)) {
      throw new Error("Wait for the active Rook turn to finish first.");
    }
    const targetProject = activeProject;
    if (
      documents.some(
        (document) =>
          document.projectId === targetProject.id &&
          document.content !== document.savedContent,
      )
    ) {
      throw new Error("Save open editor tabs before starting this Build.");
    }
    const effectiveTarget: "direct" | "worktree" =
      params.target === "worktree" && targetProject.isGitRepository
        ? "worktree"
        : "direct";
    const store = useRookStore.getState();
    store.setError(undefined);

    if (!workspaceTrusted) {
      await service.trustWorkspace(targetProject.id);
      setWorkspaceTrusted(true);
    }

    let wt = store.activeWorktree;
    if (effectiveTarget === "worktree" && !wt) {
      const changeId = `${params.worktreePrefix}-${crypto.randomUUID().slice(0, 8)}`;
      wt = await service.createCandidateWorktree(targetProject.id, changeId);
      useRookStore.getState().setActiveWorktree(wt);
      useRookStore.getState().setWorktreeSnapshot(null);
    }

    const latestStore = useRookStore.getState();
    const needsRestart =
      !latestStore.session ||
      latestStore.mode !== "build" ||
      latestStore.buildTarget !== effectiveTarget;

    if (needsRestart) {
      const previousSession = latestStore.session;
      latestStore.setBuildTarget(effectiveTarget);
      latestStore.setMode("build");
      latestStore.setSession(undefined);
      latestStore.setSandbox(null);
      if (previousSession) {
        await service.stopRookAsk(previousSession).catch(() => undefined);
      }
      await ensureRookSession(
        targetProject,
        "build",
        true,
        effectiveTarget === "worktree" ? wt?.path : null,
      );
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }

    const sessionId = useRookStore.getState().session;
    if (!sessionId) {
      throw new Error(
        useRookStore.getState().startupError ??
          "Rook Build session could not be started.",
      );
    }

    if (
      useRookStore.getState().messages.length > 0 &&
      useRookStore.getState().sessionStorage
    ) {
      try {
        const nextThreadId = await service.newRookSession(sessionId, "build");
        const nextStore = useRookStore.getState();
        nextStore.setActiveSessionId(nextThreadId);
        nextStore.setMessages([]);
        nextStore.setRunId(undefined);
        nextStore.setSessions(await service.listRookSessions(sessionId));
      } catch {
        // Keep current Build session if provider does not support session/new.
      }
    }

    if (targetProject.isGitRepository) {
      await service.saveWorkspaceCheckpoint(
        effectiveTarget === "worktree" && wt ? wt.path : targetProject.id,
        params.checkpointLabel,
        "automatic",
      );
    }

    params.onBeforePrompt({
      projectId: targetProject.id,
      effectiveTarget,
      worktreePath: effectiveTarget === "worktree" ? wt?.path : undefined,
    });
    const appStore = useRookStore.getState();
    appStore.setPendingPlanTurn(null);
    appStore.setMessages((items) => [
      ...items,
      { role: "user", text: params.summaryText },
    ]);

    try {
      await service.promptRookAsk(sessionId, params.promptText, undefined);
      focusDockedRook();
    } catch (failure) {
      params.onRollback();
      const rollback = useRookStore.getState();
      rollback.setMessages((items) =>
        items.at(-1)?.role === "user" ? items.slice(0, -1) : items,
      );
      throw failure;
    }
  }

  async function launchSecurityRemediation(
    request: SecurityRemediationLaunchRequest,
  ) {
    await prepareAndLaunchRemediation({
      target: request.target,
      worktreePrefix: "sec",
      checkpointLabel: "Before Security Remediation",
      summaryText: request.summaryText,
      promptText: request.promptText,
      onBeforePrompt: ({ projectId, effectiveTarget, worktreePath }) => {
        useRookStore.getState().setSecurityBatch({
          projectId,
          scanId: request.scanId,
          preset: request.preset,
          findingIds: request.findingIds,
          target: effectiveTarget,
          worktreePath,
          startedAt: new Date().toISOString(),
          status: "running",
        });
      },
      onRollback: () => useRookStore.getState().setSecurityBatch(null),
    });
  }

  async function consultSecurityFinding(
    finding: SecurityFinding,
    assessment: DeepReviewAssessment,
  ) {
    if (!activeProject || browserPreview) return;
    const store = useRookStore.getState();
    if (rookStarting.current || store.runId) {
      throw new Error("Wait for the active Rook turn to finish first.");
    }
    const prompt = buildConsultFindingPrompt(finding, assessment);
    store.setDraft(prompt);
    rookDraftByProject.current[activeProject.id] = prompt;
    focusDockedRook();
    if (rookMode !== "ask") {
      await switchRookMode("ask");
    } else if (store.session) {
      await startNewRookChat();
    } else {
      await ensureRookSession(activeProject, "ask");
    }
  }

  async function launchQualityRemediation(
    request: QualityRemediationLaunchRequest,
  ) {
    await prepareAndLaunchRemediation({
      target: request.target,
      worktreePrefix: "qual",
      checkpointLabel: "Before Code Quality Fix",
      summaryText: request.summaryText,
      promptText: request.promptText,
      onBeforePrompt: ({ projectId, effectiveTarget, worktreePath }) => {
        useRookStore.getState().setQualityBatch({
          projectId,
          runId: request.runId,
          preset: request.preset,
          findingFingerprints: request.findingFingerprints,
          target: effectiveTarget,
          worktreePath,
          startedAt: new Date().toISOString(),
          status: "running",
        });
      },
      onRollback: () => useRookStore.getState().setQualityBatch(null),
    });
  }

  async function startNewRookChat() {
    const store = useRookStore.getState();
    if (!store.session) return;
    try {
      const id = await service.newRookSession(store.session, store.mode);
      store.setActiveSessionId(id);
      store.setMessages([]);
      store.setRunId(undefined);
      store.setError(undefined);
      store.setSessions(await service.listRookSessions(store.session));
    } catch (failure) {
      store.setError(
        errorMessage(
          failure,
          store.mode === "build"
            ? "The new Build session could not be started."
            : "The new Ask could not be started.",
        ),
      );
    }
  }

  async function openRookChat(id: string) {
    const store = useRookStore.getState();
    if (!store.session || id === store.activeSessionId) return;
    try {
      await service.loadRookSession(store.session, id);
      store.setActiveSessionId(id);
      store.setMessages(await service.getRookSessionHistory(store.session));
      store.setRunId(undefined);
      store.setError(undefined);
    } catch (failure) {
      store.setError(errorMessage(failure, "That Ask could not be opened."));
    }
  }

  useEffect(() => {
    if (!activeProject || browserPreview) return;
    if (
      rookSession ||
      rookStarting.current ||
      rookAttemptedProjectId.current === activeProject.id
    )
      return;
    void ensureRookSession(activeProject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, browserPreview, rookSession, rookStartupPending]);

  async function syncWorkspaceFromDisk(projectId: string) {
    if (browserPreview || !projectId) return;
    if (syncInFlightRef.current) {
      syncQueuedRef.current = true;
      return;
    }
    syncInFlightRef.current = true;
    try {
      const openDocs = documentsRef.current.filter(
        (document) => document.projectId === projectId,
      );
      const reads = await Promise.all(
        openDocs.map(async (document) => {
          try {
            const file = await service.readProjectFile(
              projectId,
              document.path,
            );
            return {
              key: document.key,
              outcome: { ok: true as const, file },
            };
          } catch (error) {
            const code =
              error instanceof AppServiceError ? error.code : undefined;
            const deleted =
              code === "file_missing" ||
              code === "path_not_found" ||
              (error instanceof Error &&
                /not found|no such file|no longer exists/i.test(error.message));
            return {
              key: document.key,
              outcome: { ok: false as const, deleted },
            };
          }
        }),
      );
      if (reads.length > 0) {
        const byKey = new Map(reads.map((entry) => [entry.key, entry.outcome]));
        let reloadedAny = false;
        const now = Date.now();
        setDocuments((current) =>
          current.map((document) => {
            const outcome = byKey.get(document.key);
            if (!outcome) return document;
            const reconciled = reconcileDocumentWithDisk(
              document,
              outcome,
              now,
            );
            if (reconciled.status === "reloaded") reloadedAny = true;
            return reconciled.document;
          }),
        );
        if (reloadedAny) setLastSyncedAt(now);
      }
      const listing = await service
        .listProjectEntries(projectId, projectDirectoryRef.current)
        .catch(() => undefined);
      if (listing && rookProjectId.current === projectId) {
        setProjectEntries(listing.entries, listing.truncated);
      }
      const [latestExecutions, latestRecipes, latestGitStatus] =
        await Promise.all([
          service.listExecutions(projectId).catch(() => undefined),
          service.listProjectRecipes(projectId).catch(() => undefined),
          service.gitStatus(projectId).catch(() => undefined),
        ]);
      if (rookProjectId.current === projectId) {
        if (latestExecutions) setExecutions(latestExecutions);
        if (latestRecipes) setProjectRecipes(latestRecipes);
        if (latestGitStatus) setEditorGitStatus(latestGitStatus);
      }
      bumpSyncVersion();
      void refreshWorkspacePulse(projectId);
    } finally {
      syncInFlightRef.current = false;
      if (syncQueuedRef.current) {
        syncQueuedRef.current = false;
        void syncWorkspaceFromDisk(projectId);
      }
    }
  }

  function reloadDocumentFromDisk(key: string) {
    setDocuments((current) =>
      current.map((document) =>
        document.key === key ? applyExternalReload(document) : document,
      ),
    );
  }

  function keepDocumentEdits(key: string) {
    setDocuments((current) =>
      current.map((document) =>
        document.key === key
          ? dismissExternalChangeKeepingEdits(document)
          : document,
      ),
    );
  }

  useEffect(() => {
    if (!activeProject || browserPreview) return;
    if (page === "editor" || page === "changes" || page === "context") {
      void syncWorkspaceFromDisk(activeProject.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, browserPreview, page]);

  useEffect(() => {
    if (!activeProject || browserPreview) return;
    const onFocus = () => void syncWorkspaceFromDisk(activeProject.id);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, browserPreview]);

  useEffect(() => {
    if (!rookSession || browserPreview) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;

    const updateAssistant = (
      runId: string | undefined,
      update: (
        msg: import("./state/rook-store").RookChatMessage,
      ) => import("./state/rook-store").RookChatMessage,
    ) => {
      useRookStore.getState().setMessages((items) => {
        let index = items.length - 1;
        while (
          index >= 0 &&
          (items[index].role !== "assistant" ||
            (runId && items[index].runId !== runId))
        )
          index--;
        if (index < 0)
          return [...items, update({ role: "assistant", text: "", runId })];
        const next = [...items];
        next[index] = update(next[index]);
        return next;
      });
    };

    let pendingTextDelta: { runId: string | undefined; text: string } | null =
      null;
    let textDeltaFrame: number | undefined;
    const flushTextDelta = () => {
      if (textDeltaFrame !== undefined) {
        window.cancelAnimationFrame(textDeltaFrame);
        textDeltaFrame = undefined;
      }
      const delta = pendingTextDelta;
      pendingTextDelta = null;
      if (!delta) return;
      updateAssistant(delta.runId, (message) => {
        const currentText = message.text ?? "";
        const start = message.activeTextStart ?? currentText.length;
        return {
          ...message,
          text:
            currentText.length === start
              ? joinRookTurnText(currentText, delta.text)
              : currentText + delta.text,
          segments: appendSegmentTextDelta(
            message.segments,
            delta.text,
            message.activeSegmentTextStart,
          ),
        };
      });
    };

    void service
      .listenRook((event) => {
        if (event.sessionId !== rookSession) return;
        const store = useRookStore.getState();
        const params = event.message.params as
          | Record<string, unknown>
          | undefined;
        const agentEvent = params?.event as Record<string, unknown> | undefined;
        const runId =
          typeof params?.runId === "string" ? params.runId : undefined;
        if (runId) store.setRunId(runId);

        if (
          agentEvent?.type === "text_delta" &&
          typeof agentEvent.text === "string"
        ) {
          if (pendingTextDelta && pendingTextDelta.runId !== runId)
            flushTextDelta();
          pendingTextDelta = {
            runId,
            text: (pendingTextDelta?.text ?? "") + agentEvent.text,
          };
          textDeltaFrame ??= window.requestAnimationFrame(flushTextDelta);
          return;
        }
        flushTextDelta();

        if (agentEvent?.type === "model_request_started") {
          store.setError(undefined);
          store.setMessages((items) => {
            if (
              items.some(
                (message) =>
                  message.role === "assistant" && message.runId === runId,
              )
            ) {
              return items.map((m) =>
                m.role === "assistant" && m.runId === runId
                  ? {
                      ...m,
                      activeTextStart: (m.text ?? "").length,
                      activeSegmentTextStart: nextSegmentTextStart(m.segments),
                    }
                  : m,
              );
            }
            const pendingPlan = store.pendingPlanTurn;
            if (pendingPlan) {
              store.setPendingPlanTurn(null);
            }
            return [
              ...items,
              {
                role: "assistant",
                text: "",
                runId,
                mode: rookModeRef.current,
                tools: [],
                segments: [],
                touchedFiles: [],
                activeTextStart: 0,
                activeSegmentTextStart: 0,
                planOnly: Boolean(pendingPlan),
                planOriginalPrompt: pendingPlan?.prompt,
                planOriginalContext: pendingPlan?.context,
              },
            ];
          });
        } else if (
          agentEvent?.type === "tool_started" &&
          typeof agentEvent.id === "string" &&
          typeof agentEvent.name === "string" &&
          typeof agentEvent.summary === "string"
        ) {
          rookToolNamesRef.current.set(agentEvent.id, agentEvent.name);
          const startedTool = {
            id: agentEvent.id as string,
            name: agentEvent.name as string,
            summary: agentEvent.summary as string,
            status: "running" as const,
          };
          updateAssistant(runId, (message) => ({
            ...message,
            tools: [
              ...(message.tools ?? []).filter(
                (tool) => tool.id !== agentEvent.id,
              ),
              startedTool,
            ],
            segments: upsertSegmentTool(message.segments, startedTool),
          }));
        } else if (
          agentEvent?.type === "tool_finished" &&
          typeof agentEvent.id === "string" &&
          (agentEvent.status === "ok" || agentEvent.status === "error")
        ) {
          const toolName = rookToolNamesRef.current.get(agentEvent.id);
          rookToolNamesRef.current.delete(agentEvent.id);
          updateAssistant(runId, (message) => {
            const matchedTool = (message.tools ?? []).find(
              (tool) => tool.id === agentEvent.id,
            );
            const readPath =
              agentEvent.status === "ok" && toolName && matchedTool
                ? extractReadFileFromToolSummary(
                    toolName,
                    matchedTool.summary,
                    activeProject?.path,
                  )
                : null;
            const readFiles = readPath
              ? Array.from(new Set([...(message.readFiles ?? []), readPath]))
              : message.readFiles;
            const touchedPath =
              agentEvent.status === "ok" &&
              rookModeRef.current === "build" &&
              toolName &&
              matchedTool
                ? extractTouchedFileFromToolSummary(
                    toolName,
                    matchedTool.summary,
                    activeProject?.path,
                  )
                : null;
            const touchedFiles = touchedPath
              ? Array.from(
                  new Set([...(message.touchedFiles ?? []), touchedPath]),
                )
              : message.touchedFiles;
            const nextStatus = agentEvent.status as "ok" | "error";
            return {
              ...message,
              readFiles,
              touchedFiles,
              tools: (message.tools ?? []).map((tool) =>
                tool.id === agentEvent.id
                  ? { ...tool, status: nextStatus }
                  : tool,
              ),
              segments: finishSegmentTool(
                message.segments,
                agentEvent.id as string,
                nextStatus,
              ),
            };
          });
          if (
            rookModeRef.current === "build" &&
            toolName &&
            isMutatingRookTool(toolName) &&
            rookProjectId.current
          ) {
            void syncWorkspaceFromDisk(rookProjectId.current);
          }
        } else if (
          agentEvent?.type === "message_complete" &&
          typeof agentEvent.text === "string"
        ) {
          updateAssistant(runId, (message) => {
            const currentText = message.text ?? "";
            return {
              ...message,
              text: joinRookTurnText(
                currentText.slice(
                  0,
                  message.activeTextStart ?? currentText.length,
                ),
                agentEvent.text as string,
              ),
              segments: completeSegmentText(
                message.segments,
                agentEvent.text as string,
                message.activeSegmentTextStart,
              ),
              activeTextStart: undefined,
              activeSegmentTextStart: undefined,
              stopReason:
                typeof agentEvent.stopReason === "string"
                  ? agentEvent.stopReason
                  : undefined,
              incomplete: false,
            };
          });
        } else if (
          agentEvent?.type === "error" &&
          typeof agentEvent.message === "string"
        ) {
          store.setError(agentEvent.message);
        } else if (agentEvent?.type === "context_usage" && agentEvent.usage) {
          store.setContextUsage(
            agentEvent.usage as {
              tokens?: number | null;
              contextWindow?: number;
              percent?: number;
            },
          );
        } else if (
          agentEvent?.type === "task_receipt" &&
          typeof agentEvent.text === "string"
        ) {
          store.setTaskReceipt(agentEvent.text);
        } else if (agentEvent?.type === "run_settled") {
          const wasCancelled = agentEvent.aborted === true || store.cancelling;
          store.setCancelling(false);
          updateAssistant(runId, (message) => ({
            ...message,
            cancelled: wasCancelled ? true : message.cancelled,
            incomplete: !wasCancelled && message.stopReason === "toolUse",
          }));
          store.setRunId(undefined);
          if (rookModeRef.current === "build" && rookProjectId.current) {
            const projectId = rookProjectId.current;
            const currentBatch = useRookStore.getState().securityBatch;
            if (
              currentBatch &&
              currentBatch.status === "running" &&
              currentBatch.projectId === projectId
            ) {
              useRookStore.getState().setSecurityBatch({
                ...currentBatch,
                status: "settled",
                runId: runId ?? currentBatch.runId,
              });
            }
            const currentQualityBatch = useRookStore.getState().qualityBatch;
            if (
              currentQualityBatch &&
              currentQualityBatch.status === "running" &&
              currentQualityBatch.projectId === projectId
            ) {
              useRookStore.getState().setQualityBatch({
                ...currentQualityBatch,
                status: "settled",
                rookRunId: runId ?? currentQualityBatch.rookRunId,
              });
            }
            const activeWt =
              store.buildTarget === "worktree" ? store.activeWorktree : null;
            if (activeWt) {
              void service
                .inspectWorktreeExperiment(projectId, activeWt.path)
                .then((snap) => {
                  useRookStore.getState().setWorktreeSnapshot(snap);
                  const changedPaths = snap.files.map((item) => item.path);
                  if (changedPaths.length > 0 && runId) {
                    updateAssistant(runId, (message) => ({
                      ...message,
                      touchedFiles: Array.from(
                        new Set([
                          ...(message.touchedFiles ?? []),
                          ...changedPaths,
                        ]),
                      ),
                    }));
                  }
                })
                .catch(() => undefined);
            } else {
              void syncWorkspaceFromDisk(projectId);
              if (activeProject?.isGitRepository) {
                void service
                  .getWorkspaceReview(projectId)
                  .then((review) => {
                    if (review.changedSinceCheckpoint.length > 0 && runId) {
                      updateAssistant(runId, (message) => ({
                        ...message,
                        touchedFiles: Array.from(
                          new Set([
                            ...(message.touchedFiles ?? []),
                            ...review.changedSinceCheckpoint,
                          ]),
                        ),
                      }));
                    }
                  })
                  .catch(() => undefined);
              }
            }
          }
          const queued = store.queuedSteering;
          if (queued && rookSession) {
            store.setQueuedSteering(null);
            store.setMessages((items) => [
              ...items,
              {
                role: "user",
                text: queued.text,
                steered: queued.mode === "steer",
              },
            ]);
            void service
              .promptRookAsk(
                rookSession,
                queued.text,
                queued.context || undefined,
              )
              .catch((failure) =>
                useRookStore
                  .getState()
                  .setError(
                    errorMessage(
                      failure,
                      "Queued steering prompt could not be sent.",
                    ),
                  ),
              );
          }
          if (rookSessionStorage) {
            void service
              .listRookSessions(rookSession)
              .then((list) => useRookStore.getState().setSessions(list))
              .catch(() => undefined);
          }
        }
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      });
    return () => {
      disposed = true;
      if (textDeltaFrame !== undefined)
        window.cancelAnimationFrame(textDeltaFrame);
      pendingTextDelta = null;
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserPreview, rookSession, rookSessionStorage, service]);

  async function openProjectDirectory(relativePath: string) {
    if (browserPreview || !activeProject) return;
    try {
      setProjectError(undefined);
      const listing = await service.listProjectEntries(
        activeProject.id,
        relativePath,
      );
      setProjectEntries(listing.entries, listing.truncated);
      setProjectDirectory(relativePath);
      setSelectedFile(undefined, undefined);
    } catch (error) {
      setProjectError(
        error instanceof Error
          ? error.message
          : "That project folder could not be read.",
      );
    }
  }

  async function openQuickOpen() {
    if (browserPreview || !activeProject) return;
    setQuickOpenOpen(true);
    setQuickOpenLoading(true);
    try {
      const files = await service.listProjectFiles(activeProject.id);
      setQuickOpenFiles(files);
    } catch {
      setQuickOpenFiles([]);
    } finally {
      setQuickOpenLoading(false);
    }
  }

  function clearShortcutLeader() {
    if (leaderTimerRef.current) {
      window.clearTimeout(leaderTimerRef.current);
      leaderTimerRef.current = undefined;
    }
    shortcutLeaderRef.current = null;
    setShortcutLeader(null);
  }

  function armShortcutLeader(leader: "ctrl-b") {
    if (leaderTimerRef.current) {
      window.clearTimeout(leaderTimerRef.current);
    }
    shortcutLeaderRef.current = leader;
    setShortcutLeader(leader);
    leaderTimerRef.current = window.setTimeout(() => {
      shortcutLeaderRef.current = null;
      setShortcutLeader(null);
      leaderTimerRef.current = undefined;
    }, 1600);
  }

  function notifySplitLimitReached() {
    if (splitLimitTimerRef.current) {
      window.clearTimeout(splitLimitTimerRef.current);
    }
    setSplitLimitNotice(`Maximum ${MAX_EDITOR_SPLITS} split panes reached.`);
    splitLimitTimerRef.current = window.setTimeout(() => {
      setSplitLimitNotice(null);
      splitLimitTimerRef.current = undefined;
    }, 2400);
  }

  function splitEditorPane(
    direction: SplitDirection,
    targetGroupId = useWorkspaceStore.getState().focusedGroupId,
    initialTabKey?: string,
  ): string | undefined {
    const { editorLayout: currentLayout } = useWorkspaceStore.getState();
    const res = splitEditorGroup(
      currentLayout,
      targetGroupId,
      direction,
      initialTabKey,
    );
    if (res.limitReached) {
      notifySplitLimitReached();
      return undefined;
    }
    setSplitLimitNotice(null);
    setEditorLayout(res.layout);
    if (res.newGroupId) {
      setFocusedGroupId(res.newGroupId);
      setPaneFocusNonce((n) => n + 1);
    }
    return res.newGroupId;
  }

  function closeEditorSplitPane(
    targetGroupId = useWorkspaceStore.getState().focusedGroupId,
  ) {
    const { editorLayout: currentLayout } = useWorkspaceStore.getState();
    const res = closeEditorGroup(currentLayout, targetGroupId);
    if (!res.closed) return;
    useWorkspaceStore.getState().closeEditorGroup(targetGroupId);
    setPaneFocusNonce((n) => n + 1);
    const nextGroup = findEditorGroup(res.layout, res.nextFocusGroupId);
    const nextDoc = documentsRef.current.find(
      (doc) => doc.key === nextGroup?.activeTabKey,
    );
    if (nextDoc) {
      setSelectedFile(nextDoc.path, {
        kind: "text",
        sizeBytes: new TextEncoder().encode(nextDoc.savedContent).length,
        content: nextDoc.savedContent,
      });
    }
  }

  function focusAdjacentSplitPane(direction: SplitNavDirection) {
    const { editorLayout: currentLayout, focusedGroupId: currentFocus } =
      useWorkspaceStore.getState();
    const nextGroupId = findAdjacentEditorGroup(
      currentLayout,
      currentFocus,
      direction,
    );
    if (nextGroupId === currentFocus) return;
    setFocusedGroupId(nextGroupId);
    const nextGroup = findEditorGroup(currentLayout, nextGroupId);
    const nextDoc = documentsRef.current.find(
      (doc) => doc.key === nextGroup?.activeTabKey,
    );
    if (nextDoc) {
      setSelectedFile(nextDoc.path, {
        kind: "text",
        sizeBytes: new TextEncoder().encode(nextDoc.savedContent).length,
        content: nextDoc.savedContent,
      });
    }
    setPaneFocusNonce((n) => n + 1);
    window.requestAnimationFrame(() => {
      const groupEl = document.querySelector<HTMLElement>(
        `[data-group-id="${nextGroupId}"]`,
      );
      if (!groupEl || groupEl.querySelector(".monaco-editor")) return;
      groupEl.focus();
    });
  }

  async function openProjectFile(
    relativePath: string,
    options?: {
      split?: boolean;
      groupId?: string;
      line?: number;
      column?: number;
    },
  ) {
    if (browserPreview || !activeProject) return;
    const fullRelativePath = relativePath;
    const key = `${activeProject.id}\0${fullRelativePath}`;
    const assignPane = (docKey: string) => {
      const storeState = useWorkspaceStore.getState();
      const targetGroup = options?.groupId ?? storeState.focusedGroupId;
      if (
        options?.split &&
        countEditorGroups(storeState.editorLayout) < MAX_EDITOR_SPLITS
      ) {
        const createdGroup = splitEditorPane("vertical", targetGroup, docKey);
        if (createdGroup) {
          setActiveDocumentKey(docKey);
        } else {
          const opened = openDocumentInGroup(
            storeState.editorLayout,
            targetGroup,
            docKey,
          );
          setEditorLayout(opened.layout);
          setFocusedGroupId(opened.resolvedGroupId);
        }
      } else {
        if (
          options?.split &&
          countEditorGroups(storeState.editorLayout) >= MAX_EDITOR_SPLITS
        ) {
          notifySplitLimitReached();
        }
        const opened = openDocumentInGroup(
          storeState.editorLayout,
          targetGroup,
          docKey,
        );
        setEditorLayout(opened.layout);
        setFocusedGroupId(opened.resolvedGroupId);
      }
      if (options?.line) {
        setRevealTarget({
          key: docKey,
          line: options.line,
          column: options.column,
          nonce: Date.now(),
        });
      }
      recordNav("editor", fullRelativePath, options?.line);
    };
    const existing = documentsRef.current.find(
      (document) => document.key === key,
    );
    if (existing) {
      assignPane(key);
      setSelectedFile(fullRelativePath, undefined);
      return;
    }
    setProjectError(undefined);
    setSelectedFile(fullRelativePath, undefined);
    try {
      const file = await service.readProjectFile(
        activeProject.id,
        fullRelativePath,
      );
      setSelectedFile(fullRelativePath, file);
      if (file.kind === "text" && file.content !== null) {
        const content = file.content;
        setDocuments((current) =>
          current.some((item) => item.key === key)
            ? current
            : [
                ...current,
                {
                  key,
                  projectId: activeProject.id,
                  path: fullRelativePath,
                  content,
                  savedContent: content,
                },
              ],
        );
        assignPane(key);
      } else {
        setActiveDocumentKey(undefined);
      }
    } catch (error) {
      setSelectedFile(undefined, undefined);
      setProjectError(
        error instanceof Error
          ? error.message
          : "This project file could not be previewed.",
      );
    }
  }

  function captureReturnSourceAnchor() {
    const focusedGroup = findEditorGroup(
      useWorkspaceStore.getState().editorLayout,
      useWorkspaceStore.getState().focusedGroupId,
    );
    const activeDoc = documentsRef.current.find(
      (doc) => doc.key === (focusedGroup?.activeTabKey ?? activeDocumentKey),
    );
    if (!activeDoc) return;
    const line =
      editorCursor && editorCursor.path === activeDoc.path
        ? editorCursor.line
        : 1;
    const column =
      editorCursor && editorCursor.path === activeDoc.path
        ? editorCursor.column
        : 1;
    setReturnSourceAnchor({ filePath: activeDoc.path, line, column });
  }

  function expandToContextLens(focusPath?: string) {
    captureReturnSourceAnchor();
    setContextFocusPath(focusPath);
    navigateTracked("context");
  }

  function returnToSourceAnchor() {
    if (returnSourceAnchor) {
      navigateTo("editor");
      void openProjectFile(returnSourceAnchor.filePath, {
        line: returnSourceAnchor.line,
        column: returnSourceAnchor.column,
      });
      return;
    }
    navigateTracked("editor");
  }

  function jumpToLocation(
    relativePath: string,
    line: number,
    column?: number,
    recordReturnAnchor = false,
  ) {
    if (recordReturnAnchor) {
      captureReturnSourceAnchor();
    }
    setRookExpanded(false);
    navigateTo("editor");
    void openProjectFile(relativePath, { line, column });
  }

  function attachContextChipToRook(chip: RookContextChip, mode?: RookMode) {
    useRookStore.getState().addContextChip(chip);
    focusDockedRook();
    if (mode && mode !== useRookStore.getState().mode) {
      void switchRookMode(mode);
    }
  }

  function openWorkspaceReview(
    selectedPaths?: string[],
    baseline: ReviewDiffBaseline = "head",
  ) {
    setReviewTarget(selectedPaths, baseline);
    navigateTracked("changes");
  }

  async function promoteEditsToChange(
    objective: string,
    selectedPaths: string[],
  ) {
    if (!activeProject) return;
    void objective;
    openWorkspaceReview(selectedPaths, "head");
  }

  function openInlinePatchForDocument(
    doc: EditorDocument,
    proposedContent?: string,
    sourceLabel = "Localized edit",
  ) {
    setInlinePatchError(undefined);
    setInlinePatch({
      path: doc.path,
      sourceLabel,
      baseContent: doc.savedContent,
      proposedContent: proposedContent ?? doc.content,
      suggestedObjective: `Update ${doc.path}`,
    });
    navigateTracked("editor");
  }

  async function acceptInlinePatch(nextContent: string) {
    if (!activeProject || !inlinePatch) return;
    setInlinePatchSaving(true);
    setInlinePatchError(undefined);
    const key = `${activeProject.id}\0${inlinePatch.path}`;
    const liveDoc = documents.find((doc) => doc.key === key);
    const expectedOnDisk = liveDoc
      ? liveDoc.savedContent
      : inlinePatch.baseContent;
    try {
      await service.saveProjectFile(
        activeProject.id,
        inlinePatch.path,
        expectedOnDisk,
        nextContent,
      );
      setDocuments((current) =>
        current.map((doc) =>
          doc.key === key
            ? {
                ...doc,
                content: nextContent,
                savedContent: nextContent,
                externalChange: undefined,
              }
            : doc,
        ),
      );
      void service
        .deleteEditorDraft(activeProject.id, inlinePatch.path)
        .catch(() => undefined);
      setInlinePatch(null);
      bumpSyncVersion();
      void service
        .listExecutions(activeProject.id)
        .then(setExecutions)
        .catch(() => undefined);
      void refreshWorkspacePulse(activeProject.id);
    } catch (failure) {
      setInlinePatchError(
        errorMessage(
          failure,
          "Inline patch could not be saved. Source file may have changed.",
        ),
      );
    } finally {
      setInlinePatchSaving(false);
    }
  }

  async function promoteInlinePatchToChange(nextContent: string) {
    if (!activeProject || !inlinePatch) return;
    const targetPath = inlinePatch.path;
    const objective = inlinePatch.suggestedObjective ?? `Update ${targetPath}`;
    if (nextContent !== inlinePatch.baseContent) {
      setInlinePatchSaving(true);
      setInlinePatchError(undefined);
      try {
        await service.saveProjectFile(
          activeProject.id,
          targetPath,
          inlinePatch.baseContent,
          nextContent,
        );
        const key = `${activeProject.id}\0${targetPath}`;
        setDocuments((current) =>
          current.map((doc) =>
            doc.key === key
              ? {
                  ...doc,
                  content: nextContent,
                  savedContent: nextContent,
                  externalChange: undefined,
                }
              : doc,
          ),
        );
        void service
          .deleteEditorDraft(activeProject.id, targetPath)
          .catch(() => undefined);
      } catch (failure) {
        setInlinePatchError(
          errorMessage(failure, "Patch could not be saved before promoting."),
        );
        setInlinePatchSaving(false);
        return;
      } finally {
        setInlinePatchSaving(false);
      }
    }
    setInlinePatch(null);
    bumpSyncVersion();
    await promoteEditsToChange(objective, [targetPath]);
  }

  function updateDocument(key: string, content: string) {
    setDocuments((current) => {
      const target = current.find((document) => document.key === key);
      if (!target || target.content === content) return current;
      return current.map((document) =>
        document.key === key ? { ...document, content } : document,
      );
    });
    if (browserPreview) return;
    const doc = documentsRef.current.find((item) => item.key === key);
    if (!doc) return;
    const prevTimer = draftTimersRef.current.get(key);
    if (prevTimer) window.clearTimeout(prevTimer);
    const timer = window.setTimeout(() => {
      draftTimersRef.current.delete(key);
      if (content === doc.savedContent) {
        void service
          .deleteEditorDraft(doc.projectId, doc.path)
          .catch(() => undefined);
      } else {
        void service
          .saveEditorDraft(doc.projectId, doc.path, doc.savedContent, content)
          .catch(() => undefined);
      }
    }, 600);
    draftTimersRef.current.set(key, timer);
  }

  useEffect(() => {
    if (
      browserPreview ||
      !activeProject ||
      hydratingWindowIdRef.current === activeProject.id
    ) {
      return;
    }
    const projectDocs = documents.filter(
      (doc) => doc.projectId === activeProject.id,
    );
    const openTabs = collectOpenTabPaths(
      projectDocs,
      activeProject.id,
      editorLayout,
    );
    const focused = findEditorGroup(editorLayout, focusedGroupId);
    const activeDoc = projectDocs.find(
      (doc) => doc.key === (focused?.activeTabKey ?? activeDocumentKey),
    );
    const groups = listEditorGroups(editorLayout);
    const otherGroup = groups.find(
      (group) => group.id !== focused?.id && group.activeTabKey,
    );
    const splitDoc = otherGroup
      ? projectDocs.find((doc) => doc.key === otherGroup.activeTabKey)
      : undefined;
    const pathByKey = new Map(projectDocs.map((doc) => [doc.key, doc.path]));
    const splitLayoutJson = serializeSplitLayout(
      editorLayout,
      focusedGroupId,
      pathByKey,
    );
    const timer = window.setTimeout(() => {
      void service
        .saveWorkspaceLayout(activeProject.id, {
          openTabs,
          activeTab: activeDoc?.path ?? null,
          splitTab: splitDoc?.path ?? null,
          splitLayoutJson,
          bottomTab: bottomDrawerTab,
          activePage: page,
        })
        .catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    activeDocumentKey,
    activeProject,
    bottomDrawerTab,
    browserPreview,
    documents,
    editorLayout,
    focusedGroupId,
    page,
    service,
  ]);

  async function saveDocument(document: EditorDocument) {
    const newline = document.savedContent.match(/\r\n|\r|\n/)?.[0] ?? "\n";
    const content = document.content
      .replace(/\r\n|\r|\n/g, "\n")
      .replace(/\n/g, newline);
    await service.saveProjectFile(
      document.projectId,
      document.path,
      document.savedContent,
      content,
    );
    setDocuments((current) =>
      current.map((item) =>
        item.key === document.key ? { ...item, savedContent: content } : item,
      ),
    );
    if (!browserPreview) {
      void service
        .deleteEditorDraft(document.projectId, document.path)
        .catch(() => undefined);
    }
  }

  async function saveDocuments(items: EditorDocument[]): Promise<boolean> {
    setSavingFiles(true);
    setProjectError(undefined);
    try {
      let savedAny = false;
      for (const document of items) {
        if (document.content !== document.savedContent) {
          await saveDocument(document);
          savedAny = true;
        }
      }
      if (savedAny) {
        bumpSyncVersion();
        if (activeProject) {
          void service
            .listExecutions(activeProject.id)
            .then(setExecutions)
            .catch(() => undefined);
          void refreshWorkspacePulse(activeProject.id);
        }
      }
      return true;
    } catch (error) {
      setProjectError(
        error instanceof Error ? error.message : "The file could not be saved.",
      );
      return false;
    } finally {
      setSavingFiles(false);
    }
  }

  function closeDocument(document: EditorDocument, groupId?: string) {
    const { editorLayout: currentLayout, focusedGroupId: currentFocusId } =
      useWorkspaceStore.getState();

    if (groupId) {
      const nextLayoutAfterGroupClose = closeTabInGroup(
        currentLayout,
        groupId,
        document.key,
      );
      const stillReferenced = listEditorGroups(nextLayoutAfterGroupClose).some(
        (group) => group.tabKeys.includes(document.key),
      );
      if (stillReferenced) {
        setEditorLayout(nextLayoutAfterGroupClose);
        if (currentFocusId === groupId) {
          const nextDocKey = findEditorGroup(
            nextLayoutAfterGroupClose,
            groupId,
          )?.activeTabKey;
          const nextDoc = documents.find((item) => item.key === nextDocKey);
          setSelectedFile(
            nextDoc?.path,
            nextDoc
              ? {
                  kind: "text",
                  sizeBytes: new TextEncoder().encode(nextDoc.savedContent)
                    .length,
                  content: nextDoc.savedContent,
                }
              : undefined,
          );
        }
        return;
      }
    }

    if (
      document.content !== document.savedContent &&
      !window.confirm(`Discard unsaved changes to ${document.path}?`)
    ) {
      return;
    }
    const remaining = documents.filter((item) => item.key !== document.key);
    setDocuments(remaining);
    if (!browserPreview) {
      void service
        .deleteEditorDraft(document.projectId, document.path)
        .catch(() => undefined);
    }
    const cleanedLayout = removeDocumentFromLayout(currentLayout, document.key);
    setEditorLayout(cleanedLayout);
    const focused =
      findEditorGroup(cleanedLayout, currentFocusId) ??
      listEditorGroups(cleanedLayout)[0];
    const next = remaining.find((item) => item.key === focused?.activeTabKey);
    setActiveDocumentKey(next?.key);
    setSelectedFile(
      next?.path,
      next
        ? {
            kind: "text",
            sizeBytes: new TextEncoder().encode(next.savedContent).length,
            content: next.savedContent,
          }
        : undefined,
    );
  }

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      const target = event.target;
      const isTextEntry =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.matches("input, textarea, select, [role='textbox']") ||
          Boolean(target.closest("[role='dialog'], dialog[open]")));
      const isMonacoInput =
        target instanceof HTMLElement &&
        Boolean(target.closest(".monaco-editor")) &&
        !target.closest(".find-widget, .monaco-inputbox");
      const isNonEditorTextEntry = isTextEntry && !isMonacoInput;
      const key = event.key.toLowerCase();

      if (
        event.key === "Shift" ||
        event.key === "Control" ||
        event.key === "Meta" ||
        event.key === "Alt"
      ) {
        return;
      }

      if (shortcutLeaderRef.current === "ctrl-b") {
        const isVerticalSplit =
          event.key === "|" || (event.shiftKey && event.code === "Backslash");
        const isHorizontalSplit =
          event.key === "_" || (event.shiftKey && event.code === "Minus");
        const isRemoveSplit =
          (event.key === "-" && !event.shiftKey) ||
          (!event.shiftKey && event.code === "Minus") ||
          event.code === "NumpadSubtract";
        const isNextWindow =
          !event.shiftKey && (key === "n" || event.code === "KeyN");
        const isPrevWindow =
          !event.shiftKey && (key === "p" || event.code === "KeyP");
        const isListWindows =
          !event.shiftKey && (key === "s" || event.code === "KeyS");
        const isCloseWindow =
          !event.shiftKey && (key === "x" || event.code === "KeyX");
        const isCreateWindow =
          !event.shiftKey && (key === "c" || event.code === "KeyC");
        const navDir: SplitNavDirection | null =
          key === "h" || event.code === "KeyH"
            ? "left"
            : key === "l" || event.code === "KeyL"
              ? "right"
              : key === "j" || event.code === "KeyJ"
                ? "up"
                : key === "k" || event.code === "KeyK"
                  ? "down"
                  : null;

        clearShortcutLeader();
        if (isNextWindow) {
          event.preventDefault();
          event.stopPropagation();
          cycleWindow(1);
          return;
        }
        if (isPrevWindow) {
          event.preventDefault();
          event.stopPropagation();
          cycleWindow(-1);
          return;
        }
        if (isListWindows) {
          event.preventDefault();
          event.stopPropagation();
          setWindowSwitcherOpen(true);
          return;
        }
        if (isCloseWindow && activeProject) {
          event.preventDefault();
          event.stopPropagation();
          requestCloseWindow();
          return;
        }
        if (isCreateWindow && !browserPreview) {
          event.preventDefault();
          event.stopPropagation();
          void openProject();
          return;
        }
        if (isVerticalSplit && page === "editor" && activeProject) {
          event.preventDefault();
          event.stopPropagation();
          splitEditorPane("vertical");
          return;
        }
        if (isHorizontalSplit && page === "editor" && activeProject) {
          event.preventDefault();
          event.stopPropagation();
          splitEditorPane("horizontal");
          return;
        }
        if (isRemoveSplit && page === "editor" && activeProject) {
          event.preventDefault();
          event.stopPropagation();
          closeEditorSplitPane();
          return;
        }
        if (navDir && page === "editor" && activeProject) {
          event.preventDefault();
          event.stopPropagation();
          focusAdjacentSplitPane(navDir);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }

      if (
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        key === "b" &&
        !isNonEditorTextEntry
      ) {
        event.preventDefault();
        event.stopPropagation();
        armShortcutLeader("ctrl-b");
        return;
      }

      if (
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        key === "e" &&
        activeProject &&
        !isNonEditorTextEntry
      ) {
        event.preventDefault();
        event.stopPropagation();
        setPage("editor");
        void savePreferences({
          ...preferences,
          explorerCollapsed: !preferences.explorerCollapsed,
        });
        return;
      }

      if (
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        key === "r" &&
        activeProject &&
        !isNonEditorTextEntry
      ) {
        event.preventDefault();
        event.stopPropagation();
        setPage("editor");
        if (preferences.inspectorCollapsed) {
          setRightPanelTab("rook");
        }
        void savePreferences({
          ...preferences,
          inspectorCollapsed: !preferences.inspectorCollapsed,
        });
        return;
      }

      if ((event.metaKey || event.ctrlKey) && key === "s") {
        event.preventDefault();
        const focused = findEditorGroup(
          useWorkspaceStore.getState().editorLayout,
          useWorkspaceStore.getState().focusedGroupId,
        );
        const focusedKey = focused?.activeTabKey ?? activeDocumentKey;
        void saveDocuments(
          event.shiftKey
            ? documents
            : documents.filter((document) => document.key === focusedKey),
        );
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        key === "p"
      ) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      } else if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        key === "p" &&
        activeProject &&
        !browserPreview
      ) {
        event.preventDefault();
        void openQuickOpen();
      } else if ((event.metaKey || event.ctrlKey) && key === "l") {
        event.preventDefault();
        focusDockedRook();
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        key === "f" &&
        activeProject
      ) {
        event.preventDefault();
        if (preferences.explorerCollapsed) {
          void savePreferences({ ...preferences, explorerCollapsed: false });
        }
        useAppStore.getState().focusWorkspaceSearch();
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        key === "r" &&
        activeProject
      ) {
        event.preventDefault();
        setPage("editor");
        setRookExpanded(!useAppStore.getState().rookExpanded);
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        key === "x" &&
        page === "editor" &&
        activeProject &&
        activeDocumentKey &&
        !browserPreview
      ) {
        event.preventDefault();
        setXrayTriggerNonce((n) => n + 1);
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.key === "\\" &&
        page === "editor" &&
        activeProject &&
        activeDocumentKey
      ) {
        event.preventDefault();
        const currentLayout = useWorkspaceStore.getState().editorLayout;
        if (countEditorGroups(currentLayout) > 1) {
          closeEditorSplitPane();
        } else {
          splitEditorPane("vertical");
        }
      } else if (event.altKey && event.key === "ArrowLeft" && !isTextEntry) {
        event.preventDefault();
        navigateHistoryStep(-1);
      } else if (event.altKey && event.key === "ArrowRight" && !isTextEntry) {
        event.preventDefault();
        navigateHistoryStep(1);
      } else if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        key === "j" &&
        activeProject &&
        !isNonEditorTextEntry
      ) {
        event.preventDefault();
        setPage("editor");
        void savePreferences({
          ...preferences,
          bottomDrawerCollapsed: !preferences.bottomDrawerCollapsed,
        });
      }
    }
    window.addEventListener("keydown", handleShortcut, true);
    return () => window.removeEventListener("keydown", handleShortcut, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    preferences,
    service,
    documents,
    activeDocumentKey,
    activeProject,
    browserPreview,
    paletteOpen,
    page,
    navHistory,
    navHistoryIndex,
  ]);

  useEffect(() => {
    if (!activeProject || browserPreview) {
      setLatestQuality(null);
      return;
    }
    let alive = true;
    void service
      .listQualityScans(activeProject.id)
      .then((runs) => {
        if (alive) {
          setLatestQuality({
            projectId: activeProject.id,
            run: runs[0] ?? null,
            stale: false,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [activeProject?.id, browserPreview, service]);

  async function savePreferences(next: UiPreferences) {
    if (browserPreview) {
      setPreferences(next);
      setPreferencesError(undefined);
      return;
    }
    setSavingPreferences(true);
    setPreferencesError(undefined);
    try {
      const saved = await service.updatePreferences(next);
      setPreferences(saved);
    } catch (error) {
      setPreferencesError(
        error instanceof Error
          ? error.message
          : "Display preferences could not be saved.",
      );
    } finally {
      setSavingPreferences(false);
    }
  }

  async function testNativeConnection() {
    setNativePending(true);
    setNativeError(undefined);
    setNativeResult(undefined);
    try {
      const response = await service.ping();
      setNativeResult(response.message);
    } catch (error) {
      setNativeError(
        error instanceof AppServiceError
          ? error
          : new AppServiceError(
              "native_unavailable",
              "The native command failed. Retry the connection check.",
              "",
              true,
            ),
      );
    } finally {
      setNativePending(false);
    }
  }

  useEffect(() => {
    if (!paletteOpen || !activeProject || browserPreview) return;
    let cancelled = false;
    setPaletteLoadingExtras(true);
    void Promise.allSettled([
      service.listProjectFiles(activeProject.id),
      service.listProjectSymbols(activeProject.id),
    ]).then(([filesRes, symbolsRes]) => {
      if (cancelled) return;
      if (filesRes.status === "fulfilled") setPaletteFiles(filesRes.value);
      if (symbolsRes.status === "fulfilled")
        setPaletteSymbols(symbolsRes.value);
      setPaletteLoadingExtras(false);
    });
    return () => {
      cancelled = true;
    };
  }, [paletteOpen, activeProject, browserPreview, service]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const activeDoc = documents.find(
      (doc) =>
        doc.key === activeDocumentKey && doc.projectId === activeProject?.id,
    );
    const items: PaletteCommand[] = [
      ...navigationItems.map((item) => ({
        id: `navigate-${item.id}`,
        label: `Go to ${item.label}`,
        description: item.description,
        category: "action" as const,
        run: () => navigateTracked(item.id),
      })),
      {
        id: "search-workspace",
        label: "Search Workspace Text",
        description: "Find code across repository files (⌘⇧F)",
        category: "action",
        run: () => {
          if (preferences.explorerCollapsed) {
            void savePreferences({ ...preferences, explorerCollapsed: false });
          }
          useAppStore.getState().focusWorkspaceSearch();
        },
      },
      {
        id: "open-quick-open",
        label: "Quick Open File",
        description: "Jump to a workspace file (⌘P)",
        category: "action",
        run: () => void openQuickOpen(),
      },
      {
        id: "open-verify-drawer",
        label: "Open Verification Drawer",
        description: "Run checks and inspect evidence in Workspace",
        category: "action",
        run: () => {
          setBottomDrawerTab("verify");
          navigateTracked("editor");
          if (preferences.bottomDrawerCollapsed) {
            void savePreferences({
              ...preferences,
              bottomDrawerCollapsed: false,
            });
          }
        },
      },
      {
        id: "open-project-pulse",
        label: "Go to Project Pulse",
        description: "Workspace overview and recent sessions",
        category: "action",
        run: () => navigateTracked("home"),
      },
      {
        id: "toggle-explorer",
        label: preferences.explorerCollapsed
          ? "Show file explorer"
          : "Hide file explorer",
        description: "Toggle the Workspace left sidebar (Ctrl+E)",
        category: "action",
        run: () =>
          void savePreferences({
            ...preferences,
            explorerCollapsed: !preferences.explorerCollapsed,
          }),
      },
      {
        id: "toggle-bottom-drawer",
        label: preferences.bottomDrawerCollapsed
          ? "Show bottom tools drawer"
          : "Hide bottom tools drawer",
        description: "Toggle Terminal, Run, Git, and Verify (⌘J)",
        category: "action",
        run: () => {
          setPage("editor");
          void savePreferences({
            ...preferences,
            bottomDrawerCollapsed: !preferences.bottomDrawerCollapsed,
          });
        },
      },
      {
        id: "toggle-inspector",
        label: preferences.inspectorCollapsed
          ? "Show Rook dock"
          : "Hide Rook dock",
        description: "Toggle the Workspace Rook & context dock (Ctrl+R)",
        category: "action",
        run: () =>
          void savePreferences({
            ...preferences,
            inspectorCollapsed: !preferences.inspectorCollapsed,
          }),
      },
      {
        id: "split-editor-vertical",
        label: "Split editor vertically",
        description: "Split active editor pane side-by-side (Ctrl+B |)",
        category: "action",
        run: () => {
          setPage("editor");
          splitEditorPane("vertical");
        },
      },
      {
        id: "split-editor-horizontal",
        label: "Split editor horizontally",
        description: "Split active editor pane top/bottom (Ctrl+B _)",
        category: "action",
        run: () => {
          setPage("editor");
          splitEditorPane("horizontal");
        },
      },
      {
        id: "close-active-split",
        label: "Close active split pane",
        description: "Remove focused split screen (Ctrl+B -)",
        category: "action",
        run: () => {
          setPage("editor");
          closeEditorSplitPane();
        },
      },
      {
        id: "focus-next-split-group",
        label: "Focus next split pane",
        description: "Navigate splits with Ctrl+B h/j/k/l",
        category: "action",
        run: () => {
          setPage("editor");
          const { editorLayout: curLayout, focusedGroupId: curFocus } =
            useWorkspaceStore.getState();
          setFocusedGroupId(cycleFocusedGroup(curLayout, curFocus, 1));
          setPaneFocusNonce((n) => n + 1);
        },
      },
      {
        id: "window-open-new",
        label: "Open project in new window",
        description: "Load another project into a screen (Ctrl+B c)",
        category: "action",
        run: () => void openProject(),
      },
      {
        id: "window-list",
        label: "List workspace windows",
        description: "Switch or close open project windows (Ctrl+B s)",
        category: "action",
        run: () => setWindowSwitcherOpen(true),
      },
      {
        id: "window-next",
        label: "Next workspace window",
        description: "Switch to next project screen (Ctrl+B n)",
        category: "action",
        run: () => cycleWindow(1),
      },
      {
        id: "window-prev",
        label: "Previous workspace window",
        description: "Switch to previous project screen (Ctrl+B p)",
        category: "action",
        run: () => cycleWindow(-1),
      },
      {
        id: "window-close",
        label: "Close current workspace window",
        description: "Close active project screen (Ctrl+B x)",
        category: "action",
        run: () => requestCloseWindow(),
      },
      {
        id: "toggle-theme",
        label: `Use ${preferences.theme === "dark" ? "light" : "dark"} theme`,
        description: "Change the application color treatment",
        category: "action",
        run: () =>
          void savePreferences({
            ...preferences,
            theme: preferences.theme === "dark" ? "light" : "dark",
          }),
      },
      // Rook commands
      ...(activeProject && activeDocumentKey && !browserPreview
        ? [
            {
              id: "rook-xray-active-file",
              label: "Rook: X-Ray Active File",
              description:
                "Summarize code blocks in background with Rook (⌘⇧X)",
              category: "rook" as const,
              run: () => {
                setPage("editor");
                setXrayTriggerNonce((n) => n + 1);
              },
            },
          ]
        : []),
      {
        id: "rook-focus-docked",
        label: "Focus Docked Rook Co-pilot",
        description: "Open and focus Rook beside the Editor (⌘L)",
        category: "rook",
        run: () => focusDockedRook(),
      },
      {
        id: "rook-toggle-expanded",
        label: useAppStore.getState().rookExpanded
          ? "Dock Rook Co-pilot"
          : "Expand Rook Focus View",
        description: "Toggle full-width Rook panel (⌘⇧R)",
        category: "rook",
        run: () => {
          setPage("editor");
          setRookExpanded(!useAppStore.getState().rookExpanded);
        },
      },
      {
        id: "rook-new-session",
        label: "Rook: New Conversation",
        description: "Start a fresh Rook session thread",
        category: "rook",
        run: () => {
          focusDockedRook();
          void startNewRookChat();
        },
      },
      {
        id: "rook-switch-ask-build",
        label:
          rookMode === "build"
            ? "Rook: Switch to Ask mode"
            : "Rook: Switch to Build mode",
        description: "Toggle read-only Ask vs mutating Build",
        category: "rook",
        run: () => {
          focusDockedRook();
          void switchRookMode(rookMode === "build" ? "ask" : "build");
        },
      },
      {
        id: "rook-toggle-plan-first",
        label: "Rook: Toggle Plan First",
        description: "Require Build plan confirmation before editing files",
        category: "rook",
        run: () => {
          useRookStore
            .getState()
            .setPlanFirst(!useRookStore.getState().planFirst);
          focusDockedRook();
        },
      },
    ];

    if (activeProject && !browserPreview) {
      items.push(
        {
          id: "open-code-quality",
          label: "Integrity: Open Workbench",
          description: "Inspect local analyzer findings and verify fixes",
          category: "action",
          run: () => navigateTracked("quality"),
        },
        {
          id: "quality-cancel-scan",
          label: "Integrity: Cancel Running Analysis",
          description: "Stop any active local quality analyzer processes",
          category: "action",
          run: () => void service.cancelQualityScan(activeProject.id),
        },
      );
    }

    if (activeProject?.isGitRepository) {
      items.push(
        {
          id: "rook-toggle-worktree",
          label:
            useRookStore.getState().buildTarget === "worktree"
              ? "Rook: Return Build to Direct Workspace"
              : "Rook: Build in Isolated Worktree",
          description: "Run candidate Build edits safely in a Git worktree",
          category: "rook",
          run: () => {
            focusDockedRook();
            if (useRookStore.getState().mode !== "build") {
              void switchRookMode("build").then(() =>
                switchRookBuildTarget("worktree"),
              );
            } else {
              void switchRookBuildTarget(
                useRookStore.getState().buildTarget === "worktree"
                  ? "direct"
                  : "worktree",
              );
            }
          },
        },
        {
          id: "open-workspace-review-palette",
          label: "Delta: Inspect Workspace Diff & Blast Radius",
          description: "Compare edits against HEAD or checkpoint",
          category: "action",
          run: () => openWorkspaceReview(undefined, "head"),
        },
      );
    }

    if (activeDoc) {
      items.push({
        id: "rook-ask-active-file",
        label: `Rook: Ask about ${activeDoc.path.split("/").at(-1) ?? activeDoc.path}`,
        description: `Attach ${activeDoc.path} context chip to Rook`,
        category: "rook",
        run: () => {
          attachContextChipToRook(
            {
              id: `file-${activeDoc.path}`,
              label: activeDoc.path,
              kind: "file",
              filePath: activeDoc.path,
              content: activeDoc.content.slice(0, 16_000),
            },
            "ask",
          );
        },
      });
    }

    if (activeProject && !browserPreview) {
      for (const path of paletteFiles) {
        const name = path.split("/").at(-1) ?? path;
        items.push({
          id: `file:${path}`,
          label: name,
          description: path,
          category: "file",
          keywords: path,
          supportsSplit: true,
          run: (options) => {
            setRookExpanded(false);
            navigateTo("editor");
            void openProjectFile(path, { split: options?.split });
          },
        });
      }

      for (const sym of paletteSymbols) {
        items.push({
          id: `sym:${sym.filePath}:${sym.line}:${sym.name}`,
          label: sym.name,
          description: `${sym.kind} · ${sym.filePath}:${sym.line}`,
          category: "symbol",
          keywords: `${sym.filePath} ${sym.kind}`,
          supportsSplit: true,
          run: (options) => {
            setRookExpanded(false);
            navigateTo("editor");
            void openProjectFile(sym.filePath, {
              line: sym.line,
              column: 1,
              split: options?.split,
            });
          },
        });
      }
    }

    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    preferences,
    service,
    activeProject?.id,
    activeDocumentKey,
    documents,
    browserPreview,
    rookMode,
    paletteFiles,
    paletteSymbols,
  ]);

  const platformShortcut = /Mac|iPhone|iPad/.test(navigator.platform)
    ? "⌘⇧P"
    : "Ctrl⇧P";

  const workbenchKeepAlive = Boolean(activeProject && !browserPreview);

  const dirtyProjectDocs = activeProject
    ? documents.filter(
        (doc) =>
          doc.projectId === activeProject.id &&
          doc.content !== doc.savedContent,
      )
    : [];

  const reviewView =
    browserPreview || !activeProject || !activeProject.isGitRepository ? (
      <section className="content-page" aria-labelledby="screen-title">
        <header className="page-heading">
          <p className="eyebrow">{activeProject?.name ?? "Review"}</p>
          <h1 id="screen-title">Review</h1>
        </header>
        <div className="empty-state anime-empty-panel">
          {renderAnimeEmptyEmblem()}
          <span className="empty-state-index">
            {browserPreview ? "Desktop only" : "Git required"}
          </span>
          <h2>
            {browserPreview
              ? "Not available in browser preview"
              : activeProject
                ? "Not a Git repository"
                : "Open a Git repository"}
          </h2>
          <p>
            Review shows live uncommitted diffs, pre-Rook checkpoints, per-file
            revert, and selective commits for Git repositories.
          </p>
        </div>
      </section>
    ) : (
      <WorkspaceReviewScreen
        service={service}
        project={activeProject}
        initialSelectedPaths={reviewInitialSelectedPaths}
        initialBaseline={reviewBaseline}
        preferences={preferences}
        executions={executions}
        recipes={projectRecipes}
        workspaceTrusted={workspaceTrusted}
        dirtyCount={dirtyProjectDocs.length}
        savingFiles={savingFiles}
        syncVersion={workspaceSyncVersion}
        isActive={page === "changes"}
        onSaveAllDirty={() => saveDocuments(dirtyProjectDocs)}
        onOpenInEditor={(path) => {
          navigateTo("editor");
          void openProjectFile(path);
        }}
        onOpenVerify={() => {
          setBottomDrawerTab("verify");
          navigateTracked("editor");
        }}
        onOpenQuality={() => navigateTracked("quality")}
        latestQualityRun={
          latestQuality?.projectId === activeProject.id
            ? latestQuality.run
            : null
        }
        latestQualityStale={
          latestQuality?.projectId === activeProject.id
            ? latestQuality.stale
            : false
        }
        onRunQuickRecipe={async (name) => {
          const execution = await service.runProjectRecipe(
            activeProject.id,
            name,
          );
          setExecutions((items) => [execution, ...items]);
          void refreshWorkspacePulse(activeProject.id);
        }}
        onRunQuickCheck={async (program, args) => {
          const execution = await service.runCheck(
            activeProject.id,
            program,
            args,
          );
          setExecutions((items) => [execution, ...items]);
          void refreshWorkspacePulse(activeProject.id);
        }}
        onSendNotesToRook={(prompt) => {
          useRookStore.getState().setDraft(prompt);
          rookDraftByProject.current[activeProject.id] = prompt;
          focusDockedRook();
          if (workspaceTrusted && rookMode !== "build") {
            void switchRookMode("build");
          }
        }}
        onAskRookWithContext={(chip, promptText, mode = "ask") => {
          useRookStore.getState().addContextChip(chip);
          useRookStore.getState().setDraft(promptText);
          rookDraftByProject.current[activeProject.id] = promptText;
          focusDockedRook();
          if (mode === "build" && workspaceTrusted && rookMode !== "build") {
            void switchRookMode("build");
          } else if (mode === "ask" && rookMode !== "ask") {
            void switchRookMode("ask");
          }
        }}
        onWorkspaceMutated={async () => {
          setChanges(
            await service.listChanges(activeProject.id).catch(() => []),
          );
          await syncWorkspaceFromDisk(activeProject.id);
        }}
      />
    );

  const dirtyQualityDocs = activeProject
    ? documents.filter(
        (doc) =>
          doc.projectId === activeProject.id &&
          doc.content !== doc.savedContent,
      )
    : [];
  const modelError = checkRookModelAvailability(
    rookCurrentModel,
    rookProviders,
  );
  const qualityView = (
    <QualityScreen
      service={service}
      project={activeProject ?? null}
      browserPreview={browserPreview}
      trusted={workspaceTrusted}
      rookWorktreeActive={Boolean(rookActiveWorktree)}
      rookBusy={Boolean(rookRunId)}
      rookModelConfigured={!modelError}
      rookModelName={rookCurrentModel?.name ?? null}
      qualityBatch={qualityBatch}
      unsavedCount={dirtyQualityDocs.length}
      editorDiagnostics={editorDiagnostics}
      activeFilePath={
        documents.find((doc) => doc.key === activeDocumentKey)?.path ?? null
      }
      isActive={page === "quality"}
      onRunningChange={setQualityScanning}
      onSaveAllDirty={() => saveDocuments(dirtyQualityDocs)}
      onTrust={() => requestWorkspaceTrust()}
      onOpenFile={(path, line) => {
        navigateTo("editor");
        void openProjectFile(path, { line });
      }}
      onOpenProject={() => void openProject()}
      onAskRook={(prompt) => {
        useRookStore.getState().setDraft(prompt);
        if (activeProject)
          rookDraftByProject.current[activeProject.id] = prompt;
        focusDockedRook();
        if (rookMode !== "ask") void switchRookMode("ask");
      }}
      onLaunchRemediation={launchQualityRemediation}
      onApplyRookWorktree={applyActiveWorktree}
      onFocusRook={focusDockedRook}
      onOpenRookModelPicker={() => {
        focusDockedRook();
        useRookStore.getState().requestOpenModelPicker();
      }}
      onOpenTerminal={openTerminalWithCommand}
      onMarkRemediationReScanned={() => {
        const current = useRookStore.getState().qualityBatch;
        if (current) {
          useRookStore.getState().setQualityBatch({
            ...current,
            status: "re_scanned",
          });
        }
      }}
      onDismissRemediationBanner={() =>
        useRookStore.getState().setQualityBatch(null)
      }
      onLatestRunChange={handleLatestQualityChange}
    />
  );

  const toolsView =
    browserPreview || !activeProject ? (
      <section className="content-page" aria-labelledby="screen-title">
        <header className="page-heading">
          <p className="eyebrow">Agent capabilities</p>
          <h1 id="screen-title">Arsenal &amp; capabilities</h1>
        </header>
        <div className="empty-state anime-empty-panel">
          {renderAnimeEmptyEmblem()}
          <span className="empty-state-index">Capabilities</span>
          <h2>{browserPreview ? "Not available yet" : "Open a project"}</h2>
          <p>
            Skills and MCP capability provenance requires the native app and an
            open project.
          </p>
        </div>
      </section>
    ) : (
      <ToolsScreen
        key={activeProject.id}
        service={service}
        project={activeProject}
        workspaceTrusted={workspaceTrusted}
        isActive={page === "tools"}
        onDraftChange={setToolsHasDraft}
        onTrustWorkspace={() => requestWorkspaceTrust()}
        onOpenRookWorkspace={() => focusDockedRook()}
        onOpenRookTerminal={openTerminalWithCommand}
        onOpenProjectFile={(path) => void openProjectFile(path)}
        onDraftRookPrompt={(prompt) => {
          useRookStore.getState().setDraft(prompt);
          focusDockedRook();
        }}
      />
    );

  let transientView: React.ReactNode = null;
  if (page === "settings") {
    transientView = (
      <SettingsScreen
        service={service}
        preferences={preferences}
        onPreferencesChange={savePreferences}
        savingPreferences={savingPreferences}
        rookDevSettings={rookDevSettings}
        rookDevError={rookDevError}
        onChooseRookCheckout={async () => {
          const path = await service.chooseRookCheckout();
          if (!path) return;
          try {
            setRookDevSettings(await service.setRookDevCheckout(path));
            setRookDevError(undefined);
          } catch (error) {
            setRookDevError(
              errorMessage(error, "The selected Rook checkout is invalid."),
            );
          }
        }}
        onClearRookCheckout={async () => {
          try {
            setRookDevSettings(await service.setRookDevCheckout(null));
            setRookDevError(undefined);
          } catch (error) {
            setRookDevError(
              errorMessage(error, "The Rook checkout could not be cleared."),
            );
          }
        }}
        nativeResult={nativeResult}
        nativeError={nativeError}
        nativeEvent={nativeEvent}
        nativePending={nativePending}
        onTestNative={testNativeConnection}
        browserPreview={browserPreview}
      />
    );
  } else if (page === "home") {
    transientView = (
      <ProjectPulseHome
        activeProject={activeProject}
        recentProjects={recentProjects}
        workspacePulse={workspacePulse}
        rookSessions={rookSessions}
        projectPending={projectPending}
        browserPreview={browserPreview}
        workspaceTrusted={workspaceTrusted}
        rookConnected={Boolean(rookSession)}
        rookMode={rookMode}
        onOpenProject={openProject}
        onNavigate={navigateTracked}
        onResumeRookSession={(id) => {
          focusDockedRook();
          void openRookChat(id);
        }}
      />
    );
  } else if (page === "security") {
    transientView = (
      <SecurityScreen
        service={service}
        project={activeProject ?? null}
        browserPreview={browserPreview}
        workspaceTrusted={workspaceTrusted}
        rookBusy={Boolean(rookRunId)}
        activeWorktree={rookActiveWorktree}
        securityBatch={securityBatch}
        onLaunchRemediation={launchSecurityRemediation}
        onConsultFinding={consultSecurityFinding}
        onFocusRook={focusDockedRook}
        onApplyRookWorktree={applyActiveWorktree}
        onMarkRemediationReScanned={(scanId) => {
          const current = useRookStore.getState().securityBatch;
          if (current && current.scanId === scanId) {
            useRookStore.getState().setSecurityBatch({
              ...current,
              status: "re_scanned",
            });
          }
        }}
        onDismissRemediationBanner={() =>
          useRookStore.getState().setSecurityBatch(null)
        }
      />
    );
  } else if (page === "context") {
    if (browserPreview || !activeProject) {
      transientView = (
        <section className="content-page" aria-labelledby="screen-title">
          <header className="page-heading">
            <p className="eyebrow">System understanding</p>
            <h1 id="screen-title">System Map</h1>
          </header>
          <div className="empty-state anime-empty-panel">
            {renderAnimeEmptyEmblem()}
            <span className="empty-state-index">
              {browserPreview ? "Desktop only" : "Project required"}
            </span>
            <h2>
              {browserPreview
                ? "Not available in browser preview"
                : "Open a project"}
            </h2>
            <p>
              Source relationship indexing, file history, and
              developer-confirmed context require the native desktop app and an
              open project.
            </p>
          </div>
        </section>
      );
    } else {
      const activeDoc =
        documents.find((doc) => doc.key === activeDocumentKey) ??
        documents.find((doc) => doc.projectId === activeProject.id);
      const openDocContents = Object.fromEntries(
        documents
          .filter((doc) => doc.projectId === activeProject.id)
          .map((doc) => [doc.path, doc.content]),
      );
      transientView = (
        <ContextLensScreen
          service={service}
          project={activeProject}
          initialFocusPath={contextFocusPath ?? activeDoc?.path}
          returnAnchor={returnSourceAnchor}
          syncVersion={workspaceSyncVersion}
          gitStatus={editorGitStatus}
          executions={executions.filter(
            (item) => item.projectId === activeProject.id,
          )}
          diagnostics={editorDiagnostics}
          activeDocumentPath={activeDoc?.path}
          openDocumentContents={openDocContents}
          workspaceTrusted={workspaceTrusted}
          onRunCheck={async (program, args, recipeName) => {
            if (!activeProject || !workspaceTrusted) return;
            const execution = recipeName
              ? await service.runProjectRecipe(activeProject.id, recipeName)
              : await service.runCheck(activeProject.id, program, args);
            setExecutions((items) => [execution, ...items]);
            void refreshWorkspacePulse(activeProject.id);
            navigateTo("verify");
          }}
          onReturnToSource={returnToSourceAnchor}
          onJumpToLocation={(relativePath, line, column) =>
            jumpToLocation(relativePath, line, column, false)
          }
          onAttachToRook={(chip, mode) => attachContextChipToRook(chip, mode)}
        />
      );
    }
  } else if (!workbenchKeepAlive) {
    if (page === "changes") {
      transientView = reviewView;
    } else if (page === "quality") {
      transientView = qualityView;
    } else if (page === "tools") {
      transientView = toolsView;
    }
  }

  const workspaceView = (
    <WorkspaceScreen
      service={service}
      preferences={preferences}
      onPreferencesChange={savePreferences}
      activeProject={activeProject}
      projectEntries={projectEntries}
      projectEntriesTruncated={projectEntriesTruncated}
      projectDirectory={projectDirectory}
      selectedFilePath={selectedFilePath}
      selectedFile={selectedFile}
      projectPending={projectPending}
      onOpenProject={openProject}
      onOpenProjectDirectory={(rel) => void openProjectDirectory(rel)}
      onOpenProjectFile={(path) => void openProjectFile(path)}
      documents={documents}
      activeDocumentKey={activeDocumentKey}
      editorLayout={editorLayout}
      focusedGroupId={focusedGroupId}
      paneFocusNonce={paneFocusNonce}
      shortcutLeader={shortcutLeader}
      splitLimitNotice={splitLimitNotice}
      onDismissSplitLimitNotice={() => setSplitLimitNotice(null)}
      onFocusGroup={(groupId) => {
        setFocusedGroupId(groupId);
        const group = findEditorGroup(
          useWorkspaceStore.getState().editorLayout,
          groupId,
        );
        const doc = documents.find((item) => item.key === group?.activeTabKey);
        if (doc) {
          setSelectedFile(doc.path, {
            kind: "text",
            sizeBytes: new TextEncoder().encode(doc.savedContent).length,
            content: doc.savedContent,
          });
        }
      }}
      onSplitGroup={(groupId, direction) => {
        splitEditorPane(direction, groupId);
      }}
      onCloseSplitGroup={(groupId) => {
        closeEditorSplitPane(groupId);
      }}
      onResizeSplitBranch={(branchId, dividerIndex, nextFirstSize) => {
        setEditorLayout((cur) =>
          resizeSplitBranch(cur, branchId, dividerIndex, nextFirstSize),
        );
      }}
      onEqualizeSplitBranch={(branchId) => {
        setEditorLayout((cur) => equalizeSplitBranch(cur, branchId));
      }}
      onOpenQuickOpen={() => void openQuickOpen()}
      revealTarget={revealTarget}
      editorSelection={editorSelection}
      onEditorSelectionChange={setEditorSelection}
      editorCursor={editorCursor}
      onEditorCursorChange={setEditorCursor}
      editorDiagnostics={editorDiagnostics}
      onEditorDiagnosticsChange={setEditorDiagnostics}
      returnSourceAnchor={returnSourceAnchor}
      onExpandToContextLens={expandToContextLens}
      inlinePatch={inlinePatch}
      inlinePatchSaving={inlinePatchSaving}
      inlinePatchError={inlinePatchError}
      onOpenInlinePatch={(doc) => openInlinePatchForDocument(doc)}
      onAcceptInlinePatch={acceptInlinePatch}
      onRejectInlinePatch={() => setInlinePatch(null)}
      onPromoteInlinePatch={promoteInlinePatchToChange}
      recoveredDraftNotice={recoveredDraftNotice}
      onDismissRecoveredDraftNotice={() => setRecoveredDraftNotice(undefined)}
      editorGitStatus={editorGitStatus}
      onEditorGitStatusChange={setEditorGitStatus}
      onJumpToLocation={jumpToLocation}
      onAttachContextChipToRook={attachContextChipToRook}
      onPromoteEditsToChange={promoteEditsToChange}
      onOpenWorkspaceReview={openWorkspaceReview}
      workspaceTrusted={workspaceTrusted}
      onTrustWorkspace={() => requestWorkspaceTrust()}
      onUntrustWorkspace={async () => {
        if (!activeProject) return;
        await service.untrustWorkspace(activeProject.id);
        setWorkspaceTrusted(false);
      }}
      onSelectDocument={(key, groupId) => {
        const targetGroupId = groupId ?? focusedGroupId;
        setEditorLayout((current) =>
          selectTabInGroup(current, targetGroupId, key),
        );
        setFocusedGroupId(targetGroupId);
        setActiveDocumentKey(key);
        const document = documents.find((item) => item.key === key);
        if (document) {
          setSelectedFile(document.path, {
            kind: "text",
            sizeBytes: new TextEncoder().encode(document.savedContent).length,
            content: document.savedContent,
          });
        }
      }}
      onUpdateDocument={updateDocument}
      onSaveDocuments={saveDocuments}
      onReloadDocument={reloadDocumentFromDisk}
      onKeepDocumentEdits={keepDocumentEdits}
      onCloseDocument={closeDocument}
      executions={executions}
      projectRecipes={projectRecipes}
      verifyChangeId={verifyChangeId}
      onRunCheck={async (program, args, changeId) => {
        if (!activeProject) return;
        const execution = await service.runCheck(
          activeProject.id,
          program,
          args,
          changeId || undefined,
        );
        setExecutions((items) => [execution, ...items]);
        void refreshWorkspacePulse(activeProject.id);
      }}
      onRunProjectRecipe={async (recipeName, changeId) => {
        if (!activeProject) return;
        const execution = await service.runProjectRecipe(
          activeProject.id,
          recipeName,
          changeId || undefined,
        );
        setExecutions((items) => [execution, ...items]);
        void refreshWorkspacePulse(activeProject.id);
      }}
      onPruneExecutions={async () => {
        if (!activeProject) return;
        await service.pruneProjectExecutions(activeProject.id, 50);
        setExecutions(
          await service.listExecutions(activeProject.id).catch(() => []),
        );
        void refreshWorkspacePulse(activeProject.id);
      }}
      savingFiles={savingFiles}
      workspaceSyncVersion={workspaceSyncVersion}
      lastSyncedAt={lastSyncedAt}
      browserPreview={browserPreview}
      rookFocusNonce={rookFocusNonce}
      onRookModeChange={(mode) => void switchRookMode(mode)}
      onRookNewSession={() => void startNewRookChat()}
      onRookOpenSession={(id) => void openRookChat(id)}
      onRookStart={() => {
        rookAttemptedProjectId.current = undefined;
        if (activeProject) {
          void ensureRookSession(activeProject, rookMode, true);
        }
      }}
      onRookDraftSave={(draft) => {
        if (activeProject) {
          rookDraftByProject.current[activeProject.id] = draft;
        }
      }}
      onPreviewRookPatch={(code) => {
        const targetDoc =
          documents.find((doc) => doc.key === activeDocumentKey) ??
          documents.find((doc) => doc.projectId === activeProject?.id);
        if (targetDoc) {
          openInlinePatchForDocument(targetDoc, code, "Rook response preview");
        } else {
          setProjectError(
            "Open a file in Editor first to preview a Rook patch inline.",
          );
        }
      }}
      onProposeInlinePatch={(patch) => {
        setInlinePatchError(undefined);
        setInlinePatch(patch);
        navigateTracked("editor");
      }}
      onEntryRenamed={(fromPath, toPath) => {
        if (!activeProject) return;
        const pid = activeProject.id;
        const remapped = remapDocumentsForRename(
          documents,
          pid,
          fromPath,
          toPath,
          activeDocumentKey,
          undefined,
          selectedFilePath,
        );
        const docKeyMap = new Map(
          documents.map((doc, idx) => [
            doc.key,
            remapped.documents[idx]?.key ?? doc.key,
          ]),
        );
        setDocuments(remapped.documents);
        setEditorLayout((cur) =>
          remapLayoutKeys(cur, (key) => docKeyMap.get(key) ?? key),
        );
        setActiveDocumentKey(remapped.activeDocumentKey);
        if (
          remapped.selectedFilePath &&
          remapped.selectedFilePath !== selectedFilePath
        ) {
          setSelectedFile(remapped.selectedFilePath, selectedFile);
        }
        bumpSyncVersion();
        void refreshWorkspacePulse(pid);
      }}
      onEntryDeleted={(deletedPath) => {
        if (!activeProject) return;
        const pid = activeProject.id;
        const pruned = pruneDocumentsForDelete(
          documents,
          pid,
          deletedPath,
          activeDocumentKey,
          undefined,
          selectedFilePath,
        );
        const validKeys = new Set(pruned.documents.map((doc) => doc.key));
        setDocuments(pruned.documents);
        setEditorLayout((cur) => pruneLayoutKeys(cur, validKeys));
        setActiveDocumentKey(pruned.activeDocumentKey);
        if (pruned.clearSelectedFile) {
          setSelectedFile(undefined, undefined);
        }
        bumpSyncVersion();
        void refreshWorkspacePulse(pid);
      }}
      onRefreshWorkspace={() => {
        if (!activeProject) return;
        bumpSyncVersion();
        void service
          .gitStatus(activeProject.id)
          .then(setEditorGitStatus)
          .catch(() => undefined);
        void refreshWorkspacePulse(activeProject.id);
      }}
      onRookBuildTargetChange={switchRookBuildTarget}
      onApplyWorktree={applyActiveWorktree}
      onDiscardWorktree={discardActiveWorktree}
      xrayTriggerNonce={xrayTriggerNonce}
      onConfigureRookModel={() => {
        focusDockedRook();
        useRookStore.getState().requestOpenModelPicker();
      }}
    />
  );

  const dirtyTotal =
    (workspacePulse?.dirtyCount ?? 0) + (workspacePulse?.untrackedCount ?? 0);
  const activeStatusFile =
    documents.find(
      (doc) =>
        doc.key === activeDocumentKey && doc.projectId === activeProject?.id,
    )?.path ?? selectedFilePath;

  const windowSwitcherItems = useMemo<WindowSwitcherItem[]>(
    () =>
      windows.map((win) => {
        const isActive = win.id === activeWindowId;
        const layout = isActive ? editorLayout : win.editorLayout;
        const tabCount = isActive
          ? collectOpenTabPaths(documents, win.id, layout).length
          : win.openTabPaths.length;
        return {
          id: win.id,
          name: win.project.name,
          path: win.project.path,
          branch: isActive
            ? (workspacePulse?.branch ?? win.branch)
            : win.branch,
          paneCount: countEditorGroups(layout),
          tabCount,
          dirtyCount: getWindowDirtyDocuments(documents, win.id).length,
          isActive,
        };
      }),
    [activeWindowId, documents, editorLayout, windows, workspacePulse?.branch],
  );

  const pendingCloseWindow = pendingCloseWindowId
    ? windows.find((win) => win.id === pendingCloseWindowId)
    : undefined;
  const pendingCloseDirtyPaths = useMemo(
    () =>
      pendingCloseWindowId
        ? getWindowDirtyDocuments(documents, pendingCloseWindowId).map(
            (doc) => doc.path,
          )
        : [],
    [documents, pendingCloseWindowId],
  );

  const isTauriRuntime =
    !browserPreview &&
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window;

  return (
    <div
      className="app-shell"
      data-theme={preferences.theme}
      data-density={preferences.density}
      style={
        {
          "--editor-font-size": `${preferences.editorFontSize}px`,
          "--inspector-width": `${preferences.inspectorWidth ?? defaultInspectorWidth()}px`,
          "--explorer-width": `${preferences.explorerWidth ?? 238}px`,
          "--drawer-height": `${preferences.bottomDrawerHeight ?? 240}px`,
        } as CSSProperties
      }
    >
      <header
        className={`system-titlebar${isTauriRuntime ? " is-tauri" : ""}`}
        aria-label="Window header"
        data-tauri-drag-region
      >
        <div className="system-titlebar-left" data-tauri-drag-region>
          <Dialog.Root open={paletteOpen} onOpenChange={setPaletteOpen}>
            <Dialog.Trigger asChild>
              <button
                className="system-search-trigger"
                type="button"
                title={`Search files, symbols, commands (${platformShortcut})`}
              >
                <span className="system-search-leading">
                  <span className="search-glyph" aria-hidden="true">
                    ⌕
                  </span>
                  <span className="command-placeholder">Search</span>
                </span>
                <kbd>{platformShortcut}</kbd>
              </button>
            </Dialog.Trigger>
            <CommandPalette
              commands={commands}
              loadingExtras={paletteLoadingExtras}
              onRun={(command, options) => {
                command.run(options);
                setPaletteOpen(false);
              }}
            />
          </Dialog.Root>
          <button
            type="button"
            className={`toolbar-icon-button system-home-button${page === "home" ? " is-active" : ""}`}
            aria-label="Home"
            aria-current={page === "home" ? "page" : undefined}
            title={activeProject ? `${activeProject.name} — Home` : "Home"}
            onClick={() => navigateTracked("home")}
          >
            <span className="system-nav-icon-wrap" aria-hidden="true">
              <img
                className="system-brand-mark"
                src={laplaceLogo}
                alt=""
                width={14}
                height={14}
              />
            </span>
          </button>
          <span className="system-nav-separator" aria-hidden="true" />
          <nav className="system-nav" aria-label="Primary navigation">
            {navigationItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`toolbar-icon-button system-nav-button${page === item.id ? " is-active" : ""}`}
                aria-label={item.label}
                aria-current={page === item.id ? "page" : undefined}
                title={item.label}
                onClick={() => navigateTracked(item.id)}
              >
                <span className="system-nav-icon-wrap" aria-hidden="true">
                  {headerNavIcon(item.id, item.symbol)}
                </span>
                {item.id === "changes" && dirtyTotal > 0 && (
                  <span
                    className="system-nav-badge"
                    aria-label={`${dirtyTotal} modified files`}
                  >
                    {dirtyTotal > 99 ? "99+" : dirtyTotal}
                  </span>
                )}
                {item.id === "quality" &&
                  (qualityScanning ? (
                    <span
                      className="system-nav-badge is-scanning"
                      aria-label="Integrity scanner running"
                    >
                      SCAN
                    </span>
                  ) : (
                    (() => {
                      const count =
                        latestQuality?.projectId === activeProject?.id &&
                        latestQuality?.run
                          ? latestQuality.run.findings.length
                          : 0;
                      return count > 0 ? (
                        <span
                          className="system-nav-badge"
                          aria-label={`${count} open integrity findings`}
                        >
                          {count > 99 ? "99+" : count}
                        </span>
                      ) : null;
                    })()
                  ))}
                {item.id === "tools" && toolsHasDraft && (
                  <span
                    className="system-nav-badge is-draft"
                    aria-label="Skill draft in progress"
                  >
                    DRAFT
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>

        <div className="system-titlebar-right" data-tauri-drag-region>
          {browserPreview && (
            <span className="preview-badge" role="status">
              Browser preview · native actions off
            </span>
          )}
          <TopbarPulse
            activeProject={activeProject}
            workspacePulse={workspacePulse}
            rookConnected={Boolean(rookSession)}
            rookConnecting={rookStartupPending}
            rookMode={rookMode}
            rookRunning={Boolean(rookRunId)}
            rookPermissionPending={rookPermissionPending}
            onOpenReview={() => navigateTracked("changes")}
            onOpenVerify={() => {
              setBottomDrawerTab("verify");
              navigateTracked("editor");
              if (preferences.bottomDrawerCollapsed) {
                void savePreferences({
                  ...preferences,
                  bottomDrawerCollapsed: false,
                });
              }
            }}
            onFocusRook={focusDockedRook}
          />
        </div>
      </header>

      <div className="app-body">
        <main
          className="screen"
          id="main-content"
          aria-labelledby="screen-title"
        >
          {!workbenchKeepAlive ? (
            page === "editor" ? (
              workspaceView
            ) : (
              transientView
            )
          ) : (
            <>
              <div
                className={`workbench-persistent-host${page === "editor" ? "" : " is-hidden"}`}
                aria-hidden={page !== "editor"}
              >
                {workspaceView}
              </div>
              {visitedWorkbenchPages.has("changes") && (
                <div
                  className={`workbench-persistent-host${page === "changes" ? "" : " is-hidden"}`}
                  aria-hidden={page !== "changes"}
                >
                  {reviewView}
                </div>
              )}
              {visitedWorkbenchPages.has("quality") && (
                <div
                  className={`workbench-persistent-host${page === "quality" ? "" : " is-hidden"}`}
                  aria-hidden={page !== "quality"}
                >
                  {qualityView}
                </div>
              )}
              {visitedWorkbenchPages.has("tools") && (
                <div
                  className={`workbench-persistent-host${page === "tools" ? "" : " is-hidden"}`}
                  aria-hidden={page !== "tools"}
                >
                  {toolsView}
                </div>
              )}
              {page !== "editor" &&
              page !== "changes" &&
              page !== "quality" &&
              page !== "tools"
                ? transientView
                : null}
            </>
          )}
        </main>
      </div>

      {(preferencesError || projectError) && (
        <div className="global-alert-stack">
          {preferencesError && (
            <div className="global-alert" role="alert">
              <div className="global-alert-head">
                <span className="global-alert-code">
                  SYS-ERR // PREFERENCES
                </span>
                <button
                  type="button"
                  className="global-alert-close"
                  aria-label="Dismiss preferences error"
                  onClick={() => setPreferencesError(undefined)}
                >
                  ×
                </button>
              </div>
              <p className="global-alert-message">{preferencesError}</p>
            </div>
          )}
          {projectError && (
            <div className="global-alert" role="alert">
              <div className="global-alert-head">
                <span className="global-alert-code">SYS-ERR // PROJECT</span>
                <button
                  type="button"
                  className="global-alert-close"
                  aria-label="Dismiss project error"
                  onClick={() => setProjectError(undefined)}
                >
                  ×
                </button>
              </div>
              <p className="global-alert-message">{projectError}</p>
            </div>
          )}
        </div>
      )}

      <QuickOpenDialog
        open={quickOpenOpen}
        files={quickOpenFiles}
        loading={quickOpenLoading}
        onOpenChange={setQuickOpenOpen}
        onSelectFile={(relativePath, openInSplit) => {
          navigateTo("editor");
          void openProjectFile(relativePath, { split: openInSplit });
        }}
      />

      <WindowSwitcherModal
        open={windowSwitcherOpen}
        items={windowSwitcherItems}
        browserPreview={browserPreview}
        onOpenChange={setWindowSwitcherOpen}
        onSelectWindow={switchToWindow}
        onRequestCloseWindow={requestCloseWindow}
        onOpenNewProject={() => void openProject()}
      />

      <CloseWindowConfirmModal
        open={Boolean(pendingCloseWindowId && pendingCloseWindow)}
        projectName={pendingCloseWindow?.project.name ?? "workspace"}
        dirtyPaths={pendingCloseDirtyPaths}
        saving={savingFiles}
        error={closeWindowError}
        onCancel={() => {
          setPendingCloseWindowId(null);
          setCloseWindowError(undefined);
        }}
        onKeepChanges={() => void confirmKeepAndCloseWindow()}
        onDiscard={confirmDiscardAndCloseWindow}
      />

      {activeProject && (
        <ProjectTrustModal
          open={trustModal !== null}
          projectName={activeProject.name}
          projectPath={activeProject.path}
          trusted={workspaceTrusted}
          reason={trustModal?.reason}
          pending={trustBusy}
          error={trustError}
          onTrust={() => void approveWorkspaceTrust()}
          onRevokeTrust={() => void revokeWorkspaceTrust()}
          onClose={() => setTrustModal(null)}
        />
      )}

      <footer className="statusbar" aria-label="Application status">
        <div className="statusbar-group">
          {activeProject ? (
            <button
              type="button"
              className={`statusbar-trust-btn ${workspaceTrusted ? "is-trusted" : "is-restricted"}`}
              title={
                workspaceTrusted
                  ? "Project trusted — click to review or revoke"
                  : "Restricted mode — click to review trust"
              }
              onClick={() => void requestWorkspaceTrust()}
            >
              <span className="statusbar-trust-dot" aria-hidden="true" />
              {workspaceTrusted ? "Trusted" : "Restricted"}
            </button>
          ) : (
            <span className="status-mark" aria-hidden="true">
              ◈
            </span>
          )}
          {windowSwitcherItems.length > 0 && (
            <>
              <div
                className="statusbar-windows"
                role="tablist"
                aria-label="Open workspace windows"
              >
                {windowSwitcherItems.map((win, idx) => (
                  <button
                    key={win.id}
                    type="button"
                    role="tab"
                    aria-selected={win.isActive}
                    className={`statusbar-window-chip${win.isActive ? " is-active" : ""}`}
                    title={`${win.name} (${win.path}) — Ctrl+B n/p switch · Ctrl+B s list · Ctrl+B x close`}
                    onClick={() => switchToWindow(win.id)}
                  >
                    <span className="statusbar-window-idx">{idx + 1}:</span>
                    <span className="statusbar-window-name">{win.name}</span>
                    {win.dirtyCount > 0 && (
                      <span
                        className="statusbar-window-dirty"
                        aria-label={`${win.dirtyCount} unsaved`}
                      />
                    )}
                  </button>
                ))}
                <button
                  type="button"
                  className="statusbar-window-list-btn"
                  title="List workspace windows (Ctrl+B s)"
                  aria-label="List workspace windows"
                  onClick={() => setWindowSwitcherOpen(true)}
                >
                  [{windowSwitcherItems.length}]
                </button>
              </div>
              <span className="status-separator" />
            </>
          )}
          {activeStatusFile ? (
            <>
              <span className="statusbar-file" title={activeStatusFile}>
                {activeStatusFile}
              </span>
              {page === "editor" && editorCursor && (
                <>
                  <span className="status-separator" />
                  <span>
                    Ln {editorCursor.line}, Col {editorCursor.column}
                  </span>
                </>
              )}
            </>
          ) : (
            <span>{activeProject ? "Ready" : "No workspace"}</span>
          )}
          <span className="status-separator" />
          <span>Local-first</span>
          {activeProject &&
            latestQuality?.projectId === activeProject.id &&
            latestQuality.run && (
              <>
                <span className="status-separator" />
                <button
                  type="button"
                  className="statusbar-quality-link"
                  title="Open Integrity workbench"
                  onClick={() => navigateTracked("quality")}
                >
                  Integrity:{" "}
                  {latestQuality.stale
                    ? "stale"
                    : `${latestQuality.run.findings.length} open`}
                </button>
              </>
            )}
        </div>
        <div className="statusbar-group statusbar-secondary">
          {shortcutLeader === "ctrl-b" ? (
            <span className="statusbar-chord-badge" role="status">
              Ctrl+B → n/p Win · s List · x Close · c New · |/_/- Split ·
              h/j/k/l Move · Esc
            </span>
          ) : (
            <span>
              Ctrl+B n/p/s/x Win · Ctrl+B |/_/- Split · Ctrl+E Files · Ctrl+R
              Rook · ⌘J Drawer
            </span>
          )}
          <span className="status-separator" />
          <span>{screenTitles[page]}</span>
        </div>
      </footer>
    </div>
  );
}
