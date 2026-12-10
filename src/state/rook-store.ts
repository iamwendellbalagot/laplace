import { create } from "zustand";
import type {
  RookContextChip,
  RookMode,
  RookModel,
  RookPromptImage,
  RookProvider,
  RookSandboxStatus,
  RookSessionSummary,
  RookTaskReceiptSummary,
  RookTodoItem,
  WorktreeExperimentSnapshot,
  WorktreeRecord,
} from "../services/contracts";
import type { CodeReviewResult } from "../features/review/code-review";
import type { RookEvent } from "../services/contracts";

export type RookMessageAutoReview = {
  scopeKey: string;
  scopeLabel?: string;
  status: "collecting" | "running" | "ready" | "empty" | "error";
  result: CodeReviewResult | null;
  error: string | null;
  autoFixAttempt: number;
};

export type RookChatTool = {
  id: string;
  name: string;
  summary: string;
  status: "running" | "ok" | "error";
  isSubagent?: boolean;
  detail?: string;
  diff?: string;
  addedLines?: number;
  removedLines?: number;
  output?: string;
  error?: string;
  durationMs?: number;
  startedAt?: number;
  firstChangedLine?: number;
  fullOutputPath?: string;
  truncated?: boolean;
};

export type RookResponseStats = {
  startedAt: number;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  contextTokens?: number | null;
  contextWindow?: number;
  contextPercent?: number | null;
  elapsedMs?: number;
  /** Wall time spent in tool calls, including any approval wait inside them. */
  toolMs?: number;
  turns?: number;
  toolErrors?: number;
};

export type RookChatSegment =
  | { kind: "text"; text: string }
  | { kind: "tools"; tools: RookChatTool[] };

export type RookChatMessage = {
  role: "user" | "assistant" | "notice";
  text: string;
  runId?: string;
  mode?: RookMode;
  tools?: RookChatTool[];
  segments?: RookChatSegment[];
  readFiles?: string[];
  touchedFiles?: string[];
  activeTextStart?: number;
  activeSegmentTextStart?: number;
  stopReason?: string;
  incomplete?: boolean;
  cancelled?: boolean;
  steered?: boolean;
  planOnly?: boolean;
  planOriginalPrompt?: string;
  planOriginalContext?: string;
  stats?: RookResponseStats;
  receipt?: RookTaskReceiptSummary;
  autoReview?: RookMessageAutoReview;
  /** Images attached to a user prompt in Rook Dock, shown as thumbnails. */
  images?: RookPromptImage[];
};

export type PendingPlanTurn = {
  prompt: string;
  context: string;
};

export type QueuedRookPrompt = {
  id: string;
  text: string;
  payloadText: string;
  context: string;
  isPlanOnly: boolean;
  images?: RookPromptImage[];
};

export type RookCompactionState = "manual" | "auto" | "retrying";

export type SecurityRemediationPreset =
  | "selected"
  | "confirmed"
  | "all"
  | "single";

export interface SecurityRemediationBatch {
  projectId: string;
  scanId: string;
  preset: SecurityRemediationPreset;
  findingIds: string[];
  target: "direct" | "worktree";
  worktreePath?: string;
  startedAt: string;
  status: "running" | "settled" | "re_scanned";
  runId?: string;
}

export interface QualityRemediationBatch {
  projectId: string;
  runId: string;
  preset: "single" | "selected";
  findingFingerprints: string[];
  target: "direct" | "worktree";
  worktreePath?: string;
  startedAt: string;
  status: "running" | "settled" | "re_scanned";
  rookRunId?: string;
}

interface RookStoreState {
  session?: string;
  mode: RookMode;
  sandbox: RookSandboxStatus | null;
  planFirst: boolean;
  pendingPlanTurn: PendingPlanTurn | null;
  buildTarget: "direct" | "worktree";
  activeWorktree: WorktreeRecord | null;
  worktreeSnapshot: WorktreeExperimentSnapshot | null;
  securityBatch: SecurityRemediationBatch | null;
  qualityBatch: QualityRemediationBatch | null;
  providers: RookProvider[];
  providerControlsAvailable: boolean;
  models: RookModel[];
  currentModel: RookModel | null;
  startupPending: boolean;
  startupError?: string;
  error?: string;
  messages: RookChatMessage[];
  runId?: string;
  sessionStorage: boolean;
  sessions: RookSessionSummary[];
  activeSessionId?: string;
  draft: string;
  contextChips: RookContextChip[];
  cancelling: boolean;
  promptPending: boolean;
  compacting: RookCompactionState | null;
  queuedPrompts: QueuedRookPrompt[];
  queueHeld: boolean;
  permissionPending: boolean;
  autoApprove: boolean;
  contextUsage: {
    tokens?: number | null;
    contextWindow?: number;
    percent?: number | null;
  } | null;
  thinkingLevel: string;
  availableThinkingLevels: string[];
  todos: RookTodoItem[];
  modelPickerRequestNonce: number;
  rookRestartRequestNonce: number;
  autoFixNextAttempt: number;

