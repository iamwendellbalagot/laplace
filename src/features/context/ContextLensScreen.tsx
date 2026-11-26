import { useEffect, useMemo, useRef, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  EditorDiagnostic,
  ExecutionRecord,
  GitStatus,
  ProjectSummary,
  RecommendedCheck,
  RookContextChip,
  RookMode,
  SystemContextSnapshot,
  WorkspaceImpactReport,
} from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import {
  buildCausalGraph,
  buildCausalOverlays,
  COMPILER_MAX_TOKENS,
  computeCausalLanes,
  computeRookBlindspots,
  defaultCompilerPlan,
  estimateCompilerBudget,
  type CausalLaneIndex,
  type CausalNode,
  type CompilerFidelity,
  type LensMode,
} from "./causal-graph";
import { buildBlindspotChip, compileCausalContextChip } from "./context-bundle";

export interface ReturnSourceAnchor {
  filePath: string;
  line: number;
  column?: number;
}

const LANE_HEADERS: { index: CausalLaneIndex; title: string; hint: string }[] =
  [
    { index: -2, title: "← 2 hops", hint: "Entry" },
    { index: -1, title: "← 1 hop", hint: "Callers" },
    { index: 0, title: "● Anchor", hint: "Focus" },
    { index: 1, title: "1 hop →", hint: "Deps & co-change" },
    { index: 2, title: "2 hops →", hint: "Tests & sinks" },
  ];

const LENS_TABS: { id: LensMode; key: string; label: string; title: string }[] =
  [
    {
      id: "blast",
      key: "1",
      label: "Blast",
      title: "Uncommitted changes, affected callers & test coverage gaps",
    },
    {
      id: "heat",
      key: "2",
      label: "Heat",
      title: "Hidden Git co-change coupling without static imports",
    },
    {
      id: "health",
      key: "3",
      label: "Health",
      title: "Verify check status & editor diagnostics overlaid on topology",
    },
    {
      id: "flow",
      key: "4",
      label: "Flow",
      title: "Execution & IPC boundary spine (TS ↔ Rust)",
    },
  ];

