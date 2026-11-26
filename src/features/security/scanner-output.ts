import {
  severityFromCvss,
  severityFromSecurityMetadata,
  severityScore,
  type SecurityCategory,
  type SecurityFinding,
  type SecuritySeverity,
} from "./security-domain";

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
    const severity = severityFromSecurityMetadata(metadata?.security_severity);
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
        reportedSeverity: text(metadata?.security_severity) || undefined,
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
