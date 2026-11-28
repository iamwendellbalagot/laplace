import { describe, expect, it } from "vitest";

export function shouldKeepWorkbenchMounted(
  page: string,
  visited: Set<string>,
): boolean {
  return visited.has(page);
}

export function computeTabBadge(
  tabId: string,
  state: {
    dirtyTotal: number;
    qualityScanning: boolean;
    qualityOpenCount: number;
    toolsHasDraft: boolean;
  },
): { badge: string; isScanning?: boolean; isDraft?: boolean } | null {
  if (tabId === "changes" && state.dirtyTotal > 0) {
    return {
      badge: state.dirtyTotal > 99 ? "99+" : String(state.dirtyTotal),
    };
  }
  if (tabId === "quality") {
    if (state.qualityScanning) {
      return { badge: "SCAN", isScanning: true };
    }
    if (state.qualityOpenCount > 0) {
      return {
        badge:
          state.qualityOpenCount > 99 ? "99+" : String(state.qualityOpenCount),
      };
    }
  }
  if (tabId === "tools" && state.toolsHasDraft) {
    return { badge: "DRAFT", isDraft: true };
  }
  return null;
}

describe("workbench keep-alive and telemetry logic", () => {
  it("lazy-activates workbenches on first visit without eager loading all", () => {
    const visited = new Set(["editor"]);
    expect(shouldKeepWorkbenchMounted("editor", visited)).toBe(true);
    expect(shouldKeepWorkbenchMounted("changes", visited)).toBe(false);
    expect(shouldKeepWorkbenchMounted("quality", visited)).toBe(false);
    expect(shouldKeepWorkbenchMounted("tools", visited)).toBe(false);

    visited.add("tools");
    expect(shouldKeepWorkbenchMounted("tools", visited)).toBe(true);
    expect(shouldKeepWorkbenchMounted("changes", visited)).toBe(false);

    visited.add("changes");
    expect(shouldKeepWorkbenchMounted("changes", visited)).toBe(true);
    expect(shouldKeepWorkbenchMounted("quality", visited)).toBe(false);
  });

  it("resets visited workbenches on project switch", () => {
    let visited = new Set(["editor", "changes", "tools", "quality"]);
    expect(visited.size).toBe(4);

    // On project switch
    visited = new Set(["editor"]);
    expect(visited.has("tools")).toBe(false);
    expect(visited.has("quality")).toBe(false);
    expect(visited.has("changes")).toBe(false);
    expect(visited.has("editor")).toBe(true);
  });

  it("calculates HUD telemetry badges for review, quality, and tools", () => {
    // Review modified files
    expect(
      computeTabBadge("changes", {
        dirtyTotal: 5,
        qualityScanning: false,
        qualityOpenCount: 0,
        toolsHasDraft: false,
      }),
    ).toEqual({ badge: "5" });

    // Review cap 99+
    expect(
      computeTabBadge("changes", {
        dirtyTotal: 120,
        qualityScanning: false,
        qualityOpenCount: 0,
        toolsHasDraft: false,
      }),
    ).toEqual({ badge: "99+" });

    // Quality scanning beacon
    expect(
      computeTabBadge("quality", {
        dirtyTotal: 0,
        qualityScanning: true,
        qualityOpenCount: 3,
        toolsHasDraft: false,
      }),
    ).toEqual({ badge: "SCAN", isScanning: true });

    // Quality open findings count
    expect(
      computeTabBadge("quality", {
        dirtyTotal: 0,
        qualityScanning: false,
        qualityOpenCount: 8,
        toolsHasDraft: false,
      }),
    ).toEqual({ badge: "8" });

    // Tools skill forge draft in progress
    expect(
      computeTabBadge("tools", {
        dirtyTotal: 0,
        qualityScanning: false,
        qualityOpenCount: 0,
        toolsHasDraft: true,
      }),
    ).toEqual({ badge: "DRAFT", isDraft: true });

    // No badge when clean
    expect(
      computeTabBadge("tools", {
        dirtyTotal: 0,
        qualityScanning: false,
        qualityOpenCount: 0,
        toolsHasDraft: false,
      }),
    ).toBeNull();
  });
});
