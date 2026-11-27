import { useEffect, useId, useRef, useState } from "react";
import type { QualityProvider } from "../../services/contracts";

interface Props {
  open: boolean;
  providers: QualityProvider[];
  trusted: boolean;
  onClose: () => void;
  onInstall: (providerIds: string[], analyzeAfter: boolean) => Promise<void>;
}

function formatSize(bytes?: number | null): string {
  if (!bytes) return "size unknown";
  const mib = bytes / (1024 * 1024);
  return `${mib.toFixed(1)} MiB`;
}

export function QualitySetupModal({
  open,
  providers,
  trusted,
  onClose,
  onInstall,
}: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const installable = providers.filter((p) => !p.available && p.installable);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedIds(
        providers.filter((p) => !p.available && p.installable).map((p) => p.id),
      );
      setInstallError(null);
    }
  }, [open, providers]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  function toggle(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function runInstall(analyzeAfter: boolean) {
    if (installing || selectedIds.length === 0) return;
    setInstalling(true);
    setInstallError(null);
    try {
      await onInstall(selectedIds, analyzeAfter);
      onClose();
    } catch (failure) {
      setInstallError(
        failure instanceof Error ? failure.message : String(failure),
      );
    } finally {
      setInstalling(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal security-remediate-modal"
      aria-labelledby={titleId}
      onClose={onClose}
    >
      <div className="anime-modal-frame">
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
        <p className="quality-kicker">SETUP // MANAGED QUALITY ANALYZERS</p>
        <h2 id={titleId}>Set up quality checks</h2>
        <p className="quality-modal-copy">
          Downloads pinned, SHA-256 verified standalone binaries over HTTPS from
          official GitHub releases into Laplace’s private app data folder
          (outside your project repository).
        </p>

        {installable.length === 0 ? (
          <p className="quality-notice">
            All managed analyzers for detected languages are already available.
          </p>
        ) : (
          <div className="quality-modal-section">
            {installable.map((provider) => (
              <label key={provider.id} className="quality-setup-row">
                <input
                  type="checkbox"
                  checked={selectedIds.includes(provider.id)}
                  disabled={installing}
                  onChange={() => toggle(provider.id)}
                />
                <span>
                  <strong>
                    {provider.id} {provider.managedVersion ?? ""}
                  </strong>{" "}
                  · {provider.language} · {formatSize(provider.downloadBytes)}
                  <br />
                  <small>{provider.description}</small>
                </span>
              </label>
            ))}
          </div>
        )}

        <p className="quality-modal-copy">
          {trusted
            ? "Project is trusted. Install & analyze will run checks on saved files after setup."
            : "Project trust is not granted automatically; review and approve project trust separately before analyzing."}
        </p>

        {installError && (
          <p className="quality-notice" role="alert">
            {installError}
          </p>
        )}

        <div className="quality-actions">
          <button type="button" disabled={installing} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={installing || selectedIds.length === 0}
            onClick={() => void runInstall(false)}
          >
            {installing ? "Installing…" : "Install selected"}
          </button>
          {trusted && (
            <button
              type="button"
              className="quality-primary"
              disabled={installing || selectedIds.length === 0}
              onClick={() => void runInstall(true)}
            >
              {installing ? "Installing…" : "Install & analyze ↗"}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
