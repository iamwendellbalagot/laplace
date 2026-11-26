import { create } from "zustand";
import type {
  ChangeRecord,
  ChangeStatus,
  ExecutionRecord,
  GitStatus,
  ProjectEntry,
  ProjectFileRead,
  ProjectRecipeSummary,
  ProjectSummary,
  ReviewDiffBaseline,
  WorkspacePulse,
} from "../services/contracts";
import {
  closeEditorGroup,
  createDefaultSplitLayout,
  findEditorGroup,
  type EditorLayoutNode,
} from "../features/editor/split-layout";
import type { SyncableDocument } from "../features/editor/workspace-sync";
import type { PageId } from "./app-store";
import {
  collectOpenTabPaths,
  dehydrateProjectDocuments,
  getWindowAfterClose,
  type WorkspaceWindow,
} from "./workspace-windows";

export type EditorDocument = SyncableDocument;
export type { WorkspaceWindow };

function emptyTransientProjectState() {
  return {
    workspaceTrusted: false,
    workspacePulse: null,
    projectEntries: [] as ProjectEntry[],
    projectEntriesTruncated: false,
    selectedFilePath: undefined as string | undefined,
    selectedFile: undefined as ProjectFileRead | undefined,
    changes: [] as ChangeRecord[],
    executions: [] as ExecutionRecord[],
    projectRecipes: [] as ProjectRecipeSummary[],
    verifyChangeId: "",
    reviewInitialSelectedPaths: undefined as string[] | undefined,
    reviewBaseline: "head" as ReviewDiffBaseline,
    editorGitStatus: undefined as GitStatus | undefined,
  };
}

function snapshotWindowInList(
  state: WorkspaceStoreState,
  currentPage: PageId,
): WorkspaceWindow[] {
  const activeId = state.activeWindowId;
  if (
    !activeId ||
    !state.activeProject ||
    state.activeProject.id !== activeId
  ) {
    return state.windows;
  }
  const openTabPaths = collectOpenTabPaths(
    state.documents,
    activeId,
    state.editorLayout,
  );
  return state.windows.map((win) =>
    win.id === activeId
      ? {
          ...win,
          project: state.activeProject ?? win.project,
          page: currentPage === "home" ? win.page : currentPage,
          projectDirectory: state.projectDirectory,
          editorLayout: state.editorLayout,
          focusedGroupId: state.focusedGroupId,
          activeDocumentKey: state.activeDocumentKey,
          openTabPaths,
          branch: state.workspacePulse?.branch ?? win.branch,
        }
      : win,
  );
}

interface WorkspaceStoreState {
  windows: WorkspaceWindow[];
  activeWindowId: string | null;
  activeProject?: ProjectSummary;
  recentProjects: ProjectSummary[];
  workspaceTrusted: boolean;
  workspacePulse: WorkspacePulse | null;
  projectEntries: ProjectEntry[];
  projectEntriesTruncated: boolean;
  projectDirectory: string;
  selectedFilePath?: string;
  selectedFile?: ProjectFileRead;
  documents: EditorDocument[];
  activeDocumentKey?: string;
  editorLayout: EditorLayoutNode;
  focusedGroupId: string;
  savingFiles: boolean;
  projectPending: boolean;
  projectError?: string;
  workspaceSyncVersion: number;
  lastSyncedAt?: number;
  changes: ChangeRecord[];
  changeFilter: ChangeStatus | "all";
  executions: ExecutionRecord[];
  projectRecipes: ProjectRecipeSummary[];
  verifyChangeId: string;
  reviewInitialSelectedPaths?: string[];
  reviewBaseline: ReviewDiffBaseline;
  editorGitStatus?: GitStatus;

  setActiveProject: (project?: ProjectSummary) => void;
  setRecentProjects: (
    update: ProjectSummary[] | ((prev: ProjectSummary[]) => ProjectSummary[]),
  ) => void;
  setWorkspaceTrusted: (trusted: boolean) => void;
  setWorkspacePulse: (pulse: WorkspacePulse | null) => void;
  setProjectEntries: (entries: ProjectEntry[], truncated: boolean) => void;
  setProjectDirectory: (dir: string) => void;
  setSelectedFile: (path?: string, file?: ProjectFileRead) => void;
  setDocuments: (
    update: EditorDocument[] | ((prev: EditorDocument[]) => EditorDocument[]),
  ) => void;
  setActiveDocumentKey: (key?: string) => void;
  setEditorLayout: (
    update: EditorLayoutNode | ((prev: EditorLayoutNode) => EditorLayoutNode),
  ) => void;
  closeEditorGroup: (groupId: string) => void;
  setFocusedGroupId: (groupId: string) => void;
  setSavingFiles: (saving: boolean) => void;
  setProjectPending: (pending: boolean) => void;
  setProjectError: (error?: string) => void;
  bumpSyncVersion: () => void;
  setLastSyncedAt: (ts?: number) => void;
  setChanges: (changes: ChangeRecord[]) => void;
  setChangeFilter: (filter: ChangeStatus | "all") => void;
  setExecutions: (
    update:
      | ExecutionRecord[]
      | ((prev: ExecutionRecord[]) => ExecutionRecord[]),
  ) => void;
  setProjectRecipes: (recipes: ProjectRecipeSummary[]) => void;
  setVerifyChangeId: (id: string) => void;
  setReviewTarget: (
    selectedPaths?: string[],
    baseline?: ReviewDiffBaseline,
  ) => void;
  setEditorGitStatus: (status?: GitStatus) => void;
  openProjectWindow: (
    project: ProjectSummary,
    currentPage: PageId,
  ) => { previousWindowId: string | null; window: WorkspaceWindow };
  switchWindow: (
    targetWindowId: string,
    currentPage: PageId,
  ) => {
    previousWindowId: string | null;
    targetWindow: WorkspaceWindow | null;
  };
  removeWindow: (
    windowId: string,
    currentPage: PageId,
  ) => {
    nextWindow: WorkspaceWindow | null;
    removed: boolean;
    wasActive: boolean;
  };
}

