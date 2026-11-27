export type SecuritySeverity =
  | "informational"
  | "low"
  | "medium"
  | "high"
  | "critical"
  | "unknown";

export type SecurityCategory =
  | "source"
  | "dependency"
  | "secret"
  | "configuration";
export type FindingOrigin = "scanner" | "rook_review";
export type ReviewVerification =
  | "scanner_reported"
  | "needs_review"
  | "reviewer_confirmed"
  | "disputed";
export type ChangeClassification =
  | "introduced"
  | "existing"
  | "resolved"
  | "uncertain";

export interface SecurityFinding {
  id: string;
  fingerprint: string;
  origin: FindingOrigin;
  category: SecurityCategory;
  title: string;
  severity: SecuritySeverity;
  severityScore: 1 | 2 | 3 | 4 | 5 | null;
  reportedSeverity?: string;
  confidence: "high" | "medium" | "low" | "unknown";
  verification: ReviewVerification;
  classification: ChangeClassification;
  engine: string;
  ruleId: string;
  path?: string;
  startLine?: number;
  endLine?: number;
  cve?: string;
  cvss?: { score: number; version?: string; vector?: string; source?: string };
  package?: {
    name: string;
    installedVersion?: string;
    fixedVersion?: string;
  };
  secretRedacted?: boolean;
  rationale?: string;
  linkedFindingIds: string[];
}

export interface SecuritySummary {
  scanner: {
    highestSeverity: SecuritySeverity;
    severityCounts: Record<SecuritySeverity, number>;
    introducedCount: number;
    unratedCount: number;
  };
  rook: {
    unverifiedCount: number;
    confirmedCount: number;
    highestConfirmedSeverity: SecuritySeverity;
  };
}

const SEVERITY_SCORE: Record<
  Exclude<SecuritySeverity, "unknown">,
  1 | 2 | 3 | 4 | 5
> = {
  informational: 1,
  low: 2,
  medium: 3,
  high: 4,
  critical: 5,
};

const SEVERITY_RANK: Record<SecuritySeverity, number> = {
  unknown: -1,
  informational: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

/** Maps published CVSS scores without inventing CVSS values for other findings. */
export function severityFromCvss(score: number): SecuritySeverity {
  if (!Number.isFinite(score) || score < 0 || score > 10) return "unknown";
  if (score === 0) return "informational";
  if (score < 4) return "low";
  if (score < 7) return "medium";
  if (score < 9) return "high";
  return "critical";
}

/** Only security-specific metadata is accepted; generic engine levels are not risk ratings. */
export function severityFromSecurityMetadata(value: unknown): SecuritySeverity {
  if (typeof value !== "string") return "unknown";
  switch (value.trim().toLowerCase()) {
    case "informational":
    case "info":
      return "informational";
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
      return "high";
    case "critical":
      return "critical";
    default:
      return "unknown";
  }
}

export function severityScore(
  severity: SecuritySeverity,
): 1 | 2 | 3 | 4 | 5 | null {
  return severity === "unknown" ? null : SEVERITY_SCORE[severity];
}

export function summarizeSecurityFindings(
  findings: readonly SecurityFinding[],
): SecuritySummary {
  const severityCounts: Record<SecuritySeverity, number> = {
    informational: 0,
    low: 0,
    medium: 0,
    high: 0,
    critical: 0,
    unknown: 0,
  };
  let highestScanner: SecuritySeverity = "unknown";
  let highestConfirmed: SecuritySeverity = "unknown";
  let introducedCount = 0;
  let unratedCount = 0;
  let unverifiedCount = 0;
  let confirmedCount = 0;

  for (const finding of findings) {
    if (finding.origin === "scanner") {
      severityCounts[finding.severity] += 1;
      if (finding.classification === "introduced") introducedCount += 1;
      if (finding.severity === "unknown") unratedCount += 1;
      if (SEVERITY_RANK[finding.severity] > SEVERITY_RANK[highestScanner]) {
        highestScanner = finding.severity;
      }
    } else if (finding.verification === "reviewer_confirmed") {
      confirmedCount += 1;
      if (SEVERITY_RANK[finding.severity] > SEVERITY_RANK[highestConfirmed]) {
        highestConfirmed = finding.severity;
      }
    } else {
      unverifiedCount += 1;
    }
  }

  return {
    scanner: {
      highestSeverity: highestScanner,
      severityCounts,
      introducedCount,
      unratedCount,
    },
    rook: {
      unverifiedCount,
      confirmedCount,
      highestConfirmedSeverity: highestConfirmed,
    },
  };
}
