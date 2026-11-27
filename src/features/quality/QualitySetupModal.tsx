import { useEffect, useId, useRef, useState } from "react";
import type {
  QualityInstallProgressEvent,
  QualityProvider,
} from "../../services/contracts";

interface Props {
  open: boolean;
  providers: QualityProvider[];
  trusted: boolean;
  onClose: () => void;
  onInstall: (providerIds: string[], analyzeAfter: boolean) => Promise<void>;
  onListenProgress?: (
    listener: (event: QualityInstallProgressEvent) => void,
  ) => Promise<() => void>;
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
  onListenProgress,
}: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const installable = providers.filter((p) => !p.available && p.installable);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installProgress, setInstallProgress] =
    useState<QualityInstallProgressEvent | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedIds(
        providers.filter((p) => !p.available && p.installable).map((p) => p.id),
      );
      setInstallError(null);
      setInstallProgress(null);
    }
  }, [open, providers]);

  useEffect(() => {
    if (!open || !installing || !onListenProgress) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    void onListenProgress((event) => {
      if (alive) setInstallProgress(event);
    })
      .then((stop) => {
        if (alive) unlisten = stop;
        else stop();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [open, installing, onListenProgress]);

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
    setInstallProgress({
      operationId: "",
      providerId: selectedIds[0],
      stage: "downloading",
      providerIndex: 0,
      totalProviders: selectedIds.length,
      bytesDownloaded: 0,
      totalBytes:
        installable.find((p) => p.id === selectedIds[0])?.downloadBytes ?? null,
    });
    try {
      await onInstall(selectedIds, analyzeAfter);
      onClose();
    } catch (failure) {
      setInstallError(
        failure instanceof Error ? failure.message : String(failure),
      );
    } finally {
      setInstalling(false);
      setInstallProgress(null);
    }
  }

  const totalBytes = installProgress?.totalBytes ?? null;
  const pct =
    installProgress?.stage === "downloading" && totalBytes && totalBytes > 0
      ? Math.min(
          100,
          Math.round((installProgress.bytesDownloaded / totalBytes) * 100),
        )
      : installProgress?.stage === "completed"
        ? 100
        : null;
  const stageLabel = installProgress
    ? `${installProgress.stage.toUpperCase()} ${installProgress.providerId.toUpperCase()} (${Math.min(installProgress.providerIndex + 1, installProgress.totalProviders)}/${Math.max(1, installProgress.totalProviders)})`
    : "PREPARING INSTALL…";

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
        <header className="anime-modal-head">
          <div className="anime-modal-head-left">
            <span className="anime-modal-beacon" aria-hidden="true" />
            <span className="anime-modal-code">SYS-QL // MANAGED SETUP</span>
            <h2 id={titleId} className="anime-modal-title">
              Set up quality checks
            </h2>
          </div>
          <div className="anime-modal-head-right">
            <span className="anime-modal-count">
              {selectedIds.length}/{installable.length} SELECTED
            </span>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Close"
              disabled={installing}
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>

        <div className="security-remediate-body">
          <p className="quality-modal-copy">
            Downloads pinned, SHA-256 verified standalone binaries over HTTPS
            from official GitHub releases into Laplace’s private app data folder
            (outside your project repository).
          </p>

          {installable.length === 0 ? (
            <p className="security-remediate-notice">
              All managed analyzers for detected languages are already
              available.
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

          {installing && (
            <div className="qs-install-progress" role="status">
              <div className="qs-install-progress-head">
                <span className="qs-command-footer-copy">
                  <span className="qs-led is-checking" aria-hidden="true" />
                  {stageLabel}
                </span>
                <span className="qs-install-progress-meta">
                  {pct !== null && totalBytes
                    ? `${formatSize(installProgress?.bytesDownloaded)} / ${formatSize(totalBytes)} · ${pct}%`
                    : installProgress?.stage === "extracting"
                      ? "Extracting archive…"
                      : installProgress?.stage === "finalizing"
                        ? "Verifying SHA-256…"
                        : "Connecting…"}
                </span>
              </div>
              <div
                className="qs-install-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct ?? undefined}
                aria-label={stageLabel}
              >
                <div
                  className={`qs-install-fill ${pct === null ? "is-indeterminate" : ""}`}
                  style={pct !== null ? { width: `${pct}%` } : undefined}
                />
              </div>
            </div>
          )}

          {installError && (
            <p className="security-remediate-notice is-warn" role="alert">
              {installError}
            </p>
          )}
        </div>

        <footer className="security-remediate-foot">
          <button
            type="button"
            className="button button-quiet"
            disabled={installing}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-quiet"
            disabled={installing || selectedIds.length === 0}
            onClick={() => void runInstall(false)}
          >
            {installing ? "Installing…" : "Install selected"}
          </button>
          {trusted && (
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              disabled={installing || selectedIds.length === 0}
              onClick={() => void runInstall(true)}
            >
              {installing ? "Installing…" : "Install & analyze ↗"}
            </button>
          )}
        </footer>
      </div>
    </dialog>
  );
}
