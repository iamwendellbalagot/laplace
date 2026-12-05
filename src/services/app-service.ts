import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import {
  IPC_SCHEMA_VERSION,
  type BranchContext,
  type SwitchBranchInput,
  type AppEvent,
  type IpcError,
  type PingRequest,
  type PingResponse,
  type ListProjectEntriesRequest,
  type OpenProjectRequest,
  type OpenProjectResponse,
  type ProjectEntriesResponse,
  type ProjectDirectoryListing,
  type ProjectSummary,
  type ProjectsRequest,
  type RecentProjectsResponse,
  type ProjectFileRead,
  type ReadProjectFileRequest,
  type ReadProjectFileResponse,
  type SaveProjectFileRequest,
  type SaveProjectFileResponse,
  type PreferencesRequest,
  type PreferencesResponse,
  type UiPreferences,
  type UpdatePreferencesRequest,
  type RookDevSettings,
  type RookDevSettingsRequest,
  type GitStatus,
  type TerminalEvent,
  type ChangeRecord,
  type ChangeStatus,
  type WorktreeRecord,
  type WorktreeExperimentSnapshot,
  type WorktreeApplyResult,
  type CandidateWorktreeSummary,
  type ProjectSymbolEntry,
  type ExecutionRecord,
  type BehaviorComparisonRecord,
  type NormalizationRules,
  type ProjectRecipeSummary,
  type ChangeReviewSnapshot,
  type WorkspaceReviewSnapshot,
  type WorkspaceImpactReport,
  type WorkspaceWalkthrough,
  type RevertTarget,
  type GitDiffPair,
  type GitFileBlame,
  type GitRefDiffFile,
  type ReviewComment,
  type ReviewCommitsSnapshot,
  type ReviewDiffBaseline,
  type IntegrationAttempt,
  type GitIdentity,
  type RunConfigsResponse,
  type RunEvent,
  type RunInstance,
  type WorkspaceContinuity,
  type RookInitResponse,
  type RookMode,
  type RookEvent,
  type RookPermissionChoice,
  type RookModel,
  type RookProvider,
  type CustomProviderInput,
  type CustomProvidersSnapshot,
  type RookSessionSummary,
  type RookSessionMessage,
  type FileContextSnapshot,
  type FileHistorySnapshot,
  type SystemContextSnapshot,
  type ContextAnnotationRecord,
  type ContextPinnedLinkRecord,
  type CapabilitiesSnapshot,
  type ImportExternalSkillInput,
  type SaveSkillInput,
  type SkillInspectResult,
  type McpActionResult,
  type McpRuntimeAction,
  type McpRuntimeStatus,
  type McpServerUpdateInput,
  type RuntimeDiagnostics,
  type WorkspacePulse,
  type WorkspaceFsChangedEvent,
  type CreateProjectEntryRequest,
  type CreateProjectEntryResponse,
  type RenameProjectEntryRequest,
  type DeleteProjectEntryRequest,
  type DeleteProjectEntryResponse,
  type ProjectEntry,
  type SearchProjectRequest,
  type ReplaceProjectTextResponse,
  type SearchProjectResponse,
  type SecurityCapabilities,
  type SecurityScanRecord,
  type SecurityScanScope,
  type QualityAutofixResult,
  type QualityCapabilities,
  type QualityDecision,
  type QualityDecisionStatus,
  type QualityInstallProgressEvent,
  type QualityProgressEvent,
  type QualityRun,
  type PullRequestContext,
} from "./contracts";

