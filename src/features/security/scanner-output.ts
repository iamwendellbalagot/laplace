import {
  severityFromCvss,
  severityFromSecurityMetadata,
  severityScore,
  type ReviewVerification,
  type SecurityCategory,
  type SecurityFinding,
  type SecuritySeverity,
  type SecuritySummary,
} from "./security-domain";
import type {
  SecurityScanRecord,
  SecurityScanScope,
} from "../../services/contracts";

export interface NormalizedScannerReport {
  findings: SecurityFinding[];
  warnings: string[];
}

type JsonRecord = Record<string, unknown>;

const MAX_FINDINGS = 50_000;
const MAX_TEXT = 2_000;

function record(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function text(value: unknown, fallback = "", max = MAX_TEXT): string {
  return typeof value === "string" ? value.slice(0, max) : fallback;
}

function integer(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}

function normalizedPath(value: unknown, root: string): string | undefined {
  if (
    typeof value !== "string" ||
    value.length > 8_192 ||
    value.includes("\0")
  ) {
    return undefined;
  }
  const normalizedRoot = root.replaceAll("\\", "/").replace(/\/$/, "");
  const candidate = value.replaceAll("\\", "/");
  const relative = candidate.startsWith(`${normalizedRoot}/`)
    ? candidate.slice(normalizedRoot.length + 1)
    : candidate === normalizedRoot
      ? ""
      : candidate;
  const segments = relative.split("/");
  if (
    relative.startsWith("/") ||
    /^[A-Za-z]:/.test(relative) ||
    segments.some((segment) => segment === "..")
  ) {
    return undefined;
  }
  return segments.filter((segment) => segment && segment !== ".").join("/");
}

function fingerprint(parts: readonly string[]): string {
  // Stable identifier only; scanner-native fingerprints remain separately represented as rule identity.
  return parts
    .map((part) => encodeURIComponent(part))
    .join("|")
    .slice(0, 4_096);
}

function confidence(value: unknown): SecurityFinding["confidence"] {
  if (typeof value !== "string") return "unknown";
  switch (value.toLowerCase()) {
    case "high":
      return "high";
    case "medium":
      return "medium";
    case "low":
      return "low";
    default:
      return "unknown";
  }
}

function baseFinding(input: {
  id: string;
  fingerprint: string;
  category: SecurityCategory;
  title: string;
  severity: SecuritySeverity;
  reportedSeverity?: string;
  engine: string;
  ruleId: string;
  path?: string;
  startLine?: number;
  endLine?: number;
  confidence?: SecurityFinding["confidence"];
}): SecurityFinding {
  return {
    ...input,
    origin: "scanner",
    severityScore: severityScore(input.severity),
    confidence: input.confidence ?? "unknown",
    verification: "scanner_reported",
    classification: "uncertain",
    linkedFindingIds: [],
  };
}

export function normalizeOpengrepReport(
  input: unknown,
  projectRoot: string,
): NormalizedScannerReport {
  const report = record(input);
  if (!report || !Array.isArray(report.results)) {
    return {
      findings: [],
      warnings: ["Opengrep output did not contain a results array."],
    };
  }
  const warnings: string[] = [];
  const findings: SecurityFinding[] = [];
  for (const resultValue of report.results.slice(0, MAX_FINDINGS)) {
    const result = record(resultValue);
    const extra = record(result?.extra);
    if (!result || !extra) {
      warnings.push("An Opengrep result had an invalid shape and was omitted.");
      continue;
    }
    const metadata = record(extra.metadata);
    const rawPath = text(result.path);
    const path = normalizedPath(rawPath, projectRoot);
    if (!path)
      warnings.push("An Opengrep finding had an unsafe or invalid path.");
    const ruleId = text(result.check_id, "unknown-rule");
    const start = record(result.start);
    const end = record(result.end);
    const rawSecuritySeverity =
      metadata?.security_severity ?? metadata?.securitySeverity;
    const severity = severityFromSecurityMetadata(rawSecuritySeverity);
    const id = fingerprint([
      "opengrep",
      ruleId,
      path ?? "invalid-path",
      String(integer(start?.line) ?? 0),
      String(integer(start?.col) ?? 0),
    ]);
    findings.push(
      baseFinding({
        id,
        fingerprint: text(result.fingerprint, id),
        category: "source",
        title: text(extra.message, ruleId),
        severity,
        reportedSeverity: text(rawSecuritySeverity) || undefined,
        confidence: confidence(metadata?.confidence),
        engine: "opengrep",
        ruleId,
        path,
        startLine: integer(start?.line),
        endLine: integer(end?.line),
      }),
    );
  }
  if (report.results.length > MAX_FINDINGS) {
    warnings.push(`Opengrep output was capped at ${MAX_FINDINGS} findings.`);
  }
  return { findings, warnings: [...new Set(warnings)] };
}

export function normalizeTrivyReport(
  input: unknown,
  projectRoot: string,
): NormalizedScannerReport {
  const report = record(input);
  if (!report || !Array.isArray(report.Results)) {
    return {
      findings: [],
      warnings: ["Trivy output did not contain a Results array."],
    };
  }
  const findings: SecurityFinding[] = [];
  const warnings: string[] = [];
  for (const resultValue of report.Results) {
    const result = record(resultValue);
    if (!result) continue;
    const path = normalizedPath(result.Target, projectRoot);
    if (!path && typeof result.Target === "string") {
      warnings.push("A Trivy result had an unsafe or invalid target path.");
    }
    const vulnerabilities = Array.isArray(result.Vulnerabilities)
      ? result.Vulnerabilities
      : [];
    const secrets = Array.isArray(result.Secrets) ? result.Secrets : [];
    const misconfigurations = Array.isArray(result.Misconfigurations)
      ? result.Misconfigurations
      : [];
    for (const item of vulnerabilities) {
      const vulnerability = record(item);
      if (!vulnerability) continue;
      const cvssRecord = record(vulnerability.CVSS);
      const selectedCvss = chooseCvss(cvssRecord);
      const nativeSeverity = text(vulnerability.Severity);
      const severity = selectedCvss
        ? severityFromCvss(selectedCvss.score)
        : severityFromSecurityMetadata(nativeSeverity);
      const packageName = text(vulnerability.PkgName, "unknown-package");
      const version = text(vulnerability.InstalledVersion);
      const cve = text(vulnerability.VulnerabilityID) || undefined;
      const ruleId = cve ?? text(vulnerability.PkgID, packageName);
      const id = fingerprint([
        "trivy",
        path ?? "invalid-path",
        ruleId,
        packageName,
        version,
      ]);
      const finding = baseFinding({
        id,
        fingerprint: text(vulnerability.Fingerprint, id),
        category: "dependency",
        title: text(vulnerability.Title, ruleId),
        severity,
        reportedSeverity: nativeSeverity || undefined,
        engine: "trivy",
        ruleId,
        path,
      });
      if (cve) finding.cve = cve;
      if (selectedCvss) finding.cvss = selectedCvss;
      finding.package = {
        name: packageName,
        installedVersion: version || undefined,
        fixedVersion: text(vulnerability.FixedVersion) || undefined,
      };
      findings.push(finding);
    }
    for (const item of secrets) {
      const secret = record(item);
      if (!secret) continue;
      const ruleId = text(secret.RuleID, "unknown-secret-rule");
      const startLine = integer(secret.StartLine);
      const endLine = integer(secret.EndLine);
      const id = fingerprint([
        "trivy",
        path ?? "invalid-path",
        ruleId,
        String(startLine ?? 0),
      ]);
      findings.push(
        baseFinding({
          id,
          fingerprint: id,
          category: "secret",
          title: text(secret.Title, text(secret.Category, ruleId)),
          severity: severityFromSecurityMetadata(secret.Severity),
          reportedSeverity: text(secret.Severity) || undefined,
          engine: "trivy",
          ruleId,
          path,
          startLine,
          endLine,
        }),
      );
      findings[findings.length - 1].secretRedacted = true;
    }
    for (const item of misconfigurations) {
      const misconfiguration = record(item);
      if (!misconfiguration) continue;
      const cause = record(misconfiguration.CauseMetadata);
      const startLine = integer(cause?.StartLine);
      const endLine = integer(cause?.EndLine);
      const ruleId = text(misconfiguration.ID, "unknown-misconfiguration-rule");
      const id = fingerprint([
        "trivy",
        path ?? "invalid-path",
        ruleId,
        String(startLine ?? 0),
      ]);
      findings.push(
        baseFinding({
          id,
          fingerprint: id,
          category: "configuration",
          title: text(misconfiguration.Title, ruleId),
          severity: severityFromSecurityMetadata(misconfiguration.Severity),
          reportedSeverity: text(misconfiguration.Severity) || undefined,
          engine: "trivy",
          ruleId,
          path,
          startLine,
          endLine,
        }),
      );
    }
  }
  if (findings.length > MAX_FINDINGS) {
    warnings.push(`Trivy output was capped at ${MAX_FINDINGS} findings.`);
    findings.length = MAX_FINDINGS;
  }
  return { findings, warnings: [...new Set(warnings)] };
}

function chooseCvss(
  sources: JsonRecord | null,
): SecurityFinding["cvss"] | undefined {
  if (!sources) return undefined;
  for (const source of ["nvd", "ghsa", ...Object.keys(sources).sort()]) {
    const cvss = record(sources[source]);
    const score = typeof cvss?.V3Score === "number" ? cvss.V3Score : undefined;
    if (score === undefined || severityFromCvss(score) === "unknown") continue;
    return {
      score,
      version: "3.x",
      vector: text(cvss?.V3Vector) || undefined,
      source,
    };
  }
  return undefined;
}

function comparisonKey(finding: SecurityFinding): string {
  return [
    finding.engine,
    finding.category,
    finding.ruleId,
    finding.path ?? "",
    finding.cve ?? "",
    finding.package?.name ?? "",
    finding.package?.installedVersion ?? "",
  ].join("|");
}

export function classifySecurityComparison(input: {
  scope: SecurityScanScope;
  projectRoot: string;
  targetOpengrep: unknown;
  targetTrivy: unknown;
  baselineOpengrep?: unknown | null;
  baselineTrivy?: unknown | null;
}): NormalizedScannerReport {
  const targetOg = normalizeOpengrepReport(
    input.targetOpengrep,
    input.projectRoot,
  );
  const targetTr = normalizeTrivyReport(input.targetTrivy, input.projectRoot);
  const targetFindings = [...targetOg.findings, ...targetTr.findings];
  const warnings = [...targetOg.warnings, ...targetTr.warnings];

  if (
    input.scope === "full" ||
    (input.baselineOpengrep == null && input.baselineTrivy == null)
  ) {
    return {
      findings: targetFindings.map((finding) => ({
        ...finding,
        classification: "existing",
      })),
      warnings: [...new Set(warnings)],
    };
  }

  const baseOg = input.baselineOpengrep
    ? normalizeOpengrepReport(input.baselineOpengrep, input.projectRoot)
    : { findings: [], warnings: [] };
  const baseTr = input.baselineTrivy
    ? normalizeTrivyReport(input.baselineTrivy, input.projectRoot)
    : { findings: [], warnings: [] };
  const baselineFindings = [...baseOg.findings, ...baseTr.findings];
  warnings.push(...baseOg.warnings, ...baseTr.warnings);

  const baselineBuckets = new Map<string, SecurityFinding[]>();
  for (const finding of baselineFindings) {
    const key = comparisonKey(finding);
    const list = baselineBuckets.get(key) ?? [];
    list.push(finding);
    baselineBuckets.set(key, list);
  }

  const classified: SecurityFinding[] = targetFindings.map((finding) => {
    const key = comparisonKey(finding);
    const list = baselineBuckets.get(key);
    if (list && list.length > 0) {
      list.shift();
      return { ...finding, classification: "existing" };
    }
    return { ...finding, classification: "introduced" };
  });

  for (const remaining of baselineBuckets.values()) {
    for (const finding of remaining) {
      classified.push({
        ...finding,
        id: `resolved|${finding.id}`,
        classification: "resolved",
      });
    }
  }

  return { findings: classified, warnings: [...new Set(warnings)] };
}

function validVerification(value: unknown): ReviewVerification | undefined {
  return value === "scanner_reported" ||
    value === "needs_review" ||
    value === "reviewer_confirmed" ||
    value === "disputed"
    ? value
    : undefined;
}

export function applySecurityReviewState(
  scannerFindings: readonly SecurityFinding[],
  reviewFindingsRaw: readonly unknown[],
  verificationOverrides: Record<string, string>,
): SecurityFinding[] {
  const updatedScanner = scannerFindings.map((finding) => {
    const override = validVerification(verificationOverrides[finding.id]);
    return override ? { ...finding, verification: override } : finding;
  });

  const rookFindings: SecurityFinding[] = [];
  for (const entry of reviewFindingsRaw) {
    const item = record(entry);
    if (!item || item.origin !== "rook_review") continue;
    const id = text(item.id);
    const title = text(item.title);
    if (!id || !title) continue;
    const rawSeverity = text(item.severity, "unknown");
    const severity =
      rawSeverity === "informational" ||
      rawSeverity === "low" ||
      rawSeverity === "medium" ||
      rawSeverity === "high" ||
      rawSeverity === "critical"
        ? rawSeverity
        : "unknown";
    const verification =
      validVerification(verificationOverrides[id] ?? item.verification) ??
      "needs_review";
    rookFindings.push({
      id,
      fingerprint: text(item.fingerprint, id),
      origin: "rook_review",
      category:
        item.category === "source" ||
        item.category === "dependency" ||
        item.category === "secret" ||
        item.category === "configuration"
          ? item.category
          : "source",
      title,
      severity,
      severityScore: severityScore(severity),
      confidence: confidence(item.confidence),
      verification:
        verification === "scanner_reported" ? "needs_review" : verification,
      classification:
        item.classification === "introduced" ||
        item.classification === "existing" ||
        item.classification === "resolved"
          ? item.classification
          : "uncertain",
      engine: "rook",
      ruleId: text(item.ruleId, "rook.contextual-review"),
      path: text(item.path) || undefined,
      startLine: integer(item.startLine),
      endLine: integer(item.endLine),
      ...(text(item.rationale, "", 1_000).trim()
        ? { rationale: text(item.rationale, "", 1_000).trim() }
        : {}),
      linkedFindingIds: Array.isArray(item.linkedFindingIds)
        ? item.linkedFindingIds
            .filter((linked): linked is string => typeof linked === "string")
            .slice(0, 50)
        : [],
    });
  }

  return [...updatedScanner, ...rookFindings];
}

export function formatSecurityReportJson(
  scan: SecurityScanRecord,
  findings: readonly SecurityFinding[],
  summary: SecuritySummary,
): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      disclaimer:
        "Detection is not certification. No findings means none were detected within verified scan coverage.",
      scan: {
        scanId: scan.scanId,
        scope: scan.scope,
        lifecycle: scan.lifecycle,
        baselineRef: scan.baselineRef,
        targetRef: scan.targetRef,
        prHeadRef: scan.prHeadRef,
        prTargetRef: scan.prTargetRef,
        opengrepVersion: scan.opengrepVersion,
        trivyVersion: scan.trivyVersion,
        snapshotDigest: scan.snapshotDigest,
        fileCount: scan.fileCount,
        totalBytes: scan.totalBytes,
        baselineFileCount: scan.baselineFileCount,
        warnings: scan.warnings,
        startedAt: scan.startedAt,
        completedAt: scan.completedAt,
      },
      summary,
      findings,
    },
    null,
    2,
  );
}