function formatTokens(tokens: number): string {
  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(1)}k`;
  }
  return `${tokens}`;
}

export function ContextLensScreen({
  service,
  project,
  initialFocusPath,
  returnAnchor,
  syncVersion,
  gitStatus,
  executions = [],
  diagnostics = [],
  activeDocumentPath,
  openDocumentContents = {},
  workspaceTrusted = false,
  onRunCheck,
  onReturnToSource,
  onJumpToLocation,
  onAttachToRook,
}: {
  service: AppService;
  project: ProjectSummary;
  initialFocusPath?: string;
  returnAnchor?: ReturnSourceAnchor | null;
  syncVersion: number;
  gitStatus?: GitStatus;
  executions?: ExecutionRecord[];
  diagnostics?: EditorDiagnostic[];
  activeDocumentPath?: string;
  openDocumentContents?: Record<string, string>;
  workspaceTrusted?: boolean;
  onRunCheck?: (
    program: string,
    args: string[],
    recipeName?: string,
  ) => Promise<void> | void;
  onReturnToSource: () => void;
  onJumpToLocation: (
    relativePath: string,
    line: number,
    column?: number,
  ) => void;
  onAttachToRook: (chip: RookContextChip, mode?: RookMode) => void;
}) {
  const [snapshot, setSnapshot] = useState<SystemContextSnapshot | null>(null);
  const [impactReport, setImpactReport] =
    useState<WorkspaceImpactReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [refreshTick, setRefreshTick] = useState(0);

  const dirtyPaths = useMemo(
    () => (gitStatus?.files ?? []).map((f) => f.path),
    [gitStatus?.files],
  );

  const [mode, setMode] = useState<LensMode>(() =>
    dirtyPaths.length > 0 ? "blast" : "flow",
  );
  const [anchorOverride, setAnchorOverride] = useState<string | null>(null);
  const [anchorScope, setAnchorScope] = useState<"auto" | "dirty" | "rook">(
    "auto",
  );
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [query, setQuery] = useState("");
  const [compilerPlan, setCompilerPlan] = useState<
    Record<string, CompilerFidelity>
  >({});
  const [compilingMode, setCompilingMode] = useState<RookMode | null>(null);
  const [guardrailDraft, setGuardrailDraft] = useState("");
  const [editingGuardrail, setEditingGuardrail] = useState(false);
  const [savingGuardrail, setSavingGuardrail] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Live Rook read/edit telemetry from Rook store
  const rookMessages = useRookStore((s) => s.messages);
  const { rookReadPaths, rookEditedPaths } = useMemo(() => {
    const reads = new Set<string>();
    const edits = new Set<string>();
    for (const msg of rookMessages) {
      for (const path of msg.readFiles ?? []) reads.add(path);
      for (const path of msg.touchedFiles ?? []) edits.add(path);
    }
    return {
      rookReadPaths: Array.from(reads),
      rookEditedPaths: Array.from(edits),
    };
  }, [rookMessages]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    void Promise.all([
      service.getSystemContext(project.id),
      dirtyPaths.length > 0
        ? service
            .getWorkspaceImpactReport(project.id, dirtyPaths)
            .catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([ctx, impact]) => {
        if (cancelled) return;
        setSnapshot(ctx);
        setImpactReport(impact);
      })
      .catch((failure) => {
        if (!cancelled) {
          setError(
            failure instanceof Error
              ? failure.message
              : "Causal Radar could not index this workspace.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [service, project.id, syncVersion, refreshTick, dirtyPaths.join("|")]);

  const graph = useMemo(
    () => (snapshot ? buildCausalGraph(snapshot) : null),
    [snapshot],
  );

  const overlays = useMemo(() => {
    if (!graph) return {};
    return buildCausalOverlays(graph, {
      gitStatus,
      executions,
      diagnosticsPath: activeDocumentPath,
      diagnostics,
      rookReadPaths,
      rookEditedPaths,
    });
  }, [
    graph,
    gitStatus,
    executions,
    activeDocumentPath,
    diagnostics,
    rookReadPaths,
    rookEditedPaths,
  ]);

  const anchorPaths = useMemo(() => {
    if (!graph) return [];
    const available = (p: string) => graph.nodeByPath.has(p);

    if (anchorOverride && available(anchorOverride)) {
      return [anchorOverride];
    }
    if (anchorScope === "dirty") {
      const validDirty = dirtyPaths.filter(available);
      if (validDirty.length > 0) return validDirty.slice(0, 6);
    }
    if (anchorScope === "rook") {
      const validEdited = rookEditedPaths.filter(available);
      if (validEdited.length > 0) return validEdited.slice(0, 6);
    }
    if (mode === "blast" && dirtyPaths.some(available) && !initialFocusPath) {
      return dirtyPaths.filter(available).slice(0, 6);
    }
    if (initialFocusPath && available(initialFocusPath)) {
      return [initialFocusPath];
    }
    if (activeDocumentPath && available(activeDocumentPath)) {
      return [activeDocumentPath];
    }
    if (dirtyPaths.some(available)) {
      return dirtyPaths.filter(available).slice(0, 6);
    }
    // Fallback to highest-degree source file
    const ranked = Array.from(graph.nodeByPath.values())
      .filter((n) => !n.isTest)
      .sort((a, b) => {
        const degA =
          (graph.callersByPath.get(a.path)?.length ?? 0) +
          (graph.depsByPath.get(a.path)?.length ?? 0);
        const degB =
          (graph.callersByPath.get(b.path)?.length ?? 0) +
          (graph.depsByPath.get(b.path)?.length ?? 0);
        return degB - degA || a.path.localeCompare(b.path);
      });
    return ranked[0] ? [ranked[0].path] : [];
  }, [
    graph,
    anchorOverride,
    anchorScope,
    mode,
    dirtyPaths,
    rookEditedPaths,
    initialFocusPath,
    activeDocumentPath,
  ]);

  const lanes = useMemo(() => {
    if (!graph) {
      return { [-2]: [], [-1]: [], 0: [], 1: [], 2: [] };
    }
    return computeCausalLanes(graph, anchorPaths, mode, overlays);
  }, [graph, anchorPaths, mode, overlays]);

  // Seed default compiler plan when anchors or mode produce a new slice
  useEffect(() => {
    if (!graph) return;
    setCompilerPlan(defaultCompilerPlan(lanes, COMPILER_MAX_TOKENS));
    setSelectedPath((current) => {
      if (current && graph.nodeByPath.has(current)) return current;
      return anchorPaths[0] ?? "";
    });
  }, [graph, anchorPaths.join("|"), mode]);

  const blindspots = useMemo(() => {
    if (!graph) return [];
    return computeRookBlindspots(
      graph,
      new Set(rookReadPaths),
      new Set(rookEditedPaths),
    );
  }, [graph, rookReadPaths, rookEditedPaths]);

  const budget = useMemo(() => {
    if (!graph) {
      return {
        usedTokens: 0,
        maxTokens: COMPILER_MAX_TOKENS,
        fullCount: 0,
        sigCount: 0,
        guardrailCount: 0,
        overBudget: false,
      };
    }
    return estimateCompilerBudget(
      compilerPlan,
      graph.nodeByPath,
      graph.guardrailsByPath,
      COMPILER_MAX_TOKENS,
    );
  }, [compilerPlan, graph]);

  const allNodesInLanes = useMemo(
    () => [...lanes[-2], ...lanes[-1], ...lanes[0], ...lanes[1], ...lanes[2]],
    [lanes],
  );

  const focusedNode: CausalNode | undefined = useMemo(() => {
    const inRail = allNodesInLanes.find((n) => n.path === selectedPath);
    if (inRail) return inRail;
    return lanes[0][0] ?? allNodesInLanes[0];
  }, [allNodesInLanes, lanes, selectedPath]);

  useEffect(() => {
    setEditingGuardrail(false);
    setGuardrailDraft(focusedNode?.guardrail?.summary ?? "");
  }, [focusedNode?.path, focusedNode?.guardrail?.summary]);

  // Search quick-pivot matches across all indexed files & symbols
  const searchMatches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle || !graph) return [];
    return Array.from(graph.nodeByPath.values())
      .filter(
        (n) =>
          n.path.toLowerCase().includes(needle) ||
          n.exportedSymbols.some((s) => s.toLowerCase().includes(needle)) ||
          (n.guardrail?.summary.toLowerCase().includes(needle) ?? false),
      )
      .slice(0, 8);
  }, [graph, query]);

  // Keyboard shortcuts for fast CLI navigation
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (event.key === "/" && !inInput) {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (inInput) return;

      if (event.key === "1") setMode("blast");
      else if (event.key === "2") setMode("heat");
      else if (event.key === "3") setMode("health");
      else if (event.key === "4") setMode("flow");
      else if (focusedNode) {
        if (event.key === "f") setFidelity(focusedNode.path, "full");
        else if (event.key === "s") setFidelity(focusedNode.path, "sig");
        else if (event.key === "x") setFidelity(focusedNode.path, "off");
        else if (event.key === "h" || event.key === "ArrowLeft") {
          const prevLane = Math.max(
            -2,
            focusedNode.lane - 1,
          ) as CausalLaneIndex;
          const next = lanes[prevLane][0];
          if (next) setSelectedPath(next.path);
        } else if (event.key === "l" || event.key === "ArrowRight") {
          const nextLane = Math.min(2, focusedNode.lane + 1) as CausalLaneIndex;
          const next = lanes[nextLane][0];
          if (next) setSelectedPath(next.path);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusedNode, lanes]);

  function setFidelity(filePath: string, next: CompilerFidelity) {
    setCompilerPlan((prev) => ({ ...prev, [filePath]: next }));
  }

  function pivotTo(filePath: string) {
    setAnchorOverride(filePath);
    setSelectedPath(filePath);
    setQuery("");
  }

  async function handleCompileToRook(targetMode: RookMode) {
    if (!graph) return;
    setCompilingMode(targetMode);
    setError(undefined);
    try {
      const fullPaths = Object.entries(compilerPlan)
        .filter(([, fid]) => fid === "full")
        .map(([path]) => path);
      const fullContentsByPath: Record<string, string> = {};
      await Promise.all(
        fullPaths.map(async (path) => {
          if (openDocumentContents[path] !== undefined) {
            fullContentsByPath[path] = openDocumentContents[path];
            return;
          }
          try {
            const read = await service.readProjectFile(project.id, path);
            if (read.kind === "text" && typeof read.content === "string") {
              fullContentsByPath[path] = read.content;
            }
          } catch {
            // Fall back to skeleton inside compileCausalContextChip
          }
        }),
      );
      const chip = compileCausalContextChip({
        mode,
        anchors: anchorPaths,
        plan: compilerPlan,
        lanes,
        nodeByPath: graph.nodeByPath,
        guardrailsByPath: graph.guardrailsByPath,
        fullContentsByPath,
      });
      onAttachToRook(chip, targetMode);
    } finally {
      setCompilingMode(null);
    }
  }

  function handleFeedBlindspots() {
    if (!graph || blindspots.length === 0) return;
    onAttachToRook(
      buildBlindspotChip(blindspots, graph.nodeByPath),
      rookEditedPaths.length > 0 ? "build" : "ask",
    );
  }

  async function handleSaveGuardrail() {
    if (!focusedNode || !guardrailDraft.trim()) return;
    setSavingGuardrail(true);
    setError(undefined);
    try {
      await service.saveContextAnnotation(
        project.id,
        "file",
        focusedNode.path,
        guardrailDraft.trim(),
      );
      setEditingGuardrail(false);
      setRefreshTick((n) => n + 1);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Guardrail could not be pinned.",
      );
    } finally {
      setSavingGuardrail(false);
    }
  }

  async function handleDeleteGuardrail() {
    if (!focusedNode) return;
    setSavingGuardrail(true);
    try {
      await service.deleteContextAnnotation(
        project.id,
        "file",
        focusedNode.path,
      );
      setEditingGuardrail(false);
      setGuardrailDraft("");
      setRefreshTick((n) => n + 1);
    } finally {
      setSavingGuardrail(false);
    }
  }

  const focusedCoChanges = useMemo(() => {
    if (!graph || !focusedNode) return [];
    return graph.coChangesByPath.get(focusedNode.path) ?? [];
  }, [graph, focusedNode]);

  const focusedTests = useMemo(() => {
    if (!graph || !focusedNode) return [];
    return graph.testsByPath.get(focusedNode.path) ?? [];
  }, [graph, focusedNode]);

  const relevantRecommendedCheck: RecommendedCheck | undefined = useMemo(() => {
    if (!impactReport?.recommendedChecks.length) return undefined;
    return (
      impactReport.recommendedChecks.find(
        (c) => !c.isFresh || c.latestStatus === "failed",
      ) ?? impactReport.recommendedChecks[0]
    );
  }, [impactReport]);

  const pct = Math.min(
    100,
    Math.round((budget.usedTokens / Math.max(1, budget.maxTokens)) * 100),
  );

  return (
    <section
      className="content-page context-lens-page causal-radar-page"
      aria-labelledby="screen-title"
    >
      {/* Top CLI Command Bar */}
      <header className="causal-command-bar">
        <div className="causal-brand-group">
          <h1 id="screen-title" className="causal-title">
            Causal Radar
          </h1>
          <div
            className="causal-lens-tabs"
            role="tablist"
            aria-label="Radar telemetry lens"
          >
            {LENS_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={mode === tab.id}
                className={`causal-lens-tab${mode === tab.id ? " is-active" : ""}`}
                title={`${tab.title} (hotkey ${tab.key})`}
                onClick={() => setMode(tab.id)}
              >
                <span className="causal-hotkey">{tab.key}</span>
                <span>{tab.label}</span>
                {tab.id === "blast" && dirtyPaths.length > 0 && (
                  <span className="causal-tab-count">{dirtyPaths.length}</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="causal-pivot-wrap">
          <kbd className="causal-search-kbd" aria-hidden="true">
            /
          </kbd>
          <input
            ref={searchInputRef}
            type="search"
            className="causal-pivot-input mono"
            aria-label="Pivot anchor by file, symbol, or guardrail"
            placeholder="Pivot file or symbol…"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && searchMatches[0]) {
                pivotTo(searchMatches[0].path);
              }
            }}
          />
          {searchMatches.length > 0 && (
            <div className="causal-pivot-popover" role="listbox">
              {searchMatches.map((item) => (
                <button
                  key={item.path}
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="causal-pivot-option"
                  onClick={() => pivotTo(item.path)}
                >
                  <span className="mono truncate">{item.path}</span>
                  <span className="causal-pivot-meta">
                    {item.exportedSymbols[0] ?? item.language}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="causal-quick-anchors">
          {dirtyPaths.length > 0 && (
            <button
              type="button"
              className={`causal-chip-btn${anchorOverride === null && anchorScope === "dirty" ? " is-active" : ""}`}
              onClick={() => {
                setAnchorOverride(null);
                setAnchorScope("dirty");
                setMode("blast");
              }}
            >
              Dirty ({dirtyPaths.length})
            </button>
          )}
          {rookEditedPaths.length > 0 && (
            <button
              type="button"
              className={`causal-chip-btn${anchorOverride === null && anchorScope === "rook" ? " is-active" : ""}`}
              onClick={() => {
                setAnchorOverride(null);
                setAnchorScope("rook");
              }}
            >
              Rook Edits ({rookEditedPaths.length})
            </button>
          )}
          {loading ? (
            <button
              type="button"
              className="button button-quiet causal-mini-btn"
              onClick={() =>
                void service.cancelContextIndex(project.id).catch(() => false)
              }
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              className="button button-quiet causal-mini-btn"
              onClick={() => setRefreshTick((n) => n + 1)}
              title="Re-index workspace imports, IPC edges, signatures, and git co-change"
            >
              Re-index
            </button>
          )}
          <button
            type="button"
            className="button button-quiet causal-mini-btn"
            onClick={onReturnToSource}
          >
            {returnAnchor
              ? `↩ ${returnAnchor.filePath.split("/").at(-1)}:${returnAnchor.line}`
              : "↩ Editor"}
          </button>
        </div>
      </header>

      {/* Rook Context Compiler + Budget Strip */}
      <div className="compiler-bar">
        <div className="compiler-budget">
          <div className="compiler-budget-meta mono">
            <span className="compiler-budget-label">Rook Compiler</span>
            <strong className={budget.overBudget ? "is-over" : "is-ok"}>
              {formatTokens(budget.usedTokens)} /{" "}
              {formatTokens(budget.maxTokens)} tok
            </strong>
            <span className="inspector-muted">
              · {budget.fullCount} Full · {budget.sigCount} Sig
              {budget.guardrailCount > 0
                ? ` · ${budget.guardrailCount} Guardrail${budget.guardrailCount === 1 ? "" : "s"}`
                : ""}
            </span>
          </div>
          <div className="compiler-meter" aria-hidden="true">
            <div
              className={`compiler-meter-fill${budget.overBudget ? " is-over" : ""}`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        <div className="compiler-actions">
          <button
            type="button"
            className="button button-quiet causal-mini-btn"
            disabled={!graph}
            onClick={() =>
              setCompilerPlan(defaultCompilerPlan(lanes, COMPILER_MAX_TOKENS))
            }
            title="Auto-select Anchor Full and 1-hop neighbors as Sig"
          >
            Auto-scope
          </button>
          <button
            type="button"
            className="button button-quiet causal-mini-btn"
            onClick={() => setCompilerPlan({})}
          >
            Clear
          </button>
          <button
            type="button"
            className="button button-quiet causal-mini-btn"
            disabled={
              compilingMode !== null ||
              (budget.fullCount === 0 && budget.sigCount === 0)
            }
            onClick={() => void handleCompileToRook("ask")}
          >
            {compilingMode === "ask" ? "Compiling…" : "Compile → Rook Ask"}
          </button>
          <button
            type="button"
            className="button button-primary causal-mini-btn anime-cta-chamfer"
            disabled={
              compilingMode !== null ||
              (budget.fullCount === 0 && budget.sigCount === 0)
            }
            onClick={() => void handleCompileToRook("build")}
          >
            {compilingMode === "build" ? "Compiling…" : "Compile → Rook Build"}
          </button>
        </div>
      </div>

      {/* Live AI Blindspot Banner */}
      {blindspots.length > 0 && (
        <div className="blindspot-banner" role="status">
          <div className="blindspot-text">
            <span className="blindspot-dot" aria-hidden="true" />
            <strong>
              Rook Blindspot: {blindspots.length} impacted caller
              {blindspots.length === 1 ? "" : "s"}/test
              {blindspots.length === 1 ? "" : "s"} unread
            </strong>
            <span className="mono inspector-muted truncate">
              {blindspots
                .slice(0, 3)
                .map((b) => b.path.split("/").at(-1))
                .join(", ")}
            </span>
          </div>
          <div className="blindspot-actions">
            <button
              type="button"
              className="button button-quiet causal-mini-btn"
              onClick={() => setSelectedPath(blindspots[0].path)}
            >
              Inspect
            </button>
            <button
              type="button"
              className="button button-primary causal-mini-btn anime-cta-chamfer"
              onClick={handleFeedBlindspots}
            >
              Feed blindspots to Rook
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}

      {/* Main 5-Lane Causal Rail */}
      {!snapshot && loading ? (
        <div className="empty-state">
          <h2>Building Causal Radar…</h2>
          <p>
            Indexing imports, TS↔Rust IPC edges, signature skeletons, and Git
            co-change history for {project.name}.
          </p>
        </div>
      ) : snapshot && (!graph || graph.nodeByPath.size === 0) ? (
        <div className="empty-state">
          <h2>No indexable source files</h2>
          <p>No supported source files were found in {project.name}.</p>
        </div>
      ) : (
        <>
          <div
            className="causal-rail-grid"
            role="region"
            aria-label="5-lane causal dependency rail"
          >
            {LANE_HEADERS.map((col) => {
              const items = lanes[col.index];
              const isAnchorCol = col.index === 0;
              return (
                <section
                  key={col.index}
                  className={`causal-lane${isAnchorCol ? " is-anchor-lane" : ""}`}
                  aria-label={`${col.title} ${col.hint}`}
                >
                  <header className="causal-lane-head">
                    <span className="causal-lane-title mono">{col.title}</span>
                    <span className="causal-lane-hint">{col.hint}</span>
                    <span className="causal-lane-count mono">
                      {items.length}
                    </span>
                  </header>

                  <div className="causal-lane-body">
                    {items.length === 0 ? (
                      <div className="causal-lane-empty">
                        {col.index === 0 ? "Pick a file via / Pivot" : "—"}
                      </div>
                    ) : (
                      items.map((node) => {
                        const fidelity: CompilerFidelity =
                          compilerPlan[node.path] ?? "off";
                        const isSelected = focusedNode?.path === node.path;
                        const tokCost =
                          fidelity === "full"
                            ? node.approxTokens
                            : fidelity === "sig"
                              ? node.signatureTokens
                              : 0;
                        return (
                          <article
                            key={node.path}
                            className={`causal-node-card${isSelected ? " is-selected" : ""}${node.isDirty ? " is-dirty" : ""}${node.rookState === "blindspot" ? " is-blindspot" : ""}`}
                            onClick={() => setSelectedPath(node.path)}
                          >
                            <div className="causal-node-top">
                              <button
                                type="button"
                                className="causal-node-name mono"
                                title={node.path}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedPath(node.path);
                                }}
                                onDoubleClick={() =>
                                  onJumpToLocation(node.path, 1, 1)
                                }
                              >
                                {node.fileName}
                              </button>
                              <div
                                className="causal-fidelity-group"
                                role="group"
                                aria-label={`Rook context fidelity for ${node.fileName}`}
                              >
                                {(
                                  [
                                    [
                                      "full",
                                      "F",
                                      `Full (~${node.approxTokens} tok)`,
                                    ],
                                    [
                                      "sig",
                                      "S",
                                      `Signature only (~${node.signatureTokens} tok)`,
                                    ],
                                    ["off", "·", "Excluded"],
                                  ] as const
                                ).map(([val, shortLabel, tip]) => (
                                  <button
                                    key={val}
                                    type="button"
                                    className={`causal-fid-btn${fidelity === val ? ` is-active is-${val}` : ""}`}
                                    title={tip}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setFidelity(node.path, val);
                                    }}
                                  >
                                    {shortLabel}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="causal-node-sub mono truncate">
                              {node.dirPath || "(root)"}
                              {tokCost > 0
                                ? ` · ${formatTokens(tokCost)}t`
                                : ""}
                            </div>

                            <div className="causal-node-badges">
                              {node.viaEdgeKind === "ipc" && (
                                <span className="radar-pill is-cyan">IPC</span>
                              )}
                              {node.viaEdgeKind === "cochange" &&
                                node.coChangePct !== undefined && (
                                  <span className="radar-pill is-brass">
                                    ~{node.coChangePct}%
                                  </span>
                                )}
                              {node.isTest && (
                                <span className="radar-pill">TEST</span>
                              )}
                              {node.isDirty && (
                                <span className="radar-pill is-amber">MOD</span>
                              )}
                              {node.isUncovered && (
                                <span className="radar-pill is-red">
                                  NO TEST
                                </span>
                              )}
                              {node.verifyStatus === "failed" && (
                                <span className="radar-pill is-red">FAIL</span>
                              )}
                              {node.verifyStatus === "passed" && (
                                <span className="radar-pill is-green">
                                  PASS
                                </span>
                              )}
                              {node.rookState === "read" && (
                                <span className="radar-pill is-cyan">READ</span>
                              )}
                              {node.rookState === "edited" && (
                                <span className="radar-pill is-green">
                                  EDITED
                                </span>
                              )}
                              {node.rookState === "blindspot" && (
                                <span className="radar-pill is-amber">
                                  BLIND
                                </span>
                              )}
                              {node.guardrail && (
                                <span
                                  className="radar-pill is-brass"
                                  title={node.guardrail.summary}
                                >
                                  ⚑ INV
                                </span>
                              )}
                            </div>

                            <div className="causal-node-actions">
                              {!isAnchorCol && (
                                <button
                                  type="button"
                                  className="causal-inline-btn"
                                  title="Pivot Causal Radar onto this file"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    pivotTo(node.path);
                                  }}
                                >
                                  ◎ Pivot
                                </button>
                              )}
                              <button
                                type="button"
                                className="causal-inline-btn"
                                title="Open in Editor"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onJumpToLocation(node.path, 1, 1);
                                }}
                              >
                                ↗ Open
                              </button>
                            </div>
                          </article>
                        );
                      })
                    )}
                  </div>
                </section>
              );
            })}
          </div>

          {/* Focused Node CLI Inspector + Guardrail Strip */}
          {focusedNode && (
            <section
              className="causal-inspector-strip"
              aria-label="Focused node contract and guardrails"
            >
              <div className="causal-inspector-col">
                <div className="causal-inspector-head">
                  <span className="eyebrow">Contract surface</span>
                  <span className="mono inspector-muted">
                    {focusedNode.path} · full ~{focusedNode.approxTokens}t vs
                    sig ~{focusedNode.signatureTokens}t
                  </span>
                </div>
                {focusedNode.evidence && (
                  <p className="causal-evidence mono">
                    ↳ {focusedNode.sampleCallsite ?? focusedNode.path} —{" "}
                    {focusedNode.evidence}
                  </p>
                )}
                <pre className="causal-skeleton-pre mono">
                  {focusedNode.signatureSkeleton ||
                    "// No exported signatures extracted"}
                </pre>
              </div>

              <div className="causal-inspector-col">
                <div className="causal-inspector-head">
                  <span className="eyebrow">Executable Guardrail</span>
                  {focusedNode.guardrail?.stale && (
                    <span className="radar-pill is-amber">Stale</span>
                  )}
                </div>
                {editingGuardrail ? (
                  <div className="causal-guardrail-form">
                    <input
                      type="text"
                      className="causal-guardrail-input mono"
                      value={guardrailDraft}
                      placeholder="1-line invariant auto-injected into Rook (e.g. Never bypass validatePath)…"
                      onChange={(e) => setGuardrailDraft(e.currentTarget.value)}
                    />
                    <button
                      type="button"
                      className="button button-primary causal-mini-btn"
                      disabled={savingGuardrail || !guardrailDraft.trim()}
                      onClick={() => void handleSaveGuardrail()}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="button button-quiet causal-mini-btn"
                      onClick={() => setEditingGuardrail(false)}
                    >
                      Cancel
                    </button>
                    {focusedNode.guardrail && (
                      <button
                        type="button"
                        className="button button-quiet causal-mini-btn"
                        disabled={savingGuardrail}
                        onClick={() => void handleDeleteGuardrail()}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                ) : focusedNode.guardrail ? (
                  <div className="causal-guardrail-active">
                    <span className="mono">
                      ⚑ {focusedNode.guardrail.summary}
                    </span>
                    <button
                      type="button"
                      className="button button-quiet causal-mini-btn"
                      onClick={() => setEditingGuardrail(true)}
                    >
                      Edit
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="button button-quiet causal-mini-btn"
                    onClick={() => setEditingGuardrail(true)}
                  >
                    + Pin architectural guardrail for Rook
                  </button>
                )}

                <div className="causal-sub-row">
                  <div className="causal-sub-box">
                    <span className="eyebrow">
                      Co-changed ({focusedCoChanges.length})
                    </span>
                    {focusedCoChanges.length === 0 ? (
                      <span className="inspector-muted">
                        No strong commit coupling yet
                      </span>
                    ) : (
                      <div className="causal-inline-chips">
                        {focusedCoChanges.slice(0, 4).map((co) => (
                          <button
                            key={co.partnerPath}
                            type="button"
                            className="causal-chip-btn mono"
                            title={`${co.coChangeCount} shared commits`}
                            onClick={() => pivotTo(co.partnerPath)}
                          >
                            {co.partnerPath.split("/").at(-1)} ~
                            {co.confidencePct}%
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="causal-sub-box">
                    <span className="eyebrow">
                      Tests &amp; Verify ({focusedTests.length})
                    </span>
                    <div className="causal-inline-chips">
                      {focusedTests.slice(0, 3).map((rel) => (
                        <button
                          key={rel.id}
                          type="button"
                          className="causal-chip-btn mono"
                          onClick={() => onJumpToLocation(rel.targetPath, 1, 1)}
                        >
                          {rel.targetPath.split("/").at(-1)} ↗
                        </button>
                      ))}
                      {relevantRecommendedCheck && onRunCheck && (
                        <button
                          type="button"
                          className="button button-primary causal-mini-btn"
                          disabled={!workspaceTrusted}
                          title={
                            workspaceTrusted
                              ? `Run ${relevantRecommendedCheck.program} ${relevantRecommendedCheck.args.join(" ")}`
                              : "Trust workspace in Terminal/Settings to run checks"
                          }
                          onClick={() =>
                            void onRunCheck(
                              relevantRecommendedCheck.program,
                              relevantRecommendedCheck.args,
                              relevantRecommendedCheck.recipeName ?? undefined,
                            )
                          }
                        >
                          ▶ Run {relevantRecommendedCheck.label}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
