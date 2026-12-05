import { useCallback, useEffect, useId, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { AppService } from "../../services/app-service";
import type {
  RookAuthEvent,
  RookAuthPrompt,
  RookMode,
  RookModel,
  RookSandboxStatus,
  RookSessionSummary,
} from "../../services/contracts";
import { useRookStore, type RookChatTool } from "../../state/rook-store";
import {
  useWorkerStore,
  type WorktreeWorkerSlot,
} from "../../state/worker-store";
import { useWorkspaceStore } from "../../state/workspace-store";
import { WorkerStrip } from "./WorkerStrip";
import {
  formatFailureContextExcerpt,
  serializeRookContextChips,
} from "../runs/stack-trace";
import { CustomProviderDialog } from "./CustomProviderDialog";
import {
  formatResponseStats,
  formatToolDuration,
  hasPendingTouchedDiff,
  segmentsForMessage,
} from "./rook-markdown";
import {
  buildModelCatalogView,
  isModelReady,
  type ModelAvailabilityFilter,
} from "./rook-model-catalog";
import { RookMarkdown } from "./RookMarkdown";
import { RookPermissionCard } from "./RookPermissionCard";

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = error.message;
    if (typeof message === "string") return message;
  }
  return fallback;
}

function rookSessionTitle(session: RookSessionSummary) {
  return (session.name || session.firstMessage || "Untitled Ask").trim();
}

