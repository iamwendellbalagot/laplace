import { create } from "zustand";
import type {
  FileXRayError,
  FileXRayResult,
} from "../features/editor/file-xray";

export type FileXRayStatus = "idle" | "running" | "ready" | "error";

export interface FileXRayEntry {
  status: FileXRayStatus;
  overlayOpen: boolean;
  result: FileXRayResult | null;
  error: FileXRayError | null;
  activeSessionId?: string;
  runNonce: number;
  hoveredBlockId: string | null;
  selectedBlockId: string | null;
}

const DEFAULT_ENTRY: FileXRayEntry = {
  status: "idle",
  overlayOpen: false,
  result: null,
  error: null,
  runNonce: 0,
  hoveredBlockId: null,
  selectedBlockId: null,
};

export interface XRaySheetPosition {
  x: number;
  y: number;
}

interface XRayStoreState {
  entries: Record<string, FileXRayEntry>;
  sheetPosition: XRaySheetPosition | null;
  startRun: (docKey: string, sessionId: string) => number;
  completeRun: (
    docKey: string,
    runNonce: number,
    result: FileXRayResult,
  ) => void;
  failRun: (docKey: string, runNonce: number, error: FileXRayError) => void;
  cancelRun: (docKey: string) => void;
  setOverlayOpen: (docKey: string, open: boolean) => void;
  toggleOverlay: (docKey: string) => void;
  setHoveredBlock: (docKey: string, blockId: string | null) => void;
  setSelectedBlock: (docKey: string, blockId: string | null) => void;
  setSheetPosition: (position: XRaySheetPosition | null) => void;
  clearError: (docKey: string) => void;
  clearProject: (projectId: string) => void;
}

export const useXRayStore = create<XRayStoreState>((set) => ({
  entries: {},
  sheetPosition: null,

  startRun: (docKey, sessionId) => {
    let nextNonce = 1;
    set((state) => {
      const prev = state.entries[docKey] ?? DEFAULT_ENTRY;
      nextNonce = prev.runNonce + 1;
      return {
        entries: {
          ...state.entries,
          [docKey]: {
            ...prev,
            status: "running",
            error: null,
            activeSessionId: sessionId,
            runNonce: nextNonce,
          },
        },
      };
    });
    return nextNonce;
  },

  completeRun: (docKey, runNonce, result) =>
    set((state) => {
      const prev = state.entries[docKey];
      if (!prev || prev.runNonce !== runNonce) return state;
      return {
        entries: {
          ...state.entries,
          [docKey]: {
            ...prev,
            status: "ready",
            overlayOpen: true,
            result,
            error: null,
            activeSessionId: undefined,
            hoveredBlockId: null,
            selectedBlockId: result.blocks[0]?.id ?? null,
          },
        },
      };
    }),

  failRun: (docKey, runNonce, error) =>
    set((state) => {
      const prev = state.entries[docKey] ?? DEFAULT_ENTRY;
      if (prev.runNonce !== runNonce) return state;
      return {
        entries: {
          ...state.entries,
          [docKey]: {
            ...prev,
            status: "error",
            overlayOpen: true,
            error,
            activeSessionId: undefined,
          },
        },
      };
    }),

  cancelRun: (docKey) =>
    set((state) => {
      const prev = state.entries[docKey];
      if (!prev) return state;
      return {
        entries: {
          ...state.entries,
          [docKey]: {
            ...prev,
            status: prev.result ? "ready" : "idle",
            activeSessionId: undefined,
            runNonce: prev.runNonce + 1,
          },
        },
      };
    }),

  setOverlayOpen: (docKey, overlayOpen) =>
    set((state) => {
      const prev = state.entries[docKey];
      if (!prev) return state;
      return {
        entries: {
          ...state.entries,
          [docKey]: {
            ...prev,
            overlayOpen,
            hoveredBlockId: overlayOpen ? prev.hoveredBlockId : null,
          },
        },
      };
    }),

  toggleOverlay: (docKey) =>
    set((state) => {
      const prev = state.entries[docKey];
      if (!prev) return state;
      const overlayOpen = !prev.overlayOpen;
      return {
        entries: {
          ...state.entries,
          [docKey]: {
            ...prev,
            overlayOpen,
            hoveredBlockId: overlayOpen ? prev.hoveredBlockId : null,
          },
        },
      };
    }),

  setHoveredBlock: (docKey, hoveredBlockId) =>
    set((state) => {
      const prev = state.entries[docKey];
      if (!prev || prev.hoveredBlockId === hoveredBlockId) return state;
      return {
        entries: {
          ...state.entries,
          [docKey]: { ...prev, hoveredBlockId },
        },
      };
    }),

  setSelectedBlock: (docKey, selectedBlockId) =>
    set((state) => {
      const prev = state.entries[docKey];
      if (!prev || prev.selectedBlockId === selectedBlockId) return state;
      return {
        entries: {
          ...state.entries,
          [docKey]: { ...prev, selectedBlockId },
        },
      };
    }),

  setSheetPosition: (sheetPosition) => set({ sheetPosition }),

  clearError: (docKey) =>
    set((state) => {
      const prev = state.entries[docKey];
      if (!prev) return state;
      return {
        entries: {
          ...state.entries,
          [docKey]: {
            ...prev,
            status: prev.result ? "ready" : "idle",
            error: null,
            overlayOpen: Boolean(prev.result) && prev.overlayOpen,
          },
        },
      };
    }),

  clearProject: (projectId) =>
    set((state) => {
      const prefix = `${projectId}\0`;
      const next: Record<string, FileXRayEntry> = {};
      let changed = false;
      for (const [key, entry] of Object.entries(state.entries)) {
        if (key.startsWith(prefix)) {
          changed = true;
        } else {
          next[key] = entry;
        }
      }
      return changed ? { entries: next } : state;
    }),
}));
