import type { PageId } from "../state/app-store";

export interface NavigationItem {
  id: PageId;
  label: string;
  description: string;
  symbol: string;
}

export const navigationItems: NavigationItem[] = [
  {
    id: "editor",
    label: "Workspace",
    description: "Code, docked Rook, and live tools",
    symbol: "⌘",
  },
  {
    id: "changes",
    label: "Delta",
    description: "Diff, verify, and commit working changes",
    symbol: "Δ",
  },
  {
    id: "context",
    label: "System",
    description: "Source relationships and history",
    symbol: "◇",
  },
  {
    id: "tools",
    label: "Arsenal",
    description: "Skills and MCP capabilities",
    symbol: "⊕",
  },
  {
    id: "security",
    label: "Defense",
    description: "Evidence-based vulnerability review",
    symbol: "⛨",
  },
  {
    id: "quality",
    label: "Integrity",
    description: "Local checks and actionable issues",
    symbol: "▦",
  },
  {
    id: "settings",
    label: "Settings",
    description: "Appearance, runtime, and layout preferences",
    symbol: "⚙",
  },
];

export const screenTitles: Record<PageId, string> = {
  home: "Project Pulse",
  editor: "Workspace",
  changes: "Delta",
  context: "System Map",
  verify: "Verification",
  security: "Defense",
  quality: "Integrity",
  rook: "Rook",
  tools: "Arsenal",
  settings: "Settings",
};
