import type {
  ProjectSummary,
  RookSessionSummary,
  WorkspacePulse,
} from "../../services/contracts";

export type TelemetryTone = "ok" | "warn" | "danger" | "muted";

export interface HomeTelemetryCell {
  id: "workspace" | "git" | "checks" | "rook";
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

function capitalizeStatus(status: string): string {
  const trimmed = status.trim();
  if (!trimmed) return "No runs";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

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

/** Build the Broadcast OSD telemetry items: 2 concise items on first run, 4 live cards once open. */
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
  const modeLabel = rookMode === "build" ? "Build" : "Ask";

  if (!activeProject) {
    return [
      {
        id: "workspace",
        label: "WORKSPACE",
        value: "No project open",
        detail: "Read-only · opening a folder never runs code",
        tone: "muted",
      },
      {
        id: "rook",
        label: "ROOK",
        value: rookConnected ? `Connected · ${modeLabel}` : "Offline",
        detail: "Scripts and shells stay off until trusted",
        tone: rookConnected ? "ok" : "muted",
      },
    ];
  }

  const dirtyCount = workspacePulse?.dirtyCount ?? 0;
  const untrackedCount = workspacePulse?.untrackedCount ?? 0;
  const dirtyTotal = dirtyCount + untrackedCount;
  const isGitRepo = Boolean(
    workspacePulse?.isGitRepository ?? activeProject.isGitRepository,
  );
  const syncSuffix =
    workspacePulse && (workspacePulse.ahead > 0 || workspacePulse.behind > 0)
      ? ` · ↑${workspacePulse.ahead} ↓${workspacePulse.behind}`
      : "";

  const workspaceCell: HomeTelemetryCell = {
    id: "workspace",
    label: "WORKSPACE",
    value: activeProject.name,
    detail: isGitRepo
      ? `${workspacePulse?.branch ?? "Git repository"}${syncSuffix}`
      : "Local folder",
    tone: "ok",
  };

  const gitCell: HomeTelemetryCell = isGitRepo
    ? {
        id: "git",
        label: "GIT",
        value: dirtyTotal > 0 ? `${dirtyTotal} modified` : "Clean",
        detail:
          dirtyTotal > 0
            ? `${dirtyCount} tracked · ${untrackedCount} untracked`
            : "Clean working tree",
        tone: dirtyTotal > 0 ? "warn" : "ok",
      }
    : {
        id: "git",
        label: "GIT",
        value: "Not Git",
        detail: "Local directory",
        tone: "muted",
      };

  const checksCell: HomeTelemetryCell = workspacePulse?.activeBuildRunning
    ? {
        id: "checks",
        label: "CHECKS",
        value: "Running",
        detail: workspacePulse.latestExecutionCommand ?? "Verify in progress",
        tone: "warn",
      }
    : workspacePulse?.latestExecutionStatus
      ? {
          id: "checks",
          label: "CHECKS",
          value: capitalizeStatus(workspacePulse.latestExecutionStatus),
          detail:
            workspacePulse.latestExecutionCommand ??
            workspacePulse.latestExecutionDigest ??
            "Latest check",
          tone: resolveVerifyTone(workspacePulse.latestExecutionStatus),
        }
      : {
          id: "checks",
          label: "CHECKS",
          value: "No runs",
          detail: "Run checks inside Workspace",
          tone: "muted",
        };

  const rookState = rookConnected ? modeLabel : "Offline";
  const trustState = workspaceTrusted ? "Trusted" : "Read-only";
  const rookCell: HomeTelemetryCell = {
    id: "rook",
    label: "ROOK",
    value: `${rookState} · ${trustState}`,
    detail: workspaceTrusted ? "Scripts unlocked" : "Scripts locked",
    tone:
      workspaceTrusted && rookConnected
        ? "ok"
        : rookConnected
          ? "warn"
          : "muted",
  };

  return [workspaceCell, gitCell, checksCell, rookCell];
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
