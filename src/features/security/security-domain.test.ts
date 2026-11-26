import { describe, expect, it } from "vitest";
import {
  severityFromCvss,
  severityFromSecurityMetadata,
  severityScore,
  summarizeSecurityFindings,
  type SecurityFinding,
} from "./security-domain";

function finding(
  input: Partial<SecurityFinding> & Pick<SecurityFinding, "id" | "origin">,
): SecurityFinding {
  return {
    fingerprint: input.id,
    category: "source",
    title: input.id,
    severity: "unknown",
    severityScore: null,
    confidence: "unknown",
    verification:
      input.origin === "scanner" ? "scanner_reported" : "needs_review",
    classification: "uncertain",
    engine: input.origin,
    ruleId: input.id,
    linkedFindingIds: [],
    ...input,
  };
}

describe("security severity and report summaries", () => {
  it("maps CVSS boundaries to five severity levels and rejects invalid scores", () => {
    expect(severityFromCvss(0)).toBe("informational");
    expect(severityFromCvss(0.1)).toBe("low");
    expect(severityFromCvss(3.9)).toBe("low");
    expect(severityFromCvss(4)).toBe("medium");
    expect(severityFromCvss(6.9)).toBe("medium");
    expect(severityFromCvss(7)).toBe("high");
    expect(severityFromCvss(8.9)).toBe("high");
    expect(severityFromCvss(9)).toBe("critical");
    expect(severityFromCvss(10)).toBe("critical");
    expect(severityFromCvss(10.1)).toBe("unknown");
    expect(severityFromCvss(Number.NaN)).toBe("unknown");
  });

  it("does not infer security risk from generic scanner log levels", () => {
    expect(severityFromSecurityMetadata("ERROR")).toBe("unknown");
    expect(severityFromSecurityMetadata("WARNING")).toBe("unknown");
    expect(severityFromSecurityMetadata("critical")).toBe("critical");
    expect(severityFromSecurityMetadata("informational")).toBe("informational");
    expect(severityScore("critical")).toBe(5);
    expect(severityScore("unknown")).toBeNull();
  });

  it("keeps unverified Rook concerns separate from scanner severity", () => {
    const summary = summarizeSecurityFindings([
      finding({
        id: "scan-medium",
        origin: "scanner",
        severity: "medium",
        classification: "introduced",
      }),
      finding({
        id: "rook-critical",
        origin: "rook_review",
        severity: "critical",
      }),
      finding({
        id: "rook-confirmed",
        origin: "rook_review",
        severity: "high",
        verification: "reviewer_confirmed",
      }),
    ]);

    expect(summary.scanner.highestSeverity).toBe("medium");
    expect(summary.scanner.severityCounts.critical).toBe(0);
    expect(summary.scanner.severityCounts.medium).toBe(1);
    expect(summary.scanner.introducedCount).toBe(1);
    expect(summary.rook.unverifiedCount).toBe(1);
    expect(summary.rook.confirmedCount).toBe(1);
    expect(summary.rook.highestConfirmedSeverity).toBe("high");
  });

  it("reports unknown coverage severity and never averages away the highest finding", () => {
    const summary = summarizeSecurityFindings([
      finding({ id: "unknown", origin: "scanner" }),
      finding({ id: "critical", origin: "scanner", severity: "critical" }),
      finding({ id: "info", origin: "scanner", severity: "informational" }),
    ]);

    expect(summary.scanner.highestSeverity).toBe("critical");
    expect(summary.scanner.unratedCount).toBe(1);
    expect(summary.scanner.severityCounts.unknown).toBe(1);
  });
});
