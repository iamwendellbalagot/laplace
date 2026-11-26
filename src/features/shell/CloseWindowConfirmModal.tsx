import { useEffect, useRef } from "react";

export function CloseWindowConfirmModal({
  open,
  projectName,
  dirtyPaths,
  saving,
  error,
  onCancel,
  onKeepChanges,
  onDiscard,
}: {
  open: boolean;
  projectName: string;
  dirtyPaths: string[];
  saving: boolean;
  error?: string;
  onCancel: () => void;
  onKeepChanges: () => void;
  onDiscard: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const keepButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      queueMicrotask(() => keepButtonRef.current?.focus());
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const fileCount = dirtyPaths.length;

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal close-window-modal"
      aria-labelledby="close-window-title"
      aria-describedby="close-window-desc"
      onCancel={(event) => {
        if (saving) {
          event.preventDefault();
          return;
        }
        onCancel();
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
              SYS-WARN // UNSAVED BUFFERS
            </span>
          </div>
          <button
            type="button"
            className="anime-modal-close"
            aria-label="Cancel closing window"
            title="Cancel (Esc)"
            disabled={saving}
            onClick={onCancel}
          >
            ×
          </button>
        </header>

        <div className="close-window-body">
          <h1 id="close-window-title" className="close-window-title">
            Close {projectName}?
          </h1>
          <p id="close-window-desc" className="close-window-desc">
            {fileCount} unsaved {fileCount === 1 ? "file" : "files"} will be
            affected when closing this window. Save all changes before closing,
            or discard them.
          </p>

          <ul
            className="window-close-files"
            aria-label="Unsaved files in this window"
          >
            {dirtyPaths.map((filePath) => (
              <li key={filePath} title={filePath}>
                <span className="window-close-file-dot" aria-hidden="true" />
                <span>{filePath}</span>
              </li>
            ))}
          </ul>

          {error && (
            <p className="inline-error close-window-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="close-window-actions">
          <button
            type="button"
            className="button anime-btn-danger anime-cta-chamfer"
            disabled={saving}
            onClick={onDiscard}
          >
            Discard
          </button>
          <button
            ref={keepButtonRef}
            type="button"
            className="button button-primary anime-cta-chamfer"
            autoFocus
            disabled={saving}
            onClick={onKeepChanges}
          >
            {saving ? "Saving…" : "Keep changes"}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