const initialLayout = createDefaultSplitLayout();

export const useWorkspaceStore = create<WorkspaceStoreState>((set) => ({
  windows: [],
  activeWindowId: null,
  recentProjects: [],
  workspaceTrusted: false,
  workspacePulse: null,
  projectEntries: [],
  projectEntriesTruncated: false,
  projectDirectory: "",
  documents: [],
  editorLayout: initialLayout,
  focusedGroupId: initialLayout.id,
  savingFiles: false,
  projectPending: false,
  workspaceSyncVersion: 0,
  changes: [],
  changeFilter: "all",
  executions: [],
  projectRecipes: [],
  verifyChangeId: "",
  reviewBaseline: "head",

  setActiveProject: (activeProject) => set({ activeProject }),
  setRecentProjects: (update) =>
    set((state) => ({
      recentProjects:
        typeof update === "function" ? update(state.recentProjects) : update,
    })),
  setWorkspaceTrusted: (workspaceTrusted) => set({ workspaceTrusted }),
  setWorkspacePulse: (workspacePulse) => set({ workspacePulse }),
  setProjectEntries: (projectEntries, projectEntriesTruncated) =>
    set({ projectEntries, projectEntriesTruncated }),
  setProjectDirectory: (projectDirectory) => set({ projectDirectory }),
  setSelectedFile: (selectedFilePath, selectedFile) =>
    set({ selectedFilePath, selectedFile }),
  setDocuments: (update) =>
    set((state) => ({
      documents:
        typeof update === "function" ? update(state.documents) : update,
    })),
  setActiveDocumentKey: (activeDocumentKey) => set({ activeDocumentKey }),
  setEditorLayout: (update) =>
    set((state) => {
      const nextLayout =
        typeof update === "function" ? update(state.editorLayout) : update;
      const focused = findEditorGroup(nextLayout, state.focusedGroupId);
      return {
        editorLayout: nextLayout,
        activeDocumentKey:
          focused !== undefined
            ? focused.activeTabKey
            : state.activeDocumentKey,
      };
    }),
  closeEditorGroup: (groupId) =>
    set((state) => {
      const { layout, nextFocusGroupId, closed } = closeEditorGroup(
        state.editorLayout,
        groupId,
      );
      if (!closed) return state;
      return {
        editorLayout: layout,
        focusedGroupId: nextFocusGroupId,
        activeDocumentKey: findEditorGroup(layout, nextFocusGroupId)
          ?.activeTabKey,
      };
    }),
  setFocusedGroupId: (focusedGroupId) =>
    set((state) => {
      const focused = findEditorGroup(state.editorLayout, focusedGroupId);
      return {
        focusedGroupId,
        activeDocumentKey: focused?.activeTabKey,
      };
    }),
  setSavingFiles: (savingFiles) => set({ savingFiles }),
  setProjectPending: (projectPending) => set({ projectPending }),
  setProjectError: (projectError) => set({ projectError }),
  bumpSyncVersion: () =>
    set((state) => ({ workspaceSyncVersion: state.workspaceSyncVersion + 1 })),
  setLastSyncedAt: (lastSyncedAt) => set({ lastSyncedAt }),
  setChanges: (changes) => set({ changes }),
  setChangeFilter: (changeFilter) => set({ changeFilter }),
  setExecutions: (update) =>
    set((state) => ({
      executions:
        typeof update === "function" ? update(state.executions) : update,
    })),
  setProjectRecipes: (projectRecipes) => set({ projectRecipes }),
  setVerifyChangeId: (verifyChangeId) => set({ verifyChangeId }),
  setReviewTarget: (reviewInitialSelectedPaths, reviewBaseline = "head") =>
    set({ reviewInitialSelectedPaths, reviewBaseline }),
  setEditorGitStatus: (editorGitStatus) => set({ editorGitStatus }),
  openProjectWindow: (project, currentPage) => {
    let result: { previousWindowId: string | null; window: WorkspaceWindow } = {
      previousWindowId: null,
      window: {
        id: project.id,
        project,
        page: "editor",
        projectDirectory: "",
        editorLayout: createDefaultSplitLayout(),
        focusedGroupId: "group-1",
        openTabPaths: [],
        openedAt: Date.now(),
      },
    };
    set((state) => {
      const snapshotted = snapshotWindowInList(state, currentPage);
      const previousWindowId =
        state.activeWindowId && state.activeWindowId !== project.id
          ? state.activeWindowId
          : null;
      const nextDocuments = previousWindowId
        ? dehydrateProjectDocuments(state.documents, previousWindowId)
        : state.documents;
      const existing = snapshotted.find((win) => win.id === project.id);
      if (existing) {
        const updatedWin: WorkspaceWindow = { ...existing, project };
        result = { previousWindowId, window: updatedWin };
        return {
          ...emptyTransientProjectState(),
          windows: snapshotted.map((win) =>
            win.id === project.id ? updatedWin : win,
          ),
          activeWindowId: updatedWin.id,
          activeProject: project,
          projectDirectory: updatedWin.projectDirectory,
          editorLayout: updatedWin.editorLayout,
          focusedGroupId: updatedWin.focusedGroupId,
          activeDocumentKey: updatedWin.activeDocumentKey,
          documents: nextDocuments,
        };
      }
      const freshLayout = createDefaultSplitLayout();
      const created: WorkspaceWindow = {
        id: project.id,
        project,
        page: "editor",
        projectDirectory: "",
        editorLayout: freshLayout,
        focusedGroupId: freshLayout.id,
        openTabPaths: [],
        openedAt: Date.now(),
      };
      result = { previousWindowId, window: created };
      return {
        ...emptyTransientProjectState(),
        windows: [...snapshotted, created],
        activeWindowId: created.id,
        activeProject: project,
        projectDirectory: "",
        editorLayout: freshLayout,
        focusedGroupId: freshLayout.id,
        activeDocumentKey: undefined,
        documents: nextDocuments,
      };
    });
    return result;
  },
  switchWindow: (targetWindowId, currentPage) => {
    let result: {
      previousWindowId: string | null;
      targetWindow: WorkspaceWindow | null;
    } = { previousWindowId: null, targetWindow: null };
    set((state) => {
      if (state.activeWindowId === targetWindowId) {
        const current =
          state.windows.find((win) => win.id === targetWindowId) ?? null;
        result = { previousWindowId: null, targetWindow: current };
        return state;
      }
      const snapshotted = snapshotWindowInList(state, currentPage);
      const target = snapshotted.find((win) => win.id === targetWindowId);
      if (!target) return state;
      const previousWindowId = state.activeWindowId;
      const nextDocuments = previousWindowId
        ? dehydrateProjectDocuments(state.documents, previousWindowId)
        : state.documents;
      result = { previousWindowId, targetWindow: target };
      return {
        ...emptyTransientProjectState(),
        windows: snapshotted,
        activeWindowId: target.id,
        activeProject: target.project,
        projectDirectory: target.projectDirectory,
        editorLayout: target.editorLayout,
        focusedGroupId: target.focusedGroupId,
        activeDocumentKey: target.activeDocumentKey,
        documents: nextDocuments,
      };
    });
    return result;
  },
  removeWindow: (windowId, currentPage) => {
    let result: {
      nextWindow: WorkspaceWindow | null;
      removed: boolean;
      wasActive: boolean;
    } = { nextWindow: null, removed: false, wasActive: false };
    set((state) => {
      if (!state.windows.some((win) => win.id === windowId)) return state;
      const snapshotted = snapshotWindowInList(state, currentPage);
      const wasActive = state.activeWindowId === windowId;
      const nextId = getWindowAfterClose(
        snapshotted,
        windowId,
        state.activeWindowId,
      );
      const remainingWindows = snapshotted.filter((win) => win.id !== windowId);
      const remainingDocuments = state.documents.filter(
        (doc) => doc.projectId !== windowId,
      );
      if (!wasActive) {
        result = { nextWindow: null, removed: true, wasActive: false };
        return {
          windows: remainingWindows,
          documents: remainingDocuments,
        };
      }
      const nextWindow = nextId
        ? (remainingWindows.find((win) => win.id === nextId) ?? null)
        : null;
      result = { nextWindow, removed: true, wasActive: true };
      if (nextWindow) {
        return {
          ...emptyTransientProjectState(),
          windows: remainingWindows,
          activeWindowId: nextWindow.id,
          activeProject: nextWindow.project,
          projectDirectory: nextWindow.projectDirectory,
          editorLayout: nextWindow.editorLayout,
          focusedGroupId: nextWindow.focusedGroupId,
          activeDocumentKey: nextWindow.activeDocumentKey,
          documents: remainingDocuments,
        };
      }
      const freshLayout = createDefaultSplitLayout();
      return {
        ...emptyTransientProjectState(),
        windows: [],
        activeWindowId: null,
        activeProject: undefined,
        projectDirectory: "",
        editorLayout: freshLayout,
        focusedGroupId: freshLayout.id,
        activeDocumentKey: undefined,
        documents: remainingDocuments,
      };
    });
    return result;
  },
}));
