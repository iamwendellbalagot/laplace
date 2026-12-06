import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/App";

vi.mock("../../src/features/terminal/TerminalPanel", () => ({
  TerminalPanel: () => <div aria-label="Workspace terminal" />,
}));

vi.mock("../../src/features/editor/CodeEditor", () => {
  const MockEditor = ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="Code editor"
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  );
  return {
    CodeEditor: MockEditor,
    MemoCodeEditor: MockEditor,
  };
});
import {
  AppServiceError,
  type AppService,
} from "../../src/services/app-service";
import type {
  ProjectEntry,
  ProjectFileRead,
  ProjectSummary,
  UiPreferences,
} from "../../src/services/contracts";
import { DEFAULT_PREFERENCES, useAppStore } from "../../src/state/app-store";
import { useRookStore } from "../../src/state/rook-store";
import { useWorkspaceStore } from "../../src/state/workspace-store";
import { createDefaultSplitLayout } from "../../src/features/editor/split-layout";

const project: ProjectSummary = {
  id: "/tmp/laplace fixture",
  name: "laplace fixture",
  path: "/tmp/laplace fixture",
  isGitRepository: false,
  lastOpenedUnixMs: 1,
};

const entries: ProjectEntry[] = [
  { name: "src", relativePath: "src", kind: "directory" },
  { name: "README.md", relativePath: "README.md", kind: "file" },
];

const textPreview: ProjectFileRead = {
  kind: "text",
  sizeBytes: 13,
  content: "hello, Laplace!",
};

