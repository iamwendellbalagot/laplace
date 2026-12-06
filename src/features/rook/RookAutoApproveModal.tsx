import { useEffect, useId, useRef } from "react";

export function RookAutoApproveModal({
  open,
  pending = false,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  pending?: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      queueMicrotask(() => cancelButtonRef.current?.focus());
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal close-window-modal rook-auto-approve-dialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onCancel();
      }}
    >
      <div className="anime-modal-frame is-warning">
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
            <span
              className="anime-modal-beacon is-warning"
              aria-hidden="true"
            />
            <span className="anime-modal-code is-warning">
              ROOK-BUILD // SAFETY PROTOCOL
            </span>
          </div>
          <button
            type="button"
            className="anime-modal-close"
            aria-label="Close auto-approve dialog"
            title="Cancel (Esc)"
            disabled={pending}
            onClick={onCancel}
          >
            ×
          </button>
        </header>

        <div className="close-window-body">
          <h1 id={titleId} className="close-window-title">
            Enable Auto-Approve Mode?
          </h1>
          <p id={descId} className="close-window-desc">
            Auto-approve allows Rook Build to execute safe read-only operations,
            package builds, typechecks, tests, and workspace file modifications
            without prompting for individual permissions.
          </p>

          <div className="rook-auto-approve-callout" role="note">
            <div className="rook-auto-approve-callout-head">
              // NON-BYPASSABLE SAFETY FLOOR ACTIVE
            </div>
            <ul className="rook-auto-approve-rules">
              <li>
                <span className="window-close-file-dot" aria-hidden="true" />
                <span>
                  Destructive commands (<code>git reset --hard</code>,{" "}
                  <code>git restore</code>, <code>rm -rf</code>,{" "}
                  <code>git push -f</code>) always require explicit approval.
                </span>
              </li>
              <li>
                <span className="window-close-file-dot" aria-hidden="true" />
                <span>
                  Sensitive credentials (<code>.env</code>, keys, SSH
                  credentials) cannot be auto-approved.
                </span>
              </li>
              <li>
                <span className="window-close-file-dot" aria-hidden="true" />
                <span>
                  External writes outside the project root always prompt.
                </span>
              </li>
            </ul>
          </div>

          {error && (
            <p className="inline-error close-window-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="close-window-actions">
          <button
            ref={cancelButtonRef}
            type="button"
            className="button button-quiet"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-primary anime-cta-chamfer"
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? "Enabling…" : "Enable Auto-Approve"}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
