import { describe, expect, it } from "vitest";
import type { SecurityScanRecord } from "../../services/contracts";
import type { SecurityFinding } from "./security-domain";
import {
  buildApprovedReviewContext,
  parseDeepReviewResponse,
} from "./security-review";

const sampleScan: SecurityScanRecord = {
  scanId: "scan-123",
  scope: "changes",
  lifecycle: "completed",
  baselineRef: "abc1234",
  targetRef: "WORKING_TREE",
  prHeadRef: null,
  prTargetRef: null,
  opengrepVersion: "2.0.0",
  trivyVersion: "0.76.2",
  snapshotDigest: "deadbeef",
  fileCount: 2,
  totalBytes: 512,
  baselineFileCount: 2,
  skippedSymlinks: 0,
  skippedSubmodules: 0,
  skippedPolicyFiles: 0,
  skippedIgnoredFiles: 0,
  skippedOversizedFiles: 0,
  opengrep: { results: [] },
  trivy: { Results: [] },
  baselineOpengrep: { results: [] },
  baselineTrivy: { Results: [] },
  reviewFindings: [],
  verificationOverrides: {},
  warnings: [],
  errorMessage: null,
  startedAt: 100,
  completedAt: 200,
};

const sampleFindings: SecurityFinding[] = [
  {
    id: "f1",
    fingerprint: "f1",
    origin: "scanner",
    category: "source",
    title: "Dynamic code evaluation",
    severity: "medium",
    severityScore: 3,
    confidence: "high",
    verification: "scanner_reported",
    classification: "introduced",
    engine: "opengrep",
    ruleId: "laplace.javascript.dynamic-code-eval",
    path: "src/app.ts",
    startLine: 10,
    linkedFindingIds: [],
  },
  {
    id: "f2",
    fingerprint: "f2",
    origin: "scanner",
    category: "secret",
    title: "GitHub PAT",
    severity: "high",
    severityScore: 4,
    confidence: "unknown",
    verification: "scanner_reported",
    classification: "introduced",
    engine: "trivy",
    ruleId: "github-pat",
    path: "src/config.ts",
    startLine: 2,
    secretRedacted: true,
    linkedFindingIds: [],
  },
];

describe("security deep review helpers", () => {
  it("builds an approved context payload limited to selected findings and approved snippets", () => {
    const context = buildApprovedReviewContext({
      scan: sampleScan,
      findings: sampleFindings,
      selectedFindingIds: ["f1"],
      approvedSnippets: [
        {
          path: "src/app.ts",
          startLine: 8,
          endLine: 12,
          excerpt: "export function run(x: string) { return eval(x); }",
        },
      ],
    });

    expect(context.includedFindings).toHaveLength(1);
    expect(context.payload).toContain("laplace.javascript.dynamic-code-eval");
    expect(context.payload).not.toContain("github-pat");
    expect(context.payload).toContain("eval(x)");
  });

  it("forces all parsed Rook concerns to start as needs_review", () => {
    const result = parseDeepReviewResponse(
      JSON.stringify({
        summary: "Reviewed dynamic evaluation path.",
        assessments: [
          {
            findingId: "f1",
            verdict: "confirmed_risk",
            rationale: "User-controlled string reaches eval.",
          },
        ],
        concerns: [
          {
            title: "Missing input schema check before handler",
            category: "source",
            severity: "high",
            path: "src/app.ts",
            startLine: 8,
            rationale: "Request body is forwarded straight into eval.",
            verification: "reviewer_confirmed",
            linkedFindingIds: ["f1"],
          },
          {
            title: "Traversal path should be dropped",
            category: "source",
            severity: "low",
            path: "../../etc/passwd",
          },
        ],
      }),
      "scan-123",
      "mock-model",
    );

    expect(result.assessments).toHaveLength(1);
    expect(result.findings).toHaveLength(2);
    expect(result.findings[0].origin).toBe("rook_review");
    expect(result.findings[0].verification).toBe("needs_review");
    expect(result.findings[0].severity).toBe("high");
    expect(result.findings[0].rationale).toBe(
      "Request body is forwarded straight into eval.",
    );
    expect(result.findings[1].path).toBeUndefined();
  });
});
