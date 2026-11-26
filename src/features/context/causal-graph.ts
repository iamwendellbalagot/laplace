import type {
  CoChangeEdge,
  ContextAnnotationRecord,
  ContextRelation,
  EditorDiagnostic,
  ExecutionRecord,
  GitStatus,
  SystemContextSnapshot,
  SystemFileNode,
} from "../../services/contracts";

export type LensMode = "blast" | "heat" | "health" | "flow";
export type CompilerFidelity = "full" | "sig" | "off";
export type CausalLaneIndex = -2 | -1 | 0 | 1 | 2;
export type RookTelemetryState = "none" | "read" | "edited" | "blindspot";

export const COMPILER_MAX_TOKENS = 16_000;

export interface CausalNode {
  path: string;
  fileName: string;
  dirPath: string;
  language: string;
  moduleKey: string;
  lane: CausalLaneIndex;
  viaEdgeKind: "anchor" | "imports" | "ipc" | "tests" | "cochange";
  viaPath?: string;
  sampleCallsite?: string;
  evidence?: string;
  coChangePct?: number;
  coChangeCount?: number;
  exportedSymbols: string[];
  signatureSkeleton: string;
  approxTokens: number;
  signatureTokens: number;
  isTest: boolean;
  isDirty: boolean;
  isUncovered: boolean;
  verifyStatus?: "passed" | "failed" | "running" | "stale";
  diagErrorCount: number;
  rookState: RookTelemetryState;
  guardrail: ContextAnnotationRecord | null;
  inboundCount: number;
  outboundCount: number;
}

export interface CausalLanes {
  [-2]: CausalNode[];
  [-1]: CausalNode[];
  0: CausalNode[];
  1: CausalNode[];
  2: CausalNode[];
}

export interface CausalGraph {
  nodeByPath: Map<string, SystemFileNode>;
  callersByPath: Map<string, ContextRelation[]>;
  depsByPath: Map<string, ContextRelation[]>;
  testsByPath: Map<string, ContextRelation[]>;
  coChangesByPath: Map<
    string,
    { partnerPath: string; confidencePct: number; coChangeCount: number }[]
  >;
  guardrailsByPath: Map<string, ContextAnnotationRecord>;
}

export interface CausalOverlays {
  dirtyPaths?: Set<string>;
  failedPaths?: Set<string>;
  passedPaths?: Set<string>;
  diagCountByPath?: Map<string, number>;
  rookReadPaths?: Set<string>;
  rookEditedPaths?: Set<string>;
  blindspotPaths?: Set<string>;
}

export interface RookBlindspot {
  path: string;
  reason: string;
  relationKind: "imports" | "ipc" | "tests";
  touchedSourcePath: string;
  sourceLine?: number;
  priority: number;
}

export interface CompilerBudgetSummary {
  usedTokens: number;
  maxTokens: number;
  fullCount: number;
  sigCount: number;
  guardrailCount: number;
  overBudget: boolean;
}

function splitPath(filePath: string): { fileName: string; dirPath: string } {
  const idx = filePath.lastIndexOf("/");
  if (idx === -1) return { fileName: filePath, dirPath: "" };
  return {
    fileName: filePath.slice(idx + 1),
    dirPath: filePath.slice(0, idx),
  };
}

function inferLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".js") || lower.endsWith(".jsx")) return "javascript";
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".go")) return "go";
  if (lower.endsWith(".css")) return "css";
  return "text";
}

function looksLikeTestPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return (
    lower.startsWith("tests/") ||
    lower.includes("/tests/") ||
    lower.includes("/__tests__/") ||
    lower.includes(".test.") ||
    lower.includes(".spec.") ||
    lower.includes("_test.")
  );
}

