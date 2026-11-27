import { describe, expect, it } from "vitest";
import type { SecurityScanRecord } from "../../services/contracts";
import type { SecurityFinding } from "./security-domain";
import {
  buildRemediationPlan,
  buildRookRemediationPrompt,
  buildRookRemediationSummary,
  countRemediationPresetMatches,
} from "./security-remediation";

function makeScan(): SecurityScanRecord {
  return {
    scanId: "scan-1",
    scope: "full",
    lifecycle: "completed",
    baselineRef: null,
    targetRef: "HEAD",
    prHeadRef: null,
    prTargetRef: null,
    opengrepVersion: "1.16.0",
    trivyVersion: "0.69.3",
    snapshotDigest: "abcdef1234567890",
    fileCount: 10,
    totalBytes: 2048,
    baselineFileCount: 0,
    skippedSymlinks: 0,
    skippedSubmodules: 0,
    skippedPolicyFiles: 0,
    skippedIgnoredFiles: 0,
    skippedOversizedFiles: 0,
    opengrep: {},
    trivy: {},
    baselineOpengrep: null,
    baselineTrivy: null,
    reviewFindings: [],
    verificationOverrides: {},
    warnings: [],
    errorMessage: null,
    startedAt: 1000,
    completedAt: 2000,
  };
}

function makeFinding(
  overrides: Partial<SecurityFinding> = {},
): SecurityFinding {
  return {
    id: "finding-1",
    fingerprint: "fp-1",
    origin: "scanner",
    category: "source",
    title: "Unsafe SQL query interpolation",
    severity: "high",
    severityScore: 4,
    confidence: "high",
    verification: "scanner_reported",
    classification: "existing",
    engine: "opengrep",
    ruleId: "ts.sql.injection",
    path: "src/db.ts",
    startLine: 18,
    endLine: 20,
    linkedFindingIds: [],
    ...overrides,
  };
}

describe("security-remediation", () => {
  const sampleFindings: SecurityFinding[] = [
    makeFinding({
      id: "confirmed-code",
      severity: "critical",
      verification: "reviewer_confirmed",
      path: "src/auth.ts",
      startLine: 10,
    }),
    makeFinding({
      id: "open-rook",
      origin: "rook_review",
      engine: "rook",
      severity: "high",
      verification: "needs_review",
      rationale: "Missing CSRF origin check on POST handler.",
      path: "src/auth.ts",
      startLine: 44,
    }),
    makeFinding({
      id: "dep-fixable",
      category: "dependency",
      engine: "trivy",
      severity: "high",
      title: "Prototype pollution in lodash",
      ruleId: "CVE-2021-23337",
      cve: "CVE-2021-23337",
      path: "package-lock.json",
      package: {
        name: "lodash",
        installedVersion: "4.17.20",
        fixedVersion: "4.17.21",
      },
    }),
    makeFinding({
      id: "disputed-item",
      verification: "disputed",
      severity: "medium",
      path: "src/legacy.ts",
    }),
    makeFinding({
      id: "resolved-item",
      classification: "resolved",
      verification: "reviewer_confirmed",
      path: "src/old.ts",
    }),
    makeFinding({
      id: "secret-item",
      category: "secret",
      engine: "trivy",
      severity: "critical",
      secretRedacted: true,
      path: ".env.example",
      startLine: 3,
      title: "Hardcoded API token",
    }),
  ];

  it("counts preset totals accurately while excluding resolved and disputed from batch defaults", () => {
    expect(
      countRemediationPresetMatches(sampleFindings, [
        "open-rook",
        "disputed-item",
        "resolved-item",
      ]),
    ).toEqual({
      selectedCount: 2,
      confirmedCount: 1,
      allCount: 4,
    });
  });

  it("supports selected, confirmed, all, single presets and dependency toggle", () => {
    const confirmedPlan = buildRemediationPlan({
      findings: sampleFindings,
      preset: "confirmed",
      selectedIds: [],
      includeDependencies: true,
    });
    expect(confirmedPlan.actionableFindings.map((item) => item.id)).toEqual([
      "confirmed-code",
    ]);
    expect(confirmedPlan.excludedDisputedCount).toBe(1);
    expect(confirmedPlan.excludedResolvedCount).toBe(1);

    const allWithDeps = buildRemediationPlan({
      findings: sampleFindings,
      preset: "all",
      selectedIds: [],
      includeDependencies: true,
    });
    expect(allWithDeps.actionableFindings.map((item) => item.id)).toEqual([
      "confirmed-code",
      "secret-item",
      "dep-fixable",
      "open-rook",
    ]);
    expect(allWithDeps.codeGroups.map((group) => group.path)).toEqual([
      "src/auth.ts",
      ".env.example",
    ]);
    expect(allWithDeps.codeGroups[0].findings).toHaveLength(2);
    expect(allWithDeps.dependencyFindings).toHaveLength(1);
    expect(allWithDeps.secretFindings).toHaveLength(1);

    const allNoDeps = buildRemediationPlan({
      findings: sampleFindings,
      preset: "all",
      selectedIds: [],
      includeDependencies: false,
    });
    expect(allNoDeps.skippedDependencyCount).toBe(1);
    expect(allNoDeps.dependencyFindings).toHaveLength(0);

    const selectedPlan = buildRemediationPlan({
      findings: sampleFindings,
      preset: "selected",
      selectedIds: ["open-rook", "dep-fixable"],
      includeDependencies: true,
    });
    expect(selectedPlan.actionableFindings.map((item) => item.id)).toEqual([
      "dep-fixable",
      "open-rook",
    ]);

    const singlePlan = buildRemediationPlan({
      findings: sampleFindings,
      preset: "single",
      selectedIds: [],
      singleFindingId: "secret-item",
      includeDependencies: true,
    });
    expect(singlePlan.actionableFindings.map((item) => item.id)).toEqual([
      "secret-item",
    ]);
  });

  it("builds bounded remediation prompts with file groups, rationales, and secret rotation guidance", () => {
    const plan = buildRemediationPlan({
      findings: sampleFindings,
      preset: "all",
      selectedIds: [],
      includeDependencies: true,
    });
    const scan = makeScan();
    const summary = buildRookRemediationSummary(plan, scan, "worktree");
    expect(summary).toContain("4 all open findings");
    expect(summary).toContain("3 code/config, 1 dependency");
    expect(summary).toContain("[worktree]");

    const prompt = buildRookRemediationPrompt({
      plan,
      scan,
      target: "worktree",
    });
    expect(prompt).toContain("### src/auth.ts");
    expect(prompt).toContain("[confirmed-code]");
    expect(prompt).toContain("[open-rook]");
    expect(prompt).toContain("Missing CSRF origin check on POST handler.");
    expect(prompt).toContain("lodash@4.17.20");
    expect(prompt).toContain("upgrade to >= 4.17.21");
    expect(prompt).toContain("no curl/wget network lookups");
    expect(prompt).toContain(
      "stop promptly and report SKIPPED or MANUAL_ACTION",
    );
    expect(prompt).toContain(
      "Secret notice: matched secret material is redacted",
    );
  });
});
