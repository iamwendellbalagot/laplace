import type { SecurityScanRecord } from "../../services/contracts";
import type { SecurityFinding, SecuritySeverity } from "./security-domain";
import type { DeepReviewAssessment } from "./security-review";

export type SecurityRemediationPreset =
  | "selected"
  | "confirmed"
  | "all"
  | "single";

export interface SecurityRemediationLaunchRequest {
  scanId: string;
  preset: SecurityRemediationPreset;
  findingIds: string[];
  target: "direct" | "worktree";
  summaryText: string;
  promptText: string;
}

export interface SecurityRemediationCodeGroup {
  path: string;
  findings: SecurityFinding[];
}

export interface SecurityRemediationPlan {
  preset: SecurityRemediationPreset;
  includeDependencies: boolean;
  allCandidates: SecurityFinding[];
  actionableFindings: SecurityFinding[];
  codeGroups: SecurityRemediationCodeGroup[];
  dependencyFindings: SecurityFinding[];
  advisoryOnlyDependencies: SecurityFinding[];
  secretFindings: SecurityFinding[];
  excludedDisputedCount: number;
  excludedResolvedCount: number;
  skippedDependencyCount: number;
  truncatedCount: number;
}

const MAX_FINDINGS_PER_BATCH = 25;

const SEVERITY_PRIORITY: Record<SecuritySeverity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  informational: 1,
  unknown: 0,
};

function sortByRisk(a: SecurityFinding, b: SecurityFinding): number {
  const aConfirmed = a.verification === "reviewer_confirmed" ? 1 : 0;
  const bConfirmed = b.verification === "reviewer_confirmed" ? 1 : 0;
  if (aConfirmed !== bConfirmed) return bConfirmed - aConfirmed;
  const rankDiff =
    SEVERITY_PRIORITY[b.severity] - SEVERITY_PRIORITY[a.severity];
  if (rankDiff !== 0) return rankDiff;
  return (a.path ?? a.title).localeCompare(b.path ?? b.title);
}

export function countRemediationPresetMatches(
  findings: SecurityFinding[],
  selectedIds: string[],
): {
  selectedCount: number;
  confirmedCount: number;
  allCount: number;
} {
  const selectedSet = new Set(selectedIds);
  let selectedCount = 0;
  let confirmedCount = 0;
  let allCount = 0;

  for (const finding of findings) {
    if (finding.classification === "resolved") continue;
    if (selectedSet.has(finding.id)) {
      selectedCount += 1;
    }
    if (finding.verification === "disputed") continue;
    allCount += 1;
    if (finding.verification === "reviewer_confirmed") {
      confirmedCount += 1;
    }
  }

  return { selectedCount, confirmedCount, allCount };
}