/** Build a navigable file-level graph from a SystemContextSnapshot, with safe fallback for legacy fixtures. */
export function buildCausalGraph(snapshot: SystemContextSnapshot): CausalGraph {
  const nodeByPath = new Map<string, SystemFileNode>();
  const callersByPath = new Map<string, ContextRelation[]>();
  const depsByPath = new Map<string, ContextRelation[]>();
  const testsByPath = new Map<string, ContextRelation[]>();
  const coChangesByPath = new Map<
    string,
    { partnerPath: string; confidencePct: number; coChangeCount: number }[]
  >();
  const guardrailsByPath = new Map<string, ContextAnnotationRecord>();

  for (const ann of snapshot.annotations ?? []) {
    if (ann.targetKind === "file") {
      guardrailsByPath.set(ann.targetKey, ann);
    }
  }

  for (const node of snapshot.fileNodes ?? []) {
    nodeByPath.set(node.path, node);
    if (node.guardrail) {
      guardrailsByPath.set(node.path, node.guardrail);
    }
  }

  const ensureNode = (path: string) => {
    if (nodeByPath.has(path)) return;
    const modKey =
      snapshot.modules.find((m) => m.files.includes(path))?.key ??
      (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "(root)");
    nodeByPath.set(path, {
      path,
      language: inferLanguage(path),
      moduleKey: modKey,
      symbolCount: 0,
      exportedSymbols: [],
      signatureSkeleton: "",
      approxTokens: 400,
      signatureTokens: 80,
      isTest: looksLikeTestPath(path),
      hasInlineTests: false,
      guardrail: guardrailsByPath.get(path) ?? null,
    });
  };

  for (const mod of snapshot.modules ?? []) {
    for (const filePath of mod.files) {
      ensureNode(filePath);
    }
  }

  for (const rel of snapshot.relationships ?? []) {
    ensureNode(rel.sourcePath);
    ensureNode(rel.targetPath);

    if (rel.relationKind === "tests") {
      // Normalize tests edge so `testsByPath` always maps source file -> test file
      const sourceIsTest = looksLikeTestPath(rel.sourcePath);
      const codePath = sourceIsTest ? rel.targetPath : rel.sourcePath;
      const testPath = sourceIsTest ? rel.sourcePath : rel.targetPath;
      const normalizedRel: ContextRelation = {
        ...rel,
        sourcePath: codePath,
        targetPath: testPath,
      };
      const existingTests = testsByPath.get(codePath) ?? [];
      if (!existingTests.some((r) => r.targetPath === testPath)) {
        existingTests.push(normalizedRel);
        testsByPath.set(codePath, existingTests);
      }
      if (sourceIsTest) {
        const callers = callersByPath.get(codePath) ?? [];
        if (!callers.some((r) => r.sourcePath === testPath)) {
          callers.push(rel);
          callersByPath.set(codePath, callers);
        }
      }
      continue;
    }

    const deps = depsByPath.get(rel.sourcePath) ?? [];
    if (!deps.some((r) => r.targetPath === rel.targetPath)) {
      deps.push(rel);
      depsByPath.set(rel.sourcePath, deps);
    }
    const callers = callersByPath.get(rel.targetPath) ?? [];
    if (!callers.some((r) => r.sourcePath === rel.sourcePath)) {
      callers.push(rel);
      callersByPath.set(rel.targetPath, callers);
    }
  }

  for (const edge of (snapshot.coChanges ?? []) as CoChangeEdge[]) {
    ensureNode(edge.sourcePath);
    ensureNode(edge.targetPath);
    const listA = coChangesByPath.get(edge.sourcePath) ?? [];
    listA.push({
      partnerPath: edge.targetPath,
      confidencePct: edge.confidencePct,
      coChangeCount: edge.coChangeCount,
    });
    coChangesByPath.set(edge.sourcePath, listA);

    const listB = coChangesByPath.get(edge.targetPath) ?? [];
    listB.push({
      partnerPath: edge.sourcePath,
      confidencePct: edge.confidencePct,
      coChangeCount: edge.coChangeCount,
    });
    coChangesByPath.set(edge.targetPath, listB);
  }

  for (const list of coChangesByPath.values()) {
    list.sort(
      (a, b) =>
        b.confidencePct - a.confidencePct ||
        b.coChangeCount - a.coChangeCount ||
        a.partnerPath.localeCompare(b.partnerPath),
    );
  }

  return {
    nodeByPath,
    callersByPath,
    depsByPath,
    testsByPath,
    coChangesByPath,
    guardrailsByPath,
  };
}

