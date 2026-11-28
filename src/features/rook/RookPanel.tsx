import { useEffect, useRef, useState } from "react";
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
import { useRookStore } from "../../state/rook-store";
import { useWorkspaceStore } from "../../state/workspace-store";
import {
  formatFailureContextExcerpt,
  serializeRookContextChips,
} from "../runs/stack-trace";
import { hasPendingTouchedDiff, segmentsForMessage } from "./rook-markdown";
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

export function RookPanel({
  service,
  variant,
  browserPreview,
  focusNonce = 0,
  onRookModeChange,
  onRookTrustBuild,
  onRookDismissTrustPrompt,
  onRookNewSession,
  onRookOpenSession,
  onRookStart,
  onRookDraftSave,
  onPreviewRookPatch,
  onJumpToLocation,
  onOpenReview,
  onOpenVerify: _onOpenVerify,
  onToggleExpand,
  onRookBuildTargetChange,
  onApplyWorktree,
  onDiscardWorktree,
}: {
  service: AppService;
  variant: "docked" | "expanded";
  browserPreview: boolean;
  focusNonce?: number;
  onRookModeChange: (mode: RookMode) => void;
  onRookTrustBuild: () => void;
  onRookDismissTrustPrompt: () => void;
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
}) {
  const activeProject = useWorkspaceStore((s) => s.activeProject);
  const documents = useWorkspaceStore((s) => s.documents);
  const workspaceTrusted = useWorkspaceStore((s) => s.workspaceTrusted);
  const editorGitStatus = useWorkspaceStore((s) => s.editorGitStatus);
  const projectRecipes = useWorkspaceStore((s) => s.projectRecipes);
  const setExecutions = useWorkspaceStore((s) => s.setExecutions);

  const session = useRookStore((s) => s.session);
  const rookMode = useRookStore((s) => s.mode);
  const rookSandbox = useRookStore((s) => s.sandbox);
  const rookTrustPromptPending = useRookStore((s) => s.trustPromptPending);
  const planFirst = useRookStore((s) => s.planFirst);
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
  const sessions = useRookStore((s) => s.sessions);
  const activeSessionId = useRookStore((s) => s.activeSessionId);
  const sessionStorage = useRookStore((s) => s.sessionStorage);
  const runId = useRookStore((s) => s.runId);
  const rookCancelling = useRookStore((s) => s.cancelling);
  const rookQueuedSteering = useRookStore((s) => s.queuedSteering);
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
  const setQueuedSteering = useRookStore((s) => s.setQueuedSteering);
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
  const taskReceipt = useRookStore((s) => s.taskReceipt);
  const setTaskReceipt = useRookStore((s) => s.setTaskReceipt);

  const [autoApproveConfirmOpen, setAutoApproveConfirmOpen] = useState(false);
  const [worktreeCompareOpen, setWorktreeCompareOpen] = useState(false);
  const [worktreeBusy, setWorktreeBusy] = useState(false);
  const [selectedComparePath, setSelectedComparePath] = useState<string>();

  const [search, setSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [availabilityFilter, setAvailabilityFilter] =
    useState<ModelAvailabilityFilter>("all");
  const [sessionSearch, setSessionSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const deckRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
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

  const catalogView = buildModelCatalogView(providers, models, {
    search,
    providerFilter,
    availabilityFilter,
  });
  const selectedModelAvailable = Boolean(currentModel);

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
        ".rook-core-card:not(:disabled)",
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
      setModelPickerOpen(true);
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
    const element = conversationRef.current;
    if (element) element.scrollTop = element.scrollHeight;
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
    options?: { isPlanOnly?: boolean; restoreDraftOnFail?: boolean },
  ) {
    if (!session) return;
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
        await service
          .saveWorkspaceCheckpoint(activeProject.id, "Before Rook Build")
          .catch(() => undefined);
      }
      await service.promptRookAsk(
        session,
        payloadText,
        serializedContext || undefined,
      );
    };
    void send().catch((failure) => {
      setPendingPlanTurn(null);
      setMessages((items) =>
        items.at(-1)?.role === "user" ? items.slice(0, -1) : items,
      );
      if (options?.restoreDraftOnFail) {
        setPrompt(userDisplayText);
      }
      setError(errorMessage(failure, "Your message could not be sent."));
    });
  }

  function submitPrompt(steeringMode?: "steer" | "queue") {
    const text = prompt.trim();
    if (!text) return;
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
    if (runId && steeringMode) {
      if (session) {
        setPrompt("");
        clearContextChips();
        setError(undefined);
        void service
          .promptRookAsk(
            session,
            text,
            serializedContext,
            steeringMode === "steer" ? "steer" : "follow_up",
          )
          .catch((failure) => {
            setError(
              errorMessage(failure, "Could not send steering instruction."),
            );
          });
        return;
      }
    }
    setPrompt("");
    clearContextChips();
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
    dispatchRookPrompt(text, payloadText, serializedContext, {
      isPlanOnly,
      restoreDraftOnFail: true,
    });
  }

  async function runTurnVerifyCheck(_turnIndex: number) {
    if (!activeProject || !workspaceTrusted) return;
    const recipe = projectRecipes[0];
    setError(undefined);
    try {
      const execution = recipe
        ? await service.runProjectRecipe(
            activeProject.id,
            recipe.name,
            activeWorktree?.changeId,
            activeWorktree?.path,
          )
        : await service.runCheck(activeProject.id, "pnpm", ["test"]);
      setExecutions((items) => [execution, ...items]);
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
            {variant === "docked" && rookMode === "build" && (
              <span
                className="rook-build-badge"
                title={sandboxSummary(rookSandbox)}
              >
                <span className="rook-build-badge-dot" aria-hidden="true" />
                Build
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

        {rookPending && !session && (
          <p className="rook-status-note" role="status">
            Connecting to Rook… your draft is safe here.
          </p>
        )}
        {rookStartupError && !session && (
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
        {rookTrustPromptPending && (
          <div
            className="rook-trust-banner"
            role="region"
            aria-label="Trust project for Build"
          >
            <p>
              <strong>Trust {activeProject.name} to enable Build?</strong> Rook
              Build edits files and runs sandboxed commands directly in this
              repository.
            </p>
            <div className="rook-trust-banner-actions">
              <button
                className="button button-primary"
                type="button"
                disabled={rookPending}
                onClick={onRookTrustBuild}
              >
                Trust &amp; switch to Build
              </button>
              <button
                className="button button-quiet"
                type="button"
                onClick={onRookDismissTrustPrompt}
              >
                Stay in Ask
              </button>
            </div>
          </div>
        )}

        {activeWorktree && (
          <div
            className="rook-worktree-banner"
            role="region"
            aria-label="Isolated candidate worktree"
          >
            <div className="rook-worktree-banner-info">
              <span className="status-pill">
                Worktree · {activeWorktree.branch}
              </span>
              <span className="rook-worktree-count">
                {worktreeSnapshot
                  ? `${worktreeSnapshot.files.length} changed`
                  : "Isolated sandbox"}
              </span>
              {worktreeSnapshot && worktreeSnapshot.conflictCount > 0 && (
                <span className="verify-status-pill verify-status-failed">
                  {worktreeSnapshot.conflictCount} conflict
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
                      activeWorktree.path,
                    );
                    setWorktreeSnapshot(snap);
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
                Compare
              </button>
              {projectRecipes[0] && (
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={worktreeBusy || Boolean(runId)}
                  onClick={() => void runTurnVerifyCheck(messages.length)}
                >
                  Verify
                </button>
              )}
              {onApplyWorktree && (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={
                    worktreeBusy ||
                    Boolean(runId) ||
                    (worktreeSnapshot !== null &&
                      worktreeSnapshot.files.length === 0) ||
                    (worktreeSnapshot !== null &&
                      worktreeSnapshot.conflictCount > 0)
                  }
                  onClick={async () => {
                    setWorktreeBusy(true);
                    try {
                      await onApplyWorktree();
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
              {onDiscardWorktree && (
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={worktreeBusy || Boolean(runId)}
                  onClick={async () => {
                    setWorktreeBusy(true);
                    try {
                      await onDiscardWorktree();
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

        <div
          className="rook-conversation"
          aria-live="polite"
          ref={conversationRef}
          onScroll={handleConversationScroll}
        >
          {messages.length === 0 && (
            <div className="rook-welcome">
              {variant === "docked" ? (
                <div className="rook-cli-welcome-head">
                  <span className="rook-cli-welcome-sigil" aria-hidden="true">
                    ◆
                  </span>
                  <span className="rook-cli-welcome-title">
                    ROOK CLI · {rookMode}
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
                    {rookMode === "build"
                      ? "What would you like to build?"
                      : "What would you like to know?"}
                  </h3>
                </>
              )}
              <p>
                {rookMode === "build"
                  ? "Edits files directly with instant pre-turn undo."
                  : "Read-only exploration with cited files and line links."}
              </p>
              <div
                className="rook-welcome-starters"
                aria-label="Suggested prompts"
              >
                {(rookMode === "build"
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
                      setPrompt(starter);
                      onRookDraftSave(starter);
                      promptRef.current?.focus();
                    }}
                  >
                    {starter}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.length > 0 &&
            messages.map((message, index) => {
              if (
                message.role === "assistant" &&
                !message.text &&
                !message.tools?.length &&
                message.runId !== runId
              )
                return null;
              const isSettledAssistant =
                message.role === "assistant" && message.runId !== runId;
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
                                <div
                                  className={`rook-tool-activity rook-tool-${tool.status}`}
                                  key={tool.id}
                                >
                                  <span aria-hidden="true">
                                    {tool.status === "running"
                                      ? "◌"
                                      : tool.status === "ok"
                                        ? "✓"
                                        : variant === "docked"
                                          ? "✗"
                                          : "!"}
                                  </span>
                                  <span>
                                    {variant === "docked"
                                      ? (tool.name ?? "tool")
                                      : (tool.name ?? "tool").replaceAll(
                                          "_",
                                          " ",
                                        )}
                                  </span>
                                  <span>{tool.summary ?? ""}</span>
                                  <span>
                                    {variant === "docked"
                                      ? tool.status === "running"
                                        ? "…"
                                        : tool.status === "ok"
                                          ? "ok"
                                          : "err"
                                      : tool.status === "running"
                                        ? "Checking"
                                        : tool.status === "ok"
                                          ? "Done"
                                          : "Failed"}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <RookMarkdown
                              key={`text-${segIndex}`}
                              text={segment.text}
                              projectPath={activeProject.path}
                              onOpenFileRef={(relPath, line, column) =>
                                onJumpToLocation?.(relPath, line ?? 1, column)
                              }
                              onPreviewPatch={onPreviewRookPatch}
                            />
                          ),
                        )}
                        {message.role === "assistant" &&
                          message.runId === runId &&
                          !trailingIsText && (
                            <p className="rook-thinking">
                              {rookCancelling ? "Stopping…" : "Thinking…"}
                            </p>
                          )}
                      </>
                    );
                  })()}

                  {message.role === "assistant" && message.incomplete && (
                    <p className="rook-incomplete" role="status">
                      {variant === "docked"
                        ? "[!] Rook stopped before providing a final answer."
                        : "Rook stopped before providing a final answer."}
                    </p>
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
                            disabled={!session || Boolean(runId)}
                            onClick={() => {
                              setPlanFirst(false);
                              dispatchRookPrompt(
                                `Approve & Build: ${message.planOriginalPrompt}`,
                                message.planOriginalPrompt!,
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

        {showJumpToLatest && messages.length > 0 && (
          <button
            className="rook-scroll-latest"
            type="button"
            onClick={scrollToLatest}
          >
            ↓ Latest
          </button>
        )}

        {session && permission && (
          <RookPermissionCard
            request={permission.request}
            onRespond={(choice) =>
              void service
                .respondRookPermission(session, permission.permissionId, choice)
                .then(() => setPermission(undefined))
                .catch((failure) => setError(String(failure)))
            }
          />
        )}

        {taskReceipt && (
          <section
            className="permission-card rook-task-receipt-card"
            aria-label="Task Receipt"
          >
            <div className="permission-card-header">
              <strong>[TASK RECEIPT // SUMMARY]</strong>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => setTaskReceipt(null)}
              >
                Dismiss
              </button>
            </div>
            <pre
              className="permission-card-code"
              style={{
                whiteSpace: "pre-wrap",
                maxHeight: "180px",
                overflowY: "auto",
              }}
            >
              {taskReceipt}
            </pre>
          </section>
        )}

        <div className="rook-composer-dock-wrap">
          {!providerControlsAvailable && session && (
            <p className="rook-version-note" role="status">
              This Rook version doesn’t provide a model picker. Ask will use its
              current Rook model.
            </p>
          )}
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          {rookStartupError && session && (
            <p className="inline-error" role="alert">
              {rookStartupError}
            </p>
          )}
          <form
            className="rook-composer"
            onSubmit={(event) => {
              event.preventDefault();
              submitPrompt(runId ? "steer" : undefined);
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

            {(rookCancelling || rookQueuedSteering) && (
              <div className="rook-steering-status" role="status">
                <span>
                  {rookQueuedSteering
                    ? rookQueuedSteering.mode === "steer"
                      ? "Steering received — stopping current run before applying…"
                      : "Follow-up queued — will send when current run settles…"
                    : "Cancelling current run…"}
                </span>
                {rookQueuedSteering && (
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() => setQueuedSteering(null)}
                  >
                    Clear
                  </button>
                )}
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
                  rookMode === "build"
                    ? "Instruct Rook Build for this project"
                    : "Ask about this project"
                }
                value={prompt}
                onChange={(event) => {
                  setPrompt(event.target.value);
                  onRookDraftSave(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    submitPrompt(runId ? "steer" : undefined);
                  }
                }}
                maxLength={64000}
                placeholder={
                  runId
                    ? "Steer or queue next… (Enter)"
                    : rookMode === "build"
                      ? "Describe changes to build… (⌘L)"
                      : "Ask about this codebase… (⌘L)"
                }
              />
            </div>

            {(rookMode === "build" || Boolean(thinkingLevel)) && (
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

                {rookMode === "build" &&
                  activeProject.isGitRepository &&
                  onRookBuildTargetChange && (
                    <div
                      className="rook-target-toggle"
                      role="group"
                      aria-label="Build target"
                    >
                      <button
                        type="button"
                        aria-pressed={buildTarget === "direct"}
                        className={buildTarget === "direct" ? "is-active" : ""}
                        disabled={rookPending || Boolean(runId) || worktreeBusy}
                        title="Edit files directly in main workspace"
                        onClick={() => void onRookBuildTargetChange("direct")}
                      >
                        Direct
                      </button>
                      <button
                        type="button"
                        aria-pressed={buildTarget === "worktree"}
                        className={
                          buildTarget === "worktree" ? "is-active" : ""
                        }
                        disabled={rookPending || Boolean(runId) || worktreeBusy}
                        title="Experiment in an isolated candidate Git worktree"
                        onClick={() => void onRookBuildTargetChange("worktree")}
                      >
                        Worktree
                      </button>
                    </div>
                  )}
              </div>
            )}

            <div className="rook-composer-toolbar">
              <div className="rook-composer-controls">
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

                {providerControlsAvailable && (
                  <Dialog.Root
                    open={modelPickerOpen}
                    onOpenChange={(open) => {
                      if (!open && activeLogin) {
                        void service
                          .cancelRookLogin(session!, activeLogin)
                          .catch((failure) =>
                            setError(
                              errorMessage(
                                failure,
                                "Sign-in cancellation failed.",
                              ),
                            ),
                          );
                        setActiveLogin(undefined);
                        setActiveLoginProvider(undefined);
                        setAuthPrompt(undefined);
                        setAuthValue("");
                      }
                      setModelPickerOpen(open);
                      if (open) {
                        setSearch("");
                        setProviderFilter("all");
                        setAvailabilityFilter("all");
                        setSetupModel(undefined);
                      } else setSetupModel(undefined);
                    }}
                  >
                    <Dialog.Trigger asChild>
                      <button
                        className="rook-model-trigger"
                        type="button"
                        disabled={!session}
                        title={currentModel?.name ?? "Choose a model"}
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
                    </Dialog.Trigger>
                    <Dialog.Portal>
                      <Dialog.Overlay className="palette-overlay rook-modal-overlay" />
                      <Dialog.Content
                        className="rook-model-dialog"
                        aria-describedby="rook-model-desc"
                      >
                        <span
                          className="rook-mecha-corner is-tl"
                          aria-hidden="true"
                        />
                        <span
                          className="rook-mecha-corner is-tr"
                          aria-hidden="true"
                        />
                        <span
                          className="rook-mecha-corner is-bl"
                          aria-hidden="true"
                        />
                        <span
                          className="rook-mecha-corner is-br"
                          aria-hidden="true"
                        />
                        <header className="rook-mecha-head">
                          <div className="rook-mecha-head-left">
                            <span
                              className="rook-mecha-unit-badge"
                              aria-hidden="true"
                            >
                              SYS-02
                            </span>
                            <div className="rook-mecha-title-stack">
                              <span
                                className="rook-mecha-subcode"
                                aria-hidden="true"
                              >
                                MAGI // NEURAL CORE MATRIX
                              </span>
                              <Dialog.Title className="rook-mecha-title">
                                Select Model
                              </Dialog.Title>
                            </div>
                            <Dialog.Description
                              id="rook-model-desc"
                              className="visually-hidden"
                            >
                              Select an AI neural routing model for active Rook
                              session.
                            </Dialog.Description>
                          </div>
                          <div className="rook-mecha-head-right">
                            <div className="rook-mecha-mounted-readout">
                              <span className="rook-mecha-readout-label">
                                ACTIVE CORE
                              </span>
                              <span className="rook-mecha-readout-val">
                                {currentModel?.name ?? "UNASSIGNED"}
                              </span>
                            </div>
                            <span className="rook-mecha-count-pill">
                              {search ||
                              providerFilter !== "all" ||
                              availabilityFilter !== "all"
                                ? `${catalogView.filteredModelsCount}/${catalogView.totalModelsCount}`
                                : catalogView.totalModelsCount}{" "}
                              {catalogView.totalModelsCount === 1
                                ? "CORE"
                                : "CORES"}
                            </span>
                            <Dialog.Close asChild>
                              <button
                                className="anime-modal-close rook-mecha-close"
                                type="button"
                                aria-label="Close model catalog"
                              >
                                ×
                              </button>
                            </Dialog.Close>
                          </div>
                        </header>

                        <div className="rook-mecha-toolbar">
                          <label className="rook-mecha-search-bar">
                            <span
                              className="rook-mecha-search-prompt"
                              aria-hidden="true"
                            >
                              QUERY://
                            </span>
                            <input
                              ref={searchInput}
                              autoFocus
                              aria-label="Filter neural models"
                              placeholder="SEARCH MODEL ID OR PROVIDER…"
                              value={search}
                              onChange={(event) =>
                                setSearch(event.currentTarget.value)
                              }
                              onKeyDown={(event) => {
                                if (event.key === "ArrowDown") {
                                  const firstCard =
                                    deckRef.current?.querySelector<HTMLButtonElement>(
                                      ".rook-core-card:not(:disabled)",
                                    );
                                  if (firstCard) {
                                    event.preventDefault();
                                    firstCard.focus();
                                  }
                                } else if (event.key === "Enter") {
                                  const flatModels = catalogView.groups.flatMap(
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

                          <div
                            className="rook-mecha-filter-tabs"
                            role="group"
                            aria-label="Filter core readiness"
                          >
                            <button
                              type="button"
                              aria-pressed={availabilityFilter === "all"}
                              className={`rook-mecha-filter-btn${
                                availabilityFilter === "all" ? " is-active" : ""
                              }`}
                              onClick={() => setAvailabilityFilter("all")}
                            >
                              ALL <span>{catalogView.totalModelsCount}</span>
                            </button>
                            <button
                              type="button"
                              aria-pressed={availabilityFilter === "ready"}
                              className={`rook-mecha-filter-btn${
                                availabilityFilter === "ready"
                                  ? " is-active"
                                  : ""
                              }`}
                              onClick={() => setAvailabilityFilter("ready")}
                            >
                              READY <span>{catalogView.readyModelsCount}</span>
                            </button>
                            {catalogView.localModelsCount > 0 && (
                              <button
                                type="button"
                                aria-pressed={availabilityFilter === "local"}
                                className={`rook-mecha-filter-btn${
                                  availabilityFilter === "local"
                                    ? " is-active"
                                    : ""
                                }`}
                                onClick={() => setAvailabilityFilter("local")}
                              >
                                LOCAL{" "}
                                <span>{catalogView.localModelsCount}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="rook-mecha-body">
                          {catalogView.divisions.length > 1 && (
                            <aside
                              className="rook-mecha-rail"
                              aria-label="Provider divisions"
                            >
                              <div className="rook-mecha-rail-head">
                                // DIVISIONS
                              </div>
                              <div className="rook-mecha-rail-list">
                                <button
                                  type="button"
                                  className={`rook-mecha-division-btn${
                                    providerFilter === "all" ? " is-active" : ""
                                  }`}
                                  onClick={() => setProviderFilter("all")}
                                >
                                  <span
                                    className="rook-mecha-div-led is-all"
                                    aria-hidden="true"
                                  />
                                  <span className="rook-mecha-div-name">
                                    ALL DIVISIONS
                                  </span>
                                  <span className="rook-mecha-div-count">
                                    {catalogView.totalModelsCount}
                                  </span>
                                </button>
                                {catalogView.divisions.map((division) => (
                                  <button
                                    key={division.id}
                                    type="button"
                                    className={`rook-mecha-division-btn${
                                      providerFilter === division.id
                                        ? " is-active"
                                        : ""
                                    }`}
                                    onClick={() =>
                                      setProviderFilter(division.id)
                                    }
                                  >
                                    <span
                                      className={`rook-mecha-div-led${
                                        division.configured
                                          ? " is-online"
                                          : " is-offline"
                                      }`}
                                      aria-hidden="true"
                                    />
                                    <span className="rook-mecha-div-name">
                                      {division.name}
                                    </span>
                                    <span className="rook-mecha-div-count">
                                      {division.totalCount}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </aside>
                          )}

                          <div
                            ref={deckRef}
                            className="rook-mecha-deck"
                            onKeyDown={handleDeckKeyDown}
                          >
                            {catalogView.groups.map((group, groupIndex) => {
                              const provider = providers.find(
                                (item) => item.id === group.provider,
                              );
                              const serialPrefix = String(
                                groupIndex + 1,
                              ).padStart(2, "0");
                              return (
                                <section
                                  className="rook-mecha-sector"
                                  key={group.provider}
                                >
                                  <div className="rook-mecha-sector-bar">
                                    <span className="rook-mecha-sector-idx">
                                      {serialPrefix}
                                    </span>
                                    <span
                                      className={`rook-model-group-dot${
                                        group.configured
                                          ? " is-online"
                                          : " is-offline"
                                      }`}
                                      aria-hidden="true"
                                    />
                                    <span className="rook-model-group-title">
                                      {group.name.toUpperCase()}
                                    </span>
                                    <span
                                      className={`rook-model-group-pill ${
                                        group.configured
                                          ? "is-online"
                                          : "is-offline"
                                      }`}
                                    >
                                      {group.configured
                                        ? "ONLINE"
                                        : "AUTH REQUIRED"}
                                    </span>
                                    {group.endpoint && (
                                      <span
                                        className="rook-mecha-sector-endpoint"
                                        title={group.endpoint}
                                      >
                                        {group.endpoint}
                                      </span>
                                    )}
                                    <span
                                      className="rook-model-group-line"
                                      aria-hidden="true"
                                    />
                                  </div>

                                  <div className="rook-core-grid">
                                    {group.models.map((model, modelIndex) => {
                                      const ready = isModelReady(
                                        model,
                                        provider,
                                      );
                                      const selected =
                                        currentModel?.provider ===
                                          model.provider &&
                                        currentModel.id === model.id;
                                      const cardCode = `${serialPrefix}-${String(
                                        modelIndex + 1,
                                      ).padStart(2, "0")}`;
                                      return (
                                        <button
                                          key={`${model.provider}/${model.id}`}
                                          type="button"
                                          title={`${model.name} (${model.provider}:${model.id})`}
                                          className={`rook-core-card${
                                            selected ? " is-selected" : ""
                                          }${!ready ? " is-unconfigured" : ""}`}
                                          disabled={pending}
                                          onClick={() =>
                                            activateModelOption(model, ready)
                                          }
                                        >
                                          <div className="rook-core-card-top">
                                            <span className="rook-core-serial">
                                              <span
                                                className={`rook-model-slot-beacon${
                                                  selected
                                                    ? " is-selected"
                                                    : ready
                                                      ? " is-ready"
                                                      : " is-alert"
                                                }`}
                                                aria-hidden="true"
                                              />
                                              UNIT {cardCode}
                                            </span>
                                            <span
                                              className={`rook-core-state-tag${
                                                selected
                                                  ? " is-active"
                                                  : ready
                                                    ? " is-ready"
                                                    : " is-setup"
                                              }`}
                                            >
                                              {selected
                                                ? "MOUNTED"
                                                : ready
                                                  ? "READY"
                                                  : "AUTH REQ"}
                                            </span>
                                          </div>

                                          <div className="rook-core-card-body">
                                            <span className="rook-core-name">
                                              {model.name}
                                            </span>
                                            <span className="rook-core-id">
                                              {model.provider}/{model.id}
                                            </span>
                                          </div>

                                          <div className="rook-core-card-foot">
                                            <span className="rook-core-origin">
                                              {model.source === "workspace" ? (
                                                <span className="rook-model-tag is-ws">
                                                  LOCAL
                                                </span>
                                              ) : (
                                                <span className="rook-core-tier">
                                                  {group.name.toUpperCase()}
                                                </span>
                                              )}
                                            </span>
                                            <span
                                              className="rook-core-action"
                                              aria-hidden="true"
                                            >
                                              {selected
                                                ? "ACTIVE LINK"
                                                : ready
                                                  ? "ENGAGE ▸"
                                                  : "SETUP ↗"}
                                            </span>
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </section>
                              );
                            })}

                            {!models.length ? (
                              <div className="rook-model-empty">
                                <span className="rook-model-empty-code">
                                  SYS-404 // NO_CORES_DETECTED
                                </span>
                                <p>
                                  No models available. Configure a provider
                                  credential to initialize catalog.
                                </p>
                              </div>
                            ) : !catalogView.filteredModelsCount ? (
                              <div className="rook-model-empty">
                                <span className="rook-model-empty-code">
                                  SCAN-00 // ZERO_MATCHES
                                </span>
                                <p>
                                  No neural cores match active query or division
                                  filter.
                                </p>
                                <button
                                  type="button"
                                  className="button button-quiet anime-cta-chamfer rook-mecha-reset-btn"
                                  onClick={() => {
                                    setSearch("");
                                    setProviderFilter("all");
                                    setAvailabilityFilter("all");
                                    searchInput.current?.focus();
                                  }}
                                >
                                  RESET FILTERS
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </div>

                        <footer className="rook-mecha-foot">
                          <div className="rook-mecha-hints">
                            <span>
                              <kbd>↑↓</kbd> NAV
                            </span>
                            <span>
                              <kbd>ENTER</kbd> ENGAGE
                            </span>
                            <span>
                              <kbd>⌘K</kbd> QUERY
                            </span>
                            <span>
                              <kbd>ESC</kbd> ABORT
                            </span>
                          </div>
                          <span className="rook-mecha-link-telemetry">
                            SYS-LINK: {catalogView.configuredProvidersCount}/
                            {catalogView.totalProvidersCount} DIVISIONS ONLINE ·{" "}
                            {catalogView.readyModelsCount} READY
                          </span>
                        </footer>
                      </Dialog.Content>
                      {setupModel && (
                        <Dialog.Root
                          open
                          onOpenChange={(open) => {
                            if (!open) {
                              if (activeLogin) {
                                void service
                                  .cancelRookLogin(session!, activeLogin)
                                  .catch((failure) =>
                                    setError(
                                      errorMessage(
                                        failure,
                                        "Sign-in cancellation failed.",
                                      ),
                                    ),
                                  );
                                setActiveLogin(undefined);
                                setActiveLoginProvider(undefined);
                                setAuthPrompt(undefined);
                                setAuthValue("");
                              }
                              setSetupModel(undefined);
                            }
                          }}
                        >
                          <Dialog.Portal>
                            <Dialog.Overlay className="palette-overlay rook-setup-overlay" />
                            <Dialog.Content
                              className="rook-setup-dialog is-warning"
                              aria-describedby="rook-setup-desc"
                            >
                              <span
                                className="rook-mecha-corner is-tl is-warning"
                                aria-hidden="true"
                              />
                              <span
                                className="rook-mecha-corner is-tr is-warning"
                                aria-hidden="true"
                              />
                              <span
                                className="rook-mecha-corner is-bl is-warning"
                                aria-hidden="true"
                              />
                              <span
                                className="rook-mecha-corner is-br is-warning"
                                aria-hidden="true"
                              />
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
                                        (item) =>
                                          item.id === setupModel.provider,
                                      )
                                      ?.name.toUpperCase() ??
                                      setupModel.provider.toUpperCase()}
                                  </span>
                                  <Dialog.Title className="visually-hidden">
                                    Set up{" "}
                                    {providers.find(
                                      (item) => item.id === setupModel.provider,
                                    )?.name ?? setupModel.provider}
                                  </Dialog.Title>
                                  <Dialog.Description
                                    id="rook-setup-desc"
                                    className="visually-hidden"
                                  >
                                    Configure authentication credentials to
                                    enable {setupModel.name}.
                                  </Dialog.Description>
                                </div>
                                <div className="anime-modal-head-right">
                                  <span className="anime-modal-count">
                                    SEC-01
                                  </span>
                                  <button
                                    className="anime-modal-close"
                                    type="button"
                                    aria-label="Close setup modal"
                                    onClick={() => {
                                      if (activeLogin) {
                                        void service
                                          .cancelRookLogin(
                                            session!,
                                            activeLogin,
                                          )
                                          .catch(() => undefined);
                                        setActiveLogin(undefined);
                                        setActiveLoginProvider(undefined);
                                        setAuthPrompt(undefined);
                                        setAuthValue("");
                                      }
                                      setSetupModel(undefined);
                                    }}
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
                                        (item) =>
                                          item.id === setupModel.provider,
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
                                      <span>
                                        MISSING ENVIRONMENT VARIABLE(S)
                                      </span>
                                    </div>
                                    <code className="rook-setup-env-code">
                                      {providers
                                        .find(
                                          (item) =>
                                            item.id === setupModel.provider,
                                        )
                                        ?.missingEnvironmentVariables?.join(
                                          ", ",
                                        )}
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
                                          (item) =>
                                            item.id === setupModel.provider,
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
                                                  setProviders(
                                                    result.providers,
                                                  );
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
                                                  setActiveLoginProvider(
                                                    undefined,
                                                  );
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
                                        This provider does not advertise
                                        interactive sign-in methods. Configure
                                        its API credentials in your environment
                                        variables, then restart Rook.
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
                                          .cancelRookLogin(
                                            session!,
                                            activeLogin,
                                          )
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
                                          Navigate to the verification URL and
                                          input code:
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
                                            {codeCopied
                                              ? "COPIED ✓"
                                              : "COPY CODE"}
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
                                            setAuthValue(
                                              event.currentTarget.value,
                                            )
                                          }
                                        >
                                          <option value="">
                                            CHOOSE OPTION…
                                          </option>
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
                                            setAuthValue(
                                              event.currentTarget.value,
                                            )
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

                                <div className="rook-setup-footer">
                                  <button
                                    className="button button-quiet anime-cta-chamfer"
                                    type="button"
                                    disabled={Boolean(activeLogin)}
                                    onClick={() => setSetupModel(undefined)}
                                  >
                                    ← RETURN TO CATALOG
                                  </button>
                                </div>
                              </div>
                            </Dialog.Content>
                          </Dialog.Portal>
                        </Dialog.Root>
                      )}
                    </Dialog.Portal>
                  </Dialog.Root>
                )}
              </div>

              <div className="rook-composer-actions">
                {session && runId ? (
                  <div className="rook-composer-run-actions">
                    {prompt.trim() && (
                      <>
                        <button
                          type="button"
                          className="button button-quiet"
                          title="Wait for current run to finish, then send"
                          onClick={() => submitPrompt("queue")}
                        >
                          Queue
                        </button>
                        <button
                          type="button"
                          className="button button-primary"
                          title="Cancel current run and apply steering note"
                          onClick={() => submitPrompt("steer")}
                        >
                          Stop &amp; steer
                        </button>
                      </>
                    )}
                    <button
                      className="rook-send-button rook-stop-button"
                      type="button"
                      aria-label="Stop Rook"
                      title={rookCancelling ? "Cancelling…" : "Stop"}
                      disabled={rookCancelling}
                      onClick={() => {
                        setCancelling(true);
                        void service.cancelRookAsk(session, runId).catch(() => {
                          setCancelling(false);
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
                      rookMode === "build"
                        ? "Send to Rook Build"
                        : "Send to Rook Ask"
                    }
                    title="Send (Enter)"
                    disabled={
                      !session ||
                      (!currentModel && providerControlsAvailable) ||
                      !selectedModelAvailable ||
                      !prompt.trim()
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
                  rookMode === "build"
                    ? sandboxSummary(rookSandbox)
                    : "Read-only Ask mode"
                }
              >
                {rookMode === "build"
                  ? sandboxSummary(rookSandbox)
                  : "Read-only · cites workspace"}
              </span>

              {contextUsage && contextUsage.percent !== undefined && (
                <span
                  className="rook-context-gauge"
                  title={`Context memory: ${(contextUsage.tokens ?? 0).toLocaleString()} / ${(contextUsage.contextWindow ?? 0).toLocaleString()} tokens (${contextUsage.percent.toFixed(1)}%)`}
                >
                  <span className="rook-context-gauge-label">CTX</span>
                  <span className="rook-context-gauge-track" aria-hidden="true">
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

      {activeWorktree && (
        <Dialog.Root
          open={worktreeCompareOpen}
          onOpenChange={setWorktreeCompareOpen}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="palette-overlay" />
            <Dialog.Content className="rook-worktree-compare-dialog">
              <header className="rook-worktree-compare-header">
                <div>
                  <Dialog.Title>
                    Compare candidate worktree vs workspace
                  </Dialog.Title>
                  <Dialog.Description>
                    Branch {activeWorktree.branch} ·{" "}
                    {worktreeSnapshot?.files.length ?? 0} changed file
                    {worktreeSnapshot?.files.length === 1 ? "" : "s"}
                  </Dialog.Description>
                </div>
                <div className="rook-worktree-compare-actions">
                  {projectRecipes[0] && (
                    <button
                      type="button"
                      className="button button-quiet"
                      disabled={worktreeBusy || Boolean(runId)}
                      onClick={() => void runTurnVerifyCheck(messages.length)}
                    >
                      Verify worktree
                    </button>
                  )}
                  {onApplyWorktree && (
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={
                        worktreeBusy ||
                        !worktreeSnapshot?.files.length ||
                        worktreeSnapshot.conflictCount > 0
                      }
                      onClick={async () => {
                        setWorktreeBusy(true);
                        try {
                          await onApplyWorktree();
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
                      Apply to Workspace
                    </button>
                  )}
                  {onDiscardWorktree && (
                    <button
                      type="button"
                      className="button button-quiet"
                      disabled={worktreeBusy}
                      onClick={async () => {
                        setWorktreeBusy(true);
                        try {
                          await onDiscardWorktree();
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
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Close comparison"
                    >
                      ×
                    </button>
                  </Dialog.Close>
                </div>
              </header>

              {worktreeSnapshot && worktreeSnapshot.conflictCount > 0 && (
                <p className="inline-error" role="alert">
                  {worktreeSnapshot.conflictCount} file
                  {worktreeSnapshot.conflictCount === 1
                    ? " has"
                    : "s have"}{" "}
                  uncommitted edits in your main workspace. Commit or revert
                  those files in main before applying.
                </p>
              )}

              <div className="rook-worktree-compare-body">
                <div
                  className="rook-worktree-compare-files"
                  role="listbox"
                  aria-label="Worktree changed files"
                >
                  {!worktreeSnapshot || worktreeSnapshot.files.length === 0 ? (
                    <p className="palette-empty">
                      No edits recorded in this candidate worktree yet.
                    </p>
                  ) : (
                    worktreeSnapshot.files.map((file) => {
                      const active =
                        (selectedComparePath ??
                          worktreeSnapshot.files[0]?.path) === file.path;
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
                            {file.path}
                          </span>
                          <span className="rook-worktree-file-meta">
                            <span>{file.status}</span>
                            {file.conflictsWithMain && (
                              <span className="verify-status-pill verify-status-failed">
                                conflict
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
                    const activeFile = worktreeSnapshot?.files.find(
                      (item) =>
                        item.path ===
                        (selectedComparePath ??
                          worktreeSnapshot.files[0]?.path),
                    );
                    if (!activeFile) {
                      return (
                        <p className="palette-empty">
                          Select a changed file to inspect its unified diff.
                        </p>
                      );
                    }
                    const diffLines = activeFile.diff
                      ? activeFile.diff.split("\n")
                      : ["(No textual diff available)"];
                    return (
                      <pre className="rook-worktree-diff-pre">
                        {diffLines.map((line, i) => {
                          const cls = line.startsWith("+")
                            ? "diff-line-add"
                            : line.startsWith("-")
                              ? "diff-line-del"
                              : line.startsWith("@@")
                                ? "diff-line-hunk"
                                : "diff-line-ctx";
                          return (
                            <span key={i} className={`rook-diff-line ${cls}`}>
                              {line}
                            </span>
                          );
                        })}
                      </pre>
                    );
                  })()}
                </div>
              </div>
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
