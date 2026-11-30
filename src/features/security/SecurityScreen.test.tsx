import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppService } from "../../services/app-service";
import type {
  ProjectSummary,
  SecurityCapabilities,
  SecurityScanRecord,
} from "../../services/contracts";
import { SecurityScreen } from "./SecurityScreen";

const runIsolatedDeepReview = vi.hoisted(() => vi.fn());

vi.mock("./security-review", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./security-review")>()),
  runIsolatedDeepReview,
}));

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
  it("scans without requiring workspace trust and shows inline reason when Run scan is disabled", async () => {
    const service = makeService({
      getSecurityCapabilities: vi.fn(async () =>
        makeCapabilities({ databaseAvailable: false }),
      ),
    });

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
      />,
    );

    expect(
      await screen.findByText(/Download offline vulnerability database/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Trust project/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run scan/i })).toBeDisabled();
    expect(screen.getByText("Download Vuln DB")).toBeInTheDocument();
  });

  it("shows docked runtime-loading footer while checking and renders initial screen on project load even with saved scans", async () => {
    let resolveCaps!: (value: SecurityCapabilities) => void;
    const service = makeService({
      getSecurityCapabilities: vi.fn(
        () =>
          new Promise<SecurityCapabilities>((resolve) => {
            resolveCaps = resolve;
          }),
      ),
      listSecurityScans: vi.fn(async () => [makeCompletedScan()]),
    });

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
      />,
    );

    expect(screen.getByText("Checking runtimes…")).toBeInTheDocument();
    expect(screen.getByText(/Runtime --\/4/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run scan/i })).toBeDisabled();
    expect(
      await screen.findByText(/Ready to scan laplace-demo/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/SAVED SCAN HISTORY \(1\)/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        level: 2,
        name: "Avoid dynamic code evaluation via eval()",
      }),
    ).not.toBeInTheDocument();

    resolveCaps(makeCapabilities());
    await waitFor(() =>
      expect(screen.getByText(/Runtime 4\/4/i)).toBeInTheDocument(),
    );
  });

  it("supports opening a saved scan from initial screen, master-detail inspection, filtering, verification, and Deep Review tab", async () => {
    const saveSecurityReviewState = vi.fn(async () => undefined);
    const service = makeService({
      listSecurityScans: vi.fn(async () => [makeCompletedScan()]),
      saveSecurityReviewState,
    });

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Open latest report/i }),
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
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Approve & run Deep Review/i }),
      ).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: /← Initial/i }));
    expect(
      await screen.findByText(/Ready to scan laplace-demo/i),
    ).toBeInTheDocument();
  });

  it("sends a Deep Review verdict's finding to Consult Rook from its card", async () => {
    const onConsultFinding = vi.fn(async () => undefined);
    runIsolatedDeepReview.mockImplementation(
      async (options: { targetFindingIds: string[] }) => ({
        assessments: options.targetFindingIds.map((findingId) => ({
          findingId,
          verdict: "needs_context",
          confidence: "medium",
          headline: "Input source unclear",
          rationale: "The caller sits outside the excerpt.",
          nextStep: "Read the route handler.",
        })),
        findings: [],
        summary: "Reviewed one finding.",
        modelName: null,
      }),
    );
    const service = makeService({
      listSecurityScans: vi.fn(async () => [makeCompletedScan()]),
    });

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
        onConsultFinding={onConsultFinding}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Open latest report/i }),
    );
    fireEvent.click(screen.getByRole("tab", { name: /Deep Review/i }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Approve & run Deep Review/i }),
      ).toBeEnabled(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Approve & run Deep Review/i }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Consult Rook ↗" }),
    );
    await waitFor(() => expect(onConsultFinding).toHaveBeenCalledTimes(1));
    expect(onConsultFinding).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Avoid dynamic code evaluation via eval()",
      }),
      expect.objectContaining({
        verdict: "needs_context",
        headline: "Input source unclear",
      }),
    );
  });

  it("remembers the selected scan across tab unmounts/remounts in the same session", async () => {
    const service = makeService({
      listSecurityScans: vi.fn(async () => [makeCompletedScan()]),
    });

    const firstMount = render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Open latest report/i }),
    );
    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "Avoid dynamic code evaluation via eval()",
      }),
    ).toBeInTheDocument();

    firstMount.unmount();

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
      />,
    );

    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Avoid dynamic code evaluation via eval()",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Ready to scan laplace-demo/i),
    ).not.toBeInTheDocument();
  });

  it("focuses newly persisted failed scan without duplicate error cards and disables diff scopes when git is incomplete", async () => {
    const failedScan: SecurityScanRecord = {
      ...makeCompletedScan(),
      scanId: "scan-failed-1",
      lifecycle: "failed",
      fileCount: 0,
      opengrep: { results: [] },
      trivy: { Results: [] },
      errorMessage: "Snapshot failed cleanly.",
    };
    const listSecurityScans = vi
      .fn<AppService["listSecurityScans"]>()
      .mockResolvedValueOnce([makeCompletedScan()])
      .mockResolvedValueOnce([failedScan, makeCompletedScan()]);
    const service = makeService({
      getSecurityCapabilities: vi.fn(async () =>
        makeCapabilities({ gitWorktreeUsable: false }),
      ),
      listSecurityScans,
      startSecurityScan: vi.fn(async () => {
        throw new Error("Snapshot failed cleanly.");
      }),
    });

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
      />,
    );

    expect(
      await screen.findByRole("button", { name: /02.*Changes/i }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: /03.*PR diff/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /04.*Commit/i })).toBeDisabled();

    fireEvent.click(screen.getAllByRole("button", { name: /Run scan/i })[0]);

    expect(await screen.findByText(/Full project scan failed/i)).toBeVisible();
    expect(screen.getAllByText("Snapshot failed cleanly.")).toHaveLength(1);
  });

  it("resets filters and PR target branch when switching projects", async () => {
    const secondProject: ProjectSummary = {
      id: "/work/second-repo",
      name: "second-repo",
      path: "/work/second-repo",
      isGitRepository: true,
      lastOpenedUnixMs: 2,
    };
    const service = makeService({
      getSecurityCapabilities: vi.fn(async (projectId: string) =>
        makeCapabilities({
          defaultTargetBranch:
            projectId === sampleProject.id ? "main" : "master",
          gitBranches: projectId === sampleProject.id ? ["main"] : ["master"],
        }),
      ),
      listSecurityScans: vi.fn(async (projectId: string) =>
        projectId === sampleProject.id ? [makeCompletedScan()] : [],
      ),
    });

    const { rerender } = render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Open latest report/i }),
    );
    const searchInput = await screen.findByPlaceholderText(
      /Filter by file, rule, CVE, or package/i,
    );
    fireEvent.change(searchInput, { target: { value: "lodash" } });
    expect(screen.getByText("1 of 2 findings")).toBeInTheDocument();

    rerender(
      <SecurityScreen
        service={service}
        project={secondProject}
        browserPreview={false}
      />,
    );

    expect(
      await screen.findByText(/No scans recorded for second-repo/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /03.*PR diff/i }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Target branch/i)).toHaveValue("master"),
    );
  });

  it("supports Selected, Confirmed, Fix All presets, dependency toggle, and Rook Build launch", async () => {
    const launchRemediation = vi.fn(async () => undefined);
    const service = makeService({
      listSecurityScans: vi.fn(async () => [makeCompletedScan()]),
    });

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
        workspaceTrusted
        onLaunchRemediation={launchRemediation}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Open latest report/i }),
    );
    await screen.findByRole("button", { name: /Fix All \(2\)/i });

    expect(
      screen.getByRole("button", { name: /Selected \(0\)/i }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(
      screen.getByRole("button", { name: /Selected \(2\)/i }),
    ).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Unselect all" }));
    expect(
      screen.getByRole("button", { name: /Selected \(0\)/i }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /Confirmed \(0\)/i }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Confirmed \(1\)/i }),
      ).toBeEnabled(),
    );

    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[0]);
    expect(
      screen.getByRole("button", { name: /Selected \(1\)/i }),
    ).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: /Selected \(1\)/i }));
    const dialog = await screen.findByRole("dialog", {
      name: /Fix security findings with Rook/i,
    });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("1 targeted");

    fireEvent.click(
      within(dialog).getByRole("button", { name: /Fix All \(2\)/i }),
    );
    expect(dialog).toHaveTextContent("2 targeted");

    const depCheckbox = within(dialog).getByRole("checkbox", {
      name: /Include 1 dependency upgrade/i,
    });
    fireEvent.click(depCheckbox);
    expect(dialog).toHaveTextContent("1 targeted");
    fireEvent.click(depCheckbox);
    expect(dialog).toHaveTextContent("2 targeted");

    fireEvent.click(
      within(dialog).getByRole("button", { name: /Launch Rook Build/i }),
    );
    await waitFor(() => expect(launchRemediation).toHaveBeenCalledTimes(1));
    expect(launchRemediation).toHaveBeenCalledWith(
      expect.objectContaining({
        scanId: "scan-12345678",
        preset: "all",
        target: "worktree",
        findingIds: expect.arrayContaining([
          expect.stringContaining("opengrep|"),
          expect.stringContaining("trivy|"),
        ]),
      }),
    );
  });

  it("applies candidate worktree and re-scans changes from the settled remediation banner", async () => {
    const startSecurityScan = vi.fn(async () => makeCompletedScan());
    const applyWorktree = vi.fn(async () => undefined);
    const markReScanned = vi.fn();
    const service = makeService({
      listSecurityScans: vi.fn(async () => [makeCompletedScan()]),
      startSecurityScan,
    });

    render(
      <SecurityScreen
        service={service}
        project={sampleProject}
        browserPreview={false}
        workspaceTrusted
        activeWorktree={{
          changeId: "sec-1234",
          branch: "laplace/sec-1234",
          path: "/tmp/wt-sec-1234",
          baseRevision: "abcdef1234567890",
        }}
        securityBatch={{
          projectId: sampleProject.id,
          scanId: "scan-1",
          preset: "confirmed",
          findingIds: ["opengrep:src/eval.ts:12"],
          target: "worktree",
          worktreePath: "/tmp/wt-sec-1234",
          startedAt: "2026-11-27T06:00:00Z",
          status: "settled",
        }}
        onApplyRookWorktree={applyWorktree}
        onMarkRemediationReScanned={markReScanned}
      />,
    );

    const verifyButton = await screen.findByRole("button", {
      name: /Apply Worktree & Re-scan/i,
    });
    fireEvent.click(verifyButton);

    await waitFor(() => expect(applyWorktree).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(startSecurityScan).toHaveBeenCalledWith(
        sampleProject.id,
        "changes",
        undefined,
      ),
    );
    expect(markReScanned).toHaveBeenCalledWith("scan-1");
  });
});