/** Build live overlays from GitStatus, Verify executions, editor diagnostics, and Rook store telemetry. */
export function buildCausalOverlays(
  graph: CausalGraph,
  params: {
    gitStatus?: GitStatus;
    executions: ExecutionRecord[];
    diagnosticsPath?: string;
    diagnostics?: EditorDiagnostic[];
    rookReadPaths?: string[];
    rookEditedPaths?: string[];
  },
): CausalOverlays {
  const dirtyPaths = new Set<string>(
    (params.gitStatus?.files ?? []).map((f) => f.path),
  );
  const failedPaths = new Set<string>();
  const passedPaths = new Set<string>();
  const diagCountByPath = new Map<string, number>();

  if (params.diagnosticsPath && params.diagnostics) {
    const errCount = params.diagnostics.filter(
      (d) => d.severity === "error" || d.severity === "warning",
    ).length;
    if (errCount > 0) {
      diagCountByPath.set(params.diagnosticsPath, errCount);
    }
  }

  const latestExec = params.executions[0];
  if (latestExec) {
    const cmdText = `${latestExec.program} ${latestExec.args.join(" ")}`;
    for (const filePath of graph.nodeByPath.keys()) {
      const baseName = splitPath(filePath).fileName;
      if (
        latestExec.output.includes(filePath) ||
        (looksLikeTestPath(filePath) && latestExec.output.includes(baseName)) ||
        cmdText.includes(filePath)
      ) {
        if (latestExec.status === "failed") {
          failedPaths.add(filePath);
        } else if (latestExec.status === "passed") {
          passedPaths.add(filePath);
        }
      }
    }
  }

  const rookReadPaths = new Set(params.rookReadPaths ?? []);
  const rookEditedPaths = new Set(params.rookEditedPaths ?? []);
  const blindspots = computeRookBlindspots(
    graph,
    rookReadPaths,
    rookEditedPaths,
  );
  const blindspotPaths = new Set(blindspots.map((b) => b.path));

  return {
    dirtyPaths,
    failedPaths,
    passedPaths,
    diagCountByPath,
    rookReadPaths,
    rookEditedPaths,
    blindspotPaths,
  };
}

/** Detect impacted callers, IPC peers, and tests within 1 hop of Rook's edits that Rook never read. */
export function computeRookBlindspots(
  graph: CausalGraph,
  rookReadPaths: Set<string>,
  rookEditedPaths: Set<string>,
): RookBlindspot[] {
  if (rookEditedPaths.size === 0) return [];
  const seen = new Set<string>();
  const out: RookBlindspot[] = [];

  for (const editedPath of rookEditedPaths) {
    const callers = graph.callersByPath.get(editedPath) ?? [];
    for (const rel of callers) {
      const target = rel.sourcePath;
      if (
        rookEditedPaths.has(target) ||
        rookReadPaths.has(target) ||
        seen.has(target)
      ) {
        continue;
      }
      seen.add(target);
      const isIpc = rel.relationKind === "ipc";
      out.push({
        path: target,
        reason: isIpc
          ? `Unread IPC caller of ${splitPath(editedPath).fileName}`
          : `Unread caller importing ${splitPath(editedPath).fileName}`,
        relationKind: isIpc ? "ipc" : "imports",
        touchedSourcePath: editedPath,
        sourceLine: rel.sourceLine ?? undefined,
        priority: isIpc ? 95 : 85,
      });
    }

    const tests = graph.testsByPath.get(editedPath) ?? [];
    for (const rel of tests) {
      const testPath = rel.targetPath;
      if (
        rookEditedPaths.has(testPath) ||
        rookReadPaths.has(testPath) ||
        seen.has(testPath)
      ) {
        continue;
      }
      seen.add(testPath);
      out.push({
        path: testPath,
        reason: `Unread test covering ${splitPath(editedPath).fileName}`,
        relationKind: "tests",
        touchedSourcePath: editedPath,
        priority: 90,
      });
    }
  }

  return out.sort(
    (a, b) => b.priority - a.priority || a.path.localeCompare(b.path),
  );
}

