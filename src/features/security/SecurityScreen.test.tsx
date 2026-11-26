import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppService } from "../../services/app-service";
import type {
  ProjectSummary,
  SecurityCapabilities,
  SecurityScanRecord,
} from "../../services/contracts";
import { SecurityScreen } from "./SecurityScreen";

const sampleProject: ProjectSummary = {
  id: "/work/laplace-demo",
  name: "laplace-demo",
  path: "/work/laplace-demo",
  isGitRepository: true,
  lastOpenedUnixMs: 1,
};

function makeCapabilities(
  overrides: Partial<SecurityCapabilities> = {},
): SecurityCapabilities {
  return {
    opengrep: { engine: "opengrep", status: "available", reason: null },
    trivy: { engine: "trivy", status: "available", reason: null },
    platformSupported: true,
    rulesAvailable: true,
    rulesCount: 3,
    opengrepLicenseAvailable: true,
    trivyLicenseAvailable: true,
    databaseAvailable: true,
    rookAvailable: true,
    rookReason: null,
    rookIsolationEnforced: true,
    gitBranch: "main",
    gitBranches: ["main", "feat/security"],
    defaultTargetBranch: "main",
    networkRequired: false,
    trustRequired: false,
    ...overrides,
  };
}

function makeCompletedScan(): SecurityScanRecord {
  return {
    scanId: "scan-12345678",
    scope: "full",
    lifecycle: "completed",
    baselineRef: null,
    targetRef: "working-tree",
    prHeadRef: null,
    prTargetRef: null,
    opengrepVersion: "2.0.0",
    trivyVersion: "0.76.2",
    snapshotDigest: "abcdef0123456789",
    fileCount: 24,
    totalBytes: 42_000,
    baselineFileCount: 0,
    skippedSymlinks: 0,
    skippedSubmodules: 0,
    skippedPolicyFiles: 0,
    skippedIgnoredFiles: 0,
    skippedOversizedFiles: 0,
    opengrep: {
      results: [
        {
          check_id: "laplace.javascript.dynamic-code-eval",
          path: "src/unsafe.ts",
          start: { line: 12 },
          end: { line: 12 },
          extra: {
            message: "Avoid dynamic code evaluation via eval()",
            metadata: { securitySeverity: "high", confidence: "high" },
          },
        },
      ],
    },
    trivy: {
      Results: [
        {
          Target: "package-lock.json",
          Class: "lang-pkgs",
          Vulnerabilities: [
            {
              VulnerabilityID: "CVE-2024-0001",
              PkgName: "lodash",
              InstalledVersion: "4.17.20",
              FixedVersion: "4.17.21",
              Title: "Prototype pollution in lodash",
              Severity: "CRITICAL",
              CVSS: { nvd: { V3Score: 9.8 } },
            },
          ],
        },
      ],
    },
    baselineOpengrep: null,
    baselineTrivy: null,
    reviewFindings: [],
    verificationOverrides: {},
    warnings: [],
    errorMessage: null,
    startedAt: 1_700_000_000_000,
    completedAt: 1_700_000_005_000,
  };
}

function makeService(overrides: Partial<AppService> = {}): AppService {
  return {
    getSecurityCapabilities: vi.fn(async () => makeCapabilities()),
    installSecurityScanners: vi.fn(async () => undefined),
    downloadSecurityDatabase: vi.fn(async () => undefined),
    startSecurityScan: vi.fn(async () => makeCompletedScan()),
    listSecurityScans: vi.fn(async () => []),
    saveSecurityReviewState: vi.fn(async () => undefined),
    trustWorkspace: vi.fn(async () => undefined),
    readProjectFile: vi.fn(async () => ({
      kind: "text" as const,
      sizeBytes: 64,
      content: "const x = eval(userInput);\n",
    })),
    ...overrides,
  } as unknown as AppService;
}

describe("SecurityScreen", () => {
  it("renders a single trust gate action on untrusted projects", async () => {
    const onTrustWorkspace = vi.fn(async () => undefined);
    const service = makeService({
      getSecurityCapabilities: vi.fn(async () =>
        makeCapabilities({ trustRequired: true }),
      ),
    });

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        workspaceTrusted={false}
        onTrustWorkspace={onTrustWorkspace}
        browserPreview={false}
      />,
    );

    expect(
      await screen.findByText(/Trust required for local scanning/i),
    ).toBeInTheDocument();
    const trustButton = screen.getByRole("button", { name: "Trust project" });
    fireEvent.click(trustButton);
    await waitFor(() => expect(onTrustWorkspace).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: /Run scan/i })).toBeDisabled();
  });

  it("supports master-detail inspection, filtering, verification, and Deep Review tab", async () => {
    const saveSecurityReviewState = vi.fn(async () => undefined);
    const service = makeService({
      listSecurityScans: vi.fn(async () => [makeCompletedScan()]),
      saveSecurityReviewState,
    });

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        workspaceTrusted={true}
        browserPreview={false}
      />,
    );

    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "Avoid dynamic code evaluation via eval()",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Prototype pollution in lodash/i }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Prototype pollution in lodash/i,
      }),
    );
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Prototype pollution in lodash",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/lodash@4\.17\.20/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(saveSecurityReviewState).toHaveBeenCalledTimes(1),
    );

    fireEvent.change(
      screen.getByPlaceholderText(/Filter by file, rule, CVE, or package/i),
      { target: { value: "lodash" } },
    );
    expect(screen.getByText("1 of 2 findings")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Deep Review/i }));
    expect(
      screen.getByText(/Isolated review runtime verified/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Approve & run Deep Review/i }),
    ).toBeEnabled();
  });
});