  setSession: (session?: string) => void;
  setMode: (mode: RookMode) => void;
  setSandbox: (sandbox: RookSandboxStatus | null) => void;
  setPlanFirst: (enabled: boolean) => void;
  setPendingPlanTurn: (plan: PendingPlanTurn | null) => void;
  setBuildTarget: (target: "direct" | "worktree") => void;
  setActiveWorktree: (worktree: WorktreeRecord | null) => void;
  setWorktreeSnapshot: (snapshot: WorktreeExperimentSnapshot | null) => void;
  setSecurityBatch: (
    update:
      | SecurityRemediationBatch
      | null
      | ((
          prev: SecurityRemediationBatch | null,
        ) => SecurityRemediationBatch | null),
  ) => void;
  setQualityBatch: (
    update:
      | QualityRemediationBatch
      | null
      | ((
          prev: QualityRemediationBatch | null,
        ) => QualityRemediationBatch | null),
  ) => void;
  setProviders: (
    update: RookProvider[] | ((prev: RookProvider[]) => RookProvider[]),
  ) => void;
  setProviderControlsAvailable: (available: boolean) => void;
  setModels: (
    update: RookModel[] | ((prev: RookModel[]) => RookModel[]),
  ) => void;
  setCurrentModel: (
    update: RookModel | null | ((prev: RookModel | null) => RookModel | null),
  ) => void;
  setStartupPending: (pending: boolean) => void;
  setStartupError: (error?: string) => void;
  setError: (error?: string) => void;
  setMessages: (
    update:
      | RookChatMessage[]
      | ((prev: RookChatMessage[]) => RookChatMessage[]),
  ) => void;
  setRunId: (runId?: string) => void;
  setSessionStorage: (enabled: boolean) => void;
  setSessions: (sessions: RookSessionSummary[]) => void;
  setActiveSessionId: (id?: string) => void;
  setDraft: (update: string | ((prev: string) => string)) => void;
  addContextChip: (chip: RookContextChip) => void;
  removeContextChip: (id: string) => void;
  clearContextChips: () => void;
  setCancelling: (cancelling: boolean) => void;
  setPromptPending: (pending: boolean) => void;
  setCompacting: (compacting: RookCompactionState | null) => void;
  setQueuedPrompts: (
    update:
      | QueuedRookPrompt[]
      | ((prev: QueuedRookPrompt[]) => QueuedRookPrompt[]),
  ) => void;
  setQueueHeld: (held: boolean) => void;
  setPermissionPending: (pending: boolean) => void;
  setAutoApprove: (enabled: boolean) => void;
  setContextUsage: (
    usage: {
      tokens?: number | null;
      contextWindow?: number;
      percent?: number | null;
    } | null,
  ) => void;
  setThinkingLevel: (level: string) => void;
  setAvailableThinkingLevels: (levels: string[]) => void;
  setTodos: (todos: RookTodoItem[]) => void;
  requestOpenModelPicker: () => void;
  requestRookRestart: () => void;
  setAutoFixNextAttempt: (attempt: number) => void;
  resetForProjectSwitch: (draft: string) => void;
  parkProject: (projectId: string) => void;
  restoreProject: (projectId: string | undefined, draft: string) => void;
  dropParkedProject: (projectId: string) => string | undefined;
}