/** Run 2-hop upstream/downstream Causal Rail placement anchored on anchorPaths. */
export function computeCausalLanes(
  graph: CausalGraph,
  anchorPaths: string[],
  mode: LensMode,
  overlays: CausalOverlays = {},
  limitPerLane = 18,
): CausalLanes {
  const lanes: CausalLanes = { [-2]: [], [-1]: [], 0: [], 1: [], 2: [] };
  const visited = new Map<string, CausalLaneIndex>();

  const makeNode = (
    path: string,
    lane: CausalLaneIndex,
    viaEdgeKind: CausalNode["viaEdgeKind"],
    extra?: {
      viaPath?: string;
      sampleCallsite?: string;
      evidence?: string;
      coChangePct?: number;
      coChangeCount?: number;
    },
  ): CausalNode => {
    const file = graph.nodeByPath.get(path);
    const { fileName, dirPath } = splitPath(path);
    const isDirty = Boolean(overlays.dirtyPaths?.has(path));
    const tests = graph.testsByPath.get(path) ?? [];
    const hasInline = Boolean(file?.hasInlineTests);
    const isTest = file?.isTest ?? looksLikeTestPath(path);
    const isUncovered = isDirty && !isTest && tests.length === 0 && !hasInline;
    const isEdited = Boolean(overlays.rookEditedPaths?.has(path));
    const isBlindspot = Boolean(overlays.blindspotPaths?.has(path));
    const isRead = Boolean(overlays.rookReadPaths?.has(path));
    const rookState: RookTelemetryState = isEdited
      ? "edited"
      : isBlindspot
        ? "blindspot"
        : isRead
          ? "read"
          : "none";
    const verifyStatus = overlays.failedPaths?.has(path)
      ? "failed"
      : overlays.passedPaths?.has(path)
        ? "passed"
        : isDirty && tests.length > 0
          ? "stale"
          : undefined;
    const coTop = graph.coChangesByPath.get(path)?.[0];

    return {
      path,
      fileName,
      dirPath,
      language: file?.language ?? inferLanguage(path),
      moduleKey: file?.moduleKey ?? (dirPath || "(root)"),
      lane,
      viaEdgeKind,
      viaPath: extra?.viaPath,
      sampleCallsite: extra?.sampleCallsite,
      evidence: extra?.evidence,
      coChangePct: extra?.coChangePct ?? coTop?.confidencePct,
      coChangeCount: extra?.coChangeCount ?? coTop?.coChangeCount,
      exportedSymbols: file?.exportedSymbols ?? [],
      signatureSkeleton: file?.signatureSkeleton ?? "",
      approxTokens: file?.approxTokens ?? 400,
      signatureTokens: file?.signatureTokens ?? 80,
      isTest,
      isDirty,
      isUncovered,
      verifyStatus,
      diagErrorCount: overlays.diagCountByPath?.get(path) ?? 0,
      rookState,
      guardrail: graph.guardrailsByPath.get(path) ?? file?.guardrail ?? null,
      inboundCount: (graph.callersByPath.get(path) ?? []).length,
      outboundCount: (graph.depsByPath.get(path) ?? []).length,
    };
  };

  const validAnchors = anchorPaths.filter((p) => graph.nodeByPath.has(p));
  for (const path of validAnchors.slice(0, limitPerLane)) {
    if (visited.has(path)) continue;
    visited.set(path, 0);
    lanes[0].push(makeNode(path, 0, "anchor"));
  }

  // BFS Upstream (-1 then -2)
  const upstreamFrontier1: string[] = [];
  for (const anchor of validAnchors) {
    for (const rel of graph.callersByPath.get(anchor) ?? []) {
      if (visited.has(rel.sourcePath) || lanes[-1].length >= limitPerLane) {
        continue;
      }
      if (mode === "flow" && looksLikeTestPath(rel.sourcePath)) {
        continue;
      }
      const kind = rel.relationKind === "ipc" ? "ipc" : "imports";
      visited.set(rel.sourcePath, -1);
      lanes[-1].push(
        makeNode(rel.sourcePath, -1, kind, {
          viaPath: anchor,
          sampleCallsite: rel.sourceLine
            ? `${rel.sourcePath}:${rel.sourceLine}`
            : rel.sourcePath,
          evidence: rel.evidence,
        }),
      );
      upstreamFrontier1.push(rel.sourcePath);
    }

    if (mode === "heat") {
      // Reserve upstream lane strictly for callers; co-change partners belong with downstream ripples (+1).
    }
  }

  for (const hop1 of upstreamFrontier1) {
    for (const rel of graph.callersByPath.get(hop1) ?? []) {
      if (visited.has(rel.sourcePath) || lanes[-2].length >= limitPerLane) {
        continue;
      }
      if (mode === "flow" && looksLikeTestPath(rel.sourcePath)) {
        continue;
      }
      visited.set(rel.sourcePath, -2);
      lanes[-2].push(
        makeNode(
          rel.sourcePath,
          -2,
          rel.relationKind === "ipc" ? "ipc" : "imports",
          {
            viaPath: hop1,
            sampleCallsite: rel.sourceLine
              ? `${rel.sourcePath}:${rel.sourceLine}`
              : rel.sourcePath,
            evidence: rel.evidence,
          },
        ),
      );
    }
  }

  // BFS Downstream (+1 deps/co-changes, +2 tests & 2-hop sinks)
  const downstreamFrontier1: string[] = [];
  for (const anchor of validAnchors) {
    for (const rel of graph.depsByPath.get(anchor) ?? []) {
      if (visited.has(rel.targetPath) || lanes[1].length >= limitPerLane) {
        continue;
      }
      visited.set(rel.targetPath, 1);
      lanes[1].push(
        makeNode(
          rel.targetPath,
          1,
          rel.relationKind === "ipc" ? "ipc" : "imports",
          {
            viaPath: anchor,
            sampleCallsite: rel.sourceLine
              ? `${anchor}:${rel.sourceLine}`
              : anchor,
            evidence: rel.evidence,
          },
        ),
      );
      downstreamFrontier1.push(rel.targetPath);
    }

    if (mode === "heat") {
      for (const co of graph.coChangesByPath.get(anchor) ?? []) {
        if (visited.has(co.partnerPath) || lanes[1].length >= limitPerLane) {
          continue;
        }
        visited.set(co.partnerPath, 1);
        lanes[1].push(
          makeNode(co.partnerPath, 1, "cochange", {
            viaPath: anchor,
            evidence: `${co.confidencePct}% co-changed across ${co.coChangeCount} commits`,
            coChangePct: co.confidencePct,
            coChangeCount: co.coChangeCount,
          }),
        );
      }
    }

    for (const testRel of graph.testsByPath.get(anchor) ?? []) {
      if (testRel.targetPath === anchor || visited.has(testRel.targetPath)) {
        continue;
      }
      if (lanes[2].length >= limitPerLane) break;
      visited.set(testRel.targetPath, 2);
      lanes[2].push(
        makeNode(testRel.targetPath, 2, "tests", {
          viaPath: anchor,
          evidence: testRel.evidence,
        }),
      );
    }
  }

  for (const hop1 of downstreamFrontier1) {
    for (const rel of graph.depsByPath.get(hop1) ?? []) {
      if (visited.has(rel.targetPath) || lanes[2].length >= limitPerLane) {
        continue;
      }
      visited.set(rel.targetPath, 2);
      lanes[2].push(
        makeNode(
          rel.targetPath,
          2,
          rel.relationKind === "ipc" ? "ipc" : "imports",
          {
            viaPath: hop1,
            sampleCallsite: rel.sourceLine ? `${hop1}:${rel.sourceLine}` : hop1,
            evidence: rel.evidence,
          },
        ),
      );
    }
    for (const testRel of graph.testsByPath.get(hop1) ?? []) {
      if (visited.has(testRel.targetPath) || lanes[2].length >= limitPerLane) {
        continue;
      }
      visited.set(testRel.targetPath, 2);
      lanes[2].push(
        makeNode(testRel.targetPath, 2, "tests", {
          viaPath: hop1,
          evidence: testRel.evidence,
        }),
      );
    }
  }

  const scoreForMode = (node: CausalNode): number => {
    let score = 0;
    if (node.rookState === "blindspot") score += 400;
    if (node.guardrail) score += 80;
    if (mode === "blast") {
      if (node.isDirty) score += 200;
      if (node.isUncovered) score += 160;
      if (node.verifyStatus === "failed" || node.verifyStatus === "stale") {
        score += 140;
      }
    } else if (mode === "heat") {
      score += (node.coChangePct ?? 0) * 3 + (node.coChangeCount ?? 0) * 10;
    } else if (mode === "health") {
      if (node.verifyStatus === "failed") score += 300;
      score += node.diagErrorCount * 90;
    } else if (mode === "flow") {
      if (node.viaEdgeKind === "ipc") score += 150;
    }
    score += Math.min(40, node.inboundCount + node.outboundCount);
    return score;
  };

  for (const laneIdx of [-2, -1, 0, 1, 2] as const) {
    lanes[laneIdx].sort(
      (a, b) =>
        scoreForMode(b) - scoreForMode(a) || a.path.localeCompare(b.path),
    );
  }

  return lanes;
}

