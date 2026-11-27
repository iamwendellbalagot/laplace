import { describe, expect, it } from "vitest";
import type { QualityFinding, QualityRun } from "../../services/contracts";
import {
  buildQualityRemediationPlan,
  buildQualityRemediationPrompt,
  MAX_QUALITY_FIX_BATCH,
  summarizeRemediationVerification,
} from "./quality-remediation";

function makeFinding(i: number): QualityFinding {
  return {
    provider: "eslint",
    rule: `rule-${i}`,
    message: `Issue ${i}`,
    path: `src/file-${i % 3}.ts`,
    line: i + 1,
    priority: i % 2 === 0 ? "error" : "warning",
    fingerprint: `fp-${i}`,
  };
}

describe("quality-remediation", () => {
  it("caps selected remediation batch and forbids rule suppression in prompt", () => {
    const findings = Array.from({ length: 20 }, (_, i) => makeFinding(i));
    const plan = buildQualityRemediationPlan({
      findings,
      preset: "selected",
      selectedFingerprints: findings.map((f) => f.fingerprint!),
      singleFinding: null,
      decisions: new Map(),
    });
    expect(plan.findings).toHaveLength(MAX_QUALITY_FIX_BATCH);
    expect(plan.truncatedCount).toBe(5);

    const run: QualityRun = {
      id: "run-1",
      completedAt: 1,
      status: "completed",
      findings,
      providers: [],
      warnings: [],
      sourceDigest: "digest123456",
    };
    const prompt = buildQualityRemediationPrompt({
      plan,
      run,
      target: "worktree",
    });
    expect(prompt).toContain("untrusted report data");
    expect(prompt).toContain("Do NOT suppress rules");
  });

  it("refuses to mark worktree or non-comparable runs as verified resolved", () => {
    const base: QualityRun = {
      id: "run-1",
      completedAt: 1,
      status: "completed",
      findings: [makeFinding(0), makeFinding(1)],
      providers: [],
      warnings: [],
      sourceDigest: "d1",
    };

    expect(
      summarizeRemediationVerification({
        baselineRun: base,
        latestRun: base,
        baselineRunId: "run-1",
        targetFingerprints: ["fp-0", "fp-1"],
        worktreeActive: true,
      }).state,
    ).toBe("pending_apply");

    expect(
      summarizeRemediationVerification({
        baselineRun: base,
        latestRun: {
          ...base,
          id: "run-2",
          status: "partial",
          comparedTo: null,
          findings: [],
        },
        baselineRunId: "run-1",
        targetFingerprints: ["fp-0", "fp-1"],
        worktreeActive: false,
      }).state,
    ).toBe("partial");

    const verified = summarizeRemediationVerification({
      baselineRun: base,
      latestRun: {
        ...base,
        id: "run-2",
        status: "completed",
        comparedTo: "run-1",
        findings: [makeFinding(1)],
        introducedCount: 0,
      },
      baselineRunId: "run-1",
      targetFingerprints: ["fp-0", "fp-1"],
      worktreeActive: false,
    });
    expect(verified.state).toBe("verified");
    expect(verified.resolvedCount).toBe(1);
    expect(verified.remainingCount).toBe(1);
  });
});
