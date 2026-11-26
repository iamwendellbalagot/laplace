import type {
  ContextAnnotationRecord,
  ContextProvenance,
  ContextRelation,
  FileContextSnapshot,
  RookContextChip,
  SystemFileNode,
  SystemModuleNode,
} from "../../services/contracts";
import type {
  CausalLanes,
  CompilerFidelity,
  LensMode,
  RookBlindspot,
} from "./causal-graph";

export type ProvenanceFilter = "all" | ContextProvenance | "stale";

export function provenanceLabel(provenance: ContextProvenance): string {
  if (provenance === "developer_confirmed") return "Confirmed";
  if (provenance === "inferred") return "Inferred";
  return "Observed";
}

export function filterContextRelations(
  relations: ContextRelation[],
  query: string,
  filter: ProvenanceFilter,
): ContextRelation[] {
  const needle = query.trim().toLowerCase();
  return relations.filter((rel) => {
    if (filter === "stale" && !rel.stale) return false;
    if (filter !== "all" && filter !== "stale" && rel.provenance !== filter) {
      return false;
    }
    if (!needle) return true;
    return (
      rel.sourcePath.toLowerCase().includes(needle) ||
      rel.targetPath.toLowerCase().includes(needle) ||
      rel.relationKind.toLowerCase().includes(needle) ||
      rel.evidence.toLowerCase().includes(needle)
    );
  });
}

/** Compile selected Causal Rail nodes into a signature-compressed, guardrail-aware Rook Context Chip. */
export function compileCausalContextChip(params: {
  mode: LensMode;
  anchors: string[];
  plan: Record<string, CompilerFidelity>;
  lanes: CausalLanes;
  nodeByPath: Map<string, SystemFileNode>;
  guardrailsByPath: Map<string, ContextAnnotationRecord>;
  fullContentsByPath: Record<string, string>;
}): RookContextChip {
  const {
    mode,
    anchors,
    plan,
    lanes,
    nodeByPath,
    guardrailsByPath,
    fullContentsByPath,
  } = params;
  const sections: string[] = [];
  sections.push(
    `[CAUSAL RADAR CONTEXT · LENS=${mode.toUpperCase()} · ANCHORS=${anchors.join(", ") || "none"}]`,
  );

  // 1. Collect Guardrails for all active (Full/Sig) nodes first
  const activePaths = Object.entries(plan)
    .filter(([, fidelity]) => fidelity !== "off")
    .map(([path]) => path);
  const guardrails: string[] = [];
  for (const path of activePaths) {
    const gr = guardrailsByPath.get(path);
    if (gr) {
      guardrails.push(`- ${path}${gr.stale ? " [STALE]" : ""}: ${gr.summary}`);
    }
  }
  if (guardrails.length > 0) {
    sections.push("## Architectural Guardrails (MUST OBEY)", ...guardrails);
  }

  // 2. Causal Topology Summary
  const laneSummary: string[] = [];
  for (const laneIdx of [-2, -1, 0, 1, 2] as const) {
    const items = lanes[laneIdx];
    if (items.length === 0) continue;
    const tag =
      laneIdx === 0
        ? "ANCHOR"
        : laneIdx < 0
          ? `UPSTREAM ${laneIdx}`
          : `DOWNSTREAM +${laneIdx}`;
    const names = items
      .slice(0, 8)
      .map((n) => `${n.path}${plan[n.path] ? `[${plan[n.path]}]` : ""}`)
      .join(", ");
    laneSummary.push(`- ${tag}: ${names}`);
  }
  if (laneSummary.length > 0) {
    sections.push("## Causal Topology", ...laneSummary);
  }

  // 3. Signature Skeletons (Sig tier)
  const sigBlocks: string[] = [];
  for (const [path, fidelity] of Object.entries(plan)) {
    if (fidelity !== "sig") continue;
    const node = nodeByPath.get(path);
    const skeleton = node?.signatureSkeleton?.trim();
    sigBlocks.push(
      `### ${path} [SIGNATURE SKELETON]\n${skeleton || `(${node?.exportedSymbols.join(", ") || "no exports"})`}`,
    );
  }
  if (sigBlocks.length > 0) {
    sections.push("## Contract Surfaces (Signature-Compressed)", ...sigBlocks);
  }

  // 4. Full Source (Full tier)
  const fullBlocks: string[] = [];
  for (const [path, fidelity] of Object.entries(plan)) {
    if (fidelity !== "full") continue;
    const content = fullContentsByPath[path];
    if (content !== undefined) {
      fullBlocks.push(`### ${path} [FULL SOURCE]\n${content.slice(0, 20_000)}`);
    } else {
      const fallback = nodeByPath.get(path)?.signatureSkeleton;
      fullBlocks.push(
        `### ${path} [EXCERPT]\n${fallback || "(source unavailable)"}`,
      );
    }
  }
  if (fullBlocks.length > 0) {
    sections.push("## Full Source Files", ...fullBlocks);
  }

  const primaryAnchor = anchors[0] ?? activePaths[0] ?? "workspace";
  return {
    id: `causal-${mode}-${primaryAnchor}`,
    kind: "context_bundle",
    label: `Radar(${mode}): ${activePaths.length} files`,
    filePath: primaryAnchor,
    content: sections.join("\n\n").slice(0, 56_000),
  };
}

