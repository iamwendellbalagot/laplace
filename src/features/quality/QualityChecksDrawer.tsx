import { useState } from "react";
import type { QualityProvider } from "../../services/contracts";
import { inferProviderRole } from "./quality-domain";

interface Props {
  languages: string[];
  roots?: string[];
  providers: QualityProvider[];
  uncoveredLanguages: string[];
  running: boolean;
  refreshing?: boolean;
  onRefreshCapabilities?: () => void;
  onOpenSetup: () => void;
  onImportSarif: () => void;
  onRemoveManaged?: (providerId: string) => Promise<void>;
  onOpenTerminal?: (command?: string) => void;
}

const ROLE_LABELS: Record<string, string> = {
  type: "TYPE CHECK",
  lint: "CODE LINT",
  static: "STATIC",
  duplication: "DUPLICATION",
};

export function QualityChecksDrawer({
  languages,
  roots,
  providers,
  uncoveredLanguages,
  running,
  refreshing = false,
  onRefreshCapabilities,
  onOpenSetup,
  onImportSarif,
  onRemoveManaged,
  onOpenTerminal,
}: Props) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  async function copyHint(id: string, hint: string) {
    try {
      await navigator.clipboard.writeText(hint);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts; leave hint text visible.
    }
  }

  return (
    <section
      className="qs-checks-drawer"
      aria-label="Analyzer subsystem matrix"
    >
      <div className="qs-checks-head">
        <div className="qs-checks-meta">
          <span className="qs-kicker">
            SUBSYSTEM MATRIX // DETECTED LANGUAGES
          </span>
          <div className="qs-chip-row">
            {languages.length > 0 ? (
              languages.map((lang) => (
                <span key={lang} className="qs-chip">
                  {lang}
                </span>
              ))
            ) : (
              <span className="qs-chip">None detected</span>
            )}
            {roots && roots.length > 1 && (
              <span className="qs-chip is-cyan">
                {roots.length} SUBPROJECT ROOTS
              </span>
            )}
          </div>
        </div>
        <div className="qs-checks-head-actions">
          {onRefreshCapabilities && (
            <button
              type="button"
              className="button button-quiet qs-compact-btn"
              disabled={running || refreshing}
              onClick={onRefreshCapabilities}
            >
              {refreshing ? "Checking PATH…" : "Re-check tools"}
            </button>
          )}
          <button
            type="button"
            className="button button-primary anime-cta-chamfer qs-compact-btn"
            disabled={running}
            onClick={onOpenSetup}
          >
            Analyzer Manager ↗
          </button>
          <button
            type="button"
            className="button button-quiet qs-compact-btn"
            disabled={running}
            onClick={onImportSarif}
          >
            Import SARIF 2.1.0
          </button>
        </div>
      </div>

      {providers.length > 0 && (
        <div className="qs-engine-grid">
          {providers.map((provider, idx) => {
            const role = inferProviderRole(provider);
            const ledClass = provider.available
              ? provider.requiresBuild
                ? "is-warn"
                : "is-ready"
              : provider.installable
                ? "is-setup"
                : "is-missing";
            return (
              <article
                key={provider.id}
                className={`qs-engine-tile ${provider.available ? "is-ready" : ""}`}
              >
                <div className="qs-engine-tile-head">
                  <span className={`qs-led ${ledClass}`} aria-hidden="true" />
                  <strong>{provider.id}</strong>
                  <span className="qs-role-tag">
                    SYS-{String(idx + 1).padStart(2, "0")} ·{" "}
                    {ROLE_LABELS[role] ?? role.toUpperCase()}
                  </span>
                </div>
                <p className="qs-engine-lang">{provider.language}</p>
                <p className="qs-engine-desc">{provider.description}</p>
                <div className="qs-engine-badges">
                  <span className={`qs-status-pill ${ledClass}`}>
                    {provider.available
                      ? provider.requiresBuild
                        ? "READY · BUILD-BACKED"
                        : provider.managedInstalled
                          ? `READY · PINNED ${provider.managedVersion ?? ""}`.trim()
                          : provider.installedVersion
                            ? `READY · ${provider.installedVersion}`
                            : "READY"
                      : provider.installable
                        ? `PINNED ${provider.managedVersion ?? ""}`.trim()
                        : "NOT INSTALLED"}
                  </span>
                  {provider.testedVersion && (
                    <span className="qs-tag">
                      TESTED {provider.testedVersion}
                    </span>
                  )}
                  {provider.versionCompatible === false && (
                    <span className="qs-tag is-new">UNTESTED VERSION</span>
                  )}
                  {provider.available && (
                    <span className="qs-tag">EXECUTES CONFIG</span>
                  )}
                </div>

                {!provider.available && (
                  <div className="qs-engine-install">
                    {provider.installable && (
                      <button
                        type="button"
                        className="qs-mini-btn is-cyan"
                        disabled={running}
                        onClick={onOpenSetup}
                      >
                        Install pinned ↗
                      </button>
                    )}
                    {provider.installHint && (
                      <div className="qs-install-cmd">
                        <code>{provider.installHint}</code>
                        <button
                          type="button"
                          className="qs-mini-btn"
                          onClick={() =>
                            void copyHint(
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
                            onClick={() =>
                              onOpenTerminal(provider.installHint ?? undefined)
                            }
                          >
                            Terminal ↗
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {provider.available &&
                  provider.managedInstalled &&
                  onRemoveManaged && (
                    <div className="qs-engine-install">
                      <button
                        type="button"
                        className="qs-mini-btn"
                        disabled={running || removingId === provider.id}
                        onClick={() => {
                          setRemovingId(provider.id);
                          void onRemoveManaged(provider.id).finally(() =>
                            setRemovingId(null),
                          );
                        }}
                      >
                        {removingId === provider.id
                          ? "Removing…"
                          : "Remove managed binary"}
                      </button>
                    </div>
                  )}
              </article>
            );
          })}
        </div>
      )}

      {uncoveredLanguages.length > 0 && (
        <p className="qs-drawer-note is-warn">
          Detected without an integrated analyzer:{" "}
          {uncoveredLanguages.join(", ")}. Uncovered languages are excluded from
          clean status.
        </p>
      )}
      <p className="qs-drawer-note">
        Project analyzers execute repository configs and plugins only after
        project trust. External tools can contribute SARIF 2.1.0 reports, though
        imported files show findings only and cannot certify fixes.
      </p>
    </section>
  );
}