function serviceFixture(overrides: Partial<AppService> = {}) {
  const service: AppService = {
    listLocalBranches: vi.fn(),
    switchLocalBranch: vi.fn(),
    chooseQualityReport: vi.fn(async () => null),
    importQualitySarif: vi.fn(),
    getQualityCapabilities: vi.fn(async () => ({
      languages: [],
      providers: [],
      truncated: false,
      sourceDigest: "",
    })),
    startQualityScan: vi.fn(),
    listQualityScans: vi.fn(async () => []),
    cancelQualityScan: vi.fn(async () => undefined),
    listQualityDecisions: vi.fn(async () => []),
    saveQualityDecision: vi.fn(async () => []),
    pruneQualityHistory: vi.fn(async () => []),
    listenQualityProgress: vi.fn(async () => () => undefined),
    listenQualityInstallProgress: vi.fn(async () => () => undefined),
    installQualityTools: vi.fn(async () => undefined),
    removeQualityTools: vi.fn(async () => undefined),
    applyQualityAutofix: vi.fn(async () => ({
      modifiedFiles: [],
      providersRun: [],
      warnings: [],
    })),
    getSecurityCapabilities: vi.fn(async () => ({
      opengrep: {
        engine: "opengrep" as const,
        status: "missing" as const,
        reason: "Scanner not provisioned in test fixture.",
      },
      trivy: {
        engine: "trivy" as const,
        status: "missing" as const,
        reason: "Scanner not provisioned in test fixture.",
      },
      platformSupported: true,
      rulesAvailable: false,
      databaseAvailable: false,
      networkRequired: false,
      trustRequired: true,
    })),
    listCustomProviders: vi.fn(async () => ({ path: "", providers: [] })),
    upsertCustomProvider: vi.fn(async () => ({ path: "", providers: [] })),
    removeCustomProvider: vi.fn(async () => ({ path: "", providers: [] })),
    installSecurityScanners: vi.fn(async () => undefined),
    downloadSecurityDatabase: vi.fn(async () => undefined),
    startSecurityScan: vi.fn(),
    listSecurityScans: vi.fn(async () => []),
    saveSecurityReviewState: vi.fn(async () => undefined),
    ping: vi.fn(async () => ({
      schemaVersion: 1 as const,
      operationId: "op-ui-1",
      status: "ok" as const,
      message: "ok",
    })),
    listen: vi.fn(async () => () => undefined),
    getPreferences: vi.fn(async () => DEFAULT_PREFERENCES),
    updatePreferences: vi.fn(async (preferences: UiPreferences) => preferences),
    getRookDevSettings: vi.fn(async () => ({
      enabled: false,
      checkoutPath: null,
    })),
    setRookDevCheckout: vi.fn(async (checkoutPath: string | null) => ({
      enabled: false,
      checkoutPath,
    })),
    chooseRookCheckout: vi.fn(async () => null),
    chooseProjectDirectory: vi.fn(async () => null),
    openProject: vi.fn(async () => project),
    getRecentProjects: vi.fn(async () => []),
    listProjectEntries: vi.fn(async () => ({ entries, truncated: false })),
    listProjectFiles: vi.fn(async () => ["README.md"]),
    replaceProjectText: vi.fn(async () => ({
      schemaVersion: 1,
      operationId: "op",
      replacedMatches: 0,
      replacedFiles: 0,
      skippedFiles: 0,
    })),
    createProjectEntry: vi.fn(async (_id, relativePath, kind) => ({
      name: relativePath.split("/").at(-1) ?? relativePath,
      relativePath,
      kind,
    })),
    renameProjectEntry: vi.fn(async (_id, _from, toRelativePath) => ({
      name: toRelativePath.split("/").at(-1) ?? toRelativePath,
      relativePath: toRelativePath,
      kind: "file" as const,
    })),
    deleteProjectEntry: vi.fn(async () => true),
    searchProjectText: vi.fn(async () => ({
      schemaVersion: 1,
      operationId: "op-search",
      files: [],
      totalMatches: 0,
      searchedFiles: 0,
      truncated: false,
    })),
    loadWorkspaceContinuity: vi.fn(async () => ({ layout: null, drafts: [] })),
    saveWorkspaceLayout: vi.fn(async () => undefined),
    saveEditorDraft: vi.fn(async () => undefined),
    deleteEditorDraft: vi.fn(async () => undefined),
    pruneProjectExecutions: vi.fn(async () => 0),
    compareExecutions: vi.fn(async () => ({
      id: "cmp-1",
      projectId: project.id,
      changeId: null,
      label: "pnpm test",
      baselineExecutionId: "e1",
      candidateExecutionId: "e2",
      baseline: {
        executionId: "e1",
        present: true,
        command: "pnpm test",
        sourceDigest: "aaa",
        status: "passed",
        exitCode: 0,
        startedAt: 1,
        finishedAt: 2,
        environment: null,
      },
      candidate: {
        executionId: "e2",
        present: true,
        command: "pnpm test",
        sourceDigest: "bbb",
        status: "passed",
        exitCode: 0,
        startedAt: 3,
        finishedAt: 4,
        environment: null,
      },
      normalization: {
        stripAnsi: true,
        stripTimestamps: false,
        stripDurations: false,
        trimTrailingWhitespace: false,
      },
      outcome: "equal" as const,
      outputsEqual: true,
      warnings: [],
      sharedServices: [],
      diffLines: [],
      diffTruncated: false,
      observedScope: "Observed",
      notCheckedScope: "Not checked",
      createdAt: 5,
    })),
    listBehaviorComparisons: vi.fn(async () => []),
    deleteBehaviorComparison: vi.fn(async () => undefined),
    getCapabilitiesSnapshot: vi.fn(async () => ({
      runtimeSource: "disk_fallback",
      arbitraryMcpEnabled: false,
      projectTrusted: false,
      unreviewedProjectChanges: false,
      changedProjectAreas: [],
      acknowledgedAt: null,
      skillDirectories: { project: ".rook/skills", global: "~/.rook/skills" },
      mcpConfigPaths: {
        project: ".pi/mcp.json",
        global: "~/.pi/agent/mcp.json",
      },
      skills: [],
      mcpServers: [],
      mcpErrors: [],
      workspaceProviders: [],
      parityInventory: [],
      recentActivity: [],
    })),
    saveSkill: vi.fn(async () => ({}) as never),
    deleteSkill: vi.fn(async () => ({}) as never),
    importExternalSkill: vi.fn(async () => ({}) as never),
    inspectSkillSource: vi.fn(
      async (_projectId: string, name: string, scope: string) => ({
        name,
        scope,
        skillFilePath: ".rook/skills/a/SKILL.md",
        digest: "d1",
        content: "# Skill",
        truncated: false,
      }),
    ),
    getMcpRuntimeStatus: vi.fn(async () => ({
      live: false,
      servers: [],
      issues: [],
    })),
    runMcpServerAction: vi.fn(async () => ({ notices: [] })),
    updateMcpServerConfig: vi.fn(async () => ({
      runtimeSource: "rook_stdio",
      arbitraryMcpEnabled: false,
      projectTrusted: true,
      unreviewedProjectChanges: false,
      changedProjectAreas: [],
      acknowledgedAt: null,
      skillDirectories: { project: ".rook/skills", global: "~/.rook/skills" },
      mcpConfigPaths: {
        project: ".pi/mcp.json",
        global: "~/.pi/agent/mcp.json",
      },
      skills: [],
      mcpServers: [],
      mcpErrors: [],
      workspaceProviders: [],
      parityInventory: [],
      recentActivity: [],
    })),
    acknowledgeWorkspaceCapabilities: vi.fn(async () => ({
      runtimeSource: "disk_fallback",
      arbitraryMcpEnabled: false,
      projectTrusted: true,
      unreviewedProjectChanges: false,
      changedProjectAreas: [],
      acknowledgedAt: 1,
      skillDirectories: { project: ".rook/skills", global: "~/.rook/skills" },
      mcpConfigPaths: {
        project: ".pi/mcp.json",
        global: "~/.pi/agent/mcp.json",
      },
      skills: [],
      mcpServers: [],
      mcpErrors: [],
      workspaceProviders: [],
      parityInventory: [],
      recentActivity: [],
    })),
    getRuntimeDiagnostics: vi.fn(async () => ({
      appVersion: "0.1.0",
      os: "macos",
      arch: "aarch64",
      buildProfile: "development",
      schemaVersion: 8,
      expectedSchemaVersion: 8,
      backupCount: 0,
      rookSource: "dev_checkout",
      rookVersion: null,
      nodeVersion: null,
      rookError: null,
      networkPolicy: "No telemetry.",
    })),
    listRunConfigs: vi.fn(async () => ({
      layout: {
        packageManager: null,
        layout: "non_js",
        workspacePackages: [],
        warnings: [],
      },
      configs: [],
    })),
    listRunInstances: vi.fn(async () => []),
    startRunConfig: vi.fn(async (_projectId: string, name: string) => ({
      id: "run-1",
      workspaceId: project.id,
      name,
      program: "echo",
      args: [],
      cwd: null,
      status: "running",
      port: null,
      detectedUrl: null,
      sharedServices: [],
      exitCode: null,
      output: "",
      startedAt: 1,
      finishedAt: null,
    })),
    stopRunConfig: vi.fn(async (_projectId: string, instanceId: string) => ({
      id: instanceId,
      workspaceId: project.id,
      name: "dev",
      program: "echo",
      args: [],
      cwd: null,
      status: "stopped",
      port: null,
      detectedUrl: null,
      sharedServices: [],
      exitCode: 0,
      output: "",
      startedAt: 1,
      finishedAt: 2,
    })),
    listenRunEvents: vi.fn(async () => () => undefined),
    getFileContext: vi.fn(async (_projectId: string, relativePath: string) => ({
      filePath: relativePath,
      language: "typescript",
      fileDigest: "d1",
      symbols: [],
      activeSymbol: null,
      queriedSymbol: null,
      symbolReferences: [],
      imports: [],
      importers: [],
      relatedTests: [],
      annotation: null,
      pinnedLinks: [],
      indexedFileCount: 1,
      truncated: false,
      cancelled: false,
    })),
    getFileHistory: vi.fn(async (_projectId: string, relativePath: string) => ({
      filePath: relativePath,
      commits: [],
      checkpoints: [],
      notes: [],
      checks: [],
    })),
    getSystemContext: vi.fn(async () => ({
      modules: [],
      edges: [],
      relationships: [],
      annotations: [],
      pinnedLinks: [],
      recentCommits: [],
      indexedFileCount: 0,
      truncated: false,
      cancelled: false,
    })),
    cancelContextIndex: vi.fn(async () => true),
    saveContextAnnotation: vi.fn(
      async (
        _projectId: string,
        targetKind: "file" | "module",
        targetKey: string,
        summary: string,
      ) => ({
        id: "ctx-ann-1",
        targetKind,
        targetKey,
        summary,
        provenance: "developer_confirmed" as const,
        sourceDigest: "d1",
        stale: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    ),
    deleteContextAnnotation: vi.fn(async () => undefined),
    readProjectFile: vi.fn(async () => textPreview),
    saveProjectFile: vi.fn(async () => true),
    getWorkspacePulse: vi.fn(async () => ({
      projectId: project.id,
      isGitRepository: false,
      branch: null,
      headSha: null,
      ahead: 0,
      behind: 0,
      dirtyCount: 0,
      untrackedCount: 0,
      latestExecutionStatus: null,
      latestExecutionCommand: null,
      latestExecutionDigest: null,
      latestExecutionAt: null,
      activeBuildRunning: false,
    })),
    startWorkspaceWatcher: vi.fn(async () => undefined),
    stopWorkspaceWatcher: vi.fn(async () => undefined),
    listenWorkspaceFsChanged: vi.fn(async () => () => undefined),
    gitStatus: vi.fn(async () => ({ branch: "main", files: [] })),
    gitDiff: vi.fn(async () => ""),
    startTerminal: vi.fn(async () => undefined),
    writeTerminal: vi.fn(async () => undefined),
    stopTerminal: vi.fn(async () => undefined),
    getWorkspaceTrust: vi.fn(async () => false),
    trustWorkspace: vi.fn(async () => undefined),
    untrustWorkspace: vi.fn(async () => undefined),
    getWorkspaceReview: vi.fn(async () => ({
      reviewId: "ws-rev-1",
      branch: "main",
      headRevision: "abc123",
      sourceDigest: "def456",
      changedFiles: [],
      gitOperationInProgress: false,
      hasFreshPassingCheck: false,
      comments: [],
      lastCheckpointDigest: null,
      lastCheckpointLabel: null,
      lastCheckpointAt: null,
      changedSinceCheckpoint: [],
      lastCommitSha: null,
    })),
    getPullRequestContext: vi.fn(async () => ({
      repository: "",
      headBranch: "main",
      baseBranch: "main",
      commits: [],
      diff: "",
      template: "",
      ghAvailable: false,
      ghAuthenticated: false,
      existingPrUrl: null,
      headPublished: true,
      pushRemote: "origin",
    })),
    createDraftPullRequest: vi.fn(async () => ""),
    saveWorkspaceCheckpoint: vi.fn(async () => ({
      reviewId: "ws-rev-1",
      branch: "main",
      headRevision: "abc123",
      sourceDigest: "def456",
      changedFiles: [],
      gitOperationInProgress: false,
      hasFreshPassingCheck: false,
      comments: [],
      lastCheckpointDigest: "def456",
      lastCheckpointLabel: "Manual checkpoint",
      lastCheckpointAt: 2,
      changedSinceCheckpoint: [],
      lastCommitSha: null,
    })),
    deleteWorkspaceCheckpoint: vi.fn(async () => ({
      reviewId: "ws-rev-1",
      branch: "main",
      headRevision: "head",
      sourceDigest: "digest",
      changedFiles: [],
      gitOperationInProgress: false,
      hasFreshPassingCheck: false,
      comments: [],
      lastCheckpointDigest: null,
      lastCheckpointLabel: null,
      lastCheckpointAt: null,
      changedSinceCheckpoint: [],
      lastCommitSha: null,
    })),
    addWorkspaceReviewComment: vi.fn(
      async (
        _projectId: string,
        filePath: string,
        body: string,
        lineNumber?: number,
      ) => ({
        id: "cmt-ws-1",
        changeId: "ws-rev-1",
        filePath,
        lineNumber: lineNumber ?? null,
        body,
        resolved: false,
        createdAt: 1,
      }),
    ),
    revertWorkspaceFile: vi.fn(async () => ({
      reviewId: "ws-rev-1",
      branch: "main",
      headRevision: "abc123",
      sourceDigest: "def456",
      changedFiles: [],
      gitOperationInProgress: false,
      hasFreshPassingCheck: false,
      comments: [],
      lastCheckpointDigest: null,
      lastCheckpointLabel: null,
      lastCheckpointAt: null,
      changedSinceCheckpoint: [],
      lastCommitSha: null,
    })),
    revertWorkspaceHunk: vi.fn(async () => ({
      reviewId: "ws-rev-1",
      branch: "main",
      headRevision: "abc123",
      sourceDigest: "def456",
      changedFiles: [],
      gitOperationInProgress: false,
      hasFreshPassingCheck: false,
      comments: [],
      lastCheckpointDigest: null,
      lastCheckpointLabel: null,
      lastCheckpointAt: null,
      changedSinceCheckpoint: [],
      lastCommitSha: null,
    })),
    getWorkspaceImpactReport: vi.fn(async () => ({
      projectId: "/work/project",
      sourceDigest: "def456",
      changedFilesCount: 0,
      files: [],
      warnings: [],
      recommendedChecks: [],
    })),
    getGitIdentity: vi.fn(async () => ({
      name: null,
      email: null,
      suggestion: null,
    })),
    setGitIdentity: vi.fn(async () => ({
      name: null,
      email: null,
      suggestion: null,
    })),
    commitWorkspaceReview: vi.fn(
      async (
        _projectId: string,
        selectedPaths: string[],
        commitMessage: string,
      ) => ({
        id: "int-ws-1",
        changeId: "ws-rev-1",
        projectId: project.id,
        baseHead: "abc123",
        approvedSourceDigest: "def456",
        commitMessage,
        selectedPaths,
        status: "succeeded" as const,
        commitSha: "deadbeef1234",
        errorDetail: null,
        createdAt: 1,
        updatedAt: 2,
      }),
    ),
    readGitFileDiffPair: vi.fn(async (_projectId: string, path: string) => ({
      path,
      status: "modified",
      kind: "text" as const,
      original: "",
      modified: "",
    })),
    toggleReviewCommentResolved: vi.fn(
      async (_projectId: string, commentId: string, resolved: boolean) => ({
        id: commentId,
        changeId: "change1",
        filePath: "src/index.ts",
        lineNumber: null,
        body: "Note",
        resolved,
        createdAt: 1,
      }),
    ),
    createCandidateWorktree: vi.fn(
      async (_projectId: string, changeId: string) => ({
        changeId,
        path: "/tmp/candidate",
        branch: `laplace/${changeId}`,
        baseRevision: "abc123",
      }),
    ),
    inspectWorktreeExperiment: vi.fn(
      async (_projectId: string, worktreePath: string) => ({
        worktreePath,
        branch: "laplace/exp-1",
        files: [],
        conflictCount: 0,
      }),
    ),
    applyWorktreeExperiment: vi.fn(async () => ({
      appliedFiles: [],
      removedWorktree: true,
    })),
    discardWorktreeExperiment: vi.fn(async () => true),
    listProjectSymbols: vi.fn(async () => []),
    listExecutions: vi.fn(async () => []),
    listProjectRecipes: vi.fn(async () => []),
    runProjectRecipe: vi.fn(async () => ({
      id: "exec-1",
      projectId: project.id,
      changeId: null,
      program: "pnpm",
      args: ["test"],
      sourceDigest: "abc123",
      files: [],
      status: "passed" as const,
      exitCode: 0,
      output: "",
      startedAt: 1,
      finishedAt: 2,
    })),
    cancelCheck: vi.fn(async () => undefined),
    startRookAsk: vi.fn(async (sessionId: string) => ({
      sessionId,
      workspaceId: "file:///tmp/project",
      rookVersion: "0.1.6",
      mode: "ask" as const,
      capabilities: { buildSessions: false },
      providers: [],
      currentModel: null,
    })),
    startRookBuild: vi.fn(async (sessionId: string) => ({
      sessionId,
      workspaceId: "file:///tmp/project",
      rookVersion: "0.1.6",
      mode: "build" as const,
      sandbox: { enabled: true, runtime: "seatbelt" as const, available: true },
      capabilities: { mode: "build", buildSessions: true },
      providers: [],
      currentModel: null,
    })),
    listRookModels: vi.fn(async () => ({ models: [], currentModel: null })),
    selectRookModel: vi.fn(async (_sessionId: string, model) => model),
    loginRookProvider: vi.fn(async () => ({
      providers: [],
      models: [],
      currentModel: null,
    })),
    respondRookAuthPrompt: vi.fn(async () => undefined),
    cancelRookLogin: vi.fn(async () => undefined),
    openRookAuthUrl: vi.fn(async () => undefined),
    promptRookAsk: vi.fn(async () => undefined),
    listenRook: vi.fn(async () => () => undefined),
    stopRookAsk: vi.fn(async () => undefined),
    listRookSessions: vi.fn(async () => []),
    newRookSession: vi.fn(async () => "new-session"),
    loadRookSession: vi.fn(async () => undefined),
    getRookSessionHistory: vi.fn(async () => []),
    cancelRookAsk: vi.fn(async () => undefined),
    respondRookPermission: vi.fn(async () => undefined),
    getRookAutoApprove: vi.fn(async () => false),
    setRookAutoApprove: vi.fn(async () => true),
    compactRookSession: vi.fn(async () => ({})),
    setRookThinkingLevel: vi.fn(async () => ({})),
    runCheck: vi.fn(
      async (_projectId: string, program: string, args: string[]) => ({
        id: "execution-test",
        projectId: project.id,
        changeId: null,
        program,
        args,
        sourceDigest: "digest",
        files: ["src/main.ts"],
        status: "passed" as const,
        exitCode: 0,
        output: "ok",
        startedAt: 1,
        finishedAt: 2,
      }),
    ),
    listenTerminal: vi.fn(async () => () => undefined),
    ...overrides,
  };
  return { service };
}

beforeEach(() => {
  const initialLayout = createDefaultSplitLayout();
  useAppStore.setState({
    page: "home",
    preferences: DEFAULT_PREFERENCES,
    searchFocusNonce: 0,
    rightPanelTab: "rook",
    rookExpanded: false,
    bottomDrawerTab: "terminal",
  });
  useWorkspaceStore.setState({
    windows: [],
    activeWindowId: null,
    activeProject: undefined,
    recentProjects: [],
    workspaceTrusted: false,
    workspacePulse: null,
    projectEntries: [],
    projectEntriesTruncated: false,
    projectDirectory: "",
    selectedFilePath: undefined,
    selectedFile: undefined,
    documents: [],
    activeDocumentKey: undefined,
    editorLayout: initialLayout,
    focusedGroupId: initialLayout.id,
    savingFiles: false,
    projectPending: false,
    projectError: undefined,
    workspaceSyncVersion: 0,
    lastSyncedAt: undefined,
    executions: [],
    projectRecipes: [],
    reviewInitialSelectedPaths: undefined,
    reviewBaseline: "head",
    editorGitStatus: undefined,
  });
  useRookStore.getState().resetForProjectSwitch("");
});

describe("reference application shell", () => {
  it("shows honest first-run state without claiming a project or connected Rook", async () => {
    const { service } = serviceFixture();
    render(<App service={service} />);

    expect(
      await screen.findByRole("heading", { name: /Local workspace/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("No workspace")).toBeInTheDocument();
    expect(service.ping).not.toHaveBeenCalled();
    expect(service.getPreferences).toHaveBeenCalledOnce();
  });

  it("renders an explicit browser preview without making native calls", async () => {
    const { service } = serviceFixture();
    render(<App service={service} browserPreview />);

    expect(
      await screen.findByRole("heading", { name: /Local workspace/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Browser preview · native actions off/i),
    ).toBeInTheDocument();
    expect(service.getPreferences).not.toHaveBeenCalled();
    expect(service.getRecentProjects).not.toHaveBeenCalled();
    expect(service.listen).not.toHaveBeenCalled();

    expect(
      screen.getByRole("button", { name: /desktop app only/i }),
    ).toBeDisabled();
    expect(service.chooseProjectDirectory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(
      screen.getByText(/Diagnostics require the native desktop app/i),
    ).toBeInTheDocument();
  });

  it("opens, edits, and saves a project file from the lazy explorer", async () => {
    const { service } = serviceFixture({
      getWorkspaceTrust: vi.fn(async () => true),
      chooseProjectDirectory: vi.fn(async () => project.path),
      listProjectEntries: vi.fn(async (_projectId: string, directory = "") => {
        if (directory === "src") {
          return {
            entries: [
              {
                name: "README.md",
                relativePath: "src/README.md",
                kind: "file" as const,
              },
            ],
            truncated: false,
          };
        }
        return { entries, truncated: false };
      }),
    });
    render(<App service={service} />);
    await screen.findByRole("heading", { name: /Local workspace/i });
    fireEvent.click(
      screen.getByRole("button", { name: "Open project folder" }),
    );

    expect(
      await screen.findByRole("complementary", { name: "Project files" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("README.md")).toBeInTheDocument();
    expect(service.openProject).toHaveBeenCalledWith(project.path);
    expect(service.listProjectEntries).toHaveBeenCalledWith(project.id);
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh project folder" }),
    );
    await waitFor(() =>
      expect(service.listProjectEntries).toHaveBeenCalledWith(project.id, ""),
    );
    fireEvent.click(screen.getByRole("button", { name: "src" }));
    await waitFor(() =>
      expect(service.listProjectEntries).toHaveBeenLastCalledWith(
        project.id,
        "src",
      ),
    );
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "README.md" })).toHaveLength(
        2,
      ),
    );
    const readmeButtons = screen.getAllByRole("button", {
      name: "README.md",
    });
    fireEvent.click(readmeButtons[0]);
    const editor = await screen.findByRole("textbox", { name: "Code editor" });
    expect(editor).toHaveValue("hello, Laplace!");
    expect(service.readProjectFile).toHaveBeenCalledWith(
      project.id,
      "src/README.md",
    );
    fireEvent.change(editor, { target: { value: "updated source" } });
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() =>
      expect(service.saveProjectFile).toHaveBeenCalledWith(
        project.id,
        "src/README.md",
        "hello, Laplace!",
        "updated source",
      ),
    );
    await waitFor(() => expect(screen.getByText("Saved")).toBeInTheDocument());
    expect(service.ping).not.toHaveBeenCalled();
  });

  it("opens nested files using their project-relative path exactly once", async () => {
    const { service } = serviceFixture({
      getWorkspaceTrust: vi.fn(async () => true),
      chooseProjectDirectory: vi.fn(async () => project.path),
      listProjectEntries: vi.fn(async (_projectId: string, directory = "") => {
        if (directory === "src") {
          return {
            entries: [
              {
                name: "nested",
                relativePath: "src/nested",
                kind: "directory" as const,
              },
            ],
            truncated: false,
          };
        }
        if (directory === "src/nested") {
          return {
            entries: [
              {
                name: "main.ts",
                relativePath: "src/nested/main.ts",
                kind: "file" as const,
              },
            ],
            truncated: false,
          };
        }
        return { entries, truncated: false };
      }),
    });
    render(<App service={service} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open project folder" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "src" }));
    fireEvent.click(await screen.findByRole("button", { name: "nested" }));
    fireEvent.click(await screen.findByRole("button", { name: "main.ts" }));

    expect(
      await screen.findByRole("textbox", { name: "Code editor" }),
    ).toHaveValue("hello, Laplace!");
    expect(service.readProjectFile).toHaveBeenCalledWith(
      project.id,
      "src/nested/main.ts",
    );
  });

  it("keeps an edited buffer dirty when the backend detects a save conflict", async () => {
    const { service } = serviceFixture({
      getWorkspaceTrust: vi.fn(async () => true),
      chooseProjectDirectory: vi.fn(async () => project.path),
      saveProjectFile: vi.fn(async () => {
        throw new AppServiceError(
          "project_file_conflict",
          "The file changed on disk.",
          "op-conflict",
          false,
        );
      }),
    });
    render(<App service={service} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open project folder" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "README.md" }));
    const editor = await screen.findByRole("textbox", { name: "Code editor" });
    fireEvent.change(editor, { target: { value: "my edits" } });
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file changed on disk.",
    );
    expect(screen.getByText("Modified")).toBeInTheDocument();
    expect(editor).toHaveValue("my edits");
  });

  it("restores a recent project only after the user selects it", async () => {
    const { service } = serviceFixture({
      getRecentProjects: vi.fn(async () => [project]),
    });
    render(<App service={service} />);
    const recent = await screen.findByRole("button", {
      name: /laplace fixture/i,
    });
    expect(service.openProject).not.toHaveBeenCalled();

    fireEvent.click(recent);
    expect(
      await screen.findByRole("complementary", { name: "Project files" }),
    ).toBeInTheDocument();
    expect(service.openProject).toHaveBeenCalledWith(project.path);
  });

  it("shows themed discard confirmation modal when closing a dirty tab", async () => {
    const { service } = serviceFixture({
      getRecentProjects: vi.fn(async () => [project]),
    });
    render(<App service={service} />);
    fireEvent.click(
      await screen.findByRole("button", { name: /laplace fixture/i }),
    );
    await screen.findByRole("complementary", { name: "Project files" });
    fireEvent.click(screen.getByRole("button", { name: "README.md" }));
    const editor = await screen.findByRole("textbox", { name: /Code editor/ });
    fireEvent.change(editor, { target: { value: "dirty buffer" } });
    fireEvent.click(screen.getByRole("button", { name: /Close README\.md/i }));
    expect(
      await screen.findByRole("heading", {
        name: "Save changes before closing?",
      }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("textbox", { name: /Code editor/ })).toHaveValue(
      "dirty buffer",
    );
  });

  it("shows structured Rook startup errors", async () => {
    const { service } = serviceFixture({
      chooseProjectDirectory: vi.fn(async () => project.path),
      startRookAsk: vi.fn(async () => {
        throw {
          code: "rook_unavailable",
          message: "Install Rook or configure its executable path.",
          retryable: false,
        };
      }),
    });
    render(<App service={service} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open project folder" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Install Rook or configure its executable path.",
    );
  });

  it("renders provider login and model selection when Rook advertises those capabilities", async () => {
    const provider = {
      id: "openai",
      name: "OpenAI",
      configured: false,
      source: "provider" as const,
      authMethods: [
        { type: "api_key" as const, name: "API key", loginLabel: "API key" },
      ],
    };
    const model = {
      provider: "openai",
      id: "gpt-test",
      name: "Test model",
      source: "provider" as const,
    };
    const { service } = serviceFixture({
      getWorkspaceTrust: vi.fn(async () => true),
      chooseProjectDirectory: vi.fn(async () => project.path),
      startRookAsk: vi.fn(async (sessionId) => ({
        sessionId,
        workspaceId: "file:///tmp/project",
        rookVersion: "0.1.7",
        capabilities: {
          buildSessions: false,
          providerControls: { login: true },
          modelCatalog: true,
        },
        providers: [provider],
        currentModel: null,
      })),
      listRookModels: vi.fn(async () => ({
        models: [model],
        currentModel: null,
      })),
      loginRookProvider: vi.fn(async () => ({
        providers: [{ ...provider, configured: true }],
        models: [model],
        currentModel: model,
      })),
    });
    render(<App service={service} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open project folder" }),
    );
    await waitFor(() => expect(service.openProject).toHaveBeenCalled());
    await waitFor(() => expect(service.startRookAsk).toHaveBeenCalled());
    expect(
      await screen.findByRole("button", { name: /Choose model/i }),
    ).toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole("button", { name: /Choose model/i }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Select Model" }),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /Test model/ }));
    fireEvent.click(screen.getByRole("button", { name: "API key" }));
    await waitFor(() =>
      expect(service.loginRookProvider).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        "openai",
        "api_key",
      ),
    );
    await waitFor(() =>
      expect(service.selectRookModel).toHaveBeenCalledWith(
        expect.any(String),
        model,
      ),
    );
    expect(
      await screen.findByRole("button", { name: /Test model/ }),
    ).toBeInTheDocument();
  });

  it("shows provider setup inside the model picker without project trust", async () => {
    const provider = {
      id: "RONE_Models",
      name: "RONE Models",
      configured: true,
      source: "workspace" as const,
      endpoint: "https://rone.example/v1",
      endpointFingerprint: "endpoint-fingerprint",
      missingEnvironmentVariables: ["RDSEC_API_KEY"],
      authMethods: [],
    };
    const { service } = serviceFixture({
      getWorkspaceTrust: vi.fn(async () => true),
      chooseProjectDirectory: vi.fn(async () => project.path),
      startRookAsk: vi.fn(async (sessionId) => ({
        sessionId,
        workspaceId: "file:///tmp/project",
        rookVersion: "0.1.7",
        capabilities: { providerControls: { login: true }, modelCatalog: true },
        providers: [provider],
        currentModel: null,
      })),
    });
    render(<App service={service} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open project folder" }),
    );
    await waitFor(() => expect(service.openProject).toHaveBeenCalled());
    await waitFor(() => expect(service.startRookAsk).toHaveBeenCalled());
    expect(
      screen.queryByRole("button", { name: /Manage providers/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Trust project/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Review & allow/i }),
    ).not.toBeInTheDocument();
  });

  it("explains provider/model controls are unavailable with an older Rook handshake", async () => {
    const { service } = serviceFixture({
      chooseProjectDirectory: vi.fn(async () => project.path),
      startRookAsk: vi.fn(async (sessionId) => ({
        sessionId,
        workspaceId: "file:///tmp/project",
        rookVersion: "0.1.6",
        capabilities: { buildSessions: false },
        providers: [],
        currentModel: null,
      })),
    });
    render(<App service={service} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open project folder" }),
    );
    await waitFor(() => expect(service.openProject).toHaveBeenCalled());
    expect(
      await screen.findByText(/doesn’t provide a model picker/i),
    ).toBeInTheDocument();
  });

  it("opens the command palette, filters, runs a command, and returns focus", async () => {
    const { service } = serviceFixture();
    render(<App service={service} />);
    await screen.findByRole("heading", { name: /Local workspace/i });
    const trigger = screen.getByRole("button", {
      name: /^Search/i,
    });
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Command palette" });
    const search = screen.getByRole("combobox", {
      name: "Search screens and commands",
    });
    fireEvent.change(search, { target: { value: "Go to Settings" } });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(
      await screen.findByRole("heading", { name: "Settings" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("opens the palette with the platform shortcut and leaves text-entry shortcuts alone", async () => {
    render(<App service={serviceFixture().service} />);
    await screen.findByRole("heading", { name: /Local workspace/i });
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });

    const dialog = screen.getByRole("dialog", { name: "Command palette" });
    const search = screen.getByRole("combobox", {
      name: "Search screens and commands",
    });
    fireEvent.keyDown(search, { key: "p", ctrlKey: true });
    expect(dialog).toBeInTheDocument();
    fireEvent.keyDown(search, { key: "Escape" });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("persists theme changes through the backend and applies semantic theme tokens", async () => {
    const { service } = serviceFixture();
    render(<App service={service} />);
    await screen.findByRole("heading", { name: /Local workspace/i });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));

    await waitFor(() =>
      expect(service.updatePreferences).toHaveBeenCalledOnce(),
    );
    expect(service.updatePreferences).toHaveBeenCalledWith({
      ...DEFAULT_PREFERENCES,
      theme: "light",
    });
    expect(document.querySelector(".app-shell")).toHaveAttribute(
      "data-theme",
      "light",
    );
  });

  it("persists compact density without changing the active view", async () => {
    const { service } = serviceFixture();
    render(<App service={service} />);
    await screen.findByRole("heading", { name: /Local workspace/i });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("radio", { name: "Compact" }));

    await waitFor(() =>
      expect(service.updatePreferences).toHaveBeenCalledWith({
        ...DEFAULT_PREFERENCES,
        density: "compact",
      }),
    );
    expect(document.querySelector(".app-shell")).toHaveAttribute(
      "data-density",
      "compact",
    );
    expect(
      screen.getByRole("heading", { name: "Settings" }),
    ).toBeInTheDocument();
  });

  it("shows and saves the development-only Rook checkout setting", async () => {
    const { service } = serviceFixture({
      getRookDevSettings: vi.fn(async () => ({
        enabled: true,
        checkoutPath: null,
      })),
      chooseRookCheckout: vi.fn(async () => "/work/rook"),
      setRookDevCheckout: vi.fn(async (checkoutPath) => ({
        enabled: true,
        checkoutPath,
      })),
    });
    render(<App service={service} />);
    await screen.findByRole("heading", { name: /Local workspace/i });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(
      await screen.findByRole("heading", { name: "Developer" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Choose checkout" }));

    expect(await screen.findByText("/work/rook")).toBeInTheDocument();
    expect(service.setRookDevCheckout).toHaveBeenCalledWith("/work/rook");
  });

  it("hides the developer Rook checkout setting when the backend disables it", async () => {
    const { service } = serviceFixture();
    render(<App service={service} />);
    await screen.findByRole("heading", { name: /Local workspace/i });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    expect(
      await screen.findByRole("heading", { name: "Runtime & diagnostics" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Developer" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Developer" })).toBeNull();
  });

  it("resizes the editor inspector with keyboard and saves the layout", async () => {
    const { service } = serviceFixture();
    render(<App service={service} />);
    await screen.findByRole("heading", { name: /Local workspace/i });
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    const separator = screen.getByRole("separator", {
      name: "Resize right panel",
    });
    fireEvent.keyDown(separator, { key: "ArrowLeft" });

    expect(separator).toHaveAttribute("aria-valuenow", "272");
    await waitFor(() =>
      expect(service.updatePreferences).toHaveBeenCalledWith({
        ...DEFAULT_PREFERENCES,
        inspectorWidth: 272,
      }),
    );
  });
});
