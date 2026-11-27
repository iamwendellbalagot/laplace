import { describe, expect, it } from "vitest";
import type {
  QualityCapabilities,
  QualityDecision,
  QualityFinding,
  QualityRun,
} from "../../services/contracts";
import {
  buildDecisionMap,
  collectAutofixTargets,
  computeChangesVerdict,
  computeQualityGate,
  computeQualityKpis,
  DEFAULT_QUALITY_FILTERS,
  extractBoundedExcerpt,
  filterQualityFindings,
  findingId,
  groupQualityFindings,
  mapEditorDiagnosticsToQualityFindings,
  providerLanguageLookup,
  ruleDecisionId,
  summarizeCoverageState,
} from "./quality-domain";

const sampleFindings: QualityFinding[] = [
  {
    provider: "ruff",
    rule: "F401",
    message: "unused import",
    path: "a.py",
    line: 3,
    priority: "warning",
    category: "maintainability",
    fingerprint: "fp-1",
    change: "existing",
  },
  {
    provider: "eslint",
    rule: "no-undef",
    message: "x is not defined",
    path: "b.ts",
    line: 10,
    priority: "error",
    category: "correctness",
    fingerprint: "fp-2",
    change: "introduced",
  },
];

describe("quality-domain", () => {
  it("prioritizes new errors ahead of existing warnings and respects ignored filter", () => {
    const decisions = buildDecisionMap([
      {
        fingerprint: "fp-1",
        status: "ignored",
        reason: "intentional re-export",
        updatedAt: 100,
      },
    ]);
    const langs = providerLanguageLookup([
      {
        id: "ruff",
        language: "Python",
        available: true,
        description: "",
      },
      {
        id: "eslint",
        language: "JavaScript / TypeScript",
        available: true,
        description: "",
      },
    ]);

    const open = filterQualityFindings(
      sampleFindings,
      DEFAULT_QUALITY_FILTERS,
      decisions,
      langs,
    );
    expect(open).toHaveLength(1);
    expect(findingId(open[0].finding)).toBe("fp-2");

    const all = filterQualityFindings(
      sampleFindings,
      { ...DEFAULT_QUALITY_FILTERS, decision: "all" },
      decisions,
      langs,
    );
    expect(all.map((entry) => entry.finding.fingerprint)).toEqual([
      "fp-2",
      "fp-1",
    ]);
  });

  it("gates passed only on fresh completed scans with zero open errors", () => {
    const run: QualityRun = {
      id: "r1",
      completedAt: 1,
      status: "completed",
      findings: [sampleFindings[1]],
      providers: [
        {
          id: "eslint",
          language: "JavaScript / TypeScript",
          available: true,
          description: "",
        },
      ],
      warnings: [],
      sourceDigest: "abc",
    };
    const caps: QualityCapabilities = {
      languages: ["JavaScript / TypeScript"],
      providers: run.providers,
      truncated: false,
      sourceDigest: "abc",
    };
    expect(
      computeQualityGate({
        run,
        capabilities: caps,
        stale: false,
        decisions: new Map(),
      }).state,
    ).toBe("failed");

    expect(
      computeQualityGate({
        run,
        capabilities: caps,
        stale: true,
        decisions: new Map(),
      }).state,
    ).toBe("incomplete");

    const ignored = new Map<string, QualityDecision>([
      [
        "fp-2",
        {
          fingerprint: "fp-2",
          status: "ignored",
          reason: "waived",
          updatedAt: 2,
        },
      ],
    ]);
    expect(
      computeQualityGate({
        run,
        capabilities: caps,
        stale: false,
        decisions: ignored,
      }).state,
    ).toBe("passed");
  });

  it("maps active-file editor diagnostics and extracts bounded excerpts", () => {
    const mapped = mapEditorDiagnosticsToQualityFindings(
      [
        {
          severity: "error",
          message: "Bad type",
          line: 2,
          column: 4,
          source: "ts",
        },
      ],
      "src/app.ts",
    );
    expect(mapped[0].provider).toBe("editor:ts");
    expect(mapped[0].path).toBe("src/app.ts");

    const excerpt = extractBoundedExcerpt("line1\nline2\nline3\nline4", 2, 1);
    expect(excerpt.map((l) => [l.lineNumber, l.isTarget])).toEqual([
      [1, false],
      [2, true],
      [3, false],
    ]);
  });

  it("distinguishes partial lint role coverage from uncovered languages and computes KPIs", () => {
    const partialCaps: QualityCapabilities = {
      languages: ["JavaScript / TypeScript"],
      providers: [
        {
          id: "biome",
          language: "JavaScript / TypeScript",
          available: false,
          role: "lint",
          description: "Biome lint",
        },
        {
          id: "tsc",
          language: "JavaScript / TypeScript",
          available: true,
          role: "type",
          description: "TS compiler",
        },
      ],
      truncated: false,
      sourceDigest: "d",
    };
    const summary = summarizeCoverageState(partialCaps);
    expect(summary.tier).toBe("partial_role");
    expect(summary.readyCount).toBe(1);
    expect(summary.uncoveredLanguages).toEqual([]);

    const decisions = buildDecisionMap([
      {
        fingerprint: "fp-1",
        status: "ignored",
        reason: "intentional",
        updatedAt: 5,
      },
    ]);
    const kpis = computeQualityKpis(
      {
        id: "r",
        completedAt: 10,
        status: "partial",
        findings: sampleFindings,
        providers: partialCaps.providers,
        warnings: [],
        sourceDigest: "d",
        resolvedCount: 3,
      },
      decisions,
    );
    expect(kpis).toEqual({
      openTotal: 1,
      introducedCount: 1,
      errorCount: 1,
      warningCount: 0,
      ignoredCount: 1,
      resolvedCount: 3,
    });
  });

  it("supports rule-wide mutes, grouping by file/rule, changes verdicts, and safe autofix targeting", () => {
    const ruleMuted = buildDecisionMap([
      {
        fingerprint: ruleDecisionId("ruff", "F401"),
        status: "ignored",
        reason: "ignore rule globally",
        updatedAt: 20,
      },
    ]);
    const langs = providerLanguageLookup([
      { id: "ruff", language: "Python", available: true, description: "" },
      {
        id: "eslint",
        language: "JavaScript / TypeScript",
        available: true,
        description: "",
      },
    ]);
    const filtered = filterQualityFindings(
      sampleFindings,
      DEFAULT_QUALITY_FILTERS,
      ruleMuted,
      langs,
    );
    expect(filtered.map((item) => item.finding.rule)).toEqual(["no-undef"]);

    const groupedByFile = groupQualityFindings(
      sampleFindings.map((finding, index) => ({ finding, index })),
      "file",
    );
    expect(groupedByFile.map((g) => g.label)).toEqual(["b.ts", "a.py"]);

    const verdict = computeChangesVerdict({
      run: {
        id: "r2",
        completedAt: 10,
        status: "completed",
        findings: [sampleFindings[1]],
        providers: [],
        warnings: [],
        sourceDigest: "d",
        comparedTo: "r1",
        scope: "changes",
      },
      kpis: {
        openTotal: 1,
        introducedCount: 1,
        errorCount: 1,
        warningCount: 0,
        ignoredCount: 0,
        resolvedCount: 0,
      },
      coverage: summarizeCoverageState({
        languages: ["Python"],
        providers: [
          { id: "ruff", language: "Python", available: true, description: "" },
        ],
        truncated: false,
        sourceDigest: "d",
      }),
      stale: false,
    });
    expect(verdict.state).toBe("hold");

    const autofix = collectAutofixTargets(sampleFindings, new Set(["ruff"]));
    expect(autofix).toEqual({
      providers: ["ruff"],
      paths: ["a.py"],
      eligibleCount: 1,
    });
  });
});