export function buildRemediationPlan(input: {
  findings: SecurityFinding[];
  preset: SecurityRemediationPreset;
  selectedIds: string[];
  singleFindingId?: string | null;
  includeDependencies: boolean;
}): SecurityRemediationPlan {
  const {
    findings,
    preset,
    selectedIds,
    singleFindingId,
    includeDependencies,
  } = input;
  const selectedSet = new Set(selectedIds);

  let excludedDisputedCount = 0;
  let excludedResolvedCount = 0;
  const rawCandidates: SecurityFinding[] = [];

  for (const finding of findings) {
    if (finding.classification === "resolved") {
      if (
        preset === "all" ||
        preset === "confirmed" ||
        (preset === "selected" && selectedSet.has(finding.id)) ||
        (preset === "single" && finding.id === singleFindingId)
      ) {
        excludedResolvedCount += 1;
      }
      continue;
    }

    if (preset === "single") {
      if (finding.id === singleFindingId) {
        rawCandidates.push(finding);
      }
      continue;
    }

    if (preset === "selected") {
      if (selectedSet.has(finding.id)) {
        rawCandidates.push(finding);
      }
      continue;
    }

    if (finding.verification === "disputed") {
      excludedDisputedCount += 1;
      continue;
    }

    if (preset === "confirmed") {
      if (finding.verification === "reviewer_confirmed") {
        rawCandidates.push(finding);
      }
      continue;
    }

    rawCandidates.push(finding);
  }

  const allCandidates = [...rawCandidates].sort(sortByRisk);
  let skippedDependencyCount = 0;

  const filteredByDepToggle = allCandidates.filter((finding) => {
    if (finding.category === "dependency" && !includeDependencies) {
      skippedDependencyCount += 1;
      return false;
    }
    return true;
  });

  const actionableFindings = filteredByDepToggle.slice(
    0,
    MAX_FINDINGS_PER_BATCH,
  );
  const truncatedCount = Math.max(
    0,
    filteredByDepToggle.length - actionableFindings.length,
  );

  const codeByPath = new Map<string, SecurityFinding[]>();
  const dependencyFindings: SecurityFinding[] = [];
  const advisoryOnlyDependencies: SecurityFinding[] = [];
  const secretFindings: SecurityFinding[] = [];

  for (const finding of actionableFindings) {
    if (finding.secretRedacted || finding.category === "secret") {
      secretFindings.push(finding);
    }
    if (finding.category === "dependency") {
      if (finding.package?.fixedVersion) {
        dependencyFindings.push(finding);
      } else {
        advisoryOnlyDependencies.push(finding);
      }
      continue;
    }
    const groupKey = finding.path?.trim() || "General / Unlocated";
    const list = codeByPath.get(groupKey);
    if (list) {
      list.push(finding);
    } else {
      codeByPath.set(groupKey, [finding]);
    }
  }

  const codeGroups: SecurityRemediationCodeGroup[] = Array.from(
    codeByPath.entries(),
  )
    .map(([path, items]) => ({
      path,
      findings: items,
    }))
    .sort((a, b) => sortByRisk(a.findings[0], b.findings[0]));

  return {
    preset,
    includeDependencies,
    allCandidates,
    actionableFindings,
    codeGroups,
    dependencyFindings,
    advisoryOnlyDependencies,
    secretFindings,
    excludedDisputedCount,
    excludedResolvedCount,
    skippedDependencyCount,
    truncatedCount,
  };
}

function formatPresetLabel(preset: SecurityRemediationPreset): string {
  switch (preset) {
    case "selected":
      return "selected findings";
    case "confirmed":
      return "confirmed findings";
    case "all":
      return "all open findings";
    case "single":
      return "single finding";
  }
}

export function buildRookRemediationSummary(
  plan: SecurityRemediationPlan,
  scan: SecurityScanRecord,
  target: "direct" | "worktree",
): string {
  const count = plan.actionableFindings.length;
  const codeCount =
    count -
    plan.dependencyFindings.length -
    plan.advisoryOnlyDependencies.length;
  const depCount =
    plan.dependencyFindings.length + plan.advisoryOnlyDependencies.length;
  const parts: string[] = [];
  if (codeCount > 0) parts.push(`${codeCount} code/config`);
  if (depCount > 0) parts.push(`${depCount} dependency`);
  const detail = parts.length > 0 ? ` (${parts.join(", ")})` : "";
  const scanTag = scan.snapshotDigest
    ? ` #${scan.snapshotDigest.slice(0, 8)}`
    : "";
  return `Security fix batch: ${count} ${formatPresetLabel(plan.preset)}${detail} from ${scan.scope} scan${scanTag} [${target}]`;
}

