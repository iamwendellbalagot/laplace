import { describe, expect, it } from "vitest";
import type { SecurityScanRecord } from "../../services/contracts";
import type { SecurityFinding } from "./security-domain";
import {
  REDACTED_LINE_MARKER,
  buildApprovedReviewContext,
  buildConsultFindingPrompt,
  parseDeepReviewResponse,
  planReviewSnippets,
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

  it("merges nearby targets in the same file into one staged excerpt", () => {
    const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`);
    const snippets = planReviewSnippets({
      targets: [
        { ...sampleFindings[0], path: "src/app.ts", startLine: 10 },
        { ...sampleFindings[0], id: "f3", path: "src/app.ts", startLine: 14 },
      ],
      allFindings: sampleFindings,
      files: new Map([["src/app.ts", lines.join("\n")]]),
    });

    expect(snippets).toHaveLength(1);
    expect(snippets[0].startLine).toBe(4);
    expect(snippets[0].endLine).toBe(20);
  });

  it("masks every line of a secret finding inside a staged excerpt", () => {
    const snippets = planReviewSnippets({
      targets: [{ ...sampleFindings[0], path: "src/config.ts", startLine: 4 }],
      allFindings: sampleFindings,
      files: new Map([
        [
          "src/config.ts",
          [
            "const a = 1;",
            "const token = 'ghp_SECRET';",
            "const b = 2;",
            "run(token);",
          ].join("\n"),
        ],
      ]),
    });

    expect(snippets).toHaveLength(1);
    expect(snippets[0].excerpt).toContain(REDACTED_LINE_MARKER);
    expect(snippets[0].excerpt).not.toContain("ghp_SECRET");
    expect(snippets[0].excerpt).toContain("run(token);");
  });

  it("keeps each staged excerpt within the context budget", () => {
    const longLine = "x".repeat(400);
    const lines = Array.from({ length: 200 }, () => longLine);
    const [snippet] = planReviewSnippets({
      targets: [{ ...sampleFindings[0], path: "src/big.ts", startLine: 100 }],
      allFindings: sampleFindings,
      files: new Map([["src/big.ts", lines.join("\n")]]),
    });

    expect(snippet.excerpt.length).toBeLessThanOrEqual(3_000);
    expect(snippet.endLine - snippet.startLine + 1).toBe(
      snippet.excerpt.split("\n").length,
    );
  });

  it("fills every expected finding with needs_context when Rook omits it", () => {
    const result = parseDeepReviewResponse(
      JSON.stringify({
        summary: "Checked the allowlist.",
        assessments: [
          {
            findingId: "f1",
            verdict: "likely_false_positive",
            confidence: "high",
            headline: "Input is allowlisted",
            rationale: "Only fixed values reach eval.",
            nextStep: "Dispute the finding.",
          },
        ],
      }),
      "scan-123",
      "mock-model",
      ["f1", "f2"],
    );

    expect(result.assessments).toHaveLength(2);
    expect(result.assessments[0]).toMatchObject({
      findingId: "f1",
      verdict: "likely_false_positive",
      confidence: "high",
      headline: "Input is allowlisted",
    });
    expect(result.assessments[1]).toMatchObject({
      findingId: "f2",
      verdict: "needs_context",
      confidence: "low",
      headline: "No verdict returned",
    });
  });

  it("builds a consult prompt that carries the finding and its Deep Review verdict", () => {
    const prompt = buildConsultFindingPrompt(
      { ...sampleFindings[0], endLine: 12 },
      {
        findingId: "f1",
        verdict: "needs_context",
        confidence: "medium",
        headline: "Input source unclear",
        rationale: "The caller is outside the excerpt.",
        nextStep: "Read the route handler.",
      },
    );

    expect(prompt).toContain("Stay in Ask mode");
    expect(prompt).toContain("Rule: laplace.javascript.dynamic-code-eval");
    expect(prompt).toContain("Location: src/app.ts:10-12");
    expect(prompt).toContain(
      "Deep Review verdict: needs_context (medium confidence)",
    );
    expect(prompt).toContain("Rationale: The caller is outside the excerpt.");
    expect(prompt).toContain("Suggested next step: Read the route handler.");
    expect(prompt).not.toContain("Do not print, quote, or guess");
  });

  it("adds dependency guidance and no secret rule for a dependency finding", () => {
    const prompt = buildConsultFindingPrompt(
      {
        ...sampleFindings[0],
        category: "dependency",
        package: {
          name: "lodash",
          installedVersion: "4.17.20",
          fixedVersion: "4.17.21",
        },
        cve: "CVE-2021-23337",
      },
      undefined,
    );

    expect(prompt).toContain("Package: lodash 4.17.20, fixed in 4.17.21");
    expect(prompt).toContain("CVE: CVE-2021-23337");
    expect(prompt).toContain("Check the manifest and lockfile");
    expect(prompt).not.toContain(
      "Do not print, quote, or guess the secret value",
    );
    expect(prompt).toContain("Deep Review verdict: none recorded yet.");
  });

  it("forbids echoing the secret value for a redacted secret finding", () => {
    const prompt = buildConsultFindingPrompt(sampleFindings[1], undefined);

    expect(prompt).toContain("Do not print, quote, or guess the secret value");
    expect(prompt).not.toContain("Check the manifest and lockfile");
  });

  it("returns unverified assessments for every target when Rook's reply is unreadable", () => {
    const result = parseDeepReviewResponse(
      "I could not complete this review.",
      "scan-123",
      null,
      ["f1"],
    );

    expect(result.summary).toMatch(/not a readable validation result/);
    expect(result.assessments).toEqual([
      expect.objectContaining({
        findingId: "f1",
        verdict: "needs_context",
        headline: "No verdict returned",
      }),
    ]);
  });
});
