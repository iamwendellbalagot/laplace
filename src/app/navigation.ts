import type { PageId } from "../state/app-store";

export interface NavigationItem {
  id: PageId;
  label: string;
  description: string;
  symbol: string;
  available: boolean;
}

export const navigationItems: NavigationItem[] = [
  {
    id: "editor",
    label: "Workspace",
    description: "Code, docked Rook, and live tools",
    symbol: "⌘",
    available: true,
  },
  {
    id: "changes",
    label: "Delta",
    description: "Diff, verify, and commit working changes",
    symbol: "Δ",
    available: true,
  },
  {
    id: "context",
    label: "System",
    description: "Source relationships and history",
    symbol: "◇",
    available: true,
  },
  {
    id: "tools",
    label: "Arsenal",
    description: "Skills and MCP capabilities",
    symbol: "⊕",
    available: true,
  },
  {
    id: "security",
    label: "Defense",
    description: "Evidence-based vulnerability review",
    symbol: "⛨",
    available: true,
  },
  {
    id: "quality",
    label: "Integrity",
    description: "Local checks and actionable issues",
    symbol: "▦",
    available: true,
  },
  {
    id: "settings",
    label: "Settings",
    description: "Appearance, runtime, and layout preferences",
    symbol: "⚙",
    available: true,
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