export interface AppService {
  chooseQualityReport(): Promise<string | null>;
  importQualitySarif(
    projectId: string,
    reportPath: string,
  ): Promise<QualityRun>;
  getQualityCapabilities(projectId: string): Promise<QualityCapabilities>;
  startQualityScan(
    projectId: string,
    options?: { scope?: "project" | "changes"; allowBuildChecks?: boolean },
  ): Promise<QualityRun>;
  listQualityScans(projectId: string): Promise<QualityRun[]>;
  cancelQualityScan(projectId: string): Promise<void>;
  listQualityDecisions(projectId: string): Promise<QualityDecision[]>;
  saveQualityDecision(
    projectId: string,
    fingerprint: string,
    status: QualityDecisionStatus,
    reason: string,
  ): Promise<QualityDecision[]>;
  pruneQualityHistory(
    projectId: string,
    keepCount: number,
  ): Promise<QualityRun[]>;
  listenQualityProgress(
    listener: (event: QualityProgressEvent) => void,
  ): Promise<UnlistenFn>;
  listenQualityInstallProgress?(
    listener: (event: QualityInstallProgressEvent) => void,
  ): Promise<UnlistenFn>;
  installQualityTools(providers: string[]): Promise<void>;
  removeQualityTools?(providers: string[]): Promise<void>;
  applyQualityAutofix?(
    projectId: string,
    providers: string[],
    paths: string[],
  ): Promise<QualityAutofixResult>;
  getSecurityCapabilities(projectId: string): Promise<SecurityCapabilities>;
  startSecurityScan(
    projectId: string,
    scope: SecurityScanScope,
    options?: { prHeadRef?: string; prTargetRef?: string },
  ): Promise<SecurityScanRecord>;
  listSecurityScans(projectId: string): Promise<SecurityScanRecord[]>;
  saveSecurityReviewState(
    projectId: string,
    scanId: string,
    reviewFindings: unknown[],
    verificationOverrides: Record<string, string>,
  ): Promise<void>;
  installSecurityScanners(): Promise<void>;
  downloadSecurityDatabase(): Promise<void>;
  ping(): Promise<PingResponse>;
  listen(listener: (event: AppEvent) => void): Promise<UnlistenFn>;
  getPreferences(): Promise<UiPreferences>;
  updatePreferences(preferences: UiPreferences): Promise<UiPreferences>;
  getRookDevSettings(): Promise<RookDevSettings>;
  setRookDevCheckout(path: string | null): Promise<RookDevSettings>;
  chooseRookCheckout(): Promise<string | null>;
  chooseProjectDirectory(): Promise<string | null>;
  openProject(path: string): Promise<ProjectSummary>;
  getRecentProjects(): Promise<ProjectSummary[]>;
  listProjectEntries(
    projectId: string,
    relativePath?: string,
  ): Promise<ProjectDirectoryListing>;
  listProjectFiles(projectId: string): Promise<string[]>;
  loadWorkspaceContinuity(projectId: string): Promise<WorkspaceContinuity>;
  saveWorkspaceLayout(
    projectId: string,
    layout: {
      openTabs: string[];
      activeTab: string | null;
      splitTab: string | null;
      splitLayoutJson?: string | null;
      bottomTab: string;
      activePage: string;
    },
  ): Promise<void>;
  saveEditorDraft(
    projectId: string,
    relativePath: string,
    savedContent: string,
    draftContent: string,
  ): Promise<void>;
  deleteEditorDraft(projectId: string, relativePath: string): Promise<void>;
  pruneProjectExecutions(
    projectId: string,
    keepLatest?: number,
  ): Promise<number>;
  listRunConfigs(projectId: string): Promise<RunConfigsResponse>;
  listRunInstances(projectId: string): Promise<RunInstance[]>;
  startRunConfig(
    projectId: string,
    name: string,
    portOverride?: number,
  ): Promise<RunInstance>;
  stopRunConfig(projectId: string, instanceId: string): Promise<RunInstance>;
  listenRunEvents(listener: (event: RunEvent) => void): Promise<UnlistenFn>;
  getFileContext(
    projectId: string,
    relativePath: string,
    options?: { symbol?: string; cursorLine?: number },
  ): Promise<FileContextSnapshot>;
  getFileHistory(
    projectId: string,
    relativePath: string,
  ): Promise<FileHistorySnapshot>;
  getSystemContext(projectId: string): Promise<SystemContextSnapshot>;
  cancelContextIndex(projectId: string): Promise<boolean>;
  saveContextAnnotation(
    projectId: string,
    targetKind: "file" | "module",
    targetKey: string,
    summary: string,
  ): Promise<ContextAnnotationRecord>;
  deleteContextAnnotation(
    projectId: string,
    targetKind: "file" | "module",
    targetKey: string,
  ): Promise<void>;
  saveContextPinnedLink(
    projectId: string,
    sourcePath: string,
    targetPath: string,
    relationKind: "calls" | "imports" | "tests" | "documents" | "depends_on",
    note?: string,
  ): Promise<ContextPinnedLinkRecord>;
  deleteContextPinnedLink(projectId: string, linkId: string): Promise<void>;
  readProjectFile(
    projectId: string,
    relativePath: string,
  ): Promise<ProjectFileRead>;
  saveProjectFile(
    projectId: string,
    relativePath: string,
    expectedContent: string,
    content: string,
  ): Promise<boolean>;
  createProjectEntry(
    projectId: string,
    relativePath: string,
    kind: "file" | "directory",
  ): Promise<ProjectEntry>;
  renameProjectEntry(
    projectId: string,
    fromRelativePath: string,
    toRelativePath: string,
  ): Promise<ProjectEntry>;
  deleteProjectEntry(
    projectId: string,
    relativePath: string,
    recursive?: boolean,
  ): Promise<boolean>;
  searchProjectText(
    projectId: string,
    query: string,
    options?: {
      caseSensitive?: boolean;
      wholeWord?: boolean;
      maxResults?: number;
      gitOnly?: boolean;
    },
  ): Promise<SearchProjectResponse>;
  replaceProjectText(
    projectId: string,
    query: string,
    replacement: string,
    options: {
      caseSensitive: boolean;
      wholeWord: boolean;
      gitOnly: boolean;
      skipPaths: string[];
    },
  ): Promise<ReplaceProjectTextResponse>;
  gitStatus(projectId: string): Promise<GitStatus>;
  gitDiff(projectId: string): Promise<string>;
  startTerminal(sessionId: string, workspaceId: string): Promise<void>;
  writeTerminal(
    sessionId: string,
    workspaceId: string,
    data?: string,
    rows?: number,
    cols?: number,
  ): Promise<void>;
  stopTerminal(sessionId: string, workspaceId: string): Promise<void>;
  getWorkspaceTrust(projectId: string): Promise<boolean>;
  trustWorkspace(projectId: string): Promise<void>;
  untrustWorkspace(projectId: string): Promise<void>;
  getRookAutoApprove(projectId: string): Promise<boolean>;
  setRookAutoApprove(projectId: string, enabled: boolean): Promise<boolean>;
  listChanges(projectId: string): Promise<ChangeRecord[]>;
  createChange(projectId: string, objective: string): Promise<ChangeRecord>;
  updateChange(
    projectId: string,
    changeId: string,
    objective: string,
    status: ChangeStatus,
  ): Promise<ChangeRecord>;
  reopenChangeReview(
    projectId: string,
    changeId: string,
    objective: string,
  ): Promise<ChangeRecord>;
  getChangeReview(
    projectId: string,
    changeId: string,
  ): Promise<ChangeReviewSnapshot>;
  getWorkspaceReview(
    projectId: string,
    checkpointId?: string,
  ): Promise<WorkspaceReviewSnapshot>;
  getPullRequestContext(projectId: string): Promise<PullRequestContext>;
  listLocalBranches(projectId: string): Promise<BranchContext>;
  switchLocalBranch(projectId: string, input: SwitchBranchInput): Promise<void>;
  createDraftPullRequest(
    projectId: string,
    baseBranch: string,
    title: string,
    body: string,
    allowPush: boolean,
  ): Promise<string>;
  saveWorkspaceCheckpoint(
    projectId: string,
    label?: string,
    kind?: "manual" | "automatic",
  ): Promise<WorkspaceReviewSnapshot>;
  deleteWorkspaceCheckpoint(
    projectId: string,
    checkpointId: string,
  ): Promise<WorkspaceReviewSnapshot>;
  addWorkspaceReviewComment(
    projectId: string,
    filePath: string,
    body: string,
    lineNumber?: number,
  ): Promise<ReviewComment>;
  revertWorkspaceFile(
    projectId: string,
    relativePath: string,
    target: RevertTarget,
    checkpointId?: string,
    expectedModified?: string,
  ): Promise<WorkspaceReviewSnapshot>;
  revertWorkspaceHunk(
    projectId: string,
    relativePath: string,
    options: {
      baseline?: ReviewDiffBaseline;
      checkpointId?: string;
      oldStart: number;
      oldCount: number;
      newStart: number;
      newCount: number;
      expectedModified: string;
    },
  ): Promise<WorkspaceReviewSnapshot>;
  getWorkspaceImpactReport(
    projectId: string,
    changedPaths?: string[],
  ): Promise<WorkspaceImpactReport>;
  getWorkspaceWalkthrough?(
    projectId: string,
    baseline?: ReviewDiffBaseline,
    checkpointId?: string,
  ): Promise<WorkspaceWalkthrough>;
  commitWorkspaceReview(
    projectId: string,
    selectedPaths: string[],
    commitMessage: string,
    expectedSourceDigest: string,
    allowUnverified: boolean,
  ): Promise<IntegrationAttempt>;
  getGitIdentity(projectId: string): Promise<GitIdentity>;
  setGitIdentity(
    projectId: string,
    identity: { name: string; email: string; global: boolean },
  ): Promise<GitIdentity>;
  readGitFileDiffPair(
    projectId: string,
    relativePath: string,
    options?: {
      changeId?: string;
      baseline?: ReviewDiffBaseline;
      checkpointId?: string;
      baseRef?: string;
      headRef?: string;
    },
  ): Promise<GitDiffPair>;
  getGitFileBlame?(
    projectId: string,
    relativePath: string,
    revision?: string,
  ): Promise<GitFileBlame>;
  listReviewCommits?(
    projectId: string,
    options?: { relativePath?: string; limit?: number },
  ): Promise<ReviewCommitsSnapshot>;
  listGitRefDiffFiles?(
    projectId: string,
    baseRef: string,
    headRef: string,
  ): Promise<GitRefDiffFile[]>;
  saveReviewCheckpoint(
    projectId: string,
    changeId: string,
  ): Promise<ChangeReviewSnapshot>;
  addReviewComment(
    projectId: string,
    changeId: string,
    filePath: string,
    body: string,
    lineNumber?: number,
  ): Promise<ReviewComment>;
  toggleReviewCommentResolved(
    projectId: string,
    commentId: string,
    resolved: boolean,
  ): Promise<ReviewComment>;
  approveChangeReview(
    projectId: string,
    changeId: string,
    expectedSourceDigest: string,
    overrideReason?: string,
  ): Promise<ChangeReviewSnapshot>;
  requestChangeRevision(
    projectId: string,
    changeId: string,
    note?: string,
  ): Promise<ChangeReviewSnapshot>;
  prepareChangeIntegration(
    projectId: string,
    changeId: string,
    selectedPaths: string[],
    commitMessage: string,
  ): Promise<IntegrationAttempt>;
  executeChangeIntegration(
    projectId: string,
    changeId: string,
    attemptId: string,
  ): Promise<IntegrationAttempt>;
  createCandidateWorktree(
    projectId: string,
    changeId: string,
  ): Promise<WorktreeRecord>;
  inspectWorktreeExperiment(
    projectId: string,
    worktreePath: string,
  ): Promise<WorktreeExperimentSnapshot>;
  applyWorktreeExperiment(
    projectId: string,
    worktreePath: string,
    changeId: string,
    removeAfterApply?: boolean,
  ): Promise<WorktreeApplyResult>;
  discardWorktreeExperiment(
    projectId: string,
    worktreePath: string,
    changeId: string,
  ): Promise<boolean>;
  listCandidateWorktrees?(
    projectId: string,
  ): Promise<CandidateWorktreeSummary[]>;
  runCheck(
    projectId: string,
    program: string,
    args: string[],
    changeId?: string,
  ): Promise<ExecutionRecord>;
  listExecutions(projectId: string): Promise<ExecutionRecord[]>;
  compareExecutions(
    projectId: string,
    baselineExecutionId: string,
    candidateExecutionId: string,
    options?: {
      changeId?: string;
      label?: string;
      normalization?: NormalizationRules;
      persist?: boolean;
    },
  ): Promise<BehaviorComparisonRecord>;
  listBehaviorComparisons(
    projectId: string,
  ): Promise<BehaviorComparisonRecord[]>;
  deleteBehaviorComparison(
    projectId: string,
    comparisonId: string,
  ): Promise<void>;
  listProjectRecipes(projectId: string): Promise<ProjectRecipeSummary[]>;
  runProjectRecipe(
    projectId: string,
    recipeName: string,
    changeId?: string,
    worktreePath?: string,
  ): Promise<ExecutionRecord>;
  cancelCheck(): Promise<void>;
  startRookAsk(
    sessionId: string,
    workspaceId: string,
    options?: { ephemeral?: boolean; isolatedReview?: boolean },
  ): Promise<RookInitResponse>;
  startRookBuild(
    sessionId: string,
    workspaceId: string,
    worktreePath?: string,
  ): Promise<RookInitResponse>;
  listProjectSymbols(projectId: string): Promise<ProjectSymbolEntry[]>;
  listRookSessions(sessionId: string): Promise<RookSessionSummary[]>;
  newRookSession(sessionId: string, mode?: RookMode): Promise<string>;
  loadRookSession(sessionId: string, rookSessionId: string): Promise<void>;
  getRookSessionHistory(sessionId: string): Promise<RookSessionMessage[]>;
  listRookModels(
    sessionId: string,
  ): Promise<{ models: RookModel[]; currentModel: RookModel | null }>;
  selectRookModel(sessionId: string, model: RookModel): Promise<RookModel>;
  listCustomProviders(): Promise<CustomProvidersSnapshot>;
  upsertCustomProvider(
    provider: CustomProviderInput,
  ): Promise<CustomProvidersSnapshot>;
  removeCustomProvider(id: string): Promise<CustomProvidersSnapshot>;
  loginRookProvider(
    sessionId: string,
    loginId: string,
    providerId: string,
    authType: "api_key" | "oauth",
  ): Promise<{
    providers: RookProvider[];
    models: RookModel[];
    currentModel: RookModel | null;
  }>;
  respondRookAuthPrompt(
    sessionId: string,
    promptId: string,
    value: string,
  ): Promise<void>;
  cancelRookLogin(sessionId: string, loginId: string): Promise<void>;
  openRookAuthUrl(url: string): Promise<void>;
  promptRookAsk(
    sessionId: string,
    text: string,
    context?: string,
    disposition?: "normal" | "steer" | "follow_up",
  ): Promise<void>;
  compactRookSession?(
    sessionId: string,
    customInstructions?: string,
  ): Promise<Record<string, unknown>>;
  undoRookFileChange?(
    sessionId: string,
    confirm: boolean,
  ): Promise<{ message?: string }>;
  setRookThinkingLevel?(
    sessionId: string,
    level?: string,
  ): Promise<{ current?: string; available?: string[] }>;
  listenRook(listener: (event: RookEvent) => void): Promise<UnlistenFn>;
  stopRookAsk(sessionId: string): Promise<void>;
  cancelRookAsk(sessionId: string, runId: string): Promise<void>;
  respondRookPermission(
    sessionId: string,
    permissionId: string,
    choice: RookPermissionChoice,
  ): Promise<void>;
  getCapabilitiesSnapshot(projectId: string): Promise<CapabilitiesSnapshot>;
  getRuntimeDiagnostics(): Promise<RuntimeDiagnostics>;
  inspectSkillSource(
    projectId: string,
    name: string,
    scope: "project" | "global",
  ): Promise<SkillInspectResult>;
  updateMcpServerConfig(
    projectId: string,
    input: McpServerUpdateInput,
  ): Promise<CapabilitiesSnapshot>;
  getMcpRuntimeStatus(projectId: string): Promise<McpRuntimeStatus>;
  runMcpServerAction(
    projectId: string,
    action: McpRuntimeAction,
    serverName: string,
  ): Promise<McpActionResult>;
  acknowledgeWorkspaceCapabilities(
    projectId: string,
  ): Promise<CapabilitiesSnapshot>;
  saveSkill(
    projectId: string,
    input: SaveSkillInput,
  ): Promise<CapabilitiesSnapshot>;
  deleteSkill(
    projectId: string,
    name: string,
    scope: "project" | "global",
  ): Promise<CapabilitiesSnapshot>;
  importExternalSkill(
    projectId: string,
    input: ImportExternalSkillInput,
  ): Promise<CapabilitiesSnapshot>;
  recordCapabilityActivity(
    projectId: string,
    activity: {
      sessionId?: string | null;
      capabilityKind: string;
      capabilityName: string;
      sourceScope: string;
      decision: string;
      detail?: string;
    },
  ): Promise<void>;
  listenTerminal(listener: (event: TerminalEvent) => void): Promise<UnlistenFn>;
  getWorkspacePulse(projectId: string): Promise<WorkspacePulse>;
  startWorkspaceWatcher(projectId: string): Promise<void>;
  stopWorkspaceWatcher(): Promise<void>;
  listenWorkspaceFsChanged(
    listener: (event: WorkspaceFsChangedEvent) => void,
  ): Promise<UnlistenFn>;
}

