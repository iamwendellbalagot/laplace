import { describe, expect, it } from "vitest";
import type { SystemContextSnapshot } from "../../services/contracts";
import {
  buildCausalGraph,
  computeCausalLanes,
  computeRookBlindspots,
  defaultCompilerPlan,
  estimateCompilerBudget,
} from "./causal-graph";

function createSnapshot(): SystemContextSnapshot {
  return {
    modules: [
      {
        key: "src/ui",
        label: "ui",
        primaryFile: "src/ui/Page.tsx",
        files: ["src/ui/Page.tsx", "src/ui/Widget.tsx"],
        fileCount: 2,
        incomingCount: 0,
        outgoingCount: 1,
        digest: "m1",
        annotation: null,
      },
      {
        key: "src/core",
        label: "core",
        primaryFile: "src/core/engine.ts",
        files: ["src/core/engine.ts", "src/core/engine.css"],
        fileCount: 2,
        incomingCount: 1,
        outgoingCount: 1,
        digest: "m2",
        annotation: null,
      },
      {
        key: "src-tauri/src",
        label: "src",
        primaryFile: "src-tauri/src/ipc.rs",
        files: ["src-tauri/src/ipc.rs"],
        fileCount: 1,
        incomingCount: 1,
        outgoingCount: 0,
        digest: "m3",
        annotation: null,
      },
    ],
    edges: [],
    relationships: [
      {
        id: "r1",
        sourcePath: "src/ui/Page.tsx",
        sourceLine: 3,
        targetPath: "src/ui/Widget.tsx",
        relationKind: "imports",
        provenance: "observed",
        evidence: "imports Widget",
        stale: false,
        pinnedLinkId: null,
      },
      {
        id: "r2",
        sourcePath: "src/ui/Widget.tsx",
        sourceLine: 5,
        targetPath: "src/core/engine.ts",
        relationKind: "imports",
        provenance: "observed",
        evidence: "imports engine",
        stale: false,
        pinnedLinkId: null,
      },
      {
        id: "r3",
        sourcePath: "src/core/engine.ts",
        sourceLine: 18,
        targetPath: "src-tauri/src/ipc.rs",
        relationKind: "ipc",
        provenance: "observed",
        evidence: "Tauri IPC invoke `run_engine`",
        stale: false,
        pinnedLinkId: null,
      },
      {
        id: "r4",
        sourcePath: "src/core/engine.test.ts",
        sourceLine: 2,
        targetPath: "src/core/engine.ts",
        relationKind: "tests",
        provenance: "observed",
        evidence: "tests engine",
        stale: false,
        pinnedLinkId: null,
      },
    ],
    annotations: [
      {
        id: "g1",
        targetKind: "file",
        targetKey: "src-tauri/src/ipc.rs",
        summary: "Always canonicalize project paths before reading.",
        provenance: "developer_confirmed",
        sourceDigest: "d-rs",
        stale: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    pinnedLinks: [],
    recentCommits: [],
    indexedFileCount: 6,
    truncated: false,
    cancelled: false,
    fileNodes: [
      {
        path: "src/ui/Page.tsx",
        language: "typescript",
        moduleKey: "src/ui",
        symbolCount: 1,
        exportedSymbols: ["Page"],
        signatureSkeleton: "L1: export function Page()",
        approxTokens: 900,
        signatureTokens: 20,
        isTest: false,
        hasInlineTests: false,
        guardrail: null,
      },
      {
        path: "src/ui/Widget.tsx",
        language: "typescript",
        moduleKey: "src/ui",
        symbolCount: 1,
        exportedSymbols: ["Widget"],
        signatureSkeleton: "L1: export function Widget()",
        approxTokens: 800,
        signatureTokens: 20,
        isTest: false,
        hasInlineTests: false,
        guardrail: null,
      },
      {
        path: "src/core/engine.ts",
        language: "typescript",
        moduleKey: "src/core",
        symbolCount: 1,
        exportedSymbols: ["compute"],
        signatureSkeleton: "L1: export function compute(): Promise<void>",
        approxTokens: 1_400,
        signatureTokens: 25,
        isTest: false,
        hasInlineTests: false,
        guardrail: null,
      },
      {
        path: "src-tauri/src/ipc.rs",
        language: "rust",
        moduleKey: "src-tauri/src",
        symbolCount: 1,
        exportedSymbols: ["run_engine"],
        signatureSkeleton: "L1: #[tauri::command] pub(crate) fn run_engine()",
        approxTokens: 1_600,
        signatureTokens: 30,
        isTest: false,
        hasInlineTests: false,
        guardrail: null,
      },
      {
        path: "src/core/engine.css",
        language: "css",
        moduleKey: "src/core",
        symbolCount: 0,
        exportedSymbols: [],
        signatureSkeleton: "L1: .engine { display: grid; }",
        approxTokens: 600,
        signatureTokens: 15,
        isTest: false,
        hasInlineTests: false,
        guardrail: null,
      },
      {
        path: "src/core/engine.test.ts",
        language: "typescript",
        moduleKey: "src/core",
        symbolCount: 0,
        exportedSymbols: [],
        signatureSkeleton: "L1: it('computes')",
        approxTokens: 500,
        signatureTokens: 15,
        isTest: true,
        hasInlineTests: false,
        guardrail: null,
      },
    ],
    coChanges: [
      {
        id: "co1",
        sourcePath: "src/core/engine.ts",
        targetPath: "src/core/engine.css",
        coChangeCount: 5,
        sourceCommits: 5,
        targetCommits: 6,
        confidencePct: 83,
      },
    ],
  };
}

describe("causal-graph engine", () => {
  it("computes 2-hop upstream callers and downstream IPC + test lanes", () => {
    const graph = buildCausalGraph(createSnapshot());
    const lanes = computeCausalLanes(graph, ["src/core/engine.ts"], "flow");

    expect(lanes[0].map((n) => n.path)).toEqual(["src/core/engine.ts"]);
    expect(lanes[-1].map((n) => n.path)).toEqual(["src/ui/Widget.tsx"]);
    expect(lanes[-2].map((n) => n.path)).toEqual(["src/ui/Page.tsx"]);
    expect(lanes[1].map((n) => n.path)).toEqual(["src-tauri/src/ipc.rs"]);
    expect(lanes[1][0].viaEdgeKind).toBe("ipc");
    expect(lanes[2].map((n) => n.path)).toEqual(["src/core/engine.test.ts"]);
  });

  it("elevates invisible co-change partners in Heat mode", () => {
    const graph = buildCausalGraph(createSnapshot());
    const lanes = computeCausalLanes(graph, ["src/core/engine.ts"], "heat");
    expect(lanes[1].some((n) => n.path === "src/core/engine.css")).toBe(true);
    const cssNode = lanes[1].find((n) => n.path === "src/core/engine.css");
    expect(cssNode?.viaEdgeKind).toBe("cochange");
    expect(cssNode?.coChangePct).toBe(83);
  });

  it("detects unread Rook callers & tests as blindspots until read", () => {
    const graph = buildCausalGraph(createSnapshot());
    const edited = new Set(["src/core/engine.ts"]);
    const readNone = new Set<string>();
    const initialBlindspots = computeRookBlindspots(graph, readNone, edited);

    expect(initialBlindspots.map((b) => b.path)).toEqual([
      "src/core/engine.test.ts",
      "src/ui/Widget.tsx",
    ]);

    const readWidget = new Set(["src/ui/Widget.tsx"]);
    const afterRead = computeRookBlindspots(graph, readWidget, edited);
    expect(afterRead.map((b) => b.path)).toEqual(["src/core/engine.test.ts"]);
  });

  it("auto-compiles anchors Full and neighbors as Sig with massive token savings", () => {
    const graph = buildCausalGraph(createSnapshot());
    const lanes = computeCausalLanes(graph, ["src/core/engine.ts"], "blast");
    const plan = defaultCompilerPlan(lanes);

    expect(plan["src/core/engine.ts"]).toBe("full");
    expect(plan["src/ui/Widget.tsx"]).toBe("sig");
    expect(plan["src-tauri/src/ipc.rs"]).toBe("sig");

    const budget = estimateCompilerBudget(
      plan,
      graph.nodeByPath,
      graph.guardrailsByPath,
    );
    expect(budget.fullCount).toBe(1);
    expect(budget.sigCount).toBeGreaterThanOrEqual(2);
    expect(budget.guardrailCount).toBe(1);
    expect(budget.usedTokens).toBeLessThan(2_000);
    expect(budget.overBudget).toBe(false);
  });
});
