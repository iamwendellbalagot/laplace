import { navigationItems } from "../../app/navigation";
import type { ShortcutId } from "../../app/shortcuts";
import type { AppService } from "../../services/app-service";
import type {
  ProjectSummary,
  ProjectSymbolEntry,
  ReviewDiffBaseline,
  RookContextChip,
  RookMode,
  UiPreferences,
} from "../../services/contracts";
import { useAppStore, type PageId } from "../../state/app-store";
import { useRookStore } from "../../state/rook-store";
import {
  useWorkspaceStore,
  type EditorDocument,
} from "../../state/workspace-store";
import type { FinderMode } from "../editor/FileFinderModal";
import { cycleFocusedGroup, type SplitDirection } from "../editor/split-layout";
import type { PaletteCommand } from "./CommandPalette";

interface BuildPaletteCommandsParams {
  service: AppService;
  preferences: UiPreferences;
  activeProject?: ProjectSummary | null;
  activeDocumentKey?: string;
  documents: EditorDocument[];
  browserPreview: boolean;
  rookMode: RookMode;
  paletteFiles: string[];
  paletteSymbols: ProjectSymbolEntry[];
  shortcutText: (id: ShortcutId) => string;
  leaderText: (id: ShortcutId) => string;
  navigateTo: (nextPage: PageId) => void;
  navigateTracked: (nextPage: PageId) => void;
  setPage: (page: PageId) => void;
  setBottomDrawerTab: (tab: "terminal" | "run" | "git" | "verify") => void;
  setRookExpanded: (expanded: boolean) => void;
  savePreferences: (next: UiPreferences) => Promise<void>;
  openFinder: (mode: FinderMode) => boolean;
  splitEditorPane: (direction: SplitDirection) => void;
  closeEditorSplitPane: () => void;
  setFocusedGroupId: (id: string) => void;
  setPaneFocusNonce: (updater: (n: number) => number) => void;
  openProject: (path?: string) => Promise<void>;
  setWindowSwitcherOpen: (open: boolean) => void;
  cycleWindow: (delta: 1 | -1) => void;
  requestCloseWindow: () => void;
  setXrayTriggerNonce: (updater: (n: number) => number) => void;
  focusDockedRook: () => void;
  startNewRookChat: () => Promise<void>;
  switchRookMode: (
    nextMode: RookMode,
    trustVerified?: boolean,
  ) => Promise<void>;
  switchRookBuildTarget: (target: "direct" | "worktree") => Promise<void>;
  openWorkspaceReview: (
    selectedPaths?: string[],
    baseline?: ReviewDiffBaseline,
  ) => void;
  attachContextChipToRook: (chip: RookContextChip, mode?: RookMode) => void;
  openProjectFile: (
    relativePath: string,
    options?: { line?: number; column?: number; split?: boolean },
  ) => Promise<void>;
}

export function buildPaletteCommands({
  service,
  preferences,
  activeProject,
  activeDocumentKey,
  documents,
  browserPreview,
  rookMode,
  paletteFiles,
  paletteSymbols,
  shortcutText,
  leaderText,
  navigateTo,
  navigateTracked,
  setPage,
  setBottomDrawerTab,
  setRookExpanded,
  savePreferences,
  openFinder,
  splitEditorPane,
  closeEditorSplitPane,
  setFocusedGroupId,
  setPaneFocusNonce,
  openProject,
  setWindowSwitcherOpen,
  cycleWindow,
  requestCloseWindow,
  setXrayTriggerNonce,
  focusDockedRook,
  startNewRookChat,
  switchRookMode,
  switchRookBuildTarget,
  openWorkspaceReview,
  attachContextChipToRook,
  openProjectFile,
}: BuildPaletteCommandsParams): PaletteCommand[] {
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
      label: "Filter File Tree",
      description: `Filter the file tree by name (${shortcutText("search.focus")})`,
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
      description: `Jump to a workspace file (${shortcutText("quickOpen")})`,
      category: "action",
      run: () => void openFinder("files"),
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
      description: `Toggle the Workspace left sidebar (${shortcutText("explorer.toggle")})`,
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
      description: `Toggle Terminal, Run, Git, and Verify (${shortcutText("drawer.toggle")})`,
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
      description: `Toggle the Workspace Rook & context dock (${shortcutText("rook.toggleDock")})`,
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
      description: `Split active editor pane side-by-side (${leaderText("leader.splitVertical")})`,
      category: "action",
      run: () => {
        setPage("editor");
        splitEditorPane("vertical");
      },
    },
    {
      id: "split-editor-horizontal",
      label: "Split editor horizontally",
      description: `Split active editor pane top/bottom (${leaderText("leader.splitHorizontal")})`,
      category: "action",
      run: () => {
        setPage("editor");
        splitEditorPane("horizontal");
      },
    },
    {
      id: "close-active-split",
      label: "Close active split pane",
      description: `Remove focused split screen (${leaderText("leader.removeSplit")})`,
      category: "action",
      run: () => {
        setPage("editor");
        closeEditorSplitPane();
      },
    },
    {
      id: "focus-next-split-group",
      label: "Focus next split pane",
      description: `Navigate splits with ${shortcutText("leader.prefix")} ${shortcutText("leader.focusLeft")}/${shortcutText("leader.focusUp")}/${shortcutText("leader.focusDown")}/${shortcutText("leader.focusRight")}`,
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
      description: `Load another project into a screen (${leaderText("leader.createWindow")})`,
      category: "action",
      run: () => void openProject(),
    },
    {
      id: "window-list",
      label: "List workspace windows",
      description: `Switch or close open project windows (${leaderText("leader.listWindows")})`,
      category: "action",
      run: () => setWindowSwitcherOpen(true),
    },
    {
      id: "window-next",
      label: "Next workspace window",
      description: `Switch to next project screen (${leaderText("leader.nextWindow")})`,
      category: "action",
      run: () => cycleWindow(1),
    },
    {
      id: "window-prev",
      label: "Previous workspace window",
      description: `Switch to previous project screen (${leaderText("leader.prevWindow")})`,
      category: "action",
      run: () => cycleWindow(-1),
    },
    {
      id: "window-close",
      label: "Close current workspace window",
      description: `Close active project screen (${leaderText("leader.closeWindow")})`,
      category: "action",
      run: () => requestCloseWindow(),
    },
    {
      id: "toggle-theme",
      label: `Use ${preferences.theme === "dark" ? "light" : "dark"} theme`,
      description: "Change the application color treatment",
      category: "action",
      run: () => {
        const theme = preferences.theme === "dark" ? "light" : "dark";
        void savePreferences({
          ...preferences,
          theme,
          themeId: `laplace-${theme}`,
        });
      },
    },
    ...(activeProject && activeDocumentKey && !browserPreview
      ? [
          {
            id: "rook-xray-active-file",
            label: "Rook: X-Ray Active File",
            description: `Summarize code blocks in background with Rook (${shortcutText("xray.trigger")})`,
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
      description: `Open and focus Rook beside the Editor (${shortcutText("rook.focus")})`,
      category: "rook",
      run: () => focusDockedRook(),
    },
    {
      id: "rook-toggle-expanded",
      label: useAppStore.getState().rookExpanded
        ? "Dock Rook Co-pilot"
        : "Expand Rook Focus View",
      description: `Toggle full-width Rook panel (${shortcutText("rook.expand")})`,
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
}