/** Chat and session fields that belong to one project and survive a window switch while its Rook process lives. */
const PROJECT_SCOPED_KEYS = [
  "session",
  "mode",
  "sandbox",
  "providers",
  "providerControlsAvailable",
  "models",
  "currentModel",
  "error",
  "startupError",
  "messages",
  "runId",
  "sessions",
  "activeSessionId",
  "sessionStorage",
  "draft",
  "contextChips",
  "cancelling",
  "promptPending",
  "compacting",
  "queuedPrompts",
  "queueHeld",
  "permissionPending",
  "autoApprove",
  "contextUsage",
  "thinkingLevel",
  "availableThinkingLevels",
  "todos",
  "pendingPlanTurn",
  "buildTarget",
  "activeWorktree",
  "worktreeSnapshot",
  "securityBatch",
  "qualityBatch",
  "autoFixNextAttempt",
] as const satisfies readonly (keyof RookStoreState)[];

type RookProjectSnapshot = Pick<
  RookStoreState,
  (typeof PROJECT_SCOPED_KEYS)[number]
>;

const parkedRookProjects = new Map<string, RookProjectSnapshot>();
const parkedRookEvents = new Map<string, RookEvent[]>();

export function isParkedRookSession(sessionId: string): boolean {
  for (const snapshot of parkedRookProjects.values()) {
    if (snapshot.session === sessionId) return true;
  }
  return false;
}

export function hasParkedRookEvents(sessionId: string): boolean {
  return (parkedRookEvents.get(sessionId)?.length ?? 0) > 0;
}

/**
 * Where an event from Rook goes: applied to the live store, buffered until its
 * parked session is restored, or dropped because no open project owns it.
 */
export function routeRookEvent(
  sessionId: string,
  activeSession: string | undefined,
): "handle" | "park" | "drop" {
  if (sessionId === activeSession) {
    return hasParkedRookEvents(sessionId) ? "park" : "handle";
  }
  return isParkedRookSession(sessionId) ? "park" : "drop";
}

export function parkRookEvent(event: RookEvent): void {
  const events = parkedRookEvents.get(event.sessionId) ?? [];
  events.push(event);
  parkedRookEvents.set(event.sessionId, events);
}

export function takeParkedRookEvents(sessionId: string): RookEvent[] {
  const events = parkedRookEvents.get(sessionId) ?? [];
  parkedRookEvents.delete(sessionId);
  return events;
}

