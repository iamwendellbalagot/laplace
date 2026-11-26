import { describe, expect, it } from "vitest";
import {
  normalizeOpengrepReport,
  normalizeTrivyReport,
} from "./scanner-output";

describe("scanner output normalization", () => {
  it("preserves Opengrep security metadata but not generic engine severity or source snippets", () => {
    const result = normalizeOpengrepReport(
      {
        results: [
          {
            check_id: "laplace.eval",
            path: "/workspace/src/server.ts",
            start: { line: 7, col: 3 },
            end: { line: 7, col: 14 },
            extra: {
              message: "Dynamic code evaluation",
              severity: "ERROR",
              metadata: { confidence: "high", security_severity: "high" },
              lines: "eval(secretFromUser)",
              metavars: { $VALUE: { abstract_content: "secretFromUser" } },
            },
          },
          {
            check_id: "laplace.unknown",
            path: "/workspace/src/other.ts",
            start: { line: 2 },
            extra: { message: "Unrated rule", severity: "ERROR", metadata: {} },
          },
        ],
      },
      "/workspace",
    );

    expect(result.findings).toHaveLength(2);
    expect(result.findings[0]).toMatchObject({
      category: "source",
      path: "src/server.ts",
      startLine: 7,
      severity: "high",
      severityScore: 4,
      confidence: "high",
      verification: "scanner_reported",
    });
    expect(result.findings[1].severity).toBe("unknown");
    expect(JSON.stringify(result)).not.toContain("secretFromUser");
    expect(JSON.stringify(result)).not.toContain("eval(");
  });

  it("maps Trivy CVSS, preserves package identity, and drops sensitive secret evidence", () => {
    const token = "ghp_0123456789abcdefghij0123456789abcdef";
    const result = normalizeTrivyReport(
      {
        Results: [
          {
            Target: "package-lock.json",
            Vulnerabilities: [
              {
                VulnerabilityID: "CVE-2023-45857",
                PkgName: "axios",
                PkgID: "axios@0.21.1",
                InstalledVersion: "0.21.1",
                FixedVersion: "0.28.0",
                Severity: "MEDIUM",
                Fingerprint: "native-fingerprint",
                Title: "Axios advisory",
                CVSS: { nvd: { V3Score: 6.5, V3Vector: "CVSS:3.1/example" } },
              },
            ],
            Secrets: [
              {
                RuleID: "github-pat",
                Category: "GitHub",
                Title: "GitHub Personal Access Token",
                StartLine: 3,
                Code: { Lines: [{ Content: `TOKEN=${token}` }] },
                Match: token,
              },
            ],
            Misconfigurations: [
              {
                ID: "DS-0002",
                Title: "Container should not run as root",
                Severity: "HIGH",
                CauseMetadata: { StartLine: 4, EndLine: 4 },
                Code: { Lines: [{ Content: "USER root" }] },
              },
            ],
          },
        ],
      },
      "/workspace",
    );

    expect(result.findings).toHaveLength(3);
    expect(result.findings[0]).toMatchObject({
      category: "dependency",
      cve: "CVE-2023-45857",
      package: {
        name: "axios",
        installedVersion: "0.21.1",
        fixedVersion: "0.28.0",
      },
      severity: "medium",
      severityScore: 3,
      cvss: { score: 6.5, source: "nvd" },
    });
    expect(result.findings[1]).toMatchObject({
      category: "secret",
      path: "package-lock.json",
      startLine: 3,
      severity: "unknown",
      secretRedacted: true,
    });
    expect(result.findings[2]).toMatchObject({
      category: "configuration",
      severity: "high",
      startLine: 4,
    });
    expect(JSON.stringify(result)).not.toContain(token);
    expect(JSON.stringify(result)).not.toContain("USER root");
  });

  it("rejects traversal paths and malformed reports without exposing raw payloads", () => {
    const trivy = normalizeTrivyReport(
      {
        Results: [
          {
            Target: "../../outside/package-lock.json",
            Vulnerabilities: [
              {
                VulnerabilityID: "CVE-1",
                PkgName: "sample",
                InstalledVersion: "1.0.0",
                Severity: "CRITICAL",
              },
            ],
          },
        ],
      },
      "/workspace",
    );
    const malformed = normalizeOpengrepReport(
      { results: "not-an-array" },
      "/workspace",
    );

    expect(trivy.findings[0].path).toBeUndefined();
    expect(trivy.warnings).toHaveLength(1);
    expect(malformed.findings).toEqual([]);
    expect(malformed.warnings).toHaveLength(1);
  });
});
