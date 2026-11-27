import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  QualityInstallProgressEvent,
  QualityProvider,
} from "../../services/contracts";

interface Props {
  open: boolean;
  providers: QualityProvider[];
  catalog?: QualityProvider[];
  trusted: boolean;
  refreshing?: boolean;
  onClose: () => void;
  onInstall: (providerIds: string[], analyzeAfter: boolean) => Promise<void>;
  onRemoveManaged?: (providerId: string) => Promise<void>;
  onRefreshCapabilities?: () => void;
  onOpenTerminal?: (command?: string) => void;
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
  catalog,
  trusted,
  refreshing = false,
  onClose,
  onInstall,
  onRemoveManaged,
  onRefreshCapabilities,
  onOpenTerminal,
  onListenProgress,
}: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const allEntries = useMemo(
    () => (catalog && catalog.length > 0 ? catalog : providers),
    [catalog, providers],
  );
  const [scopeTab, setScopeTab] = useState<"project" | "all">(
    providers.length > 0 ? "project" : "all",
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [installing, setInstalling] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installProgress, setInstallProgress] =
    useState<QualityInstallProgressEvent | null>(null);

  useEffect(() => {
    if (open) {
      setScopeTab(providers.length > 0 ? "project" : "all");
      const defaultSelected = (providers.length > 0 ? providers : allEntries)
        .filter(
          (p) =>
            p.installable && (!p.available || p.versionCompatible === false),
        )
        .map((p) => p.id);
      setSelectedIds(defaultSelected);
      setInstallError(null);
      setInstallProgress(null);
    }
  }, [open, providers, allEntries]);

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

  async function copyCommand(id: string, command: string) {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 1600);
    } catch {
      // Clipboard may be restricted; command remains selectable.
    }
  }

  async function runInstall(analyzeAfter: boolean) {
    if (installing || selectedIds.length === 0) return;
    setInstalling(true);
    setInstallError(null);
    const firstProvider = allEntries.find((p) => p.id === selectedIds[0]);
    setInstallProgress({
      operationId: "",
      providerId: selectedIds[0],
      stage: "downloading",
      providerIndex: 0,
      totalProviders: selectedIds.length,
      bytesDownloaded: 0,
      totalBytes: firstProvider?.downloadBytes ?? null,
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

  const displayedProviders = scopeTab === "project" ? providers : allEntries;
  const selectedDownloadBytes = selectedIds.reduce((sum, id) => {
    const item = allEntries.find((p) => p.id === id);
    return sum + (item?.downloadBytes ?? 0);
  }, 0);
  const managedDiskBytes = allEntries.reduce(
    (sum, item) =>
      sum + (item.managedInstalled ? (item.downloadBytes ?? 0) : 0),
    0,
  );
  const readyCount = providers.filter((p) => p.available).length;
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
      className="anime-modal security-remediate-modal qs-manager-modal"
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
            <span className="anime-modal-code">SYS-QL // ANALYZER MANAGER</span>
            <h2 id={titleId} className="anime-modal-title">
              Analyzers, pinned versions &amp; downloads
            </h2>
          </div>
          <div className="anime-modal-head-right">
            <span className="anime-modal-count">
              {readyCount}/{providers.length} READY · {selectedIds.length}{" "}
              QUEUED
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
            Laplace pins verified analyzer versions so upstream flag or JSON
            schema changes do not break parsing. Managed tools install SHA-256
            verified binaries outside your repository
            {managedDiskBytes > 0
              ? ` (${formatSize(managedDiskBytes)} currently stored)`
              : ""}
            .
          </p>

          <div className="qs-manager-bar">
            <div className="qs-manager-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                className={`qs-manager-tab ${scopeTab === "project" ? "is-active" : ""}`}
                aria-selected={scopeTab === "project"}
                onClick={() => setScopeTab("project")}
              >
                Needed here ({providers.length})
              </button>
              <button
                type="button"
                role="tab"
                className={`qs-manager-tab ${scopeTab === "all" ? "is-active" : ""}`}
                aria-selected={scopeTab === "all"}
                onClick={() => setScopeTab("all")}
              >
                All supported ({allEntries.length})
              </button>
            </div>
            {onRefreshCapabilities && (
              <button
                type="button"
                className="button button-quiet qs-compact-btn"
                disabled={installing || refreshing}
                onClick={onRefreshCapabilities}
              >
                {refreshing ? "Checking PATH…" : "Re-check tools"}
              </button>
            )}
          </div>

          <div className="qs-manager-list">
            {displayedProviders.length === 0 ? (
              <p className="security-remediate-notice">
                No project-specific analyzers matched yet. Switch to All
                supported to browse or pre-install managed tools.
              </p>
            ) : (
              displayedProviders.map((provider) => {
                const untested =
                  provider.available && provider.versionCompatible === false;
                const ledClass = provider.available
                  ? untested || provider.requiresBuild
                    ? "is-warn"
                    : "is-ready"
                  : provider.installable
                    ? "is-setup"
                    : "is-missing";
                return (
                  <div
                    key={provider.id}
                    className={`qs-manager-row ${
                      untested
                        ? "is-untested"
                        : provider.available
                          ? "is-ready"
                          : ""
                    }`}
                  >
                    <div className="qs-manager-row-top">
                      <label className="qs-manager-title">
                        {provider.installable && (
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(provider.id)}
                            disabled={installing}
                            onChange={() => toggle(provider.id)}
                          />
                        )}
                        <span
                          className={`qs-led ${ledClass}`}
                          aria-hidden="true"
                        />
                        <span>{provider.id}</span>
                        <span className="qs-role-tag">{provider.language}</span>
                      </label>

                      <div className="qs-manager-meta">
                        {(provider.managedVersion ||
                          provider.testedVersion) && (
                          <span className="qs-tag">
                            PINNED{" "}
                            {provider.managedVersion ?? provider.testedVersion}
                          </span>
                        )}
                        <span className={`qs-status-pill ${ledClass}`}>
                          {provider.available
                            ? provider.managedInstalled
                              ? `READY · PINNED ${provider.managedVersion ?? ""}`.trim()
                              : provider.installedVersion
                                ? `INSTALLED ${provider.installedVersion}`
                                : "READY"
                            : provider.installable
                              ? `MANAGED · ${formatSize(provider.downloadBytes)}`
                              : "EXTERNAL CLI"}
                        </span>
                        {untested && (
                          <span className="qs-tag is-new">
                            UNTESTED RELEASE
                          </span>
                        )}
                        {provider.managedInstalled && onRemoveManaged && (
                          <button
                            type="button"
                            className="qs-mini-btn"
                            disabled={installing || removingId === provider.id}
                            onClick={() => {
                              setRemovingId(provider.id);
                              void onRemoveManaged(provider.id).finally(() =>
                                setRemovingId(null),
                              );
                            }}
                          >
                            {removingId === provider.id
                              ? "Removing…"
                              : "Remove"}
                          </button>
                        )}
                      </div>
                    </div>

                    <small className="qs-muted-copy">
                      {provider.description}
                      {untested && provider.installable
                        ? ` Check the box above to install Laplace's pinned ${provider.managedVersion ?? ""} build without altering your repo.`
                        : ""}
                    </small>

                    {provider.resolvedPath && (
                      <div className="qs-manager-path">
                        Resolved: {provider.resolvedPath}
                      </div>
                    )}

                    {(!provider.available || untested) &&
                      provider.installHint && (
                        <div className="qs-install-cmd">
                          <code>{provider.installHint}</code>
                          <button
                            type="button"
                            className="qs-mini-btn"
                            onClick={() =>
                              void copyCommand(
                                provider.id,
                                provider.installHint ?? "",
                              )
                            }
                          >
                            {copiedId === provider.id ? "Copied" : "Copy"}
                          </button>
                          {onOpenTerminal && (
                            <button
                              type="button"
                              className="qs-mini-btn is-cyan"
                              onClick={() => {
                                onOpenTerminal(
                                  provider.installHint ?? undefined,
                                );
                                onClose();
                              }}
                            >
                              Terminal ↗
                            </button>
                          )}
                        </div>
                      )}
                  </div>
                );
              })
            )}
          </div>

          <p className="quality-modal-copy">
            {trusted
              ? "Project is trusted. Managed downloads can run checks immediately after setup."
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
            Close
          </button>
          <button
            type="button"
            className="button button-quiet"
            disabled={installing || selectedIds.length === 0}
            onClick={() => void runInstall(false)}
          >
            {installing
              ? "Installing…"
              : selectedIds.length > 0
                ? `Install selected (${formatSize(selectedDownloadBytes)})`
                : "Select managed tools"}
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
