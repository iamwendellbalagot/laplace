import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import laplaceLogo from "../../assets/brand/laplace-logo.png";
import type { AppService } from "../../services/app-service";
import type {
  EditorDiagnostic,
  ExecutionRecord,
  GitStatus,
  ProjectEntry,
  ProjectFileRead,
  ProjectRecipeSummary,
  ProjectSummary,
  ReviewDiffBaseline,
  RookContextChip,
  RookMode,
  UiPreferences,
} from "../../services/contracts";
import {
  useAppStore,
  type BottomDrawerTab,
  type RightPanelTab,
} from "../../state/app-store";
import { useRookStore } from "../../state/rook-store";
import { useXRayStore } from "../../state/xray-store";
import type { EditorDocument } from "../../state/workspace-store";
import { GitPanel } from "../git/GitPanel";
import { RookPanel } from "../rook/RookPanel";
import { RunPanel } from "../runs/RunPanel";
import { TerminalPanel } from "../terminal/TerminalPanel";
import {
  VerifyDrawerPanel,
  summarizeVerification,
} from "../verify/VerifyDrawerPanel";
import type { RevealTarget } from "./CodeEditor";
import { FileXRayOverlay } from "./FileXRayOverlay";
import { findActiveBlockForLine, xrayDocKey } from "./file-xray";
import type {
  EditorCursorState,
  EditorSelection,
} from "./EditorContextInspector";
import { FileTreeExplorer } from "./FileTreeExplorer";
import { parseUnifiedDiffHunksForFile } from "./git-gutter";
import { InlineCommandBar } from "./InlineCommandBar";
import {
  InlinePatchOverlay,
  type PendingInlinePatch,
} from "./InlinePatchOverlay";
import { WorkspaceRightPanel } from "./WorkspaceRightPanel";
import { WorkspaceSearchPanel } from "./WorkspaceSearchPanel";
import {
  MAX_EDITOR_SPLITS,
  countEditorGroups,
  findEditorGroup,
  listEditorGroups,
  type EditorLayoutNode,
  type EditorSplitBranch,
  type SplitDirection,
} from "./split-layout";
import type { ReturnSourceAnchor } from "../context/ContextLensScreen";

const CodeEditor = lazy(() =>
  import("./CodeEditor").then((module) => ({
    default: module.MemoCodeEditor,
  })),
);

function clampPanelSize(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function EdgeBracketTab({
  side,
  icon,
  className,
  ariaControls,
  ariaExpanded,
  ariaHidden,
  ariaLabel,
  title,
  tabIndex,
  onClick,
}: {
  side: "left" | "right";
  icon: "files" | "rook";
  className: string;
  ariaControls: string;
  ariaExpanded: boolean;
  ariaHidden?: boolean;
  ariaLabel: string;
  title: string;
  tabIndex?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`edge-bracket-tab edge-bracket-${side} ${className}`}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      aria-hidden={ariaHidden}
      tabIndex={tabIndex}
      aria-label={ariaLabel}
      title={title}
      onClick={onClick}
    >
      <svg
        className="edge-bracket-frame"
        width="28"
        height="72"
        viewBox="0 0 28 72"
        fill="none"
        aria-hidden="true"
      >
        <path
          className="edge-bracket-fill"
          d="M 0 0 C 0 11 21 10 25 20 V 52 C 21 62 0 61 0 72 Z"
        />
        <path
          className="edge-bracket-stroke"
          d="M 1 2 C 2 11 21 10.5 25 20 V 52 C 21 61.5 2 61 1 70"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
      <span className="edge-bracket-icon" aria-hidden="true">
        {icon === "files" ? (
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
            <path
              d="M5 3.5v8.75M5 10.25c0-2.1 4.25-1.6 4.25-3.75"
              stroke="currentColor"
              strokeWidth="1.45"
              strokeLinecap="round"
            />
            <circle cx="5" cy="3.25" r="1.35" fill="currentColor" />
            <circle cx="5" cy="12.5" r="1.35" fill="currentColor" />
            <circle cx="9.25" cy="6.25" r="1.35" fill="currentColor" />
          </svg>
        ) : (
          <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
            <path d="M4.2 2.5h1.5v1.6h1.55V2.5h1.5v1.6h1.55V2.5h1.5v3.1l-1.2 1.15v4.75l1.1 1.15V14H4.3v-1.35l1.1-1.15V6.75L4.2 5.6V2.5Z" />
          </svg>
        )}
      </span>
    </button>
  );
}