/** Package unread impacted callers/tests discovered by the AI Blindspot Detector for Rook. */
export function buildBlindspotChip(
  blindspots: RookBlindspot[],
  nodeByPath: Map<string, SystemFileNode>,
): RookContextChip {
  const lines = [
    "[ROOK BLINDSPOT CHECK — IMPACTED CALLERS & TESTS NOT YET READ]",
    "Review these impacted contracts before finalizing your edits:",
    "",
  ];
  for (const item of blindspots.slice(0, 10)) {
    const skel = nodeByPath.get(item.path)?.signatureSkeleton;
    lines.push(
      `### ${item.path} (${item.reason}${item.sourceLine ? ` @ L${item.sourceLine}` : ""})`,
    );
    if (skel) {
      lines.push(skel);
    }
    lines.push("");
  }
  return {
    id: `blindspots-${Date.now()}`,
    kind: "context_bundle",
    label: `Blindspots (${blindspots.length} unread)`,
    filePath: blindspots[0]?.path ?? "",
    content: lines.join("\n").slice(0, 32_000),
  };
}

export function buildFileContextBundleChip(
  context: FileContextSnapshot,
  fileContent: string,
): RookContextChip {
  const lines: string[] = [`File: ${context.filePath} (${context.language})`];
  if (context.annotation) {
    lines.push(
      `Developer-confirmed note${context.annotation.stale ? " [STALE]" : ""}: ${context.annotation.summary}`,
    );
  }
  if (context.activeSymbol) {
    lines.push(
      `Active symbol: ${context.activeSymbol.kind} ${context.activeSymbol.name} (line ${context.activeSymbol.line})`,
    );
  }
  if (context.importers.length > 0) {
    lines.push(
      `Observed callers/importers (${context.importers.length}):`,
      ...context.importers
        .slice(0, 12)
        .map(
          (rel) =>
            `- ${rel.sourcePath}${rel.sourceLine ? `:${rel.sourceLine}` : ""}`,
        ),
    );
  }
  if (context.imports.length > 0) {
    lines.push(
      `Observed imports (${context.imports.length}):`,
      ...context.imports.slice(0, 12).map((rel) => `- ${rel.targetPath}`),
    );
  }
  if (context.relatedTests.length > 0) {
    lines.push(
      `Related tests (${context.relatedTests.length}):`,
      ...context.relatedTests
        .slice(0, 8)
        .map(
          (rel) =>
            `- ${rel.targetPath} [${provenanceLabel(rel.provenance)}${rel.stale ? ", Stale" : ""}]`,
        ),
    );
  }
  lines.push("", "--- Active source excerpt ---", fileContent.slice(0, 12_000));
  return {
    id: `ctx-bundle-${context.filePath}`,
    kind: "context_bundle",
    label: `${context.filePath} + callers & tests`,
    filePath: context.filePath,
    content: lines.join("\n").slice(0, 16_000),
    sourceSnapshot: fileContent,
  };
}

export function buildModuleContextChip(
  module: SystemModuleNode,
  relatedEdges: {
    sourceModule: string;
    targetModule: string;
    referenceCount: number;
  }[],
): RookContextChip {
  const lines: string[] = [
    `Module: ${module.key} (${module.fileCount} files)`,
    `Primary file: ${module.primaryFile}`,
  ];
  if (module.annotation) {
    lines.push(
      `Developer-confirmed note${module.annotation.stale ? " [STALE]" : ""}: ${module.annotation.summary}`,
    );
  }
  lines.push("Files:", ...module.files.slice(0, 20).map((path) => `- ${path}`));
  if (relatedEdges.length > 0) {
    lines.push(
      "Observed module dependencies:",
      ...relatedEdges
        .slice(0, 15)
        .map(
          (edge) =>
            `- ${edge.sourceModule} -> ${edge.targetModule} (${edge.referenceCount} import${edge.referenceCount === 1 ? "" : "s"})`,
        ),
    );
  }
  return {
    id: `ctx-mod-${module.key}`,
    kind: "context_bundle",
    label: `Module ${module.key}`,
    filePath: module.primaryFile,
    content: lines.join("\n").slice(0, 16_000),
  };
}
