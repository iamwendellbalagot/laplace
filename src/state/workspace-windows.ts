import {
  listEditorGroups,
  type EditorLayoutNode,
} from "../features/editor/split-layout";
import type { SyncableDocument } from "../features/editor/workspace-sync";
import type { ProjectSummary } from "../services/contracts";
import type { PageId } from "./app-store";

export interface WorkspaceWindow {
  id: string;
  project: ProjectSummary;
  page: PageId;
  projectDirectory: string;
  editorLayout: EditorLayoutNode;
  focusedGroupId: string;
  activeDocumentKey?: string;
  openTabPaths: string[];
  branch?: string | null;
  openedAt: number;
}

export function getAdjacentWindowId(
  windows: readonly WorkspaceWindow[],
  activeWindowId: string | null,
  delta: 1 | -1,
): string | null {
  if (windows.length <= 1) return null;
  const currentIndex = activeWindowId
    ? windows.findIndex((win) => win.id === activeWindowId)
    : -1;
  if (currentIndex < 0) {
    return delta === 1 ? windows[0].id : windows[windows.length - 1].id;
  }
  const nextIndex = (currentIndex + delta + windows.length) % windows.length;
  return windows[nextIndex].id;
}

export function getWindowAfterClose(
  windows: readonly WorkspaceWindow[],
  closingId: string,
  activeWindowId: string | null,
): string | null {
  const closingIndex = windows.findIndex((win) => win.id === closingId);
  if (closingIndex < 0) return activeWindowId;
  const remaining = windows.filter((win) => win.id !== closingId);
  if (remaining.length === 0) return null;
  if (activeWindowId && activeWindowId !== closingId) {
    return activeWindowId;
  }
  const fallbackIndex = Math.max(
    0,
    Math.min(closingIndex - 1, remaining.length - 1),
  );
  return remaining[fallbackIndex].id;
}

export function getWindowDirtyDocuments<T extends SyncableDocument>(
  documents: readonly T[],
  windowId: string,
): T[] {
  return documents.filter(
    (doc) => doc.projectId === windowId && doc.content !== doc.savedContent,
  );
}

/**
 * Drops unmodified documents belonging to a backgrounded project to free heap
 * memory while preserving unsaved buffers and all other projects' documents.
 */
export function dehydrateProjectDocuments<T extends SyncableDocument>(
  documents: readonly T[],
  projectId: string,
): T[] {
  return documents.filter(
    (doc) => doc.projectId !== projectId || doc.content !== doc.savedContent,
  );
}

export function collectOpenTabPaths(
  documents: readonly SyncableDocument[],
  projectId: string,
  layout: EditorLayoutNode,
): string[] {
  const seen = new Set<string>();
  const prefix = `${projectId}\0`;

  for (const group of listEditorGroups(layout)) {
    for (const key of group.tabKeys) {
      if (key.startsWith(prefix)) {
        const rel = key.slice(prefix.length);
        if (rel) seen.add(rel);
      }
    }
  }
  for (const doc of documents) {
    if (doc.projectId === projectId && doc.path) {
      seen.add(doc.path);
    }
  }
  return Array.from(seen).slice(0, 32);
}
