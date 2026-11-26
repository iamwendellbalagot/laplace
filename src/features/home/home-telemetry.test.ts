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
  it("reports safe standby telemetry when no workspace is open", () => {
    const cells = buildHomeTelemetryCells({
      activeProject: undefined,
      workspacePulse: null,
    });
    expect(cells.map((cell) => [cell.id, cell.value, cell.tone])).toEqual([
      ["workspace", "No project open", "muted"],
      ["tree", "IDLE", "muted"],
      ["verify", "STANDBY", "muted"],
      ["trust", "READ-ONLY · ROOK:OFFLINE", "muted"],
    ]);
  });

  it("reports branch sync, modified tree, verify status, and trusted Rook mode", () => {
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
        label: "SECTOR // WORKSPACE",
        value: "laplace",
        detail: "main · ↑2 ↓1",
        tone: "ok",
      },
      {
        id: "tree",
        label: "TREE // DIFF",
        value: "4 modified",
        detail: "3 tracked · 1 untracked",
        tone: "warn",
      },
      {
        id: "verify",
        label: "GATE // VERIFY",
        value: "FAILED",
        detail: "pnpm test",
        tone: "danger",
      },
      {
        id: "trust",
        label: "LINK // TRUST",
        value: "TRUSTED · ROOK:BUILD",
        detail: "Execution unlocked by user",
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
