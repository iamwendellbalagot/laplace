import type {
  EditorDiagnostic,
  QualityCapabilities,
  QualityCategory,
  QualityDecision,
  QualityFinding,
  QualityProvider,
  QualityRun,
} from "../../services/contracts";

export interface QualityFilterState {
  query: string;
  language: string;
  category: string;
  priority: string;
  change: "all" | "new";
  decision: "open" | "ignored" | "all";
}

export const DEFAULT_QUALITY_FILTERS: QualityFilterState = {
  query: "",
  language: "all",
  category: "all",
  priority: "all",
  change: "all",
  decision: "open",
};

export interface QualityGateResult {
  state: "passed" | "failed" | "incomplete";
  headline: string;
  criteria: string[];
  openErrors: number;
  openWarnings: number;
  ignoredCount: number;
}

export interface ExcerptLine {
  lineNumber: number;
  text: string;
  isTarget: boolean;
}

export const AUTOFIX_PROVIDERS = new Set(["biome", "ruff", "eslint"]);

export function findingId(finding: QualityFinding): string {
  if (finding.fingerprint && finding.fingerprint.length > 0) {
    return finding.fingerprint;
  }
  return `${finding.provider}::${finding.path}::${finding.rule}::${finding.message.trim()}`;
}

/** Deterministic key used when muting an entire lint/static rule per project. */
export function ruleDecisionId(provider: string, rule: string): string {
  return `rule::${provider.trim()}::${rule.trim()}`.slice(0, 128);
}

/** Resolves an instance-level decision first, falling back to a project-wide rule mute. */
export function resolveFindingDecision(
  finding: QualityFinding,
  decisions: Map<string, QualityDecision>,
): { decision?: QualityDecision; decisionScope?: "instance" | "rule" } {
  const exact = decisions.get(findingId(finding));
  if (exact) return { decision: exact, decisionScope: "instance" };
  const ruleMatch = decisions.get(
    ruleDecisionId(finding.provider, finding.rule),
  );
  if (ruleMatch) return { decision: ruleMatch, decisionScope: "rule" };
  return {};
}

export function normalizeQualityCategory(
  finding: QualityFinding,
): QualityCategory {
  const raw = finding.category?.toLowerCase();
  if (
    raw === "correctness" ||
    raw === "type" ||
    raw === "maintainability" ||
    raw === "style" ||
    raw === "duplication"
  ) {
    return raw;
  }
  if (finding.provider === "jscpd") return "duplication";
  if (finding.provider === "phpstan") return "type";
  if (finding.provider === "swiftlint") return "style";
  return "correctness";
}

const CATEGORY_ORDER: Record<QualityCategory, number> = {
  correctness: 4,
  type: 4,
  duplication: 2,
  maintainability: 2,
  style: 1,
};

export function compareFindingsPriority(
  a: QualityFinding,
  b: QualityFinding,
): number {
  const aNew = a.change === "introduced" ? 1 : 0;
  const bNew = b.change === "introduced" ? 1 : 0;
  if (aNew !== bNew) return bNew - aNew;

  const aErr = a.priority === "error" ? 1 : 0;
  const bErr = b.priority === "error" ? 1 : 0;
  if (aErr !== bErr) return bErr - aErr;

  const aCat = CATEGORY_ORDER[normalizeQualityCategory(a)];
  const bCat = CATEGORY_ORDER[normalizeQualityCategory(b)];
  if (aCat !== bCat) return bCat - aCat;

  const pathCmp = a.path.localeCompare(b.path);
  return pathCmp !== 0 ? pathCmp : a.line - b.line;
}

export function providerLanguageLookup(
  providers: QualityProvider[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const provider of providers) {
    map.set(provider.id, provider.language);
  }
  return map;
}

export function buildDecisionMap(
  decisions: QualityDecision[],
): Map<string, QualityDecision> {
  const map = new Map<string, QualityDecision>();
  for (const item of decisions) {
    map.set(item.fingerprint, item);
  }
  return map;
}

