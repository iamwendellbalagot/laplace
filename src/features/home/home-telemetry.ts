import type {
  ProjectSummary,
  RookSessionSummary,
  WorkspacePulse,
} from "../../services/contracts";

export type TelemetryTone = "ok" | "warn" | "danger" | "muted";

export interface HomeTelemetryCell {
  id: "workspace" | "tree" | "verify" | "trust";
  label: string;
  value: string;
  detail: string;
  tone: TelemetryTone;
}

export type QuickLaunchItem =
  | {
      slot: number;
      kind: "rook";
      session: RookSessionSummary;
    }
  | {
      slot: number;
      kind: "project";
      project: ProjectSummary;
    };

function resolveVerifyTone(status: string): TelemetryTone {
  const normalized = status.trim().toLowerCase();
  if (
    normalized === "passed" ||
    normalized === "succeeded" ||
    normalized === "ok"
  ) {
    return "ok";
  }
  if (
    normalized === "failed" ||
    normalized === "error" ||
    normalized === "cancelled"
  ) {
    return "danger";
  }
  return "warn";
}

/** Build the 4 tactical telemetry cells displayed on the Home launchpad. */
export function buildHomeTelemetryCells({
  activeProject,
  workspacePulse,
  workspaceTrusted = false,
  rookConnected = false,
  rookMode = "ask",
}: {
  activeProject?: ProjectSummary;
  workspacePulse: WorkspacePulse | null;
  workspaceTrusted?: boolean;
  rookConnected?: boolean;
  rookMode?: "ask" | "build";
}): HomeTelemetryCell[] {
  const dirtyCount = workspacePulse?.dirtyCount ?? 0;
  const untrackedCount = workspacePulse?.untrackedCount ?? 0;
  const dirtyTotal = dirtyCount + untrackedCount;
  const isGitRepo = Boolean(
    workspacePulse?.isGitRepository ?? activeProject?.isGitRepository,
  );

  const syncSuffix =
    workspacePulse && (workspacePulse.ahead > 0 || workspacePulse.behind > 0)
      ? ` · ↑${workspacePulse.ahead} ↓${workspacePulse.behind}`
      : "";

  const workspaceCell: HomeTelemetryCell = activeProject
    ? {
        id: "workspace",
        label: "SECTOR // WORKSPACE",
        value: activeProject.name,
        detail: isGitRepo
          ? `${workspacePulse?.branch ?? "Git repository"}${syncSuffix}`
          : "Local folder",
        tone: "ok",
      }
    : {
        id: "workspace",
        label: "SECTOR // WORKSPACE",
        value: "No project open",
        detail: "Standby · local safe mode",
        tone: "muted",
      };

  const treeCell: HomeTelemetryCell = !activeProject
    ? {
        id: "tree",
        label: "TREE // DIFF",
        value: "IDLE",
        detail: "0 files tracked",
        tone: "muted",
      }
    : isGitRepo
      ? {
          id: "tree",
          label: "TREE // DIFF",
          value: dirtyTotal > 0 ? `${dirtyTotal} modified` : "Clean",
          detail:
            dirtyTotal > 0
              ? `${dirtyCount} tracked · ${untrackedCount} untracked`
              : "Working tree clean",
          tone: dirtyTotal > 0 ? "warn" : "ok",
        }
      : {
          id: "tree",
          label: "TREE // DIFF",
          value: "LOCAL ONLY",
          detail: "Not a Git repository",
          tone: "muted",
        };

  const verifyCell: HomeTelemetryCell = !activeProject
    ? {
        id: "verify",
        label: "GATE // VERIFY",
        value: "STANDBY",
        detail: "No execution run",
        tone: "muted",
      }
    : workspacePulse?.activeBuildRunning
      ? {
          id: "verify",
          label: "GATE // VERIFY",
          value: "RUNNING",
          detail: workspacePulse.latestExecutionCommand ?? "Verify job active",
          tone: "warn",
        }
      : workspacePulse?.latestExecutionStatus
        ? {
            id: "verify",
            label: "GATE // VERIFY",
            value: workspacePulse.latestExecutionStatus.toUpperCase(),
            detail:
              workspacePulse.latestExecutionCommand ??
              workspacePulse.latestExecutionDigest ??
              "Latest verify result",
            tone: resolveVerifyTone(workspacePulse.latestExecutionStatus),
          }
        : {
            id: "verify",
            label: "GATE // VERIFY",
            value: "STANDBY",
            detail: "No verify runs yet",
            tone: "muted",
          };

  const trustState =
    activeProject && workspaceTrusted ? "TRUSTED" : "READ-ONLY";
  const rookState = rookConnected
    ? `ROOK:${rookMode.toUpperCase()}`
    : "ROOK:OFFLINE";
  const trustCell: HomeTelemetryCell = {
    id: "trust",
    label: "LINK // TRUST",
    value: `${trustState} · ${rookState}`,
    detail:
      activeProject && workspaceTrusted
        ? "Execution unlocked by user"
        : "No scripts or tools auto-run",
    tone:
      activeProject && workspaceTrusted && rookConnected
        ? "ok"
        : rookConnected
          ? "warn"
          : "muted",
  };

  return [workspaceCell, treeCell, verifyCell, trustCell];
}

/** Assign sequential 1-9 quick-launch slots across recent Rook sessions and projects. */
export function buildQuickLaunchItems({
  activeProject,
  rookSessions,
  recentProjects,
  maxSlots = 9,
}: {
  activeProject?: ProjectSummary;
  rookSessions: RookSessionSummary[];
  recentProjects: ProjectSummary[];
  maxSlots?: number;
}): QuickLaunchItem[] {
  const items: QuickLaunchItem[] = [];
  if (activeProject) {
    for (const session of rookSessions.slice(0, 4)) {
      if (items.length >= maxSlots) break;
      items.push({ slot: items.length + 1, kind: "rook", session });
    }
  }
  for (const project of recentProjects) {
    if (items.length >= maxSlots) break;
    items.push({ slot: items.length + 1, kind: "project", project });
  }
  return items;
}
