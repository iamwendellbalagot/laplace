import { create } from "zustand";
import type { UiPreferences } from "../services/contracts";

export const DEFAULT_PREFERENCES: UiPreferences = {
  theme: "dark",
  density: "comfortable",
  editorFontSize: 12,
  navigationCollapsed: false,
  inspectorCollapsed: false,
  explorerCollapsed: false,
  explorerWidth: 238,
  bottomDrawerCollapsed: false,
  bottomDrawerHeight: 240,
  editorVimMode: false,
  editorRelativeLineNumbers: false,
  keybindings: {},
};

export function defaultInspectorWidth(): number {
  return Math.round(Math.min(560, Math.max(220, window.innerWidth * 0.25)));
}

export type PageId =
  | "home"
  | "editor"
  | "changes"
  | "context"
  | "verify"
  | "security"
  | "quality"
  | "rook"
  | "tools"
  | "settings";

export type RightPanelTab = "rook" | "context" | "history";
export type BottomDrawerTab = "terminal" | "run" | "git" | "verify";

interface AppState {
  page: PageId;
  preferences: UiPreferences;
  searchFocusNonce: number;
  rightPanelTab: RightPanelTab;
  rookExpanded: boolean;
  bottomDrawerTab: BottomDrawerTab;
  navigate: (page: PageId) => void;
  setPreferences: (preferences: UiPreferences) => void;
  focusWorkspaceSearch: () => void;
  setRightPanelTab: (tab: RightPanelTab) => void;
  setRookExpanded: (expanded: boolean) => void;
  setBottomDrawerTab: (tab: BottomDrawerTab) => void;
}

export const useAppStore = create<AppState>((set) => ({
  page: "home",
  preferences: DEFAULT_PREFERENCES,
  searchFocusNonce: 0,
  rightPanelTab: "rook",
  rookExpanded: false,
  bottomDrawerTab: "terminal",
  navigate: (page) => set({ page }),
  setPreferences: (preferences) => set({ preferences }),
  focusWorkspaceSearch: () =>
    set((state) => ({
      page: "editor",
      searchFocusNonce: state.searchFocusNonce + 1,
    })),
  setRightPanelTab: (rightPanelTab) => set({ rightPanelTab }),
  setRookExpanded: (rookExpanded) => set({ rookExpanded }),
  setBottomDrawerTab: (bottomDrawerTab) => set({ bottomDrawerTab }),
}));