/** Auto-pick an ergonomic default Rook compiler plan (Full anchors, Sig 1-hop/blindspots). */
export function defaultCompilerPlan(
  lanes: CausalLanes,
  maxTokens = COMPILER_MAX_TOKENS,
): Record<string, CompilerFidelity> {
  const plan: Record<string, CompilerFidelity> = {};
  let tokens = 0;

  for (const node of lanes[0]) {
    const cost = node.approxTokens || 400;
    if (tokens + cost <= maxTokens * 0.65) {
      plan[node.path] = "full";
      tokens += cost;
    } else {
      plan[node.path] = "sig";
      tokens += node.signatureTokens || 80;
    }
  }

  for (const laneIdx of [-1, 1, 2] as const) {
    for (const node of lanes[laneIdx]) {
      if (plan[node.path]) continue;
      if (
        laneIdx === 2 &&
        node.viaEdgeKind !== "tests" &&
        node.rookState !== "blindspot"
      ) {
        continue;
      }
      const sigCost = node.signatureTokens || 80;
      if (tokens + sigCost <= maxTokens) {
        plan[node.path] = "sig";
        tokens += sigCost;
      }
    }
  }

  return plan;
}

/** Calculate token usage and counts across the active compiler plan. */
export function estimateCompilerBudget(
  plan: Record<string, CompilerFidelity>,
  nodeByPath: Map<string, SystemFileNode>,
  guardrailsByPath: Map<string, ContextAnnotationRecord>,
  maxTokens = COMPILER_MAX_TOKENS,
): CompilerBudgetSummary {
  let usedTokens = 0;
  let fullCount = 0;
  let sigCount = 0;
  let guardrailCount = 0;

  for (const [path, fidelity] of Object.entries(plan)) {
    if (fidelity === "off") continue;
    const node = nodeByPath.get(path);
    if (guardrailsByPath.has(path)) {
      guardrailCount += 1;
      usedTokens += 28;
    }
    if (fidelity === "full") {
      fullCount += 1;
      usedTokens += node?.approxTokens ?? 400;
    } else if (fidelity === "sig") {
      sigCount += 1;
      usedTokens += node?.signatureTokens ?? 80;
    }
  }

  return {
    usedTokens,
    maxTokens,
    fullCount,
    sigCount,
    guardrailCount,
    overBudget: usedTokens > maxTokens,
  };
}