function RookToolRow({
  tool,
  variant,
}: {
  tool: RookChatTool;
  variant: "docked" | "expanded";
}) {
  const [open, setOpen] = useState(false);
  const docked = variant === "docked";
  const icon =
    tool.status === "running"
      ? "◌"
      : tool.status === "ok"
        ? "✓"
        : docked
          ? "✗"
          : "!";
  const statusLabel = docked
    ? tool.status === "running"
      ? "…"
      : tool.status === "ok"
        ? "ok"
        : "err"
    : tool.status === "running"
      ? "Checking"
      : tool.status === "ok"
        ? "Done"
        : "Failed";
  const name = tool.isSubagent
    ? `[AGENT // ${tool.name ?? "subagent"}]`
    : docked
      ? (tool.name ?? "tool")
      : (tool.name ?? "tool").replaceAll("_", " ");
  return (
    <div className={`rook-tool-item${tool.isSubagent ? " is-subagent" : ""}`}>
      <button
        type="button"
        className={`rook-tool-activity rook-tool-toggle rook-tool-${tool.status}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">{icon}</span>
        <span className={tool.isSubagent ? "rook-subagent-pill" : undefined}>
          {name}
        </span>
        <span>{tool.summary ?? ""}</span>
        <span className="rook-tool-meta">
          {tool.addedLines !== undefined && (
            <span className="rook-tool-added">+{tool.addedLines}</span>
          )}
          {tool.removedLines !== undefined && (
            <span className="rook-tool-removed">−{tool.removedLines}</span>
          )}
          {tool.durationMs !== undefined && (
            <span>{formatToolDuration(tool.durationMs)}</span>
          )}
          <span>{statusLabel}</span>
          <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && <RookToolDetail tool={tool} />}
    </div>
  );
}

function RookToolDetail({ tool }: { tool: RookChatTool }) {
  const hasContent = Boolean(
    tool.detail || tool.diff || tool.output || tool.error,
  );
  return (
    <div className="rook-tool-detail">
      {tool.detail && <pre className="rook-tool-code">{tool.detail}</pre>}
      {tool.diff && (
        <pre className="rook-tool-diff">
          {tool.diff.split("\n").map((line, index) => (
            <span
              key={index}
              className={
                line.startsWith("+")
                  ? "rook-tool-diff-line is-add"
                  : line.startsWith("-")
                    ? "rook-tool-diff-line is-remove"
                    : "rook-tool-diff-line"
              }
            >
              {line}
            </span>
          ))}
        </pre>
      )}
      {tool.output && <pre className="rook-tool-output">{tool.output}</pre>}
      {tool.error && <p className="rook-tool-error-text">{tool.error}</p>}
      {tool.truncated && (
        <p className="rook-tool-note">Output truncated for display.</p>
      )}
      {!hasContent && (
        <p className="rook-tool-note">
          {tool.status === "running"
            ? "Waiting for the tool result…"
            : "No details recorded."}
        </p>
      )}
    </div>
  );
}

function groupRookSessions(sessions: RookSessionSummary[], query: string) {
  const now = new Date();
  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const yesterdayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  ).getTime();
  const needle = query.trim().toLowerCase();
  const groups = [
    { label: "Today", items: [] as RookSessionSummary[] },
    { label: "Yesterday", items: [] as RookSessionSummary[] },
    { label: "Older", items: [] as RookSessionSummary[] },
  ];
  for (const session of [...sessions].sort((left, right) =>
    right.modified.localeCompare(left.modified),
  )) {
    if (needle && !rookSessionTitle(session).toLowerCase().includes(needle))
      continue;
    const time = new Date(session.modified).getTime();
    groups[time >= todayStart ? 0 : time >= yesterdayStart ? 1 : 2].items.push(
      session,
    );
  }
  return groups.filter((group) => group.items.length);
}

function sandboxSummary(sandbox: RookSandboxStatus | null): string {
  if (!sandbox) return "Sandbox policy active";
  if (!sandbox.enabled) return "Unsandboxed host opt-out";
  if (!sandbox.available) return "Sandbox unavailable · shell blocked";
  if (sandbox.runtime === "seatbelt") return "Seatbelt sandbox · network off";
  if (sandbox.runtime === "bwrap") return "Bubblewrap sandbox · network off";
  return "OS sandbox active · network off";
}

const ROOK_COMMANDS = [
  {
    command: "/compact",
    description: "[instructions] Summarize older session context",
  },
  { command: "/undo", description: "Preview restoring Rook's last file edit" },
  {
    command: "/undo confirm",
    description: "Restore Rook's last file edit",
  },
];

type RookCommand =
  | { name: "compact"; instructions?: string }
  | { name: "undo"; confirm: boolean }
  | { name: "undo-usage" };

function parseRookCommand(text: string): RookCommand | null {
  const match = /^\/(compact|undo)(?:\s+([\s\S]*))?$/.exec(text);
  if (!match) return null;
  const args = (match[2] ?? "").trim();
  if (match[1] === "compact")
    return { name: "compact", instructions: args || undefined };
  if (!args) return { name: "undo", confirm: false };
  if (args === "confirm") return { name: "undo", confirm: true };
  return { name: "undo-usage" };
}

export function RookPanel({
  service,
  variant,
  browserPreview,
  focusNonce = 0,
  onRookModeChange,
  onRookNewSession,
  onRookOpenSession,
  onRookStart,
  onRookDraftSave,
  onPreviewRookPatch,
  onJumpToLocation,
  onOpenReview,
  onOpenVerify: _onOpenVerify,
  onToggleExpand,
  onRookBuildTargetChange: _onRookBuildTargetChange,
  onApplyWorktree,
  onDiscardWorktree,
  onRefreshWorkspace,
}: {
  service: AppService;
  variant: "docked" | "expanded";
  browserPreview: boolean;
  focusNonce?: number;
  onRookModeChange: (mode: RookMode) => void;
  onRookNewSession: () => void;
  onRookOpenSession: (id: string) => void;
  onRookStart: () => void;
  onRookDraftSave: (draft: string) => void;
  onPreviewRookPatch?: (code: string) => void;
  onJumpToLocation?: (
    relativePath: string,
    line: number,
    column?: number,
  ) => void;
  onOpenReview?: (
    selectedPaths?: string[],
    baseline?: "head" | "last_review",
  ) => void;
  onOpenVerify?: () => void;
  onToggleExpand?: () => void;
  onRookBuildTargetChange?: (
    target: "direct" | "worktree",
  ) => Promise<void> | void;
  onApplyWorktree?: () => Promise<void>;
  onDiscardWorktree?: () => Promise<void>;
  onRefreshWorkspace?: () => void;
}) {
  const activeProject = useWorkspaceStore((s) => s.activeProject);
  const documents = useWorkspaceStore((s) => s.documents);
  const workspaceTrusted = useWorkspaceStore((s) => s.workspaceTrusted);
  const editorGitStatus = useWorkspaceStore((s) => s.editorGitStatus);
  const projectRecipes = useWorkspaceStore((s) => s.projectRecipes);
  const setExecutions = useWorkspaceStore((s) => s.setExecutions);

  const allWorkers = useWorkerStore((s) => s.workers);
  const activeWorkerId = useWorkerStore((s) => s.activeWorkerId);
  const setActiveWorkerId = useWorkerStore((s) => s.setActiveWorkerId);
  const workers = activeProject
    ? allWorkers.filter((item) => item.projectId === activeProject.id)
    : [];
  const activeWorker =
    activeWorkerId !== null
      ? (workers.find((item) => item.id === activeWorkerId) ?? null)
      : null;
  const [workerSpawning, setWorkerSpawning] = useState(false);

  const session = useRookStore((s) => s.session);
  const rookMode = useRookStore((s) => s.mode);
  const rookSandbox = useRookStore((s) => s.sandbox);
  const planFirst = useRookStore((s) => s.planFirst);
  const todos = useRookStore((s) => s.todos);
  const remainingTodos = todos.filter((todo) => todo.status !== "completed");
  const buildTarget = useRookStore((s) => s.buildTarget);
  const activeWorktree = useRookStore((s) => s.activeWorktree);
  const worktreeSnapshot = useRookStore((s) => s.worktreeSnapshot);
  const providers = useRookStore((s) => s.providers);
  const providerControlsAvailable = useRookStore(
    (s) => s.providerControlsAvailable,
  );
  const models = useRookStore((s) => s.models);
  const currentModel = useRookStore((s) => s.currentModel);
  const rookPending = useRookStore((s) => s.startupPending);
  const rookStartupError = useRookStore((s) => s.startupError);
  const conversationError = useRookStore((s) => s.error);
  const messages = useRookStore((s) => s.messages);
  const jumpToLocationRef = useRef(onJumpToLocation);
  const previewRookPatchRef = useRef(onPreviewRookPatch);
  jumpToLocationRef.current = onJumpToLocation;
  previewRookPatchRef.current = onPreviewRookPatch;
  const openRookFileRef = useCallback(
    (relPath: string, line?: number, column?: number) =>
      jumpToLocationRef.current?.(relPath, line ?? 1, column),
    [],
  );
  const previewRookPatchStable = useCallback(
    (code: string) => previewRookPatchRef.current?.(code),
    [],
  );
  const sessions = useRookStore((s) => s.sessions);
  const activeSessionId = useRookStore((s) => s.activeSessionId);
  const sessionStorage = useRookStore((s) => s.sessionStorage);
  const runId = useRookStore((s) => s.runId);
  const rookCancelling = useRookStore((s) => s.cancelling);
  const promptPending = useRookStore((s) => s.promptPending);
  const compacting = useRookStore((s) => s.compacting);
  const queuedPrompts = useRookStore((s) => s.queuedPrompts);
  const queueHeld = useRookStore((s) => s.queueHeld);
  const rookBusy = Boolean(runId || promptPending || compacting);
  const rookContextChips = useRookStore((s) => s.contextChips);
  const prompt = useRookStore((s) => s.draft);
  const modelPickerRequestNonce = useRookStore(
    (s) => s.modelPickerRequestNonce,
  );

  const setPrompt = useRookStore((s) => s.setDraft);
  const setMessages = useRookStore((s) => s.setMessages);
  const setProviders = useRookStore((s) => s.setProviders);
  const setModels = useRookStore((s) => s.setModels);
  const setCurrentModel = useRookStore((s) => s.setCurrentModel);
  const setCancelling = useRookStore((s) => s.setCancelling);
  const setPromptPending = useRookStore((s) => s.setPromptPending);
  const setCompacting = useRookStore((s) => s.setCompacting);
  const setQueuedPrompts = useRookStore((s) => s.setQueuedPrompts);
  const setQueueHeld = useRookStore((s) => s.setQueueHeld);
  const removeContextChip = useRookStore((s) => s.removeContextChip);
  const clearContextChips = useRookStore((s) => s.clearContextChips);
  const setPermissionPending = useRookStore((s) => s.setPermissionPending);
  const setPlanFirst = useRookStore((s) => s.setPlanFirst);
  const setPendingPlanTurn = useRookStore((s) => s.setPendingPlanTurn);
  const setWorktreeSnapshot = useRookStore((s) => s.setWorktreeSnapshot);
  const autoApprove = useRookStore((s) => s.autoApprove);
  const setAutoApprove = useRookStore((s) => s.setAutoApprove);
  const contextUsage = useRookStore((s) => s.contextUsage);
  const thinkingLevel = useRookStore((s) => s.thinkingLevel);
  const setThinkingLevel = useRookStore((s) => s.setThinkingLevel);
  const availableThinkingLevels = useRookStore(
    (s) => s.availableThinkingLevels,
  );
  const setAvailableThinkingLevels = useRookStore(
    (s) => s.setAvailableThinkingLevels,
  );

  const [autoApproveConfirmOpen, setAutoApproveConfirmOpen] = useState(false);
  const [worktreeCompareOpen, setWorktreeCompareOpen] = useState(false);
  const [worktreeBusy, setWorktreeBusy] = useState(false);
  const [discardWorktreeConfirm, setDiscardWorktreeConfirm] = useState(false);
  const [worktreeCompareError, setWorktreeCompareError] = useState<string>();
  const [selectedComparePath, setSelectedComparePath] = useState<string>();
  const [expandedReceipts, setExpandedReceipts] = useState<
    Record<number, boolean>
  >({});

  const [search, setSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [availabilityFilter, setAvailabilityFilter] =
    useState<ModelAvailabilityFilter>("all");
  const [sessionSearch, setSessionSearch] = useState("");
  const modelTitleId = useId();
  const setupTitleId = useId();
  const modelDialogRef = useRef<HTMLDialogElement>(null);
  const setupDialogRef = useRef<HTMLDialogElement>(null);
  const outsidePressRef = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const deckRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [customProvidersOpen, setCustomProvidersOpen] = useState(false);
  const lastModelPickerNonceRef = useRef(modelPickerRequestNonce);
  const pendingModelPickerOpenRef = useRef(false);
  const [setupModel, setSetupModel] = useState<RookModel>();
  const [authPrompt, setAuthPrompt] = useState<{
    id: string;
    prompt: RookAuthPrompt;
  }>();
  const [authEvent, setAuthEvent] = useState<RookAuthEvent>();
  const [authValue, setAuthValue] = useState("");
  const [codeCopied, setCodeCopied] = useState(false);
  const [activeLogin, setActiveLogin] = useState<string>();
  const [activeLoginProvider, setActiveLoginProvider] = useState<string>();
  const [permission, setPermission] = useState<{
    permissionId: string;
    request: Record<string, unknown>;
  }>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [commandIndex, setCommandIndex] = useState(0);
  const [commandMenuDismissed, setCommandMenuDismissed] = useState(false);

  const catalogView = buildModelCatalogView(providers, models, {
    search,
    providerFilter,
    availabilityFilter,
  });
  const selectedModelAvailable = Boolean(currentModel);
  const commandMatches =
    prompt.startsWith("/") && !prompt.includes("\n")
      ? ROOK_COMMANDS.filter((item) =>
          item.command.startsWith(prompt.toLowerCase()),
        )
      : [];
  const commandMenuOpen =
    commandMatches.length > 0 &&
    !commandMenuDismissed &&
    !(commandMatches.length === 1 && commandMatches[0].command === prompt);
  const activeCommandIndex = Math.min(commandIndex, commandMatches.length - 1);

  function closeSetupModal() {
    if (activeLogin && session) {
      void service
        .cancelRookLogin(session, activeLogin)
        .catch((failure) =>
          setError(errorMessage(failure, "Sign-in cancellation failed.")),
        );
      setActiveLogin(undefined);
      setActiveLoginProvider(undefined);
      setAuthPrompt(undefined);
      setAuthValue("");
    }
    setSetupModel(undefined);
  }

  function closeModelPicker() {
    closeSetupModal();
    setModelPickerOpen(false);
  }

  function openModelPicker() {
    setSearch("");
    setProviderFilter("all");
    setAvailabilityFilter("all");
    setSetupModel(undefined);
    setModelPickerOpen(true);
  }

  function isPointerOutsideDialog(
    event: React.PointerEvent<HTMLDialogElement>,
  ) {
    const rect = event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  useEffect(() => {
    const dialog = modelDialogRef.current;
    if (!dialog) return;
    if (modelPickerOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      searchInput.current?.focus();
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [modelPickerOpen]);

  useEffect(() => {
    const dialog = setupDialogRef.current;
    if (!dialog) return;
    if (setupModel) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [setupModel]);

  function activateModelOption(model: RookModel, ready: boolean) {
    if (!ready) {
      setSetupModel(model);
      return;
    }
    setPending(true);
    void service
      .selectRookModel(session!, model)
      .then((confirmed) => {
        setCurrentModel(confirmed);
        setError(undefined);
        setModelPickerOpen(false);
        void service
          .setRookThinkingLevel?.(session!)
          .then((info) => {
            if (info?.current) {
              setThinkingLevel(info.current);
            }
            if (Array.isArray(info?.available)) {
              setAvailableThinkingLevels(info.available);
            }
          })
          .catch(() => undefined);
      })
      .catch((failure) =>
        setError(errorMessage(failure, "Model selection failed.")),
      )
      .finally(() => setPending(false));
  }

  function handleDeckKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight"
    ) {
      return;
    }
    const cards = Array.from(
      deckRef.current?.querySelectorAll<HTMLButtonElement>(
        ".rook-catalog-row:not(:disabled)",
      ) ?? [],
    );
    if (!cards.length) return;
    const currentIndex = cards.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    if (currentIndex === -1) return;
    event.preventDefault();
    const delta =
      event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (currentIndex + delta + cards.length) % cards.length;
    cards[nextIndex]?.focus();
  }

  useEffect(() => {
    if (focusNonce > 0) {
      promptRef.current?.focus();
    }
  }, [focusNonce]);

  useEffect(() => {
    if (modelPickerRequestNonce > lastModelPickerNonceRef.current) {
      lastModelPickerNonceRef.current = modelPickerRequestNonce;
      pendingModelPickerOpenRef.current = true;
      if (!session && !rookPending && activeProject && !browserPreview) {
        onRookStart();
      }
    }
    if (
      pendingModelPickerOpenRef.current &&
      session &&
      providerControlsAvailable
    ) {
      pendingModelPickerOpenRef.current = false;
      openModelPicker();
    }
  }, [
    activeProject,
    browserPreview,
    modelPickerRequestNonce,
    onRookStart,
    providerControlsAvailable,
    rookPending,
    session,
  ]);

  useEffect(() => setError(conversationError), [conversationError]);
  useEffect(() => {
    setPermissionPending(Boolean(permission));
  }, [permission, setPermissionPending]);

  useEffect(() => {
    shouldAutoScrollRef.current = true;
    setShowJumpToLatest(false);
    const element = conversationRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [activeSessionId, session]);

  useEffect(() => {
    if (!shouldAutoScrollRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      const element = conversationRef.current;
      if (element && shouldAutoScrollRef.current)
        element.scrollTop = element.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, runId]);

  function scrollToLatest() {
    shouldAutoScrollRef.current = true;
    setShowJumpToLatest(false);
    const element = conversationRef.current;
    if (element) {
      element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
    }
  }

  function handleConversationScroll() {
    const element = conversationRef.current;
    if (!element) return;
    const distanceFromBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight;
    const nearBottom = distanceFromBottom < 72;
    shouldAutoScrollRef.current = nearBottom;
    setShowJumpToLatest(!nearBottom);
  }

  function dispatchRookPrompt(
    userDisplayText: string,
    payloadText: string,
    serializedContext: string,
    options?: {
      isPlanOnly?: boolean;
      restoreDraftOnFail?: boolean;
      onFail?: () => void;
    },
  ) {
    if (!session) return;
    setPromptPending(true);
    shouldAutoScrollRef.current = true;
    setShowJumpToLatest(false);
    setMessages((items) => [...items, { role: "user", text: userDisplayText }]);
    if (options?.isPlanOnly) {
      setPendingPlanTurn({
        prompt: userDisplayText,
        context: serializedContext,
      });
    } else {
      setPendingPlanTurn(null);
    }
    setError(undefined);
    const send = async () => {
      if (
        rookMode === "build" &&
        !options?.isPlanOnly &&
        activeProject?.isGitRepository
      ) {
        if (
          documents.some(
            (document) =>
              document.projectId === activeProject.id &&
              document.content !== document.savedContent,
          )
        ) {
          throw new Error("Save open editor tabs before starting Rook Build.");
        }
        const checkpointProjectId =
          buildTarget === "worktree" && activeWorktree
            ? activeWorktree.path
            : activeProject.id;
        await service.saveWorkspaceCheckpoint(
          checkpointProjectId,
          "Before Rook Build",
          "automatic",
        );
      }
      await service.promptRookAsk(
        session,
        payloadText,
        serializedContext || undefined,
      );
    };
    void send().catch((failure) => {
      setPromptPending(false);
      setPendingPlanTurn(null);
      setMessages((items) =>
        items.at(-1)?.role === "user" ? items.slice(0, -1) : items,
      );
      if (options?.restoreDraftOnFail) {
        setPrompt(userDisplayText);
      }
      options?.onFail?.();
      setError(errorMessage(failure, "Your message could not be sent."));
    });
  }

  async function runRookCommand(command: RookCommand, text: string) {
    if (!session) return;
    shouldAutoScrollRef.current = true;
    setShowJumpToLatest(false);
    setMessages((items) => [...items, { role: "user", text }]);
    const addNotice = (notice: string) =>
      setMessages((items) => [...items, { role: "notice", text: notice }]);
    try {
      if (command.name === "compact") {
        if (!service.compactRookSession)
          throw new Error("This Rook version can't compact session context.");
        setCompacting("manual");
        const result = await service
          .compactRookSession(session, command.instructions)
          .finally(() => setCompacting(null));
        const before = result.tokensBefore;
        const after = result.estimatedTokensAfter;
        addNotice(
          typeof before === "number" && typeof after === "number"
            ? `Compacted session context: ${before} → ~${after} tokens`
            : "Compacted session context.",
        );
      } else if (command.name === "undo") {
        if (!service.undoRookFileChange)
          throw new Error("This Rook version can't undo file changes.");
        const result = await service.undoRookFileChange(
          session,
          command.confirm,
        );
        addNotice(result.message ?? "Rook has no file edit to undo.");
      }
    } catch (failure) {
      setError(
        errorMessage(
          failure,
          command.name === "compact"
            ? "Could not compact session context."
            : "Could not undo Rook's last file edit.",
        ),
      );
    }
  }

  useEffect(() => {
    if (!session || rookBusy || queueHeld || queuedPrompts.length === 0) return;
    const [next] = queuedPrompts;
    setQueuedPrompts((items) => items.slice(1));
    dispatchRookPrompt(next.text, next.payloadText, next.context, {
      isPlanOnly: next.isPlanOnly,
      onFail: () => {
        setQueuedPrompts((items) => [next, ...items]);
        setQueueHeld(true);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, rookBusy, queueHeld, queuedPrompts]);

  function continueRemainingTodos() {
    const text = [
      "Continue the current task. These phases are still incomplete:",
      ...remainingTodos.map((todo) => `- ${todo.title}`),
      "Implement each remaining phase and verify it. Do not stop until all are complete or you are genuinely blocked.",
    ].join("\n");
    dispatchRookPrompt(text, text, "");
  }

  function acceptRookCommand(command: string) {
    setPrompt(command);
    onRookDraftSave(command);
    setCommandIndex(0);
    setCommandMenuDismissed(false);
    promptRef.current?.focus();
  }

  function submitPrompt(steer = false) {
    const text = prompt.trim();
    if (!text) return;
    const command = parseRookCommand(text);
    if (command) {
      if (command.name === "undo-usage") {
        setError("Usage: /undo [confirm]");
        return;
      }
      if (!session) {
        setError("Connect to Rook before using this command.");
        return;
      }
      if (rookBusy) {
        setError("Wait for Rook to finish before using this command.");
        return;
      }
      setPrompt("");
      setCommandIndex(0);
      setError(undefined);
      void runRookCommand(command, text);
      return;
    }
    if (activeWorker) {
      void sendWorkerPrompt(activeWorker, text, steer);
      return;
    }
    if (
      currentModel &&
      providers.find((provider) => provider.id === currentModel.provider)
        ?.configured === false
    ) {
      setSetupModel(currentModel);
      setModelPickerOpen(true);
      setError("Sign in to the selected model before sending.");
      return;
    }
    if (
      !session ||
      (!currentModel && providerControlsAvailable) ||
      !selectedModelAvailable
    ) {
      setError("Choose an available model before sending.");
      return;
    }
    const serializedContext = serializeRookContextChips(rookContextChips);
    if (steer && runId && session) {
      setPrompt("");
      setError(undefined);
      void service
        .promptRookAsk(session, text, serializedContext, "steer")
        .then(() => {
          clearContextChips();
          setMessages((items) => [
            ...items,
            { role: "user", text, steered: true },
          ]);
        })
        .catch((failure) => {
          setPrompt((current) => current || text);
          setError(
            errorMessage(failure, "Could not send steering instruction."),
          );
        });
      return;
    }
    const isPlanOnly = rookMode === "build" && planFirst;
    const payloadText = isPlanOnly
      ? [
          "[PLAN FIRST — DO NOT EDIT FILES YET]",
          "Inspect the workspace read-only and respond with a concise implementation plan:",
          "1. Target files to edit",
          "2. Planned behavior & data changes",
          "3. Recommended checks to run",
          "Do not modify files in this turn.",
          "",
          `Request:\n${text}`,
        ].join("\n")
      : text;
    if (rookBusy || (queueHeld && queuedPrompts.length > 0)) {
      setQueuedPrompts((items) => [
        ...items,
        {
          id: crypto.randomUUID(),
          text,
          payloadText,
          context: serializedContext,
          isPlanOnly,
        },
      ]);
      setPrompt("");
      clearContextChips();
      setError(undefined);
      return;
    }
    setQueueHeld(false);
    setPrompt("");
    clearContextChips();
    dispatchRookPrompt(text, payloadText, serializedContext, {
      isPlanOnly,
      restoreDraftOnFail: true,
    });
  }

  async function ensureWorkerSession(
    worker: WorktreeWorkerSlot,
  ): Promise<string> {
    if (worker.sessionId) return worker.sessionId;
    if (!activeProject) throw new Error("No active project.");
    const workerSessionId = crypto.randomUUID().replaceAll("-", "");
    useWorkerStore.getState().updateWorker(worker.id, (cur) => ({
      ...cur,
      status: "preparing",
      error: undefined,
    }));
    const init = await service.startRookBuild(
      workerSessionId,
      activeProject.path,
      worker.worktreePath,
    );
    const desiredModel = currentModel ?? init.currentModel ?? null;
    if (
      desiredModel &&
      (init.currentModel?.provider !== desiredModel.provider ||
        init.currentModel?.id !== desiredModel.id)
    ) {
      await service
        .selectRookModel(workerSessionId, desiredModel)
        .catch(() => undefined);
    }
    useWorkerStore.getState().updateWorker(worker.id, (cur) => ({
      ...cur,
      sessionId: workerSessionId,
      model: desiredModel,
      status: "settled",
    }));
    return workerSessionId;
  }

  async function spawnWorktreeWorker(initialPrompt?: string) {
    if (!activeProject || !activeProject.isGitRepository || !workspaceTrusted) {
      return;
    }
    setWorkerSpawning(true);
    setError(undefined);
    const changeId = `w-${crypto.randomUUID().slice(0, 8)}`;
    const nextNum =
      workers.reduce((max, item) => {
        const match = /^W(\d+)$/.exec(item.label);
        return match ? Math.max(max, Number(match[1])) : max;
      }, 0) + 1;
    try {
      const wt = await service.createCandidateWorktree(
        activeProject.id,
        changeId,
      );
      const slot: WorktreeWorkerSlot = {
        id: wt.changeId,
        projectId: activeProject.id,
        label: `W${nextNum}`,
        branch: wt.branch,
        worktreePath: wt.path,
        model: currentModel,
        status: "preparing",
        messages: [],
        draft: "",
        promptPending: false,
        todos: [],
        receipt: null,
        snapshot: null,
        startedAt: Date.now(),
      };
      const added = useWorkerStore.getState().addWorker(slot);
      if (!added) {
        await service
          .discardWorktreeExperiment(activeProject.id, wt.path, wt.changeId)
          .catch(() => undefined);
        return;
      }
      const workerSessionId = await ensureWorkerSession(slot);
      if (initialPrompt) {
        const updated = useWorkerStore
          .getState()
          .workers.find((item) => item.id === slot.id);
        if (updated) {
          await sendWorkerPrompt(
            { ...updated, sessionId: workerSessionId },
            initialPrompt,
            false,
          );
        }
      }
    } catch (failure) {
      setError(errorMessage(failure, "Worktree worker could not be started."));
    } finally {
      setWorkerSpawning(false);
    }
  }

  async function sendWorkerPrompt(
    worker: WorktreeWorkerSlot,
    text: string,
    steer: boolean,
  ) {
    if (!activeProject) return;
    useWorkerStore.getState().updateWorker(worker.id, (cur) => ({
      ...cur,
      draft: "",
      error: undefined,
      promptPending: !steer,
      status: "running",
      messages: [
        ...cur.messages,
        { role: "user", text, ...(steer ? { steered: true } : {}) },
      ],
    }));
    try {
      const workerSessionId = await ensureWorkerSession(worker);
      await service.promptRookAsk(
        workerSessionId,
        text,
        undefined,
        steer ? "steer" : undefined,
      );
    } catch (failure) {
      useWorkerStore.getState().updateWorker(worker.id, (cur) => ({
        ...cur,
        promptPending: false,
        status: "failed",
        draft: cur.draft || text,
        error: errorMessage(failure, "Worker prompt could not be sent."),
      }));
    }
  }

  async function applyWorkerSlot(worker: WorktreeWorkerSlot) {
    if (!activeProject || worker.runId) return;
    await service.applyWorktreeExperiment(
      activeProject.id,
      worker.worktreePath,
      worker.id,
      true,
    );
    if (worker.sessionId) {
      await service.stopRookAsk(worker.sessionId).catch(() => undefined);
    }
    useWorkerStore.getState().removeWorker(worker.id);
    onRefreshWorkspace?.();
  }

  async function discardWorkerSlot(worker: WorktreeWorkerSlot) {
    if (!activeProject || worker.runId) return;
    if (worker.sessionId) {
      await service.stopRookAsk(worker.sessionId).catch(() => undefined);
    }
    await service.discardWorktreeExperiment(
      activeProject.id,
      worker.worktreePath,
      worker.id,
    );
    useWorkerStore.getState().removeWorker(worker.id);
  }

  async function runTurnVerifyCheck(_turnIndex: number) {
    if (!activeProject || !workspaceTrusted) return;
    const recipe = projectRecipes[0];
    setError(undefined);
    const targetChangeId = activeWorker?.id ?? activeWorktree?.changeId;
    const targetWorktreePath =
      activeWorker?.worktreePath ?? activeWorktree?.path;
    try {
      const execution = recipe
        ? await service.runProjectRecipe(
            activeProject.id,
            recipe.name,
            targetChangeId,
            targetWorktreePath,
          )
        : await service.runCheck(activeProject.id, "pnpm", ["test"]);
      setExecutions((items) => [execution, ...items]);
      if (activeWorker) {
        useWorkerStore.getState().updateWorker(activeWorker.id, (cur) => ({
          ...cur,
          verification: {
            status: execution.status,
            label: `${recipe?.name ?? "test"} · ${execution.status}`,
          },
        }));
      }
    } catch (failure) {
      setError(errorMessage(failure, "Verification check could not start."));
    }
  }

  async function handleToggleAutoApprove() {
    if (!activeProject) return;
    if (!autoApprove) {
      setAutoApproveConfirmOpen(true);
    } else {
      try {
        await service.setRookAutoApprove(activeProject.id, false);
        setAutoApprove(false);
      } catch (failure) {
        setError(errorMessage(failure, "Could not disable auto-approve."));
      }
    }
  }

  async function confirmEnableAutoApprove() {
    if (!activeProject) return;
    try {
      await service.setRookAutoApprove(activeProject.id, true);
      setAutoApprove(true);
      setAutoApproveConfirmOpen(false);
    } catch (failure) {
      setError(errorMessage(failure, "Could not enable auto-approve."));
    }
  }

  useEffect(() => {
    if (!session || !service.setRookThinkingLevel) return;
    void service
      .setRookThinkingLevel(session)
      .then((info) => {
        if (info?.current) setThinkingLevel(info.current);
        if (Array.isArray(info?.available)) {
          setAvailableThinkingLevels(info.available);
        }
      })
      .catch(() => undefined);
  }, [session, service, setThinkingLevel, setAvailableThinkingLevels]);

  async function cycleThinkingLevel() {
    if (!session) return;
    const effectiveLevels =
      availableThinkingLevels.length > 0
        ? availableThinkingLevels
        : ["off", "low", "medium", "high"];
    if (effectiveLevels.length <= 1) {
      setError("Thinking depth is not configurable for the selected model.");
      return;
    }
    const currentIdx = effectiveLevels.indexOf(thinkingLevel);
    const nextIdx =
      (currentIdx === -1 ? 0 : currentIdx + 1) % effectiveLevels.length;
    const nextLevel = effectiveLevels[nextIdx]!;
    try {
      const res = await service.setRookThinkingLevel?.(session, nextLevel);
      setThinkingLevel(res?.current ?? nextLevel);
      if (Array.isArray(res?.available)) {
        setAvailableThinkingLevels(res.available);
      }
    } catch (failure) {
      setError(errorMessage(failure, "Could not change thinking level."));
    }
  }

  useEffect(() => {
    if (!modelPickerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInput.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modelPickerOpen]);

  useEffect(() => {
    setPermission(undefined);
    setAuthPrompt(undefined);
    setAuthEvent(undefined);
    setAuthValue("");
    if (activeLoginProvider && activeLogin && session) {
      void service.cancelRookLogin(session, activeLogin).catch(() => undefined);
    }
    setActiveLogin(undefined);
    setActiveLoginProvider(undefined);
    setSetupModel(undefined);
    setModelPickerOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    if (!session || browserPreview) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void service
      .listenRook((event) => {
        if (event.sessionId !== session) return;
        const params = event.message.params as
          | Record<string, unknown>
          | undefined;
        if (
          event.message.method === "session/request_permission" &&
          typeof event.message.id === "string" &&
          params?.request &&
          typeof params.request === "object"
        ) {
          setPermission({
            permissionId: event.message.id,
            request: params.request as Record<string, unknown>,
          });
        }
        if (
          event.message.method === "provider/auth_prompt" &&
          typeof event.message.id === "string" &&
          params?.prompt &&
          typeof params.prompt === "object"
        ) {
          setAuthPrompt({
            id: event.message.id,
            prompt: params.prompt as RookAuthPrompt,
          });
          setAuthValue("");
        }
        if (
          event.message.method === "provider/auth_event" &&
          typeof params?.loginId === "string"
        ) {
          const auth = params.event as RookAuthEvent;
          setAuthEvent({ ...auth, loginId: params.loginId });
          if (["auth_url", "device_code"].includes(String(auth?.type))) {
            const url = auth.url ?? auth.verificationUri;
            if (url && /^https?:\/\//i.test(url)) {
              void service
                .openRookAuthUrl(url)
                .catch((failure) =>
                  setError(
                    errorMessage(
                      failure,
                      "The sign-in browser could not be opened.",
                    ),
                  ),
                );
            }
          }
        }
        if (
          event.message.method === "workspace/providers_changed" &&
          Array.isArray(params?.providers)
        ) {
          setProviders(params.providers as typeof providers);
          if (Array.isArray(params.models)) {
            const updatedModels = params.models as RookModel[];
            setModels(updatedModels);
            if (currentModel) {
              setCurrentModel(
                updatedModels.find(
                  (model) =>
                    model.provider === currentModel.provider &&
                    model.id === currentModel.id,
                ) ?? currentModel,
              );
            }
          }
        }
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [
    browserPreview,
    service,
    session,
    setProviders,
    setModels,
    currentModel,
    setCurrentModel,
  ]);

  if (browserPreview || !activeProject) {
    return (
      <div className="rook-panel-empty">
        <p className="inspector-muted">
          Rook requires the desktop app and an open project.
        </p>
      </div>
    );
  }

  const displayMessages = activeWorker ? activeWorker.messages : messages;
  const displayRunId = activeWorker ? activeWorker.runId : runId;
  const displaySession = activeWorker ? activeWorker.sessionId : session;
  const displayTodos = activeWorker ? activeWorker.todos : todos;
  const displayRemainingTodos = displayTodos.filter(
    (todo) => todo.status !== "completed",
  );
  const displayPermission = activeWorker
    ? activeWorker.pendingPermission
    : permission;
  const displayPrompt = activeWorker ? activeWorker.draft : prompt;
  const displayError = activeWorker ? (activeWorker.error ?? error) : error;
  const displayBusy = activeWorker
    ? Boolean(
        activeWorker.runId ||
          activeWorker.promptPending ||
          activeWorker.status === "preparing",
      )
    : rookBusy;
  const displayWorktree = activeWorker
    ? {
        branch: activeWorker.branch,
        path: activeWorker.worktreePath,
        changeId: activeWorker.id,
        snapshot: activeWorker.snapshot,
        isWorker: true as const,
      }
    : activeWorktree
      ? {
          branch: activeWorktree.branch,
          path: activeWorktree.path,
          changeId: activeWorktree.changeId,
          snapshot: worktreeSnapshot,
          isWorker: false as const,
        }
      : null;

  return (
    <section
      className={`rook-panel rook-panel-${variant}`}
      aria-label="Rook co-pilot"
    >
      {variant === "expanded" && sessionStorage && (
        <aside className="rook-sessions" aria-label="Sessions">
          <header className="rook-sessions-heading">
            <h2>Sessions</h2>
            <button
              className="rook-new-session"
              type="button"
              aria-label={rookMode === "build" ? "New Build" : "New Ask"}
              title={rookMode === "build" ? "New Build" : "New Ask"}
              disabled={!session || pending || Boolean(runId)}
              onClick={onRookNewSession}
            >
              +
            </button>
          </header>
          <label className="rook-session-search">
            <span aria-hidden="true">⌕</span>
            <input
              aria-label="Search sessions"
              placeholder="Search sessions…"
              value={sessionSearch}
              onChange={(event) => setSessionSearch(event.currentTarget.value)}
            />
          </label>
          {groupRookSessions(sessions, sessionSearch).map((group) => (
            <div className="rook-session-group" key={group.label}>
              <h3>{group.label}</h3>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.id === activeSessionId ? "is-active" : ""}
                  aria-current={
                    item.id === activeSessionId ? "true" : undefined
                  }
                  disabled={!session || Boolean(runId)}
                  onClick={() => onRookOpenSession(item.id)}
                >
                  <span className="rook-session-title">
                    {rookSessionTitle(item)}
                  </span>
                  <time dateTime={item.modified}>
                    {group.label === "Older"
                      ? new Date(item.modified).toLocaleDateString([], {
                          month: "short",
                          day: "numeric",
                        })
                      : new Date(item.modified).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                  </time>
                </button>
              ))}
            </div>
          ))}
        </aside>
      )}

      <div className="rook-chat">
        <header className="rook-chat-topbar">
          <div className="rook-chat-meta">
            {variant === "expanded" ? (
              <>
                <h2>
                  {messages
                    .find((message) => message.role === "user")
                    ?.text.slice(0, 80) ??
                    (rookMode === "build" ? "New Build" : "New Ask")}
                </h2>
                <p>
                  {rookMode === "build"
                    ? `${activeProject.name} · Edits directly · ${sandboxSummary(rookSandbox)}`
                    : `${activeProject.name} · Read-only · won’t edit files`}
                </p>
              </>
            ) : activeWorker ? (
              <div className="rook-docked-controls">
                <span className="rook-worker-mode-pill">
                  {activeWorker.label} · {activeWorker.branch}
                </span>
              </div>
            ) : (
              <div className="rook-docked-controls">
                {sessionStorage && (
                  <>
                    <select
                      aria-label="Rook session"
                      className="rook-session-select"
                      value={activeSessionId ?? ""}
                      disabled={!session || Boolean(runId)}
                      onChange={(event) => {
                        if (event.currentTarget.value) {
                          onRookOpenSession(event.currentTarget.value);
                        }
                      }}
                    >
                      {sessions.length === 0 && (
                        <option value="">
                          {rookMode === "build" ? "New Build" : "New Ask"}
                        </option>
                      )}
                      {sessions.slice(0, 25).map((item) => (
                        <option key={item.id} value={item.id}>
                          {rookSessionTitle(item).slice(0, 38)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={
                        rookMode === "build" ? "New Build" : "New Ask"
                      }
                      title="New Rook session"
                      disabled={!session || pending || Boolean(runId)}
                      onClick={onRookNewSession}
                    >
                      +
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="rook-docked-topbar-right">
            {variant === "docked" && (activeWorker || rookMode === "build") && (
              <span
                className="rook-build-badge"
                title={
                  activeWorker
                    ? `Isolated worktree (${activeWorker.branch})`
                    : sandboxSummary(rookSandbox)
                }
              >
                <span className="rook-build-badge-dot" aria-hidden="true" />
                {activeWorker ? "Worktree" : "Build"}
              </span>
            )}
            {onToggleExpand && (
              <button
                type="button"
                className="icon-button"
                aria-label={
                  variant === "expanded"
                    ? "Dock Rook panel"
                    : "Expand Rook panel"
                }
                title={
                  variant === "expanded"
                    ? "Dock to right panel (⌘⇧R)"
                    : "Expand full-width focus view (⌘⇧R)"
                }
                onClick={onToggleExpand}
              >
                {variant === "expanded" ? "⤡" : "⤢"}
              </button>
            )}
          </div>
        </header>

        {activeProject.isGitRepository &&
          !browserPreview &&
          (rookMode === "build" || workers.length > 0) && (
            <WorkerStrip
              workers={workers}
              activeWorkerId={activeWorker?.id ?? null}
              canSpawn={workspaceTrusted}
              spawning={workerSpawning}
              onSelectWorker={setActiveWorkerId}
              onSpawnWorker={spawnWorktreeWorker}
            />
          )}

        {!activeWorker && rookPending && !session && (
          <p className="rook-status-note" role="status">
            Connecting to Rook… your draft is safe here.
          </p>
        )}
        {!activeWorker && rookStartupError && !session && (
          <div className="rook-startup-error" role="alert">
            <p>{rookStartupError}</p>
            <button
              className="button button-quiet"
              type="button"
              disabled={rookPending}
              onClick={onRookStart}
            >
              Retry connection
            </button>
          </div>
        )}
        {displayWorktree && (
          <div
            className="rook-worktree-banner"
            role="region"
            aria-label="Isolated candidate worktree"
          >
            <div className="rook-worktree-banner-info">
              <span className="status-pill">
                {activeWorker ? `${activeWorker.label} · ` : "Worktree · "}
                {displayWorktree.branch}
              </span>
              <span className="rook-worktree-count">
                {displayWorktree.snapshot
                  ? `${displayWorktree.snapshot.files.length} changed`
                  : "Isolated sandbox"}
              </span>
              {activeWorker?.verification && (
                <span
                  className={`verify-status-pill verify-status-${activeWorker.verification.status}`}
                >
                  {activeWorker.verification.label}
                </span>
              )}
              {displayWorktree.snapshot &&
                displayWorktree.snapshot.conflictCount > 0 && (
                  <span className="verify-status-pill verify-status-failed">
                    {displayWorktree.snapshot.conflictCount} conflict
                  </span>
                )}
            </div>
            <div className="rook-worktree-banner-actions">
              <button
                type="button"
                className="button button-quiet"
                disabled={worktreeBusy}
                onClick={async () => {
                  setWorktreeBusy(true);
                  try {
                    const snap = await service.inspectWorktreeExperiment(
                      activeProject.id,
                      displayWorktree.path,
                    );
                    if (activeWorker) {
                      useWorkerStore
                        .getState()
                        .updateWorker(activeWorker.id, (cur) => ({
                          ...cur,
                          snapshot: snap,
                        }));
                    } else {
                      setWorktreeSnapshot(snap);
                    }
                    setSelectedComparePath(snap.files[0]?.path);
                    setWorktreeCompareOpen(true);
                  } catch (failure) {
                    setError(
                      errorMessage(
                        failure,
                        "Candidate worktree changes could not be inspected.",
                      ),
                    );
                  } finally {
                    setWorktreeBusy(false);
                  }
                }}
              >
                Review changes
              </button>
              {projectRecipes[0] && (
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={worktreeBusy || Boolean(displayRunId)}
                  onClick={() =>
                    void runTurnVerifyCheck(displayMessages.length)
                  }
                >
                  Verify
                </button>
              )}
              {(activeWorker || onApplyWorktree) && (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={
                    worktreeBusy ||
                    Boolean(displayRunId) ||
                    (displayWorktree.snapshot !== null &&
                      displayWorktree.snapshot.files.length === 0) ||
                    (displayWorktree.snapshot !== null &&
                      displayWorktree.snapshot.conflictCount > 0)
                  }
                  onClick={async () => {
                    setWorktreeBusy(true);
                    try {
                      if (activeWorker) {
                        await applyWorkerSlot(activeWorker);
                      } else if (onApplyWorktree) {
                        await onApplyWorktree();
                      }
                      setWorktreeCompareOpen(false);
                    } catch (failure) {
                      setError(
                        errorMessage(
                          failure,
                          "Candidate worktree edits could not be applied.",
                        ),
                      );
                    } finally {
                      setWorktreeBusy(false);
                    }
                  }}
                >
                  Apply
                </button>
              )}
              {(activeWorker || onDiscardWorktree) && (
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={worktreeBusy || Boolean(displayRunId)}
                  onClick={async () => {
                    setWorktreeBusy(true);
                    try {
                      if (activeWorker) {
                        await discardWorkerSlot(activeWorker);
                      } else if (onDiscardWorktree) {
                        await onDiscardWorktree();
                      }
                      setWorktreeCompareOpen(false);
                    } catch (failure) {
                      setError(
                        errorMessage(
                          failure,
                          "Candidate worktree could not be discarded.",
                        ),
                      );
                    } finally {
                      setWorktreeBusy(false);
                    }
                  }}
                >
                  Discard
                </button>
              )}
            </div>
          </div>
        )}

        <span className="sr-only" role="status">
          {displayRunId ? "Rook is responding" : ""}
        </span>
        <div
          className="rook-conversation"
          ref={conversationRef}
          onScroll={handleConversationScroll}
        >
          {displayMessages.length === 0 && (
            <div className="rook-welcome">
              {variant === "docked" ? (
                <div className="rook-cli-welcome-head">
                  <span className="rook-cli-welcome-sigil" aria-hidden="true">
                    ◆
                  </span>
                  <span className="rook-cli-welcome-title">
                    {activeWorker
                      ? `ROOK WORKER ${activeWorker.label} · build`
                      : `ROOK CLI · ${rookMode}`}
                  </span>
                  <span className="rook-cli-welcome-project">
                    {activeProject.name}
                  </span>
                </div>
              ) : (
                <>
                  <span className="rook-welcome-emblem" aria-hidden="true">
                    ✳
                  </span>
                  <h3>
                    {activeWorker || rookMode === "build"
                      ? "What would you like to build?"
                      : "What would you like to know?"}
                  </h3>
                </>
              )}
              <p>
                {activeWorker
                  ? `Isolated worktree (${activeWorker.branch}) — safe parallel Build.`
                  : rookMode === "build"
                    ? "Edits files directly with instant pre-turn undo."
                    : "Read-only exploration with cited files and line links."}
              </p>
              <div
                className="rook-welcome-starters"
                aria-label="Suggested prompts"
              >
                {(activeWorker || rookMode === "build"
                  ? [
                      "Fix diagnostics in the active file",
                      "Add focused unit tests",
                      "Refactor cleanly with minimal diff",
                    ]
                  : [
                      "Explain the active file",
                      "Trace callers & data flow",
                      "Summarize uncommitted changes",
                    ]
                ).map((starter) => (
                  <button
                    key={starter}
                    type="button"
                    className="rook-starter-chip"
                    onClick={() => {
                      if (activeWorker) {
                        useWorkerStore
                          .getState()
                          .updateWorker(activeWorker.id, (cur) => ({
                            ...cur,
                            draft: starter,
                          }));
                      } else {
                        setPrompt(starter);
                        onRookDraftSave(starter);
                      }
                      promptRef.current?.focus();
                    }}
                  >
                    {starter}
                  </button>
                ))}
              </div>
            </div>
          )}
          {displayMessages.length > 0 &&
            displayMessages.map((message, index) => {
              if (message.role === "notice")
                return (
                  <p
                    key={`${index}-notice`}
                    className="rook-command-notice"
                    role="status"
                  >
                    {message.text}
                  </p>
                );
              if (
                message.role === "assistant" &&
                !message.text &&
                !message.tools?.length &&
                message.runId !== displayRunId
              )
                return null;
              const isSettledAssistant =
                message.role === "assistant" && message.runId !== displayRunId;
              const touchedFiles = message.touchedFiles ?? [];
              const hasFlags = Boolean(message.steered || message.cancelled);

              const turnFlags = hasFlags ? (
                <div className="rook-cli-turn-flags">
                  {message.steered && (
                    <span className="rook-cli-flag">[steered]</span>
                  )}
                  {message.cancelled && (
                    <span className="rook-cli-flag is-danger">[cancelled]</span>
                  )}
                </div>
              ) : null;

              const turnContent = (
                <>
                  {variant === "docked" ? (
                    turnFlags
                  ) : (
                    <div className="rook-message-head">
                      <strong>
                        {message.role === "user" ? "You" : "Rook"}
                      </strong>
                      {message.steered && (
                        <span className="status-pill">Steered · applied</span>
                      )}
                      {message.cancelled && (
                        <span className="verify-status-pill verify-status-cancelled">
                          Cancelled
                        </span>
                      )}
                    </div>
                  )}

                  {(() => {
                    const timeline = segmentsForMessage(message);
                    const trailingIsText =
                      timeline.at(-1)?.kind === "text" &&
                      Boolean(
                        (timeline.at(-1) as { kind: "text"; text: string })
                          .text,
                      );
                    return (
                      <>
                        {timeline.map((segment, segIndex) =>
                          segment.kind === "tools" ? (
                            <div
                              className="rook-tool-trace"
                              key={`tools-${segIndex}`}
                            >
                              {segment.tools.map((tool) => (
                                <RookToolRow
                                  key={tool.id}
                                  tool={tool}
                                  variant={variant}
                                />
                              ))}
                            </div>
                          ) : (
                            <RookMarkdown
                              key={`text-${segIndex}`}
                              text={segment.text}
                              projectPath={activeProject.path}
                              onOpenFileRef={openRookFileRef}
                              onPreviewPatch={
                                onPreviewRookPatch
                                  ? previewRookPatchStable
                                  : undefined
                              }
                            />
                          ),
                        )}
                        {message.role === "assistant" &&
                          message.runId === displayRunId &&
                          !trailingIsText && (
                            <p className="rook-thinking">
                              {rookCancelling ? "Stopping…" : "Thinking…"}
                            </p>
                          )}
                      </>
                    );
                  })()}

                  {message.role === "assistant" && message.incomplete && (
                    <>
                      <p className="rook-incomplete" role="status">
                        {variant === "docked"
                          ? "[!] Rook stopped before providing a final answer."
                          : "Rook stopped before providing a final answer."}
                      </p>
                      {rookMode === "build" && remainingTodos.length > 0 && (
                        <div className="rook-turn-diff-actions">
                          <button
                            type="button"
                            className="button button-primary"
                            disabled={!session || rookBusy}
                            onClick={continueRemainingTodos}
                          >
                            Continue remaining phases →
                          </button>
                        </div>
                      )}
                    </>
                  )}

                  {isSettledAssistant &&
                    message.planOnly &&
                    message.planOriginalPrompt && (
                      <div className="rook-turn-diff-strip">
                        <span className="rook-turn-diff-count">
                          Plan ready · no files edited
                        </span>
                        <div className="rook-turn-diff-actions">
                          <button
                            type="button"
                            className="button button-primary"
                            disabled={!session || rookBusy}
                            onClick={() => {
                              setPlanFirst(false);
                              dispatchRookPrompt(
                                `Approve & Build: ${message.planOriginalPrompt}`,
                                [
                                  "Execute the approved plan end-to-end in this run.",
                                  "Implement every phase, track each phase with rook_todo, and do not stop after an intermediate phase unless genuinely blocked.",
                                  "",
                                  `Approved request:\n${message.planOriginalPrompt}`,
                                ].join("\n"),
                                message.planOriginalContext ?? "",
                              );
                            }}
                          >
                            Approve &amp; Build →
                          </button>
                        </div>
                      </div>
                    )}

                  {isSettledAssistant &&
                    touchedFiles.length > 0 &&
                    (() => {
                      const hasPendingDiff = hasPendingTouchedDiff(
                        touchedFiles,
                        {
                          buildTarget,
                          directDirtyPaths: editorGitStatus?.files.map(
                            (entry) => entry.path,
                          ),
                          worktreeDirtyPaths: worktreeSnapshot?.files.map(
                            (entry) => entry.path,
                          ),
                        },
                      );
                      return (
                        <div className="rook-turn-diff-strip">
                          <span className="rook-turn-diff-count">
                            {touchedFiles.length} file
                            {touchedFiles.length === 1 ? "" : "s"}{" "}
                            {hasPendingDiff ? "touched" : "committed"}
                          </span>
                          {hasPendingDiff &&
                            onOpenReview &&
                            activeProject.isGitRepository && (
                              <div className="rook-turn-diff-actions">
                                <button
                                  type="button"
                                  className="button button-quiet"
                                  onClick={() =>
                                    onOpenReview(touchedFiles, "last_review")
                                  }
                                >
                                  Inspect diff ↗
                                </button>
                              </div>
                            )}
                        </div>
                      );
                    })()}

                  {isSettledAssistant &&
                    message.text &&
                    onOpenReview &&
                    activeProject.isGitRepository &&
                    touchedFiles.length === 0 && (
                      <div className="rook-message-actions">
                        <button
                          type="button"
                          className="button button-quiet"
                          onClick={() =>
                            onOpenReview(
                              undefined,
                              rookMode === "build" ? "last_review" : "head",
                            )
                          }
                        >
                          Open Review ↗
                        </button>
                      </div>
                    )}

                  {isSettledAssistant &&
                    message.receipt &&
                    message.receipt.verificationStatus !== "no_edits" &&
                    (() => {
                      const receipt = message.receipt;
                      const badgeLabel: Record<
                        typeof receipt.verificationStatus,
                        string
                      > = {
                        verified: "VERIFIED",
                        stale: "STALE",
                        failed: "FAILED",
                        unverified: "UNVERIFIED",
                        blocked: "BLOCKED",
                        no_edits: "NO EDITS",
                      };
                      const editedCount =
                        receipt.editedFiles.length +
                        receipt.unattributedFiles.length;
                      const checkCount = receipt.checks.length;
                      const expanded = Boolean(expandedReceipts[index]);
                      const needsCheck =
                        receipt.verificationStatus === "unverified" ||
                        receipt.verificationStatus === "stale" ||
                        receipt.verificationStatus === "failed";
                      const firstRecipe = projectRecipes[0];
                      return (
                        <div className="rook-receipt-strip">
                          <div className="rook-receipt-row">
                            <button
                              type="button"
                              className="rook-receipt-toggle"
                              aria-expanded={expanded}
                              onClick={() =>
                                setExpandedReceipts((prev) => ({
                                  ...prev,
                                  [index]: !prev[index],
                                }))
                              }
                            >
                              <span
                                className={`rook-receipt-badge is-${receipt.verificationStatus}`}
                              >
                                [{badgeLabel[receipt.verificationStatus]}]
                              </span>
                              <span className="rook-receipt-meta">
                                {editedCount} file
                                {editedCount === 1 ? "" : "s"} ·{" "}
                                {checkCount === 0
                                  ? "no checks run"
                                  : `${checkCount} check${checkCount === 1 ? "" : "s"}`}
                              </span>
                            </button>
                            <div className="rook-receipt-actions">
                              {needsCheck &&
                                workspaceTrusted &&
                                firstRecipe && (
                                  <button
                                    type="button"
                                    className="button button-quiet"
                                    disabled={Boolean(runId)}
                                    onClick={() =>
                                      void runTurnVerifyCheck(index)
                                    }
                                  >
                                    Run {firstRecipe.name} ↗
                                  </button>
                                )}
                              {onOpenReview &&
                                activeProject.isGitRepository && (
                                  <button
                                    type="button"
                                    className="button button-quiet"
                                    onClick={() =>
                                      onOpenReview(
                                        receipt.editedFiles.length > 0
                                          ? receipt.editedFiles
                                          : undefined,
                                        "last_review",
                                      )
                                    }
                                  >
                                    Delta ↗
                                  </button>
                                )}
                            </div>
                          </div>
                          {expanded && (
                            <div className="rook-receipt-details">
                              {receipt.incompleteNotice && (
                                <p className="rook-receipt-notice">
                                  {receipt.incompleteNotice}
                                </p>
                              )}
                              {receipt.checks.length > 0 ? (
                                <ul className="rook-receipt-checks">
                                  {receipt.checks.map((check, checkIndex) => (
                                    <li
                                      key={`${check.label}-${checkIndex}`}
                                      className={`rook-receipt-check is-${check.status}`}
                                    >
                                      <span>
                                        [{check.status.toUpperCase()}]
                                      </span>{" "}
                                      <code>{check.label}</code>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="rook-receipt-notice">
                                  No test or check command ran during this Build
                                  turn.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                  {isSettledAssistant &&
                    message.stats?.elapsedMs !== undefined && (
                      <p className="rook-response-stats">
                        {formatResponseStats(message.stats)}
                      </p>
                    )}
                </>
              );

              return (
                <article
                  className={
                    variant === "docked"
                      ? `rook-message rook-message-${message.role} rook-cli-${message.role}`
                      : `rook-message rook-message-${message.role}`
                  }
                  key={`${index}-${message.role}`}
                >
                  {variant === "docked" ? (
                    <>
                      <span className="rook-cli-sigil" aria-hidden="true">
                        {message.role === "user" ? "❯" : "✦"}
                      </span>
                      <span className="sr-only">
                        {message.role === "user" ? "You" : "Rook"}
                      </span>
                      <div className="rook-cli-turn-body">{turnContent}</div>
                    </>
                  ) : (
                    turnContent
                  )}
                </article>
              );
            })}
        </div>

        {showJumpToLatest && displayMessages.length > 0 && (
          <button
            className="rook-scroll-latest"
            type="button"
            onClick={scrollToLatest}
          >
            ↓ Latest
          </button>
        )}

        {displaySession && displayPermission && (
          <RookPermissionCard
            request={displayPermission.request}
            onRespond={(choice) =>
              void service
                .respondRookPermission(
                  displaySession,
                  displayPermission.permissionId,
                  choice,
                )
                .then(() => {
                  if (activeWorker) {
                    useWorkerStore
                      .getState()
                      .updateWorker(activeWorker.id, (cur) => ({
                        ...cur,
                        pendingPermission: undefined,
                        status: "running",
                      }));
                  } else {
                    setPermission(undefined);
                  }
                })
                .catch((failure) => setError(String(failure)))
            }
          />
        )}

        {displayTodos.length > 0 && (
          <section className="rook-todos" aria-label="Task phases">
            <strong className="rook-todos-count">
              [PHASES // {displayTodos.length - displayRemainingTodos.length}/
              {displayTodos.length}]
            </strong>
            <ol className="rook-todos-list">
              {displayTodos.map((todo) => (
                <li key={todo.id} className={`rook-todo is-${todo.status}`}>
                  {todo.status === "completed"
                    ? "[x]"
                    : todo.status === "in_progress"
                      ? "[>]"
                      : "[ ]"}{" "}
                  {todo.title}
                </li>
              ))}
            </ol>
          </section>
        )}

        <div className="rook-composer-dock-wrap">
          {!providerControlsAvailable && displaySession && (
            <p className="rook-version-note" role="status">
              This Rook version doesn’t provide a model picker. Ask will use its
              current Rook model.
            </p>
          )}
          {displayError && (
            <p className="inline-error" role="alert">
              {displayError}
            </p>
          )}
          {!activeWorker && rookStartupError && session && (
            <p className="inline-error" role="alert">
              {rookStartupError}
            </p>
          )}
          <form
            className="rook-composer"
            onSubmit={(event) => {
              event.preventDefault();
              submitPrompt();
            }}
          >
            {rookContextChips.length > 0 && (
              <div className="rook-context-chips" aria-label="Attached context">
                {rookContextChips.map((chip) => {
                  const liveDoc = chip.filePath
                    ? documents.find(
                        (doc) =>
                          doc.projectId === activeProject.id &&
                          doc.path === chip.filePath,
                      )
                    : undefined;
                  const isStale = Boolean(
                    liveDoc &&
                      chip.sourceSnapshot !== undefined &&
                      liveDoc.content !== chip.sourceSnapshot,
                  );
                  return (
                    <span
                      key={chip.id}
                      className={`rook-context-chip${isStale ? " is-stale" : ""}`}
                    >
                      <span>{chip.label}</span>
                      {isStale && (
                        <small title="Attached file was edited after attaching">
                          stale
                        </small>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${chip.label}`}
                        onClick={() => removeContextChip(chip.id)}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            {!activeWorker && rookCancelling && (
              <div className="rook-steering-status" role="status">
                <span>Cancelling current run…</span>
              </div>
            )}

            {!activeWorker && compacting && (
              <div
                className="rook-steering-status rook-compacting"
                role="status"
              >
                <span>
                  {compacting === "retrying"
                    ? "Retrying session compaction…"
                    : "Compacting session context…"}
                </span>
              </div>
            )}

            {!activeWorker && queuedPrompts.length > 0 && (
              <div className="rook-queue-tray" aria-label="Queued prompts">
                <div className="rook-queue-head">
                  <span>
                    [QUEUED // {queuedPrompts.length}]
                    {queueHeld ? " · HELD" : ""}
                  </span>
                  <div>
                    {queueHeld && (
                      <button
                        type="button"
                        className="button button-quiet"
                        onClick={() => setQueueHeld(false)}
                      >
                        Send next
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-quiet"
                      onClick={() => {
                        setQueuedPrompts([]);
                        setQueueHeld(false);
                      }}
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <ol>
                  {queuedPrompts.map((item) => (
                    <li key={item.id}>
                      <span>{item.text}</span>
                      <button
                        type="button"
                        aria-label="Remove queued prompt"
                        onClick={() =>
                          setQueuedPrompts((items) =>
                            items.filter((queued) => queued.id !== item.id),
                          )
                        }
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {prompt.trim() && !session && !rookPending && !rookStartupError && (
              <button
                className="rook-draft-action"
                type="button"
                onClick={onRookStart}
              >
                Connect to send your draft
              </button>
            )}

            {commandMenuOpen && (
              <div
                className="rook-command-menu"
                role="listbox"
                aria-label="Rook commands"
              >
                {commandMatches.map((item, index) => (
                  <button
                    key={item.command}
                    type="button"
                    role="option"
                    aria-selected={index === activeCommandIndex}
                    className={`rook-command-option${index === activeCommandIndex ? " is-active" : ""}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      acceptRookCommand(item.command);
                    }}
                  >
                    <span>{item.command}</span>
                    <span>{item.description}</span>
                  </button>
                ))}
              </div>
            )}

            <div
              className={
                variant === "docked"
                  ? "rook-composer-row rook-cli-composer-row"
                  : "rook-composer-row"
              }
            >
              {variant === "docked" && (
                <span className="rook-cli-input-prompt" aria-hidden="true">
                  ❯
                </span>
              )}
              <textarea
                ref={promptRef}
                id="rook-prompt"
                rows={2}
                aria-label={
                  activeWorker
                    ? `Instruct worker ${activeWorker.label}`
                    : rookMode === "build"
                      ? "Instruct Rook Build for this project"
                      : "Ask about this project"
                }
                aria-autocomplete="list"
                value={displayPrompt}
                onChange={(event) => {
                  const val = event.target.value;
                  if (activeWorker) {
                    useWorkerStore
                      .getState()
                      .updateWorker(activeWorker.id, (cur) => ({
                        ...cur,
                        draft: val,
                      }));
                  } else {
                    setPrompt(val);
                    onRookDraftSave(val);
                  }
                  setCommandIndex(0);
                  setCommandMenuDismissed(false);
                }}
                onKeyDown={(event) => {
                  if (commandMenuOpen && !event.nativeEvent.isComposing) {
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      event.preventDefault();
                      const step = event.key === "ArrowDown" ? 1 : -1;
                      setCommandIndex(
                        (activeCommandIndex + step + commandMatches.length) %
                          commandMatches.length,
                      );
                      return;
                    }
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setCommandMenuDismissed(true);
                      return;
                    }
                    const highlighted = commandMatches[activeCommandIndex];
                    const completes =
                      highlighted.command !== prompt &&
                      (event.key === "Tab" ||
                        (event.key === "Enter" && !event.shiftKey));
                    if (completes) {
                      event.preventDefault();
                      acceptRookCommand(highlighted.command);
                      return;
                    }
                  }
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    submitPrompt();
                  }
                }}
                maxLength={64000}
                placeholder={
                  activeWorker
                    ? `Describe changes for ${activeWorker.label} (${activeWorker.branch})…`
                    : rookBusy
                      ? "Queue next prompt… (Enter)"
                      : rookMode === "build"
                        ? "Describe changes to build… (⌘L)"
                        : "Ask about this codebase… (⌘L)"
                }
              />
            </div>

            {!activeWorker &&
              (rookMode === "build" || Boolean(thinkingLevel)) && (
                <div
                  className="rook-composer-options"
                  role="toolbar"
                  aria-label="Session execution options"
                >
                  {rookMode === "build" && (
                    <button
                      type="button"
                      aria-pressed={planFirst}
                      className={`rook-option-chip${planFirst ? " is-active" : ""}`}
                      title="Inspect and present a plan before editing files"
                      disabled={Boolean(runId)}
                      onClick={() => setPlanFirst(!planFirst)}
                    >
                      <span className="rook-option-dot" aria-hidden="true" />
                      <span>Plan first</span>
                    </button>
                  )}

                  {rookMode === "build" && workspaceTrusted && (
                    <button
                      type="button"
                      aria-pressed={autoApprove}
                      className={`rook-option-chip is-trust${autoApprove ? " is-active" : ""}`}
                      title={
                        autoApprove
                          ? "Auto-approve active for non-destructive commands. Destructive actions and sensitive files remain protected."
                          : "Enable auto-approve for non-destructive build commands"
                      }
                      disabled={Boolean(runId)}
                      onClick={handleToggleAutoApprove}
                    >
                      <span className="rook-option-dot" aria-hidden="true" />
                      <span>Auto-approve</span>
                    </button>
                  )}

                  {(availableThinkingLevels.length === 0 ||
                    availableThinkingLevels.length > 1 ||
                    (thinkingLevel && thinkingLevel !== "off")) && (
                    <button
                      type="button"
                      aria-pressed={thinkingLevel !== "off"}
                      className={`rook-option-chip is-think${thinkingLevel !== "off" ? " is-active" : ""}`}
                      title={
                        availableThinkingLevels.length > 1
                          ? `Thinking depth: ${thinkingLevel}. Click to cycle (${availableThinkingLevels.join(" → ")}).`
                          : availableThinkingLevels.length === 1 &&
                              availableThinkingLevels[0] !== "off"
                            ? `Thinking depth: ${thinkingLevel} (fixed by model)`
                            : `Thinking depth: ${thinkingLevel}. Click to cycle.`
                      }
                      disabled={
                        Boolean(runId) ||
                        (availableThinkingLevels.length === 1 &&
                          availableThinkingLevels[0] !== "off")
                      }
                      onClick={cycleThinkingLevel}
                    >
                      <span className="rook-option-dot" aria-hidden="true" />
                      <span>Think:</span>
                      <span className="rook-option-value">
                        {thinkingLevel === "medium"
                          ? "Med"
                          : thinkingLevel === "xhigh"
                            ? "X-High"
                            : thinkingLevel.charAt(0).toUpperCase() +
                              thinkingLevel.slice(1)}
                      </span>
                    </button>
                  )}
                </div>
              )}

            <div className="rook-composer-toolbar">
              <div className="rook-composer-controls">
                {activeWorker ? (
                  <span className="rook-worker-mode-pill">
                    Isolated Build ·{" "}
                    {activeWorker.model?.name ??
                      currentModel?.name ??
                      "default model"}
                  </span>
                ) : (
                  <div
                    className="rook-mode-toggle"
                    role="group"
                    aria-label="Rook mode"
                  >
                    <button
                      type="button"
                      aria-pressed={rookMode === "ask"}
                      className={rookMode === "ask" ? "is-active" : ""}
                      disabled={rookPending || Boolean(runId)}
                      onClick={() => onRookModeChange("ask")}
                    >
                      Ask
                    </button>
                    <button
                      type="button"
                      aria-pressed={rookMode === "build"}
                      className={rookMode === "build" ? "is-active" : ""}
                      disabled={rookPending || Boolean(runId)}
                      onClick={() => onRookModeChange("build")}
                    >
                      Build
                    </button>
                  </div>
                )}

                {!activeWorker && providerControlsAvailable && (
                  <>
                    <button
                      className="rook-model-trigger"
                      type="button"
                      disabled={!session}
                      title={currentModel?.name ?? "Choose a model"}
                      onClick={openModelPicker}
                    >
                      <span className="rook-model-diamond" aria-hidden="true">
                        ◇
                      </span>
                      <span className="rook-model-name">
                        {currentModel?.name ?? "Choose model"}
                      </span>
                      <span className="rook-model-chevron" aria-hidden="true">
                        ⌄
                      </span>
                    </button>

                    <dialog
                      ref={modelDialogRef}
                      className="anime-modal rook-model-dialog"
                      aria-labelledby={modelTitleId}
                      aria-describedby="rook-model-desc"
                      onClose={closeModelPicker}
                      onPointerDown={(event) => {
                        outsidePressRef.current = isPointerOutsideDialog(event);
                      }}
                      onPointerUp={(event) => {
                        if (
                          outsidePressRef.current &&
                          isPointerOutsideDialog(event)
                        ) {
                          closeModelPicker();
                        }
                        outsidePressRef.current = false;
                      }}
                    >
                      <div className="anime-modal-frame rook-catalog-frame">
                        <svg
                          className="anime-modal-reticles"
                          viewBox="0 0 600 400"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                        >
                          <path d="M2 18V2H18" />
                          <path d="M582 2H598V18" />
                          <path d="M2 382V398H18" />
                          <path d="M582 398H598V382" />
                        </svg>
                        <header className="anime-modal-head">
                          <div className="anime-modal-head-left">
                            <span
                              className="anime-modal-beacon"
                              aria-hidden="true"
                            />
                            <span className="anime-modal-code">
                              SYS-RK // MODEL MANAGER
                            </span>
                            <h2 id={modelTitleId} className="anime-modal-title">
                              Select Model
                            </h2>
                            <p id="rook-model-desc" className="visually-hidden">
                              Select an AI neural routing model for active Rook
                              session.
                            </p>
                          </div>
                          <div className="anime-modal-head-right">
                            <span className="anime-modal-count">
                              {catalogView.readyModelsCount}/
                              {catalogView.totalModelsCount} READY ·{" "}
                              {catalogView.configuredProvidersCount}/
                              {catalogView.totalProvidersCount} ONLINE
                            </span>
                            <button
                              className="anime-modal-close"
                              type="button"
                              aria-label="Close model catalog"
                              onClick={closeModelPicker}
                            >
                              ×
                            </button>
                          </div>
                        </header>

                        <div className="security-remediate-body">
                          <p className="rook-catalog-copy">
                            {currentModel
                              ? `Active model: ${currentModel.name} (${currentModel.provider}:${currentModel.id}). `
                              : "No active model selected. "}
                            Select a ready model to switch immediately, or
                            configure provider credentials for offline models.
                          </p>

                          <div className="rook-catalog-bar">
                            <div
                              className="rook-catalog-tabs"
                              role="tablist"
                              aria-label="Filter models by readiness"
                            >
                              <button
                                type="button"
                                role="tab"
                                aria-selected={availabilityFilter === "all"}
                                className={`rook-catalog-tab${
                                  availabilityFilter === "all"
                                    ? " is-active"
                                    : ""
                                }`}
                                onClick={() => setAvailabilityFilter("all")}
                              >
                                All ({catalogView.totalModelsCount})
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={availabilityFilter === "ready"}
                                className={`rook-catalog-tab${
                                  availabilityFilter === "ready"
                                    ? " is-active"
                                    : ""
                                }`}
                                onClick={() => setAvailabilityFilter("ready")}
                              >
                                Ready ({catalogView.readyModelsCount})
                              </button>
                              {catalogView.localModelsCount > 0 && (
                                <button
                                  type="button"
                                  role="tab"
                                  aria-selected={availabilityFilter === "local"}
                                  className={`rook-catalog-tab${
                                    availabilityFilter === "local"
                                      ? " is-active"
                                      : ""
                                  }`}
                                  onClick={() => setAvailabilityFilter("local")}
                                >
                                  Local ({catalogView.localModelsCount})
                                </button>
                              )}
                            </div>

                            <div className="rook-catalog-controls">
                              <button
                                type="button"
                                className="rook-catalog-mini-btn rook-custom-provider-trigger"
                                disabled={pending}
                                onClick={() => setCustomProvidersOpen(true)}
                              >
                                Custom Providers
                              </button>
                              {catalogView.divisions.length > 1 && (
                                <select
                                  className="rook-catalog-provider-select"
                                  aria-label="Filter by provider"
                                  value={providerFilter}
                                  onChange={(event) =>
                                    setProviderFilter(event.currentTarget.value)
                                  }
                                >
                                  <option value="all">
                                    All providers (
                                    {catalogView.divisions.length})
                                  </option>
                                  {catalogView.divisions.map((division) => (
                                    <option
                                      key={division.id}
                                      value={division.id}
                                    >
                                      {division.name} ({division.totalCount})
                                    </option>
                                  ))}
                                </select>
                              )}

                              <label className="rook-catalog-search">
                                <input
                                  ref={searchInput}
                                  aria-label="Filter neural models"
                                  placeholder="Filter models…"
                                  value={search}
                                  onChange={(event) =>
                                    setSearch(event.currentTarget.value)
                                  }
                                  onKeyDown={(event) => {
                                    if (event.key === "ArrowDown") {
                                      const firstRow =
                                        deckRef.current?.querySelector<HTMLButtonElement>(
                                          ".rook-catalog-row:not(:disabled)",
                                        );
                                      if (firstRow) {
                                        event.preventDefault();
                                        firstRow.focus();
                                      }
                                    } else if (event.key === "Enter") {
                                      const flatModels =
                                        catalogView.groups.flatMap(
                                          (g) => g.models,
                                        );
                                      if (flatModels.length === 1) {
                                        event.preventDefault();
                                        const onlyModel = flatModels[0]!;
                                        const provider = providers.find(
                                          (p) => p.id === onlyModel.provider,
                                        );
                                        activateModelOption(
                                          onlyModel,
                                          isModelReady(onlyModel, provider),
                                        );
                                      }
                                    }
                                  }}
                                />
                                {search && (
                                  <button
                                    type="button"
                                    className="rook-model-search-clear"
                                    onClick={() => setSearch("")}
                                    title="Clear filter"
                                    aria-label="Clear filter"
                                  >
                                    ×
                                  </button>
                                )}
                                <kbd className="rook-model-search-kbd">⌘K</kbd>
                              </label>
                            </div>
                          </div>

                          <div
                            ref={deckRef}
                            className="rook-catalog-list"
                            onKeyDown={handleDeckKeyDown}
                          >
                            {!models.length ? (
                              <p className="security-remediate-notice">
                                No models available. Configure a provider
                                credential to initialize catalog.
                              </p>
                            ) : !catalogView.filteredModelsCount ? (
                              <div className="security-remediate-notice rook-catalog-empty">
                                <span>
                                  No models matched the current filter.
                                </span>
                                <button
                                  type="button"
                                  className="rook-catalog-mini-btn"
                                  onClick={() => {
                                    setSearch("");
                                    setProviderFilter("all");
                                    setAvailabilityFilter("all");
                                    searchInput.current?.focus();
                                  }}
                                >
                                  Reset filters
                                </button>
                              </div>
                            ) : (
                              catalogView.groups.flatMap((group) => {
                                const provider = providers.find(
                                  (item) => item.id === group.provider,
                                );
                                return group.models.map((model) => {
                                  const ready = isModelReady(model, provider);
                                  const selected =
                                    currentModel?.provider === model.provider &&
                                    currentModel.id === model.id;
                                  const ledClass = selected
                                    ? "is-selected"
                                    : ready
                                      ? "is-ready"
                                      : "is-warn";
                                  return (
                                    <button
                                      key={`${model.provider}/${model.id}`}
                                      type="button"
                                      disabled={pending}
                                      className={`rook-catalog-row${
                                        selected
                                          ? " is-selected"
                                          : ready
                                            ? " is-ready"
                                            : " is-untested"
                                      }`}
                                      onClick={() =>
                                        activateModelOption(model, ready)
                                      }
                                    >
                                      <div className="rook-catalog-row-top">
                                        <span className="rook-catalog-title">
                                          <span
                                            className={`rook-catalog-led ${ledClass}`}
                                            aria-hidden="true"
                                          />
                                          <span>{model.name}</span>
                                          <span className="rook-catalog-role-tag">
                                            {group.name}
                                          </span>
                                        </span>

                                        <span className="rook-catalog-meta">
                                          {model.source === "workspace" && (
                                            <span className="rook-catalog-tag is-new">
                                              LOCAL
                                            </span>
                                          )}
                                          <span
                                            className={`rook-catalog-status-pill ${ledClass}`}
                                          >
                                            {selected
                                              ? "ACTIVE"
                                              : ready
                                                ? "READY"
                                                : "AUTH REQUIRED"}
                                          </span>
                                          <span
                                            className={`rook-catalog-mini-btn${
                                              selected
                                                ? " is-active"
                                                : !ready
                                                  ? " is-amber"
                                                  : ""
                                            }`}
                                            aria-hidden="true"
                                          >
                                            {selected
                                              ? "Mounted"
                                              : ready
                                                ? "Select"
                                                : "Configure ↗"}
                                          </span>
                                        </span>
                                      </div>

                                      <div className="rook-catalog-path">
                                        {model.provider}:{model.id}
                                        {group.endpoint
                                          ? ` · ${group.endpoint}`
                                          : ""}
                                      </div>
                                    </button>
                                  );
                                });
                              })
                            )}
                          </div>

                          <p className="rook-catalog-copy">
                            Use ↑↓ to navigate models, Enter to select, ⌘K to
                            jump to search, or Esc to close.
                          </p>
                        </div>

                        <footer className="security-remediate-foot">
                          <button
                            type="button"
                            className="button button-quiet"
                            onClick={closeModelPicker}
                          >
                            Close
                          </button>
                        </footer>
                      </div>
                    </dialog>

                    <CustomProviderDialog
                      service={service}
                      open={customProvidersOpen}
                      runActive={Boolean(runId)}
                      onClose={(changed) => {
                        setCustomProvidersOpen(false);
                        if (changed) {
                          setModelPickerOpen(false);
                          useRookStore.getState().requestRookRestart();
                        }
                      }}
                    />

                    <dialog
                      ref={setupDialogRef}
                      className="anime-modal rook-setup-dialog"
                      aria-labelledby={setupTitleId}
                      aria-describedby="rook-setup-desc"
                      onClose={closeSetupModal}
                    >
                      {setupModel && (
                        <div className="anime-modal-frame is-warning rook-setup-frame">
                          <svg
                            className="anime-modal-reticles"
                            viewBox="0 0 600 400"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                          >
                            <path d="M2 18V2H18" />
                            <path d="M582 2H598V18" />
                            <path d="M2 382V398H18" />
                            <path d="M582 398H598V382" />
                          </svg>
                          <header className="anime-modal-head">
                            <div className="anime-modal-head-left">
                              <span
                                className="anime-modal-beacon is-warning"
                                aria-hidden="true"
                              />
                              <span className="anime-modal-code is-warning">
                                AUTH-GATE //{" "}
                                {providers
                                  .find(
                                    (item) => item.id === setupModel.provider,
                                  )
                                  ?.name.toUpperCase() ??
                                  setupModel.provider.toUpperCase()}
                              </span>
                              <h2
                                id={setupTitleId}
                                className="anime-modal-title"
                              >
                                Set up{" "}
                                {providers.find(
                                  (item) => item.id === setupModel.provider,
                                )?.name ?? setupModel.provider}
                              </h2>
                              <p
                                id="rook-setup-desc"
                                className="visually-hidden"
                              >
                                Configure authentication credentials to enable{" "}
                                {setupModel.name}.
                              </p>
                            </div>
                            <div className="anime-modal-head-right">
                              <span className="anime-modal-count">SEC-01</span>
                              <button
                                className="anime-modal-close"
                                type="button"
                                aria-label="Close setup modal"
                                onClick={closeSetupModal}
                              >
                                ×
                              </button>
                            </div>
                          </header>

                          <div className="rook-setup-body">
                            <div className="rook-setup-target-card">
                              <div className="rook-setup-target-row">
                                <span className="rook-setup-label">
                                  TARGET MODEL:
                                </span>
                                <span className="rook-setup-val">
                                  {setupModel.name}
                                </span>
                              </div>
                              <div className="rook-setup-target-row">
                                <span className="rook-setup-label">
                                  PROVIDER:
                                </span>
                                <span className="rook-setup-val">
                                  {providers.find(
                                    (item) => item.id === setupModel.provider,
                                  )?.name ?? setupModel.provider}
                                </span>
                              </div>
                              <div className="rook-setup-target-row">
                                <span className="rook-setup-label">
                                  LINK STATUS:
                                </span>
                                <span className="rook-setup-status-tag is-offline">
                                  OFFLINE // AUTHENTICATION REQUIRED
                                </span>
                              </div>
                            </div>

                            {providers.find(
                              (item) => item.id === setupModel.provider,
                            )?.missingEnvironmentVariables?.length ? (
                              <div className="rook-setup-env-alert">
                                <div className="rook-setup-env-header">
                                  <span
                                    className="rook-setup-alert-dot"
                                    aria-hidden="true"
                                  />
                                  <span>MISSING ENVIRONMENT VARIABLE(S)</span>
                                </div>
                                <code className="rook-setup-env-code">
                                  {providers
                                    .find(
                                      (item) => item.id === setupModel.provider,
                                    )
                                    ?.missingEnvironmentVariables?.join(", ")}
                                </code>
                                <p className="rook-setup-env-tip">
                                  Export the keys above in your shell
                                  environment, or authenticate via an
                                  interactive method below.
                                </p>
                              </div>
                            ) : null}

                            <div className="rook-setup-methods-deck">
                              <span className="rook-setup-section-label">
                                // AVAILABLE AUTHENTICATION PROTOCOLS
                              </span>
                              {providers.find(
                                (item) => item.id === setupModel.provider,
                              )?.authMethods.length ? (
                                <div className="rook-setup-methods-grid">
                                  {providers
                                    .find(
                                      (item) => item.id === setupModel.provider,
                                    )
                                    ?.authMethods.map((method) => (
                                      <button
                                        key={method.type}
                                        className="rook-setup-method-btn anime-cta-chamfer"
                                        type="button"
                                        disabled={Boolean(activeLogin)}
                                        onClick={() => {
                                          const loginId = crypto
                                            .randomUUID()
                                            .replaceAll("-", "");
                                          setActiveLogin(loginId);
                                          setActiveLoginProvider(
                                            setupModel.provider,
                                          );
                                          setAuthEvent(undefined);
                                          void service
                                            .loginRookProvider(
                                              session!,
                                              loginId,
                                              setupModel.provider,
                                              method.type,
                                            )
                                            .then(async (result) => {
                                              setProviders(result.providers);
                                              setModels(result.models);
                                              setCurrentModel(
                                                result.currentModel,
                                              );
                                              if (
                                                result.providers.find(
                                                  (provider) =>
                                                    provider.id ===
                                                    setupModel.provider,
                                                )?.configured
                                              ) {
                                                const selected =
                                                  await service.selectRookModel(
                                                    session!,
                                                    setupModel,
                                                  );
                                                setCurrentModel(selected);
                                                setSetupModel(undefined);
                                                setModelPickerOpen(false);
                                                void service
                                                  .setRookThinkingLevel?.(
                                                    session!,
                                                  )
                                                  .then((info) => {
                                                    if (info?.current) {
                                                      setThinkingLevel(
                                                        info.current,
                                                      );
                                                    }
                                                    if (
                                                      Array.isArray(
                                                        info?.available,
                                                      )
                                                    ) {
                                                      setAvailableThinkingLevels(
                                                        info.available,
                                                      );
                                                    }
                                                  })
                                                  .catch(() => undefined);
                                              }
                                            })
                                            .catch((failure) =>
                                              setError(
                                                errorMessage(
                                                  failure,
                                                  "Sign-in failed.",
                                                ),
                                              ),
                                            )
                                            .finally(() => {
                                              setActiveLogin(undefined);
                                              setActiveLoginProvider(undefined);
                                              setAuthPrompt(undefined);
                                            });
                                        }}
                                      >
                                        <span
                                          className="rook-setup-method-badge"
                                          aria-hidden="true"
                                        >
                                          [{method.type.toUpperCase()}]
                                        </span>
                                        <span className="rook-setup-method-name">
                                          {method.loginLabel ?? method.name}
                                        </span>
                                      </button>
                                    ))}
                                </div>
                              ) : (
                                <div className="rook-setup-no-auth">
                                  <span className="rook-setup-no-auth-tag">
                                    NO_INTERACTIVE_AUTH
                                  </span>
                                  <p>
                                    This provider does not advertise interactive
                                    sign-in methods. Configure its API
                                    credentials in your environment variables,
                                    then restart Rook.
                                  </p>
                                </div>
                              )}
                            </div>

                            {activeLogin && (
                              <div
                                className="rook-setup-active-login"
                                role="status"
                              >
                                <div className="rook-setup-active-left">
                                  <span
                                    className="rook-setup-spinner"
                                    aria-hidden="true"
                                  />
                                  <span className="rook-setup-login-text">
                                    LINK IN PROGRESS // WAITING FOR PROVIDER
                                    RESPONSE…
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  className="button anime-btn-danger anime-cta-chamfer rook-setup-cancel-btn"
                                  onClick={() =>
                                    void service
                                      .cancelRookLogin(session!, activeLogin)
                                      .catch((failure) =>
                                        setError(
                                          errorMessage(
                                            failure,
                                            "Sign-in cancellation failed.",
                                          ),
                                        ),
                                      )
                                      .finally(() => {
                                        setActiveLogin(undefined);
                                        setActiveLoginProvider(undefined);
                                        setAuthPrompt(undefined);
                                        setAuthValue("");
                                      })
                                  }
                                >
                                  ABORT LINK
                                </button>
                              </div>
                            )}

                            {authEvent && (
                              <div
                                className="rook-setup-event-card"
                                aria-live="polite"
                              >
                                {authEvent.type === "device_code" ? (
                                  <div className="rook-setup-device-code-deck">
                                    <div className="rook-setup-deck-head">
                                      <span className="rook-setup-deck-badge">
                                        DEVICE_CODE_EXCHANGE
                                      </span>
                                      <span>FOLLOW INSTRUCTIONS BELOW</span>
                                    </div>
                                    <p className="rook-setup-deck-instructions">
                                      Navigate to the verification URL and input
                                      code:
                                    </p>
                                    <div className="rook-setup-code-frame">
                                      <span className="rook-setup-code-label">
                                        USER CODE:
                                      </span>
                                      <span className="rook-setup-code-display">
                                        {authEvent.userCode}
                                      </span>
                                      <button
                                        type="button"
                                        className="rook-setup-code-copy anime-cta-chamfer"
                                        onClick={() => {
                                          if (authEvent.userCode) {
                                            void navigator.clipboard.writeText(
                                              authEvent.userCode,
                                            );
                                            setCodeCopied(true);
                                            setTimeout(
                                              () => setCodeCopied(false),
                                              2000,
                                            );
                                          }
                                        }}
                                        title="Copy verification code"
                                      >
                                        {codeCopied ? "COPIED ✓" : "COPY CODE"}
                                      </button>
                                    </div>
                                    {authEvent.verificationUri && (
                                      <div className="rook-setup-url-actions">
                                        <button
                                          type="button"
                                          className="button button-primary anime-cta-chamfer rook-setup-url-btn"
                                          onClick={() => {
                                            void service.openRookAuthUrl(
                                              authEvent.verificationUri!,
                                            );
                                          }}
                                        >
                                          OPEN BROWSER TO VERIFY (
                                          {authEvent.verificationUri}) ↗
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="rook-setup-event-msg">
                                    <span className="rook-setup-msg-icon">
                                      ℹ
                                    </span>
                                    <span>
                                      {authEvent.message ??
                                        authEvent.instructions ??
                                        authEvent.url}
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}

                            {authPrompt && (
                              <form
                                className="rook-setup-prompt-form"
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  void service
                                    .respondRookAuthPrompt(
                                      session!,
                                      authPrompt.id,
                                      authValue,
                                    )
                                    .then(() => {
                                      setAuthPrompt(undefined);
                                      setAuthValue("");
                                    })
                                    .catch((failure) =>
                                      setError(
                                        errorMessage(
                                          failure,
                                          "Sign-in response failed.",
                                        ),
                                      ),
                                    );
                                }}
                              >
                                <label
                                  className="rook-setup-prompt-label"
                                  htmlFor="rook-auth-input"
                                >
                                  // CHALLENGE: {authPrompt.prompt.message}
                                </label>
                                <div className="rook-setup-prompt-controls">
                                  {authPrompt.prompt.type === "select" ? (
                                    <select
                                      id="rook-auth-input"
                                      className="rook-setup-select"
                                      value={authValue}
                                      onChange={(event) =>
                                        setAuthValue(event.currentTarget.value)
                                      }
                                    >
                                      <option value="">CHOOSE OPTION…</option>
                                      {authPrompt.prompt.options?.map(
                                        (option) => (
                                          <option
                                            key={option.id}
                                            value={option.id}
                                          >
                                            {option.label}
                                            {option.description
                                              ? ` — ${option.description}`
                                              : ""}
                                          </option>
                                        ),
                                      )}
                                    </select>
                                  ) : (
                                    <input
                                      id="rook-auth-input"
                                      className="rook-setup-input"
                                      placeholder={
                                        authPrompt.prompt.placeholder ??
                                        "ENTER CREDENTIAL SECRET…"
                                      }
                                      type={
                                        authPrompt.prompt.type === "secret"
                                          ? "password"
                                          : "text"
                                      }
                                      autoComplete="off"
                                      value={authValue}
                                      onChange={(event) =>
                                        setAuthValue(event.currentTarget.value)
                                      }
                                    />
                                  )}
                                  <button
                                    type="submit"
                                    className="button button-primary anime-cta-chamfer rook-setup-submit-btn"
                                    disabled={!authValue}
                                  >
                                    CONFIRM
                                  </button>
                                </div>
                              </form>
                            )}
                          </div>

                          <footer className="security-remediate-foot">
                            <button
                              className="button button-quiet"
                              type="button"
                              disabled={Boolean(activeLogin)}
                              onClick={closeSetupModal}
                            >
                              ← Return to catalog
                            </button>
                          </footer>
                        </div>
                      )}
                    </dialog>
                  </>
                )}
              </div>

              <div className="rook-composer-actions">
                {displaySession && displayRunId ? (
                  <div className="rook-composer-run-actions">
                    {displayPrompt.trim() && (
                      <>
                        {!activeWorker && (
                          <button
                            type="button"
                            className="button button-quiet"
                            title="Send after the current run settles (Enter)"
                            onClick={() => submitPrompt()}
                          >
                            Queue
                          </button>
                        )}
                        <button
                          type="button"
                          className="button button-primary"
                          title="Apply a steering note during the current run"
                          onClick={() => submitPrompt(true)}
                        >
                          Steer
                        </button>
                      </>
                    )}
                    <button
                      className="rook-send-button rook-stop-button"
                      type="button"
                      aria-label="Stop Rook"
                      title={rookCancelling ? "Cancelling…" : "Stop"}
                      disabled={!activeWorker && rookCancelling}
                      onClick={() => {
                        if (!activeWorker) setCancelling(true);
                        void service
                          .cancelRookAsk(displaySession, displayRunId)
                          .catch(() => {
                            if (!activeWorker) setCancelling(false);
                          });
                      }}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 16 16"
                        fill="currentColor"
                        aria-hidden="true"
                      >
                        <rect x="3" y="3" width="10" height="10" rx="2" />
                      </svg>
                    </button>
                  </div>
                ) : (
                  <button
                    className="rook-send-button"
                    type="submit"
                    aria-label={
                      activeWorker
                        ? `Send to Worker ${activeWorker.label}`
                        : rookMode === "build"
                          ? "Send to Rook Build"
                          : "Send to Rook Ask"
                    }
                    title={displayBusy ? "Queue (Enter)" : "Send (Enter)"}
                    disabled={
                      (!activeWorker &&
                        (!session ||
                          (!currentModel && providerControlsAvailable) ||
                          !selectedModelAvailable)) ||
                      !displayPrompt.trim()
                    }
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M8 13V3" />
                      <path d="M3.75 7.25 8 3l4.25 4.25" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          </form>

          <div className="rook-composer-footer">
            <div className="rook-footer-left">
              <span
                className="rook-sandbox-meta"
                title={
                  activeWorker
                    ? `Isolated Git worktree (${activeWorker.worktreePath})`
                    : rookMode === "build"
                      ? sandboxSummary(rookSandbox)
                      : "Read-only Ask mode"
                }
              >
                {activeWorker
                  ? "Isolated worktree · applies cleanly to main"
                  : rookMode === "build"
                    ? sandboxSummary(rookSandbox)
                    : "Read-only · cites workspace"}
              </span>

              {!activeWorker &&
                typeof contextUsage?.percent === "number" &&
                Number.isFinite(contextUsage.percent) && (
                  <span
                    className="rook-context-gauge"
                    title={`Context memory: ${(contextUsage.tokens ?? 0).toLocaleString()} / ${(contextUsage.contextWindow ?? 0).toLocaleString()} tokens (${contextUsage.percent.toFixed(1)}%)`}
                  >
                    <span className="rook-context-gauge-label">CTX</span>
                    <span
                      className="rook-context-gauge-track"
                      aria-hidden="true"
                    >
                      <span
                        className={`rook-context-gauge-fill${contextUsage.percent >= 85 ? " is-critical" : contextUsage.percent >= 70 ? " is-warn" : ""}`}
                        style={{
                          width: `${Math.min(100, Math.max(3, contextUsage.percent))}%`,
                        }}
                      />
                    </span>
                    <span className="rook-context-gauge-val">
                      {Math.round(contextUsage.percent)}%
                    </span>
                  </span>
                )}
            </div>
            <div className="rook-footer-right">
              <span className="rook-shortcut-hint">↵ send · ⇧↵ newline</span>
            </div>
          </div>
        </div>
      </div>

      {displayWorktree && (
        <Dialog.Root
          open={worktreeCompareOpen}
          onOpenChange={(open) => {
            setWorktreeCompareOpen(open);
            if (!open) {
              setDiscardWorktreeConfirm(false);
              setWorktreeCompareError(undefined);
            }
          }}
        >
          <Dialog.Portal
            container={document.querySelector(".app-shell") ?? undefined}
          >
            <Dialog.Overlay className="palette-overlay rook-worktree-compare-overlay" />
            <Dialog.Content className="rook-worktree-compare-dialog">
              <svg
                className="anime-modal-reticles"
                viewBox="0 0 1120 780"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d="M2 18V2H18" />
                <path d="M1102 2H1118V18" />
                <path d="M2 762V778H18" />
                <path d="M1102 778H1118V762" />
              </svg>
              <header className="rook-worktree-compare-header">
                <div className="rook-worktree-compare-heading">
                  <span className="rook-worktree-compare-kicker">
                    ROOK // CANDIDATE REVIEW
                  </span>
                  <Dialog.Title>Review worktree changes</Dialog.Title>
                  <Dialog.Description>
                    Uncommitted candidate changes · {displayWorktree.branch}
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    className="rook-worktree-compare-close"
                    aria-label="Close review"
                  >
                    ×
                  </button>
                </Dialog.Close>
              </header>

              <div className="rook-worktree-compare-summary" aria-live="polite">
                <span>
                  <strong>{displayWorktree.snapshot?.files.length ?? 0}</strong>{" "}
                  files changed
                </span>
                <span className="is-added">
                  +
                  {displayWorktree.snapshot?.files.reduce(
                    (total, file) =>
                      total + (file.diff.match(/^\+(?!\+\+)/gm)?.length ?? 0),
                    0,
                  ) ?? 0}
                </span>
                <span className="is-removed">
                  −
                  {displayWorktree.snapshot?.files.reduce(
                    (total, file) =>
                      total + (file.diff.match(/^-(?!--)/gm)?.length ?? 0),
                    0,
                  ) ?? 0}
                </span>
                {displayWorktree.snapshot &&
                  displayWorktree.snapshot.conflictCount > 0 && (
                    <span
                      className="rook-worktree-overlap-warning"
                      role="status"
                    >
                      {displayWorktree.snapshot.conflictCount} overlapping
                      workspace{" "}
                      {displayWorktree.snapshot.conflictCount === 1
                        ? "file"
                        : "files"}{" "}
                      · cannot apply
                    </span>
                  )}
              </div>

              <div className="rook-worktree-compare-body">
                <div
                  className="rook-worktree-compare-files"
                  role="listbox"
                  aria-label="Worktree changed files"
                >
                  {!displayWorktree.snapshot ||
                  displayWorktree.snapshot.files.length === 0 ? (
                    <div className="rook-worktree-empty">
                      <span aria-hidden="true">⌖</span>
                      <strong>No uncommitted changes</strong>
                      <small>Candidate worktree is clean.</small>
                    </div>
                  ) : (
                    displayWorktree.snapshot.files.map((file) => {
                      const active =
                        (selectedComparePath ??
                          displayWorktree.snapshot?.files[0]?.path) ===
                        file.path;
                      return (
                        <button
                          key={file.path}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`rook-worktree-file-row${active ? " is-active" : ""}`}
                          onClick={() => setSelectedComparePath(file.path)}
                        >
                          <span className="rook-worktree-file-path">
                            {file.path.split("/").at(-1)}
                          </span>
                          <span className="rook-worktree-file-meta">
                            <span className="rook-worktree-file-directory">
                              {file.path.includes("/")
                                ? file.path.slice(0, file.path.lastIndexOf("/"))
                                : "root"}
                            </span>
                            <span className="rook-worktree-file-status">
                              {file.status}
                            </span>
                            {file.conflictsWithMain && (
                              <span className="rook-worktree-file-overlap">
                                overlap
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="rook-worktree-compare-diff">
                  {(() => {
                    const activeFile = displayWorktree.snapshot?.files.find(
                      (item) =>
                        item.path ===
                        (selectedComparePath ??
                          displayWorktree.snapshot?.files[0]?.path),
                    );
                    if (!activeFile) {
                      return (
                        <p className="palette-empty">
                          Select a changed file to inspect its unified diff.
                        </p>
                      );
                    }
                    const diffLines = activeFile.diff
                      .split("\n")
                      .filter(
                        (line) =>
                          !line.startsWith("diff --git ") &&
                          !line.startsWith("index ") &&
                          !/^--- [ab]\//.test(line) &&
                          !/^\+\+\+ [ab]\//.test(line),
                      );
                    if (!diffLines.some((line) => line.startsWith("@@"))) {
                      return (
                        <div className="rook-worktree-empty">
                          <strong>No text diff available</strong>
                          <small>This file may be binary or unchanged.</small>
                        </div>
                      );
                    }
                    return (
                      <pre className="rook-worktree-diff-pre">
                        {diffLines.map((line, i) => {
                          const cls =
                            line.startsWith("+") && !line.startsWith("+++")
                              ? "diff-line-add"
                              : line.startsWith("-") && !line.startsWith("---")
                                ? "diff-line-del"
                                : line.startsWith("@@")
                                  ? "diff-line-hunk"
                                  : "diff-line-ctx";
                          return (
                            <span key={i} className={`rook-diff-line ${cls}`}>
                              <span
                                className="rook-diff-line-number"
                                aria-hidden="true"
                              >
                                {line.startsWith("@@") ? "·" : ""}
                              </span>
                              <span className="rook-diff-line-content">
                                {line || " "}
                              </span>
                            </span>
                          );
                        })}
                      </pre>
                    );
                  })()}
                </div>
              </div>
              {worktreeCompareError && (
                <p className="rook-worktree-compare-error" role="alert">
                  {worktreeCompareError}
                </p>
              )}
              {discardWorktreeConfirm ? (
                <footer className="rook-worktree-compare-footer is-confirming">
                  <span>
                    Discard candidate and delete its worktree? This cannot be
                    undone.
                  </span>
                  <button
                    type="button"
                    className="button button-quiet"
                    disabled={worktreeBusy}
                    onClick={() => setDiscardWorktreeConfirm(false)}
                  >
                    Keep worktree
                  </button>
                  <button
                    type="button"
                    className="button anime-btn-danger anime-cta-chamfer"
                    disabled={worktreeBusy}
                    onClick={async () => {
                      if (!activeWorker && !onDiscardWorktree) return;
                      setWorktreeBusy(true);
                      setWorktreeCompareError(undefined);
                      try {
                        if (activeWorker) {
                          await discardWorkerSlot(activeWorker);
                        } else if (onDiscardWorktree) {
                          await onDiscardWorktree();
                        }
                        setWorktreeCompareOpen(false);
                      } catch (failure) {
                        setWorktreeCompareError(
                          errorMessage(
                            failure,
                            "Candidate worktree could not be discarded.",
                          ),
                        );
                      } finally {
                        setWorktreeBusy(false);
                      }
                    }}
                  >
                    {worktreeBusy ? "Discarding…" : "Discard candidate"}
                  </button>
                </footer>
              ) : (
                <footer className="rook-worktree-compare-footer">
                  <button
                    type="button"
                    className="button button-quiet"
                    disabled={
                      worktreeBusy || (!activeWorker && !onDiscardWorktree)
                    }
                    onClick={() => setDiscardWorktreeConfirm(true)}
                  >
                    Discard candidate
                  </button>
                  <div className="rook-worktree-compare-footer-actions">
                    {projectRecipes[0] && (
                      <button
                        type="button"
                        className="button button-quiet"
                        disabled={worktreeBusy || Boolean(displayRunId)}
                        onClick={() =>
                          void runTurnVerifyCheck(displayMessages.length)
                        }
                      >
                        Verify
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-primary anime-cta-chamfer"
                      disabled={
                        worktreeBusy ||
                        Boolean(displayRunId) ||
                        !displayWorktree.snapshot?.files.length ||
                        displayWorktree.snapshot.conflictCount > 0 ||
                        (!activeWorker && !onApplyWorktree)
                      }
                      onClick={async () => {
                        if (!activeWorker && !onApplyWorktree) return;
                        setWorktreeBusy(true);
                        setWorktreeCompareError(undefined);
                        try {
                          if (activeWorker) {
                            await applyWorkerSlot(activeWorker);
                          } else if (onApplyWorktree) {
                            await onApplyWorktree();
                          }
                          setWorktreeCompareOpen(false);
                        } catch (failure) {
                          setWorktreeCompareError(
                            errorMessage(
                              failure,
                              "Candidate worktree edits could not be applied.",
                            ),
                          );
                        } finally {
                          setWorktreeBusy(false);
                        }
                      }}
                    >
                      {worktreeBusy ? "Applying…" : "Apply to workspace"}
                    </button>
                  </div>
                </footer>
              )}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}

      <Dialog.Root
        open={autoApproveConfirmOpen}
        onOpenChange={setAutoApproveConfirmOpen}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="palette-overlay" />
          <Dialog.Content className="anime-modal rook-auto-approve-modal">
            <div className="anime-modal-frame">
              <header className="anime-modal-header">
                <span className="eyebrow">ROOK BUILD // SAFETY PROTOCOL</span>
                <Dialog.Title className="anime-modal-title">
                  Enable Auto-Approve Mode?
                </Dialog.Title>
              </header>
              <div className="anime-modal-body">
                <p>
                  Auto-approve allows Rook Build to execute safe read-only
                  operations, package builds, typechecks, tests, and workspace
                  file modifications without prompting for individual
                  permissions.
                </p>
                <div
                  className="anime-modal-callout alert-warning"
                  style={{
                    marginTop: "12px",
                    border: "1px solid var(--border)",
                    padding: "10px",
                    background: "var(--surface-hover)",
                  }}
                >
                  <strong style={{ display: "block", marginBottom: "6px" }}>
                    NON-BYPASSABLE SAFETY FLOOR ACTIVE:
                  </strong>
                  <ul
                    style={{
                      margin: "0",
                      paddingLeft: "18px",
                      fontSize: "12px",
                      lineHeight: "1.5",
                    }}
                  >
                    <li>
                      Destructive commands (<code>git reset --hard</code>,{" "}
                      <code>git restore</code>, <code>rm -rf</code>,{" "}
                      <code>git push -f</code>) always require explicit
                      approval.
                    </li>
                    <li>
                      Sensitive credentials (<code>.env</code>, keys, SSH
                      credentials) cannot be auto-approved.
                    </li>
                    <li>
                      External writes outside the project root always prompt.
                    </li>
                  </ul>
                </div>
              </div>
              <footer
                className="anime-modal-footer"
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "8px",
                  marginTop: "16px",
                }}
              >
                <button
                  type="button"
                  className="button button-quiet"
                  onClick={() => setAutoApproveConfirmOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => void confirmEnableAutoApprove()}
                >
                  Enable Auto-Approve
                </button>
              </footer>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}

export { formatFailureContextExcerpt };