export function filterQualityFindings(
  findings: QualityFinding[],
  filters: QualityFilterState,
  decisions: Map<string, QualityDecision>,
  providerLanguages: Map<string, string>,
): Array<{
  finding: QualityFinding;
  index: number;
  decision?: QualityDecision;
  decisionScope?: "instance" | "rule";
}> {
  const query = filters.query.trim().toLowerCase();
  const matched: Array<{
    finding: QualityFinding;
    index: number;
    decision?: QualityDecision;
    decisionScope?: "instance" | "rule";
  }> = [];

  for (let index = 0; index < findings.length; index += 1) {
    const finding = findings[index];
    const { decision, decisionScope } = resolveFindingDecision(
      finding,
      decisions,
    );
    const status = decision?.status ?? "open";

    if (filters.decision === "open" && status === "ignored") continue;
    if (filters.decision === "ignored" && status !== "ignored") continue;

    if (filters.change === "new" && finding.change !== "introduced") continue;
    if (filters.priority !== "all" && finding.priority !== filters.priority) {
      continue;
    }
    const category = normalizeQualityCategory(finding);
    if (filters.category !== "all" && category !== filters.category) continue;

    const language = providerLanguages.get(finding.provider) ?? "Unknown";
    if (filters.language !== "all" && language !== filters.language) continue;

    if (
      query &&
      ![
        finding.rule,
        finding.message,
        finding.path,
        finding.provider,
        category,
      ].some((value) => value.toLowerCase().includes(query))
    ) {
      continue;
    }

    matched.push({ finding, index, decision, decisionScope });
  }

  matched.sort((a, b) => compareFindingsPriority(a.finding, b.finding));
  return matched;
}

export function computeQualityGate(input: {
  run?: QualityRun | null;
  capabilities?: QualityCapabilities | null;
  stale: boolean;
  decisions: Map<string, QualityDecision>;
}): QualityGateResult {
  const { run, capabilities, stale, decisions } = input;
  if (!run) {
    return {
      state: "incomplete",
      headline: "No analysis report yet",
      criteria: ["Run available checks to establish a baseline."],
      openErrors: 0,
      openWarnings: 0,
      ignoredCount: 0,
    };
  }

  let openErrors = 0;
  let openWarnings = 0;
  let ignoredCount = 0;
  for (const finding of run.findings) {
    const { decision } = resolveFindingDecision(finding, decisions);
    if (decision?.status === "ignored") {
      ignoredCount += 1;
      continue;
    }
    if (finding.priority === "error") openErrors += 1;
    else openWarnings += 1;
  }

  const criteria: string[] = [];
  const partialCoverage = Boolean(
    run.status !== "completed" ||
      capabilities?.truncated ||
      run.providers.some((p) => !p.available) ||
      run.warnings.length > 0,
  );

  if (stale) {
    criteria.push("Saved project files changed since this report.");
  }
  if (partialCoverage) {
    criteria.push("Coverage is partial or an analyzer failed/was skipped.");
  }
  if (openErrors > 0) {
    criteria.push(`${openErrors} open error-priority finding(s) remain.`);
  }
  if (ignoredCount > 0) {
    criteria.push(
      `${ignoredCount} finding(s) ignored by explicit developer decision.`,
    );
  }

  if (stale || partialCoverage) {
    return {
      state: "incomplete",
      headline: stale
        ? "Results stale — re-analyze saved files"
        : "Incomplete coverage — cannot certify clean",
      criteria,
      openErrors,
      openWarnings,
      ignoredCount,
    };
  }

  if (openErrors > 0) {
    return {
      state: "failed",
      headline: `${openErrors} error finding(s) require attention`,
      criteria,
      openErrors,
      openWarnings,
      ignoredCount,
    };
  }

  return {
    state: "passed",
    headline:
      openWarnings > 0
        ? `0 errors (${openWarnings} warning(s) open)`
        : "Completed checks found 0 open issues",
    criteria:
      criteria.length > 0
        ? criteria
        : [
            "All applicable configured checks completed on current saved files.",
          ],
    openErrors,
    openWarnings,
    ignoredCount,
  };
}