export function buildRookRemediationPrompt(input: {
  plan: SecurityRemediationPlan;
  scan: SecurityScanRecord;
  target: "direct" | "worktree";
  assessments?: Record<string, DeepReviewAssessment>;
}): string {
  const { plan, scan, target, assessments = {} } = input;
  const lines: string[] = [
    "Fix the verified security findings listed below in this repository.",
    "",
    `Scan scope: ${scan.scope} | Snapshot: ${scan.snapshotDigest.slice(0, 12) || "n/a"} | Execution target: ${target}`,
    `Total targeted findings: ${plan.actionableFindings.length}`,
  ];

  if (plan.truncatedCount > 0) {
    lines.push(
      `Note: ${plan.truncatedCount} lower-priority findings were omitted to keep this batch bounded to ${MAX_FINDINGS_PER_BATCH}.`,
    );
  }

  const hasDependencies =
    plan.dependencyFindings.length > 0 ||
    plan.advisoryOnlyDependencies.length > 0;

  lines.push(
    "",
    "Rules:",
    "1. Inspect only the implicated files, lockfiles, and direct callers needed for the targeted findings.",
    "2. Make minimal, idiomatic fixes that resolve the root vulnerability without breaking behavior.",
    "3. For secret/credential findings (values are redacted), replace hardcoded credentials with environment/config lookups; never fabricate or inline secret values, and clearly note that the user must rotate any exposed secret.",
    ...(hasDependencies
      ? [
          "4. For dependency findings, check the manifest/lockfile and one local offline tree command first (no curl/wget lookups). If fixedVersion requires a semver-major or upstream framework bump locked by a parent dependency, stop promptly without changing files.",
          "5. Run relevant project unit/type/build checks only if you modified files.",
          '6. Format the final reply clearly with blank lines: one concise bullet per finding (`- **Fixed**` / `**Skipped**` / `**Manual action** — package/file: 1-sentence reason, finding ID in trailing parentheses), then a separate short line for checks/next step. Never say "per your rule".',
        ]
      : [
          "4. Run relevant project unit/type/build checks for the files you modified.",
          '5. Format the final reply clearly with blank lines: one concise bullet per finding (`- **Fixed**` / `**Skipped**` / `**Manual action** — 1-sentence summary, finding ID in trailing parentheses), then a separate line for checks. Never say "per your rule".',
        ]),
  );

  if (plan.codeGroups.length > 0) {
    lines.push("", "## Code & Configuration Findings (Grouped by File)");
    for (const group of plan.codeGroups) {
      lines.push(``, `### ${group.path}`);
      for (const finding of group.findings) {
        const span =
          finding.startLine != null
            ? `L${finding.startLine}${finding.endLine && finding.endLine !== finding.startLine ? `-${finding.endLine}` : ""}`
            : "file-level";
        const ref = finding.cve || finding.ruleId;
        lines.push(
          `- [${finding.id}] (${finding.severity.toUpperCase()} · ${finding.origin === "rook_review" ? "ROOK" : finding.engine.toUpperCase()} · ${span}) ${finding.title} — rule/ref: ${ref}`,
        );
        const rationale =
          finding.rationale ?? assessments[finding.id]?.rationale;
        if (rationale) {
          lines.push(`  Context/rationale: ${rationale}`);
        }
        if (finding.secretRedacted) {
          lines.push(
            "  Secret notice: matched secret material is redacted; migrate to env/secret lookup and flag rotation.",
          );
        }
      }
    }
  }

  if (
    plan.dependencyFindings.length > 0 ||
    plan.advisoryOnlyDependencies.length > 0
  ) {
    lines.push("", "## Dependency Vulnerabilities");
    for (const finding of [
      ...plan.dependencyFindings,
      ...plan.advisoryOnlyDependencies,
    ]) {
      const pkg = finding.package
        ? `${finding.package.name}@${finding.package.installedVersion ?? "?"}`
        : finding.ruleId;
      const fix = finding.package?.fixedVersion
        ? `upgrade to >= ${finding.package.fixedVersion}`
        : "no fixedVersion reported — inspect lockfile / mitigation";
      const location = finding.path ? ` in ${finding.path}` : "";
      lines.push(
        `- [${finding.id}] (${finding.severity.toUpperCase()}) ${pkg}${location} — ${finding.cve ?? finding.ruleId}: ${fix}`,
      );
    }
  }

  return lines.join("\n");
}
