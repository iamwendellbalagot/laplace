import { useEffect, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  ProjectSummary,
  SecurityCapabilities,
} from "../../services/contracts";

type ScanScope = "full" | "changes" | "pull_request" | "latest_commit";

const SCOPE_OPTIONS: Array<{
  id: ScanScope;
  title: string;
  description: string;
}> = [
  {
    id: "full",
    title: "Full project",
    description:
      "Scan saved source, dependencies, secrets, and supported configuration.",
  },
  {
    id: "changes",
    title: "Changes only",
    description:
      "Compare your saved working tree with HEAD, including untracked files.",
  },
  {
    id: "pull_request",
    title: "Pull request",
    description:
      "Compare a pinned PR head with its merge-base against the target.",
  },
  {
    id: "latest_commit",
    title: "Latest commit",
    description:
      "Review HEAD against its first parent; excludes uncommitted edits.",
  },
];

interface SecurityScreenProps {
  service: AppService;
  project: ProjectSummary | null;
  workspaceTrusted: boolean;
  browserPreview: boolean;
}

export function SecurityScreen({
  service,
  project,
  workspaceTrusted,
  browserPreview,
}: SecurityScreenProps) {
  const [scope, setScope] = useState<ScanScope>("full");
  const [capabilities, setCapabilities] = useState<SecurityCapabilities | null>(
    null,
  );
  const [capabilityError, setCapabilityError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [setupAction, setSetupAction] = useState<
    "scanners" | "database" | null
  >(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [capabilityRevision, setCapabilityRevision] = useState(0);

  useEffect(() => {
    let current = true;
    if (!project || browserPreview) {
      setCapabilities(null);
      setCapabilityError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setCapabilityError(null);
    void service
      .getSecurityCapabilities(project.id)
      .then((result) => {
        if (current) setCapabilities(result);
      })
      .catch((error: unknown) => {
        if (current) {
          setCapabilities(null);
          setCapabilityError(
            error instanceof Error
              ? error.message
              : "Security runtime status is unavailable.",
          );
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [browserPreview, capabilityRevision, project, service]);

  const scannerReady = Boolean(
    capabilities?.platformSupported &&
      capabilities.opengrep.status === "available" &&
      capabilities.trivy.status === "available" &&
      capabilities.rulesAvailable &&
      capabilities.databaseAvailable,
  );
  const scannersMissing = Boolean(
    capabilities &&
      (capabilities.opengrep.status !== "available" ||
        capabilities.trivy.status !== "available"),
  );
  const scopeNeedsGit = scope !== "full";
  const disabledReason = browserPreview
    ? "Security scans require the native desktop runtime."
    : !project
      ? "Open a project to prepare a security scan."
      : !workspaceTrusted || capabilities?.trustRequired === true
        ? "Trust this project before launching local scanners."
        : capabilities && !capabilities.platformSupported
          ? "Verified scanner setup is currently available only on Apple Silicon macOS."
          : scannersMissing
            ? "Pinned scanner runtimes are not available. No scan will be started."
            : capabilities && !capabilities.rulesAvailable
              ? "The reviewed original security rule pack is not installed. No scan will be started."
              : capabilities && !capabilities.databaseAvailable
                ? "The local vulnerability database is missing. No download will start without your approval."
                : scopeNeedsGit && !project.isGitRepository
                  ? "This scan scope requires a Git repository."
                  : "The safe snapshot scan pipeline is not available yet.";

  async function runSetup(action: "scanners" | "database") {
    setSetupAction(action);
    setSetupError(null);
    try {
      if (action === "scanners") await service.installSecurityScanners();
      else await service.downloadSecurityDatabase();
      setCapabilityRevision((revision) => revision + 1);
    } catch (error) {
      setSetupError(
        error instanceof Error ? error.message : "Security setup failed.",
      );
    } finally {
      setSetupAction(null);
    }
  }

  return (
    <section className="security-page" aria-labelledby="screen-title">
      <header className="security-page-heading">
        <div>
          <p className="security-eyebrow">
            {project?.name ?? "LOCAL WORKSPACE"} / SECURITY CONSOLE
          </p>
          <h1 id="screen-title">Security</h1>
          <p className="security-subtitle">
            Evidence-led checks, with optional contextual review by Rook.
          </p>
        </div>
        <div className="security-system-state" aria-live="polite">
          <span
            className={`security-state-lamp${scannerReady ? " is-ready" : ""}`}
          />
          <span>{scannerReady ? "RUNTIME READY" : "SETUP REQUIRED"}</span>
        </div>
      </header>

      {project && !browserPreview ? (
        <div
          className="security-scope-grid"
          role="group"
          aria-label="Scan scope"
        >
          {SCOPE_OPTIONS.map((option, index) => (
            <button
              key={option.id}
              type="button"
              className={`security-scope-card${scope === option.id ? " is-active" : ""}`}
              aria-pressed={scope === option.id}
              onClick={() => setScope(option.id)}
            >
              <span className="security-scope-index">0{index + 1}</span>
              <span className="security-scope-title">{option.title}</span>
              <span className="security-scope-description">
                {option.description}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="security-workbench">
        <section
          className="security-report-panel"
          aria-labelledby="report-title"
        >
          <div className="security-panel-heading">
            <div>
              <p className="security-kicker">01 / ANALYSIS</p>
              <h2 id="report-title">Standard scan</h2>
            </div>
            <span className="security-mode-badge">OPENGREP + TRIVY</span>
          </div>

          {browserPreview || !project ? (
            <SecurityEmptyState
              index={browserPreview ? "DESKTOP RUNTIME" : "WORKSPACE REQUIRED"}
              title={
                browserPreview
                  ? "Open Security in Laplace Desktop"
                  : "Open a project to begin"
              }
              description={
                browserPreview
                  ? "The browser preview cannot inspect local files or launch security scanners. No simulated findings are shown."
                  : "Security reports are scoped to a project. Opening this tab never starts a scan."
              }
            />
          ) : (
            <>
              <div className="security-scope-readout">
                <span className="security-readout-label">SELECTED SCOPE</span>
                <strong>
                  {SCOPE_OPTIONS.find((item) => item.id === scope)?.title}
                </strong>
                <span className="security-readout-path">{project.path}</span>
              </div>
              <div className="security-gate-list" aria-live="polite">
                <EngineGate
                  label="Opengrep · source analysis"
                  status={
                    loading
                      ? "Checking runtime…"
                      : capabilityStatus(capabilities?.opengrep)
                  }
                  ready={capabilities?.opengrep.status === "available"}
                />
                <EngineGate
                  label="Trivy · dependencies & secrets"
                  status={
                    loading
                      ? "Checking runtime…"
                      : capabilityStatus(capabilities?.trivy)
                  }
                  ready={capabilities?.trivy.status === "available"}
                />
                <EngineGate
                  label="Curated original security rules"
                  status={
                    loading
                      ? "Checking runtime…"
                      : capabilities?.rulesAvailable
                        ? "Ready"
                        : "Not installed"
                  }
                  ready={Boolean(capabilities?.rulesAvailable)}
                />
                <EngineGate
                  label="Vulnerability database"
                  status={
                    loading
                      ? "Checking runtime…"
                      : capabilities?.databaseAvailable
                        ? "Local database present"
                        : "Not downloaded"
                  }
                  ready={Boolean(capabilities?.databaseAvailable)}
                />
              </div>
              <div className="security-gate-message" role="status">
                <span className="security-gate-mark" aria-hidden="true">
                  !
                </span>
                <div>
                  <strong>
                    {setupError || capabilityError
                      ? "Security setup failed"
                      : "Scan gate closed"}
                  </strong>
                  <p>{setupError ?? capabilityError ?? disabledReason}</p>
                  {capabilities?.databaseAvailable === false ? (
                    <small>
                      Vulnerability data is not downloaded. Laplace will not
                      fetch it without your approval.
                    </small>
                  ) : null}
                </div>
              </div>
              {capabilities?.platformSupported && scannersMissing ? (
                <div className="security-setup-row">
                  <div>
                    <strong>Install verified scanner tools</strong>
                    <p>
                      Downloads Opengrep 2.0.0 and Trivy 0.76.2 from official
                      releases (~225 MiB), verifies pinned SHA-256 checksums,
                      and stores them locally. Opengrep is LGPL-2.1 and Trivy is
                      Apache-2.0. No project files are uploaded or scanned.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="security-secondary-button"
                    disabled={setupAction !== null || loading}
                    onClick={() => void runSetup("scanners")}
                  >
                    {setupAction === "scanners"
                      ? "Installing…"
                      : "Download tools"}
                  </button>
                </div>
              ) : null}
              {capabilities?.platformSupported &&
              capabilities.opengrep.status === "available" &&
              capabilities.trivy.status === "available" &&
              !capabilities.databaseAvailable ? (
                <div className="security-setup-row">
                  <div>
                    <strong>Vulnerability database not installed</strong>
                    <p>
                      Downloads Trivy’s official vulnerability database (~138
                      MiB transfer; about 1.7 GiB local storage). This action
                      does not scan the project.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="security-secondary-button"
                    disabled={setupAction !== null || loading}
                    onClick={() => void runSetup("database")}
                  >
                    {setupAction === "database"
                      ? "Downloading…"
                      : "Download database"}
                  </button>
                </div>
              ) : null}
              <div className="security-action-row">
                <button
                  type="button"
                  className="anime-cta-chamfer security-run-button"
                  disabled
                  title={disabledReason}
                >
                  Run standard scan <span aria-hidden="true">↗</span>
                </button>
                <span className="security-hint">
                  Scan execution remains gated until snapshot isolation and the
                  report pipeline are validated.
                </span>
              </div>
            </>
          )}
        </section>

        <aside
          className="security-review-panel"
          aria-labelledby="rook-review-title"
        >
          <div className="security-panel-heading">
            <div>
              <p className="security-kicker">02 / OPTIONAL REVIEW</p>
              <h2 id="rook-review-title">Deep Review</h2>
            </div>
            <span className="security-rook-mark" aria-hidden="true">
              R
            </span>
          </div>
          <p className="security-review-copy">
            Rook can investigate scanner evidence, challenge likely false
            positives, and flag contextual risks scanners may miss.
          </p>
          <ul className="security-review-points">
            <li>Separate AI observations from scanner findings</li>
            <li>Review and approve the exact context before sending</li>
            <li>Every new concern starts as needs verification</li>
          </ul>
          <div className="security-review-locked">
            <span className="security-lock-glyph" aria-hidden="true">
              ◈
            </span>
            <div>
              <strong>Restricted review runtime not verified</strong>
              <p>
                Deep Review stays unavailable until Rook can be limited to
                approved context without shell, edit, or unrestricted file
                access.
              </p>
            </div>
          </div>
          <button type="button" className="security-secondary-button" disabled>
            Deep review with Rook <span aria-hidden="true">↗</span>
          </button>
        </aside>
      </div>

      <footer className="security-disclaimer">
        <span>DETECTION IS NOT CERTIFICATION</span>
        <p>
          No findings means none were detected within the verified scan
          coverage—not that the project is secure.
        </p>
      </footer>
    </section>
  );
}

function capabilityStatus(
  capability: SecurityCapabilities["opengrep"] | undefined,
): string {
  if (!capability) return "Runtime status unavailable";
  return capability.status === "available"
    ? "Installed"
    : (capability.reason ?? "Unavailable");
}

function EngineGate({
  label,
  status,
  ready,
}: {
  label: string;
  status: string;
  ready: boolean;
}) {
  return (
    <div className="security-engine-row">
      <span
        className={`security-engine-led${ready ? " is-ready" : ""}`}
        aria-hidden="true"
      />
      <span className="security-engine-label">{label}</span>
      <span className="security-engine-status">{status}</span>
    </div>
  );
}

function SecurityEmptyState({
  index,
  title,
  description,
}: {
  index: string;
  title: string;
  description: string;
}) {
  return (
    <div className="security-empty-state">
      <span className="security-empty-reticle" aria-hidden="true">
        ⌖
      </span>
      <span className="security-kicker">{index}</span>
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  );
}