export function mapEditorDiagnosticsToQualityFindings(
  diagnostics: EditorDiagnostic[],
  activeFilePath: string | null,
): QualityFinding[] {
  if (!activeFilePath || diagnostics.length === 0) return [];
  return diagnostics.map((diag) => ({
    provider: diag.source ? `editor:${diag.source}` : "editor:monaco",
    rule: diag.source ? `${diag.source}-diagnostic` : "editor-diagnostic",
    message: diag.message,
    path: activeFilePath,
    line: diag.line,
    column: diag.column,
    priority: diag.severity === "error" ? "error" : "warning",
    category: "type",
  }));
}

export function inferProviderRole(
  provider: Pick<QualityProvider, "id" | "role">,
): "lint" | "type" | "static" | "duplication" {
  if (
    provider.role === "lint" ||
    provider.role === "type" ||
    provider.role === "static" ||
    provider.role === "duplication"
  ) {
    return provider.role;
  }
  if (provider.id === "tsc") return "type";
  if (provider.id === "jscpd") return "duplication";
  if (
    provider.id === "ruff" ||
    provider.id === "eslint" ||
    provider.id === "biome" ||
    provider.id === "rubocop" ||
    provider.id === "swiftlint"
  ) {
    return "lint";
  }
  return "static";
}

export interface CoverageStateSummary {
  tier: "loading" | "none" | "uncovered" | "partial_role" | "ready";
  readyCount: number;
  totalCount: number;
  uncoveredLanguages: string[];
  missingProviders: QualityProvider[];
  readyProviders: QualityProvider[];
  headline: string;
  detail: string;
}

export function summarizeCoverageState(
  capabilities: QualityCapabilities | null,
  run?: QualityRun | null,
): CoverageStateSummary {
  if (!capabilities) {
    return {
      tier: "loading",
      readyCount: 0,
      totalCount: 0,
      uncoveredLanguages: [],
      missingProviders: [],
      readyProviders: [],
      headline: "Discovering workspace checks",
      detail: "Scanning project manifests and local analyzer binaries.",
    };
  }
  const providers = capabilities.providers;
  const readyProviders = providers.filter((p) => p.available);
  const missingProviders = providers.filter((p) => !p.available);
  const coveredLanguages = new Set(readyProviders.map((p) => p.language));
  const uncoveredLanguages = capabilities.languages.filter(
    (lang) => !coveredLanguages.has(lang),
  );

  if (capabilities.languages.length === 0 && readyProviders.length === 0) {
    return {
      tier: "none",
      readyCount: 0,
      totalCount: providers.length,
      uncoveredLanguages: [],
      missingProviders,
      readyProviders,
      headline: "No supported language sources detected",
      detail:
        "Add source files or import a local SARIF 2.1.0 report to inspect issues.",
    };
  }

  if (readyProviders.length === 0 || uncoveredLanguages.length > 0) {
    const names = uncoveredLanguages.length
      ? uncoveredLanguages.join(", ")
      : capabilities.languages.join(", ");
    return {
      tier: "uncovered",
      readyCount: readyProviders.length,
      totalCount: providers.length,
      uncoveredLanguages,
      missingProviders,
      readyProviders,
      headline:
        readyProviders.length === 0
          ? `No available analyzer for ${names}`
          : `Uncovered language(s): ${names}`,
      detail:
        readyProviders.length === 0
          ? "Set up a managed analyzer, install a project tool, or import SARIF 2.1.0."
          : `${readyProviders.map((p) => p.id).join(", ")} ready; ${names} will remain unchecked.`,
    };
  }

  if (
    missingProviders.length > 0 ||
    capabilities.truncated ||
    (run?.failedProviders?.length ?? 0) > 0
  ) {
    const readyList = readyProviders
      .map((p) => `${p.id} (${inferProviderRole(p)})`)
      .join(", ");
    const gapList = missingProviders
      .map((p) => `${p.id} (${inferProviderRole(p)})`)
      .join(", ");
    return {
      tier: "partial_role",
      readyCount: readyProviders.length,
      totalCount: providers.length,
      uncoveredLanguages: [],
      missingProviders,
      readyProviders,
      headline: `Partial coverage · ${readyProviders.map((p) => p.id).join(", ")} ready`,
      detail: missingProviders.length
        ? `${readyList} active. Missing optional check(s): ${gapList}.`
        : "Coverage truncated or an analyzer failed during the last run.",
    };
  }

  return {
    tier: "ready",
    readyCount: readyProviders.length,
    totalCount: providers.length,
    uncoveredLanguages: [],
    missingProviders: [],
    readyProviders,
    headline: `All ${readyProviders.length} detected checks ready`,
    detail: readyProviders
      .map((p) => `${p.id} (${inferProviderRole(p)})`)
      .join(" · "),
  };
}