export class AppServiceError extends Error implements IpcError {
  readonly schemaVersion = IPC_SCHEMA_VERSION;

  constructor(
    readonly code: string,
    message: string,
    readonly operationId: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "AppServiceError";
  }
}

export class TauriAppService implements AppService {
  async chooseQualityReport(): Promise<string | null> {
    const selected = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "SARIF reports", extensions: ["sarif", "json"] }],
    });
    return typeof selected === "string" ? selected : null;
  }

  async importQualitySarif(
    projectId: string,
    reportPath: string,
  ): Promise<QualityRun> {
    const request = { ...this.workspaceRequest(projectId), reportPath };
    try {
      return await invoke<QualityRun>("import_quality_sarif", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }
  async getQualityCapabilities(
    projectId: string,
  ): Promise<QualityCapabilities> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<QualityCapabilities>("get_quality_capabilities", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async startQualityScan(
    projectId: string,
    options?: { scope?: "project" | "changes"; allowBuildChecks?: boolean },
  ): Promise<QualityRun> {
    const request = {
      ...this.workspaceRequest(projectId),
      allowBuildChecks: Boolean(options?.allowBuildChecks),
      ...(options?.scope ? { scope: options.scope } : {}),
    };
    try {
      return await invoke<QualityRun>("start_quality_scan", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listQualityScans(projectId: string): Promise<QualityRun[]> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<QualityRun[]>("list_quality_scans", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async cancelQualityScan(projectId: string): Promise<void> {
    const request = this.workspaceRequest(projectId);
    try {
      await invoke("cancel_quality_scan", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listQualityDecisions(projectId: string): Promise<QualityDecision[]> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<QualityDecision[]>("list_quality_decisions", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveQualityDecision(
    projectId: string,
    fingerprint: string,
    status: QualityDecisionStatus,
    reason: string,
  ): Promise<QualityDecision[]> {
    const request = {
      ...this.workspaceRequest(projectId),
      fingerprint,
      status,
      reason,
    };
    try {
      return await invoke<QualityDecision[]>("save_quality_decision", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async pruneQualityHistory(
    projectId: string,
    keepCount: number,
  ): Promise<QualityRun[]> {
    const request = {
      ...this.workspaceRequest(projectId),
      keepCount,
    };
    try {
      return await invoke<QualityRun[]>("prune_quality_history", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  listenQualityProgress(
    listener: (event: QualityProgressEvent) => void,
  ): Promise<UnlistenFn> {
    return listen<QualityProgressEvent>("quality:progress", (event) =>
      listener(event.payload),
    );
  }

  listenQualityInstallProgress(
    listener: (event: QualityInstallProgressEvent) => void,
  ): Promise<UnlistenFn> {
    return listen<QualityInstallProgressEvent>(
      "quality:install-progress",
      (event) => listener(event.payload),
    );
  }

  async installQualityTools(providers: string[]): Promise<void> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      providers,
    };
    try {
      await invoke("install_quality_tools", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async removeQualityTools(providers: string[]): Promise<void> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      providers,
    };
    try {
      await invoke("remove_quality_tools", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async applyQualityAutofix(
    projectId: string,
    providers: string[],
    paths: string[],
  ): Promise<QualityAutofixResult> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      providers,
      paths,
    };
    try {
      return await invoke<QualityAutofixResult>("apply_quality_autofix", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getSecurityCapabilities(
    projectId: string,
  ): Promise<SecurityCapabilities> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<SecurityCapabilities>("get_security_capabilities", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async startSecurityScan(
    projectId: string,
    scope: SecurityScanScope,
    options?: { prHeadRef?: string; prTargetRef?: string },
  ): Promise<SecurityScanRecord> {
    const request = {
      ...this.workspaceRequest(projectId),
      scope,
      ...(options?.prHeadRef ? { prHeadRef: options.prHeadRef } : {}),
      ...(options?.prTargetRef ? { prTargetRef: options.prTargetRef } : {}),
    };
    try {
      return await invoke<SecurityScanRecord>("start_security_scan", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listSecurityScans(projectId: string): Promise<SecurityScanRecord[]> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<SecurityScanRecord[]>("list_security_scans", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveSecurityReviewState(
    projectId: string,
    scanId: string,
    reviewFindings: unknown[],
    verificationOverrides: Record<string, string>,
  ): Promise<void> {
    const request = {
      ...this.workspaceRequest(projectId),
      scanId,
      reviewFindings,
      verificationOverrides,
    };
    try {
      await invoke("save_security_review_state", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async installSecurityScanners(): Promise<void> {
    const request = { schemaVersion: 1, operationId: crypto.randomUUID() };
    try {
      await invoke("download_security_scanners", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async downloadSecurityDatabase(): Promise<void> {
    const request = { schemaVersion: 1, operationId: crypto.randomUUID() };
    try {
      await invoke("download_security_database", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async gitStatus(projectId: string): Promise<GitStatus> {
    return invoke("git_status", { request: this.workspaceRequest(projectId) });
  }

  async gitDiff(projectId: string): Promise<string> {
    return invoke("git_diff", { request: this.workspaceRequest(projectId) });
  }

  async startTerminal(sessionId: string, workspaceId: string): Promise<void> {
    await invoke("start_terminal", {
      request: this.terminalRequest(sessionId, workspaceId),
    });
  }

  async writeTerminal(
    sessionId: string,
    workspaceId: string,
    data?: string,
    rows?: number,
    cols?: number,
  ): Promise<void> {
    await invoke("write_terminal", {
      request: {
        ...this.terminalRequest(sessionId, workspaceId),
        data,
        rows,
        cols,
      },
    });
  }

  async stopTerminal(sessionId: string, workspaceId: string): Promise<void> {
    await invoke("stop_terminal", {
      request: this.terminalRequest(sessionId, workspaceId),
    });
  }

  async getWorkspaceTrust(projectId: string): Promise<boolean> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<boolean>("get_workspace_trust", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async trustWorkspace(projectId: string): Promise<void> {
    await invoke("trust_workspace", {
      request: this.workspaceRequest(projectId),
    });
  }

  async untrustWorkspace(projectId: string): Promise<void> {
    await invoke("untrust_workspace", {
      request: this.workspaceRequest(projectId),
    });
  }

  async getRookAutoApprove(projectId: string): Promise<boolean> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<boolean>("get_rook_auto_approve", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async setRookAutoApprove(
    projectId: string,
    enabled: boolean,
  ): Promise<boolean> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      enabled,
    };
    try {
      return await invoke<boolean>("set_rook_auto_approve", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listChanges(projectId: string): Promise<ChangeRecord[]> {
    return invoke("list_changes", {
      request: {
        ...this.workspaceRequest(projectId),
        changeId: null,
        objective: null,
        status: null,
      },
    });
  }

  async createChange(
    projectId: string,
    objective: string,
  ): Promise<ChangeRecord> {
    return invoke("create_change", {
      request: {
        ...this.workspaceRequest(projectId),
        changeId: null,
        objective,
        status: null,
      },
    });
  }

  async updateChange(
    projectId: string,
    changeId: string,
    objective: string,
    status: ChangeStatus,
  ): Promise<ChangeRecord> {
    const request = {
      ...this.workspaceRequest(projectId),
      changeId,
      objective,
      status,
    };
    try {
      return await invoke("update_change", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async updateChangeIfVersion(
    projectId: string,
    current: ChangeRecord,
    objective: string,
    status: ChangeStatus,
  ): Promise<ChangeRecord> {
    const latest = (await this.listChanges(projectId)).find(
      (item) => item.id === current.id,
    );
    if (!latest || latest.updatedAt !== current.updatedAt) {
      throw new AppServiceError(
        "change_conflict",
        "This Change was updated elsewhere. Reload it before editing.",
        crypto.randomUUID(),
        false,
      );
    }
    return this.updateChange(projectId, current.id, objective, status);
  }

  async reopenChangeReview(
    projectId: string,
    changeId: string,
    objective: string,
  ): Promise<ChangeRecord> {
    return invoke("reopen_change_review", {
      request: {
        ...this.workspaceRequest(projectId),
        changeId,
        objective,
        status: null,
      },
    });
  }

  async getChangeReview(
    projectId: string,
    changeId: string,
  ): Promise<ChangeReviewSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      changeId,
    };
    try {
      return await invoke<ChangeReviewSnapshot>("get_change_review", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getWorkspaceReview(
    projectId: string,
    checkpointId?: string,
  ): Promise<WorkspaceReviewSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      checkpointId: checkpointId ?? null,
    };
    try {
      return await invoke<WorkspaceReviewSnapshot>("get_workspace_review", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getPullRequestContext(projectId: string): Promise<PullRequestContext> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<PullRequestContext>("get_pull_request_context", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listLocalBranches(projectId: string): Promise<BranchContext> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<BranchContext>("list_local_branches", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async switchLocalBranch(
    projectId: string,
    input: SwitchBranchInput,
  ): Promise<void> {
    const request = { ...this.workspaceRequest(projectId), ...input };
    try {
      await invoke("switch_local_branch", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async createDraftPullRequest(
    projectId: string,
    baseBranch: string,
    title: string,
    body: string,
    allowPush: boolean,
  ): Promise<string> {
    const request = {
      ...this.workspaceRequest(projectId),
      baseBranch,
      title,
      body,
      allowPush,
    };
    try {
      return await invoke<string>("create_draft_pull_request", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveWorkspaceCheckpoint(
    projectId: string,
    label?: string,
    kind: "manual" | "automatic" = "manual",
  ): Promise<WorkspaceReviewSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      label: label ?? null,
      kind,
    };
    try {
      return await invoke<WorkspaceReviewSnapshot>(
        "save_workspace_checkpoint",
        {
          request,
        },
      );
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async deleteWorkspaceCheckpoint(
    projectId: string,
    checkpointId: string,
  ): Promise<WorkspaceReviewSnapshot> {
    const request = { ...this.workspaceRequest(projectId), checkpointId };
    try {
      return await invoke<WorkspaceReviewSnapshot>(
        "delete_workspace_checkpoint",
        { request },
      );
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async addWorkspaceReviewComment(
    projectId: string,
    filePath: string,
    body: string,
    lineNumber?: number,
  ): Promise<ReviewComment> {
    const request = {
      ...this.workspaceRequest(projectId),
      filePath,
      lineNumber: lineNumber ?? null,
      body,
    };
    try {
      return await invoke<ReviewComment>("add_workspace_review_comment", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async revertWorkspaceFile(
    projectId: string,
    relativePath: string,
    target: RevertTarget,
    checkpointId?: string,
    expectedModified?: string,
  ): Promise<WorkspaceReviewSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      relativePath,
      target,
      checkpointId: checkpointId ?? null,
      expectedModified: expectedModified ?? null,
    };
    try {
      return await invoke<WorkspaceReviewSnapshot>("revert_workspace_file", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async revertWorkspaceHunk(
    projectId: string,
    relativePath: string,
    options: {
      baseline?: ReviewDiffBaseline;
      checkpointId?: string;
      oldStart: number;
      oldCount: number;
      newStart: number;
      newCount: number;
      expectedModified: string;
    },
  ): Promise<WorkspaceReviewSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      relativePath,
      baseline: options.baseline ?? null,
      checkpointId: options.checkpointId ?? null,
      oldStart: options.oldStart,
      oldCount: options.oldCount,
      newStart: options.newStart,
      newCount: options.newCount,
      expectedModified: options.expectedModified,
    };
    try {
      return await invoke<WorkspaceReviewSnapshot>("revert_workspace_hunk", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getWorkspaceImpactReport(
    projectId: string,
    changedPaths?: string[],
  ): Promise<WorkspaceImpactReport> {
    const request = {
      ...this.workspaceRequest(projectId),
      changedPaths: changedPaths ?? null,
    };
    try {
      return await invoke<WorkspaceImpactReport>(
        "get_workspace_impact_report",
        { request },
      );
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getWorkspaceWalkthrough(
    projectId: string,
    baseline: ReviewDiffBaseline = "head",
    checkpointId?: string,
  ): Promise<WorkspaceWalkthrough> {
    const request = {
      ...this.workspaceRequest(projectId),
      baseline,
      checkpointId: checkpointId ?? null,
    };
    try {
      return await invoke<WorkspaceWalkthrough>("get_workspace_walkthrough", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async commitWorkspaceReview(
    projectId: string,
    selectedPaths: string[],
    commitMessage: string,
    expectedSourceDigest: string,
    allowUnverified: boolean,
  ): Promise<IntegrationAttempt> {
    const request = {
      ...this.workspaceRequest(projectId),
      selectedPaths,
      commitMessage,
      expectedSourceDigest,
      allowUnverified,
    };
    try {
      return await invoke<IntegrationAttempt>("commit_workspace_review", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getGitIdentity(projectId: string): Promise<GitIdentity> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<GitIdentity>("get_git_identity", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async setGitIdentity(
    projectId: string,
    identity: { name: string; email: string; global: boolean },
  ): Promise<GitIdentity> {
    const request = { ...this.workspaceRequest(projectId), ...identity };
    try {
      return await invoke<GitIdentity>("set_git_identity", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async readGitFileDiffPair(
    projectId: string,
    relativePath: string,
    options?: {
      changeId?: string;
      baseline?: ReviewDiffBaseline;
      checkpointId?: string;
      baseRef?: string;
      headRef?: string;
    },
  ): Promise<GitDiffPair> {
    const request = {
      ...this.workspaceRequest(projectId),
      relativePath,
      changeId: options?.changeId ?? null,
      baseline: options?.baseline ?? null,
      checkpointId: options?.checkpointId ?? null,
      baseRef: options?.baseRef ?? null,
      headRef: options?.headRef ?? null,
    };
    try {
      return await invoke<GitDiffPair>("read_git_file_diff_pair", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getGitFileBlame(
    projectId: string,
    relativePath: string,
    revision?: string,
  ): Promise<GitFileBlame> {
    const request = {
      ...this.workspaceRequest(projectId),
      relativePath,
      revision: revision ?? null,
    };
    try {
      return await invoke<GitFileBlame>("get_git_file_blame", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listReviewCommits(
    projectId: string,
    options?: { relativePath?: string; limit?: number },
  ): Promise<ReviewCommitsSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      relativePath: options?.relativePath ?? null,
      limit: options?.limit ?? null,
    };
    try {
      return await invoke<ReviewCommitsSnapshot>("list_review_commits", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listGitRefDiffFiles(
    projectId: string,
    baseRef: string,
    headRef: string,
  ): Promise<GitRefDiffFile[]> {
    const request = {
      ...this.workspaceRequest(projectId),
      baseRef,
      headRef,
    };
    try {
      return await invoke<GitRefDiffFile[]>("list_git_ref_diff_files", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveReviewCheckpoint(
    projectId: string,
    changeId: string,
  ): Promise<ChangeReviewSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      changeId,
    };
    try {
      return await invoke<ChangeReviewSnapshot>("save_review_checkpoint", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async addReviewComment(
    projectId: string,
    changeId: string,
    filePath: string,
    body: string,
    lineNumber?: number,
  ): Promise<ReviewComment> {
    const request = {
      ...this.workspaceRequest(projectId),
      changeId,
      filePath,
      lineNumber: lineNumber ?? null,
      body,
    };
    try {
      return await invoke<ReviewComment>("add_review_comment", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async toggleReviewCommentResolved(
    projectId: string,
    commentId: string,
    resolved: boolean,
  ): Promise<ReviewComment> {
    const request = {
      ...this.workspaceRequest(projectId),
      commentId,
      resolved,
    };
    try {
      return await invoke<ReviewComment>("toggle_review_comment_resolved", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async approveChangeReview(
    projectId: string,
    changeId: string,
    expectedSourceDigest: string,
    overrideReason?: string,
  ): Promise<ChangeReviewSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      changeId,
      expectedSourceDigest,
      overrideReason: overrideReason ?? null,
    };
    try {
      return await invoke<ChangeReviewSnapshot>("approve_change_review", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async requestChangeRevision(
    projectId: string,
    changeId: string,
    note?: string,
  ): Promise<ChangeReviewSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      changeId,
      note: note ?? null,
    };
    try {
      return await invoke<ChangeReviewSnapshot>("request_change_revision", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async prepareChangeIntegration(
    projectId: string,
    changeId: string,
    selectedPaths: string[],
    commitMessage: string,
  ): Promise<IntegrationAttempt> {
    const request = {
      ...this.workspaceRequest(projectId),
      changeId,
      selectedPaths,
      commitMessage,
    };
    try {
      return await invoke<IntegrationAttempt>("prepare_change_integration", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async executeChangeIntegration(
    projectId: string,
    changeId: string,
    attemptId: string,
  ): Promise<IntegrationAttempt> {
    const request = {
      ...this.workspaceRequest(projectId),
      changeId,
      attemptId,
    };
    try {
      return await invoke<IntegrationAttempt>("execute_change_integration", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async createCandidateWorktree(
    projectId: string,
    changeId: string,
  ): Promise<WorktreeRecord> {
    return invoke("create_candidate_worktree", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        projectId,
        changeId,
      },
    });
  }

  async inspectWorktreeExperiment(
    projectId: string,
    worktreePath: string,
  ): Promise<WorktreeExperimentSnapshot> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      worktreePath,
    };
    try {
      return await invoke<WorktreeExperimentSnapshot>(
        "inspect_worktree_experiment",
        { request },
      );
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async applyWorktreeExperiment(
    projectId: string,
    worktreePath: string,
    changeId: string,
    removeAfterApply = true,
  ): Promise<WorktreeApplyResult> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      worktreePath,
      changeId,
      removeAfterApply,
    };
    try {
      return await invoke<WorktreeApplyResult>("apply_worktree_experiment", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async discardWorktreeExperiment(
    projectId: string,
    worktreePath: string,
    changeId: string,
  ): Promise<boolean> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      worktreePath,
      changeId,
    };
    try {
      return await invoke<boolean>("discard_worktree_experiment", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listCandidateWorktrees(
    projectId: string,
  ): Promise<CandidateWorktreeSummary[]> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
    };
    try {
      return await invoke<CandidateWorktreeSummary[]>(
        "list_candidate_worktrees",
        { request },
      );
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async runCheck(
    projectId: string,
    program: string,
    args: string[],
    changeId?: string,
  ): Promise<ExecutionRecord> {
    return invoke("run_check", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        projectId,
        program,
        args,
        changeId: changeId ?? null,
        timeoutMs: 600000,
      },
    });
  }

  async listExecutions(projectId: string): Promise<ExecutionRecord[]> {
    return invoke("list_executions", {
      request: {
        ...this.workspaceRequest(projectId),
        changeId: null,
        objective: null,
        status: null,
        untrackedPath: null,
      },
    });
  }

  async compareExecutions(
    projectId: string,
    baselineExecutionId: string,
    candidateExecutionId: string,
    options?: {
      changeId?: string;
      label?: string;
      normalization?: NormalizationRules;
      persist?: boolean;
    },
  ): Promise<BehaviorComparisonRecord> {
    const request = {
      ...this.workspaceRequest(projectId),
      baselineExecutionId,
      candidateExecutionId,
      changeId: options?.changeId ?? null,
      label: options?.label ?? null,
      normalization: options?.normalization ?? {
        stripAnsi: true,
        stripTimestamps: false,
        stripDurations: false,
        trimTrailingWhitespace: false,
      },
      persist: options?.persist ?? true,
    };
    try {
      return await invoke<BehaviorComparisonRecord>("compare_executions", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listBehaviorComparisons(
    projectId: string,
  ): Promise<BehaviorComparisonRecord[]> {
    const request = {
      ...this.workspaceRequest(projectId),
      untrackedPath: null,
    };
    try {
      return await invoke<BehaviorComparisonRecord[]>(
        "list_behavior_comparisons",
        { request },
      );
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async deleteBehaviorComparison(
    projectId: string,
    comparisonId: string,
  ): Promise<void> {
    const request = {
      ...this.workspaceRequest(projectId),
      comparisonId,
    };
    try {
      await invoke<void>("delete_behavior_comparison", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listProjectRecipes(projectId: string): Promise<ProjectRecipeSummary[]> {
    const request = {
      ...this.workspaceRequest(projectId),
      untrackedPath: null,
    };
    try {
      return await invoke<ProjectRecipeSummary[]>("list_project_recipes", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async runProjectRecipe(
    projectId: string,
    recipeName: string,
    changeId?: string,
    worktreePath?: string,
  ): Promise<ExecutionRecord> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      recipeName,
      changeId: changeId ?? null,
      ...(worktreePath ? { worktreePath } : {}),
    };
    try {
      return await invoke<ExecutionRecord>("run_project_recipe", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async cancelCheck(): Promise<void> {
    await invoke("cancel_check", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
      },
    });
  }

  async startRookAsk(
    sessionId: string,
    workspaceId: string,
    options?: { ephemeral?: boolean; isolatedReview?: boolean },
  ): Promise<RookInitResponse> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      sessionId,
      workspaceId,
      ...(options?.ephemeral ? { ephemeral: true } : {}),
      ...(options?.isolatedReview ? { isolatedReview: true } : {}),
    };
    try {
      return await invoke("start_rook_ask", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async startRookBuild(
    sessionId: string,
    workspaceId: string,
    worktreePath?: string,
  ): Promise<RookInitResponse> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      sessionId,
      workspaceId,
      ...(worktreePath ? { worktreePath } : {}),
    };
    try {
      return await invoke("start_rook_build", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listRookSessions(sessionId: string): Promise<RookSessionSummary[]> {
    const result = await this.rookSessionRequest(sessionId, "session/list");
    return (result.sessions ?? []) as RookSessionSummary[];
  }

  async newRookSession(
    sessionId: string,
    mode: RookMode = "ask",
  ): Promise<string> {
    const result = await this.rookSessionRequest(sessionId, "session/new", {
      mode,
    });
    return result.sessionId as string;
  }

  async loadRookSession(
    sessionId: string,
    rookSessionId: string,
  ): Promise<void> {
    await this.rookSessionRequest(sessionId, "session/load", {
      sessionId: rookSessionId,
    });
  }

  async getRookSessionHistory(
    sessionId: string,
  ): Promise<RookSessionMessage[]> {
    const result = await this.rookSessionRequest(sessionId, "session/history", {
      limit: 200,
    });
    return (result.messages ?? []) as RookSessionMessage[];
  }

  private rookSessionRequest(
    sessionId: string,
    method: "session/list" | "session/new" | "session/load" | "session/history",
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    return invoke("rook_provider_request", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        method,
        params,
      },
    });
  }

  async promptRookAsk(
    sessionId: string,
    text: string,
    context?: string,
    disposition?: "normal" | "steer" | "follow_up",
  ): Promise<void> {
    await invoke("prompt_rook_ask", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        text,
        ...(context ? { context } : {}),
        ...(disposition ? { disposition } : {}),
      },
    });
  }

  async compactRookSession(
    sessionId: string,
    customInstructions?: string,
  ): Promise<Record<string, unknown>> {
    return invoke("rook_provider_request", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        method: "session/compact",
        params: customInstructions ? { customInstructions } : {},
      },
    });
  }

  async undoRookFileChange(
    sessionId: string,
    confirm: boolean,
  ): Promise<{ message?: string }> {
    return invoke("rook_provider_request", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        method: "session/undo",
        params: confirm ? { confirm: true } : {},
      },
    });
  }

  async setRookThinkingLevel(
    sessionId: string,
    level?: string,
  ): Promise<{ current?: string; available?: string[] }> {
    return invoke("rook_provider_request", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        method: "model/thinking",
        params: level !== undefined ? { level } : {},
      },
    });
  }

  async listRookModels(
    sessionId: string,
  ): Promise<{ models: RookModel[]; currentModel: RookModel | null }> {
    const response = await invoke<{
      models: RookModel[];
      currentModel: RookModel | null;
    }>("rook_provider_request", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        method: "model/list",
        params: {},
      },
    });
    return response;
  }

  async listCustomProviders(): Promise<CustomProvidersSnapshot> {
    return invoke<CustomProvidersSnapshot>("list_custom_providers");
  }

  async upsertCustomProvider(
    provider: CustomProviderInput,
  ): Promise<CustomProvidersSnapshot> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      provider,
    };
    try {
      return await invoke<CustomProvidersSnapshot>("upsert_custom_provider", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async removeCustomProvider(id: string): Promise<CustomProvidersSnapshot> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      id,
    };
    try {
      return await invoke<CustomProvidersSnapshot>("remove_custom_provider", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async selectRookModel(
    sessionId: string,
    model: RookModel,
  ): Promise<RookModel> {
    const response = await invoke<{ currentModel: RookModel }>(
      "rook_provider_request",
      {
        request: {
          schemaVersion: IPC_SCHEMA_VERSION,
          operationId: crypto.randomUUID(),
          sessionId,
          method: "model/select",
          params: { provider: model.provider, id: model.id },
        },
      },
    );
    return response.currentModel;
  }

  async loginRookProvider(
    sessionId: string,
    loginId: string,
    providerId: string,
    authType: "api_key" | "oauth",
  ): Promise<{
    providers: RookProvider[];
    models: RookModel[];
    currentModel: RookModel | null;
  }> {
    return invoke<{
      providers: RookProvider[];
      models: RookModel[];
      currentModel: RookModel | null;
    }>("rook_provider_request", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        method: "provider/login",
        params: { providerId, authType, loginId },
      },
    });
  }

  async respondRookAuthPrompt(
    sessionId: string,
    promptId: string,
    value: string,
  ): Promise<void> {
    await invoke("respond_rook_auth_prompt", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        promptId,
        value,
      },
    });
  }

  async cancelRookLogin(sessionId: string, loginId: string): Promise<void> {
    await invoke("rook_provider_request", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        method: "provider/auth_cancel",
        params: { loginId },
      },
    });
  }

  async openRookAuthUrl(url: string): Promise<void> {
    await invoke("open_rook_auth_url", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        url,
      },
    });
  }

  listenRook(listener: (event: RookEvent) => void): Promise<UnlistenFn> {
    return listen<RookEvent>("rook-event", (event) => listener(event.payload));
  }

  async stopRookAsk(sessionId: string): Promise<void> {
    await invoke("stop_rook_ask", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
      },
    });
  }

  async cancelRookAsk(sessionId: string, runId: string): Promise<void> {
    await invoke("cancel_rook_ask", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        runId,
      },
    });
  }

  async respondRookPermission(
    sessionId: string,
    permissionId: string,
    choice: RookPermissionChoice,
  ): Promise<void> {
    await invoke("respond_rook_permission", {
      request: {
        schemaVersion: IPC_SCHEMA_VERSION,
        operationId: crypto.randomUUID(),
        sessionId,
        permissionId,
        choice,
      },
    });
  }

  listenTerminal(
    listener: (event: TerminalEvent) => void,
  ): Promise<UnlistenFn> {
    return listen<TerminalEvent>("terminal-event", (event) =>
      listener(event.payload),
    );
  }

  private workspaceRequest(projectId: string) {
    return {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
    };
  }

  private terminalRequest(sessionId: string, workspaceId: string) {
    return {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      sessionId,
      workspaceId,
    };
  }

  async ping(): Promise<PingResponse> {
    const request: PingRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
    };
    try {
      return await invoke<PingResponse>("ping", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  listen(listener: (event: AppEvent) => void): Promise<UnlistenFn> {
    return listen<AppEvent>("app-event", (event) => listener(event.payload));
  }

  async getPreferences(): Promise<UiPreferences> {
    const request: PreferencesRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
    };
    try {
      const response = await invoke<PreferencesResponse>("get_preferences", {
        request,
      });
      return response.preferences;
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async updatePreferences(preferences: UiPreferences): Promise<UiPreferences> {
    const request: UpdatePreferencesRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      preferences,
    };
    try {
      const response = await invoke<PreferencesResponse>("update_preferences", {
        request,
      });
      return response.preferences;
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getRookDevSettings(): Promise<RookDevSettings> {
    const request: PreferencesRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
    };
    try {
      return await invoke("get_rook_dev_settings", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async setRookDevCheckout(path: string | null): Promise<RookDevSettings> {
    const request: RookDevSettingsRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      checkoutPath: path,
    };
    try {
      return await invoke("set_rook_dev_checkout", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async chooseRookCheckout(): Promise<string | null> {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Select local Rook checkout",
    });
    return typeof selected === "string" ? selected : null;
  }

  async chooseProjectDirectory(): Promise<string | null> {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Open project folder",
    });
    return typeof selected === "string" ? selected : null;
  }

  async openProject(path: string): Promise<ProjectSummary> {
    const request: OpenProjectRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      path,
    };
    try {
      const response = await invoke<OpenProjectResponse>("open_project", {
        request,
      });
      return response.project;
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getRecentProjects(): Promise<ProjectSummary[]> {
    const request: ProjectsRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
    };
    try {
      const response = await invoke<RecentProjectsResponse>(
        "get_recent_projects",
        { request },
      );
      return response.projects;
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listProjectEntries(
    projectId: string,
    relativePath = "",
  ): Promise<ProjectDirectoryListing> {
    const request: ListProjectEntriesRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      relativePath,
    };
    try {
      const response = await invoke<ProjectEntriesResponse>(
        "list_project_entries",
        { request },
      );
      return { entries: response.entries, truncated: response.truncated };
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listProjectFiles(projectId: string): Promise<string[]> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<string[]>("list_project_files", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listProjectSymbols(projectId: string): Promise<ProjectSymbolEntry[]> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<ProjectSymbolEntry[]>("list_project_symbols", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async loadWorkspaceContinuity(
    projectId: string,
  ): Promise<WorkspaceContinuity> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<WorkspaceContinuity>("load_workspace_continuity", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveWorkspaceLayout(
    projectId: string,
    layout: {
      openTabs: string[];
      activeTab: string | null;
      splitTab: string | null;
      splitLayoutJson?: string | null;
      bottomTab: string;
      activePage: string;
    },
  ): Promise<void> {
    const request = {
      ...this.workspaceRequest(projectId),
      ...layout,
    };
    try {
      await invoke("save_workspace_layout", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveEditorDraft(
    projectId: string,
    relativePath: string,
    savedContent: string,
    draftContent: string,
  ): Promise<void> {
    const request = {
      ...this.workspaceRequest(projectId),
      relativePath,
      savedContent,
      draftContent,
    };
    try {
      await invoke("save_editor_draft", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async deleteEditorDraft(
    projectId: string,
    relativePath: string,
  ): Promise<void> {
    const request = {
      ...this.workspaceRequest(projectId),
      relativePath,
    };
    try {
      await invoke("delete_editor_draft", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async pruneProjectExecutions(
    projectId: string,
    keepLatest = 100,
  ): Promise<number> {
    const request = {
      ...this.workspaceRequest(projectId),
      keepLatest,
    };
    try {
      return await invoke<number>("prune_project_executions", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listRunConfigs(projectId: string): Promise<RunConfigsResponse> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<RunConfigsResponse>("list_run_configs", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listRunInstances(projectId: string): Promise<RunInstance[]> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<RunInstance[]>("list_run_instances", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async startRunConfig(
    projectId: string,
    name: string,
    portOverride?: number,
  ): Promise<RunInstance> {
    const request = {
      ...this.workspaceRequest(projectId),
      name,
      portOverride: portOverride ?? null,
    };
    try {
      return await invoke<RunInstance>("start_run_config", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async stopRunConfig(
    projectId: string,
    instanceId: string,
  ): Promise<RunInstance> {
    const request = {
      ...this.workspaceRequest(projectId),
      instanceId,
    };
    try {
      return await invoke<RunInstance>("stop_run_config", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async listenRunEvents(
    listener: (event: RunEvent) => void,
  ): Promise<UnlistenFn> {
    return listen<RunEvent>("laplace://run-event", (event) => {
      listener(event.payload);
    });
  }

  async getFileContext(
    projectId: string,
    relativePath: string,
    options?: { symbol?: string; cursorLine?: number },
  ): Promise<FileContextSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      relativePath,
      symbol: options?.symbol ?? null,
      cursorLine: options?.cursorLine ?? null,
    };
    try {
      return await invoke<FileContextSnapshot>("get_file_context", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getFileHistory(
    projectId: string,
    relativePath: string,
  ): Promise<FileHistorySnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      relativePath,
    };
    try {
      return await invoke<FileHistorySnapshot>("get_file_history", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getSystemContext(projectId: string): Promise<SystemContextSnapshot> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<SystemContextSnapshot>("get_system_context", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async cancelContextIndex(projectId: string): Promise<boolean> {
    const request = this.workspaceRequest(projectId);
    try {
      return await invoke<boolean>("cancel_context_index", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveContextAnnotation(
    projectId: string,
    targetKind: "file" | "module",
    targetKey: string,
    summary: string,
  ): Promise<ContextAnnotationRecord> {
    const request = {
      ...this.workspaceRequest(projectId),
      targetKind,
      targetKey,
      summary,
    };
    try {
      return await invoke<ContextAnnotationRecord>("save_context_annotation", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async deleteContextAnnotation(
    projectId: string,
    targetKind: "file" | "module",
    targetKey: string,
  ): Promise<void> {
    const request = {
      ...this.workspaceRequest(projectId),
      targetKind,
      targetKey,
    };
    try {
      await invoke<void>("delete_context_annotation", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveContextPinnedLink(
    projectId: string,
    sourcePath: string,
    targetPath: string,
    relationKind: "calls" | "imports" | "tests" | "documents" | "depends_on",
    note = "",
  ): Promise<ContextPinnedLinkRecord> {
    const request = {
      ...this.workspaceRequest(projectId),
      sourcePath,
      targetPath,
      relationKind,
      note,
    };
    try {
      return await invoke<ContextPinnedLinkRecord>("save_context_pinned_link", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async deleteContextPinnedLink(
    projectId: string,
    linkId: string,
  ): Promise<void> {
    const request = {
      ...this.workspaceRequest(projectId),
      linkId,
    };
    try {
      await invoke<void>("delete_context_pinned_link", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getRuntimeDiagnostics(): Promise<RuntimeDiagnostics> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
    };
    try {
      return await invoke<RuntimeDiagnostics>("get_runtime_diagnostics", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getCapabilitiesSnapshot(
    projectId: string,
  ): Promise<CapabilitiesSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      untrackedPath: null,
    };
    try {
      return await invoke<CapabilitiesSnapshot>("get_capabilities_snapshot", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async inspectSkillSource(
    projectId: string,
    name: string,
    scope: "project" | "global",
  ): Promise<SkillInspectResult> {
    const request = {
      ...this.workspaceRequest(projectId),
      name,
      scope,
    };
    try {
      return await invoke<SkillInspectResult>("inspect_skill_source", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async updateMcpServerConfig(
    projectId: string,
    input: McpServerUpdateInput,
  ): Promise<CapabilitiesSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      action: input.action,
      scope: input.scope,
      name: input.name,
      enabled: input.enabled ?? null,
      transport: input.transport ?? null,
      command: input.command ?? null,
      args: input.args ?? null,
      url: input.url ?? null,
    };
    try {
      return await invoke<CapabilitiesSnapshot>("update_mcp_server_config", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getMcpRuntimeStatus(projectId: string): Promise<McpRuntimeStatus> {
    const request = {
      ...this.workspaceRequest(projectId),
      untrackedPath: null,
    };
    try {
      return await invoke<McpRuntimeStatus>("get_mcp_runtime_status", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async runMcpServerAction(
    projectId: string,
    action: McpRuntimeAction,
    serverName: string,
  ): Promise<McpActionResult> {
    const request = {
      ...this.workspaceRequest(projectId),
      action,
      serverName,
    };
    try {
      return await invoke<McpActionResult>("run_mcp_server_action", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async acknowledgeWorkspaceCapabilities(
    projectId: string,
  ): Promise<CapabilitiesSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      untrackedPath: null,
    };
    try {
      return await invoke<CapabilitiesSnapshot>(
        "acknowledge_workspace_capabilities",
        { request },
      );
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveSkill(
    projectId: string,
    input: SaveSkillInput,
  ): Promise<CapabilitiesSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      scope: input.scope,
      slug: input.slug,
      content: input.content,
      overwrite: input.overwrite ?? false,
      publishToAgents: input.publishToAgents ?? false,
    };
    try {
      return await invoke<CapabilitiesSnapshot>("save_skill", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async deleteSkill(
    projectId: string,
    name: string,
    scope: "project" | "global",
  ): Promise<CapabilitiesSnapshot> {
    const request = { ...this.workspaceRequest(projectId), name, scope };
    try {
      return await invoke<CapabilitiesSnapshot>("delete_skill", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async importExternalSkill(
    projectId: string,
    input: ImportExternalSkillInput,
  ): Promise<CapabilitiesSnapshot> {
    const request = {
      ...this.workspaceRequest(projectId),
      sourceKind: input.sourceKind,
      dirName: input.dirName,
      targetScope: input.targetScope,
      overwrite: input.overwrite ?? false,
    };
    try {
      return await invoke<CapabilitiesSnapshot>("import_external_skill", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async recordCapabilityActivity(
    projectId: string,
    activity: {
      sessionId?: string | null;
      capabilityKind: string;
      capabilityName: string;
      sourceScope: string;
      decision: string;
      detail?: string;
    },
  ): Promise<void> {
    const request = {
      ...this.workspaceRequest(projectId),
      sessionId: activity.sessionId ?? null,
      capabilityKind: activity.capabilityKind,
      capabilityName: activity.capabilityName,
      sourceScope: activity.sourceScope,
      decision: activity.decision,
      detail: activity.detail ?? "",
    };
    try {
      await invoke<void>("record_capability_activity", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async readProjectFile(
    projectId: string,
    relativePath: string,
  ): Promise<ProjectFileRead> {
    const request: ReadProjectFileRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      relativePath,
    };
    try {
      const response = await invoke<ReadProjectFileResponse>(
        "read_project_file",
        {
          request,
        },
      );
      return response.file;
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async saveProjectFile(
    projectId: string,
    relativePath: string,
    expectedContent: string,
    content: string,
  ): Promise<boolean> {
    const request: SaveProjectFileRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      relativePath,
      expectedContent,
      content,
    };
    try {
      const response = await invoke<SaveProjectFileResponse>(
        "save_project_file",
        { request },
      );
      return response.saved;
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async createProjectEntry(
    projectId: string,
    relativePath: string,
    kind: "file" | "directory",
  ): Promise<ProjectEntry> {
    const request: CreateProjectEntryRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      relativePath,
      kind,
    };
    try {
      const response = await invoke<CreateProjectEntryResponse>(
        "create_project_entry",
        { request },
      );
      return response.entry;
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async renameProjectEntry(
    projectId: string,
    fromRelativePath: string,
    toRelativePath: string,
  ): Promise<ProjectEntry> {
    const request: RenameProjectEntryRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      fromRelativePath,
      toRelativePath,
    };
    try {
      const response = await invoke<CreateProjectEntryResponse>(
        "rename_project_entry",
        { request },
      );
      return response.entry;
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async deleteProjectEntry(
    projectId: string,
    relativePath: string,
    recursive = true,
  ): Promise<boolean> {
    const request: DeleteProjectEntryRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      relativePath,
      recursive,
    };
    try {
      const response = await invoke<DeleteProjectEntryResponse>(
        "delete_project_entry",
        { request },
      );
      return response.deleted;
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async searchProjectText(
    projectId: string,
    query: string,
    options?: {
      caseSensitive?: boolean;
      wholeWord?: boolean;
      maxResults?: number;
      gitOnly?: boolean;
    },
  ): Promise<SearchProjectResponse> {
    const request: SearchProjectRequest = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      query,
      caseSensitive: options?.caseSensitive ?? false,
      wholeWord: options?.wholeWord ?? false,
      maxResults: options?.maxResults,
      gitOnly: options?.gitOnly ?? false,
    };
    try {
      return await invoke<SearchProjectResponse>("search_project_text", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async replaceProjectText(
    projectId: string,
    query: string,
    replacement: string,
    options: {
      caseSensitive: boolean;
      wholeWord: boolean;
      gitOnly: boolean;
      skipPaths: string[];
    },
  ): Promise<ReplaceProjectTextResponse> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
      projectId,
      query,
      replacement,
      ...options,
    };
    try {
      return await invoke<ReplaceProjectTextResponse>("replace_project_text", {
        request,
      });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async getWorkspacePulse(projectId: string): Promise<WorkspacePulse> {
    const request = {
      ...this.workspaceRequest(projectId),
      untrackedPath: null,
    };
    try {
      return await invoke<WorkspacePulse>("get_workspace_pulse", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async startWorkspaceWatcher(projectId: string): Promise<void> {
    const request = {
      ...this.workspaceRequest(projectId),
      untrackedPath: null,
    };
    try {
      await invoke("start_workspace_watcher", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  async stopWorkspaceWatcher(): Promise<void> {
    const request = {
      schemaVersion: IPC_SCHEMA_VERSION,
      operationId: crypto.randomUUID(),
    };
    try {
      await invoke("stop_workspace_watcher", { request });
    } catch (error) {
      throw normalizeError(error, request.operationId);
    }
  }

  listenWorkspaceFsChanged(
    listener: (event: WorkspaceFsChangedEvent) => void,
  ): Promise<UnlistenFn> {
    return listen<WorkspaceFsChangedEvent>("workspace:fs_changed", (event) =>
      listener(event.payload),
    );
  }
}

function normalizeError(error: unknown, operationId: string): AppServiceError {
  if (typeof error === "object" && error !== null) {
    const value = error as Partial<IpcError>;
    if (
      typeof value.code === "string" &&
      typeof value.message === "string" &&
      typeof value.retryable === "boolean"
    ) {
      return new AppServiceError(
        value.code,
        value.message,
        typeof value.operationId === "string" ? value.operationId : operationId,
        value.retryable,
      );
    }
  }
  return new AppServiceError(
    "native_unavailable",
    "The native command failed. Check the application diagnostics and retry.",
    operationId,
    true,
  );
}