export const useRookStore = create<RookStoreState>((set, get) => ({
  mode: "ask",
  sandbox: null,
  planFirst: false,
  pendingPlanTurn: null,
  buildTarget: "direct",
  activeWorktree: null,
  worktreeSnapshot: null,
  securityBatch: null,
  qualityBatch: null,
  providers: [],
  providerControlsAvailable: false,
  models: [],
  currentModel: null,
  startupPending: false,
  messages: [],
  sessionStorage: false,
  sessions: [],
  draft: "",
  contextChips: [],
  cancelling: false,
  promptPending: false,
  compacting: null,
  queuedPrompts: [],
  queueHeld: false,
  permissionPending: false,
  autoApprove: false,
  contextUsage: null,
  thinkingLevel: "off",
  availableThinkingLevels: [],
  todos: [],
  modelPickerRequestNonce: 0,
  rookRestartRequestNonce: 0,
  autoFixNextAttempt: 0,

  setSession: (session) => set({ session }),
  setMode: (mode) => set({ mode }),
  setSandbox: (sandbox) => set({ sandbox }),
  setPlanFirst: (planFirst) => set({ planFirst }),
  setPendingPlanTurn: (pendingPlanTurn) => set({ pendingPlanTurn }),
  setBuildTarget: (buildTarget) => set({ buildTarget }),
  setActiveWorktree: (activeWorktree) => set({ activeWorktree }),
  setWorktreeSnapshot: (worktreeSnapshot) => set({ worktreeSnapshot }),
  setSecurityBatch: (update) =>
    set((state) => ({
      securityBatch:
        typeof update === "function" ? update(state.securityBatch) : update,
    })),
  setQualityBatch: (update) =>
    set((state) => ({
      qualityBatch:
        typeof update === "function" ? update(state.qualityBatch) : update,
    })),
  setProviders: (update) =>
    set((state) => ({
      providers:
        typeof update === "function" ? update(state.providers) : update,
    })),
  setProviderControlsAvailable: (providerControlsAvailable) =>
    set({ providerControlsAvailable }),
  setModels: (update) =>
    set((state) => ({
      models: typeof update === "function" ? update(state.models) : update,
    })),
  setCurrentModel: (update) =>
    set((state) => ({
      currentModel:
        typeof update === "function" ? update(state.currentModel) : update,
    })),
  setStartupPending: (startupPending) => set({ startupPending }),
  setStartupError: (startupError) => set({ startupError }),
  setError: (error) => set({ error }),
  setMessages: (update) =>
    set((state) => ({
      messages: typeof update === "function" ? update(state.messages) : update,
    })),
  setRunId: (runId) => set({ runId }),
  setSessionStorage: (sessionStorage) => set({ sessionStorage }),
  setSessions: (sessions) => set({ sessions }),
  setActiveSessionId: (activeSessionId) => set({ activeSessionId }),
  setDraft: (update) =>
    set((state) => ({
      draft: typeof update === "function" ? update(state.draft) : update,
    })),
  addContextChip: (chip) =>
    set((state) => ({
      contextChips: [
        ...state.contextChips.filter((item) => item.id !== chip.id),
        chip,
      ],
    })),
  removeContextChip: (id) =>
    set((state) => ({
      contextChips: state.contextChips.filter((item) => item.id !== id),
    })),
  clearContextChips: () => set({ contextChips: [] }),
  setCancelling: (cancelling) => set({ cancelling }),
  setPromptPending: (promptPending) => set({ promptPending }),
  setCompacting: (compacting) => set({ compacting }),
  setQueuedPrompts: (update) =>
    set((state) => ({
      queuedPrompts:
        typeof update === "function" ? update(state.queuedPrompts) : update,
    })),
  setQueueHeld: (queueHeld) => set({ queueHeld }),
  setPermissionPending: (permissionPending) => set({ permissionPending }),
  setAutoApprove: (autoApprove) => set({ autoApprove }),
  setContextUsage: (contextUsage) => set({ contextUsage }),
  setThinkingLevel: (thinkingLevel) => set({ thinkingLevel }),
  setAvailableThinkingLevels: (availableThinkingLevels) =>
    set({ availableThinkingLevels }),
  setTodos: (todos) => set({ todos }),
  requestOpenModelPicker: () =>
    set((state) => ({
      modelPickerRequestNonce: state.modelPickerRequestNonce + 1,
    })),
  requestRookRestart: () =>
    set((state) => ({
      rookRestartRequestNonce: state.rookRestartRequestNonce + 1,
    })),
  setAutoFixNextAttempt: (autoFixNextAttempt) => set({ autoFixNextAttempt }),
  resetForProjectSwitch: (draft) =>
    set({
      session: undefined,
      mode: "ask",
      sandbox: null,
      providers: [],
      models: [],
      currentModel: null,
      providerControlsAvailable: false,
      messages: [],
      runId: undefined,
      sessions: [],
      activeSessionId: undefined,
      sessionStorage: false,
      draft,
      error: undefined,
      startupError: undefined,
      contextChips: [],
      cancelling: false,
      promptPending: false,
      compacting: null,
      queuedPrompts: [],
      queueHeld: false,
      permissionPending: false,
      autoApprove: false,
      contextUsage: null,
      thinkingLevel: "off",
      availableThinkingLevels: [],
      todos: [],
      pendingPlanTurn: null,
      buildTarget: "direct",
      activeWorktree: null,
      worktreeSnapshot: null,
      securityBatch: null,
      qualityBatch: null,
      autoFixNextAttempt: 0,
    }),
  parkProject: (projectId) => {
    const state = get();
    if (!state.session) {
      parkedRookProjects.delete(projectId);
      return;
    }
    const snapshot = Object.fromEntries(
      PROJECT_SCOPED_KEYS.map((key) => [key, state[key]]),
    ) as RookProjectSnapshot;
    parkedRookProjects.set(projectId, snapshot);
  },
  restoreProject: (projectId, draft) => {
    const snapshot = projectId ? parkedRookProjects.get(projectId) : undefined;
    if (projectId) parkedRookProjects.delete(projectId);
    if (!snapshot) {
      get().resetForProjectSwitch(draft);
      return;
    }
    set({ ...snapshot, permissionPending: false, cancelling: false });
  },
  dropParkedProject: (projectId) => {
    const session = parkedRookProjects.get(projectId)?.session;
    parkedRookProjects.delete(projectId);
    if (session) parkedRookEvents.delete(session);
    return session;
  },
}));
