import type { RefObject } from "react";
import type {
  RookAuthEvent,
  RookAuthPrompt,
  RookModel,
  RookProvider,
} from "../../services/contracts";

interface RookSetupDialogProps {
  setupDialogRef: RefObject<HTMLDialogElement | null>;
  setupTitleId: string;
  setupModel?: RookModel;
  providers: RookProvider[];
  activeLogin?: string;
  authEvent?: RookAuthEvent;
  authPrompt?: { id: string; prompt: RookAuthPrompt };
  authValue: string;
  codeCopied: boolean;
  onAuthValueChange: (value: string) => void;
  onCopyCode: (code: string) => void;
  onClose: () => void;
  onStartLogin: (
    providerId: string,
    method: RookProvider["authMethods"][number],
  ) => void;
  onCancelLogin: (loginId: string) => void;
  onSubmitPrompt: (promptId: string, value: string) => void;
  onOpenAuthUrl: (url: string) => void;
}

export function RookSetupDialog({
  setupDialogRef,
  setupTitleId,
  setupModel,
  providers,
  activeLogin,
  authEvent,
  authPrompt,
  authValue,
  codeCopied,
  onAuthValueChange,
  onCopyCode,
  onClose,
  onStartLogin,
  onCancelLogin,
  onSubmitPrompt,
  onOpenAuthUrl,
}: RookSetupDialogProps) {
  const provider = setupModel
    ? providers.find((item) => item.id === setupModel.provider)
    : undefined;

  return (
    <dialog
      ref={setupDialogRef}
      className="anime-modal rook-setup-dialog"
      aria-labelledby={setupTitleId}
      aria-describedby="rook-setup-desc"
      onClose={onClose}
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
                {provider?.name.toUpperCase() ??
                  setupModel.provider.toUpperCase()}
              </span>
              <h2 id={setupTitleId} className="anime-modal-title">
                Set up {provider?.name ?? setupModel.provider}
              </h2>
              <p id="rook-setup-desc" className="visually-hidden">
                Configure authentication credentials to enable {setupModel.name}
                .
              </p>
            </div>
            <div className="anime-modal-head-right">
              <span className="anime-modal-count">SEC-01</span>
              <button
                className="anime-modal-close"
                type="button"
                aria-label="Close setup modal"
                onClick={onClose}
              >
                ×
              </button>
            </div>
          </header>

          <div className="rook-setup-body">
            <div className="rook-setup-target-card">
              <div className="rook-setup-target-row">
                <span className="rook-setup-label">TARGET MODEL:</span>
                <span className="rook-setup-val">{setupModel.name}</span>
              </div>
              <div className="rook-setup-target-row">
                <span className="rook-setup-label">PROVIDER:</span>
                <span className="rook-setup-val">
                  {provider?.name ?? setupModel.provider}
                </span>
              </div>
              <div className="rook-setup-target-row">
                <span className="rook-setup-label">LINK STATUS:</span>
                <span className="rook-setup-status-tag is-offline">
                  OFFLINE // AUTHENTICATION REQUIRED
                </span>
              </div>
            </div>

            {provider?.missingEnvironmentVariables?.length ? (
              <div className="rook-setup-env-alert">
                <div className="rook-setup-env-header">
                  <span className="rook-setup-alert-dot" aria-hidden="true" />
                  <span>MISSING ENVIRONMENT VARIABLE(S)</span>
                </div>
                <code className="rook-setup-env-code">
                  {provider.missingEnvironmentVariables.join(", ")}
                </code>
                <p className="rook-setup-env-tip">
                  Export the keys above in your shell environment, or
                  authenticate via an interactive method below.
                </p>
              </div>
            ) : null}

            <div className="rook-setup-methods-deck">
              <span className="rook-setup-section-label">
                // AVAILABLE AUTHENTICATION PROTOCOLS
              </span>
              {provider?.authMethods.length ? (
                <div className="rook-setup-methods-grid">
                  {provider.authMethods.map((method) => (
                    <button
                      key={method.type}
                      className="rook-setup-method-btn anime-cta-chamfer"
                      type="button"
                      disabled={Boolean(activeLogin)}
                      onClick={() => onStartLogin(setupModel.provider, method)}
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
                    This provider does not advertise interactive sign-in
                    methods. Configure its API credentials in your environment
                    variables, then restart Rook.
                  </p>
                </div>
              )}
            </div>

            {activeLogin && (
              <div className="rook-setup-active-login" role="status">
                <div className="rook-setup-active-left">
                  <span className="rook-setup-spinner" aria-hidden="true" />
                  <span className="rook-setup-login-text">
                    LINK IN PROGRESS // WAITING FOR PROVIDER RESPONSE…
                  </span>
                </div>
                <button
                  type="button"
                  className="button anime-btn-danger anime-cta-chamfer rook-setup-cancel-btn"
                  onClick={() => onCancelLogin(activeLogin)}
                >
                  ABORT LINK
                </button>
              </div>
            )}

            {authEvent && (
              <div className="rook-setup-event-card" aria-live="polite">
                {authEvent.type === "device_code" ? (
                  <div className="rook-setup-device-code-deck">
                    <div className="rook-setup-deck-head">
                      <span className="rook-setup-deck-badge">
                        DEVICE_CODE_EXCHANGE
                      </span>
                      <span>FOLLOW INSTRUCTIONS BELOW</span>
                    </div>
                    <p className="rook-setup-deck-instructions">
                      Navigate to the verification URL and input code:
                    </p>
                    <div className="rook-setup-code-frame">
                      <span className="rook-setup-code-label">USER CODE:</span>
                      <span className="rook-setup-code-display">
                        {authEvent.userCode}
                      </span>
                      <button
                        type="button"
                        className="rook-setup-code-copy anime-cta-chamfer"
                        onClick={() => {
                          if (authEvent.userCode) {
                            onCopyCode(authEvent.userCode);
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
                          onClick={() =>
                            onOpenAuthUrl(authEvent.verificationUri!)
                          }
                        >
                          OPEN BROWSER TO VERIFY ({authEvent.verificationUri})
                          ↗
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rook-setup-event-msg">
                    <span className="rook-setup-msg-icon">ℹ</span>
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
                  onSubmitPrompt(authPrompt.id, authValue);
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
                        onAuthValueChange(event.currentTarget.value)
                      }
                    >
                      <option value="">CHOOSE OPTION…</option>
                      {authPrompt.prompt.options?.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                          {option.description ? ` — ${option.description}` : ""}
                        </option>
                      ))}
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
                        onAuthValueChange(event.currentTarget.value)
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
              onClick={onClose}
            >
              ← Return to catalog
            </button>
          </footer>
        </div>
      )}
    </dialog>
  );
}
