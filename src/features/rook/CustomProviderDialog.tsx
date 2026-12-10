import { useEffect, useId, useRef, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  CustomProviderApi,
  CustomProviderAuthMode,
  CustomProviderConfig,
  CustomProviderInput,
} from "../../services/contracts";

const API_OPTIONS: { value: CustomProviderApi; label: string }[] = [
  { value: "openai-completions", label: "openai-completions" },
  { value: "openai-responses", label: "openai-responses" },
  { value: "anthropic-messages", label: "anthropic-messages" },
  { value: "google-generative-ai", label: "google-generative-ai" },
];

const AUTH_OPTIONS: { value: CustomProviderAuthMode; label: string }[] = [
  { value: "stored", label: "STORED KEY (auth.json)" },
  { value: "env", label: "ENV VAR ($NAME)" },
  { value: "command", label: "SHELL COMMAND (!cmd)" },
];

interface ModelDraft {
  key: string;
  id: string;
  name: string;
  contextWindow: string;
  maxTokens: string;
  imageInput: boolean;
}

interface ProviderDraft {
  editingId?: string;
  id: string;
  name: string;
  baseUrl: string;
  api: CustomProviderApi;
  authMode: CustomProviderAuthMode;
  apiKeyRef: string;
  apiKey: string;
  hasStoredKey: boolean;
  legacyLiteral: boolean;
  models: ModelDraft[];
}

function emptyModel(): ModelDraft {
  return {
    key: crypto.randomUUID(),
    id: "",
    name: "",
    contextWindow: "",
    maxTokens: "",
    imageInput: false,
  };
}

function blankDraft(): ProviderDraft {
  return {
    id: "",
    name: "",
    baseUrl: "",
    api: "openai-completions",
    authMode: "stored",
    apiKeyRef: "",
    apiKey: "",
    hasStoredKey: false,
    legacyLiteral: false,
    models: [emptyModel()],
  };
}

function draftFromProvider(provider: CustomProviderConfig): ProviderDraft {
  return {
    editingId: provider.id,
    id: provider.id,
    name: provider.name ?? "",
    baseUrl: provider.baseUrl,
    api: provider.api,
    authMode: provider.authMode === "literal" ? "stored" : provider.authMode,
    apiKeyRef: provider.apiKeyRef ?? "",
    apiKey: "",
    hasStoredKey: provider.hasStoredKey ?? false,
    legacyLiteral: provider.authMode === "literal",
    models: provider.models.length
      ? provider.models.map((model) => ({
          key: crypto.randomUUID(),
          id: model.id,
          name: model.name ?? "",
          contextWindow: model.contextWindow?.toString() ?? "",
          maxTokens: model.maxTokens?.toString() ?? "",
          imageInput: model.input?.includes("image") ?? false,
        }))
      : [emptyModel()],
  };
}

function parseCount(value: string): number | undefined {
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toInput(draft: ProviderDraft): CustomProviderInput {
  return {
    id: draft.id.trim(),
    name: draft.name.trim() || undefined,
    baseUrl: draft.baseUrl.trim(),
    api: draft.api,
    authMode: draft.authMode,
    apiKeyRef: draft.authMode === "stored" ? undefined : draft.apiKeyRef.trim(),
    apiKey:
      draft.authMode === "stored" && draft.apiKey.trim()
        ? draft.apiKey.trim()
        : undefined,
    models: draft.models
      .filter((model) => model.id.trim())
      .map((model) => ({
        id: model.id.trim(),
        name: model.name.trim() || undefined,
        contextWindow: parseCount(model.contextWindow),
        maxTokens: parseCount(model.maxTokens),
        input: model.imageInput ? ["text", "image"] : ["text"],
      })),
  };
}

function authLabel(
  mode: CustomProviderConfig["authMode"],
  hasStoredKey: boolean | undefined,
): string {
  switch (mode) {
    case "stored":
      return hasStoredKey ? "AUTH: KEY SET" : "AUTH: NO KEY";
    case "env":
      return "AUTH: $ENV";
    case "command":
      return "AUTH: !CMD";
    case "literal":
      return "AUTH: LEGACY KEY";
  }
}

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return fallback;
}

