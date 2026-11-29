import { useEffect, useRef } from "react";

export function ProjectTrustModal({
  open,
  projectName,
  projectPath,
  trusted,
  reason,
  pending,
  error,
  onTrust,
  onRevokeTrust,
  onClose,
}: {
  open: boolean;
  projectName: string;
  projectPath: string;
  trusted: boolean;
  reason?: string;
  pending: boolean;
  error?: string;
  onTrust: () => void;
  onRevokeTrust: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  const tone = trusted ? "" : " is-warning";

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal close-window-modal project-trust-modal"
      aria-labelledby="project-trust-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}
    >
      <div className={`anime-modal-frame${tone}`}>
        <svg
          className="anime-modal-reticles"
          viewBox="0 0 520 320"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M2 16V2H16" />
          <path d="M504 2H518V16" />
          <path d="M2 304V318H16" />
          <path d="M504 318H518V304" />
        </svg>
        <header className="anime-modal-head">
          <div className="anime-modal-head-left">
            <span className={`anime-modal-beacon${tone}`} aria-hidden="true" />
            <span className={`anime-modal-code${tone}`}>
              SEC-GATE // WORKSPACE TRUST
            </span>
          </div>
          <button
            type="button"
            className="anime-modal-close"
            aria-label="Close"
            disabled={pending}
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="close-window-body">
          <h1 id="project-trust-title" className="close-window-title">
            {trusted
              ? `Workspace trust: ${projectName}`
              : `Trust ${projectName}?`}
          </h1>
          <code className="project-trust-path" title={projectPath}>
            {projectPath}
          </code>
          {reason && <p className="project-trust-reason">{reason}</p>}
          <p className="close-window-desc">
            {trusted
              ? "This project is trusted. Rook Build, terminal shells, run recipes, and project analyzers may execute local code here."
              : "Trusting authorizes Rook Build, interactive terminal shells, local run recipes, and project analyzers in this folder. Restricted mode still allows browsing files and Rook Ask."}
          </p>
          {error && (
            <p className="inline-error close-window-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="close-window-actions">
          {trusted ? (
            <>
              <button
                type="button"
                className="button anime-btn-danger anime-cta-chamfer"
                disabled={pending}
                onClick={onRevokeTrust}
              >
                {pending ? "Revoking…" : "Revoke trust"}
              </button>
              <button
                type="button"
                className="button button-primary anime-cta-chamfer"
                disabled={pending}
                onClick={onClose}
              >
                Keep trusted
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="button button-quiet"
                disabled={pending}
                onClick={onClose}
              >
                Restricted mode
              </button>
              <button
                type="button"
                className="button button-primary anime-cta-chamfer"
                disabled={pending}
                autoFocus
                onClick={onTrust}
              >
                {pending ? "Trusting…" : "Trust project"}
              </button>
            </>
          )}
        </footer>
      </div>
    </dialog>
  );
}