export function formatSecurityReportMarkdown(
  scan: SecurityScanRecord,
  findings: readonly SecurityFinding[],
  summary: SecuritySummary,
): string {
  const lines: string[] = [
    `# Security Report (${scan.scope})`,
    "",
    `- Scan ID: \`${scan.scanId}\``,
    `- Status: \`${scan.lifecycle}\``,
    `- Snapshot files scanned: ${scan.fileCount} (${scan.totalBytes} bytes)`,
    `- Snapshot digest: \`${scan.snapshotDigest || "n/a"}\``,
    `- Scanner highest severity: **${summary.scanner.highestSeverity}** (introduced: ${summary.scanner.introducedCount}, unrated: ${summary.scanner.unratedCount})`,
    `- Rook Deep Review: ${summary.rook.confirmedCount} confirmed, ${summary.rook.unverifiedCount} unverified`,
    "",
    "> Detection is not certification. Source lines and secret values are omitted.",
    "",
  ];
  if (scan.warnings.length > 0) {
    lines.push("## Coverage notes", "");
    for (const warning of scan.warnings) {
      lines.push(`- ${warning}`);
    }
    lines.push("");
  }
  lines.push("## Findings", "");
  if (findings.length === 0) {
    lines.push("No findings detected within verified scan coverage.");
  } else {
    for (const finding of findings) {
      const location = finding.path
        ? `\`${finding.path}${finding.startLine ? `:${finding.startLine}` : ""}\``
        : "workspace";
      const pkg = finding.package
        ? ` | pkg: \`${finding.package.name}${finding.package.installedVersion ? `@${finding.package.installedVersion}` : ""}\`${finding.package.fixedVersion ? ` -> \`${finding.package.fixedVersion}\`` : ""}`
        : "";
      lines.push(
        `- **[${finding.severity.toUpperCase()}]** (${finding.origin}, ${finding.classification}, ${finding.verification}) ${finding.title} — ${location} (\`${finding.ruleId}\`)${pkg}`,
      );
    }
  }
  return lines.join("\n");
}