export function CustomProviderDialog({
  service,
  open,
  runActive,
  onClose,
}: {
  service: AppService;
  open: boolean;
  runActive: boolean;
  onClose: (changed: boolean) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const changedRef = useRef(false);
  const [providers, setProviders] = useState<CustomProviderConfig[]>([]);
  const [path, setPath] = useState("");
  const [draft, setDraft] = useState<ProviderDraft>();
  const [confirmRemoveId, setConfirmRemoveId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      changedRef.current = false;
      setDraft(undefined);
      setConfirmRemoveId(undefined);
      setError(undefined);
      service
        .listCustomProviders()
        .then((snapshot) => {
          setProviders(snapshot.providers);
          setPath(snapshot.path);
        })
        .catch((failure) =>
          setError(messageOf(failure, "Could not read custom providers.")),
        );
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open, service]);

  function patchDraft(next: Partial<ProviderDraft>) {
    setDraft((current) => (current ? { ...current, ...next } : current));
  }

  function patchModel(key: string, next: Partial<ModelDraft>) {
    setDraft((current) =>
      current
        ? {
            ...current,
            models: current.models.map((model) =>
              model.key === key ? { ...model, ...next } : model,
            ),
          }
        : current,
    );
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError(undefined);
    try {
      const snapshot = await service.upsertCustomProvider(toInput(draft));
      changedRef.current = true;
      setProviders(snapshot.providers);
      setPath(snapshot.path);
      setDraft(undefined);
    } catch (failure) {
      setError(messageOf(failure, "Could not save provider."));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(undefined);
    try {
      const snapshot = await service.removeCustomProvider(id);
      changedRef.current = true;
      setProviders(snapshot.providers);
      setPath(snapshot.path);
      setConfirmRemoveId(undefined);
    } catch (failure) {
      setError(messageOf(failure, "Could not remove provider."));
    } finally {
      setBusy(false);
    }
  }

  const canSave =
    Boolean(draft?.id.trim()) &&
    Boolean(draft?.baseUrl.trim()) &&
    Boolean(draft?.models.some((model) => model.id.trim())) &&
    (draft?.authMode === "stored" || Boolean(draft?.apiKeyRef.trim()));

  function renderList() {
    return (
      <>
        <ul className="rook-custom-provider-list">
          {providers.length === 0 && (
            <li className="rook-custom-empty">
              No custom providers registered yet.
            </li>
          )}
          {providers.map((provider) => (
            <li key={provider.id} className="rook-custom-provider-row">
              <div className="rook-custom-provider-main">
                <span className="rook-catalog-title">
                  <span
                    className="rook-catalog-led is-ready"
                    aria-hidden="true"
                  />
                  <span>{provider.name ?? provider.id}</span>
                </span>
                <span className="rook-custom-provider-path">
                  {provider.id} · {provider.api} · {provider.baseUrl}
                </span>
              </div>
              <div className="rook-custom-provider-meta">
                <span className="rook-catalog-tag">
                  {provider.models.length} MODELS
                </span>
                <span
                  className={`rook-custom-auth-tag${
                    provider.authMode === "literal" ? " is-warn" : ""
                  }`}
                >
                  {authLabel(provider.authMode, provider.hasStoredKey)}
                </span>
              </div>
              <div className="rook-custom-provider-actions">
                <button
                  type="button"
                  className="rook-catalog-mini-btn"
                  disabled={busy}
                  onClick={() => setDraft(draftFromProvider(provider))}
                >
                  Edit
                </button>
                {confirmRemoveId === provider.id ? (
                  <>
                    <button
                      type="button"
                      className="rook-custom-danger-btn anime-cta-chamfer"
                      disabled={busy || runActive}
                      onClick={() => void remove(provider.id)}
                    >
                      Confirm remove
                    </button>
                    <button
                      type="button"
                      className="rook-catalog-mini-btn"
                      onClick={() => setConfirmRemoveId(undefined)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="rook-catalog-mini-btn is-amber"
                    disabled={busy || runActive}
                    onClick={() => setConfirmRemoveId(provider.id)}
                  >
                    Remove
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </>
    );
  }

  function renderListFooter() {
    return (
      <footer className="security-remediate-foot rook-custom-foot">
        <button
          type="button"
          className="button button-quiet"
          onClick={() => dialogRef.current?.close()}
        >
          Done
        </button>
        <button
          type="button"
          className="button button-primary anime-cta-chamfer"
          disabled={busy}
          onClick={() => setDraft(blankDraft())}
        >
          + New Provider
        </button>
      </footer>
    );
  }

  function renderForm(current: ProviderDraft) {
    return (
      <>
        <div className="rook-custom-form">
          {current.legacyLiteral && (
            <p className="rook-custom-warning">
              models.json holds a raw key for this provider. Enter the key below
              and save; it moves to auth.json and is removed from models.json.
            </p>
          )}
          <div className="rook-custom-grid-2">
            <label className="rook-custom-field">
              <span>PROVIDER ID</span>
              <input
                className="rook-setup-input"
                value={current.id}
                disabled={Boolean(current.editingId)}
                placeholder="RONE_Models"
                spellCheck={false}
                onChange={(event) =>
                  patchDraft({ id: event.currentTarget.value })
                }
              />
            </label>
            <label className="rook-custom-field">
              <span>DISPLAY NAME</span>
              <input
                className="rook-setup-input"
                value={current.name}
                placeholder="RONE Models"
                onChange={(event) =>
                  patchDraft({ name: event.currentTarget.value })
                }
              />
            </label>
          </div>
          <label className="rook-custom-field">
            <span>BASE URL</span>
            <input
              className="rook-setup-input"
              value={current.baseUrl}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
              onChange={(event) =>
                patchDraft({ baseUrl: event.currentTarget.value })
              }
            />
          </label>
          <div className="rook-custom-grid-2">
            <label className="rook-custom-field">
              <span>API PROTOCOL</span>
              <select
                className="rook-setup-select"
                value={current.api}
                onChange={(event) =>
                  patchDraft({
                    api: event.currentTarget.value as CustomProviderApi,
                  })
                }
              >
                {API_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="rook-custom-field">
              <span>AUTHENTICATION</span>
              <select
                className="rook-setup-select"
                value={current.authMode}
                onChange={(event) =>
                  patchDraft({
                    authMode: event.currentTarget
                      .value as CustomProviderAuthMode,
                  })
                }
              >
                {AUTH_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {current.authMode === "stored" ? (
            <div className="rook-custom-field">
              <label>
                <span>API KEY</span>
                <input
                  className="rook-setup-input"
                  type="password"
                  autoComplete="off"
                  value={current.apiKey}
                  placeholder={
                    current.hasStoredKey
                      ? "•••••••• saved · leave blank to keep"
                      : "Paste API key"
                  }
                  spellCheck={false}
                  onChange={(event) =>
                    patchDraft({ apiKey: event.currentTarget.value })
                  }
                />
              </label>
              <p className="rook-custom-hint">
                Saved to auth.json, never to models.json. Pi falls back to
                AUTH-GATE if no key is saved.
              </p>
            </div>
          ) : (
            <label className="rook-custom-field">
              <span>
                {current.authMode === "env"
                  ? "ENV VAR REFERENCE"
                  : "SHELL COMMAND"}
              </span>
              <input
                className="rook-setup-input"
                value={current.apiKeyRef}
                placeholder={
                  current.authMode === "env"
                    ? "$RDSEC_API_KEY"
                    : "!rone token generate ai --quiet"
                }
                spellCheck={false}
                onChange={(event) =>
                  patchDraft({ apiKeyRef: event.currentTarget.value })
                }
              />
            </label>
          )}

          <div className="rook-custom-models">
            <div className="rook-custom-model-head" aria-hidden="true">
              <span>MODEL ID</span>
              <span>NAME</span>
              <span>CTX</span>
              <span>MAX TOK</span>
              <span>IMG</span>
              <span />
            </div>
            {current.models.map((model) => (
              <div key={model.key} className="rook-custom-model-row">
                <input
                  className="rook-setup-input"
                  aria-label="Model ID"
                  value={model.id}
                  placeholder="gpt-6-sol"
                  spellCheck={false}
                  onChange={(event) =>
                    patchModel(model.key, { id: event.currentTarget.value })
                  }
                />
                <input
                  className="rook-setup-input"
                  aria-label="Model name"
                  value={model.name}
                  placeholder="optional"
                  onChange={(event) =>
                    patchModel(model.key, { name: event.currentTarget.value })
                  }
                />
                <input
                  className="rook-setup-input"
                  aria-label="Context window"
                  inputMode="numeric"
                  value={model.contextWindow}
                  placeholder="128000"
                  onChange={(event) =>
                    patchModel(model.key, {
                      contextWindow: event.currentTarget.value,
                    })
                  }
                />
                <input
                  className="rook-setup-input"
                  aria-label="Max tokens"
                  inputMode="numeric"
                  value={model.maxTokens}
                  placeholder="16384"
                  onChange={(event) =>
                    patchModel(model.key, {
                      maxTokens: event.currentTarget.value,
                    })
                  }
                />
                <input
                  type="checkbox"
                  aria-label="Model reads images"
                  title="Model accepts image input (images from Rook Dock and read tool)"
                  checked={model.imageInput}
                  onChange={(event) =>
                    patchModel(model.key, {
                      imageInput: event.currentTarget.checked,
                    })
                  }
                />
                <button
                  type="button"
                  className="rook-custom-remove-row"
                  aria-label="Remove model"
                  onClick={() =>
                    patchDraft({
                      models: current.models.filter(
                        (item) => item.key !== model.key,
                      ),
                    })
                  }
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              className="rook-catalog-mini-btn rook-custom-add-model"
              onClick={() =>
                patchDraft({ models: [...current.models, emptyModel()] })
              }
            >
              + Add Model
            </button>
          </div>
        </div>
      </>
    );
  }

  function renderFormFooter() {
    return (
      <footer className="security-remediate-foot rook-custom-foot">
        <button
          type="button"
          className="button button-quiet"
          disabled={busy}
          onClick={() => setDraft(undefined)}
        >
          Back
        </button>
        <button
          type="button"
          className="button button-primary anime-cta-chamfer"
          disabled={busy || runActive || !canSave}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save Provider"}
        </button>
      </footer>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal rook-custom-provider-dialog"
      aria-labelledby={titleId}
      onClose={() => onClose(changedRef.current)}
    >
      <div className="anime-modal-frame rook-custom-provider-frame">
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
            <span className="anime-modal-beacon" aria-hidden="true" />
            <span className="anime-modal-code">SYS-RK // CUSTOM PROVIDERS</span>
            <h2 id={titleId} className="anime-modal-title">
              {draft
                ? draft.editingId
                  ? "Edit Provider"
                  : "New Provider"
                : "Custom Providers"}
            </h2>
          </div>
          <div className="anime-modal-head-right">
            <span className="anime-modal-count">
              {providers.length} REGISTERED
            </span>
            <button
              className="anime-modal-close"
              type="button"
              aria-label="Close custom providers"
              onClick={() => dialogRef.current?.close()}
            >
              ×
            </button>
          </div>
        </header>

        <div className="security-remediate-body rook-custom-provider-body">
          <p className="rook-catalog-copy">
            Written to {path || "models.json"} and shared across projects and
            worktrees. Closing this dialog after changes restarts Rook so the
            model catalog reloads.
          </p>
          {runActive && (
            <p className="security-remediate-notice">
              Stop the active Rook run before changing provider config.
            </p>
          )}
          {error && (
            <p role="alert" className="rook-custom-error">
              {error}
            </p>
          )}
          {draft ? renderForm(draft) : renderList()}
        </div>

        {draft ? renderFormFooter() : renderListFooter()}
      </div>
    </dialog>
  );
}
