import { describe, expect, it } from "vitest";
import type {
  ProjectSummary,
  RookSessionSummary,
  WorkspacePulse,
} from "../../services/contracts";
import {
  buildHomeTelemetryCells,
  buildQuickLaunchItems,
} from "./home-telemetry";

const sampleProject: ProjectSummary = {
  id: "proj-1",
  name: "laplace",
  path: "/tmp/laplace",
  isGitRepository: true,
  lastOpenedUnixMs: 1000,
};

function makeSession(index: number): RookSessionSummary {
  return {
    id: `sess-${index}`,
    name: `Session ${index}`,
    created: "2026-11-26T10:00:00Z",
    modified: "2026-11-26T10:15:00Z",
    messageCount: index + 1,
    firstMessage: `Prompt ${index}`,
  };
}

function makeProject(index: number): ProjectSummary {
  return {
    id: `proj-${index}`,
    name: `project-${index}`,
    path: `/tmp/project-${index}`,
    isGitRepository: true,
    lastOpenedUnixMs: index * 100,
  };
}

describe("home telemetry helpers", () => {
  it("shows concise 2-item telemetry when no workspace is open", () => {
    const cells = buildHomeTelemetryCells({
      activeProject: undefined,
      workspacePulse: null,
    });
    expect(cells).toEqual([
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
        value: "Offline",
        detail: "Scripts and shells stay off until trusted",
        tone: "muted",
      },
    ]);
  });

  it("shows all 4 live cells once a repository is open", () => {
    const pulse: WorkspacePulse = {
      projectId: "proj-1",
      isGitRepository: true,
      branch: "main",
      headSha: "abc1234",
      ahead: 2,
      behind: 1,
      dirtyCount: 3,
      untrackedCount: 1,
      latestExecutionStatus: "failed",
      latestExecutionCommand: "pnpm test",
      latestExecutionDigest: null,
      latestExecutionAt: 2000,
      activeBuildRunning: false,
    };
    const cells = buildHomeTelemetryCells({
      activeProject: sampleProject,
      workspacePulse: pulse,
      workspaceTrusted: true,
      rookConnected: true,
      rookMode: "build",
    });
    expect(cells).toEqual([
      {
        id: "workspace",
        label: "WORKSPACE",
        value: "laplace",
        detail: "main · ↑2 ↓1",
        tone: "ok",
      },
      {
        id: "git",
        label: "GIT",
        value: "4 modified",
        detail: "3 tracked · 1 untracked",
        tone: "warn",
      },
      {
        id: "checks",
        label: "CHECKS",
        value: "Failed",
        detail: "pnpm test",
        tone: "danger",
      },
      {
        id: "rook",
        label: "ROOK",
        value: "Build · Trusted",
        detail: "Scripts unlocked",
        tone: "ok",
      },
    ]);
  });

  it("assigns sequential 1-9 quick-launch slots across Rook sessions and recent folders", () => {
    const items = buildQuickLaunchItems({
      activeProject: sampleProject,
      rookSessions: [1, 2, 3, 4, 5].map(makeSession),
      recentProjects: [1, 2, 3, 4, 5, 6].map(makeProject),
    });
    expect(items).toHaveLength(9);
    expect(items.slice(0, 4).map((i) => [i.slot, i.kind])).toEqual([
      [1, "rook"],
      [2, "rook"],
      [3, "rook"],
      [4, "rook"],
    ]);
    expect(items.slice(4).map((i) => [i.slot, i.kind])).toEqual([
      [5, "project"],
      [6, "project"],
      [7, "project"],
      [8, "project"],
      [9, "project"],
    ]);
  });

  it("skips Rook sessions when no project is active", () => {
    const items = buildQuickLaunchItems({
      activeProject: undefined,
      rookSessions: [makeSession(1), makeSession(2)],
      recentProjects: [makeProject(1), makeProject(2)],
    });
    expect(items.map((i) => [i.slot, i.kind])).toEqual([
      [1, "project"],
      [2, "project"],
    ]);
  });
});