export interface QualityKpiSummary {
  openTotal: number;
  introducedCount: number;
  errorCount: number;
  warningCount: number;
  ignoredCount: number;
  resolvedCount: number;
}

export function computeQualityKpis(
  run: QualityRun | null | undefined,
  decisions: Map<string, QualityDecision>,
): QualityKpiSummary {
  if (!run) {
    return {
      openTotal: 0,
      introducedCount: 0,
      errorCount: 0,
      warningCount: 0,
      ignoredCount: 0,
      resolvedCount: 0,
    };
  }
  let openTotal = 0;
  let introducedCount = 0;
  let errorCount = 0;
  let warningCount = 0;
  let ignoredCount = 0;
  for (const finding of run.findings) {
    const { decision } = resolveFindingDecision(finding, decisions);
    if (decision?.status === "ignored") {
      ignoredCount += 1;
      continue;
    }
    openTotal += 1;
    if (finding.change === "introduced") introducedCount += 1;
    if (finding.priority === "error") errorCount += 1;
    else warningCount += 1;
  }
  return {
    openTotal,
    introducedCount,
    errorCount,
    warningCount,
    ignoredCount,
    resolvedCount: run.resolvedCount ?? 0,
  };
}

export type QualityQueueView = "file" | "rule" | "flat";

export interface FilteredQualityItem {
  finding: QualityFinding;
  index: number;
  decision?: QualityDecision;
  decisionScope?: "instance" | "rule";
}

export interface QualityFindingGroup {
  key: string;
  label: string;
  sublabel: string;
  errorCount: number;
  warningCount: number;
  newCount: number;
  items: FilteredQualityItem[];
}

export function isAutofixableFinding(
  finding: QualityFinding,
  readyProviders?: Set<string>,
): boolean {
  if (!AUTOFIX_PROVIDERS.has(finding.provider)) return false;
  return readyProviders ? readyProviders.has(finding.provider) : true;
}

export function collectAutofixTargets(
  findings: QualityFinding[],
  readyProviders?: Set<string>,
): { providers: string[]; paths: string[]; eligibleCount: number } {
  const providers = new Set<string>();
  const paths = new Set<string>();
  let eligibleCount = 0;
  for (const finding of findings) {
    if (!isAutofixableFinding(finding, readyProviders)) continue;
    eligibleCount += 1;
    providers.add(finding.provider);
    paths.add(finding.path);
  }
  return {
    providers: Array.from(providers),
    paths: Array.from(paths),
    eligibleCount,
  };
}

