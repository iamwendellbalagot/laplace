import { useEffect, useRef } from "react";

export function ToolsConfirmModal({
  open,
  code,
  title,
  body,
  confirmLabel,
  pending,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  code: string;
  title: string;
  body: string;
  confirmLabel: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal"
      aria-labelledby="tools-confirm-title"
      aria-describedby="tools-confirm-desc"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onCancel();
      }}
    >
      <div className="anime-modal-frame is-warning">
        <svg
          className="anime-modal-reticles"
          viewBox="0 0 520 220"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M2 16V2H16" />
          <path d="M504 2H518V16" />
          <path d="M2 204V218H16" />
          <path d="M504 218H518V204" />
        </svg>
        <header className="anime-modal-head">
          <div className="anime-modal-head-left">
            <span
              className="anime-modal-beacon is-warning"
              aria-hidden="true"
            />
            <span className="anime-modal-code is-warning">{code}</span>
          </div>
          <button
            type="button"
            className="anime-modal-close"
            aria-label="Cancel"
            disabled={pending}
            onClick={onCancel}
          >
            ×
          </button>
        </header>
        <div className="close-window-body">
          <h1 id="tools-confirm-title" className="close-window-title">
            {title}
          </h1>
          <p id="tools-confirm-desc" className="close-window-desc">
            {body}
          </p>
        </div>
        <footer className="close-window-actions">
          <button
            type="button"
            className="button anime-btn-danger anime-cta-chamfer"
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? "Working…" : confirmLabel}
          </button>
          <button
            type="button"
            className="button button-primary anime-cta-chamfer"
            autoFocus
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </button>
        </footer>
      </div>
    </dialog>
  );
}
