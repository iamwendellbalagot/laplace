import { useEffect, useRef } from "react";

export function CloseWindowConfirmModal({
  open,
  projectName,
  projectPath,
  dirtyPaths,
  saving,
  error,
  onCancel,
  onConfirmClose,
  onKeepChanges,
  onDiscard,
}: {
  open: boolean;
  projectName: string;
  projectPath?: string;
  dirtyPaths: string[];
  saving: boolean;
  error?: string;
  onCancel: () => void;
  onConfirmClose?: () => void;
  onKeepChanges: () => void;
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

  const fileCount = dirtyPaths.length;
  const hasUnsaved = fileCount > 0;
  const tone = hasUnsaved ? " is-warning" : "";

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal close-window-modal"
      aria-labelledby="close-window-title"
      aria-describedby="close-window-desc"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onCancel();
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
              {hasUnsaved
                ? "SYS-WARN // UNSAVED BUFFERS"
                : "WIN // CLOSE WORKSPACE"}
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

          {hasUnsaved ? (
            <>
              <p id="close-window-desc" className="close-window-desc">
                {fileCount} unsaved {fileCount === 1 ? "file" : "files"} will be
                affected when closing this window. Save all changes before
                closing, or discard them.
              </p>

              <ul
                className="window-close-files"
                aria-label="Unsaved files in this window"
              >
                {dirtyPaths.map((filePath) => (
                  <li key={filePath} title={filePath}>
                    <span
                      className="window-close-file-dot"
                      aria-hidden="true"
                    />
                    <span>{filePath}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              {projectPath && (
                <code className="project-trust-path" title={projectPath}>
                  {projectPath}
                </code>
              )}
              <p id="close-window-desc" className="close-window-desc">
                Close this workspace window for {projectName}? All files are
                saved. Open tabs, split panes, and active Rook Dock session
                state for this window will be closed.
              </p>
            </>
          )}

          {error && (
            <p className="inline-error close-window-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="close-window-actions">
          {hasUnsaved ? (
            <>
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
                onClick={onKeepChanges}
              >
                {saving ? "Saving…" : "Keep changes"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="button button-quiet"
                disabled={saving}
                onClick={onCancel}
              >
                Cancel
              </button>
              <button
                ref={primaryButtonRef}
                type="button"
                className="button button-primary anime-cta-chamfer"
                autoFocus
                disabled={saving}
                onClick={onConfirmClose ?? onKeepChanges}
              >
                Close window
              </button>
            </>
          )}
        </footer>
      </div>
    </dialog>
  );
}