export function groupQualityFindings(
  items: FilteredQualityItem[],
  mode: QualityQueueView,
): QualityFindingGroup[] {
  if (mode === "flat") {
    let errorCount = 0;
    let warningCount = 0;
    let newCount = 0;
    for (const item of items) {
      if (item.finding.change === "introduced") newCount += 1;
      if (item.finding.priority === "error") errorCount += 1;
      else warningCount += 1;
    }
    return items.length
      ? [
          {
            key: "__flat__",
            label: "All matching issues",
            sublabel: `${items.length} finding(s)`,
            errorCount,
            warningCount,
            newCount,
            items,
          },
        ]
      : [];
  }

  const groups = new Map<string, QualityFindingGroup>();
  for (const item of items) {
    const f = item.finding;
    const key = mode === "file" ? f.path : `${f.provider}::${f.rule}`;
    let group = groups.get(key);
    if (!group) {
      const providersLabel = f.provider;
      group = {
        key,
        label: mode === "file" ? f.path : f.rule,
        sublabel: mode === "file" ? providersLabel : providersLabel,
        errorCount: 0,
        warningCount: 0,
        newCount: 0,
        items: [],
      };
      groups.set(key, group);
    } else if (
      mode === "file" &&
      !group.sublabel.split(", ").includes(f.provider)
    ) {
      group.sublabel = `${group.sublabel}, ${f.provider}`;
    }
    if (f.change === "introduced") group.newCount += 1;
    if (f.priority === "error") group.errorCount += 1;
    else group.warningCount += 1;
    group.items.push(item);
  }

  return Array.from(groups.values()).sort((a, b) => {
    const aNew = a.newCount > 0 ? 1 : 0;
    const bNew = b.newCount > 0 ? 1 : 0;
    if (aNew !== bNew) return bNew - aNew;
    const aErr = a.errorCount > 0 ? 1 : 0;
    const bErr = b.errorCount > 0 ? 1 : 0;
    if (aErr !== bErr) return bErr - aErr;
    if (b.items.length !== a.items.length) {
      return b.items.length - a.items.length;
    }
    return a.label.localeCompare(b.label);
  });
}

export interface ChangesVerdict {
  state: "pass" | "hold" | "partial" | "idle";
  label: string;
  detail: string;
}

export function computeChangesVerdict(input: {
  run?: QualityRun | null;
  kpis: QualityKpiSummary;
  coverage: CoverageStateSummary;
  stale: boolean;
}): ChangesVerdict {
  const { run, kpis, coverage, stale } = input;
  if (!run) {
    return {
      state: "idle",
      label: "NO BASELINE",
      detail: "Run initial scan to establish comparison baseline.",
    };
  }
  if (stale) {
    return {
      state: "partial",
      label: "OUT OF DATE",
      detail: "Saved files changed since this scan.",
    };
  }
  if (
    (run.comparedTo && kpis.introducedCount > 0) ||
    (run.scope === "changes" && kpis.errorCount > 0)
  ) {
    return {
      state: "hold",
      label: "HOLD",
      detail:
        kpis.introducedCount > 0
          ? `${kpis.introducedCount} new regression(s) in working tree`
          : `${kpis.errorCount} open error(s) in changed scope`,
    };
  }
  if (run.status !== "completed" || coverage.tier === "uncovered") {
    return {
      state: "partial",
      label: "PARTIAL COVERAGE",
      detail: coverage.headline,
    };
  }
  return {
    state: "pass",
    label: "PASS",
    detail: run.comparedTo
      ? "0 new regressions vs project baseline"
      : `${kpis.errorCount} errors across completed checks`,
  };
}

export function extractBoundedExcerpt(
  content: string,
  targetLine: number,
  radius = 2,
): ExcerptLine[] {
  if (!content || targetLine < 1) return [];
  const lines = content.split(/\r?\n/);
  const start = Math.max(1, targetLine - radius);
  const end = Math.min(lines.length, targetLine + radius);
  const excerpt: ExcerptLine[] = [];
  for (let lineNum = start; lineNum <= end; lineNum += 1) {
    const raw = lines[lineNum - 1] ?? "";
    const text = raw.length > 220 ? `${raw.slice(0, 220)}…` : raw;
    excerpt.push({
      lineNumber: lineNum,
      text,
      isTarget: lineNum === targetLine,
    });
  }
  return excerpt;
}
