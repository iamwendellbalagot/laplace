import { useEffect, useRef } from "react";

export function DiscardTabConfirmModal({
  open,
  filePath,
  saving,
  error,
  onCancel,
  onSaveAndClose,
  onDiscard,
}: {
  open: boolean;
  filePath: string;
  saving: boolean;
  error?: string;
  onCancel: () => void;
  onSaveAndClose: () => void;
  onDiscard: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const primaryButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      queueMicrotask(() => primaryButtonRef.current?.focus());
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal close-window-modal"
      aria-labelledby="discard-tab-title"
      aria-describedby="discard-tab-desc"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onCancel();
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
              SYS-WARN // UNSAVED BUFFER
            </span>
          </div>
          <button
            type="button"
            className="anime-modal-close"
            aria-label="Cancel closing tab"
            title="Cancel (Esc)"
            disabled={saving}
            onClick={onCancel}
          >
            ×
          </button>
        </header>

        <div className="close-window-body">
          <h1 id="discard-tab-title" className="close-window-title">
            Save changes before closing?
          </h1>
          <code className="project-trust-path" title={filePath}>
            {filePath}
          </code>
          <p id="discard-tab-desc" className="close-window-desc">
            Your edits to this file have not been written to disk yet. Save them
            before closing, or discard your unsaved changes.
          </p>
          {error && (
            <p className="inline-error close-window-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="close-window-actions">
          <button
            type="button"
            className="button button-quiet"
            disabled={saving}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button anime-btn-danger anime-cta-chamfer"
            disabled={saving}
            onClick={onDiscard}
          >
            Discard
          </button>
          <button
            ref={primaryButtonRef}
            type="button"
            className="button button-primary anime-cta-chamfer"
            autoFocus
            disabled={saving}
            onClick={onSaveAndClose}
          >
            {saving ? "Saving…" : "Save & close"}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