function WorkspaceToolIcon({ kind }: { kind: BottomDrawerTab }) {
  switch (kind) {
    case "terminal":
      return (
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M2.75 4.25 6.5 8l-3.75 3.75M8 11.75h5.25"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "run":
      return (
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4.5 3.25 12.25 8 4.5 12.75V3.25Z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "git":
      return (
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M5 4.5v7M5 10.25c0-2.5 5.5-2.1 5.5-4.75"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <circle cx="5" cy="3.25" r="1.35" fill="currentColor" />
          <circle cx="5" cy="12.25" r="1.35" fill="currentColor" />
          <circle cx="10.5" cy="4.75" r="1.35" fill="currentColor" />
        </svg>
      );
    case "verify":
      return (
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 2.25 13 4.4v3.85c0 3.05-2.1 5.2-5 6.1-2.9-.9-5-3.05-5-6.1V4.4L8 2.25Z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="m5.85 8.15 1.55 1.55 3-3.1"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

function WorkspaceTools({
  service,
  activeProject,
  documents,
  tab,
  collapsed,
  resizing,
  theme,
  onTabChange,
  onToggleCollapse,
  workspaceTrusted,
  onTrustWorkspace,
  onUntrustWorkspace,
  gitStatus,
  onGitStatusChange,
  executions,
  projectRecipes,
  verifyChangeId,
  savingFiles,
  syncVersion,
  onSaveDocuments,
  onRunCheck,
  onRunProjectRecipe,
  onPruneExecutions,
  onOpenFile,
  onJumpToLocation,
  onInvestigateInRook,
  onContinueAsChange,
  browserPreview,
}: {
  service: AppService;
  activeProject: ProjectSummary;
  documents: EditorDocument[];
  tab: BottomDrawerTab;
  collapsed: boolean;
  resizing: boolean;
  theme: "dark" | "light";
  onTabChange: (next: BottomDrawerTab) => void;
  onToggleCollapse: () => void;
  workspaceTrusted: boolean;
  onTrustWorkspace: () => Promise<void>;
  onUntrustWorkspace: () => Promise<void>;
  gitStatus?: GitStatus;
  onGitStatusChange: (status: GitStatus) => void;
  executions: ExecutionRecord[];
  projectRecipes: ProjectRecipeSummary[];
  verifyChangeId?: string;
  savingFiles: boolean;
  syncVersion: number;
  onSaveDocuments: (documents: EditorDocument[]) => Promise<boolean>;
  onRunCheck: (
    program: string,
    args: string[],
    changeId?: string,
  ) => Promise<void>;
  onRunProjectRecipe: (recipeName: string, changeId?: string) => Promise<void>;
  onPruneExecutions?: () => Promise<void>;
  onOpenFile: (relativePath: string) => void;
  onJumpToLocation: (
    relativePath: string,
    line: number,
    column?: number,
  ) => void;
  onInvestigateInRook: (chip: RookContextChip, mode?: RookMode) => void;
  onContinueAsChange?: (
    objective: string,
    selectedPaths: string[],
  ) => Promise<void>;
  browserPreview: boolean;
}) {
  const verifySummary = summarizeVerification(executions);
  const [terminalMounted, setTerminalMounted] = useState(false);

  useEffect(() => {
    setTerminalMounted(false);
  }, [activeProject.id]);

  useEffect(() => {
    if (!collapsed && tab === "terminal") {
      setTerminalMounted(true);
    }
  }, [collapsed, tab]);

  useEffect(() => {
    if (browserPreview || tab !== "git") return;
    void service
      .gitStatus(activeProject.id)
      .then(onGitStatusChange)
      .catch(() => undefined);
  }, [activeProject.id, browserPreview, onGitStatusChange, service, tab]);

  const selectToolTab = (next: BottomDrawerTab) => {
    onTabChange(next);
    if (collapsed) onToggleCollapse();
  };

  return (
    <section
      className={`workspace-tools${collapsed ? " workspace-tools-collapsed" : ""}${resizing ? " is-resizing" : ""}`}
      aria-label="Workspace tools"
    >
      <div
        className="workspace-tool-tabs"
        role="tablist"
        aria-label="Bottom tools"
      >
        <button
          role="tab"
          aria-selected={!collapsed && tab === "terminal"}
          onClick={() => selectToolTab("terminal")}
        >
          <WorkspaceToolIcon kind="terminal" />
          <span>Terminal</span>
        </button>
        <button
          role="tab"
          aria-selected={!collapsed && tab === "run"}
          onClick={() => selectToolTab("run")}
        >
          <WorkspaceToolIcon kind="run" />
          <span>Run</span>
        </button>
        <button
          role="tab"
          aria-selected={!collapsed && tab === "git"}
          onClick={() => selectToolTab("git")}
        >
          <WorkspaceToolIcon kind="git" />
          <span>Git changes</span>
          {gitStatus?.files.length ? (
            <span className="workspace-tab-count">
              {gitStatus.files.length}
            </span>
          ) : null}
        </button>
        <button
          role="tab"
          aria-selected={!collapsed && tab === "verify"}
          onClick={() => selectToolTab("verify")}
        >
          <WorkspaceToolIcon kind="verify" />
          <span>Verify</span>
        </button>
        <div className="workspace-tools-verify">
          <button
            type="button"
            className={`verify-status-pill verify-status-${verifySummary.status} workspace-tools-verify-badge`}
            title={
              verifySummary.latest
                ? `${verifySummary.latest.program} ${verifySummary.latest.args.join(" ")} — click to open Verify`
                : "Open Verify tab"
            }
            onClick={() => selectToolTab("verify")}
          >
            {verifySummary.label}
          </button>
          <button
            type="button"
            className="workspace-drawer-toggle"
            aria-label={
              collapsed ? "Expand tools drawer" : "Collapse tools drawer"
            }
            aria-expanded={!collapsed}
            title={collapsed ? "Expand drawer (⌘J)" : "Collapse drawer (⌘J)"}
            onClick={onToggleCollapse}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="m4 6 4 4 4-4"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>

      <div
        className={
          !collapsed && tab === "terminal" ? "workspace-tool-body" : "is-hidden"
        }
      >
        {terminalMounted && (
          <TerminalPanel
            service={service}
            workspaceId={activeProject.id}
            projectPath={activeProject.path}
            browserPreview={browserPreview}
            trusted={workspaceTrusted}
            theme={theme}
            onTrust={onTrustWorkspace}
            onUntrust={onUntrustWorkspace}
          />
        )}
      </div>

      <div
        className={
          !collapsed && tab === "run" ? "workspace-tool-body" : "is-hidden"
        }
      >
        <RunPanel
          service={service}
          projectId={activeProject.id}
          projectPath={activeProject.path}
          workspaceTrusted={workspaceTrusted}
          browserPreview={browserPreview}
          onTrustWorkspace={onTrustWorkspace}
          onJumpToLocation={onJumpToLocation}
          onInvestigateInRook={(chip) => onInvestigateInRook(chip, "ask")}
        />
      </div>

      {!collapsed && tab === "git" && (
        <div className="workspace-tool-body">
          {browserPreview ? (
            <div className="workspace-drawer-empty">
              <p role="status">Git access requires the native desktop app.</p>
            </div>
          ) : (
            <GitPanel
              service={service}
              projectId={activeProject.id}
              status={gitStatus}
              syncVersion={syncVersion}
              onStatus={onGitStatusChange}
              onOpenFile={onOpenFile}
              onOpenInReview={
                onContinueAsChange
                  ? (paths) => void onContinueAsChange("", paths)
                  : undefined
              }
            />
          )}
        </div>
      )}

      {!collapsed && tab === "verify" && (
        <div className="workspace-tool-body">
          <VerifyDrawerPanel
            service={service}
            activeProject={activeProject}
            documents={documents}
            executions={executions}
            projectRecipes={projectRecipes}
            verifyChangeId={verifyChangeId}
            workspaceTrusted={workspaceTrusted}
            savingFiles={savingFiles}
            browserPreview={browserPreview}
            onTrustWorkspace={onTrustWorkspace}
            onSaveDocuments={onSaveDocuments}
            onRunCheck={onRunCheck}
            onRunProjectRecipe={onRunProjectRecipe}
            onPruneExecutions={onPruneExecutions}
            onJumpToLocation={onJumpToLocation}
            onAttachContextChipToRook={onInvestigateInRook}
          />
        </div>
      )}
    </section>
  );
}

function SplitBranchContainer({
  branch,
  onResize,
  onEqualize,
  renderChild,
}: {
  branch: EditorSplitBranch;
  onResize: (
    branchId: string,
    dividerIndex: number,
    nextFirstSize: number,
  ) => void;
  onEqualize: (branchId: string) => void;
  renderChild: (node: EditorLayoutNode) => React.ReactNode;
}) {
  const branchRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | undefined>(undefined);
  const [draggingDivider, setDraggingDivider] = useState<number | null>(null);
  const dragRef = useRef<{
    dividerIndex: number;
    startPos: number;
    branchSpan: number;
    initialFirst: number;
    pairTotal: number;
    nextFirst: number;
  } | null>(null);

  useEffect(() => {
    const el = branchRef.current;
    if (!el) return;
    branch.sizes.forEach((size, idx) => {
      el.style.setProperty(`--branch-w-${idx}`, `${size}`);
    });
  }, [branch.sizes]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== undefined) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const isVertical = branch.direction === "vertical";

  const commitDrag = () => {
    const active = dragRef.current;
    if (!active) return;
    dragRef.current = null;
    setDraggingDivider(null);
    if (rafRef.current !== undefined) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = undefined;
    }
    onResize(branch.id, active.dividerIndex, active.nextFirst);
  };

  return (
    <div
      ref={branchRef}
      className={`editor-split-branch is-${branch.direction}${draggingDivider !== null ? " is-resizing" : ""}`}
    >
      {branch.children.map((child, idx) => (
        <div key={child.id} className="editor-split-node-group">
          <div
            className="editor-split-slot"
            style={
              {
                flex: `var(--branch-w-${idx}, ${branch.sizes[idx] ?? 50}) 1 0%`,
              } satisfies CSSProperties
            }
          >
            {renderChild(child)}
          </div>
          {idx < branch.children.length - 1 && (
            <div
              role="separator"
              aria-label={
                isVertical
                  ? "Resize horizontal split ratio"
                  : "Resize vertical split ratio"
              }
              aria-orientation={isVertical ? "vertical" : "horizontal"}
              aria-valuemin={10}
              aria-valuemax={90}
              aria-valuenow={Math.round(branch.sizes[idx] ?? 50)}
              tabIndex={0}
              className={`editor-split-sash is-${branch.direction}${draggingDivider === idx ? " is-dragging" : ""}`}
              onDoubleClick={() => onEqualize(branch.id)}
              onKeyDown={(event) => {
                const decKey = isVertical ? "ArrowLeft" : "ArrowUp";
                const incKey = isVertical ? "ArrowRight" : "ArrowDown";
                if (event.key === decKey || event.key === incKey) {
                  event.preventDefault();
                  const step = event.key === incKey ? 4 : -4;
                  onResize(branch.id, idx, (branch.sizes[idx] ?? 50) + step);
                } else if (event.key === "Enter" || event.key === "Home") {
                  event.preventDefault();
                  onEqualize(branch.id);
                }
              }}
              onPointerDown={(event) => {
                const container = branchRef.current;
                if (!container) return;
                const rect = container.getBoundingClientRect();
                const span = isVertical ? rect.width : rect.height;
                if (span <= 0) return;
                const initialFirst = branch.sizes[idx] ?? 50;
                const initialSecond = branch.sizes[idx + 1] ?? 50;
                dragRef.current = {
                  dividerIndex: idx,
                  startPos: isVertical ? event.clientX : event.clientY,
                  branchSpan: span,
                  initialFirst,
                  pairTotal: initialFirst + initialSecond,
                  nextFirst: initialFirst,
                };
                setDraggingDivider(idx);
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const active = dragRef.current;
                const container = branchRef.current;
                if (!active || !container || active.dividerIndex !== idx)
                  return;
                const currentPos = isVertical ? event.clientX : event.clientY;
                const deltaPct =
                  ((currentPos - active.startPos) / active.branchSpan) * 100;
                const minFraction = Math.min(12, active.pairTotal / 3);
                const nextFirst = Math.max(
                  minFraction,
                  Math.min(
                    active.pairTotal - minFraction,
                    active.initialFirst + deltaPct,
                  ),
                );
                active.nextFirst = nextFirst;
                if (rafRef.current === undefined) {
                  rafRef.current = window.requestAnimationFrame(() => {
                    rafRef.current = undefined;
                    if (!dragRef.current || !branchRef.current) return;
                    const {
                      dividerIndex,
                      pairTotal,
                      nextFirst: f,
                    } = dragRef.current;
                    branchRef.current.style.setProperty(
                      `--branch-w-${dividerIndex}`,
                      `${f}`,
                    );
                    branchRef.current.style.setProperty(
                      `--branch-w-${dividerIndex + 1}`,
                      `${pairTotal - f}`,
                    );
                  });
                }
              }}
              onPointerUp={commitDrag}
              onPointerCancel={commitDrag}
            />
          )}
        </div>
      ))}
    </div>
  );
}

export function WorkspaceScreen({
  service,
  preferences,
  onPreferencesChange,
  activeProject,
  projectEntries: _projectEntries,
  projectEntriesTruncated: _projectEntriesTruncated,
  projectDirectory,
  selectedFilePath,
  selectedFile,
  projectPending,
  onOpenProject,
  onOpenProjectDirectory,
  onOpenProjectFile,
  documents,
  activeDocumentKey,
  editorLayout,
  focusedGroupId,
  paneFocusNonce = 0,
  shortcutLeader,
  splitLimitNotice,
  onDismissSplitLimitNotice,
  onFocusGroup,
  onSplitGroup,
  onCloseSplitGroup,
  onResizeSplitBranch,
  onEqualizeSplitBranch,
  onOpenQuickOpen: _onOpenQuickOpen,
  revealTarget,
  editorSelection,
  onEditorSelectionChange,
  editorCursor,
  onEditorCursorChange,
  editorDiagnostics,
  onEditorDiagnosticsChange,
  returnSourceAnchor,
  onExpandToContextLens,
  inlinePatch,
  inlinePatchSaving,
  inlinePatchError,
  onOpenInlinePatch,
  onAcceptInlinePatch,
  onRejectInlinePatch,
  onPromoteInlinePatch,
  recoveredDraftNotice,
  onDismissRecoveredDraftNotice,
  editorGitStatus,
  onEditorGitStatusChange,
  onJumpToLocation,
  onAttachContextChipToRook,
  onPromoteEditsToChange,
  onOpenWorkspaceReview,
  workspaceTrusted,
  onTrustWorkspace,
  onUntrustWorkspace,
  onSelectDocument,
  onUpdateDocument,
  onSaveDocuments,
  onReloadDocument,
  onKeepDocumentEdits,
  onCloseDocument,
  executions,
  projectRecipes,
  verifyChangeId,
  onRunCheck,
  onRunProjectRecipe,
  onPruneExecutions,
  savingFiles,
  workspaceSyncVersion,
  lastSyncedAt,
  browserPreview,
  rookFocusNonce,
  onRookModeChange,
  onRookTrustBuild,
  onRookDismissTrustPrompt,
  onRookNewSession,
  onRookOpenSession,
  onRookStart,
  onRookDraftSave,
  onPreviewRookPatch,
  onProposeInlinePatch,
  onEntryRenamed,
  onEntryDeleted,
  onRefreshWorkspace,
  onUndoRookTurn,
  onRookBuildTargetChange,
  onApplyWorktree,
  onDiscardWorktree,
  xrayTriggerNonce = 0,
  onConfigureRookModel,
}: {
  service: AppService;
  preferences: UiPreferences;
  onPreferencesChange: (preferences: UiPreferences) => Promise<void>;
  activeProject?: ProjectSummary;
  projectEntries: ProjectEntry[];
  projectEntriesTruncated: boolean;
  projectDirectory: string;
  selectedFilePath?: string;
  selectedFile?: ProjectFileRead;
  projectPending: boolean;
  onOpenProject: (path?: string) => void;
  onOpenProjectDirectory: (relativePath: string) => void;
  onOpenProjectFile: (relativePath: string) => void;
  documents: EditorDocument[];
  activeDocumentKey?: string;
  editorLayout: EditorLayoutNode;
  focusedGroupId: string;
  paneFocusNonce?: number;
  shortcutLeader?: "ctrl-b" | null;
  splitLimitNotice?: string | null;
  onDismissSplitLimitNotice?: () => void;
  onFocusGroup: (groupId: string) => void;
  onSplitGroup: (groupId: string, direction: SplitDirection) => void;
  onCloseSplitGroup: (groupId: string) => void;
  onResizeSplitBranch: (
    branchId: string,
    dividerIndex: number,
    nextFirstSize: number,
  ) => void;
  onEqualizeSplitBranch: (branchId: string) => void;
  onOpenQuickOpen: () => void;
  revealTarget: {
    key: string;
    line: number;
    column?: number;
    nonce: number;
  } | null;
  editorSelection: EditorSelection | null;
  onEditorSelectionChange: (selection: EditorSelection | null) => void;
  editorCursor: EditorCursorState | null;
  onEditorCursorChange: (cursor: EditorCursorState | null) => void;
  editorDiagnostics: EditorDiagnostic[];
  onEditorDiagnosticsChange: (diagnostics: EditorDiagnostic[]) => void;
  returnSourceAnchor: ReturnSourceAnchor | null;
  onExpandToContextLens: (focusPath?: string) => void;
  inlinePatch: PendingInlinePatch | null;
  inlinePatchSaving: boolean;
  inlinePatchError?: string;
  onOpenInlinePatch: (doc: EditorDocument) => void;
  onAcceptInlinePatch: (nextContent: string) => Promise<void>;
  onRejectInlinePatch: () => void;
  onPromoteInlinePatch: (nextContent: string) => Promise<void>;
  recoveredDraftNotice?: string;
  onDismissRecoveredDraftNotice: () => void;
  editorGitStatus?: GitStatus;
  onEditorGitStatusChange: (status: GitStatus) => void;
  onJumpToLocation: (
    relativePath: string,
    line: number,
    column?: number,
    recordReturnAnchor?: boolean,
  ) => void;
  onAttachContextChipToRook: (chip: RookContextChip, mode?: RookMode) => void;
  onPromoteEditsToChange: (
    objective: string,
    selectedPaths: string[],
  ) => Promise<void>;
  onOpenWorkspaceReview: (
    selectedPaths?: string[],
    baseline?: ReviewDiffBaseline,
  ) => void;
  workspaceTrusted: boolean;
  onTrustWorkspace: () => Promise<void>;
  onUntrustWorkspace: () => Promise<void>;
  onSelectDocument: (key: string, groupId?: string) => void;
  onUpdateDocument: (key: string, content: string) => void;
  onSaveDocuments: (documents: EditorDocument[]) => Promise<boolean>;
  onReloadDocument: (key: string) => void;
  onKeepDocumentEdits: (key: string) => void;
  onCloseDocument: (document: EditorDocument, groupId?: string) => void;
  executions: ExecutionRecord[];
  projectRecipes: ProjectRecipeSummary[];
  verifyChangeId: string;
  onRunCheck: (
    program: string,
    args: string[],
    changeId?: string,
  ) => Promise<void>;
  onRunProjectRecipe: (recipeName: string, changeId?: string) => Promise<void>;
  onPruneExecutions: () => Promise<void>;
  savingFiles: boolean;
  workspaceSyncVersion: number;
  lastSyncedAt?: number;
  browserPreview: boolean;
  rookFocusNonce: number;
  onRookModeChange: (mode: RookMode) => void;
  onRookTrustBuild: () => void;
  onRookDismissTrustPrompt: () => void;
  onRookNewSession: () => void;
  onRookOpenSession: (id: string) => void;
  onRookStart: () => void;
  onRookDraftSave: (draft: string) => void;
  onPreviewRookPatch: (code: string) => void;
  onProposeInlinePatch?: (patch: PendingInlinePatch) => void;
  onEntryRenamed?: (fromRelativePath: string, toRelativePath: string) => void;
  onEntryDeleted?: (relativePath: string) => void;
  onRefreshWorkspace?: () => void;
  onUndoRookTurn: (
    messageIndex: number,
    touchedFiles: string[],
  ) => Promise<void>;
  onRookBuildTargetChange?: (
    target: "direct" | "worktree",
  ) => Promise<void> | void;
  onApplyWorktree?: () => Promise<void>;
  onDiscardWorktree?: () => Promise<void>;
  xrayTriggerNonce?: number;
  onConfigureRookModel?: () => void;
}) {
  const xrayEntries = useXRayStore((s) => s.entries);
  const leftSidebarTab = useAppStore((s) => s.leftSidebarTab);
  const setLeftSidebarTab = useAppStore((s) => s.setLeftSidebarTab);
  const searchFocusNonce = useAppStore((s) => s.searchFocusNonce);
  const rightPanelTab = useAppStore((s) => s.rightPanelTab);
  const setRightPanelTab = useAppStore((s) => s.setRightPanelTab);
  const rookExpanded = useAppStore((s) => s.rookExpanded);
  const setRookExpanded = useAppStore((s) => s.setRookExpanded);
  const bottomDrawerTab = useAppStore((s) => s.bottomDrawerTab);
  const setBottomDrawerTab = useAppStore((s) => s.setBottomDrawerTab);
  const rookRunId = useRookStore((s) => s.runId);
  const rookMessages = useRookStore((s) => s.messages);
  const rookMode = useRookStore((s) => s.mode);
  const rookTouchedPaths = useMemo(() => {
    const paths = new Set<string>();
    const recent = rookMessages.slice(-4);
    for (const msg of recent) {
      for (const file of msg.touchedFiles ?? []) paths.add(file);
    }
    return [...paths];
  }, [rookMessages]);

  const explorerCollapsed = Boolean(preferences.explorerCollapsed);
  const bottomDrawerCollapsed = Boolean(preferences.bottomDrawerCollapsed);
  const resolvedExplorerWidth = preferences.explorerWidth ?? 238;
  const resolvedDrawerHeight = preferences.bottomDrawerHeight ?? 240;

  const [draftWidth, setDraftWidth] = useState(preferences.inspectorWidth);
  const [draftExplorerWidth, setDraftExplorerWidth] = useState(
    resolvedExplorerWidth,
  );
  const [draftDrawerHeight, setDraftDrawerHeight] =
    useState(resolvedDrawerHeight);
  const [isResizingInspector, setIsResizingInspector] = useState(false);
  const [isResizingExplorer, setIsResizingExplorer] = useState(false);
  const [isResizingDrawer, setIsResizingDrawer] = useState(false);
  const [gitDiffText, setGitDiffText] = useState("");
  const [inlineCommandTarget, setInlineCommandTarget] = useState<{
    filePath: string;
    startLine: number;
    endLine: number;
  } | null>(null);
  const projectDocuments = useMemo(
    () =>
      documents.filter((document) => document.projectId === activeProject?.id),
    [activeProject?.id, documents],
  );
  const documentsByKey = useMemo(
    () => new Map(projectDocuments.map((doc) => [doc.key, doc])),
    [projectDocuments],
  );
  const focusedGroup =
    findEditorGroup(editorLayout, focusedGroupId) ??
    listEditorGroups(editorLayout)[0];
  const activeDocument =
    (focusedGroup?.activeTabKey
      ? documentsByKey.get(focusedGroup.activeTabKey)
      : undefined) ?? documentsByKey.get(activeDocumentKey ?? "");
  const focusedDocument = activeDocument;
  const paneCount = countEditorGroups(editorLayout);
  const orderedGroups = useMemo(
    () => listEditorGroups(editorLayout),
    [editorLayout],
  );
  const groupIndexById = useMemo(
    () => new Map(orderedGroups.map((group, idx) => [group.id, idx])),
    [orderedGroups],
  );
  const draftWidthRef = useRef(preferences.inspectorWidth);
  const draftExplorerWidthRef = useRef(resolvedExplorerWidth);
  const draftDrawerHeightRef = useRef(resolvedDrawerHeight);
  const drag = useRef<{ x: number; width: number } | undefined>(undefined);
  const explorerDrag = useRef<{ x: number; width: number } | undefined>(
    undefined,
  );
  const drawerDrag = useRef<{ y: number; height: number } | undefined>(
    undefined,
  );
  const editorTabsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeTab =
      editorTabsRef.current?.querySelector(".editor-tab-active");
    if (activeTab instanceof HTMLElement) {
      activeTab.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [activeDocumentKey, projectDocuments.length]);

  useEffect(() => {
    setDraftWidth(preferences.inspectorWidth);
    draftWidthRef.current = preferences.inspectorWidth;
    document.documentElement.style.setProperty(
      "--inspector-width-live",
      `${preferences.inspectorWidth}px`,
    );
  }, [preferences.inspectorWidth]);

  useEffect(() => {
    setDraftExplorerWidth(resolvedExplorerWidth);
    draftExplorerWidthRef.current = resolvedExplorerWidth;
    document.documentElement.style.setProperty(
      "--explorer-width-live",
      `${resolvedExplorerWidth}px`,
    );
  }, [resolvedExplorerWidth]);

  useEffect(() => {
    setDraftDrawerHeight(resolvedDrawerHeight);
    draftDrawerHeightRef.current = resolvedDrawerHeight;
    document.documentElement.style.setProperty(
      "--drawer-height-live",
      `${resolvedDrawerHeight}px`,
    );
  }, [resolvedDrawerHeight]);

  useEffect(() => {
    if (browserPreview || !activeProject || !activeProject.isGitRepository) {
      setGitDiffText("");
      return;
    }
    let cancelled = false;
    void service
      .gitDiff(activeProject.id)
      .then((diff) => {
        if (!cancelled) setGitDiffText(diff);
      })
      .catch(() => {
        if (!cancelled) setGitDiffText("");
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeProject?.id,
    activeProject?.isGitRepository,
    browserPreview,
    service,
    workspaceSyncVersion,
  ]);

  const gutterMarkersByPath = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof parseUnifiedDiffHunksForFile>
    >();
    for (const doc of projectDocuments) {
      if (!map.has(doc.path)) {
        map.set(doc.path, parseUnifiedDiffHunksForFile(gitDiffText, doc.path));
      }
    }
    return map;
  }, [gitDiffText, projectDocuments]);

  const changeWidth = (width: number) => {
    const bounded = clampPanelSize(width, 220, 560);
    draftWidthRef.current = bounded;
    setDraftWidth(bounded);
    document.documentElement.style.setProperty(
      "--inspector-width-live",
      `${bounded}px`,
    );
  };

  const changeExplorerWidth = (width: number) => {
    const bounded = clampPanelSize(width, 170, 420);
    draftExplorerWidthRef.current = bounded;
    setDraftExplorerWidth(bounded);
    document.documentElement.style.setProperty(
      "--explorer-width-live",
      `${bounded}px`,
    );
  };

  const changeDrawerHeight = (height: number) => {
    const bounded = clampPanelSize(height, 140, 480);
    draftDrawerHeightRef.current = bounded;
    setDraftDrawerHeight(bounded);
    document.documentElement.style.setProperty(
      "--drawer-height-live",
      `${bounded}px`,
    );
  };

  if (rookExpanded && activeProject) {
    return (
      <section
        className="content-page rook-page rook-expanded-host"
        aria-label="Rook Focus View"
      >
        <RookPanel
          service={service}
          variant="expanded"
          browserPreview={browserPreview}
          focusNonce={rookFocusNonce}
          onRookModeChange={onRookModeChange}
          onRookTrustBuild={onRookTrustBuild}
          onRookDismissTrustPrompt={onRookDismissTrustPrompt}
          onRookNewSession={onRookNewSession}
          onRookOpenSession={onRookOpenSession}
          onRookStart={onRookStart}
          onRookDraftSave={onRookDraftSave}
          onPreviewRookPatch={(code) => {
            setRookExpanded(false);
            onPreviewRookPatch(code);
          }}
          onJumpToLocation={(relPath, line, col) => {
            setRookExpanded(false);
            onJumpToLocation(relPath, line, col, true);
          }}
          onOpenReview={(paths, baseline) => {
            setRookExpanded(false);
            onOpenWorkspaceReview(paths, baseline);
          }}
          onOpenVerify={() => {
            setRookExpanded(false);
            setBottomDrawerTab("verify");
            if (bottomDrawerCollapsed) {
              void onPreferencesChange({
                ...preferences,
                bottomDrawerCollapsed: false,
              });
            }
          }}
          onUndoTurn={onUndoRookTurn}
          onToggleExpand={() => setRookExpanded(false)}
          onRookBuildTargetChange={onRookBuildTargetChange}
          onApplyWorktree={onApplyWorktree}
          onDiscardWorktree={onDiscardWorktree}
        />
      </section>
    );
  }

  const renderLayoutNode = (node: EditorLayoutNode): React.ReactNode => {
    if (node.kind === "branch") {
      return (
        <SplitBranchContainer
          key={node.id}
          branch={node}
          onResize={onResizeSplitBranch}
          onEqualize={onEqualizeSplitBranch}
          renderChild={renderLayoutNode}
        />
      );
    }

    const groupIndex = groupIndexById.get(node.id) ?? 0;
    const isFocused = focusedGroup?.id === node.id;
    const rawGroupDocs = node.tabKeys
      .map((key) => documentsByKey.get(key))
      .filter((doc): doc is EditorDocument => Boolean(doc));
    const groupDocs =
      rawGroupDocs.length === 0 && paneCount === 1
        ? projectDocuments
        : rawGroupDocs;
    const groupActiveDoc =
      (node.activeTabKey ? documentsByKey.get(node.activeTabKey) : undefined) ??
      groupDocs[0];
    const gutterMarkers = groupActiveDoc
      ? (gutterMarkersByPath.get(groupActiveDoc.path) ?? [])
      : [];
    const xrayEnabled = Boolean(
      isFocused && groupActiveDoc && activeProject && !browserPreview,
    );
    const xrayEntry =
      xrayEnabled && groupActiveDoc && activeProject
        ? xrayEntries[xrayDocKey(activeProject.id, groupActiveDoc.path)]
        : undefined;
    const xrayCursorLine =
      xrayEnabled &&
      groupActiveDoc &&
      editorCursor?.path === groupActiveDoc.path
        ? editorCursor.line
        : null;
    const xrayResult = xrayEntry?.overlayOpen ? xrayEntry.result : null;
    const xrayTargetBlock = xrayResult
      ? (xrayResult.blocks.find((b) => b.id === xrayEntry?.hoveredBlockId) ??
        (() => {
          const cursorBlockId =
            xrayCursorLine !== null
              ? findActiveBlockForLine(xrayResult.blocks, xrayCursorLine)
              : null;
          const id = cursorBlockId ?? xrayEntry?.selectedBlockId;
          return id ? xrayResult.blocks.find((b) => b.id === id) : undefined;
        })())
      : undefined;
    const xrayHighlight = xrayTargetBlock
      ? {
          startLine: xrayTargetBlock.startLine,
          endLine: xrayTargetBlock.endLine,
          tone: (xrayEntry?.hoveredBlockId === xrayTargetBlock.id
            ? "hover"
            : "active") as "hover" | "active",
        }
      : null;

    return (
      <div
        key={node.id}
        className={`editor-group code-editor${isFocused ? " is-focused-pane" : ""}`}
        data-group-id={node.id}
        tabIndex={-1}
        onMouseDown={() => onFocusGroup(node.id)}
      >
        <div className="editor-group-header">
          <div
            ref={isFocused ? editorTabsRef : undefined}
            className="editor-tabs"
            role="tablist"
            aria-label={
              paneCount === 1
                ? "Open files"
                : `Open files · Pane ${groupIndex + 1}`
            }
            onWheel={(event) => {
              const el = event.currentTarget;
              if (
                el.scrollWidth > el.clientWidth &&
                Math.abs(event.deltaY) > Math.abs(event.deltaX)
              ) {
                el.scrollLeft += event.deltaY;
              }
            }}
          >
            {groupDocs.map((document) => {
              const fileName = document.path.split(/[\\/]/).at(-1);
              const isActiveTab = document.key === groupActiveDoc?.key;
              const isDirty = document.content !== document.savedContent;
              return (
                <div
                  className={`editor-tab${isActiveTab ? " editor-tab-active" : ""}`}
                  key={document.key}
                  role="presentation"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActiveTab}
                    title={document.path}
                    onClick={() => {
                      onSelectDocument(document.key, node.id);
                    }}
                  >
                    <span className="editor-tab-label">{fileName}</span>
                    {document.externalChange && (
                      <span
                        className="editor-tab-conflict"
                        aria-label="changed on disk"
                        title="Changed on disk"
                      >
                        ↻
                      </span>
                    )}
                    {isDirty && (
                      <span
                        className="editor-tab-dirty"
                        aria-label="unsaved changes"
                        title="Unsaved changes"
                      />
                    )}
                  </button>
                  <button
                    className="editor-tab-close"
                    type="button"
                    aria-label={`Close ${fileName}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onCloseDocument(document, node.id);
                    }}
                  >
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 12 12"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M3 3L9 9M9 3L3 9"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </div>
              );
            })}
          </div>

          <div className="editor-top-actions">
            {!browserPreview &&
              activeProject &&
              groupActiveDoc &&
              isFocused && (
                <button
                  className="editor-save-button"
                  type="button"
                  title="Inline Edit with Rook (⌘K / Ctrl+K)"
                  onClick={() => {
                    const sel =
                      editorSelection?.path === groupActiveDoc.path
                        ? editorSelection
                        : null;
                    const cur =
                      editorCursor?.path === groupActiveDoc.path
                        ? editorCursor
                        : null;
                    setInlineCommandTarget({
                      filePath: groupActiveDoc.path,
                      startLine: sel?.startLine ?? cur?.line ?? 1,
                      endLine: sel?.endLine ?? cur?.line ?? 1,
                    });
                  }}
                >
                  Edit ⌘K
                </button>
              )}
            <button
              type="button"
              className="editor-group-action"
              aria-label="Split editor vertically"
              title={
                paneCount >= MAX_EDITOR_SPLITS
                  ? `Split limit (${MAX_EDITOR_SPLITS}) reached`
                  : "Split Right (Ctrl+B |)"
              }
              disabled={paneCount >= MAX_EDITOR_SPLITS}
              onClick={(event) => {
                event.stopPropagation();
                onSplitGroup(node.id, "vertical");
              }}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 14 14"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="1.5"
                  y="2"
                  width="11"
                  height="10"
                  rx="1.2"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
                <path d="M7 2V12" stroke="currentColor" strokeWidth="1.25" />
              </svg>
            </button>
            <button
              type="button"
              className="editor-group-action"
              aria-label="Split editor horizontally"
              title={
                paneCount >= MAX_EDITOR_SPLITS
                  ? `Split limit (${MAX_EDITOR_SPLITS}) reached`
                  : "Split Down (Ctrl+B _)"
              }
              disabled={paneCount >= MAX_EDITOR_SPLITS}
              onClick={(event) => {
                event.stopPropagation();
                onSplitGroup(node.id, "horizontal");
              }}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 14 14"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="1.5"
                  y="2"
                  width="11"
                  height="10"
                  rx="1.2"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
                <path
                  d="M1.5 7H12.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
              </svg>
            </button>
            {paneCount > 1 && (
              <button
                type="button"
                className="editor-group-action is-close"
                aria-label="Close split pane"
                title="Close Active Split (Ctrl+B -)"
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseSplitGroup(node.id);
                }}
              >
                ×
              </button>
            )}
          </div>
        </div>

        {groupActiveDoc ? (
          <>
            {groupActiveDoc.externalChange && (
              <div
                className="editor-external-banner"
                role="status"
                aria-label="External file change"
              >
                <p>
                  {groupActiveDoc.externalChange.kind === "deleted"
                    ? "This file was removed on disk."
                    : groupActiveDoc.externalChange.kind === "unreadable"
                      ? "This file changed on disk and is no longer a supported UTF-8 text file."
                      : "This file changed on disk while you have unsaved edits."}
                </p>
                <div className="editor-external-banner-actions">
                  {groupActiveDoc.externalChange.kind === "modified" && (
                    <button
                      type="button"
                      className="button button-primary"
                      onClick={() => onReloadDocument(groupActiveDoc.key)}
                    >
                      Reload from disk
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() => onKeepDocumentEdits(groupActiveDoc.key)}
                  >
                    {groupActiveDoc.externalChange.kind === "deleted"
                      ? "Keep open"
                      : "Keep mine"}
                  </button>
                </div>
              </div>
            )}
            <Suspense
              fallback={<p className="editor-loading">Loading editor…</p>}
            >
              <CodeEditor
                path={`${groupActiveDoc.projectId}/${groupActiveDoc.path}`}
                value={groupActiveDoc.content}
                theme={preferences.theme}
                fontSize={preferences.editorFontSize}
                projectId={activeProject?.id}
                service={service}
                syncVersion={workspaceSyncVersion}
                gutterMarkers={gutterMarkers}
                xrayHighlight={xrayHighlight}
                isFocusedPane={isFocused}
                focusNonce={isFocused ? paneFocusNonce : 0}
                revealTarget={
                  revealTarget &&
                  revealTarget.key === groupActiveDoc.key &&
                  isFocused
                    ? ({
                        line: revealTarget.line,
                        column: revealTarget.column,
                        nonce: revealTarget.nonce,
                      } satisfies RevealTarget)
                    : null
                }
                onFocus={() => onFocusGroup(node.id)}
                onTriggerInlineCommand={() => {
                  const sel =
                    editorSelection?.path === groupActiveDoc.path
                      ? editorSelection
                      : null;
                  const cur =
                    editorCursor?.path === groupActiveDoc.path
                      ? editorCursor
                      : null;
                  setInlineCommandTarget({
                    filePath: groupActiveDoc.path,
                    startLine: sel?.startLine ?? cur?.line ?? 1,
                    endLine: sel?.endLine ?? cur?.line ?? 1,
                  });
                }}
                onSelectionChange={(sel) => {
                  if (isFocused) {
                    onEditorSelectionChange(
                      sel ? { path: groupActiveDoc.path, ...sel } : null,
                    );
                  }
                }}
                onCursorChange={(cur) => {
                  if (isFocused) {
                    onEditorCursorChange({
                      path: groupActiveDoc.path,
                      ...cur,
                    });
                  }
                }}
                onDiagnosticsChange={(diags) => {
                  if (isFocused) {
                    onEditorDiagnosticsChange(diags);
                  }
                }}
                onChange={(content) =>
                  onUpdateDocument(groupActiveDoc.key, content)
                }
              />
            </Suspense>
            <div className="editor-breadcrumb">
              <span>{groupActiveDoc.path.split("/").join(" › ")}</span>
              <span>
                {groupActiveDoc.content !== groupActiveDoc.savedContent
                  ? "Modified"
                  : "Saved"}
              </span>
            </div>
            {xrayEnabled && activeProject && (
              <FileXRayOverlay
                service={service}
                projectId={activeProject.id}
                filePath={groupActiveDoc.path}
                content={groupActiveDoc.content}
                cursorLine={xrayCursorLine}
                triggerNonce={xrayTriggerNonce}
                onJumpToLine={(line) =>
                  onJumpToLocation(groupActiveDoc.path, line, 1, false)
                }
                onAskRookBlock={(block) => {
                  const snippet = groupActiveDoc.content
                    .split(/\r?\n/)
                    .slice(
                      Math.max(0, block.startLine - 1),
                      Math.max(1, block.endLine),
                    )
                    .join("\n");
                  const fileName =
                    groupActiveDoc.path.split(/[\\/]/).at(-1) ??
                    groupActiveDoc.path;
                  onAttachContextChipToRook(
                    {
                      id: `xray-${Date.now()}`,
                      kind: "selection",
                      label: `${fileName}:${block.startLine}-${block.endLine}`,
                      filePath: groupActiveDoc.path,
                      startLine: block.startLine,
                      endLine: block.endLine,
                      content: snippet.slice(0, 3000),
                    },
                    "ask",
                  );
                }}
                onConfigureRookModel={() => onConfigureRookModel?.()}
              />
            )}
          </>
        ) : (
          <div className="editor-group-empty">
            <p>No open file in this pane.</p>
            <span>
              Open a file from Explorer or ⌘P, or press Ctrl+B - to close.
            </span>
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="editor-shell" aria-label="Editor workspace">
      {activeProject && (
        <div
          className={`files-side-dock${explorerCollapsed ? " is-collapsed" : ""}${isResizingExplorer ? " is-resizing" : ""}`}
          aria-label="Files panel"
        >
          <div
            id="workspace-files-dock"
            className="files-dock-surface files-side-surface"
            inert={explorerCollapsed}
            aria-hidden={explorerCollapsed}
          >
            <aside className="project-explorer" aria-label="Project files">
              <div className="explorer-heading explorer-heading-tabs">
                <div
                  className="explorer-mode-tabs"
                  role="tablist"
                  aria-label="Workspace explorer mode"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftSidebarTab === "files"}
                    className={leftSidebarTab === "files" ? "is-active" : ""}
                    onClick={() => setLeftSidebarTab("files")}
                  >
                    Files
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftSidebarTab === "search"}
                    className={leftSidebarTab === "search" ? "is-active" : ""}
                    onClick={() => setLeftSidebarTab("search")}
                  >
                    Search
                  </button>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Hide file explorer"
                  title="Hide file explorer (Ctrl+E)"
                  onClick={() =>
                    void onPreferencesChange({
                      ...preferences,
                      explorerCollapsed: true,
                    })
                  }
                >
                  ×
                </button>
              </div>

              <div
                className={
                  leftSidebarTab === "files"
                    ? "explorer-pane-host"
                    : "is-hidden"
                }
                aria-hidden={leftSidebarTab !== "files"}
              >
                <FileTreeExplorer
                  service={service}
                  browserPreview={browserPreview}
                  activeProject={activeProject}
                  gitStatus={editorGitStatus}
                  syncVersion={workspaceSyncVersion}
                  selectedFilePath={selectedFilePath}
                  projectPending={projectPending}
                  rookTouchedPaths={rookTouchedPaths}
                  rookBuildRunning={Boolean(rookRunId && rookMode === "build")}
                  onOpenProjectFile={onOpenProjectFile}
                  onOpenProject={() => onOpenProject()}
                  onEntryRenamed={(from, to) => onEntryRenamed?.(from, to)}
                  onEntryDeleted={(rel) => onEntryDeleted?.(rel)}
                  onRefreshWorkspace={() =>
                    onRefreshWorkspace
                      ? onRefreshWorkspace()
                      : void onOpenProjectDirectory(projectDirectory)
                  }
                />
              </div>
              <div
                className={
                  leftSidebarTab === "search"
                    ? "explorer-pane-host"
                    : "is-hidden"
                }
                aria-hidden={leftSidebarTab !== "search"}
              >
                <WorkspaceSearchPanel
                  service={service}
                  browserPreview={browserPreview}
                  activeProject={activeProject}
                  focusNonce={searchFocusNonce}
                  onOpenLocation={(relPath, line, col) =>
                    onJumpToLocation(relPath, line, col, true)
                  }
                  onAttachToRook={(chip) =>
                    onAttachContextChipToRook(chip, "ask")
                  }
                />
              </div>
            </aside>
          </div>

          {!explorerCollapsed && (
            <div
              className="inspector-separator explorer-separator files-side-resizer"
              role="separator"
              aria-label="Resize file explorer"
              aria-orientation="vertical"
              aria-valuemin={170}
              aria-valuemax={420}
              aria-valuenow={draftExplorerWidth}
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  const delta = event.key === "ArrowRight" ? 16 : -16;
                  const width = clampPanelSize(
                    draftExplorerWidth + delta,
                    170,
                    420,
                  );
                  changeExplorerWidth(width);
                  void onPreferencesChange({
                    ...preferences,
                    explorerWidth: width,
                  });
                } else if (event.key === "Home" || event.key === "End") {
                  event.preventDefault();
                  const width = event.key === "Home" ? 170 : 420;
                  changeExplorerWidth(width);
                  void onPreferencesChange({
                    ...preferences,
                    explorerWidth: width,
                  });
                }
              }}
              onPointerDown={(event) => {
                explorerDrag.current = {
                  x: event.clientX,
                  width: draftExplorerWidth,
                };
                setIsResizingExplorer(true);
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (explorerDrag.current) {
                  changeExplorerWidth(
                    explorerDrag.current.width +
                      event.clientX -
                      explorerDrag.current.x,
                  );
                }
              }}
              onPointerUp={() => {
                if (!explorerDrag.current) return;
                explorerDrag.current = undefined;
                setIsResizingExplorer(false);
                void onPreferencesChange({
                  ...preferences,
                  explorerWidth: draftExplorerWidthRef.current,
                });
              }}
              onPointerCancel={() => {
                explorerDrag.current = undefined;
                setIsResizingExplorer(false);
              }}
            />
          )}

          <EdgeBracketTab
            side="left"
            icon="files"
            className="files-dock-toggle"
            ariaExpanded={!explorerCollapsed}
            ariaControls="workspace-files-dock"
            ariaHidden={!explorerCollapsed}
            tabIndex={explorerCollapsed ? 0 : -1}
            ariaLabel="Show file explorer"
            title="Show file explorer (Ctrl+E)"
            onClick={() =>
              void onPreferencesChange({
                ...preferences,
                explorerCollapsed: false,
              })
            }
          />
        </div>
      )}

      <div className="editor-placeholder">
        {projectDocuments.length === 0 && (
          <div className="editor-placeholder-top editor-placeholder-top-empty">
            <span className="eyebrow">
              {activeProject ? activeProject.name : "Workspace"}
            </span>
            <div className="editor-top-actions">
              <span className="status-pill">
                {activeProject
                  ? activeProject.isGitRepository
                    ? "Git repository"
                    : "Folder · no Git"
                  : "No project"}
              </span>
            </div>
          </div>
        )}

        {(shortcutLeader || splitLimitNotice) &&
          projectDocuments.length > 0 && (
            <div className="editor-chord-bar" role="status">
              {splitLimitNotice ? (
                <span className="editor-chord-pill is-warning">
                  {splitLimitNotice}
                  {onDismissSplitLimitNotice && (
                    <button
                      type="button"
                      className="editor-chord-dismiss"
                      aria-label="Dismiss notice"
                      onClick={onDismissSplitLimitNotice}
                    >
                      ×
                    </button>
                  )}
                </span>
              ) : (
                <span className="editor-chord-pill">
                  <strong>Ctrl+B</strong> → <kbd>n/p</kbd> Win · <kbd>s</kbd>{" "}
                  List · <kbd>x</kbd> Close · <kbd>c</kbd> New · <kbd>|</kbd>{" "}
                  Split V · <kbd>_</kbd> Split H · <kbd>-</kbd> Close Pane ·{" "}
                  <kbd>h/j/k/l</kbd> Move · <kbd>Esc</kbd>
                </span>
              )}
            </div>
          )}

        {recoveredDraftNotice && (
          <div className="editor-external-banner" role="status">
            <p>{recoveredDraftNotice}</p>
            <button
              type="button"
              className="button button-quiet"
              onClick={onDismissRecoveredDraftNotice}
            >
              Dismiss
            </button>
          </div>
        )}

        {inlineCommandTarget &&
          activeProject &&
          !browserPreview &&
          (() => {
            const targetDoc =
              projectDocuments.find(
                (d) => d.path === inlineCommandTarget.filePath,
              ) ?? focusedDocument;
            if (!targetDoc) return null;
            return (
              <InlineCommandBar
                service={service}
                projectId={activeProject.id}
                filePath={targetDoc.path}
                fileContent={targetDoc.content}
                startLine={inlineCommandTarget.startLine}
                endLine={inlineCommandTarget.endLine}
                diagnostics={
                  editorCursor?.path === targetDoc.path ? editorDiagnostics : []
                }
                onClose={() => setInlineCommandTarget(null)}
                onProposePatch={(patch) => {
                  if (onProposeInlinePatch) {
                    onProposeInlinePatch(patch);
                  }
                }}
                onExplainInRook={(chip, promptText) => {
                  onAttachContextChipToRook(chip, "ask");
                  onRookDraftSave(promptText);
                  setRightPanelTab("rook");
                }}
              />
            );
          })()}

        {inlinePatch ? (
          <InlinePatchOverlay
            patch={inlinePatch}
            theme={preferences.theme}
            fontSize={preferences.editorFontSize}
            saving={inlinePatchSaving}
            error={inlinePatchError}
            onAcceptAndSave={onAcceptInlinePatch}
            onReject={onRejectInlinePatch}
            onPromoteToChange={onPromoteInlinePatch}
          />
        ) : projectDocuments.length > 0 ? (
          <div
            className={`editor-panes${paneCount > 1 ? " is-split" : ""}`}
            aria-label={
              activeDocument ? `Editing ${activeDocument.path}` : "Editor panes"
            }
          >
            {renderLayoutNode(editorLayout)}
          </div>
        ) : (
          <div className="editor-placeholder-center">
            {selectedFilePath && selectedFile ? (
              <article
                className="file-preview"
                aria-label="Read-only file preview"
              >
                <div className="file-preview-heading">
                  <span className="eyebrow">Read-only preview</span>
                  <span className="status-pill">
                    {selectedFile.sizeBytes.toLocaleString()} bytes
                  </span>
                </div>
                <h1 id="screen-title">
                  {selectedFilePath.split(/[\\/]/).at(-1)}
                </h1>
                {selectedFile.kind !== "text" && (
                  <p role="status">
                    {selectedFile.kind === "binary"
                      ? "This file appears to be binary and is not displayed as text."
                      : "This file exceeds the 1 MiB preview limit. Narrow or inspect it with another tool."}
                  </p>
                )}
                <p className="file-preview-path">{selectedFilePath}</p>
              </article>
            ) : selectedFilePath ? (
              <p role="status">Reading selected file…</p>
            ) : (
              <>
                <div className="editor-empty-emblem" aria-hidden="true">
                  <svg
                    className="editor-empty-reticles"
                    viewBox="0 0 56 56"
                    fill="none"
                  >
                    <path d="M1 10 V1 H10 M46 1 H55 V10 M1 46 V55 H10 M46 55 H55 V46" />
                  </svg>
                  <img
                    className="editor-placeholder-logo"
                    src={laplaceLogo}
                    alt=""
                    width={36}
                    height={36}
                  />
                </div>
                <h1 id="screen-title">
                  {activeProject
                    ? "Project files are ready."
                    : "Your source belongs here."}
                </h1>
                <p>
                  {activeProject
                    ? "Select a file from the tree or press ⌘P to jump straight in."
                    : "Open a local folder to browse files. Opening never runs code or scripts."}
                </p>
                {activeProject && (
                  <dl
                    className="editor-shortcut-ledger"
                    aria-label="Workspace shortcuts"
                  >
                    <div>
                      <dt>Quick open</dt>
                      <dd>
                        <kbd>⌘P</kbd>
                      </dd>
                    </div>
                    <div>
                      <dt>Ask Rook</dt>
                      <dd>
                        <kbd>⌘L</kbd>
                      </dd>
                    </div>
                    <div>
                      <dt>Search files</dt>
                      <dd>
                        <kbd>⌘⇧F</kbd>
                      </dd>
                    </div>
                    <div>
                      <dt>Toggle drawer</dt>
                      <dd>
                        <kbd>⌘J</kbd>
                      </dd>
                    </div>
                  </dl>
                )}
                <button
                  className="button button-quiet"
                  type="button"
                  disabled={projectPending || browserPreview}
                  onClick={() => onOpenProject()}
                >
                  {browserPreview
                    ? "Project access requires the desktop app"
                    : projectPending
                      ? "Opening…"
                      : activeProject
                        ? "Open another folder"
                        : "Open project folder"}
                </button>
              </>
            )}
          </div>
        )}

        {!activeDocument && (
          <div className="editor-placeholder-footer">
            <span>
              {selectedFilePath ||
                projectDirectory ||
                activeProject?.path ||
                "No folder selected"}
            </span>
            <span>
              {selectedFilePath
                ? "Not editable"
                : lastSyncedAt
                  ? `Synced · ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                  : "Ready to edit"}
            </span>
          </div>
        )}

        {activeProject && (
          <>
            {!bottomDrawerCollapsed && (
              <div
                className="drawer-separator"
                role="separator"
                aria-label="Resize bottom tools drawer"
                aria-orientation="horizontal"
                aria-valuemin={140}
                aria-valuemax={480}
                aria-valuenow={draftDrawerHeight}
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    const delta = event.key === "ArrowUp" ? 16 : -16;
                    const height = clampPanelSize(
                      draftDrawerHeight + delta,
                      140,
                      480,
                    );
                    changeDrawerHeight(height);
                    void onPreferencesChange({
                      ...preferences,
                      bottomDrawerHeight: height,
                    });
                  } else if (event.key === "Home" || event.key === "End") {
                    event.preventDefault();
                    const height = event.key === "Home" ? 140 : 480;
                    changeDrawerHeight(height);
                    void onPreferencesChange({
                      ...preferences,
                      bottomDrawerHeight: height,
                    });
                  }
                }}
                onPointerDown={(event) => {
                  setIsResizingDrawer(true);
                  drawerDrag.current = {
                    y: event.clientY,
                    height: draftDrawerHeight,
                  };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  if (drawerDrag.current) {
                    changeDrawerHeight(
                      drawerDrag.current.height +
                        drawerDrag.current.y -
                        event.clientY,
                    );
                  }
                }}
                onPointerUp={() => {
                  setIsResizingDrawer(false);
                  if (!drawerDrag.current) return;
                  drawerDrag.current = undefined;
                  void onPreferencesChange({
                    ...preferences,
                    bottomDrawerHeight: draftDrawerHeightRef.current,
                  });
                }}
                onPointerCancel={() => {
                  setIsResizingDrawer(false);
                  drawerDrag.current = undefined;
                }}
              />
            )}
            <WorkspaceTools
              service={service}
              activeProject={activeProject}
              documents={documents}
              tab={bottomDrawerTab}
              collapsed={bottomDrawerCollapsed}
              resizing={isResizingDrawer}
              theme={preferences.theme}
              onTabChange={setBottomDrawerTab}
              onToggleCollapse={() =>
                void onPreferencesChange({
                  ...preferences,
                  bottomDrawerCollapsed: !bottomDrawerCollapsed,
                })
              }
              workspaceTrusted={workspaceTrusted}
              onTrustWorkspace={onTrustWorkspace}
              onUntrustWorkspace={onUntrustWorkspace}
              gitStatus={editorGitStatus}
              onGitStatusChange={onEditorGitStatusChange}
              executions={executions.filter(
                (item) => item.projectId === activeProject.id,
              )}
              projectRecipes={projectRecipes}
              verifyChangeId={verifyChangeId}
              savingFiles={savingFiles}
              syncVersion={workspaceSyncVersion}
              onSaveDocuments={onSaveDocuments}
              onRunCheck={onRunCheck}
              onRunProjectRecipe={onRunProjectRecipe}
              onPruneExecutions={onPruneExecutions}
              onOpenFile={(path) => onOpenProjectFile(path)}
              onJumpToLocation={(relativePath, line, column) =>
                onJumpToLocation(relativePath, line, column)
              }
              onInvestigateInRook={onAttachContextChipToRook}
              onContinueAsChange={onPromoteEditsToChange}
              browserPreview={browserPreview}
            />
          </>
        )}
      </div>

      <div
        className={`rook-dock-floating${preferences.inspectorCollapsed ? " is-collapsed" : ""}${isResizingInspector ? " is-resizing" : ""}`}
      >
        <EdgeBracketTab
          side="right"
          icon="rook"
          className="rook-dock-toggle"
          ariaExpanded={!preferences.inspectorCollapsed}
          ariaControls="workspace-rook-dock"
          ariaLabel={
            preferences.inspectorCollapsed ? "Show Rook dock" : "Hide Rook dock"
          }
          title={
            preferences.inspectorCollapsed
              ? "Show Rook dock (Ctrl+R)"
              : "Hide Rook dock (Ctrl+R)"
          }
          onClick={() =>
            void onPreferencesChange({
              ...preferences,
              inspectorCollapsed: !preferences.inspectorCollapsed,
            })
          }
        />

        {!preferences.inspectorCollapsed && (
          <div
            className="inspector-separator rook-dock-resizer"
            role="separator"
            aria-label="Resize right panel"
            aria-orientation="vertical"
            aria-valuemin={220}
            aria-valuemax={560}
            aria-valuenow={draftWidth}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                const delta = event.key === "ArrowLeft" ? 16 : -16;
                const width = Math.max(220, Math.min(560, draftWidth + delta));
                changeWidth(width);
                void onPreferencesChange({
                  ...preferences,
                  inspectorWidth: width,
                });
              } else if (event.key === "Home" || event.key === "End") {
                event.preventDefault();
                const width = event.key === "Home" ? 220 : 560;
                changeWidth(width);
                void onPreferencesChange({
                  ...preferences,
                  inspectorWidth: width,
                });
              }
            }}
            onPointerDown={(event) => {
              drag.current = { x: event.clientX, width: draftWidth };
              setIsResizingInspector(true);
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (drag.current) {
                changeWidth(
                  drag.current.width + drag.current.x - event.clientX,
                );
              }
            }}
            onPointerUp={() => {
              if (!drag.current) return;
              drag.current = undefined;
              setIsResizingInspector(false);
              void onPreferencesChange({
                ...preferences,
                inspectorWidth: draftWidthRef.current,
              });
            }}
            onPointerCancel={() => {
              drag.current = undefined;
              setIsResizingInspector(false);
            }}
          />
        )}

        <div
          id="workspace-rook-dock"
          className="rook-dock-surface"
          inert={preferences.inspectorCollapsed}
          aria-hidden={preferences.inspectorCollapsed}
        >
          <WorkspaceRightPanel
            service={service}
            browserPreview={browserPreview}
            activeTab={rightPanelTab}
            onTabChange={(tab: RightPanelTab) => setRightPanelTab(tab)}
            onHide={() =>
              void onPreferencesChange({
                ...preferences,
                inspectorCollapsed: true,
              })
            }
            activeProject={activeProject}
            activeDocument={focusedDocument}
            selection={editorSelection}
            cursor={editorCursor}
            diagnostics={editorDiagnostics}
            gitStatus={editorGitStatus}
            executions={executions.filter(
              (item) => item.projectId === activeProject?.id,
            )}
            syncVersion={workspaceSyncVersion}
            returnAnchor={returnSourceAnchor}
            rookFocusNonce={rookFocusNonce}
            onReturnToAnchor={() => {
              if (returnSourceAnchor) {
                onJumpToLocation(
                  returnSourceAnchor.filePath,
                  returnSourceAnchor.line,
                  returnSourceAnchor.column,
                  false,
                );
              }
            }}
            onAttachToRook={(chip, mode) =>
              onAttachContextChipToRook(chip, mode)
            }
            onOpenInlinePatch={onOpenInlinePatch}
            onOpenFileInReview={(relativePath) =>
              onOpenWorkspaceReview([relativePath], "head")
            }
            onOpenReview={onOpenWorkspaceReview}
            onOpenVerify={() => {
              setBottomDrawerTab("verify");
              if (bottomDrawerCollapsed) {
                void onPreferencesChange({
                  ...preferences,
                  bottomDrawerCollapsed: false,
                });
              }
            }}
            onJumpToLocation={onJumpToLocation}
            onExpandToContextLens={onExpandToContextLens}
            onRookModeChange={onRookModeChange}
            onRookTrustBuild={onRookTrustBuild}
            onRookDismissTrustPrompt={onRookDismissTrustPrompt}
            onRookNewSession={onRookNewSession}
            onRookOpenSession={onRookOpenSession}
            onRookStart={onRookStart}
            onRookDraftSave={onRookDraftSave}
            onPreviewRookPatch={onPreviewRookPatch}
            onUndoTurn={onUndoRookTurn}
            onToggleRookExpand={() => setRookExpanded(true)}
            onRookBuildTargetChange={onRookBuildTargetChange}
            onApplyWorktree={onApplyWorktree}
            onDiscardWorktree={onDiscardWorktree}
          />
        </div>
      </div>
    </section>
  );
}
